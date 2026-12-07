import { CSV_LIMIT, readAddressCsv } from "./csv.mjs?v=c7eceae5";
import { barcodeBars, makePostcodeIndex, PT_PER_MM, resolvePostalAddress } from "./postal.mjs?v=72f29c69";
import {
  FIELD_KEYS, FIELD_NAMES, FONTS, LINE_SPACING, TEXT_KEYS, PDF_LIMIT, TEMPLATE_LIMIT,
  alignFieldsLeft, boxesOverlap, fieldBounds, initialFields, layoutProblem, moveFieldBox, moveFieldGroup,
  paintText, prepareText, readTemplate, resizeTextBox, rulerTicks, writeTemplate,
} from "./layout.mjs?v=0e1215dc";
import { barcodeAreaHasInk, composePdf, openBackground } from "./pdf.mjs?v=a323df68";

const $ = (id) => document.getElementById(id);
const panels = ["layout", "csv", "review"];
const mappingKeys = [...TEXT_KEYS, "detail"];
const aliases = {
  postcode: ["郵便番号", "宛先郵便番号", "送付先郵便番号", "zip"],
  address: ["住所", "住所1", "宛先住所", "送付先住所", "address"],
  name: ["氏名", "宛名", "送付先氏名", "氏名漢字", "name"],
  detail: ["住所2", "送付先住所2", "建物名", "建物名・部屋番号", "方書"],
};
const state = { step: "", background: null, layout: null, csv: null, selected: [], position: 0, zoom: 100 };
const stepButtons = Object.fromEntries(Array.from($("work-steps").querySelectorAll("button"),
  (button) => [button.dataset.stage, button]));
const overlay = $("page-overlay");
const fieldOverlay = $("field-overlay");
const barcodeDialog = $("barcode-warning-dialog");
const csvDropDialog = $("csv-drop-dialog");
const csvDropZone = $("csv-drop-zone");
const paperWell = $("paper-well");
const paperSheet = $("paper-sheet");
const paper = $("paper");
const horizontalRuler = $("ruler-horizontal");
const verticalRuler = $("ruler-vertical");
const horizontalTrack = horizontalRuler.firstElementChild;
const verticalTrack = verticalRuler.firstElementChild;
const rulers = [$("ruler-unit"), horizontalRuler, verticalRuler];
const foldToggle = $("fold-guide-toggle");
const csvPaneBody = $("csv-panel").querySelector(".mail-pane-body");
const compactCsvSample = window.matchMedia("(max-width: 800px), (max-height: 419px)");
const measures = document.createElement("canvas").getContext("2d");
const pendingUrls = new Set();
const fields = new Map();
const undoStack = [];
const redoStack = [];
const historyLimit = 100;
const sampleText = { postcode: "〒000-0000", address: "見本市中央町1-2\n見本ビル203号", name: "見本 花子 様" };
let postcodes;
let pointer;
let previewColor;
let barcodeWarningAction;
let busy = false;

function message(text = "", error = false) {
  const status = $("operation-status");
  status.textContent = text;
  status.toggleAttribute("data-error", error);
  status.hidden = !text;
}

async function run(text, action) {
  if (busy) return;
  finishDrag(false);
  busy = true;
  message(text);
  $("work").inert = true;
  $("home").inert = true;
  $("close-work").disabled = true;
  try {
    await action();
  } catch (error) {
    message(error instanceof Error ? error.message : "処理できませんでした。", true);
  } finally {
    $("work").inert = false;
    $("home").inert = false;
    $("close-work").disabled = false;
    busy = false;
    if (state.focus) {
      $(state.focus).focus();
      state.focus = "";
    }
  }
}

function choose(button, input, callback, description) {
  $(button).addEventListener("click", () => $(input).click());
  $(input).addEventListener("change", (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (file) void run(description, () => callback(file)).then(() => {
      if (document.activeElement === document.body) $(button).focus();
    });
  });
}

