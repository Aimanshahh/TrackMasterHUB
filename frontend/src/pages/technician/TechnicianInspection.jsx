import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import RedoPhoto from '../../components/redo/RedoPhoto.jsx';
import RedoReportView from '../../components/redo/RedoReportView.jsx';
import { addMyRedoPhoto, fetchMyRedo, removeMyRedoPhoto, saveMyRedoDraft, startMyRedo, submitMyRedo } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

/** Shrinks a phone photo to a small JPEG before upload (about 150 KB). */
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1280 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const quality of [0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length < 850_000) return url;
  }
  throw new Error('That photo is too large to upload.');
}

const OUTCOMES = [['completed', 'Completed'], ['unable_to_resolve', 'Unable to resolve'], ['requires_further_visit', 'Requires further visit']];
const BLANK = { workCategories: [], problem: '', findings: '', workPerformed: '', actionsTaken: '', finalResult: '', remarks: '', outcome: 'completed', deviceReplaced: null, newImei: '', deviceReason: '', deviceRemarks: '', simReplaced: null, newSim: '', simReason: '', simRemarks: '' };

function YesNo({ label, value, onChange }) {
  return (
    <div className="field">
      <span className="field__label">{label} <i>Required</i></span>
      <div className="redo-fault" role="radiogroup" aria-label={label}>
        <label className={value === true ? 'is-on' : ''}><input type="radio" checked={value === true} onChange={() => onChange(true)} /><strong>Yes</strong></label>
        <label className={value === false ? 'is-on' : ''}><input type="radio" checked={value === false} onChange={() => onChange(false)} /><strong>No</strong></label>
      </div>
    </div>
  );
}

