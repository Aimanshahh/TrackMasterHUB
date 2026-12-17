import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import StationField from '../../components/operations/StationField.jsx';
import { useDevices, useKnownStations, useSims, useTechnicians } from '../../hooks/useOperations.js';
import { usePackages } from '../../hooks/usePackages.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { fetchUsers, recordPastInstallation, searchDeskCustomers } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

const today = () => new Date().toISOString().slice(0, 10);

const blank = () => ({
  customerMode: 'existing', customer: null, customerQuery: '', newName: '', newPhone: '', newCompany: '',
  registration: '', label: '', station: '', engineNo: '', chassisNo: '', colour: '',
  installedOn: today(), technicianId: '', placement: '', address: '',
  killStatus: '', killReason: '', note: '',
  imei: '', deviceModel: '', simNumber: '', network: '',
  packageKey: '', price: '', features: '', deviceOwnership: 'company', soldById: '',
  agentSource: 'direct', agentName: '', agentPhone: '', commission: '',
  createInvoice: true, discount: '', paidAmount: '', paymentMethod: 'cash', paidOn: today(), payTechnician: true,
});

function Section({ title, hint, children }) {
  return (
    <section className="panel">
      <div className="panel__head"><div><h2 className="panel__title">{title}</h2>{hint ? <p className="panel__meta">{hint}</p> : null}</div></div>
      <div className="panel__body"><div className="field-grid">{children}</div></div>
    </section>
  );
}

function Field({ label, required, hint, full, children }) {
  return (
    <label className={full ? 'field field--full' : 'field'}>
      <span className="field__label">{label}{required ? <i> *</i> : null}</span>
      {children}
      {hint ? <span className="field__hint">{hint}</span> : null}
    </label>
  );
}

/**
 * Admin screen for an installation that was carried out in a hurry and never logged. It asks for everything the
 * normal route collects (sale, technician's report, approval, invoice) and records a finished, approved installation
 * dated the day the work was really done.
 */
