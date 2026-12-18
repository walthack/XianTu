import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
const P = await loadTs('../src/modules/contentPacks/index.ts');
const I = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const E = await loadTs('../src/modules/scenarioMods/mapEntries.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const PL = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const Party = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const NV = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const Return = await loadTs('../src/modules/scenarioMods/mapEntryReturn.ts');
const data = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const mods = [...readdirSync(data).filter(f => f.endsWith('.json')).map(f => P.applyContentPackOverlays(JSON.parse(readFileSync(new URL(f, data))))), ...P.CONTENT_PACKS.stages];
const song = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'song_skip_jin');
const taiquan = P.CONTENT_PACKS.mapEntries.find(e => e.id === 'taiquan_skip_song');
const source = mods.find(m => m.manifest.id === 'lcq.stage_07_qingyuan_jiankang');
const travel = JSON.parse(readFileSync(new URL('../mod-kit/numbers-runtime.json', import.meta.url))).crossCountryTravel;
/** 南荒（源关开场所在）→太泉的原有普通路程天数。 */
const plainDays = Math.min(travel.rawDays.南荒?.太泉 ?? travel.rawDays.太泉.南荒, travel.dayCap);
// 太泉解锁的冰蛊一项只看证据事件（PR-04，story.lineUnlock.taiquan.deadlineEvidenceEventIds）：夹具带上默认路线的解蛊拍（殇侯读信）。
const ICE_GU_CURED = 'lcq.event.s05b_shanghou_reads_letter';
const rt = s => s.世界.状态.剧本模组;
const copy = s => JSON.parse(JSON.stringify(s));
const done = s => PL.orderedDoneEventIds(rt(s));
function history(s, eventId) {
 const stageId = mods.find(m => m.scenario.events.some(e => e.id === eventId))?.manifest.id;
 assert.ok(stageId, eventId);
 (rt(s).chronicle ||= []).push({ id: `chronicle.${stageId}.${eventId}`, type: 'event', stageId, sequence: rt(s).chronicle.length + 1 });
}
function save(mod = source) {
 const init = I.buildStrictScenarioInitialization(mod);
 const s = { 元数据: { 时间: { 年: 224, 月: 1, 日: 1, 小时: 12, 分钟: 0 } },
  角色: { 身份: {}, 属性: { 境界: { 名称: '坐照', 阶段: '初期' } }, 位置: init.initialLocation, 背包: { 金钱: {}, 物品: {} } },
  社交: { 关系: {} }, 系统: { 扩展: {} }, 世界: { 状态: { 剧本模组: init.runtimeState } } };
 rt(s).completedEventIds.push('lcq.event.sudaji_south_pact', ICE_GU_CURED);
 rt(s).flags['line.nanhuang.outcome'] = 'resolved';
 return s;
}
function enter(s, entry) {
 const loc = JSON.parse(readFileSync(new URL('../mod-kit/entity-catalog/locations.json', import.meta.url))).entries.find(e => e.id === entry.locationId).definition;
 const selection = M.selectMapTravel(s, entry.locationId);
 assert.equal(selection?.routeId, entry.id);
 assert.equal(M.settleMapTravel(s, selection, mods), true);
 assert.equal(rt(s).modId, entry.stageId);
 assert.equal(rt(s).currentChapterId, entry.start.chapterId);
 assert.equal(R.getScenarioFocusEvent(rt(s))?.id, entry.start.eventId);
 assert.ok(!done(s).includes(entry.start.eventId), '地图抵达不能代替完成首拍');
 assert.equal(s.角色.位置.locationId, entry.locationId);
 assert.equal(s.角色.位置.x, loc.coordinates.x);
 assert.equal(s.角色.位置.y, loc.coordinates.y);
 return s;
}
function finishSuffix(s, entry) {
 const profile = CR.getCanonRailProfile(rt(s));
 for (const id of profile.orderedEventIds) {
  // 确定性合同结算：不调模型、不伪造跳过部分。
  const e = rt(s).events.find(e => e.id === id);
  for (const c of e.completion || []) if (c.path.startsWith('flags.') && c.operator === 'eq') rt(s).flags[c.path.slice(6)] = c.value;
  s = R.advanceScenarioRuntime(s).saveData;
 }
 assert.equal(Return.getMapEntryReturnOffer(s)?.entryId, entry.id);
 return s;
}

