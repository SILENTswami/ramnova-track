import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, download, post, put, useApi } from '../api.js';
import { address, editedAmount, round2 } from '../../shared/text.js';
import { FilterBar, useFilters } from '../filters.jsx';
import { count, date, number, paise, rupees } from '../format.js';
import { Given, Suggestions, evenPercents, fillRest, given, suggest, worth } from '../suggest.jsx';
import { Button, Empty, Field, Figures, Icon, Input, Modal, Page, Picker, REASONS, Section, Status, Table, Wait, ask, toast, useAction, useApp } from '../ui.jsx';

export function Bills() {
  const f = useFilters();
  const state = useApi(`/bills${f.query}`);
  const [show, setShow] = useState('all');
  const pick = { all: () => true, review: (b) => b.review > 0, none: (b) => b.none > 0 };
  const cols = [
    { key: 'bill_date', label: 'Date', render: (r) => date(r.bill_date) }, { key: 'bill_no', label: 'Bill', render: (r) => <Link to={`/bills/${r.id}`}>{r.bill_no}</Link> },
    { key: 'shop', label: 'Shop', render: (r) => <>{r.shop}{address(r) && <small>{address(r)}</small>}</> }, { key: 'doctors', label: 'Prescribed by', hide: true, render: (r) => r.doctors || '–' },
    { key: 'state', label: 'Doctors', nosort: true, render: (r) => (r.review ? <span className="chip warn">{r.review} to decide</span> : r.none ? <span className="chip">{r.none} of {r.lines} without</span> : <span className="chip good">All traced</span>) },
    { key: 'total', label: 'Amount', num: true, render: (r) => <>{rupees(r.total)}{r.total < 0 && <small>Return</small>}</> },
  ];
  return <Page title="Bills" actions={<><Button icon="download" onClick={() => download(`/excel/data/bills${f.query}`)}>Download Excel</Button><Link className="btn" to="/import?kind=bills">Import Excel</Link><Link className="btn primary" to="/bills/new"><Icon name="plus" size={16} />New bill</Link></>}>
    <FilterBar f={f} />
    <Wait state={state}>{(all) => { const rows = all.filter(pick[show]); return <><Tally rows={rows} /><Table rows={rows} columns={cols} search placeholder="Find a bill, shop, area or doctor" searchText={(r) => [r.bill_no, date(r.bill_date), r.shop, r.code, r.area, r.city, r.doctors].join(' ')} sort={{ key: 'bill_date', desc: true }}
      tools={<select aria-label="Show" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All bills</option><option value="review">With lines to decide</option><option value="none">With lines without a doctor</option></select>}
      empty={<Empty title={show === 'all' && !f.active.length ? 'No bills in this period' : 'No bills like that in this period'} action={f.active.length ? <Button onClick={f.clear}>Clear the filters</Button> : show === 'all' && <div className="actions"><Link className="btn primary" to="/bills/new">Type in a bill</Link><Link className="btn" to="/import?kind=bills">Import from Excel</Link></div>}>Change the period at the top to see older bills.</Empty>} /></>; }}</Wait>
  </Page>;
}

/** What the bills on show add up to. */
function Tally({ rows }) {
  if (!rows.length) return null;
  const sum = (list) => list.reduce((t, r) => t + r.total, 0);
  const returns = rows.filter((r) => r.total < 0);
  return <p className="tally"><b>{rupees(sum(rows))}</b> in {count(rows.length, 'bill')} to {count(new Set(rows.map((r) => r.shop_id)).size, 'shop')}{returns.length > 0 && returns.length < rows.length && <span className="sub">, after {rupees(-sum(returns))} of returns</span>}</p>;
}

