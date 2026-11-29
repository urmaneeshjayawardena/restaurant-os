import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createApi } from '../src/api.js';
import { openDatabase } from '../src/db.js';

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
