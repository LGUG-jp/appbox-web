"use strict";

(function expose(root) {
  const dayMs = 86400000;
  const holidays = typeof module === "object" && module.exports
    ? require("./holidays.js") : root.DeadlineCalcHolidays;

  function parseDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return NaN;
    const date = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(date) && new Date(date).toISOString().slice(0, 10) === value ? date : NaN;
  }

  function dates(from, to, weekdays, excluded) {
    const first = parseDate(from);
    const last = parseDate(to);
    if (!Number.isFinite(first) || !Number.isFinite(last) || first > last) {
      throw new Error("開始日と終了日を確認してください。");
    }
    if (last - first >= 366 * dayMs) throw new Error("対象期間は366日以内にしてください。");
    if (from < holidays.meta.startDate || to > holidays.meta.endDate) {
      throw new Error("祝日データの対応期間は " + holidays.meta.startDate + "〜" + holidays.meta.endDate + " です。期間を確認してください。");
    }
    const days = [];
    for (let time = first; time <= last; time += dayMs) {
      const date = new Date(time);
      const key = date.toISOString().slice(0, 10);
      if (weekdays.has(date.getUTCDay()) && !excluded.has(key) && !holidays.isHoliday(key)) days.push(key);
    }
    return days;
  }

  // Minimum-cost matching of today's staff to distinct kinds. The incremental
  // cost of a kind is its previous count for that person.
  function matchKinds(candidates, counts, kindCount) {
    const slots = Array(kindCount).fill(null);
    for (const person of candidates) {
      const distance = Array(kindCount).fill(Infinity);
      const previous = Array(kindCount).fill(-1);
      const queue = [-1];
      const queued = new Set(queue);
      for (let head = 0; head < queue.length; head += 1) {
        const from = queue[head];
        queued.delete(from);
        const staff = from < 0 ? person : slots[from];
        const base = from < 0 ? 0 : distance[from] - counts[staff][from];
        for (let kind = 0; kind < kindCount; kind += 1) {
          const cost = base + counts[staff][kind];
          if (cost >= distance[kind]) continue;
          distance[kind] = cost;
          previous[kind] = from;
          if (slots[kind] !== null && !queued.has(kind)) {
            queue.push(kind);
            queued.add(kind);
          }
        }
      }
      let target = -1;
      for (let kind = 0; kind < kindCount; kind += 1) {
        if (slots[kind] === null && (target < 0 || distance[kind] < distance[target])) target = kind;
      }
      while (target >= 0) {
        const from = previous[target];
        slots[target] = from < 0 ? person : slots[from];
        target = from;
      }
    }
    return slots;
  }

  // Fill days through augmenting paths. A path may move earlier assignments
  // while increasing only the starting person's total by one.
  function allocate(config, diagnostics) {
    if (diagnostics) Object.assign(diagnostics, {
      transferSteps: 0, transferExhausted: false,
      daySteps: 0, dayExhausted: false, usedDayRetry: false,
      reorderSteps: 0, reorderExhaustedDays: 0,
    });
    const { days, people, kinds, max, unavailable } = config;
    const members = days.map(() => new Set());
    const assigned = people.map(() => new Set());
    const eligible = days.map(day => people.flatMap((_, person) =>
      unavailable[person].has(day) ? [] : [person]));

    for (;;) {
      const dayQueue = [];
      const nextDay = new Map();
      const seenDays = new Set();
      const parentOfDay = new Map();
      for (let day = 0; day < days.length; day += 1) {
        if (members[day].size < kinds.length) {
          dayQueue.push(day);
          seenDays.add(day);
        }
      }

      for (let head = 0; head < dayQueue.length && nextDay.size < people.length; head += 1) {
        const day = dayQueue[head];
        for (const person of eligible[day]) {
          if (members[day].has(person) || nextDay.has(person)) continue;
          nextDay.set(person, day);
          for (const previousDay of assigned[person]) {
            if (seenDays.has(previousDay)) continue;
            dayQueue.push(previousDay);
            parentOfDay.set(previousDay, person);
            seenDays.add(previousDay);
          }
        }
      }

      let start;
      for (const [person, day] of nextDay) {
        const count = assigned[person].size;
        if (count >= max) continue;
        if (start === undefined || count < assigned[start].size ||
            (count === assigned[start].size && !assigned[person].has(day - 1) &&
              assigned[start].has(nextDay.get(start) - 1))) start = person;
      }
      if (start === undefined) break;

      let person = start;
      while (person !== undefined) {
        const day = nextDay.get(person);
        const displaced = parentOfDay.get(day);
        members[day].add(person);
        assigned[person].add(day);
        if (displaced !== undefined) {
          members[day].delete(displaced);
          assigned[displaced].delete(day);
        }
        person = displaced;
      }
    }

    // Exchange equally loaded staff on individual days when this reduces
    // neighboring duty days without changing coverage or anyone's total.
    // With category rules, keep each day's category mix unchanged.
    for (let day = 0; day < days.length; day += 1) {
      const neighbors = person => Number(assigned[person].has(day - 1)) + Number(assigned[person].has(day + 1));
      for (const current of [...members[day]]) {
        const replacement = eligible[day].find(person => !members[day].has(person) &&
          assigned[person].size === assigned[current].size &&
          (!config.rules?.length || config.categories[person] === config.categories[current]) &&
          neighbors(person) < neighbors(current));
        // A one-day replacement changes each person's total, so only exchange
        // across another day where the opposite replacement is valid.
        if (replacement === undefined) continue;
        for (const other of [...assigned[replacement]]) {
          if (members[other].has(current) || unavailable[current].has(days[other])) continue;
          const affected = new Set([day - 1, day, other - 1, other]);
          const adjacent = () => [current, replacement].reduce((sum, person) =>
            sum + [...affected].filter(index => assigned[person].has(index) && assigned[person].has(index + 1)).length, 0);
          const before = adjacent();
          assigned[current].delete(day);
          assigned[current].add(other);
          assigned[replacement].delete(other);
          assigned[replacement].add(day);
          if (adjacent() < before) {
            members[day].delete(current);
            members[day].add(replacement);
            members[other].delete(replacement);
            members[other].add(current);
            break;
          }
          assigned[current].delete(other);
          assigned[current].add(day);
          assigned[replacement].delete(day);
          assigned[replacement].add(other);
        }
      }
    }

    const counts = people.map(() => kinds.map(() => 0));
    const rows = [];
    for (let day = 0; day < days.length; day += 1) {
      const slots = matchKinds(members[day], counts, kinds.length);
      slots.forEach((person, kind) => {
        if (person !== null) counts[person][kind] += 1;
        rows.push({ date: days[day], kind, person });
      });
    }
    return config.rules?.length ? enforceRules(config, rows, eligible, diagnostics) : rows;
  }

  function conflicts(config, firstKind, firstPerson, secondKind, secondPerson) {
    if (!config.rules?.length) return false;
    const firstCategory = config.categories[firstPerson];
    const secondCategory = config.categories[secondPerson];
    return config.rules.some(rule => {
      if (firstKind === rule.secondKind && secondKind === rule.firstKind) {
        return (secondCategory === rule.firstCategory && firstCategory === rule.secondCategory) ||
          (rule.reverse && firstCategory === rule.firstCategory && secondCategory === rule.secondCategory);
      }
      return firstKind === rule.firstKind && secondKind === rule.secondKind &&
        ((firstCategory === rule.firstCategory && secondCategory === rule.secondCategory) ||
          (rule.reverse && secondCategory === rule.firstCategory && firstCategory === rule.secondCategory));
    });
  }

  function enforceRules(config, original, eligible, diagnostics) {
    const { days, kinds, people, unavailable, max, min } = config;
    let initial = inspect(config, original);
    if (initial.complete) return original;

    // Reorder today's staff before removing conflicts. This preserves each
    // person's total and can repair long schedules without searching all dates.
    original = original.map(row => ({ ...row }));
    for (let offset = 0; offset < original.length; offset += kinds.length) {
      const day = original.slice(offset, offset + kinds.length);
      if (!initial.rowIssues.slice(offset, offset + kinds.length).some(issues => issues.length) ||
          day.some(row => row.person === null)) continue;
      const members = day.map(row => row.person);
      const used = new Set();
      const arrangement = [];
      let budget = 3000;
      function arrange(index) {
        if (--budget < 0) return false;
        if (index === day.length) return true;
        for (const person of members) {
          if (used.has(person) || arrangement.some((other, previous) =>
            conflicts(config, day[index].kind, person, day[previous].kind, other))) continue;
          arrangement.push(person);
          used.add(person);
          if (arrange(index + 1)) return true;
          arrangement.pop();
          used.delete(person);
          if (budget < 0) break;
        }
        return false;
      }
      if (arrange(0)) day.forEach((row, index) => { row.person = arrangement[index]; });
      if (diagnostics) {
        diagnostics.reorderSteps += 3000 - Math.max(0, budget);
        diagnostics.reorderExhaustedDays += Number(budget < 0);
      }
    }
    initial = inspect(config, original);
    if (initial.complete) return original;

    const rows = original.map((row, index) =>
      ({ ...row, person: initial.rowIssues[index].length ? null : row.person }));
    const totals = people.map(() => 0);
    const kindTotals = people.map(() => kinds.map(() => 0));
    const byDay = days.map((_, day) => rows.slice(day * kinds.length, (day + 1) * kinds.length));
    for (const { kind, person } of rows) {
      if (person === null) continue;
      totals[person] += 1;
      kindTotals[person][kind] += 1;
    }
    function candidates(row, day) {
      return people.flatMap((_, person) => totals[person] >= max || unavailable[person].has(row.date) ||
        day.some(other => other !== row && other.person !== null &&
          (other.person === person || conflicts(config, row.kind, person, other.kind, other.person))) ? [] : [person]);
    }
    for (const day of byDay) {
      for (const row of day) {
        if (row.person !== null) continue;
        const person = candidates(row, day).sort((a, b) =>
          totals[a] - totals[b] || kindTotals[a][row.kind] - kindTotals[b][row.kind])[0];
        if (person === undefined) continue;
        row.person = person;
        totals[person] += 1;
        kindTotals[person][row.kind] += 1;
      }
    }
    if (inspect(config, rows).complete) return rows;

    // Repair vacancies through transfers across dates, including long schedules.
    // Moving a person's assignment opens a vacancy at its source, including a
    // different kind on the same day. All intermediate assignments must still
    // respect availability, distinct staff per day, category rules and max.
    const assignedRows = people.map(() => new Set());
    rows.forEach(row => {
      if (row.person !== null) assignedRows[row.person].add(row);
    });
    const dayOf = new Map(byDay.flatMap(day => day.map(row => [row, day])));
    function setPerson(row, person) {
      if (row.person !== null) {
        totals[row.person] -= 1;
        kindTotals[row.person][row.kind] -= 1;
        assignedRows[row.person].delete(row);
      }
      row.person = person;
      if (person !== null) {
        totals[person] += 1;
        kindTotals[person][row.kind] += 1;
        assignedRows[person].add(row);
      }
    }
    let transferBudget = 100000, transferFloor = 0;
    function spendTransfer() {
      if (transferBudget <= transferFloor) return false;
      transferBudget -= 1;
      return true;
    }
    function fillVacancy(row, used, accepts, depth, allowLocal = true) {
      if (!spendTransfer()) return false;
      const day = dayOf.get(row);
      const free = candidates(row, day).filter(person => !used.has(person) && accepts(person))
        .sort((a, b) => totals[a] - totals[b] ||
        kindTotals[a][row.kind] - kindTotals[b][row.kind]);
      if (free.length) {
        setPerson(row, free[0]);
        return true;
      }
      if (depth <= 1) return false;
      for (let person = 0; person < people.length; person += 1) {
        if (!spendTransfer()) return false;
        if (used.has(person) || !assignedRows[person].size || unavailable[person].has(row.date)) continue;
        // A person already on this date can move from their existing kind.
        // Test conflicts after freeing that source, so an in-day rearrangement
        // can be part of the same transfer path across dates.
        const local = day.find(other => other.person === person);
        if (local && !allowLocal) continue;
        // The target day's constraints do not depend on which other date is
        // vacated. Reject this person once, before scanning their source rows.
        if (day.some(other => other !== local && other.person !== null &&
            conflicts(config, row.kind, person, other.kind, other.person))) continue;
        used.add(person);
        const sources = local ? [local] : [...assignedRows[person]];
        for (const source of sources) {
          if (!spendTransfer()) break;
          setPerson(source, null);
          setPerson(row, person);
          if (fillVacancy(source, used, accepts, depth - 1, allowLocal)) return true;
          // A failed path restores all assignments and counts before trying the next.
          setPerson(row, null);
          setPerson(source, person);
        }
        used.delete(person);
      }
      return false;
    }
    // Try shorter paths first so a long failed branch cannot consume the budget
    // before a simple in-day swap. The shared budget also bounds repeated depths.
    function tryFill(row, used, accepts = () => true) {
      for (let depth = 1; depth <= people.length + 1 && transferBudget > 0; depth += 1) {
        if (fillVacancy(row, used, accepts, depth)) return true;
      }
      return false;
    }
    // First retain the earlier cross-date search strategy, using at most part
    // of the common budget. If it cannot cover all slots, undo its changes so
    // the in-day search starts from the same greedy assignments.
    const beforeTransfers = rows.map(row => row.person);
    transferFloor = 70000;
    for (const row of rows) {
      if (row.person === null && transferBudget > transferFloor) {
        fillVacancy(row, new Set(), () => true, people.length + 1, false);
      }
    }
    transferFloor = 0;
    if (rows.some(row => row.person === null)) {
      rows.forEach((row, index) => setPerson(row, beforeTransfers[index]));
      for (const row of rows) {
        if (row.person === null && transferBudget > 0) tryFill(row, new Set());
      }
    }
    // Redistribute existing assignments toward staff below the minimum. The
    // source donor must remain at or above min; only a deficient person may
    // terminate the path. Intermediate moves preserve their staff totals.
    for (let depth = 1; depth <= people.length + 1 && transferBudget > 0 &&
        totals.some(total => total < min); depth += 1) {
      let improved = false;
      // At each depth visit every donor before allowing any deeper path. This
      // ensures that an early failed source cannot starve later direct moves.
      for (let person = 0; person < people.length && transferBudget > 0; person += 1) {
        if (totals[person] >= min) continue;
        for (const source of rows) {
          if (totals[person] >= min || transferBudget <= 0) break;
          const donor = source.person;
          if (donor === null || totals[donor] <= min) continue;
          setPerson(source, null);
          if (fillVacancy(source, new Set([donor]), candidate => candidate === person, depth)) {
            improved = true;
          } else {
            setPerson(source, donor);
          }
        }
      }
      // A successful transfer can make a shorter route available elsewhere.
      if (improved) depth = 0;
    }
    if (diagnostics) {
      diagnostics.transferSteps = 100000 - transferBudget;
      diagnostics.transferExhausted = transferBudget === 0;
    }
    if (inspect(config, rows).complete) return rows;

    return retryByDay(config, eligible, diagnostics) || rows;
  }

  const staffKey = staff => staff.slice().sort((a, b) => a - b).join(",");

  function compareStaffOrder(left, right) {
    for (let kind = 0; kind < left.length; kind += 1) {
      if (left[kind] !== right[kind]) return left[kind] - right[kind];
    }
    return 0;
  }

  function enumerateDayOptions(config, eligible, spend) {
    const byCategory = new Map();
    for (const person of eligible) {
      const category = config.categories[person];
      if (!byCategory.has(category)) byCategory.set(category, []);
      byCategory.get(category).push(person);
    }
    const groups = [...byCategory.values()];
    const remainingByGroup = groups.map(group => group.length);
    const kindGroups = [];
    const staff = [];
    const orderings = new Map();

    function expandStaff() {
      if (staff.length === config.kinds.length) {
        const key = staffKey(staff);
        if (!orderings.has(key)) orderings.set(key, []);
        orderings.get(key).push(staff.slice());
        return true;
      }
      const group = groups[kindGroups[staff.length]];
      for (const person of group) {
        // A category with one member has already identified the assignee.
        if (group.length > 1 && !spend()) return false;
        if (staff.includes(person)) continue;
        staff.push(person);
        const finished = expandStaff();
        staff.pop();
        if (!finished) return false;
      }
      return true;
    }

    // Check each category pattern once before expanding it to individual staff.
    function enumerateCategories() {
      const kind = kindGroups.length;
      if (kind === config.kinds.length) return expandStaff();
      for (let group = 0; group < groups.length; group += 1) {
        if (!spend()) return false;
        if (remainingByGroup[group] === 0 || kindGroups.some((other, previous) =>
          conflicts(config, kind, groups[group][0], previous, groups[other][0]))) continue;
        kindGroups.push(group);
        remainingByGroup[group] -= 1;
        const finished = enumerateCategories();
        remainingByGroup[group] += 1;
        kindGroups.pop();
        if (!finished) return false;
      }
      return true;
    }

    if (!enumerateCategories() || !orderings.size) return null;
    // Keep the original person-order tie breaker for staff sets and kind orderings.
    const choices = [...orderings.values()].map(variants => variants.sort(compareStaffOrder)[0]);
    choices.sort(compareStaffOrder);
    const available = new Set(choices.flat());
    const required = choices[0].filter(person => choices.every(choice => choice.includes(person)));
    return { choices, orderings, available, required };
  }

  // When local transfers stall, choose a complete valid staff set for each day.
  // Distinct permutations of the same staff set have identical total-count
  // constraints, so search staff sets once and retain valid kind orderings for
  // balancing afterwards. Enumeration and search share a budget; exhausting
  // it leaves the valid partial schedule unchanged.
  function retryByDay(config, eligible, diagnostics) {
    const { days, people, kinds, min, max } = config;
    let budget = 30000;
    if (diagnostics) diagnostics.usedDayRetry = true;
    if (!max) return null;
    function spend() {
      if (budget === 0) {
        if (diagnostics) diagnostics.dayExhausted = true;
        return false;
      }
      budget -= 1;
      if (diagnostics) diagnostics.daySteps += 1;
      return true;
    }
    const options = [];
    const optionsByEligible = new Map();
    const remaining = people.map(() => 0), requiredDays = people.map(() => 0);
    for (const peopleForDay of eligible) {
      if (peopleForDay.length < kinds.length) return null;
      const key = peopleForDay.join(",");
      let dayOptions = optionsByEligible.get(key);
      if (!dayOptions) {
        dayOptions = enumerateDayOptions(config, peopleForDay, spend);
        if (!dayOptions) return null;
        optionsByEligible.set(key, dayOptions);
      }
      options.push(dayOptions);
      dayOptions.available.forEach(person => { remaining[person] += 1; });
      // A person included in every valid set must work this day.
      for (const person of dayOptions.required) {
        requiredDays[person] += 1;
        if (requiredDays[person] > max) return null;
      }
    }
    const totals = people.map(() => 0), chosen = days.map(() => null);
    const failed = new Set();
    function search(left) {
      if (!spend()) return false;
      if (totals.some((total, person) => total + remaining[person] < min)) return false;
      if (!left) return true;
      const key = chosen.map(staff => staff ? "1" : "0").join("") + ":" + totals.join(",");
      if (failed.has(key)) return false;
      let day = -1, choices;
      const checkedOptions = new Set();
      for (let index = 0; index < days.length; index += 1) {
        const dayOptions = options[index];
        if (chosen[index] || checkedOptions.has(dayOptions)) continue;
        checkedOptions.add(dayOptions);
        const valid = dayOptions.choices.filter(staff => staff.every(person => totals[person] < max));
        if (!valid.length) {
          failed.add(key);
          return false;
        }
        if (day < 0 || valid.length < choices.length) { day = index; choices = valid; }
      }
      const score = staff => staff.reduce((sum, person) => sum + totals[person] -
        (totals[person] < min ? days.length : 0), 0);
      choices.sort((a, b) => score(a) - score(b));
      for (const staff of choices) {
        if (!spend()) return false;
        chosen[day] = staff;
        staff.forEach(person => { totals[person] += 1; });
        options[day].available.forEach(person => { remaining[person] -= 1; });
        if (search(left - 1)) return true;
        options[day].available.forEach(person => { remaining[person] += 1; });
        staff.forEach(person => { totals[person] -= 1; });
        chosen[day] = null;
      }
      failed.add(key);
      return false;
    }
    if (!search(days.length)) return null;
    // The staff sets determine feasibility; choose their already-validated kind
    // orderings afterwards to reduce each person's repeated assignment by kind.
    const kindCounts = people.map(() => kinds.map(() => 0));
    return days.flatMap((date, day) => {
      const cost = staff => staff.reduce((sum, person, kind) => sum + kindCounts[person][kind], 0);
      const staff = options[day].orderings.get(staffKey(chosen[day]))
        .reduce((best, next) => cost(next) < cost(best) ? next : best);
      return staff.map((person, kind) => {
        kindCounts[person][kind] += 1;
        return { date, kind, person };
      });
    });
  }

  function inspect(config, rows) {
    const counts = config.people.map(() => config.kinds.map(() => 0));
    const rowIssues = rows.map(() => []);
    const byDay = new Map();
    const assignedByDate = new Map();
    let empty = 0;
    rows.forEach(({ date, kind, person }, index) => {
      if (person === null) {
        empty += 1;
        return;
      }
      counts[person][kind] += 1;
      if (config.unavailable[person].has(date)) rowIssues[index].push("不可日");
      const key = date + ":" + person;
      const previous = byDay.get(key);
      if (previous !== undefined) {
        if (!rowIssues[previous].includes("同じ日に重複")) rowIssues[previous].push("同じ日に重複");
        rowIssues[index].push("同じ日に重複");
      } else {
        byDay.set(key, index);
      }
      if (config.rules?.length) {
        const previousRows = assignedByDate.get(date) || [];
        for (const previousIndex of previousRows) {
          const other = rows[previousIndex];
          if (!conflicts(config, kind, person, other.kind, other.person)) continue;
          const label = "禁止組み合わせ";
          if (!rowIssues[previousIndex].includes(label)) rowIssues[previousIndex].push(label);
          if (!rowIssues[index].includes(label)) rowIssues[index].push(label);
        }
        previousRows.push(index);
        assignedByDate.set(date, previousRows);
      }
    });
    const totals = counts.map(byKind => byKind.reduce((sum, count) => sum + count, 0));
    const countIssues = totals.map(total => total < config.min ? "下限未満" : total > config.max ? "上限超過" : "");
    return { counts, totals, rowIssues, countIssues, empty,
      complete: !empty && !rowIssues.some(issues => issues.length) && !countIssues.some(Boolean) };
  }

  function canAssign(config, row, person, dayRows) {
    return !config.unavailable[person].has(row.date) && dayRows.every(other =>
      other === row || other.person === null || (other.person !== person &&
        !conflicts(config, row.kind, person, other.kind, other.person)));
  }

  function allocateInOrder(config) {
    const { days, people, kinds, max, startPerson } = config;
    const pending = people.map((_, index) => ((startPerson ?? 0) + index) % people.length);
    const totals = people.map(() => 0);
    const rows = [];
    for (const date of days) {
      const dayRows = [];
      for (let kind = 0; kind < kinds.length; kind += 1) {
        const row = { date, kind, person: null };
        const next = pending.findIndex(person => totals[person] < max && canAssign(config, row, person, dayRows));
        if (next >= 0) {
          const [person] = pending.splice(next, 1);
          pending.push(person);
          totals[person] += 1;
          row.person = person;
        }
        dayRows.push(row);
      }
      rows.push(...dayRows);
    }
    return rows;
  }

  function preferFirstPerson(config, rows, totals) {
    const first = rows[0];
    const person = config.startPerson;
    if (!first || person == null || first.person === person || config.unavailable[person].has(first.date)) return;
    const original = first.person;
    const width = config.kinds.length;
    const firstDay = rows.slice(0, width);
    for (let index = 1; index < rows.length; index += 1) {
      const other = rows[index];
      if (other.person !== person) continue;
      const dayStart = index - index % width;
      const otherDay = dayStart === 0 ? firstDay : rows.slice(dayStart, dayStart + width);
      first.person = null;
      other.person = null;
      if (canAssign(config, first, person, firstDay) &&
          (original === null || canAssign(config, other, original, otherDay)) &&
          (dayStart !== 0 || original === null ||
            !conflicts(config, first.kind, person, other.kind, original))) {
        first.person = person;
        other.person = original;
        return;
      }
      first.person = original;
      other.person = person;
    }
    if (totals[person] < config.max && (original === null || totals[original] > config.min) &&
        canAssign(config, first, person, firstDay)) {
      first.person = person;
    }
  }

  // Revisit earlier choices when a later slot would leave an empty slot or
  // miss a minimum already met by the standard allocation.
  function searchPreferred(config, baselineRows, baseline) {
    const { people, kinds, max, rotate, startPerson } = config;
    const width = kinds.length;
    const roster = people.map((_, index) => ((startPerson ?? 0) + index) % people.length);
    const rows = baselineRows.map(({ date, kind }) => ({ date, kind, person: null }));
    const totals = people.map(() => 0);
    const targets = baseline.totals.map(total => Math.min(config.min, total));
    let needed = targets.reduce((sum, target) => sum + target, 0);
    let empty = 0;
    let index = 0;
    let attempts = 0;
    const frames = [];

    while (index >= 0 && index < rows.length && attempts < 30000) {
      const row = rows[index];
      if (!frames[index]) {
        const pending = index === 0 || !rotate ? roster : frames[index - 1].nextOrder;
        const original = baselineRows[index].person;
        const candidates = rotate ? [...pending, null] : index === 0 ? [startPerson] :
          [original, ...roster.filter(person => person !== original), ...(original === null ? [] : [null])];
        frames[index] = { pending, candidates, cursor: 0, nextOrder: pending };
      }
      const frame = frames[index];
      if (frame.cursor === frame.candidates.length) {
        frames.pop();
        index -= 1;
        if (index < 0) break;
        const previous = rows[index];
        const person = previous.person;
        if (person === null) {
          empty -= 1;
        } else {
          totals[person] -= 1;
          if (totals[person] < targets[person]) needed += 1;
        }
        previous.person = null;
        continue;
      }

      const person = frame.candidates[frame.cursor++];
      attempts += 1;
      const remaining = rows.length - index - 1;
      if (person === null) {
        if (empty >= baseline.empty || needed > remaining) continue;
        empty += 1;
        frame.nextOrder = frame.pending;
      } else {
        const advancesMinimum = totals[person] < targets[person];
        if (needed - Number(advancesMinimum) > remaining || totals[person] >= max ||
            !canAssign(config, row, person, rows.slice(index - index % width, index))) continue;
        if (advancesMinimum) needed -= 1;
        totals[person] += 1;
        if (rotate) frame.nextOrder = [...frame.pending.filter(candidate => candidate !== person), person];
      }
      row.person = person;
      index += 1;
    }
    return index === rows.length ? rows : null;
  }

  function allocateWithPreferences(config, diagnostics) {
    const rows = allocate(config, diagnostics);
    if (diagnostics) diagnostics.rotationAdjusted = false;
    if (!config.rotate && config.startPerson == null) return rows;
    const baseline = inspect(config, rows);
    if (config.rotate) {
      const ordered = allocateInOrder(config);
      const result = inspect(config, ordered);
      if (result.empty <= baseline.empty && result.totals.every((total, index) =>
        total >= Math.min(config.min, baseline.totals[index]))) return ordered;
      if (diagnostics) diagnostics.rotationAdjusted = true;
      const reordered = searchPreferred(config, rows, baseline);
      if (reordered) return reordered;
    }
    preferFirstPerson(config, rows, baseline.totals);
    if (config.startPerson != null && rows[0]?.person !== config.startPerson &&
        !config.unavailable[config.startPerson].has(rows[0]?.date)) {
      return searchPreferred({ ...config, rotate: false }, rows, baseline) || rows;
    }
    return rows;
  }

  const api = { parseDate, dates, allocate, allocateWithPreferences, inspect };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.DutyRoster = api;
})(globalThis);
