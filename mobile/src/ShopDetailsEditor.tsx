import React, { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as api from "./api";
import { Card, Field, Pair, money } from "./design";
import { MotionButton as Button } from "./motion";
import { ShopLocationPicker, type ShopLocation } from "./ShopLocationPicker";
import { useStyles } from "./styles";
import { Text } from "./ui";
import type { Shop, ShopDetailChanges } from "./types";

const fields = {
  name: "Shop name",
  representative: "Representative",
  email: "Business email",
  contact: "Contact number",
  hours: "Business hours",
  monoRate: "Black & white estimate per page (₱)",
  colorRate: "Minimum color estimate per page (₱)",
  colorRateMax: "Maximum color estimate per page (₱)",
} as const;
const keys = Object.keys(fields) as (keyof ShopDetailChanges)[];
const rateKeys = new Set(["monoRate", "colorRate", "colorRateMax"]);
const snapshot = (shop: Shop) =>
  Object.fromEntries(keys.map((key) => [key, String(shop[key] ?? "")]));
const display = (value: unknown) =>
  typeof value === "number"
    ? money(value)
    : typeof value === "string" && value
      ? value
      : "Not set";

export function ShopDetailsEditor({
  shop,
  admin = false,
  onSaved,
}: {
  shop: Shop;
  admin?: boolean;
  onSaved: (shop: Shop) => void;
}) {
  const s = useStyles();
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(() => snapshot(shop));
  const [baseline, setBaseline] = useState(values);
  const [version, setVersion] = useState(0);
  const [address, setAddress] = useState(shop.address);
  const [editLocation, setEditLocation] = useState(false);
  const [location, setLocation] = useState<ShopLocation>({
    address: shop.locationAddress || shop.address,
    coordinates: shop.coordinates ?? null,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const lock = useRef(false);
  const pending = shop.detailsRequest?.status === "pending";

  function open() {
    const current = snapshot(shop);
    setBaseline(current);
    setValues(current);
    setVersion(shop.__v ?? 0);
    setAddress(shop.address);
    setLocation({
      address: shop.locationAddress || shop.address,
      coordinates: shop.coordinates ?? null,
    });
    setEditLocation(false);
    setEditing(true);
    setError("");
    setNotice("");
  }

  async function save() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const changes: Record<string, unknown> = {};
      for (const key of keys) {
        const value = values[key].trim();
        if (value === baseline[key]) continue;
        if (rateKeys.has(key)) {
          if (key === "colorRateMax" && !value) changes[key] = null;
          else {
            if (
              !/^\d+(\.\d{1,2})?$/.test(value) ||
              Number(value) < 0.01 ||
              Number(value) > 1000
            )
              throw new Error(
                "Enter prices from ₱0.01 to ₱1,000 with up to two decimal places.",
              );
            changes[key] = Number(value);
          }
        } else changes[key] = value;
      }
      if (admin && address.trim() !== shop.address)
        changes.address = address.trim();
      if (admin && editLocation) {
        if (!location.coordinates)
          throw new Error("Choose the storefront pin on the map.");
        changes.location = location;
      }
      if (!Object.keys(changes).length)
        throw new Error("Change at least one shop detail first.");
      const next = await api.request<Shop>(
        admin
          ? `/admin/shops/${shop._id}/details`
          : "/workspace/details-request",
        {
          method: admin ? "PATCH" : "POST",
          body: JSON.stringify({ expectedVersion: version, changes }),
        },
      );
      onSaved(next);
      setEditing(false);
      setNotice(
        admin ? "Shop details updated." : "Shop details sent for approval.",
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Couldn’t save shop details.",
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <Card>
      <Text style={s.cardTitle}>Shop details</Text>
      {!admin && pending && (
        <>
          <Text style={s.body}>Changes are awaiting admin approval. Customers see your current details.</Text>
          {keys.filter((key) => Object.hasOwn(shop.detailsRequest!.changes, key)).map((key) => (
            <Pair key={key} label={`Requested ${fields[key].toLowerCase()}`} value={display(shop.detailsRequest!.changes[key])} />
          ))}
        </>
      )}
      {!admin && shop.detailsRequest?.status === "approved" && (
        <Text style={s.small}>Your latest changes were approved.</Text>
      )}
      {!admin && shop.detailsRequest?.status === "rejected" && (
        <Text style={s.error}>{shop.detailsRequest.reason}</Text>
      )}
      {notice && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      {editing ? (
        <>
          {!admin && (
            <Text style={s.small}>
              Send changes for approval. The storefront address and pin can be
              edited under Shop location.
            </Text>
          )}
          {keys.map((key) => (
            <Field
              key={key}
              label={fields[key]}
              value={values[key]}
              editable={!busy}
              keyboardType={
                rateKeys.has(key)
                  ? "decimal-pad"
                  : key === "email"
                    ? "email-address"
                    : key === "contact"
                      ? "phone-pad"
                      : "default"
              }
              onChangeText={(value) =>
                setValues((previous) => ({ ...previous, [key]: value }))
              }
            />
          ))}
          <Text style={s.small}>
            Pickup follows business hours. Use 8 AM–6 PM or Mon–Fri 8 AM–6 PM;
            Sat 9 AM–12 PM.
          </Text>
          {admin && (
            <>
              <Field
                label="Registered address"
                value={address}
                onChangeText={setAddress}
                editable={!busy}
              />
              {editLocation ? (
                <ShopLocationPicker value={location} onChange={setLocation} />
              ) : (
                <Button
                  title="Edit storefront location"
                  secondary
                  disabled={busy}
                  onPress={() => setEditLocation(true)}
                />
              )}
            </>
          )}
          <Button
            title={admin ? "Save shop details" : "Submit details for approval"}
            disabled={busy}
            loading={busy}
            onPress={() => void save()}
          />
          <Button
            title="Cancel editing"
            secondary
            disabled={busy}
            onPress={() => {
              setEditing(false);
              setError("");
            }}
          />
        </>
      ) : (
        <>
          {!admin &&
            keys.map((key) => (
              <Pair key={key} label={fields[key]} value={display(shop[key])} />
            ))}
          {(admin || !pending) && (
            <Button title="Edit shop details" secondary onPress={open} />
          )}
        </>
      )}
    </Card>
  );
}

function ReviewShopDetails({
  shop,
  onReviewed,
}: {
  shop: Shop;
  onReviewed: (shop: Shop) => void;
}) {
  const s = useStyles();
  const [reason, setReason] = useState("");
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const lock = useRef(false);
  const request = shop.detailsRequest!;
  async function decide(decision: "approved" | "rejected") {
    if (lock.current) return;
    lock.current = true;
    setAction(decision);
    setError("");
    try {
      onReviewed(
        await api.request<Shop>(`/admin/shops/${shop._id}/details-decision`, {
          method: "POST",
          body: JSON.stringify({
            requestId: request.requestId,
            decision,
            reason: reason.trim(),
          }),
        }),
      );
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "Couldn’t review changes.",
      );
    } finally {
      lock.current = false;
      setAction("");
    }
  }
  return (
    <Card>
      <Text style={s.cardTitle}>{shop.name}</Text>
      {keys
        .filter((key) => Object.hasOwn(request.changes, key))
        .map((key) => (
          <View key={key} style={{ gap: 4 }}>
            <Text style={s.fieldLabel}>{fields[key]}</Text>
            <Pair label="Current" value={display(shop[key])} />
            <Pair label="Requested" value={display(request.changes[key])} />
          </View>
        ))}
      <Field
        label="Reason for rejection"
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        editable={!action}
      />
      {error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <Button
        title="Approve shop changes"
        loading={action === "approved"}
        disabled={!!action}
        onPress={() => void decide("approved")}
      />
      <Button
        title="Reject shop changes"
        secondary
        loading={action === "rejected"}
        disabled={!!action || !reason.trim()}
        onPress={() => void decide("rejected")}
      />
    </Card>
  );
}

export function ShopDetailsReviews() {
  const s = useStyles();
  const [shops, setShops] = useState<Shop[]>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    const current = api.captureSession();
    try {
      const list = await api.request<Shop[]>("/admin/details-requests");
      if (current()) {
        setShops(list);
        setError("");
      }
    } catch (error) {
      if (current())
        setError(
          error instanceof Error
            ? error.message
            : "Couldn’t load shop changes.",
        );
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );
  return (
    <View style={{ gap: 14 }}>
      {notice && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {notice}
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      {!error && !shops?.length && (
        <Text style={s.body}>
          {shops ? "No shop changes awaiting review." : "Loading shop changes…"}
        </Text>
      )}
      <Button
        title="Refresh shop changes"
        secondary
        onPress={() => void load()}
      />
      {shops?.map((shop) => (
        <ReviewShopDetails
          key={shop.detailsRequest?.requestId}
          shop={shop}
          onReviewed={(next) => {
            setShops((previous) =>
              previous?.filter((item) => item._id !== next._id),
            );
            setNotice(
              next.detailsRequest?.status === "approved"
                ? "Shop changes approved."
                : "Shop changes rejected.",
            );
          }}
        />
      ))}
    </View>
  );
}