export function BillPage() {
  const { id } = useParams();
  const state = useApi(`/bills/${id}`);
  const go = useNavigate();
  const [settling, setSettling] = useState(null);
  const remove = async (b) => {
    if (!(await ask({ title: `Delete bill ${b.bill_no}?`, body: 'The bill and its doctor credits are removed. This can’t be undone.', action: 'Delete bill', danger: true }))) return;
    try { await del(`/bills/${b.id}`); toast('Bill deleted.'); go('/bills'); } catch (e) { toast(e.message, 'bad'); }
  };
  return <Wait state={state}>{(b) => <Page title={`Bill ${b.bill_no}`} back={['/bills', 'Bills']} sub={<><Link to={`/shops/${b.shop_id}`}>{b.shop}</Link>{[address(b), b.shop_code && `Code ${b.shop_code}`].filter(Boolean).map((x) => ` · ${x}`)} · {date(b.bill_date)}{b.filename && ` · imported from ${b.filename}`}</>}
    actions={<><Button kind="ghost" icon="trash" aria-label="Delete bill" onClick={() => remove(b)} /><Link className="btn" to={`/bills/${b.id}/edit`}>Edit bill</Link></>}>
    <Figures items={[['Amount', paise(b.total)], ['Medicines', number(b.lines.length)], ['Traced', number(b.lines.filter((l) => l.status === 'matched').length), 'lines with a doctor']]} />
    <Section title="Medicines and doctors">
      <div className="scroll"><table>
        <thead><tr><th>Medicine</th><th className="num">Qty</th><th className="num hide">Rate</th><th className="num">Amount</th><th>Prescribed by</th><th><span className="sr">Change</span></th></tr></thead>
        <tbody>{b.lines.map((l) => <tr key={l.id}>
          <td><Link to={`/medicines/${l.medicine_id}`}>{l.medicine}</Link><small>{[l.batch && `Batch ${l.batch}`, l.expiry && `Exp ${l.expiry}`, l.free && `${number(l.free)} free`, l.scheme && `Scheme ${l.scheme}`, l.discount_pct && `${l.discount_pct}% off`, l.net_rate && `Net rate ${paise(l.net_rate)}`, l.gst_pct ? `GST ${l.gst_pct}%` : null, l.mrp && `MRP ${paise(l.mrp)}`].filter(Boolean).join(' · ')}</small></td>
          <td className="num">{number(l.qty)}</td><td className="num hide">{paise(l.rate)}</td><td className="num">{paise(l.amount)}</td>
          <td>{l.credits.length ? l.credits.map((c) => <div key={c.doctor_id}><Link to={`/doctors/${c.doctor_id}`}>{c.name}</Link>{c.qty !== l.qty && ` · ${number(c.qty)}`}</div>) : <Status status={l.status} />}
            <small>{l.status === 'matched' ? { auto: 'Matched by the assignments', rule: 'By your rule for this shop', bill: 'Written on the bill', manual: 'Chosen by you' }[l.credits[0]?.source] : l.status === 'counter' ? 'No doctor gets this line' : REASONS[l.reason]}</small></td>
          <td className="num"><Button kind="small" onClick={() => setSettling(l)}>{l.status === 'matched' || l.status === 'counter' ? 'Change' : 'Choose'}</Button></td>
        </tr>)}</tbody>
      </table></div>
    </Section>
    {b.notes && <Section title="Notes"><p>{b.notes}</p></Section>}
    {settling && <Settle line={settling} onClose={() => setSettling(null)} />}
  </Page>}</Wait>;
}

/** What each doctor has, as percentages that make exactly 100. */
const inPercent = (credits, qty) => {
  const list = credits.map((c) => c.pct ?? round2((c.qty * 100) / qty));
  return list.map((p, i) => (i === list.length - 1 ? round2(100 - list.slice(0, -1).reduce((t, x) => t + x, 0)) : p));
};

/**
 * Choose, split or clear the doctor for one bill line. A split can be written as percentages or as units.
 * With `line.ids` it settles several lines that share one answer, by percentage only. `line.ratio` opens it to change a split's percentages,
 * and `line.always` says the answer came from an "always" rule, so changing the rule is ticked to begin with.
 */
