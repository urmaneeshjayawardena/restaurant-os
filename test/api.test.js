import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_LINE_QUANTITY, MAX_ORDER_LINES, createApi } from '../src/api.js';
import { openDatabase } from '../src/db.js';
import { createMenuRepository } from '../src/menu-repository.js';
import { createOrderRepository } from '../src/order-repository.js';
import { advanceStatus } from '../src/order.js';
import { generateTableToken } from '../src/table.js';
import { createTableRepository } from '../src/table-repository.js';

async function listen(t, db, options) {
  const server = createApi(db, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('health check reports ok while the database answers', async (t) => {
  const base = await listen(t, openDatabase());

  const response = await fetch(`${base}/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
});

test('health check fails with a 500 once the database is gone', async (t) => {
  const db = openDatabase();
  const logged = [];
  const base = await listen(t, db, { onError: (error) => logged.push(error) });
  db.close();

  const response = await fetch(`${base}/health`);

  assert.equal(response.status, 500);
  assert.equal(logged.length, 1);
});

function seededDatabase() {
  const db = openDatabase();
  const menu = createMenuRepository(db);
  menu.save({ id: 'tea', name: 'Plain tea', priceCents: 150, category: 'drinks' });
  menu.save({ id: 'kottu', name: 'Chicken kottu', priceCents: 1200, category: 'mains' });
  menu.save({ id: 'coffee', name: 'Coffee', priceCents: 300, category: 'drinks' });
  menu.save({ id: 'lamprais', name: 'Lamprais', priceCents: 1800, category: 'mains', soldOut: true });
  const table = createTableRepository(db).save({ number: 3, label: 'Window' });
  return { db, table };
}

test('a table token returns the guest menu grouped by category', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);

  const response = await fetch(`${base}/tables/${table.token}/menu`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    table: { number: 3, label: 'Window' },
    categories: [
      {
        name: 'drinks',
        items: [
          { id: 'coffee', name: 'Coffee', priceCents: 300 },
          { id: 'tea', name: 'Plain tea', priceCents: 150 },
        ],
      },
      { name: 'mains', items: [{ id: 'kottu', name: 'Chicken kottu', priceCents: 1200 }] },
    ],
  });
});

test('the guest menu never echoes the table token back', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);

  const text = await (await fetch(`${base}/tables/${table.token}/menu`)).text();

  assert.ok(!text.includes(table.token));
});

test('the guest menu reflects items marked sold out since the last request', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);
  createMenuRepository(db).setSoldOut('kottu', true);

  const { categories } = await (await fetch(`${base}/tables/${table.token}/menu`)).json();

  assert.deepEqual(categories.map((category) => category.name), ['drinks']);
});

test('an unknown or rotated token is a 404', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);
  createTableRepository(db).rotateToken(table.number);

  for (const token of [table.token, generateTableToken(), 'not-a-token']) {
    const response = await fetch(`${base}/tables/${token}/menu`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: { message: 'unknown table' } });
  }
});

test('a menu with nothing available still answers with an empty list', async (t) => {
  const db = openDatabase();
  const table = createTableRepository(db).save({ number: 1 });
  const base = await listen(t, db);

  const body = await (await fetch(`${base}/tables/${table.token}/menu`)).json();

  assert.deepEqual(body, { table: { number: 1, label: 'Table 1' }, categories: [] });
});

async function placeOrder(base, token, body) {
  return fetch(`${base}/tables/${token}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

test('a guest places an order for their table at menu prices', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);

  const response = await placeOrder(base, table.token, {
    items: [
      { itemId: 'tea', quantity: 2 },
      { itemId: 'kottu', note: '  extra   spicy ' },
      { itemId: 'tea', quantity: 1, priceCents: 1 },
    ],
  });

  assert.equal(response.status, 201);
  const { order } = await response.json();
  assert.equal(typeof order.id, 'number');
  assert.equal(order.status, 'placed');
  assert.match(order.placedAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.deepEqual(order.lines, [
    { itemId: 'tea', name: 'Plain tea', unitPriceCents: 150, quantity: 3, note: '' },
    { itemId: 'kottu', name: 'Chicken kottu', unitPriceCents: 1200, quantity: 1, note: 'extra spicy' },
  ]);
  assert.equal(order.subtotalCents, 1650);

  const [saved] = createOrderRepository(db).unpaidForTable(3);
  assert.equal(saved.id, order.id);
  assert.deepEqual(saved.lines, order.lines);
});

test('an order needs a known table token', async (t) => {
  const { db } = seededDatabase();
  const base = await listen(t, db);

  const response = await placeOrder(base, generateTableToken(), { items: [{ itemId: 'tea' }] });

  assert.equal(response.status, 404);
  assert.deepEqual(createOrderRepository(db).unpaidForTable(3), []);
});

test('a sold out item is refused with a 409 and nothing is saved', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);

  const response = await placeOrder(base, table.token, {
    items: [{ itemId: 'tea' }, { itemId: 'lamprais' }],
  });

  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { error: { message: 'Lamprais is sold out' } });
  assert.deepEqual(createOrderRepository(db).unpaidForTable(3), []);
});

test('malformed orders are rejected with a 400 and nothing is saved', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);
  const tooMany = Array.from({ length: MAX_ORDER_LINES + 1 }, () => ({ itemId: 'tea' }));

  const cases = [
    [{}, 'items must be a non-empty list'],
    [{ items: [] }, 'items must be a non-empty list'],
    [{ items: 'tea' }, 'items must be a non-empty list'],
    [{ items: tooMany }, `an order can have at most ${MAX_ORDER_LINES} lines`],
    [{ items: [null] }, 'unknown menu item'],
    [{ items: [{ itemId: 'pizza' }] }, 'unknown menu item'],
    [{ items: [{ itemId: 'tea', quantity: 0 }] }, 'quantity must be a whole number from 1 to 20'],
    [{ items: [{ itemId: 'tea', quantity: 1.5 }] }, 'quantity must be a whole number from 1 to 20'],
    [{ items: [{ itemId: 'tea', quantity: MAX_LINE_QUANTITY + 1 }] }, 'quantity must be a whole number from 1 to 20'],
    [{ items: [{ itemId: 'tea', note: 'x'.repeat(141) }] }, 'note is longer than 140 characters'],
    [{ items: [{ itemId: 'tea', note: 5 }] }, 'invalid note: 5'],
  ];

  for (const [body, message] of cases) {
    const response = await placeOrder(base, table.token, body);
    assert.equal(response.status, 400, JSON.stringify(body).slice(0, 80));
    assert.deepEqual(await response.json(), { error: { message } });
  }
  assert.deepEqual(createOrderRepository(db).unpaidForTable(3), []);
});

