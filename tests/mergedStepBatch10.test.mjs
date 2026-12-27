// 并步第十批（1 拍；第九批停下的朝会粮草账，用户定第九批 summary 列的第 1 种做法），照第九批（mergedStepBatch9.test.mjs）与 04b（mergedStep04b.test.mjs 兵器生意）的做法：
// - lyl.taiquan_afterfall 的 han_court_grain_blame 并成一个入口（合同写 settleBy=outcome，保留收尾动作 id ask_who_cut_zuowu_grain），
//   填入的话＝原两步原句相接（第二句开头「我」→「再」）；
// - 原来挂在第一步 hear_court_grain_cutoff 上的 qingyu 显示改写删掉，给并后的入口新挂一条：label「观察 · 在朝会上追问粮草不继之责」，
//   line 照原第一步的思路（原 line＝原第一步填入的话原句，没为避「攻击」改写过）＝并后填入的话，即原两步的显示句相接。
//   填入的话里转述了「王温舒攻击丞相」，没有显示改写时按钮会被判成「攻击 · …」（报告 C385 P2-6 要拦的），显示改写把按钮钉成「观察 · …」。
// 旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { sansDecoupledText, sansDecoupling, sansPrefill } from './nationDecoupleExempt.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const P = await loadTs('../src/modules/scenarioMods/playerActionPresentation.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = '11f24ab9';
const AF = 'lyl.taiquan_afterfall';
const GRAIN = 'lyl.event.han_court_grain_blame';
// 何漪莲车内一拍在第十批之后另改过（2026-12-03 用户 22:07：两支各配一个按钮），「别的拍原样」比较不含这一拍（heyilianTwoBeats.test.mjs 钉）。
// 下水道救人一拍 2026-12-10 加了拍后果声明（consequences，用户 22:01 批方案 C），同样不比（beatConsequences.test.mjs 钉）。
const CASE = 'lyl.event.han_case_with_lujing';
/** 上汤脚店案 2026-12-15 新加（用户定甲版，hanLujingLegacyLock.test.mjs 钉）：比「事件以外原样」前，把它在章名单和初始旗标里的条目摘掉。 */
const withoutCase = scenario => ({ ...scenario, chapters: scenario.chapters.map(c => ({ ...c, eventIds: c.eventIds.filter(id => id !== CASE) })),
  initialFlags: Object.fromEntries(Object.entries(scenario.initialFlags).filter(([k]) => k !== 'event.han_case_with_lujing.done')) });
const LATER_EDITED = new Set(['lyl.event.char_he_yilian_submit', 'lyl.event.taiquan_afterfall_02_beat', CASE]);
const LABEL = '在朝会上追问粮草不继之责';
const SHOWN = `观察 · ${LABEL}`;
// 原两步禁写／必达在入口的话里的落点
const MUST = ['在汉廷朝会上听完', '御史王温舒攻击丞相韦玄成', '左武军粮草因此接不上', '当场追问', '究竟是谁的责任'];

const file = `src/modules/scenarioMods/builtins/data/${AF}.json`;
// 「飞羽族」统一改成「羽族」（裁定 #252，2026-12-17）：比对前把旧版里的这个词换掉，别的仍逐字比。
const RENAMED = text => text.replaceAll('飞羽族', '羽族');
const BEFORE = parseSansSuppress(RENAMED(execSync(`git show ${BASE}:${file}`, { maxBuffer: 1e8 }).toString()));
const NOW = parseSansSuppress(await readFile(new URL(`../${file}`, import.meta.url), 'utf8'));
const OLD_EVENT = BEFORE.scenario.events.find(e => e.id === GRAIN);
const OLD = OLD_EVENT.playerCompletionContract;
const NOW_EVENT = NOW.scenario.events.find(e => e.id === GRAIN);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const ownActions = (save, id) => R.getCurrentStoryEventActions(save).filter(a => a.eventId === id && !String(a.actionId).startsWith('travel:'));

