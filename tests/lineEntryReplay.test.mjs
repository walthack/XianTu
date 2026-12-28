import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { sansSharedSuppress } from './sansSharedSuppress.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const I = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const Timeline = await loadTs('../src/modules/scenarioMods/timelineInserts.ts');
const { AFFINITY_EVENT_GRANT } = await loadTs('../src/modules/scenarioMods/affinityLadder.ts');
const { REPUTATION_EVENT_GRANT } = await loadTs('../src/modules/scenarioMods/reputationLedger.ts');
const data = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
// 本文件测跨关时末拍共历好感、声望的补发与去重机制。内置关的事件已逐条标 sharedExperience: suppress（PR-B，不再自动发共历好感），
// 夹具里把标记拿掉，机制照原样测；标记本身的效果见 beatAffinityGrant.test.mjs。
const mods = sansSharedSuppress([
  ...readdirSync(data).filter(f => f.endsWith('.json')).map(f => P.applyContentPackOverlays(JSON.parse(readFileSync(new URL(f, data))))),
  ...structuredClone(P.CONTENT_PACKS.stages),
]);
const source = mods.find(m => m.manifest.id === 'lcq.stage_07_qingyuan_jiankang');
// 太泉解锁的冰蛊一项只看证据事件（PR-04，story.lineUnlock.taiquan.deadlineEvidenceEventIds）：夹具带上默认路线的解蛊拍（殇侯读信）。
const ICE_GU_CURED = 'lcq.event.s05b_shanghou_reads_letter';
const rt = s => s.世界.状态.剧本模组;
const clone = value => JSON.parse(JSON.stringify(value));

