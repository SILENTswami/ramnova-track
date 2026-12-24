import { useState } from 'react';
import { Link } from 'react-router-dom';
import { month, rupees, short } from './format.js';

export const SERIES = [{ key: 'matched', label: 'Traced to doctors', color: 'var(--blue)' }, { key: 'review', label: 'Needs your decision', color: 'var(--amber)' }, { key: 'other', label: 'No doctor', color: 'var(--gray)' }];

function niceMax(v) {
  if (v <= 0) return 100;
  const p = 10 ** Math.floor(Math.log10(v));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= v);
}
/** Fills in months with no sales, so a gap reads as a gap. */
function withGaps(rows) {
  if (rows.length < 2) return rows;
  const out = [], by = new Map(rows.map((r) => [r.month, r]));
  let [y, m] = rows[0].month.split('-').map(Number);
  for (let i = 0; i < 24; i++) {
    const key = `${y}-${String(m).padStart(2, '0')}`;
    out.push(by.get(key) ?? { month: key });
    if (key === rows.at(-1).month) break;
    if (++m > 12) { m = 1; y++; }
  }
  return out.slice(-12);
}

/** Monthly columns, stacked when there is more than one series. */
export function Columns({ rows, series, label }) {
  const [hover, setHover] = useState(null);
  const data = withGaps(rows);
  const total = (r) => series.reduce((t, s) => t + Math.max(0, r[s.key] ?? 0), 0);
  const max = niceMax(Math.max(...data.map(total)));
  return <figure className="columns">
    {series.length > 1 && <Legend series={series} />}
    <div className="plot" role="img" aria-label={label}>
      {[1, 0.5, 0].map((t) => <div key={t} className="tick" style={{ bottom: `${t * 100}%` }}><span>{short(max * t)}</span></div>)}
      <div className="cols">{data.map((r, i) => <div key={r.month} className="col" tabIndex={0} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)}>
        <div className="stack">{[...series].reverse().map((s) => (r[s.key] > 0 ? <i key={s.key} style={{ height: `${(r[s.key] / max) * 100}%`, background: s.color }} /> : null))}</div>
        {hover === i && <div className={`tip ${i > data.length / 2 ? 'left' : ''}`}><b>{month(r.month)}</b>{series.map((s) => <div key={s.key}><i style={{ background: s.color }} />{series.length > 1 && <span>{s.label}</span>}<strong>{rupees(r[s.key] ?? 0)}</strong></div>)}</div>}
      </div>)}</div>
    </div>
    <div className="months">{data.map((r) => <span key={r.month}>{month(r.month)}</span>)}</div>
    <div className="sr"><table><caption>{label}</caption><thead><tr><th>Month</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead><tbody>{data.map((r) => <tr key={r.month}><td>{month(r.month)}</td>{series.map((s) => <td key={s.key}>{rupees(r[s.key] ?? 0)}</td>)}</tr>)}</tbody></table></div>
  </figure>;
}
export const Legend = ({ series }) => <div className="legend">{series.map((s) => <span key={s.key}><i style={{ background: s.color }} />{s.label}</span>)}</div>;

/** Ranked bars with the value at the end of each. */
export function Ranked({ rows, to }) {
  const max = Math.max(...rows.map((r) => r.amount), 1);
  return <ol className="ranked">{rows.map((r) => <li key={r.id}><Link to={`${to}/${r.id}`}>{r.name}</Link><div><i style={{ width: `${Math.max(0.5, (r.amount / max) * 100)}%` }} /><span>{rupees(r.amount)}</span></div></li>)}</ol>;
}
