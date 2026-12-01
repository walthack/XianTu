// 云如瑶嫁祸（宋 song_ruyao_frame，03-宋 :119、附录 B；《云如瑶嫁祸补全》H1，用户 2026-11-30 19:17 定）与它要读的晋线第197章私会（用户 2026-12-01 09:38 定新建）。
// 私会：晋第9关可选拍，不上 rail，窗口＝云如瑶昏厥（s09_02）之后、织坊换局（s09_04）之前；没走不挡晋线。
// 嫁祸：宋小瀛洲关主线拍，排在纸钞纳税之后、蔺采泉继位之前。三条变体按优先序：①饼肆已完成→甲版；②私会已完成且饼肆未完成→原著；③兜底→甲版。
// 放生池揭底（_09_beat）：②原著（承认是她所为）；①③改口为承认设局、在账目上做手脚。
// 全部走引擎真实入口：正式新档 + mainlineWalker 的 step 推进、getCurrentStoryExplorationActions + recordStoryEventStructuredAction；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');

const VOW = 'lcq.event.yun_ruyao_private_vow';
const FAINTS = 'lcq.event.s09_02_yun_ruyao_faints';
const WEAVING = 'lcq.event.s09_04_weaving_trade';
const JIN_STAGE = 'lcq.stage_09_trade_and_escape';
const NEXT_JIN_STAGE = 'lcq.stage_10_jiangzhou_shadow_war';
const FRAME = 'lyl.event.song_ruyao_frame';
const MINT = 'lyl.event.xiaoyingzhou_paper_mint';
const SEAT = 'lyl.event.xiaoyingzhou_lin_takes_seat';
const POOL = 'lyl.event.xiaoyingzhou_blacksea_trap_09_beat';
const BINGSI = 'lyl.event.han_wudu_bingsi';
const SONG_STAGE = 'lyl.xiaoyingzhou_blacksea_trap';

const done = save => L.orderedDoneEventIds(rt(save));
const clone = save => structuredClone(save);
const focusId = save => R.getScenarioFocusEvent(rt(save))?.id;
const vowOffers = save => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === VOW);

/** 本关某事件在这份存档下读到的文字（与游戏页面同一出口）。 */
function narrativeOf(save, eventId, mods) {
  const state = rt(save);
  const event = state.events.find(e => e.id === eventId)
    || mods.find(m => m.manifest.id === SONG_STAGE).scenario.events.find(e => e.id === eventId);
  return V.resolveScenarioEventNarrative(event, state.flags, state.divergences, state, save);
}

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const walk = (save, stop, from = 0) => { let n = from; for (; !stop(save); n++) { assert.ok(n < from + 6000, '走链步数超限'); save = step(save, mods, n).save; } return { save, n }; };
  // 走到私会窗口打开（昏厥完成）
  let { save, n } = walk(formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01')), s => done(s).includes(FAINTS));
  const vowWindow = clone(save);

  // 甲路：走私会那一拍，再沿主链走到嫁祸、放生池
  let withVow = clone(vowWindow);
  const [vowAction] = vowOffers(withVow);
  assert.ok(vowAction, '昏厥之后出私会这一拍');
  rt(withVow).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(withVow, vowAction);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  withVow = R.advanceScenarioRuntime(withVow).saveData;
  let m;
  ({ save: withVow, n: m } = walk(withVow, s => focusId(s) === FRAME, n + 10000));
  const vowAtFrame = clone(withVow);
  ({ save: withVow } = walk(withVow, s => focusId(s) === POOL, m));
  const vowAtPool = clone(withVow);

  // 乙路：默认路线不走私会
  ({ save, n } = walk(save, s => done(s).includes(WEAVING), n));
  const afterWeaving = clone(save);
  ({ save, n } = walk(save, s => rt(s).modId !== JIN_STAGE, n));
  const afterJin9 = clone(save);
  ({ save, n } = walk(save, s => focusId(s) === FRAME, n));
  const plainAtFrame = clone(save);
  ({ save, n } = walk(save, s => done(s).includes(SEAT), n));
  const afterSeat = clone(save);
  ({ save, n } = walk(save, s => focusId(s) === POOL, n));
  const plainAtPool = clone(save);
  ({ save } = walk(save, s => done(s).includes(BINGSI), n));
  const afterBingsi = save;
  return { mods, vowWindow, afterWeaving, vowAtFrame, vowAtPool, afterJin9, plainAtFrame, afterSeat, plainAtPool, afterBingsi };
});

