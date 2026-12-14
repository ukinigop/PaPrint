import { before, after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { PDFDocument, PDFName } from "pdf-lib";
import sharp from "sharp";
import { createHash, randomUUID } from "node:crypto";
import { createApp as createCurrentApp } from "../src/app.js";
import { gridFsStorage } from "../src/storage.js";
import express from "express";
import hostedHandler from "../../api/index.js";
import { Order, Upload, Shop, User, seedShops } from "../src/models.js";
import { seedDemoOwner, demoOwner } from "../src/demo-owner.js";
import { promoteAdmin } from "../src/admin-account.js";

let mongo,
  app,
  folder,
  customer,
  other,
  shop,
  shopToken,
  otherShopToken,
  pdf,
  file,
  order,
  key;
const delivered = [];
const auth = (token) => ({ Authorization: `Bearer ${token}` });
const createApp = (options) => createCurrentApp({
  checkEmailDomain: async () => true,
  allowCustomerPasswordAuth: true,
  ...options,
  allowLegacyCashBookings: true,
});
const photoFixture = (background) =>
  sharp({ create: { width: 120, height: 80, channels: 3, background } })
    .png()
    .toBuffer();
async function uploadIdSide(
  app,
  token,
  side,
  color = side === "front" ? "#225cbb" : "#19784f",
) {
  return request(app)
    .post(`/api/workspace/owner-id/${side}`)
    .set(auth(token))
    .attach("files", await photoFixture(color), `${side}.png`);
}
async function uploadOwnerId(app, token) {
  assert.equal((await uploadIdSide(app, token, "front")).status, 201);
  const back = await uploadIdSide(app, token, "back");
  assert.equal(back.status, 201);
  return back.body;
}
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await seedShops();
  await Order.init();
  folder = await mkdtemp(path.join(os.tmpdir(), "paprint-test-"));
  app = createApp({
    secret: "test-secret-with-at-least-32-characters",
    shopPin: "2468",
    enableLegacyShopAccess: true,
    uploadDir: folder,
    pushSender: async (notification) => delivered.push(notification),
  });
  customer = (await request(app).post("/api/session")).body.token;
  other = (await request(app).post("/api/session")).body.token;
  const shops = (await request(app).get("/api/shops").set(auth(customer))).body;
  shop = shops.find((s) => s.open);
  shopToken = (
    await request(app)
      .post("/api/shop-session")
      .send({ shopId: shop._id, pin: "2468" })
  ).body.token;
  otherShopToken = (
    await request(app)
      .post("/api/shop-session")
      .send({ shopId: shops.find((s) => s._id !== shop._id)._id, pin: "2468" })
  ).body.token;
  const document = await PDFDocument.create();
  document.addPage();
  document.addPage();
  pdf = Buffer.from(await document.save());
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (folder) await rm(folder, { recursive: true, force: true });
});
test("private PDF previews allow local blobs while retaining other security restrictions", async () => {
  const response = await request(app).get("/api/health").expect(200);
  const policy = response.headers["content-security-policy"];
  assert.match(policy, /(?:^|;)frame-src 'self' blob:(?:;|$)/);
  assert.match(policy, /(?:^|;)object-src blob:(?:;|$)/);
  assert.match(policy, /(?:^|;)script-src 'self'(?:;|$)/);
  assert.match(policy, /(?:^|;)frame-ancestors 'self'(?:;|$)/);
});

test("shops require a session and shop PIN is enforced", async () => {
  assert.equal((await request(app).get("/api/shops")).status, 401);
  assert.equal(
    (
      await request(app)
        .post("/api/shop-session")
        .send({ shopId: shop._id, pin: "wrong" })
    ).status,
    401,
  );
});
test("renewing a guest session preserves the customer identity", async () => {
  const jwt = (await import("jsonwebtoken")).default;
  const identity = jwt.verify(
    customer,
    "test-secret-with-at-least-32-characters",
  );
  const expired = jwt.sign(
    { id: identity.id, role: "customer" },
    "test-secret-with-at-least-32-characters",
    { expiresIn: -1 },
  );
  const renewed = await request(app).post("/api/session").set(auth(expired));
  assert.equal(renewed.status, 200);
  assert.equal(renewed.body.customerId, identity.id);
});
test("PDF upload validates bytes and reads actual page count", async () => {
  const bad = await request(app)
    .post("/api/uploads")
    .set(auth(customer))
    .attach("files", Buffer.from("not a PDF"), "fake.pdf");
  assert.equal(bad.status, 400);
  assert.equal(await Upload.countDocuments(), 0);
  const uploaded = await request(app)
    .post("/api/uploads")
    .set(auth(customer))
    .attach("files", pdf, "thesis.pdf");
  assert.equal(uploaded.status, 201);
  file = uploaded.body[0];
  assert.equal(file.pages, 2);
  assert.equal(file.path, undefined);
});
test("uploaded PDF previews are private and available before booking", async () => {
  const route = `/api/uploads/${file._id}/preview`;
  await request(app).get(route).expect(401);
  await request(app).get(route).set(auth(other)).expect(404);
  await request(app).get(route).set(auth(shopToken)).expect(403);
  await request(app)
    .get(`/api/uploads/${new mongoose.Types.ObjectId()}/preview`)
    .set(auth(customer))
    .expect(404);
  const response = await request(app)
    .get(route)
    .set(auth(customer))
    .expect(200);
  assert.match(response.headers["content-type"], /^application\/pdf/);
  assert.match(response.headers["content-disposition"], /^inline;/);
  assert.equal(response.headers["cache-control"], "private, no-store");
  assert.deepEqual(response.body, pdf);
  assert.equal(await Order.countDocuments(), 0);
});
test("JPG, PNG, and WebP uploads produce one printable page and keep their display names", async () => {
  const uploadApp = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const png = await photoFixture("#31538d");
  const jpg = await sharp(png).jpeg().toBuffer();
  const webp = await sharp(png).webp().toBuffer();
  await request(uploadApp).post("/api/uploads").set(auth(customer))
    .attach("files", png, "mislabeled.jpg").expect(400);
  const uploaded = (await request(uploadApp).post("/api/uploads").set(auth(customer))
    .attach("files", jpg, "photo.jpg")
    .attach("files", png, "drawing.png").expect(201)).body;
  const session = (await request(uploadApp).post("/api/uploads/chunked").set(auth(customer))
    .send({ name: "flyer.webp", size: webp.length }).expect(201)).body;
  const root = `/api/uploads/chunked/${session.id}`;
  await request(uploadApp).put(`${root}/parts/0`).set(auth(customer))
    .set("Content-Type", "application/octet-stream").send(webp).expect(200);
  const converted = (await request(uploadApp).post(`${root}/complete`).set(auth(customer)).expect(201)).body;
  const [renamed] = (await request(uploadApp).post("/api/uploads").set(auth(customer))
    .attach("files", webp, "another.webp").expect(201)).body;
  assert.equal(converted.digest, createHash("sha256").update(webp).digest("hex"));
  assert.equal(renamed.digest, converted.digest);
  assert.deepEqual([...uploaded, converted].map(({ name, pages }) => [name, pages]), [
    ["photo.jpg", 1], ["drawing.png", 1], ["flyer.webp", 1],
  ]);
  for (const file of [...uploaded, converted]) {
    const route = `/api/uploads/${file._id}/preview`;
    await request(uploadApp).get(route).set(auth(other)).expect(404);
    const preview = await request(uploadApp).get(route).set(auth(customer))
      .expect(200).expect("Content-Type", /application\/pdf/);
    assert.ok(preview.headers["content-disposition"].endsWith(file.name.replace(/\.[^.]+$/, ".pdf")));
    assert.equal((await PDFDocument.load(preview.body)).getPageCount(), 1);
  }
});
test("PDF preview renderer serves local assets with no document credentials and keeps framing restricted", async () => {
  const renderer = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const viewer = await request(renderer).get("/api/pdf-preview").expect(200);
  assert.match(viewer.text, /<canvas/);
  assert.match(
    viewer.headers["content-security-policy"],
    /frame-ancestors 'self'/,
  );
  assert.match(viewer.headers["content-security-policy"], /script-src 'self';/);
  assert.ok(!viewer.text.includes("https://"));
  for (const name of [
    "client.js",
    "pdf.mjs",
    "pdf.worker.mjs",
    "body.ttf",
    "title.ttf",
  ])
    await request(renderer).get(`/api/pdf-preview/assets/${name}`).expect(200);
  await request(renderer)
    .get("/api/pdf-preview/assets/private.pdf")
    .expect(404);
  await request(renderer)
    .get("/api/pdf-preview/resources/other/secrets.ttf")
    .expect(404);
  await request(renderer)
    .get("/api/pdf-preview/resources/standard_fonts/LiberationSans-Regular.ttf")
    .expect(200);
});
const payload = () => ({
  shopId: shop._id,
  fileIds: [file._id],
  settings: {
    paper: "Legal",
    color: "Color",
    sides: "Double-sided",
    copies: 3,
  },
  notes: "Please staple",
  requestKey: key,
});
test("quote is authoritative and rejects another customer’s files and closed shops", async () => {
  key = randomUUID();
  const quote = await request(app)
    .post("/api/quote")
    .set(auth(customer))
    .send({ ...payload(), amount: 1 });
  assert.equal(quote.status, 200);
  assert.equal(quote.body.amount, 2 * 3 * shop.colorRate * 1.25);
  assert.equal(quote.body.rate, shop.colorRate);
  assert.equal(quote.body.paperMultiplier, 1.25);
  assert.equal(
    (await request(app).post("/api/quote").set(auth(other)).send(payload()))
      .status,
    400,
  );
  const closed = await Shop.findOne({ open: false });
  assert.equal(
    (
      await request(app)
        .post("/api/orders")
        .set(auth(customer))
        .send({ ...payload(), shopId: closed.id })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/orders")
        .set(auth(customer))
        .send({ ...payload(), settings: { ...payload().settings, copies: 0 } })
    ).status,
    400,
  );
});
test("booking persists, concurrent retries create only one order", async () => {
  const results = await Promise.all(
    [1, 2, 3].map(() =>
      request(app).post("/api/orders").set(auth(customer)).send(payload()),
    ),
  );
  assert.ok(results.every((r) => [200, 201].includes(r.status)));
  order = results[0].body;
  assert.equal(await Order.countDocuments(), 1);
  assert.equal(order.status, "Queued");
  assert.match(order.pickupCode, /^\d{6}$/);
  assert.equal(
    (await request(app).get("/api/orders").set(auth(customer))).body[0]._id,
    order._id,
  );
  assert.equal(
    (await request(app).get("/api/orders").set(auth(other))).body.length,
    0,
  );
});
test("files are accessible only to their customer or assigned shop", async () => {
  const route = `/api/orders/${order._id}/files/${file._id}`;
  assert.equal((await request(app).get(route).set(auth(customer))).status, 200);
  assert.equal(
    (await request(app).get(route).set(auth(shopToken))).status,
    200,
  );
  assert.equal((await request(app).get(route).set(auth(other))).status, 404);
  assert.equal(
    (await request(app).get(route).set(auth(otherShopToken))).status,
    404,
  );
});
test("shop transitions are ordered and customer cannot mutate status", async () => {
  const route = `/api/orders/${order._id}/status`;
  assert.equal(
    (
      await request(app)
        .patch(route)
        .set(auth(customer))
        .send({ status: "Printing" })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .patch(route)
        .set(auth(otherShopToken))
        .send({ status: "Printing" })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(app)
        .patch(route)
        .set(auth(shopToken))
        .send({ status: "Ready for pickup" })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(app)
        .patch(route)
        .set(auth(shopToken))
        .send({ status: "Printing" })
    ).status,
    200,
  );
});
test("ready state creates durable pickup notification and sends exactly one push", async () => {
  await request(app)
    .post("/api/device")
    .set(auth(customer))
    .send({ pushToken: "ExponentPushToken[test-token]" })
    .expect(200);
  const route = `/api/orders/${order._id}/status`;
  const ready = await request(app)
    .patch(route)
    .set(auth(shopToken))
    .send({ status: "Ready for pickup" });
  assert.equal(ready.status, 200);
  assert.ok(ready.body.readyAt);
  assert.equal(ready.body.pushState, "sent");
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].data.orderId, order._id);
  assert.equal(
    (
      await request(app)
        .patch(route)
        .set(auth(shopToken))
        .send({ status: "Ready for pickup" })
    ).status,
    409,
  );
  assert.equal(delivered.length, 1);
  await request(app)
    .post(`/api/orders/${order._id}/payment`)
    .set(auth(shopToken))
    .expect(200);
  await request(app)
    .patch(route)
    .set(auth(shopToken))
    .send({ status: "Collected" })
    .expect(200);
  const collected = (await request(app).get("/api/orders").set(auth(customer)))
    .body[0];
  assert.equal(collected.status, "Collected");
  assert.ok(collected.readyAt);
});

