import React, { useCallback, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useFocusEffect } from "expo-router";
import { request } from "./api";
import { useAppearance } from "./Appearance";
import { GcashPaymentReviews } from "./GcashPaymentReviews";
import { Card, money, orderCode, Pair, Pill, Segments } from "./design";
import { MotionButton as Button } from "./motion";
import { pickupTimeLabel } from "./pickupEstimate";
import { useStyles } from "./styles";
import { Text } from "./ui";

type Shop = { _id: string; name: string; address?: string; removed: boolean };
type Transaction = {
  _id: string;
  amount: number;
  paidAt: string;
  reference: string;
  verifiedBy?: "shop" | "admin";
};
type Page = { items: Transaction[]; next: string | null };

export function AdminGcashPayments() {
  const [view, setView] = useState<"Verified payments" | "Needs review">(
    "Verified payments",
  );
  const [shopId, setShopId] = useState("");
  return (
    <View style={{ gap: 14 }}>
      <Segments
        values={["Verified payments", "Needs review"]}
        value={view}
        onChange={setView}
      />
      {view === "Verified payments" ? (
        <VerifiedPayments shopId={shopId} setShopId={setShopId} />
      ) : (
        <GcashPaymentReviews />
      )}
    </View>
  );
}

function VerifiedPayments({
  shopId,
  setShopId,
}: {
  shopId: string;
  setShopId: (id: string) => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const [shops, setShops] = useState<Shop[]>();
  const [error, setError] = useState("");
  const [selecting, setSelecting] = useState(!shopId);
  const shop = shops?.find((row) => row._id === shopId);
  const reload = useRef<() => void>(() => {});
  useFocusEffect(
    useCallback(() => {
      let active = true;
      async function load() {
        setError("");
        try {
          const next = await request<Shop[]>("/admin/gcash-transactions/shops");
          if (active) setShops(next);
        } catch (err) {
          if (active)
            setError(
              err instanceof Error ? err.message : "Couldn’t load shops.",
            );
        }
      }
      reload.current = () => void load();
      void load();
      return () => {
        active = false;
        reload.current = () => {};
      };
    }, []),
  );

  return (
    <View style={{ gap: 14 }}>
      <Card>
        <Text style={s.cardTitle}>Payments by shop</Text>
        <Text style={s.small}>
          PaPrint records payments for orders once the GCash reference is
          verified.
        </Text>
        {error ? (
          <>
            <Text style={s.error} accessibilityRole="alert">
              {error}
            </Text>
            <Button
              title="Retry shops"
              secondary
              onPress={() => reload.current()}
            />
          </>
        ) : !shops ? (
          <Text style={s.small}>Loading shops…</Text>
        ) : !shops.length ? (
          <Text style={s.small}>No shops available.</Text>
        ) : (
          <>
            {shop && (
              <Button
                title={selecting ? "Hide shop list" : "Choose another shop"}
                secondary
                onPress={() => setSelecting((previous) => !previous)}
              />
            )}
            {(selecting || !shop) &&
              shops.map((row) => (
                <Pressable
                  key={row._id}
                  accessibilityRole="button"
                  accessibilityState={{ selected: shopId === row._id }}
                  accessibilityLabel={`Select ${row.name}${row.address ? `, ${row.address}` : ""}${row.removed ? ", removed shop" : ""}`}
                  onPress={() => {
                    setShopId(row._id);
                    setSelecting(false);
                  }}
                  style={({ pressed }) => ({
                    borderTopWidth: 1,
                    borderColor: colors.line,
                    padding: 10,
                    gap: 3,
                    backgroundColor:
                      pressed || shopId === row._id
                        ? colors.soft
                        : colors.surface,
                  })}
                >
                  <Text style={s.fieldLabel}>
                    {row.name}
                    {row.removed ? " · Removed" : ""}
                  </Text>
                  {!!row.address && <Text style={s.small}>{row.address}</Text>}
                </Pressable>
              ))}
          </>
        )}
      </Card>
      {shop ? (
        <TransactionList key={shop._id} shop={shop} />
      ) : (
        !!shops?.length && (
          <Text style={s.small}>
            Select a shop to view its verified payments.
          </Text>
        )
      )}
    </View>
  );
}

function TransactionList({ shop }: { shop: Shop }) {
  const s = useStyles();
  const [page, setPage] = useState<Page>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const load = useCallback(
    async (after?: string) => {
      const current = ++generation.current;
      setLoading(true);
      setError("");
      try {
        const next = await request<Page>(
          `/admin/gcash-transactions?shopId=${shop._id}${after ? `&after=${after}` : ""}`,
        );
        if (current === generation.current)
          setPage((previous) =>
            after && previous
              ? { items: [...previous.items, ...next.items], next: next.next }
              : next,
          );
      } catch (err) {
        if (current === generation.current)
          setError(
            err instanceof Error ? err.message : "Couldn’t load transactions.",
          );
      } finally {
        if (current === generation.current) setLoading(false);
      }
    },
    [shop._id],
  );
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        generation.current++;
      };
    }, [load]),
  );

  return (
    <View style={{ gap: 12 }}>
      <View style={[s.between, { flexWrap: "wrap" }]}>
        <Text accessibilityRole="header" style={s.cardTitle}>
          {shop.name}
        </Text>
        <Button
          title="Refresh payments"
          secondary
          disabled={loading}
          onPress={() => void load()}
        />
      </View>
      {error && (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      )}
      {loading && <Text style={s.small}>Loading verified payments…</Text>}
      {!loading && !error && !page?.items.length && (
        <Text style={s.body}>
          No verified GCash payments for this shop yet.
        </Text>
      )}
      {page?.items.map((item) => (
        <Card key={item._id}>
          <View style={[s.between, { flexWrap: "wrap" }]}>
            <Text style={s.cardTitle}>{money(item.amount)}</Text>
            <Pill tone="positive">Verified</Pill>
          </View>
          <Pair label="Order" value={orderCode(item._id)} />
          <Pair label="GCash reference" value={item.reference} />
          <Pair label="Verified on" value={pickupTimeLabel(item.paidAt)} />
          {item.verifiedBy && (
            <Pair
              label="Verified by"
              value={item.verifiedBy === "admin" ? "PaPrint admin" : "Shop"}
            />
          )}
        </Card>
      ))}
      {page?.next && (
        <Button
          title="Load earlier payments"
          secondary
          disabled={loading}
          onPress={() => void load(page.next!)}
        />
      )}
    </View>
  );
}
