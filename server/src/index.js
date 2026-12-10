import "dotenv/config";
import mongoose from "mongoose";
import path from "node:path";
import { createApp } from "./app.js";
import { seedShops } from "./models.js";
import { startCashSweep } from "./cash-confirmations.js";
import { startPickupSweep } from "./pickup-confirmations.js";
import { googleLoginSettings } from "./google-login.js";
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32)
  throw new Error("Set JWT_SECRET to at least 32 characters in server/.env.");
if (process.env.ENABLE_LEGACY_SHOP_ACCESS === "true" && !process.env.SHOP_PIN)
  throw new Error("Set SHOP_PIN when legacy access is enabled.");
await mongoose.connect(
  process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/paprint",
);
await seedShops();
const app = createApp({
  secret: process.env.JWT_SECRET,
  enableLegacyShopAccess: process.env.ENABLE_LEGACY_SHOP_ACCESS === "true",
  shopPin: process.env.SHOP_PIN,
  uploadDir: path.resolve(process.env.UPLOAD_DIR || "uploads"),
  corsOrigin: process.env.CORS_ORIGIN,
  cronSecret: process.env.CRON_SECRET,
  google: googleLoginSettings(),
});
startCashSweep();
startPickupSweep();
app.listen(Number(process.env.PORT || 4000), "0.0.0.0", () =>
  console.log("PaPrint API listening on port " + (process.env.PORT || 4000)),
);
