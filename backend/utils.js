const crypto = require('node:crypto');
const path = require('node:path');
const net = require('node:net');
const dns = require('node:dns').promises;

const allowedDownloadId = /^[a-f0-9-]{36}$/i;
const recoveryIdPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

const blockedIpv4 = new net.BlockList();
const blockedIpv6 = new net.BlockList();
[
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24],
  ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24],
  ['224.0.0.0', 4], ['240.0.0.0', 4]
].forEach(([address, prefix]) => blockedIpv4.addSubnet(address, prefix, 'ipv4'));

[
  ['::', 128], ['::1', 128], ['::ffff:0:0', 96], ['64:ff9b::', 96], ['64:ff9b:1::', 48],
  ['100::', 64], ['2001::', 23], ['2001:db8::', 32], ['2002::', 16],
  ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]
].forEach(([address, prefix]) => blockedIpv6.addSubnet(address, prefix, 'ipv6'));

const globalIpv6 = new net.BlockList();
globalIpv6.addSubnet('2000::', 3, 'ipv6');

function safeTokenMatch(providedToken, expectedToken) {
  if (typeof providedToken !== 'string' || typeof expectedToken !== 'string') return false;
  const provided = Buffer.from(providedToken);
  const expected = Buffer.from(expectedToken);
  return provided.length === expected.length && crypto.timingSafeEqual(provided, expected);
}

function getContentType(fileName) {
  const extension = path.extname(fileName).toLowerCase();
  const types = {
    '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
    '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
    '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml',
    '.json': 'application/json', '.zip': 'application/zip',
    '.epub': 'application/epub+zip', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4'
  };
  return types[extension] || 'application/octet-stream';
}

function isValidRecoveryId(value) {
  return typeof value === 'string' && recoveryIdPattern.test(value);
}

function isPublicIpAddress(address) {
  const family = net.isIP(address);
  if (family === 4) return !blockedIpv4.check(address, 'ipv4');
  if (family === 6) {
    return globalIpv6.check(address, 'ipv6') && !blockedIpv6.check(address, 'ipv6');
  }
  return false;
}

function parsePublicHttpUrl(rawUrl) {
  let parsed;
  try { parsed = new URL(rawUrl); } catch { return null; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return null;
  if (parsed.username || parsed.password) return null;
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^\[|\]$/g, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') || hostname.endsWith('.internal')) return null;
  return { parsed, hostname };
}

async function isSafePublicUrl(rawUrl, lookup = dns.lookup) {
  const parsedResult = parsePublicHttpUrl(rawUrl);
  if (!parsedResult) return false;
  const { hostname } = parsedResult;
  if (net.isIP(hostname)) return isPublicIpAddress(hostname);
  try {
    const records = await lookup(hostname, { all: true, verbatim: true });
    return Array.isArray(records) && records.length > 0 &&
      records.every((record) => isPublicIpAddress(record.address));
  } catch {
    return false;
  }
}


function normalizeTabIslands(value, availableTabIds, maxTabs = 8) {
  if (!Array.isArray(value) || !Array.isArray(availableTabIds)) return [];
  const allowedIds = new Set(availableTabIds);
  const usedTabIds = new Set();
  const seenIslandIds = new Set();
  return value.slice(0, maxTabs).flatMap((island) => {
    if (!island || typeof island !== 'object' || typeof island.id !== 'string' ||
        !/^[a-f0-9-]{36}$/i.test(island.id) || seenIslandIds.has(island.id)) return [];
    seenIslandIds.add(island.id);
    const tabIds = Array.isArray(island.tabIds)
      ? island.tabIds.filter((id) => typeof id === 'string' && allowedIds.has(id) && !usedTabIds.has(id)).slice(0, maxTabs)
      : [];
    tabIds.forEach((id) => usedTabIds.add(id));
    if (!tabIds.length) return [];
    return [{
      id: island.id,
      name: String(island.name || 'Tab island').trim().slice(0, 32) || 'Tab island',
      color: typeof island.color === 'string' && /^#[0-9a-f]{6}$/i.test(island.color) ? island.color : '#8b5cf6',
      tabIds,
      collapsed: island.collapsed === true
    }];
  });
}

function isValidCheckpointMetadata(data, { now = Date.now(), ttlMs, maxTabs }) {
  if (!data || typeof data !== 'object' || ![1, 2].includes(data.version)) return false;
  if (!Number.isFinite(data.updatedAt) || data.updatedAt > now + 60_000 ||
      now - data.updatedAt > ttlMs) return false;
  if (!Array.isArray(data.tabs) || data.tabs.length < 1 || data.tabs.length > maxTabs) return false;
  if (!Number.isInteger(data.activeTabIndex) || data.activeTabIndex < 0 ||
      data.activeTabIndex >= data.tabs.length) return false;
  if (data.browserZoom !== undefined &&
      (!Number.isInteger(data.browserZoom) || data.browserZoom < 30 || data.browserZoom > 200)) return false;
  if (data.version === 2 && data.checkpointId !== undefined &&
      (typeof data.checkpointId !== 'string' || data.checkpointId.length > 80)) return false;
  if (data.version === 2 && data.reason !== undefined &&
      (typeof data.reason !== 'string' || data.reason.length > 40)) return false;
  const tabIds = data.tabs.filter((tab) => typeof tab?.id === 'string').map((tab) => tab.id);
  if (new Set(tabIds).size !== tabIds.length) return false;
  if (data.tabIslands !== undefined) {
    if (!Array.isArray(data.tabIslands) || data.tabIslands.length > maxTabs) return false;
    const availableTabIds = new Set(tabIds);
    const groupedTabIds = new Set();
    const islandIds = new Set();
    for (const island of data.tabIslands) {
      if (!island || typeof island !== 'object' ||
          typeof island.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(island.id) ||
          islandIds.has(island.id) ||
          typeof island.name !== 'string' || island.name.length > 32 ||
          typeof island.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(island.color) ||
          typeof island.collapsed !== 'boolean' ||
          !Array.isArray(island.tabIds) || island.tabIds.length < 1 ||
          island.tabIds.length > maxTabs) return false;
      islandIds.add(island.id);
      for (const id of island.tabIds) {
        if (typeof id !== 'string' || !availableTabIds.has(id) || groupedTabIds.has(id)) return false;
        groupedTabIds.add(id);
      }
    }
  }
  return data.tabs.every((tab) =>
    tab && typeof tab.url === 'string' && tab.url.length <= 4096 &&
    (tab.id === undefined || (typeof tab.id === 'string' && /^tab-\d{1,8}$/.test(tab.id))) &&
    (tab.title === undefined || (typeof tab.title === 'string' && tab.title.length <= 300)) &&
    (tab.scrollX === undefined || (Number.isFinite(tab.scrollX) && tab.scrollX >= 0 && tab.scrollX <= 10_000_000)) &&
    (tab.scrollY === undefined || (Number.isFinite(tab.scrollY) && tab.scrollY >= 0 && tab.scrollY <= 10_000_000))
  );
}

module.exports = {
  safeTokenMatch,
  getContentType,
  allowedDownloadId,
  isValidRecoveryId,
  isPublicIpAddress,
  parsePublicHttpUrl,
  isSafePublicUrl,
  isValidCheckpointMetadata,
  normalizeTabIslands
};
