import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { readFile } from "node:fs/promises";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import jwt from "jsonwebtoken";
import sharp from "sharp";
import { createApp } from "../src/app.js";
import { Order, Shop, Upload, User } from "../src/models.js";
import { Message } from "../src/messages.js";
import { gridFsStorage } from "../src/storage.js";
import { finalizeDuePickups } from "../src/pickup-confirmations.js";

const secret = "gcash-test-signing-secret-at-least-32-characters";
const recipient = { name: "Partner Prints", mobile: "09123456789" };
const qrFixture = fileURLToPath(
  new URL("./fixtures/gcash-qr.png", import.meta.url),
);
const auth = (account) => ({ Authorization: `Bearer ${account.token}` });
let mongo, app, shop, owner, customer, stranger, admin, applicant, upload;
const pickupJobs = [];

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Order.init();
  app = createApp({
    secret,
    fileStorage: gridFsStorage(),
    checkEmailDomain: async () => true,
    allowCustomerPasswordAuth: true,
    schedulePickup: async (id, deadline) => pickupJobs.push({ id, deadline }),
    enableLegacyShopAccess: true,
  });
  async function account(name, accountType = "customer") {
    return (
      await request(app)
        .post("/api/auth/signup")
        .send({
          name,
          accountType,
          email: `${name}@example.test`,
          password: "test-password-12345",
          phone: "09123456789",
        })
        .expect(201)
    ).body;
  }
  [owner, customer, stranger, admin, applicant] = await Promise.all([
    account("owner", "owner"),
    account("customer"),
    account("stranger"),
    account("admin"),
    account("applicant", "owner"),
  ]);
  await User.updateOne({ _id: admin.user.id }, { accountType: "admin" });
  shop = await Shop.create({
    hours: "24/7",
    name: recipient.name,
    owner: owner.user.id,
    registrationStatus: "approved",
    open: true,
    monoRate: 10,
    colorRate: 12,
    commissionRateBps: 1500,
  });
  upload = (
    await request(app)
      .post("/api/uploads")
      .set(auth(customer))
      .attach(
        "files",
        fileURLToPath(
          new URL("../../samples/sample-print.pdf", import.meta.url),
        ),
      )
      .expect(201)
  ).body[0];
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const booking = (method = "gcash") => ({
  shopId: shop.id,
  fileIds: [upload._id],
  requestKey: randomUUID(),
  paymentMethod: method,
  requestedPickupAt: `${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}T12:00:00+08:00`,
  settings: {
    paper: "A4",
    color: "Black & white",
    sides: "Single-sided",
    copies: 1,
  },
});
async function book() {
  const order = (
    await request(app)
      .post("/api/orders")
      .set(auth(customer))
      .send(booking())
      .expect(201)
  ).body;
  return (await request(app).post(`${shopRoute(order)}/quote`).set(auth(owner))
    .send({ amount: order.amount }).expect(200)).body;
}
const shopRoute = (order) => `/api/workspace/orders/${order._id}`;
const report = (order, reference, account = customer) =>
  request(app)
    .post(`/api/orders/${order._id}/gcash-reference`)
    .set(auth(account))
    .send({ reference });
const review = (order, reference, decision = "confirm", reason) =>
  request(app)
    .post(`${shopRoute(order)}/gcash-review`)
    .set(auth(owner))
    .send({ reference, decision, reason });

const readyOrder = (overrides = {}) => Order.create({
  customer: customer.user.id, shop: shop.id, requestKey: randomUUID(),
  status: "Ready for pickup", paymentMethod: "gcash", paymentStatus: "paid",
  paidAt: new Date(), readyAt: new Date(), ...overrides,
});
const customerPickup = (order, account = customer) =>
  request(app).post(`/api/orders/${order.id}/confirm-pickup`).set(auth(account));
const shopPickup = (order, account = owner) =>
  request(app).post(`/api/workspace/orders/${order.id}/confirm-pickup`).set(auth(account));

