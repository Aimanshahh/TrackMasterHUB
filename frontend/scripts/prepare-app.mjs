// Writes capacitor.config.json for one of the two Android apps.
//   node scripts/prepare-app.mjs salesperson http://203.0.113.10:4000
// The API address can be http:// (the app then allows plain HTTP) or https://.
import { writeFileSync } from 'node:fs';

const [role, apiUrl] = process.argv.slice(2);
const apps = {
  salesperson: { appId: 'pk.trackmaster.sales', appName: 'TrackMaster Sales', start: '/salesperson' },
  technician: { appId: 'pk.trackmaster.technician', appName: 'TrackMaster Technician', start: '/technician' },
};
if (!apps[role] || !/^https?:\/\//.test(apiUrl ?? '')) {
  console.error('Usage: node scripts/prepare-app.mjs <salesperson|technician> <http(s)://api-address>');
  process.exit(1);
}
const plain = apiUrl.startsWith('http://');
const config = {
  appId: apps[role].appId,
  appName: apps[role].appName,
  webDir: 'dist',
  server: { androidScheme: plain ? 'http' : 'https', cleartext: plain },
  android: { allowMixedContent: plain },
};
writeFileSync(new URL('../capacitor.config.json', import.meta.url), `${JSON.stringify(config, null, 2)}\n`);
console.log(`Prepared ${apps[role].appName} for ${apiUrl}`);
