import { useEffect, useState } from 'react';

import { fetchCustomerCalls } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

const TONES = { answered: 'var(--ok, #1a7f37)', no_answer: 'var(--danger, #c62828)', busy: 'var(--warn, #b26a00)' };

/** Every robocall made to this customer's numbers, newest first. */
export default function CustomerCalls({ customerId }) {
  const [state, setState] = useState({ status: 'loading', rows: [], error: null });

  useEffect(() => {
    let live = true;
    fetchCustomerCalls(customerId)
      .then((payload) => live && setState({ status: 'ready', rows: payload.data, error: null }))
      .catch((error) => live && setState({ status: 'error', rows: [], error: error.message }));
    return () => { live = false; };
  }, [customerId]);

  const answered = state.rows.filter((row) => row.status === 'answered').length;
  return (
    <section className="panel">
      <div className="panel__head">
        <div>
          <h2 className="panel__title">Calls to this customer</h2>
          <p className="panel__meta">{state.status === 'ready' ? `${state.rows.length} ${state.rows.length === 1 ? 'call' : 'calls'} · ${answered} answered` : 'Robocalls made to their phone numbers'}</p>
        </div>
      </div>
      {state.status === 'loading' ? <p className="data-state" role="status">Loading calls…</p> : null}
      {state.error ? <p className="form-alert" role="alert">{state.error}</p> : null}
      {state.status === 'ready' && state.rows.length === 0 ? <p className="panel__note">No calls have been made to this customer yet.</p> : null}
      {state.rows.length > 0 ? (
        <div className="table-wrap">
          <table className="ledger">
            <thead><tr><th>When</th><th>Number called</th><th>Result</th><th>Length</th><th>Reason</th><th>Key pressed</th></tr></thead>
            <tbody>
              {state.rows.map((row) => (
                <tr key={row.id}>
                  <td>{formatDateTime(row.calledAt)}</td>
                  <td>{row.calledNumber || '—'}</td>
                  <td style={{ color: TONES[row.status], fontWeight: 600 }}>{row.statusLabel}</td>
                  <td>{row.durationSeconds ? `${row.durationSeconds}s` : '—'}</td>
                  <td>{row.alertType || row.alertId || '—'}</td>
                  <td>{row.dtmf || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
