import type { Order } from "./types";
export const isCancelledOrRejected = (order: Pick<Order, "status">) =>
  order.status === "Cancelled" || order.status === "Rejected";
export const isActiveOrder = (order: Pick<Order, "status">) =>
  ["Awaiting payment", "Queued", "Printing", "Ready for pickup"].includes(order.status);
export const isTerminalOrder = (order: Pick<Order, "status">) =>
  order.status === "Collected" || isCancelledOrRejected(order);
export const cashUnderReview = (order: Pick<Order, "cashConfirmation">) =>
  order.cashConfirmation?.state === "pending" ||
  order.cashConfirmation?.state === "disputed";
export const canEndOrder = (
  order: Pick<Order, "status" | "paymentStatus" | "cashConfirmation" | "gcashPayment">,
) =>
  (order.status === "Queued" || order.status === "Awaiting payment") &&
  (order.paymentStatus || "unpaid") === "unpaid" &&
  !cashUnderReview(order) &&
  order.gcashPayment?.state !== "pending" && order.gcashPayment?.state !== "disputed";
export const gcashLocked = (order: Pick<Order, "paymentMethod" | "paymentStatus">) =>
  order.paymentMethod === "gcash" && order.paymentStatus !== "paid";
export const paymentLabel = (
  order: Pick<Order, "status" | "paymentStatus" | "cashConfirmation" | "paymentMethod" | "gcashPayment">,
) =>
  isCancelledOrRejected(order)
    ? "No payment due"
    : order.paymentStatus === "paid"
      ? "Paid"
      : order.cashConfirmation?.state === "pending"
        ? "Awaiting shop confirmation"
        : order.cashConfirmation?.state === "disputed" || order.gcashPayment?.state === "disputed"
          ? "Payment under review"
          : order.gcashPayment?.state === "pending"
            ? "Awaiting GCash verification"
            : order.gcashPayment?.state === "dismissed"
              ? "GCash reference needs attention"
              : gcashLocked(order) ? "Awaiting GCash payment" : "Due on pickup";
