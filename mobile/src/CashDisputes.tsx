import React, { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { useFocusEffect } from "expo-router";
import * as api from "./api";
import { Card, Field, money, orderCode, Pair } from "./design";
import { MotionButton as Button, SuccessNotice } from "./motion";
import { pickupTimeLabel } from "./pickupEstimate";
import { useStyles } from "./styles";
import type { CashConfirmation } from "./types";
import { Text } from "./ui";

type Item = {
  _id: string;
  amount: number;
  shop?: { name: string; contact?: string };
  cashConfirmation: CashConfirmation;
};
type Page = { items: Item[]; next: string | null };

export function CashDisputes() {
  const s = useStyles();
  const [page, setPage] = useState<Page>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState("");
  const generation = useRef(0);
  const lock = useRef(false);

  const load = useCallback(async (after?: string) => {
    const request = ++generation.current;
    setError("");
    setLoading(true);
    try {
      const result = await api.request<Page>(
        `/admin/cash-disputes${after ? `?after=${encodeURIComponent(after)}` : ""}`,
      );
      if (request === generation.current) setPage(result);
    } catch (err) {
      if (request === generation.current)
        setError(
          err instanceof Error ? err.message : "Unable to load disputes.",
        );
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load]),
  );

  async function resolve(
    id: string,
    decision: "confirm" | "dismiss",
    reason: string,
  ) {
    if (lock.current) return;
    lock.current = true;
    setActive(`${id}:${decision}`);
    setError("");
    setNotice("");
    try {
      await api.request(`/admin/cash-disputes/${id}/resolve`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      });
      setNotice(
        decision === "confirm"
          ? "Payment confirmed. Commission recorded."
          : "Cash report dismissed.",
      );
      setPage(
        (previous) =>
          previous && {
            ...previous,
            items: previous.items.filter((item) => item._id !== id),
          },
      );
    } catch (err) {
      if ((err as { status?: number }).status === 409) await load();
      setError(
        err instanceof Error ? err.message : "Unable to resolve this dispute.",
      );
    } finally {
      lock.current = false;
      setActive("");
    }
  }

  return (
    <View style={{ gap: 14 }}>
      <View style={[s.between, { flexWrap: "wrap" }]}>
        <Text style={s.body}>
          {loading
            ? "Loading cash disputes…"
            : "Review reports the shop disputed before the deadline."}
        </Text>
        <Button
          title="Refresh"
          secondary
          disabled={loading || !!active}
          onPress={() => void load()}
        />
      </View>
      {!!notice && <SuccessNotice>{notice}</SuccessNotice>}
      {!!error && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {!loading && !error && !page?.items.length && !page?.next && (
        <Text style={s.muted}>No cash disputes to review.</Text>
      )}
      {page?.items.map((item) => (
        <DisputeCard
          key={item._id}
          item={item}
          active={active}
          disabled={loading || !!active}
          resolve={resolve}
        />
      ))}
      {!!page?.next && (
        <Button
          title="Next page"
          secondary
          disabled={loading || !!active}
          onPress={() => void load(page.next!)}
        />
      )}
    </View>
  );
}

function DisputeCard({
  item,
  active,
  disabled,
  resolve,
}: {
  item: Item;
  active: string;
  disabled: boolean;
  resolve: (
    id: string,
    decision: "confirm" | "dismiss",
    reason: string,
  ) => Promise<void>;
}) {
  const s = useStyles();
  const [reason, setReason] = useState("");
  const { reportedAt, dispute } = item.cashConfirmation;
  return (
    <Card>
      <Text style={s.cardTitle}>
        {item.shop?.name || "Shop"} · {orderCode(item._id)}
      </Text>
      <Pair label="Reported cash" value={money(item.amount)} />
      <Pair label="Customer confirmation" value={pickupTimeLabel(reportedAt)} />
      {item.shop?.contact && (
        <Pair label="Shop contact" value={item.shop.contact} />
      )}
      {dispute && (
        <>
          <Pair label="Disputed" value={pickupTimeLabel(dispute.at)} />
          <Text style={s.body}>{dispute.reason}</Text>
        </>
      )}
      <Field
        label="Decision reason"
        value={reason}
        onChangeText={setReason}
        maxLength={500}
        multiline
        editable={!disabled}
      />
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
        <Button
          title="Confirm payment"
          disabled={disabled || !reason.trim()}
          loading={active === `${item._id}:confirm`}
          onPress={() => void resolve(item._id, "confirm", reason.trim())}
        />
        <Button
          title="Dismiss report"
          secondary
          disabled={disabled || !reason.trim()}
          loading={active === `${item._id}:dismiss`}
          onPress={() => void resolve(item._id, "dismiss", reason.trim())}
        />
      </View>
    </Card>
  );
}
