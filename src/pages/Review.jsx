import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { address } from '../../shared/text.js';
import { get, post, useApi } from '../api.js';
import { count, date, number, rupees } from '../format.js';
import { Button, Empty, Page, Picker, REASONS, Status, Wait, ask, useAction, usePeriod } from '../ui.jsx';
import { Given, Suggestions, evenPercents, fillRest, given, suggest, worth } from '../suggest.jsx';
import { Settle } from './Bills.jsx';
import { CheckAnswers } from './Check.jsx';

export default function Review() {
  const [params, setParams] = useSearchParams();
  const view = ['none', 'check'].includes(params.get('tab')) ? params.get('tab') : 'review';
  const tab = view === 'none' ? 'none' : 'review';
  const tabs = useRef(null);
  const q = usePeriod(`&status=${tab}`);
  const state = useApi(`/review${q}`);
  const other = useApi(`/review${usePeriod(`&status=${tab === 'none' ? 'review' : 'none'}`)}`);
  const opts = useApi('/options');
  const counts = { [tab]: state.data?.total, [tab === 'none' ? 'review' : 'none']: other.data?.total };
  // On a phone the tabs run off the side, so bring the chosen one into view, again once the counts have widened them.
  useEffect(() => { const t = tabs.current?.querySelector('[aria-selected=true]'); if (t) tabs.current.scrollLeft = t.offsetLeft - tabs.current.offsetLeft - 20; }, [view, state.data, other.data]);
  return <Page title="Needs decision" sub={view === 'check' ? 'Every row of the bills, to make sure each medicine went to the right doctor.' : 'Bill lines that couldn’t be traced to exactly one doctor. Lines with the same medicine at the same shop are grouped, so one answer settles them all.'}>
    <div className="tabs" role="tablist" ref={tabs}>
      {[['review', 'Two or more doctors fit'], ['none', 'No doctor found'], ['check', 'Check all bill rows']].map(([k, label]) => <button key={k} role="tab" type="button" aria-selected={view === k} onClick={() => setParams(k === 'review' ? {} : { tab: k })}>{label}{counts[k] ? ` · ${number(counts[k].lines)}` : ''}</button>)}
    </div>
    {view === 'check' ? <CheckAnswers /> : <Wait state={state}>{(d) => (!d.groups.length
      ? <Empty title={tab === 'review' ? 'Nothing to decide' : 'Every line has a doctor'}>{tab === 'review' ? 'When two doctors have the same medicine at the same shop, their bill lines wait here.' : 'Lines show up here when nobody has been assigned that medicine at that shop.'}</Empty>
      : <>
        <p className="sub" style={{ marginBottom: 14 }}>{count(d.total.lines, 'line')} worth {rupees(d.total.amount)}, in {count(d.total.groups, 'group')}{d.groups.length < d.total.groups ? `. Showing the largest ${d.groups.length}.` : '.'}</p>
        {d.groups.map((g) => <Group key={`${g.medicine_id}${g.shop_id}${g.reason}`} g={g} tab={tab} doctors={opts.data?.doctors ?? []} q={q} />)}
      </>)}</Wait>}
  </Page>;
}

