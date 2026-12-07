import { parseDateText } from './normalize.js';

/**
 * The TrackMaster master workbook: a "Vehicle Master" sheet (one row per installation) and an
 * "Activity History" sheet (one dated row per redo, removal, transfer, unit change and so on).
 *
 * The master sheet is cleaned here into the standard import columns, so it goes through the
 * same preview and import as any other file. What does not fit a column (past device changes,
 * annual charges, review notes) is packed into hidden "__" columns and becomes history lines.
 * The activity rows are kept on the batch and attached to vehicles when the import runs.
 */

export const MASTER_SHEET = 'Vehicle Master';
export const ACTIVITY_SHEET = 'Activity History';
export const MASTER_KIND = 'trackmaster-master';

export const looksLikeMaster = (sheetNames) => sheetNames.includes(MASTER_SHEET) && sheetNames.includes(ACTIVITY_SHEET);

export const MASTER_HEADERS = [
  'Customer name', 'Phone', 'Email', 'Address', 'CNIC', 'Salesperson', 'Package', 'Package price', 'Package features',
  'Registration no.', 'Make / model', 'Engine no.', 'Chassis no.', 'Colour', 'Tracker IMEI', 'SIM number', 'SIM network',
  'AMC expiry date', 'Installation date', 'Date of birth', 'E-PIN', 'T-PIN', 'Secondary phone', 'Secondary relation',
  'Geo-fence area', 'Notes', '__history', '__review', '__source',
];

const empty = (value) => {
  const text = String(value ?? '').trim();
  return /^[-–—.?]*$/.test(text) || /^(n\/?a|nil|none|null|no|a)$/i.test(text) ? '' : text.replace(/\s+/g, ' ');
};

const digits = (value) => String(value ?? '').replace(/\D/g, '');

/** 0331-8221919, 3318221919, +92 331 8221919 and 923318221919 are all the same mobile number. */
function formatPhone(candidate) {
  let d = digits(candidate);
  if (d.startsWith('0092')) d = d.slice(4);
  else if (d.startsWith('92') && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith('3')) d = `0${d}`;
  if (d.length === 11 && d.startsWith('03')) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return d.length >= 10 && d.length <= 12 ? d : '';
}

/** The first usable number is the contact; the others are kept in the notes. */
export function splitPhones(value) {
  const parts = String(value ?? '').split(/[/,;&]|\band\b/i).map((part) => part.trim()).filter(Boolean);
  const numbers = [];
  for (const part of parts) {
    const formatted = formatPhone(part);
    if (formatted && !numbers.includes(formatted)) numbers.push(formatted);
  }
  return { first: numbers[0] ?? '', others: numbers.slice(1) };
}

function formatCnic(value) {
  const d = digits(value);
  if (d.length === 13) return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
  return '';
}

const MONTH_NAMES = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Returns { date } only when the day and month cannot be confused; otherwise the text is kept as written. */
export function parseBirthDate(value) {
  const text = empty(value);
  if (!text) return { date: '', note: '' };
  let match = text.match(/^(\d{1,2})[-/ .]([A-Za-z]{3})[A-Za-z]*[-/ .,]+(\d{2,4})$/);
  if (match) {
    const month = MONTH_NAMES.indexOf(match[2].toLowerCase());
    if (month === -1) return { date: '', note: text };
    let year = Number(match[3]);
    if (year < 100) year += year > 30 ? 1900 : 2000;
    return { date: `${year}-${String(month + 1).padStart(2, '0')}-${String(match[1]).padStart(2, '0')}`, note: '' };
  }
  match = text.match(/^(\d{1,2})[-/ .](\d{1,2})[-/ .](\d{4})$/);
  if (match) {
    const [a, b, year] = [Number(match[1]), Number(match[2]), match[3]];
    if (a > 12 && b <= 12) return { date: `${year}-${String(b).padStart(2, '0')}-${String(a).padStart(2, '0')}`, note: '' };
    if (b > 12 && a <= 12) return { date: `${year}-${String(a).padStart(2, '0')}-${String(b).padStart(2, '0')}`, note: '' };
    if (a === b) return { date: `${year}-${String(a).padStart(2, '0')}-${String(a).padStart(2, '0')}`, note: '' };
  }
  const iso = parseDateText(text);
  if (iso) return { date: iso.toISOString().slice(0, 10), note: '' };
  return { date: '', note: text };
}

