import { createServer } from 'node:http';

// Guest requests are a cart of a few lines, so anything bigger is a mistake or abuse.
export const MAX_BODY_BYTES = 16 * 1024;

export class HttpError extends Error {
  constructor(status, message, { headers = {} } = {}) {
    super(message);
    this.status = status;
    this.headers = headers;
  }
}

// Routes are keyed like 'GET /tables/:token/menu'. A handler receives
// { params, body, request } and returns { status, body }; status defaults to
// 200 and a missing body sends an empty response.
export function createApiServer(routes, options) {
  return createServer(createRequestHandler(routes, options));
}

export function createRequestHandler(routes, { onError = console.error } = {}) {
  const compiled = Object.entries(routes).map(([spec, handler]) => compileRoute(spec, handler));

  return async function handleRequest(request, response) {
    try {
      const { handler, params } = findRoute(compiled, request);
      const body = await readJsonBody(request);
      const result = (await handler({ params, body, request })) ?? {};
      sendJson(response, result.status ?? 200, result.body);
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: { message: error.message } }, error.headers);
      } else {
        // Internal details stay in the log, never in a guest's browser.
        onError(error);
        sendJson(response, 500, { error: { message: 'internal server error' } });
      }
    }
  };
}

function compileRoute(spec, handler) {
  const [method, path] = spec.split(' ');
  if (!method || !path?.startsWith('/')) throw new Error(`invalid route: ${spec}`);
  return { method, segments: splitPath(path), handler };
}

function findRoute(routes, request) {
  const parts = splitPath(new URL(request.url, 'http://localhost').pathname);
  const allowed = [];

  for (const route of routes) {
    const params = matchSegments(route.segments, parts);
    if (!params) continue;
    if (route.method === request.method) return { handler: route.handler, params };
    allowed.push(route.method);
  }

  if (allowed.length > 0) {
    throw new HttpError(405, `${request.method} is not allowed here`, {
      headers: { Allow: allowed.join(', ') },
    });
  }
  throw new HttpError(404, 'not found');
}

function splitPath(path) {
  return path.split('/').filter(Boolean);
}

function matchSegments(segments, parts) {
  if (segments.length !== parts.length) return undefined;

  const params = {};
  for (const [i, segment] of segments.entries()) {
    if (segment.startsWith(':')) {
      params[segment.slice(1)] = decodeSegment(parts[i]);
    } else if (segment !== parts[i]) {
      return undefined;
    }
  }
  return params;
}

function decodeSegment(part) {
  try {
    return decodeURIComponent(part);
  } catch {
    throw new HttpError(400, 'malformed URL');
  }
}

async function readJsonBody(request) {
  const length = Number(request.headers['content-length'] ?? 0);
  if (length === 0 && request.headers['transfer-encoding'] === undefined) return undefined;

  if (!/^application\/json\b/i.test(request.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'request body must be JSON');
  }
  if (length > MAX_BODY_BYTES) throw bodyTooLarge();

  const text = (await readLimited(request, MAX_BODY_BYTES)).toString('utf8');
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, 'request body is not valid JSON');
  }
}

// Stops buffering as soon as the limit is passed, without trusting the
// client's content-length, which chunked requests don't send at all.
function readLimited(request, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;

    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        request.pause();
        reject(bodyTooLarge());
      } else {
        chunks.push(chunk);
      }
    });
    request.on('end', () => resolve(Buffer.concat(chunks)));
    request.on('error', reject);
  });
}

// Closing the connection means the server never has to read the rest of an
// oversized body just to keep the socket reusable.
function bodyTooLarge() {
  return new HttpError(413, `request body is larger than ${MAX_BODY_BYTES} bytes`, {
    headers: { Connection: 'close' },
  });
}

function sendJson(response, status, body, headers = {}) {
  if (body === undefined) {
    response.writeHead(status, headers).end();
    return;
  }

  const json = JSON.stringify(body);
  response
    .writeHead(status, {
      ...headers,
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(json),
    })
    .end(json);
}
