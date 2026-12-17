'use strict';

const crypto = require('node:crypto');
const net = require('node:net');
const { parsePublicHttpUrl, isPublicIpAddress } = require('./utils');

const MAX_WORKSPACES = 25;
const MAX_VERSIONS = 10;
const MAX_TABS = 8;
const MAX_NAME = 48;

function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME) : '';
}

function validateSnapshot(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, error: 'Workspace snapshot is required.' };
  const tabs = value.tabs;
  if (!Array.isArray(tabs) || tabs.length < 1 || tabs.length > MAX_TABS) return { ok: false, error: `A workspace must contain 1–${MAX_TABS} tabs.` };
  if (!Number.isInteger(value.activeTabIndex) || value.activeTabIndex < 0 || value.activeTabIndex >= tabs.length) return { ok: false, error: 'Active tab selection is invalid.' };
  const seen = new Set();
  for (let index = 0; index < tabs.length; index++) {
    const tab = tabs[index];
    if (!tab || typeof tab !== 'object' || typeof tab.url !== 'string' || tab.url.length > 4096) return { ok: false, error: 'A tab contains invalid data.' };
    const isBlank = tab.url === 'about:blank';
    const parsed = isBlank ? null : parsePublicHttpUrl(tab.url);
    if (!isBlank && !parsed) return { ok: false, error: 'Workspaces can only contain public HTTP or HTTPS URLs without embedded credentials.' };
    if (parsed && net.isIP(parsed.hostname) && !isPublicIpAddress(parsed.hostname)) return { ok: false, error: 'Private or reserved IP addresses cannot be saved in a workspace.' };
    const id = typeof tab.id === 'string' && /^tab-\d{1,8}$/.test(tab.id) ? tab.id : `tab-${index + 1}`;
    if (seen.has(id)) return { ok: false, error: 'Tab identifiers must be unique.' };
    seen.add(id);
  }
  const zoom = value.browserZoom === undefined ? 80 : value.browserZoom;
  if (!Number.isInteger(zoom) || zoom < 30 || zoom > 200) return { ok: false, error: 'Browser zoom must be between 30 and 200.' };
  const islands = Array.isArray(value.tabIslands) ? value.tabIslands.slice(0, MAX_TABS).map((island) => ({
    id: typeof island?.id === 'string' ? island.id.slice(0, 80) : crypto.randomUUID(),
    name: cleanName(island?.name) || 'Tab island',
    color: typeof island?.color === 'string' && /^#[0-9a-f]{6}$/i.test(island.color) ? island.color : '#8b5cf6',
    tabIds: Array.isArray(island?.tabIds) ? island.tabIds.filter((id) => seen.has(id)).slice(0, MAX_TABS) : [],
    collapsed: Boolean(island?.collapsed)
  })).filter((island) => island.tabIds.length > 0) : [];
  return { ok: true, snapshot: {
    tabs: tabs.map((tab, index) => ({ id: typeof tab.id === 'string' && /^tab-\d{1,8}$/.test(tab.id) ? tab.id : `tab-${index + 1}`, title: String(tab.title || tab.url).slice(0, 300), url: tab.url })),
    activeTabIndex: value.activeTabIndex,
    browserZoom: zoom,
    tabIslands: islands
  } };
}

function validateWorkspaceName(value) {
  const name = cleanName(value);
  return name ? { ok: true, name } : { ok: false, error: 'Workspace name is required.' };
}

function createWorkspace(name, snapshot, now = Date.now()) {
  return {
    id: crypto.randomUUID(), name,
    createdAt: now, updatedAt: now,
    versions: [{ id: crypto.randomUUID(), createdAt: now, snapshot }]
  };
}

function appendVersion(workspace, snapshot, now = Date.now()) {
  const versions = [...workspace.versions, { id: crypto.randomUUID(), createdAt: now, snapshot }].slice(-MAX_VERSIONS);
  return { ...workspace, versions, updatedAt: now };
}

module.exports = { MAX_WORKSPACES, MAX_VERSIONS, MAX_TABS, validateSnapshot, validateWorkspaceName, createWorkspace, appendVersion };
