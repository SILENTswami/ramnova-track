import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { del, download, post, put, useApi } from '../api.js';
import { lineAmount } from '../../shared/text.js';
import { count, date, number, paise, rupees } from '../format.js';
import { Button, Empty, Field, Figures, Icon, Input, Modal, Page, Picker, REASONS, Section, Status, Table, Wait, ask, toast, useAction, useApp, usePeriod } from '../ui.jsx';

export function Bills() {
  const period = usePeriod();
  const state = useApi(`/bills${period}`);
  const [show, setShow] = useState('all');
  const pick = { all: () => true, review: (b) => b.review > 0, none: (b) => b.none > 0 };
  const cols = [
    { key: 'bill_date', label: 'Date', render: (r) => date(r.bill_date) }, { key: 'bill_no', label: 'Bill', render: (r) => <Link to={`/bills/${r.id}`}>{r.bill_no}</Link> },
    { key: 'shop', label: 'Shop', render: (r) => <>{r.shop}{r.area && <small>{r.area}</small>}</> }, { key: 'doctors', label: 'Credited to', hide: true, render: (r) => r.doctors || '–' },
    { key: 'state', label: 'Doctors', nosort: true, render: (r) => (r.review ? <span className="chip warn">{r.review} to decide</span> : r.none ? <span className="chip">{r.none} of {r.lines} without</span> : <span className="chip good">All credited</span>) },
    { key: 'total', label: 'Amount', num: true, render: (r) => rupees(r.total) },
  ];
  return <Page title="Bills" actions={<><Button icon="download" onClick={() => download(`/excel/data/bills${period}`)}>Download Excel</Button><Link className="btn" to="/import?kind=bills">Import Excel</Link><Link className="btn primary" to="/bills/new"><Icon name="plus" size={16} />New bill</Link></>}>
    <Wait state={state}>{(rows) => <Table rows={rows.filter(pick[show])} columns={cols} search placeholder="Find a bill, shop or doctor" sort={{ key: 'bill_date', desc: true }}
      tools={<select aria-label="Show" style={{ width: 'auto' }} value={show} onChange={(e) => setShow(e.target.value)}><option value="all">All bills</option><option value="review">With lines to decide</option><option value="none">With lines without a doctor</option></select>}
      empty={<Empty title={show === 'all' ? 'No bills in this period' : 'No bills like that in this period'} action={show === 'all' && <div className="actions"><Link className="btn primary" to="/bills/new">Type in a bill</Link><Link className="btn" to="/import?kind=bills">Import from Excel</Link></div>}>Change the period at the top to see older bills.</Empty>} />}</Wait>
  </Page>;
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
  return <Wait state={state}>{(b) => <Page title={`Bill ${b.bill_no}`} back={['/bills', 'Bills']} sub={<><Link to={`/shops/${b.shop_id}`}>{b.shop}</Link>{b.area && ` · ${b.area}`} · {date(b.bill_date)}{b.filename && ` · imported from ${b.filename}`}</>}
    actions={<><Button kind="ghost" icon="trash" aria-label="Delete bill" onClick={() => remove(b)} /><Link className="btn" to={`/bills/${b.id}/edit`}>Edit bill</Link></>}>
    <Figures items={[['Amount', paise(b.total)], ['Medicines', number(b.lines.length)], ['Credited', number(b.lines.filter((l) => l.status === 'matched').length), 'lines with a doctor']]} />
    <Section title="Medicines and doctors">
      <div className="scroll"><table>
        <thead><tr><th>Medicine</th><th className="num">Qty</th><th className="num hide">Rate</th><th className="num">Amount</th><th>Doctor</th><th><span className="sr">Change</span></th></tr></thead>
        <tbody>{b.lines.map((l) => <tr key={l.id}>
          <td><Link to={`/medicines/${l.medicine_id}`}>{l.medicine}</Link><small>{[l.batch && `Batch ${l.batch}`, l.expiry && `Exp ${l.expiry}`, l.free && `${number(l.free)} free`, l.discount_pct && `${l.discount_pct}% off`, `GST ${l.gst_pct}%`].filter(Boolean).join(' · ')}</small></td>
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

/** Choose, split or clear the doctor for one bill line. */
export function Settle({ line, onClose }) {
  const opts = useApi('/options');
  const fits = line.candidates.filter((c) => c.medicine && c.shop);
  const [shares, setShares] = useState(() => (line.credits.length ? line.credits.map((c) => ({ doctor_id: c.doctor_id, qty: c.qty })) : [{ doctor_id: fits.length === 1 ? fits[0].id : '', qty: line.qty }]));
  const [always, setAlways] = useState(false);
  const [busy, run] = useAction();
  const split = shares.length > 1;
  const sum = shares.reduce((t, s) => t + Number(s.qty || 0), 0);
  const settle = (action, body = {}) => run(async () => { await post('/lines/settle', { line_ids: [line.id], action, ...body }); onClose(); }, { counter: 'Marked as a counter sale.', reset: 'Back to automatic matching.', credit: 'Saved.' }[action]);
  const credit = () => run(async () => {
    if (!split && always) await post('/review/always', { medicine_id: line.medicine_id, shop_id: line.shop_id, doctor_id: shares[0].doctor_id, since: line.bill_date });
    else await post('/lines/settle', { line_ids: [line.id], action: 'credit', shares });
    onClose();
  }, 'Saved.');
  /** Splitting starts with the doctors who fit, sharing the quantity as evenly as whole units allow. */
  const startSplit = () => {
    const ids = [...new Set([shares[0].doctor_id, ...fits.map((f) => f.id)].filter(Boolean))];
    if (ids.length < 2) return [...shares, { doctor_id: '', qty: '' }].map((s) => ({ ...s, qty: '' }));
    const each = Math.floor(line.qty / ids.length);
    return ids.map((id, i) => ({ doctor_id: id, qty: i === ids.length - 1 ? line.qty - each * (ids.length - 1) : each }));
  };
  const setShare = (i, patch) => setShares(shares.map((s, n) => (n === i ? { ...s, ...patch } : s)));
  return <Modal title={line.medicine} onClose={onClose} footer={<>
    {line.locked ? <Button onClick={() => settle('reset')} busy={busy}>Match automatically again</Button> : null}
    <Button onClick={() => settle('counter')} busy={busy}>Counter sale, no doctor</Button>
    <Button kind="primary" busy={busy} disabled={shares.some((s) => !s.doctor_id) || (split && sum !== line.qty)} onClick={credit}>Credit</Button></>}>
    <p className="sub" style={{ marginBottom: 14 }}>{number(line.qty)} units, {paise(line.amount)}. {line.status === 'review' ? 'More than one doctor has this medicine at this shop.' : REASONS[line.reason] ?? ''}</p>
    {fits.length > 1 && !split && <div className="who" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>{fits.map((c) => <button type="button" key={c.id} className="pill" aria-pressed={shares[0].doctor_id === c.id} onClick={() => setShare(0, { doctor_id: c.id })}>{c.name}</button>)}</div>}
    {opts.data && shares.map((s, i) => <div key={i} className="split-row">
      <Picker options={opts.data.doctors} value={s.doctor_id} onPick={(id) => setShare(i, { doctor_id: id })} placeholder="Choose a doctor" />
      {split ? <input type="number" aria-label="Quantity" min="0" step="any" value={s.qty} onChange={(e) => setShare(i, { qty: e.target.value === '' ? '' : Number(e.target.value) })} /> : <span className="sub">{number(line.qty)}</span>}
      {split ? <button type="button" className="ghost" aria-label="Remove" onClick={() => setShares(shares.filter((_, n) => n !== i))}><Icon name="close" /></button> : <span />}
    </div>)}
    <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginTop: 4 }}>
      <button type="button" className="link" onClick={() => setShares(split ? [{ ...shares[0], qty: line.qty }] : startSplit())}>{split ? 'Don’t split' : 'Split between doctors'}</button>
      {split && <button type="button" className="link" onClick={() => setShares([...shares, { doctor_id: '', qty: '' }])}>Add a doctor</button>}
      {split && <span className={sum === line.qty ? 'sub' : ''} style={sum !== line.qty ? { color: 'var(--red)' } : null}>{number(sum)} of {number(line.qty)} given</span>}
    </div>
    {!split && <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} /><span>Always credit this medicine at this shop to this doctor<small>Assigns the medicine and links the shop if needed, and settles earlier and future bills the same way. Lines you chose by hand stay as they are.</small></span></label>}
  </Modal>;
}

/* ---------- typing a bill in ---------- */
const blankLine = () => ({ key: Math.random(), medicine_id: '', qty: '', free: '', rate: '', discount_pct: '', gst_pct: '', mrp: '', batch: '', expiry: '', doctor_id: '' });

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
  const [more, setMore] = useState(() => !!bill?.lines.some((l) => l.batch || l.expiry));
  const [extra, setExtra] = useState({ shops: [], medicines: [] });
  const shops = useMemo(() => [...o.shops, ...extra.shops], [o.shops, extra.shops]);
  const meds = useMemo(() => [...o.medicines, ...extra.medicines], [o.medicines, extra.medicines]);
  const [busy, run] = useAction();
  const setLine = (i, patch) => setLines((all) => all.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  const chooseMedicine = (i, mid, m) => setLine(i, { medicine_id: mid, rate: m?.rate ?? '', gst_pct: m?.gst_pct ?? 5, mrp: m?.mrp ?? '' });
  const amount = (l) => lineAmount({ qty: Number(l.qty) || 0, rate: Number(l.rate) || 0, discount_pct: Number(l.discount_pct) || 0, gst_pct: Number(l.gst_pct) || 0 });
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
      <Section title="Medicines" actions={<label className="check"><input type="checkbox" checked={more} onChange={(e) => setMore(e.target.checked)} />Batch, expiry, MRP and doctor</label>}>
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
