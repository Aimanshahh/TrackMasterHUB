import { useEffect, useMemo, useRef, useState } from 'react';

import { PAYMENT_METHOD_OPTIONS } from '../../app/billing.js';
import { formatMoney } from '../../lib/format.js';
import ProofField from './ProofField.jsx';

const today = () => new Date().toISOString().slice(0, 10);
const TYPES = [
  { value: 'installation', label: 'Installation' },
  { value: 'package', label: 'Package' },
  { value: 'equipment', label: 'Extra equipment' },
  { value: 'microphone', label: 'Microphone' },
  { value: 'amc', label: 'AMC' },
  { value: 'other', label: 'Other' },
];
const round = (value) => Math.round(value * 100) / 100;
const newLine = (amount = '') => ({ type: 'installation', description: '', amount });

/**
 * One invoice for several vehicles of the same customer. Each ticked vehicle gets its own charge lines; the grand
 * total is added up for you. If money was received, it is recorded once and shared out by each vehicle's part.
 */
export default function MultiVehicleInvoiceDrawer({ customer, jobs, open, onClose, onSubmit }) {
  const vehicles = useMemo(
    () => (jobs ?? []).filter((job) => job.status === 'completed' && job.requestType === 'new_installation' && !job.deviceRemoval?.transferredTo),
    [jobs],
  );
  const [picked, setPicked] = useState({});
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [discount, setDiscount] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [paid, setPaid] = useState(false);
  const [pay, setPay] = useState({ amount: '', method: 'cash', receivedAt: today(), transactionRef: '', note: '', proof: null });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const requestId = useRef('');

  useEffect(() => {
    if (!open) return;
    const start = {};
    for (const job of vehicles) start[job.id] = { on: false, lines: [newLine(job.quotedPrice ? String(job.quotedPrice) : '')] };
    setPicked(start);
    setDueDate('');
    setNotes('');
    setDiscount('');
    setDiscountReason('');
    setPaid(false);
    setPay({ amount: '', method: 'cash', receivedAt: today(), transactionRef: '', note: '', proof: null });
    setError(null);
    setSaving(false);
    requestId.current = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  }, [open, vehicles]);

  if (!open) return null;

  const chosen = vehicles.filter((job) => picked[job.id]?.on);
  const vehicleTotal = (id) => round((picked[id]?.lines ?? []).reduce((sum, line) => sum + (Number(line.amount) || 0), 0));
  const gross = round(chosen.reduce((sum, job) => sum + vehicleTotal(job.id), 0));
  const off = Number(discount) > 0 ? round(Number(discount)) : 0;
  const grand = round(gross - off);

  const setVehicle = (id, patch) => setPicked((current) => ({ ...current, [id]: { ...current[id], ...patch } }));
  const setLine = (id, index, patch) => setVehicle(id, { lines: picked[id].lines.map((line, i) => (i === index ? { ...line, ...patch } : line)) });
  const addLine = (id) => setVehicle(id, { lines: [...picked[id].lines, newLine()] });
  const removeLine = (id, index) => setVehicle(id, { lines: picked[id].lines.filter((_, i) => i !== index) });

  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setError(null);
    if (chosen.length < 2) return setError('Tick at least two vehicles. For one vehicle, record a normal payment.');
    for (const job of chosen) {
      const lines = picked[job.id].lines;
      if (!lines.length) return setError(`Add a charge for ${job.vehicle?.registration}.`);
      if (lines.some((line) => !(Number(line.amount) > 0))) return setError(`Enter an amount above zero for every charge on ${job.vehicle?.registration}.`);
    }
    if (off >= gross && off > 0) return setError('The discount must be less than the total of the charges.');
    const received = paid ? Number(pay.amount) : 0;
    if (paid && !(received > 0)) return setError('Enter the amount received, or untick "Payment received now".');
    if (paid && received > grand) return setError(`That is more than the invoice total of ${formatMoney(grand)}.`);

    setSaving(true);
    try {
      await onSubmit({
        customerId: customer.id,
        dueDate: dueDate || undefined,
        notes,
        discount: off || undefined,
        discountReason,
        vehicles: chosen.map((job) => ({
          jobId: job.id,
          lines: picked[job.id].lines.map((line) => ({ type: line.type, description: line.description, amount: Number(line.amount) })),
        })),
        payment: paid ? { amount: received, method: pay.method, receivedAt: pay.receivedAt, transactionRef: pay.transactionRef, note: pay.note, proof: pay.proof, requestId: requestId.current } : undefined,
      });
      onClose();
    } catch (error_) {
      setError(error_.message || 'The invoice could not be created.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close multi-vehicle invoice form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="multi-invoice-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{customer.name}</p>
            <h2 className="drawer__title" id="multi-invoice-title">Multi-vehicle invoice</h2>
            <p className="drawer__subtitle">One invoice number for several vehicles. Tick the vehicles and list what each one is charged for.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={submit}>
          {vehicles.length < 2 ? <p className="panel__note">This customer needs at least two finished installations for a multi-vehicle invoice.</p> : null}

          {vehicles.map((job) => {
            const row = picked[job.id];
            if (!row) return null;
            return (
              <fieldset key={job.id} className="field" style={{ border: '1px solid var(--line, #e5e7eb)', borderRadius: 8, padding: 12, marginBottom: 12 }}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 600 }}>
                  <input type="checkbox" checked={row.on} onChange={(event) => setVehicle(job.id, { on: event.target.checked })} />
                  {job.vehicle?.registration || job.reference}{job.vehicle?.label ? ` · ${job.vehicle.label}` : ''}
                  {row.on ? <span style={{ marginLeft: 'auto' }}>{formatMoney(vehicleTotal(job.id))}</span> : null}
                </label>
                {row.on ? (
                  <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
                    {row.lines.map((line, index) => (
                      <div key={index} style={{ display: 'grid', gridTemplateColumns: '140px 1fr 110px auto', gap: 6 }}>
                        <select className="input" value={line.type} onChange={(event) => setLine(job.id, index, { type: event.target.value })} aria-label="Charge type">
                          {TYPES.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
                        </select>
                        <input className="input" maxLength={200} placeholder="Note (optional)" value={line.description} onChange={(event) => setLine(job.id, index, { description: event.target.value })} />
                        <input className="input" type="number" min="1" step="1" placeholder="Amount" value={line.amount} onChange={(event) => setLine(job.id, index, { amount: event.target.value })} aria-label="Amount" />
                        <button type="button" className="btn btn--outline btn--small" onClick={() => removeLine(job.id, index)} disabled={row.lines.length === 1} aria-label="Remove charge">×</button>
                      </div>
                    ))}
                    <div><button type="button" className="btn btn--outline btn--small" onClick={() => addLine(job.id)}>+ Add charge</button></div>
                  </div>
                ) : null}
              </fieldset>
            );
          })}

          <div className="field-grid">
            <label className="field">
              <span className="field__label">Discount / deduction (optional)</span>
              <input className="input" type="number" min="0" step="1" value={discount} onChange={(event) => setDiscount(event.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">Reason (e.g. agent commission)</span>
              <input className="input" maxLength={200} value={discountReason} onChange={(event) => setDiscountReason(event.target.value)} />
            </label>
          </div>
          {off > 0 ? <p className="field__hint">Charges {formatMoney(gross)} − discount {formatMoney(off)}. The discount is shared across the vehicles by their parts.</p> : null}
          <p style={{ fontSize: 18, fontWeight: 700 }}>Grand total: {formatMoney(grand)}</p>

          <div className="field-grid">
            <label className="field">
              <span className="field__label">Due date</span>
              <input className="input" type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
            </label>
            <label className="field">
              <span className="field__label">Note on the invoice</span>
              <input className="input" maxLength={400} value={notes} onChange={(event) => setNotes(event.target.value)} />
            </label>
          </div>

          <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '8px 0' }}>
            <input type="checkbox" checked={paid} onChange={(event) => { setPaid(event.target.checked); if (event.target.checked && !pay.amount) setPay((c) => ({ ...c, amount: String(grand) })); }} />
            Payment received now (one payment, shared out by each vehicle's part of the total)
          </label>

          {paid ? (
            <div className="field-grid">
              <label className="field">
                <span className="field__label">Amount received</span>
                <input className="input" type="number" min="1" step="1" value={pay.amount} onChange={(event) => setPay((c) => ({ ...c, amount: event.target.value }))} />
              </label>
              <label className="field">
                <span className="field__label">Payment method</span>
                <select className="input" value={pay.method} onChange={(event) => setPay((c) => ({ ...c, method: event.target.value }))}>
                  {PAYMENT_METHOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Date received</span>
                <input className="input" type="date" value={pay.receivedAt} max={today()} onChange={(event) => setPay((c) => ({ ...c, receivedAt: event.target.value }))} />
              </label>
              <label className="field">
                <span className="field__label">Transaction reference</span>
                <input className="input" maxLength={120} value={pay.transactionRef} onChange={(event) => setPay((c) => ({ ...c, transactionRef: event.target.value }))} />
              </label>
              <ProofField value={pay.proof} onChange={(proof) => setPay((c) => ({ ...c, proof }))} />
            </div>
          ) : null}

          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving || chosen.length < 2}>{saving ? 'Creating…' : 'Create invoice'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