function fileName(text) {
  return text.replace(/[\\/:*?"<>|\x00-\x1F]/g, "_").trim().slice(0, 120) || "差し込み帳票";
}

function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  pendingUrls.add(url);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  window.setTimeout(() => {
    pendingUrls.delete(url);
    URL.revokeObjectURL(url);
  }, 30000);
}

window.addEventListener("pagehide", () => {
  for (const url of pendingUrls) URL.revokeObjectURL(url);
  pendingUrls.clear();
});

function previewRows(step) {
  return step === "review" ? state.checked?.valid ?? [] : state.csv?.rows ?? [];
}

function updateStepButtons() {
  stepButtons.csv.disabled = state.step === "layout" && $("to-csv").disabled;
  stepButtons.review.disabled = $("to-csv").disabled || $("to-review").disabled;
}

function updateFoldGuides() {
  $("fold-guides").hidden = state.step !== "layout" || !foldToggle.checked;
}

foldToggle.addEventListener("change", updateFoldGuides);

function showStep(step, line = previewRows(state.step)[state.position]?.line) {
  finishDrag(false);
  colorPicker?.close({ cancel: true, restoreFocus: false });
  state.step = step;
  if (step !== "review") state.checked = null;
  $("app-intro").hidden = Boolean(step);
  $("home").hidden = Boolean(step);
  $("work").hidden = !step;
  $("close-work").hidden = !step;
  if (!step) {
    delete document.body.dataset.step;
    return;
  }
  document.body.dataset.step = step;
  const editing = step === "layout";
  const reviewing = step === "review";
  const mappingCsv = step === "csv";
  for (const [name, button] of Object.entries(stepButtons)) {
    if (name === step) {
      button.setAttribute("aria-current", "step");
      $("step-title").textContent = button.lastElementChild.textContent;
    } else button.removeAttribute("aria-current");
  }
  $("save-template").hidden = !editing;
  $("to-csv").hidden = !editing;
  $("edit-layout").hidden = !mappingCsv;
  $("csv-actions").hidden = editing;
  $("to-review").hidden = !mappingCsv || !state.csv;
  $("edit-csv").hidden = !reviewing;
  $("export-all").hidden = !reviewing;
  $("layout-history").hidden = !editing;
  for (const ruler of rulers) ruler.hidden = !editing;
  $("fold-guide-control").hidden = !editing;
  updateFoldGuides();
  $("paper-heading").textContent = editing ? "帳票プレビュー" : "差し込みプレビュー";
  for (const key of panels) $(key + "-panel").hidden = key !== step;
  state.position = Math.max(0, previewRows(step).findIndex((row) => row.line === line));
  renderPosition();
  renderPreview();
  renderRulers();
  if (busy) state.focus = "step-title";
  else $("step-title").focus();
}

async function loadDocument({ bytes, layout, name, step }) {
  const background = await openBackground(bytes);
  if (layout) {
    const error = layoutProblem(layout, background.size);
    if (error) throw new Error("テンプレートの配置を確認してください。 " + error);
  }
  Object.assign(state, {
    name, bytes, background, layout: layout ?? initialFields(background.size), selected: ["address"],
    csv: null, checked: null, zoom: 100,
  });
  clearHistory();
  const documentName = $("document-name");
  documentName.textContent = name;
  documentName.title = name;
  const { width, height } = background.size;
  $("document-size").textContent = Math.round(width / PT_PER_MM) + " × " + Math.round(height / PT_PER_MM) + " mm";
  paperSheet.style.setProperty("--paper-ratio", width / height);
  $("page-background").replaceChildren(background.image);
  overlay.width = background.image.width;
  overlay.height = background.image.height;
  updateZoom();
  paperWell.scrollTo(0, 0);
  renderMapping();
  const needsAdjustment = layout && barcodeAreaHasInk(background, layout.barcode);
  showStep(needsAdjustment ? "layout" : step);
  message();
}

choose("choose-pdf", "pdf-file", async (file) => {
  if (file.size > PDF_LIMIT) throw new Error("帳票PDFは16 MB以内にしてください。");
  await loadDocument({ bytes: new Uint8Array(await file.arrayBuffer()), name: fileName(file.name.replace(/\.pdf$/i, "")), step: "layout" });
}, "帳票PDFを読み込んでいます…");

choose("choose-template", "template-file", async (file) => {
  if (file.size > TEMPLATE_LIMIT) throw new Error("テンプレートの容量が上限を超えています。");
  const template = readTemplate(await file.text());
  await loadDocument({ ...template, layout: template.fields, step: "csv" });
}, "テンプレートを読み込んでいます…");

$("close-work").addEventListener("click", () => {
  finishDrag(false);
  clearHistory();
  Object.assign(state, { background: null, bytes: null, layout: null, csv: null, checked: null, index: null, name: "", selected: [] });
  $("page-background").replaceChildren();
  $("problem-rows").replaceChildren();
  $("csv-sample-head").replaceChildren();
  $("csv-sample-rows").replaceChildren();
  for (const id of ["csv-name", "csv-meta", "preview-note", "preview-recipient", "document-name", "document-size"]) {
    $(id).textContent = "";
    $(id).removeAttribute("title");
  }
  for (const key of mappingKeys) $("map-" + key).replaceChildren();
  overlay.width = 1;
  overlay.height = 1;
  message();
  showStep("");
  $("choose-pdf").focus();
});

function saveTemplateFile() {
  void run("テンプレートを保存しています…", async () => {
    const json = writeTemplate(state.name, state.bytes, state.layout);
    saveFile(new Blob([json], { type: "application/json" }), fileName(state.name) + ".abmerge");
    message("テンプレートを保存しました。");
    state.focus = "save-template";
  });
}

function confirmBarcodeWarning(action, continueLabel) {
  barcodeWarningAction = action;
  $("barcode-warning-continue").textContent = continueLabel;
  barcodeDialog.showModal();
}

$("save-template").addEventListener("click", () => {
  if (busy || state.step !== "layout" || $("save-template").disabled) return;
  if (barcodeAreaHasInk(state.background, state.layout.barcode)) {
    confirmBarcodeWarning("save", "それでも保存する");
    return;
  }
  saveTemplateFile();
});

function showDestination(step) {
  if (step === "review") {
    void run("宛先と枠の収まりを検査しています…", reviewRecipients);
    return;
  }
  message();
  showStep(step);
  if (step === "csv" && !state.csv) openCsvDrop();
}

function navigateTo(step) {
  if (busy || !state.step || state.step === step || stepButtons[step].disabled) return;
  if (state.step === "layout" && barcodeAreaHasInk(state.background, state.layout.barcode)) {
    confirmBarcodeWarning(step, "それでも次へ進む");
    return;
  }
  showDestination(step);
}

for (const [step, button] of Object.entries(stepButtons)) {
  button.addEventListener("click", () => navigateTo(step));
}
for (const [id, step] of [["edit-layout", "layout"], ["to-csv", "csv"], ["edit-csv", "csv"], ["to-review", "review"]]) {
  $(id).addEventListener("click", () => navigateTo(step));
}
$("barcode-warning-back").addEventListener("click", () => barcodeDialog.close());
$("barcode-warning-continue").addEventListener("click", () => {
  barcodeDialog.close();
  if (barcodeWarningAction === "save") saveTemplateFile();
  else showDestination(barcodeWarningAction);
});

async function loadPostcodes() {
  if (!postcodes) {
    postcodes = (async () => {
      const response = await fetch(new URL("./postcodes.json.gz", import.meta.url));
      if (!response.ok || !response.body) throw new Error("郵便番号データを読み込めません。管理者に配信設定を確認してください。");
      const body = new Response(response.body.pipeThrough(new DecompressionStream("gzip")));
      return makePostcodeIndex(await body.json());
    })().catch(() => {
      postcodes = undefined;
      throw new Error("郵便番号データを読み込めません。管理者に配信設定を確認してください。");
    });
  }
  return postcodes;
}

function openCsvDrop() {
  $("csv-drop-error").hidden = true;
  csvDropDialog.showModal();
}

async function readCsvFile(file) {
  if (file.size > CSV_LIMIT) throw new Error("CSVは5 MB以内にしてください。");
  const next = readAddressCsv(new Uint8Array(await file.arrayBuffer()), $("csv-encoding").value);
  const index = await loadPostcodes();
  const columns = mapping();
  const oldNames = state.csv && Object.fromEntries(mappingKeys.map((key) => [
    key, key === "detail" && columns[key] === -1 ? null : state.csv.headers[columns[key]],
  ]));
  state.index = index;
  state.csv = { ...next, name: fileName(file.name) };
  state.checked = null;
  state.position = 0;
  renderMapping(oldNames);
  showStep("csv");
  message();
  state.focus = "map-postcode";
}

function importCsv(file) {
  csvDropDialog.close();
  void run("CSVと郵便番号データを読み込んでいます…", () => readCsvFile(file)).then(() => {
    if (document.activeElement === document.body) $("choose-csv").focus();
  });
}

$("choose-csv").addEventListener("click", openCsvDrop);
$("cancel-csv").addEventListener("click", () => csvDropDialog.close());
$("browse-csv").addEventListener("click", () => $("csv-file").click());
$("csv-file").addEventListener("change", (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) importCsv(file);
});

