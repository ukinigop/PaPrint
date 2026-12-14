import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const require = createRequire(import.meta.url);
const mobileRequire = createRequire(
  new URL("../../mobile/package.json", import.meta.url),
);
const pdfRoot = path.dirname(require.resolve("pdfjs-dist/package.json"));

export function requiresPreviewOnly(order) {
  return order.status === "Awaiting quote" || order.status === "Awaiting payment" ||
    (order.paymentMethod === "gcash" && order.paymentStatus !== "paid");
}

// Render only the requested page. Never send PDF bytes to an unpaid shop.
export async function renderQuotePage(bytes, number) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({
    data: new Uint8Array(bytes),
    isEvalSupported: false,
    useWasm: false,
    maxImageSize: 40_000_000,
    standardFontDataUrl: path.join(pdfRoot, "standard_fonts") + "/",
    cMapUrl: path.join(pdfRoot, "cmaps") + "/",
    cMapPacked: true,
  });
  try {
    const document = await task.promise;
    const page = await document.getPage(number);
    const natural = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({
      scale: 1440 / Math.max(natural.width, natural.height),
    });
    const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
    const target = document.canvasFactory.create(width, height);
    try {
      await page.render({ canvasContext: target.context, viewport }).promise;
      const jpeg = target.canvas.toBuffer("image/jpeg", 82);
      return { width, height, uri: "data:image/jpeg;base64," + jpeg.toString("base64") };
    } finally {
      document.canvasFactory.destroy(target);
    }
  } finally {
    await task.destroy();
  }
}

export function installPdfPreview(app) {
  app.get("/api/pdf-preview/assets/:name", async (req, res) => {
    const files = {
      "pdf.mjs": path.join(pdfRoot, "legacy/build/pdf.mjs"),
      "pdf.worker.mjs": path.join(pdfRoot, "legacy/build/pdf.worker.mjs"),
      "body.ttf": mobileRequire.resolve(
        "@expo-google-fonts/manrope/500Medium/Manrope_500Medium.ttf",
      ),
      "title.ttf": mobileRequire.resolve(
        "@expo-google-fonts/manrope/700Bold/Manrope_700Bold.ttf",
      ),
      "client.js": fileURLToPath(
        new URL("./pdf-preview-client.js", import.meta.url),
      ),
    };
    if (!Object.hasOwn(files, req.params.name)) return res.sendStatus(404);
    res
      .type(req.params.name.endsWith(".ttf") ? "font/ttf" : "js")
      .send(await readFile(files[req.params.name]));
  });
  app.get("/api/pdf-preview/resources/:folder/:name", async (req, res) => {
    const { folder, name } = req.params;
    if (
      !["cmaps", "standard_fonts"].includes(folder) ||
      !/^[\w.-]+\.(bcmap|pfb|ttf)$/.test(name)
    )
      return res.sendStatus(404);
    try {
      res
        .type("application/octet-stream")
        .send(await readFile(path.join(pdfRoot, folder, name)));
    } catch (error) {
      if (error.code === "ENOENT") return res.sendStatus(404);
      throw error;
    }
  });
  app.get("/api/pdf-preview", (req, res) => {
    res.set("Cache-Control", "no-store");
    res.set(
      "Content-Security-Policy",
      "default-src 'none'; script-src 'self'; worker-src 'self' blob:; connect-src 'self'; style-src 'unsafe-inline'; font-src 'self' blob:; img-src 'self' data: blob:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
    );
    res.type("html")
      .send(`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>PDF preview</title><style>
      @font-face{font-family:Manrope;src:url('/api/pdf-preview/assets/body.ttf') format('truetype');font-weight:500;font-display:swap}
      @font-face{font-family:Manrope;src:url('/api/pdf-preview/assets/title.ttf') format('truetype');font-weight:700;font-display:swap}
      *{box-sizing:border-box}html,body{margin:0;height:100%;color:#192c25;background:#f8f7f1;font:500 13px/1.4 Manrope,system-ui,sans-serif}
      body{display:flex;flex-direction:column;gap:14px;padding:8px}
      header{order:2;flex:none;display:grid;grid-template-columns:44px minmax(0,1fr) 44px 44px 44px;align-items:center;gap:4px;padding:8px;border:1px solid #d6dbcf;border-radius:14px;background:#fffefa}
      #number{text-align:center;font-weight:700;color:#184936;font-size:12px;padding:0 2px}
      button{font:500 24px/1 Manrope,system-ui;color:#184936;background:#fffefa;border:1px solid #a2ae9f;border-radius:9px;min-width:44px;min-height:44px;cursor:pointer;touch-action:manipulation}
      button#in{background:#eaf0e4}button:enabled:hover,button:enabled:active{background:#d8e8d3}button:focus-visible{outline:2px solid #184936;outline-offset:2px}button:disabled{color:#a2b1b6;box-shadow:none;cursor:default;opacity:.65}
      #status{order:1;flex:none;text-align:center;padding:10px;color:#59675d}#status[hidden]{display:none}
      #pages{order:0;flex:1;min-height:0;overflow:auto;padding:12px;border:1px solid #d6dbcf;border-radius:14px;background:#e8ebe2;overscroll-behavior:contain}
      canvas{display:block;margin:auto;background:white;border-radius:3px;box-shadow:0 4px 14px #233e481c}
    </style></head><body><header><button id="previous" disabled aria-label="Previous page">‹</button><span id="number" aria-live="polite">PDF preview</span><button id="next" disabled aria-label="Next page">›</button><button id="out" disabled aria-label="Zoom out">−</button><button id="in" disabled aria-label="Zoom in">+</button></header><div id="status" role="status">Loading preview…</div><main id="pages"><canvas aria-label="PDF page"></canvas></main><script type="module" src="/api/pdf-preview/assets/client.js"></script></body></html>`);
  });
}
