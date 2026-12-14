import { z } from "zod";
import { Shop, User, Order, Upload } from "./models.js";
import {
  advanceOrder,
  endOrder,
  publicShop,
} from "./fulfillment.js";
import { gcashRecipientSchema, reviewGcashPayment } from "./gcash-payments.js";
import { safeRegistration } from "./admin.js";
import { removeShop } from "./shop-removal.js";
import { randomUUID } from "node:crypto";
import { coordinatesSchema, locationSchema } from "./shop-location.js";
import { commissionStatement } from "./commissions.js";
import { hasOwnerIdPhotos, installWorkspacePhotos } from "./shop-photos.js";
import { sendPrivatePdf } from "./storage.js";
import { renderQuotePage, requiresPreviewOnly } from "./pdf-preview.js";
import {
  mobileNumberMessage,
  requireMailDomain,
} from "./contact-validation.js";
import { confirmShopCash, disputeCashPickup, finalizeDueCash } from "./cash-confirmations.js";
import { confirmPickup, finalizeDuePickups } from "./pickup-confirmations.js";
import { offerPrintQuote } from "./print-quotes.js";
import { changedDetails, detailFields, readDetailsEdit, requestShopDetails, shopPrivateDetails } from "./shop-details.js";
const fail = (status, message) => Object.assign(new Error(message), { status });
const hoursMessage = "Enter hours such as 8 AM–6 PM or Mon–Fri 8 AM–6 PM; Sat 9 AM–12 PM.";

const schema = z
  .object({
    ...detailFields,
    address: z.string().trim().min(5).max(250),
    coordinates: coordinatesSchema.optional(),
    colorRateMax: detailFields.colorRateMax.optional(),
    gcashRecipient: gcashRecipientSchema.optional(),
  })
  .strict();
