'use strict';

// Dependency-free source sanity checks. These checks do not replace runtime tests.
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const files = [
  'backend/server.js',
  'backend/config.js',
  'backend/utils.js',
  'backend/browser-test.js',
  'backend/workguard-lab.js',
  'backend/workguard-lab.test.js',
  'backend/workspaces.js',
  'backend/workspaces.test.js'
];
let failed = false;

function check(label, condition) {
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}`);
  if (!condition) failed = true;
}

for (const relative of files) {
  const result = spawnSync(process.execPath, ['--check', path.join(root, relative)], {
    encoding: 'utf8'
  });
  check(`JavaScript syntax: ${relative}`, result.status === 0);
  if (result.status !== 0 && result.stderr) process.stderr.write(result.stderr);
}

const appPath = path.join(root, 'frontend/src/App.tsx');
const serverPath = path.join(root, 'backend/server.js');
const app = fs.readFileSync(appPath, 'utf8');
const server = fs.readFileSync(serverPath, 'utf8');

const contracts = [
  ['browser frame listener', "socket.on('browser-frame'"],
  ['tab updates listener', "socket.on('tabs:update'"],
  ['download updates listener', "socket.on('download:update'"],
  ['browser error listener', "socket.on('browser:error'"],
  ['navigation handler', "['browser:navigate']"],
  ['resize handler', "['browser:resize']"],
  ['mouse handler', "['browser:mouse', 'input:pointer']"],
  ['keyboard handler', "['browser:keyboard', 'input:keyboard']"],
  ['scroll handler', "['browser:scroll', 'input:scroll']"],
  ['find-in-page handler', "['browser:find']"],
  ['browser zoom handler', "['browser:zoom']"]
];

for (const [label, snippet] of contracts) {
  const source = label.endsWith('listener') ? app : server;
  check(`Socket contract present: ${label}`, source.includes(snippet));
}

for (const key of ['opera-bookmarks', 'opera-history', 'opera-downloads']) {
  check(`Local persistence key present: ${key}`, app.includes(key));
}

check('Find-in-page UI is connected', app.includes('find-in-page-bar') && app.includes("socketRef.current?.emit('browser:find'"));
check('Spotify opens a remote browser tab', app.includes("openUrlInNewTab('https://open.spotify.com')"));
check('Downloads no longer offer broken in-app Open', !app.includes('openDownload(') && !app.includes('EPUB Reader'));
check('Sidebar visibility settings are implemented', app.includes('Show sidebar') && app.includes('Automatically hide sidebar') && app.includes('sidebar-auto-hidden'));
check('Sidebar app marks render without an external icon CDN', app.includes('sidebar-brand-fallback') && !app.includes('cdn.simpleicons.org'));
check('Profile popup uses explicit edit, save and confirmation controls', app.includes('saveProfileEdits') && app.includes('Confirm profile switch') && app.includes('Confirm profile deletion'));
check('Profile popup avoids redundant profile explainer copy', !app.includes('Active isolated browser profile') && !app.includes('Each profile has separate website cookies'));
check('Sidebar tabs shortcut is removed', !app.includes("id: 'tabs'") && !app.includes("sidebarFeatures.includes('tabs')"));
check('Sidebar setup closes on outside click', app.includes('closeSetupOnOutsideClick'));
check('Toolbar has theme toggle instead of Easy Setup and Downloads', app.includes('aria-label="Toggle theme"') && !app.includes('Easy Setup'));
check('Named workspace manager is implemented', app.includes('saveNamedWorkspace') && app.includes('restoreNamedWorkspace') && app.includes('Version history') && app.includes('Import workspace'));
check('Named workspace API is authenticated', server.includes("app.get('/api/workspaces', requireHttpSession") && server.includes("app.post('/api/workspaces', requireHttpSession") && server.includes("app.patch('/api/workspaces/:id', requireHttpSession") && server.includes("app.delete('/api/workspaces/:id', requireHttpSession"));
check('Workspace restore validates URLs before replacing tabs', server.includes("browser:workspace:restore") && server.includes('Validate every external destination before closing any current tab'));
check('Workspace snapshots reject unsafe URL schemes', fs.readFileSync(path.join(root, 'backend/workspaces.js'), 'utf8').includes('parsePublicHttpUrl') && fs.readFileSync(path.join(root, 'backend/workspaces.js'), 'utf8').includes('isPublicIpAddress'));
check('Workspace export and import are connected', app.includes('exportNamedWorkspace') && app.includes('importNamedWorkspace'));
check('Real BrowserContext isolation diagnostic is present', fs.readFileSync(path.join(root, 'backend/browser-test.js'), 'utf8').includes('isolated localStorage and cookies'));
check('Security report does not claim infrastructure egress enforcement', server.includes('infrastructureEgressEnforcement: false') && server.includes('realUserIdentityAuthentication: false'));
check('WorkGuard checkpointing remains integrated', server.includes('saveCheckpoint(session,') && server.includes('readCheckpoint(recoveryId, profileId)'));
check('WorkGuard checkpoint writes are atomic', server.includes('await fs.rename(temp, file)'));
check('WorkGuard periodic checkpoint is enabled', server.includes('setInterval(() => {') && server.includes("saveCheckpoint(session, 'periodic')"));
check('WorkGuard manual checkpoint action is connected', app.includes("browser:checkpoint:request") && server.includes("browser:checkpoint:request"));
check('WorkGuard status is shown in settings', app.includes('WorkGuard') && app.includes('checkpointInfo') && app.includes('Automatic session recovery'));
check('WorkGuard preserves browser zoom', server.includes('browserZoom: Math.max(30') && server.includes('browserZoom: checkpoint?.browserZoom || 80'));
check('WorkGuard uses versioned checkpoints with scroll restoration', server.includes('version: 2') && server.includes('scrollX') && server.includes('window.scrollTo'));
check('WorkGuard preserves tab IDs and tab-island groups', server.includes('restoredId') && app.includes("profileStorageKey('opera-tab-islands')"));
check('WorkGuard checkpoints persist tab-island grouping', server.includes('tabIslands: normalizeTabIslands(session.tabIslands') && server.includes("browser:tab-islands:update") && server.includes('tabIslandCount'));
check('WorkGuard keeps a previous valid checkpoint', server.includes("const backup = `${file}.previous`") && server.includes('selectValidCheckpoint(file, `${file}.previous`'));
check('WorkGuard backs up profile website data', server.includes("const backup = `${file}.previous`") && server.includes("storageState: candidate"));
check('WorkGuard restarts Chromium after engine loss', server.includes('function restartBrowser()') && server.includes('attachBrowserLifecycle(instance)'));
check('Explicit session end removes both checkpoint generations', server.includes("await fs.rm(`${checkpointFile}.previous`, { force: true })"));
check('WorkGuard never replaces a checkpoint with an empty tab set', server.includes('Never replace a valid recovery point with an empty/incomplete snapshot'));
check('WorkGuard prevents concurrent writers for the same profile', server.includes('profileSessionLocks') && server.includes('recoveryLockKey'));
check('WorkGuard reports recovery source and retention', server.includes('recoveredFromBackup') && server.includes('retentionDays: 7'));
check('WorkGuard UI explains recovery limits', app.includes('Recovery limits') && app.includes('in-memory page state') && app.includes('Unsaved form entries'));
check('Download in-app open endpoint is removed', !server.includes('/api/downloads/:id/open'));
check('Profile management API is authenticated', server.includes("app.get('/api/profiles', requireHttpSession") && server.includes("app.post('/api/profiles', requireHttpSession") && server.includes("app.patch('/api/profiles/:id', requireHttpSession") && server.includes("app.delete('/api/profiles/:id', requireHttpSession"));
check('Profiles use isolated Playwright storage state', server.includes('storageState: candidate') && server.includes('persistProfileStorage(session)'));
check('WorkGuard checkpoints are isolated per profile', server.includes('checkpointPath(session.recoveryId, session.profileId') && server.includes('readCheckpoint(recoveryId, profileId)'));
check('Downloads are scoped to browser profiles', server.includes('`${session.recoveryId}-${session.profileId}`'));
check('Frontend profile manager supports create, switch and delete', app.includes('createBrowserProfile') && app.includes('switchBrowserProfile') && app.includes('deleteBrowserProfile'));
check("Frontend browser data is namespaced per profile", app.includes("profileStorageKey('opera-bookmarks')") && app.includes("profileStorageKey('opera-history')") && app.includes("profileStorageKey('opera-downloads')"));


check('WorkGuard authenticated reliability report endpoint', server.includes("app.get('/api/workguard/report', requireHttpSession"));
check('WorkGuard Recovery Lab is authenticated and non-destructive', server.includes("app.post('/api/workguard/lab/run', requireHttpSession") && server.includes('isolated temporary directory'));
check('WorkGuard persists recovery history', server.includes('recordWorkGuardEvent') && server.includes('recoveryHistoryPath'));
check('WorkGuard exposes recovery confidence report', server.includes('recoveryConfidence: checkpoint ?') && server.includes('failedTabs'));
check('Recovery Lab UI is connected to backend', app.includes('/api/workguard/lab/run') && app.includes('Run Recovery Lab'));
check('Reliability report UI is connected to backend', app.includes('/api/workguard/report') && app.includes('>Reliability</strong>') && app.includes('workGuardReport.securityChecks'));

if (failed) process.exitCode = 1;
else console.log('\nStatic verification passed. Live browser tests are still required.');
