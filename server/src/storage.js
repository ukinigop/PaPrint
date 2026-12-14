import mongoose from "mongoose";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile, readFile, unlink } from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";
import { finished, pipeline } from "node:stream/promises";

export function diskStorage(directory) {
  return {
    async put(buffer, contentType = "application/pdf") {
      await mkdir(directory, { recursive: true });
      const extension = contentType === "image/jpeg" ? "jpg" : "pdf";
      const location = path.join(directory, `${randomUUID()}.${extension}`);
      await writeFile(location, buffer);
      return location;
    },
    read: (location) => readFile(location),
    openReadStream: (location) => createReadStream(location),
    remove: (location) => unlink(location),
  };
}

// Durable private storage; never expose a public document URL.
export function gridFsStorage() {
  const bucket = () =>
    new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
      bucketName: "printFiles",
    });
  return {
    async put(buffer, contentType = "application/pdf") {
      const extension = contentType === "image/jpeg" ? "jpg" : "pdf";
      const stream = bucket().openUploadStream(`${randomUUID()}.${extension}`, {
        metadata: { contentType },
      });
      stream.end(buffer);
      try {
        await finished(stream);
      } catch (error) {
        await bucket()
          .delete(stream.id)
          .catch(() => {});
        throw error;
      }
      return String(stream.id);
    },
    async read(id) {
      const chunks = [];
      for await (const chunk of bucket().openDownloadStream(
        new mongoose.Types.ObjectId(id),
      ))
        chunks.push(chunk);
      return Buffer.concat(chunks);
    },
    openReadStream: (id) =>
      bucket().openDownloadStream(new mongoose.Types.ObjectId(id)),
    remove: (id) => bucket().delete(new mongoose.Types.ObjectId(id)),
  };
}

export async function sendPrivatePdf(
  res,
  storage,
  file,
  disposition = "attachment",
) {
  res
    .type("pdf")
    .set("Cache-Control", "private, no-store")
    .set(
      "Content-Disposition",
      `${disposition}; filename*=UTF-8''${encodeURIComponent(file.printName || file.name)}`,
    );
  await pipeline(storage.openReadStream(file.path), res);
}
