/** Reports whether phone alerts are set up and how many salespeople have a registered phone. Run from backend/. */
import mongoose from 'mongoose';
import { env } from '../src/config/env.js';
import DeviceToken from '../src/models/DeviceToken.js';
import User from '../src/models/User.js';
import { getPushStatus } from '../src/modules/notifications/push.service.js';

await mongoose.connect(env.mongoUri);
const people = await User.find({ role: 'salesperson', active: { $ne: false } }).select('name').lean();
const registered = new Set((await DeviceToken.distinct('user', { user: { $in: people.map((p) => p._id) } })).map(String));
const status = await getPushStatus(people[0]?._id);
console.log(`Firebase ready: ${status.serverReady ? 'yes' : `no (${status.problem})`}`);
console.log(`Active salespeople with a registered phone: ${registered.size} of ${people.length}`);
for (const person of people) console.log(`  ${registered.has(String(person._id)) ? 'yes' : 'no '}  ${person.name}`);
await mongoose.disconnect();
