// 新换人规则 PR-3：到待命地点接回、满员现场替换、满员入队拍选换下谁、待命按缺席处理。总开关在仓库配置里是关的，测试里用 setPartySwapRulesForTest 打开。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const F = await loadTs('../src/modules/scenarioMods/partyRefusal.ts');
const PR = await loadTs('../src/modules/scenarioMods/presence.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const rules = S.partySwapRules(), ledger = L.playerLedgerRules();
const START = 'lcq.stage_01';
const JOIN = 'lcq.event.s02_06', SHOAL = 'lcq.event.rainforest_black_shoal', TRUST = 'lcq.event.xieyi_entrustment';
const RESCUE = 'lcq.event.s12_10_rescue_xiao', LATER = 'lcq.event.s05b_wuer_suli_depart', YEYING = 'lcq.event.s10_02_yeying_pass';
const NING = 'liuchao.character.ning_yu', ZI = 'liuchao.character.xiao_zi', XIAO = 'liuchao.character.xiao_yao_yi';
const WU = 'liuchao.character.wu_er_lang', XIE = 'liuchao.character.xie_yi', YUN = 'liuchao.character.yun_cang_feng';
const JIANKANG = 'liuchao.location.jiankang', JIANGZHOU = 'liuchao.location.jiangzhou';
const runtime = (...ids) => ({
  modId: START, pathReceipts: {},
  chronicle: ids.map((id, sequence) => ({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence })),
});
const clone = value => JSON.parse(JSON.stringify(value));
const enable = (t, extra = {}) => {
  t.after(() => { S.setPartySwapRulesForTest(); L.setPlayerLedgerRulesForTest(); });
  S.setPartySwapRulesForTest({ ...rules, enabled: true, ...extra });
};
const names = set => [...set].sort();
const party = state => [names(S.occupyingMembers(state)), names(S.partyStandbyMembers(state))];
// 四个普通同伴依次入队的规则表：造满员用（正式规则表只有三个普通同伴，队伍满不了）。
const fourJoins = { ...ledger, partyLeaves: [], partyJoins: [
  { eventId: JOIN, characterId: NING }, { eventId: SHOAL, characterId: ZI }, { eventId: TRUST, characterId: XIAO }, { eventId: RESCUE, characterId: WU },
] };
/** 这一拍上「带上／不带」和「换下谁」的回执，格式同按钮写的。 */
const decide = (state, eventId, characterId, decision, out) => {
  const add = (receiptId, mutexGroupId) => { state.pathReceipts[receiptId] = { receiptId, mutexGroupId, sourceEventId: eventId, choiceId: 'x' }; };
  add(A.rejoinReceipt(eventId, characterId, decision), A.rejoinGroup(eventId, characterId));
  if (out) add(A.swapOutReceipt(eventId, characterId, out), A.swapOutGroup(eventId, characterId));
  return state;
};

test('正式规则表：普通同伴只有三人，等于队伍上限，现有内容走不到满员替换', () => {
  const normal = new Set(ledger.partyJoins.filter(rule => !rule.plotForced).map(rule => rule.characterId));
  assert.deepEqual(names(normal), [NING, XIAO, ZI].sort());
  assert.equal(S.partyCapacity(), 3);
});

test('接回：人在待命地点、未满，直接入队；写一条接回记录，可反复解散再接回', t => {
  enable(t);
  const state = runtime(JOIN, TRUST, RESCUE);
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  assert.deepEqual(party(state), [[XIAO, ZI].sort(), [NING]]);
  assert.deepEqual(S.recallOptions(state, { locationId: JIANGZHOU }), []);
  assert.deepEqual(S.recallOptions(state, { locationId: JIANKANG }), [{ characterId: NING, label: '建康·玉鸡巷程宅', replaceable: [] }]);
  assert.deepEqual(S.recallOptions(state, { locationId: JIANKANG, inCombat: true }), []);
  assert.deepEqual(S.recallFromStandby(state, NING, { locationId: JIANGZHOU }), { ok: false, reason: 'not_at_standby_location' });
  assert.deepEqual(S.recallFromStandby(state, NING, {}), { ok: false, reason: 'not_at_standby_location' });
  assert.deepEqual(S.recallFromStandby(state, NING, { locationId: JIANKANG, inCombat: true }), { ok: false, reason: 'in_combat' });
  assert.equal(state.partyStandby.records.length, 1, '被拒不写记录');
  assert.deepEqual(S.recallFromStandby(state, NING, { locationId: JIANKANG }), { ok: true, reason: 'not_full_direct' });
  assert.deepEqual(state.partyStandby.records.at(-1), { characterId: NING, afterEventId: RESCUE, source: 'recall' });
  assert.deepEqual(party(state), [[NING, XIAO, ZI].sort(), []]);
  assert.equal(P.isInParty(state, NING), true);
  assert.deepEqual(S.recallFromStandby(state, NING, { locationId: JIANKANG }), { ok: false, reason: 'already_in_party' });
  // 再解散、再接回：同一锚点上的记录按写入先后应用；存档 JSON 往返后读法不变。
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  assert.deepEqual(party(clone(state)), [[XIAO, ZI].sort(), [NING]]);
  assert.equal(S.recallFromStandby(state, NING, { locationId: JIANKANG }).ok, true);
  assert.deepEqual(party(clone(state)), [[NING, XIAO, ZI].sort(), []]);
  assert.equal(state.partyStandby.records.length, 4);
  // 往后完成别的事件，接回的人仍在队。
  assert.equal(P.isInParty({ ...runtime(JOIN, TRUST, RESCUE, LATER), partyStandby: state.partyStandby }, NING), true);
});

test('不可接回：没在待命、已死、剧情锁定段、总开关关闭；手写的接回记录对没在待命的人不生效', t => {
  enable(t);
  // 萧遥逸还没入过队：人在江州也接不到。
  const state = runtime(JOIN, TRUST);
  assert.deepEqual(S.recallFromStandby(state, XIAO, { locationId: JIANGZHOU }), { ok: false, reason: 'not_on_standby' });
  assert.equal(state.partyStandby, undefined);
  state.partyStandby = { version: 1, records: [{ characterId: XIAO, afterEventId: TRUST, source: 'recall' }] };
  assert.equal(P.isInParty(state, XIAO), false);
  // 待命期间记为死亡：不可接回，也不再算待命。
  const dead = runtime(JOIN, TRUST);
  assert.equal(S.dismissToStandby(dead, NING).ok, true);
  dead.flags = { 'character.ning_yu.status': 'dead' };
  assert.deepEqual(S.recallFromStandby(dead, NING, { locationId: JIANKANG }), { ok: false, reason: 'dead_or_recovering' });
  assert.deepEqual(S.recallOptions(dead, { locationId: JIANKANG }), []);
  const locked = runtime(JOIN, TRUST);
  assert.equal(S.dismissToStandby(locked, NING).ok, true);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: [RESCUE] }] });
  assert.deepEqual(S.recallFromStandby(locked, NING, { locationId: JIANKANG }), { ok: false, reason: 'story_locked' });
  assert.deepEqual(S.recallOptions(locked, { locationId: JIANKANG }), []);
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  const before = clone(locked);
  assert.deepEqual(S.recallFromStandby(locked, NING, { locationId: JIANKANG }), { ok: false, reason: 'disabled' });
  assert.deepEqual(S.recallOptions(locked, { locationId: JIANKANG }), []);
  assert.deepEqual(locked, before);
});

