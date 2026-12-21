import { state } from './state.js';
import { getTaskDefinitions } from './content.js';
import { getLanguage } from '../i18n.js';
import { getOwned } from '../lib/storage.js';

const invoke = window.__TAURI_INTERNALS__.invoke;

function getLastDailyReset() {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
}

function getLastWeeklyReset() {
  const now = new Date();
  const day = now.getUTCDay();
  const daysBack = day === 0 ? 6 : day - 1;
  const monday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - daysBack);
  return new Date(monday).toISOString();
}

export async function loadTasksCache() {
  const [raw, owned] = await Promise.all([invoke('load_tasks_cache'), getOwned()]);
  const defaults = getTaskDefinitions();

  // Build mastered set from owned store — used by renderer to mark mastered Baro weapons
  const mastered = owned?.masteryMastered ?? {};
  state.masteredSet = new Set(Object.keys(mastered));
  const currentDailyReset = getLastDailyReset();
  const currentWeeklyReset = getLastWeeklyReset();

  if (!raw || !Array.isArray(raw.tasks)) {
    // First run — seed from DEFAULT_TASKS, write to disk
    state.tasks = defaults.map(t => ({ ...t, custom: false, checked: false }));
    state.lastDailyReset = currentDailyReset;
    state.lastWeeklyReset = currentWeeklyReset;
    state.circuitObtained = [];
    state.alertsDone = {};
    state.worldstateCache = {};
    await saveTasksCache();
    return;
  }

  // Reset detection — same logic as before, but now acts on task objects
  const dailyExpired  = raw.lastDailyReset  !== currentDailyReset;
  const weeklyExpired = raw.lastWeeklyReset !== currentWeeklyReset;

  // Merge: built-in tasks may have been added in a new app version.
  // Walk the active definitions; if a matching id exists, keep its checked state.
  // If not found in raw.tasks, append the new default (unchecked).
  const cachedById = Object.fromEntries(raw.tasks.map(t => [t.id, t]));

  const builtIns = defaults.map(def => {
    const cached = cachedById[def.id];

    // Forma has its own 24h expiry tied to when the user checked it,
    // independent of the daily reset boundary. Evaluate it separately.
    if (def.id === 'daily.forma') {
      const formaExpiry = cached?.formaExpiry ?? null;
      const formaExpired = !formaExpiry || Date.now() >= new Date(formaExpiry).getTime();
      return {
        ...def,
        custom: false,
        checked: cached ? (formaExpired ? false : cached.checked) : false,
        formaExpiry: formaExpired ? null : formaExpiry,
      };
    }

    const shouldReset =
      (def.tier === 'daily'  && dailyExpired)  ||
      (def.tier === 'weekly' && weeklyExpired);
    return {
      ...def,
      custom: false,
      checked: cached ? (shouldReset ? false : cached.checked) : false,
    };
  });

  // Custom tasks: preserved as-is, except reset their checked state if tier expired
  const customs = raw.tasks
    .filter(t => t.custom === true)
    .map(t => ({
      ...t,
      checked: (
        (t.tier === 'daily'  && dailyExpired)  ||
        (t.tier === 'weekly' && weeklyExpired)
      ) ? false : t.checked,
    }));

  state.tasks = [...builtIns, ...customs];
  state.lastDailyReset = currentDailyReset;
  state.lastWeeklyReset = currentWeeklyReset;

  // circuitObtained is permanent — never reset, just carry forward as-is.
  // Guard against missing key in older cache files.
  state.circuitObtained = Array.isArray(raw.circuitObtained) ? raw.circuitObtained : [];

  // Ticked live alerts/events remain completed only until their own expiry.
  state.alertsDone = pruneAlertsDone(raw.alertsDone);

  // worldstateCache — absent in older cache files; treat missing as empty object.
  // Entries are validated lazily in fetchWorldstate(), so we just carry them forward as-is.
  state.worldstateCache = (raw.worldstateCache && typeof raw.worldstateCache === 'object' && !Array.isArray(raw.worldstateCache))
    ? raw.worldstateCache
    : {};

  // Always write back — timestamps may have updated, or merge may have added tasks
  await saveTasksCache();
}

