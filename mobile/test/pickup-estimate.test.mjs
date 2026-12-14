import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canEstimatePickup,
  pickupClock,
  fromManilaInput,
  toManilaInput,
  pickupTimeLabel,
} from "../src/pickupEstimate.ts";
test("manual pickups preserve any minute and distinguish midnight and noon", () => {
  assert.equal(pickupClock("3", "25", "PM"), "15:25");
  assert.equal(pickupClock("09", "07", "AM"), "09:07");
  assert.equal(pickupClock("12", "00", "AM"), "00:00");
  assert.equal(pickupClock("12", "59", "PM"), "12:59");
  for (const hour of ["", "0", "00", "13", "1a"])
    assert.equal(pickupClock(hour, "00", "AM"), "");
  for (const minute of ["", "6", "60", "xx"])
    assert.equal(pickupClock("11", minute, "AM"), "");
  assert.equal(pickupClock("11", "00", ""), "");
});
test("pickup estimates use Philippine time regardless of the device timezone and reject invalid dates", () => {
  assert.equal(fromManilaInput("2026-11-04T09:30"), "2026-11-04T01:30:00.000Z");
  assert.equal(toManilaInput("2026-11-03T23:30:00.000Z"), "2026-11-04T07:30");
  for (const value of [
    "2026-02-30T10:00",
    "2026-11-04T25:00",
    "2026-11-04T09:60",
    "",
    "tomorrow",
  ])
    assert.equal(fromManilaInput(value), null);
  assert.match(pickupTimeLabel("2026-11-04T01:30:00.000Z"), /9:30\s*AM/i);
  assert.equal(toManilaInput("bad"), "");
});
test("estimates only appear as upcoming while Preparing or Printing", () => {
  for (const status of ["Queued", "Printing"])
    assert.equal(canEstimatePickup({ status }), true);
  for (const status of [
    "Ready for pickup",
    "Collected",
    "Cancelled",
    "Rejected",
  ])
    assert.equal(canEstimatePickup({ status }), false);
});
