import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { createSelfInstallation, fetchSelfInstallOptions, searchSelfInstallCustomers } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

/** A technician sells and installs on the spot: pick or create the customer, then the job opens in their normal installation flow. */
export default function TechnicianSelfInstallPage() {
  useDocumentTitle('New installation');
  const navigate = useNavigate();
  const [options, setOptions] = useState(null);
  const [mode, setMode] = useState('new');
  const [query, setQuery] = useState('');
  const [found, setFound] = useState([]);
  const [customer, setCustomer] = useState(null);
  const [form, setForm] = useState({ name: '', phone: '', company: '', vehicleLabel: '', vehicleRegistration: '', station: '', packageKey: '', deviceOwnership: 'company', notes: '' });
  const [ticked, setTicked] = useState([]);
  const [features, setFeatures] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetchSelfInstallOptions().then((p) => { setOptions(p.data); setForm((c) => ({ ...c, station: p.data.station })); }).catch((e) => setError(e.message));
  }, []);

  useEffect(() => {
    if (mode !== 'existing' || customer || query.trim().length < 2) { setFound([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(() => searchSelfInstallCustomers(query.trim(), { signal: controller.signal }).then((p) => setFound(p.data ?? [])).catch(() => {}), 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, mode, customer]);

  const set = (key) => (event) => setForm((c) => ({ ...c, [key]: event.target.value }));
  const pkg = options?.packages.find((p) => p.key === form.packageKey);

  function pickPackage(event) {
    const key = event.target.value;
    const next = options.packages.find((p) => p.key === key);
    setForm((c) => ({ ...c, packageKey: key }));
    setTicked((next?.checklist ?? []).filter((item) => !item.unchecked).map((item) => item.key));
  }

  async function submit(event, confirmDuplicate = false) {
    event?.preventDefault();
    setError('');
    if (mode === 'existing' && !customer) { setError('Search and choose the customer, or switch to a new customer.'); return; }
    setBusy(true);
    try {
      const out = await createSelfInstallation({
        customerId: mode === 'existing' ? customer.id : undefined,
        newCustomer: mode === 'new' ? { name: form.name, phone: form.phone, company: form.company } : undefined,
        vehicleLabel: form.vehicleLabel, vehicleRegistration: form.vehicleRegistration, station: form.station,
        packageKey: form.packageKey, packageChecklist: ticked, deviceOwnership: form.deviceOwnership, notes: form.notes,
        packageFeatures: features.split(',').map((x) => x.trim()).filter(Boolean), confirmDuplicate,
      });
      navigate(`/technician/installations/${out.data.jobId}`);
    } catch (err) {
      if (err.status === 409 && /already open/.test(err.message) && window.confirm(`${err.message}\n\nCreate it anyway?`)) { setBusy(false); return submit(null, true); }
      setError(err.message);
    } finally { setBusy(false); }
  }

  return (
    <div className="tech-page tech-page--detail">
      <Link className="tech-back" to="/technician/installations">← All jobs</Link>
      <section className="tech-detail-head">
        <h1>New installation</h1>
        <p className="tech-detail-head__meta">Sell and install on the spot. The job is assigned to you and follows the normal steps: pick your device and SIM from your stock, run the tests, submit for review.</p>
      </section>
      {error ? <div className="tech-message tech-message--error" role="alert">{error}</div> : null}
      <form className="tech-section" onSubmit={submit}>
        <h2>Customer</h2>
        <div className="redo-fault" role="radiogroup" aria-label="Customer">
          <label className={mode === 'new' ? 'is-on' : ''}><input type="radio" checked={mode === 'new'} onChange={() => setMode('new')} /><strong>New customer</strong></label>
          <label className={mode === 'existing' ? 'is-on' : ''}><input type="radio" checked={mode === 'existing'} onChange={() => setMode('existing')} /><strong>Existing customer</strong></label>
        </div>
        {mode === 'new' ? (
          <>
            <label className="field"><span className="field__label">Name <i>Required</i></span><input className="input" required minLength={2} value={form.name} onChange={set('name')} /></label>
            <label className="field"><span className="field__label">Phone <i>Required</i></span><input className="input" required type="tel" value={form.phone} onChange={set('phone')} /></label>
            <label className="field"><span className="field__label">Company</span><input className="input" value={form.company} onChange={set('company')} /></label>
          </>
        ) : customer ? (
          <p><strong>{customer.name}</strong> · {customer.phone} <button type="button" className="ops-link" onClick={() => { setCustomer(null); setQuery(''); }}>Change</button></p>
        ) : (
          <label className="field"><span className="field__label">Search by name or phone</span>
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
            {found.map((row) => <button key={row.id} type="button" className="ops-link" style={{ display: 'block', padding: '8px 0' }} onClick={() => setCustomer(row)}>{row.name} · {row.phone}</button>)}
          </label>
        )}

        <h2>Vehicle</h2>
        <label className="field"><span className="field__label">Vehicle name <i>Required</i></span><input className="input" required value={form.vehicleLabel} onChange={set('vehicleLabel')} placeholder="e.g. Toyota Corolla" /></label>
        <label className="field"><span className="field__label">Registration <i>Required</i></span><input className="input" required value={form.vehicleRegistration} onChange={set('vehicleRegistration')} /></label>
        <label className="field"><span className="field__label">Station / location <i>Required</i></span><input className="input" required value={form.station} onChange={set('station')} /></label>

        <h2>Package</h2>
        <label className="field"><span className="field__label">Package <i>Required</i></span>
          <select className="input" required value={form.packageKey} onChange={pickPackage}>
            <option value="">Choose a package</option>
            {(options?.packages ?? []).map((p) => <option key={p.key} value={p.key}>{p.name} · {formatMoney(p.price)}</option>)}
          </select>
        </label>
        {pkg ? (
          <div className="field"><span className="field__label">What the customer is getting</span>
            {pkg.checklist.map((item) => (
              <label className="ops-check" key={item.key}>
                <input type="checkbox" checked={ticked.includes(item.key)} onChange={() => setTicked((c) => (c.includes(item.key) ? c.filter((k) => k !== item.key) : [...c, item.key]))} /><span>{item.label}</span>
              </label>
            ))}
          </div>
        ) : null}
        {form.packageKey === 'customize' ? <label className="field"><span className="field__label">Features agreed (comma separated) <i>Required</i></span><input className="input" required value={features} onChange={(e) => setFeatures(e.target.value)} /></label> : null}
        <label className="field"><span className="field__label">Device belongs to</span>
          <select className="input" value={form.deviceOwnership} onChange={set('deviceOwnership')}><option value="company">Company</option><option value="customer">Customer</option></select>
        </label>
        <label className="field"><span className="field__label">Note</span><input className="input" maxLength={500} value={form.notes} onChange={set('notes')} /></label>
        <p className="field__hint">The price is the admin’s standard rate for the package. Operations is told about this job.</p>
        <button type="submit" className="btn btn--primary" disabled={busy || !options}>{busy ? 'Creating…' : 'Create and start installation'}</button>
      </form>
    </div>
  );
}
