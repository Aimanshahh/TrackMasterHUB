import re, shutil, time, sys

FE = "/var/www/TrackMasterHub/frontend/src"
PAGE = FE + "/pages/salesperson/SalespersonRequestsPage.jsx"
API = FE + "/lib/api.js"
DRAWER = FE + "/components/salesperson/IntakeDrawer.jsx"
ts = time.strftime("%Y%m%d%H%M%S")

page = open(PAGE).read()
api = open(API).read()
drawer = open(DRAWER).read()

if "updateMyJobPackage" in page or "updateMyJobPackage" in api:
    print("ABORT: already patched. Nothing written.")
    sys.exit(1)

def once(src, old, new, label):
    if src.count(old) != 1:
        print(f"ABORT: '{label}' matched {src.count(old)} times (need 1). Nothing written.")
        sys.exit(1)
    return src.replace(old, new, 1)

# how does the intake drawer call usePackages?
m = re.search(r"usePackages\(([^)]*)\)", drawer)
if not m:
    print("ABORT: usePackages( call not found in IntakeDrawer.jsx.")
    sys.exit(1)
if m.group(1).strip():
    print(f"ABORT: usePackages is called with arguments: ({m.group(1)}). Paste frontend/src/hooks/usePackages.js and I will adapt.")
    sys.exit(1)

# ---------- api.js
api = once(api,
"""export function fetchMyJobs(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/salesperson/jobs', params), { signal });
}
""",
"""export function fetchMyJobs(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/salesperson/jobs', params), { signal });
}

export function updateMyJobPackage(jobId, body) {
  return apiRequest(`/api/salesperson/jobs/${encodeURIComponent(jobId)}/package`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}
""", "api fetchMyJobs")

# ---------- page: imports
page = once(page,
"import { formatMoney } from '../../lib/format.js';",
"""import { formatMoney } from '../../lib/format.js';
import { usePackages } from '../../hooks/usePackages.js';
import { updateMyJobPackage } from '../../lib/api.js';""", "page imports")

# ---------- page: state + handlers
STATE = r'''const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedJob, setSelectedJob] = useState(null);
  const [newPackage, setNewPackage] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [checklist, setChecklist] = useState([]);
  const [features, setFeatures] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const pkgHook = usePackages();
  const packageRows = Array.isArray(pkgHook) ? pkgHook : (pkgHook?.rows ?? pkgHook?.packages ?? pkgHook?.data ?? []);
  const pkgOptions = packageRows.length
    ? packageRows
    : ['basic', 'standard', 'premium', 'customize', 'personal'].map((key) => ({ key, name: key.charAt(0).toUpperCase() + key.slice(1) }));
  const selectedPkg = packageRows.find((row) => row.key === newPackage) ?? null;
  const rateFloor = selectedPkg && Number.isFinite(selectedPkg.minPrice) ? selectedPkg.minPrice : selectedPkg?.price;
  const belowRate = Boolean(selectedPkg) && Number.isFinite(rateFloor) && Number(newPrice) > 0 && Number(newPrice) < rateFloor;

  const defaultChecklist = (pkg) => (pkg?.checklist ?? []).filter((item) => !item.unchecked).map((item) => item.key);

  const openEditModal = (job) => {
    const key = job.packageKey || 'basic';
    const pkg = packageRows.find((row) => row.key === key);
    const confirmedLabels = job.packageChecklist?.items ?? [];
    const confirmedKeys = (pkg?.checklist ?? []).filter((item) => confirmedLabels.includes(item.label)).map((item) => item.key);
    setSelectedJob(job);
    setNewPackage(key);
    setNewPrice(job.quotedPrice ?? '');
    setFeatures((job.packageFeatures ?? []).join('\n'));
    setChecklist(confirmedKeys.length ? confirmedKeys : defaultChecklist(pkg));
    setFormError('');
    setIsModalOpen(true);
  };

  const choosePackage = (key) => {
    const pkg = packageRows.find((row) => row.key === key);
    setNewPackage(key);
    if (pkg && pkg.price !== null && pkg.price !== undefined) setNewPrice(pkg.price);
    setChecklist(defaultChecklist(pkg));
    setFormError('');
  };

  const toggleCheck = (key) => setChecklist((current) => (current.includes(key) ? current.filter((entry) => entry !== key) : [...current, key]));

  const handleUpdatePackage = async () => {
    if (!selectedJob || !selectedPkg) return;
    const quote = Number(newPrice);
    if (!Number.isFinite(quote) || quote <= 0) { setFormError('Enter the price you quoted the customer.'); return; }
    const missing = (selectedPkg.checklist ?? []).filter((item) => !item.optional && !checklist.includes(item.key));
    if (missing.length) { setFormError(`Confirm with the customer: ${missing.map((item) => item.label).join('; ')}`); return; }
    if (selectedPkg.key === 'customize' && !features.trim()) { setFormError('List the features the customer agreed to.'); return; }

    setIsSubmitting(true);
    setFormError('');
    try {
      await updateMyJobPackage(selectedJob.id, {
        packageKey: newPackage,
        quotedPrice: quote,
        packageChecklist: checklist,
        packageFeatures: features.split('\n').map((feature) => feature.trim()).filter(Boolean),
      });
      setIsModalOpen(false);
      jobs.refresh();
    } catch (error) {
      setFormError(error.message || 'Failed to update package');
    } finally {
      setIsSubmitting(false);
    }
  };

'''
state_pat = re.compile(r"const \[isModalOpen, setIsModalOpen\] = useState\(false\);[\s\S]*?(?=\n  useDocumentTitle\('Installation requests'\);)")
if len(state_pat.findall(page)) != 1:
    print("ABORT: state/handler block not matched exactly once. Nothing written.")
    sys.exit(1)
