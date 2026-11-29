// Talks to the Request Tracking backend (backend/, proxied at /api by Vite).
// Everything here is best effort: if the backend is offline the portal keeps
// working on its own data, and these calls just return { ok: false }.

const TOKEN_KEY = 'tracking-token';

const getToken = () => {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
};

async function call(method, path, body) {
  const headers = { Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`/api${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    if (!isJson) return { ok: false, offline: true };
    const json = await res.json();
    return res.ok ? { ok: true, data: json.data } : { ok: false, status: res.status, error: json.error };
  } catch {
    return { ok: false, offline: true };
  }
}

// tell the tracking page to reload its data
const changed = (id) => window.dispatchEvent(new CustomEvent('tracking-update', { detail: { id } }));

export async function signIn(email, password) {
  const r = await call('POST', '/auth/login', { email, password });
  try {
    if (r.ok) localStorage.setItem(TOKEN_KEY, r.data.token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* storage blocked */ }
  return r;
}

export function signOut() {
  try { localStorage.removeItem(TOKEN_KEY); } catch { /* ignore */ }
}

// Create the request on the backend with the portal's own id, then submit it unless it's a draft.
export async function syncCreated(request) {
  if (!getToken()) return { ok: false, offline: true };
  const created = await call('POST', '/requests', {
    id: request.id,
    title: request.title,
    department: request.department || 'IT Department',
    amount: Number(request.cost) || Number(request.unitPrice) * Number(request.quantity) || 1,
    description: request.description || request.item || '',
  });
  if (!created.ok && created.status !== 409) return created; // 409: it already exists, keep going
  if (request.status === 'Draft') { changed(request.id); return created; }
  const submitted = await call('POST', `/requests/${request.id}/actions`, { action: 'submit' });
  changed(request.id);
  return submitted;
}

// Approve every stage the signed-in user is allowed to approve (e.g. a department
// head approves both "Department Review" and "Department Approval").
export async function syncApproved(id) {
  let last = null;
  for (let i = 0; i < 3; i++) {
    const r = await call('POST', `/requests/${id}/actions`, { action: 'approve' });
    if (!r.ok) { if (!last) last = r; break; }
    last = r;
    const next = r.data.timeline.find((s) => s.state === 'current');
    if (!next || next.number > 4) break;
  }
  changed(id);
  return last;
}

export async function syncRejected(id, comment = 'Rejected for change from the portal') {
  const r = await call('POST', `/requests/${id}/actions`, { action: 'reject', comment });
  changed(id);
  return r;
}

// readable message for a failed call, or '' when the backend is just offline
export function syncError(r) {
  if (!r || r.ok || r.offline) return '';
  return r.error?.message || `Tracking server error (${r.status})`;
}
