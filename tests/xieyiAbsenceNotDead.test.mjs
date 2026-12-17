// 谢艺未死时，不按已死写（逻辑通顺性审查 ① 的复现用例 repro01 转正式测试；总策划 2026-12-16 14:27 定先修）。
// 规则：晋 xiaoyaoyi_arrives 的「交骨灰」、晋 s07_05 的「说明已死」、宋 lin_an_bridge_xieyi_tomb 的「拜谢艺墓」，只有 flags.character.xie_yi.status eq dead 才出现；
// 南荒必须走完（用户 2026-12-17）：谢艺状态一定有值，「下落未确认」的替代动作和分版已撤，状态缺值时这几拍不给涉及他生死的动作。
// 失踪后果旗标 world.xieyi_absence.active 属于内容包 ifBranches.consequences 登记的旗标，切关时保留。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const I = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const P = await loadTs('../src/modules/contentPacks/index.ts');
const NV = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const opening = await loadTs('../src/modules/scenarioMods/qingyuOpeningPlaytest.ts');
const dataDir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const read = async id => P.applyContentPackOverlays(JSON.parse(await readFile(new URL(id + '.json', dataDir), 'utf8')));
const rt = s => s.世界.状态.剧本模组;
const ids = save => R.getCurrentStoryEventActions(save).map(a => a.actionId);
const view = (save, eventId) => { const r = rt(save); const e = r.events.find(x => x.id === eventId); return NV.resolveScenarioEventNarrative(e, r.flags, r.divergences, r, save); };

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

test('①-c 晋 s07_05：失踪标记 world.xieyi_absence.active 在本关有效时，「说明已死」不可见（原有保护保留）', async () => {
  const s07 = await read('lcq.stage_07_qingyuan_jiankang');
  const save = fixture(s07, { chapter: JIANKANG, active: ['lcq.event.s07_05_eight_steeds_informed'], completed: S0705_DONE,
    flags: { 'world.xieyi_absence.active': true, 'character.xie_yi.status': 'missing' } });
  assert.ok(!ids(save).includes('report_death'));
  assert.equal(view(save, 'lcq.event.s07_05_eight_steeds_informed').name, '谢艺失踪的后果');
});

test('①-d 切关：失踪后果旗标 world.xieyi_absence.active 跨关保留，character.xie_yi.status=missing 也保留', async () => {
  const first = await read('lcq.stage_01'), s06 = await read('lcq.stage_06'), s07 = await read('lcq.stage_07_qingyuan_jiankang');
  const save = I.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), I.buildStrictScenarioInitialization(s06));
  const r = rt(save);
  r.nextStageId = s07.manifest.id; r.nextStageReadyId = s07.manifest.id;
  r.flags['world.xieyi_absence.active'] = true;
  r.flags['character.xie_yi.status'] = 'missing';
  const out = I.transitionToNextScenarioStage(JSON.parse(JSON.stringify(save)), [s07]);
  assert.equal(out.ok, true, out.reason);
  const f = rt(out.saveData).flags;
  assert.equal(rt(out.saveData).modId, 'lcq.stage_07_qingyuan_jiankang');
  assert.equal(f['world.xieyi_absence.active'], true, '失踪后果旗标切关后丢失');
  assert.equal(f['character.xie_yi.status'], 'missing');
});

test('①-e 切关后进入晋 s07_05：只剩 character.xie_yi.status=missing（失踪标记不在）也不出「说明已死」，正文走失踪版', async () => {
  const s07 = await read('lcq.stage_07_qingyuan_jiankang');
  const save = fixture(s07, { chapter: JIANKANG, active: ['lcq.event.s07_05_eight_steeds_informed'], completed: S0705_DONE,
    flags: { 'character.xie_yi.status': 'missing' } });
  assert.ok(!ids(save).includes('report_death'));
  assert.equal(view(save, 'lcq.event.s07_05_eight_steeds_informed').name, '谢艺失踪的后果');
});

test('①-f 宋 lin_an_bridge_xieyi_tomb：长养键不存在、谢艺状态缺值 → 不拜谢艺墓；明确 dead 才拜谢艺墓；失踪照旧只拜岳鹏举，不卡住', async () => {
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
  for (const [flags, action] of [
    [{ 'character.xie_yi.status': 'missing' }, 'worship_yue_missing'],
    [{ 'character.xie_yi.status': 'missing', 'world.xieyi_absence.active': true }, 'worship_yue_missing'],
    [{ 'world.xieyi_absence.active': true }, 'worship_yue_missing_absence'],
  ]) {
    const missing = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id], flags }));
    assert.deepEqual(ids(missing), [action]);
    const v = view(missing, ev.id);
    assert.equal(v.axisBeat, '出城迎接月霜等人，到风波亭后拜祭岳鹏举。');
    assert.ok(!/谢艺的?墓/.test(v.description) || /不出现谢艺墓/.test(v.description), v.description);
  }

  const dead = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id], flags: { 'character.xie_yi.status': 'dead' } }));
  assert.deepEqual(ids(dead), ['worship_yue_and_xieyi_tomb']);
  const live = afterMeet(fixture(lin, { chapter: chapter.id, active: [ev.id], flags: { 'branch.lcq.if_xieyi_longrest.active': true, 'character.xie_yi.status': 'longrest' } }));
  assert.deepEqual(ids(live), ['worship_yue_only']);
});
