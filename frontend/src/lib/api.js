const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/+$/, '');

/* The Android apps are built with VITE_APP_MODE=mobile (and VITE_APP_ROLE for the
 * salesperson or technician app). Inside the app the page is not on the API's
 * origin, so the session travels as a Bearer token instead of a cookie. */
const IS_MOBILE_APP = import.meta.env.VITE_APP_MODE === 'mobile';
const APP_ROLE = import.meta.env.VITE_APP_ROLE || '';
const TOKEN_KEY = 'trackmaster.session';
function readToken() { try { return IS_MOBILE_APP ? localStorage.getItem(TOKEN_KEY) : null; } catch { return null; } }
function saveToken(token) { try { if (token) localStorage.setItem(TOKEN_KEY, token); else localStorage.removeItem(TOKEN_KEY); } catch { /* storage unavailable */ } }
function authHeaders() { const token = readToken(); return token ? { Authorization: `Bearer ${token}` } : {}; }

export class ApiError extends Error {
  constructor(
    message,
    { status = 0, code = 'NETWORK_ERROR', requestId = null, details = null } = {},
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

/** Single place for API calls so base URL, headers and error shapes stay
 * consistent as modules are added. */
export async function apiRequest(path, { signal, headers, ...options } = {}) {
  let response;

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: 'include',
      ...options,
      signal,
      // Identity-dependent answers must never come from the HTTP cache: a
      // cached /auth/me would keep reporting the account we just signed out of.
      cache: 'no-store',
      // Session cookie is httpOnly; sent automatically on same-origin or
      // credentialed cross-origin requests when VITE_API_BASE_URL is set.
      credentials: 'include',
      headers: {
        Accept: 'application/json',
        ...authHeaders(),
        ...headers,
      },
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new ApiError('Could not reach the API. Check that the backend is running.');
  }

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    throw new ApiError(
      payload?.error?.message ?? `Request failed with status ${response.status}.`,
      {
        status: response.status,
        code: payload?.error?.code,
        requestId: payload?.error?.requestId,
        details: payload?.error?.details ?? null,
      },
    );
  }

  // A static host can answer an unknown /api path with an HTML fallback and a
  // 200. Never treat that as a valid API response.
  if (payload === null) {
    throw new ApiError('The API returned a response that could not be read as JSON.', {
      status: response.status,
      code: 'INVALID_RESPONSE',
    });
  }

  return payload;
}

export function fetchHealth({ signal } = {}) {
  return apiRequest('/api/health', { signal });
}

export function fetchDashboard({ signal } = {}) {
  return apiRequest('/api/dashboard', { signal });
}

export function fetchActivity(params = {}, { signal } = {}) {
  const query = params instanceof URLSearchParams ? params : new URLSearchParams();

  if (!(params instanceof URLSearchParams)) {
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
    }
  }

  const search = query.toString();
  return apiRequest(`/api/activity${search ? `?${search}` : ''}`, { signal });
}

export function fetchUsers({ signal } = {}) {
  return apiRequest('/api/users', { signal });
}

export function setUserPassword(id, password) {
  return sendJson(`/api/users/${encodeURIComponent(id)}/password`, 'PATCH', { password });
}

