import RedoPhoto from './RedoPhoto.jsx';
import { formatDateTime } from '../../lib/format.js';

const OUTCOME = { completed: 'Completed', unable_to_resolve: 'Unable to resolve', requires_further_visit: 'Requires further visit' };

/** A submitted inspection report with its photos, shared by Operations and the customer profile. */
export default function RedoReportView({ report, photos = [] }) {
  if (!report?.submittedAt) return <p className="field__hint">No report has been submitted yet.</p>;
  const rows = [
    ['Result', OUTCOME[report.outcome] ?? report.outcome],
    ['Submitted', formatDateTime(report.submittedAt)],
    ['Work done', (report.workCategories ?? []).join(', ')],
    ['Problem', report.problem],
    ['Findings', report.findings],
    ['Work performed', report.workPerformed],
    ['Actions taken', report.actionsTaken],
    ['Final result', report.finalResult],
    ['Remarks', report.remarks],
    ['GPS device', report.deviceReplaced ? `Replaced ${report.oldImei} → ${report.newImei}. ${report.deviceReason}${report.deviceRemarks ? ` (${report.deviceRemarks})` : ''}` : 'Not replaced'],
    ['SIM', report.simReplaced ? `Replaced ${report.oldSim} → ${report.newSim}. ${report.simReason}${report.simRemarks ? ` (${report.simRemarks})` : ''}` : 'Not replaced'],
  ].filter(([, value]) => value);
  return (
    <div>
      <dl className="tech-facts">
        {rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
      {photos.length ? <div className="redo-photos">{photos.map((photo) => <RedoPhoto key={photo.id} photo={photo} />)}</div> : null}
    </div>
  );
}
