import { CommissionDueDate, CommissionEntry, Order, Shop, Upload, User } from "./models.js";
import { Message } from "./messages.js";
import { deletePdfUploadSessions } from "./pdf-uploads.js";

export async function removeShop(shopId, adminId, fileStorage) {
  // Hide the shop first and keep its record until cleanup succeeds so deletion can be retried.
  await Shop.updateOne(
    { _id: shopId, deletedAt: null },
    {
      $set: { deletedAt: new Date(), deletedBy: adminId, open: false },
      $inc: { __v: 1 },
    },
  );
  const shop = await Shop.findById(shopId)
    .select("documents ownerIdPhotos photos.path gcashQr")
    .lean();
  if (!shop) return;

  const [orderFiles, orderQrPaths] = await Promise.all([
    Order.distinct("files.upload", { shop: shopId }),
    Order.distinct("gcashQr.path", { shop: shopId }),
  ]);
  const sharedFiles = new Set((await Order.distinct("files.upload", {
    shop: { $ne: shop._id },
    "files.upload": { $in: orderFiles },
  })).map(String));
  const uploads = await Upload.find({
    _id: { $in: orderFiles.filter((id) => !sharedFiles.has(String(id))) },
  }).select("path").lean();

  const paths = new Set([
    ...(shop.documents ?? []).map((file) => file.path),
    ...(shop.ownerIdPhotos ?? []).map((file) => file.path),
    ...(shop.photos ?? []).map((file) => file.path),
    shop.gcashQr?.path,
    ...orderQrPaths,
    ...uploads.map((file) => file.path),
  ].filter(Boolean));
  for (const path of paths) {
    try {
      await fileStorage.remove(path);
    } catch (error) {
      if (error.code !== "ENOENT" &&
          !(error.name === "MongoRuntimeError" && error.message.startsWith("File not found for id ")))
        throw error;
    }
  }

  const uploadIds = uploads.map((file) => file._id);
  if (uploadIds.length) {
    await deletePdfUploadSessions(uploadIds);
    await Upload.deleteMany({ _id: { $in: uploadIds } });
  }
  await Promise.all([
    Order.deleteMany({ shop: shopId }),
    Message.deleteMany({ shop: shopId }),
    CommissionEntry.deleteMany({ shop: shopId }),
    CommissionDueDate.deleteMany({ _id: { $regex: `^${shop._id}:` } }),
    User.updateMany({ savedShops: shop._id }, { $pull: { savedShops: shop._id } }),
  ]);
  await Shop.deleteOne({ _id: shopId });
}
