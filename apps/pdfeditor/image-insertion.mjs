export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
export const MAX_TOTAL_IMAGE_BYTES = 100 * 1024 * 1024;
export const MAX_IMAGE_PIXELS = 16_000_000;
export const MAX_IMAGE_EDGE = 8192;

export function checkImageSize(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 ||
      width > MAX_IMAGE_EDGE || height > MAX_IMAGE_EDGE || width * height > MAX_IMAGE_PIXELS)
    throw new Error("画像は各辺8192px以下・1600万画素以下にしてください。");
}

// Check dimensions before the browser allocates a decoded raster. File extensions
// and MIME types alone cannot establish the format or the memory needed to decode it.
export function imageMetadata(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const png = [137, 80, 78, 71, 13, 10, 26, 10];
  let mime, width, height;
  if (bytes.length >= 33 && png.every((b, i) => bytes[i] === b) &&
      view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452) {
    mime = "image/png";
    width = view.getUint32(16); height = view.getUint32(20);
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    mime = "image/jpeg";
    let pos = 2;
    while (pos + 3 < bytes.length) {
      if (bytes[pos++] !== 0xff) break;
      while (bytes[pos] === 0xff) pos++;
      const marker = bytes[pos++];
      if (marker === 0xda || marker === 0xd9) break;
      if (marker === 0x01 || marker >= 0xd0 && marker <= 0xd7) continue;
      if (pos + 2 > bytes.length) break;
      const length = view.getUint16(pos);
      if (length < 2 || pos + length > bytes.length) break;
      if ([0xc0, 0xc1, 0xc2].includes(marker) && length >= 8) {
        height = view.getUint16(pos + 3); width = view.getUint16(pos + 5);
        break;
      }
      pos += length;
    }
  }
  if (!mime || !width || !height) throw new Error("有効なPNG・JPEG画像を選択してください。");
  checkImageSize(width, height);
  return { mime, width, height };
}

/*
 * 配布用のPDFへ埋め込む前に、JPEGから画像の表示に使わない付加情報を取り除きます（Issue #535 PDF-03）。
 * 撮影者・位置情報（Exif・XMP）、IPTC、コメント、JFIFの縮小画像などは削除し、
 * 色の再現に使うICCプロファイル（APP2）とAdobeの色変換情報（APP14）だけを残します。
 * ICCは、連番がそろい、つないだプロファイルのヘッダー（宣言サイズ・acsp）が正しいときだけ残し、
 * APP14は定義された12バイトだけを書き直して残します。
 * プログレッシブJPEGのスキャンの間にある付加情報もEOIまでたどって除き、EOIの後ろのデータは出力しません。
 * 圧縮画像データはそのまま使うため、画質は変わりません。
 */
