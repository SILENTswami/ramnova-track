import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { secureHeaders } from 'hono/secure-headers';
import { createApi } from './api.js';

export const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; frame-ancestors 'self'; base-uri 'self'; form-action 'self'";

/**
 * Both APIs behind one entry. A request goes to the demo only when it carries the demo cookie or asks for /api/demo/…;
 * everything else, including every real sign-in, goes to the real database.
 */
export function buildRouter({ db, demoDb, setupCode }) {
  const real = buildApp(db, { setupCode, demoAvailable: !!demoDb });
  const demo = demoDb ? buildApp(demoDb, { demo: true }) : null;
  return (request) => {
    if (demo && (new URL(request.url).pathname.startsWith('/api/demo/') || /(?:^|;\s*)rxtrail_demo=/.test(request.headers.get('cookie') ?? ''))) return demo.fetch(request);
    return real.fetch(request);
  };
}

/** The API, the same on this computer and online. */
export function buildApp(db, options) {
  const app = new Hono();
  app.use(secureHeaders({ contentSecurityPolicy: Object.fromEntries(CSP.split('; ').map((d) => { const [k, ...v] = d.split(' '); return [k.replace(/-(\w)/g, (_, x) => x.toUpperCase()), v]; })) }));
  app.use('/api/*', bodyLimit({ maxSize: 40 * 1024 * 1024, onError: (c) => c.json({ error: 'That file is too big to import in one go.' }, 413) }));
  app.route('/api', createApi(db, options));
  app.notFound((c) => c.json({ error: 'Not found.' }, 404));
  return app;
}
