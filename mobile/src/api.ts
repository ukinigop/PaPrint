import AsyncStorage from "@react-native-async-storage/async-storage";
import { Platform } from "react-native";
import type { DocumentPickerAsset } from "expo-document-picker";
import type { PrintFile, Account } from "./types";
import { createSessionScope, StaleSessionError } from "./customerFlow";
const sessions = createSessionScope();
export const captureSession = sessions.capture;
function requireCurrent(current: () => boolean) {
  if (!current()) throw new StaleSessionError();
}
// Serialize credential writes so a slow removal cannot erase a newer login.
let credentialWrite = Promise.resolve();
function persistToken(value: string | null) {
  const write = async () => {
    if (Platform.OS === "web") {
      if (value === null) await AsyncStorage.removeItem("paprint.accountToken");
      else await AsyncStorage.setItem("paprint.accountToken", value);
    } else {
      const storage = await import("expo-secure-store");
      if (value === null) await storage.deleteItemAsync("paprint.accountToken");
      else await storage.setItemAsync("paprint.accountToken", value);
    }
  };
  credentialWrite = credentialWrite.catch(() => {}).then(write);
  return credentialWrite;
}
export const baseUrl = (
  process.env.EXPO_PUBLIC_API_URL ||
  (Platform.OS === "web" &&
  typeof window !== "undefined" &&
  (window.location.port === "8083" ||
    !["localhost", "127.0.0.1"].includes(window.location.hostname))
    ? window.location.origin
    : "http://localhost:4000")
).replace(/\/+$/, "");
let token = "";
let accountSession = false;
let expired: (() => void) | undefined;
export function onSessionExpired(listener: () => void) {
  expired = listener;
  return () => {
    if (expired === listener) expired = undefined;
  };
}
async function savedAccountToken() {
  if (Platform.OS === "web")
    return AsyncStorage.getItem("paprint.accountToken");
  return (await import("expo-secure-store")).getItemAsync(
    "paprint.accountToken",
  );
}
export async function acceptAccount(result: { token: string; user: Account }) {
  sessions.invalidate();
  const current = captureSession();
  token = result.token;
  accountSession = true;
  await persistToken(result.token);
  requireCurrent(current);
  return result.user;
}
export async function clearAccount() {
  sessions.invalidate();
  token = "";
  accountSession = false;
  await persistToken(null);
}
export async function restoreAccount() {
  await initialize();
  return accountSession ? request<Account>("/auth/me") : null;
}
type AccountResult = { token: string; user: Account };
export async function finishGoogleSignIn(ticket?: string, verifier?: string) {
  const result = await request<AccountResult>("/auth/google/session", {
    method: "POST",
    credentials: "include",
    body: JSON.stringify({ ticket, verifier }),
  });
  return acceptAccount(result);
}
export async function signOut() {
  const previousToken = token;
  // Stop old requests immediately; revoke using the captured credentials.
  const clearing = clearAccount();
  const current = captureSession();
  await clearing;
  requireCurrent(current);
  if (previousToken) {
    await request("/device", { method: "DELETE" }, previousToken);
    requireCurrent(current);
    await request("/auth/logout", { method: "POST" }, previousToken);
  }
}
export async function initialize() {
  const current = captureSession();
  const stored = await AsyncStorage.multiGet([
    "paprint.api",
    "paprint.session",
  ]);
  const accountToken = await savedAccountToken();
  requireCurrent(current);
  const previousServer = stored[0][1];
  if (previousServer && previousServer.replace(/\/+$/, "") !== baseUrl) {
    await clearAccount();
    await AsyncStorage.removeItem("paprint.session");
    await AsyncStorage.removeItem("paprint.api");
    return;
  }
  token = stored[1][1] || "";
  accountSession = !!accountToken;
  if (accountToken) token = accountToken;
}
export async function request<T>(
  route: string,
  options: RequestInit = {},
  shopToken?: string,
): Promise<T> {
  const current = captureSession();
  const requestToken = shopToken || token;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const send = Platform.OS !== "web" && options.body instanceof ArrayBuffer
      ? (await import("expo/fetch")).fetch
      : fetch;
    requireCurrent(current);
    const response = await send(`${baseUrl}/api${route}`, {
      ...options,
      signal: controller.signal,
      headers: {
        ...(options.body instanceof FormData
          ? {}
          : { "Content-Type": "application/json" }),
        Authorization: `Bearer ${requestToken}`,
        ...options.headers,
      },
    });
    const data = await response.json().catch(() => {
      throw new Error("PaPrint returned an unreadable response. Please retry.");
    });
    requireCurrent(current);
    if (!response.ok) {
      if (
        response.status === 401 &&
        accountSession &&
        requestToken === token &&
        !shopToken
      ) {
        const clearing = clearAccount();
        expired?.();
        await clearing;
      }
      throw Object.assign(new Error(data.message || "Request failed."), {
        status: response.status,
        code: data.code,
        amount: data.amount,
        amountMax: data.amountMax,
        pages: data.pages,
      });
    }
    return data;
  } catch (error) {
    requireCurrent(current);
    if (
      error instanceof TypeError ||
      (error instanceof Error && error.name === "AbortError")
    )
      throw new Error(
        "Cannot reach PaPrint. Check your server address and Wi-Fi connection.",
      );
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
export async function ensureSession() {
  if (accountSession) return;
  const session = await request<{ token: string }>("/session", {
    method: "POST",
  });
  token = session.token;
  await AsyncStorage.setItem("paprint.session", token);
}
export async function uploadFiles<T = PrintFile[]>(
  assets: Pick<DocumentPickerAsset, "uri" | "name" | "file">[],
  route = "/uploads",
): Promise<T> {
  const current = captureSession();
  const form = new FormData();
  for (const asset of assets) {
    if (Platform.OS === "web")
      form.append(
        "files",
        asset.file || (await (await fetch(asset.uri)).blob()),
        asset.name,
      );
    else {
      const { File } = await import("expo-file-system");
      // Expo's fetch accepts real File/Blob parts, not legacy { uri } objects.
      form.append("files", new File(asset.uri), asset.name);
    }
  }
  requireCurrent(current);
  return request(route, { method: "POST", body: form });
}

type PdfTransfer = { id: string; partBytes: number; nextPart: number; isCurrent: () => boolean };
const pdfTransfers = new WeakMap<DocumentPickerAsset, PdfTransfer>();

async function retryPdfRequest<T>(send: () => Promise<T>, current: () => boolean) {
  try {
    return await send();
  } catch (error) {
    requireCurrent(current);
    const status = (error as { status?: number }).status;
    if (status && status < 500) throw error;
    return send();
  }
}

export async function uploadPrintPdf(
  asset: DocumentPickerAsset,
  directLimit: number,
  onProgress: (percent: number) => void,
): Promise<PrintFile[]> {
  const current = captureSession();
  if (asset.size != null && asset.size < directLimit) return uploadFiles([asset]);
  const nativeFile = Platform.OS !== "web" ? new (await import("expo-file-system")).File(asset.uri) : null;
  const webFile = Platform.OS === "web" ? asset.file ?? await (await fetch(asset.uri)).blob() : null;
  const size = webFile?.size ?? nativeFile?.size ?? 0;
  requireCurrent(current);
  if (size < directLimit) return uploadFiles([asset]);

  let transfer = pdfTransfers.get(asset);
  if (!transfer?.isCurrent()) {
    const started = await request<{ id: string; partBytes: number }>("/uploads/chunked", {
      method: "POST",
      body: JSON.stringify({ name: asset.name, size }),
    });
    transfer = { ...started, nextPart: 0, isCurrent: current };
    pdfTransfers.set(asset, transfer);
  }

  const root = `/uploads/chunked/${encodeURIComponent(transfer.id)}`;
  const partSize = transfer.partBytes;
  const handle = nativeFile?.open();
  try {
    if (handle) handle.offset = transfer.nextPart * partSize;
    for (let start = transfer.nextPart * partSize; start < size; start += partSize) {
      requireCurrent(current);
      const end = Math.min(start + partSize, size);
      const body = handle
        ? handle.readBytes(end - start).buffer
        : await webFile!.slice(start, end).arrayBuffer();
      requireCurrent(current);
      await retryPdfRequest(() => request(`${root}/parts/${start / partSize}`, {
        method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body,
      }), current);
      transfer.nextPart++;
      onProgress(Math.round(end * 100 / size));
    }
    const uploaded = await retryPdfRequest(() => request<PrintFile>(`${root}/complete`, { method: "POST" }), current);
    pdfTransfers.delete(asset);
    return [uploaded];
  } catch (error) {
    if ((error as { status?: number }).status === 404) pdfTransfers.delete(asset);
    throw error;
  } finally {
    handle?.close();
  }
}
export function privateImageSource(route: string) {
  return { uri: `${baseUrl}/api${route}`, headers: { Authorization: `Bearer ${token}` } };
}

export function shopPhotoUrl(shopId: string, photoId: string) {
  return `${baseUrl}/api/shops/${encodeURIComponent(shopId)}/photos/${encodeURIComponent(photoId)}`;
}
export async function openPrintFile(
  orderId: string,
  fileId: string,
  shopToken = "",
  workspace = false,
) {
  return openPrivatePdf(
    `${workspace ? "/workspace" : ""}/orders/${orderId}/files/${fileId}`,
    fileId,
    shopToken,
  );
}
// Fetch through the existing owner-authorized route. Credentials never enter a PDF URL.
export async function loadOwnerPrintPdf(orderId: string, fileId: string) {
  return loadPrivatePdf(
    `/workspace/orders/${encodeURIComponent(orderId)}/files/${encodeURIComponent(fileId)}`,
  );
}
export async function loadUploadPreview(fileId: string) {
  return loadPrivatePdf(`/uploads/${encodeURIComponent(fileId)}/preview`);
}
async function loadPrivatePdf(route: string) {
  const current = captureSession();
  const requestToken = token;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(`${baseUrl}/api${route}`, {
      headers: { Authorization: `Bearer ${requestToken}` },
      signal: controller.signal,
    });
    requireCurrent(current);
    if (!response.ok) {
      if (response.status === 401 && accountSession && requestToken === token) {
        const clearing = clearAccount();
        expired?.();
        await clearing;
        requireCurrent(current);
      }
      const data = await response.json().catch(() => ({}));
      throw new Error(data.message || "Could not load this PDF. Please retry.");
    }
    const blob = await response.blob();
    const signature = await blob.slice(0, 5).text();
    requireCurrent(current);
    if (blob.type.split(";")[0] !== "application/pdf" || signature !== "%PDF-")
      throw new Error(
        "This response is not a PDF. Please retry or download the original file.",
      );
    return blob;
  } catch (error) {
    requireCurrent(current);
    if (
      error instanceof TypeError ||
      (error instanceof Error && error.name === "AbortError")
    )
      throw new Error("Cannot load the PDF. Check your connection and retry.");
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
export async function openPrivatePdf(
  route: string,
  fileId: string,
  shopToken = "",
) {
  return downloadPrivateFile(route, `paprint-${fileId}.pdf`, "application/pdf", "com.adobe.pdf", shopToken);
}

export async function saveGcashQr(orderId: string) {
  return downloadPrivateFile(`/orders/${encodeURIComponent(orderId)}/gcash-qr?download=1`, "paprint-gcash-qr.jpg", "image/jpeg", "public.jpeg");
}

async function downloadPrivateFile(route: string, filename: string, mimeType: string, uti: string, shopToken = "") {
  const current = captureSession();
  const downloadToken = shopToken || token;
  const url = `${baseUrl}/api${route}`;
  if (Platform.OS === "web") {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${downloadToken}` },
    });
    if (!response.ok) throw new Error("Could not download this document.");
    const blob = await response.blob();
    requireCurrent(current);
    const blobUrl = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  } else {
    const { File, Paths } = await import("expo-file-system");
    const Sharing = await import("expo-sharing");
    requireCurrent(current);
    const file = await File.downloadFileAsync(
      url,
      new File(Paths.cache, filename),
      {
        headers: { Authorization: `Bearer ${downloadToken}` },
        idempotent: true,
      },
    );
    requireCurrent(current);
    if (await Sharing.isAvailableAsync()) {
      requireCurrent(current);
      await Sharing.shareAsync(file.uri, {
        mimeType,
        UTI: uti,
      });
    } else throw new Error("File sharing is unavailable on this device.");
  }
}
