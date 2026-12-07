import { BARCODE_BOX, PT_PER_MM } from "./postal.mjs?v=72f29c69";

export const PDF_LIMIT = 16 * 1024 * 1024;
export const TEMPLATE_LIMIT = Math.ceil(PDF_LIMIT / 3) * 4 + 4096;
export const FIELD_NAMES = Object.freeze({ postcode: "郵便番号", address: "住所", name: "氏名", barcode: "カスタマバーコード" });
export const TEXT_KEYS = Object.freeze(["postcode", "address", "name"]);
export const FIELD_KEYS = Object.freeze([...TEXT_KEYS, "barcode"]);
export const DEFAULT_TEXT_STYLE = Object.freeze({ color: "#000000", lineSpacing: 1.35, align: "left", bold: false });
export const LINE_SPACING = Object.freeze({ min: 1, max: 3 });
const templateType = "appbox-mail-merge";
const templateVersion = 2;
const defaultFont = "biz-udgothic";
const sans = '"Yu Gothic UI", "Meiryo", "Noto Sans CJK JP", sans-serif';
const serif = '"Yu Mincho", "MS PMincho", "Noto Serif CJK JP", serif';
export const FONTS = Object.freeze({
  "biz-udgothic": ["BIZ UDゴシック", '"BIZ UDGothic", "BIZ UDゴシック", ' + sans],
  "biz-udpgothic": ["BIZ UDPゴシック", '"BIZ UDPGothic", "BIZ UDPゴシック", ' + sans],
  "yu-gothic": ["游ゴシック", '"Yu Gothic", "游ゴシック", ' + sans],
  "yu-gothic-ui": ["游ゴシック UI", '"Yu Gothic UI", "游ゴシック UI", ' + sans],
  meiryo: ["メイリオ", '"Meiryo", "メイリオ", ' + sans],
  "ms-gothic": ["MS ゴシック", '"MS Gothic", "ＭＳ ゴシック", ' + sans],
  "ms-pgothic": ["MS Pゴシック", '"MS PGothic", "ＭＳ Ｐゴシック", ' + sans],
  "biz-udmincho": ["BIZ UD明朝", '"BIZ UDMincho", "BIZ UD明朝", ' + serif],
  "yu-mincho": ["游明朝", '"Yu Mincho", "游明朝", ' + serif],
  "ms-mincho": ["MS 明朝", '"MS Mincho", "ＭＳ 明朝", ' + serif],
  "ms-pmincho": ["MS P明朝", '"MS PMincho", "ＭＳ Ｐ明朝", ' + serif],
  "segoe-ui": ["Segoe UI", '"Segoe UI", ' + sans],
  arial: ["Arial", '"Arial", ' + sans],
  "times-new-roman": ["Times New Roman", '"Times New Roman", ' + serif],
  sans: ["ゴシック（従来）", '"BIZ UDPGothic", "Yu Gothic", "Meiryo", "Noto Sans CJK JP", sans-serif'],
  serif: ["明朝（従来）", '"BIZ UDPMincho", ' + serif],
});
const alignments = Object.freeze({ left: 0, center: 0.5, right: 1 });

export function initialFields(page) {
  const mm = (length) => length * PT_PER_MM;
  const x = Math.min(mm(25), Math.max(0, page.width - BARCODE_BOX.width));
  const width = Math.min(mm(95), page.width - x);
  const style = { font: defaultFont, ...DEFAULT_TEXT_STYLE };
  const required = mm(43) + BARCODE_BOX.height;
  if (page.height >= required) {
    const start = Math.min(mm(22), page.height - required);
    return {
      postcode: { x, y: start, width, height: mm(7), size: 11, ...style },
      address: { x, y: start + mm(8), width, height: mm(21), size: 11, ...style },
      name: { x, y: start + mm(31), width, height: mm(10), size: 12, ...style },
      barcode: { x, y: start + mm(43), ...BARCODE_BOX },
    };
  }
  const available = Math.max(0, page.height - BARCODE_BOX.height);
  const scale = available / mm(43);
  return {
    postcode: { x, y: 0, width, height: mm(7) * scale, size: 11, ...style },
    address: { x, y: mm(8) * scale, width, height: mm(21) * scale, size: 11, ...style },
    name: { x, y: mm(31) * scale, width, height: mm(10) * scale, size: 12, ...style },
    barcode: { x, y: available, ...BARCODE_BOX },
  };
}

