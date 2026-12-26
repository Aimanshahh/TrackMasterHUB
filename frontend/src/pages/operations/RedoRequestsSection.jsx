import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';

import RedoReportView from '../../components/redo/RedoReportView.jsx';
import { useTechnicians } from '../../hooks/useOperations.js';
import { cancelRedoRequest, fetchRedoRequest, fetchRedoRequests, reviewRedoRequest, scheduleRedoRequest } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

const FILTERS = [
  ['', 'All'], ['pending_scheduling', 'Pending scheduling'], ['scheduled', 'Scheduled'], ['technician_assigned', 'Technician assigned'],
  ['in_progress', 'In progress'], ['completed', 'Completed'], ['requires_further_visit', 'Requires further visit'],
  ['unable_to_resolve', 'Unable to resolve'], ['cancelled', 'Cancelled'],
];
const REVIEWABLE = ['completed', 'unable_to_resolve', 'requires_further_visit'];
const DECISIONS = [
  ['close', 'Close the complaint (resolved)'], ['schedule_again', 'Schedule another REDO'],
  ['request_work', 'Ask the technician for more work'], ['escalate', 'Escalate to a manager'],
];

function toLocalParts(iso) {
  if (!iso) return { date: '', time: '' };
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, time: `${pad(d.getHours())}:${pad(d.getMinutes())}` };
}

