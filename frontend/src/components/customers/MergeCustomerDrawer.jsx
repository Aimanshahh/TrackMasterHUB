import { useState } from 'react';

import { mergeCustomer } from '../../lib/api.js';
import CustomerPicker from './CustomerPicker.jsx';

/** Moves everything from this customer onto another one (for the same person entered twice), then removes this one. */
export default function MergeCustomerDrawer({ customer, open, onClose, onMerged }) {
  const [intoId, setIntoId] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  if (!open) return null;

  async function submit(event) {
    event.preventDefault();
    if (!intoId) return;
    if (intoId === customer.id) { setError('Choose a different customer.'); return; }
    if (!window.confirm(`Move everything from ${customer.name} onto the customer you picked, and remove ${customer.name}? This cannot be undone.`)) return;
    setSaving(true);
    setError(null);
    try {
      await mergeCustomer(customer.id, intoId);
      onMerged(intoId);
    } catch (err) {
      setError(err.message || 'The customers could not be merged.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close merge form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="merge-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{customer.name} · {customer.phone}</p>
            <h2 className="drawer__title" id="merge-title">Merge into another customer</h2>
            <p className="drawer__subtitle">Use this when the same person was entered twice. All vehicles, invoices, payments, calls and history move to the customer you pick, and this duplicate is removed.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={submit}>
          <div className="field field--full">
            <span className="field__label">Keep this customer <i>Required</i></span>
            <CustomerPicker value={intoId} onChange={setIntoId} required />
            <span className="field__hint">Search by name or phone. The customer you pick keeps its own details; any blanks are filled from this one, and both phone numbers are kept.</span>
          </div>
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving || !intoId}>{saving ? 'Merging…' : 'Merge customers'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
