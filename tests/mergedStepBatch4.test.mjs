// 并步第四批（宋·临安 3 关、太泉余波 1 关），照 04b／05b／第三批（mergedStep04b／mergedStep05b／mergedStepBatch3.test.mjs）的做法：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①②」的拍原样。
// 清单「该并」里这次没并的：xingyin_beast_traps、pan_yu_tentacle_clash、xiaozi_binds_yu_sisters（【合规项·待用户裁定】，一个字不动）；
// han_court_grain_blame（qingyu 内容包的 actionDisplay 显示改写挂在第一步 hear_court_grain_cutoff 上，
// 是报告 C385 P2-6 定下的「观察 · 听清朝会上粮草被掐断」，挂到并后的入口上会把入口名换成第一步的话，有疑问不并）。
// linan_arrive_fengbo（清单注「另报」）、pan_hetu_exit（注「口径不一」）、pan_settlement_clash（注「避开胁迫段」）只用原两步原句相接，不加清单必达。
// 旧档读档换新合同，已点过第一步的直接算过。
// 第十批（2026-12-03）：han_court_grain_blame 已并成一个入口、显示改写挂到并后的入口上（mergedStepBatch10.test.mjs 钉），这里不再当保留的拍钉。
import test from 'node:test';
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

const BASE = '96dca256';
const STAGES = ['lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap', 'lyl.taiquan_sacred_fruit', 'lyl.taiquan_afterfall'];
const E = id => `lyl.event.${id}`;
const LA = 'lyl.lin_an_bridge', XY = 'lyl.xiaoyingzhou_blacksea_trap', SF = 'lyl.taiquan_sacred_fruit', AF = 'lyl.taiquan_afterfall';
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('tail_li_shishi')]: { stage: LA, label: '尾随李师师的马车', must: ['停在威远镖局门前', '因家事突然返回临安'] },
  [E('linan_arrive_fengbo')]: { stage: LA, label: '由钱塘门进城，在风波亭停车', must: ['由钱塘门进临安城', '车到风波亭', '再去落脚处'] },
  [E('evade_huangchengsi')]: { stage: LA, label: '甩开皇城司，扮富商进明庆寺', must: ['皇城司', '不许拔刀动手', '富商模样', '走进明庆寺'] },
  [E('survey_wumu_mansion')]: { stage: LA, label: '绕武穆王府踩点', must: ['武穆王府外墙', '不去碰门上的封条', '不叫破、不拔刀'] },
  [E('mingqingsi_lin_lu_meeting')]: { stage: LA, label: '在明庆寺菜园外旁观林鲁初会', must: ['倒拔垂杨柳', '通名结交', '不让林冲、鲁智深看见我'] },
  [E('weiyuan_extortion')]: { stage: LA, label: '听俞子元讲失镖调查', must: ['御赐玉带、价值十万贯', '逼李师师进入太尉府'] },
  [E('blacksea_iron_puppet')]: { stage: LA, label: '借林清浦水镜看江州城外', must: ['取走龙睛玉', '抽取一名军官阴魂', '人不离临安'] },
  [E('meet_xue_yanshan')]: { stage: LA, label: '去西湖农居见薛延山', must: ['水鬼凿沉', '雪隼团留下的人我会照管'] },
  [E('leifeng_pagoda_invite')]: { stage: LA, label: '应李师师之邀登雷峰塔', must: ['不推辞这一趟雷峰塔', '称作凝姨的美妇'] },
  [E('identify_xue_cold_poison')]: { stage: LA, label: '替薛延山诊脉，问袭击者', must: ['寒毒同源', '鬼牙', '仍无法确认袭击者身份'] },
  [E('leifeng_repel_gao')]: { stage: LA, label: '在雷峰塔喝退高衙内', must: ['先把人解开', '喝出高俅之名', '带高衙内一行退走'] },
  [E('decide_chase_weiyuan')]: { stage: LA, label: '与秦桧复盘，接着查威远失镖', must: ['光明观堂不介入江湖恩怨的立场', '继续打听威远失镖'] },
  [E('pass_kotian_stone')]: { stage: LA, label: '经朝天门，赴便门瓦接头', must: ['叩天石', '转向便门瓦'] },
  [E('ivory_visit_weiyuan')]: { stage: LA, label: '以押运象牙为名拜访李寅臣', must: ['押运委托', '阮香琳主张以李师师的婚事换取太尉府放过镖局'] },
  [E('siying_lane_saber_ambush')]: { stage: LA, label: '在司营巷旁观林冲买刀', must: ['按住秦桧', '此刻不要上前打断', '与鲁智深合力击退刺客'] },
  [E('linjia_sees_ningyi')]: { stage: XY, label: '在林家作客时留意凝姨', must: ['阮香凝', '先不当面揭破', '不向在场众人下定论'] },
  [E('xihu_villa_eavesdrop')]: { stage: XY, label: '循车辙潜入西湖别业窃听', must: ['车辙', '水榭梁上', '如何对付林冲'] },
  [E('sacred_against_lin')]: { stage: SF, label: '在翠微园向卓云君许诺对付蔺采泉', must: ['蔺采泉，我来对付', '写下盘江程氏股份'] },
  [E('sacred_jin_drought')]: { stage: SF, label: '趁晋国大旱收粮，盘口放在建康', must: ['全力收购粮食', '盘口放到建康'] },
  [E('rescue_yu_sisters')]: { stage: AF, label: '凿开玻璃，救出虞氏姐妹', must: ['凿碎玻璃', '以死气护身', '救出来'] },
  [E('pan_settlement_clash')]: { stage: AF, label: '在居住区应对潘金莲', must: ['认作黑魔海中人', '应对潘金莲在居住区的追捕'] },
  [E('pan_hetu_exit')]: { stage: AF, label: '拦带着《河图》的潘金莲', must: ['乐明珠', '朱殷', '拦下带着《河图》要走的潘金莲'] },
  [E('fen_wuchen_destroys_gate')]: { stage: AF, label: '焚无尘自爆前抢出能带走的东西', must: ['随即自爆', '保住能带走的东西', '入口随之被毁', '物品随之损失'] },
  [E('taiquan_portal_exit')]: { stage: AF, label: '经传送阵离开太泉', must: ['小紫和朱老头在场', '机械守卫不可传送', '经传送阵离开太泉古阵'] },
  [E('jin_guangyuan_ledger')]: { stage: AF, label: '翻出广源行在晋国的旧账', must: ['广源行在晋国留下的旧账', '龙宸'] },
};
// 只用原两步原句相接的拍：入口的话＝原两步原句（去掉末尾句号）用「；」相接
const VERBATIM = ['linan_arrive_fengbo', 'pan_settlement_clash', 'pan_hetu_exit'].map(E);
// 清单该并但这次没并（理由见文件头）＋该留①②：整拍原样
const KEPT = {
  [LA]: ['decode_bianmenwa_note', 'libu_registration', 'lin_an_bridge_xieyi_tomb'].map(E),
  [AF]: ['xingyin_beast_traps', 'pan_yu_tentacle_clash', 'xiaozi_binds_yu_sisters'].map(E),  // 第十批并掉 han_court_grain_blame，移出
};
// 默认路线上会轮到的并步拍（走链核过）：救虞氏姐妹拍（与三拍合规项同一段）默认路线上不轮到
const ON_ROUTE = Object.keys(MERGED).filter(id => id !== E('rescue_yu_sisters'));

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString())]));
const NOW = Object.fromEntries(await Promise.all(STAGES.map(async s => [s, parseSansSuppress(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8'))])));
const OLD_EVENT = Object.fromEntries(STAGES.flatMap(s => BEFORE[s].scenario.events.map(e => [e.id, e])));
const OLD = Object.fromEntries(Object.entries(OLD_EVENT).map(([id, e]) => [id, e.playerCompletionContract]));
const eventOf = id => NOW[MERGED[id]?.stage || Object.keys(KEPT).find(s => KEPT[s].includes(id))].scenario.events.find(e => e.id === id);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

// 从第一关沿默认路线走到太泉余波关之后；记每拍回合、每拍第一次轮到时的存档
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { turns: {}, at: {}, labels: {}, stages: [], done: new Set() };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (out.stages.at(-1) !== state.modId) out.stages.push(state.modId);
    if (out.stages.includes(AF) && state.modId !== AF) break;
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

test('第四批数据：该并的拍各一个入口、入口名照清单、必达与禁写都在入口的话里；4 关别的拍没有 settleBy', () => {
  const merged = STAGES.flatMap(s => NOW[s].scenario.events.filter(e => e.playerCompletionContract?.settleBy).map(e => e.id)).filter(id => id !== E('han_court_grain_blame')).sort();  // 第十批并的不算第四批
  assert.deepEqual(merged, Object.keys(MERGED).sort());
  for (const [id, { label, must }] of Object.entries(MERGED)) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, 'outcome', id);
    assert.equal(actions.length, 1, id);
    assert.equal(actions[0].label, label, id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation && !actions[0].grantsPreparation, `${id} 入口不是准备步`);
    const old = OLD[id].actions;
    assert.equal(old.length, 2, `${id} 原来是两步`);
    assert.equal(old[0].kind, 'prepare', id);
    assert.equal(actions[0].id, old.at(-1).id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|洛都|江州|建康|五原)/, `${id} 入口的话不写去别国`);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    // 2026-12-17 南荒必须走完：风波亭「未识谢艺」分版撤掉，只剩长养那一版。
    if (id === 'lyl.event.linan_arrive_fengbo') oldRest.narrativeVariants = oldRest.narrativeVariants.slice(0, 1);
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样（含 narrativeVariants、在场名单、地点）`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
  // 「另报」「口径不一」「避开胁迫段」三拍：只用原两步原句、完成提示不动
  for (const id of VERBATIM) {
    const [p, f] = OLD[id].actions, now = eventOf(id).playerCompletionContract.actions[0];
    assert.equal(now.actionText, `${p.actionText.replace(/。$/, '')}；${f.actionText}`, id);
    assert.deepEqual(now.outcomeText, f.outcomeText, id);
  }
  // 风波亭拍按旗标分档的说法原样（谢艺长养线不出谢艺墓）
  assert.equal(eventOf(E('linan_arrive_fengbo')).narrativeVariants.length, 1);
});

test('第四批包开（默认游戏）：并步拍的合同同内置关', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第四批保留的拍（该留①②、合规项、显示改写挂第一步的拍）：整拍与并步前完全一样；作者短语原样', async () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    // 2026-12-22 国家线人物关系解耦：解耦过的拍只放开文字字段、四位角色的关系名预填两边都去掉（nationDecoupleExempt.mjs）
    assert.deepEqual(sansDecoupledText(now), sansDecoupledText(OLD_EVENT[id]), `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.ok(now.playerCompletionContract.actions.length >= 2, id);
  }
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  // 何漪莲人物线两拍（2026-12-02 用户批加拍）是并步后新加的可选拍，只对这两个事件开例外
  const NEW_BEATS = ['lyl.event.char_he_yilian_canglan_alley:', 'lyl.event.char_he_yilian_submit:'];
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]).filter(p => !NEW_BEATS.some(n => p.startsWith(n))), phrases(BEFORE[s]), s);
  assert.ok(phrases(NOW[LA]).some(p => p.startsWith(E('lin_an_bridge_xieyi_tomb'))), '祭墓拍的作者短语还在');
  // 朝会粮草拍的显示改写还在（第十批起挂在并后的入口 ask_who_cut_zuowu_grain 上）
  const P = await loadTs('../src/modules/scenarioMods/playerActionPresentation.ts');
  assert.equal(P.playerActionDisplayOverride(E('han_court_grain_blame'), 'ask_who_cut_zuowu_grain')?.label, '观察 · 在朝会上追问粮草不继之责');
});

