import React, { useCallback, useState } from "react";
import { View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import * as api from "./api";
import { Card, money, Pair } from "./design";
import { MotionButton as Button } from "./motion";
import { useStyles } from "./styles";
import { Text } from "./ui";

type Revenue = {
  id: string;
  name: string;
  sales: number;
  finalRevenue: number;
};
type Report = { month: string; currentMonth: string } & (
  { shops: Revenue[] } | { summary: Revenue }
);

const monthLabel = new Intl.DateTimeFormat("en-PH", {
  month: "long",
  year: "numeric",
  timeZone: "Asia/Manila",
});

function RevenueReport({
  route,
  month,
  changeMonth,
}: {
  route: string;
  month?: string;
  changeMonth: (month: string) => void;
}) {
  const s = useStyles();
  const [attempt, setAttempt] = useState(0);
  const path = month ? `${route}?month=${encodeURIComponent(month)}` : route;
  const [result, setResult] = useState<{
    path: string;
    attempt: number;
    report?: Report;
    error?: string;
  }>();

  useFocusEffect(
    useCallback(() => {
      let current = true;
      setResult(undefined);
      void api.request<Report>(path).then(
        (report) => {
          if (current) setResult({ path, attempt, report });
        },
        (error: unknown) => {
          if (current)
            setResult({
              path,
              attempt,
              error:
                error instanceof Error
                  ? error.message
                  : "Couldn’t load revenue.",
            });
        },
      );
      return () => {
        current = false;
      };
    }, [attempt, path]),
  );

  const response =
    result?.path === path && result.attempt === attempt ? result : undefined;
  const report = response?.report;
  if (response?.error)
    return (
      <Card>
        <Text style={s.error} accessibilityRole="alert">
          {response.error}
        </Text>
        <Button
          title="Retry"
          secondary
          onPress={() => setAttempt((value) => value + 1)}
        />
      </Card>
    );
  if (!report)
    return (
      <Text style={s.muted} accessibilityLiveRegion="polite">
        Loading revenue…
      </Text>
    );

  const dateForMonth = new Date(`${report.month}-01T00:00:00Z`);
  function move(delta: number) {
    const date = new Date(dateForMonth);
    date.setUTCMonth(date.getUTCMonth() + delta);
    changeMonth(date.toISOString().slice(0, 7));
  }
  const shops =
    "shops" in report
      ? [...report.shops].sort(
          (a, b) => b.sales - a.sales || a.name.localeCompare(b.name),
        )
      : [report.summary];
  return (
    <View style={{ gap: 12 }}>
      <View style={[s.between, { flexWrap: "wrap", gap: 8 }]}>
        <Button
          title="Previous"
          secondary
          disabled={report.month === "2000-01"}
          onPress={() => move(-1)}
        />
        <Text style={s.cardTitle}>{monthLabel.format(dateForMonth)}</Text>
        <Button
          title="Next"
          secondary
          disabled={report.month === report.currentMonth}
          onPress={() => move(1)}
        />
      </View>
      <Text style={s.small}>
        Confirmed PaPrint payments. Final revenue is after PaPrint’s 5% share.
      </Text>
      {!shops.length && (
        <Text style={s.body}>Approved shops will appear here.</Text>
      )}
      {shops.map((shop) => (
        <Card key={shop.id}>
          <Text style={s.cardTitle}>{shop.name}</Text>
          <Pair label="Revenue" value={money(shop.sales / 100)} />
          <Pair label="Final revenue" value={money(shop.finalRevenue / 100)} />
        </Card>
      ))}
    </View>
  );
}

export function AdminCommissions({ month }: { month?: string }) {
  return (
    <RevenueReport
      route="/admin/commissions"
      month={month}
      changeMonth={(next) => router.setParams({ month: next })}
    />
  );
}

export function OwnerCommissions() {
  const [month, setMonth] = useState<string>();
  return (
    <RevenueReport
      route="/workspace/commissions"
      month={month}
      changeMonth={setMonth}
    />
  );
}
