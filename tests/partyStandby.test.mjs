// 新换人规则 PR-2：待命记录（存档字段 partyStandby）、解散、读档修补。总开关在仓库配置里是关的，测试里用 setPartySwapRulesForTest 打开。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { formalNewSave, loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const rules = S.partySwapRules(), ledger = L.playerLedgerRules();
const START = 'lcq.stage_01';
const JOIN = 'lcq.event.s02_06', SHOAL = 'lcq.event.rainforest_black_shoal', TRUST = 'lcq.event.xieyi_entrustment';
const RESCUE = 'lcq.event.s12_10_rescue_xiao', MEET = 'lyl.event.taiquan_sacred_fruit_06', LATER = 'lcq.event.s05b_wuer_suli_depart';
const NING = 'liuchao.character.ning_yu', ZI = 'liuchao.character.xiao_zi', XIAO = 'liuchao.character.xiao_yao_yi';
const WU = 'liuchao.character.wu_er_lang', XIE = 'liuchao.character.xie_yi';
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
// 四个普通同伴依次入队的规则表：造候补（第四人）用。
const fourJoins = { ...ledger, partyLeaves: [{ eventId: LATER, characterId: NING }], partyJoins: [
  { eventId: JOIN, characterId: NING }, { eventId: SHOAL, characterId: ZI }, { eventId: TRUST, characterId: XIAO }, { eventId: RESCUE, characterId: WU },
] };

test('总开关关闭：不能解散、不写存档；存档里已有的待命记录不读，在队账和没有这个字段时一样', t => {
  t.after(() => S.setPartySwapRulesForTest());
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.equal(S.partySwapEnabled(), false);
  const state = runtime(JOIN, TRUST, RESCUE), before = clone(state);
  assert.deepEqual(S.dismissToStandby(state, NING), { ok: false, reason: 'disabled' });
  assert.deepEqual(S.repairPartyStandby(state), { converted: [], excess: 0 });
  assert.equal(S.overCapacity(state), undefined);
  assert.deepEqual(state, before);
  const marked = { ...clone(state), partyStandby: { version: 1, records: [{ characterId: NING, afterEventId: JOIN, source: 'dismiss' }] } };
  assert.deepEqual(names(P.partyRoster(marked)), names(P.partyRoster(state)));
  assert.equal(P.isInParty(marked, NING), true);
  assert.deepEqual(names(S.partyStandbyMembers(marked)), []);
});

test('解散：写一条待命记录，此人不在队、不占名额、记为待命；再解散一次被拒', t => {
  enable(t);
  const state = runtime(JOIN, TRUST, RESCUE);
  assert.deepEqual(names(S.occupyingMembers(state)), [NING, XIAO, ZI].sort());
  assert.deepEqual(S.dismissToStandby(state, NING), { ok: true, reason: 'dismiss_to_standby' });
  assert.deepEqual(state.partyStandby, { version: 1, records: [{ characterId: NING, afterEventId: RESCUE, source: 'dismiss' }] });
  assert.equal(P.isInParty(state, NING), false);
  assert.deepEqual(names(S.occupyingMembers(state)), [XIAO, ZI].sort());
  assert.equal(S.isPartyFull(state), false);
  assert.deepEqual(names(S.partyStandbyMembers(state)), [NING]);
  assert.deepEqual(S.dismissToStandby(state, NING), { ok: false, reason: 'not_in_party' });
  assert.equal(state.partyStandby.records.length, 1);
  // 存档 JSON 往返后读法不变。
  assert.deepEqual(names(S.partyStandbyMembers(clone(state))), [NING]);
  // 还没有完成任何事件时解散（开局名单里的人）：记录不带 afterEventId。
  L.setPlayerLedgerRulesForTest({ ...ledger, partyOpenings: [{ stageId: START, characterIds: [NING] }] });
  const opening = runtime();
  assert.equal(S.dismissToStandby(opening, NING).ok, true);
  assert.deepEqual(opening.partyStandby.records, [{ characterId: NING, source: 'dismiss' }]);
  assert.deepEqual([P.isInParty(opening, NING), names(S.partyStandbyMembers(opening))], [false, [NING]]);
});

