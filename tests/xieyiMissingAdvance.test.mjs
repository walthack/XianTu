// 失踪状态下晋 xiaoyaoyi_arrives、s07_05 主线不能卡（总策划 2026-12-16 14:56 定）：
// 谢艺失踪（character.xie_yi.status=missing，或失踪标记 world.xieyi_absence.active 有效）时，两拍各有非 idle 的可执行动作，执行后成功完成。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/contentPacks/index.ts');
const dataDir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const read = async id => P.applyContentPackOverlays(JSON.parse(await readFile(new URL(id + '.json', dataDir), 'utf8')));
const rt = s => s.世界.状态.剧本模组;

function fixture(stage, { chapter, active, flags = {}, completed = [] }) {
  return {
    角色: { 位置: { 描述: '晋·建康', locationId: 'liuchao.location.jiankang' } },
    世界: { 状态: { 剧本模组: {
      modId: stage.manifest.id,
      flags: { ...stage.scenario.initialFlags, ...flags },
      chapters: structuredClone(stage.scenario.chapters),
      currentChapterId: chapter,
      events: structuredClone(stage.scenario.events),
      activeEventIds: active,
      completedEventIds: completed,
      completedChapterIds: [], offscreenResolvedEventIds: [], eventActionStates: {}, pathReceipts: {}, playerKnowledge: {},
      stallTurns: 0, worldTurn: 40, canon: structuredClone(stage.canon),
    } } },
  };
}
const RETURN = 'lcq.chapter.stage_07_qingyuan_jiankang_return';
const JIANKANG = 'lcq.chapter.stage_07_qingyuan_jiankang_jiankang';
const S0705_DONE = ['lcq.event.xiaoyaoyi_arrives', 'lcq.event.s07_01_old_case'];
const XIAO = 'lcq.event.xiaoyaoyi_arrives';
const S0705 = 'lcq.event.s07_05_eight_steeds_informed';
const MISSING_STATES = {
  '状态 missing＋失踪标记': { 'character.xie_yi.status': 'missing', 'world.xieyi_absence.active': true },
  '只剩状态 missing': { 'character.xie_yi.status': 'missing' },
  '只有失踪标记': { 'world.xieyi_absence.active': true },
};

function advance(save, eventId) {
  const acts = R.getCurrentStoryEventActions(save);
  const real = acts.filter(a => !String(a.actionId).startsWith('idle'));
  assert.ok(real.length > 0, eventId + ' 失踪状态下只剩 idle，主线卡住：' + JSON.stringify(acts.map(a => a.actionId)));
  assert.ok(!real.some(a => ['deliver_ashes', 'report_death'].includes(a.actionId)), '失踪不能按已死：' + JSON.stringify(real.map(a => a.actionId)));
  const rec = R.recordStoryEventStructuredAction(save, real[0]);
  assert.equal(rec.completed, true, eventId + ' 执行未完成：' + JSON.stringify(rec));
  assert.equal(rt(save).playerKnowledge?.['knowledge.s07_05.death_reported'], undefined, '失踪不能登记死讯');
  return real[0].actionId;
}

for (const [name, flags] of Object.entries(MISSING_STATES)) {
  test(`失踪状态（${name}）：晋 xiaoyaoyi_arrives 有非 idle 动作并能执行成功`, async () => {
    const s07 = await read('lcq.stage_07_qingyuan_jiankang');
    advance(fixture(s07, { chapter: RETURN, active: [XIAO], flags }), XIAO);
  });
  test(`失踪状态（${name}）：晋 s07_05 有非 idle 动作并能执行成功`, async () => {
    const s07 = await read('lcq.stage_07_qingyuan_jiankang');
    advance(fixture(s07, { chapter: JIANKANG, active: [S0705], flags, completed: S0705_DONE }), S0705);
  });
}