const PACKAGES = { BASIC: 'basic', STANDARD: 'standard', PREMIUM: 'premium', PREMIMUM: 'premium', PERSONAL: 'personal' };

function packageOf(value) {
  const text = empty(value).toUpperCase();
  if (!text || /^\d+$/.test(text)) return { key: '', features: '' };
  if (PACKAGES[text]) return { key: PACKAGES[text], features: '' };
  return { key: 'customize', features: empty(value) };
}

/** ABC-123 (LOC), ABC-123(IMB), (MIC) ABC-123, ABC-123 MIC: the plate, and which device the row is for. */
export function plateParts(value) {
  let text = empty(value);
  let role = '';
  const tag = /\(?\s*(LOC|LOCATOR|IMB|IMMOBILIZER|IMMOBILISER|MIC|MICROPHONE)\s*\)?/i;
  const found = text.match(tag);
  if (found) {
    const word = found[1].toUpperCase();
    role = word.startsWith('LOC') ? 'LOC' : word.startsWith('IMB') || word.startsWith('IMMOB') ? 'IMB' : 'MIC';
    text = text.replace(tag, ' ').replace(/\s+/g, ' ').trim().replace(/[-\s]+$/, '');
  }
  return { plate: text, role };
}

const NETWORKS = { ZONG: 'Zong', UFONE: 'Ufone', JAZZ: 'Jazz', TELENOR: 'Telenor', WARID: 'Jazz' };

function simDigits(value) {
  const d = digits(value);
  if (d.length === 10 && d.startsWith('3')) return `92${d}`;
  return d.length >= 10 && d.length <= 12 ? d : '';
}

/** "Price: 11000 | 0.025: 250 | Annual Charges 2025: 8500 | Due Date: RECEIVED" -> pairs. */
export function parseFinancial(text) {
  const pairs = [];
  for (const part of String(text ?? '').split('|')) {
    const at = part.indexOf(':');
    if (at === -1) continue;
    pairs.push([part.slice(0, at).trim(), part.slice(at + 1).trim()]);
  }
  return pairs;
}

