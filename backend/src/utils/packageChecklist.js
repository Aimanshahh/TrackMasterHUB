/**
 * What the salesperson confirms with the customer before a package is sold. Every item is
 * ticked to begin with, so the salesperson only unticks what the customer is not getting.
 * An `optional` item may stay unticked and the sale still goes through (engine kill: when it
 * is not ticked the technician is not asked to test one). `unchecked` items start empty.
 */
const COMMON = [
  { key: 'support_24_7', label: '24/7 support' },
  { key: 'geofence', label: 'Geofence' },
  { key: 'battery_alerts', label: 'Battery notifications' },
  { key: 'jammer_security', label: 'Jammer security' },
];

export const ENGINE_KILL_ITEM = 'engine_kill_app';
const ENGINE_KILL = { key: ENGINE_KILL_ITEM, label: 'Engine kill from the app', optional: true };

export const PACKAGE_CHECKLISTS = {
  basic: [
    ...COMMON,
    { key: 'engine_kill_call', label: 'Engine kill is on call only (the customer phones the helpline)' },
  ],
  standard: [
    ...COMMON,
    ENGINE_KILL,
    { key: 'one_way_voice', label: 'One-way communication (a microphone SIM number is assigned)' },
  ],
  premium: [
    ...COMMON,
    ENGINE_KILL,
    { key: 'voice_two_way', label: 'Two-way communication (voice)' },
    { key: 'alerts_sim_whatsapp', label: 'Alerts on SIM message and WhatsApp' },
    { key: 'advanced_locator', label: 'Advanced locator — a second device is fitted' },
  ],
  customize: [
    { key: 'agreed_features', label: 'The features the customer agreed to are written in Additional features', unchecked: true },
    { ...ENGINE_KILL, unchecked: true },
  ],
  personal: [
    { key: 'ownership_confirmed', label: 'Device ownership is confirmed with the customer' },
  ],
};

export const checklistFor = (packageKey) => PACKAGE_CHECKLISTS[packageKey] ?? [];

/** The labels still unticked for this package. */
export function missingChecklist(packageKey, confirmed) {
  const done = new Set(Array.isArray(confirmed) ? confirmed.map(String) : []);
  return checklistFor(packageKey).filter((item) => !item.optional && !done.has(item.key)).map((item) => item.label);
}

/** Items left unticked for this sale: what this customer is not getting. */
export function notIncludedItems(packageKey, confirmed) {
  const done = new Set(Array.isArray(confirmed) ? confirmed.map(String) : []);
  return checklistFor(packageKey).filter((item) => !item.unchecked && !done.has(item.key));
}

/** Confirmed items for this package, as {key,label}, ignoring keys that don't belong to it. */
export function confirmedItems(packageKey, confirmed) {
  const done = new Set(Array.isArray(confirmed) ? confirmed.map(String) : []);
  return checklistFor(packageKey).filter((item) => done.has(item.key));
}

/** Packages that can include an engine kill. Basic and Personal never do. */
export const ENGINE_KILL_PACKAGES = ['standard', 'premium', 'customize'];

/** An engine kill is tested only when the package can have one and the salesperson ticked it for this sale. */
export function engineKillNeeded(packageKey, confirmed) {
  return ENGINE_KILL_PACKAGES.includes(packageKey)
    && Array.isArray(confirmed) && confirmed.map(String).includes(ENGINE_KILL_ITEM);
}

/**
 * A vehicle gets a microphone number only when its package has the voice item ticked: one-way communication on
 * Standard, two-way voice on Premium. A package without it (or Basic, Customize, Personal) never does.
 */
export function microphoneEligible(packageKey, confirmed) {
  const item = { standard: 'one_way_voice', premium: 'voice_two_way' }[packageKey];
  return Boolean(item) && (Array.isArray(confirmed) ? confirmed.map(String) : []).includes(item);
}
