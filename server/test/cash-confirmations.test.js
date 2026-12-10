import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../src/app.js";
import { finalizeDueCash } from "../src/cash-confirmations.js";
import { Order, Shop, User } from "../src/models.js";
import { gridFsStorage } from "../src/storage.js";
import { POST as scheduledSweep } from "../../api/cash-confirmation-sweep.js";

const cronSecret = "cash-test-scheduler-secret-at-least-32-characters";
const pushes = [];
let mongo, app, customer, owner, admin, stranger, shop, otherOwner;
const auth = (account) => ({ Authorization: `Bearer ${account.token}` });
const account = async (name, accountType = "customer") =>
  (
    await request(app)
      .post("/api/auth/signup")
      .send({
        name,
        accountType,
        email: `${name.toLowerCase()}@example.test`,
        password: "test-password-12345",
        phone: "09123456789",
      })
      .expect(201)
  ).body;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Order.init();
  app = createApp({
    secret: "cash-test-signing-secret-at-least-32-characters",
    cronSecret,
    fileStorage: gridFsStorage(),
    checkEmailDomain: async () => true,
    allowCustomerPasswordAuth: true,
    pushSender: async (message) => {
      pushes.push(message);
    },
  });
  customer = await account("Customer");
  stranger = await account("Stranger");
  owner = await account("Owner", "owner");
  otherOwner = await account("Other", "owner");
  admin = await account("Reviewer");
  await User.updateOne({ _id: admin.user.id }, { accountType: "admin" });
  shop = await Shop.create({
    name: "Cash Test Prints",
    owner: owner.user.id,
    registrationStatus: "approved",
    open: true,
  });
  await Shop.create({
    name: "Other Prints",
    owner: otherOwner.user.id,
    registrationStatus: "approved",
  });
  await request(app)
    .post("/api/device")
    .set(auth(owner))
    .send({ pushToken: "ExpoPushToken[cash-test-owner]" })
    .expect(200);
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

function order(fields = {}) {
  return Order.create({
    customer: customer.user.id,
    shop: shop.id,
    requestKey: randomUUID(),
    amount: 100,
    commissionRateBps: 500,
    commissionCentavos: 500,
    ...fields,
  });
}
const customerRoute = (id) => `/api/orders/${id}/cash-pickup`;
const shopRoute = (id, action = "payment") =>
  `/api/workspace/orders/${id}/${action}`;
const adminRoute = (id) => `/api/admin/cash-disputes/${id}/resolve`;

test("customer reports only their own active cash order, and retries preserve the deadline and notice", async () => {
  const created = await order();
  await request(app)
    .post(customerRoute(created.id))
    .set(auth(stranger))
    .expect(404);
  await request(app)
    .post(customerRoute((await order({ paymentMethod: "gcash" })).id))
    .set(auth(customer))
    .expect(404);
  await request(app)
    .post(customerRoute((await order({ status: "Cancelled" })).id))
    .set(auth(customer))
    .expect(409);
  const [first, retry] = await Promise.all(
    [1, 2].map(() =>
      request(app)
        .post(customerRoute(created.id))
        .set(auth(customer))
        .expect(200),
    ),
  );
  const report = first.body.cashConfirmation;
  assert.equal(report.state, "pending");
  assert.equal(
    Date.parse(report.deadline) - Date.parse(report.reportedAt),
    2 * 60 * 60 * 1000,
  );
  assert.deepEqual(retry.body.cashConfirmation, report);
  assert.equal(first.body.paymentStatus, "unpaid");
  assert.equal(
    pushes.filter((push) => push.data.orderId === created.id).length,
    1,
  );
  assert.equal(
    pushes.find((push) => push.data.orderId === created.id).to,
    "ExpoPushToken[cash-test-owner]",
  );
  await request(app)
    .post(shopRoute(created.id))
    .set(auth(otherOwner))
    .expect(409);
  await request(app)
    .post(`/api/orders/${created.id}/cancel`)
    .set(auth(customer))
    .expect(409);
  await request(app)
    .post(shopRoute(created.id, "reject"))
    .set(auth(owner))
    .send({ reason: "Already reported paid" })
    .expect(409);
  assert.equal(
    (
      await request(app)
        .get(`/api/admin/commissions/${shop.id}`)
        .set(auth(admin))
        .expect(200)
    ).body.summary.commission,
    0,
  );
  const confirmed = await request(app)
    .post(shopRoute(created.id))
    .set(auth(owner))
    .expect(200);
  assert.equal(confirmed.body.status, "Collected");
  assert.equal(confirmed.body.paymentStatus, "paid");
  assert.equal(confirmed.body.cashConfirmation.resolution.source, "shop");
  assert.equal(confirmed.body.cashConfirmation.resolution.actor, undefined);
  const repeated = await request(app)
    .post(shopRoute(created.id))
    .set(auth(owner))
    .expect(200);
  assert.equal(repeated.body.paidAt, confirmed.body.paidAt);
  assert.equal(
    (
      await request(app)
        .get(`/api/admin/commissions/${shop.id}`)
        .set(auth(admin))
        .expect(200)
    ).body.summary.commission,
    500,
  );
});