test('跳晋→广阳：线卡 active 同口径，首拍 s09_07，无前章 done/过场/秦口信副作用', () => {
 const s = save(), before = copy(s);
 assert.equal(LC.activeLineCompassStep(s, 'song')?.id, 'song_guangyang_skip_jin');
 enter(s, song);
 assert.deepEqual(s.系统.扩展.mapEntryResume.runtime, rt(before));
 assert.deepEqual(s.系统.扩展.mapEntryResume.position, before.角色.位置);
 assert.deepEqual(rt(s).completedChapterIds, []);
 assert.ok(rt(s).chronicle.some(e => e.type === 'stage' && e.stageId === source.manifest.id && e.title.startsWith('暂离')));
 assert.ok(!rt(s).flags['chapter.lcq.stage_09_trade_and_escape.sinking.done']);
 for (const id of ['lcq.event.s09_05_drain_escape', 'lcq.event.s09_06_blacksea_fracture']) assert.ok(!done(s).includes(id));
 assert.equal(rt(s).stageEntryPresentation.text, '');
 assert.ok(!rt(s).events.some(e => e.id === 'liuchao.event.qin_hook_fangshi_rumor'));
});

test('宋入口拒绝：未知线、走过晋、已到 s09_07、宋线已后推；历史入口退出拦截', () => {
 const unknown = save(); rt(unknown).completedEventIds = [];
 assert.equal(E.mapEntryReady(unknown, song), false);
 for (const id of ['lcq.event.s09_05_drain_escape', song.start.eventId, 'lcq.event.s10_02_yeying_pass']) {
  const s = save(); rt(s).completedEventIds.push(id);
  assert.equal(E.mapEntryReady(s, song), false, id);
  assert.notEqual(M.selectMapTravel(s, song.locationId)?.routeId, song.id);
 }
 const walked = save(); rt(walked).completedEventIds.push('lcq.event.s09_05_drain_escape');
 assert.equal(E.mapEntryAt(walked, song.locationId), undefined);
});

test('同一内置关尚未走晋的旧档也可从广阳切到指定拍；原关模板不变', () => {
 const mod = mods.find(m => m.manifest.id === song.stageId), before = copy(mod);
 const s = save(mod);
 s.角色.位置.locationId = 'liuchao.location.jiankang';
 enter(s, song);
 assert.deepEqual(mod, before);
});

test('非宋→苍澜：读 unlock.taiquan，首拍 _07；临安收束与前六拍均不伪造', () => {
 const s = enter(save(), taiquan);
 for (let n = 1; n <= 6; n++) assert.ok(!done(s).includes(`lyl.event.taiquan_sacred_fruit_0${n}`));
 assert.ok(!rt(s).flags['chapter.lyl.taiquan_sacred_fruit.linan_close.done']);
 assert.deepEqual(rt(s).completedChapterIds, []);
});

