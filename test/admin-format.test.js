'use strict';
// Admin formatting helpers (public/js/admin/format.js is an ES module, loaded with import()).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { pathToFileURL } = require('url');

const load = () => import(pathToFileURL(path.join(__dirname, '../public/js/admin/format.js')).href);

test('money is whole UGX with thousands separators', async () => {
  const F = await load();
  assert.equal(F.money(1250000), 'UGX 1,250,000');
  assert.equal(F.money(999.6), 'UGX 1,000');
  assert.equal(F.money(0), 'UGX 0');
  assert.equal(F.money(-5000), '−UGX 5,000');
  assert.equal(F.money(null), 'UGX 0');
  assert.equal(F.money('12624175.00'), 'UGX 12,624,175');
  assert.equal(F.moneyShort(1250000), 'UGX 1.25M');
  assert.equal(F.moneyShort(12600000), 'UGX 12.6M');
  assert.equal(F.moneyShort(450000), 'UGX 450K');
  assert.equal(F.moneyShort(900), 'UGX 900');
  assert.equal(F.count(12345), '12,345');
});

test('percentages', async () => {
  const F = await load();
  assert.equal(F.pct(0.1756), '17.6%');
  assert.equal(F.pct(0.5), '50%');
  assert.equal(F.pct(3.5), '350%');
  assert.equal(F.pct(null), '—');
});

test('Ugandan phone numbers', async () => {
  const F = await load();
  assert.equal(F.phone('+256772123456'), '+256 772 123 456');
  assert.equal(F.phone('0772 123 456'), '+256 772 123 456');
  assert.equal(F.phone('+44 20 7946 0000'), '+44 20 7946 0000');
  assert.equal(F.phone(null), '');
  assert.equal(F.telHref('0772123456'), 'tel:+256772123456');
  assert.equal(F.telHref('javascript:alert(1)'), '');
});

test('dates are shown in Kampala time', async () => {
  const F = await load();
  assert.equal(F.kampalaDate('2026-12-15T21:30:00Z'), '2026-12-16');
  assert.equal(F.dateTime('2026-12-15T21:30:00Z'), '16 Dec 2026, 00:30');
  assert.equal(F.day('2026-12-16', { today: '2026-12-16' }), 'Wed 16 Dec');
  assert.equal(F.day('2025-12-16', { today: '2026-12-16' }), 'Tue 16 Dec 2025');
  assert.equal(F.day(''), '');
  const now = Date.parse('2026-12-16T07:00:00Z');
  assert.equal(F.ago('2026-12-16T06:59:50Z', now), 'just now');
  assert.equal(F.ago('2026-12-16T06:30:00Z', now), '30 min ago');
  assert.equal(F.ago('2026-12-16T04:00:00Z', now), '3 h ago');
  assert.equal(F.bucketLabel('2026-12-14', 'week'), `Week of ${F.day('2026-12-14', { weekday: false })}`);
  assert.equal(F.bucketTick('2027-01-01', 'month'), 'Jan 27');
});

test('date range picker presets match the server', async () => {
  const F = await load();
  const today = '2026-12-16';
  assert.deepEqual(F.resolveRange({ preset: '7d' }, today), { from: '2026-12-10', to: today });
  assert.deepEqual(F.resolveRange({ preset: 'month' }, today), { from: '2026-12-01', to: today });
  assert.deepEqual(F.resolveRange({ preset: 'today' }, today), { from: today, to: today });
  assert.deepEqual(F.resolveRange({}, today), { from: '2026-11-17', to: today });
  assert.deepEqual(F.resolveRange({ preset: 'custom', from: '2026-01-01', to: '2026-01-31' }, today), { from: '2026-01-01', to: '2026-01-31' });
  assert.deepEqual(F.resolveRange({ preset: 'custom', from: '2026-02-01', to: '2026-01-01' }, today), { from: '2026-11-17', to: today });
  assert.equal(F.rangeLabel({ preset: '30d' }, today), 'Last 30 days');
  assert.equal(F.rangeQuery({ preset: '7d' }), 'preset=7d');
  assert.equal(F.rangeQuery({ preset: 'custom', from: '2026-01-01', to: '2026-01-31' }), 'from=2026-01-01&to=2026-01-31');
});

test('CSV guards against spreadsheet formulas and quotes properly', async () => {
  const F = await load();
  assert.equal(F.csvCell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(F.csvCell('+256772123456'), "'+256772123456");
  assert.equal(F.csvCell('-1'), "'-1");
  assert.equal(F.csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(F.csvCell(-1), '-1'); // real numbers stay numbers
  assert.equal(F.csvCell('a,b'), '"a,b"');
  assert.equal(F.csvCell('line\nbreak'), '"line\nbreak"');
  assert.equal(F.csvCell(null), '');
  assert.equal(F.toCsv([['a', 'b'], [1, 'x']]), '﻿a,b\r\n1,x');
});

test('HTML escaping', async () => {
  const F = await load();
  assert.equal(F.esc('<img src=x onerror="alert(1)">'), '&lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
  assert.equal(F.esc("O'Brien & Co"), 'O&#39;Brien &amp; Co');
  assert.equal(F.esc(undefined), '');
});

test('chart axis ticks always reach the largest value', async () => {
  const { niceTicks } = await import(pathToFileURL(path.join(__dirname, '../public/js/admin/charts.js')).href);
  assert.deepEqual(niceTicks(13), [0, 5, 10, 15]);
  assert.deepEqual(niceTicks(0), [0, 1]);
  assert.deepEqual(niceTicks(1, { integer: true }), [0, 1]);
  assert.deepEqual(niceTicks(3, { integer: true }), [0, 1, 2, 3]);
  assert.deepEqual(niceTicks(1679400), [0, 500000, 1000000, 1500000, 2000000]);
  for (const max of [0.3, 7, 99, 101, 12624175]) {
    const t = niceTicks(max);
    assert.ok(t[t.length - 1] >= max && t.length <= 6, `max ${max}: ${t}`);
  }
});