export function createUser(input) {
  return apiRequest('/api/users', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function fetchSalespersonPerformance(id, { signal } = {}) {
  return apiRequest(`/api/users/${encodeURIComponent(id)}/performance`, { signal });
}

export function fetchCustomerMessages(customerId, { signal } = {}) {
  return apiRequest(`/api/messages/customers/${encodeURIComponent(customerId)}`, { signal });
}

export function sendCustomerWhatsAppMessage(customerId, body) {
  return apiRequest(`/api/messages/customers/${encodeURIComponent(customerId)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
}

export function sendWhatsAppBroadcast(body) {
  return apiRequest('/api/messages/broadcast', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ body }),
  });
}

/* ---------------- Operations desk: customers and WhatsApp templates ---------------- */

export function searchDeskCustomers(search, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/customers', { search, limit: 20 }), { signal });
}

export function fetchDeskCustomer(id, { signal } = {}) {
  return apiRequest(`/api/operations/customers/${encodeURIComponent(id)}`, { signal });
}

export function fetchMessageTemplates({ signal } = {}) {
  return apiRequest('/api/operations/message-templates', { signal });
}

export function createMessageTemplate(input) {
  return sendJson('/api/operations/message-templates', 'POST', input);
}

export function previewTemplateMessage(input, { signal } = {}) {
  return apiRequest('/api/operations/whatsapp/preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    signal,
  });
}

export function sendTemplateMessage(input) {
  return sendJson('/api/operations/whatsapp/send', 'POST', input);
}

export function fetchMySales({ signal } = {}) {
  return apiRequest('/api/sales/mine', { signal });
}

export function cancelSale(id, input) {
  return apiRequest(`/api/sales/${id}/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function restoreSale(id) {
  return apiRequest(`/api/sales/${id}/restore`, { method: 'POST' });
}

export function fetchSalesOverview({ signal } = {}) {
  return apiRequest('/api/sales/overview', { signal });
}

export function fetchShezzPreview() {
  return apiRequest('/api/operations/shezz/preview');
}

export function fetchPortalLogins() {
  return apiRequest('/api/operations/portal-logins');
}

export function autoPortalLogins() {
  return sendJson('/api/operations/portal-logins/auto', 'POST', {});
}

export function applyPortalLogins(changes) {
  return sendJson('/api/operations/portal-logins', 'POST', { changes });
}

export function fetchMyCustomerPayments(customerId) {
  return apiRequest(`/api/salesperson/customers/${encodeURIComponent(customerId)}/payments`);
}

export function recordMyCustomerPayment(customerId, input) {
  return sendJson(`/api/salesperson/customers/${encodeURIComponent(customerId)}/payments`, 'POST', input);
}

export function recordMyCustomerAmcPayment(customerId, input) {
  return sendJson(`/api/salesperson/customers/${encodeURIComponent(customerId)}/amc-payment`, 'POST', input);
}

export function fetchStockCheck() {
  return apiRequest('/api/operations/stock-check');
}

export function applyStockCheck(input) {
  return sendJson('/api/operations/stock-check', 'POST', input);
}

export function runShezzSync(mappings, notFitted = []) {
  return sendJson('/api/operations/shezz/sync', 'POST', { mappings, notFitted });
}

export function fetchFittedDevices() {
  return apiRequest('/api/operations/fitted-devices');
}

export function sendDevicesBackToStock(deviceIds, remember = true) {
  return sendJson('/api/operations/fitted-devices/back-to-stock', 'POST', { deviceIds, remember });
}

/* ---------------- Authentication ---------------- */

export function fetchAuthStatus({ signal } = {}) {
  return apiRequest('/api/auth/setup-status', { signal });
}

export function fetchMe({ signal } = {}) {
  return apiRequest('/api/auth/me', { signal });
}

export async function loginRequest(email, password) {
  const result = await apiRequest('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(IS_MOBILE_APP ? { 'X-Client-App': 'mobile' } : {}) },
    body: JSON.stringify({ email, password }),
  });
  if (IS_MOBILE_APP) {
    const role = result?.data?.user?.role;
    if (APP_ROLE && role !== APP_ROLE) {
      // Wrong app for this account: sign the new session straight out again.
      saveToken(result?.data?.token);
      await logoutRequest().catch(() => {});
      saveToken(null);
      throw new ApiError(`This app is only for ${APP_ROLE} accounts. Please use the correct app for your role.`);
    }
    saveToken(result?.data?.token);
  }
  return result;
}

export function bootstrapRequest({ name, email, password }) {
  return apiRequest('/api/auth/bootstrap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password }),
  });
}

const PUSH_KEY = 'trackmaster.push';
export function savePushToken(token) { try { localStorage.setItem(PUSH_KEY, token); } catch { /* storage unavailable */ } }
export function fetchPushStatus() {
  return apiRequest('/api/notifications/push-status');
}

export function sendPushTest() {
  return apiRequest('/api/notifications/push-test', { method: 'POST' });
}

export function registerDeviceRequest(token) {
  return apiRequest('/api/notifications/device', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
}

export async function logoutRequest() {
  if (IS_MOBILE_APP) {
    // Stop alerts for this account on this phone before the session ends.
    try {
      const token = localStorage.getItem(PUSH_KEY);
      if (token) await apiRequest('/api/notifications/device', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
    } catch { /* signing out must always work */ }
  }
  try { return await apiRequest('/api/auth/logout', { method: 'POST' }); } finally { if (IS_MOBILE_APP) saveToken(null); }
}

export function fetchCustomer(id, { signal } = {}) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}`, { signal });
}

export function fetchCustomers(params = {}, { signal } = {}) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      query.set(key, String(value));
    }
  }

  const search = query.toString();

  return apiRequest(`/api/customers${search ? `?${search}` : ''}`, { signal });
}

export function createCustomer(input) {
  return apiRequest('/api/customers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function checkDuplicateCustomers(phone, { signal } = {}) {
  return apiRequest(`/api/customers/check-duplicate?phone=${encodeURIComponent(phone)}`, { signal });
}

export function setSalespersonTarget(id, target) {
  return apiRequest(`/api/users/${encodeURIComponent(id)}/target`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ target }),
  });
}

export function updateCustomer(id, input) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function deleteCustomerRecord(id) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/* ---------------- Operations, complaints and notifications ---------------- */

function withQuery(path, params = {}) {
  const query = new URLSearchParams();

  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') query.set(key, String(value));
  }

  const search = query.toString();
  return search ? `${path}?${search}` : path;
}

function sendJson(path, method, input) {
  return apiRequest(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}

export function fetchOperationsSummary({ signal } = {}) {
  return apiRequest('/api/operations/summary', { signal });
}

export function fetchStockByStation({ signal } = {}) {
  return apiRequest('/api/operations/stock-by-station', { signal });
}

export function fetchStockByTechnician({ signal } = {}) {
  return apiRequest('/api/operations/stock-by-technician', { signal });
}

export function fetchJobs(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/jobs', params), { signal });
}

export function createJobRecord(input) {
  return sendJson('/api/operations/jobs', 'POST', input);
}

export function updateEngineKill(jobId, input) {
  return sendJson(`/api/operations/jobs/${encodeURIComponent(jobId)}/engine-kill`, 'PATCH', input);
}

export function fetchVehicleProfile(id, { signal, lookup } = {}) {
  const query = lookup ? `?lookup=${encodeURIComponent(lookup)}` : '';
  return apiRequest(`/api/vehicles/${encodeURIComponent(id)}/profile${query}`, { signal });
}

export function updateJobRecord(id, input) {
  return sendJson(`/api/operations/jobs/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function fetchTechnicians(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/technicians', params), { signal });
}

export function createTechnicianRecord(input) {
  return sendJson('/api/operations/technicians', 'POST', input);
}

export function updateTechnicianRecord(id, input) {
  return sendJson(`/api/operations/technicians/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function fetchDevices(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/devices', params), { signal });
}

export function createDeviceRecord(input) {
  return sendJson('/api/operations/devices', 'POST', input);
}

export function updateDeviceRecord(id, input) {
  return sendJson(`/api/operations/devices/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function pairDeviceRecord(id, simNumber) {
  return sendJson(`/api/operations/devices/${encodeURIComponent(id)}/pair`, 'POST', { simNumber });
}

export function unpairDeviceRecord(id) {
  return sendJson(`/api/operations/devices/${encodeURIComponent(id)}/unpair`, 'POST', {});
}

export function setDeviceConfiguredRecord(id, configured) {
  return sendJson(`/api/operations/devices/${encodeURIComponent(id)}/configured`, 'PATCH', { configured });
}

export function fetchSims(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/sims', params), { signal });
}

export function createSimRecord(input) {
  return sendJson('/api/operations/sims', 'POST', input);
}

export function updateSimRecord(id, input) {
  return sendJson(`/api/operations/sims/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function fetchComplaints(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/complaints', params), { signal });
}

export function fetchComplaintVehicles(customerId, { signal } = {}) {
  return apiRequest(`/api/complaints/vehicles?customerId=${encodeURIComponent(customerId)}`, { signal });
}

export function resolveComplaintOnline(id, input) {
  return sendJson(`/api/complaints/${encodeURIComponent(id)}/resolve`, 'POST', input);
}

export function pushComplaintForRedo(id, input) {
  return sendJson(`/api/redo/complaints/${encodeURIComponent(id)}/push`, 'POST', input);
}

export function fetchRedoRequests(params = {}, { signal } = {}) {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value)).toString();
  return apiRequest(`/api/redo/requests${query ? `?${query}` : ''}`, { signal });
}

export function fetchRedoRequest(id, { signal } = {}) {
  return apiRequest(`/api/redo/requests/${encodeURIComponent(id)}`, { signal });
}

export function scheduleRedoRequest(id, input) {
  return sendJson(`/api/redo/requests/${encodeURIComponent(id)}/schedule`, 'POST', input);
}

export function cancelRedoRequest(id, input) {
  return sendJson(`/api/redo/requests/${encodeURIComponent(id)}/cancel`, 'POST', input);
}

export function reviewRedoRequest(id, input) {
  return sendJson(`/api/redo/requests/${encodeURIComponent(id)}/review`, 'POST', input);
}

export function fetchCustomerRedoReports(customerId, { signal } = {}) {
  return apiRequest(`/api/redo/customers/${encodeURIComponent(customerId)}/reports`, { signal });
}

export function fetchMyRedo(id, { signal } = {}) {
  return apiRequest(`/api/redo/mine/${encodeURIComponent(id)}`, { signal });
}

export function startMyRedo(id) {
  return sendJson(`/api/redo/mine/${encodeURIComponent(id)}/start`, 'POST', {});
}

export function saveMyRedoDraft(id, input) {
  return sendJson(`/api/redo/mine/${encodeURIComponent(id)}/draft`, 'PATCH', input);
}

export function addMyRedoPhoto(id, input) {
  return sendJson(`/api/redo/mine/${encodeURIComponent(id)}/photos`, 'POST', input);
}

export function removeMyRedoPhoto(id, photoId) {
  return sendJson(`/api/redo/mine/${encodeURIComponent(id)}/photos/${encodeURIComponent(photoId)}`, 'DELETE', {});
}

export function submitMyRedo(id, input) {
  return sendJson(`/api/redo/mine/${encodeURIComponent(id)}/submit`, 'POST', input);
}

export function createComplaintRecord(input) {
  return sendJson('/api/complaints', 'POST', input);
}

export function updateComplaintRecord(id, input) {
  return sendJson(`/api/complaints/${encodeURIComponent(id)}`, 'PATCH', input);
}

/* ---------------- Commercial: packages, quotes and approvals ---------------- */

export function fetchPackages({ signal } = {}) {
  return apiRequest('/api/packages', { signal });
}

export function updatePackagePricing(key, input) {
  return sendJson(`/api/packages/${encodeURIComponent(key)}`, 'PATCH', input);
}

export function fetchApprovals(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/approvals', params), { signal });
}

export function decidePriceApproval(id, input) {
  return sendJson(`/api/approvals/${encodeURIComponent(id)}/decision`, 'POST', input);
}

/* ---------------- Money records: invoices, payments and the manager desk ---------------- */

export function fetchBillingSummary({ signal } = {}) {
  return apiRequest('/api/billing/summary', { signal });
}

export function fetchBillingSeries(months = 6, { signal } = {}) {
  return apiRequest(withQuery('/api/billing/series', { months }), { signal });
}

export function fetchInvoices(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/billing/invoices', params), { signal });
}

export function fetchInvoiceDetail(id, { signal } = {}) {
  return apiRequest(`/api/billing/invoices/${encodeURIComponent(id)}`, { signal });
}

export function issueCreditNoteRecord(id, input) {
  return sendJson(`/api/billing/invoices/${encodeURIComponent(id)}/credit-notes`, 'POST', input);
}

export function recordRefundRecord(id, input) {
  return sendJson(`/api/billing/invoices/${encodeURIComponent(id)}/refunds`, 'POST', input);
}

export function fetchAdjustmentDetail(id, { signal } = {}) {
  return apiRequest(`/api/billing/adjustments/${encodeURIComponent(id)}`, { signal });
}

export function fetchCustomerHistory(id, { signal } = {}) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}/history`, { signal });
}

export function fetchComplaintMessages(id, { signal } = {}) {
  return apiRequest(`/api/complaints/${encodeURIComponent(id)}/messages`, { signal });
}

export function retryMessageRecord(messageId) {
  return sendJson(`/api/complaints/messages/${encodeURIComponent(messageId)}/retry`, 'POST', {});
}

export function markMessageManualRecord(messageId, note) {
  return sendJson(`/api/complaints/messages/${encodeURIComponent(messageId)}/manual`, 'POST', { note });
}

export function fetchAwaitingPayment({ signal } = {}) {
  return apiRequest('/api/billing/awaiting-payment', { signal });
}

export function receiveJobPaymentRecord(jobId, input) {
  return sendJson(`/api/billing/jobs/${encodeURIComponent(jobId)}/payment`, 'POST', input);
}

export function createInvoiceRecord(input) {
  return sendJson('/api/billing/invoices', 'POST', input);
}

export function createConsolidatedInvoiceRecord(input) {
  return sendJson('/api/billing/invoices/consolidated', 'POST', input);
}

export function issueInvoiceRecord(id) {
  return apiRequest(`/api/billing/invoices/${encodeURIComponent(id)}/issue`, { method: 'POST' });
}

export function deleteInvoiceRecord(id, reason) {
  return sendJson(`/api/billing/invoices/${encodeURIComponent(id)}`, 'DELETE', { reason });
}

export function cancelInvoiceRecord(id, reason) {
  return sendJson(`/api/billing/invoices/${encodeURIComponent(id)}/cancel`, 'POST', { reason });
}

export function fetchInvoicePayments(id, { signal } = {}) {
  return apiRequest(`/api/billing/invoices/${encodeURIComponent(id)}/payments`, { signal });
}

export function fetchPayments(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/billing/payments', params), { signal });
}

export function recordInvoicePayment(id, input) {
  return sendJson(`/api/billing/invoices/${encodeURIComponent(id)}/payments`, 'POST', input);
}

export function recordAmcPayment(customerId, input) {
  return sendJson(`/api/billing/customers/${encodeURIComponent(customerId)}/amc-payment`, 'POST', input);
}

export function recordCustomerPayment(customerId, input) {
  return sendJson(`/api/billing/customers/${encodeURIComponent(customerId)}/payments`, 'POST', input);
}

export function saveProfilePhoto(photo) {
  return sendJson('/api/salesperson/profile-photo', 'PUT', { photo });
}

export function fetchPendingPayments(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/manager/pending-payments', params), { signal });
}

export function fetchManagerSummary({ signal } = {}) {
  return apiRequest('/api/manager/summary', { signal });
}

/* ---- certificates ---- */

export function fetchCertificateCustomers(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/certificates/customers', params), { signal });
}

export function fetchCertificates(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/certificates', params), { signal });
}

export function fetchCertificate(id, { signal } = {}) {
  return apiRequest(`/api/certificates/${encodeURIComponent(id)}`, { signal });
}

export function issueCertificatesRecord(input) {
  return sendJson('/api/certificates', 'POST', input);
}

export function issueCustomCertificateRecord(input) {
  return sendJson('/api/certificates/custom', 'POST', input);
}

export function reissueCertificateRecord(id, input) {
  return sendJson(`/api/certificates/${encodeURIComponent(id)}/reissue`, 'POST', input);
}

export function cancelCertificateRecord(id, input) {
  return sendJson(`/api/certificates/${encodeURIComponent(id)}/cancel`, 'POST', input);
}

/** Fetch a binary file with the session cookie and return it as a Blob. */
async function fetchBlob(path) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { credentials: 'include', cache: 'no-store', headers: authHeaders() });
  } catch {
    throw new ApiError('Could not reach the API. Check that the backend is running.');
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(payload?.error?.message ?? `Request failed with status ${response.status}.`, { status: response.status });
  }
  return response.blob();
}

export function fetchRedoPhotoBlob(photoId) {
  return fetchBlob(`/api/redo/photos/${encodeURIComponent(photoId)}`);
}

export function fetchSelfInstallOptions({ signal } = {}) {
  return apiRequest('/api/technician/self-installations/options', { signal });
}

export function searchSelfInstallCustomers(q, { signal } = {}) {
  return apiRequest(`/api/technician/self-installations/customers?q=${encodeURIComponent(q)}`, { signal });
}

export function fetchSelfInstallVehicles(customerId, { signal } = {}) {
  return apiRequest(`/api/technician/self-installations/vehicles?customerId=${encodeURIComponent(customerId)}`, { signal });
}

export function fetchMySelfInstallations({ signal } = {}) {
  return apiRequest('/api/technician/self-installations', { signal });
}

export function createSelfInstallation(input) {
  return sendJson('/api/technician/self-installations', 'POST', input);
}

export function editCertificateRecord(id, input) {
  return sendJson(`/api/certificates/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function fetchCertificatePdf(id, { letterhead = false } = {}) {
  return fetchBlob(`/api/certificates/${encodeURIComponent(id)}/pdf${letterhead ? '?letterhead=1' : ''}`);
}

/* ---- customer import ---- */

export function fetchImports(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/imports', params), { signal });
}

export function fetchImportBatch(id, { signal } = {}) {
  return apiRequest(`/api/imports/${encodeURIComponent(id)}`, { signal });
}

export function fetchImportFields({ signal } = {}) {
  return apiRequest('/api/imports/fields', { signal });
}

export function fetchImportRows(id, params = {}, { signal } = {}) {
  return apiRequest(withQuery(`/api/imports/${encodeURIComponent(id)}/rows`, params), { signal });
}

export function deleteImportBatch(id) {
  return apiRequest(`/api/imports/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

/** The file goes up as raw bytes; its name travels in a header. */
export function uploadImportFile(file) {
  return apiRequest('/api/imports/upload', {
    method: 'POST',
    body: file,
    headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name) },
  });
}

export function previewImportBatch(id, input) {
  return sendJson(`/api/imports/${encodeURIComponent(id)}/preview`, 'POST', input);
}

export function confirmImportBatch(id, input) {
  return sendJson(`/api/imports/${encodeURIComponent(id)}/confirm`, 'POST', input);
}

export function undoImportBatch(id) {
  return sendJson(`/api/imports/${encodeURIComponent(id)}/undo`, 'POST', {});
}

export function removeImportDuplicates() {
  return sendJson('/api/imports/cleanup/duplicates', 'POST', {});
}

export function resetImportedData() {
  return sendJson('/api/imports/cleanup/reset', 'POST', {});
}

export function fetchCustomerYears({ signal } = {}) {
  return apiRequest('/api/customers/years', { signal });
}

export function fetchImportReport(id) {
  return fetchBlob(`/api/imports/${encodeURIComponent(id)}/report.csv`);
}

export function fetchImportActivityReport(id) {
  return fetchBlob(`/api/imports/${encodeURIComponent(id)}/activity-report.csv`);
}

export function fetchCalls(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/calls', params), { signal });
}

export function fetchCustomerCalls(customerId) {
  return apiRequest(`/api/calls/customer/${encodeURIComponent(customerId)}`);
}

export function relinkCalls() {
  return sendJson('/api/calls/relink', 'POST', {});
}

export function fetchMonthlySales(year, { signal } = {}) {
  return apiRequest(withQuery('/api/sales/monthly', { year }), { signal });
}

export function fetchVehicles(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/vehicles', params), { signal });
}

export function refreshVehicleStatus() {
  return apiRequest('/api/vehicles/refresh', { method: 'POST' });
}

export function updateVehicleInspection(id, input) {
  return sendJson(`/api/vehicles/${encodeURIComponent(id)}/inspection`, 'PATCH', input);
}

export function exportPendingInspections() {
  return fetchBlob('/api/vehicles/export/pending-inspections.csv');
}

export function fetchBriefingPending(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/manager/briefing-pending', params), { signal });
}

export function fetchManagerCustomers(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/manager/customers', params), { signal });
}

export function fetchManagerCustomer(id, { signal } = {}) {
  return apiRequest(`/api/manager/customers/${encodeURIComponent(id)}`, { signal });
}

export function saveSecurityBriefing(id, input) {
  return sendJson(`/api/manager/customers/${encodeURIComponent(id)}/briefing`, 'PATCH', input);
}

export function fetchBillingQueue(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/manager/billing-queue', params), { signal });
}

/* ---------------- Salesperson desk ---------------- */

export function fetchSalespersonSummary({ signal } = {}) {
  return apiRequest('/api/salesperson/summary', { signal });
}

export function fetchMyJobs(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/salesperson/jobs', params), { signal });
}

export function deleteMySale(jobId) {
  return apiRequest(`/api/salesperson/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}

export function deleteJobRecord(jobId) {
  return apiRequest(`/api/operations/jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}

export function updateMyJobPackage(jobId, body) {
  return apiRequest(`/api/salesperson/jobs/${encodeURIComponent(jobId)}/package`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function fetchNotifications({ signal } = {}) {
  return apiRequest('/api/notifications?limit=12', { signal });
}

export function markNotificationRead(id) {
  return apiRequest(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'PATCH' });
}

export function markAllNotificationsRead() {
  return apiRequest('/api/notifications/read-all', { method: 'POST' });
}

/* ---------------- Technician portal ---------------- */

export function fetchTechnicianSummary({ signal } = {}) {
  return apiRequest('/api/technician/summary', { signal });
}

export function fetchTechnicianJobs(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/technician/jobs', params), { signal });
}

export function fetchTechnicianJob(id, { signal } = {}) {
  return apiRequest(`/api/technician/jobs/${encodeURIComponent(id)}`, { signal });
}

export function selectTechnicianStock(id, input) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/stock`, 'POST', input);
}

export function saveTechnicianTest(id, input) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/tests`, 'PATCH', input);
}

export function requestEngineKillTest(id, input = {}) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/engine-kill-request`, 'POST', input);
}

export function runTechnicianPortalCheck(id, { auto = false } = {}) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/portal-check`, 'POST', auto ? { auto: true } : {});
}

