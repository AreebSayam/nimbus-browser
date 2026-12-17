'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validateSnapshot, validateWorkspaceName, createWorkspace, appendVersion, MAX_VERSIONS } = require('./workspaces');
const snapshot = { tabs: [{ id: 'tab-1', title: 'Example', url: 'https://example.com' }], activeTabIndex: 0, browserZoom: 80, tabIslands: [] };

test('accepts a valid HTTP(S) workspace snapshot', () => assert.equal(validateSnapshot(snapshot).ok, true));
test('rejects unsafe schemes and credential-bearing URLs', () => {
  assert.equal(validateSnapshot({ ...snapshot, tabs: [{ url: 'javascript:alert(1)' }] }).ok, false);
  assert.equal(validateSnapshot({ ...snapshot, tabs: [{ url: 'https://user:pass@example.com' }] }).ok, false);
  assert.equal(validateSnapshot({ ...snapshot, tabs: [{ url: 'http://127.0.0.1/admin' }] }).ok, false);
  assert.equal(validateSnapshot({ ...snapshot, tabs: [{ url: 'http://localhost' }] }).ok, false);
});
test('rejects excessive tabs and invalid active indexes', () => {
  assert.equal(validateSnapshot({ ...snapshot, tabs: Array(9).fill(snapshot.tabs[0]) }).ok, false);
  assert.equal(validateSnapshot({ ...snapshot, activeTabIndex: 2 }).ok, false);
});
test('allows a blank tab and bounds zoom and workspace names', () => {
  assert.equal(validateSnapshot({ ...snapshot, tabs: [{ id: 'tab-1', url: 'about:blank' }] }).ok, true);
  assert.equal(validateSnapshot({ ...snapshot, browserZoom: 201 }).ok, false);
  assert.equal(validateWorkspaceName('  Research   Sprint  ').name, 'Research Sprint');
  assert.equal(validateWorkspaceName('   ').ok, false);
});
test('creates versioned workspaces and caps version history', () => {
  let workspace = createWorkspace('Research', snapshot, 100);
  for (let i = 0; i < MAX_VERSIONS + 2; i++) workspace = appendVersion(workspace, snapshot, 200 + i);
  assert.equal(workspace.versions.length, MAX_VERSIONS);
  assert.equal(workspace.updatedAt, 200 + MAX_VERSIONS + 1);
});
