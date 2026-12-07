// 日本郵便のカスタマバーコードマニュアル p11〜13、p18〜21。
export const PT_PER_MM = 72 / 25.4;
const barPitch = 1.2 * PT_PER_MM;
const barWidth = 0.6 * PT_PER_MM;
const barUnit = 1.2 * PT_PER_MM;
export const BARCODE_MARGIN = 2 * PT_PER_MM;
const glyphs = [
  "FTT", "FFT", "FDA", "DFA", "FAD", "FTF", "DAF", "AFD", "ADF", "TFF",
  "TFT", "DAT", "DTA", "ADT", "TDA", "ATD", "TAD", "TTF", "FFF",
];

export const BARCODE_BOX = Object.freeze({
  width: 2 * BARCODE_MARGIN + 66 * barPitch + barWidth,
  height: 2 * BARCODE_MARGIN + 3 * barUnit,
});

const digits = "〇一二三四五六七八九";
const units = { 十: 10, 百: 100, 千: 1000 };
const kanjiDigits = "[零〇一二三四五六七八九十百千]+";
const knownSeparators = new RegExp(kanjiDigits + "(?=丁目|丁|番地|番|号|地割|線|(?:の|ノ)\\s*(?:\\d|" + kanjiDigits + "))", "g");
const numberedTown = kanjiDigits + "(?=\\s*[丁条條])";
const townNumbers = new RegExp(numberedTown, "gu");
const townParts = new RegExp("(" + numberedTown + ")|\\S", "gu");

function kanjiNumber(value) {
  if (!/[十百千]/.test(value)) return [...value].map((char) => char === "零" ? 0 : digits.indexOf(char)).join("");
  let total = 0;
  let digit = 0;
  for (const char of value) {
    if (units[char]) {
      total += (digit || 1) * units[char];
      digit = 0;
    } else {
      digit = char === "零" ? 0 : digits.indexOf(char);
    }
  }
  return String(total + digit);
}

function normalize(value) {
  return value.normalize("NFKC").replace(/[‐‑‒–—―−]/g, "-").replace(/(?<=\d)ー(?=\d)/g, "-");
}

function compact(value) {
  return normalize(value).replace(/\s+/gu, "");
}

export function postalDigits(value) {
  const match = compact(value).match(/^〒?(\d{3})-?(\d{4})$/);
  return match ? match[1] + match[2] : "";
}

export function addressIdentifier(address) {
  const text = normalize(address).toUpperCase().replace(/[&/・.]/g, "").replace(knownSeparators, kanjiNumber);
  const tokens = [];
  // Read letters in runs to distinguish single letters from a building name.
  for (const match of text.matchAll(/\d+|[A-Z]+/g)) {
    const value = match[0];
    if (value.length > 1 && /[A-Z]/.test(value)) continue;
    if (value === "F" && /\d/.test(text[match.index - 1] ?? "")) continue;
    tokens.push({ value, start: match.index, end: match.index + value.length });
  }
  return tokens.map(({ value, start }, index) => {
    if (!index || /[A-Z]/.test(value) || /[A-Z]/.test(tokens[index - 1].value)) return value;
    return (start > tokens[index - 1].end ? "-" : "") + value;
  }).join("");
}

export function barcodeSymbols(zip, identifier) {
  if (!/^\d{7}$/.test(zip) || !/^[\dA-Z-]*$/.test(identifier)) {
    throw new TypeError("郵便番号と住所表示番号を確認してください。");
  }
  const symbols = [...zip].map(Number);
  for (const value of identifier) {
    if (symbols.length >= 20) break;
    if (/[A-Z]/.test(value)) {
      const index = value.charCodeAt(0) - 65;
      symbols.push(11 + Math.floor(index / 10));
      if (symbols.length < 20) symbols.push(index % 10);
    } else {
      symbols.push(value === "-" ? 10 : Number(value));
    }
  }
  while (symbols.length < 20) symbols.push(14);
  const check = (19 - (symbols.reduce((sum, value) => sum + value, 0) % 19)) % 19;
  return [...symbols, check];
}

