import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { del, download, patch, post, useApi } from '../api.js';
import { address } from '../../shared/text.js';
import { Columns } from '../charts.jsx';
import { FilterBar, inPlace, useFilters } from '../filters.jsx';
import { count, date, number, paise, percent, rupees } from '../format.js';
import { Button, Empty, Field, Figures, Input, Modal, Page, Section, Status, Table, Wait, ask, toast, useAction, useApp, usePeriod } from '../ui.jsx';

/* ---------- the add / edit form, shared by all four lists ---------- */
const FORMS = {
  doctors: { one: 'doctor', fields: [['name', 'Name', { required: true, placeholder: 'Dr …' }], ['code', 'Code in billing software', { hint: 'Its prescriber code (P.CODE).' }], ['speciality', 'Speciality'], ['area', 'Area', { list: 'areas' }], ['phone', 'Phone', { type: 'tel' }], ['rep_id', 'Rep', { rep: true }], ['notes', 'Notes', { wide: true, area: true }]] },
  shops: { one: 'shop', fields: [['name', 'Shop name', { required: true }], ['code', 'Code in billing software', { hint: 'Its account number (ACNO). Used to match bills even if the name is spelled differently.' }], ['city', 'City', { list: 'cities' }], ['area', 'Area', { list: 'areas' }], ['contact', 'Contact person'], ['phone', 'Phone', { type: 'tel' }], ['gstin', 'GSTIN'], ['opening_balance', 'Opening balance', { type: 'number', step: 'any', hint: 'What the shop owed before you started using this app.' }], ['notes', 'Notes', { wide: true, area: true }]] },
  medicines: { one: 'medicine', fields: [['name', 'Medicine name', { required: true, wide: true, placeholder: 'Name, strength and pack, e.g. Novacef 200 Tab 10T' }], ['code', 'Code in billing software', { hint: 'Its item code (ITEMC).' }], ['company', 'Company'], ['category', 'Category'], ['mrp', 'MRP', { type: 'number', step: 'any', min: 0 }], ['rate', 'Your selling rate', { type: 'number', step: 'any', min: 0, hint: 'Before GST.' }], ['cost', 'Your cost', { type: 'number', step: 'any', min: 0 }], ['gst_pct', 'GST %', { type: 'number', step: 'any', min: 0, max: 100 }], ['rep_pct', 'Rep incentive %', { type: 'number', step: 'any', min: 0, max: 100, hint: 'Share of sales paid to the rep. Leave 0 if none.' }]] },
  reps: { one: 'rep', fields: [['name', 'Name', { required: true }], ['phone', 'Phone', { type: 'tel' }], ['area', 'Area'], ['notes', 'Notes', { wide: true, area: true }]] },
};
const BLANK = { medicines: { gst_pct: 5, rep_pct: 0 }, shops: { opening_balance: 0 } };

export function EditRecord({ kind, record, onClose, onSaved }) {
  const { fields, one } = FORMS[kind];
  const opts = useApi(kind === 'doctors' || kind === 'shops' ? '/options' : null);
  const [form, set] = useState(record ?? BLANK[kind] ?? {});
  const [busy, run] = useAction();
  const areas = useMemo(() => [...new Set([...(opts.data?.doctors ?? []), ...(opts.data?.shops ?? [])].map((x) => x.area).filter(Boolean))].sort(), [opts.data]);
  const cities = useMemo(() => [...new Set((opts.data?.shops ?? []).map((x) => x.city).filter(Boolean))].sort(), [opts.data]);
  const save = () => run(async () => {
    const body = Object.fromEntries(fields.map(([k]) => [k, form[k] ?? null]));
    if (record) body.active = form.active;
    const saved = record ? await patch(`/${kind}/${record.id}`, body) : await post(`/${kind}`, body);
    onSaved?.(record ? { ...record, ...body } : saved);
    onClose();
  }, record ? 'Saved.' : `Added the ${one}.`);
  return <Modal title={record ? `Edit ${record.name}` : `Add a ${one}`} onClose={onClose} onSubmit={save} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>{record ? 'Save' : 'Add'}</Button></>}>
    <div className="form">{fields.map(([key, label, o = {}]) => <Field key={key} label={label} hint={o.hint} wide={o.wide}>
      {o.rep ? <select value={form.rep_id ?? ''} onChange={(e) => set({ ...form, rep_id: e.target.value })}><option value="">No rep</option>{opts.data?.reps.filter((r) => r.active || r.id === form.rep_id).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>
        : o.area ? <textarea value={form[key] ?? ''} onChange={(e) => set({ ...form, [key]: e.target.value })} />
          : <Input form={form} set={set} name={key} type={o.type ?? 'text'} step={o.step} min={o.min} max={o.max} required={o.required} placeholder={o.placeholder} list={o.list} autoFocus={key === 'name' && !record} />}
    </Field>)}</div>
    <datalist id="cities">{cities.map((a) => <option key={a} value={a} />)}</datalist>
    <datalist id="areas">{areas.map((a) => <option key={a} value={a} />)}</datalist>
    {record && <label className="check" style={{ marginTop: 16 }}><input type="checkbox" checked={!!form.active} onChange={(e) => set({ ...form, active: e.target.checked ? 1 : 0 })} /><span>Active<small>{kind === 'doctors' ? 'Making a doctor inactive stops their medicines and shops from today. Past sales stay.' : `Inactive ${one}s are hidden from lists you pick from. Past records stay.`}</small></span></label>}
  </Modal>;
}