page = state_pat.sub(lambda _m: STATE.rstrip("\n") + "\n", page, count=1)

# ---------- page: modal
MODAL = r'''{/* EDIT PACKAGE MODAL */}
      {isModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: 'white', color: '#111', padding: '24px', borderRadius: '12px', width: '440px', maxWidth: '92vw', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            <h2 style={{ fontSize: '18px', fontWeight: 'bold', marginBottom: '16px' }}>Edit Package for {selectedJob?.customerName}</h2>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Package</label>
              <select value={newPackage} onChange={(e) => choosePackage(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }}>
                {pkgOptions.map((row) => (
                  <option key={row.key} value={row.key} disabled={packageRows.length > 0 && (row.price === null || row.price === undefined) && row.key !== newPackage}>
                    {row.name || row.key}{packageRows.length > 0 && (row.price === null || row.price === undefined) ? ' (no rate set)' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Quoted Price (PKR)</label>
              <input type="number" min="0" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }} />
              {selectedPkg && Number.isFinite(selectedPkg.price) ? (
                <small style={{ display: 'block', marginTop: '6px', color: '#555' }}>Package rate: {formatMoney(selectedPkg.price)}</small>
              ) : null}
              {belowRate ? (
                <small style={{ display: 'block', marginTop: '6px', color: '#b45309' }}>This price is below the package rate and will be sent to the admin for approval.</small>
              ) : null}
            </div>

            {(selectedPkg?.checklist ?? []).length ? (
              <fieldset style={{ border: '1px solid #ddd', borderRadius: '8px', padding: '12px', marginBottom: '16px' }}>
                <legend style={{ fontWeight: '500', padding: '0 6px' }}>Included in this package</legend>
                {selectedPkg.checklist.map((item) => (
                  <label key={item.key} style={{ display: 'flex', gap: '8px', alignItems: 'flex-start', marginBottom: '8px', cursor: 'pointer' }}>
                    <input type="checkbox" checked={checklist.includes(item.key)} onChange={() => toggleCheck(item.key)} disabled={isSubmitting} />
                    <span>{item.label}{item.optional ? <small> (optional)</small> : null}</span>
                  </label>
                ))}
              </fieldset>
            ) : null}

            {selectedPkg?.key === 'customize' ? (
              <div style={{ marginBottom: '16px' }}>
                <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Additional features</label>
                <textarea rows={3} maxLength={1200} placeholder="One feature per line" value={features} onChange={(e) => setFeatures(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }} />
              </div>
            ) : null}

            {formError ? <p style={{ color: '#d32f2f', marginBottom: '12px' }}>{formError}</p> : null}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button type="button" onClick={() => setIsModalOpen(false)} style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #ccc', background: 'white', cursor: 'pointer' }}>Cancel</button>
              <button type="button" onClick={handleUpdatePackage} disabled={isSubmitting || !selectedPkg} style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#0d9488', color: 'white', cursor: 'pointer' }}>
                {isSubmitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
'''
modal_pat = re.compile(r"\{/\* EDIT PACKAGE MODAL \*/\}[\s\S]*?\n(?=\s*</>\s*\);\s*\}\s*$)")
if len(modal_pat.findall(page)) != 1:
    print("ABORT: modal block not matched exactly once. Nothing written.")
    sys.exit(1)
page = modal_pat.sub(lambda _m: MODAL, page, count=1)

shutil.copy2(PAGE, PAGE + ".bak." + ts)
shutil.copy2(API, API + ".bak." + ts)
open(PAGE, "w").write(page)
open(API, "w").write(api)
print("DONE. Backups: *.bak." + ts)
print("Now rebuild the frontend.")
