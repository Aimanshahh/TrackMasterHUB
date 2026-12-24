import { useEffect, useState } from 'react';

import { PAYMENT_METHOD_OPTIONS } from '../../app/billing.js';
import { formatMoney } from '../../lib/format.js';
import ProofField from './ProofField.jsx';

const today = () => new Date().toISOString().slice(0, 10);

/**
 * Takes the money for a finished installation. The invoice is created and issued for the agreed price
 * and the payment is recorded against it in one step; a part payment leaves the balance open.
 */
export default function JobPaymentDrawer({ job, onClose, onSubmit }) {
  const price = job.quotedPrice ?? '';
  const [form, setForm] = useState({ invoiceAmount: String(price), discount: '', amount: String(price), method: 'cash', receivedAt: today(), transactionRef: '', note: '' });
  const [saving, setSaving] = useState(false);
  const [proof, setProof] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const invoiceAmount = Number(form.invoiceAmount);
  const discount = Number(form.discount) || 0;
  const payable = Math.max(0, (Number.isFinite(invoiceAmount) ? invoiceAmount : 0) - discount);
  const amount = Number(form.amount);
  const remaining = Math.max(0, payable - (Number.isFinite(amount) ? amount : 0));

  async function submit(event) {
    event.preventDefault();
    setError(null);
    if (!Number.isFinite(invoiceAmount) || invoiceAmount <= 0) return setError('Enter the price this installation is billed at.');
    if (!Number.isFinite(amount) || amount <= 0) return setError('Enter the amount the customer paid.');
    if (discount < 0 || discount >= invoiceAmount) return setError('The discount must be less than the price billed.');
    if (amount > payable) return setError('The amount received cannot be more than the price after discount.');
    setSaving(true);
    try {
      await onSubmit(job.id, { invoiceAmount, discount, amount, method: form.method, receivedAt: form.receivedAt, transactionRef: form.transactionRef, note: form.note, proof });
      onClose();
    } catch (error_) {
      setError(error_.message || 'The payment could not be recorded.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close payment form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="job-pay-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{job.reference} · {job.customerName || 'Customer'}</p>
            <h2 className="drawer__title" id="job-pay-title">Record payment</h2>
            <p className="drawer__subtitle">{[job.registration, job.vehicleLabel, job.packageName && `${job.packageName} package`].filter(Boolean).join(' · ')}. An invoice is created for you and the payment is recorded against it.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={submit}>
          <div className="field-grid">
            <label className="field">
              <span className="field__label">Price billed <i>Required</i></span>
              <div className="money-input"><em aria-hidden="true">PKR</em><input className="input" type="number" min="1" step="1" inputMode="decimal" required value={form.invoiceAmount} onChange={(event) => setForm((current) => ({ ...current, invoiceAmount: event.target.value, amount: Number(current.amount) === Math.max(0, Number(current.invoiceAmount) - (Number(current.discount) || 0)) ? String(Math.max(0, Number(event.target.value) - (Number(current.discount) || 0))) : current.amount }))} /></div>
              {job.quotedPrice == null ? <span className="field__hint">No price was agreed on the sale, so enter it here.</span> : null}
            </label>
            <label className="field">
              <span className="field__label">Discount</span>
              <div className="money-input"><em aria-hidden="true">PKR</em><input className="input" type="number" min="0" step="1" inputMode="decimal" placeholder="0" value={form.discount} onChange={(event) => setForm((current) => {
                const next = Math.max(0, Number(current.invoiceAmount) - (Number(event.target.value) || 0));
                const wasFull = Number(current.amount) === Math.max(0, Number(current.invoiceAmount) - (Number(current.discount) || 0));
                return { ...current, discount: event.target.value, amount: wasFull ? String(next) : current.amount };
              })} /></div>
              <span className="field__hint">{discount > 0 ? `Customer pays ${formatMoney(payable)} after discount.` : 'Optional. Taken off the price billed.'}</span>
            </label>
            <label className="field">
              <span className="field__label">Amount received <i>Required</i></span>
              <div className="money-input"><em aria-hidden="true">PKR</em><input className="input" type="number" min="1" step="1" inputMode="decimal" required value={form.amount} onChange={update('amount')} autoFocus /></div>
            </label>
            <label className="field">
              <span className="field__label">Method</span>
              <select className="input" value={form.method} onChange={update('method')}>
                {PAYMENT_METHOD_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Date received</span>
              <input className="input" type="date" value={form.receivedAt} max={today()} onChange={update('receivedAt')} />
            </label>
            <label className="field field--full">
              <span className="field__label">Reference</span>
              <input className="input" maxLength={120} placeholder="Cheque number, bank reference or transaction id" value={form.transactionRef} onChange={update('transactionRef')} />
            </label>
            <ProofField value={proof} onChange={setProof} />
          </div>
          <p className="pay-outcome" data-state={remaining === 0 ? 'settled' : 'open'} role="status">
            {remaining === 0 ? 'This settles the installation in full.' : `${formatMoney(remaining)} will remain to be collected on this invoice.`}
          </p>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Recording…' : 'Record payment'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
