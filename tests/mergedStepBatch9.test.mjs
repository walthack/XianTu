// 并步第九批（补 3 拍；用户 2026-12-02 21:19 晚报第 6 条，方案甲），照第八批（mergedStepBatch8.test.mjs）的做法：
// 前几批「有疑问不并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）：
// - lyg.shixiang_ambush（隔离关）的 shixiang_s11（鸿胪寺）、shixiang_s13（元正朝会）：入口名不用清单原文，用现行版 lyg.changgan_interlude 孪生拍现在的各档通用说法；
//   仍守 tangEntryTiers.test.mjs 的总策划 2026-11-27 代定（按钮和话里不写汉使、致歉、恢复、资格、在元正朝会）；清单必达「段文楚致歉」不加。
// - lyl.taiquan_afterfall 的朝会粮草账 han_court_grain_blame 这次也没并：两步相接后填入的话带「王温舒攻击丞相韦玄成」，
//   按钮按话里的「攻击」被判成「攻击 · 在朝会上追问粮草不继之责」，又成了转述的攻击话（报告 C385 P2-6 要拦的），停下待定；整拍与第一步显示改写原样。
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
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = '7f0c9826';
const AF = 'lyl.taiquan_afterfall', SA = 'lyg.shixiang_ambush';
const STAGES = [AF, SA];  // AF 只用来钉粮草账没动
const GRAIN = 'lyl.event.han_court_grain_blame', S11 = 'lyg.event.shixiang_s11', S13 = 'lyg.event.shixiang_s13';
// must＝原两步禁写／必达约束（及清单必达）在入口的话里的落点
const MERGED = {
  [S11]: { stage: SA, label: '到鸿胪寺确认礼遇与元正朝会安排', must: ['礼遇逐项说清', '不让口头上的话替代实际安排', '元正朝会那天的安排'] },
  [S13]: { stage: SA, label: '元正朝会那天核对徐君房', must: ['不暴露自身来历', '地球仪', '自称秦使', '暂不替唐廷确认其身份'] },
};
const TANG_BANNED = /汉使|致歉|恢复|资格|在元正朝会/;
const EXIT_SA = 'lyg.changgan_interlude';
// 何漪莲车内一拍在第九批之后另改过（2026-12-03 用户定：两支都归顺、删定盟动作），AF「原样」比较不含这一拍。
// 朝会粮草账第十批（2026-12-03）并成一个入口、显示改写挂到并后的入口上（mergedStepBatch10.test.mjs 钉），同样不含。
// 下水道救人一拍 2026-12-10 加了拍后果声明（consequences，用户 22:01 批方案 C），同样不比（beatConsequences.test.mjs 钉）。
const CASE = 'lyl.event.han_case_with_lujing';
/** 上汤脚店案 2026-12-15 新加（用户定甲版，hanLujingLegacyLock.test.mjs 钉）：比「事件以外原样」前，把它在章名单和初始旗标里的条目摘掉。 */
const withoutCase = scenario => ({ ...scenario, chapters: scenario.chapters.map(c => ({ ...c, eventIds: c.eventIds.filter(id => id !== CASE) })),
  initialFlags: Object.fromEntries(Object.entries(scenario.initialFlags).filter(([k]) => k !== 'event.han_case_with_lujing.done')) });
