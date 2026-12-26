import { useEffect, useState } from 'react';

import { Link } from 'react-router-dom';

import { COMPLAINT_CATEGORIES, COMPLAINT_MANUAL_STATUSES, COMPLAINT_STATUS_OPTIONS, PRIORITY_OPTIONS, formatDayTime } from '../../app/operations.js';
import CustomerPicker from '../customers/CustomerPicker.jsx';
import ComplaintVehicleSelect from '../customers/ComplaintVehicleSelect.jsx';
import { useAuth } from '../../context/auth.js';
import { useComplaints } from '../../hooks/useOperations.js';
import { createComplaintRecord, fetchComplaintMessages, markMessageManualRecord, pushComplaintForRedo, resolveComplaintOnline, retryMessageRecord, updateComplaintRecord } from '../../lib/api.js';
import { PriorityTag, StatusPill } from './OpsStatus.jsx';

function CreateComplaintDrawer({ onClose, onCreated }) {
  const [form, setForm] = useState({ customerId: '', jobId: '', title: '', category: 'Installation', priority: 'normal', description: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    if (!form.customerId) {
      setError('Select a customer from the search results.');
      return;
    }
    if (!form.jobId) {
      setError('Choose the vehicle this complaint is about.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await createComplaintRecord(form);
      onCreated();
      onClose();
    } catch (error_) {
      setError(error_.message ?? 'The ticket could not be created.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close ticket form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="create-complaint-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Customer care</p>
            <h2 className="drawer__title" id="create-complaint-title">Log a complaint</h2>
            <p className="drawer__subtitle">The salesperson who logs the ticket is notified when its status changes.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={submit}>
          <div className="drawer__section-label">Ticket</div>
          <label className="field">
            <span className="field__label">Customer record <i>Required</i></span>
            <CustomerPicker
              value={form.customerId}
              onChange={(customerId) => setForm((current) => ({ ...current, customerId }))}
              required
            />
          </label>

          <ComplaintVehicleSelect customerId={form.customerId} value={form.jobId} onChange={(jobId) => setForm((current) => ({ ...current, jobId }))} />

          <label className="field">
            <span className="field__label">Short title <i>Required</i></span>
            <input className="input" value={form.title} onChange={update('title')} maxLength={200} required minLength={3} placeholder="What is the issue?" />
          </label>

          <div className="field-grid">
            <label className="field">
              <span className="field__label">Category</span>
              <select className="input" value={form.category} onChange={update('category')}>
                {COMPLAINT_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Priority</span>
              <select className="input" value={form.priority} onChange={update('priority')}>
                {PRIORITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
          </div>

          <label className="field">
            <span className="field__label">Details</span>
            <textarea className="input input--area" rows={4} maxLength={3000} value={form.description} onChange={update('description')} placeholder="What the customer reported, and what has been checked so far." />
          </label>

          {error ? <p className="form-alert" role="alert">{error}</p> : null}

          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Logging…' : 'Log ticket'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}

/** Delivery record of the emails (and the WhatsApp placeholder) sent about this ticket. */
function MessagesBlock({ complaintId, canManage }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = (signal) => fetchComplaintMessages(complaintId, { signal })
    .then((payload) => setRows(payload.data.messages))
    .catch((error_) => { if (error_.name !== 'AbortError') setError(error_.message); });

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [complaintId]);

  async function act(id, fn) {
    setBusyId(id);
    setError(null);
    try { await fn(); await load(); } catch (error_) { setError(error_.message); } finally { setBusyId(null); }
  }

  const markManual = (row) => {
    const note = window.prompt('How was the customer contacted? (for example: called on the phone)');
    if (note) act(row.id, () => markMessageManualRecord(row.id, note));
  };

  if (rows === null && !error) return <p className="field__hint">Loading customer messages…</p>;

  return (
    <div className="ops-timeline">
      <p className="drawer__section-label">Messages to the customer</p>
      {rows?.length === 0 ? <p className="field__hint">Nothing has been sent about this ticket yet.</p> : (
        <ul>
          {(rows ?? []).map((row) => (
            <li key={row.id}>
              <span className="ops-timeline__mark" aria-hidden="true" />
              <div>
                <strong>{row.channelLabel}: {row.statusLabel}</strong>
                <p>{row.subject}{row.to ? ` → ${row.to}` : ''}</p>
                {row.error && row.status !== 'sent' ? <p>{row.error}</p> : null}
                {row.manualNote ? <p>Note: {row.manualNote}</p> : null}
                {canManage && ['email', 'whatsapp'].includes(row.channel) && ['failed', 'not_configured', 'skipped'].includes(row.status) ? (
                  <p>
                    <button type="button" className="btn btn--outline btn--small" disabled={busyId === row.id} onClick={() => act(row.id, () => retryMessageRecord(row.id))}>{row.channel === 'whatsapp' ? 'Send again' : 'Retry email'}</button>{' '}
                    <button type="button" className="btn btn--outline btn--small" disabled={busyId === row.id} onClick={() => markManual(row)}>Contacted another way</button>
                  </p>
                ) : null}
              </div>
              <time>{formatDayTime(row.sentAt ?? row.createdAt)}</time>
            </li>
          ))}
        </ul>
      )}
      {error ? <p className="form-alert" role="alert">{error}</p> : null}
    </div>
  );
}

const RESOLUTION_METHODS = [
  'Device Restart', 'Device Reset', 'SIM Balance Recharge', 'SIM Package Renewal', 'SIM Reactivation', 'APN Configuration',
  'Server Reconnection', 'Device Configuration', 'GPS Tracking Platform Correction', 'Alert Configuration',
  'Remote Troubleshooting', 'Wiring Guidance', 'Other',
];

const REDO_STATUSES = ['pending_redo', 'redo_scheduled', 'redo_in_progress', 'redo_review'];

function ComplaintDrawer({ complaint, canManage, onClose, onSaved }) {
  const [form, setForm] = useState({ status: COMPLAINT_MANUAL_STATUSES.some((o) => o.value === complaint.status) ? complaint.status : '', assignToSelf: Boolean(complaint.assignedTo), note: '' });
  const [action, setAction] = useState('');
  const [resolve, setResolve] = useState({ method: '', remarks: '', otherText: '' });
  const [redo, setRedo] = useState({ reason: '', fault: 'company', charge: '', jobId: complaint.jobId ?? '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const inRedo = REDO_STATUSES.includes(complaint.status);
  const finished = complaint.status === 'resolved' || complaint.status === 'closed';
  const canAct = canManage && !inRedo && complaint.status !== 'resolved';

  async function run(work, failure) {
    setSaving(true);
    setError(null);
    try {
      await work();
      onSaved();
      onClose();
    } catch (error_) {
      setError(error_.message ?? failure);
    } finally {
      setSaving(false);
    }
  }

  const submit = (event) => {
    event.preventDefault();
    return run(() => updateComplaintRecord(complaint.id, {
      ...(form.status && form.status !== complaint.status ? { status: form.status } : {}),
      assignToSelf: form.assignToSelf,
      note: form.note,
    }), 'The ticket could not be updated.');
  };

  const submitResolve = (event) => {
    event.preventDefault();
    return run(() => resolveComplaintOnline(complaint.id, resolve), 'The complaint could not be resolved.');
  };

  const submitRedo = (event) => {
    event.preventDefault();
    return run(() => pushComplaintForRedo(complaint.id, {
      reason: redo.reason,
      fault: redo.fault,
      charge: redo.fault === 'customer' ? Number(redo.charge) : undefined,
      jobId: redo.jobId || undefined,
    }), 'The complaint could not be pushed for REDO.');
  };

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close ticket" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="complaint-drawer-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{complaint.reference} · {complaint.category}</p>
            <h2 className="drawer__title" id="complaint-drawer-title">{complaint.title}</h2>
            <p className="drawer__subtitle">{complaint.customerName} · logged {formatDayTime(complaint.createdAt)}</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <div className="drawer__form">
          <div className="ops-summary">
            <div><span>Status</span><StatusPill status={complaint.status} label={complaint.statusLabel} /></div>
            <div><span>Priority</span><PriorityTag priority={complaint.priority} /></div>
            <div><span>Vehicle</span><strong>{complaint.vehicleRegistration || '—'}{complaint.vehicleLabel ? ` · ${complaint.vehicleLabel}` : ''}</strong></div>
            <div><span>Logged by</span><strong>{complaint.createdBy?.name || complaint.createdByName || '—'}</strong></div>
            <div><span>Owner</span><strong>{complaint.assignedTo?.name || 'Unassigned'}</strong></div>
          </div>

          {complaint.description ? <p className="ops-quote">{complaint.description}</p> : null}

          {complaint.resolutionMethod ? (
            <div className="ops-summary">
              <div><span>Resolved by</span><strong>{complaint.resolutionMethod}</strong></div>
              <div><span>Resolved on</span><strong>{complaint.resolvedAt ? formatDayTime(complaint.resolvedAt) : '—'}</strong></div>
              <div><span>Resolved by user</span><strong>{complaint.resolvedByName || '—'}</strong></div>
              <div className="field--full"><span>Remarks</span><strong>{complaint.resolutionRemarks || '—'}</strong></div>
            </div>
          ) : null}

          {complaint.redo ? (
            <div className="ops-summary">
              <div className="field--full"><span>REDO / Physical Inspection</span><strong>{complaint.redo.reason}</strong></div>
              <div><span>Pushed by</span><strong>{complaint.redo.pushedByName || '—'}</strong></div>
              <div><span>Pushed on</span><strong>{complaint.redo.pushedAt ? formatDayTime(complaint.redo.pushedAt) : '—'}</strong></div>
              <div><Link className="btn btn--outline btn--small" to={`/operations/redos?open=${complaint.redo.jobId}`}>Open REDO request</Link></div>
            </div>
          ) : null}

          {canAct ? (
            <>
              <div className="drawer__section-label">Decide how to handle this complaint</div>
              <div className="customer-actions">
                <button type="button" className={`btn btn--small ${action === 'resolve' ? 'btn--primary' : 'btn--outline'}`} onClick={() => setAction('resolve')}>Resolve online</button>
                <button type="button" className={`btn btn--small ${action === 'redo' ? 'btn--primary' : 'btn--outline'}`} onClick={() => setAction('redo')}>Push for REDO</button>
              </div>
            </>
          ) : null}

          {canAct && action === 'resolve' ? (
            <form onSubmit={submitResolve}>
              <label className="field">
                <span className="field__label">Resolution method <i>Required</i></span>
                <select className="input" required value={resolve.method} onChange={(e) => setResolve((c) => ({ ...c, method: e.target.value }))}>
                  <option value="">Select the method</option>
                  {RESOLUTION_METHODS.map((method) => <option key={method} value={method}>{method}</option>)}
                </select>
              </label>
              {resolve.method === 'Other' ? (
                <label className="field">
                  <span className="field__label">Explain the method <i>Required</i></span>
                  <input className="input" required minLength={5} maxLength={300} value={resolve.otherText} onChange={(e) => setResolve((c) => ({ ...c, otherText: e.target.value }))} />
                </label>
              ) : null}
              <label className="field">
                <span className="field__label">Resolution remarks <i>Required</i></span>
                <textarea className="input input--area" required minLength={10} rows={3} maxLength={2000} value={resolve.remarks} onChange={(e) => setResolve((c) => ({ ...c, remarks: e.target.value }))} placeholder="What was done to fix it (at least 10 characters)." />
              </label>
              <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Saving…' : 'Mark resolved and tell the customer'}</button>
            </form>
          ) : null}

          {canAct && action === 'redo' ? (
            <form onSubmit={submitRedo}>
              {!complaint.jobId ? (
                <p className="form-alert" role="alert">This complaint has no vehicle. It cannot be pushed for REDO until a vehicle is chosen.</p>
              ) : null}
              <label className="field">
                <span className="field__label">Why does the vehicle need a physical inspection? <i>Required</i></span>
                <textarea className="input input--area" required minLength={5} rows={3} maxLength={500} value={redo.reason} onChange={(e) => setRedo((c) => ({ ...c, reason: e.target.value }))} />
              </label>
              <label className="field">
                <span className="field__label">Whose fault?</span>
                <select className="input" value={redo.fault} onChange={(e) => setRedo((c) => ({ ...c, fault: e.target.value }))}>
                  <option value="company">Ours — free for the customer</option>
                  <option value="customer">Customer’s — charged</option>
                </select>
              </label>
              {redo.fault === 'customer' ? (
                <label className="field">
                  <span className="field__label">Amount to charge <i>Required</i></span>
                  <input className="input" type="number" min="1" step="any" required value={redo.charge} onChange={(e) => setRedo((c) => ({ ...c, charge: e.target.value }))} />
                </label>
              ) : null}
              <button type="submit" className="btn btn--primary" disabled={saving || !complaint.jobId}>{saving ? 'Saving…' : 'Push for REDO'}</button>
            </form>
          ) : null}

          {canManage && !inRedo && !finished ? (
            <form onSubmit={submit}>
              <div className="drawer__section-label">Progress</div>
              <label className="field">
                <span className="field__label">Status</span>
                <select className="input" value={form.status} onChange={update('status')}>
                  {!form.status ? <option value="">Keep current</option> : null}
                  {COMPLAINT_MANUAL_STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>

              <label className="ops-check">
                <input type="checkbox" checked={form.assignToSelf} onChange={(event) => setForm((current) => ({ ...current, assignToSelf: event.target.checked }))} />
                <span>Assign this ticket to me</span>
              </label>

              <label className="field">
                <span className="field__label">Internal update</span>
                <textarea className="input input--area" rows={2} maxLength={1000} value={form.note} onChange={update('note')} placeholder="Added to the ticket history. The customer does not see internal notes." />
              </label>
              <button type="submit" className="btn btn--outline" disabled={saving}>{saving ? 'Saving…' : 'Save ticket'}</button>
            </form>
          ) : null}

          {complaint.history?.length ? (
            <div className="ops-timeline">
              <p className="drawer__section-label">History</p>
              <ul>
                {[...complaint.history].reverse().map((entry, index) => (
                  <li key={`${entry.at}-${index}`}>
                    <span className="ops-timeline__mark" aria-hidden="true" />
                    <div>
                      <strong>{entry.statusLabel || entry.status}</strong>
                      {entry.note ? <p>{entry.note}</p> : null}
                      {entry.byName ? <p>{entry.byName}</p> : null}
                    </div>
                    <time>{formatDayTime(entry.at)}</time>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <MessagesBlock complaintId={complaint.id} canManage={canManage} />

          {error ? <p className="form-alert" role="alert">{error}</p> : null}

          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Close</button>
          </footer>
        </div>
      </section>
    </div>
  );
}

export default function ComplaintsPanel({ heading = 'Complaint queue' }) {
  const { user } = useAuth();
  const canManage = user?.role === 'admin' || user?.role === 'operations';
  // The manager reads the queue but does not log tickets: the backend refuses
  // the create route for that role, so the button is not offered either.
  const canCreate = ['admin', 'operations', 'salesperson'].includes(user?.role);
  const [filters, setFilters] = useState({ status: '', search: '' });
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [createOpen, setCreateOpen] = useState(false);
  const complaints = useComplaints({ status: filters.status, search: filters.search, page, limit: 25 });

  const updateFilter = (key) => (event) => {
    setPage(1);
    setFilters((current) => ({ ...current, [key]: event.target.value }));
  };

  const hasFilters = filters.status || filters.search;
  const total = complaints.meta?.total ?? complaints.rows.length;

  return (
    <div className="panel ops-panel">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">{heading}</h2>
          <p className="panel__meta">{total} {total === 1 ? 'ticket' : 'tickets'} recorded</p>
        </div>
        <div className="customer-actions">
          {canCreate ? <button type="button" className="btn btn--primary btn--small" onClick={() => setCreateOpen(true)}>Log complaint <span aria-hidden="true">+</span></button> : null}
          <button type="button" className="btn btn--outline btn--small" onClick={complaints.refresh}>Refresh</button>
        </div>
      </div>

      <div className="ops-toolbar">
        <input aria-label="Search complaints" placeholder="Search ticket, customer or issue…" value={filters.search} onChange={updateFilter('search')} />
        <label><span>Status</span>
          <select aria-label="Filter complaints by status" value={filters.status} onChange={updateFilter('status')}>
            <option value="">All statuses</option>
            {COMPLAINT_STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
      </div>

      {complaints.error ? <p className="app-notice app-notice--error" role="alert">Tickets could not be loaded: {complaints.error}</p> : null}
      {complaints.status === 'loading' ? <p className="data-state" role="status">Loading tickets…</p> : null}

      {complaints.status !== 'loading' && !complaints.error && complaints.rows.length === 0 ? (
        <div className="app-empty">
          <span className="app-empty__mark" aria-hidden="true">—</span>
          <h2>{hasFilters ? 'No tickets match these filters' : 'No complaints recorded'}</h2>
          <p>{hasFilters ? 'Clear the filters to see the rest of the queue.' : 'Tickets logged by the sales team will appear here. No sample tickets are shown.'}</p>
        </div>
      ) : null}

      {complaints.rows.length > 0 ? (
        <div className="ops-table__scroll">
          <div className="ops-table ops-table--complaints">
            <div className="ops-table__head">
              <span>Ticket</span><span>Customer</span><span>Issue</span><span>Priority</span><span>Owner</span><span>Status</span><span>Logged</span>
            </div>
            {complaints.rows.map((complaint) => (
              <button type="button" className="ops-table__row" key={complaint.id} onClick={() => setSelected(complaint)}>
                <span className="ops-mono">{complaint.reference}</span>
                <span><strong>{complaint.customerName || '—'}</strong><small>{complaint.phone || '—'}</small></span>
                <span><strong>{complaint.title}</strong><small>{complaint.category}</small></span>
                <span><PriorityTag priority={complaint.priority} /></span>
                <span className="ops-cell-muted">{complaint.assignedTo?.name || 'Unassigned'}</span>
                <span><StatusPill status={complaint.status} label={complaint.statusLabel} /></span>
                <span className="ops-cell-muted">{formatDayTime(complaint.createdAt)}</span>
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {complaints.meta && complaints.meta.pages > 1 ? (
        <div className="ops-pager">
          <span>Page {complaints.meta.page} of {complaints.meta.pages} · {complaints.meta.total} tickets</span>
          <div className="ops-pager__buttons">
            <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={complaints.meta.page <= 1}>Previous</button>
            <button type="button" onClick={() => setPage((value) => Math.min(complaints.meta.pages, value + 1))} disabled={complaints.meta.page >= complaints.meta.pages}>Next</button>
          </div>
        </div>
      ) : null}

      {selected ? (
        <ComplaintDrawer key={selected.id} complaint={selected} canManage={canManage} onClose={() => setSelected(null)} onSaved={complaints.refresh} />
      ) : null}

      {createOpen && canCreate ? <CreateComplaintDrawer onClose={() => setCreateOpen(false)} onCreated={complaints.refresh} /> : null}
    </div>
  );
}
