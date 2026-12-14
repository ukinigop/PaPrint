import React, { useRef, useState } from "react";
import { Pressable, View, type TextInput as NativeInput } from "react-native";
import Feather from "@expo/vector-icons/Feather";
import { useAppearance } from "./Appearance";
import { pickupClock, toManilaInput } from "./pickupEstimate";
import { pickupWindows, type parseShopHours } from "./shopSchedule.mjs";
import { useStyles } from "./styles";
import { Text, TextInput } from "./ui";

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", ...options });
const weekday = format({ weekday: "short" });
const month = format({ month: "short" });
const dateLabel = format({ weekday: "long", month: "short", day: "numeric" });
const timeLabel = format({ hour: "numeric", minute: "2-digit", hour12: true });
const dayMs = 86_400_000;

export function PickupSlots({
  schedule,
  value,
  now,
  disabled,
  onChange,
}: {
  schedule: ReturnType<typeof parseShopHours>;
  value: string;
  now: number;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const today = Date.parse(
    `${toManilaInput(new Date(now).toISOString()).slice(0, 10)}T00:00:00+08:00`,
  );
  const [date, setDate] = useState(value.slice(0, 10));
  // Anchor the week to the chosen date, even when a draft stays open past midnight.
  const week = Math.max(
    0,
    Math.floor((Date.parse(`${date}T00:00:00+08:00`) - today) / (7 * dayMs)) ||
      0,
  );
  if (!schedule?.some(Boolean))
    return (
      <Text style={s.small}>
        Pickup times are unavailable until the shop updates its opening hours.
        Message the shop for help.
      </Text>
    );

  const days = Array.from({ length: 7 }, (_, index) => {
    const time = today + (week * 7 + index) * dayMs;
    const key = toManilaInput(new Date(time).toISOString()).slice(0, 10);
    return { key, time, windows: pickupWindows(schedule, time, now) };
  });
  const first = days[0],
    last = days[6];
  const title =
    (month.format(first.time) === month.format(last.time)
      ? month.format(first.time)
      : month.format(first.time) + " – " + month.format(last.time)) +
    " " +
    last.key.slice(0, 4);
  const selected =
    days.find((d) => d.key === date && d.windows.length) ??
    days.find((d) => d.windows.length);
  function chooseDate(next: string) {
    setDate(next);
    onChange("");
  }
  function arrow(step: number) {
    const inactive = disabled || (step < 0 && week === 0);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={step < 0 ? "Previous week" : "Next week"}
        disabled={inactive}
        accessibilityState={{ disabled: inactive }}
        onPress={() =>
          chooseDate(
            toManilaInput(
              new Date(first.time + step * 7 * dayMs).toISOString(),
            ).slice(0, 10),
          )
        }
        style={({ pressed }) => ({
          width: 44,
          height: 44,
          borderRadius: 12,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor: pressed ? colors.mint : colors.soft,
          opacity: inactive ? 0.4 : 1,
        })}
      >
        <Feather
          name={step < 0 ? "chevron-left" : "chevron-right"}
          size={20}
          color={colors.primary}
        />
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 12 }}>
      <View style={s.between}>
        {arrow(-1)}
        <Text
          style={[s.fieldLabel, { fontSize: 16 }]}
          accessibilityLiveRegion="polite"
        >
          {title}
        </Text>
        {arrow(1)}
      </View>
      <View style={{ flexDirection: "row", gap: 3 }}>
        {days.map((day) => {
          const active = day === selected;
          const unavailable = !day.windows.length;
          const label = dateLabel.format(day.time);
          return (
            <Pressable
              key={day.key}
              accessibilityRole="button"
              accessibilityLabel={
                label + (unavailable ? ", no times available" : "")
              }
              disabled={disabled || unavailable}
              accessibilityState={{
                selected: active,
                disabled: disabled || unavailable,
              }}
              onPress={() => {
                if (!active) chooseDate(day.key);
              }}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                borderRadius: 12,
                alignItems: "center",
                paddingVertical: 7,
                gap: 4,
                opacity: unavailable ? 0.48 : 1,
                backgroundColor: active
                  ? colors.primary
                  : pressed
                    ? colors.mint
                    : colors.canvas,
              })}
            >
              <Text
                style={{
                  fontSize: 11,
                  color: active ? colors.highlight : colors.muted,
                }}
              >
                {weekday.format(day.time)}
              </Text>
              <Text
                style={{
                  fontSize: 16,
                  fontWeight: "700",
                  color: active ? colors.highlight : colors.ink,
                  textDecorationLine: unavailable ? "line-through" : "none",
                }}
              >
                {Number(day.key.slice(-2))}
              </Text>
              <View
                style={{
                  width: 4,
                  height: 4,
                  borderRadius: 2,
                  backgroundColor:
                    day.time === today
                      ? active
                        ? colors.highlight
                        : colors.primary
                      : "transparent",
                }}
              />
            </Pressable>
          );
        })}
      </View>
      {!selected ? (
        <Text style={s.small}>No pickup times this week. Try next week.</Text>
      ) : (
        <>
          <View style={[s.row, { marginTop: 4, flexWrap: "wrap" }]}>
            <Feather name="clock" size={16} color={colors.primary} />
            <Text style={s.fieldLabel}>
              {selected.time === today
                ? "Today"
                : selected.time === today + dayMs
                  ? "Tomorrow"
                  : dateLabel.format(selected.time)}
            </Text>
            <Text style={[s.small, { marginLeft: "auto", fontSize: 12 }]}>
              Philippine time
            </Text>
          </View>
          <PickupTimeInput
            key={selected.key}
            initialTime={value.startsWith(selected.key) ? value.slice(11) : ""}
            disabled={disabled}
            onChange={(time) => onChange(time ? selected.key + "T" + time : "")}
          />
          <Text style={s.small}>
            Shop hours ·{" "}
            {selected.windows
              .map(({ start, end }) =>
                end - start === dayMs
                  ? "Open 24 hours"
                  : timeLabel.format(start) +
                    " – " +
                    (end === selected.time + dayMs
                      ? "midnight"
                      : timeLabel.format(end)),
              )
              .join(" and ")}
          </Text>
        </>
      )}
    </View>
  );
}

