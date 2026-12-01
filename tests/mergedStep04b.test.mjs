// 南荒 04b（白夷至鬼王峒）并步（总策划 2026-12-01 23:02 代定，照方案乙一期试点 mergedStepPilot 的做法）：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①」的 3 拍原样两步；
// 藻丝支线拍（支线表投影、三步含可选步）这次没并，原样保留。旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const STAGE = 'lcq.stage_04b_lingfei_baiyi_crisis';
const E = id => `lcq.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('persuade_wuerlang')]: { label: '劝住要折返五原的武二郎', must: ['醉月楼误杀', '不把他的怒意写成无端失控', '不折返五原'] },
  [E('s04b_xi_furen_trade_route')]: { label: '与樨夫人谈定商路', must: ['扶她接任族长', '云氏', '白湖', '半价'] },
  [E('haishen_hall_merfolk')]: { label: '在海神殿护住乐明珠、击退鲛人', must: ['护到石像后', '把这波袭击打退'] },
  [E('pull_harpoon_lemingzhu')]: { label: '拔出鱼叉，稳住乐明珠伤势', must: ['拔除鲛人留下的鱼叉', '止血包扎', '不扩写成后期关系'] },
  [E('xieyi_biling_war')]: { label: '听谢艺讲碧鲮旧战', must: ['朱狐冠', '承接岳帅未竟之事', '保留自己的判断', '不写成已经继承'] },
  [E('regroup_caravan_envoy')]: { label: '收拢残余商队', must: ['收拢到可撤离的底线', '使者已抵达海湾'] },
  [E('weapon_deal_with_geluo')]: { label: '与阁罗谈成兵器生意', must: ['兵器货源', '回扣和交货条件'] },
  [E('spot_dong_informant')]: { label: '与云苍峰复盘交易，揪出眼线', must: ['北上风险', '偷听者'] },
  [E('ruins_ghost_warriors')]: { label: '识破鬼脸标记，守住古道废墟', must: ['鬼脸标记', '配合易彪'] },
  [E('wuerlang_slays_dagu')]: { label: '撑住达古的围攻', must: ['撑住达古率领的围攻', '武二郎斩杀巫师达古', '战局已经扭转'] },
  [E('yiyang_repels_yinsha')]: { label: '护住苏荔，逼退阴煞', must: ['不让她以自己换取片刻安全', '破入一阳境', '逼退'] },
};
const KEPT = [E('ice_gu_coercion'), E('guiwangdong_coop_pact'), E('enter_dong_with_migu'), E('side_biling_algae_silk')];
const COMBAT = [E('haishen_hall_merfolk'), E('wuerlang_slays_dagu'), E('yiyang_repels_yinsha')];
// 并步前（4665a328）的本关合同：比账本效果、造旧档用。
const OLD = Object.fromEntries(JSON.parse(execSync(`git show 4665a328:src/modules/scenarioMods/builtins/data/${STAGE}.json`, { maxBuffer: 1e8 }).toString())
  .scenario.events.map(e => [e.id, e.playerCompletionContract]));

const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, turns: {}, at: {}, reached: false };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (state.modId === STAGE) out.reached = true;
    else if (out.reached) break;
    const focus = focusOf(save);
    if (state.modId === STAGE && focus) {
      out.turns[focus] = (out.turns[focus] || 0) + 1;
      if (!out.at[focus]) out.at[focus] = structuredClone(save);
    }
    out.end = save;
    save = step(save, mods, n).save;
  }
  return out;
});
// 内置关数据（包关时就是它）。包开时三个战斗拍的合同由 qingyu 包 stage3-overlays 整份换成单动作 advance_declared_objective（并步前就是一步），这里不改。
const stage = JSON.parse(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`, import.meta.url), 'utf8'));
const eventOf = id => stage.scenario.events.find(e => e.id === id);
const live = W.mods.find(m => m.manifest.id === STAGE);

test('04b 数据：该并的拍各一个入口、入口名照清单、必达与禁写都在入口的话里；别的拍没有 settleBy', () => {
  const merged = stage.scenario.events.filter(e => e.playerCompletionContract?.settleBy).map(e => e.id).sort();
  assert.deepEqual(merged, Object.keys(MERGED).sort());
  for (const [id, { label, must }] of Object.entries(MERGED)) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, 'outcome', id);
    assert.equal(actions.length, 1, id);
    assert.equal(actions[0].label, label, id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation, `${id} 入口不是准备步`);
    const old = OLD[id].actions;
    assert.equal(old.length, 2, `${id} 原来是两步`);
    assert.equal(actions[0].id, old.at(-1).id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|江州)/, `${id} 入口的话不写去别国`);
  }
});

