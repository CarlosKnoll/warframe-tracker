// Runtime state — populated by loader.js from the cache file.
// renderer.js reads ONLY from here, never from DEFAULT_TASKS.
export const state = {
  tasks: [],                // merged array (built-ins + customs), loaded from disk
  lastDailyReset: null,
  lastWeeklyReset: null,
  sortieData: null,
  archonHuntData: null,
  steelPathData: null,
  duviriCycleData: null,
  calendarData: null,
  archimedeasData: null,
  baroData: null,
  baroNewItemsSnapshot: null,
  circuitObtained: [],
  alertsDone: {},           // { [alertId]: expiryMs } — live alerts the user ticked (synced inside tasksCache)
  worldstateCache: {},
  masteredSet: new Set(),   // uniqueNames of mastered items, loaded from owned store
};