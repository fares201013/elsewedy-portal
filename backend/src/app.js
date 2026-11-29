import { HttpError } from './errors.js';
import { parseCreate, parseAction } from './validate.js';
import { newRequest, applyAction, summarize, buildTimeline } from './workflow.js';
import { STAGES, ROLES, STATUSES } from './stages.js';
import { createAuth } from './auth.js';

const MAX_BODY = 1024 * 1024;
const REQUEST_ID = /^PR-\d{4}-\d{1,6}$/;

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Body is too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new HttpError(400, 'INVALID_JSON', 'Body is not valid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function intParam(value, fallback, min, max) {
  if (value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, 'VALIDATION_ERROR', `Query value must be an integer between ${min} and ${max}`);
  }
  return n;
}

export function createApp(store, { corsOrigin = '*', now = () => new Date().toISOString(), auth = createAuth() } = {}) {
  const getOr404 = (rawId) => {
    const id = rawId.toUpperCase();
    if (!REQUEST_ID.test(id)) throw new HttpError(400, 'VALIDATION_ERROR', 'Invalid request id format');
    const request = store.get(id);
    if (!request) throw new HttpError(404, 'NOT_FOUND', `Request ${id} not found`);
    return request;
  };

  const routes = [
    ['GET', /^\/api\/health$/, () => ({ status: 200, body: { status: 'ok', time: now() } })],

    // Sign in: returns a token. Send it as "Authorization: Bearer <token>" on every POST.
    ['POST', /^\/api\/auth\/login$/, async ({ req }) => {
      const body = await readJson(req);
      return { status: 200, body: { data: auth.login(body?.email, body?.password) } };
    }],

    ['GET', /^\/api\/auth\/me$/, ({ req }) => ({ status: 200, body: { data: auth.userFrom(req) } })],

    ['GET', /^\/api\/meta$/, () => ({
      status: 200,
      body: {
        stages: STAGES.map(({ number, key, title, role, party }) => ({ number, key, title, role, party })),
        roles: ROLES,
        statuses: STATUSES,
      },
    })],

    ['GET', /^\/api\/ticker$/, () => {
      const items = [...store.list()]
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id))
        .slice(0, 10)
        .map((r) => ({
          id: r.id, title: r.title, status: r.status, amount: r.amount, currency: r.currency,
          text: `${r.id} ${r.title} · ${r.status} · ${r.currency} ${r.amount.toLocaleString('en-US')}`,
        }));
      return { status: 200, body: { data: items } };
    }],

    ['GET', /^\/api\/requests$/, ({ url }) => {
      const q = url.searchParams;
      const status = q.get('status');
      if (status && !STATUSES.includes(status)) {
        throw new HttpError(400, 'VALIDATION_ERROR', `status must be one of: ${STATUSES.join(', ')}`);
      }
      const department = q.get('department');
      const search = (q.get('q') ?? '').trim().toLowerCase();
      const page = intParam(q.get('page'), 1, 1, 1e6);
      const limit = intParam(q.get('limit'), 20, 1, 100);

      let rows = store.list();
      if (status) rows = rows.filter((r) => r.status === status);
      if (department) rows = rows.filter((r) => r.department.toLowerCase() === department.toLowerCase());
      if (search) {
        rows = rows.filter((r) => [r.id, r.title, r.requester].some((v) => v.toLowerCase().includes(search)));
      }
      rows = [...rows].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));

      const total = rows.length;
      const data = rows.slice((page - 1) * limit, page * limit).map(summarize);
      return { status: 200, body: { data, meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) } } };
    }],

    ['POST', /^\/api\/requests$/, async ({ req }) => {
      const user = auth.userFrom(req);
      if (user.role !== 'employee') throw new HttpError(403, 'FORBIDDEN_ROLE', 'Only employees create purchase requests');
      const input = parseCreate(await readJson(req));
      // The portal sends its own id so both sides talk about the same request.
      if (input.id && store.get(input.id)) throw new HttpError(409, 'ALREADY_EXISTS', `Request ${input.id} already exists`);
      const { request, entry } = newRequest({ ...input, id: input.id || store.nextId(), requester: user.name }, now());
      store.insert(request, entry);
      return { status: 201, body: { data: summarize(request) } };
    }],

    ['GET', /^\/api\/requests\/([^/]+)$/, ({ params }) => {
      return { status: 200, body: { data: summarize(getOr404(params[0])) } };
    }],

    ['GET', /^\/api\/requests\/([^/]+)\/timeline$/, ({ params }) => {
      const request = getOr404(params[0]);
      return { status: 200, body: { data: buildTimeline(request, store.history(request.id)) } };
    }],

    ['GET', /^\/api\/requests\/([^/]+)\/history$/, ({ params }) => {
      const request = getOr404(params[0]);
      const data = [...store.history(request.id)].reverse(); // newest first
      return { status: 200, body: { data } };
    }],

    // One call with everything the tracking page needs.
    ['GET', /^\/api\/requests\/([^/]+)\/tracking$/, ({ params }) => {
      const request = getOr404(params[0]);
      const history = store.history(request.id);
      return {
        status: 200,
        body: {
          data: {
            request: summarize(request),
            timeline: buildTimeline(request, history),
            history: [...history].reverse(),
          },
        },
      };
    }],

    ['POST', /^\/api\/requests\/([^/]+)\/actions$/, async ({ req, params }) => {
      const current = getOr404(params[0]);
      const user = auth.userFrom(req);
      // who is acting always comes from the token, never from the body
      const input = { ...parseAction(await readJson(req)), actor: user.name, role: user.role };
      const { request, entry } = applyAction(current, input, now());
      store.update(request, entry);
      const history = store.history(request.id);
      return {
        status: 200,
        body: {
          data: {
            request: summarize(request),
            timeline: buildTimeline(request, history),
            history: [...history].reverse(),
          },
        },
      };
    }],
  ];

  return async function handle(req, res) {
    const send = (status, body) => {
      const payload = body === undefined ? '' : JSON.stringify(body);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Access-Control-Allow-Origin': corsOrigin,
        'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization',
        'Cache-Control': 'no-store',
      });
      res.end(payload);
    };

    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;

      if (req.method === 'OPTIONS') return send(204);

      let pathMatched = false;
      for (const [method, pattern, handler] of routes) {
        const m = pathname.match(pattern);
        if (!m) continue;
        pathMatched = true;
        if (method !== req.method) continue;
        const params = m.slice(1).map((p) => {
          try { return decodeURIComponent(p); } catch { throw new HttpError(400, 'VALIDATION_ERROR', 'Bad URL encoding'); }
        });
        const result = await handler({ req, url, params });
        return send(result.status, result.body);
      }
      if (pathMatched) throw new HttpError(405, 'METHOD_NOT_ALLOWED', `${req.method} not allowed on ${pathname}`);
      throw new HttpError(404, 'NOT_FOUND', `No route for ${pathname}`);
    } catch (err) {
      if (err instanceof HttpError) {
        return send(err.status, { error: { code: err.code, message: err.message, details: err.details } });
      }
      console.error(err);
      return send(500, { error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
    }
  };
}
