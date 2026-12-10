import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bestSellers, dailySummary, localDayRange } from '../src/reports.js';

function order(status, lines) {
  return { tableNumber: 1, status, lines };
}

const tea = (quantity) => ({ itemId: 'tea', name: 'Tea', unitPriceCents: 150, quantity, note: '' });
const kottu = (quantity) => ({ itemId: 'kottu', name: 'Kottu', unitPriceCents: 1200, quantity, note: '' });

test('a day runs from local midnight to the next local midnight', () => {
  const { start, end } = localDayRange('2026-12-10');

  assert.deepEqual(
    [start.getFullYear(), start.getMonth(), start.getDate(), start.getHours(), start.getMinutes()],
    [2026, 11, 10, 0, 0],
  );
  assert.deepEqual([end.getMonth(), end.getDate(), end.getHours()], [11, 11, 0]);
});

test('a day at the end of a month or year rolls over correctly', () => {
  assert.equal(localDayRange('2026-12-31').end.getFullYear(), 2027);
  assert.equal(localDayRange('2028-02-28').end.getDate(), 29);
});

test('days that are malformed or do not exist are rejected', () => {
  for (const day of ['2026-2-1', '2026-02-30', '2026-13-01', '10/12/2026', '', undefined]) {
    assert.throws(() => localDayRange(day), /invalid day/, String(day));
  }
});

test('the summary counts paid orders as sales and the rest as open', () => {
  const summary = dailySummary([
    order('paid', [tea(2), kottu(1)]),
    order('served', [kottu(3)]),
    order('paid', [tea(1)]),
    order('placed', []),
  ]);

  assert.deepEqual(summary, {
    paidOrders: 2,
    openOrders: 2,
    itemCount: 4,
    salesCents: 1650,
    averageOrderCents: 825,
  });
});

test('a day without sales has an average of zero', () => {
  assert.deepEqual(dailySummary([order('placed', [tea(1)])]), {
    paidOrders: 0,
    openOrders: 1,
    itemCount: 0,
    salesCents: 0,
    averageOrderCents: 0,
  });
});

test('the average order is rounded to whole cents', () => {
  const summary = dailySummary([order('paid', [tea(1)]), order('paid', [tea(1)]), order('paid', [kottu(1)])]);

  assert.equal(summary.averageOrderCents, 500);
});

test('best sellers are ranked by quantity sold on paid orders', () => {
  const ranking = bestSellers([
    order('paid', [tea(2), kottu(1)]),
    order('paid', [tea(3)]),
    order('served', [kottu(10)]),
  ]);

  assert.deepEqual(ranking, [
    { itemId: 'tea', name: 'Tea', quantity: 5, salesCents: 750 },
    { itemId: 'kottu', name: 'Kottu', quantity: 1, salesCents: 1200 },
  ]);
});

test('ties are broken by sales, then by name', () => {
  const roti = { itemId: 'roti', name: 'Roti', unitPriceCents: 150, quantity: 2, note: '' };
  const ranking = bestSellers([order('paid', [tea(2), roti, kottu(2)])]);

  assert.deepEqual(ranking.map((row) => row.itemId), ['kottu', 'roti', 'tea']);
});

test('a dish renamed during the day stays one row under its newest name', () => {
  const renamed = { ...tea(1), name: 'Plain tea', unitPriceCents: 200 };
  const [row] = bestSellers([order('paid', [tea(1)]), order('paid', [renamed])]);

  assert.deepEqual(row, { itemId: 'tea', name: 'Plain tea', quantity: 2, salesCents: 350 });
});

test('the ranking is cut to the limit', () => {
  const ranking = bestSellers([order('paid', [tea(2), kottu(1)])], { limit: 1 });

  assert.deepEqual(ranking.map((row) => row.itemId), ['tea']);
  assert.throws(() => bestSellers([], { limit: 0 }), /invalid limit/);
});

test('no paid orders means no best sellers', () => {
  assert.deepEqual(bestSellers([order('ready', [tea(1)])]), []);
});