// 从第一关沿默认路线走到太泉余波关之后；记这一拍的回合、第一次轮到时的存档和按钮
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { turns: 0, at: null, labels: [], lines: [], stages: [], done: new Set() };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (out.stages.at(-1) !== state.modId) out.stages.push(state.modId);
    if (out.stages.includes(AF) && state.modId !== AF) break;
    for (const id of state.completedEventIds || []) out.done.add(id);
    const own = focusOf(save) === GRAIN ? ownActions(save, GRAIN) : [];
    if (own.length) {
      out.turns++;
      if (!out.at) { out.at = structuredClone(save); out.labels = own.map(a => a.label); out.lines = own.map(a => a.actionText || a.line || ''); }
    }
    save = step(save, mods, n).save;
  }
  for (const id of rt(save).completedEventIds || []) out.done.add(id);
  return { mods, ...out };
});

test('第十批数据：粮草账一个入口、入口名对、原两步原句相接；本关别的拍和事件以外并步前后不变', () => {
  const { actions, settleBy } = NOW_EVENT.playerCompletionContract;
  assert.equal(settleBy, 'outcome');
  assert.equal(actions.length, 1);
  assert.equal(actions[0].label, LABEL);
  assert.ok(!actions[0].kind && !actions[0].requiresPreparation && !actions[0].grantsPreparation, '入口不是准备步');
  const [p, f] = OLD.actions;
  assert.equal(OLD.actions.length, 2, '原来是两步');
  assert.equal(p.kind, 'prepare');
  assert.equal(actions[0].id, f.id, '收尾动作 id 不换');
  assert.equal(actions[0].actionText, `${p.actionText.replace(/。$/, '')}；${f.actionText.replace(/^我/, '再')}`, '原两步原句相接');
  for (const word of MUST) assert.ok(actions[0].actionText.includes(word), `缺「${word}」`);
  const { playerCompletionContract: _a, ...rest } = NOW_EVENT;
  const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT;
  assert.deepEqual(rest, oldRest, '合同外字段原样');
  const { actions: _c, settleBy: _d, ...cRest } = NOW_EVENT.playerCompletionContract;
  const { actions: _e, ...oldCRest } = OLD;
  assert.deepEqual(cRest, oldCRest);
  const others = doc => doc.scenario.events.filter(e => e.id !== GRAIN && !LATER_EDITED.has(e.id));
  // 2026-12-22 国家线人物关系解耦：解耦过的拍只放开文字字段、四位角色的关系名预填两边都去掉（nationDecoupleExempt.mjs）
  assert.deepEqual(others(NOW).map(sansDecoupledText), others(BEFORE).map(sansDecoupledText), '别的拍原样');
  const { scenario: { events: _x, ...nowRest }, ...topNow } = NOW, restNow = withoutCase(nowRest);
  const { scenario: { events: _y, ...restOld }, ...topOld } = BEFORE;
  assert.deepEqual([sansPrefill(topNow), restNow], [sansPrefill(topOld), restOld], '事件以外原样');
});

test('第十批包开（默认游戏）：合同同内置关', () => {
  const live = W.mods.find(m => m.manifest.id === AF).scenario.events.find(e => e.id === GRAIN);
  assert.deepEqual(live.playerCompletionContract, NOW_EVENT.playerCompletionContract);
});

test('第十批账本效果：原两步都没有效果／作者短语／场面字段，并后也没有；完成提示与其余字段同原收尾步；本关作者短语不变', () => {
  for (const a of OLD.actions) assert.ok(!a.ledgerEffects && !a.outcomeEffects && !a.intentMatch && !a.cast && !a.fixedFacts && !a.forceFixed, `${a.id} 原来没有效果`);
  const now = NOW_EVENT.playerCompletionContract.actions[0];
  assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch);
  const { label: _l, actionText: _t, ...restNow } = now;
  const { label: _m, actionText: _u, requiresPreparation: _r, ...restOld } = OLD.actions[1];
  assert.deepEqual(restNow, restOld, '完成提示与其余字段同原收尾步');
  for (const k of ['narrativeVariants', 'mustReach', 'skipWhen']) assert.equal(OLD_EVENT[k], undefined, `原来没有 ${k}`);
  const phrases = s => s.scenario.events.filter(e => !LATER_EDITED.has(e.id)).flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  assert.deepEqual(phrases(NOW), phrases(BEFORE));
});

