import type { Account, Shop } from "./types";

export type OwnerValues = {
  name: string;
  representative: string;
  address: string;
  contact: string;
  email: string;
  hours: string;
  mono: string;
  color: string;
  colorMax: string;
  open: boolean;
  latitude: string;
  longitude: string;
  gcashName: string;
  gcashMobile: string;
};
export type OwnerForm = {
  shopId: string;
  version: number;
  baseline: OwnerValues;
  values: OwnerValues;
  conflict: boolean;
};
export function ownerSnapshot(shop: Shop | null, user: Account): OwnerForm {
  const values = {
    name: shop?.name || "",
    representative: shop?.representative || user.name,
    address: shop?.address || "",
    contact: shop?.contact || user.phone || "",
    email: shop?.email || user.email,
    hours: shop?.hours || "8:00 AM – 6:00 PM",
    mono: String(shop?.monoRate ?? 2),
    color: String(shop?.colorRate ?? 8),
    colorMax: String(shop?.colorRateMax ?? ""),
    open: Boolean(shop?.open && shop.acceptsGcash),
    latitude: String(shop?.coordinates?.latitude ?? ""),
    longitude: String(shop?.coordinates?.longitude ?? ""),
    gcashName: shop?.gcashRecipient?.name ?? "",
    gcashMobile: shop?.gcashRecipient?.mobile ?? "",
  };
  return {
    shopId: shop?._id || "",
    version: shop?.__v || 0,
    baseline: values,
    values,
    conflict: false,
  };
}
export const ownerDirty = (form: OwnerForm) =>
  JSON.stringify(form.values) !== JSON.stringify(form.baseline);
export function latestWorkspace(current: Shop | null, incoming: Shop | null) {
  if (
    current &&
    incoming &&
    current._id === incoming._id &&
    (incoming.__v || 0) < (current.__v || 0)
  )
    return current;
  return incoming;
}
export function reconcileOwnerForm(
  form: OwnerForm,
  remote: OwnerForm,
): OwnerForm {
  if (form.shopId !== remote.shopId) return remote;
  if (remote.version < form.version) return form;
  const same =
    JSON.stringify(remote.baseline) === JSON.stringify(form.baseline);
  if (same)
    return remote.version === form.version
      ? form
      : { ...form, version: remote.version };
  if (!ownerDirty(form)) return remote;
  // Keep local edits, but do not let them overwrite another session's changes.
  return form.conflict ? form : { ...form, conflict: true };
}
export const registrationSteps = [
  "01 Business details",
  "02 ID & GCash QR",
  "03 Review & submit",
] as const;
export type RegistrationStep = (typeof registrationSteps)[number];
export const ownerIdSides = ["front", "back"] as const;
export const hasOwnerIdPhotos = (shop?: Shop | null) =>
  ownerIdSides.every((side) =>
    shop?.ownerIdPhotos?.some((photo) => photo.side === side),
  );
export async function prepareRegistrationStep(
  target: RegistrationStep,
  save: () => Promise<Shop>,
): Promise<RegistrationStep> {
  if (target === registrationSteps[0]) return target;
  const shop = await save();
  if (target === registrationSteps[2] && !hasOwnerIdPhotos(shop))
    throw Object.assign(
      new Error(
        "Upload the front and back of the same valid owner ID before review.",
      ),
      { code: "MISSING_OWNER_ID_PHOTOS" },
    );
  if (target === registrationSteps[2] && !shop.gcashQr)
    throw Object.assign(new Error("Upload your GCash business QR before review."), { code: "MISSING_GCASH_QR" });
  return target;
}