test('不可解散：战斗中、剧情锁定段、剧情强制同行、不在队，都不写记录', t => {
  enable(t);
  const state = runtime(JOIN, SHOAL);
  assert.ok(S.partyForcedMembers(state).has(XIE), '夹具应有剧情强制同行');
  assert.deepEqual(S.dismissToStandby(state, NING, { inCombat: true }), { ok: false, reason: 'in_combat' });
  assert.deepEqual(S.dismissToStandby(state, XIE), { ok: false, reason: 'forced_member' });
  assert.deepEqual(S.dismissToStandby(state, XIAO), { ok: false, reason: 'not_in_party' });
  S.setPartySwapRulesForTest({ ...rules, enabled: true, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST] }] });
  assert.deepEqual(S.dismissToStandby(state, NING), { ok: false, reason: 'story_locked' });
  assert.equal(state.partyStandby, undefined);
  // 手写进存档的记录对剧情强制同行、对不在队的人不生效；格式不对的记录当没写。
  state.partyStandby = { version: 1, records: [
    { characterId: XIE, afterEventId: SHOAL, source: 'dismiss' }, { characterId: XIAO, afterEventId: SHOAL, source: 'dismiss' },
    null, { characterId: 7 }, { characterId: NING, afterEventId: 3 }, 'x',
  ] };
  assert.equal(P.isInParty(state, XIE), true);
  assert.equal(P.isInParty(state, NING), true);
  assert.deepEqual(names(S.partyStandbyMembers(state)), []);
  for (const bad of [{ version: 1 }, { records: 'x' }, 'x', null]) assert.equal(P.isInParty({ ...state, partyStandby: bad }, NING), true);
});

test('待命记录按锚点事件生效：之后无关事件不影响；此人再有入队规则生效、走到离队规则、死亡，待命结束', t => {
  enable(t);
  // 解散发生在 TRUST 之后、RESCUE 之前：往后完成别的事件，凝羽仍待命，别人照常入队。
  const state = runtime(JOIN, TRUST);
  assert.equal(S.dismissToStandby(state, NING).ok, true);
  const later = { ...runtime(JOIN, TRUST, RESCUE), partyStandby: state.partyStandby };
  assert.deepEqual([names(S.occupyingMembers(later)), names(S.partyStandbyMembers(later))], [[XIAO, ZI].sort(), [NING]]);
  // 锚点在入队拍之前的记录对后来才入队的人不生效（记录只对当时在队的人算数）。
  const early = { ...runtime(JOIN, TRUST, RESCUE), partyStandby: { version: 1, records: [{ characterId: XIAO, afterEventId: JOIN, source: 'dismiss' }] } };
  assert.equal(P.isInParty(early, XIAO), true);
  // 锚点事件不在完成记录里：放到最后应用，读成待命。
  const lost = { ...runtime(JOIN, TRUST), partyStandby: { version: 1, records: [{ characterId: NING, afterEventId: MEET, source: 'dismiss' }] } };
  assert.deepEqual([P.isInParty(lost, NING), names(S.partyStandbyMembers(lost))], [false, [NING]]);
  // 入队规则再次生效：回到队里，不再待命。
  L.setPlayerLedgerRulesForTest({ ...ledger, partyJoins: [...ledger.partyJoins, { eventId: RESCUE, characterId: NING }] });
  assert.deepEqual([P.isInParty(later, NING), names(S.partyStandbyMembers(later))], [true, []]);
  // 剧情强制同行的入队规则同样结束待命，且不占名额。
  L.setPlayerLedgerRulesForTest({ ...ledger, partyJoins: [...ledger.partyJoins, { eventId: RESCUE, characterId: NING, plotForced: true }] });
  assert.deepEqual([P.isInParty(later, NING), S.partyForcedMembers(later).has(NING), names(S.partyStandbyMembers(later))], [true, true, []]);
  // 离队规则：不在队，也不算待命。
  L.setPlayerLedgerRulesForTest({ ...ledger, partyLeaves: [...ledger.partyLeaves, { eventId: RESCUE, characterId: NING }] });
  assert.deepEqual([P.isInParty(later, NING), names(S.partyStandbyMembers(later))], [false, []]);
  L.setPlayerLedgerRulesForTest();
  // 场景账记为死亡：不算待命。
  const dead = { ...later, sceneLedger: { actors: { [NING]: { status: 'dead' } } } };
  assert.deepEqual([P.isInParty(dead, NING), names(S.partyStandbyMembers(dead))], [false, []]);
});