test('04b 包开（默认游戏）：非战斗的并步拍同内置关；三个战斗拍仍是内容包的单动作，收尾 id 在战斗合同的兼容表里', async () => {
  const liveOf = id => live.scenario.events.find(e => e.id === id);
  for (const id of Object.keys(MERGED)) {
    const actions = liveOf(id).playerCompletionContract.actions;
    assert.equal(actions.length, 1, id);
    if (!COMBAT.includes(id)) assert.deepEqual(liveOf(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
    else assert.equal(actions[0].id, 'advance_declared_objective', id);
  }
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  for (const id of COMBAT) {
    const hook = CONTENT_PACKS.contracts.find(c => c.meta?.hook?.eventId === id)?.meta.hook;
    assert.ok(hook?.compatibleActionIds?.includes(eventOf(id).playerCompletionContract.actions[0].id), `${id} 合并后的入口仍在战斗兼容表`);
  }
});

test('04b 保留两步的 3 拍与藻丝支线拍：合同与并步前完全一样；藻丝作者短语都在', () => {
  for (const id of KEPT) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, undefined, id);
    assert.ok(actions.length >= 2, id);
    assert.deepEqual(actions, OLD[id].actions, `${id} 原样`);
  }
  const algae = eventOf(E('side_biling_algae_silk')).playerCompletionContract.actions;
  assert.deepEqual(algae.map(a => a.intentMatch), OLD[E('side_biling_algae_silk')].actions.map(a => a.intentMatch));
  assert.ok(algae.every(a => a.intentMatch?.matchAny?.length));
});

test('04b 账本效果：兵器生意两步、收拢商队、一阳境的效果并后一条不丢', () => {
  const union = id => OLD[id].actions.reduce((acc, a) => ({ ...acc, ...(a.ledgerEffects || {}) }), {});
  for (const id of [E('weapon_deal_with_geluo'), E('regroup_caravan_envoy'), E('yiyang_repels_yinsha')]) {
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.deepEqual(now.ledgerEffects, union(id), id);
    const enter = [...new Set(OLD[id].actions.flatMap(a => a.cast?.enter || []))];
    assert.deepEqual(now.cast?.enter || [], enter, `${id} 入场人`);
    for (const fact of OLD[id].actions.flatMap(a => a.fixedFacts || [])) assert.ok(now.fixedFacts.includes(fact), `${id} 固定要点 ${fact}`);
    assert.ok(!OLD[id].actions.some(a => a.outcomeEffects) && !now.outcomeEffects, `${id} 原来就没有 outcomeEffects`);
  }
  assert.deepEqual(eventOf(E('weapon_deal_with_geluo')).playerCompletionContract.actions[0].ledgerEffects,
    { returnActors: ['祁远'], names: { 阁罗: '阁罗' }, worldFacts: ['小紫母系已演出：碧姬的女儿'] });
  assert.deepEqual(eventOf(E('yiyang_repels_yinsha')).playerCompletionContract.actions[0].ledgerEffects, { jiuyang: '一阳' });
  assert.deepEqual(eventOf(E('regroup_caravan_envoy')).playerCompletionContract.actions[0].ledgerEffects, { names: { 阁罗: '鬼王峒使者' } });
});

test('04b 默认路线：走到这一关，并步的拍一回合过，保留两步的拍仍两回合；关末账本有并入的效果', () => {
  assert.ok(W.reached, '默认路线走得到 04b');
  const visited = Object.keys(MERGED).filter(id => W.turns[id]);
  assert.ok(visited.length >= 7, `默认路线经过的并步拍 ${visited}`);
  for (const id of visited) assert.equal(W.turns[id], 1, id);
  for (const id of [E('guiwangdong_coop_pact'), E('enter_dong_with_migu')]) assert.equal(W.turns[id], 2, id);
  const ledger = rt(W.end).sceneLedger;
  assert.equal(Object.values(ledger.actors).find(a => a.name === '祁远')?.status, 'present');
  assert.ok(ledger.worldFacts.includes('小紫母系已演出：碧姬的女儿'));
  assert.ok(ledger.receipts.includes(`${E('weapon_deal_with_geluo')}::close_weapon_deal_with_geluo`));
  assert.ok(!ledger.receipts.some(r => r.endsWith('::open_weapon_talk_with_geluo')));
  assert.equal(W.end.角色.属性.境界.九阳层次, '一阳');
});