test("pickup requires an assigned participant and a ready, paid order; both confirmations complete it immediately", async () => {
  const order = await readyOrder();
  const unpaid = await readyOrder({ paymentStatus: "unpaid" });
  await customerPickup(unpaid).expect(409);
  await customerPickup(order, stranger).expect(404);
  await shopPickup(order, stranger).expect(403);
  await request(app).patch(`/api/workspace/orders/${order.id}/status`)
    .set(auth(owner)).send({ status: "Collected" }).expect(409);
  const first = (await customerPickup(order).expect(200)).body;
  assert.equal(first.status, "Ready for pickup");
  assert.equal(pickupJobs.at(-1).id, order.id);
  const deadline = new Date(first.pickupConfirmation.completeAfter);
  assert.equal(+deadline - +new Date(first.pickupConfirmation.customerAt), 30 * 60_000);
  const retry = (await customerPickup(order).expect(200)).body;
  assert.deepEqual(retry.pickupConfirmation, first.pickupConfirmation);
  assert.equal(await finalizeDuePickups({ _id: order._id }, new Date(+deadline - 1)), 0);
  const completed = (await shopPickup(order).expect(200)).body;
  assert.equal(completed.status, "Collected");
  assert.equal(completed.pickupConfirmation.completedBy, "both");
  assert.ok(completed.pickupConfirmation.shopAt);
  assert.equal(completed.paidAt, order.paidAt.toISOString());
  assert.equal(await finalizeDuePickups({ _id: order._id }, deadline), 0);
  const simultaneous = await readyOrder();
  await Promise.all([customerPickup(simultaneous).expect(200), shopPickup(simultaneous).expect(200)]);
  const paired = await Order.findById(simultaneous.id);
  assert.equal(paired.status, "Collected");
  assert.equal(paired.pickupConfirmation.completedBy, "both");
});

test("shop-first pickup completes at the deadline and due updates appear in both order feeds", async () => {
  const order = await readyOrder();
  const first = (await shopPickup(order).expect(200)).body;
  assert.equal(first.status, "Ready for pickup");
  assert.ok(first.pickupConfirmation.shopAt);
  const deadline = new Date(first.pickupConfirmation.completeAfter);
  const beforeDeadline = await finalizeDuePickups({ _id: order._id }, new Date(+deadline - 1));
  assert.equal(beforeDeadline, 0);
  const updates = await Promise.all([
    finalizeDuePickups({ _id: order._id }, deadline),
    finalizeDuePickups({ _id: order._id }, deadline),
  ]);
  assert.deepEqual(updates.sort(), [0, 1]);
  const completed = (await customerPickup(order).expect(200)).body;
  assert.equal(completed.pickupConfirmation.completedAt, deadline.toISOString());
  assert.equal(completed.pickupConfirmation.completedBy, "timeout");
  assert.equal(completed.pickupConfirmation.customerAt, undefined);
  const neither = await readyOrder();
  assert.equal(await finalizeDuePickups({ _id: neither._id }, deadline), 0);
  const overdue = await readyOrder({
    pickupConfirmation: { customerAt: new Date(Date.now() - 2_000_000), completeAfter: new Date(Date.now() - 200_000) },
  });
  const wrongWorkspace = await request(app).get("/api/workspace/live").set(auth(applicant)).expect(200);
  assert.deepEqual(wrongWorkspace.body.orders, []);
  const workspace = await request(app).get("/api/workspace/live").set(auth(owner)).expect(200);
  assert.equal(workspace.body.shop._id, shop.id);
  assert.equal(workspace.body.orders.find(({ _id }) => _id === overdue.id).status, "Collected");
  const customerOrders = await request(app).get("/api/orders").set(auth(customer)).expect(200);
  assert.equal(customerOrders.body.find(({ _id }) => _id === overdue.id).status, "Collected");
});

