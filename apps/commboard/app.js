(function (window, document) {
  "use strict";

  // 静的ページで一度だけ実行します。ボードのデータと操作は board-core.js、
  // 文言は board-templates.js が持ち、この画面は表示と操作の受付けだけを担います。

  var core = window.AppBoxCommBoard;
  var catalog = window.AppBoxCommBoardTemplates;
  var safeImage = window.AppBoxSafeImage;
  var utilities = window.AppBox && window.AppBox.utilities;
  var DIRTY_KEY = "commboard";

  var statusElement = document.getElementById("status");
  var startPanel = document.getElementById("start-panel");
  var templateForm = document.getElementById("template-form");
  var templateList = document.getElementById("template-list");
  var openStartButton = document.getElementById("open-start-button");
  var editor = document.getElementById("editor");
  var titleInput = document.getElementById("board-title");
  var printButton = document.getElementById("print-button");
  var printNotice = document.getElementById("print-notice");
  var saveButton = document.getElementById("save-button");
  var openButton = document.getElementById("open-button");
  var restartButton = document.getElementById("restart-button");
  var undoButton = document.getElementById("undo-button");
  var redoButton = document.getElementById("redo-button");
  var panel = document.getElementById("settings-panel");
  var preview = document.getElementById("preview");
  var zoomSelect = document.getElementById("zoom-select");
  var boardFileInput = document.getElementById("board-file-input");
  var imageFileInput = document.getElementById("image-file-input");

  if (!core || !catalog || !safeImage || !utilities || !statusElement || !startPanel ||
      !templateForm || !templateList || !openStartButton || !editor || !titleInput ||
      !printButton || !printNotice || !saveButton || !openButton || !restartButton ||
      !undoButton || !redoButton || !panel ||
      !preview || !zoomSelect || !boardFileInput || !imageFileInput) {
    return;
  }

  var board = null;
  var imageTargetId = null;
  var previewImages = new WeakMap();
  var previewTimer = 0;
  // 元に戻す・やり直しの履歴と、F4で繰り返す直前の操作です。
  var editHistory = core.createHistory();
  var textSession = null;
  var lastRepeat = null;

  // ---- 共通の小道具 ----

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function hidden(text) {
    return el("span", "appbox-sr-only", text);
  }

  // 古い履歴を捨てたときの知らせです。同じ操作の中で表示する結果に添え、なければ単独で表示します。
  var HISTORY_NOTICE = "画像が多いため、古い操作の一部は元に戻せなくなりました。";
  var historyNoticePending = false;

  // はみ出しの変化の知らせです。見本をどの経路で作り直しても、同じ操作の結果の表示に添えて伝えます（#452・G9）。
  var overflowNotice = null;

  function setStatus(kind, message) {
    if (overflowNotice) {
      var notice = overflowNotice;
      overflowNotice = null;
      message = message ? message + " " + notice.message : notice.message;
      if (notice.kind === "warning" && kind !== "error") kind = "warning";
      else if (!kind) kind = notice.kind;
    }
    if (historyNoticePending) {
      historyNoticePending = false;
      message = message ? message + " " + HISTORY_NOTICE : HISTORY_NOTICE;
      if (kind !== "error") kind = "warning";
    }
    statusElement.className = "appbox-status appbox-print-hidden" + (kind ? " appbox-status--" + kind : "");
    statusElement.textContent = message;
    statusElement.hidden = !message;
    // 編集欄の下の方で操作した場合も、結果の表示が見えるようにします。
    if (message && kind === "error" && typeof statusElement.scrollIntoView === "function") {
      statusElement.scrollIntoView({ block: "nearest" });
    }
  }

  // ファイル・画像の読込み中は、ほかの操作を受け付けません（連打による二重処理を防ぎます）。
  var working = false;
  function beginWork(target) {
    if (working) return null;
    var release = utilities.beginBusy(target);
    if (!release) return null;
    working = true;
    startPanel.inert = true;
    editor.inert = true;
    return function () {
      working = false;
      startPanel.inert = false;
      editor.inert = false;
      release();
    };
  }

  function changed() {
    utilities.markDirty(DIRTY_KEY);
  }

  function confirmDiscard(message) {
    return !utilities.isDirty() || window.confirm(message);
  }

  function run(action) {
    try {
      return action();
    } catch (error) {
      setStatus("error", error && error.message ? error.message : "操作できませんでした。");
      return null;
    }
  }

  function focusKey(key) {
    if (!key) return;
    var target = panel.querySelector('[data-focus-key="' + key + '"]');
    if (target && target.disabled) {
      // 端まで移動して「上へ」「下へ」が押せなくなったときは、反対向きのボタンへ移します。
      var opposite = key.replace(/-(up|down):/, function (_, way) { return way === "up" ? "-down:" : "-up:"; });
      var other = panel.querySelector('[data-focus-key="' + opposite + '"]');
      if (other && !other.disabled) target = other;
    }
    if (target && !target.disabled) target.focus();
    else focusPanel();
  }

  // パネルの最初の入力欄（なければ最初の操作）へ移ります。
  function focusPanel() {
    var first = panel.querySelector(".cb-o-fields input, .cb-o-fields select") ||
      panel.querySelector("button:not([disabled])");
    if (first) first.focus();
  }

  // ---- テンプレートの選択 ----

  function renderTemplates() {
    catalog.templates.forEach(function (template, index) {
      var label = el("label", "cb-template appbox-radio");
      var radio = el("input");
      radio.type = "radio";
      radio.name = "template";
      radio.value = template.id;
      radio.checked = index === 0;
      var body = el("span", "cb-template__body");
      body.appendChild(el("span", "cb-template__name", template.name));
      body.appendChild(el("span", "cb-template__desc", template.description));
      label.appendChild(radio);
      label.appendChild(body);
      templateList.appendChild(label);
    });
  }

  function showEditor(nextBoard, message) {
    board = nextBoard;
    resetHistory();
    selectFirstPage();
    titleInput.value = board.title;
    startPanel.hidden = true;
    editor.hidden = false;
    renderAll();
    setStatus("success", message);
    titleInput.focus();
  }

  templateForm.addEventListener("submit", function (event) {
    event.preventDefault();
    if (working) return;
    var selected = templateForm.querySelector('input[name="template"]:checked');
    var template = catalog.templates.find(function (item) { return selected && item.id === selected.value; });
    if (!template) {
      setStatus("error", "テンプレートを選んでください。");
      return;
    }
    var created = run(function () { return core.createBoard(template); });
    if (!created) return;
    utilities.markClean(DIRTY_KEY);
    showEditor(created, "「" + template.name + "」のテンプレートで作成しました。文言・ふりがな・英語を確認して直してください。");
  });

  restartButton.addEventListener("click", function () {
    if (working) return;
    if (!confirmDiscard("保存していない編集内容を破棄して、作り方の選択に戻りますか？")) return;
    window.clearTimeout(previewTimer);
    previewTimer = 0;
    utilities.markClean(DIRTY_KEY);
    board = null;
    selection = null;
    resetHistory();
    panel.textContent = "";
    preview.textContent = "";
    editor.hidden = true;
    startPanel.hidden = false;
    setStatus("", "");
    var first = templateList.querySelector("input");
    if (first) first.focus();
  });

  // ---- 保存・読込み ----

  function safeFilename(title) {
    var base = String(title || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "").trim();
    return (base || "コミュニケーション支援ボード") + ".json";
  }

  saveButton.addEventListener("click", function () {
    if (!board || working) return;
    commitText();
    var saved = run(function () {
      utilities.downloadText(core.serialize(board), safeFilename(board.title), "application/json;charset=utf-8");
      return true;
    });
    if (!saved) return;
    utilities.markClean(DIRTY_KEY);
    setStatus("success", "保存しました。ダウンロードしたファイルを、決められた場所に保管してください。");
  });

  function chooseBoardFile() {
    if (working) return;
    boardFileInput.value = "";
    boardFileInput.click();
  }

  openStartButton.addEventListener("click", chooseBoardFile);
  openButton.addEventListener("click", chooseBoardFile);

  boardFileInput.addEventListener("change", async function () {
    var file = boardFileInput.files && boardFileInput.files[0];
    boardFileInput.value = "";
    if (!file || working) return;
    // ファイル選択画面を開く操作を妨げないよう、破棄の確認はファイルを選んだ後に行います。
    if (!confirmDiscard("保存していない編集内容を破棄して、別のファイルを開きますか？")) return;
    if (file.size > core.LIMITS.fileBytes) {
      setStatus("error", "ファイルが大きすぎます（150MBまで）。");
      return;
    }
    var opener = editor.hidden ? openStartButton : openButton;
    var endBusy = beginWork(opener);
    if (!endBusy) return;
    setStatus("", "ファイルを確認しています。");
    var loaded = null;
    try {
      var candidate = core.parse(await file.text(), safeImage);
      for (var page of candidate.pages) {
        for (var section of page.sections) {
          for (var item of section.items) {
            if (item.image) previewImages.set(item.image, await decodePreviewImage(item.image));
          }
        }
      }
      loaded = candidate;
    } catch (error) {
      setStatus("error", "ファイルを開けませんでした。" + (error && error.message ? error.message : ""));
    } finally {
      endBusy();
    }
    if (!loaded) {
      opener.focus();
      return;
    }
    utilities.markClean(DIRTY_KEY);
    showEditor(loaded, "「" + file.name + "」を開きました。");
  });

  // ---- 画像の取り込み ----

  function readAsDataUrl(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || "")); };
      reader.onerror = function () { reject(new Error("画像を読み込めませんでした。")); };
      reader.readAsDataURL(file);
    });
  }

  // 実際に表示できる画像だけを受け付け、デコードした要素を見本と印刷で再利用します。
  async function decodePreviewImage(data) {
    var image = el("img", "cb-card__image");
    image.alt = "";
    image.src = core.imageDataUrl(data);
    try {
      await image.decode();
    } catch (error) {
      throw new Error("画像が壊れているか、表示できない形式です。");
    }
    safeImage.assertDimensions(data, image.naturalWidth, image.naturalHeight);
    return image;
  }

  imageFileInput.addEventListener("change", async function () {
    var file = imageFileInput.files && imageFileInput.files[0];
    var targetId = imageTargetId;
    imageFileInput.value = "";
    imageTargetId = null;
    if (!file || !board || !targetId) return;
    var endBusy = beginWork(panel);
    if (!endBusy) return;
    setStatus("", "画像を確認しています。");
    var imported = false;
    try {
      core.checkImageFile(file);
      var header = await safeImage.readDimensions(file);
      core.checkImageHeader(header);
      var dataUrl = await readAsDataUrl(file);
      var comma = dataUrl.indexOf(",");
      if (comma < 0) throw new Error("画像を読み込めませんでした。");
      var data = {
        mime: header.mime, width: header.width, height: header.height, data: dataUrl.slice(comma + 1),
      };
      var image = await decodePreviewImage(data);
      commitText();
      var before = remember();
      core.setItemImage(board, targetId, data);
      record(before, null);
      previewImages.set(core.locate(board, targetId).item.image, image);
      imported = true;
    } catch (error) {
      setStatus("error", "画像を取り込めませんでした。" + (error && error.message ? error.message : ""));
    } finally {
      endBusy();
    }
    if (!imported) {
      focusKey("image:" + targetId);
      return;
    }
    renderAll("image:" + targetId);
    setStatus("warning", "画像を取り込みました。権利（著作権・肖像権等）を確認済みの画像か、" +
      "来庁者等の個人情報や実物のカードの券面（公的機関が公開している見本を除く）が写っていないかを、もう一度確認してください。");
  });

  // ---- 設定パネル（選んだページ・区分・項目だけを編集します） ----

  // 選択中の箇所。kindは "page"・"section"・"item" のいずれかです。
  var selection = null;

  function selectFirstPage() {
    selection = { kind: "page", id: board.pages[0].id };
  }

  function currentLocation() {
    var found = selection ? core.locate(board, selection.id) : null;
    if (!found || found.kind !== selection.kind) {
      selectFirstPage();
      found = core.locate(board, selection.id);
    }
    return found;
  }

  function selectControl(id, labelText, context, options, value) {
    var wrap = el("div", "cb-o-field cb-o-field--select");
    var label = el("label", "cb-o-label");
    label.htmlFor = id;
    label.appendChild(hidden(context));
    label.appendChild(document.createTextNode(labelText));
    var select = el("select", "appbox-select");
    select.id = id;
    options.forEach(function (option) {
      var node = el("option", "", option.label);
      node.value = String(option.value);
      if (String(option.value) === String(value)) node.selected = true;
      select.appendChild(node);
    });
    wrap.appendChild(label);
    wrap.appendChild(select);
    return { wrap: wrap, select: select };
  }

  function textControl(id, labelText, context, value, max) {
    var wrap = el("div", "cb-o-field");
    var label = el("label", "cb-o-label");
    label.htmlFor = id;
    label.appendChild(hidden(context));
    label.appendChild(document.createTextNode(labelText));
    var input = el("input", "appbox-input");
    input.id = id;
    input.type = "text";
    input.maxLength = max;
    input.autocomplete = "off";
    input.value = value;
    wrap.appendChild(label);
    wrap.appendChild(input);
    return { wrap: wrap, input: input };
  }

  function actionButton(text, context, action, id, extraClass) {
    var button = el("button", "appbox-button appbox-button--secondary cb-o-button" + (extraClass ? " " + extraClass : ""));
    button.type = "button";
    button.dataset.action = action;
    if (id) button.dataset.id = id;
    button.dataset.focusKey = action + ":" + (id || "");
    if (context) button.appendChild(hidden(context));
    button.appendChild(document.createTextNode(text));
    return button;
  }

  function moveButtons(container, context, action, id, index, length) {
    var up = actionButton("上へ", context, action + "-up", id);
    up.disabled = index === 0;
    var down = actionButton("下へ", context, action + "-down", id);
    down.disabled = index === length - 1;
    container.appendChild(up);
    container.appendChild(down);
  }

  function textFields(container, idBase, context, text, target, kind) {
    [["ja", "日本語"], ["kana", "ふりがな"], ["en", "英語"]].forEach(function (pair) {
      var control = textControl(idBase + "-" + pair[0], pair[1], context, text[pair[0]], core.LIMITS[pair[0]]);
      control.input.dataset.field = pair[0];
      control.input.dataset.kind = kind;
      control.input.dataset.id = target;
      container.appendChild(control.wrap);
    });
  }

  function selectButton(kind, id, label, current, focusPrefix) {
    var button = el("button", "cb-o-choice", label);
    button.type = "button";
    button.dataset.select = kind;
    button.dataset.id = id;
    button.dataset.focusKey = (focusPrefix || "select:") + id;
    if (current) button.setAttribute("aria-current", "true");
    return button;
  }

  function group(className, labelText) {
    var box = el("div", "cb-o-group" + (className ? " " + className : ""));
    if (labelText) box.appendChild(el("p", "cb-o-group__label", labelText));
    return box;
  }

  function renderPageNav(found) {
    var nav = el("nav", "cb-o-pages");
    nav.setAttribute("aria-label", "ページの選択");
    nav.appendChild(el("span", "cb-o-pages__label", "ページ"));
    board.pages.forEach(function (page, index) {
      var button = selectButton("page", page.id, String(index + 1), page === found.page);
      button.setAttribute("aria-label", (index + 1) + "ページを選ぶ");
      nav.appendChild(button);
    });
    nav.appendChild(actionButton("ページを追加", "", "page-add", null));
    panel.appendChild(nav);
  }

  function renderBreadcrumb(found) {
    var crumb = el("p", "cb-o-crumb");
    crumb.appendChild(selectButton("page", found.page.id, (found.pageIndex + 1) + "ページ", found.kind === "page", "breadcrumb:"));
    if (found.kind !== "page") {
      crumb.appendChild(el("span", "cb-o-crumb__sep", "›"));
      crumb.appendChild(selectButton("section", found.section.id,
        "区分" + (found.sectionIndex + 1) + "：" + (found.section.heading.ja || "（見出しなし）"), found.kind === "section", "breadcrumb:"));
    }
    if (found.kind === "item") {
      crumb.appendChild(el("span", "cb-o-crumb__sep", "›"));
      crumb.appendChild(el("span", "cb-o-crumb__here", "項目" + (found.itemIndex + 1)));
    }
    panel.appendChild(crumb);
  }

  function renderPageSettings(found) {
    var page = found.page;
    var context = (found.pageIndex + 1) + "ページの";
    panel.appendChild(el("h3", "cb-o-title", (found.pageIndex + 1) + "ページの設定"));
    var fields = el("div", "cb-o-fields");
    var columns = selectControl(page.id + "-columns", "列数", context, core.COLUMNS.map(function (value) {
      return { value: value, label: value + "列" };
    }), page.columns);
    columns.select.dataset.change = "columns";
    columns.select.dataset.id = page.id;
    fields.appendChild(columns.wrap);
    panel.appendChild(fields);

    var actions = el("div", "cb-o-actions");
    moveButtons(actions, context, "page", page.id, found.pageIndex, board.pages.length);
    var remove = actionButton("ページを削除", context, "page-remove", page.id, "cb-o-button--danger");
    remove.disabled = board.pages.length <= 1;
    actions.appendChild(remove);
    panel.appendChild(actions);

    var list = group("", "このページの区分（押すと編集します）");
    page.sections.forEach(function (section, index) {
      list.appendChild(selectButton("section", section.id, "区分" + (index + 1) + "：" + (section.heading.ja || "（見出しなし）"), false));
    });
    if (!page.sections.length) list.appendChild(el("p", "appbox-empty-state", "区分がありません。"));
    panel.appendChild(list);

    var adds = group("cb-o-adds", "区分の追加");
    adds.appendChild(actionButton("区分を追加", context, "section-add", page.id));
    var common = selectControl(page.id + "-common", "共通項目", context, catalog.commonSets.map(function (set) {
      return { value: set.id, label: set.name };
    }), catalog.commonSets[0].id);
    adds.appendChild(common.wrap);
    adds.appendChild(actionButton("共通項目を追加", context, "common-add", page.id));
    panel.appendChild(adds);
  }

  function candidateSelect(section, context) {
    var wrap = el("div", "cb-o-field cb-o-field--select");
    var label = el("label", "cb-o-label");
    label.htmlFor = section.id + "-candidate";
    label.appendChild(hidden(context));
    label.appendChild(document.createTextNode("項目の候補"));
    var select = el("select", "appbox-select");
    select.id = section.id + "-candidate";
    catalog.candidates.forEach(function (candidates, groupIndex) {
      var optgroup = el("optgroup");
      optgroup.label = candidates.name;
      candidates.items.forEach(function (item, itemIndex) {
        var option = el("option", "", item.ja);
        option.value = groupIndex + ":" + itemIndex;
        optgroup.appendChild(option);
      });
      select.appendChild(optgroup);
    });
    wrap.appendChild(label);
    wrap.appendChild(select);
    return wrap;
  }

  function renderSectionSettings(found) {
    var section = found.section;
    var table = core.isTable(section);
    var diagram = core.isDiagram(section);
    var context = (found.pageIndex + 1) + "ページ・区分" + (found.sectionIndex + 1) + "の";
    var title = el("h3", "cb-o-title", table || diagram ? fixedName(section) + "の設定" : "区分の設定");
    panel.appendChild(title);
    if (table) {
      panel.appendChild(el("p", "appbox-help-text cb-o-note cb-o-table-note",
        "この表の字は直せません。見出しと色は直せます。"));
    }
    if (diagram) {
      panel.appendChild(el("p", "appbox-help-text cb-o-note cb-o-table-note",
        "この図解の絵は直せません。文字は直せます。"));
    }
    var fields = el("div", "cb-o-fields");
    textFields(fields, section.id, context + "見出しの", section.heading, section.id, "heading");
    var color = selectControl(section.id + "-color", "色", context, core.COLORS.map(function (value) {
      return { value: value, label: core.COLOR_LABELS[value] };
    }), section.color);
    color.select.dataset.change = "color";
    color.select.dataset.id = section.id;
    fields.appendChild(color.wrap);
    var pages = selectControl(section.id + "-page", "置くページ", context, board.pages.map(function (item, number) {
      return { value: item.id, label: (number + 1) + "ページ" };
    }), found.page.id);
    pages.select.dataset.change = "section-page";
    pages.select.dataset.id = section.id;
    pages.select.dataset.focusKey = "section-page:" + section.id;
    fields.appendChild(pages.wrap);
    panel.appendChild(fields);

    var actions = el("div", "cb-o-actions");
    moveButtons(actions, context, "section", section.id, found.sectionIndex, found.page.sections.length);
    actions.appendChild(actionButton("区分を削除", context, "section-remove", section.id, "cb-o-button--danger"));
    panel.appendChild(actions);
    // 表と図解の区分には項目がないため、項目の一覧と追加の欄は出しません。
    if (table) return;
    if (diagram) {
      renderDiagramFields(section, context);
      return;
    }

    var list = group("", "この区分の項目（押すと編集します）");
    section.items.forEach(function (item, index) {
      list.appendChild(selectButton("item", item.id, "項目" + (index + 1) + "：" + (item.ja || "（文言なし）"), false));
    });
    if (!section.items.length) list.appendChild(el("p", "appbox-empty-state", "項目がありません。"));
    panel.appendChild(list);

    var adds = group("cb-o-adds", "項目の追加");
    adds.appendChild(actionButton("項目を追加", context, "item-add", section.id));
    adds.appendChild(candidateSelect(section, context));
    adds.appendChild(actionButton("候補から追加", context, "item-add-candidate", section.id));
    panel.appendChild(adds);
  }

  // ---- 図解の文字（#452） ----

  var DIAGRAM_FIELD_LABELS = Object.freeze([["ja", "用語"], ["kana", "ふりがな"], ["desc", "やさしい説明"], ["en", "英語"]]);

  function diagramDefinition(section) {
    return catalog.diagrams[section.diagram] || { name: "図解", texts: {}, pictures: {} };
  }

  // 枠の名前は、初期値の用語にします（文字を直しても、どの枠かが変わらないように）。
  function slotName(section, slot) {
    var initial = diagramDefinition(section).texts[slot];
    return initial && initial.ja ? initial.ja : slot;
  }

  // 用語を初期値から直したのに、ふりがなか英語が初期値のままのときに、確かめるよう促します（G33）。
  // ふりがなは、直した用語に漢字があるときだけ確かめます（漢字のない用語では、ふりがなは要りません）。
  var KANJI = /[\u3005\u3006\u4e00-\u9fff]/;

  function needsSlotCheck(section, slot) {
    var initial = diagramDefinition(section).texts[slot];
    var text = section.texts[slot];
    if (!initial || !text || text.ja === initial.ja) return false;
    var kanaStale = KANJI.test(text.ja) && text.kana === initial.kana;
    return kanaStale || text.en === initial.en;
  }

  var SLOT_CHECK_MESSAGE = "用語を直しました。ふりがなと英語も確かめてください。";

  function updateSlotNotice(section, slot) {
    var notice = panel.querySelector('[data-slot-notice="' + section.id + ":" + slot + '"]');
    if (!notice) return;
    var needed = needsSlotCheck(section, slot);
    notice.textContent = needed ? SLOT_CHECK_MESSAGE : "";
    notice.hidden = !needed;
  }

  function renderDiagramFields(section, context) {
    var definition = diagramDefinition(section);
    core.DIAGRAMS[section.diagram].forEach(function (slot) {
      var name = slotName(section, slot);
      var box = group("cb-o-slot", "「" + name + "」の文字");
      var picture = definition.pictures ? definition.pictures[slot] : "";
      // 絵の内容を文字でも示します（読み上げを使う職員が、絵と食い違う文字にしないため。G26）。
      if (picture) box.appendChild(el("p", "appbox-help-text cb-o-note", "絵：" + picture));
      var fields = el("div", "cb-o-fields");
      DIAGRAM_FIELD_LABELS.forEach(function (pair) {
        var control = textControl(section.id + "-" + slot + "-" + pair[0], "「" + name + "」の" + pair[1], context,
          section.texts[slot][pair[0]], core.LIMITS[pair[0]]);
        control.input.dataset.field = pair[0];
        control.input.dataset.kind = "diagram";
        control.input.dataset.slot = slot;
        control.input.dataset.id = section.id;
        fields.appendChild(control.wrap);
      });
      box.appendChild(fields);
      // 読み上げの指定は常に存在する外側に置き、表示の切替と同時に書き換えて通知されるようにします。
      var noticeRegion = el("div", "cb-o-slot-notice-region");
      noticeRegion.setAttribute("aria-live", "polite");
      var needed = needsSlotCheck(section, slot);
      var notice = el("p", "appbox-help-text cb-o-note cb-o-slot-notice", needed ? SLOT_CHECK_MESSAGE : "");
      notice.dataset.slotNotice = section.id + ":" + slot;
      notice.hidden = !needed;
      noticeRegion.appendChild(notice);
      box.appendChild(noticeRegion);
      panel.appendChild(box);
    });
    var reset = group("cb-o-adds", "初期値に戻す");
    reset.appendChild(el("p", "appbox-help-text cb-o-note",
      "保存した文字は、制度が変わっても自動では直りません。初期値に戻すと、見出しと文字が、この版のアプリの文字になります。"));
    reset.appendChild(actionButton("この図解の見出しと文字を初期値に戻す", context, "diagram-reset", section.id));
    panel.appendChild(reset);
  }

  function renderItemSettings(found) {
    var item = found.item;
    var context = (found.pageIndex + 1) + "ページ・区分" + (found.sectionIndex + 1) + "・項目" + (found.itemIndex + 1) + "の";
    panel.appendChild(el("h3", "cb-o-title", "項目の設定"));
    var fields = el("div", "cb-o-fields");
    textFields(fields, item.id, context, item, item.id, "item");
    var size = selectControl(item.id + "-size", "大きさ", context, core.SIZES.map(function (value) {
      return { value: value, label: core.SIZE_LABELS[value] };
    }), item.size);
    size.select.dataset.change = "size";
    size.select.dataset.id = item.id;
    fields.appendChild(size.wrap);
    panel.appendChild(fields);

    var image = group("cb-o-image", "絵（画像）");
    var state = item.image ? "画像あり（" + item.image.width + "×" + item.image.height + "）" :
      item.symbol ? "絵記号あり（" + (SYMBOL_LABELS[item.symbol] || "同梱の絵") + "。画像を取り込むと外れます）" : "画像なし";
    image.appendChild(el("p", "cb-o-image__state", state));
    image.appendChild(actionButton(item.image ? "画像を差し替える" : "画像を取り込む", context, "image", item.id));
    if (item.image) image.appendChild(actionButton("画像を外す", context, "image-clear", item.id));
    image.appendChild(el("p", "appbox-help-text cb-o-note",
      "PNG・JPEG・WebPを取り込めます（SVGは不可）。権利を確認済みで、個人情報や実物のカードの券面が写っていない画像を使ってください（公的機関が「見本」と明示して公開している画像は、出所の利用条件に従って使えます）。"));
    panel.appendChild(image);

    var actions = el("div", "cb-o-actions");
    moveButtons(actions, context, "item", item.id, found.itemIndex, found.section.items.length);
    actions.appendChild(actionButton("項目を削除", context, "item-remove", item.id, "cb-o-button--danger"));
    panel.appendChild(actions);
  }

  function renderPanel() {
    panel.textContent = "";
    var found = currentLocation();
    renderPageNav(found);
    renderBreadcrumb(found);
    panel.appendChild(el("p", "appbox-help-text cb-o-hint", "見本の区分の見出しやカードを押すと、その設定をここで編集できます。"));
    if (found.kind === "item") renderItemSettings(found);
    else if (found.kind === "section") renderSectionSettings(found);
    else renderPageSettings(found);
  }

  // ---- 見本（印刷と同じ寸法） ----

  // 日本語を、折り返してよい塊（おおむね文節）に分けます（core.chunkSegments）。
  // 見本では塊ごとに折り返し、塊の途中で折り返さない大きさを優先して選びます（fitPage）。
  var segmenter = typeof Intl === "object" && typeof Intl.Segmenter === "function"
    ? new Intl.Segmenter("ja", { granularity: "word" })
    : null;

  function chunks(text) {
    return core.chunkSegments(Array.from(segmenter.segment(text), function (part) { return part.segment; }));
  }

  function japaneseLine(className, text) {
    var line = el("span", className);
    if (!segmenter || !text) {
      line.textContent = text;
      return line;
    }
    chunks(text).forEach(function (part) { line.appendChild(el("span", "cb-chunk", part)); });
    return line;
  }

  function textLines(container, prefix, text) {
    if (text.kana) container.appendChild(el("span", prefix + "__kana", text.kana));
    container.appendChild(japaneseLine(prefix + "__ja", text.ja));
    if (text.en) container.appendChild(el("span", prefix + "__en", text.en));
  }

  function isSelected(id) {
    return Boolean(selection && selection.id === id);
  }

  // 見本の区分の見出しとカードは、押すと設定パネルで編集できるボタンにします（印刷では普通の文字として出ます）。
  function previewButton(className, kind, id, label) {
    var button = el("button", className);
    button.type = "button";
    button.dataset.select = kind;
    button.dataset.id = id;
    button.setAttribute("aria-label", label);
    if (isSelected(id)) {
      button.dataset.selected = "true";
      button.setAttribute("aria-pressed", "true");
    } else {
      button.setAttribute("aria-pressed", "false");
    }
    return button;
  }

  function renderCard(grid, item, label) {
    var card = previewButton("cb-card", "item", item.id, label + "「" + (item.ja || "文言なし") + "」を編集");
    card.dataset.size = item.size;
    // アルファベット・数字1字だけの札は、見分けやすいフォントにします（app.css）。
    if (/^[A-Z0-9]$/.test(item.ja)) card.dataset.glyph = "latin";
    if (item.image) {
      card.appendChild(previewImages.get(item.image));
      card.dataset.image = "true";
    } else if (item.symbol) {
      card.appendChild(symbolImage(item.symbol, "cb-card__image"));
      card.dataset.image = "true";
      card.dataset.symbol = item.symbol;
    }
    var texts = el("span", "cb-card__texts");
    textLines(texts, "cb-card", item);
    card.appendChild(texts);
    grid.appendChild(card);
  }

  function tableName(section) {
    var definition = catalog.tables[section.table];
    return definition ? definition.name : "表";
  }

  function fixedName(section) {
    return core.isDiagram(section) ? diagramDefinition(section).name : tableName(section);
  }

  // 同梱の絵記号（symbols/）です。CSPの img-src 'self' の範囲で、<img> として表示します（#452）。
  var SYMBOL_LABELS = Object.freeze({ "card-two": "カードの輪郭2枚", "card-one": "カードの輪郭1枚" });
  // SVGの固有寸法（96dpi換算のpx）です。非同期読込前でも収まり判定が0×0でずれないよう属性に与えます。
  var SYMBOL_SIZES = Object.freeze({
    "card-two": [227, 151], "card-one": [227, 151],
    "moving-out": [340, 212], "moving-within": [340, 212], "moving-in": [340, 212],
    "juminhyo-all": [302, 227], "juminhyo-part": [302, 227],
    "item-honseki": [189, 151], "item-setainushi": [189, 151], "item-mynumber": [189, 151],
    "koseki-all": [302, 227], "koseki-one": [302, 227],
  });
  var DIAGRAM_SYMBOLS = Object.freeze({
    "moving-1": { out: "moving-out", within: "moving-within", "in": "moving-in" },
    "juminhyo-1": {
      all: "juminhyo-all", part: "juminhyo-part",
      honseki: "item-honseki", setainushi: "item-setainushi", mynumber: "item-mynumber",
    },
    "koseki-1": { all: "koseki-all", one: "koseki-one" },
  });
  // 住民票の図解で、「載せる」「載せない」の枠を下に添える枠です。
  var CHOICE_SLOTS = Object.freeze(["honseki", "setainushi", "mynumber"]);

  function inPreview(node) {
    for (var current = node; current; current = current.parentNode) {
      if (current === preview) return true;
    }
    return false;
  }

  function symbolImage(name, className) {
    var image = el("img", className);
    image.alt = "";
    var size = SYMBOL_SIZES[name];
    if (size) {
      image.width = size[0];
      image.height = size[1];
    }
    image.addEventListener("load", function () {
      if (board && inPreview(image)) fitPages();
    });
    image.src = "symbols/" + name + ".svg";
    return image;
  }

  // 図解を選ぶボタンの名前は、いまの文字から作ります（文字を直すと、読み上げも変わります）。
  function diagramLabel(section, label) {
    var terms = core.DIAGRAMS[section.diagram].filter(function (slot) {
      return Boolean(DIAGRAM_SYMBOLS[section.diagram] && DIAGRAM_SYMBOLS[section.diagram][slot]);
    }).map(function (slot) { return section.texts[slot].ja || "（文字なし）"; });
    return label + "：" + diagramDefinition(section).name + "を選ぶ（見出し・色・文字・移動・削除）。見出し「" +
      (section.heading.ja || "見出しなし") + "」。" + terms.join("・");
  }

  function diagramText(container, text, prefix) {
    if (text.kana) container.appendChild(el("span", prefix + "__kana", text.kana));
    container.appendChild(japaneseLine(prefix + "__ja", text.ja));
    if (text.desc) container.appendChild(el("span", prefix + "__desc", text.desc));
    if (text.en) container.appendChild(el("span", prefix + "__en", text.en));
  }

  // 図解の本体です。中身は読み上げの対象から外し（ボタンの名前で伝えます）、位置は data-slot とCSSで決めます。
  function renderDiagram(block, section, label) {
    var button = previewButton("cb-diagram", "section", section.id, diagramLabel(section, label));
    button.dataset.diagram = section.diagram;
    var grid = el("span", "cb-diagram__grid");
    grid.setAttribute("aria-hidden", "true");
    var symbols = DIAGRAM_SYMBOLS[section.diagram] || {};
    core.DIAGRAMS[section.diagram].forEach(function (slot) {
      if (slot === "include" || slot === "exclude") return;
      var cell = el("span", "cb-diagram__cell");
      cell.dataset.slot = slot;
      if (symbols[slot]) {
        cell.appendChild(symbolImage(symbols[slot], "cb-diagram__picture"));
      } else {
        cell.dataset.role = "label";
      }
      var texts = el("span", "cb-diagram__texts");
      diagramText(texts, section.texts[slot], "cb-diagram");
      cell.appendChild(texts);
      if (section.diagram === "juminhyo-1" && CHOICE_SLOTS.indexOf(slot) >= 0) {
        var choices = el("span", "cb-diagram__choices");
        ["include", "exclude"].forEach(function (key) {
          var choice = el("span", "cb-diagram__choice");
          choice.dataset.choice = key;
          diagramText(choice, section.texts[key], "cb-diagram");
          choices.appendChild(choice);
        });
        cell.appendChild(choices);
      }
      grid.appendChild(cell);
    });
    button.appendChild(grid);
    block.appendChild(button);
  }

  // 表の区分を選ぶボタンの名前です。区分全体の操作（見出し・色・移動・削除）を選ぶことと、表の中身の要約を伝えます。
  function tableLabel(section, label) {
    var definition = catalog.tables[section.table];
    return label + "：" + tableName(section) + "を選ぶ（見出し・色・移動・削除）。見出し「" +
      (section.heading.ja || "見出しなし") + "」。" + (definition ? definition.summary : "");
  }

  // 表の本体です。字は読み上げの対象から外し（ボタンの名前で要約を伝えます）、位置は data-col・data-row とCSSで決めます。
  function renderTable(block, section, label) {
    var definition = catalog.tables[section.table];
    var button = previewButton("cb-table", "section", section.id, tableLabel(section, label));
    button.dataset.table = section.table;
    var grid = el("span", "cb-table__grid");
    grid.setAttribute("aria-hidden", "true");
    (definition ? definition.cells : []).forEach(function (cell) {
      var node = el("span", "cb-table__cell", cell.char);
      node.dataset.col = String(cell.col);
      node.dataset.row = String(cell.row);
      node.dataset.group = cell.group;
      grid.appendChild(node);
    });
    (definition && definition.labels ? definition.labels : []).forEach(function (item) {
      var node = el("span", "cb-table__label", item.text);
      node.dataset.col = String(item.col);
      node.dataset.row = String(item.row);
      grid.appendChild(node);
    });
    button.appendChild(grid);
    block.appendChild(button);
  }

  function renderPreview() {
    window.clearTimeout(previewTimer);
    previewTimer = 0;
    preview.textContent = "";
    var current = selection ? core.locate(board, selection.id) : null;
    board.pages.forEach(function (page, pageIndex) {
      var sheet = el("article", "cb-page");
      sheet.dataset.columns = String(page.columns);
      sheet.dataset.pageId = page.id;
      if (current && current.page === page) sheet.dataset.current = "true";
      sheet.setAttribute("aria-label", "ページ" + (pageIndex + 1));
      sheet.appendChild(el("div", "cb-page__hole appbox-print-hidden"));
      var head = el("div", "cb-page__head");
      head.appendChild(el("span", "cb-page__title", board.title));
      head.appendChild(el("span", "cb-page__number", (pageIndex + 1) + " / " + board.pages.length));
      sheet.appendChild(head);
      var body = el("div", "cb-page__body");
      page.sections.forEach(function (section, sectionIndex) {
        var label = (pageIndex + 1) + "ページ・区分" + (sectionIndex + 1);
        var block = el("section", "cb-section");
        block.dataset.color = section.color;
        block.dataset.type = section.type;
        var table = core.isTable(section);
        var diagram = core.isDiagram(section);
        var heading = el("h3", "cb-section__title");
        var headingButton = previewButton("cb-section__heading", "section", section.id, table ?
          tableLabel(section, label) :
          label + "の見出し「" + (section.heading.ja || "見出しなし") + "」を編集");
        textLines(headingButton, "cb-section", section.heading);
        heading.appendChild(headingButton);
        block.appendChild(heading);
        if (table) {
          renderTable(block, section, label);
        } else if (diagram) {
          renderDiagram(block, section, label);
        } else {
          var grid = el("div", "cb-grid");
          section.items.forEach(function (item, itemIndex) {
            renderCard(grid, item, label + "・項目" + (itemIndex + 1));
          });
          block.appendChild(grid);
        }
        body.appendChild(block);
      });
      sheet.appendChild(body);
      var warning = el("p", "cb-page__overflow appbox-print-hidden", "このページは1枚に収まりません。文字を短くするか、項目を減らす・列数や大きさを変えてください。");
      warning.hidden = true;
      sheet.appendChild(warning);
      // 見本の表示倍率は、ページを包む枠で拡大縮小します（ページ自体は常に印刷と同じ寸法で配置・判定します）。
      var frame = el("div", "cb-frame");
      frame.appendChild(sheet);
      preview.appendChild(frame);
    });
    return fitPages();
  }

  var FIT_MAX = 5;

  // 図解の枠から文字がはみ出しているかも見ます（はみ出しがページの内側に収まると、ページ全体の判定では分からないため）。
  function isOver(body) {
    if (body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1) return true;
    return Array.prototype.some.call(body.querySelectorAll(".cb-diagram__cell, .cb-diagram__choice"), function (box) {
      return box.scrollWidth > box.clientWidth + 1;
    });
  }

  function splitsPhrase(sheet) {
    return Array.prototype.some.call(sheet.querySelectorAll(".cb-card__ja, .cb-section__ja, .cb-diagram__ja"), function (text) {
      return text.scrollWidth > text.clientWidth + 1;
    });
  }

  // 文字とカードの大きさの段階を、大きい方から順に試し、1枚に収まる最大の段階を選びます。
  // まず日本語が塊の途中で折り返さない段階を探し、なければ塊の途中での折返しを許して探します。
  // 最小の段階でも収まらないページは、印刷できないページとして返します。
  function fitPage(sheet) {
    var body = sheet.querySelector(".cb-page__body");
    var step;
    sheet.dataset.wrap = "phrase";
    for (step = FIT_MAX; step >= 0; step -= 1) {
      sheet.dataset.fit = String(step);
      if (!isOver(body) && !splitsPhrase(sheet)) return false;
    }
    sheet.dataset.wrap = "any";
    for (step = FIT_MAX; step >= 0; step -= 1) {
      sheet.dataset.fit = String(step);
      if (!isOver(body)) return false;
    }
    return true;
  }

  // 見本のはみ出しを、文字の入力のあと（印刷を押す前）にも状態の通知（aria-live）で伝えるための、前回の結果です（#452・G9）。
  var lastOverflow = "";

  function fitPages() {
    var overflowPages = [];
    Array.prototype.forEach.call(preview.querySelectorAll(".cb-page"), function (sheet, index) {
      var over = fitPage(sheet);
      sheet.classList.toggle("is-overflow", over);
      sheet.querySelector(".cb-page__overflow").hidden = !over;
      if (over) overflowPages.push(index + 1);
    });
    noteOverflow(lastOverflow ? lastOverflow.split(",") : [], overflowPages);
    lastOverflow = overflowPages.join(",");
    return overflowPages;
  }

  // はみ出すページが変わったとき（増えた・減った・すべて収まった）に、知らせを予約します。
  // 知らせには、いまはみ出しているページをすべて書きます（次に直すページが分かるように。PR #464のレビュー）。
  // 知らせは、同じ操作の中の次の結果の表示に添えます。結果の表示がない操作（選択・文字の入力）でも、操作の後に伝えます。
  function noteOverflow(before, overflowPages) {
    if (overflowPages.join(",") === before.join(",")) return;
    if (overflowPages.length) {
      overflowNotice = {
        kind: "warning",
        message: overflowPages.join("・") + "ページ目が1枚に収まりません（このままでは印刷できません）。" +
          "文字を短くするか、列数・大きさを変えてください。",
      };
    } else {
      overflowNotice = { kind: "success", message: "すべてのページが1枚に収まりました。" };
    }
    Promise.resolve().then(flushOverflowNotice);
  }

  function flushOverflowNotice() {
    if (overflowNotice) setStatus(overflowNotice.kind, "");
  }

  function schedulePreview() {
    window.clearTimeout(previewTimer);
    previewTimer = window.setTimeout(function () {
      previewTimer = 0;
      if (!board) return;
      renderPreview();
      flushOverflowNotice();
    }, 150);
  }

  function renderAll(key) {
    renderPanel();
    renderPreview();
    focusKey(key);
  }

  function select(kind, id, options) {
    commitText();
    selection = { kind: kind, id: id };
    renderPanel();
    renderPreview();
    // 見本を先にスクロールし、狭い画面では最後にフォーカスした設定欄を表示します。
    var chosen = preview.querySelector('[data-id="' + id + '"]') || preview.querySelector('[data-page-id="' + id + '"]');
    if (chosen && typeof chosen.scrollIntoView === "function") chosen.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (options && options.focusKey) focusKey(options.focusKey);
    else focusPanel();
  }

  // ---- 設定パネルの操作 ----

  function confirmRemoval(message, repeating) {
    if (window.confirm(message)) return true;
    if (repeating) setStatus("", "削除の繰り返しをキャンセルしました。");
    return false;
  }

  // 戻り値: { key: 操作後にフォーカスする箇所, select: 操作後に選ぶ箇所 }。nullなら何もしません。
  function applyAction(action, id, repeating) {
    var found;
    switch (action) {
      case "page-add": {
        var pageId = core.addPage(board, currentLocation().page.id);
        return { select: { kind: "page", id: pageId } };
      }
      case "page-up": core.movePage(board, id, -1); return { key: "page-up:" + id };
      case "page-down": core.movePage(board, id, 1); return { key: "page-down:" + id };
      case "page-remove": {
        if (!confirmRemoval("このページと、ページ内の区分・項目を削除しますか？", repeating)) return null;
        found = core.locate(board, id);
        core.removePage(board, id);
        var next = board.pages[Math.max(0, found.pageIndex - 1)];
        return { select: { kind: "page", id: next.id } };
      }
      case "section-add": return { select: { kind: "section", id: core.addSection(board, id) } };
      case "common-add": {
        var setId = document.getElementById(id + "-common").value;
        var set = catalog.commonSets.find(function (item) { return item.id === setId; });
        if (!set) throw new Error("共通項目を選んでください。");
        // ひらがな表・アルファベット・年月日は1ページを占めるため、今のページの直後に新しいページを足して置きます。
        if (set.ownPage) {
          return { select: { kind: "section", id: core.addSectionOnNewPage(board, id, set.section, set.columns).sectionId } };
        }
        return { select: { kind: "section", id: core.addSection(board, id, set.section) } };
      }
      case "section-up": core.moveSection(board, id, -1); return { key: "section-up:" + id };
      case "section-down": core.moveSection(board, id, 1); return { key: "section-down:" + id };
      case "section-remove": {
        found = core.locate(board, id);
        var hasItems = found && found.section.items.length > 0;
        var isFixed = found && core.isFixed(found.section);
        if (hasItems || isFixed || repeating) {
          var message = isFixed ? "この" + fixedName(found.section) + "を削除しますか？" :
            hasItems ? "この区分と、区分内の項目を削除しますか？" : "選んでいる区分を削除しますか？";
          if (!confirmRemoval(message, repeating)) return null;
        }
        core.removeSection(board, id);
        return { select: { kind: "page", id: found.page.id } };
      }
      case "item-add": return { select: { kind: "item", id: core.addItem(board, id) } };
      case "item-add-candidate": {
        var value = String(document.getElementById(id + "-candidate").value || "").split(":");
        var candidates = catalog.candidates[Number(value[0])];
        var candidate = candidates && candidates.items[Number(value[1])];
        if (!candidate) throw new Error("項目の候補を選んでください。");
        core.addItem(board, id, candidate);
        return { key: "item-add-candidate:" + id };
      }
      case "item-up": core.moveItem(board, id, -1); return { key: "item-up:" + id };
      case "item-down": core.moveItem(board, id, 1); return { key: "item-down:" + id };
      case "item-remove": {
        if (repeating && !confirmRemoval("選んでいる項目を削除しますか？", repeating)) return null;
        found = core.locate(board, id);
        core.removeItem(board, id);
        return { select: { kind: "section", id: found.section.id } };
      }
      case "image":
        imageTargetId = id;
        imageFileInput.value = "";
        imageFileInput.click();
        return null;
      case "image-clear":
        core.clearItemImage(board, id);
        return { key: "image:" + id };
      case "diagram-reset": {
        found = core.locate(board, id);
        if (!found || !core.isDiagram(found.section)) return null;
        if (!window.confirm("この" + fixedName(found.section) + "の見出しと文字を、すべて初期値に戻しますか？（元に戻すで戻せます）")) return null;
        core.resetDiagram(board, id, diagramDefinition(found.section).texts, diagramDefinition(found.section).heading);
        return { key: "diagram-reset:" + id };
      }
      default:
        return null;
    }
  }

  function applyChange(change, id, value) {
    switch (change) {
      case "size": core.setItemSize(board, id, value); break;
      case "color": core.setSectionColor(board, id, value); break;
      case "columns": core.setColumns(board, id, value); break;
      case "section-page": core.moveSectionToPage(board, id, value); break;
      default: return false;
    }
    return true;
  }

  // ---- 元に戻す・やり直し・繰り返し ----

  // F4で繰り返せる操作と、その操作が対象にする箇所の種類です。
  var REPEAT_ACTIONS = Object.freeze({
    "page-add": "page", "page-up": "page", "page-down": "page", "page-remove": "page",
    "section-add": "page", "section-up": "section", "section-down": "section", "section-remove": "section",
    "item-add": "section", "item-up": "item", "item-down": "item", "item-remove": "item",
  });
  var REPEAT_CHANGES = Object.freeze({ size: "item", color: "section", columns: "page" });
  var KIND_LABELS = Object.freeze({ page: "ページ", section: "区分", item: "項目" });
  var CHANGE_LABELS = Object.freeze({ size: "大きさ", color: "色", columns: "列数" });

  function remember() {
    return core.snapshotBoard(board, selection);
  }

  // 操作の直前の状態を、内容が変わったときだけ履歴に積みます。repeatはF4で繰り返す操作（なければnull）です。
  function record(before, repeat) {
    lastRepeat = repeat;
    if (core.sameBoard(before.board, board)) return;
    core.pushHistory(editHistory, before);
    limitHistory();
    changed();
    updateHistoryButtons();
  }

  // 履歴だけが持つ画像の合計を上限内に収めます（#428）。捨てたときは、この操作の結果の表示に知らせを添えます。
  function limitHistory() {
    if (!board || !core.limitHistoryImages(editHistory, board)) return;
    historyNoticePending = true;
    Promise.resolve().then(function () {
      if (historyNoticePending) setStatus("warning", "");
    });
  }

  function resetHistory() {
    core.clearHistory(editHistory);
    historyNoticePending = false;
    overflowNotice = null;
    lastOverflow = "";
    textSession = null;
    lastRepeat = null;
    updateHistoryButtons();
  }

  // 文字の入力欄で、まだ履歴に積んでいない変更があるかを調べます。
  function hasPendingText() {
    return Boolean(textSession && !core.sameBoard(textSession.before.board, board));
  }

  // 積んでいない文字の変更があるときは「元に戻す」を押せる表示にし、「やり直す」は押せない表示にします
  // （確定するとやり直しの履歴が消えるため）。文字を元どおりにすると、元の表示に戻ります。
  function updateHistoryButtons() {
    var pending = hasPendingText();
    undoButton.setAttribute("aria-disabled", editHistory.undo.length || pending ? "false" : "true");
    redoButton.setAttribute("aria-disabled", editHistory.redo.length && !pending ? "false" : "true");
  }

  // 文字の入力欄ごとに、最初の入力の直前の状態を保留として持ちます。
  function beginTextSession(key) {
    if (textSession && textSession.key === key) return;
    commitText();
    textSession = { key: key, before: remember() };
    lastRepeat = null;
  }

  // 保留中の文字の変更を確定します。欄に入る前と比べて内容が変わっていれば1回分だけ積み、
  // 元どおりなら積みません（やり直しの履歴も残ります）。currentは比べる相手で、省略時は今のボードです。
  function commitText(current) {
    if (!textSession) return;
    var before = textSession.before;
    textSession = null;
    if (!core.sameBoard(before.board, current || board)) {
      core.pushHistory(editHistory, before);
      limitHistory();
    }
    updateHistoryButtons();
  }

  // 元に戻す・やり直しをすると、F4で繰り返す操作を解除します（取り消した操作を別の箇所で行わないため）。
  function restore(entry, message) {
    board = entry.board;
    selection = entry.selection;
    var found = selection ? core.locate(board, selection.id) : null;
    if (!found || found.kind !== selection.kind) selectFirstPage();
    titleInput.value = board.title;
    textSession = null;
    lastRepeat = null;
    limitHistory();
    changed();
    updateHistoryButtons();
    renderPanel();
    renderPreview();
    setStatus("", message);
  }

  // afterは、戻した後にフォーカスを置き直す処理です（ボタンで操作したときは、ボタンにフォーカスが残ります）。
  function undo(after) {
    if (!board || working) return;
    commitText();
    var entry = core.undoHistory(editHistory, remember());
    if (!entry) {
      setStatus("", "元に戻せる操作はありません。");
      return;
    }
    restore(entry, "元に戻しました。");
    if (after) after();
  }

  function redo(after) {
    if (!board || working) return;
    commitText();
    var entry = core.redoHistory(editHistory, remember());
    if (!entry) {
      setStatus("", "やり直せる操作はありません。");
      return;
    }
    restore(entry, "やり直しました。");
    if (after) after();
  }

  // キーを押した時点のフォーカス先を、描き直した後に探せる形で覚えます（文字の入力欄は対象外です）。
  function focusTarget(node) {
    if (!node || typeof node.getAttribute !== "function" || isTextField(node)) return null;
    if (node.id) return { elementId: node.id };
    var key = node.getAttribute("data-focus-key");
    if (key) return { key: key };
    var kind = node.getAttribute("data-select");
    var id = node.getAttribute("data-id");
    if (kind && id) return { select: kind, id: id };
    return null;
  }

  // 覚えた箇所が描き直した後もあればそこへ、なければfallback（上部のボタン）へフォーカスを置きます。
  function refocus(target, fallback) {
    var node = null;
    if (target && target.elementId) node = document.getElementById(target.elementId);
    else if (target && target.key) node = panel.querySelector('[data-focus-key="' + target.key + '"]');
    else if (target && target.select) {
      var selector = 'button[data-select="' + target.select + '"][data-id="' + target.id + '"]';
      node = preview.querySelector(selector);
    }
    if (node && !node.disabled && !node.hidden) node.focus();
    else fallback.focus();
  }

  // 直前の操作の対象の種類に合わせて、今選んでいる箇所から対象を決めます。
  // 追加は、選んでいる箇所を含む区分・ページに対して行います。合わないときはnullです。
  function repeatTarget(repeat, found) {
    var kind = repeat.action ? REPEAT_ACTIONS[repeat.action] : REPEAT_CHANGES[repeat.change];
    var adding = /-add$/.test(repeat.action || "");
    if (found.kind === kind) return found[kind].id;
    if (!adding) return null;
    if (kind === "page") return found.page.id;
    if (kind === "section" && found.kind === "item") return found.section.id;
    return null;
  }

  // 内容が変わらなかったときの理由です。
  function unchangedMessage(repeat) {
    var kind = repeat.action ? REPEAT_ACTIONS[repeat.action] : REPEAT_CHANGES[repeat.change];
    var label = "選んでいる" + KIND_LABELS[kind];
    if (/-up$/.test(repeat.action || "")) return label + "はすでに先頭にあるため、上へ移せません。";
    if (/-down$/.test(repeat.action || "")) return label + "はすでに最後にあるため、下へ移せません。";
    if (repeat.change) return label + "は、すでに同じ" + CHANGE_LABELS[repeat.change] + "です。";
    return "直前の操作を繰り返しても、内容は変わりませんでした。";
  }

  // 実行できなかったとき・内容が変わらなかったときは、文字の入力の区切りも、履歴も、未保存の状態も変えません。
  function repeatLast(focus) {
    if (!board || working) return;
    if (!lastRepeat) {
      setStatus("", "繰り返せる直前の操作がありません（文字の入力・画像の取り込み等は繰り返せません）。");
      return;
    }
    var repeat = lastRepeat;
    var found = currentLocation();
    var target = repeatTarget(repeat, found);
    if (!target) {
      var kind = repeat.action ? REPEAT_ACTIONS[repeat.action] : REPEAT_CHANGES[repeat.change];
      setStatus("warning", "今選んでいる箇所では、直前の操作を繰り返せません。" + KIND_LABELS[kind] + "を選んでから押してください。");
      return;
    }
    var before = remember();
    var result = run(function () {
      if (repeat.change) return applyChange(repeat.change, target, repeat.value) ? { key: null } : null;
      return applyAction(repeat.action, target, true);
    });
    if (!result) return;
    if (core.sameBoard(before.board, board)) {
      setStatus("warning", unchangedMessage(repeat));
      return;
    }
    // 入力中の文字は、繰り返す直前までの1回分として先に積みます。
    commitText(before.board);
    record(before, repeat);
    finishAction(repeat.action || repeat.change, result, "直前の操作を繰り返しました。");
    // 大きさ・色・列数の繰り返し後も、続けてキーで元に戻せる箇所へフォーカスを置きます。
    if (!result.select && !result.key) refocus(focus, undoButton);
  }

  undoButton.addEventListener("click", function () {
    if (undoButton.getAttribute("aria-disabled") === "true") return;
    undo(null);
  });
  redoButton.addEventListener("click", function () {
    if (redoButton.getAttribute("aria-disabled") === "true") return;
    redo(null);
  });

  function isTextField(node) {
    if (!node || !node.tagName) return false;
    var tag = String(node.tagName).toLowerCase();
    if (tag === "textarea") return true;
    if (tag !== "input") return false;
    return ["button", "checkbox", "radio", "file", "submit", "reset", "range", "color"]
      .indexOf(String(node.type || "text").toLowerCase()) < 0;
  }

  document.addEventListener("keydown", function (event) {
    if (!board || editor.hidden || working || event.isComposing || event.altKey) return;
    var key = String(event.key || "").toLowerCase();
    var modifier = event.ctrlKey || event.metaKey;
    var command = null;
    if (modifier && key === "z" && !event.shiftKey) command = "undo";
    else if (modifier && ((key === "y" && !event.shiftKey) || (key === "z" && event.shiftKey))) command = "redo";
    else if (!modifier && !event.shiftKey && key === "f4") command = "repeat";
    if (!command) return;
    // 文字の入力欄の中では、ブラウザの文字の取り消し・やり直しに任せます。
    if (command !== "repeat" && isTextField(event.target)) return;
    event.preventDefault();
    var target = focusTarget(event.target);
    if (command === "repeat") {
      repeatLast(target);
      return;
    }
    // 描き直しからフォーカスを置き直すまでを、このキーの処理の中で終えます（連打しても次のキーが届きます）。
    var fallback = command === "undo" ? undoButton : redoButton;
    var after = function () { refocus(target, fallback); };
    if (command === "undo") undo(after);
    else redo(after);
  });

  panel.addEventListener("focusout", function () { commitText(); });
  titleInput.addEventListener("blur", function () { commitText(); });

  panel.addEventListener("click", function (event) {
    if (!board || working) return;
    var choice = event.target.closest("button[data-select]");
    if (choice) {
      select(choice.dataset.select, choice.dataset.id, { focusKey: choice.dataset.select === "page" ? "select:" + choice.dataset.id : null });
      return;
    }
    var button = event.target.closest("button[data-action]");
    if (!button || button.disabled) return;
    var action = button.dataset.action;
    commitText();
    var before = remember();
    var result = run(function () { return applyAction(action, button.dataset.id); });
    if (!result) return;
    record(before, REPEAT_ACTIONS[action] ? { action: action } : null);
    var message = /-remove$/.test(action) ? "削除しました。" :
      action === "diagram-reset" ? "見出しと文字を初期値に戻しました。" : "";
    finishAction(action, result, message);
  });

  // 見本を作り直してから結果を表示します（はみ出しの知らせを、結果の表示に添えるため）。
  function finishAction(action, result, message) {
    if (result.select) select(result.select.kind, result.select.id);
    else renderAll(result.key);
    var kind = /-remove$/.test(action) || action === "diagram-reset" ? "success" : "";
    setStatus(kind, message);
  }

  preview.addEventListener("click", function (event) {
    if (!board || working) return;
    var choice = event.target.closest("button[data-select]");
    if (choice) {
      select(choice.dataset.select, choice.dataset.id);
      return;
    }
    // カード以外の余白を押した場合は、そのページを選びます。
    var sheet = event.target.closest(".cb-page");
    if (sheet && sheet.dataset.pageId) select("page", sheet.dataset.pageId, { focusKey: "select:" + sheet.dataset.pageId });
  });

  panel.addEventListener("input", function (event) {
    var input = event.target;
    if (!board || working || !input.dataset || !input.dataset.field) return;
    beginTextSession(input.id);
    var ok = run(function () {
      if (input.dataset.kind === "heading") core.setHeadingText(board, input.dataset.id, input.dataset.field, input.value);
      else if (input.dataset.kind === "diagram") {
        core.setDiagramText(board, input.dataset.id, input.dataset.slot, input.dataset.field, input.value);
      } else core.setItemText(board, input.dataset.id, input.dataset.field, input.value);
      return true;
    });
    if (!ok) return;
    if (input.dataset.kind === "diagram") {
      var found = core.locate(board, input.dataset.id);
      if (found && found.section) updateSlotNotice(found.section, input.dataset.slot);
    }
    changed();
    updateHistoryButtons();
    schedulePreview();
  });

  panel.addEventListener("change", function (event) {
    var control = event.target;
    if (!board || working || !control.dataset || !control.dataset.change) return;
    var id = control.dataset.id;
    var change = control.dataset.change;
    commitText();
    var before = remember();
    var ok = run(function () { return applyChange(change, id, control.value); });
    if (ok) {
      record(before, REPEAT_CHANGES[change] ? { change: change, value: control.value } : null);
    }
    renderAll(ok ? control.dataset.focusKey || null : null);
    if (ok && !control.dataset.focusKey) {
      var again = document.getElementById(control.id);
      if (again) again.focus();
    }
  });

  titleInput.addEventListener("input", function () {
    if (!board || working) return;
    beginTextSession(titleInput.id);
    core.setBoardTitle(board, titleInput.value);
    changed();
    updateHistoryButtons();
    schedulePreview();
  });

  zoomSelect.addEventListener("change", function () {
    // 表示倍率は見た目だけを変え、ページの配置と1枚に収まるかの判定には影響しません。
    preview.dataset.zoom = zoomSelect.value;
  });

  // 「○○」（図解の「○○市」など、利用する組織が直す文字）が残っているページです（G17）。
  var PLACEHOLDER = "○○";

  function placeholderPages() {
    var pages = [];
    board.pages.forEach(function (page, index) {
      var texts = [];
      page.sections.forEach(function (section) {
        texts.push(section.heading.ja, section.heading.kana, section.heading.en);
        section.items.forEach(function (item) { texts.push(item.ja, item.kana, item.en); });
        if (section.texts) {
          Object.keys(section.texts).forEach(function (slot) {
            core.DIAGRAM_FIELDS.forEach(function (field) { texts.push(section.texts[slot][field]); });
          });
        }
      });
      if (texts.some(function (text) { return String(text || "").indexOf(PLACEHOLDER) >= 0; })) pages.push(index + 1);
    });
    return pages;
  }

  function printProblem() {
    if (working) return "ファイルまたは画像を確認しています。終わってから印刷してください。";
    var overflowPages = previewTimer ? renderPreview() : fitPages();
    // 印刷できない理由は下でまとめて示すため、予約したはみ出しの知らせは添えません。
    overflowNotice = null;
    var problems = [];
    if (overflowPages.length) {
      problems.push(overflowPages.join("・") + "ページ目が1枚に収まらないため、ボードを印刷できません。" +
        "文字を短くするか、項目を減らす・列数や大きさを変える・区分を別のページへ移してください。");
    }
    var placeholders = placeholderPages();
    if (placeholders.length) {
      problems.push("「" + PLACEHOLDER + "」が残っています（" + placeholders.join("・") + "ページ目）。" +
        "自治体の名前などに直してから印刷してください。");
    }
    return problems.join("");
  }

  printButton.addEventListener("click", function () {
    if (!board || working) return;
    var problem = printProblem();
    if (problem) {
      setStatus("error", problem);
      statusElement.focus();
      return;
    }
    setStatus("", "");
    utilities.print();
  });

  // ブラウザの印刷メニューから開いたときも、収まらないボードは出力しません。
  window.addEventListener("beforeprint", function () {
    if (!board) return;
    editor.classList.remove("is-print-blocked");
    var problem = printProblem();
    printNotice.textContent = problem;
    editor.classList.toggle("is-print-blocked", Boolean(problem));
  });
  window.addEventListener("afterprint", function () {
    editor.classList.remove("is-print-blocked");
  });

  statusElement.tabIndex = -1;
  renderTemplates();
})(window, document);