export function markEngineKillUnsupported(id, input = {}) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/engine-kill-unsupported`, 'POST', input);
}

export function markBatteryBackupLow(id, input = {}) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/battery-low`, 'POST', input);
}

export function refreshInstallationReview(id) {
  return sendJson(`/api/operations/jobs/${encodeURIComponent(id)}/review/refresh`, 'POST', {});
}

export function submitInstallationForReview(id) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/submit`, 'POST', {});
}

export function fetchTechnicianStock({ signal } = {}) {
  return apiRequest('/api/technician/stock', { signal });
}

export function fetchTechnicianInstallations({ signal } = {}) {
  return apiRequest('/api/technician/installations', { signal });
}

export function fetchTechnicianRemovals({ signal } = {}) {
  return apiRequest('/api/technician/removals', { signal });
}

export function confirmRemovalJob(id, input) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/removal-confirm`, 'POST', input);
}

export function searchRemovalVehicles(q, { signal } = {}) {
  return apiRequest(withQuery('/api/operations/removals/vehicles', { q }), { signal });
}

export function fetchRemovalJobs({ signal } = {}) {
  return apiRequest('/api/operations/removals', { signal });
}

export function logRemovalJob(input) {
  return sendJson('/api/operations/removals', 'POST', input);
}

export function undoRemovalJobRecord(id) {
  return sendJson(`/api/operations/removals/${encodeURIComponent(id)}/undo`, 'POST', {});
}