function PickupTimeInput({
  initialTime,
  disabled,
  onChange,
}: {
  initialTime: string;
  disabled: boolean;
  onChange: (time: string) => void;
}) {
  const s = useStyles();
  const { colors } = useAppearance();
  const minuteRef = useRef<NativeInput>(null);
  const hours = Number(initialTime.slice(0, 2));
  const [clock, setClock] = useState({
    hour: initialTime ? String(hours % 12 || 12).padStart(2, "0") : "",
    minute: initialTime.slice(3),
    period: initialTime ? (hours >= 12 ? "PM" : "AM") : "",
  });
  const [focused, setFocused] = useState("");
  function update(change: Partial<typeof clock>) {
    const next = { ...clock, ...change };
    setClock(next);
    onChange(pickupClock(next.hour, next.minute, next.period));
  }
  const invalidHour =
    clock.hour &&
    (Number(clock.hour) > 12 ||
      (Number(clock.hour) === 0 &&
        (focused !== "hour" || clock.hour.length === 2)));
  const invalidMinute = Number(clock.minute) > 59;
  function field(part: "hour" | "minute") {
    const hour = part === "hour";
    const active = focused === part;
    return (
      <TextInput
        ref={hour ? undefined : minuteRef}
        accessibilityLabel={hour ? "Pickup hour" : "Pickup minute"}
        placeholder={hour ? "HH" : "MM"}
        inputMode="numeric"
        maxLength={2}
        returnKeyType={hour ? "next" : "done"}
        selectTextOnFocus
        editable={!disabled}
        value={clock[part]}
        onFocus={() => setFocused(part)}
        onBlur={() => {
          setFocused("");
          if (clock[part].length === 1) update({ [part]: "0" + clock[part] });
        }}
        onSubmitEditing={() => {
          if (hour) minuteRef.current?.focus();
        }}
        onChangeText={(value) => {
          const digits = value.replace(/\D/g, "");
          update({ [part]: digits });
          if (
            hour &&
            digits.length === 2 &&
            Number(digits) >= 1 &&
            Number(digits) <= 12
          )
            minuteRef.current?.focus();
        }}
        style={{
          flex: 1,
          minWidth: 0,
          height: 52,
          textAlign: "center",
          fontSize: 20,
          color: colors.ink,
          backgroundColor: active ? colors.inputFocus : colors.surface,
          borderRadius: 12,
          borderWidth: active ? 2 : 1,
          borderColor: (hour ? invalidHour : invalidMinute)
            ? colors.error
            : active
              ? colors.primary
              : colors.inputLine,
        }}
      />
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <View style={[s.row, { gap: 6 }]}>
        {field("hour")}
        <Text style={s.cardTitle}>:</Text>
        {field("minute")}
        <View
          style={{
            flexDirection: "row",
            gap: 2,
            padding: 4,
            borderRadius: 12,
            backgroundColor: colors.soft,
            marginLeft: 4,
          }}
        >
          {["AM", "PM"].map((period) => {
            const selected = clock.period === period;
            return (
              <Pressable
                key={period}
                accessibilityRole="radio"
                accessibilityLabel={period}
                accessibilityState={{ checked: selected, disabled }}
                disabled={disabled}
                onPress={() => update({ period })}
                style={({ pressed }) => ({
                  alignItems: "center",
                  justifyContent: "center",
                  width: 46,
                  height: 44,
                  borderRadius: 9,
                  backgroundColor: selected
                    ? colors.primary
                    : pressed
                      ? colors.mint
                      : "transparent",
                })}
              >
                <Text
                  style={[
                    s.fieldLabel,
                    { color: selected ? colors.highlight : colors.ink },
                  ]}
                >
                  {period}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {invalidHour || invalidMinute ? (
        <Text accessibilityRole="alert" style={s.error}>
          {invalidHour
            ? "Enter an hour from 1 to 12."
            : "Enter minutes from 00 to 59."}
        </Text>
      ) : clock.hour && clock.minute.length === 2 && !clock.period ? (
        <Text accessibilityLiveRegion="polite" style={s.small}>
          Select AM or PM.
        </Text>
      ) : null}
    </View>
  );
}