test('满员现场替换：须选出换下谁，被换下的人回去待命；剧情强制同行、不在队的人不能当被换下的人', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest({ ...fourJoins, partyJoins: [...fourJoins.partyJoins, { eventId: LATER, characterId: XIE, plotForced: true }] });
  const state = runtime(JOIN, SHOAL, TRUST);
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  state.chronicle.push(...runtime(RESCUE, LATER).chronicle.map((entry, n) => ({ ...entry, sequence: 3 + n })));
  assert.deepEqual(party(state), [[WU, XIAO, ZI].sort(), [NING]]);
  assert.ok(S.partyForcedMembers(state).has(XIE));
  assert.deepEqual(S.recallOptions(state, { locationId: JIANKANG }), [{ characterId: NING, label: '建康·玉鸡巷程宅', replaceable: [ZI, XIAO, WU] }]);
  const ask = replaceId => S.recallFromStandby(state, NING, { locationId: JIANKANG, replaceId });
  assert.deepEqual(ask(), { ok: false, reason: 'need_replace' });
  assert.deepEqual(ask(XIE), { ok: false, reason: 'forced_member' });
  assert.deepEqual(ask(NING), { ok: false, reason: 'not_in_party' });
  assert.equal(state.partyStandby.records.length, 1, '被拒不写记录');
  assert.deepEqual(ask(WU), { ok: true, reason: 'swap_on_site' });
  assert.deepEqual(state.partyStandby.records.slice(1), [
    { characterId: WU, afterEventId: LATER, source: 'dismiss' }, { characterId: NING, afterEventId: LATER, source: 'recall' },
  ]);
  assert.deepEqual(party(clone(state)), [[NING, XIAO, ZI].sort(), [WU]]);
  assert.equal(S.standbyLocationOf(WU).locationId, 'lcq.location.huamiao_village');
  // 手写的接回记录在队满时当没写：不会把队伍撑超员。
  state.partyStandby.records.push({ characterId: WU, afterEventId: LATER, source: 'recall' });
  assert.deepEqual(party(state), [[NING, XIAO, ZI].sort(), [WU]]);
  // 配置关掉现场替换：满员时接不回。
  S.setPartySwapRulesForTest({ ...rules, enabled: true, recall: { ...rules.recall, swapOnSiteWhenFull: false } });
  assert.deepEqual(S.recallFromStandby(state, WU, { locationId: 'lcq.location.huamiao_village', replaceId: ZI }), { ok: false, reason: 'recall_unavailable' });
});

