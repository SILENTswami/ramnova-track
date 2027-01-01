import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { address, nameKey } from '../../shared/text.js';
import { get, post, put, useApi } from '../api.js';
import { count, date, number, percent, rupees } from '../format.js';
import { Given, evenPercents, fillRest, given } from '../suggest.jsx';
import { Button, Empty, Field, Icon, Modal, Page, Picker, Table, Wait, ask, findByName, useAction, usePeriod } from '../ui.jsx';

export default function Assign() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const options = useApi('/options');
  const shared = params.get('tab') === 'shared';
  if (id) return <Wait state={options}>{(o) => <Doctor key={id} id={id} options={o} />}</Wait>;
  return <Page title="Assign medicines" sub="Which medicines each doctor prescribes, and at which shops. This decides whose each bill row is.">
    <div className="tabs" role="tablist">{[['', 'Doctors'], ['shared', 'Shared medicines and ratios']].map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={shared === Boolean(k)} onClick={() => setParams(k ? { tab: k } : {})}>{label}</button>)}</div>
    {shared ? <AllShared options={options.data} /> : <Doctors />}
  </Page>;
}

/* ---------- every doctor, with what is missing ---------- */
function Doctors() {
  const state = useApi(`/doctors${usePeriod()}`);
  const [show, setShow] = useState('all');
  return <Wait state={state}>{(all) => {
    const active = all.filter((d) => d.active !== 0), lacks = (d) => !d.medicines || !d.shops;
    const rows = show === 'all' ? active : active.filter(lacks);
    return <>
      <p className="sub" style={{ marginBottom: 12 }}>Press a doctor’s name to see or change their medicines and shops. They need at least one of each.</p>
      <Table rows={rows} search placeholder="Find a doctor" sort={{ key: 'amount', desc: true }} searchText={(d) => `${d.name} ${d.area ?? ''} ${d.rep ?? ''}`}
        tools={<div className="by" style={{ marginBottom: 0 }} role="radiogroup" aria-label="Show">{[['all', 'All', active.length], ['lacks', 'Something missing', active.filter(lacks).length]].map(([k, label, n]) => <button key={k} type="button" role="radio" className="pill" aria-checked={show === k} aria-pressed={show === k} onClick={() => setShow(k)}>{label} · {number(n)}</button>)}</div>}
        empty={<Empty title={show === 'all' ? 'Add a doctor first' : 'Nothing is missing'} action={show === 'all' ? <Link className="btn primary" to="/doctors">Add doctors</Link> : null}>{show === 'all' ? null : 'Every doctor has at least one medicine and one shop.'}</Empty>}
        columns={[
          { key: 'name', label: 'Doctor', render: (d) => <><Link to={`/assign/${d.id}`}>{d.name}</Link>{lacks(d) && <small><span className="chip warn">{!d.medicines && !d.shops ? 'No medicines or shops' : !d.medicines ? 'No medicines' : 'No shops'}</span></small>}</> },
          { key: 'medicines', label: 'Medicines', num: true }, { key: 'shops', label: 'Shops', num: true },
          { key: 'amount', label: 'Sales', num: true, hide: true, render: (d) => (d.amount ? rupees(d.amount) : '–') },
        ]} />
    </>;
  }}</Wait>;
}

/* ---------- one doctor ---------- */
const current = (list) => new Map(list.filter((l) => !l.end_date).map((l) => [l.medicine_id ?? l.shop_id, { target_qty: l.target_qty ?? '', start_date: l.start_date ?? '' }]));
/** What differs between the saved list and the one on screen. */
const differs = (was, now) => ({
  added: [...now.keys()].filter((k) => !was.has(k)), gone: [...was.keys()].filter((k) => !now.has(k)),
  edited: [...now].filter(([k, v]) => was.has(k) && (String(was.get(k).target_qty) !== String(v.target_qty) || was.get(k).start_date !== v.start_date)).length,
});
const pairKey = (medicineId, shopId) => `${medicineId}|${shopId}`;

/** What is open and searched for is kept here, so it stays put when a save loads the lists again. */
function Doctor({ id, options }) {
  const state = useApi(`/doctors/${id}${usePeriod()}`);
  const [view, setView] = useState({ by: 'medicine', show: 'all', find: '', open: {}, full: [] });
  return <Wait state={state}>{(d) => <Links key={JSON.stringify([d.medicines, d.shops].map((l) => [...current(l)]))} d={d} options={options} view={view} setView={setView} />}</Wait>;
}

