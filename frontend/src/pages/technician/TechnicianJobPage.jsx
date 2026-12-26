import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { useDocumentTitle } from '../../hooks/useDocumentTitle.js';
import { useTechnicianJob } from '../../hooks/useTechnician.js';
import {
  markBatteryBackupLow,
  markEngineKillUnsupported,
  requestEngineKillTest,
  runTechnicianPortalCheck,
  saveTechnicianTest,
  selectTechnicianStock,
  submitInstallationForReview,
} from '../../lib/api.js';
import { formatDateTime } from '../../lib/format.js';
import TechnicianInspection from './TechnicianInspection.jsx';
import TechnicianRedoJob from './TechnicianRedoJob.jsx';
import TechnicianRemovalJob from './TechnicianRemovalJob.jsx';

function toneFor(status) {
  if (status === 'verified') return 'ok';
  if (status === 'failed') return 'bad';
  if (status === 'requested' || status === 'not_supported' || status === 'skipped') return 'warn';
  return 'plain';
}

function labelFor(status) {
  if (status === 'verified') return 'Verified';
  if (status === 'failed') return 'Failed';
  if (status === 'requested') return 'Requested';
  if (status === 'not_supported') return 'Not possible';
  if (status === 'skipped') return 'Skipped — battery low';
  return 'Not done';
}

const AUTO_READ_SECONDS = 10;

function Steps({ items }) {
  return (
    <ol className="tj-steps">
      {items.map((item, index) => (
        <li key={item.label} className={item.done ? 'is-done' : ''}>
          <span className="tj-steps__dot" aria-hidden="true">{item.done ? '✓' : index + 1}</span>
          <span className="tj-steps__text">{item.label}{item.hint ? <small>{item.hint}</small> : null}</span>
          <span className="tj-steps__state">{item.done ? 'Seen' : 'Waiting'}</span>
        </li>
      ))}
    </ol>
  );
}

const hasNumber = (value) => value !== null && value !== undefined && value !== '' && Number.isFinite(Number(value));

/** Tapping the numbers opens the spot in the phone's map app (or Google Maps in a browser). */
function CoordinatesLink({ latitude, longitude }) {
  const lat = Number(latitude).toFixed(5);
  const lng = Number(longitude).toFixed(5);
  return (
    <a href={`https://www.google.com/maps?q=${lat},${lng}`} target="_blank" rel="noopener noreferrer">
      {lat}, {lng} · open map
    </a>
  );
}

function Reading({ label, value, tone = 'plain', note }) {
  return (
    <div className={`tj-reading tj-reading--${tone}`}>
      <span className="tj-reading__label">{label}</span>
      <strong className="tj-reading__value">{value}</strong>
      {note ? <small>{note}</small> : null}
    </div>
  );
}

