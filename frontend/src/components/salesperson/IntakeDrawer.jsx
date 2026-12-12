import { useEffect, useRef, useState } from 'react';

import { Link } from 'react-router-dom';

import { checkDuplicateCustomers, createCustomer, createJobRecord, deleteCustomerRecord } from '../../lib/api.js';
import { PRIORITY_OPTIONS } from '../../app/operations.js';
import { usePackages } from '../../hooks/usePackages.js';
import { formatMoney } from '../../lib/format.js';

const emptyForm = {
  requestType: 'new_installation',
  name: '',
  phone: '',
  email: '',
  company: '',
  category: '',
  priority: 'normal',
  followUp: '',
  notes: '',
  installDate: '',
  installTime: '',
  agentSource: 'direct',
  agentName: '',
  agentPhone: '',
  agentCommission: '',
  agentRemarks: '',
};

let vehicleCounter = 0;

/** One vehicle row. Each vehicle carries its own package, price and approval reason. */
function newVehicle() {
  vehicleCounter += 1;
  return {
    id: `vehicle-${vehicleCounter}`,
    vehicleLabel: '',
    vehicleRegistration: '',
    station: '',
    packageKey: '',
    quotedPrice: '',
    packageFeatures: '',
    checklist: [],
    deviceOwnership: 'company',
    approvalReason: '',
  };
}

/**
 * Where a quote sits against the two numbers the admin sets: the standard rate
 * and the lowest price a salesperson may agree alone. A quote from the rate down
 * to that lowest price needs no approval; below it goes to the admin.
 */
function quoteStateFor(vehicle, packageRows) {
  const pkg = packageRows.find((row) => row.key === vehicle.packageKey) ?? null;
  const quote = Number(vehicle.quotedPrice);
  const hasQuote = vehicle.quotedPrice !== '' && Number.isFinite(quote) && quote > 0;
  const floor = pkg && Number.isFinite(pkg.minPrice) ? pkg.minPrice : null;
  const state = !pkg || pkg.price === null || !hasQuote
    ? null
    : (floor !== null ? quote < floor : quote < pkg.price)
      ? 'below'
      : quote < pkg.price
        ? 'discount'
        : quote > pkg.price
          ? 'above'
          : 'exact';
  return { pkg, quote, hasQuote, state, floor, belowFloor: false };
}

/**
 * Salesperson intake. One form captures the customer and, for a new
 * installation, pushes the vehicle request straight into the operations queue.
 * The owner is assigned by the backend from the session, never from this form.
 */
