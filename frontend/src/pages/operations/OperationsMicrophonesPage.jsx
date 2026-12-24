import { useCallback, useEffect, useState } from 'react';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import {
  assignMicrophoneFromDevice,
  createMicrophone,
  fetchMicrophoneTasks,
  fetchMicrophones,
  previewTemplateMessage,
  releaseMicrophone,
  sendTemplateMessage,
} from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';

export default function OperationsMicrophonesPage() {
  useDocumentTitle('Microphones');
  const [inventory, setInventory] = useState({ status: 'loading', rows: [], meta: null, error: null });
  const [tasks, setTasks] = useState({ status: 'loading', rows: [], error: null });
  const [number, setNumber] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [welcome, setWelcome] = useState(null);
  const [contacts, setContacts] = useState({});

  const load = useCallback(async (signal) => {
    try {
      const [inventoryPayload, taskPayload] = await Promise.all([
        fetchMicrophones({ signal }),
        fetchMicrophoneTasks({ signal }),
      ]);
      setInventory({ status: 'ready', rows: inventoryPayload.data ?? [], meta: inventoryPayload.meta ?? null, error: null });
      setTasks({ status: 'ready', rows: taskPayload.data ?? [], error: null });
    } catch (error) {
      if (error.name === 'AbortError') return;
      setInventory((previous) => ({ ...previous, status: 'error', error: error.message }));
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

  async function addNumber(event) {
    event.preventDefault();
    setBusy('add');
    setFeedback(null);
    try {
      await createMicrophone({ number, label });
      setNumber('');
      setLabel('');
      await load();
      setFeedback({ tone: 'ok', text: 'Number added to the inventory.' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message });
    } finally {
      setBusy('');
    }
  }

  /* The welcome message is filled in and shown first, so Operations can check the phone number before it goes out. */
  async function openWelcome(ids, customerName) {
    if (!ids) return;
    setWelcome({ ...ids, customerName, status: 'loading', preview: null, error: '' });
    try {
      const payload = await previewTemplateMessage(ids);
      setWelcome((previous) => (previous ? { ...previous, status: 'ready', preview: payload.data } : previous));
    } catch (error) {
      setWelcome((previous) => (previous ? { ...previous, status: 'error', error: error.message } : previous));
    }
  }

  async function sendWelcome() {
    if (!welcome) return;
    setWelcome((previous) => ({ ...previous, status: 'sending', error: '' }));
    try {
      const payload = await sendTemplateMessage({ templateId: welcome.templateId, customerId: welcome.customerId, jobId: welcome.jobId });
      const outcome = payload?.data;
      if (outcome?.sent) setWelcome((previous) => ({ ...previous, status: 'sent' }));
      else setWelcome((previous) => ({ ...previous, status: 'ready', error: outcome?.error || 'The message could not be sent.' }));
    } catch (error) {
      setWelcome((previous) => ({ ...previous, status: 'ready', error: error.message }));
    }
  }

  async function release(id) {
    setBusy(`release-${id}`);
    setFeedback(null);
    try {
      await releaseMicrophone(id);
      await load();
      setFeedback({ tone: 'ok', text: 'Number returned to the pool.' });
    } catch (error) {
      setFeedback({ tone: 'error', text: error.message });
    } finally {
      setBusy('');
    }
  }

  return (
    <div className="field-page">
      <div className="field-strip">
        <div><span>Available</span><strong>{inventory.meta?.available ?? 0}</strong></div>
        <div><span>Assigned</span><strong>{inventory.meta?.assigned ?? 0}</strong></div>
        <div><span>Vehicles waiting</span><strong>{tasks.rows.length}</strong></div>
      </div>

      {feedback ? (
        <div className={`field-message field-message--${feedback.tone}`} role={feedback.tone === 'error' ? 'alert' : 'status'}>
          {feedback.text}
        </div>
      ) : null}

      {inventory.error ? <div className="field-alert" role="alert"><p>{inventory.error}</p></div> : null}

      {welcome ? (
        <section className="field-block mic-welcome" aria-live="polite">
          <header className="field-block__head">
            <h2>Send the welcome message</h2>
            <p>To {welcome.customerName}. Check the message and the phone number, then send.</p>
          </header>
          {welcome.status === 'loading' ? <p className="data-state">Preparing the message…</p> : null}
          {welcome.preview ? (
            <>
              <blockquote className="mic-welcome__text">{welcome.preview.text}</blockquote>
              <p className="mic-welcome__to">WhatsApp number: <strong>{welcome.preview.customer.phone || 'none saved'}</strong></p>
              {welcome.preview.missing.length ? (
                <p className="field-note">Cannot be sent yet: {welcome.preview.missing.map((item) => item.hint).join('; ')}.</p>
              ) : null}
            </>
          ) : null}
          {welcome.error ? <div className="field-message field-message--error" role="alert">{welcome.error}</div> : null}
          {welcome.status === 'sent' ? <div className="field-message field-message--ok" role="status">Welcome message sent.</div> : null}
          <div className="mic-welcome__actions">
            {welcome.status !== 'sent' ? (
              <button type="button" className="btn btn--primary" disabled={!welcome.preview?.canSend || welcome.status === 'sending'} onClick={sendWelcome}>
                {welcome.status === 'sending' ? 'Sending…' : 'Send welcome message'}
              </button>
            ) : null}
            <button type="button" className="btn btn--outline" onClick={() => setWelcome(null)}>{welcome.status === 'sent' ? 'Done' : 'Not now'}</button>
          </div>
        </section>
      ) : null}


      <section className="field-block">
        <header className="field-block__head">
          <h2>Waiting for a number</h2>
          <p>Standard and Premium installations generate this task as soon as operations approves them.</p>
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
              <p>Assignments appear here after a Standard or Premium installation is approved.</p>
            </div>
          )
        ) : null}
      </section>

      <section className="field-block">
        <header className="field-block__head">
          <h2>Number inventory</h2>
          <p>A number can only be active on one vehicle. Releasing it returns it to the pool without erasing its history.</p>
        </header>

        <form className="field-form" onSubmit={addNumber}>
          <label className="field-field">
            <span>Microphone number</span>
            <input type="text" value={number} onChange={(event) => setNumber(event.target.value)} placeholder="e.g. 0300 000 0000" required />
          </label>
          <label className="field-field">
            <span>Label</span>
            <input type="text" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Optional note" />
          </label>
          <button type="submit" className="btn btn--outline btn--small" disabled={busy === 'add'}>
            {busy === 'add' ? 'Adding…' : 'Add number'}
          </button>
        </form>

        {inventory.rows.length ? (
          <div className="field-table-wrap">
            <table className="field-table">
              <thead><tr><th>Number</th><th>Status</th><th>Customer</th><th>Assigned</th><th /></tr></thead>
              <tbody>
                {inventory.rows.map((row) => (
                  <tr key={row.id}>
                    <td><strong>{row.number}</strong>{row.label ? <span className="field-table__muted"> · {row.label}</span> : null}</td>
                    <td>
                      <span className={`field-chip field-chip--${row.status === 'available' ? 'ok' : row.status === 'assigned' ? 'warn' : 'plain'}`}>
                        {row.status}
                      </span>
                    </td>
                    <td>{row.customer?.name ?? '—'}</td>
                    <td className="field-table__muted">{row.assignedAt ? formatDateTime(row.assignedAt) : '—'}</td>
                    <td>
                      {row.status === 'assigned' ? (
                        <button type="button" className="field-link-button" disabled={busy === `release-${row.id}`} onClick={() => release(row.id)}>
                          {busy === `release-${row.id}` ? 'Releasing…' : 'Release'}
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="field-empty field-empty--tight">
            <p className="field-empty__title">The inventory is empty</p>
            <p>Add the microphone numbers the business owns. Until a number exists, no Standard or Premium vehicle can be completed.</p>
          </div>
        )}
      </section>
    </div>
  );
}
