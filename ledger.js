(() => {
  "use strict";
  const limit = 5000, maxBytes = 12 * 1024 * 1024;
  const types = { income: "收入", expense: "支出", refund: "退款" };
  const currencies = ["CNY", "USD", "EUR", "GBP", "HKD", "JPY"];
  const uid = () => Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
  const pad = n => String(n).padStart(2, "0");
  const dateText = (y, m, d) => String(y).padStart(4, "0") + "-" + pad(m) + "-" + pad(d);
  const today = (d = new Date()) => dateText(d.getFullYear(), d.getMonth() + 1, d.getDate());
  const utcDay = ms => {
    const d = new Date(ms);
    return dateText(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  };
  function midnight(day) {
    const [y, m, d] = day.split("-").map(Number);
    // Date.UTC 把 0–99 年当成 1900–1999 年，先移一个公历周期。
    return y < 100 ? Date.UTC(y + 400, m - 1, d) - 146097 * 86400000 : Date.UTC(y, m - 1, d);
  }
  const validDate = s => typeof s === "string" && /^\d{4}-\d\d-\d\d$/.test(s) &&
    !s.startsWith("0000") && utcDay(midnight(s)) === s;
  // 单笔最多 99,999,999,999 分，5000 笔之和也在安全整数范围内。
  const maxAmount = c => c === "JPY" ? 999999999 : 99999999999;
  function amount(input, c) {
    const s = input.trim().replace(/[０-９，．]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 65248)).replace(/。/g, ".");
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(s)) throw Error("请输入非负金额，逗号只能分隔千位");
    const [whole, part = ""] = s.replace(/,/g, "").split(".");
    if (c === "JPY" && part) throw Error("JPY 只能填整数");
    if (part.length > 2) throw Error("最多填两位小数");
    const value = Number(whole + (c === "JPY" ? "" : part.padEnd(2, "0")));
    if (value > maxAmount(c)) throw Error("上限 " + (c === "JPY" ? "999,999,999" : "999,999,999.99"));
    return value;
  }
  function format(value, c, group = false) {
    if (value < 0) return "-" + format(-value, c, group);
    const s = String(value).padStart(3, "0");
    const whole = c === "JPY" ? String(value) : s.slice(0, -2);
    return (group ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : whole) + (c === "JPY" ? "" : "." + s.slice(-2));
  }
  const money = (r, value) => r.currency + " " + format(value, r.currency, true);
  const net = r => r.type === "income" ? r.amount - r.fee : -r.amount;
  const platform = r => r.platform.trim() || "未填平台";
  const inRange = (entries, prefix = "") => entries.filter(r => r.date.startsWith(prefix));
  const newest = (a, b) => a.date === b.date ? b.sequence - a.sequence : a.date < b.date ? 1 : -1;
  const fold = s => s.normalize("NFKC").toLowerCase().replace(/。/g, ".");
  function search(entries, query = "", type = "", source = "", currency = "") {
    const words = fold(query).split(/\s+/).filter(Boolean);
    return entries.filter(r => {
      if ((type && r.type !== type) || (currency && r.currency !== currency) ||
          (source && platform(r) !== source)) return false;
      if (!words.length) return true;
      const text = fold([platform(r), r.category, r.note, format(r.amount, r.currency),
        format(r.amount, r.currency, true)].join("\n"));
      return words.every(word => text.includes(word));
    }).sort(newest);
  }

  const totals = () => ({ income: 0, fee: 0, refund: 0, expense: 0, net: 0 });
  const emptySummary = () => ({ ...totals(), platforms: new Map(), categories: new Map() });
  function count(t, r) {
    t[r.type] += r.amount;
    t.fee += r.fee;
    t.net += net(r);
  }
  // prefix 为 YYYY-MM、YYYY 或空串。用户输入的分组名只作 Map 的键。
  function summary(entries, prefix = "") {
    const result = new Map();
    for (const r of entries) {
      if (!r.date.startsWith(prefix)) continue;
      if (!result.has(r.currency)) result.set(r.currency, emptySummary());
      const t = result.get(r.currency), p = platform(r);
      if (!t.platforms.has(p)) t.platforms.set(p, totals());
      count(t, r);
      count(t.platforms.get(p), r);
      if (r.type === "expense") t.categories.set(r.category, (t.categories.get(r.category) || 0) + r.amount);
    }
    return result;
  }
  function months(entries, year, currency, day = today()) {
    const values = Array.from({ length: 12 }, (_, i) => year + "-" + pad(i + 1) <= day.slice(0, 7) ? 0 : null);
    for (const r of entries) {
      if (r.currency !== currency || r.date.slice(0, 4) !== String(year)) continue;
      const i = Number(r.date.slice(5, 7)) - 1;
      if (values[i] !== null) values[i] += net(r);
    }
    return values;
  }

  function errors(r) {
    const result = {};
    if (!Object.keys(types).includes(r.type)) result.type = "请选择类型";
    if (!currencies.includes(r.currency)) result.currency = "请选择币种";
    if (!validDate(r.date)) result.date = "请填写有效日期";
    if (!Number.isSafeInteger(r.amount) || r.amount <= 0 || r.amount > maxAmount(r.currency))
      result.amount = "金额要大于 0，且不超过单笔上限";
    if (!Number.isSafeInteger(r.fee) || r.fee < 0 || (r.type !== "income" && r.fee !== 0))
      result.fee = "只有收入能填手续费，不能为负数";
    else if (r.fee > r.amount) result.fee = "手续费不能超过客户付款";
    for (const [key, size, label] of [["platform", 20, "平台"], ["category", 12, "分类"], ["note", 200, "备注"]]) {
      const s = r[key];
      if (typeof s !== "string" || (key !== "note" && /[\r\n]/.test(s)) || [...s].length > size)
        result[key] = label + "最多 " + size + " 字";
    }
    if (!result.category && (r.type === "expense" ? !r.category.trim() : r.category !== ""))
      result.category = "请为支出填写分类，收入和退款不用填";
    return result;
  }

  const keys = ["id", "type", "date", "currency", "amount", "fee", "platform", "category", "note", "created", "sequence"];
  function clean(row) {
    if (!row || typeof row !== "object" || Array.isArray(row)) return null;
    const { id, created, sequence } = row;
    if (typeof id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id) ||
        !validDate(created) || !Number.isSafeInteger(sequence) || sequence < 0 || sequence > 2147483647) return null;
    const r = {};
    for (const key of keys) r[key] = row[key];
    return Object.keys(errors(r)).length ? null : r;
  }
  const same = (a, b) => !!a && !!b && keys.every(k => a[k] === b[k]);
  const duplicate = (a, b) => ["date", "type", "currency", "amount", "platform"].every(k => a[k] === b[k]);
  const pack = (entries, dirty) => JSON.stringify({ version: 1, dirty, entries: entries.map(r => keys.map(k => r[k])) });
  function parse(raw, local = false) {
    if (!local) {
      let size = 0;
      for (const ch of raw) {
        const n = ch.codePointAt(0);
        size += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
        if (size > maxBytes) throw Error("备份超过 12 MB");
      }
    }
    let data;
    try { data = JSON.parse(raw.replace(/^\uFEFF/, "")); } catch { throw Error("无法读取 JSON，请检查备份是否完整"); }
    if (data?.version !== 1 || !Array.isArray(data.entries)) throw Error("请选择收入记账本的第 1 版备份");
    const entries = [], seen = new Map();
    let invalid = 0, repeated = 0;
    for (let row of data.entries) {
      if (local && Array.isArray(row) && row.length === keys.length)
        row = Object.fromEntries(keys.map((k, i) => [k, row[i]]));
      const r = clean(row);
      if (!r) invalid++;
      else if (seen.has(r.id)) {
        if (same(seen.get(r.id), r)) repeated++;
        else invalid++; // 文件内同一编号只取首个有效版本
      } else {
        entries.push(r);
        seen.set(r.id, r);
      }
    }
    if (local && (invalid || repeated || entries.length > limit || ("dirty" in data && typeof data.dirty !== "boolean")))
      throw Error("本机数据异常");
    return { entries, invalid, repeated, dirty: data.dirty === true };
  }
  function merge(current, incoming, useBackup = false, replace = false) {
    const byId = new Map(current.map(r => [r.id, r]));
    const result = replace ? new Map() : new Map(byId);
    let added = 0, repeated = 0, conflicts = 0;
    for (const r of incoming) {
      const old = byId.get(r.id);
      if (!old) added++;
      else if (same(old, r)) repeated++;
      else conflicts++;
      result.set(r.id, !old || useBackup ? r : old);
    }
    return { entries: [...result.values()], added, repeated, conflicts };
  }

  function csv(entries) {
    const quote = (value, i) => {
      const protect = (i < 5 || i > 7) && /^[^\S\t\r\n]*[=+\-@\t\r\n＝＋－＠]/u.test(value);
      return '"' + (protect ? "'" : "") + value.replace(/"/g, '""') + '"';
    };
    const rows = [["日期","类型","平台","分类","币种","金额","手续费","净额","备注"]];
    for (const r of entries) rows.push([r.date, types[r.type], r.platform, r.category, r.currency,
      ...[r.amount, r.fee, net(r)].map(n => format(n, r.currency)), r.note]);
    return "\uFEFF" + rows.map(row => row.map(quote).join(",")).join("\r\n") + "\r\n";
  }
  globalThis.LedgerKit = { limit, maxBytes, currencies, types, uid, today, validDate, amount, format, money,
    net, platform, inRange, newest, search, emptySummary, summary, months, errors, clean, same, duplicate, pack, parse, merge, csv };
})();
