(() => {
  "use strict";

  const $ = id => document.getElementById(id);

  const oldText = $("oldText");
  const newText = $("newText");
  const oldCount = $("oldCount");
  const newCount = $("newCount");
  const mode = $("diffMode");
  const modeInputs = Array.from(
    document.querySelectorAll(
      'input[name="diffMode"]'
    )
  );
  const modeHelpSummary = $("modeHelpSummary");
  const modeNote = $("modeNote");

  const optNormalizeSpace = $("optNormalizeSpace");
  const optNormalizeWidth = $("optNormalizeWidth");
  const optNormalizeBlankLines = $("optNormalizeBlankLines");
  const optShowInvisible = $("optShowInvisible");
  const optSyncScroll = $("optSyncScroll");
  const syncScrollState = $("syncScrollState");

  const compareBtn = $("compareBtn");
  const swapBtn = $("swapBtn");
  const clearBtn = $("clearBtn");
  const sampleBtn = $("sampleBtn");
  const copyBtn = $("copyBtn");
  const printBtn = $("printBtn");
  const wordCopyBtn = $("wordCopyBtn");
  const wordCopyPreviewBtn = $("wordCopyPreviewBtn");
  const wordCopyStatus = $("wordCopyStatus");
  const wordCopyDialog = $("wordCopyDialog");
  const wordCopyPreview = $("wordCopyPreview");
  const wordCopyDialogNote = $("wordCopyDialogNote");
  const wordCopySelectBtn = $("wordCopySelectBtn");
  const wordCopyCloseBtn = $("wordCopyCloseBtn");
  const normalTab = $("normalTab");
  const amendmentTab = $("amendmentTab");
  const normalPanel = $("normalPanel");
  const amendmentPanel = $("amendmentPanel");
  const amendmentOutput = $("amendmentOutput");
  const amendmentWarning = $("amendmentWarning");
  const amendmentTitle = $("amendmentTitle");
  const amendmentOrientation = $("amendmentOrientation");
  const amendmentCopyBtn = $("amendmentCopyBtn");
  const amendmentPrintBtn = $("amendmentPrintBtn");
  const amendmentCopyStatus = $("amendmentCopyStatus");
  let amendmentRows = null;
  let amendmentReversed = false;
  let outputVersion = 0;

  function amendmentAvailable() {
    return hasComparisonResult && !isComparing && amendmentRows !== null;
  }

  function updateAmendmentControls() {
    amendmentCopyBtn.disabled = !amendmentAvailable() || isCopyingWord;
    amendmentPrintBtn.disabled = !amendmentAvailable();
    amendmentWarning.hidden = amendmentWarning.textContent === "";
  }

  function switchResultView(view) {
    clearWordCopyPreview();
    outputVersion++;
    document.body.dataset.resultView = view;
    normalPanel.hidden = view !== "normal";
    amendmentPanel.hidden = view !== "amendment";
    [normalTab, amendmentTab].forEach((tab, index) => {
      const selected = (index === 0 ? "normal" : "amendment") === view;
      tab.setAttribute("aria-selected", String(selected));
      tab.tabIndex = selected ? 0 : -1;
    });
  }

  function appendAmendmentText(parent, value) {
    value.split("\n").forEach((line, index) => {
      if (index) parent.appendChild(document.createElement("br"));
      parent.appendChild(document.createTextNode(line));
    });
  }

  function buildAmendmentTable(forExport = false) {
    const table = document.createElement("table");
    table.className = "amendment-table";
    if (forExport) {
      table.setAttribute("style", "border:1px solid #000;border-collapse:collapse;table-layout:fixed;width:100%;color:#000;font-family:Meiryo,sans-serif;font-size:11pt;");
    }
    const caption = document.createElement("caption");
    caption.textContent = amendmentTitle.value;
    table.appendChild(caption);
    const sides = amendmentReversed ? ["old", "new"] : ["new", "old"];
    const headings = sides.map(side => side === "new" ? "改正後" : "改正前");
    const thead = document.createElement("thead");
    const head = document.createElement("tr");
    headings.forEach(label => {
      const th = document.createElement("th");
      th.setAttribute("scope", "col");
      if (forExport) {
        th.setAttribute("style", "border:1px solid #000;width:50%;padding:6pt;text-align:center;");
      }
      th.textContent = label;
      head.appendChild(th);
    });
    thead.appendChild(head);
    table.appendChild(thead);
    const tbody = document.createElement("tbody");
    for (const row of amendmentRows || []) {
      const tr = document.createElement("tr");
      tr.dataset.changeType = row.type;
      sides.forEach(side => {
        const td = document.createElement("td");
        if (forExport) {
          td.setAttribute("style", "border-left:1px solid #000;border-right:1px solid #000;border-top:none;border-bottom:none;width:50%;padding:6pt;vertical-align:top;white-space:pre-wrap;mso-spacerun:yes;");
        }
        for (const edit of row.edits) {
          if (edit.type === (side === "old" ? "insert" : "delete")) continue;
          const node = document.createElement(edit.type === "equal" ? "span" : "u");
          if (edit.type !== "equal") node.className = `amendment-${edit.type}`;
          if (forExport) {
            node.setAttribute("style", "white-space:pre-wrap;mso-spacerun:yes;" +
              (edit.type === "equal" ? "" : "text-decoration:underline;"));
          }
          appendAmendmentText(node, edit.value);
          td.appendChild(node);
        }
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    }
    table.appendChild(tbody);
    return table;
  }

  function tsvCell(value) {
    const text = value === null ? "" : value.replace(/\r?\n$/, "");
    return /[\t\r\n"]/.test(text)
      ? '"' + text.replace(/"/g, '""') + '"'
      : text;
  }

  function buildAmendmentContent() {
    const sides = amendmentReversed ? ["old", "new"] : ["new", "old"];
    const headings = sides.map(side => side === "new" ? "改正後" : "改正前");
    const text = [tsvCell(amendmentTitle.value), headings.map(tsvCell).join("\t")];
    for (const row of amendmentRows || []) {
      text.push(sides.map(side => tsvCell(row[side])).join("\t"));
    }
    return {
      element: buildAmendmentTable(false),
      html: buildAmendmentTable(true).outerHTML,
      text: text.join("\n"),
      amendment: true
    };
  }

  function renderAmendment() {
    amendmentOutput.replaceChildren();
    if (amendmentRows !== null) amendmentOutput.appendChild(buildAmendmentTable(false));
    updateAmendmentControls();
  }

  const status = $("status");
  const resultsPanel = $("resultsPanel");
  const resultsTitle = $("resultsTitle");
  const resultNote = $("resultNote");
  const resultCondition = $("resultCondition");

  const statAdded = $("statAdded");
  const statDeleted = $("statDeleted");
  const statChanges = $("statChanges");
  const unitAdded = $("unitAdded");
  const unitDeleted = $("unitDeleted");

  const invisibleLegend = $("invisibleLegend");
  const invisibleLimitNote = $("invisibleLimitNote");
  const noDiff = $("noDiff");
  const diffArea = $("diffArea");

  const oldResult = $("oldResult");
  const newResult = $("newResult");
  const unifiedResult = $("unifiedResult");

  const diffNavigation = $("diffNavigation");
  const previousDiffBtn = $("previousDiffBtn");
  const nextDiffBtn = $("nextDiffBtn");
  const diffPosition = $("diffPosition");

  const MAX_LINE_CHAR_TOTAL = 100000;
  const MAX_CHAR_TOTAL = 60000;
  const MAX_LINE_TOTAL = 10000;
  const MAX_MYERS_D = 1200;
  const MAX_DIFF_MILLISECONDS = 1500;
  const MAX_RENDER_SEGMENTS = 20000;

  /*
   * 正規化前の原文（左右合計）の上限です。
   * 正規化・分割・計時より前に判定し、長文の貼り付けでタブが止まるのを防ぎます。
   */
  const MAX_INPUT_CHAR_TOTAL = 1000000;

  /*
   * 不可視文字の表示で作る記号の要素数（旧・新・統合の3面の合計）の上限です。
   * 超えた場合は記号を付けずに通常の表示を続けます。
   */
  const MAX_INVISIBLE_MARKS = 20000;
  const TIME_CHECK_INTERVAL_MASK = 4095;

  /*
   * 行対応処理の安全上限です。
   * 大きな変更ブロックは、誤対応と処理時間増大を避けるため、
   * 行内文字比較を行わず行全体の削除・追加として扱います。
   */
  const MAX_PAIRING_BLOCK_LINES = 80;
  const MAX_PAIRING_MATRIX_CELLS = 1600;

  /*
   * 行ペアとして採用する最低類似度です。
   * 1対1の変更は、空行でない限り少し低い基準を使用します。
   */
  const MIN_LINE_SIMILARITY = 0.38;
  const MIN_SINGLE_PAIR_SIMILARITY = 0.18;

  let lastDiff = [];
  let lastMode = "line-char";
  let lastOptions = null;
  let lastInvisibleLimited = false;
  let lastUnitName = "文字";
  let hasComparisonResult = false;
  // 再比較の失敗後も設定変更で復帰できるよう、同じ入力の比較履歴を保持します。
  let hasComparedCurrentInput = false;

  let compareVersion = 0;
  let isComparing = false;
  let isSyncingScroll = false;
  let isCopyingWord = false;

  let changeGroups = [];
  let currentChangeIndex = -1;

  class DiffLimitError extends Error {
    constructor(code) {
      super(code);
      this.name = "DiffLimitError";
      this.code = code;
    }
  }

  function normalizeNewlines(value) {
    return String(value)
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n");
  }

  function normalizeText(value, options) {
    let normalized = normalizeNewlines(value);

    if (options.normalizeWidth) {
      normalized = normalized.replace(
        /[！-～]/g,
        character =>
          String.fromCharCode(
            character.charCodeAt(0) - 0xfee0
          )
      );
    }

    if (options.normalizeSpace) {
      normalized = normalized.replace(
        /[ \t\u3000]+/g,
        " "
      );
    }

    if (options.normalizeBlankLines) {
      normalized = normalized.replace(
        /\n{2,}/g,
        "\n"
      );
    }

    return normalized;
  }

  function getOptions() {
    return {
      normalizeSpace: optNormalizeSpace.checked,
      normalizeWidth: optNormalizeWidth.checked,
      normalizeBlankLines:
        optNormalizeBlankLines.checked,
      showInvisible: optShowInvisible.checked
    };
  }

  function getSelectedMode() {
    const selected = modeInputs.find(
      input => input.checked
    );

    return selected
      ? selected.value
      : "line-char";
  }

  function setSelectedMode(value) {
    modeInputs.forEach(input => {
      input.checked =
        input.value === value;
    });
  }

  function isNormalizationEnabled(options) {
    return Boolean(
      options.normalizeSpace ||
      options.normalizeWidth ||
      options.normalizeBlankLines
    );
  }

  function toCodePoints(value) {
    return Array.from(value);
  }

  /*
   * 行末の改行を行トークンに含めます。
   * これにより、末尾改行の有無も差分として保持できます。
   */
  function splitLinesKeepEnds(value) {
    if (value === "") {
      return [];
    }

    const lines = [];
    let start = 0;

    for (let index = 0; index < value.length; index++) {
      if (value[index] === "\n") {
        lines.push(value.slice(start, index + 1));
        start = index + 1;
      }
    }

    if (start < value.length) {
      lines.push(value.slice(start));
    }

    return lines;
  }

  function tokenizeNormalized(normalized, selectedMode) {
    return selectedMode === "line"
      ? splitLinesKeepEnds(normalized)
      : toCodePoints(normalized);
  }

  /*
   * 改行コード（CRLF・CR）とサロゲートペアを1文字として数えます。
   * 文字の配列や正規化後の文字列を作らずに数えます。
   * limit を渡すと、それを超えた時点で数えるのをやめます（戻り値は limit + 1）。
   */
  function countCharacters(value, limit = Infinity) {
    let count = 0;

    for (let index = 0; index < value.length; index++) {
      const code = value.charCodeAt(index);

      if (code === 0x0d && value.charCodeAt(index + 1) === 0x0a) {
        index++;
      } else if (code >= 0xd800 && code <= 0xdbff) {
        const next = value.charCodeAt(index + 1);

        if (next >= 0xdc00 && next <= 0xdfff) {
          index++;
        }
      }

      if (++count > limit) {
        return count;
      }
    }

    return count;
  }

  /*
   * 改行（\n）で区切った行数を数えます。末尾に改行がない最後の行も1行です。
   * limit を超えた時点で数えるのをやめます。
   */
  function countLines(value, limit = Infinity) {
    let count = 0;
    let index = value.indexOf("\n");

    while (index !== -1) {
      if (++count > limit) {
        return count;
      }

      index = value.indexOf("\n", index + 1);
    }

    if (value !== "" && !value.endsWith("\n")) {
      count++;
    }

    return count;
  }

  function updateCount(textarea, output) {
    output.textContent =
      countCharacters(textarea.value).toLocaleString("ja-JP") +
      "文字";
  }

  /*
   * side を指定すると、編集した側だけを数え直します。
   */
  function updateCounts(side) {
    if (side !== "new") {
      updateCount(oldText, oldCount);
    }

    if (side !== "old") {
      updateCount(newText, newCount);
    }
  }

  function setStatus(message, type = "") {
    status.textContent = message;
    status.className = "status";

    if (type) {
      status.classList.add(type);
    }
  }

  function setComparingState(comparing) {
    isComparing = comparing;
    compareBtn.disabled = comparing;
    swapBtn.disabled = comparing;
    clearBtn.disabled = comparing;
    sampleBtn.disabled = comparing;
    mode.disabled = comparing;

    optNormalizeSpace.disabled = comparing;
    optNormalizeWidth.disabled = comparing;
    optNormalizeBlankLines.disabled = comparing;

    copyBtn.disabled = comparing || !hasComparisonResult;
    printBtn.disabled = comparing || !hasComparisonResult;
    setWordCopyEnabled(!comparing && hasComparisonResult);
    updateAmendmentControls();

    if (comparing) {
      amendmentRows = null;
      clearWordCopyPreview();
      amendmentOutput.replaceChildren();
    }

    resultsPanel.setAttribute(
      "aria-busy",
      comparing ? "true" : "false"
    );
  }

  function clearRenderedResults() {
    oldResult.replaceChildren();
    newResult.replaceChildren();
    unifiedResult.replaceChildren();
    clearWordCopyPreview();
    amendmentRows = null;
    amendmentOutput.replaceChildren();
    amendmentWarning.textContent = "";
    updateAmendmentControls();

    statAdded.textContent = "0";
    statDeleted.textContent = "0";
    statChanges.textContent = "0";

    changeGroups = [];
    currentChangeIndex = -1;

    diffNavigation.hidden = true;
    diffPosition.textContent = "差分 0 / 0";
    noDiff.hidden = true;
    diffArea.hidden = false;
  }

  function clearResultHead() {
    resultCondition.textContent = "";
    resultNote.textContent = "";
    resultNote.hidden = true;
    invisibleLegend.hidden = true;
    invisibleLimitNote.textContent = "";
    invisibleLimitNote.hidden = true;
    lastInvisibleLimited = false;
  }

  function invalidateResults() {
    compareVersion++;
    hasComparisonResult = false;
    hasComparedCurrentInput = false;
    lastDiff = [];
    lastOptions = null;

    copyBtn.disabled = true;
    setWordCopyEnabled(false);
    printBtn.disabled = true;
    resultsPanel.hidden = true;

    clearRenderedResults();

    if (isComparing) {
      setComparingState(false);
    }

    if (!isComparing) {
      setStatus(
        "入力または比較条件が変更されました。差分を再比較してください。"
      );
    }
  }

  function updateModeNote() {
    const selectedMode =
      getSelectedMode();

    if (selectedMode === "line-char") {
      modeHelpSummary.textContent =
        "行内文字単位とは？";
      modeNote.textContent =
        "「行内文字単位」は、まず行を対応付け、対応した行の内部だけを文字単位で比較します。同じ文字列が複数行にある場合の行をまたいだ差分位置のずれを抑えます。";
      return;
    }

    if (selectedMode === "char") {
      modeHelpSummary.textContent =
        "全文文字単位とは？";
      modeNote.textContent =
        "「全文文字単位」は、改行を含む文章全体を1つの文字列として比較します。繰り返し文字や同一行がある場合、差分位置が別の行へ移ることがあります。";
      return;
    }

    modeHelpSummary.textContent =
      "行単位とは？";
    modeNote.textContent =
      "「行単位」は、行全体の追加・削除を確認するための比較です。行内の細かな文字変更は表示しません。";
  }

  function updateSyncScrollState() {
    syncScrollState.textContent =
      optSyncScroll.checked
        ? "ON"
        : "OFF";
  }

  function ensureWithinTime(startedAt, operationCount) {
    if (
      (
        operationCount &
        TIME_CHECK_INTERVAL_MASK
      ) === 0 &&
      performance.now() - startedAt >
        MAX_DIFF_MILLISECONDS
    ) {
      throw new DiffLimitError("TIME_LIMIT");
    }
  }

  function makeEdit(type, value, count = 1) {
    return {
      type,
      value,
      count
    };
  }

  /*
   * 共通する先頭・末尾を固定してからMyers法を適用します。
   */
  function diffTokens(oldTokens, newTokens, context) {
    let prefixLength = 0;

    while (
      prefixLength < oldTokens.length &&
      prefixLength < newTokens.length &&
      oldTokens[prefixLength] === newTokens[prefixLength]
    ) {
      prefixLength++;
      context.operations++;
      ensureWithinTime(
        context.startedAt,
        context.operations
      );
    }

    let suffixLength = 0;

    while (
      suffixLength <
        oldTokens.length - prefixLength &&
      suffixLength <
        newTokens.length - prefixLength &&
      oldTokens[
        oldTokens.length - 1 - suffixLength
      ] ===
        newTokens[
          newTokens.length - 1 - suffixLength
        ]
    ) {
      suffixLength++;
      context.operations++;
      ensureWithinTime(
        context.startedAt,
        context.operations
      );
    }

    const result = [];

    for (
      let index = 0;
      index < prefixLength;
      index++
    ) {
      result.push(
        makeEdit(
          "equal",
          oldTokens[index]
        )
      );
    }

    const oldMiddle = oldTokens.slice(
      prefixLength,
      oldTokens.length - suffixLength
    );

    const newMiddle = newTokens.slice(
      prefixLength,
      newTokens.length - suffixLength
    );

    if (
      oldMiddle.length > 0 ||
      newMiddle.length > 0
    ) {
      result.push(
        ...myersDiff(
          oldMiddle,
          newMiddle,
          context
        )
      );
    }

    for (
      let index =
        oldTokens.length - suffixLength;
      index < oldTokens.length;
      index++
    ) {
      result.push(
        makeEdit(
          "equal",
          oldTokens[index]
        )
      );
    }

    return result;
  }

  function myersDiff(a, b, context) {
    const oldLength = a.length;
    const newLength = b.length;

    if (oldLength === 0) {
      return b.map(value =>
        makeEdit("insert", value)
      );
    }

    if (newLength === 0) {
      return a.map(value =>
        makeEdit("delete", value)
      );
    }

    const maximumDistance =
      oldLength + newLength;

    const distanceLimit = Math.min(
      maximumDistance,
      MAX_MYERS_D
    );
    // 探索する対角線だけ確保し、入力長に比例する履歴コピーを避けます。
    const offset = distanceLimit + 1;
    const v = new Int32Array(distanceLimit * 2 + 3);
    const trace = [];

    v.fill(-1);
    v[offset + 1] = 0;

    for (
      let distance = 0;
      distance <= distanceLimit;
      distance++
    ) {
      // 逆追跡で参照する直前の対角線と両端の番兵だけを保持します。
      const snapshot = v.slice(
        offset - distance - 1,
        offset + distance + 2
      );
      trace.push(snapshot);

      for (
        let diagonal = -distance;
        diagonal <= distance;
        diagonal += 2
      ) {
        context.operations++;
        ensureWithinTime(
          context.startedAt,
          context.operations
        );

        const diagonalIndex =
          offset + diagonal;

        let x;

        if (
          diagonal === -distance ||
          (
            diagonal !== distance &&
            v[diagonalIndex - 1] <
              v[diagonalIndex + 1]
          )
        ) {
          x = v[diagonalIndex + 1];
        } else {
          x = v[diagonalIndex - 1] + 1;
        }

        if (x < 0) {
          x = 0;
        }

        let y = x - diagonal;

        while (
          x < oldLength &&
          y < newLength &&
          y >= 0 &&
          a[x] === b[y]
        ) {
          x++;
          y++;

          context.operations++;
          ensureWithinTime(
            context.startedAt,
            context.operations
          );
        }

        v[diagonalIndex] = x;

        if (
          x >= oldLength &&
          y >= newLength
        ) {
          return backtrack(
            trace,
            a,
            b,
            distance
          );
        }
      }
    }

    throw new DiffLimitError("DISTANCE_LIMIT");
  }

  function backtrack(
    trace,
    oldTokens,
    newTokens,
    maximumDistance
  ) {
    let x = oldTokens.length;
    let y = newTokens.length;
    const edits = [];

    for (
      let distance = maximumDistance;
      distance > 0;
      distance--
    ) {
      const previousV = trace[distance];
      const offset = distance + 1;
      const diagonal = x - y;

      let previousDiagonal;

      if (
        diagonal === -distance ||
        (
          diagonal !== distance &&
          previousV[
            offset + diagonal - 1
          ] <
            previousV[
              offset + diagonal + 1
            ]
        )
      ) {
        previousDiagonal = diagonal + 1;
      } else {
        previousDiagonal = diagonal - 1;
      }

      let previousX =
        previousV[
          offset + previousDiagonal
        ];

      if (previousX < 0) {
        previousX = 0;
      }

      const previousY =
        previousX - previousDiagonal;

      while (
        x > previousX &&
        y > previousY
      ) {
        edits.push(
          makeEdit(
            "equal",
            oldTokens[x - 1]
          )
        );
        x--;
        y--;
      }

      if (x === previousX) {
        edits.push(
          makeEdit(
            "insert",
            newTokens[y - 1]
          )
        );
        y--;
      } else {
        edits.push(
          makeEdit(
            "delete",
            oldTokens[x - 1]
          )
        );
        x--;
      }
    }

    while (x > 0 && y > 0) {
      edits.push(
        makeEdit(
          "equal",
          oldTokens[x - 1]
        )
      );
      x--;
      y--;
    }

    while (x > 0) {
      edits.push(
        makeEdit(
          "delete",
          oldTokens[x - 1]
        )
      );
      x--;
    }

    while (y > 0) {
      edits.push(
        makeEdit(
          "insert",
          newTokens[y - 1]
        )
      );
      y--;
    }

    edits.reverse();
    return edits;
  }



  function compactDiff(edits) {
    const compacted = [];

    for (const edit of edits) {
      if (
        edit.value === "" ||
        edit.value === undefined
      ) {
        continue;
      }

      const previous =
        compacted[compacted.length - 1];

      if (
        previous &&
        previous.type === edit.type &&
        previous.group === edit.group
      ) {
        previous.value += edit.value;
        previous.count +=
          edit.count === undefined
            ? 1
            : edit.count;
      } else {
        compacted.push({
          type: edit.type,
          value: edit.value,
          count:
            edit.count === undefined
              ? 1
              : edit.count,
          group: edit.group
        });
      }

      if (
        compacted.length >
        MAX_RENDER_SEGMENTS
      ) {
        throw new DiffLimitError(
          "RENDER_LIMIT"
        );
      }
    }

    return compacted;
  }

  function assignChangeGroups(compacted) {
    let groupIndex = -1;
    let insideChange = false;

    for (const segment of compacted) {
      if (segment.type === "equal") {
        segment.group = null;
        insideChange = false;
        continue;
      }

      if (!insideChange) {
        groupIndex++;
        insideChange = true;
      }

      segment.group = groupIndex;
    }

    return compacted;
  }

  function stripLineEnding(value) {
    return value.endsWith("\n")
      ? value.slice(0, -1)
      : value;
  }

  function hasLineEnding(value) {
    return value.endsWith("\n");
  }

  function commonPrefixLength(a, b) {
    const oldCharacters = toCodePoints(a);
    const newCharacters = toCodePoints(b);
    const length = Math.min(
      oldCharacters.length,
      newCharacters.length
    );

    let count = 0;

    while (
      count < length &&
      oldCharacters[count] ===
        newCharacters[count]
    ) {
      count++;
    }

    return count;
  }

  function commonSuffixLength(a, b) {
    const oldCharacters = toCodePoints(a);
    const newCharacters = toCodePoints(b);
    const length = Math.min(
      oldCharacters.length,
      newCharacters.length
    );

    let count = 0;

    while (
      count < length &&
      oldCharacters[
        oldCharacters.length - 1 - count
      ] ===
        newCharacters[
          newCharacters.length - 1 - count
        ]
    ) {
      count++;
    }

    return count;
  }

  function characterHistogram(value) {
    const histogram = new Map();

    for (const character of toCodePoints(value)) {
      histogram.set(
        character,
        (histogram.get(character) || 0) + 1
      );
    }

    return histogram;
  }

  /*
   * 文字順序だけに依存すると繰り返し文字で偏るため、
   * 文字頻度、共通接頭辞、共通接尾辞、長さを組み合わせます。
   */
  function lineSimilarity(oldLine, newLine) {
    const oldBody = stripLineEnding(oldLine);
    const newBody = stripLineEnding(newLine);

    if (oldBody === newBody) {
      return 1;
    }

    const oldCharacters = toCodePoints(oldBody);
    const newCharacters = toCodePoints(newBody);
    const maximumLength = Math.max(
      oldCharacters.length,
      newCharacters.length
    );

    if (maximumLength === 0) {
      return 1;
    }

    if (
      oldCharacters.length === 0 ||
      newCharacters.length === 0
    ) {
      return 0;
    }

    const oldHistogram =
      characterHistogram(oldBody);
    const newHistogram =
      characterHistogram(newBody);

    let overlap = 0;

    for (
      const [character, count]
      of oldHistogram
    ) {
      overlap += Math.min(
        count,
        newHistogram.get(character) || 0
      );
    }

    const bagScore =
      overlap / maximumLength;

    const prefixScore =
      commonPrefixLength(
        oldBody,
        newBody
      ) / maximumLength;

    const suffixScore =
      commonSuffixLength(
        oldBody,
        newBody
      ) / maximumLength;

    const lengthScore =
      Math.min(
        oldCharacters.length,
        newCharacters.length
      ) / maximumLength;

    return (
      bagScore * 0.55 +
      prefixScore * 0.2 +
      suffixScore * 0.15 +
      lengthScore * 0.1
    );
  }

  function extractChangedBlocks(lineDiff) {
    const blocks = [];
    let block = null;

    for (const edit of lineDiff) {
      if (edit.type === "equal") {
        if (block) {
          blocks.push(block);
          block = null;
        }

        blocks.push({
          equal: true,
          value: edit.value
        });

        continue;
      }

      if (!block) {
        block = {
          equal: false,
          oldLines: [],
          newLines: []
        };
      }

      if (edit.type === "delete") {
        block.oldLines.push(edit.value);
      } else {
        block.newLines.push(edit.value);
      }
    }

    if (block) {
      blocks.push(block);
    }

    return blocks;
  }

  /*
   * 順序を保つ動的計画法で行を対応付けます。
   * 類似度が低い行を無理にペア化しないよう、
   * ペア化しない選択にも小さなスコアを与えます。
   */
  function pairChangedLines(
    oldLines,
    newLines,
    context
  ) {
    const oldLength = oldLines.length;
    const newLength = newLines.length;

    if (
      oldLength === 0 ||
      newLength === 0
    ) {
      return [];
    }

    /*
    * 大きな変更ブロックは、誤対応や長時間処理を避けるため、
    * 行内対応を行いません。
    */
    if (
      oldLength > MAX_PAIRING_BLOCK_LINES ||
      newLength > MAX_PAIRING_BLOCK_LINES ||
      oldLength * newLength >
        MAX_PAIRING_MATRIX_CELLS
    ) {
      return [];
    }

    if (
      oldLength === 1 &&
      newLength === 1
    ) {
      const similarity = lineSimilarity(
        oldLines[0],
        newLines[0]
      );

      const oldBody =
        stripLineEnding(oldLines[0]);
      const newBody =
        stripLineEnding(newLines[0]);

      if (
        (
          oldBody.length === 0 ||
          newBody.length === 0
        ) &&
        oldBody !== newBody
      ) {
        return [];
      }

      return similarity >=
        MIN_SINGLE_PAIR_SIMILARITY
        ? [{
            oldIndex: 0,
            newIndex: 0,
            similarity
          }]
        : [];
    }

    /*
    * 変更ブロックでは、
    * 順序を保つ動的計画法で対応行を決定します。
    */
    // 同点や僅差の候補は、誤った対比を避けるため未対応のまま残します。
    const similarities = oldLines.map(oldLine =>
      newLines.map(newLine => lineSimilarity(oldLine, newLine)));
    const reliable = (oldIndex, newIndex) => {
      const score = similarities[oldIndex][newIndex];
      for (let index = 0; index < newLength; index++) {
        if (index !== newIndex && similarities[oldIndex][index] >= score - 0.015) return false;
      }
      for (let index = 0; index < oldLength; index++) {
        if (index !== oldIndex && similarities[index][newIndex] >= score - 0.015) return false;
      }
      return true;
    };
    const columns = newLength + 1;

    const scores = new Float64Array(
      (oldLength + 1) * columns
    );

    const decisions = new Uint8Array(
      (oldLength + 1) * columns
    );

    const skipPenalty = 0.06;

    for (
      let oldIndex = 1;
      oldIndex <= oldLength;
      oldIndex++
    ) {
      const matrixIndex =
        oldIndex * columns;

      scores[matrixIndex] =
        scores[
          (oldIndex - 1) * columns
        ] - skipPenalty;

      decisions[matrixIndex] = 1;
    }

    for (
      let newIndex = 1;
      newIndex <= newLength;
      newIndex++
    ) {
      scores[newIndex] =
        scores[newIndex - 1] -
        skipPenalty;

      decisions[newIndex] = 2;
    }

    for (
      let oldIndex = 1;
      oldIndex <= oldLength;
      oldIndex++
    ) {
      for (
        let newIndex = 1;
        newIndex <= newLength;
        newIndex++
      ) {
        context.operations++;
        ensureWithinTime(
          context.startedAt,
          context.operations
        );

        const matrixIndex =
          oldIndex * columns +
          newIndex;

        const similarity = similarities[oldIndex - 1][newIndex - 1];

        const oldPosition =
          (oldIndex - 1) /
          Math.max(1, oldLength - 1);

        const newPosition =
          (newIndex - 1) /
          Math.max(1, newLength - 1);

        const positionDistance =
          Math.abs(
            oldPosition - newPosition
          );

        const positionBonus =
          (1 - positionDistance) * 0.12;

        const pairScore =
          similarity >= MIN_LINE_SIMILARITY && reliable(oldIndex - 1, newIndex - 1)
            ? scores[
                (oldIndex - 1) *
                  columns +
                newIndex - 1
              ] +
              similarity +
              positionBonus
            : Number.NEGATIVE_INFINITY;

        const skipOldScore =
          scores[
            (oldIndex - 1) *
              columns +
            newIndex
          ] - skipPenalty;

        const skipNewScore =
          scores[
            oldIndex * columns +
            newIndex - 1
          ] - skipPenalty;

        if (
          pairScore >= skipOldScore &&
          pairScore >= skipNewScore
        ) {
          scores[matrixIndex] =
            pairScore;
          decisions[matrixIndex] = 3;
        } else if (
          skipOldScore >= skipNewScore
        ) {
          scores[matrixIndex] =
            skipOldScore;
          decisions[matrixIndex] = 1;
        } else {
          scores[matrixIndex] =
            skipNewScore;
          decisions[matrixIndex] = 2;
        }
      }
    }

    const pairs = [];
    let oldIndex = oldLength;
    let newIndex = newLength;

    while (
      oldIndex > 0 ||
      newIndex > 0
    ) {
      const decision =
        decisions[
          oldIndex * columns +
          newIndex
        ];

      if (
        decision === 3 &&
        oldIndex > 0 &&
        newIndex > 0
      ) {
        pairs.push({
          oldIndex: oldIndex - 1,
          newIndex: newIndex - 1,
          similarity: lineSimilarity(
            oldLines[oldIndex - 1],
            newLines[newIndex - 1]
          )
        });

        oldIndex--;
        newIndex--;
      } else if (
        decision === 1 &&
        oldIndex > 0
      ) {
        oldIndex--;
      } else if (
        newIndex > 0
      ) {
        newIndex--;
      } else {
        oldIndex--;
      }
    }

    pairs.reverse();
    return pairs;
  }


  function diffLinePair(
    oldLine,
    newLine,
    context
  ) {
    if (oldLine === newLine) {
      return [
        makeEdit(
          "equal",
          oldLine,
          toCodePoints(oldLine).length
        )
      ];
    }

    const oldHasNewline =
      hasLineEnding(oldLine);

    const newHasNewline =
      hasLineEnding(newLine);

    const oldBody =
      stripLineEnding(oldLine);

    const newBody =
      stripLineEnding(newLine);

    /*
    * 行本文は常にMyers法で比較します。
    * 同じ長さであっても位置ごとの単純置換にはしません。
    */
    const result = diffTokens(
      toCodePoints(oldBody),
      toCodePoints(newBody),
      context
    );

    /*
    * 両方に改行がある場合、その改行は一致です。
    * 一方だけにある場合は、改行自体を追加・削除として扱います。
    */
    if (
      oldHasNewline &&
      newHasNewline
    ) {
      result.push(
        makeEdit("equal", "\n")
      );
    } else if (oldHasNewline) {
      result.push(
        makeEdit("delete", "\n")
      );
    } else if (newHasNewline) {
      result.push(
        makeEdit("insert", "\n")
      );
    }

    return result;
  }


  function buildLineCharacterDiff(oldNormalized, newNormalized, context, rows = [], lineDiff = null) {
    const blocks = extractChangedBlocks(lineDiff || diffTokens(
      splitLinesKeepEnds(oldNormalized),
      splitLinesKeepEnds(newNormalized),
      context
    ));
    const result = [];
    const addRow = (old, newer, edits) => {
      edits = compactDiff(edits);
      rows.push({
        old, new: newer, edits,
        type: old === null ? "insert" : newer === null ? "delete" :
          old === newer ? "equal" : "modify"
      });
      result.push(...edits);
    };
    const unpaired = (value, type) => addRow(
      type === "delete" ? value : null,
      type === "insert" ? value : null,
      [makeEdit(type, value, toCodePoints(value).length)]
    );
    for (const block of blocks) {
      if (block.equal) {
        addRow(block.value, block.value,
          [makeEdit("equal", block.value, toCodePoints(block.value).length)]);
        continue;
      }
      const pairs = pairChangedLines(block.oldLines, block.newLines, context);
      let oldCursor = 0;
      let newCursor = 0;
      for (const pair of pairs) {
        while (oldCursor < pair.oldIndex) unpaired(block.oldLines[oldCursor++], "delete");
        while (newCursor < pair.newIndex) unpaired(block.newLines[newCursor++], "insert");
        const old = block.oldLines[oldCursor++];
        const newer = block.newLines[newCursor++];
        addRow(old, newer, diffLinePair(old, newer, context));
      }
      while (oldCursor < block.oldLines.length) unpaired(block.oldLines[oldCursor++], "delete");
      while (newCursor < block.newLines.length) unpaired(block.newLines[newCursor++], "insert");
    }
    return result;
  }


  function countSegmentUnits(
    segment,
    selectedMode
  ) {
    if (selectedMode === "line") {
      return splitLinesKeepEnds(
        segment.value
      ).length;
    }

    return toCodePoints(
      segment.value
    ).length;
  }

  /*
   * 文字の表示方向を変える制御文字（双方向制御文字）です。
   * 不可視文字の表示では、制御文字そのものを画面に入れず、名称とコードポイントで示します。
   */
  const BIDI_CONTROL_NAMES = {
    "\u061c": "アラビア文字のマーク",
    "\u200e": "左から右へのマーク",
    "\u200f": "右から左へのマーク",
    "\u202a": "左から右への埋め込み",
    "\u202b": "右から左への埋め込み",
    "\u202c": "方向指定の終了",
    "\u202d": "左から右への強制",
    "\u202e": "右から左への強制",
    "\u2066": "左から右への分離",
    "\u2067": "右から左への分離",
    "\u2068": "内容に合わせた分離",
    "\u2069": "分離の終了"
  };

  /*
   * 不可視文字の表示で記号に置き換える文字なら、その記号・読み上げ名・追加クラスを返します。
   */
  function getInvisibleMark(character) {
    if (character === " ") {
      return { mark: "·", label: "半角空白", extraClass: "" };
    }
    if (character === "\u3000") {
      return { mark: "□", label: "全角空白", extraClass: "fullwidth-space" };
    }
    if (character === "\t") {
      return { mark: "→", label: "タブ", extraClass: "" };
    }
    if (character === "\n") {
      return { mark: "↵", label: "改行", extraClass: "newline", after: "\n" };
    }
    if (character === "\u00a0") {
      return { mark: "⍽", label: "改行しない空白", extraClass: "" };
    }
    if (character === "\u200b") {
      return { mark: "¦", label: "ゼロ幅空白", extraClass: "" };
    }
    if (Object.prototype.hasOwnProperty.call(BIDI_CONTROL_NAMES, character)) {
      const codePoint =
        "U+" + character.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0");
      return {
        mark: "[" + codePoint + "]",
        label: "表示方向を変える制御文字（" + BIDI_CONTROL_NAMES[character] + "、" + codePoint + "）",
        extraClass: "bidi-control"
      };
    }
    return null;
  }

  /*
   * 記号に置き換える文字の数を数えます。limit を超えた時点で数えるのをやめます。
   */
  function countInvisibleMarks(value, limit) {
    let count = 0;

    for (const character of value) {
      if (getInvisibleMark(character) && ++count > limit) {
        return count;
      }
    }

    return count;
  }

  function appendInvisibleText(
    parent,
    value
  ) {
    const fragment =
      document.createDocumentFragment();
    let buffer = "";

    const flushBuffer = () => {
      if (!buffer) {
        return;
      }

      fragment.appendChild(
        document.createTextNode(buffer)
      );
      buffer = "";
    };

    for (const character of value) {
      const invisible = getInvisibleMark(character);

      if (!invisible) {
        buffer += character;
        continue;
      }

      flushBuffer();

      const span =
        document.createElement("span");
      span.className =
        "invisible-char" +
        (
          invisible.extraClass
            ? ` ${invisible.extraClass}`
            : ""
        );
      span.textContent = invisible.mark;
      // span には名前を付けられないため、名前を持てる img ロールを指定して読み上げ名を伝えます。
      span.setAttribute("role", "img");
      span.setAttribute(
        "aria-label",
        invisible.label
      );

      fragment.appendChild(span);

      // 改行文字は記号の要素の外に置き、読み上げ用の記号と本文の行の区切りを分けます。
      if (invisible.after) {
        buffer += invisible.after;
      }
    }

    flushBuffer();
    parent.appendChild(fragment);
  }

  function appendSegment(
    fragment,
    segment,
    displayType,
    showInvisible
  ) {
    const isChange =
      displayType === "delete" ||
      displayType === "insert";

    const element = isChange
      ? document.createElement("span")
      : document.createElement("span");

    element.classList.add(
      "diff-segment"
    );

    if (displayType === "delete") {
      element.classList.add("deleted");
      element.setAttribute(
        "aria-label",
        "削除箇所"
      );
    } else if (
      displayType === "insert"
    ) {
      element.classList.add("inserted");
      element.setAttribute(
        "aria-label",
        "追加箇所"
      );
    }

    if (
      isChange &&
      segment.group !== null &&
      segment.group !== undefined
    ) {
      element.dataset.changeGroup =
        String(segment.group);
    }

    if (showInvisible) {
      appendInvisibleText(
        element,
        segment.value
      );
    } else {
      element.textContent =
        segment.value;
    }

    fragment.appendChild(element);
  }

  function buildConditionText(
    selectedMode,
    options
  ) {
    const conditions = [];

    if (selectedMode === "line-char") {
      conditions.push(
        "行内文字単位（推奨）"
      );
    } else if (
      selectedMode === "line"
    ) {
      conditions.push("行単位");
    } else {
      conditions.push("全文文字単位");
    }

    if (options.normalizeSpace) {
      conditions.push(
        "空白・タブを統一"
      );
    }

    if (options.normalizeWidth) {
      conditions.push(
        "全角英数字を半角化"
      );
    }

    if (
      options.normalizeBlankLines
    ) {
      conditions.push(
        "連続改行を統一"
      );
    }

    if (options.showInvisible) {
      conditions.push(
        lastInvisibleLimited
          ? "不可視文字を表示（上限超過のため記号省略）"
          : "不可視文字を表示"
      );
    }

    return (
      "比較条件: " +
      conditions.join(" / ")
    );
  }

  function renderDiff(
    compacted,
    selectedMode,
    options
  ) {
    oldResult.replaceChildren();
    newResult.replaceChildren();
    unifiedResult.replaceChildren();

    // 不可視文字の記号は、旧・新・統合の3面に作る要素の総数で上限を判定します。
    let showInvisible = Boolean(options.showInvisible);
    lastInvisibleLimited = false;

    if (showInvisible) {
      let marks = 0;

      for (const segment of compacted) {
        const panes = segment.type === "equal" ? 3 : 2;
        marks +=
          countInvisibleMarks(
            segment.value,
            Math.floor((MAX_INVISIBLE_MARKS - marks) / panes)
          ) * panes;

        if (marks > MAX_INVISIBLE_MARKS) {
          showInvisible = false;
          lastInvisibleLimited = true;
          break;
        }
      }
    }

    const oldFragment =
      document.createDocumentFragment();
    const newFragment =
      document.createDocumentFragment();
    const unifiedFragment =
      document.createDocumentFragment();

    let addedCount = 0;
    let deletedCount = 0;

    for (const segment of compacted) {
      if (segment.type === "equal") {
        appendSegment(
          oldFragment,
          segment,
          "equal",
          showInvisible
        );

        appendSegment(
          newFragment,
          segment,
          "equal",
          showInvisible
        );

        appendSegment(
          unifiedFragment,
          segment,
          "equal",
          showInvisible
        );
      } else if (
        segment.type === "delete"
      ) {
        deletedCount += countSegmentUnits(
          segment,
          selectedMode
        );

        appendSegment(
          oldFragment,
          segment,
          "delete",
          showInvisible
        );

        appendSegment(
          unifiedFragment,
          segment,
          "delete",
          showInvisible
        );
      } else {
        addedCount += countSegmentUnits(
          segment,
          selectedMode
        );

        appendSegment(
          newFragment,
          segment,
          "insert",
          showInvisible
        );

        appendSegment(
          unifiedFragment,
          segment,
          "insert",
          showInvisible
        );
      }
    }

    oldResult.appendChild(oldFragment);
    newResult.appendChild(newFragment);
    unifiedResult.appendChild(
      unifiedFragment
    );

    const groupIds = new Set();

    for (const segment of compacted) {
      if (
        segment.type !== "equal" &&
        segment.group !== null &&
        segment.group !== undefined
      ) {
        groupIds.add(segment.group);
      }
    }

    const changeCount =
      groupIds.size;

    statAdded.textContent =
      addedCount.toLocaleString("ja-JP");

    statDeleted.textContent =
      deletedCount.toLocaleString("ja-JP");

    statChanges.textContent =
      changeCount.toLocaleString("ja-JP");

    const unit =
      selectedMode === "line"
        ? "行"
        : "文字";

    unitAdded.textContent = unit;
    unitDeleted.textContent = unit;

    const hasDifference =
      addedCount > 0 ||
      deletedCount > 0;

    noDiff.hidden = hasDifference;
    // 不可視文字を表示しているときは、差分がなくても本文を表示し、
    // 両方の文書に共通する制御文字なども確認できるようにします。
    // 上限を超えて記号を省略した場合も、本文と省略の理由（本文欄の中の注記）を表示します。
    diffArea.hidden = !hasDifference && !options.showInvisible;

    resultNote.hidden =
      !isNormalizationEnabled(options);

    resultNote.textContent =
      isNormalizationEnabled(options)
        ? "正規化後の文章を表示しています。原文そのものではありません。"
        : "";

    resultCondition.textContent =
      buildConditionText(
        selectedMode,
        options
      );

    invisibleLegend.hidden =
      !showInvisible;

    invisibleLimitNote.textContent = lastInvisibleLimited
      ? "空白・改行などの不可視文字が多いため（上限20,000個）、記号での表示を省略しています。比較結果は変わりません。記号や制御文字を確認したい場合は、文章を分けて比較してください。"
      : "";
    invisibleLimitNote.hidden = !lastInvisibleLimited;

    copyBtn.disabled = false;
    printBtn.disabled = false;
    setWordCopyEnabled(!isComparing && hasComparisonResult);
    resultsPanel.hidden = false;

    oldResult.scrollTop = 0;
    newResult.scrollTop = 0;
    unifiedResult.scrollTop = 0;

    buildChangeGroups(changeCount);

    if (hasDifference) {
      focusChange(0, false);
    }
  }

  function buildChangeGroups(changeCount) {
    changeGroups = [];

    for (
      let group = 0;
      group < changeCount;
      group++
    ) {
      const selector =
        `[data-change-group="${group}"]`;

      const oldElement =
        oldResult.querySelector(selector);
      const newElement =
        newResult.querySelector(selector);
      const unifiedElement =
        unifiedResult.querySelector(selector);

      const kind =
        oldElement && newElement
          ? "modified"
          : oldElement
            ? "removed"
            : "added";

      changeGroups.push({
        oldElement,
        newElement,
        unifiedElement,
        kind
      });
    }

    currentChangeIndex = -1;
    diffNavigation.hidden =
      changeGroups.length === 0;

    previousDiffBtn.disabled =
      changeGroups.length === 0;
    nextDiffBtn.disabled =
      changeGroups.length === 0;

    updateDiffPosition(
      changeGroups.length === 0 ? -1 : 0
    );
  }

  function updateDiffPosition(index) {
    if (
      index < 0 ||
      changeGroups.length === 0
    ) {
      diffPosition.className =
        "diff-position";
      diffPosition.textContent =
        "差分 0 / 0";
      return;
    }

    const group = changeGroups[index];
    const labels = {
      added: "追加",
      removed: "削除",
      modified: "変更"
    };

    diffPosition.className =
      `diff-position diff-position--${group.kind}`;

    diffPosition.textContent =
      `${labels[group.kind]} ${index + 1} / ${changeGroups.length}`;
  }

  function clearCurrentHighlight() {
    document
      .querySelectorAll(
        ".current-diff"
      )
      .forEach(element => {
        element.classList.remove(
          "current-diff"
        );
      });
  }

  function focusChange(
    requestedIndex,
    scroll = true
  ) {
    if (changeGroups.length === 0) {
      return;
    }

    const length = changeGroups.length;
    const normalizedIndex =
      (
        requestedIndex % length +
        length
      ) % length;

    clearCurrentHighlight();

    currentChangeIndex =
      normalizedIndex;

    const group =
      changeGroups[normalizedIndex];

    for (
      const element of [
        group.oldElement,
        group.newElement,
        group.unifiedElement
      ]
    ) {
      if (element) {
        element.classList.add(
          "current-diff"
        );
      }
    }

    updateDiffPosition(
      normalizedIndex
    );

    if (!scroll) {
      return;
    }

    const target =
      group.oldElement ||
      group.newElement ||
      group.unifiedElement;

    if (target) {
      target.scrollIntoView({
        behavior: "smooth",
        block: "center",
        inline: "nearest"
      });
    }
  }

  function buildCopyText() {
    const lines = [
      resultCondition.textContent,
      "",
      `追加: ${statAdded.textContent}${lastUnitName}`,
      `削除: ${statDeleted.textContent}${lastUnitName}`,
      `差分箇所: ${statChanges.textContent}か所`,
      ""
    ];

    if (
      lastMode === "line"
    ) {
      const oldLines = [];
      const newLines = [];
      const unifiedLines = [];

      for (const segment of lastDiff) {
        const values =
          splitLinesKeepEnds(
            segment.value
          );

        for (const value of values) {
          const text =
            value.endsWith("\n")
              ? value.slice(0, -1)
              : value;

          if (segment.type === "equal") {
            oldLines.push(`  ${text}`);
            newLines.push(`  ${text}`);
            unifiedLines.push(`  ${text}`);
          } else if (
            segment.type === "delete"
          ) {
            oldLines.push(`- ${text}`);
            unifiedLines.push(`- ${text}`);
          } else {
            newLines.push(`+ ${text}`);
            unifiedLines.push(`+ ${text}`);
          }
        }
      }

      lines.push(
        "旧",
        oldLines.join("\n"),
        "",
        "新",
        newLines.join("\n"),
        "",
        "統合表示",
        unifiedLines.join("\n")
      );

      return lines.join("\n");
    }

    let oldValue = "";
    let newValue = "";
    let unifiedValue = "";

    for (const segment of lastDiff) {
      if (segment.type === "equal") {
        oldValue += segment.value;
        newValue += segment.value;
        unifiedValue += segment.value;
      } else if (
        segment.type === "delete"
      ) {
        oldValue +=
          `【削除:${segment.value}】`;
        unifiedValue +=
          `【削除:${segment.value}】`;
      } else {
        newValue +=
          `【追加:${segment.value}】`;
        unifiedValue +=
          `【追加:${segment.value}】`;
      }
    }

    lines.push(
      "旧",
      oldValue,
      "",
      "新",
      newValue,
      "",
      "統合表示",
      unifiedValue
    );

    return lines.join("\n");
  }

  function setWordCopyEnabled(enabled) {
    wordCopyBtn.disabled = !enabled || isCopyingWord;
    wordCopyPreviewBtn.disabled = !enabled;
    updateAmendmentControls();
  }

  function clearWordCopyPreview() {
    if (wordCopyDialog.open) {
      wordCopyDialog.close();
    }

    wordCopyPreview.replaceChildren();
    wordCopyStatus.textContent = "";
    wordCopyDialogNote.textContent = "";
    amendmentCopyStatus.textContent = "";
  }

  /*
   * 表示用DOMをコピーせず、比較済みの本文から書式付き出力を作ります。
   * 入力は必ずテキストノードにし、タグや読み上げ用ラベルを混入させません。
   * 改行はWordでも保持されやすいbr要素に変換します。
   */
  function buildWordCopyContent() {
    const content = document.createElement("div");
    content.style.cssText =
      'color:#000000;font-family:"Yu Gothic",Meiryo,sans-serif;' +
      "font-size:11pt;line-height:1.75;white-space:pre-wrap;";

    const values = [];

    for (const segment of lastDiff) {
      values.push(segment.value);

      const span = document.createElement(
        segment.type === "delete" ? "s" : "span"
      );
      const color = segment.type === "delete"
        ? "#8f3f4d"
        : segment.type === "insert" ? "#287a45" : "#000000";
      span.setAttribute("style",
        `color:${color};white-space:pre-wrap;mso-spacerun:yes;` +
        (segment.type === "delete" ? "text-decoration:line-through;" : "")
      );

      const lines = segment.value.split("\n");
      lines.forEach((line, index) => {
        if (index > 0) {
          span.appendChild(document.createElement("br"));
        }
        span.appendChild(document.createTextNode(line));
      });

      content.appendChild(span);
    }

    return {
      element: content,
      html: content.outerHTML,
      text: values.join("")
    };
  }

  function selectCopyContent(element) {
    element.focus({ preventScroll: true });
    const selection = window.getSelection();

    if (!selection) {
      return;
    }

    const range = document.createRange();
    range.selectNodeContents(element);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  /* HTTP配置でも、copyイベントが利用できればHTMLと本文を同時に渡します。 */
  function copyWordWithLegacyApi(payload) {
    const activeElement = document.activeElement;
    const selection = window.getSelection();
    const savedRanges = [];

    if (selection) {
      for (let index = 0; index < selection.rangeCount; index++) {
        savedRanges.push(selection.getRangeAt(index).cloneRange());
      }
    }

    const buffer = document.createElement("div");
    buffer.className = "word-copy-buffer";
    buffer.tabIndex = -1;
    buffer.appendChild(payload.element.cloneNode(true));
    let wroteFormats = false;

    const onCopy = event => {
      if (!event.clipboardData) {
        return;
      }

      try {
        event.clipboardData.setData("text/html", payload.html);
        event.clipboardData.setData("text/plain", payload.text);
        event.preventDefault();
        wroteFormats = true;
      } catch (error) {
        /* 書式を渡せなければ成功扱いにせず、手動コピーを案内します。 */
      }
    };

    document.body.appendChild(buffer);
    document.addEventListener("copy", onCopy, true);

    try {
      selectCopyContent(buffer);
      return document.execCommand("copy") && wroteFormats;
    } catch (error) {
      return false;
    } finally {
      document.removeEventListener("copy", onCopy, true);
      buffer.remove();
      activeElement?.focus({ preventScroll: true });

      if (selection) {
        selection.removeAllRanges();
        savedRanges.forEach(range => selection.addRange(range));
      }
    }
  }

  function showWordCopyPreview(payload, automaticCopyFailed = false) {
    if (!hasComparisonResult || isComparing) {
      return;
    }

    if (!payload.text) {
      wordCopyStatus.textContent = "コピーする本文がありません。";
      return;
    }

    wordCopyPreview.replaceChildren(payload.element);
    wordCopyDialogNote.textContent =
      (automaticCopyFailed
        ? "自動コピーできませんでした。下の本文を手動でコピーしてください。"
        : "") +
      (isNormalizationEnabled(lastOptions)
        ? " 正規化後の文章です。原文そのものではありません。"
        : "");

    if (!wordCopyDialog.open) {
      wordCopyDialog.showModal();
    }
    selectCopyContent(wordCopyPreview);
  }

  async function copyWordResult(amendment = false) {
    amendment = amendment === true;
    const button = amendment ? amendmentCopyBtn : wordCopyBtn;
    const copyStatus = amendment ? amendmentCopyStatus : wordCopyStatus;
    if (button.disabled || !hasComparisonResult || isComparing ||
        (amendment && !amendmentAvailable())) {
      return;
    }

    const payload = amendment ? buildAmendmentContent() : buildWordCopyContent();
    if (!payload.text) {
      copyStatus.textContent = "コピーする本文がありません。";
      return;
    }

    const currentVersion = compareVersion;
    const currentOutputVersion = outputVersion;
    isCopyingWord = true;
    setWordCopyEnabled(true);
    copyStatus.textContent = "コピーしています。";
    let succeeded = false;

    try {
      if (
        window.isSecureContext &&
        navigator.clipboard?.write &&
        typeof ClipboardItem !== "undefined"
      ) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              "text/html": new Blob([payload.html], { type: "text/html" }),
              "text/plain": new Blob([payload.text], { type: "text/plain" })
            })
          ]);
          succeeded = true;
        } catch (error) {
          /* 権限拒否や非対応時は従来方式を試します。 */
        }
      }

      if (currentVersion !== compareVersion || currentOutputVersion !== outputVersion ||
          !hasComparisonResult || isComparing) {
        return;
      }

      if (!succeeded) {
        succeeded = copyWordWithLegacyApi(payload);
      }

      copyStatus.textContent = succeeded
        ? "書式付きでコピーしました。Wordで「元の書式を保持」を選んで貼り付けてください。"
        : (amendment
          ? "自動コピーできませんでした。画面上の新旧対照表を直接選択してコピーしてください。"
          : "自動コピーできませんでした。コピー用表示から手動でコピーしてください。");

      if (!succeeded && !amendment) {
        showWordCopyPreview(payload, true);
      }
    } finally {
      isCopyingWord = false;
      setWordCopyEnabled(hasComparisonResult && !isComparing);
    }
  }

  /*
   * isCurrent を渡すと、非同期のコピーを待つ間に結果が無効になった場合、
   * 従来方式でのコピーを試さずに null を返します。
   */
  async function copyText(value, isCurrent = () => true) {
    if (
      navigator.clipboard &&
      window.isSecureContext
    ) {
      try {
        await navigator.clipboard.writeText(
          value
        );
        return true;
      } catch (error) {
        /*
         * フォールバックを試します。
         */
      }
    }

    if (!isCurrent()) {
      return null;
    }

    const textarea =
      document.createElement("textarea");

    textarea.value = value;
    textarea.setAttribute(
      "readonly",
      ""
    );

    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";

    document.body.appendChild(textarea);
    textarea.select();

    let succeeded = false;

    try {
      succeeded =
        document.execCommand("copy");
    } catch (error) {
      succeeded = false;
    }

    textarea.remove();
    return succeeded;
  }

  function syncScroll(source, target) {
    if (
      isSyncingScroll ||
      !optSyncScroll.checked
    ) {
      return;
    }

    const sourceMaximum =
      source.scrollHeight -
      source.clientHeight;

    const targetMaximum =
      target.scrollHeight -
      target.clientHeight;

    if (
      sourceMaximum <= 0 ||
      targetMaximum <= 0
    ) {
      return;
    }

    isSyncingScroll = true;

    const ratio =
      source.scrollTop /
      sourceMaximum;

    target.scrollTop =
      ratio * targetMaximum;

    requestAnimationFrame(() => {
      isSyncingScroll = false;
    });
  }

  function getLimitMessage(
    error,
    selectedMode
  ) {
    if (
      error &&
      error.code === "TIME_LIMIT"
    ) {
      return selectedMode === "line"
        ? "比較処理が時間上限に達したため中止しました。文章を分割して比較してください。"
        : "比較処理が時間上限に達したため中止しました。文章を短くするか、行単位比較をお試しください。";
    }

    if (
      error &&
      error.code ===
        "DISTANCE_LIMIT"
    ) {
      return "差分量が探索深度の上限を超えたため中止しました。文章を分割するか、行単位比較をお試しください。";
    }

    if (
      error &&
      error.code ===
        "RENDER_LIMIT"
    ) {
      return "差分区間が描画上限を超えたため中止しました。文章を分割して比較してください。";
    }

    return "比較中にエラーが発生しました。入力内容を短くして再度お試しください。";
  }

  function rerenderDisplayOnly() {
    if (
      !hasComparisonResult ||
      !lastOptions ||
      isComparing
    ) {
      return;
    }

    const options = {
      ...lastOptions,
      showInvisible:
        optShowInvisible.checked
    };

    lastOptions = options;

    renderDiff(
      lastDiff,
      lastMode,
      options
    );

    setStatus(
      lastInvisibleLimited
        ? "空白・改行などの不可視文字が多いため、記号での表示を省略しています。記号で確認したい場合は、文章を分けて比較してください。"
        : options.showInvisible
          ? "不可視文字を表示しました。"
          : "不可視文字の表示を解除しました。",
      "ok"
    );
  }

  function updateComparisonRule(event) {
    if (hasComparedCurrentInput) {
      compare({
        focusResults: false,
        restoreFocus:
          event.currentTarget
      });
      return;
    }

    invalidateResults();
  }

  function validateLength(
    selectedMode,
    oldNormalized,
    newNormalized
  ) {
    if (selectedMode === "line") {
      // 行の配列を作らずに数え、上限を超えた時点で打ち切ります。
      const oldLines = countLines(oldNormalized, MAX_LINE_TOTAL);
      const lineTotal =
        oldLines > MAX_LINE_TOTAL
          ? oldLines
          : oldLines + countLines(newNormalized, MAX_LINE_TOTAL - oldLines);

      if (lineTotal > MAX_LINE_TOTAL) {
        throw new DiffLimitError(
          "LINE_LENGTH_LIMIT"
        );
      }

      return;
    }

    const characterLimit = selectedMode === "line-char"
      ? MAX_LINE_CHAR_TOTAL
      : MAX_CHAR_TOTAL;
    let characterTotal = 0;
    for (const value of [oldNormalized, newNormalized]) {
      for (const character of value) {
        if (++characterTotal > characterLimit) {
          throw new DiffLimitError("CHAR_LENGTH_LIMIT");
        }
      }
    }
  }

  function compare(settings = {}) {
    if (isComparing) {
      return;
    }

    const focusResults =
      settings.focusResults !== false;

    const restoreFocus =
      settings.restoreFocus || null;

    const currentVersion =
      ++compareVersion;

    const selectedMode =
      getSelectedMode();

    const options =
      getOptions();

    setComparingState(true);
    setStatus(
      "比較しています。しばらくお待ちください。"
    );

    requestAnimationFrame(() => {
      try {
        if (currentVersion !== compareVersion) {
          return;
        }

        // 正規化の時間も計時に含めます。
        const startedAt = performance.now();

        // 正規化前の原文の総量を、文字の配列を作らずに検査します。
        const oldInputCount = countCharacters(oldText.value, MAX_INPUT_CHAR_TOTAL);
        if (
          oldInputCount > MAX_INPUT_CHAR_TOTAL ||
          oldInputCount + countCharacters(newText.value, MAX_INPUT_CHAR_TOTAL - oldInputCount) > MAX_INPUT_CHAR_TOTAL
        ) {
          throw new DiffLimitError("INPUT_LENGTH_LIMIT");
        }

        const oldNormalized =
          normalizeText(
            oldText.value,
            options
          );

        const newNormalized =
          normalizeText(
            newText.value,
            options
          );

        validateLength(
          selectedMode,
          oldNormalized,
          newNormalized
        );

        const context = {
          startedAt,
          operations: 0
        };

        let edits;
        const rows = [];
        amendmentRows = null;
        amendmentWarning.textContent = "";

        if (
          selectedMode === "line-char"
        ) {
          edits =
            buildLineCharacterDiff(
              oldNormalized,
              newNormalized,
              context, rows
            );
        } else {
          const oldTokens =
            tokenizeNormalized(
              oldNormalized,
              selectedMode
            );

          const newTokens =
            tokenizeNormalized(
              newNormalized,
              selectedMode
            );

          edits = diffTokens(
            oldTokens,
            newTokens,
            context
          );
        }
        if (oldNormalized !== normalizeNewlines(oldText.value) ||
            newNormalized !== normalizeNewlines(newText.value)) {
          amendmentWarning.textContent = "正規化により原文の表記が変わるため、新旧対照表は出力できません。空白・全半角・空行の正規化設定を解除して再比較してください。";
        } else {
          try {
            if (selectedMode !== "line-char") {
              // 行モードは文字数無制限です。追加処理のための配列化より前に打ち切ります。
              let characters = 0;
              for (const value of [oldNormalized, newNormalized]) {
                for (const character of value) {
                  if (++characters > MAX_LINE_CHAR_TOTAL) throw new DiffLimitError("CHAR_LENGTH_LIMIT");
                }
              }
              const modelEdits = buildLineCharacterDiff(oldNormalized, newNormalized,
                { startedAt: performance.now(), operations: 0 }, rows,
                selectedMode === "line" ? edits : null);
              compactDiff(modelEdits);
            }
            amendmentRows = rows;
          } catch (error) {
            amendmentWarning.textContent = "新旧対照表の行内比較が処理上限を超えたため、対照表のみ出力できません。文章を分割してください。";
          }
        }

        if (
          currentVersion !==
          compareVersion
        ) {
          return;
        }

        const compacted =
          compactDiff(edits);

        lastDiff =
          assignChangeGroups(
            compacted
          );

        lastMode = selectedMode;
        lastOptions = {
          ...options
        };

        lastUnitName =
          selectedMode === "line"
            ? "行"
            : "文字";

        hasComparisonResult = true;

        renderDiff(
          lastDiff,
          selectedMode,
          options
        );
        renderAmendment();

        hasComparedCurrentInput = true;

        setStatus(
          "比較が完了しました。比較結果が下に表示されています。" +
            (lastInvisibleLimited
              ? "空白・改行などの不可視文字が多いため、記号での表示を省略しています。"
              : ""),
          "ok"
        );

        if (focusResults) {
          resultsTitle.focus({
            preventScroll: true
          });
        }
      } catch (error) {
        if (
          currentVersion !==
          compareVersion
        ) {
          return;
        }
        // 前の結果を残すと、ブラウザの印刷などで新しい条件の結果と誤解され得るため消去します。
        clearRenderedResults();
        clearResultHead();

        hasComparisonResult = false;
        lastDiff = [];
        lastOptions = null;
        copyBtn.disabled = true;
        printBtn.disabled = true;
        resultsPanel.hidden = true;

        let message;

        if (
          error &&
          error.code === "INPUT_LENGTH_LIMIT"
        ) {
          message =
            "入力した文章が上限（左右合計1,000,000文字）を超えているため、比較できません。章や条ごとなどに分割して比較してください。";
        } else if (
          error &&
          error.code ===
            "CHAR_LENGTH_LIMIT"
        ) {
          message =
            `文字数が上限を超えています。${selectedMode === "line-char" ? "行内文字単位は左右合計100,000" : "全文文字単位は左右合計60,000"}文字以内にするか、文章を分割してください。`;
        } else if (
          error &&
          error.code ===
            "LINE_LENGTH_LIMIT"
        ) {
          message =
            "行数が上限を超えています。左右合計10,000行以内にするか、文章を分割してください。";
        } else {
          message =
            getLimitMessage(
              error,
              selectedMode
            );
        }

        setStatus(message, "error");

        /*
         * 詳細な入力内容は出力しません。
         */
        if (
          window.console &&
          console.error
        ) {
          console.error(
            "文章差分チェッカー:",
            error
          );
        }
      } finally {
        if (
          currentVersion ===
          compareVersion
        ) {
          setComparingState(false);

          if (restoreFocus) {
            restoreFocus.focus({
              preventScroll: true
            });
          }
        }
      }
    });
  }

  function swapTexts() {
    const temporary =
      oldText.value;

    oldText.value =
      newText.value;

    newText.value =
      temporary;

    updateCounts();
    invalidateResults();
    oldText.focus();
  }

  function clearAll() {
    if (
      oldText.value ||
      newText.value
    ) {
      const confirmed =
        window.confirm(
          "入力した文章と比較結果をすべて消去します。よろしいですか。"
        );

      if (!confirmed) {
        return;
      }
    }

    compareVersion++;
    isComparing = false;

    oldText.value = "";
    newText.value = "";

    // 前の案件の表題を、次の対照表・コピー・印刷に残さないよう既定値に戻します。
    amendmentTitle.value =
      typeof amendmentTitle.defaultValue === "string"
        ? amendmentTitle.defaultValue
        : "新旧対照表";

    optNormalizeSpace.checked = false;
    optNormalizeWidth.checked = false;
    optNormalizeBlankLines.checked = false;
    optShowInvisible.checked = false;
    optSyncScroll.checked = true;

    setSelectedMode("line-char");

    updateModeNote();
    updateSyncScrollState();
    updateCounts();
    clearRenderedResults();
    clearResultHead();

    hasComparisonResult = false;
    hasComparedCurrentInput = false;
    lastDiff = [];
    lastOptions = null;

    copyBtn.disabled = true;
    printBtn.disabled = true;
    resultsPanel.hidden = true;

    setComparingState(false);
    setStatus("");

    oldText.focus();
  }

  function fillSample() {
    oldText.value = [
      "地域交流施設利用規則（架空のサンプル）",
      "",
      "（目的）",
      "第1条　この規則は、地域交流施設の利用に関し必要な事項を定め、市民の交流及び地域活動の推進を図ることを目的とする。",
      "",
      "（利用時間）",
      "第2条　施設の利用時間は、午前9時から午後5時までとする。",
      "2　休館日は、毎週月曜日及び12月29日から翌年1月3日までとする。",
      "3　市長は、施設の管理上必要があると認めるときは、利用時間又は休館日を変更することができる。",
      "",
      "（利用の申請）",
      "第3条　施設を利用しようとする者は、利用日の7日前までに、利用申請書を市長に提出しなければならない。",
      "2　利用申請書には、次に掲げる事項を記載するものとする。",
      "（1）申請者の氏名及び住所",
      "（2）利用の目的、日時及び利用人数",
      "（3）利用する設備及び備品",
      "3　申請者は、利用申請書を窓口に持参して提出するものとする。",
      "",
      "（利用の許可）",
      "第4条　市長は、前条の申請があったときは、その内容を審査し、適当と認めるときは利用を許可するものとする。",
      "2　市長は、施設の管理上必要な範囲で、利用の許可に条件を付すことができる。",
      "",
      "（利用者の遵守事項）",
      "第5条　利用者は、次に掲げる事項を守らなければならない。",
      "（1）許可を受けた目的以外に施設を利用しないこと。",
      "（2）施設、設備及び備品を適切に取り扱うこと。",
      "（3）利用後は清掃を行い、備品を所定の位置に戻すこと。",
      "（4）施設内で飲食しないこと。",
      "",
      "（利用の取消し）",
      "第6条　利用者は、利用を取り消そうとするときは、利用日の前日までに、窓口に申し出なければならない。",
      "2　市長は、利用者がこの規則又は許可の条件に違反したときは、利用の許可を取り消すことができる。",
      "",
      "（損害の賠償）",
      "第7条　利用者は、故意又は過失により施設、設備又は備品を損傷したときは、その損害を賠償しなければならない。",
      "",
      "（委任）",
      "第8条　この規則に定めるもののほか、施設の管理に関し必要な事項は、市長が別に定める。",
      "",
      "附則",
      "この規則は、令和8年4月1日から施行する。"
    ].join("\n");

    newText.value = [
      "地域交流施設利用規則（架空のサンプル）",
      "",
      "（目的）",
      "第1条　この規則は、地域交流施設の利用に関し必要な事項を定め、市民の交流及び地域活動の推進並びに多様な世代の学習機会の充実を図ることを目的とする。",
      "",
      "（利用時間）",
      "第2条　施設の利用時間は、午前9時から午後8時までとする。",
      "2　休館日は、毎週月曜日及び12月29日から翌年1月3日までとする。",
      "3　市長は、施設の管理上必要があると認めるときは、利用時間又は休館日を変更することができる。",
      "4　市長は、前項の規定により利用時間又は休館日を変更するときは、あらかじめ施設内の掲示及び市のホームページにより周知するものとする。",
      "",
      "（利用の申請）",
      "第3条　施設を利用しようとする者は、利用日の3日前までに、利用申請書を市長に提出しなければならない。",
      "2　利用申請書には、次に掲げる事項を記載するものとする。",
      "（1）申請者の氏名、住所及び連絡先",
      "（2）利用の目的、日時及び利用人数",
      "（3）利用する設備及び備品",
      "（4）利用責任者の氏名及び緊急時の連絡先",
      "3　申請者は、利用申請書を窓口に持参し、郵送し、又は市の電子申請システムを利用して提出するものとする。",
      "",
      "（利用の許可）",
      "第4条　市長は、前条の申請があったときは、その内容を審査し、適当と認めるときは利用を許可するものとする。",
      "2　市長は、施設の管理上必要な範囲で、利用の許可に条件を付すことができる。",
      "",
      "（利用者の遵守事項）",
      "第5条　利用者は、次に掲げる事項を守らなければならない。",
      "（1）許可を受けた目的以外に施設を利用しないこと。",
      "（2）施設、設備及び備品を適切に取り扱い、破損又は不具合を発見したときは、速やかに職員へ報告すること。",
      "（3）利用後は清掃を行い、備品を所定の位置に戻すこと。",
      "",
      "（利用の取消し）",
      "第6条　利用者は、利用を取り消そうとするときは、利用日の2日前までに、窓口、電話又は市の電子申請システムにより申し出なければならない。",
      "2　市長は、利用者がこの規則又は許可の条件に違反したときは、利用の許可を取り消すことができる。",
      "3　市長は、災害その他やむを得ない事情により施設を利用できなくなったときは、利用者に速やかに連絡するものとする。",
      "",
      "（損害の賠償）",
      "第7条　利用者は、故意又は過失により施設、設備又は備品を損傷したときは、その損害を賠償しなければならない。",
      "",
      "（委任）",
      "第8条　この規則に定めるもののほか、施設の管理に関し必要な事項は、市長が別に定める。",
      "",
      "附則",
      "この規則は、令和9年4月1日から施行する。"
    ].join("\n");

    setSelectedMode("line-char");

    updateModeNote();
    updateCounts();
    invalidateResults();

    setStatus(
      "サンプルを入力しました。「差分を比較」を押してください。",
      "ok"
    );
  }

  oldText.addEventListener(
    "input",
    () => {
      updateCounts("old");
      invalidateResults();
    }
  );

  newText.addEventListener(
    "input",
    () => {
      updateCounts("new");
      invalidateResults();
    }
  );

  mode.addEventListener(
    "change",
    () => {
      updateModeNote();
      invalidateResults();
    }
  );

  optNormalizeSpace.addEventListener(
    "change",
    updateComparisonRule
  );

  optNormalizeWidth.addEventListener(
    "change",
    updateComparisonRule
  );

  optNormalizeBlankLines.addEventListener(
    "change",
    updateComparisonRule
  );

  optShowInvisible.addEventListener(
    "change",
    () => {
      if (hasComparisonResult) {
        rerenderDisplayOnly();
      }
    }
  );

  optSyncScroll.addEventListener(
    "change",
    () => {
      updateSyncScrollState();
    }
  );

  newResult.addEventListener(
    "scroll",
    () => {
      syncScroll(
        newResult,
        oldResult
      );
    }
  );

  oldResult.addEventListener(
    "scroll",
    () => {
      syncScroll(
        oldResult,
        newResult
      );
    }
  );

  compareBtn.addEventListener(
    "click",
    compare
  );

  swapBtn.addEventListener(
    "click",
    swapTexts
  );

  clearBtn.addEventListener(
    "click",
    clearAll
  );

  sampleBtn.addEventListener(
    "click",
    fillSample
  );

  previousDiffBtn.addEventListener(
    "click",
    () => {
      focusChange(
        currentChangeIndex - 1
      );
    }
  );

  nextDiffBtn.addEventListener(
    "click",
    () => {
      focusChange(
        currentChangeIndex + 1
      );
    }
  );

  printBtn.addEventListener(
    "click",
    () => {
      if (
        printBtn.disabled ||
        !hasComparisonResult
      ) {
        return;
      }

      window.print();
    }
  );

  copyBtn.addEventListener(
    "click",
    async () => {
      if (
        copyBtn.disabled ||
        !hasComparisonResult
      ) {
        return;
      }

      const value =
        buildCopyText();

      // コピーを待つ間にクリア・再比較・失敗で結果が無効になったら、古い本文を出力せず、
      // その後のステータスも上書きしません。
      const currentVersion = compareVersion;
      const currentOutputVersion = outputVersion;
      const isCurrent = () =>
        currentVersion === compareVersion &&
        currentOutputVersion === outputVersion &&
        hasComparisonResult &&
        !isComparing;

      const succeeded =
        await copyText(value, isCurrent);

      if (succeeded === null || !isCurrent()) {
        return;
      }

      setStatus(
        succeeded
          ? "比較レポートをテキスト形式でコピーしました。"
          : "コピーできませんでした。結果を範囲選択してコピーしてください。",
        succeeded
          ? "ok"
          : "error"
      );
    }
  );

  wordCopyBtn.addEventListener("click", copyWordResult);
  wordCopyPreviewBtn.addEventListener("click", () => {
    if (!wordCopyPreviewBtn.disabled && hasComparisonResult) {
      showWordCopyPreview(buildWordCopyContent());
    }
  });
  wordCopySelectBtn.addEventListener("click", () => {
    selectCopyContent(wordCopyPreview);
  });
  wordCopyCloseBtn.addEventListener("click", () => {
    wordCopyDialog.close();
  });
  wordCopyDialog.addEventListener("close", () => {
    wordCopyPreview.replaceChildren();
  });

  [oldText, newText].forEach(
    element => {
      element.addEventListener(
        "keydown",
        event => {
          if (
            (
              event.ctrlKey ||
              event.metaKey
            ) &&
            event.key === "Enter"
          ) {
            event.preventDefault();
            compare();
          }
        }
      );
    }
  );

  document.addEventListener(
    "keydown",
    event => {
      if (
        !event.altKey ||
        document.body.dataset.resultView !== "normal" ||
        changeGroups.length === 0
      ) {
        return;
      }

      if (event.key === "ArrowLeft") {
        event.preventDefault();
        focusChange(
          currentChangeIndex - 1
        );
      } else if (
        event.key === "ArrowRight"
      ) {
        event.preventDefault();
        focusChange(
          currentChangeIndex + 1
        );
      }
    }
  );
  normalTab.addEventListener("click", () => switchResultView("normal"));
  amendmentTab.addEventListener("click", () => switchResultView("amendment"));
  [normalTab, amendmentTab].forEach((tab, index) => {
    tab.addEventListener("keydown", event => {
      if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const next = event.key === "Home" ? 0 : event.key === "End" ? 1 : 1 - index;
      switchResultView(next === 0 ? "normal" : "amendment");
      [normalTab, amendmentTab][next].focus();
    });
  });
  $("amendmentSwapBtn").addEventListener("click", () => {
    clearWordCopyPreview();
    outputVersion++;
    amendmentReversed = !amendmentReversed;
    renderAmendment();
  });
  amendmentTitle.addEventListener("input", () => {
    clearWordCopyPreview();
    outputVersion++;
    renderAmendment();
  });
  amendmentOrientation.addEventListener("change", () => {
    document.body.dataset.amendmentOrientation =
      amendmentOrientation.value === "portrait" ? "portrait" : "landscape";
  });
  amendmentCopyBtn.addEventListener("click", () => copyWordResult(true));
  amendmentPrintBtn.addEventListener("click", () => {
    if (!amendmentAvailable()) return;
    switchResultView("amendment");
    window.print();
  });
  document.body.dataset.amendmentOrientation = "landscape";
  switchResultView("normal");

  updateModeNote();
  updateSyncScrollState();
  updateCounts();
  clearRenderedResults();

  copyBtn.disabled = true;
  printBtn.disabled = true;
  resultsPanel.hidden = true;
})();
