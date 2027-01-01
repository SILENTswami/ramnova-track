import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi } from './api.js';
import { count } from './format.js';
import { Button, Field, Picker, usePeriod } from './ui.jsx';

const KEYS = ['shop', 'city', 'area', 'medicine', 'company', 'scheme', 'type'];
const MORE = ['medicine', 'company', 'scheme', 'type'];

/** The filters in the page's address, so they survive a reload and the back button. `query` carries them and the period to the server. */
export function useFilters() {
  const [params, setParams] = useSearchParams();
  const values = Object.fromEntries(KEYS.map((k) => [k, params.get(k) ?? '']));
  const active = KEYS.filter((k) => values[k]);
  const set = (patch) => setParams((old) => {
    const next = new URLSearchParams(old);
    for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k);
    return next;
  }, { replace: true });
  const query = usePeriod(active.map((k) => `&${k}=${encodeURIComponent(values[k])}`).join(''));
  return { values, active, set, query, clear: () => set(Object.fromEntries(KEYS.map((k) => [k, '']))) };
}

const same = (a, b) => (a ?? '').trim().toUpperCase() === (b ?? '').trim().toUpperCase();
/** True when a shop is in the chosen city and area. "-" stands for shops with none written. */
export const inPlace = (shop, { city, area }) => [[city, shop.city], [area, shop.area]].every(([want, has]) => !want || same(want === '-' ? '' : want, has));

/** Each different city or area among the shops, with how many shops it has. */
function places(shops, key) {
  const found = new Map();
  for (const s of shops) { const name = (s[key] ?? '').trim(); const id = name.toUpperCase(); found.set(id, { name, n: (found.get(id)?.n ?? 0) + 1 }); }
  const none = found.get('');
  found.delete('');
  return [...[...found.values()].sort((a, b) => a.name.localeCompare(b.name)).map((p) => ({ value: p.name, label: `${p.name} (${p.n})` })), ...(none ? [{ value: '-', label: `Not written (${none.n})` }] : [])];
}

const Choice = ({ id, value, onPick, all, options }) => <select id={id} value={value} onChange={(e) => onPick(e.target.value)}>
  <option value="">{all}</option>
  {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
  {value && !options.some((o) => o.value === value) && <option value={value}>{value}</option>}
</select>;

/** Filters by shop, address, medicine and scheme. `only` shows just some of them. */
export function FilterBar({ f, only = KEYS }) {
  const { data } = useApi('/options');
  const [open, setOpen] = useState(() => MORE.some((k) => f.values[k]));
  const shops = data?.shops ?? [];
  const cities = useMemo(() => places(shops, 'city'), [data]);
  const areas = useMemo(() => places(shops.filter((s) => inPlace(s, { city: f.values.city })), 'area'), [data, f.values.city]);
  const shopList = useMemo(() => [{ id: '', name: 'All shops' }, ...shops.filter((s) => inPlace(s, f.values))], [data, f.values.city, f.values.area]);
  const medicines = useMemo(() => [{ id: '', name: 'All medicines' }, ...(data?.medicines ?? [])], [data]);
  if (!data) return null;
  const { values, set } = f;
  const has = (k) => only.includes(k);
  // Changing the place drops a shop or area that isn't in it.
  const setPlace = (patch) => {
    const place = { city: values.city, area: values.area, ...patch };
    if (place.area && !shops.some((s) => inPlace(s, place))) place.area = '';
    const shop = shops.find((s) => s.id === values.shop);
    set({ ...place, ...(shop && !inPlace(shop, place) ? { shop: '' } : {}) });
  };
  const shown = f.active.filter(has);
  return <div className="filters">
    {has('shop') && <Field label="Shop or customer"><Picker options={shopList} value={values.shop} onPick={(shop) => set({ shop })} placeholder="Name, area or code" /></Field>}
    {has('city') && <Field label="City"><Choice value={values.city} onPick={(city) => setPlace({ city })} all="All cities" options={cities} /></Field>}
    {has('area') && <Field label="Area"><Choice value={values.area} onPick={(area) => setPlace({ area })} all="All areas" options={areas} /></Field>}
    {open && has('medicine') && <Field label="Medicine"><Picker options={medicines} value={values.medicine} onPick={(medicine) => set({ medicine })} /></Field>}
    {open && has('scheme') && <Field label="Scheme"><Choice value={values.scheme} onPick={(scheme) => set({ scheme })} all="Any scheme" options={[...data.schemes.map((s) => ({ value: s, label: s })), { value: '-', label: 'No scheme' }]} /></Field>}
    {open && has('type') && <Field label="Sales or returns"><Choice value={values.type} onPick={(type) => set({ type })} all="Both" options={[{ value: 'sales', label: 'Sales only' }, { value: 'returns', label: 'Returns only' }]} /></Field>}
    {open && has('company') && (data.companies.length > 1 || values.company) && <Field label="Company"><Choice value={values.company} onPick={(company) => set({ company })} all="All companies" options={data.companies.map((c) => ({ value: c, label: c }))} /></Field>}
    <div className="filter-actions">
      {MORE.some(has) && <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Fewer filters' : 'More filters'}</button>}
      {shown.length > 0 && <Button kind="small" icon="close" onClick={f.clear}>Clear {count(shown.length, 'filter')}</Button>}
    </div>
  </div>;
}
