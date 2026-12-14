import mongoose from "mongoose";
const { Schema, model } = mongoose;
export const User = model(
  "User",
  new Schema({
    email: { type: String, required: true, unique: true },
    name: {
      type: String,
      required() { return !this.googleSubject; },
    },
    phone: { type: String, default: "" },
    accountType: {
      type: String,
      enum: ["customer", "owner", "admin"],
      default: "customer",
    },
    savedShops: [{ type: Schema.Types.ObjectId, ref: "Shop" }],
    passwordHash: {
      type: String,
      required() { return !this.googleSubject; },
      select: false,
    },
    googleSubject: { type: String, unique: true, sparse: true },
    profileCompletedAt: Date,
    defaultPaper: {
      type: String,
      enum: ["A4", "Letter", "Legal"],
      default: "A4",
    },
    reducedMotion: { type: Boolean, default: false },
    createdAt: { type: Date, default: Date.now },
  }),
);
export const GoogleLoginTicket = model("GoogleLoginTicket", new Schema({
  _id: String,
  subject: { type: String, required: true },
  email: { type: String, required: true },
  nativeChallenge: String,
  expiresAt: { type: Date, required: true, expires: 0 },
}));
export const AccountSession = model(
  "AccountSession",
  new Schema({
    user: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }),
);
export const Shop = model(
  "Shop",
  new Schema(
    {
      name: String,
      address: String,
      coordinates: {
        type: new Schema(
          { latitude: Number, longitude: Number },
          { _id: false },
        ),
        default: undefined,
      },
      locationAddress: String,
      locationRequest: {
        type: new Schema(
          {
            requestId: String,
            address: String,
            coordinates: { latitude: Number, longitude: Number },
            status: { type: String, enum: ["pending", "approved", "rejected"] },
            requestedBy: { type: Schema.Types.ObjectId, ref: "User" },
            requestedAt: Date,
            reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
            reviewedAt: Date,
            reason: String,
          },
          { _id: false },
        ),
        default: undefined,
      },
      locationReviews: [Schema.Types.Mixed],
      detailsRequest: {
        type: new Schema({
          requestId: String, status: { type: String, enum: ["pending", "approved", "rejected"] },
          changes: Schema.Types.Mixed, requestedAt: Date, reviewedAt: Date,
          reviewedBy: Schema.Types.ObjectId, reason: String,
        }, { _id: false }),
        select: false,
      },
      distance: String,
      estimate: String,
      rating: Number,
      open: Boolean,
      hidden: { type: Boolean, default: false },
      deletedAt: Date,
      deletedBy: { type: Schema.Types.ObjectId, ref: "User", select: false },
      accent: String,
      monoRate: Number,
      colorRate: Number,
      colorRateMax: Number,
      commissionRateBps: { type: Number, select: false },
      owner: {
        type: Schema.Types.ObjectId,
        ref: "User",
        unique: true,
        sparse: true,
      },
      registrationStatus: {
        type: String,
        enum: ["draft", "submitted", "approved", "rejected"],
        default: "approved",
      },
      contact: String,
      acceptsGcash: { type: Boolean, default: false },
      gcashRecipient: {
        type: new Schema({ name: String, mobile: String }, { _id: false }),
        select: false,
      },
      gcashQr: { type: new Schema({ path: String }), select: false },
      email: String,
      hours: String,
      representative: String,
      submissionVersion: { type: Number, default: 0 },
      rejectionReason: String,
      reviews: [
        {
          reviewer: { type: Schema.Types.ObjectId, ref: "User" },
          decision: String,
          reason: String,
          at: Date,
          submissionVersion: Number,
        },
      ],
      documents: [{ name: String, path: String, size: Number }],
      ownerIdPhotos: {
        type: [
          {
            side: { type: String, enum: ["front", "back"] },
            path: String,
            digest: String,
          },
        ],
        select: false,
      },
      photos: [{ path: { type: String, select: false } }],
    },
    { optimisticConcurrency: true },
  ),
);
export const Upload = model(
  "Upload",
  new Schema({
    owner: { type: String, required: true },
    name: String,
    printName: String,
    digest: String,
    path: String,
    size: Number,
    pages: Number,
    createdAt: { type: Date, default: Date.now },
  }),
);
const settings = new Schema(
  {
    paper: String,
    color: String,
    sides: String,
    copies: Number,
    pageRange: String,
    finishing: String,
  },
  { _id: false },
);
export const Order = model(
  "Order",
  new Schema({
    customer: { type: String, required: true },
    customerName: String,
    shop: { type: Schema.Types.ObjectId, ref: "Shop" },
    files: [
      {
        upload: Schema.Types.ObjectId,
        name: String,
        pages: Number,
        size: Number,
      },
    ],
    settings,
    notes: String,
    requestedPickupAt: Date,
    printQuote: new Schema({
      amountMin: Number,
      amountMax: Number,
      offeredAt: Date,
    }, { _id: false }),
    amount: Number,
    pages: Number,
    status: {
      type: String,
      enum: [
        "Awaiting quote",
        "Awaiting payment",
        "Queued",
        "Printing",
        "Ready for pickup",
        "Collected",
        "Cancelled",
        "Rejected",
      ],
      default: "Queued",
    },
    requestKey: String,
    outcome: {
      type: new Schema(
        {
          actorId: { type: String, required: true },
          actorRole: {
            type: String,
            enum: ["customer", "owner", "shop"],
            required: true,
          },
          at: { type: Date, required: true },
          reason: { type: String, default: "" },
        },
        { _id: false },
      ),
      default: undefined,
    },
    pickupCode: String,
    paymentMethod: {
      type: String,
      enum: ["pickup", "gcash"],
      default: "pickup",
    },
    paymentStatus: {
      type: String,
      enum: ["unpaid", "paid"],
      default: "unpaid",
    },
    paidAt: Date,
    gcashRecipient: new Schema({ name: String, mobile: String }, { _id: false }),
    gcashQr: new Schema({ path: { type: String, select: false } }),
    gcashPayment: {
      type: new Schema({
        reference: { type: String, required: true },
        state: { type: String, enum: ["pending", "disputed", "confirmed", "dismissed"], required: true },
        submittedAt: { type: Date, required: true },
        dispute: new Schema({ reason: String, at: Date, actor: String }, { _id: false }),
        resolution: new Schema({ reason: String, at: Date, actor: String, source: String }, { _id: false }),
      }, { _id: false }),
      default: undefined,
    },
    cashConfirmation: {
      type: new Schema({
        state: { type: String, enum: ["pending", "disputed", "confirmed", "dismissed"], required: true },
        reportedAt: { type: Date, required: true },
        deadline: { type: Date, required: true },
        dispute: new Schema({ reason: String, at: Date, actor: String }, { _id: false }),
        resolution: new Schema({
          source: { type: String, enum: ["shop", "automatic", "admin"] },
          at: Date,
          reason: String,
          actor: String,
        }, { _id: false }),
      }, { _id: false }),
      default: undefined,
    },
    commissionRateBps: { type: Number, select: false },
    commissionCentavos: { type: Number, select: false },
    readyAt: Date,
    pickupConfirmation: {
      type: new Schema({
        customerAt: Date,
        shopAt: Date,
        completeAfter: Date,
        completedAt: Date,
        completedBy: { type: String, enum: ["both", "timeout"] },
      }, { _id: false }),
      default: undefined,
    },
    estimatedPickupAt: Date,
    pickupEstimateUpdatedAt: Date,
    pickupEstimateUpdatedBy: { type: Schema.Types.ObjectId, ref: "User" },
    pickupEstimateVersion: { type: Number, default: 0 },
    pushState: { type: String, default: "none" },
    createdAt: { type: Date, default: Date.now },
  }),
);
Order.schema.set("toJSON", {
  transform(_order, json) {
    delete json.commissionRateBps;
    delete json.commissionCentavos;
    if (json.gcashQr) delete json.gcashQr.path;
    if (json.printQuote && !json.printQuote.offeredAt) {
      delete json.gcashQr;
      delete json.gcashRecipient;
    }
    if (json.cashConfirmation?.dispute) delete json.cashConfirmation.dispute.actor;
    if (json.cashConfirmation?.resolution) delete json.cashConfirmation.resolution.actor;
    if (json.gcashPayment?.dispute) delete json.gcashPayment.dispute.actor;
    if (json.gcashPayment?.resolution) delete json.gcashPayment.resolution.actor;
    return json;
  },
});
Order.schema.index({ customer: 1, requestKey: 1 }, { unique: true });
Order.schema.index({ shop: 1, paidAt: 1 });
Order.schema.index({ "cashConfirmation.state": 1, "cashConfirmation.deadline": 1 });
Order.schema.index({ status: 1, "pickupConfirmation.completeAfter": 1 });
Order.schema.index({ shop: 1, "gcashPayment.reference": 1 }, {
  unique: true,
  partialFilterExpression: { "gcashPayment.state": "confirmed" },
});
Order.schema.index({ "gcashPayment.state": 1, _id: 1 });
export const CommissionEntry = model(
  "CommissionEntry",
  new Schema({
    _id: String,
    shop: { type: Schema.Types.ObjectId, ref: "Shop", required: true },
    kind: {
      type: String,
      enum: ["remittance", "credit", "debit"],
      required: true,
    },
    centavos: { type: Number, required: true },
    reference: { type: String, required: true },
    note: String,
    recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    recordedAt: { type: Date, required: true },
  }).index({ shop: 1, recordedAt: 1 }),
);
export const CommissionDueDate = model(
  "CommissionDueDate",
  new Schema({
    _id: String,
    dueOn: String,
    updatedAt: Date,
    updatedBy: { type: Schema.Types.ObjectId, ref: "User" },
  }),
);
export const Device = model(
  "Device",
  new Schema({
    customer: { type: String, unique: true },
    pushToken: String,
  }),
);
export async function seedShops() {
  if (await Shop.countDocuments()) return;
  const shops = [
    {
      name: "ParaPrint Naga",
      address: "Ateneo Avenue, Naga City",
      distance: "0.5 km",
      estimate: "5–10 min",
      rating: 4.9,
      open: true,
      accent: "#4668F5",
      monoRate: 3,
      colorRate: 10,
    },
    {
      name: "QuickPrint",
      address: "Bagumbayan, Naga City",
      distance: "1.2 km",
      estimate: "10–15 min",
      rating: 4.7,
      open: true,
      accent: "#168C79",
      monoRate: 2.5,
      colorRate: 12,
    },
    {
      name: "Campus Copy Corner",
      address: "Peñafrancia Avenue, Naga City",
      distance: "2 km",
      estimate: "15–20 min",
      rating: 4.6,
      open: false,
      accent: "#D58C36",
      monoRate: 3,
      colorRate: 11,
    },
  ];
  await Shop.bulkWrite(
    shops.map((shop, index) => ({
      updateOne: {
        filter: {
          _id: new mongoose.Types.ObjectId(
            `70617072696e74000000000${index + 1}`,
          ),
        },
        update: { $setOnInsert: { ...shop, hours: "8 AM–6 PM" } },
        upsert: true,
      },
    })),
  );
}