test('placing an order without a body is a 400', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);

  const response = await fetch(`${base}/tables/${table.token}/orders`, { method: 'POST' });

  assert.equal(response.status, 400);
});

test('a guest can follow their order as the kitchen moves it along', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);
  const placed = (await (await placeOrder(base, table.token, { items: [{ itemId: 'tea' }] })).json()).order;

  const orders = createOrderRepository(db);
  orders.save(advanceStatus(orders.get(placed.id)));
  const response = await fetch(`${base}/tables/${table.token}/orders/${placed.id}`);

  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).order, { ...placed, status: 'preparing' });
});

test('order status is only visible through the table that placed it', async (t) => {
  const { db, table } = seededDatabase();
  const other = createTableRepository(db).save({ number: 4 });
  const base = await listen(t, db);
  const { order } = await (await placeOrder(base, table.token, { items: [{ itemId: 'tea' }] })).json();

  for (const path of [
    `/tables/${other.token}/orders/${order.id}`,
    `/tables/${table.token}/orders/${order.id + 1}`,
    `/tables/${table.token}/orders/0`,
    `/tables/${table.token}/orders/01`,
    `/tables/${table.token}/orders/abc`,
    `/tables/${table.token}/orders/99999999999999999999`,
  ]) {
    const response = await fetch(`${base}${path}`);
    assert.equal(response.status, 404, path);
    assert.deepEqual(await response.json(), { error: { message: 'unknown order' } });
  }
});

test('order status needs a known table token', async (t) => {
  const { db, table } = seededDatabase();
  const base = await listen(t, db);
  const { order } = await (await placeOrder(base, table.token, { items: [{ itemId: 'tea' }] })).json();

  const response = await fetch(`${base}/tables/${generateTableToken()}/orders/${order.id}`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: { message: 'unknown table' } });
});

test('the kitchen queue lists open orders oldest first without prices', async (t) => {
  const { db, table } = seededDatabase();
  const patio = createTableRepository(db).save({ number: 7 });
  const base = await listen(t, db);
  const first = (await (await placeOrder(base, patio.token, { items: [{ itemId: 'kottu', note: 'no egg' }] })).json()).order;
  const second = (await (await placeOrder(base, table.token, { items: [{ itemId: 'tea', quantity: 2 }] })).json()).order;
  const orders = createOrderRepository(db);
  let finished = orders.get((await (await placeOrder(base, table.token, { items: [{ itemId: 'coffee' }] })).json()).order.id);
  for (const _ of ['preparing', 'ready', 'served']) finished = orders.save(advanceStatus(finished));

  const response = await fetch(`${base}/kitchen/orders`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    orders: [
      {
        id: first.id,
        table: 7,
        status: 'placed',
        placedAt: first.placedAt,
        lines: [{ name: 'Chicken kottu', quantity: 1, note: 'no egg' }],
      },
      {
        id: second.id,
        table: 3,
        status: 'placed',
        placedAt: second.placedAt,
        lines: [{ name: 'Plain tea', quantity: 2, note: '' }],
      },
    ],
  });
});

test('an empty kitchen queue is an empty list', async (t) => {
  const base = await listen(t, openDatabase());

  assert.deepEqual(await (await fetch(`${base}/kitchen/orders`)).json(), { orders: [] });
});
