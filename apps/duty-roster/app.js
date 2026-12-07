"use strict";

(function start() {
  const { parseDate, dates, allocateWithPreferences, inspect } = globalThis.DutyRoster;
  const byId = id => document.getElementById(id);
  const weekdays = [..."日月火水木金土"];
  const lines = value => value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const field = id => byId(id).value;
  const settings = byId("settings");
  const result = byId("results");
  let config;
  let rows = [];
  let rowElements = [];
  let edited = false;
  const categories = new Map();
  let rosterNames = [];
  let csvRequest = 0;
  let activeCsvStatus;
  const tabs = [byId("settings-tab"), byId("create-tab")];

  // 端末の年月を基準に、時差で日付がずれないようUTCで入力用の文字列を作る。
  const today = new Date();
  const year = today.getFullYear();
  const nextMonth = today.getMonth() + 1;
  byId("from").value = new Date(Date.UTC(year, nextMonth, 1)).toISOString().slice(0, 10);
  byId("to").value = new Date(Date.UTC(year, nextMonth + 1, 0)).toISOString().slice(0, 10);

  function selectTab(index, focus = false) {
    tabs.forEach((tab, position) => {
      const active = position === index;
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      tab.classList.toggle("is-active", active);
      byId(tab.getAttribute("aria-controls")).hidden = !active;
    });
    if (focus) tabs[index].focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(index));
    tab.addEventListener("keydown", event => {
      let target;
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") target = 1 - index;
      if (event.key === "Home") target = 0;
      if (event.key === "End") target = tabs.length - 1;
      if (target === undefined) return;
      event.preventDefault();
      selectTab(target, true);
    });
  });
  byId("to-create").addEventListener("click", () => selectTab(1, true));
  byId("settings-panel").addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.tagName === "INPUT" && event.target.type !== "file" &&
        !event.isComposing && event.keyCode !== 229) event.preventDefault();
  });

  function element(tag, content) {
    const node = document.createElement(tag);
    if (content !== undefined) node.textContent = content;
    return node;
  }

  weekdays.forEach((day, index) => {
    const label = element("label");
    label.className = "appbox-check";
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.value = index;
    checkbox.checked = index > 0 && index < 6;
    label.append(checkbox, day);
    byId("weekdays").append(label);
  });

  function addFields(containerId, fields, removeLabel) {
    const container = byId(containerId);
    const row = element("div");
    row.className = "roster-fields roster-entry";
    const controls = fields.map(([name, type, value]) => {
      const label = element("label");
      const caption = element("span", name);
      caption.className = "appbox-field__label";
      label.append(caption);
      const control = element(type === "select" ? "select" : "input");
      if (type !== "select") control.type = type;
      if (type === "text") control.maxLength = 80;
      if (type === "select") {
        control.append(new Option("職員を選択", ""));
        control.required = true;
      }
      control.className = "appbox-input";
      control.value = value;
      label.append(control);
      row.append(label);
      return control;
    });
    const remove = element("button", "削除");
    remove.type = "button";
    remove.className = "appbox-button appbox-button--secondary";
    remove.setAttribute("aria-label", removeLabel);
    const addButton = byId(containerId === "kinds" ? "add-kind" : "add-unavailable");
    remove.addEventListener("click", () => {
      row.remove();
      addButton.disabled = false;
      if (containerId === "kinds") updateKindCount();
      markEdited();
      addButton.focus();
    });
    row.append(remove);
    container.append(row);
    if (containerId === "kinds") updateKindCount();
    return controls;
  }

  function addKind(name = "", begin = "", end = "") {
    const [nameInput, startInput, endInput] = addFields("kinds",
      [["種類名", "text", name], ["開始", "time", begin], ["終了", "time", end]],
      "この当番の種類を削除");
    const label = element("label");
    label.className = "appbox-check roster-all-day";
    const checkbox = element("input");
    checkbox.type = "checkbox";
    label.append(checkbox, "終日");
    const row = nameInput.closest(".roster-entry");
    const remove = row.lastElementChild;
    checkbox.addEventListener("change", () => {
      startInput.disabled = checkbox.checked;
      endInput.disabled = checkbox.checked;
    });
    const actions = element("div");
    actions.className = "roster-kind-order";
    for (const [direction, text] of [["up", "▲"], ["down", "▼"]]) {
      const button = element("button", text);
      button.type = "button";
      button.className = "appbox-button appbox-button--secondary";
      button.dataset.direction = direction;
      const actionLabel = direction === "up" ? "この当番の種類を上へ移動" : "この当番の種類を下へ移動";
      button.setAttribute("aria-label", actionLabel);
      button.title = actionLabel;
      button.addEventListener("click", () => {
        const neighbor = direction === "up" ? row.previousElementSibling : row.nextElementSibling;
        if (!neighbor) return;
        if (direction === "up") row.parentElement.insertBefore(row, neighbor);
        else row.parentElement.insertBefore(neighbor, row);
        updateKindCount();
        markEdited();
        nameInput.focus();
      });
      actions.append(button);
    }
    const controls = element("div");
    controls.className = "roster-kind-controls";
    controls.append(label, actions, remove);
    row.append(controls);
    updateKindCount();
    return nameInput;
  }

  function updateKindCount() {
    const count = byId("kinds").childElementCount;
    byId("kind-count").textContent = "登録済み " + count + "種類（最大12種類）";
    byId("add-kind").disabled = count >= 12;
    for (const row of byId("kinds").children) {
      const up = row.querySelector('[data-direction="up"]');
      const down = row.querySelector('[data-direction="down"]');
      if (up) up.disabled = !row.previousElementSibling;
      if (down) down.disabled = !row.nextElementSibling;
    }
    if (byId("rules").childElementCount) refreshRules();
  }

  function ruleOptions(select, values) {
    const previous = select.dataset.value || select.value;
    select.replaceChildren(new Option("選択してください", ""));
    for (const value of values) select.append(new Option(value, value));
    const missing = Boolean(previous) && !values.includes(previous);
    if (missing) select.append(new Option(previous + "（未設定）", previous));
    select.value = previous;
    select.dataset.value = previous;
    select.setAttribute("aria-invalid", String(missing));
  }

  function refreshRules() {
    const kinds = [...byId("kinds").children].map(row => row.querySelector("input").value.trim()).filter(Boolean);
    const names = lines(field("names"));
    const values = [...new Set(names.map(name => categories.get(name) || "").filter(Boolean))];
    for (const row of byId("rules").children) {
      const selects = row.querySelectorAll("select");
      ruleOptions(selects[0], kinds);
      ruleOptions(selects[1], values);
      ruleOptions(selects[2], kinds);
      ruleOptions(selects[3], values);
    }
  }

  byId("add-rule").addEventListener("click", () => {
    const row = element("div");
    row.className = "roster-fields roster-entry";
    for (const name of ["当番1", "区分1", "当番2", "区分2"]) {
      const label = element("label", name);
      const select = element("select");
      select.className = "appbox-input";
      select.required = true;
      select.addEventListener("change", () => {
        select.dataset.value = select.value;
        refreshRules();
      });
      label.append(select);
      row.append(label);
    }
    const label = element("label");
    label.className = "appbox-check";
    const reverse = element("input");
    reverse.type = "checkbox";
    label.append(reverse, "逆の並びも禁止");
    const remove = element("button", "削除");
    remove.type = "button";
    remove.className = "appbox-button appbox-button--secondary";
    remove.setAttribute("aria-label", "この禁止ルールを削除");
    remove.addEventListener("click", () => {
      row.remove();
      byId("add-rule").disabled = false;
      markEdited();
      byId("add-rule").focus();
    });
    row.append(label, remove);
    byId("rules").append(row);
    refreshRules();
    byId("add-rule").disabled = byId("rules").childElementCount >= 50;
    row.querySelector("select").focus();
    markEdited();
  });
  byId("kinds").addEventListener("change", refreshRules);
  byId("categories").addEventListener("input", () => {
    refreshRules();
    showCategories();
  });

  function showCategories() {
    const names = [...new Set(lines(field("names")))];
    const container = byId("category-list");
    if (!names.length) {
      container.replaceChildren(element("p", "名簿を取り込むか入力すると、区分と人数を表示します。"));
      return;
    }
    const counts = new Map();
    let unspecified = 0;
    for (const name of names) {
      const category = categories.get(name) || "";
      if (category) counts.set(category, (counts.get(category) || 0) + 1);
      else unspecified += 1;
    }
    const list = element("ul");
    list.className = "roster-category-list";
    for (const [category, count] of counts) list.append(element("li", category + "（" + count + "名）"));
    if (unspecified) list.append(element("li", "区分未設定（" + unspecified + "名）"));
    container.replaceChildren(list);
  }

  function syncPeople() {
    const names = [...new Set(lines(field("names")))];
    rosterNames = names.slice(0, 100);
    const start = byId("start-person");
    const previous = start.value;
    const existing = new Map([...start.children].map(option => [option.value, option]));
    const options = [existing.get("") || new Option("指定なし", "")];
    for (const name of rosterNames) {
      const option = existing.get(name) || new Option(name, name);
      option.textContent = name;
      options.push(option);
    }
    if (previous && !rosterNames.includes(previous)) {
      const missing = existing.get(previous) || new Option(previous, previous);
      missing.textContent = previous + "（名簿にありません）";
      options.push(missing);
    }
    start.replaceChildren(...options);
    start.value = previous || "";
    const fields = names.slice(0, 100).map(name => {
      const label = element("label");
      const caption = element("span", name + "の区分");
      caption.className = "appbox-field__label";
      label.append(caption);
      const input = element("input");
      input.className = "appbox-input";
      input.maxLength = 80;
      input.placeholder = "例：主任、3年目";
      input.value = categories.get(name) || "";
      input.addEventListener("input", () => categories.set(name, input.value.trim()));
      label.append(input);
      return label;
    });
    byId("categories").replaceChildren(...fields);
    showCategories();
    refreshRules();
    byId("unavailable").querySelectorAll("select").forEach(select => {
      updateUnavailablePerson(select);
    });
  }

  function updateUnavailablePerson(select, expand = false) {
    const name = select.dataset.person || "";
    if (expand && select.dataset.expanded === "true") return;
    const missing = Boolean(name) && !rosterNames.includes(name);
    const options = [new Option("職員を選択", "")];
    const names = expand ? rosterNames : [];
    for (const value of names) options.push(new Option(value, value));
    if (name && !names.includes(name)) {
      options.push(new Option(missing ? name + "（名簿にありません）" : name, name));
    }
    select.replaceChildren(...options);
    select.value = name;
    select.dataset.expanded = String(expand);
    select.setCustomValidity(missing ? "名簿にある職員を選択してください。" : "");
    select.setAttribute("aria-invalid", String(missing));
  }

  function addUnavailable(name = "", day = "") {
    const controls = addFields("unavailable",
      [["職員", "select", ""], ["不可日", "date", ""]], "この不可日を削除");
    const person = controls[0];
    person.dataset.person = name;
    updateUnavailablePerson(person);
    person.addEventListener("pointerdown", () => updateUnavailablePerson(person, true));
    person.addEventListener("focus", () => updateUnavailablePerson(person, true));
    person.addEventListener("change", () => {
      person.dataset.person = person.value;
      const missing = Boolean(person.value) && !rosterNames.includes(person.value);
      person.setCustomValidity(missing ? "名簿にある職員を選択してください。" : "");
      person.setAttribute("aria-invalid", String(missing));
    });
    person.addEventListener("blur", () => updateUnavailablePerson(person));
    controls[1].value = day;
    controls[1].required = true;
    return controls;
  }

  async function importCsv(event, type) {
    const input = event.currentTarget;
    const file = input.files[0];
    if (!file) return;
    // Capture the File before clearing, so retries also work during another import.
    input.value = "";
    const request = ++csvRequest;
    const status = byId(type === "people" ? "people-csv-status" : "csv-status");
    if (activeCsvStatus && activeCsvStatus !== status) {
      activeCsvStatus.textContent = "別のCSVが選択されたため、この取込を中断しました。";
    }
    activeCsvStatus = status;
    status.textContent = "CSVを読み込んでいます…";
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error("CSVファイルは2MB以内にしてください。");
      const bytes = await file.arrayBuffer();
      if (request !== csvRequest) return;
      let text;
      try {
        text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      } catch {
        try {
          text = new TextDecoder("shift_jis", { fatal: true }).decode(bytes);
        } catch {
          throw new Error("CSVの文字コードは UTF-8 または Shift_JIS にしてください。");
        }
      }
      if (text.includes("\u0000") || text.startsWith("\uFFFE")) {
        throw new Error("CSVの文字コードは UTF-8 または Shift_JIS にしてください。");
      }
      const entries = globalThis.DutyCsv.read(text, type, lines(field("names")), parseDate);
      if (type === "people") {
        categories.clear();
        entries.forEach(([name, category]) => categories.set(name, category));
        byId("names").value = entries.map(([name]) => name).join("\n");
        const names = new Set(entries.map(([name]) => name));
        for (const row of [...byId("unavailable").children]) {
          if (!names.has(row.querySelector("select").dataset.person)) row.remove();
        }
        syncPeople();
      } else {
        byId("unavailable").replaceChildren();
        for (const [name, day] of entries) {
          addUnavailable(name, day);
        }
      }
      markEdited();
      status.textContent = entries.length + "件を取り込みました。";
    } catch (error) {
      if (request === csvRequest) status.textContent = "取り込みできませんでした。 " + error.message;
    } finally {
      if (request === csvRequest) activeCsvStatus = undefined;
    }
  }

  addKind("午前", "09:00", "12:00");
  addKind("昼", "12:00", "13:00");
  addKind("午後", "13:00", "17:00");
  byId("add-kind").addEventListener("click", () => {
    addKind().focus();
    markEdited();
  });
  byId("add-unavailable").addEventListener("click", () => {
    const [person] = addUnavailable();
    person.focus();
    markEdited();
  });
  byId("names").addEventListener("input", syncPeople);
  byId("people-csv").addEventListener("change", event => importCsv(event, "people"));
  byId("unavailable-csv").addEventListener("change", event => importCsv(event, "unavailable"));
  settings.addEventListener("input", markEdited);
  settings.addEventListener("change", markEdited);

  function markEdited(event) {
    if (event?.target?.type === "file") return;
    if (event?.target && result.contains(event.target)) return;
    byId("input-error").hidden = true;
    if (!config || edited) return;
    edited = true;
    byId("status").textContent = "条件が変更されました。当番表を作成し直してください。";
    byId("status").classList.remove("appbox-status--success");
    byId("status").classList.add("appbox-status--warning");
    byId("excel").disabled = true;
    byId("print").disabled = true;
    result.classList.remove("roster-complete");
  }

  function invalidInput(message, target, tab = 0) {
    throw Object.assign(new Error(message), { target, tab });
  }

  function collect() {
    const people = lines(field("names"));
    if (!people.length || people.length > 100) invalidInput("職員名簿は1〜100名で入力してください。", byId("names"));
    if (people.some(name => name.length > 80)) invalidInput("職員名は80文字以内で入力してください。", byId("names"));
    if (new Set(people).size !== people.length) invalidInput("同名の職員は、識別できる表記にしてください。", byId("names"));

    const excluded = new Set(lines(field("excluded")));
    if ([...excluded].some(day => !Number.isFinite(parseDate(day)))) {
      invalidInput("除外日は実在する日付を YYYY-MM-DD で入力してください。", byId("excluded"), 1);
    }
    const chosen = new Set([...byId("weekdays").querySelectorAll("input:checked")].map(box => Number(box.value)));
    const days = dates(field("from"), field("to"), chosen, excluded);
    if (!days.length) throw new Error("対象日がありません。期間、曜日、除外日を確認してください。");

    const kinds = [...byId("kinds").children].map((row, index) => {
      const name = row.querySelector('input[type="text"]').value.trim();
      const [begin, end] = [...row.querySelectorAll('input[type="time"]')].map(control => control.value.trim());
      const allDay = row.querySelector('input[type="checkbox"]').checked;
      if (!name) invalidInput((index + 1) + "行目の当番の種類名を入力してください。", row.querySelector("input"));
      if (!allDay && (Boolean(begin) !== Boolean(end) || (begin && begin >= end))) {
        invalidInput("「" + name + "」は開始・終了の両方を入力し、終了を開始より後にしてください。", row.querySelector('input[type="time"]'));
      }
      return { name, allDay, time: allDay ? "終日" : begin ? begin + "〜" + end : "" };
    });
    if (!kinds.length) invalidInput("当番の種類を1つ以上追加してください。", byId("add-kind"));
    if (new Set(kinds.map(kind => kind.name)).size !== kinds.length) {
      invalidInput("当番の種類名は重複しないようにしてください。", byId("kinds").querySelector("input"));
    }

    const min = Number(field("min"));
    const max = field("max") === "" ? days.length : Number(field("max"));
    if (!Number.isSafeInteger(min) || min < 0) {
      invalidInput("下限は0以上の整数で指定してください。", byId("min"));
    }
    if (!Number.isSafeInteger(max) || max < 0) {
      invalidInput("上限は0以上の整数で指定してください。", byId("max"));
    }
    if (min > days.length) {
      invalidInput("下限は対象日数（" + days.length + "日）以下にしてください。", byId("min"));
    }
    if (min > max) {
      invalidInput("上限を下限以上にしてください。", byId("max"));
    }
    const unavailable = people.map(() => new Set());
    for (const [index, row] of [...byId("unavailable").children].entries()) {
      const person = people.indexOf(row.querySelector("select").value);
      const date = row.querySelector("input").value;
      if (person < 0) {
        const name = row.querySelector("select").dataset.person;
        invalidInput("不可日" + (index + 1) + "行目の職員" + (name ? "「" + name + "」が名簿にありません。" : "を選択してください。"),
          row.querySelector("select"));
      }
      if (!Number.isFinite(parseDate(date))) {
        invalidInput("不可日" + (index + 1) + "行目の日付を確認してください。", row.querySelector("input"));
      }
      unavailable[person].add(date);
    }
    const categoryValues = new Set(people.map(name => categories.get(name) || "").filter(Boolean));
    const rules = [...byId("rules").children].map((row, index) => {
      const controls = [...row.querySelectorAll("select")];
      const [first, firstCategory, second, secondCategory] = controls.map(control => control.value);
      const firstKind = kinds.findIndex(kind => kind.name === first);
      const secondKind = kinds.findIndex(kind => kind.name === second);
      const invalid = [
        firstKind < 0,
        !categoryValues.has(firstCategory),
        secondKind < 0 || firstKind === secondKind,
        !categoryValues.has(secondCategory),
      ].findIndex(Boolean);
      if (invalid >= 0) {
        invalidInput("禁止ルール" + (index + 1) + "行目は、登録済みの異なる2種類の当番と、それぞれの区分を選んでください。",
          controls[invalid]);
      }
      return { firstKind, firstCategory, secondKind, secondCategory, reverse: row.querySelector("input").checked };
    });
    const startName = field("start-person");
    const startPerson = startName ? people.indexOf(startName) : null;
    if (startPerson === -1) {
      invalidInput("開始担当者が名簿にありません。選び直してください。", byId("start-person"), 1);
    }
    return { days, people, kinds, min, max, unavailable, rules, startPerson, rotate: byId("rotate").checked,
      categories: people.map(name => categories.get(name) || "") };
  }

  function addCell(row, tag, value) {
    const cell = element(tag, value);
    if (tag === "th") cell.scope = "col";
    row.append(cell);
    return cell;
  }

  function displayRows() {
    byId("schedule").replaceChildren();
    const header = element("tr");
    ["日付", ...config.kinds.map(kind => kind.name)].forEach(label => addCell(header, "th", label));
    byId("schedule-head").replaceChildren(header);
    let row;
    rowElements = rows.map((record, index) => {
      const kind = config.kinds[record.kind];
      if (record.kind === 0) {
        row = element("tr");
        const day = weekdays[new Date(parseDate(record.date)).getUTCDay()];
        const date = addCell(row, "th", record.date + "（" + day + "）");
        date.scope = "row";
        byId("schedule").append(row);
      }
      const cell = addCell(row, "td");
      const select = element("select");
      select.className = "appbox-input roster-assignee";
      select.setAttribute("aria-label", record.date + " " + kind.name + "の担当者");
      const issues = element("p");
      issues.id = "row-issue-" + index;
      issues.className = "roster-issue";
      select.setAttribute("aria-describedby", issues.id);
      const populate = (expand = false) => {
        if (expand && select.dataset.expanded === "true") return;
        select.replaceChildren(new Option("未割当", ""));
        if (expand) {
          config.people.forEach((person, number) => select.append(new Option(person, number)));
        } else if (record.person !== null) {
          select.append(new Option(config.people[record.person], record.person));
        }
        select.value = record.person ?? "";
        select.dataset.expanded = String(expand);
      };
      populate();
      select.addEventListener("pointerdown", () => populate(true));
      select.addEventListener("focus", () => populate(true));
      select.addEventListener("blur", () => populate());
      select.addEventListener("change", () => {
        record.person = select.value === "" ? null : Number(select.value);
        showStatus();
      });
      const printName = element("span");
      printName.className = "roster-print-only";
      cell.append(select, printName, issues);
      return { select, printName, issues };
    });
    showStatus();
  }

  function showStatus() {
    const state = inspect(config, rows);
    const complete = state.complete && !edited;
    const canOutput = !state.empty && !edited;
    rowElements.forEach(({ select, printName, issues }, index) => {
      const record = rows[index];
      const problems = state.rowIssues[index];
      printName.textContent = record.person === null ? "未割当" : config.people[record.person];
      issues.textContent = problems.join("・");
      select.setAttribute("aria-invalid", String(Boolean(problems.length)));
    });

    const table = byId("counts");
    const header = element("tr");
    const head = element("thead");
    head.append(header);
    ["職員", "区分", "合計", ...config.kinds.map(kind => kind.name), "回数条件"].forEach(label => addCell(header, "th", label));
    const body = element("tbody");
    config.people.forEach((person, index) => {
      const row = element("tr");
      [person, config.categories[index] || "区分未設定", state.totals[index], ...state.counts[index]]
        .forEach(value => addCell(row, "td", value));
      const warning = addCell(row, "td", state.countIssues[index]);
      if (state.countIssues[index]) warning.className = "roster-issue";
      body.append(row);
    });
    table.replaceChildren(head, body);

    const messages = [];
    if (state.empty) messages.push("未割当 " + state.empty + "枠");
    if (state.rowIssues.some(issues => issues.length)) messages.push("不可日・同日の重複・禁止組み合わせを確認してください");
    if (state.countIssues.some(Boolean)) messages.push("回数条件を満たさない職員がいます");
    if (config.min * config.people.length > rows.length) messages.push("下限の合計が当番枠数を超えています");
    if (config.max * config.people.length < rows.length) messages.push("上限の合計が当番枠数を下回っています");
    if (state.empty && config.days.some(day => config.people.length -
      config.unavailable.filter(person => person.has(day)).length < config.kinds.length)) {
      messages.push("担当可能な職員が足りない日があります");
    }
    if (state.empty && messages.length === 1) messages.push("不可日と回数上限の組み合わせを確認してください");
    if (state.empty && config.rules.length) messages.push("禁止ルールを含む割当が完成していません。条件の見直しや手動調整をお試しください");
    const notices = [];
    if (config.startPerson !== null && rows[0]?.person !== config.startPerson) {
      notices.push("指定した開始担当者を先頭枠に割り当てられませんでした。");
    }
    if (config.rotationAdjusted) notices.push("未割当や回数下限を優先して、名簿順を調整しました。");
    const summary = edited ? "条件が変更されました。当番表を作成し直してください。" :
      complete ? "全" + rows.length + "枠を割り当てました。" :
      (canOutput ? "警告　" : "下書き　") + messages.join("。") +
      (canOutput ? "。警告がありますが、現在の当番表を出力できます。" : "。");
    byId("status").textContent = edited ? summary : [summary, ...notices].join(" ");
    byId("excel").disabled = !canOutput;
    byId("print").disabled = !canOutput;
    byId("status").classList.toggle("appbox-status--success", complete && !notices.length);
    byId("status").classList.toggle("appbox-status--warning", !complete || Boolean(notices.length));
    result.classList.toggle("roster-complete", canOutput);
  }

  settings.addEventListener("submit", event => {
    event.preventDefault();
    selectTab(1);
    const error = byId("input-error");
    error.hidden = true;
    try {
      const next = collect();
      const diagnostics = {};
      const nextRows = allocateWithPreferences(next, diagnostics);
      next.rotationAdjusted = diagnostics.rotationAdjusted;
      config = next;
      rows = nextRows;
      edited = false;
      result.hidden = false;
      displayRows();
      byId("result-title").focus();
    } catch (problem) {
      selectTab(problem.tab ?? 1);
      error.textContent = problem.message;
      error.hidden = false;
      error.tabIndex = -1;
      if (problem.target) {
        const details = problem.target.closest("details");
        if (details) details.open = true;
        problem.target.setAttribute("aria-describedby", "input-error");
        problem.target.focus();
      } else {
        error.focus();
      }
    }
  });

  byId("excel").addEventListener("click", () => {
    if (edited || inspect(config, rows).empty) return;
    const data = config.days.map((date, day) => [date, ...rows
      .slice(day * config.kinds.length, (day + 1) * config.kinds.length)
      .map(record => config.people[record.person])]);
    const link = element("a");
    link.href = URL.createObjectURL(globalThis.createDutyWorkbook(data, ["日付", ...config.kinds.map(kind => kind.name)]));
    link.download = "当番表_" + config.days[0] + ".xlsx";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  byId("print").addEventListener("click", () => {
    if (!edited && !inspect(config, rows).empty) window.print();
  });
})();
