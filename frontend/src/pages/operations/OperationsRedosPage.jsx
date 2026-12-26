import { useCallback, useEffect, useState } from 'react';

import RedoRequestsSection from './RedoRequestsSection.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useTechnicians } from '../../hooks/useOperations.js';
import { cancelRedoJobRecord, fetchRedoJobs, logRedoJob, searchRemovalVehicles } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';

const TONE = { completed: 'done', cancelled: 'muted', assigned: 'active', scheduled: 'active', in_progress: 'active', unassigned: 'idle' };

/** Operations sends a technician back to an installed vehicle: free when it is our fault, charged when it is the customer's. */
function LogRedoDrawer({ onClose, onDone }) {
  const technicians = useTechnicians({ activeOnly: true });
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  const [technicianId, setTechnicianId] = useState('');
  const [fault, setFault] = useState('company');
  const [charge, setCharge] = useState('');
  const [reason, setReason] = useState('');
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

  const ready = picked && technicianId && reason.trim().length >= 3 && (fault === 'company' || Number(charge) > 0);

  async function save() {
    setBusy(true); setError('');
    try {
      await logRedoJob({ jobId: picked.jobId, technicianId, fault, reason, note, charge: fault === 'customer' ? Number(charge) : undefined });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close redo form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="log-redo-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Redo</p>
            <h2 className="drawer__title" id="log-redo-title">Log a redo</h2>
            <p className="drawer__subtitle">Choose the vehicle, say whose fault it is, then pick the technician.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); if (ready) save(); }}>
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
                  <span className="ops-mono">IMEI {vehicle.imei}</span><br />
                  {vehicle.redoLogged
                    ? <span className="ops-cell-muted">A redo is already open for this vehicle.</span>
                    : <button type="button" className="ops-link" onClick={() => setPicked(vehicle)}>Select this vehicle</button>}
                </div>
              ))}
              {!found.length && q.trim().length >= 2 ? <p className="field__hint">No vehicle with an installed device matches.</p> : null}
            </>
          ) : (
            <>
              <div className="drawer__section-label">Vehicle</div>
              <div className="panel__note">
                <strong>{picked.registration}</strong> · {picked.customerName}<br />
                <span className="ops-mono">IMEI {picked.imei}</span><br />
                <button type="button" className="ops-link" onClick={() => setPicked(null)}>Choose a different vehicle</button>
              </div>

              <div className="drawer__section-label">Whose fault is it?</div>
              <div className="redo-fault" role="radiogroup" aria-label="Whose fault">
                <label className={fault === 'company' ? 'is-on' : ''}><input type="radio" name="fault" checked={fault === 'company'} onChange={() => setFault('company')} /><strong>Our fault</strong><span>Free for the customer</span></label>
                <label className={fault === 'customer' ? 'is-on' : ''}><input type="radio" name="fault" checked={fault === 'customer'} onChange={() => setFault('customer')} /><strong>Customer’s fault</strong><span>Charged, an invoice is drafted</span></label>
              </div>
              {fault === 'customer' ? (
                <label className="field">
                  <span className="field__label">Amount to charge the customer (PKR)</span>
                  <input className="input" type="number" inputMode="decimal" min="1" value={charge} onChange={(event) => setCharge(event.target.value)} />
                </label>
              ) : null}
              <label className="field">
                <span className="field__label">What is the redo for?</span>
                <input className="input" value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} placeholder="e.g. Ignition wire came loose" />
              </label>

              <div className="drawer__section-label">Technician</div>
              <label className="field">
                <span className="field__label">Who will do it</span>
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
            <button type="submit" className="btn btn--primary" disabled={busy || !ready}>{busy ? 'Saving…' : 'Assign redo'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function OperationsRedosPage() {
  useDocumentTitle('Redos');
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });
  const [logging, setLogging] = useState(false);

  const load = useCallback(() => {
    fetchRedoJobs()
      .then((payload) => setState({ status: 'ready', rows: payload.data ?? [], error: null }))
      .catch((error) => setState({ status: 'error', rows: [], error: error.message }));
  }, []);
  useEffect(load, [load]);

  async function cancel(row) {
    try { await cancelRedoJobRecord(row.id); load(); } catch (error) { setState((current) => ({ ...current, error: error.message })); }
  }

  return (
    <>
      <div className="inventory-toolbar">
        <p>A redo sends a technician back to a vehicle that already has a device. If it is our fault it is free; if it is the customer’s, an invoice for the charge is drafted. The technician is paid the redo rate either way.</p>
        <div className="inventory-toolbar__actions">
          <button type="button" className="btn btn--primary btn--small" onClick={() => setLogging(true)}>Log a redo</button>
        </div>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.status === 'loading' ? <p className="data-state" role="status">Loading redos…</p> : null}
      {state.status === 'ready' && !state.rows.length ? (
        <div className="app-empty"><h2>No redos logged yet</h2><p>Use “Log a redo” to send a technician back to a vehicle.</p></div>
      ) : null}
      {state.rows.length ? (
        <div className="ops-table__scroll">
          <div className="ops-table ops-table--removals">
            <div className="ops-table__head"><span>Vehicle</span><span>Reason</span><span>Technician</span><span>Status</span><span>Logged</span><span>Actions</span></div>
            {state.rows.map((row) => (
              <div className="ops-table__row" key={row.id}>
                <span className="ops-cell-stack"><strong>{row.registration}</strong><small>{row.customerName}</small></span>
                <span className="ops-cell-stack"><span>{row.reason}</span><small>{row.fault === 'customer' ? `Customer’s fault · charged ${formatMoney(row.charge)}` : 'Our fault · free'}</small>{row.workDone ? <small>Done: {row.workDone}</small> : null}</span>
                <span>{row.technician?.name ?? '—'}</span>
                <span className="ops-cell-stack"><span className="ops-status" data-tone={TONE[row.status] ?? 'idle'}>{row.statusLabel}</span>{row.completedAt ? <small>{formatDateTime(row.completedAt)}</small> : null}</span>
                <span className="ops-cell-muted">{formatDateTime(row.loggedAt)}</span>
                <span className="ops-row-action">{['completed', 'cancelled'].includes(row.status) ? null : <button type="button" className="ops-link" onClick={() => cancel(row)}>Cancel</button>}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      <RedoRequestsSection />
      {logging ? <LogRedoDrawer onClose={() => setLogging(false)} onDone={() => { setLogging(false); load(); }} /> : null}
    </>
  );
}
