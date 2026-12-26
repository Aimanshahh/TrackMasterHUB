import { useEffect, useState } from 'react';

import RedoReportView from '../redo/RedoReportView.jsx';
import { fetchCustomerRedoReports } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

/** Every REDO / physical inspection report and its photos, straight on the customer's profile, grouped by vehicle. */
export default function CustomerRedoReports({ customerId }) {
  const [rows, setRows] = useState([]);
  useEffect(() => {
    const controller = new AbortController();
    fetchCustomerRedoReports(customerId, { signal: controller.signal }).then((p) => setRows(p.data ?? [])).catch(() => {});
    return () => controller.abort();
  }, [customerId]);
  if (!rows.length) return null;
  return (
    <section className="panel">
      <div className="panel__head"><h2 className="panel__title">REDO / physical inspections</h2><p className="panel__meta">{rows.length} {rows.length === 1 ? 'report' : 'reports'}</p></div>
      {rows.map((row) => (
        <details key={row.id} className="panel__note">
          <summary><strong>{row.registration}</strong> · {row.complaintReference} · {formatDateTime(row.report.submittedAt)}</summary>
          <RedoReportView report={row.report} photos={row.photos} />
        </details>
      ))}
    </section>
  );
}
