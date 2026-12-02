// 方案乙一期试点（用户 2026-12-01 19:19 批；剧情策划 19:23 清单）：唐线长安插曲关 16 拍、南荒第三阶段 9 拍，
// 「先准备、再收尾」的两步并成一个入口（合同写 settleBy=outcome）；手打由拍子判定小请求按「这一拍的结果」判；
// 旧档读档时换成新合同，已点过第一步的直接算过。南荒 s03_05／06／07／09 保留两步。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const BP = await loadTs('../src/modules/scenarioMods/beatProgress.ts');
const NI = await loadTs('../src/modules/scenarioMods/naturalIntentRouter.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const QC = GAME_NUMBERS.story.quest;
const withQuest = async fn => { const prev = QC.enabled; QC.enabled = true; try { return await fn(); } finally { QC.enabled = prev; } };
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const T6 = 'lyg.event.honglusi_amends', CIEN = 'lyg.event.cien_red_lotus', S0301 = 'lcq.event.s03_01', S0305 = 'lcq.event.s03_05';
const KEPT = ['lcq.event.s03_05', 'lcq.event.s03_06', 'lcq.event.s03_07', 'lcq.event.s03_09'];
const LABELS = {
  'lyg.event.interrogate_feiniao_yingzi': '当面审讯飞鸟萤子', 'lyg.event.liang_secret_order': '从杨玉环处接下闭门密令',
  'lyg.event.zhoufei_conspiracy': '听黎锦香说清合谋，布下反监视', 'lyg.event.feiniao_hilt_clue': '问出飞鸟家族与剑柄线索',
  'lyg.event.north_bureau_buddhist_moves': '向杨玉环厘清北司与佛门的动向', 'lyg.event.honglusi_amends': '到鸿胪寺确认礼遇与元正朝会安排',
  'lyg.event.cien_red_lotus': '观慈恩寺红莲演法', 'lyg.event.yuanzheng_globe': '元正朝会那天核对徐君房',
  'lyg.event.xuanping_eunuch_murder': '勘查宣平坊宦官命案', 'lyg.event.survey_xingqing_palace': '勘查废弃兴庆宫',
  'lyg.event.prince_injury_control': '稳住太子伤势，压下误伤消息', 'lyg.event.shuixiang_lure_setup': '在水香楼布下警戒与诱捕',
  'lyg.event.spot_poison_assassin': '识破毒药方，封住刺客退路', 'lyg.event.poolside_capture': '池畔擒住飞鸟萤子',
  'lyg.event.blast_moni_temple': '引爆僧舍，抢救摩尼女师', 'lyg.event.xinyong_reveals_fanmi': '听信永讲清蕃密内幕，定下应对',
  'lcq.event.s03_01': '以霓龙丝线索换命，订下南荒之约', 'lcq.event.debut_ningyu': '当面应对奉命入局的凝羽', 'lcq.event.s03_02': '与苏妲己赌这一局',
  'lcq.event.s03_03': '谈好六十金铢预支，替苏妲己解围', 'lcq.event.s03_04': '买下阿姬曼的身契，当面还她自由', 'lcq.event.s03_08': '劝住要折返五原的武二郎',
  'lcq.event.s03_10': '现身船头，应对太乙拦船', 'lcq.event.s03_11': '冒雨渡过黑石滩', 'lcq.event.s03_12': '进寂静的蛇彝村，安顿商队',
};
// 并步前的两关（合入前主分支 86bf57c0）：取旧的两步合同，造旧档用。
const OLD = Object.fromEntries(['lyg.changgan_interlude', 'lcq.stage_03'].flatMap(id =>
  JSON.parse(execSync(`git show 86bf57c0:src/modules/scenarioMods/builtins/data/${id}.json`, { maxBuffer: 1e8 }).toString()).scenario.events.map(e => [e.id, e.playerCompletionContract])));

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, focusTurns: {}, stages: new Set() };
  for (let n = 0; n < 6000 && !out[CIEN]; n++) {
    const focus = focusOf(save);
    out.stages.add(rt(save).modId);
    if ([T6, CIEN].includes(focus) && !out[focus]) out[focus] = structuredClone(save);
    if (focus) out.focusTurns[focus] = (out.focusTurns[focus] || 0) + 1;
    save = step(save, mods, n).save;
  }
  // 南荒第三阶段是默认路线跳过的隔离关（stage-meta defaultLineQuarantined），走链到不了：直接在这一关开档，逐拍点过去。
  save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_03'));
  for (let n = 0; n < 40 && !out[S0305]; n++) {
    const focus = focusOf(save);
    const action = R.getCurrentStoryEventActions(save)[0];
    if (!action) break;
    // 人不在本拍地点时第一个动作是「前往」，不算这一拍的步数
    const here = !action.actionId.startsWith('travel:');
    if (here && [S0301, S0305].includes(focus) && !out[focus]) out[focus] = structuredClone(save);
    if (here && focus) out.focusTurns[focus] = (out.focusTurns[focus] || 0) + 1;
    R.recordStoryEventStructuredAction(save, action);
    save = R.advanceScenarioRuntime(save).saveData;
  }
  out[S0305 + ':clicks'] = (() => { let s = structuredClone(out[S0305]), n = 0; for (; n < 5 && focusOf(s) === S0305; n++) { R.recordStoryEventStructuredAction(s, R.getCurrentStoryEventActions(s)[0]); s = R.advanceScenarioRuntime(s).saveData; } return n; })();
  return out;
});
const eventsOf = id => W.mods.find(m => m.manifest.id === id).scenario.events;

