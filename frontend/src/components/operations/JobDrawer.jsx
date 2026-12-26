import { useState } from 'react';

import { JOB_STATUS_OPTIONS, formatDayTime, requestTypeLabel } from '../../app/operations.js';
import { useDevices, useKnownStations, useSims, useTechnicians } from '../../hooks/useOperations.js';
import { deleteJobRecord, updateJobRecord } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';
import InstallationHistory from './InstallationHistory.jsx';
import { StatusPill } from './OpsStatus.jsx';
import StationField from './StationField.jsx';

const APPROVAL_LABELS = {
  not_required: 'Not required',
  pending: 'Waiting for admin',
  approved: 'Approved',
  rejected: 'Rejected',
};

function toLocalInput(value) {
  if (!value) return '';
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function Section({ step, title, hint, children }) {
  return (
    <section className="inst-section">
      <header className="inst-section__head">
        {step ? <span className="inst-section__step" aria-hidden="true">{step}</span> : null}
        <div>
          <h3>{title}</h3>
          {hint ? <p>{hint}</p> : null}
        </div>
      </header>
      {children}
    </section>
  );
}

function toDateInput(value) {
  return value ? new Date(value).toISOString().slice(0, 10) : '';
}

const TEST_LABELS = [['battery', 'Battery disconnect'], ['ignition', 'Ignition ON / OFF'], ['location', 'Geolocation']];
const TEST_TEXT = { verified: 'Passed', failed: 'Failed', pending: 'Not done yet' };

function Row({ label, children }) {
  return <div className="inst-readrow"><span>{label}</span><strong>{children || '—'}</strong></div>;
}

/**
 * The job as Operations sees it. Operations decides who goes, from which station and when.
 * Device, SIM, where it was fitted, vehicle and site details and the tests are all done by the
 * technician and are only shown here. Approval happens on the Testing review page.
 * Records brought in from the old sheet (legacy) keep their editable history fields.
 */
export default function JobDrawer({ job, onClose, onSaved }) {
  const technicians = useTechnicians({ activeOnly: true });
  const devices = useDevices({ limit: 100 });
  const sims = useSims({ limit: 100 });
  const stations = useKnownStations([technicians.rows, devices.rows, sims.rows]);

  const isInstall = job.requestType === 'new_installation';
  const legacy = Boolean(job.legacy?.imported);
  const inst = job.installation ?? {};
  const tests = job.testing ?? {};

  const [form, setForm] = useState({
    status: job.status,
    technicianId: job.technician?.id ?? '',
    station: job.vehicle?.station ?? '',
    scheduledAt: toLocalInput(job.scheduledAt),
    note: '',
    deviceImei: job.deviceImei ?? '',
    simNumber: job.simNumber ?? '',
    simMode: job.simMode ?? '',
    loginId: job.loginId ?? '',
    oldVrn: job.oldVrn ?? '',
    installationDate: toDateInput(job.installationDate),
    installationMonth: job.installationMonth ?? '',
    recordYear: job.recordYear ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  /* Completing a new installation is Operations approving the technician's tests, on the Testing review page. */
  const statusOptions = JOB_STATUS_OPTIONS.filter((option) => option.value !== 'completed' || job.status === 'completed' || legacy || !isInstall);

  async function removeJob() {
    if (!window.confirm(`Delete ${job.reference} for ${job.customerName || 'this customer'}? Use this for a double entry or a mistake. Any device or SIM on it goes back to stock. This cannot be undone.`)) return;
    setSaving(true);
    setError(null);
    try {
      await deleteJobRecord(job.id);
      onSaved(null);
      onClose();
    } catch (error_) {
      setError(error_.message ?? 'The job could not be deleted.');
      setSaving(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const payload = {
      status: form.status,
      technicianId: form.technicianId || null,
      station: form.station,
      scheduledAt: form.scheduledAt || null,
      note: form.note,
    };
    if (legacy) {
      Object.assign(payload, {
        deviceImei: form.deviceImei,
        simNumber: form.simNumber,
        simMode: form.simMode,
        loginId: form.loginId,
        oldVrn: form.oldVrn,
        installationDate: form.installationDate || null,
        installationMonth: form.installationMonth || null,
        recordYear: form.recordYear || null,
      });
    }
    try {
      const result = await updateJobRecord(job.id, payload);
      onSaved(result.data.job);
      onClose();
    } catch (error_) {
      setError(error_.message ?? 'The job could not be updated.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close job" />
      <section className="drawer drawer--wide" role="dialog" aria-modal="true" aria-labelledby="job-drawer-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{job.reference} · {requestTypeLabel(job.requestType)}{job.selfInstalled ? " · Self-installation by technician" : ""}</p>
            <h2 className="drawer__title" id="job-drawer-title">{job.customerName || 'Customer job'}</h2>
            <p className="drawer__subtitle">{job.phone || 'No phone recorded'}</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={handleSubmit}>
          <div className="ops-summary">
            <div><span>Current status</span><StatusPill status={job.status} label={job.statusLabel} /></div>
            <div><span>Vehicle</span><strong>{job.vehicle?.label || '—'}</strong></div>
            <div><span>Registration</span><strong>{job.vehicle?.registration || '—'}</strong></div>
            <div><span>Package</span><strong>{job.packageName || '—'}</strong></div>
            <div><span>Quoted</span><strong>{job.quotedPrice === null || job.quotedPrice === undefined ? '—' : formatMoney(job.quotedPrice)}</strong></div>
            <div><span>Price approval</span><strong>{APPROVAL_LABELS[job.approvalStatus] ?? 'Not required'}</strong></div>
            <div><span>Sold by</span><strong>{job.soldBy?.name || '—'}</strong></div>
            <div><span>Pushed</span><strong>{formatDayTime(job.createdAt)}</strong></div>
          </div>

          <Section step={isInstall ? '1' : null} title="Assignment" hint="Who goes, from which station, and when.">
            {job.approvalStatus === 'pending' ? (
              <p className="quote-note" data-state="below">The admin has not approved the discounted price yet. The job can be assigned and scheduled, but it cannot be approved until the price is approved.</p>
            ) : null}
            {job.approvalStatus === 'rejected' ? (
              <p className="quote-note" data-state="over">The quoted price was rejected. The salesperson has to requote before this installation can be approved.</p>
            ) : null}
            <div className="field-grid">
              <label className="field">
                <span className="field__label">Technician</span>
                <select className="input" value={form.technicianId} onChange={update('technicianId')}>
                  <option value="">Unassigned</option>
                  {technicians.rows.map((technician) => (
                    <option key={technician.id} value={technician.id}>{technician.name}{technician.station ? ` · ${technician.station}` : ''}</option>
                  ))}
                </select>
                {technicians.status === 'error' ? <span className="field__hint">Technician list unavailable.</span> : null}
              </label>
              <StationField value={form.station} onChange={(value) => setForm((current) => ({ ...current, station: value }))} stations={stations} required />
              <label className="field">
                <span className="field__label">Scheduled visit</span>
                <input className="input" type="datetime-local" value={form.scheduledAt} onChange={update('scheduledAt')} />
              </label>
              <label className="field">
                <span className="field__label">Job status</span>
                <select className="input" value={form.status} onChange={update('status')}>
                  {statusOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="field field--full">
                <span className="field__label">Note</span>
                <textarea className="input input--area" rows={2} maxLength={1000} value={form.note} onChange={update('note')} placeholder="Optional note for the history" />
              </label>
            </div>
          </Section>

          {isInstall && !legacy ? (
            <Section title="Filled in by the technician" hint="Shown for checking only. The technician selects the device and SIM, records where it was fitted and runs the tests.">
              <div className="inst-readgrid">
                <Row label="Device IMEI">{job.deviceImei}</Row>
                <Row label="SIM number">{job.simNumber}</Row>
                <Row label="Device model">{inst.deviceModel}</Row>
                <Row label="Vehicle location">
                  {tests.location?.landmark || (Number.isFinite(Number(tests.location?.latitude)) && tests.location?.latitude !== null ? '' : '—')}
                  {tests.location?.latitude !== null && tests.location?.latitude !== undefined && tests.location?.longitude !== null && tests.location?.longitude !== undefined ? (
                    <> <a href={`https://www.google.com/maps?q=${tests.location.latitude},${tests.location.longitude}`} target="_blank" rel="noopener noreferrer">{Number(tests.location.latitude).toFixed(5)}, {Number(tests.location.longitude).toFixed(5)} · open map</a></>
                  ) : null}
                </Row>
                <Row label="Device location in vehicle">{tests.location?.physicalLocation || inst.placement}</Row>
                <Row label="Fitted at (address)">{inst.address}</Row>
                <Row label="Engine / chassis number">{[job.vehicle?.engineNo, job.vehicle?.chassisNo].filter(Boolean).join(' / ')}</Row>
              </div>
              <ul className="inst-checklist">
                {TEST_LABELS.map(([key, label]) => (
                  <li key={key}><label className={tests[key]?.status === 'verified' ? 'is-on' : ''}><span>{label}: <strong>{TEST_TEXT[tests[key]?.status] ?? TEST_TEXT.pending}</strong></span></label></li>
                ))}
              </ul>
              {tests.submittedAt ? <p className="field__hint">Submitted {formatDayTime(tests.submittedAt)}{tests.submittedByName ? ` by ${tests.submittedByName}` : ''}. Approve it on the Testing review page.</p> : <p className="field__hint">Not submitted by the technician yet.</p>}
              {inst.technicianRemarks ? <p className="field__hint">Technician remarks: {inst.technicianRemarks}</p> : null}
            </Section>
          ) : null}

          {legacy ? (
            <>
              <div className="drawer__section-label">Legacy installation record</div>
              <div className="field-grid">
                <label className="field"><span className="field__label">Device IMEI</span><input className="input" value={form.deviceImei} onChange={update('deviceImei')} /></label>
                <label className="field"><span className="field__label">SIM number</span><input className="input" value={form.simNumber} onChange={update('simNumber')} /></label>
                <label className="field"><span className="field__label">SIM mode</span><input className="input" maxLength={40} value={form.simMode} onChange={update('simMode')} placeholder="e.g. prepaid" /></label>
                <label className="field"><span className="field__label">Login ID</span><input className="input" maxLength={120} value={form.loginId} onChange={update('loginId')} /></label>
                <label className="field"><span className="field__label">Old VRN</span><input className="input" maxLength={60} value={form.oldVrn} onChange={update('oldVrn')} /></label>
                <label className="field"><span className="field__label">Installation date</span><input className="input" type="date" value={form.installationDate} onChange={update('installationDate')} /></label>
                <label className="field"><span className="field__label">Installation month</span><input className="input" type="number" min="1" max="12" value={form.installationMonth} onChange={update('installationMonth')} placeholder="1–12" /></label>
                <label className="field"><span className="field__label">Record year</span><input className="input" type="number" min="1900" max="2200" value={form.recordYear} onChange={update('recordYear')} /></label>
              </div>
            </>
          ) : null}

          {job.history?.length ? (
            <Section title="History" hint="Status changes and notes, newest first.">
              <InstallationHistory history={job.history} />
            </Section>
          ) : null}

          {error ? <p className="form-alert" role="alert">{error}</p> : null}

          <footer className="drawer__foot">
            {['new_installation', 'follow_up'].includes(job.requestType) && job.status !== 'completed' ? (
              <button type="button" className="btn btn--outline btn--danger" onClick={removeJob} disabled={saving}>Delete job</button>
            ) : null}
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Saving…' : 'Save job'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
