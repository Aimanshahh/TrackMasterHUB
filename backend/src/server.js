import { createApp } from './app.js';
import { env } from './config/env.js';
import { setMongoUri, connectDatabase } from './config/db.js';
import { backfillRegisteredAt } from './modules/customers/customers.service.js';
import { failStaleImports } from './modules/imports/imports.service.js';
import { startFollowUpReminders } from './modules/notifications/followUpReminders.service.js';
import { startPaymentReminders } from './modules/notifications/paymentReminders.service.js';
import { startMessageSweep } from './modules/messaging/messaging.service.js';
import { startPaymentEmailSweep } from './modules/notifications/paymentEmail.service.js';
import { startCallPull } from './modules/calls/calls.pull.js';
import { startPortalLoginSync } from './modules/operations/portalLogins.service.js';
import { startTrackingSync } from './modules/tracking/tracking.service.js';

// Set the MongoDB URI from environment variables before starting the server.
setMongoUri(env.mongoUri);

async function start() {
  try {
    await connectDatabase();
    console.log(`[trackmaster-hub-api] MongoDB connected`);
  } catch (error) {
    console.error(`[trackmaster-hub-api] MongoDB connection failed:`, error.message);
    process.exit(1);
  }

  // Older imported customers get their first-installation year filled in from their vehicles.
  backfillRegisteredAt().then((n) => { if (n) console.log(`[trackmaster-hub-api] installation year filled in for ${n} imported customers`); }).catch((error) => console.error('[trackmaster-hub-api] year backfill failed:', error.message));

  // A background import dies with the server; anything still marked as running was cut off.
  failStaleImports({ all: true }).then((n) => { if (n) console.log(`[trackmaster-hub-api] ${n} interrupted import(s) marked as stopped`); }).catch(() => {});

  const app = createApp();
  startTrackingSync();
  startPortalLoginSync();
  startCallPull();
  startMessageSweep();
  startPaymentEmailSweep();
  startFollowUpReminders();
  startPaymentReminders();
  const server = app.listen(env.port, () => {
    console.log(
      `[trackmaster-hub-api] ${env.nodeEnv} listening on http://localhost:${env.port} (v${env.version})`,
    );
  });

  function shutdown(signal) {
    console.log(`[trackmaster-hub-api] ${signal} received, closing server.`);
    server.close((error) => {
      if (error) {
        console.error('[trackmaster-hub-api] shutdown failed', error);
        process.exitCode = 1;
      }
      process.exit();
    });
  }

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((error) => {
  console.error('[trackmaster-hub-api] failed to start:', error);
  process.exit(1);
});