const validColorRange = ({ colorRate, colorRateMax }) => colorRateMax == null || colorRateMax > colorRate;
const colorRangeError = { message: "The maximum color price must be higher than the minimum.", path: ["colorRateMax"] };
export function installWorkspace(
  app,
  { auth, fileStorage, notifyPickup, allowLegacyCashBookings, checkEmailDomain, schedulePickup },
) {
  const owner = async (req, res, next) => {
    if (
      !req.user.account ||
      (await User.findById(req.user.id))?.accountType !== "owner"
    )
      throw fail(403, "A shop owner account is required.");
    req.shop = await Shop.findOne({ owner: req.user.id, deletedAt: null }).select(`${shopPrivateDetails} +photos.path`);
    next();
  };
  const registered = (req, res, next) => {
    if (!req.shop) throw fail(404, "Register your business first.");
    next();
  };
  const editable = (req, res, next) => {
    if (req.shop?.deletedAt)
      throw fail(
        409,
        "PaPrint removed this shop.",
      );
    next();
  };
  const approved = (req, res, next) => {
    if (req.shop.registrationStatus !== "approved")
      throw fail(403, "Your shop must be approved before accepting orders.");
    next();
  };
  const safe = safeRegistration;
  installWorkspacePhotos(app, { access: [auth, owner, registered], editable, safe, fileStorage });
  app.get(
    "/api/workspace/commissions",
    auth,
    owner,
    registered,
    async (req, res) => {
      const shop = await Shop.findOne({ _id: req.shop.id, owner: req.user.id, deletedAt: null })
        .select("name deletedAt commissionRateBps");
      if (!shop) throw fail(404, "Shop not found.");
      res.set("Cache-Control", "private, no-store")
        .json(await commissionStatement(shop, req.query.month));
    },
  );
  app.get("/api/workspace", auth, owner, (req, res) =>
    res.json(safe(req.shop)),
  );
  app.post("/api/workspace/details-request", auth, owner, registered, approved, editable, async (req, res) => {
    const edit = await readDetailsEdit(req.body, req.shop, checkEmailDomain);
    const next = await requestShopDetails({ ...edit, shop: req.shop, owner: req.user.id });
    res.status(201).json(safe(next));
  });
  app.put("/api/workspace", auth, owner, editable, async (req, res) => {
    const parsed = schema.refine(validColorRange, colorRangeError).safeParse(req.body);
    if (!parsed.success) {
      const field = parsed.error.issues[0].path[0];
      if (field === "hours") throw fail(400, hoursMessage);
      if (field === "contact") throw fail(400, mobileNumberMessage);
      if (field === "email") throw fail(400, "Enter a valid business email address.");
      if (field === "colorRateMax") throw fail(400, colorRangeError.message);
      if (field === "gcashRecipient")
        throw fail(400, "Enter your shop’s GCash business name and a valid Philippine mobile number.");
      throw fail(400, "Fill in the business details and valid printing rates.");
    }
    if (!allowLegacyCashBookings && !parsed.data.gcashRecipient)
      throw fail(400, "Enter your shop’s GCash recipient name and mobile number.");
    if (!validColorRange({ ...parsed.data, colorRateMax: parsed.data.colorRateMax === undefined ? req.shop?.colorRateMax : parsed.data.colorRateMax }))
      throw fail(400, colorRangeError.message);
    if (
      req.shop &&
      !["draft", "rejected"].includes(req.shop.registrationStatus)
    )
      throw fail(
        409,
        "Submitted registrations cannot be edited while under review.",
      );
    if (parsed.data.email !== req.shop?.email)
      await requireMailDomain(parsed.data.email, checkEmailDomain);
    if (req.shop) {
      Object.assign(req.shop, parsed.data, { acceptsGcash: Boolean(parsed.data.gcashRecipient) });
      if (!parsed.data.gcashRecipient) req.shop.gcashRecipient = undefined;
      await req.shop.save();
    } else {
      const removed = await Shop.findOne({
        owner: req.user.id,
        deletedAt: { $ne: null },
      }).select("+deletedBy");
      if (removed) await removeShop(removed.id, removed.deletedBy, fileStorage);
      req.shop = await Shop.create({
        ...parsed.data,
        acceptsGcash: Boolean(parsed.data.gcashRecipient),
        owner: req.user.id,
        registrationStatus: "draft",
        open: false,
        rating: 0,
        distance: "Naga City",
        estimate: "Ask shop",
        accent: "#276A68",
      });
    }
    res.json(safe(req.shop));
  });
  app.patch(
    "/api/workspace/operations",
    auth,
    owner,
    registered,
    approved,
    editable,
    async (req, res) => {
      const parsed = schema
        .pick({ hours: true, contact: true, monoRate: true, colorRate: true, colorRateMax: true })
        .extend({
          open: z.boolean(),
          expectedVersion: z.number().int().nonnegative().optional(),
        })
        .strict()
        .refine(validColorRange, colorRangeError)
        .safeParse(req.body);
      if (!parsed.success)
        throw fail(
          400,
          parsed.error.issues.some((issue) => issue.path[0] === "contact") ? mobileNumberMessage
            : parsed.error.issues.some((issue) => issue.path[0] === "colorRateMax") ? colorRangeError.message
              : parsed.error.issues.some((issue) => issue.path[0] === "hours") ? hoursMessage
              : "Enter valid operating hours and printing rates.",
        );
      if (parsed.data.open && !allowLegacyCashBookings && (!req.shop.acceptsGcash || !req.shop.gcashQr?.path))
        throw fail(409, "Enable GCash in your shop profile before opening for bookings.");
      const { expectedVersion, open, ...settings } = parsed.data;
      if (!validColorRange({ ...settings, colorRateMax: settings.colorRateMax === undefined ? req.shop.colorRateMax : settings.colorRateMax }))
        throw fail(400, colorRangeError.message);
      const updated = await requestShopDetails({ shop: req.shop, owner: req.user.id, changes: changedDetails(req.shop, settings),
        expectedVersion: expectedVersion ?? req.shop.__v ?? 0, open, requireGcash: !allowLegacyCashBookings });
      res.json(safe(updated));
    },
  );
  app.patch("/api/workspace/bookings", auth, owner, registered, approved, editable, async (req, res) => {
    const parsed = z.object({ open: z.boolean(), expectedVersion: z.number().int().nonnegative() }).strict().safeParse(req.body);
    if (!parsed.success) throw fail(400, "Choose whether to accept bookings.");
    const { open, expectedVersion } = parsed.data;
    const updated = await Shop.findOneAndUpdate({
      _id: req.shop.id,
      owner: req.user.id,
      registrationStatus: "approved",
      deletedAt: null,
      ...(expectedVersion === 0 ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] } : { __v: expectedVersion }),
      ...(open && !allowLegacyCashBookings ? { acceptsGcash: true, "gcashQr.path": { $exists: true } } : {}),
    }, { $set: { open }, $inc: { __v: 1 } }, { returnDocument: "after" }).select(shopPrivateDetails);
    if (!updated) throw fail(409, "Check your shop’s GCash setup and booking status before trying again.");
    res.json(safe(updated));
  });
  app.patch("/api/workspace/gcash", auth, owner, registered, approved, editable, async (req, res) => {
    const parsed = z.object({
      recipient: gcashRecipientSchema.nullable(),
      expectedVersion: z.number().int().nonnegative(),
    }).strict().safeParse(req.body);
    if (!parsed.success)
      throw fail(400, "Enter the GCash recipient name and a valid Philippine mobile number.");
    const { recipient, expectedVersion } = parsed.data;
    if (recipient && !req.shop.gcashQr?.path)
      throw fail(409, "Upload your GCash business QR before enabling payments.");
    if (recipient && req.shop.acceptsGcash && (recipient.name !== req.shop.gcashRecipient?.name || recipient.mobile !== req.shop.gcashRecipient?.mobile))
      throw fail(409, "Turn off GCash before changing the payment account and QR.");
    const updated = await Shop.findOneAndUpdate(
      {
        _id: req.shop.id,
        registrationStatus: "approved",
        deletedAt: null,
        ...(recipient ? { "gcashQr.path": { $exists: true } } : {}),
        ...(expectedVersion === 0
          ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] }
          : { __v: expectedVersion }),
      },
      {
        $set: { acceptsGcash: Boolean(recipient), ...(recipient ? { gcashRecipient: recipient } : { open: false }) },
        $inc: { __v: 1 },
      },
      { returnDocument: "after", runValidators: true },
    ).select(shopPrivateDetails);
    if (!updated) throw fail(409, "Shop settings changed. Refresh before saving your GCash details.");
    res.json(safe(updated));
  });
  app.post(
    "/api/workspace/location-request",
    auth,
    owner,
    registered,
    approved,
    editable,
    async (req, res) => {
      const parsed = locationSchema.safeParse(req.body);
      if (!parsed.success)
        throw fail(
          400,
          "Choose the storefront on the map and enter its address.",
        );
      const locationRequest = {
        ...parsed.data,
        requestId: randomUUID(),
        status: "pending",
        requestedBy: req.user.id,
        requestedAt: new Date(),
        reason: "",
      };
      const updated = await Shop.findOneAndUpdate(
        {
          _id: req.shop.id,
          owner: req.user.id,
          deletedAt: null,
          registrationStatus: "approved",
          "locationRequest.status": { $ne: "pending" },
        },
        { $set: { locationRequest }, $inc: { __v: 1 } },
        { returnDocument: "after" },
      ).select(shopPrivateDetails);
      if (!updated)
        throw fail(
          409,
          "A location change is already awaiting admin approval. Refresh to view it.",
        );
      res.status(201).json(safe(updated));
    },
  );
  app.delete(
    "/api/workspace/documents/:documentId",
    auth,
    owner,
    registered,
    editable,
    async (req, res) => {
      if (!["draft", "rejected"].includes(req.shop.registrationStatus))
        throw fail(409, "Registration documents are locked.");
      if (!/^[a-f\d]{24}$/i.test(req.params.documentId))
        throw fail(400, "Invalid document.");
      const document = req.shop.documents.id(req.params.documentId);
      if (!document) throw fail(404, "Document not found.");
      const location = document.path;
      document.deleteOne();
      await req.shop.save();
      await fileStorage.remove(location);
      res.json(safe(req.shop));
    },
  );
  app.post(
    "/api/workspace/submit",
    auth,
    owner,
    registered,
    editable,
    async (req, res) => {
      if (!["draft", "rejected"].includes(req.shop.registrationStatus))
        throw fail(409, "Registration is already submitted.");
      const parsed = z
        .object({
          confirm: z.literal(true),
          expectedVersion: z.number().int().nonnegative().optional(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success || !hasOwnerIdPhotos(req.shop))
        throw fail(
          400,
          "Add the front and back photos of the same valid owner ID, then confirm the details.",
        );
      if (!allowLegacyCashBookings && (!gcashRecipientSchema.safeParse(req.shop.gcashRecipient?.toObject()).success || !req.shop.gcashQr?.path))
        throw fail(400, "Add your GCash business name, mobile number and QR image before submitting registration.");
      if (
        !coordinatesSchema.safeParse(
          req.shop.coordinates?.toObject?.() || req.shop.coordinates,
        ).success
      )
        throw fail(
          400,
          "Choose your exact storefront on the map before submitting registration.",
        );
      if (
        parsed.data.expectedVersion !== undefined &&
        parsed.data.expectedVersion !== (req.shop.__v || 0)
      )
        throw fail(
          409,
          "Registration changed. Refresh and review the latest details before submitting.",
        );
      req.shop.registrationStatus = "submitted";
      req.shop.submissionVersion = (req.shop.submissionVersion || 0) + 1;
      req.shop.rejectionReason = "";
      await req.shop.save();
      res.json(safe(req.shop));
    },
  );
  async function ordersWithCustomerNames(scope) {
    const orders = await Order.find(scope).sort({ createdAt: -1 }).populate(publicShop);
    const ids = [...new Set(orders.map((order) => order.customer).filter((id) => /^[a-f\d]{24}$/i.test(id)))];
    const accounts = await User.find({ _id: { $in: ids } }).select("name").lean();
    const names = new Map(accounts.map((account) => [String(account._id), account.name]));
    return orders.map((order) => ({ ...order.toJSON(), customerName: names.get(order.customer) || order.customerName }));
  }

  app.get("/api/workspace/orders", auth, owner, registered, async (req, res) => {
    const scope = { shop: req.shop.id };
    await finalizeDueCash(scope);
    await finalizeDuePickups(scope);
    res.set("Cache-Control", "private, no-store").json(await ordersWithCustomerNames(scope));
  });
  app.get("/api/workspace/live", auth, owner, async (req, res) => {
    const shop = req.shop;
    let orders = [];
    if (shop?.registrationStatus === "approved") {
      const scope = { shop: shop.id };
      await Promise.all([finalizeDueCash(scope), finalizeDuePickups(scope)]);
      orders = await ordersWithCustomerNames(scope);
    }
    res.set("Cache-Control", "private, no-store").json({ shop: safe(shop), orders });
  });
  app.post("/api/workspace/orders/:id/confirm-pickup", auth, owner, registered, approved, async (req, res) => {
    res.json(await confirmPickup(req.params.id, { shop: req.shop.id }, "shop", schedulePickup));
  });
  app.post("/api/workspace/orders/:id/quote", auth, owner, registered, approved, async (req, res) => {
    res.json(await offerPrintQuote(req.params.id, req.shop.id, req.body));
  });
  app.patch(
    "/api/workspace/orders/:id/pickup-estimate",
    auth,
    owner,
    registered,
    approved,
    async (req, res) => {
      if (!/^[a-f\d]{24}$/i.test(req.params.id))
        throw fail(400, "Invalid order.");
      const parsed = z
        .object({
          estimatedPickupAt: z.string().datetime({ offset: true }).nullable(),
          expectedVersion: z.number().int().nonnegative(),
        })
        .strict()
        .safeParse(req.body);
      if (!parsed.success)
        throw fail(400, "Choose a valid pickup date and time.");
      const at =
        parsed.data.estimatedPickupAt === null
          ? null
          : new Date(parsed.data.estimatedPickupAt);
      if (at && at.getTime() <= Date.now())
        throw fail(400, "Choose a pickup time in the future.");
      const existing = await Order.findOne({
        _id: req.params.id,
        shop: req.shop.id,
      }).select("_id");
      if (!existing) throw fail(404, "Order not found.");
      const version = parsed.data.expectedVersion;
      const updated = await Order.findOneAndUpdate(
        {
          _id: req.params.id,
          shop: req.shop.id,
          status: { $in: ["Queued", "Printing"] },
          "cashConfirmation.state": { $nin: ["pending", "disputed"] },
          ...(version === 0
            ? {
                $or: [
                  { pickupEstimateVersion: 0 },
                  { pickupEstimateVersion: { $exists: false } },
                ],
              }
            : { pickupEstimateVersion: version }),
        },
        {
          $set: {
            ...(at ? { estimatedPickupAt: at } : {}),
            pickupEstimateUpdatedAt: new Date(),
            pickupEstimateUpdatedBy: req.user.id,
          },
          ...(!at ? { $unset: { estimatedPickupAt: 1 } } : {}),
          $inc: { pickupEstimateVersion: 1 },
        },
        { returnDocument: "after", runValidators: true },
      ).populate(publicShop);
      if (!updated)
        throw fail(
          409,
          "The order or pickup estimate changed. Refresh before editing. Estimates can only be changed while Preparing or Printing.",
        );
      res.json(updated);
    },
  );
  app.patch(
    "/api/workspace/orders/:id/status",
    auth,
    owner,
    registered,
    approved,
    async (req, res) => {
      res.json(
        await advanceOrder(
          req.shop.id,
          req.params.id,
          req.body.status,
          notifyPickup,
        ),
      );
    },
  );
  app.post(
    "/api/workspace/orders/:id/payment",
    auth,
    owner,
    registered,
    approved,
    async (req, res) => {
      res.json(await confirmShopCash(req.shop.id, req.user.id, req.params.id));
    },
  );
  app.post("/api/workspace/orders/:id/dispute-cash", auth, owner, registered, approved, async (req, res) => {
    res.json(await disputeCashPickup(req.shop.id, req.user.id, req.params.id, req.body));
  });
  app.post("/api/workspace/orders/:id/gcash-review", auth, owner, registered, approved, async (req, res) => {
    res.json(await reviewGcashPayment({ id: req.params.id, shop: req.shop.id, actor: req.user.id, body: req.body }));
  });
  app.post(
    "/api/workspace/orders/:id/reject",
    auth,
    owner,
    registered,
    approved,
    async (req, res) => {
      res.json(
        await endOrder({
          id: req.params.id,
          scope: { shop: req.shop.id },
          status: "Rejected",
          actorId: req.user.id,
          actorRole: "owner",
          body: req.body,
        }),
      );
    },
  );
  app.get(
    "/api/workspace/orders/:id/files/:fileId",
    auth,
    owner,
    registered,
    approved,
    async (req, res) => {
      if (
        ![req.params.id, req.params.fileId].every((id) =>
          /^[a-f\d]{24}$/i.test(id),
        )
      )
        throw fail(400, "Invalid identifier.");
      const order = await Order.findOne({
        _id: req.params.id,
        shop: req.shop.id,
      });
      if (
        !order ||
        !order.files.some((f) => String(f.upload) === req.params.fileId)
      )
        throw fail(404, "File not found.");
      const file = await Upload.findById(req.params.fileId);
      if (!file) throw fail(404, "File not found.");
      if (req.query.previewPage !== undefined) {
        const page = Number(req.query.previewPage);
        if (!Number.isInteger(page) || page < 1 || page > file.pages)
          throw fail(400, "Choose a valid page.");
        const preview = await renderQuotePage(await fileStorage.read(file.path), page);
        return res.set("Cache-Control", "private, no-store").json(preview);
      }
      if (requiresPreviewOnly(order))
        throw fail(403, "Only page previews are available until payment is verified.");
      await sendPrivatePdf(res, fileStorage, file);
    },
  );
}