export default function TechnicianJobPage() {
  const { id } = useParams();
  const { data, status, error, refresh } = useTechnicianJob(id);
  const job = data?.job;
  useDocumentTitle(job ? `${job.reference}` : 'Installation');

  const [imei, setImei] = useState('');
  const [simNumber, setSimNumber] = useState('');
  const [vehicleType, setVehicleType] = useState('');
  const [spot, setSpot] = useState('');
  const [otherSpot, setOtherSpot] = useState('');
  const [engineKillNote, setEngineKillNote] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState(null);

  useEffect(() => {
    if (!job) return;
    setImei(job.deviceImei ?? '');
    setSimNumber(job.simNumber ?? '');
    const saved = job.testing?.location;
    setVehicleType(saved?.vehicleType ?? '');
    if (saved?.fittingSpot === 'other') {
      setSpot('other');
      setOtherSpot((saved.physicalLocation ?? '').split(' · ').slice(1).join(' · '));
    } else {
      setSpot(saved?.fittingSpot ?? '');
      setOtherSpot('');
    }
  }, [job?.deviceImei, job?.simNumber, job?.id]);

  const pairedDevice = (data?.stock?.devices ?? []).find((device) => device.imei === imei.trim());

  useEffect(() => {
    if (pairedDevice?.simNumber) setSimNumber(pairedDevice.simNumber);
  }, [pairedDevice?.simNumber]);

  const closed = job ? ['completed', 'cancelled'].includes(job.status) : false;
  const submitted = Boolean(job?.testing?.submittedAt) && job?.testing?.review?.status === 'pending';

  const testsOpen = job
    ? ['battery', 'ignition', 'location'].some((key) => !['verified', ...(key === 'battery' ? ['skipped'] : [])].includes(job.testing?.[key]?.status))
    : false;
  const watching = Boolean(job?.deviceImei) && !closed && !submitted && testsOpen && job?.requestType !== 'removal' && job?.requestType !== 'redo';
  const [lastRead, setLastRead] = useState(null);
  const [batteryNote, setBatteryNote] = useState('');
  const [readError, setReadError] = useState('');

  /* While the tests are open the screen re-reads the portal by itself, so an
     ignition ON and then OFF (or a battery disconnect and reconnect) is caught
     without pressing anything. */
  useEffect(() => {
    if (!watching) return undefined;
    let stopped = false;
    let running = false;
    async function readNow() {
      if (stopped || running) return;
      running = true;
      try {
        await runTechnicianPortalCheck(id, { auto: true });
        if (!stopped) { setLastRead(new Date()); setReadError(''); await refresh(); }
      } catch (problem) {
        if (!stopped) setReadError(problem.message || 'The portal could not be read just now.');
      } finally { running = false; }
    }
    /* Read straight away, every few seconds while the screen is showing, and the
       moment the technician comes back to this tab from the portal. */
    readNow();
    const timer = setInterval(() => { if (!document.hidden) readNow(); }, AUTO_READ_SECONDS * 1000);
    const onVisible = () => { if (!document.hidden) readNow(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [watching, id]);

  const missing = useMemo(() => {
    if (!job) return [];
    const t = job.testing ?? {};
    const list = [];
    if (!job.deviceImei || !job.simNumber) list.push('select your device and SIM');
    if (!['verified', 'skipped'].includes(t.battery?.status)) list.push('battery disconnect check (or note that the vehicle battery backup is low)');
    if (t.ignition?.status !== 'verified') list.push('ignition ON/OFF check');
    if (t.location?.status !== 'verified') list.push('geolocation check');
    if (t.engineKillApplicable && !['requested', 'verified', 'not_supported'].includes(t.engineKillTest?.status)) list.push('engine kill');
    return list;
  }, [job]);

  async function run(action, work) {
    setBusy(action);
    setMessage(null);
    try {
      await work();
      await refresh();
      return true;
    } catch (problem) {
      setMessage({ tone: 'error', text: problem.message });
      return false;
    } finally {
      setBusy('');
    }
  }

  async function saveStock(event) {
    event.preventDefault();
    const ok = await run('stock', () => selectTechnicianStock(id, { imei, simNumber }));
    if (ok) setMessage({ tone: 'ok', text: 'Device and SIM confirmed against your stock.' });
  }

  async function checkNow() {
    const ok = await run('portal', () => runTechnicianPortalCheck(id));
    if (ok) setMessage({ tone: 'ok', text: 'Read from the tracking portal.' });
  }

  async function saveLocation(event) {
    event.preventDefault();
    const ok = await run('location', () => saveTechnicianTest(id, { location: { vehicleType, spot, other: otherSpot } }));
    if (ok) setMessage({ tone: 'ok', text: 'Fitting location saved.' });
  }

  async function saveManual(key, status) {
    const ok = await run(`manual-${key}`, () => saveTechnicianTest(id, { [key]: { status, note: 'Not exposed by the portal for this device' } }));
    if (ok) setMessage({ tone: 'ok', text: 'Recorded manually because the portal does not report it for this device.' });
  }

  async function batteryLow(event) {
    event.preventDefault();
    const ok = await run('battery-low', () => markBatteryBackupLow(id, { note: batteryNote }));
    if (ok) { setBatteryNote(''); setMessage({ tone: 'ok', text: 'Noted. You can finish the other tests and submit; Operations will see the battery backup is low.' }); }
  }

  async function batteryLowUndo() {
    const ok = await run('battery-low-undo', () => markBatteryBackupLow(id, { clear: true }));
    if (ok) setMessage({ tone: 'ok', text: 'Battery test is back on. Disconnect and reconnect the battery to test it.' });
  }

  async function cannotKill(event) {
    event.preventDefault();
    const ok = await run('unsupported', () => markEngineKillUnsupported(id, { note: engineKillNote }));
    if (ok) { setEngineKillNote(''); setMessage({ tone: 'ok', text: 'Noted. Operations will see that this vehicle cannot take an engine kill.' }); }
  }

  async function requestKill(event) {
    event.preventDefault();
    const ok = await run('kill', () => requestEngineKillTest(id, { note: engineKillNote }));
    if (ok) {
      setEngineKillNote('');
      setMessage({ tone: 'ok', text: 'Request sent to operations. They will coordinate the kill and restore test.' });
    }
  }

  async function submit(event) {
    event.preventDefault();
    const ok = await run('submit', () => submitInstallationForReview(id));
    if (ok) setMessage({ tone: 'ok', text: 'Submitted to operations for approval.' });
  }

  if (status === 'loading') return <div className="tech-page"><p className="tech-state">Loading the installation…</p></div>;

  if (error) {
    return (
      <div className="tech-page">
        <div className="tech-alert" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--outline btn--small" onClick={refresh}>Try again</button>
        </div>
      </div>
    );
  }

  if (!job) return null;
  if (job.requestType === 'removal') return <TechnicianRemovalJob job={job} refresh={refresh} />;
  if (job.requestType === 'redo' && job.complaintRedo) return <TechnicianInspection job={job} refresh={refresh} />;
  if (job.requestType === 'redo') return <TechnicianRedoJob job={job} refresh={refresh} />;

  const telemetry = data?.telemetry;
  const t = job.testing ?? {};
  const review = t.review ?? {};
  const engineKillTest = t.engineKillTest ?? {};
  const stockReady = Boolean(job.deviceImei && job.simNumber);
  const testsDone = ['battery', 'ignition', 'location'].filter((key) => t[key]?.status === 'verified' || (key === 'battery' && t[key]?.status === 'skipped')).length;
  const readAt = lastRead ?? (t.portalCheck?.at ? new Date(t.portalCheck.at) : null);
  const ignitionText = telemetry?.ignitionOn === null || telemetry?.ignitionOn === undefined ? 'Not reported' : telemetry.ignitionOn ? 'ON' : 'OFF';
  const batteryText = telemetry?.batteryConnected === null || telemetry?.batteryConnected === undefined ? 'Not reported' : telemetry.batteryConnected ? 'Connected' : 'Disconnected';
  const placeName = telemetry?.address && telemetry.address.trim() !== '-' ? telemetry.address.trim() : (t.location?.landmark || '');
  const lat = hasNumber(telemetry?.latitude) ? telemetry.latitude : t.location?.latitude;
  const lng = hasNumber(telemetry?.longitude) ? telemetry.longitude : t.location?.longitude;
  const hasPosition = hasNumber(lat) && hasNumber(lng);
  /* The landmark when the portal has a street name; otherwise the coordinates, which open the map when tapped. */
  const placeNote = placeName || (hasPosition ? <CoordinatesLink latitude={lat} longitude={lng} /> : '');

  return (
    <div className="tj">
      <Link className="tj-back" to="/technician/installations">← All installations</Link>

      {message ? (
        <div className={`tj-alert tj-alert--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>{message.text}</div>
      ) : null}

      {submitted ? (
        <div className="tj-alert tj-alert--wait">
          <strong>Waiting on Operations</strong>
          <span>Submitted {formatDateTime(t.submittedAt)}. You will be told when it is approved or needs a retest.</span>
        </div>
      ) : null}

      {review.status === 'rejected' || review.status === 'retest' ? (
        <div className="tj-alert tj-alert--error">
          <strong>{review.status === 'rejected' ? 'Rejected by Operations' : 'Retest requested'}</strong>
          <span>{review.note || 'Operations asked for the installation to be checked again.'}</span>
        </div>
      ) : null}

      <header className="tj-head">
        <div className="tj-head__top">
          <span className="tj-head__ref">{job.reference}</span>
          <span className="tj-chip">{job.statusLabel}</span>
        </div>
        <h1>{job.customerName}</h1>
        <p className="tj-head__vehicle">{job.vehicle?.label || 'Vehicle'} · {job.vehicle?.registration || 'no registration'}</p>
        <dl className="tj-facts">
          <div><dt>Schedule</dt><dd>{formatDateTime(job.scheduledAt)}</dd></div>
          <div><dt>Station</dt><dd>{job.vehicle?.station || '—'}</dd></div>
          <div><dt>Package</dt><dd>{job.packageName || '—'}</dd></div>
          <div><dt>Contact</dt><dd>{job.phone || '—'}</dd></div>
          <div className="tj-facts__wide"><dt>Address</dt><dd>{job.installation?.address || 'Not recorded yet'}</dd></div>
        </dl>
        {job.transfer ? (
          <p className="tj-note"><strong>Device transfer</strong>Take the device off {job.transfer.fromRegistration || 'the old vehicle'} {job.transfer.fromLabel ? `(${job.transfer.fromLabel}) ` : ''}and fit it on {job.vehicle?.registration}. Then run the usual tests on the new vehicle.</p>
        ) : null}
        {job.packageChecklist?.notIncluded?.length ? (
          <p className="tj-note"><strong>Not included for this customer</strong>{job.packageChecklist.notIncluded.join(' · ')}</p>
        ) : null}
        {job.packageChecklist?.items?.length ? (
          <p className="tj-note"><strong>Package includes</strong>{job.packageChecklist.items.join(' · ')}</p>
        ) : null}
        {job.notes ? <p className="tj-note"><strong>Operations note</strong>{job.notes}</p> : null}
      </header>

      <nav className="tj-progress" aria-label="Progress">
        <span className={stockReady ? 'is-done' : 'is-now'}><i>{stockReady ? '✓' : 1}</i>Device &amp; SIM</span>
        <span className={testsDone === 3 ? 'is-done' : stockReady ? 'is-now' : ''}><i>{testsDone === 3 ? '✓' : 2}</i>Tests {testsDone}/3</span>
        <span className={submitted || closed ? 'is-done' : testsDone === 3 ? 'is-now' : ''}><i>{submitted || closed ? '✓' : 3}</i>Submit</span>
      </nav>

      <section className="tj-card">
        <div className="tj-card__head">
          <h2>Device &amp; SIM</h2>
          <span className={`tj-pill tj-pill--${stockReady ? 'ok' : 'plain'}`}>{stockReady ? 'Selected' : 'Not selected'}</span>
        </div>
        <p className="tj-card__lead">Type the IMEI exactly as printed. Its bound SIM appears here by itself. Both must be in your own stock.</p>

        <form className="tj-form" onSubmit={saveStock}>
          <label className="tj-field">
            <span>Device IMEI</span>
            <input
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={imei}
              onChange={(event) => setImei(event.target.value)}
              list="tech-device-options"
              disabled={closed || busy === 'stock'}
              placeholder="e.g. 354735376636604"
            />
            <datalist id="tech-device-options">
              {(data?.stock?.devices ?? []).map((device) => <option key={device.id} value={device.imei}>{device.simNumber ? `SIM ${device.simNumber}` : 'no SIM bound'}</option>)}
            </datalist>
          </label>

          {pairedDevice ? (
            <div className={`tj-bound tj-bound--${pairedDevice.simNumber ? 'ok' : 'none'}`}>
              <span className="tj-bound__label">Bound SIM</span>
              <strong>{pairedDevice.simNumber || 'None yet'}</strong>
              <small>
                {pairedDevice.simNumber
                  ? (pairedDevice.configured ? 'Paired and configured by Operations.' : 'Paired. Operations has not checked this pair yet.')
                  : 'Operations has not bound a SIM to this device. Enter the SIM you are fitting, or ask Operations.'}
              </small>
            </div>
          ) : null}

          <label className="tj-field">
            <span>SIM number</span>
            <input
              type="text"
              autoComplete="off"
              value={simNumber}
              onChange={(event) => setSimNumber(event.target.value)}
              list="tech-sim-options"
              disabled={closed || busy === 'stock' || Boolean(pairedDevice?.simNumber)}
              placeholder="SIM fitted with this device"
            />
            <datalist id="tech-sim-options">
              {(data?.stock?.sims ?? []).map((sim) => <option key={sim.id} value={sim.number} />)}
            </datalist>
          </label>

          <button type="submit" className="btn btn--primary tj-btn" disabled={closed || busy === 'stock'}>
            {busy === 'stock' ? 'Checking…' : stockReady ? 'Update device & SIM' : 'Confirm device & SIM'}
          </button>
        </form>

        {(data?.stock?.devices ?? []).length === 0 ? (
          <p className="tj-hint">No device is issued to you right now. Ask Operations to assign stock before you install.</p>
        ) : null}
      </section>

      <section className="tj-card">
        <div className="tj-card__head">
          <h2>Live portal reading</h2>
          {watching ? <span className="tj-live"><i />Live</span> : <span className="tj-asof">{readAt ? `read ${formatDateTime(readAt)}` : 'not read yet'}</span>}
        </div>
        <p className="tj-card__lead">
          Read from the tracking portal by IMEI. {watching ? `It refreshes by itself every ${AUTO_READ_SECONDS} seconds, so just switch the ignition and the battery — each change is caught.` : 'Tap Check now to read it again.'}
        </p>

        {telemetry?.found ? (
          <div className="tj-readings">
            <Reading label="Ignition" value={ignitionText} tone={telemetry.ignitionOn === null ? 'plain' : telemetry.ignitionOn ? 'ok' : 'off'} />
            <Reading label="Main battery" value={batteryText} tone={telemetry.batteryConnected === null ? 'plain' : telemetry.batteryConnected ? 'ok' : 'bad'} note={telemetry.internalBatteryPercent != null ? `Tracker battery ${telemetry.internalBatteryPercent}%` : undefined} />
            <Reading
              label="Location"
              value={hasPosition ? 'Received' : 'Not reported'}
              tone={hasPosition ? 'ok' : 'plain'}
              note={hasPosition ? (placeName ? <>{placeName}<br /><CoordinatesLink latitude={lat} longitude={lng} /></> : <>No street name for this spot<br /><CoordinatesLink latitude={lat} longitude={lng} /></>) : undefined}
            />
            <Reading label="Last report" value={telemetry.lastSeenAt ? formatDateTime(telemetry.lastSeenAt) : 'Never'} note={telemetry.gpsState ? `Device is ${telemetry.gpsState}` : undefined} />
          </div>
        ) : (
          <p className="tj-hint">{job.deviceImei ? (t.portalCheck?.message || 'The portal has not been read for this IMEI yet.') : 'Confirm your device above to start reading the portal.'}</p>
        )}

        {t.portalCheck?.message && telemetry?.found ? <p className="tj-hint">{t.portalCheck.message}</p> : null}
        {readError ? <p className="tj-hint tj-hint--error" role="alert">Automatic read failed: {readError} It will try again.</p> : null}

        {!closed ? (
          <button type="button" className="btn btn--primary tj-btn" onClick={checkNow} disabled={busy === 'portal' || !job.deviceImei}>
            {busy === 'portal' ? 'Reading the portal…' : 'Check now'}
          </button>
        ) : null}

        {telemetry?.found && telemetry.sensors?.length ? (
          <details className="tj-sensors" open={telemetry.ignitionOn === null || telemetry.batteryConnected === null}>
            <summary>Everything the portal reports ({telemetry.sensors.length})</summary>
            <ul>
              {telemetry.sensors.map((sensor, index) => <li key={`${sensor.type}-${index}`}><span>{sensor.name || sensor.type}</span><strong>{sensor.value || '—'}</strong></li>)}
            </ul>
          </details>
        ) : null}
      </section>

      <section className={`tj-card tj-test tj-test--${toneFor(t.ignition?.status)}`}>
        <div className="tj-card__head">
          <h2>Ignition ON / OFF</h2>
          <span className={`tj-pill tj-pill--${toneFor(t.ignition?.status)}`}>{t.ignition?.status === 'verified' ? 'Done' : labelFor(t.ignition?.status)}</span>
        </div>
        <Steps items={[
          { label: 'Ignition ON', hint: 'Turn the key to ON', done: Boolean(t.ignition?.seenOn) },
          { label: 'Ignition OFF', hint: 'Turn it OFF again', done: Boolean(t.ignition?.seenOff) },
        ]} />
        {!closed && telemetry?.found && telemetry.ignitionOn === null && t.ignition?.status !== 'verified' ? (
          <button type="button" className="btn btn--outline btn--small tj-btn" disabled={busy === 'manual-ignition'} onClick={() => saveManual('ignition', 'verified')}>Portal does not report it — mark passed</button>
        ) : null}
      </section>

      <section className={`tj-card tj-test tj-test--${toneFor(t.battery?.status)}`}>
        <div className="tj-card__head">
          <h2>Battery disconnect</h2>
          <span className={`tj-pill tj-pill--${toneFor(t.battery?.status)}`}>{t.battery?.status === 'verified' ? 'Done' : labelFor(t.battery?.status)}</span>
        </div>
        <Steps items={[
          { label: 'Battery disconnected', hint: 'Disconnect the vehicle battery', done: Boolean(t.battery?.seenDisconnected) },
          { label: 'Battery reconnected', hint: 'Reconnect it', done: Boolean(t.battery?.seenConnected) },
        ]} />
        {t.battery?.backupLow ? (
          <p className="tj-note"><strong>Vehicle battery backup is low</strong>{t.battery.note || 'Disconnect test skipped.'}{!closed && t.battery.status === 'skipped' ? <> <button type="button" className="btn btn--outline btn--small" disabled={busy === 'battery-low-undo'} onClick={batteryLowUndo}>Test it after all</button></> : null}</p>
        ) : null}
        {!closed && !t.battery?.backupLow && t.battery?.status !== 'verified' ? (
          <form className="tj-form tj-form--inline" onSubmit={batteryLow}>
            <label>
              <span>Battery too weak to disconnect?</span>
              <input value={batteryNote} onChange={(event) => setBatteryNote(event.target.value)} placeholder="e.g. battery backup is low, vehicle will not restart" maxLength={500} required />
            </label>
            <button type="submit" className="btn btn--outline btn--small tj-btn" disabled={busy === 'battery-low'}>Battery backup is low — skip this test</button>
          </form>
        ) : null}
        {!closed && telemetry?.found && telemetry.batteryConnected === null && t.battery?.status !== 'verified' && t.battery?.status !== 'skipped' ? (
          <button type="button" className="btn btn--outline btn--small tj-btn" disabled={busy === 'manual-battery'} onClick={() => saveManual('battery', 'verified')}>Portal does not report it — mark passed</button>
        ) : null}
      </section>

      <section className={`tj-card tj-test tj-test--${toneFor(t.location?.status)}`}>
        <div className="tj-card__head">
          <h2>Geolocation</h2>
          <span className={`tj-pill tj-pill--${toneFor(t.location?.status)}`}>{t.location?.status === 'verified' ? 'Done' : labelFor(t.location?.status)}</span>
        </div>
        <Steps items={[
          { label: 'Location received', hint: placeNote || 'The portal shows where the vehicle is', done: Boolean(t.location?.gpsReceived) },
          { label: 'Fitting place added', hint: t.location?.physicalLocation || 'Pick the vehicle, then the place', done: Boolean(t.location?.physicalLocation) },
        ]} />
        {!closed ? (
          <form className="tj-form tj-form--inline" onSubmit={saveLocation}>
            <fieldset className="tj-types">
              <legend>1. What is the vehicle?</legend>
              {(data?.fittingOptions ?? []).map((type) => (
                <label key={type.key} className={vehicleType === type.key ? 'is-on' : ''}>
                  <input
                    type="radio"
                    name="vehicle-type"
                    value={type.key}
                    checked={vehicleType === type.key}
                    onChange={() => { setVehicleType(type.key); setSpot(''); setOtherSpot(''); }}
                  />
                  <span className="tj-types__icon" aria-hidden="true">{{ motorcycle: '🏍️', car: '🚗', truck: '🚚' }[type.key]}</span>
                  <span>{type.label}</span>
                </label>
              ))}
            </fieldset>

            <label className="tj-field">
              <span>2. Where was the device fitted?</span>
              <select value={spot} onChange={(event) => setSpot(event.target.value)} disabled={!vehicleType}>
                <option value="">{vehicleType ? 'Choose a place' : 'Choose the vehicle first'}</option>
                {(data?.fittingOptions ?? []).find((type) => type.key === vehicleType)?.spots.map((place) => (
                  <option key={place} value={place}>{place}</option>
                ))}
                {vehicleType ? <option value="other">Somewhere else (write it)</option> : null}
              </select>
            </label>

            {spot === 'other' ? (
              <label className="tj-field">
                <span>Write the place</span>
                <input type="text" value={otherSpot} onChange={(event) => setOtherSpot(event.target.value)} placeholder="e.g. inside the roof console" maxLength={200} />
              </label>
            ) : null}

            <button
              type="submit"
              className="btn btn--outline btn--small tj-btn"
              disabled={busy === 'location' || !vehicleType || !spot || (spot === 'other' && !otherSpot.trim())}
            >
              {busy === 'location' ? 'Saving…' : 'Save place'}
            </button>
          </form>
        ) : null}
      </section>

      <section className={`tj-card tj-test tj-test--${t.engineKillApplicable ? toneFor(engineKillTest.status) : 'plain'}`}>
        <div className="tj-card__head">
          <h2>Engine kill</h2>
          <span className={`tj-pill tj-pill--${t.engineKillApplicable ? toneFor(engineKillTest.status) : 'plain'}`}>
            {t.engineKillApplicable ? labelFor(engineKillTest.status) : 'Not included'}
          </span>
        </div>
        <p className="tj-card__lead">
          {t.engineKillApplicable
            ? 'Call Operations to test it while the vehicle is stationary. Operations checks it on the portal.'
            : 'Engine kill was not included in this sale, so there is nothing to test.'}
        </p>

        {engineKillTest.requestedAt ? (
          <p className="tj-hint">{engineKillTest.status === 'not_supported' ? 'Reported' : 'Requested'} {formatDateTime(engineKillTest.requestedAt)}{engineKillTest.requestNote ? ` · ${engineKillTest.requestNote}` : ''}</p>
        ) : null}
        {engineKillTest.verifiedAt ? (
          <p className="tj-hint">Verified by {engineKillTest.verifiedByName || 'Operations'} {formatDateTime(engineKillTest.verifiedAt)}</p>
        ) : null}

        {!closed && t.engineKillApplicable && ['not_requested', 'failed'].includes(engineKillTest.status) ? (
          <form className="tj-form" onSubmit={requestKill}>
            <label className="tj-field">
              <span>Note</span>
              <input type="text" value={engineKillNote} onChange={(event) => setEngineKillNote(event.target.value)} placeholder="Request note, or why this vehicle cannot take one" />
            </label>
            <button type="submit" className="btn btn--primary tj-btn" disabled={busy === 'kill'}>
              {busy === 'kill' ? 'Sending…' : 'I called Operations — request test'}
            </button>
            <button type="button" className="btn btn--outline tj-btn" disabled={busy === 'unsupported' || !engineKillNote.trim()} onClick={cannotKill}>
              Vehicle cannot take engine kill
            </button>
          </form>
        ) : null}

        {engineKillTest.status === 'requested' ? (
          <p className="tj-hint">Waiting for Operations to test it. You can submit once the other checks are done.</p>
        ) : null}
      </section>

      {!closed ? (
        <section className="tj-card tj-submit">
          <h2>Submit for approval</h2>
          {missing.length ? (
            <p className="tj-card__lead">Still needed: {missing.join(', ')}.</p>
          ) : (
            <p className="tj-card__lead">Everything is recorded. Operations will review the portal readings and approve the installation.</p>
          )}
          <button type="button" className="btn btn--primary tj-btn" disabled={busy === 'submit' || submitted || missing.length > 0} onClick={submit}>
            {busy === 'submit' ? 'Submitting…' : submitted ? 'Submitted' : 'Submit installation'}
          </button>
        </section>
      ) : (
        <div className="tj-alert tj-alert--wait">
          <strong>{job.status === 'completed' ? 'Installation approved' : 'Installation cancelled'}</strong>
          <span>{job.status === 'completed' ? `Approved and completed${job.completedAt ? ` on ${formatDateTime(job.completedAt)}` : ''}.` : 'This installation was cancelled by the sales team.'}</span>
        </div>
      )}
    </div>
  );
}
