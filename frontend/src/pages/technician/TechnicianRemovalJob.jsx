import { useState } from 'react';
import { Link } from 'react-router-dom';

import { confirmRemovalJob } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

/** A removal Operations gave to this technician: take the device off, confirm, and it joins their stock. */
export default function TechnicianRemovalJob({ job, refresh }) {
  const [imei, setImei] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const open = !['completed', 'cancelled'].includes(job.status);

  async function confirm() {
    setBusy(true);
    setMessage(null);
    try {
      const out = await confirmRemovalJob(job.id, { imei: job.deviceImei ? undefined : imei.trim() });
      setMessage({ tone: 'ok', text: out.data?.earned ? 'Removal confirmed. The device is in your stock and the removal is added to your earnings.' : 'Removal confirmed. The device is in your stock.' });
      await refresh();
    } catch (problem) {
      setMessage({ tone: 'error', text: problem.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="tech-page tech-page--detail">
      <Link className="tech-back" to="/technician/installations">← All jobs</Link>
      {message ? <div className={`tech-message tech-message--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</div> : null}
      <section className="tech-detail-head">
        <p className="tech-detail-head__ref">{job.reference} · Device removal</p>
        <h1>{job.customerName || job.vehicle?.registration || job.registration}</h1>
        <p className="tech-detail-head__meta">{job.vehicle?.label || 'Vehicle'} · {job.vehicle?.registration || 'no registration'}</p>
        <dl className="tech-facts">
          <div><dt>Device IMEI</dt><dd>{job.deviceImei || 'Not recorded'}</dd></div>
          <div><dt>SIM</dt><dd>{job.simNumber || '—'}</dd></div>
          <div><dt>Status</dt><dd>{job.statusLabel}{job.completedAt ? ` · ${formatDateTime(job.completedAt)}` : ''}</dd></div>
          {job.notes ? <div><dt>Note from Operations</dt><dd>{job.notes}</dd></div> : null}
        </dl>
      </section>
      {open ? (
        <section className="tech-section">
          <p className="tech-note">Take the device off the vehicle, then confirm. It goes straight into your stock. No testing is needed.</p>
          {!job.deviceImei ? (
            <label className="field-field">
              <span>IMEI of the device you removed</span>
              <input className="input" inputMode="numeric" value={imei} onChange={(event) => setImei(event.target.value)} />
            </label>
          ) : null}
          <button type="button" className="btn btn--primary" onClick={confirm} disabled={busy || (!job.deviceImei && !imei.trim())}>
            {busy ? 'Confirming…' : 'Confirm device removed'}
          </button>
        </section>
      ) : null}
    </div>
  );
}