function useEditor(kind) {
  const [editing, setEditing] = useState(null);
  return [editing ? <EditRecord kind={kind} record={editing === 'new' ? null : editing} onClose={() => setEditing(null)} /> : null, setEditing];
}
async function remove(kind, r, after) {
  if (!(await ask({ title: `Delete ${r.name}?`, body: 'This can’t be undone. Anything with sales or payments recorded can only be marked inactive.', action: 'Delete', danger: true }))) return;
  try { await del(`/${kind}/${r.id}`); toast('Deleted.'); after?.(); } catch (e) { toast(e.message, 'bad'); }
}
const ExcelButtons = ({ kind }) => <><Button icon="download" onClick={() => download(`/excel/data/${kind}`)}>Download Excel</Button><Link className="btn" to={`/import?kind=${kind}`}>Import Excel</Link></>;
const off = (r) => (r.active ? '' : 'off');
const name = (to, extra) => (r) => <><Link to={`${to}/${r.id}`}>{r.name}</Link>{!r.active && <small>Inactive</small>}{extra?.(r) && <small>{extra(r)}</small>}</>;

/* ---------- lists ---------- */
export function Doctors() {
  const state = useApi(`/doctors${usePeriod()}`);
  const [editor, edit] = useEditor('doctors');
  const cols = [
    { key: 'name', label: 'Doctor', render: name('/doctors', (r) => r.speciality) }, { key: 'area', label: 'Area', hide: true }, { key: 'rep', label: 'Rep', hide: true },
    { key: 'medicines', label: 'Medicines', num: true, render: (r) => <Link to={`/assign/${r.id}`}>{r.medicines || 'Assign'}</Link> }, { key: 'shops', label: 'Shops', num: true, hide: true },
    { key: 'qty', label: 'Qty sold', num: true, render: (r) => number(r.qty) }, { key: 'amount', label: 'Sales', num: true, render: (r) => rupees(r.amount) }, { key: 'last', label: 'Last sale', hide: true, render: (r) => date(r.last) },
  ];
  return <Page title="Doctors" actions={<><ExcelButtons kind="doctors" /><Button kind="primary" icon="plus" onClick={() => edit('new')}>Add doctor</Button></>}>
    <Wait state={state}>{(rows) => <Table rows={rows} columns={cols} search placeholder="Find a doctor or area" sort={{ key: 'amount', desc: true }} rowClass={off}
      empty={<Empty title="No doctors yet" action={<div className="actions"><Button kind="primary" onClick={() => edit('new')}>Add a doctor</Button><Link className="btn" to="/import?kind=doctors">Import from Excel</Link></div>} />} />}</Wait>
    {editor}
  </Page>;
}
export function Shops() {
  const state = useApi(`/shops${usePeriod()}`);
  const [editor, edit] = useEditor('shops');
  const f = useFilters();
  const cols = [
    { key: 'name', label: 'Shop', render: name('/shops', (r) => r.code && `Code ${r.code}`) }, { key: 'area', label: 'Area', hide: true }, { key: 'city', label: 'City', hide: true }, { key: 'doctors', label: 'Doctors', num: true, hide: true },
    { key: 'bills', label: 'Bills', num: true, hide: true }, { key: 'amount', label: 'Billed', num: true, render: (r) => rupees(r.amount) }, { key: 'outstanding', label: 'Owes today', num: true, render: (r) => rupees(r.outstanding) }, { key: 'last', label: 'Last bill', hide: true, render: (r) => date(r.last) },
  ];
  return <Page title="Shops" actions={<><ExcelButtons kind="shops" /><Button kind="primary" icon="plus" onClick={() => edit('new')}>Add shop</Button></>}>
    <FilterBar f={f} only={['city', 'area']} />
    <Wait state={state}>{(rows) => <Table rows={rows.filter((r) => inPlace(r, f.values))} columns={cols} search placeholder="Find a shop, code or area" searchText={(r) => [r.name, r.code, r.area, r.city, r.contact, r.phone].join(' ')} sort={{ key: 'amount', desc: true }} rowClass={off} empty={f.active.length ? <Empty title="No shops there" action={<Button onClick={f.clear}>Clear the filters</Button>} /> : <Empty title="No shops yet" action={<Button kind="primary" onClick={() => edit('new')}>Add a shop</Button>} />} />}</Wait>
    {editor}
  </Page>;
}
export function Medicines() {
  const state = useApi(`/medicines${usePeriod()}`);
  const [editor, edit] = useEditor('medicines');
  const cols = [
    { key: 'name', label: 'Medicine', render: name('/medicines', (r) => r.company) }, { key: 'category', label: 'Category', hide: true }, { key: 'mrp', label: 'MRP', num: true, hide: true, render: (r) => paise(r.mrp) },
    { key: 'rate', label: 'Rate', num: true, hide: true, render: (r) => paise(r.rate) }, { key: 'margin', label: 'Your margin', num: true, hide: true, sort: (r) => margin(r), render: (r) => percent(margin(r)) },
    { key: 'doctors', label: 'Doctors', num: true }, { key: 'qty', label: 'Qty sold', num: true, render: (r) => number(r.qty) }, { key: 'amount', label: 'Sales', num: true, render: (r) => rupees(r.amount) },
  ];
  return <Page title="Medicines" actions={<><ExcelButtons kind="medicines" /><Button kind="primary" icon="plus" onClick={() => edit('new')}>Add medicine</Button></>}>
    <Wait state={state}>{(rows) => <Table rows={rows} columns={cols} search placeholder="Find a medicine or company" searchText={(r) => `${r.name} ${r.company ?? ''} ${r.category ?? ''}`} sort={{ key: 'amount', desc: true }} rowClass={off} empty={<Empty title="No medicines yet" action={<Link className="btn primary" to="/import?kind=medicines">Import your medicine list</Link>} />} />}</Wait>
    {editor}
  </Page>;
}
const margin = (m) => (m.rate && m.cost != null ? ((m.rate - m.cost) / m.rate) * 100 : null);
export function Reps() {
  const state = useApi(`/reps${usePeriod()}`);
  const [editor, edit] = useEditor('reps');
  const cols = [{ key: 'name', label: 'Rep', render: name('/reps', (r) => r.area) }, { key: 'phone', label: 'Phone', hide: true }, { key: 'doctors', label: 'Doctors', num: true }, { key: 'amount', label: 'Sales of their doctors', num: true, render: (r) => rupees(r.amount) }, { key: 'incentive', label: 'Incentive', num: true, render: (r) => rupees(r.incentive) }];
  return <Page title="Reps" sub="Each doctor can have one rep. A rep’s sales are the sales traced to their doctors." actions={<Button kind="primary" icon="plus" onClick={() => edit('new')}>Add rep</Button>}>
    <Wait state={state}>{(rows) => <Table rows={rows} columns={cols} rowClass={off} empty={<Empty title="No reps yet">Reps are optional. Add them if you want sales and incentives by rep.</Empty>} />}</Wait>
    {editor}
  </Page>;
}

