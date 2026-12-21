import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildRouter } from '../server/app.js';
import { openDb } from '../server/db.js';

// The demo and the real account live in two different databases and never see each other.
let dir, db, demoDb, route;
const cookies = {};
async function call(method, path, body, who = 'real') {
  const res = await route(new Request(`http://localhost/api${path}`, { method, headers: { 'content-type': 'application/json', cookie: Object.values(cookies[who] ?? {}).join('; ') }, body: body && JSON.stringify(body) }));
  for (const c of res.headers.getSetCookie()) { const [pair] = c.split(';'); const [name, value] = pair.split('='); cookies[who] ??= {}; if (value) cookies[who][name] = pair; else delete cookies[who][name]; }
  return { status: res.status, data: await res.json() };
}
const count = async (d, table) => (await d.get(`SELECT COUNT(*) n FROM ${table}`)).n;

before(async () => { dir = mkdtempSync(join(tmpdir(), 'rxtrail-demo-')); db = await openDb(`file:${join(dir, 'real.db')}`); demoDb = await openDb(`file:${join(dir, 'demo.db')}`); route = buildRouter({ db, demoDb }); });
after(() => { db.close(); demoDb.close(); rmSync(dir, { recursive: true, force: true }); });

test('a new real account starts empty, even if it asks for sample data', async () => {
  assert.equal((await call('GET', '/me')).data.demoAvailable, true);
  assert.equal((await call('POST', '/setup', { name: 'Owner', email: 'o@example.test', password: 'test-only-pass', sample: true })).status, 200);
  assert.deepEqual([await count(db, 'doctors'), await count(db, 'bills')], [0, 0]);
  for (const m of ['GET', 'POST', 'DELETE']) assert.equal((await call(m, '/sample')).status, 404, `${m} /sample is gone`);
});
test('the demo opens with one click, full of sample data, in its own database', async () => {
  assert.equal((await call('POST', '/demo/start', {}, 'visitor')).status, 200);
  const me = (await call('GET', '/me', null, 'visitor')).data;
  assert.deepEqual([me.demo, me.user.name, me.business], [true, 'Demo', 'Ramnova demo']);
  assert.ok((await call('GET', '/doctors', null, 'visitor')).data.length >= 8);
  assert.ok(await count(demoDb, 'bills') > 100);
  assert.deepEqual([await count(db, 'doctors'), await count(db, 'bills'), await count(db, 'users')], [0, 0, 1], 'the real database is untouched');
});
test('changes in the demo stay in the demo', async () => {
  await call('POST', '/doctors', { name: 'Dr Demo Only' }, 'visitor');
  assert.ok((await call('GET', '/doctors', null, 'visitor')).data.some((d) => d.name === 'Dr Demo Only'));
  assert.ok(!(await call('GET', '/doctors')).data.some((d) => d.name === 'Dr Demo Only'));
  assert.equal(await count(db, 'doctors'), 0);
});
test('the demo cannot touch passwords, people or the real sign-in', async () => {
  assert.equal((await call('POST', '/password', { current: 'x', next: 'yyyyyyyy' }, 'visitor')).status, 403);
  assert.equal((await call('GET', '/users', null, 'visitor')).status, 403);
  assert.equal((await call('POST', '/login', { email: 'o@example.test', password: 'test-only-pass' }, 'visitor')).status, 404);
  assert.equal((await call('POST', '/setup', { name: 'X', email: 'x@example.test', password: 'test-only-pass' }, 'visitor')).status, 404);
});
test('reset brings the demo back to fresh sample data; leaving it returns to the real account', async () => {
  await call('POST', '/demo/reset', {}, 'visitor');
  assert.ok(!(await call('GET', '/doctors', null, 'visitor')).data.some((d) => d.name === 'Dr Demo Only'));
  assert.equal(await count(demoDb, 'users'), 1);
  // Someone signed in to the real account who also opens the demo gets the demo; on leaving, the real sign-in is still there.
  await call('POST', '/demo/start', {}, 'real');
  assert.equal((await call('GET', '/me')).data.demo, true);
  await call('POST', '/demo/exit', {}, 'real');
  const back = (await call('GET', '/me')).data;
  assert.deepEqual([back.demo, back.user?.email], [false, 'o@example.test']);
});
test('without a demo database, there is no demo button and no way in', async () => {
  const solo = buildRouter({ db });
  assert.equal((await (await solo(new Request('http://localhost/api/me'))).json()).demoAvailable, false);
  const tried = await solo(new Request('http://localhost/api/demo/start', { method: 'POST' }));
  assert.notEqual(tried.status, 200);
  assert.equal(tried.headers.getSetCookie().length, 0, 'no demo sign-in is handed out');
});
