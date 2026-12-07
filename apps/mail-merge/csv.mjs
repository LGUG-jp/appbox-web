export const CSV_LIMIT = 5 * 1024 * 1024;
export const ROW_LIMIT = 5000;

export function readAddressCsv(bytes, encoding = "auto") {
  if (bytes.length > CSV_LIMIT) throw new Error("CSVは5 MB以内にしてください。");
  const bom = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
  const encodings = encoding === "auto" ? (bom ? ["utf-8"] : ["utf-8", "shift_jis"]) : [encoding];
  for (const name of encodings) {
    let text;
    try {
      text = new TextDecoder(name, { fatal: true }).decode(bytes);
    } catch {
      continue;
    }
    if (/\u0000/.test(text)) continue;
    return { ...parseAddressCsv(text), encoding: name };
  }
  throw new Error("CSVを読み取れません。UTF-8またはShift_JISで保存してください。");
}

export function parseAddressCsv(text) {
  const records = [];
  let line = 1;
  let start = 1;
  let cells = [];
  let value = "";
  let mode = "unquoted";
  let hadQuote = false;
  text = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  for (let index = 0; index <= text.length; index += 1) {
    const char = text[index];
    if (mode === "quoted") {
      if (char === undefined) throw new Error(start + "行目の引用符が閉じていません。");
      if (char === '"' && text[index + 1] === '"') {
        value += '"';
        index += 1;
      } else if (char === '"') {
        mode = "closed";
      } else {
        value += char;
        if (char === "\n") line += 1;
      }
      continue;
    }
    if (char === "," || char === "\n" || char === undefined) {
      cells.push(value);
      value = "";
      mode = "unquoted";
      if (char === ",") continue;
      if (cells.length > 1 || cells[0].trim() || hadQuote) {
        records.push({ line: start, cells });
        if (records.length > ROW_LIMIT + 1) throw new Error("CSVは5,000件以内にしてください。");
      }
      cells = [];
      hadQuote = false;
      line += 1;
      start = line;
    } else if (char === '"' && mode === "unquoted" && value === "") {
      mode = "quoted";
      hadQuote = true;
    } else {
      if (mode === "closed" || char === '"') {
        throw new Error(line + "行目の引用符の位置を確認してください。");
      }
      value += char;
    }
  }

  const [header, ...rows] = records;
  const headers = header?.cells.map((name) => name.trim()) ?? [];
  if (headers.length < 3 || headers.some((name) => !name) || new Set(headers).size !== headers.length) {
    throw new Error("先頭の見出し行に、空欄や重複のない3つ以上の列名を指定してください。");
  }
  if (!rows.length) throw new Error("見出し行の次から宛先データを入力してください。");
  return { headers, rows };
}