export function cancelRemovalJobRecord(id) {
  return sendJson(`/api/operations/removals/${encodeURIComponent(id)}/cancel`, 'POST', {});
}

export function fetchTransferJobs({ signal } = {}) {
  return apiRequest('/api/operations/transfers', { signal });
}

export function recordPastInstallation(input) {
  return sendJson('/api/operations/past-installations', 'POST', input);
}

export function logTransferJob(input) {
  return sendJson('/api/operations/transfers', 'POST', input);
}

export function cancelTransferJobRecord(id) {
  return sendJson(`/api/operations/transfers/${encodeURIComponent(id)}/cancel`, 'POST', {});
}

export function markTransferDoneRecord(id, input) {
  return sendJson(`/api/operations/transfers/${encodeURIComponent(id)}/done`, 'POST', input);
}

export function bindPortalSim(imei) {
  return sendJson('/api/operations/stock-portal/bind-sim', 'POST', { imei });
}

export function fetchTechnicianEarnings({ signal } = {}) {
  return apiRequest('/api/technician/earnings', { signal });
}

/* ---------------- Operations: testing review, schedule, microphones ---------------- */

export function fetchTestingReviews({ signal } = {}) {
  return apiRequest('/api/operations/reviews', { signal });
}

export function reviewInstallation(id, input) {
  return sendJson(`/api/operations/jobs/${encodeURIComponent(id)}/review`, 'POST', input);
}

