'use strict';
const $ = id => document.getElementById(id);
const { day, iso, parseCSV, processCSV, summarize, annual } = Wallet;
const format = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format;
const currencyFormat = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const money = v => $('currency').value + ' ' + currencyFormat.format(v);
const pct = (part, all) => all ? (100 * part / all).toFixed(1) + '%' : '—';
const sum = (a, fn) => a.reduce((acc, x) => acc + fn(x), 0);
const monthNames = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
let pending, records = [], annualMode = false, loadNumber = 0;

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function cards(id, data) {
  $(id).replaceChildren(...data.map(([label, value]) => {
    const card = document.createElement('div');
    card.append(element('span', label), element('strong', value));
    return card;
  }));
}

function table(id, headings, rows) {
  const grid = document.createElement('table');
  const head = grid.createTHead().insertRow();
  headings.forEach(label => head.append(element('th', label)));
  const body = grid.createTBody();
  for (const values of rows) {
    const row = body.insertRow();
    values.forEach(value => row.append(element('td', value)));
  }
  $(id).replaceChildren(grid);
}

function csvDownload(name, rows) {
  const quote = x => '"' + String(x).replaceAll('"', '""') + '"';
  const text = rows.map(row => row.map(quote).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function demo() {
  const rows = [['Transaction ID', 'Channel', 'Sender ID', 'Currency', 'Amount', 'Status', 'Date created', 'Date modified']];
  const start = Date.UTC(2025, 0, 1);
  for (let i = 0; i < 90; i++) {
    for (let j = 0; j < 5; j++) {
      const n = i * 5 + j;
      const at = start + i * day + (9 + 2 * j) * 3600000;
      const time = mins => new Date(at + mins * 60000).toISOString();
      const row = ['DEMO-' + n, n % 3 ? 'North' : 'South', 'Group-' + (n % 17), 'USD',
        40 + (n * 37) % 400, n % 8 ? 'SUCCESS' : 'FAILED', time(0), time(1)];
      rows.push(row);
      if (n % 8 === 0 && n % 32 !== 0) {
        rows.push(['RETRY-' + n, ...row.slice(1, 5), n % 24 ? 'SUCCESS' : 'FAILED', time(20), time(21)]);
      }
      if (n % 51 === 0) rows.push(row.slice());
    }
  }
  return rows;
}

function status(text, error = false) {
  $('status').classList.toggle('error', error);
  $('status').textContent = text;
}

function clearReport() {
  pending = null;
  records = [];
  $('dashboard').hidden = $('audit').hidden = $('mapBox').hidden = true;
  $('reset').hidden = false;
  $('balance').value = '0';
  $('error').textContent = '';
  $('file').value = '';
  $('audit').open = false;
  for (const id of ['trend', 'values', 'counts']) $(id).width = 0;
  $('from').value = $('to').value = '';
  $('dailyExport').onclick = $('weeklyExport').onclick = null;
  for (const id of ['auditTable', 'mapping', 'currency', 'channel', 'year', 'funding', 'formula',
    'daily', 'outlook', 'allocation', 'totals', 'retries', 'weeks', 'quarters', 'months']) {
    $(id).replaceChildren();
  }
  status('');
}

function importReport(text) {
  clearReport();
  try {
    pending = parseCSV(text);
    const { headers, mapping } = pending;
    for (const key of Wallet.required) {
      const label = element('label', key === 'created' ? 'Date created' : key[0].toUpperCase() + key.slice(1));
      const select = document.createElement('select');
      select.id = 'field-' + key;
      select.add(new Option('Choose column', '-1'));
      headers.forEach((h, i) => select.add(new Option(h || 'Column ' + (i + 1), String(i))));
      select.value = String(mapping[key]);
      label.append(select);
      $('mapping').append(label);
    }
    $('mapBox').hidden = false;
    $('mapBox').open = Wallet.required.some(k => mapping[k] < 0);
    if ($('mapBox').open) return status('Check the column mapping, then select Apply mapping.');
    applyMapping();
  } catch (e) { status(e.message, true); }
}

function applyMapping() {
  $('dashboard').hidden = $('audit').hidden = true;
  records = [];
  try {
    for (const key of Wallet.required) pending.mapping[key] = Number($('field-' + key).value);
    const data = processCSV(pending);
    const { count, excluded, invalid, audit } = data;
    records = data.records;
    status([count + ' rows', records.length + ' retained', excluded + ' other statuses',
      invalid + ' invalid', audit.length + ' duplicates removed'].join('  ·  '));
    $('audit').hidden = !audit.length;
    $('auditTitle').textContent = 'Duplicate audit · ' + Math.min(audit.length, 500) + ' of ' + audit.length;
    const outcome = ok => ok ? 'Success' : 'Failure';
    table('auditTable', ['Rule', 'ID', 'Dropped amount', 'Date', 'Kept', 'Dropped'],
      audit.slice(0, 500).map(x => [x.rule, x.id, x.currency + ' ' + format(x.amount),
        iso(x.created), outcome(x.kept), outcome(x.dropped)]));
    $('mapBox').open = !records.length;
    if (!records.length) return status($('status').textContent + '. Check dates, amounts and statuses.', true);
    $('currency').replaceChildren(...[...new Set(records.map(x => x.currency))].sort().map(c => new Option(c, c)));
    $('dashboard').hidden = false;
    setCurrency();
    switchView(false);
  } catch (e) { status(e.message, true); }
}

function currencyRows() {
  return records.filter(r => r.currency === $('currency').value);
}

function setCurrency() {
  const rows = currencyRows();
  const channels = [...new Set(rows.map(x => x.channel))].sort();
  $('channel').replaceChildren(new Option('All channels', ''), ...channels.map(c => new Option(c, c)));
  $('balance').value = '0';
  $('from').value = iso(rows[0].created);
  $('to').value = iso(rows.at(-1).created);
  const years = [...new Set(rows.map(r => iso(r.created).slice(0, 4)))].reverse();
  $('year').replaceChildren(...years.map(y => new Option(y, y)));
}

function switchView(showAnnual) {
  annualMode = showAnnual;
  $('annualTab').setAttribute('aria-pressed', String(showAnnual));
  $('overviewTab').setAttribute('aria-pressed', String(!showAnnual));
  $('overview').hidden = showAnnual;
  $('annual').hidden = !showAnnual;
  render();
}

function numeric(id) {
  const input = $(id);
  if (input.value === '' || !input.checkValidity()) throw Error('Check the highlighted numeric settings.');
  return Number(input.value);
}

function render() {
  if (!records.length) return;
  $('error').textContent = '';
  $('results').hidden = true;
  $('funding').replaceChildren();
  $('formula').textContent = '';
  $('weeklyExport').disabled = true;
  for (const id of ['weeks', 'months', 'quarters']) $(id).replaceChildren();
  $('trend').hidden = true;
  try {
    const rows = currencyRows().filter(x => !$('channel').value || x.channel === $('channel').value);
    const opts = { hours: numeric('hours'), tolerance: numeric('tolerance'), includeOpen: $('basis').value === 'open' };
    if (annualMode) return showYear(rows, opts);
    const start = Date.parse($('from').value), end = Date.parse($('to').value);
    const cycle = numeric('cycle'), reserve = numeric('reserve'), balance = numeric('balance');
    const report = summarize(rows, { ...opts, start, end, cycle, reserve, balance, windowDays: +$('window').value });
    if (!report.paid && !report.failed) throw Error('No transactions match these dates and channel.');
    $('results').hidden = false;
    cards('funding', [
      ['Estimated top-up', money(report.topUp)], [cycle + '-day demand', money(report.projected)],
      ['Reserve', money(report.buffer)], ['Opening target', money(report.opening)], ['Current balance', money(balance)]
    ]);
    $('formula').textContent = money(report.runRate) + ' per day over ' + report.period +
      ' days × ' + cycle + ' days, plus ' + reserve + '% reserve, less your balance. The top-up cannot fall below zero.';
    showOutlook(report, end);
    showActivity(report);
  } catch (e) { $('error').textContent = e.message; }
}

function showOutlook(report, end) {
  const d = new Date(end), y = d.getUTCFullYear(), m = d.getUTCMonth();
  const q = Math.floor(m / 3) * 3;
  const observed = sum(report.daily.filter(a => a.date >= Date.UTC(y, q, 1)), a => a.demand);
  const daysLeft = nextMonth => (Date.UTC(y, nextMonth, 1) - end) / day - 1;
  const forecast = days => report.runRate * days;
  cards('outlook', [
    ['Next 7 days', money(forecast(7))],
    ['Next 14 days', money(forecast(14))],
    ['Rest of month', money(forecast(daysLeft(m + 1)))],
    ['Next month', money(forecast(new Date(Date.UTC(y, m + 2, 0)).getUTCDate()))],
    ['Quarter close', money(observed + forecast(daysLeft(q + 3)))]
  ]);
  table('allocation', ['Channel', 'Cycle demand', 'Reserve', 'Opening allocation', 'Share'],
    report.channels.map(c => [c.name, money(c.projected), money(c.opening - c.projected),
      money(c.opening), pct(c.opening, report.opening)]));
}

function showActivity(r) {
  cards('totals', [
    ['Successful payouts', format(r.paid)], ['Paid value', money(r.volume)],
    ['Average payout', r.paid ? money(r.volume / r.paid) : '—'], ['Failed attempts', format(r.failed)],
    ['Attempt success', pct(r.paid, r.failed + r.paid)], ['Unrecovered', money(r.open)]
  ]);
  table('retries', ['Channel', 'Successful', 'Paid value', 'Failed attempts', 'Recovered cases',
    'Recovery rate', 'No retry', 'Still failed', 'Unrecovered'],
    r.channels.map(c => [c.name, c.paid, money(c.volume), c.failed, c.recovered,
      pct(c.recovered, c.single + c.repeated + c.recovered), c.single, c.repeated, money(c.open)]));
  const heading = ['Date', 'Paid count', 'Paid amount', 'Failed count', 'Failed amount', 'Unrecovered', 'Demand'];
  const rows = r.daily.map(x => [iso(x.date), x.paid, x.volume, x.failed, x.failedValue, x.open, x.demand]);
  table('daily', heading, rows.slice().reverse().map(([date, ...values]) => [date, ...values.map(format)]));
  $('dailyExport').onclick = () => csvDownload('daily-' + $('currency').value, [heading, ...rows]);
  const labels = rows.map(x => x[0]);
  plot('values', labels, [r.daily.map(x => x.volume), r.daily.map(x => x.open)]);
  plot('counts', labels, [r.daily.map(x => x.paid), r.daily.map(x => x.failed)]);
}

function showYear(rows, opts) {
  const year = Number($('year').value);
  const count = $('metric').value === 'count';
  if (!rows.some(r => new Date(r.created).getUTCFullYear() === year)) throw Error('No rows for this channel and year.');
  const report = annual(rows, year, { ...opts, count });
  const display = count ? format : money;
  const metric = count ? 'Count' : $('currency').value;
  cards('quarters', report.quarters.map((v, i) => ['Q' + (i + 1) + ' · ' + year, display(v)]));
  table('months', ['Month', 'Quarter', metric], report.months.map((v, i) =>
    [monthNames[i], 'Q' + (Math.floor(i / 3) + 1), display(v)]));
  const header = ['Week', 'From', 'Through', metric];
  const weekly = report.weeks.map((w, i) => ['W' + (i + 1), w.from, w.to, w.value]);
  table('weeks', header, weekly.map(([w, a, b, v]) => [w, a, b, display(v)]));
  $('weeklyExport').disabled = false;
  $('weeklyExport').onclick = () => csvDownload('weekly-' + year + '-' + metric, [header, ...weekly]);
  $('trend').hidden = false;
  plot('trend', weekly.map(w => w[0]), [report.weeks.map(w => w.value)]);
}

function plot(id, labels, series) {
  const canvas = $(id), ctx = canvas.getContext('2d');
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  const w = Math.max(200, canvas.clientWidth), h = 210;
  canvas.width = w * ratio;
  canvas.height = h * ratio;
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const max = Math.max(1, ...series.flat()) * 1.05;
  const x = i => 55 + (w - 78) * (labels.length > 1 ? i / (labels.length - 1) : 0.5);
  const y = v => h - 32 - (h - 50) * v / max;
  const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
  ctx.font = '11px system-ui';
  ctx.fillStyle = '#506481';
  ctx.strokeStyle = '#dce3ef';
  for (let i = 0; i <= 4; i++) {
    const v = max * i / 4;
    ctx.beginPath();
    ctx.moveTo(50, y(v));
    ctx.lineTo(w - 20, y(v));
    ctx.stroke();
    ctx.fillText(compact.format(v), 2, y(v) + 4);
  }
  ctx.textAlign = 'center';
  const ticks = Math.min(labels.length, Math.max(2, Math.floor((w - 60) / 85)));
  for (let j = 0; j < ticks; j++) {
    const i = Math.round(j * (labels.length - 1) / Math.max(1, ticks - 1));
    ctx.fillText(labels[i], Math.min(w - 36, x(i)), h - 9);
  }
  series.forEach((values, index) => {
    ctx.lineWidth = 2;
    ctx.strokeStyle = ctx.fillStyle = index ? '#aa491b' : '#2d51c6';
    ctx.setLineDash(index ? [5, 4] : []);
    ctx.beginPath();
    values.forEach((v, i) => i ? ctx.lineTo(x(i), y(v)) : ctx.moveTo(x(i), y(v)));
    if (values.length === 1) ctx.fillRect(x(0) - 3, y(values[0]) - 3, 6, 6);
    ctx.stroke();
  });
}

$('file').onchange = async event => {
  const file = event.target.files[0];
  if (!file) return;
  const current = ++loadNumber;
  clearReport();
  status('Reading CSV…');
  try {
    const text = await file.text();
    if (current === loadNumber) importReport(text);
  } catch { if (current === loadNumber) status('Could not read this file.', true); }
};
$('apply').onclick = applyMapping;
$('sample').onclick = () => {
  loadNumber++;
  importReport(demo().map(row => row.join(',')).join('\n'));
};
$('template').onclick = () => csvDownload('sample-transactions', demo());
$('reset').onclick = () => {
  loadNumber++;
  clearReport();
  $('reset').hidden = true;
};
$('overviewTab').onclick = () => switchView(false);
$('annualTab').onclick = () => switchView(true);
$('dashboard').onchange = e => {
  if (e.target === $('currency')) setCurrency();
  if (e.target === $('channel')) $('balance').value = '0';
  render();
};
let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(render, 180);
});