csvDropDialog.addEventListener("dragover", (event) => {
  if (!event.dataTransfer.types.includes("Files")) return;
  event.preventDefault();
  const overZone = csvDropZone.contains(event.target);
  csvDropZone.toggleAttribute("data-dragover", overZone);
  event.dataTransfer.dropEffect = overZone ? "copy" : "none";
});
csvDropDialog.addEventListener("dragleave", (event) => {
  if (!csvDropZone.contains(event.relatedTarget)) csvDropZone.removeAttribute("data-dragover");
});
csvDropDialog.addEventListener("drop", (event) => {
  event.preventDefault();
  csvDropZone.removeAttribute("data-dragover");
  if (!csvDropZone.contains(event.target)) return;
  const files = event.dataTransfer.files;
  if (files.length === 1) importCsv(files[0]);
  if (files.length > 1) {
    const error = $("csv-drop-error");
    error.textContent = "CSVは1ファイルずつ読み込んでください。";
    error.hidden = false;
  }
});
csvDropDialog.addEventListener("close", () => csvDropZone.removeAttribute("data-dragover"));

function mapping() {
  return Object.fromEntries(mappingKeys.map((key) => [key, Number($("map-" + key).value || "-1")]));
}

function hasRequiredColumns(columns) {
  return TEXT_KEYS.every((key) => columns[key] >= 0);
}

function renderMappingFeedback() {
  const assigned = hasRequiredColumns(mapping());
  const hint = $("mapping-problem");
  hint.textContent = state.csv && !assigned ? "郵便番号・住所・氏名に使う列を選んでください。" : "";
  hint.hidden = !hint.textContent;
  $("to-review").disabled = !state.csv || !assigned;
  updateStepButtons();
}

function renderMapping(current = null) {
  const csv = state.csv;
  $("mapping").hidden = !csv;
  $("csv-info").hidden = !csv;
  $("csv-empty").hidden = Boolean(csv);
  const chooseCsv = $("choose-csv");
  chooseCsv.textContent = csv ? "CSVを選び直す" : "CSVを選ぶ";
  chooseCsv.classList.toggle("appbox-button--secondary", Boolean(csv));
  chooseCsv.classList.toggle("appbox-button--primary", !csv);
  $("csv-name").textContent = csv?.name ?? "";
  $("csv-name").title = csv?.name ?? "";
  $("csv-meta").textContent = csv
    ? csv.rows.length.toLocaleString("ja-JP") + "件 · " + (csv.encoding === "utf-8" ? "UTF-8" : "Shift_JIS") : "";
  for (const key of mappingKeys) {
    const select = $("map-" + key);
    const headers = csv?.headers ?? [];
    select.replaceChildren(new Option(key === "detail" ? "使用しない" : "列を選択", "-1"));
    for (const [index, name] of headers.entries()) select.add(new Option(name, String(index)));
    const prior = headers.indexOf(current?.[key]);
    const index = prior >= 0 || current?.[key] === null ? prior : headers.findIndex((name) =>
      aliases[key].includes(name.normalize("NFKC").replace(/\s+/g, "").toLowerCase()));
    select.value = String(index);
  }
  renderMappingFeedback();
  renderFieldLabels();
}

function renderFieldLabels() {
  const headers = state.csv?.headers ?? [];
  const columns = mapping();
  for (const key of TEXT_KEYS) {
    const { source } = fields.get(key);
    const header = headers[columns[key]];
    source.textContent = header && header !== FIELD_NAMES[key] ? header : "";
  }
}

for (const key of mappingKeys) {
  $("map-" + key).addEventListener("change", () => {
    state.checked = null;
    renderMappingFeedback();
    renderFieldLabels();
    renderPreview();
  });
}

function inspectRow(row, columns) {
  const result = { line: row.line, text: {}, issues: [] };
  if (row.cells.length !== state.csv.headers.length) {
    result.issues.push("見出しと列の数が一致しません。");
    return result;
  }
  const value = (key) => row.cells[columns[key]] ?? "";
  const detail = value("detail");
  const values = {
    postcode: value("postcode"), name: value("name"),
    address: detail.trim() ? value("address") + "\n" + detail : value("address"),
  };
  result.values = values;
  for (const key of TEXT_KEYS) {
    if (!value(key).trim()) {
      result.issues.push(FIELD_NAMES[key] + "が空欄です。");
      continue;
    }
    const prepared = prepareFieldText(key, values[key]);
    if (prepared.overflow) {
      result.issues.push(FIELD_NAMES[key] + "が差し込み枠に収まりません。");
      result.overflowField ??= key;
    } else result.text[key] = prepared;
  }
  if (value("postcode").trim() && value("address").trim() && values.address.length <= 1000) {
    const postal = resolvePostalAddress(state.index, values.postcode, value("address"), detail);
    if (postal.error) result.issues.push(postal.error);
    else result.symbols = postal.symbols;
  }
  return result;
}

