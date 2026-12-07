/**
 * 期限・日数かんたん計算 管理者用メンテナンススクリプト
 *
 * 読み込んだファイルはテキストとして解析し、スクリプトとして実行しない。
 * 検証は data-validation.js に集約し、1件でも不正があれば生成を止める。
 */
(function (window, document) {
  "use strict";

  var validation = window.DeadlineCalcDataValidation || null;
  var LIMITS = validation ? validation.LIMITS : null;

  function showStatus(elem, msg, type) {
    if (!elem) return;
    elem.textContent = msg;
    elem.className = "maint-status maint-status--" + type;
    elem.hidden = false;
  }

  function formatBytes(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toLocaleString("ja-JP", { maximumFractionDigits: 1 }) + "MB";
    return Math.ceil(bytes / 1024).toLocaleString("ja-JP") + "KB";
  }

  /** 端末の日付（YYYY-MM-DD）。UTCに直すと、朝9時前に前日の日付になるため使わない。 */
  function localIsoDate(date) {
    var m = date.getMonth() + 1;
    var d = date.getDate();
    return date.getFullYear() + "-" + (m < 10 ? "0" : "") + m + "-" + (d < 10 ? "0" : "") + d;
  }

  // ==========================================
  // 1. 組織独自閉庁日管理
  // ==========================================
  var customClosedMap = {};
  var customLoadToken = 0;

  var customFileInput = document.getElementById("custom-file-input");
  var customTable = document.getElementById("custom-table");
  var customTbody = document.getElementById("custom-tbody");
  var customEmptyMsg = document.getElementById("custom-empty-msg");
  var customAddForm = document.getElementById("custom-add-form");
  var newCustomDate = document.getElementById("new-custom-date");
  var newCustomReason = document.getElementById("new-custom-reason");
  var btnDownloadCustom = document.getElementById("btn-download-custom");
  var customStatus = document.getElementById("custom-status");

  function renderCustomTable() {
    customTbody.textContent = "";
    var keys = Object.keys(customClosedMap).sort();
    if (keys.length === 0) {
      customTable.hidden = true;
      customEmptyMsg.hidden = false;
      return;
    }

    customTable.hidden = false;
    customEmptyMsg.hidden = true;

    keys.forEach(function (date) {
      var tr = document.createElement("tr");
      var tdDate = document.createElement("td");
      tdDate.textContent = date;

      var tdReason = document.createElement("td");
      tdReason.textContent = customClosedMap[date];

      var tdAction = document.createElement("td");
      var delBtn = document.createElement("button");
      delBtn.type = "button";
      delBtn.className = "appbox-button appbox-button--secondary";
      delBtn.textContent = "削除";
      delBtn.setAttribute("aria-label", date + " を削除");
      delBtn.style.padding = "2px 8px";
      delBtn.style.minHeight = "28px";
      delBtn.style.fontSize = "12px";
      delBtn.addEventListener("click", function () {
        delete customClosedMap[date];
        renderCustomTable();
        showStatus(customStatus, date + " を削除しました。", "success");
      });
      tdAction.appendChild(delBtn);

      tr.appendChild(tdDate);
      tr.appendChild(tdReason);
      tr.appendChild(tdAction);
      customTbody.appendChild(tr);
    });
  }

  function loadCustomFile(file) {
    if (!validation) return;
    var token = ++customLoadToken;
    if (file.size > LIMITS.customFileBytes) {
      showStatus(customStatus, "ファイルが大きすぎるため読み込みませんでした（" + formatBytes(file.size) + "、上限 " +
        formatBytes(LIMITS.customFileBytes) + "）。編集中の設定は変更していません。", "error");
      return;
    }
    var reader = new FileReader();
    reader.onload = function (evt) {
      if (token !== customLoadToken) return;
      try {
        // 全件の検証に成功したときだけ、編集中の内容を置き換える。
        var map = validation.parseCustomClosedDaysSource(String(evt.target.result));
        customClosedMap = map;
        renderCustomTable();
        showStatus(customStatus, "「" + file.name + "」から " + Object.keys(map).length +
          " 件の設定を読み込みました。編集中の内容は、読み込んだ設定に置き換えました。", "success");
      } catch (err) {
        showStatus(customStatus, "「" + file.name + "」を読み込めませんでした。" + err.message +
          "編集中の設定は変更していません。", "error");
      }
    };
    reader.onerror = function () {
      if (token !== customLoadToken) return;
      showStatus(customStatus, "「" + file.name + "」を読み込めませんでした。編集中の設定は変更していません。", "error");
    };
    reader.readAsText(file, "utf-8");
  }

  if (customFileInput) {
    customFileInput.addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      // 同じファイルを選び直しても読み込めるよう、選択を解除しておく。
      customFileInput.value = "";
      if (file) loadCustomFile(file);
    });
  }

  if (customAddForm) {
    customAddForm.addEventListener("submit", function (e) {
      e.preventDefault();
      var date = newCustomDate.value.trim();
      var reason = newCustomReason.value.trim();
      if (!date || !reason) {
        showStatus(customStatus, "日付と名称・理由を入力してください。", "error");
        return;
      }
      if (!validation.isValidIsoDate(date)) {
        showStatus(customStatus, "日付「" + date + "」は実在する日付（YYYY-MM-DD）ではありません。", "error");
        return;
      }
      if (Object.prototype.hasOwnProperty.call(customClosedMap, date)) {
        showStatus(customStatus, date + " は登録済みです。変更する場合は、一覧から削除してから追加してください。", "error");
        return;
      }
      if (Object.keys(customClosedMap).length >= LIMITS.customEntries) {
        showStatus(customStatus, "独自閉庁日は" + LIMITS.customEntries + "件までです。", "error");
        return;
      }
      var single = {};
      single[date] = reason;
      var checked = validation.validateCustomClosedDays(single);
      if (!checked.ok) {
        showStatus(customStatus, checked.errors[0], "error");
        return;
      }

      customClosedMap[date] = reason;
      newCustomDate.value = "";
      newCustomReason.value = "";
      renderCustomTable();
      showStatus(customStatus, date + "（" + reason + "）を追加しました。", "success");
    });
  }

  function buildCustomClosedDaysSource(map) {
    var lines = [
      "/**",
      " * 組織独自閉庁日の設定",
      " *",
      " * 自治体・組織独自の休庁日（開庁しない日）を定義します。",
      " * キー: \"YYYY-MM-DD\"（その日だけ）または \"MM-DD\"（毎年）形式の日付文字列",
      " * 値: 休庁理由（例: \"創立記念日\", \"夏季一斉休庁日\"）",
      " * 生成日: " + localIsoDate(new Date()) + "（maintenance.html で生成）",
      " */",
      "(function (root) {",
      "  \"use strict\";",
      "",
      "  var customClosedDays = {"
    ];

    var keys = Object.keys(map).sort();
    keys.forEach(function (k, idx) {
      var comma = idx < keys.length - 1 ? "," : "";
      lines.push("    " + JSON.stringify(k) + ": " + JSON.stringify(map[k]) + comma);
    });

    lines.push("  };");
    lines.push("");
    lines.push("  if (typeof module !== \"undefined\" && module.exports) {");
    lines.push("    module.exports = customClosedDays;");
    lines.push("  }");
    lines.push("  if (root) {");
    lines.push("    root.AppBoxCustomClosedDays = customClosedDays;");
    lines.push("  }");
    lines.push("})(typeof globalThis !== \"undefined\" ? globalThis : this);");
    lines.push("");
    return lines.join("\n");
  }

  if (btnDownloadCustom) {
    btnDownloadCustom.addEventListener("click", function () {
      var checked = validation.validateCustomClosedDays(customClosedMap);
      if (!checked.ok) {
        showStatus(customStatus, "設定に誤りがあるため出力しませんでした。" + checked.errors[0], "error");
        return;
      }
      var content = buildCustomClosedDaysSource(customClosedMap);
      // 出力したファイルを、この画面で読み戻せる大きさに限る。
      var bytes = new Blob([content]).size;
      if (bytes > LIMITS.customFileBytes) {
        showStatus(customStatus, "ファイルサイズが大きすぎるため出力できませんでした（" + formatBytes(bytes) + "、上限 " +
          formatBytes(LIMITS.customFileBytes) + "）。名称を短くするか、件数を減らしてください。", "error");
        return;
      }
      downloadFile("custom-closed-days.js", content, "application/javascript");
      showStatus(customStatus, "custom-closed-days.js をダウンロードしました。フォルダーへ配置してください。", "success");
    });
  }

  // ==========================================
  // 2. 内閣府祝日データ更新
  // ==========================================
  var csvDropZone = document.getElementById("csv-drop-zone");
  var csvFileInput = document.getElementById("csv-file-input");
  var csvPreviewBox = document.getElementById("csv-preview-box");
  var previewFile = document.getElementById("preview-file");
  var previewCount = document.getElementById("preview-count");
  var previewRange = document.getElementById("preview-range");
  var previewUpdated = document.getElementById("preview-updated");
  var previewYears = document.getElementById("preview-years");
  var previewDiffSummary = document.getElementById("preview-diff-summary");
  var previewDiffList = document.getElementById("preview-diff-list");
  var previewTbody = document.getElementById("preview-tbody");
  var holidayConfirmWrap = document.getElementById("holiday-confirm-wrap");
  var holidayConfirm = document.getElementById("holiday-confirm");
  var btnDownloadHolidays = document.getElementById("btn-download-holidays");
  var holidayStatus = document.getElementById("holiday-status");

  // 現在配置されている祝日辞書（差分の比較元）。検証に通らない場合は比較しない。
  var currentHolidays = window.DeadlineCalcHolidays || window.AppBoxHolidays || null;
  var currentHolidayOk = !!validation && validation.validateHolidayData(currentHolidays).ok;
  var currentHolidayItems = currentHolidayOk ? currentHolidays.items : null;
  var currentHolidayMeta = currentHolidayOk ? currentHolidays.meta : null;

  var parsedHolidays = null;
  var csvLoadToken = 0;
  var DIFF_LIST_LIMIT = 30;

  function updateHolidayDownloadState() {
    if (!btnDownloadHolidays) return;
    var ready = !!parsedHolidays && parsedHolidays.token === csvLoadToken &&
      (!parsedHolidays.needsConfirm || (holidayConfirm && holidayConfirm.checked));
    btnDownloadHolidays.disabled = !ready;
  }

  /** 前の結果を無効にする（読込みの開始時・失敗時） */
  function resetHolidayPreview() {
    parsedHolidays = null;
    if (csvPreviewBox) csvPreviewBox.hidden = true;
    if (holidayConfirm) holidayConfirm.checked = false;
    if (holidayConfirmWrap) holidayConfirmWrap.hidden = true;
    updateHolidayDownloadState();
  }

  /** UTF-8（BOM付きを含む）を優先し、読めなければ Shift_JIS として厳密に読む */
  function decodeCsv(buffer) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
    } catch (utf8Error) {
      try {
        return new TextDecoder("shift_jis", { fatal: true }).decode(buffer);
      } catch (sjisError) {
        throw new Error("文字コードを判別できませんでした（Shift_JIS または UTF-8 のCSVを選択してください）。");
      }
    }
  }

  function handleCsvFile(file) {
    if (!file || !validation) return;
    var token = ++csvLoadToken;
    resetHolidayPreview();
    if (file.size > LIMITS.holidayCsvBytes) {
      showStatus(holidayStatus, "「" + file.name + "」は大きすぎるため読み込みませんでした（" + formatBytes(file.size) +
        "、上限 " + formatBytes(LIMITS.holidayCsvBytes) + "）。", "error");
      return;
    }
    showStatus(holidayStatus, "「" + file.name + "」を読み込んでいます…", "success");
    var reader = new FileReader();
    reader.onload = function (e) {
      if (token !== csvLoadToken) return;
      try {
        var parsed = validation.parseHolidayCsv(decodeCsv(e.target.result));
        acceptHolidayCsv(file.name, parsed, token);
      } catch (err) {
        resetHolidayPreview();
        showStatus(holidayStatus, "「" + file.name + "」から holidays.js を生成できませんでした（ダウンロードできません）。" + err.message +
          " CSVを確認するか、内閣府ホームページからダウンロードし直してください。", "error");
      }
    };
    reader.onerror = function () {
      if (token !== csvLoadToken) return;
      resetHolidayPreview();
      showStatus(holidayStatus, "「" + file.name + "」を読み込めませんでした。", "error");
    };
    reader.readAsArrayBuffer(file);
  }

  function buildHolidayObject(meta, data) {
    return {
      meta: meta,
      items: data,
      isHoliday: function (isoDate) { return Object.prototype.hasOwnProperty.call(data, isoDate); },
      getHolidayName: function (isoDate) { return data[isoDate] || null; }
    };
  }

  function appendListItem(list, text) {
    var li = document.createElement("li");
    li.textContent = text;
    list.appendChild(li);
  }

  function acceptHolidayCsv(fileName, parsed, token) {
    var updated = localIsoDate(new Date());
    var meta = {
      updated: updated,
      startDate: parsed.startDate,
      endDate: parsed.endDate,
      count: parsed.count
    };
    // 出力する辞書を、本体と同じ検証に通してから受け付ける。
    var selfCheck = validation.validateHolidayData(buildHolidayObject(meta, parsed.data));
    if (!selfCheck.ok) throw new Error(selfCheck.errors[0]);

    var diff = currentHolidayItems ? validation.diffHolidays(currentHolidayItems, parsed.data) : null;
    // 祝日の行が同じでも、収録期間（年末までの扱い）が変わる場合がある。期間の変更も差分に含める。
    var periodChanged = !!currentHolidayMeta &&
      (currentHolidayMeta.startDate !== parsed.startDate || currentHolidayMeta.endDate !== parsed.endDate);
    var changes = diff ? diff.added.length + diff.removed.length + diff.renamed.length + (periodChanged ? 1 : 0) : -1;
    // CSVだけでは、新しい年の祝日がすべてそろっているかを判断できない。
    // 現在の辞書と1件でも異なる場合（収録期間を延ばす場合を含む）は、担当者の確認を必須にする。
    var needsConfirm = changes !== 0;

    parsedHolidays = { token: token, fileName: fileName, meta: meta, data: parsed.data, needsConfirm: needsConfirm };

    previewFile.textContent = fileName;
    previewCount.textContent = parsed.count.toLocaleString("ja-JP");
    previewRange.textContent = parsed.startDate + " 〜 " + parsed.endDate + "（" + parsed.endDate.slice(0, 4) +
      "年対応。最後の祝日: " + parsed.dates[parsed.dates.length - 1] + "）";
    previewUpdated.textContent = updated;

    previewYears.textContent = "";
    // 新しい年から並べる（更新で増える年を先に確認できるようにする）。
    Object.keys(parsed.countsByYear).sort().reverse().forEach(function (year) {
      appendListItem(previewYears, year + "年: " + parsed.countsByYear[year] + "件");
    });

    previewDiffList.textContent = "";
    if (!diff) {
      previewDiffSummary.textContent = "現在の holidays.js を読み込めないため、差分を表示できません。収録件数と年別の件数を確認してください。";
    } else {
      previewDiffSummary.textContent = "追加 " + diff.added.length + "件、削除 " + diff.removed.length +
        "件、名称の変更 " + diff.renamed.length + "件" +
        (periodChanged ? "。収録期間: " + currentHolidayMeta.startDate + " 〜 " + currentHolidayMeta.endDate +
          " → " + parsed.startDate + " 〜 " + parsed.endDate : "") +
        (changes === 0 ? "（現在の holidays.js と同じ内容です）" : "");
      var shown = 0;
      var push = function (text) {
        if (shown < DIFF_LIST_LIMIT) appendListItem(previewDiffList, text);
        shown++;
      };
      diff.removed.forEach(function (item) { push("削除: " + item.date + " " + item.name); });
      diff.renamed.forEach(function (item) { push("名称の変更: " + item.date + " " + item.from + " → " + item.to); });
      diff.added.forEach(function (item) { push("追加: " + item.date + " " + item.name); });
      if (shown > DIFF_LIST_LIMIT) appendListItem(previewDiffList, "ほか " + (shown - DIFF_LIST_LIMIT) + "件");
    }

    previewTbody.textContent = "";
    parsed.dates.slice(-5).forEach(function (iso) {
      var tr = document.createElement("tr");
      var td1 = document.createElement("td");
      td1.textContent = iso;
      var td2 = document.createElement("td");
      td2.textContent = parsed.data[iso];
      tr.appendChild(td1);
      tr.appendChild(td2);
      previewTbody.appendChild(tr);
    });

    holidayConfirmWrap.hidden = !needsConfirm;
    holidayConfirm.checked = false;
    csvPreviewBox.hidden = false;
    updateHolidayDownloadState();
    // 形式の検査に通っても、祝日の過不足は自動では判断できないことを伝える。
    showStatus(holidayStatus, "「" + fileName + "」の形式を確認しました（" + parsed.count + "件）。" +
      (!needsConfirm
        ? "現在の holidays.js と同じ内容のため、通常は差し替える必要はありません（必要ならそのままダウンロードできます）。"
        : "祝日の過不足は自動では判断できないため、" +
          (diff ? "下の差分と年別の件数" : "収録件数と年別の件数") +
          "を内閣府ホームページの祝日一覧と照らし合わせ、確認欄にチェックしてからダウンロードしてください。"), "success");
  }

  if (holidayConfirm) {
    holidayConfirm.addEventListener("change", updateHolidayDownloadState);
  }

  if (csvFileInput) {
    csvFileInput.addEventListener("change", function (e) {
      var file = e.target.files && e.target.files[0];
      csvFileInput.value = "";
      handleCsvFile(file);
    });
  }

  if (csvDropZone) {
    csvDropZone.addEventListener("dragover", function (e) {
      e.preventDefault();
      csvDropZone.classList.add("dragover");
    });
    csvDropZone.addEventListener("dragleave", function () {
      csvDropZone.classList.remove("dragover");
    });
    csvDropZone.addEventListener("drop", function (e) {
      e.preventDefault();
      csvDropZone.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        handleCsvFile(e.dataTransfer.files[0]);
      }
    });
  }

  function buildHolidaysSource(meta, data) {
    var lines = [
      "(function (root, factory) {",
      "  var holidays = factory();",
      "  if (typeof module === \"object\" && module.exports) {",
      "    module.exports = holidays;",
      "  }",
      "  if (root) {",
      "    root.DeadlineCalcHolidays = holidays;",
      "    root.AppBoxHolidays = holidays;",
      "  }",
      "})(typeof globalThis !== \"undefined\" ? globalThis : this, function () {",
      "  \"use strict\";",
      "",
      "  // 内閣府「国民の祝日」データ",
      "  // 出典: https://www8.cao.go.jp/chosei/shukujitsu/gaiyou.html",
      "  // 利用条件: 公共データ利用規約 第1.0版",
      "  // https://www.digital.go.jp/resources/open_data/public_data_license_v1.0",
      "  // 加工: LGUGが本アプリ用のJavaScript形式へ変換・整形",
      "  // データ取得日（変換した日）: " + meta.updated,
      "  // 対象期間: " + meta.startDate + " 〜 " + meta.endDate + " (" + meta.count + "件)",
      "  var HOLIDAY_META = " + JSON.stringify(meta, null, 2).replace(/\n/g, "\n  ") + ";",
      "",
      "  var HOLIDAYS = " + JSON.stringify(data, null, 2).replace(/\n/g, "\n  ") + ";",
      "",
      "  return Object.freeze({",
      "    meta: Object.freeze(HOLIDAY_META),",
      "    items: Object.freeze(HOLIDAYS),",
      "    isHoliday: function (isoDate) {",
      "      return Object.prototype.hasOwnProperty.call(HOLIDAYS, isoDate);",
      "    },",
      "    getHolidayName: function (isoDate) {",
      "      return HOLIDAYS[isoDate] || null;",
      "    }",
      "  });",
      "});",
      ""
    ];
    return lines.join("\n");
  }

  if (btnDownloadHolidays) {
    btnDownloadHolidays.addEventListener("click", function () {
      // 最後に選んだファイルの検証に成功した結果だけを出力する。
      if (btnDownloadHolidays.disabled || !parsedHolidays || parsedHolidays.token !== csvLoadToken) return;
      downloadFile("holidays.js", buildHolidaysSource(parsedHolidays.meta, parsedHolidays.data), "application/javascript");
      showStatus(holidayStatus, "「" + parsedHolidays.fileName + "」から生成した holidays.js をダウンロードしました。フォルダーへ配置してください。", "success");
    });
  }

  function downloadFile(filename, content, mimeType) {
    var blob = new Blob([content], { type: mimeType });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  // 検証処理を読み込めない場合は、取込み・出力をすべて止める。
  if (!validation) {
    [customFileInput, newCustomDate, newCustomReason, btnDownloadCustom, csvFileInput, btnDownloadHolidays].forEach(function (el) {
      if (el) el.disabled = true;
    });
    if (customAddForm) {
      var submit = customAddForm.querySelector("button[type=submit]");
      if (submit) submit.disabled = true;
    }
    var message = "検証処理（data-validation.js）を読み込めないため、保守ツールを使用できません。ファイルの配置を確認してください。";
    showStatus(customStatus, message, "error");
    showStatus(holidayStatus, message, "error");
    return;
  }

  updateHolidayDownloadState();

})(window, document);
