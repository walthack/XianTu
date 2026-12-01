// 总策划 2026-12-01 14:02 代定第 6、7、9 条，14:15 补充交办第 1、2 条。
// 6. 太泉圣果关：开场落在临安；「抵达苍澜镇」完成后落在苍澜镇（原先整关显示「汉·洛都」）。
// 7. 主角走地图到达的那一下，在队且在场的人当回合跟上。
// 9. 「河图带人离阵」配乐写死「秘境探幽」。
// 14:15-1. 「下首阳山」一拍改在首阳山发生、完成后落在舞都；按钮文字和不知舞都时的说法。
// 14:15-2. 元行健两拍、秦桧归入麾下、云如瑶私奔的按钮文字与对象。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const saveOf = name => structuredClone(json(`tests/fixtures/checkpoints/${name}.json`).saves[0].存档数据);
const stageOf = id => json(`src/modules/scenarioMods/builtins/data/${id}.json`);
const XIAO_ZI = 'liuchao.character.xiao_zi';
const SHOUYANG_EVENT = 'lyl.event.han_shouyang_gaoyanei';

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, rows: [], atShouyang: null };
  for (let n = 0; n < 900 && rt(save).modId !== 'lyl.luoyang_cloud_secret'; n++) {
    const focus = R.getScenarioFocusEvent(rt(save))?.id;
    if (rt(save).modId === 'lyl.taiquan_sacred_fruit') out.rows.push({ focus, where: save.角色.位置.描述, actions: R.getCurrentStoryEventActions(save).map(a => a.actionId) });
    if (focus === SHOUYANG_EVENT && !out.atShouyang) out.atShouyang = structuredClone(save);
    save = step(save, mods, n).save;
  }
  return out;
});

test('太泉圣果关：临安几拍人在宋·临安，「抵达苍澜镇」做完落在太泉·苍澜镇，之后去火山口是太泉境内', () => {
  const where = Object.fromEntries(W.rows.filter(r => r.focus).map(r => [r.focus.replace('lyl.event.', ''), r.where]));
  for (const id of ['taiquan_sacred_fruit_01', 'taiquan_sacred_fruit_02', 'taiquan_sacred_fruit_03', 'sacred_against_lin', 'sacred_jin_drought',
    'taiquan_sacred_fruit_04', 'taiquan_sacred_fruit_05', 'taiquan_sacred_fruit_06', 'taiquan_sacred_fruit_07']) assert.equal(where[id], '宋·临安', id);
  const rowsOf = id => W.rows.filter(r => r.focus === `lyl.event.${id}`);
  for (const id of ['taiquan_sacred_fruit_08', 'taiquan_sacred_fruit_09']) for (const r of rowsOf(id)) assert.equal(r.where, '太泉·苍澜镇', id);
  assert.ok(!W.rows.some(r => r.where.startsWith('汉·')), '这一关不该再显示汉国地点');
  // 「抵达苍澜镇」之前不出「前往」（跨国的「前往」在页面上要开世界地图）。
  for (const r of W.rows.filter(r => r.focus !== 'lyl.event.taiquan_sacred_fruit_10')) assert.ok(!r.actions.some(id => id.startsWith('travel:')), r.focus);
  const crater = rowsOf('taiquan_sacred_fruit_10');
  assert.deepEqual(crater[0].actions, ['travel:lyl.location.taiquan_crater']);
  assert.equal(crater[0].where, '太泉·苍澜镇');
  assert.equal(crater.at(-1).where, '太泉·火山口');
});

test('「抵达苍澜镇」在临安发出时不出「跨国出行请先开地图」提示', () => {
  const stage = stageOf('lyl.taiquan_sacred_fruit');
  assert.equal(stage.scenario.opening.locationId, 'liuchao.location.linan');
  const event = stage.scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_07');
  assert.equal(event.arrivalLocationId, 'liuchao.location.canglan');
  assert.equal(event.locationId, undefined);
});

