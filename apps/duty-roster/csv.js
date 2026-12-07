"use strict";

(function expose(root) {
  function parse(text) {
    const rows = [];
    let row = [];
    let value = "";
    let state = "plain";
    text = text.replace(/^\uFEFF/, "");
    for (let index = 0; index <= text.length; index += 1) {
      const char = text[index];
      if (state === "quoted") {
        if (char === undefined) throw new Error("CSVの引用符が閉じていません。");
        if (char === '"' && text[index + 1] === '"') {
          value += '"';
          index += 1;
        } else if (char === '"') state = "closed";
        else value += char;
      } else if (char === "," || char === "\r" || char === "\n" || char === undefined) {
        row.push(value.trim());
        value = "";
        state = "plain";
        if (char === ",") continue;
        if (char === "\r" && text[index + 1] === "\n") index += 1;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      } else if (char === '"' && state === "plain" && value === "") {
        state = "quoted";
      } else {
        if (state === "closed" || char === '"') throw new Error("CSVの引用符の位置を確認してください。");
        value += char;
      }
    }
    return rows;
  }

  function read(text, type, knownPeople = [], parseDate) {
    const normalized = text.replace(/^\uFEFF/, "").replace(/^sep=,\r?\n/i, "");
    const [sourceHeader, ...rows] = parse(normalized);
    const aliases = { "職員名": "氏名", "職員氏名": "氏名", "名前": "氏名", "日付": "不可日" };
    const header = sourceHeader?.map(name => aliases[name] || name);
    const roster = type === "people";
    const validHeader = header?.[0] === "氏名" && (roster
      ? header.length === 1 || (header.length === 2 && header[1] === "区分")
      : header.length === 2 && header[1] === "不可日");
    if (!validHeader) {
      const expected = roster ? "氏名,区分（区分は省略可）" : "氏名,不可日";
      throw new Error("先頭行を「" + expected + "」にしてください。読み取った先頭行は「" +
        (sourceHeader || []).join(",") + "」です。");
    }
    if (!rows.length) throw new Error("列名の次の行からデータを入力してください。");

    const seen = new Set();
    const names = new Set(knownPeople);
    if (rows.length > (roster ? 100 : 5000)) throw new Error("CSVの行数が上限を超えています。");
    return rows.map(([name, detail = "", ...extra], index) => {
      const line = "CSVのデータ" + (index + 1) + "行目";
      if (extra.length || (header.length === 1 && rows[index].length !== 1) ||
          !name || name.length > 80 || /[\r\n]/.test(name)) throw new Error(line + "の氏名と列数を確認してください。");
      if (roster) {
        if (seen.has(name)) throw new Error(line + "の氏名が重複しています。");
        if (detail.length > 80 || /[\r\n]/.test(detail)) throw new Error(line + "の区分は1行80文字以内にしてください。");
        seen.add(name);
      } else {
        const parts = detail.match(/^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})$/);
        if (parts) detail = parts[1] + "-" + parts[2].padStart(2, "0") + "-" + parts[3].padStart(2, "0");
        if (!names.has(name)) throw new Error(line + "の氏名「" + name + "」が名簿にありません。");
        if (!Number.isFinite(parseDate(detail))) throw new Error(line + "の不可日を YYYY-MM-DD で入力してください。");
        const key = JSON.stringify([name, detail]);
        if (seen.has(key)) return null;
        seen.add(key);
      }
      return [name, detail];
    }).filter(Boolean);
  }

  if (typeof module === "object" && module.exports) module.exports = { parse, read };
  else root.DutyCsv = { read };
})(globalThis);