const LATER_EDITED = new Set(['lyl.event.char_he_yilian_submit', GRAIN, 'lyl.event.taiquan_afterfall_02_beat', CASE]);

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
// 「飞羽族」统一改成「羽族」（裁定 #252，2026-12-17）：比对前把旧版里的这个词换掉，别的仍逐字比。
const RENAMED = text => text.replaceAll('飞羽族', '羽族');
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(RENAMED(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString()))]));
const NOW = Object.fromEntries(await Promise.all(STAGES.map(async s => [s, parseSansSuppress(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8'))])));
const OLD_EVENT = Object.fromEntries(STAGES.flatMap(s => BEFORE[s].scenario.events.map(e => [e.id, e])));
const OLD = Object.fromEntries(Object.entries(OLD_EVENT).map(([id, e]) => [id, e.playerCompletionContract]));
const eventOf = id => NOW[MERGED[id].stage].scenario.events.find(e => e.id === id);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const ownActions = (save, id) => R.getCurrentStoryEventActions(save).filter(a => a.eventId === id && !String(a.actionId).startsWith('travel:'));

// 隔离关 shixiang_ambush 自己开档逐拍走到出关（记 s11、s13）
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const out = { turns: {}, at: {}, labels: {}, saDone: [], saExit: '' };
  const note = (save, ids) => {
    const acts = R.getCurrentStoryEventActions(save).filter(a => ids.includes(a.eventId) && !String(a.actionId).startsWith('travel:'));
    for (const id of new Set(acts.map(a => a.eventId))) {
      out.turns[id] = (out.turns[id] || 0) + 1;
      if (!out.at[id]) { out.at[id] = structuredClone(save); out.labels[id] = acts.filter(a => a.eventId === id).map(a => a.label); }
    }
  };
  let save = formalNewSave(mods.find(m => m.manifest.id === SA));
  for (let n = 0; n < 400; n++) {
    const state = rt(save);
    if (state.modId !== SA) break;
    out.saDone = [...(state.completedEventIds || [])];
    note(save, [S11, S13]);
    save = step(save, mods, n).save;
  }
  out.saExit = rt(save).modId;
  return { mods, ...out };
});
const liveEvent = id => W.mods.find(m => m.manifest.id === MERGED[id].stage).scenario.events.find(e => e.id === id);

test('第九批数据：2 拍各一个入口、入口名对、原两步的话相接；两关别的拍并步前后不变', () => {
  for (const s of STAGES) {
    const settled = doc => doc.scenario.events.filter(e => e.playerCompletionContract?.settleBy && !LATER_EDITED.has(e.id)).map(e => e.id).sort();
    assert.deepEqual(settled(NOW[s]), [...settled(BEFORE[s]), ...Object.keys(MERGED).filter(id => MERGED[id].stage === s)].sort(), s);
  }
  for (const [id, { label, must }] of Object.entries(MERGED)) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, 'outcome', id);
    assert.equal(actions.length, 1, id);
    assert.equal(actions[0].label, label, id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation && !actions[0].grantsPreparation, `${id} 入口不是准备步`);
    const old = OLD[id].actions;
    assert.equal(old.length, 2, `${id} 原来是两步`);
    assert.equal(old[0].kind, 'prepare', id);
    assert.equal(actions[0].id, old[1].id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
  // 后两拍的入口名＝现行版孪生拍现在的入口名
  const CI = parseSansSuppress(RENAMED(execSync(`git show ${BASE}:${file(EXIT_SA)}`, { maxBuffer: 1e8 }).toString()));
  const twinLabel = id => CI.scenario.events.find(e => e.id === id).playerCompletionContract.actions.map(a => a.label);
  assert.deepEqual(twinLabel('lyg.event.honglusi_amends'), [MERGED[S11].label]);
  assert.deepEqual(twinLabel('lyg.event.yuanzheng_globe'), [MERGED[S13].label]);
  for (const s of STAGES) {
    const others = doc => doc.scenario.events.filter(e => !MERGED[e.id] && !LATER_EDITED.has(e.id));
    // 2026-12-22 国家线人物关系解耦：解耦过的拍只放开文字字段、四位角色的关系名预填两边都去掉（nationDecoupleExempt.mjs）
    assert.deepEqual(others(NOW[s]).map(sansDecoupledText), others(BEFORE[s]).map(sansDecoupledText), `${s} 别的拍原样`);
    const { scenario: { events: _x, ...nowRest }, ...topNow } = NOW[s], restNow = withoutCase(nowRest);
    const { scenario: { events: _y, ...restOld }, ...topOld } = BEFORE[s];
    assert.deepEqual([sansPrefill(topNow), restNow], [sansPrefill(topOld), restOld], `${s} 事件以外原样`);
  }
});

test('第九批包开（默认游戏）：2 拍合同同内置关；现行版孪生关没动', async () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
  const f = file(EXIT_SA);
  // 2026-12-22 国家线人物关系解耦：孪生关里解耦过的拍只放开文字字段、四位角色的关系名预填两边都去掉
  assert.deepEqual(sansDecoupling(parseSansSuppress(await readFile(new URL(`../${f}`, import.meta.url), 'utf8'))), sansDecoupling(parseSansSuppress(RENAMED(execSync(`git show ${BASE}:${f}`, { maxBuffer: 1e8 }).toString()))));
});

test('第九批账本效果：2 拍原来两步都没有效果／作者短语／场面字段，并后也没有；完成提示与其余字段同原收尾步；两关作者短语不变', () => {
  for (const id of Object.keys(MERGED)) {
    for (const a of OLD[id].actions) assert.ok(!a.ledgerEffects && !a.outcomeEffects && !a.intentMatch && !a.cast && !a.fixedFacts && !a.forceFixed, `${id}:${a.id} 原来没有效果`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch, id);
    const { label: _l, actionText: _t, ...restNow } = now;
    const { label: _m, actionText: _u, requiresPreparation: _r, ...restOld } = OLD[id].actions[1];
    assert.deepEqual(restNow, restOld, `${id} 完成提示与其余字段同原收尾步`);
    for (const k of ['narrativeVariants', 'mustReach', 'skipWhen']) assert.equal(OLD_EVENT[id][k], undefined, `${id} 原来没有 ${k}`);
  }
  const phrases = s => s.scenario.events.filter(e => !LATER_EDITED.has(e.id)).flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
});

test('第九批按钮：鸿胪寺、元正朝会两拍的按钮和话里没有汉使、致歉、恢复、资格、在元正朝会', () => {
  // 原有「粮草账没并，整拍与第一步显示改写原样」三条断言第十批删去：该拍已并（见 mergedStepBatch10.test.mjs）
  for (const id of [S11, S13]) {
    const a = eventOf(id).playerCompletionContract.actions[0];
    for (const text of [a.label, a.actionText, a.outcomeText.success]) assert.doesNotMatch(text, TANG_BANNED, `${id}「${text}」`);
    for (const label of W.labels[id]) assert.doesNotMatch(label, TANG_BANNED, label);
  }
  // 负例：正则确实拦得住清单原文的两个入口名
  assert.match('到鸿胪寺确认礼遇与朝会资格', TANG_BANNED);
  assert.match('在元正朝会上核验徐君房', TANG_BANNED);
});

test('第九批走链：隔离关从本关起档，鸿胪寺、元正朝会各一回合，整关完成并出关', () => {
  assert.equal(W.saExit, EXIT_SA);
  assert.deepEqual([...W.saDone].sort(), NOW[SA].scenario.events.map(e => e.id).sort(), `${SA} 整关完成`);
  for (const id of Object.keys(MERGED)) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
  }
});

test('第九批战斗拍：2 拍都没挂战斗合同，各线战斗合同钩子动作都还在', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const hooks = CONTENT_PACKS.contracts.map(c => c.meta?.hook).filter(Boolean);
  assert.ok(hooks.length > 0);
  assert.deepEqual(hooks.filter(h => MERGED[h.eventId]), []);
  for (const h of hooks) {
    const mod = W.mods.find(m => m.scenario.events.some(e => e.id === h.eventId));
    if (!mod) continue;
    const live = mod.scenario.events.find(e => e.id === h.eventId).playerCompletionContract;
    assert.ok(live.actions.some(a => a.id === h.actionId || h.compatibleActionIds?.includes(a.id)), `${h.eventId} 钩子动作还在`);
  }
});