export function Settle({ line, onClose }) {
  const opts = useApi('/options');
  const { fits, likely, removed } = suggest(line.candidates);
  const [shares, setShares] = useState(() => (line.credits.length ? line.credits.map((c, i) => ({ doctor_id: c.doctor_id, qty: c.qty, pct: inPercent(line.credits, line.qty)[i] })) : [{ doctor_id: fits.length === 1 ? fits[0].id : '', qty: line.qty, pct: 100 }]));
  const [by, setBy] = useState(line.credits.length > 1 && !line.ids ? 'qty' : 'pct');
  const [always, setAlways] = useState(Boolean(line.always));
  const ids = line.ids ?? [line.id];
  const [busy, run] = useAction();
  const split = shares.length > 1;
  const whole = by === 'pct' ? 100 : line.qty;
  const settle = (action, body = {}) => run(async () => { await post('/lines/settle', { line_ids: ids, action, ...body }); onClose(); }, { counter: 'Marked as a counter sale.', reset: 'Back to automatic matching.', credit: 'Saved.' }[action]);
  const credit = () => run(async () => {
    const pair = { medicine_id: line.medicine_id, shop_id: line.shop_id, since: line.bill_date };
    const parts = shares.map((s) => (by === 'pct' ? { doctor_id: s.doctor_id, pct: Number(s.pct) } : { doctor_id: s.doctor_id, qty: Number(s.qty) }));
    if (always && (!split || by === 'pct')) await post('/review/always', { ...pair, ...(split ? { shares: parts } : { doctor_id: shares[0].doctor_id }) });
    // A line settled by hand earlier keeps its doctor through "always", so settle it as well.
    if (!always || line.locked || (split && by !== 'pct')) await post('/lines/settle', { line_ids: ids, action: 'credit', shares: parts });
    onClose();
  }, 'Saved.');
  /** Splitting starts with the likely doctors, sharing evenly. */
  const startSplit = () => {
    const who = [...new Set([shares[0].doctor_id, ...likely.map((f) => f.id)].filter(Boolean))];
    while (who.length < 2) who.push('');
    const p = evenPercents(who.length);
    setBy('pct');
    return who.map((doctor_id, i) => ({ doctor_id, pct: p[i], qty: '' }));
  };
  const setShare = (i, patch) => setShares(shares.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  const switchTo = (to) => { setBy(to); setShares(shares.map((s) => (to === 'qty' ? { ...s, qty: s.pct ? round2((line.qty * s.pct) / 100) : '' } : { ...s, pct: s.qty ? round2((s.qty * 100) / line.qty) : '' }))); };
  const putBack = (c) => run(async () => { await post('/review/suggestion', { medicine_id: line.medicine_id, shop_id: line.shop_id, doctor_id: c.id, action: 'reset' }); onClose(); }, `${c.name} is back among the suggestions.`);
  return <Modal title={line.ratio ? `Change ratio: ${line.medicine}` : line.medicine} onClose={onClose} footer={<>
    {line.locked ? <Button onClick={() => settle('reset')} busy={busy}>Match automatically again</Button> : null}
    <Button onClick={() => settle('counter')} busy={busy}>Counter sale, no doctor</Button>
    <Button kind="primary" busy={busy} disabled={shares.some((s) => !s.doctor_id || (split && !Number(s[by]))) || (split && given(shares, by) !== round2(whole))} onClick={credit}>Save</Button></>}>
    <p className="sub" style={{ marginBottom: 14 }}>{line.shop && `At ${line.shop}. `}{number(line.qty)} units, {paise(line.amount)}{ids.length > 1 && `, on ${count(ids.length, 'bill line')}`}. {line.status === 'review' ? 'More than one doctor has this medicine at this shop.' : REASONS[line.reason] ?? ''}</p>
    {fits.length > 1 && !split && <div className="who"><Suggestions list={fits} chosen={[shares[0].doctor_id]} onPick={(id) => setShare(0, { doctor_id: id })} /></div>}
    {split && !line.ids && <div className="by" role="radiogroup" aria-label="Split by">{[['pct', 'By percentage'], ['qty', 'By units']].map(([k, label]) => <button key={k} type="button" role="radio" className="pill" aria-checked={by === k} aria-pressed={by === k} onClick={() => by !== k && switchTo(k)}>{label}</button>)}</div>}
    {opts.data && shares.map((s, i) => <div key={i} className="split-row">
      <Picker options={opts.data.doctors} value={s.doctor_id} onPick={(id) => setShare(i, { doctor_id: id })} placeholder="Choose a doctor" />
      {split ? <input type="number" aria-label={by === 'pct' ? 'Percentage' : 'Units'} step="any" inputMode="decimal" value={s[by]} onChange={(e) => setShare(i, { [by]: e.target.value })} /> : <span className="sub">{number(line.qty)}</span>}
      {split ? <button type="button" className="ghost" aria-label="Take this doctor out" onClick={() => setShares(shares.length === 2 ? [{ ...shares[1 - i], qty: line.qty, pct: 100 }] : shares.filter((_, n) => n !== i))}><Icon name="close" /></button> : <span />}
      {split && by === 'pct' && <small className="sub">{worth(s.pct, line)}</small>}
    </div>)}
    <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
      <button type="button" className="link" onClick={() => setShares(split ? [{ ...shares[0], qty: line.qty, pct: 100 }] : startSplit())}>{split ? 'Don’t split' : 'Split between doctors'}</button>
      {split && <button type="button" className="link" onClick={() => setShares([...shares, { doctor_id: '', qty: '', pct: '' }])}>Add a doctor</button>}
      {split && <button type="button" className="link" onClick={() => setShares(fillRest(shares, by, whole))}>Fill the rest</button>}
      {split && <Given shares={shares} by={by} whole={whole} />}
    </div>
    {(!split || by === 'pct') && <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /><span>{split ? 'Always split this medicine at this shop like this' : 'Always this doctor for this medicine at this shop'}<small>Assigns the medicine and links the shop if needed, and settles earlier and future bills the same way. Other lines you chose by hand stay as they are.</small></span></label>}
    {removed.length > 0 && <p className="more-names" style={{ marginTop: 14 }}>{removed.map((c) => <span key={c.id} className="sub">You removed {c.name} here. <button type="button" className="link" disabled={busy} onClick={() => putBack(c)}>Put back</button></span>)}</p>}
  </Modal>;
}

/* ---------- typing a bill in ---------- */
const blankLine = () => ({ key: Math.random(), medicine_id: '', qty: '', free: '', rate: '', discount_pct: '', gst_pct: '', mrp: '', batch: '', expiry: '', scheme: '', doctor_id: '' });

export function BillForm() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const existing = useApi(id ? `/bills/${id}` : null);
  const opts = useApi('/options');
  if (id && !existing.data) return <Wait state={existing}>{() => null}</Wait>;
  return <Wait state={opts}>{(o) => <Form key={id ?? 'new'} bill={id ? existing.data : null} o={o} shop={params.get('shop')} />}</Wait>;
}