export function updateInstallationSchedule(id, input) {
  return sendJson(`/api/operations/jobs/${encodeURIComponent(id)}/schedule`, 'PATCH', input);
}

export function fetchMicrophones({ signal } = {}) {
  return apiRequest('/api/operations/microphones', { signal });
}

export function createMicrophone(input) {
  return sendJson('/api/operations/microphones', 'POST', input);
}

export function assignMicrophone(id, input) {
  return sendJson(`/api/operations/microphones/${encodeURIComponent(id)}/assign`, 'POST', input);
}

export function releaseMicrophone(id, input = {}) {
  return sendJson(`/api/operations/microphones/${encodeURIComponent(id)}/release`, 'POST', input);
}

export function fetchMicrophoneAssigned({ signal } = {}) {
  return apiRequest('/api/operations/microphone-assigned', { signal });
}

export function assignMicrophoneFromDevice(jobId, input) {
  return sendJson(`/api/operations/microphone-tasks/${encodeURIComponent(jobId)}/assign-sim`, 'POST', input);
}

export function sendMicrophoneSimMessage(jobId, contact) {
  return sendJson(`/api/operations/microphone-tasks/${encodeURIComponent(jobId)}/send-sim`, 'POST', { contact });
}

export function fetchMicrophoneTasks({ signal } = {}) {
  return apiRequest('/api/operations/microphone-tasks', { signal });
}

