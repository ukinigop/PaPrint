import { Order } from "./models.js";
import { publicShop } from "./fulfillment.js";

const pickupWindowMs = 30 * 60_000;
const readyAndPaid = {
  status: "Ready for pickup",
  paymentStatus: "paid",
  "cashConfirmation.state": { $nin: ["pending", "disputed"] },
};
const fail = (status, message) => Object.assign(new Error(message), { status });

export async function finalizeDuePickups(scope = {}, now = new Date()) {
  const result = await Order.updateMany(
    {
      ...scope,
      ...readyAndPaid,
      "pickupConfirmation.completeAfter": { $lte: now },
    },
    [
      {
        $set: {
          status: "Collected",
          "pickupConfirmation.completedAt": "$pickupConfirmation.completeAfter",
          "pickupConfirmation.completedBy": "timeout",
        },
      },
    ],
    { updatePipeline: true },
  );
  return result.modifiedCount;
}

export async function confirmPickup(
  id,
  scope,
  side,
  schedulePickup,
  now = new Date(),
) {
  if (!/^[a-f\d]{24}$/i.test(id)) throw fail(400, "Invalid order.");
  const filter = { ...scope, _id: id };
  await finalizeDuePickups(filter, now);
  const timestamp = `pickupConfirmation.${side}At`;
  const other = side === "shop" ? "customer" : "shop";
  const bothConfirmed = { $ifNull: [`$pickupConfirmation.${other}At`, false] };
  const update = await Order.findOneAndUpdate(
    {
      ...filter,
      ...readyAndPaid,
      [timestamp]: { $exists: false },
      $or: [
        { "pickupConfirmation.completeAfter": { $exists: false } },
        { "pickupConfirmation.completeAfter": { $gt: now } },
      ],
    },
    [
      {
        $set: {
          [timestamp]: now,
          "pickupConfirmation.completeAfter": {
            $ifNull: [
              "$pickupConfirmation.completeAfter",
              new Date(now.getTime() + pickupWindowMs),
            ],
          },
        },
      },
      {
        $set: {
          status: { $cond: [bothConfirmed, "Collected", "$status"] },
          "pickupConfirmation.completedAt": {
            $cond: [bothConfirmed, now, "$$REMOVE"],
          },
          "pickupConfirmation.completedBy": {
            $cond: [bothConfirmed, "both", "$$REMOVE"],
          },
        },
      },
    ],
    { returnDocument: "after", updatePipeline: true },
  ).populate(publicShop);
  const order = update ?? (await Order.findOne(filter).populate(publicShop));
  if (!order) throw fail(404, "Order not found.");
  if (order.status === "Collected") return order;
  if (!order.pickupConfirmation?.[`${side}At`])
    throw fail(
      409,
      "Pickup can be confirmed once the order is ready and paid.",
    );
  if (schedulePickup) {
    try {
      await schedulePickup(order.id, order.pickupConfirmation.completeAfter);
    } catch (error) {
      console.error(
        "Pickup scheduling failed. The scheduled sweep will retry completion.",
        error.message,
      );
    }
  }
  return order;
}

export function startPickupSweep() {
  const sweep = () =>
    finalizeDuePickups().catch((error) =>
      console.error("Pickup sweep failed:", error.message),
    );
  void sweep();
  return setInterval(sweep, 5000).unref();
}
