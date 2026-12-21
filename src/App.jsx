import { useEffect, useMemo, useState } from 'react';
import { NavLink, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { get, post, refresh, useApi } from './api.js';
import { periods } from './format.js';
import { BRAND } from './brand.js';
import { AppContext, Button, Hosts, Icon, ask, toast, useApp } from './ui.jsx';
import Gate from './pages/Gate.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Assign from './pages/Assign.jsx';
import { BillForm, BillPage, Bills } from './pages/Bills.jsx';
import Review from './pages/Review.jsx';
import { DoctorPage, Doctors, MedicinePage, Medicines, RepPage, Reps, ShopPage, Shops } from './pages/Records.jsx';
import Payments from './pages/Payments.jsx';
import Import from './pages/Import.jsx';
import Reports from './pages/Reports.jsx';
import Settings from './pages/Settings.jsx';
import Guide from './pages/Guide.jsx';

export default function App() {
  const [me, setMe] = useState(null);
  const check = () => get('/me').then(setMe).catch((e) => setMe({ error: e.message }));
  useEffect(() => { check(); const out = () => setMe((m) => (m?.user ? { user: null } : m)); window.addEventListener('signed-out', out); return () => window.removeEventListener('signed-out', out); }, []);
  // A demo that has timed out: drop its cookie and go back to the real sign-in.
  useEffect(() => { if (me?.demo && !me.user) post('/demo/exit', {}, { quiet: true }).finally(check); }, [me]);
  if (!me || (me.demo && !me.user)) return null;
  if (me.error) return <div className="gate"><div className="right"><p>{me.error}</p><Button onClick={check}>Try again</Button></div></div>;
  if (!me.user) return <><Gate firstRun={me.firstRun} needsCode={me.needsCode} demoAvailable={me.demoAvailable} onIn={check} /><Hosts /></>;
  return <Signed me={me} reload={check} />;
}

const NAV = [
  ['/', 'home', 'Overview'], ['/assign', 'assign', 'Assign medicines'], ['/bills', 'bill', 'Bills'], ['/decide', 'decide', 'Needs decision'], null,
  ['/doctors', 'doctor', 'Doctors'], ['/shops', 'shop', 'Shops'], ['/medicines', 'pill', 'Medicines'], ['/reps', 'rep', 'Reps'], null,
  ['/payments', 'money', 'Payments'], ['/import', 'upload', 'Import Excel'], ['/reports', 'report', 'Reports'], ['/settings', 'settings', 'Settings'], ['/guide', 'help', 'Guide'],
];

function Signed({ me, reload }) {
  const all = useMemo(() => periods(me.today), [me.today]);
  const [key, setKey] = useState(() => localStorage.getItem('period') ?? 'fy');
  const [custom, setCustom] = useState(() => JSON.parse(localStorage.getItem('custom') ?? 'null') ?? all.find((p) => p.key === 'custom'));
  const chosen = all.find((p) => p.key === key) ?? all[2];
  const period = chosen.key === 'custom' ? { ...chosen, ...custom } : chosen;
  useEffect(() => { localStorage.setItem('period', key); localStorage.setItem('custom', JSON.stringify(custom)); }, [key, custom]);
  const [open, setOpen] = useState(false);
  useEffect(() => { document.title = me.business || BRAND.name; }, [me.business]);
  const { pathname } = useLocation();
  useEffect(() => { setOpen(false); window.scrollTo(0, 0); }, [pathname]);
  const badge = useApi('/badge');
  const signOut = async () => { await post('/logout', {}, { quiet: true }).catch(() => {}); reload(); };
  const leaveDemo = async () => { await post('/demo/exit', {}, { quiet: true }).catch(() => {}); reload(); };
  const resetDemo = async () => {
    if (!(await ask({ title: 'Reset the demo?', body: 'Everything changed in the demo goes back to the original made-up data. The real account is not affected.', action: 'Reset demo' }))) return;
    try { await post('/demo/reset', {}, { quiet: true }); toast('The demo is fresh again.'); reload(); refresh(); } catch (e) { toast(e.message, 'bad'); }
  };
  return <AppContext.Provider value={{ me, period, reload }}>
    <div className="shell">
      <aside className={`side ${open ? 'open' : ''}`} aria-label="Main">
        <NavLink to="/" className="brand"><img src={BRAND.mark} width="46" height="46" alt="" /><span><b>{me.business || BRAND.name}</b><span>{BRAND.tagline}</span></span></NavLink>
        <nav>{NAV.map((n, i) => (n ? <NavLink key={n[0]} to={n[0]} end={n[0] === '/'}><Icon name={n[1]} />{n[2]}{n[0] === '/decide' && badge.data?.review > 0 && <span className="badge" aria-label={`${badge.data.review} waiting`}>{badge.data.review}</span>}</NavLink> : <hr key={i} />))}</nav>
        <footer><span title={me.demo ? 'Demo' : me.user.email}>{me.demo ? 'Demo' : me.user.name}</span><button type="button" className="ghost" onClick={me.demo ? leaveDemo : signOut} title={me.demo ? 'Leave demo' : 'Sign out'} aria-label={me.demo ? 'Leave demo' : 'Sign out'}><Icon name="exit" /></button></footer>
      </aside>
      <div>
        {me.demo && <div className="note demo"><span><b>This is the demo.</b> All names and numbers are made up, and nothing here touches the real account.</span><span className="actions"><Button kind="small" onClick={resetDemo}>Reset demo</Button><Button kind="small" onClick={leaveDemo}>Leave demo</Button></span></div>}
        <div className="top">
          <button type="button" className="ghost menu" aria-label="Open menu" onClick={() => setOpen(true)}><Icon name="menu" size={22} /></button>
          <label htmlFor="period">Showing <select id="period" value={key} onChange={(e) => setKey(e.target.value)}>{all.filter((p) => !p.group).map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}<optgroup label="A single month">{all.filter((p) => p.group === 'month').map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}</optgroup></select></label>
          {key === 'custom' && <><input type="date" aria-label="From" value={custom.from} max={custom.to} onChange={(e) => setCustom({ ...custom, from: e.target.value })} /><input type="date" aria-label="To" value={custom.to} min={custom.from} onChange={(e) => setCustom({ ...custom, to: e.target.value })} /></>}
        </div>
        <main onClick={() => open && setOpen(false)}>
          <Routes>
            <Route path="/" element={<Dashboard />} />
            <Route path="/assign" element={<Assign />} /><Route path="/assign/:id" element={<Assign />} />
            <Route path="/bills" element={<Bills />} /><Route path="/bills/new" element={<BillForm />} /><Route path="/bills/:id" element={<BillPage />} /><Route path="/bills/:id/edit" element={<BillForm />} />
            <Route path="/decide" element={<Review />} />
            <Route path="/doctors" element={<Doctors />} /><Route path="/doctors/:id" element={<DoctorPage />} />
            <Route path="/shops" element={<Shops />} /><Route path="/shops/:id" element={<ShopPage />} />
            <Route path="/medicines" element={<Medicines />} /><Route path="/medicines/:id" element={<MedicinePage />} />
            <Route path="/reps" element={<Reps />} /><Route path="/reps/:id" element={<RepPage />} />
            <Route path="/payments" element={<Payments />} /><Route path="/import" element={<Import />} /><Route path="/reports" element={<Reports />} /><Route path="/reports/:name" element={<Reports />} />
            <Route path="/settings" element={<Settings />} /><Route path="/guide" element={<Guide />} /><Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </div>
    <Hosts />
  </AppContext.Provider>;
}
export { useApp };
