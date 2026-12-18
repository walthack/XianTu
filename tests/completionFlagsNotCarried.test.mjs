// 完成条件不得落在跨关携带的键上（总策划 2026-12-18 20:13 代定，PR #261）。
// 原因：重入一关时 strictInitializer 会按编年史把已完成拍的完成条件（flags.* eq）写回 runtime.flags。
// 完成条件若用了人物状态、世界线旗标这类跨关携带的键，重入会把它写回旧值。
// 「跨关携带」的判断直接取 strictInitializer.ts 里 isWorldlineFlagKey 的函数体（该函数未导出，本轮不改运行时代码）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const { LINE_FLAG_PREFIX } = await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
const { DEADLINE_FLAG_PREFIX } = await loadTs('../src/modules/scenarioMods/progressDeadlines.ts');

const initializerSource = readFileSync(new URL('../src/modules/scenarioMods/strictInitializer.ts', import.meta.url), 'utf8');
const body = initializerSource.match(/\nfunction isWorldlineFlagKey\([^)]*\): boolean \{\n([\s\S]*?)\n\}\n/)?.[1];
assert.ok(body, 'strictInitializer.ts 里找不到 isWorldlineFlagKey，本测试的取法要跟着改');
const predicate = new Function('key', 'persistentContractFlags', 'contentPackConsequenceFlagIds', 'LINE_FLAG_PREFIX', 'DEADLINE_FLAG_PREFIX', body);
const isCarried = key => predicate(key, P.contentPackPersistentFlagIds(), P.contentPackConsequenceFlagIds, LINE_FLAG_PREFIX, DEADLINE_FLAG_PREFIX);

const data = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const mods = [
  ...readdirSync(data).filter(f => f.endsWith('.json')).map(f => P.applyContentPackOverlays(JSON.parse(readFileSync(new URL(f, data))))),
  ...P.CONTENT_PACKS.stages,
];
const carriedCompletions = stages => stages.flatMap(m => m.scenario.events.flatMap(e => (e.completion || [])
  .filter(c => c.path.startsWith('flags.') && isCarried(c.path.slice('flags.'.length)))
  .map(c => `${m.manifest.id} ${e.id} ${c.path}`)));

test('取到的判断可用：人物状态、世界线旗标、内容包常驻旗标算跨关携带，拍完成标记不算', () => {
  for (const key of ['character.x.status', 'branch.x', 'scene.x', 'x.void', 'world.baihu.x', `${LINE_FLAG_PREFIX}x.outcome`, `${DEADLINE_FLAG_PREFIX}x.state`]) {
    assert.equal(isCarried(key), true, key);
  }
  const persistent = [...P.contentPackPersistentFlagIds()];
  assert.ok(persistent.length > 0);
  for (const key of persistent) assert.equal(isCarried(key), true, key);
  assert.equal(isCarried('event.x.done'), false);
});

test('全部内置关与内容包关：没有一条完成条件用跨关携带的键', () => {
  assert.ok(mods.length >= 38, `关数 ${mods.length}`);
  assert.ok(mods.flatMap(m => m.scenario.events.flatMap(e => e.completion || [])).length >= 589);
  assert.deepEqual(carriedCompletions(mods), []);
});

test('反例：完成条件写成人物状态或常驻旗标会被抓到', () => {
  const [persistentKey] = P.contentPackPersistentFlagIds();
  const stage = (path) => ({ manifest: { id: 'x.stage' }, scenario: { events: [{ id: 'x.event', completion: [{ path, operator: 'eq', value: 'dead' }] }] } });
  assert.deepEqual(carriedCompletions([stage('flags.character.x.status')]), ['x.stage x.event flags.character.x.status']);
  assert.deepEqual(carriedCompletions([stage(`flags.${persistentKey}`)]), [`x.stage x.event flags.${persistentKey}`]);
  assert.deepEqual(carriedCompletions([stage('flags.event.x.done')]), []);
});