function Form({ bill, o, shop }) {
  const { me } = useApp();
  const go = useNavigate();
  const [form, set] = useState(() => (bill ? { bill_no: bill.bill_no, bill_date: bill.bill_date, shop_id: bill.shop_id, notes: bill.notes ?? '' } : { bill_no: '', bill_date: me.today, shop_id: shop ?? '', notes: '' }));
  const [lines, setLines] = useState(() => (bill ? bill.lines.map((l) => ({ ...l, key: l.id, doctor_id: '' })) : [blankLine()]));
  const [more, setMore] = useState(() => !!bill?.lines.some((l) => l.batch || l.expiry || l.scheme));
  const saved = useMemo(() => new Map((bill?.lines ?? []).map((l) => [l.id, l])), [bill]);
  const [extra, setExtra] = useState({ shops: [], medicines: [] });
  const shops = useMemo(() => [...o.shops, ...extra.shops], [o.shops, extra.shops]);
  const meds = useMemo(() => [...o.medicines, ...extra.medicines], [o.medicines, extra.medicines]);
  const [busy, run] = useAction();
  const setLine = (i, patch) => setLines((all) => all.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const chooseMedicine = (i, mid, m) => setLine(i, { medicine_id: mid, rate: m?.rate ?? '', gst_pct: m?.gst_pct ?? 5, mrp: m?.mrp ?? '' });
  const amount = (l) => editedAmount({ ...l, qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, discount_pct: Number(l.discount_pct) || 0, gst_pct: Number(l.gst_pct) || 0 }, saved.get(l.id));
  const total = lines.reduce((t, l) => t + amount(l), 0);
  const addMedicine = async (name) => { const m = await post('/medicines', { name, gst_pct: 5 }, { quiet: true }); setExtra((x) => ({ ...x, medicines: [...x.medicines, m] })); toast(`Added ${name} to your medicines. Fill in its rate below.`); return m; };
  const addShop = async (name) => { const s = await post('/shops', { name }, { quiet: true }); setExtra((x) => ({ ...x, shops: [...x.shops, s] })); return s; };
  useEffect(() => { const last = lines.at(-1); if (last.medicine_id && last.qty) setLines((all) => [...all, blankLine()]); }, [lines]);

  const save = () => run(async () => {
    const body = { ...form, lines: lines.filter((l) => l.medicine_id || l.qty).map(({ key, ...l }) => l) };
    const r = bill ? await put(`/bills/${bill.id}`, body) : await post('/bills', body);
    go(`/bills/${r.id}`, { replace: !!bill });
  }, bill ? 'Bill saved.' : 'Bill added.');

  return <Page title={bill ? `Edit bill ${bill.bill_no}` : 'New bill'} back={bill ? [`/bills/${bill.id}`, `Bill ${bill.bill_no}`] : ['/bills', 'Bills']}>
    <form onSubmit={(e) => { e.preventDefault(); save(); }} onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT' && e.target.role !== 'combobox') e.preventDefault(); }}>
      <div className="form">
        <Field label="Shop"><Picker options={shops} value={form.shop_id} onPick={(sid) => set({ ...form, shop_id: sid })} onCreate={addShop} placeholder="Type the shop’s name" /></Field>
        <Field label="Bill number"><Input form={form} set={set} name="bill_no" required /></Field>
        <Field label="Bill date"><Input form={form} set={set} name="bill_date" type="date" required /></Field>
      </div>
      <Section title="Medicines" actions={<label className="check"><input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} />Scheme, batch, expiry, MRP and doctor</label>}>
        <div className="lines">{lines.map((l, i) => <div key={l.key} className="billline">
          <Field label={`Medicine ${i + 1}`}><Picker options={meds} value={l.medicine_id} onPick={(mid, m) => chooseMedicine(i, mid, m)} onCreate={addMedicine} placeholder="Type to find" /></Field>
          <Field label="Qty"><input type="number" step="any" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} /></Field>
          <Field label="Free"><input type="number" min="0" step="any" inputMode="decimal" value={l.free} onChange={(e) => setLine(i, { free: e.target.value })} /></Field>
          <Field label="Rate"><input type="number" min="0" step="any" inputMode="decimal" value={l.rate} onChange={(e) => setLine(i, { rate: e.target.value })} /></Field>
          <Field label="Disc %"><input type="number" min="0" max="100" step="any" inputMode="decimal" value={l.discount_pct} onChange={(e) => setLine(i, { discount_pct: e.target.value })} /></Field>
          <Field label="GST %"><input type="number" min="0" max="100" step="any" inputMode="decimal" value={l.gst_pct} onChange={(e) => setLine(i, { gst_pct: e.target.value })} /></Field>
          <div className="amt" aria-live="polite">{paise(amount(l))}</div>
          <button type="button" className="ghost" aria-label={`Remove medicine ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, n) => n !== i))} style={{ marginBottom: 4 }}><Icon name="trash" /></button>
          {more && <div className="extra">
            <Field label="Scheme"><input value={l.scheme ?? ''} placeholder="9+1" onChange={(e) => setLine(i, { scheme: e.target.value })} /></Field>
            <Field label="Batch"><input value={l.batch ?? ''} onChange={(e) => setLine(i, { batch: e.target.value })} /></Field>
            <Field label="Expiry"><input value={l.expiry ?? ''} placeholder="MM/YY" onChange={(e) => setLine(i, { expiry: e.target.value })} /></Field>
            <Field label="MRP"><input type="number" min="0" step="any" value={l.mrp ?? ''} onChange={(e) => setLine(i, { mrp: e.target.value })} /></Field>
            <Field label="Doctor, if on the bill"><Picker options={o.doctors} value={l.doctor_id} onPick={(did) => setLine(i, { doctor_id: did })} placeholder={bill ? 'Keep as it is' : 'Leave blank to match'} /></Field>
          </div>}
        </div>)}</div>
      </Section>
      <div className="form" style={{ marginTop: 18 }}><Field label="Notes" wide><textarea value={form.notes} onChange={(e) => set({ ...form, notes: e.target.value })} /></Field></div>
      <div className="savebar"><span><b>{paise(total)}</b> <span className="sub">for {count(lines.filter((l) => l.medicine_id).length, 'medicine')}</span></span><div className="actions"><Link className="btn" to={bill ? `/bills/${bill.id}` : '/bills'}>Cancel</Link><Button kind="primary" type="submit" busy={busy}>{bill ? 'Save bill' : 'Add bill'}</Button></div></div>
    </form>
  </Page>;
}
