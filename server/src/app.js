import express from "express";
import { parseShopHours, withinShopHours } from "../../mobile/src/shopSchedule.mjs";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import jwt from "jsonwebtoken";
import multer from "multer";
import { randomUUID, randomInt } from "node:crypto";
import { diskStorage, sendPrivatePdf } from "./storage.js";
import { Shop, Upload, Order, Device, AccountSession, User } from "./models.js";
import { installAccounts } from "./accounts.js";
import { emailCanReceiveMail } from "./contact-validation.js";
import { installWorkspace } from "./workspace.js";
import { installMessages } from "./messages.js";
import { installAdmin } from "./admin.js";
import {
  advanceOrder,
  endOrder,
  publicShop,
} from "./fulfillment.js";
import { submitGcashReference } from "./gcash-payments.js";
import { gcashCommissionRateBps } from "./commissions.js";
import { bookingSchema, price } from "./domain.js";
import { installMaps } from "./maps.js";
import { installPdfPreview, requiresPreviewOnly } from "./pdf-preview.js";
import { installPublicShopPhotos, sendGcashQr } from "./shop-photos.js";
import { installChunkedPdfUploads, maxPdfBytes, preparePrintFile, uploadSummary } from "./pdf-uploads.js";
import { confirmShopCash, disputeCashPickup, finalizeDueCash, installCashSweep, reportCashPickup } from "./cash-confirmations.js";
import { confirmPickup, finalizeDuePickups } from "./pickup-confirmations.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
export function createApp({
  secret,
  shopPin,
  enableLegacyShopAccess = false,
  allowLegacyCashBookings = false,
  uploadDir,
  fileStorage = diskStorage(uploadDir),
  maxUploadBytes = maxPdfBytes,
  maxDirectUploadBytes = maxUploadBytes,
  trustProxy = false,
  pushSender = defaultPushSender,
  corsOrigin = "http://localhost:8081",
  searchPlaces,
  cronSecret,
  checkEmailDomain = emailCanReceiveMail,
  schedulePickup,
  google,
  allowCustomerPasswordAuth = false,
}) {
  const app = express();
  if (trustProxy) app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // The owner print preview embeds an authenticated, locally created PDF blob.
          frameSrc: ["'self'", "blob:"],
          objectSrc: ["blob:"],
          imgSrc: ["'self'", "data:", "blob:"],
        },
      },
    }),
    cors({ origin: corsOrigin, credentials: true }),
    express.json({ limit: "32kb" }),
  );
  app.use("/api", rateLimit({ windowMs: 60_000, limit: 180 }));
  installCashSweep(app, cronSecret);
  installMaps(app, { searchPlaces });
  installPdfPreview(app);
  const sign = (data) => jwt.sign(data, secret, { expiresIn: "30d" });
  const auth = async (req, res, next) => {
    try {
      req.user = jwt.verify(
        (req.headers.authorization || "").replace(/^Bearer /, ""),
        secret,
        { algorithms: ["HS256"] },
      );
      if (
        req.user.account &&
        (!req.user.sid ||
          !(await AccountSession.exists({
            _id: req.user.sid,
            user: req.user.id,
            expiresAt: { $gt: new Date() },
          })))
      )
        throw new Error("Session ended");
      if (req.user.role === "shop" && !enableLegacyShopAccess)
        throw new Error("Legacy access disabled");
      if (
        req.user.onboarding &&
        !["/api/auth/me", "/api/auth/logout"].includes(req.path) &&
        !(req.path === "/api/device" && req.method === "DELETE") &&
        !(await User.exists({ _id: req.user.id, profileCompletedAt: { $ne: null } }))
      ) throw fail(403, "Finish your profile before using PaPrint.");
      if (
        req.user.role === "shop" &&
        !(await Shop.exists({ _id: req.user.id, registrationStatus: "approved", deletedAt: null }))
      )
        throw fail(403, "Shop approval required.");
      next();
    } catch (error) {
      next(
        error.status === 403
          ? error
          : fail(401, "Your session expired. Please sign in again."),
      );
    }
  };
  const customer = (req, res, next) =>
    req.user.role === "customer"
      ? next()
      : next(fail(403, "Customer access required."));
  const merchant = async (req, res, next) => {
    if (req.user.role !== "shop") throw fail(403, "Shop access required.");
    const shop = await Shop.findById(req.user.id);
    if (!shop || shop.deletedAt || shop.registrationStatus !== "approved")
      throw fail(403, "Shop approval required.");
    next();
  };
  installAdmin(app, { auth, fileStorage, allowLegacyCashBookings, checkEmailDomain });
  installAccounts(app, { secret, auth, customer, checkEmailDomain, google, allowCustomerPasswordAuth });
  installWorkspace(app, {
    auth,
    fileStorage,
    checkEmailDomain,
    schedulePickup,
    allowLegacyCashBookings,
    notifyPickup: (order) => sendPickup(order, pushSender),
  });
  installPublicShopPhotos(app, fileStorage);
  installMessages(app, auth);
  app.get("/api/health", (req, res) => res.json({ ok: true }));
  app.get("/api/config", (req, res) =>
    res.json({ maxUploadBytes, maxDirectUploadBytes, maxFiles: 5 }),
  );
  app.post(
    "/api/session",
    rateLimit({ windowMs: 60_000, limit: 10 }),
    (req, res) => {
      let id = randomUUID();
      // A signed guest credential can renew the same device identity after expiry.
      try {
        const previous = jwt.verify(
          (req.headers.authorization || "").replace(/^Bearer /, ""),
          secret,
          { ignoreExpiration: true },
        );
        // Guest renewal must never turn an expired/revoked account token into a guest with that account's ID.
        if (previous.account)
          return res.status(401).json({ message: "Please sign in again." });
        if (previous.role === "customer") id = previous.id;
      } catch {
        /* A new device gets a fresh identity. */
      }
      res.json({ token: sign({ id, role: "customer" }), customerId: id });
    },
  );
  app.post(
    "/api/shop-session",
    rateLimit({ windowMs: 15 * 60_000, limit: 10 }),
    async (req, res) => {
      if (!enableLegacyShopAccess)
        throw fail(
          403,
          "Shared-PIN access is disabled. Sign in with your owner account.",
        );
      if (!shopPin || req.body.pin !== shopPin)
        throw fail(401, "Incorrect shop access PIN.");
      const shop = await Shop.findById(validId(req.body.shopId)).select(
        publicShop.select,
      );
      if (!shop || shop.deletedAt) throw fail(404, "Shop not found.");
      if (shop.registrationStatus !== "approved")
        throw fail(403, "Shop approval required.");
      res.json({ token: sign({ id: shop.id, role: "shop" }), shop });
    },
  );
  app.get("/api/shops", auth, async (req, res) => {
    const shops = await Shop.find({
      deletedAt: null,
      hidden: { $ne: true },
      $or: [
        { registrationStatus: "approved" },
        { registrationStatus: { $exists: false } },
      ],
    })
      .select(publicShop.select)
      .sort({ open: -1, rating: -1 })
      .lean();
    const counts = await User.aggregate([
      { $match: { savedShops: { $in: shops.map((shop) => shop._id) } } },
      { $project: { savedShops: { $setUnion: ["$savedShops", []] } } },
      { $unwind: "$savedShops" },
      { $group: { _id: "$savedShops", count: { $sum: 1 } } },
    ]);
    const byShop = new Map(
      counts.map((entry) => [String(entry._id), entry.count]),
    );
    const queues = await Order.aggregate([
      {
        $match: {
          shop: { $in: shops.map((shop) => shop._id) },
          status: { $in: ["Queued", "Printing", "Ready for pickup"] },
        },
      },
      {
        $group: {
          _id: { shop: "$shop", status: "$status" },
          count: { $sum: 1 },
        },
      },
    ]);
    const queueByShop = new Map();
    for (const entry of queues) {
      const id = String(entry._id.shop);
      const queue = queueByShop.get(id) || {
        preparing: 0,
        printing: 0,
        ready: 0,
        ongoing: 0,
      };
      const key = {
        Queued: "preparing",
        Printing: "printing",
        "Ready for pickup": "ready",
      }[entry._id.status];
      queue[key] = entry.count;
      queue.ongoing = queue.preparing + queue.printing;
      queueByShop.set(id, queue);
    }
    res.json(
      shops.map((shop) => ({
        ...shop,
        open: Boolean(shop.open && (allowLegacyCashBookings || shop.acceptsGcash)),
        savedCount: byShop.get(String(shop._id)) || 0,
        queue: queueByShop.get(String(shop._id)) || {
          preparing: 0,
          printing: 0,
          ready: 0,
          ongoing: 0,
        },
      })),
    );
  });
  installChunkedPdfUploads(app, { auth, customer, fileStorage, maxUploadBytes });
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: maxDirectUploadBytes, files: 5 },
  });
  app.post(
    "/api/uploads",
    auth,
    customer,
    upload.array("files", 5),
    async (req, res) => {
      if (!req.files?.length) throw fail(400, "Choose at least one file.");
      if (req.files.reduce((sum, file) => sum + file.size, 0) > maxDirectUploadBytes)
        throw fail(
          400,
          "Upload files one at a time so the request stays within the upload limit.",
        );
      const prepared = [];
      for (const file of req.files) {
        const normalized = await preparePrintFile(file.originalname, file.buffer);
        prepared.push({ ...normalized, size: file.size });
      }
      const written = [],
        records = [];
      try {
        for (const { bytes, name, pages, printName, size, digest } of prepared) {
          const location = await fileStorage.put(bytes);
          written.push(location);
          records.push(
            await Upload.create({
              owner: req.user.id,
              name,
              printName,
              digest,
              path: location,
              size,
              pages,
            }),
          );
        }
      } catch (error) {
        await Promise.all(
          written.map((p) => fileStorage.remove(p).catch(() => {})),
        );
        await Upload.deleteMany({ _id: { $in: records.map((r) => r.id) } });
        throw error;
      }
      res.status(201).json(records.map(uploadSummary));
    },
  );
  async function prepare(req) {
    const parsed = bookingSchema.safeParse(req.body);
    if (!parsed.success)
      throw fail(400, "Check your shop, files, and printing settings.");
    const data = parsed.data;
    const shop = await Shop.findById(data.shopId).select("+commissionRateBps +gcashRecipient +gcashQr");
    if (!shop || shop.deletedAt || shop.hidden)
      throw fail(404, "This shop is no longer available.");
    if (shop.registrationStatus !== "approved")
      throw fail(409, "This shop is not accepting orders yet.");
    if (!shop.open)
      throw fail(409, "This shop is closed. Please choose an open shop.");
    if (!allowLegacyCashBookings && (!shop.acceptsGcash || !shop.gcashQr?.path))
      throw fail(409, "This shop is setting up GCash. Choose a shop that is open for bookings.");
    const foundFiles = await Upload.find({
      _id: { $in: data.fileIds },
      owner: req.user.id,
    });
    if (foundFiles.length !== data.fileIds.length)
      throw fail(400, "Some files are unavailable. Upload your files again.");
    const byId = new Map(foundFiles.map((file) => [file.id, file]));
    const files = data.fileIds.map((id) => byId.get(id.toLowerCase()));
    const estimate = price(shop, files, data.settings);
    if (shop.acceptsGcash && data.settings.color === "Color" && estimate.rateMax === undefined)
      throw fail(409, "This shop hasn’t set a color price range. Choose black and white or another shop.");
    return { data, shop, files, ...estimate };
  }
  app.post("/api/quote", auth, customer, async (req, res) => {
    const { pages, amount, rate, paperMultiplier, amountMax, rateMax } = await prepare(req);
    res.json({ pages, amount, rate, paperMultiplier, amountMax, rateMax });
  });
  app.post("/api/orders", auth, customer, async (req, res) => {
    const valid = bookingSchema.safeParse(req.body);
    if (!valid.success)
      throw fail(400, "Check your shop, files, and printing settings.");
    const booking = {
      customer: req.user.id,
      requestKey: valid.data.requestKey,
    };
    const findBooking = async () => {
      const order = await Order.findOne(booking).populate(publicShop);
      if (order && (!order.shop || order.shop.deletedAt))
        throw fail(404, "This shop is no longer available.");
      return order;
    };
    const existing = await findBooking();
    if (existing) return res.json(existing);
    const { data, shop, files, pages, amount, amountMax } = await prepare(req);
    const gcash = shop.acceptsGcash;
    if (data.paymentMethod !== (gcash ? "gcash" : "pickup"))
      return res.status(409).json({
        code: "PAYMENT_METHOD_CHANGED",
        message: "The shop changed its payment method. Review your order again.",
      });
    if (gcash && (!shop.gcashRecipient?.mobile || !shop.gcashQr?.path || Math.round(amount * 100) < 1))
      throw fail(409, "This order needs a positive total and valid shop GCash details.");
    const requestedPickupAt = data.requestedPickupAt && new Date(data.requestedPickupAt);
    if ((gcash && !requestedPickupAt) || (requestedPickupAt && !(requestedPickupAt.getTime() > Date.now())))
      throw fail(400, "Choose a pickup date and time in the future.");
    if (requestedPickupAt && !withinShopHours(parseShopHours(shop.hours), requestedPickupAt.getTime()))
      throw fail(409, "Choose a pickup time during the shop’s opening hours.");
    if (data.expectedAmount !== undefined && (data.expectedAmount !== amount || data.expectedAmountMax !== amountMax))
      return res.status(409).json({
        message:
          "The price changed. Review the updated total and confirm again.",
        code: "PRICE_CHANGED",
        amount,
        amountMax: amountMax ?? null,
        pages,
      });
    if (!(await Shop.exists({ _id: shop.id, deletedAt: null, hidden: { $ne: true } })))
      throw fail(404, "This shop is no longer available.");
    const rate = gcash ? gcashCommissionRateBps : shop.commissionRateBps;
    const account = req.user.account ? await User.findById(req.user.id).select("name").lean() : null;
    try {
      const order = await Order.create({
        customer: req.user.id,
        customerName: account?.name,
        shop: shop.id,
        files: files.map((f) => ({
          upload: f.id,
          name: f.name,
          pages: f.pages,
          size: f.size,
        })),
        settings: data.settings,
        notes: data.notes,
        requestedPickupAt: requestedPickupAt || undefined,
        requestKey: data.requestKey,
        pages,
        amount,
        ...(rate == null
          ? {}
          : {
              commissionRateBps: rate,
              ...(!gcash ? { commissionCentavos: Math.round((Math.round(amount * 100) * rate) / 10_000) } : {}),
            }),
        paymentMethod: data.paymentMethod,
        ...(gcash ? {
          status: "Awaiting quote",
          printQuote: { amountMin: amount, amountMax },
          gcashRecipient: shop.gcashRecipient,
          gcashQr: { path: shop.gcashQr.path },
        } : {}),
        pickupCode: String(randomInt(100000, 1000000)),
      });
      if (!(await Shop.exists({ _id: shop.id, deletedAt: null, hidden: { $ne: true } }))) {
        await order.deleteOne();
        throw fail(404, "This shop is no longer available.");
      }
      res.status(201).json(
        await order.populate({
          path: "shop",
          select: publicShop.select,
        }),
      );
    } catch (error) {
      if (error.code === 11000) {
        const existing = await findBooking();
        if (!existing) throw fail(409, "This order is no longer available.");
        return res.json(existing);
      }
      throw error;
    }
  });
  app.get("/api/uploads/:id/preview", auth, customer, async (req, res) => {
    const file = await Upload.findOne({
      _id: validId(req.params.id),
      owner: req.user.id,
    });
    if (!file) throw fail(404, "File not found.");
    await sendPrivatePdf(res, fileStorage, file, "inline");
  });
  app.get("/api/orders", auth, async (req, res) => {
    const filter =
      req.user.role === "shop"
        ? { shop: req.user.id }
        : { customer: req.user.id };
    await finalizeDueCash(filter);
    await finalizeDuePickups(filter);
    const orders = await Order.find(filter).sort({ createdAt: -1 }).populate(publicShop);
    res.set("Cache-Control", "private, no-store").json(
      orders.filter((order) => order.shop && !order.shop.deletedAt),
    );
  });
  app.get("/api/orders/:id/files/:fileId", auth, async (req, res) => {
    const order = await Order.findById(validId(req.params.id));
    if (
      !order ||
      (req.user.role === "shop"
        ? String(order.shop) !== req.user.id
        : order.customer !== req.user.id) ||
      !(await Shop.exists({ _id: order.shop, deletedAt: null }))
    )
      throw fail(404, "Order not found.");
    if (!order.files.some((f) => String(f.upload) === req.params.fileId))
      throw fail(404, "File not found.");
    if (req.user.role === "shop" && requiresPreviewOnly(order))
      throw fail(403, "Only page previews are available until payment is verified.");
    const file = await Upload.findById(validId(req.params.fileId));
    if (!file) throw fail(404, "File not found.");
    await sendPrivatePdf(res, fileStorage, file);
  });
  app.patch("/api/orders/:id/status", auth, merchant, async (req, res) => {
    res.json(
      await advanceOrder(req.user.id, req.params.id, req.body.status, (order) =>
        sendPickup(order, pushSender),
      ),
    );
  });
  app.post("/api/orders/:id/payment", auth, merchant, async (req, res) => {
    res.json(await confirmShopCash(req.user.id, req.user.id, req.params.id));
  });
  app.post("/api/orders/:id/cash-pickup", auth, customer, async (req, res) => {
    res.json(await reportCashPickup(req.user.id, req.params.id, (order) => sendCashNotice(order, pushSender)));
  });
  app.post("/api/orders/:id/confirm-pickup", auth, customer, async (req, res) => {
    res.json(await confirmPickup(req.params.id, { customer: req.user.id }, "customer", schedulePickup));
  });
  app.post("/api/orders/:id/gcash-reference", auth, customer, async (req, res) => {
    res.json(await submitGcashReference(req.params.id, req.user.id, req.body));
  });
  app.get("/api/orders/:id/gcash-qr", auth, customer, async (req, res) => {
    const order = await Order.findOne({
      _id: validId(req.params.id), customer: req.user.id, status: "Awaiting payment", paymentMethod: "gcash",
    }).select("+gcashQr.path");
    const available = order && (await Shop.exists({ _id: order.shop, deletedAt: null }));
    await sendGcashQr(res, fileStorage, available ? order.gcashQr : null);
  });
  app.post("/api/orders/:id/dispute-cash", auth, merchant, async (req, res) => {
    res.json(await disputeCashPickup(req.user.id, req.user.id, req.params.id, req.body));
  });
  app.post("/api/orders/:id/cancel", auth, customer, async (req, res) => {
    res.json(
      await endOrder({
        id: req.params.id,
        scope: { customer: req.user.id },
        status: "Cancelled",
        actorId: req.user.id,
        actorRole: "customer",
        body: req.body,
      }),
    );
  });
  app.post("/api/orders/:id/reject", auth, merchant, async (req, res) => {
    res.json(
      await endOrder({
        id: req.params.id,
        scope: { shop: req.user.id },
        status: "Rejected",
        actorId: req.user.id,
        actorRole: "shop",
        body: req.body,
      }),
    );
  });
  app.post("/api/device", auth, customer, async (req, res) => {
    if (
      !/^Expo(nent)?PushToken\[[A-Za-z\d_-]+\]$/.test(req.body.pushToken || "")
    )
      throw fail(400, "Invalid notification token.");
    await Device.findOneAndUpdate(
      { customer: req.user.id },
      { pushToken: req.body.pushToken },
      { upsert: true },
    );
    res.json({ ok: true });
  });
  app.use((error, req, res, next) => {
    if (res.headersSent || res.destroyed) return next(error);
    const status =
      error instanceof multer.MulterError
        ? 400
        : error.name === "VersionError"
          ? 409
          : error.status || 500;
    if (status === 500) console.error(error);
    res.status(status).json({
      message:
        error instanceof multer.MulterError
          ? `This upload request accepts up to ${maxDirectUploadBytes / 1024 / 1024} MB. Use the latest PaPrint app for larger files.`
          : error.name === "VersionError"
            ? "Registration changed. Refresh and try again."
            : status === 500
              ? "Something went wrong. Please try again."
              : error.message,
    });
  });
  return app;
}
function validId(id) {
  if (typeof id !== "string" || !/^[a-f\d]{24}$/i.test(id))
    throw fail(400, "Invalid identifier.");
  return id;
}
async function sendPickup(order, sender) {
  const device = await Device.findOne({ customer: order.customer });
  if (!device) {
    order.pushState = "in-app";
    await order.save();
    return;
  }
  try {
    await sender({
      to: device.pushToken,
      title: "Your prints are ready!",
      body: `Pick up your order at ${order.shop.name}. Code: ${order.pickupCode}`,
      data: { orderId: order.id },
      sound: "default",
      channelId: "pickup",
    });
    order.pushState = "sent";
  } catch {
    order.pushState = "failed";
  }
  await order.save();
}
async function defaultPushSender(message) {
  const response = await fetch("https://exp.host/--/api/v2/push/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(message),
    signal: AbortSignal.timeout(10000),
  });
  const result = await response.json();
  if (!response.ok || result.data?.status !== "ok")
    throw new Error("Push delivery failed");
}

async function sendCashNotice(order, sender) {
  try {
    const shop = await Shop.findById(order.shop._id).select("owner");
    if (!shop?.owner) return;
    const device = await Device.findOne({ customer: String(shop.owner) });
    if (!device) return;
    await sender({
      to: device.pushToken,
      title: "Cash payment to review",
      body: "A customer reported paying cash. Confirm or dispute it in PaPrint within two hours.",
      data: { orderId: order.id, type: "cash-review" },
      sound: "default",
      channelId: "pickup",
    });
  } catch (error) {
    console.warn("Shop cash confirmation push failed:", error.message);
  }
}
