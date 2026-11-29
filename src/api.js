import { createApiServer } from './http.js';

export function createApi(db, options) {
  const ping = db.prepare('SELECT 1');

  return createApiServer(
    {
      // Touches the database so a monitor notices a broken file, not just a live process.
      'GET /health': () => {
        ping.get();
        return { body: { ok: true } };
      },
    },
    options,
  );
}
