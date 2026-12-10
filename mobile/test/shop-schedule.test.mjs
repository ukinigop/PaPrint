import { test } from "node:test";
import assert from "node:assert/strict";
import {
  parseShopHours,
  pickupTimes,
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
  assert.deepEqual(pickupTimes(schedule, "2026-12-13", 0), []);
  assert.deepEqual(pickupTimes(schedule, "2026-12-14", 0).slice(0, 2), [
    manila("2026-12-14T08:10"),
    manila("2026-12-14T08:15"),
  ]);
  assert.deepEqual(
    pickupTimes(schedule, "2026-12-12", manila("2026-12-12T11:30")),
    [manila("2026-12-12T11:45")],
  );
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
  assert.deepEqual(pickupTimes(null, "2026-12-14", 0), []);
});
