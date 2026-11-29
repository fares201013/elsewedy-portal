import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';

let server, base, file;
const tokens = {};

before(async () => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ew-')), 'db.json');
  server = http.createServer(createApp(new Store(file)));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
  const who = {
    employee: 'fares@elsewedy.com', sara: 'sara@elsewedy.com', head: 'head@elsewedy.com',
    proc: 'procurement@elsewedy.com', logistics: 'logistics@elsewedy.com', supplier: 'supplier@demo.com',
  };
  for (const [k, email] of Object.entries(who)) {
    const r = await call('POST', '/api/auth/login', { email, password: 'Nexora2026!' });
    tokens[k] = r.body.data.token;
  }
});
after(() => server.close());

const call = async (method, url, body, as) => {
  const headers = body === undefined ? {} : { 'Content-Type': 'application/json' };
  if (as) headers.Authorization = `Bearer ${tokens[as]}`;
  const res = await fetch(base + url, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const act = (id, as, body) => call('POST', `/api/requests/${id}/actions`, body, as);
const create = (body, as = 'employee') => call('POST', '/api/requests', body, as);

test('auth: login, wrong password, no token, fake role in body is ignored', async () => {
  assert.equal((await call('POST', '/api/auth/login', { email: 'head@elsewedy.com', password: 'nope' })).status, 401);
  const me = await call('GET', '/api/auth/me', undefined, 'head');
  assert.equal(me.body.data.role, 'department_head');
  assert.equal((await call('POST', '/api/requests/PR-2026-1048/actions', { action: 'approve' })).status, 401);
  assert.equal((await call('POST', '/api/requests', { title: 'No token', department: 'IT', amount: 5 })).status, 401);
  // an employee pretending to be a department head is still an employee
  const r = await act('PR-2026-1048', 'employee', { action: 'approve', role: 'department_head', actor: 'Boss' });
  assert.equal(r.body.error.code, 'FORBIDDEN_ROLE');
  assert.equal((await create({ title: 'Supplier try', department: 'IT', amount: 5 }, 'supplier')).status, 403);
});

test('health and meta', async () => {
  assert.equal((await call('GET', '/api/health')).body.status, 'ok');
  const meta = await call('GET', '/api/meta');
  assert.equal(meta.body.stages.length, 10);
});

test('PR-2026-1048 matches the UI: stage 2 current, 1 completed, rest upcoming', async () => {
  const { status, body } = await call('GET', '/api/requests/PR-2026-1048/timeline');
  assert.equal(status, 200);
  const t = body.data;
  assert.equal(t.length, 10);
  assert.equal(t[0].state, 'completed');
  assert.equal(t[0].description, 'Procurement request recorded in the system.');
  assert.equal(t[1].state, 'current');
  assert.equal(t[1].label, 'Current Active Stage');
  assert.equal(t[1].description, 'Department head is currently evaluating the request.');
  assert.ok(t.slice(2).every((s) => s.state === 'upcoming' && s.label === 'Upcoming Stage'));
  const r = (await call('GET', '/api/requests/pr-2026-1048')).body.data;
  assert.equal(r.responsibleParty, 'Department Head');
  assert.equal(r.expectedNextStep, 'Review decision');
});

test('list: seeds, filters, pagination, bad params', async () => {
  const all = await call('GET', '/api/requests');
  assert.equal(all.body.meta.total, 4);
  const rej = await call('GET', '/api/requests?status=Rejected%20for%20Change');
  assert.deepEqual(rej.body.data.map((r) => r.id), ['PR-2026-1045']);
  const page = await call('GET', '/api/requests?limit=2&page=2');
  assert.equal(page.body.data.length, 2);
  assert.equal((await call('GET', '/api/requests?status=Nope')).status, 400);
  assert.equal((await call('GET', '/api/requests?limit=0')).status, 400);
  assert.equal((await call('GET', '/api/requests?q=chairs')).body.meta.total, 1);
});

test('ticker', async () => {
  const { body } = await call('GET', '/api/ticker');
  assert.ok(body.data.some((i) => i.text === 'PR-2026-1047 Office Ergonomic Chairs · Approved · EGP 75,000'));
});

test('create validation', async () => {
  const bad = await create({ title: 'x', amount: -5 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  assert.ok(bad.body.error.details.length >= 3);
  assert.equal((await create('{oops')).body.error.code, 'INVALID_JSON');
  assert.equal((await create([])).status, 400);
});

test('full lifecycle from draft to completed', async () => {
  const created = await create({ title: 'Test Forklift', department: 'Logistics', amount: 500000 });
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  assert.equal(created.body.data.status, 'Draft');

  const steps = [
    ['submit', 'employee', 'Under Review', 2],
    ['approve', 'head', 'Under Review', 3],
    ['approve', 'head', 'Approved', 4],
    ['approve', 'proc', 'Approved', 5],
    ['advance', 'proc', 'Approved', 6],
    ['advance', 'proc', 'Approved', 7],
    ['advance', 'supplier', 'Approved', 8], // the supplier confirms dispatch (stage 7)
    ['advance', 'logistics', 'Approved', 9],
    ['advance', 'employee', 'Completed', 10],
  ];
  for (const [action, as, status, stage] of steps) {
    const r = await act(id, as, { action });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.request.status, status);
    assert.equal(r.body.data.request.currentStage, stage);
  }
  const tracking = (await call('GET', `/api/requests/${id}/tracking`)).body.data;
  assert.ok(tracking.timeline.every((s) => s.state === 'completed'));
  assert.equal(tracking.history.length, 10); // created + 9 actions
  assert.equal(tracking.history[0].toStatus, 'Completed'); // newest first
  assert.equal((await act(id, 'employee', { action: 'advance' })).status, 409);
});

test('role and ownership enforcement', async () => {
  const id = (await create({ title: 'Role Test Item', department: 'IT', amount: 10 }, 'sara')).body.data.id;
  assert.equal((await act(id, 'head', { action: 'approve' })).status, 409); // draft
  assert.equal((await act(id, 'employee', { action: 'submit' })).body.error.code, 'NOT_REQUESTER'); // Fares is not Sara
  assert.equal((await act(id, 'proc', { action: 'submit' })).body.error.code, 'FORBIDDEN_ROLE');
  await act(id, 'sara', { action: 'submit' });
  assert.equal((await act(id, 'proc', { action: 'approve' })).body.error.code, 'FORBIDDEN_ROLE');
  assert.equal((await act(id, 'head', { action: 'advance' })).status, 409); // wrong verb
  assert.equal((await act(id, 'head', { action: 'approve', expectedStage: 5 })).body.error.code, 'STAGE_MISMATCH');
  assert.equal((await act(id, 'head', { action: 'reject' })).status, 400); // reason required
  assert.equal((await act(id, 'sara', { action: 'fly' })).status, 400);
});

test('reject then resubmit', async () => {
  const id = (await create({ title: 'Reject Test Item', department: 'IT', amount: 10 }, 'sara')).body.data.id;
  await act(id, 'sara', { action: 'submit' });
  const rej = await act(id, 'head', { action: 'reject', comment: 'Need quotes' });
  assert.equal(rej.body.data.request.status, 'Rejected for Change');
  assert.equal(rej.body.data.request.currentStage, 2);
  const t = rej.body.data.timeline[1];
  assert.equal(t.state, 'rejected');
  assert.equal(t.description, 'Rejected for change: Need quotes');
  assert.equal((await act(id, 'head', { action: 'approve' })).status, 409);
  assert.equal((await act(id, 'employee', { action: 'resubmit' })).status, 403); // not the requester
  const re = await act(id, 'sara', { action: 'resubmit' });
  assert.equal(re.body.data.request.status, 'Under Review');
  assert.equal(re.body.data.request.currentStage, 2);
  const hist = (await call('GET', `/api/requests/${id}/history`)).body.data;
  assert.deepEqual(hist.map((h) => h.action), ['resubmitted', 'rejected', 'submitted', 'created']);
});

test('errors: 404, bad id, 405, CORS preflight', async () => {
  assert.equal((await call('GET', '/api/requests/PR-2026-9999')).status, 404);
  assert.equal((await call('GET', '/api/requests/abc')).status, 400);
  assert.equal((await call('GET', '/api/nope')).status, 404);
  assert.equal((await call('POST', '/api/health', {})).status, 405);
  const res = await fetch(base + '/api/requests', { method: 'OPTIONS' });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');
});

test('data persists to disk and reloads', async () => {
  const reloaded = new Store(file);
  assert.ok(reloaded.list().length >= 4);
  assert.ok(reloaded.history('PR-2026-1048').length >= 2);
});

test('portal id is kept, duplicates refused', async () => {
  const a = await create({ id: 'PR-2026-7001', title: 'Same Id Item', department: 'IT', amount: 10 });
  assert.equal(a.status, 201);
  assert.equal(a.body.data.id, 'PR-2026-7001');
  assert.equal(a.body.data.requester, 'Fares Ahmed');
  assert.equal((await create({ id: 'PR-2026-7001', title: 'Same Id Item', department: 'IT', amount: 10 })).status, 409);
  assert.equal((await create({ id: 'bad-id', title: 'Bad Id Item', department: 'IT', amount: 10 })).status, 400);
});
