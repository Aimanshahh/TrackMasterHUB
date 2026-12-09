import re, shutil, time, sys
F = "/var/www/TrackMasterHub/frontend/src/pages/salesperson/SalespersonRequestsPage.jsx"
src = open(F).read()

pat = re.compile(
    r"(<Link to=\{`/salesperson/customers/\$\{job\.customer\}`\} className=\"sp-open\">)\s*"
    r"<button\s+onClick=\{\(\) => openEditModal\(job\)\}\s+style=\{\{(.*?)\}\}\s*>\s*"
    r"Edit Package\s*</button>\s*Open customer record</Link>",
    re.S,
)
matches = pat.findall(src)
if len(matches) != 1:
    print(f"ABORT: expected 1 match, found {len(matches)}. File untouched.")
    sys.exit(1)

bak = F + ".bak." + time.strftime("%Y%m%d%H%M%S")
shutil.copy2(F, bak)

def repl(m):
    return (
        '<button\n'
        '                    type="button"\n'
        '                    onClick={() => openEditModal(job)}\n'
        '                    style={{' + m.group(2) + '}}\n'
        '                  >\n'
        '                    Edit Package\n'
        '                  </button>\n'
        '                  ' + m.group(1) + 'Open customer record</Link>'
    )

new = pat.sub(repl, src, count=1)
open(F, "w").write(new)
print("DONE. Backup:", bak)
