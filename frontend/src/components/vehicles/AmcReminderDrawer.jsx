import { useEffect, useState } from 'react';

import { previewTemplateMessage, sendTemplateMessage } from '../../lib/api.js';

/** Shows the exact AMC reminder and the number it goes to. Nothing is sent until the person presses Send. */
export default function AmcReminderDrawer({ vehicle, onClose }) {
  const [preview, setPreview] = useState(null);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const request = { customerId: vehicle.customer.id, jobId: vehicle.id, amcReminder: true };

  useEffect(() => {
    const controller = new AbortController();
    previewTemplateMessage({ customerId: vehicle.customer.id, jobId: vehicle.id, amcReminder: true }, { signal: controller.signal })
      .then((payload) => {
        setPreview(payload.data);
        setPhone(payload.data.phones[0] ?? '');
      })
      .catch((failure) => { if (failure.name !== 'AbortError') setError(failure.message); });
    return () => controller.abort();
  }, [vehicle.customer.id, vehicle.id]);

  async function send() {
    setError('');
    setSending(true);
    try {
      const payload = await sendTemplateMessage({ ...request, phone });
      if (payload.data.sent) setSent(true);
      else setError(payload.data.error || 'The message could not be sent.');
    } catch (failure) {
      setError(failure.message || 'The message could not be sent.');
    } finally {
      setSending(false);
    }
  }

  const problem = preview && (preview.missing.length ? preview.missing.map((item) => item.hint).join('; ') : (!preview.phones.length ? 'this customer has no valid phone number' : ''));

  return (
    <div className="drawer-root" role="presentation">
      <button type="button" className="drawer-backdrop" onClick={sending ? undefined : onClose} aria-label="Close reminder" />
      <section className="drawer" role="dialog" aria-modal="true" aria-labelledby="amc-reminder-title">
        <header className="drawer__head">
          <div>
            <p className="drawer__eyebrow">{vehicle.vehicle.registration} · {vehicle.customer.name}</p>
            <h2 className="drawer__title" id="amc-reminder-title">WhatsApp AMC reminder</h2>
            <p className="drawer__subtitle">Check the message and the number, then send.</p>
          </div>
          <button type="button" className="drawer__close" onClick={onClose} disabled={sending} aria-label="Close">×</button>
        </header>
        <div className="drawer__form">
          {!preview && !error ? <p className="data-state" role="status">Preparing the message…</p> : null}
          {preview ? (
            <div className="field-grid">
              <label className="field field--full">
                <span className="field__label">Send to</span>
                <select className="input" value={phone} onChange={(event) => setPhone(event.target.value)} disabled={sending || sent}>
                  {preview.phones.map((number) => <option key={number} value={number}>{number}</option>)}
                </select>
              </label>
              <div className="field field--full">
                <span className="field__label">{preview.template.name}</span>
                <p style={{ whiteSpace: 'pre-wrap' }}>{preview.text}</p>
              </div>
            </div>
          ) : null}
          {problem ? <p className="form-alert" role="alert">Cannot send: {problem}.</p> : null}
          {error ? <p className="form-alert" role="alert">{error}</p> : null}
          {sent ? <p className="form-notice" role="status">Reminder sent to {phone}.</p> : null}
          <footer className="drawer__foot">
            <button type="button" className="btn btn--outline" onClick={onClose} disabled={sending}>{sent ? 'Close' : 'Cancel'}</button>
            {!sent ? <button type="button" className="btn btn--primary" onClick={send} disabled={!preview || Boolean(problem) || sending}>{sending ? 'Sending…' : 'Send on WhatsApp'}</button> : null}
          </footer>
        </div>
      </section>
    </div>
  );
}
