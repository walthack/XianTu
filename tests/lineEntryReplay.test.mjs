import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const I = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const Timeline = await loadTs('../src/modules/scenarioMods/timelineInserts.ts');
const data = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const mods = [
  ...readdirSync(data).filter(f => f.endsWith('.json')).map(f => P.applyContentPackOverlays(JSON.parse(readFileSync(new URL(f, data))))),
  ...P.CONTENT_PACKS.stages,
];
const source = mods.find(m => m.manifest.id === 'lcq.stage_07_qingyuan_jiankang');
const rt = s => s.世界.状态.剧本模组;
const clone = value => JSON.parse(JSON.stringify(value));

function save() {
  const init = I.buildStrictScenarioInitialization(source);
  const s = {
    元数据: { 时间: { 年: 224, 月: 1, 日: 1, 小时: 12, 分钟: 0 } },
    角色: { 身份: {}, 属性: { 声望: 137, 境界: { 名称: '坐照', 阶段: '初期' } }, 位置: init.initialLocation, 背包: { 金钱: {}, 物品: {} } },
    社交: { 关系: {} }, 系统: { 扩展: {} }, 世界: { 状态: { 剧本模组: init.runtimeState } },
  };
  rt(s).completedEventIds.push('lcq.event.sudaji_south_pact');
  rt(s).flags['line.nanhuang.outcome'] = 'resolved';
  Timeline.applyTimelineInserts(s);
  return s;
}

function normalEntry(s, stageId) {
  rt(s).nextStageId = rt(s).nextStageReadyId = stageId;
  const result = I.transitionToNextScenarioStage(s, mods);
  assert.equal(result.ok, true, result.reason);
  return result.saveData;
}

// 有生产结构化动作就通过它结算物品等效果；战斗等无本地按钮的拍只满足完成合同，不调用模型/API。
function settle(s, id, actionId = 'advance_declared_objective') {
  assert.ok(rt(s).activeEventIds.includes(id), `本拍应当已激活：${id}`);
  const actions = [...R.getCurrentStoryEventActions(s), ...R.getCurrentStoryExplorationActions(s)];
  const action = actions.find(a => a.eventId === id && a.actionId === actionId);
  if (action) assert.equal(R.recordStoryEventStructuredAction(s, action).completed, true, id);
  else {
    const event = rt(s).events.find(e => e.id === id);
    assert.ok(event.completion?.length, id);
    for (const c of event.completion) {
      assert.equal(c.operator, 'eq');
      assert.ok(c.path.startsWith('flags.'));
      rt(s).flags[c.path.slice(6)] = c.value;
    }
  }
  const result = R.advanceScenarioRuntime(s);
  assert.ok(rt(result.saveData).completedEventIds.includes(id), id);
  return result;
}

function eventHistory(s, ids) {
  return rt(s).chronicle.filter(c => c.type === 'event' && ids.some(id => c.id === `chronicle.${rt(s).modId}.${id}`));
}
function assertRestored(s, ids) {
  for (const id of ids) {
    assert.ok(rt(s).completedEventIds.includes(id), `恢复完成列表：${id}`);
    assert.ok(!rt(s).activeEventIds.includes(id), `入口已完成拍不能再激活：${id}`);
    for (const c of rt(s).events.find(e => e.id === id).completion || []) {
      assert.equal(rt(s).flags[c.path.slice(6)], c.value, `恢复合同 flag：${id}`);
    }
  }
}
function assertNoReplay(result, ids) {
  assertRestored(result.saveData, ids);
  assert.ok(!result.transitions.some(t => ['event_activated', 'event_completed'].includes(t.type) && ids.includes(t.id)));
  for (const grant of [...result.affinityGrants || [], ...result.reputationGrants || []]) {
    assert.ok(!ids.includes(grant.eventId), `历史完成不能重发好感/声望：${grant.eventId}`);
  }
}

