import { cloneElement, createContext, isValidElement, useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { nameKey } from '../shared/text.js';
import { number } from './format.js';

export const AppContext = createContext(null);
export const useApp = () => useContext(AppContext);
/** Query string for the period chosen in the header. */
export const usePeriod = (extra = '') => { const { period } = useApp(); const q = new URLSearchParams(); if (period.from) q.set('from', period.from); if (period.to) q.set('to', period.to); return `?${q}${extra}`; };

const PATHS = {
  home: 'M4 11 12 4l8 7v9h-5v-6H9v6H4z', assign: 'M9 4h6v3H9zM15 5h3v15H6V5h3M9 13l2 2 4-4', bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6', decide: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.7.3-1 .8-1 1.7M12 16.5v.1',
  doctor: 'M6 4v5a4 4 0 0 0 8 0V4M10 13v2a5 5 0 0 0 9 3v-3M19 15a2 2 0 1 0 0-4 2 2 0 0 0 0 4', shop: 'M4 9l1.5-5h13L20 9M5 9v11h14V9M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9M10 20v-5h4v5', pill: 'M10.5 20.5a5 5 0 0 1-7-7l7-7a5 5 0 0 1 7 7zM7 10l7 7',
  rep: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8M4 21a8 8 0 0 1 16 0', money: 'M3 6h18v12H3zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6', upload: 'M12 16V4M7 9l5-5 5 5M4 20h16', report: 'M4 20V4M4 20h16M8 16v-5M12 16V7M16 16v-3', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4M8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18M12 17v.01M12 14c0-2 3-2.2 3-4.5a3 3 0 0 0-6 0', menu: 'M4 7h16M4 12h16M4 17h16', close: 'M6 6l12 12M18 6 6 18', plus: 'M12 5v14M5 12h14', download: 'M12 4v12M7 11l5 5 5-5M4 20h16', search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14M20 20l-4-4', back: 'M15 5l-7 7 7 7', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', check: 'M5 12l5 5 9-10', exit: 'M14 4h5v16h-5M4 12h10M10 8l4 4-4 4',
};
export const Icon = ({ name, size = 18 }) => <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>;

export function Button({ kind = '', icon, busy, children, ...rest }) {
  return <button type="button" className={`btn ${kind}`} disabled={busy || rest.disabled} {...rest}>{icon && <Icon name={icon} size={16} />}{children}</button>;
}

/** Runs an action with a busy flag, showing any error as a message. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = async (fn, done) => {
    if (busy) return false;
    setBusy(true);
    try { const r = await fn(); if (done) toast(typeof done === 'function' ? done(r) : done); return r ?? true; }
    catch (e) { toast(e.message, 'bad'); return false; }
    finally { setBusy(false); }
  };
  return [busy, run];
}

/** A label and its control. The control gets the id unless it brings its own. */
export function Field({ label, hint, children, wide }) {
  const id = useId();
  const control = isValidElement(children) && !children.props.id ? cloneElement(children, { id }) : children;
  const forId = isValidElement(children) ? children.props.id ?? id : undefined;
  return <div className={`field${wide ? ' wide' : ''}`}><label htmlFor={forId}>{label}</label>{control}{hint && <small>{hint}</small>}</div>;
}
/** A text, number or date box bound to one key of a form object. */
export const Input = ({ form, set, name, id, ...rest }) => <input id={id} name={name} value={form[name] ?? ''} onChange={(e) => set({ ...form, [name]: e.target.value })} autoComplete="off" {...rest} />;

/* ---------- messages and dialogs, callable from anywhere ---------- */
let pushToast = () => {}, openAsk = () => Promise.resolve(false);
export const toast = (text, kind = 'ok') => pushToast({ text, kind, id: Math.random() });
/** Asks before doing something. Resolves to true or false. */
export const ask = (options) => openAsk(options);
export function Hosts() {
  const [toasts, setToasts] = useState([]);
  const [question, setQuestion] = useState(null);
  useEffect(() => {
    pushToast = (t) => { setToasts((all) => [...all.slice(-2), t]); setTimeout(() => setToasts((all) => all.filter((x) => x.id !== t.id)), t.kind === 'bad' ? 8000 : 4000); };
    openAsk = (options) => new Promise((resolve) => setQuestion({ ...options, resolve }));
  }, []);
  const answer = (yes) => { question.resolve(yes); setQuestion(null); };
  return <>
    <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.text}</div>)}</div>
    {question && <Modal title={question.title} onClose={() => answer(false)} small footer={<><Button onClick={() => answer(false)}>Cancel</Button><Button kind={question.danger ? 'danger' : 'primary'} onClick={() => answer(true)}>{question.action}</Button></>}><p>{question.body}</p></Modal>}
  </>;
}
export function Modal({ title, children, footer, onClose, small, onSubmit }) {
  const ref = useRef();
  useEffect(() => { const d = ref.current; d.showModal(); return () => d.close(); }, []);
  const body = <><header><h2>{title}</h2><button type="button" className="ghost" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header><div className="modal-body">{children}</div>{footer && <footer>{footer}</footer>}</>;
  return <dialog ref={ref} className={small ? 'small' : ''} onCancel={(e) => { e.preventDefault(); onClose(); }}>{onSubmit ? <form onSubmit={(e) => { e.preventDefault(); e.stopPropagation(); onSubmit(); }}>{body}</form> : body}</dialog>;
}

