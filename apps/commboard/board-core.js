/*
 * コミュニケーション支援ボード作成: 画面に依存しない中核処理。
 * ボードのデータの形、テンプレートからの作成、編集操作、保存形式の書出しと検査を扱います。
 * ブラウザでは window.AppBoxCommBoard、Nodeの試験では module.exports として使います。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AppBoxCommBoard = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  var FORMAT = "appbox-commboard";
  // 版2で、区分の種類（カード・表・図解）と、カードの絵記号を足しました。版1のファイルも読み込めます（#452）。
  // 図解とカードの絵記号は、未リリースのうちに版2へ足したため、版は上げていません（#452のPlan）。
  // リリース後は、保存形式に項目や値を足すたびに版を上げます。
  var FORMAT_VERSION = 2;
  var READABLE_VERSIONS = Object.freeze([1, 2]);

  // 上限は、A4横のボードとして現実的な量に余裕を持たせた値です。
  var LIMITS = Object.freeze({
    title: 60,
    ja: 60,
    kana: 80,
    en: 100,
    // 図解のやさしい説明の上限です。
    desc: 100,
    pages: 30,
    sectionsPerPage: 12,
    itemsPerSection: 40,
    totalItems: 400,
    images: 100,
    imageBytes: 10 * 1024 * 1024,
    // 画像はBase64（約4/3倍）で保存するため、合計を100MBまでにして保存ファイル（150MB）に収めます。
    totalImageBytes: 100 * 1024 * 1024,
    imagePixels: 16000000,
    imageSide: 8000,
    fileBytes: 150 * 1024 * 1024,
    // 元に戻せる回数です。
    history: 50,
    // 履歴だけが持つ画像（今のボードも参照している画像を除く）の合計の上限です（#428）。
    historyImageBytes: 100 * 1024 * 1024,
  });

  var COLORS = Object.freeze(["yellow", "blue", "green", "red", "purple", "gray"]);
  var COLOR_LABELS = Object.freeze({
    yellow: "黄", blue: "青", green: "緑", red: "赤", purple: "紫", gray: "灰",
  });
  var SIZES = Object.freeze(["l", "m", "s"]);
  var SIZE_LABELS = Object.freeze({ l: "大", m: "中", s: "小" });
  var COLUMNS = Object.freeze([2, 3, 4, 5]);
  var MIMES = Object.freeze(["image/png", "image/jpeg", "image/webp"]);
  // 区分の種類です。表の区分は、字と配置をアプリ側（board-templates.js）に持ち、保存ファイルには種類名だけを書きます。
  // 表の中身を変えるときは、新しい種類名を足し、古い種類名の中身は変えません。
  var SECTION_TYPES = Object.freeze(["cards", "table", "diagram"]);
  var TABLES = Object.freeze(["hiragana-1"]);
  var TABLE_LABELS = Object.freeze({ "hiragana-1": "ひらがな表" });
  // 図解の区分は、絵記号と配置をアプリ側に持ち、保存ファイルには種類名と文字だけを書きます。
  // 種類ごとに文字の枠が決まっています。中身を変えるときは、表と同じく新しい種類名を足します。
  var DIAGRAMS = Object.freeze({
    "moving-1": Object.freeze(["out", "within", "in"]),
    "juminhyo-1": Object.freeze(["who", "all", "part", "contents", "honseki", "setainushi", "mynumber", "include", "exclude"]),
    "koseki-1": Object.freeze(["all", "one"]),
  });
  var DIAGRAM_LABELS = Object.freeze({
    "moving-1": "引っ越しの図解", "juminhyo-1": "住民票の写しの図解", "koseki-1": "戸籍証明書の図解",
  });
  var DIAGRAM_FIELDS = Object.freeze(["ja", "kana", "desc", "en"]);
  // カードに付けられる、同梱の絵記号の名前です（在留カード等の輪郭）。
  var SYMBOLS = Object.freeze(["card-two", "card-one"]);

  var idCounter = 0;
  function newId(prefix) {
    idCounter += 1;
    return prefix + "-" + idCounter;
  }

  function fail(message) {
    throw new Error(message);
  }

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function cleanText(value) {
    // 改行・制御文字を空白にそろえ、前後の空白を除きます。
    return String(value === undefined || value === null ? "" : value)
      .replace(/[\u0000-\u001f\u007f]+/g, " ")
      .trim();
  }

  function clampText(value, max) {
    return Array.from(cleanText(value)).slice(0, max).join("");
  }

  function textLength(value) {
    return Array.from(value).length;
  }

  // ---- 作成 ----

  function makeText(source) {
    var text = isPlainObject(source) ? source : {};
    return {
      ja: clampText(text.ja, LIMITS.ja),
      kana: clampText(text.kana, LIMITS.kana),
      en: clampText(text.en, LIMITS.en),
    };
  }

  function makeItem(source) {
    var data = isPlainObject(source) ? source : {};
    var text = makeText(data);
    return {
      id: newId("item"),
      ja: text.ja,
      kana: text.kana,
      en: text.en,
      size: SIZES.indexOf(data.size) >= 0 ? data.size : "m",
      image: data.image ? copyImage(data.image) : null,
      // 画像があるときは、絵記号を持ちません（画像を取り込むと絵記号は外れます）。
      symbol: !data.image && SYMBOLS.indexOf(data.symbol) >= 0 ? data.symbol : null,
    };
  }

  function isTableSource(data) {
    return data.type === "table" && TABLES.indexOf(data.table) >= 0;
  }

  function isDiagramSource(data) {
    return data.type === "diagram" && typeof data.diagram === "string" &&
      Object.prototype.hasOwnProperty.call(DIAGRAMS, data.diagram);
  }

  function makeSlot(source) {
    var slot = isPlainObject(source) ? source : {};
    var copy = {};
    DIAGRAM_FIELDS.forEach(function (field) { copy[field] = clampText(slot[field], LIMITS[field]); });
    return copy;
  }

  function makeTexts(diagram, source) {
    var data = isPlainObject(source) ? source : {};
    var texts = {};
    DIAGRAMS[diagram].forEach(function (key) { texts[key] = makeSlot(data[key]); });
    return texts;
  }

  // 表と図解の区分も、アプリの中では空の項目の一覧を持ちます（件数の数え方などを、カードの区分と同じ処理で扱うため）。
  function makeSection(source) {
    var data = isPlainObject(source) ? source : {};
    var table = isTableSource(data);
    var diagram = !table && isDiagramSource(data);
    var section = {
      id: newId("section"),
      type: table ? "table" : diagram ? "diagram" : "cards",
      heading: makeText(data.heading),
      color: COLORS.indexOf(data.color) >= 0 ? data.color : "yellow",
      items: table || diagram ? [] : (Array.isArray(data.items) ? data.items : []).map(makeItem),
    };
    if (table) section.table = data.table;
    if (diagram) {
      section.diagram = data.diagram;
      section.texts = makeTexts(data.diagram, data.texts);
    }
    return section;
  }

  function isTable(section) {
    return Boolean(section && section.type === "table");
  }

  function isDiagram(section) {
    return Boolean(section && section.type === "diagram");
  }

  // 項目を足せない区分（表・図解）です。
  function isFixed(section) {
    return isTable(section) || isDiagram(section);
  }

  function fixedLabel(section) {
    return isDiagram(section) ? (DIAGRAM_LABELS[section.diagram] || "図解") : tableLabel(section);
  }

  function tableLabel(section) {
    return TABLE_LABELS[section.table] || "表";
  }

  function makePage(source) {
    var data = isPlainObject(source) ? source : {};
    return {
      id: newId("page"),
      columns: COLUMNS.indexOf(data.columns) >= 0 ? data.columns : 3,
      sections: (Array.isArray(data.sections) ? data.sections : []).map(makeSection),
    };
  }

  function copyImage(image) {
    return { mime: image.mime, width: image.width, height: image.height, data: image.data };
  }

  function createBoard(template) {
    if (!isPlainObject(template)) fail("テンプレートが見つかりません。");
    return {
      title: clampText(template.title, LIMITS.title),
      pages: (Array.isArray(template.pages) ? template.pages : []).map(makePage),
    };
  }

  // ---- 検索 ----

  function locate(board, id) {
    for (var p = 0; p < board.pages.length; p += 1) {
      var page = board.pages[p];
      if (page.id === id) return { kind: "page", page: page, pageIndex: p };
      for (var s = 0; s < page.sections.length; s += 1) {
        var section = page.sections[s];
        if (section.id === id) {
          return { kind: "section", page: page, pageIndex: p, section: section, sectionIndex: s };
        }
        for (var i = 0; i < section.items.length; i += 1) {
          if (section.items[i].id === id) {
            return {
              kind: "item", page: page, pageIndex: p, section: section, sectionIndex: s,
              item: section.items[i], itemIndex: i,
            };
          }
        }
      }
    }
    return null;
  }

  function need(board, id, kind) {
    var found = locate(board, id);
    if (!found || found.kind !== kind) fail("対象が見つかりません。画面を再読込みしてください。");
    return found;
  }

  function countItems(board) {
    var total = 0;
    board.pages.forEach(function (page) {
      page.sections.forEach(function (section) { total += section.items.length; });
    });
    return total;
  }

  function countImages(board) {
    var total = 0;
    board.pages.forEach(function (page) {
      page.sections.forEach(function (section) {
        section.items.forEach(function (item) { if (item.image) total += 1; });
      });
    });
    return total;
  }

  // ---- 編集操作（成功時は対象のid、移動できない場合はnullを返します） ----

  function moveInArray(array, index, delta) {
    var target = index + delta;
    if (target < 0 || target >= array.length) return false;
    var moved = array.splice(index, 1)[0];
    array.splice(target, 0, moved);
    return true;
  }

  function addPage(board, afterId, columns) {
    if (board.pages.length >= LIMITS.pages) fail("ページは" + LIMITS.pages + "ページまでです。");
    var page = makePage({ columns: COLUMNS.indexOf(columns) >= 0 ? columns : 3, sections: [] });
    var index = board.pages.length;
    if (afterId) index = need(board, afterId, "page").pageIndex + 1;
    board.pages.splice(index, 0, page);
    return page.id;
  }

  function removePage(board, id) {
    var found = need(board, id, "page");
    if (board.pages.length <= 1) fail("ページを1つ以上残してください。");
    board.pages.splice(found.pageIndex, 1);
    return id;
  }

  function movePage(board, id, delta) {
    var found = need(board, id, "page");
    return moveInArray(board.pages, found.pageIndex, delta) ? id : null;
  }

  function setColumns(board, id, columns) {
    var found = need(board, id, "page");
    var value = Number(columns);
    if (COLUMNS.indexOf(value) < 0) fail("列数を選び直してください。");
    found.page.columns = value;
    return id;
  }

  function addSection(board, pageId, source) {
    var found = need(board, pageId, "page");
    if (found.page.sections.length >= LIMITS.sectionsPerPage) {
      fail("1ページの区分は" + LIMITS.sectionsPerPage + "個までです。");
    }
    var data = source || { heading: { ja: "新しい区分" }, items: [] };
    var itemCount = Array.isArray(data.items) ? data.items.length : 0;
    if (itemCount > LIMITS.itemsPerSection) fail("1つの区分の項目は" + LIMITS.itemsPerSection + "個までです。");
    if (countItems(board) + itemCount > LIMITS.totalItems) fail("項目は全体で" + LIMITS.totalItems + "個までです。");
    var section = makeSection(data);
    found.page.sections.push(section);
    return section.id;
  }

  /**
   * 1ページを占める共通項目（ひらがな表等）を、afterIdのページの直後に新しいページを足して置きます。
   * 上限を超えるときは、ページも区分も足しません。
   */
  function addSectionOnNewPage(board, afterId, source, columns) {
    if (board.pages.length >= LIMITS.pages) fail("ページは" + LIMITS.pages + "ページまでです。");
    var data = source || {};
    var itemCount = Array.isArray(data.items) && !isTableSource(data) && !isDiagramSource(data) ? data.items.length : 0;
    if (itemCount > LIMITS.itemsPerSection) fail("1つの区分の項目は" + LIMITS.itemsPerSection + "個までです。");
    if (countItems(board) + itemCount > LIMITS.totalItems) fail("項目は全体で" + LIMITS.totalItems + "個までです。");
    var pageId = addPage(board, afterId, columns);
    var sectionId = addSection(board, pageId, data);
    return { pageId: pageId, sectionId: sectionId };
  }

  function removeSection(board, id) {
    var found = need(board, id, "section");
    found.page.sections.splice(found.sectionIndex, 1);
    return id;
  }

  function moveSection(board, id, delta) {
    var found = need(board, id, "section");
    return moveInArray(found.page.sections, found.sectionIndex, delta) ? id : null;
  }

  function moveSectionToPage(board, id, pageId) {
    var found = need(board, id, "section");
    var target = need(board, pageId, "page");
    if (target.page === found.page) return null;
    if (target.page.sections.length >= LIMITS.sectionsPerPage) {
      fail("移動先のページの区分が上限（" + LIMITS.sectionsPerPage + "個）に達しています。");
    }
    found.page.sections.splice(found.sectionIndex, 1);
    target.page.sections.push(found.section);
    return id;
  }

  function setSectionColor(board, id, color) {
    var found = need(board, id, "section");
    if (COLORS.indexOf(color) < 0) fail("色を選び直してください。");
    found.section.color = color;
    return id;
  }

  function setHeadingText(board, id, field, value) {
    var found = need(board, id, "section");
    if (!LIMITS[field] || ["ja", "kana", "en"].indexOf(field) < 0) fail("入力欄が見つかりません。");
    found.section.heading[field] = clampText(value, LIMITS[field]);
    return id;
  }

  function addItem(board, sectionId, source) {
    var found = need(board, sectionId, "section");
    if (isFixed(found.section)) fail(fixedLabel(found.section) + "には項目を追加できません。");
    if (found.section.items.length >= LIMITS.itemsPerSection) {
      fail("1つの区分の項目は" + LIMITS.itemsPerSection + "個までです。");
    }
    if (countItems(board) >= LIMITS.totalItems) fail("項目は全体で" + LIMITS.totalItems + "個までです。");
    var item = makeItem(source || { ja: "新しい項目" });
    found.section.items.push(item);
    return item.id;
  }

  function removeItem(board, id) {
    var found = need(board, id, "item");
    found.section.items.splice(found.itemIndex, 1);
    return id;
  }

  function moveItem(board, id, delta) {
    var found = need(board, id, "item");
    return moveInArray(found.section.items, found.itemIndex, delta) ? id : null;
  }

  function setItemText(board, id, field, value) {
    var found = need(board, id, "item");
    if (["ja", "kana", "en"].indexOf(field) < 0) fail("入力欄が見つかりません。");
    found.item[field] = clampText(value, LIMITS[field]);
    return id;
  }

  function setItemSize(board, id, size) {
    var found = need(board, id, "item");
    if (SIZES.indexOf(size) < 0) fail("大きさを選び直してください。");
    found.item.size = size;
    return id;
  }

  function needDiagram(board, id) {
    var found = need(board, id, "section");
    if (!isDiagram(found.section)) fail("図解の区分ではありません。");
    return found;
  }

  function setDiagramText(board, id, slot, field, value) {
    var found = needDiagram(board, id);
    if (DIAGRAMS[found.section.diagram].indexOf(slot) < 0 || DIAGRAM_FIELDS.indexOf(field) < 0) {
      fail("入力欄が見つかりません。");
    }
    found.section.texts[slot][field] = clampText(value, LIMITS[field]);
    return id;
  }

  /** 図解の見出しと文字を、渡された初期値（board-templates.js の diagrams）に戻します。 */
  function resetDiagram(board, id, initialTexts, initialHeading) {
    var found = needDiagram(board, id);
    found.section.texts = makeTexts(found.section.diagram, initialTexts);
    if (initialHeading !== undefined) found.section.heading = makeText(initialHeading);
    return id;
  }

  function setBoardTitle(board, value) {
    board.title = clampText(value, LIMITS.title);
  }

  // ---- 画像 ----

  function lowerName(file) {
    return String(file && file.name ? file.name : "").toLowerCase();
  }

  /** 取り込む前の、ファイル名・種類・容量の検査です。 */
  function checkImageFile(file) {
    var name = lowerName(file);
    var type = String(file && file.type ? file.type : "").toLowerCase();
    if (/\.svgz?$/.test(name) || type === "image/svg+xml") {
      fail("SVG画像は取り込めません（スクリプトを含むことがあるため）。PNG・JPEG・WebPに変換してから取り込んでください。");
    }
    if (!file || typeof file.size !== "number" || file.size <= 0) fail("画像ファイルが空です。");
    if (file.size > LIMITS.imageBytes) {
      fail("画像ファイルが大きすぎます（1枚10MBまで）。縮小してから取り込んでください。");
    }
  }

  /** 実体ヘッダーから得た寸法の検査です。 */
  function checkImageHeader(header) {
    if (!header || MIMES.indexOf(header.mime) < 0) fail("PNG・JPEG・WebP形式の画像を選択してください。");
    if (header.width > LIMITS.imageSide || header.height > LIMITS.imageSide ||
        header.width * header.height > LIMITS.imagePixels) {
      fail("画像の画素数が大きすぎます（1,600万画素・1辺8,000画素まで）。縮小してから取り込んでください。");
    }
  }

  function imageBytes(image) {
    var padding = /==$/.test(image.data) ? 2 : /=$/.test(image.data) ? 1 : 0;
    return Math.floor(image.data.length / 4) * 3 - padding;
  }

  function totalImageBytes(board, exceptId) {
    var total = 0;
    board.pages.forEach(function (page) {
      page.sections.forEach(function (section) {
        section.items.forEach(function (item) {
          if (item.image && item.id !== exceptId) total += imageBytes(item.image);
        });
      });
    });
    return total;
  }

  function setItemImage(board, id, image) {
    var found = need(board, id, "item");
    if (!found.item.image && countImages(board) >= LIMITS.images) {
      fail("画像は全体で" + LIMITS.images + "枚までです。");
    }
    if (!image || MIMES.indexOf(image.mime) < 0 || typeof image.data !== "string") fail("画像を取り込めませんでした。");
    if (totalImageBytes(board, id) + imageBytes(image) > LIMITS.totalImageBytes) {
      fail("画像の合計が大きすぎます（全体で100MBまで）。縮小した画像を使うか、使わない画像を外してください。");
    }
    var current = found.item.image;
    // 同じ画像を再度取り込んだときは、履歴で共有している参照を保ちます。
    if (!current || current.mime !== image.mime || current.width !== image.width ||
        current.height !== image.height || current.data !== image.data) {
      found.item.image = copyImage(image);
      found.item.symbol = null;
    }
    return id;
  }

  function clearItemImage(board, id) {
    var found = need(board, id, "item");
    found.item.image = null;
    return id;
  }

  function imageDataUrl(image) {
    return "data:" + image.mime + ";base64," + image.data;
  }

  function decodeBase64(text) {
    if (typeof text !== "string" || text.length === 0 || text.length % 4 !== 0 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
      fail("画像のデータが壊れています。");
    }
    var binary = atob(text);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  // ---- 見本での日本語の折り返し ----

  var HIRAGANA = /^[\u3041-\u3096\u30fc]+$/;
  // 漢字・数字が続く間（「保険＋料」「1＋枚」等）は1つの塊にします。カタカナ語は語ごとに分けます。
  var CONTENT_START = /^[\u4e00-\u9fff\u30050-9\uff10-\uff19]/;
  // 2文字以下のカタカナ（「マイ」等）は、続くカタカナ語とつなげます（「マイナンバー」）。
  var KATAKANA = /^[\u30a1-\u30fa\u30fc]+$/;
  var CONTENT_END = /[\u4e00-\u9fff\u30050-9\uff10-\uff19]$/;

  /**
   * 単語に分けた日本語（Intl.Segmenterの結果）を、折り返してよい塊（おおむね文節）にまとめます。
   * 漢字・数字の続きと、後に付くひらがな・閉じ括弧等は前の塊に付け、「ください」の前、
   * 「お」「ご」の前、開き括弧の前では新しい塊にします。
   */
  function chunkSegments(parts) {
    var chunks = [];
    parts.forEach(function (part) {
      if (!part) return;
      var last = chunks.length - 1;
      var previous = last >= 0 ? chunks[last] : "";
      var startNew =
        last < 0 ||
        /^[（「『]/.test(part) ||
        (!/^[）」』、。・？！，．\s]/.test(part) &&
          !/[（「『]$/.test(previous) &&
          !/^[おご]$/.test(previous) &&
          (part === "お" || part === "ご" || /^くだ/.test(part) ||
            !(HIRAGANA.test(part) || (CONTENT_START.test(part) && CONTENT_END.test(previous)) ||
              (KATAKANA.test(part) && KATAKANA.test(previous) && previous.length <= 2))));
      if (startNew) chunks.push(part);
      else chunks[last] += part;
    });
    return chunks;
  }

  // ---- 保存・読込み ----

  function exportText(text) {
    return { ja: text.ja, kana: text.kana, en: text.en };
  }

  // ---- 編集の履歴（元に戻す・やり直し） ----

  // 画像は差し替えるときに新しいものへ置き換え、中身を書き換えないため、
  // 履歴では画像のデータを写さずに同じものを指します（同じ画像は、何回分の履歴が指しても1つ分です）。
  // ただし、画像を差し替えると、前の画像は履歴が指している間は残ります（履歴の画像の合計容量には、まだ上限がありません）。
  function cloneBoard(board) {
    return {
      title: board.title,
      pages: board.pages.map(function (page) {
        return {
          id: page.id,
          columns: page.columns,
          sections: page.sections.map(function (section) {
            var copy = {
              id: section.id,
              type: section.type,
              heading: exportText(section.heading),
              color: section.color,
              items: section.items.map(function (item) {
                return {
                  id: item.id, ja: item.ja, kana: item.kana, en: item.en, size: item.size, image: item.image, symbol: item.symbol,
                };
              }),
            };
            if (section.table) copy.table = section.table;
            if (section.diagram) {
              copy.diagram = section.diagram;
              copy.texts = makeTexts(section.diagram, section.texts);
            }
            return copy;
          }),
        };
      }),
    };
  }

  function sameText(a, b) {
    return a.ja === b.ja && a.kana === b.kana && a.en === b.en;
  }

  function sameTexts(a, b) {
    if (!a || !b) return a === b;
    var keys = Object.keys(a);
    if (keys.length !== Object.keys(b).length) return false;
    return keys.every(function (key) {
      return b[key] && DIAGRAM_FIELDS.every(function (field) { return a[key][field] === b[key][field]; });
    });
  }

  // 2つのボードの内容が同じかを調べます（画像は同じものを指しているかで比べます）。
  function sameBoard(a, b) {
    if (a.title !== b.title || a.pages.length !== b.pages.length) return false;
    return a.pages.every(function (page, p) {
      var other = b.pages[p];
      if (page.id !== other.id || page.columns !== other.columns || page.sections.length !== other.sections.length) return false;
      return page.sections.every(function (section, s) {
        var peer = other.sections[s];
        if (section.id !== peer.id || section.type !== peer.type || section.table !== peer.table ||
            section.diagram !== peer.diagram || !sameTexts(section.texts, peer.texts) ||
            section.color !== peer.color || !sameText(section.heading, peer.heading) ||
            section.items.length !== peer.items.length) return false;
        return section.items.every(function (item, i) {
          var twin = peer.items[i];
          return item.id === twin.id && sameText(item, twin) && item.size === twin.size && item.image === twin.image &&
            item.symbol === twin.symbol;
        });
      });
    });
  }

  function snapshotBoard(board, selection) {
    return {
      board: cloneBoard(board),
      selection: selection ? { kind: selection.kind, id: selection.id } : null,
    };
  }

  function createHistory(limit) {
    return { limit: limit || LIMITS.history, undo: [], redo: [] };
  }

  function trimHistory(list, limit) {
    while (list.length > limit) list.shift();
  }

  // 操作の直前の状態を積みます。新しい操作をすると、やり直しの履歴は消えます。
  function pushHistory(history, entry) {
    history.undo.push(entry);
    trimHistory(history.undo, history.limit);
    history.redo.length = 0;
  }

  // current（今の状態）をやり直し側に積み、戻す先の状態を返します。戻せないときはnullです。
  function undoHistory(history, current) {
    if (!history.undo.length) return null;
    history.redo.push(current);
    trimHistory(history.redo, history.limit);
    return history.undo.pop();
  }

  function redoHistory(history, current) {
    if (!history.redo.length) return null;
    history.undo.push(current);
    trimHistory(history.undo, history.limit);
    return history.redo.pop();
  }

  function collectImages(board, into) {
    board.pages.forEach(function (page) {
      page.sections.forEach(function (section) {
        section.items.forEach(function (item) {
          if (item.image) into.add(item.image);
        });
      });
    });
    return into;
  }

  // 履歴だけが持つ画像の合計（バイト）です。今のボードも参照している画像は数えず、
  // 同じ画像を何回分の履歴が指していても1回だけ数えます。
  function historyImageBytes(history, board) {
    var current = collectImages(board, new Set());
    var held = new Set();
    history.undo.concat(history.redo).forEach(function (entry) { collectImages(entry.board, held); });
    var total = 0;
    held.forEach(function (image) {
      if (!current.has(image)) total += imageBytes(image);
    });
    return total;
  }

  // 履歴だけが持つ画像の合計が上限を超えたら、元に戻す側の古い方から、それでも超えるなら
  // やり直す側の遠い先から捨てます。捨てた件数を返します。
  function limitHistoryImages(history, board, limit) {
    var max = limit === undefined ? LIMITS.historyImageBytes : limit;
    var dropped = 0;
    while ((history.undo.length || history.redo.length) && historyImageBytes(history, board) > max) {
      if (history.undo.length) history.undo.shift();
      else history.redo.shift();
      dropped += 1;
    }
    return dropped;
  }

  function clearHistory(history) {
    history.undo.length = 0;
    history.redo.length = 0;
  }

  function toSaveData(board) {
    return {
      format: FORMAT,
      version: FORMAT_VERSION,
      title: board.title,
      pages: board.pages.map(function (page) {
        return {
          columns: page.columns,
          sections: page.sections.map(function (section) {
            if (isTable(section)) {
              return { type: "table", table: section.table, heading: exportText(section.heading), color: section.color };
            }
            if (isDiagram(section)) {
              return {
                type: "diagram", diagram: section.diagram, heading: exportText(section.heading), color: section.color,
                texts: makeTexts(section.diagram, section.texts),
              };
            }
            return {
              type: "cards",
              heading: exportText(section.heading),
              color: section.color,
              items: section.items.map(function (item) {
                var saved = { ja: item.ja, kana: item.kana, en: item.en, size: item.size };
                if (item.image) saved.image = copyImage(item.image);
                else if (item.symbol) saved.symbol = item.symbol;
                return saved;
              }),
            };
          }),
        };
      }),
    };
  }

  function serialize(board) {
    return JSON.stringify(toSaveData(board), null, 1);
  }

  function checkKeys(value, allowed, label) {
    Object.keys(value).forEach(function (key) {
      if (allowed.indexOf(key) < 0) fail(label + "に想定外の項目（" + key + "）があります。");
    });
  }

  function checkSavedText(value, label, extraKeys) {
    if (!isPlainObject(value)) fail(label + "の文言がありません。");
    checkKeys(value, ["ja", "kana", "en"].concat(extraKeys || []), label);
    ["ja", "kana", "en"].forEach(function (field) {
      var text = value[field];
      if (typeof text !== "string") fail(label + "の文言の形式が正しくありません。");
      if (textLength(text) > LIMITS[field]) fail(label + "の文言が長すぎます。");
    });
  }

  function checkSavedTexts(texts, slots, label) {
    if (!isPlainObject(texts)) fail(label + "の文字がありません。");
    checkKeys(texts, slots, label + "の文字");
    slots.forEach(function (key) {
      var slot = texts[key];
      if (!isPlainObject(slot)) fail(label + "の文字（" + key + "）がありません。");
      checkKeys(slot, DIAGRAM_FIELDS, label + "の文字（" + key + "）");
      DIAGRAM_FIELDS.forEach(function (field) {
        if (typeof slot[field] !== "string") fail(label + "の文字（" + key + "）の形式が正しくありません。");
        if (textLength(slot[field]) > LIMITS[field]) fail(label + "の文字（" + key + "）が長すぎます。");
      });
    });
  }

  function checkSavedImage(image, safeImage, label) {
    if (!isPlainObject(image)) fail(label + "の画像の形式が正しくありません。");
    checkKeys(image, ["mime", "width", "height", "data"], label + "の画像");
    if (MIMES.indexOf(image.mime) < 0) fail(label + "の画像はPNG・JPEG・WebPではありません。");
    var bytes = decodeBase64(image.data);
    if (bytes.length > LIMITS.imageBytes) fail(label + "の画像が大きすぎます。");

    var header;
    try {
      header = safeImage.dimensions(bytes);
    } catch (error) {
      fail(label + "の画像を確認できませんでした。" + error.message);
    }
    if (header.mime !== image.mime || header.width !== image.width || header.height !== image.height) {
      fail(label + "の画像の情報と中身が一致しません。");
    }
    checkImageHeader(header);
    return bytes.length;
  }

  /**
   * 保存ファイルの文字列を検査し、編集できるボードを返します。
   * 不正な場合は、利用者向けの理由を持つErrorを投げます。
   */
  function parse(text, safeImage) {
    if (!safeImage || typeof safeImage.dimensions !== "function") fail("画像の検査処理を読み込めませんでした。");
    if (typeof text !== "string" || text.length === 0) fail("ファイルが空です。");
    var data;
    try {
      data = JSON.parse(text);
    } catch (error) {
      fail("このアプリで保存したファイルではないか、ファイルが壊れています。");
    }
    if (!isPlainObject(data) || data.format !== FORMAT) {
      fail("このアプリで保存したファイルではありません。");
    }
    // 新しい版（今の版より大きい整数）のときだけ、アプリの更新を案内します。それ以外の値は、壊れたファイルとして扱います。
    var version = data.version;
    if (typeof version !== "number" || !Number.isInteger(version) || version < 1) {
      fail("このアプリで保存したファイルではないか、ファイルが壊れています（版の情報が正しくありません）。");
    }
    if (version > FORMAT_VERSION) {
      fail("対応していない版のファイルです（版" + version + "）。アプリを更新してください。");
    }
    checkKeys(data, ["format", "version", "title", "pages"], "ファイル");
    if (typeof data.title !== "string" || textLength(data.title) > LIMITS.title) fail("ボード名の形式が正しくありません。");
    if (!Array.isArray(data.pages) || data.pages.length < 1 || data.pages.length > LIMITS.pages) {
      fail("ページ数が正しくありません（1〜" + LIMITS.pages + "ページ）。");
    }
    var items = 0;
    var images = 0;
    var imageTotal = 0;
    data.pages.forEach(function (page, p) {
      var pageLabel = (p + 1) + "ページ目";
      if (!isPlainObject(page)) fail(pageLabel + "の形式が正しくありません。");
      checkKeys(page, ["columns", "sections"], pageLabel);
      if (COLUMNS.indexOf(page.columns) < 0) fail(pageLabel + "の列数が正しくありません。");
      if (!Array.isArray(page.sections) || page.sections.length > LIMITS.sectionsPerPage) {
        fail(pageLabel + "の区分の数が正しくありません。");
      }
      page.sections.forEach(function (section, s) {
        var sectionLabel = pageLabel + "の" + (s + 1) + "番目の区分";
        if (!isPlainObject(section)) fail(sectionLabel + "の形式が正しくありません。");
        if (version === 1) {
          checkKeys(section, ["heading", "color", "items"], sectionLabel);
        } else if (section.type === "table") {
          checkKeys(section, ["type", "table", "heading", "color"], sectionLabel);
          if (TABLES.indexOf(section.table) < 0) fail(sectionLabel + "の表の種類が正しくありません。");
        } else if (section.type === "diagram") {
          checkKeys(section, ["type", "diagram", "heading", "color", "texts"], sectionLabel);
          if (!isDiagramSource(section)) fail(sectionLabel + "の図解の種類が正しくありません。");
          checkSavedTexts(section.texts, DIAGRAMS[section.diagram], sectionLabel + "の図解");
        } else if (section.type === "cards") {
          checkKeys(section, ["type", "heading", "color", "items"], sectionLabel);
        } else {
          fail(sectionLabel + "の種類が正しくありません。");
        }
        checkSavedText(section.heading, sectionLabel + "の見出し");
        if (COLORS.indexOf(section.color) < 0) fail(sectionLabel + "の色が正しくありません。");
        if (version === 2 && (section.type === "table" || section.type === "diagram")) return;
        if (!Array.isArray(section.items) || section.items.length > LIMITS.itemsPerSection) {
          fail(sectionLabel + "の項目の数が正しくありません。");
        }
        section.items.forEach(function (item, i) {
          var itemLabel = sectionLabel + "の" + (i + 1) + "番目の項目";
          if (!isPlainObject(item)) fail(itemLabel + "の形式が正しくありません。");
          checkSavedText(item, itemLabel, version === 1 ? ["size", "image"] : ["size", "image", "symbol"]);
          if (SIZES.indexOf(item.size) < 0) fail(itemLabel + "の大きさが正しくありません。");
          if (item.symbol !== undefined) {
            if (SYMBOLS.indexOf(item.symbol) < 0) fail(itemLabel + "の絵記号が正しくありません。");
            if (item.image !== undefined) fail(itemLabel + "に画像と絵記号の両方があります。");
          }
          if (item.image !== undefined) {
            imageTotal += checkSavedImage(item.image, safeImage, itemLabel);
            if (imageTotal > LIMITS.totalImageBytes) fail("画像の合計が大きすぎます（全体で100MBまで）。");
            images += 1;
          }
          items += 1;
        });
      });
    });
    if (items > LIMITS.totalItems) fail("項目が多すぎます（" + LIMITS.totalItems + "個まで）。");
    if (images > LIMITS.images) fail("画像が多すぎます（" + LIMITS.images + "枚まで）。");
    return createBoard(data);
  }

  return Object.freeze({
    FORMAT: FORMAT,
    FORMAT_VERSION: FORMAT_VERSION,
    READABLE_VERSIONS: READABLE_VERSIONS,
    SECTION_TYPES: SECTION_TYPES,
    TABLES: TABLES,
    TABLE_LABELS: TABLE_LABELS,
    DIAGRAMS: DIAGRAMS,
    DIAGRAM_LABELS: DIAGRAM_LABELS,
    DIAGRAM_FIELDS: DIAGRAM_FIELDS,
    SYMBOLS: SYMBOLS,
    isTable: isTable,
    isDiagram: isDiagram,
    isFixed: isFixed,
    fixedLabel: fixedLabel,
    LIMITS: LIMITS,
    COLORS: COLORS,
    COLOR_LABELS: COLOR_LABELS,
    SIZES: SIZES,
    SIZE_LABELS: SIZE_LABELS,
    COLUMNS: COLUMNS,
    createBoard: createBoard,
    locate: locate,
    countItems: countItems,
    countImages: countImages,
    addPage: addPage,
    removePage: removePage,
    movePage: movePage,
    setColumns: setColumns,
    addSection: addSection,
    addSectionOnNewPage: addSectionOnNewPage,
    removeSection: removeSection,
    moveSection: moveSection,
    moveSectionToPage: moveSectionToPage,
    setSectionColor: setSectionColor,
    setHeadingText: setHeadingText,
    addItem: addItem,
    removeItem: removeItem,
    moveItem: moveItem,
    setItemText: setItemText,
    setItemSize: setItemSize,
    setDiagramText: setDiagramText,
    resetDiagram: resetDiagram,
    setBoardTitle: setBoardTitle,
    checkImageFile: checkImageFile,
    checkImageHeader: checkImageHeader,
    setItemImage: setItemImage,
    clearItemImage: clearItemImage,
    imageDataUrl: imageDataUrl,
    chunkSegments: chunkSegments,
    cloneBoard: cloneBoard,
    sameBoard: sameBoard,
    snapshotBoard: snapshotBoard,
    createHistory: createHistory,
    pushHistory: pushHistory,
    undoHistory: undoHistory,
    redoHistory: redoHistory,
    clearHistory: clearHistory,
    historyImageBytes: historyImageBytes,
    limitHistoryImages: limitHistoryImages,
    toSaveData: toSaveData,
    serialize: serialize,
    parse: parse,
  });
});
