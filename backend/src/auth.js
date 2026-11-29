import crypto from 'node:crypto';
import { HttpError } from './errors.js';

// Demo accounts for the graduation project. Every write to the API is made as
// one of these users: the role and name come from the signed token, never from
// the request body, so nobody can just claim to be a department head.
// Replace this list with the real user store when the auth task (feature/auth) lands.
const DEMO_PASSWORD = process.env.DEMO_PASSWORD || 'Nexora2026!';
const DEMO_USERS = [
  { email: 'fares@elsewedy.com', name: 'Fares Ahmed', role: 'employee' },
  { email: 'sara@elsewedy.com', name: 'Sara Mostafa', role: 'employee' },
  { email: 'head@elsewedy.com', name: 'Department Head', role: 'department_head' },
  { email: 'procurement@elsewedy.com', name: 'Procurement Officer', role: 'procurement_officer' },
  { email: 'logistics@elsewedy.com', name: 'Logistics Team', role: 'logistics' },
  { email: 'supplier@demo.com', name: 'Delta Business Supplies', role: 'supplier' },
];

const TOKEN_TTL_SECONDS = 60 * 60 * 12; // 12 hours

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 32);
}

export function createAuth({ secret = process.env.AUTH_SECRET, users = DEMO_USERS, password = DEMO_PASSWORD, now = () => Date.now() } = {}) {
  // Without AUTH_SECRET a random one is used: tokens then stop working after a restart, which is fine for local dev.
  const key = secret ? Buffer.from(secret) : crypto.randomBytes(32);
  const accounts = new Map(users.map((u) => {
    const salt = crypto.randomBytes(16);
    return [u.email.toLowerCase(), { ...u, salt, hash: hashPassword(u.password ?? password, salt) }];
  }));

  const sign = (data) => crypto.createHmac('sha256', key).update(data).digest();

  function issue(user) {
    const payload = {
      sub: user.email, name: user.name, role: user.role,
      exp: Math.floor(now() / 1000) + TOKEN_TTL_SECONDS,
    };
    const body = b64url(JSON.stringify(payload));
    return `${body}.${b64url(sign(body))}`;
  }

  function login(email, pass) {
    const account = typeof email === 'string' ? accounts.get(email.trim().toLowerCase()) : null;
    const ok = account && typeof pass === 'string'
      && crypto.timingSafeEqual(hashPassword(pass, account.salt), account.hash);
    if (!ok) throw new HttpError(401, 'INVALID_CREDENTIALS', 'Wrong email or password');
    const user = { email: account.email, name: account.name, role: account.role };
    return { token: issue(user), user };
  }

  // Returns the signed-in user from "Authorization: Bearer <token>", or throws 401.
  function userFrom(req) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
    const [body, sig] = token.split('.');
    if (!body || !sig) throw new HttpError(401, 'UNAUTHORIZED', 'Sign in first (missing token)');
    const expected = sign(body);
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) {
      throw new HttpError(401, 'UNAUTHORIZED', 'Invalid token');
    }
    let payload;
    try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch {
      throw new HttpError(401, 'UNAUTHORIZED', 'Invalid token');
    }
    if (!payload.exp || payload.exp * 1000 < now()) throw new HttpError(401, 'TOKEN_EXPIRED', 'Session expired, sign in again');
    return { email: payload.sub, name: payload.name, role: payload.role };
  }

  return { login, userFrom, issue };
}
