const days = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const dayNames = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const allDays = days.map((_, index) => index);
const dayMs = 86_400_000;
const manilaOffset = 8 * 3_600_000;

/** @typedef {{ start: number, end: number } | null} Window */

/** @param {string} value */
function weekdays(value) {
  if (!value || /^(daily|every day|mon-sun)$/i.test(value)) return allDays;
  /** @param {string} name */
  const index = (name) =>
    days.includes(name) ? days.indexOf(name) : dayNames.indexOf(name);
  const result = new Set();
  for (const part of value.split(/\s*,\s*/)) {
    const [start, end = start, extra] = part.split(/\s*(?:-|\bto\b)\s*/);
    const first = index(start),
      last = index(end);
    if (extra || first < 0 || last < 0) return null;
    for (let d = first; ; d = (d + 1) % 7) {
      result.add(d);
      if (d === last) break;
    }
  }
  return [...result];
}

/** @param {string} value */
function minutes(value) {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/.exec(value.trim());
  if (!match) return null;
  const hour = Number(match[1]),
    minute = Number(match[2] ?? 0),
    meridiem = match[3];
  if (
    minute > 59 ||
    (meridiem
      ? hour < 1 || hour > 12
      : !match[2] || hour > 24 || (hour === 24 && minute !== 0))
  )
    return null;
  return (
    (meridiem ? (hour % 12) + (meridiem === "pm" ? 12 : 0) : hour) * 60 + minute
  );
}

/** @param {string | null | undefined} hours @returns {Window[] | null} */
export function parseShopHours(hours) {
  if (!hours?.trim()) return null;
  const text = hours
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/([ap])\.\s*m\./g, "$1m");
  if (/^\s*(24\/7|open 24 hours)\s*$/.test(text))
    return allDays.map(() => ({ start: 0, end: 1440 }));
  /** @type {Window[]} */
  const schedule = Array(7).fill(null);
  const assigned = new Set();
  for (const raw of text.split(/[;\n]+/)) {
    const line = raw.trim();
    if (!line) continue;
    const match =
      /^(?:([a-z].*?)(?:\s*[:,]\s*|\s+))?(closed|\d{1,2}(?::\d{2})?\s*(?:am|pm)?\s*(?:-|\bto\b)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?)$/.exec(
        line.replace(/^open\s+/, "").replace(/\s+daily$/, ""),
      );
    if (!match) return null;
    const dates = weekdays((match[1] ?? "").replace(/:$/, "").trim());
    if (!dates || dates.some((index) => assigned.has(index))) return null;
    let window = null;
    if (match[2] !== "closed") {
      const [start, end] = match[2].split(/\s*(?:-|\bto\b)\s*/).map(minutes);
      if (start == null || end == null || start >= 1440 || start === end)
        return null;
      window = { start, end: end < start ? end + 1440 : end };
    }
    for (const index of dates) {
      schedule[index] = window;
      assigned.add(index);
    }
  }
  return assigned.size ? schedule : null;
}

/** @param {Window[] | null} schedule @param {number} timestamp */
export function withinShopHours(schedule, timestamp) {
  if (!schedule || !Number.isFinite(timestamp)) return false;
  const local = new Date(timestamp + manilaOffset);
  const weekday = local.getUTCDay();
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const today = schedule[weekday],
    yesterday = schedule[(weekday + 6) % 7];
  return Boolean(
    (today && minute >= today.start && minute < today.end) ||
    (yesterday && minute + 1440 < yesterday.end),
  );
}

/** @param {Window[] | null} schedule @param {string} date @param {number} now */
export function pickupTimes(schedule, date, now) {
  const start = Date.parse(`${date}T00:00:00+08:00`);
  if (!schedule || !Number.isFinite(start)) return [];
  const weekday = new Date(start + manilaOffset).getUTCDay();
  const first = schedule[weekday]?.start;
  const options = new Set(Array.from({ length: 96 }, (_, index) => index * 15));
  if (first !== undefined) options.add(first);
  return [...options]
    .sort((a, b) => a - b)
    .map((minute) => start + minute * 60_000)
    .filter(
      (time) =>
        time > now && time < start + dayMs && withinShopHours(schedule, time),
    );
}
