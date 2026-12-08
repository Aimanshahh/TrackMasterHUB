import { useCallback, useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useTechnicians } from '../../hooks/useOperations.js';
import { useAuth } from '../../context/auth.js';
import { undoRemovalJobRecord, cancelRemovalJobRecord, fetchRemovalJobs, logRemovalJob, searchRemovalVehicles } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

const TONE = { completed: 'done', cancelled: 'muted', assigned: 'active', scheduled: 'active', in_progress: 'active', unassigned: 'idle' };

/** Operations logs a removal: pick the vehicle, give it to a technician. The technician confirms on site. */
function LogRemovalDrawer({ onClose, onDone }) {
  const technicians = useTechnicians({ activeOnly: true });
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  const [technicianId, setTechnicianId] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (picked || q.trim().length < 2) { setFound([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchRemovalVehicles(q.trim(), { signal: controller.signal })
        .then((payload) => setFound(payload.data ?? []))
        .catch((err) => { if (err.name !== 'AbortError') setError(err.message); });
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [q, picked]);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  async function save() {
    setBusy(true); setError('');
    try {
      await logRemovalJob({ jobId: picked.jobId, technicianId, note });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close removal form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="log-removal-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Device removal</p>
            <h2 className="drawer__title" id="log-removal-title">Log a removal</h2>
            <p className="drawer__subtitle">Choose the vehicle, then the technician who will take the device off.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); if (picked && technicianId) save(); }}>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {!picked ? (
            <>
              <div className="drawer__section-label">Vehicle</div>
              <label className="field">
                <span className="field__label">Registration, customer, phone or IMEI</span>
                <input className="input" value={q} onChange={(event) => setQ(event.target.value)} placeholder="e.g. ABC-123" autoFocus />
              </label>
              {found.map((vehicle) => (
                <div className="panel__note" key={vehicle.jobId}>
                  <strong>{vehicle.registration}</strong> · {[vehicle.vehicleLabel, vehicle.customerName].filter(Boolean).join(' · ')}<br />
                  <span className="ops-mono">IMEI {vehicle.imei}{vehicle.simNumber ? ` · SIM ${vehicle.simNumber}` : ''}</span><br />
                  {vehicle.removalLogged
                    ? <span className="ops-cell-muted">A removal is already logged for this vehicle.</span>
                    : <button type="button" className="ops-link" onClick={() => setPicked(vehicle)}>Select this vehicle</button>}
                </div>
              ))}
              {!found.length && q.trim().length >= 2 ? <p className="field__hint">No vehicle with an installed device matches. Devices already removed are not listed.</p> : null}
            </>
          ) : (
            <>
              <div className="drawer__section-label">Vehicle</div>
              <div className="panel__note">
                <strong>{picked.registration}</strong> · {picked.customerName}<br />
                <span className="ops-mono">IMEI {picked.imei}{picked.simNumber ? ` · SIM ${picked.simNumber}` : ''}</span><br />
                <button type="button" className="ops-link" onClick={() => setPicked(null)}>Choose a different vehicle</button>
              </div>
              <div className="drawer__section-label">Technician</div>
              <label className="field">
                <span className="field__label">Who will remove it</span>
                <select className="input" value={technicianId} onChange={(event) => setTechnicianId(event.target.value)}>
                  <option value="">Choose a technician</option>
                  {technicians.rows.map((technician) => <option key={technician.id} value={technician.id}>{technician.name}{technician.station ? ` · ${technician.station}` : ''}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Note for the technician (optional)</span>
                <input className="input" value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
              </label>
            </>
          )}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={busy || !picked || !technicianId}>{busy ? 'Saving…' : 'Assign removal'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function OperationsRemovalsPage() {
  useDocumentTitle('Removals');
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });
  const [logging, setLogging] = useState(false);
  const { user } = useAuth();

  const load = useCallback(() => {
    fetchRemovalJobs()
      .then((payload) => setState({ status: 'ready', rows: payload.data ?? [], error: null }))
      .catch((error) => setState({ status: 'error', rows: [], error: error.message }));
  }, []);
  useEffect(load, [load]);

  async function cancel(row) {
    try { await cancelRemovalJobRecord(row.id); load(); } catch (error) { setState((current) => ({ ...current, error: error.message })); }
  }

  async function undo(row) {
    const ok = window.confirm(`Undo this removal of ${row.registration}? The device and SIM go back on the vehicle and the removal and the technician's removal pay are deleted. The customer and the installation are not changed.`);
    if (!ok) return;
    try { await undoRemovalJobRecord(row.id); load(); } catch (error) { setState((current) => ({ ...current, error: error.message })); }
  }

  return (
    <>
      <div className="inventory-toolbar">
        <p>A removal works like an installation, without testing. Log it here and give it to a technician; once they confirm, the device goes into their stock and they are paid the removal rate.</p>
        <div className="inventory-toolbar__actions">
          <button type="button" className="btn btn--primary btn--small" onClick={() => setLogging(true)}>Log a removal</button>
        </div>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.status === 'loading' ? <p className="data-state" role="status">Loading removals…</p> : null}
      {state.status === 'ready' && !state.rows.length ? (
        <div className="app-empty"><h2>No removals logged yet</h2><p>Use “Log a removal” to send a technician to take a device off a vehicle.</p></div>
      ) : null}
      {state.rows.length ? (
        <div className="ops-table__scroll">
          <div className="ops-table ops-table--removals">
            <div className="ops-table__head"><span>Vehicle</span><span>Device</span><span>Technician</span><span>Status</span><span>Logged</span><span>Actions</span></div>
            {state.rows.map((row) => (
              <div className="ops-table__row" key={row.id}>
                <span className="ops-cell-stack"><strong>{row.registration}</strong><small>{row.customerName}</small></span>
                <span className="ops-cell-stack"><span className="ops-mono">{row.imei || '—'}</span><small>{row.simNumber ? `SIM ${row.simNumber}` : 'No SIM recorded'}</small></span>
                <span>{row.technician?.name ?? '—'}</span>
                <span className="ops-cell-stack"><span className="ops-status" data-tone={TONE[row.status] ?? 'idle'}>{row.status === 'completed' ? 'Removed, in stock' : row.statusLabel}</span>{row.completedAt ? <small>{formatDateTime(row.completedAt)}</small> : null}</span>
                <span className="ops-cell-muted">{formatDateTime(row.loggedAt)}</span>
                <span className="ops-row-action">{['completed', 'cancelled'].includes(row.status) ? null : <button type="button" className="ops-link" onClick={() => cancel(row)}>Cancel</button>}{user?.role === 'admin' && ['completed', 'cancelled'].includes(row.status) ? <button type="button" className="ops-link" onClick={() => undo(row)}>Undo removal</button> : null}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {logging ? <LogRemovalDrawer onClose={() => setLogging(false)} onDone={() => { setLogging(false); load(); }} /> : null}
    </>
  );
}