test("hosted PDFs survive API recreation in private GridFS storage", async () => {
  const settings = {
    secret: "test-secret-with-at-least-32-characters",
    shopPin: "2468",
    fileStorage: gridFsStorage(),
    enableLegacyShopAccess: true,
    maxUploadBytes: 3 * 1024 * 1024,
    trustProxy: true,
  };
  const hosted = createApp(settings);
  const config = await request(hosted).get("/api/config");
  assert.equal(config.body.maxUploadBytes, 3 * 1024 * 1024);
  const uploaded = await request(hosted)
    .post("/api/uploads")
    .set(auth(customer))
    .attach("files", pdf, "hosted.pdf");
  assert.equal(uploaded.status, 201);
  const hostedFile = uploaded.body[0];
  const booked = await request(hosted)
    .post("/api/orders")
    .set(auth(customer))
    .send({
      ...payload(),
      fileIds: [hostedFile._id],
      requestKey: randomUUID(),
    });
  assert.equal(booked.status, 201);
  const recreated = createApp(settings);
  const route = `/api/orders/${booked.body._id}/files/${hostedFile._id}`;
  const downloaded = await request(recreated).get(route).set(auth(shopToken));
  assert.equal(downloaded.status, 200);
  assert.deepEqual(downloaded.body, pdf);
  assert.equal(
    (await request(recreated).get(route).set(auth(other))).status,
    404,
  );
  assert.equal((await request(recreated).get(route)).status, 401);
});

test("hosted upload limit rejects large PDFs before writing to storage", async () => {
  let writes = 0;
  const limited = createApp({
    secret: "test-secret-with-at-least-32-characters",
    shopPin: "2468",
    maxUploadBytes: 10,
    fileStorage: {
      put() {
        writes++;
      },
      remove() {},
      read() {},
    },
  });
  const result = await request(limited)
    .post("/api/uploads")
    .set(auth(customer))
    .attach("files", pdf, "large.pdf");
  assert.equal(result.status, 400);
  assert.equal(writes, 0);
});