async function reviewRecipients() {
  const cols = mapping();
  const checked = { valid: [], invalid: [] };
  for (const [index, row] of state.csv.rows.entries()) {
    const record = inspectRow(row, cols);
    if (record.issues.length) checked.invalid.push(record);
    else checked.valid.push(record);
    if (index % 200 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
  }
  state.checked = checked;
  const count = checked.valid.length.toLocaleString("ja-JP");
  $("valid-count").textContent = count + "件";
  $("invalid-count").textContent = checked.invalid.length.toLocaleString("ja-JP") + "件";
  $("problems").hidden = !checked.invalid.length;
  const fragment = document.createDocumentFragment();
  for (const record of checked.invalid) {
    const li = document.createElement("li");
    const number = document.createElement("strong");
    number.textContent = record.line + "行目";
    const detail = document.createElement("div");
    detail.textContent = record.issues.join(" ");
    if (record.overflowField) {
      const adjust = document.createElement("button");
      adjust.className = "mail-link";
      adjust.type = "button";
      adjust.textContent = "この行の枠を調整";
      adjust.setAttribute("aria-label", "CSV " + record.line + "行目の枠を調整");
      adjust.addEventListener("click", () => {
        state.selected = [record.overflowField];
        showStep("layout", record.line);
      });
      detail.append(adjust);
    }
    li.append(number, detail);
    fragment.append(li);
  }
  $("problem-rows").replaceChildren(fragment);
  $("export-all").disabled = !checked.valid.length;
  $("export-all").textContent = checked.invalid.length ? "正常な" + count + "件をPDF出力" : count + "件を一括PDFに保存";
  showStep("review");
  message();
}

function exportRecords(records, suffix, button) {
  void run("PDFを作成しています…", async () => {
    const bytes = await composePdf(state.background, state.layout, records, (done, total) => {
      if (done === total) message("PDFを仕上げています…");
      else message("PDFを作成しています… " + done + " / " + total + "件");
    });
    saveFile(new Blob([bytes], { type: "application/pdf" }), fileName(state.name) + suffix + ".pdf");
    message(records.length.toLocaleString("ja-JP") + "件のPDFを出力しました。");
    state.focus = button;
  });
}

$("export-all").addEventListener("click", () => {
  const records = state.checked?.valid;
  if (records?.length) exportRecords(records, "_差し込み", "export-all");
});

$("export-page").addEventListener("click", () => {
  const record = state.checked?.valid[state.position];
  if (record) exportRecords([record], "_差し込み_" + (state.position + 1) + "ページ", "export-page");
});

function shorten(value) {
  return value.length > 180 ? value.slice(0, 180) + "…" : value;
}

function renderCsvSample(columns) {
  const { headers, rows } = state.csv;
  const indexes = [...new Set(Object.values(columns).filter((index) => index >= 0))].sort((a, b) => a - b);
  const visible = indexes.length ? indexes : headers.slice(0, 3).map((_, index) => index);
  const head = $("csv-sample-head");
  head.replaceChildren();
  const header = head.insertRow();
  for (const index of [null, ...visible]) {
    const cell = document.createElement("th");
    cell.scope = "col";
    cell.textContent = index === null ? "行" : shorten(headers[index]);
    cell.title = cell.textContent;
    cell.toggleAttribute("data-address", index === columns.address && visible.length > 1);
    header.append(cell);
  }
  if (compactCsvSample.matches) {
    renderCsvSampleRows(rows, visible, 7);
    return;
  }
  renderCsvSampleRows(rows, visible, 10);
  if (rows.length > 7 && csvPaneBody.scrollHeight > csvPaneBody.clientHeight) {
    renderCsvSampleRows(rows, visible, 7);
  }
}

function renderCsvSampleRows(rows, columns, limit) {
  const body = $("csv-sample-rows");
  body.replaceChildren();
  const first = Math.min(Math.floor(state.position / limit) * limit, Math.max(0, rows.length - limit));
  const end = Math.min(first + limit, rows.length);
  const range = $("csv-sample-range");
  range.hidden = rows.length <= limit;
  range.textContent = (first + 1) + "～" + end + "件目 / 全" + rows.length.toLocaleString("ja-JP") + "件";
  for (const [offset, row] of rows.slice(first, end).entries()) {
    const display = body.insertRow();
    if (first + offset === state.position) display.setAttribute("aria-current", "true");
    const line = document.createElement("th");
    line.scope = "row";
    line.textContent = row.line;
    line.title = row.line + "行目";
    display.append(line);
    for (const index of columns) {
      const cell = display.insertCell();
      cell.textContent = shorten(row.cells[index] ?? "");
      cell.title = cell.textContent;
    }
  }
}

new ResizeObserver(() => {
  if (state.step === "csv" && state.csv) renderCsvSample(mapping());
}).observe(csvPaneBody);

function prepareFieldText(key, value) {
  const field = state.layout[key];
  const style = previewColor?.key === key ? { ...field, color: previewColor.color } : field;
  return prepareText(measures, value, style);
}

function renderPreview() {
  if (!state.background) return;
  const editing = state.step === "layout";
  fieldOverlay.hidden = !editing;
  const rows = previewRows(state.step);
  const count = rows.length;
  const columns = mapping();
  const hasPreview = count > 0 && hasRequiredColumns(columns);
  if (state.step === "csv" && state.csv) renderCsvSample(columns);
  $("record-nav").hidden = !count;
  $("export-page").hidden = state.step !== "review" || !count;
  $("page-number").textContent = count ? (state.position + 1) + " / " + count + "件" : "";
  $("previous").disabled = state.position <= 0;
  $("next").disabled = state.position + 1 >= count;
  const ctx = overlay.getContext("2d");
  const { width, height } = state.background.size;
  ctx.setTransform(overlay.width / width, 0, 0, overlay.height / height, 0, 0);
  ctx.clearRect(0, 0, width, height);
  let note = count ? "CSV " + rows[state.position].line + "行目" : state.step === "review" ? "出力できる宛先がありません。" : "";
  let recipientSummary = "";
  let warning = false;
  let preparedFields = {};
  if (hasPreview) {
    const record = state.step === "review" ? rows[state.position] : inspectRow(rows[state.position], columns);
    preparedFields = record.text;
    if (record.symbols) {
      ctx.fillStyle = "#000";
      for (const bar of barcodeBars(record.symbols)) {
        ctx.fillRect(state.layout.barcode.x + bar.x, state.layout.barcode.y + bar.y, bar.width, bar.height);
      }
    }
    const recipient = TEXT_KEYS.map((key) => shorten(record.values?.[key] ?? "")).filter(Boolean).join(" ");
    recipientSummary = [note, recipient, ...record.issues].filter(Boolean).join("　");
    warning = record.issues.length > 0;
    if (warning) note += "　" + record.issues.join(" ");
  } else if (editing) {
    for (const key of TEXT_KEYS) preparedFields[key] = prepareFieldText(key, sampleText[key]);
    const overflow = TEXT_KEYS.filter((key) => preparedFields[key].overflow).map((key) => FIELD_NAMES[key]);
    warning = Boolean(overflow.length);
    note = warning ? "見本文字が枠に収まりません（" + overflow.join("・") + "）。" : "見本文字を表示しています。";
  }
  for (const key of TEXT_KEYS) {
    const prepared = preparedFields[key];
    const visible = Boolean(prepared && !prepared.overflow);
    fields.get(key).mark.toggleAttribute("data-content", visible);
    if (!visible) continue;
    const { x, y } = state.layout[key];
    paintText(ctx, prepared, x + prepared.left, y);
  }
  fields.get("barcode").mark.toggleAttribute("data-content", hasPreview);
  const caption = $("preview-note");
  if (caption.textContent !== note) caption.textContent = note;
  caption.hidden = !note;
  caption.toggleAttribute("data-warning", warning);
  const summary = $("preview-recipient");
  if (summary.textContent !== recipientSummary) summary.textContent = recipientSummary;
}

for (const [id, amount] of [["previous", -1], ["next", 1]]) {
  $(id).addEventListener("click", () => { state.position += amount; renderPreview(); });
}

function renderRuler(track, points, pixels, labelWidth) {
  const fragment = document.createDocumentFragment();
  for (const { mm, percent, labeled, middle } of rulerTicks(points, pixels)) {
    const tick = document.createElement("span");
    tick.className = "mail-ruler-tick";
    tick.style.setProperty("--mail-tick-position", percent + "%");
    if (labeled) {
      tick.dataset.label = mm;
      tick.toggleAttribute("data-trailing", mm > 0 && pixels * (1 - percent / 100) < labelWidth);
    } else if (middle) tick.dataset.middle = "";
    fragment.append(tick);
  }
  track.replaceChildren(fragment);
}

function positionRulers() {
  if (state.step !== "layout") return;
  const viewport = paperWell.getBoundingClientRect();
  const sheet = paper.getBoundingClientRect();
  horizontalTrack.style.transform = "translateX(" + (sheet.left - viewport.left) + "px)";
  verticalTrack.style.transform = "translateY(" + (sheet.top - viewport.top) + "px)";
}

function renderRulers() {
  if (state.step !== "layout" || !state.background) return;
  const { width, height } = state.background.size;
  const sheet = paper.getBoundingClientRect();
  horizontalRuler.style.width = paperWell.clientWidth + "px";
  verticalRuler.style.height = paperWell.clientHeight + "px";
  horizontalTrack.style.width = sheet.width + "px";
  verticalTrack.style.height = sheet.height + "px";
  renderRuler(horizontalTrack, width, sheet.width, 12);
  renderRuler(verticalTrack, height, sheet.height, 7);
  positionRulers();
}

const rulerObserver = new ResizeObserver(renderRulers);
rulerObserver.observe(paper);
rulerObserver.observe(paperWell);
paperWell.addEventListener("scroll", positionRulers, { passive: true });

function updateZoom() {
  $("zoom").textContent = state.zoom + "%";
  $("zoom-out").disabled = state.zoom <= 50;
  $("zoom-in").disabled = state.zoom >= 200;
  paperSheet.style.setProperty("--paper-scale", state.zoom / 100);
}

function setZoom(value) {
  const zoom = Math.max(50, Math.min(200, value));
  if (state.zoom === zoom) return false;
  state.zoom = zoom;
  updateZoom();
  return true;
}

for (const [id, amount] of [["zoom-out", -25], ["zoom-in", 25]]) {
  $(id).addEventListener("click", () => setZoom(state.zoom + amount));
}
$("fit-page").addEventListener("click", () => {
  setZoom(100);
  paperWell.scrollTo(0, 0);
});

let lastWheelTime = -Infinity;
let lastWheelDirection = 0;
paperWell.addEventListener("wheel", (event) => {
  if (!state.step || busy || event.ctrlKey || event.metaKey || event.shiftKey ||
      !event.deltaY || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
  event.preventDefault();
  if (pointer) return;
  const direction = Math.sign(event.deltaY);
  if (direction === lastWheelDirection && event.timeStamp - lastWheelTime < 85) return;
  lastWheelDirection = direction;
  lastWheelTime = event.timeStamp;
  const before = paper.getBoundingClientRect();
  if (!setZoom(state.zoom - direction * 25)) return;
  const after = paper.getBoundingClientRect();
  const x = clamp((event.clientX - before.left) / before.width, 0, 1);
  const y = clamp((event.clientY - before.top) / before.height, 0, 1);
  paperWell.scrollLeft += after.left - before.left + x * (after.width - before.width);
  paperWell.scrollTop += after.top - before.top + y * (after.height - before.height);
}, { passive: false });

const geometryInputs = ["x", "y", "width", "height"];
const fontSelect = $("field-font");
for (const [key, [label, stack]] of Object.entries(FONTS)) {
  const option = new Option(label, key);
  option.style.fontFamily = stack;
  fontSelect.add(option);
}

function syncHistory() {
  $("undo-field").disabled = !undoStack.length;
  $("redo-field").disabled = !redoStack.length;
}

function clearHistory() {
  undoStack.length = 0;
  redoStack.length = 0;
  syncHistory();
}

function readFields(keys) {
  return Object.fromEntries(keys.map((key) => [key, state.layout[key]]));
}

function rememberChange(before) {
  const after = readFields(Object.keys(before));
  const changed = Object.entries(before).some(([key, box]) => Object.entries(box).some(([property, value]) => {
    const next = after[key][property];
    return typeof value === "number" ? Math.abs(value - next) > 1e-7 : value !== next;
  }));
  if (!changed) return;
  undoStack.push({ before, after });
  if (undoStack.length > historyLimit) undoStack.shift();
  redoStack.length = 0;
  syncHistory();
}

function applyFields(next) {
  const before = readFields(Object.keys(next));
  Object.assign(state.layout, next);
  rememberChange(before);
  redrawLayout();
}

function restoreChange(redo) {
  const from = redo ? redoStack : undoStack;
  const to = redo ? undoStack : redoStack;
  if (busy || state.step !== "layout" || !from.length) return;
  finishDrag(false);
  colorPicker?.close({ cancel: true, restoreFocus: false });
  const change = from.pop();
  const active = document.activeElement;
  to.push(change);
  const restored = redo ? change.after : change.before;
  Object.assign(state.layout, restored);
  state.selected = Object.keys(restored);
  syncHistory();
  redrawLayout();
  if (active?.matches(".mail-mark") && !state.selected.includes(active.dataset.field)) {
    fields.get(state.selected[0]).mark.focus({ preventScroll: true });
  }
  if (active?.matches(".mail-history button:disabled")) {
    $(redo ? "undo-field" : "redo-field").focus({ preventScroll: true });
  }
  if (active?.matches("#align-left[hidden]")) paperWell.focus({ preventScroll: true });
}

$("undo-field").addEventListener("click", () => restoreChange(false));
$("redo-field").addEventListener("click", () => restoreChange(true));
document.addEventListener("keydown", (event) => {
  if (busy || barcodeDialog.open || state.step !== "layout" || event.defaultPrevented ||
      event.isComposing || event.keyCode === 229) return;
  if (event.key === "Escape" && (pointer || event.target.closest?.("#paper-well, #fields"))) {
    event.preventDefault();
    if (pointer) finishDrag(false);
    else selectFields([]);
    return;
  }
  if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target.closest?.("input, select, textarea, [contenteditable]")) return;
  const key = event.key.toLowerCase();
  if (key !== "z" && key !== "y") return;
  event.preventDefault();
  restoreChange(key === "y" || event.shiftKey);
});

function selectedField() {
  return state.selected.length === 1 ? state.selected[0] : null;
}

function renderFieldSettings(key, box) {
  const title = $("position-title");
  const label = FIELD_NAMES[key] + "の配置";
  if (title.textContent !== label) title.textContent = label;
  for (const name of geometryInputs) {
    $("field-" + name).value = Math.round(box[name] / PT_PER_MM * 100) / 100;
  }
  const barcode = key === "barcode";
  for (const node of document.querySelectorAll(".text-setting")) node.hidden = barcode;
  $("barcode-hint").hidden = !barcode;
  if (!barcode) {
    fontSelect.value = box.font;
    fontSelect.style.fontFamily = FONTS[box.font][1];
    $("field-size").value = box.size;
    $("field-line-spacing").value = box.lineSpacing;
    $("field-align").value = box.align;
    $("field-bold").setAttribute("aria-pressed", String(box.bold));
    $("field-color").value = box.color;
  }
}

function renderPosition() {
  const { layout, selected, background } = state;
  if (!layout) return;
  const key = selectedField();
  $("field-geometry").hidden = !key;
  $("field-typography").hidden = !key || key === "barcode";
  $("field-selection").hidden = Boolean(key);
  $("align-left").hidden = selected.length < 2;
  if (key) renderFieldSettings(key, layout[key]);
  else $("field-selection-note").textContent = selected.length ? selected.length + "個の文字枠を選択中"
    : "「差し込み項目」や帳票上の枠を選ぶと、位置や書式を変更できます。";
  colorPicker?.sync();
  const { width, height } = background.size;
  for (const [field, { chip, mark }] of fields) {
    const pos = layout[field];
    mark.style.left = 100 * pos.x / width + "%";
    mark.style.top = 100 * pos.y / height + "%";
    mark.style.width = 100 * pos.width / width + "%";
    mark.style.height = 100 * pos.height / height + "%";
    chip.setAttribute("aria-pressed", String(selected.includes(field)));
    mark.setAttribute("aria-pressed", String(selected.includes(field)));
    mark.toggleAttribute("data-resizable", key === field && field !== "barcode");
  }
  const problem = layoutProblem(layout, background.size);
  const barcodeInk = !problem && barcodeAreaHasInk(background, layout.barcode);
  const notice = problem || (barcodeInk ? "バーコード枠に帳票の文字や罫線がかかっています。" : "");
  const warning = $("layout-problem");
  if (warning.textContent !== notice) warning.textContent = notice;
  warning.hidden = !notice;
  $("to-csv").disabled = Boolean(problem);
  $("save-template").disabled = Boolean(problem);
  updateStepButtons();
}

function redrawLayout() {
  renderPosition();
  renderPreview();
}

function selectFields(keys) {
  if (keys.length === state.selected.length && keys.every((key) => state.selected.includes(key))) return;
  state.selected = keys;
  renderPosition();
}

function selectField(key, extend) {
  if (!extend || key === "barcode") {
    selectFields([key]);
    return;
  }
  const textFields = state.selected.filter((field) => field !== "barcode");
  selectFields(textFields.includes(key) ? textFields.filter((field) => field !== key) : [...textFields, key]);
}

$("align-left").addEventListener("click", () => {
  if (state.selected.length >= 2) applyFields(alignFieldsLeft(readFields(state.selected)));
});

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}

