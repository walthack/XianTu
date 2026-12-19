// 按实装关卡组装合同；只构造入拍前的历史与位置，选择、落账、推进都走正式引擎。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, withFixedHost } from './mainlineWalker.mjs';

// 新换人规则总开关已打开（用户 2026-12-19 定）：入队拍不再问「带上／不带」。本文件测的是总开关关闭时的旧流程（回退用），这里固定为关闭。
const SWAP_RULES = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
SWAP_RULES.setPartySwapRulesForTest({ ...SWAP_RULES.partySwapRules(), enabled: false });
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const mods = await loadMainlineMods();
const NY = 'liuchao.character.ning_yu', ZI = 'liuchao.character.xiao_zi', WU = 'liuchao.character.wu_er_lang';
const XIAO = 'liuchao.character.xiao_yao_yi', YUN = 'liuchao.character.yun_cang_feng', XIE = 'liuchao.character.xie_yi';
const JOIN = 'lcq.event.s02_06', CURE = 'lcq.event.shanghou_cures_ice_gu', YEYING = 'lcq.event.s10_02_yeying_pass';
const WUER = 'lcq.event.wuerlang_joins', DEPART = 'lcq.event.s05b_wuer_suli_depart', SHOAL = 'lcq.event.rainforest_black_shoal';
const RESCUE = 'lcq.event.s12_10_rescue_xiao', MEET = 'lyl.event.taiquan_sacred_fruit_06', EXIT = 'lyl.event.taiquan_portal_exit';
const SONG = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return', TQ = 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return';
const TAKE = '带上', LEAVE = '不带';
/** 夹具规则：夜影关这一拍让小紫入队（正式规则表里没有，2026-12-17 撤掉兜底后只在这里用来测选择机制）。 */
const REPO = L.playerLedgerRules(), WITH_YEYING = { ...REPO, partyJoins: [...REPO.partyJoins, { eventId: YEYING, characterId: ZI }] };
L.setPlayerLedgerRulesForTest(WITH_YEYING);
const actions = save => R.getCurrentStoryEventActions(save);
const offers = (save, id) => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === id);
function past(r, ...ids) {
  for (const id of ids) (r.chronicle ||= []).push({ id: 'chronicle.prev.' + id, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });
}
function start(id) {
  const mod = mods.find(m => m.scenario.events.some(e => e.id === id));
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod)), r = rt(save);
  r.worldTurn = 1;
  const e = r.events.find(e => e.id === id);
  if (!e.questLineBeatId) {
    r.activeEventIds = [id];
    r.currentChapterId = r.chapters.find(c => c.eventIds.includes(id))?.id || r.currentChapterId;
    const loc = r.canon.locations.find(l => l.id === e.locationId);
    if (loc) save.角色.位置 = { 描述: loc.name, 地点ID: loc.id, ...loc.coordinates };
  }
  return save;
}
function pair(list) {
  assert.equal(list.length, 2, JSON.stringify(list.map(a => a.label)));
  const choices = [TAKE, LEAVE].map(label => list.find(a => a.label.endsWith(label)));
  assert.ok(choices.every(Boolean), JSON.stringify(list.map(a => a.label)));
  assert.notEqual(choices[0].actionId, choices[1].actionId);
  return choices;
}
function finish(save, action) {
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  const after = R.advanceScenarioRuntime(save).saveData;
  assert.ok(L.orderedDoneEventIds(rt(after)).includes(action.eventId), action.eventId);
  return after;
}
function departed() {
  const save = start(YEYING);
  rt(save).flags['character.xiao_zi.status'] = 'departed';
  I.syncPlayerLedgers(rt(save));
  return save;
}

test('departed 时只出两项，原动作和过期选择都不能绕过可见性', () => {
  const save = start(YEYING), [original] = actions(save);
  rt(save).flags['character.xiao_zi.status'] = 'departed';
  I.syncPlayerLedgers(rt(save));
  const [take] = pair(actions(save));
  assert.equal(R.recordStoryEventStructuredAction(save, original).attempted, false);
  rt(save).divergences = [{ characterStates: [{ characterId: ZI, status: 'missing' }] }];
  assert.deepEqual(actions(save).map(a => a.actionId), [original.actionId]);
  assert.equal(R.recordStoryEventStructuredAction(save, take).attempted, false);
});