test('未解锁苍澜不触发入口（只剩原有普通行程）、不接受伪造入口，线卡仍显示时机未到；临安已收束不触发', () => {
 const s = save(); s.角色.属性.境界 = { 名称: '筑基' };
 const before = copy(s);
 assert.equal(E.mapEntryReady(s, taiquan), false);
 const plain = M.selectMapTravel(s, taiquan.locationId), from = rt(s).modId;
 assert.equal(plain?.routeId, 'xc:南荒:太泉');
 assert.equal(M.mapTravelPreview(s, taiquan.locationId).days, plainDays);
 const walker = copy(s);
 assert.equal(M.settleMapTravel(walker, plain, mods), true);
 assert.equal(rt(walker).modId, from, '普通行程只换地点，不切关');
 assert.equal(walker.系统.扩展.mapEntryResume, undefined);
 assert.equal(M.settleMapTravel(s, { source: 'map', actionId: 'forged', fromId: s.角色.位置.locationId, toId: taiquan.locationId, routeId: taiquan.id }, mods), false);
 assert.deepEqual(s, before);
 // 知情锚只供展示，与 readyPath 的已解锁判定独立。
 history(s, 'lcq.event.s02_01');
 const line = P.CONTENT_PACKS.lineCompass.lines.find(l => l.lineId === 'taiquan');
 const known = line.knownWhen?.find(c => c.path?.startsWith('done.'));
 if (known) rt(s).completedEventIds.push(known.path.slice(5));
 const view = LC.lineCompassView(s, { focusEventId: taiquan.start.eventId, compassPointer: () => '' });
 assert.ok(view.others.some(l => l.lineId === 'taiquan' && l.locked && /时机未到/.test(l.name)));
 const noLine = save(); delete rt(noLine).flags['line.nanhuang.outcome']; // 修为够、没有收束线
 assert.equal(E.mapEntryReady(noLine, taiquan), false);
 // 修为、线数都够，但没有冰蛊已解的证据事件：不解锁，苍澜只剩原有普通行程。
 const noCure = save(); rt(noCure).completedEventIds = rt(noCure).completedEventIds.filter(id => id !== ICE_GU_CURED);
 assert.equal(E.mapEntryReady(noCure, taiquan), false);
 assert.equal(M.selectMapTravel(noCure, taiquan.locationId)?.routeId, 'xc:南荒:太泉');
 const closed = save(); rt(closed).completedEventIds.push(taiquan.notAfterEventIds[0]);
 assert.equal(E.mapEntryReady(closed, taiquan), false);
 assert.notEqual(M.selectMapTravel(closed, taiquan.locationId)?.routeId, taiquan.id);
});

test('返回续点、首拍到末拍后缀推进、JSON 读档与幂等；两入口顺序可互换', () => {
 for (const order of [[song, taiquan], [taiquan, song]]) {
  let s = save();
  for (const entry of order) {
   const before = copy(s);
   s = enter(s, entry);
   s = copy(s);
   assert.equal(LR.repairLingeringMapEntryMessage(s), 0);
   s = R.advanceScenarioRuntime(s).saveData;
   assert.equal(R.getScenarioFocusEvent(rt(s))?.id, entry.start.eventId);
   assert.equal(Return.getMapEntryReturnOffer(s), null);
   s = finishSuffix(s, entry);
   assert.ok(!done(s).includes(entry.notAfterEventIds[0]));
   const result = I.transitionFromMapEntryStage(copy(s), mods);
   assert.equal(result.ok, true, result.reason); s = result.saveData;
   assert.equal(rt(s).modId, rt(before).modId);
   assert.equal(rt(s).currentChapterId, rt(before).currentChapterId);
   assert.deepEqual(rt(s).completedEventIds, rt(before).completedEventIds);
   assert.deepEqual(s.角色.位置, before.角色.位置);
   assert.equal(s.系统.扩展.mapEntryResume, undefined);
   assert.equal(E.mapEntryReady(s, entry), false);
   assert.notEqual(M.selectMapTravel(s, entry.locationId)?.routeId, entry.id);
  }
 }
});

