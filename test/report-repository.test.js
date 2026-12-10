import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDatabase } from '../src/db.js';
import { createMenuRepository } from '../src/menu-repository.js';
import { addItem, createOrder } from '../src/order.js';
import { createOrderRepository } from '../src/order-repository.js';
import { createReportRepository } from '../src/report-repository.js';
import { createTableRepository } from '../src/table-repository.js';

const tea = { id: 'tea', name: 'Tea', priceCents: 150, category: 'drinks', soldOut: false };

function setup() {
  const db = openDatabase();
  createMenuRepository(db).save(tea);
  createTableRepository(db).save({ number: 1 });
  const orders = createOrderRepository(db);
  const setPlacedAt = db.prepare('UPDATE orders SET created_at = ? WHERE id = ?');

  function placeAt(createdAt, quantity = 1) {
    const { id } = orders.save(addItem(createOrder(1), tea, quantity));
    setPlacedAt.run(createdAt, id);
    return id;
  }

  return { reports: createReportRepository(db), placeAt };
}

test('orders between two times are read back with their lines, oldest first', () => {
  const { reports, placeAt } = setup();
  placeAt('2026-12-09T23:59:59.999Z');
  const first = placeAt('2026-12-10T00:00:00.000Z', 2);
  const second = placeAt('2026-12-10T18:30:00.000Z');
  placeAt('2026-12-11T00:00:00.000Z');

  const found = reports.ordersBetween(new Date('2026-12-10T00:00:00Z'), new Date('2026-12-11T00:00:00Z'));

  assert.deepEqual(found.map((order) => order.id), [first, second]);
  assert.equal(found[0].lines[0].quantity, 2);
  assert.equal(found[0].createdAt, '2026-12-10T00:00:00.000Z');
});

test('a range with no orders is empty', () => {
  const { reports } = setup();

  assert.deepEqual(reports.ordersBetween(new Date('2026-01-01'), new Date('2026-01-02')), []);
});
