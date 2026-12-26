import { useEffect, useState } from 'react';

import { PAYMENT_METHOD_OPTIONS } from '../../app/billing.js';
import ProofField from './ProofField.jsx';

const EMPTY = { customerName: '', phone: '', registration: '', vehicleLabel: '', packageName: '', amount: '', dueDate: '', notes: '', paid: false, method: 'cash', receivedAt: '' };

/**
 * A hand-made invoice: the manager types the customer, vehicle, package and price
 * instead of billing a recorded installation. It is issued straight away so it can be
 * printed, and payments are then recorded on it like on any other invoice.
 */
export default function CustomInvoiceDrawer({ open, onClose, onSubmit }) {
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const [proof, setProof] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!open) return;
    setForm(EMPTY);
    setProof(null);
    setError(null);
    setSaving(false);
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setError(null);
    const amount = Number(form.amount);
    if (!form.customerName.trim()) return setError('Enter the customer name.');
    if (!form.phone.trim()) return setError('Enter the customer phone number.');
    if (!form.registration.trim()) return setError('Enter the vehicle number.');
    if (!form.packageName.trim()) return setError('Enter the package.');
    if (!Number.isFinite(amount) || amount <= 0) return setError('Enter the package price.');

    setSaving(true);
    try {
      await onSubmit({
        manual: {
          customerName: form.customerName,
          phone: form.phone,
          registration: form.registration,
          vehicleLabel: form.vehicleLabel,
          packageName: form.packageName,
        },
        amount,
        dueDate: form.dueDate || undefined,
        notes: form.notes,
      }, form.paid ? { method: form.method, receivedAt: form.receivedAt, proof } : null);
      onClose();
    } catch (error_) {
      setError(error_.message || 'The invoice could not be created.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close custom invoice form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="custom-invoice-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Invoices</p>
            <h2 className="drawer__title" id="custom-invoice-title">Custom invoice</h2>
            <p className="drawer__subtitle">Type in the details yourself. The invoice is issued straight away and can be printed.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={submit}>
          <div className="drawer__section-label">Customer</div>
          <div className="field-grid">
            <label className="field">
              <span className="field__label">Customer name <i>Required</i></span>
              <input className="input" maxLength={200} value={form.customerName} onChange={update('customerName')} autoFocus required />
            </label>
            <label className="field">
              <span className="field__label">Phone number <i>Required</i></span>
              <input className="input" type="tel" maxLength={60} value={form.phone} onChange={update('phone')} required />
            </label>
          </div>

          <div className="drawer__section-label">Vehicle and package</div>
          <div className="field-grid">
            <label className="field">
              <span className="field__label">Vehicle number <i>Required</i></span>
              <input className="input" maxLength={60} placeholder="e.g. ABC-123" value={form.registration} onChange={update('registration')} required />
            </label>
            <label className="field">
              <span className="field__label">Make / model</span>
              <input className="input" maxLength={120} placeholder="e.g. Corolla" value={form.vehicleLabel} onChange={update('vehicleLabel')} />
            </label>
            <label className="field">
              <span className="field__label">Package <i>Required</i></span>
              <input className="input" maxLength={120} placeholder="e.g. Standard package" value={form.packageName} onChange={update('packageName')} required />
            </label>
            <label className="field">
              <span className="field__label">Package price <i>Required</i></span>
              <div className="money-input">
                <em aria-hidden="true">PKR</em>
                <input className="input" type="number" min="1" step="1" inputMode="decimal" value={form.amount} onChange={update('amount')} required />
              </div>
            </label>
            <label className="field">
              <span className="field__label">Due date</span>
              <input className="input" type="date" value={form.dueDate} onChange={update('dueDate')} />
            </label>
            <label className="field field--full">
              <span className="field__label">Note on the invoice</span>
              <input className="input" maxLength={400} value={form.notes} onChange={update('notes')} />
            </label>
          </div>

          <div className="drawer__section-label">Payment</div>
          <label className="check-row">
            <input type="checkbox" checked={form.paid} onChange={(event) => setForm((current) => ({ ...current, paid: event.target.checked }))} />
            <span>Already paid in full</span>
          </label>
          {form.paid ? (
            <div className="field-grid">
              <label className="field">
                <span className="field__label">Method</span>
                <select className="input" value={form.method} onChange={update('method')}>
                  {PAYMENT_METHOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="field">
                <span className="field__label">Date received</span>
                <input className="input" type="date" value={form.receivedAt} max={new Date().toISOString().slice(0, 10)} onChange={update('receivedAt')} />
              </label>
              <ProofField value={proof} onChange={setProof} />
            </div>
          ) : null}

          {error ? <p className="form-alert" role="alert">{error}</p> : null}

          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Creating…' : 'Create and issue invoice'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
