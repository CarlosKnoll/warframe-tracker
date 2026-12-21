import { loadTasksCache, saveTasksCache, fetchWorldstate, resetExpiredTasks } from './loader.js';
import { renderTasks } from './renderer.js';
import { state } from './state.js';
import { hasTaskContent, initializeTaskContent, refreshTaskContent } from './content.js';
import { tf } from './helpers.js';

const RETRY_INTERVAL_MS = 60_000;

let retryTimeout  = null;
let expiryTimeout = null;

// ── Retry scheduling (failed fetches only) ────────────────────────────────────
// Fires only when at least one stale endpoint failed to fetch.

export function stopWorldstateRetry() {
  if (retryTimeout !== null) {
    clearTimeout(retryTimeout);
    retryTimeout = null;
  }
}

function scheduleRetry() {
  stopWorldstateRetry();
  retryTimeout = setTimeout(async () => {
    retryTimeout = null;
    const result = await fetchWorldstate();
    renderTasks();
    scheduleExpiryRefresh(result.nextExpiry);
    if (result.failedAny) scheduleRetry();
  }, RETRY_INTERVAL_MS);
}

// ── Expiry scheduling (cache rotation) ───────────────────────────────────────
// Fires at the nearest upcoming validUntil across all cached entries + forma.
// When it fires, it does a full fetch+render cycle, then reschedules itself.

function stopExpiryRefresh() {
  if (expiryTimeout !== null) {
    clearTimeout(expiryTimeout);
    expiryTimeout = null;
  }
}

function scheduleExpiryRefresh(nextExpiryMs) {
  stopExpiryRefresh();
  if (nextExpiryMs === null) return;

  const delay = nextExpiryMs - Date.now();
  if (delay <= 0) return; // already past — next fetchWorldstate will handle it

  expiryTimeout = setTimeout(async () => {
    expiryTimeout = null;
    await loadTasksCache();
    resetExpiredTasks();
    const result = await fetchWorldstate();
    renderTasks();
    scheduleExpiryRefresh(result.nextExpiry);
    if (result.failedAny) scheduleRetry();
  }, delay);
}

// ── Init / refresh ────────────────────────────────────────────────────────────

function showContentUnavailable() {
  const container = document.querySelector('#tasksSection .tasks-content');
  if (!container) return;
  const message = document.createElement('p');
  message.textContent = tf('tabs.tasks.ui.rewards.content_unavailable', 'Task data is unavailable. Connect to load it.');
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = tf('tabs.tasks.ui.rewards.retry', 'Retry');
  retry.onclick = () => { void initTasks(); };
  container.replaceChildren(message, retry);
}

export async function initTasks() {
  await initializeTaskContent();
  if (!hasTaskContent()) await refreshTaskContent();
  if (!hasTaskContent()) {
    showContentUnavailable();
    return;
  }
  // 1. Load + validate cache from disk (resets stale tiers)
  await loadTasksCache();

  // 2. Initial render with static data immediately
  renderTasks();

  // 3. Fetch live worldstate — re-render when done
  const result = await fetchWorldstate();
  renderTasks();
  scheduleExpiryRefresh(result.nextExpiry);
  if (result.failedAny) scheduleRetry();

  // Apply a complete new revision in the background, preserving user state.
  void refreshTaskContent().then(async changed => {
    if (changed) {
      await loadTasksCache();
      renderTasks();
    }
  }).catch(err => console.warn('[tasks] content refresh failed', err));
}

// Called when the user re-enters the tasks tab after having left,
// and by reloadFromStorage in main.js after a sync pull.
export async function refreshTasks() {
  if (!hasTaskContent()) return initTasks();
  stopWorldstateRetry();
  stopExpiryRefresh();
  await loadTasksCache();           // re-read IndexedDB so synced data is picked up
  const result = await fetchWorldstate();
  renderTasks();
  scheduleExpiryRefresh(result.nextExpiry);
  if (result.failedAny) scheduleRetry();
}

window.addEventListener('langchange', async () => {
  stopExpiryRefresh();
  const result = await fetchWorldstate();
  renderTasks();
  scheduleExpiryRefresh(result.nextExpiry);
  if (result.failedAny) scheduleRetry();
});

export { renderTasks, stopExpiryRefresh };
export { addCustomTask, removeCustomTask } from './loader.js';

// Recompute card cycles once the asset manifest is available or changes.
window.addEventListener('wf-icons-changed', () => { void renderTasks(); });