test('满员入队拍（在队账）：按回执换下选中的人；选「不带」新人不在队也不算待命；没有回执的老档照旧排候补', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest(fourJoins);
  const before = runtime(JOIN, SHOAL, TRUST), full = () => runtime(JOIN, SHOAL, TRUST, RESCUE);
  const ask = state => P.pendingPartyRejoins(state, [RESCUE]).get(RESCUE);
  assert.deepEqual(ask(before), [WU], '满员：这一拍要问');
  const swapped = decide(full(), RESCUE, WU, 'take', ZI);
  assert.deepEqual(party(swapped), [[NING, WU, XIAO].sort(), [ZI]]);
  assert.deepEqual(P.partyRosterWithForced(swapped).waiting, []);
  const declined = decide(full(), RESCUE, WU, 'leave');
  assert.deepEqual(party(declined), [[NING, XIAO, ZI].sort(), []]);
  assert.deepEqual([P.partyRosterWithForced(declined).waiting, [...P.refusedCompanions(declined).keys()]], [[], [WU]]);
  assert.deepEqual(P.partyRosterWithForced(full()).waiting, [WU], '没有回执：候补');
  // 回执点名的人当时不在队：不换，新人排候补。
  const stale = decide(full(), RESCUE, WU, 'take', XIE);
  assert.deepEqual([party(stale), P.partyRosterWithForced(stale).waiting], [[[NING, XIAO, ZI].sort(), []], [WU]]);
  // 回执的来源事件或互斥组对不上：当没写。
  for (const field of ['sourceEventId', 'mutexGroupId', 'receiptId']) {
    const forged = decide(full(), RESCUE, WU, 'take', ZI);
    forged.pathReceipts[A.swapOutReceipt(RESCUE, WU, ZI)][field] = 'x';
    assert.deepEqual(P.partyRosterWithForced(forged).waiting, [WU], field);
  }
  // 别的拍、别的新人的回执不算数。
  const other = full();
  decide(other, RESCUE, WU, 'take');
  decide(other, TRUST, WU, 'take', ZI);
  assert.deepEqual(P.partyRosterWithForced(other).waiting, [WU]);
  // 未满（先解散一人）：不问，直接入队。
  const room = runtime(JOIN, SHOAL, TRUST);
  assert.equal(S.dismissToStandby(room, NING).ok, true);
  assert.deepEqual(ask(room), []);
  room.chronicle.push({ ...full().chronicle[3] });
  assert.deepEqual(party(room), [[WU, XIAO, ZI].sort(), [NING]]);
  // inLineFullPolicy 为 waitlist：满员也不问，排候补。总开关关闭：回执不读，排候补。
  S.setPartySwapRulesForTest({ ...rules, enabled: true, inLineFullPolicy: 'waitlist' });
  assert.deepEqual([ask(before), P.partyRosterWithForced(swapped).waiting], [[], [WU]]);
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.deepEqual([ask(before), P.partyRosterWithForced(swapped).waiting, names(P.partyRoster(swapped))], [[], [WU], [NING, XIAO, ZI].sort()]);
});

