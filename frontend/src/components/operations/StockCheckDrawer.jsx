import { useEffect, useState } from 'react';

import { applyStockCheck, fetchStockCheck } from '../../lib/api.js';

/**
 * Compares technician stock with the tracking portal. Devices the portal already shows working on a vehicle
 * are taken out of stock (marked as used on that VRN), and devices the portal has for a technician that the
 * Hub does not have are offered, to be added only when ticked.
 */
export default function StockCheckDrawer({ onClose, onDone }) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [markUsed, setMarkUsed] = useState(new Set());
  const [addExtras, setAddExtras] = useState(new Set());
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState(null);

  useEffect(() => {
    fetchStockCheck()
      .then((payload) => {
        setMarkUsed(new Set(payload.data.used.map((row) => row.deviceId)));
        setState({ status: 'ready', data: payload.data, error: null });
      })
      .catch((error) => setState({ status: 'error', data: null, error: error.message }));
  }, []);

  useEffect(() => {
    function onKey(event) { if (event.key === 'Escape') onClose(); }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const toggle = (setter, key) => setter((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  async function run() {
    setRunning(true);
    try {
      const payload = await applyStockCheck({ markUsed: [...markUsed], addExtras: [...addExtras], notFitted: (state.data?.used ?? []).map((row) => row.deviceId).filter((id) => !markUsed.has(id)) });
      setResult(payload.data);
      onDone?.();
    } catch (error) {
      setState((current) => ({ ...current, error: error.message }));
    } finally {
      setRunning(false);
    }
  }

  const data = state.data;
  const nothing = data && data.used.length === 0 && data.extras.length === 0;

  return (
    <div className="drawer-root" role="dialog" aria-modal="true" aria-label="Check stock against the portal">
      <button type="button" className="drawer-backdrop" aria-label="Close" onClick={onClose} />
      <aside className="drawer drawer--wide">
        <header className="drawer__head">
          <div>
            <h2>Check against portal</h2>
            <p>Finds devices that are already working on a vehicle, and devices the portal has that are not in the Hub yet. Nothing changes until you confirm.</p>
          </div>
          <button type="button" className="btn btn--outline btn--small" onClick={onClose}>Close</button>
        </header>
        <div className="drawer__body">
          {state.status === 'loading' ? <p className="data-state" role="status">Reading the tracking portal…</p> : null}
          {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}

          {result ? (
            <div className="shezz-result">
              <h3>Done</h3>
              <ul>
                <li><strong>{result.markedUsed}</strong> devices marked as already used on a vehicle and taken out of stock</li>
                <li><strong>{result.added}</strong> extra devices added as available stock</li>
                <li><strong>{result.addedAsUsed}</strong> extra devices added as already used on a vehicle</li>
                {result.simBound ? <li><strong>{result.simBound}</strong> SIM numbers paired with their device</li> : null}
                {result.testNamesRemembered ? <li><strong>{result.testNamesRemembered}</strong> unticked names remembered as test names; they will not be treated as vehicles again</li> : null}
                {result.skipped ? <li>{result.skipped} skipped because the portal reading changed</li> : null}
              </ul>
            </div>
          ) : null}

          {data && !result ? (
            <>
              {data.error ? <p className="form-alert" role="alert">The technician-stock portal could not be read: {data.error}</p> : null}
              {!data.configured ? <p className="panel__note">The technician-stock portal is not set up on this server, so extra devices cannot be found.</p> : null}

              {data.technicians.length ? (
                <div className="ledger-wrap">
                  <table className="ledger ledger--stack">
                    <thead><tr><th>Technician</th><th>On the portal</th><th>Already in the Hub</th><th>Not in the Hub</th></tr></thead>
                    <tbody>
                      {data.technicians.map((row) => (
                        <tr key={row.technicianId}><td data-label="Technician"><strong>{row.technician}</strong></td><td data-label="On the portal">{row.portal}</td><td data-label="Already in the Hub">{row.inHub}</td><td data-label="Not in the Hub">{row.extra}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}

              {data.unmatched.length ? <p className="panel__note">Portal names not matched to a technician here (skipped): {data.unmatched.map((u) => `${u.title} (${u.devices})`).join(', ')}.</p> : null}
              {nothing ? <p className="panel__note">Everything agrees with the portal. Nothing to change.</p> : null}

              {data.used.length ? (
                <>
                  <h3>Already working on a vehicle ({data.used.length})</h3>
                  <p className="panel__note">The Hub still counts these as technician stock, but the portal shows them on a customer vehicle. Ticked devices are marked as used on that vehicle and removed from stock.</p>
                  <div className="ledger-wrap">
                    <table className="ledger ledger--stack">
                      <thead><tr><th /><th>IMEI</th><th>Technician</th><th>Vehicle (VRN)</th></tr></thead>
                      <tbody>
                        {data.used.map((row) => (
                          <tr key={row.deviceId}>
                            <td><input type="checkbox" aria-label={`Mark ${row.imei} as used`} checked={markUsed.has(row.deviceId)} onChange={() => toggle(setMarkUsed, row.deviceId)} /></td>
                            <td data-label="IMEI">{row.imei}</td><td data-label="Technician">{row.technician}</td><td data-label="Vehicle (VRN)"><strong>{row.vrn}</strong></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}

              {data.extras.length ? (
                <>
                  <h3>On the portal but not in the Hub ({data.extras.length})</h3>
                  <p className="panel__note">Are these devices also available? Tick the ones to add. Devices already working on a vehicle are added as used, the rest as available stock for that technician.</p>
                  <p><button type="button" className="btn btn--outline btn--small" onClick={() => setAddExtras(new Set(data.extras.map((row) => row.imei)))}>Tick all</button> <button type="button" className="btn btn--outline btn--small" onClick={() => setAddExtras(new Set())}>Untick all</button></p>
                  <div className="ledger-wrap">
                    <table className="ledger ledger--stack">
                      <thead><tr><th /><th>IMEI</th><th>Technician</th><th>On the portal as</th><th>State</th></tr></thead>
                      <tbody>
                        {data.extras.map((row) => (
                          <tr key={row.imei}>
                            <td><input type="checkbox" aria-label={`Add ${row.imei}`} checked={addExtras.has(row.imei)} onChange={() => toggle(setAddExtras, row.imei)} /></td>
                            <td data-label="IMEI">{row.imei}</td><td data-label="Technician">{row.technician}</td><td data-label="On the portal as">{row.name || '—'}</td>
                            <td data-label="State">{row.usedVrn ? `Already used on ${row.usedVrn}` : 'Available'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : null}
            </>
          ) : null}
        </div>
        {data && !result && !nothing ? (
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={running}>Cancel</button>
            <button type="button" className="btn btn--primary" onClick={run} disabled={running || (markUsed.size === 0 && addExtras.size === 0 && !(state.data?.used?.length))}>
              {running ? 'Applying…' : `Apply (${markUsed.size} used, ${addExtras.size} to add)`}
            </button>
          </footer>
        ) : null}
      </aside>
    </div>
  );
}
