import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { applyPackOverlays } from '../scripts/content-pack-overlays.mjs';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const { CANON_RAIL_PROFILES, getCanonRailProfile } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const STAGE = 'lcq.stage_11_lieshan_battle', ID = 'lcq.event.song_grain_yunzhou';
const YUN = 'liuchao.character.yun_cang_feng';
const read = id => JSON.parse(readFileSync(`src/modules/scenarioMods/builtins/data/${id}.json`, 'utf8'));
const raw = read(STAGE), mod = P.applyContentPackOverlays(raw);
const event = mod.scenario.events.find(e => e.id === ID);
const rail = CANON_RAIL_PROFILES.find(p => p.modId === STAGE);
const rt = save => save.世界.状态.剧本模组;
function fixture(source = mod) {
  const progress = R.createScenarioProgress(source);
  Object.assign(progress, { modId: STAGE, canon: structuredClone(source.canon), flags: structuredClone(source.scenario.initialFlags || {}), worldTurn: 0, currentChapterId: R.getInitialScenarioChapterId(source), nextStageId: raw.manifest.nextStageId });
  return { 角色: { 身份: { 名字: '程宗扬' }, 位置: { 描述: '筠州', 地点id: 'liuchao.location.junzhou' } }, 社交: { 关系: {} }, 系统: { 扩展: {}, 历史: { 叙事: [] } }, 世界: { 状态: { 剧本模组: progress } } };
}
function complete(save, id) {
  for (const c of rt(save).events.find(e => e.id === id).completion || []) rt(save).flags[c.path.slice(6)] = c.value;
  return R.advanceScenarioRuntime(save).saveData;
}
function atWindow() {
  let save = R.advanceScenarioRuntime(fixture()).saveData;
  for (const id of rail.orderedEventIds) {
    save = complete(save, id);
    if (id === 'lcq.event.s11_08_jiangzhou_lockdown') break;
  }
  return save;
}

test('筠州购粮：真实关卡可达、完成合同写云氏熟识，JSON重载后幂等', () => {
  let save = atWindow();
  assert.ok(rt(save).activeEventIds.includes(ID));
  const action = R.getCurrentStoryExplorationActions(save).find(a => a.eventId === ID);
  assert.ok(action, '可选动作进入探索入口');
  const result = R.recordStoryEventStructuredAction(save, action);
  assert.equal(result.completed, true);
  save = R.advanceScenarioRuntime(JSON.parse(JSON.stringify(save))).saveData;
  assert.ok(rt(save).completedEventIds.includes(ID));
  // 现有引擎先对账完成，再于下一次推进同步熟识账。
  save = R.advanceScenarioRuntime(JSON.parse(JSON.stringify(save))).saveData;
  assert.equal(rt(save).acquaintances[YUN].kind, 'encountered');
  assert.equal(rt(save).acquaintances[YUN].atEventId, ID);
  const record = structuredClone(rt(save).acquaintances[YUN]);
  save = R.advanceScenarioRuntime(JSON.parse(JSON.stringify(save))).saveData;
  assert.deepEqual(rt(save).acquaintances[YUN], record);
  assert.ok(!R.getCurrentStoryExplorationActions(save).some(a => a.eventId === ID));
  for (const id of rail.orderedEventIds.filter(id => !rt(save).completedEventIds.includes(id))) save = complete(save, id);
  assert.equal(rt(save).nextStageReadyId, raw.manifest.nextStageId);
});

test('筠州购粮：不提前开放、可跳过不阻塞 stage_ready，关末不再提供', () => {
  let save = R.advanceScenarioRuntime(fixture()).saveData;
  assert.ok(!rt(save).activeEventIds.includes(ID));
  assert.ok(!rail.orderedEventIds.includes(ID));
  for (const id of rail.orderedEventIds) save = complete(save, id);
  assert.ok(!rt(save).completedEventIds.includes(ID));
  assert.equal(rt(save).nextStageReadyId, raw.manifest.nextStageId);
  assert.ok(!R.getCurrentStoryExplorationActions(save).some(a => a.eventId === ID));
});

