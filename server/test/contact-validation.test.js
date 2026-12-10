import { test } from "node:test";
import assert from "node:assert/strict";
import { emailCanReceiveMail } from "../src/contact-validation.js";

const reject = (code) => () =>
  Promise.reject(Object.assign(new Error(code), { code }));

test("email domain validation honors explicit and implicit mail routing", async () => {
  const address = "contact@example.test";
  const noAddress = {
    resolve4: reject("ENODATA"),
    resolve6: reject("ENODATA"),
  };
  const check = (resolveMx, addresses = noAddress) =>
    emailCanReceiveMail(address, { resolveMx, ...addresses });

  assert.equal(
    await check(async (host) => {
      assert.equal(host, "example.test");
      return [{ exchange: "mail.example.test", priority: 10 }];
    }),
    true,
  );
  assert.equal(
    await check(async () => [{ exchange: ".", priority: 0 }]),
    false,
  );
  assert.equal(await check(async () => [{ exchange: "", priority: 0 }]), false);
  assert.equal(await check(reject("ENOTFOUND")), false);
  assert.equal(await check(reject("ENODATA")), false);
  assert.equal(
    await check(reject("ENODATA"), {
      resolve4: async () => ["192.0.2.1"],
      resolve6: reject("ETIMEOUT"),
    }),
    true,
  );
  await assert.rejects(check(reject("ETIMEOUT")), { code: "ETIMEOUT" });
  await assert.rejects(
    check(reject("ENODATA"), {
      ...noAddress,
      resolve4: reject("ESERVFAIL"),
    }),
    { code: "ESERVFAIL" },
  );
});