export default function IntakeDrawer({ open, onClose, onSaved, existing = null }) {
  const packages = usePackages();
  const [form, setForm] = useState(emptyForm);
  const [vehicles, setVehicles] = useState(() => [newVehicle()]);
  const [savedCustomer, setSavedCustomer] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [duplicates, setDuplicates] = useState([]);
  const [confirmedNew, setConfirmedNew] = useState(false);
  const sending = useRef(false);

  useEffect(() => {
    if (!open) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && !saving) onClose();
    };
    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [open, saving, onClose]);

  useEffect(() => {
    if (open) {
      setForm(existing ? { ...emptyForm, name: existing.name ?? '', phone: existing.phone ?? '' } : emptyForm);
      setVehicles([newVehicle()]);
      // Adding a vehicle to a customer who is already in the portfolio: no new customer is created.
      setSavedCustomer(existing ?? null);
      setError(null);
      setNotice(null);
      setDuplicates([]);
      setConfirmedNew(false);
    }
  }, [open, existing?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open) return null;

  const update = (key) => (event) => setForm((current) => ({ ...current, [key]: event.target.value }));
  const isInstallation = form.requestType === 'new_installation';

  /* Look the number up as soon as the field is left, so the warning shows before the form is filled in. */
  async function lookForDuplicates() {
    if (savedCustomer || form.phone.replace(/\D/g, '').length < 7) { setDuplicates([]); return; }
    try {
      const payload = await checkDuplicateCustomers(form.phone);
      setDuplicates(payload.data?.duplicates ?? []);
      setConfirmedNew(false);
    } catch {
      /* the server checks again on save, so a failed look-up is not shown */
    }
  }

  const updateVehicle = (id, key) => (event) => {
    const { value } = event.target;
    setVehicles((current) => current.map((vehicle) => (vehicle.id === id ? { ...vehicle, [key]: value } : vehicle)));
  };

  function choosePackage(id, pkg) {
    setVehicles((current) => current.map((vehicle) => (
      vehicle.id === id ? { ...vehicle, packageKey: pkg.key, quotedPrice: pkg.price ?? '', checklist: vehicle.packageKey === pkg.key ? vehicle.checklist : (pkg.checklist ?? []).filter((item) => !item.unchecked).map((item) => item.key) } : vehicle
    )));
  }

  const toggleCheck = (id, key) => setVehicles((current) => current.map((vehicle) => {
    if (vehicle.id !== id) return vehicle;
    const has = vehicle.checklist.includes(key);
    return { ...vehicle, checklist: has ? vehicle.checklist.filter((entry) => entry !== key) : [...vehicle.checklist, key] };
  }));

  const addVehicle = () => setVehicles((current) => [...current, newVehicle()]);
  const removeVehicle = (id) => setVehicles((current) => (current.length > 1 ? current.filter((vehicle) => vehicle.id !== id) : current));

  /* A fast double tap fires twice before the screen can lock the button, so the second one is turned away here. */
  async function submit(event) {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    try { await submitOnce(event); } finally { sending.current = false; }
  }

  async function submitOnce(event) {
    event.preventDefault();
    setError(null);
    setNotice(null);

    // A slot needs both halves; half a slot would be stored as an unclear time.
    if (isInstallation && Boolean(form.installDate) !== Boolean(form.installTime)) {
      setError('Add both the installation date and the installation time, or leave both empty.');
      return;
    }

    // The package rate is the admin's minimum, so a quote can never be invented.
    if (isInstallation) {
      for (let index = 0; index < vehicles.length; index += 1) {
        const vehicle = vehicles[index];
        const { pkg, hasQuote } = quoteStateFor(vehicle, packages.rows);
        const label = vehicles.length > 1 ? `Vehicle ${index + 1}: ` : '';

        if (!pkg) {
          setError(`${label}Choose the package the customer is buying.`);
          return;
        }
        if (pkg.price === null) {
          setError(`${label}The ${pkg.name} package has no rate yet. Ask the admin to set package pricing first.`);
          return;
        }
        if (!hasQuote) {
          setError(`${label}Enter the price you quoted the customer.`);
          return;
        }
        if (pkg.key === 'customize' && !vehicle.packageFeatures.trim()) {
          setError(`${label}List the features the customer agreed to for the Customize package.`);
          return;
        }
      }

      const registrations = vehicles.map((vehicle) => vehicle.vehicleRegistration.trim().toLowerCase());
      if (new Set(registrations).size !== registrations.length) {
        setError('Two vehicles in this form have the same registration. Check the numbers.');
        return;
      }
    }

    setSaving(true);
    const scheduledAt = isInstallation && form.installDate && form.installTime
      ? new Date(`${form.installDate}T${form.installTime}`).toISOString()
      : undefined;

    let customer = savedCustomer;
    let createdHere = false;

    try {
      if (!customer) {
        if (duplicates.length > 0 && !confirmedNew) {
          setError('This phone number is already in the system. Open the existing record, or tick the box to confirm this is a different customer.');
          setSaving(false);
          return;
        }
        const payload = await createCustomer({
          confirmDuplicate: confirmedNew,
          name: form.name,
          phone: form.phone,
          email: form.email,
          company: form.company,
          category: form.category,
          priority: form.priority,
          followUp: form.followUp || undefined,
          notes: form.notes,
        });
        customer = payload.data.customer;
        createdHere = true;
        setSavedCustomer(customer);
      }
    } catch (saveError) {
      if (saveError.code === 'CONFLICT' && saveError.details?.duplicates) setDuplicates(saveError.details.duplicates);
      setError(saveError.message || 'The customer could not be saved.');
      setSaving(false);
      return;
    }

    if (!isInstallation) {
      setNotice('Customer saved to your portfolio.');
      onSaved?.(customer);
      setForm(emptyForm);
      setSavedCustomer(null);
      setSaving(false);
      return;
    }

    // One job per vehicle, all under the same customer. Vehicles that go
    // through leave the form so a retry only resends the ones that failed.
    const failures = [];
    let sent = 0;
    let awaitingApproval = 0;

    for (const vehicle of vehicles) {
      const { quote, state } = quoteStateFor(vehicle, packages.rows);
      try {
        const jobPayload = await createJobRecord({
          customerId: customer.id,
          requestType: 'new_installation',
          vehicleLabel: vehicle.vehicleLabel,
          vehicleRegistration: vehicle.vehicleRegistration,
          station: vehicle.station,
          scheduledAt,
          priority: form.priority,
          notes: form.notes,
          packageKey: vehicle.packageKey,
          quotedPrice: quote,
          packageChecklist: vehicle.checklist,
          packageFeatures: vehicle.packageFeatures.split('\n').map((feature) => feature.trim()).filter(Boolean),
          deviceOwnership: vehicle.deviceOwnership,
          approvalReason: state === 'below' ? vehicle.approvalReason : undefined,
          agent: form.agentSource === 'agent'
            ? {
              source: 'agent',
              name: form.agentName,
              phone: form.agentPhone,
              commission: form.agentCommission === '' ? 0 : Number(form.agentCommission),
              commissionRemarks: form.agentRemarks,
            }
            : { source: 'direct' },
        });
        sent += 1;
        if (jobPayload.data.job.approvalStatus === 'pending') awaitingApproval += 1;
        setVehicles((current) => current.filter((row) => row.id !== vehicle.id));
      } catch (jobError) {
        failures.push({ vehicle, message: jobError.message });
      }
    }

    /* A brand-new customer whose every vehicle was refused is taken back out, so a rejected sale never leaves a stray record. */
    if (failures.length > 0 && sent === 0 && createdHere && !existing) {
      try {
        await deleteCustomerRecord(customer.id);
        setSavedCustomer(null);
        const first = failures[0];
        setError(`Nothing was saved. ${first.vehicle.vehicleRegistration || first.vehicle.vehicleLabel || 'The vehicle'}: ${first.message}`);
        setSaving(false);
        return;
      } catch {
        /* If the clean-up fails, fall through to the normal message so the customer is not lost track of. */
      }
    }

    onSaved?.(customer);

    if (failures.length > 0) {
      const first = failures[0];
      const name = first.vehicle.vehicleRegistration || first.vehicle.vehicleLabel || 'a vehicle';
      setError(
        `The customer was saved${sent ? ` and ${sent} installation${sent === 1 ? '' : 's'} sent` : ''}, but ${failures.length} vehicle${failures.length === 1 ? '' : 's'} could not be submitted (${name}: ${first.message}). Fix ${failures.length === 1 ? 'it' : 'them'} and save again — vehicles already sent will not be duplicated.`,
      );
      setSaving(false);
      return;
    }

    setNotice(
      `Customer saved and ${sent} installation${sent === 1 ? '' : 's'} added to the operations queue.${awaitingApproval ? ` ${awaitingApproval} ${awaitingApproval === 1 ? 'is' : 'are'} waiting for the admin to approve the price.` : ''}`,
    );
    setForm(existing ? { ...emptyForm, name: existing.name ?? '', phone: existing.phone ?? '' } : emptyForm);
    setVehicles([newVehicle()]);
    setSavedCustomer(existing ?? null);
    setSaving(false);
  }

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={onClose} aria-label="Close intake form" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="intake-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{existing ? 'New installation' : 'New customer'}</p>
            <h2 className="drawer__title" id="intake-title">{existing ? `Sale for ${existing.name}` : 'Add to your portfolio'}</h2>
            <p className="drawer__subtitle">You are recorded as the owner. Installations go straight to the operations desk.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} aria-label="Close">×</button>
        </header>

        <form className="drawer__form" onSubmit={submit}>
          {existing ? null : (
          <fieldset className="field-choice">
            <legend className="field__label">Request type</legend>
            <div className="segmented" role="radiogroup" aria-label="Request type">
              {[
                { value: 'new_installation', label: 'New installation', hint: 'Vehicle work for operations' },
                { value: 'follow_up', label: 'Follow-up', hint: 'Contact only, no vehicle yet' },
              ].map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={form.requestType === option.value}
                  className={`segmented__option${form.requestType === option.value ? ' is-active' : ''}`}
                  onClick={() => setForm((current) => ({ ...current, requestType: option.value }))}
                >
                  <strong>{option.label}</strong>
                  <small>{option.hint}</small>
                </button>
              ))}
            </div>
          </fieldset>
          )}

          {existing ? <p className="field__hint">Customer: <strong>{existing.name}</strong>{existing.phone ? ` · ${existing.phone}` : ''}</p> : (
          <>
          <div className="drawer__section-label">Customer</div>
          <div className="field-grid">
            <label className="field field--full">
              <span className="field__label">Customer name <i>Required</i></span>
              <input className="input" required maxLength={200} autoComplete="name" placeholder="Full name" value={form.name} onChange={update('name')} autoFocus />
            </label>
            <label className="field">
              <span className="field__label">Phone <i>Required</i></span>
              <input className="input" type="tel" required maxLength={60} autoComplete="tel" placeholder="Customer’s own number" value={form.phone} onChange={update('phone')} onBlur={lookForDuplicates} />
            </label>
            {duplicates.length > 0 ? (
              <div className="dup-warning field--full" role="alert">
                <strong>This number is already in the system</strong>
                <ul>
                  {duplicates.map((match) => (
                    <li key={`${match.id ?? match.name}-${match.phone}`}>
                      <span>{match.name}<small>{match.mine ? 'Your customer' : match.owner ? `Owned by ${match.owner}` : 'Another salesperson'} · {match.phone}</small></span>
                      {match.id ? <Link to={`/salesperson/customers/${match.id}`} onClick={onClose}>Open record</Link> : null}
                    </li>
                  ))}
                </ul>
                <label className="dup-warning__confirm">
                  <input type="checkbox" checked={confirmedNew} onChange={(event) => setConfirmedNew(event.target.checked)} />
                  <span>This is a different customer, add anyway</span>
                </label>
              </div>
            ) : null}
            <label className="field">
              <span className="field__label">Email</span>
              <input className="input" type="email" maxLength={240} autoComplete="email" placeholder="Optional" value={form.email} onChange={update('email')} />
            </label>
            <label className="field">
              <span className="field__label">Business name</span>
              <input className="input" maxLength={200} placeholder="Optional" value={form.company} onChange={update('company')} />
            </label>
            <label className="field">
              <span className="field__label">Category</span>
              <select className="input" value={form.category} onChange={update('category')}>
                <option value="">Not set</option>
                <option value="Individual">Individual</option>
                <option value="Fleet">Fleet</option>
                <option value="Corporate">Corporate</option>
                <option value="Dealer">Dealer</option>
                <option value="Other">Other</option>
              </select>
            </label>
          </div>

          </>
          )}

          {isInstallation ? (
            <>
              <div className="drawer__section-label">Vehicles &amp; installation</div>
              {packages.status === 'error' ? (
                <p className="form-alert" role="alert">Package rates could not be loaded: {packages.error}</p>
              ) : null}
              {packages.status === 'loading' ? <p className="field__hint">Loading package rates…</p> : null}
              {packages.status === 'ready' && packages.rows.length > 0 && packages.rows.every((pkg) => !pkg.configured) ? (
                <p className="quote-note" data-state="over">
                  No package has a rate yet, so nothing can be quoted. Ask the admin to set package pricing, or save this customer as a follow-up.
                </p>
              ) : null}

              {vehicles.map((vehicle, index) => {
                const { pkg, state, floor } = quoteStateFor(vehicle, packages.rows);
                return (
                  <fieldset className="vehicle-block" key={vehicle.id}>
                    <legend className="vehicle-block__title">
                      Vehicle {index + 1}
                      {vehicles.length > 1 ? (
                        <button type="button" className="vehicle-block__remove" onClick={() => removeVehicle(vehicle.id)} disabled={saving}>
                          Remove
                        </button>
                      ) : null}
                    </legend>
                    <div className="field-grid">
                      <label className="field">
                        <span className="field__label">Car name / label <i>Required</i></span>
                        <input className="input" required maxLength={120} placeholder="e.g. Corolla GLi" value={vehicle.vehicleLabel} onChange={updateVehicle(vehicle.id, 'vehicleLabel')} />
                      </label>
                      <label className="field">
                        <span className="field__label">Registration <i>Required</i></span>
                        <input className="input" required maxLength={60} placeholder="e.g. ABC-1234" value={vehicle.vehicleRegistration} onChange={updateVehicle(vehicle.id, 'vehicleRegistration')} />
                      </label>
                      <label className="field field--full">
                        <span className="field__label">Installation station / location <i>Required</i></span>
                        <input className="input" required maxLength={120} placeholder="City or office where the fitting happens" value={vehicle.station} onChange={updateVehicle(vehicle.id, 'station')} />
                      </label>
                    </div>

                    <div className="pkg-pick" role="radiogroup" aria-label={`Service package for vehicle ${index + 1}`}>
                      {packages.rows.map((row) => (
                        <button
                          key={row.key}
                          type="button"
                          role="radio"
                          aria-checked={vehicle.packageKey === row.key}
                          className={`pkg-pick__option${vehicle.packageKey === row.key ? ' is-active' : ''}${row.configured ? '' : ' is-unpriced'}`}
                          onClick={() => choosePackage(vehicle.id, row)}
                          disabled={!row.configured}
                          title={row.configured ? row.summary : 'The admin has not set a rate for this package yet.'}
                        >
                          <span className="pkg-pick__name">{row.name}</span>
                          <span className="pkg-pick__price">{row.configured ? formatMoney(row.price) : 'Not priced'}</span>
                          {row.configured && Number.isFinite(row.minPrice) ? (
                            <span className="pkg-pick__floor">lowest {formatMoney(row.minPrice)}</span>
                          ) : null}
                        </button>
                      ))}
                    </div>

                    <div className="field-grid">
                      <label className="field">
                        <span className="field__label">Price quoted <i>Required</i></span>
                        <div className="money-input">
                          <em aria-hidden="true">PKR</em>
                          <input
                            className="input"
                            type="number"
                            min="1"
                            step="1"
                            inputMode="decimal"
                            placeholder={pkg?.price ? String(pkg.price) : 'Standard rate'}
                            value={vehicle.quotedPrice}
                            onChange={updateVehicle(vehicle.id, 'quotedPrice')}
                          />
                        </div>
                      </label>
                  {(pkg?.checklist ?? []).length ? (
                    <fieldset className="pkg-check field--full">
                      <legend className="field__label">Included in this package <small>(untick anything this customer is not getting)</small></legend>
                      {pkg.checklist.map((item) => (
                        <label className="pkg-check__row" key={item.key}>
                          <input type="checkbox" checked={vehicle.checklist.includes(item.key)} onChange={() => toggleCheck(vehicle.id, item.key)} disabled={saving} />
                          <span>{item.label}{item.optional ? <small> (optional)</small> : null}</span>
                        </label>
                      ))}
                    </fieldset>
                  ) : null}
                  {pkg?.key === 'customize' ? (
                    <label className="field field--full">
                      <span className="field__label">Additional features</span>
                      <textarea className="input input--area" rows={2} maxLength={1200} placeholder="One feature per line, e.g. 2-way communication" value={vehicle.packageFeatures} onChange={updateVehicle(vehicle.id, 'packageFeatures')} />
                    </label>
                  ) : null}
                  {pkg?.key === 'personal' ? (
                    <label className="field">
                      <span className="field__label">Device ownership</span>
                      <select className="input" value={vehicle.deviceOwnership} onChange={updateVehicle(vehicle.id, 'deviceOwnership')}>
                        <option value="customer">Customer-owned</option>
                        <option value="company">Company-owned</option>
                      </select>
                    </label>
                  ) : null}
                      {state === 'below' ? (
                        <label className="field">
                          <span className="field__label">Why the discount?</span>

                          <input
                            className="input"
                            maxLength={500}
                            placeholder="Goes to the admin with the request"
                            value={vehicle.approvalReason}
                            onChange={updateVehicle(vehicle.id, 'approvalReason')}
                          />
                        </label>
                      ) : null}
                    </div>

                    {state ? (
                      <p className="quote-note" data-state={state}>
                        {state === 'below'
                          ? `Below ${floor !== null ? `the lowest price you can agree without approval (${formatMoney(floor)})` : `the ${pkg.name} standard rate of ${formatMoney(pkg.price)}`}. The admin must approve this price before operations can complete the installation.`
                          : null}
                        {state === 'discount' ? `Discounted from ${formatMoney(pkg.price)}, but within your limit (lowest ${formatMoney(floor)}). No approval needed.` : null}
                        {state === 'exact' ? `At the ${pkg.name} standard rate. No approval needed.` : null}
                        {state === 'above' ? `Above the ${pkg.name} standard rate of ${formatMoney(pkg.price)}. No approval needed.` : null}
                      </p>
                    ) : null}
                  </fieldset>
                );
              })}

              <button type="button" className="btn btn--outline vehicle-add" onClick={addVehicle} disabled={saving}>
                + Add another vehicle
              </button>

              <div className="field-grid">
                <label className="field">
                  <span className="field__label">Installation date</span>
                  <input className="input" type="date" value={form.installDate} onChange={update('installDate')} />
                </label>
                <label className="field">
                  <span className="field__label">Installation time</span>
                  <input className="input" type="time" value={form.installTime} onChange={update('installTime')} />
                </label>
                <p className="field__hint field--full">The slot you ask for applies to every vehicle above. Operations confirms it and assigns the technician.</p>
              </div>
            </>
          ) : null}

          <div className="drawer__section-label">Planning</div>
          <div className="field-grid">
            <label className="field">
              <span className="field__label">Priority</span>
              <select className="input" value={form.priority} onChange={update('priority')}>
                {PRIORITY_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </label>
            <label className="field">
              <span className="field__label">Next follow-up</span>
              <input className="input" type="date" value={form.followUp} onChange={update('followUp')} />
            </label>
            <label className="field field--full">
              <span className="field__label">Notes</span>
              <textarea className="input input--area" rows={3} maxLength={2000} placeholder="What was discussed, what the customer asked for…" value={form.notes} onChange={update('notes')} />
            </label>
          </div>

          {isInstallation ? (
            <>
              <div className="drawer__section-label">Sale source</div>
              <div className="field-grid">
                <label className="field">
                  <span className="field__label">Sale generated by</span>
                  <select className="input" value={form.agentSource} onChange={update('agentSource')}>
                    <option value="direct">Direct — the customer came to us</option>
                    <option value="agent">Agent — introduced by an agent</option>
                  </select>
                </label>
                {form.agentSource === 'agent' ? (
                  <label className="field">
                    <span className="field__label">Agent name</span>
                    <input className="input" maxLength={120} value={form.agentName} onChange={update('agentName')} placeholder="Who brought the customer" />
                  </label>
                ) : null}
                {form.agentSource === 'agent' ? (
                  <label className="field">
                    <span className="field__label">Agent phone</span>
                    <input className="input" maxLength={40} value={form.agentPhone} onChange={update('agentPhone')} />
                  </label>
                ) : null}
                {form.agentSource === 'agent' ? (
                  <label className="field">
                    <span className="field__label">Commission</span>
                    <div className="money-input">
                      <em aria-hidden="true">PKR</em>
                      <input className="input" type="number" min="0" step="1" value={form.agentCommission} onChange={update('agentCommission')} placeholder="0" />
                    </div>
                  </label>
                ) : null}
                {form.agentSource === 'agent' ? (
                  <label className="field field--full">
                    <span className="field__label">Commission remarks</span>
                    <input className="input" maxLength={500} value={form.agentRemarks} onChange={update('agentRemarks')} placeholder="How and when the commission is paid" />
                  </label>
                ) : null}
              </div>
              <p className="field__hint">Commission is tracked separately from your sales figures and is never marked paid automatically; the admin settles it.</p>
            </>
          ) : null}

          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {notice ? <p className="form-notice" role="status">{notice}</p> : null}

          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={saving}>Cancel</button>
            <button type="submit" className="btn btn--primary" disabled={saving}>
              {saving ? 'Saving…' : isInstallation ? (vehicles.length > 1 ? `Save & send ${vehicles.length} vehicles to operations` : 'Save & send to operations') : 'Save customer'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