export async function fetchWorldstate() {
  const BASE = 'https://api.warframestat.us';
  const lang = getLanguage();
  const now  = Date.now();

  const fetchJson = url => fetch(url).then(r => {
    if (!r.ok) throw new Error(`${r.status} ${r.statusText}`);
    return r.json();
  });

  const nextDailyReset = new Date(state.lastDailyReset);
  nextDailyReset.setUTCDate(nextDailyReset.getUTCDate() + 1);
  const nextWeeklyReset = new Date(state.lastWeeklyReset);
  nextWeeklyReset.setUTCDate(nextWeeklyReset.getUTCDate() + 7);

  const dailyExpiry  = nextDailyReset.toISOString();
  const weeklyExpiry = nextWeeklyReset.toISOString();

  // Language-aware helpers
  const getCacheKey = (endpoint) => `${endpoint}_${lang}`;
  
  const isFresh = (endpoint) => {
    const entry = state.worldstateCache[getCacheKey(endpoint)];
    if (!entry || !entry.validUntil || !entry.data) return false;
    return now < new Date(entry.validUntil).getTime();
  };

  const store = (endpoint, data, validUntil) => {
    state.worldstateCache[getCacheKey(endpoint)] = { data, validUntil };
  };

  // ── Per-endpoint fetch-or-reuse with language keys ──
  // failedAny: true if any stale endpoint failed to fetch (drives retry scheduling)
  // nextExpiry: nearest upcoming validUntil across all entries (drives expiry scheduling)

  let failedAny  = false;
  let nextExpiry = Infinity;

  const trackExpiry = (endpoint) => {
    const entry = state.worldstateCache[getCacheKey(endpoint)];
    if (entry?.validUntil) {
      const t = new Date(entry.validUntil).getTime();
      if (t > now) nextExpiry = Math.min(nextExpiry, t);
    }
  };

  // sortie — expires per its own API expiry field (16:00 UTC, not midnight)
  if (isFresh('sortie')) {
    state.sortieData = state.worldstateCache[getCacheKey('sortie')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/${lang}/sortie`);
      state.sortieData = data;

      store('sortie', data, data.expiry ?? dailyExpiry);
    } catch {
      state.sortieData = null;
      failedAny = true;
    }
  }
  trackExpiry('sortie');

  // archonHunt — weekly
  if (isFresh('archonHunt')) {
    state.archonHuntData = state.worldstateCache[getCacheKey('archonHunt')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/${lang}/archonHunt`);
      state.archonHuntData = data;
      store('archonHunt', data, weeklyExpiry);
    } catch {
      state.archonHuntData = null;
      failedAny = true;
    }
  }
  trackExpiry('archonHunt');

  // steelPath — weekly
  if (isFresh('steelPath')) {
    state.steelPathData = state.worldstateCache[getCacheKey('steelPath')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/${lang}/steelPath`);
      state.steelPathData = data;
      store('steelPath', data, weeklyExpiry);
    } catch {
      state.steelPathData = null;
      failedAny = true;
    }
  }
  trackExpiry('steelPath');

  // duviriCycle — weekly
  if (isFresh('duviriCycle')) {
    state.duviriCycleData = state.worldstateCache[getCacheKey('duviriCycle')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/${lang}/duviriCycle`);
      state.duviriCycleData = data;
      store('duviriCycle', data, weeklyExpiry);
    } catch {
      state.duviriCycleData = null;
      failedAny = true;
    }
  }
  trackExpiry('duviriCycle');

  // calendar — weekly
  if (isFresh('calendar')) {
    state.calendarData = state.worldstateCache[getCacheKey('calendar')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/pc/calendar?language=${encodeURIComponent(lang)}`);
      state.calendarData = data;
      store('calendar', data, weeklyExpiry);
    } catch {
      state.calendarData = null;
      failedAny = true;
    }
  }
  trackExpiry('calendar');

  // archimedeas — weekly
  if (isFresh('archimedeas')) {
    state.archimedeasData = state.worldstateCache[getCacheKey('archimedeas')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/${lang}/archimedeas/`);
      state.archimedeasData = data;
      store('archimedeas', data, weeklyExpiry);
    } catch {
      state.archimedeasData = null;
      failedAny = true;
    }
  }
  trackExpiry('archimedeas');

  // baro — expiry driven by activation/expiry window in the response
  if (isFresh('baro')) {
    state.baroData = state.worldstateCache[getCacheKey('baro')].data;
  } else {
    try {
      const data = await fetchJson(`${BASE}/en/voidTrader`);
      state.baroData = data;
      let baroValidUntil = dailyExpiry;
      if (data?.activation && data?.expiry) {
        const activation = new Date(data.activation).getTime();
        const expiry     = new Date(data.expiry).getTime();
        if (now < activation)  baroValidUntil = data.activation;
        else if (now < expiry) baroValidUntil = data.expiry;
      }
      store('baro', data, baroValidUntil);
    } catch {
      state.baroData = null;
      failedAny = true;
    }
  }
  trackExpiry('baro');

  // forma — not a worldstate fetch, but its expiry also feeds the refresh timer
  const formaTask = state.tasks.find(t => t.id === 'daily.forma');
  if (formaTask?.formaExpiry) {
    const t = new Date(formaTask.formaExpiry).getTime();
    if (t > now) nextExpiry = Math.min(nextExpiry, t);
  }

  await saveTasksCache();

  return {
    failedAny,
    nextExpiry: nextExpiry === Infinity ? null : nextExpiry,
  };
}

