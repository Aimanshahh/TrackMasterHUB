import { useEffect, useState } from 'react';

import { updateCustomer } from '../../lib/api.js';

/** Lets the owner correct a customer's name, phone and contact details. Requests already sent to Operations follow the change. */
export default function EditCustomerDrawer({ customer, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: customer.name ?? '',
    phone: customer.phone ?? '',
    email: customer.email ?? '',
    company: customer.company ?? '',
    category: customer.category ?? '',
  });
  const [duplicates, setDuplicates] = useState([]);
  const [confirmed, setConfirmed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [saving, onClose]);

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  async function submit(event) {
    event.preventDefault();
    setError(null);
    if (!form.name.trim()) { setError('The customer needs a name.'); return; }
    setSaving(true);
    try {
      const payload = await updateCustomer(customer.id, { ...form, confirmDuplicate: confirmed });
      onSaved(payload.data.customer);
      onClose();
    } catch (saveError) {
      if (saveError.code === 'CONFLICT' && saveError.details?.duplicates) setDuplicates(saveError.details.duplicates);
      setError(saveError.message || 'The customer could not be updated.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close editor" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="edit-customer-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">Customer</p>
            <h2 className="drawer__title" id="edit-customer-title">Edit customer</h2>
            <p className="drawer__subtitle">Name and phone changes also update the requests already sent to Operations.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>
        <form className="drawer__form" onSubmit={submit}>
          <div className="field-grid">
            <label className="field field--full"><span className="field__label">Name <i>Required</i></span><input className="input" value={form.name} onChange={update('name')} maxLength={200} required autoFocus /></label>
            <label className="field"><span className="field__label">Phone</span><input className="input" inputMode="tel" value={form.phone} onChange={update('phone')} maxLength={60} /></label>
            <label className="field"><span className="field__label">Email</span><input className="input" type="email" value={form.email} onChange={update('email')} maxLength={240} /></label>
            <label className="field"><span className="field__label">Business</span><input className="input" value={form.company} onChange={update('company')} maxLength={200} /></label>
            <label className="field">
              <span className="field__label">Category</span>
              <select className="input" value={form.category} onChange={update('category')}>
                <option value="">Not set</option>
                {['Individual', 'Fleet', 'Corporate', 'Dealer', 'Other'].map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            </label>
          </div>
          {duplicates.length ? (
            <label className="field field--check">
              <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
              <span>This is a different customer from {duplicates[0].name}{duplicates[0].owner ? ` (${duplicates[0].owner})` : ''}. Save this number anyway.</span>
            </label>
          ) : null}
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>{saving ? 'Saving…' : 'Save changes'}</button>
          </footer>
        </form>
      </section>
    </div>
  );
}
