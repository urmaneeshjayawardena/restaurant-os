import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { openDatabase } from '../src/db.js';
import { createMenuRepository } from '../src/menu-repository.js';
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
