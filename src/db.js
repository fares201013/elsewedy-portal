/*
  Backend bridge: Supabase  <->  the portal screens.

  The screens keep their simple model (lists of requests, quotations and
  purchase orders in browser storage). This module makes Supabase the source
  of truth behind them:

    * after sign-in it downloads everything the user is allowed to see
      (row level security decides what that is) into browser storage;
    * every change a person makes in the UI is written to the database;
    * live updates (Supabase Realtime) from other users are merged in at once.

  Business rules (who may accept a quotation, who may confirm receipt...) and
  the audit log live in the database itself, see supabase/migrations.
*/
import { supabase, AUTH_STORAGE_KEY } from './lib/supabase.js';

const TABLES = {
  'last-desgin-requests': 'purchase_requests',
  'commerce-quotations': 'quotations',
  'commerce-orders': 'purchase_orders',
};
const KEY_OF = Object.fromEntries(Object.entries(TABLES).map(([k, t]) => [t, k]));
const KINDS = { purchase_requests: 'request', quotations: 'quotation', purchase_orders: 'order' };

const store = window.localStorage;
const isRealStorage = typeof Storage !== 'undefined' && store instanceof Storage;
const origSet = isRealStorage ? Storage.prototype.setItem : store.setItem.bind(store);
const rawSet = (k, v) => (isRealStorage ? origSet.call(store, k, v) : origSet(k, v));
const rawGet = (k) => store.getItem(k);
const parse = (text, fallback) => {
  try { return text ? JSON.parse(text) : fallback; } catch { return fallback; }
};
const emit = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail }));

// A portal login saved before real accounts existed has no server session: ask for a real sign-in.
if (!rawGet(AUTH_STORAGE_KEY) && rawGet('last-desgin-session')) store.removeItem('last-desgin-session');

/* ---------- record <-> row ---------- */
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const day = (v) => (/^\d{4}-\d{2}-\d{2}/.test(String(v || '')) ? String(v).slice(0, 10) : null);

function toRow(table, r) {
  if (table === 'purchase_requests') {
    return {
      id: r.id, title: r.title || '', category: r.category || null, status: r.status || 'Draft',
      priority: r.priority || null, department: r.department || null, cost: num(r.cost),
      required_date: day(r.requiredDate), visible_to_suppliers: !!r.visibleToSuppliers, payload: r,
    };
  }
  if (table === 'quotations') {
    return {
      id: r.id, request_id: r.requestId || null, supplier_name: r.supplierName || null,
      status: r.status || 'Submitted', total: num(r.total), currency: r.currency || 'EGP',
      file_path: r.filePath || null, payload: r,
    };
  }
  return {
    id: r.id, quotation_id: r.quotationId || null, request_id: r.requestId || null,
    supplier_email: r.supplierEmail || null, status: r.status || 'Awaiting Supplier Confirmation',
    total: num(r.total), currency: r.currency || 'EGP', payload: r,
  };
}
const fromRow = (row) => ({ ...(row.payload || {}), id: row.id });

/* ---------- state ---------- */
let profile = null;
const known = {};      // last JSON per record id, to send only real changes
const onServer = {};   // ids that already exist in the database (insert vs update)
Object.keys(TABLES).forEach((key) => {
  known[key] = {};
  onServer[key] = new Set();
  (parse(rawGet(key), []) || []).forEach((r) => { if (r && r.id) known[key][r.id] = JSON.stringify(r); });
});

let lastUserAction = 0;
['pointerdown', 'keydown', 'submit', 'change'].forEach((type) =>
  window.addEventListener(type, () => { lastUserAction = Date.now(); }, true)
);

/* ---------- outgoing: UI change -> database ---------- */
let chain = Promise.resolve();
const enqueue = (fn) => { chain = chain.then(fn).catch((err) => failed(err)); };

function failed(err) {
  const msg = err?.message || String(err);
  console.warn('[db]', msg);
  emit('volt-sync', { text: `Not saved: ${msg}` });
  pull(); // put the screen back in line with the database
}

async function save(key, records, removedIds) {
  const table = TABLES[key];
  for (const r of records) {
    const row = toRow(table, r);
    const { error } = onServer[key].has(r.id)
      ? await supabase.from(table).update(row).eq('id', r.id)
      : await supabase.from(table).insert(row);
    if (error) throw error;
    onServer[key].add(r.id);
  }
  if (removedIds.length) {
    const { error } = await supabase.from(table).delete().in('id', removedIds);
    if (error) throw error;
    removedIds.forEach((id) => onServer[key].delete(id));
  }
}

function onWrite(key, value) {
  if (!TABLES[key]) return;
  const list = parse(value, null);
  if (!Array.isArray(list)) return;
  const byUser = Date.now() - lastUserAction < 6000;
  const changed = [];
  const ids = new Set();
  list.forEach((r) => {
    if (!r || !r.id) return;
    ids.add(r.id);
    const json = JSON.stringify(r);
    if (known[key][r.id] !== json) { known[key][r.id] = json; changed.push(r); }
  });
  const removed = Object.keys(known[key]).filter((id) => !ids.has(id));
  removed.forEach((id) => delete known[key][id]);
  if (!profile || !byUser) return; // only changes a signed-in person makes go to the server
  const toDelete = removed.filter((id) => onServer[key].has(id));
  if (changed.length || toDelete.length) enqueue(() => save(key, changed, toDelete));
}

if (isRealStorage) {
  Storage.prototype.setItem = function setItem(key, value) {
    origSet.call(this, key, value);
    if (this === store) onWrite(String(key), String(value));
  };
} else {
  store.setItem = (key, value) => { origSet(key, value); onWrite(String(key), String(value)); };
}

