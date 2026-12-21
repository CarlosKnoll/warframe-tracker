// Task content is published independently of the web application.
// Content is a per-device cache, separate from synced task progress.
const read = key => {
  const value = localStorage.getItem(key);
  return value ? JSON.parse(value) : null;
};
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const BASE = 'https://raw.githubusercontent.com/CarlosKnoll/warframe-tracker-data/releases/v1/';
const CACHE_KEY = 'tasksContentV1';
const ID = /^(daily|weekly)\.[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHA = /^[a-f0-9]{40}$/;
let active = null;
let initialization;
let updating;

export function isTaskContent(value) {
  if (!value || value.schemaVersion !== 1 || typeof value.revision !== 'string' ||
      !SHA.test(value.revision) || value.sourceCommit !== value.revision ||
      !Array.isArray(value.catalog?.tasks) || !value.catalog.tasks.length ||
      !value.rewards?.rewards || typeof value.rewards.rewards !== 'object') return false;

  if (value.iconPriority != null) {
    const names = value.iconPriority.names;
    if (!Array.isArray(names) || !names.length ||
        names.some(name => typeof name !== 'string' || !name.trim()) ||
        new Set(names.map(name => name.toLowerCase())).size !== names.length) return false;
  }

  const ids = new Set();
  const orders = new Set();
  for (const task of value.catalog.tasks) {
    if (!task || !ID.test(task.id) || !task.id.startsWith(task.tier + '.') ||
        !['daily', 'weekly'].includes(task.tier) ||
        typeof task.labelKey !== 'string' || typeof task.descKey !== 'string' ||
        !Number.isInteger(task.sortOrder) || task.sortOrder < 0 ||
        ids.has(task.id) || orders.has(task.sortOrder)) return false;
    ids.add(task.id);
    orders.add(task.sortOrder);
    const tabs = value.rewards.rewards[task.id]?.tabs;
    if (!Array.isArray(tabs) || !tabs.length) return false;
    for (const tab of tabs) {
      if (!tab || typeof tab.id !== 'string' || !Array.isArray(tab.groups)) return false;
      for (const group of tab.groups) {
        if (!group || !Array.isArray(group.rewards) ||
            group.rewards.some(row => !row || typeof row.name !== 'string')) return false;
      }
    }
  }
  return Object.keys(value.rewards.rewards).every(id => ids.has(id));
}

export function manifestFiles(manifest) {
  if (!manifest || manifest.schemaVersion !== 1 || !SHA.test(manifest.revision) ||
      manifest.sourceCommit !== manifest.revision) return null;
  const prefix = 'revisions/' + manifest.revision + '/tasks/';
  if (manifest.files?.catalog !== prefix + 'catalog.json' ||
      manifest.files?.rewards !== prefix + 'rewards.json') return null;
  if (manifest.files.iconPriority != null && manifest.files.iconPriority !== prefix + 'icon-priority.json') return null;
  return manifest.files;
}

export function initializeTaskContent() {
  if (!initialization) {
    initialization = (async () => {
      try {
        const cached = await read(CACHE_KEY);
        if (isTaskContent(cached)) active = cached;
      } catch { /* A network download is required when no cached revision is available. */ }
    })();
  }
  return initialization;
}

async function fetchDocument(url) {
  return window.__TAURI_INTERNALS__.invoke('fetch_json', { url });
}

// Download a complete revision before replacing the active or cached content.
export function refreshTaskContent() {
  if (!updating) {
    updating = (async () => {
      await initializeTaskContent();
      try {
        const manifest = await fetchDocument(BASE + 'manifest.json');
        const files = manifestFiles(manifest);
        if (!files || manifest.revision === active?.revision) return false;
        const [catalog, rewards, iconPriority] = await Promise.all([
          fetchDocument(BASE + files.catalog),
          fetchDocument(BASE + files.rewards),
          files.iconPriority ? fetchDocument(BASE + files.iconPriority) : null
        ]);
        const next = { schemaVersion: 1, revision: manifest.revision,
          sourceCommit: manifest.sourceCommit, catalog, rewards, iconPriority };
        if (!isTaskContent(next)) return false;
        active = next;
        try { await write(CACHE_KEY, next); } catch { /* Still use the valid in-memory revision. */ }
        return true;
      } catch {
        return false;
      }
    })().finally(() => { updating = null; });
  }
  return updating;
}

export const hasTaskContent = () => active !== null;
export const getTaskDefinitions = () => active?.catalog.tasks ?? [];
export const getRewards = id => active?.rewards.rewards[id] ?? null;
export const getAllRewards = () => active?.rewards.rewards ?? {};
export const getIconPriority = () => active?.iconPriority?.names ?? [];