export default function RecordInstallationPage() {
  useDocumentTitle('Record an installation');
  const technicians = useTechnicians({ activeOnly: true });
  const devices = useDevices({ limit: 100 });
  const sims = useSims({ limit: 100 });
  const packages = usePackages();
  const stations = useKnownStations([technicians.rows, devices.rows, sims.rows]);
  const [salespeople, setSalespeople] = useState([]);
  const [form, setForm] = useState(blank);
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));
  const put = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    fetchUsers().then((payload) => setSalespeople((payload.data ?? []).filter((user) => user.role === 'salesperson' && user.active !== false))).catch(() => {});
  }, []);

  useEffect(() => {
    if (form.customer || form.customerMode !== 'existing' || form.customerQuery.trim().length < 2) { setFound([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchDeskCustomers(form.customerQuery.trim(), { signal: controller.signal }).then((payload) => setFound(payload.data ?? [])).catch(() => {});
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form.customerQuery, form.customer, form.customerMode]);

  const selectedPackage = useMemo(() => packages.rows.find((row) => row.key === form.packageKey), [packages.rows, form.packageKey]);
  const freeDevices = useMemo(() => (devices.rows ?? []).filter((row) => !row.job && ['in_stock', 'assigned'].includes(row.status)), [devices.rows]);

  function pickPackage(event) {
    const key = event.target.value;
    const row = packages.rows.find((entry) => entry.key === key);
    setForm((current) => ({ ...current, packageKey: key, price: current.price || (row?.price ? String(row.price) : '') }));
  }

  async function submit(event, confirmDuplicate = false) {
    event?.preventDefault();
    setError('');
    if (form.customerMode === 'existing' && !form.customer) { setError('Choose the customer, or switch to "New customer".'); return; }
    setBusy(true);
    const payload = {
      installedOn: form.installedOn,
      customerId: form.customerMode === 'existing' ? form.customer?.id : undefined,
      newCustomer: form.customerMode === 'new' ? { name: form.newName, phone: form.newPhone, company: form.newCompany } : undefined,
      vehicle: { registration: form.registration, label: form.label, station: form.station, engineNo: form.engineNo, chassisNo: form.chassisNo, colour: form.colour },
      technicianId: form.technicianId,
      device: { imei: form.imei, model: form.deviceModel },
      sim: { number: form.simNumber, network: form.network },
      installation: { placement: form.placement, address: form.address },
      engineKill: { status: form.killStatus, reason: form.killReason },
      package: { key: form.packageKey, price: form.price, deviceOwnership: form.deviceOwnership, features: form.features.split(',').map((item) => item.trim()).filter(Boolean) },
      soldById: form.soldById || undefined,
      agent: { source: form.agentSource, name: form.agentName, phone: form.agentPhone, commission: form.commission || 0 },
      invoice: { create: form.createInvoice, discount: form.discount || undefined, paidAmount: form.paidAmount || undefined, paymentMethod: form.paymentMethod, paidOn: form.paidOn },
      payTechnician: form.payTechnician,
      note: form.note,
      confirmDuplicate,
    };
    try {
      const result = await recordPastInstallation(payload);
      setDone(result.data);
    } catch (err) {
      if (err.status === 409 && /already has an installation/.test(err.message) && window.confirm(`${err.message}\\n\\nRecord it anyway?`)) {
        setBusy(false);
        return submit(null, true);
      }
      setError(err.message ?? 'The installation could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="app-page">
        <header className="app-page-head"><p className="app-page-head__eyebrow">FIELD</p><h1>Installation recorded</h1></header>
        <section className="panel"><div className="panel__body">
          <p className="panel__note"><strong>{done.job.vehicle.registration}</strong> for {done.job.customerName} is now a finished, approved installation ({done.job.reference}).
            The device and SIM are recorded as fitted{done.earning ? ', the technician is credited' : ''}{done.invoice ? `, and invoice ${done.invoice.reference} is ${done.paid ? 'issued with the payment recorded' : 'waiting for payment'}` : ''}.</p>
          <p className="panel__note" style={{ marginTop: 10 }}>{done.job.microphone?.required ? 'This package includes the microphone, so Operations has been asked to assign a number. ' : ''}</p>
          <div className="customer-actions" style={{ marginTop: 14, display: 'flex', gap: 10 }}>
            <Link className="btn btn--outline btn--small" to={`/admin/customers/${done.customerId}`}>Open the customer</Link>
            <button type="button" className="btn btn--primary btn--small" onClick={() => { setDone(null); setForm(blank()); }}>Record another</button>
          </div>
        </div></section>
      </div>
    );
  }

  const customize = form.packageKey === 'customize';

  return (
    <form className="app-page" onSubmit={submit}>
      <header className="app-page-head">
        <p className="app-page-head__eyebrow">FIELD</p>
        <h1>Record an installation</h1>
        <p>For an installation that was done without being logged. Fill in what was fitted and what was agreed; it is saved as finished and approved, dated the day the work was done. Fields marked * are required.</p>
      </header>

      <Section title="Customer">
        <div className="field field--full">
          <div style={{ display: 'flex', gap: 16, fontSize: 12 }}>
            <label><input type="radio" name="cm" checked={form.customerMode === 'existing'} onChange={() => put('customerMode', 'existing')} /> Existing customer</label>
            <label><input type="radio" name="cm" checked={form.customerMode === 'new'} onChange={() => put('customerMode', 'new')} /> New customer</label>
          </div>
        </div>
        {form.customerMode === 'existing' ? (
          form.customer ? (
            <Field label="Customer" full>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <strong>{form.customer.name}</strong><span>{form.customer.phone}</span>
                <button type="button" className="ops-link" onClick={() => setForm((current) => ({ ...current, customer: null, customerQuery: '' }))}>Change</button>
              </div>
            </Field>
          ) : (
            <Field label="Search by name, phone or vehicle number" required full hint={found.length ? undefined : 'Type at least two letters.'}>
              <input className="input" value={form.customerQuery} onChange={set('customerQuery')} autoComplete="off" />
              {found.length ? (
                <div className="panel" style={{ marginTop: 4 }}>
                  {found.map((row) => (
                    <button key={row.id} type="button" className="ops-link" style={{ display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px' }} onClick={() => put('customer', row)}>
                      {row.name} · {row.phone}{row.vehicleCount !== undefined ? ` · ${row.vehicleCount} vehicle(s)` : ''}
                    </button>
                  ))}
                </div>
              ) : null}
            </Field>
          )
        ) : (
          <>
            <Field label="Name" required><input className="input" value={form.newName} onChange={set('newName')} maxLength={200} /></Field>
            <Field label="Phone" required><input className="input" value={form.newPhone} onChange={set('newPhone')} maxLength={60} /></Field>
            <Field label="Company (optional)" full><input className="input" value={form.newCompany} onChange={set('newCompany')} maxLength={200} /></Field>
          </>
        )}
      </Section>

      <Section title="Vehicle">
        <Field label="Registration (VRN)" required><input className="input" value={form.registration} onChange={set('registration')} maxLength={60} /></Field>
        <Field label="Make and model" required><input className="input" value={form.label} onChange={set('label')} maxLength={120} placeholder="Toyota Corolla 2019" /></Field>
        <StationField value={form.station} onChange={(value) => put('station', value)} stations={stations} required label="Station the vehicle was installed at" />
        <Field label="Colour"><input className="input" value={form.colour} onChange={set('colour')} maxLength={40} /></Field>
        <Field label="Engine number"><input className="input" value={form.engineNo} onChange={set('engineNo')} maxLength={60} /></Field>
        <Field label="Chassis number"><input className="input" value={form.chassisNo} onChange={set('chassisNo')} maxLength={60} /></Field>
      </Section>

      <Section title="The installation" hint="What the technician did on site.">
        <Field label="Date it was done" required><input className="input" type="date" max={today()} value={form.installedOn} onChange={set('installedOn')} required /></Field>
        <Field label="Technician who did it" required>
          <select className="input" value={form.technicianId} onChange={set('technicianId')} required>
            <option value="">Choose a technician</option>
            {technicians.rows.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}{tech.station ? ` · ${tech.station}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Where the device is fitted in the vehicle" required><input className="input" value={form.placement} onChange={set('placement')} maxLength={160} placeholder="Under the dashboard" /></Field>
        <Field label="Installation address / location" required><input className="input" value={form.address} onChange={set('address')} maxLength={400} /></Field>
        <Field label="Engine kill" required>
          <select className="input" value={form.killStatus} onChange={set('killStatus')} required>
            <option value="">Choose</option>
            <option value="implemented">Implemented</option>
            <option value="not_implemented">Not implemented</option>
          </select>
        </Field>
        {form.killStatus === 'not_implemented' ? <Field label="Why engine kill was not implemented" required><input className="input" value={form.killReason} onChange={set('killReason')} maxLength={400} /></Field> : <div />}
        <Field label="Note (optional)" full hint="Why it was not logged at the time, or anything worth remembering."><input className="input" value={form.note} onChange={set('note')} maxLength={500} /></Field>
      </Section>

      <Section title="Device and SIM" hint="A device or SIM that is not in Inventory yet is added automatically.">
        <Field label="Device IMEI" required>
          <input className="input" list="past-imeis" value={form.imei} onChange={set('imei')} inputMode="numeric" maxLength={17} autoComplete="off" />
          <datalist id="past-imeis">{freeDevices.map((row) => <option key={row.id} value={row.imei} />)}</datalist>
        </Field>
        <Field label="Device model"><input className="input" value={form.deviceModel} onChange={set('deviceModel')} maxLength={120} placeholder="AOT20" /></Field>
        <Field label="SIM number" required>
          <input className="input" list="past-sims" value={form.simNumber} onChange={set('simNumber')} inputMode="numeric" maxLength={40} autoComplete="off" />
          <datalist id="past-sims">{(sims.rows ?? []).filter((row) => !row.job).map((row) => <option key={row.id} value={row.number} />)}</datalist>
        </Field>
        <Field label="Network"><input className="input" value={form.network} onChange={set('network')} maxLength={40} placeholder="Jazz, Zong, Telenor…" /></Field>
      </Section>

      <Section title="Sale" hint="What the customer bought and who sold it.">
        <Field label="Package" required>
          <select className="input" value={form.packageKey} onChange={pickPackage} required>
            <option value="">Choose a package</option>
            {packages.rows.map((row) => <option key={row.key} value={row.key}>{row.name}{row.price ? ` · ${formatMoney(row.price)}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Price agreed (PKR)" required hint={selectedPackage?.price ? `Standard rate ${formatMoney(selectedPackage.price)}` : undefined}>
          <input className="input" type="number" min="1" step="any" value={form.price} onChange={set('price')} required />
        </Field>
        {customize ? <Field label="Features agreed (comma separated)" required full><input className="input" value={form.features} onChange={set('features')} required /></Field> : null}
        <Field label="Sold by">
          <select className="input" value={form.soldById} onChange={set('soldById')}>
            <option value="">Me (no salesperson)</option>
            {salespeople.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </select>
        </Field>
        <Field label="Device belongs to">
          <select className="input" value={form.deviceOwnership} onChange={set('deviceOwnership')}>
            <option value="company">The company</option>
            <option value="customer">The customer</option>
          </select>
        </Field>
        <Field label="Source of the sale">
          <select className="input" value={form.agentSource} onChange={set('agentSource')}>
            <option value="direct">Direct</option>
            <option value="agent">Through an agent</option>
          </select>
        </Field>
        {form.agentSource === 'agent' ? (
          <>
            <Field label="Agent name" required><input className="input" value={form.agentName} onChange={set('agentName')} maxLength={120} /></Field>
            <Field label="Agent phone"><input className="input" value={form.agentPhone} onChange={set('agentPhone')} maxLength={40} /></Field>
            <Field label="Agent commission (PKR)"><input className="input" type="number" min="0" step="any" value={form.commission} onChange={set('commission')} /></Field>
          </>
        ) : null}
      </Section>

      <Section title="Money and pay">
        <label className="field field--full"><span><input type="checkbox" checked={form.createInvoice} onChange={set('createInvoice')} /> Create and issue the invoice for this sale</span></label>
        {form.createInvoice ? (
          <>
            <Field label="Discount (PKR, optional)"><input className="input" type="number" min="0" step="any" value={form.discount} onChange={set('discount')} /></Field>
            <Field label="Already paid (PKR, optional)" hint="Records a payment against the invoice."><input className="input" type="number" min="0" step="any" value={form.paidAmount} onChange={set('paidAmount')} /></Field>
            {form.paidAmount ? (
              <>
                <Field label="Payment method">
                  <select className="input" value={form.paymentMethod} onChange={set('paymentMethod')}>
                    <option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option><option value="card">Card</option><option value="other">Other</option>
                  </select>
                </Field>
                <Field label="Date received"><input className="input" type="date" max={today()} value={form.paidOn} onChange={set('paidOn')} /></Field>
              </>
            ) : null}
          </>
        ) : null}
        <label className="field field--full"><span><input type="checkbox" checked={form.payTechnician} onChange={set('payTechnician')} /> Credit the technician's installation rate, dated the day it was done</span></label>
      </Section>

      {error ? <p className="form-alert" role="alert">{error}</p> : null}
      <div className="customer-actions" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn--outline" onClick={() => setForm(blank())} disabled={busy}>Clear</button>
        <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Recording…' : 'Record installation'}</button>
      </div>
    </form>
  );
}
