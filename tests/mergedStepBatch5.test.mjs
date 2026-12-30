// 并步第五批（汉 3 关、唐·灞桥 1 关），照 04b／05b／第三批／第四批（mergedStep04b／mergedStep05b／mergedStepBatch3／mergedStepBatch4.test.mjs）的做法：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；三步拍（han_jianyu_refused、han_power_vacuum）三步原句依次相接，保留最后一步 id。
// 判「该留①②」的拍原样。清单「该并」里这次没并的：lvji_defiles_consort（【合规项·待用户裁定】，一个字不动）；
// highlight_banchao_lamb_leg（R2-11K 定的「半预制高光」三步链，r2_11j 测试按三步断言，有疑问不并）。
// lyg.dingtao_beijing 因此没有并步拍。旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import { beforeCoupWindow } from './hanCoupSnapshot.mjs';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { sansDecoupledText, sansDecoupling } from './nationDecoupleExempt.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = '865a7044';
const STAGES = ['lyl.luoyang_cloud_secret', 'lyl.han_palace_endgame', 'lyg.dingtao_beijing', 'lyg.changgan_begins'];
const E = id => `lyl.event.${id}`, G = id => `lyg.event.${id}`;
const LY = 'lyl.luoyang_cloud_secret', HP = 'lyl.han_palace_endgame', DT = 'lyg.dingtao_beijing', CB = 'lyg.changgan_begins';
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('han_xingyue_framed')]: { stage: LY, steps: 2, label: '以手表为信物，向严君平问明真相', must: ['手表', '林青霞是口号作者', '星月湖大营被诬'] },
  [E('han_limit_field')]: { stage: LY, steps: 2, label: '与云秀峰、郭解用纸钞买田', must: ['一千五百顷', '每亩四金铢', '限田令', '把云家卷进削豪强'] },
  [E('emperor_death_spreads')]: { stage: HP, steps: 2, label: '扮作内侍，护送赵氏姐妹回长秋宫', must: ['内侍衣物', '混出昭阳宫', '护回长秋宫'] },
  [E('liujian_takes_nangong')]: { stage: HP, steps: 2, label: '远望核对南宫与武库', must: ['南宫落入他手', '武库也已被刘建攻占'] },
  [E('han_jianyu_refused')]: { stage: HP, steps: 3, label: '听完剑玉姬的条件，当面回绝', must: ['成光', '蔡敬仲把刘建的劣迹当众说完', '当面回绝剑玉姬'] },
  [E('lvfengxian_breaks_line')]: { stage: HP, steps: 2, label: '守死长秋宫门，不让移宫', must: ['吕奉先单骑杀出', '长秋宫的门守死', '不让吕氏把赵皇后接往北宫'] },
  [E('han_power_vacuum')]: { stage: HP, steps: 3, label: '打听汉宫变故', must: ['天子已经死了', '含光殿已经落到吕冀手里', '刘建已经起兵，南宫在他手里'] },
  [G('xiaozi_teleported_into_dayanta')]: { stage: CB, steps: 2, label: '到大雁塔下听两边说法', must: ['擅闯大雁塔', '从兴庆宫某处遗迹被传送进塔'] },
  [G('qinglongsi_te_master')]: { stage: CB, steps: 2, label: '与小紫潜入青龙寺查探', must: ['潜入青龙寺', '黑魔海外援', '在身份暴露前带小紫撤出青龙寺'] },
};
// 清单该并但这次没并（理由见文件头）＋该留①②：整拍原样
const KEPT = {
  [HP]: ['lvji_defiles_consort', 'arrange_escape_route', 'changqiu_palace_defense', 'bounty_and_hu_cavalry', 'han_sponsor_dingtao'].map(E),
  [DT]: ['s01_09', 'highlight_banchao_lamb_leg'].map(G),
};
// 并步之后单独改过的拍：抵留仙坪的行商说法 2026-12-15 从 done s02_09 换成读汉使身份（清单 V2），只动 narrativeVariants[0].when
// 武帝像前、月旦评、霍府别院 2026-12-15 各加了「相识账里有卢景」的锁（用户定甲版），只动 conditions 和动作的 visibleWhen（hanLujingLegacyLock.test.mjs 钉）
const LATER_EDITED = new Set([G('tang_liuxianping_arrive'), G('s02_09'), E('han_yuedan_ping'), E('han_huo_villa')]);
// 默认路线上不轮到的并步拍（走链核过）
const OFF_ROUTE = [E('han_power_vacuum'), G('xiaozi_teleported_into_dayanta')];
const ON_ROUTE = Object.keys(MERGED).filter(id => !OFF_ROUTE.includes(id));
// 保留的拍在默认路线上的回合数（走链核过；拥立互斥拍、班超高光默认路线上不轮到）
const KEPT_TURNS = {
  [E('lvji_defiles_consort')]: 2, [E('arrange_escape_route')]: 2, [E('changqiu_palace_defense')]: 2, [E('bounty_and_hu_cavalry')]: 2,
  [G('s01_09')]: 1, [E('han_sponsor_dingtao')]: undefined, [G('highlight_banchao_lamb_leg')]: undefined,
};

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString())]));
const NOW = Object.fromEntries(await Promise.all(STAGES.map(async s => [s, parseSansSuppress(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8'))])));
const OLD_EVENT = Object.fromEntries(STAGES.flatMap(s => BEFORE[s].scenario.events.map(e => [e.id, e])));
const OLD = Object.fromEntries(Object.entries(OLD_EVENT).map(([id, e]) => [id, e.playerCompletionContract]));
const eventOf = id => NOW[MERGED[id]?.stage || Object.keys(KEPT).find(s => KEPT[s].includes(id))].scenario.events.find(e => e.id === id);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

// 从第一关沿默认路线走到灞桥关之后；记每拍回合、每拍第一次轮到时的存档
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { turns: {}, at: {}, labels: {}, stages: [], done: new Set() };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (out.stages.at(-1) !== state.modId) out.stages.push(state.modId);
    if (out.stages.includes(CB) && state.modId !== CB) break;
    for (const id of state.completedEventIds || []) out.done.add(id);
    const focus = focusOf(save);
    // 只数本拍合同动作的回合（先赶路到拍所在地点的 travel: 回合不算）
    const own = focus ? R.getCurrentStoryEventActions(save).filter(a => a.eventId === focus && !String(a.actionId).startsWith('travel:')) : [];
    if (own.length && (MERGED[focus] || Object.values(KEPT).flat().includes(focus))) {
      out.turns[focus] = (out.turns[focus] || 0) + 1;
      if (!out.at[focus]) {
        out.at[focus] = structuredClone(save);
        out.labels[focus] = own.map(a => a.label);
      }
    }
    save = step(save, mods, n).save;
  }
  for (const id of rt(save).completedEventIds || []) out.done.add(id);
  return { mods, ...out };
});
const liveEvent = id => W.mods.find(m => m.manifest.id === MERGED[id].stage).scenario.events.find(e => e.id === id);

test('第五批数据：该并的拍各一个入口、入口名照清单、必达与禁写都在入口的话里；4 关别的拍没有 settleBy', () => {
  const merged = STAGES.flatMap(s => NOW[s].scenario.events.filter(e => e.playerCompletionContract?.settleBy).map(e => e.id)).sort();
  assert.deepEqual(merged, Object.keys(MERGED).sort());
  for (const [id, { label, must, steps }] of Object.entries(MERGED)) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, 'outcome', id);
    assert.equal(actions.length, 1, id);
    assert.equal(actions[0].label, label, id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation && !actions[0].grantsPreparation, `${id} 入口不是准备步`);
    const old = OLD[id].actions;
    assert.equal(old.length, steps, `${id} 原来是 ${steps} 步`);
    assert.ok(old.slice(0, -1).every(a => a.kind === 'prepare'), id);
    assert.equal(actions[0].id, old.at(-1).id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|洛都|江州|建康|五原)/, `${id} 入口的话不写去别国`);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样（含在场名单、地点、前置条件）`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
});

test('第五批包开（默认游戏）：并步拍的合同同内置关', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第五批保留的拍（该留①②、合规项、半预制高光）：整拍与并步前完全一样；作者短语原样', () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    assert.deepEqual(now, OLD_EVENT[id], `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.ok(now.playerCompletionContract.actions.length >= 2, id);
  }
  // 4 关并步拍以外的事件整条原样
  for (const s of STAGES) {
    const others = st => st.scenario.events.filter(e => !MERGED[e.id] && !LATER_EDITED.has(e.id));
    // 2026-12-22 国家线人物关系解耦：解耦过的拍只放开文字字段、四位角色的关系名预填两边都去掉（nationDecoupleExempt.mjs）
    assert.deepEqual(others(NOW[s]).map(beforeCoupWindow).map(sansDecoupledText), others(BEFORE[s]).map(sansDecoupledText), s);
  }
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
});