test('满员入队拍换下的人：后来别的队友死亡，重算队伍时不会自动归队（Codex 2026-12-19 复核）', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest(fourJoins);
  const state = decide(runtime(JOIN, SHOAL, TRUST, RESCUE), RESCUE, WU, 'take', ZI);
  assert.deepEqual(party(state), [[NING, WU, XIAO].sort(), [ZI]]);
  // 凝羽记为死亡：重算时她的入队不算数，到换人那一拍队伍读成未满，换下小紫的回执照样生效。
  state.flags = { 'character.ning_yu.status': 'dead' };
  assert.deepEqual(party(state), [[WU, XIAO].sort(), [ZI]]);
  assert.deepEqual(P.partyRosterWithForced(state).waiting, []);
  // 场景账里记死亡（走另一条读法）：同样不归队。
  const scene = decide(runtime(JOIN, SHOAL, TRUST, RESCUE), RESCUE, WU, 'take', ZI);
  scene.sceneLedger = { actors: { [NING]: { status: 'dead' } } };
  assert.deepEqual(party(scene), [[WU, XIAO].sort(), [ZI]]);
  // 要到待命地点才接得回。
  assert.equal(S.recallFromStandby(state, ZI, { locationId: JIANGZHOU }).ok, true);
  assert.deepEqual(party(state), [[WU, XIAO, ZI].sort(), []]);
});

test('满员入队拍换下的人：换入的新人自己后来死亡，被换下的人仍在待命、不会自动归队（Codex 2026-12-19 第二轮复核）', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest(fourJoins);
  const state = decide(runtime(JOIN, SHOAL, TRUST, RESCUE), RESCUE, WU, 'take', ZI);
  assert.deepEqual(party(state), [[NING, WU, XIAO].sort(), [ZI]]);
  // 武二郎记为死亡：重算时他的入队不算数，换下小紫的回执照样生效。
  state.flags = { 'character.wu_er_lang.status': 'dead' };
  assert.deepEqual(party(state), [[NING, XIAO].sort(), [ZI]]);
  assert.deepEqual(P.partyRosterWithForced(state).waiting, []);
  // 场景账里记死亡（走另一条读法）：同样不归队。
  const scene = decide(runtime(JOIN, SHOAL, TRUST, RESCUE), RESCUE, WU, 'take', ZI);
  scene.sceneLedger = { actors: { [WU]: { status: 'dead' } } };
  assert.deepEqual(party(scene), [[NING, XIAO].sort(), [ZI]]);
  // 新人已死、当时选的是「不带」：没有换下谁，队伍不变。
  const declined = decide(runtime(JOIN, SHOAL, TRUST, RESCUE), RESCUE, WU, 'leave');
  declined.flags = { 'character.wu_er_lang.status': 'dead' };
  assert.deepEqual(party(declined), [[NING, XIAO, ZI].sort(), []]);
  // 要到待命地点才接得回。
  assert.equal(S.recallFromStandby(state, ZI, { locationId: JIANGZHOU }).ok, true);
  assert.deepEqual(party(state), [[NING, XIAO, ZI].sort(), []]);
});

test('离队过的人再遇入队拍：总开关关闭时要问带不带，打开后未满直接入队、不再问', t => {
  t.after(() => { S.setPartySwapRulesForTest(); L.setPlayerLedgerRulesForTest(); });
  L.setPlayerLedgerRulesForTest({ ...ledger, partyLeaves: [{ eventId: LATER, characterId: NING }], partyJoins: [{ eventId: JOIN, characterId: NING }, { eventId: RESCUE, characterId: NING }] });
  const before = runtime(JOIN, LATER), after = runtime(JOIN, LATER, RESCUE);
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.deepEqual([P.pendingPartyRejoins(before, [RESCUE]).get(RESCUE), P.isInParty(after, NING)], [[NING], false]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true });
  assert.deepEqual([P.pendingPartyRejoins(before, [RESCUE]).get(RESCUE), P.isInParty(after, NING)], [[], true]);
  // 以前选过「不带」的回执照旧算数；已死照旧不入队。
  assert.equal(P.isInParty(decide(runtime(JOIN, LATER, RESCUE), RESCUE, NING, 'leave'), NING), false);
  assert.equal(P.isInParty({ ...after, flags: { 'character.ning_yu.status': 'dead' } }, NING), false);
});

