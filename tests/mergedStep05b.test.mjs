// 南荒 05b（鬼王峒与山村尾声）并步，照 04b（mergedStep04b.test.mjs）的做法：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①②」的拍原样。
// 清单「该并」里的 shanghou_revealed（三步）与 s05b_shanghou_reads_letter 这次没并：冻结的 runtime.ts 按它们的步骤 id
// 写死了殇侯神物绝路选项的开关、relic_test_refused／ice_gu_cured 旗标，并掉会丢绝路选项和冰蛊解除旗标，原样保留。
// 旧档读档换新合同，已点过第一步的直接算过。谢艺死亡线／长休线两条都走一遍这一关。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { prepareEventActionJudgement } = await loadTs('../src/utils/judgementPreflight.ts');
const { resolvePendingJudgement } = await loadTs('../src/utils/judgementEngine.ts');
const { resolveScenarioEventNarrative } = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');

const STAGE = 'lcq.stage_05b';
const E = id => `lcq.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('geluo_summons_biji')]: { label: '见阁罗召来的碧姬', must: ['阁罗召来碧姬', '谢艺要找的', '第一次见到她'] },
  [E('escape_cave_mechanism')]: { label: '趁机关异动脱身，撬开山洞', must: ['机关惊动', '脱身', '撬开松动石块', '可继续通行的山洞'] },
  [E('xiaozi_kills_mother')]: { label: '追上小紫', must: ['不把这场对质错写成拦人逃亡', '亲手弑母', '接住情绪崩溃的她'] },
  [E('s05b_ice_gu_detour')]: { label: '和祁远算清冰蛊日子，分路去山村', must: ['算清冰蛊还剩多少天', '货物和伤员去白龙江口', '随朱老头去叶媪山村'] },
  [E('shanghou_cures_ice_gu')]: { label: '听殇侯授艺', must: ['冰蛊已解', '正统太一经', '凝羽留村'] },
  [E('s05b_yeao_palm_ningyu_stays')]: { label: '请叶媪诊视', must: ['接受她的诊视', '留在山村调养半年', '不能留下陪她', '不揭破叶媪的身份'] },
};
const KEPT = [E('blank_letter_and_dagu'), E('hongmiao_controlled'), E('s05b_09_temporary_pact_with_xiaozi'),
  E('s05b_wuer_suli_depart'), E('shanghou_revealed'), E('s05b_shanghou_reads_letter')];
// 并步前（1c4e0787）的本关数据
const BEFORE = parseSansSuppress(execSync(`git show 1c4e0787:src/modules/scenarioMods/builtins/data/${STAGE}.json`, { maxBuffer: 1e8 }).toString());
const OLD_EVENT = Object.fromEntries(BEFORE.scenario.events.map(e => [e.id, e]));
const OLD = Object.fromEntries(BEFORE.scenario.events.map(e => [e.id, e.playerCompletionContract]));

const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const XIEYI = E('xieyi_entrustment');
// 谢艺长休线：在托付拍走【救治】、判定成功（同 xieyiEntrustmentFate.test.mjs 的走法）
function rescueXieyi(save) {
  const rescue = R.getCurrentStoryEventActions(save).find(a => a.actionId === 'rescue_xieyi');
  assert.ok(rescue, '托付拍有【救治】');
  const issued = prepareEventActionJudgement(save, rescue, 20);
  const resolution = resolvePendingJudgement(save, issued.proposal.id, { currentTurn: 20, testOutcome: 'success', roll: () => 18 });
  assert.equal(R.recordStoryEventStructuredAction(save, rescue, { judgementResolution: resolution }).completed, true);
  return R.advanceScenarioRuntime(save).saveData;
}
// 从第一关沿默认路线走完 05b；longrest＝托付拍改走救治。记每拍回合、每拍第一次轮到时的存档。
async function walk(mods, longrest) {
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { turns: {}, at: {}, reached: false, left: false, narratives: {} };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (state.modId === STAGE) out.reached = true;
    else if (out.reached) { out.left = state.modId; break; }
    const focus = focusOf(save);
    if (state.modId === STAGE && focus) {
      out.turns[focus] = (out.turns[focus] || 0) + 1;
      if (!out.at[focus]) {
        out.at[focus] = structuredClone(save);
        const event = state.events.find(e => e.id === focus);
        out.narratives[focus] = resolveScenarioEventNarrative(event, state.flags).description;
      }
    }
    out.end = save;
    if (longrest && focus === XIEYI && state.modId === STAGE) { save = rescueXieyi(save); continue; }
    save = step(save, mods, n).save;
  }
  return out;
}
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  return { mods, dead: await walk(mods, false), longrest: await walk(mods, true) };
});
const D = W.dead;
const stage = parseSansSuppress(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`, import.meta.url), 'utf8'));
const eventOf = id => stage.scenario.events.find(e => e.id === id);
const live = W.mods.find(m => m.manifest.id === STAGE);

