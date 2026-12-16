import { useCallback, useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useTechnicians } from '../../hooks/useOperations.js';
import { cancelTransferJobRecord, fetchTransferJobs, logTransferJob, markTransferDoneRecord, searchRemovalVehicles } from '../../lib/api.js';
import { formatDateTime, formatMoney } from '../../lib/format.js';

const today = () => new Date().toISOString().slice(0, 10);
const TONE = { completed: 'done', cancelled: 'muted', assigned: 'active', scheduled: 'active', in_progress: 'active', unassigned: 'idle' };

/** Pick the vehicle the device is on now, say which vehicle it is moving to, and give the job to a technician. */
function LogTransferDrawer({ onClose, onDone }) {
  const technicians = useTechnicians({ activeOnly: true });
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [picked, setPicked] = useState(null);
  const [form, setForm] = useState({ registration: '', label: '', technicianId: '', fee: '', note: '', alreadyDone: false, doneOn: today() });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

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
      await logTransferJob({ jobId: picked.jobId, ...form });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const ready = picked && form.registration.trim() && form.technicianId;

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close transfer form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="log-transfer-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Removal transfer</p>
            <h2 className="drawer__title" id="log-transfer-title">Move a device to another vehicle</h2>
            <p className="drawer__subtitle">The same device and SIM come off the old vehicle and go onto the new one. They do not return to stock.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); if (ready) save(); }}>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {!picked ? (
            <>
              <div className="drawer__section-label">1. Vehicle it is on now</div>
              <label className="field">
                <span className="field__label">Registration, customer, phone or IMEI</span>
                <input className="input" value={q} onChange={(event) => setQ(event.target.value)} placeholder="e.g. ABC-123" autoFocus />
              </label>
              {found.map((vehicle) => (
                <div className="panel__note" key={vehicle.jobId}>
                  <strong>{vehicle.registration}</strong> · {[vehicle.vehicleLabel, vehicle.customerName].filter(Boolean).join(' · ')}<br />
                  <span className="ops-mono">IMEI {vehicle.imei}{vehicle.simNumber ? ` · SIM ${vehicle.simNumber}` : ''}</span><br />
                  {vehicle.removalLogged
                    ? <span className="ops-cell-muted">A removal, redo or transfer is already open for this vehicle.</span>
                    : <button type="button" className="ops-link" onClick={() => setPicked(vehicle)}>Select this vehicle</button>}
                </div>
              ))}
              {!found.length && q.trim().length >= 2 ? <p className="field__hint">No vehicle with an installed device matches.</p> : null}
            </>
          ) : (
            <>
              <div className="drawer__section-label">1. Vehicle it is on now</div>
              <div className="panel__note">
                <strong>{picked.registration}</strong> · {picked.customerName}<br />
                <span className="ops-mono">IMEI {picked.imei}{picked.simNumber ? ` · SIM ${picked.simNumber}` : ''}</span><br />
                <button type="button" className="ops-link" onClick={() => setPicked(null)}>Choose a different vehicle</button>
              </div>
              <div className="drawer__section-label">2. Vehicle it is moving to</div>
              <div className="field-grid">
                <label className="field"><span className="field__label">Registration <i>Required</i></span><input className="input" value={form.registration} onChange={update('registration')} maxLength={60} autoFocus /></label>
                <label className="field"><span className="field__label">Make / model</span><input className="input" value={form.label} onChange={update('label')} maxLength={120} placeholder="e.g. Suzuki Bolan 2019" /></label>
              </div>
              <div className="drawer__section-label">3. Technician and charge</div>
              <label className="field">
                <span className="field__label">Who will do the transfer <i>Required</i></span>
                <select className="input" value={form.technicianId} onChange={update('technicianId')}>
                  <option value="">Choose a technician</option>
                  {technicians.rows.map((technician) => <option key={technician.id} value={technician.id}>{technician.name}{technician.station ? ` · ${technician.station}` : ''}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Transfer charge (optional)</span>
                <div className="money-input"><em aria-hidden="true">PKR</em><input className="input" type="number" min="0" step="1" inputMode="decimal" value={form.fee} onChange={update('fee')} placeholder="Leave empty for a free transfer" /></div>
                <span className="field__hint">A charge shows up for the Manager under installations awaiting payment once the transfer is approved.</span>
              </label>
              <label className="field">
                <span className="field__label">Note for the technician (optional)</span>
                <input className="input" value={form.note} onChange={update('note')} maxLength={500} />
              </label>
              <label className="field field--check">
                <input type="checkbox" checked={form.alreadyDone} onChange={(event) => setForm((current) => ({ ...current, alreadyDone: event.target.checked }))} />
                <span className="field__label">This transfer was already done. Record it as finished.</span>
              </label>
              {form.alreadyDone ? (
                <label className="field">
                  <span className="field__label">Date it was done</span>
                  <input className="input" type="date" max={today()} value={form.doneOn} onChange={update('doneOn')} />
                  <span className="field__hint">The transfer is closed on this date, the device is recorded as fitted on the new vehicle, and the technician's installation rate is credited. No testing steps are needed.</span>
                </label>
              ) : null}
            </>
          )}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={busy}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={busy || !ready}>{busy ? 'Saving…' : form.alreadyDone ? 'Record as done' : 'Assign transfer'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

/** Closes a transfer that was finished in the field but never went through the technician's steps. */
function MarkDoneDialog({ row, onClose, onConfirm }) {
  const [doneOn, setDoneOn] = useState(today());
  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close" />
      <section className="drawer" role="dialog" aria-modal="true" aria-label="Mark transfer as done">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Removal transfer</p>
            <h2 className="drawer__title">Mark as done</h2>
            <p className="drawer__subtitle">{row.from.registration || 'Old vehicle'} → {row.to.registration}. The device and SIM are recorded as fitted on the new vehicle, the old vehicle shows the device moved, and the technician's installation rate is credited.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={(event) => { event.preventDefault(); onConfirm(doneOn); }}>
          <label className="field">
            <span className="field__label">Date the transfer was really done</span>
            <input className="input" type="date" max={today()} value={doneOn} onChange={(event) => setDoneOn(event.target.value)} required />
          </label>
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn--primary">Mark as done</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

export default function OperationsTransfersPage() {
  useDocumentTitle('Removal transfer');
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });
  const [logging, setLogging] = useState(false);
  const [closing, setClosing] = useState(null);

  const load = useCallback(() => {
    fetchTransferJobs()
      .then((payload) => setState({ status: 'ready', rows: payload.data ?? [], error: null }))
      .catch((error) => setState({ status: 'error', rows: [], error: error.message }));
  }, []);
  useEffect(load, [load]);

  async function cancel(row) {
    if (!window.confirm(`Call off the transfer to ${row.to.registration}? The device stays on ${row.from.registration || 'the old vehicle'}.`)) return;
    try { await cancelTransferJobRecord(row.id); load(); } catch (error) { setState((current) => ({ ...current, error: error.message })); }
  }

  async function markDone(row, doneOn) {
    try { await markTransferDoneRecord(row.id, { doneOn }); setClosing(null); load(); } catch (error) { setClosing(null); setState((current) => ({ ...current, error: error.message })); }
  }

  return (
    <>
      <div className="inventory-toolbar">
        <p>When a customer moves their tracker from one vehicle to another. One job: the technician takes the device off the old vehicle, fits it on the new one and tests it. Operations then approves it like an installation.</p>
        <div className="inventory-toolbar__actions">
          <button type="button" className="btn btn--primary btn--small" onClick={() => setLogging(true)}>New transfer</button>
        </div>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.status === 'loading' ? <p className="data-state" role="status">Loading transfers…</p> : null}
      {state.status === 'ready' && !state.rows.length ? (
        <div className="app-empty"><h2>No transfers yet</h2><p>Use “New transfer” to move a customer's device to another vehicle.</p></div>
      ) : null}
      {state.rows.length ? (
        <div className="ops-table__scroll">
          <div className="ops-table ops-table--removals">
            <div className="ops-table__head"><span>Customer</span><span>From → To</span><span>Technician</span><span>Status</span><span>Logged</span><span>Actions</span></div>
            {state.rows.map((row) => (
              <div className="ops-table__row" key={row.id}>
                <span className="ops-cell-stack"><strong>{row.customerName}</strong><small>{row.fee ? `Charge ${formatMoney(row.fee)}` : 'No charge'}</small></span>
                <span className="ops-cell-stack"><strong>{row.from.registration || '—'} → {row.to.registration}</strong><small className="ops-mono">{row.imei}</small></span>
                <span>{row.technician?.name ?? '—'}</span>
                <span className="ops-cell-stack"><span className="ops-status" data-tone={TONE[row.status] ?? 'idle'}>{row.status === 'completed' ? 'Transferred' : row.statusLabel}</span>{row.completedAt ? <small>{formatDateTime(row.completedAt)}</small> : null}</span>
                <span className="ops-cell-muted">{formatDateTime(row.loggedAt)}</span>
                <span className="ops-row-action">{['unassigned', 'assigned', 'scheduled', 'in_progress'].includes(row.status) ? <button type="button" className="ops-link" onClick={() => setClosing(row)}>Mark as done</button> : null}{['unassigned', 'assigned', 'scheduled'].includes(row.status) ? <button type="button" className="ops-link" onClick={() => cancel(row)}>Cancel</button> : null}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {closing ? <MarkDoneDialog row={closing} onClose={() => setClosing(null)} onConfirm={(doneOn) => markDone(closing, doneOn)} /> : null}
      {logging ? <LogTransferDrawer onClose={() => setLogging(false)} onDone={() => { setLogging(false); load(); }} /> : null}
    </>
  );
}
