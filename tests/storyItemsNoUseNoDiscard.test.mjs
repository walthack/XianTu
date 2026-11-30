// 剧情物品不可丢弃、「使用」只走剧情触发（用户 2026-11-30 19:17 定；HANDOFF 第 8 节第 2 条：原来背包「使用」会把任何剧情物品删掉）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/scenarioMods/itemPresentation.ts');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

test('isStoryItem 读物品表的 storyItem：竹筒、锦囊、岳鹏举钥匙是，麻古、普通杂物不是；没有物品 id 的不是', () => {
  for (const id of ['lcq.item.crow_bamboo_tube', 'lcq.item.jin_nang', 'lyl.item.np025']) assert.equal(P.isStoryItem({ 物品ID: id }), true, id);
  for (const id of ['lcq.item.np006', 'lcq.item.zipper', 'no.such.item']) assert.equal(P.isStoryItem({ 物品ID: id }), false, id);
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
  assert.match(ui, /if \(panel\.isStoryItem\(item\)\) lines\.push\(t\(STORY_ITEM_NOTE\)\);/);
});
