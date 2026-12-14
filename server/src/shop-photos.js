import { createHash } from "node:crypto";
import multer from "multer";
import sharp from "sharp";
import jsQR from "jsqr";
import { Shop } from "./models.js";
import { shopPrivateDetails, shopVersion } from "./shop-details.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const imageType = "image/jpeg";
const maxPhotos = 5;
const maxPhotoBytes = 3 * 1024 * 1024;
const idPattern = /^[a-f\d]{24}$/i;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxPhotoBytes, files: 1, fields: 0 },
}).single("files");

function uploadPhoto(req, res, next) {
  upload(req, res, (error) => {
    next(
      error instanceof multer.MulterError
        ? fail(400, "Choose one photo up to 3 MB.")
        : error,
    );
  });
}

async function normalizePhoto(file, maxEdge) {
  const input = file?.buffer;
  if (!input?.length) throw fail(400, "Choose a photo to upload.");
  const supported =
    input.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    input
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (input.toString("ascii", 0, 4) === "RIFF" &&
      input.toString("ascii", 8, 12) === "WEBP");
  if (!supported) throw fail(400, "Use a JPG, PNG, or WebP photo.");
  try {
    return await sharp(input, {
      failOn: "warning",
      limitInputPixels: 50_000_000,
    })
      .rotate()
      .resize({
        width: maxEdge,
        height: maxEdge,
        fit: "inside",
        withoutEnlargement: true,
      })
      .flatten({ background: "#ffffff" })
      .jpeg({ quality: 88 })
      .toBuffer();
  } catch {
    throw fail(
      400,
      "The photo couldn’t be read. Choose a valid JPG, PNG, or WebP photo.",
    );
  }
}

function photoSide(value) {
  if (value !== "front" && value !== "back")
    throw fail(400, "Choose the front or back of the ID.");
  return value;
}

export function hasOwnerIdPhotos(shop) {
  return ["front", "back"].every((side) =>
    shop.ownerIdPhotos?.some((photo) => photo.side === side),
  );
}

export async function sendOwnerIdPhoto(req, res, fileStorage) {
  const side = photoSide(req.params.side);
  const photo = req.shop.ownerIdPhotos?.find(
    (image) => image.side === side && image.id === req.params.photoId,
  );
  if (!photo) throw fail(404, "ID photo not found.");
  res
    .type(imageType)
    .set("Cache-Control", "private, no-store")
    .send(await fileStorage.read(photo.path));
}

export async function sendGcashQr(res, fileStorage, photo) {
  if (!photo?.path) throw fail(404, "GCash QR image not found.");
  res.type(imageType).set("Cache-Control", "private, no-store");
  if (res.req.query.download === "1") res.attachment("paprint-gcash-qr.jpg");
  res.send(await fileStorage.read(photo.path));
}

async function removeStoredPhoto(fileStorage, path) {
  if (!path) return;
  try {
    await fileStorage.remove(path);
  } catch (error) {
    console.error(
      "PaPrint could not remove an old photo:",
      error.code || error.name,
    );
  }
}

export function installWorkspacePhotos(
  app,
  { access, editable, safe, fileStorage },
) {
  app.get("/api/workspace/owner-id/:side/:photoId", ...access, (req, res) =>
    sendOwnerIdPhoto(req, res, fileStorage),
  );
  app.post(
    "/api/workspace/owner-id/:side",
    ...access,
    editable,
    uploadPhoto,
    async (req, res) => {
      if (!["draft", "rejected"].includes(req.shop.registrationStatus))
        throw fail(409, "Owner ID photos are locked after submission.");
      const side = photoSide(req.params.side);
      const bytes = await normalizePhoto(req.file, 2048);
      const digest = createHash("sha256").update(bytes).digest("hex");
      const photos = req.shop.ownerIdPhotos ?? [];
      if (
        photos.some((photo) => photo.side !== side && photo.digest === digest)
      )
        throw fail(400, "Upload a different photo for each side of the ID.");
      const previous = photos.find((photo) => photo.side === side);
      if (previous?.digest === digest) return res.json(safe(req.shop));
      const path = await fileStorage.put(bytes, imageType);
      try {
        req.shop.ownerIdPhotos = [
          ...photos.filter((photo) => photo.side !== side),
          { side, path, digest },
        ];
        await req.shop.save();
      } catch (error) {
        await removeStoredPhoto(fileStorage, path);
        throw error;
      }
      await removeStoredPhoto(fileStorage, previous?.path);
      res.status(201).json(safe(req.shop));
    },
  );

  installShopPhotoEditor(app, {
    root: "/api/workspace/photos",
    access: [...access, editable],
    safe,
    fileStorage,
    ownerGallery: true,
  });

  app.get("/api/workspace/gcash-qr/:photoId", ...access, (req, res) =>
    sendGcashQr(
      res,
      fileStorage,
      req.shop.gcashQr?.id === req.params.photoId ? req.shop.gcashQr : null,
    ),
  );
  app.post(
    "/api/workspace/gcash-qr",
    ...access,
    editable,
    uploadPhoto,
    async (req, res) => {
      const { shop } = req;
      if (shop.registrationStatus === "submitted")
        throw fail(
          409,
          "Payment details are locked while the application is under review.",
        );
      if (shop.registrationStatus === "approved" && shop.acceptsGcash)
        throw fail(409, "Turn off GCash before replacing the payment QR.");
      const bytes = await normalizePhoto(req.file, 2048);
      const { data, info } = await sharp(bytes)
        .ensureAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      if (
        !jsQR(
          new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength),
          info.width,
          info.height,
        )?.data
      )
        throw fail(
          400,
          "Upload a clear image with a readable GCash merchant QR code.",
        );
      const previousPath = shop.gcashQr?.path;
      const path = await fileStorage.put(bytes, imageType);
      try {
        shop.gcashQr = { path };
        await shop.save();
      } catch (error) {
        await removeStoredPhoto(fileStorage, path);
        throw error;
      }
      // Approved shops may have unpaid orders using the previous QR image.
      if (shop.registrationStatus !== "approved")
        await removeStoredPhoto(fileStorage, previousPath);
      res.status(201).json(safe(shop));
    },
  );
}