test('待命的人遇到自己的入队拍：未满直接回队（总策划 2026-12-19 15:00 定）', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest({ ...ledger, partyJoins: [...ledger.partyJoins, { eventId: LATER, characterId: NING }] });
  const state = runtime(JOIN, TRUST);
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  assert.deepEqual(P.pendingPartyRejoins(state, [LATER]).get(LATER), []);
  state.chronicle.push({ id: 'chronicle.prev.' + LATER, type: 'event', stageId: 'prev', sequence: 2 });
  assert.deepEqual(party(state), [[NING, ZI].sort(), []]);
});

// —— 以下走正式引擎：按实装关卡组装合同，选择、落账、推进都不绕开。 ——
const mods = await loadMainlineMods();
const actions = save => R.getCurrentStoryEventActions(save);
function start(id, ...done) {
  const mod = mods.find(m => m.scenario.events.some(e => e.id === id));
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod)), r = rt(save);
  r.worldTurn = 1;
  r.activeEventIds = [id];
  r.currentChapterId = r.chapters.find(c => c.eventIds.includes(id))?.id || r.currentChapterId;
  const e = r.events.find(e => e.id === id), loc = r.canon.locations.find(l => l.id === e.locationId);
  if (loc) save.角色.位置 = { 描述: loc.name, 地点ID: loc.id, ...loc.coordinates };
  for (const past of done) (r.chronicle ||= []).push({ id: 'chronicle.prev.' + past, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });
  I.syncPlayerLedgers(r);
  return save;
}
function finish(save, action) {
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  const after = R.advanceScenarioRuntime(save).saveData;
  assert.ok(L.orderedDoneEventIds(rt(after)).includes(action.eventId), action.eventId);
  return after;
}
// 夜影关这一拍让武二郎以普通同伴入队（夹具规则）；此前凝羽、小紫、萧遥逸已在队，队伍已满。
const atYeying = { ...ledger, partyLeaves: [], partyJoins: [
  { eventId: JOIN, characterId: NING }, { eventId: TRUST, characterId: ZI }, { eventId: RESCUE, characterId: XIAO }, { eventId: YEYING, characterId: WU },
] };
// 页面上按钮前面还有引擎按对象加的「行动 · 某人 · 」；「不带」那一项对象就是新人，文字只留「不带」。
const SWAP = name => `换下${name}，带上武二郎`, DECLINE = '武二郎 · 不带';
const pick = (list, text) => { const hit = list.filter(a => a.label.endsWith(text)); assert.equal(hit.length, 1, text); return hit[0]; };