function moveField(key, x, y) {
  applyFields({ [key]: moveFieldBox(state.layout[key], state.background.size, x, y) });
}

for (const name of geometryInputs) {
  $("field-" + name).addEventListener("change", (event) => {
    const key = selectedField();
    if (!key) return;
    const value = event.target.valueAsNumber;
    if (!Number.isFinite(value)) {
      renderPosition();
      return;
    }
    const box = state.layout[key];
    const pt = value * PT_PER_MM;
    if (name === "x") moveField(key, pt, box.y);
    else if (name === "y") moveField(key, box.x, pt);
    else if (key !== "barcode") {
      const dx = name === "width" ? pt - box.width : 0;
      const dy = name === "height" ? pt - box.height : 0;
      applyFields({ [key]: resizeTextBox(box, state.background.size, "se", dx, dy) });
    }
  });
}

function setTextStyle(name, value) {
  const key = selectedField();
  if (key && key !== "barcode") applyFields({ [key]: { ...state.layout[key], [name]: value } });
}

for (const [id, name, min, max] of [
  ["field-size", "size", 6, 48],
  ["field-line-spacing", "lineSpacing", LINE_SPACING.min, LINE_SPACING.max],
]) {
  $(id).addEventListener("change", (event) => {
    const value = event.target.valueAsNumber;
    if (Number.isFinite(value)) setTextStyle(name, clamp(value, min, max));
    else renderPosition();
  });
}
fontSelect.addEventListener("change", () => setTextStyle("font", fontSelect.value));
$("field-align").addEventListener("change", (event) => setTextStyle("align", event.target.value));
$("field-bold").addEventListener("click", () => {
  const key = selectedField();
  if (key && key !== "barcode") setTextStyle("bold", !state.layout[key].bold);
});
$("field-color").addEventListener("change", (event) => setTextStyle("color", event.target.value));

