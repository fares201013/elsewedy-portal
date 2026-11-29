import { HttpError } from './errors.js';
import { ROLES } from './stages.js';

const fail = (details) => {
  throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request data', details);
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const cleanString = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : null);

export function parseCreate(body) {
  if (!isObject(body)) fail([{ field: 'body', message: 'Body must be a JSON object' }]);
  const errors = [];

  const title = cleanString(body.title);
  if (!title || title.length < 3 || title.length > 150) {
    errors.push({ field: 'title', message: 'title is required (3-150 characters)' });
  }

  const department = cleanString(body.department);
  if (!department || department.length > 100) {
    errors.push({ field: 'department', message: 'department is required (max 100 characters)' });
  }

  const requester = cleanString(body.requester);
  if (!requester || requester.length > 100) {
    errors.push({ field: 'requester', message: 'requester is required (max 100 characters)' });
  }

  const amount = body.amount;
  if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0 || amount > 1e10) {
    errors.push({ field: 'amount', message: 'amount must be a positive number' });
  }

  let description = '';
  if (body.description !== undefined && body.description !== null) {
    if (typeof body.description !== 'string' || body.description.length > 2000) {
      errors.push({ field: 'description', message: 'description must be a string (max 2000 characters)' });
    } else {
      description = body.description.trim();
    }
  }

  if (errors.length) fail(errors);
  return { title, department, requester, amount, description };
}

export function parseAction(body) {
  if (!isObject(body)) fail([{ field: 'body', message: 'Body must be a JSON object' }]);
  const errors = [];

  const action = body.action;
  if (!['submit', 'approve', 'advance', 'reject', 'resubmit'].includes(action)) {
    errors.push({ field: 'action', message: 'action must be one of: submit, approve, advance, reject, resubmit' });
  }

  const actor = cleanString(body.actor);
  if (!actor || actor.length > 100) {
    errors.push({ field: 'actor', message: 'actor is required (max 100 characters)' });
  }

  if (!ROLES.includes(body.role)) {
    errors.push({ field: 'role', message: `role must be one of: ${ROLES.join(', ')}` });
  }

  let comment = '';
  if (body.comment !== undefined && body.comment !== null) {
    if (typeof body.comment !== 'string' || body.comment.length > 1000) {
      errors.push({ field: 'comment', message: 'comment must be a string (max 1000 characters)' });
    } else {
      comment = body.comment.trim();
    }
  }
  if (action === 'reject' && comment.length < 3) {
    errors.push({ field: 'comment', message: 'a reason (comment) is required when rejecting' });
  }

  let expectedStage = null;
  if (body.expectedStage !== undefined && body.expectedStage !== null) {
    if (!Number.isInteger(body.expectedStage) || body.expectedStage < 1 || body.expectedStage > 10) {
      errors.push({ field: 'expectedStage', message: 'expectedStage must be an integer from 1 to 10' });
    } else {
      expectedStage = body.expectedStage;
    }
  }

  if (errors.length) fail(errors);
  return { action, actor, role: body.role, comment, expectedStage };
}
