/**
 * Explains why SIM lookups miss: how many devices each portal returned and how many of them carry a SIM number.
 *   cd backend && node scripts/sim-diagnose.mjs
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import { env } from '../src/config/env.js';
import { getTrackedDevices, syncTracking } from '../src/modules/tracking/tracking.service.js';

await mongoose.connect(process.env.MONGO_URI);
console.log('Portals configured:', env.trackingPortals.map((p) => `${p.source} (${p.id})`).join(', ') || 'none');
await syncTracking();
const devices = getTrackedDevices();
const groups = new Map();
for (const device of devices) {
  const row = groups.get(device.portalSource) ?? { devices: 0, withSim: 0, samples: [] };
  row.devices += 1;
  if (device.simNumber) { row.withSim += 1; if (row.samples.length < 4) row.samples.push(device.simNumber); }
  groups.set(device.portalSource, row);
}
for (const [portal, row] of groups) console.log(`${portal}: ${row.devices} devices, ${row.withSim} with a SIM number. Examples: ${row.samples.join(' | ') || '-'}`);
await mongoose.disconnect();
process.exit(0);
