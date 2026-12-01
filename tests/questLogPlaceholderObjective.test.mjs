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
const MARQUIS = saveWith(held('liuchao.identity.han.marquis_wuyang'));
const NONE = saveWith({});
const [T6, T8] = ['lyg.event.honglusi_amends', 'lyg.event.yuanzheng_globe'].map(id => stage.scenario.events.find(e => e.id === id));

test('鸿胪寺「两样都没有」档：说法目标还是占位句，任务日志不换目标（回落到事件原目标）', () => {
  assert.ok(T6.objective && !T6.objective.startsWith('【占位'));
  const rt = NONE.世界.状态.剧本模组;
  // 先确认这类档确实命中占位说法（不然下面的 undefined 说明不了问题）。
  assert.match(V.resolveScenarioEventNarrative(T6, rt.flags, [], rt, NONE).objective, /^【占位/);
  assert.equal(V.variantQuestObjective(T6, NONE), undefined);
});

test('占位挡法只认「【占位」开头：写了正式目标的说法照常换（总策划 2026-12-01 17:35 交办的核定稿）', () => {
  assert.equal(V.variantQuestObjective(T6, MARQUIS), '见过鸿胪寺来人，问清朝会安排');
  assert.equal(V.variantQuestObjective(T6, saveWith(held('liuchao.identity.song.yuanwailang'))), '到鸿胪寺问清宋使团的朝会安排');
  assert.equal(V.variantQuestObjective(T8, saveWith(held('liuchao.identity.song.baochao_zhushi'))), '随宋使团赴大明宫元正朝会');
  assert.equal(V.variantQuestObjective(T8, NONE), '元日去大明宫外看看');
});

test('有汉使身份的档（默认路线）这两拍不命中说法，任务日志是事件原目标', () => {
  const save = saveWith(held('liuchao.identity.han.tang_envoy'));
  for (const event of [T6, T8]) assert.equal(V.variantQuestObjective(event, save), undefined, event.id);
  assert.equal(T8.objective, '去大明宫赴元正朝会');
});
