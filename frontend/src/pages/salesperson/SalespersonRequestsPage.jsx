import { useState } from 'react';
import { Link } from 'react-router-dom';

import { JOB_STATUS_OPTIONS, formatDayTime, requestTypeLabel } from '../../app/operations.js';
import { StatusPill } from '../../components/operations/OpsStatus.jsx';
import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useMyJobs } from '../../hooks/useSalesperson.js';
import { formatMoney } from '../../lib/format.js';
import { usePackages } from '../../hooks/usePackages.js';
import { deleteMySale, updateMyJobPackage } from '../../lib/api.js';

export default function SalespersonRequestsPage() {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedJob, setSelectedJob] = useState(null);
  const [newPackage, setNewPackage] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [checklist, setChecklist] = useState([]);
  const [features, setFeatures] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const pkgHook = usePackages();
  const packageRows = Array.isArray(pkgHook) ? pkgHook : (pkgHook?.rows ?? pkgHook?.packages ?? pkgHook?.data ?? []);
  const pkgOptions = packageRows.length
    ? packageRows
    : ['basic', 'standard', 'premium', 'customize', 'personal'].map((key) => ({ key, name: key.charAt(0).toUpperCase() + key.slice(1) }));
  const selectedPkg = packageRows.find((row) => row.key === newPackage) ?? null;
  const rateFloor = selectedPkg && Number.isFinite(selectedPkg.minPrice) ? selectedPkg.minPrice : selectedPkg?.price;
  const belowRate = Boolean(selectedPkg) && Number.isFinite(rateFloor) && Number(newPrice) > 0 && Number(newPrice) < rateFloor;

  const defaultChecklist = (pkg) => (pkg?.checklist ?? []).filter((item) => !item.unchecked).map((item) => item.key);

  const openEditModal = (job) => {
    const key = job.packageKey || 'basic';
    const pkg = packageRows.find((row) => row.key === key);
    const confirmedLabels = job.packageChecklist?.items ?? [];
    const confirmedKeys = (pkg?.checklist ?? []).filter((item) => confirmedLabels.includes(item.label)).map((item) => item.key);
    setSelectedJob(job);
    setNewPackage(key);
    setNewPrice(job.quotedPrice ?? '');
    setFeatures((job.packageFeatures ?? []).join('\n'));
    setChecklist(confirmedKeys.length || job.packageChecklist?.confirmedAt ? confirmedKeys : defaultChecklist(pkg));
    setFormError('');
    setIsModalOpen(true);
  };

  const choosePackage = (key) => {
    const pkg = packageRows.find((row) => row.key === key);
    setNewPackage(key);
    if (pkg && pkg.price !== null && pkg.price !== undefined) setNewPrice(pkg.price);
    setChecklist(defaultChecklist(pkg));
    setFormError('');
  };

  const toggleCheck = (key) => setChecklist((current) => (current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key]));

  const removeSale = async (job) => {
    if (!window.confirm(`Delete this sale for ${job.customerName} (${job.vehicle?.registration || job.reference})? Use this for a double entry or a mistake. This cannot be undone.`)) return;
    try {
      await deleteMySale(job.id);
      jobs.refresh();
    } catch (error) {
      window.alert(error.message || 'The sale could not be deleted.');
    }
  };

  const handleUpdatePackage = async () => {
    if (!selectedJob || !selectedPkg) return;
    const quote = Number(newPrice);
    if (!Number.isFinite(quote) || quote <= 0) { setFormError('Enter the price you quoted the customer.'); return; }
    if (selectedPkg.key === 'customize' && !features.trim()) { setFormError('List the features the customer agreed to.'); return; }

    setIsSubmitting(true);
    setFormError('');
    try {
      await updateMyJobPackage(selectedJob.id, {
        packageKey: newPackage,
        quotedPrice: quote,
        packageChecklist: checklist,
        packageFeatures: features.split('\n').map((feature) => feature.trim()).filter(Boolean),
      });
      setIsModalOpen(false);
      jobs.refresh();
    } catch (error) {
      setFormError(error.message || 'Failed to update package');
    } finally {
      setIsSubmitting(false);
    }
  };

  useDocumentTitle('Installation requests');
  const [status, setStatus] = useState('');
  const jobs = useMyJobs({ status });

  return (
    <>

    <div className="sp-requests">
      <section className="sp-toolbar sp-toolbar--tight">
        <div className="sp-chips" role="group" aria-label="Filter requests by status">
          <button type="button" className={`sp-chip${status === '' ? ' is-active' : ''}`} onClick={() => setStatus('')}>All</button>
          {JOB_STATUS_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`sp-chip${status === option.value ? ' is-active' : ''}`}
              onClick={() => setStatus(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <button type="button" className="sp-text-btn" onClick={jobs.refresh}>{jobs.status === 'loading' ? 'Loading…' : 'Refresh'}</button>
      </section>

      {jobs.error ? <p className="app-notice app-notice--error" role="alert">{jobs.error}</p> : null}
      {jobs.status === 'loading' ? <p className="data-state" role="status">Loading your requests…</p> : null}

      {jobs.status !== 'loading' && !jobs.error && jobs.rows.length === 0 ? (
        <div className="app-empty sp-empty">
          <span className="app-empty__mark" aria-hidden="true">—</span>
          <h2>{status ? 'Nothing with this status' : 'No requests pushed yet'}</h2>
          <p>
            {status
              ? 'Choose another status or open all requests.'
              : 'A request appears the moment you add a customer with the new installation option.'}
          </p>
          {status ? <button type="button" className="btn btn--outline btn--small" onClick={() => setStatus('')}>Show all</button> : null}
        </div>
      ) : null}

      {jobs.rows.length > 0 ? (
        <ul className="sp-jobcards">
          {jobs.rows.map((job) => {
            const latest = job.history?.[job.history.length - 1];
            return (
              <li key={job.id} className="sp-jobcard">
                <header className="sp-jobcard__head">
                  <div>
                    <span className="sp-ref">{job.reference}</span>
                    <h3>{job.customerName || 'Customer'}</h3>
                  </div>
                  <StatusPill status={job.status} label={job.statusLabel} />
                </header>

                <p className="sp-jobcard__vehicle">
                  {requestTypeLabel(job.requestType)}
                  {[job.vehicle.label, job.vehicle.registration].filter(Boolean).length ? ` · ${[job.vehicle.label, job.vehicle.registration].filter(Boolean).join(' · ')}` : ''}
                  {job.vehicle.station ? ` · ${job.vehicle.station}` : ''}
                </p>

                <dl className="sp-jobcard__facts">
                  <div><dt>Package</dt><dd>{job.packageName || '—'}</dd></div>
                  <div><dt>Quoted</dt><dd>{job.quotedPrice === null || job.quotedPrice === undefined ? '—' : formatMoney(job.quotedPrice)}</dd></div>
                  <div><dt>Technician</dt><dd>{job.technician?.name || 'Not assigned'}</dd></div>
                  <div><dt>Scheduled</dt><dd>{job.scheduledAt ? formatDayTime(job.scheduledAt) : 'Not scheduled'}</dd></div>
                  {job.deviceImei ? <div><dt>Device IMEI</dt><dd>{job.deviceImei}</dd></div> : null}
                  {job.simNumber ? <div><dt>SIM</dt><dd>{job.simNumber}</dd></div> : null}
                </dl>

                {latest ? (
                  <p className="sp-jobcard__latest">
                    <span>Latest update</span>
                    {latest.statusLabel} · {latest.note || 'Status changed'} · {formatDayTime(latest.at)}
                  </p>
                ) : null}

                {job.approvalStatus === 'pending' ? (
                  <p className="sp-approval" data-state="pending">
                    Price waiting for admin approval · quoted {formatMoney(job.quotedPrice)} against the {formatMoney(job.listPrice)} package rate.
                  </p>
                ) : null}
                {job.approvalStatus === 'rejected' ? (
                  <p className="sp-approval" data-state="rejected">
                    The admin rejected this price. Requote before the installation can go ahead.
                  </p>
                ) : null}

                <footer className="sp-jobcard__foot">
                  <button
                    type="button"
                    onClick={() => openEditModal(job)}
                    style={{ marginRight: '15px', color: '#d32f2f', background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', textDecoration: 'underline' }}
                  >
                    Edit Package
                  </button>
                  {job.status === 'unassigned' ? (
                    <button type="button" onClick={() => removeSale(job)} style={{ marginRight: '15px', color: '#b3261e', background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold' }}>
                      Delete sale
                    </button>
                  ) : null}
                  <Link to={`/salesperson/customers/${job.customer}`} className="sp-open">Open customer record</Link>
                  {job.priority ? <span className="sp-block__meta">{job.priority} priority</span> : null}
                </footer>
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  

      {/* EDIT PACKAGE MODAL */}
      {isModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: 'white', color: '#111', padding: '24px', borderRadius: '12px', width: '440px', maxWidth: '92vw', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            <h2 style={{ fontSize: '18px', fontWeight: 'bold', marginBottom: '16px' }}>Edit Package for {selectedJob?.customerName}</h2>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Package</label>
              <select value={newPackage} onChange={(e) => choosePackage(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }}>
                {pkgOptions.map((row) => (
                  <option key={row.key} value={row.key} disabled={packageRows.length > 0 && (row.price === null || row.price === undefined) && row.key !== newPackage}>
                    {row.name || row.key}{packageRows.length > 0 && (row.price === null || row.price === undefined) ? ' (no rate set)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Quoted Price (PKR)</label>
              <input type="number" min="0" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }} />
              {selectedPkg && Number.isFinite(selectedPkg.price) ? (
                <small style={{ display: 'block', marginTop: '6px', color: '#555' }}>Package rate: {formatMoney(selectedPkg.price)}</small>
              ) : null}
              {belowRate ? (
                <small style={{ display: 'block', marginTop: '6px', color: '#b45309' }}>This price is below the package rate and will be sent to the admin for approval.</small>
              ) : null}
            </div>

            {(selectedPkg?.checklist ?? []).length ? (
              <fieldset style={{ border: '1px solid #ddd', borderRadius: '8px', padding: '12px', marginBottom: '16px' }}>
                <legend style={{ fontWeight: '500', padding: '0 6px' }}>Included in this package (untick what the customer is not getting)</legend>
                {selectedPkg.checklist.map((item) => (
                  <label key={item.key} style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', marginBottom: '8px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={checklist.includes(item.key)} onChange={() => toggleCheck(item.key)} disabled={isSubmitting} />
                    <span>{item.label}{item.optional ? <small> (optional)</small> : null}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}

            {selectedPkg?.key === 'customize' ? (
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Additional features</label>
                <textarea rows={3} maxLength={1200} placeholder="One feature per line" value={features} onChange={(e) => setFeatures(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }} />
              </div>
            ) : null}

            {formError ? <p style={{ color: '#d32f2f', marginBottom: '12px' }}>{formError}</p> : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button type="button" onClick={() => setIsModalOpen(false)} style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #ccc', background: 'white', cursor: 'pointer' }}>Cancel</button>
              <button type="button" onClick={handleUpdatePackage} disabled={isSubmitting || !selectedPkg} style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#0d9488', color: 'white', cursor: 'pointer' }}>
                {isSubmitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

    </>
  );
}
