
const crypto = require('node:crypto');

const {
  getContentType,
  allowedDownloadId,
  isValidRecoveryId,
  isSafePublicUrl,
  isValidCheckpointMetadata,
  normalizeTabIslands
} = require('./utils');
const fs = require('node:fs/promises');
const path = require('node:path');

const config = require('./config');
const express = require('express');
const http = require('node:http');
const { Server } = require('socket.io');
const { chromium } = require('playwright');
const { runWorkGuardLab, selectValidCheckpoint, acquireProfileLock, releaseProfileLock } = require('./workguard-lab');
const { MAX_WORKSPACES, validateSnapshot, validateWorkspaceName, createWorkspace, appendVersion } = require('./workspaces');
const { createAuth } = require('./auth');
const auth = createAuth();

const app = express();
const httpServer = http.createServer(app);

const PORT = config.PORT;
const SESSION_TTL_MS = config.SESSION_TTL_MS;
const IDLE_TIMEOUT_MS = config.IDLE_TIMEOUT_MS;
const MAX_SESSIONS = config.MAX_SESSIONS;
const MAX_TABS_PER_SESSION = config.MAX_TABS_PER_SESSION;

const DOWNLOADS_DIR = path.join(__dirname, 'downloads');
const CHECKPOINTS_DIR = path.join(__dirname, 'checkpoints');
const PROFILES_DIR = path.join(__dirname, 'profiles');
const MAX_PROFILES_PER_OWNER = 8;
const CHECKPOINT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const allowedOrigins = new Set([config.FRONTEND_ORIGIN]);

// Each token maps to its own isolated browser session.
const sessions = new Map();
// One live writer per recovery identity + profile prevents cross-session checkpoint races.
const profileSessionLocks = new Map();
const workGuardHistoryQueues = new Map();

let browser = null;
let isShuttingDown = false;
let pendingSessions = 0;
let browserRestartPromise = null;

// Lightweight per-IP protection for automatic guest-session creation.
// Production deployments should also enable provider-level rate limiting.
const sessionCreationAttempts = new Map();
const SESSION_RATE_WINDOW_MS = 60 * 1000;
const SESSION_RATE_MAX = 5;

function checkSessionCreationRate(req, res) {
  const now = Date.now();
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const current = sessionCreationAttempts.get(key);

  if (!current || now - current.startedAt >= SESSION_RATE_WINDOW_MS) {
    // Keep the in-memory limiter bounded even if requests arrive from many
    // distinct source addresses. Expired entries are discarded first; if the
    // map is still full, evict the oldest entry before adding this one.
    if (sessionCreationAttempts.size >= 1000) {
      for (const [ip, entry] of sessionCreationAttempts) {
        if (now - entry.startedAt >= SESSION_RATE_WINDOW_MS) {
          sessionCreationAttempts.delete(ip);
        }
      }
      while (sessionCreationAttempts.size >= 1000) {
        const oldestKey = sessionCreationAttempts.keys().next().value;
        if (oldestKey === undefined) break;
        sessionCreationAttempts.delete(oldestKey);
      }
    }
    sessionCreationAttempts.set(key, { startedAt: now, count: 1 });
    return true;
  }

  if (current.count >= SESSION_RATE_MAX) {
    res.setHeader('Retry-After', String(Math.ceil(
      (SESSION_RATE_WINDOW_MS - (now - current.startedAt)) / 1000
    )));
    res.status(429).json({
      message: 'Too many browser sessions were requested. Please wait a minute and try again.'
    });
    return false;
  }

  current.count += 1;
  return true;
}


app.use((req, res, next) => {
  // Baseline response hardening for API and download responses.
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');

  const origin = req.headers.origin;

  if (origin && !allowedOrigins.has(origin)) {
    return res.status(403).json({ message: 'Origin is not allowed.' });
  }

  if (origin && allowedOrigins.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, POST, PUT, PATCH, DELETE, OPTIONS'
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization'
    );
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }

  next();
});

app.use(express.json({ limit: '64kb' }));



function getSessionFromRequest(req) {
  const authHeader = req.headers.authorization || '';

  const token = authHeader.startsWith('Bearer ')
    ? authHeader.slice(7).trim()
    : '';

  if (!token) return null;

  const session = sessions.get(token);

  if (
    !session ||
    session.expiresAt <= Date.now() ||
    session.isClosing
  ) {
    return null;
  }

  session.lastActivityAt = Date.now();

  return session;
}

function requireHttpSession(req, res, next) {
  const session = getSessionFromRequest(req);

  if (!session) {
    return res.status(401).json({
      message: 'Your browser session expired. Refresh Opera and try again.'
    });
  }

  req.browserSession = session;
  next();
}

function getActiveTab(session) {
  const tab = session.tabs.get(session.activeTabId);

  if (!tab || tab.page.isClosed()) {
    return null;
  }

  return tab;
}

function getSessionDownloadDirectory(session) {
  // Download files belong to a browser profile, not to a transient session.
  return path.join(DOWNLOADS_DIR, `${session.recoveryId}-${session.profileId}`);
}



async function findDownloadedFile(session, id) {
  if (!allowedDownloadId.test(id)) {
    return null;
  }

  const directory = getSessionDownloadDirectory(session);

  await fs.mkdir(directory, { recursive: true });

  const files = await fs.readdir(directory);
  const matchedName = files.find((name) => name.startsWith(`${id}-`));

  if (!matchedName) return null;

  const filePath = path.join(directory, matchedName);
  const stat = await fs.stat(filePath).catch(() => null);

  if (!stat || !stat.isFile()) return null;

  return {
    fileName: matchedName.slice(id.length + 1),
    filePath
  };
}


function safeProfileId(profileId) {
  return typeof profileId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(profileId);
}

function profileStorePath(recoveryId) {
  return path.join(PROFILES_DIR, `${recoveryId}.json`);
}

function profileStoragePath(recoveryId, profileId) {
  return path.join(PROFILES_DIR, `${recoveryId}-${profileId}.storage.json`);
}

function checkpointPath(recoveryId, profileId = 'default') {
  return path.join(CHECKPOINTS_DIR, `${recoveryId}-${profileId}.json`);
}

function recoveryLockKey(recoveryId, profileId) {
  return `${recoveryId}:${profileId}`;
}

function workspaceStorePath(recoveryId, profileId) {
  return path.join(PROFILES_DIR, `${recoveryId}-${profileId}.workspaces.json`);
}

function recoveryHistoryPath(recoveryId, profileId) {
  return path.join(CHECKPOINTS_DIR, `${recoveryId}-${profileId}.history.json`);
}

async function recordWorkGuardEvent(recoveryId, profileId, event) {
  const key = recoveryLockKey(recoveryId, profileId);
  const previous = workGuardHistoryQueues.get(key) || Promise.resolve();
  const write = previous.catch(() => {}).then(async () => {
    const file = recoveryHistoryPath(recoveryId, profileId);
    let history = [];
    try {
      const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
      if (Array.isArray(parsed)) history = parsed.filter((item) => item && typeof item.at === 'number');
    } catch {}
    history.push({ id: crypto.randomUUID(), at: Date.now(), ...event });
    await writePrivateJson(file, history.slice(-50));
  });
  workGuardHistoryQueues.set(key, write);
  try {
    await write;
  } catch (error) {
    console.warn('WorkGuard history could not be persisted:', error.message);
  } finally {
    if (workGuardHistoryQueues.get(key) === write) workGuardHistoryQueues.delete(key);
  }
}

