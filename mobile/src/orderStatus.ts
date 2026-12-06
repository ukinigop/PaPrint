import type { Order } from "./types";
export const isCancelledOrRejected = (order: Pick<Order, "status">) =>
  order.status === "Cancelled" || order.status === "Rejected";
export const isActiveOrder = (order: Pick<Order, "status">) =>
  ["Queued", "Printing", "Ready for pickup"].includes(order.status);
export const isTerminalOrder = (order: Pick<Order, "status">) =>
  order.status === "Collected" || isCancelledOrRejected(order);
export const cashUnderReview = (order: Pick<Order, "cashConfirmation">) =>
  order.cashConfirmation?.state === "pending" ||
  order.cashConfirmation?.state === "disputed";
export const canEndOrder = (
  order: Pick<Order, "status" | "paymentStatus" | "cashConfirmation">,
) =>
  order.status === "Queued" &&
  (order.paymentStatus || "unpaid") === "unpaid" &&
  !cashUnderReview(order);
export const paymentLabel = (
  order: Pick<Order, "status" | "paymentStatus" | "cashConfirmation">,
) =>
  isCancelledOrRejected(order)
    ? "No payment due"
    : order.paymentStatus === "paid"
      ? "Paid"
      : order.cashConfirmation?.state === "pending"
        ? "Awaiting shop confirmation"
        : order.cashConfirmation?.state === "disputed"
          ? "Payment under review"
          : "Due on pickup";
