import re, shutil, time, sys, subprocess

ROOT = "/var/www/TrackMasterHub/backend/src"
SVC = ROOT + "/modules/salesperson/salesperson.service.js"
CTL = ROOT + "/modules/salesperson/salesperson.controller.js"
OPS = ROOT + "/modules/operations/operations.service.js"
ts = time.strftime("%Y%m%d%H%M%S")

svc = open(SVC).read()
ctl = open(CTL).read()
ops = open(OPS).read()

def once(src, old, new, label):
    if src.count(old) != 1:
        print(f"ABORT: '{label}' matched {src.count(old)} times (need 1). Nothing written.")
        sys.exit(1)
    return src.replace(old, new, 1)

if "options.packageChecklist" in svc:
    print("ABORT: salesperson.service.js already patched. Nothing written.")
    sys.exit(1)

# ---- find where createApprovalForJob is imported from (copied from operations.service.js)
m = re.search(r"import\s*\{[^}]*\bcreateApprovalForJob\b[^}]*\}\s*from\s*['\"]([^'\"]+)['\"]", ops)
if not m:
    print("ABORT: could not find the createApprovalForJob import in operations.service.js.")
    sys.exit(1)
approval_path = m.group(1)

# ---- imports
wanted = [
    ("getPackagePricing", "import { getPackagePricing } from '../pricing/pricing.service.js';"),
    ("checklistFor", "import { checklistFor, missingChecklist } from '../../utils/packageChecklist.js';"),
    ("createApprovalForJob", "import { createApprovalForJob } from '%s';" % approval_path),
    ("import Customer", "import Customer from '../../models/Customer.js';"),
]
add = []
for needle, line in wanted:
    if needle not in svc:
        add.append(line)
last = None
for last in re.finditer(r"^import\b[\s\S]*?\bfrom\s+['\"][^'\"]+['\"];?[ \t]*$", svc, re.M):
    pass
if last is None:
    print("ABORT: no import statements found in salesperson.service.js.")
    sys.exit(1)
if add:
    svc = svc[:last.end()] + "\n" + "\n".join(add) + svc[last.end():]

