import { createApi } from '../src/api.js';
import { openDatabase } from '../src/db.js';

const path = process.argv[2] ?? 'restaurant.db';
const port = Number(process.env.PORT ?? 3000);

const db = openDatabase(path);
const server = createApi(db);

server.listen(port, () => {
  console.log(`restaurant-os listening on http://localhost:${port} using ${path}`);
});

function shutDown() {
  server.close(() => db.close());
}

process.on('SIGINT', shutDown);
process.on('SIGTERM', shutDown);
