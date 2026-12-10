import React, { useState } from "react";
import { View } from "react-native";
import { Field, money } from "./design";
import { MotionButton as Button } from "./motion";
import { useStyles } from "./styles";
import { Text } from "./ui";
import type { Order, Shop } from "./types";

export const moneyRange = (min: number, max?: number | null) =>
  max == null ? money(min) : `${money(min)}–${money(max)}`;

export const hasColorRange = (shop: Pick<Shop, "colorRate" | "colorRateMax">) =>
  shop.colorRateMax != null && shop.colorRateMax > shop.colorRate;

const isPrice = (text: string) =>
  /^\d+(\.\d{1,2})?$/.test(text.trim()) && Number(text) >= 0.01;

export function colorRates(min: string, max: string) {
  const valid = (text: string) => isPrice(text) && Number(text) <= 1000;
  if (!valid(min) || (max.trim() && !valid(max)))
    throw new Error(
      "Enter color prices from ₱0.01 to ₱1,000 with up to two decimal places.",
    );
  const colorRate = Number(min);
  const colorRateMax = max.trim() ? Number(max) : null;
  if (colorRateMax !== null && colorRateMax <= colorRate)
    throw new Error("The maximum color price must be higher than the minimum.");
  return { colorRate, colorRateMax };
}

export function orderTotal(order: Order) {
  const quote = order.printQuote;
  return quote && !quote.offeredAt
    ? moneyRange(quote.amountMin, quote.amountMax)
    : money(order.amount);
}

export function ColorRateFields({
  min,
  max,
  setMin,
  setMax,
}: {
  min: string;
  max: string;
  setMin: (value: string) => void;
  setMax: (value: string) => void;
}) {
  const s = useStyles();
  return (
    <View style={{ gap: 10 }}>
      <Field
        label="Minimum color price per page (₱)"
        value={min}
        onChangeText={setMin}
        keyboardType="decimal-pad"
      />
      <Field
        label="Maximum color price per page (₱)"
        value={max}
        onChangeText={setMax}
        keyboardType="decimal-pad"
      />
      <Text style={s.small}>
        Set both prices to take color requests. Leave the maximum blank to offer
        black-and-white prints only.
      </Text>
    </View>
  );
}

export function ShopPrintQuote({
  order,
  busy,
  offer,
}: {
  order: Order;
  busy: boolean;
  offer: (amount: number) => void;
}) {
  const s = useStyles();
  const [amount, setAmount] = useState("");
  const quote = order.printQuote;
  if (!quote || order.status !== "Awaiting quote") return null;
  const total = Number(amount);
  const ranged = quote.amountMax !== undefined;
  const valid =
    isPrice(amount) &&
    total >= quote.amountMin &&
    total <= (quote.amountMax ?? quote.amountMin);
  return (
    <View style={{ gap: 10 }}>
      <Text style={s.small}>
        {ranged
          ? "Review the files and enter a final total within the displayed range."
          : "Review the files and send the fixed total for the requested settings."}
      </Text>
      {ranged && (
        <Field
          label="Final order total (₱)"
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          editable={!busy}
          maxLength={16}
        />
      )}
      <Button
        title="Send quote"
        loading={busy}
        disabled={busy || (ranged && !valid)}
        onPress={() => offer(ranged ? total : quote.amountMin)}
      />
    </View>
  );
}
