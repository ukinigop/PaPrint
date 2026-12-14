import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseShopHours,
  pickupWindows,
  withinShopHours,
} from "../src/shopSchedule.mjs";

const manila = (date) => Date.parse(`${date}:00+08:00`);

test("pickup choices follow the Philippine week, opening time and exclusive closing time", () => {
  const schedule = parseShopHours(
    "Mon–Fri 8:10 AM–6 PM; Sat 9 AM to 12 PM; Sun Closed",
  );
  assert.ok(schedule);
  assert.equal(withinShopHours(schedule, manila("2026-12-14T08:09")), false);
  assert.equal(withinShopHours(schedule, manila("2026-12-14T08:10")), true);
  assert.equal(withinShopHours(schedule, manila("2026-12-14T18:00")), false);
  assert.deepEqual(pickupWindows(schedule, manila("2026-12-13T00:00"), 0), []);
  assert.deepEqual(pickupWindows(schedule, manila("2026-12-14T00:00"), 0), [
    { start: manila("2026-12-14T08:10"), end: manila("2026-12-14T18:00") },
  ]);
  const saturday = manila("2026-12-12T00:00");
  const lastMinute = manila("2026-12-12T11:59");
  assert.equal(pickupWindows(schedule, saturday, lastMinute - 1).length, 1);
  assert.deepEqual(pickupWindows(schedule, saturday, lastMinute), []);
});

test("daily, overnight and unknown opening hours are handled explicitly", () => {
  assert.ok(parseShopHours("8 AM to 6 PM"));
  assert.ok(parseShopHours("07:00–18:00"));
  assert.ok(parseShopHours("Mon–Fri:08:00–18:00"));
  assert.equal(
    withinShopHours(parseShopHours("24/7"), manila("2026-12-13T00:00")),
    true,
  );
  const night = parseShopHours("Fri 8 PM–2 AM");
  assert.equal(withinShopHours(night, manila("2026-12-12T01:59")), true);
  assert.equal(withinShopHours(night, manila("2026-12-12T02:00")), false);
  assert.equal(parseShopHours("Call ahead"), null);
  assert.deepEqual(pickupWindows(null, manila("2026-12-14T00:00"), 0), []);
});

test("an overnight shop can take exact-minute pickups on both sides of its daily break", () => {
  const schedule = parseShopHours("8 PM–2 AM");
  const midnight = manila("2026-12-12T00:00");
  assert.deepEqual(pickupWindows(schedule, midnight, midnight), [
    { start: midnight, end: manila("2026-12-12T02:00") },
    { start: manila("2026-12-12T20:00"), end: manila("2026-12-13T00:00") },
  ]);
  assert.equal(
    pickupWindows(schedule, midnight, manila("2026-12-12T02:00")).length,
    1,
  );
});
