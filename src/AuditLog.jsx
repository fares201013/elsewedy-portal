import React, { useEffect, useMemo, useState } from 'react';
import { supabase } from './lib/supabase.js';
import { fetchAuditLog } from './db.js';
import { PageHeading } from './theme/PortalFX.jsx';

/*
  Audit log: every create / status change / edit / delete on requests,
  quotations and purchase orders. Rows are written by database triggers,
  so nobody (not even an admin using the app) can skip or edit them.
*/

const ENTITY_LABEL = { request: 'Request', quotation: 'Quotation', order: 'Purchase order' };
const ACTION_LABEL = { created: 'Created', status_changed: 'Status changed', updated: 'Edited', deleted: 'Deleted' };
const FILTERS = [['all', 'Everything'], ['request', 'Requests'], ['quotation', 'Quotations'], ['order', 'Purchase orders']];

const when = (iso) =>
  new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function AuditLog({ Card, Button, StatusPill, notify }) {
  const [rows, setRows] = useState([]);
  const [state, setState] = useState('loading'); // loading | ready | error
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    let alive = true;
    fetchAuditLog(300).then(({ data, error: err }) => {
      if (!alive) return;
      if (err) { setError(err.message); setState('error'); return; }
      setRows(data || []);
      setState('ready');
    });
    // new entries appear live, the second they are written
    const channel = supabase
      .channel('audit-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'audit_log' }, (change) => {
        setRows((current) => [change.new, ...current]);
      })
      .subscribe();
    return () => { alive = false; supabase.removeChannel(channel); };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows.filter((r) =>
      (filter === 'all' || r.entity === filter) &&
      (!q || [r.entity_id, r.summary, r.actor_email, r.to_status, r.from_status].some((v) => String(v || '').toLowerCase().includes(q)))
    );
  }, [rows, filter, query]);

  function exportCsv() {
    const cols = ['Time', 'User', 'Role', 'Record', 'ID', 'Action', 'From', 'To', 'Summary'];
    const data = shown.map((r) => [r.at, r.actor_email, r.actor_role, ENTITY_LABEL[r.entity], r.entity_id, ACTION_LABEL[r.action] || r.action, r.from_status, r.to_status, r.summary]);
    const csv = [cols, ...data].map((row) => row.map((v) => `"${String(v ?? '').replaceAll('"', '""')}"`).join(',')).join('\n');
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
    link.download = 'audit-log.csv';
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    notify?.('Audit log downloaded as CSV.');
  }

  return (
    <>
      <PageHeading
        title="Audit Log"
        subtitle="Every change to requests, quotations and purchase orders, recorded by the database as it happens."
        eyebrow="COMPLIANCE & AUDIT"
      />

      <Card className="audit-card">
        <div className="audit-toolbar">
          <div className="audit-filters" role="tablist" aria-label="Filter by record type">
            {FILTERS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={filter === id}
                className={`audit-filter ${filter === id ? 'is-on' : ''}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
          <input
            className="audit-search"
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by ID, user or status"
            aria-label="Search the audit log"
          />
          <Button variant="secondary" icon="download" onClick={exportCsv} disabled={!shown.length}>Export CSV</Button>
        </div>

        {state === 'loading' && <p className="audit-empty">Loading the audit trail…</p>}
        {state === 'error' && <p className="audit-empty">Could not load the audit log: {error}</p>}
        {state === 'ready' && !shown.length && (
          <p className="audit-empty">
            {rows.length ? 'No entries match this filter.' : 'No activity yet. Create or approve a request and it will show up here instantly.'}
          </p>
        )}

        {state === 'ready' && shown.length > 0 && (
          <div className="audit-table-wrap">
            <table className="audit-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">User</th>
                  <th scope="col">Record</th>
                  <th scope="col">Action</th>
                  <th scope="col">Change</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id}>
                    <td className="audit-time">{when(r.at)}</td>
                    <td>
                      <strong>{r.actor_email || 'System'}</strong>
                      <small>{r.actor_role || '—'}</small>
                    </td>
                    <td>
                      <strong>{r.entity_id}</strong>
                      <small>{ENTITY_LABEL[r.entity] || r.entity}</small>
                    </td>
                    <td>{ACTION_LABEL[r.action] || r.action}</td>
                    <td className="audit-change">
                      {r.from_status && <StatusPill status={r.from_status} />}
                      {r.from_status && r.to_status && <span aria-hidden="true">→</span>}
                      {r.to_status && <StatusPill status={r.to_status} />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
