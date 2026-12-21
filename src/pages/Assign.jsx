import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get, post, put, useApi } from '../api.js';
import { count, number } from '../format.js';
import { Button, Empty, Field, Icon, Page, Picker, Wait, findByName, useAction } from '../ui.jsx';

export default function Assign() {
  const { id } = useParams();
  const go = useNavigate();
  const options = useApi('/options');
  return <Page title="Assign medicines" sub="Choose a doctor, tick the medicines they will prescribe and the shops their patients buy from. Bills for those medicines at those shops are credited to them.">
    <Wait state={options}>{(o) => <>
      <div className="form" style={{ maxWidth: 520 }}><Field label="Doctor"><Picker options={o.doctors} value={id} onPick={(d) => go(`/assign/${d}`)} placeholder="Type the doctor’s name" /></Field></div>
      {!o.doctors.length && <Empty title="Add a doctor first" action={<Link className="btn primary" to="/doctors">Add doctors</Link>} />}
      {id && <Editor key={id} id={id} options={o} />}
    </>}</Wait>
  </Page>;
}

const current = (list) => new Map(list.filter((l) => !l.end_date).map((l) => [l.medicine_id ?? l.shop_id, { target_qty: l.target_qty ?? '', start_date: l.start_date ?? '' }]));
const same = (a, b) => a.size === b.size && [...a].every(([k, v]) => b.has(k) && String(b.get(k).target_qty ?? '') === String(v.target_qty ?? '') && (b.get(k).start_date ?? '') === (v.start_date ?? ''));

function Editor({ id, options }) {
  const state = useApi(`/doctors/${id}`);
  return <Wait state={state}>{(d) => <Links key={JSON.stringify([d.medicines, d.shops])} d={d} options={options} />}</Wait>;
}

function Links({ d, options }) {
  const start = useMemo(() => ({ meds: current(d.medicines), shops: current(d.shops) }), [d]);
  const [meds, setMeds] = useState(start.meds);
  const [shops, setShops] = useState(start.shops);
  const [erase, setErase] = useState(false);
  const [overlaps, setOverlaps] = useState([]);
  const [busy, run] = useAction();
  const removed = [...start.meds.keys()].filter((k) => !meds.has(k)).length + [...start.shops.keys()].filter((k) => !shops.has(k)).length;
  const dirty = !same(start.meds, meds) || !same(start.shops, shops);

  useEffect(() => {
    if (!meds.size || !shops.size) { setOverlaps([]); return; }
    const t = setTimeout(() => post('/overlaps', { doctor_id: d.doctor.id, medicine_ids: [...meds.keys()], shop_ids: [...shops.keys()] }, { quiet: true }).then(setOverlaps).catch(() => {}), 300);
    return () => clearTimeout(t);
  }, [meds, shops, d.doctor.id]);

  const copyFrom = (otherId) => run(async () => {
    const o = await get(`/doctors/${otherId}`);
    const add = (map, list) => { const next = new Map(map); for (const [k, v] of current(list)) if (!next.has(k)) next.set(k, v); return next; };
    setMeds(add(meds, o.medicines)); setShops(add(shops, o.shops));
  }, 'Added that doctor’s medicines and shops. Check them, then save.');
  const save = () => run(async () => {
    const list = (m) => [...m].map(([itemId, v]) => ({ id: itemId, target_qty: v.target_qty === '' ? null : v.target_qty, start_date: v.start_date || null }));
    return put(`/doctors/${d.doctor.id}/links`, { medicines: list(meds), shops: list(shops), erase });
  }, (r) => `Saved. ${r.changed ? `${count(r.changed, 'bill line')} updated to match.` : ''}`);

  return <>
    <div className="page-head" style={{ marginTop: 26, marginBottom: 14 }}>
      <div><h2><Link to={`/doctors/${d.doctor.id}`}>{d.doctor.name}</Link></h2><p className="sub">{[d.doctor.speciality, d.doctor.area, d.rep && `Rep: ${d.rep.name}`].filter(Boolean).join(' · ') || 'No details yet'}</p></div>
      <div style={{ width: 260 }}><Picker options={options.doctors.filter((x) => x.id !== d.doctor.id)} onPick={copyFrom} placeholder="Copy from another doctor" /></div>
    </div>
    <div className="two assign">
      <Choose title="Medicines" what="medicine" items={options.medicines} chosen={meds} setChosen={setMeds} target />
      <Choose title="Shops" what="shop" items={options.shops} chosen={shops} setChosen={setShops} />
    </div>
    {overlaps.length > 0 && <div className="warnbox">
      <b>Some of these are shared with another doctor.</b> When two doctors have the same medicine at the same shop, those bill lines wait for you to decide on the <Link to="/decide">Needs decision</Link> page. Decide once and it is remembered.
      <ul>{overlaps.slice(0, 6).map((o, i) => <li key={i}>{o.name} also has {o.medicine} at {o.shop}</li>)}{overlaps.length > 6 && <li>and {overlaps.length - 6} more</li>}</ul>
    </div>}
    <div className="savebar">
      <div>{dirty ? <b>{removed ? `${count(removed, 'item')} taken off.` : 'Changes not saved yet.'}</b> : <span className="sub">{count(meds.size, 'medicine')} and {count(shops.size, 'shop')} assigned.</span>}
        {removed > 0 && <div style={{ display: 'grid', gap: 4, marginTop: 6 }}>
          <label className="check"><input type="radio" name="how" checked={!erase} onChange={() => setErase(false)} /><span>Stop from today. Bills before today stay credited to {d.doctor.name}.</span></label>
          <label className="check"><input type="radio" name="how" checked={erase} onChange={() => setErase(true)} /><span>Remove completely, as if never assigned. Use this for mistakes.</span></label>
        </div>}
      </div>
      <div className="actions"><Button disabled={!dirty} onClick={() => { setMeds(start.meds); setShops(start.shops); }}>Undo changes</Button><Button kind="primary" icon="check" busy={busy} disabled={!dirty} onClick={save}>Save</Button></div>
    </div>
  </>;
}

