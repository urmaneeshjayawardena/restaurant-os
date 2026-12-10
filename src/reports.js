const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

// A trading day runs from local midnight to local midnight, so a late dinner
// stays on the day it was eaten. Date() follows the server's time zone,
// daylight saving included.
export function localDayRange(day) {
  const match = DAY_PATTERN.exec(day ?? '');
  if (!match) throw new Error(`invalid day: ${day}`);

  const [year, month, date] = match.slice(1).map(Number);
  const start = new Date(year, month - 1, date);
  if (start.getFullYear() !== year || start.getMonth() !== month - 1 || start.getDate() !== date) {
    throw new Error(`invalid day: ${day}`);
  }
  return { start, end: new Date(year, month - 1, date + 1) };
}

// Sales are counted before service charge and tax, which are rounded once per
// bill rather than per order and so can't be added up order by order.
export function dailySummary(orders) {
  const paid = orders.filter((order) => order.status === 'paid');
  let itemCount = 0;
  let salesCents = 0;

  for (const line of paid.flatMap((order) => order.lines)) {
    itemCount += line.quantity;
    salesCents += line.unitPriceCents * line.quantity;
  }

  return {
    paidOrders: paid.length,
    openOrders: orders.length - paid.length,
    itemCount,
    salesCents,
    averageOrderCents: paid.length === 0 ? 0 : Math.round(salesCents / paid.length),
  };
}

// Only paid orders count, matching the sales figure in the daily summary.
// Items are grouped by id, so a dish renamed mid-day stays one row under the
// newest name.
export function bestSellers(orders, { limit = 10 } = {}) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`invalid limit: ${limit}`);

  const byItem = new Map();
  for (const order of orders) {
    if (order.status !== 'paid') continue;
    for (const { itemId, name, unitPriceCents, quantity } of order.lines) {
      const row = byItem.get(itemId) ?? { itemId, quantity: 0, salesCents: 0 };
      row.name = name;
      row.quantity += quantity;
      row.salesCents += unitPriceCents * quantity;
      byItem.set(itemId, row);
    }
  }

  return [...byItem.values()]
    .sort(
      (a, b) =>
        b.quantity - a.quantity || b.salesCents - a.salesCents || a.name.localeCompare(b.name),
    )
    .slice(0, limit);
}
