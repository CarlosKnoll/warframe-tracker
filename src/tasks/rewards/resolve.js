// src/tasks/rewards/resolve.js
//
// Runtime glue between the reward data files and the rest of the app:
//   rewardLabel(name)        translated item name (falls back to the English name)
//   liveOptions / liveRows   this week's values from the API (Circuit picks, Teshin's offer)
//   currentArchon / matchesWhen   which Archon is up → hide the other Archons' shards
//   resolveTaskIconKey(s)    icon(s) for a task: static key, derived from live data, or shard cycle
//   createTaskIcon / createRewardIcon   build the <img> (or the cycling <span>) for those

import { t } from '../../i18n.js';
import { state } from '../state.js';
import { tf } from '../helpers.js';
import { createIconSpec, createCyclingIcon, hasIcon } from '../../lib/icons.js';
import { allTaskRewards, cardRewards, cardTextRewards, descendiaCardRewards, orderCardRewards, taskDropRewards } from '../card-rewards.js';
import { iconKeyForReward } from './icon-rules.js';
import { getRewards, getAllRewards } from './index.js';

// ─── Names ─────────────────────────────────────────────────────────────────────
// First namespace that has the name wins; these are the places the app already translates
// item names, plus tabs.tasks.ui.rewards.item for names that exist nowhere else.
const NAME_NAMESPACES = [
  'tabs.tasks.ui.rewards.item',
  'tabs.tasks.ui.calendar.item',
  'tabs.tasks.ui.steelpath.item',
  'tabs.tasks.ui.baro.item.resource',
  'general.game.arcane',
  'general.game.arsenal',
];

// Every t() miss scans the whole locale tree (i18n.js suffix search), and most reward names
// miss in most namespaces — so labels are cached, and the cache is cleared when the language changes.
const labelCache = new Map();
if (typeof window !== 'undefined') window.addEventListener('langchange', () => labelCache.clear());

export function rewardLabel(name) {
  if (labelCache.has(name)) return labelCache.get(name);
  let label = name;
  for (const ns of NAME_NAMESPACES) {
    const key = `${ns}.${name}`;
    const out = t(key);
    if (out !== key) { label = out; break; }
  }
  labelCache.set(name, label);
  return label;
}

// ─── Live (API) values ─────────────────────────────────────────────────────────

function circuitChoices(category) {
  const choices = state.duviriCycleData?.choices;
  const entry = Array.isArray(choices) ? choices.find(c => c.category === category) : null;
  return Array.isArray(entry?.choices) && entry.choices.length ? entry.choices : null;
}

export function liveOptions(kind) {
  switch (kind) {
    case 'circuit.normal':  return circuitChoices('normal');
    case 'circuit.hard':    return circuitChoices('hard');
    case 'teshin.rotation': {
      const name = state.steelPathData?.currentReward?.name;
      return name ? [name] : null;
    }
    default: return null;
  }
}

// Reward rows built from the API itself (used by `liveOnly` groups). `sub` is already-translated
// text shown under the name. null = the API has nothing, so the caller falls back to the data file.
export function liveRows(kind) {
  if (kind !== 'teshin.rotation') return null;
  const offer = state.steelPathData?.currentReward;
  if (!offer?.name) return null;
  const essence = tf('tabs.tasks.ui.steelpath.essence', 'Steel Essence');
  return [{ name: offer.name, ...(offer.cost != null ? { sub: `${offer.cost} ${essence}` } : {}) }];
}

// ─── This week's Archon ────────────────────────────────────────────────────────
// `boss` is localised ("Archon Amar" / "Arconte Amar"), the Archon's own name is not.
const ARCHON_SHARD = { amar: 'crimson', nira: 'amber', boreal: 'azure' };

export function currentArchon() {
  const text = String(state.archonHuntData?.boss ?? '').toLowerCase();
  return Object.keys(ARCHON_SHARD).find(name => text.includes(name)) ?? null;
}

export function currentArchonShard() {
  const color = ARCHON_SHARD[currentArchon()];
  if (!color) return null;
  return { name: color[0].toUpperCase() + color.slice(1) + ' Archon Shard' };
}

// Reward rows can say `when: 'archon.nira'`. Unknown week (API down) → show everything.
export function matchesWhen(cond) {
  const [ns, value] = String(cond).split('.');
  if (ns !== 'archon') return true;
  const current = currentArchon();
  return current === null || current === value;
}

