import * as pdfjs from "../pdfeditor/vendor/pdf.min.mjs?v=522ad2c8";
import {
  PDFDocument, fill, popGraphicsState, pushGraphicsState, rectangle, setFillingRgbColor,
} from "../pdfeditor/vendor/pdf-lib.esm.js?v=c1879c6d";
import { embedTextPng } from "../pdfeditor/text-image.mjs?v=f9bb024f";
import { barcodeBars, BARCODE_BOX, PT_PER_MM } from "./postal.mjs?v=72f29c69";
import { paintText, PDF_LIMIT, TEXT_KEYS } from "./layout.mjs?v=0e1215dc";

const vendor = new URL("../pdfeditor/vendor/", import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdf.worker.min.mjs", vendor).href;
let cmapBundle;

class LocalPdfAssets {
  async fetch({ kind, filename }) {
    if (kind === "wasmUrl" && ["openjpeg.wasm", "jbig2.wasm"].includes(filename)) {
      const response = await fetch(new URL("wasm/" + filename, vendor));
      if (!response.ok) throw new Error("PDFの画像用ファイルを読み込めません。");
      return new Uint8Array(await response.arrayBuffer());
    }
    if (kind !== "cMapUrl" || !/^[A-Za-z0-9_-]+$/.test(filename)) {
      throw new Error("PDFの補助データの指定が正しくありません。");
    }
    if (!cmapBundle) {
      cmapBundle = fetch(new URL("cmaps.bundle.json.gz", vendor)).then((response) => {
        if (!response.ok || !response.body) throw new Error("PDFの文字表示用ファイルを読み込めません。");
        return new Response(response.body.pipeThrough(new DecompressionStream("gzip"))).json();
      }).catch((error) => {
        cmapBundle = undefined;
        throw error;
      });
    }
    const bundle = await cmapBundle;
    if (!Object.hasOwn(bundle, filename)) throw new Error("PDFで使う文字表示用データがありません。");
    return new TextEncoder().encode(bundle[filename]);
  }
}

export async function openBackground(bytes) {
  if (bytes.length > PDF_LIMIT) throw new Error("帳票PDFは16 MB以内にしてください。");
  let outputSource;
  try {
    outputSource = await PDFDocument.load(bytes, { updateMetadata: false });
  } catch {
    throw new Error("PDFを読み取れません。パスワードが設定されていない帳票PDFを選んでください。");
  }
  if (outputSource.getPageCount() !== 1) throw new Error("1ページの帳票PDFを選んでください。");
  const sourcePage = outputSource.getPage(0);
  const task = pdfjs.getDocument({
    data: bytes.slice(), stopAtErrors: true, useWorkerFetch: false, isEvalSupported: false,
    cMapUrl: vendor.href, cMapPacked: false, BinaryDataFactory: LocalPdfAssets,
    wasmUrl: new URL("wasm/", vendor).href, useWasm: true,
  });
  try {
    const document = await task.promise;
    const page = await document.getPage(1);
    if (page.rotate !== 0 || page.userUnit !== 1) {
      throw new Error("帳票の向きと用紙寸法をPDFに確定してから読み込んでください。");
    }
    const [x, y, right, top] = page.view;
    const size = { width: right - x, height: top - y };
    if (size.width < BARCODE_BOX.width || size.height < BARCODE_BOX.height + 12 * PT_PER_MM ||
        size.width > 2000 || size.height > 2000) {
      throw new Error("バーコードを配置できる標準的な用紙の帳票を選んでください。");
    }
    const image = window.document.createElement("canvas");
    const viewport = page.getViewport({ scale: Math.min(2, 1600 / Math.max(size.width, size.height)) });
    image.width = Math.ceil(viewport.width);
    image.height = Math.ceil(viewport.height);
    const context = image.getContext("2d", { willReadFrequently: true });
    await page.render({ canvasContext: context, viewport, annotationMode: pdfjs.AnnotationMode.DISABLE }).promise;
    return { image, outputSource, sourcePage, size, bounds: { left: x, bottom: y, right, top } };
  } finally {
    await task.destroy();
  }
}

export function barcodeAreaHasInk({ image, size }, box) {
  const scaleX = image.width / size.width;
  const scaleY = image.height / size.height;
  const x = Math.floor(box.x * scaleX);
  const y = Math.floor(box.y * scaleY);
  const width = Math.ceil((box.x + box.width) * scaleX) - x;
  const height = Math.ceil((box.y + box.height) * scaleY) - y;
  const pixels = image.getContext("2d").getImageData(x, y, width, height).data;
  // Allow a light paper tint. Reject the surrounding guide area too.
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] > 128 && pixels[index] + pixels[index + 1] + pixels[index + 2] < 585) return true;
  }
  return false;
}

const rasterScale = 4;
const rasterPadding = 1;

export async function composePdf(background, fields, records, updateProgress) {
  const { sourcePage, size, bounds } = background;
  const pdf = await PDFDocument.create();
  pdf.setTitle("かんたん差し込み印刷");
  const form = sourcePage.node.Contents() ? await pdf.embedPage(sourcePage, bounds) : null;
  const textRaster = document.createElement("canvas");
  const images = new Map();
  for (const [index, record] of records.entries()) {
    const page = pdf.addPage([size.width, size.height]);
    if (form) page.drawPage(form, { x: 0, y: 0, width: size.width, height: size.height });
    for (const key of TEXT_KEYS) {
      const prepared = record.text[key];
      const field = fields[key];
      // Each field has a fixed style for the entire export.
      const cacheKey = JSON.stringify([key, prepared.lines]);
      let item = images.get(cacheKey);
      if (!item) {
        textRaster.width = Math.ceil((prepared.width + 2 * rasterPadding) * rasterScale);
        textRaster.height = Math.ceil((prepared.height + 2 * rasterPadding) * rasterScale);
        const ctx = textRaster.getContext("2d");
        ctx.scale(rasterScale, rasterScale);
        paintText(ctx, prepared, rasterPadding, rasterPadding);
        const image = await embedTextPng(pdf, textRaster.toDataURL("image/png"), false);
        await image.embed();
        item = { image, width: textRaster.width / rasterScale, height: textRaster.height / rasterScale };
        images.set(cacheKey, item);
      }
      page.drawImage(item.image, {
        x: field.x + prepared.left - rasterPadding, y: size.height - field.y - item.height + rasterPadding,
        width: item.width, height: item.height,
      });
    }
    const field = fields.barcode;
    const bars = barcodeBars(record.symbols).map((bar) => rectangle(
      field.x + bar.x, size.height - field.y - bar.y - bar.height, bar.width, bar.height,
    ));
    page.pushOperators(pushGraphicsState(), setFillingRgbColor(0, 0, 0), ...bars, fill(), popGraphicsState());
    if ((index + 1) % 20 === 0 || index === records.length - 1) {
      updateProgress(index + 1, records.length);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }
  return pdf.save();
}