function save() {
  const init = I.buildStrictScenarioInitialization(source);
  const s = {
    元数据: { 时间: { 年: 224, 月: 1, 日: 1, 小时: 12, 分钟: 0 } },
    角色: { 身份: {}, 属性: { 声望: 137, 境界: { 名称: '坐照', 阶段: '初期' } }, 位置: init.initialLocation, 背包: { 金钱: {}, 物品: {} } },
    社交: { 关系: {} }, 系统: { 扩展: {} }, 世界: { 状态: { 剧本模组: init.runtimeState } },
  };
  rt(s).completedEventIds.push('lcq.event.sudaji_south_pact', ICE_GU_CURED);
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
  assert.ok(!result.transitions.some(t => ['event_activated', 'event_completed'].includes(t.type) && ids.includes(t.id)),
    '已完成后缀不能再次 event_activated / event_completed');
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
    // 待命记录（存档字段 partyStandby）跟着进入口关，入口关里新写的也跟着回出发线。
    const standby = { version: 1, records: [{ characterId: 'liuchao.character.ning_yu', source: 'dismiss' }] };
    rt(s).partyStandby = clone(standby);
    const selection = M.selectMapTravel(s, entry.locationId);
    assert.equal(selection.routeId, entry.id);
    assert.equal(M.settleMapTravel(s, selection, mods), true);
    assert.deepEqual(rt(s).partyStandby, standby);
    standby.records.push({ characterId: 'liuchao.character.xiao_zi', afterEventId: triggerId, source: 'dismiss' });
    rt(s).partyStandby = clone(standby);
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
    assert.deepEqual(rt(s).partyStandby, standby);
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

const grantFields = ['reputationGrantedEventIds', 'affinityGrantedEventIds'];
// 生产引擎按叙事轮去重好感；离线夹具也逐拍提交叙事，避免所有动作被当成同一轮。
function advanceTurn(s) {
  ((s.系统.历史 ||= {}).叙事 ||= []).push({ type: 'player', content: '离线推进', time: '' });
  return R.advanceScenarioRuntime(s);
}
function settleTurn(s, id) {
  ((s.系统.历史 ||= {}).叙事 ||= []).push({ type: 'player', content: '离线完成剧情拍', time: '' });
  return settle(s, id);
}
function departure(entry, prefixCount = 0, settlePrefix = true) {
  let s = save();
  // 旧档跨关保留南荒已收束的亲历记录，宋入口才能按生产线卡判定就绪。
  // 太泉入口同理：解蛊证据也要在编年史里，正常切关后才读得到。
  for (const knownEvent of ['lcq.event.sudaji_south_pact', ICE_GU_CURED]) {
    const knownStage = mods.find(m => m.scenario.events.some(e => e.id === knownEvent)).manifest.id;
    (rt(s).chronicle ||= []).push({ type: 'event', stageId: knownStage,
      id: `chronicle.${knownStage}.${knownEvent}`, sequence: rt(s).chronicle.length + 1 });
  }
  s = normalEntry(s, entry.stageId);
  // 两关后缀的 relatedCharacterIds 只有程宗扬，夹具显式补该角色的关系记录来覆盖真实共历发分。
  // 其余相关角色也保留独立初值，逐角色比较；不改事件/角色正典数据。
  const related = new Set(rt(s).events.flatMap(event => event.relatedCharacterIds || []));
  for (const character of rt(s).canon.characters.filter(c => related.has(c.id))) {
    s.社交.关系[character.id] = { 角色ID: character.id, 名字: character.name, 好感度: 1, 与玩家关系: '同伴' };
  }
  const rail = CR.getCanonRailProfile(rt(s)).orderedEventIds;
  for (const id of rail.slice(0, prefixCount)) s = settleTurn(s, id).saveData;
  // 共同出发点的前缀奖励结清，A/B 只比较之后的发放。
  return settlePrefix ? advanceTurn(s).saveData : s;
}
function rewardValues(s) {
  return { reputation: s.角色.属性.声望,
    affinity: Object.fromEntries(Object.entries(s.社交.关系).map(([id, npc]) => [id, Number(npc.好感度) || 0])) };
}
function rewardDelta(s, initial) {
  const current = rewardValues(s);
  return { reputation: current.reputation - initial.reputation,
    affinity: Object.fromEntries(Object.entries(current.affinity).map(([id, value]) => [id, value - (initial.affinity[id] || 0)])) };
}
function enterSuffix(s, entry) {
  const entered = I.transitionToMapEntryStage(s, entry, mods);
  assert.equal(entered.ok, true, entered.reason);
  s = entered.saveData;
  const suffix = [...CR.getCanonRailProfile(rt(s)).orderedEventIds];
  assert.equal(suffix.length, 4);
  for (const id of suffix) s = settleTurn(s, id).saveData;
  return { s, suffix };
}
function assertPendingLast(s, suffix) {
  const last = suffix.at(-1);
  assertRestored(s, suffix);
  for (const field of grantFields) {
    assert.ok(!rt(s)[field].includes(last), `返回推进前末拍仍待结算：${field} ${last}`);
    for (const id of suffix.slice(0, -1)) assert.ok(rt(s)[field].includes(id), `此前已结算拍仍登记：${field} ${id}`);
  }
}
function assertConfiguredLastGrant(result, event) {
  const tier = event.critical ? 'critical' : 'normal';
  const reputation = result.reputationGrants.filter(g => g.eventId === event.id);
  assert.equal(reputation.length, 1, '末拍声望恰好结算一次');
  assert.equal(reputation[0].amount, REPUTATION_EVENT_GRANT[tier]);
  const affinity = result.affinityGrants.filter(g => g.eventId === event.id);
  assert.ok(affinity.length > 0, '末拍确实给关系账角色发放共历好感');
  for (const grant of affinity) assert.equal(grant.to - grant.from, AFFINITY_EVENT_GRANT[tier]);
}

for (const entryId of ['song_skip_jin', 'taiquan_skip_song']) for (const prefixCount of [0, 4]) {
  test(`${entryId}：同关${prefixCount ? '关中' : '关首'} A/B 声望及逐角色好感总发放相等，末拍返回后仅结算一次`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === entryId);
    const start = departure(entry, prefixCount);
    const initial = rewardValues(start);
    assert.ok(initial.reputation > 0);
    assert.ok(initial.affinity['liuchao.character.cheng_zongyang'] > 0, '共历关系有非零好感初值');
    const rail = [...CR.getCanonRailProfile(rt(start)).orderedEventIds];
    const remaining = rail.filter(id => !rt(start).completedEventIds.includes(id));
    let a = clone(start);
    for (const id of remaining) a = settleTurn(a, id).saveData;
    a = advanceTurn(a).saveData;

    let { s: b, suffix } = enterSuffix(clone(start), entry);
    const last = rt(b).events.find(e => e.id === suffix.at(-1));
    const beforeReturn = rewardValues(b);
    const history = clone(eventHistory(b, suffix));
    const time = clone(b.元数据.时间);
    const returned = I.transitionFromMapEntryStage(b, mods);
    assert.equal(returned.ok, true, returned.reason);
    b = clone(returned.saveData); // JSON 读回仍保留待结算状态，不依赖瞬态参数。
    assertPendingLast(b, suffix);
    assert.deepEqual(rewardValues(b), beforeReturn, '返回内部激活不发奖');
    assert.deepEqual(b.元数据.时间, time, '返回不计天数');
    assert.equal(b.系统.扩展.mapEntryResume, undefined);
    const paid = advanceTurn(b);
    assertConfiguredLastGrant(paid, last);
    b = paid.saveData;
    for (const id of remaining.filter(id => !suffix.includes(id))) {
      const result = settleTurn(b, id);
      assertNoReplay(result, suffix);
      b = result.saveData;
    }
    b = advanceTurn(b).saveData;
    assertRestored(b, rail);
    assert.deepEqual(eventHistory(b, suffix), history, '后缀编年史不重复、不改写');
    assert.equal(rt(b).nextStageReadyId, rt(b).nextStageId);
    const deltaA = rewardDelta(a, initial), deltaB = rewardDelta(b, initial);
    assert.equal(deltaA.reputation, remaining.reduce((sum, id) => {
      const event = rt(start).events.find(e => e.id === id);
      return sum + REPUTATION_EVENT_GRANT[event.critical ? 'critical' : 'normal'];
    }, 0), 'A 总声望等于全部未走事件的配置和');
    assert.deepEqual(deltaB, deltaA, 'A/B 声望及逐角色好感总发放一分不少也不多');
    assert.ok(Object.values(deltaB.affinity).some(value => value > 0), '比较包含实际好感发放');
    for (const s of [a, b]) {
      const before = rewardValues(s);
      for (const field of grantFields) for (const id of rail) assert.ok(rt(s)[field].includes(id), `${field} 最终结清 ${id}`);
      const idle = advanceTurn(s);
      assertNoReplay(idle, suffix);
      assert.deepEqual(rewardValues(idle.saveData), before, '全部结清后空推进不再发奖');
    }
  });
}

