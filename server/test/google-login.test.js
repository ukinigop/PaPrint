import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import mongoose from "mongoose";
import { MongoMemoryServer } from "mongodb-memory-server";
import request from "supertest";
import { createApp } from "../src/app.js";
import { passwordHash } from "../src/accounts.js";
import { User } from "../src/models.js";

const origin = "http://localhost:8081";
const identity = {
  sub: "google-customer",
  email: "paprint-customer@example.edu",
  hd: "example.edu",
  email_verified: true,
};
let mongo, app, nonce;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  app = createApp({
    secret: "google-flow-fixture-not-a-real-credential",
    uploadDir: "unused",
    google: {
      clientId: "fixture-client",
      redirectUri: "http://localhost:4000/api/auth/google/callback",
      webOrigin: origin,
      client: {
        generateAuthUrl(options) {
          nonce = options.nonce;
          assert.equal(options.code_challenge_method, "S256");
          return new URL(
            `https://accounts.google.com/o/oauth2/v2/auth?state=${options.state}`,
          ).href;
        },
        async getToken({ code, codeVerifier }) {
          assert.match(codeVerifier, /^[\w-]{43}$/);
          return { tokens: { id_token: code } };
        },
        async verifyIdToken({ idToken, audience }) {
          assert.equal(audience, "fixture-client");
          return {
            getPayload: () => ({
              ...identity,
              ...(idToken === "staff-collision"
                ? { sub: "different-google-subject", email: "staff@gmail.com" }
                : {}),
              nonce: idToken === "bad-nonce" ? "wrong" : nonce,
            }),
          };
        },
      },
    },
  });
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const header = (token) => ({ Authorization: `Bearer ${token}` });
const start = async (browser, query) => {
  const response = await browser
    .get("/api/auth/google/start")
    .query(query ?? {})
    .expect(302);
  return new URL(response.headers.location).searchParams.get("state");
};
const callback = (browser, state, code = "good-code") =>
  browser.get("/api/auth/google/callback").query({ code, state }).expect(302);
const finish = (browser, body = {}) =>
  browser.post("/api/auth/google/session").set("Origin", origin).send(body);

test("Google sign-in binds the callback to its browser, completes a customer profile and consumes the ticket once", async () => {
  const client = request.agent(app);
  const state = await start(client);
  assert.match(
    (await callback(request(app), state)).headers.location,
    /google=retry$/,
  );
  assert.match(
    (await callback(client, state, "bad-nonce")).headers.location,
    /google=retry$/,
  );
  const goodState = await start(client);
  const response = await callback(client, goodState);
  assert.equal(response.headers.location, `${origin}/login?google=complete`);
  assert.ok(
    response.headers["set-cookie"].some((value) => value.includes("HttpOnly")),
  );
  await client
    .post("/api/auth/google/session")
    .set("Origin", "http://other.example")
    .send({})
    .expect(403);

  const result = await finish(client).expect(200);
  assert.equal(result.body.user.needsProfile, true);
  assert.equal(result.body.user.email, identity.email);
  assert.equal(result.body.user.name, "");
  await finish(client).expect(401);
  const auth = header(result.body.token);
  await request(app).get("/api/orders").set(auth).expect(403);
  await request(app)
    .patch("/api/auth/me")
    .set(auth)
    .send({ name: "Student Name" })
    .expect(400);
  const updated = await request(app)
    .patch("/api/auth/me")
    .set(auth)
    .send({ name: "Student Name", phone: "+63 917 123 4567" })
    .expect(200);
  assert.equal(updated.body.name, "Student Name");
  assert.equal(updated.body.phone, "09171234567");
  assert.equal(updated.body.needsProfile, undefined);
  await request(app).get("/api/orders").set(auth).expect(200);

  await callback(client, await start(client));
  const returning = await finish(client).expect(200);
  assert.equal(returning.body.user.id, result.body.user.id);
  assert.equal(returning.body.user.name, "Student Name");
});

test("native Google sign-in requires the originating app's verifier to redeem its ticket", async () => {
  const client = request.agent(app);
  const verifier = "mobile-fixture-verifier-with-enough-characters-to-be-valid";
  const native = createHash("sha256").update(verifier).digest("hex");
  const response = await callback(client, await start(client, { native }));
  const target = new URL(response.headers.location);
  assert.equal(target.protocol, "paprint:");
  const ticket = target.searchParams.get("ticket");
  await finish(request(app), { ticket, verifier: "wrong" + verifier }).expect(
    401,
  );
  await finish(request(app), { ticket, verifier }).expect(200);
  await finish(request(app), { ticket, verifier }).expect(401);
});

test("customer password signups are blocked and existing staff can still use their passwords", async () => {
  const password = "Local-test-password-1234";
  const email = "staff@gmail.com";
  await request(app)
    .post("/api/auth/signup")
    .send({
      email: "customer@example.test",
      name: "Customer",
      phone: "09171234567",
      password,
    })
    .expect(403);
  await User.create({
    email,
    name: "Admin",
    accountType: "admin",
    passwordHash: await passwordHash(password),
  });
  const result = await request(app)
    .post("/api/auth/login")
    .send({ email, password })
    .expect(200);
  assert.equal(result.body.user.accountType, "admin");
  const client = request.agent(app);
  await callback(client, await start(client), "staff-collision");
  await finish(client).expect(409);
  assert.equal((await User.findOne({ email })).googleSubject, undefined);
});
