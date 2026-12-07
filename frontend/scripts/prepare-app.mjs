// Prepares the Capacitor config and Android identity for one of the two apps.
//   node scripts/prepare-app.mjs salesperson http://203.0.113.10:4000
// The API address can be http:// (the app then allows plain HTTP) or https://.
import { readFileSync, writeFileSync } from 'node:fs';

const [role, apiUrl] = process.argv.slice(2);
const apps = {
  salesperson: { appId: 'pk.trackmaster.sales', appName: 'TrackMaster Sales' },
  technician: { appId: 'pk.trackmaster.technician', appName: 'TrackMaster Technician' },
};
if (!apps[role] || !/^https?:\/\//.test(apiUrl ?? '')) {
  console.error('Usage: node scripts/prepare-app.mjs <salesperson|technician> <http(s)://api-address>');
  process.exit(1);
}
const plain = apiUrl.startsWith('http://');
const app = apps[role];
const config = {
  appId: app.appId,
  appName: app.appName,
  webDir: 'dist',
  server: { androidScheme: plain ? 'http' : 'https', cleartext: plain },
  android: { allowMixedContent: plain },
};

function replaceOne(source, pattern, replacement, description) {
  const globalPattern = new RegExp(pattern.source, `${pattern.flags}g`);
  const count = [...source.matchAll(globalPattern)].length;
  if (count !== 1) {
    throw new Error(`Expected one ${description} in the Android project.`);
  }
  return source.replace(pattern, replacement);
}

const gradlePath = new URL('../android/app/build.gradle', import.meta.url);
const gradle = replaceOne(
  readFileSync(gradlePath, 'utf8'),
  /applicationId\s+["'][^"']+["']/,
  `applicationId "${app.appId}"`,
  'applicationId',
);

const stringsPath = new URL('../android/app/src/main/res/values/strings.xml', import.meta.url);
let strings = readFileSync(stringsPath, 'utf8');
strings = replaceOne(
  strings,
  /<string name="app_name">[^<]*<\/string>/,
  `<string name="app_name">${app.appName}</string>`,
  'app_name',
);
strings = replaceOne(
  strings,
  /<string name="title_activity_main">[^<]*<\/string>/,
  `<string name="title_activity_main">${app.appName}</string>`,
  'title_activity_main',
);
strings = replaceOne(
  strings,
  /<string name="package_name">[^<]*<\/string>/,
  `<string name="package_name">${app.appId}</string>`,
  'package_name',
);
strings = replaceOne(
  strings,
  /<string name="custom_url_scheme">[^<]*<\/string>/,
  `<string name="custom_url_scheme">${app.appId}</string>`,
  'custom_url_scheme',
);

writeFileSync(new URL('../capacitor.config.json', import.meta.url), `${JSON.stringify(config, null, 2)}\n`);
writeFileSync(gradlePath, gradle);
writeFileSync(stringsPath, strings);

console.log(`Prepared ${app.appName} for ${apiUrl}`);
