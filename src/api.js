import { useCallback, useEffect, useRef, useState } from 'react';

const listeners = new Set();
/** Tells every screen on show to fetch again, after something was saved. */
export const refresh = () => listeners.forEach((fn) => fn());

async function request(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body && JSON.stringify(body) });
  } catch { throw new Error('Can’t reach the server. Check your internet connection, then try again.'); }
  const data = await res.json().catch(() => ({ error: 'The server sent an answer this page can’t read.' }));
  if (res.status === 401 && path !== '/login') window.dispatchEvent(new Event('signed-out'));
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong.');
  return data;
}
export const get = (path) => request('GET', path);
const change = (method) => async (path, body, { quiet } = {}) => { const r = await request(method, path, body); if (!quiet) refresh(); return r; };
export const post = change('POST'), put = change('PUT'), patch = change('PATCH'), del = change('DELETE');

/** Loads a path and keeps it current. Old data stays on screen while new data loads; answers that arrive late are dropped. */
export function useApi(path) {
  const [state, setState] = useState({ data: null, error: null, path: null });
  const latest = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const turn = ++latest.current;
    try { const data = await get(path); if (turn === latest.current) setState({ data, error: null, path }); }
    catch (e) { if (turn === latest.current) setState((s) => ({ ...s, error: e.message, path })); }
  }, [path]);
  useEffect(() => { load(); listeners.add(load); return () => { listeners.delete(load); latest.current++; }; }, [load]);
  return { ...state, loading: state.path !== path };
}

export const download = (path) => { const a = document.createElement('a'); a.href = `/api${path}`; a.download = ''; a.click(); };