test('05b 数据：该并的拍各一个入口、入口名照清单、必达与禁写都在入口的话里；别的拍没有 settleBy', () => {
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
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|江州|建康|五原)/, `${id} 入口的话不写去别国`);
    // 合同以外的字段（含按谢艺双线分档的 narrativeVariants、条件、完成标记）一个不动
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样`);
  }
});

test('05b 包开（默认游戏）：并步拍的合同同内置关（本关没有内容包整份换合同的拍）', () => {
  for (const id of Object.keys(MERGED)) {
    assert.deepEqual(live.scenario.events.find(e => e.id === id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
  }
});

test('05b 保留的拍（该留①②、殇侯三步、解蛊与白纸信）：整拍与并步前完全一样', () => {
  // 用户 2026-12-02 21:19（裁定 #249）：揭开身份一拍的收尾按钮改字，只对这三处文字开例外，其余照旧逐字比
  const REVEAL_TEXT_1202 = { label: '确认朱老头的真实身份并听天命之说', actionText: '我确认朱老头的真实身份并听天命之说。', success: '确认朱老头的真实身份并听天命之说。' };
  const expected = id => {
    const old = JSON.parse(JSON.stringify(OLD_EVENT[id]));
    if (id !== E('shanghou_revealed')) return old;
    const confirm = old.playerCompletionContract.actions.find(x => x.id === 'confirm_zhu_is_shanghou');
    confirm.label = REVEAL_TEXT_1202.label; confirm.actionText = REVEAL_TEXT_1202.actionText; confirm.outcomeText.success = REVEAL_TEXT_1202.success;
    return old;
  };
  for (const id of KEPT) {
    assert.deepEqual(eventOf(id), expected(id), `${id} 原样`);
    assert.equal(eventOf(id).playerCompletionContract.settleBy, undefined, id);
    assert.ok(eventOf(id).playerCompletionContract.actions.length >= 2, id);
  }
  assert.equal(eventOf(E('shanghou_revealed')).playerCompletionContract.actions.length, 3);
  assert.deepEqual(eventOf(E('shanghou_revealed')).fatalOutcomes, OLD_EVENT[E('shanghou_revealed')].fatalOutcomes);
  // 本关作者短语（谢艺托付拍）原样
  assert.deepEqual(eventOf(XIEYI), OLD_EVENT[XIEYI]);
  assert.ok(eventOf(XIEYI).playerCompletionContract.actions.every(a => a.intentMatch?.matchAny?.length));
});

test('05b 账本效果：并步拍原来两步都没有 ledgerEffects／outcomeEffects，并后也没有（不丢不添）', () => {
  for (const id of Object.keys(MERGED)) {
    assert.ok(!OLD[id].actions.some(a => a.ledgerEffects || a.outcomeEffects || a.intentMatch), `${id} 原来没有`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch, id);
    for (const key of ['fixedFacts', 'factChecks', 'cast', 'forbidden', 'sceneLocation', 'dayPart']) {
      assert.deepEqual(now[key], OLD[id].actions.at(-1)[key], `${id} ${key}`);
      assert.equal(OLD[id].actions[0][key], undefined, `${id} 第一步原来没有 ${key}`);
    }
  }
});

test('05b 战斗拍：本关挂战斗合同的拍（qingyu f07/f11/f12/f14 等，按 meta.hook.eventId 全查）都不在并步之列，钩子动作都还在', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const ids = new Set(stage.scenario.events.map(e => e.id));
  const hooks = CONTENT_PACKS.contracts.map(c => c.meta?.hook).filter(h => h && ids.has(h.eventId));
  assert.ok(hooks.some(h => h.eventId === E('blank_letter_and_dagu')), 'f07 挂在白纸信笺拍');
  for (const h of hooks) {
    assert.ok(!MERGED[h.eventId], `${h.eventId} 是战斗拍，没并`);
    const contract = live.scenario.events.find(e => e.id === h.eventId).playerCompletionContract;
    assert.deepEqual(eventOf(h.eventId).playerCompletionContract, OLD[h.eventId], `${h.eventId} 内置关合同与并步前一样`);
    assert.ok(contract.actions.some(a => a.id === h.actionId || h.compatibleActionIds?.includes(a.id)), `${h.eventId} 钩子动作还在`);
  }
});

for (const [line, run, flag, mark] of [['死亡线', () => W.dead, 'event.s06_03.done', /祁远携骨灰/], ['长休线', () => W.longrest, 'branch.lcq.if_xieyi_longrest.active', /整个二期不醒/]]) {
  test(`05b 谢艺${line}：这一关走得通，并步的拍一回合过、保留两步的拍仍两回合，旁白按本线分档`, () => {
    const w = run();
    assert.ok(w.reached && w.left, `走完 05b（离关到 ${w.left}）`);
    assert.equal(rt(w.end).flags[flag], true, `${line}旗标`);
    for (const id of Object.keys(MERGED)) assert.equal(w.turns[id], 1, `${line} ${id}`);
    for (const id of [E('blank_letter_and_dagu'), E('hongmiao_controlled'), E('s05b_wuer_suli_depart'), E('s05b_shanghou_reads_letter')]) assert.equal(w.turns[id], 2, `${line} ${id}`);
    assert.equal(w.turns[E('shanghou_revealed')], 3, `${line} 殇侯三步`);
    for (const id of [E('xiaozi_kills_mother'), E('s05b_ice_gu_detour'), E('shanghou_cures_ice_gu'), E('s05b_yeao_palm_ningyu_stays')]) {
      assert.match(w.narratives[id], mark, `${line} ${id} 旁白分档`);
    }
    assert.equal(rt(w.end).flags['event.s05b_shanghou_reads_letter.ice_gu_cured'], true, '冰蛊解除旗标照记');
    assert.equal(rt(w.end).flags['event.shanghou_revealed.relic_test_refused'], true);
  });
}

test('05b 校验器：本关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const mod = structuredClone(stage);
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  assert.deepEqual(codes(mod), []);
  mod.scenario.events.find(e => e.id === E('hongmiao_controlled')).playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (MERGED[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === eventId);
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (eventId === E('geluo_summons_biji')) assert.ok(actions[0].label.endsWith('看阁罗召来碧奴'), actions[0].label);
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};
const OLD_AT = [E('geluo_summons_biji'), E('xiaozi_kills_mother'), E('s05b_yeao_palm_ningyu_stays')];

test('05b 旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(D.at[id], `默认路线到得了 ${id}`);
    const s = oldSave(D.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1);
    // 碧姬自报姓名前，按钮上由既有的人名投影显示成「碧奴」（并步前第一步「看阁罗召来碧姬」同样如此）
    const shown = id === E('geluo_summons_biji') ? '见阁罗召来的碧奴' : MERGED[id].label;
    assert.ok(actions[0].label.endsWith(shown), actions[0].label);
    assert.doesNotMatch(actions[0].label, /碧姬/);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.deepEqual(rt(s).events.find(e => e.id === id).narrativeVariants, OLD_EVENT[id].narrativeVariants, '谢艺分档原样');
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('05b 旧档已点过第一步：读档直接算过，轮到下一拍', () => {
  for (const id of OLD_AT) {
    const s = oldSave(D.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, '轮到下一拍');
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('05b 负例：没并的殇侯三步拍旧档点到一半读档不换合同、绝路选项照旧；收尾 id 对不上的旧合同不换', () => {
  const kept = E('shanghou_revealed');
  const s = structuredClone(D.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === 'follow_yeao_to_shanghou');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, ['shanghou_audience_opened']);
  assert.equal(focusOf(s), kept);
  assert.ok(R.getCurrentStoryEventActions(s).some(a => a.actionId === 'touch_shanghou_relic'), '绝路选项还在');

  const id = E('geluo_summons_biji');
  const odd = oldSave(D.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
