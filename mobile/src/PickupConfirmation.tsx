import React from "react";
import { Text } from "./ui";
import { useStyles } from "./styles";
import { MotionButton as Button } from "./motion";
import { pickupTimeLabel } from "./pickupEstimate";
import type { Order } from "./types";

export function PickupConfirmation({
  order,
  side,
  busy,
  onConfirm,
}: {
  order: Order;
  side: "customer" | "shop";
  busy: boolean;
  onConfirm: () => void;
}) {
  const s = useStyles();
  const pickup = order.pickupConfirmation;
  if (pickup?.completedBy)
    return (
      <Text style={s.body}>
        {pickup.completedBy === "both"
          ? "Both sides confirmed pickup."
          : "Pickup was completed automatically after 30 minutes."}
      </Text>
    );
  if (order.status !== "Ready for pickup" || order.paymentStatus !== "paid")
    return null;
  const confirmed = side === "shop" ? pickup?.shopAt : pickup?.customerAt;
  const other = side === "shop" ? "customer" : "shop";
  return (
    <>
      <Text style={s.cardTitle}>Pickup confirmation</Text>
      {confirmed ? (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          You confirmed pickup. Waiting for the {other}.
        </Text>
      ) : (
        <Text style={s.body}>
          {pickup?.completeAfter
            ? `The ${other} confirmed pickup. Confirm once the prints have been handed over.`
            : "Confirm once the prints have been handed over. The order completes when both sides confirm or 30 minutes after the first confirmation."}
        </Text>
      )}
      {pickup?.completeAfter && (
        <Text style={s.small}>
          Automatic completion at {pickupTimeLabel(pickup.completeAfter)}.
        </Text>
      )}
      {!confirmed && (
        <Button title="Confirm pickup" disabled={busy} onPress={onConfirm} />
      )}
    </>
  );
}
