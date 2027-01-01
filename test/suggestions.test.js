import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import { createApi } from '../server/api.js';
import { openDb } from '../server/db.js';
import { decideLine, evenPercents, splitByPercent, suggest, verdict } from '../shared/match.js';

let db, app, dir, cookie = '';
const call = async (method, path, body) => {
  const res = await app.request(`http://localhost/api${path}`, { method, headers: { 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) });
  const set = res.headers.get('set-cookie'); if (set) cookie = set.split(';')[0];
  return { status: res.status, data: await res.json() };
};
const ok = async (...a) => { const r = await call(...a); assert.equal(r.status, 200, JSON.stringify(r.data)); return r.data; };
const D = {}; let med, other, shop, far, n = 0;
const bill = async (qty, where = shop, what = med, bill_date = '2026-12-10') => { const { id } = await ok('POST', '/bills', { bill_no: `S${++n}`, bill_date, shop_id: where, lines: [{ medicine_id: what, qty, rate: 100, gst_pct: 0 }] }); return id; };
const lineOf = async (id) => (await ok('GET', `/bills/${id}`)).lines[0];
const shared = (l) => Object.fromEntries(l.credits.map((c) => [c.name, [c.qty, c.amount]]));
const group = async () => (await ok('GET', '/review')).groups.find((g) => g.medicine_id === med && g.shop_id === shop);
const shown = (g) => { const s = suggest(g.candidates); return [s.proven, s.likely.map((c) => c.name), s.others.map((c) => c.name), s.removed.map((c) => c.name)]; };
const edit = (doctor_id, action) => ok('POST', '/review/suggestion', { medicine_id: med, shop_id: shop, doctor_id, action });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rxtrail-')); db = await openDb(`file:${join(dir, 't.db')}`); app = new Hono().route('/api', createApi(db));
  await call('POST', '/setup', { name: 'O', email: 'o@example.test', password: 'test-only-pass' });
  for (const name of ['Ann', 'Bob', 'Cat', 'Dev']) D[name] = (await ok('POST', '/doctors', { name })).id;
  [med, other] = [(await ok('POST', '/medicines', { name: 'Med One', rate: 100 })).id, (await ok('POST', '/medicines', { name: 'Med Two', rate: 100 })).id];
  [shop, far] = [(await ok('POST', '/shops', { name: 'Near Shop' })).id, (await ok('POST', '/shops', { name: 'Far Shop' })).id];
  for (const d of ['Ann', 'Bob', 'Cat']) await ok('PUT', `/doctors/${D[d]}/links`, { medicines: [{ id: med }], shops: [{ id: shop }] });
});
after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

