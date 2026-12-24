/* Sends one TEST alert to every recipient. Creates no payment and needs no database. */
import { env } from '../src/config/env.js';
import { alertsConfigured, getAlertTransport } from '../src/modules/notifications/paymentEmail.service.js';

if (!alertsConfigured()) {
  console.error('Set ALERT_SMTP_HOST, ALERT_SMTP_USER, ALERT_SMTP_PASS and PAYMENT_ALERT_EMAILS in .env first.');
  process.exit(1);
}
const pixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
try {
  const info = await getAlertTransport().sendMail({
    from: env.alertMailFrom || env.alertSmtpUser,
    to: env.paymentAlertEmails,
    subject: 'TEST: TrackMaster payment alert',
    text: 'This is a test of the payment alerts. No payment was recorded.',
    attachments: [{ filename: 'sample-proof.png', content: pixel, encoding: 'base64' }],
  });
  console.log('Accepted:', info.accepted?.join(', '));
  if (info.rejected?.length) console.log('Rejected:', info.rejected.join(', '));
} catch (error) {
  console.error('Test email failed:', error.message);
  process.exit(1);
}