function Links({ d, options, view, setView }) {
  const go = useNavigate();
  const me = d.doctor, others = options.doctors.filter((x) => x.id !== me.id);
  const start = useMemo(() => ({ meds: current(d.medicines), shops: current(d.shops) }), [d]);
  const [meds, setMeds] = useState(start.meds);
  const [shops, setShops] = useState(start.shops);
  const [erase, setErase] = useState(false);
  const [ticks, setTicks] = useState(() => new Map());
  const [adding, setAdding] = useState(null);
  const off = useMemo(() => new Set(d.off.map((x) => pairKey(x.medicine_id, x.shop_id))), [d.off]);
  const [overlaps, setOverlaps] = useState([]);
  const [busy, run] = useAction();
  const m = differs(start.meds, meds), s = differs(start.shops, shops);
  // Only boxes that differ from what is saved, for medicines and shops still in the lists.
  const pairs = [...ticks].filter(([k, on]) => on === off.has(k)).map(([k, on]) => { const [medicine_id, shop_id] = k.split('|'); return { medicine_id, shop_id, on }; }).filter((x) => meds.has(x.medicine_id) && shops.has(x.shop_id));
  const offNow = pairs.filter((x) => !x.on).length, onNow = pairs.length - offNow, removed = m.gone.length + s.gone.length;
  const changes = [
    m.added.length && `${count(m.added.length, 'medicine')} added`, s.added.length && `${count(s.added.length, 'shop')} added`, m.gone.length && `${count(m.gone.length, 'medicine')} taken off`, s.gone.length && `${count(s.gone.length, 'shop')} taken off`,
    offNow && `${number(offNow)} switched off at a shop`, onNow && `${number(onNow)} switched on`, m.edited + s.edited > 0 && 'target or date changed',
  ].filter(Boolean);
  const dirty = changes.length > 0;
  const lists = { medicine: { now: meds, set: setMeds, before: start.meds, diff: m }, shop: { now: shops, set: setShops, before: start.shops, diff: s } };

  // Only what is being added can share something new with another doctor; what is saved already says so in the list.
  useEffect(() => {
    if (!(m.added.length || s.added.length) || !meds.size || !shops.size) { setOverlaps([]); return; }
    const look = (medicine_ids, shop_ids) => (medicine_ids.length && shop_ids.length ? post('/overlaps', { doctor_id: me.id, medicine_ids, shop_ids }, { quiet: true }) : []);
    const t = setTimeout(() => Promise.all([look(m.added, [...shops.keys()]), look([...meds.keys()].filter((k) => start.meds.has(k)), s.added)]).then((r) => setOverlaps(r.flat())).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [meds, shops, start, me.id]);

  // What was just added comes first in the list, so nothing may be filtered out at that moment.
  const add = (what, ids) => {
    const { now, set, before } = lists[what], next = new Map(now);
    for (const k of ids) next.set(k, before.get(k) ?? { target_qty: '', start_date: '' });
    set(next); setAdding(null); setView({ ...view, by: what, show: 'all', find: '' });
  };
  const copyFrom = (otherId) => { setAdding(null); run(async () => {
    const o = await get(`/doctors/${otherId}`);
    const merge = (map, list) => { const next = new Map(map); for (const [k, v] of current(list)) if (!next.has(k)) next.set(k, v); return next; };
    setMeds(merge(meds, o.medicines)); setShops(merge(shops, o.shops)); setView((v) => ({ ...v, show: 'all', find: '' }));
  }, 'Added that doctor’s medicines and shops. Check them, then save.'); };
  const save = () => run(async () => {
    const list = (map) => [...map].map(([itemId, v]) => ({ id: itemId, target_qty: v.target_qty === '' ? null : v.target_qty, start_date: v.start_date || null }));
    return put(`/doctors/${me.id}/links`, { medicines: list(meds), shops: list(shops), erase, pairs });
  }, (r) => `Saved. ${r.changed ? `${count(r.changed, 'bill row')} updated to match.` : ''}`);
  const leave = async (to) => { if (!dirty || await ask({ title: 'Leave without saving?', body: `Your changes to ${me.name} aren’t saved yet.`, action: 'Leave' })) go(to); };

  return <Page title={me.name} back={['/assign', 'All doctors']} sub={[me.speciality, me.area, d.rep && `Rep: ${d.rep.name}`].filter(Boolean).join(' · ') || null}
    actions={<><label className="sr" htmlFor="other">Go to another doctor</label><div className="other"><Picker id="other" options={others} onPick={(x) => leave(`/assign/${x}`)} placeholder="Go to another doctor" /></div><Link className="btn" to={`/doctors/${me.id}`}>See sales</Link></>}>
    <div className="actions"><Button icon="plus" onClick={() => setAdding('medicine')}>Add medicines</Button><Button icon="plus" onClick={() => setAdding('shop')}>Add shops</Button></div>
    {overlaps.length > 0 && <div className="warnbox"><b>{overlaps.length >= 50 ? 'Many' : number(overlaps.length)} of these will be shared with another doctor.</b> Save first. Then open the medicine and press Set who gets it.
      <ul>{overlaps.slice(0, 4).map((o, i) => <li key={i}>{o.name} also has {o.medicine} at {o.shop}</li>)}{overlaps.length > 4 && <li>and more</li>}</ul></div>}
    <DoctorMap d={d} lists={lists} options={options} off={off} ticks={ticks} setTicks={setTicks} view={view} setView={setView} locked={dirty} onCopy={() => setAdding('copy')} />
    {adding === 'copy' ? <Modal small title="Copy from another doctor" onClose={() => setAdding(null)} footer={<Button onClick={() => setAdding(null)}>Cancel</Button>}>
      <Field label="Doctor to copy from" hint="Adds all their medicines and shops here. Nothing is saved until you press Save."><Picker options={others} onPick={copyFrom} placeholder="Type a name" /></Field></Modal>
      : adding && <AddList what={adding} items={options[`${adding}s`].filter((i) => !lists[adding].now.has(i.id) && i.active !== 0)} onClose={() => setAdding(null)} onAdd={(ids) => add(adding, ids)} onCopy={() => setAdding('copy')} />}
    {dirty && <div className="savebar">
      <div><b>Not saved yet: {changes.join(', ')}.</b>
        {offNow > 0 && <p className="sub">Bill rows for what you switch off go to whoever else has it there, or to Needs decision. Earlier bills change too; rows you chose by hand don’t.</p>}
        {removed > 0 && <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
          <label className="check"><input type="radio" name="how" checked={!erase} onChange={() => setErase(false)} /><span>Stop from today. Bills before today stay with {me.name}.</span></label>
          <label className="check"><input type="radio" name="how" checked={erase} onChange={() => setErase(true)} /><span>Remove completely, as if never assigned. Use this for mistakes.</span></label>
        </div>}
      </div>
      <div className="actions"><Button onClick={() => { setMeds(start.meds); setShops(start.shops); setTicks(new Map()); }}>Undo changes</Button><Button kind="primary" icon="check" busy={busy} onClick={save}>Save</Button></div>
    </div>}
  </Page>;
}

function AddList({ what, items, onAdd, onCopy, onClose }) {
  const [query, setQuery] = useState('');
  const [picked, setPicked] = useState([]);
  const { list, more } = useMemo(() => findByName(items, query, 80), [items, query]);
  const flip = (k) => setPicked((now) => (now.includes(k) ? now.filter((x) => x !== k) : [...now, k]));
  return <Modal title={`Add ${what}s`} onClose={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" disabled={!picked.length} onClick={() => onAdd(picked)}>{picked.length ? `Add ${count(picked.length, what)}` : `Add ${what}s`}</Button></>}>
    <label className="search" style={{ maxWidth: 'none' }}><Icon name="search" size={16} /><span className="sr">Find a {what}</span><input type="search" autoFocus placeholder={what === 'shop' ? 'Find by shop name, area or code' : 'Find a medicine'} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    {!picked.length && <button type="button" className="link" style={{ marginTop: 10 }} onClick={onCopy}>Or copy from another doctor</button>}
    <ul className="ticklist">{list.map((i) => <li key={i.id}><label><input type="checkbox" checked={picked.includes(i.id)} onChange={() => flip(i.id)} /><span>{i.name}{(i.sub ?? i.company) && <small>{i.sub ?? i.company}</small>}</span></label></li>)}
      {more > 0 && <li className="sub">{number(more)} more. Type to narrow it down.</li>}{!list.length && <li className="sub">{items.length ? `Nothing matches “${query}”.` : <>Every {what} is added already.</>}</li>}</ul>
  </Modal>;
}

const SHOW = {
  all: ['Everything', 'Nothing here yet', () => true], sold: ['Sold', 'Nothing has sold yet', (r) => r.all],
  shared: ['Shared', 'Nothing is shared with another doctor', (r) => r.share], off: ['Switched off', 'Nothing is switched off', (r) => !r.on || !r.was],
};
/** Moves the keyboard to what took the place of the button just pressed. */
const focusOn = (id) => setTimeout(() => (document.getElementById(id) ?? document.getElementById('find'))?.focus(), 30);

/**
 * The doctor's medicines, each opening to its shops, or the other way round. A medicine counts at every shop unless its box is unticked.
 * Everything here waits for the page's Save button, except who gets a shared medicine, which is saved by its own dialog.
 */
function DoctorMap({ d, lists, options, off, ticks, setTicks, view, setView, locked, onCopy }) {
  const me = d.doctor, { by, show, find } = view, meds = lists.medicine, shops = lists.shop;
  const sold = useApi(`/pairs${usePeriod()}`), shared = useApi(`/shared${usePeriod(`&doctor=${me.id}`)}`);
  const [editing, setEditing] = useState(null);
  const rows = useMemo(() => {
    const keyed = (list) => new Map((list ?? []).map((r) => [pairKey(r.medicine_id, r.shop_id), r]));
    const mine = keyed(d.cells), all = keyed(sold.data), share = keyed(shared.data), out = [];
    const S = options.shops.filter((x) => shops.now.has(x.id));
    for (const m of options.medicines) if (meds.now.has(m.id)) for (const s of S) {
      const key = pairKey(m.id, s.id), was = !off.has(key), on = ticks.get(key) ?? was;
      const saved = meds.before.has(m.id) && shops.before.has(s.id) && on === was;
      out.push({ key, m, s, on, was, mine: mine.get(key), all: all.get(key), share: on && saved ? share.get(key) : null });
    }
    return out;
  }, [d.cells, sold.data, shared.data, options, meds.now, shops.now, meds.before, shops.before, off, ticks]);

  const byMed = by === 'medicine', { now, set, before } = lists[by], other = byMed ? shops : meds, what = byMed ? 'shop' : 'medicine';
  const head = (r) => (byMed ? r.m : r.s), item = (r) => (byMed ? r.s : r.m), cellHead = (c) => (byMed ? c.medicine_id : c.shop_id), cellItem = (c) => (byMed ? c.shop : c.medicine);
  const words = nameKey(find).split(' ').filter(Boolean), narrowed = show !== 'all' || words.length > 0;
  const has = (...names) => { const hay = nameKey(names.map((n) => n ?? '').join(' ')); return words.every((w) => hay.includes(w)); };
  const group = (list, key) => { const map = new Map(); for (const x of list) { const k = key(x); if (map.has(k)) map.get(k).push(x); else map.set(k, [x]); } return map; };
  const rowsOf = group(rows, (r) => head(r).id), cellsOf = group(d.cells.filter((c) => c.qty), cellHead);
  const money = (r) => r.mine?.amount ?? 0, worth = (r) => r.all?.amount ?? -1, fresh = (r) => !other.before.has(item(r).id);
  const sum = (list, key) => list.reduce((t, c) => t + c[key], 0);
  const list = options[`${by}s`].filter((h) => now.has(h.id) || before.has(h.id)).map((h) => {
    const named = has(h.name, byMed ? '' : h.sub), whole = show === 'all' && named; // whole: its own name matches, so all of it shows
    const mine = (rowsOf.get(h.id) ?? []).filter((r) => whole || (SHOW[show][2](r) && (named || has(r.m.name, r.s.name, r.s.sub))));
    const cells = (whole ? cellsOf.get(h.id) ?? [] : mine.flatMap((r) => (r.mine?.qty ? [r.mine] : []))).sort((a, b) => b.amount - a.amount);
    return { ...h, whole, cells, gone: !now.has(h.id), isNew: !before.has(h.id), amount: sum(cells, 'amount'), rows: mine.sort((a, b) => fresh(b) - fresh(a) || money(b) - money(a) || worth(b) - worth(a) || item(a).name.localeCompare(item(b).name)) };
  }).filter((g) => g.whole || g.rows.length).sort((a, b) => b.isNew - a.isNew || b.amount - a.amount || a.name.localeCompare(b.name));
  const outside = (cells) => cells.filter((c) => !(meds.now.has(c.medicine_id) && shops.now.has(c.shop_id)));
  const stray = outside(d.cells).filter((c) => c.qty && !now.has(cellHead(c)) && !before.has(cellHead(c)));

  const tick = (some, on) => setTicks((was) => { const next = new Map(was); for (const r of some) next.set(r.key, on); return next; });
  const change = (id, value) => { const next = new Map(now); if (value) next.set(id, value); else next.delete(id); set(next); };
  const fill = (id) => setView((v) => ({ ...v, full: [...v.full, id] }));
  const some = (n) => (n === 1 ? what : `${what}s`);

  const line = (r) => <li key={r.key} data-off={!r.on} className={r.on === r.was && !fresh(r) ? '' : 'new'}>
    <label><input type="checkbox" checked={r.on} onChange={() => tick([r], !r.on)} aria-label={`${r.m.name} counts for ${me.name} at ${r.s.name}`} /><span><b>{item(r).name}</b>{fresh(r) && <span className="chip good">New</span>}{byMed && r.s.sub && <small>{r.s.sub}</small>}
      {(!r.on || !r.was) && <small>{r.on === r.was ? 'Switched off' : r.on ? 'On again after you save' : 'Off after you save'}</small>}</span></label>
    <div className="got">{r.mine?.qty ? <><b>{rupees(r.mine.amount)}</b><small>{count(r.mine.qty, 'unit')}</small></> : <small>{r.all?.qty ? 'None given to them' : r.all ? 'No sales in this period' : 'Not sold yet'}</small>}{r.all?.qty > (r.mine?.qty ?? 0) && <small>{number(r.all.qty)} sold here in all</small>}</div>
    {r.share && <><div className="gets"><Who r={r.share} me={me.id} /></div><Button kind="small" disabled={locked} aria-label={`${setLabel(r.share)}: ${r.m.name} at ${r.s.name}`} onClick={() => setEditing(r.share)}>{setLabel(r.share)}</Button></>}
  </li>;

  const block = (g) => {
    if (g.gone) return <div key={g.id} className="mapgroup gone"><span><s>{g.name}</s><small>Comes off when you save</small></span><Button kind="small" id={`keep-${g.id}`} onClick={() => { change(g.id, before.get(g.id)); focusOn(`open-${g.id}`); }}>Keep it</Button></div>;
    const open = view.open[g.id] ?? (narrowed && list.length <= 6), v = now.get(g.id), names = g.cells.map(cellItem), not = g.rows.filter((r) => !r.on), idle = g.rows.filter((r) => !r.all && r.on);
    const shares = g.rows.filter((r) => r.share && (r.all || r.share.kind !== 'ask')).length, stopped = g.rows.filter((r) => r.share?.kind === 'stopped').length, extra = g.whole ? outside(g.cells) : [];
    const unsold = !g.whole || view.full.includes(g.id) ? [] : g.rows.filter((r) => !r.all && r.on && r.was && !fresh(r) && !(r.share && r.share.kind !== 'ask')), quiet = unsold.length < g.rows.length ? unsold : [];
    const at = (n, word) => (byMed ? `${word} at ${count(n, 'shop')}` : `${count(n, 'medicine')} ${word.toLowerCase()}`);
    const notes = [not.length && at(not.length, 'Switched off'), shares && at(shares, 'Shared'), v.target_qty && `Target ${number(Number(v.target_qty))} a month`, v.start_date && `Bills from ${date(v.start_date)}`].filter(Boolean);
    return <div key={g.id} className={`mapgroup${g.isNew ? ' new' : ''}`}>
      <button type="button" id={`open-${g.id}`} aria-expanded={open} onClick={() => setView({ ...view, open: { ...view.open, [g.id]: !open } })}>
        <span><b>{g.name}</b>{g.isNew && <span className="chip good">New</span>}{stopped > 0 && <span className="chip warn">{count(stopped, 'saved answer')} not in use</span>}{!byMed && g.sub && <small>{g.sub}</small>}
          <small>{!names.length ? (g.whole ? 'No sales for them in this period' : `No sales for them ${byMed ? 'at these shops' : 'of these medicines'}`) : names.length < 3 ? `${byMed ? 'Sold at' : 'Bought'} ${names.join(' and ')}` : byMed ? `Sold at ${number(names.length)} shops, most at ${names[0]}` : `Bought ${number(names.length)} medicines, most of all ${names[0]}`}</small>{notes.length > 0 && <small>{notes.join(' · ')}</small>}</span>
        <span className="got">{names.length > 0 && <><b>{rupees(g.amount)}</b><small>{count(sum(g.cells, 'qty'), 'unit')}</small></>}</span><Icon name="back" size={16} /></button>
      {open && <div className="inside">
        {g.isNew ? <p className="sub">Save first. Then you can see who else has it.</p> : locked && g.rows.some((r) => r.share) && <p className="sub">Save your changes first. Then you can change who gets it.</p>}
        {g.rows.length ? <ul>{g.rows.filter((r) => !quiet.includes(r)).map(line)}</ul> : <p className="sub">No {what}s yet. Press Add {what}s above.</p>}
        {extra.length > 0 && <p className="sub">Also given to them: {extra.map((c) => `${cellItem(c)} (${count(c.qty, 'unit')})`).join(', ')}. Not in their {what}s now.</p>}
        <p className="tools">{quiet.length > 0 && <button type="button" className="link" onClick={() => fill(g.id)}>Show {number(quiet.length)} more {some(quiet.length)} with no sale yet</button>}
          {not.length > 0 && <button type="button" className="link" onClick={() => tick(not, true)}>Tick all</button>}
          {g.whole && idle.length > 0 && idle.length < g.rows.length && <button type="button" className="link" onClick={() => { tick(idle, false); fill(g.id); }}>Untick the {number(idle.length)} with no sale yet</button>}</p>
        <div className="rare"><details><summary>{byMed ? 'Monthly target and start date' : 'Start date'}</summary><div className="extras">
          {byMed && <label>Monthly target<input type="number" min="0" inputMode="numeric" value={v.target_qty} placeholder="Units" onChange={(e) => change(g.id, { ...v, target_qty: e.target.value })} /></label>}<label>Count bills from<input type="date" value={v.start_date} onChange={(e) => change(g.id, { ...v, start_date: e.target.value })} /></label></div></details>
          <button type="button" className="link" onClick={() => { change(g.id); focusOn(`keep-${g.id}`); }}>Take this {by} off</button></div></div>}
    </div>;
  };

  return <section className="map"><h2 className="sr">Medicines and shops</h2>
    {!meds.now.size && !shops.now.size && !list.length ? <Empty title="No medicines or shops yet" action={<div className="actions"><Button onClick={onCopy}>Copy from another doctor</Button></div>}>Press Add medicines and Add shops above, and tick them from the list.</Empty> : <Wait state={sold.error || !sold.data ? sold : shared}>{() => <>
      <div className="find">
        <div className="by" role="radiogroup" aria-label="Arrange">{[['medicine', 'By medicine'], ['shop', 'By shop']].map(([k, label]) => <button key={k} type="button" role="radio" className="pill" aria-checked={by === k} aria-pressed={by === k} onClick={() => setView({ ...view, by: k })}>{label} · {number(lists[k].now.size)}{lists[k].diff.added.length > 0 && ` · ${number(lists[k].diff.added.length)} new`}</button>)}</div>
        <label className="search"><Icon name="search" size={16} /><span className="sr">Find a medicine or shop</span><input id="find" type="search" value={find} placeholder="Medicine or shop" onChange={(e) => setView({ ...view, find: e.target.value })} /></label>
        <label className="show">Show<select value={show} onChange={(e) => setView({ ...view, show: e.target.value })}>{Object.entries(SHOW).map(([k, [label]]) => <option key={k} value={k}>{label}</option>)}</select></label>
      </div>
      <p className="sub">Press a {by} to see its {what}s. Untick {byMed ? 'a shop where the medicine isn’t theirs' : 'a medicine that isn’t theirs there'}.</p>
      {list.length ? list.map(block) : <Empty title={words.length ? `Nothing matches “${find}”` : show === 'all' ? `No ${by}s yet` : SHOW[show][1]}>{!narrowed && `Press Add ${by}s above and tick them from the list.`}</Empty>}
      {stray.length > 0 && <p className="sub stray">Also given to {me.name}, though not in their {by}s: {stray.slice(0, 5).map((c) => `${c.medicine} at ${c.shop} (${count(c.qty, 'unit')})`).join(', ')}{stray.length > 5 ? ` and ${number(stray.length - 5)} more` : ''}.</p>}
    </>}</Wait>}
    {editing && <Ratio pair={editing} doctors={options.doctors} onClose={() => setEditing(null)} />}
  </section>;
}

/* ---------- who gets a medicine that several doctors have ---------- */
function AllShared({ options }) {
  const state = useApi(`/shared${usePeriod()}`);
  const [show, setShow] = useState('all');
  const [find, setFind] = useState('');
  return <Wait state={state}>{(every) => {
    const rows = every.filter((r) => r.ever || r.kind !== 'ask');
    const test = { all: () => true, ask: (r) => r.kind === 'ask' || r.kind === 'stopped', one: (r) => r.kind === 'one', split: (r) => r.kind === 'split' };
    const words = nameKey(find).split(' ').filter(Boolean);
    const list = rows.filter(test[show]).filter((r) => { const hay = nameKey([r.medicine, r.shop, r.area, r.city, ...r.doctors.map((d) => d.name)].join(' ')); return words.every((w) => hay.includes(w)); });
    return <>
      <p className="sub" style={{ marginBottom: 12 }}>Medicines that two or more doctors have at the same shop, and who gets them. What you set here is used for every new bill.</p>
      <div className="by" role="radiogroup" aria-label="Show">{[['all', 'All'], ['ask', 'You choose each time'], ['one', 'Always one doctor'], ['split', 'Split by ratio']].map(([k, label]) => <button key={k} type="button" role="radio" className="pill" aria-checked={show === k} aria-pressed={show === k} onClick={() => setShow(k)}>{label} · {number(rows.filter(test[k]).length)}</button>)}</div>
      <label className="search" style={{ marginBottom: 14 }}><Icon name="search" size={16} /><span className="sr">Find</span><input type="search" value={find} placeholder="Medicine, shop, area or doctor" onChange={(e) => setFind(e.target.value)} /></label>
      {list.length ? <SharedList rows={list} options={options} /> : <Empty title={rows.length ? 'Nothing like that here' : 'Nothing is shared'} />}
    </>;
  }}</Wait>;
}

const setLabel = (r) => (r.kind === 'ask' ? 'Set who gets it' : 'Change');

/** Who gets a shared medicine at a shop. On a doctor's own page `me` is left out of the names it is shared with. */
function Who({ r, me }) {
  const names = (list) => list.map((x) => x.name).join(', '), among = (list, x) => list.some((y) => y.id === x.id);
  const rest = names(r.doctors.filter((x) => x.id !== me && !among(r.parts, x))), also = rest && <small>Also have it, but get none: {rest}</small>;
  if (r.kind === 'ask') return <>Shared {me ? 'with' : 'by'} {rest}<small>You choose on each new bill</small></>;
  if (r.kind === 'stopped') return <><span className="chip warn">Saved answer not in use</span><small>It names {names(r.parts.filter((x) => !among(r.doctors, x)))}. They don’t have this medicine here now. You choose on each new bill until you set it again.</small></>;
  if (r.kind === 'one') return <>Always {r.parts[0].name}{also}</>;
  return <>{r.parts.map((p) => <div key={p.id} className="part" data-me={p.id === me}><span>{p.name}</span><b>{percent(p.pct)}</b><i style={{ width: `${p.pct}%` }} /></div>)}{also}</>;
}

function SharedList({ rows, options }) {
  const [editing, setEditing] = useState(null);
  const [limit, setLimit] = useState(40);
  return <>
    {rows.slice(0, limit).map((r) => <div key={`${r.medicine_id}${r.shop_id}`} className="sharerow">
      <div><b>{r.medicine}</b><span>at {r.shop}</span><small>{[address(r), r.amount ? `${number(r.qty)} units · ${rupees(r.amount)}` : 'No sales in this period'].filter(Boolean).join(' · ')}</small></div>
      <div><Who r={r} /></div>
      <Button kind="small" disabled={!options} aria-label={`${setLabel(r)}: ${r.medicine} at ${r.shop}`} onClick={() => setEditing(r)}>{setLabel(r)}</Button>
    </div>)}
    {rows.length > limit && <Button onClick={() => setLimit(limit + 80)}>Show more ({number(rows.length - limit)})</Button>}
    {editing && <Ratio pair={editing} doctors={options.doctors} onClose={() => setEditing(null)} />}
  </>;
}

/** One box per doctor. 100 for one doctor means always that doctor; an empty box means none of it. */
function Ratio({ pair, doctors, onClose }) {
  const [shares, setShares] = useState(() => {
    const has = new Map(pair.parts.map((p) => [p.id, p]));
    return [...pair.parts, ...pair.doctors.filter((d) => !has.has(d.id))].map((d) => ({ doctor_id: d.id, name: d.name, here: pair.doctors.find((x) => x.id === d.id)?.here ?? 0, pct: has.get(d.id)?.pct ?? '' }));
  });
  const [hand, setHand] = useState(false);
  const [busy, run] = useAction();
  const used = shares.filter((s) => Number(s.pct) > 0), ok = given(shares, 'pct') === 100 && shares.every((s) => s.pct === '' || Number(s.pct) >= 0);
  const only = (id) => setShares((now) => now.map((s) => ({ ...s, pct: s.doctor_id === id ? 100 : '' })));
  const even = () => { const p = evenPercents(shares.length); setShares(shares.map((s, i) => ({ ...s, pct: p[i] }))); };
  const where = { medicine_id: pair.medicine_id, shop_id: pair.shop_id };
  const save = () => run(async () => { const r = await post('/review/always', { ...where, include_hand: hand, ...(used.length === 1 ? { doctor_id: used[0].doctor_id } : { shares: used.map((s) => ({ doctor_id: s.doctor_id, pct: Number(s.pct) })) }) }); onClose(); return r; },
    (r) => `Saved. ${pair.medicine} at ${pair.shop}: ${used.map((s) => `${s.name} ${percent(Number(s.pct))}`).join(', ')}.${r.changed ? ` ${count(r.changed, 'bill row')} updated.` : ''}`);
  const forget = async () => {
    if (!(await ask({ title: 'Choose each time instead?', body: `The saved answer for ${pair.medicine} at ${pair.shop} is forgotten. Bill rows it settled go back to Needs decision, and so do new ones.`, action: 'Choose each time' }))) return;
    run(async () => { await post('/review/forget', where); onClose(); }, 'You will choose on each new bill.');
  };
  return <Modal title={pair.medicine} onClose={onClose} footer={<>{pair.parts.length > 0 && <Button busy={busy} onClick={forget}>I’ll choose each time</Button>}<Button kind="primary" busy={busy} disabled={!ok} onClick={save}>Save</Button></>}>
    <p className="sub" style={{ marginBottom: 12 }}>At {pair.shop}. Write each doctor’s share; they must make 100%. For one doctor only, press <b>All</b>.</p>
    <div className="ratio">{shares.map((s, i) => <div key={s.doctor_id}><span><b>{s.name}</b><small>{s.here > 0 ? `Sold it here before: ${number(s.here)} units` : 'No past sale of it here known'}</small></span>
      <label><input type="number" min="0" max="100" step="any" inputMode="decimal" placeholder="0" aria-label={`Percentage for ${s.name}`} value={s.pct} onChange={(e) => { const pct = e.target.value; setShares((now) => now.map((x, n) => (n === i ? { ...x, pct } : x))); }} />%</label>
      <Button kind="small" onClick={() => only(s.doctor_id)}>All</Button></div>)}</div>
    <p className="tools"><Given shares={shares} by="pct" whole={100} /><button type="button" className="link" onClick={even}>Split evenly</button><button type="button" className="link" onClick={() => setShares(fillRest(shares, 'pct', 100))}>Fill the rest</button></p>
    <div style={{ maxWidth: 320 }}><Picker options={doctors.filter((d) => !shares.some((s) => s.doctor_id === d.id))} onPick={(id, d) => setShares([...shares, { doctor_id: id, name: d.name, here: 0, pct: '' }])} placeholder="Add another doctor" /></div>
    {pair.hand > 0 && <label className="check" style={{ marginTop: 14 }}><input type="checkbox" checked={hand} onChange={(e) => setHand(e.target.checked)} /><span>Also change {count(pair.hand, 'bill row')} you chose by hand<small>Otherwise {pair.hand === 1 ? 'it stays as it is' : 'they stay as they are'}, and this is used for the other rows and for new bills.</small></span></label>}
  </Modal>;
}