test('普通切关：旧 runtime 中恢复的末拍保留待结算，下一次生产推进按配置发一次', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const { s, suffix } = enterSuffix(departure(entry), entry);
  const before = rewardValues(s);
  const last = rt(s).events.find(e => e.id === suffix.at(-1));
  const restored = normalEntry(s, entry.stageId);
  assertPendingLast(restored, suffix);
  assert.deepEqual(rewardValues(restored), before);
  const paid = advanceTurn(restored);
  assertConfiguredLastGrant(paid, last);
  assert.deepEqual(rewardValues(advanceTurn(paid.saveData).saveData), rewardValues(paid.saveData));
});

test('返回同时读取入关前快照：入口已结清，出发关最后一拍仍待结算', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const start = departure(entry, 4, false);
  const pendingId = CR.getCanonRailProfile(rt(start)).orderedEventIds[3];
  const event = rt(start).events.find(e => e.id === pendingId);
  for (const field of grantFields) assert.ok(!rt(start)[field].includes(pendingId));
  let { s, suffix } = enterSuffix(start, entry);
  s = advanceTurn(s).saveData; // 入口关奖励全部结清，只有 base 仍有待结算拍。
  const before = rewardValues(s);
  const returned = I.transitionFromMapEntryStage(s, mods);
  assert.equal(returned.ok, true, returned.reason);
  for (const field of grantFields) {
    assert.ok(!rt(returned.saveData)[field].includes(pendingId), `${field} 保留 base 待结算`);
    for (const id of suffix) assert.ok(rt(returned.saveData)[field].includes(id), `${field} 入口已结清`);
  }
  assert.deepEqual(rewardValues(returned.saveData), before);
  assertConfiguredLastGrant(advanceTurn(returned.saveData), event);
});