// ─── Archon shard icons ────────────────────────────────────────────────────────

const SHARD_ORDER = ['crimson', 'amber', 'azure', 'emerald', 'topaz', 'violet'];
const shardKey = (color, tauforged = false) => `reward.${tauforged ? 'tauforged-' : ''}${color}-archon-shard`;

// The game's INTERNAL shard names (…/NarmerSorties/ArchonCrystal<X>[Mythic]) — not the display names:
//   Amar → Crimson · Nira → Amber · Boreal → Azure · Green → Emerald · Orange → Topaz · Violet → Violet
//   "Mythic" suffix = Tauforged
const INTERNAL_SHARD_COLOR = {
  Amar: 'crimson', Nira: 'amber', Boreal: 'azure', Green: 'emerald', Orange: 'topaz', Violet: 'violet',
};

export function shardKeyFromUniqueName(uniqueName) {
  const m = String(uniqueName ?? '').match(/ArchonCrystal(Amar|Nira|Boreal|Green|Orange|Violet)?(Mythic)?$/);
  if (!m || !m[1]) return null;          // bare "ArchonCrystal" = colour unknown
  return shardKey(INTERNAL_SHARD_COLOR[m[1]], !!m[2]);
}

// Resolve a reward to one or more icon specifications.
export function rewardIconSpecs(reward) {
  if (reward.icon) return [reward.icon];
  const name = reward.name ?? '';
  if (/^(?:tauforged )?archon shard$/i.test(name) && Array.isArray(reward.options)) {
    const keys = reward.options.map(o => o.toLowerCase()).filter(o => SHARD_ORDER.includes(o))
      .map(o => shardKey(o, /^tauforged/i.test(name)));
    if (keys.length) return keys;
  }
  const blueprint = name.match(/^(.+?)\s+blueprint$/i);
  if (blueprint) {
    const key = iconKeyForReward(blueprint[1]);
    if (key && key !== 'reward.warframe-blueprint') {
      return [{ background: 'reward.warframe-blueprint', key }];
    }
  }
  const key = iconKeyForReward(name);
  return key ? [key] : [];
}

// ─── Task icons ────────────────────────────────────────────────────────────────

// Calendar uses "Archon Crystal" names and supplies the item path separately.
function calendarShardReward(event) {
  const raw = typeof event.reward === 'string' ? event.reward : '';
  let icon = shardKeyFromUniqueName(event.uniqueName);
  if (!icon && /archon (?:crystal|shard)/i.test(raw)) {
    const color = raw.match(/\b(crimson|amber|azure|emerald|topaz|violet|amar|nira|boreal|green|orange)\b/i)?.[1]?.toLowerCase();
    const mapped = { amar: 'crimson', nira: 'amber', boreal: 'azure', green: 'emerald', orange: 'topaz' };
    const normalized = mapped[color] ?? color;
    if (SHARD_ORDER.includes(normalized)) icon = shardKey(normalized, /tauforged|mythic/i.test(raw));
  }
  if (icon) {
    const match = icon.match(/^reward\.(tauforged-)?([a-z]+)-archon-shard$/);
    const color = match[2][0].toUpperCase() + match[2].slice(1);
    return { name: (match[1] ? 'Tauforged ' : '') + color + ' Archon Shard', icon };
  }
  if (/archon (?:crystal|shard)/i.test(raw)) return { name: 'Archon Shard', icon: 'ui.unknown' };
  return null;
}

// Only prize events reported by the live calendar are eligible for the card.
export function calendarPrizeRewards(cal) {
  if (!Array.isArray(cal?.days)) return [];
  return cal.days.flatMap(day => Array.isArray(day.events) ? day.events : [])
    .filter(event => event?.type === 'Big Prize!')
    .flatMap(event => {
      const shard = calendarShardReward(event);
      if (shard) return [shard];
      return typeof event.reward === 'string' && event.reward ? [{ name: event.reward }] : [];
    });
}

// Expand generic shard rows so each colour can be ordered and deduplicated.
function expandCardRewards(rows) {
  return rows.flatMap(row => {
    if (row.icon || !/^(?:tauforged )?archon shard$/i.test(row.name ?? '') ||
        !Array.isArray(row.options)) return [row];
    const colors = row.options.map(color => color.toLowerCase()).filter(color => SHARD_ORDER.includes(color));
    if (!colors.length) return [row];
    const { options, ...rest } = row;
    return colors.map(color => ({
      ...rest,
      name: (/^tauforged/i.test(row.name) ? 'Tauforged ' : '') +
        color[0].toUpperCase() + color.slice(1) + ' Archon Shard'
    }));
  });
}

