/**
 * Looks up a list of SIM numbers and says which vehicle each one is in and whether it is active.
 * It reads the portals live and also checks the Hub's own installation records.
 *
 *   cd backend && node scripts/find-by-sim.mjs numbers.txt        (one number per line; writes sim-report.csv next to it)
 */
import 'dotenv/config';
import fs from 'node:fs';
import mongoose from 'mongoose';

import Job from '../src/models/Job.js';
import { getTrackedDevices, statusFor, syncTracking } from '../src/modules/tracking/tracking.service.js';

const file = process.argv[2];
if (!file) { console.log('Usage: node scripts/find-by-sim.mjs numbers.txt'); process.exit(1); }
const last10 = (value) => String(value ?? '').replace(/\D/g, '').slice(-10);
const wanted = [...new Set(fs.readFileSync(file, 'utf8').split(/\s+/).map(last10).filter((n) => n.length === 10))];

await mongoose.connect(process.env.MONGO_URI);
console.log('Reading the portals…');
await syncTracking();
const devices = getTrackedDevices();
const bySim = new Map();
for (const device of devices) { const key = last10(device.simNumber); if (key) bySim.set(key, device); }

const jobs = await Job.find({ requestType: 'new_installation' }).select('simNumber devices vehicle customerName status deviceImei').lean();
const jobBySim = new Map();
for (const job of jobs) {
  for (const number of [job.simNumber, ...(job.devices ?? []).map((d) => d.simNumber)]) {
    const key = last10(number);
    if (key && !jobBySim.has(key)) jobBySim.set(key, job);
  }
}

const rows = wanted.map((number) => {
  const device = bySim.get(number);
  const job = jobBySim.get(number);
  const tracking = device ? statusFor(device.plate, device.imei) : null;
  return {
    sim: `0${number}`,
    vrn: device?.name || job?.vehicle?.registration || '',
    customer: job?.customerName || '',
    imei: device?.imei || job?.deviceImei || '',
    portal: device?.portalSource || '',
    found_in: [device ? 'portal' : '', job ? 'hub' : ''].filter(Boolean).join('+') || 'NOT FOUND',
    status: tracking ? tracking.status : 'not found',
    gps_state: device?.gpsState || '',
    last_seen: device?.lastSeenAt ? device.lastSeenAt.slice(0, 16).replace('T', ' ') : '',
    amc_expiry: device?.amcExpiryDate ? device.amcExpiryDate.slice(0, 10) : '',
  };
});

const header = Object.keys(rows[0]);
const csv = [header.join(','), ...rows.map((r) => header.map((h) => `"${String(r[h]).replaceAll('"', '""')}"`).join(','))].join('\n');
const out = file.replace(/[^/]*$/, 'sim-report.csv');
fs.writeFileSync(out, csv);
console.table(rows.map((r) => ({ sim: r.sim, vrn: r.vrn, customer: r.customer.slice(0, 22), status: r.status, last_seen: r.last_seen })));
const count = (fn) => rows.filter(fn).length;
console.log(`Numbers: ${rows.length} · found: ${count((r) => r.found_in !== 'NOT FOUND')} · active: ${count((r) => r.status === 'active')} · inactive: ${count((r) => r.status === 'inactive')} · not found: ${count((r) => r.found_in === 'NOT FOUND')}`);
console.log(`Saved ${out}`);
await mongoose.disconnect();
process.exit(0);
