import { parseArgs } from 'node:util';
import { openDatabase } from '../src/db.js';
import { createReportRepository } from '../src/report-repository.js';
import {
  bestSellers,
  dailySummary,
  formatDailyReport,
  formatLocalDay,
  localDayRange,
  ordersToCsv,
} from '../src/reports.js';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    db: { type: 'string', default: 'restaurant.db' },
    csv: { type: 'boolean', default: false },
  },
});

const day = positionals[0] ?? formatLocalDay(new Date());
let range;
try {
  range = localDayRange(day);
} catch (error) {
  console.error(`${error.message} (expected YYYY-MM-DD)`);
  process.exit(1);
}
const { start, end } = range;
const db = openDatabase(values.db);

try {
  const orders = createReportRepository(db).ordersBetween(start, end);
  if (values.csv) {
    process.stdout.write(ordersToCsv(orders));
  } else {
    console.log(formatDailyReport(day, dailySummary(orders), bestSellers(orders, { limit: 5 })));
  }
} finally {
  db.close();
}
