/*
 * コミュニケーション支援ボード作成: テンプレート、共通項目及び項目の候補。
 * 文言は手続の入口（用件の確認）に絞っています。英語は確認を受けて更新します。
 * ふりがなは漢字を含む文言にだけ付け、ひらがな・カタカナだけの文言では空にします。
 */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.AppBoxCommBoardTemplates = api;
})(typeof window !== "undefined" ? window : null, function () {
  "use strict";

  function t(ja, kana, en, size) {
    var item = { ja: ja, kana: kana, en: en };
    if (size) item.size = size;
    return item;
  }

  function withSymbol(item, symbol) {
    item.symbol = symbol;
    return item;
  }

  var ANSWERS = {
    heading: t("お返事", "おへんじ", "Answers"),
    color: "gray",
    items: [
      t("はい", "", "Yes"),
      t("いいえ", "", "No"),
      t("わからない", "", "I don't understand"),
      t("書いてください", "かいてください", "Please write it down"),
    ],
  };

  var STAFF = {
    heading: t("職員から", "しょくいんから", "From the staff"),
    color: "purple",
    items: [
      t("お待ちください", "おまちください", "Please wait a moment"),
      t("手続きは終わりです", "てつづきはおわりです", "Your procedure is complete"),
      t("次の窓口へご案内します", "つぎのまどぐちへごあんないします", "I will take you to the next counter"),
    ],
  };

  var NUMBERS = {
    heading: t("数字", "すうじ", "Numbers"),
    color: "gray",
    items: ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"].map(function (n) {
      return t(n, "", "", "s");
    }),
  };

  var ID_DOCUMENTS = {
    heading: t("本人確認書類をお持ちですか？", "ほんにんかくにんしょるいをおもちですか？", "Do you have an ID document?"),
    color: "yellow",
    items: [
      t("マイナンバーカード", "", "My Number Card"),
      t("運転免許証", "うんてんめんきょしょう", "Driver's license"),
      t("在留カード", "ざいりゅうカード", "Residence card"),
      t("パスポート", "", "Passport"),
      t("持っていない", "もっていない", "I don't have one"),
    ],
  };

  // ---- 1ページを占める共通項目（#452） ----

  // ひらがな表は、字を直せない表の区分です。字と配置は下の tables に持ち、保存ファイルには種類名だけを書きます。
  var HIRAGANA_TABLE = {
    type: "table",
    table: "hiragana-1",
    heading: t("ひらがな", "", "Hiragana"),
    color: "gray",
  };

  // アルファベット・数字の札は、ふりがなと英語を付けません。
  var ALPHABET = {
    heading: t("アルファベット", "", "Alphabet"),
    color: "blue",
    items: "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("").map(function (letter) {
      return t(letter, "", "");
    }),
  };

  // 5列のページで、元号と西暦／0〜4／5〜9／年・月・日の4行に並ぶ順です。
  var DATE_PARTS = {
    heading: t("年月日（年→月→日の順に）", "ねんがっぴ（ねん→がつ→にちのじゅんに）", "Date (point: year → month → day)"),
    color: "green",
    items: [
      t("令和", "れいわ", "Reiwa"),
      t("平成", "へいせい", "Heisei"),
      t("昭和", "しょうわ", "Showa"),
      t("大正", "たいしょう", "Taisho"),
      t("西暦", "せいれき", "A.D."),
    ].concat(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"].map(function (n) {
      return t(n, "", "");
    })).concat([
      t("年", "ねん", "Year"),
      t("月", "がつ", "Month"),
      t("日", "にち", "Day"),
    ]),
  };

  // ---- 図解（#452） ----
  // 図解は、絵記号を直せず、文字はすべて直せる区分です。絵記号と配置はアプリ側（symbols/ と app.css）に持ち、
  // 保存ファイルには種類名と文字だけを書きます。文字は枠ごとに、用語（ja）・ふりがな（kana）・やさしい説明（desc）・英語（en）です。
  // ふりがなは用語にだけ付け、やさしい説明は漢字を少なくした文にして、ふりがなを付けません（Geminiの指摘G33）。
  // 「○○市」は、利用する組織が直す文字です（残ったままでは印刷できません）。
  function d(ja, kana, desc, en) {
    return { ja: ja, kana: kana, desc: desc, en: en };
  }

  var diagrams = {
    "moving-1": {
      name: "引っ越しの図解",
      heading: t("どの引っ越しですか？", "どのひっこしですか？", "Which kind of move?"),
      color: "yellow",
      texts: {
        out: d("転出", "てんしゅつ", "○○市から、ほかの市区町村や海外へひっこす", "Move out (to another municipality or abroad)"),
        within: d("転居", "てんきょ", "○○市の中で、ひっこす", "Change of address within the municipality"),
        "in": d("転入", "てんにゅう", "ほかの市区町村や海外から、○○市へひっこす", "Move in (from another municipality or from abroad)"),
      },
      // 枠ごとの絵の内容です。設定欄で、絵を見られない人にも伝えます（G26）。
      pictures: {
        out: "市区町村の中の点線の家（前の住所）から、市区町村の外の実線の家（新しい住所）へ矢印",
        within: "市区町村の中の点線の家（前の住所）から、同じ市区町村の中の実線の家（新しい住所）へ矢印",
        "in": "市区町村の外の点線の家（前の住所）から、市区町村の中の実線の家（新しい住所）へ矢印",
      },
    },
    "juminhyo-1": {
      name: "住民票の写しの図解",
      heading: t("住民票の写し", "じゅうみんひょうのうつし", "Certificate of residence (Juminhyo)"),
      color: "blue",
      texts: {
        who: d("だれの分ですか？", "だれのぶんですか？", "", "Whose information?"),
        all: d("世帯全員", "せたいぜんいん", "いっしょに住民登録している人、全員", "Everyone in the household"),
        part: d("世帯の一部", "せたいのいちぶ", "自分だけ、または一部の人", "Only some people (e.g. just me)"),
        contents: d("載せる内容", "のせるないよう", "", "Information to include"),
        honseki: d("本籍・筆頭者", "ほんせき・ひっとうしゃ", "戸籍がある場所と、戸籍のはじめに書かれた人", "Registered domicile and head of the family register"),
        setainushi: d("世帯主・続柄", "せたいぬし・つづきがら", "世帯の代表の人と、その人から見た関係", "Head of household and relationship"),
        mynumber: d("マイナンバー", "", "12けたの個人番号", "My Number (Individual Number)"),
        include: d("載せる", "のせる", "", "Include"),
        exclude: d("載せない", "のせない", "", "Do not include"),
      },
      pictures: {
        all: "家の中の4人を、全員まとめて囲む",
        part: "家の中の4人のうち、1人だけを囲む",
        honseki: "書類と、場所を示す印",
        setainushi: "3人を線で結び、世帯主の人に星",
        mynumber: "カードに12個の四角",
      },
    },
    "koseki-1": {
      name: "戸籍証明書の図解",
      heading: t("戸籍証明書", "こせきしょうめいしょ", "Family register certificate (Koseki)"),
      color: "green",
      texts: {
        all: d("戸籍謄本（全部事項証明）", "こせきとうほん（ぜんぶじこうしょうめい）", "戸籍にのっている全員の分", "Family register: all members (Koseki Tohon)"),
        one: d("戸籍抄本（個人事項証明）", "こせきしょうほん（こじんじこうしょうめい）", "戸籍にのっている人のうち、えらんだ人の分", "Family register: selected person(s) (Koseki Shohon)"),
      },
      pictures: {
        all: "綴じた書類の中の3人を、全員まとめて囲む",
        one: "綴じた書類の中の3人のうち、1人だけを囲む",
      },
    },
  };

  function diagramSection(name) {
    var def = diagrams[name];
    return { type: "diagram", diagram: name, heading: def.heading, color: def.color, texts: def.texts };
  }

  /*
   * 表の字と配置です。種類名の中身は変えません（変えるときは新しい種類名を足します）。
   * col は右から数えた列（1〜10）、row は上から数えた行（1〜7）です。cells は、あいうえお順に並べます。
   * 配置は、庁内で使っている既存の文字盤の並べ方を参考にしています（文言・絵は写していません）。
   */
  function hiraganaCells() {
    var columns = [
      ["あ", "い", "う", "え", "お"],
      ["か", "き", "く", "け", "こ"],
      ["さ", "し", "す", "せ", "そ"],
      ["た", "ち", "つ", "て", "と"],
      ["な", "に", "ぬ", "ね", "の"],
      ["は", "ひ", "ふ", "へ", "ほ"],
      ["ま", "み", "む", "め", "も"],
      ["や", "", "ゆ", "", "よ"],
      ["ら", "り", "る", "れ", "ろ"],
      ["わ", "", "を", "", "ん"],
    ];
    var cells = [];
    columns.forEach(function (column, c) {
      column.forEach(function (char, r) {
        if (char) cells.push({ char: char, col: c + 1, row: r + 1, group: "seion" });
      });
    });
    ["゛", "゜", "ー"].forEach(function (char, c) {
      cells.push({ char: char, col: c + 1, row: 6, group: "marks" });
    });
    ["ぁ", "ぃ", "ぅ", "ぇ", "ぉ", "っ", "ゃ", "ゅ", "ょ"].forEach(function (char, c) {
      cells.push({ char: char, col: c + 1, row: 7, group: "small" });
    });
    return cells;
  }

  var tables = {
    "hiragana-1": {
      name: "ひらがな表",
      // 読み上げでは、表全体をこの名前で伝え、字を1字ずつは読ませません。
      summary: "清音46字、濁点・半濁点・のばす音、小さい字9字",
      cells: hiraganaCells(),
      // 小さい字の行に添える札（枠のない文字）です。
      labels: [{ text: "小さい字", col: 10, row: 7 }],
    },
  };

  function commonPages() {
    return [
      { columns: 3, sections: [ANSWERS, STAFF] },
      { columns: 5, sections: [NUMBERS] },
    ];
  }

  var templates = [
    {
      id: "juki",
      name: "住民記録・戸籍窓口用",
      description: "引っ越し・出生・婚姻・死亡などの用件と、外国人住民の来日歴・カードの持ち方を確認します。",
      title: "住民記録・戸籍窓口",
      pages: [
        {
          columns: 3,
          sections: [
            {
              heading: t("どんなご用件ですか？", "どんなごようけんですか？", "How can we help you?"),
              color: "yellow",
              items: [
                t("引っ越し（転入・転出・転居）", "ひっこし（てんにゅう・てんしゅつ・てんきょ）", "Moving (into, out of, or within the city)"),
                t("子どもが生まれた", "こどもがうまれた", "A baby was born"),
                t("結婚・離婚", "けっこん・りこん", "Marriage / Divorce"),
                t("家族が亡くなった", "かぞくがなくなった", "A family member passed away"),
                t("印鑑登録", "いんかんとうろく", "Seal registration"),
                t("マイナンバーカード", "", "My Number Card"),
              ],
            },
          ],
        },
        {
          columns: 2,
          sections: [
            {
              heading: t("日本に住むのは、はじめてですか？", "にほんにすむのは、はじめてですか？", "Is this your first time living in Japan?"),
              color: "blue",
              items: [
                t("はじめて", "", "This is my first time"),
                t("前にも住んだことがある", "まえにもすんだことがある", "I have lived in Japan before"),
              ],
            },
            {
              heading: t("在留カードとマイナンバーカード", "ざいりゅうカードとマイナンバーカード", "Residence card and My Number Card"),
              color: "green",
              items: [
                // カードの輪郭の絵記号を付けます。券面は同梱しません（見せたい組織は「画像を取り込む」で入れます）。
                withSymbol(t("2枚で持つ", "にまいでもつ", "Keep two separate cards"), "card-two"),
                withSymbol(t("1枚にまとめる（特定在留カード等）", "いちまいにまとめる（とくていざいりゅうカードとう）",
                  "Combine into one card (Specified Residence Card / Specified Special Permanent Resident Certificate)"), "card-one"),
              ],
            },
          ],
        },
        {
          columns: 3,
          sections: [
            // 引っ越しのときに、職員が世帯を確かめる札です（図解にはしません。#452）。答えは「お返事」で受けます。
            {
              heading: t("世帯の確認", "せたいのかくにん", "About your household"),
              color: "purple",
              items: [
                t("生活費は別々ですか？", "せいかつひはべつべつですか？", "Do you pay living expenses separately?"),
                t("世帯主はだれですか？", "せたいぬしはだれですか？", "Who is the head of the household?"),
              ],
            },
            {
              heading: t("世帯主は", "せたいぬしは", "The head of the household is"),
              color: "blue",
              items: [
                t("自分", "じぶん", "Myself"),
                t("家族", "かぞく", "Family member"),
                t("ほかの人", "ほかのひと", "Someone else"),
              ],
            },
          ],
        },
      ].concat(commonPages()),
    },
    {
      id: "shomei",
      name: "証明書発行窓口用",
      description: "必要な証明書の種類・だれの証明書か・通数・本人確認書類・使い道を確認します。",
      title: "証明書発行窓口",
      pages: [
        {
          columns: 4,
          sections: [
            {
              heading: t("どの証明書が必要ですか？", "どのしょうめいしょがひつようですか？", "Which certificate do you need?"),
              color: "yellow",
              items: [
                t("住民票の写し", "じゅうみんひょうのうつし", "Certificate of residence (Juminhyo)"),
                t("戸籍証明書（謄本・抄本）", "こせきしょうめいしょ（とうほん・しょうほん）", "Family register certificate (Koseki)"),
                t("印鑑登録証明書", "いんかんとうろくしょうめいしょ", "Seal registration certificate"),
              ],
            },
            {
              heading: t("だれの証明書ですか？", "だれのしょうめいしょですか？", "Whose certificate is it?"),
              color: "blue",
              items: [
                t("自分", "じぶん", "Myself"),
                t("家族", "かぞく", "Family member"),
                t("ほかの人", "ほかのひと", "Someone else"),
              ],
            },
            {
              heading: t("何通必要ですか？", "なんつうひつようですか？", "How many copies do you need?"),
              color: "green",
              items: [
                t("1通", "いっつう", "1 copy", "s"),
                t("2通", "につう", "2 copies", "s"),
                t("3通", "さんつう", "3 copies", "s"),
                t("4通以上", "よんつういじょう", "4 or more", "s"),
              ],
            },
          ],
        },
        {
          columns: 4,
          sections: [
            ID_DOCUMENTS,
            {
              heading: t("何に使いますか？", "なににつかいますか？", "What will you use it for?"),
              color: "blue",
              items: [
                t("仕事", "しごと", "Work"),
                t("学校", "がっこう", "School"),
                t("銀行・保険", "ぎんこう・ほけん", "Bank / Insurance"),
                t("車・運転免許", "くるま・うんてんめんきょ", "Car / Driver's license"),
                t("相続", "そうぞく", "Inheritance"),
                t("その他", "そのた", "Other"),
              ],
            },
          ],
        },
        {
          columns: 2,
          sections: [
            // 外国籍の人の住民票に載せる内容です。日本国籍の人と共通の内容は、住民票の写しの図解にあります（#452）。
            {
              heading: t("住民票に載せる内容（外国籍の人）", "じゅうみんひょうにのせるないよう（がいこくせきのひと）", "Information on the certificate of residence (foreign residents)"),
              color: "green",
              items: [
                t("通称の履歴（いまの通称は、いつも載ります）", "つうしょうのりれき（いまのつうしょうは、いつものります）", "History of registered aliases (your current alias is always shown)"),
                t("在留資格・在留期間など", "ざいりゅうしかく・ざいりゅうきかんなど", "Status of residence, period of stay, etc."),
                t("国籍・地域", "こくせき・ちいき", "Nationality / Region"),
                t("在留カード・特別永住者証明書の番号", "ざいりゅうカード・とくべつえいじゅうしゃしょうめいしょのばんごう", "Residence card / Special Permanent Resident Certificate number"),
              ],
            },
          ],
        },
      ].concat(commonPages()),
    },
    {
      id: "nenkin",
      name: "国民年金窓口用",
      description: "加入・切り替え・免除・受給など、国民年金の用件を確認します。",
      title: "国民年金窓口",
      pages: [
        {
          columns: 3,
          sections: [
            {
              heading: t("国民年金のご用件は何ですか？", "こくみんねんきんのごようけんはなんですか？", "What do you need for the National Pension?"),
              color: "yellow",
              items: [
                t("加入したい", "かにゅうしたい", "I want to enroll"),
                t("会社を辞めた（切り替え）", "かいしゃをやめた（きりかえ）", "I left my job (switching to the National Pension)"),
                t("海外から転入してきた", "かいがいからてんにゅうしてきた", "I moved here from abroad"),
                t("学生です", "がくせいです", "I am a student"),
                t("保険料が払えない（免除）", "ほけんりょうがはらえない（めんじょ）", "I can't pay the contributions (exemption)"),
                t("年金を受け取りたい", "ねんきんをうけとりたい", "I want to claim a pension"),
                t("住所・名前が変わった", "じゅうしょ・なまえがかわった", "My address or name has changed"),
                t("家族が亡くなった", "かぞくがなくなった", "A family member passed away"),
              ],
            },
          ],
        },
      ].concat(commonPages()),
    },
    {
      id: "blank",
      name: "汎用",
      description: "用件の区分だけを用意した、自由に作るためのテンプレートです。",
      title: "窓口用ボード",
      pages: [
        {
          columns: 3,
          sections: [
            {
              heading: t("どんなご用件ですか？", "どんなごようけんですか？", "How can we help you?"),
              color: "yellow",
              items: [t("新しい項目", "あたらしいこうもく", "")],
            },
          ],
        },
      ].concat(commonPages()),
    },
  ];

  var commonSets = [
    { id: "answers", name: "お返事（はい・いいえ等）", section: ANSWERS },
    { id: "staff", name: "職員から（お待ちください等）", section: STAFF },
    { id: "numbers", name: "数字（0〜9）", section: NUMBERS },
    { id: "id-documents", name: "本人確認書類", section: ID_DOCUMENTS },
    // 以下の3つは、今のページの直後に新しいページを足して置きます（ownPage）。
    { id: "hiragana", name: "ひらがな表（1ページ・字は直せません）", section: HIRAGANA_TABLE, ownPage: true, columns: 3 },
    { id: "alphabet", name: "アルファベット（A〜Z・1ページ）", section: ALPHABET, ownPage: true, columns: 5 },
    { id: "date", name: "年月日（和暦・西暦・1ページ）", section: DATE_PARTS, ownPage: true, columns: 5 },
    // 図解も、今のページの直後に新しいページを足して置きます（#452）。
    { id: "diagram-moving", name: "図解：引っ越し（転出・転居・転入。1ページ）", section: diagramSection("moving-1"), ownPage: true, columns: 3 },
    { id: "diagram-juminhyo", name: "図解：住民票の写し（だれの分か・載せる内容。1ページ）", section: diagramSection("juminhyo-1"), ownPage: true, columns: 3 },
    { id: "diagram-koseki", name: "図解：戸籍証明書（謄本・抄本。1ページ）", section: diagramSection("koseki-1"), ownPage: true, columns: 3 },
  ];

  // 項目の候補は、テンプレートと共通項目に含まれる項目を、重複を除いて並べます。
  function buildCandidates() {
    var seen = Object.create(null);
    var groups = [];
    function addGroup(name, sections) {
      var items = [];
      sections.forEach(function (section) {
        section.items.forEach(function (item) {
          if (seen[item.ja]) return;
          seen[item.ja] = true;
          items.push(item);
        });
      });
      if (items.length) groups.push({ name: name, items: items });
    }
    // 1ページを占める共通項目（ひらがな表・アルファベット・年月日）の札は、候補の一覧を埋めないよう候補に入れません。
    commonSets.forEach(function (set) {
      if (!set.ownPage) addGroup(set.name, [set.section]);
    });
    templates.forEach(function (template) {
      if (template.id === "blank") return;
      var sections = [];
      template.pages.forEach(function (page) { sections = sections.concat(page.sections); });
      addGroup(template.name, sections);
    });
    return groups;
  }

  function deepFreeze(value) {
    if (value && typeof value === "object" && !Object.isFrozen(value)) {
      Object.freeze(value);
      Object.keys(value).forEach(function (key) { deepFreeze(value[key]); });
    }
    return value;
  }

  return deepFreeze({
    templates: templates,
    commonSets: commonSets,
    tables: tables,
    diagrams: diagrams,
    candidates: buildCandidates(),
  });
});
