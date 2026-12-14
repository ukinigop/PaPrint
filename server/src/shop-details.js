import { randomUUID } from "node:crypto";
import { z } from "zod";
import { parseShopHours } from "../../mobile/src/shopSchedule.mjs";
import {
  contactEmail,
  philippineMobile,
  requireMailDomain,
} from "./contact-validation.js";
import { printRate } from "./domain.js";
import { locationSchema } from "./shop-location.js";
import { Shop } from "./models.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
export const detailFields = {
  name: z.string().trim().min(2).max(100),
  representative: z.string().trim().min(2).max(80),
  contact: philippineMobile,
  email: contactEmail,
  hours: z
    .string()
    .trim()
    .min(3)
    .max(240)
    .refine((hours) => parseShopHours(hours)?.some(Boolean)),
  monoRate: z.number().positive().max(1000),
  colorRate: printRate,
  colorRateMax: printRate.nullable(),
};
const edits = z.object(detailFields).partial().strict();
const adminEdits = edits.extend({
  address: z.string().trim().min(5).max(250).optional(),
  location: locationSchema.optional(),
});
const versioned = (schema) =>
  z
    .object({
      expectedVersion: z.number().int().nonnegative(),
      changes: schema,
    })
    .strict();
export const shopVersion = (expected) =>
  expected === 0
    ? { $or: [{ __v: 0 }, { __v: { $exists: false } }] }
    : { __v: expected };
export const shopPrivateDetails =
  "+ownerIdPhotos +gcashRecipient +gcashQr +detailsRequest";

export function changedDetails(shop, changes) {
  return Object.fromEntries(
    Object.entries(changes).filter(([key, value]) =>
      key === "colorRateMax"
        ? (shop[key] ?? null) !== value
        : shop[key] !== value,
    ),
  );
}

export async function readDetailsEdit(
  body,
  shop,
  checkEmailDomain,
  admin = false,
) {
  const parsed = versioned(admin ? adminEdits : edits).safeParse(body);
  if (!parsed.success) {
    const field = parsed.error.issues[0].path.at(-1);
    if (field === "hours")
      throw fail(400, "Enter opening hours such as Mon–Fri 8 AM–6 PM.");
    throw fail(400, "Check the shop details, contact information, and rates.");
  }
  const {
    expectedVersion,
    changes: { location, ...fields },
  } = parsed.data;
  const max =
    fields.colorRateMax === undefined ? shop.colorRateMax : fields.colorRateMax;
  if (max != null && max <= (fields.colorRate ?? shop.colorRate))
    throw fail(400, "The maximum color price must be higher than the minimum.");
  const changes = changedDetails(shop, fields);
  if (changes.email) await requireMailDomain(changes.email, checkEmailDomain);
  if (location) {
    if (
      location.address !== (shop.locationAddress || shop.address) ||
      location.coordinates.latitude !== shop.coordinates?.latitude ||
      location.coordinates.longitude !== shop.coordinates?.longitude
    ) {
      changes.locationAddress = location.address;
      changes.coordinates = location.coordinates;
    }
  }
  if (!Object.keys(changes).length)
    throw fail(400, "Change at least one shop detail first.");
  return { expectedVersion, changes };
}

export async function requestShopDetails({
  shop,
  owner,
  expectedVersion,
  changes,
  open,
  requireGcash,
}) {
  const request = Object.keys(changes).length
    ? {
        requestId: randomUUID(),
        status: "pending",
        changes,
        requestedAt: new Date(),
      }
    : undefined;
  const updated = await Shop.findOneAndUpdate(
    {
      _id: shop.id,
      owner,
      deletedAt: null,
      registrationStatus: "approved",
      ...shopVersion(expectedVersion),
      ...(request ? { "detailsRequest.status": { $ne: "pending" } } : {}),
      ...(open && requireGcash
        ? { acceptsGcash: true, "gcashQr.path": { $exists: true } }
        : {}),
    },
    {
      $set: {
        ...(open === undefined ? {} : { open }),
        ...(request ? { detailsRequest: request } : {}),
      },
      $inc: { __v: 1 },
    },
    { returnDocument: "after" },
  ).select(shopPrivateDetails);
  if (!updated)
    throw fail(
      409,
      "Shop settings changed or a details request is already under review. Refresh before retrying.",
    );
  return updated;
}