test('第五批账本效果：并步拍原来各步都没有 ledgerEffects／outcomeEffects／intentMatch／场面字段，并后也没有；其余字段同原收尾步', () => {
  for (const id of Object.keys(MERGED)) {
    assert.ok(!OLD[id].actions.some(a => a.ledgerEffects || a.outcomeEffects || a.intentMatch || a.cast || a.fixedFacts || a.forceFixed), `${id} 原来没有`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch, id);
    const { label: _l, actionText: _t, outcomeText: o1, ...restNow } = now;
    const { label: _m, actionText: _u, outcomeText: o2, requiresPreparation: _r, ...restOld } = OLD[id].actions.at(-1);
    assert.deepEqual(restNow, restOld, id);
    assert.equal(o1.partial, o2.partial, id);
    assert.equal(o1.failure, o2.failure, id);
  }
});

test('第五批战斗拍：4 关没有挂战斗合同的拍（按 meta.hook.eventId 全查），各线战斗合同钩子动作都还在', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const ids = new Set(STAGES.flatMap(s => NOW[s].scenario.events.map(e => e.id)));
  const hooks = CONTENT_PACKS.contracts.map(c => c.meta?.hook).filter(Boolean);
  assert.ok(hooks.length > 0);
  assert.deepEqual(hooks.filter(h => ids.has(h.eventId) || MERGED[h.eventId]), []);
  for (const h of hooks) {
    const mod = W.mods.find(m => m.scenario.events.some(e => e.id === h.eventId));
    if (!mod) continue;
    const live = mod.scenario.events.find(e => e.id === h.eventId).playerCompletionContract;
    assert.ok(live.actions.some(a => a.id === h.actionId || h.compatibleActionIds?.includes(a.id)), `${h.eventId} 钩子动作还在`);
  }
});