const colorPicker = globalThis.AppBoxColorPicker?.initialize({
  doc: document,
  win: window,
  fields: [$("field-color")],
  blocked: () => busy || state.step !== "layout" || !selectedField() || selectedField() === "barcode",
  context: selectedField,
  beforeOpen: () => finishDrag(false),
  preview: (_, color) => {
    previewColor = { key: selectedField(), color };
    renderPreview();
  },
  commit: (_, color) => {
    previewColor = null;
    setTextStyle("color", color);
  },
  cancel: () => {
    previewColor = null;
    renderPreview();
  },
  commitOnDismiss: false,
  commitOnOutsideInteraction: true,
});

const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const dragType = "application/x-appbox-mail-merge-field";
const corners = ["nw", "ne", "sw", "se"];

function nearestAlignment(value, length, references, tolerance) {
  let nearest = null;
  let distance = tolerance;
  for (const [start, size] of references) {
    for (const ratio of [0, 0.5, 1]) {
      const guide = start + size * ratio;
      const delta = Math.abs(value + length * ratio - guide);
      if (delta > distance) continue;
      nearest = guide;
      distance = delta;
    }
  }
  return nearest;
}

function showAlignment(box, keys, rect, page) {
  const others = FIELD_KEYS.filter((key) => !keys.includes(key)).map((key) => state.layout[key]);
  const vertical = nearestAlignment(box.x, box.width, [[0, page.width], ...others.map((item) => [item.x, item.width])],
    3 * page.width / rect.width);
  const horizontal = nearestAlignment(box.y, box.height, [[0, page.height], ...others.map((item) => [item.y, item.height])],
    3 * page.height / rect.height);
  $("vertical-guide").hidden = vertical === null;
  $("horizontal-guide").hidden = horizontal === null;
  if (vertical !== null) $("vertical-guide").style.left = 100 * vertical / page.width + "%";
  if (horizontal !== null) $("horizontal-guide").style.top = 100 * horizontal / page.height + "%";
  $("alignment-guides").hidden = vertical === null && horizontal === null;
}