export function barcodeBars(symbols) {
  const pattern = "FD" + symbols.map((symbol) => glyphs[symbol]).join("") + "DF";
  return Array.from(pattern, (part, index) => {
    const top = part === "F" || part === "A";
    const bottom = part === "F" || part === "D";
    return {
      x: BARCODE_MARGIN + index * barPitch, y: BARCODE_MARGIN + (top ? 0 : barUnit),
      width: barWidth, height: barUnit * (1 + Number(top) + Number(bottom)),
    };
  });
}

const representative = "以下に掲載がない場合";
const addressNote = /^(.+?)(の次に番地がくる場合|一円)$/u;

function townKey(normalized) {
  return normalized.replace(townNumbers, kanjiNumber).replace(/ヶ/g, "ケ").replace(/條/g, "条").replace(/\s+/gu, "");
}

export function makePostcodeIndex(data) {
  if (data?.version !== 1 || !Array.isArray(data.rows) || !data.rows.length) {
    throw new Error("郵便番号データの形式が正しくありません。");
  }
  const byZip = new Map();
  const cities = new Map();
  for (const [zip, prefecture, municipality, town, divided] of data.rows) {
    const city = townKey(normalize(municipality));
    const full = townKey(normalize(prefecture)) + city;
    if (!cities.has(full)) cities.set(full, { full, city, records: new Map(), maxTownLength: 0 });
    const region = cities.get(full);
    if (!byZip.has(zip)) byZip.set(zip, new Set());
    byZip.get(zip).add(region);
    const [rawName, qualifier = ""] = compact(town).split("(");
    const note = qualifier ? null : rawName.match(addressNote);
    const originalName = note ? note[1] : rawName;
    const place = townKey(originalName);
    const name = note && city.endsWith(place) ? "" : place;
    region.maxTownLength = Math.max(region.maxTownLength, name.length);
    if (!region.records.has(name)) region.records.set(name, []);
    region.records.get(name).push({
      zip, originalName, qualifier: qualifier.replace(/\)$/, ""), divided,
      needsLot: note?.[2] === "の次に番地がくる場合",
    });
  }
  return { byZip, versionDate: data.date };
}

function suffixAfter(text, compactLength) {
  // Count the comparison key while keeping the original suffix for encoding.
  for (const part of text.matchAll(townParts)) {
    const [source, number] = part;
    compactLength -= number ? kanjiNumber(number).length : source.length;
    if (!compactLength) return text.slice(part.index + source.length);
    if (compactLength < 0) break;
  }
  return null;
}

function hasTownBoundary(suffix, city) {
  // A space, lot number or explicit 字 marker can follow a town name. Unknown
  // characters joined to the town name might belong to a different town.
  const text = suffix.replace(knownSeparators, kanjiNumber);
  const cityRoot = city.replace(/[市区町村]$/u, "");
  return !text || /^\s/u.test(text) ||
    /^(?:-?\d|[東西南北]\d|第\d+地割|(?:小)?字)/u.test(text) ||
    (text.startsWith(cityRoot) && /^\d/.test(text.slice(cityRoot.length)));
}

function matchingNames(region, tail) {
  const matches = [];
  for (const optionalPrefix of ["", "大字"]) {
    if (!tail.startsWith(optionalPrefix)) continue;
    const address = tail.slice(optionalPrefix.length);
    // Town names can be prefixes of other towns assigned to different postcodes.
    for (let length = Math.min(address.length, region.maxTownLength); length >= 0; length -= 1) {
      const name = address.slice(0, length);
      if (!region.records.has(name) || name === representative || (!length && optionalPrefix)) continue;
      matches.push({ name, length: length + optionalPrefix.length });
      break;
    }
  }
  return matches.sort((a, b) => b.length - a.length);
}

