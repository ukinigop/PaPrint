import React, { useCallback, useRef, useState } from "react";
import { View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import * as api from "./api";
import {
  Card,
  Field,
  LinkText,
  money,
  orderCode,
  Pair,
  Segments,
} from "./design";
import { MotionButton as Button, SuccessNotice } from "./motion";
import { useStyles } from "./styles";
import { Text } from "./ui";

type Summary = {
  id: string;
  name: string;
  removed: boolean;
  rateBps: number | null;
  openingBalance: number;
  sales: number;
  commission: number;
  remitted: number;
  adjustments: number;
  balance: number;
  staleCount: number;
};
type Period = { month: string; currentMonth: string };
type EntryKind = "remittance" | "credit" | "debit";
type Statement = Period & {
  summary: Summary;
  dueOn: string | null;
  orders: {
    _id: string;
    paidAt: string;
    amount: number;
    commissionRateBps?: number;
    commissionCentavos?: number;
  }[];
  entries: {
    _id: string;
    kind: EntryKind;
    centavos: number;
    reference: string;
    note?: string;
    recordedAt: string;
  }[];
  stale: { _id: string; readyAt: string; amount: number }[];
};
type Overview = Period & { shops: Summary[] };

const asMoney = (centavos: number) => money(centavos / 100);
const rateLabel = (rate: number | null | undefined) =>
  rate == null ? "No rate set" : `${rate / 100}%`;
const dateLabel = new Intl.DateTimeFormat("en-PH", {
  dateStyle: "medium",
  timeZone: "Asia/Manila",
});
const monthLabel = new Intl.DateTimeFormat("en-PH", {
  month: "long",
  year: "numeric",
  timeZone: "Asia/Manila",
});
const monthDate = (month: string) => new Date(`${month}-01T00:00:00Z`);
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : "Please try again.";

function useCommissionResource<T>(route: string, month: string | undefined) {
  const path = month ? `${route}?month=${encodeURIComponent(month)}` : route;
  const [resource, setResource] = useState<{
    path: string;
    revision: number;
    data?: T;
    error?: string;
  }>();
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setResource(undefined);
      void api.request<T>(path).then(
        (data) => {
          if (active) setResource({ path, revision, data });
        },
        (error) => {
          if (active) setResource({ path, revision, error: errorText(error) });
        },
      );
      return () => {
        active = false;
      };
    }, [path, revision]),
  );
  return {
    state:
      resource?.path === path && resource.revision === revision
        ? resource
        : undefined,
    refresh,
  };
}

function StatementMonth({
  period,
  change,
  refresh,
}: {
  period: Period;
  change: (month: string) => void;
  refresh: () => void;
}) {
  const s = useStyles();
  const move = (delta: number) => {
    const date = monthDate(period.month);
    date.setUTCMonth(date.getUTCMonth() + delta);
    change(date.toISOString().slice(0, 7));
  };
  return (
    <View style={{ gap: 6 }}>
      <View style={[s.between, { flexWrap: "wrap", gap: 6 }]}>
        <Button
          title="Previous"
          secondary
          disabled={period.month === "2000-01"}
          onPress={() => move(-1)}
        />
        <Text accessibilityRole="header" style={s.cardTitle}>
          {monthLabel.format(monthDate(period.month))}
        </Text>
        <Button
          title="Next"
          secondary
          disabled={period.month === period.currentMonth}
          onPress={() => move(1)}
        />
      </View>
      <LinkText onPress={refresh}>Refresh statement</LinkText>
    </View>
  );
}

function Balance({ summary, current }: { summary: Summary; current: boolean }) {
  return (
    <Pair
      label={
        summary.balance < 0
          ? "Credit balance"
          : current
            ? "Outstanding balance"
            : "Balance at month end"
      }
      value={asMoney(Math.abs(summary.balance))}
    />
  );
}