function capturePointer(event, target, gesture) {
  pointer = { id: event.pointerId, target, x: event.clientX, y: event.clientY, ...gesture };
  target.setPointerCapture(event.pointerId);
}

function startFieldDrag(event, mark) {
  const key = mark.dataset.field;
  const corner = event.target.closest("[data-corner]")?.dataset.corner;
  if (event.shiftKey && !corner && key !== "barcode") {
    selectField(key, true);
    return;
  }
  if (!state.selected.includes(key)) selectFields([key]);
  capturePointer(event, mark, { mode: "field", key, corner, before: readFields(state.selected) });
  mark.dataset.dragging = corner ?? "move";
}

function pointOnPaper(event, rect, page) {
  return {
    x: clamp((event.clientX - rect.left) * page.width / rect.width, 0, page.width),
    y: clamp((event.clientY - rect.top) * page.height / rect.height, 0, page.height),
  };
}

function startMarquee(event) {
  const origin = pointOnPaper(event, paper.getBoundingClientRect(), state.background.size);
  capturePointer(event, paper, {
    mode: "marquee", origin, selection: state.selected, extend: event.shiftKey,
  });
  if (!event.shiftKey) selectFields([]);
}

function updateMarquee(event, rect, page) {
  const { origin, selection, extend } = pointer;
  const end = pointOnPaper(event, rect, page);
  const region = {
    x: Math.min(origin.x, end.x), y: Math.min(origin.y, end.y),
    width: Math.abs(end.x - origin.x), height: Math.abs(end.y - origin.y),
  };
  const marquee = $("field-selection-box");
  marquee.style.left = 100 * region.x / page.width + "%";
  marquee.style.top = 100 * region.y / page.height + "%";
  marquee.style.width = 100 * region.width / page.width + "%";
  marquee.style.height = 100 * region.height / page.height + "%";
  marquee.hidden = false;
  selectFields(TEXT_KEYS.filter((key) => (extend && selection.includes(key)) || boxesOverlap(region, state.layout[key])));
}

