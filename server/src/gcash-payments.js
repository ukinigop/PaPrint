import { z } from "zod";
import { Order, Shop } from "./models.js";
import { publicShop } from "./fulfillment.js";
import { philippineMobile } from "./contact-validation.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const validId = /^[a-f\d]{24}$/i;
const reference = z
  .string()
  .trim()
  .regex(/^\d{13}$/);
const reason = z.string().trim().min(1).max(500);
const approvedShop = { registrationStatus: "approved", deletedAt: null };

export const gcashRecipientSchema = z
  .object({
    name: z.string().trim().min(2).max(100),
    mobile: philippineMobile,
  })
  .strict();

function scope(id, filter) {
  if (!validId.test(id)) throw fail(400, "Invalid order.");
  return { _id: id, ...filter, paymentMethod: "gcash" };
}

async function findOrder(filter) {
  const order = await Order.findOne(filter).populate(publicShop);
  if (!order?.shop || order.shop.deletedAt) throw fail(404, "GCash order not found.");
  return order;
}

export async function submitGcashReference(id, customer, body) {
  const parsed = z.object({ reference }).strict().safeParse(body);
  if (!parsed.success)
    throw fail(400, "Enter the 13-digit GCash reference number.");
  const orderFilter = scope(id, { customer });
  const value = parsed.data.reference;
  const updated = await Order.findOneAndUpdate(
    {
      ...orderFilter,
      status: "Awaiting payment",
      paymentStatus: "unpaid",
      $or: [
        { "gcashPayment.state": { $exists: false } },
        {
          "gcashPayment.state": "dismissed",
          "gcashPayment.reference": { $ne: value },
        },
      ],
    },
    {
      $set: {
        gcashPayment: {
          reference: value,
          state: "pending",
          submittedAt: new Date(),
        },
      },
    },
    { returnDocument: "after", runValidators: true },
  ).populate(publicShop);
  if (updated) return updated;
  const order = await findOrder(orderFilter);
  if (
    order.gcashPayment?.reference === value &&
    order.gcashPayment.state !== "dismissed"
  )
    return order;
  throw fail(
    409,
    "This order cannot accept that reference. Refresh to see its current payment status.",
  );
}

export async function reviewGcashPayment({ id, shop, actor, body }) {
  const source = shop ? "shop" : "admin";
  const parsed = z
    .object({
      reference,
      decision: shop
        ? z.enum(["confirm", "dispute"])
        : z.enum(["confirm", "dismiss"]),
      reason: reason.optional(),
    })
    .strict()
    .safeParse(body);
  if (
    !parsed.success ||
    ((!shop || parsed.data.decision === "dispute") && !parsed.data.reason)
  )
    throw fail(
      400,
      "Choose a payment outcome and add a reason when requested.",
    );

  const { reference: value, decision } = parsed.data;
  const filter = scope(id, shop ? { shop } : {});
  if (!shop) {
    const order = await Order.findOne(filter).select("shop").lean();
    if (!order || !(await Shop.exists({ ...approvedShop, _id: order.shop })))
      throw fail(404, "GCash order not found.");
  }
  const now = new Date();
  const details = { reason: parsed.data.reason, at: now, actor };
  const state = {
    confirm: "confirmed",
    dispute: "disputed",
    dismiss: "dismissed",
  }[decision];
  const fields = {
    "gcashPayment.state": state,
    ...(decision === "dispute"
      ? { "gcashPayment.dispute": details }
      : { "gcashPayment.resolution": { ...details, source } }),
    ...(decision === "confirm"
      ? { status: "Queued", paymentStatus: "paid", paidAt: now }
      : {}),
  };
  let updated;
  try {
    updated = await Order.findOneAndUpdate(
      {
        ...filter,
        status: "Awaiting payment",
        paymentStatus: "unpaid",
        "gcashPayment.reference": value,
        "gcashPayment.state": shop
          ? "pending"
          : { $in: ["pending", "disputed"] },
      },
      { $set: fields },
      { returnDocument: "after", runValidators: true },
    ).populate(publicShop);
  } catch (error) {
    if (error.code === 11000)
      throw fail(
        409,
        "That GCash reference already paid another order for this shop.",
      );
    throw error;
  }
  if (updated) return updated;
  const order = await findOrder(filter);
  if (
    order.gcashPayment?.reference === value &&
    order.gcashPayment.state === state
  )
    return order;
  throw fail(
    409,
    "The payment has changed. Refresh and verify the latest reference.",
  );
}