# ---- replace the whole updateJobPackage function
NEW_FN = r'''async function updateJobPackage(userId, jobId, newPackageKey, newQuotedPrice, options = {}) {
  const job = await Job.findOne({ _id: jobId, createdBy: userId });

  if (!job) throw new Error('Job not found or you do not have permission to edit it.');
  if (['completed', 'cancelled'].includes(job.status)) {
    throw new Error('Cannot change package after the job is completed or cancelled.');
  }
  if (job.requestType && job.requestType !== 'new_installation') {
    throw new Error('Only new installation requests have a package.');
  }

  // The package must be one of the real packages with an admin-set rate.
  const pricing = await getPackagePricing(newPackageKey);
  const quote = Number(newQuotedPrice);
  if (!Number.isFinite(quote) || quote <= 0) {
    throw new Error('Enter the price you quoted the customer.');
  }
  const quotedPrice = Math.round(quote * 100) / 100;
  const listPrice = pricing.price;
  const minimumPrice = Number.isFinite(pricing.minPrice) ? pricing.minPrice : null;
  const needsApproval = minimumPrice !== null ? quotedPrice < minimumPrice : quotedPrice < listPrice;

  // What the salesperson confirmed with the customer for THIS package.
  const confirmedInput = Array.isArray(options.packageChecklist) ? options.packageChecklist.map(String) : [];
  const unticked = missingChecklist(pricing.key, confirmedInput);
  if (unticked.length) {
    throw new Error(`Confirm with the customer before saving: ${unticked.join('; ')}.`);
  }
  const features = Array.isArray(options.packageFeatures)
    ? options.packageFeatures.map((f) => String(f).trim()).filter(Boolean).slice(0, 20)
    : [];
  if (pricing.key === 'customize' && !features.length) {
    throw new Error('List the features the customer agreed to for the Customize package.');
  }

  const actor = await User.findById(userId);
  const oldPackage = job.packageKey;
  const oldPrice = job.quotedPrice;
  const changed = oldPackage !== pricing.key || oldPrice !== quotedPrice;

  job.packageKey = pricing.key;
  job.listPrice = listPrice;
  job.minimumPrice = minimumPrice;
  job.quotedPrice = quotedPrice;
  job.packageFeatures = features;
  job.packageChecklist = {
    confirmed: checklistFor(pricing.key).map((item) => item.key).filter((key) => confirmedInput.includes(key)),
    confirmedAt: new Date(),
    confirmedByName: String(actor?.name ?? actor?.email ?? '').trim(),
  };
  job.set('microphone.required', ['standard', 'premium'].includes(pricing.key));
  if (changed) job.approvalStatus = needsApproval ? 'pending' : 'not_required';

  job.history.push({
    kind: 'package_update',
    status: job.status,
    note: `Package changed from ${oldPackage} (PKR ${oldPrice}) to ${pricing.key} (PKR ${quotedPrice}) by salesperson.`,
    at: new Date(),
    by: userId,
  });

  await job.save();

  await Customer.updateOne({ _id: job.customer }, {
    $set: { packageKey: pricing.key, packagePrice: quotedPrice, packageFeatures: features },
  });

  if (changed && needsApproval) {
    const approval = await createApprovalForJob(
      {
        job,
        customerName: job.customerName,
        packageKey: pricing.key,
        listPrice,
        minimumPrice,
        quotedPrice,
        reason: options.approvalReason,
      },
      actor,
    );
    job.approval = approval._id;
    job.history.push({
      status: job.status,
      note: `Quoted below the ${pricing.key} package rate; sent to the admin for price approval.`,
      at: new Date(),
      by: userId,
    });
    await job.save();
  }

  if (job.technician) {
    await Notification.create({
      user: job.technician,
      type: 'installation.package_updated',
      title: 'Package Updated',
      body: `The package for Job #${job.reference} (${job.customerName}) was changed to ${pricing.key}. Check the new requirements before you continue.`,
      link: `/technician/jobs/${job._id}`,
    });
  }

  const opsUsers = await User.find({ role: 'operations' }).select('_id');
  if (opsUsers.length > 0) {
    await Notification.insertMany(opsUsers.map((op) => ({
      user: op._id,
      type: 'installation.package_updated',
      title: 'Salesperson Updated Package',
      body: `Salesperson changed the package for Job #${job.reference} (${job.customerName}) to ${pricing.key}.`,
      link: `/operations/jobs/${job._id}`,
    })));
  }

  return job;
}
'''
fn_pat = re.compile(r"async function updateJobPackage\([\s\S]*?\n\}\n(?=\s*export \{)")
if len(fn_pat.findall(svc)) != 1:
    print("ABORT: could not isolate updateJobPackage exactly once. Nothing written.")
    sys.exit(1)
svc = fn_pat.sub(lambda _m: NEW_FN, svc, count=1)

# ---- controller
ctl = once(ctl, "const { packageKey, quotedPrice } = req.body;",
           "const { packageKey, quotedPrice, packageChecklist, packageFeatures, approvalReason } = req.body;", "ctl destructure")
ctl = once(ctl, "const job = await updateJobPackage(req.user._id, req.params.jobId, packageKey, quotedPrice);",
           "const job = await updateJobPackage(req.user._id, req.params.jobId, packageKey, quotedPrice, { packageChecklist, packageFeatures, approvalReason });", "ctl call")
ctl = once(ctl, 'return res.status(400).json({ error: "packageKey and quotedPrice are required." });',
           'return res.status(400).json({ error: { message: "packageKey and quotedPrice are required." } });', "ctl 400a")
ctl = once(ctl, "res.status(400).json({ error: error.message });",
           "res.status(400).json({ error: { message: error.message } });", "ctl 400b")

# ---- write with backups, syntax check, rollback on failure
shutil.copy2(SVC, SVC + ".bak." + ts)
shutil.copy2(CTL, CTL + ".bak." + ts)
open(SVC, "w").write(svc)
open(CTL, "w").write(ctl)

ok = True
for f in (SVC, CTL):
    try:
        r = subprocess.run(["node", "--check", f], capture_output=True, text=True)
        if r.returncode != 0:
            print("SYNTAX ERROR in", f, "\n", r.stderr)
            ok = False
    except FileNotFoundError:
        print("node not found on PATH; skipped syntax check.")
        break
if not ok:
    shutil.copy2(SVC + ".bak." + ts, SVC)
    shutil.copy2(CTL + ".bak." + ts, CTL)
    print("ROLLED BACK to backups. Nothing changed.")
    sys.exit(1)

print("DONE. Backups: *.bak." + ts)
print("approval import used:", approval_path)
print("Now restart the backend (pm2 / systemd, whichever you use).")
