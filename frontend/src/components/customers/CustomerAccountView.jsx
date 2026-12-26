import { useState } from 'react';
import { Link } from 'react-router-dom';

import AdjustmentLedger from '../billing/AdjustmentLedger.jsx';
import InvoiceTable from '../billing/InvoiceTable.jsx';
import CustomerCalls from './CustomerCalls.jsx';
import CustomerPaymentDrawer from '../billing/CustomerPaymentDrawer.jsx';
import VehiclePayments, { vehiclePaymentRows } from '../billing/VehiclePayments.jsx';
import PaymentLedger from '../billing/PaymentLedger.jsx';
import CustomerRedoReports from './CustomerRedoReports.jsx';
import CustomerTimeline from './CustomerTimeline.jsx';
import CertificatePreview from '../certificates/CertificatePreview.jsx';
import CertificateTable from '../certificates/CertificateTable.jsx';
import VehicleEditDrawer from './VehicleEditDrawer.jsx';
import CustomerVehiclesDrawer from './CustomerVehiclesDrawer.jsx';
import PasswordReveal from './PasswordReveal.jsx';
import BriefingPanel, { AccountStateTag } from '../manager/BriefingPanel.jsx';
import { PriorityTag, StatusPill } from '../operations/OpsStatus.jsx';
import { formatDayTime } from '../../app/operations.js';
import { formatMoney } from '../../lib/format.js';

function formatDay(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(value));
}

/**
 * One customer, every record the business holds: identity, security briefing,
 * vehicles with their fitted IMEI and SIM, invoices, instalments and complaints.
 *
 * The same view serves the manager desk and the admin register so a customer can
 * never look different depending on which role opened them. Only the money
 * actions differ: the manager can issue an invoice and take a payment here, while
 * the admin is linked to the money records screen instead of acting twice.
 */