test("applications require the GCash business account and readable QR, and new bookings require GCash", async () => {
  const application = {
    name: "Applicant Prints",
    representative: "Shop Owner",
    address: "Example Street, Naga City",
    coordinates: { latitude: 13.63, longitude: 123.18 },
    contact: recipient.mobile,
    email: "prints@example.test",
    hours: "8 AM to 6 PM",
    monoRate: 10,
    colorRate: 12,
  };
  await request(app)
    .put("/api/workspace")
    .set(auth(applicant))
    .send(application)
    .expect(400);
  const saved = await request(app)
    .put("/api/workspace")
    .set(auth(applicant))
    .send({ ...application, gcashRecipient: recipient })
    .expect(200);
  assert.deepEqual(saved.body.gcashRecipient, recipient);
  assert.equal(saved.body.acceptsGcash, true);
  for (const [side, background] of [
    ["front", "white"],
    ["back", "black"],
  ]) {
    const image = await sharp({
      create: { width: 100, height: 100, channels: 3, background },
    })
      .png()
      .toBuffer();
    await request(app)
      .post(`/api/workspace/owner-id/${side}`)
      .set(auth(applicant))
      .attach("files", image, "id.png")
      .expect(201);
    if (side === "front")
      await request(app)
        .post("/api/workspace/gcash-qr")
        .set(auth(applicant))
        .attach("files", image, "blank.png")
        .expect(400);
  }
  await request(app)
    .post("/api/workspace/submit")
    .set(auth(applicant))
    .send({ confirm: true })
    .expect(400);
  const withQr = (
    await request(app)
      .post("/api/workspace/gcash-qr")
      .set(auth(applicant))
      .attach("files", qrFixture)
      .expect(201)
  ).body;
  assert.ok(withQr.gcashQr._id);
  assert.equal(withQr.gcashQr.path, undefined);
  const submitted = (
    await request(app)
      .post("/api/workspace/submit")
      .set(auth(applicant))
      .send({ confirm: true, expectedVersion: withQr.__v })
      .expect(200)
  ).body;
  await request(app)
    .post("/api/workspace/gcash-qr")
    .set(auth(applicant))
    .attach("files", qrFixture)
    .expect(409);
  await request(app)
    .get(`/api/admin/shops/${submitted._id}/gcash-qr/${withQr.gcashQr._id}`)
    .set(auth(admin))
    .expect("Content-Type", /image\/jpeg/)
    .expect(200);
  await request(app)
    .get(`/api/admin/shops/${submitted._id}/gcash-qr/${withQr.gcashQr._id}`)
    .set(auth(customer))
    .expect(403);
  await request(app)
    .post(`/api/admin/shops/${submitted._id}/decision`)
    .set(auth(admin))
    .send({
      decision: "approved",
      submissionVersion: submitted.submissionVersion,
    })
    .expect(200);
  const shops = (
    await request(app).get("/api/shops").set(auth(customer)).expect(200)
  ).body;
  assert.equal(shops.find((item) => item._id === shop.id).open, false);
  await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send(booking("pickup"))
    .expect(409);
  await request(app)
    .patch("/api/workspace/gcash")
    .set(auth(owner))
    .send({ recipient, expectedVersion: 0 })
    .expect(409);
  const existingWithQr = (
    await request(app)
      .post("/api/workspace/gcash-qr")
      .set(auth(owner))
      .attach("files", qrFixture)
      .expect(201)
  ).body;
  await request(app)
    .patch("/api/workspace/gcash")
    .set(auth(owner))
    .send({ recipient, expectedVersion: existingWithQr.__v })
    .expect(200);
  const enabled = (
    await request(app).get("/api/shops").set(auth(customer)).expect(200)
  ).body.find((item) => item._id === shop.id);
  assert.equal(enabled.open, true);
  assert.equal(enabled.acceptsGcash, true);
  assert.equal(enabled.gcashRecipient, undefined);
  assert.equal(enabled.gcashQr, undefined);
  await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send(booking("pickup"))
    .expect(409);
});

