import React, { useState } from "react";
import { Card, Field, money, Pair } from "./design";
import { MotionButton as Button } from "./motion";
import { isActiveOrder } from "./orderStatus";
import { pickupTimeLabel } from "./pickupEstimate";
import { useStyles } from "./styles";
import type { CashConfirmation, Order } from "./types";
import { Text } from "./ui";

export function CashPickupDetails({
  confirmation,
}: {
  confirmation: CashConfirmation;
}) {
  const s = useStyles();
  const { state, deadline, dispute, resolution } = confirmation;
  if (state === "pending")
    return (
      <>
        <Text style={s.body}>
          The customer reported collecting this order and paying the full amount
          in cash.
        </Text>
        <Pair label="Auto-confirms" value={pickupTimeLabel(deadline)} />
      </>
    );
  if (state === "disputed")
    return (
      <>
        <Text style={s.body}>PaPrint is reviewing the shop’s dispute.</Text>
        {dispute && <Text style={s.body}>{dispute.reason}</Text>}
      </>
    );
  if (!resolution) return null;
  const label =
    state === "dismissed"
      ? "Payment report dismissed by PaPrint"
      : resolution.source === "automatic"
        ? "Auto-confirmed from the customer’s report"
        : resolution.source === "shop"
          ? "Payment confirmed by the shop"
          : "Payment confirmed by PaPrint";
  return (
    <>
      <Text style={s.body}>{label}</Text>
      <Text style={s.small}>{pickupTimeLabel(resolution.at)}</Text>
      {!!resolution.reason && <Text style={s.body}>{resolution.reason}</Text>}
    </>
  );
}

export function CustomerCashPickup({
  order,
  busy,
  onConfirm,
}: {
  order: Order;
  busy: boolean;
  onConfirm: () => Promise<void>;
}) {
  const s = useStyles();
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);
  if (order.cashConfirmation)
    return (
      <Card tint>
        <Text style={s.cardTitle}>Cash pickup</Text>
        <CashPickupDetails confirmation={order.cashConfirmation} />
      </Card>
    );
  if (order.paymentMethod === "gcash" || !isActiveOrder(order)) return null;
  return (
    <Card>
      <Text style={s.cardTitle}>Picked up your prints?</Text>
      {confirming && (
        <Text style={s.body}>
          Confirm after you’ve received your prints and paid{" "}
          {money(order.amount)} in cash. The shop has two hours to respond.
        </Text>
      )}
      {confirming ? (
        <>
          <Button
            title={`I picked up and paid ${money(order.amount)}`}
            disabled={busy && !sending}
            loading={sending}
            onPress={() => {
              setSending(true);
              void onConfirm().finally(() => setSending(false));
            }}
          />
          <Button
            title="Go back"
            secondary
            disabled={busy}
            onPress={() => setConfirming(false)}
          />
        </>
      ) : (
        <Button
          title="Confirm cash pickup"
          secondary
          disabled={busy}
          onPress={() => setConfirming(true)}
        />
      )}
    </Card>
  );
}

export function ShopCashResponse({
  amount,
  busy,
  confirming,
  disputing,
  confirm,
  dispute,
}: {
  amount: number;
  busy: boolean;
  confirming: boolean;
  disputing: boolean;
  confirm: () => void;
  dispute: (reason: string) => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  return reason === null ? (
    <>
      <Button
        title={`Confirm ${money(amount)} received`}
        disabled={busy}
        loading={confirming}
        onPress={confirm}
      />
      <Button
        title="Dispute payment"
        secondary
        disabled={busy}
        onPress={() => setReason("")}
      />
    </>
  ) : (
    <>
      <Field
        label="Why are you disputing the payment?"
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        editable={!busy}
        multiline
      />
      <Button
        title="Submit dispute"
        loading={disputing}
        disabled={busy || !reason.trim()}
        onPress={() => dispute(reason.trim())}
      />
      <Button
        title="Go back"
        secondary
        disabled={busy}
        onPress={() => setReason(null)}
      />
    </>
  );
}