test('满员入队拍（页面按钮）：出「换下某人」各一项和「不带」，原动作点不了；选换下谁，新人入队、那人待命', t => withFixedHost(async () => {
  L.setPlayerLedgerRulesForTest(atYeying);
  enable(t);
  const off = start(YEYING, JOIN, TRUST, RESCUE);
  const save = start(YEYING, JOIN, TRUST, RESCUE);
  const list = actions(save);
  assert.equal(list.length, 4, JSON.stringify(list.map(a => a.label)));
  for (const text of [SWAP('凝羽'), SWAP('小紫'), SWAP('萧遥逸'), DECLINE]) pick(list, text);
  const original = rt(save).events.find(e => e.id === YEYING).playerCompletionContract.actions.find(a => !a.id.includes('.party_rejoin.'));
  assert.equal(R.recordStoryEventStructuredAction(save, { ...list[0], actionId: original.id }).attempted, false, '原动作绕不过选择');
  const after = finish(clone(save), pick(list, SWAP('小紫'))), r = rt(after);
  assert.deepEqual(party(r), [[NING, WU, XIAO].sort(), [ZI]]);
  assert.equal(A.swapOutChoice(r.pathReceipts, YEYING, WU), ZI);
  assert.equal(A.rejoinDecision(r.pathReceipts, YEYING, WU), 'take');
  // 选「不带」：队伍不变，新人不在队、不算待命。
  const declined = rt(finish(clone(save), pick(list, DECLINE)));
  assert.deepEqual(party(declined), [[NING, XIAO, ZI].sort(), []]);
  assert.equal(P.isInParty(declined, WU), false);
  // 先解散一人再到这一拍：未满，只有原动作，完成后新人直接入队。
  const room = clone(save);
  assert.equal(S.dismissToStandby(rt(room), NING).ok, true);
  assert.deepEqual(actions(room).map(a => a.actionId), [original.id]);
  assert.deepEqual(party(rt(finish(room, actions(room)[0]))), [[WU, XIAO, ZI].sort(), [NING]]);
  // 解散后又在别处接回（队伍又满）：同步后选项回来。
  const again = clone(save);
  assert.equal(S.dismissToStandby(rt(again), NING).ok, true);
  assert.equal(S.recallFromStandby(rt(again), NING, { locationId: JIANKANG }).ok, true);
  I.syncPlayerLedgers(rt(again));
  assert.equal(actions(again).length, 4);
  // 占名额的人换了（云苍峰早先以普通同伴入队后待命；解散凝羽、接回云苍峰）：同步前，换下凝羽那一项先藏起来；同步后选项跟着换成现在的三人。
  L.setPlayerLedgerRulesForTest({ ...atYeying, partyJoins: [...atYeying.partyJoins, { eventId: SHOAL, characterId: YUN }] });
  const five = start(YEYING, JOIN, SHOAL, TRUST, RESCUE);
  rt(five).partyStandby = { version: 1, records: [{ characterId: YUN, afterEventId: SHOAL, source: 'dismiss' }] };
  I.syncPlayerLedgers(rt(five));
  assert.deepEqual(party(rt(five)), [[NING, XIAO, ZI].sort(), [YUN]]);
  pick(actions(five), SWAP('凝羽'));
  assert.equal(S.dismissToStandby(rt(five), NING).ok, true);
  assert.equal(S.recallFromStandby(rt(five), YUN, { locationId: JIANKANG }).ok, true);
  assert.deepEqual(actions(five).filter(a => a.label.includes('换下')).map(a => a.label.split(' · ').at(-1)).sort(), [SWAP('小紫'), SWAP('萧遥逸')].sort());
  I.syncPlayerLedgers(rt(five));
  assert.equal(actions(five).length, 4);
  for (const text of [SWAP('云苍峰'), SWAP('小紫'), SWAP('萧遥逸'), DECLINE]) pick(actions(five), text);
  L.setPlayerLedgerRulesForTest(atYeying);
  // 总开关关闭：这一拍只有原动作，新人排候补（原行为）。
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  const plain = start(YEYING, JOIN, TRUST, RESCUE);
  assert.deepEqual(actions(plain).map(a => a.actionId), [original.id]);
  assert.deepEqual(clone(rt(off).events.find(e => e.id === YEYING).playerCompletionContract), clone(rt(save).events.find(e => e.id === YEYING).playerCompletionContract), '开着建的档合同相同（对照）');
  assert.deepEqual(P.partyRosterWithForced(rt(finish(plain, actions(plain)[0]))).waiting, [WU]);
}));

