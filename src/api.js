import { HttpError, createApiServer } from './http.js';
import { availableItems } from './menu.js';
import { createMenuRepository } from './menu-repository.js';
import { createTableRepository } from './table-repository.js';

export function createApi(db, options) {
  const ping = db.prepare('SELECT 1');
  const menu = createMenuRepository(db);
  const tables = createTableRepository(db);

  function tableForToken(token) {
    const table = tables.findByToken(token);
    if (!table) throw new HttpError(404, 'unknown table');
    return table;
  }

  return createApiServer(
    {
      // Touches the database so a monitor notices a broken file, not just a live process.
      'GET /health': () => {
        ping.get();
        return { body: { ok: true } };
      },

      'GET /tables/:token/menu': ({ params }) => {
        const table = tableForToken(params.token);
        return {
          body: {
            table: { number: table.number, label: table.label },
            categories: groupByCategory(availableItems(menu.loadMenu())),
          },
        };
      },
    },
    options,
  );
}

// loadMenu sorts by category then name, so each category's items already sit
// together in order.
function groupByCategory(items) {
  const categories = [];

  for (const { id, name, priceCents, category } of items) {
    if (categories.at(-1)?.name !== category) categories.push({ name: category, items: [] });
    categories.at(-1).items.push({ id, name, priceCents });
  }

  return categories;
}