const decisionInput = z
  .object({
    requestId: z.string().uuid(),
    decision: z.enum(["approved", "rejected"]),
    reason: z.string().trim().max(500).default(""),
  })
  .strict();

export function installShopDetailsAdmin(
  app,
  { registration, safe, checkEmailDomain },
) {
  app.get("/api/admin/details-requests", async (req, res) => {
    const shops = await Shop.find({
      deletedAt: null,
      registrationStatus: "approved",
      "detailsRequest.status": "pending",
    })
      .select("+detailsRequest")
      .sort({ "detailsRequest.requestedAt": 1 });
    res.json(shops.map(safe));
  });

  app.post(
    "/api/admin/shops/:id/details-decision",
    registration,
    async (req, res) => {
      const parsed = decisionInput.safeParse(req.body);
      if (
        !parsed.success ||
        (parsed.data.decision === "rejected" && !parsed.data.reason)
      )
        throw fail(
          400,
          "Choose a decision and provide a reason for rejection.",
        );
      const { requestId, decision, reason } = parsed.data;
      const pending = req.shop.detailsRequest;
      if (pending?.requestId !== requestId || pending.status !== "pending")
        throw fail(
          409,
          "This request has already changed. Refresh to review it.",
        );
      const updated = await Shop.findOneAndUpdate(
        {
          _id: req.shop.id,
          deletedAt: null,
          registrationStatus: "approved",
          "detailsRequest.requestId": requestId,
          "detailsRequest.status": "pending",
        },
        {
          $set: {
            ...(decision === "approved" ? pending.changes : {}),
            "detailsRequest.status": decision,
            "detailsRequest.reason": reason,
            "detailsRequest.reviewedAt": new Date(),
            "detailsRequest.reviewedBy": req.user.id,
          },
          $inc: { __v: 1 },
        },
        { returnDocument: "after", runValidators: true },
      ).select(shopPrivateDetails);
      if (!updated)
        throw fail(
          409,
          "This request has already changed. Refresh to review it.",
        );
      res.json(safe(updated));
    },
  );

  app.patch("/api/admin/shops/:id/details", registration, async (req, res) => {
    if (req.shop.registrationStatus === "submitted")
      throw fail(409, "Review the registration before changing its details.");
    const { expectedVersion, changes } = await readDetailsEdit(
      req.body,
      req.shop,
      checkEmailDomain,
      true,
    );
    const reviewedAt = new Date();
    const supersede = (kind) => ({
      [`${kind}.status`]: "rejected",
      [`${kind}.reason`]:
        "An admin updated the shop directly. Review the new details before submitting another request.",
      [`${kind}.reviewedAt`]: reviewedAt,
      [`${kind}.reviewedBy`]: req.user.id,
    });
    const pending =
      req.shop.detailsRequest?.status === "pending"
        ? req.shop.detailsRequest.changes
        : {};
    const colorChange = (object) =>
      Object.hasOwn(object, "colorRate") ||
      Object.hasOwn(object, "colorRateMax");
    const overlap =
      Object.keys(pending).some((key) => Object.hasOwn(changes, key)) ||
      (colorChange(pending) && colorChange(changes));
    const updated = await Shop.findOneAndUpdate(
      { _id: req.shop.id, deletedAt: null, ...shopVersion(expectedVersion) },
      {
        $set: {
          ...changes,
          ...(overlap ? supersede("detailsRequest") : {}),
          ...(changes.coordinates &&
          req.shop.locationRequest?.status === "pending"
            ? supersede("locationRequest")
            : {}),
        },
        $inc: { __v: 1 },
      },
      { returnDocument: "after", runValidators: true },
    ).select(shopPrivateDetails);
    if (!updated)
      throw fail(409, "Shop details changed. Refresh before saving.");
    res.json(safe(updated));
  });
}
