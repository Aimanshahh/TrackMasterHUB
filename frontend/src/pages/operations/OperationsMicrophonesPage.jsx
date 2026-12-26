import { useCallback, useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { assignMicrophoneFromDevice, fetchMicrophoneAssigned, fetchMicrophoneTasks, sendMicrophoneSimMessage } from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

export default function OperationsMicrophonesPage() {
  useDocumentTitle('Microphones');
  const [assigned, setAssigned] = useState({ status: 'loading', rows: [], error: null });
  const [tasks, setTasks] = useState({ status: 'loading', rows: [], error: null });
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [contacts, setContacts] = useState({});

  const load = useCallback(async (signal) => {
    try {
      const [assignedPayload, taskPayload] = await Promise.all([fetchMicrophoneAssigned({ signal }), fetchMicrophoneTasks({ signal })]);
      setAssigned({ status: 'ready', rows: assignedPayload.data ?? [], error: null });
      setTasks({ status: 'ready', rows: taskPayload.data ?? [], error: null });
    } catch (error) {
      if (error.name === 'AbortError') return;
      setAssigned((previous) => ({ ...previous, status: 'error', error: error.message }));
      setTasks((previous) => ({ ...previous, status: 'error', error: error.message }));
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  /* The number is never typed: the server reads it from the SIM bound to this vehicle's GPS device. */
  async function assignFromDevice(row, send) {
    setBusy(`sim-${row.id}`);
    setFeedback(null);
    try {
      const out = await assignMicrophoneFromDevice(row.id, { contact: send ? contacts[row.id] ?? 'primary' : undefined });
      const data = out.data ?? out;
      const failed = data.send?.results?.filter((item) => item.status !== 'sent') ?? [];
      await load();
      setFeedback(failed.length
        ? { tone: 'error', text: `SIM number ${data.number} saved, but the WhatsApp message to ${failed.map((item) => item.to).join(', ')} was not sent: ${failed[0].error || failed[0].status}. Use Send again from the customer's messages.` }
        : { tone: 'ok', text: `SIM number ${data.number} saved${send ? ' and sent on WhatsApp.' : '.'}` });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message });
    } finally {
      setBusy('');
    }
  }

  /* Sends (or sends again) an already saved number to the chosen contact. */
  async function sendAgain(row) {
    setBusy(`resend-${row.id}`);
    setFeedback(null);
    try {
      const out = await sendMicrophoneSimMessage(row.id, contacts[row.id] ?? 'primary');
      const data = out.data ?? out;
      const failed = data.results?.filter((item) => item.status !== 'sent') ?? [];
      await load();
      setFeedback(failed.length
        ? { tone: 'error', text: `The WhatsApp message to ${failed.map((item) => item.to).join(', ')} was not sent: ${failed[0].error || failed[0].status}.` }
        : { tone: 'ok', text: 'The SIM number was sent on WhatsApp.' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="field-page">
      <div className="field-strip">
        <div><span>Vehicles waiting</span><strong>{tasks.rows.length}</strong></div>
        <div><span>Numbers assigned</span><strong>{assigned.rows.length}</strong></div>
      </div>

      {feedback ? (
        <div className={`field-message field-message--${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>
          {feedback.text}
        </div>
      ) : null}

      {assigned.error ? <div className="field-alert" role="alert"><p>{assigned.error}</p></div> : null}

      <section className="field-block">
        <header className="field-block__head">
          <h2>Waiting for a number</h2>
          <p>Only vehicles whose package has the microphone ticked appear here (one-way communication on Standard, two-way voice on Premium).</p>
        </header>

        {tasks.status === 'loading' ? <p className="data-state">Loading pending assignments…</p> : null}

        {!tasks.status || tasks.status === 'ready' ? (
          tasks.rows.length ? (
            <ul className="field-tasks">
              {tasks.rows.map((row) => (
                <li key={row.id}>
                  <div>
                    <p className="field-tasks__name">{row.customerName}</p>
                    <p className="field-tasks__meta">
                      {row.vehicle.registration || 'No registration'} · {row.packageName} · {row.vehicle.station || 'no station'}
                    </p>
                  </div>
                  <div className="field-tasks__action">
                    <select
                      aria-label={`Send the SIM number to, for ${row.customerName}`}
                      value={contacts[row.id] ?? 'primary'}
                      onChange={(event) => setContacts((previous) => ({ ...previous, [row.id]: event.target.value }))}
                    >
                      <option value="primary">Primary {row.customerPhone ? `· ${row.customerPhone}` : '(none)'}</option>
                      <option value="secondary" disabled={!row.customerSecondaryPhone}>Secondary {row.customerSecondaryPhone ? `· ${row.customerSecondaryPhone}` : '(none)'}</option>
                      <option value="both" disabled={!row.customerSecondaryPhone || !row.customerPhone}>Both numbers</option>
                    </select>
                    <button type="button" className="btn btn--primary btn--small" disabled={busy === `sim-${row.id}`} onClick={() => assignFromDevice(row, true)}>
                      {busy === `sim-${row.id}` ? 'Working…' : 'Take SIM from device & send'}
                    </button>
                    <button type="button" className="btn btn--outline btn--small" disabled={busy === `sim-${row.id}`} onClick={() => assignFromDevice(row, false)}>
                      Take SIM only
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <div className="field-empty field-empty--tight">
              <p className="field-empty__title">No vehicle is waiting for a microphone number</p>
              <p>A vehicle appears here once it is installed and its package includes the microphone.</p>
            </div>
          )
        ) : null}
      </section>

      <section className="field-block">
        <header className="field-block__head">
          <h2>Numbers assigned</h2>
          <p>Every vehicle that has its microphone number, with when it was saved and whether the customer was sent it.</p>
        </header>
        {assigned.rows.length ? (
          <div className="field-table-wrap">
            <table className="field-table">
              <thead><tr><th>Customer</th><th>Vehicle</th><th>Microphone number</th><th>Saved</th><th>Sent to customer</th><th /></tr></thead>
              <tbody>
                {assigned.rows.map((row) => (
                  <tr key={row.id}>
                    <td>{row.customerName}</td>
                    <td>{row.registration || '—'}</td>
                    <td><strong>{row.number}</strong>{row.source === 'device_sim' ? <span className="field-table__muted"> · device SIM</span> : null}</td>
                    <td className="field-table__muted">{row.assignedAt ? `${formatDateTime(row.assignedAt)}${row.assignedByName ? ` · ${row.assignedByName}` : ''}` : '—'}</td>
                    <td>
                      {row.sentAt
                        ? <span className="field-chip field-chip--ok">Sent {formatDateTime(row.sentAt)} · {row.sentTo}</span>
                        : <span className="field-chip field-chip--warn">Not sent yet</span>}
                    </td>
                    <td>
                      <select aria-label={`Send to, ${row.customerName}`} value={contacts[row.id] ?? 'primary'} onChange={(event) => setContacts((previous) => ({ ...previous, [row.id]: event.target.value }))}>
                        <option value="primary">Primary {row.customerPhone ? `· ${row.customerPhone}` : '(none)'}</option>
                        <option value="secondary" disabled={!row.customerSecondaryPhone}>Secondary {row.customerSecondaryPhone ? `· ${row.customerSecondaryPhone}` : '(none)'}</option>
                        <option value="both" disabled={!row.customerSecondaryPhone || !row.customerPhone}>Both</option>
                      </select>{' '}
                      <button type="button" className="field-link-button" disabled={busy === `resend-${row.id}`} onClick={() => sendAgain(row)}>
                        {busy === `resend-${row.id}` ? 'Sending…' : row.sentAt ? 'Send again' : 'Send'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="field-empty field-empty--tight">
            <p className="field-empty__title">No number has been assigned yet</p>
            <p>Saved numbers appear here with the customer and vehicle.</p>
          </div>
        )}
      </section>
    </div>
  );
}