for (const legacyField of grantFields) {
  test(`两类奖励独立判断：入口 ${legacyField} 缺失只登记，另一类仍补末拍`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
    const { s, suffix } = enterSuffix(departure(entry), entry);
    delete rt(s)[legacyField];
    const last = suffix.at(-1), pendingField = grantFields.find(field => field !== legacyField);
    const returned = I.transitionFromMapEntryStage(clone(s), mods);
    assert.equal(returned.ok, true, returned.reason);
    assert.ok(rt(returned.saveData)[legacyField].includes(last), '旧档奖励只登记');
    assert.ok(!rt(returned.saveData)[pendingField].includes(last), '另一类已知待结算不能被吞掉');
    const paid = advanceTurn(returned.saveData);
    const grants = legacyField === 'reputationGrantedEventIds' ? paid.reputationGrants : paid.affinityGrants;
    assert.deepEqual(grants, [], '缺字段的一类不补发');
    const other = legacyField === 'reputationGrantedEventIds' ? paid.affinityGrants : paid.reputationGrants;
    assert.ok(other.some(grant => grant.eventId === last), '有数组的一类正常结算');
  });
}

test('来源里的场外结算事件不推断为待发奖励', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const { s, suffix } = enterSuffix(departure(entry), entry);
  rt(s).offscreenResolvedEventIds = [suffix.at(-1)];
  const before = rewardValues(s);
  const returned = I.transitionFromMapEntryStage(s, mods);
  assert.equal(returned.ok, true, returned.reason);
  for (const field of grantFields) assert.ok(rt(returned.saveData)[field].includes(suffix.at(-1)));
  assert.deepEqual(rewardValues(advanceTurn(returned.saveData).saveData), before);
});

// Codex 复核 #261（2026-12-18）：两个来源对同一事件说法不一时，已结算记录优先；声望、好感各判各的。
for (const settledField of grantFields) for (const settledSide of ['入口关', '入关前快照']) {
  test(`来源冲突：同一事件 ${settledField} 在${settledSide}已结算、另一来源待结算，返回后不重复发；另一类奖励仍发一次`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
    const start = departure(entry, 4, false);
    const conflictId = CR.getCanonRailProfile(rt(start)).orderedEventIds[3];
    const pendingField = grantFields.find(field => field !== settledField);
    let { s, suffix } = enterSuffix(start, entry);
    s = advanceTurn(s).saveData; // 入口后缀全部结清，只留冲突事件。
    const snapshot = s.系统.扩展.mapEntryResume.runtime;
    // 两个来源都记这一拍已完成；一边两类都待结算，另一边 settledField 已结算。
    for (const side of [rt(s), snapshot]) {
      if (!side.completedEventIds.includes(conflictId)) side.completedEventIds.push(conflictId);
      for (const field of grantFields) side[field] = side[field].filter(id => id !== conflictId);
    }
    (settledSide === '入口关' ? rt(s) : snapshot)[settledField].push(conflictId);
    const before = rewardValues(s);
    const returned = I.transitionFromMapEntryStage(clone(s), mods);
    assert.equal(returned.ok, true, returned.reason);
    assert.ok(rt(returned.saveData)[settledField].includes(conflictId), `${settledField} 已结算记录保留`);
    assert.ok(!rt(returned.saveData)[pendingField].includes(conflictId), `${pendingField} 两边都待结算，仍待结算`);
    assert.deepEqual(rewardValues(returned.saveData), before, '返回本身不发奖');
    const paid = advanceTurn(returned.saveData);
    const [settledGrants, otherGrants] = settledField === 'reputationGrantedEventIds'
      ? [paid.reputationGrants, paid.affinityGrants] : [paid.affinityGrants, paid.reputationGrants];
    assert.deepEqual(settledGrants.filter(g => g.eventId === conflictId), [], '已结算的一类不再发');
    // 直接数未去重的发放记录：声望恰好一条；好感每个相关角色恰好一条。同一事件发两次会多出记录。
    const other = otherGrants.filter(g => g.eventId === conflictId);
    const conflictEvent = rt(start).events.find(e => e.id === conflictId);
    const tier = conflictEvent.critical ? 'critical' : 'normal';
    if (pendingField === 'reputationGrantedEventIds') {
      assert.equal(other.length, 1, '声望照发，恰好一条');
      assert.equal(rewardValues(paid.saveData).reputation - before.reputation, REPUTATION_EVENT_GRANT[tier], '声望只加一次的量');
    } else {
      assert.deepEqual(other.map(g => g.characterId).sort(), [...conflictEvent.relatedCharacterIds].sort(), '好感照发，每个相关角色恰好一条');
      for (const g of other) assert.equal(rewardValues(paid.saveData).affinity[g.characterId] - before.affinity[g.characterId], AFFINITY_EVENT_GRANT[tier], '好感只加一次的量');
    }
    for (const id of suffix) for (const g of [...paid.reputationGrants, ...paid.affinityGrants]) assert.notEqual(g.eventId, id);
    const after = rewardValues(paid.saveData);
    assert.deepEqual(rewardValues(advanceTurn(paid.saveData).saveData), after, '再推进不再发');
  });
}