/* ---------- page pieces ---------- */
export const Page = ({ title, back, actions, children, sub }) => <>
  <div className="page-head"><div>{back && <Link className="back" to={back[0]}><Icon name="back" size={14} />{back[1]}</Link>}<h1>{title}</h1>{sub && <p className="sub">{sub}</p>}</div>{actions && <div className="actions">{actions}</div>}</div>
  {children}
</>;
export const Section = ({ title, note, actions, children }) => <section><div className="section-head"><div><h2>{title}</h2>{note && <p className="sub">{note}</p>}</div>{actions}</div>{children}</section>;
export const Figures = ({ items }) => <dl className="figures">{items.filter(Boolean).map(([label, value, note, tone]) => <div key={label}><dt>{label}</dt><dd className={tone}>{value}</dd>{note && <small>{note}</small>}</div>)}</dl>;
export const Empty = ({ title, children, action }) => <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
/** Shows loading or the error until there is something to draw. */
export function Wait({ state, children }) {
  if (state.data && !state.error) return <div className={state.loading ? 'stale' : ''}>{children(state.data)}</div>;
  if (state.error) return <Empty title="This didn’t load">{state.error}</Empty>;
  return <p className="loading">Loading…</p>;
}
const STATUS = { matched: ['Credited', 'good'], review: ['Needs decision', 'warn'], none: ['No doctor', 'plain'], counter: ['Counter sale', 'plain'] };
export const Status = ({ status }) => <span className={`chip ${STATUS[status][1]}`}>{STATUS[status][0]}</span>;
export const REASONS = {
  several_doctors: 'More than one doctor has this medicine at this shop', medicine_not_assigned: 'Medicine isn’t assigned to any doctor', shop_not_linked: 'Shop isn’t linked to any doctor', no_doctor_in_common: 'No single doctor has both this medicine and this shop',
};

/**
 * A searchable, sortable, paged table.
 * columns: { key, label, num, render(row), sort(row), hide } where hide drops the column on narrow screens.
 */
export function Table({ columns, rows, search, searchText, placeholder = 'Search', sort: startSort, empty, totals, pageSize = 50, tools, rowKey = (r) => r.id, rowClass }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState(startSort ?? null);
  const [page, setPage] = useState(0);
  const shown = useMemo(() => {
    const words = nameKey(query).split(' ').filter(Boolean);
    let list = words.length ? rows.filter((r) => { const hay = nameKey(searchText ? searchText(r) : columns.map((c) => r[c.key] ?? '').join(' ')); return words.every((w) => hay.includes(w)); }) : rows;
    if (sort) {
      const col = columns.find((c) => c.key === sort.key);
      const val = col?.sort ?? ((r) => r[sort.key]);
      list = [...list].sort((a, b) => { const x = val(a), y = val(b); if (x == null || x === '') return y == null || y === '' ? 0 : 1; if (y == null || y === '') return -1; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * (sort.desc ? -1 : 1); });
    }
    return list;
  }, [rows, query, sort, columns, searchText]);
  useEffect(() => setPage(0), [query, rows.length]);
  const pages = Math.ceil(shown.length / pageSize);
  const flip = (c) => setSort((s) => (s?.key === c.key ? { key: c.key, desc: !s.desc } : { key: c.key, desc: !!c.num }));
  return <div className="table-block">
    {(search || tools) && <div className="table-tools">{search && <label className="search"><Icon name="search" size={16} /><span className="sr">{placeholder}</span><input type="search" value={query} placeholder={placeholder} onChange={(e) => setQuery(e.target.value)} /></label>}{tools}</div>}
    {!rows.length ? empty ?? <Empty title="Nothing here yet" /> : !shown.length ? <Empty title={`Nothing matches “${query}”`} /> : <div className="scroll"><table>
      <thead><tr>{columns.map((c) => <th key={c.key} className={`${c.num ? 'num' : ''} ${c.hide ? 'hide' : ''}`} aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}>{c.label === '' ? <span className="sr">Actions</span> : c.nosort ? c.label : <button type="button" onClick={() => flip(c)}>{c.label}<i>{sort?.key === c.key ? (sort.desc ? '↓' : '↑') : ''}</i></button>}</th>)}</tr></thead>
      <tbody>{shown.slice(page * pageSize, (page + 1) * pageSize).map((r, i) => <tr key={rowKey(r, i)} className={rowClass?.(r)}>{columns.map((c) => <td key={c.key} className={`${c.num ? 'num' : ''} ${c.hide ? 'hide' : ''}`}>{c.render ? c.render(r) : r[c.key] == null || r[c.key] === '' ? '–' : r[c.key]}</td>)}</tr>)}</tbody>
      {totals && !query && <tfoot><tr>{columns.map((c, i) => <td key={c.key} className={`${c.num ? 'num' : ''} ${c.hide ? 'hide' : ''}`}>{i === 0 ? 'Total' : totals[c.key] ?? ''}</td>)}</tr></tfoot>}
    </table></div>}
    {pages > 1 && <div className="pager"><span>{number(page * pageSize + 1)}–{number(Math.min(shown.length, (page + 1) * pageSize))} of {number(shown.length)}</span><Button disabled={!page} onClick={() => setPage(page - 1)}>Previous</Button><Button disabled={page >= pages - 1} onClick={() => setPage(page + 1)}>Next</Button></div>}
  </div>;
}