for (const [entryId, lineId, optionalId, triggerId, optionalAction] of [
  ['song_skip_jin', 'song', 'lcq.event.quanyuji_soul_pill', 'lcq.event.s09_07_feiniao_infiltration', 'swallow_quanyuji_soul_pill'],
  ['taiquan_skip_song', 'taiquan', 'lyl.event.char_he_yilian_canglan_alley', 'lyl.event.taiquan_sacred_fruit_09', 'act.hyl.canglan.stand_by'],
]) for (const chooseOptional of [false, true]) {
  test(`${entryId}：入口后缀完成→返回→正常进关不重演、不重复编年史/效果；可选拍${chooseOptional ? '已完成' : '未完成'}`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === entryId);
    let s = save();
    const time = clone(s.元数据.时间);
    const selection = M.selectMapTravel(s, entry.locationId);
    assert.equal(selection.routeId, entry.id);
    assert.equal(M.settleMapTravel(s, selection, mods), true);
    assert.deepEqual(s.元数据.时间, time, '入口转场不计天数');
    const suffix = [...CR.getCanonRailProfile(rt(s)).orderedEventIds];
    assert.equal(suffix.length, 4);
    for (const id of suffix) {
      s = settle(s, id).saveData;
      if (id === triggerId && chooseOptional) s = settle(s, optionalId, optionalAction).saveData;
    }
    const restored = [...suffix, ...(chooseOptional ? [optionalId] : [])];
    const history = clone(eventHistory(s, restored));
    assert.equal(history.length, restored.length);
    const returned = I.transitionFromMapEntryStage(s, mods);
    assert.equal(returned.ok, true, returned.reason);
    s = clone(returned.saveData); // 模拟存档 JSON 往返，恢复只靠跨关历史。
    assert.equal(s.系统.扩展.mapEntryResume, undefined);
    const bag = clone(s.角色.背包);
    const receipts = clone(rt(s).inventoryTransferReceipts || []);
    const consequences = clone(rt(s).beatConsequenceReceipts || {});
    const identities = clone(rt(s).playerIdentities || {});
    const favors = Object.fromEntries(Object.entries(s.社交.关系).map(([id, npc]) => [id, npc.好感度]));

    s = normalEntry(s, entry.stageId);
    assertRestored(s, restored);
    assert.deepEqual(s.角色.背包, bag, '预置历史不发物品');
    assert.deepEqual(rt(s).inventoryTransferReceipts || [], receipts);
    assert.deepEqual(rt(s).beatConsequenceReceipts || {}, consequences);
    assert.deepEqual(rt(s).playerIdentities || {}, identities);
    for (const [id, favor] of Object.entries(favors)) assert.equal(s.社交.关系[id].好感度, favor, id);
    assert.equal(rt(s).completedEventIds.includes(optionalId), chooseOptional, '不能伪造未完成的可选拍');
    const rail = CR.getCanonRailProfile(rt(s)).orderedEventIds;
    const prefix = rail.filter(id => !suffix.includes(id));
    assert.ok(prefix.length > 0, '正常入关仍保留未走过的前半段');
    for (const id of prefix) {
      assert.ok(!rt(s).completedEventIds.includes(id), `不能伪造前半段：${id}`);
      const result = settle(s, id);
      assertNoReplay(result, restored);
      s = result.saveData;
    }
    assert.equal(rt(s).nextStageReadyId, rt(s).nextStageId, '恢复后缀后正常收束整关');
    assert.deepEqual(new Set(rt(s).completedChapterIds), new Set(rt(s).chapters.map(c => c.id)));
    assert.ok(!suffix.includes(LC.activeLineCompassStep(s, lineId)?.eventId), '线卡不能再指回已完成入口段');
    assert.deepEqual(eventHistory(s, restored), history, '编年史条目不重复、不改写');

    if (entryId === 'taiquan_skip_song') {
      // _07–_10 不发钥匙；正常前缀 _05 的生产合同应当恰好发一次。
      assert.equal(s.角色.背包.物品['lyl.item.np025']?.数量, 1);
      assert.equal(rt(s).inventoryTransferReceipts.filter(r => r.itemId === 'lyl.item.np025').length, 1);
    }
    const beforeIdle = clone({ bag: s.角色.背包, receipts: rt(s).inventoryTransferReceipts || [] });
    for (let i = 0; i < 3; i++) {
      const result = R.advanceScenarioRuntime(s);
      assertNoReplay(result, restored);
      s = result.saveData;
    }
    assert.deepEqual({ bag: s.角色.背包, receipts: rt(s).inventoryTransferReceipts || [] }, beforeIdle);
    assert.deepEqual(eventHistory(s, restored), history);

    // 整关已完成再入关也不重发钥匙/后果，不留 stage_ready 死锁。
    s = normalEntry(normalEntry(s, source.manifest.id), entry.stageId);
    assertRestored(s, rail);
    assert.equal(rt(s).nextStageReadyId, rt(s).nextStageId);
    assert.deepEqual({ bag: s.角色.背包, receipts: rt(s).inventoryTransferReceipts || [] }, beforeIdle);
  });
}

