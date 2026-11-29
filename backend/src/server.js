import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { createApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3001;
const DB_FILE = process.env.DB_FILE || path.join(here, '..', 'data', 'db.json');

const store = new Store(DB_FILE);
const server = http.createServer(createApp(store, { corsOrigin: process.env.CORS_ORIGIN || '*' }));

server.listen(PORT, () => {
  console.log(`Elsewedy backend running on http://localhost:${PORT}`);
  console.log(`Try: http://localhost:${PORT}/api/requests/PR-2026-1048/tracking`);
});