/** Finds names by any of their words, in any order. Quick enough for thousands of medicines. */
export function findByName(options, query, limit = 40) {
  const q = nameKey(query);
  const words = q.split(' ').filter(Boolean);
  if (!words.length) return { list: options.slice(0, limit), more: Math.max(0, options.length - limit) };
  // Best first: name starts with what was typed, then every word is in the name, then some words only in the area or company.
  const ranked = [[], [], []];
  for (const o of options) {
    o.key ??= nameKey(o.name);
    o.hay ??= `${o.key} ${nameKey(o.sub ?? o.company ?? o.area ?? '')}`;
    if (!words.every((w) => o.hay.includes(w))) continue;
    ranked[o.key.startsWith(q) ? 0 : words.every((w) => o.key.includes(w)) ? 1 : 2].push(o);
  }
  const all = ranked.flat();
  return { list: all.slice(0, limit), more: Math.max(0, all.length - limit) };
}

/** Type-to-find box for choosing one item. onCreate, if given, offers to add a name that isn't listed. */
export function Picker({ id, options, value, onPick, placeholder = 'Type to find', onCreate, disabled }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const listId = useId();
  const chosen = options.find((o) => o.id === value);
  const { list, more } = useMemo(() => (open ? findByName(options.filter((o) => o.active !== 0), query) : { list: [], more: 0 }), [open, options, query]);
  const exact = list.some((o) => nameKey(o.name) === nameKey(query));
  const canAdd = onCreate && nameKey(query) && !exact;
  const size = list.length + (canAdd ? 1 : 0);
  const choose = async (i) => {
    setOpen(false); setQuery('');
    if (i < list.length) onPick(list[i].id, list[i]);
    else if (canAdd) { try { const made = await onCreate(query.trim()); if (made) onPick(made.id, made); } catch (e) { toast(e.message, 'bad'); } }
  };
  const keys = (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setOpen(true); setAt((a) => (size ? (a + (e.key === 'ArrowDown' ? 1 : -1) + size) % size : 0)); }
    else if (e.key === 'Enter' && open && size) { e.preventDefault(); choose(at); }
    else if (e.key === 'Escape' && open) { e.preventDefault(); e.stopPropagation(); setOpen(false); setQuery(''); }
  };
  return <div className="picker">
    <input id={id} role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list" disabled={disabled} autoComplete="off" placeholder={chosen?.name ?? placeholder} className={chosen && !open ? 'chosen' : ''}
      value={open ? query : chosen?.name ?? ''} onFocus={() => { setOpen(true); setQuery(''); setAt(0); }} onBlur={() => setTimeout(() => setOpen(false), 120)} onChange={(e) => { setQuery(e.target.value); setOpen(true); setAt(0); }} onKeyDown={keys} />
    {open && <ul id={listId} role="listbox">
      {list.map((o, i) => <li key={o.id} role="option" aria-selected={i === at} onMouseDown={(e) => { e.preventDefault(); choose(i); }} onMouseEnter={() => setAt(i)}>{o.name}{(o.sub ?? o.company ?? o.area) && <small>{o.sub ?? o.company ?? o.area}</small>}</li>)}
      {canAdd && <li role="option" aria-selected={at === list.length} className="add" onMouseDown={(e) => { e.preventDefault(); choose(list.length); }}>Add “{query.trim()}”</li>}
      {more > 0 && <li className="more">{number(more)} more. Keep typing to narrow it down.</li>}
      {!size && <li className="more">Nothing found.</li>}
    </ul>}
  </div>;
}
