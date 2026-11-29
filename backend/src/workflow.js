import { HttpError } from './errors.js';
import { STAGES, STAGE_LABELS, LAST_STAGE, stageByNumber } from './stages.js';

const sameName = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

function statusForStage(stage) {
  if (stage === LAST_STAGE) return 'Completed';
  if (stage >= 4) return 'Approved'; // department approval is done
  if (stage >= 2) return 'Under Review';
  return 'Draft';
}

export function newRequest({ id, title, department, requester, amount, description }, now) {
  const request = {
    id, title, description, department, requester, amount,
    currency: 'EGP',
    status: 'Draft',
    currentStage: 1,
    createdAt: now,
    updatedAt: now,
  };
  const entry = {
    action: 'created', actor: requester, role: 'employee',
    fromStage: null, toStage: 1, fromStatus: null, toStatus: 'Draft',
    comment: '', at: now,
  };
  return { request, entry };
}

function forbidRole(stage, role) {
  throw new HttpError(
    403, 'FORBIDDEN_ROLE',
    `Stage ${stage.number} (${stage.title}) can only be handled by: ${stage.role}. Got: ${role}`,
  );
}

function invalid(message) {
  throw new HttpError(409, 'INVALID_TRANSITION', message);
}

// Pure function: returns { request, entry } without mutating the input.
export function applyAction(current, input, now) {
  const { action, actor, role, comment, expectedStage } = input;

  if (expectedStage !== null && expectedStage !== current.currentStage) {
    throw new HttpError(
      409, 'STAGE_MISMATCH',
      `Request is at stage ${current.currentStage}, not ${expectedStage}. Refresh and try again.`,
    );
  }
  if (current.status === 'Completed') invalid('Request is already completed');

  const from = current.currentStage;
  const stage = stageByNumber(from);
  let to;
  let status;

  if (current.status === 'Rejected for Change') {
    if (action !== 'resubmit') invalid('Request was rejected for change; only resubmit is allowed');
  }

  switch (action) {
    case 'submit':
      if (current.status !== 'Draft') invalid('Only a draft request can be submitted');
      if (role !== 'employee') forbidRole(stage, role);
      if (!sameName(actor, current.requester)) {
        throw new HttpError(403, 'NOT_REQUESTER', 'Only the requester can submit this request');
      }
      to = 2;
      break;

    case 'resubmit':
      if (current.status !== 'Rejected for Change') invalid('Only a rejected request can be resubmitted');
      if (role !== 'employee') forbidRole(stageByNumber(1), role);
      if (!sameName(actor, current.requester)) {
        throw new HttpError(403, 'NOT_REQUESTER', 'Only the requester can resubmit this request');
      }
      to = 2;
      break;

    case 'approve':
      if (current.status === 'Draft') invalid('Request has not been submitted yet');
      if (from < 2 || from > 4) invalid(`Stage ${from} (${stage.title}) uses "advance", not "approve"`);
      if (role !== stage.role) forbidRole(stage, role);
      to = from + 1;
      break;

    case 'advance':
      if (current.status === 'Draft') invalid('Request has not been submitted yet');
      if (from < 5 || from > 9) invalid(`Stage ${from} (${stage.title}) uses "approve", not "advance"`);
      if (role !== stage.role) forbidRole(stage, role);
      if (from === 9 && !sameName(actor, current.requester)) {
        throw new HttpError(403, 'NOT_REQUESTER', 'Only the requester can confirm receipt');
      }
      to = from + 1;
      break;

    case 'reject':
      if (current.status === 'Draft') invalid('Request has not been submitted yet');
      if (from < 2 || from > 4) invalid(`Requests can only be rejected during stages 2-4 (current: ${from})`);
      if (role !== stage.role) forbidRole(stage, role);
      to = from; // stays at the stage where it was rejected
      status = 'Rejected for Change';
      break;

    default:
      invalid('Unknown action');
  }

  const next = {
    ...current,
    currentStage: to,
    status: status ?? statusForStage(to),
    updatedAt: now,
  };
  if (action === 'resubmit') next.status = 'Under Review';

  const entryAction = {
    submit: 'submitted', resubmit: 'resubmitted', approve: 'approved',
    advance: 'advanced', reject: 'rejected',
  }[action];

  const entry = {
    action: entryAction, actor, role,
    fromStage: from, toStage: to,
    fromStatus: current.status, toStatus: next.status,
    comment, at: now,
  };
  return { request: next, entry };
}

export function summarize(request) {
  const stage = stageByNumber(request.currentStage);
  const done = request.status === 'Completed';
  return {
    ...request,
    currentStageKey: stage.key,
    currentStageTitle: stage.title,
    responsibleParty: done ? 'None' : request.status === 'Draft' || request.status === 'Rejected for Change'
      ? 'Requester' : stage.party,
    expectedNextStep: done ? 'None'
      : request.status === 'Draft' ? 'Submit request'
      : request.status === 'Rejected for Change' ? 'Revise and resubmit'
      : stage.nextStep,
  };
}

export function buildTimeline(request, history) {
  const lastRejection = [...history].reverse().find((h) => h.action === 'rejected');
  return STAGES.map((s) => {
    let state;
    if (request.status === 'Completed') state = 'completed';
    else if (s.number < request.currentStage) state = 'completed';
    else if (s.number === request.currentStage) {
      state = request.status === 'Rejected for Change' ? 'rejected' : 'current';
    } else state = 'upcoming';

    let description = s.text[state === 'rejected' ? 'current' : state];
    if (state === 'rejected') {
      description = `Rejected for change${lastRejection?.comment ? `: ${lastRejection.comment}` : '.'}`;
    }
    const completedEntry = state === 'completed'
      ? [...history].reverse().find((h) => h.fromStage === s.number && h.toStage > s.number
        || (s.number === 10 && h.toStage === 10))
      : null;

    return {
      number: s.number,
      key: s.key,
      title: s.title,
      state,
      label: STAGE_LABELS[state],
      description,
      responsibleParty: s.party,
      completedAt: completedEntry ? completedEntry.at : null,
    };
  });
}
