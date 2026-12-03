import DeviceToken from '../../models/DeviceToken.js';

/**
 * Sends a phone alert through Firebase Cloud Messaging. It only works once the
 * server has FIREBASE_SERVICE_ACCOUNT (the service-account JSON, or a path to
 * it). Without it nothing is sent and nothing breaks: in-app notifications
 * still work exactly as before.
 */
let messagingPromise;

async function getMessaging() {
  if (!process.env.FIREBASE_SERVICE_ACCOUNT) return null;
  if (!messagingPromise) {
    messagingPromise = (async () => {
      const raw = process.env.FIREBASE_SERVICE_ACCOUNT.trim();
      let json = raw;
      if (!raw.startsWith('{')) json = (await import('node:fs')).readFileSync(raw, 'utf8');
      const admin = (await import('firebase-admin')).default;
      const app = admin.apps.length ? admin.app() : admin.initializeApp({ credential: admin.credential.cert(JSON.parse(json)) });
      return admin.messaging(app);
    })().catch((error) => { console.error('Push is not available:', error.message); return null; });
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

async function sendPush(userId, { title, body, link }) {
  const messaging = await getMessaging();
  if (!messaging) return;
  const rows = await DeviceToken.find({ user: userId }).limit(10);
  for (const row of rows) {
    try {
      await messaging.send({
        token: row.token,
        notification: { title, body: body ?? '' },
        data: { link: link ?? '' },
        android: { priority: 'high', notification: { channelId: 'default' } },
      });
    } catch (error) {
      // Phone uninstalled the app or the token expired: forget it.
      if (/registration-token-not-registered|invalid-argument|invalid-registration/.test(`${error.code} ${error.message}`)) await DeviceToken.deleteOne({ _id: row._id });
      else console.error('Push failed:', error.message);
    }
  }
}

export { saveDeviceToken, removeDeviceToken, sendPush };
