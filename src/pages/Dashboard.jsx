import { Link } from 'react-router-dom';
import { useApi } from '../api.js';
import { BRAND } from '../brand.js';
import { Columns, Ranked, SERIES } from '../charts.jsx';
import { count, date, number, rupees, short } from '../format.js';
import { Button, Empty, Section, Wait, useApp, usePeriod } from '../ui.jsx';

export default function Dashboard() {
  const state = useApi(`/dashboard${usePeriod()}`);
  const { period } = useApp();
  return <Wait state={state}>{(d) => <Body d={d} label={period.label} />}</Wait>;
}

function Body({ d, label }) {
  const { me } = useApp();
  const s = d.status;
  const amt = (k) => s[k]?.amount ?? 0;
  const parts = [{ ...SERIES[0], value: amt('matched') }, { ...SERIES[1], value: amt('review') }, { ...SERIES[2], value: amt('none') + amt('counter') }];
  const total = parts.reduce((t, p) => t + p.value, 0);
  const share = (v) => (total ? Math.round((v / total) * 100) : 0);

  if (!d.counts.bills) return <>
    <h1>Welcome to {me.business || BRAND.name}</h1>
    <p className="sub" style={{ marginTop: 6 }}>Three steps and the trail fills itself in.</p>
    <ol className="plain-list" style={{ marginTop: 18, maxWidth: 720 }}>
      <li><span><b>1. Add your medicines, shops and doctors.</b><small>Import them from Excel, or add them one at a time.</small></span><Link to="/import">Import Excel</Link></li>
      <li><span><b>2. Assign medicines to each doctor.</b><small>Tick the medicines and the shops their patients use.</small></span><Link to="/assign">Assign</Link></li>
      <li><span><b>3. Add bills.</b><small>Import the sales sheet from your billing software, or type a bill in.</small></span><Link to="/bills/new">New bill</Link></li>
    </ol>
  </>;

  return <>
    <h1>{total ? `${short(amt('matched'))} of ${short(total)} billed is traced to a doctor` : `Nothing billed in ${label.toLowerCase()}`}</h1>
    <p className="sub" style={{ marginTop: 4 }}>{label} · {count(d.bills.n, 'bill')} to {count(d.bills.shops, 'shop')}</p>
    {total > 0 && <>
      <div className="trail" role="img" aria-label={parts.map((p) => `${p.label} ${rupees(p.value)}`).join(', ')}>
        {parts.map((p) => p.value > 0 && <i key={p.key} style={{ flex: p.value, background: p.color }}>{share(p.value) >= 8 ? `${share(p.value)}%` : ''}</i>)}
      </div>
      <ul className="trail-key">
        <li style={{ borderColor: 'var(--ink)' }}><span>Total sales</span><strong>{rupees(total)}</strong><small>{count(d.bills.n, 'bill')}, {number((s.matched?.n ?? 0) + (s.review?.n ?? 0) + (s.none?.n ?? 0) + (s.counter?.n ?? 0))} medicine lines</small></li>
        <li style={{ borderColor: parts[0].color }}><span>Traced to doctors</span><strong>{rupees(parts[0].value)}</strong><small>{share(parts[0].value)}% of sales · {number(s.matched?.n ?? 0)} lines</small></li>
        <li style={{ borderColor: parts[1].color }}><span>Needs your decision</span><strong>{rupees(parts[1].value)}</strong><small>{s.review?.n ? <Link to="/decide">{number(s.review.n)} lines where two doctors fit</Link> : 'Nothing waiting'}</small></li>
        <li style={{ borderColor: parts[2].color }}><span>No doctor yet</span><strong>{rupees(parts[2].value)}</strong><small>{s.none?.n ? <Link to="/decide?tab=none">{number(s.none.n)} lines, see why</Link> : 'Every line has a doctor'}{s.counter?.n ? ` · ${number(s.counter.n)} counter sales` : ''}</small></li>
      </ul>
    </>}
    <div className="two">
      <Section title="Month by month">{d.months.length ? <Columns rows={d.months} series={SERIES} label="Billed amount each month, by result" /> : <Empty title="No bills in this period" />}</Section>
      <Section title="Doctors with the most sales" actions={<Link to="/reports/doctors">All doctors</Link>}>{d.doctors.length ? <Ranked rows={d.doctors} to="/doctors" /> : <Empty title="No doctor has sales yet">Assign medicines and link shops, and sales show up here.</Empty>}</Section>
    </div>
    <div className="two">
      <Section title="Assigned, but no sale yet" note={d.idleCount ? `${count(d.idleCount, 'medicine')} given to doctors have no bill in this period.` : null} actions={d.idleCount > 8 && <Link to="/reports/targets">See all</Link>}>
        {d.idle.length ? <ul className="plain-list">{d.idle.map((r, i) => <li key={i}><span><Link to={`/doctors/${r.id}`}>{r.name}</Link><small>{r.medicine}</small></span>{r.target_qty ? <small>Target {number(r.target_qty)} a month</small> : null}</li>)}</ul>
          : <Empty title={d.counts.assignments ? 'Every assigned medicine is selling' : 'No medicines assigned yet'} action={!d.counts.assignments && <Link className="btn" to="/assign">Assign medicines</Link>} />}
      </Section>
      <Section title="Best-selling medicines" actions={<Link to="/reports/medicines">All medicines</Link>}>{d.medicines.length ? <Ranked rows={d.medicines} to="/medicines" /> : <Empty title="No sales traced to doctors yet" />}</Section>
    </div>
    <Section title="Latest bills" actions={<div className="actions"><Link className="btn" to="/import">Import Excel</Link><Link className="btn primary" to="/bills/new">New bill</Link></div>}>
      <ul className="plain-list">{d.recent.map((b) => <li key={b.id}><span><Link to={`/bills/${b.id}`}>{b.shop}</Link><small>Bill {b.bill_no} · {date(b.bill_date)}{b.review ? ` · ${b.review} to decide` : ''}</small></span><span>{rupees(b.total)}</span></li>)}</ul>
    </Section>
    <p className="sub" style={{ marginTop: 28 }}>Shops owe you {rupees(d.owed)} in all, as of today. <Link to="/reports/shops">See who owes what</Link></p>
  </>;
}