for (const entryId of ['song_skip_jin', 'taiquan_skip_song']) for (const prefixCount of [0, 4]) {
  test(`${entryId}：同关${prefixCount ? '关中' : '关首'}走入口再返回，后缀不重演、不重发声望`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === entryId);
    let s = save();
    // 旧档跨关保留南荒已收束的亲历记录，宋入口才能按生产线卡判定就绪。
    const knownEvent = 'lcq.event.sudaji_south_pact';
    const knownStage = mods.find(m => m.scenario.events.some(e => e.id === knownEvent)).manifest.id;
    (rt(s).chronicle ||= []).push({ type: 'event', stageId: knownStage,
      id: `chronicle.${knownStage}.${knownEvent}`, sequence: rt(s).chronicle.length + 1 });
    s = normalEntry(s, entry.stageId);
    const rail = [...CR.getCanonRailProfile(rt(s)).orderedEventIds];
    for (const id of rail.slice(0, prefixCount)) s = settle(s, id).saveData;
    const completedBeforeEntry = [...rt(s).completedEventIds];
    const time = clone(s.元数据.时间);
    const selection = M.selectMapTravel(s, entry.locationId);
    assert.equal(selection?.routeId, entry.id);
    assert.equal(M.settleMapTravel(s, selection, mods), true);
    assert.equal(s.系统.扩展.mapEntryResume.runtime.modId, entry.stageId);
    assert.deepEqual(s.元数据.时间, time, '同关入口转场不计天数');
    const suffix = [...CR.getCanonRailProfile(rt(s)).orderedEventIds];
    assert.equal(suffix.length, 4);
    for (const id of suffix) s = settle(s, id).saveData;
    const history = clone(eventHistory(s, suffix));
    assert.equal(history.length, suffix.length);
    const reputation = s.角色.属性.声望;
    assert.ok(reputation >= 137, '存档具有非零声望初值');

    const returned = I.transitionFromMapEntryStage(s, mods);
    assert.equal(returned.ok, true, returned.reason);
    s = clone(returned.saveData);
    assert.equal(rt(s).modId, entry.stageId);
    assert.equal(s.系统.扩展.mapEntryResume, undefined, '仅一个返回点，返回后清除');
    assert.deepEqual(s.元数据.时间, time, '返回不计天数');
    assertRestored(s, [...completedBeforeEntry, ...suffix]);
    assert.equal(s.角色.属性.声望, reputation, '返回时不重发声望');
    for (let i = 0; i < 3; i++) {
      const result = R.advanceScenarioRuntime(s);
      assertNoReplay(result, suffix);
      s = result.saveData;
      assert.equal(s.角色.属性.声望, reputation, '返回后继续推进声望数值不变');
    }
    const pending = rail.filter(id => !completedBeforeEntry.includes(id) && !suffix.includes(id));
    for (const id of pending) {
      assert.ok(!rt(s).completedEventIds.includes(id), `不能伪造未完成前缀：${id}`);
      const result = settle(s, id);
      assertNoReplay(result, suffix);
      s = result.saveData;
    }
    assertRestored(s, rail);
    assert.equal(rt(s).nextStageReadyId, rt(s).nextStageId, '同关返回后正常收束整关');
    // 最后一拍的声望在下一轮结算；只允许尚未走过的前缀获得首次奖励。
    const settled = R.advanceScenarioRuntime(s);
    assertNoReplay(settled, suffix);
    for (const grant of settled.reputationGrants || []) assert.ok(pending.includes(grant.eventId));
    s = settled.saveData;
    assert.deepEqual(eventHistory(s, suffix), history, '同关返回不重复编年史');
  });
}

test('普通切关：无本关编年史事件时仍从首拍开始，完成列表及 flag 不变', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const target = mods.find(m => m.manifest.id === entry.stageId);
  const initialized = I.buildStrictScenarioInitialization(target);
  const s = normalEntry(save(), entry.stageId);
  assert.deepEqual(rt(s).completedEventIds, initialized.runtimeState.completedEventIds);
  assert.deepEqual(rt(s).flags, { ...initialized.runtimeState.flags, 'line.nanhuang.outcome': 'resolved' });
  assert.deepEqual(rt(s).completedChapterIds, []);
  assert.equal(R.getScenarioFocusEvent(rt(s)).id, CR.getCanonRailProfile(rt(s)).orderedEventIds[0]);
  assert.equal(rt(s).nextStageReadyId, undefined);
});

test('只恢复本关 type=event 且 id 精确匹配的事件，拒绝场外/阶段/异关/附加条目', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const target = mods.find(m => m.manifest.id === entry.stageId);
  const ids = CR.getCanonRailProfile({ modId: entry.stageId }).orderedEventIds.slice(0, 6);
  const s = save();
  rt(s).chronicle = [
    { type: 'world', stageId: entry.stageId, id: `chronicle.${entry.stageId}.${ids[0]}` },
    { type: 'stage', stageId: entry.stageId, id: `chronicle.${entry.stageId}.${ids[1]}` },
    { type: 'event', stageId: source.manifest.id, id: `chronicle.${source.manifest.id}.${ids[2]}` },
    { type: 'event', stageId: entry.stageId, id: `chronicle.${entry.stageId}.${ids[3]}.refused_capture` },
    { type: 'event', stageId: entry.stageId, id: `chronicle.wrong-stage.${ids[4]}` },
    { type: 'event', stageId: entry.stageId, id: `chronicle.${entry.stageId}.${ids[5]}` },
    { type: 'event', stageId: entry.stageId, id: `chronicle.${entry.stageId}.unknown.event` },
  ].map((c, index) => ({ ...c, sequence: index + 1 }));
  const next = normalEntry(s, target.manifest.id);
  assertRestored(next, [ids[5]]);
  for (const id of ids.slice(0, 5)) {
    assert.ok(!rt(next).completedEventIds.includes(id), id);
    for (const c of rt(next).events.find(e => e.id === id).completion) assert.notEqual(rt(next).flags[c.path.slice(6)], c.value);
  }
  assert.ok(!rt(next).completedEventIds.includes('unknown.event'));
});
