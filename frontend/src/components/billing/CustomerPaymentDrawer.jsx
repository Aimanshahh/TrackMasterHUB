import { useEffect, useState } from 'react';

import ProofField from './ProofField.jsx';
import { PAYMENT_METHOD_OPTIONS } from '../../app/billing.js';
import { formatMoney } from '../../lib/format.js';

const today = () => new Date().toISOString().slice(0, 10);

const KINDS = [
  { value: 'installation', label: 'Installation' },
  { value: 'redo', label: 'Redo' },
  { value: 'removal', label: 'Removal' },
  { value: 'other', label: 'Other charge' },
];

/**
 * Records any payment for a customer: pick the vehicle and what the payment is for, and type what was received.
 * If the vehicle has no invoice yet one is made for you; if it has, the payment goes on it. More than the bill is fine.
 */
export default function CustomerPaymentDrawer({ customer, rows, open, onClose, onSubmit, simple = false }) {
  const [proof, setProof] = useState(null);
  const [form, setForm] = useState({ jobId: '', kind: 'installation', billAmount: '', amount: '', method: 'cash', receivedAt: today(), transactionRef: '', note: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [extra, setExtra] = useState(null);

  useEffect(() => {
    if (!open) return;
    const first = rows.find((row) => row.left > 0) ?? rows[0];
    /* If only another charge is open, start on that charge. */
    const charge = !simple && !(first?.left > 0) ? first?.charges?.[0] : null;
    setForm({ jobId: first?.jobId ?? '', kind: charge?.kind ?? 'installation', billAmount: '', amount: charge ? String(charge.balance) : first?.left > 0 ? String(first.left) : '', method: 'cash', receivedAt: today(), transactionRef: '', note: '' });
    setError(null);
    setExtra(null);
    setProof(null);
    setSaving(false);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;
  const row = rows.find((item) => item.jobId === form.jobId);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const hasInvoice = form.kind === 'installation' && row?.installationInvoiced;
  const openCharge = !simple && form.kind !== 'installation' ? row?.charges?.find((item) => item.kind === form.kind) : null;

  function pickVehicle(event) {
    const next = rows.find((item) => item.jobId === event.target.value);
    setForm((current) => ({ ...current, jobId: event.target.value, amount: current.kind === 'installation' && next?.left > 0 ? String(next.left) : current.amount }));
  }

  async function submit(event, confirmOverpay = false) {
    event?.preventDefault();
    setError(null);
    if (!confirmOverpay) setExtra(null);
    if (!form.jobId && form.kind !== 'other') return setError('Choose the vehicle this payment is for.');
    if (!(Number(form.amount) > 0)) return setError('Enter the amount received.');
    setSaving(true);
    try {
      /* Without a new price, the money goes on the charge that is already open. */
      const invoiceId = form.billAmount === '' ? openCharge?.invoiceId : undefined;
      await onSubmit({ ...form, invoiceId, jobId: form.jobId || undefined, billAmount: form.billAmount === '' ? undefined : form.billAmount, confirmOverpay, proof });
      onClose();
    } catch (err) {
      /* The customer paid more than is due: ask first, then record it only if the person says yes. */
      if (err.code === 'OVERPAYMENT_CONFIRM') setExtra(err.details ?? { extra: null });
      else setError(err.message || 'The payment could not be recorded.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close payment form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="cust-pay-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{customer.name}</p>
            <h2 className="drawer__title" id="cust-pay-title">{simple ? 'Installation payment' : 'Record payment'}</h2>
            <p className="drawer__subtitle">Choose the vehicle and what the payment is for. If there is no invoice yet, one is made for you.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={submit}>
          <div className="field-grid">
            <label className="field field--full">
              <span className="field__label">Vehicle <i>{form.kind === 'other' ? 'Optional' : 'Required'}</i></span>
              <select className="input" value={form.jobId} onChange={pickVehicle}>
                {form.kind === 'other' ? <option value="">No vehicle</option> : null}
                {rows.map((item) => <option key={item.jobId} value={item.jobId}>{item.registration || item.reference}{item.label ? ` · ${item.label}` : ''}</option>)}
              </select>
              {openCharge ? <span className="field__hint">{`Open charge: ${formatMoney(openCharge.balance)} left`}</span> : null}
              {row && form.kind === 'installation' ? <span className="field__hint">{row.billed === null ? 'No price recorded yet.' : `Billed ${formatMoney(row.billed)} · received ${formatMoney(row.paid)} · left ${formatMoney(row.left)}`}</span> : null}
            </label>
            {simple ? null : <label className="field">
              <span className="field__label">Payment for</span>
              <select className="input" value={form.kind} onChange={update('kind')}>
                {KINDS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select>
            </label>}
            {simple || hasInvoice ? null : (
              <label className="field">
                <span className="field__label">Price billed (PKR)</span>
                <input className="input" type="number" min="1" step="any" value={form.billAmount} onChange={update('billAmount')} placeholder={form.kind === 'installation' && row?.billed ? String(row.billed) : 'Same as received'} />
              </label>
            )}
            <label className="field">
              <span className="field__label">Amount received (PKR) <i>Required</i></span>
              <input className="input" type="number" min="1" step="any" value={form.amount} onChange={update('amount')} required />
            </label>
            <label className="field">
              <span className="field__label">Payment method</span>
              <select className="input" value={form.method} onChange={update('method')}>{PAYMENT_METHOD_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select>
            </label>
            <label className="field">
              <span className="field__label">Date received</span>
              <input className="input" type="date" max={today()} value={form.receivedAt} onChange={update('receivedAt')} required />
            </label>
            <label className="field">
              <span className="field__label">Transaction reference</span>
              <input className="input" maxLength={120} value={form.transactionRef} onChange={update('transactionRef')} />
            </label>
            <label className="field field--full">
              <span className="field__label">Note</span>
              <input className="input" maxLength={400} value={form.note} onChange={update('note')} />
            </label>
            <ProofField value={proof} onChange={setProof} />
          </div>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {extra ? (
            <div className="form-alert" role="alertdialog" aria-live="assertive">
              <p><strong>This is more than what is due{extra.extra ? ` (PKR ${Number(extra.extra).toLocaleString('en-US')} extra)` : ''}.</strong> Do you want to record the full amount anyway?</p>
              <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                <button type="button" className="btn btn--primary btn--small" disabled={saving} onClick={() => submit(null, true)}>Yes, record it</button>
                <button type="button" className="btn btn--outline btn--small" disabled={saving} onClick={() => setExtra(null)}>No, change the amount</button>
              </div>
            </div>
          ) : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving || Boolean(extra)}>{saving ? 'Recording…' : 'Record payment'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