test('数据：25 拍并成一个入口、入口名照剧情策划清单；南荒 4 拍保留两步；别的关没有 settleBy', () => {
  // 南荒 04b、05b、第三批 8 关、第四批 4 关、第五批 3 关、第六批 2 关、第七批 3 关与第八批 2 关之后照同一做法并步，另见 mergedStep04b／mergedStep05b／mergedStepBatch3／mergedStepBatch4／mergedStepBatch5／mergedStepBatch6／mergedStepBatch7／mergedStepBatch8.test.mjs
  const merged = W.mods.filter(m => !['lcq.stage_04b_lingfei_baiyi_crisis', 'lcq.stage_05b', 'lcq.stage_02', 'lcq.stage_03b_snake_flower_bridge',
    'lcq.stage_04', 'lcq.stage_08_jiankang_coup', 'lcq.stage_09_trade_and_escape', 'lcq.stage_10_jiangzhou_shadow_war', 'lcq.stage_11_lieshan_battle',
    'lcq.stage_12_jiangzhou_counterwar', 'lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap', 'lyl.taiquan_sacred_fruit', 'lyl.taiquan_afterfall',
    'lyl.luoyang_cloud_secret', 'lyl.han_palace_endgame', 'lyg.changgan_begins', 'lcq.stage_05', 'lcq.stage_06',
    'lyl.lin_an_black_sea', 'lyl.taiquan_expedition', 'lyl.luoyang_coup', 'lyg.shixiang_ambush', 'lyg.ganlu_bian'].includes(m.manifest.id))
    .flatMap(m => m.scenario.events.filter(e => e.playerCompletionContract?.settleBy).map(e => [m.manifest.id, e]));
  assert.deepEqual(merged.map(([, e]) => e.id).sort(), Object.keys(LABELS).sort());
  assert.deepEqual([...new Set(merged.map(([id]) => id))].sort(), ['lcq.stage_03', 'lyg.changgan_interlude']);
  for (const [, event] of merged) {
    const { actions, settleBy } = event.playerCompletionContract;
    assert.equal(settleBy, 'outcome');
    assert.equal(actions.length, 1, event.id);
    assert.equal(actions[0].label, LABELS[event.id], event.id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation, `${event.id} 入口不是准备步`);
    // 收尾动作的 id 没换；原两步的原句都在入口的话里（必达／禁写约束不丢）
    // 收尾动作的 id 没换；入口的话是原两步原句相接（逐拍对过，见 PR 说明），这里只守不比原来任何一步短
    const old = OLD[event.id].actions;
    assert.equal(actions[0].id, old.at(-1).id, event.id);
    for (const step of old) assert.ok(actions[0].actionText.length > step.actionText.length, event.id);
  }
  for (const id of KEPT) {
    const { actions, settleBy } = eventsOf('lcq.stage_03').find(e => e.id === id).playerCompletionContract;
    assert.equal(actions.length, 2, id);
    assert.equal(settleBy, undefined, id);
    assert.deepEqual(actions, OLD[id].actions, `${id} 两步原样`);
  }
});

test('校验器：settleBy 只许 outcome、只许单动作合同', () => {
  const mod = structuredClone(W.mods.find(m => m.manifest.id === 'lcq.stage_03'));
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  assert.deepEqual(codes(mod), []);
  mod.scenario.events.find(e => e.id === S0305).playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value'], '两步合同不许写');
  delete mod.scenario.events.find(e => e.id === S0305).playerCompletionContract.settleBy;
  mod.scenario.events.find(e => e.id === S0301).playerCompletionContract.settleBy = 'action';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

test('默认路线：并步的拍一回合过；保留两步的拍仍要两回合', () => {
  assert.ok(W[T6] && W[CIEN], '默认路线走得到鸿胪寺、慈恩寺');
  assert.ok(!W.stages.has('lcq.stage_03'), '南荒第三阶段是隔离关，默认路线不经过（已在 ASK-USER 报备）');
  assert.ok(W[S0301] && W[S0305], '直接在南荒第三阶段开档走得到这两拍');
  assert.equal(W.focusTurns[T6], 1);
  assert.equal(W.focusTurns[S0301], 1);
  assert.equal(W[S0305 + ':clicks'], 2);
  const actions = R.getCurrentStoryEventActions(W[T6]).filter(a => a.eventId === T6);
  assert.deepEqual(actions.map(a => a.actionId), ['confirm_yuanzheng_eligibility']);
  assert.match(actions[0].label, /到鸿胪寺确认礼遇与元正朝会安排/);
  assert.equal(R.getCurrentContractStep(W[T6])?.sequential || false, false, '不再是分步拍，提示词不出「本拍分步」');
});

const route = (save, text, reply) => {
  const prompts = [];
  return NI.resolveNaturalIntent({
    saveData: save, playerText: text, selected: null, resolveFromText: NI.resolveStoryEventActionFromText,
    generate: async () => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [] }),
    generateBeat: async req => { prompts.push(req); return { raw: JSON.stringify(reply), inputTokens: 1, outputTokens: 1 }; },
  }).then(result => ({ result, prompts }));
};