test('带上他写本拍回执并入队，读档后仍在队', () => {
  const save = departed(), [take] = pair(actions(save));
  const after = finish(save, take), r = rt(after);
  const receipt = r.pathReceipts[YEYING + '.path.rejoin.' + ZI + '.take'];
  assert.deepEqual([receipt.sourceEventId, receipt.choiceId], [YEYING, take.actionId]);
  assert.ok(P.isInParty(r, ZI));
  LR.applyLoadRepairs(after);
  assert.ok(P.isInParty(rt(after), ZI));
});

test('不带仍完成本拍、推进主线，状态清掉后也不改选', () => {
  const save = departed(), [, leave] = pair(actions(save));
  const after = finish(save, leave), r = rt(after);
  assert.equal(r.flags['event.s10_02.done'], true);
  assert.ok(!r.activeEventIds.includes(YEYING));
  assert.ok(!P.isInParty(r, ZI));
  delete r.flags['character.xiao_zi.status'];
  assert.ok(!P.isInParty(r, ZI));
});

test('dead、missing 压过离队，保留原动作且不入队', () => {
  for (const status of ['dead', 'missing']) {
    const save = start(YEYING);
    rt(save).flags['character.xiao_zi.status'] = 'departed';
    rt(save).sceneLedger = { actors: { [ZI]: { status } } };
    I.syncPlayerLedgers(rt(save));
    assert.deepEqual(actions(save).map(a => a.actionId), ['advance_declared_objective']);
    assert.ok(!P.isInParty(rt(finish(save, actions(save)[0])), ZI));
  }
});

test('同拍先离后入不出选择，直接入队', () => {
  const rules = L.playerLedgerRules();
  L.setPlayerLedgerRulesForTest({ ...rules, partyLeaves: [...rules.partyLeaves, { eventId: YEYING, characterId: ZI }] });
  try {
    const save = start(YEYING);
    rt(save).flags['character.xiao_zi.status'] = 'departed';
    I.syncPlayerLedgers(rt(save));
    assert.deepEqual(actions(save).map(a => a.actionId), ['advance_declared_objective']);
    assert.ok(P.isInParty(rt(finish(save, actions(save)[0])), ZI));
  } finally { L.setPlayerLedgerRulesForTest(WITH_YEYING); }
});

test('老档无回执按旧规则，不补发奖励，后续 plotForced 入队拍仍可选', () => {
  const save = start(MEET), r = rt(save);
  past(r, EXIT, RESCUE, JOIN, CURE, SONG);
  const snapshot = () => structuredClone([r.pathReceipts, r.completedEventIds, r.chronicle, r.affinityGrantedEventIds, r.reputationGrantedEventIds, save.角色.属性.声望, save.角色.背包]);
  const before = snapshot();
  LR.applyLoadRepairs(save);
  assert.deepEqual(snapshot(), before);
  assert.equal(P.isInParty(r, XIAO), false);
  assert.equal(P.isInParty(r, NY), true);
  const [take, leave] = pair(actions(save));
  const after = rt(finish(structuredClone(save), take));
  assert.ok(P.isInParty(after, XIAO));
  assert.ok(!P.isInParty({ ...after, modId: 'lcq.stage_01' }, XIAO), '沿用限定关');
  assert.ok(!P.isInParty(rt(finish(save, leave)), XIAO));
});

test('入队前置未满足时不出选择，满足后可选', () => {
  const save = start(MEET);
  past(rt(save), EXIT);
  I.syncPlayerLedgers(rt(save));
  assert.deepEqual(actions(save).map(a => a.actionId), ['advance_declared_objective']);
  past(rt(save), RESCUE);
  I.syncPlayerLedgers(rt(save));
  pair(actions(save));
});

test('准备步骤老档保留进度，异拍离队后只替换最终入队动作', () => {
  const save = start(WUER), r = rt(save);
  const [first] = actions(save);
  assert.equal(first.actionId, 'confirm_wuerlang_no_prior_promise');
  r.worldTurn++;
  assert.equal(R.recordStoryEventStructuredAction(save, first).attempted, true);
  past(r, DEPART);
  LR.applyLoadRepairs(save);
  const [take] = pair(actions(save));
  assert.equal(rt(save).eventActionStates[WUER].attemptCount, 1);
  assert.ok(P.isInParty(rt(finish(save, take)), WU));
});

test('同拍两人各自决定，剧情强制同行也不越过离队', () => {
  const save = start(SHOAL), r = rt(save);
  past(r, DEPART, 'lcq.event.xieyi_entrustment');
  I.syncPlayerLedgers(r);
  const list = actions(save);
  assert.equal(list.length, 4);
  const action = list.find(a => a.actionId.includes(YUN + '.take') && a.actionId.includes(XIE + '.leave'));
  const after = rt(finish(save, action));
  assert.ok(P.isInParty(after, YUN));
  assert.ok(!P.isInParty(after, XIE));
});

