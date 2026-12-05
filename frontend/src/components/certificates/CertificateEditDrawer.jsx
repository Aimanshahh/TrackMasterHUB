import { useEffect, useState } from 'react';

import { toInputDate } from '../../lib/dates.js';
import { editCertificateRecord } from '../../lib/api.js';

/**
 * Corrects the details printed on an active certificate. The certificate keeps its number;
 * it is marked as edited, and the register shows when.
 */
export default function CertificateEditDrawer({ certificate, onClose, onDone }) {
  const [form, setForm] = useState({
    name: certificate.customer.name,
    phone: certificate.customer.phone,
    cnic: certificate.customer.cnic,
    address: certificate.customer.address,
    showCnic: certificate.showCnic,
    registration: certificate.vehicle.registration,
    makeModel: certificate.vehicle.makeModel,
    colour: certificate.vehicle.colour,
    engineNo: certificate.vehicle.engineNo,
    chassisNo: certificate.vehicle.chassisNo,
    deviceImei: certificate.vehicle.deviceImei,
    installedAt: toInputDate(certificate.installedAt),
    expiresAt: toInputDate(certificate.expiresAt),
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape' && !saving) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, saving]);

  async function submit(event) {
    event.preventDefault();
    setError(null);
    if (!form.name.trim()) return setError('The customer name cannot be empty.');
    if (!form.registration.trim()) return setError('The registration number cannot be empty.');
    setSaving(true);
    try {
      const payload = await editCertificateRecord(certificate.id, {
        customer: { name: form.name, phone: form.phone, cnic: form.cnic, address: form.address },
        vehicle: { registration: form.registration, makeModel: form.makeModel, colour: form.colour, engineNo: form.engineNo, chassisNo: form.chassisNo, deviceImei: form.deviceImei },
        showCnic: form.showCnic,
        installedAt: form.installedAt || undefined,
        expiresAt: form.expiresAt || undefined,
      });
      await onDone(payload.data.certificate);
    } catch (error_) {
      setError(error_.message || 'The certificate could not be updated.');
      setSaving(false);
    }
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={saving ? undefined : onClose} aria-label="Close edit form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="cert-edit-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{certificate.vehicle.registration}</p>
            <h2 className="drawer__title" id="cert-edit-title">Edit certificate {certificate.number}</h2>
            <p className="drawer__subtitle">The certificate keeps its number. The register will show that it was edited.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={submit}>
          <div className="drawer__section-label">Customer</div>
          <div className="field-grid">
            <label className="field"><span className="field__label">Name</span><input className="input" maxLength={200} value={form.name} onChange={update('name')} required /></label>
            <label className="field"><span className="field__label">Phone number</span><input className="input" type="tel" maxLength={60} value={form.phone} onChange={update('phone')} /></label>
            <label className="field"><span className="field__label">CNIC</span><input className="input" maxLength={20} value={form.cnic} onChange={update('cnic')} /></label>
            <label className="cert-check"><input type="checkbox" checked={form.showCnic} onChange={(event) => setForm((c) => ({ ...c, showCnic: event.target.checked }))} /><span>Print CNIC on certificate</span></label>
            <label className="field field--full"><span className="field__label">Address</span><input className="input" maxLength={400} value={form.address} onChange={update('address')} /></label>
          </div>

          <div className="drawer__section-label">Vehicle</div>
          <div className="field-grid">
            <label className="field"><span className="field__label">Registration no.</span><input className="input" maxLength={60} value={form.registration} onChange={update('registration')} required /></label>
            <label className="field"><span className="field__label">Make / model</span><input className="input" maxLength={120} value={form.makeModel} onChange={update('makeModel')} /></label>
            <label className="field"><span className="field__label">Colour</span><input className="input" maxLength={40} value={form.colour} onChange={update('colour')} /></label>
            <label className="field"><span className="field__label">Engine no.</span><input className="input" maxLength={60} value={form.engineNo} onChange={update('engineNo')} /></label>
            <label className="field"><span className="field__label">Chassis no.</span><input className="input" maxLength={60} value={form.chassisNo} onChange={update('chassisNo')} /></label>
            <label className="field"><span className="field__label">Tracker IMEI</span><input className="input" maxLength={20} value={form.deviceImei} onChange={update('deviceImei')} /></label>
            <label className="field"><span className="field__label">Installed on</span><input className="input" type="date" value={form.installedAt} onChange={update('installedAt')} /></label>
            <label className="field"><span className="field__label">Valid until</span><input className="input" type="date" value={form.expiresAt} onChange={update('expiresAt')} /></label>
          </div>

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
