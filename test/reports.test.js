import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailySummary, localDayRange } from '../src/reports.js';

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
