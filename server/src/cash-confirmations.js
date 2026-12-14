import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { Order } from "./models.js";
import { confirmPayment, publicShop } from "./fulfillment.js";

const windowMs = 2 * 60 * 60 * 1000;
const activeStatuses = ["Queued", "Printing", "Ready for pickup"];
const fail = (status, message) => Object.assign(new Error(message), { status });
const reasonSchema = z.string().trim().min(1).max(500);

function orderScope(id, scope) {
  if (!/^[a-f\d]{24}$/i.test(id)) throw fail(400, "Invalid order.");
  return { _id: id, ...scope, paymentMethod: "pickup" };
}

async function getOrder(scope) {
  const order = await Order.findOne(scope).populate(publicShop);
  if (!order) throw fail(404, "Order not found.");
  return order;
}

function collectCash(source, at, details = {}) {
  return {
    status: "Collected",
    paymentStatus: "paid",
    paidAt: at,
    "cashConfirmation.state": "confirmed",
    "cashConfirmation.resolution": { source, at, ...details },
  };
}

export async function reportCashPickup(customer, id, notifyShop) {
  const scope = orderScope(id, { customer });
  const now = new Date();
  const report = { reportedAt: now, deadline: new Date(+now + windowMs) };
  const updated = await Order.findOneAndUpdate(
    {
      ...scope,
      status: { $in: activeStatuses },
      paymentStatus: { $ne: "paid" },
      cashConfirmation: { $exists: false },
    },
    { $set: { cashConfirmation: { state: "pending", ...report } } },
    { returnDocument: "after" },
  ).populate(publicShop);
  if (updated) {
    await notifyShop(updated);
    return updated;
  }
  // A shop that already recorded payment has independently confirmed the cash.
  const collected = await Order.findOneAndUpdate(
    {
      ...scope,
      status: "Ready for pickup",
      paymentStatus: "paid",
      cashConfirmation: { $exists: false },
    },
    {
      $set: {
        status: "Collected",
        cashConfirmation: {
          state: "confirmed",
          ...report,
          resolution: { source: "shop", at: now },
        },
      },
    },
    { returnDocument: "after" },
  ).populate(publicShop);
  if (collected) return collected;
  await finalizeDueCash(scope, now);
  const existing = await getOrder(scope);
  if (existing.cashConfirmation || existing.status === "Collected")
    return existing;
  throw fail(409, "Cash pickup can only be reported on an active order.");
}

export async function finalizeDueCash(scope = {}, now = new Date()) {
  const due = {
    ...scope,
    "cashConfirmation.state": "pending",
    "cashConfirmation.deadline": { $lte: now },
    paymentStatus: { $ne: "paid" },
  };
  const orders = await Order.find(due)
    .select("_id")
    .sort({ "cashConfirmation.deadline": 1 })
    .limit(250)
    .lean();
  if (!orders.length) return 0;
  const result = await Order.updateMany(
    { ...due, _id: { $in: orders.map(({ _id }) => _id) } },
    [{ $set: collectCash("automatic", "$cashConfirmation.deadline") }],
    { updatePipeline: true },
  );
  return result.modifiedCount;
}

export async function confirmShopCash(shop, actor, id) {
  const scope = orderScope(id, { shop });
  const now = new Date();
  const reviewed = await Order.findOneAndUpdate(
    {
      ...scope,
      "cashConfirmation.state": "pending",
      "cashConfirmation.deadline": { $gt: now },
      paymentStatus: { $ne: "paid" },
    },
    { $set: collectCash("shop", now, { actor }) },
    { returnDocument: "after" },
  ).populate(publicShop);
  if (reviewed) return reviewed;
  await finalizeDueCash(scope, now);
  return confirmPayment(shop, id);
}

