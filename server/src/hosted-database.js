import mongoose from "mongoose";
import { Order, seedShops } from "./models.js";

let connection;

export function connectHostedDatabase() {
  if (!process.env.MONGODB_URI) throw new Error("Configure MONGODB_URI.");
  if (!connection) {
    connection = mongoose
      .connect(process.env.MONGODB_URI, {
        maxPoolSize: 5,
        serverSelectionTimeoutMS: 10000,
      })
      .then(async () => {
        await Order.init();
        if (process.env.SEED_SAMPLE_SHOPS === "true") await seedShops();
      });
    connection.catch(() => {
      connection = undefined;
    });
  }
  return connection;
}