/* ---------- incoming: database -> UI ---------- */
function writeLocal(key, list) {
  known[key] = {};
  list.forEach((r) => { known[key][r.id] = JSON.stringify(r); });
  rawSet(key, JSON.stringify(list));
}

let pulling = null;
async function pull() {
  if (!profile) return;
  if (pulling) return pulling;
  pulling = (async () => {
    for (const [key, table] of Object.entries(TABLES)) {
      const { data, error } = await supabase.from(table).select('id, payload, created_at').order('created_at', { ascending: false });
      if (error) { console.warn('[db] pull', table, error.message); continue; }
      onServer[key] = new Set(data.map((row) => row.id));
      writeLocal(key, data.map(fromRow));
    }
    window.dispatchEvent(new Event('commerce-update'));
  })();
  try { await pulling; } finally { pulling = null; }
}

// first staff sign-in on an empty database: upload the starter requests
async function seedIfEmpty() {
  if (!profile || profile.role === 'supplier') return;
  const { count, error } = await supabase.from('purchase_requests').select('id', { count: 'exact', head: true });
  if (error || count) return;
  const local = (parse(rawGet('last-desgin-requests'), []) || []).filter((r) => r && r.id);
  if (!local.length) return;
  const rows = local.slice().reverse().map((r) => toRow('purchase_requests', r));
  const { error: insertError } = await supabase.from('purchase_requests').insert(rows);
  if (insertError) console.warn('[db] seed', insertError.message);
}

function label(table, rec, type) {
  const kind = KINDS[table];
  const noun = kind === 'request' ? 'Request' : kind === 'quotation' ? 'Quotation' : 'Purchase order';
  if (type === 'DELETE') return `${noun} removed · ${rec.id}`;
  return `${type === 'INSERT' ? `New ${noun.toLowerCase()}` : `${noun} updated`} · ${rec.id}${rec.status ? ` · ${rec.status}` : ''}`;
}

function onLive(table, change) {
  const key = KEY_OF[table];
  const list = parse(rawGet(key), []) || [];
  if (change.eventType === 'DELETE') {
    const id = change.old?.id;
    if (!id) return;
    onServer[key].delete(id);
    const next = list.filter((r) => r.id !== id);
    if (next.length === list.length) return;
    writeLocal(key, next);
    window.dispatchEvent(new Event('commerce-update'));
    emit('volt-sync', { text: label(table, { id }, 'DELETE') });
    return;
  }
  const rec = fromRow(change.new);
  onServer[key].add(rec.id);
  const json = JSON.stringify(rec);
  if (known[key][rec.id] === json) return; // our own change coming back
  const index = list.findIndex((r) => r.id === rec.id);
  if (index === -1) list.unshift(rec); else list[index] = rec;
  writeLocal(key, list);
  window.dispatchEvent(new Event('commerce-update'));
  emit('volt-sync', { text: label(table, rec, change.eventType) });
}

let channel = null;
function subscribe() {
  if (channel) return;
  channel = supabase.channel('portal-live');
  Object.keys(KEY_OF).forEach((table) => {
    channel.on('postgres_changes', { event: '*', schema: 'public', table }, (change) => onLive(table, change));
  });
  channel.subscribe((status) => emit('volt-sync-state', status === 'SUBSCRIBED' ? 'live' : 'offline'));
}
function unsubscribe() {
  if (channel) supabase.removeChannel(channel);
  channel = null;
}

async function loadProfile(user) {
  const { data } = await supabase.from('profiles').select('*').eq('id', user.id).maybeSingle();
  return data;
}

supabase.auth.onAuthStateChange((event, session) => {
  if (!session) {
    profile = null;
    unsubscribe();
    return;
  }
  if (event === 'TOKEN_REFRESHED' && profile) return;
  // run outside the auth callback (supabase-js recommendation)
  setTimeout(async () => {
    profile = await loadProfile(session.user);
    if (!profile) return;
    await seedIfEmpty();
    await pull();
    subscribe();
  }, 0);
});

/* ---------- sign in / out, used by the login screen ---------- */
const STAFF = ['employee', 'manager'];

export async function signIn(email, password, workspace) {
  const { data, error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  if (error) {
    return { error: /invalid/i.test(error.message) ? 'Wrong e-mail or password.' : error.message };
  }
  const p = await loadProfile(data.user);
  const fits = p && (workspace === 'supplier' ? p.role === 'supplier' : STAFF.includes(p.role));
  if (!fits) {
    await supabase.auth.signOut();
    return {
      error: workspace === 'supplier'
        ? 'This account is not a supplier account. Use the Employee Portal.'
        : 'This is a supplier account. Use the Supplier Portal.',
    };
  }
  profile = p;
  if (p.role === 'supplier') {
    const company = parse(rawGet('supplier-company'), null);
    if (company && company.email !== p.email) store.removeItem('supplier-company');
  }
  return {
    session: {
      role: workspace === 'supplier' ? 'supplier' : 'employee',
      name: p.role === 'supplier' ? (p.company || p.full_name) : p.full_name,
      email: p.email,
      company: p.company,
      department: p.department,
      userRole: p.role,
    },
  };
}

export async function signOut() {
  unsubscribe();
  profile = null;
  // don't leave one account's records in the browser for the next person
  Object.keys(TABLES).forEach((key) => { writeLocal(key, []); onServer[key] = new Set(); });
  await supabase.auth.signOut();
}

export function fetchAuditLog(limit = 200) {
  return supabase.from('audit_log').select('*').order('id', { ascending: false }).limit(limit);
}
