import { useEffect, useState } from 'react';

// Reads a request's tracking data from the backend (/api is proxied to port 3001 by Vite).
// Returns null while loading or when the backend is offline / doesn't know the request,
// so the page keeps working with its built-in logic in that case.
export function useRemoteTracking(requestId) {
  const [remote, setRemote] = useState(null);

  useEffect(() => {
    setRemote(null);
    if (!requestId) return undefined;
    let cancelled = false;

    fetch(`/api/requests/${encodeURIComponent(requestId)}/tracking`, {
      headers: { Accept: 'application/json' },
    })
      .then((res) => {
        const isJson = (res.headers.get('content-type') || '').includes('application/json');
        return res.ok && isJson ? res.json() : null;
      })
      .then((json) => {
        const data = json && json.data;
        const valid = data && Array.isArray(data.timeline) && data.timeline.length === 10;
        if (!cancelled) setRemote(valid ? data : null);
      })
      .catch(() => {
        if (!cancelled) setRemote(null);
      });

    return () => {
      cancelled = true;
    };
  }, [requestId]);

  return remote;
}

const ACTION_LABELS = {
  created: 'Request created',
  submitted: 'Submitted for approval',
  approved: 'Approved',
  advanced: 'Moved forward',
  rejected: 'Rejected for change',
  resubmitted: 'Resubmitted',
};

export function ApprovalHistory({ history, timeline }) {
  if (!Array.isArray(history) || history.length === 0) return null;

  const titleOf = (n) => {
    const stage = Array.isArray(timeline) ? timeline.find((t) => t.number === n) : null;
    return stage ? stage.title : `Stage ${n}`;
  };

  return (
    <div
      style={{
        margin: '18px 0',
        padding: '14px 16px',
        border: '1px solid rgba(128,128,128,0.25)',
        borderRadius: 12,
      }}
    >
      <h3 style={{ margin: '0 0 10px', fontSize: 15 }}>Approval History</h3>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 10 }}>
        {history.map((h) => (
          <li key={h.id} style={{ fontSize: 13 }}>
            <strong>{ACTION_LABELS[h.action] || h.action}</strong>
            {' · '}
            {titleOf(h.toStage)}
            <div style={{ color: 'var(--muted)', fontSize: 12 }}>
              {h.actor} ({String(h.role).replace(/_/g, ' ')}) · {new Date(h.at).toLocaleString()}
            </div>
            {h.comment ? <div style={{ marginTop: 2 }}>“{h.comment}”</div> : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