export function updateTechnicianRates(id, input) {
  return sendJson(`/api/operations/technicians/${encodeURIComponent(id)}/rates`, 'PATCH', input);
}

/* ---------------- Technician payments (admin) ---------------- */

export function fetchTechnicianPayments({ signal } = {}) {
  return apiRequest('/api/technician-payments', { signal });
}

export function fetchTechnicianPaymentAccount(id, { signal } = {}) {
  return apiRequest(`/api/technician-payments/${encodeURIComponent(id)}`, { signal });
}

export function recordTechnicianPayment(id, input) {
  return sendJson(`/api/technician-payments/${encodeURIComponent(id)}/payments`, 'POST', input);
}

export function previewTechnicianPayment(id, input) {
  return sendJson(`/api/technician-payments/${encodeURIComponent(id)}/preview`, 'POST', input);
}

export function recordInstallationPayment(id, input) {
  return sendJson(`/api/technician-payments/${encodeURIComponent(id)}/installation-payments`, 'POST', input);
}

export function uploadPaymentProof(id, input) {
  return sendJson(`/api/technician-payments/${encodeURIComponent(id)}/proofs`, 'POST', input);
}

export function markTechnicianPaymentPaid(paymentId, input) {
  return sendJson(`/api/technician-payments/payments/${encodeURIComponent(paymentId)}/mark-paid`, 'POST', input);
}