test('第五批默认路线：走得到灞桥关之后，并步的拍一回合过，保留的拍仍按原步数', () => {
  assert.ok(W.stages.includes(CB) && W.stages.at(-1) !== CB, W.stages.join(','));
  for (const id of ON_ROUTE) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
    assert.ok(W.done.has(id), `${id} 完成`);
  }
  for (const id of OFF_ROUTE) assert.equal(W.turns[id], undefined, `${id} 不在默认路线上`);
  for (const [id, n] of Object.entries(KEPT_TURNS)) assert.equal(W.turns[id], n, id);
});

test('第五批校验器：4 关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[HP]);
  mod.scenario.events.find(e => e.id === E('arrange_escape_route')).playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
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
const OLD_AT = [E('han_xingyue_framed'), E('emperor_death_spreads'), E('han_jianyu_refused'), G('qinglongsi_te_master')];

test('第五批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `默认路线到得了 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1, id);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1, id);
    assert.ok(actions[0].label.endsWith(MERGED[id].label), actions[0].label);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第五批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
  for (const id of OLD_AT) {
    const s = oldSave(W.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, `${id} 轮到下一拍`);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第五批旧档三步拍点过前两步：读档直接算过', () => {
  const id = E('han_jianyu_refused');
  const s = oldSave(W.at[id], id, true);
  const second = R.getCurrentStoryEventActions(s).find(a => a.eventId === id);
  assert.equal(second.actionId, OLD[id].actions[1].id);
  assert.equal(R.recordStoryEventStructuredAction(s, second).completed, false);
  LR.applyLoadRepairs(s);
  assert.ok(rt(s).completedEventIds.includes(id));
  assert.notEqual(focusOf(s), id);
});

test('第五批负例：没并的拍旧档点到一半读档不换合同；收尾 id 对不上的旧合同不换', () => {
  const kept = E('arrange_escape_route');
  assert.ok(W.at[kept], '默认路线到得了出宫拥立定陶王');
  const s = structuredClone(W.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === 'exit_palace_by_secret_passage');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, ['exited_via_secret_passage']);
  assert.equal(focusOf(s), kept);

  const id = E('emperor_death_spreads');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
