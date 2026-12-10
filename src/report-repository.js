import { createOrderRepository } from './order-repository.js';

export function createReportRepository(db) {
  const orders = createOrderRepository(db);
  const selectIdsBetween = db.prepare(
    'SELECT id FROM orders WHERE created_at >= ? AND created_at < ? ORDER BY id',
  );

  return {
    // created_at is stored as an ISO string in UTC, so it compares correctly as text.
    ordersBetween(start, end) {
      return selectIdsBetween
        .all(start.toISOString(), end.toISOString())
        .map(({ id }) => orders.get(id));
    },
  };
}
