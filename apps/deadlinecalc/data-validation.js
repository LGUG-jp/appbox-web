/**
 * 期限・日数かんたん計算 祝日辞書・独自閉庁日の検証と取込み
 *
 * 本体（index.html）は起動時に両辞書を検証し、保守ツール（maintenance.html）は
 * 設定ファイル・祝日CSVの取込みに使う。DOMに依存せず、ブラウザとNodeの両方で動く。
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.DeadlineCalcDataValidation = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var LIMITS = Object.freeze({
    // 保守ツールで読み込むファイルの容量（読込み前に検査する）
    // 1,000件・各100文字の設定を出力しても読み戻せる大きさにする。
    customFileBytes: 512 * 1024,
    holidayCsvBytes: 1024 * 1024,
    // 件数・文字数（解析中に検査する）
    customEntries: 1000,
    holidayRows: 5000,
    nameChars: 100,
    lineChars: 1000
  });

  // 内閣府「国民の祝日」CSV（syukujitsu.csv）の見出し行
  var HOLIDAY_CSV_HEADER = "国民の祝日・休日月日,国民の祝日・休日名称";

  var hasOwn = Object.prototype.hasOwnProperty;

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  }

  function daysInMonth(year, month) {
    if (month === 2) return isLeapYear(year) ? 29 : 28;
    return [4, 6, 9, 11].indexOf(month) >= 0 ? 30 : 31;
  }

  function pad2(value) {
    return (value < 10 ? "0" : "") + value;
  }

  /** "YYYY-MM-DD" 形式の実在する日付か */
  function isValidIsoDate(value) {
    if (typeof value !== "string") return false;
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!m) return false;
    var year = Number(m[1]);
    var month = Number(m[2]);
    var day = Number(m[3]);
    return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
  }

  /** 毎年の閉庁日に使う "MM-DD" 形式の日付か（2月29日を含む） */
  function isValidMonthDay(value) {
    if (typeof value !== "string") return false;
    var m = /^(\d{2})-(\d{2})$/.exec(value);
    if (!m) return false;
    var month = Number(m[1]);
    var day = Number(m[2]);
    return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(2000, month);
  }

  function checkName(name, label) {
    if (typeof name !== "string" || name.trim() === "") {
      return label + "の名称が空です。";
    }
    if (name.length > LIMITS.nameChars) {
      return label + "の名称が" + LIMITS.nameChars + "文字を超えています。";
    }
    // U+2028・U+2029（行・段落の区切り）も、設定ファイルの読み戻しで改行として扱うため拒否する。
    if (/[\u0000-\u001f\u007f\u2028\u2029]/.test(name)) {
      return label + "の名称に改行などの制御文字が含まれています。";
    }
    return null;
  }

  function result(errors, value) {
    return { ok: errors.length === 0, errors: errors, value: errors.length ? null : value };
  }

  /**
   * 独自閉庁日の設定（{"YYYY-MM-DD" または "MM-DD": "理由"}）を検証する。
   * 本体の起動時と、保守ツールで読み込んだ結果の確認に使う。
   */
  function validateCustomClosedDays(map) {
    var errors = [];
    if (!map || typeof map !== "object" || Array.isArray(map)) {
      return result(["独自閉庁日の設定を読み込めませんでした（custom-closed-days.js）。"]);
    }
    var keys = Object.keys(map);
    if (keys.length > LIMITS.customEntries) {
      errors.push("独自閉庁日が" + LIMITS.customEntries + "件を超えています。");
    }
    keys.forEach(function (key) {
      if (!isValidIsoDate(key) && !isValidMonthDay(key)) {
        errors.push("独自閉庁日「" + key + "」は実在する日付（YYYY-MM-DD または MM-DD）ではありません。");
        return;
      }
      var nameError = checkName(map[key], "独自閉庁日「" + key + "」");
      if (nameError) errors.push(nameError);
    });
    return result(errors, map);
  }

  /**
   * 祝日辞書（holidays.js）の構造と内容を検証する。
   * 読込みに失敗した場合や、件数・期間が食い違う場合は ok=false。
   */
  function validateHolidayData(holidays) {
    try {
      return checkHolidayData(holidays);
    } catch (err) {
      return result(["祝日データを確認できませんでした（holidays.js）。"]);
    }
  }

  function checkHolidayData(holidays) {
    var errors = [];
    if (!holidays || typeof holidays !== "object") {
      return result(["祝日データを読み込めませんでした（holidays.js）。"]);
    }
    var meta = holidays.meta;
    var items = holidays.items;
    if (!meta || typeof meta !== "object") errors.push("祝日データに収録情報（meta）がありません。");
    if (!items || typeof items !== "object" || Array.isArray(items)) errors.push("祝日データに祝日の一覧（items）がありません。");
    if (typeof holidays.isHoliday !== "function" || typeof holidays.getHolidayName !== "function") {
      errors.push("祝日データの判定関数がありません。");
    }
    if (errors.length) return result(errors);

    if (!isValidIsoDate(meta.startDate) || !isValidIsoDate(meta.endDate) || meta.startDate > meta.endDate) {
      errors.push("祝日データの収録期間が正しくありません。");
    }
    if (typeof meta.updated !== "string" || !isValidIsoDate(meta.updated)) {
      errors.push("祝日データの取得日が正しくありません。");
    }
    var periodOk = errors.length === 0;
    var keys = Object.keys(items);
    if (meta.count !== keys.length) {
      errors.push("祝日データの件数（" + keys.length + "件）が、ファイル内に記録されている件数（" + meta.count + "件）と一致しません。");
    }
    if (keys.length === 0) errors.push("祝日データが0件です。");
    var invalid = 0;
    keys.forEach(function (key) {
      if (!isValidIsoDate(key) || checkName(items[key], "祝日") ||
          (periodOk && (key < meta.startDate || key > meta.endDate))) {
        invalid++;
      }
    });
    if (invalid) errors.push("祝日データに正しくない項目が" + invalid + "件あります。");

    // 本アプリの計算は一覧（items）を判定元にする（calc-core.js）。判定関数は他のアプリ（ガントチャート作成）が
    // 使うため、一覧の各日について、判定関数が同じ結果を返すことを確かめる。
    var mismatch = 0;
    try {
      keys.forEach(function (key) {
        if (holidays.isHoliday(key) !== true || holidays.getHolidayName(key) !== items[key]) mismatch++;
      });
    } catch (err) {
      errors.push("祝日データの判定関数が正しく動作しません。");
      mismatch = 0;
    }
    if (mismatch) errors.push("祝日データの判定関数の結果が、祝日の一覧と" + mismatch + "件一致しません。");
    return result(errors, holidays);
  }

  // ---- 保守ツール: custom-closed-days.js の読取り ----

  function sourceError(message, line) {
    var err = new Error((line ? line + "行目: " : "") + message);
    err.line = line || 0;
    return err;
  }

  /**
   * 設定ファイルを字句に分ける。対象は、同梱の custom-closed-days.js と保守ツールが出力する形式で使う
   * 構文（コメント、"…" / '…' の文字列、識別子、記号）だけ。テンプレート文字列・正規表現・
   * 割り算の「/」、\x・\u{…} などのエスケープ、行継続は扱わず、読取りを中止する。
   */
  function isLineBreak(c) {
    return c === "\n" || c === "\r" || c === "\u2028" || c === "\u2029";
  }

  // 長いものから順に照合する。
  var MULTI_CHAR_OPERATORS = ["!==", "===", "!=", "==", "&&", "||", "=>"];

  function tokenize(text) {
    var tokens = [];
    var i = 0;
    var line = 1;
    var length = text.length;
    var simple = { "n": "\n", "r": "\r", "t": "\t", "\\": "\\", "\"": "\"", "'": "'", "/": "/", "b": "\b", "f": "\f", "0": "\0" };
    function nextLine() {
      // CRLF は1行として数える。
      if (text[i] === "\r" && text[i + 1] === "\n") i++;
      i++;
      line++;
    }
    while (i < length) {
      var c = text[i];
      if (isLineBreak(c)) { nextLine(); continue; }
      if (c === " " || c === "\t" || c === "\v" || c === "\f" || c === "\u00a0" || c === "\ufeff") { i++; continue; }
      if (c === "/" && text[i + 1] === "/") {
        while (i < length && !isLineBreak(text[i])) i++;
        continue;
      }
      if (c === "/" && text[i + 1] === "*") {
        var startLine = line;
        i += 2;
        while (i < length && !(text[i] === "*" && text[i + 1] === "/")) {
          if (isLineBreak(text[i])) nextLine(); else i++;
        }
        if (i >= length) throw sourceError("コメントが閉じられていません。", startLine);
        i += 2;
        continue;
      }
      if (c === "\"" || c === "'") {
        var start = line;
        var value = "";
        i++;
        while (true) {
          if (i >= length || isLineBreak(text[i])) throw sourceError("文字列が閉じられていません。", start);
          var ch = text[i];
          if (ch === c) { i++; break; }
          if (ch === "\\") {
            var next = text[i + 1];
            if (next === "u" && /^[0-9a-fA-F]{4}$/.test(text.slice(i + 2, i + 6))) {
              value += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
              i += 6;
            } else if (hasOwn.call(simple, next) && !(next === "0" && /[0-9]/.test(text[i + 2] || ""))) {
              value += simple[next];
              i += 2;
            } else {
              throw sourceError("文字列に、この画面で読み取れないエスケープ（\\" + (next || "") + "）があります。", line);
            }
          } else {
            value += ch;
            i++;
          }
          if (value.length > LIMITS.lineChars) throw sourceError("文字列が長すぎます。", start);
        }
        tokens.push({ type: "string", value: value, line: start });
        continue;
      }
      if (c === "`") throw sourceError("テンプレート文字列（`）には対応していません。", line);
      if (c === "/") throw sourceError("コメント以外の「/」（正規表現・割り算）には対応していません。", line);
      if (/[A-Za-z_$]/.test(c)) {
        var id = c;
        i++;
        while (i < length && /[A-Za-z0-9_$]/.test(text[i])) id += text[i++];
        tokens.push({ type: "ident", value: id, line: line });
        continue;
      }
      // 複数文字の演算子は1つの字句にする（「! ==」「& /* */ &」のように分割された記述を、定型と一致させない）。
      var op = null;
      for (var o = 0; o < MULTI_CHAR_OPERATORS.length && !op; o++) {
        if (text.substr(i, MULTI_CHAR_OPERATORS[o].length) === MULTI_CHAR_OPERATORS[o]) op = MULTI_CHAR_OPERATORS[o];
      }
      op = op || c;
      tokens.push({ type: "punct", value: op, line: line });
      i += op.length;
    }
    return tokens;
  }

  function isPunct(token, value) {
    return !!token && token.type === "punct" && token.value === value;
  }

  // 読み取るファイルの形（同梱の custom-closed-days.js と、保守ツールが出力するファイル）。
  // コメント・空白・改行の違いは問わないが、字句の並びはこのとおりでなければならない。
  var CUSTOM_SOURCE_HEADS = [
    "(function (root) { \"use strict\"; var customClosedDays = {",
    "(function (root) { var customClosedDays = {"
  ];
  var CUSTOM_SOURCE_TAILS = [
    "}; if (typeof module !== \"undefined\" && module.exports) { module.exports = customClosedDays; }" +
      " if (root) { root.AppBoxCustomClosedDays = customClosedDays; }" +
      " })(typeof globalThis !== \"undefined\" ? globalThis : this);",
    "}; if (root) { root.AppBoxCustomClosedDays = customClosedDays; }" +
      " })(typeof globalThis !== \"undefined\" ? globalThis : this);"
  ];
  var customSourcePatterns = null;

  function sourcePatterns() {
    if (!customSourcePatterns) {
      customSourcePatterns = {
        heads: CUSTOM_SOURCE_HEADS.map(tokenize),
        tails: CUSTOM_SOURCE_TAILS.map(tokenize)
      };
    }
    return customSourcePatterns;
  }

  /** tokens[from] から pattern と同じ字句が並んでいれば、一致した字句数を、違えば -1 を返す */
  function matchTokens(tokens, from, pattern) {
    for (var k = 0; k < pattern.length; k++) {
      var actual = tokens[from + k];
      if (!actual || actual.type !== pattern[k].type || actual.value !== pattern[k].value) return -1;
    }
    return pattern.length;
  }

  /** 一致しなかった最初の字句（行番号の表示用） */
  function firstMismatch(tokens, from, patterns) {
    var best = from;
    patterns.forEach(function (pattern) {
      var k = 0;
      while (k < pattern.length && tokens[from + k] && tokens[from + k].type === pattern[k].type &&
             tokens[from + k].value === pattern[k].value) k++;
      if (from + k > best) best = from + k;
    });
    return tokens[best] || tokens[tokens.length - 1] || null;
  }

  /**
   * custom-closed-days.js を読み取り、検証する。
   * 受け付けるのは、同梱ファイル・保守ツールの出力と同じ形だけ（CUSTOM_SOURCE_HEADS・TAILS）。
   * 本体が読む設定（root.AppBoxCustomClosedDays）と、ここで読み取る設定が必ず一致するよう、
   * それ以外の文が1つでもあれば読み取らない。コメント内の記述は無視する。
   * 1件でも不正があれば例外を投げ、結果を返さない。
   */
  function parseCustomClosedDaysSource(text) {
    if (typeof text !== "string") throw sourceError("ファイルを読み取れませんでした。");
    var tokens = tokenize(text);
    var patterns = sourcePatterns();
    var formatHint = "本アプリの custom-closed-days.js（または保守ツールで出力したファイル）と形式が異なります。";

    var p = -1;
    for (var h = 0; h < patterns.heads.length && p < 0; h++) {
      p = matchTokens(tokens, 0, patterns.heads[h]);
    }
    if (p < 0) {
      var headToken = firstMismatch(tokens, 0, patterns.heads);
      throw sourceError("ファイルの先頭部分が" + formatHint, headToken ? headToken.line : 0);
    }

    var map = Object.create(null);
    var count = 0;
    while (true) {
      var token = tokens[p];
      if (!token) throw sourceError("customClosedDays の定義が閉じられていません。");
      if (isPunct(token, "}")) break;
      if (token.type !== "string") {
        throw sourceError("日付は \"YYYY-MM-DD\" のように引用符で囲んでください。", token.line);
      }
      var colon = tokens[p + 1];
      var value = tokens[p + 2];
      if (!isPunct(colon, ":") || !value || value.type !== "string") {
        throw sourceError("「\"日付\": \"理由\"」の形式で記述してください。", token.line);
      }
      var key = token.value;
      if (!isValidIsoDate(key) && !isValidMonthDay(key)) {
        throw sourceError("「" + key + "」は実在する日付（YYYY-MM-DD または MM-DD）ではありません。", token.line);
      }
      if (hasOwn.call(map, key)) {
        throw sourceError("日付「" + key + "」が重複しています。", token.line);
      }
      var nameError = checkName(value.value, "日付「" + key + "」");
      if (nameError) throw sourceError(nameError, value.line);
      // 本体と同じ値を表示・出力するため、名称は書かれたとおりに保持する（前後の空白も削らない）。
      map[key] = value.value;
      count++;
      if (count > LIMITS.customEntries) {
        throw sourceError("独自閉庁日が" + LIMITS.customEntries + "件を超えています。", token.line);
      }
      var after = tokens[p + 3];
      if (isPunct(after, ",")) {
        p += 4;
      } else if (isPunct(after, "}")) {
        p += 3;
      } else {
        throw sourceError("項目の区切り（,）がありません。", value.line);
      }
    }

    var tailOk = false;
    for (var t = 0; t < patterns.tails.length && !tailOk; t++) {
      var used = matchTokens(tokens, p, patterns.tails[t]);
      tailOk = used >= 0 && p + used === tokens.length;
    }
    if (!tailOk) {
      var tailToken = firstMismatch(tokens, p, patterns.tails);
      throw sourceError("customClosedDays の定義より後の部分が" + formatHint, tailToken ? tailToken.line : 0);
    }

    var sorted = {};
    Object.keys(map).sort().forEach(function (k) { sorted[k] = map[k]; });
    return sorted;
  }

  // ---- 保守ツール: 内閣府 syukujitsu.csv の読取り ----

  /**
   * 内閣府「国民の祝日」CSVを厳密に読み取る。
   * 見出し・列数・実在日・名称・重複を検査し、1行でも不正があれば例外を投げる。
   */
  function parseHolidayCsv(text) {
    if (typeof text !== "string") throw sourceError("ファイルを読み取れませんでした。");
    var lines = text.replace(/^\ufeff/, "").split(/\r\n|\n|\r/);
    while (lines.length && lines[lines.length - 1].trim() === "") lines.pop();
    if (!lines.length) throw sourceError("CSVにデータがありません。");
    if (lines.length - 1 > LIMITS.holidayRows) {
      throw sourceError("祝日の行数が上限の" + LIMITS.holidayRows + "行を超えています。");
    }
    if (lines[0].trim() !== HOLIDAY_CSV_HEADER) {
      throw sourceError("見出しが内閣府の syukujitsu.csv と異なります（「" + HOLIDAY_CSV_HEADER + "」が必要です）。", 1);
    }

    var data = Object.create(null);
    var dates = [];
    for (var n = 1; n < lines.length; n++) {
      var lineNo = n + 1;
      var line = lines[n];
      if (line.length > LIMITS.lineChars) throw sourceError("行が長すぎます。", lineNo);
      if (line.trim() === "") throw sourceError("空の行があります。", lineNo);
      var parts = line.split(",");
      if (parts.length !== 2) throw sourceError("列の数が2列ではありません。", lineNo);
      var m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(parts[0].trim());
      if (!m) throw sourceError("日付「" + parts[0].trim() + "」は YYYY/M/D の形式ではありません。", lineNo);
      var iso = m[1] + "-" + pad2(Number(m[2])) + "-" + pad2(Number(m[3]));
      if (!isValidIsoDate(iso)) throw sourceError("日付「" + parts[0].trim() + "」は実在しません。", lineNo);
      var name = parts[1].trim();
      var nameError = checkName(name, "日付「" + iso + "」");
      if (nameError) throw sourceError(nameError, lineNo);
      if (hasOwn.call(data, iso)) throw sourceError("日付「" + iso + "」が重複しています。", lineNo);
      data[iso] = name;
      dates.push(iso);
    }
    if (!dates.length) throw sourceError("祝日の行がありません。");

    dates.sort();
    var sorted = {};
    var countsByYear = {};
    dates.forEach(function (iso) {
      sorted[iso] = data[iso];
      var year = iso.slice(0, 4);
      countsByYear[year] = (countsByYear[year] || 0) + 1;
    });
    var lastYear = dates[dates.length - 1].slice(0, 4);
    return {
      data: sorted,
      dates: dates,
      count: dates.length,
      startDate: dates[0],
      endDate: lastYear + "-12-31",
      countsByYear: countsByYear
    };
  }

  /** 祝日の一覧（{日付: 名称}）どうしの差分 */
  function diffHolidays(current, next) {
    var added = [];
    var removed = [];
    var renamed = [];
    current = current || {};
    Object.keys(next).sort().forEach(function (date) {
      if (!hasOwn.call(current, date)) {
        added.push({ date: date, name: next[date] });
      } else if (current[date] !== next[date]) {
        renamed.push({ date: date, from: current[date], to: next[date] });
      }
    });
    Object.keys(current).sort().forEach(function (date) {
      if (!hasOwn.call(next, date)) removed.push({ date: date, name: current[date] });
    });
    return { added: added, removed: removed, renamed: renamed };
  }

  /** 年ごとの件数 */
  function countByYear(items) {
    var counts = {};
    Object.keys(items || {}).forEach(function (date) {
      var year = date.slice(0, 4);
      counts[year] = (counts[year] || 0) + 1;
    });
    return counts;
  }

  return Object.freeze({
    LIMITS: LIMITS,
    HOLIDAY_CSV_HEADER: HOLIDAY_CSV_HEADER,
    isValidIsoDate: isValidIsoDate,
    isValidMonthDay: isValidMonthDay,
    validateCustomClosedDays: validateCustomClosedDays,
    validateHolidayData: validateHolidayData,
    parseCustomClosedDaysSource: parseCustomClosedDaysSource,
    parseHolidayCsv: parseHolidayCsv,
    diffHolidays: diffHolidays,
    countByYear: countByYear
  });
});
