import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const requireFromRouter = createRequire(import.meta.resolve("expo-router"));
const query = requireFromRouter("query-string");

test("Expo Router can decode and re-encode PaPrint links with special characters", () => {
  const params = { view: "All orders", name: "Niño & Co.", page: "A+B", note: "50% off" };
  assert.deepEqual({ ...query.parse(query.stringify(params)) }, params);
  assert.equal(query.parse("view=All%20orders").view, "All orders");
  assert.equal(query.parse("staff=1&note=50%").staff, "1");
});