async function writePrivateJson(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${crypto.randomUUID()}.tmp`;
  let handle;
  try {
    handle = await fs.open(temp, 'w', 0o600);
    await handle.writeFile(JSON.stringify(value), 'utf8');
    await handle.sync();
    await handle.close();
    handle = null;
    await fs.rename(temp, file);
  } finally {
    if (handle) await handle.close().catch(() => {});
    await fs.rm(temp, { force: true }).catch(() => {});
  }
}

async function getOrCreateProfiles(recoveryId) {
  await fs.mkdir(PROFILES_DIR, { recursive: true, mode: 0o700 });
  const file = profileStorePath(recoveryId);
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (Array.isArray(parsed.profiles) && parsed.profiles.length) {
      const validProfiles = parsed.profiles
        .filter((item) => safeProfileId(item.id) && typeof item.name === 'string' && item.name.trim())
        .slice(0, MAX_PROFILES_PER_OWNER);
      if (validProfiles.length) return validProfiles;
    }
  } catch {}
  const personal = { id: crypto.randomUUID(), name: 'Personal', color: '#6d5dfc', createdAt: Date.now(), updatedAt: Date.now(), isDefault: true };
  await writePrivateJson(file, { version: 1, profiles: [personal] });
  return [personal];
}

async function saveProfiles(recoveryId, profiles) {
  await writePrivateJson(profileStorePath(recoveryId), { version: 1, profiles });
}

async function persistProfileStorage(session) {
  if (!session?.context) return;
  if (session.profileStorageWrite) {
    session.profileStorageDirty = true;
    return session.profileStorageWrite;
  }
  const write = (async () => {
    do {
      session.profileStorageDirty = false;
      const state = await session.context.storageState({ indexedDB: true });
      const file = profileStoragePath(session.recoveryId, session.profileId);
      const backup = `${file}.previous`;
      try {
        const existing = JSON.parse(await fs.readFile(file, 'utf8'));
        if (Array.isArray(existing.cookies) && Array.isArray(existing.origins)) {
          const backupTemp = `${backup}.${crypto.randomUUID()}.tmp`;
          try {
            await fs.copyFile(file, backupTemp);
            await fs.rename(backupTemp, backup);
          } finally {
            await fs.rm(backupTemp, { force: true }).catch(() => {});
          }
        }
      } catch {}
      await writePrivateJson(file, state);
      session.lastProfileStorageAt = Date.now();
    } while (session.profileStorageDirty);
  })();
  session.profileStorageWrite = write;
  try { await write; } finally {
    if (session.profileStorageWrite === write) session.profileStorageWrite = null;
  }
}

async function readCheckpointFile(file) {
  try {
    const data = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!isValidCheckpointMetadata(data, {
      ttlMs: CHECKPOINT_TTL_MS,
      maxTabs: MAX_TABS_PER_SESSION
    })) return null;
    return data;
  } catch {
    return null;
  }
}

async function saveCheckpoint(session, reason = 'periodic') {
  if (!session?.recoveryId || session.isClosing) return null;
  if (session.checkpointWrite) {
    session.checkpointDirty = true;
    return session.checkpointWrite;
  }

  session.checkpointStatus = 'saving';
  const write = (async () => {
    let savedResult = null;
    do {
      session.checkpointDirty = false;
      session.checkpointAttempts = (session.checkpointAttempts || 0) + 1;
      const tabs = [];
      for (const [id, tab] of session.tabs) {
        try {
          if (tab.page.isClosed()) continue;
          const url = tab.page.url();
          if (url === 'about:blank' || await isSafePublicUrl(url)) {
            const position = await tab.page.evaluate(() => ({
              x: Math.max(0, Math.min(10_000_000, window.scrollX || 0)),
              y: Math.max(0, Math.min(10_000_000, window.scrollY || 0))
            })).catch(() => ({ x: 0, y: 0 }));
            tabs.push({
              id,
              url,
              title: (await tab.page.title().catch(() => 'New Tab')) || 'New Tab',
              scrollX: position.x,
              scrollY: position.y
            });
          }
        } catch {}
      }

      const safeTabs = tabs.slice(0, MAX_TABS_PER_SESSION).map((tab) => ({
        id: String(tab.id).slice(0, 80),
        url: String(tab.url).slice(0, 4096),
        title: String(tab.title || 'New Tab').slice(0, 300),
        scrollX: Math.max(0, Math.min(10_000_000, Number(tab.scrollX) || 0)),
        scrollY: Math.max(0, Math.min(10_000_000, Number(tab.scrollY) || 0))
      }));

      // Never replace a valid recovery point with an empty/incomplete snapshot.
      if (!safeTabs.length) {
        session.checkpointSkipped = (session.checkpointSkipped || 0) + 1;
        session.checkpointStatus = 'warning';
        session.checkpointMessage = 'No recoverable tabs were available; the previous checkpoint was kept.';
        emitToSession(session, 'workguard:status', {
          status: session.checkpointStatus,
          lastCheckpointAt: session.lastCheckpointAt || null,
          message: session.checkpointMessage,
          retentionDays: 7
        });
        return savedResult;
      }

      const activeTabIndex = Math.max(0, safeTabs.findIndex((tab) => tab.id === session.activeTabId));
      const checkpoint = {
        version: 2,
        checkpointId: crypto.randomUUID(),
        reason: String(reason).slice(0, 40),
        updatedAt: Date.now(),
        tabs: safeTabs,
        tabIslands: normalizeTabIslands(session.tabIslands, safeTabs.map((tab) => tab.id), MAX_TABS_PER_SESSION),
        activeTabIndex,
        browserZoom: Math.max(30, Math.min(200, Number(session.browserZoom) || 80))
      };
      const file = checkpointPath(session.recoveryId, session.profileId || 'default');
      const backup = `${file}.previous`;
      const temp = `${file}.${crypto.randomUUID()}.tmp`;
      const existing = await readCheckpointFile(file);
      let handle;
      try {
        await fs.mkdir(CHECKPOINTS_DIR, { recursive: true, mode: 0o700 });
        if (existing) {
          const backupTemp = `${backup}.${crypto.randomUUID()}.tmp`;
          try {
            await fs.copyFile(file, backupTemp);
            await fs.rename(backupTemp, backup);
          } finally {
            await fs.rm(backupTemp, { force: true }).catch(() => {});
          }
        }
        handle = await fs.open(temp, 'w', 0o600);
        await handle.writeFile(JSON.stringify(checkpoint), 'utf8');
        await handle.sync();
        await handle.close();
        handle = null;
        await fs.rename(temp, file);
        // Best-effort directory sync makes the rename durable on filesystems that support it.
        const directory = await fs.open(CHECKPOINTS_DIR, 'r').catch(() => null);
        if (directory) {
          await directory.sync().catch(() => {});
          await directory.close().catch(() => {});
        }
      } finally {
        if (handle) await handle.close().catch(() => {});
        await fs.rm(temp, { force: true }).catch(() => {});
      }
      session.checkpointSuccesses = (session.checkpointSuccesses || 0) + 1;
      session.checkpointStatus = 'saved';
      session.checkpointMessage = '';
      session.lastCheckpointAt = checkpoint.updatedAt;
      session.lastCheckpointId = checkpoint.checkpointId;
      session.lastCheckpointReason = checkpoint.reason;
      savedResult = { savedAt: checkpoint.updatedAt, checkpointId: checkpoint.checkpointId };
      if (reason !== 'periodic') {
        await recordWorkGuardEvent(session.recoveryId, session.profileId, { type: 'checkpoint', reason, checkpointId: checkpoint.checkpointId, tabCount: safeTabs.length, status: 'saved' });
      }
      emitToSession(session, 'workguard:status', {
        status: session.checkpointStatus,
        lastCheckpointAt: session.lastCheckpointAt,
        lastCheckpointReason: session.lastCheckpointReason,
        message: '',
        retentionDays: 7
      });
    } while (session.checkpointDirty && !session.isClosing);
    return savedResult;
  })();

  session.checkpointWrite = write;
  try {
    return await write;
  } catch (error) {
    session.checkpointFailures = (session.checkpointFailures || 0) + 1;
    await recordWorkGuardEvent(session.recoveryId, session.profileId, { type: 'checkpoint', reason, status: 'failed', error: 'Checkpoint write failed' });
    session.checkpointStatus = 'error';
    session.checkpointMessage = 'The latest recovery checkpoint could not be saved.';
    emitToSession(session, 'workguard:status', {
      status: session.checkpointStatus,
      lastCheckpointAt: session.lastCheckpointAt || null,
      message: session.checkpointMessage,
      retentionDays: 7
    });
    throw error;
  } finally {
    if (session.checkpointWrite === write) session.checkpointWrite = null;
  }
}

async function readCheckpoint(recoveryId, profileId = 'default') {
  if (!isValidRecoveryId(recoveryId)) return null;
  const file = checkpointPath(recoveryId, profileId);
  const selected = await selectValidCheckpoint(file, `${file}.previous`, (candidate) => isValidCheckpointMetadata(candidate, { ttlMs: CHECKPOINT_TTL_MS, maxTabs: MAX_TABS_PER_SESSION }));
  const data = selected?.data || null;
  const recoveredFromBackup = Boolean(selected?.recoveredFromBackup);
  if (!data) {
    await fs.rm(file, { force: true }).catch(() => {});
    await fs.rm(`${file}.previous`, { force: true }).catch(() => {});
    return null;
  }

  const tabs = [];
  let activeTabIndex = 0;
  for (let index = 0; index < data.tabs.length; index += 1) {
    const item = data.tabs[index];
    if (typeof item?.url !== 'string') continue;
    if (item.url === 'about:blank' || await isSafePublicUrl(item.url)) {
      if (index === data.activeTabIndex) activeTabIndex = tabs.length;
      tabs.push({
        id: typeof item.id === 'string' && /^tab-\d{1,8}$/.test(item.id) ? item.id : undefined,
        url: item.url,
        title: String(item.title || 'New Tab').slice(0, 300),
        scrollX: Math.max(0, Number(item.scrollX) || 0),
        scrollY: Math.max(0, Number(item.scrollY) || 0)
      });
    }
  }
  if (!tabs.length) return null;
  return {
    tabs,
    tabIslands: normalizeTabIslands(data.tabIslands, tabs.map((tab) => tab.id), MAX_TABS_PER_SESSION),
    activeTabIndex: Math.min(activeTabIndex, tabs.length - 1),
    browserZoom: Number.isInteger(data.browserZoom) ? data.browserZoom : 80,
    updatedAt: data.updatedAt,
    checkpointId: data.checkpointId || null,
    reason: data.reason || 'legacy',
    recoveredFromBackup
  };
}

// Browser profiles are scoped to the private recovery identity and active session.
app.get('/api/profiles', requireHttpSession, async (req, res) => {
  try {
    const profiles = await getOrCreateProfiles(req.browserSession.recoveryId);
    res.setHeader('Cache-Control', 'no-store');
    return res.json({ profiles, activeProfileId: req.browserSession.profileId });
  } catch (error) {
    console.error('Profile list failed:', error.message);
    return res.status(500).json({ message: 'Unable to load browser profiles.' });
  }
});

app.post('/api/profiles', requireHttpSession, async (req, res) => {
  try {
    const profiles = await getOrCreateProfiles(req.browserSession.recoveryId);
    if (profiles.length >= MAX_PROFILES_PER_OWNER) return res.status(409).json({ message: `You can create up to ${MAX_PROFILES_PER_OWNER} profiles.` });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : '';
    const color = typeof req.body?.color === 'string' && /^#[0-9a-f]{6}$/i.test(req.body.color) ? req.body.color : '#6d5dfc';
    if (!name) return res.status(400).json({ message: 'Profile name is required.' });
    if (profiles.some((item) => item.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ message: 'A profile with that name already exists.' });
    const profile = { id: crypto.randomUUID(), name, color, createdAt: Date.now(), updatedAt: Date.now(), isDefault: false };
    const updated = [...profiles, profile];
    await saveProfiles(req.browserSession.recoveryId, updated);
    return res.status(201).json({ profile, profiles: updated });
  } catch (error) {
    console.error('Profile create failed:', error.message);
    return res.status(500).json({ message: 'Unable to create browser profile.' });
  }
});

app.patch('/api/profiles/:id', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id)) return res.status(400).json({ message: 'Invalid profile.' });
    const profiles = await getOrCreateProfiles(req.browserSession.recoveryId);
    const existing = profiles.find((item) => item.id === req.params.id);
    if (!existing) return res.status(404).json({ message: 'Profile not found.' });
    const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 32) : existing.name;
    const color = typeof req.body?.color === 'string' && /^#[0-9a-f]{6}$/i.test(req.body.color) ? req.body.color : existing.color;
    if (!name) return res.status(400).json({ message: 'Profile name cannot be empty.' });
    if (profiles.some((item) => item.id !== existing.id && item.name.toLowerCase() === name.toLowerCase())) return res.status(409).json({ message: 'A profile with that name already exists.' });
    const updated = profiles.map((item) => item.id === existing.id ? { ...item, name, color, updatedAt: Date.now() } : item);
    await saveProfiles(req.browserSession.recoveryId, updated);
    return res.json({ profile: updated.find((item) => item.id === existing.id), profiles: updated });
  } catch (error) {
    console.error('Profile update failed:', error.message);
    return res.status(500).json({ message: 'Unable to update browser profile.' });
  }
});

app.delete('/api/profiles/:id', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id)) return res.status(400).json({ message: 'Invalid profile.' });
    if (req.params.id === req.browserSession.profileId) return res.status(409).json({ message: 'Switch to another profile before deleting this one.' });
    const profiles = await getOrCreateProfiles(req.browserSession.recoveryId);
    const existing = profiles.find((item) => item.id === req.params.id);
    if (!existing) return res.status(404).json({ message: 'Profile not found.' });
    if (existing.isDefault) return res.status(409).json({ message: 'The primary Personal profile cannot be deleted.' });
    if (profileSessionLocks.has(recoveryLockKey(req.browserSession.recoveryId, existing.id))) {
      return res.status(409).json({ message: 'This profile is currently active in another browser session and cannot be deleted yet.' });
    }
    if (profiles.length <= 1) return res.status(409).json({ message: 'At least one profile must remain.' });
    const updated = profiles.filter((item) => item.id !== existing.id);
    await saveProfiles(req.browserSession.recoveryId, updated);
    await fs.rm(profileStoragePath(req.browserSession.recoveryId, existing.id), { force: true }).catch(() => {});
    await fs.rm(`${profileStoragePath(req.browserSession.recoveryId, existing.id)}.previous`, { force: true }).catch(() => {});
    await fs.rm(checkpointPath(req.browserSession.recoveryId, existing.id), { force: true }).catch(() => {});
    await fs.rm(`${checkpointPath(req.browserSession.recoveryId, existing.id)}.previous`, { force: true }).catch(() => {});
    await fs.rm(recoveryHistoryPath(req.browserSession.recoveryId, existing.id), { force: true }).catch(() => {});
    await fs.rm(path.join(DOWNLOADS_DIR, `${req.browserSession.recoveryId}-${existing.id}`), { recursive: true, force: true }).catch(() => {});
    await fs.rm(workspaceStorePath(req.browserSession.recoveryId, existing.id), { force: true }).catch(() => {});
    return res.json({ profiles: updated });
  } catch (error) {
    console.error('Profile delete failed:', error.message);
    return res.status(500).json({ message: 'Unable to delete browser profile.' });
  }
});

// Named WorkGuard workspaces are stored per recovery identity and browser profile.
async function readWorkspaces(session) {
  const file = workspaceStorePath(session.recoveryId, session.profileId);
  try {
    const parsed = JSON.parse(await fs.readFile(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string' && Array.isArray(item.versions) && item.versions.length > 0).slice(0, MAX_WORKSPACES);
  } catch { return []; }
}

async function writeWorkspaces(session, workspaces) {
  await writePrivateJson(workspaceStorePath(session.recoveryId, session.profileId), workspaces);
}

app.get('/api/workspaces', requireHttpSession, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { return res.json({ workspaces: await readWorkspaces(req.browserSession) }); }
  catch { return res.status(500).json({ message: 'Unable to load saved workspaces.' }); }
});

app.post('/api/workspaces', requireHttpSession, async (req, res) => {
  try {
    const nameResult = validateWorkspaceName(req.body?.name);
    if (!nameResult.ok) return res.status(400).json({ message: nameResult.error });
    const snapshotResult = validateSnapshot(req.body?.snapshot);
    if (!snapshotResult.ok) return res.status(400).json({ message: snapshotResult.error });
    const workspaces = await readWorkspaces(req.browserSession);
    if (workspaces.length >= MAX_WORKSPACES) return res.status(409).json({ message: `You can save up to ${MAX_WORKSPACES} named workspaces per profile.` });
    if (workspaces.some((item) => item.name.toLowerCase() === nameResult.name.toLowerCase())) return res.status(409).json({ message: 'A workspace with that name already exists.' });
    const workspace = createWorkspace(nameResult.name, snapshotResult.snapshot);
    await writeWorkspaces(req.browserSession, [...workspaces, workspace]);
    return res.status(201).json({ workspace });
  } catch (error) { console.error('Workspace save failed:', error.message); return res.status(500).json({ message: 'Unable to save workspace.' }); }
});

app.patch('/api/workspaces/:id', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id)) return res.status(400).json({ message: 'Invalid workspace identifier.' });
    const workspaces = await readWorkspaces(req.browserSession);
    const index = workspaces.findIndex((item) => item.id === req.params.id);
    if (index < 0) return res.status(404).json({ message: 'Workspace not found.' });
    const updated = { ...workspaces[index] };
    if (req.body?.name !== undefined) {
      const nameResult = validateWorkspaceName(req.body.name);
      if (!nameResult.ok) return res.status(400).json({ message: nameResult.error });
      if (workspaces.some((item) => item.id !== updated.id && item.name.toLowerCase() === nameResult.name.toLowerCase())) return res.status(409).json({ message: 'A workspace with that name already exists.' });
      updated.name = nameResult.name;
    }
    if (req.body?.snapshot !== undefined) {
      const snapshotResult = validateSnapshot(req.body.snapshot);
      if (!snapshotResult.ok) return res.status(400).json({ message: snapshotResult.error });
      const versioned = appendVersion(updated, snapshotResult.snapshot);
      updated.versions = versioned.versions;
      updated.updatedAt = versioned.updatedAt;
    }
    workspaces[index] = updated;
    await writeWorkspaces(req.browserSession, workspaces);
    return res.json({ workspace: updated });
  } catch (error) { console.error('Workspace update failed:', error.message); return res.status(500).json({ message: 'Unable to update workspace.' }); }
});

app.post('/api/workspaces/:id/duplicate', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id)) return res.status(400).json({ message: 'Invalid workspace identifier.' });
    const workspaces = await readWorkspaces(req.browserSession);
    const source = workspaces.find((item) => item.id === req.params.id);
    if (!source) return res.status(404).json({ message: 'Workspace not found.' });
    if (workspaces.length >= MAX_WORKSPACES) return res.status(409).json({ message: `You can save up to ${MAX_WORKSPACES} named workspaces per profile.` });
    const baseName = `${source.name} copy`.slice(0, 48);
    let name = baseName; let suffix = 2;
    while (workspaces.some((item) => item.name.toLowerCase() === name.toLowerCase())) name = `${baseName.slice(0, 44)} ${suffix++}`;
    const latest = source.versions[source.versions.length - 1];
    const duplicate = createWorkspace(name, latest.snapshot);
    await writeWorkspaces(req.browserSession, [...workspaces, duplicate]);
    return res.status(201).json({ workspace: duplicate });
  } catch (error) { console.error('Workspace duplicate failed:', error.message); return res.status(500).json({ message: 'Unable to duplicate workspace.' }); }
});

app.post('/api/workspaces/import', requireHttpSession, async (req, res) => {
  try {
    const nameResult = validateWorkspaceName(req.body?.name);
    if (!nameResult.ok) return res.status(400).json({ message: nameResult.error });
    const snapshotResult = validateSnapshot(req.body?.snapshot);
    if (!snapshotResult.ok) return res.status(400).json({ message: snapshotResult.error });
    const workspaces = await readWorkspaces(req.browserSession);
    if (workspaces.length >= MAX_WORKSPACES) return res.status(409).json({ message: `You can save up to ${MAX_WORKSPACES} named workspaces per profile.` });
    let name = nameResult.name; let suffix = 2;
    while (workspaces.some((item) => item.name.toLowerCase() === name.toLowerCase())) name = `${nameResult.name.slice(0, 44)} ${suffix++}`;
    const workspace = createWorkspace(name, snapshotResult.snapshot);
    await writeWorkspaces(req.browserSession, [...workspaces, workspace]);
    return res.status(201).json({ workspace });
  } catch (error) { console.error('Workspace import failed:', error.message); return res.status(500).json({ message: 'Unable to import workspace.' }); }
});

app.post('/api/workspaces/:id/restore-version', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id) || typeof req.body?.versionId !== 'string') return res.status(400).json({ message: 'Invalid workspace version.' });
    const workspaces = await readWorkspaces(req.browserSession);
    const workspace = workspaces.find((item) => item.id === req.params.id);
    const version = workspace?.versions.find((item) => item.id === req.body.versionId);
    if (!version) return res.status(404).json({ message: 'Workspace version not found.' });
    const restored = appendVersion(workspace, version.snapshot);
    const index = workspaces.findIndex((item) => item.id === workspace.id);
    workspaces[index] = restored;
    await writeWorkspaces(req.browserSession, workspaces);
    return res.json({ snapshot: version.snapshot, versionId: restored.versions[restored.versions.length - 1].id, createdAt: restored.updatedAt, workspace: restored });
  } catch { return res.status(500).json({ message: 'Unable to restore workspace version.' }); }
});

app.delete('/api/workspaces/:id', requireHttpSession, async (req, res) => {
  try {
    if (!safeProfileId(req.params.id)) return res.status(400).json({ message: 'Invalid workspace identifier.' });
    const workspaces = await readWorkspaces(req.browserSession);
    const updated = workspaces.filter((item) => item.id !== req.params.id);
    if (updated.length === workspaces.length) return res.status(404).json({ message: 'Workspace not found.' });
    await writeWorkspaces(req.browserSession, updated);
    return res.json({ workspaces: updated });
  } catch { return res.status(500).json({ message: 'Unable to delete workspace.' }); }
});

// WorkGuard reliability report: scoped to the authenticated recovery identity/profile.
app.get('/api/workguard/report', requireHttpSession, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const session = req.browserSession;
    const checkpoint = await readCheckpoint(session.recoveryId, session.profileId);
    const historyFile = recoveryHistoryPath(session.recoveryId, session.profileId);
    let history = [];
    try {
      const parsed = JSON.parse(await fs.readFile(historyFile, 'utf8'));
      if (Array.isArray(parsed)) history = parsed.filter((item) => item && typeof item.at === 'number').slice(-50).reverse();
    } catch {}
    const profileStorage = profileStoragePath(session.recoveryId, session.profileId);
    const storageStat = await fs.stat(profileStorage).catch(() => null);
    const profiles = await getOrCreateProfiles(session.recoveryId);
    const checkpointAgeMs = checkpoint ? Math.max(0, Date.now() - checkpoint.updatedAt) : null;
    const successfulCheckpoints = history.filter((item) => item.type === 'checkpoint' && item.status === 'saved').length;
    const failedCheckpoints = history.filter((item) => item.type === 'checkpoint' && item.status === 'failed').length;
    return res.json({
      generatedAt: new Date().toISOString(),
      service: { backend: 'alive', chromium: browser?.isConnected() ? 'connected' : 'unavailable', uptimeSeconds: Math.floor(process.uptime()) },
      session: { active: !session.isClosing, activeSessions: sessions.size, maxSessions: MAX_SESSIONS, profileId: session.profileId, profileName: profiles.find((item) => item.id === session.profileId)?.name || 'Unknown', ageSeconds: Math.max(0, Math.floor((Date.now() - (session.createdAt || session.lastActivityAt)) / 1000)), expiresAt: session.expiresAt },
      checkpoint: checkpoint ? { id: checkpoint.checkpointId, savedAt: checkpoint.updatedAt, ageMs: checkpointAgeMs, tabCount: checkpoint.tabs.length, tabIslandCount: checkpoint.tabIslands?.length || 0, activeTabIndex: checkpoint.activeTabIndex, browserZoom: checkpoint.browserZoom, recoveredFromBackup: checkpoint.recoveredFromBackup } : null,
      profileStorage: { available: Boolean(storageStat), bytes: storageStat?.size || 0, modifiedAt: storageStat?.mtimeMs || null },
      metrics: { recordedCheckpointEvents: successfulCheckpoints + failedCheckpoints, successfulCheckpoints, failedCheckpoints, recordedRecoveryEvents: history.filter((item) => item.type === 'recovery').length, labRuns: history.filter((item) => item.type === 'lab').length, labChecksPassed: history.filter((item) => item.type === 'lab').reduce((sum, item) => sum + (Number(item.passed) || 0), 0), labChecksTotal: history.filter((item) => item.type === 'lab').reduce((sum, item) => sum + (Number(item.total) || 0), 0), liveSessionCheckpointAttempts: session.checkpointAttempts || 0, liveSessionCheckpointSuccesses: session.checkpointSuccesses || 0, liveSessionCheckpointFailures: session.checkpointFailures || 0, liveSessionCheckpointSkipped: session.checkpointSkipped || 0, liveCheckpointSuccessRate: (session.checkpointSuccesses || 0) + (session.checkpointFailures || 0) > 0 ? Math.round((session.checkpointSuccesses || 0) / ((session.checkpointSuccesses || 0) + (session.checkpointFailures || 0)) * 100) : null },
      resources: { backendRssBytes: process.memoryUsage().rss, backendHeapUsedBytes: process.memoryUsage().heapUsed, backendHeapTotalBytes: process.memoryUsage().heapTotal, cpuUserMicros: process.cpuUsage().user, cpuSystemMicros: process.cpuUsage().system },
      securityChecks: { sessionTokenRequired: typeof requireHttpSession === 'function', frontendOriginAllowlist: allowedOrigins.size > 0, applicationUrlValidation: typeof isSafePublicUrl === 'function', infrastructureEgressEnforcement: false, realUserIdentityAuthentication: auth.enabled, singleProcessProfileWriterLock: profileSessionLocks instanceof Map, distributedSessionCoordination: false, validatedDownloadIdentifiers: allowedDownloadId instanceof RegExp, posixPrivateFileMode: process.platform !== 'win32' },
      history
    });
  } catch (error) {
    console.error('WorkGuard report failed:', error.message);
    return res.status(500).json({ message: 'WorkGuard report is temporarily unavailable.' });
  }
});

// Recovery Lab runs non-destructive simulations in an isolated temporary directory.
// It never kills Chromium, modifies a real profile, or visits an external website.
app.post('/api/workguard/lab/run', requireHttpSession, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const report = await runWorkGuardLab();
    await recordWorkGuardEvent(req.browserSession.recoveryId, req.browserSession.profileId, { type: 'lab', reason: 'recovery-lab', status: report.status, passed: report.passed, total: report.total, labId: report.id });
    return res.json(report);
  } catch (error) {
    console.error('WorkGuard Recovery Lab failed:', error.message);
    return res.status(500).json({ message: 'Recovery Lab could not complete its isolated tests.' });
  }
});

// Health checks: liveness confirms the process is running; readiness confirms
// that the remote Chromium engine is available to accept browser sessions.
function requireAllowedBrowserOrigin(req, res, next) {
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !allowedOrigins.has(origin)) {
    return res.status(403).json({ message: 'A valid frontend origin is required.' });
  }
  next();
}

app.get('/health/live', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.status(isShuttingDown ? 503 : 200).json({
    status: isShuttingDown ? 'shutting-down' : 'alive',
    service: 'opera-browser-backend',
    timestamp: new Date().toISOString()
  });
});

app.get(['/health', '/health/ready'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const browserReady = Boolean(browser && browser.isConnected());
  const ready = !isShuttingDown && browserReady;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'not-ready',
    service: 'opera-browser-backend',
    browser: browserReady ? 'connected' : 'unavailable',
    activeSessions: sessions.size,
    pendingSessions,
    maximumSessions: MAX_SESSIONS,
    timestamp: new Date().toISOString()
  });
});

// Username/password login. Returns a signed login token used to open a browser session.
app.get('/auth/config', requireAllowedBrowserOrigin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ loginRequired: auth.enabled });
});

app.post('/auth/login', requireAllowedBrowserOrigin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!auth.enabled) return res.json({ loginRequired: false });
  const result = auth.login(req.body?.username, req.body?.password, req.ip || req.socket.remoteAddress || 'unknown');
  if (!result.ok) {
    if (result.status === 429) res.setHeader('Retry-After', '900');
    return res.status(result.status).json({ message: result.message });
  }
  return res.json({ loginToken: result.token, expiresAt: result.expiresAt, username: result.username });
});

// Create a separate browser context for each authenticated user.
app.post('/auth/session', requireAllowedBrowserOrigin, auth.requireLogin, async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!checkSessionCreationRate(req, res)) return;

 let newContext = null;
let newSession = null;
let reservedSlot = false;

  try {
    if (isShuttingDown || !browser || !browser.isConnected()) {
      if (!isShuttingDown && !browserRestartPromise) {
        restartBrowser().catch((error) => console.error('Chromium restart scheduling failed:', error.message));
      }
      return res.status(503).json({
        message: 'Cloud browser is recovering its Chromium engine. Please reconnect in a moment.'
      });
    }

    if (sessions.size + pendingSessions >= MAX_SESSIONS) {
      return res.status(503).json({
        error: 'Session limit reached',
        message: 'Opera is currently limited to two active users. Please try again later.'
      });
    }

    // Reserve a slot before awaiting context creation.
    pendingSessions += 1;
reservedSlot = true;

    // Logged-in users always get their own stable recovery identity.
    const recoveryId = req.authUser?.recoveryId || (isValidRecoveryId(req.body?.recoveryId)
      ? req.body.recoveryId : crypto.randomUUID());
    const profiles = await getOrCreateProfiles(recoveryId);
    const requestedProfileId = safeProfileId(req.body?.profileId) ? req.body.profileId : profiles[0].id;
    const activeProfile = profiles.find((item) => item.id === requestedProfileId) || profiles[0];
    activeProfile.lastUsedAt = Date.now();
    await saveProfiles(recoveryId, profiles.map((item) => item.id === activeProfile.id ? activeProfile : item));
    const profileId = activeProfile.id;
    const sessionId = crypto.randomUUID();
    const sessionToken = crypto.randomBytes(32).toString('hex');
    reservedRecoveryKey = recoveryLockKey(recoveryId, profileId);
    reservedRecoveryOwner = sessionId;
    if (!acquireProfileLock(profileSessionLocks, reservedRecoveryKey, sessionId)) {
      return res.status(409).json({
        message: 'This browser profile is already open in another active session. Reconnect to that session or end it before opening this profile again.'
      });
    }
    const checkpoint = await readCheckpoint(recoveryId, profileId);
    const profileStatePath = profileStoragePath(recoveryId, profileId);
    const contextOptions = {
      viewport: { width: 1600, height: 1000 },
      deviceScaleFactor: 1.5,
      acceptDownloads: true
    };
    let profileStateLoaded = false;
    let profileStateError = null;
    const profileStorageSnapshotExists = await Promise.all([profileStatePath, `${profileStatePath}.previous`].map((candidate) => fs.access(candidate).then(() => true).catch(() => false))).then((values) => values.some(Boolean));
    for (const candidate of [profileStatePath, `${profileStatePath}.previous`]) {
      if (!(await fs.access(candidate).then(() => true).catch(() => false))) continue;
      try {
        newContext = await browser.newContext({ ...contextOptions, storageState: candidate });
        profileStateLoaded = true;
        if (candidate.endsWith('.previous')) {
          console.warn(`WorkGuard restored profile ${profileId} from its previous valid website-data snapshot.`);
        }
        break;
      } catch (storageError) {
        profileStateError = storageError;
      }
    }
    const profileStorageStatus = profileStateLoaded ? 'restored' : profileStorageSnapshotExists ? 'failed' : 'not-previously-saved';
    if (!profileStateLoaded) {
      if (profileStateError) {
        console.error(`Profile storage for ${profileId} could not be restored; starting a clean profile:`, profileStateError.message);
        await fs.rename(profileStatePath, `${profileStatePath}.corrupt-${Date.now()}`).catch(() => {});
      }
      newContext = await browser.newContext(contextOptions);
    }

    newSession = {
      id: sessionId,
      token: sessionToken,
      recoveryId,
      profileId,
      recoveryLockKey: reservedRecoveryKey,
      context: newContext,
      tabs: new Map(),
      tabIslands: checkpoint?.tabIslands || [],
      activeTabId: null,
      tabCounter: 0,
      browserZoom: checkpoint?.browserZoom || 80,
      cdpSession: null,
      latestFrame: null,
      expiresAt: Date.now() + SESSION_TTL_MS,
      createdAt: Date.now(),
      lastActivityAt: Date.now(),
      isClosing: false,
      checkpointStatus: checkpoint ? 'restoring' : 'new',
      profileStorageRecovered: profileStateLoaded,
      profileStorageStatus,
      lastCheckpointAt: checkpoint?.updatedAt || null,
      lastProfileStorageAt: 0,
      profileStorageWrite: null,
      checkpointDirty: false,
      checkpointAttempts: 0,
      checkpointSuccesses: 0,
      checkpointFailures: 0,
      checkpointSkipped: 0,
      profileStorageDirty: false,
      checkpointMessage: '',
      lastCheckpointId: checkpoint?.checkpointId || null,
      lastCheckpointReason: checkpoint?.reason || null
    };

    newContext.on('page', (newPage) => {
      attachDownloadHandler(newSession, newPage);
    });

    // Block requests to private/local networks, including redirects and subresources.
    await newContext.route('**/*', async (route) => {
      const requestUrl = route.request().url();
      if (requestUrl.startsWith('about:') || await isSafePublicUrl(requestUrl)) {
        return route.continue();
      }
      return route.abort('blockedbyclient');
    });

    const restoreTabs = checkpoint?.tabs?.length ? checkpoint.tabs : [{ url: 'about:blank', scrollX: 0, scrollY: 0 }];
    let restoredTabsCount = 0;
    let restoredScrollPositions = 0;
    const failedTabs = [];
    const restoredTabIds = [];
    for (const savedTab of restoreTabs) {
      try {
        const restoredTab = await createTab(newSession, savedTab.url, false, savedTab.id);
        if (restoredTab) {
          restoredTabsCount += 1;
          if (restoredTab.navigationError) failedTabs.push({ title: String(savedTab.title || 'Untitled').slice(0, 120), url: String(savedTab.url || '').slice(0, 500), reason: 'The tab opened but its saved URL did not finish navigating.' });
          restoredTabIds.push(restoredTab.id);
          if ((savedTab.scrollX || savedTab.scrollY) && !restoredTab.page.isClosed()) {
            await restoredTab.page.evaluate(({ x, y }) => window.scrollTo(x, y), {
              x: Math.max(0, Number(savedTab.scrollX) || 0),
              y: Math.max(0, Number(savedTab.scrollY) || 0)
            }).then(() => { restoredScrollPositions += 1; }).catch(() => {});
          }
        } else {
          failedTabs.push({ title: String(savedTab.title || 'Untitled').slice(0, 120), url: String(savedTab.url || '').slice(0, 500), reason: 'The browser could not create this tab.' });
        }
      } catch (restoreError) {
        failedTabs.push({ title: String(savedTab.title || 'Untitled').slice(0, 120), url: String(savedTab.url || '').slice(0, 500), reason: 'Navigation or page restoration failed' });
        console.error('WorkGuard tab restore failed:', restoreError.message);
      }
    }
    if (newSession.tabs.size === 0) {
      await createTab(newSession, 'about:blank', false);
    }
    const activeIndex = checkpoint?.activeTabIndex ?? 0;
    const restoredActiveId = restoredTabIds[activeIndex] || restoredTabIds[0] || [...newSession.tabs.keys()][0];
    if (restoredActiveId) await switchTab(newSession, restoredActiveId);
    await saveCheckpoint(newSession, checkpoint ? 'recovery' : 'initial');
    if (checkpoint) newSession.checkpointStatus = 'restored';
    await persistProfileStorage(newSession);
    if (checkpoint) {
      await recordWorkGuardEvent(recoveryId, profileId, { type: 'recovery', reason: 'recovery', checkpointId: checkpoint.checkpointId || null, expectedTabs: checkpoint.tabs.length, restoredTabs: restoredTabsCount, missingTabs: Math.max(0, checkpoint.tabs.length - restoredTabsCount), expectedTabIslands: checkpoint.tabIslands?.length || 0, restoredTabIslands: newSession.tabIslands?.length || 0, failedTabs, profileStorageRecovered: profileStateLoaded, recoveredFromBackup: Boolean(checkpoint.recoveredFromBackup), status: restoredTabsCount === checkpoint.tabs.length && failedTabs.length === 0 && (profileStateLoaded || !profileStorageSnapshotExists) ? 'complete' : 'partial', profileStorageStatus });
    }

    sessions.set(sessionToken, newSession);

    console.log(
      `Created isolated session: ${sessionId}. Active sessions: ${sessions.size}`
    );

    return res.status(201).json({
      sessionToken,
      recoveryId,
      profileId,
      activeProfile,
      tabIslands: newSession.tabIslands || [],
      expiresAt: newSession.expiresAt,
      restoredTabs: checkpoint ? restoredTabsCount : 0,
      recoveryConfidence: checkpoint ? {
        status: restoredTabsCount === checkpoint.tabs.length && failedTabs.length === 0 && (profileStateLoaded || !profileStorageSnapshotExists) ? 'complete' : 'partial', profileStorageStatus,
        expectedTabs: checkpoint.tabs.length,
        restoredTabs: restoredTabsCount,
        missingTabs: Math.max(0, checkpoint.tabs.length - restoredTabsCount),
        expectedTabIslands: checkpoint.tabIslands?.length || 0,
        restoredTabIslands: newSession.tabIslands?.length || 0,
        restoredScrollPositions,
        profileStorageRecovered: profileStateLoaded,
        profileStorageStatus,
        recoveredFromBackup: Boolean(checkpoint.recoveredFromBackup),
        checkpointId: checkpoint.checkpointId || null,
        failedTabs
      } : { status: 'fresh', expectedTabs: 0, restoredTabs: 0, missingTabs: 0, restoredScrollPositions: 0, profileStorageRecovered: profileStateLoaded, profileStorageStatus, recoveredFromBackup: false },
      restoredFromCheckpoint: Boolean(checkpoint),
      recoveredCheckpointAt: checkpoint?.updatedAt || null,
      recoveredFromBackup: Boolean(checkpoint?.recoveredFromBackup),
      checkpointReason: checkpoint?.reason || null,
      browserZoom: newSession.browserZoom,
      checkpointStatus: newSession.checkpointStatus,
      lastCheckpointAt: newSession.lastCheckpointAt
    });
  } catch (error) {
    console.error('Session creation error:', error.message);

    if (newContext) {
      await newContext.close().catch(() => {});
    }
    if (reservedRecoveryKey) releaseProfileLock(profileSessionLocks, reservedRecoveryKey, reservedRecoveryOwner);

    return res.status(500).json({
      message: 'Unable to create your browser session.'
    });
  }finally {
  if (reservedSlot) {
    pendingSessions -= 1;
  }
}
});



// Recover an existing browser session after a frontend refresh.
app.post('/auth/recover', requireAllowedBrowserOrigin, (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
        const { sessionToken } = req.body || {};

    // Validate the existing session token.
    if (
      typeof sessionToken !== 'string' ||
      sessionToken.length !== 64
    ) {
      return res.status(401).json({
        message: 'Invalid or expired browser session.'
      });
    }

    const session = sessions.get(sessionToken);

    if (
      !session ||
      session.expiresAt <= Date.now() ||
      session.isClosing
    ) {
      return res.status(401).json({
        message: 'Your browser session has expired. Please start a new session.'
      });
    }

    // Keep the existing session alive.
    session.lastActivityAt = Date.now();

    console.log(
      `Recovered existing session: ${session.id}. Active sessions: ${sessions.size}`
    );

    return res.json({
      success: true,
      sessionToken,
      expiresAt: session.expiresAt,
      browserZoom: session.browserZoom || 80,
      tabIslands: session.tabIslands || []
    });

  } catch (error) {
    console.error('Session recovery error:', error.message);

    return res.status(500).json({
      message: 'Unable to recover your browser session.'
    });
  }
});

// Explicitly end the current user's browser session.
app.post('/auth/end', requireHttpSession, async (req, res) => {
  const session = req.browserSession;
  const token = session.token;

  try {
    await persistProfileStorage(session).catch((error) => console.error('Profile storage save failed:', error.message));
    await saveCheckpoint(session, 'user-ended').catch(() => {});
    await destroySession(token, session);
    if (req.body?.preserveRecovery !== true && session.recoveryId) {
      const checkpointFile = checkpointPath(session.recoveryId, session.profileId);
      await fs.rm(checkpointFile, { force: true }).catch(() => {});
      await fs.rm(`${checkpointFile}.previous`, { force: true }).catch(() => {});
    }

    return res.json({
      success: true,
      message: 'Browser session ended successfully.'
    });
  } catch (error) {
    console.error('End session error:', error.message);

    return res.status(500).json({
      success: false,
      message: 'Unable to end browser session.'
    });
  }
});

// Download endpoints: a session can access only its own download folder.
app.get(
  '/api/downloads/:id/file',
  requireHttpSession,
  async (req, res) => {
    try {
      const file = await findDownloadedFile(
        req.browserSession,
        req.params.id
      );

      if (!file) {
        return res.status(404).json({
          message: 'Downloaded file not found on the server.'
        });
      }

      res.setHeader('Cache-Control', 'no-store');
      res.download(file.filePath, file.fileName);
    } catch (error) {
      console.error('Save download error:', error.message);

      if (!res.headersSent) {
        res.status(500).json({
          message: 'Unable to save downloaded file.'
        });
      }
    }
  }
);

app.delete(
  '/api/downloads/:id',
  requireHttpSession,
  async (req, res) => {
    try {
      const file = await findDownloadedFile(
        req.browserSession,
        req.params.id
      );

      if (!file) {
        return res.status(404).json({
          message: 'Downloaded file not found on the server.'
        });
      }

      await fs.unlink(file.filePath);

      res.json({
        success: true,
        message: 'File deleted successfully.'
      });
    } catch (error) {
      console.error('Delete download error:', error.message);

      res.status(500).json({
        message: 'Unable to delete downloaded file.'
      });
    }
  }
);

// Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: [...allowedOrigins],
    methods: ['GET', 'POST']
  },
  allowRequest: (req, callback) => {
    const origin = req.headers.origin;
    callback(null, typeof origin === 'string' && allowedOrigins.has(origin));
  },
  // Browser control messages are small; avoid accepting unnecessarily large payloads.
  maxHttpBufferSize: 2e6
});

io.use((socket, next) => {
  const token = socket.handshake.auth?.sessionToken;
  const session = sessions.get(token);

  if (!session || session.expiresAt <= Date.now() || session.isClosing) {
    return next(new Error('Unauthorized: valid session required'));
  }

  socket.data.sessionToken = token;
  socket.data.sessionId = session.id;

  next();
});

// All browser events are emitted only to this user's private room.
function emitToSession(session, eventName, data) {
  io.to(session.id).emit(eventName, data);
}

async function sendTabsUpdate(session) {
  const tabList = [];

  for (const [id, tab] of session.tabs) {
    let title = 'New Tab';
    let url = '';

    try {
      if (!tab.page.isClosed()) {
        title = (await tab.page.title()) || 'New Tab';
        url = tab.page.url();
      }
    } catch {
      // The tab may be closing.
    }

    tabList.push({
      id,
      title,
      url,
      active: id === session.activeTabId
    });
  }

  // Checkpoints are written by the dedicated interval and lifecycle transitions.
  // Writing here as well caused redundant disk I/O for every tabs:update event.
  emitToSession(session, 'tabs:update', tabList);
}

async function stopScreenCapture(session) {
  if (!session.cdpSession) return;

  const oldCdpSession = session.cdpSession;
  session.cdpSession = null;

  await oldCdpSession.send('Page.stopScreencast').catch(() => {});
  await oldCdpSession.detach().catch(() => {});
}


async function startScreenCapture(session, tab) {
  try {
    await stopScreenCapture(session);

    if (session.isClosing || tab.page.isClosed()) return;

    session.activeTabId = tab.id;
    session.latestFrame = null;

    const cdp = await session.context.newCDPSession(tab.page);
    session.cdpSession = cdp;

    let lastFrameSentAt = 0;

    cdp.on('Page.screencastFrame', async (frame) => {
      try {
        // Always acknowledge frames so Chromium doesn't stall.
        await cdp.send('Page.screencastFrameAck', {
          sessionId: frame.sessionId
        });

        if (
          session.cdpSession !== cdp ||
          session.activeTabId !== tab.id ||
          session.isClosing
        ) {
          return;
        }

        // Limit outgoing frames to approximately 20 FPS.
        const now = Date.now();
        if (now - lastFrameSentAt < 50) return;

        lastFrameSentAt = now;

        session.latestFrame = {
          data: frame.data,
          width: frame.metadata.deviceWidth,
          height: frame.metadata.deviceHeight,
          format: 'jpeg'
        };

        emitToSession(session, 'browser-frame', session.latestFrame);
      } catch (error) {
        console.error('Frame error:', error.message);
      }
    });

    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 65,
      maxWidth: 1600,
      maxHeight: 1000,
      everyNthFrame: 1
    });

    console.log(
      `Screen streaming started for session ${session.id}, tab ${tab.id}`
    );

    await sendTabsUpdate(session);
  } catch (error) {
    console.error('Screen capture error:', error.message);
  }
}


// Desktop clients keep the original 800-1920px viewport. Phone-sized clients get
// a real mobile viewport + mobile user agent so sites serve their responsive layout.
const MOBILE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

async function applyViewport(session, tab, width, height) {
  const mobile = session.mobileView === true;
  const w = Math.round(width);
  const h = Math.round(height);

  await tab.page.setViewportSize(mobile
    ? { width: Math.max(320, Math.min(900, w)), height: Math.max(400, Math.min(1600, h)) }
    : { width: Math.max(800, Math.min(1920, w)), height: Math.max(500, Math.min(1200, h)) });

  if (tab.mobileApplied === mobile) return;

  try {
    if (!tab.cdpEmu) tab.cdpEmu = await session.context.newCDPSession(tab.page);
    if (!tab.defaultUA) tab.defaultUA = await tab.page.evaluate(() => navigator.userAgent).catch(() => '');
    await tab.cdpEmu.send('Emulation.setUserAgentOverride', mobile
      ? { userAgent: MOBILE_UA, platform: 'Linux armv81' }
      : { userAgent: tab.defaultUA || MOBILE_UA.replace(/Mobile /, '') });
    await tab.cdpEmu.send('Emulation.setTouchEmulationEnabled', { enabled: mobile, maxTouchPoints: mobile ? 5 : 1 });
    if (mobile && !tab.zoomGuard) {
      tab.zoomGuard = true;
      // The desktop zoom (default 80%) would shrink mobile pages: keep them at 100%.
      await tab.page.addInitScript(() => {
        if (window.innerWidth <= 900) document.documentElement.style.zoom = '100%';
      });
    }
    if (mobile) await tab.page.evaluate(() => { document.documentElement.style.zoom = '100%'; }).catch(() => {});
    tab.mobileApplied = mobile;
    if (tab.page.url() && tab.page.url() !== 'about:blank') {
      await tab.page.reload({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => null);
    }
  } catch (error) {
    console.error('Viewport emulation error:', error.message);
  }
}

async function switchTab(session, id) {
  const tab = session.tabs.get(id);

  if (!tab || tab.page.isClosed()) return;

  if (session.lastViewport) {
    await applyViewport(session, tab, session.lastViewport.width, session.lastViewport.height).catch(() => {});
  }
  await startScreenCapture(session, tab);

  console.log(`Session ${session.id} switched to ${id}`);
}

async function createTab(session, url = 'about:blank', activate = true, restoredId = null) {
  if (
    isShuttingDown ||
    session.isClosing ||
    !browser ||
    !browser.isConnected()
  ) {
    return null;
  }

  if (session.tabs.size >= MAX_TABS_PER_SESSION) {
    throw new Error(`Maximum ${MAX_TABS_PER_SESSION} tabs allowed.`);
  }

  const newPage = await session.context.newPage();
  await newPage.addInitScript((zoom) => {
    document.documentElement.style.zoom = `${zoom}%`;
  }, session.browserZoom || 80);

  const restoredNumber = typeof restoredId === 'string' && /^tab-\d{1,8}$/.test(restoredId)
    ? Number(restoredId.slice(4)) : 0;
  const id = restoredNumber ? restoredId : `tab-${++session.tabCounter}`;
  session.tabCounter = Math.max(session.tabCounter, restoredNumber);

  const tab = {
    id,
    page: newPage
  };

  session.tabs.set(id, tab);

  attachDownloadHandler(session, newPage);

  newPage.on('framenavigated', async (frame) => {
    if (frame === newPage.mainFrame()) {
      await sendTabsUpdate(session);
    }
  });

  newPage.on('close', async () => {
    if (session.isClosing || !session.tabs.has(id)) return;

    session.tabs.delete(id);

    if (session.activeTabId === id) {
      await stopScreenCapture(session);
      session.latestFrame = null;

      const nextId = [...session.tabs.keys()].at(-1);

      if (nextId) {
        await switchTab(session, nextId);
      } else if (!session.isClosing) {
        await createTab(session);
      }
    } else {
      await sendTabsUpdate(session);
    }
  });

  console.log(`Created ${id} for session ${session.id}`);

  if (activate || session.tabs.size === 1) await startScreenCapture(session, tab);

  try {
    await newPage.goto(url, {
      waitUntil: 'domcontentloaded',
      timeout: 30000
    });
  } catch (error) {
    tab.navigationError = true;
    console.error('New tab navigation:', error.message);
  }

  await sendTabsUpdate(session);

  return tab;
}

async function closeTab(session, id) {
  const tab = session.tabs.get(id);

  if (!tab) return;

  const wasActive = id === session.activeTabId;

  session.tabs.delete(id);

  if (wasActive) {
    await stopScreenCapture(session);
    session.latestFrame = null;
    session.activeTabId = null;
  }

  await tab.page.close().catch(() => {});

  console.log(`Closed ${id} for session ${session.id}`);

  if (session.tabs.size === 0) {
    await createTab(session);
  } else if (wasActive) {
    const remainingId = [...session.tabs.keys()].at(-1);
    await switchTab(session, remainingId);
  } else {
    await sendTabsUpdate(session);
  }
}

// Downloads are saved inside the current user's private folder.
function attachDownloadHandler(session, targetPage) {
  if (targetPage.__operaDownloadHandlerAttached) return;

  targetPage.__operaDownloadHandlerAttached = true;

  targetPage.on('download', async (download) => {
    const downloadId = crypto.randomUUID();
    const fileName = download.suggestedFilename();

    const downloadInfo = {
      id: downloadId,
      fileName,
      url: download.url(),
      status: 'started',
      timestamp: new Date().toISOString()
    };

    emitToSession(session, 'download:update', downloadInfo);

    try {
      const directory = getSessionDownloadDirectory(session);

      await fs.mkdir(directory, { recursive: true });

      const cleanFileName = path.basename(fileName)
        .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_') || 'download';

      const safeFileName = `${downloadId}-${cleanFileName}`;
      const savePath = path.join(directory, safeFileName);

      await download.saveAs(savePath);

      emitToSession(session, 'download:update', {
        ...downloadInfo,
        status: 'completed'
      });

      console.log(`Download saved for session ${session.id}: ${safeFileName}`);
    } catch (error) {
      emitToSession(session, 'download:update', {
        ...downloadInfo,
        status: 'failed'
      });

      console.error('Download failed:', error.message);
    }
  });
}


function registerSocketEvent(socket, eventNames, handler) {
  for (const eventName of eventNames) {
    socket.on(eventName, async (data) => {
      try {
        const session = sessions.get(socket.data.sessionToken);

        if (
          !session ||
          session.id !== socket.data.sessionId ||
          session.expiresAt <= Date.now() ||
          session.isClosing
        ) {
          socket.emit('browser:error', {
            event: eventName,
            message: 'Your browser session has expired. Refresh Opera.'
          });
          return;
        }

        session.lastActivityAt = Date.now();

        // Execute each browser event exactly once.
        await handler(session, data);

      } catch (error) {
        console.error(`${eventName} error:`, error.message);

        socket.emit('browser:error', {
          event: eventName,
          message: error.message || 'The requested browser operation failed.'
        });
      }
    });
  }
}


io.on('connection', async (socket) => {
  const session = sessions.get(socket.data.sessionToken);

  if (!session || session.isClosing) {
    socket.disconnect(true);
    return;
  }
session.lastActivityAt = Date.now();
  // This room belongs only to this user's browser session.
  socket.join(session.id);

  console.log(
    `Authenticated frontend connected: ${socket.id} | Session: ${session.id}`
  );

  socket.emit('browser-status', {
    message: 'Authenticated connection to browser backend'
  });
  socket.emit('workguard:status', {
    status: session.checkpointStatus || 'active',
    lastCheckpointAt: session.lastCheckpointAt || null,
    lastCheckpointReason: session.lastCheckpointReason || null,
    message: session.checkpointMessage || '',
    profileId: session.profileId,
    retentionDays: 7
  });

  await sendTabsUpdate(session);

  try {
    if (session.latestFrame) {
      socket.emit('browser-frame', session.latestFrame);
    } else {
      const activeTab = getActiveTab(session);

      if (activeTab) {
       const screenshot = await activeTab.page.screenshot({
          type: 'jpeg',
          quality: 65
        });

const viewport = activeTab.page.viewportSize();

socket.emit('browser-frame', {
  data: screenshot.toString('base64'),
  width: viewport.width,
  height: viewport.height,
  format: 'jpeg'
});
      }
    }
  } catch (error) {
    console.error('Initial frame error:', error.message);
  }

  registerSocketEvent(socket, ['browser:action'], async (currentSession, data) => {
    const action = typeof data === 'string' ? data : data?.action;
    const activeTab = getActiveTab(currentSession);

    if (!action) return;

    switch (action) {
      case 'new-tab':
        await createTab(currentSession);
        break;

      case 'back':
        if (activeTab) {
          await activeTab.page.goBack({
            waitUntil: 'domcontentloaded',
            timeout: 15000
          }).catch(() => null);
        }
        break;

      case 'forward':
        if (activeTab) {
          await activeTab.page.goForward({
            waitUntil: 'domcontentloaded',
            timeout: 15000
          }).catch(() => null);
        }
        break;

      case 'reload':
        if (activeTab) {
          await activeTab.page.reload({
            waitUntil: 'domcontentloaded',
            timeout: 30000
          }).catch(() => null);
        }
        break;

      default:
        console.log('Unknown browser action:', action);
    }

    await sendTabsUpdate(currentSession);
  });

  registerSocketEvent(socket, ['browser:workspace:restore'], async (currentSession, data) => {
    const snapshotResult = validateSnapshot(data?.snapshot);
    if (!snapshotResult.ok) throw new Error(snapshotResult.error);
    const snapshot = snapshotResult.snapshot;
    // Validate every external destination before closing any current tab.
    for (const tab of snapshot.tabs) {
      if (tab.url === 'about:blank') continue;
      if (!(await isSafePublicUrl(tab.url))) throw new Error(`Workspace URL is blocked or unavailable for safe validation: ${tab.url}`);
    }
    const previousPages = [...currentSession.tabs.values()].map((tab) => tab.page);
    await stopScreenCapture(currentSession);
    currentSession.tabs.clear();
    currentSession.activeTabId = null;
    currentSession.latestFrame = null;
    await Promise.all(previousPages.map((page) => page.close().catch(() => {})));
    currentSession.browserZoom = snapshot.browserZoom;
    const restoredIds = [];
    for (const savedTab of snapshot.tabs) {
      const restored = await createTab(currentSession, savedTab.url, restoredIds.length === 0, savedTab.id);
      if (!restored) throw new Error('The browser could not recreate all workspace tabs.');
      restoredIds.push(restored.id);
    }
    const activeId = restoredIds[snapshot.activeTabIndex] || restoredIds[0];
    if (activeId) await switchTab(currentSession, activeId);
    await saveCheckpoint(currentSession, 'workspace-restore');
    socket.emit('browser:workspace:restored', {
      browserZoom: currentSession.browserZoom,
      tabIslands: snapshot.tabIslands,
      activeTabId: activeId,
      restoredTabs: restoredIds.length
    });
    await sendTabsUpdate(currentSession);
  });

  registerSocketEvent(socket, ['browser:tab-islands:update'], async (currentSession, data) => {
    const availableTabIds = [...currentSession.tabs.keys()];
    currentSession.tabIslands = normalizeTabIslands(data, availableTabIds, MAX_TABS_PER_SESSION);
    await saveCheckpoint(currentSession, 'tab-islands');
  });

  registerSocketEvent(socket, ['browser:checkpoint:request'], async (currentSession) => {
    try {
      const result = await saveCheckpoint(currentSession, 'manual');
      if (result) socket.emit('browser:checkpoint:result', { ...result, tabCount: currentSession.tabs.size });
      else socket.emit('browser:checkpoint:result', { error: currentSession.checkpointMessage || 'No recoverable tabs were available; the previous checkpoint was kept.' });
    } catch (error) {
      socket.emit('browser:checkpoint:result', { error: 'Checkpoint could not be saved.' });
      console.error('Manual WorkGuard checkpoint failed:', error.message);
    }
  });

  registerSocketEvent(socket, ['browser:zoom'], async (currentSession, data) => {
    const zoom = Number(data?.zoom);
    if (!Number.isFinite(zoom)) return;
    currentSession.browserZoom = Math.max(30, Math.min(200, Math.round(zoom)));
    for (const tab of currentSession.tabs.values()) {
      if (tab.page.isClosed()) continue;
      await tab.page.evaluate((value) => {
        document.documentElement.style.zoom = `${value}%`;
      }, currentSession.browserZoom).catch(() => {});
    }
  });

  registerSocketEvent(socket, ['browser:find'], async (currentSession, data) => {
    const query = typeof data?.query === 'string' ? data.query.trim().slice(0, 200) : '';
    const activeTab = getActiveTab(currentSession);
    if (!activeTab || !query) {
      socket.emit('browser:find:result', { found: false, query });
      return;
    }
    const found = await activeTab.page.evaluate((value) => {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      return window.find(value, false, false, true, false, false, false);
    }, query).catch(() => false);
    socket.emit('browser:find:result', { found: Boolean(found), query });
  });

 registerSocketEvent(
  socket,
  ['browser:tab:new'],
  async (currentSession, data) => {
    const url = data?.url || 'about:blank';

    let parsedUrl;

    try {
      parsedUrl = new URL(url);
    } catch {
      throw new Error('Invalid website address.');
    }

    if (!['http:', 'https:'].includes(parsedUrl.protocol) || !(await isSafePublicUrl(parsedUrl.href))) {
      throw new Error('This address is not allowed. Only public HTTP and HTTPS websites can be opened.');
    }

    await createTab(currentSession, parsedUrl.href);
  }
);

  registerSocketEvent(
    socket,
    ['browser:tab:switch'],
    async (currentSession, data) => {
      if (typeof data?.id === 'string') {
        await switchTab(currentSession, data.id);
      }
    }
  );

  registerSocketEvent(
    socket,
    ['browser:tab:close'],
    async (currentSession, data) => {
      if (typeof data?.id === 'string') {
        await closeTab(currentSession, data.id);
      }
    }
  );

  registerSocketEvent(
    socket,
    ['browser:resize'],
    async (currentSession, data) => {
      const activeTab = getActiveTab(currentSession);

      if (!activeTab || !data) return;

      const { width, height } = data;

      if (
        typeof width !== 'number' ||
        typeof height !== 'number' ||
        !Number.isFinite(width) ||
        !Number.isFinite(height)
      ) {
        return;
      }

     currentSession.mobileView = data.mobile === true;
     currentSession.lastViewport = { width, height };
     await applyViewport(currentSession, activeTab, width, height);
    }
  );

  registerSocketEvent(
    socket,
    ['browser:navigate'],
    async (currentSession, data) => {
      const activeTab = getActiveTab(currentSession);
      const rawUrl = typeof data === 'string' ? data : data?.url;

      if (!activeTab || typeof rawUrl !== 'string') return;

      let url;

      try {
        url = new URL(rawUrl);
      } catch {
        socket.emit('browser:error', {
          event: 'browser:navigate',
          message: 'Invalid URL.'
        });
        return;
      }

      if (!['http:', 'https:'].includes(url.protocol) || !(await isSafePublicUrl(url.href))) {
        socket.emit('browser:error', {
          event: 'browser:navigate',
          message: 'Only HTTP and HTTPS addresses are allowed.'
        });
        return;
      }

      await activeTab.page.goto(url.href, {
        waitUntil: 'domcontentloaded',
        timeout: 30000
      });

      await sendTabsUpdate(currentSession);

      console.log(`Navigated session ${currentSession.id} to: ${url.href}`);
    }
  );

  // Mouse click, press, drag and text selection.
  registerSocketEvent(
    socket,
    ['browser:mouse', 'input:pointer'],
    async (currentSession, data) => {
      const activeTab = getActiveTab(currentSession);

      if (!activeTab || !data) return;

      const { x, y, action } = data;

      if (
        typeof x !== 'number' ||
        typeof y !== 'number' ||
        !Number.isFinite(x) ||
        !Number.isFinite(y) ||
        x < 0 || x > 1 ||
        y < 0 || y > 1
      ) {
        return;
      }

      const viewport = activeTab.page.viewportSize();

      if (!viewport) return;

      const mouseX = x * viewport.width;
      const mouseY = y * viewport.height;

      if (action === 'down') {
        await activeTab.page.mouse.move(mouseX, mouseY);
        await activeTab.page.mouse.down({ button: 'left' });
      } else if (action === 'move') {
        await activeTab.page.mouse.move(mouseX, mouseY, { steps: 1 });
      } else if (action === 'up') {
        await activeTab.page.mouse.move(mouseX, mouseY);
        await activeTab.page.mouse.up({ button: 'left' });
      } else if (action === 'click') {
        await activeTab.page.mouse.click(mouseX, mouseY);
      }
    }
  );

  // Keyboard typing, shortcuts and modifier combinations.
  registerSocketEvent(
    socket,
    ['browser:keyboard', 'input:keyboard'],
    async (currentSession, data) => {
      const activeTab = getActiveTab(currentSession);

      if (!activeTab || !data) return;

      const textValue = data.text ?? data.value;

      if (data.type === 'text') {
        if (
          typeof textValue !== 'string' ||
          textValue.length === 0 ||
          textValue.length > 5000
        ) {
          return;
        }

        await activeTab.page.keyboard.insertText(textValue);
        return;
      }

      if (data.type !== 'key' && data.type !== 'press') {
        return;
      }

      const key = data.key;

      const allowedKeys = [
        'Enter', 'Tab', 'Backspace', 'Delete', 'Escape',
        'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
        'Home', 'End', 'PageUp', 'PageDown',
        'a', 'c', 'v', 'x', 'z', 'y',
        'A', 'C', 'V', 'X', 'Z', 'Y'
      ];

      if (!allowedKeys.includes(key)) return;

      const modifiers = data.modifiers || {};
      const keys = [];

      if (modifiers.ctrl) keys.push('Control');
      if (modifiers.shift) keys.push('Shift');
      if (modifiers.alt) keys.push('Alt');
      if (modifiers.meta) keys.push('Meta');

      keys.push(key);

      await activeTab.page.keyboard.press(keys.join('+'));
    }
  );

  registerSocketEvent(
    socket,
    ['browser:scroll', 'input:scroll'],
    async (currentSession, data) => {
      const activeTab = getActiveTab(currentSession);

      if (!activeTab || !data) return;

      const { deltaX, deltaY } = data;

      if (
        typeof deltaX !== 'number' ||
        typeof deltaY !== 'number' ||
        !Number.isFinite(deltaX) ||
        !Number.isFinite(deltaY) ||
        Math.abs(deltaX) > 2000 ||
        Math.abs(deltaY) > 2000
      ) {
        return;
      }

      await activeTab.page.mouse.wheel(deltaX, deltaY);
    }
  );

  socket.on('disconnect', () => {
    console.log(
      `Frontend disconnected: ${socket.id} | Session: ${session.id}`
    );
  });
});

// Expired sessions are closed and their temporary downloads removed.
async function destroySession(token, session) {
  if (!session || session.isClosing) return;

  session.isClosing = true;
  sessions.delete(token);

  console.log(`Closing expired session: ${session.id}`);

  io.in(session.id).disconnectSockets(true);

  await stopScreenCapture(session);

  await persistProfileStorage(session).catch((error) => console.error('Profile storage save failed:', error.message));
  await session.context.close().catch(() => {});
  if (session.recoveryLockKey) releaseProfileLock(profileSessionLocks, session.recoveryLockKey, session.id);

  // Profile-owned downloads are intentionally retained across session restarts.
  // They are removed when the user deletes that browser profile.
}

// Automatically destroy expired or inactive sessions.
async function cleanupSessions() {
  const now = Date.now();

  for (const [token, session] of sessions) {
    const absoluteExpired = session.expiresAt <= now;

    const idleExpired =
      now - session.lastActivityAt >= IDLE_TIMEOUT_MS;

    if (absoluteExpired || idleExpired) {
      console.log(
        `Session timeout: ${session.id} | ${
          idleExpired ? 'Idle timeout' : 'Maximum lifetime expired'
        }`
      );

      saveCheckpoint(session, idleExpired ? 'idle-expiry' : 'absolute-expiry').then(() => destroySession(token, session)).catch((error) => {
        console.error('Session cleanup error:', error.message);
      });
    }
  }
}

const cleanupTimer = setInterval(cleanupSessions, 10000);
// WorkGuard checkpoints the lightweight tab manifest frequently; profile storage is heavier and saved less often.
const checkpointTimer = setInterval(() => {
  for (const session of sessions.values()) {
    saveCheckpoint(session, 'periodic').catch((error) => console.error('Checkpoint save failed:', error.message));
    if (Date.now() - (session.lastProfileStorageAt || 0) >= 30000) {
      persistProfileStorage(session).catch((error) => console.error('Profile storage save failed:', error.message));
    }
  }
}, 5000);
checkpointTimer.unref();

cleanupTimer.unref();

function attachBrowserLifecycle(instance) {
  instance.on('disconnected', () => {
    if (browser !== instance) return;
    browser = null;
    console.error('Chromium browser disconnected. WorkGuard is preserving the last durable recovery points.');

    void (async () => {
      const lostSessions = [...sessions.entries()];
      for (const [token, session] of lostSessions) {
        await destroySession(token, session).catch((error) => {
          console.error('Failed to retire disconnected browser session:', error.message);
        });
      }
      if (!isShuttingDown) await restartBrowser();
    })();
  });
}

async function restartBrowser() {
  if (browserRestartPromise) return browserRestartPromise;
  browserRestartPromise = (async () => {
    for (let attempt = 1; attempt <= 5 && !isShuttingDown; attempt += 1) {
      const delayMs = Math.min(10_000, 1000 * (2 ** (attempt - 1)));
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      try {
        console.log(`WorkGuard: restarting Chromium (attempt ${attempt}/5)...`);
        const instance = await chromium.launch({ headless: true });
        if (isShuttingDown) {
          await instance.close().catch(() => {});
          return;
        }
        browser = instance;
        attachBrowserLifecycle(instance);
        console.log('Chromium restarted. Waiting for browser sessions to reconnect.');
        return;
      } catch (error) {
        console.error(`Chromium restart attempt ${attempt} failed:`, error.message);
      }
    }
    console.error('Chromium could not be restarted automatically. Backend health remains not-ready.');
  })().finally(() => {
    browserRestartPromise = null;
  });
  return browserRestartPromise;
}

// Start one Chromium process. Every user gets a separate context inside it.
async function startBrowser() {
  console.log('Launching Chromium...');
  const instance = await chromium.launch({ headless: true });
  browser = instance;
  attachBrowserLifecycle(instance);
  console.log('Chromium process ready.');
}

async function startServer() {
  try {
    await fs.mkdir(DOWNLOADS_DIR, { recursive: true });
    await fs.mkdir(CHECKPOINTS_DIR, { recursive: true, mode: 0o700 });
    await fs.mkdir(PROFILES_DIR, { recursive: true, mode: 0o700 });

    await startBrowser();

    httpServer.listen(PORT, '0.0.0.0', () => {
      console.log(`Backend running at http://localhost:${PORT}`);
      console.log(`Maximum simultaneous users: ${MAX_SESSIONS}`);
      console.log(`Maximum tabs per user: ${MAX_TABS_PER_SESSION}`);
      console.log('Waiting for browser session connections...');
    });
  } catch (error) {
    console.error('Startup failed:', error);

    if (browser) {
      await browser.close().catch(() => {});
    }

    process.exit(1);
  }
}

async function shutdown() {
  if (isShuttingDown) return;

  isShuttingDown = true;

  console.log('\nShutting down...');

  clearInterval(cleanupTimer);
  clearInterval(checkpointTimer);
  for (const session of sessions.values()) await saveCheckpoint(session, 'backend-shutdown').catch(() => {});

  const activeSessions = [...sessions.entries()];

  for (const [token, session] of activeSessions) {
    await destroySession(token, session);
  }

  if (browser) {
    await browser.close().catch(() => {});
  }

  httpServer.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

startServer();