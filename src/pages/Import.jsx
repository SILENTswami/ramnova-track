import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { del, download, post, useApi } from '../api.js';
import { KINDS, autoMap, findHeaderRow, readRows } from '../../shared/sheets.js';
import { readWorkbook } from '../../shared/workbook.js';
import { count, date, number, paise, rupees, when } from '../format.js';
import { Button, Empty, Field, Icon, Page, Section, Table, ask, toast, useAction, useApp } from '../ui.jsx';

const ORDER = ['bills', 'assignments', 'medicines', 'shops', 'doctors'];

export default function Import() {
  const [params] = useSearchParams();
  const [kind, setKind] = useState(ORDER.includes(params.get('kind')) ? params.get('kind') : 'bills');
  const [file, setFile] = useState(null);
  const [over, setOver] = useState(false);
  const [busy, run] = useAction();
  const open = (f) => f && run(async () => {
    if (f.size > 30e6) throw new Error('That file is over 30 MB. Split it and import it in parts.');
    const XLSX = await import('xlsx');
    const { sheets } = readWorkbook(XLSX, new Uint8Array(await f.arrayBuffer()), f.name);
    if (!sheets.length) throw new Error('That file has no rows in it.');
    setFile({ name: f.name, sheets });
  });
  return <Page title="Import Excel" sub="Bring in bills, assignments, medicines, shops or doctors from a spreadsheet. Columns are recognised by their headings, so most exports from billing software work as they are.">
    <div className="kinds" role="radiogroup" aria-label="What’s in the sheet">{ORDER.map((k) => <button key={k} type="button" role="radio" className="pill" aria-pressed={kind === k} aria-checked={kind === k} onClick={() => { setKind(k); setFile(null); }}>{KINDS[k].label}</button>)}</div>
    <p className="sub" style={{ marginBottom: 14 }}>{KINDS[kind].hint} <button type="button" className="link" onClick={() => download(`/excel/template/${kind}`)}>Download the {KINDS[kind].label.toLowerCase()} format</button></p>
    {!file ? <label className={`drop ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); open(e.dataTransfer.files[0]); }}>
      <Icon name="upload" size={28} /><h3 style={{ marginTop: 8 }}>{busy ? 'Reading the file…' : 'Choose a file or drop it here'}</h3><p className="sub" style={{ margin: '4px auto 0' }}>Excel (.xlsx or .xls), CSV or XML. Nothing is saved until you confirm.</p>
      <input type="file" className="sr" accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt,.xml,.ods" onChange={(e) => { open(e.target.files[0]); e.target.value = ''; }} />
    </label> : <Mapper key={`${file.name}${kind}`} kind={kind} file={file} onDone={() => setFile(null)} />}
    <History />
  </Page>;
}

function Mapper({ kind, file, onDone }) {
  const fields = KINDS[kind].fields;
  const [sheetAt, setSheetAt] = useState(() => { const scores = file.sheets.map((s) => Object.keys(autoMap(kind, s.rows[findHeaderRow(kind, s.rows)] ?? [])).length); return scores.indexOf(Math.max(...scores)); });
  const rows = file.sheets[sheetAt].rows;
  const [head, setHead] = useState(() => findHeaderRow(kind, rows));
  const headers = rows[head] ?? [];
  const [map, setMap] = useState(() => autoMap(kind, headers));
  const [opts, setOpts] = useState({ createMissing: true, duplicates: 'skip', learn: true, onlyLearn: false });
  const [check, setCheck] = useState(null);
  const [done, setDone] = useState(null);
  const [busy, run] = useAction();
  const { records, problems, total, read } = useMemo(() => readRows(kind, rows, map, head), [kind, rows, map, head]);
  const missing = fields.filter((f) => f.required && map[f.key] === undefined);
  const changeSheet = (i) => { const h = findHeaderRow(kind, file.sheets[i].rows); setSheetAt(i); setHead(h); setMap(autoMap(kind, file.sheets[i].rows[h] ?? [])); setCheck(null); };
  const changeHead = (h) => { setHead(h); setMap(autoMap(kind, rows[h] ?? [])); setCheck(null); };
  const learning = opts.onlyLearn && map.doctor !== undefined;
  const columnName = (i) => `${String.fromCharCode(65 + (i % 26)).repeat(Math.floor(i / 26) + 1)}: ${headers[i] ?? '(no heading)'}`;
  const send = (dryRun) => run(async () => {
    const size = new Blob([JSON.stringify(records)]).size;
    if (size > 4e6) throw new Error(`This sheet is too big to send in one go (${count(records.length, 'row')}). Split it into two or three files, for example by month, and import each one.`);
    const r = await post('/import', { kind, records, filename: file.name, options: { ...opts, onlyLearn: learning }, dryRun }, { quiet: dryRun }); if (dryRun) setCheck(r); else setDone(r); });

  if (done) return <Result kind={kind} r={done} onDone={onDone} />;
  return <>
    <div className="page-head" style={{ marginBottom: 12 }}><div><h2>{file.name}</h2><p className="sub">{count(rows.length, 'row')} in the sheet · {count(records.length, 'usable row')}{problems.length ? ` · ${count(problems.length, 'row')} with problems` : ''}</p></div><div className="actions"><Button onClick={onDone}>Choose another file</Button></div></div>
    <div className="form" style={{ maxWidth: 640 }}>
      {file.sheets.length > 1 && <Field label="Sheet"><select value={sheetAt} onChange={(e) => changeSheet(+e.target.value)}>{file.sheets.map((s, i) => <option key={s.name} value={i}>{s.name}</option>)}</select></Field>}
      <Field label="Headings are on row" hint="Found by itself. Change it if the sheet has a title above the table."><input type="number" min="1" max={rows.length} value={head + 1} onChange={(e) => changeHead(Math.max(0, Math.min(rows.length - 1, Number(e.target.value) - 1)))} /></Field>
    </div>
    <Section title="Match the columns" note="Each field on the left reads from the column you choose. Fields marked * are needed.">
      <div className="scroll"><table><thead><tr><th>Field</th><th>Column in your sheet</th><th className="hide">First value</th></tr></thead><tbody>{fields.map((f) => <tr key={f.key}>
        <td>{f.label}{f.required && ' *'}</td>
        <td><select aria-label={`Column for ${f.label}`} value={map[f.key] ?? ''} onChange={(e) => { setMap({ ...map, [f.key]: e.target.value === '' ? undefined : Number(e.target.value) }); setCheck(null); }} style={{ maxWidth: 320 }}><option value="">Not in this sheet</option>{headers.map((_, i) => <option key={i} value={i}>{columnName(i)}</option>)}</select></td>
        <td className="hide">{map[f.key] !== undefined ? String(records[0]?.[f.key] ?? '–') : ''}</td>
      </tr>)}</tbody></table></div>
    </Section>
    {total != null && records.length > 0 && (Math.abs(total - read) < 1
      ? <p style={{ marginTop: 18 }}><span className="chip good">Total matches</span> The rows add up to {paise(read)}, the same as the sheet’s own total.</p>
      : <div className="warnbox"><b>The total doesn’t match.</b> The sheet says {paise(total)}, but the rows that can be used add up to {paise(read)}. {problems.length ? 'The rows left out below may be the reason.' : 'Check that the Amount or Taxable Value column above is the right one.'}</div>)}
    {problems.length > 0 && <Section title={`${count(problems.length, 'row')} will be left out`} note="Fix them in the sheet and import it again; rows already imported are skipped."><ul className="plain-list">{problems.slice(0, 12).map((p) => <li key={p.row}><span>Row {p.row}</span><span>{p.message}</span></li>)}</ul>{problems.length > 12 && <p className="sub">and {problems.length - 12} more</p>}</Section>}
    <Section title="Before you import">
      {kind === 'bills' && <div style={{ display: 'grid', gap: 8, marginBottom: 16 }}>
        {!learning && <label className="check"><input type="checkbox" checked={opts.createMissing} onChange={(e) => { setOpts({ ...opts, createMissing: e.target.checked }); setCheck(null); }} /><span>Add shops and medicines that aren’t in your lists yet<small>Untick to leave those rows out instead.</small></span></label>}
        {map.doctor !== undefined && <label className="check"><input type="checkbox" checked={opts.onlyLearn} onChange={(e) => { setOpts({ ...opts, onlyLearn: e.target.checked }); setCheck(null); }} /><span>Don’t add these bills, only remember who sold what<small>For an older sheet that names the doctors. It makes the suggestions on Needs decision better and is never counted as sales.</small></span></label>}
        {map.doctor !== undefined && !learning && <label className="check"><input type="checkbox" checked={opts.learn} onChange={(e) => { setOpts({ ...opts, learn: e.target.checked }); setCheck(null); }} /><span>Learn from the Doctor column<small>Gives each named doctor the medicines and shops on his lines, if he doesn't have them yet. Where a medicine at a shop always went to the same doctor, at least twice, future bills for it go to him by themselves.</small></span></label>}
        {!learning && <label className="check"><input type="checkbox" checked={opts.duplicates === 'replace'} onChange={(e) => { setOpts({ ...opts, duplicates: e.target.checked ? 'replace' : 'skip' }); setCheck(null); }} /><span>Replace bills that are already entered<small>Otherwise a bill number already entered for that shop is skipped. Replacing clears any doctor you chose by hand on those bills.</small></span></label>}
      </div>}
      {missing.length > 0 ? <p style={{ color: 'var(--red)' }}>Choose a column for {missing.map((f) => f.label).join(', ')}.</p>
        : !check ? <Button kind="primary" busy={busy} disabled={!records.length} onClick={() => send(true)}>Check {count(records.length, 'row')}</Button>
          : <><Summary kind={kind} r={check} /><div className="actions" style={{ marginTop: 16 }}><Button kind="primary" busy={busy} disabled={!check.added && !check.updated && !check.addressed && !check.detailed && !check.remembered} onClick={() => send(false)}>Import now</Button><Button onClick={() => setCheck(null)}>Back</Button></div></>}
    </Section>
  </>;
}

const List = ({ title, items }) => (items?.length ? <details style={{ marginTop: 8 }}><summary>{title} ({number(items.length)})</summary><p className="sub" style={{ marginTop: 4 }}>{items.slice(0, 60).join(' · ')}{items.length > 60 ? ` and ${items.length - 60} more` : ''}</p></details> : null);

const remembered = (r) => `${count(r.remembered, 'combination')} of doctor, medicine and shop`;

function Summary({ kind, r }) {
  if (r.onlyLearn) return <div><p><b>{remembered(r)}</b> will be remembered for the suggestions. No bills are added.{r.skippedRows ? ` ${count(r.skippedRows, 'row')} left out: no doctor named, or a name that isn’t in your lists.` : ''}</p><List title="Doctor names that aren’t in your doctor list" items={r.unknownDoctors} /></div>;
  return <div>
    {kind === 'bills' ? <p><b>{count(r.added, 'new bill')}</b> with {count(r.lines, 'medicine line')}, worth {rupees(r.total)}{r.from && `, dated ${date(r.from)} to ${date(r.to)}`}.{r.alreadyThere ? ` ${count(r.alreadyThere, 'bill')} ${r.updated ? 'will be replaced' : 'are already entered and will not be added again'}.` : ''}{r.skippedRows ? ` ${count(r.skippedRows, 'row')} left out for unknown names.` : ''}</p>
      : <p><b>{count(r.added, 'new')}</b>, {number(r.updated)} updated{r.repeated ? `, ${number(r.repeated)} repeated rows joined` : ''}.</p>}
    {r.returns > 0 && <p style={{ marginTop: 8 }}>That includes {count(r.returns, 'returned line')}, taking off {rupees(-r.returnsTotal)}.</p>}
    {r.addressed > 0 && <p style={{ marginTop: 8 }}>{count(r.addressed, 'shop')} already in your list will get {r.addressed === 1 ? 'its' : 'their'} city and area from this sheet. Addresses you typed in stay.</p>}
    {r.detailed > 0 && <p style={{ marginTop: 8 }}>{count(r.detailed, 'line')} on bills already entered will get {r.detailed === 1 ? 'its' : 'their'} missing scheme, discount or net rate. Amounts and doctors don’t change.</p>}
    {r.split?.length > 0 && <div className="warnbox"><b>Two shops have the same name.</b> Their account numbers differ, so they are kept apart. Link doctors to the new one if they have any there.<ul>{r.split.map((s) => <li key={s.as}>{s.name}: {s.codes.join(' and ')}. The second is saved as “{s.as}”.</li>)}</ul></div>}
    {r.learned && (r.learned.medicines + r.learned.shops + r.learned.rules > 0) && <p style={{ marginTop: 8 }}>From the Doctor column: {count(r.learned.medicines, 'new medicine link')}, {count(r.learned.shops, 'new shop link')} and {count(r.learned.rules, 'new “always” rule')}.</p>}
    <List title="New shops" items={r.newShops} /><List title="New medicines" items={r.newMedicines} /><List title="New doctors" items={r.newDoctors} /><List title="New reps" items={r.newReps} />
    <List title="Doctor names on the bills that aren’t in your doctor list. These lines are matched by assignments instead" items={r.unknownDoctors} />
    {r.similar?.length > 0 && <div className="warnbox"><b>These new names look like ones you already have.</b> If they’re the same, fix the spelling in the sheet first, or they will be listed twice.<ul>{r.similar.slice(0, 10).map((s, i) => <li key={i}>“{s.name}” looks like “{s.existing}”</li>)}</ul></div>}
  </div>;
}

function Result({ kind, r, onDone }) {
  const o = r.outcome ?? {};
  if (r.onlyLearn) return <div className="empty" style={{ textAlign: 'left' }}><h3>Remembered.</h3><p style={{ margin: '4px 0 0' }}>{remembered(r)} now help the suggestions. No bills were added.</p><div className="actions"><Link className="btn primary" to="/decide">See Needs decision</Link><Button onClick={onDone}>Import another file</Button></div></div>;
  return <div className="empty" style={{ textAlign: 'left' }}>
    <h3>Imported.</h3>
    {kind === 'bills' ? <><p style={{ margin: '4px 0 0' }}>{count(r.added + r.updated, 'bill')} saved.{r.addressed ? ` ${count(r.addressed, 'shop')} got an address.` : ''}{r.detailed ? ` ${count(r.detailed, 'line')} on earlier bills got missing details.` : ''}{r.added + r.updated > 0 && <> Of the medicine lines, traced to a doctor: {number(o.matched ?? 0)}, waiting for your decision: {number(o.review ?? 0)}, no doctor yet: {number(o.none ?? 0)}.{o.counter ? ` ${count(o.counter, 'line was', 'lines were')} marked OTC on the sheet, so no doctor gets ${o.counter === 1 ? 'it' : 'them'}.` : ''}</>}{r.learned && r.learned.medicines + r.learned.shops + r.learned.rules > 0 ? ` It learned ${count(r.learned.medicines + r.learned.shops, 'new link')} and ${count(r.learned.rules, 'rule')}${r.rematched ? `, which updated ${count(r.rematched, 'other bill line')}` : ''}.` : ''}</p>
      <div className="actions">{o.review ? <Link className="btn primary" to="/decide">Decide {count(o.review, 'line')}</Link> : null}{o.none ? <Link className="btn" to="/decide?tab=none">See lines with no doctor</Link> : null}<Link className="btn" to="/bills">See bills</Link><Button onClick={onDone}>Import another file</Button></div></>
      : <><p style={{ margin: '4px 0 0' }}>{count(r.added, 'new record')} added and {number(r.updated)} updated.{r.rematched ? ` ${count(r.rematched, 'bill line')} matched again.` : ''}</p><div className="actions"><Link className="btn primary" to={kind === 'assignments' ? '/doctors' : `/${kind}`}>See {kind === 'assignments' ? 'doctors' : KINDS[kind].label.toLowerCase()}</Link><Button onClick={onDone}>Import another file</Button></div></>}
  </div>;
}

function History() {
  const state = useApi('/imports');
  const { me } = useApp();
  const [, run] = useAction();
  const undo = async (i) => {
    if (!(await ask({ title: `Undo ${i.filename || 'this import'}?`, body: `The ${count(i.bills_left, 'bill')} it added are deleted, with their doctor credits. Shops and medicines it added stay.`, action: 'Undo import', danger: true }))) return;
    run(() => del(`/imports/${i.id}`), 'Import undone.');
  };
  if (!state.data?.length) return null;
  return <Section title="Earlier imports"><Table rows={state.data} pageSize={10} columns={[
    { key: 'created_at', label: 'When', render: (r) => when(r.created_at) },
    { key: 'filename', label: 'File', render: (r) => <>{r.filename || '–'}<small>{KINDS[r.kind]?.label} · by {r.user_name}</small></> },
    { key: 'added', label: 'Added', num: true }, { key: 'updated', label: 'Updated', num: true, hide: true },
    { key: 'undo', label: '', nosort: true, render: (r) => (r.kind === 'bills' && me.user.role === 'owner' && r.bills_left > 0 ? <Button kind="small" onClick={() => undo(r)}>Undo</Button> : null) },
  ]} /></Section>;
}
