import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// The Vercel entry: paths arrive as ?__path=…, a missing database gives a clear message, and the setup code is enforced.
test('the online entry routes paths, explains a missing database, and needs the setup code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rxtrail-online-'));
  const keep = { ...process.env };
  try {
    delete process.env.TURSO_DATABASE_URL; delete process.env.DATABASE_URL;
    const offline = (await import(`../api/index.js?no-db`)).default;
    const res = await offline.fetch(new Request('https://rx.example/api?__path=me'));
    assert.equal(res.status, 503);
    assert.match((await res.json()).error, /isn’t connected/);

    process.env.TURSO_DATABASE_URL = `file:${join(dir, 'o.db')}`; process.env.SETUP_CODE = 'code-for-test';
    const online = (await import(`../api/index.js?with-db`)).default;
    const me = await (await online.fetch(new Request('https://rx.example/api?__path=me'))).json();
    assert.deepEqual([me.firstRun, me.needsCode], [true, true]);
    const setup = (code) => online.fetch(new Request('https://rx.example/api?__path=setup', { method: 'POST', headers: { 'content-type': 'application/json', host: 'rx.example', origin: 'https://rx.example' }, body: JSON.stringify({ name: 'O', email: 'o@example.test', password: 'test-only-pass', code }) }));
    assert.equal((await setup('wrong')).status, 403);
    const good = await setup('code-for-test');
    assert.equal(good.status, 200);
    assert.match(good.headers.get('set-cookie'), /Secure/, 'the sign-in cookie is https-only online');
    const nested = await online.fetch(new Request('https://rx.example/api?__path=reports/doctors&from=2026-04-01', { headers: { cookie: good.headers.get('set-cookie').split(';')[0] } }));
    assert.equal((await nested.json()).title, 'Doctor-wise sales');
  } finally {
    process.env = keep;
    rmSync(dir, { recursive: true, force: true });
  }
});