function numericQualifier(qualifier, suffix) {
  const condition = qualifier.match(/^([0-9〜~\-、,・]+)(丁目|番地|番)$/u);
  if (!condition) return null;
  const rest = normalize(suffix).replace(knownSeparators, kanjiNumber).replace(/\s+/gu, "");
  const current = rest.match(/^(\d+)(丁目|番地|番|-|$)/);
  if (!current) return null;
  const kind = current[2] === "番" ? "番地" : current[2];
  const expected = condition[2] === "番" ? "番地" : condition[2];
  if (kind !== expected && kind !== "-" && kind !== "") return false;
  const number = Number(current[1]);
  return condition[1].split(/[、,・]/).some((part) => {
    const [low, high = low] = part.split(/[〜~\-]/).map(Number);
    return low <= number && number <= high;
  });
}

function matchQualifier(entry, region, name, suffix, detail) {
  const { qualifier, divided, needsLot } = entry;
  if (needsLot && !/^-?\d/.test(compact(suffix).replace(knownSeparators, kanjiNumber))) return false;
  if (!qualifier) return divided ? null : true;
  if (qualifier === "次のビルを除く") {
    const tail = townKey(suffix + " " + detail).toUpperCase();
    return !Array.from(region.records.keys()).some((town) =>
      town.startsWith(name) && town.length > name.length && tail.includes(town.slice(name.length).toUpperCase()));
  }
  return numericQualifier(qualifier, suffix);
}

function matchingPostcodes(town, region, name, suffix, detail) {
  const matched = new Set();
  const specific = new Set();
  let hasRemainder = false;
  for (const entry of town) {
    if (entry.qualifier === "その他") {
      hasRemainder = true;
      continue;
    }
    const permitted = matchQualifier(entry, region, name, suffix, detail);
    if (permitted === null) return null;
    if (!permitted) continue;
    // A matching range takes precedence over the bare town name.
    const target = entry.qualifier && entry.qualifier !== "次のビルを除く" ? specific : matched;
    target.add(entry.zip);
  }
  // A remainder cannot overlap a matching range, but is not enough to infer a postcode on its own.
  if (specific.size) return specific;
  return hasRemainder ? null : matched;
}

export function resolvePostalAddress(index, zipText, address, detail = "") {
  const zip = postalDigits(zipText);
  if (!zip) return { error: "郵便番号を7桁で入力してください。" };
  const regions = index.byZip.get(zip);
  if (!regions) return { error: "郵便番号が町域のデータにありません。" };
  if ([...regions].every((region) => region.records.get(representative)?.some((entry) => entry.zip === zip))) {
    return { error: "代表郵便番号はカスタマバーコードの付番対象外です。" };
  }
  const fullAddress = normalize(address);
  const building = normalize(detail);
  const compactAddress = townKey(fullAddress);
  const matches = [];
  let unresolved = false;
  for (const region of regions) {
    const prefix = [region.full, region.city].find((name) => compactAddress.startsWith(name));
    if (!prefix) continue;
    const [match] = matchingNames(region, compactAddress.slice(prefix.length));
    if (!match) continue;
    const town = region.records.get(match.name);
    const entered = town.find((entry) => entry.zip === zip);
    if (!entered) continue;
    const suffix = suffixAfter(fullAddress, prefix.length + match.length);
    const otherName = town.some((entry) => entry.zip !== zip && entry.originalName !== entered.originalName);
    if (suffix === null || otherName || !hasTownBoundary(suffix, region.city)) {
      unresolved = true;
      continue;
    }
    const postcodes = matchingPostcodes(town, region, match.name, suffix, building);
    if (!postcodes || postcodes.size > 1) unresolved = true;
    else if (postcodes.has(zip)) matches.push(suffix);
  }
  const unique = new Set(matches);
  if (unique.size !== 1 || unresolved) {
    return { error: unresolved || unique.size > 1
      ? "郵便番号の適用範囲を住所から判定できません。"
      : "住所の町域と郵便番号が一致しません。" };
  }
  const suffix = matches[0];
  const mainIdentifier = addressIdentifier(suffix);
  if (!/\d/.test(mainIdentifier)) {
    return { error: "住所の列に、町域に続く番地などを入力してください。" };
  }
  const identifier = detail ? addressIdentifier(suffix + " " + detail) : mainIdentifier;
  return { zip, identifier, symbols: barcodeSymbols(zip, identifier) };
}