test("Vercel entry point connects to MongoDB and serves API routes", async () => {
  const original = {
    MONGODB_URI: process.env.MONGODB_URI,
    JWT_SECRET: process.env.JWT_SECRET,
    SHOP_PIN: process.env.SHOP_PIN,
    ENABLE_LEGACY_SHOP_ACCESS: process.env.ENABLE_LEGACY_SHOP_ACCESS,
  };
  Object.assign(process.env, {
    MONGODB_URI: mongo.getUri(),
    JWT_SECRET: "test-secret-with-at-least-32-characters",
    SHOP_PIN: "2468",
    ENABLE_LEGACY_SHOP_ACCESS: "true",
  });
  try {
    const entry = express();
    entry.use(hostedHandler);
    await request(entry).get("/api/health").expect(200, { ok: true });
    await Shop.updateOne({ _id: shop._id }, { hours: "24/7", colorRateMax: shop.colorRate + 5, acceptsGcash: true, gcashRecipient: { name: "Test Shop", mobile: "09123456789" }, gcashQr: { path: "test-checkout-qr" } });
    const config = await request(entry).get("/api/config").expect(200);
    assert.equal(config.body.maxUploadBytes, 25 * 1024 * 1024);
    assert.equal(config.body.maxDirectUploadBytes, 3 * 1024 * 1024);
    const shops = await request(entry)
      .get("/api/shops")
      .set(auth(customer))
      .expect(200);
    assert.equal(shops.body.length, 3);
    const uploaded = await request(entry)
      .post("/api/uploads")
      .set(auth(customer))
      .attach("files", pdf, "function-upload.pdf")
      .expect(201);
    const booked = await request(entry)
      .post("/api/orders")
      .set(auth(customer))
      .send({
        ...payload(),
        fileIds: [uploaded.body[0]._id],
        requestKey: randomUUID(),
        paymentMethod: "gcash",
        requestedPickupAt: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .expect(201);
    assert.equal(booked.body.status, "Awaiting quote");
    await request(entry)
      .get(`/api/orders/${booked.body._id}/files/${uploaded.body[0]._id}`)
      .set(auth(shopToken))
      .expect(403);
  } finally {
    await Shop.updateOne({ _id: shop._id }, { $set: { hours: shop.hours }, $unset: { colorRateMax: 1, acceptsGcash: 1, gcashRecipient: 1, gcashQr: 1 } });
    for (const [name, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
});

test("email accounts hash passwords, validate credentials, and persist preferences", async () => {
  const email = `account-${randomUUID()}@example.test`;
  const password = "A-test-password-1234";
  await request(app)
    .post("/api/auth/signup")
    .send({ name: "Test Person", email, password: "short", phone: "09123456789" })
    .expect(400);
  const created = await request(app)
    .post("/api/auth/signup")
    .send({ name: "Test Person", email, password, phone: "09123456789" })
    .expect(201);
  assert.equal(created.body.user.email, email);
  assert.equal(created.body.passwordHash, undefined);
  const stored = await User.findOne({ email }).select("+passwordHash");
  assert.notEqual(stored.passwordHash, password);
  assert.match(stored.passwordHash, /^[a-f0-9]{32}:[a-f0-9]{128}$/);
  await request(app)
    .post("/api/auth/signup")
    .send({ name: "Duplicate", email: email.toUpperCase(), password, phone: "09123456789" })
    .expect(409);
  await request(app)
    .post("/api/auth/login")
    .send({ email, password: "wrong-password" })
    .expect(401);
  await request(app)
    .post("/api/auth/login")
    .send({ email: { $ne: null }, password })
    .expect(401);
  const login = await request(app)
    .post("/api/auth/login")
    .send({ email: ` ${email.toUpperCase()} `, password })
    .expect(200);
  assert.equal(login.body.user.id, created.body.user.id);
  const edited = await request(app)
    .patch("/api/auth/me")
    .set(auth(login.body.token))
    .send({ name: "Updated Name", defaultPaper: "Legal", reducedMotion: true })
    .expect(200);
  assert.equal(edited.body.reducedMotion, true);
  assert.equal(edited.body.name, "Updated Name");
  await request(app)
    .patch("/api/auth/me")
    .set(auth(login.body.token))
    .send({ email: "someone@example.test" })
    .expect(400);
  await request(app).get("/api/auth/me").set(auth(customer)).expect(401);
  const restored = await request(app)
    .get("/api/auth/me")
    .set(auth(created.body.token))
    .expect(200);
  assert.equal(restored.body.defaultPaper, "Legal");
  assert.equal(restored.body.passwordHash, undefined);
});

test("account mobile numbers must be valid Philippine numbers and are stored in local format", async () => {
  const phoneApp = createApp({
    secret: "phone-test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const account = {
    name: "Phone Test",
    email: `phone-${randomUUID()}@example.test`,
    password: "Phone-test-password-123",
  };
  for (const phone of [
    undefined,
    "",
    "09123",
    "091234567890",
    "0912345678x",
    "12345678901",
    "09000000000",
    "08123456789",
    "+1 415 555 2671",
    9123456789,
  ]) {
    const rejected = await request(phoneApp)
      .post("/api/auth/signup")
      .send({ ...account, phone })
      .expect(400);
    assert.match(rejected.body.message, /Philippine mobile number/);
  }
  assert.equal(await User.countDocuments({ email: account.email }), 0);
  const created = await request(phoneApp)
    .post("/api/auth/signup")
    .send({ ...account, phone: "+63 912 345 6789" })
    .expect(201);
  assert.equal(created.body.user.phone, "09123456789");
  for (const phone of ["", "123", "091234567890", "abcdefghijk"]) {
    await request(phoneApp)
      .patch("/api/auth/me")
      .set(auth(created.body.token))
      .send({ phone })
      .expect(400);
  }
  const unchanged = await request(phoneApp)
    .get("/api/auth/me")
    .set(auth(created.body.token))
    .expect(200);
  assert.equal(unchanged.body.phone, "09123456789");
  const updated = await request(phoneApp)
    .patch("/api/auth/me")
    .set(auth(created.body.token))
    .send({ phone: "0998-765-4321" })
    .expect(200);
  assert.equal(updated.body.phone, "09987654321");
  await request(phoneApp)
    .post("/api/auth/login")
    .send({ email: account.email, password: account.password })
    .expect(200);
});

test("signup and shop registration reject mail domains that cannot receive email", async () => {
  const checked = [];
  const validationApp = createCurrentApp({
    secret: "contact-test-secret-with-at-least-32-characters",
    uploadDir: folder,
    checkEmailDomain: async (email) => {
      checked.push(email);
      if (email.endsWith("@unavailable.test")) throw new Error("DNS timeout");
      return email.endsWith("@receives-mail.test");
    },
  });
  const account = {
    name: "Contact Test",
    password: "Contact-test-password-123",
    phone: "09123456789",
    accountType: "owner",
  };
  const signup = (email) =>
    request(validationApp).post("/api/auth/signup").send({ ...account, email });
  await signup("owner@").expect(400);
  await signup("owner@example-.com").expect(400);
  await signup(`owner@${"a".repeat(64)}.com`).expect(400);
  assert.deepEqual(checked, []);
  await signup("owner@no-mail.test").expect(400);
  await signup("owner@unavailable.test").expect(503);
  assert.equal(await User.countDocuments({ email: "owner@no-mail.test" }), 0);
  const created = await signup(" OWNER@RECEIVES-MAIL.TEST ").expect(201);
  assert.equal(created.body.user.email, "owner@receives-mail.test");
  const draft = {
    name: "Contact Test Prints",
    representative: account.name,
    address: "Naga City",
    contact: "+63 917 123 4567",
    hours: "8 AM–5 PM",
    monoRate: 2,
    colorRate: 8,
    gcashRecipient: { name: "Contact Test Prints", mobile: account.phone },
  };
  const save = (email, changes = {}) =>
    request(validationApp)
      .put("/api/workspace")
      .set(auth(created.body.token))
      .send({ ...draft, email, ...changes });
  await save("shop@no-mail.test").expect(400);
  await save("shop@receives-mail.test", { contact: "12345678901" }).expect(400);
  await save("shop@receives-mail.test", {
    gcashRecipient: { ...draft.gcashRecipient, mobile: "09000000000" },
  }).expect(400);
  assert.equal(await Shop.countDocuments({ owner: created.body.user.id }), 0);
  const saved = await save(" SHOP@RECEIVES-MAIL.TEST ").expect(200);
  assert.equal(saved.body.contact, "09171234567");
  assert.equal(saved.body.email, "shop@receives-mail.test");
  assert.deepEqual(checked, [
    "owner@no-mail.test",
    "owner@unavailable.test",
    "owner@receives-mail.test",
    "shop@no-mail.test",
    "shop@receives-mail.test",
  ]);
});

test("account orders survive new logins, stay private, and revoked tokens cannot renew as guests", async () => {
  const email = `owner-${randomUUID()}@example.test`;
  const password = "Another-test-password-123";
  const first = (
    await request(app)
      .post("/api/auth/signup")
      .send({ name: "Account Owner", email, password, phone: "09123456789" })
      .expect(201)
  ).body;
  const second = (
    await request(app)
      .post("/api/auth/login")
      .send({ email, password })
      .expect(200)
  ).body;
  const outsider = (
    await request(app)
      .post("/api/auth/signup")
      .send({
        name: "Other Account",
        email: `other-${randomUUID()}@example.test`,
        password,
        phone: "09123456789",
      })
      .expect(201)
  ).body;
  const uploaded = await request(app)
    .post("/api/uploads")
    .set(auth(first.token))
    .attach("files", pdf, "account-document.pdf")
    .expect(201);
  const fileId = uploaded.body[0]._id;
  const booked = await request(app)
    .post("/api/orders")
    .set(auth(first.token))
    .send({ ...payload(), fileIds: [fileId], requestKey: randomUUID() })
    .expect(201);
  const list = await request(app)
    .get("/api/orders")
    .set(auth(second.token))
    .expect(200);
  assert.equal(list.body[0]._id, booked.body._id);
  await request(app)
    .get(`/api/orders/${booked.body._id}/files/${fileId}`)
    .set(auth(outsider.token))
    .expect(404);
  const outsiderList = await request(app)
    .get("/api/orders")
    .set(auth(outsider.token))
    .expect(200);
  assert.equal(outsiderList.body.length, 0);
  await request(app)
    .post("/api/auth/logout")
    .set(auth(first.token))
    .expect(200);
  await request(app).get("/api/orders").set(auth(first.token)).expect(401);
  await request(app).post("/api/session").set(auth(first.token)).expect(401);
  await request(app).get("/api/orders").set(auth(second.token)).expect(200);
  const jwt = (await import("jsonwebtoken")).default;
  const claims = jwt.verify(
    second.token,
    "test-secret-with-at-least-32-characters",
  );
  const expired = jwt.sign(
    { id: claims.id, role: "customer", account: true, sid: claims.sid },
    "test-secret-with-at-least-32-characters",
    { expiresIn: -1 },
  );
  await request(app).get("/api/orders").set(auth(expired)).expect(401);
  await request(app).post("/api/session").set(auth(expired)).expect(401);
});

test("owner registrations stay private and cannot self-approve", async () => {
  const app = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const signup = await request(app).post("/api/auth/signup").send({
    name: "Shop Owner",
    email: "owner-workspace@example.test",
    password: "A-safe-preview-password",
    accountType: "owner",
    phone: "09123456789",
  });
  assert.equal(signup.status, 201);
  const token = signup.body.token;
  assert.equal(signup.body.user.accountType, "owner");
  assert.equal(
    (await request(app).get("/api/workspace").set(auth(customer))).status,
    403,
  );
  assert.equal(
    (
      await request(app)
        .patch("/api/auth/me")
        .set(auth(token))
        .send({ accountType: "owner" })
    ).status,
    400,
  );
  const draft = await request(app)
    .put("/api/workspace")
    .set(auth(token))
    .send({
      name: "Private Test Prints",
      representative: "Shop Owner",
      address: "Sample Street, Naga City",
      coordinates: { latitude: 13.62, longitude: 123.18 },
      contact: "09123456789",
      email: "shop@example.test",
      hours: "8 AM–6 PM",
      monoRate: 2,
      colorRate: 8,
    });
  assert.equal(draft.status, 200);
  assert.equal(draft.body.registrationStatus, "draft");
  const shops = (await request(app).get("/api/shops").set(auth(customer))).body;
  assert.equal(
    shops.some((s) => s._id === draft.body._id),
    false,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/workspace/submit")
        .set(auth(token))
        .send({ confirm: true })
    ).status,
    400,
  );
  await request(app)
    .post("/api/workspace/owner-id/front")
    .set(auth(token))
    .attach("files", pdf, "wrong.jpg")
    .expect(400);
  const front = await uploadIdSide(app, token, "front");
  assert.equal(front.status, 201);
  const pendingId = await request(app)
    .post("/api/workspace/submit")
    .set(auth(token))
    .send({ confirm: true })
    .expect(400);
  assert.match(pendingId.body.message, /front and back/);
  assert.equal((await uploadIdSide(app, token, "back", "#225cbb")).status, 400);
  const back = await uploadIdSide(app, token, "back");
  assert.equal(back.status, 201);
  const docs = back.body;
  assert.deepEqual(docs.ownerIdPhotos.map((photo) => photo.side).sort(), [
    "back",
    "front",
  ]);
  assert.equal(
    docs.ownerIdPhotos.some((photo) => photo.path || photo.digest),
    false,
  );
  assert.equal(docs.documents.length, 0);
  const frontUrl = `/api/workspace/owner-id/front/${front.body.ownerIdPhotos[0]._id}`;
  await request(app).get(frontUrl).expect(401);
  await request(app).get(frontUrl).set(auth(customer)).expect(403);
  await request(app)
    .get(frontUrl)
    .set(auth(token))
    .expect(200)
    .expect("Content-Type", /image\/jpeg/)
    .expect("Cache-Control", "private, no-store");
  const submitted = await request(app)
    .post("/api/workspace/submit")
    .set(auth(token))
    .send({ confirm: true });
  assert.equal(submitted.status, 200);
  assert.equal(submitted.body.registrationStatus, "submitted");
  const another = (
    await request(app).post("/api/auth/signup").send({
      name: "Another Owner",
      email: "another-owner@example.test",
      phone: "09123456789",
      password: "A-safe-preview-password",
      accountType: "owner",
    })
  ).body;
  assert.equal(
    (await request(app).get("/api/workspace").set(auth(another.token))).body,
    null,
  );
  const pending = await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send({
      shopId: draft.body._id,
      fileIds: [file._id],
      settings: {
        paper: "A4",
        color: "Black & white",
        sides: "Single-sided",
        copies: 1,
      },
      requestKey: randomUUID(),
    });
  assert.equal(pending.status, 409);
  assert.equal(
    (
      await request(app)
        .patch("/api/workspace/orders/" + order._id + "/status")
        .set(auth(token))
        .send({ status: "Printing" })
    ).status,
    403,
  );
});

test("approved owners can act only on their shop orders and collect after payment", async () => {
  const login = (
    await request(app).post("/api/auth/login").send({
      email: "owner-workspace@example.test",
      password: "A-safe-preview-password",
    })
  ).body;
  const owned = await Shop.findOne({ owner: login.user.id });
  owned.registrationStatus = "approved";
  owned.open = true;
  await owned.save();
  const another = (
    await request(app).post("/api/auth/login").send({
      email: "another-owner@example.test",
      password: "A-safe-preview-password",
    })
  ).body;
  const settings = {
    paper: "A4",
    color: "Black & white",
    sides: "Single-sided",
    copies: 1,
    pageRange: "1",
    finishing: "No binding",
  };
  const created = await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send({
      shopId: owned.id,
      fileIds: [file._id],
      settings,
      requestKey: randomUUID(),
      paymentMethod: "pickup",
    });
  assert.equal(created.status, 201);
  assert.equal(created.body.amount, 2);
  assert.equal(created.body.pages, 1);
  assert.equal(created.body.shop.documents, undefined);
  assert.equal(
    (await request(app).get("/api/workspace/orders").set(auth(login.token)))
      .body.length,
    1,
  );
  const base = "/api/workspace/orders/" + created.body._id;
  assert.equal(
    (
      await request(app)
        .get(base + "/files/" + file._id)
        .set(auth(login.token))
    ).status,
    200,
  );
  assert.equal(
    (
      await request(app)
        .get(base + "/files/" + file._id)
        .set(auth(another.token))
    ).status,
    404,
  );
  assert.equal(
    (
      await request(app)
        .patch("/api/workspace/orders/" + order._id + "/status")
        .set(auth(login.token))
        .send({ status: "Printing" })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(app)
        .post(base + "/payment")
        .set(auth(login.token))
    ).status,
    409,
  );
  assert.equal(
    (
      await request(app)
        .patch(base + "/status")
        .set(auth(login.token))
        .send({ status: "Ready for pickup" })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(app)
        .patch(base + "/status")
        .set(auth(login.token))
        .send({ status: "Printing" })
    ).status,
    200,
  );
  const ready = await request(app)
    .patch(base + "/status")
    .set(auth(login.token))
    .send({ status: "Ready for pickup" });
  assert.equal(ready.status, 200);
  assert.ok(ready.body.readyAt);
  assert.equal(
    (
      await request(app)
        .patch(base + "/status")
        .set(auth(login.token))
        .send({ status: "Collected" })
    ).status,
    409,
  );
  const paid = await request(app)
    .post(base + "/payment")
    .set(auth(login.token));
  assert.equal(paid.status, 200);
  assert.equal(paid.body.paymentStatus, "paid");
  assert.equal(
    (
      await request(app)
        .patch(base + "/status")
        .set(auth(login.token))
        .send({ status: "Collected" })
    ).status,
    200,
  );
  await request(app).post("/api/auth/logout").set(auth(login.token));
  assert.equal(
    (await request(app).get("/api/workspace/orders").set(auth(login.token)))
      .status,
    401,
  );
});

test("page ranges are validated and GCash cannot create a pretend paid order", async () => {
  const book = {
    shopId: shop._id,
    fileIds: [file._id],
    settings: {
      paper: "A4",
      color: "Black & white",
      sides: "Single-sided",
      copies: 1,
      pageRange: "1-2, 2",
    },
    requestKey: randomUUID(),
  };
  const quote = await request(app)
    .post("/api/quote")
    .set(auth(customer))
    .send(book);
  assert.equal(quote.status, 200);
  assert.equal(quote.body.pages, 2);
  for (const pageRange of ["0", "3", "2-1", "1,,2", "x"]) {
    assert.equal(
      (
        await request(app)
          .post("/api/quote")
          .set(auth(customer))
          .send({ ...book, settings: { ...book.settings, pageRange } })
      ).status,
      400,
    );
  }
  assert.equal(
    (
      await request(app)
        .post("/api/orders")
        .set(auth(customer))
        .send({ ...book, paymentMethod: "gcash" })
    ).status,
    409,
  );
  assert.equal(
    (
      await request(app)
        .post("/api/orders")
        .set(auth(customer))
        .send({ ...book, requestKey: { $ne: "" } })
    ).status,
    400,
  );
});
test("local demo seeds a usable owner without resetting the account on restart", async () => {
  await seedDemoOwner();
  const first = await User.findOne({ email: demoOwner.email }).select(
    "+passwordHash",
  );
  const demoShop = await Shop.findById("70617072696e740000000001");
  assert.equal(first.accountType, "owner");
  assert.equal(String(demoShop.owner), first.id);
  assert.equal(demoShop.registrationStatus, "approved");
  await seedDemoOwner();
  assert.equal(
    (await User.findById(first.id).select("+passwordHash")).passwordHash,
    first.passwordHash,
  );
  const login = await request(app).post("/api/auth/login").send(demoOwner);
  assert.equal(login.status, 200);
  const workspace = await request(app)
    .get("/api/workspace")
    .set(auth(login.body.token));
  assert.equal(workspace.status, 200);
  assert.equal(workspace.body._id, demoShop.id);
});

test("admin promotion is explicit, revokes sessions and cannot elevate owners or public signups", async () => {
  await request(app)
    .post("/api/auth/signup")
    .send({
      name: "Intruder",
      email: "intruder@example.test",
      phone: "09123456789",
      password: "Strong-password-123",
      accountType: "admin",
    })
    .expect(400);
  const signup = await request(app)
    .post("/api/auth/signup")
    .send({
      name: "Reviewer",
      email: "reviewer@example.test",
      phone: "09123456789",
      password: "Strong-password-123",
    })
    .expect(201);
  await request(app)
    .get("/api/admin/shops")
    .set(auth(signup.body.token))
    .expect(403);
  await request(app)
    .patch("/api/auth/me")
    .set(auth(signup.body.token))
    .send({ accountType: "admin" })
    .expect(400);
  await assert.rejects(
    promoteAdmin("owner-workspace@example.test"),
    /Owner accounts/,
  );
  await assert.rejects(
    promoteAdmin("absent@example.test"),
    /Create a customer/,
  );
  await promoteAdmin("reviewer@example.test");
  await request(app)
    .get("/api/auth/me")
    .set(auth(signup.body.token))
    .expect(401);
});

test("partner rejection, private owner ID photo replacement, resubmission and approval form a complete flow", async () => {
  const galleryApp = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const admin = (
    await request(app)
      .post("/api/auth/login")
      .send({ email: "reviewer@example.test", password: "Strong-password-123" })
      .expect(200)
  ).body.token;
  const ownerSignup = await request(app)
    .post("/api/auth/signup")
    .send({
      name: "Pilot Owner",
      email: "pilot-owner@example.test",
      phone: "09123456789",
      password: "Strong-password-123",
      accountType: "owner",
    })
    .expect(201);
  const owner = ownerSignup.body.token;
  const details = {
    name: "Pilot Prints",
    representative: "Pilot Owner",
    address: "Pilot Street, Naga City",
    coordinates: { latitude: 13.62, longitude: 123.18 },
    contact: "09123456789",
    email: "pilot-shop@example.test",
    hours: "8 AM–5 PM",
    monoRate: 2,
    colorRate: 8,
  };
  const draft = (
    await request(app)
      .put("/api/workspace")
      .set(auth(owner))
      .send(details)
      .expect(200)
  ).body;
  const uploaded = await uploadOwnerId(app, owner);
  const url = `/api/admin/shops/${draft._id}`;
  const gallery = await request(galleryApp).post("/api/workspace/photos").set(auth(owner))
    .attach("files", await photoFixture("#325144"), "draft.png").expect(201);
  const photoId = gallery.body.photos[0]._id;
  const publicPhoto = `/api/shops/${draft._id}/photos/${photoId}`;
  await request(galleryApp).get(publicPhoto).expect(404);
  await request(galleryApp).get(`/api/workspace/photos/${photoId}`).set(auth(owner))
    .expect(200).expect("Cache-Control", "private, no-store");
  await request(galleryApp).get(`/api/workspace/photos/${photoId}`).set(auth(customer)).expect(403);
  const docUrl = `${url}/owner-id/front/${uploaded.ownerIdPhotos.find((photo) => photo.side === "front")._id}`;
  await request(app).get(url).expect(401);
  await request(app).get(docUrl).set(auth(owner)).expect(403);
  await request(app).get(docUrl).set(auth(customer)).expect(403);
  await request(app)
    .get(docUrl)
    .set(auth(admin))
    .expect(200)
    .expect("Content-Type", /image\/jpeg/);
  await request(app)
    .get(`${url}/owner-id/front/000000000000000000000000`)
    .set(auth(admin))
    .expect(404);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({ ...details, open: true })
    .expect(403);
  let submitted = (
    await request(app)
      .post("/api/workspace/submit")
      .set(auth(owner))
      .send({ confirm: true })
      .expect(200)
  ).body;
  assert.equal(submitted.submissionVersion, 1);
  await request(galleryApp).post("/api/workspace/photos").set(auth(owner))
    .attach("files", await photoFixture("#325144"), "review.png").expect(409);
  const listed = (
    await request(app).get("/api/admin/shops").set(auth(admin)).expect(200)
  ).body;
  assert.ok(listed.some((shop) => shop._id === draft._id));
  assert.ok(!JSON.stringify(listed).includes('"path":'));
  await request(app)
    .post(`${url}/decision`)
    .set(auth(owner))
    .send({ decision: "approved", submissionVersion: 1 })
    .expect(403);
  await request(app)
    .post(`${url}/decision`)
    .set(auth(admin))
    .send({ decision: "rejected", submissionVersion: 1 })
    .expect(400);
  const rejected = (
    await request(app)
      .post(`${url}/decision`)
      .set(auth(admin))
      .send({
        decision: "rejected",
        reason: "Replace the blurred ID front",
        submissionVersion: 1,
      })
      .expect(200)
  ).body;
  assert.equal(
    rejected.reviews[0].reviewer,
    (await User.findOne({ email: "reviewer@example.test" })).id,
  );
  assert.ok(rejected.reviews[0].at);
  await request(app)
    .post(`${url}/decision`)
    .set(auth(admin))
    .send({ decision: "approved", submissionVersion: 1 })
    .expect(409);
  assert.equal(
    (await request(app).get("/api/shops").set(auth(customer))).body.some(
      (shop) => shop._id === draft._id,
    ),
    false,
  );
  await request(app)
    .put("/api/workspace")
    .set(auth(owner))
    .send({ ...details, contact: "09999999999" })
    .expect(200);
  assert.equal(
    (await request(app).get("/api/workspace").set(auth(owner))).body
      .rejectionReason,
    "Replace the blurred ID front",
  );
  assert.equal(
    (await uploadIdSide(app, owner, "front", "#ffdd22")).status,
    201,
  );
  await request(app).get(docUrl).set(auth(admin)).expect(404);
  submitted = (
    await request(app)
      .post("/api/workspace/submit")
      .set(auth(owner))
      .send({ confirm: true })
      .expect(200)
  ).body;
  assert.equal(submitted.submissionVersion, 2);
  assert.equal(submitted.rejectionReason, "");
  await request(app)
    .post(`${url}/decision`)
    .set(auth(admin))
    .send({ decision: "approved", submissionVersion: 1 })
    .expect(409);
  const decisions = await Promise.all(
    ["approved", "rejected"].map((decision) =>
      request(app)
        .post(`${url}/decision`)
        .set(auth(admin))
        .send({ decision, reason: "Review complete", submissionVersion: 2 }),
    ),
  );
  assert.deepEqual(decisions.map((result) => result.status).sort(), [200, 409]);
  // Both races are valid; ensure this fixture ends approved for the next test.
  if (decisions[0].status !== 200) {
    await request(app)
      .post("/api/workspace/submit")
      .set(auth(owner))
      .send({ confirm: true })
      .expect(200);
    await request(app)
      .post(`${url}/decision`)
      .set(auth(admin))
      .send({ decision: "approved", submissionVersion: 3 })
      .expect(200);
  }
  const approved = (await request(app).get(url).set(auth(admin))).body;
  assert.equal(approved.open, false);
  await request(galleryApp).get(publicPhoto).expect(200);
  await request(galleryApp).delete(`/api/workspace/photos/${photoId}`).set(auth(owner)).expect(200);
  await request(app)
    .put("/api/workspace")
    .set(auth(owner))
    .send(details)
    .expect(409);
  assert.equal((await uploadIdSide(app, owner, "back", "#ffdd22")).status, 409);
  // Authorization follows the database rather than the role returned at login.
  await User.updateOne(
    { email: "reviewer@example.test" },
    { accountType: "customer" },
  );
  await request(app).get(url).set(auth(admin)).expect(403);
  await User.updateOne(
    { email: "reviewer@example.test" },
    { accountType: "admin" },
  );
});

test("operating controls preserve identity, historical totals, file order and require renewed price confirmation", async () => {
  const admin = (await request(app).post("/api/auth/login").send({
    email: "reviewer@example.test", password: "Strong-password-123",
  }).expect(200)).body.token;
  const approveDetails = (shop) => request(app).post(`/api/admin/shops/${shop._id}/details-decision`)
    .set(auth(admin)).send({ requestId: shop.detailsRequest.requestId, decision: "approved" }).expect(200);
  const owner = (
    await request(app).post("/api/auth/login").send({
      email: "pilot-owner@example.test",
      password: "Strong-password-123",
    })
  ).body.token;
  const pilot = await Shop.findOne({ name: "Pilot Prints" });
  const uploads = (
    await request(app)
      .post("/api/uploads")
      .set(auth(customer))
      .attach("files", pdf, "first.pdf")
      .attach("files", pdf, "second.pdf")
      .expect(201)
  ).body;
  const booking = {
    ...payload(),
    shopId: pilot.id,
    fileIds: [uploads[1]._id, uploads[0]._id],
    settings: {
      paper: "A4",
      color: "Black & white",
      sides: "Single-sided",
      copies: 1,
      pageRange: "2-3",
    },
    expectedAmount: 4,
    requestKey: randomUUID(),
  };
  await request(app)
    .post("/api/quote")
    .set(auth(customer))
    .send(booking)
    .expect(409);
  const operations = {
    hours: "9 AM–6 PM",
    contact: "09111111111",
    monoRate: 2,
    colorRate: 8,
    open: true,
  };
  for (const coordinates of [
    { latitude: 91, longitude: 123 },
    { latitude: 13 },
    { latitude: 13, longitude: -181 },
  ])
    await request(app)
      .patch("/api/workspace/operations")
      .set(auth(owner))
      .send({ ...operations, coordinates })
      .expect(400);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(customer))
    .send(operations)
    .expect(403);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({ ...operations, name: "Changed identity" })
    .expect(400);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({ ...operations, monoRate: -1 })
    .expect(400);
  const initialSettings = (await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send(operations)
    .expect(200)).body;
  if (initialSettings.detailsRequest?.status === "pending") await approveDetails(initialSettings);
  const publicPilot = (
    await request(app).get("/api/shops").set(auth(customer))
  ).body.find((s) => s._id === pilot.id);
  assert.deepEqual(publicPilot.coordinates, {
    latitude: 13.62,
    longitude: 123.18,
  });
  const created = (
    await request(app)
      .post("/api/orders")
      .set(auth(customer))
      .send(booking)
      .expect(201)
  ).body;
  assert.deepEqual(
    created.files.map((file) => file.upload),
    booking.fileIds,
  );
  assert.equal(created.pages, 2);
  assert.equal(created.amount, 4);
  const revised = (await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({ ...operations, monoRate: 3 })
    .expect(200)).body;
  assert.equal(revised.monoRate, 2);
  await approveDetails(revised);
  await request(app)
    .post("/api/quote")
    .set(auth(customer))
    .send({
      ...booking,
      fileIds: booking.fileIds.map((id) => id.toUpperCase()),
    })
    .expect(200);
  const nextBooking = { ...booking, requestKey: randomUUID() };
  const changed = (
    await request(app)
      .post("/api/orders")
      .set(auth(customer))
      .send(nextBooking)
      .expect(409)
  ).body;
  assert.equal(changed.code, "PRICE_CHANGED");
  assert.equal(changed.amount, 6);
  assert.equal(
    await Order.countDocuments({ requestKey: nextBooking.requestKey }),
    0,
  );
  await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send({ ...nextBooking, expectedAmount: 6 })
    .expect(201);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(owner))
    .send({ ...operations, monoRate: 3, open: false })
    .expect(200);
  await request(app)
    .post("/api/orders")
    .set(auth(customer))
    .send({ ...booking, requestKey: randomUUID() })
    .expect(409);
  await request(app)
    .post("/api/quote")
    .set(auth(customer))
    .send(booking)
    .expect(409);
  for (const status of ["Printing", "Ready for pickup"])
    await request(app)
      .patch(`/api/workspace/orders/${created._id}/status`)
      .set(auth(owner))
      .send({ status })
      .expect(200);
  await request(app)
    .patch(`/api/workspace/orders/${created._id}/status`)
    .set(auth(owner))
    .send({ status: "Collected" })
    .expect(409);
  await request(app)
    .post(`/api/workspace/orders/${created._id}/payment`)
    .set(auth(owner))
    .expect(200);
  await request(app)
    .patch(`/api/workspace/orders/${created._id}/status`)
    .set(auth(owner))
    .send({ status: "Collected" })
    .expect(200);
  const historical = await Order.findById(created._id);
  assert.equal(historical.amount, 4);
  assert.equal(historical.status, "Collected");
  assert.equal((await Shop.findById(pilot.id)).name, "Pilot Prints");
});

test("public save counts count each account once and change when a shop is unsaved", async () => {
  const app = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const account = (
    await request(app)
      .post("/api/auth/signup")
      .send({
        name: "Shop saver",
        email: `saver-${randomUUID()}@example.test`,
        phone: "09123456789",
        password: "ShopSaver123!",
        accountType: "customer",
      })
      .expect(201)
  ).body;
  const count = async () =>
    (await request(app).get("/api/shops").set(auth(customer))).body.find(
      (s) => s._id === shop._id,
    );
  const before = (await count()).savedCount;
  assert.equal(typeof before, "number");
  await request(app)
    .patch("/api/auth/me")
    .set(auth(account.token))
    .send({ savedShops: [shop._id, shop._id] })
    .expect(200);
  const saved = await count();
  assert.equal(saved.savedCount, before + 1);
  for (const field of [
    "owner",
    "documents",
    "email",
    "reviews",
    "passwordHash",
  ])
    assert.equal(saved[field], undefined);
  await request(app)
    .patch("/api/auth/me")
    .set(auth(account.token))
    .send({ savedShops: [] })
    .expect(200);
  assert.equal((await count()).savedCount, before);
});

test("operating settings use atomic versions to reject stale and racing saves", async () => {
  const account = (
    await request(app)
      .post("/api/auth/signup")
      .send({
        name: "Concurrent Owner",
        email: "concurrent-owner@example.test",
        phone: "09123456789",
        password: "Strong-password-123",
        accountType: "owner",
      })
      .expect(201)
  ).body;
  const partner = await Shop.create({
    name: "Concurrent Prints",
    address: "Sample Street, Naga City",
    owner: account.user.id,
    registrationStatus: "approved",
    hours: "8 AM–6 PM",
    contact: "09123456789",
    monoRate: 2,
    colorRate: 8,
    open: true,
  });
  const initial = (
    await request(app)
      .get("/api/workspace")
      .set(auth(account.token))
      .expect(200)
  ).body;
  const settings = {
    hours: initial.hours,
    contact: initial.contact,
    monoRate: 3,
    colorRate: 8,
    open: true,
    expectedVersion: initial.__v,
  };
  const results = await Promise.all(
    [3, 4].map((monoRate) =>
      request(app)
        .patch("/api/workspace/operations")
        .set(auth(account.token))
        .send({ ...settings, monoRate }),
    ),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const winner = results.find((r) => r.status === 200).body;
  const stored = await Shop.findById(partner.id);
  assert.equal(stored.monoRate, 2);
  assert.ok([3, 4].includes(winner.detailsRequest.changes.monoRate));
  assert.equal(stored.__v, initial.__v + 1);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(account.token))
    .send(settings)
    .expect(409);
  assert.equal((await Shop.findById(partner.id)).monoRate, winner.monoRate);
  await request(app)
    .patch("/api/workspace/operations")
    .set(auth(account.token))
    .send({ ...settings, monoRate: 2, expectedVersion: winner.__v, open: false })
    .expect(200);
  assert.equal((await Shop.findById(partner.id)).open, false);
});

test("registration submission refuses details changed after review", async () => {
  const reviewApp = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const account = (
    await request(reviewApp)
      .post("/api/auth/signup")
      .send({
        name: "Review Owner",
        email: "review-owner@example.test",
        phone: "09123456789",
        password: "Strong-password-123",
        accountType: "owner",
      })
      .expect(201)
  ).body;
  const details = {
    name: "Review Prints",
    representative: "Review Owner",
    address: "Sample Street, Naga City",
    coordinates: { latitude: 13.62, longitude: 123.18 },
    contact: "09123456789",
    email: "review@example.test",
    hours: "8 AM–6 PM",
    monoRate: 2,
    colorRate: 8,
  };
  await request(reviewApp)
    .put("/api/workspace")
    .set(auth(account.token))
    .send(details)
    .expect(200);
  const reviewed = await uploadOwnerId(reviewApp, account.token);
  const changed = (
    await request(reviewApp)
      .put("/api/workspace")
      .set(auth(account.token))
      .send({ ...details, name: "Updated Review Prints" })
      .expect(200)
  ).body;
  await request(reviewApp)
    .post("/api/workspace/submit")
    .set(auth(account.token))
    .send({ confirm: true, expectedVersion: reviewed.__v })
    .expect(409);
  assert.equal((await Shop.findById(changed._id)).registrationStatus, "draft");
  const submitted = (
    await request(reviewApp)
      .post("/api/workspace/submit")
      .set(auth(account.token))
      .send({ confirm: true, expectedVersion: changed.__v })
      .expect(200)
  ).body;
  assert.equal(submitted.name, "Updated Review Prints");
  assert.equal(submitted.registrationStatus, "submitted");
});

test("legacy access defaults off, rejects existing PIN tokens, and enforces payment and approval when enabled", async () => {
  const disabled = createApp({
    secret: "test-secret-with-at-least-32-characters",
    shopPin: "2468",
    uploadDir: folder,
  });
  await request(disabled)
    .post("/api/shop-session")
    .send({ pin: "2468", shopId: shop._id })
    .expect(403);
  await request(disabled).get("/api/orders").set(auth(shopToken)).expect(401);
  const created = (
    await request(app)
      .post("/api/orders")
      .set(auth(customer))
      .send({ ...payload(), requestKey: randomUUID() })
      .expect(201)
  ).body;
  const pilot = await Shop.findOne({ name: "Pilot Prints" });
  const legacyPilot = (
    await request(app)
      .post("/api/shop-session")
      .send({ pin: "2468", shopId: pilot.id })
      .expect(200)
  ).body;
  assert.equal(legacyPilot.shop.documents, undefined);
  assert.equal(legacyPilot.shop.reviews, undefined);
  const route = `/api/orders/${created._id}`;
  await request(app).post(`${route}/payment`).set(auth(shopToken)).expect(409);
  for (const status of ["Printing", "Ready for pickup"])
    await request(app)
      .patch(`${route}/status`)
      .set(auth(shopToken))
      .send({ status })
      .expect(200);
  await request(app)
    .patch(`${route}/status`)
    .set(auth(shopToken))
    .send({ status: "Collected" })
    .expect(409);
  await request(app)
    .post(`${route}/payment`)
    .set(auth(otherShopToken))
    .expect(409);
  await request(app).post(`${route}/payment`).set(auth(shopToken)).expect(200);
  await request(app)
    .patch(`${route}/status`)
    .set(auth(shopToken))
    .send({ status: "Collected" })
    .expect(200);
  await Shop.updateOne({ _id: shop._id }, { registrationStatus: "rejected" });
  await request(app)
    .post("/api/shop-session")
    .send({ pin: "2468", shopId: shop._id })
    .expect(403);
  await request(app).post(`${route}/payment`).set(auth(shopToken)).expect(403);
  await Shop.updateOne({ _id: shop._id }, { registrationStatus: "approved" });
});

test("commission statements reconcile booked rates, pickup payments and audited remittances", async () => {
  const app = createApp({
    secret: "test-secret-with-at-least-32-characters",
    uploadDir: folder,
  });
  const signIn = async (email, password) =>
    (
      await request(app)
        .post("/api/auth/login")
        .send({ email, password })
        .expect(200)
    ).body;
  const admin = await signIn("reviewer@example.test", "Strong-password-123");
  const owner = await signIn(
    "another-owner@example.test",
    "A-safe-preview-password",
  );
  const otherOwner = await signIn(
    "owner-workspace@example.test",
    "A-safe-preview-password",
  );
  const partner = await Shop.create({
    name: "Commission Test Prints",
    owner: owner.user.id,
    open: true,
    registrationStatus: "approved",
    monoRate: 10,
    colorRate: 20,
  });
  const finance = `/api/admin/commissions/${partner.id}`;
  const statement = async (suffix = "") =>
    (
      await request(app)
        .get(finance + suffix)
        .set(auth(admin.token))
        .expect(200)
    ).body;
  const setRate = (rateBps, expectedRateBps) =>
    request(app)
      .patch(`${finance}/rate`)
      .set(auth(admin.token))
      .send({ rateBps, expectedRateBps });
  const book = async () =>
    (
      await request(app)
        .post("/api/orders")
        .set(auth(customer))
        .send({ ...payload(), shopId: partner.id, requestKey: randomUUID() })
        .expect(201)
    ).body;

  await request(app).get(finance).set(auth(owner.token)).expect(403);
  await request(app)
    .get("/api/workspace/commissions")
    .set(auth(customer))
    .expect(403);
  await request(app)
    .post(`${finance}/entries`)
    .set(auth(otherOwner.token))
    .expect(403);
  const oldBooking = await book();
  await setRate(500, null).expect(200);
  const booking = await book();
  assert.equal(booking.commissionRateBps, undefined);
  assert.equal(booking.shop.commissionRateBps, undefined);
  const pending = await book();
  await setRate(900, null).expect(409);
  await setRate(900, 500).expect(200);
  const newerBooking = await book();
  assert.equal(
    (await Order.findById(newerBooking._id).select("commissionRateBps"))
      .commissionRateBps,
    900,
  );
  assert.equal((await statement()).summary.commission, 0);

  async function confirm(booking) {
    const route = `/api/workspace/orders/${booking._id}`;
    for (const status of ["Printing", "Ready for pickup"])
      await request(app)
        .patch(`${route}/status`)
        .set(auth(owner.token))
        .send({ status })
        .expect(200);
    const confirmations = await Promise.all(
      [1, 2].map(() =>
        request(app)
          .post(`${route}/payment`)
          .set(auth(owner.token))
          .expect(200),
      ),
    );
    assert.ok(confirmations[0].body.paidAt);
    assert.equal(confirmations[0].body.paidAt, confirmations[1].body.paidAt);
    await request(app)
      .patch(`${route}/status`)
      .set(auth(owner.token))
      .send({ status: "Collected" })
      .expect(200);
    const retry = await request(app)
      .post(`${route}/payment`)
      .set(auth(owner.token))
      .expect(200);
    assert.equal(retry.body.paidAt, confirmations[0].body.paidAt);
  }
  await confirm(booking);
  await confirm(oldBooking);
  await Order.updateOne(
    { _id: pending._id },
    {
      status: "Ready for pickup",
      readyAt: new Date(Date.now() - 4 * 86400000),
    },
  );

  // Midnight in Manila is 16:00 UTC on the previous date.
  const month = (await statement()).month;
  const dueOn = `${month}-28`;
  await request(app)
    .put(`${finance}/due-date`)
    .set(auth(owner.token))
    .send({ month, dueOn })
    .expect(403);
  await request(app)
    .put(`${finance}/due-date`)
    .set(auth(admin.token))
    .send({ month, dueOn: "2026-02-30" })
    .expect(400);
  await request(app)
    .put(`${finance}/due-date`)
    .set(auth(admin.token))
    .send({ month, dueOn })
    .expect(200);
  const startsAt = Date.parse(`${month}-01T00:00:00+08:00`);
  const priorMonth = new Date(startsAt + 8 * 3600000 - 1)
    .toISOString()
    .slice(0, 7);
  await Order.create({
    customer: "historic",
    shop: partner.id,
    requestKey: randomUUID(),
    amount: 50,
    status: "Collected",
    paymentStatus: "paid",
    paidAt: new Date(startsAt - 1),
    commissionRateBps: 500,
    commissionCentavos: 250,
  });
  await Order.create({
    customer: "legacy-without-timestamp",
    shop: partner.id,
    requestKey: randomUUID(),
    amount: 50,
    status: "Collected",
    paymentStatus: "paid",
  });

  const postEntry = (fields) =>
    request(app).post(`${finance}/entries`).set(auth(admin.token)).send(fields);
  const transfer = { kind: "remittance", centavos: 300, reference: "BANK-123" };
  const results = await Promise.all([
    postEntry(transfer),
    postEntry({ ...transfer, reference: "bank-123" }),
  ]);
  assert.deepEqual(
    results.map((response) => response.status).sort(),
    [200, 201],
  );
  await postEntry({ ...transfer, centavos: 400 }).expect(409);
  await postEntry({ kind: "credit", centavos: 100, reference: "ADJ-1" }).expect(
    400,
  );
  await postEntry({
    kind: "credit",
    centavos: 100,
    reference: "ADJ-1",
    note: "Partial refund",
  }).expect(201);

  const current = await statement();
  const expectedCommission = Math.round(booking.amount * 5);
  assert.equal(current.summary.openingBalance, 250);
  assert.equal(
    current.summary.sales,
    (booking.amount + oldBooking.amount) * 100,
  );
  assert.equal(current.summary.commission, expectedCommission);
  assert.equal(current.summary.balance, 250 + expectedCommission - 300 - 100);
  assert.equal(current.summary.remitted, 300);
  assert.equal(current.summary.adjustments, -100);
  assert.equal(
    current.orders.find((row) => row._id === booking._id).commissionRateBps,
    500,
  );
  assert.deepEqual(
    current.stale.map((row) => row._id),
    [pending._id],
  );
  assert.equal(
    current.entries.some((entry) => entry.recordedBy),
    false,
  );

  const historical = await statement(`?month=${priorMonth}`);
  assert.equal(historical.dueOn, null);
  assert.equal(historical.summary.balance, 250);
  assert.equal(historical.entries.length, 0);
  assert.equal(historical.orders.length, 1);
  const list = await request(app)
    .get("/api/admin/commissions")
    .set(auth(admin.token))
    .expect(200);
  assert.deepEqual(
    list.body.shops.find(({ id }) => id === partner.id),
    current.summary,
  );
  const own = await request(app)
    .get("/api/workspace/commissions")
    .set(auth(owner.token))
    .expect(200);
  assert.equal(own.body.dueOn, dueOn);
  assert.equal(own.body.summary.balance, current.summary.balance);
  const other = await request(app)
    .get(`/api/workspace/commissions?shopId=${partner.id}`)
    .set(auth(otherOwner.token))
    .expect(200);
  assert.notEqual(other.body.summary.id, partner.id);
  await request(app)
    .delete(`/api/admin/shops/${partner.id}`)
    .set(auth(admin.token))
    .expect(200);
  await request(app).get(finance).set(auth(admin.token)).expect(404);
  await request(app).get("/api/workspace/commissions").set(auth(owner.token)).expect(404);
});

test("shop gallery uses approved public JPEGs and keeps owner IDs private", async () => {
  const media = createApp({
    secret: "test-secret-with-at-least-32-characters",
    fileStorage: gridFsStorage(),
  });
  const login = async (email, password) =>
    (
      await request(media)
        .post("/api/auth/login")
        .send({ email, password })
        .expect(200)
    ).body.token;
  const owner = await login("pilot-owner@example.test", "Strong-password-123");
  const otherOwner = await login(
    "owner-workspace@example.test",
    "A-safe-preview-password",
  );
  const input = await sharp(await photoFixture("#6a2719"))
    .withMetadata()
    .jpeg()
    .toBuffer();
  const upload = (token) =>
    request(media)
      .post("/api/workspace/photos")
      .set(auth(token))
      .attach("files", input, "storefront.jpg");
  await upload(customer).expect(403);
  const added = (await upload(owner).expect(201)).body;
  const [cover] = added.photos;
  assert.deepEqual(Object.keys(cover), ["_id"]);
  const list = (
    await request(media).get("/api/shops").set(auth(customer)).expect(200)
  ).body;
  const listed = list.find((entry) => entry._id === added._id);
  assert.deepEqual(listed.photos, [cover]);
  assert.equal(listed.ownerIdPhotos, undefined);
  const path = `/api/shops/${added._id}/photos`;
  const response = await request(media)
    .get(`${path}/${cover._id}`)
    .expect(200)
    .expect("Content-Type", /image\/jpeg/);
  assert.equal((await sharp(response.body).metadata()).exif, undefined);
  await request(media).get(`${path}/${added.ownerIdPhotos[0]._id}`).expect(404);
  await request(media)
    .delete(`/api/workspace/photos/${cover._id}`)
    .set(auth(otherOwner))
    .expect(404);
  const second = (await upload(owner).expect(201)).body.photos[1];
  const removed = (
    await request(media)
      .delete(`/api/workspace/photos/${cover._id}`)
      .set(auth(owner))
      .expect(200)
  ).body;
  assert.deepEqual(removed.photos, [second]);
  await request(media).get(`${path}/${cover._id}`).expect(404);
  await request(media).get(`${path}/${second._id}`).expect(200);
  const admin = await login("reviewer@example.test", "Strong-password-123");
  const editor = `/api/admin/shops/${added._id}/photos`;
  await request(media).post(editor).set(auth(owner)).attach("files", input, "storefront.jpg").expect(403);
  const managed = (await request(media).post(editor).set(auth(admin)).attach("files", input, "storefront.jpg").expect(201)).body;
  const adminPhoto = managed.photos[1];
  assert.deepEqual(Object.keys(adminPhoto), ["_id"]);
  await request(media).get(`${editor}/${adminPhoto._id}`).set(auth(owner)).expect(403);
  await request(media).get(`${editor}/${adminPhoto._id}`).set(auth(admin)).expect(200).expect("Cache-Control", "private, no-store");
  await request(media).get(`${path}/${adminPhoto._id}`).expect(200);
  const reordered = (await request(media).patch(`/api/workspace/photos/${adminPhoto._id}/cover`).set(auth(owner)).expect(200)).body;
  assert.deepEqual(reordered.photos, [adminPhoto, second]);
  const adminCover = (await request(media).patch(`${editor}/${second._id}/cover`).set(auth(admin)).expect(200)).body;
  assert.deepEqual(adminCover.photos, [second, adminPhoto]);
  const deleted = (await request(media).delete(`${editor}/${second._id}`).set(auth(admin)).expect(200)).body;
  assert.deepEqual(deleted.photos, [adminPhoto]);
  await request(media).get(`${path}/${second._id}`).expect(404);
  const visibility = `/api/admin/shops/${added._id}/visibility`;
  await request(media).patch(visibility).set(auth(owner)).send({ hidden: true }).expect(403);
  await request(media).patch(visibility).set(auth(admin)).send({ hidden: true }).expect(200);
  const hiddenList = await request(media).get("/api/shops").set(auth(customer)).expect(200);
  assert.ok(hiddenList.body.every((row) => row._id !== added._id));
  await request(media).post("/api/orders").set(auth(customer))
    .send({ ...payload(), shopId: added._id, requestKey: randomUUID() }).expect(404);
  await request(media).get(`${path}/${adminPhoto._id}`).expect(404);
  await request(media).get(`/api/workspace/photos/${adminPhoto._id}`).set(auth(owner)).expect(200);
  const workspace = (await request(media).get("/api/workspace").set(auth(owner)).expect(200)).body;
  assert.equal(workspace.hidden, true);
  assert.equal(workspace.open, added.open);
  await request(media).patch(visibility).set(auth(admin)).send({ hidden: false }).expect(200);
  await request(media).get(`${path}/${adminPhoto._id}`).expect(200);
});

test("a nearly 25 MB PDF can resume across API instances and streams unchanged to its print shop", async () => {
  const hostedSettings = {
    secret: "test-secret-with-at-least-32-characters",
    maxDirectUploadBytes: 3 * 1024 * 1024,
    fileStorage: gridFsStorage(),
  };
  const first = createApp(hostedSettings);
  const second = createApp(hostedSettings);
  const max = 25 * 1024 * 1024;
  const large = await PDFDocument.create();
  const page = large.addPage();
  const payloadRef = large.context.register(
    large.context.stream(Buffer.alloc(max - 2048, 0x31)),
  );
  page.node.set(PDFName.of("PaPrintTestPayload"), payloadRef);
  const original = Buffer.from(await large.save({ useObjectStreams: false }));
  assert.ok(original.length <= max && original.length > max - 4096);
  const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const root = "/api/uploads/chunked";
  await request(first)
    .post(root)
    .set(auth(customer))
    .send({ name: "over.pdf", size: max + 1 })
    .expect(400);
  const { body: session } = await request(first)
    .post(root)
    .set(auth(customer))
    .send({ name: "large-print.pdf", size: original.length })
    .expect(201);
  const complete = `${root}/${session.id}/complete`;
  const part = (instance, index, bytes, token = customer) =>
    request(instance)
      .put(`${root}/${session.id}/parts/${index}`)
      .set(auth(token))
      .type("application/octet-stream")
      .send(bytes);
  const firstPart = original.subarray(0, session.partBytes);
  await part(first, 0, firstPart, other).expect(404);
  await part(first, 0, firstPart.subarray(1)).expect(400);
  await part(first, 0, firstPart).expect(200);
  await part(second, 0, firstPart).expect(200);
  const changed = Buffer.from(firstPart);
  changed[0] ^= 1;
  await part(second, 0, changed).expect(409);
  await request(second).post(complete).set(auth(customer)).expect(409);
  await request(second)
    .get(`/api/uploads/${session.id}/preview`)
    .set(auth(customer))
    .expect(404);
  for (
    let start = session.partBytes;
    start < original.length;
    start += session.partBytes
  )
    await part(
      second,
      start / session.partBytes,
      original.subarray(start, start + session.partBytes),
    ).expect(200);
  const finishes = await Promise.all(
    [first, second].map((instance) =>
      request(instance).post(complete).set(auth(customer)),
    ),
  );
  assert.deepEqual(
    finishes.map((response) => response.status).sort(),
    [200, 201],
  );
  const uploaded = finishes[0].body;
  assert.deepEqual(uploaded, {
    _id: session.id,
    name: "large-print.pdf",
    pages: 1,
    digest: hash(original),
    size: original.length,
  });
  assert.deepEqual(finishes[1].body, uploaded);

  const preview = `/api/uploads/${uploaded._id}/preview`;
  await request(second).get(preview).set(auth(other)).expect(404);
  const customerPreview = await request(second)
    .get(preview)
    .set(auth(customer))
    .expect(200)
    .expect("Transfer-Encoding", "chunked");
  assert.equal(hash(customerPreview.body), hash(original));
  const partner = await Shop.findOne({ name: "Pilot Prints" });
  await Shop.updateOne({ _id: partner.id }, { open: true });
  const owner = (
    await request(second)
      .post("/api/auth/login")
      .send({
        email: "pilot-owner@example.test",
        password: "Strong-password-123",
      })
      .expect(200)
  ).body.token;
  const booked = (
    await request(second)
      .post("/api/orders")
      .set(auth(customer))
      .send({
        ...payload(),
        shopId: partner.id,
        fileIds: [uploaded._id],
        requestKey: randomUUID(),
      })
      .expect(201)
  ).body;
  const shopFile = `/api/workspace/orders/${booked._id}/files/${uploaded._id}`;
  const printed = await request(second)
    .get(shopFile)
    .set(auth(owner))
    .expect(200)
    .expect("Transfer-Encoding", "chunked");
  assert.equal(hash(printed.body), hash(original));
});