const money = (value) => {
  const amount = Number(String(value ?? '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};

function cleanMasterRow(record) {
  const get = (name) => record[name] ?? '';
  const notes = [];
  const history = [];

  const phones = splitPhones(get('Primary Contact'));
  if (phones.others.length) notes.push(`Other phone numbers: ${phones.others.join(', ')}`);
  if (!phones.first && empty(get('Primary Contact'))) notes.push('No phone number on the sheet.');
  else if (!phones.first) notes.push(`Phone as written: ${empty(get('Primary Contact'))}`);

  const secondary = splitPhones(get('Secondary Contact'));
  const secondaryUser = empty(get('Secondary User'));
  if (secondaryUser && secondaryUser.toLowerCase() !== 'self') notes.push(`Secondary user: ${secondaryUser}`);

  const email = empty(get('Email'));
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email);
  if (email && !emailOk) notes.push(`Email column: ${email}`);

  const birth = parseBirthDate(get('Date of Birth'));
  if (birth.note) notes.push(`Date of birth as written: ${birth.note}`);

  const ePin = empty(get('E-PIN'));
  const tPin = empty(get('T-PIN'));
  const ePinOk = ePin && ePin.length <= 12;
  if (ePin && !ePinOk) notes.push(`E-PIN as written: ${ePin}`);
  if (/no briefing/i.test(tPin)) notes.push('T-PIN column says: no briefing required.');

  const { key: packageKey, features } = packageOf(get('Package'));
  const rate = money(get('Rate'));

  const { plate, role } = plateParts(get('VRN'));
  const plateValue = role === 'LOC' || role === 'IMB' ? `${plate}(${role})` : plate;

  const make = empty(get('Vehicle Make'));
  const model = empty(get('Vehicle Model'));
  const year = empty(get('Vehicle Year'));
  const label = [make, model].filter(Boolean).join(' ') + (year && /^\d{4}$/.test(year) ? ` (${year})` : '');

  const imei = digits(get('Device IMEI'));
  const networkText = empty(get('SIM Network')).toUpperCase();

  const installDate = parseDateText(get('Installation Date')) ? String(get('Installation Date')).slice(0, 10) : '';
  const installType = empty(get('Installation Type'));
  if (installType && !/^new installation$/i.test(installType)) {
    history.push({ kind: 'installation', action: installType.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()), detail: '', date: installDate });
  }

  const oldVrn = empty(get('Old VRN'));
  if (/amc/i.test(oldVrn)) history.push({ kind: 'amc', action: 'AMC required', detail: '', date: null });
  else if (oldVrn) history.push({ kind: 'transfer', action: `Previous registration ${oldVrn}`, detail: '', date: installDate });

  const prevDevice = empty(get('Previous IMEI / Device Model'));
  const prevSim = empty(get('Previous SIM'));
  if (prevDevice || prevSim) {
    history.push({ kind: 'service', action: 'Device changed', detail: [prevDevice && `Previous device ${prevDevice}`, prevSim && `previous SIM ${prevSim}`].filter(Boolean).join(', '), date: null });
  }

  let amcExpiry = '';
  for (const [name, value] of parseFinancial(get('Other Source Financial Fields (Review)'))) {
    const lower = name.toLowerCase();
    if (lower.startsWith('annual charges')) {
      const amounts = String(value).split('/').map(money).filter(Boolean);
      history.push({ kind: 'amc', action: name, detail: amounts.length ? `PKR ${amounts.join(' / ')}` : value, date: null });
    } else if (lower === 'pending amount' && money(value)) history.push({ kind: 'payment', action: 'Pending amount', detail: `PKR ${money(value)}`, date: null });
    else if (lower.startsWith('transfer') && money(value)) history.push({ kind: 'payment', action: 'Transfer / removal payment', detail: `PKR ${money(value)}`, date: null });
    else if (lower === 'due date') {
      const due = parseDateText(value);
      if (due) amcExpiry = due.toISOString().slice(0, 10);
      else if (value) history.push({ kind: 'amc', action: 'Due date', detail: value, date: null });
    }
  }

  const flag = empty(get('Review Flag'));
  const reviewNote = empty(get('Review Note'));
  const review = flag && flag !== 'OK' ? `${flag}${reviewNote ? `: ${reviewNote}` : ''}`.slice(0, 380) : '';

  return {
    role,
    cells: [
      empty(get('Primary Customer')), phones.first, emailOk ? email : '', empty(get('Address')), formatCnic(get('CNIC')) || '',
      empty(get('Agent')), packageKey, rate ?? '', features,
      plateValue, label, empty(get('Engine Number')), empty(get('Chassis Number')), empty(get('Vehicle Colour')),
      imei.length >= 14 && imei.length <= 17 ? imei : '', simDigits(get('SIM Number')), NETWORKS[networkText] ?? '',
      amcExpiry, installDate, birth.date, ePinOk ? ePin : '', tPin && !/no briefing/i.test(tPin) && tPin.length <= 40 ? tPin : '',
      secondary.first, empty(get('Relation')), empty(get('Geo-Fencing')).slice(0, 400), notes.join(' · ').slice(0, 1000),
      JSON.stringify(history), review, String(get('Source Row') ?? ''),
    ],
  };
}

function toRecords(rows) {
  const [header, ...body] = rows;
  const names = header.map((h) => String(h ?? '').trim());
  return body
    .filter((row) => row.some((cell) => String(cell ?? '').trim() !== ''))
    .map((row) => Object.fromEntries(names.map((name, i) => [name, String(row[i] ?? '').trim()])));
}

/* ---------------------------------------------------------------- activity */

const MONTHS = Object.fromEntries(['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'].map((m, i) => [m, i]));

function activityDate(text) {
  const match = String(text ?? '').match(/([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})/);
  if (!match || MONTHS[match[1].toLowerCase()] === undefined) return null;
  return new Date(Date.UTC(Number(match[3]), MONTHS[match[1].toLowerCase()], Number(match[2]))).toISOString().slice(0, 10);
}

/** The "ACTIVE SHEET" column holds the kind of visit, with a lot of spelling variants. */
export function classifyActivity(raw) {
  const text = String(raw ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  if (!text) return { kind: 'service', action: 'Activity' };
  if (/\d.*(RECEIVED|RECIEVED|PENDING)|^CLEAR|PENDING$/.test(text)) return { kind: 'payment', action: 'Payment' };
  if (/REDO/.test(text)) return { kind: 'redo', action: 'Redo' };
  if (/R[EO]M[OE]V|REMOVE/.test(text)) return { kind: 'removal', action: /TRANSFER/.test(text) ? 'Removal for transfer' : /LOSS/.test(text) ? 'Removal (total loss)' : /INSPECTION/.test(text) ? 'Removal for inspection' : /SELF/.test(text) ? 'Self removal' : 'Removal' };
  if (/TRANSFER FROM GT/.test(text)) return { kind: 'transfer', action: 'Transfer from GT' };
  if (/TRANSFER|INT?ALATION|CO-TRANSFER/.test(text)) return { kind: 'transfer', action: /CO-TRANSFER/.test(text) ? 'Co-transfer installation' : 'Transfer installation' };
  if (/RE[- ]?(NEW|INST|INS)/.test(text)) return { kind: 'installation', action: 'Re-installation' };
  if (/UNIT CHANGED/.test(text)) return { kind: 'service', action: 'Unit changed' };
  if (/PERSONAL/.test(text)) return { kind: 'installation', action: 'Personal tracker' };
  if (/NEW INST/.test(text)) return { kind: 'installation', action: 'New installation' };
  return { kind: 'installation', action: text.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()).slice(0, 120) };
}

function cleanActivity(record, index) {
  const get = (name) => String(record[name] ?? '').trim();
  const { kind, action } = classifyActivity(get('ACTIVE SHEET'));
  const parts = [];
  const technician = empty(get('Technician Name'));
  if (technician && technician.toUpperCase() !== 'SELF') parts.push(`Technician ${technician}`);
  else if (technician) parts.push('Done by the customer / self');
  const remarks = empty(get('REMARKS'));
  if (remarks) parts.push(remarks.toLowerCase().replace(/^\w/, (c) => c.toUpperCase()));
  const device = empty(get('DEVICE'));
  if (device) parts.push(`Device ${device}`);
  const oldImei = digits(get('OLD IMEI'));
  if (oldImei.length >= 14) parts.push(`Old IMEI ${oldImei}`);
  const server = empty(get('SERVER'));
  if (server && !/^track\W?\s?master$/i.test(server)) parts.push(`Server ${server}`);

  const payment = empty(get('PAYMENT STATUS'));
  const customerName = empty(get('CUSTOMER NAME'));
  const status = get('Match Status');
  return {
    i: index,
    kind,
    action,
    date: activityDate(get('DATE')),
    detail: parts.join(' · ').slice(0, 390),
    payment: payment ? payment.slice(0, 190) : '',
    vrn: empty(get('VRN')),
    customerName,
    phone: formatPhone(get('CUSTOMER NUMBER')),
    imei: digits(get('IMEI')),
    matchStatus: status === 'MATCHED' ? 'matched' : status.startsWith('AMBIGUOUS') ? 'ambiguous' : 'unmatched',
    masterRow: status === 'MATCHED' ? Number(get('Matched Master Row')) || null : null,
  };
}

/**
 * Turn the two sheets into one import: standard columns for the master rows (in the order the
 * rows should be processed), plus the cleaned activity rows.
 */
export function buildMasterUpload(sheets) {
  const masterRows = toRecords(sheets[MASTER_SHEET]);
  const activityRows = toRecords(sheets[ACTIVITY_SHEET]);

  const cleaned = masterRows.map((record, index) => {
    const row = cleanMasterRow(record);
    return { ...row, n: Number(record['Source Row']) || index + 2 };
  });
  // A microphone row is an extra on a vehicle that has its own row, so it is read after that row.
  const ordered = [...cleaned.filter((row) => row.role !== 'MIC'), ...cleaned.filter((row) => row.role === 'MIC')];

  return {
    type: 'xlsx',
    kind: MASTER_KIND,
    headers: MASTER_HEADERS,
    rows: ordered.map((row) => ({ n: row.n, cells: row.cells.map(String) })),
    activity: activityRows.map(cleanActivity),
  };
}
