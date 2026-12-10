import { test } from "node:test";
import assert from "node:assert/strict";
import {
  passwordRequirements,
  validEmail,
  validPhone,
  signupValidation,
} from "../src/accountValidation.ts";

test("password checklist updates both ways and agrees with signup length boundaries", () => {
  for (const [value, expected] of [
    ["", [false, false]],
    ["short", [false, true]],
    ["a".repeat(10), [true, true]],
    ["a".repeat(128), [true, true]],
    ["a".repeat(129), [true, false]],
  ])
    assert.deepEqual(
      passwordRequirements(value).map((rule) => rule.met),
      expected,
    );
  assert.ok(signupValidation("09123456789", "short", "short"));
  assert.equal(
    signupValidation("09123456789", "a".repeat(128), "a".repeat(128)),
    "",
  );
});

test("confirmation is required and must match the current password exactly", () => {
  assert.match(
    signupValidation("09123456789", "valid-password", ""),
    /confirm/,
  );
  assert.match(
    signupValidation("09123456789", "valid-password", "different-password"),
    /do not match/,
  );
  assert.match(
    signupValidation("09123456789", "valid-password ", "valid-password"),
    /do not match/,
  );
  assert.equal(
    signupValidation("09123456789", "valid-password", "valid-password"),
    "",
  );
});

test("phone input accepts Philippine mobile formats without silently dropping extra input", () => {
  assert.equal(validPhone("09123456789"), true);
  assert.equal(validPhone("+63 912 345 6789"), true);
  assert.equal(validPhone("0912-345-6789"), true);
  for (const value of [
    "",
    "0912345678",
    "091234567890",
    "0912345678x",
    "01234567890",
    "09 123-456-789extra012",
    "+1 415 555 2671",
  ])
    assert.equal(validPhone(value), false);
  assert.match(
    signupValidation("09123", "valid-password", "valid-password"),
    /Philippine mobile number/,
  );
});

test("email input requires a local part and a complete domain", () => {
  assert.equal(validEmail(" a.name+print@example.com "), true);
  for (const value of ["a@", "a@example", "a@.com", "a@example..com", "a@@example.com"])
    assert.equal(validEmail(value), false);
});
