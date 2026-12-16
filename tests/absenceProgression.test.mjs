// PR-02：小紫失踪时，13 条没有正文的缺席版（保留「临时文本」占位）仍能让主线推进。
// 从序章夹具出发，沿主链真实推进；walker 加载的 mods 不经 builtins/index，所以手动挂载；夹具先过读档修补。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const ABS = await loadTs('../src/modules/scenarioMods/absenceVariants.ts');
const mods = (await loadMainlineMods()).map(m => ABS.mountAbsenceActionsOnMod(m));
const done = (r, id) => r.completedEventIds.includes(id) || (r.chronicle || []).some(c => String(c.id).endsWith('.' + id)) || (r.offscreenResolvedEventIds || []).includes(id);

const MAINLINE = {
  2: 'lyl.event.han_palace_endgame_07_beat', 16: 'lyl.event.taiquan_afterfall_10_beat',
  17: 'lcq.event.s07_03_xiaozi_appears', 18: 'lcq.event.s07_04_zhuo_subdued', 19: 'lcq.event.s07_09_hengtang_ambush',
  22: 'lcq.event.s09_03_xiaozi_wounded', 23: 'lcq.event.s09_04_weaving_trade', 24: 'lcq.event.s09_05_drain_escape',
  27: 'lcq.event.s10_10_xiaozi_crisis', 28: 'lcq.event.s12_03_xiaozi_controls_zhuo', 30: 'lcq.event.s12_15_capture_jingli',
};
const SUBMIT = 'lyl.event.char_he_yilian_submit';
const BINDS = 'lyl.event.xiaozi_binds_yu_sisters';

async function walk(missing) {
  let s = structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/current-prologue-before-s02_04.json', import.meta.url), 'utf8')).saves[0].存档数据);
  LR.applyLoadRepairs(s);
  const completedAt = {}, offered = {}, stages = [];
  let submitDone = false, bindsSeenActive = false;
  await withFixedHost(async () => {
    for (let n = 0; n < 4000; n++) {
      const r = rt(s);
      if (r.gameOver) break;
      if (missing) r.flags['character.xiao_zi.status'] = 'missing';
      if (stages.at(-1) !== r.modId) stages.push(r.modId);
      if ((r.activeEventIds || []).includes(BINDS)) bindsSeenActive = true;
      for (const a of R.getCurrentStoryEventActions(s)) (offered[a.eventId] ||= new Set()).add(a.actionId);
      // #10 可选探索拍：出现在探索入口时点掉
      const ex = R.getCurrentStoryExplorationActions(s).filter(a => a.eventId === SUBMIT);
      if (ex.length && !done(r, SUBMIT)) {
        offered[SUBMIT] = new Set([...(offered[SUBMIT] || []), ...ex.map(a => a.actionId)]);
        R.recordStoryEventStructuredAction(s, ex[0]);
        s = R.advanceScenarioRuntime(s).saveData;
        submitDone = done(rt(s), SUBMIT);
        continue;
      }
      for (const [no, id] of Object.entries(MAINLINE)) if (done(r, id) && completedAt[no] === undefined) completedAt[no] = n;
      try { s = step(s, mods, n).save; } catch { break; }
    }
  });
  return { completedAt, offered, stages, submitDone, bindsSeenActive, end: rt(s).modId };
}

let missingRun, presentRun;
test('小紫失踪：11 条主链缺席拍由缺席版动作完成', async () => {
  missingRun = await walk(true);
  for (const [no, id] of Object.entries(MAINLINE)) {
    assert.notEqual(missingRun.completedAt[no], undefined, '#' + no + ' ' + id + ' 应完成');
    const acts = [...(missingRun.offered[id] || [])];
    assert.ok(acts.some(a => a.startsWith('absence_pr02_' + String(no).padStart(2, '0'))), '#' + no + ' 应由缺席版动作推进，实际提供：' + acts.join(','));
    assert.ok(!acts.includes('advance_declared_objective') || acts.every(a => a.startsWith('absence_') || a.startsWith('idle')), '#' + no + ' 原动作在失踪时不出现');
  }
});

test('小紫失踪：#10 车内归顺从探索入口点缺席版动作后完成', () => {
  assert.equal(missingRun.submitDone, true);
  assert.ok([...(missingRun.offered[SUBMIT] || [])].some(a => a.startsWith('absence_pr02_10')), '提供缺席版动作');
});

test('小紫失踪：主线走过全部相关关卡，不停在缺席拍上', () => {
  assert.ok(missingRun.stages.includes('lyl.han_palace_endgame'), '到达汉宫终局');
  assert.ok(missingRun.stages.length >= 10);
});

test('#7 小紫收服虞氏：线性准备链不挂缺席版动作，失踪时不挡主线', () => {
  assert.equal(missingRun.bindsSeenActive, true, '#7 会出现在活动拍里');
  assert.notEqual(missingRun.completedAt[16], undefined, '主线继续到太泉余波后段');
});

test('对照：小紫在场时这些拍走原动作', async () => {
  presentRun = await walk(false);
  for (const [no, id] of Object.entries(MAINLINE)) {
    assert.notEqual(presentRun.completedAt[no], undefined, '#' + no + ' 在场时完成');
    assert.ok(![...(presentRun.offered[id] || [])].some(a => a.startsWith('absence_')), '#' + no + ' 在场时不提供缺席版动作');
  }
});
