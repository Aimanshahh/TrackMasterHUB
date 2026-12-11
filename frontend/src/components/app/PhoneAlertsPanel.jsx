import { useEffect, useState } from 'react';

import { fetchPushStatus, sendPushTest } from '../../lib/api.js';

const inApp = import.meta.env.VITE_APP_MODE === 'mobile';

/** Shows whether phone alerts can reach this account and sends a test alert, with the reason when it cannot. */
export default function PhoneAlertsPanel() {
  const [status, setStatus] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    fetchPushStatus().then((payload) => setStatus(payload.data)).catch((statusError) => setError(statusError.message));
  }, []);

  let phoneError = '';
  try { phoneError = localStorage.getItem('tm_push_error') ?? ''; } catch { /* storage unavailable */ }

  async function test() {
    setBusy(true);
    setResult(null);
    setError(null);
    try {
      const payload = await sendPushTest();
      setResult(payload.data);
      const refreshed = await fetchPushStatus();
      setStatus(refreshed.data);
    } catch (testError) {
      setError(testError.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sp-block">
      <header className="sp-block__head"><h3>Phone alerts</h3></header>
      {status ? (
        <ul className="sp-notes-list">
          <li>Server: {status.serverReady ? 'ready to send alerts.' : `not ready. ${status.problem}`}</li>
          <li>Phones registered for your account: {status.devicesForYou}{status.devicesForYou === 0 ? ' — open the TrackMaster phone app, sign in and allow notifications.' : '.'}</li>
          {inApp ? <li>This phone: {phoneError ? `could not register (${phoneError}).` : 'no registration problem reported.'}</li> : <li>You are on the website. Phone alerts only register from the phone app.</li>}
        </ul>
      ) : error ? null : <p className="sp-block__meta">Checking…</p>}
      <button type="button" className="btn btn--outline btn--small" onClick={test} disabled={busy}>{busy ? 'Sending…' : 'Send me a test alert'}</button>
      {result ? (
        <p className={result.sent > 0 ? 'form-notice' : 'form-alert'} role="status">
          {result.sent > 0 ? `Sent to ${result.sent} phone${result.sent === 1 ? '' : 's'}. Check the notification shade.` : `Nothing was sent. ${result.errors.join(' ')}`}
          {result.sent > 0 && result.errors.length ? ` Also: ${result.errors.join(' ')}` : ''}
        </p>
      ) : null}
      {error ? <p className="form-alert" role="alert">{error}</p> : null}
    </section>
  );
}
