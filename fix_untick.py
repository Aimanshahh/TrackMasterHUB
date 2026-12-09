import shutil, time, sys, subprocess

SVC = "/var/www/TrackMasterHub/backend/src/modules/salesperson/salesperson.service.js"
PAGE = "/var/www/TrackMasterHub/frontend/src/pages/salesperson/SalespersonRequestsPage.jsx"
ts = time.strftime("%Y%m%d%H%M%S")
svc = open(SVC).read()
page = open(PAGE).read()

def once(src, old, new, label):
    if src.count(old) != 1:
        print(f"ABORT: '{label}' matched {src.count(old)} times (need 1). Nothing written.")
        sys.exit(1)
    return src.replace(old, new, 1)

# backend: drop the mandatory-item check
svc = once(svc,
"""  const unticked = missingChecklist(pricing.key, confirmedInput);
  if (unticked.length) {
    throw new Error(`Confirm with the customer before saving: ${unticked.join('; ')}.`);
  }
""", "", "backend checklist check")

# backend: microphone only when the voice item is ticked
svc = once(svc,
"job.set('microphone.required', ['standard', 'premium'].includes(pricing.key));",
"""const micItem = { standard: 'one_way_voice', premium: 'voice_two_way' }[pricing.key];
  job.set('microphone.required', Boolean(micItem) && confirmedInput.includes(micItem));""",
"backend microphone")

# frontend: drop the mandatory-item check
page = once(page,
"""    const missing = (selectedPkg.checklist ?? []).filter((item) => !item.optional && !checklist.includes(item.key));
    if (missing.length) { setFormError(`Confirm with the customer: ${missing.map((item) => item.label).join('; ')}`); return; }
""", "", "frontend checklist check")

# frontend: say what unticking does
page = once(page,
"Included in this package</legend>",
"Included in this package (untick what the customer is not getting)</legend>",
"frontend legend")

shutil.copy2(SVC, SVC + ".bak." + ts)
shutil.copy2(PAGE, PAGE + ".bak." + ts)
open(SVC, "w").write(svc)
open(PAGE, "w").write(page)

try:
    r = subprocess.run(["node", "--check", SVC], capture_output=True, text=True)
    if r.returncode != 0:
        print("SYNTAX ERROR:\n", r.stderr)
        shutil.copy2(SVC + ".bak." + ts, SVC)
        shutil.copy2(PAGE + ".bak." + ts, PAGE)
        print("ROLLED BACK.")
        sys.exit(1)
except FileNotFoundError:
    print("node not found; skipped syntax check.")

print("DONE. Backups: *.bak." + ts)
print("Restart the backend and rebuild the frontend.")
