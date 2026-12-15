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
  // 总策划 2026-12-15 13:45 定甲：只读相识账（acq 小紫低于「见过」），不再读四个初现拍的完成情况。
  assert.deepEqual(event.narrativeVariants[0].when, [{ path: 'acq.liuchao.character.xiao_zi', operator: 'lt', value: 'encountered' }]);
  const at = kind => describe(event, { ...runtimeOf('lcq.stage_10_jiangzhou_shadow_war', ['lcq.event.s02_06']),
    acquaintances: kind ? { 'liuchao.character.xiao_zi': { characterId: 'liuchao.character.xiao_zi', name: '小紫', kind } } : {} });
  const fallback = at(null);
  assert.match(fallback.description, /臧修把投在星月湖的小紫引荐给程宗扬.*小紫应下，暂且随行/);
  assert.match(fallback.description, /改走陆路前往晴州/, '原拍内容保留');
  assert.doesNotMatch(fallback.description + fallback.axisBeat, /谢艺/, '引荐人不能是谢艺，也不点破谢艺的生死');
  for (const kind of ['encountered', 'joined']) assert.equal(at(kind).description, event.description, kind);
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
test('夜影关封航兜底：按钮文字和填入的话跟着换；遇见过小紫的档不换；合同 id 与哈希不变', async () => {
  const { step, rt, formalNewSave, withFixedHost, loadMainlineMods } = await import('./mainlineWalker.mjs');
  const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
  const YEYING = 'lcq.event.s10_02_yeying_pass';
  await withFixedHost(async () => {
    const mods = await loadMainlineMods();
    let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
    for (let n = 0; n < 900 && R.getScenarioFocusEvent(rt(save))?.id !== YEYING; n++) save = step(save, mods, n).save;
    const action = R.getCurrentStoryEventActions(save).find(a => a.eventId === YEYING && !a.actionId.startsWith('travel:'));
    assert.ok(action, '默认路线走到夜影关封航，有主线按钮');
    assert.equal(view.storyActionPresentation(action, save), action, '遇见过小紫：原样');
    // 没遇见过小紫的档：把相识账里小紫那条拿掉（只为构造条件，不走这条路推进）
    const never = structuredClone(save);
    const runtime = rt(never);
    assert.equal(runtime.acquaintances['liuchao.character.xiao_zi']?.kind, 'encountered', '默认路线到这里见过小紫');
    delete runtime.acquaintances['liuchao.character.xiao_zi'];
    if (runtime.actorEngine?.acquaintance) delete runtime.actorEngine.acquaintance['liuchao.character.xiao_zi'];
    const shown = view.storyActionPresentation(action, never);
    assert.match(shown.label, /听臧修引荐小紫，改走陆路赴晴州$/);
    assert.doesNotMatch(shown.label, /抵达夜影关/);
    assert.equal(shown.label.replace('听臧修引荐小紫，改走陆路赴晴州', '抵达夜影关，改走陆路前往晴州'), action.label, '只换合同按钮那一段，前缀不动');
    assert.equal(shown.playerLine, '臧修把投在星月湖的小紫引荐给我，小紫应下暂且随行。我随即改走陆路，出夜影关往晴州。');
    assert.deepEqual({ ...shown, label: action.label, playerLine: action.playerLine }, action, '其余字段（动作 id、合同哈希、结算文字）不变');
    // 换过说法的按钮照样能结算
    const receipt = R.recordStoryEventStructuredAction(never, shown);
    assert.ok(receipt.attempted, receipt.reason);
  });
});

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
