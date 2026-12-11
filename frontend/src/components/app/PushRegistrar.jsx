import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from '../../context/auth.js';
import { registerDeviceRequest, savePushToken } from '../../lib/api.js';

/** Inside the Android apps only: asks for permission to show alerts, hands the
 * phone's address to the server, and opens the right screen when an alert is tapped. */
export default function PushRegistrar() {
  const { status } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (import.meta.env.VITE_APP_MODE !== 'mobile' || status !== 'authenticated') return undefined;
    let cleanup = () => {};
    let cancelled = false;
    (async () => {
      try {
        const { PushNotifications } = await import('@capacitor/push-notifications');
        const permission = await PushNotifications.requestPermissions();
        if (permission.receive !== 'granted' || cancelled) return;
        await PushNotifications.createChannel?.({ id: 'default', name: 'TrackMaster alerts', importance: 4 });
        const registration = await PushNotifications.addListener('registration', async ({ value }) => {
          savePushToken(value);
          try { localStorage.removeItem('tm_push_error'); } catch { /* storage unavailable */ }
          try { await registerDeviceRequest(value); } catch { /* retried next launch */ }
        });
        const failed = await PushNotifications.addListener('registrationError', (error) => {
          try { localStorage.setItem('tm_push_error', String(error?.error ?? 'Registration failed')); } catch { /* storage unavailable */ }
        });
        const tapped = await PushNotifications.addListener('pushNotificationActionPerformed', ({ notification }) => {
          const link = notification?.data?.link;
          if (link && link.startsWith('/')) navigate(link);
        });
        cleanup = () => { registration.remove(); failed.remove(); tapped.remove(); };
        await PushNotifications.register();
      } catch { /* not running inside the app, or alerts unavailable */ }
    })();
    return () => { cancelled = true; cleanup(); };
  }, [status, navigate]);

  return null;
}
