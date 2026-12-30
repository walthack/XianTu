// 剧情物品不可丢弃、「使用」只走剧情触发（用户 2026-11-30 19:17 定；HANDOFF 第 8 节第 2 条：原来背包「使用」会把任何剧情物品删掉）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/scenarioMods/itemPresentation.ts');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('isStoryItem 读物品表的 storyItem：竹筒、锦囊、岳鹏举钥匙是，麻古、普通杂物不是；没有物品 id 的不是', () => {
  for (const id of ['lcq.item.crow_bamboo_tube', 'lcq.item.jin_nang', 'lyl.item.np025']) assert.equal(P.isStoryItem({ 物品ID: id }), true, id);
  for (const id of ['lcq.item.np006', 'no.such.item']) assert.equal(P.isStoryItem({ 物品ID: id }), false, id);
  assert.equal(P.isStoryItem({}), false);
  assert.equal(P.isStoryItem(null), false);
});

test('老背包面板：使用、丢弃两个函数开头就拦剧情物品；六处丢弃按钮和两处使用按钮对剧情物品不显示', () => {
  const panel = read('src/components/dashboard/InventoryPanel.vue');
  for (const fn of ['useItem', 'discardItem']) {
    const at = panel.indexOf(`const ${fn} = async (item: Item) => {`);
    assert.ok(at > 0, fn);
    assert.match(panel.slice(at, at + 220), /if \(isStoryItem\(item\)\) \{\s*toast\.info\(t\(STORY_ITEM_NOTE\)\)\s*return\s*\}/, fn);
  }
  assert.equal(panel.match(/class="action-btn discard-btn"/g).length, 6);
  assert.equal(panel.match(/<button v-if="!isStoryItem\(selectedItem\)" class="action-btn discard-btn"/g).length, 6);
  assert.equal(panel.match(/class="action-btn use-btn"/g).length, 2);
  assert.equal(panel.match(/<button v-else class="action-btn use-btn"/g).length, 2);
});

test('新背包页：按钮清单带上是否剧情物品，说明里多一行提示', () => {
  const ui = read('src/components/uiNew/UiNewInventory.vue');
  assert.match(ui, /storyItem: panel\.isStoryItem\(item\),/);
  assert.match(ui, /if \(panel\.isStoryItem\(item\)\) lines\.push\(t\(isKeyItem\(item\.物品ID\) \? KEY_ITEM_NOTE : STORY_ITEM_NOTE\)\);/);
});

test('剧情物品名单（总策划 2026-11-30 21:15、21:40 代定）：名单里的都标上；武器类电击棒和点名不标的不标', () => {
  const listed = `lcq.item.xieyi_ashes lcq.item.zipper lcq.item.backpack lcq.item.backpack_plain
    lyl.item.np036 lyg.item.np044 lyg.item.np089 lyl.item.np068 lyg.item.np095 lyg.item.np032 lyl.item.np029 lyl.item.np039
    lyl.item.imperial_seal lyl.item.tiger_tally lyg.item.np112 lyl.item.np071 lyl.item.np078
    lyg.item.np017 lyg.item.wumu_manual_swapped lyg.item.np018 lyg.item.np019 lyg.item.np020 lyg.item.np021 lyg.item.np015 lyg.item.np008 lyg.item.np014
    lyg.item.np011 lyl.item.np061 lyl.item.np064 lyl.item.np062 lyl.item.np060`.split(/\s+/);
  assert.equal(new Set(listed).size, 31);
  for (const id of listed) assert.equal(P.isStoryItem({ 物品ID: id }), true, id);
  const unlisted = ['liuchao.item.electric_rod', 'lyg.item.np022', 'lyg.item.np107', 'lyg.item.np111', 'lyl.item.np014', 'lyl.item.np033', 'lyg.item.np104', 'lyl.item.np063'];
  for (const id of unlisted) assert.equal(P.isStoryItem({ 物品ID: id }), false, id);
});