/* ---------- one doctor ---------- */
export function DoctorPage() {
  const { id } = useParams();
  const state = useApi(`/doctors/${id}${usePeriod()}`);
  const [editor, edit] = useEditor('doctors');
  const go = useNavigate();
  return <Wait state={state}>{(d) => <Page title={d.doctor.name} back={['/doctors', 'Doctors']} sub={[d.doctor.speciality, d.doctor.area, d.doctor.phone, d.rep && `Rep: ${d.rep.name}`, !d.doctor.active && 'Inactive'].filter(Boolean).join(' · ')}
    actions={<><Button onClick={() => edit(d.doctor)}>Edit details</Button><Button kind="ghost" icon="trash" aria-label="Delete doctor" onClick={() => remove('doctors', d.doctor, () => go('/doctors'))} /><Link className="btn primary" to={`/assign/${id}`}>Assign medicines</Link></>}>
    <DoctorBody d={d} />
    {editor}
  </Page>}</Wait>;
}

function DoctorBody({ d }) {
  const { period } = useApp();
  const active = d.medicines.filter((m) => !m.end_date);
  const total = d.cells.reduce((t, c) => ({ qty: t.qty + c.qty, amount: t.amount + c.amount }), { qty: 0, amount: 0 });
  const medIds = [...new Set([...active.map((m) => m.medicine_id), ...d.cells.map((c) => c.medicine_id)])];
  const shopIds = [...new Set([...d.shops.filter((s) => !s.end_date).map((s) => s.shop_id), ...d.cells.map((c) => c.shop_id)])];
  const medName = (mid) => d.medicines.find((m) => m.medicine_id === mid)?.name ?? d.cells.find((c) => c.medicine_id === mid)?.medicine;
  const shopName = (sid) => d.shops.find((s) => s.shop_id === sid)?.name ?? d.cells.find((c) => c.shop_id === sid)?.shop;
  const cell = (m, s) => d.cells.find((c) => c.medicine_id === m && c.shop_id === s);
  const maxQty = Math.max(...d.cells.map((c) => c.qty), 1);
  const rowsSorted = medIds.map((m) => ({ m, qty: d.cells.filter((c) => c.medicine_id === m).reduce((t, c) => t + c.qty, 0), amount: d.cells.filter((c) => c.medicine_id === m).reduce((t, c) => t + c.amount, 0), a: active.find((x) => x.medicine_id === m) })).sort((a, b) => b.amount - a.amount);
  return <>
    <Figures items={[['Sales', rupees(total.amount), period.label], ['Quantity', number(total.qty), 'units'], ['Assigned', `${active.length} · ${d.shops.filter((s) => !s.end_date).length}`, 'medicines · shops'], d.waiting?.n ? ['Waiting for you', rupees(d.waiting.amount), <Link key="w" to="/decide">{count(d.waiting.n, 'line')} could be theirs</Link>, 'amber'] : null]} />
    <Section title="Where their medicines sell" note="Quantity traced to this doctor, for each medicine at each shop. A dot means no sale in this period.">
      {!medIds.length || !shopIds.length ? <Empty title={!active.length ? 'No medicines assigned yet' : 'No shops linked yet'} action={<Link className="btn primary" to={`/assign/${d.doctor.id}`}>Assign medicines and shops</Link>}>Sales are only traced to a doctor who has both the medicine and the shop.</Empty>
        : <div className="scroll"><table className="matrix">
          <thead><tr><th>Medicine</th>{shopIds.map((s) => <th key={s} className="num"><Link to={`/shops/${s}`}>{shopName(s)}</Link></th>)}<th className="sum">Total</th></tr></thead>
          <tbody>{rowsSorted.map(({ m, qty, amount, a }) => {
            const target = a?.target_total;
            return <tr key={m}><th scope="row"><Link to={`/medicines/${m}`}>{medName(m)}</Link>{!a && <small>No longer assigned</small>}</th>
              {shopIds.map((s) => { const c = cell(m, s); return c ? <td key={s} title={`${rupees(c.amount)} · last bill ${date(c.last)}`} style={{ background: `rgb(43 74 203 / ${0.08 + 0.32 * (c.qty / maxQty)})` }}>{number(c.qty)}</td> : <td key={s} className="none">·</td>; })}
              <td className="sum"><b>{number(qty)}</b> · {rupees(amount)}{target ? <><small>{number(qty)} of {number(target)} target</small><span className="meter" role="img" aria-label={`${percent((qty / target) * 100)} of target`}><i style={{ width: `${Math.min(100, (qty / target) * 100)}%` }} /></span></> : null}</td></tr>;
          })}</tbody>
        </table></div>}
    </Section>
    {d.months.length > 1 && <Section title="Month by month"><Columns rows={d.months} series={[{ key: 'amount', label: 'Sales', color: 'var(--blue)' }]} label="Sales traced to this doctor each month" /></Section>}
    <Section title="Bill lines traced to this doctor" note={d.lines.length === 200 ? 'The latest 200. The Reports page has all of them.' : null}>
      <Table rows={d.lines} rowKey={(r) => r.id} columns={[
        { key: 'bill_date', label: 'Date', render: (r) => date(r.bill_date) }, { key: 'shop', label: 'Shop', render: (r) => <><Link to={`/bills/${r.bill_id}`}>{r.shop}</Link><small>Bill {r.bill_no}</small></> },
        { key: 'medicine', label: 'Medicine' }, { key: 'qty', label: 'Qty', num: true, render: (r) => (r.qty === r.line_qty ? number(r.qty) : `${number(r.qty)} of ${number(r.line_qty)}`) },
        { key: 'amount', label: 'Amount', num: true, render: (r) => rupees(r.amount) }, { key: 'source', label: 'How', hide: true, render: (r) => ({ auto: 'Matched', rule: 'Your rule', bill: 'On the bill', manual: 'Chosen by you' })[r.source] },
      ]} empty={<Empty title="Nothing traced to this doctor in this period" />} />
    </Section>
  </>;
}

