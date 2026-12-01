// 太泉核心关「寻找出口」卡关（六朝测试 2026-12-01 REPORT-8092-c6dce361）。
// 原因：「寻找出口」和上一拍「虞白樱的临时合作」共用完成标记 flags.chapter.escape_ant_hill.done。上一拍一完成标记就成立，
//   页面算按钮前会先在副本上多推演一次，副本里「寻找出口」当场被算成已完成、没有按钮；而存档里它没完成、下一关没就绪，
//   「收拾行装」也不出，玩家卡住。走链脚本先点按钮再推演，所以一直看不出来。
// 修法：「寻找出口」改用自己的完成标记。
// 另加一条总的守卫：默认路线每一步之后多推演一次，「下一关就绪」不该因此变化。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const TRUCE = 'lyl.event.yu_baiying_truce';
const EXIT = 'lyl.event.find_exit';
const again = save => R.advanceScenarioRuntime(structuredClone(save)).saveData;

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, drift: [] };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    const extra = rt(again(save));
    if (extra.nextStageReadyId !== state.nextStageReadyId) out.drift.push(`${state.modId} 第 ${n} 步：${state.nextStageReadyId} → ${extra.nextStageReadyId}`);
    if (!out.afterTruce && state.modId === 'lyl.taiquan_core_conflict' && state.completedEventIds.includes(TRUCE)) out.afterTruce = structuredClone(save);
    if (state.modId === 'lyg.shituolin_endgame' && !R.getScenarioFocusEvent(state) && !state.nextStageReadyId) break;
    save = step(save, mods, n).save;
  }
  out.end = save;
  return out;
});

test('数据：「寻找出口」有自己的完成标记，不和上一拍共用', () => {
  const stage = W.mods.find(m => m.manifest.id === 'lyl.taiquan_core_conflict');
  const exit = stage.scenario.events.find(e => e.id === EXIT);
  const truce = stage.scenario.events.find(e => e.id === TRUCE);
  assert.deepEqual(exit.completion, [{ path: 'flags.event.find_exit.done', operator: 'eq', value: true }]);
  assert.notDeepEqual(exit.completion, truce.completion);
  assert.equal(stage.scenario.initialFlags['event.find_exit.done'], false);
});

test('上一拍完成后：多推演几次，「寻找出口」不会自己完成，按钮一直在；点了才完成、下一关才就绪', () => withFixedHost(async () => {
  assert.ok(W.afterTruce, '默认路线走到了「虞白樱的临时合作」完成之后');
  let save = structuredClone(W.afterTruce);
  for (let i = 0; i < 3; i++) {
    save = again(save); // 页面每次算按钮前都这样推演一次
    assert.ok(!rt(save).completedEventIds.includes(EXIT), `第 ${i + 1} 次推演后不该自己完成`);
    assert.equal(rt(save).nextStageReadyId ?? null, null);
    assert.equal(R.getStageDepartureOffer(save), null);
    const buttons = R.getCurrentStoryEventActions(save).filter(a => a.eventId === EXIT);
    assert.equal(buttons.length, 1, '主线按钮在');
  }
  const action = R.getCurrentStoryEventActions(save).find(a => a.eventId === EXIT);
  assert.ok(R.recordStoryEventStructuredAction(save, action).attempted);
  save = R.advanceScenarioRuntime(save).saveData;
  assert.ok(rt(save).completedEventIds.includes(EXIT));
  assert.equal(rt(save).nextStageReadyId, 'lyl.taiquan_afterfall');
  assert.equal(R.getStageDepartureOffer(save)?.nextStageId, 'lyl.taiquan_afterfall');
}));

test('守卫：默认路线每一步之后多推演一次，「下一关就绪」都不变（变了就是页面没按钮、也没启程键的卡关形状）', () => {
  assert.equal(rt(W.end).modId, 'lyg.shituolin_endgame');
  assert.deepEqual(W.drift, []);
});

test('读档修补：旧档里「寻找出口」还带着共用的完成标记——修补前多推演一次就自己完成，修补后按钮在；已完成的拍和别的关不动；再跑一次不变', async () => {
  const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  await withFixedHost(async () => {
    // 照 REPORT-8092-c6dce361 那份档的样子：事件表里是旧完成条件，标记表里没有新标记
    const old = structuredClone(W.afterTruce);
    const state = rt(old);
    state.events.find(e => e.id === EXIT).completion = [{ path: 'flags.chapter.escape_ant_hill.done', operator: 'eq', value: true }];
    delete state.flags['event.find_exit.done'];
    assert.ok(rt(again(old)).completedEventIds.includes(EXIT), '旧档原样：多推演一次就被算成已完成（卡关的来由）');
    const truceBefore = JSON.stringify(state.events.find(e => e.id === TRUCE));
    assert.equal(LR.repairTaiquanCoreSharedCompletion(state), 1);
    assert.deepEqual(state.events.find(e => e.id === EXIT).completion, [{ path: 'flags.event.find_exit.done', operator: 'eq', value: true }]);
    assert.equal(state.flags['event.find_exit.done'], false);
    assert.equal(JSON.stringify(state.events.find(e => e.id === TRUCE)), truceBefore, '已完成的上一拍不动');
    assert.ok(!state.completedEventIds.includes(EXIT), '不补记完成');
    assert.equal(LR.repairTaiquanCoreSharedCompletion(state), 0, '幂等');
    const after = again(old);
    assert.ok(!rt(after).completedEventIds.includes(EXIT));
    assert.equal(R.getCurrentStoryEventActions(after).filter(a => a.eventId === EXIT).length, 1);
    // 别的关、已经走完这一拍的档：不动
    assert.equal(LR.repairTaiquanCoreSharedCompletion(rt(structuredClone(W.end))), 0);
    const finished = structuredClone(W.afterTruce);
    rt(finished).events.find(e => e.id === EXIT).completion = [{ path: 'flags.chapter.escape_ant_hill.done', operator: 'eq', value: true }];
    rt(finished).completedEventIds.push(EXIT);
    assert.equal(LR.repairTaiquanCoreSharedCompletion(rt(finished)), 0);
  });
});
