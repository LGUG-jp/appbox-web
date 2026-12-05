export const TEXT_ALIGNMENTS = Object.freeze(["left", "center", "right"]);
export const DEFAULT_TEXT_ALIGN = "left";
export const DEFAULT_LINE_SPACING = 1.32;
export const TEXT_PADDING_X = 4;
export const TEXT_PADDING_Y = 3;

export function safeTextAlign(value) {
  return TEXT_ALIGNMENTS.includes(value) ? value : DEFAULT_TEXT_ALIGN;
}

export function isLineSpacing(value) {
  return Number.isFinite(value) && value >= 1 && value <= 3;
}

export function safeLineSpacing(value) {
  return isLineSpacing(value) ? value : DEFAULT_LINE_SPACING;
}

export function textBoxStyle(annotation, fontFamily, scale = 1) {
  return {
    fontSize: `${annotation.fontSize * scale}px`,
    fontFamily,
    fontWeight: annotation.bold ? "700" : "400",
    textAlign: safeTextAlign(annotation.textAlign),
    lineHeight: String(safeLineSpacing(annotation.lineSpacing)),
    padding: `${TEXT_PADDING_Y * scale}px ${TEXT_PADDING_X * scale}px`,
  };
}

export function plainAnnotationText(text) {
  return String(text ?? "").replace(/\r\n?/g, "\n");
}

const graphemeSegmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
  : null;

function characterOffsets(text) {
  const offsets = [0];
  if (graphemeSegmenter) {
    for (const { index } of graphemeSegmenter.segment(text)) {
      if (index > 0) offsets.push(index);
    }
  } else {
    let end = 0;
    for (const character of text) {
      end += character.length;
      if (end < text.length) offsets.push(end);
    }
  }
  if (text) offsets.push(text.length);
  return offsets;
}

function appendTextMeasurementBox(doc, text, width, style) {
  const box = doc.createElement("div");
  box.className = "ann ann-text ann-text-measure";
  box.setAttribute("aria-hidden", "true");
  Object.assign(box.style, style, { width: `${width}px` });
  box.textContent = text;
  doc.body.append(box);
  return box;
}

export function measureTextBoxHeight({ doc, text, width, style }) {
  if (!doc.body || !text) return 0;
  const box = appendTextMeasurementBox(doc, text, width, style);
  try {
    return box.getBoundingClientRect().height;
  } finally {
    box.remove();
  }
}

// Measure the same CSS text box the editor uses. Canvas needs explicit runs
// for soft-wrapped lines, and coordinates for runs separated by tab stops.
export function measureTextBox({ doc, text, width, height, style, measureAscent }) {
  if (!doc.body || typeof doc.createRange !== "function") return null;
  if (!text) return [];
  const defaultAscent = measureAscent("M");
  if (!Number.isFinite(defaultAscent)) return null;
  const box = appendTextMeasurementBox(doc, text, width, { ...style, height: `${height}px` });
  try {
    const frame = box.getBoundingClientRect();
    if (!frame.width || !frame.height) return null;
    const range = doc.createRange();
    const rectAt = (start, end) => {
      range.setStart(box.firstChild, start);
      range.setEnd(box.firstChild, end);
      return range.getBoundingClientRect();
    };
    const isEmptyRect = rect => rect.width === 0 && rect.height === 0;
    const halfLine = Number.parseFloat(style.fontSize) * Number(style.lineHeight) / 2;
    const runs = [];
    let paragraphStart = 0;
    for (const paragraph of text.split("\n")) {
      const offsets = characterOffsets(paragraph);
      for (let start = 0; start < offsets.length - 1;) {
        while (start < offsets.length - 1 &&
            isEmptyRect(rectAt(paragraphStart + offsets[start], paragraphStart + offsets[start + 1]))) {
          start++;
        }
        if (start >= offsets.length - 1) break;
        const first = rectAt(paragraphStart + offsets[start], paragraphStart + offsets[start + 1]);
        if (first.top >= frame.bottom) return runs;

        // Find the last grapheme on this row while leaving browser line
        // breaking intact for Japanese punctuation, words and whitespace.
        let end = start + 1, limit = offsets.length - 1;
        while (end < limit) {
          const middle = Math.ceil((end + limit) / 2);
          let probe = middle;
          let candidate = rectAt(paragraphStart + offsets[probe - 1], paragraphStart + offsets[probe]);
          while (isEmptyRect(candidate) && probe < limit) {
            probe++;
            candidate = rectAt(paragraphStart + offsets[probe - 1], paragraphStart + offsets[probe]);
          }
          if (isEmptyRect(candidate) || candidate.top < first.top + halfLine) end = probe;
          else limit = middle - 1;
        }
        let offset = paragraphStart + offsets[start];
        for (const part of paragraph.slice(offsets[start], offsets[end]).split("\t")) {
          if (part.trim()) {
            const rect = rectAt(offset, offset + part.length);
            const measured = measureAscent(part);
            const ascent = Number.isFinite(measured) ? measured : defaultAscent;
            runs.push({ text: part, x: rect.left - frame.left, y: rect.top - frame.top + ascent });
          }
          offset += part.length + 1;
        }
        start = end;
      }
      paragraphStart += paragraph.length + 1;
    }
    return runs;
  } finally {
    box.remove();
  }
}
