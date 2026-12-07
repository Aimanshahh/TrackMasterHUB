import { useCallback, useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import {
  confirmImportBatch,
  deleteImportBatch,
  fetchImportBatch,
  fetchImportFields,
  fetchImportReport,
  fetchImportActivityReport,
  fetchImportRows,
  fetchImports,
  previewImportBatch,
  undoImportBatch,
  removeImportDuplicates,
  resetImportedData,
  uploadImportFile,
} from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

const STEPS = ['Upload file', 'Match columns', 'Preview', 'Result'];

const OUTCOMES = {
  new_customer_vehicle: 'New customer and vehicle',
  new_customer: 'New customer',
  add_vehicle: 'Vehicle added to existing customer',
  add_device: 'Second device added to the vehicle',
  add_history: 'Already recorded: history added',
  already_imported: 'Already imported',
  duplicate_vehicle: 'Duplicate vehicle',
  duplicate_in_file: 'Repeated in this file',
  skip_existing: 'Existing customer left alone',
  no_change: 'Nothing to add',
  error: 'Error',
};
const OUTCOME_TONES = { error: 'overdue', duplicate_vehicle: 'partial', duplicate_in_file: 'partial', skip_existing: 'muted', no_change: 'muted', already_imported: 'muted' };

const STATUS_TONES = { completed: 'paid', failed: 'overdue', importing: 'partial', previewed: 'muted', uploaded: 'muted' };

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function SummaryTiles({ summary }) {
  if (!summary) return null;
  const tiles = [
    ['Rows in file', summary.rows],
    ['New customers', summary.newCustomers],
    ['New vehicles', summary.newVehicles],
    ['Extra vehicles for a customer already listed', summary.addedToExisting],
    ['Duplicates skipped', summary.duplicates],
    ['Other rows skipped', Math.max(0, (summary.skipped ?? 0) - (summary.duplicates ?? 0))],
    ['Rows with errors', summary.errors, summary.errors > 0],
  ];
  if (summary.needsReview != null) tiles.push(['Marked for review', summary.needsReview]);
  if (summary.activity) {
    tiles.push(
      ['History lines on a vehicle', summary.activity.onVehicle],
      ['History lines on a customer', summary.activity.onCustomer],
      ['History lines not attached', summary.activity.notAttached, summary.activity.notAttached > 0],
    );
  }
  return (
    <ul className="imp-summary">
      {tiles.map(([label, value, bad]) => (
        <li key={label} data-tone={bad ? 'bad' : undefined}><strong>{value ?? 0}</strong><span>{label}</span></li>
      ))}
    </ul>
  );
}

function RowsTable({ rows }) {
  if (!rows.length) return <p className="data-state">No rows to show.</p>;
  return (
    <div className="ledger-scroll">
      <table className="ledger">
        <thead><tr><th scope="col">Row</th><th scope="col">Customer</th><th scope="col">Vehicle</th><th scope="col">What happens</th><th scope="col">Notes</th></tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.n}>
              <td>{row.n}</td>
              <td>{row.customerName || '—'}<span className="ledger__sub">{[row.phone, row.legacyId && `ID ${row.legacyId}`].filter(Boolean).join(' · ')}</span></td>
              <td>{row.registration || '—'}</td>
              <td><span className="state-tag" data-state={OUTCOME_TONES[row.outcome] ?? 'paid'}>{OUTCOMES[row.outcome] ?? row.outcome ?? '—'}</span></td>
              <td>
                {row.message ? <span className="ledger__muted">{row.message}</span> : null}
                {(row.warnings ?? []).map((warning) => <span className="ledger__sub" key={warning}>⚠ {warning}</span>)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CleanupPanel({ onDone }) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action, confirmText, describe) {
    if (!window.confirm(confirmText)) return;
    setBusy(true);
    setMessage('');
    try {
      const payload = await action();
      setMessage(describe(payload.data));
      onDone();
    } catch (error) {
      setMessage(error.message || 'The clean-up could not be completed.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">Clean up imported records</h2>
          <p className="panel__meta">Only records that came from an import are touched. Customers you added by hand are never changed.</p>
        </div>
      </div>
      <div className="imp-actions">
        <button type="button" className="btn btn--outline" disabled={busy} onClick={() => run(
          removeImportDuplicates,
          'Remove duplicate imported customers? Customers with the same name and phone are merged into one, and repeated vehicles and history lines are removed.',
          (d) => `Done: ${d.customersRemoved} duplicate customers, ${d.vehiclesRemoved} repeated vehicles and ${d.historyLinesRemoved} repeated history lines removed.${d.skipped ? ` ${d.skipped} were left because they already have invoices.` : ''}`,
        )}>Remove duplicates</button>
        <button type="button" className="btn btn--outline" disabled={busy} onClick={() => run(
          resetImportedData,
          'Delete ALL imported customers, vehicles and history so you can import the file again from scratch? Records added by hand are kept.',
          (d) => `Removed ${d.customers} customers, ${d.vehicles} vehicles and ${d.historyLines} history lines. You can import the file again now.`,
        )}>Remove all imported records</button>
      </div>
      {message ? <p className="app-notice" role="status">{message}</p> : null}
    </section>
  );
}

function BatchHistory({ refreshKey, onOpen, onDeleted, onUndo }) {
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });

  useEffect(() => {
    const controller = new AbortController();
    fetchImports({ limit: 20 }, { signal: controller.signal })
      .then((payload) => setState({ status: 'ready', rows: payload.data, error: null }))
      .catch((error) => { if (error.name !== 'AbortError') setState({ status: 'error', rows: [], error: error.message }); });
    return () => controller.abort();
  }, [refreshKey]);

  return (
    <section className="panel">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">Import history</h2>
          <p className="panel__meta">Every file that was uploaded, with what it did.</p>
        </div>
      </div>
      {state.error ? <p className="app-notice app-notice--error" role="alert">{state.error}</p> : null}
      {state.status === 'ready' && state.rows.length === 0 ? <p className="data-state">No file has been imported yet.</p> : null}
      {state.rows.length > 0 ? (
        <div className="ledger-scroll">
          <table className="ledger">
            <thead><tr><th scope="col">File</th><th scope="col">When</th><th scope="col">By</th><th scope="col">Result</th><th scope="col">Status</th><th scope="col" className="ledger__action-col"><span className="ledger__sr">Actions</span></th></tr></thead>
            <tbody>
              {state.rows.map((batch) => (
                <tr key={batch.id}>
                  <td><span className="ledger__ref">{batch.fileName}</span><span className="ledger__sub">{batch.rowCount} rows</span></td>
                  <td>{formatDateTime(batch.completedAt ?? batch.createdAt)}</td>
                  <td>{batch.createdBy?.name ?? '—'}</td>
                  <td>
                    {batch.status === 'completed' && batch.summary
                      ? `${batch.summary.newCustomers} customers · ${batch.summary.newVehicles} vehicles${batch.summary.errors ? ` · ${batch.summary.errors} errors` : ''}`
                      : batch.error || '—'}
                  </td>
                  <td><span className="state-tag" data-state={STATUS_TONES[batch.status] ?? 'muted'}>{batch.statusLabel}</span></td>
                  <td className="ledger__action-col">
                    <button type="button" className="btn btn--outline btn--small" onClick={() => onOpen(batch.id)}>Details</button>
                    {batch.status === 'completed' || batch.status === 'failed' ? (
                      <button type="button" className="btn btn--outline btn--small" onClick={() => onUndo(batch.id)}>Undo import</button>
                    ) : null}
                    {batch.status !== 'completed' && batch.status !== 'importing' ? (
                      <button type="button" className="btn btn--outline btn--small" onClick={() => onDeleted(batch.id)}>Remove</button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function BatchDetail({ id, onClose, onContinue }) {
  const [batch, setBatch] = useState(null);
  const [rows, setRows] = useState([]);
  const [filter, setFilter] = useState('');
  const [error, setError] = useState(null);

  useEffect(() => {
    fetchImportBatch(id).then((payload) => setBatch(payload.data.batch)).catch((error_) => setError(error_.message));
  }, [id]);

  useEffect(() => {
    fetchImportRows(id, { status: filter, limit: 100 }).then((payload) => setRows(payload.data)).catch((error_) => setError(error_.message));
  }, [id, filter]);

  async function report() {
    try { downloadBlob(await fetchImportReport(id), `${batch?.fileName ?? 'import'}-report.csv`); } catch (error_) { setError(error_.message); }
  }

  return (
    <section className="panel">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">{batch?.fileName ?? 'Import details'}</h2>
          <p className="panel__meta">{batch ? `${batch.statusLabel} · ${formatDateTime(batch.completedAt ?? batch.createdAt)}` : 'Loading…'}</p>
        </div>
        <div className="cert-preview__actions">
          {batch?.status === 'uploaded' || batch?.status === 'previewed' ? (
            <button type="button" className="btn btn--primary btn--small" onClick={() => onContinue(batch)}>Continue import</button>
          ) : null}
          <button type="button" className="btn btn--outline btn--small" onClick={report}>Download report (CSV)</button>
          <button type="button" className="btn btn--outline btn--small" onClick={onClose}>Close</button>
        </div>
      </div>
      {error ? <p className="app-notice app-notice--error" role="alert">{error}</p> : null}
      <SummaryTiles summary={batch?.summary} />
      <div className="ledger-toolbar">
        <div className="sp-chips" role="group" aria-label="Filter rows">
          {[['', 'All rows'], ['error', 'Errors'], ['skipped', 'Skipped'], ['ok', 'Imported']].map(([value, label]) => (
            <button key={value || 'all'} type="button" className={`sp-chip${filter === value ? ' is-active' : ''}`} onClick={() => setFilter(value)}>{label}</button>
          ))}
        </div>
      </div>
      <RowsTable rows={rows} />
    </section>
  );
}

export default function ImportCustomersPage() {
  useDocumentTitle('Customer import');
  const [step, setStep] = useState(0);
  const [upload, setUpload] = useState(null); // { batch, sample, alreadyImported, fields }
  const [mapping, setMapping] = useState({});
  const [extraHeaders, setExtraHeaders] = useState([]);
  const [onExisting, setOnExisting] = useState('attach');
  const [salespersonMap, setSalespersonMap] = useState({});
  const [preview, setPreview] = useState(null); // { batch, rows }
  const [acknowledged, setAcknowledged] = useState(false);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(null);
  const [historyKey, setHistoryKey] = useState(0);
  const [detailId, setDetailId] = useState(null);

  async function removeBatch(id) {
    if (!window.confirm('Remove this uploaded import from history? No customer or vehicle records will be changed.')) return;
    setError(null);
    try {
      await deleteImportBatch(id);
      setDetailId((current) => (current === id ? null : current));
      setHistoryKey((key) => key + 1);
    } catch (error_) {
      setError(error_.message || 'The import could not be removed.');
    }
  }

  async function undoBatch(id) {
    if (!window.confirm('Undo this import? Every customer, vehicle and history line it created is deleted so you can import the file again. Nothing else is touched.')) return;
    setError(null);
    try {
      const payload = await undoImportBatch(id);
      window.alert(`Undone: ${payload.data.customers} customers, ${payload.data.vehicles} vehicles and ${payload.data.historyLines} history lines removed.`);
      setHistoryKey((key) => key + 1);
    } catch (error_) {
      setError(error_.message || 'The import could not be undone.');
    }
  }

  async function continueBatch(batch) {
    setError(null);
    setBusy(true);
    try {
      const fieldsPayload = await fetchImportFields();
      const restored = {
        batch,
        sample: [],
        alreadyImported: null,
        fields: fieldsPayload.data.fields,
      };
      setUpload(restored);
      setMapping(batch.mapping ?? {});
      setSalespersonMap(batch.options?.salespersonMap ?? {});
      setExtraHeaders(batch.options?.extraHeaders ?? batch.headers ?? []);
      setPreview(null);
      setResult(null);
      setStep(1);
      setDetailId(null);
    } catch (error_) {
      setError(error_.message || 'The import could not be resumed.');
    } finally {
      setBusy(false);
    }
  }

  const reset = useCallback(() => {
    setStep(0); setUpload(null); setMapping({}); setPreview(null); setResult(null); setAcknowledged(false); setError(null); setOnExisting('attach'); setSalespersonMap({});
  }, []);

  async function onFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const payload = await uploadImportFile(file);
      setUpload(payload.data);
      setMapping(payload.data.batch.mapping ?? {});
      setExtraHeaders(payload.data.batch.options?.extraHeaders ?? payload.data.batch.headers ?? []);
      setStep(1);
      setHistoryKey((key) => key + 1);
    } catch (error_) {
      setError(error_.message || 'The file could not be read.');
    } finally {
      setBusy(false);
    }
  }

  async function runPreview() {
    setError(null);
    setBusy(true);
    try {
      const payload = await previewImportBatch(upload.batch.id, { mapping, options: { onExisting, extraHeaders, salespersonMap } });
      setPreview(payload.data);
      setAcknowledged(false);
      setStep(2);
    } catch (error_) {
      setError(error_.message || 'The preview could not be built.');
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    setError(null);
    setBusy(true);
    try {
      // The server imports in the background; a long file must not depend on one request staying open.
      let payload = await confirmImportBatch(upload.batch.id, { previewHash: preview.batch.previewHash, background: true });
      const started = Date.now();
      while (payload.data.batch.status === 'importing') {
        setProgress(payload.data.batch.progress ?? 0);
        await new Promise((resolve) => { setTimeout(resolve, 3000); });
        try {
          payload = { data: (await fetchImportBatch(upload.batch.id)).data };
        } catch (pollError) {
          if (Date.now() - started > 30 * 60 * 1000) throw pollError; // a short network blip just means ask again
        }
      }
      if (payload.data.batch.status === 'failed') throw new Error(payload.data.batch.error || 'The import stopped with an error.');
      setResult(payload.data);
      setStep(3);
      setHistoryKey((key) => key + 1);
    } catch (error_) {
      setError(error_.message || 'The import could not be completed.');
    } finally {
      setProgress(null);
      setBusy(false);
    }
  }

  async function downloadReport() {
    try { downloadBlob(await fetchImportReport(upload.batch.id), `${upload.batch.fileName}-report.csv`); } catch (error_) { setError(error_.message); }
  }

  async function downloadActivityReport() {
    try { downloadBlob(await fetchImportActivityReport(upload.batch.id), `${upload.batch.fileName}-activity-not-attached.csv`); } catch (error_) { setError(error_.message); }
  }

  const headers = upload?.batch.headers ?? [];
  const groups = upload ? [...new Set(upload.fields.map((field) => field.group))] : [];
  const mappedHeaders = new Set(Object.values(mapping).filter(Boolean));
  const extraColumns = headers.filter((header) => !mappedHeaders.has(header));
  const sampleFor = (header) => (upload?.sample ?? []).map((cells) => cells[headers.indexOf(header)]).filter(Boolean).slice(0, 2).join(' · ');
  const errorCount = preview?.batch.summary?.errors ?? 0;
  const importable = (preview?.batch.summary?.newCustomers ?? 0) + (preview?.batch.summary?.newVehicles ?? 0) > 0;

  return (
    <div className="invoices-page">
      <ol className="imp-steps" aria-label="Import steps">
        {STEPS.map((label, index) => (
          <li key={label} className={index === step ? 'is-current' : index < step ? 'is-done' : ''}>{index + 1}. {label}</li>
        ))}
      </ol>

      {error ? <p className="form-alert" role="alert">{error}</p> : null}

      {step === 0 ? (
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">Upload a customer file</h2>
              <p className="panel__meta">Excel (.xlsx) or CSV, up to 5 MB. One row per vehicle: a customer with three vehicles can use three rows. Nothing is saved until you confirm.</p>
            </div>
          </div>
          <div className="imp-drop">
            <p>Choose the file to import. The first row must hold the column names.</p>
            <input type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={onFile} disabled={busy} aria-label="Choose a customer file" />
            {busy ? <p role="status">Reading the file…</p> : null}
          </div>
          <p className="field__hint" style={{ padding: '0 18px 16px' }}>
            Imported customers are treated as existing customers: they are active straight away and do not go through new-customer onboarding or the security briefing.
          </p>
        </section>
      ) : null}

      {step === 1 && upload ? (
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">Match the columns</h2>
              <p className="panel__meta">{upload.batch.fileName} · {upload.batch.rowCount} rows. Columns were matched automatically; correct any that are wrong. Name and phone are required.</p>
            </div>
          </div>
          {upload.alreadyImported ? (
            <p className="app-notice app-notice--error" role="alert">
              This exact file was already imported on {formatDateTime(upload.alreadyImported.at)}. Importing it again will not create duplicates, because existing customers and vehicles are recognised.
            </p>
          ) : null}
          <div className="ledger-scroll">
            <table className="imp-map">
              <thead><tr><th scope="col">Field in the Hub</th><th scope="col">Column in your file</th><th scope="col">Example from the file</th></tr></thead>
              <tbody>
                {groups.map((group) => (
                  <GroupRows key={group} group={group} fields={upload.fields.filter((field) => field.group === group)} headers={headers} mapping={mapping} setMapping={setMapping} sampleFor={sampleFor} />
                ))}
              </tbody>
            </table>
          </div>
          <fieldset className="imp-confirm" style={{ border: 0, display: 'grid', gap: 6, paddingTop: 14 }}>
            <legend className="field__label">When a customer already exists</legend>
            <label><input type="radio" name="onExisting" checked={onExisting === 'attach'} onChange={() => setOnExisting('attach')} /> Add the new vehicles to them (their details are never changed)</label>
            <label><input type="radio" name="onExisting" checked={onExisting === 'skip'} onChange={() => setOnExisting('skip')} /> Leave them alone completely</label>
          </fieldset>
          <p className="field__hint" style={{ padding: '4px 18px 0' }}>The original file remains available in import history. Mapped fields are imported into TrackMasterHUB, and selected unmapped values are kept as legacy customer information.</p>
          {extraColumns.length > 0 ? (
            <fieldset className="imp-confirm" style={{ border: 0, display: 'grid', gap: 8, paddingTop: 14 }}>
              <legend className="field__label">Unmapped fields to keep</legend>
              <p className="field__hint">All source columns are retained in the import record. Choose which unmapped values should also be copied into legacy customer information.</p>
              {extraColumns.map((header) => (
                <label key={header}>
                  <input
                    type="checkbox"
                    checked={extraHeaders.includes(header)}
                    onChange={(event) => setExtraHeaders((current) => event.target.checked
                      ? [...current, header]
                      : current.filter((value) => value !== header))}
                  />
                  {header}
                  <span className="ledger__sub">{sampleFor(header) || 'No sample value'}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
          <div className="imp-actions">
            <button type="button" className="btn btn--outline" onClick={reset} disabled={busy}>Start over</button>
            <button type="button" className="btn btn--primary" onClick={runPreview} disabled={busy || !mapping.name || !mapping.phone}>{busy ? 'Checking…' : 'Preview import'}</button>
          </div>
        </section>
      ) : null}

      {step === 2 && preview ? (
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">Preview</h2>
              <p className="panel__meta">This is what will happen. Nothing has been saved yet.</p>
            </div>
          </div>
          <SummaryTiles summary={preview.batch.summary} />
          {(preview.salespeople ?? []).length > 0 ? (
            <div className="imp-people">
              <h3>Salespeople in this file</h3>
              <p className="field__hint">New customers are given to the salesperson named in the sheet, not to you. Fix any name that was not matched, then check the preview again.</p>
              <table className="users-table">
                <thead><tr><th>Name in sheet</th><th>Rows</th><th>Salesperson account</th></tr></thead>
                <tbody>
                  {preview.salespeople.map((entry) => {
                    const key = entry.sheetName.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
                    const current = Object.hasOwn(salespersonMap, key) ? salespersonMap[key] : (entry.userId ?? '');
                    return (
                      <tr key={key}>
                        <td><strong>{entry.sheetName}</strong>{entry.status === 'unmatched' ? <small className="imp-people__flag">Not matched</small> : null}</td>
                        <td>{entry.count}</td>
                        <td>
                          <select className="input" value={current} onChange={(event) => setSalespersonMap((map) => ({ ...map, [key]: event.target.value }))}>
                            <option value="">No owner (assign later)</option>
                            {(preview.accounts ?? []).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                          </select>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button type="button" className="btn btn--outline btn--small" onClick={runPreview} disabled={busy}>Apply and check again</button>
            </div>
          ) : null}
          <RowsTable rows={preview.rows} />
          {preview.batch.rowCount > preview.rows.length ? <p className="field__hint" style={{ padding: '8px 18px' }}>Showing the first rows that need attention and the first rows that will import. The full list is in the report after the import.</p> : null}
          {errorCount > 0 ? (
            <label className="imp-confirm">
              <input type="checkbox" checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
              <span>I understand the {errorCount} row{errorCount === 1 ? '' : 's'} with errors will not be imported.</span>
            </label>
          ) : null}
          {!importable ? <p className="data-state">Nothing in this file would be added, so there is nothing to import.</p> : null}
          <div className="imp-actions">
            <button type="button" className="btn btn--outline" onClick={() => setStep(1)} disabled={busy}>Back to columns</button>
            <button type="button" className="btn btn--primary" onClick={confirm} disabled={busy || !importable || (errorCount > 0 && !acknowledged)}>
              {busy ? (progress == null ? 'Importing…' : `Importing… row ${progress} of ${preview.batch.rowCount}. Keep this page open.`) : `Import ${preview.batch.summary.newCustomers} customers and ${preview.batch.summary.newVehicles} vehicles`}
            </button>
          </div>
        </section>
      ) : null}

      {step === 3 && result ? (
        <section className="panel">
          <div className="panel__head">
            <div>
              <h2 className="panel__title">{result.repeated ? 'Already imported' : 'Import finished'}</h2>
              <p className="panel__meta">{result.repeated ? 'This import had already run, so nothing was added a second time.' : `${result.batch.fileName} was imported.`}</p>
            </div>
          </div>
          <SummaryTiles summary={result.batch.summary} />
          <div className="imp-actions">
            <button type="button" className="btn btn--outline" onClick={downloadReport}>Download report (CSV)</button>
            {result.batch.summary?.activity?.notAttached > 0 ? (
              <button type="button" className="btn btn--outline" onClick={downloadActivityReport}>Download history not attached (CSV)</button>
            ) : null}
            <button type="button" className="btn btn--primary" onClick={reset}>Import another file</button>
          </div>
        </section>
      ) : null}

      {detailId ? <BatchDetail id={detailId} onClose={() => setDetailId(null)} onContinue={continueBatch} /> : null}
      <CleanupPanel onDone={() => setHistoryKey((key) => key + 1)} />
      <BatchHistory refreshKey={historyKey} onOpen={setDetailId} onDeleted={removeBatch} onUndo={undoBatch} />
    </div>
  );
}

function GroupRows({ group, fields, headers, mapping, setMapping, sampleFor }) {
  return (
    <>
      <tr className="imp-group"><td colSpan={3}>{group}</td></tr>
      {fields.map((field) => (
        <tr key={field.key}>
          <td>{field.label}{field.required ? <small>Required</small> : null}</td>
          <td>
            <select
              className="input"
              aria-label={`Column for ${field.label}`}
              value={mapping[field.key] ?? ''}
              onChange={(event) => setMapping((current) => {
                const next = { ...current };
                if (event.target.value) next[field.key] = event.target.value; else delete next[field.key];
                return next;
              })}
            >
              <option value="">— Not in my file —</option>
              {headers.map((header) => <option key={header} value={header}>{header}</option>)}
            </select>
          </td>
          <td><span className="ledger__muted">{mapping[field.key] ? sampleFor(mapping[field.key]) || '—' : ''}</span></td>
        </tr>
      ))}
    </>
  );
}
