const test = require('node:test');
const assert = require('node:assert/strict');
const { createAuth, parseUsers, recoveryIdForUser } = require('./auth');

const env = { APP_USERS: 'Alice:pass one,bob:secret2', AUTH_SECRET: 'x'.repeat(32) };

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

test('production refuses to start without users or secret', () => {
  assert.throws(() => createAuth({ NODE_ENV: 'production' }));
  assert.throws(() => createAuth({ NODE_ENV: 'production', APP_USERS: 'a:b' }));
  assert.equal(createAuth({}).enabled, false);
});

test('recovery IDs are stable and match the backend UUID pattern', () => {
  const pattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
  assert.equal(recoveryIdForUser('alice'), recoveryIdForUser('alice'));
  assert.notEqual(recoveryIdForUser('alice'), recoveryIdForUser('bob'));
  assert.match(recoveryIdForUser('alice'), pattern);
});