// Unchecks any tasks whose linked liveData endpoint has expired in the worldstate cache.
// Called by the expiry timer before fetchWorldstate so the render reflects the reset.
export function resetExpiredTasks() {
  const now  = Date.now();
  const lang = getLanguage();
  state.tasks.forEach(task => {
    if (!task.liveData) return;
    const endpoint = task.liveData.split('.')[0]; // handles 'archimedea.deepa' etc.
    const entry = state.worldstateCache[`${endpoint}_${lang}`];
    if (entry?.validUntil && now >= new Date(entry.validUntil).getTime()) {
      task.checked = false;
    }
  });
}

export async function saveTasksCache({ fromSync = false } = {}) {
  const payload = {
    lastDailyReset: state.lastDailyReset,
    lastWeeklyReset: state.lastWeeklyReset,
    tasks: state.tasks,
    circuitObtained: state.circuitObtained,
    alertsDone: state.alertsDone,
    worldstateCache: state.worldstateCache,
  };
  await invoke('save_tasks_cache', { data: payload });
  if (!fromSync) {
    const { schedulePush } = await import('../lib/sync.js');
    schedulePush();
  }
}

export async function addCustomTask(customLabel, tier, group = null, shards = null) {
  const newTask = {
    id: `custom.${Date.now()}`,
    tier,
    group,
    shards,
    subgroup: null,
    pulsesCost: null,
    labelKey: null,
    descKey: null,
    liveData: null,
    custom: true,
    customLabel,
    checked: false,
  };
  state.tasks.push(newTask);
  await saveTasksCache();
  return newTask;
}

export async function removeCustomTask(taskId) {
  state.tasks = state.tasks.filter(t => t.id !== taskId);
  await saveTasksCache();
}

export async function toggleTask(taskId) {
  const task = state.tasks.find(t => t.id === taskId);
  if (!task) return;
  task.checked = !task.checked;

  if (task.id === 'daily.forma') {
    task.formaExpiry = task.checked
      ? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
      : null;
  }

  await saveTasksCache();
}


// ── Live alert/event completion ───────────────────────────────────────────────
const ALERT_DONE_FALLBACK_MS = 14 * 24 * 60 * 60 * 1000;

function pruneAlertsDone(map) {
  const out = {};
  if (!map || typeof map !== 'object' || Array.isArray(map)) return out;
  const now = Date.now();
  for (const [id, expiry] of Object.entries(map)) {
    if (Number.isFinite(expiry) && expiry > now) out[id] = expiry;
  }
  return out;
}

export function isAlertDone(alertId) {
  const expiry = state.alertsDone?.[alertId];
  return Number.isFinite(expiry) && expiry > Date.now();
}

export async function toggleAlertDone(alertId, expiryMs) {
  state.alertsDone = pruneAlertsDone(state.alertsDone);
  const nowDone = !(alertId in state.alertsDone);
  if (nowDone) {
    state.alertsDone[alertId] = Number.isFinite(expiryMs) && expiryMs > Date.now()
      ? expiryMs
      : Date.now() + ALERT_DONE_FALLBACK_MS;
  } else {
    delete state.alertsDone[alertId];
  }
  await saveTasksCache();
  return nowDone;
}

export async function toggleCircuitWeapon(weaponName) {
  const idx = state.circuitObtained.indexOf(weaponName);
  if (idx === -1) {
    state.circuitObtained.push(weaponName);
  } else {
    state.circuitObtained.splice(idx, 1);
  }
  await saveTasksCache();
}