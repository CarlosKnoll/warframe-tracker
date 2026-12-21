import test from 'node:test';
import assert from 'node:assert/strict';

const revision = 'a'.repeat(40);
const prefix = 'revisions/' + revision + '/tasks/';
const manifest = {
  schemaVersion: 1, revision, sourceCommit: revision,
  files: { catalog: prefix + 'catalog.json', rewards: prefix + 'rewards.json',
    iconPriority: prefix + 'icon-priority.json' }
};
const catalog = { tasks: [{ id: 'weekly.descendia', tier: 'weekly', sortOrder: 0,
  labelKey: 'label', descKey: 'description' }] };
const rewards = { rewards: { 'weekly.descendia': { tabs: [{ id: 'sp', groups: [
  { id: 'weekly-floor21', rewards: [{ name: 'Eidolon Lens' }] },
  { id: 'rare', rewards: [{ name: 'Eidolon Lens' }, { name: 'Archon Shard' }] },
  { id: 'common', rewards: [{ name: 'Forma' }, { name: 'Forma' }] }
] }] } } };
const iconPriority = { names: ['Eidolon Lens', 'Forma'] };
const valid = { schemaVersion: 1, revision, sourceCommit: revision, catalog, rewards, iconPriority };

test('validates complete revisions and preserves active content on failed refresh', async () => {
  const documents = new Map([
    ['manifest.json', manifest], ['catalog.json', catalog],
    ['rewards.json', rewards], ['icon-priority.json', iconPriority]
  ]);
  const calls = [];
  const storage = new Map();
  globalThis.localStorage = {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value)
  };
  globalThis.window = { __TAURI_INTERNALS__: { invoke: async (command, { url }) => {
    assert.equal(command, 'fetch_json');
    calls.push(url);
    const doc = documents.get(url.split('/').at(-1));
    if (!doc) throw new Error('unavailable');
    return doc;
  } } };
  const content = await import('../src/tasks/content.js');
  assert.equal(content.isTaskContent(valid), true);
  assert.equal(content.isTaskContent({ ...valid, sourceCommit: 'bad' }), false);
  assert.equal(content.manifestFiles({ ...manifest, files: { ...manifest.files, catalog: '../catalog.json' } }), null);
  assert.equal(await content.refreshTaskContent(), true);
  assert.equal(calls.length, 4);
  assert.equal(JSON.parse(storage.get('tasksContentV1')).revision, revision);
  const reloaded = await import('../src/tasks/content.js?reload');
  await reloaded.initializeTaskContent();
  assert.equal(reloaded.getTaskDefinitions()[0].id, 'weekly.descendia');
  assert.equal(content.getTaskDefinitions()[0].id, 'weekly.descendia');
  assert.equal(await content.refreshTaskContent(), false);

  const next = 'b'.repeat(40);
  documents.set('manifest.json', { ...manifest, revision: next, sourceCommit: next,
    files: Object.fromEntries(Object.entries(manifest.files).map(([k, v]) => [k, v.replace(revision, next)])) });
  documents.delete('rewards.json');
  assert.equal(await content.refreshTaskContent(), false);
  assert.equal(content.getRewards('weekly.descendia'), rewards.rewards['weekly.descendia']);

  const cards = await import('../src/tasks/card-rewards.js');
  assert.deepEqual(cards.cardRewards('weekly.descendia').map(r => r.name), ['Eidolon Lens']);
  assert.deepEqual(cards.descendiaCardRewards(cards.cardRewards('weekly.descendia')).map(r => r.name),
    ['Eidolon Lens', 'Forma', 'Forma']);
  assert.deepEqual(cards.orderCardRewards([{ name: 'Other' }, { name: 'Forma' }, { name: 'Forma' },
    { name: 'Eidolon Lens' }]).map(r => r.name), ['Eidolon Lens', 'Forma', 'Other']);
});
