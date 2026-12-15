import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const { syncPlayerLedgers } = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const { evaluateLedgerCondition } = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const { applyLoadRepairs } = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { parseScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave, transitionToNextScenarioStage } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const read = path => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
const grants = [
  ['lcq.event.tuntian_post', 'liuchao.identity.song.yuanwailang'],
  ['lyl.event.song_baochao_appointed', 'liuchao.identity.song.baochao_zhushi'],
];
const active = (rt, id) => evaluateLedgerCondition({ path: `identity.${id}`, operator: 'eq', value: true }, rt);

for (const [eventId, identityId] of grants) {
  test(`宋职 ${eventId}：独立授予、重复同步幂等、失败不撤、唐侧可读`, () => {
    const rt = { flags: {}, completedEventIds: [] };
    assert.equal(syncPlayerLedgers(rt), 0);
    assert.equal(active(rt, identityId), false);
    rt.completedEventIds.push(eventId);
    assert.equal(syncPlayerLedgers(rt), 1);
    assert.equal(active(rt, identityId), true);
    assert.equal(active(rt, grants.find(g => g[1] !== identityId)[1]), false);
    const snapshot = structuredClone(rt.playerIdentities);
    rt.flags['line.song.outcome'] = 'unresolved';
    assert.equal(syncPlayerLedgers(rt), 0);
    assert.deepEqual(rt.playerIdentities, snapshot);
    assert.equal(active(rt, identityId), true);
    const tang = read('../src/modules/scenarioMods/builtins/data/lyg.changgan_interlude.json');
    const q1 = tang.scenario.events.find(e => e.id === 'lyg.event.honglusi_amends');
    const condition = q1.skipWhen.find(c => c.path === `identity.${identityId}`);
    assert.ok(condition, '唐 Q1 已有宋职读取点');
    assert.equal(evaluateLedgerCondition(condition, rt), false, '有宋职不会命中无身份跳过条件');
  });

  test(`宋职 ${eventId}：旧档本关/跨关回填及已有账本追加`, () => {
    for (const historical of [false, true]) for (const existing of [false, true]) {
      const rt = { modId: 'stage.now', flags: { 'line.song.outcome': 'unresolved' }, events: [],
        completedEventIds: historical ? [] : [eventId],
        chronicle: historical ? [{ id: `chronicle.stage.song.${eventId}`, stageId: 'stage.song', type: 'event', title: '', sequence: 1 }] : [],
        ...(existing ? { playerIdentities: {} } : {}),
      };
      const save = { 世界: { 状态: { 剧本模组: rt } } };
      assert.equal(applyLoadRepairs(save).identitiesBackfilled, 1);
      assert.equal(active(rt, identityId), true);
      assert.equal(rt.playerIdentities[identityId].backfilled, true);
      assert.equal(rt.playerIdentities[identityId].history[0].backfilled, true);
      assert.equal(applyLoadRepairs(save).identitiesBackfilled, 0);
      assert.equal(rt.playerIdentities[identityId].history.length, 1);
    }
  });
}

test('两宋职通过真实切关入口继承，完成列表重置后仍可读', () => {
  const raw = read('./fixtures/scenario-mod/minimal.json');
  const target = parseScenarioMod(raw);
  const sourceRaw = structuredClone(raw);
  sourceRaw.manifest.id = 'test.song.source';
  sourceRaw.manifest.nextStageId = target.manifest.id;
  const source = parseScenarioMod(sourceRaw);
  const save = applyStrictScenarioInitializationToSave({ 角色: { 位置: { 描述: '' } }, 世界: { 信息: {}, 状态: {} }, 系统: { 扩展: {} } }, buildStrictScenarioInitialization(source));
  const rt = save.世界.状态.剧本模组;
  rt.completedEventIds = grants.map(g => g[0]);
  rt.nextStageReadyId = target.manifest.id;
  rt.flags['line.song.outcome'] = 'unresolved';
  syncPlayerLedgers(rt);
  const snapshot = structuredClone(rt.playerIdentities);
  const result = transitionToNextScenarioStage(save, [source, target]);
  assert.equal(result.ok, true, result.reason);
  const next = result.saveData.世界.状态.剧本模组;
  assert.deepEqual(next.playerIdentities, snapshot);
  for (const [eventId, id] of grants) {
    assert.ok(!next.completedEventIds.includes(eventId));
    assert.equal(active(next, id), true);
  }
  assert.equal(next.flags['line.song.outcome'], 'unresolved');
});