test('跨入口继承在队名单、身份、背包；太泉 _07 四组合沿用原变体', () => {
 const actor = 'liuchao.character.xiao_yao_yi';
 const join = PL.playerLedgerRules().partyJoins.find(r => r.characterId === actor);
 assert.ok(join);
 for (const entry of [song, taiquan]) for (const withKey of [false, true]) for (const withXiao of [false, true]) {
  let s = save();
  history(s, 'lcq.event.s02_06'); // 已入队凝羽，宋入口也验证非空名单。
  if (withXiao) history(s, join.eventId);
  // 已救萧的路由会略过宋入口，所以这里只将太泉用于四组合；宋以既有南荒在队表核对。
  if (entry === song && !E.mapEntryReady(s, entry)) continue;
  if (withKey) s.角色.背包.物品['lyl.item.np025'] = { id: 'lyl.item.np025', 名称: '钥匙', 数量: 1 };
  rt(s).playerIdentities = { test_identity: { status: 'active', history: [] } };
  const roster = Party.partyRoster(rt(s)), bag = copy(s.角色.背包);
  assert.ok(roster.has('liuchao.character.ning_yu'));
  s = enter(s, entry);
  assert.deepEqual(Party.partyRoster(rt(s)), roster);
  assert.deepEqual(s.角色.背包, bag);
  assert.equal(rt(s).playerIdentities.test_identity.status, 'active');
  if (entry === taiquan) {
   assert.equal(Party.isInParty(rt(s), actor), withXiao);
   const e = rt(s).events.find(e => e.id === entry.start.eventId);
   const narrative = NV.resolveScenarioEventNarrative(e, rt(s).flags, [], rt(s), s);
   assert.equal(/钥匙/.test(narrative.description), withKey);
   assert.equal(/萧遥逸带伤/.test(narrative.description), withXiao);
  }
  const returned = I.transitionFromMapEntryStage(finishSuffix(copy(s), entry), mods);
  assert.equal(returned.ok, true, returned.reason);
  assert.deepEqual(Party.partyRoster(rt(returned.saveData)), roster);
  assert.deepEqual(returned.saveData.角色.背包, bag);
  assert.equal(rt(returned.saveData).playerIdentities.test_identity.status, 'active');
 }
});

test('两个入口首拍通过生产结构化行动完成，随后推进到下一拍', () => {
 for (const entry of [song, taiquan]) {
  let s = enter(save(), entry);
  const action = R.getCurrentStoryEventActions(s).find(a => a.eventId === entry.start.eventId && a.actionId === 'advance_declared_objective');
  assert.ok(action);
  assert.equal(R.recordStoryEventStructuredAction(s, action).completed, true);
  s = R.advanceScenarioRuntime(s).saveData;
  assert.ok(done(s).includes(entry.start.eventId));
  assert.notEqual(R.getScenarioFocusEvent(rt(s))?.id, entry.start.eventId);
  assert.ok(!done(s).includes(entry.notAfterEventIds[0]));
 }
});

test('续关后仍保留返回源关入口；实际界面并列展示继续启程与返回', () => {
 for (const entry of [song, taiquan]) {
  let s = finishSuffix(enter(save(), entry), entry);
  const sourceId = s.系统.扩展.mapEntryResume.runtime.modId;
  const next = I.transitionToNextScenarioStage(s, mods);
  assert.equal(next.ok, true, next.reason); s = next.saveData;
  assert.equal(s.系统.扩展.mapEntryResume.runtime.modId, sourceId);
  assert.equal(Return.getMapEntryReturnOffer(s), null);
  const rail = CR.getCanonRailProfile(rt(s));
  assert.ok(rail);
  // 下一关走完同样可以返回；不要求这是整条国家线的终关。
  for (const id of rail.orderedEventIds) {
   const e = rt(s).events.find(e => e.id === id);
   for (const c of e?.completion || []) if (c.path.startsWith('flags.') && c.operator === 'eq') rt(s).flags[c.path.slice(6)] = c.value;
   s = R.advanceScenarioRuntime(s).saveData;
  }
  assert.equal(Return.getMapEntryReturnOffer(s)?.entryId, entry.id);
  const result = I.transitionFromMapEntryStage(s, mods);
  assert.equal(result.ok, true, result.reason);
  assert.equal(rt(result.saveData).modId, sourceId);
 }
 const panel = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
 assert.match(panel, /<div v-if="mapEntryReturnOffer"/);
 assert.match(panel, /\n  if \(mapEntryReturnOffer\.value\) items\.push/);
});

