import re
import os
import shutil

file_path = 'frontend/src/pages/salesperson/SalespersonRequestsPage.jsx'

if not os.path.exists(file_path):
    print("❌ File not found")
    exit(1)

with open(file_path, 'r', encoding='utf-8') as f:
    content = f.read()

# 1. Add useState import
if 'import { useState }' not in content:
    content = "import { useState } from 'react';\n" + content

# 2. Add State and Functions
func_match = re.search(r'(export\s+default\s+function\s+\w+\s*\(\s*\)\s*\{)', content)
if func_match:
    state_code = """
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [selectedJob, setSelectedJob] = useState(null);
  const [newPackage, setNewPackage] = useState('');
  const [newPrice, setNewPrice] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const openEditModal = (job) => {
    setSelectedJob(job);
    setNewPackage(job.packageKey || 'basic');
    setNewPrice(job.quotedPrice || 0);
    setIsModalOpen(true);
  };

  const handleUpdatePackage = async () => {
    setIsSubmitting(true);
    try {
      const response = await fetch(`/api/salesperson/jobs/${selectedJob.id}/package`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ packageKey: newPackage, quotedPrice: Number(newPrice) })
      });
      if (response.ok) {
        setIsModalOpen(false);
        window.location.reload();
      } else {
        const data = await response.json();
        alert(data.error || 'Failed to update package');
      }
    } catch (error) {
      console.error(error);
      alert('Error connecting to server');
    } finally {
      setIsSubmitting(false);
    }
  };
"""
    content = content.replace(func_match.group(1), func_match.group(1) + state_code)

# 3. Inject the button next to "Open customer record"
button_code = """
<button 
  onClick={() => openEditModal(job)} 
  style={{ marginRight: '15px', color: '#d32f2f', background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', fontWeight: 'bold', textDecoration: 'underline' }}
>
  Edit Package
</button>
"""
if 'Open customer record' in content:
    # We look for the text, and inject the button right before it.
    content = content.replace('Open customer record', button_code + 'Open customer record', 1)
else:
    print("⚠️ Could not find 'Open customer record' text. The button might not appear.")

# 4. Wrap return block in Fragment and add Modal
return_match = re.search(r'return\s*\(', content)
if return_match:
    start_idx = return_match.end()
    end_idx = content.rfind(');')
    
    if end_idx != -1 and end_idx > start_idx:
        inner_return = content[start_idx:end_idx]
        
        modal_code = """
      {/* EDIT PACKAGE MODAL */}
      {isModalOpen && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', justifyContent: 'center', alignItems: 'center', zIndex: 1000 }}>
          <div style={{ backgroundColor: 'white', padding: '24px', borderRadius: '12px', width: '400px', boxShadow: '0 4px 12px rgba(0,0,0,0.15)' }}>
            <h2 style={{ fontSize: '18px', fontWeight: 'bold', marginBottom: '16px' }}>Edit Package for {selectedJob?.customerName}</h2>
            <div style={{ marginBottom: '16px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Package</label>
              <select value={newPackage} onChange={(e) => setNewPackage(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }}>
                <option value="basic">Basic</option>
                <option value="standard">Standard</option>
                <option value="premium">Premium</option>
              </select>
            </div>
            <div style={{ marginBottom: '24px' }}>
              <label style={{ display: 'block', marginBottom: '8px', fontWeight: '500' }}>Quoted Price (PKR)</label>
              <input type="number" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} style={{ width: '100%', padding: '8px', borderRadius: '6px', border: '1px solid #ccc' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px' }}>
              <button onClick={() => setIsModalOpen(false)} style={{ padding: '8px 16px', borderRadius: '6px', border: '1px solid #ccc', background: 'white', cursor: 'pointer' }}>Cancel</button>
              <button onClick={handleUpdatePackage} disabled={isSubmitting} style={{ padding: '8px 16px', borderRadius: '6px', border: 'none', background: '#0d9488', color: 'white', cursor: 'pointer' }}>
                {isSubmitting ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}
"""
        new_return = f"\n    <>\n{inner_return}\n{modal_code}\n    </>\n  "
        content = content[:start_idx] + new_return + content[end_idx:]

with open(file_path, 'w', encoding='utf-8') as f:
    f.write(content)
print("✅ Frontend updated! The button is now next to 'Open customer record'.")