test('下首阳山：人在汉·首阳山直接出合同动作，按钮「下首阳山，去舞都」，做完落在汉·舞都', () => {
  const save = structuredClone(W.atShouyang);
  assert.equal(save.角色.位置.描述, '汉·首阳山');
  const actions = R.getCurrentStoryEventActions(save);
  assert.deepEqual(actions.map(a => a.actionId), ['descend_shouyang_to_wudu']);
  const shown = V.storyActionPresentation(actions[0], save);
  // 默认路线走过临安丰乐楼交易（知道舞都）：原句。
  assert.equal(shown.label, '行动 · 下首阳山，去舞都');
  assert.equal(shown.playerLine, '我下首阳山，与冯源他们会合后讨了马匹，赶往舞都。');
  // 没做过丰乐楼交易（不知道舞都）：换按钮文字和填入的话，合同动作不变。
  const unaware = structuredClone(save), TRUCE = 'lyl.event.xiaoyingzhou_cement_truce';
  rt(unaware).chronicle = (rt(unaware).chronicle || []).filter(row => !String(row.id).endsWith(`.${TRUCE}`));
  rt(unaware).completedEventIds = rt(unaware).completedEventIds.filter(id => id !== TRUCE);
  const other = V.storyActionPresentation(R.getCurrentStoryEventActions(unaware)[0], unaware);
  assert.equal(other.actionId, 'descend_shouyang_to_wudu');
  assert.equal(other.label, '行动 · 下首阳山，找个镇子落脚');
  assert.equal(other.playerLine, '我下首阳山，与冯源他们会合后讨了马匹，先找个镇子落脚。');
  assert.equal(M.mapPreparationNotice(unaware, other.playerLine), undefined);
  assert.equal(M.mapPreparationNotice(save, shown.playerLine), undefined, '不该多出跨国提示');
  assert.ok(R.recordStoryEventStructuredAction(save, actions[0]).attempted);
  const after = R.advanceScenarioRuntime(save).saveData;
  assert.ok(rt(after).completedEventIds.includes(SHOUYANG_EVENT));
  assert.equal(after.角色.位置.描述, '汉·舞都');
  assert.equal(after.社交.关系[XIAO_ZI].当前位置.描述, '汉·舞都', '小紫当回合跟到舞都');
});

test('下首阳山的两种说法：知道舞都用原句，不知道舞都换按钮文字和填入的话；由边境入汉的说法不变', () => {
  const event = stageOf('lyl.taiquan_afterfall').scenario.events.find(e => e.id === SHOUYANG_EVENT);
  assert.equal(event.locationId, 'liuchao.location.shangyang_mountain');
  assert.equal(event.arrivalLocationId, 'liuchao.location.wudu');
  assert.equal(event.playerCompletionContract.actions[0].label, '下首阳山，去舞都');
  assert.deepEqual(event.narrativeVariants.map(v => [v.when[0].path, v.when[0].operator, v.actionLabel, v.actionText]), [
    ['flags.branch.lyl.han_border_entry.active', 'eq', undefined, undefined],
    ['done.lyl.event.xiaoyingzhou_cement_truce', 'neq', '下首阳山，找个镇子落脚', '我下首阳山，与冯源他们会合后讨了马匹，先找个镇子落脚。'],
  ]);
});

test('元行健两拍、秦桧归入麾下、云如瑶私奔：按钮文字、对象、填入的话', () => {
  const s10 = stageOf('lcq.stage_10_jiangzhou_shadow_war').scenario.events, s07 = stageOf('lcq.stage_07_qingyuan_jiankang').scenario.events;
  const asked = s10.find(e => e.id === 'lcq.event.yuanxingjian_interrogated'), ended = s10.find(e => e.id === 'lcq.event.yuanxingjian_disposed');
  assert.equal(asked.presentation.targetLabel, '元行健');
  assert.deepEqual([asked.playerCompletionContract.actions[0].label, asked.playerCompletionContract.actions[0].actionText], ['审问元行健', '我把元行健拿下审问，要问出他听谁的。']);
  assert.equal(ended.presentation.targetLabel, '元行健');
  const join = s07.find(e => e.id === 'lcq.event.s07_qinhui_join').playerCompletionContract.actions[0];
  assert.deepEqual([join.label, join.actionText], ['把秦桧收入麾下', '我把秦桧收入麾下，听他改称主公。']);
  const elope = stageOf('lyl.taiquan_afterfall').scenario.events.find(e => e.id === 'lyl.event.taiquan_afterfall_06_beat').playerCompletionContract.actions[0];
  assert.deepEqual([elope.label, elope.actionText], ['登门提亲带走云如瑶', '我登门提亲，带走云如瑶。']);
});

test('「河图带人离阵」配乐写死秘境探幽', () => {
  const meta = json('src/modules/contentPacks/packs/taiquan/stage-meta.json').find(m => m.presentation?.events?.['lyl.event.pan_hetu_exit']);
  assert.equal(meta.presentation.events['lyl.event.pan_hetu_exit'].mood, 'explore');
  assert.match(readFileSync(new URL('../src/utils/musicLibrary.ts', import.meta.url), 'utf8'), /explore: \[\{ id: 'explore', title: '秘境探幽'/);
});

test('走地图到达的那一下：在队且在场的小紫当回合就在新地点，不用等下一回合推进', () => {
  const save = saveOf('formal-song-entry'), rel = save.社交.关系;
  T.syncPartyLocations(save);
  const from = save.角色.位置.locationId;
  assert.equal(rel[XIAO_ZI].当前位置.locationId, from);
  const locations = json('mod-kit/entity-catalog/locations.json').entries.map(e => e.id);
  const selection = locations.filter(id => id !== from).map(id => M.selectMapTravel(save, id)).find(Boolean);
  assert.ok(selection, '找得到一条可走的地图路线');
  assert.equal(M.settleMapTravel(save, selection), true);
  assert.notEqual(save.角色.位置.locationId, from);
  assert.equal(rel[XIAO_ZI].当前位置.locationId, save.角色.位置.locationId);
  assert.equal(rel[XIAO_ZI].当前位置.描述, save.角色.位置.描述);
});
