/**
 * Checks a list of SIM numbers against everything the Hub holds: SIM stock, device stock and installation jobs.
 * Read-only. Writes hub-sim-report.csv next to the list.
 *
 *   cd backend && node scripts/hub-sim-check.mjs /root/numbers.txt
 */
import 'dotenv/config';
import fs from 'node:fs';
import mongoose from 'mongoose';

import Device from '../src/models/Device.js';
import Job from '../src/models/Job.js';
import Sim from '../src/models/Sim.js';
import Technician from '../src/models/Technician.js';

const file = process.argv[2];
if (!file) { console.log('Usage: node scripts/hub-sim-check.mjs numbers.txt'); process.exit(1); }
const last10 = (value) => String(value ?? '').replace(/\D/g, '').slice(-10);
const wanted = [...new Set(fs.readFileSync(file, 'utf8').split(/\s+/).map(last10).filter((n) => n.length === 10))];

await mongoose.connect(process.env.MONGO_URI);
const [sims, devices, jobs, technicians] = await Promise.all([
  Sim.find({}).lean(),
  Device.find({}).select('imei status simNumber station technician job').lean(),
  Job.find({}).select('reference requestType status simNumber devices vehicle customerName deviceImei deviceRemoval completedAt').lean(),
  Technician.find({}).select('name').lean(),
]);
const techName = new Map(technicians.map((t) => [String(t._id), t.name]));

const rows = wanted.map((number) => {
  const sim = sims.find((s) => last10(s.number) === number);
  const device = devices.find((d) => last10(d.simNumber) === number);
  const jobList = jobs.filter((j) => [j.simNumber, ...(j.devices ?? []).map((d) => d.simNumber)].some((n) => last10(n) === number));
  const install = jobList.find((j) => j.requestType === 'new_installation' && j.status === 'completed') ?? jobList[0];
  return {
    sim: `0${number}`,
    hub_sim_stock: sim ? (sim.status ?? '') : 'not in SIM stock',
    hub_sim_station: sim?.station ?? '',
    hub_sim_technician: sim?.technician ? (techName.get(String(sim.technician)) ?? '') : '',
    hub_sim_imei: sim?.deviceImei ?? '',
    hub_device_stock: device ? `${device.status ?? ''} · ${device.imei}` : '',
    hub_vrn: install?.vehicle?.registration ?? '',
    hub_customer: install?.customerName ?? '',
    hub_job: install ? `${install.reference} (${install.requestType}, ${install.status})` : '',
    hub_imei: install?.deviceImei ?? '',
    hub_removed: install?.deviceRemoval?.removal ? 'removed' : install?.deviceRemoval?.transferredTo ? 'transferred' : '',
    jobs_with_this_sim: jobList.length,
  };
});

const header = Object.keys(rows[0]);
const out = file.replace(/[^/]*$/, 'hub-sim-report.csv');
fs.writeFileSync(out, [header.join(','), ...rows.map((r) => header.map((h) => `"${String(r[h]).replaceAll('"', '""')}"`).join(','))].join('\n'));
const known = rows.filter((r) => r.hub_sim_stock !== 'not in SIM stock' || r.hub_vrn || r.hub_device_stock);
console.log(`Numbers: ${rows.length} · known to the Hub: ${known.length} · not in the Hub at all: ${rows.length - known.length}`);
console.log(`Saved ${out}`);
await mongoose.disconnect();
process.exit(0);
