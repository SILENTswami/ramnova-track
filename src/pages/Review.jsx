import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { address } from '../../shared/text.js';
import { get, post, useApi } from '../api.js';
import { count, date, number, rupees } from '../format.js';
import { Button, Empty, Page, Picker, REASONS, Status, Wait, ask, useAction, usePeriod } from '../ui.jsx';
import { Settle } from './Bills.jsx';

export default function Review() {
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'none' ? 'none' : 'review';
  const q = usePeriod(`&status=${tab}`);
  const state = useApi(`/review${q}`);
  const other = useApi(`/review${usePeriod(`&status=${tab === 'none' ? 'review' : 'none'}`)}`);
  const opts = useApi('/options');
  const counts = { [tab]: state.data?.total, [tab === 'none' ? 'review' : 'none']: other.data?.total };
  return <Page title="Needs decision" sub="Bill lines that couldn’t be traced to exactly one doctor. Lines with the same medicine at the same shop are grouped, so one answer settles them all.">
    <div className="tabs" role="tablist">
      {[['review', 'Two or more doctors fit'], ['none', 'No doctor found']].map(([k, label]) => <button key={k} role="tab" type="button" aria-selected={tab === k} onClick={() => setParams(k === 'none' ? { tab: 'none' } : {})}>{label}{counts[k] ? ` · ${number(counts[k].lines)}` : ''}</button>)}
    </div>
    <Wait state={state}>{(d) => (!d.groups.length
      ? <Empty title={tab === 'review' ? 'Nothing to decide' : 'Every line has a doctor'}>{tab === 'review' ? 'When two doctors have the same medicine at the same shop, their bill lines wait here.' : 'Lines show up here when nobody has been assigned that medicine at that shop.'}</Empty>
      : <>
        <p className="sub" style={{ marginBottom: 14 }}>{count(d.total.lines, 'line')} worth {rupees(d.total.amount)}, in {count(d.total.groups, 'group')}{d.groups.length < d.total.groups ? `. Showing the largest ${d.groups.length}.` : '.'}</p>
        {d.groups.map((g) => <Group key={`${g.medicine_id}${g.shop_id}${g.reason}`} g={g} tab={tab} doctors={opts.data?.doctors ?? []} q={q} />)}
      </>)}</Wait>
  </Page>;
}

function Group({ g, tab, doctors, q }) {
  const fits = g.candidates.filter((c) => c.medicine && c.shop);
  const near = tab === 'review' ? fits : g.candidates;
  const [who, setWho] = useState('');
  const [lines, setLines] = useState(null);
  const [settling, setSettling] = useState(null);
  const [busy, run] = useAction();
  const chosen = doctors.find((d) => d.id === who) ?? near.find((d) => d.id === who);
  const loadLines = async () => (await get(`/review/lines${q}&medicine=${g.medicine_id}&shop=${g.shop_id}`)).filter((l) => l.status === tab && l.reason === g.reason);
  const always = () => run(() => post('/review/always', { medicine_id: g.medicine_id, shop_id: g.shop_id, doctor_id: who, since: g.first_date }), (r) => `Done. ${chosen.name} now gets ${g.medicine} at ${g.shop}. ${count(r.changed, 'line')} updated.`);
  const only = () => run(async () => { const ids = (await loadLines()).map((l) => l.id); await post('/lines/settle', { line_ids: ids, action: 'credit', shares: [{ doctor_id: who }] }); }, `Saved: ${chosen?.name} prescribed these.`);
  const counter = async () => {
    if (!(await ask({ title: 'Mark as counter sales?', body: `${count(g.lines, 'line')} of ${g.medicine} at ${g.shop} will be kept out of every doctor’s sales. You can change any of them later from its bill.`, action: 'Mark as counter sales' }))) return;
    run(async () => { const ids = (await loadLines()).map((l) => l.id); await post('/lines/settle', { line_ids: ids, action: 'counter' }); }, 'Marked as counter sales.');
  };
  const why = tab === 'review' ? `${fits.map((c) => c.name).join(' and ')} both have it at this shop.` : REASONS[g.reason];
  return <div className="decide">
    <div className="head">
      <div><h3><Link to={`/medicines/${g.medicine_id}`}>{g.medicine}</Link> at <Link to={`/shops/${g.shop_id}`}>{g.shop}</Link></h3>{address(g) && <small>{address(g)}</small>}<small>{why}</small></div>
      <div><b>{rupees(g.amount)}</b><small>{count(g.lines, 'line')} · {number(g.qty)} units · {g.first_date === g.bill_date ? date(g.bill_date) : `${date(g.first_date)} to ${date(g.bill_date)}`}</small></div>
    </div>
    <div className="who">
      <span className="sub">Who prescribed it?</span>
      {near.slice(0, 6).map((c) => <button type="button" key={c.id} className="pill" aria-pressed={who === c.id} onClick={() => setWho(c.id)} title={tab === 'none' ? (c.medicine ? 'Has this medicine' : 'Linked to this shop') : undefined}>{c.name}</button>)}
      <Picker options={doctors} value={near.some((c) => c.id === who) ? '' : who} onPick={setWho} placeholder={near.length ? 'Someone else' : 'Choose a doctor'} />
    </div>
    <div className="then">
      <Button kind="primary" busy={busy} disabled={!who} onClick={always}>{chosen ? `Always ${chosen.name} here` : 'Always this doctor here'}</Button>
      <Button busy={busy} disabled={!who} onClick={only}>{g.lines === 1 ? 'Only this line' : `Only these ${count(g.lines, 'line')}`}</Button>
      <Button busy={busy} onClick={counter}>Counter sale</Button>
      <button type="button" className="link" style={{ marginLeft: 'auto' }} onClick={async () => setLines(lines ? null : await loadLines())}>{lines ? 'Hide lines' : 'See the lines'}</button>
    </div>
    {lines && <ul className="plain-list" style={{ marginTop: 10 }}>{lines.map((l) => <li key={l.id}><span>Bill <Link to={`/bills/${l.bill_id}`}>{l.bill_no}</Link> · {date(l.bill_date)} · {number(l.qty)} units</span><span><Status status={l.status} /> <Button kind="small" onClick={() => setSettling(l)}>Split or choose</Button></span></li>)}</ul>}
    {settling && <Settle line={settling} onClose={() => { setSettling(null); setLines(null); }} />}
  </div>;
}
