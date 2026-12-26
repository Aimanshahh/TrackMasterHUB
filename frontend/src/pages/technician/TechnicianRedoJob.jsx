import { useState } from 'react';
import { Link } from 'react-router-dom';

import { confirmRedoJob } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

/** A redo Operations gave to this technician: fix the problem on the vehicle, say what was done, and close it. */
export default function TechnicianRedoJob({ job, refresh }) {
  const [workDone, setWorkDone] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const open = !['completed', 'cancelled'].includes(job.status);

  async function confirm() {
    setBusy(true);
    setMessage(null);
    try {
      const out = await confirmRedoJob(job.id, { workDone: workDone.trim() });
      setMessage({ tone: 'ok', text: out.data?.earned ? 'Redo closed and added to your earnings.' : 'Redo closed.' });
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
        <p className="tech-detail-head__ref">{job.reference} · Redo</p>
        <h1>{job.customerName || job.vehicle?.registration || job.registration}</h1>
        <p className="tech-detail-head__meta">{job.vehicle?.label || 'Vehicle'} · {job.vehicle?.registration || 'no registration'}</p>
        <dl className="tech-facts">
          <div><dt>What needs doing</dt><dd>{job.redoReason || '—'}</dd></div>
          <div><dt>Device IMEI</dt><dd>{job.deviceImei || 'Not recorded'}</dd></div>
          <div><dt>SIM</dt><dd>{job.simNumber || '—'}</dd></div>
          <div><dt>Status</dt><dd>{job.statusLabel}{job.completedAt ? ` · ${formatDateTime(job.completedAt)}` : ''}</dd></div>
          {job.notes ? <div><dt>Note from Operations</dt><dd>{job.notes}</dd></div> : null}
        </dl>
      </section>
      {open ? (
        <section className="tech-section">
          <p className="tech-note">Go to the vehicle and fix the problem, then write briefly what you did.</p>
          <label className="field-field">
            <span>What did you do?</span>
            <textarea className="input" rows={3} value={workDone} onChange={(event) => setWorkDone(event.target.value)} maxLength={500} />
          </label>
          <button type="button" className="btn btn--primary" onClick={confirm} disabled={busy || workDone.trim().length < 3}>
            {busy ? 'Saving…' : 'Close this redo'}
          </button>
        </section>
      ) : null}
    </div>
  );
}
