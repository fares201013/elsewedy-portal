import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store } from '../src/store.js';
import { createApp } from '../src/app.js';

let server, base, file;

before(async () => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ew-')), 'db.json');
  server = http.createServer(createApp(new Store(file)));
  await new Promise((r) => server.listen(0, r));
  base = `http://localhost:${server.address().port}`;
});
after(() => server.close());

const call = async (method, url, body) => {
  const res = await fetch(base + url, {
    method,
    headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const act = (id, body) => call('POST', `/api/requests/${id}/actions`, body);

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
  const bad = await call('POST', '/api/requests', { title: 'x', amount: -5 });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  assert.ok(bad.body.error.details.length >= 4);
  assert.equal((await call('POST', '/api/requests', '{oops')).body.error.code, 'INVALID_JSON');
  assert.equal((await call('POST', '/api/requests', [])).status, 400);
});

test('full lifecycle from draft to completed', async () => {
  const created = await call('POST', '/api/requests', {
    title: 'Test Forklift', department: 'Logistics', requester: 'Ali', amount: 500000,
  });
  assert.equal(created.status, 201);
  const id = created.body.data.id;
  assert.equal(created.body.data.status, 'Draft');

  const steps = [
    ['submit', 'employee', 'Ali', 'Under Review', 2],
    ['approve', 'department_head', 'Boss', 'Under Review', 3],
    ['approve', 'department_head', 'Boss', 'Approved', 4],
    ['approve', 'procurement_officer', 'Proc', 'Approved', 5],
    ['advance', 'procurement_officer', 'Proc', 'Approved', 6],
    ['advance', 'procurement_officer', 'Proc', 'Approved', 7],
    ['advance', 'procurement_officer', 'Proc', 'Approved', 8],
    ['advance', 'logistics', 'Log', 'Approved', 9],
    ['advance', 'employee', 'ali', 'Completed', 10],
  ];
  for (const [action, role, actor, status, stage] of steps) {
    const r = await act(id, { action, role, actor });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(r.body.data.request.status, status);
    assert.equal(r.body.data.request.currentStage, stage);
  }
  const tracking = (await call('GET', `/api/requests/${id}/tracking`)).body.data;
  assert.ok(tracking.timeline.every((s) => s.state === 'completed'));
  assert.equal(tracking.history.length, 10); // created + 9 actions
  assert.equal(tracking.history[0].toStatus, 'Completed'); // newest first
  assert.equal((await act(id, { action: 'advance', role: 'employee', actor: 'Ali' })).status, 409);
});

test('role and ownership enforcement', async () => {
  const id = (await call('POST', '/api/requests', {
    title: 'Role Test Item', department: 'IT', requester: 'Sara', amount: 10,
  })).body.data.id;
  assert.equal((await act(id, { action: 'approve', role: 'department_head', actor: 'B' })).status, 409); // draft
  assert.equal((await act(id, { action: 'submit', role: 'employee', actor: 'Someone Else' })).body.error.code, 'NOT_REQUESTER');
  assert.equal((await act(id, { action: 'submit', role: 'procurement_officer', actor: 'Sara' })).body.error.code, 'FORBIDDEN_ROLE');
  await act(id, { action: 'submit', role: 'employee', actor: 'Sara' });
  assert.equal((await act(id, { action: 'approve', role: 'procurement_officer', actor: 'P' })).body.error.code, 'FORBIDDEN_ROLE');
  assert.equal((await act(id, { action: 'advance', role: 'department_head', actor: 'B' })).status, 409); // wrong verb
  assert.equal((await act(id, { action: 'approve', role: 'department_head', actor: 'B', expectedStage: 5 })).body.error.code, 'STAGE_MISMATCH');
  assert.equal((await act(id, { action: 'reject', role: 'department_head', actor: 'B' })).status, 400); // reason required
  assert.equal((await act(id, { action: 'fly', role: 'employee', actor: 'x' })).status, 400);
});

test('reject then resubmit', async () => {
  const id = (await call('POST', '/api/requests', {
    title: 'Reject Test Item', department: 'IT', requester: 'Sara', amount: 10,
  })).body.data.id;
  await act(id, { action: 'submit', role: 'employee', actor: 'Sara' });
  const rej = await act(id, { action: 'reject', role: 'department_head', actor: 'Boss', comment: 'Need quotes' });
  assert.equal(rej.body.data.request.status, 'Rejected for Change');
  assert.equal(rej.body.data.request.currentStage, 2);
  const t = rej.body.data.timeline[1];
  assert.equal(t.state, 'rejected');
  assert.equal(t.description, 'Rejected for change: Need quotes');
  assert.equal((await act(id, { action: 'approve', role: 'department_head', actor: 'Boss' })).status, 409);
  assert.equal((await act(id, { action: 'resubmit', role: 'employee', actor: 'Nobody' })).status, 403);
  const re = await act(id, { action: 'resubmit', role: 'employee', actor: 'sara' });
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
