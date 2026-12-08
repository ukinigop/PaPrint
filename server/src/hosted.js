import { createApp } from "./app.js";
import { gridFsStorage } from "./storage.js";
import { connectHostedDatabase } from "./hosted-database.js";

let app;
export default async function handler(req, res) {
  try {
    if (
      !process.env.MONGODB_URI ||
      !process.env.JWT_SECRET ||
      process.env.JWT_SECRET.length < 32 ||
      (process.env.ENABLE_LEGACY_SHOP_ACCESS === "true" &&
        !process.env.SHOP_PIN)
    )
      throw new Error(
        "Configure MONGODB_URI and JWT_SECRET (32+ characters). SHOP_PIN is required only when legacy access is enabled.",
      );
    await connectHostedDatabase();
    app ||= createApp({
      secret: process.env.JWT_SECRET,
      enableLegacyShopAccess: process.env.ENABLE_LEGACY_SHOP_ACCESS === "true",
      shopPin: process.env.SHOP_PIN,
      fileStorage: gridFsStorage(),
      maxDirectUploadBytes: 3 * 1024 * 1024,
      trustProxy: true,
      corsOrigin: process.env.CORS_ORIGIN || false,
      cronSecret: process.env.CRON_SECRET,
    });
    return app(req, res);
  } catch (error) {
    console.error("PaPrint initialization failed:", error.message);
    res.status(503).json({
      message:
        "PaPrint is temporarily unavailable. Check the server configuration and database connection.",
    });
  }
}
