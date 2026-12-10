// 拍后果表（方案 C，用户 2026-12-10 22:01 批）：事件数据里用 consequences 声明一拍完成后的后果，beatConsequences.ts 按种类结算。
// 这次只有一种（relationLabel）、一条内容：太泉余波关「下水道救人」完成、且何漪莲不是在苍澜已脱身 → 关系标签改成「被救」。
// 苍澜出手、她当场脱身的那条路（下水道里只有尹馥兰）保持原标签。引擎写过的标签不锁，模型之后仍可改。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const BC = await loadTs('../src/modules/scenarioMods/beatConsequences.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const STAGE = 'lyl.taiquan_afterfall', BEAT = 'lyl.event.taiquan_afterfall_02_beat', HE = 'liuchao.character.he_yilian';
const SAVED_FACT = 'lyl.event.char_he_yilian_canglan_alley.knowledge.he_yilian_saved';
const KEY = `${BEAT}#0:relationLabel`;
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;
const he = save => Object.values(save.社交.关系).find(npc => npc?.角色ID === HE);
const receipts = save => rt(save).beatConsequenceReceipts || {};
const clone = value => structuredClone(value);
// 两条路各造一份：把「苍澜已救下」这条玩家知识摘掉／补上，其余不动。
const withoutSaved = save => { const s = clone(save), k = rt(s).playerKnowledge || {}; for (const [id, fact] of Object.entries(k)) if (fact?.factId === SAVED_FACT || fact?.propositionId === SAVED_FACT) delete k[id]; return s; };
const withSaved = save => { const s = withoutSaved(save); (rt(s).playerKnowledge ||= {})[SAVED_FACT] = { factId: SAVED_FACT, subjectId: HE, predicate: 'known', claim: '何漪莲在苍澜已脱身。', status: 'confirmed', disclosureScope: 'player' }; return s; };

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods };
  for (let n = 0; n < 6000 && !out.after; n++) {
    if (focusOf(save) === BEAT && !out.before) out.before = clone(save);
    if (out.before && !out.done && rt(save).completedEventIds?.includes(BEAT)) out.done = clone(save);
    if (out.done && rt(save).modId !== STAGE) out.after = clone(save);
    save = step(save, mods, n).save;
  }
  // 从「轮到下水道救人」起点到这一拍完成
  out.finish = start => withFixedHost(async () => {
    let s = clone(start);
    for (let n = 0; n < 40 && !rt(s).completedEventIds?.includes(BEAT); n++) s = step(s, mods, 9000 + n).save;
    return s;
  });
  return out;
});

test('走得到：默认路线会轮到「下水道救人」，也会出这一关', () => {
  assert.ok(W.before, '默认路线没轮到下水道救人');
  assert.ok(W.done, '下水道救人没完成');
  assert.ok(W.after, '没走出太泉余波关');
  assert.ok(he(W.before), '轮到这一拍时没有何漪莲的关系记录');
  assert.deepEqual(rt(W.before).events.find(e => e.id === BEAT).consequences?.map(c => c.kind), ['relationLabel']);
});

test('下水道里救下何漪莲：这一拍完成后关系标签改成「被救」，好感不由这条后果改', async () => {
  const start = withoutSaved(W.before);
  he(start).与玩家关系 = '陌生人';
  const favorBefore = he(start).好感度;
  const end = await W.finish(start);
  assert.ok(rt(end).completedEventIds.includes(BEAT));
  assert.equal(he(end).与玩家关系, '被救');
  assert.equal(receipts(end)[KEY]?.status, 'applied');
  assert.equal(receipts(end)[KEY]?.source, 'action');
  // 共历好感照旧由原来的规则发，后果表本身不碰好感：直接调一次核对
  const direct = withoutSaved(W.before); he(direct).与玩家关系 = '陌生人';
  const event = rt(direct).events.find(e => e.id === BEAT);
  assert.equal(BC.settleBeatConsequences(direct, rt(direct), event, 'advance_declared_objective', 'success', c => R.evaluateScenarioCondition(c, direct, rt(direct))), 1);
  assert.equal(he(direct).与玩家关系, '被救');
  assert.equal(he(direct).好感度, favorBefore);
});

test('苍澜出手、她当场脱身的那条路：这一拍照常完成，标签不动，回执记「条件不成立」', async () => {
  const start = withSaved(W.before);
  he(start).与玩家关系 = '陌生人';
  const end = await W.finish(start);
  assert.ok(rt(end).completedEventIds.includes(BEAT));
  assert.equal(he(end).与玩家关系, '陌生人');
  assert.deepEqual([receipts(end)[KEY]?.status, receipts(end)[KEY]?.reason], ['skipped', 'when_not_met']);
});

test('同一条只结算一次；引擎写过的标签不锁，之后改掉了不会被写回来', () => {
  const save = withoutSaved(W.before); he(save).与玩家关系 = '陌生人';
  const event = rt(save).events.find(e => e.id === BEAT), met = c => R.evaluateScenarioCondition(c, save, rt(save));
  assert.equal(BC.settleBeatConsequences(save, rt(save), event, 'advance_declared_objective', 'success', met), 1);
  he(save).与玩家关系 = '合作者';
  assert.equal(BC.settleBeatConsequences(save, rt(save), event, 'advance_declared_objective', 'success', met), 0);
  assert.equal(LR.backfillBeatConsequences(save), 0);
  assert.equal(he(save).与玩家关系, '合作者');
});