function village(id) {
  const save = start(id), r = rt(save);
  past(r, JOIN, CURE);
  (r.travelLedger ||= {}).doneEventIds = ['lcq.event.shanghou_revealed'];
  (r.acquaintances ||= {})[NY] = { kind: 'encountered' };
  I.syncPlayerLedgers(r);
  return save;
}
test('凝羽两拍 requires 逐条核对（含死亡时不出），只有带上才落人物线回执，只有带上才写接回旗标，拒绝压过白名单', () => withFixedHost(async () => {
  for (const id of [SONG, TQ]) {
    const beat = Q.QUEST_LINES.flatMap(l => l.beats).find(b => b.eventId === id);
    assert.deepEqual(beat.requires, { all: [
      { not: { partyMember: NY } }, { acquaintedAtLeast: { actorId: NY, kind: 'encountered' } },
      { not: { flag: { id: 'branch.ningyu.song_village_returned', value: true } } }, { eventDone: CURE },
      { not: { actorStatus: { actorId: NY, status: 'dead' } } },
    ] });
    const save = village(id);
    const [take, leave] = pair(offers(save, id));
    for (const a of [take, leave]) assert.equal(a.label.split('凝羽').length, 2, '引擎只投影一次对象名');
    for (const action of [take, leave]) {
      const after = finish(structuredClone(save), action), r = rt(after);
      assert.equal(Boolean(r.questLineState.receipts[beat.id]), action === take, '选「不带」不记凝羽人物线拍进度（总策划 2026-12-16 定）');
      assert.equal(r.flags['branch.ningyu.song_village_returned'], action === take ? true : undefined);
      assert.equal(P.isInParty(r, NY), action === take);
      assert.deepEqual(offers(after, id), []);
    }
  }
}));

test('白名单拍：死亡时不出按钮，既有无回执旧档也不绕过', () => {
  const save = village(SONG);
  rt(save).flags['character.ning_yu.status'] = 'dead';
  assert.equal(offers(save, SONG).length, 0);
  past(rt(save), SONG);
  assert.ok(!P.isInParty(rt(save), NY));
});

test('旧档已存三选项合同（含「未能同行」动作、正文还是接回场面）：凝羽已死时三个动作都点不了、不落编年史；写成失踪当没写，照常两项', () => {
  for (const id of [SONG, TQ]) {
    const blockedId = a => a.id.endsWith('.party_rejoin.' + NY + '.blocked');
    const stored = save => rt(save).events.find(e => e.id === id).playerCompletionContract.actions;
    const save = village(id);
    const [take] = pair(offers(save, id));
    // 旧档形状：合同里存着三选项，「未能同行」那一项的正文仍是接回成功的场面。
    assert.match(stored(save).find(blockedId).outcomeText.success, /凝羽随你同行/);
    rt(save).flags['character.ning_yu.status'] = 'dead';
    LR.applyLoadRepairs(save);
    assert.deepEqual(offers(save, id), []);
    for (const action of stored(save)) {
      const tried = structuredClone(save);
      rt(tried).worldTurn++;
      const receipt = R.recordStoryEventStructuredAction(tried, { ...take, actionId: action.id });
      assert.ok(!receipt.attempted && !receipt.completed, action.id + ' ' + JSON.stringify(receipt));
      const r = rt(R.advanceScenarioRuntime(tried).saveData);
      assert.ok(!L.orderedDoneEventIds(r).includes(id));
      assert.ok(!r.chronicle.some(e => e.id.endsWith('.' + id)), '没接回就不该有这一拍的编年史');
      assert.ok(!P.isInParty(r, NY));
      assert.equal(r.flags['branch.ningyu.song_village_returned'], undefined);
    }
    const missing = village(id);
    rt(missing).flags['character.ning_yu.status'] = 'missing';
    pair(offers(missing, id));
    assert.ok(!actions(missing).some(a => a.actionId.endsWith('.blocked')));
  }
});