function ResourceStatus({
  error,
  retry,
}: {
  error?: string;
  retry: () => void;
}) {
  const s = useStyles();
  return error ? (
    <Card>
      <Text accessibilityRole="alert" style={s.error}>
        {error}
      </Text>
      <Button title="Retry" secondary onPress={retry} />
    </Card>
  ) : (
    <Text style={s.muted} accessibilityLiveRegion="polite">
      Loading commissions…
    </Text>
  );
}

export function AdminCommissions({
  shopId,
  month,
}: {
  shopId?: string;
  month?: string;
}) {
  const setMonth = (month: string) => router.setParams({ month });
  if (shopId) {
    return (
      <MonthlyStatement
        key={shopId}
        month={month}
        changeMonth={setMonth}
        shopId={shopId}
      />
    );
  }
  return <CommissionOverview month={month} changeMonth={setMonth} />;
}

function CommissionOverview({
  month,
  changeMonth,
}: {
  month?: string;
  changeMonth: (month: string) => void;
}) {
  const s = useStyles();
  const { state, refresh } = useCommissionResource<Overview>(
    "/admin/commissions",
    month,
  );
  const overview = state?.data;
  if (!overview) return <ResourceStatus error={state?.error} retry={refresh} />;
  return (
    <View style={{ gap: 12 }}>
      <StatementMonth
        period={overview}
        change={changeMonth}
        refresh={refresh}
      />
      {!overview.shops.length && (
        <Text style={s.body}>Approved partner shops will appear here.</Text>
      )}
      {overview.shops.map((shop) => (
        <Card key={shop.id}>
          <Text style={s.cardTitle}>{shop.name}</Text>
          <Text style={s.small}>
            {shop.removed
              ? "Removed shop"
              : `Booking rate: ${rateLabel(shop.rateBps)}`}
          </Text>
          <Pair label="Paid PaPrint sales" value={asMoney(shop.sales)} />
          <Pair label="Commission charged" value={asMoney(shop.commission)} />
          <Pair label="Remittances recorded" value={asMoney(shop.remitted)} />
          <Balance
            summary={shop}
            current={overview.month === overview.currentMonth}
          />
          {shop.staleCount > 0 && (
            <Pair
              label="Unpaid pickups to review"
              value={String(shop.staleCount)}
            />
          )}
          <LinkText
            onPress={() => {
              router.replace({
                pathname: "/admin",
                params: {
                  view: "commissions",
                  shopId: shop.id,
                  month: overview.month,
                },
              });
            }}
          >
            View statement for {shop.name}
          </LinkText>
        </Card>
      ))}
    </View>
  );
}

export function OwnerCommissions() {
  const [month, setMonth] = useState<string>();
  return <MonthlyStatement month={month} changeMonth={setMonth} />;
}

const entryLabels: Record<EntryKind, string> = {
  remittance: "Remittance",
  credit: "Commission credit",
  debit: "Commission debit",
};