test("the assigned shop can review files before payment and verification records the commission atomically", async () => {
  const order = await book();
  assert.equal(order.status, "Awaiting payment");
  assert.deepEqual(order.gcashRecipient, recipient);
  assert.ok(order.gcashQr._id);
  assert.equal(order.gcashQr.path, undefined);
  const qrRoute = `/api/orders/${order._id}/gcash-qr`;
  const original = await request(app)
    .get(qrRoute)
    .set(auth(customer))
    .expect("Content-Type", /image\/jpeg/)
    .expect(200);
  await request(app).get(qrRoute).set(auth(stranger)).expect(404);
  await request(app)
    .get(`${qrRoute}?download=1`)
    .set(auth(customer))
    .expect("Content-Disposition", /attachment/)
    .expect(200);
  // An older unpaid order keeps its original checkout image when the shop changes its QR.
  const settings = (
    await request(app).get("/api/workspace").set(auth(owner)).expect(200)
  ).body;
  const paused = (
    await request(app)
      .patch("/api/workspace/gcash")
      .set(auth(owner))
      .send({ recipient: null, expectedVersion: settings.__v })
      .expect(200)
  ).body;
  assert.equal(paused.open, false);
  const replaced = (
    await request(app)
      .post("/api/workspace/gcash-qr")
      .set(auth(owner))
      .attach("files", await readFile(qrFixture), "replacement.png")
      .expect(201)
  ).body;
  const reenabled = (
    await request(app)
      .patch("/api/workspace/gcash")
      .set(auth(owner))
      .send({ recipient, expectedVersion: replaced.__v })
      .expect(200)
  ).body;
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({
      open: true,
      hours: "8 AM to 6 PM",
      contact: recipient.mobile,
      monoRate: 10,
      colorRate: 12,
      expectedVersion: reenabled.__v,
    })
    .expect(200);
  const unchanged = await request(app)
    .get(qrRoute)
    .set(auth(customer))
    .expect(200);
  assert.deepEqual(unchanged.body, original.body);
  const pdf = `/files/${upload._id}`;
  const legacy = { token: jwt.sign({ id: shop.id, role: "shop" }, secret) };
  await request(app)
    .get(shopRoute(order) + pdf)
    .set(auth(owner))
    .expect(403);
  await request(app)
    .get(`/api/orders/${order._id}${pdf}`)
    .set(auth(legacy))
    .expect(403);
  await request(app)
    .get(`/api/orders/${order._id}${pdf}`)
    .set(auth(customer))
    .expect(200);
  await request(app)
    .patch(`${shopRoute(order)}/status`)
    .set(auth(owner))
    .send({ status: "Printing" })
    .expect(409);
  const reference = "1234567890001";
  await report(order, reference, stranger).expect(404);
  await report(order, "1").expect(400);
  const submitted = (await report(order, reference).expect(200)).body;
  assert.equal(submitted.gcashPayment.state, "pending");
  assert.equal(submitted.paymentStatus, "unpaid");
  assert.equal(
    (await report(order, reference).expect(200)).body.gcashPayment.submittedAt,
    submitted.gcashPayment.submittedAt,
  );
  await request(app)
    .get(shopRoute(order) + pdf)
    .set(auth(owner))
    .expect(403);
  await request(app)
    .post(`/api/orders/${order._id}/cancel`)
    .set(auth(customer))
    .send({})
    .expect(409);
  await review(order, "1234567890002").expect(409);
  const [first, second] = await Promise.all([
    review(order, reference).expect(200),
    review(order, reference).expect(200),
  ]);
  assert.equal(first.body.status, "Queued");
  assert.equal(first.body.paymentStatus, "paid");
  assert.equal(first.body.paidAt, second.body.paidAt);
  await request(app)
    .get(shopRoute(order) + pdf)
    .set(auth(owner))
    .expect(200);
  const statement = (
    await request(app)
      .get("/api/workspace/commissions")
      .set(auth(owner))
      .expect(200)
  ).body;
  assert.equal(statement.summary.sales, order.amount * 100);
  assert.equal(statement.summary.commission, Math.round(order.amount * 5));
  assert.equal(
    statement.summary.finalRevenue,
    order.amount * 100 - Math.round(order.amount * 5),
  );
  const overview = (
    await request(app)
      .get("/api/admin/commissions")
      .set(auth(admin))
      .expect(200)
  ).body;
  assert.equal(
    overview.shops.find((entry) => entry.id === shop.id).finalRevenue,
    statement.summary.finalRevenue,
  );
  const duplicate = await book();
  await report(duplicate, reference).expect(200);
  await review(duplicate, reference).expect(409);
  await request(app)
    .patch(`${shopRoute(duplicate)}/status`)
    .set(auth(owner))
    .send({ status: "Printing" })
    .expect(409);
});

test("an admin can see pending and disputed references, and dismiss or confirm them after checking the shop", async () => {
  const order = await book();
  const reference = "1234567890011";
  await report(order, reference).expect(200);
  await request(app)
    .get("/api/admin/gcash-payments")
    .set(auth(owner))
    .expect(403);
  const pending = (
    await request(app)
      .get("/api/admin/gcash-payments")
      .set(auth(admin))
      .expect(200)
  ).body.items.find((item) => item._id === order._id);
  assert.equal(pending.gcashPayment.state, "pending");
  assert.equal(pending.files, undefined);
  await review(
    order,
    reference,
    "dispute",
    "The reference is missing from our history.",
  ).expect(200);
  await review(order, reference).expect(409);
  const adminRoute = `/api/admin/gcash-payments/${order._id}/resolve`;
  await request(app)
    .post(adminRoute)
    .set(auth(admin))
    .send({
      reference,
      decision: "dismiss",
      reason: "Please check the number on your receipt.",
    })
    .expect(200);
  await request(app)
    .patch(`${shopRoute(order)}/status`)
    .set(auth(owner))
    .send({ status: "Printing" })
    .expect(409);
  const corrected = "1234567890012";
  await report(order, corrected).expect(200);
  await request(app)
    .post(adminRoute)
    .set(auth(admin))
    .send({ reference, decision: "confirm", reason: "Checked with the shop." })
    .expect(409);
  await request(app)
    .post(adminRoute)
    .set(auth(admin))
    .send({
      reference: corrected,
      decision: "confirm",
      reason: "Matched in the shop’s history.",
    })
    .expect(200);
  await request(app)
    .get(`${shopRoute(order)}/files/${upload._id}`)
    .set(auth(owner))
    .expect(200);
});

