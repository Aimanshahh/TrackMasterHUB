import { useEffect, useState } from 'react';

import { fetchFittedDevices, sendDevicesBackToStock } from '../../lib/api.js';

/**
 * Every device marked "used on" a vehicle outside the Hub. Tick the ones that are only portal test names and send
 * them back to their technician's stock; the names are remembered so they are never tagged as vehicles again.
 */
export default function FittedReviewDrawer({ onClose, onDone }) {
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });
  const [picked, setPicked] = useState(new Set());
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    fetchFittedDevices()
      .then((payload) => setState({ status: 'ready', rows: payload.data, error: null }))
      .catch((error) => setState({ status: 'error', rows: [], error: error.message }));
  }, []);

  useEffect(() => {
    function onKey(event) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggle = (id) => setPicked((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  async function run() {
    setRunning(true);
    try {
      const payload = await sendDevicesBackToStock([...picked], true);
      setResult(payload.data);
      onDone?.();
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="drawer-root" role="dialog" aria-modal="true" aria-label="Review fitted devices">
      <button type="button" className="drawer-backdrop" aria-label="Close" onClick={onClose} />
      <aside className="drawer drawer--wide">
        <header className="drawer__head">
          <div>
            <h2>Review fitted devices</h2>
            <p>Devices marked as used on a vehicle outside the Hub. Tick the ones that are only a test name (like MAHAD2 or SKORANGIMIC) to send them back to the technician's stock.</p>
          </div>
          <button type="button" className="btn btn--outline btn--small" onClick={onClose}>Close</button>
        </header>
        <div className="drawer__body">
          {state.status === 'loading' ? <p className="data-state" role="status">Loading…</p> : null}
          {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}
          {result ? (
            <div className="shezz-result">
              <h3>Done</h3>
              <ul>
                <li><strong>{result.moved}</strong> devices sent back to stock</li>
                {result.rememberedNames ? <li><strong>{result.rememberedNames}</strong> names remembered as test names</li> : null}
                {result.skipped ? <li>{result.skipped} skipped because they changed meanwhile</li> : null}
              </ul>
            </div>
          ) : null}
          {state.status === 'ready' && !result ? (
            state.rows.length === 0 ? <p className="panel__note">No devices are marked as used on a vehicle outside the Hub.</p> : (
              <div className="ledger-wrap">
                <table className="ledger">
                  <thead><tr><th>Test name?</th><th>Device</th><th>Used on</th><th>Technician</th></tr></thead>
                  <tbody>
                    {state.rows.map((row) => (
                      <tr key={row.id}>
                        <td><input type="checkbox" aria-label={`${row.imei} is only a test name`} checked={picked.has(row.id)} onChange={() => toggle(row.id)} /></td>
                        <td className="ops-mono">{row.imei}</td>
                        <td><strong>{row.vrn}</strong></td>
                        <td>{row.technician || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}
        </div>
        {state.status === 'ready' && !result && state.rows.length > 0 ? (
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline btn--small" onClick={onClose} disabled={running}>Cancel</button>
            <button type="button" className="btn btn--primary btn--small" onClick={run} disabled={running || picked.size === 0}>
              {running ? 'Moving…' : `Send ${picked.size} back to stock`}
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