function MonthlyStatement({
  month,
  changeMonth,
  shopId,
}: {
  month?: string;
  changeMonth: (month: string) => void;
  shopId?: string;
}) {
  const s = useStyles();
  const [notice, setNotice] = useState("");
  const route = shopId
    ? `/admin/commissions/${encodeURIComponent(shopId)}`
    : "/workspace/commissions";
  const { state, refresh } = useCommissionResource<Statement>(route, month);
  const statement = state?.data;
  return (
    <View style={{ gap: 12 }}>
      {shopId && (
        <LinkText
          onPress={() =>
            router.replace({
              pathname: "/admin",
              params: { view: "commissions", month },
            })
          }
        >
          ‹ All shops
        </LinkText>
      )}
      {!!notice && <SuccessNotice>{notice}</SuccessNotice>}
      {!statement ? (
        <ResourceStatus error={state?.error} retry={refresh} />
      ) : (
        <>
          {shopId && (
            <Text accessibilityRole="header" style={s.cardTitle}>
              {statement.summary.name}
            </Text>
          )}
          <StatementMonth
            period={statement}
            change={(month) => {
              setNotice("");
              changeMonth(month);
            }}
            refresh={refresh}
          />
          <Card>
            <Text style={s.cardTitle}>Monthly statement</Text>
            <Pair
              label="Payment due date"
              value={
                statement.dueOn
                  ? dateLabel.format(
                      new Date(`${statement.dueOn}T00:00:00+08:00`),
                    )
                  : "Not set"
              }
            />
            <Pair
              label="Current booking rate"
              value={rateLabel(statement.summary.rateBps)}
            />
            <Pair
              label="Opening balance"
              value={asMoney(statement.summary.openingBalance)}
            />
            <Pair
              label="Paid PaPrint sales"
              value={asMoney(statement.summary.sales)}
            />
            <Pair
              label="Commission charged"
              value={asMoney(statement.summary.commission)}
            />
            <Pair
              label="Commission adjustments"
              value={asMoney(statement.summary.adjustments)}
            />
            <Pair
              label="Remittances recorded"
              value={asMoney(statement.summary.remitted)}
            />
            <Balance
              summary={statement.summary}
              current={statement.month === statement.currentMonth}
            />
            <Text style={s.small}>
              Cash sales are based on pickup payments confirmed by the shop.
            </Text>
          </Card>
          {!!shopId && (
            <CommissionActions
              statement={statement}
              route={route}
              onSaved={(message) => {
                setNotice(message);
                refresh();
              }}
            />
          )}
          <Card>
            <Text style={s.cardTitle}>Paid orders</Text>
            {!statement.orders.length && (
              <Text style={s.body}>
                No pickup payments recorded this month.
              </Text>
            )}
            {statement.orders.map((order) => (
              <View key={order._id} style={{ gap: 4 }}>
                <Pair
                  label={orderCode(order._id)}
                  value={money(order.amount)}
                />
                <Pair
                  label={dateLabel.format(new Date(order.paidAt))}
                  value={`${rateLabel(order.commissionRateBps)} · ${asMoney(order.commissionCentavos ?? 0)} commission`}
                />
              </View>
            ))}
          </Card>
          <Card>
            <Text style={s.cardTitle}>Remittances and adjustments</Text>
            {!statement.entries.length && (
              <Text style={s.body}>No entries recorded this month.</Text>
            )}
            {statement.entries.map((entry) => (
              <View key={entry._id} style={{ gap: 4 }}>
                <Pair
                  label={entryLabels[entry.kind]}
                  value={asMoney(entry.centavos)}
                />
                <Text style={s.small}>
                  {dateLabel.format(new Date(entry.recordedAt))} ·{" "}
                  {entry.reference}
                </Text>
                {!!entry.note && <Text style={s.body}>{entry.note}</Text>}
              </View>
            ))}
          </Card>
          {statement.stale.length > 0 && (
            <Card>
              <Text style={s.cardTitle}>Unpaid pickups to review</Text>
              <Text style={s.body}>
                These orders have been ready for at least three days.
              </Text>
              {statement.stale.map((order) => (
                <Pair
                  key={order._id}
                  label={`${orderCode(order._id)} · ${dateLabel.format(new Date(order.readyAt))}`}
                  value={money(order.amount)}
                />
              ))}
            </Card>
          )}
        </>
      )}
    </View>
  );
}

