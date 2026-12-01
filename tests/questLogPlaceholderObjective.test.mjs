// 总策划 2026-12-01 17:30 代定第 1 条：说法里的目标还是占位稿（「【占位」开头）时，任务日志照显示事件原目标。
// 只挡任务日志这一处；给模型的说明和关掉任务引导时的右栏不在范围，占位句照旧。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const stage = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/builtins/data/lyg.changgan_interlude.json', import.meta.url), 'utf8'));
const held = id => ({ [id]: { identityId: id, status: 'active', acquiredAtEventId: 'test.event', history: [] } });
const saveWith = playerIdentities => ({ 世界: { 状态: { 剧本模组: { modId: stage.manifest?.id, flags: {}, completedEventIds: [], playerIdentities } } } });
const SAVES = {
  有舞阳侯无汉使: saveWith(held('liuchao.identity.han.marquis_wuyang')),
  宋职: saveWith(held('liuchao.identity.song.yuanwailang')),
  两样都没有: saveWith({}),
};
const EVENTS = ['lyg.event.honglusi_amends', 'lyg.event.yuanzheng_globe'].map(id => stage.scenario.events.find(e => e.id === id));

test('鸿胪寺、元正朝会两拍：说法目标是占位句的三类档，任务日志不换目标（回落到事件原目标）；给模型的那一路照旧', () => {
  for (const event of EVENTS) {
    assert.ok(event.objective && !event.objective.startsWith('【占位'), event.id);
    for (const [name, save] of Object.entries(SAVES)) {
      const rt = save.世界.状态.剧本模组;
      // 先确认这类档确实命中占位说法（不然下面的 undefined 说明不了问题）。
      const view = V.resolveScenarioEventNarrative(event, rt.flags, [], rt, save);
      assert.match(view.objective, /^【占位/, `${event.id} ${name}`);
      assert.equal(V.variantQuestObjective(event, save), undefined, `${event.id} ${name}`);
    }
  }
});

test('有汉使身份的档（默认路线）这两拍不命中说法，任务日志本来就是事件原目标', () => {
  const save = saveWith(held('liuchao.identity.han.tang_envoy'));
  for (const event of EVENTS) assert.equal(V.variantQuestObjective(event, save), undefined, event.id);
});