export async function disputeCashPickup(shop, actor, id, body) {
  const parsed = z.object({ reason: reasonSchema }).strict().safeParse(body);
  if (!parsed.success)
    throw fail(400, "Explain why you dispute this cash payment.");
  const scope = orderScope(id, { shop });
  const now = new Date();
  const updated = await Order.findOneAndUpdate(
    {
      ...scope,
      "cashConfirmation.state": "pending",
      "cashConfirmation.deadline": { $gt: now },
      paymentStatus: { $ne: "paid" },
    },
    {
      $set: {
        "cashConfirmation.state": "disputed",
        "cashConfirmation.dispute": {
          reason: parsed.data.reason,
          at: now,
          actor,
        },
      },
    },
    { returnDocument: "after" },
  ).populate(publicShop);
  if (updated) return updated;
  await finalizeDueCash(scope, now);
  const order = await getOrder(scope);
  if (
    order.cashConfirmation?.state === "disputed" &&
    order.cashConfirmation.dispute.reason === parsed.data.reason
  )
    return order;
  throw fail(409, "This cash payment is no longer awaiting a shop response.");
}

export function installCashReviewAdmin(app) {
  app.get("/api/admin/cash-disputes", async (req, res) => {
    const { after } = req.query;
    if (
      after !== undefined &&
      (typeof after !== "string" || !/^[a-f\d]{24}$/i.test(after))
    )
      throw fail(400, "Invalid review page.");
    const orders = await Order.find({
      "cashConfirmation.state": "disputed",
      ...(after ? { _id: { $gt: after } } : {}),
    })
      .select("shop amount cashConfirmation")
      .populate("shop", "name contact")
      .sort({ _id: 1 })
      .limit(51);
    const items = orders.slice(0, 50);
    res
      .set("Cache-Control", "private, no-store")
      .json({ items, next: orders.length > 50 ? items.at(-1).id : null });
  });

  app.post("/api/admin/cash-disputes/:id/resolve", async (req, res) => {
    const parsed = z
      .object({
        decision: z.enum(["confirm", "dismiss"]),
        reason: reasonSchema,
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success)
      throw fail(400, "Choose an outcome and enter a reason.");
    const { decision, reason } = parsed.data;
    const scope = orderScope(req.params.id, {});
    const now = new Date();
    const details = { reason, actor: req.user.id };
    const change =
      decision === "confirm"
        ? collectCash("admin", now, details)
        : {
            "cashConfirmation.state": "dismissed",
            "cashConfirmation.resolution": {
              source: "admin",
              at: now,
              ...details,
            },
          };
    const result = await Order.updateOne(
      {
        ...scope,
        "cashConfirmation.state": "disputed",
        paymentStatus: { $ne: "paid" },
      },
      { $set: change },
    );
    if (!result.matchedCount) {
      const existing = await Order.findOne(scope).select("cashConfirmation");
      const resolved = existing?.cashConfirmation;
      if (
        resolved?.state !== change["cashConfirmation.state"] ||
        resolved.resolution?.source !== "admin" ||
        resolved.resolution?.reason !== reason
      )
        throw fail(
          409,
          "This dispute has already been resolved or is unavailable.",
        );
    }
    res.json({ ok: true });
  });
}

export function installCashSweep(app, secret) {
  app.get("/api/jobs/finalize-cash", async (req, res) => {
    if (!secret || secret.length < 32)
      throw fail(503, "Cash confirmation scheduler is not configured.");
    const supplied = Buffer.from(req.get("authorization") ?? "");
    const expected = Buffer.from(`Bearer ${secret}`);
    if (
      supplied.length !== expected.length ||
      !timingSafeEqual(supplied, expected)
    )
      throw fail(401, "Scheduler authorization required.");
    const finalized = await finalizeDueCash();
    res.set("Cache-Control", "no-store").json({ finalized });
  });
}

export function startCashSweep() {
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    try {
      await finalizeDueCash();
    } catch (error) {
      console.error("Cash confirmation sweep failed:", error.message);
    } finally {
      running = false;
    }
  }
  void run();
  const timer = setInterval(run, 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