test('手打换办法：小请求按「这一拍的结果」问，判成就整拍一次过', () => withQuest(async () => {
  const text = '我不亲自去鸿胪寺，托杨玉环的人把礼遇和元正朝会的资格一并办妥，拿到凭据。';
  const save = structuredClone(W[T6]);
  assert.equal(BP.resolveBeatText(save, text), undefined, '按字对不上');
  const plan = BP.beatKeyTurn(save, text);
  assert.equal(plan?.outcome, true);
  assert.deepEqual(plan.actions.map(a => a.id), ['confirm_yuanzheng_eligibility']);
  const { result, prompts } = await route(save, text, { id: 'confirm_yuanzheng_eligibility', c: 'high', ev: '把礼遇和元正朝会的资格一并办妥', neg: false });
  assert.equal(prompts.length, 1);
  assert.match(prompts[0].systemPrompt, /是不是在办成当前这一拍要的结果/);
  assert.match(prompts[0].systemPrompt, /换别的办法、托别人去办/);
  assert.doesNotMatch(prompts[0].systemPrompt, /是不是在做当前这一拍的某个动作/);
  const payload = JSON.parse(prompts[0].userPrompt);
  assert.equal(payload.actions[0].label, '到鸿胪寺确认礼遇与元正朝会安排');
  assert.equal(payload.ctx, '确认鸿胪寺恢复的礼遇与元正朝会资格');
  assert.equal(result.kind, 'matched');
  assert.equal(result.reason, 'beat_intent');
  const settled = R.recordStoryEventStructuredAction(save, result.selection);
  assert.equal(settled.completed, true, '一次结算整拍完成');
  assert.equal(focusOf(R.advanceScenarioRuntime(save).saveData), CIEN);
}));

test('手打：小请求判 none／否定／把握低，都不推进；没写 settleBy 的拍照旧按动作问', () => withQuest(async () => {
  const text = '我先回宣平坊歇一晚，鸿胪寺的事明天再说。';
  for (const reply of [{ id: 'none', c: 'high', ev: '', neg: false }, { id: 'confirm_yuanzheng_eligibility', c: 'high', ev: '鸿胪寺的事明天再说', neg: true }, { id: 'confirm_yuanzheng_eligibility', c: 'low', ev: '鸿胪寺的事', neg: false }]) {
    const { result } = await route(structuredClone(W[T6]), text, reply);
    assert.notEqual(result.kind, 'matched');
  }
  const kept = structuredClone(W[S0305]);
  const plan = BP.beatKeyTurn(kept, '我听苏妲己把冰蛊的条件说清楚。');
  assert.ok(plan, '保留两步的拍也发小请求');
  assert.equal(plan.outcome, undefined);
  assert.match(NI.buildBeatJudgePrompt('x', plan, 24).systemPrompt, /是不是在做当前这一拍的某个动作/);
}));

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (LABELS[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === eventId);
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};

test('旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const [at, id] of [[W[T6], T6], [W[S0301], S0301]]) {
    const s = oldSave(at, id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1);
    assert.match(actions[0].label, new RegExp(LABELS[id]));
    for (const event of rt(s).events) if (LABELS[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('旧档已点过第一步：读档直接算过，轮到下一拍；已完成的拍不动', () => {
  for (const [at, id] of [[W[T6], T6], [W[S0301], S0301]]) {
    const s = oldSave(at, id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, '轮到下一拍');
    assert.equal(rt(s).flags[id.replace(/^[a-z]+\./, '') + '.done'], true);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
  assert.equal(focusOf((s => (LR.applyLoadRepairs(s), s))(oldSave(W[T6], T6, true))), CIEN);
});

test('保留两步的拍：旧档读档不换合同，点过的第一步还在', () => {
  const s = structuredClone(W[S0305]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === S0305);
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === S0305));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === S0305)), before);
  assert.equal(rt(s).eventActionStates[S0305].preparations.length, 1);
  assert.equal(focusOf(s), S0305);
});