test('生产存档结构经 JSON/整链 loadRepairs 仍保留起点、续点及首拍未完成', async () => {
 const DR = await loadTs('../src/utils/dataRepair.ts');
 for (const entry of [song, taiquan]) {
  let s = I.applyStrictScenarioInitializationToSave(DR.createMinimalSaveDataV3(), I.buildStrictScenarioInitialization(source));
  rt(s).completedEventIds.push('lcq.event.sudaji_south_pact', ICE_GU_CURED);
  rt(s).flags['line.nanhuang.outcome'] = 'resolved';
  s.角色.属性.境界 = { 名称: '坐照', 阶段: '初期' };
  s = enter(s, entry);
  s = copy(s);
  LR.applyLoadRepairs(s);
  s = R.advanceScenarioRuntime(s).saveData;
  assert.equal(rt(s).mapEntryStart, entry.id);
  assert.equal(s.系统.扩展.mapEntryResume.entryId, entry.id);
  assert.equal(R.getScenarioFocusEvent(rt(s))?.id, entry.start.eventId);
  assert.ok(!done(s).includes(entry.start.eventId));
  assert.ok(!done(s).includes(entry.notAfterEventIds[0]));
 }
});

test('走过晋/走过临安收束只剩编年史记录（已切到后面的关）的存档同样不触发', () => {
 for (const entry of [song, taiquan]) for (const id of entry.notAfterEventIds) {
  const s = save(); history(s, id);
  assert.ok(!rt(s).completedEventIds.includes(id));
  assert.equal(E.mapEntryReady(s, entry), false, id);
  assert.equal(E.mapEntryAt(s, entry.locationId), undefined, id);
 }
});

test('就绪入口按片刻回放；用过之后原有普通路线、真实天数与手打国内移动都还在', () => {
 const s = save(), ready = M.selectMapTravel(s, taiquan.locationId);
 assert.deepEqual(M.mapTravelPlaybackRoute(s, ready), { days: 0 });
 s.系统.扩展.mapEntryVisits = { [taiquan.id]: true };
 const plain = M.selectMapTravel(s, taiquan.locationId);
 assert.equal(plain.routeId, 'xc:南荒:太泉');
 assert.equal(M.mapTravelPlaybackRoute(s, plain).days, plainDays);
 // 太泉国内别处手打「我去苍澜」：入口就绪时不许绕开地图确认，用过后照走国内片刻。
 const name = M.mapCapitalMarkers().find(m => m.id === taiquan.locationId).name;
 const other = JSON.parse(readFileSync(new URL('../mod-kit/entity-catalog/locations.json', import.meta.url))).entries
  .find(e => e.definition.country === '太泉' && e.id !== taiquan.locationId && !name.includes(e.definition.name) && !e.definition.name.includes(name));
 assert.ok(other);
 s.角色.位置.locationId = other.id;
 assert.equal(M.domesticTypedTravel(s, `我去${name}`)?.toId, taiquan.locationId);
 delete s.系统.扩展.mapEntryVisits;
 assert.equal(E.mapEntryReady(s, taiquan), true);
 assert.equal(M.domesticTypedTravel(s, `我去${name}`), undefined);
});