test("auto-confirmation waits until the exact deadline and survives duplicate scheduler runs", async () => {
  const created = await order({ status: "Printing" });
  const report = (
    await request(app)
      .post(customerRoute(created.id))
      .set(auth(customer))
      .expect(200)
  ).body.cashConfirmation;
  const deadline = new Date(report.deadline);
  assert.equal(
    await finalizeDueCash({ _id: created.id }, new Date(+deadline - 1)),
    0,
  );
  await request(app)
    .get("/api/jobs/finalize-cash")
    .set(auth(customer))
    .expect(401);
  const updates = await Promise.all([
    finalizeDueCash({ _id: created.id }, deadline),
    finalizeDueCash({ _id: created.id }, deadline),
  ]);
  assert.deepEqual(updates.sort(), [0, 1]);
  const finalized = await Order.findById(created.id);
  assert.equal(finalized.status, "Collected");
  assert.equal(finalized.paymentStatus, "paid");
  assert.equal(finalized.cashConfirmation.resolution.source, "automatic");
  assert.equal(+finalized.paidAt, +deadline);
  await request(app)
    .post(shopRoute(created.id, "dispute-cash"))
    .set(auth(owner))
    .send({ reason: "After the deadline" })
    .expect(409);

  const overdue = await order();
  await request(app)
    .post(customerRoute(overdue.id))
    .set(auth(customer))
    .expect(200);
  await Order.updateOne(
    { _id: overdue.id },
    { "cashConfirmation.deadline": new Date(Date.now() - 1000) },
  );
  const result = await request(app)
    .get("/api/jobs/finalize-cash")
    .set("Authorization", `Bearer ${cronSecret}`)
    .expect(200);
  assert.equal(result.body.finalized, 1);
  assert.equal((await Order.findById(overdue.id)).paymentStatus, "paid");
});

test("the private Vercel schedule handles a valid dispatch and the orders API catches up an expired report", async () => {
  const url = "https://paprint.local/api/cash-confirmation-sweep";
  const invalid = await scheduledSweep(new Request(url, { method: "POST" }));
  assert.equal(invalid.status, 400);
  const makeOverdue = async () => {
    const created = await order();
    await request(app)
      .post(customerRoute(created.id))
      .set(auth(customer))
      .expect(200);
    await Order.updateOne(
      { _id: created.id },
      { "cashConfirmation.deadline": new Date(Date.now() - 1000) },
    );
    return created;
  };
  const scheduled = await makeOverdue();
  const originalUri = process.env.MONGODB_URI;
  process.env.MONGODB_URI = mongo.getUri();
  try {
    const result = await scheduledSweep(
      new Request(url, {
        method: "POST",
        headers: {
          "ce-type": "com.vercel.schedule.v1beta",
          "ce-vssschedulename": "paprint-cash-confirmations",
        },
      }),
    );
    assert.deepEqual(await result.json(), { finalized: 1, completedPickups: 0 });
    assert.equal((await Order.findById(scheduled.id)).status, "Collected");
  } finally {
    if (originalUri === undefined) delete process.env.MONGODB_URI;
    else process.env.MONGODB_URI = originalUri;
  }
  const open = await makeOverdue();
  const history = (
    await request(app).get("/api/orders").set(auth(customer)).expect(200)
  ).body;
  assert.equal(
    history.find((entry) => entry._id === open.id).cashConfirmation.resolution
      .source,
    "automatic",
  );
});

