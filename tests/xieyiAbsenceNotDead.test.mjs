// 谢艺未死时，不按已死写（逻辑通顺性审查 ① 的复现用例 repro01 转正式测试；总策划 2026-12-16 14:27 定先修）。
// 规则：晋 xiaoyaoyi_arrives 的「交骨灰」、晋 s07_05 的「说明已死」、宋 lin_an_bridge_xieyi_tomb 的「拜谢艺墓」，只有 flags.character.xie_yi.status eq dead 才出现；
// 南荒必须走完（用户 2026-12-17）：谢艺状态一定有值，「下落未确认」的替代动作和分版已撤，状态缺值时这几拍不给涉及他生死的动作。
// 谢艺没有「失踪」状态（规则库 R-081）：失踪的动作和分版已撤，旧档由 repairFateStatuses 改正，见 xieyiTwoStates.test.mjs。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/contentPacks/index.ts');
const dataDir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const read = async id => P.applyContentPackOverlays(JSON.parse(await readFile(new URL(id + '.json', dataDir), 'utf8')));
const rt = s => s.世界.状态.剧本模组;
const ids = save => R.getCurrentStoryEventActions(save).map(a => a.actionId);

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

test('①-a 晋 xiaoyaoyi_arrives：昭南托付没做、谢艺状态缺值 → 不出「交骨灰」；明确 dead 才出', async () => {
  const s07 = await read('lcq.stage_07_qingyuan_jiankang');
  const unknown = fixture(s07, { chapter: RETURN, active: ['lcq.event.xiaoyaoyi_arrives'] });
  const a = ids(unknown);
  assert.ok(!a.includes('deliver_ashes'), '状态缺值不能按已死：' + JSON.stringify(a));
  assert.ok(!a.some(id => /unconfirmed|unknown/.test(id)), '「下落未确认」的替代动作已撤：' + JSON.stringify(a));
  const dead = fixture(s07, { chapter: RETURN, active: ['lcq.event.xiaoyaoyi_arrives'], flags: { 'character.xie_yi.status': 'dead' } });
  assert.deepEqual(ids(dead), ['deliver_ashes']);
  const live = fixture(s07, { chapter: RETURN, active: ['lcq.event.xiaoyaoyi_arrives'], flags: { 'branch.lcq.if_xieyi_longrest.active': true, 'character.xie_yi.status': 'longrest' } });
  assert.deepEqual(ids(live), ['escort_wounded']);
});

test('①-b 晋 s07_05：长养、失踪键都不存在、谢艺状态缺值 → 不出「说明已死」；明确 dead 才出', async () => {
  const s07 = await read('lcq.stage_07_qingyuan_jiankang');
  const unknown = fixture(s07, { chapter: JIANKANG, active: ['lcq.event.s07_05_eight_steeds_informed'], completed: S0705_DONE });
  const a = ids(unknown);
  assert.ok(!a.includes('report_death'), '状态缺值不能按已死：' + JSON.stringify(a));
  assert.ok(!a.some(id => /unconfirmed|unknown/.test(id)), '「下落未确认」的替代动作已撤：' + JSON.stringify(a));

  const dead = fixture(s07, { chapter: JIANKANG, active: ['lcq.event.s07_05_eight_steeds_informed'], completed: S0705_DONE, flags: { 'character.xie_yi.status': 'dead' } });
  const d = R.getCurrentStoryEventActions(dead);
  assert.deepEqual(d.map(x => x.actionId), ['report_death']);
  assert.equal(recordOk(R.recordStoryEventStructuredAction(dead, d[0])), true);
  assert.ok(rt(dead).playerKnowledge['knowledge.s07_05.death_reported']);
});
function recordOk(rec) { return rec.completed; }

test('①-f 宋 lin_an_bridge_xieyi_tomb：长养键不存在、谢艺状态缺值 → 不拜谢艺墓；明确 dead 才拜谢艺墓', async () => {
  const lin = await read('lyl.lin_an_bridge');
  const ev = lin.scenario.events.find(e => e.id === 'lyl.event.lin_an_bridge_xieyi_tomb');
  const chapter = lin.scenario.chapters.find(c => (c.eventIds || []).includes(ev.id));
  const afterMeet = save => {
    const meet = R.getCurrentStoryEventActions(save).find(x => x.actionId === 'meet_yueshuang_outside_linan');
    if (meet) R.recordStoryEventStructuredAction(save, meet);
    rt(save).worldTurn += 1;
    return save;
  };
  const unknown = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id] }));
  const a = ids(unknown);
  assert.ok(!a.includes('worship_yue_and_xieyi_tomb'), '状态缺值不能按已死：' + JSON.stringify(a));
  assert.ok(!a.some(id => id.startsWith('worship_yue')), '「下落未确认」的替代动作已撤：' + JSON.stringify(a));
  const dead = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id], flags: { 'character.xie_yi.status': 'dead' } }));
  assert.deepEqual(ids(dead), ['worship_yue_and_xieyi_tomb']);
  const live = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id], flags: { 'branch.lcq.if_xieyi_longrest.active': true, 'character.xie_yi.status': 'longrest' } }));
  assert.deepEqual(ids(live), ['worship_yue_only']);
});
