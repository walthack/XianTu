// 小紫星月湖兜底已撤（南荒必须走完，用户 2026-12-17 21:07）。用户 2026-12-01 09:38 定：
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

test('夜影关封航只有原文一版，不再由星月湖的人引荐小紫，也不再是她的入队拍', async () => {
  const event = builtin('lcq.stage_10_jiangzhou_shadow_war').scenario.events.find(e => e.id === 'lcq.event.s10_02_yeying_pass');
  assert.equal(event.narrativeVariants, undefined);
  const { playerLedgerRules } = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
  assert.deepEqual(playerLedgerRules().partyJoins.filter(r => r.eventId === event.id), []);
});

test('抵达苍澜镇：走完宋线默认顺序（救萧、股东大会）后仍读到萧遥逸同行的说法；没救过不读', () => {
  const event = builtin('lyl.taiquan_sacred_fruit').scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_07');
  const at = doneIds => describe(event, runtimeOf('lyl.taiquan_sacred_fruit', doneIds)).description;
  assert.match(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06']), /萧遥逸带伤同行/);
  assert.doesNotMatch(at(['lyl.event.taiquan_sacred_fruit_06']), /萧遥逸/);
  assert.doesNotMatch(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06', 'lyl.event.han_shouyang_gaoyanei']), /萧遥逸/, '下首阳后已离队');
  assert.doesNotMatch(at(['lcq.event.s12_10_rescue_xiao', 'lyl.event.taiquan_sacred_fruit_06', 'lyl.event.taiquan_portal_exit']), /萧遥逸/, '出阵后已离队');
});

// 总策划 2026-12-01 12:06 代定第 3 条：「换说法」可另给按钮文字（actionLabel）和填入的话（actionText）；只换页面展示，合同与结算不变。
test('换说法的按钮字段：变体没给就不换；多动作事件不换；「前往」不换', () => {
  const event = { id: 'x.event.a', name: 'a', description: '', completion: [], narrativeVariants: [{ when: [], actionLabel: '新按钮', actionText: '新的话。' }],
    playerCompletionContract: { kind: 'objective_action', settleOn: ['success'], actions: [{ id: 'go', label: '旧按钮', actionText: '旧的话。' }] } };
  const saveOf = e => ({ 角色: { 位置: {} }, 世界: { 状态: { 剧本模组: { modId: 'x', events: [e], completedEventIds: [], flags: {}, chronicle: [] } } } });
  const action = { eventId: event.id, actionId: 'go', label: '主线 · 旧按钮', playerLine: '旧的话。' };
  assert.deepEqual(view.storyActionPresentation(action, saveOf(event)), { ...action, label: '主线 · 新按钮', playerLine: '新的话。' });
  assert.equal(view.storyActionPresentation(action, saveOf({ ...event, narrativeVariants: [{ when: [], objective: '只换目标' }] })), action);
  const two = { ...event, playerCompletionContract: { ...event.playerCompletionContract, actions: [...event.playerCompletionContract.actions, { id: 'other', label: '另一个', actionText: '另一句。' }] } };
  assert.equal(view.storyActionPresentation(action, saveOf(two)), action);
  const travel = { ...action, actionId: 'travel:somewhere', label: '前往 · 某地' };
  assert.equal(view.storyActionPresentation(travel, saveOf(event)), travel);
});
