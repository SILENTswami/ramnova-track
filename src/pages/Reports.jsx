import { Link, useNavigate, useParams } from 'react-router-dom';
import { download, useApi } from '../api.js';
import { date, number, paise, percent } from '../format.js';
import { Button, Empty, Page, Table, Wait, useApp, usePeriod } from '../ui.jsx';

const SHOW = { money: paise, number, percent, date };

export default function Reports() {
  const { name = 'doctors' } = useParams();
  const go = useNavigate();
  const list = useApi('/reports');
  const q = usePeriod();
  const state = useApi(`/reports/${name}${q}`);
  const { period } = useApp();
  return <Page title="Reports" sub={`${period.label}. Every report downloads as a formatted Excel sheet.`} actions={<Button kind="primary" icon="download" onClick={() => download(`/excel/report/${name}${q}`)}>Download Excel</Button>}>
    <div className="tabs" role="tablist">{list.data?.map((r) => <button key={r.key} type="button" role="tab" aria-selected={r.key === name} onClick={() => go(`/reports/${r.key}`, { replace: true })}>{r.title}</button>)}</div>
    <Wait state={state}>{(r) => <>
      <p className="sub" style={{ marginBottom: 12 }}>{r.about}</p>
      <Table key={name} rows={r.rows} rowKey={(row, i) => `${row.id ?? ''}${i}`} search placeholder="Filter this report" pageSize={100}
        columns={r.columns.map((c, i) => ({ key: c.key, label: c.label, num: c.type !== 'text' && c.type !== 'date', hide: i > 2 && c.type === 'text', render: (row) => (c.link && row.id ? <Link to={`/${c.link}/${row.id}`}>{row[c.key]}</Link> : SHOW[c.type] ? SHOW[c.type](row[c.key]) : row[c.key] ?? '–') }))}
        totals={Object.fromEntries(Object.entries(r.totals).map(([k, v]) => [k, (SHOW[r.columns.find((c) => c.key === k)?.type] ?? number)(v)]))}
        empty={<Empty title="Nothing to show for this period">Try a longer period at the top of the page.</Empty>} />
    </>}</Wait>
  </Page>;
}
