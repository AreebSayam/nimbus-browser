'use strict';
// Login + self-service sign-up layer for Nimbus Browser.
// Users can create their own account (stored in a JSON file with scrypt-hashed
// passwords). Operator accounts from APP_USERS ("user1:pass1,user2:pass2") still work.
// NOTE: on hosts with a temporary disk (e.g. Render free plan) accounts.json is wiped
// on redeploy/restart; set ACCOUNTS_FILE to a path on a persistent disk to keep it.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const LOGIN_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_FAILURES_PER_USER = 8;
// Hosts behind a proxy can make many visitors share one IP, so the IP limit is looser.
const MAX_FAILURES_PER_IP = 40;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;
const SIGNUPS_PER_IP = 5;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const USERNAME_PATTERN = /^[a-z0-9._-]{3,32}$/;
const DUMMY_SALT = Buffer.alloc(16, 7);

function scryptHash(password, salt) {
  return crypto.scryptSync(String(password), salt, 64);
}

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

function createAuth(env = process.env, options = {}) {
  const envUsers = parseUsers(env.APP_USERS);
  const production = env.NODE_ENV === 'production';
  const signupEnabled = env.ALLOW_SIGNUP !== 'false';
  const maxAccounts = Math.max(1, Number(env.MAX_ACCOUNTS) || 500);
  const accountsFile = options.accountsFile || env.ACCOUNTS_FILE || path.join(__dirname, 'accounts.json');
  // Login is always required: every visitor signs in or creates their own account.
  const enabled = true;

  if (production && String(env.AUTH_SECRET || '').length < 16) {
    throw new Error('AUTH_SECRET must be set (16+ random characters) in production.');
  }

  // Registered accounts: username -> { salt, hash, createdAt }
  const accounts = new Map();
  try {
    const saved = JSON.parse(fs.readFileSync(accountsFile, 'utf8'));
    for (const [name, rec] of Object.entries(saved.accounts || {})) {
      if (USERNAME_PATTERN.test(name) && rec && typeof rec.salt === 'string' && typeof rec.hash === 'string') {
        accounts.set(name, { salt: rec.salt, hash: rec.hash, createdAt: Number(rec.createdAt) || Date.now() });
      }
    }
  } catch {
    // No accounts file yet (or unreadable): start empty.
  }

  function persistAccounts() {
    fs.mkdirSync(path.dirname(accountsFile), { recursive: true });
    const tmp = `${accountsFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ accounts: Object.fromEntries(accounts) }), { mode: 0o600 });
    fs.renameSync(tmp, accountsFile);
  }

  function userExists(username) {
    return accounts.has(username) || envUsers.has(username);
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
      if (!userExists(data.u)) return null;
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
    let match = false;
    const account = accounts.get(username);
    if (account) {
      const actual = scryptHash(password, Buffer.from(account.salt, 'hex'));
      match = crypto.timingSafeEqual(actual, Buffer.from(account.hash, 'hex'));
    } else if (envUsers.has(username)) {
      match = crypto.timingSafeEqual(envUsers.get(username), sha256(password));
    } else {
      scryptHash(password, DUMMY_SALT);
    }

    if (!match) {
      keys.forEach((key) => recordFailure(key, now));
      return { ok: false, status: 401, message: 'Incorrect username or password.' };
    }

    keys.forEach((key) => failures.delete(key));
    return { ok: true, username, createdAt: account ? account.createdAt : null, ...issueToken(username, now) };
  }

  const signups = new Map();

  // Self-service sign-up. Returns { ok, status, message, token?, expiresAt?, username?, createdAt? }
  function register(usernameInput, passwordInput, ip = 'unknown', now = Date.now()) {
    if (!signupEnabled) return { ok: false, status: 403, message: 'Sign-up is disabled on this server.' };
    const username = typeof usernameInput === 'string' ? usernameInput.trim().toLowerCase() : '';
    const password = typeof passwordInput === 'string' ? passwordInput : '';

    const entry = signups.get(ip);
    if (entry && now - entry.startedAt < SIGNUP_WINDOW_MS && entry.count >= SIGNUPS_PER_IP) {
      return { ok: false, status: 429, message: 'Too many accounts created from this network. Try again later.' };
    }
    if (!USERNAME_PATTERN.test(username)) {
      return { ok: false, status: 400, message: 'Username must be 3-32 characters: letters, numbers, dot, dash or underscore.' };
    }
    if (password.length < 8 || password.length > 128) {
      return { ok: false, status: 400, message: 'Password must be 8 to 128 characters.' };
    }
    if (password.toLowerCase() === username) {
      return { ok: false, status: 400, message: 'Password cannot be the same as the username.' };
    }
    if (userExists(username)) {
      return { ok: false, status: 409, message: 'That username is already taken.' };
    }
    if (accounts.size >= maxAccounts) {
      return { ok: false, status: 503, message: 'This server has reached its account limit.' };
    }

    const salt = crypto.randomBytes(16);
    const record = { salt: salt.toString('hex'), hash: scryptHash(password, salt).toString('hex'), createdAt: now };
    accounts.set(username, record);
    try {
      persistAccounts();
    } catch (error) {
      accounts.delete(username);
      console.error('Could not save account:', error.message);
      return { ok: false, status: 500, message: 'Could not save your account. Please try again.' };
    }

    if (!entry || now - entry.startedAt >= SIGNUP_WINDOW_MS) {
      if (signups.size >= 2000) signups.delete(signups.keys().next().value);
      signups.set(ip, { startedAt: now, count: 1 });
    } else {
      entry.count += 1;
    }
    return { ok: true, status: 201, username, createdAt: record.createdAt, ...issueToken(username, now) };
  }

  function getAccount(username) {
    const account = accounts.get(username);
    if (account) return { username, createdAt: account.createdAt, type: 'registered' };
    if (envUsers.has(username)) return { username, createdAt: null, type: 'operator' };
    return null;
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

  return { enabled, signupEnabled, login, register, getAccount, verifyToken, requireLogin, userCount: () => accounts.size + envUsers.size };
}

module.exports = { createAuth, parseUsers, recoveryIdForUser };
