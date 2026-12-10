import React, { useState } from "react";
import { Switch, View } from "react-native";
import { Card, Field, LinkText, money, Pair } from "./design";
import { MotionButton as Button } from "./motion";
import { useStyles } from "./styles";
import type { GcashRecipient, Order, Shop } from "./types";
import { Text } from "./ui";
import { PrivatePhoto } from "./OwnerIdPhoto";
import { saveGcashQr } from "./api";
import { mobileNumberMessage, validPhone } from "./accountValidation";

export function CustomerGcashPayment({
  order,
  busy,
  submit,
}: {
  order: Order;
  busy: boolean;
  submit: (reference: string) => void;
}) {
  const s = useStyles();
  const [reference, setReference] = useState("");
  const [showQr, setShowQr] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const payment = order.gcashPayment;
  const awaiting = !payment || payment.state === "dismissed";
  async function saveQr() {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      await saveGcashQr(order._id);
    } catch {
      setSaveError("Couldn’t save the QR image. Please try again.");
    } finally {
      setSaving(false);
    }
  }
  return (
    <Card tint>
      {payment && (
        <Pair label="Submitted reference" value={payment.reference} />
      )}
      {payment?.state === "pending" && (
        <Text style={s.body}>
          The shop will check its GCash history before printing.
        </Text>
      )}
      {payment?.state === "disputed" && (
        <Text style={s.body}>
          PaPrint is reviewing your payment. Keep your GCash receipt for
          reference.
        </Text>
      )}
      {payment?.state === "dismissed" && (
        <>
          <Text style={s.body}>{payment.resolution?.reason}</Text>
          <Text style={s.small}>
            Check your receipt or contact the shop before paying again.
          </Text>
        </>
      )}
      {awaiting && order.gcashRecipient && (
        <>
          {!payment && (
            <Text style={s.body}>
              Send the exact total to the shop in GCash. Check the recipient
              before sending.
            </Text>
          )}
          <Pair label={order.printQuote?.offeredAt ? "Quoted total" : "Amount"} value={money(order.amount)} />
          <Pair label="Recipient" value={order.gcashRecipient.name} />
          <View style={{ gap: 4 }}>
            <Text style={s.fieldLabel}>GCash mobile number</Text>
            <Text selectable style={s.cardTitle}>
              {order.gcashRecipient.mobile}
            </Text>
          </View>
          {order.gcashQr && (
            <>
              <LinkText onPress={() => setShowQr(!showQr)}>
                {showQr ? "Hide payment QR" : "Show payment QR"}
              </LinkText>
              {showQr && (
                <>
                  <PrivatePhoto
                    route={`/orders/${order._id}/gcash-qr`}
                    label="Shop GCash payment QR"
                  />
                  <Button
                    title="Save GCash QR"
                    secondary
                    loading={saving}
                    onPress={() => void saveQr()}
                  />
                  {!!saveError && (
                    <Text style={s.error} accessibilityRole="alert">
                      {saveError}
                    </Text>
                  )}
                </>
              )}
            </>
          )}
          <Field
            label="13-digit transaction reference"
            value={reference}
            onChangeText={(value) => setReference(value.replace(/\D/g, ""))}
            keyboardType="number-pad"
            maxLength={13}
            editable={!busy}
          />
          <Button
            title="Submit payment reference"
            loading={busy}
            disabled={
              !/^\d{13}$/.test(reference) || reference === payment?.reference
            }
            onPress={() => submit(reference)}
          />
        </>
      )}
    </Card>
  );
}