export function installGcashAdmin(app) {
  const successful = {
    paymentMethod: "gcash",
    paymentStatus: "paid",
    "gcashPayment.state": "confirmed",
    paidAt: { $type: "date" },
  };
  app.get("/api/admin/gcash-transactions/shops", async (req, res) => {
    const shops = await Shop.find(approvedShop)
      .select("name address locationAddress")
      .sort({ name: 1, _id: 1 })
      .lean();
    res.set("Cache-Control", "private, no-store").json(
      shops.map((shop) => ({
        _id: shop._id,
        name: shop.name,
        address: shop.locationAddress || shop.address,
      })),
    );
  });

  app.get("/api/admin/gcash-transactions", async (req, res) => {
    const { shopId, after } = req.query;
    if (
      typeof shopId !== "string" ||
      !validId.test(shopId) ||
      (after !== undefined &&
        (typeof after !== "string" || !validId.test(after)))
    )
      throw fail(400, "Select a valid shop and transaction page.");
    if (!(await Shop.exists({ ...approvedShop, _id: shopId })))
      throw fail(404, "Approved shop not found.");
    const filter = { ...successful, shop: shopId };
    let page = filter;
    if (after) {
      const cursor = await Order.findOne({ ...filter, _id: after })
        .select("paidAt")
        .lean();
      if (!cursor) throw fail(404, "Transaction page not found for this shop.");
      page = {
        ...filter,
        $or: [
          { paidAt: { $lt: cursor.paidAt } },
          { paidAt: cursor.paidAt, _id: { $lt: cursor._id } },
        ],
      };
    }
    const orders = await Order.find(page)
      .select(
        "amount paidAt gcashPayment.reference gcashPayment.resolution.source",
      )
      .sort({ paidAt: -1, _id: -1 })
      .limit(51)
      .lean();
    const items = orders.slice(0, 50).map((order) => ({
      _id: order._id,
      amount: order.amount,
      paidAt: order.paidAt,
      reference: order.gcashPayment.reference,
      verifiedBy: order.gcashPayment.resolution?.source,
    }));
    res
      .set("Cache-Control", "private, no-store")
      .json({ items, next: orders.length > 50 ? items.at(-1)._id : null });
  });

  app.get("/api/admin/gcash-payments", async (req, res) => {
    const { after } = req.query;
    if (
      after !== undefined &&
      (typeof after !== "string" || !validId.test(after))
    )
      throw fail(400, "Invalid review page.");
    const shops = await Shop.distinct("_id", approvedShop);
    const orders = await Order.find({
      shop: { $in: shops },
      paymentMethod: "gcash",
      status: "Awaiting payment",
      "gcashPayment.state": { $in: ["pending", "disputed"] },
      ...(after ? { _id: { $gt: after } } : {}),
    })
      .select("shop amount gcashPayment gcashRecipient")
      .populate("shop", "name contact")
      .sort({ _id: 1 })
      .limit(51);
    const items = orders.slice(0, 50);
    res
      .set("Cache-Control", "private, no-store")
      .json({ items, next: orders.length > 50 ? items.at(-1).id : null });
  });

  app.post("/api/admin/gcash-payments/:id/resolve", async (req, res) => {
    await reviewGcashPayment({
      id: req.params.id,
      actor: req.user.id,
      body: req.body,
    });
    res.json({ ok: true });
  });
}