export function cancelTechnicianPayment(paymentId) {
  return sendJson(`/api/technician-payments/payments/${encodeURIComponent(paymentId)}/cancel`, 'POST', {});
}

export function fetchPaymentProofBlob(proofId) {
  return fetchBlob(`/api/technician-payments/proofs/${encodeURIComponent(proofId)}`);
}

export function reverseTechnicianEarning(id, input) {
  return sendJson(`/api/technician-payments/earnings/${encodeURIComponent(id)}/reverse`, 'POST', input);
}

/* ---------------- Hot leads and agent commissions ---------------- */

export function fetchHotLeads(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/customers/hot-leads', params), { signal });
}

export function setCustomerHotLead(id, input) {
  return sendJson(`/api/customers/${encodeURIComponent(id)}/hot-lead`, 'POST', input);
}

export function clearCustomerHotLead(id, input = {}) {
  return sendJson(`/api/customers/${encodeURIComponent(id)}/hot-lead`, 'DELETE', input);
}

export function fetchAgentCommissions(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/sales/agents', params), { signal });
}

export function fetchSalesPerformance(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/sales/performance', params), { signal });
}

export function setAgentCommissionPaid(id, paid) {
  return sendJson(`/api/sales/agents/${encodeURIComponent(id)}/commission`, 'POST', { paid });
}