export function moveFieldBox(box, page, x, y) {
  return {
    ...box,
    x: Math.max(0, Math.min(page.width - box.width, x)),
    y: Math.max(0, Math.min(page.height - box.height, y)),
  };
}

export function fieldBounds(fields) {
  const boxes = Object.values(fields);
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));
  return {
    x, y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
}

export function moveFieldGroup(fields, page, dx, dy) {
  const bounds = fieldBounds(fields);
  const next = moveFieldBox(bounds, page, bounds.x + dx, bounds.y + dy);
  const offsetX = next.x - bounds.x;
  const offsetY = next.y - bounds.y;
  return Object.fromEntries(Object.entries(fields).map(([key, box]) => [
    key, { ...box, x: box.x + offsetX, y: box.y + offsetY },
  ]));
}

export function alignFieldsLeft(fields) {
  const x = Math.min(...Object.values(fields).map((box) => box.x));
  return Object.fromEntries(Object.entries(fields).map(([key, box]) => [key, { ...box, x }]));
}

export function rulerTicks(points, pixels) {
  if (points <= 0 || pixels <= 0) return [];
  const length = points / PT_PER_MM;
  const labelSpacing = Math.max(10, 10 * Math.ceil(36 * length / (10 * pixels)));
  const ticks = [];
  for (let mm = 0; mm <= length + 1e-7; mm += labelSpacing / 10) {
    const offset = mm % labelSpacing;
    ticks.push({ mm, percent: Math.min(100, 100 * mm / length), labeled: offset === 0, middle: offset === labelSpacing / 2 });
  }
  return ticks;
}

export function resizeTextBox(box, page, corner, dx, dy) {
  const right = Math.min(page.width, box.x + box.width);
  const bottom = Math.min(page.height, box.y + box.height);
  const minWidth = Math.min(PT_PER_MM, box.width);
  const minHeight = Math.min(PT_PER_MM, box.height);
  const west = corner.endsWith("w");
  const north = corner.startsWith("n");
  const x = west ? Math.max(0, Math.min(box.x + dx, right - minWidth)) : box.x;
  const y = north ? Math.max(0, Math.min(box.y + dy, bottom - minHeight)) : box.y;
  return {
    ...box, x, y,
    width: west ? right - x : Math.min(page.width - x, Math.max(minWidth, box.width + dx)),
    height: north ? bottom - y : Math.min(page.height - y, Math.max(minHeight, box.height + dy)),
  };
}

export function boxesOverlap(first, second) {
  return first.x < second.x + second.width && first.x + first.width > second.x &&
    first.y < second.y + second.height && first.y + first.height > second.y;
}

export function layoutProblem(fields, page) {
  for (const key of FIELD_KEYS) {
    const box = fields[key];
    if (!box || ![box.x, box.y, box.width, box.height].every(Number.isFinite) ||
        box.width <= 0 || box.height <= 0 || box.x < 0 || box.y < 0 ||
        box.x + box.width > page.width + 0.001 || box.y + box.height > page.height + 0.001) {
      return FIELD_NAMES[key] + "の枠を用紙内に収めてください。";
    }
  }
  for (const [index, key] of FIELD_KEYS.entries()) {
    if (FIELD_KEYS.slice(index + 1).some((other) => boxesOverlap(fields[key], fields[other]))) {
      return FIELD_NAMES[key] + "の枠が別の枠と重なっています。";
    }
  }
  return "";
}