// Codex 第二轮复核 #261（2026-12-18）：编年史里没有这一拍时，已结算优先也要覆盖到快照里全部已完成事件。
for (const settledField of grantFields) {
  test(`来源冲突且编年史缺这一拍：快照已完成待结算、入口关 ${settledField} 已结算，返回和之后的推进都不再发这一类`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
    const start = departure(entry, 4, false);
    const conflictId = CR.getCanonRailProfile(rt(start)).orderedEventIds[3];
    let { s } = enterSuffix(start, entry);
    s = advanceTurn(s).saveData;
    const snapshot = s.系统.扩展.mapEntryResume.runtime;
    for (const side of [rt(s), snapshot]) {
      if (!side.completedEventIds.includes(conflictId)) side.completedEventIds.push(conflictId);
      for (const field of grantFields) side[field] = side[field].filter(id => id !== conflictId);
    }
    rt(s)[settledField].push(conflictId);
    const chronicleId = `chronicle.${entry.stageId}.${conflictId}`;
    assert.ok(rt(s).chronicle.some(c => c.id === chronicleId), '夹具前提：编年史原本有这一拍');
    rt(s).chronicle = rt(s).chronicle.filter(c => c.id !== chronicleId);
    const kind = settledField === 'reputationGrantedEventIds' ? 'reputationGrants' : 'affinityGrants';
    const settledValue = v => settledField === 'reputationGrantedEventIds' ? v.reputation : v.affinity;
    const before = rewardValues(s);
    const returned = I.transitionFromMapEntryStage(clone(s), mods);
    assert.equal(returned.ok, true, returned.reason);
    assert.ok(rt(returned.saveData).completedEventIds.includes(conflictId), '快照的完成记录保留');
    assert.ok(rt(returned.saveData)[settledField].includes(conflictId), `${settledField} 补上已结算标记`);
    assert.deepEqual(settledValue(rewardValues(returned.saveData)), settledValue(before), '返回时的内部推进不发已结算的一类');
    let cursor = returned.saveData;
    for (let i = 0; i < 2; i++) {
      const paid = advanceTurn(cursor);
      assert.deepEqual(paid[kind].filter(g => g.eventId === conflictId), [], '后续推进不发已结算的一类');
      cursor = paid.saveData;
    }
    assert.deepEqual(settledValue(rewardValues(cursor)), settledValue(before), '已结算的一类数值始终不变');
  });
}

