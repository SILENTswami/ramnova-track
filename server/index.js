import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { buildRouter } from './app.js';
import { openDb } from './db.js';

try { process.loadEnvFile(); } catch { /* no .env file: use the defaults */ }
const env = process.env;
const { PORT = '4180', HOST = '127.0.0.1', SETUP_CODE } = env;
const db = await openDb(env.DATABASE_URL ?? env.TURSO_DATABASE_URL ?? 'file:data/rxtrail.db', env.DATABASE_AUTH_TOKEN ?? env.TURSO_AUTH_TOKEN);
// The demo always has a database of its own, never the real one.
const demoDb = await openDb(env.DEMO_DATABASE_URL ?? env.DEMO_TURSO_DATABASE_URL ?? 'file:data/demo.db', env.DEMO_DATABASE_AUTH_TOKEN ?? env.DEMO_TURSO_AUTH_TOKEN);
const route = buildRouter({ db, demoDb, setupCode: SETUP_CODE });

const app = new Hono();
app.all('/api/*', (c) => route(c.req.raw));
app.use('/*', serveStatic({ root: './dist' }));
app.get('/*', async (c) => c.html(await readFile('./dist/index.html', 'utf8')));

serve({ fetch: app.fetch, port: Number(PORT), hostname: HOST }, (i) => console.log(`Ramnova tracker is running at http://localhost:${i.port}`));
