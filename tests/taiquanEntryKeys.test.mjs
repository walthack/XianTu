// 支线钥匙样板 H8（用户 2026-11-28 02:44 定先做太泉入阵；熊谷钥匙挂原著得钥匙处，yly 11947–11964，总策划 11-29 20:59 更正）：
// 钥匙在太泉关「太泉钥匙」一拍发放，风波亭不发；抵达苍澜镇按「钥匙在包里／萧遥逸在队」出三条变体，都没有走兜底（文案为剧情策划 2026-11-30 核定稿）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const view = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const builtin = id => JSON.parse(fs.readFileSync(`src/modules/scenarioMods/builtins/data/${id}.json`, 'utf8'));
const KEY = 'lyl.item.np025';
const S12 = 'lcq.stage_12_jiangzhou_counterwar', RESCUE = 'lcq.event.s12_10_rescue_xiao';

test('熊谷钥匙：「太泉钥匙」一拍成功时发一把，物品在本关物品表里；风波亭不发', () => {
  const mod = builtin('lyl.taiquan_sacred_fruit');
  const action = mod.scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_05').playerCompletionContract.actions.find(a => a.id === 'advance_declared_objective');
  assert.deepEqual(action.outcomeEffects, { success: { inventoryTransfers: [{ transferId: 'lyl.event.taiquan_sacred_fruit_05.inventory.yue_key', itemId: KEY, quantity: 1 }] } });
  assert.ok(mod.content.items.some(item => item.id === KEY));
  const chapters = mod.scenario.chapters.flatMap(c => c.eventIds);
  assert.ok(chapters.indexOf('lyl.event.taiquan_sacred_fruit_05') >= 0 && chapters.indexOf('lyl.event.taiquan_sacred_fruit_05') < chapters.indexOf('lyl.event.taiquan_sacred_fruit_07'), '发钥匙那一拍挂在章里，且在抵达苍澜镇之前');
  const fengbo = builtin('lyl.lin_an_bridge').scenario.events.find(e => e.id === 'lyl.event.linan_arrive_fengbo');
  assert.ok(fengbo.playerCompletionContract.actions.every(a => !a.outcomeEffects?.success?.inventoryTransfers), '风波亭不再发钥匙');
});

test('抵达苍澜镇：四种组合各走各的由头', () => {
  const event = builtin('lyl.taiquan_sacred_fruit').scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_07');
  const describe = ({ xiao, key }) => {
    const runtime = { modId: 'lyl.taiquan_sacred_fruit', events: [], completedEventIds: [], flags: {}, chronicle: xiao ? [{ id: `chronicle.${S12}.${RESCUE}`, type: 'event', stageId: S12, title: '', sequence: 1 }] : [] };
    const save = { 角色: { 背包: { 物品: key ? { [KEY]: { 数量: 1 } } : {} } }, 世界: { 状态: { 剧本模组: runtime } } };
    return view.resolveScenarioEventNarrative(event, runtime.flags, undefined, runtime, save).description;
  };
  // 剧情策划 2026-11-30 核定稿：钥匙是入阵后去熊谷用的，不是进阵的门证；两样都没有时走王哲遗命、到镇上打听（不报向导名字）
  assert.match(describe({ xiao: false, key: false }), /了却师帅遗命，到古阵西部祭那块红石；进阵的路，到镇上再打听/);
  assert.doesNotMatch(describe({ xiao: false, key: false }), /萧遥逸|钥匙|徐君房/);
  assert.match(describe({ xiao: true, key: true }), /取赤阳圣果为他续脉；身上带着岳鹏举留下的钥匙，入阵后要去熊谷/);
  assert.match(describe({ xiao: false, key: true }), /入阵后循「太泉熊谷一四七五」去探熊谷；赤阳圣果此行改为自用/);
  assert.doesNotMatch(describe({ xiao: false, key: true }), /萧遥逸/);
  assert.match(describe({ xiao: true, key: false }), /取赤阳圣果为他续脉；师帅要他到古阵西部祭红石的遗命/);
  assert.doesNotMatch(describe({ xiao: true, key: false }), /钥匙|进古阵的路径/);
});
