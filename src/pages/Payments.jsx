import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, post, put, useApi } from '../api.js';
import { date, rupees } from '../format.js';
import { Button, Empty, Field, Figures, Input, Modal, Page, Picker, Table, Wait, ask, toast, useAction, useApp, usePeriod } from '../ui.jsx';

const MODES = ['Cash', 'UPI', 'Bank', 'Cheque', 'Other'];

export default function Payments() {
  const [params, setParams] = useSearchParams();
  const state = useApi(`/payments${usePeriod()}`);
  const [editing, setEditing] = useState(() => (params.get('shop') ? { direction: 'in', shop_id: params.get('shop') } : null));
  const close = () => { setEditing(null); if (params.get('shop')) setParams({}); };
  const remove = async (p) => {
    if (!(await ask({ title: 'Delete this payment?', body: `${rupees(p.amount)} on ${date(p.pay_date)}. This can’t be undone.`, action: 'Delete', danger: true }))) return;
    try { await del(`/payments/${p.id}`); toast('Deleted.'); } catch (e) { toast(e.message, 'bad'); }
  };
  const cols = [
    { key: 'pay_date', label: 'Date', render: (r) => date(r.pay_date) },
    { key: 'party', label: 'From or to', sort: (r) => r.shop ?? r.rep ?? '', render: (r) => <>{r.shop ? <Link to={`/shops/${r.shop_id}`}>{r.shop}</Link> : r.rep ? <Link to={`/reps/${r.rep_id}`}>{r.rep}</Link> : r.category ?? '–'}{r.note && <small>{r.note}</small>}</> },
    { key: 'mode', label: 'Mode', hide: true }, { key: 'ref', label: 'Reference', hide: true },
    { key: 'amount', label: 'Amount', num: true, sort: (r) => (r.direction === 'in' ? r.amount : -r.amount), render: (r) => <span style={{ color: r.direction === 'in' ? 'var(--green)' : 'var(--red)' }}>{r.direction === 'in' ? '+' : '−'}{rupees(r.amount)}</span> },
    { key: 'edit', label: '', nosort: true, render: (r) => <span style={{ display: 'flex', gap: 4, justifyContent: 'flex-end' }}><Button kind="small" onClick={() => setEditing(r)}>Edit</Button><Button kind="small" onClick={() => remove(r)}>Delete</Button></span> },
  ];
  return <Page title="Payments" sub="Money received from shops and money paid out. A shop’s balance is its bills less what it has paid." actions={<><Button onClick={() => setEditing({ direction: 'out' })}>Money paid out</Button><Button kind="primary" onClick={() => setEditing({ direction: 'in' })}>Money received</Button></>}>
    <Wait state={state}>{(rows) => { const sum = (d) => rows.filter((r) => r.direction === d).reduce((t, r) => t + r.amount, 0); return <>
      <Figures items={[['Received', rupees(sum('in')), null, ''], ['Paid out', rupees(sum('out'))], ['Net', rupees(sum('in') - sum('out'))]]} />
      <div style={{ marginTop: 24 }}><Table rows={rows} columns={cols} search placeholder="Find a shop, rep or note" searchText={(r) => `${r.shop ?? ''} ${r.rep ?? ''} ${r.category ?? ''} ${r.note ?? ''} ${r.ref ?? ''}`} sort={{ key: 'pay_date', desc: true }} empty={<Empty title="No payments in this period">Record money as it comes in, and each shop shows what it still owes.</Empty>} /></div>
    </>; }}</Wait>
    {editing && <PaymentForm payment={editing} onClose={close} />}
  </Page>;
}

function PaymentForm({ payment, onClose }) {
  const { me } = useApp();
  const opts = useApi('/options');
  const [form, set] = useState({ pay_date: me.today, mode: 'Cash', category: payment.direction === 'in' ? 'Bill payment' : '', ...payment });
  const [party, setParty] = useState(payment.rep_id ? 'rep' : payment.shop_id || payment.direction === 'in' ? 'shop' : 'other');
  const [busy, run] = useAction();
  const save = () => run(async () => {
    const body = { ...form, shop_id: party === 'shop' ? form.shop_id : null, rep_id: party === 'rep' ? form.rep_id : null };
    if (payment.id) await put(`/payments/${payment.id}`, body); else await post('/payments', body);
    onClose();
  }, 'Saved.');
  return <Modal title={form.direction === 'in' ? 'Money received' : 'Money paid out'} onClose={onClose} onSubmit={save} footer={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" type="submit" busy={busy}>Save</Button></>}>
    <div className="form">
      <Field label="In or out"><select value={form.direction} onChange={(e) => set({ ...form, direction: e.target.value })}><option value="in">Money received</option><option value="out">Money paid out</option></select></Field>
      <Field label="Date"><Input form={form} set={set} name="pay_date" type="date" required /></Field>
      <Field label="Amount"><Input form={form} set={set} name="amount" type="number" min="0" step="any" inputMode="decimal" required autoFocus /></Field>
      <Field label="Who"><select value={party} onChange={(e) => setParty(e.target.value)}><option value="shop">A shop</option><option value="rep">A rep</option><option value="other">Someone else</option></select></Field>
      {party === 'shop' && <Field label="Shop">{opts.data ? <Picker options={opts.data.shops} value={form.shop_id} onPick={(id) => set({ ...form, shop_id: id })} /> : <input disabled />}</Field>}
      {party === 'rep' && <Field label="Rep"><select value={form.rep_id ?? ''} onChange={(e) => set({ ...form, rep_id: e.target.value })}><option value="">Choose</option>{opts.data?.reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>}
      <Field label="Mode"><select value={form.mode ?? ''} onChange={(e) => set({ ...form, mode: e.target.value })}>{MODES.map((m) => <option key={m}>{m}</option>)}</select></Field>
      <Field label="Category"><Input form={form} set={set} name="category" list="pay-cats" placeholder="Bill payment, Salary, Rent…" /></Field>
      <Field label="Reference"><Input form={form} set={set} name="ref" placeholder="Cheque or UPI number" /></Field>
      <Field label="Note" wide><Input form={form} set={set} name="note" /></Field>
    </div>
    <datalist id="pay-cats">{['Bill payment', 'Advance', 'Salary', 'Rent', 'Travel', 'Samples', 'Other'].map((c) => <option key={c} value={c} />)}</datalist>
  </Modal>;
}