// Choose the available source before ordering. Live rotations replace their
// static pools, while live Archon identity filters the conditional reward rows.
function taskCardSource(task) {
  if (task.liveData === 'steelPath') {
    const offer = state.steelPathData?.currentReward;
    return { rows: offer?.name ? [{ name: offer.name }] : [], showText: true };
  }
  if (task.liveData === 'calendar') {
    return { rows: calendarPrizeRewards(state.calendarData), showText: true };
  }
  if (task.liveData === 'duviriCycle') {
    const choices = state.duviriCycleData?.choices;
    const rows = Array.isArray(choices) ? choices.flatMap(entry =>
      Array.isArray(entry.choices) ? entry.choices.map(name => ({ name })) : []) : [];
    return { rows, showText: false };
  }
  if (task.liveData === 'archonHunt') {
    const shard = currentArchonShard();
    const rows = allTaskRewards(task.id).filter(row => {
      if (!row.when) return true;
      return currentArchon() !== null && matchesWhen(row.when);
    });
    return { rows, textRows: shard ? [shard] : [], showText: true };
  }
  const manual = cardRewards(task.id);
  if (task.id === 'weekly.descendia') {
    return { rows: descendiaCardRewards(manual), textRows: manual, showText: true };
  }
  if (manual.length) {
    return { rows: [...manual, ...taskDropRewards(task.id)], textRows: manual, showText: true };
  }
  const rows = allTaskRewards(task.id).filter(row => {
    if (!row.when) return true;
    return currentArchon() !== null && matchesWhen(row.when);
  });
  return { rows, showText: false };
}

function cardIconSpecs(row) {
  if (!row.icon && /^(?:tauforged )?archon shard$/i.test(row.name ?? '') && !row.options?.length) return [];
  return rewardIconSpecs(row).flatMap(spec => {
    if (typeof spec === 'string') {
      return spec !== 'ui.unknown' && spec !== 'reward.warframe-blueprint' && hasIcon(spec) ? [spec] : [];
    }
    if (!hasIcon(spec.key)) return [];
    return hasIcon(spec.background) ? [spec] : [spec.key];
  });
}

export function taskCardPresentation(task) {
  const source = taskCardSource(task);
  const rows = expandCardRewards(source.rows);
  const icons = [];
  const seen = new Set();
  for (const row of orderCardRewards(rows)) {
    for (const spec of cardIconSpecs(row)) {
      const key = JSON.stringify(spec);
      if (!seen.has(key)) { seen.add(key); icons.push(spec); }
    }
  }
  const textRows = source.textRows ? expandCardRewards(source.textRows) : rows;
  return { icons, rewards: source.showText ? cardTextRewards(textRows) : [], showText: source.showText };
}

export function resolveTaskIconKeys(task) {
  const { icons } = taskCardPresentation(task);
  return icons.length ? icons : task.icon ? [task.icon] : [];
}

// Every icon key the Tasks tab can show: task icons, every reward row, and all Archon shards
// (Calendar / Archon Hunt / cycling cards can land on any colour). Fed to preloadIcons().
export function collectTaskIconKeys() {
  const keys = new Set(['ui.unknown']);
  state.tasks.forEach(task => task.icon && keys.add(task.icon));
  for (const color of SHARD_ORDER) { keys.add(shardKey(color)); keys.add(shardKey(color, true)); }
  for (const data of Object.values(getAllRewards())) {
    for (const tab of data.tabs) for (const group of tab.groups) for (const r of group.rewards) {
      for (const spec of rewardIconSpecs(r)) {
        if (typeof spec === 'string') keys.add(spec);
        else { keys.add(spec.background); keys.add(spec.key); }
      }
    }
  }
  return [...keys];
}

export function createTaskIcon(task, opts) {
  const keys = resolveTaskIconKeys(task);
  return keys.length > 1 ? createCyclingIcon(keys, opts) : createIconSpec(keys[0] ?? null, opts);
}

// Reward rows use the same icon rules and layers as card highlights.
export function createRewardIcon(reward, opts) {
  const specs = rewardIconSpecs(reward);
  return specs.length > 1 ? createCyclingIcon(specs, opts) : createIconSpec(specs[0] ?? null, opts);
}
