import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { address, nameKey } from '../../shared/text.js';
import { get, post, useApi } from '../api.js';
import { count, date, number, percent, rupees } from '../format.js';
import { Button, Empty, REASONS, Wait, ask, useAction, usePeriod } from '../ui.jsx';
import { Settle } from './Bills.jsx';

const SAYS = { open: ['No doctor yet', 'warn'], look: ['Worth a look', 'warn'], unknown: ['Nothing to compare', ''], good: ['Matches past sales', 'good'] };
const HOW = { review: 'Two or more doctors fit', none: 'No doctor found', manual: 'Chosen by hand', rule: 'By an “Always” answer', counter: 'Counter sale', auto: 'Only this doctor fits', bill: 'Named on the bill' };
const ORDER = { open: -1, look: 0, unknown: 1, good: 2 };
const names = (list) => list.map((x) => x.name).join(list.length === 2 ? ' and ' : ', ');

/** What earlier sheets say about this medicine at this shop, set against the answer. */
function reason(g) {
  if (g.how === 'bill') return 'The bill itself names this doctor.';
  if (g.by === 'nobody') return g.past.length ? `Sold here before by ${g.past.map((p) => `${p.name} (${number(p.qty)} units)`).join(', ')}.` : g.how === 'none' ? REASONS[g.reason] : 'No earlier sheet says who sold it here.';
  if (!g.past.length) return 'No earlier sheet says who sold it here, so only you can tell.';
  const sold = g.past.map((p) => `${p.name} (${number(p.qty)} units)`).join(', ');
  if (g.verdict === 'good') return `Sold here before by ${sold}.`;
  const missing = g.past.filter((p) => !g.doctors.some((d) => d.id === p.id)), fresh = g.doctors.filter((d) => !g.past.some((p) => p.id === d.id));
  return `Sold here before by ${sold}.${missing.length ? ` ${names(missing)} ${missing.length === 1 ? 'isn’t' : 'aren’t'} in this answer.` : ''}${fresh.length ? ` ${names(fresh)} ${fresh.length === 1 ? 'has' : 'have'} no past sale of it here.` : ''}`;
}

/** Goes through every medicine line on the bills: what looks off comes first, and each can be ticked, changed or split differently. */
const entries = (groups) => groups.reduce((t, g) => t + g.lines.length, 0);
export function CheckAnswers() {
  const state = useApi(`/review/answers${usePeriod()}`);
  const [by, setBy] = useState('doctor');
  const [who, setWho] = useState('all');
  const [show, setShow] = useState('todo');
  const [find, setFind] = useState('');
  const [changing, setChanging] = useState(null);
  const all = state.data ?? [];
  const mine = useMemo(() => all.filter((g) => who === 'all' || g.by === who), [all, who]);
  const test = { all: () => true, todo: (g) => !g.checked && g.by !== 'nobody', open: (g) => g.by === 'nobody', look: (g) => !g.checked && g.verdict === 'look', done: (g) => g.checked };
  const rows = mine.filter(test[show]).filter((g) => !find.trim() || nameKey([g.medicine, g.shop, g.area, g.city, ...g.doctors.map((d) => d.name), ...g.lines.map((l) => l.bill_no)].join(' ')).includes(nameKey(find)));
  const sections = useMemo(() => {
    const map = new Map();
    const put = (id, name, link, g, amount) => { const s = map.get(id) ?? { id, name, link, amount: 0, rows: [] }; s.amount += amount; s.rows.push(g); map.set(id, s); };
    for (const g of rows) {
      if (by === 'medicine') put(g.medicine_id, g.medicine, `/medicines/${g.medicine_id}`, g, g.amount);
      else if (by === 'shop') put(g.shop_id, g.shop, `/shops/${g.shop_id}`, g, g.amount);
      else if (g.by === 'nobody') put('open', 'No doctor yet', null, g, g.amount);
      else if (!g.doctors.length) put('counter', 'Counter sales, no doctor', null, g, g.amount);
      else for (const d of g.doctors) put(d.id, d.name, `/doctors/${d.id}`, g, d.amount);
    }
    for (const s of map.values()) s.rows.sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || b.amount - a.amount);
    return [...map.values()].sort((a, b) => (a.id === 'open') - (b.id === 'open') || b.amount - a.amount);
  }, [rows, by]);
  const n = (k) => entries(mine.filter(test[k]));
  const done = n('done');

  /** Opens the choose-or-split window for every line of an answer at once. */
  const change = async (g, ratio) => {
    const bill = await get(`/bills/${g.lines[0].bill_id}`);
    const line = bill.lines.find((l) => l.id === g.lines[0].id);
    setChanging({ ...line, shop: g.shop, ids: g.lines.map((l) => l.id), qty: g.qty, amount: g.amount, locked: g.locked, bill_date: g.lines[0].bill_date, always: g.how === 'rule', ratio, credits: g.doctors.map((d) => ({ doctor_id: d.id, qty: d.qty, pct: d.pct })) });
  };
  return <Wait state={state}>{() => <>
    <p className="sub" style={{ marginBottom: 14 }}>Each row is one medicine on one bill in this period, with the doctor it went to. Press Correct on the ones that are right, or change the doctor. If a row changes later, its tick goes and it comes back here.</p>
    <div className="checkbar">
      <label>Group by<select value={by} onChange={(e) => setBy(e.target.value)}><option value="doctor">Doctor</option><option value="medicine">Medicine</option><option value="shop">Shop</option></select></label>
      <label>Rows<select value={who} onChange={(e) => setWho(e.target.value)}><option value="all">All</option><option value="you">Decided by you</option><option value="self">Matched by the app</option></select></label>
      <label className="grow">Find<input type="search" value={find} placeholder="Medicine, doctor, shop, area or bill number" onChange={(e) => setFind(e.target.value)} /></label>
    </div>
    <div className="by" role="radiogroup" aria-label="Show">{[['all', 'All'], ['todo', 'To check'], ['look', 'Worth a look'], ['open', 'No doctor yet'], ['done', 'Checked']].map(([k, label]) => <button key={k} type="button" role="radio" className="pill" aria-checked={show === k} aria-pressed={show === k} onClick={() => setShow(k)}>{label} · {number(n(k))}</button>)}</div>
    {mine.length > 0 && <p className="progress"><progress value={done} max={n('all')} aria-label="Bill rows checked" /><span className="sub">{number(done)} of {number(n('all'))} bill rows checked</span></p>}
    {!sections.length ? <Empty title={find.trim() ? 'Nothing found' : show === 'done' ? 'Nothing ticked yet' : !mine.length ? 'No bills in this period' : show === 'look' ? 'Nothing looks off' : show === 'open' ? 'Every row has a doctor' : 'Everything is checked'}>{find.trim() ? 'Try another name, or choose All.' : show === 'look' && n('todo') ? 'Rows with nothing to compare them with are still under To check.' : 'Change the period at the top to see other bills.'}</Empty>
      : sections.map((s) => <Section key={s.id} s={s} by={by} onChange={change} />)}
    {changing && <Settle line={changing} onClose={() => setChanging(null)} />}
  </>}</Wait>;
}

