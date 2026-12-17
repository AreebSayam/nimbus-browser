'use strict';
// Optional login layer for Opera Cloud Browser.
// Accounts come from the APP_USERS environment variable: "user1:pass1,user2:pass2"
// (usernames/passwords must not contain commas; the first colon separates them).
// If APP_USERS is unset the app stays open (local development behaviour), except
// when NODE_ENV=production, where the server refuses to start without it.
const crypto = require('node:crypto');

const LOGIN_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES_PER_USER = 8;
// Hosts behind a proxy can make many visitors share one IP, so the IP limit is looser.
const MAX_FAILURES_PER_IP = 40;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest();
}

function parseUsers(raw) {
  const users = new Map();
  for (const entry of String(raw || '').split(',')) {
    const trimmed = entry.trim();
    if (!trimmed) continue;
    const idx = trimmed.indexOf(':');
    if (idx < 1 || idx === trimmed.length - 1) continue;
    const username = trimmed.slice(0, idx).trim().toLowerCase();
    const password = trimmed.slice(idx + 1);
    if (/^[a-z0-9._-]{1,32}$/.test(username) && password.length >= 1) {
      users.set(username, sha256(password));
    }
  }
  return users;
}

// Stable, non-secret recovery ID per user, in the UUIDv4 shape the backend expects.
function recoveryIdForUser(username) {
  const h = crypto.createHash('sha256').update(`opera-user:${username}`).digest('hex');
  const variant = '89ab'[parseInt(h[16], 16) % 4];
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function createAuth(env = process.env) {
  const users = parseUsers(env.APP_USERS);
  const enabled = users.size > 0;
  const production = env.NODE_ENV === 'production';

  if (!enabled && production) {
    throw new Error('APP_USERS must be set in production (format: user1:pass1,user2:pass2).');
  }
  if (enabled && production && String(env.AUTH_SECRET || '').length < 16) {
    throw new Error('AUTH_SECRET must be set (16+ characters) when login is enabled in production.');
  }

  // Without AUTH_SECRET (local use only) logins reset whenever the server restarts.
  const secret = env.AUTH_SECRET && env.AUTH_SECRET.length >= 16
    ? env.AUTH_SECRET
    : crypto.randomBytes(32).toString('hex');

  const failures = new Map();

  function sign(payload) {
    return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  }

  function issueToken(username, now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ u: username, exp: now + LOGIN_TTL_MS })).toString('base64url');
    return { token: `${payload}.${sign(payload)}`, expiresAt: now + LOGIN_TTL_MS };
  }

  function verifyToken(token, now = Date.now()) {
    if (typeof token !== 'string' || token.length > 1024) return null;
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra !== undefined) return null;
    const expected = Buffer.from(sign(payload));
    const actual = Buffer.from(signature);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) return null;
    try {
      const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
      if (typeof data.u !== 'string' || typeof data.exp !== 'number' || data.exp <= now) return null;
      if (!users.has(data.u)) return null;
      return { username: data.u, recoveryId: recoveryIdForUser(data.u) };
    } catch {
      return null;
    }
  }

  function isBlocked(key, limit, now = Date.now()) {
    const entry = failures.get(key);
    if (!entry) return false;
    if (now - entry.startedAt >= FAILURE_WINDOW_MS) {
      failures.delete(key);
      return false;
    }
    return entry.count >= limit;
  }

  function recordFailure(key, now = Date.now()) {
    const entry = failures.get(key);
    if (!entry || now - entry.startedAt >= FAILURE_WINDOW_MS) {
      if (failures.size >= 2000) failures.delete(failures.keys().next().value);
      failures.set(key, { startedAt: now, count: 1 });
    } else {
      entry.count += 1;
    }
  }

  // Returns { ok, status, message, token?, expiresAt?, username? }
  function login(usernameInput, passwordInput, ip = 'unknown', now = Date.now()) {
    const username = typeof usernameInput === 'string' ? usernameInput.trim().toLowerCase() : '';
    const password = typeof passwordInput === 'string' ? passwordInput : '';
    const keys = [`ip:${ip}`, `user:${username}`];

    if (isBlocked(keys[0], MAX_FAILURES_PER_IP, now) || isBlocked(keys[1], MAX_FAILURES_PER_USER, now)) {
      return { ok: false, status: 429, message: 'Too many failed attempts. Try again in 15 minutes.' };
    }

    // Always hash and compare so timing does not reveal whether the username exists.
    const stored = users.get(username) || sha256(crypto.randomBytes(8));
    const match = crypto.timingSafeEqual(stored, sha256(password)) && users.has(username);

    if (!match) {
      keys.forEach((key) => recordFailure(key, now));
      return { ok: false, status: 401, message: 'Incorrect username or password.' };
    }

    keys.forEach((key) => failures.delete(key));
    return { ok: true, username, ...issueToken(username, now) };
  }

  // Express middleware: requires "Authorization: Bearer <login token>".
  function requireLogin(req, res, next) {
    if (!enabled) return next();
    const header = req.headers.authorization || '';
    const user = verifyToken(header.startsWith('Bearer ') ? header.slice(7).trim() : '');
    if (!user) {
      return res.status(401).json({ message: 'Please log in to continue.', loginRequired: true });
    }
    req.authUser = user;
    next();
  }

  return { enabled, login, verifyToken, requireLogin, userCount: users.size };
}

module.exports = { createAuth, parseUsers, recoveryIdForUser };