export function readTemplate(text) {
  if (text.length > TEMPLATE_LIMIT) throw new Error("テンプレートの容量が上限を超えています。");
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("テンプレートを読み取れません。");
  }
  if (data?.type !== templateType || (data.version !== 1 && data.version !== templateVersion) || typeof data.pdf !== "string" ||
      data.pdf.length > Math.ceil(PDF_LIMIT / 3) * 4 || typeof data.name !== "string" ||
      !data.name || data.name.length > 160) {
    throw new Error("この形式のテンプレートには対応していません。");
  }
  const fields = {};
  for (const key of FIELD_KEYS) {
    const source = data.fields?.[key];
    if (!source || ![source.x, source.y].every(Number.isFinite)) {
      throw new Error("テンプレートの配置を読み取れません。");
    }
    const { x, y } = source;
    if (key === "barcode") {
      fields[key] = { x, y, ...BARCODE_BOX };
      continue;
    }
    const { width, height, size, font } = source;
    const { color, align, bold, lineSpacing } = data.version === 1 ? DEFAULT_TEXT_STYLE : source;
    if (![width, height, size].every(Number.isFinite) || width <= 0 || height <= 0 || size < 6 || size > 48 ||
        typeof font !== "string" || !Object.hasOwn(FONTS, font) ||
        typeof color !== "string" || !/^#[\da-f]{6}$/i.test(color) ||
        typeof align !== "string" || !Object.hasOwn(alignments, align) ||
        typeof bold !== "boolean" || !Number.isFinite(lineSpacing) ||
        lineSpacing < LINE_SPACING.min || lineSpacing > LINE_SPACING.max) {
      throw new Error("テンプレートの文字設定が正しくありません。");
    }
    fields[key] = { x, y, width, height, size, font, color: color.toLowerCase(), align, bold, lineSpacing };
  }
  let bytes;
  try {
    bytes = Uint8Array.from(atob(data.pdf), (char) => char.charCodeAt(0));
  } catch {
    throw new Error("テンプレート内のPDFを読み取れません。");
  }
  return { bytes, fields, name: data.name };
}

export function writeTemplate(name, bytes, fields) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 8192) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 8192));
  }
  return JSON.stringify({ type: templateType, version: templateVersion, name, fields, pdf: btoa(binary) });
}

const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });

function leftInset(metrics) {
  return Math.max(0, metrics.actualBoundingBoxLeft ?? 0);
}

function lineWidth(metrics) {
  return leftInset(metrics) + Math.max(metrics.width, metrics.actualBoundingBoxRight ?? 0);
}

export function prepareText(ctx, value, box) {
  const {
    color = DEFAULT_TEXT_STYLE.color, align = DEFAULT_TEXT_STYLE.align, bold = DEFAULT_TEXT_STYLE.bold,
    lineSpacing = DEFAULT_TEXT_STYLE.lineSpacing,
  } = box;
  const font = (bold ? "700 " : "") + box.size + "px " + FONTS[box.font][1];
  const lineHeight = box.size * DEFAULT_TEXT_STYLE.lineSpacing;
  const step = box.size * lineSpacing;
  const lines = [];
  if (value.length > 1000) return { overflow: true };
  ctx.font = font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  for (const paragraph of value.split(/\r?\n/)) {
    let line = "";
    for (const { segment } of segmenter.segment(paragraph)) {
      const candidate = line + segment;
      if (lineWidth(ctx.measureText(candidate)) <= box.width) {
        line = candidate;
      } else {
        if (!line || lineWidth(ctx.measureText(segment)) > box.width) return { overflow: true };
        lines.push(line);
        line = segment;
      }
    }
    lines.push(line);
  }

  const widths = [];
  const insets = [];
  let top = 0;
  let bottom = lineHeight + (lines.length - 1) * step;
  for (const [index, line] of lines.entries()) {
    const metrics = ctx.measureText(line);
    const baseline = lineHeight / 2 + step * index;
    insets.push(leftInset(metrics));
    widths.push(lineWidth(metrics));
    top = Math.min(top, baseline - (metrics.actualBoundingBoxAscent ?? 0));
    bottom = Math.max(bottom, baseline + (metrics.actualBoundingBoxDescent ?? 0));
  }
  const height = bottom - top;
  if (height > box.height) return { overflow: true };
  const width = Math.max(...widths);
  const factor = alignments[align];
  const left = (box.width - width) * factor;
  const offsets = widths.map((value, index) => insets[index] + (width - value) * factor);
  return { lines, offsets, left, font, color, step, firstBaseline: lineHeight / 2 - top, width, height };
}

export function paintText(ctx, text, x, y) {
  ctx.font = text.font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillStyle = text.color;
  for (const [index, line] of text.lines.entries()) {
    ctx.fillText(line, x + text.offsets[index], y + text.firstBaseline + text.step * index);
  }
}
