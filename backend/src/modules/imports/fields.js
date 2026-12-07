/**
 * The columns an import file can fill. `synonyms` drive the automatic column
 * matching; the person can always correct a match by hand.
 */
export const IMPORT_FIELDS = [
  { key: 'legacyId', label: 'Legacy customer ID', group: 'Customer', required: false, synonyms: ['legacy id', 'legacy customer id', 'customer id', 'client id', 'old id', 'old customer id', 'account no', 'account number', 'customer code', 'client code', 'code', 'id'] },
  { key: 'name', label: 'Customer name', group: 'Customer', required: true, synonyms: ['name', 'customer name', 'client name', 'full name', 'customer', 'client', 'owner name', 'owner', 'primary user', 'primary customer'] },
  { key: 'phone', label: 'Phone', group: 'Customer', required: true, synonyms: ['phone', 'mobile', 'mobile no', 'mobile number', 'phone number', 'cell', 'cell no', 'contact', 'contact no', 'contact number', 'whatsapp', 'number', 'primary user contact no'] },
  { key: 'email', label: 'Email', group: 'Customer', required: false, synonyms: ['email', 'e-mail', 'email address', 'mail'] },
  { key: 'company', label: 'Company', group: 'Customer', required: false, synonyms: ['company', 'company name', 'organization', 'organisation', 'business'] },
  { key: 'category', label: 'Category', group: 'Customer', required: false, synonyms: ['category', 'customer category', 'customer type', 'client type'] },
  { key: 'address', label: 'Address', group: 'Customer', required: false, synonyms: ['address', 'customer address', 'client address', 'location'] },
  { key: 'appLogin', label: 'App login (email / username)', group: 'Customer', required: false, synonyms: ['app login', 'app email', 'app username', 'app user', 'login email', 'login name', 'app login email', 'tracker login', 'tracking login', 'login'] },
  { key: 'appPassword', label: 'App password', group: 'Customer', required: false, synonyms: ['app password', 'app pass', 'login password', 'tracker password', 'tracking password', 'password', 'pass'] },
  { key: 'cnic', label: 'CNIC', group: 'Customer', required: false, synonyms: ['cnic', 'cnic no', 'cnic number', 'nic', 'id card', 'national id'] },
  { key: 'notes', label: 'Notes', group: 'Customer', required: false, synonyms: ['notes', 'note', 'remarks', 'remark', 'comments', 'comment', 'final remarks'] },
  { key: 'salesperson', label: 'Salesperson (sold by)', group: 'Commercial', required: false, synonyms: ['salesperson', 'sales person', 'sales person name', 'salesman', 'sales man', 'sales executive', 'sales officer', 'sales rep', 'sales representative', 'sold by', 'sale by', 'handled by', 'marketing person', 'agent name'] },
  { key: 'packageKey', label: 'Package (basic/standard/premium/customize/personal)', group: 'Commercial', required: false, synonyms: ['package', 'package name', 'plan', 'service package'] },
  { key: 'packagePrice', label: 'Package price', group: 'Commercial', required: false, synonyms: ['package price', 'sale price', 'selling price', 'quoted price', 'price'] },
  { key: 'packageFeatures', label: 'Additional package features', group: 'Commercial', required: false, synonyms: ['package features', 'additional features', 'custom features', 'extra features'] },
  { key: 'deviceOwnership', label: 'Device ownership (company/customer)', group: 'Commercial', required: false, synonyms: ['device ownership', 'ownership', 'device owner'] },
  { key: 'registration', label: 'Registration no.', group: 'Vehicle', required: false, synonyms: ['registration', 'registration no', 'registration number', 'reg no', 'reg', 'plate', 'plate no', 'number plate', 'vehicle no', 'vehicle number', 'vehicle registration', 'vrn', 'old vrn'] },
  { key: 'makeModel', label: 'Make / model', group: 'Vehicle', required: false, synonyms: ['make model', 'make/model', 'make and model', 'make', 'model', 'vehicle', 'vehicle name', 'vehicle model', 'car'] },
  { key: 'engineNo', label: 'Engine no.', group: 'Vehicle', required: false, synonyms: ['engine', 'engine no', 'engine number', 'engine #'] },
  { key: 'chassisNo', label: 'Chassis no.', group: 'Vehicle', required: false, synonyms: ['chassis', 'chassis no', 'chassis number', 'chasis', 'chasis no', 'chasis #'] },
  { key: 'colour', label: 'Colour', group: 'Vehicle', required: false, synonyms: ['colour', 'color', 'vehicle colour', 'vehicle color'] },
  { key: 'deviceImei', label: 'Tracker IMEI', group: 'Vehicle', required: false, synonyms: ['imei', 'imei no', 'device imei', 'tracker imei', 'device id', 'device no', 'tracker id', 'device imei'] },
  { key: 'simNumber', label: 'SIM number', group: 'Vehicle', required: false, synonyms: ['sim', 'sim no', 'sim number', 'sim card'] },
  { key: 'network', label: 'SIM network', group: 'Vehicle', required: false, synonyms: ['network', 'sim network', 'operator', 'sim operator', 'carrier', 'network name'] },
  { key: 'amcExpiry', label: 'AMC expiry date', group: 'Commercial', required: false, synonyms: ['amc expiry', 'amc expiry date', 'amc expires', 'amc end date', 'amc due date', 'amc date', 'amc'] },
  { key: 'inspectionStatus', label: 'Inspection status (Redo, Removal, Installed)', group: 'Vehicle', required: false, synonyms: ['inspection status', 'inspection', 'redo removal', 'physical status'] },
  { key: 'installedAt', label: 'Installation date', group: 'Vehicle', required: false, synonyms: ['installation date', 'install date', 'date of installation', 'installed on', 'installed at', 'installed', 'activation date'] },
  { key: 'dob', label: 'Date of birth', group: 'Security briefing', required: false, synonyms: ['date of birth', 'dob', 'birth date', 'birthday'] },
  { key: 'ePin', label: 'E-PIN', group: 'Security briefing', required: false, synonyms: ['e pin', 'epin', 'emergency pin'] },
  { key: 'tPin', label: 'T-PIN', group: 'Security briefing', required: false, synonyms: ['t pin', 'tpin', 'tracking pin'] },
  { key: 'secondaryPhone', label: 'Secondary phone', group: 'Security briefing', required: false, synonyms: ['secondary phone', 'secondary contact', 'second contact', 'alternate phone', 'alternate number'] },
  { key: 'secondaryRelation', label: 'Secondary relation', group: 'Security briefing', required: false, synonyms: ['secondary relation', 'relation', 'relationship'] },
  { key: 'geofence', label: 'Geo-fence area', group: 'Security briefing', required: false, synonyms: ['geo fence area', 'geo fencing', 'geofence', 'geo fence'] },
];

export const FIELD_KEYS = IMPORT_FIELDS.map((field) => field.key);
