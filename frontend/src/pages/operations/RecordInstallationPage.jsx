import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import StationField from '../../components/operations/StationField.jsx';
import { useDevices, useKnownStations, useSims, useTechnicians } from '../../hooks/useOperations.js';
import { usePackages } from '../../hooks/usePackages.js';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { fetchUsers, recordPastInstallation, searchDeskCustomers } from '../../lib/api.js';
import { formatMoney } from '../../lib/format.js';

const today = () => new Date().toISOString().slice(0, 10);

const blankSale = () => ({
  customerMode: 'existing', customer: null, customerQuery: '', newName: '', newPhone: '', newCompany: '',
  soldById: '', agentSource: 'direct', agentName: '', agentPhone: '', commission: '',
  createInvoice: true, payTechnician: true, note: '',
});

const blankVehicle = () => ({
  key: Math.random().toString(36).slice(2),
  registration: '', label: '', station: '', engineNo: '', chassisNo: '', colour: '',
  installedOn: today(), technicianId: '', placement: '', address: '',
  killStatus: '', killReason: '',
  imei: '', deviceModel: '', simNumber: '', network: '',
  packageKey: '', price: '', features: '', deviceOwnership: 'company',
  discount: '', paidAmount: '', paymentMethod: 'cash', paidOn: today(),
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
  const [salesState, setSalesState] = useState('loading');
  const [form, setForm] = useState(blankSale);
  const [vehicles, setVehicles] = useState(() => [blankVehicle()]);
  const [found, setFound] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(null);
  const set = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.type === 'checkbox' ? event.target.checked : event.target.value }));
  const put = (key, value) => setForm((current) => ({ ...current, [key]: value }));

  useEffect(() => {
    fetchUsers()
      .then((payload) => {
        const list = Array.isArray(payload.data?.users) ? payload.data.users : Array.isArray(payload.data) ? payload.data : [];
        setSalespeople(list.filter((user) => user.role === 'salesperson' && user.active !== false));
        setSalesState('ready');
      })
      .catch((err) => setSalesState(`Could not load salespeople: ${err.message ?? 'unknown error'}`));
  }, []);

  useEffect(() => {
    if (form.customer || form.customerMode !== 'existing' || form.customerQuery.trim().length < 2) { setFound([]); return undefined; }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchDeskCustomers(form.customerQuery.trim(), { signal: controller.signal }).then((payload) => setFound(payload.data ?? [])).catch(() => {});
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [form.customerQuery, form.customer, form.customerMode]);

  const freeDevices = useMemo(() => (devices.rows ?? []).filter((row) => !row.job && ['in_stock', 'assigned'].includes(row.status)), [devices.rows]);

  function pickPackage(v, event) {
    const key = event.target.value;
    const row = packages.rows.find((entry) => entry.key === key);
    patch(v.key, { packageKey: key, price: v.price || (row?.price ? String(row.price) : '') });
  }
  const patch = (key, changes) => setVehicles((list) => list.map((item) => (item.key === key ? { ...item, ...changes } : item)));
  const addVehicle = () => setVehicles((list) => {
    const last = list[list.length - 1];
    /* The same day, technician, station and place are usually the same for the next vehicle. */
    return [...list, { ...blankVehicle(), installedOn: last.installedOn, technicianId: last.technicianId, station: last.station, address: last.address, packageKey: last.packageKey, price: last.price, deviceOwnership: last.deviceOwnership, killStatus: last.killStatus }];
  });
  const removeVehicle = (key) => setVehicles((list) => (list.length > 1 ? list.filter((item) => item.key !== key) : list));

  async function submit(event, confirmDuplicate = false) {
    event?.preventDefault();
    setError('');
    if (form.customerMode === 'existing' && !form.customer) { setError('Choose the customer, or switch to "New customer".'); return; }
    setBusy(true);
    const payload = {
      customerId: form.customerMode === 'existing' ? form.customer?.id : undefined,
      newCustomer: form.customerMode === 'new' ? { name: form.newName, phone: form.newPhone, company: form.newCompany } : undefined,
      soldById: form.soldById || undefined,
      agent: { source: form.agentSource, name: form.agentName, phone: form.agentPhone, commission: form.commission || 0 },
      invoice: { create: form.createInvoice },
      payTechnician: form.payTechnician,
      note: form.note,
      confirmDuplicate,
      vehicles: vehicles.map((v) => ({
        installedOn: v.installedOn,
        vehicle: { registration: v.registration, label: v.label, station: v.station, engineNo: v.engineNo, chassisNo: v.chassisNo, colour: v.colour },
        technicianId: v.technicianId,
        device: { imei: v.imei, model: v.deviceModel },
        sim: { number: v.simNumber, network: v.network },
        installation: { placement: v.placement, address: v.address },
        engineKill: { status: v.killStatus, reason: v.killReason },
        package: { key: v.packageKey, price: v.price, deviceOwnership: v.deviceOwnership, features: v.features.split(',').map((item) => item.trim()).filter(Boolean) },
        invoice: { create: form.createInvoice, discount: v.discount || undefined, paidAmount: v.paidAmount || undefined, paymentMethod: v.paymentMethod, paidOn: v.paidOn },
      })),
    };
    try {
      const result = await recordPastInstallation(payload);
      setDone(result.data);
      setVehicles([blankVehicle()]);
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
          <p className="panel__note">{done.vehicles.length} vehicle{done.vehicles.length === 1 ? '' : 's'} recorded as finished, approved installations. Each device and SIM is recorded as fitted. The customer now appears in the customer list, and the manager can complete the security briefing from the Manager screen.</p>
          <ul className="panel__note" style={{ margin: '10px 0 0 18px' }}>
            {done.vehicles.map((item) => (
              <li key={item.job.reference}><strong>{item.job.vehicle.registration}</strong> · {item.job.reference}{item.earning ? ' · technician credited' : ''}{item.invoice ? ` · invoice ${item.invoice.reference} ${item.paid ? 'with payment recorded' : 'waiting for payment'}` : ''}{item.job.microphone?.required ? ' · microphone number needed' : ''}</li>
            ))}
          </ul>
          <div className="customer-actions" style={{ marginTop: 14, display: 'flex', gap: 10 }}>
            <Link className="btn btn--outline btn--small" to={`/admin/customers/${done.customerId}`}>Open the customer</Link>
            <button type="button" className="btn btn--primary btn--small" onClick={() => { setDone(null); setForm(blankSale()); setVehicles([blankVehicle()]); }}>Record another</button>
          </div>
        </div></section>
      </div>
    );
  }


  return (
    <form className="app-page" onSubmit={submit}>
      <header className="app-page-head">
        <p className="app-page-head__eyebrow">FIELD</p>
        <h1>Record installations</h1>
        <p>For installations that were done without being logged. Fill in what was fitted and what was agreed; it is saved as finished and approved, dated the day the work was done. One customer can have several vehicles: use "Add another vehicle". Fields marked * are required.</p>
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

      {vehicles.map((v, index) => {
        const vset = (key) => (event) => patch(v.key, { [key]: event.target.value });
        return (
          <div key={v.key} className="record-vehicle">
            {vehicles.length > 1 ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '18px 0 6px' }}>
                <h2 className="panel__title">Vehicle {index + 1}{v.registration ? ` · ${v.registration.toUpperCase()}` : ''}</h2>
                <button type="button" className="ops-link" onClick={() => removeVehicle(v.key)}>Remove this vehicle</button>
              </div>
            ) : null}
      <Section title="Vehicle">
        <Field label="Registration (VRN)" required><input className="input" value={v.registration} onChange={vset('registration')} maxLength={60} /></Field>
        <Field label="Make and model" required><input className="input" value={v.label} onChange={vset('label')} maxLength={120} placeholder="Toyota Corolla 2019" /></Field>
        <StationField value={v.station} onChange={(value) => patch(v.key, { station: value })} stations={stations} required label="Station the vehicle was installed at" />
        <Field label="Colour"><input className="input" value={v.colour} onChange={vset('colour')} maxLength={40} /></Field>
        <Field label="Engine number"><input className="input" value={v.engineNo} onChange={vset('engineNo')} maxLength={60} /></Field>
        <Field label="Chassis number"><input className="input" value={v.chassisNo} onChange={vset('chassisNo')} maxLength={60} /></Field>
      </Section>

      <Section title="The installation" hint="What the technician did on site.">
        <Field label="Date it was done" required><input className="input" type="date" max={today()} value={v.installedOn} onChange={vset('installedOn')} required /></Field>
        <Field label="Technician who did it" required>
          <select className="input" value={v.technicianId} onChange={vset('technicianId')} required>
            <option value="">Choose a technician</option>
            {technicians.rows.map((tech) => <option key={tech.id} value={tech.id}>{tech.name}{tech.station ? ` · ${tech.station}` : ''}</option>)}
          </select>
          {technicians.status === 'loading' ? <span className="field__hint">Loading technicians…</span> : technicians.status === 'error' ? <span className="field__hint" style={{ color: 'var(--danger, #c62828)' }}>Could not load technicians: {technicians.error}</span> : technicians.rows.length === 0 ? <span className="field__hint">No active technicians found.</span> : null}
        </Field>
        <Field label="Where the device is fitted in the vehicle" required><input className="input" value={v.placement} onChange={vset('placement')} maxLength={160} placeholder="Under the dashboard" /></Field>
        <Field label="Installation address / location" required><input className="input" value={v.address} onChange={vset('address')} maxLength={400} /></Field>
        <Field label="Engine kill" required>
          <select className="input" value={v.killStatus} onChange={vset('killStatus')} required>
            <option value="">Choose</option>
            <option value="implemented">Implemented</option>
            <option value="not_implemented">Not implemented</option>
          </select>
        </Field>
        {v.killStatus === 'not_implemented' ? <Field label="Why engine kill was not implemented" required><input className="input" value={v.killReason} onChange={vset('killReason')} maxLength={400} /></Field> : <div />}
      </Section>

      <Section title="Device and SIM" hint="A device or SIM that is not in Inventory yet is added automatically.">
        <Field label="Device IMEI" required>
          <input className="input" list="past-imeis" value={v.imei} onChange={vset('imei')} inputMode="numeric" maxLength={17} autoComplete="off" />
          <datalist id="past-imeis">{freeDevices.map((row) => <option key={row.id} value={row.imei} />)}</datalist>
        </Field>
        <Field label="Device model"><input className="input" value={v.deviceModel} onChange={vset('deviceModel')} maxLength={120} placeholder="AOT20" /></Field>
        <Field label="SIM number" required>
          <input className="input" list="past-sims" value={v.simNumber} onChange={vset('simNumber')} inputMode="numeric" maxLength={40} autoComplete="off" />
          <datalist id="past-sims">{(sims.rows ?? []).filter((row) => !row.job).map((row) => <option key={row.id} value={row.number} />)}</datalist>
        </Field>
        <Field label="Network"><input className="input" value={v.network} onChange={vset('network')} maxLength={40} placeholder="Jazz, Zong, Telenor…" /></Field>
      </Section>

      <Section title="Sale" hint="What the customer bought and who sold it.">
        <Field label="Package" required>
          <select className="input" value={v.packageKey} onChange={(event) => pickPackage(v, event)} required>
            <option value="">Choose a package</option>
            {packages.rows.map((row) => <option key={row.key} value={row.key}>{row.name}{row.price ? ` · ${formatMoney(row.price)}` : ''}</option>)}
          </select>
        </Field>
        <Field label="Price agreed (PKR)" required hint={packages.rows.find((row) => row.key === v.packageKey)?.price ? `Standard rate ${formatMoney(packages.rows.find((row) => row.key === v.packageKey).price)}` : undefined}>
          <input className="input" type="number" min="1" step="any" value={v.price} onChange={vset('price')} required />
        </Field>
        <Field label="Device belongs to">
          <select className="input" value={v.deviceOwnership} onChange={vset('deviceOwnership')}>
            <option value="company">The company</option>
            <option value="customer">The customer</option>
          </select>
        </Field>
        {v.packageKey === 'customize' ? <Field label="Features agreed (comma separated)" required full><input className="input" value={v.features} onChange={vset('features')} required /></Field> : null}
      </Section>

      <Section title="Money and pay">
        {form.createInvoice ? (
          <>
            <Field label="Discount (PKR, optional)"><input className="input" type="number" min="0" step="any" value={v.discount} onChange={vset('discount')} /></Field>
            <Field label="Already paid (PKR, optional)" hint="Records a payment against the invoice."><input className="input" type="number" min="0" step="any" value={v.paidAmount} onChange={vset('paidAmount')} /></Field>
            {v.paidAmount ? (
              <>
                <Field label="Payment method">
                  <select className="input" value={v.paymentMethod} onChange={vset('paymentMethod')}>
                    <option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option><option value="cheque">Cheque</option><option value="card">Card</option><option value="other">Other</option>
                  </select>
                </Field>
                <Field label="Date received"><input className="input" type="date" max={today()} value={v.paidOn} onChange={vset('paidOn')} /></Field>
              </>
            ) : null}
          </>
        ) : null}
      </Section>

          </div>
        );
      })}

      <div style={{ margin: '12px 0' }}>
        <button type="button" className="btn btn--outline btn--small" onClick={addVehicle}>+ Add another vehicle for this customer</button>
      </div>

      <Section title="Sale and payroll" hint="Applies to every vehicle above.">
        <Field label="Sold by">
          <select className="input" value={form.soldById} onChange={set('soldById')}>
            <option value="">Me (no salesperson)</option>
            {salespeople.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </select>
          {salesState === 'loading' ? <span className="field__hint">Loading salespeople…</span> : salesState !== 'ready' ? <span className="field__hint" style={{ color: 'var(--danger, #c62828)' }}>{salesState}</span> : salespeople.length === 0 ? <span className="field__hint">No active salesperson accounts found. Check Users.</span> : null}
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
        <label className="field field--full"><span><input type="checkbox" checked={form.createInvoice} onChange={set('createInvoice')} /> Create and issue an invoice for each vehicle</span></label>
        <label className="field field--full"><span><input type="checkbox" checked={form.payTechnician} onChange={set('payTechnician')} /> Credit the technician's installation rate for each vehicle, dated the day it was done</span></label>
        <Field label="Note (optional)" full hint="Why it was not logged at the time, or anything worth remembering."><input className="input" value={form.note} onChange={set('note')} maxLength={500} /></Field>
      </Section>

      {error ? <p className="form-alert" role="alert">{error}</p> : null}
      <div className="customer-actions" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
        <button type="button" className="btn btn--outline" onClick={() => setForm(blankSale())} disabled={busy}>Clear</button>
        <button type="submit" className="btn btn--primary" disabled={busy}>{busy ? 'Recording…' : vehicles.length > 1 ? `Record ${vehicles.length} installations` : 'Record installation'}</button>
      </div>
    </form>
  );
}
