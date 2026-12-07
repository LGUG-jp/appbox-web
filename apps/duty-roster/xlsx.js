"use strict";

(function expose(root) {
  const encoder = new TextEncoder();
  const contentType = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  const documentRel = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/";
  const packageRel = "http://schemas.openxmlformats.org/package/2006/relationships";
  const spreadsheet = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  function escapeCell(value) {
    return String(value)
      .replace(/_x[0-9a-f]{4}_/gi, match => "_x005F_" + match.slice(1))
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  }

  function crc32(bytes) {
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
    return (crc ^ 0xffffffff) >>> 0;
  }

  // XLSX is a ZIP package. Stored entries keep the writer dependency-free.
  function zip(files) {
    const chunks = [];
    const directory = [];
    let offset = 0;
    let directorySize = 0;
    for (const [path, content] of Object.entries(files)) {
      const name = encoder.encode(path);
      const bytes = encoder.encode(xml + content);
      const crc = crc32(bytes);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true);
      local.setUint16(4, 20, true);
      local.setUint16(12, 33, true); // 1980-01-01
      local.setUint32(14, crc, true);
      local.setUint32(18, bytes.length, true);
      local.setUint32(22, bytes.length, true);
      local.setUint16(26, name.length, true);
      chunks.push(local.buffer, name, bytes);

      const entry = new DataView(new ArrayBuffer(46));
      entry.setUint32(0, 0x02014b50, true);
      entry.setUint16(4, 20, true);
      entry.setUint16(6, 20, true);
      entry.setUint16(14, 33, true);
      entry.setUint32(16, crc, true);
      entry.setUint32(20, bytes.length, true);
      entry.setUint32(24, bytes.length, true);
      entry.setUint16(28, name.length, true);
      entry.setUint32(42, offset, true);
      directory.push(entry.buffer, name);
      directorySize += entry.byteLength + name.length;
      offset += local.byteLength + name.length + bytes.length;
    }
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, directory.length / 2, true);
    end.setUint16(10, directory.length / 2, true);
    end.setUint32(12, directorySize, true);
    end.setUint32(16, offset, true);
    return new Blob([...chunks, ...directory, end.buffer], { type: contentType });
  }

  function workbook(rows, headers = ["日付", "当番", "時間帯", "担当者", "区分"]) {
    const data = [headers, ...rows];
    const sheet = data.map((row, index) => {
      const number = index + 1;
      const cells = row.map((value, column) =>
        '<c r="' + String.fromCharCode(65 + column) + number + '" t="inlineStr"><is><t xml:space="preserve">' +
        escapeCell(value) + "</t></is></c>").join("");
      return '<row r="' + number + '">' + cells + "</row>";
    }).join("");
    return zip({
      "[Content_Types].xml": '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="' + contentType.replace(".sheet", ".sheet.main+xml") + '"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
      "_rels/.rels": '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' +
        documentRel + 'officeDocument" Target="xl/workbook.xml"/></Relationships>',
      "xl/workbook.xml": '<workbook xmlns="' + spreadsheet + '" xmlns:r="' + documentRel.slice(0, -1) +
        '"><sheets><sheet name="当番表" sheetId="1" r:id="rId1"/></sheets></workbook>',
      "xl/_rels/workbook.xml.rels": '<Relationships xmlns="' + packageRel + '"><Relationship Id="rId1" Type="' +
        documentRel + 'worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
      "xl/worksheets/sheet1.xml": '<worksheet xmlns="' + spreadsheet + '">' +
        '<cols><col min="1" max="' + headers.length + '" width="20" customWidth="1"/></cols><sheetData>' + sheet + "</sheetData></worksheet>",
    });
  }

  if (typeof module === "object" && module.exports) module.exports = workbook;
  else root.createDutyWorkbook = workbook;
})(globalThis);
