import { z } from "zod";
import { Order } from "./models.js";
import { publicShop } from "./fulfillment.js";
import { philippineMobile } from "./contact-validation.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const validId = /^[a-f\d]{24}$/i;
const reference = z
  .string()
  .trim()
  .regex(/^\d{13}$/);
const reason = z.string().trim().min(1).max(500);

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
  if (!order) throw fail(404, "GCash order not found.");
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
    { new: true, runValidators: true },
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
      { new: true, runValidators: true },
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
  app.get("/api/admin/gcash-payments", async (req, res) => {
    const { after } = req.query;
    if (
      after !== undefined &&
      (typeof after !== "string" || !validId.test(after))
    )
      throw fail(400, "Invalid review page.");
    const orders = await Order.find({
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
