'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { safeTokenMatch, getContentType, allowedDownloadId, isValidRecoveryId, isPublicIpAddress, parsePublicHttpUrl, isSafePublicUrl, isValidCheckpointMetadata, normalizeTabIslands } = require('./utils');

test('authentication token comparison', () => {
  assert.equal(safeTokenMatch('secure-token-123', 'secure-token-123'), true);
  assert.equal(safeTokenMatch('wrong-token', 'secure-token-123'), false);
  assert.equal(safeTokenMatch('short', 'a-much-longer-token'), false);
  assert.equal(safeTokenMatch(null, 'token'), false);
});

test('download content types and identifiers', () => {
  assert.equal(getContentType('document.pdf'), 'application/pdf');
  assert.equal(getContentType('book.epub'), 'application/epub+zip');
  assert.equal(getContentType('IMAGE.PNG'), 'image/png');
  assert.equal(getContentType('file.unknown'), 'application/octet-stream');
  assert.equal(allowedDownloadId.test('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(allowedDownloadId.test('../../secret'), false);
});

test('recovery identity validation', () => {
  assert.equal(isValidRecoveryId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidRecoveryId('../../secret'), false);
  assert.equal(isValidRecoveryId('550e8400-e29b-41d4-a716-44665544000z'), false);
});

test('public IP filtering rejects private, local, mapped and reserved ranges', () => {
  assert.equal(isPublicIpAddress('8.8.8.8'), true);
  assert.equal(isPublicIpAddress('2606:4700:4700::1111'), true);
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '192.168.1.1', '169.254.169.254', '100.64.0.1', '192.0.2.1', '198.18.0.1', '224.0.0.1', '::1', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '2001:db8::1', 'ff02::1', '2002::1', '64:ff9b::a00:1', 'localhost']) {
    assert.equal(isPublicIpAddress(address), false, address);
  }
});

test('public HTTP URL parsing rejects unsafe schemes, local hosts and credentials', () => {
  assert.ok(parsePublicHttpUrl('https://example.com/path'));
  for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'http://localhost', 'http://service.internal', 'https://user:pass@example.com']) assert.equal(parsePublicHttpUrl(url), null, url);
});

test('DNS validation fails closed and rejects any private DNS answer', async () => {
  assert.equal(await isSafePublicUrl('https://example.com', async () => [{ address: '8.8.8.8', family: 4 }, { address: '10.0.0.1', family: 4 }]), false);
  assert.equal(await isSafePublicUrl('https://example.com', async () => [{ address: '8.8.8.8', family: 4 }]), true);
  assert.equal(await isSafePublicUrl('https://example.com', async () => { throw new Error('DNS failed'); }), false);
});

test('checkpoint metadata validation enforces age, tab count, zoom and scroll bounds', () => {
  const now = 1_800_000_000_000;
  const valid = { version: 1, updatedAt: now, tabs: [{ url: 'https://example.com', title: 'Example' }], activeTabIndex: 0 };
  const options = { now, ttlMs: 7 * 24 * 60 * 60 * 1000, maxTabs: 8 };
  assert.equal(isValidCheckpointMetadata(valid, options), true);
  assert.equal(isValidCheckpointMetadata({ ...valid, updatedAt: now - options.ttlMs - 1 }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, updatedAt: now + 60_001 }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, activeTabIndex: 3 }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, browserZoom: 80 }, options), true);
  assert.equal(isValidCheckpointMetadata({ ...valid, browserZoom: 201 }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, tabs: Array(9).fill({ url: 'https://x.test' }) }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, tabs: [{ url: 'x'.repeat(5000) }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...valid, tabs: [{ url: 'https://example.com', title: 'x'.repeat(301) }] }, options), false);
  const v2 = { ...valid, version: 2, checkpointId: 'checkpoint-uuid', reason: 'periodic', tabs: [{ id: 'tab-4', url: 'https://example.com', title: 'Example', scrollX: 12, scrollY: 940 }] };
  assert.equal(isValidCheckpointMetadata(v2, options), true);
  assert.equal(isValidCheckpointMetadata({ ...v2, tabs: [{ ...v2.tabs[0], id: '../tab' }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...v2, tabs: [{ ...v2.tabs[0] }, { ...v2.tabs[0] }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...v2, tabs: [{ ...v2.tabs[0], scrollY: -1 }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...v2, tabs: [{ ...v2.tabs[0], scrollY: 10_000_001 }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...v2, tabs: [] }, options), false);
  const grouped = { ...v2, tabIslands: [{ id: '550e8400-e29b-41d4-a716-446655440000', name: 'Research', color: '#8b5cf6', tabIds: ['tab-4'], collapsed: false }] };
  assert.equal(isValidCheckpointMetadata(grouped, options), true);
  assert.equal(isValidCheckpointMetadata({ ...grouped, tabIslands: [{ ...grouped.tabIslands[0], tabIds: ['tab-404'] }] }, options), false);
  assert.equal(isValidCheckpointMetadata({ ...grouped, tabIslands: [{ ...grouped.tabIslands[0], color: 'red' }] }, options), false);
});

test('WorkGuard normalizes restored tab islands and drops stale or duplicate tab references', () => {
  const id1 = '550e8400-e29b-41d4-a716-446655440000';
  const id2 = '550e8400-e29b-41d4-a716-446655440001';
  const normalized = normalizeTabIslands([
    { id: id1, name: '  Research  ', color: '#8b5cf6', tabIds: ['tab-1', 'tab-missing'], collapsed: true },
    { id: id2, name: 'Second', color: 'invalid', tabIds: ['tab-1', 'tab-2'], collapsed: false },
    { id: id2, name: 'Duplicate ID', color: '#ffffff', tabIds: ['tab-2'], collapsed: false }
  ], ['tab-1', 'tab-2'], 8);
  assert.deepEqual(normalized, [
    { id: id1, name: 'Research', color: '#8b5cf6', tabIds: ['tab-1'], collapsed: true },
    { id: id2, name: 'Second', color: '#8b5cf6', tabIds: ['tab-2'], collapsed: false }
  ]);
});