test('救萧拍两种选择都不能跳过战斗，场面按实际选择结算', async () => {
  const host = await loadTs('../src/modules/sceneModule/host/controller.ts');
  const ext = await loadTs('../src/modules/sceneModule/host/ext.ts');
  const previous = globalThis.location;
  globalThis.location = { search: '?sceneModule=on', hostname: 'localhost' };
  try {
    let save = start(RESCUE);
    past(rt(save), EXIT);
    I.syncPlayerLedgers(rt(save));
    const list = pair(actions(save));
    assert.equal(host.sceneCandidate(save), undefined);
    for (const a of list) {
      assert.equal(host.sceneCandidate(save, a)?.selection.actionId, a.actionId);
      assert.equal(R.recordStoryEventStructuredAction(save, a).reason, 'scene_module_required');
    }
    const deps = { persist: async next => { save = structuredClone(next); } };
    await host.submitSceneInput(save, '我攻击秦翰', deps, list[1]);
    const scene = ext.activeScene(save);
    assert.equal(scene.actionId, list[1].actionId);
    scene.state.status = 'decided';
    scene.state.outcome = { kind: 'lose', reason: '测试战败' };
    await host.finishScene(save, deps);
    assert.ok(L.orderedDoneEventIds(rt(save)).includes(RESCUE));
    assert.ok(rt(save).pathReceipts[RESCUE + '.path.rejoin.' + XIAO + '.leave']);
    assert.ok(!P.isInParty(rt(save), XIAO));
  } finally {
    if (previous === undefined) delete globalThis.location;
    else globalThis.location = previous;
  }
});

test('独立判定拍先选归队，再按原身份承接或救治，不替玩家选择剧情分支', () => {
  const id = 'lcq.event.xieyi_entrustment';
  const save = start(id), r = rt(save);
  r.flags['character.xiao_zi.status'] = 'departed';
  I.syncPlayerLedgers(r);
  const [take] = pair(actions(save));
  const receipt = R.recordStoryEventStructuredAction(save, take);
  assert.ok(receipt.attempted && !receipt.completed);
  const next = R.advanceScenarioRuntime(save).saveData;
  assert.deepEqual(actions(next).map(a => a.actionId), ['accept_entrustment', 'rescue_xieyi']);
  assert.ok(!P.isInParty(rt(next), ZI));
  const after = finish(next, actions(next)[0]);
  assert.ok(P.isInParty(rt(after), ZI));
  assert.equal(rt(after).flags['character.xie_yi.status'], 'dead');
});

test('全部入队拍扩展后的关卡通过合同校验，重复同步幂等', async () => {
  const validator = await loadTs('../src/modules/scenarioMods/validator.ts');
  const { syncPartyRejoinActions } = await loadTs('../src/modules/scenarioMods/partyRejoinActions.ts');
  const joins = L.playerLedgerRules().partyJoins;
  const flags = Object.fromEntries(joins.map(rule => ['character.' + rule.characterId.split('.').at(-1) + '.status', 'departed']));
  const checked = new Set();
  for (const source of mods) {
    const targets = source.scenario.events.filter(e => joins.some(rule => rule.eventId === e.id));
    if (!targets.length) continue;
    const mod = structuredClone(source), runtime = { events: mod.scenario.events, flags };
    if (targets.some(e => e.id === MEET)) past(runtime, RESCUE);
    syncPartyRejoinActions(runtime);
    const first = structuredClone(runtime.events);
    syncPartyRejoinActions(runtime);
    assert.deepEqual(runtime.events, first);
    assert.deepEqual(validator.validateScenarioMod(mod).issues, [], mod.manifest.id);
    for (const e of targets) {
      const contract = runtime.events.find(item => item.id === e.id).playerCompletionContract;
      assert.ok(contract.actions.some(a => a.label.includes(TAKE)), e.id);
      checked.add(e.id);
    }
  }
  assert.deepEqual(checked, new Set(joins.map(r => r.eventId)));
});

test('拒绝也原样结算合同自带的路径效果，重复点选不重发', () => {
  const save = start(YEYING), r = rt(save);
  const action = r.events.find(e => e.id === YEYING).playerCompletionContract.actions[0];
  const original = { receiptId: 'test.path.original', mutexGroupId: 'test.mutex.original', sourceEventId: YEYING,
    choiceId: action.id, dimension: 'method', label: '原有效果', consumeAtEventIds: [YEYING] };
  action.outcomeEffects = { success: { pathReceipts: [original] } };
  r.flags['character.xiao_zi.status'] = 'departed';
  I.syncPlayerLedgers(r);
  const [take, leave] = pair(actions(save));
  const after = finish(save, leave);
  assert.equal(rt(after).pathReceipts[original.receiptId].choiceId, leave.actionId);
  const receipts = structuredClone(rt(after).pathReceipts);
  assert.equal(R.recordStoryEventStructuredAction(after, take).attempted, false);
  assert.deepEqual(rt(after).pathReceipts, receipts);
  assert.ok(!P.isInParty(rt(after), ZI));
});
