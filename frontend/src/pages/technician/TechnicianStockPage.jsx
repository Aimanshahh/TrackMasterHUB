import { useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useTechnicianInstallations, useTechnicianRemovals, useTechnicianStock } from '../../hooks/useTechnician.js';
import { formatDateTime } from '../../lib/format.js';

const APPROVAL = { approved: ['ok', 'Approved'], pending: ['warn', 'Awaiting Operations'], rejected: ['warn', 'Sent back'], retest: ['warn', 'Retest asked'] };

function History({ rows, empty, render }) {
  if (!rows.length) return <div className="tech-empty"><p>{empty}</p></div>;
  return <ul className="tech-stock">{rows.map(render)}</ul>;
}

export default function TechnicianStockPage() {
  useDocumentTitle('My stock');
  const [tab, setTab] = useState('stock');
  const stock = useTechnicianStock();
  const installs = useTechnicianInstallations();
  const removals = useTechnicianRemovals();

  const devices = (stock.data?.devices ?? []).filter((device) => ['in_stock', 'assigned'].includes(device.status));
  const looseSims = (stock.data?.sims ?? []).filter((sim) => ['in_stock', 'assigned'].includes(sim.status) && !sim.pairedImei);
  const installations = installs.data ?? [];
  const removed = removals.data ?? [];
  const error = stock.error || installs.error || removals.error;

  const tabs = [
    ['stock', `In stock (${devices.length})`],
    ['installed', `Installed (${installations.length})`],
    ['removed', `Removed (${removed.length})`],
  ];

  function refreshAll() { stock.refresh(); installs.refresh(); removals.refresh(); }

  return (
    <div className="tech-page">
      <div className="tech-metrics tech-metrics--three">
        <div className="tech-metric"><span className="tech-metric__value">{devices.length}</span><span className="tech-metric__label">Devices in your stock</span></div>
        <div className="tech-metric"><span className="tech-metric__value">{installations.filter((row) => !row.removed).length}</span><span className="tech-metric__label">Installed on vehicles</span></div>
        <div className="tech-metric"><span className="tech-metric__value">{removed.length}</span><span className="tech-metric__label">Removed by you</span></div>
      </div>

      <div className="tech-filters" role="tablist" aria-label="Stock">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} className={`tech-filter${tab === key ? ' is-active' : ''}`} onClick={() => setTab(key)}>{label}</button>
        ))}
      </div>

      {error ? (
        <div className="tech-alert" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--outline btn--small" onClick={refreshAll}>Try again</button>
        </div>
      ) : null}

      {!error && tab === 'stock' ? (
        <>
          <History
            rows={devices}
            empty="No devices in your stock. Operations issues devices to you; a removed device comes back here."
            render={(device) => (
              <li key={device.id} className="tech-stock__row">
                <div>
                  <p className="tech-stock__id">{device.imei}</p>
                  <p className="tech-stock__meta">{device.simNumber ? `SIM ${device.simNumber}` : 'No SIM paired yet'}</p>
                </div>
                <div className="tech-stock__right">
                  <span className={`tech-pill tech-pill--${device.configured ? 'ok' : 'warn'}`}>{device.configured ? 'Configured' : 'Unconfigured'}</span>
                  {device.job ? <span className="tech-pill tech-pill--warn">Reserved for a job</span> : null}
                </div>
              </li>
            )}
          />
          {looseSims.length ? (
            <>
              <h3 className="tech-subhead">SIMs without a device</h3>
              <ul className="tech-stock">
                {looseSims.map((sim) => (
                  <li key={sim.id} className="tech-stock__row"><div><p className="tech-stock__id">{sim.number}</p><p className="tech-stock__meta">{sim.operator || 'Operator not recorded'}</p></div></li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : null}

      {!error && tab === 'installed' ? (
        <History
          rows={installations}
          empty="Nothing installed yet. A device appears here when you submit an installation."
          render={(row) => {
            const [tone, label] = APPROVAL[row.approval] ?? ['plain', row.approval];
            return (
              <li key={row.jobId} className="tech-stock__row">
                <div>
                  <p className="tech-stock__id">{row.registration}</p>
                  <p className="tech-stock__meta">IMEI {row.imei}{row.simNumber ? ` · SIM ${row.simNumber}` : ''}</p>
                  <p className="tech-stock__meta">{row.customerName || row.registration}</p>
                </div>
                <div className="tech-stock__right">
                  {row.removed ? <span className="tech-pill tech-pill--plain">Removed</span> : <span className={`tech-pill tech-pill--${tone}`}>{label}</span>}
                  <span className="tech-stock__date">{formatDateTime(row.submittedAt)}</span>
                </div>
              </li>
            );
          }}
        />
      ) : null}

      {!error && tab === 'removed' ? (
        <History
          rows={removed}
          empty="No removals yet. Removals Operations gives you appear under Installations; confirming one puts the device here."
          render={(row) => (
            <li key={row.id} className="tech-stock__row">
              <div>
                <p className="tech-stock__id">{row.registration}</p>
                <p className="tech-stock__meta">IMEI {row.imei}{row.simNumber ? ` · SIM ${row.simNumber}` : ''}</p>
                <p className="tech-stock__meta">{row.customerName || row.registration}</p>
              </div>
              <div className="tech-stock__right">
                <span className="tech-pill tech-pill--ok">{row.statusLabel}</span>
                <span className="tech-stock__date">{formatDateTime(row.removedAt)}</span>
              </div>
            </li>
          )}
        />
      ) : null}
    </div>
  );
}