test("GCash history is limited to approved shops and deletion purges records and private files", async () => {
  const otherShop = await Shop.create({ name: "Another Print Shop", open: false });
  const draft = await Shop.create({ name: "Draft Print Shop", registrationStatus: "draft" });
  const route = "/api/admin/gcash-transactions";
  const selected = `${route}?shopId=${shop.id}`;
  await request(app).get(selected).set(auth(owner)).expect(403);
  await request(app).get(route).set(auth(admin)).expect(400);
  const { items, next } = (await request(app).get(selected).set(auth(admin)).expect(200)
    .expect("Cache-Control", "private, no-store")).body;
  assert.equal(next, null);
  assert.deepEqual(items.map((item) => item.reference), ["1234567890012", "1234567890001"]);
  assert.deepEqual(items.map((item) => item.verifiedBy), ["admin", "shop"]);
  assert.ok(items.every((item) => item.amount > 0 && Number.isFinite(Date.parse(item.paidAt)) && !item.files));
  assert.deepEqual((await request(app).get(`${selected}&after=${items[0]._id}`).set(auth(admin)).expect(200)).body.items, items.slice(1));
  await request(app).get(`${route}?shopId=${otherShop.id}`).set(auth(admin)).expect(200, { items: [], next: null });
  await request(app).get(`${route}?shopId=${otherShop.id}&after=${items[0]._id}`).set(auth(admin)).expect(404);
  await request(app).get(`${route}?shopId=${draft.id}`).set(auth(admin)).expect(404);

  const storage = gridFsStorage();
  const privatePaths = await Promise.all(["ID", "Gallery", "Old QR", "Order PDF"].map((name) =>
    storage.put(Buffer.from(name)),
  ));
  const [idPath, photoPath, oldQr, pdfPath] = privatePaths;
  await Shop.updateOne({ _id: shop.id }, {
    ownerIdPhotos: [{ side: "front", path: idPath }],
    photos: [{ path: photoPath }],
  });
  const currentQr = (await Shop.findById(shop.id).select("+gcashQr")).gcashQr.path;
  const pdf = await Upload.create({ owner: customer.user.id, path: pdfPath });
  await Order.updateOne({ _id: items[0]._id }, {
    $push: { files: { upload: pdf._id } },
    $set: { "gcashQr.path": oldQr },
  });
  const otherOrder = await Order.create({
    shop: otherShop.id,
    customer: customer.user.id,
    requestKey: randomUUID(),
    files: [{ upload: upload._id }],
  });
  const message = await Message.create({
    shop: shop.id,
    customer: customer.user.id,
    sender: "customer",
    body: "Print question",
    requestKey: randomUUID(),
  });
  await Shop.updateOne({ _id: shop.id }, { deletedAt: new Date() });
  const shops = (await request(app).get(`${route}/shops`).set(auth(admin)).expect(200)).body;
  assert.ok(shops.some((row) => row._id === otherShop.id));
  assert.ok(shops.every((row) => row._id !== shop.id && row._id !== draft.id));
  await request(app).get(selected).set(auth(admin)).expect(404);
  await request(app).delete(`/api/admin/shops/${shop.id}`).set(auth(admin)).expect(200);
  assert.equal(await Order.countDocuments({ shop: shop.id }), 0);
  assert.equal(await Message.findById(message.id), null);
  assert.equal(await Upload.findById(pdf.id), null);
  for (const path of [...privatePaths, currentQr]) await assert.rejects(storage.read(path));
  assert.ok(await Order.findById(otherOrder.id));
  const shared = await Upload.findById(upload._id);
  assert.ok((await storage.read(shared.path)).length);
});