export function installShopPhotoEditor(
  app,
  { root, access, safe, fileStorage, ownerGallery = false },
) {
  const scope = (req) => ({
    _id: req.shop.id,
    deletedAt: null,
    ...(ownerGallery
      ? { owner: req.user.id, registrationStatus: { $in: ["draft", "rejected", "approved"] } }
      : {}),
  });
  const mutations = ownerGallery
    ? [...access, (req, res, next) => {
      if (req.shop.registrationStatus === "submitted")
        throw fail(409, "Shop photos are locked while the application is under review.");
      next();
    }]
    : access;
  const update = (filter, changes) =>
    Shop.findOneAndUpdate(
      filter,
      { ...changes, $inc: { __v: 1 } },
      { returnDocument: "after" },
    ).select(`${shopPrivateDetails} +photos.path`);
  const findPhoto = (req) => {
    if (!idPattern.test(req.params.photoId))
      throw fail(400, "Invalid shop photo.");
    const photo = req.shop.photos.id(req.params.photoId);
    if (!photo) throw fail(404, "Shop photo not found.");
    return photo;
  };

  app.post(root, ...mutations, uploadPhoto, async (req, res) => {
    if (req.shop.photos.length >= maxPhotos)
      throw fail(409, "This shop can have up to 5 photos.");
    const bytes = await normalizePhoto(req.file, 1440);
    const path = await fileStorage.put(bytes, imageType);
    let shop;
    try {
      shop = await update(
        {
          ...scope(req),
          $expr: { $lt: [{ $size: { $ifNull: ["$photos", []] } }, maxPhotos] },
        },
        { $push: { photos: { path } } },
      );
      if (!shop)
        throw fail(409, "This shop is unavailable or already has 5 photos.");
    } catch (error) {
      await removeStoredPhoto(fileStorage, path);
      throw error;
    }
    res.status(201).json(safe(shop));
  });

  app.patch(`${root}/:photoId/cover`, ...mutations, async (req, res) => {
    const photo = findPhoto(req);
    const photos = [photo, ...req.shop.photos.filter((item) => !item._id.equals(photo._id))];
    const shop = await update({ ...scope(req), ...shopVersion(req.shop.__v ?? 0) }, {
      $set: { photos: photos.map(({ _id, path }) => ({ _id, path })) },
    });
    if (!shop) throw fail(409, "Shop photos changed. Refresh before trying again.");
    res.json(safe(shop));
  });

  app.delete(`${root}/:photoId`, ...mutations, async (req, res) => {
    const photo = findPhoto(req);
    const shop = await update(
      { ...scope(req), "photos._id": photo._id },
      { $pull: { photos: { _id: photo._id } } },
    );
    if (!shop) throw fail(404, "Shop photo not found.");
    await removeStoredPhoto(fileStorage, photo.path);
    res.json(safe(shop));
  });

  app.get(`${root}/:photoId`, ...access, async (req, res) => {
    const photo = findPhoto(req);
    res.type(imageType)
      .set("Cache-Control", "private, no-store")
      .send(await fileStorage.read(photo.path));
  });
}

export function installPublicShopPhotos(app, fileStorage) {
  app.get("/api/shops/:id/photos/:photoId", async (req, res) => {
    const { id, photoId } = req.params;
    if (!idPattern.test(id) || !idPattern.test(photoId))
      throw fail(404, "Shop photo not found.");
    const shop = await Shop.findOne({
      _id: id,
      deletedAt: null,
      hidden: { $ne: true },
      registrationStatus: "approved",
    }).select("+photos.path");
    const photo = shop?.photos.id(photoId);
    if (!photo) throw fail(404, "Shop photo not found.");
    res
      .type(imageType)
      .set("Cross-Origin-Resource-Policy", "cross-origin")
      .set("Cache-Control", "public, max-age=0, must-revalidate")
      .send(await fileStorage.read(photo.path));
  });
}
