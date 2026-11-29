import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { test } from 'node:test';
import { HttpError, MAX_BODY_BYTES, createApiServer } from '../src/http.js';

async function listen(t, routes, options) {
  const server = createApiServer(routes, options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}`;
}

function postJson(url, body) {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

test('routes a request and sends the handler result as JSON', async (t) => {
  const base = await listen(t, { 'GET /hello': () => ({ body: { greeting: 'hi' } }) });

  const response = await fetch(`${base}/hello`);

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^application\/json/);
  assert.deepEqual(await response.json(), { greeting: 'hi' });
});

test('passes decoded path params to the handler', async (t) => {
  const base = await listen(t, {
    'GET /tables/:token/menu': ({ params }) => ({ body: params }),
  });

  const response = await fetch(`${base}/tables/abc%2Ddef/menu`);

  assert.deepEqual(await response.json(), { token: 'abc-def' });
});

test('uses the status the handler returns and sends no body without one', async (t) => {
  const base = await listen(t, {
    'POST /orders': () => ({ status: 201, body: { id: 1 } }),
    'POST /ping': () => {},
  });

  const created = await postJson(`${base}/orders`, {});
  assert.equal(created.status, 201);
  assert.deepEqual(await created.json(), { id: 1 });

  const empty = await fetch(`${base}/ping`, { method: 'POST' });
  assert.equal(empty.status, 200);
  assert.equal(await empty.text(), '');
});

test('parses a JSON request body', async (t) => {
  const base = await listen(t, { 'POST /echo': ({ body }) => ({ body }) });

  const response = await postJson(`${base}/echo`, { lines: [{ itemId: 'milk-tea', quantity: 2 }] });

  assert.deepEqual(await response.json(), { lines: [{ itemId: 'milk-tea', quantity: 2 }] });
});

test('unknown paths get a JSON 404', async (t) => {
  const base = await listen(t, { 'GET /hello': () => ({ body: {} }) });

  const response = await fetch(`${base}/nope`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: { message: 'not found' } });
});

test('a known path with the wrong method gets a 405 listing allowed methods', async (t) => {
  const base = await listen(t, {
    'GET /orders/:id': () => ({ body: {} }),
    'PUT /orders/:id': () => ({ body: {} }),
  });

  const response = await fetch(`${base}/orders/3`, { method: 'DELETE' });

  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'GET, PUT');
  assert.deepEqual(await response.json(), { error: { message: 'DELETE is not allowed here' } });
});

test('a malformed path param gets a 400', async (t) => {
  const base = await listen(t, { 'GET /tables/:token': () => ({ body: {} }) });

  const response = await fetch(`${base}/tables/%E0%A4%A`);

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: { message: 'malformed URL' } });
});

test('invalid JSON gets a 400 without reaching the handler', async (t) => {
  let called = false;
  const base = await listen(t, { 'POST /echo': () => { called = true; } });

  const response = await postJson(`${base}/echo`, '{"lines": [');

  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: { message: 'request body is not valid JSON' } });
  assert.equal(called, false);
});

test('a body that is not JSON gets a 415', async (t) => {
  const base = await listen(t, { 'POST /echo': ({ body }) => ({ body }) });

  const response = await fetch(`${base}/echo`, { method: 'POST', body: 'lines=1' });

  assert.equal(response.status, 415);
  assert.deepEqual(await response.json(), { error: { message: 'request body must be JSON' } });
});

test('an oversized body gets a 413', async (t) => {
  const base = await listen(t, { 'POST /echo': ({ body }) => ({ body }) });

  const response = await postJson(`${base}/echo`, { note: 'x'.repeat(MAX_BODY_BYTES) });

  assert.equal(response.status, 413);
  assert.match((await response.json()).error.message, /larger than/);
});

test('an oversized chunked body is cut off once it passes the limit', async (t) => {
  const base = await listen(t, { 'POST /echo': ({ body }) => ({ body }) });

  // fetch always sends a content-length for a string body, so stream it by hand.
  const status = await new Promise((resolve, reject) => {
    const request = httpRequest(`${base}/echo`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
    });
    request.on('response', (response) => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
    request.write('"');
    request.write('x'.repeat(MAX_BODY_BYTES));
    request.end('"');
  });

  assert.equal(status, 413);
});

test('an HttpError thrown by a handler becomes its status and message', async (t) => {
  const base = await listen(t, {
    'GET /tables/:token/menu': () => {
      throw new HttpError(404, 'unknown table');
    },
  });

  const response = await fetch(`${base}/tables/x/menu`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: { message: 'unknown table' } });
});

test('any other error is logged and hidden behind a generic 500', async (t) => {
  const logged = [];
  const base = await listen(
    t,
    {
      'GET /boom': async () => {
        throw new Error('SQLITE_CORRUPT: database disk image is malformed');
      },
    },
    { onError: (error) => logged.push(error.message) },
  );

  const response = await fetch(`${base}/boom`);

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: { message: 'internal server error' } });
  assert.deepEqual(logged, ['SQLITE_CORRUPT: database disk image is malformed']);
});

test('rejects a badly written route', () => {
  assert.throws(() => createApiServer({ 'GET hello': () => {} }), /invalid route/);
});