const tick = (groups, checked) => post('/review/checked', { checked, lines: groups.flatMap((g) => g.lines.map(({ id, answer }) => ({ id, answer }))) });

function Section({ s, by, onChange }) {
  const [busy, run] = useAction();
  const left = s.rows.filter((g) => !g.checked && g.by !== 'nobody'), odd = entries(left.filter((g) => g.verdict === 'look'));
  const all = async () => {
    if (!(await ask({ title: `Tick all ${number(entries(left))} under ${s.name}?`, body: `Do this once you have read through them.${odd ? ` ${count(odd, 'row is', 'rows are')} marked “Worth a look”.` : ''} You can take a tick off again under Checked.`, action: 'Tick all as correct' }))) return;
    run(() => tick(left, true), `${count(entries(left), 'bill row')} ticked.`);
  };
  return <section className="answers">
    <div className="head"><h2>{s.link ? <Link to={s.link}>{s.name}</Link> : s.name}</h2><span className="sub">{count(entries(s.rows), 'bill row')} · {rupees(s.amount)}</span>
      {left.length > 1 && <Button kind="small" busy={busy} onClick={all}>All {number(entries(left))} correct</Button>}</div>
    {s.rows.map((g) => <Answer key={g.key} g={g} by={by} onChange={onChange} />)}
  </section>;
}

function Answer({ g, by, onChange }) {
  const [busy, run] = useAction();
  const [open, setOpen] = useState(false);
  const split = g.doctors.length > 1;
  const [label, tone] = SAYS[g.verdict];
  return <div className="answer" data-verdict={g.verdict}>
    <div className="what">
      {by !== 'medicine' && <b><Link to={`/medicines/${g.medicine_id}`}>{g.medicine}</Link></b>}
      {by !== 'shop' && <span>{by === 'medicine' ? <b><Link to={`/shops/${g.shop_id}`}>{g.shop}</Link></b> : <>at <Link to={`/shops/${g.shop_id}`}>{g.shop}</Link></>}{address(g) && <small>{address(g)}</small>}</span>}
      <small>{number(g.qty)} units · {rupees(g.amount)} · <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{count(g.lines.length, 'bill')}</button></small>
    </div>
    <div className="given">
      {g.doctors.length ? g.doctors.map((d) => <div key={d.id}><b>{d.name}</b>{split && <span className="sub"> {percent(d.pct ?? (d.qty * 100) / g.qty)} · {number(d.qty)} units · {rupees(d.amount)}</span>}</div>) : <b>{g.by === 'nobody' ? 'No doctor yet' : 'Counter sale'}</b>}
      <small>{HOW[g.how]}</small>
    </div>
    <div className="says"><span className={`chip ${tone}`}>{label}</span><small>{reason(g)}</small></div>
    <div className="do">
      {g.by === 'nobody' ? null : g.checked ? <Button kind="small" busy={busy} onClick={() => run(() => tick([g], false), 'Tick taken off.')}>Untick</Button> : <Button kind="small primary" busy={busy} onClick={() => run(() => tick([g], true), 'Ticked as correct.')}>Correct</Button>}
      {split && <Button kind="small" busy={busy} onClick={() => run(() => onChange(g, true))}>Change ratio</Button>}
      <Button kind={g.by === 'nobody' ? 'small primary' : 'small'} busy={busy} onClick={() => run(() => onChange(g, false))}>{g.by === 'nobody' ? 'Choose doctor' : split ? 'Change doctors' : 'Change doctor'}</Button>
    </div>
    {open && <ul className="plain-list">{g.lines.map((l) => <li key={l.id}><span>Bill <Link to={`/bills/${l.bill_id}`}>{l.bill_no}</Link> · {date(l.bill_date)}</span><span>{number(l.qty)} units · {rupees(l.amount)}</span></li>)}</ul>}
  </div>;
}