test('percentages: 30, 25 and 45 share quantity and amount exactly, returns included', () => {
  const shares = [{ doctor_id: 'a', pct: 30 }, { doctor_id: 'b', pct: 25 }, { doctor_id: 'c', pct: 45 }];
  assert.deepEqual(splitByPercent({ qty: 60, amount: 11460 }, shares).map((p) => [p.qty, p.amount]), [[18, 3438], [15, 2865], [27, 5157]]);
  for (const line of [{ qty: 7, amount: 99.99 }, { qty: -10, amount: -1210.67 }, { qty: 1, amount: 0.07 }]) {
    const parts = splitByPercent(line, shares);
    for (const k of ['qty', 'amount']) assert.equal(Math.round(parts.reduce((t, p) => t + p[k], 0) * 100) / 100, line[k]);
  }
  assert.throws(() => splitByPercent({ qty: 1, amount: 1 }, shares.slice(1)), /add up to 70, not 100/);
  assert.throws(() => splitByPercent({ qty: 1, amount: 1 }, [shares[0], { doctor_id: 'a', pct: 70 }]), /twice/);
  assert.throws(() => splitByPercent({ qty: 1, amount: 1 }, [{ doctor_id: 'a', pct: 110 }, { doctor_id: 'b', pct: -10 }]), /above zero/);
  for (let k = 1; k < 12; k++) assert.equal(Math.round(evenPercents(k).reduce((a, b) => a + b, 0) * 100), 10000);
});
test('removed doctors stop counting; added ones count only beside a doctor who fits', () => {
  const l = (id) => ({ doctor_id: id }); const on = (o) => decideLine({ date: '2026-12-10', medicineLinks: [l('a'), l('b')], shopLinks: [l('a'), l('b')], ...o });
  assert.equal(on({ removed: ['a'] }).doctorId, 'b');
  assert.equal(on({ removed: ['a'], added: ['z'] }).status, 'review');
  assert.equal(on({ removed: ['a', 'b'], added: ['z'] }).status, 'none');
  assert.equal(on({ ruleShares: [{ doctor_id: 'a', pct: 50 }, { doctor_id: 'z', pct: 50 }] }).status, 'review', 'a saved split with someone who no longer fits is ignored');
});
test('doctors with a past sale of that medicine at that shop come first, and remembering a sheet adds no sales', async () => {
  await bill(60);
  assert.deepEqual(shown(await group()), [false, ['Ann', 'Bob', 'Cat'], [], []], 'nothing known yet: everyone who fits, and it says so');
  const before = (await ok('GET', '/bills')).length;
  const records = [['Ann', 'Near Shop', 20], ['Ann', 'Near Shop', 10], ['Bob', 'Far Shop', 90], ['Nobody Known', 'Near Shop', 5], ['Cat', 'No Such Shop', 5]].map(([doctor, s, qty], i) => ({ row: i + 2, bill_no: `H${i}`, bill_date: '2026-11-05', shop: s, medicine: 'Med One', qty, amount: qty, doctor }));
  const send = () => ok('POST', '/import', { kind: 'bills', records, filename: 'old.xlsx', options: { onlyLearn: true } });
  const r = await send();
  assert.deepEqual([r.remembered, r.added, r.skippedRows, r.unknownDoctors], [2, 0, 2, ['Nobody Known']]);
  await send();
  const g = await group();
  assert.deepEqual(shown(g), [true, ['Ann'], ['Bob', 'Cat'], []]);
  const [ann, bob] = ['Ann', 'Bob'].map((x) => g.candidates.find((c) => c.name === x));
  assert.deepEqual([ann.here, bob.here, bob.elsewhere], [30, 0, 90], 'reading the sheet twice does not double it');
  assert.equal((await ok('GET', '/bills')).length, before);
  assert.equal((await ok('GET', '/shops')).length, 2, 'unknown shops are not added');
  assert.equal(g.lines, 1, 'it only ranks: the line still waits for a person');
});
test('a wrong name can be removed and put back; a missing one can be added', async () => {
  await edit(D.Ann, 'remove');
  assert.deepEqual(shown(await group()), [false, ['Bob', 'Cat'], [], ['Ann']]);
  await edit(D.Dev, 'add');
  assert.ok(shown(await group())[1].includes('Dev'));
  await edit(D.Bob, 'remove');
  assert.ok(await group(), 'Cat fits and Dev was added, so it still waits');
  await edit(D.Dev, 'reset');
  assert.equal(await group(), undefined, 'only Cat is left');
  const id = (await ok('GET', '/bills'))[0].id;
  assert.deepEqual(shared(await lineOf(id)), { Cat: [60, 6000] });
  assert.deepEqual((await lineOf(id)).candidates.filter((c) => c.removed).map((c) => c.name).sort(), ['Ann', 'Bob']);
  await edit(D.Ann, 'reset'); await edit(D.Bob, 'reset');
  assert.equal((await group()).lines, 1, 'put back: it waits again');
  assert.equal((await call('POST', '/review/suggestion', { medicine_id: med, shop_id: shop, doctor_id: D.Ann, action: 'x' })).status, 400);
});
test('a percentage split settles lines now, or every line from now on', async () => {
  const shares = [{ doctor_id: D.Ann, pct: 30 }, { doctor_id: D.Bob, pct: 25 }, { doctor_id: D.Dev, pct: 45 }];
  const first = (await ok('GET', '/bills'))[0].id, hand = await bill(10);
  const settle = (s) => call('POST', '/lines/settle', { line_ids: [handLine], action: 'credit', shares: s }); const handLine = (await lineOf(hand)).id;
  assert.equal((await settle(shares.slice(0, 2))).status, 400);
  assert.equal((await settle([shares[0], { doctor_id: D.Cat, pct: 70 }])).status, 200);
  assert.equal((await call('POST', '/review/always', { medicine_id: med, shop_id: shop, shares: shares.slice(1) })).status, 400);
  await ok('POST', '/review/always', { medicine_id: med, shop_id: shop, shares, since: '2026-12-10' });
  assert.deepEqual(shared(await lineOf(first)), { Ann: [18, 1800], Bob: [15, 1500], Dev: [27, 2700] });
  assert.deepEqual(shared(await lineOf(hand)), { Ann: [3, 300], Cat: [7, 700] }, 'a line split by hand stays');
  const next = await bill(7);
  assert.deepEqual(shared(await lineOf(next)), { Ann: [2.1, 210], Bob: [1.75, 175], Dev: [3.15, 315] }, 'later bills follow it, and Dev was given the medicine and shop');
  assert.equal((await ok('GET', '/data-summary')).rules, 1);
  assert.equal((await ok('PUT', `/doctors/${D.Cat}/links`, { shops: [{ id: shop }, { id: far }] })).changed, 0, 'checking again changes nothing');
  await ok('POST', '/review/always', { medicine_id: med, shop_id: shop, doctor_id: D.Bob });
  assert.deepEqual(shared(await lineOf(next)), { Bob: [7, 700] }, 'one doctor replaces the saved split');
  await ok('POST', '/review/always', { medicine_id: med, shop_id: shop, shares });
  await edit(D.Dev, 'remove');
  assert.deepEqual([(await lineOf(next)).status, (await ok('GET', '/data-summary')).rules], ['review', 0], 'removing someone in a saved split forgets the split');
});
test('a saved split goes when a doctor in it loses the shop for good, or is deleted', async () => {
  const save = () => ok('POST', '/review/always', { medicine_id: med, shop_id: shop, shares: [{ doctor_id: D.Ann, pct: 50 }, { doctor_id: D.Dev, pct: 50 }] });
  await save();
  await ok('PUT', `/doctors/${D.Dev}/links`, { shops: [], erase: true });
  assert.equal((await db.all('SELECT * FROM split_rules')).length, 0);
  await save();
  for (const b of await ok('GET', '/bills')) await ok('DELETE', `/bills/${b.id}`);
  await ok('DELETE', `/doctors/${D.Dev}`);
  for (const t of ['split_rules', 'suggestion_edits', 'past_sales']) assert.equal((await db.all(`SELECT * FROM ${t} WHERE doctor_id=?`, [D.Dev])).length, 0, t);
  assert.equal((await db.all('SELECT * FROM split_rules')).length, 0);
});