function updatePointer(event) {
  if (pointer?.id !== event.pointerId) return;
  const dx = event.clientX - pointer.x;
  const dy = event.clientY - pointer.y;
  if (!pointer.moved && Math.hypot(dx, dy) < 3) return;
  pointer.moved = true;
  const rect = paper.getBoundingClientRect();
  const page = state.background.size;
  if (pointer.mode === "marquee") {
    updateMarquee(event, rect, page);
    return;
  }
  const { before, key, corner } = pointer;
  const dxPage = dx * page.width / rect.width;
  const dyPage = dy * page.height / rect.height;
  const next = corner ? { [key]: resizeTextBox(before[key], page, corner, dxPage, dyPage) }
    : moveFieldGroup(before, page, dxPage, dyPage);
  Object.assign(state.layout, next);
  redrawLayout();
  if (!corner && (dx || dy)) showAlignment(fieldBounds(next), Object.keys(next), rect, page);
  else $("alignment-guides").hidden = true;
}

function finishDrag(commit) {
  if (!pointer) return;
  const { target, id, mode, before, selection, moved } = pointer;
  pointer = null;
  if (target.hasPointerCapture(id)) target.releasePointerCapture(id);
  if (mode === "marquee") {
    $("field-selection-box").hidden = true;
    if (!commit) selectFields(selection);
  } else {
    delete target.dataset.dragging;
    $("alignment-guides").hidden = true;
    if (moved && commit) rememberChange(before);
    else if (moved) {
      Object.assign(state.layout, before);
      redrawLayout();
    }
  }
}

window.addEventListener("blur", () => finishDrag(false));

for (const key of FIELD_KEYS) {
  const chip = document.createElement("button");
  chip.type = "button";
  chip.draggable = true;
  const label = document.createElement("span");
  const source = document.createElement("small");
  source.className = "mail-field-source";
  label.append(FIELD_NAMES[key], source);
  chip.append(label);
  chip.addEventListener("click", (event) => selectField(key, event.shiftKey));
  chip.addEventListener("dragstart", (event) => {
    event.dataTransfer.setData(dragType, key);
    event.dataTransfer.effectAllowed = "move";
    selectField(key);
  });
  $("fields").append(chip);

  const mark = document.createElement("button");
  mark.type = "button";
  mark.className = "mail-mark";
  mark.dataset.field = key;
  const markLabel = document.createElement("span");
  markLabel.className = "mail-mark-label";
  markLabel.textContent = FIELD_NAMES[key];
  mark.append(markLabel);
  if (key !== "barcode") {
    for (const corner of corners) {
      const handle = document.createElement("span");
      handle.className = "mail-resize-handle";
      handle.dataset.corner = corner;
      handle.setAttribute("aria-hidden", "true");
      mark.append(handle);
    }
  }
  mark.setAttribute("aria-label", FIELD_NAMES[key] + "の枠（矢印キーで移動）");
  mark.addEventListener("click", (event) => {
    if (event.detail === 0) selectField(key, event.shiftKey);
  });
  mark.addEventListener("keydown", (event) => {
    if (!Object.hasOwn(directions, event.key) || event.altKey || event.ctrlKey || event.metaKey || pointer) return;
    event.preventDefault();
    const [dx, dy] = directions[event.key];
    const by = (event.shiftKey ? 5 : 1) * PT_PER_MM;
    if (!state.selected.includes(key)) selectFields([key]);
    applyFields(moveFieldGroup(readFields(state.selected), state.background.size, dx * by, dy * by));
  });
  fieldOverlay.append(mark);
  fields.set(key, { chip, mark, source });
}

paper.addEventListener("dragover", (event) => {
  if (state.step === "layout" && event.dataTransfer.types.includes(dragType)) event.preventDefault();
});
paper.addEventListener("drop", (event) => {
  if (state.step !== "layout" || !event.dataTransfer.types.includes(dragType)) return;
  event.preventDefault();
  const key = event.dataTransfer.getData(dragType);
  if (!fields.has(key)) return;
  const { x, y } = pointOnPaper(event, paper.getBoundingClientRect(), state.background.size);
  moveField(key, x, y);
});
paper.addEventListener("pointerdown", (event) => {
  if (state.step !== "layout" || busy || pointer || event.button !== 0 || event.isPrimary === false) return;
  // Commit any numeric edit before changing which field the settings describe.
  if (document.activeElement?.matches(".mail-position input")) document.activeElement.blur();
  const mark = event.target.closest(".mail-mark");
  if (mark) startFieldDrag(event, mark);
  else startMarquee(event);
});
paper.addEventListener("pointermove", updatePointer);
paper.addEventListener("pointerup", (event) => {
  if (pointer?.id !== event.pointerId) return;
  updatePointer(event);
  finishDrag(true);
});
for (const eventName of ["pointercancel", "lostpointercapture"]) {
  paper.addEventListener(eventName, (event) => {
    if (pointer?.id === event.pointerId) finishDrag(false);
  });
}