test('老档候补算待命：读档修补各补一条记录，此后有人离队也不自动补位；幂等；配置关掉这一项不转', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest(fourJoins);
  const state = runtime(JOIN, SHOAL, TRUST, RESCUE);
  assert.deepEqual(P.partyRosterWithForced(state).waiting, [WU]);
  // 对照：不修补时，凝羽离队后候补自动补位（旧行为）。
  assert.equal(P.isInParty(runtime(JOIN, SHOAL, TRUST, RESCUE, LATER), WU), true);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, legacy: { ...rules.legacy, waitlistAsStandby: false } });
  assert.deepEqual(S.repairPartyStandby(state), { converted: [], excess: 0 });
  assert.equal(state.partyStandby, undefined);
  S.setPartySwapRulesForTest({ ...rules, enabled: true });
  assert.deepEqual(S.repairPartyStandby(state), { converted: [WU], excess: 0 });
  assert.deepEqual(state.partyStandby.records, [{ characterId: WU, afterEventId: RESCUE, source: 'legacyWaitlist' }]);
  assert.deepEqual(P.partyRosterWithForced(state).waiting, []);
  assert.deepEqual(names(S.partyStandbyMembers(state)), [WU]);
  assert.deepEqual(S.repairPartyStandby(state), { converted: [], excess: 0 });
  assert.equal(state.partyStandby.records.length, 1);
  const after = { ...runtime(JOIN, SHOAL, TRUST, RESCUE, LATER), partyStandby: state.partyStandby };
  assert.deepEqual([P.isInParty(after, WU), names(S.partyStandbyMembers(after)), S.occupiedCount(after)], [false, [WU], 2]);
});

test('超员：报出多出的人数和可选的人，逐个解散到不超员；战斗中不能选；配置关掉这一项不报', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest({ ...ledger, partyOpenings: [{ stageId: START, characterIds: [NING, ZI, XIAO, WU] }] });
  const state = runtime();
  assert.equal(S.occupiedCount(state), 4);
  assert.deepEqual(S.overCapacity(state), { excess: 1, candidates: [NING, ZI, XIAO, WU], locked: false });
  // 战斗中或剧情锁定段：照报超员，标 locked（只提示、不拦动作，出锁后再选，总策划 2026-12-19 15:00 定）。
  assert.equal(S.overCapacity(state, { inCombat: true }).locked, true);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST] }] });
  const inStage = (...ids) => ({ ...runtime(), chronicle: ids.map((id, sequence) => ({ id: 'chronicle.' + START + '.' + id, type: 'event', stageId: START, sequence })) });
  assert.deepEqual([S.overCapacity(inStage(JOIN)).locked, S.overCapacity(inStage(JOIN, TRUST)).locked], [true, false]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true });
  assert.deepEqual(S.repairPartyStandby(state), { converted: [], excess: 1 });
  assert.equal(state.partyStandby, undefined, '超员由玩家选，读档不代选');
  assert.deepEqual(S.dismissToStandby(state, ZI, { inCombat: true }), { ok: false, reason: 'in_combat' });
  assert.deepEqual(S.dismissToStandby(state, ZI), { ok: true, reason: 'dismiss_to_standby' });
  assert.equal(S.overCapacity(state), undefined);
  assert.deepEqual(names(S.partyStandbyMembers(state)), [ZI]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, legacy: { ...rules.legacy, overCapacityForceSwap: false } });
  assert.equal(S.overCapacity(runtime()), undefined);
});

test('读档入口：开关关时不写待命记录、候补照旧；开关开时老档候补转待命，再读一次不变', t => withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const fresh = formalNewSave(mods.find(m => m.manifest.id === START));
  LR.applyLoadRepairs(fresh);
  // 把四人入队的规则表配上真实新档的编年史格式，造出一个候补。
  L.setPlayerLedgerRulesForTest(fourJoins);
  t.after(() => { S.setPartySwapRulesForTest(); L.setPlayerLedgerRulesForTest(); });
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  const state = rt(fresh);
  state.chronicle ||= [];
  for (const id of [JOIN, SHOAL, TRUST, RESCUE]) state.chronicle.push({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence: state.chronicle.length + 1 });
  assert.deepEqual(P.partyRosterWithForced(state).waiting, [WU]);
  const off = clone(fresh);
  LR.applyLoadRepairs(off);
  assert.equal(rt(off).partyStandby, undefined);
  assert.deepEqual(P.partyRosterWithForced(rt(off)).waiting, [WU]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true });
  const on = clone(fresh);
  LR.applyLoadRepairs(on);
  assert.deepEqual(rt(on).partyStandby.records, [{ characterId: WU, afterEventId: RESCUE, source: 'legacyWaitlist' }]);
  assert.deepEqual(names(S.partyStandbyMembers(rt(on))), [WU]);
  const again = clone(on);
  LR.applyLoadRepairs(again);
  assert.deepEqual(rt(again).partyStandby, rt(on).partyStandby);
}));

test('切关携带：待命记录跟着进下一关', () => withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === START));
  const standby = { version: 1, records: [{ characterId: NING, source: 'dismiss' }] };
  rt(save).partyStandby = clone(standby);
  for (let n = 0; n < 400 && rt(save).modId === START; n++) save = step(save, mods, n).save;
  assert.notEqual(rt(save).modId, START);
  assert.deepEqual(rt(save).partyStandby, standby);
}));