test('秦入口进行中不叠开章拍入口；返回后沿原关链仍能正常走进入口所在关', () => {
 const busy = save(); busy.系统.扩展.mapEntryResume = { entryId: 'qin', runtime: copy(rt(busy)), position: {} };
 for (const entry of [song, taiquan]) assert.equal(E.mapEntryReady(busy, entry), false);

 let s = I.transitionFromMapEntryStage(finishSuffix(enter(save(), song), song), mods).saveData;
 assert.equal(rt(s).mapEntryStart, undefined);
 rt(s).nextStageId = rt(s).nextStageReadyId = song.stageId;
 const next = I.transitionToNextScenarioStage(s, mods);
 assert.equal(next.ok, true, next.reason);
 assert.equal(rt(next.saveData).mapEntryStart, undefined);
 // 正常入关取整关主线，不沿用入口后缀；离开源关的「完成」条目照记。
 assert.ok(CR.getCanonRailProfile(rt(next.saveData)).orderedEventIds.includes(song.notAfterEventIds[0]));
 const stages = rt(next.saveData).chronicle.filter(e => e.type === 'stage' && e.stageId === source.manifest.id).map(e => e.title.slice(0, 2));
 assert.deepEqual(stages, ['暂离', '完成']);
});

/** 按 rail 逐拍结算到 untilId（含）为止；可选拍不碰。 */
function walkTo(s, untilId) {
 for (const id of CR.getCanonRailProfile(rt(s)).orderedEventIds) {
  const e = rt(s).events.find(e => e.id === id);
  for (const c of e.completion || []) if (c.path.startsWith('flags.') && c.operator === 'eq') rt(s).flags[c.path.slice(6)] = c.value;
  s = R.advanceScenarioRuntime(s).saveData;
  if (id === untilId) return s;
 }
 assert.fail(untilId);
}
const buttons = (s, eventId) => R.getCurrentStoryExplorationActions(s).filter(a => a.eventId === eventId);

for (const [label, entry, optionalId, triggerId, nextId, actionIds] of [
 ['太泉苍澜水果巷', taiquan, 'lyl.event.char_he_yilian_canglan_alley', 'lyl.event.taiquan_sacred_fruit_09', 'lyl.event.taiquan_sacred_fruit_10', ['act.hyl.canglan.stand_by', 'act.hyl.canglan.intercept']],
 ['宋泉玉姬献魂丹', song, 'lcq.event.quanyuji_soul_pill', 'lcq.event.s09_07_feiniao_infiltration', 'lcq.event.s09_08_six_doors_confession', ['swallow_quanyuji_soul_pill']],
]) test(`从入口进关保留起点之后才触发的可选拍：${label}（读档后仍在，到点激活给按钮，过点关窗）`, () => {
 let s = copy(enter(save(), entry));
 LR.applyLoadRepairs(s);
 assert.ok(rt(s).events.some(e => e.id === optionalId));
 assert.ok(rt(s).chapters.find(c => c.id === entry.start.chapterId).eventIds.includes(optionalId));
 assert.ok(!rt(s).activeEventIds.includes(optionalId), '没到触发点不提前出现');
 assert.deepEqual(buttons(s, optionalId), []);

 s = copy(walkTo(s, triggerId));
 LR.applyLoadRepairs(s);
 assert.ok(rt(s).activeEventIds.includes(optionalId));
 assert.equal(R.getScenarioFocusEvent(rt(s))?.id, nextId, '可选拍不抢主线焦点');
 assert.deepEqual(buttons(s, optionalId).map(a => a.actionId).sort(), [...actionIds].sort());

 // 点了能完成。
 const chosen = copy(s);
 assert.equal(R.recordStoryEventStructuredAction(chosen, buttons(chosen, optionalId).find(a => a.actionId === actionIds[0])).completed, true);
 assert.ok(done(R.advanceScenarioRuntime(chosen).saveData).includes(optionalId));
 // 不点也不挡主线，过了窗口就收起、不记完成。
 const passed = walkTo(s, nextId);
 assert.ok(!rt(passed).activeEventIds.includes(optionalId));
 assert.ok(!done(passed).includes(optionalId));
});

test('前置在被跳过部分的可选拍照旧略去（云如瑶私定要 s09_02，属走过晋的剧情）', () => {
 const id = 'lcq.event.yun_ruyao_private_vow';
 assert.ok(mods.find(m => m.manifest.id === song.stageId).scenario.events.some(e => e.id === id));
 const s = enter(save(), song);
 assert.ok(!rt(s).events.some(e => e.id === id));
 assert.ok(!rt(s).chapters.some(c => c.eventIds.includes(id)));
});