test("disputes hold the commission until an admin confirms or dismisses the report", async () => {
  const [accepted, dismissed] = await Order.create(
    [1, 2].map(() => ({
      customer: customer.user.id,
      shop: shop.id,
      requestKey: randomUUID(),
      amount: 100,
      commissionCentavos: 500,
    })),
  );
  for (const created of [accepted, dismissed]) {
    await request(app)
      .post(customerRoute(created.id))
      .set(auth(customer))
      .expect(200);
    await request(app)
      .post(shopRoute(created.id, "dispute-cash"))
      .set(auth(owner))
      .send({ reason: "No cash received" })
      .expect(200);
    await request(app).post(shopRoute(created.id)).set(auth(owner)).expect(409);
    assert.equal(
      await finalizeDueCash(
        { _id: created.id },
        new Date(Date.now() + 3 * 60 * 60 * 1000),
      ),
      0,
    );
    await request(app)
      .post(adminRoute(created.id))
      .set(auth(owner))
      .send({ decision: "confirm", reason: "Reviewed receipt" })
      .expect(403);
  }
  const queue = (
    await request(app)
      .get("/api/admin/cash-disputes")
      .set(auth(admin))
      .expect(200)
  ).body.items;
  assert.ok(
    queue.some(
      (item) =>
        item._id === accepted.id &&
        item.cashConfirmation.dispute.reason === "No cash received",
    ),
  );
  assert.equal(
    queue.find((item) => item._id === accepted.id).customer,
    undefined,
  );
  const confirm = () =>
    request(app)
      .post(adminRoute(accepted.id))
      .set(auth(admin))
      .send({ decision: "confirm", reason: "Reviewed receipt" })
      .expect(200);
  await Promise.all([confirm(), confirm()]);
  const acceptedOrder = await Order.findById(accepted.id);
  assert.equal(acceptedOrder.paymentStatus, "paid");
  assert.equal(acceptedOrder.cashConfirmation.resolution.actor, admin.user.id);
  await request(app)
    .post(adminRoute(dismissed.id))
    .set(auth(admin))
    .send({ decision: "dismiss", reason: "Order is still waiting for pickup" })
    .expect(200);
  const dismissedOrder = await Order.findById(dismissed.id);
  assert.equal(dismissedOrder.status, "Queued");
  assert.equal(dismissedOrder.paymentStatus, "unpaid");
  assert.equal(dismissedOrder.cashConfirmation.state, "dismissed");
  assert.equal(
    (
      await request(app)
        .get("/api/admin/cash-disputes")
        .set(auth(admin))
        .expect(200)
    ).body.items.length,
    0,
  );
});

test("a customer can close an order the shop already marked paid without re-recording the payment", async () => {
  const created = await order({ status: "Ready for pickup" });
  const paid = await request(app)
    .post(shopRoute(created.id))
    .set(auth(owner))
    .expect(200);
  assert.equal(paid.body.status, "Ready for pickup");
  const collected = await request(app)
    .post(customerRoute(created.id))
    .set(auth(customer))
    .expect(200);
  assert.equal(collected.body.status, "Collected");
  assert.equal(collected.body.paidAt, paid.body.paidAt);
  assert.equal(collected.body.cashConfirmation.resolution.source, "shop");
});