test('过滤：结果不是声明的结果不结算；带 actionId 的只认那个动作', () => {
  const save = withoutSaved(W.before); he(save).与玩家关系 = '陌生人';
  const base = rt(save).events.find(e => e.id === BEAT), met = c => R.evaluateScenarioCondition(c, save, rt(save));
  assert.equal(BC.settleBeatConsequences(save, rt(save), base, 'advance_declared_objective', 'failure', met), 0);
  assert.equal(receipts(save)[KEY], undefined, '结果不符不留回执');
  const picky = { ...base, consequences: [{ ...base.consequences[0], actionId: 'some_other_action' }] };
  assert.equal(BC.settleBeatConsequences(save, rt(save), picky, 'advance_declared_objective', 'success', met), 0);
  assert.equal(BC.settleBeatConsequences(save, rt(save), picky, 'some_other_action', 'success', met, { source: 'load' }), 0, '读档补不补带动作过滤的');
  assert.equal(he(save).与玩家关系, '陌生人');
  assert.equal(BC.settleBeatConsequences(save, rt(save), picky, 'some_other_action', 'success', met), 1);
  assert.equal(he(save).与玩家关系, '被救');
});

test('后果写坏了不挡这一拍完成', async () => {
  const start = withoutSaved(W.before); he(start).与玩家关系 = '陌生人';
  rt(start).events.find(e => e.id === BEAT).consequences = [{ kind: 'noSuchKind' }, { kind: 'relationLabel', characterId: 'liuchao.character.nobody_here', relation: '被救' }];
  const end = await W.finish(start);
  assert.ok(rt(end).completedEventIds.includes(BEAT));
  assert.equal(he(end).与玩家关系, '陌生人');
  assert.equal(receipts(end)[`${BEAT}#1:relationLabel`]?.reason, 'no_relationship_record');
});

test('旧档·还没做这一拍：读档给烘焙在存档里的事件补上后果声明，完成时照常结算', async () => {
  const old = withoutSaved(W.before); he(old).与玩家关系 = '陌生人';
  delete rt(old).events.find(e => e.id === BEAT).consequences;
  LR.applyLoadRepairs(old);
  assert.deepEqual(rt(old).events.find(e => e.id === BEAT).consequences?.map(c => c.relation), ['被救']);
  assert.equal(he(old).与玩家关系, '陌生人', '没完成不补结算');
  assert.equal(he(await W.finish(old)).与玩家关系, '被救');
});

test('旧档·这一拍已完成（人还在本关）：读档补一次；标签已经变过的不盖', () => {
  const asOld = (save, label) => { const s = clone(save); delete rt(s).beatConsequenceReceipts; he(s).与玩家关系 = label; return s; };
  const plain = asOld(withoutSaved(W.done), '陌生人');
  assert.equal(LR.backfillBeatConsequences(plain), 1);
  assert.equal(he(plain).与玩家关系, '被救');
  assert.equal(receipts(plain)[KEY]?.source, 'load');
  assert.equal(LR.backfillBeatConsequences(plain), 0, '第二次读档不再补');
  const moved = asOld(withoutSaved(W.done), '主仆·奴婢');
  assert.equal(LR.backfillBeatConsequences(moved), 0);
  assert.equal(he(moved).与玩家关系, '主仆·奴婢');
  assert.equal(receipts(moved)[KEY]?.reason, 'label_already_changed');
  const escaped = asOld(withSaved(W.done), '陌生人');
  assert.equal(LR.backfillBeatConsequences(escaped), 0);
  assert.equal(he(escaped).与玩家关系, '陌生人');
});

test('出关以后：回执跟着走；没有回执的旧档按编年史补', () => {
  assert.notEqual(rt(W.after).modId, STAGE);
  assert.ok(receipts(W.after)[KEY], '切关后回执丢了');
  const fresh = clone(W.after);
  LR.applyLoadRepairs(fresh);
  assert.deepEqual(receipts(fresh)[KEY], receipts(W.after)[KEY], '新档读档不重复结算');
  const old = withoutSaved(W.after); delete rt(old).beatConsequenceReceipts; he(old).与玩家关系 = '陌生人';
  assert.equal(LR.backfillBeatConsequences(old), 1);
  assert.equal(he(old).与玩家关系, '被救');
  const never = clone(old); delete rt(never).beatConsequenceReceipts; he(never).与玩家关系 = '陌生人';
  rt(never).chronicle = rt(never).chronicle.filter(entry => !String(entry.id).endsWith('.' + BEAT));
  assert.equal(LR.backfillBeatConsequences(never), 0, '编年史里没有这一拍（没救过）不补');
  assert.equal(he(never).与玩家关系, '陌生人');
});

test('内容检查：没实现的种类、不存在的人物、表明归属的标签、写错的条件都报错', async () => {
  const mod = W.mods.find(m => m.manifest.id === STAGE);
  const codes = consequences => {
    const m = clone(mod); m.scenario.events.find(e => e.id === BEAT).consequences = consequences;
    return validateScenarioMod(m).issues.filter(i => i.path.includes('.consequences')).map(i => i.code);
  };
  const ok = mod.scenario.events.find(e => e.id === BEAT).consequences;
  assert.deepEqual(codes(ok), []);
  assert.deepEqual(codes([{ ...ok[0], kind: 'currency' }]), ['invalid_consequence']);
  assert.deepEqual(codes([{ ...ok[0], characterId: 'liuchao.character.nobody_here' }]), ['invalid_consequence']);
  assert.deepEqual(codes([{ ...ok[0], relation: '主仆·奴婢' }]), ['invalid_consequence']);
  assert.deepEqual(codes([{ ...ok[0], relation: ' ' }]), ['invalid_consequence']);
  assert.deepEqual(codes([{ ...ok[0], outcome: 'maybe' }]), ['invalid_consequence']);
  assert.ok(codes([{ ...ok[0], when: [{ path: 'knows.player.x', operator: 'between', value: 1 }] }]).length > 0);
  assert.equal(BC.checkBeatConsequence(null, { characterIds: new Set() }), 'consequence must be an object');
});