test('前缀末拍与入口末拍同时待结算：声望各发一次；同一角色好感同一轮只加一次，两拍都记为已结算', () => {
  const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
  const start = departure(entry, 4, false);
  const prefixLast = rt(start).events.find(e => e.id === CR.getCanonRailProfile(rt(start)).orderedEventIds[3]);
  const { s, suffix } = enterSuffix(start, entry);
  const suffixLast = rt(s).events.find(e => e.id === suffix.at(-1));
  const shared = prefixLast.relatedCharacterIds.filter(id => suffixLast.relatedCharacterIds.includes(id));
  assert.deepEqual(shared, ['liuchao.character.cheng_zongyang'], '两拍有同一个相关角色');
  const before = rewardValues(s);
  const returned = I.transitionFromMapEntryStage(clone(s), mods);
  assert.equal(returned.ok, true, returned.reason);
  for (const field of grantFields) for (const event of [prefixLast, suffixLast]) {
    assert.ok(!rt(returned.saveData)[field].includes(event.id), `${field} 返回后待结算：${event.id}`);
  }
  assert.deepEqual(rewardValues(returned.saveData), before, '返回本身不发奖');
  const paid = advanceTurn(returned.saveData);
  const tier = event => event.critical ? 'critical' : 'normal';
  for (const event of [prefixLast, suffixLast]) {
    const reputation = paid.reputationGrants.filter(g => g.eventId === event.id);
    assert.equal(reputation.length, 1, `声望恰好一次：${event.id}`);
    assert.equal(reputation[0].amount, REPUTATION_EVENT_GRANT[tier(event)]);
  }
  assert.equal(paid.reputationGrants.length, 2);
  // 好感按叙事轮去重（runtime.ts 的 affinityBeatTaken）：同一轮里同一角色只加先结算的那一拍。
  assert.equal(paid.affinityGrants.length, 1, '同一角色同一轮只加一次');
  assert.equal(paid.affinityGrants[0].characterId, shared[0]);
  assert.equal(paid.affinityGrants[0].eventId, prefixLast.id);
  assert.equal(paid.affinityGrants[0].to - paid.affinityGrants[0].from, AFFINITY_EVENT_GRANT[tier(prefixLast)]);
  for (const field of grantFields) for (const event of [prefixLast, suffixLast]) {
    assert.ok(rt(paid.saveData)[field].includes(event.id), `${field} 结算后登记：${event.id}`);
  }
  const after = rewardValues(paid.saveData);
  assert.equal(after.reputation - before.reputation, REPUTATION_EVENT_GRANT[tier(prefixLast)] + REPUTATION_EVENT_GRANT[tier(suffixLast)]);
  const idle = advanceTurn(paid.saveData);
  assert.deepEqual([...idle.reputationGrants, ...idle.affinityGrants], [], '下一轮不补发、不重发');
  assert.deepEqual(rewardValues(idle.saveData), after);
});

for (const entryId of ['song_skip_jin', 'taiquan_skip_song']) {
  test(`${entryId}：缺 granted 字段的旧档返回只登记全部存量，不补发`, () => {
    const entry = P.CONTENT_PACKS.mapEntries.find(e => e.id === entryId);
    // 旧档从入口前读入：先删除快照来源字段，入口初始化沿用现有建档默认值。
    const old = departure(entry, 4);
    for (const field of grantFields) delete rt(old)[field];
    let { s, suffix } = enterSuffix(clone(old), entry);
    // 再模拟旧版保存的入口末尾档：当前 runtime 与入关前快照均无字段。
    for (const field of grantFields) delete rt(s)[field];
    s = clone(s);
    const before = rewardValues(s);
    const existing = [...s.系统.扩展.mapEntryResume.runtime.completedEventIds];
    // 旧版编年史可能不完整；已有完成列表中未被恢复的 id 也必须登记，避免部分数组触发补发。
    rt(s).chronicle = rt(s).chronicle.filter(c => c.id !== `chronicle.${entry.stageId}.${existing[0]}`);
    const returned = I.transitionFromMapEntryStage(s, mods);
    assert.equal(returned.ok, true, returned.reason);
    s = clone(returned.saveData);
    for (const field of grantFields) {
      assert.ok(Array.isArray(rt(s)[field]), `${field} 旧档取得默认数组`);
      for (const id of [...existing, ...suffix]) assert.ok(rt(s)[field].includes(id), `${field} 旧完成全部登记 ${id}`);
    }
    assert.deepEqual(rewardValues(s), before, '返回不补发旧存量');
    for (let i = 0; i < 3; i++) {
      s = advanceTurn(s).saveData;
      assert.deepEqual(rewardValues(s), before, '后续推进不补发旧声望或好感');
    }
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