test('第十批显示改写：挂在并后的入口上，按钮实际显示「观察 · …」、不带攻击、不亮人名；旧第一步的键已删', () => {
  const shown = P.playerActionDisplayOverride(GRAIN, OLD.actions[1].id);
  assert.equal(shown?.label, SHOWN);
  assert.equal(shown.line, NOW_EVENT.playerCompletionContract.actions[0].actionText, 'line＝并后填入的话（原两步显示句相接）');
  assert.equal(P.playerActionDisplayOverride(GRAIN, OLD.actions[0].id), undefined, '旧第一步的显示改写已删');
  assert.deepEqual(W.labels, [SHOWN], `页面按钮：${W.labels}`);
  assert.deepEqual(W.lines, [shown.line], '填入的话');
  for (const label of W.labels) {
    assert.doesNotMatch(label, /攻击/, label);
    assert.doesNotMatch(label, /王温舒|韦玄成/, label);
  }
  // 负例：填入的话确实转述了攻击（没有显示改写时运行时会按它判成「攻击 ·」），按钮不带它靠的是显示改写
  assert.match(shown.line, /攻击/);
});

test('第十批走链：默认路线走得到太泉余波关之后，粮草账一回合过并完成', () => {
  assert.ok(W.stages.includes(AF) && W.stages.at(-1) !== AF, W.stages.join(','));
  assert.equal(W.turns, 1, '一回合');
  assert.ok(W.done.has(GRAIN), '完成');
});

test('第十批校验器：本关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  assert.deepEqual(codes(structuredClone(NOW)), []);
  const mod = structuredClone(NOW);
  const kept = mod.scenario.events.find(e => e.playerCompletionContract?.actions?.length >= 2 && !e.playerCompletionContract.settleBy);
  assert.ok(kept, '本关还有保留两步的拍');
  kept.playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = clickedFirst => {
  const s = structuredClone(W.at), r = rt(s);
  r.events.find(e => e.id === GRAIN).playerCompletionContract = structuredClone(OLD);
  delete r.eventActionStates?.[GRAIN];
  const actions = ownActions(s, GRAIN);
  assert.deepEqual(actions.map(a => a.actionId), [OLD.actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[GRAIN].preparations, [OLD.actions[0].grantsPreparation]);
  }
  return s;
};

test('第十批旧档没点过第一步：读档换成一个入口，按钮是「观察 · …」，不补记完成；再读一次不变', () => {
  assert.ok(W.at, '走得到这一拍');
  const s = oldSave(false);
  assert.ok(LR.repairMergedStepContracts(s) >= 1);
  assert.equal(focusOf(s), GRAIN);
  assert.ok(!rt(s).completedEventIds.includes(GRAIN));
  const actions = ownActions(s, GRAIN);
  assert.deepEqual(actions.map(a => a.label), [SHOWN]);
  assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
});

test('第十批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
  const s = oldSave(true);
  const doneBefore = [...rt(s).completedEventIds];
  LR.applyLoadRepairs(s);
  assert.ok(rt(s).completedEventIds.includes(GRAIN), '记完成');
  assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
  assert.notEqual(focusOf(s), GRAIN, '轮到下一拍');
  assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
});

test('第十批负例：收尾 id 对不上的旧合同读档不换，准备标记还在', () => {
  const s = oldSave(true);
  rt(s).events.find(e => e.id === GRAIN).playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(s), 0);
  assert.equal(rt(s).events.find(e => e.id === GRAIN).playerCompletionContract.actions.length, 2);
  assert.ok(!rt(s).completedEventIds.includes(GRAIN));
  assert.deepEqual(rt(s).eventActionStates[GRAIN].preparations, [OLD.actions[0].grantsPreparation]);
});