function Group({ g, tab, doctors, q }) {
  const { proven, fits, likely, others, removed } = suggest(g.candidates);
  // Nobody fits on the other tab, so everyone with the medicine or the shop is offered, nearest first.
  const close = g.candidates.filter((c) => !c.removed);
  const first = tab === 'review' ? likely : close.slice(0, 4), rest = tab === 'review' ? others : close.slice(4, 12);
  const sellers = fits.filter((c) => c.here > 0).length;
  const [who, setWho] = useState('');
  const [shares, setShares] = useState(null); // [{ doctor_id, pct }] while splitting
  const [all, setAll] = useState(false);
  const [lines, setLines] = useState(null);
  const [settling, setSettling] = useState(null);
  const [busy, run] = useAction();
  const nameOf = (id) => (doctors.find((d) => d.id === id) ?? g.candidates.find((d) => d.id === id))?.name ?? '';
  const pair = { medicine_id: g.medicine_id, shop_id: g.shop_id };
  const chosen = shares ? shares.map((s) => s.doctor_id) : who ? [who] : [];
  const ready = shares ? shares.length > 1 && shares.every((s) => Number(s.pct) > 0) && given(shares, 'pct') === 100 : Boolean(who);
  const these = g.lines === 1 ? 'Only this line' : `Only these ${count(g.lines, 'line')}`;

  const loadLines = async () => (await get(`/review/lines${q}&medicine=${g.medicine_id}&shop=${g.shop_id}`)).filter((l) => l.status === tab && l.reason === g.reason);
  const pick = (id) => {
    if (!shares) { setWho(id); return; }
    setShares((now) => (now.some((s) => s.doctor_id === id) ? now.filter((s) => s.doctor_id !== id) : [...now, { doctor_id: id, pct: '' }]));
  };
  const even = (ids) => { const p = evenPercents(ids.length || 1); return ids.map((doctor_id, i) => ({ doctor_id, pct: p[i] })); };
  const always = () => run(() => post('/review/always', { ...pair, ...(shares ? { shares } : { doctor_id: who }), since: g.first_date }),
    (r) => `Done. ${g.medicine} at ${g.shop} ${shares ? `is now shared ${shares.map((s) => `${nameOf(s.doctor_id)} ${number(Number(s.pct))}%`).join(', ')}` : `now goes to ${nameOf(who)}`}. ${count(r.changed, 'line')} updated.`);
  const only = () => run(async () => { const ids = (await loadLines()).map((l) => l.id); await post('/lines/settle', { line_ids: ids, action: 'credit', shares: shares ?? [{ doctor_id: who }] }); }, shares ? 'Saved the split.' : `Saved: ${nameOf(who)} prescribed these.`);
  const counter = async () => {
    if (!(await ask({ title: 'Mark as counter sales?', body: `${count(g.lines, 'line')} of ${g.medicine} at ${g.shop} will be kept out of every doctor’s sales. You can change any of them later from its bill.`, action: 'Mark as counter sales' }))) return;
    run(async () => { const ids = (await loadLines()).map((l) => l.id); await post('/lines/settle', { line_ids: ids, action: 'counter' }); }, 'Marked as counter sales.');
  };
  const change = (doctor_id, action, done) => run(() => post('/review/suggestion', { ...pair, doctor_id, action }), done);
  const remove = async (c) => {
    const left = fits.filter((f) => f.id !== c.id);
    // Ruling out all but one decides the line, so say so before it happens.
    if (tab === 'review' && left.length === 1 && !(await ask({ title: `Only ${left[0].name} is left`, body: `Without ${c.name}, only ${left[0].name} fits ${g.medicine} at ${g.shop}, so these lines go to ${left[0].name}, and so will later ones while nobody else fits. You can put ${c.name} back from any of those bills.`, action: `Remove ${c.name}` }))) return;
    if (who === c.id) setWho('');
    setShares((now) => now && now.filter((s) => s.doctor_id !== c.id));
    change(c.id, 'remove', `${c.name} won’t be suggested for this medicine at this shop.`);
  };
  const add = async (id) => {
    if (!g.candidates.some((c) => c.id === id && !c.removed && (tab === 'none' || fits.includes(c))) && !(await change(id, 'add', `${nameOf(id)} added to the suggestions.`))) return;
    if (!chosen.includes(id)) pick(id);
  };
  const why = tab === 'none' ? REASONS[g.reason] : proven
    ? `${sellers === 1 ? 'One doctor has' : `${number(sellers)} doctors have`} sold it at this shop before.${others.length ? ` ${number(others.length)} more ${others.length === 1 ? 'fits' : 'fit'}, but without a past sale of it here.` : ''}`
    : 'No past sale of it at this shop is known, so this is not a strong suggestion: each of these has the medicine and the shop.';
  return <div className="decide">
    <div className="head">
      <div><h3><Link to={`/medicines/${g.medicine_id}`}>{g.medicine}</Link> at <Link to={`/shops/${g.shop_id}`}>{g.shop}</Link></h3>{address(g) && <small>{address(g)}</small>}<small>{why}</small></div>
      <div><b>{rupees(g.amount)}</b><small>{count(g.lines, 'line')} · {number(g.qty)} units · {g.first_date === g.bill_date ? date(g.bill_date) : `${date(g.first_date)} to ${date(g.bill_date)}`}</small></div>
    </div>
    <p className="sub ask">{shares ? 'Who shares it? Press a name to put it in or take it out.' : 'Who prescribed it?'}</p>
    <div className="who">
      <Suggestions list={all ? [...first, ...rest] : first} chosen={chosen} onPick={pick} onRemove={remove} busy={busy} />
      <Picker options={doctors} value={!shares && who && !g.candidates.some((c) => c.id === who) ? who : ''} onPick={add} placeholder={first.length ? 'Add another doctor' : 'Choose a doctor'} />
    </div>
    <p className="more-names">
      {rest.length > 0 && <button type="button" className="link" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show ${number(rest.length)} more who ${tab === 'review' ? (rest.length === 1 ? 'fits' : 'fit') : 'may fit'}`}</button>}
      {removed.map((c) => <span key={c.id} className="sub">Removed {c.name}. <button type="button" className="link" disabled={busy} onClick={() => change(c.id, 'reset', `${c.name} is back.`)}>Put back</button></span>)}
    </p>
    {shares && <div className="shares">
      {shares.map((s, i) => <div key={s.doctor_id}><b>{nameOf(s.doctor_id)}</b><label><input type="number" min="0" max="100" step="any" inputMode="decimal" aria-label={`Percentage for ${nameOf(s.doctor_id)}`} value={s.pct} onChange={(e) => { const pct = e.target.value; setShares((now) => now.map((x, n) => (n === i ? { ...x, pct } : x))); }} />%</label><span className="sub">{worth(s.pct, g)}</span></div>)}
      <p>{shares.length < 2 ? <span className="short">Choose at least two doctors.</span> : <><Given shares={shares} by="pct" whole={100} /><button type="button" className="link" onClick={() => setShares(even(chosen))}>Split evenly</button><button type="button" className="link" onClick={() => setShares(fillRest(shares, 'pct', 100))}>Fill the rest</button></>}</p>
    </div>}
    <div className="then">
      <Button kind="primary" busy={busy} disabled={!ready} onClick={always}>{shares ? 'Always split like this here' : who ? `Always ${nameOf(who)} here` : 'Always this doctor here'}</Button>
      <Button busy={busy} disabled={!ready} onClick={only}>{these}</Button>
      <Button busy={busy} onClick={() => { if (shares) setShares(null); else setShares(even([...new Set([who, ...likely.map((c) => c.id)].filter(Boolean))])); }}>{shares ? 'Don’t split' : 'Split by percentage'}</Button>
      {!shares && <Button busy={busy} onClick={counter}>Counter sale</Button>}
      <button type="button" className="link" style={{ marginLeft: 'auto' }} onClick={async () => setLines(lines ? null : await loadLines())}>{lines ? 'Hide lines' : 'See the lines'}</button>
    </div>
    {lines && <ul className="plain-list" style={{ marginTop: 10 }}>{lines.map((l) => <li key={l.id}><span>Bill <Link to={`/bills/${l.bill_id}`}>{l.bill_no}</Link> · {date(l.bill_date)} · {number(l.qty)} units</span><span><Status status={l.status} /> <Button kind="small" onClick={() => setSettling(l)}>Split or choose</Button></span></li>)}</ul>}
    {settling && <Settle line={settling} onClose={() => { setSettling(null); setLines(null); }} />}
  </div>;
}
