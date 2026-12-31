'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const W = require('./analytics.js');

const header = 'Transaction ID,Channel,Sender ID,Currency,Amount,Status,Date created,Date modified';
const read = rows => W.processCSV(W.parseCSV([header, ...rows].join('\n')));
const options = {
  start: Date.UTC(2025, 0, 1), end: Date.UTC(2025, 0, 2), windowDays: 7,
  hours: 24, tolerance: 0, includeOpen: false, cycle: 7, reserve: 20, balance: 100
};

test('quoted fields, latest update, exact fallback and ignored rows', () => {
  const noId = ',North,S2,USD,25,SUCCESS,2025-01-01,';
  const data = read([
    'A,"Bank, East",S1,USD,"1,200.50",SUCCESS,2025-01-01,2025-01-03',
    'A,"Bank, East",S1,USD,"1,200.50",FAILED,2025-01-01,2025-01-02',
    noId, noId, 'B,North,S1,USD,5,PENDING,2025-01-02,',
    'C,North,S2,USD,5,SUCCESS,2025-02-31,', 'D,North,S1,USD,,FAILED,2025-01-02,'
  ]);
  assert.equal(data.records[0].channel, 'Bank, East');
  assert.equal(data.records[0].ok, true);
  assert.equal(data.records[0].amount, 1200.5);
  assert.deepEqual([data.records.length, data.audit.length, data.excluded, data.invalid], [2, 2, 1, 2]);
});

test('retry recovery, distinct open cases and funding arithmetic', () => {
  const { records } = read([
    '1,North,S1,USD,100,FAILED,2025-01-01,',
    '2,North,S1,USD,100,SUCCESS,2025-01-02,',
    '3,South,S1,USD,100,FAILED,2025-01-01,',
    '4,South,S1,USD,100,FAILED,2025-01-02,',
    '5,North,S2,USD,50,FAILED,2025-01-01,'
  ]);
  const a = W.summarize(records, options);
  assert.deepEqual([a.paid, a.failed, a.cases, a.recovered, a.open], [1, 4, 3, 1, 150]);
  assert.deepEqual([a.period, a.runRate, a.projected, a.buffer, a.opening, a.topUp], [2, 50, 350, 70, 420, 320]);
  const b = W.summarize(records, { ...options, includeOpen: true, balance: 1200 });
  assert.deepEqual([b.runRate, b.opening, b.topUp], [125, 1050, 0]);
  assert.equal(W.summarize(records, { ...options, hours: 12 }).recovered, 0);
});

test('the same reference in two currencies never merges or sums', () => {
  const { records } = read(['X,North,S1,EUR,5,SUCCESS,2025-01-01,', 'X,North,S1,USD,5,SUCCESS,2025-01-01,']);
  assert.equal(records.length, 2);
  assert.throws(() => W.summarize(records, options), /single currency/);
  assert.throws(() => W.annual(records, 2025, options), /single currency/);
});

test('amount tolerance and recent observation window are independent', () => {
  const { records } = read(['X,North,S1,USD,100,FAILED,2025-01-01,', 'Y,North,S1,USD,99,SUCCESS,2025-01-02,']);
  const a = W.summarize(records, { ...options, tolerance: 1, windowDays: 1 });
  assert.equal(a.recovered, 1);
  assert.equal(a.runRate, 99);
  assert.equal(W.summarize(records, options).recovered, 0);
});

test('calendar boundaries include leap day and the final day of the year', () => {
  const { records } = read([
    'A,North,S1,USD,50,SUCCESS,2024-02-29,',
    'B,North,S2,USD,15,FAILED,2024-12-31T23:59:59Z,',
    'C,North,S2,USD,12,SUCCESS,2025-01-01,'
  ]);
  const a = W.annual(records, 2024, { ...options, includeOpen: true });
  assert.equal(a.weeks.length, 52);
  assert.equal(a.weeks.at(-1).to, '2024-12-31');
  assert.equal(a.weeks.at(-1).value, 15);
  assert.deepEqual(a.quarters, [50, 0, 0, 15]);
  assert.equal(a.months[1], 50);
  assert.equal(W.annual(records, 2024, { ...options, count: true }).quarters[0], 1);
});

test('malformed files and invalid date ranges are rejected', () => {
  assert.throws(() => W.parseCSV('a,b\n"open,2'), /quoted/);
  assert.throws(() => W.processCSV(W.parseCSV('a,b\n1,2')), /required/);
  assert.throws(() => W.summarize([], { ...options, end: 0 }), /range/);
});