export function ShopGcashPayment({
  order,
  busy,
  confirm,
  dispute,
}: {
  order: Order;
  busy: boolean;
  confirm: () => void;
  dispute: (reason: string) => void;
}) {
  const s = useStyles();
  const [showDispute, setShowDispute] = useState(false);
  const [reason, setReason] = useState("");
  const payment = order.gcashPayment;
  return (
    <>
      {payment && <Pair label="GCash reference" value={payment.reference} />}
      {payment?.state === "disputed" && (
        <Text style={s.body}>
          PaPrint is reviewing this payment. {payment.dispute?.reason}
        </Text>
      )}
      {payment?.state === "dismissed" && (
        <Text style={s.body}>
          Waiting for a corrected reference from the customer.
        </Text>
      )}
      {order.gcashRecipient && order.paymentStatus !== "paid" && (
        <Pair label="Recipient" value={order.gcashRecipient.mobile} />
      )}
      {payment?.state === "pending" && (
        <>
          <Text style={s.body}>
            Match the reference and {money(order.amount)} to a successful
            payment in your GCash history.
          </Text>
          {!showDispute ? (
            <>
              <Button
                title="Confirm GCash payment"
                disabled={busy}
                onPress={confirm}
              />
              <Button
                title="Report payment issue"
                secondary
                disabled={busy}
                onPress={() => setShowDispute(true)}
              />
            </>
          ) : (
            <>
              <Field
                label="What did you find in GCash?"
                value={reason}
                onChangeText={setReason}
                maxLength={500}
                multiline
                editable={!busy}
              />
              <Button
                title="Send for admin review"
                disabled={busy || !reason.trim()}
                onPress={() => dispute(reason.trim())}
              />
              <Button
                title="Back to payment"
                secondary
                disabled={busy}
                onPress={() => setShowDispute(false)}
              />
            </>
          )}
        </>
      )}
    </>
  );
}

export function ShopGcashSettings({
  shop,
  busy,
  save,
  uploadQr,
  uploadingQr,
}: {
  shop: Shop;
  busy: boolean;
  save: (recipient: GcashRecipient | null) => void;
  uploadQr: () => void;
  uploadingQr: boolean;
}) {
  const s = useStyles();
  const [enabled, setEnabled] = useState(Boolean(shop.acceptsGcash));
  const [name, setName] = useState(shop.gcashRecipient?.name ?? "");
  const [mobile, setMobile] = useState(shop.gcashRecipient?.mobile ?? "");
  const changed =
    enabled !== Boolean(shop.acceptsGcash) ||
    (enabled &&
      (name.trim() !== shop.gcashRecipient?.name ||
        mobile !== shop.gcashRecipient?.mobile));
  return (
    <Card>
      <Text style={s.cardTitle}>GCash payments</Text>
      <View style={s.between}>
        <Text style={s.body}>Require GCash before printing</Text>
        <Switch
          accessibilityLabel="Require GCash before printing"
          value={enabled}
          onValueChange={setEnabled}
          disabled={busy}
        />
      </View>
      <Text style={s.small}>
        GCash is required for new bookings. Customers pay your shop directly.
        Turning it off pauses new orders.
      </Text>
      {enabled && (
        <>
          <Field
            label="GCash business name"
            value={name}
            onChangeText={setName}
            maxLength={100}
            editable={!busy && !shop.acceptsGcash}
          />
          <Field
            label="GCash mobile number"
            value={mobile}
            onChangeText={setMobile}
            maxLength={24}
            keyboardType="phone-pad"
            editable={!busy && !shop.acceptsGcash}
          />
          {!!mobile && !validPhone(mobile) && (
            <Text style={s.small}>{mobileNumberMessage}</Text>
          )}
        </>
      )}
      <GcashQrUpload
        qr={shop.gcashQr}
        upload={uploadQr}
        loading={uploadingQr}
        disabled={busy || Boolean(shop.acceptsGcash)}
      />
      {shop.acceptsGcash && (
        <Text style={s.small}>
          Turn off GCash to change the payment account or QR.
        </Text>
      )}
      <Button
        title="Save payment settings"
        disabled={
          busy ||
          !changed ||
          (enabled &&
            (!shop.gcashQr ||
              name.trim().length < 2 ||
              !validPhone(mobile)))
        }
        onPress={() => save(enabled ? { name: name.trim(), mobile } : null)}
      />
    </Card>
  );
}

export function GcashQrUpload({
  qr,
  upload,
  loading,
  disabled,
}: {
  qr?: Shop["gcashQr"];
  upload: () => void;
  loading: boolean;
  disabled: boolean;
}) {
  const s = useStyles();
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.fieldLabel}>GCash business QR</Text>
      {qr ? (
        <PrivatePhoto
          key={qr._id}
          route={`/workspace/gcash-qr/${qr._id}`}
          label="Uploaded GCash business QR"
        />
      ) : (
        <Text style={s.small}>
          Upload the merchant QR customers use to pay your shop. JPG, PNG, or
          WebP up to 3 MB.
        </Text>
      )}
      <Button
        title={qr ? "Replace GCash QR" : "Upload GCash QR"}
        secondary
        disabled={disabled}
        loading={loading}
        onPress={upload}
      />
    </View>
  );
}
