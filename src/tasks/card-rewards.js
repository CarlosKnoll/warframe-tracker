// Reward selection for task cards. The shared priority controls order only.
import { getIconPriority, getRewards } from './content.js';

export function cardRewards(taskId) {
  const data = getRewards(taskId);
  if (!data) return [];
  const rows = data.tabs.flatMap(tab => tab.groups.flatMap(group => group.rewards));
  const current = data.tabs.flatMap(tab => tab.groups
    .filter(group => group.id === 'current-week').flatMap(group => group.rewards));
  if (current.length) return current;
  if (taskId === 'weekly.descendia') {
    return data.tabs.find(tab => tab.id === 'sp')?.groups
      .find(group => group.id === 'weekly-floor21')?.rewards ?? [];
  }
  // Legacy cardOrder marks a manually maintained list. Its numeric values
  // no longer control ordering, and the whole list remains eligible.
  if (rows.some(row => Number.isInteger(row.cardOrder))) return rows;
  return [];
}

export function allTaskRewards(taskId) {
  return getRewards(taskId)?.tabs.flatMap(tab => tab.groups.flatMap(group => group.rewards)) ?? [];
}

// Drop tables can coexist with a manually updated card entry.
// Keep every Descendia tier, restricting only the rare tier to the
// manually reported Infernum 21 reward.
export function descendiaCardRewards(manual) {
  const data = getRewards('weekly.descendia');
  if (!data) return [];
  const canonical = name => String(name ?? '').trim().toLowerCase().replace(/\s+blueprint$/, '');
  const names = new Set(manual.map(row => canonical(row.name)));
  return data.tabs.flatMap(tab => tab.groups.flatMap(group => {
    if (group.id === 'weekly-floor21' || group.id === 'current-week') return [];
    if (group.id === 'rare') return group.rewards.filter(row => names.has(canonical(row.name)));
    return group.rewards;
  }));
}

export function taskDropRewards(taskId) {
  return getRewards(taskId)?.tabs.flatMap(tab => tab.groups
    .filter(group => group.kind === 'one' || group.rewards.some(row => row.chance != null))
    .flatMap(group => group.rewards)) ?? [];
}

export function orderCardRewards(rows, names = getIconPriority()) {
  const ranks = new Map(names.map((name, index) => [name.toLowerCase(), index]));
  const seen = new Set();
  return rows.filter(row => {
    const key = row.name?.trim().toLowerCase();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((row, index) => ({ row, index, rank: ranks.get(row.name.trim().toLowerCase()) }))
    .sort((a, b) => (a.rank ?? Infinity) - (b.rank ?? Infinity) || a.index - b.index)
    .map(entry => entry.row);
}

export function cardTextRewards(rows, names = getIconPriority()) {
  const ordered = orderCardRewards(rows, names);
  if (ordered.length <= 1) return ordered;
  const priority = new Set(names.map(name => name.toLowerCase()));
  const featured = ordered.filter(row => priority.has(row.name.trim().toLowerCase()));
  return featured.length ? featured : ordered;
}
