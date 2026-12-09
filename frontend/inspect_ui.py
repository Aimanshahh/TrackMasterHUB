import re, subprocess, os
F = "frontend/src/pages/salesperson/SalespersonRequestsPage.jsx"
src = open(F).read().split("\n")
print("=== LINES:", len(src))
print("\n=== IMPORTS / HOOKS / COMPONENT DECL ===")
for i, l in enumerate(src, 1):
    if re.search(r"^import |useState|useEffect|export default|function |const \w+ = \(?.*=>|isModalOpen|openEditModal|handleUpdatePackage|Edit Package|Open customer record|return \(|^\s*\);?\s*$|fetch\(|axios|api\.|localStorage|token", l):
        print(f"{i}: {l}")
print("\n=== 40 LINES AROUND 'Edit Package' ===")
for i, l in enumerate(src, 1):
    if "Edit Package" in l:
        for j in range(max(0, i-20), min(len(src), i+20)):
            print(f"{j+1}: {src[j]}")
        break
print("\n=== LAST 25 LINES ===")
for j in range(max(0, len(src)-25), len(src)):
    print(f"{j+1}: {src[j]}")