test('第九批校验器：两关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[AF]);
  const kept = mod.scenario.events.find(e => e.playerCompletionContract?.actions?.length >= 2 && !e.playerCompletionContract.settleBy);
  assert.ok(kept, '太泉余波关还有保留两步的拍');
  kept.playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (MERGED[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = ownActions(s, eventId);
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};

test('第九批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of Object.keys(MERGED)) {
    assert.ok(W.at[id], `走得到 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1, id);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = ownActions(s, id);
    assert.equal(actions.length, 1, id);
    assert.ok(actions[0].label.endsWith(MERGED[id].label), actions[0].label);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第九批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
  for (const id of Object.keys(MERGED)) {
    const s = oldSave(W.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, `${id} 轮到下一拍`);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第九批负例：收尾 id 对不上的旧合同读档不换，准备标记还在', () => {
  for (const id of [S11, S13]) {
    const s = oldSave(W.at[id], id, true);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) event.playerCompletionContract.actions.at(-1).id += '_renamed';
    assert.equal(LR.repairMergedStepContracts(s), 0, id);
    assert.equal(rt(s).events.find(e => e.id === id).playerCompletionContract.actions.length, 2, id);
    assert.ok(!rt(s).completedEventIds.includes(id), id);
    assert.deepEqual(rt(s).eventActionStates[id].preparations, [OLD[id].actions[0].grantsPreparation], id);
  }
});
