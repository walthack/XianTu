// 用户 2026-12-01 09:38 定：小紫星月湖兜底用甲版（小紫未入过队、未遇见过时，由星月湖的人引荐；引荐人不能是谢艺）；
// 宋线已救萧遥逸时进太泉强制带他（股东大会收束后不再占队席，转剧情强制同行，出阵后离队）。在队规则的断言在 partyLedger.test.mjs。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const view = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const builtin = id => JSON.parse(fs.readFileSync(`src/modules/scenarioMods/builtins/data/${id}.json`, 'utf8'));
const entry = (eventId, sequence, stageId = 'lcq.stage_05') => ({ id: `chronicle.${stageId}.${eventId}`, type: 'event', stageId, title: '', sequence });
const runtimeOf = (modId, doneIds) => ({ modId, events: [], completedEventIds: [], flags: {}, chronicle: doneIds.map((id, i) => entry(id, i + 1)) });
const describe = (event, runtime, save = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: runtime } } }) => view.resolveScenarioEventNarrative(event, runtime.flags, undefined, runtime, save);

test('夜影关封航：没遇见过小紫时出星月湖引荐的说法，遇见过或入过队走原文', () => {
  const event = builtin('lcq.stage_10_jiangzhou_shadow_war').scenario.events.find(e => e.id === 'lcq.event.s10_02_yeying_pass');
  const at = doneIds => describe(event, runtimeOf('lcq.stage_10_jiangzhou_shadow_war', doneIds));
  const fallback = at(['lcq.event.s02_06']);
  assert.match(fallback.description, /臧修把投在星月湖的小紫引荐给程宗扬.*小紫应下，暂且随行/);
  assert.match(fallback.description, /改走陆路前往晴州/, '原拍内容保留');
  assert.doesNotMatch(fallback.description + fallback.axisBeat, /谢艺/, '引荐人不能是谢艺，也不点破谢艺的生死');
  for (const met of ['lcq.event.xiaozi_first_appears', 'lcq.event.debut_xiaozi', 'lcq.event.s07_03_xiaozi_appears', 'lcq.event.xieyi_entrustment']) {
    assert.equal(at([met]).description, event.description, met);
  }
});

test('抵达苍澜镇：走完宋线默认顺序（救萧、股东大会）后仍读到萧遥逸同行的说法；没救过不读', () => {
  const event = builtin('lyl.taiquan_sacred_fruit').scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_07');
  const at = doneIds => describe(event, runtimeOf('lyl.taiquan_sacred_fruit', doneIds)).description;
  assert.match(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06']), /萧遥逸带伤同行/);
  assert.doesNotMatch(at(['lyl.event.taiquan_sacred_fruit_06']), /萧遥逸/);
  assert.doesNotMatch(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06', 'lyl.event.han_shouyang_gaoyanei']), /萧遥逸/, '下首阳后已离队');
  assert.doesNotMatch(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06', 'lyl.event.taiquan_portal_exit']), /萧遥逸/, '出阵后已离队');
});
