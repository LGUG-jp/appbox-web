(function () {
  "use strict";

  /*
   * かんたん作成（Issue #344）
   *
   * 工程名と担当を表に入れると、担当ごとのレーンに分けたフロー図を
   * 1つのフレームとして生成します。入力内容（作成用データ）はフレームの
   * customDataに保持し、図を選んで開き直せるようにします。
   *
   * - 生成は常に新しいフレームとして、既存の図の右側に追加します。
   * - 図上の編集は作成用データへ反映しません（一方向の生成）。
   */

  var DATA_KEY = "appboxEasyFlow";
  var STEP_KEY = "appboxEasyFlowStep";
  var SCHEMA_VERSION = 1;
  var SCENE_LOADED_EVENT = "oyakudachi:scene-loaded";
  // Excalidraw の同梱ビルドで fontFamily: 6 に使うフォント。
  var TEXT_FONT = 'Nunito, "Yu Gothic UI", "Yu Gothic", Meiryo, sans-serif';

  var MAX_STEPS = 30;
  var MAX_ISSUES = 12;
  var MAX_TEXT = 80;
  var MAX_TITLE = 40;
  /*
   * 外部由来（保存ファイル・受け渡し）の作成用データを、文字の処理より前に確かめる上限です（Issue #526 FC-03）。
   * 少し超えるデータは従来どおり上限で詰め直し、これを超える件数・長さのデータは処理せずに拒否します。
   */
  var MAX_RAW_ITEMS = 200;
  var MAX_RAW_TEXT = 400;
  // 「困りごと」欄は、行に分ける前に全体の文字数を確かめます（12件×80文字に、空行や空白の余裕を見込む）。
  var MAX_ISSUES_INPUT = 2000;

  var KINDS = {
    tobe: {
      label: "To-Be（目指す姿）",
      issueLabel: "対応したい困りごと",
      stepStroke: "#2f5f9e",
      stepBackground: "#eef5ff",
      accent: "#2f5f9e"
    },
    asis: {
      label: "As-Is（現行）",
      issueLabel: "現行の困りごと",
      stepStroke: "#8a5a25",
      stepBackground: "#fff2e8",
      accent: "#8a5a25"
    }
  };

  var LAYOUT = {
    padding: 32,
    headerHeight: 52,
    captionHeight: 28,
    laneLabelWidth: 140,
    laneInnerGap: 32,
    laneMinHeight: 112,
    laneVerticalPadding: 24,
    stepWidth: 184,
    stepMinHeight: 64,
    stepGap: 56,
    stepFontSize: 16,
    memoGap: 40,
    memoWidth: 300,
    frameGap: 160
  };

  var EXAMPLE_NOTE =
    "※AppBoxで作成した架空の例です。実在の自治体の手順ではありません。";

  /*
   * 転入手続きの例（AppBoxで作成）
   *
   * 自治体の公開資料（湖南市・伊東市）から、住民・窓口・バックヤードに
   * 分けて描く考え方だけを参考にしています。文言・工程の分け方・配置は
   * 独自に作成し、数値は持ち込んでいません。詳細はhelp.htmlとREADME.txt。
   */
  var EXAMPLES = [
    {
      schema: SCHEMA_VERSION,
      kind: "asis",
      title: "転入手続き（例）",
      issues: [
        "氏名や住所を、手続きごとに何度も書く",
        "手続きごとに別の窓口へ移動する",
        "ほかに必要な手続きが分かりにくい"
      ],
      steps: [
        { name: "転入届を記入する", lane: "住民" },
        { name: "届出書と本人確認書類を確認する", lane: "市民課 窓口" },
        { name: "住民記録システムへ入力する", lane: "市民課 バックヤード" },
        { name: "国民健康保険などの窓口へ移動する", lane: "住民" },
        { name: "各課の申請書を記入する", lane: "住民" },
        { name: "申請を受け付ける", lane: "関係課 窓口" }
      ]
    },
    {
      schema: SCHEMA_VERSION,
      kind: "tobe",
      title: "転入手続き（例）",
      issues: [
        "同じ内容を何度も書かずに済むようにしたい",
        "窓口を移動せずに手続きを終えたい",
        "必要な手続きを1か所で案内したい"
      ],
      steps: [
        { name: "来庁して、手続きの内容を伝える", lane: "住民" },
        { name: "聞き取りながら入力・本人確認し、届書を印字する", lane: "総合窓口" },
        { name: "届書の内容を確認して、署名する", lane: "住民" },
        { name: "住民記録へ反映し、関係課へ連携する", lane: "バックヤード" },
        { name: "関連する手続きをまとめて案内・受付する", lane: "総合窓口" }
      ]
    }
  ];

  var state = {
    seq: 0,
    prefix: "",
    dialog: null,
    rows: null,
    lanesList: null,
    errorBox: null,
    sourceBox: null,
    titleInput: null,
    issuesInput: null,
    issuesLabel: null,
    draft: null,
    resume: null,
    stopMermaidWatch: null,
    formFrame: null,
    example: false,
    analysisAvailable: false,
    sceneWatched: false,
    busy: false
  };

  /* ---------------------------------------------------------
     汎用
     --------------------------------------------------------- */

  function getApi() {
    return window.__oyakudachiExcalidrawAPI || null;
  }

  function show(message, duration) {
    if (typeof window.oyakudachiShowNotice === "function") {
      window.oyakudachiShowNotice(message, duration || 3200);
    }
  }

  /*
   * 見た目の1文字（書記素）ごとに分けます。「𠮷」のようなサロゲートペアや、
   * 異体字セレクタ付きの漢字（例：葛󠄀）を途中で切らないためです。
   * Intl.Segmenterが無い環境では、コードポイント単位に分け、異体字セレクタ・
   * ゼロ幅接合子・結合文字（濁点など）を直前の文字に付けます。
   */
  var segmenter = null;

  try {
    if (typeof Intl === "object" && Intl && typeof Intl.Segmenter === "function") {
      segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
    }
  } catch (error) {
    segmenter = null;
  }

  function isJoiner(code, high) {
    return (
      (code >= 0xfe00 && code <= 0xfe0f) ||
      (code >= 0x0300 && code <= 0x036f) ||
      code === 0x3099 ||
      code === 0x309a ||
      code === 0x200d ||
      (high === 0xdb40 && code >= 0xdd00 && code <= 0xddef)
    );
  }

  function graphemes(value) {
    var text = String(value);
    var result = [];
    var joinNext = false;
    var i;

    // Intl.Segmenterがある環境では、Array.fromも使えます。
    if (segmenter) {
      return Array.from(segmenter.segment(text), function (part) {
        return part.segment;
      });
    }

    for (i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i);
      var high = 0;
      var ch = text.charAt(i);

      if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
        var low = text.charCodeAt(i + 1);

        if (low >= 0xdc00 && low <= 0xdfff) {
          high = code;
          code = low;
          ch += text.charAt(i + 1);
          i += 1;
        }
      }

      if (result.length && (joinNext || isJoiner(code, high))) {
        result[result.length - 1] += ch;
      } else {
        result.push(ch);
      }

      joinNext = !high && code === 0x200d;
    }

    return result;
  }

  /*
   * 上限は入力欄のmaxlengthと同じUTF-16の単位で数え、文字の途中では切りません。
   */
  function clip(value, max) {
    var text = (typeof value === "string" ? value : "")
      .replace(/[\u0000-\u001f\u007f]/g, " ")
      .trim();

    if (text.length <= max) {
      return text;
    }

    var parts = graphemes(text);
    var result = "";
    var i;

    for (i = 0; i < parts.length && result.length + parts[i].length <= max; i += 1) {
      result += parts[i];
    }

    return result.trim();
  }

  function resetIds() {
    state.seq = 0;
    state.prefix =
      window.crypto && typeof window.crypto.randomUUID === "function"
        ? window.crypto.randomUUID()
        : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
  }

  function newId(kind) {
    state.seq += 1;
    return state.prefix + "-easy-" + kind + "-" + state.seq;
  }

  function randomInt() {
    return Math.floor(Math.random() * 2147483646) + 1;
  }

  /* ---------------------------------------------------------
     作成用データ
     --------------------------------------------------------- */

  /*
   * 保存ファイルから読み込んだcustomDataは信頼できない入力として扱い、
   * 文字数・件数を制限した新しいオブジェクトへ詰め直します。
   */
  function isText(value) {
    return typeof value === "string";
  }

  /*
   * 型が想定と違うデータは、部分的に読まずに全体を拒否します。
   */
  /*
   * 元の配列の長さと各値の長さを、制御文字の置換や書記素への分割より前に確かめます。
   * 文字列でない値はここでは判定せず、normalizeData の型の検査に任せます。
   */
  function tooLong(value, max) {
    return typeof value === "string" && value.length > max;
  }

  function exceedsRawLimits(raw) {
    var i;

    if (!raw || typeof raw !== "object") {
      return false;
    }

    if (tooLong(raw.title, MAX_RAW_TEXT)) {
      return true;
    }

    if (Array.isArray(raw.steps)) {
      if (raw.steps.length > MAX_RAW_ITEMS) {
        return true;
      }

      for (i = 0; i < raw.steps.length; i += 1) {
        var step = raw.steps[i];

        if (step && (tooLong(step.name, MAX_RAW_TEXT) || tooLong(step.lane, MAX_RAW_TEXT))) {
          return true;
        }
      }
    }

    if (Array.isArray(raw.issues)) {
      if (raw.issues.length > MAX_RAW_ITEMS) {
        return true;
      }

      for (i = 0; i < raw.issues.length; i += 1) {
        if (tooLong(raw.issues[i], MAX_RAW_TEXT)) {
          return true;
        }
      }
    }

    return false;
  }

  function normalizeData(raw) {
    if (!raw || typeof raw !== "object" || raw.schema !== SCHEMA_VERSION) {
      return null;
    }

    if (!Array.isArray(raw.steps) || (raw.issues != null && !Array.isArray(raw.issues))) {
      return null;
    }

    if (raw.title != null && !isText(raw.title)) {
      return null;
    }

    if (exceedsRawLimits(raw)) {
      return null;
    }

    var kind = raw.kind === "asis" ? "asis" : "tobe";
    var steps = [];
    var issues = [];
    var i;

    for (i = 0; i < raw.steps.length && steps.length < MAX_STEPS; i += 1) {
      var step = raw.steps[i];

      if (!step || !isText(step.name) || !isText(step.lane)) {
        return null;
      }

      var name = clip(step.name, MAX_TEXT);
      var lane = clip(step.lane, MAX_TEXT);

      if (name && lane) {
        steps.push({ name: name, lane: lane });
      }
    }

    for (i = 0; raw.issues && i < raw.issues.length && issues.length < MAX_ISSUES; i += 1) {
      if (!isText(raw.issues[i])) {
        return null;
      }

      var issue = clip(raw.issues[i], MAX_TEXT);

      if (issue) {
        issues.push(issue);
      }
    }

    if (!steps.length) {
      return null;
    }

    return {
      schema: SCHEMA_VERSION,
      kind: kind,
      title: clip(raw.title, MAX_TITLE),
      issues: issues,
      steps: steps,
      example: raw.example === true
    };
  }

  /*
   * 選択中の要素が属するフレームから作成用データを探します。
   */
  function findSelectedData(api) {
    if (typeof api.getAppState !== "function") {
      return null;
    }

    var selected = api.getAppState().selectedElementIds || {};
    var elements = api.getSceneElements();
    var byId = Object.create(null);
    var i;

    for (i = 0; i < elements.length; i += 1) {
      byId[elements[i].id] = elements[i];
    }

    var ids = Object.keys(selected);

    for (i = 0; i < ids.length; i += 1) {
      if (!selected[ids[i]]) {
        continue;
      }

      var element = byId[ids[i]];

      if (!element) {
        continue;
      }

      var frame = element.type === "frame"
        ? element
        : element.frameId ? byId[element.frameId] : null;

      /*
       * キーがあれば値の妥当性はnormalizeDataで判定し、偽値も不正として扱います。
       */
      if (
        !frame ||
        !frame.customData ||
        !Object.prototype.hasOwnProperty.call(frame.customData, DATA_KEY)
      ) {
        continue;
      }

      var raw = frame.customData[DATA_KEY];
      var data = normalizeData(raw);

      return data
        ? { frameId: frame.id, frameName: isText(frame.name) ? frame.name : "", data: data }
        : { frameId: frame.id, invalid: true, oversized: exceedsRawLimits(raw) };
    }

    return null;
  }

  /* ---------------------------------------------------------
     図形の生成
     --------------------------------------------------------- */

  function base(type, x, y, width, height, stroke, background, frameId) {
    return {
      id: newId(type),
      type: type,
      x: x,
      y: y,
      width: width,
      height: height,
      angle: 0,
      strokeColor: stroke || "#344054",
      backgroundColor: background || "transparent",
      fillStyle: "solid",
      strokeWidth: 2,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: frameId || null,
      roundness: null,
      seed: randomInt(),
      version: 1,
      versionNonce: randomInt(),
      index: null,
      isDeleted: false,
      boundElements: null,
      updated: Date.now(),
      link: null,
      locked: false
    };
  }

  var textContext = null;

  function measure(line, size) {
    if (!textContext && typeof document !== "undefined") {
      textContext = document.createElement("canvas").getContext("2d");
    }

    if (textContext) {
      textContext.font = size + "px " + TEXT_FONT;
      return textContext.measureText(line).width;
    }

    return graphemes(line).reduce(function (width, part) {
      return width + (part.charCodeAt(0) > 0x2e7f ? size : size * 0.55);
    }, 0);
  }

  async function loadLayoutFonts(dataList) {
    if (!document.fonts) {
      return;
    }

    var labels = ["To-Be As-Is"];
    dataList.forEach(function (data) {
      labels.push.apply(labels, data.issues);
      data.steps.forEach(function (step) {
        labels.push(step.name, step.lane);
      });
    });

    try {
      await document.fonts.load("16px " + TEXT_FONT, labels.join(""));
    } catch (error) {
      // 同梱フォントの読込みに失敗した場合は、描画に使われる代替フォントで測る。
    }
  }

  /*
   * 折り返しは見た目の1文字（書記素）単位で行い、文字の途中に改行を入れません。
   */
  function wrap(value, maxWidth, size) {
    var source = String(value).split("\n");
    var lines = [];
    var i;
    var j;

    for (i = 0; i < source.length; i += 1) {
      var parts = graphemes(source[i]);
      var current = "";

      for (j = 0; j < parts.length; j += 1) {
        var ch = parts[j];

        if (current && measure(current + ch, size) > maxWidth) {
          lines.push(current);
          current = "";
        }

        current += ch;
      }

      lines.push(current);
    }

    return lines;
  }

  function textElement(x, y, value, size, color, align, frameId, maxWidth) {
    var lines = maxWidth ? wrap(value, maxWidth, size) : String(value).split("\n");
    var width = 0;
    var i;

    for (i = 0; i < lines.length; i += 1) {
      width = Math.max(width, measure(lines[i], size));
    }

    var element = base(
      "text",
      x,
      y,
      Math.max(16, Math.ceil(width)),
      Math.ceil(lines.length * size * 1.25),
      color,
      "transparent",
      frameId
    );

    element.strokeWidth = 1;
    element.text = lines.join("\n");
    element.originalText = String(value);
    element.fontSize = size;
    element.fontFamily = 6;
    element.textAlign = align || "left";
    element.verticalAlign = "top";
    element.containerId = null;
    element.autoResize = true;
    element.lineHeight = 1.25;

    return element;
  }

  /*
   * 文字を内包する四角形です。文字は図形に結び付け、図形の移動に
   * 追従させます。
   */
  function labeledBox(x, y, width, minHeight, label, size, stroke, background, frameId, align) {
    var padding = 12;
    var text = textElement(0, 0, label, size, stroke, align || "center", frameId, width - padding * 2);
    var height = Math.max(minHeight, text.height + padding * 2);
    var box = base("rectangle", x, y, width, height, stroke, background, frameId);

    box.roundness = { type: 3 };
    box.boundElements = [{ type: "text", id: text.id }];

    text.containerId = box.id;
    text.verticalAlign = "middle";
    text.x = align === "left" ? x + padding : x + (width - text.width) / 2;
    text.y = y + (height - text.height) / 2;

    return { box: box, text: text, height: height };
  }

  function connect(from, to, frameId) {
    var startX = from.x + from.width;
    var startY = from.y + from.height / 2;
    var endX = to.x;
    var endY = to.y + to.height / 2;
    var arrow = base(
      "arrow",
      startX,
      startY,
      Math.abs(endX - startX),
      Math.abs(endY - startY),
      "#667085",
      "transparent",
      frameId
    );

    arrow.points = [[0, 0], [endX - startX, endY - startY]];
    arrow.lastCommittedPoint = null;
    arrow.startBinding = { elementId: from.id, focus: 0, gap: 4, fixedPoint: null };
    arrow.endBinding = { elementId: to.id, focus: 0, gap: 4, fixedPoint: null };
    arrow.startArrowhead = null;
    arrow.endArrowhead = "arrow";
    arrow.elbowed = false;

    from.boundElements = (from.boundElements || []).concat({ type: "arrow", id: arrow.id });
    to.boundElements = (to.boundElements || []).concat({ type: "arrow", id: arrow.id });

    return arrow;
  }

  /*
   * 作成用データから1つのフレームを生成します。
   * 戻り値の配列は、子要素の後にフレームを置きます。
   */
  function buildFrame(data, originX, originY) {
    var kind = KINDS[data.kind];
    var frameId = newId("frame");
    var elements = [];
    var lanes = [];
    var laneOf = Object.create(null);
    var i;

    for (i = 0; i < data.steps.length; i += 1) {
      var laneName = data.steps[i].lane;

      if (laneOf[laneName] === undefined) {
        laneOf[laneName] = lanes.length;
        lanes.push({ name: laneName, height: LAYOUT.laneMinHeight, top: 0 });
      }
    }

    /*
     * 担当名が長いと折り返して高さが増えるため、先に必要な高さを求めます。
     */
    for (i = 0; i < lanes.length; i += 1) {
      var labelLines = wrap(lanes[i].name, LAYOUT.laneLabelWidth - 24, 15).length;

      lanes[i].height = Math.max(
        lanes[i].height,
        Math.ceil(labelLines * 15 * 1.25) + LAYOUT.laneVerticalPadding * 2
      );
    }

    var left = originX + LAYOUT.padding;
    var top = originY + LAYOUT.padding;

    elements.push(textElement(left, top, kind.label, 22, kind.accent, "left", frameId));

    if (data.example) {
      elements.push(textElement(left, top + 32, EXAMPLE_NOTE, 13, "#475467", "left", frameId));
    }

    var lanesTop = top + LAYOUT.headerHeight + (data.example ? LAYOUT.captionHeight : 0);
    var stepsLeft = left + LAYOUT.laneLabelWidth + LAYOUT.laneInnerGap;
    var steps = [];

    for (i = 0; i < data.steps.length; i += 1) {
      var built = labeledBox(
        stepsLeft + i * (LAYOUT.stepWidth + LAYOUT.stepGap),
        0,
        LAYOUT.stepWidth,
        LAYOUT.stepMinHeight,
        data.steps[i].name,
        LAYOUT.stepFontSize,
        kind.stepStroke,
        kind.stepBackground,
        frameId
      );
      var lane = lanes[laneOf[data.steps[i].lane]];

      built.box.customData = {};
      built.box.customData[STEP_KEY] = i + 1;
      lane.height = Math.max(lane.height, built.height + LAYOUT.laneVerticalPadding * 2);
      steps.push({ built: built, lane: lane });
    }

    var laneRight = stepsLeft + data.steps.length * (LAYOUT.stepWidth + LAYOUT.stepGap) - LAYOUT.stepGap + LAYOUT.laneInnerGap;
    var laneWidth = laneRight - left;
    var y = lanesTop;
    var laneElements = [];

    for (i = 0; i < lanes.length; i += 1) {
      lanes[i].top = y;

      var row = base("rectangle", left, y, laneWidth, lanes[i].height, "#d0d5dd", i % 2 ? "#ffffff" : "#f9fafb", frameId);

      row.strokeWidth = 1;
      row.locked = true;

      var label = labeledBox(left, y, LAYOUT.laneLabelWidth, lanes[i].height, lanes[i].name, 15, "#344054", "#f2f4f7", frameId);

      label.box.strokeWidth = 1;
      label.box.roundness = null;
      label.box.locked = true;
      label.text.locked = true;

      laneElements.push(row, label.box, label.text);
      y += lanes[i].height;
    }

    var lanesBottom = y;

    for (i = 0; i < steps.length; i += 1) {
      var box = steps[i].built.box;
      var offset = steps[i].lane.top + (steps[i].lane.height - box.height) / 2 - box.y;

      box.y += offset;
      steps[i].built.text.y += offset;
    }

    var arrows = [];

    for (i = 1; i < steps.length; i += 1) {
      arrows.push(connect(steps[i - 1].built.box, steps[i].built.box, frameId));
    }

    var right = laneRight;
    var bottom = lanesBottom;

    if (data.issues.length) {
      var memoText = kind.issueLabel + "\n" + data.issues.map(function (issue) {
        return "・" + issue;
      }).join("\n");
      var memo = labeledBox(
        laneRight + LAYOUT.memoGap,
        lanesTop,
        LAYOUT.memoWidth,
        LAYOUT.stepMinHeight,
        memoText,
        14,
        "#7a5a00",
        "#fff8db",
        frameId,
        "left"
      );

      memo.box.strokeWidth = 1;
      elements.push(memo.box, memo.text);
      right = laneRight + LAYOUT.memoGap + LAYOUT.memoWidth;
      bottom = Math.max(bottom, lanesTop + memo.height);
    }

    var frameData = {};

    frameData[DATA_KEY] = data;

    var frame = base(
      "frame",
      originX,
      originY,
      right + LAYOUT.padding - originX,
      bottom + LAYOUT.padding - originY,
      "#bbb",
      "transparent",
      null
    );

    frame.id = frameId;
    frame.name = kind.label + "｜" + (data.title || "無題");
    frame.strokeWidth = 2;
    frame.customData = frameData;

    var result = laneElements.concat(elements);

    for (i = 0; i < steps.length; i += 1) {
      result.push(steps[i].built.box, steps[i].built.text);
    }

    return {
      elements: result.concat(arrows, frame),
      frame: frame
    };
  }

  function finite(value) {
    return typeof value === "number" && isFinite(value);
  }

  /*
   * 3次ベジェ曲線の1軸について、端点と極値（0<t<1）を返します。
   */
  function bezierExtremes(p0, p1, p2, p3) {
    var values = [p0, p3];
    var a = -p0 + 3 * p1 - 3 * p2 + p3;
    var b = 2 * (p0 - 2 * p1 + p2);
    var c = p1 - p0;
    var roots = [];
    var i;

    if (Math.abs(a) < 1e-9) {
      if (Math.abs(b) > 1e-9) {
        roots.push(-c / b);
      }
    } else {
      var d = b * b - 4 * a * c;

      if (d >= 0) {
        roots.push((-b + Math.sqrt(d)) / (2 * a), (-b - Math.sqrt(d)) / (2 * a));
      }
    }

    for (i = 0; i < roots.length; i += 1) {
      var t = roots[i];

      if (t > 0 && t < 1) {
        var u = 1 - t;

        values.push(u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3);
      }
    }

    return values;
  }

  /*
   * 線・矢印・手描きの points（要素の x, y からの相対位置）の外枠です。
   * 角を丸めた線（roundness あり・3点以上・直角でない矢印）は点の外側へ膨らむため、
   * 描画と同じ曲線（Catmull-Rom を3次ベジェにしたもの、curveTightness 0）の極値も含めます。
   */
  function pointsBounds(element) {
    var points = [];
    var bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
    var i;

    // 点が多い手描きでも引数の上限にかからないよう、最小・最大を逐次更新します。
    function include(xs, ys) {
      var k;

      for (k = 0; k < xs.length; k += 1) {
        bounds.x1 = Math.min(bounds.x1, xs[k]);
        bounds.x2 = Math.max(bounds.x2, xs[k]);
      }

      for (k = 0; k < ys.length; k += 1) {
        bounds.y1 = Math.min(bounds.y1, ys[k]);
        bounds.y2 = Math.max(bounds.y2, ys[k]);
      }
    }

    for (i = 0; i < element.points.length; i += 1) {
      var point = element.points[i];

      if (point && finite(point[0]) && finite(point[1])) {
        points.push(point);
        include([point[0]], [point[1]]);
      }
    }

    if (!points.length) {
      return null;
    }

    var curved = Boolean(element.roundness) && !element.elbowed && points.length >= 3 &&
      (element.type === "line" || element.type === "arrow");

    if (curved) {
      // 端点を重ねた列で、各区間の制御点を作ります。
      var ps = [points[0]].concat(points, [points[points.length - 1]]);

      for (i = 1; i + 2 < ps.length; i += 1) {
        var c1x = ps[i][0] + (ps[i + 1][0] - ps[i - 1][0]) / 6;
        var c1y = ps[i][1] + (ps[i + 1][1] - ps[i - 1][1]) / 6;
        var c2x = ps[i + 1][0] - (ps[i + 2][0] - ps[i][0]) / 6;
        var c2y = ps[i + 1][1] - (ps[i + 2][1] - ps[i][1]) / 6;

        include(
          bezierExtremes(ps[i][0], c1x, c2x, ps[i + 1][0]),
          bezierExtremes(ps[i][1], c1y, c2y, ps[i + 1][1])
        );
      }
    }

    return bounds;
  }

  /*
   * 要素が画面上で占める外枠です。線・矢印・手描きは points（曲線は描画の膨らみを含む）から求め、
   * 回転している要素は外枠の中心を軸に四隅を回して求めます（Excalidrawと同じ中心）。
   * 楕円やひし形では実際より少し大きくなりますが、重ならない側に寄せています。
   */
  function elementBounds(element) {
    if (!finite(element.x) || !finite(element.y)) {
      return null;
    }

    var x1 = element.x;
    var y1 = element.y;
    var x2 = x1 + (finite(element.width) ? Math.max(0, element.width) : 0);
    var y2 = y1 + (finite(element.height) ? Math.max(0, element.height) : 0);
    var i;

    if (Array.isArray(element.points) && element.points.length) {
      var local = pointsBounds(element);

      if (local) {
        x1 = element.x + local.x1;
        y1 = element.y + local.y1;
        x2 = element.x + local.x2;
        y2 = element.y + local.y2;
      }
    }

    var angle = finite(element.angle) ? element.angle : 0;

    if (!angle) {
      return { x1: x1, y1: y1, x2: x2, y2: y2 };
    }

    var cx = (x1 + x2) / 2;
    var cy = (y1 + y2) / 2;
    var cos = Math.cos(angle);
    var sin = Math.sin(angle);
    var corners = [[x1, y1], [x2, y1], [x2, y2], [x1, y2]];
    var bounds = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };

    for (i = 0; i < corners.length; i += 1) {
      var dx = corners[i][0] - cx;
      var dy = corners[i][1] - cy;
      var rx = cx + dx * cos - dy * sin;
      var ry = cy + dx * sin + dy * cos;

      bounds.x1 = Math.min(bounds.x1, rx);
      bounds.y1 = Math.min(bounds.y1, ry);
      bounds.x2 = Math.max(bounds.x2, rx);
      bounds.y2 = Math.max(bounds.y2, ry);
    }

    return bounds;
  }

  /*
   * 既存の図に重ならないよう、右端の外側へ並べます。
   */
  function nextOrigin(existing) {
    var maxX = null;
    var minY = null;
    var i;

    for (i = 0; i < existing.length; i += 1) {
      var element = existing[i];

      if (!element || element.isDeleted) {
        continue;
      }

      var bounds = elementBounds(element);

      if (!bounds) {
        continue;
      }

      maxX = maxX === null ? bounds.x2 : Math.max(maxX, bounds.x2);
      minY = minY === null ? bounds.y1 : Math.min(minY, bounds.y1);
    }

    if (maxX === null) {
      return { x: 0, y: 0 };
    }

    return { x: Math.round(maxX + LAYOUT.frameGap), y: Math.round(minY) };
  }

  async function addToScene(dataList, message) {
    var api = getApi();

    if (!api) {
      show("Excalidrawの読み込み中です。少し待ってから再度お試しください。");
      return false;
    }

    if (state.busy) {
      return false;
    }

    state.busy = true;
    var dialog = state.dialog;
    var cancelled = false;
    var cancel = function () { cancelled = true; };
    dialog.addEventListener("close", cancel);
    window.addEventListener(SCENE_LOADED_EVENT, cancel);

    try {
      await loadLayoutFonts(dataList);
      if (cancelled || !dialog.open) {
        state.busy = false;
        return false;
      }

      resetIds();

      var existing = typeof api.getSceneElementsIncludingDeleted === "function"
        ? api.getSceneElementsIncludingDeleted()
        : api.getSceneElements();
      var origin = nextOrigin(existing);
      var created = [];
      var frames = [];
      var i;

      for (i = 0; i < dataList.length; i += 1) {
        var result = buildFrame(dataList[i], origin.x, origin.y);

        created = created.concat(result.elements);
        frames.push(result.frame);
        origin.x += result.frame.width + LAYOUT.frameGap;
      }

      api.updateScene({
        elements: existing.concat(created),
        captureUpdate: "IMMEDIATELY"
      });

      window.setTimeout(function () {
        try {
          if (typeof api.scrollToContent === "function") {
            api.scrollToContent(frames, { fitToContent: true });
          }
        } catch (error) {
          console.warn("easy-create scroll failed", error);
        } finally {
          state.busy = false;
        }
      }, 150);

      show(message);
      return true;
    } catch (error) {
      state.busy = false;
      console.error("easy-create failed", error);
      show("図の作成に失敗しました。（E-EASY-01）");
      return false;
    } finally {
      dialog.removeEventListener("close", cancel);
      window.removeEventListener(SCENE_LOADED_EVENT, cancel);
    }
  }

  /* ---------------------------------------------------------
     入力画面
     --------------------------------------------------------- */

  function el(tag, className, text) {
    var node = document.createElement(tag);

    if (className) {
      node.className = className;
    }

    if (text != null) {
      node.textContent = text;
    }

    return node;
  }

  function button(label, className, onClick) {
    var node = el("button", className, label);

    node.type = "button";
    node.addEventListener("click", onClick);

    return node;
  }

  function selectedKind() {
    var checked = state.dialog.querySelector('input[name="easy-flow-kind"]:checked');

    return checked && checked.value === "asis" ? "asis" : "tobe";
  }

  function updateKindLabels() {
    state.issuesLabel.textContent = KINDS[selectedKind()].issueLabel + "（1行に1つ・" + MAX_ISSUES + "件まで・任意）";
  }

  function refreshRows() {
    var rows = state.rows.querySelectorAll(".easy-flow-row");
    var lanes = Object.create(null);
    var i;

    for (i = 0; i < rows.length; i += 1) {
      var number = i + 1;

      rows[i].querySelector(".easy-flow-row__number").textContent = String(number);
      rows[i].querySelector(".easy-flow-row__name").setAttribute("aria-label", number + "番目の工程名");
      rows[i].querySelector(".easy-flow-row__lane").setAttribute("aria-label", number + "番目の担当");
      rows[i].querySelector('[data-action="up"]').disabled = i === 0;
      rows[i].querySelector('[data-action="up"]').setAttribute("aria-label", number + "番目の工程を上へ");
      rows[i].querySelector('[data-action="down"]').disabled = i === rows.length - 1;
      rows[i].querySelector('[data-action="down"]').setAttribute("aria-label", number + "番目の工程を下へ");
      rows[i].querySelector('[data-action="remove"]').disabled = rows.length === 1;
      rows[i].querySelector('[data-action="remove"]').setAttribute("aria-label", number + "番目の工程を削除");

      var lane = rows[i].querySelector(".easy-flow-row__lane").value.trim();

      if (lane) {
        lanes[lane] = true;
      }
    }

    state.lanesList.textContent = "";
    Object.keys(lanes).forEach(function (lane) {
      var option = document.createElement("option");

      option.value = lane;
      state.lanesList.appendChild(option);
    });
  }

  function addRow(step, focus) {
    var rows = state.rows.querySelectorAll(".easy-flow-row");

    if (rows.length >= MAX_STEPS) {
      setError("工程は" + MAX_STEPS + "個まで入力できます。");
      return;
    }

    var row = el("li", "easy-flow-row");
    var number = el("span", "easy-flow-row__number");
    var name = el("input", "appbox-input easy-flow-row__name");
    var lane = el("input", "appbox-input easy-flow-row__lane");
    var actions = el("span", "easy-flow-row__actions");

    number.setAttribute("aria-hidden", "true");
    name.type = "text";
    name.maxLength = MAX_TEXT;
    name.placeholder = "工程名（例：申請を受け付ける）";
    name.value = step ? step.name : "";
    lane.type = "text";
    lane.maxLength = MAX_TEXT;
    lane.placeholder = "担当（例：窓口）";
    lane.value = step ? step.lane : "";
    lane.setAttribute("list", "easy-flow-lanes");
    lane.addEventListener("change", refreshRows);

    actions.appendChild(button("↑", "appbox-button appbox-button--secondary easy-flow-row__move", function () { moveRow(row, -1); }));
    actions.appendChild(button("↓", "appbox-button appbox-button--secondary easy-flow-row__move", function () { moveRow(row, 1); }));
    actions.appendChild(button("削除", "appbox-button appbox-button--secondary easy-flow-row__remove", function () { removeRow(row); }));
    actions.children[0].setAttribute("data-action", "up");
    actions.children[1].setAttribute("data-action", "down");
    actions.children[2].setAttribute("data-action", "remove");

    row.appendChild(number);
    row.appendChild(name);
    row.appendChild(lane);
    row.appendChild(actions);
    state.rows.appendChild(row);
    refreshRows();

    if (focus) {
      name.focus();
    }
  }

  function moveRow(row, direction) {
    var target = direction < 0 ? row.previousElementSibling : row.nextElementSibling;

    if (!target) {
      return;
    }

    if (direction < 0) {
      state.rows.insertBefore(row, target);
    } else {
      state.rows.insertBefore(target, row);
    }

    refreshRows();

    /*
     * 先頭・末尾へ移ると同じ向きのボタンは無効になるため、
     * そのときは反対向きのボタンへフォーカスを移します。
     */
    var same = row.querySelector('[data-action="' + (direction < 0 ? "up" : "down") + '"]');
    var other = row.querySelector('[data-action="' + (direction < 0 ? "down" : "up") + '"]');

    if (!same.disabled) {
      same.focus();
    } else if (!other.disabled) {
      other.focus();
    } else {
      row.querySelector(".easy-flow-row__name").focus();
    }
  }

  function removeRow(row) {
    var next = row.nextElementSibling || row.previousElementSibling;

    if (!next) {
      return;
    }

    row.remove();
    refreshRows();
    next.querySelector(".easy-flow-row__name").focus();
  }

  function setError(message) {
    state.errorBox.textContent = message || "";
    state.errorBox.hidden = !message;
  }

  function fillForm(data, sourceMessage, kindUnset) {
    var kind = data && data.kind === "asis" ? "asis" : "tobe";
    var i;

    state.example = Boolean(data && data.example);
    state.formFrame = null;

    // 区分が分からない受け取り内容は、どちらも選ばずに利用者に選んでもらいます。
    state.dialog.querySelectorAll('input[name="easy-flow-kind"]').forEach(function (input) {
      input.checked = !kindUnset && input.value === kind;
    });
    state.titleInput.value = data ? data.title : "";
    state.issuesInput.value = data ? data.issues.join("\n") : "";
    state.rows.textContent = "";

    var steps = data && data.steps.length ? data.steps : [null, null, null];

    for (i = 0; i < steps.length; i += 1) {
      addRow(steps[i], false);
    }

    state.sourceBox.textContent = sourceMessage || "";
    state.sourceBox.hidden = !sourceMessage;
    updateKindLabels();
    setError("");
  }

  /*
   * 「Mermaidで書く」へ切り替える前の入力欄を、検証せずにそのまま控えます。
   * 区分の未選択や、入力途中・空の行も含めます。
   */
  function snapshotForm() {
    var checked = state.dialog.querySelector('input[name="easy-flow-kind"]:checked');
    var rows = state.rows.querySelectorAll(".easy-flow-row");
    var steps = [];
    var i;

    for (i = 0; i < rows.length; i += 1) {
      steps.push({
        name: rows[i].querySelector(".easy-flow-row__name").value,
        lane: rows[i].querySelector(".easy-flow-row__lane").value
      });
    }

    return {
      kind: checked ? checked.value : null,
      title: state.titleInput.value,
      issues: state.issuesInput.value,
      steps: steps,
      example: state.example,
      frameId: state.formFrame ? state.formFrame.id : null,
      frameName: state.formFrame ? state.formFrame.name : ""
    };
  }

  /*
   * 選択中の要素IDを並べ替えて返します（選択の比較用）。
   */
  function selectionIds(appState) {
    var selected = (appState && appState.selectedElementIds) || {};

    return Object.keys(selected).filter(function (id) {
      return Boolean(selected[id]);
    }).sort();
  }

  /*
   * Mermaidの図を挿入すると、挿入された図形が自動で選ばれます。既存のフレーム内に
   * 挿入したときは、その親フレームを選び直したように見えます。これを利用者が図を
   * 選び直した操作と区別するため、Mermaidの画面（ttd）が閉じた時点の選択を控えます。
   * 画面が開いたことを確かめてから、閉じた最初の変更で onClose を呼びます。
   * その後も監視を続け、図の選び直しで選択が一度でも変わったら
   * onSelectionChange を呼んで監視をやめます（後で同じ選択に戻しても、選び直しとみなすため）。
   * 戻り値は監視をやめる関数です。onChange を使えないときは何もしません。
   */
  function watchMermaidClose(api, onClose, onSelectionChange) {
    var opened = false;
    var closedKey = null;
    var unsubscribe = null;
    var done = false;

    function stop() {
      done = true;

      if (typeof unsubscribe === "function") {
        unsubscribe();
      }

      unsubscribe = null;
    }

    if (typeof api.onChange !== "function") {
      return stop;
    }

    unsubscribe = api.onChange(function (elements, appState) {
      var dialog = appState && appState.openDialog;
      var isOpen = Boolean(dialog && dialog.name === "ttd");

      var ids;

      if (done) {
        return;
      }

      if (closedKey !== null) {
        if (selectionIds(appState).join("\n") !== closedKey) {
          stop();
          onSelectionChange();
        }

        return;
      }

      if (isOpen) {
        opened = true;
        return;
      }

      if (opened) {
        ids = selectionIds(appState);
        closedKey = ids.join("\n");
        onClose(ids);
      }
    });

    if (done) {
      stop();
    }

    return stop;
  }

  /*
   * 選択がMermaidの画面を閉じた時点のまま（挿入直後の自動選択を含む）かを調べます。
   * 図形を選び直して選択が変わったときは false です。
   */
  function isUntouchedSelection(resume, appState) {
    if (!resume || !resume.closedSelection) {
      return false;
    }

    var current = selectionIds(appState);
    var closed = resume.closedSelection;
    var i;

    if (current.length !== closed.length) {
      return false;
    }

    for (i = 0; i < current.length; i += 1) {
      if (current[i] !== closed[i]) {
        return false;
      }
    }

    return true;
  }

  /*
   * 控えた入力を戻すかどうかを決めます。控えの元と別の「かんたん作成」の図が
   * 選ばれているときは、利用者が選び直したとみなして選択中の図を優先します。
   */
  function pickResume(resume, selected) {
    if (!resume) {
      return null;
    }

    if (selected && (selected.data || selected.invalid) && selected.frameId !== resume.frameId) {
      return null;
    }

    return resume;
  }

  function restoreForm(resume) {
    var i;

    state.dialog.querySelectorAll('input[name="easy-flow-kind"]').forEach(function (input) {
      input.checked = input.value === resume.kind;
    });
    state.titleInput.value = resume.title;
    state.issuesInput.value = resume.issues;
    state.rows.textContent = "";

    for (i = 0; i < resume.steps.length; i += 1) {
      addRow(resume.steps[i], false);
    }

    if (!resume.steps.length) {
      addRow(null, false);
    }

    state.example = resume.example;
    state.formFrame = resume.frameId ? { id: resume.frameId, name: resume.frameName } : null;
    state.sourceBox.textContent =
      "「Mermaidで書く」を開く前の入力内容を戻しました。" +
      (resume.frameId
        ? "このまま図を作ると、元にした図「" + resume.frameName + "」を残したまま、新しい図を追加します。"
        : "このまま続けて入力できます。");
    state.sourceBox.hidden = false;
    updateKindLabels();
    setError("");
  }

  function readForm() {
    var rows = state.rows.querySelectorAll(".easy-flow-row");
    var steps = [];
    var i;

    if (!state.dialog.querySelector('input[name="easy-flow-kind"]:checked')) {
      return {
        error: "区分（To-Be（目指す姿）／As-Is（現行））を選んでください。",
        focus: state.dialog.querySelector('input[name="easy-flow-kind"]')
      };
    }

    for (i = 0; i < rows.length; i += 1) {
      var name = clip(rows[i].querySelector(".easy-flow-row__name").value, MAX_TEXT);
      var lane = clip(rows[i].querySelector(".easy-flow-row__lane").value, MAX_TEXT);

      if (!name && !lane) {
        continue;
      }

      if (!name || !lane) {
        return {
          error: (i + 1) + "番目の" + (name ? "担当" : "工程名") + "を入力してください。",
          focus: rows[i].querySelector(name ? ".easy-flow-row__lane" : ".easy-flow-row__name")
        };
      }

      steps.push({ name: name, lane: lane });
    }

    if (!steps.length) {
      return {
        error: "工程を1つ以上入力してください。",
        focus: rows[0].querySelector(".easy-flow-row__name")
      };
    }

    // 長い文章を貼り付けたときに、行へ分ける前に止めます（Issue #526 FC-03）。
    if (state.issuesInput.value.length > MAX_ISSUES_INPUT) {
      return {
        error: "困りごとが長すぎます。全体で" + MAX_ISSUES_INPUT.toLocaleString("ja-JP") + "文字までにしてください（1件" + MAX_TEXT + "文字・" + MAX_ISSUES + "件まで）。",
        focus: state.issuesInput
      };
    }

    var issues = state.issuesInput.value.split("\n").map(function (line) {
      return line.trim();
    }).filter(Boolean);

    if (issues.length > MAX_ISSUES) {
      return {
        error: "困りごとは" + MAX_ISSUES + "件まで入力できます。",
        focus: state.issuesInput
      };
    }

    for (i = 0; i < issues.length; i += 1) {
      if (issues[i].length > MAX_TEXT) {
        return {
          error: "困りごとの" + (i + 1) + "件目が長すぎます。1件" + MAX_TEXT + "文字までにしてください。",
          focus: state.issuesInput
        };
      }
    }

    return {
      data: {
        schema: SCHEMA_VERSION,
        kind: selectedKind(),
        title: clip(state.titleInput.value, MAX_TITLE),
        issues: issues.map(function (issue) {
          return clip(issue, MAX_TEXT);
        }),
        steps: steps,
        example: state.example
      }
    };
  }

  async function submit() {
    var result = readForm();

    if (result.error) {
      setError(result.error);
      result.focus.focus();
      return;
    }

    if (await addToScene([result.data], "図を作りました。図形・文字は自由に編集できます。")) {
      state.draft = result.data;
      state.dialog.close();
    }
  }

  function exampleData() {
    return EXAMPLES.map(function (example) {
      var data = normalizeData(example);

      data.example = true;
      return data;
    });
  }

  async function createExample() {
    if (await addToScene(exampleData(), "転入手続きの例（As-IsとTo-Be）を並べて作りました。")) {
      state.dialog.close();
    }
  }

  /*
   * Mermaid記法から作る（PR #365のレビューを受けて追加）
   *
   * Excalidraw標準の「Mermaid to Excalidraw」画面を、かんたん作成から直接開きます。
   * 入力欄の内容はExcalidrawがlocalStorageの次のキーに保存しています。
   * 一度も使っていないときだけ、業務フローの書き方の例を入れておきます。
   * 同梱の変換ではsubgraphを含むと図形ではなく1枚の画像になるため、
   * 例では担当を工程名の先頭に書きます。
   */
  var MERMAID_STORAGE_KEY = "mermaid-to-excalidraw";
  var MERMAID_SAMPLE = [
    "flowchart LR",
    "  A[住民：来庁して手続きを伝える] --> B[総合窓口：聞き取りながら入力する]",
    "  B --> C{関連する手続きがあるか}",
    "  C -->|ある| D[総合窓口：まとめて案内・受付する]",
    "  C -->|ない| E[バックヤード：住民記録へ反映する]",
    "  D --> E"
  ].join("\n");

  function stopWatchingMermaid() {
    if (state.stopMermaidWatch) {
      state.stopMermaidWatch();
      state.stopMermaidWatch = null;
    }
  }

  function discardMermaidDraft() {
    stopWatchingMermaid();
    state.resume = null;
  }

  /*
   * ファイルの読込みやサンプルへの置き換えで別の図になったら、前の案件の入力を残しません（Issue #526 FC-02）。
   * Mermaid切替用の控えに加えて、最後に図を作った表と、閉じたダイアログの入力欄も消します。
   * ファイル選択を取り消したときは読込み完了の通知が来ないため、入力はそのまま残ります。
   */
  function forgetPreviousCase() {
    discardMermaidDraft();
    state.draft = null;

    if (!state.dialog) {
      return;
    }

    // 読込み中に表を開いていた場合も、前の案件の入力から新しい図を作らないよう空にします。
    fillForm(null, state.dialog.open ? "別の図を読み込んだため、入力欄を空にしました。" : "");
  }

  function hasVisibleElements(elements) {
    return (elements || []).some(function (element) {
      return element && !element.isDeleted;
    });
  }

  /*
   * キャンバスに図形が1つもないかどうか。変更の通知を使えない場合の予備として、
   * 表を開くときにも確かめます。
   */
  function isSceneEmpty(api) {
    return !hasVisibleElements(api.getSceneElements());
  }

  /*
   * 図形があった状態から1つも無くなったら（「キャンバスのリセット」や全削除）、
   * 前の案件の表とMermaid切替用の控えを、その時点で捨てます（Issue #526 FC-02）。
   * リセットは読込み完了の通知を送らないため、Excalidrawの変更の通知で見ます。
   * 直後に新しい図形を描き始めても、前の表は戻りません。
   * 最初から空のキャンバスでMermaidを開いて戻る操作は、従来どおり控えを復元します。
   */
  function watchSceneEmptied() {
    var api = getApi();

    if (state.sceneWatched || !api || typeof api.onChange !== "function") {
      return;
    }

    state.sceneWatched = true;

    var hadElements = hasVisibleElements(api.getSceneElements());

    api.onChange(function (elements) {
      var hasElements = hasVisibleElements(elements);

      if (hadElements && !hasElements) {
        forgetPreviousCase();
      }

      hadElements = hasElements;
    });
  }

  function openMermaid() {
    var api = getApi();

    if (!api) {
      show("Excalidrawの読み込み中です。少し待ってから再度お試しください。");
      return;
    }

    try {
      if (window.localStorage.getItem(MERMAID_STORAGE_KEY) === null) {
        window.localStorage.setItem(MERMAID_STORAGE_KEY, JSON.stringify(MERMAID_SAMPLE));
      }
    } catch (error) {
      // 保存領域を使えなくても、Excalidraw標準の例で開きます。
    }

    var resume = snapshotForm();

    resume.closedSelection = null;
    state.resume = resume;
    stopWatchingMermaid();
    state.stopMermaidWatch = watchMermaidClose(api, function (ids) {
      resume.closedSelection = ids;
    }, function () {
      resume.closedSelection = null;
      state.stopMermaidWatch = null;
    });
    state.dialog.close();
    api.updateScene({ appState: { openDialog: { name: "ttd", tab: "mermaid" } } });
  }

  /* ---------------------------------------------------------
     業務フロー図メーカー（apps/flowanalysis）との受け渡し（Issue #344 統合試作）

     同じ共創アプリBOX内のlocalStorageだけを使い、外部へは送信しません。
     - 送るたびに受け渡し番号を作り、配置先ごと・番号ごとのキーに保存します。
     - 相手のアプリは「?handoff=番号」を付けて新しいタブで開き、
       番号が付いた起動だけが受け取ります。
     - 受け取った内容は、入力欄へ反映できた時点で消します。
     - 2分を超えたもの・壊れたものは使わず、起動時に掃除します。
     形式は作成用データ（schema 1）と同じで、
     apps/flowanalysis/flow-handoff.mjs と対応しています。
     --------------------------------------------------------- */

  var HANDOFF_PREFIX = "appbox.flowHandoff.v1:";
  var HANDOFF_MAX_AGE = 2 * 60 * 1000;
  var ANALYSIS_URL = "../flowanalysis/";

  // 同じオリジンに複数のAppBoxを置いても混ざらないよう、apps/ より上の配置先をキーに含めます。
  function handoffKey(id) {
    var path = window.location ? window.location.pathname : "/";

    return HANDOFF_PREFIX + path.replace(/apps\/[^/]+\/[^/]*$/, "") + ":" + id;
  }

  function writeHandoff(target, payload) {
    var id = window.crypto && typeof window.crypto.randomUUID === "function"
      ? window.crypto.randomUUID()
      : Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 12);

    try {
      window.localStorage.setItem(handoffKey(id), JSON.stringify({
        target: target,
        createdAt: Date.now(),
        payload: payload
      }));
      return id;
    } catch (error) {
      return null;
    }
  }

  function handoffIdFromUrl(search) {
    var match = /[?&]handoff=([A-Za-z0-9-]{8,64})(?:&|$)/.exec(search || "");

    return match ? match[1] : null;
  }

  function discardHandoff(id) {
    try {
      window.localStorage.removeItem(handoffKey(id));
    } catch (error) {
      // 消せなくても期限切れで使われなくなります。
    }
  }

  /*
   * 自分宛ての受け渡しを読みます（消しません）。
   * 見つからない・期限切れ・壊れた記録は null を返し、期限切れ・壊れた記録は消します。
   * 有効な別のアプリ宛ての記録は消さずに { otherTarget: true } を返します。
   * 区分（As-Is／To-Be）が分からないときは kindKnown を false にします。
   */
  function readHandoff(target, id, now) {
    var record;

    try {
      var text = window.localStorage.getItem(handoffKey(id));

      if (!text) {
        return null;
      }

      record = JSON.parse(text);
    } catch (error) {
      discardHandoff(id);
      return null;
    }

    // 宛先のない記録は壊れたものとして扱い、期限切れと同じく消します。
    if (!record || typeof record !== "object" || typeof record.target !== "string" || !record.target) {
      discardHandoff(id);
      return null;
    }

    var age = (now || Date.now()) - Number(record.createdAt);

    if (!(age >= 0 && age <= HANDOFF_MAX_AGE)) {
      discardHandoff(id);
      return null;
    }

    // 有効な別のアプリ宛ての受け渡しは、本来の受取画面で使えるよう消さずに残します（Issue #526 FC-05）。
    if (record.target !== target) {
      return { otherTarget: true };
    }

    var data = normalizeData(record.payload);
    var kind = record.payload && record.payload.kind;

    return {
      data: data,
      invalid: !data,
      oversized: !data && exceedsRawLimits(record.payload),
      kindKnown: kind === "asis" || kind === "tobe"
    };
  }

  function pruneHandoffs(now) {
    try {
      var keys = [];
      var i;

      for (i = 0; i < window.localStorage.length; i += 1) {
        var key = window.localStorage.key(i);

        if (key && key.indexOf(HANDOFF_PREFIX) === 0) {
          keys.push(key);
        }
      }

      keys.forEach(function (storedKey) {
        var expired = true;

        try {
          var record = JSON.parse(window.localStorage.getItem(storedKey));
          var age = (now || Date.now()) - Number(record && record.createdAt);

          expired = !(age >= 0 && age <= HANDOFF_MAX_AGE);
        } catch (error) {
          expired = true;
        }

        if (expired) {
          window.localStorage.removeItem(storedKey);
        }
      });
    } catch (error) {
      // 保存領域を使えない環境では何もしません。
    }
  }

  // 受け取りが終わったら、再読み込みで二重に受け取らないようURLから番号を外します。
  function finishHandoff(id) {
    discardHandoff(id);
    removeHandoffFromUrl();
  }

  // 自分宛てでない番号は、記録を残したままURLからだけ外します。
  function removeHandoffFromUrl() {
    try {
      var url = new URL(window.location.href);

      url.searchParams.delete("handoff");
      window.history.replaceState(null, "", url);
    } catch (error) {
      // URLを書き換えられなくても、受け渡しの記録の扱い（消す・残す）は変わりません。
    }
  }

  /*
   * 業務フロー図メーカーが同じAppBox内にあるときだけ、導線を表示します。
   * 公開版など、分析アプリを置いていない配置先では表示しません。
   */
  function checkAnalysisAvailable() {
    if (typeof window.fetch !== "function") {
      return;
    }

    window.fetch(ANALYSIS_URL + "index.html", { method: "HEAD", cache: "no-store" })
      .then(function (response) {
        if (response.ok) {
          state.analysisAvailable = true;
          document.querySelectorAll("[data-easy-analysis]").forEach(function (node) {
            node.hidden = false;
          });
        }
      })
      .catch(function () {
        state.analysisAvailable = false;
      });
  }

  function sendToAnalysis() {
    var result = readForm();

    if (result.error) {
      setError(result.error);
      result.focus.focus();
      return;
    }

    state.draft = result.data;

    var id = writeHandoff("flowanalysis", result.data);

    if (!id) {
      setError("このブラウザでは受け渡しができませんでした（ブラウザの保存領域を使えません）。");
      return;
    }

    // noopener のため、開けたかどうかは分かりません。受け取りは相手のアプリが行います。
    window.open(ANALYSIS_URL + "?handoff=" + encodeURIComponent(id), "_blank", "noopener");
    state.dialog.close();
    show("業務フロー図メーカーを新しいタブで開きます。開かないときは、ブラウザのポップアップの設定を確認してください（受け渡しは2分間有効です）。", 8000);
  }

  /*
   * 業務フロー図メーカーから渡された工程は、作図の準備ができてから入力欄へ読み込みます。
   * 図はすぐに作らず、区分や担当を確かめてから「図を作る」を押してもらいます。
   * 準備ができなかったときは受け取った内容を残し、再読み込みで再試行できます。
   */
  function receiveFromAnalysis(id) {
    var waited = 0;

    function attempt() {
      if (!getApi()) {
        waited += 200;

        if (waited < 15000) {
          window.setTimeout(attempt, 200);
        } else {
          show("作図の準備ができませんでした。ページを再読み込みすると、受け取った工程をもう一度読み込みます（2分間有効）。（E-EASY-04）", 10000);
        }

        return;
      }

      var incoming = readHandoff("flowchart", id);

      if (!state.dialog) {
        buildDialog();
      }

      if (incoming && incoming.otherTarget) {
        removeHandoffFromUrl();
        show("このアプリ宛ての受け渡しではありません。受け渡しを始めたアプリの案内に従って開き直してください。", 8000);
        return;
      }

      if (!incoming) {
        finishHandoff(id);
        show("受け取る内容が見つかりませんでした。2分を過ぎたか、すでに受け取り済みです。", 8000);
        return;
      }

      if (incoming.data) {
        fillForm(
          incoming.data,
          "業務フロー図メーカーから受け取った工程です。分岐は主な流れだけで、時間・人数は含まれません。" +
            (incoming.kindKnown ? "区分と担当を確かめてから" : "区分（To-Be／As-Is）を選び、担当を確かめてから") +
            "「図を作る」を押してください。",
          !incoming.kindKnown
        );
      } else {
        fillForm(null, "");
        setError(incoming.oversized
          ? "業務フロー図メーカーから受け取った内容は、工程・困りごとの件数や文字数が多すぎるため読み込みませんでした。（E-EASY-03）"
          : "業務フロー図メーカーから受け取った内容を読み込めませんでした。（E-EASY-03）");
      }

      finishHandoff(id);

      if (!state.dialog.open) {
        state.dialog.showModal();
      }
    }

    attempt();
  }

  function buildDialog() {
    var dialog = el("dialog", "easy-flow-dialog");
    var heading = el("h2", "easy-flow-dialog__title", "かんたん作成");
    var lead = el("p", "easy-flow-dialog__lead", "工程名と担当を入れるだけで、担当ごとのレーンに分かれたフロー図を作ります。まずは「目指す姿（To-Be）」から描いてみてください。");
    var source = el("p", "easy-flow-dialog__source");
    var kindGroup = el("fieldset", "easy-flow-kind");
    var kindLegend = el("legend", "easy-flow-field__label", "区分");
    var titleField = el("div", "easy-flow-field");
    var titleLabel = el("label", "easy-flow-field__label", "タイトル（任意）");
    var title = el("input", "appbox-input");
    var issuesField = el("div", "easy-flow-field");
    var issuesLabel = el("label", "easy-flow-field__label");
    var issues = el("textarea", "appbox-textarea easy-flow-issues");
    var stepsGroup = el("fieldset", "easy-flow-steps");
    var stepsLegend = el("legend", "easy-flow-field__label", "工程（上から順につながります）");
    var rows = el("ol", "easy-flow-rows");
    var lanes = el("datalist");
    var note = el("p", "easy-flow-dialog__note", "作った図は自由に編集できます。図を直しても、ここで入力した内容には反映されません。もう一度「図を作る」と、元の図は残したまま、新しい図を右側に追加します。");
    var error = el("p", "easy-flow-dialog__error");
    var footer = el("div", "easy-flow-dialog__footer");
    var exampleArea = el("div", "easy-flow-dialog__example");
    var mainActions = el("div", "easy-flow-dialog__actions");

    dialog.id = "easy-flow-dialog";
    heading.id = "easy-flow-dialog-title";
    lead.id = "easy-flow-dialog-lead";
    dialog.setAttribute("aria-labelledby", heading.id);
    dialog.setAttribute("aria-describedby", lead.id);

    /*
     * Excalidrawは文書全体でキー操作を受け取るため、ダイアログ内の
     * キー操作を外へ伝えません。Escで閉じる標準動作も、ここで守ります。
     */
    dialog.addEventListener("keydown", function (event) {
      event.stopPropagation();
    });

    source.setAttribute("role", "status");
    source.hidden = true;

    kindGroup.appendChild(kindLegend);
    [["tobe", KINDS.tobe.label], ["asis", KINDS.asis.label]].forEach(function (pair) {
      var label = el("label", "appbox-radio easy-flow-kind__option");
      var input = el("input");

      input.type = "radio";
      input.name = "easy-flow-kind";
      input.value = pair[0];
      input.addEventListener("change", updateKindLabels);
      label.appendChild(input);
      label.appendChild(document.createTextNode(pair[1]));
      kindGroup.appendChild(label);
    });

    title.id = "easy-flow-title";
    title.type = "text";
    title.maxLength = MAX_TITLE;
    title.placeholder = "例：転入手続き";
    titleLabel.htmlFor = title.id;
    titleField.appendChild(titleLabel);
    titleField.appendChild(title);

    issues.id = "easy-flow-issues";
    issues.rows = 3;
    issues.placeholder = "例：同じ内容を何度も書く\n例：窓口を移動する";
    issuesLabel.htmlFor = issues.id;
    issuesField.appendChild(issuesLabel);
    issuesField.appendChild(issues);

    lanes.id = "easy-flow-lanes";
    stepsGroup.appendChild(stepsLegend);
    stepsGroup.appendChild(rows);
    stepsGroup.appendChild(lanes);
    stepsGroup.appendChild(button("＋ 工程を追加", "appbox-button appbox-button--secondary easy-flow-add", function () { addRow(null, true); }));

    error.setAttribute("role", "alert");
    error.hidden = true;

    exampleArea.appendChild(button("例：転入手続き（As-Is・To-Be）を並べて作る", "appbox-button appbox-button--secondary", createExample));
    exampleArea.appendChild(button("業務フロー図メーカーで試算する", "appbox-button appbox-button--secondary", sendToAnalysis));
    exampleArea.lastChild.setAttribute("aria-describedby", "easy-flow-analysis-hint");
    exampleArea.lastChild.setAttribute("data-easy-analysis", "");
    exampleArea.lastChild.hidden = !state.analysisAvailable;
    exampleArea.appendChild(el("p", "easy-flow-dialog__hint", "入力した工程と担当を「業務フロー図メーカー」へ渡します。時間や人数を入れて、業務の負担や改善効果を試算できます（新しいタブで開きます）。"));
    exampleArea.lastChild.id = "easy-flow-analysis-hint";
    exampleArea.lastChild.setAttribute("data-easy-analysis", "");
    exampleArea.lastChild.hidden = !state.analysisAvailable;
    mainActions.appendChild(button("キャンセル", "appbox-button appbox-button--secondary", function () { dialog.close(); }));
    mainActions.appendChild(button("図を作る", "appbox-button appbox-button--primary", submit));
    footer.appendChild(exampleArea);
    footer.appendChild(mainActions);

    var mermaid = el("p", "easy-flow-dialog__mermaid");

    mermaid.appendChild(document.createTextNode("Mermaid記法で書きたいときは："));
    mermaid.appendChild(button("Mermaidで書く", "appbox-button appbox-button--secondary", openMermaid));
    mermaid.lastChild.setAttribute("aria-describedby", "easy-flow-mermaid-hint");
    mermaid.appendChild(el("span", "easy-flow-dialog__hint", "記法から図を作るExcalidrawの画面（英語表示）を開きます。"));
    mermaid.lastChild.id = "easy-flow-mermaid-hint";

    dialog.appendChild(heading);
    dialog.appendChild(lead);
    dialog.appendChild(mermaid);
    dialog.appendChild(source);
    dialog.appendChild(kindGroup);
    dialog.appendChild(titleField);
    dialog.appendChild(issuesField);
    dialog.appendChild(stepsGroup);
    dialog.appendChild(note);
    dialog.appendChild(error);
    dialog.appendChild(footer);

    state.dialog = dialog;
    state.rows = rows;
    state.lanesList = lanes;
    state.errorBox = error;
    state.sourceBox = source;
    state.titleInput = title;
    state.issuesInput = issues;
    state.issuesLabel = issuesLabel;

    document.body.appendChild(dialog);
  }

  function open() {
    var api = getApi();

    if (!api) {
      show("Excalidrawの読み込み中です。少し待ってから再度お試しください。");
      return;
    }

    if (!state.dialog) {
      buildDialog();
    }

    var selected = null;

    stopWatchingMermaid();

    try {
      /*
       * Mermaidを閉じた時点の選択のままなら、図を選び直していないとみなします。
       */
      selected = state.resume &&
        typeof api.getAppState === "function" &&
        isUntouchedSelection(state.resume, api.getAppState())
        ? null
        : findSelectedData(api);
    } catch (error) {
      console.warn("easy-create read failed", error);
      selected = { invalid: true };
    }

    var resume = pickResume(state.resume, selected);

    state.resume = null;

    if (resume) {
      restoreForm(resume);
      state.dialog.showModal();
      return;
    }

    if (selected && selected.data) {
      fillForm(
        selected.data,
        "選択中の図「" + selected.frameName + "」の作成用データを開いています。図を作ると、元の図は残したまま新しい図を追加します。"
      );
      state.formFrame = { id: selected.frameId, name: selected.frameName };
    } else {
      /*
       * 図形がすべて無くなった後は、前の案件の表を開かずに捨てます（Issue #526 FC-02）。
       * 通常は watchSceneEmptied() が無くなった時点で捨てるため、ここは変更の通知を
       * 使えない場合の予備です。空のキャンバスから試算へ送った表は、通知を使えるなら残します。
       */
      if (state.draft && !state.sceneWatched && isSceneEmpty(api)) {
        state.draft = null;
      }

      fillForm(selected && selected.invalid ? null : state.draft, "");
    }

    /*
     * モーダル外の通知は背面に隠れるため、ダイアログ内のエラー欄に表示します。
     */
    if (selected && selected.invalid) {
      setError(selected.oversized
        ? "選択中の図の作成用データは、工程・困りごとの件数や文字数が多すぎるため読み込みませんでした。入力欄は空の状態で開いています。（E-EASY-02）"
        : "選択中の図の作成用データを読み込めませんでした。入力欄は空の状態で開いています。（E-EASY-02）");
    }

    state.dialog.showModal();
  }

  /* ---------------------------------------------------------
     ヘッダーへの設置
     --------------------------------------------------------- */

  function mount() {
    var header = document.querySelector(".flow-header");

    watchSceneEmptied();

    if (!header || header.querySelector(":scope > .oyakudachi-easy")) {
      return;
    }

    var wrapper = el("div", "oyakudachi-easy");
    var trigger = button("かんたん作成", "oyakudachi-easy__button", open);
    var sub = el("span", "oyakudachi-easy__sub");
    var hint = el("span", "oyakudachi-easy__hint", "表から To-Be を描く");
    var link = el("a", "oyakudachi-easy__link", "業務フロー図メーカーを開く");

    trigger.setAttribute("aria-haspopup", "dialog");
    trigger.setAttribute("aria-describedby", "oyakudachi-easy-hint");
    hint.id = "oyakudachi-easy-hint";
    link.href = ANALYSIS_URL;
    link.target = "_blank";
    link.rel = "noopener";
    link.setAttribute("aria-label", "業務フロー図メーカーを開く（新しいタブで開きます）");
    link.setAttribute("data-easy-analysis", "");
    link.hidden = !state.analysisAvailable;
    sub.appendChild(hint);
    sub.appendChild(link);
    wrapper.appendChild(trigger);
    wrapper.appendChild(sub);
    header.appendChild(wrapper);
  }

  /*
   * 挙動テスト（tests/easy-create.test.cjs）がNodeのvmで読み込むときだけ、
   * DOMに依存しない関数を渡します。ブラウザには公開しません。
   */
  if (typeof module === "object" && module && module.exports) {
    module.exports = {
      normalizeData: normalizeData,
      exceedsRawLimits: exceedsRawLimits,
      findSelectedData: findSelectedData,
      clip: clip,
      wrap: wrap,
      nextOrigin: nextOrigin,
      pickResume: pickResume,
      selectionIds: selectionIds,
      watchMermaidClose: watchMermaidClose,
      isUntouchedSelection: isUntouchedSelection,
      buildFrame: function (data, x, y) {
        resetIds();
        return buildFrame(data, x, y);
      },
      examples: exampleData,
      writeHandoff: writeHandoff,
      readHandoff: readHandoff,
      discardHandoff: discardHandoff,
      pruneHandoffs: pruneHandoffs,
      handoffIdFromUrl: handoffIdFromUrl
    };
    return;
  }

  /*
   * Mermaid等の機能を初めて使うとき、Excalidrawのbundleは本体CSSを「?v=」なしの
   * 別URLでもう一度読み込み、AppBoxの調整（flow-app.css等）より後ろに置きます。
   * そのままではヘッダーの表示が崩れるため、同じファイルの2つ目は読込み完了後に
   * 無効にします（取り除くと、bundleが読込み完了を待ち続けて機能が動きません）。
   */
  function guardDuplicateBundleCss() {
    var base = document.querySelector('link[rel="stylesheet"][href^="./assets/index-"]');

    if (!base || typeof MutationObserver !== "function") {
      return;
    }

    var fileName = base.getAttribute("href").split("?")[0].split("/").pop();

    new MutationObserver(function (records) {
      records.forEach(function (record) {
        record.addedNodes.forEach(function (node) {
          if (node.nodeName !== "LINK" || node.rel !== "stylesheet" || node === base) {
            return;
          }

          if ((node.getAttribute("href") || "").split("?")[0].split("/").pop() !== fileName) {
            return;
          }

          node.addEventListener("load", function () {
            node.disabled = true;
          }, { once: true });
        });
      });
    }).observe(document.head, { childList: true });
  }

  function start() {
    guardDuplicateBundleCss();
    window.addEventListener(SCENE_LOADED_EVENT, forgetPreviousCase);
    mount();
    pruneHandoffs();
    checkAnalysisAvailable();

    var handoffId = handoffIdFromUrl(window.location.search);

    if (handoffId) {
      receiveFromAnalysis(handoffId);
    }

    new MutationObserver(mount).observe(document.documentElement, {
      childList: true,
      subtree: true
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
