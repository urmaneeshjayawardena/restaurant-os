import { HttpError, createApiServer } from './http.js';
import { availableItems } from './menu.js';
import { createMenuRepository } from './menu-repository.js';
import { addItem, calculateBill, createOrder } from './order.js';
import { createOrderRepository } from './order-repository.js';
import { createTableRepository } from './table-repository.js';

// A real table's cart is a handful of lines, so these only stop a single
// request from flooding the kitchen.
export const MAX_ORDER_LINES = 30;
export const MAX_LINE_QUANTITY = 20;

const ORDER_ID = /^[1-9]\d{0,14}$/;

export function createApi(db, options) {
  const ping = db.prepare('SELECT 1');
  const menu = createMenuRepository(db);
  const tables = createTableRepository(db);
  const orders = createOrderRepository(db);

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

      'POST /tables/:token/orders': ({ params, body }) => {
        const table = tableForToken(params.token);
        const order = orders.save(buildOrder(table.number, body, menu.loadMenu()));
        return { status: 201, body: { order: guestView(order) } };
      },

      'GET /tables/:token/orders/:id': ({ params }) => {
        const table = tableForToken(params.token);
        const order = ORDER_ID.test(params.id) ? orders.get(Number(params.id)) : undefined;
        // Another table's order gets the same 404 as a missing one, so order
        // ids can't be probed by walking through numbers.
        if (order?.tableNumber !== table.number) throw new HttpError(404, 'unknown order');
        return { body: { order: guestView(order) } };
      },

      // Not behind a login yet: staff accounts are still on the backlog, so
      // this should only be reachable on the restaurant's own network.
      'GET /kitchen/orders': () => ({
        body: { orders: orders.openOrders().map(kitchenView) },
      }),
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

// Prices always come from the menu, never from the request, so a guest can't
// edit what they pay.
function buildOrder(tableNumber, body, menuItems) {
  const requested = body?.items;
  if (!Array.isArray(requested) || requested.length === 0) {
    throw new HttpError(400, 'items must be a non-empty list');
  }
  if (requested.length > MAX_ORDER_LINES) {
    throw new HttpError(400, `an order can have at most ${MAX_ORDER_LINES} lines`);
  }

  let order = createOrder(tableNumber);
  for (const { itemId, quantity = 1, note = '' } of requested.map((line) => line ?? {})) {
    const item = menuItems.get(itemId);
    if (!item) throw new HttpError(400, 'unknown menu item');
    if (item.soldOut) throw new HttpError(409, `${item.name} is sold out`);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) {
      throw new HttpError(400, `quantity must be a whole number from 1 to ${MAX_LINE_QUANTITY}`);
    }

    try {
      order = addItem(order, item, quantity, { note });
    } catch (error) {
      throw new HttpError(400, error.message);
    }
  }
  return order;
}

// Service charge and tax aren't configured per restaurant yet, so guests see
// the subtotal and the full bill is worked out when they ask for it.
function guestView(order) {
  return {
    id: order.id,
    status: order.status,
    placedAt: order.createdAt,
    lines: order.lines,
    subtotalCents: calculateBill(order).subtotalCents,
  };
}

// The kitchen needs what to cook and where it goes, not prices.
function kitchenView(order) {
  return {
    id: order.id,
    table: order.tableNumber,
    status: order.status,
    placedAt: order.createdAt,
    lines: order.lines.map(({ name, quantity, note }) => ({ name, quantity, note })),
  };
}
