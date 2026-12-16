(() => {
  "use strict";
  const $ = id => document.getElementById(id), K = globalThis.LedgerKit;
  const key = "income-log.v1", json = JSON.stringify;
  const fresh = () => ({ entries: [], dirty: false });
  let state = fresh(), demo, undo, timer, base, pending = false, broken = null, kept = false;
  const find = id => state.entries.find(r => r.id === id);
  const changed = r => r && !K.same(r, find(r.id));
  let dayNow = K.today(), month = dayNow.slice(0, 7), mode = "month", rows = [], totals, matches = [];
  const prefix = () => mode === "all" ? "" : mode === "year" ? month.slice(0, 4) : month;
  const period = s => s ? s.slice(0, 4) + "年" + (s.length > 4 ? Number(s.slice(5)) + "月" : "") : "全部";
  function node(tag, text, cls) {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  }
  function button(text, fn, cls = "plain") {
    const b = node("button", text, cls);
    b.onclick = fn;
    return b;
  }
  function say(message) {
    clearTimeout(timer);
    $("live").textContent = message;
    timer = setTimeout(() => { $("live").textContent = ""; }, 3200);
  }
  function ask(question, accept, yes = "确认") {
    $("question").textContent = question;
    $("yes").textContent = yes;
    $("yes").onclick = () => { $("confirm").close(); accept(); };
    $("no").onclick = () => { $("confirm").close(); };
    $("confirm").showModal();
  }
  document.querySelectorAll("[data-close]").forEach(b => b.onclick = () => b.closest("dialog").close());

  for (const [value, text] of Object.entries(K.types))
    for (const id of ["filter", "type"]) $(id).add(new Option(text, value));
  for (const c of K.currencies)
    for (const id of ["unit", "currency"]) $(id).add(new Option(c, c));

  // 写入失败后保留内存版本，磁盘变化时暂停写入。
  function warning(extra = "") {
    $("saveError").textContent = extra;
    $("warning").hidden = !extra && broken === null;
    $("raw").hidden = broken === null;
  }
  function read(recover = false) {
    if (demo) return true;
    let raw;
    try { raw = localStorage.getItem(key); }
    catch { warning("无法读取本机数据，改动只在本页保留，请先备份。"); return false; }
    if (pending && raw !== base && !(base === undefined && raw === null)) {
      warning("本页有未保存的改动，本机数据也已变化。请先备份，再刷新合并。");
      return false;
    }
    if (pending && raw === null) base = null;
    if (raw !== base) {
      let next;
      try { next = raw === null ? fresh() : K.parse(raw, true); }
      catch {
        base = broken = raw;
        undo = null;
        let note;
        try {
          // 以前另存过的损坏原文不覆盖，依次换一个名字。
          let slot = key + ".broken";
          for (let i = 2; ![null, raw].includes(localStorage.getItem(slot)); i++) slot = key + ".broken" + i;
          localStorage.setItem(slot, raw);
          kept = true;
          note = "原文已另存到 " + slot + "。可导入有效备份并全部替换。";
        } catch { kept = false; note = "原文另存失败，请先下载原始内容，再导入备份并全部替换。"; }
        $("damage").textContent = "本机数据损坏或版本无法识别，已暂停保存。" + note;
        warning();
        return false;
      }
      base = raw;
      broken = null;
      $("damage").textContent = "";
      if (undo && (state.entries.length !== next.entries.length ||
          state.entries.some((r, i) => !K.same(r, next.entries[i])))) undo = null;
      state = { entries: next.entries, dirty: next.dirty };
    }
    if (broken !== null) return recover && kept;
    if (!pending) warning();
    return true;
  }
  function write(allowed) {
    if (demo) return;
    pending = true;
    if (!allowed) return;
    try {
      const raw = K.pack(state.entries, state.dirty);
      localStorage.setItem(key, raw);
      base = raw;
      pending = false;
      broken = null;
      $("damage").textContent = "";
      warning();
    } catch { warning("改动没有保存，请先备份，再检查浏览器设置或可用空间。"); }
  }
  // 支持 Web Locks 时，将重读、比对和写入放在同一个锁内。
  function locked(fn) {
    let locks;
    try { locks = navigator.locks; } catch {}
    if (demo) return;
    if (!locks) return fn();
    let started = false;
    locks.request(key, () => { started = true; if (!demo) fn(); }).catch(e => {
      if (started) throw e;
      if (!demo) fn();
    });
  }

  function conflict(text) {
    $("conflict").textContent = text;
    $("editor").scrollTop = 0;
  }
  function focusCard(id) {
    const card = [...$("list").children].find(el => el.dataset.id === id && id);
    (card || (undo ? $("undo") : $("search"))).focus();
  }
  function change(label, update, id, dialog, after) {
    locked(() => {
      if (dialog && !dialog.open) return;
      const prior = base, ok = read(label === "替换"), before = state.entries;
      if (prior !== base) draw();
      if (broken !== null && !ok) {
        const message = "本机数据损坏，已暂停写入，请先下载原始内容。";
        if (dialog === $("editor")) conflict(message);
        else if (dialog) report(message);
        else say(message);
        return;
      }
      const result = update(before.slice());
      if (!result) return;
      undo = label ? { label, before, id, month, mode } : null;
      state = { entries: result, dirty: true };
      write(ok);
      if (dialog) dialog.close();
      if (label === "导入" || label === "替换") {
        mode = "all";
        resetFilters();
      }
      const r = find(id);
      if (r && label) {
        const target = r.date.slice(0, 7);
        if (!r.date.startsWith(prefix()) || (original && original.date.slice(0, 7) !== target)) {
          month = target;
          mode = "month";
        }
        if (!filtered([r]).length) resetFilters();
      }
      draw();
      const message = pending ? "改动未保存，请先备份" : !label ? "已撤销" :
        (r ? "已记到 " + period(r.date.slice(0, 7)) : "已" + label) + "，可撤销";
      if (!after || !after(message)) focusCard(id);
      say(message);
    });
  }
  $("undo").onclick = () => {
    const last = undo;
    change("", () => {
      if (!last || last !== undo) return say("其他页面已更新记录，无法撤销");
      ({ month, mode } = last);
      return last.before;
    }, last?.id);
  };
  function sync() {
    if (demo) return;
    const active = document.activeElement.closest("[data-id]"), prior = base;
    read();
    if (prior === base) return;
    draw();
    if ($("editor").open && changed(original)) conflict("另一页已修改或删除这笔记录。草稿还在，保存时可另存为新记录。");
    if ($("importer").open) report("本机记录有变化，请重新核对数量。");
    if (active) focusCard(active.dataset.id);
    say(broken === null ? "本机记录已更新" : "本机数据损坏，已暂停保存");
  }
  window.addEventListener("storage", e => { if (e.key === key || e.key === null) sync(); });

  // 分币种汇总。展开后才创建平台和分类节点。
  const metrics = { income: "客户付款", fee: "手续费", refund: "退款", expense: "支出" };
  const fmt = (n, c) => K.format(n, c, true);
  function figures(t, c) {
    const grid = node("div", null, "figures");
    for (const [key, label] of Object.entries(metrics)) {
      const item = node("div");
      item.append(node("span", label, "hint"), node("strong", fmt(t[key], c)));
      grid.append(item);
    }
    return grid;
  }
  function group(title, groups, c) {
    const details = node("details");
    details.append(node("summary", title + " · " + groups.size));
    details.ontoggle = () => {
      if (!details.open || details.childElementCount > 1) return;
      const body = node("div", null, "groups");
      for (const [label, t] of groups) {
        const row = node("div", null, "row"), sum = typeof t === "number";
        row.append(node("strong", label), node("span", sum ? fmt(t, c) : "净到手 " + fmt(t.net, c)));
        body.append(row);
        if (!sum) body.append(figures(t, c));
      }
      details.append(body);
    };
    return details;
  }
  function summary(c, t) {
    const block = node("section", null, "summary"), head = node("div", null, "balance");
    head.append(node("h3", c + " · 净到手"), node("strong", fmt(t.net, c), "net"));
    block.append(head, figures(t, c));
    if (t.platforms.size) block.append(group("按平台看收支", t.platforms, c));
    if (t.categories.size) block.append(group("按分类看支出", t.categories, c));
    return block;
  }
  function drawChart() {
    const c = $("chartCurrency").value;
    const values = K.months(rows, prefix(), c, dayNow), max = Math.max(1, ...values.map(Math.abs));
    const table = node("table"), header = node("tr");
    table.append(node("caption", prefix() + " 年净到手（" + c + "）", "sr"));
    header.append(node("th", "月份"), node("th", "净到手"));
    header.className = "sr";
    table.append(header);
    values.forEach((value, i) => {
      const tr = node("tr"), td = node("td"), track = node("div", null, "track");
      track.setAttribute("aria-hidden", "true");
      if (value) {
        const bar = node("div", null, value < 0 ? "negative" : "positive");
        bar.style.width = Math.abs(value) / max * 50 + "%";
        track.append(bar);
      }
      td.append(track, node("span", value === null ? "未来月份" : fmt(value, c), value === null ? "sr" : ""));
      tr.append(node("th", (i + 1) + "月"), td);
      table.append(tr);
    });
    $("chart").replaceChildren(table);
    $("future").textContent = values.includes(null) ? "未来月份留空。已记的未来款项计入汇总。" : "";
  }
  $("chartCurrency").onchange = drawChart;
  function drawTotals() {
    const p = prefix(), year = mode === "year";
    for (const id of ["month", "year", "all"]) $(id).setAttribute("aria-pressed", String(id === mode));
    $("switcher").hidden = mode === "all";
    $("period").textContent = period(p);
    $("scope").textContent = period(p) + "汇总";
    $("prev").setAttribute("aria-label", year ? "上一年" : "上月");
    $("next").setAttribute("aria-label", year ? "下一年" : "下月");
    $("prev").disabled = p === (year ? "0001" : "0001-01");
    $("next").disabled = p === (year ? "9999" : "9999-12");
    $("copySummary").textContent = "复制" + (year ? "本年" : mode === "month" ? "本月" : "全部") + "汇总";
    totals = K.summary(rows);
    const currencies = K.currencies.filter(c => totals.has(c));
    if (!currencies.length) currencies.push(preferences().currency);
    $("totals").replaceChildren(...currencies.map(c => summary(c, totals.get(c) || K.emptySummary())));
    $("annual").hidden = !year;
    if (year) {
      const select = $("chartCurrency"), last = select.value;
      select.replaceChildren(...currencies.map(c => new Option(c, c)));
      if (currencies.includes(last)) select.value = last;
      drawChart();
    }
  }
  function navigate(nextMode, offset = 0) {
    mode = nextMode;
    if (offset) {
      let [y, m] = month.split("-").map(Number);
      if (mode === "year") y += offset;
      else {
        m += offset;
        if (m < 1) { m = 12; y--; }
        if (m > 12) { m = 1; y++; }
      }
      month = String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0");
    }
    draw();
    say($("scope").textContent + "，" + rows.length + " 笔");
  }
  for (const id of ["month", "year", "all"]) $(id).onclick = () => navigate(id);
  $("prev").onclick = () => navigate(mode, -1);
  $("next").onclick = () => navigate(mode, 1);
  $("now").onclick = () => { month = K.today().slice(0, 7); navigate("month"); };

  function card(r) {
    const el = node("article", null, "card"), head = node("div", null, "row");
    el.tabIndex = -1;
    el.dataset.id = r.id;
    const title = node("h3");
    title.append(node("span", K.types[r.type], "tag " + r.type), node("span", K.platform(r) + (r.category ? " · " + r.category : "")));
    const value = K.net(r);
    head.append(title, node("strong", r.currency + " " + (value > 0 ? "+" : "") + fmt(value, r.currency)));
    el.append(head);
    if (r.fee) el.append(node("p", "客户付款 " + fmt(r.amount, r.currency) + " · 手续费 " + fmt(r.fee, r.currency), "hint"));
    if (r.note) el.append(node("p", r.note, "memo"));
    if (!demo && broken === null) {
      const actions = node("div", null, "actions");
      actions.append(button("编辑", () => edit(r)), button("复制一笔", () => edit(r, true)), button("删除", () => remove(r)));
      el.append(actions);
    }
    return el;
  }
  const filterIds = ["search", "filter", "source", "unit"];
  const filters = () => filterIds.map(k => $(k).value);
  const filtered = items => K.search(items, ...filters());
  function resetFilters() { for (const id of filterIds) $(id).value = ""; }
  let shown = 0;
  function appendBatch() {
    const batch = matches.slice(shown, shown + 100);
    let prev = matches[shown - 1]?.date;
    for (const r of batch) {
      if (prev !== r.date) {
        $("list").append(node("h3", (r.date === dayNow ? "今天 · " : "") + r.date, "day"));
        prev = r.date;
      }
      $("list").append(card(r));
    }
    shown += batch.length;
    $("more").hidden = shown >= matches.length;
    $("more").textContent = "再看 " + Math.min(100, matches.length - shown) + " 笔";
  }
  $("more").onclick = () => {
    const id = matches[shown].id;
    appendBatch();
    focusCard(id);
    say("已显示 " + shown + " 笔");
  };
  function drawList() {
    matches = filtered(rows);
    shown = 0;
    $("reset").hidden = !filters().some(Boolean);
    $("count").textContent = ($("reset").hidden ? "" : "筛选后 ") + matches.length + " 笔";
    $("list").replaceChildren();
    appendBatch();
    $("list").scrollTop = 0;
    $("intro").hidden = !!state.entries.length || !!demo || broken !== null;
    $("empty").textContent = matches.length || !$("intro").hidden ? "" : broken !== null ? "请先恢复数据。" :
      rows.length ? "没有匹配的记录，试试清空筛选。" : "这个范围还没有记录。";
  }
  for (const id of filterIds) $(id).oninput = () => { drawList(); say($("count").textContent); };
  $("reset").onclick = () => { resetFilters(); drawList(); $("search").focus(); };
  function draw() {
    rows = K.inRange(state.entries, prefix());
    drawTotals();
    const source = $("source"), selected = source.value;
    const names = new Set(state.entries.map(K.platform));
    source.replaceChildren(new Option("全部平台", ""), ...Array.from(names, p => new Option(p, p)));
    if (names.has(selected)) source.value = selected;
    $("dirty").hidden = !state.dirty || !!demo;
    $("undo").hidden = !undo;
    $("undo").textContent = undo ? "撤销" + undo.label : "";
    $("demo").hidden = !demo;
    for (const id of ["backup", "import", "export", "copySummary"]) $(id).disabled = !!demo;
    $("add").disabled = broken !== null || !!demo;
    $("example").disabled = broken !== null || pending;
    $("capacity").textContent = !demo && (base?.length * 2 >= 4 * 1024 * 1024 || state.entries.length >= 4500)
      ? "已记 " + state.entries.length + " / 5000 笔，接近容量上限，请先备份。" : "";
    drawList();
  }

  function refreshDate() {
    const next = K.today();
    if (dayNow === next) return;
    const previous = prefix();
    if (month === dayNow.slice(0, 7) || (mode === "year" && month.slice(0, 4) === dayNow.slice(0, 4)))
      month = next.slice(0, 7);
    dayNow = next;
    if (previous !== prefix()) return draw();
    for (const heading of $("list").querySelectorAll(".day")) {
      const date = heading.textContent.slice(-10);
      heading.textContent = (date === next ? "今天 · " : "") + date;
    }
    if (mode === "year") drawChart();
  }
  function midnight() {
    refreshDate();
    const next = new Date();
    next.setHours(24, 0, 0, 0);
    setTimeout(midnight, next.getTime() - Date.now() + 100);
  }
  function resume() { sync(); refreshDate(); }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) resume(); });
  window.addEventListener("pageshow", resume);
  window.addEventListener("focus", resume);

  $("example").onclick = () => {
    demo = { state, undo, month, mode, filters: filters() };
    undo = null;
    month = K.today().slice(0, 7);
    mode = "month";
    state = fresh();
    state.entries = [
      ["income", "小红书", "CNY", 128000, 0, "", "菜单排版"],
      ["income", "Fiverr", "USD", 9000, 1800, "", "播客封面插画"],
      ["expense", "", "CNY", 6800, 0, "软件订阅", "设计工具月费"],
      ["income", "闲鱼", "CNY", 32000, 320, "", "手账贴纸"],
      ["refund", "闲鱼", "CNY", 2000, 0, "", "少发一包"],
      ["income", "Gumroad", "USD", 2500, 300, "", "简历模板"]
    ].map(([type, platform, currency, amount, fee, category, note], i) => ({
      id: "example-" + i, date: dayNow, created: dayNow, sequence: i, type, platform, currency, amount, fee, category, note
    }));
    resetFilters();
    draw();
    $("exit").focus();
    window.scrollTo(0, 0);
  };
  $("exit").onclick = () => {
    ({ state, undo, month, mode } = demo);
    filterIds.forEach((id, i) => { $(id).value = demo.filters[i]; });
    demo = null;
    read();
    draw();
    $("add").focus();
  };

  const fields = ["type", "currency", "amount", "fee", "date", "platform", "category", "note"];
  let original, initial, copying;
  const draft = () => Object.fromEntries(fields.map(k => [k, $(k).value]));
  function preferences() {
    try {
      const { type, currency, platform } = JSON.parse(localStorage.getItem(key + ".prefs"));
      if (Object.keys(K.types).includes(type) && K.currencies.includes(currency) &&
          typeof platform === "string" && [...platform].length <= 20) return { type, currency, platform };
    } catch {}
    return { type: "income", currency: "CNY", platform: "" };
  }
  function error(id, text = "") {
    $(id + "Error").textContent = text;
    $(id).setAttribute("aria-invalid", String(!!text));
  }
  function liveAmount() {
    const type = $("type").value, c = $("currency").value;
    $("amountLabel").textContent = type === "income" ? "客户付款 · 必填" : K.types[type] + "金额 · 必填";
    $("amount").placeholder = c === "JPY" ? "0" : "0.00";
    $("fees").hidden = type !== "income";
    $("categoryField").hidden = type !== "expense";
    $("category").required = type === "expense";
    $("refundHint").hidden = type !== "refund";
    if (type !== "income") return;
    let value = "—";
    try {
      const n = K.amount($("amount").value, c) - K.amount($("fee").value.trim() || "0", c);
      if (n >= 0) value = c + " " + fmt(n, c);
    } catch {}
    $("received").textContent = "实际到手 " + value;
  }
  for (const id of fields) {
    const p = node("p", "", "error");
    p.id = id + "Error";
    $(id).after(p);
    $(id).setAttribute("aria-describedby", p.id + (id === "fee" ? " tip" : ""));
    $(id).oninput = () => {
      error(id);
      if (["amount", "type", "currency", "fee"].includes(id)) {
        error("fee");
        liveAmount();
      }
    };
  }
  function edit(r, copy = false, date = K.today(), message = "", defaults = preferences()) {
    if (demo || broken !== null) return;
    original = copy ? null : r;
    copying = copy;
    const data = r || defaults;
    for (const k of fields) {
      $(k).value = data[k] || "";
      error(k);
    }
    $("amount").value = r ? K.format(r.amount, r.currency) : "";
    $("fee").value = r?.fee ? K.format(r.fee, r.currency) : "0";
    $("date").value = original ? r.date : date;
    initial = json(draft());
    $("editTitle").textContent = copy ? "复制一笔" : r ? "编辑记录" : "记一笔";
    $("saved").textContent = message;
    conflict("");
    $("remove").hidden = !original;
    liveAmount();
    $("editor").showModal();
    $("editor").scrollTop = 0;
    $("amount").focus();
  }
  $("add").onclick = () => edit();
  for (const id of ["amount", "fee"]) $(id).onfocus = () => $(id).select();
  const unsaved = () => initial !== json(draft()) || $("date").validity.badInput;
  $("cancel").onclick = $("editor").oncancel = e => {
    e.preventDefault();
    if (unsaved()) ask("放弃还没保存的修改？", () => $("editor").close(), "放弃修改");
    else $("editor").close();
  };
  window.addEventListener("beforeunload", e => {
    if (pending || ($("editor").open && unsaved())) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  function save(old, data, again, confirmed = false) {
    const id = old?.id || K.uid(), snapshot = json(draft());
    change(old ? "编辑" : copying ? "复制" : "新增", items => {
      if (snapshot !== json(draft())) return conflict("草稿有变化，请重新保存。");
      if (changed(old)) {
        ask("另一页已修改或删除这笔记录。将草稿另存为新记录？", () => save(null, data, again), "另存一笔");
        return;
      }
      if (!old && items.length >= K.limit) return conflict("最多保存 5000 笔，请先备份并整理记录。");
      if (!old && find(id)) return conflict("编号冲突，请重新保存。");
      const now = K.today(), warnings = [];
      if (data.date > now) warnings.push("日期在未来。");
      if (items.some(r => r.id !== id && K.duplicate(r, data))) warnings.push("可能重复，已有同日、同类型、同币种、同金额、同平台的记录。");
      if (!confirmed && warnings.length) {
        ask(warnings.join("\n") + "\n仍要保存吗？", () => save(old, data, again, true), "仍然保存");
        return;
      }
      let seq = items.reduce((max, r) => Math.max(max, r.sequence), 0);
      if (!old && seq === 2147483647) {
        // 导入的序号已用尽时，按原顺序压紧。
        items = items.sort(K.newest).map((r, i) => ({ ...r, sequence: items.length - i }));
        seq = items.length;
      }
      const row = K.clean({ ...data, id, created: old?.created || now, sequence: old?.sequence ?? seq + 1 });
      if (!row) return conflict("记录格式有误，请检查后再保存。");
      if (old) items[items.indexOf(find(id))] = row;
      else items.unshift(row);
      return items;
    }, id, $("editor"), message => {
      const { type, currency, platform } = data, prefs = { type, currency, platform };
      if (!pending) {
        try { localStorage.setItem(key + ".prefs", json(prefs)); }
        catch { $("capacity").textContent = "记录已存，偏好保存失败，请先备份。"; }
      }
      if (again && !pending) {
        edit(null, false, data.date, message, prefs);
        return true;
      }
    });
  }
  $("form").onsubmit = e => {
    e.preventDefault();
    const data = draft(), amounts = {};
    data.platform = data.platform.trim();
    data.category = data.type === "expense" ? data.category.trim() : "";
    data.fee = data.type === "income" ? data.fee.trim() || "0" : "0";
    for (const k of ["amount", "fee"]) {
      try { data[k] = K.amount(data[k], data.currency); }
      catch (e) { amounts[k] = e.message; }
    }
    const errors = { ...K.errors(data), ...amounts };
    if (!$("date").validity.valid) errors.date = "请填写有效日期";
    for (const k of fields) error(k, errors[k]);
    const first = fields.find(k => errors[k]);
    if (first) return $(first).focus();
    save(original, data, e.submitter === $("again"));
  };
  function remove(r) {
    const dialog = $("editor").open ? $("editor") : null;
    ask("删除 " + r.date + " " + K.platform(r) + " 的" + K.types[r.type] + " " + K.money(r, r.amount) + "？" +
      (dialog && unsaved() ? "未保存的修改会丢失。" : ""), () => {
      change("删除", items => {
        if (changed(r)) return (dialog ? conflict : say)("另一页已更新这笔记录，未删除。");
        return items.filter(item => item.id !== r.id);
      }, r.id, dialog);
    }, "删除");
  }
  $("remove").onclick = () => remove(original);

  function manual(text) {
    $("text").value = text;
    $("manual").showModal();
    $("text").select();
  }
  $("copySummary").onclick = async () => {
    const lines = [period(prefix()) + "收支汇总"];
    for (const [c, t] of totals) {
      lines.push("", c + " 净到手 " + fmt(t.net, c));
      for (const [k, name] of Object.entries(metrics)) lines.push(name + " " + fmt(t[k], c));
    }
    if (!totals.size) lines.push("暂无记录");
    const text = lines.join("\n");
    try { await navigator.clipboard.writeText(text); say("已复制汇总"); }
    catch { manual(text); }
  };
  function download(blob, filename) {
    const a = node("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }
  const filename = ext => "收入记账本-" + K.today().replace(/-/g, "") + "." + ext;
  $("export").onclick = () => {
    $("range").replaceChildren(new Option("全部记录", ""));
    if (prefix()) $("range").add(new Option(period(prefix()), prefix()), 0);
    $("range").value = prefix();
    $("downloads").showModal();
  };
  $("csv").onclick = () => {
    const data = K.inRange(state.entries, $("range").value).sort(K.newest);
    download(new Blob([K.csv(data)], { type: "text/csv;charset=utf-8" }), filename("csv"));
    $("downloads").close();
  };
  $("raw").onclick = () => {
    download(new Blob([broken], { type: "text/plain" }), "收入记账本-原始内容.txt");
    kept = true;
  };
  const backupText = () => json({ version: 1, entries: state.entries });
  const backupFile = text => new File([text], filename("json"), { type: "application/json" });
  $("backup").onclick = () => {
    $("exportError").textContent = "";
    $("share").hidden = true;
    try {
      if (navigator.maxTouchPoints && navigator.share && navigator.canShare({ files: [backupFile(backupText())] })) $("share").hidden = false;
    } catch {}
    $("exporter").showModal();
  };
  async function backup(action) {
    const text = backupText();
    try {
      const file = backupFile(text);
      if (action === "share") await navigator.share({ files: [file] });
      else if (action === "download") download(file, file.name);
      else {
        try { await navigator.clipboard.writeText(text); }
        catch {
          $("exporter").close();
          manual(text);
          return;
        }
        say("已复制备份，请粘贴到安全的位置保存");
      }
    } catch (e) {
      if (e.name !== "AbortError") $("exportError").textContent = "操作失败，请试试复制备份文字。";
      return;
    }
    $("exporter").close();
    locked(() => {
      if (read() && backupText() === text && state.dirty) {
        state.dirty = false;
        write(true);
      }
      draw();
    });
    if (action === "download") say("已请求下载，请确认文件已保存");
  }
  for (const action of ["download", "copyBackup", "share"]) $(action).onclick = () => backup(action);

  let incoming, compared;
  function report(message = "") {
    $("importError").textContent = message;
    $("report").textContent = "";
    $("choices").hidden = true;
    $("merge").disabled = $("replace").disabled = true;
    if (!incoming) return;
    compared = state.entries;
    const result = K.merge(state.entries, incoming.entries);
    $("choices").hidden = !result.conflicts;
    $("report").textContent = "新增 " + result.added + " 笔，重复 " + (result.repeated + incoming.repeated) +
      " 笔，无效 " + incoming.invalid + " 笔，内容冲突 " + result.conflicts + " 笔。全部替换后保留 " + incoming.entries.length + " 笔。";
    const now = K.today();
    if (incoming.entries.some(r => r.date > now)) $("report").textContent += "备份中有未来日期，请核对。";
    $("merge").disabled = broken !== null || result.entries.length > K.limit ||
      !(result.added || (result.conflicts && $("choice").value === "backup"));
    $("replace").disabled = incoming.entries.length > K.limit || (!incoming.entries.length && !!incoming.invalid);
    if (incoming.entries.length > K.limit) $("importError").textContent = "备份超过 5000 笔，请缩小导入范围。";
    else if (result.entries.length > K.limit) $("importError").textContent = "合并后超过 5000 笔，请缩小导入范围。";
  }
  function analyze(text) {
    incoming = null;
    $("choice").value = "local";
    try { if (text) incoming = K.parse(text); report(); }
    catch (e) { report(e.message); }
  }
  $("choice").onchange = () => report();
  $("import").onclick = () => {
    $("file").value = $("paste").value = "";
    analyze("");
    $("importer").showModal();
  };
  $("paste").oninput = () => { $("file").value = ""; analyze($("paste").value); };
  $("file").onchange = async () => {
    const file = $("file").files[0];
    if (!file) return;
    $("paste").value = "";
    incoming = null;
    if (file.size > K.maxBytes) return report("备份超过 12 MB");
    report();
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      if ($("file").files[0] === file) analyze(text || " ");
    } catch { if ($("file").files[0] === file) report("无法读取文件，请选择 UTF-8 格式的 JSON 备份"); }
  };
  function applyImport(replace, expected) {
    const useBackup = replace || $("choice").value === "backup", preview = incoming;
    change(replace ? "替换" : "导入", items => {
      if (!incoming || incoming !== preview || expected !== state.entries) { report("本机记录有变化，请核对数量后重新选择。"); return; }
      const result = K.merge(items, incoming.entries, useBackup, replace);
      if (result.entries.length <= K.limit) return result.entries;
    }, null, $("importer"));
  }
  $("importer").onclose = () => {
    $("file").value = $("paste").value = "";
    incoming = compared = null;
  };
  $("merge").onclick = () => {
    const expected = compared, now = K.today();
    const apply = () => applyImport(false, expected);
    if (incoming.entries.some(r => r.date > now)) ask("备份中有未来日期，仍要合并吗？", apply, "合并");
    else apply();
  };
  $("replace").onclick = () => {
    const expected = compared;
    ask("确定全部替换？当前 " + state.entries.length + " 笔将换成备份中的 " + incoming.entries.length +
      " 笔，备份中没有的记录将删除。" + ($("choices").hidden ? "" : "内容不同的以备份为准。"),
      () => applyImport(true, expected));
  };
  read();
  draw();
  midnight();
})();
