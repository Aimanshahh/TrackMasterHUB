import DeviceToken from '../../models/DeviceToken.js';

/**
 * Sends a phone alert through Firebase Cloud Messaging. It only works once the
 * server has FIREBASE_SERVICE_ACCOUNT (the service-account JSON, or a path to
 * it). Without it nothing is sent and nothing breaks: in-app notifications
 * still work exactly as before.
 */
let messagingPromise;

let lastError = '';

async function getMessaging() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) { lastError = 'FIREBASE_SERVICE_ACCOUNT is not set on the server.'; return null; }
  if (!messagingPromise) {
    messagingPromise = (async () => {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim();
      let json = raw;
      if (!raw.startsWith('{')) json = (await import('node:fs')).readFileSync(raw, 'utf8');
      let account;
      try { account = JSON.parse(json); } catch { throw new Error('the Firebase key file is not valid JSON. Download it again from Firebase and copy it over unchanged.'); }
      if (account.type !== 'service_account' || !account.private_key || !account.client_email) {
        const looksLikeAppFile = account.project_info || account.client;
        throw new Error(looksLikeAppFile
          ? 'this is the Android app file (google-services.json), not the server key. In Firebase open Project settings, then Service accounts, then Generate new private key.'
          : 'the file is not a Firebase service-account key (it needs "type": "service_account", a private_key and a client_email). In Firebase open Project settings, then Service accounts, then Generate new private key.');
      }
      /* firebase-admin 12+ only offers the modular imports; the old admin.credential / admin.apps are gone. */
      const { cert, getApp, getApps, initializeApp } = await import('firebase-admin/app');
      const { getMessaging: messagingFor } = await import('firebase-admin/messaging');
      const app = getApps().length ? getApp() : initializeApp({ credential: cert(account) });
      return messagingFor(app);
    })().catch((error) => { console.error('Push is not available:', error.message); lastError = `Firebase could not start: ${error.message}`; messagingPromise = undefined; return null; });
  }
  return messagingPromise;
}

async function saveDeviceToken(userId, token, platform = 'android') {
  // A phone belongs to whoever signed in last on it.
  await DeviceToken.findOneAndUpdate({ token }, { user: userId, platform }, { upsert: true, new: true });
  return { ok: true };
}

async function removeDeviceToken(token) {
  if (token) await DeviceToken.deleteOne({ token });
  return { ok: true };
}

/** What this server can do about phone alerts, in words, for the Settings screen. */
async function getPushStatus(userId) {
  const messaging = await getMessaging();
  const devices = await DeviceToken.countDocuments({ user: userId });
  return {
    serverReady: Boolean(messaging),
    problem: messaging ? '' : lastError,
    devicesForYou: devices,
  };
}

async function sendPush(userId, { title, body, link }) {
  const result = { sent: 0, failed: 0, errors: [] };
  const messaging = await getMessaging();
  if (!messaging) { result.errors.push(lastError || 'Phone alerts are not set up on the server.'); return result; }
  const rows = await DeviceToken.find({ user: userId }).limit(10);
  if (!rows.length) result.errors.push('No phone is registered for this account. Sign in on the phone app and allow notifications.');
  for (const row of rows) {
    try {
      await messaging.send({
        token: row.token,
        notification: { title, body: body ?? '' },
        data: { link: link ?? '' },
        android: { priority: 'high', notification: { channelId: 'default' } },
      });
      result.sent += 1;
    } catch (error) {
      result.failed += 1;
      result.errors.push(error.message);
      // Phone uninstalled the app or the token expired: forget it.
      if (/registration-token-not-registered|invalid-argument|invalid-registration/.test(`${error.code} ${error.message}`)) await DeviceToken.deleteOne({ _id: row._id });
      else console.error('Push failed:', error.message);
    }
  }
  return result;
}

export { saveDeviceToken, removeDeviceToken, sendPush, getPushStatus };
