import { createHash } from "node:crypto";
import express from "express";
import mongoose from "mongoose";
import { PDFDocument } from "pdf-lib";
import sharp from "sharp";
import { z } from "zod";
import { Upload } from "./models.js";

export const maxPdfBytes = 25 * 1024 * 1024;
const partBytes = 2 * 1024 * 1024;
const sessionLifetimeMs = 60 * 60 * 1000;
const fail = (status, message) => Object.assign(new Error(message), { status });
const { Schema, model } = mongoose;
const supportedExtension = /\.(pdf|jpe?g|png|webp)$/i;
const supportedFiles = "Choose a PDF, JPG, PNG, or WebP file.";

const PdfUploadSession = model(
  "PdfUploadSession",
  new Schema({
    owner: { type: String, required: true },
    name: { type: String, required: true },
    size: { type: Number, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }),
);

const PdfUploadPart = model(
  "PdfUploadPart",
  new Schema({
    _id: String,
    session: { type: Schema.Types.ObjectId, required: true },
    index: { type: Number, required: true },
    data: { type: Buffer, required: true },
    digest: { type: String, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
  }).index({ session: 1, index: 1 }),
);

export async function deletePdfUploadSessions(ids) {
  await PdfUploadSession.deleteMany({ _id: { $in: ids } });
  await PdfUploadPart.deleteMany({ session: { $in: ids } });
}

export function uploadSummary(file) {
  return { _id: file.id, name: file.name, pages: file.pages, size: file.size, digest: file.digest };
}

export async function preparePrintFile(name, bytes) {
  const extension = supportedExtension.exec(name)?.[1].toLowerCase();
  if (!extension) throw fail(400, supportedFiles);
  // Compare originals, since converting the same image twice can produce different PDFs.
  const digest = createHash("sha256").update(bytes).digest("hex");
  const extensionStart = name.lastIndexOf(".");
  const fileName = name.length <= 180
    ? name
    : name.slice(0, 179 - extension.length) + name.slice(extensionStart);
  if (extension !== "pdf") {
    const format = extension === "jpg" ? "jpeg" : extension;
    try {
      const image = sharp(bytes, { limitInputPixels: 40_000_000, failOn: "warning" });
      const metadata = await image.metadata();
      if (metadata.format !== format || (metadata.pages ?? 1) !== 1)
        throw new Error("Unsupported image content");
      const jpeg = await image.autoOrient()
        .resize({ width: 4096, height: 4096, fit: "inside", withoutEnlargement: true })
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 95 })
        .toBuffer();
      const document = await PDFDocument.create();
      const embedded = await document.embedJpg(jpeg);
      const page = document.addPage(embedded.width > embedded.height ? [841.89, 595.28] : [595.28, 841.89]);
      const { width, height } = page.getSize();
      const fitted = embedded.scaleToFit(width - 48, height - 48);
      page.drawImage(embedded, {
        ...fitted,
        x: (width - fitted.width) / 2,
        y: (height - fitted.height) / 2,
      });
      return {
        bytes: await document.save(),
        digest,
        name: fileName,
        pages: 1,
        printName: fileName.replace(supportedExtension, ".pdf"),
      };
    } catch {
      throw fail(400, "One image cannot be read. Choose a valid, still JPG, PNG, or WebP image.");
    }
  }
  if (!bytes.subarray(0, 1024).includes(Buffer.from("%PDF-")))
    throw fail(400, "Choose a valid PDF file.");
  try {
    const document = await PDFDocument.load(bytes);
    const pages = document.getPageCount();
    if (!pages) throw new Error();
    return { bytes, name: fileName, pages, digest };
  } catch {
    throw fail(400, "One PDF cannot be read. Use a valid, unlocked PDF.");
  }
}