/** A searchable tick list. Ticked items stay at the top; thousands of items are fine because only matches are drawn. */
function Choose({ title, what, items, chosen, setChosen, target }) {
  const [query, setQuery] = useState('');
  const [showDates, setShowDates] = useState(() => [...chosen.values()].some((v) => v.start_date));
  const ticked = useMemo(() => items.filter((i) => chosen.has(i.id)), [items, chosen]);
  const { list, more } = useMemo(() => findByName(items.filter((i) => !chosen.has(i.id) && i.active !== 0), query, 60), [items, chosen, query]);
  const visibleTicked = query ? findByName(ticked, query, 500).list : ticked;
  const toggle = (i) => { const next = new Map(chosen); if (next.has(i.id)) next.delete(i.id); else next.set(i.id, { target_qty: '', start_date: '' }); setChosen(next); };
  const edit = (itemId, key, value) => { const next = new Map(chosen); next.set(itemId, { ...next.get(itemId), [key]: value }); setChosen(next); };
  const row = (i, on) => <li key={i.id} className={on ? 'on' : ''}>
    <label><input type="checkbox" checked={on} onChange={() => toggle(i)} /><span>{i.name}<small>{i.company ?? i.area ?? ''}</small></span></label>
    {on && showDates && <input type="date" aria-label={`Count ${i.name} from`} title="Count bills from" style={{ width: 150, minHeight: 34 }} value={chosen.get(i.id).start_date} onChange={(e) => edit(i.id, 'start_date', e.target.value)} />}
    {on && target && <input type="number" min="0" inputMode="numeric" aria-label={`Monthly target for ${i.name}`} placeholder="Target" title="Monthly target, in units" value={chosen.get(i.id).target_qty} onChange={(e) => edit(i.id, 'target_qty', e.target.value)} />}
  </li>;
  return <div className="choose">
    <header>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}><h3>{title} <span className="sub">({number(chosen.size)} ticked)</span></h3>
        <label className="check" style={{ fontSize: 15 }}><input type="checkbox" checked={showDates} onChange={(e) => setShowDates(e.target.checked)} />Count from a date</label></div>
      <label className="search"><Icon name="search" size={16} /><span className="sr">Find a {what}</span><input type="search" placeholder={`Find a ${what}`} value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    </header>
    <ul>
      {visibleTicked.map((i) => row(i, true))}
      {list.map((i) => row(i, false))}
      {more > 0 && <li className="more">{number(more)} more. Type to find the one you want.</li>}
      {!items.length && <li className="more">No {what}s yet. <Link to={`/${what}s`}>Add some</Link> or <Link to="/import">import a list</Link>.</li>}
      {items.length > 0 && !visibleTicked.length && !list.length && <li className="more">Nothing matches “{query}”.</li>}
    </ul>
    {target && <small style={{ padding: '8px 16px' }}>Target is optional: how many units a month you expect. Shown against actual sales.</small>}
  </div>;
}
