import { useMemo, useState } from 'react';

import ProofPicker from './ProofPicker.jsx';
import { previewTechnicianPayment, recordInstallationPayment } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

const METHODS = [['cash', 'Cash'], ['bank_transfer', 'Bank transfer'], ['easypaisa', 'Easypaisa'], ['jazzcash', 'JazzCash'], ['cheque', 'Cheque'], ['other', 'Other']];
const today = () => new Date().toISOString().slice(0, 10);
const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`);

/** Pays one installation or a bulk of them: choose, set rate slabs, add charges or deductions, review the breakdown, record. */
export default function InstallationPaymentForm({ account, onDone }) {
  const technicianId = account.technician.id;
  const eligible = account.eligible ?? [];
  const [picked, setPicked] = useState([]);
  const [overrides, setOverrides] = useState({});
  const [slabs, setSlabs] = useState([]);
  const [additions, setAdditions] = useState([]);
  const [deductions, setDeductions] = useState([]);
  const [form, setForm] = useState({ method: 'cash', paidAt: today(), referenceNumber: '', remarks: '', status: 'paid' });
  const [proofs, setProofs] = useState([]);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [requestId] = useState(newId);

  const payload = useMemo(() => ({
    jobs: picked.map((id) => ({ earningId: id, rate: overrides[id] === '' ? undefined : overrides[id] })),
    slabs: slabs.map((s) => ({ from: s.from, to: s.to === '' ? null : s.to, rate: s.rate, remarks: s.remarks })),
    additions, deductions, ...form, paidAt: new Date(`${form.paidAt}T12:00:00`).toISOString(), proofIds: proofs.map((p) => p.id),
  }), [picked, overrides, slabs, additions, deductions, form, proofs]);

  const touch = (fn) => (...args) => { setPreview(null); fn(...args); };
  const toggle = touch((id) => setPicked((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id])));
  const move = touch((id, dir) => setPicked((c) => { const i = c.indexOf(id); const j = i + dir; if (j < 0 || j >= c.length) return c; const n = [...c]; [n[i], n[j]] = [n[j], n[i]]; return n; }));
  const selectAll = touch(() => setPicked(picked.length === eligible.length ? [] : eligible.map((e) => e.earningId)));
  const editRow = (setter) => touch((index, key, value) => setter((c) => c.map((row, i) => (i === index ? { ...row, [key]: value } : row))));

  async function calculate() {
    setBusy(true); setError('');
    try { setPreview((await previewTechnicianPayment(technicianId, payload)).data); } catch (err) { setError(err.message); setPreview(null); } finally { setBusy(false); }
  }

  async function record() {
    setBusy(true); setError('');
    try { await recordInstallationPayment(technicianId, { ...payload, requestId }); onDone(form.status === 'pending' ? 'Pending payment saved. Its installations are reserved.' : 'Payment recorded and the installations are settled.'); } catch (err) { setError(err.message); } finally { setBusy(false); }
  }

  if (!eligible.length) return <p className="field-note">No completed, unpaid installations are waiting for payment for this technician.</p>;
  const byId = new Map(eligible.map((e) => [e.earningId, e]));

  return (
    <div className="field-form">
      <h3>Installation payment (individual or bulk)</h3>
      <p className="field-note">Select one installation for an individual payment, or several for one bulk payment. Only completed and unpaid installations are listed.</p>
      <div className="field-table-wrap">
        <table className="field-table">
          <thead><tr><th><input type="checkbox" aria-label="Select all" checked={picked.length === eligible.length} onChange={selectAll} /></th><th>Vehicle</th><th>Station</th><th>Approved rate</th><th>Order</th><th>Own rate</th></tr></thead>
          <tbody>
            {eligible.map((row) => {
              const index = picked.indexOf(row.earningId);
              return (
                <tr key={row.earningId}>
                  <td><input type="checkbox" checked={index >= 0} onChange={() => toggle(row.earningId)} aria-label={`Select ${row.registration}`} /></td>
                  <td>{row.registration || row.reference}</td><td className="field-table__muted">{row.station || '—'}</td><td>{formatMoney(row.earnedAmount)}</td>
                  <td>{index >= 0 ? <>{index + 1} <button type="button" className="field-link-button" onClick={() => move(row.earningId, -1)} aria-label="Move up">↑</button> <button type="button" className="field-link-button" onClick={() => move(row.earningId, 1)} aria-label="Move down">↓</button></> : '—'}</td>
                  <td>{index >= 0 ? <input type="number" min="0" style={{ width: 90 }} placeholder="optional" value={overrides[row.earningId] ?? ''} onChange={(e) => { setPreview(null); setOverrides((c) => ({ ...c, [row.earningId]: e.target.value })); }} /> : null}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <h4>Rate slabs <small>(by vehicle number in the order above; leave empty to pay each installation its approved rate)</small></h4>
      {slabs.map((slab, i) => (
        <div className="field-row" key={i}>
          <label className="field-field"><span>From vehicle</span><input type="number" min="1" value={slab.from} onChange={(e) => editRow(setSlabs)(i, 'from', e.target.value)} /></label>
          <label className="field-field"><span>To (empty = rest)</span><input type="number" min="1" value={slab.to} onChange={(e) => editRow(setSlabs)(i, 'to', e.target.value)} /></label>
          <label className="field-field"><span>Rate per vehicle</span><input type="number" min="0" value={slab.rate} onChange={(e) => editRow(setSlabs)(i, 'rate', e.target.value)} /></label>
          <label className="field-field"><span>Remarks</span><input value={slab.remarks} onChange={(e) => editRow(setSlabs)(i, 'remarks', e.target.value)} /></label>
          <button type="button" className="field-link-button" onClick={touch(() => setSlabs((c) => c.filter((_, x) => x !== i)))}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn btn--outline btn--small" onClick={touch(() => setSlabs((c) => [...c, { from: c.length ? '' : 1, to: '', rate: '', remarks: '' }]))}>+ Add rate slab</button>

      <h4>Additional charges</h4>
      {additions.map((row, i) => (
        <div className="field-row" key={i}>
          <label className="field-field"><span>Category</span><select value={row.category} onChange={(e) => editRow(setAdditions)(i, 'category', e.target.value)}><option value="">Choose</option>{account.additionCategories.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="field-field"><span>Amount</span><input type="number" min="1" value={row.amount} onChange={(e) => editRow(setAdditions)(i, 'amount', e.target.value)} /></label>
          <label className="field-field"><span>Reason (required)</span><input value={row.reason} onChange={(e) => editRow(setAdditions)(i, 'reason', e.target.value)} /></label>
          <button type="button" className="field-link-button" onClick={touch(() => setAdditions((c) => c.filter((_, x) => x !== i)))}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn btn--outline btn--small" onClick={touch(() => setAdditions((c) => [...c, { category: '', amount: '', reason: '' }]))}>+ Add charge</button>

      <h4>Discounts / deductions</h4>
      {deductions.map((row, i) => (
        <div className="field-row" key={i}>
          <label className="field-field"><span>Category</span><select value={row.category} onChange={(e) => editRow(setDeductions)(i, 'category', e.target.value)}><option value="">Choose</option>{account.deductionCategories.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="field-field"><span>Amount</span><input type="number" min="1" value={row.amount} onChange={(e) => editRow(setDeductions)(i, 'amount', e.target.value)} /></label>
          <label className="field-field"><span>Reason (required)</span><input value={row.reason} onChange={(e) => editRow(setDeductions)(i, 'reason', e.target.value)} /></label>
          <label className="field-field"><span>Remarks</span><input value={row.remarks} onChange={(e) => editRow(setDeductions)(i, 'remarks', e.target.value)} /></label>
          <button type="button" className="field-link-button" onClick={touch(() => setDeductions((c) => c.filter((_, x) => x !== i)))}>Remove</button>
        </div>
      ))}
      <button type="button" className="btn btn--outline btn--small" onClick={touch(() => setDeductions((c) => [...c, { category: '', amount: '', reason: '', remarks: '' }]))}>+ Add deduction</button>

      <h4>Payment details</h4>
      <div className="field-row">
        <label className="field-field"><span>Method</span><select value={form.method} onChange={(e) => setForm((c) => ({ ...c, method: e.target.value }))}>{METHODS.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>
        <label className="field-field"><span>Payment date</span><input type="date" value={form.paidAt} max={today()} onChange={(e) => setForm((c) => ({ ...c, paidAt: e.target.value }))} /></label>
        <label className="field-field"><span>Status</span><select value={form.status} onChange={(e) => setForm((c) => ({ ...c, status: e.target.value }))}><option value="paid">Paid</option><option value="pending">Pending (reserve only)</option></select></label>
      </div>
      <div className="field-row">
        <label className="field-field"><span>Transaction / reference no.</span><input value={form.referenceNumber} onChange={(e) => setForm((c) => ({ ...c, referenceNumber: e.target.value }))} /></label>
        <label className="field-field"><span>Remarks</span><input value={form.remarks} onChange={(e) => setForm((c) => ({ ...c, remarks: e.target.value }))} /></label>
      </div>
      <ProofPicker technicianId={technicianId} proofs={proofs} onChange={setProofs} />
      {form.status === 'paid' && form.method !== 'cash' ? <small>A screenshot is required for this payment.</small> : null}

      {error ? <p className="field-message field-message--error" role="alert">{error}</p> : null}
      <div className="field-row">
        <button type="button" className="btn btn--outline btn--small" disabled={busy || !picked.length} onClick={calculate}>{busy ? 'Working…' : 'Calculate breakdown'}</button>
      </div>

      {preview ? (
        <div className="field-detail" aria-live="polite">
          <h4>Breakdown — {account.technician.name}</h4>
          <p>{preview.vehicles} vehicle{preview.vehicles === 1 ? '' : 's'}</p>
          <table className="field-table"><tbody>
            {preview.slabSummary.map((s, i) => <tr key={i}><td>Vehicles {s.from}–{s.to ?? 'rest'}: {s.quantity} × {formatMoney(s.rate)}</td><td>{formatMoney(s.subtotal)}</td></tr>)}
            {preview.overrides.quantity ? <tr><td>Individual rates: {preview.overrides.quantity} vehicle(s)</td><td>{formatMoney(preview.overrides.subtotal)}</td></tr> : null}
            {!slabs.length ? <tr><td>Approved rates</td><td>{formatMoney(preview.installationTotal)}</td></tr> : null}
            <tr><td><strong>Installation earnings</strong></td><td><strong>{formatMoney(preview.installationTotal)}</strong></td></tr>
            {preview.additions.map((a, i) => <tr key={`a${i}`}><td>+ {a.category}: {a.reason}</td><td>{formatMoney(a.amount)}</td></tr>)}
            {preview.deductions.map((a, i) => <tr key={`d${i}`}><td>− {a.category}: {a.reason}</td><td>{formatMoney(a.amount)}</td></tr>)}
            <tr><td><strong>Final payable</strong></td><td><strong>{formatMoney(preview.net)}</strong></td></tr>
          </tbody></table>
          <details><summary>Each vehicle</summary>
            <ul>{preview.lines.map((l) => <li key={l.earning}>{l.position}. {byId.get(l.earning)?.registration || l.registration} — {formatMoney(l.rate)}{l.overridden ? ' (own rate)' : ''}</li>)}</ul>
          </details>
          <button type="button" className="btn btn--primary" disabled={busy} onClick={record}>{busy ? 'Recording…' : form.status === 'pending' ? 'Save as pending' : `Confirm and record ${formatMoney(preview.net)}`}</button>
        </div>
      ) : null}
    </div>
  );
}