test('同一拍两个新人、满员：同一个人不能被换下两次；先选过的人不再出现在后一个人的候选里（Codex 2026-12-19 复核）', t => withFixedHost(async () => {
  L.setPlayerLedgerRulesForTest({ ...atYeying, partyJoins: [...atYeying.partyJoins, { eventId: YEYING, characterId: YUN }] });
  enable(t);
  const save = start(YEYING, JOIN, TRUST, RESCUE);
  const outsOf = a => [...a.actionId.matchAll(/\.out\.(liuchao\.character\.[a-z_]+)/g)].map(m => m[1]);
  const list = actions(save);
  // 每人「换下三人之一」或「不带」：4×4＝16 种，去掉两人换下同一个人的 3 种。
  assert.equal(list.length, 13, JSON.stringify(list.map(a => a.actionId)));
  for (const a of list) assert.equal(new Set(outsOf(a)).size, outsOf(a).length, a.actionId);
  assert.equal(list.filter(a => outsOf(a).length === 2).length, 6);
  const both = list.find(a => a.actionId.includes(`${WU}.take.out.${ZI}`) && a.actionId.includes(`${YUN}.take.out.${NING}`));
  assert.deepEqual(party(rt(finish(clone(save), both))), [[WU, XIAO, YUN].sort(), [NING, ZI].sort()]);
  // 武二郎已选了换下小紫（独立判定拍逐人先选时的样子）：轮到云苍峰，候选里没有小紫。
  const step = clone(save);
  decide(rt(step), YEYING, WU, 'take', ZI);
  I.syncPlayerLedgers(rt(step));
  assert.deepEqual(actions(step).map(outsOf).filter(o => o.length), [[NING], [XIAO]]);
}));

test('只剩一个空位、同一拍两个新人：前一个直接入队，后一个要问换下谁（Codex 2026-12-19 第二轮复核）', t => withFixedHost(async () => {
  // 凝羽、小紫在队（2/3），夜影关这一拍武二郎、云苍峰同时入队。
  const two = { ...ledger, partyLeaves: [], partyJoins: [
    { eventId: JOIN, characterId: NING }, { eventId: TRUST, characterId: ZI }, { eventId: YEYING, characterId: WU }, { eventId: YEYING, characterId: YUN },
  ] };
  L.setPlayerLedgerRulesForTest(two);
  enable(t);
  assert.deepEqual(P.pendingPartyRejoins(runtime(JOIN, TRUST), [YEYING]).get(YEYING), [YUN]);
  // 两个空位（只有凝羽在队）：两人都不问。三个新人、一个空位：后两个都问。
  assert.deepEqual(P.pendingPartyRejoins(runtime(JOIN), [YEYING]).get(YEYING), []);
  L.setPlayerLedgerRulesForTest({ ...two, partyJoins: [...two.partyJoins, { eventId: YEYING, characterId: XIE }] });
  assert.deepEqual(P.pendingPartyRejoins(runtime(JOIN, TRUST), [YEYING]).get(YEYING), [YUN, XIE]);
  L.setPlayerLedgerRulesForTest(two);
  const save = start(YEYING, JOIN, TRUST);
  const list = actions(save);
  const label = name => `换下${name}，带上云苍峰`;
  assert.equal(list.length, 3, JSON.stringify(list.map(a => a.label)));
  for (const text of [label('凝羽'), label('小紫'), '不带']) pick(list, text);
  const original = rt(save).events.find(e => e.id === YEYING).playerCompletionContract.actions.find(a => !a.id.includes('.party_rejoin.'));
  assert.equal(R.recordStoryEventStructuredAction(save, { ...list[0], actionId: original.id }).attempted, false, '原动作绕不过选择');
  // 换下小紫：武二郎补空位，云苍峰顶小紫的名额，小紫待命，没有人排候补。
  const swapped = rt(finish(clone(save), pick(list, label('小紫'))));
  assert.deepEqual([party(swapped), P.partyRosterWithForced(swapped).waiting], [[[NING, WU, YUN].sort(), [ZI]], []]);
  // 不带云苍峰：武二郎照样入队。
  const declined = rt(finish(clone(save), pick(list, '不带')));
  assert.deepEqual([party(declined), P.partyRosterWithForced(declined).waiting], [[[NING, WU, ZI].sort(), []], []]);
  assert.equal(P.isInParty(declined, YUN), false);
}));

