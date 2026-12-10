import { handleCallback } from "@vercel/queue";
import mongoose from "mongoose";
import { connectHostedDatabase } from "../server/src/hosted-database.js";
import { finalizeDuePickups } from "../server/src/pickup-confirmations.js";

export const POST = handleCallback(async ({ id }) => {
  if (!mongoose.isObjectIdOrHexString(id)) return;
  await connectHostedDatabase();
  await finalizeDuePickups({ _id: new mongoose.Types.ObjectId(id) });
});
