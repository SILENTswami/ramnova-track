import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { download, useApi } from '../api.js';
import { FilterBar, useFilters } from '../filters.jsx';
import { date, number, paise, percent } from '../format.js';
import { Button, Empty, Page, Table, Wait, useApp } from '../ui.jsx';

const SHOW = { money: paise, number, percent, date };

/** Keeps the open report's tab in sight when the row of tabs is wider than the screen. */
const showTab = (el) => el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });

export default function Reports() {
  const { name = 'doctors' } = useParams();
  const go = useNavigate();
  const list = useApi('/reports');
  const f = useFilters();
  const { search } = useLocation();
  const q = f.query;
  const state = useApi(`/reports/${name}${q}`);
  const { period } = useApp();
  return <Page title="Reports" sub={`${period.label}. Every report downloads as a formatted Excel sheet.`} actions={<Button kind="primary" icon="download" onClick={() => download(`/excel/report/${name}${q}`)}>Download Excel</Button>}>
    <div className="tabs" role="tablist">{list.data?.map((r) => <button key={r.key} type="button" role="tab" ref={r.key === name ? showTab : undefined} aria-selected={r.key === name} onClick={() => go(`/reports/${r.key}${search}`, { replace: true })}>{r.title}</button>)}</div>
    <FilterBar f={f} />
    <Wait state={state}>{(r) => <>
      <p className="sub" style={{ marginBottom: 12 }}>{r.about}</p>
      <Table key={name} rows={r.rows} rowKey={(row, i) => `${row.id ?? ''}${i}`} search placeholder="Filter this report" pageSize={100}
        columns={r.columns.map((c, i) => ({ key: c.key, label: c.label, num: c.type !== 'text' && c.type !== 'date', hide: i > 2 && c.type === 'text', render: (row) => (c.link && row.id ? <Link to={`/${c.link}/${row.id}`}>{row[c.key]}</Link> : SHOW[c.type] ? SHOW[c.type](row[c.key]) : row[c.key] ?? '–') }))}
        totals={Object.fromEntries(Object.entries(r.totals).map(([k, v]) => [k, (SHOW[r.columns.find((c) => c.key === k)?.type] ?? number)(v)]))}
        empty={<Empty title="Nothing to show for this period" action={f.active.length > 0 && <Button onClick={f.clear}>Clear the filters</Button>}>Try a longer period at the top of the page{f.active.length ? ', or fewer filters' : ''}.</Empty>} />
    </>}</Wait>
  </Page>;
}