test('第四批账本效果：并步拍原来两步都没有 ledgerEffects／outcomeEffects／intentMatch／场面字段，并后也没有；其余字段同原收尾步', () => {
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

test('第四批战斗拍：4 关没有挂战斗合同的拍（按 meta.hook.eventId 全查），宋线战斗合同钩子动作都还在', async () => {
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

test('第四批默认路线：走得到太泉余波关之后，并步的拍一回合过，保留两步的拍仍按原步数', () => {
  assert.ok(W.stages.includes(AF) && W.stages.at(-1) !== AF, W.stages.join(','));
  for (const id of ON_ROUTE) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
    assert.ok(W.done.has(id), `${id} 完成`);
  }
  for (const id of ['decode_bianmenwa_note', 'libu_registration', 'lin_an_bridge_xieyi_tomb'].map(E)) assert.equal(W.turns[id], 2, id);  // 第十批：han_court_grain_blame 移出（现一回合，见 mergedStepBatch10）
  for (const id of [E('rescue_yu_sisters'), ...KEPT[AF].slice(0, 3)]) assert.equal(W.turns[id], undefined, `${id} 不在默认路线上`);
});

test('第四批校验器：4 关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[LA]);
  mod.scenario.events.find(e => e.id === E('decode_bianmenwa_note')).playerCompletionContract.settleBy = 'outcome';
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
const OLD_AT = ['tail_li_shishi', 'linan_arrive_fengbo', 'linjia_sees_ningyi', 'sacred_against_lin', 'pan_settlement_clash', 'taiquan_portal_exit'].map(E);

test('第四批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `默认路线到得了 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1, id);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1, id);
    assert.ok(actions[0].label.endsWith(MERGED[id].label), actions[0].label);
    // 只换合同：风波亭拍的分档说法不动
    assert.deepEqual(rt(s).events.find(e => e.id === id).narrativeVariants, W.at[id] && rt(W.at[id]).events.find(e => e.id === id).narrativeVariants, id);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第四批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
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

test('第四批负例：没并的拍旧档点到一半读档不换合同；收尾 id 对不上的旧合同不换', () => {
  const kept = E('decode_bianmenwa_note');
  assert.ok(W.at[kept], '默认路线到得了便门瓦字条');
  const s = structuredClone(W.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === 'decode_qifu_cipher_to_bianmenwa');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, ['bianmenwa_cipher_decoded']);
  assert.equal(focusOf(s), kept);

  const id = E('tail_li_shishi');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