/* ---------------- Quotations ---------------- */

export function fetchQuotations(params = {}, { signal } = {}) {
  return apiRequest(withQuery('/api/quotations', params), { signal });
}

export function fetchQuotation(id, { signal } = {}) {
  return apiRequest(`/api/quotations/${encodeURIComponent(id)}`, { signal });
}

export function createQuotation(input) {
  return sendJson('/api/quotations', 'POST', input);
}

export function updateQuotation(id, input) {
  return sendJson(`/api/quotations/${encodeURIComponent(id)}`, 'PATCH', input);
}

export function sendQuotation(id) {
  return sendJson(`/api/quotations/${encodeURIComponent(id)}/send`, 'POST', {});
}

export function decideQuotation(id, input) {
  return sendJson(`/api/quotations/${encodeURIComponent(id)}/decision`, 'POST', input);
}

export function reviseQuotation(id, input = {}) {
  return sendJson(`/api/quotations/${encodeURIComponent(id)}/revise`, 'POST', input);
}

/* ------------------------------------------------------------- Redo jobs */
export function fetchRedoJobs({ signal } = {}) {
  return apiRequest('/api/operations/redos', { signal });
}
export function logRedoJob(input) {
  return sendJson('/api/operations/redos', 'POST', input);
}
export function cancelRedoJobRecord(id) {
  return sendJson(`/api/operations/redos/${encodeURIComponent(id)}/cancel`, 'POST', {});
}
export function confirmRedoJob(id, input) {
  return sendJson(`/api/technician/jobs/${encodeURIComponent(id)}/redo-confirm`, 'POST', input);
}

/* --------------------------------------------------------------- Refunds */
export function searchRefundInvoices(q, { signal } = {}) {
  return apiRequest(withQuery('/api/refunds/invoices', { q }), { signal });
}
export function fetchRefundRequests({ signal } = {}) {
  return apiRequest('/api/refunds', { signal });
}
export function fetchRefundRequest(id, { signal } = {}) {
  return apiRequest(`/api/refunds/${encodeURIComponent(id)}`, { signal });
}
export function createRefundRequest(input) {
  return sendJson('/api/refunds', 'POST', input);
}
export function approveRefundRequest(id, input) {
  return sendJson(`/api/refunds/${encodeURIComponent(id)}/approve`, 'POST', input);
}
export function rejectRefundRequest(id, input) {
  return sendJson(`/api/refunds/${encodeURIComponent(id)}/reject`, 'POST', input);
}

export function fetchMergePreview(id, intoId) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}/merge-preview?into=${encodeURIComponent(intoId)}`);
}

export function mergeCustomer(id, intoId) {
  return apiRequest(`/api/customers/${encodeURIComponent(id)}/merge`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ intoId }),
  });
}