test('① 默认路线走到嫁祸这一拍：排在纸钞纳税之后、蔺采泉继位之前', () => {
  const order = done(W.afterSeat);
  assert.ok(order.includes(MINT) && order.includes(FRAME) && order.includes(SEAT), JSON.stringify(order.slice(-8)));
  assert.ok(order.indexOf(MINT) < order.indexOf(FRAME) && order.indexOf(FRAME) < order.indexOf(SEAT));
  assert.equal(rt(W.plainAtFrame).modId, SONG_STAGE);
  assert.ok(done(W.plainAtFrame).includes(MINT) && !done(W.plainAtFrame).includes(SEAT));
});

test('② 私会是可选拍：昏厥后出、织坊换局后收；没走不挡晋线推进', () => withFixedHost(async () => {
  assert.equal(vowOffers(clone(W.vowWindow)).length, 1);
  assert.equal(rt(W.afterWeaving).modId, JIN_STAGE);
  assert.equal(vowOffers(clone(W.afterWeaving)).length, 0, '织坊换局后窗口关闭');
  assert.ok(!rt(W.afterWeaving).activeEventIds.includes(VOW), '窗口关闭后不占活跃列表');
  assert.ok(!done(W.afterJin9).includes(VOW), '默认路线没走私会');
  assert.ok(done(W.afterJin9).includes(WEAVING));
  assert.equal(rt(W.afterJin9).modId, NEXT_JIN_STAGE, '没走私会照样进下一关');
  assert.ok(done(W.vowAtFrame).includes(VOW), '走了私会的那一局记下完成');
}));

test('③ 三种存档各读到对应变体：饼肆已完成／私会已完成且饼肆未完成／两样都没有', () => withFixedHost(async () => {
  assert.ok(done(W.afterBingsi).includes(BINGSI) && !done(W.afterBingsi).includes(VOW));
  assert.ok(done(W.vowAtFrame).includes(VOW) && !done(W.vowAtFrame).includes(BINGSI));
  assert.ok(!done(W.plainAtFrame).includes(VOW) && !done(W.plainAtFrame).includes(BINGSI));
  const one = narrativeOf(W.afterBingsi, FRAME, W.mods).description;
  const two = narrativeOf(W.vowAtFrame, FRAME, W.mods).description;
  const three = narrativeOf(W.plainAtFrame, FRAME, W.mods).description;
  for (const text of [one, two, three]) {
    assert.match(text, /剑玉姬/);
    assert.match(text, /一刀两断/);
    assert.match(text, /江州只靠.{1,4}坐镇/); // 殇侯按称呼投影显示（此时多为「朱老头」）
  }
  // ①③ 甲版：账目嫁祸主角本人
  for (const text of [one, three]) {
    assert.match(text, /账目/);
    assert.doesNotMatch(text, /流产|小产|小侯爷/);
  }
  assert.equal(one, three, '①③共用甲版文字');
  // ② 原著版：借小产嫁祸萧遥逸，恼自己顶着小侯爷名义
  assert.match(two, /小侯爷/);
  assert.match(two, /萧遥逸/);
  assert.doesNotMatch(two, /账目/);
}));

test('④ 放生池揭底：②承认此事是她所为；①③改口为承认设局、账目做了手脚', () => withFixedHost(async () => {
  assert.equal(focusId(W.vowAtPool), POOL);
  assert.equal(focusId(W.plainAtPool), POOL);
  const two = narrativeOf(W.vowAtPool, POOL, W.mods).description;
  const three = narrativeOf(W.plainAtPool, POOL, W.mods).description;
  const one = narrativeOf(W.afterBingsi, POOL, W.mods).description;
  assert.match(two, /承认此事是她所为/);
  assert.doesNotMatch(two, /账目/);
  for (const text of [one, three]) {
    assert.match(text, /承认局是她设的/);
    assert.match(text, /账目/);
    assert.doesNotMatch(text, /流产|小产/);
  }
  for (const text of [one, two, three]) assert.match(text, /水中无影/);
}));