function CommissionActions({
  statement,
  route,
  onSaved,
}: {
  statement: Statement;
  route: string;
  onSaved: (message: string) => void;
}) {
  const s = useStyles();
  const { summary, month, dueOn } = statement;
  const current = month === statement.currentMonth;
  const [dueDate, setDueDate] = useState(dueOn ?? "");
  const [rate, setRate] = useState(
    summary.rateBps == null ? "" : String(summary.rateBps / 100),
  );
  const [kind, setKind] = useState<EntryKind>("remittance");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [pending, setPending] = useState("");
  const [error, setError] = useState("");
  const [rateError, setRateError] = useState("");
  const [dateError, setDateError] = useState("");
  const lock = useRef(false);
  const decimal = /^\d+(?:\.\d{1,2})?$/;
  const rateBps = rate.trim() ? Math.round(Number(rate) * 100) : null;
  const validRate =
    rateBps === null ||
    (decimal.test(rate.trim()) && rateBps >= 0 && rateBps <= 10_000);
  const centavos = Math.round(Number(amount) * 100);
  const validEntry =
    decimal.test(amount.trim()) &&
    centavos > 0 &&
    centavos <= 1_000_000_000 &&
    !!reference.trim() &&
    (kind === "remittance" || !!note.trim());

  async function save(
    path: string,
    method: string,
    fields: object,
    message: string,
  ) {
    if (lock.current) return;
    lock.current = true;
    setPending(path);
    const setActionError =
      path === "/due-date"
        ? setDateError
        : path === "/rate"
          ? setRateError
          : setError;
    setActionError("");
    try {
      await api.request(route + path, { method, body: JSON.stringify(fields) });
      onSaved(message);
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      lock.current = false;
      setPending("");
    }
  }

  return (
    <>
      <Card>
        <Text style={s.cardTitle}>Statement due date</Text>
        <Field
          label="Agreed due date (YYYY-MM-DD)"
          value={dueDate}
          onChangeText={setDueDate}
          placeholder="YYYY-MM-DD"
          maxLength={10}
          editable={!pending}
        />
        {!!dateError && (
          <Text accessibilityRole="alert" style={s.error}>
            {dateError}
          </Text>
        )}
        <Button
          title="Save due date"
          disabled={
            !!pending ||
            dueDate.trim() === (dueOn ?? "") ||
            (!!dueDate.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim()))
          }
          loading={pending === "/due-date"}
          onPress={() =>
            void save(
              "/due-date",
              "PUT",
              { month, dueOn: dueDate.trim() || null },
              "Statement due date saved.",
            )
          }
        />
      </Card>
      {current && !summary.removed && (
        <Card>
          <Text style={s.cardTitle}>Commission rate</Text>
          <Text style={s.body}>
            Save the rate agreed with this shop. It applies to new bookings.
            Clear the field to pause commission on future bookings.
          </Text>
          <Field
            label="Rate (%)"
            value={rate}
            onChangeText={setRate}
            keyboardType="decimal-pad"
            maxLength={6}
            editable={!pending}
          />
          {!!rateError && (
            <Text accessibilityRole="alert" style={s.error}>
              {rateError}
            </Text>
          )}
          <Button
            title="Save rate"
            disabled={!!pending || !validRate || rateBps === summary.rateBps}
            loading={pending === "/rate"}
            onPress={() =>
              void save(
                "/rate",
                "PATCH",
                {
                  rateBps,
                  expectedRateBps: summary.rateBps,
                },
                "Commission rate saved.",
              )
            }
          />
        </Card>
      )}
      {current && (
        <Card>
          <Text style={s.cardTitle}>Record a remittance or adjustment</Text>
          <Segments
            values={["remittance", "credit", "debit"]}
            value={kind}
            onChange={setKind}
            disabled={!!pending}
          />
          <Text style={s.body}>
            {kind === "remittance"
              ? "Record money PaPrint has received from this shop."
              : kind === "credit"
                ? "A credit reduces the shop’s balance."
                : "A debit increases the shop’s balance."}
          </Text>
          <Field
            label="Amount (₱)"
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            maxLength={12}
            editable={!pending}
          />
          <Field
            label={
              kind === "remittance"
                ? "Transfer or receipt reference"
                : "Order or adjustment reference"
            }
            value={reference}
            onChangeText={setReference}
            maxLength={100}
            editable={!pending}
          />
          <Field
            label={kind === "remittance" ? "Note (optional)" : "Reason"}
            value={note}
            onChangeText={setNote}
            maxLength={500}
            editable={!pending}
          />
          {!!error && (
            <Text accessibilityRole="alert" style={s.error}>
              {error}
            </Text>
          )}
          <Button
            title={`Record ${kind}`}
            disabled={!!pending || !validEntry}
            loading={pending === "/entries"}
            onPress={() =>
              void save(
                "/entries",
                "POST",
                { kind, centavos, reference, note },
                `${entryLabels[kind]} recorded.`,
              )
            }
          />
        </Card>
      )}
    </>
  );
}
