import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { Order, Shop, User } from "../src/models.js";
import { gridFsStorage } from "../src/storage.js";

let mongo, app, shop, customer, stranger, owner, otherOwner, otherShop, upload, admin;
const auth = (account) => ({ Authorization: `Bearer ${account.token}` });
const recipient = { name: "Pilot Prints", mobile: "09123456789" };

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const fileStorage = gridFsStorage();
  app = createApp({
    secret: "color-messaging-regression-test-signing-secret",
    fileStorage,
    allowCustomerPasswordAuth: true,
    checkEmailDomain: async () => true,
  });
  await Promise.all([Order.init(), mongoose.model("Message").init()]);
  async function signUp(name, accountType) {
    return (
      await request(app)
        .post("/api/auth/signup")
        .send({
          name,
          email: `${name}@example.test`,
          password: "password-for-fixtures",
          accountType,
          phone: recipient.mobile,
        })
        .expect(201)
    ).body;
  }
  [customer, stranger, owner, otherOwner, admin] = await Promise.all([
    signUp("customer", "customer"),
    signUp("stranger", "customer"),
    signUp("owner", "owner"),
    signUp("otherowner", "owner"),
    signUp("reviewer", "customer"),
  ]);
  await User.updateOne({ _id: admin.user.id }, { accountType: "admin" });
  const qr = await readFile(
    new URL("./fixtures/gcash-qr.png", import.meta.url),
  );
  shop = await Shop.create({
    hours: "24/7",
    ...recipient,
    owner: owner.user.id,
    open: true,
    monoRate: 2,
    colorRate: 4,
    colorRateMax: 12,
    acceptsGcash: true,
    gcashRecipient: recipient,
    gcashQr: { path: await fileStorage.put(qr, "image/png") },
  });
  otherShop = await Shop.create({
    name: "Other Prints",
    owner: otherOwner.user.id,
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

test("participants can privately message before booking, with safe retry and no access for a different shop or customer", async () => {
  const thread = `/api/messages/${shop.id}`;
  const workspaceThread = `/api/workspace/messages/${customer.user.id}`;
  await request(app).get(thread).expect(401);
  assert.deepEqual(
    (await request(app).get(thread).set(auth(customer)).expect(200)).body
      .messages,
    [],
  );
  await request(app).get(workspaceThread).set(auth(owner)).expect(404);
  const input = {
    body: "  Can you print full-page color?  ",
    requestKey: randomUUID(),
  };
  const send = () =>
    request(app).post(thread).set(auth(customer)).send(input).expect(201);
  const [first, retry] = await Promise.all([send(), send()]);
  assert.equal(first.body._id, retry.body._id);
  assert.equal(first.body.body, input.body.trim());
  assert.equal(first.body.sender, "customer");
  await request(app)
    .get("/api/messages/unread")
    .set(auth(customer))
    .expect(200, { unread: false });
  await request(app)
    .get("/api/workspace/messages/unread")
    .set(auth(owner))
    .expect(200, { unread: true });
  await request(app)
    .get("/api/workspace/messages/unread")
    .set(auth(otherOwner))
    .expect(200, { unread: false });
  await request(app)
    .post(`${workspaceThread}/read`)
    .set(auth(otherOwner))
    .send({ through: first.body._id })
    .expect(404);
  await request(app)
    .post(`${workspaceThread}/read`)
    .set(auth(owner))
    .send({ through: first.body._id })
    .expect(200);
  await request(app)
    .get("/api/workspace/messages/unread")
    .set(auth(owner))
    .expect(200, { unread: false });
  await request(app).get(workspaceThread).set(auth(otherOwner)).expect(404);
  await request(app).get(workspaceThread).set(auth(customer)).expect(403);
  await request(app)
    .get(`${thread}?before=${first.body._id}`)
    .set(auth(stranger))
    .expect(404);
  await request(app)
    .post(thread)
    .set(auth(customer))
    .send({ body: " ", requestKey: randomUUID() })
    .expect(400);
  const reply = (
    await request(app)
      .post(workspaceThread)
      .set(auth(owner))
      .send({
        body: "Yes, select Photos or backgrounds when you request a quote.",
        requestKey: randomUUID(),
      })
      .expect(201)
  ).body;
  assert.equal(reply.sender, "shop");
  await request(app)
    .get("/api/messages/unread")
    .set(auth(customer))
    .expect(200, { unread: true });
  await request(app)
    .post(`${thread}/read`)
    .set(auth(stranger))
    .send({ through: reply._id })
    .expect(404);
  const threadView = (
    await request(app).get(thread).set(auth(customer)).expect(200)
  ).body;
  assert.equal(threadView.unreadThrough, reply._id);
  await request(app)
    .post(`${thread}/read`)
    .set(auth(customer))
    .send({ through: first.body._id })
    .expect(200);
  await request(app)
    .get("/api/messages/unread")
    .set(auth(customer))
    .expect(200, { unread: true });
  await request(app)
    .post(`${thread}/read`)
    .set(auth(customer))
    .send({ through: reply._id })
    .expect(200);
  await request(app)
    .get("/api/messages/unread")
    .set(auth(customer))
    .expect(200, { unread: false });
  assert.deepEqual(
    (await request(app).get(thread).set(auth(customer)).expect(200)).body
      .messages,
    [first.body, reply],
  );
  assert.deepEqual(
    (
      await request(app)
        .get(`${thread}?before=${reply._id}`)
        .set(auth(customer))
        .expect(200)
    ).body.messages,
    [first.body],
  );
  const inbox = (
    await request(app).get("/api/messages").set(auth(customer)).expect(200)
  ).body;
  assert.deepEqual(inbox, [
    { peerId: shop.id, name: shop.name, lastMessage: reply },
  ]);
  const ownerInbox = (
    await request(app)
      .get("/api/workspace/messages")
      .set(auth(owner))
      .expect(200)
  ).body;
  assert.deepEqual(ownerInbox, [
    { peerId: customer.user.id, name: "customer", lastMessage: reply },
  ]);
  assert.deepEqual(
    (await request(app).get("/api/messages").set(auth(stranger)).expect(200))
      .body,
    [],
  );
  assert.deepEqual(
    (
      await request(app)
        .get("/api/workspace/messages")
        .set(auth(otherOwner))
        .expect(200)
    ).body,
    [],
  );
  await request(app)
    .get(`/api/messages/${otherShop.id}`)
    .set(auth(otherOwner))
    .expect(409);
});

test("the bookings switch pauses new requests and preserves operating settings", async () => {
  const current = (
    await request(app).get("/api/workspace").set(auth(owner)).expect(200)
  ).body;
  const toggle = (open, expectedVersion, account = owner) =>
    request(app)
      .patch("/api/workspace/bookings")
      .set(auth(account))
      .send({ open, expectedVersion });
  await toggle(true, 0, otherOwner).expect(409);
  await toggle(false, current.__v, customer).expect(403);
  const closed = (await toggle(false, current.__v).expect(200)).body;
  assert.equal(closed.open, false);
  assert.equal(closed.colorRate, current.colorRate);
  assert.equal(closed.hours, current.hours);
  await toggle(true, current.__v).expect(409);
  const opened = (await toggle(true, closed.__v).expect(200)).body;
  assert.equal(opened.open, true);
});

test("an assigned shop can review the request before quoting and can print after verifying the quoted payment", async () => {
  const pickup = new Date(Date.now() + 3_600_000).toISOString();
  const booking = {
    shopId: shop.id,
    fileIds: [upload._id],
    requestKey: randomUUID(),
    paymentMethod: "gcash",
    settings: {
      paper: "Legal",
      color: "Color",
      sides: "Single-sided",
      copies: 2,
      pageRange: "1",
    },
  };
  const estimate = (
    await request(app)
      .post("/api/quote")
      .set(auth(customer))
      .send(booking)
      .expect(200)
  ).body;
  assert.deepEqual(estimate, {
    pages: 1,
    amount: 10,
    amountMax: 30,
    rate: 4,
    rateMax: 12,
    paperMultiplier: 1.25,
  });
  const book = (input) =>
    request(app).post("/api/orders").set(auth(customer)).send(input);
  const stale = await book({
    ...booking,
    expectedAmount: 10,
    expectedAmountMax: 31,
    requestedPickupAt: pickup,
  }).expect(409);
  assert.equal(stale.body.amountMax, 30);
  await book({ ...booking, expectedAmount: 10, expectedAmountMax: 30 }).expect(
    400,
  );
  await book({
    ...booking,
    requestedPickupAt: new Date(Date.now() - 60_000).toISOString(),
  }).expect(400);
  const input = {
    ...booking,
    expectedAmount: 10,
    expectedAmountMax: 30,
    requestedPickupAt: pickup,
  };
  const order = (await book(input).expect(201)).body;
  await Shop.updateOne({ _id: shop.id }, { hours: "Sun 8 AM–9 AM" });
  const noon = `${new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10)}T12:00:00+08:00`;
  await book({ ...input, requestKey: randomUUID(), requestedPickupAt: noon }).expect(409);
  await Shop.updateOne({ _id: shop.id }, { hours: "24/7" });
  assert.equal(order.status, "Awaiting quote");
  assert.equal(order.requestedPickupAt, pickup);
  assert.deepEqual(order.printQuote, { amountMin: 10, amountMax: 30 });
  assert.equal(order.gcashRecipient, undefined);
  assert.equal((await book(input).expect(200)).body._id, order._id);

  const customerRoute = `/api/orders/${order._id}`;
  const workspace = `/api/workspace/orders/${order._id}`;
  const reference = "1234567890123";
  const report = () =>
    request(app)
      .post(`${customerRoute}/gcash-reference`)
      .set(auth(customer))
      .send({ reference });
  const download = (account = owner) =>
    request(app)
      .get(`${workspace}/files/${order.files[0].upload}`)
      .set(auth(account));
  const offer = (amount, who = owner) =>
    request(app).post(`${workspace}/quote`).set(auth(who)).send({ amount });
  const start = () =>
    request(app)
      .patch(`${workspace}/status`)
      .set(auth(owner))
      .send({ status: "Printing" });
  await download().expect(403);
  const preview = (page, account = owner) =>
    download(account).query({ previewPage: page });
  await preview(1, otherOwner).expect(404);
  await preview(0).expect(400);
  const image = await preview(1).expect(200).expect("Cache-Control", "private, no-store");
  assert.match(image.body.uri, /^data:image\/jpeg;base64,\/9j/);
  assert.equal(Math.max(image.body.width, image.body.height), 1440);
  await download(otherOwner).expect(404);
  await request(app)
    .get(`${customerRoute}/files/${order.files[0].upload}`)
    .set(auth(stranger))
    .expect(404);
  const queue = (
    await request(app).get("/api/workspace/live").set(auth(owner)).expect(200)
  ).body.orders;
  assert.equal(
    queue.find((item) => item._id === order._id).requestedPickupAt,
    pickup,
  );
  await request(app)
    .get(`${customerRoute}/gcash-qr`)
    .set(auth(customer))
    .expect(404);
  await report().expect(409);
  await start().expect(409);
  await offer(20, otherOwner).expect(404);
  await offer(0).expect(400);
  await offer(20.001).expect(400);
  await Shop.updateOne({ _id: shop.id }, { colorRate: 15, colorRateMax: 20 });
  const sent = (await offer(42).expect(200)).body;
  assert.equal(sent.amount, 42);
  assert.equal(sent.status, "Awaiting payment");
  assert.deepEqual(sent.gcashRecipient, recipient);
  assert.equal(
    (await offer(42).expect(200)).body.printQuote.offeredAt,
    sent.printQuote.offeredAt,
  );
  await offer(21).expect(409);
  await request(app)
    .get(`${customerRoute}/gcash-qr`)
    .set(auth(customer))
    .expect(200);
  await start().expect(409);
  await report().expect(200);
  await download().expect(403);
  await start().expect(409);
  const paid = (
    await request(app)
      .post(`${workspace}/gcash-review`)
      .set(auth(owner))
      .send({ reference, decision: "confirm" })
      .expect(200)
  ).body;
  assert.equal(paid.amount, 42);
  assert.equal(paid.status, "Queued");
  assert.equal(
    (await Order.findById(order._id).select("+commissionCentavos"))
      .commissionCentavos,
    210,
  );
  await download().expect(200);
  assert.equal((await start().expect(200)).body.status, "Printing");

  const mono = (
    await book({
      ...booking,
      requestKey: randomUUID(),
      settings: { ...booking.settings, color: "Black & white" },
      requestedPickupAt: pickup,
      expectedAmount: 5,
    }).expect(201)
  ).body;
  assert.equal(mono.status, "Awaiting quote");
  assert.equal(mono.amount, 5);
  assert.deepEqual(mono.printQuote, { amountMin: 5 });
  const quoteMono = (amount) =>
    request(app)
      .post(`/api/workspace/orders/${mono._id}/quote`)
      .set(auth(owner))
      .send({ amount });
  const finalized = (await quoteMono(6).expect(200)).body;
  assert.equal(finalized.status, "Awaiting payment");
  assert.equal(finalized.amount, 6);
  assert.equal(finalized.customerName, "customer");
  const operations = {
    hours: "8 AM to 6 PM",
    contact: recipient.mobile,
    monoRate: 2,
    colorRate: 15,
    open: true,
  };
  const update = (colorRateMax) =>
    request(app)
      .patch("/api/workspace/operations")
      .set(auth(owner))
      .send({ ...operations, colorRateMax });
  await update(14).expect(400);
  const pending = (await update(null).expect(200)).body.detailsRequest;
  await request(app).post(`/api/admin/shops/${shop.id}/details-decision`).set(auth(admin))
    .send({ requestId: pending.requestId, decision: "approved" }).expect(200);
  await book({
    ...booking,
    requestKey: randomUUID(),
    requestedPickupAt: pickup,
  }).expect(409);
});

test("owner edits stay private until review, and direct admin edits supersede overlapping requests", async () => {
  const workspace = () => request(app).get("/api/workspace").set(auth(owner)).expect(200);
  const stage = (version, changes, account = owner) => request(app).post("/api/workspace/details-request").set(auth(account))
    .send({ expectedVersion: version, changes });
  const decide = (requestId, decision, account = admin, reason = "") => request(app)
    .post(`/api/admin/shops/${shop.id}/details-decision`).set(auth(account)).send({ requestId, decision, reason });
  const current = (await workspace()).body;
  await stage(current.__v, { open: false }).expect(400);
  await stage(current.__v, { name: "Other Shop" }, customer).expect(403);
  const pending = (await stage(current.__v, { name: "New Prints", hours: "Mon–Fri 8 AM–5 PM" }).expect(201)).body;
  assert.equal(pending.name, current.name);
  const publicShop = (await request(app).get("/api/shops").set(auth(customer)).expect(200)).body.find(({ _id }) => _id === current._id);
  assert.equal(publicShop.detailsRequest, undefined);
  assert.equal(publicShop.name, current.name);
  await stage(pending.__v, { name: "Another Name" }).expect(409);
  await decide(pending.detailsRequest.requestId, "approved", owner).expect(403);
  const waiting = (await request(app).get("/api/admin/details-requests").set(auth(admin)).expect(200)).body;
  assert.equal(waiting[0].detailsRequest.changes.name, "New Prints");
  const approved = (await decide(pending.detailsRequest.requestId, "approved").expect(200)).body;
  assert.equal(approved.name, "New Prints");
  assert.equal(approved.hours, "Mon–Fri 8 AM–5 PM");
  const next = (await stage(approved.__v, { name: "Pending Name" }).expect(201)).body;
  const direct = (await request(app).patch(`/api/admin/shops/${shop.id}/details`).set(auth(admin))
    .send({ expectedVersion: next.__v, changes: { name: "Admin Prints", location: { address: "New Street, Naga City", coordinates: { latitude: 13.6, longitude: 123.2 } } } }).expect(200)).body;
  assert.equal(direct.locationAddress, "New Street, Naga City");
  assert.equal(direct.name, "Admin Prints");
  assert.equal(direct.detailsRequest.status, "rejected");
  await decide(next.detailsRequest.requestId, "approved").expect(409);
  await Order.updateOne({ shop: shop.id, customer: customer.user.id }, { $unset: { customerName: 1 } });
  const live = (await request(app).get("/api/workspace/live").set(auth(owner)).expect(200)).body;
  assert.ok(live.orders.length);
  assert.ok(live.orders.every((order) => order.customerName === "customer"));
});