/* ---------- one shop, one medicine, one rep ---------- */
export function ShopPage() {
  const { id } = useParams();
  const state = useApi(`/shops/${id}${usePeriod()}`);
  const [editor, edit] = useEditor('shops');
  const go = useNavigate();
  return <Wait state={state}>{(d) => <Page title={d.shop.name} back={['/shops', 'Shops']} sub={[address(d.shop), d.shop.code && `Code ${d.shop.code}`, d.shop.contact, d.shop.phone, d.shop.gstin && `GSTIN ${d.shop.gstin}`, !d.shop.active && 'Inactive'].filter(Boolean).join(' · ')}
    actions={<><Button onClick={() => edit(d.shop)}>Edit details</Button><Button kind="ghost" icon="trash" aria-label="Delete shop" onClick={() => remove('shops', d.shop, () => go('/shops'))} /><Link className="btn" to={`/payments?shop=${id}`}>Record payment</Link><Link className="btn primary" to={`/bills/new?shop=${id}`}>New bill</Link></>}>
    <Figures items={[['Billed', rupees(d.bills.reduce((t, b) => t + b.total, 0)), count(d.bills.length, 'bill')], ['Received', rupees(d.payments.reduce((t, p) => t + (p.direction === 'in' ? p.amount : -p.amount), 0)), 'in this period'], ['Owes today', rupees(d.shop.outstanding), 'all bills less all payments', d.shop.outstanding > 0 ? 'red' : '']]} />
    <div className="two">
      <Section title="Doctors linked to this shop">{d.doctors.length ? <Table rows={d.doctors} columns={[{ key: 'name', label: 'Doctor', render: (r) => <><Link to={`/doctors/${r.id}`}>{r.name}</Link>{r.end_date && <small>Stopped {date(r.end_date)}</small>}</> }, { key: 'qty', label: 'Qty', num: true, render: (r) => number(r.qty) }, { key: 'amount', label: 'Sales', num: true, render: (r) => rupees(r.amount) }]} /> : <Empty title="No doctors linked">Link this shop to doctors on the Assign page.</Empty>}</Section>
      <Section title="Medicines bought">{<Table rows={d.medicines} columns={[{ key: 'name', label: 'Medicine', render: (r) => <Link to={`/medicines/${r.id}`}>{r.name}</Link> }, { key: 'qty', label: 'Qty', num: true, render: (r) => <>{number(r.qty)}{r.credited < r.qty && <small>{number(r.credited)} traced</small>}</> }, { key: 'amount', label: 'Amount', num: true, render: (r) => rupees(r.amount) }]} empty={<Empty title="No bills in this period" />} />}</Section>
    </div>
    <Section title="Bills"><Table rows={d.bills} columns={[{ key: 'bill_date', label: 'Date', render: (r) => date(r.bill_date) }, { key: 'bill_no', label: 'Bill', render: (r) => <Link to={`/bills/${r.id}`}>{r.bill_no}</Link> }, { key: 'lines', label: 'Lines', num: true }, { key: 'state', label: 'Doctors', nosort: true, render: (r) => (r.review ? <span className="chip warn">{r.review} to decide</span> : r.none ? <span className="chip">{r.none} without doctor</span> : <span className="chip good">All traced</span>) }, { key: 'total', label: 'Amount', num: true, render: (r) => rupees(r.total) }]} empty={<Empty title="No bills in this period" />} /></Section>
    {editor}
  </Page>}</Wait>;
}
export function MedicinePage() {
  const { id } = useParams();
  const state = useApi(`/medicines/${id}${usePeriod()}`);
  const [editor, edit] = useEditor('medicines');
  const go = useNavigate();
  return <Wait state={state}>{(d) => { const m = d.medicine; return <Page title={m.name} back={['/medicines', 'Medicines']} sub={[m.company, m.category, m.mrp != null && `MRP ${paise(m.mrp)}`, m.rate != null && `Rate ${paise(m.rate)}`, `GST ${m.gst_pct}%`, !m.active && 'Inactive'].filter(Boolean).join(' · ')}
    actions={<><Button onClick={() => edit(m)}>Edit details</Button><Button kind="ghost" icon="trash" aria-label="Delete medicine" onClick={() => remove('medicines', m, () => go('/medicines'))} /></>}>
    <Figures items={[['Billed', rupees(d.totals.amount), `${number(d.totals.qty)} units, ${number(d.totals.free)} free`], ['Traced to doctors', rupees(d.totals.credited), d.totals.amount ? `${percent((d.totals.credited / d.totals.amount) * 100)} of what was billed` : null], margin(m) != null ? ['Your margin', percent(margin(m)), 'rate less cost'] : null]} />
    <div className="two">
      <Section title="Doctors it is assigned to">{d.doctors.length ? <Table rows={d.doctors} columns={[{ key: 'name', label: 'Doctor', render: (r) => <><Link to={`/doctors/${r.id}`}>{r.name}</Link>{r.end_date && <small>Stopped {date(r.end_date)}</small>}</> }, { key: 'target_qty', label: 'Target / month', num: true, hide: true, render: (r) => number(r.target_qty) }, { key: 'qty', label: 'Qty', num: true, render: (r) => number(r.qty) }, { key: 'amount', label: 'Sales', num: true, render: (r) => rupees(r.amount) }]} /> : <Empty title="Not assigned to any doctor" action={<Link className="btn" to="/assign">Assign it</Link>} />}</Section>
      <Section title="Shops that bought it"><Table rows={d.shops} columns={[{ key: 'name', label: 'Shop', render: (r) => <><Link to={`/shops/${r.id}`}>{r.name}</Link>{address(r) && <small>{address(r)}</small>}</> }, { key: 'qty', label: 'Qty', num: true, render: (r) => <>{number(r.qty)}{r.credited < r.qty && <small>{number(r.credited)} traced</small>}</> }, { key: 'amount', label: 'Amount', num: true, render: (r) => rupees(r.amount) }]} empty={<Empty title="No bills in this period" />} /></Section>
    </div>
    {editor}
  </Page>; }}</Wait>;
}
export function RepPage() {
  const { id } = useParams();
  const state = useApi(`/reps/${id}${usePeriod()}`);
  const [editor, edit] = useEditor('reps');
  const go = useNavigate();
  return <Wait state={state}>{(d) => <Page title={d.rep.name} back={['/reps', 'Reps']} sub={[d.rep.area, d.rep.phone].filter(Boolean).join(' · ')} actions={<><Button onClick={() => edit(d.rep)}>Edit details</Button><Button kind="ghost" icon="trash" aria-label="Delete rep" onClick={() => remove('reps', d.rep, () => go('/reps'))} /></>}>
    <Figures items={[['Sales of their doctors', rupees(d.doctors.reduce((t, r) => t + r.amount, 0))], ['Incentive', rupees(d.doctors.reduce((t, r) => t + r.incentive, 0)), 'from the % set on each medicine']]} />
    <Section title="Their doctors"><Table rows={d.doctors} columns={[{ key: 'name', label: 'Doctor', render: (r) => <Link to={`/doctors/${r.id}`}>{r.name}</Link> }, { key: 'area', label: 'Area', hide: true }, { key: 'qty', label: 'Qty', num: true, render: (r) => number(r.qty) }, { key: 'amount', label: 'Sales', num: true, render: (r) => rupees(r.amount) }, { key: 'incentive', label: 'Incentive', num: true, render: (r) => rupees(r.incentive) }]} empty={<Empty title="No doctors yet">Choose this rep when you edit a doctor.</Empty>} /></Section>
    {editor}
  </Page>}</Wait>;
}
export { Status };