/** A REDO / physical inspection pushed from a customer complaint. */
export default function TechnicianInspection({ job }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(BLANK);
  const [label, setLabel] = useState('Other');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const loaded = useRef(false);

  const load = useCallback(() => fetchMyRedo(job.id).then((payload) => {
    const d = payload.data;
    setData(d);
    if (!loaded.current) {
      loaded.current = true;
      setForm((c) => ({ ...c, ...Object.fromEntries(['problem', 'findings', 'workPerformed', 'actionsTaken', 'finalResult', 'remarks'].map((k) => [k, d.report?.[k] ?? ''])), workCategories: d.report?.workCategories ?? [] }));
    }
  }).catch((err) => setMessage({ tone: 'error', text: err.message })), [job.id]);
  useEffect(() => { load(); }, [load]);

  const set = (key) => (event) => setForm((c) => ({ ...c, [key]: event.target.value }));
  const fail = (err) => setMessage({ tone: 'error', text: err.message });

  async function start() {
    setBusy(true); setMessage(null);
    try { await startMyRedo(job.id); await load(); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function saveDraft() {
    setBusy(true); setMessage(null);
    try { await saveMyRedoDraft(job.id, form); setMessage({ tone: 'ok', text: 'Draft saved.' }); } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function addPhotos(event) {
    const files = [...event.target.files];
    event.target.value = '';
    setBusy(true); setMessage(null);
    try {
      for (const file of files) await addMyRedoPhoto(job.id, { label, name: file.name, dataUrl: await shrink(file) });
      await load();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  async function removePhoto(photo) {
    try { await removeMyRedoPhoto(job.id, photo.id); await load(); } catch (err) { fail(err); }
  }

  async function submit(event) {
    event.preventDefault();
    if (form.deviceReplaced === null || form.simReplaced === null) { setMessage({ tone: 'error', text: 'Answer both questions: was the GPS device replaced, and was the SIM replaced?' }); return; }
    setBusy(true); setMessage(null);
    try {
      await submitMyRedo(job.id, form);
      setMessage({ tone: 'ok', text: 'Report submitted. Operations will review it.' });
      await load();
    } catch (err) { fail(err); } finally { setBusy(false); }
  }

  if (!data) return <div className="tech-page tech-page--detail"><Link className="tech-back" to="/technician/installations">← All jobs</Link>{message ? <div className="tech-message tech-message--error" role="alert">{message.text}</div> : <p className="data-state">Loading…</p>}</div>;

  const stage = data.stage;
  const inProgress = stage === 'in_progress';
  const submitted = ['completed', 'unable_to_resolve', 'requires_further_visit'].includes(stage);
  const stock = data.stock ?? { devices: [], sims: [] };
  const toggle = (name) => setForm((c) => ({ ...c, workCategories: c.workCategories.includes(name) ? c.workCategories.filter((x) => x !== name) : [...c.workCategories, name] }));

  return (
    <div className="tech-page tech-page--detail">
      <Link className="tech-back" to="/technician/installations">← All jobs</Link>
      {message ? <div className={`tech-message tech-message--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</div> : null}
      <section className="tech-detail-head">
        <p className="tech-detail-head__ref">{data.reference} · REDO / Physical Inspection</p>
        <h1>{data.customerName}</h1>
        <p className="tech-detail-head__meta">{data.vehicleLabel || 'Vehicle'} · {data.registration || 'no registration'} · {data.stageLabel}</p>
        <dl className="tech-facts">
          <div><dt>Contact</dt><dd>{data.phone || '—'}</dd></div>
          <div><dt>Complaint</dt><dd>{data.complaint || '—'}</dd></div>
          <div><dt>REDO reason</dt><dd>{data.reason}</dd></div>
          <div><dt>Scheduled</dt><dd>{data.scheduledAt ? formatDateTime(data.scheduledAt) : 'Not yet'}</dd></div>
          {data.scheduleRemarks ? <div><dt>Note from Operations</dt><dd>{data.scheduleRemarks}</dd></div> : null}
          <div><dt>Current device IMEI</dt><dd>{data.deviceImei || 'Not recorded'}</dd></div>
          <div><dt>Current SIM</dt><dd>{data.simNumber || '—'}</dd></div>
        </dl>
      </section>

      {data.troubleshooting?.length ? (
        <section className="tech-section"><h2>Previous troubleshooting</h2>
          <ul>{data.troubleshooting.map((e, i) => <li key={i}>{formatDateTime(e.at)} · {e.status}{e.note ? ` — ${e.note}` : ''}</li>)}</ul>
        </section>
      ) : null}
      {data.hardware && (data.hardware.devices.length || data.hardware.sims.length) ? (
        <section className="tech-section"><h2>Device and SIM history</h2>
          <ul>
            {data.hardware.devices.map((h, i) => <li key={`d${i}`}>Device {h.imei} · {h.action.replace(/_/g, ' ')} · {formatDateTime(h.at)}</li>)}
            {data.hardware.sims.map((h, i) => <li key={`s${i}`}>SIM {h.number} · {h.action.replace(/_/g, ' ')} · {formatDateTime(h.at)}</li>)}
          </ul>
        </section>
      ) : null}

      {stage === 'scheduled' ? (
        <section className="tech-section">
          <p className="tech-note">Go to the vehicle at the scheduled time, then start the inspection.</p>
          <button type="button" className="btn btn--primary" onClick={start} disabled={busy}>{busy ? 'Starting…' : 'Start inspection'}</button>
        </section>
      ) : null}
      {stage === 'pending_scheduling' ? <section className="tech-section"><p className="tech-note">Operations has not scheduled this visit yet.</p></section> : null}
      {stage === 'cancelled' ? <section className="tech-section"><p className="tech-note">This REDO was cancelled{data.cancelRemarks ? `: ${data.cancelRemarks}` : '.'}</p></section> : null}

      {inProgress ? (
        <form className="tech-section" onSubmit={submit}>
          <h2>Inspection report</h2>
          <div className="field"><span className="field__label">Work done <i>Required</i></span>
            {(data.options?.categories ?? []).map((name) => (
              <label className="ops-check" key={name}><input type="checkbox" checked={form.workCategories.includes(name)} onChange={() => toggle(name)} /><span>{name}</span></label>
            ))}
          </div>
          <label className="field"><span className="field__label">Problem found</span><textarea className="input" rows={2} maxLength={1000} value={form.problem} onChange={set('problem')} /></label>
          <label className="field"><span className="field__label">Inspection findings <i>Required</i></span><textarea className="input" rows={3} maxLength={2000} value={form.findings} onChange={set('findings')} /></label>
          <label className="field"><span className="field__label">Work performed <i>Required</i></span><textarea className="input" rows={3} maxLength={2000} value={form.workPerformed} onChange={set('workPerformed')} /></label>
          <label className="field"><span className="field__label">Actions taken</span><textarea className="input" rows={2} maxLength={2000} value={form.actionsTaken} onChange={set('actionsTaken')} /></label>
          <label className="field"><span className="field__label">Final result <i>Required</i></span><textarea className="input" rows={2} maxLength={1000} value={form.finalResult} onChange={set('finalResult')} /></label>

          <YesNo label="Was the GPS device replaced?" value={form.deviceReplaced} onChange={(v) => setForm((c) => ({ ...c, deviceReplaced: v }))} />
          {form.deviceReplaced ? (
            <>
              <p className="field__hint">Old device: {data.deviceImei || 'unknown'} (it stays on record as returned).</p>
              <label className="field"><span className="field__label">New device from your stock <i>Required</i></span>
                <select className="input" required value={form.newImei} onChange={set('newImei')}>
                  <option value="">{stock.devices.length ? 'Choose a device' : 'You have no devices in stock'}</option>
                  {stock.devices.map((d) => <option key={d.imei} value={d.imei}>{d.imei}{d.model ? ` · ${d.model}` : ''}</option>)}
                </select>
              </label>
              <label className="field"><span className="field__label">Reason for replacing <i>Required</i></span><input className="input" required minLength={5} maxLength={500} value={form.deviceReason} onChange={set('deviceReason')} /></label>
              <label className="field"><span className="field__label">Device remarks</span><input className="input" maxLength={500} value={form.deviceRemarks} onChange={set('deviceRemarks')} /></label>
            </>
          ) : null}

          <YesNo label="Was the SIM replaced?" value={form.simReplaced} onChange={(v) => setForm((c) => ({ ...c, simReplaced: v }))} />
          {form.simReplaced ? (
            <>
              <p className="field__hint">Old SIM: {data.simNumber || 'unknown'} (it stays on record as returned).</p>
              <label className="field"><span className="field__label">New SIM from your stock <i>Required</i></span>
                <select className="input" required value={form.newSim} onChange={set('newSim')}>
                  <option value="">{stock.sims.length ? 'Choose a SIM' : 'You have no SIMs in stock'}</option>
                  {stock.sims.map((s) => <option key={s.number} value={s.number}>{s.number}{s.operator ? ` · ${s.operator}` : ''}</option>)}
                </select>
              </label>
              <label className="field"><span className="field__label">Reason for replacing <i>Required</i></span><input className="input" required minLength={5} maxLength={500} value={form.simReason} onChange={set('simReason')} /></label>
              <label className="field"><span className="field__label">SIM remarks</span><input className="input" maxLength={500} value={form.simRemarks} onChange={set('simRemarks')} /></label>
            </>
          ) : null}

          <div className="field"><span className="field__label">Photos (up to 12)</span>
            <select className="input" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Photo label">
              {(data.options?.photoLabels ?? ['Other']).map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <input type="file" accept="image/*" multiple capture="environment" onChange={addPhotos} disabled={busy} />
            <div className="redo-photos">{data.photos.map((p) => <RedoPhoto key={p.id} photo={p} onRemove={removePhoto} />)}</div>
          </div>

          <div className="field"><span className="field__label">Final result of the visit <i>Required</i></span>
            <select className="input" value={form.outcome} onChange={set('outcome')}>{OUTCOMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
          </div>
          <label className="field"><span className="field__label">Remarks{form.outcome !== 'completed' ? ' (required — explain why it is not resolved)' : ''}</span><textarea className="input" rows={3} maxLength={2000} required={form.outcome !== 'completed'} minLength={form.outcome !== 'completed' ? 10 : undefined} value={form.remarks} onChange={set('remarks')} /></label>

          <div className="customer-actions">
            <button type="button" className="btn btn--outline" onClick={saveDraft} disabled={busy}>Save draft</button>
            <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Working…' : 'Submit report'}</button>
          </div>
        </form>
      ) : null}

      {submitted ? <section className="tech-section"><h2>Submitted report</h2><RedoReportView report={data.report} photos={data.photos} /></section> : null}
    </div>
  );
}
