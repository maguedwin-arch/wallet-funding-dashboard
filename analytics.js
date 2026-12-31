/* Pure calculations shared by the offline dashboard and the Node test suite. */
'use strict';

const Wallet = (() => {
  const success = new Set(['SUCCESS', 'SUCCEEDED', 'COMPLETE', 'COMPLETED']);
  const failure = new Set(['FAILED', 'FAILURE', 'DECLINED', 'REJECTED', 'CANCELLED', 'CANCELED']);
  const day = 86400000;
  const iso = ms => new Date(ms).toISOString().slice(0, 10);
  const midnight = ms => Math.floor(ms / day) * day;
  const total = (rows, field) => rows.reduce((s, row) => s + row[field], 0);
  const normalize = s => String(s ?? '').trim().toLowerCase().replace(/[_ -]+/g, ' ');

  const fields = {
    channel: ['channel', 'rail', 'corridor'],
    sender: ['sender id', 'source account', 'sender'],
    currency: ['currency', 'destination currency'],
    amount: ['destination amount', 'amount'],
    status: ['status', 'outcome'],
    created: ['date created', 'timestamp', 'created at', 'date'],
    id: ['transaction id', 'transaction reference', 'reference', 'ref no'],
    modified: ['date modified', 'updated at'],
    external: ['external ref', 'external reference']
  };
  const required = ['channel', 'sender', 'currency', 'amount', 'status', 'created'];

  function parseCSV(text) {
    const rows = [];
    let row = [], field = '', quoted = false;
    text = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === '"') {
        if (quoted && text[i + 1] === '"') { field += '"'; i++; }
        else quoted = !quoted;
      } else if (!quoted && (c === ',' || c === '\n')) {
        row.push(field.trim());
        field = '';
        if (c === '\n') {
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else field += c;
    }
    if (quoted) throw Error('A quoted CSV field was left open.');
    row.push(field.trim());
    if (row.some(Boolean)) rows.push(row);
    const headers = rows.shift() || [];
    if (!headers.length || !rows.length) throw Error('Include a header row and at least one transaction.');
    const names = headers.map(normalize);
    const mapping = {};
    for (const [key, aliases] of Object.entries(fields)) {
      mapping[key] = aliases.map(a => names.indexOf(a)).find(i => i >= 0) ?? -1;
    }
    return { headers, rows, mapping };
  }

  // Unzoned timestamps are interpreted as UTC, including dates without a time.
  function timestamp(text) {
    const match = /^(\d{4}-\d\d-\d\d)(?:[ T](\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?)(Z|[+-]\d\d:\d\d)?)?$/.exec(text);
    if (!match) return NaN;
    const date = Date.parse(match[1]);
    if (!Number.isFinite(date) || iso(date) !== match[1]) return NaN;
    return match[2] ? Date.parse(match[1] + 'T' + match[2] + (match[3] || 'Z')) : date;
  }

  function processCSV({ rows, mapping: m, headers }) {
    if (required.some(k => !Number.isInteger(m[k]) || m[k] < 0) ||
        new Set(required.map(k => m[k])).size !== required.length) {
      throw Error('Choose a different column for each required field.');
    }
    const audit = [], byKey = new Map();
    let invalid = 0, excluded = 0;
    for (const row of rows) {
      const get = k => row[m[k]] || '';
      const status = get('status').toUpperCase();
      if (row.length !== headers.length) { invalid++; continue; }
      if (!success.has(status) && !failure.has(status)) { excluded++; continue; }
      const created = timestamp(get('created'));
      const currency = get('currency').toUpperCase();
      const channel = get('channel');
      const sender = normalize(get('sender'));
      const value = get('amount');
      const amount = Number(value.replaceAll(',', ''));
      if (!Number.isFinite(created) || !channel || !sender || !/^[A-Z]{3}$/.test(currency) ||
          !/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(value) || !Number.isFinite(amount) || amount <= 0) {
        invalid++;
        continue;
      }
      const modified = timestamp(get('modified'));
      const item = {
        channel, sender, currency, amount, created, ok: success.has(status),
        updated: Number.isFinite(modified) ? modified : created
      };
      const id = get('id');
      const key = JSON.stringify(id ? [currency, id] :
        [currency, get('external'), channel, sender, amount, created]);
      const prev = byKey.get(key);
      const keep = prev && prev.updated > item.updated ? prev : item;
      if (prev) {
        const drop = keep === prev ? item : prev;
        audit.push({ rule: id ? 'Transaction ID' : 'Exact fields', id: id || '—',
          currency, amount: drop.amount, created: drop.created, kept: keep.ok, dropped: drop.ok });
      }
      byKey.set(key, keep);
    }
    const records = [...byKey.values()].sort((a, b) => a.created - b.created);
    return { records, audit, invalid, excluded, count: rows.length };
  }

  // Link to the most recent open failure for a sender on the same channel.
  // A successful attempt closes one case. Each open case contributes at most once.
  function groupRetries(records, hours, tolerance) {
    const groups = new Map(), cases = [];
    for (const tx of records) {
      const key = JSON.stringify([tx.currency, tx.channel, tx.sender]);
      const open = (groups.get(key) || []).filter(c => tx.created - c.last <= hours * 3600000);
      const index = open.findLastIndex(c =>
        Math.abs(tx.amount - c.amount) <= Math.max(tx.amount, c.amount) * tolerance / 100);
      const match = index < 0 ? null : open.splice(index, 1)[0];
      if (match) {
        match.last = tx.created;
        match.attempts++;
        match.recovered = tx.ok;
        if (!tx.ok) open.push(match);
      } else if (!tx.ok) {
        const item = { channel: tx.channel, amount: tx.amount, created: tx.created,
          last: tx.created, attempts: 1, recovered: false };
        cases.push(item);
        open.push(item);
      }
      if (open.length) groups.set(key, open);
      else groups.delete(key);
    }
    return cases;
  }

  function summarize(records, opts) {
    const { start, end, windowDays, hours, tolerance, includeOpen, cycle, reserve, balance } = opts;
    const n = 1 + Math.round((end - start) / day);
    if (n < 1 || n > 3660 || !Number.isFinite(n)) throw Error('Select a range of 1 to 3,660 days.');
    const daily = Array.from({ length: n }, (_, i) => ({
      date: start + i * day, paid: 0, volume: 0, failed: 0, failedValue: 0, open: 0, demand: 0
    }));
    const txs = records.filter(x => x.created >= start && x.created < end + day);
    if (new Set(txs.map(x => x.currency)).size > 1) throw Error('Choose a single currency.');
    const cases = groupRetries(txs, hours, tolerance);
    const channels = new Map();
    const period = windowDays ? Math.min(n, windowDays) : n;
    const cutoff = end - (period - 1) * day;
    const at = x => daily[(midnight(x.created) - start) / day];
    for (const x of txs) {
      if (!channels.has(x.channel)) channels.set(x.channel, {
        name: x.channel, paid: 0, volume: 0, failed: 0, recovered: 0, single: 0, repeated: 0, open: 0, recent: 0
      });
      const channel = channels.get(x.channel), d = at(x);
      if (x.ok) {
        d.paid++; channel.paid++;
        d.volume += x.amount; channel.volume += x.amount;
        if (x.created >= cutoff) channel.recent += x.amount;
      } else {
        d.failed++; channel.failed++; d.failedValue += x.amount;
      }
    }
    for (const c of cases) {
      const channel = channels.get(c.channel);
      if (c.recovered) { channel.recovered++; continue; }
      channel[c.attempts === 1 ? 'single' : 'repeated']++;
      channel.open += c.amount;
      at(c).open += c.amount;
      if (includeOpen && c.created >= cutoff) channel.recent += c.amount;
    }
    for (const d of daily) d.demand = d.volume + (includeOpen ? d.open : 0);
    const rates = [...channels.values()];
    const runRate = total(rates, 'recent') / period;
    const projected = runRate * cycle, buffer = projected * reserve / 100;
    const opening = projected + buffer;
    for (const c of rates) {
      c.projected = c.recent / period * cycle;
      c.opening = c.projected * (1 + reserve / 100);
    }
    return {
      daily, channels: rates, period, cases: cases.length, recovered: total(rates, 'recovered'),
      paid: total(daily, 'paid'), volume: total(daily, 'volume'), failed: total(daily, 'failed'),
      open: total(daily, 'open'), runRate, projected, buffer, opening, topUp: Math.max(0, opening - balance)
    };
  }

  function annual(records, year, { hours, tolerance, includeOpen, count }) {
    const start = Date.UTC(year, 0, 1), next = Date.UTC(year + 1, 0, 1);
    const txs = records.filter(x => x.created >= start && x.created < next);
    if (new Set(txs.map(x => x.currency)).size > 1) throw Error('Choose a single currency.');
    const months = Array(12).fill(0), quarters = Array(4).fill(0);
    const weeks = [];
    let date = start;
    while (date < next) {
      const days = 7 - (new Date(date).getUTCDay() + 6) % 7;
      const end = weeks.length === 51 ? next : Math.min(next, date + days * day);
      weeks.push({ from: iso(date), to: iso(end - day), end, value: 0 });
      date = end;
    }
    function add(x) {
      const month = new Date(x.created).getUTCMonth();
      const value = count ? 1 : x.amount;
      weeks.find(w => x.created < w.end).value += value;
      months[month] += value;
      quarters[Math.floor(month / 3)] += value;
    }
    txs.filter(x => x.ok).forEach(add);
    if (includeOpen) groupRetries(txs, hours, tolerance).filter(c => !c.recovered).forEach(add);
    return { weeks, months, quarters };
  }

  return { parseCSV, processCSV, summarize, annual, day, iso, midnight, required, groupRetries };
})();

if (typeof module !== 'undefined') module.exports = Wallet;