test('从入口关或后续关返回：编年史记的是当前走完的那一关', () => {
 for (const entry of [song, taiquan]) for (const later of [false, true]) {
  let s = finishSuffix(enter(save(), entry), entry);
  if (later) {
   const next = I.transitionToNextScenarioStage(s, mods);
   assert.equal(next.ok, true, next.reason);
   s = finishSuffix(next.saveData, entry);
   assert.notEqual(rt(s).modId, entry.stageId);
  }
  const { modId, modName } = rt(s);
  const result = I.transitionFromMapEntryStage(s, mods);
  assert.equal(result.ok, true, result.reason);
  const item = rt(result.saveData).chronicle.find(e => e.id === `chronicle.mapEntryReturn.${entry.id}`);
  assert.equal(item.stageId, modId);
  assert.equal(item.title, `完成「${modName}」`);
 }
});

test('广阳标记只在宋入口就绪时出现；苍澜是跨国代表点，照常显示', () => {
 const has = (s, entry) => M.withMapCapitalMarkers([], s).some(m => m.id === entry.locationId);
 const s = save();
 assert.equal(has(s, song), true);
 assert.equal(has(undefined, song), false);
 const walked = save(); rt(walked).completedEventIds.push(song.notAfterEventIds[0]);
 const used = save(); used.系统.扩展.mapEntryVisits = { [song.id]: true };
 for (const blocked of [walked, used, enter(save(), song)]) {
  assert.equal(E.mapEntryReady(blocked, song), false);
  assert.equal(has(blocked, song), false);
 }
 const locked = save(); locked.角色.属性.境界 = { 名称: '筑基' };
 assert.equal(E.mapEntryReady(locked, taiquan), false);
 for (const any of [s, locked, undefined]) assert.equal(has(any, taiquan), true);
 const panel = readFileSync(new URL('../src/components/dashboard/GameMapPanel.vue', import.meta.url), 'utf8');
 assert.match(panel, /withMapCapitalMarkers\(stageLocations, markerSave\)/);
 // 地图页常驻不重挂：回到页面时标记有变要重载。
 assert.match(panel, /onActivated\(\(\) => \{[\s\S]*?if \(ids !== loadedCapitalIds\) loadMapData\(/);
});

test('跨入口进关、走完后缀、返回：谢艺两态（#278）与凝羽已死（#275）的标记原样保留，读档改正无事可做', async () => {
 const Absence = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
 const keys = ['character.xie_yi.status', 'branch.lcq.if_xieyi_longrest.active', 'character.ning_yu.status'];
 const pick = s => Object.fromEntries(keys.map(k => [k, rt(s).flags[k]]));
 for (const entry of [song, taiquan]) for (const xie of ['dead', 'longrest']) for (const ning of [undefined, 'dead']) {
  let s = save();
  history(s, 'lcq.event.xieyi_entrustment');
  rt(s).flags['character.xie_yi.status'] = xie;
  if (xie === 'longrest') rt(s).flags['branch.lcq.if_xieyi_longrest.active'] = true;
  if (ning) rt(s).flags['character.ning_yu.status'] = ning;
  const want = pick(s), label = `${entry.id} ${xie} ${ning}`;
  s = enter(s, entry);
  assert.deepEqual(pick(s), want, label + ' 进关');
  assert.equal(Absence.repairFateStatuses(rt(s)), 0, label + ' 进关');
  s = finishSuffix(s, entry);
  assert.deepEqual(pick(s), want, label + ' 后缀');
  const returned = I.transitionFromMapEntryStage(s, mods);
  assert.equal(returned.ok, true, returned.reason);
  assert.deepEqual(pick(returned.saveData), want, label + ' 返回');
  assert.equal(Absence.repairFateStatuses(rt(returned.saveData)), 0, label + ' 返回');
 }
});
