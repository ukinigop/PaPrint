import React, { useState } from "react";
import { ScrollView, View } from "react-native";
import { Segments } from "./design";
import { MotionButton as Button } from "./motion";
import { toManilaInput } from "./pickupEstimate";
import { pickupTimes, type parseShopHours } from "./shopSchedule.mjs";
import { useStyles } from "./styles";
import { Text } from "./ui";

const dateLabel = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  weekday: "short",
  month: "short",
  day: "numeric",
});
const timeLabel = new Intl.DateTimeFormat("en-PH", {
  timeZone: "Asia/Manila",
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
});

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
  const today = Date.parse(
    `${toManilaInput(new Date(now).toISOString()).slice(0, 10)}T00:00:00+08:00`,
  );
  const [week, setWeek] = useState(() =>
    Math.max(
      0,
      Math.floor(
        (Date.parse(`${value.slice(0, 10)}T00:00:00+08:00`) - today) /
          604_800_000,
      ) || 0,
    ),
  );
  const [date, setDate] = useState(value.slice(0, 10));
  if (!schedule?.some(Boolean))
    return (
      <Text style={s.small}>
        Pickup times are unavailable until the shop updates its opening hours.
        Message the shop for help.
      </Text>
    );

  const dates = Array.from({ length: 7 }, (_, index) => {
    const time = today + (week * 7 + index) * 86_400_000;
    const key = toManilaInput(new Date(time).toISOString()).slice(0, 10);
    return {
      key,
      label: dateLabel.format(time),
      times: pickupTimes(schedule, key, now),
    };
  }).filter((entry) => entry.times.length);
  const selected = dates.find((entry) => entry.key === date) ?? dates[0];
  const slots =
    selected?.times.map((time) => ({
      label: timeLabel.format(time),
      value: toManilaInput(new Date(time).toISOString()),
    })) ?? [];

  return (
    <View style={{ gap: 10 }}>
      <Text style={s.fieldLabel}>Pickup date</Text>
      {!dates.length && <Text style={s.small}>No pickup times this week.</Text>}
      {selected && (
        <Segments
          values={dates.map((entry) => entry.label)}
          value={selected.label}
          disabled={disabled}
          onChange={(label) => {
            const next = dates.find((entry) => entry.label === label);
            if (next) {
              setDate(next.key);
              if (!value.startsWith(next.key)) onChange("");
            }
          }}
        />
      )}
      <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
        {week > 0 && (
          <Button
            title="Previous week"
            secondary
            disabled={disabled}
            onPress={() => setWeek(week - 1)}
          />
        )}
        <Button
          title="Next week"
          secondary
          disabled={disabled}
          onPress={() => setWeek(week + 1)}
        />
      </View>
      {!!slots.length && (
        <>
          <Text style={s.fieldLabel}>Pickup time</Text>
          <ScrollView
            style={{ maxHeight: 180 }}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            <Segments
              values={slots.map((slot) => slot.label)}
              value={slots.find((slot) => slot.value === value)?.label ?? ""}
              disabled={disabled}
              onChange={(label) => {
                const slot = slots.find((entry) => entry.label === label);
                if (slot && selected) {
                  setDate(selected.key);
                  onChange(slot.value);
                }
              }}
            />
          </ScrollView>
        </>
      )}
    </View>
  );
}
