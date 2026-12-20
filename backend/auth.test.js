const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAuth, parseUsers, recoveryIdForUser } = require('./auth');

const env = { APP_USERS: 'Alice:pass one,bob:secret2', AUTH_SECRET: 'x'.repeat(32), ACCOUNTS_FILE: path.join(os.tmpdir(), 'nimbus-test-none.json') };

test('parseUsers reads user:pass pairs and ignores bad entries', () => {
  assert.equal(parseUsers('a:1,b:2,bad,:x,c:').size, 2);
});

test('login succeeds with correct password and token verifies', () => {
  const auth = createAuth(env);
  const result = auth.login('ALICE', 'pass one', '1.1.1.1');
  assert.equal(result.ok, true);
  assert.equal(auth.verifyToken(result.token).username, 'alice');
});

test('wrong password and unknown user are rejected identically', () => {
  const auth = createAuth(env);
  assert.equal(auth.login('alice', 'nope', '2.2.2.2').status, 401);
  assert.equal(auth.login('ghost', 'nope', '2.2.2.3').status, 401);
});

test('tampered or expired tokens are rejected', () => {
  const auth = createAuth(env);
  const { token } = auth.login('bob', 'secret2', '3.3.3.3');
  assert.equal(auth.verifyToken(token + 'x'), null);
  assert.equal(auth.verifyToken(token, Date.now() + 13 * 3600 * 1000), null);
  assert.equal(auth.verifyToken('garbage'), null);
});

test('brute force is rate limited then recovers after the window', () => {
  const auth = createAuth(env);
  for (let i = 0; i < 8; i += 1) auth.login('alice', 'bad', '4.4.4.' + i);
  assert.equal(auth.login('alice', 'pass one', '4.4.4.99').status, 429);
  assert.equal(auth.login('alice', 'pass one', '4.4.4.99', Date.now() + 16 * 60 * 1000).ok, true);
});

test('production refuses to start without an AUTH_SECRET', () => {
  assert.throws(() => createAuth({ NODE_ENV: 'production' }));
  assert.throws(() => createAuth({ NODE_ENV: 'production', AUTH_SECRET: 'short' }));
  assert.equal(createAuth({ NODE_ENV: 'production', AUTH_SECRET: 'y'.repeat(20) }, { accountsFile: tmpFile() }).enabled, true);
});

function tmpFile() {
  return path.join(os.tmpdir(), `nimbus-accounts-${process.pid}-${Math.random().toString(36).slice(2)}.json`);
}

test('users can sign up, are logged in, and can log in again', () => {
  const file = tmpFile();
  const auth = createAuth({ AUTH_SECRET: 'z'.repeat(32) }, { accountsFile: file });
  const created = auth.register('New.User', 'longpassword1', '5.5.5.5');
  assert.equal(created.ok, true);
  assert.equal(created.username, 'new.user');
  assert.equal(auth.verifyToken(created.token).username, 'new.user');
  // Password is stored hashed, never as plain text.
  assert.ok(!fs.readFileSync(file, 'utf8').includes('longpassword1'));
  // Accounts survive a server restart.
  const again = createAuth({ AUTH_SECRET: 'z'.repeat(32) }, { accountsFile: file });
  assert.equal(again.login('new.user', 'longpassword1', '5.5.5.6').ok, true);
  assert.equal(again.login('new.user', 'wrongpassword', '5.5.5.7').status, 401);
  fs.rmSync(file, { force: true });
});

test('sign-up validates input and rejects duplicates', () => {
  const auth = createAuth({ AUTH_SECRET: 'z'.repeat(32), APP_USERS: 'alice:x' }, { accountsFile: tmpFile() });
  assert.equal(auth.register('ab', 'longpassword1', '6.6.6.1').status, 400);
  assert.equal(auth.register('good.name', 'short', '6.6.6.1').status, 400);
  assert.equal(auth.register('alice', 'longpassword1', '6.6.6.1').status, 409);
  assert.equal(auth.register('good.name', 'longpassword1', '6.6.6.1').ok, true);
  assert.equal(auth.register('good.name', 'longpassword2', '6.6.6.1').status, 409);
});

test('sign-ups are rate limited per IP', () => {
  const auth = createAuth({ AUTH_SECRET: 'z'.repeat(32) }, { accountsFile: tmpFile() });
  for (let i = 0; i < 5; i += 1) assert.equal(auth.register(`user${i}name`, 'longpassword1', '7.7.7.7').ok, true);
  assert.equal(auth.register('another1', 'longpassword1', '7.7.7.7').status, 429);
});

test('recovery IDs are stable and match the backend UUID pattern', () => {
  const pattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  assert.equal(recoveryIdForUser('alice'), recoveryIdForUser('alice'));
  assert.notEqual(recoveryIdForUser('alice'), recoveryIdForUser('bob'));
  assert.match(recoveryIdForUser('alice'), pattern);
});