for (const party of [false, true]) for (const met of [false, true]) {
  test(`筠州购粮：小紫${party ? '在队' : '不在队'}／云氏${met ? '已熟识' : '现结'}变体`, () => {
    const runtime = { modId: STAGE, completedEventIds: party ? ['lcq.event.xieyi_entrustment'] : [], acquaintances: met ? { [YUN]: { kind: 'encountered' } } : {} };
    const view = V.resolveScenarioEventNarrative(event, {}, undefined, runtime);
    assert.equal(view.id, ID);
    assert.match(view.description, met ? /已熟识/ : /初识.*现与云氏结交/);
    if (party) assert.match(view.description, /小紫同行.*美貌/);
    else assert.doesNotMatch(view.description, /小紫|美貌/);
  });
}

test('筠州购粮：初识变体在真实开放窗口可选，不依赖晋完成记录', () => {
  const save = atWindow();
  assert.equal(rt(save).acquaintances?.[YUN], undefined);
  assert.match(V.resolveScenarioEventNarrative(event, rt(save).flags, undefined, rt(save)).description, /初识/);
  const paths = [...event.conditions, ...event.narrativeVariants.flatMap(v => v.when)].map(c => c.path);
  assert.ok(paths.every(p => p.startsWith('party.') || p.startsWith('acq.') || /^done\.lcq\.event\.s11_/.test(p)));
});

test('筠州购粮：第249–252章挂点与后期滕甫三十万石粮战分离', () => {
  assert.match(event.axisAnchor, /第249–252章/);
  assert.equal(V.storyChapterTitle(STAGE, ID, 'fallback'), '粮战开局');
  assert.ok(event.axisSeq > raw.scenario.events.find(e => e.id === 'lcq.event.s11_09_grain_plan').axisSeq);
  assert.ok(event.axisSeq < raw.scenario.events.find(e => e.id === 'lcq.event.s11_10_sanchuankou_defeat').axisSeq);
  assert.match(event.description, /云家牵线.*筠州购粮、施粥.*荆溪/);
  assert.doesNotMatch(JSON.stringify(event), /滕甫|三十万石|常平仓/);
  assert.ok(!P.applyContentPackOverlays(read('lyl.jiangzhou_retreat')).scenario.events.some(e => e.id === ID));
});

test('overlay挂章：编译与运行时一致、幂等、不改输入，坏章／事件／重复绑定拒绝', () => {
  const overlay = P.CONTENT_PACKS.overlays.find(o => o.events.some(e => e.id === ID));
  const stages = new Map([[STAGE, structuredClone(raw)]]);
  applyPackOverlays(stages, [overlay]);
  assert.deepEqual(stages.get(STAGE), mod);
  assert.deepEqual(P.applyContentPackOverlays(mod), mod);
  assert.ok(!raw.scenario.events.some(e => e.id === ID));
  for (const chapterBindings of [{ missing: [ID] }, { [rail.chapterId]: ['missing'] }, { [rail.chapterId]: [ID, ID] }, []]) {
    assert.throws(() => applyPackOverlays(new Map([[STAGE, structuredClone(raw)]]), [{ ...overlay, chapterBindings }]), /overlay chapter/);
  }
});

test('10-30后烘焙旧档：缺少可选拍仍可重载和走到后关，不补写完成或熟识', () => {
  let save = R.advanceScenarioRuntime(JSON.parse(JSON.stringify(fixture(raw)))).saveData;
  assert.ok(!rt(save).events.some(e => e.id === ID));
  assert.deepEqual(getCanonRailProfile(rt(save)).orderedEventIds, rail.orderedEventIds);
  for (const id of rail.orderedEventIds) save = complete(JSON.parse(JSON.stringify(save)), id);
  assert.equal(rt(save).nextStageReadyId, raw.manifest.nextStageId);
  assert.ok(!rt(save).completedEventIds.includes(ID));
});
