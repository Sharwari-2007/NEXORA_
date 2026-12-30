export const API_BASE = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8000';

function getStoredToken() {
  try {
    const raw = sessionStorage.getItem('nivaaran_user_session');
    return raw ? JSON.parse(raw)?.token || '' : '';
  } catch {
    return '';
  }
}

async function request(path, options = {}) {
  const token = getStoredToken();
  const authHeader = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...authHeader,
      ...(options.headers || {}),
    },
    ...options,
  });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const err = new Error(
      typeof data?.detail === 'string'
        ? data.detail
        : data?.detail?.message || `Request failed (${res.status})`
    );
    err.status = res.status;
    err.detail = data?.detail;
    throw err;
  }
  return data;
}

export const api = {
  sendOtp: (payload) =>
    request('/api/auth/send-otp', { method: 'POST', body: JSON.stringify(payload) }),
  verifyOtp: (payload) =>
    request('/api/auth/verify-otp', { method: 'POST', body: JSON.stringify(payload) }),
  demoLogin: (role) =>
    request('/api/auth/demo-login', { method: 'POST', body: JSON.stringify({ role }) }),
  getMe: (token) =>
    request('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } }),
  getState: () => request('/api/state'),
  parseVoice: (transcript, lang = 'en') =>
    request('/api/voice/parse', {
      method: 'POST',
      body: JSON.stringify({ transcript, lang }),
    }),
  chatSahayak: (payload) =>
    request('/api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getGrievances: (authorized = false) => request(`/api/grievances?authorized=${authorized}`),
  createGrievance: (payload) =>
    request('/api/grievances', { method: 'POST', body: JSON.stringify(payload) }),
  linkToCluster: (caseId, payload) =>
    request(`/api/grievances/${caseId}/link-cluster`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  patchExtraFields: (id, extraFields) =>
    request(`/api/grievances/${id}/extra-fields`, {
      method: 'PATCH',
      body: JSON.stringify({ extra_fields: extraFields }),
    }),
  disputeGrievance: (id, reason) =>
    request(`/api/grievances/${id}/dispute`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),
  confirmSatisfied: (id, rating = 5, note = '') =>
    request(`/api/grievances/${id}/confirm-satisfied`, {
      method: 'POST',
      body: JSON.stringify({ rating, note }),
    }),
  sendReminder: (id) => request(`/api/grievances/${id}/reminder`, { method: 'POST' }),
  closeGrievance: (id, payload = {}) =>
    request(`/api/grievances/${id}/close`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  logReuseBlocked: (payload) =>
    request('/api/evidence/log-reuse-blocked', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  submitEvidence: (id, payload) =>
    request(`/api/grievances/${id}/evidence`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  signoffEvidence: (id) =>
    request(`/api/grievances/${id}/evidence/signoff`, { method: 'POST' }),
  updateTaskStatus: (taskId, status) =>
    request(`/api/tasks/${taskId}/status`, {
      method: 'POST',
      body: JSON.stringify({ status }),
    }),
  transferTask: (taskId, payload) =>
    request(`/api/tasks/${taskId}/transfer`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPolicies: () => request('/api/policies'),
  applyPolicy: (payload) =>
    request('/api/policies/apply', { method: 'POST', body: JSON.stringify(payload) }),
  advanceClock: (days) =>
    request('/api/clock/advance', { method: 'POST', body: JSON.stringify({ days }) }),
  resetClock: () => request('/api/clock/reset', { method: 'POST' }),
  getHotspots: () => request('/api/analytics/hotspots'),
  approveWorkOrder: (woId) =>
    request(`/api/analytics/work-orders/${woId}/approve`, { method: 'POST' }),
  getAuditLogs: () => request('/api/audit-logs'),
  resetDemo: () => request('/api/demo/reset', { method: 'POST' }),
  excelExportUrl: (authorized = false) => {
    const tok = encodeURIComponent(getStoredToken());
    return `${API_BASE}/api/export/excel?authorized=${authorized}&token=${tok}`;
  },
  sampleImageUrl: (filename) => `${API_BASE}/api/sample-images/${filename}`,
};