export default function CustomerAccountView({
  data,
  backTo,
  backLabel = 'Back to customers',
  saving = false,
  onSaveBriefing,
  onIssueInvoice,
  onDeleteInvoice,
  onPayInvoice,
  onCreditInvoice,
  onRefundInvoice,
  onVehicleSaved,
  onSaveCustomer,
  onDeleteCustomer,
  onMergeCustomer,
  busyInvoiceId = null,
  moneyLink,
  onRecordAmcPayment,
  onMultiVehicleInvoice,
  onRecordCustomerPayment,
  variant = 'full',
}) {
  const desk = variant === 'operations';
  const { customer, jobs, invoices, payments, complaints, totals } = data;
  const adjustments = data.adjustments ?? [];
  const certificates = data.certificates ?? [];
  const [previewing, setPreviewing] = useState(null);
  const [payingOpen, setPayingOpen] = useState(false);
  const paymentRows = vehiclePaymentRows(jobs ?? [], invoices ?? [], payments ?? []);
  const [editingVehicle, setEditingVehicle] = useState(null);
  const [vehiclesOpen, setVehiclesOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState(false);
  const [category, setCategory] = useState(customer.category ?? '');
  const [categorySaving, setCategorySaving] = useState(false);
  const [categoryError, setCategoryError] = useState(null);
  const [editingContact, setEditingContact] = useState(false);
  const [contact, setContact] = useState({ name: customer.name ?? '', email: customer.email ?? '', company: customer.company ?? '', notes: customer.notes ?? '', phone: customer.phone ?? '', secondaryPhone: customer.secondaryPhone ?? '', address: customer.address ?? '', appLogin: customer.appLogin ?? '', appPassword: customer.appPassword ?? '' });
  const [contactSaving, setContactSaving] = useState(false);
  const [contactError, setContactError] = useState(null);
  const [editingCommercial, setEditingCommercial] = useState(false);
  const [commercial, setCommercial] = useState({
    packageKey: customer.packageKey ?? '',
    packagePrice: customer.packagePrice ?? '',
    deviceOwnership: customer.deviceOwnership ?? 'company',
  });
  const [commercialSaving, setCommercialSaving] = useState(false);
  const [commercialError, setCommercialError] = useState(null);
  const installations = jobs.filter((job) => job.requestType === 'new_installation');
  /* A vehicle whose device was taken off, or moved to another vehicle, no longer counts as a tracked vehicle. */
  const tracked = installations.filter((job) => !job.deviceRemoval);
  const withoutDevice = installations.length - tracked.length;

  const profileRows = [
    ['Phone', customer.phone],
    ['Secondary phone', customer.secondaryPhone],
    ['Email', customer.email],
    ['Business name', customer.company],
    ['Category', customer.category],
    ['Owner', customer.owner?.name],
    ['Address', customer.address],
    ['Legacy ID', customer.legacy?.legacyId],
    ['Created', formatDay(customer.createdAt)],
    ['Next follow-up', customer.followUp ? formatDay(customer.followUp) : ''],
    ['Package', customer.packageName],
    ['Package price', customer.packagePrice !== null && customer.packagePrice !== undefined ? formatMoney(customer.packagePrice) : ''],
    ['Additional features', customer.packageFeatures?.join(', ')],
    ['Device ownership', customer.deviceOwnership === 'customer' ? 'Customer-owned' : 'Company-owned'],
  ].filter(([, value]) => value);

  return (
    <div className="mgr-account">
      {backTo ? <Link className="backlink" to={backTo}>← {backLabel}</Link> : null}

      <section className="account-head">
        <div className="account-head__identity">
          <p className="account-head__eyebrow">{customer.company || 'Customer account'}</p>
          <h2>{customer.name}</h2>
          <p className="account-head__meta">
            <span>{customer.phone || 'No phone'}</span>
            <span aria-hidden="true">·</span>
            <span>{customer.email || 'No email'}</span>
            <span aria-hidden="true">·</span>
            <span>{customer.category || 'No category'}</span>
          </p>
          <p className="account-head__owner">
            Owner {customer.owner?.name || 'unassigned'} · created {formatDay(customer.createdAt)} · priority
            {' '}<PriorityTag priority={customer.priority} />
          </p>
        </div>
        <div className="account-head__state">
          <AccountStateTag customer={customer} installations={installations.length} />
          <p>{customer.briefingCompleted ? 'Briefing recorded' : customer.legacy ? 'Imported customer · no briefing needed' : installations.length ? 'Briefing required' : 'No installation yet'}</p>
        </div>
        {onRecordCustomerPayment ? (
          <button type="button" className="btn btn--primary btn--small customer-amc-payment" onClick={() => setPayingOpen(true)}>Record payment</button>
        ) : null}
        {onRecordAmcPayment ? (
          <button type="button" className="btn btn--outline btn--small customer-amc-payment" onClick={onRecordAmcPayment}>AMC record</button>
        ) : null}
        {onMultiVehicleInvoice && installations.length > 1 ? (
          <button type="button" className="btn btn--outline btn--small customer-amc-payment" onClick={onMultiVehicleInvoice}>Multi-vehicle invoice</button>
        ) : null}
        {onMergeCustomer ? (
          <button type="button" className="btn btn--outline btn--small" onClick={onMergeCustomer}>Merge into another customer</button>
        ) : null}
        {onDeleteCustomer ? (
          <button type="button" className="btn btn--outline btn--small customer-delete" onClick={onDeleteCustomer}>Delete customer</button>
        ) : null}
      </section>

      {desk ? null : (
      <dl className="account-totals">
        <div><dt>Invoiced</dt><dd>{formatMoney(totals.invoiced)}</dd></div>
        <div><dt>Received</dt><dd>{formatMoney(totals.paid)}</dd></div>
        <div><dt>Outstanding</dt><dd data-due={totals.outstanding > 0}>{formatMoney(totals.outstanding)}</dd></div>
        <div><dt>Installations</dt><dd>{totals.completedInstallations} <small>of {totals.installations}</small></dd></div>
        <div><dt>Open complaints</dt><dd>{totals.openComplaints}</dd></div>
      </dl>
      )}

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Customer information</h2>
            <p className="panel__meta">The contact and ownership details recorded for this account.</p>
          </div>
          {onSaveCustomer && !editingCategory && !editingContact && !editingCommercial ? (
            <div className="customer-info-actions">
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingContact(true)}>Edit contact and address</button>
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingCategory(true)}>Edit category</button>
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingCommercial(true)}>Edit package</button>
            </div>
          ) : null}
        </div>
        {editingContact ? (
          <form
            className="field-grid"
            onSubmit={async (event) => {
              event.preventDefault();
              setContactSaving(true);
              setContactError(null);
              try {
                await onSaveCustomer(contact);
                setEditingContact(false);
              } catch (error) {
                setContactError(error.message || 'The contact details could not be updated.');
              } finally {
                setContactSaving(false);
              }
            }}
          >
            <label className="field">
              <span className="field__label">Customer name</span>
              <input className="input" type="text" maxLength={160} value={contact.name} onChange={(event) => setContact((current) => ({ ...current, name: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">Business name</span>
              <input className="input" type="text" maxLength={160} value={contact.company} onChange={(event) => setContact((current) => ({ ...current, company: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">Email</span>
              <input className="input" type="email" maxLength={160} value={contact.email} onChange={(event) => setContact((current) => ({ ...current, email: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">Phone number</span>
              <input className="input" type="tel" maxLength={60} value={contact.phone} onChange={(event) => setContact((current) => ({ ...current, phone: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">Secondary phone</span>
              <input className="input" type="tel" maxLength={60} value={contact.secondaryPhone} onChange={(event) => setContact((current) => ({ ...current, secondaryPhone: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">App login</span>
              <input className="input" type="text" maxLength={160} autoComplete="off" value={contact.appLogin} onChange={(event) => setContact((current) => ({ ...current, appLogin: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">App password</span>
              <input className="input" type="text" maxLength={160} autoComplete="off" value={contact.appPassword} onChange={(event) => setContact((current) => ({ ...current, appPassword: event.target.value }))} />
            </label>
            <label className="field field--full">
              <span className="field__label">Address</span>
              <textarea className="input input--area" rows={3} maxLength={400} value={contact.address} onChange={(event) => setContact((current) => ({ ...current, address: event.target.value }))} />
            </label>
            <label className="field field--full">
              <span className="field__label">Notes</span>
              <textarea className="input input--area" rows={3} maxLength={2000} value={contact.notes} onChange={(event) => setContact((current) => ({ ...current, notes: event.target.value }))} />
            </label>
            <div className="drawer__foot">
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingContact(false)} disabled={contactSaving}>Cancel</button>
              <button type="submit" className="btn btn--primary btn--small" disabled={contactSaving}>{contactSaving ? 'Saving…' : 'Save contact'}</button>
            </div>
            {contactError ? <p className="form-alert" role="alert">{contactError}</p> : null}
          </form>
        ) : null}
        {editingCategory ? (
          <form
            className="field-grid"
            onSubmit={async (event) => {
              event.preventDefault();
              setCategorySaving(true);
              setCategoryError(null);
              try {
                await onSaveCustomer({ category });
                setEditingCategory(false);
              } catch (error) {
                setCategoryError(error.message || 'The category could not be updated.');
              } finally {
                setCategorySaving(false);
              }
            }}
          >
            <label className="field">
              <span className="field__label">Customer category</span>
              <select className="input" value={category} onChange={(event) => setCategory(event.target.value)}>
                <option value="">Unclassified</option>
                <option value="Individual">Individual</option>
                <option value="Fleet">Fleet</option>
                <option value="Corporate">Corporate</option>
                <option value="Dealer">Dealer</option>
                <option value="Other">Other</option>
              </select>
            </label>
            <div className="drawer__foot">
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingCategory(false)} disabled={categorySaving}>Cancel</button>
              <button type="submit" className="btn btn--primary btn--small" disabled={categorySaving}>{categorySaving ? 'Saving…' : 'Save category'}</button>
            </div>
            {categoryError ? <p className="form-alert" role="alert">{categoryError}</p> : null}
          </form>
        ) : null}
        {editingCommercial ? (
          <form
            className="field-grid"
            onSubmit={async (event) => {
              event.preventDefault();
              setCommercialSaving(true);
              setCommercialError(null);
              try {
                await onSaveCustomer({ ...commercial, packagePrice: commercial.packagePrice === '' ? null : Number(commercial.packagePrice) });
                setEditingCommercial(false);
              } catch (error) {
                setCommercialError(error.message || 'The package details could not be updated.');
              } finally {
                setCommercialSaving(false);
              }
            }}
          >
            <label className="field">
              <span className="field__label">Package</span>
              <select className="input" value={commercial.packageKey} onChange={(event) => setCommercial((current) => ({ ...current, packageKey: event.target.value }))}>
                <option value="">Not assigned</option>
                <option value="basic">Basic</option>
                <option value="standard">Standard</option>
                <option value="premium">Premium</option>
                <option value="customize">Customize</option>
                <option value="personal">Personal</option>
              </select>
            </label>
            <label className="field">
              <span className="field__label">Dedicated price (PKR)</span>
              <input className="input" type="number" min="0" step="1" value={commercial.packagePrice} onChange={(event) => setCommercial((current) => ({ ...current, packagePrice: event.target.value }))} />
            </label>
            <label className="field">
              <span className="field__label">Device ownership</span>
              <select className="input" value={commercial.deviceOwnership} onChange={(event) => setCommercial((current) => ({ ...current, deviceOwnership: event.target.value }))}>
                <option value="company">Company-owned</option>
                <option value="customer">Customer-owned</option>
              </select>
            </label>
            <div className="drawer__foot">
              <button type="button" className="btn btn--outline btn--small" onClick={() => setEditingCommercial(false)} disabled={commercialSaving}>Cancel</button>
              <button type="submit" className="btn btn--primary btn--small" disabled={commercialSaving}>{commercialSaving ? 'Saving…' : 'Save package'}</button>
            </div>
            {commercialError ? <p className="form-alert" role="alert">{commercialError}</p> : null}
          </form>
        ) : null}
        <dl className="account-facts">
          {profileRows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
          {customer.appLogin !== undefined ? (
            <>
              <div><dt>App login</dt><dd>{customer.appLogin || '—'}</dd></div>
              <div><dt>App password</dt><dd><PasswordReveal value={customer.appPassword} label="app password" /></dd></div>
            </>
          ) : null}
          {customer.notes ? (
            <div className="account-facts__wide">
              <dt>Notes</dt>
              <dd>{customer.notes}</dd>
            </div>
          ) : null}
        </dl>
        {profileRows.length === 0 && !customer.notes && customer.appLogin === undefined ? (
          <p className="panel__note">Only the customer name has been recorded so far.</p>
        ) : null}
      </section>

      <div className={desk ? 'account-grid account-grid--single' : 'account-grid'}>
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">Vehicles &amp; installations</h2>
              <p className="panel__meta">Each vehicle carries its own station, technician, device IMEI and SIM.</p>
            </div>
          </div>

          {installations.length === 0 ? (
            <div className="app-empty">
              <span className="app-empty__mark" aria-hidden="true">—</span>
              <h2>No vehicle recorded</h2>
              <p>This customer was added for follow-up. Vehicle and installation details appear once operations fits a unit.</p>
            </div>
          ) : (
            <div className="vehicles-summary">
              <div className="vehicles-summary__row">
                <dl className="vehicles-summary__stats">
                  <div><dt>Vehicles</dt><dd>{tracked.length}</dd></div>
                  <div><dt>Installed</dt><dd>{tracked.filter((job) => job.status === 'completed').length}</dd></div>
                  <div><dt>Pending</dt><dd>{tracked.filter((job) => job.status !== 'completed').length}</dd></div>
                  {withoutDevice ? <div><dt>Device moved / removed</dt><dd>{withoutDevice}</dd></div> : null}
                </dl>
                <button type="button" className="btn btn--outline btn--small" onClick={() => setVehiclesOpen(true)}>
                  View vehicles ({installations.length})
                </button>
              </div>
              <p className="vehicles-summary__plates mono">
                {tracked.slice(0, 6).map((job) => job.vehicle?.registration || 'No VRN').join('  ·  ')}
                {tracked.length > 6 ? `  ·  +${tracked.length - 6} more` : ''}
              </p>
            </div>
          )}
        </section>

        {desk ? null : <BriefingPanel customer={customer} saving={saving} onSave={onSaveBriefing} />}
      </div>

      {vehiclesOpen ? (
        <CustomerVehiclesDrawer
          customerName={customer.name}
          vehicles={installations}
          onClose={() => setVehiclesOpen(false)}
          onOpen={(job) => { setVehiclesOpen(false); setEditingVehicle(job); }}
        />
      ) : null}

      {editingVehicle ? (
        <VehicleEditDrawer
          job={editingVehicle}
          onClose={() => setEditingVehicle(null)}
          onSaved={async (updatedJob) => {
            setEditingVehicle(null);
            await onVehicleSaved?.(updatedJob);
          }}
        />
      ) : null}

      {desk ? null : (
        <>
      <CustomerCalls customerId={customer.id} />

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Payments by vehicle</h2>
            <p className="panel__meta">What was billed, what was received and what is still left for each vehicle.</p>
          </div>
        </div>
        <VehiclePayments rows={paymentRows} />
      </section>

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Invoices</h2>
            <p className="panel__meta">Draft, issue and settle — part payments are recorded separately.</p>
          </div>
          {moneyLink ? <Link to={moneyLink} className="btn btn--outline btn--small">Open money records</Link> : null}
        </div>
        <InvoiceTable
          invoices={invoices}
          busyId={busyInvoiceId}
          onIssue={onIssueInvoice}
          onDelete={onDeleteInvoice}
          onPay={onPayInvoice}
          onCredit={onCreditInvoice}
          onRefund={onRefundInvoice}
          emptyMessage="No invoice exists for this customer yet. One is drafted from a completed installation."
        />
      </section>

      {adjustments.length > 0 ? (
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">Credit notes and refunds</h2>
              <p className="panel__meta">Corrections to issued invoices. Each one keeps its reason and cannot be edited.</p>
            </div>
          </div>
          <AdjustmentLedger adjustments={adjustments} />
        </section>
      ) : null}

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Money received</h2>
            <p className="panel__meta">Append-only ledger — each instalment keeps its own date and reference.</p>
          </div>
        </div>
        <PaymentLedger
          payments={payments}
          eyebrow="Total received from this customer"
          emptyMessage="Record a payment against an issued invoice and it appears here."
        />
      </section>

        </>
      )}

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Tracker certificates</h2>
            <p className="panel__meta">Every certificate issued for this customer's vehicles, including replaced and cancelled ones.</p>
          </div>
        </div>
        <CertificateTable certificates={certificates} onPreview={setPreviewing} emptyMessage="No certificate has been issued for this customer yet." />
      </section>
      {previewing ? <CertificatePreview certificate={previewing} onClose={() => setPreviewing(null)} /> : null}

      <CustomerRedoReports customerId={customer.id} />
      <CustomerTimeline customerId={customer.id} />

      <section className="panel">
        <div className="panel__head">
          <div>
            <h2 className="panel__title">Complaints</h2>
            <p className="panel__meta">{complaints.length} logged for this customer.</p>
          </div>
        </div>
        {complaints.length === 0 ? (
          <div className="app-empty">
            <span className="app-empty__mark" aria-hidden="true">—</span>
            <h2>No complaints</h2>
            <p>Nothing has been escalated for this customer.</p>
          </div>
        ) : (
          <ul className="complaint-lines">
            {complaints.map((complaint) => (
              <li key={complaint.id}>
                <div>
                  <span className="ledger__ref">{complaint.reference}</span>
                  <strong>{complaint.title}</strong>
                  <small>{complaint.category} · logged {formatDayTime(complaint.createdAt)}</small>
                </div>
                <StatusPill status={complaint.status} label={complaint.statusLabel} />
                {complaint.history?.length ? (
                  <details className="complaint-lines__history">
                    <summary>{complaint.history.length} status {complaint.history.length === 1 ? 'entry' : 'entries'}</summary>
                    <div>
                      {[...complaint.history].reverse().map((entry, index) => (
                        <p key={`${entry.at}-${index}`}>
                          {formatDayTime(entry.at)} · {entry.statusLabel || entry.status}{entry.note ? ` — ${entry.note}` : ''}
                        </p>
                      ))}
                    </div>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {onRecordCustomerPayment ? (
        <CustomerPaymentDrawer customer={customer} rows={paymentRows} open={payingOpen} onClose={() => setPayingOpen(false)} onSubmit={onRecordCustomerPayment} />
      ) : null}
    </div>
  );
}