test('checking answers: compared with past sales, ticked, and back again once the answer changes', async () => {
  assert.deepEqual([verdict(['a'], []), verdict(['a'], [{ id: 'a' }]), verdict(['a'], [{ id: 'b' }]), verdict(['a'], [{ id: 'a' }, { id: 'b' }]), verdict(['a', 'c'], [{ id: 'a' }])], ['unknown', 'good', 'look', 'look', 'look']);
  const answers = async () => (await ok('GET', '/review/answers')).filter((g) => g.medicine_id === med && g.shop_id === shop);
  await edit(D.Ann, 'reset'); await edit(D.Bob, 'reset');
  const ids = [await bill(10), await bill(20)], lines = []; for (const id of ids) lines.push((await lineOf(id)).id);
  const [open] = await answers();
  assert.deepEqual([open.by, open.how, open.verdict, open.checked, open.lines.length], ['nobody', 'review', 'open', false, 2], 'lines still waiting are listed too');
  assert.equal((await call('POST', '/review/checked', { lines: open.lines.map(({ id, answer }) => ({ id, answer })) })).status, 400, 'but cannot be ticked without a doctor');
  assert.equal((await ok('GET', '/review/answers')).reduce((t, g) => t + g.lines.length, 0), (await db.get('SELECT COUNT(*) n FROM bill_lines')).n, 'no entry is left out');
  await ok('POST', '/lines/settle', { line_ids: lines, action: 'credit', shares: [{ doctor_id: D.Bob }] });
  let [g, ...more] = await answers();
  assert.deepEqual([more.length, g.by, g.how, g.verdict, g.checked, g.qty, g.past.map((p) => [p.name, p.qty])], [0, 'you', 'manual', 'look', false, 30, [['Ann', 30]]], 'the answer itself is not taken as proof');
  const stale = g.lines.map(({ id, answer }) => ({ id, answer }));
  await ok('POST', '/review/checked', { lines: stale });
  assert.equal((await answers())[0].checked, true);
  await ok('POST', '/lines/settle', { line_ids: lines, action: 'credit', shares: [{ doctor_id: D.Ann }] });
  [g] = await answers();
  assert.deepEqual([g.verdict, g.checked], ['good', false], 'a changed answer has to be looked at again');
  assert.equal((await call('POST', '/review/checked', { lines: stale })).status, 409, 'an answer that changed on another screen is not ticked unseen');
});
test('a ratio can be changed: for these lines, or for the saved split', async () => {
  const answers = async () => (await ok('GET', '/review/answers')).filter((g) => g.medicine_id === med && g.shop_id === shop);
  const ratio = async () => (await answers()).map((g) => [g.how, g.lines.length, Object.fromEntries(g.doctors.map((d) => [d.name, [d.qty, d.amount]]))]);
  const ids = (await answers())[0].lines.map((l) => l.id);
  const pct = (a, b) => [{ doctor_id: D.Ann, pct: a }, { doctor_id: D.Bob, pct: b }];
  await ok('POST', '/lines/settle', { line_ids: ids, action: 'credit', shares: pct(60, 40) });
  assert.deepEqual(await ratio(), [['manual', 2, { Ann: [18, 1800], Bob: [12, 1200] }]]);
  await ok('POST', '/lines/settle', { line_ids: ids, action: 'credit', shares: pct(25, 75) });
  assert.deepEqual(await ratio(), [['manual', 2, { Bob: [22.5, 2250], Ann: [7.5, 750] }]]);
  await ok('POST', '/lines/settle', { line_ids: ids, action: 'reset' });
  await ok('POST', '/review/always', { medicine_id: med, shop_id: shop, shares: pct(60, 40) });
  await ok('POST', '/review/checked', { lines: (await answers())[0].lines.map(({ id, answer }) => ({ id, answer })) });
  await ok('POST', '/review/always', { medicine_id: med, shop_id: shop, shares: pct(10, 90) });
  const [g] = await answers();
  assert.deepEqual([g.how, g.checked, g.doctors.map((d) => [d.name, d.pct, d.qty])], ['rule', false, [['Bob', 90, 27], ['Ann', 10, 3]]], 'the new ratio reaches the lines the old one settled, and needs a fresh tick');
});
test('shared medicines: lists who gets each, lets a ratio be set, and can go back to asking', async () => {
  const list = async (q = '') => (await ok('GET', `/shared${q}`)).filter((r) => r.medicine_id === med && r.shop_id === shop);
  const split = (...p) => p.map(([name, pct]) => ({ doctor_id: D[name], pct }));
  const pair = { medicine_id: med, shop_id: shop };
  await ok('POST', '/review/forget', pair);
  let [r] = await list();
  assert.deepEqual([r.kind, r.parts, r.ever], ['ask', [], true]);
  assert.ok(r.doctors.length >= 2); assert.equal(r.doctors[0].name, 'Ann', 'whoever sold it here before comes first');
  assert.equal((await list(`?doctor=${D.Ann}`)).length, 1);
  assert.equal((await list(`?doctor=${D.Ann}&from=2020-01-01&to=2020-01-31`))[0].qty, 0, 'quantities follow the period');
  assert.deepEqual((await ok('GET', '/shared')).filter((x) => x.medicine_id === other), [], 'a medicine nobody shares is not listed');

  await ok('POST', '/review/always', { ...pair, shares: split(['Ann', 30], ['Bob', 25], ['Cat', 45]) });
  [r] = await list();
  assert.deepEqual([r.kind, r.parts.map((p) => [p.name, p.pct])], ['split', [['Cat', 45], ['Ann', 30], ['Bob', 25]]]);
  const id = await bill(20); assert.deepEqual(shared(await lineOf(id)), { Ann: [6, 600], Bob: [5, 500], Cat: [9, 900] }, 'a new bill follows the ratio');

  await ok('POST', '/lines/settle', { line_ids: [(await lineOf(id)).id], action: 'credit', shares: [{ doctor_id: D.Cat }] });
  assert.equal((await list())[0].hand, 1);
  await ok('POST', '/review/always', { ...pair, doctor_id: D.Ann });
  assert.deepEqual(shared(await lineOf(id)), { Cat: [20, 2000] }, 'a row chosen by hand stays unless asked for');
  await ok('POST', '/review/always', { ...pair, doctor_id: D.Ann, include_hand: true });
  assert.deepEqual(shared(await lineOf(id)), { Ann: [20, 2000] });
  [r] = await list(); assert.deepEqual([r.kind, r.hand, r.parts.map((p) => [p.name, p.pct])], ['one', 0, [['Ann', 100]]]);

  assert.equal((await call('POST', '/review/always', { ...pair, shares: split(['Ann', 50], ['Bob', 40]) })).status, 400, 'must make 100');
  await ok('POST', '/review/forget', pair);
  assert.equal((await lineOf(id)).status, 'review');
  assert.equal((await call('POST', '/review/forget', { medicine_id: 'x', shop_id: shop })).status >= 400, true);
});
test('shared medicines: a saved answer naming a doctor who was taken off is pointed out', async () => {
  const pair = { medicine_id: med, shop_id: shop };
  await ok('POST', '/review/always', { ...pair, doctor_id: D.Ann });
  const keep = (await ok('GET', `/doctors/${D.Ann}`)).medicines.filter((m) => !m.end_date).map((m) => ({ id: m.medicine_id }));
  await ok('PUT', `/doctors/${D.Ann}/links`, { medicines: keep, shops: [] });
  const r = (await ok('GET', '/shared')).find((x) => x.medicine_id === med && x.shop_id === shop);
  assert.deepEqual([r.kind, r.parts[0].name, r.doctors.some((d) => d.name === 'Ann')], ['stopped', 'Ann', false]);
});
test('a medicine can be switched off for a doctor at one shop, and back on', async () => {
  const [x, y] = [(await ok('POST', '/medicines', { name: 'Med Three', rate: 100 })).id, (await ok('POST', '/medicines', { name: 'Med Four', rate: 100 })).id];
  const eve = (await ok('POST', '/doctors', { name: 'Eve' })).id, fay = (await ok('POST', '/doctors', { name: 'Fay' })).id;
  const put = (id, pairs, rest = {}) => ok('PUT', `/doctors/${id}/links`, { medicines: [{ id: x }, { id: y }], shops: [{ id: shop }, { id: far }], pairs, ...rest });
  const tick = (medicine_id, shop_id, on) => ({ medicine_id, shop_id, on });
  await put(eve, []);
  const near = await bill(10, shop, x), away = await bill(20, far, x), four = await bill(5, shop, y);
  const who = async (id) => { const l = await lineOf(id); return [l.status, ...l.credits.map((c) => c.name)]; };
  assert.deepEqual([await who(near), await who(away)], [['matched', 'Eve'], ['matched', 'Eve']], 'a medicine counts at every shop to begin with');

  assert.equal((await put(eve, [tick(x, shop, false)])).changed, 1);
  assert.deepEqual([await who(near), await who(away), await who(four)], [['none'], ['matched', 'Eve'], ['matched', 'Eve']], 'only that medicine at that shop changes');
  assert.deepEqual((await ok('GET', `/doctors/${eve}`)).off, [{ medicine_id: x, shop_id: shop }]);
  assert.equal((await put(eve, [])).changed, 0, 'saving the lists again leaves it switched off');
  assert.deepEqual(await who(near), ['none']);

  await put(fay, []);
  assert.deepEqual([await who(near), (await who(away))[0]], [['matched', 'Fay'], 'review'], 'it goes to the other doctor who has it there; elsewhere both fit');
  const sharedAt = async () => (await ok('GET', `/shared?doctor=${eve}`)).filter((r) => r.medicine_id === x).map((r) => r.shop_id);
  assert.deepEqual(await sharedAt(), [far]);
  await ok('POST', '/review/always', { medicine_id: x, shop_id: far, shares: [{ doctor_id: eve, pct: 50 }, { doctor_id: fay, pct: 50 }] });
  await put(eve, [tick(x, far, false), tick(x, shop, true)]);
  assert.deepEqual([await who(far && away), (await who(near))[0]], [['matched', 'Fay'], 'review'], 'switching off ends a ratio that names them; switching on brings them back');

  const sold = (await ok('GET', '/pairs?from=2020-01-01&to=2020-01-31')).find((r) => r.medicine_id === x && r.shop_id === far);
  assert.equal(sold.qty, 0, 'sold at some time, not in this period');
  assert.equal((await ok('GET', '/pairs')).find((r) => r.medicine_id === x && r.shop_id === far).qty, 20);
  assert.equal((await call('PUT', `/doctors/${eve}/links`, { pairs: [tick('nope', far, false)] })).status, 400);
  await put(eve, [], { medicines: [{ id: y }], erase: true });
  assert.deepEqual((await ok('GET', `/doctors/${eve}`)).off, [], 'removing a medicine completely clears its switches');
});