test('04b 校验器：本关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const mod = structuredClone(stage);
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  assert.deepEqual(codes(mod), []);
  mod.scenario.events.find(e => e.id === E('guiwangdong_coop_pact')).playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 战斗拍：并步后（包关＝内置关单入口、包开＝内容包单入口）战斗照常挂上，赢输两档都完成。
test('04b 战斗拍：并步后战斗照常挂上，赢输都完成，一阳境照记', async () => {
  const host = await loadTs('../src/modules/sceneModule/host/controller.ts');
  const ext = await loadTs('../src/modules/sceneModule/host/ext.ts');
  const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
  const repair = await loadTs('../src/utils/dataRepair.ts');
  const { applyContentPackOverlays } = await loadTs('../src/modules/contentPacks/index.ts');
  const raw = JSON.parse(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`, import.meta.url), 'utf8'));
  globalThis.location = { search: '?sceneModule=on', hostname: 'localhost', href: 'http://localhost/?sceneModule=on' };
  try {
    for (const overlay of [false, true]) for (const eventId of COMBAT) for (const outcome of ['win', 'lose']) {
      const data = overlay ? applyContentPackOverlays(structuredClone(raw)) : structuredClone(raw);
      const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(data));
      const r = rt(save), index = r.events.findIndex(e => e.id === eventId);
      for (const event of r.events.slice(0, index)) { r.completedEventIds.push(event.id); for (const cond of event.completion || []) if (cond.path.startsWith('flags.')) r.flags[cond.path.slice(6)] = cond.value; }
      r.activeEventIds = [eventId];
      const event = r.events[index];
      assert.equal(event.playerCompletionContract.actions.length, 1, `${eventId} 单入口 overlay=${overlay}`);
      const loc = r.canon.locations.find(l => l.id === event.locationId);
      save.角色.位置 = { 描述: loc.name, x: loc.coordinates.x, y: loc.coordinates.y, 地点ID: loc.id };
      let current = save;
      const deps = { persist: async s => { current = structuredClone(s); } };
      const candidate = host.sceneCandidate(current);
      assert.equal(candidate?.selection.eventId, eventId, `${eventId} 战斗挂得上 overlay=${overlay}`);
      assert.equal(R.recordStoryEventStructuredAction(current, candidate.selection).reason, 'scene_module_required');
      await host.submitSceneInput(current, '我观察现场', deps);
      const active = ext.activeScene(current);
      assert.ok(active, `${eventId} 进了战斗`);
      active.state.status = 'decided'; active.state.outcome = { kind: outcome, reason: 'merged-step closure' };
      await host.finishScene(current, deps);
      const after = rt(current);
      assert.ok(after.completedEventIds.includes(eventId) || after.flags[eventId.replace(/^lcq\./, '') + '.done'] === true, `${eventId} ${outcome} 完成 overlay=${overlay}`);
      if (eventId === E('yiyang_repels_yinsha')) assert.equal(current.角色.属性.境界.九阳层次, '一阳');
    }
  } finally { delete globalThis.location; }
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (MERGED[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === eventId);
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};
const OLD_AT = [E('xieyi_biling_war'), E('weapon_deal_with_geluo')];

test('04b 旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `默认路线到得了 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1);
    // 兵器生意：阁罗自报姓名前按钮不亮名字，页面显示用内容包的显示覆写（并步前挂在第一步上，现在挂在这个入口上）。
    const shown = id.endsWith('weapon_deal_with_geluo') ? '同使者谈成兵器生意' : MERGED[id].label;
    assert.ok(actions[0].label.endsWith(shown), actions[0].label);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('04b 旧档已点过第一步：读档直接算过，轮到下一拍；兵器生意两步的账本效果都在', () => {
  for (const id of OLD_AT) {
    const s = oldSave(W.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, '轮到下一拍');
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
    if (id === E('weapon_deal_with_geluo')) {
      const ledger = rt(s).sceneLedger;
      assert.equal(Object.values(ledger.actors).find(a => a.name === '祁远')?.status, 'present');
      assert.ok(ledger.worldFacts.includes('小紫母系已演出：碧姬的女儿'));
    }
  }
});

test('04b 负例：保留两步的拍旧档读档不换合同；收尾动作 id 对不上的旧合同不换', () => {
  const kept = E('guiwangdong_coop_pact');
  const s = structuredClone(W.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept);
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.equal(rt(s).eventActionStates[kept].preparations.length, 1);
  assert.equal(focusOf(s), kept);

  const id = E('xieyi_biling_war');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
