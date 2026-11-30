// 凝羽人物线「凝羽回山村接回」（总策划 2026-11-30 21:15／21:35／21:40 代定）：
// 从小瀛洲问清纸钞（lyl.event.xiaoyingzhou_paper_plan）完成起、到宋线收束（宋线指南针 closedWhen：done.lyl.event.taiquan_sacred_fruit_06）止，
// 玩家人在临安、且走过凝羽留村那一拍（lcq.event.s05b_yeao_palm_ningyu_stays）时，人物线出「去接凝羽」；执行后凝羽在队，玩家仍在临安。
// 全部走引擎真实入口：正式新档 + mainlineWalker 的 step 推进、地图行旅 settleMapTravel、getCurrentStoryExplorationActions + recordStoryEventStructuredAction；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const PL = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const V = await loadTs('../src/modules/scenarioMods/questLineView.ts');
const C = await loadTs('../src/modules/scenarioMods/questLineContext.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');

const NING_YU = 'liuchao.character.ning_yu';
const LIN_AN = 'liuchao.location.lin_an';
const PAPER_PLAN = 'lyl.event.xiaoyingzhou_paper_plan';
const STAYS = 'lcq.event.s05b_yeao_palm_ningyu_stays';
const SONG_CLOSED = 'lyl.event.taiquan_sacred_fruit_06';
const EVENT = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return';
const LABEL = '去接凝羽';

const done = save => L.orderedDoneEventIds(rt(save));
const clone = save => structuredClone(save);
const offered = save => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === EVENT);
function travelTo(save, locationId) {
  const sel = T.selectMapTravel(save, locationId);
  assert.ok(sel, `地图能去 ${locationId}：${T.mapTravelRestriction(save, locationId) || ''}`);
  assert.equal(T.settleMapTravel(save, sel), true);
  return R.advanceScenarioRuntime(save).saveData; // 行旅落地后的回合推进，同游戏里到站后的结算

}
const here = save => C.questLineContext(save).locationIds;

// 一次真实推进，取四个时点的存档：进小瀛洲关时（纸钞未问）、纸钞问完、宋线收束；另从云龙吟江州入口开一局（没走南荒）走到纸钞问完。
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const walk = (save, stop, from = 0) => { let n = from; for (; !stop(save); n++) { assert.ok(n < from + 4000, '走链步数超限'); save = step(save, mods, n).save; } return { save, n }; };
  let { save, n } = walk(formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01')), s => rt(s).modId === 'lyl.xiaoyingzhou_blacksea_trap');
  const beforePlan = clone(save);
  ({ save, n } = walk(save, s => done(s).includes(PAPER_PLAN), n));
  const afterPlan = clone(save);
  ({ save } = walk(save, s => done(s).includes(SONG_CLOSED), n));
  const songClosed = save;
  const noNanhuang = walk(formalNewSave(mods.find(m => m.manifest.id === 'lyl.jiangzhou_retreat')), s => done(s).includes(PAPER_PLAN), 10000).save;
  return { beforePlan, afterPlan, songClosed, noNanhuang };
});

test('走链前提：默认路线走过凝羽留村、凝羽此时不在队；进小瀛洲关时纸钞未问', () => {
  assert.ok(done(W.afterPlan).includes(STAYS));
  assert.equal(PL.isInParty(rt(W.afterPlan), NING_YU), false);
  assert.ok(!done(W.beforePlan).includes(PAPER_PLAN));
  assert.ok(!done(W.noNanhuang).includes(STAYS), '江州入口开局没走南荒');
});

test('① 没走凝羽留村那一拍：纸钞问完、人在临安也不出', () => withFixedHost(async () => {
  const save = travelTo(clone(W.noNanhuang), LIN_AN);
  assert.ok(here(save).includes(LIN_AN));
  assert.deepEqual(offered(save), []);
}));

test('② 窗口没到（纸钞没问）：人在临安也不出', () => withFixedHost(async () => {
  const save = travelTo(clone(W.beforePlan), LIN_AN);
  assert.ok(here(save).includes(LIN_AN));
  assert.deepEqual(offered(save), []);
}));

test('③ 人不在临安：不出', () => withFixedHost(async () => {
  const save = clone(W.afterPlan);
  assert.ok(!here(save).includes(LIN_AN), '默认路线纸钞问完时玩家不在临安');
  assert.deepEqual(offered(save), []);
}));

/** 临安、纸钞问完、走过留村：执行「去接凝羽」，返回执行后的存档。 */
function fetchNingyu() {
  let save = travelTo(clone(W.afterPlan), LIN_AN);
  const [action] = offered(save);
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  return R.advanceScenarioRuntime(save).saveData;
}

test('④a 都满足：人物线出「去接凝羽」，执行后玩家仍在临安、这一拍收场不再出', () => withFixedHost(async () => {
  const save = travelTo(clone(W.afterPlan), LIN_AN);
  const actions = offered(save);
  // 按钮＝引擎统一的「动词 · 对象 · 文案」（runtime.ts deriveInteraction），文案部分即「去接凝羽」。
  assert.equal(actions.length, 1);
  assert.match(actions[0].label, new RegExp(`· ${LABEL}$`));
  assert.equal(rt(save).events.find(e => e.id === EVENT).playerCompletionContract.actions[0].label, LABEL);
  const entry = V.questLineView(save).character.find(c => c.eventId === EVENT);
  assert.ok(entry, '人物日志里有这一拍');
  assert.deepEqual(entry.actions.map(a => a.actionId), [actions[0].actionId]);
  const after = fetchNingyu();
  assert.ok(rt(after).questLineState.receipts['beat.ningyu.song_village_return'], '人物线回执已落');
  assert.ok(here(after).includes(LIN_AN), '玩家仍在临安');
  assert.deepEqual(offered(after), [], '做完不再出');
}));

test('④b 执行后凝羽在队（partyJoins 读编年史；人物线拍完成不进编年史，见 summary）', () => withFixedHost(async () => {
  const after = fetchNingyu();
  assert.equal(PL.isInParty(rt(after), NING_YU), true);
}));

test('⑤ 宋线收束后：不再出', () => withFixedHost(async () => {
  const save = travelTo(clone(W.songClosed), LIN_AN);
  assert.ok(done(save).includes(SONG_CLOSED) && here(save).includes(LIN_AN));
  const line = Q.QUEST_LINES.find(l => l.beats.some(b => b.eventId === EVENT)), beat = line.beats.find(b => b.eventId === EVENT);
  const ctx = C.questLineContext(save);
  assert.equal(Q.lineConditionMet(beat.requires, ctx), true, '前提与地点仍满足');
  assert.equal(Q.lineConditionMet(beat.closeWhen, ctx), true, '只因宋线收束而关');
  assert.equal(C.questLineOffer(save, EVENT), null);
  assert.deepEqual(offered(save), []);
}));