export function stripJpegMetadata(bytes) {
  const invalid = () => new Error("挿入画像（JPEG）の形式を確認できなかったため、保存を中止しました。その画像を削除し、挿入し直してから保存してください。");
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw invalid();
  const iccLabel = [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0x00];
  const adobeLabel = [0x41, 0x64, 0x6f, 0x62, 0x65];
  const ADOBE_LENGTH = 12; // "Adobe"・版・フラグ2つ・色変換の種類
  const startsWith = (offset, label) => label.every((value, i) => bytes[offset + i] === value);
  const parts = [bytes.subarray(0, 2)];
  const iccChunks = [];
  let pos = 2, scanned = false;
  while (true) {
    if (pos >= bytes.length || bytes[pos] !== 0xff) throw invalid();
    // マーカー前の詰め物（0xFFの連続）は除き、マーカーは0xFFと種類の2バイトで書き直します。
    let markerAt = pos + 1;
    while (markerAt < bytes.length && bytes[markerAt] === 0xff) markerAt++;
    if (markerAt >= bytes.length) throw invalid();
    const marker = bytes[markerAt];
    if (marker === 0xd9) {
      // EOIで終えます。画像データのないJPEGは扱いません。
      if (!scanned) throw invalid();
      parts.push(Uint8Array.of(0xff, 0xd9));
      break;
    }
    // 0xFF00とRSTは圧縮画像データの中にだけ現れます。2つ目のSOIも不正として扱います。
    // TEM（長さを持たない予約マーカー）は、PDFへの埋め込み（pdf-lib）が読めないため扱いません。
    if (marker === 0x00 || marker === 0x01 || marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7))
      throw invalid();
    if (markerAt + 3 > bytes.length) throw invalid();
    const length = (bytes[markerAt + 1] << 8) | bytes[markerAt + 2];
    const end = markerAt + 1 + length;
    if (length < 2 || end > bytes.length) throw invalid();
    const payload = markerAt + 3;
    if (marker === 0xe2 && length >= 2 + iccLabel.length + 2 && startsWith(payload, iccLabel)) {
      // ICCの断片は、すべてそろって正しいと確かめてから残します（最後にまとめて判断）。
      const chunk = {
        sequence: bytes[payload + 12], count: bytes[payload + 13],
        segment: bytes.subarray(markerAt + 1, end), data: bytes.subarray(payload + 14, end),
      };
      iccChunks.push(chunk);
      parts.push(chunk);
    } else if (marker === 0xee && length >= 2 + ADOBE_LENGTH && startsWith(payload, adobeLabel)) {
      parts.push(Uint8Array.of(0xff, 0xee, 0, 2 + ADOBE_LENGTH), bytes.subarray(payload, payload + ADOBE_LENGTH));
    } else if (!((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe)) {
      parts.push(Uint8Array.of(0xff, marker), bytes.subarray(markerAt + 1, end));
    }
    pos = end;
    if (marker !== 0xda) continue;
    // SOSに続く圧縮画像データは、次のマーカー（0xFF00とRSTを除く）までそのまま残します。
    scanned = true;
    let i = pos;
    while (true) {
      if (i >= bytes.length) throw invalid();
      if (bytes[i] !== 0xff) {
        i++;
        continue;
      }
      let next = i + 1;
      while (next < bytes.length && bytes[next] === 0xff) next++;
      if (next >= bytes.length) throw invalid();
      if (bytes[next] === 0x00 || (bytes[next] >= 0xd0 && bytes[next] <= 0xd7)) {
        i = next + 1;
        continue;
      }
      break;
    }
    parts.push(bytes.subarray(pos, i));
    pos = i;
  }
  const keepIcc = validIccChunks(iccChunks);
  const output = [];
  for (const part of parts) {
    if (part instanceof Uint8Array) output.push(part);
    else if (keepIcc) output.push(Uint8Array.of(0xff, 0xe2), part.segment);
  }
  const result = new Uint8Array(output.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of output) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

// ICCの断片の連番・総数がそろい、つないだプロファイルのヘッダーが正しいかを確かめます。
function validIccChunks(chunks) {
  const count = chunks[0]?.count;
  if (!count || chunks.length !== count) return false;
  const ordered = [];
  for (const chunk of chunks) {
    if (chunk.count !== count || chunk.sequence < 1 || chunk.sequence > count || ordered[chunk.sequence - 1])
      return false;
    ordered[chunk.sequence - 1] = chunk;
  }
  const size = ordered.reduce((sum, chunk) => sum + chunk.data.length, 0);
  if (size < 128) return false;
  const profile = new Uint8Array(size);
  let offset = 0;
  for (const chunk of ordered) {
    profile.set(chunk.data, offset);
    offset += chunk.data.length;
  }
  const declared = ((profile[0] << 24) | (profile[1] << 16) | (profile[2] << 8) | profile[3]) >>> 0;
  // ヘッダーの宣言サイズが実際の長さと一致し、36バイト目に署名 "acsp" があること。
  return declared === size && profile[36] === 0x61 && profile[37] === 0x63 && profile[38] === 0x73 && profile[39] === 0x70;
}

export function initialImageBox(width, height, size) {
  const scale = Math.min(1, size.width * .6 / width, size.height * .6 / height);
  const w = width * scale, h = height * scale;
  return { x: (size.width - w) / 2, y: (size.height - h) / 2, w, h };
}

export function imagePlacement(a, pageHeight) {
  const rotation = ((a.rotation || 0) % 360 + 360) % 360;
  const swapped = rotation === 90 || rotation === 270;
  return {
    x: a.x + (rotation === 180 || rotation === 270 ? a.w : 0),
    y: pageHeight - a.y - (rotation === 0 || rotation === 270 ? a.h : 0),
    width: swapped ? a.h : a.w, height: swapped ? a.w : a.h,
    rotation,
    transform: `translate(${rotation === 90 || rotation === 180 ? a.w : 0} ${rotation === 180 || rotation === 270 ? a.h : 0}) rotate(${rotation})`,
  };
}

export function referencedImageIds(pages, history, future, clipboard) {
  const ids = new Set();
  const collect = annotations => {
    for (const a of annotations || []) if (a.type === "image") ids.add(a.imageId);
  };
  for (const group of [pages, ...history.map(h => h.pages), ...future.map(h => h.pages)])
    for (const page of group || []) collect(page.annotations);
  collect(clipboard);
  return ids;
}

// Return "image" only for a single PNG/JPEG. Leave PDFs and unrelated
// drops to the existing PDF reader; mixed batches must not change the document.
export function classifyPaperDropFiles(fileList) {
  const files = Array.from(fileList || []);
  const isImage = file => ["image/png", "image/jpeg"].includes(file.type) ||
    /\.(png|jpe?g)$/i.test(file.name || "");
  const isPdf = file => file.type === "application/pdf" || /\.pdf$/i.test(file.name || "");
  if (!files.some(isImage)) return "other";
  return files.length === 1 && !isPdf(files[0]) ? "image" : "mixed";
}

export function clipboardFiles(data) {
  const files = Array.from(data?.files || []);
  if (files.length) return files;
  return Array.from(data?.items || []).filter(item => item.kind === "file")
    .map(item => item.getAsFile()).filter(Boolean);
}
