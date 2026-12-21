import { useEffect, useState } from 'react';

import { applyPortalLogins, autoPortalLogins, fetchPortalLogins } from '../../lib/api.js';

/**
 * Each customer's app login as the Hub has it, next to the login the tracking portal shows for the same devices
 * (matched by IMEI). Changes are ticked ready; untick any you do not want, then apply.
 */
export default function PortalLoginsDrawer({ onClose, onDone }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [picked, setPicked] = useState(new Set());
  const [choice, setChoice] = useState({});
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);
  const [auto, setAuto] = useState(null);

  useEffect(() => {
    /* Clear cases are applied straight away; only the unclear ones are left to choose. */
    autoPortalLogins()
      .then((done) => { setAuto(done.data); return fetchPortalLogins(); })
      .then((payload) => {
        setState({ status: 'ready', data: payload.data, error: null });
        setPicked(new Set(payload.data.rows.filter((row) => !row.several).map((row) => row.customerId)));
        setChoice(Object.fromEntries(payload.data.rows.map((row) => [row.customerId, row.proposed])));
      })
      .catch((error) => setState({ status: 'error', data: null, error: error.message }));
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
      const payload = await applyPortalLogins([...picked].map((customerId) => ({ customerId, login: choice[customerId] })));
      setResult(payload.data);
      onDone?.();
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setRunning(false);
    }
  }

  const data = state.data;
  return (
    <div className="drawer-root" role="dialog" aria-modal="true" aria-label="Match customer logins">
      <button type="button" className="drawer-backdrop" aria-label="Close" onClick={onClose} />
      <aside className="drawer drawer--wide">
        <header className="drawer__head">
          <div>
            <h2>Customer logins from the portal</h2>
            <p>The login each customer's vehicles have on the tracking portal, matched by device IMEI. The portal owner and shared accounts are ignored. Passwords are not shown by the portal and are not changed.</p>
          </div>
          <button type="button" className="btn btn--outline btn--small" onClick={onClose}>Close</button>
        </header>
        <div className="drawer__body">
          {state.status === 'loading' ? <p className="data-state" role="status">Reading the portal and updating logins…</p> : null}
          {auto ? <p className="panel__note"><strong>{auto.updated}</strong> customer logins were updated from the portal automatically{auto.unclear ? `. ${auto.unclear} need a choice below.` : '. Nothing else needs a choice.'} This also runs by itself every hour.</p> : null}
          {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}
          {result ? (
            <div className="shezz-result">
              <h3>Done</h3>
              <ul>
                <li><strong>{result.updated}</strong> customer logins updated</li>
                {result.skipped ? <li>{result.skipped} skipped because the portal no longer shows that login</li> : null}
              </ul>
            </div>
          ) : null}
          {data && !result ? (
            <>
              <p className="panel__note">
                {data.totals.customers} customers checked · {data.totals.same} already match · <strong>{data.totals.changes} would change</strong>
                {data.totals.notOnPortal ? ` · ${data.totals.notOnPortal} not found on the portal` : ''}
                {data.totals.noLogin ? ` · ${data.totals.noLogin} on the portal with no customer login` : ''}
              </p>
              {data.rows.length === 0 ? <p className="panel__note">Every customer's login already matches the portal.</p> : (
                <div className="ledger-wrap">
                  <table className="ledger">
                    <thead><tr><th>Update?</th><th>Customer</th><th>Login in the Hub</th><th>Login on the portal</th><th>Vehicles</th></tr></thead>
                    <tbody>
                      {data.rows.map((row) => (
                        <tr key={row.customerId}>
                          <td><input type="checkbox" aria-label={`Update ${row.name}`} checked={picked.has(row.customerId)} onChange={() => toggle(row.customerId)} /></td>
                          <td><strong>{row.name}</strong></td>
                          <td>{row.current || <em>none</em>}</td>
                          <td>
                            {row.options.length > 1 ? (
                              <select className="input" value={choice[row.customerId]} onChange={(event) => setChoice((current) => ({ ...current, [row.customerId]: event.target.value }))}>
                                {row.options.map((option) => <option key={option} value={option}>{option}</option>)}
                              </select>
                            ) : row.proposed}
                            {row.several ? <div className="ledger__sub" style={{ color: 'var(--danger, #c62828)' }}>Several logins on the portal: choose one</div> : null}
                          </td>
                          <td>{row.vehicles.map((vehicle) => vehicle.vrn || vehicle.imei).join(', ')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : null}
        </div>
        {data && !result && data.rows.length > 0 ? (
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline btn--small" onClick={onClose} disabled={running}>Cancel</button>
            <button type="button" className="btn btn--primary btn--small" onClick={run} disabled={running || picked.size === 0}>
              {running ? 'Updating…' : `Update ${picked.size} login${picked.size === 1 ? '' : 's'}`}
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
