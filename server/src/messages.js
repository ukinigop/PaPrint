import mongoose from "mongoose";
import { z } from "zod";
import { Order, Shop, User } from "./models.js";

const { Schema, model, Types } = mongoose;
const messageSchema = new Schema({
  customer: { type: Schema.Types.ObjectId, required: true },
  shop: { type: Schema.Types.ObjectId, required: true },
  sender: { type: String, enum: ["customer", "shop"], required: true },
  body: { type: String, required: true },
  requestKey: { type: String, required: true },
  createdAt: { type: Date, default: Date.now },
});
messageSchema.index({ customer: 1, createdAt: -1, _id: -1 });
messageSchema.index({ shop: 1, createdAt: -1, _id: -1 });
messageSchema.index({ shop: 1, customer: 1, createdAt: -1, _id: -1 });
messageSchema.index(
  { shop: 1, customer: 1, sender: 1, requestKey: 1 },
  { unique: true },
);
const Message = model("Message", messageSchema);
const latest = { createdAt: -1, _id: -1 };
const fail = (status, message) => Object.assign(new Error(message), { status });
const messageInput = z
  .object({
    body: z.string().trim().min(1).max(1000),
    requestKey: z.string().uuid(),
  })
  .strict();

function publicMessage(message) {
  const { _id, sender, body, createdAt } = message;
  return { _id, sender, body, createdAt };
}

async function membership(req, side) {
  const account =
    req.user.account &&
    (await User.findById(req.user.id).select("accountType").lean());
  if (!account || account.accountType === "admin")
    throw fail(403, "Sign in to use messages.");
  if (side === "customer") return { customer: account._id };
  const shop =
    account.accountType === "owner" &&
    (await Shop.findOne({
      owner: account._id,
      registrationStatus: "approved",
    })
      .select("_id")
      .lean());
  if (!shop) throw fail(403, "An approved shop is required.");
  return { shop: shop._id };
}

export function installMessages(app, auth) {
  for (const { side, root, peerKey, Peer } of [
    { side: "customer", root: "/api/messages", peerKey: "shop", Peer: Shop },
    {
      side: "shop",
      root: "/api/workspace/messages",
      peerKey: "customer",
      Peer: User,
    },
  ]) {
    async function conversation(req) {
      const member = await membership(req, side);
      if (!Types.ObjectId.isValid(req.params.peer))
        throw fail(404, "Conversation not found.");
      const pair = {
        ...member,
        [peerKey]: new Types.ObjectId(req.params.peer),
      };
      const peer = await Peer.findById(pair[peerKey])
        .select("name registrationStatus deletedAt owner")
        .lean();
      if (!peer) throw fail(404, "Conversation not found.");
      if (side === "customer") {
        if (peer.owner?.equals(pair.customer))
          throw fail(409, "You can’t message your own shop.");
        if (
          !peer.owner ||
          peer.registrationStatus !== "approved" ||
          (peer.deletedAt &&
            !(await Message.exists(pair)) &&
            !(await Order.exists(pair)))
        )
          throw fail(404, "This shop is unavailable for messaging.");
      } else if (!(await Message.exists(pair)) && !(await Order.exists(pair))) {
        throw fail(404, "Conversation not found.");
      }
      return { pair, peer };
    }

    app.get(root, auth, async (req, res) => {
      const member = await membership(req, side);
      const rows = await Message.aggregate([
        { $match: member },
        { $sort: latest },
        { $group: { _id: `$${peerKey}`, message: { $first: "$$ROOT" } } },
        { $sort: { "message.createdAt": -1, "message._id": -1 } },
      ]);
      const peers = await Peer.find({
        _id: { $in: rows.map((row) => row._id) },
      })
        .select("name")
        .lean();
      const names = new Map(peers.map((peer) => [String(peer._id), peer.name]));
      res.set("Cache-Control", "private, no-store").json(
        rows.map(({ _id, message }) => ({
          peerId: _id,
          name:
            names.get(String(_id)) || (side === "shop" ? "Customer" : "Shop"),
          lastMessage: publicMessage(message),
        })),
      );
    });

    app.get(`${root}/:peer`, auth, async (req, res) => {
      const { pair, peer } = await conversation(req);
      let filter = pair;
      if (req.query.before !== undefined) {
        if (
          typeof req.query.before !== "string" ||
          !Types.ObjectId.isValid(req.query.before)
        )
          throw fail(400, "Invalid message cursor.");
        const before = await Message.findOne({ ...pair, _id: req.query.before })
          .select("createdAt")
          .lean();
        if (!before) throw fail(404, "Message not found.");
        filter = {
          ...pair,
          $or: [
            { createdAt: { $lt: before.createdAt } },
            { createdAt: before.createdAt, _id: { $lt: before._id } },
          ],
        };
      }
      const messages = await Message.find(filter).sort(latest).limit(51).lean();
      res.set("Cache-Control", "private, no-store").json({
        name: peer.name || (side === "shop" ? "Customer" : "Shop"),
        messages: messages.slice(0, 50).reverse().map(publicMessage),
        hasMore: messages.length > 50,
      });
    });

    app.post(`${root}/:peer`, auth, async (req, res) => {
      const parsed = messageInput.safeParse(req.body);
      if (!parsed.success)
        throw fail(400, "Enter a message of up to 1,000 characters.");
      const { pair } = await conversation(req);
      const { body, requestKey } = parsed.data;
      const key = { ...pair, sender: side, requestKey };
      let message;
      try {
        message = await Message.findOneAndUpdate(
          key,
          { $setOnInsert: { body } },
          { upsert: true, new: true },
        );
      } catch (error) {
        if (error.code !== 11000) throw error;
        message = await Message.findOne(key);
      }
      if (message.body !== body)
        throw fail(409, "This message was already sent with different text.");
      res.status(201).json(publicMessage(message));
    });
  }
}
