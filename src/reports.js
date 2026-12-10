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

const CSV_COLUMNS = [
  'order_id',
  'table',
  'status',
  'placed_at',
  'item_id',
  'name',
  'quantity',
  'unit_price_cents',
  'line_total_cents',
  'note',
];

// One row per order line. An order with no lines still gets a row so the
// order count in a spreadsheet matches the summary.
export function ordersToCsv(orders) {
  const rows = [CSV_COLUMNS];

  for (const order of orders) {
    const head = [order.id, order.tableNumber, order.status, order.createdAt];
    if (order.lines.length === 0) rows.push([...head, '', '', '', '', '', '']);
    for (const line of order.lines) {
      rows.push([
        ...head,
        line.itemId,
        line.name,
        line.quantity,
        line.unitPriceCents,
        line.unitPriceCents * line.quantity,
        line.note,
      ]);
    }
  }

  return rows.map((row) => row.map(csvField).join(',')).join('\r\n') + '\r\n';
}

// Notes are typed by guests, and a spreadsheet would run one starting with
// "=" as a formula, so text that could start one is prefixed with a quote.
function csvField(value) {
  let text = String(value ?? '');
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function formatLocalDay(date) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// Whole cents in, "1,234.50" out, without going through floating point.
export function formatCents(cents) {
  const whole = Math.floor(cents / 100).toLocaleString('en-US');
  return `${whole}.${String(cents % 100).padStart(2, '0')}`;
}

export function formatDailyReport(day, summary, sellers) {
  const lines = [
    `Sales for ${day}`,
    `  paid orders: ${summary.paidOrders} (${summary.openOrders} still open)`,
    `  items sold: ${summary.itemCount}`,
    `  sales: ${formatCents(summary.salesCents)} before service charge and tax`,
    `  average order: ${formatCents(summary.averageOrderCents)}`,
    '',
    'Best sellers',
  ];

  if (sellers.length === 0) lines.push('  none yet');
  sellers.forEach((row, i) => {
    lines.push(`  ${i + 1}. ${row.name} x${row.quantity} (${formatCents(row.salesCents)})`);
  });
  return lines.join('\n');
}
