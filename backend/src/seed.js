import { newRequest, applyAction } from './workflow.js';

// Demo data that mirrors the requests in the portal's live ticker.
// Departments, requesters and descriptions are placeholders: edit freely.
const HEAD = { role: 'department_head', actor: 'Dept. Head' };
const PROC = { role: 'procurement_officer', actor: 'Procurement Officer' };

const day = (d, h = 9) => new Date(Date.UTC(2026, 10, d, h, 0, 0)).toISOString();

export function buildSeed() {
  const data = { requests: [], history: [], counter: 1049, historyCounter: 1 };

  const add = (spec, steps) => {
    const { request, entry } = newRequest(spec, spec.createdAt);
    data.requests.push(request);
    data.history.push({ id: `H-${data.historyCounter++}`, requestId: request.id, ...entry });
    let current = request;
    for (const step of steps) {
      const input = {
        action: step.action,
        actor: step.actor ?? spec.requester,
        role: step.role,
        comment: step.comment ?? '',
        expectedStage: null,
      };
      const res = applyAction(current, input, step.at);
      current = res.request;
      data.history.push({ id: `H-${data.historyCounter++}`, requestId: current.id, ...res.entry });
    }
    data.requests[data.requests.findIndex((r) => r.id === current.id)] = current;
  };

  add(
    { id: 'PR-2026-1042', title: 'Marketing Workstation Laptops', department: 'Marketing',
      requester: 'Nour Hassan', amount: 160000, description: 'Laptops for the marketing design team.',
      createdAt: day(20) },
    [],
  );

  add(
    { id: 'PR-2026-1045', title: 'Industrial Cable Connectors', department: 'Operations',
      requester: 'Omar Khaled', amount: 32000, description: 'Connectors for the cable assembly line.',
      createdAt: day(21) },
    [
      { action: 'submit', role: 'employee', at: day(21, 10) },
      { action: 'approve', ...HEAD, at: day(22) },
      { action: 'reject', ...HEAD, comment: 'Please attach the supplier datasheet and revise the quantity.', at: day(23) },
    ],
  );

  add(
    { id: 'PR-2026-1047', title: 'Office Ergonomic Chairs', department: 'Human Resources',
      requester: 'Salma Ibrahim', amount: 75000, description: 'Ergonomic chairs for the head office.',
      createdAt: day(23) },
    [
      { action: 'submit', role: 'employee', at: day(23, 10) },
      { action: 'approve', ...HEAD, at: day(24) },
      { action: 'approve', ...HEAD, at: day(25) },
      { action: 'approve', ...PROC, at: day(26) },
    ],
  );

  add(
    { id: 'PR-2026-1048', title: 'Electrical Cables & Conduits', department: 'Operations',
      requester: 'Portal User', amount: 125000, description: 'Electrical cables and conduits for the plant.',
      createdAt: day(27) },
    [{ action: 'submit', role: 'employee', at: day(27, 10) }],
  );

  return data;
}
