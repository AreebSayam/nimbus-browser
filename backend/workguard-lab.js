'use strict';

const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { isValidCheckpointMetadata } = require('./utils');

async function atomicJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    const handle = await fs.open(temp, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(value), 'utf8');
      await handle.sync();
    } finally {
      await handle.close();
    }
    await fs.rename(temp, file);
  } finally {
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

async function selectValidCheckpoint(primaryPath, backupPath, validator) {
  for (const [file, recoveredFromBackup] of [[primaryPath, false], [backupPath, true]]) {
    try {
      const candidate = JSON.parse(await fs.readFile(file, 'utf8'));
      if (validator(candidate)) return { data: candidate, recoveredFromBackup };
    } catch {}
  }
  return null;
}

function acquireProfileLock(locks, key, owner) {
  if (locks.has(key)) return false;
  locks.set(key, owner);
  return true;
}

function releaseProfileLock(locks, key, owner) {
  if (locks.get(key) !== owner) return false;
  locks.delete(key);
  return true;
}

async function runWorkGuardLab() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'workguard-lab-'));
  const results = [];
  const record = (name, passed, detail) => results.push({ name, passed, detail });
  try {
    const validCheckpoint = {
      version: 2,
      checkpointId: crypto.randomUUID(),
      reason: 'lab',
      updatedAt: Date.now(),
      tabs: [{ id: 'tab-1', url: 'https://example.com', title: 'Example', scrollX: 0, scrollY: 420 }],
      activeTabIndex: 0,
      browserZoom: 80
    };
    const primary = path.join(root, 'checkpoint.json');
    const previous = `${primary}.previous`;

    await atomicJson(primary, validCheckpoint);
    const saved = JSON.parse(await fs.readFile(primary, 'utf8'));
    record('Checkpoint integrity', isValidCheckpointMetadata(saved, { ttlMs: 7 * 86400000, maxTabs: 8 }), 'A versioned checkpoint was written and validated.');

    await atomicJson(previous, validCheckpoint);
    await fs.writeFile(primary, '{corrupt-json', 'utf8');
    const selected = await selectValidCheckpoint(primary, previous, (candidate) => isValidCheckpointMetadata(candidate, { ttlMs: 7 * 86400000, maxTabs: 8 }));
    record('Corrupted checkpoint fallback', Boolean(selected?.data?.checkpointId && selected.recoveredFromBackup), 'The same primary/backup selector used by WorkGuard rejected invalid primary data and selected the previous valid generation.');

    const profileA = path.join(root, 'profile-a.json');
    const profileB = path.join(root, 'profile-b.json');
    await atomicJson(profileA, { cookies: [{ name: 'lab-marker', value: 'A' }], origins: [] });
    await atomicJson(profileB, { cookies: [{ name: 'lab-marker', value: 'B' }], origins: [] });
    const a = JSON.parse(await fs.readFile(profileA, 'utf8'));
    const b = JSON.parse(await fs.readFile(profileB, 'utf8'));
    record('Profile storage isolation', a.cookies[0].value === 'A' && b.cookies[0].value === 'B', 'Two isolated profile stores retained different marker values.');

    const locks = new Map();
    const key = 'recovery-identity:profile-a';
    const firstWriterAcquired = acquireProfileLock(locks, key, 'session-one');
    const secondWriterRejected = !acquireProfileLock(locks, key, 'session-two');
    const ownerProtectedRelease = !releaseProfileLock(locks, key, 'session-two');
    const ownerCanRelease = releaseProfileLock(locks, key, 'session-one');
    record('Single-writer exclusion', firstWriterAcquired && secondWriterRejected && ownerProtectedRelease && ownerCanRelease, 'The same lock acquisition/release helpers used by the backend reject competing writers and prevent non-owners from releasing the lock.');

    const stale = { ...validCheckpoint, updatedAt: Date.now() - 8 * 86400000 };
    record('Checkpoint expiry validation', !isValidCheckpointMetadata(stale, { ttlMs: 7 * 86400000, maxTabs: 8 }), 'A checkpoint older than the seven-day retention window is rejected.');

    const passed = results.filter((item) => item.passed).length;
    return {
      id: crypto.randomUUID(),
      ranAt: new Date().toISOString(),
      environment: 'isolated-local-simulation',
      passed,
      total: results.length,
      passRate: Math.round((passed / results.length) * 100),
      status: passed === results.length ? 'passed' : 'failed',
      results
    };
  } finally {
    await fs.rm(root, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = { runWorkGuardLab, selectValidCheckpoint, acquireProfileLock, releaseProfileLock };