export function installChunkedPdfUploads(
  app,
  { auth, customer, fileStorage, maxUploadBytes },
) {
  const root = "/api/uploads/chunked";
  const requestSchema = z
    .object({
      name: z
        .string()
        .trim()
        .min(5)
        .max(255)
        .regex(supportedExtension),
      size: z.number().int().min(1).max(maxUploadBytes),
    })
    .strict();
  const rawPart = express.raw({
    type: "application/octet-stream",
    limit: partBytes,
    inflate: false,
  });

  function scope(req) {
    if (!/^[a-f\d]{24}$/i.test(req.params.id))
      throw fail(404, "File upload not found.");
    return { _id: req.params.id, owner: req.user.id };
  }

  async function sessionFor(filter) {
    const session = await PdfUploadSession.findOne({
      ...filter,
      expiresAt: { $gt: new Date() },
    });
    if (!session)
      throw fail(
        404,
        "This upload expired. Select the file and try again.",
      );
    return session;
  }

  app.post(root, auth, customer, async (req, res) => {
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success)
      throw fail(
        400,
        `${supportedFiles} Files can be up to ${maxUploadBytes / 1024 / 1024} MB.`,
      );
    const session = await PdfUploadSession.create({
      ...parsed.data,
      owner: req.user.id,
      expiresAt: new Date(Date.now() + sessionLifetimeMs),
    });
    res.status(201).json({ id: session.id, partBytes });
  });

  app.put(
    `${root}/:id/parts/:index`,
    auth,
    customer,
    rawPart,
    async (req, res) => {
      const filter = scope(req);
      const session = await sessionFor(filter);
      const index = /^\d{1,3}$/.test(req.params.index)
        ? Number(req.params.index)
        : -1;
      const expected = Math.min(partBytes, session.size - index * partBytes);
      if (
        index < 0 ||
        expected <= 0 ||
        !Buffer.isBuffer(req.body) ||
        req.body.length !== expected
      )
        throw fail(400, "The file part has the wrong size or position.");
      if (await Upload.exists(filter)) return res.json({ ok: true });
      const _id = `${session.id}:${index}`;
      const digest = createHash("sha256").update(req.body).digest("hex");
      try {
        const result = await PdfUploadPart.updateOne(
          { _id },
          {
            $setOnInsert: {
              session: session._id,
              index,
              data: req.body,
              digest,
              expiresAt: session.expiresAt,
            },
          },
          { upsert: true },
        );
        if (result.upsertedCount) return res.json({ ok: true });
      } catch (error) {
        if (error.code !== 11000) throw error;
      }
      const previous = await PdfUploadPart.findById(_id).select("digest");
      if (previous?.digest !== digest && !(await Upload.exists(filter)))
        throw fail(
          409,
          "This file part was already received with different data.",
        );
      res.json({ ok: true });
    },
  );

  app.post(`${root}/:id/complete`, auth, customer, async (req, res) => {
    const filter = scope(req);
    const existing = await Upload.findOne(filter);
    if (existing) return res.json(uploadSummary(existing));
    const session = await sessionFor(filter);
    const parts = await PdfUploadPart.find({ session: session._id })
      .select("data index")
      .sort({ index: 1 });
    if (parts.length !== Math.ceil(session.size / partBytes)) {
      const completed = await Upload.findOne(filter);
      if (completed) return res.json(uploadSummary(completed));
      throw fail(
        409,
        "The upload is incomplete. Retry the remaining parts.",
      );
    }
    const original = Buffer.concat(parts.map(({ data }) => data));
    if (original.length !== session.size)
      throw fail(400, "The upload has the wrong size.");
    const { bytes, name, pages, printName, digest } = await preparePrintFile(session.name, original);
    const location = await fileStorage.put(bytes);
    let uploaded;
    try {
      uploaded = await Upload.create({
        ...filter,
        name,
        printName,
        digest,
        size: session.size,
        path: location,
        pages,
      });
    } catch (error) {
      await fileStorage.remove(location).catch(() => {});
      if (error.code === 11000) {
        const completed = await Upload.findOne(filter);
        if (completed) return res.json(uploadSummary(completed));
      }
      throw error;
    }
    await PdfUploadPart.deleteMany({ session: session._id }).catch(() => {});
    res.status(201).json(uploadSummary(uploaded));
  });
}
