const inr = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const inr2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const sign = (n) => (n < 0 ? '−' : '');

export const rupees = (n) => (n == null ? '–' : `${sign(n)}₹${inr.format(Math.abs(n))}`);
export const paise = (n) => (n == null ? '–' : `${sign(n)}₹${inr2.format(Math.abs(n))}`);
/** Short form for tiles and axes: ₹4.2 lakh reads as ₹4.2L. */
export function short(n) {
  const a = Math.abs(n ?? 0);
  if (a >= 1e7) return `${sign(n)}₹${num.format(+(a / 1e7).toFixed(2))}Cr`;
  if (a >= 1e5) return `${sign(n)}₹${num.format(+(a / 1e5).toFixed(2))}L`;
  return rupees(n ?? 0);
}
export const number = (n) => (n == null ? '–' : num.format(n));
export const percent = (n) => (n == null ? '–' : `${Math.round(n)}%`);
export const count = (n, one, many = `${one}s`) => `${number(n)} ${n === 1 ? one : many}`;

const MONTH_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const date = (s) => (s ? `${Number(s.slice(8, 10))} ${MONTH[s.slice(5, 7) - 1]} ${s.slice(0, 4)}` : '–');
/** A saved timestamp, in the viewer's own time. */
export const when = (iso) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
export const month = (s) => `${MONTH[s.slice(5, 7) - 1]} ${s.slice(2, 4)}`;

/** The periods people ask for. India's financial year runs April to March. */
export function periods(today) {
  const y = +today.slice(0, 4), m = +today.slice(5, 7);
  const last = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-${String(new Date(Date.UTC(yy, mm, 0)).getUTCDate()).padStart(2, '0')}`;
  const first = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`;
  const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
  const fy = m >= 4 ? y : y - 1;
  return [
    { key: 'month', label: 'This month', from: first(y, m), to: last(y, m) },
    { key: 'last', label: 'Last month', from: first(py, pm), to: last(py, pm) },
    { key: 'fy', label: `This year (Apr ${fy} – Mar ${fy + 1})`, from: `${fy}-04-01`, to: `${fy + 1}-03-31` },
    { key: 'pfy', label: `Last year (Apr ${fy - 1} – Mar ${fy})`, from: `${fy - 1}-04-01`, to: `${fy}-03-31` },
    { key: 'all', label: 'All time', from: '', to: '' },
    { key: 'custom', label: 'Choose dates', from: first(y, m), to: today },
    // Each of the last 24 months by name, so looking back is one click.
    ...Array.from({ length: 24 }, (_, i) => {
      const yy = y - Math.floor((12 - m + i) / 12), mm = ((m - 1 - i) % 12 + 12) % 12 + 1;
      return { key: `m:${yy}-${String(mm).padStart(2, '0')}`, group: 'month', label: `${MONTH_LONG[mm - 1]} ${yy}`, from: first(yy, mm), to: last(yy, mm) };
    }),
  ];
}
