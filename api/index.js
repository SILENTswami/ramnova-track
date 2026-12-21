// The online (Vercel) entry. vercel.json sends every /api/… request here, with the rest of the path in ?__path=.
import { buildRouter } from '../server/app.js';
import { lazyDb } from '../server/db.js';

const env = process.env;
const db = lazyDb(env.TURSO_DATABASE_URL ?? env.DATABASE_URL, env.TURSO_AUTH_TOKEN ?? env.DATABASE_AUTH_TOKEN);
// The demo has its own database. Without one, the "Try the demo" button simply isn't shown.
const demoUrl = env.DEMO_TURSO_DATABASE_URL ?? env.DEMO_DATABASE_URL;
const demoDb = demoUrl ? lazyDb(demoUrl, env.DEMO_TURSO_AUTH_TOKEN ?? env.DEMO_DATABASE_AUTH_TOKEN) : null;
const route = buildRouter({ db, demoDb, setupCode: env.SETUP_CODE });

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const rest = url.searchParams.get('__path');
    if (rest !== null) {
      url.searchParams.delete('__path');
      url.pathname = `/api/${rest.replace(/^\/+/, '')}`;
      const body = ['GET', 'HEAD'].includes(request.method) ? undefined : await request.arrayBuffer();
      request = new Request(url, { method: request.method, headers: request.headers, body });
    }
    return route(request);
  },
};