function RequestDrawer({ id, onClose, onChanged }) {
  const technicians = useTechnicians({ activeOnly: true });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sched, setSched] = useState({ date: '', time: '', technicianId: '', remarks: '' });
  const [cancelRemarks, setCancelRemarks] = useState('');
  const [review, setReview] = useState({ decision: 'close', remarks: '' });

  const load = useCallback(() => {
    fetchRedoRequest(id).then((payload) => {
      const row = payload.data;
      setData(row);
      const parts = toLocalParts(row.scheduledAt);
      setSched({ ...parts, technicianId: row.technician?.id ?? '', remarks: '' });
    }).catch((err) => setError(err.message));
  }, [id]);
  useEffect(load, [load]);

  async function act(work) {
    setBusy(true); setError('');
    try { await work(); load(); onChanged(); setCancelRemarks(''); setReview({ decision: 'close', remarks: '' }); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  const schedule = (event) => {
    event.preventDefault();
    return act(() => scheduleRedoRequest(id, { scheduledAt: new Date(`${sched.date}T${sched.time}`).toISOString(), technicianId: sched.technicianId, remarks: sched.remarks }));
  };

  const open = data && ['pending_scheduling', 'scheduled'].includes(data.stage);

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close REDO request" />
      <section className="drawer" role="dialog" aria-modal="true">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{data?.reference} · {data?.complaintReference}</p>
            <h2 className="drawer__title">{data ? `${data.registration} · ${data.customerName}` : 'REDO request'}</h2>
            <p className="drawer__subtitle">{data?.stageLabel}</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <div className="drawer__form">
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {!data ? <p className="data-state">Loading…</p> : (
            <>
              <dl className="tech-facts">
                <div><dt>Customer</dt><dd>{data.customerName} · {data.phone}</dd></div>
                <div><dt>Vehicle</dt><dd>{data.registration}{data.vehicleLabel ? ` · ${data.vehicleLabel}` : ''}</dd></div>
                <div><dt>Complaint</dt><dd>{data.complaint}</dd></div>
                <div><dt>REDO reason</dt><dd>{data.reason} ({data.fault === 'customer' ? 'customer’s fault, charged' : 'our fault, free'})</dd></div>
                <div><dt>Pushed</dt><dd>{formatDateTime(data.pushedAt)} by {data.pushedByName}</dd></div>
                <div><dt>Technician</dt><dd>{data.technician?.name ?? 'Not assigned'}</dd></div>
                <div><dt>Scheduled</dt><dd>{data.scheduledAt ? formatDateTime(data.scheduledAt) : 'Not scheduled'}</dd></div>
                {data.cancelRemarks ? <div><dt>Cancelled because</dt><dd>{data.cancelRemarks}</dd></div> : null}
                <div><dt>Device / SIM</dt><dd>{data.deviceImei || '—'} / {data.simNumber || '—'}</dd></div>
              </dl>

              {open ? (
                <form onSubmit={schedule}>
                  <div className="drawer__section-label">{data.stage === 'scheduled' ? 'Reschedule or change technician' : 'Schedule the inspection'}</div>
                  <div className="field-grid">
                    <label className="field"><span className="field__label">Date <i>Required</i></span><input className="input" type="date" required value={sched.date} onChange={(e) => setSched((c) => ({ ...c, date: e.target.value }))} /></label>
                    <label className="field"><span className="field__label">Time <i>Required</i></span><input className="input" type="time" required value={sched.time} onChange={(e) => setSched((c) => ({ ...c, time: e.target.value }))} /></label>
                  </div>
                  <label className="field"><span className="field__label">Technician <i>Required</i></span>
                    <select className="input" required value={sched.technicianId} onChange={(e) => setSched((c) => ({ ...c, technicianId: e.target.value }))}>
                      <option value="">Choose a technician</option>
                      {technicians.rows.map((t) => <option key={t.id} value={t.id}>{t.name}{t.station ? ` · ${t.station}` : ''}</option>)}
                    </select>
                  </label>
                  <label className="field"><span className="field__label">Remarks</span><input className="input" maxLength={500} value={sched.remarks} onChange={(e) => setSched((c) => ({ ...c, remarks: e.target.value }))} /></label>
                  <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Saving…' : data.stage === 'scheduled' ? 'Save changes' : 'Schedule'}</button>

                  <div className="drawer__section-label">Cancel this REDO</div>
                  <label className="field"><span className="field__label">Reason <i>Required</i></span><input className="input" maxLength={500} value={cancelRemarks} onChange={(e) => setCancelRemarks(e.target.value)} /></label>
                  <button type="button" className="btn btn--outline" disabled={busy || cancelRemarks.trim().length < 5} onClick={() => act(() => cancelRedoRequest(id, { remarks: cancelRemarks }))}>Cancel REDO</button>
                </form>
              ) : null}

              {REVIEWABLE.includes(data.stage) ? (
                <>
                  <div className="drawer__section-label">Technician report</div>
                  <RedoReportView report={data.report} photos={data.photos} />
                  {!data.review || data.review.decision === 'escalate' ? (
                    <form onSubmit={(e) => { e.preventDefault(); act(() => reviewRedoRequest(id, review)); }}>
                      <div className="drawer__section-label">Your decision</div>
                      <label className="field"><span className="field__label">What next?</span>
                        <select className="input" value={review.decision} onChange={(e) => setReview((c) => ({ ...c, decision: e.target.value }))}>
                          {DECISIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                      <label className="field"><span className="field__label">Remarks <i>Required</i></span><textarea className="input input--area" rows={2} minLength={5} maxLength={1000} required value={review.remarks} onChange={(e) => setReview((c) => ({ ...c, remarks: e.target.value }))} /></label>
                      <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Saving…' : 'Save decision'}</button>
                    </form>
                  ) : null}
                  {data.review ? <p className="panel__note">Reviewed by {data.review.byName}: {DECISIONS.find(([v]) => v === data.review.decision)?.[1]} — {data.review.remarks}</p> : null}
                </>
              ) : null}

              {data.scheduleHistory.length ? (
                <div className="ops-timeline">
                  <p className="drawer__section-label">Schedule history</p>
                  <ul>{[...data.scheduleHistory].reverse().map((e, i) => (
                    <li key={`${e.at}-${i}`}><span className="ops-timeline__mark" aria-hidden="true" /><div><strong>{e.kind === 'technician' ? 'Technician changed' : 'Schedule'}</strong><p>{e.from ? `${e.from} → ` : ''}{e.to}{e.reason ? ` · ${e.reason}` : ''}</p><p>{e.byName}</p></div><time>{formatDateTime(e.at)}</time></li>
                  ))}</ul>
                </div>
              ) : null}
            </>
          )}
          <footer className="drawer__foot"><button type="button" className="btn btn--outline" onClick={onClose}>Close</button></footer>
        </div>
      </section>
    </div>
  );
}

/** REDO / physical inspection requests that began as customer complaints. */
export default function RedoRequestsSection() {
  const [params, setParams] = useSearchParams();
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [state, setState] = useState({ rows: [], counts: {}, error: '', loading: true });
  const openId = params.get('open');

  const load = useCallback(() => {
    const query = filter === 'technician_assigned' ? { technicianAssigned: 'true' } : { stage: filter };
    fetchRedoRequests({ ...query, q }).then((payload) => setState({ rows: payload.data ?? [], counts: payload.meta?.counts ?? {}, error: '', loading: false }))
      .catch((err) => setState((c) => ({ ...c, error: err.message, loading: false })));
  }, [filter, q]);
  useEffect(() => { const t = setTimeout(load, 200); return () => clearTimeout(t); }, [load]);

  const select = (id) => setParams(id ? { open: id } : {}, { replace: true });

  return (
    <section className="panel ops-panel">
      <div className="panel__head">
        <div><h2 className="panel__title">Complaint REDO requests</h2><p className="panel__meta">Vehicles pushed from complaints for a physical inspection.</p></div>
      </div>
      <div className="ops-toolbar">
        <input aria-label="Search REDO requests" placeholder="Search customer, vehicle or phone…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label><span>Show</span>
          <select value={filter} onChange={(e) => setFilter(e.target.value)}>
            {FILTERS.map(([value, label]) => <option key={value} value={value}>{label}{value && state.counts[value] !== undefined ? ` (${state.counts[value]})` : ''}</option>)}
          </select>
        </label>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.loading ? <p className="data-state" role="status">Loading…</p> : null}
      {!state.loading && !state.rows.length ? <p className="field__hint">No REDO requests here.</p> : null}
      {state.rows.length ? (
        <div className="ops-table__scroll">
          <div className="ops-table ops-table--removals">
            <div className="ops-table__head"><span>Customer / vehicle</span><span>Complaint / REDO reason</span><span>Status</span><span>Technician</span><span>Scheduled</span><span>Pushed</span></div>
            {state.rows.map((row) => (
              <div className="ops-table__row" key={row.id}>
                <span className="ops-cell-stack"><button type="button" className="ops-link" onClick={() => select(row.id)}><strong>{row.registration}</strong></button><small>{row.customerName} · {row.phone}</small></span>
                <span className="ops-cell-stack"><span>{row.complaintReference} {row.complaint}</span><small>{row.reason}</small></span>
                <span>{row.stageLabel}</span>
                <span>{row.technician?.name ?? '—'}</span>
                <span className="ops-cell-muted">{row.scheduledAt ? formatDateTime(row.scheduledAt) : '—'}</span>
                <span className="ops-cell-muted">{formatDateTime(row.pushedAt)}</span>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {openId ? <RequestDrawer id={openId} onClose={() => select('')} onChanged={load} /> : null}
    </section>
  );
}