test('待命按缺席处理：不在场、牵涉他的拍前面加缺席句、不拿共历好感；配置各自可关，总开关关闭时都不动', t => {
  enable(t);
  const state = runtime(JOIN, TRUST);
  const event = { id: 'x', name: '找凝羽', description: '凝羽在场。', relatedCharacterIds: [NING] };
  state.events = [event];
  state.activeEventIds = [];
  const read = () => [S.standbyTreatedAs(state, 'absenceText'), S.standbyTreatedAs(state, 'skipAffinity'), F.refusedAbsentIds(state),
    PR.authoritativeAbsentCharacterIds(state).includes(NING), F.applyRefusalNarrative(event, state).description !== event.description];
  assert.deepEqual(read(), [[], [], [], false, false], '在队时不动');
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  assert.deepEqual(read(), [[NING], [NING], [NING], true, true]);
  assert.match(F.applyRefusalNarrative(event, state).description, /凝羽没有随你同行/);
  assert.deepEqual(F.refusedSceneCast(state, 'x'), { gone: [], stays: [NING] }, '这一拍就是找她：留在场上，注明自行到场');
  S.setPartySwapRulesForTest({ ...rules, enabled: true, standby: { absenceText: false, skipAffinity: true } });
  assert.deepEqual(read(), [[], [NING], [], true, false]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, standby: { absenceText: true, skipAffinity: false } });
  // 按缺席文本处理的人本来就算不在场，共历好感跟着不发。
  assert.deepEqual(read(), [[NING], [], [NING], true, true]);
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.deepEqual(read(), [[], [], [], false, false]);
});

test('待命的人算不在场：要她在场的人物线拍不出（正式新档走到凝羽的黑石滩一拍，在队时出、能加好感，待命时不出）', t => withFixedHost(async () => {
  const { formalNewSave, step } = await import('./mainlineWalker.mjs');
  const FIRE = 'lcq.event.rainforest_black_shoal_ins_ningyu_fire';
  const aff = save => Object.entries(save.社交?.关系 || {}).find(([k, v]) => k === NING || v?.角色ID === NING)?.[1]?.好感度;
  const settle = (save, action) => {
    rt(save).worldTurn++;
    assert.ok(R.recordStoryEventStructuredAction(save, action).completed);
    return aff(R.advanceScenarioRuntime(R.advanceScenarioRuntime(save).saveData).saveData);
  };
  const offersOf = save => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === FIRE);
  let save = formalNewSave(mods.find(m => m.manifest.id === START));
  for (let n = 0; n < 1500 && !offersOf(save).length; n++) save = step(save, mods, n).save;
  const offers = offersOf(save);
  assert.ok(offers.length, '应走到这一拍');
  assert.equal(P.isInParty(rt(save), NING), true);
  const before = aff(save);
  assert.ok(offers.some(a => settle(clone(save), a) > before), '对照：在队时至少有一个选项加好感');
  enable(t);
  assert.equal(offersOf(save).length, offers.length, '总开关打开、她在队：照出');
  const standby = clone(save);
  assert.equal(S.dismissToStandby(rt(standby), NING).ok, true);
  assert.deepEqual(offersOf(standby), [], '待命：这一拍不出，点原按钮也不认');
  assert.equal(R.recordStoryEventStructuredAction(standby, offers[0]).attempted, false);
}));

test('战斗中（场面没收完）碰上满员入队拍：引擎不推进这一拍，换人不生效；页面此时只收场面输入（PR-4 核查）', t => withFixedHost(async () => {
  const X = await loadTs('../src/modules/sceneModule/host/ext.ts');
  const H = await loadTs('../src/modules/sceneModule/host/controller.ts');
  L.setPlayerLedgerRulesForTest(atYeying);
  enable(t);
  const save = start(YEYING, JOIN, TRUST, RESCUE);
  // 别的事件起的一场还在打（比如路上遇敌）。
  X.writeExt(save, { ...X.emptyExt(), active: { contractId: 'c', eventId: 'other', actionId: 'a', phase: 'fighting', state: { status: 'engaged' } } });
  assert.equal(S.partyInCombat(save), true);
  assert.equal(H.hostNeeded(save), true, '页面把输入全交给场面，不出事件按钮');
  assert.deepEqual(S.swapAllowed(rt(save), { kind: 'join', inCombat: S.partyInCombat(save) }), { allowed: false, reason: 'in_combat' });
  R.recordStoryEventStructuredAction(save, pick(actions(save), SWAP('小紫')));
  const during = rt(R.advanceScenarioRuntime(save).saveData);
  assert.equal(L.orderedDoneEventIds(during).includes(YEYING), false);
  assert.deepEqual(party(during), [[NING, XIAO, ZI].sort(), []]);
}));
