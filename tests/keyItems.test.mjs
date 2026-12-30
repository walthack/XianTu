// 重要道具（规则库 R-091，用户 2026-12-29 定）：不能交易、出售、赠送、丢弃，剧情里的搜身／抢夺／没收也拿不走。
// 每条会让背包物品减少的路径各一条：背包里放一件 keyItem，走该路径，断言物品还在、数量不变，且返回失败／拒绝。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DUAN_QIANG, itemEntry, makeSave, mods, runtimeOf, ticket } from './freeActionFixture.mjs';
import { loadTs } from './loadTs.mjs';

const K = await loadTs('../src/modules/scenarioMods/keyItems.ts');
const cat = await loadTs('../src/modules/scenarioMods/entityCatalog.ts');
const self = await loadTs('../src/modules/scenarioMods/freeAction/selfConsumable.ts');
const R = await loadTs('../src/modules/scenarioMods/shiweimoRescue.ts');
const turn = await loadTs('../src/modules/scenarioMods/freeAction/turn.ts');
const trades = await loadTs('../src/modules/scenarioMods/storyTrades.ts');
const heal = await loadTs('../src/modules/sceneModule/host/combatHeal.ts');
const pipeline = await loadTs('../src/utils/modelCommandPipeline.ts');
const repairPipeline = await loadTs('../src/utils/repairCommandPipeline.ts');
const itemsTable = await loadTs('../mod-kit/entity-catalog/items.json');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const { auditEntityCatalog, keyItemTradeErrors } = await import('../scripts/validate-entity-catalog.mjs');
const read = p => readFileSync(new URL('../' + p, import.meta.url), 'utf8');

const KEY = 'lcq.item.yunwen_handkerchief';
const keyEntry = (n = 1) => ({ 物品ID: KEY, 名称: '云纹素帕', 类型: '其他', 数量: n, 描述: '' });
const qty = save => save.角色.背包.物品[KEY]?.数量;
/** 把物品表里一件本来能用的物品临时标成重要道具（只改测试进程里加载的物品表模块，不改文件），fn 跑完复原。 */
async function asKeyItem(id, fn) {
  const entry = (itemsTable.default || itemsTable).entries.find(e => e.id === id);
  assert.ok(entry, id);
  entry.definition.keyItem = true;
  try { return await fn(); } finally { delete entry.definition.keyItem; }
}

test('物品表：云纹素帕是重要道具（storyItem + keyItem + keepsakeOf 云如瑶）；现有 37 件剧情物品一件都没标 keyItem', () => {
  const def = cat.catalogItem(KEY);
  assert.equal(def.name, '云纹素帕');
  assert.equal(def.storyItem, true);
  assert.equal(def.keyItem, true);
  assert.equal(def.keepsakeOf, 'liuchao.character.yun_ru_yao');
  assert.equal(K.isKeyItem(KEY), true);
  for (const id of ['lcq.item.ajiman_bond', 'lcq.item.jin_nang', 'lyl.item.np025', 'lcq.item.np006', 'no.such.item', undefined, '']) assert.equal(K.isKeyItem(id), false, String(id));
  const keyed = cat.contentEntries('item').filter(e => e.definition.keyItem === true).map(e => e.id);
  assert.deepEqual(keyed, [KEY]);
  assert.equal(cat.contentEntries('item').filter(e => e.definition.storyItem === true).length, 38);
});

test('配置校验：keyItem 须同时 storyItem；keepsakeOf 须是已知人物；story.trades 的 removeItemId 不得指向重要道具', () => {
  assert.deepEqual(auditEntityCatalog().errors, []);
  const items = new Map(cat.contentEntries('item').map(e => [e.id, e]));
  assert.deepEqual(keyItemTradeErrors(GAME_NUMBERS.story.trades, items), []);
  assert.deepEqual(keyItemTradeErrors([{ eventId: 'e', actionId: 'a', removeItemId: KEY }, { eventId: 'e', actionId: 'b', removeItemId: 'lcq.item.ajiman_bond' }], items), ['story.trades e/a: removeItemId 指向重要道具 lcq.item.yunwen_handkerchief']);
});

test('丢弃（老背包面板）：discardItemWithQuantity、removeItemFromInventory 开头就拦 isKeyItem；说明文字换成重要道具那句', () => {
  const panel = read('src/components/dashboard/InventoryPanel.vue');
  const body = fn => panel.slice(panel.indexOf(`const ${fn} = async`), panel.indexOf(`const ${fn} = async`) + 200);
  assert.match(body('discardItemWithQuantity'), /if \(isKeyItem\(item\.物品ID\)\) \{\s*toast\.info\(t\(KEY_ITEM_NOTE\)\)\s*return\s*\}/);
  assert.match(body('removeItemFromInventory'), /if \(isKeyItem\(item\.物品ID\)\) throw new Error\(t\(KEY_ITEM_NOTE\)\)/);
  assert.equal(panel.match(/t\(isKeyItem\(selectedItem\?\.物品ID\) \? KEY_ITEM_NOTE : STORY_ITEM_NOTE\)/g).length, 2);
  assert.equal(K.KEY_ITEM_NOTE, '重要道具：不能交易、赠送或丢弃，也不会被人拿走。');
});

test('使用（enhancedActionQueue.useItem）：扣数量之前拦 isKeyItem，返回 false', () => {
  const src = read('src/utils/enhancedActionQueue.ts');
  const at = src.indexOf('async useItem(item: Item');
  const guard = src.indexOf('if (isKeyItem(item.物品ID)) { toast.info(KEY_ITEM_NOTE); return false; }', at);
  assert.ok(at > 0 && guard > at, '有拦截');
  assert.ok(guard < src.indexOf('delete backpack.物品[item.物品ID]', at), '拦截在删除之前');
});

test('自由行动赠物：重要道具一律拒绝（不看 denyStoryItem），物品还在', () => {
  const save = makeSave({ items: { [KEY]: keyEntry() } });
  const r = mods.settle.settleFreeAction(save, ticket('give', 'gift', DUAN_QIANG, { itemId: KEY }), undefined);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'key_item');
  assert.deepEqual(r.facts, ['这件东西不能给出去']);
  assert.equal(qty(save), 1);
  const npcPack = Object.values(save.社交.关系).find(p => p.角色ID === DUAN_QIANG)?.背包?.物品 || {};
  assert.equal(npcPack[KEY], undefined, '没到对方背包');
});

test('自由行动票：重要道具不进可用清单和提示名单，未持有时仍按缺物退回', () => {
  const save = makeSave({ items: { [KEY]: keyEntry(), 'lcq.item.np006': itemEntry('lcq.item.np006') } });
  const ids = mods.ticket.freeActionItemIds(save);
  assert.equal(ids.has(KEY), false);
  assert.equal(ids.has('lcq.item.np006'), true);
  assert.equal(mods.ticket.freeActionItemListOf(save).some(row => row.id === KEY), false);
  const absent = makeSave();
  const gift = ticket('give', 'gift', DUAN_QIANG, { itemId: KEY, evidence: '送给他' });
  const checked = mods.ticket.validateFreeActionTickets([gift], gift.evidence, absent);
  assert.deepEqual(checked.refusals, [mods.facts.gateText('item_unavailable', { player: absent.角色.身份.名字 || '你', target: '' })]);
});

test('嘴上服下（settleSelfConsumable）：本来能服的疗伤药临时标成重要道具 → 不服，返回 undefined，数量不变；复原后照常能服', async () => {
  const MED = 'lcq.item.liaoshang_yao';
  const medSave = () => makeSave({ items: { [MED]: { 物品ID: MED, 名称: '疗伤药', 类型: '丹药', 数量: 2, 描述: '' } } });
  await asKeyItem(MED, () => {
    const save = medSave();
    assert.equal(K.isKeyItem(MED), true);
    assert.equal(self.settleSelfConsumable(save, '我服下疗伤药'), undefined);
    assert.equal(save.角色.背包.物品[MED].数量, 2);
  });
  const control = medSave();
  assert.equal(self.settleSelfConsumable(control, '我服下疗伤药')?.itemId, MED, '对照：没标时能服');
  assert.equal(control.角色.背包.物品[MED].数量, 1);
});

test('诗薇莫施救（settleShiweimoAction）：拿重要道具施救不处理、不扣、不动施救记录', () => {
  const save = { 元数据: { 时间: { 年: 1, 月: 3, 日: 5, 小时: 22, 分钟: 0 } }, 角色: { 背包: { 物品: { [KEY]: keyEntry() } } }, 社交: { 关系: {} }, 系统: { 扩展: {} }, 世界: { 状态: { 剧本模组: { canon: { characters: [] } } } } };
  R.recordShiweimoEnding(save, '被制住');
  const before = structuredClone(R.shiweimoRecord(save));
  const r = R.settleShiweimoAction(save, { targetId: R.SHIWEIMO_ID, itemId: KEY });
  assert.deepEqual(r, { handled: false, facts: [] });
  assert.deepEqual(R.shiweimoRecord(save), before);
  assert.equal(qty(save), 1);
  // 走整回合（施救未处理 → 普通结算的闸门同样拒绝），物品仍在
  turn.settleFreeActionTurn(save, [{ actionClass: 'give', variant: 'feed', targetId: R.SHIWEIMO_ID, degree: 'normal', performed: 'yes', evidence: '喂她', itemId: KEY }], undefined);
  assert.equal(qty(save), 1);
});

test('剧情固定交易（settleStoryTrade）：removeItemId 指向重要道具时跳过移除，其余照常结算', () => {
  const list = GAME_NUMBERS.story.trades;
  list.push({ eventId: 'test.event.keyitem', actionId: 'take', goldDelta: 5, removeItemId: KEY });
  try {
    const save = { 角色: { 背包: { 物品: { [KEY]: keyEntry() }, 货币: {} } } };
    const rt = { flags: {} };
    trades.settleStoryTrade(save, rt, 'test.event.keyitem', 'take');
    assert.equal(qty(save), 1);
    assert.equal(save.角色.背包.货币.金铢.数量, 5);
  } finally { list.pop(); }
});

test('战斗疗伤（combatHeal）：本来能当药的疗伤药临时标成重要道具 → 不当药、不扣；复原后照常能用', async () => {
  const MED = 'lcq.item.liaoshang_yao';
  const medSave = () => ({ 角色: { 背包: { 物品: { [MED]: { 物品ID: MED, 名称: '疗伤药', 类型: '丹药', 数量: 1, 描述: '' } } }, 属性: { 气血: { 当前: 10, 上限: 100 } } } });
  await asKeyItem(MED, () => {
    const save = medSave();
    assert.equal(heal.healItemById(save, MED), undefined);
    const r = heal.applyCombatHeal(save, {}, 'p', '服下疗伤药', MED);
    assert.equal(r.item, undefined);
    assert.equal(r.hpGained, 0);
    assert.equal(save.角色.背包.物品[MED].数量, 1);
  });
  const control = medSave();
  assert.equal(heal.healItemById(control, MED)?.itemId, MED, '对照：没标时是药');
  assert.ok(heal.applyCombatHeal(control, {}, 'p', '服下疗伤药', MED).item);
});

test('炼制（CraftingPanel）：材料筛选与两处结算校验都拦重要道具', () => {
  const src = read('src/components/dashboard/CraftingPanel.vue');
  assert.match(src, /const isItemSuitable = \(item: Item\) => \{\s*if \(\(item as any\)\.已装备\) return false;\s*if \(isKeyItem\(item\.物品ID\)\) return false;/);
  assert.equal(src.match(/if \(isKeyItem\(inv\.物品ID \|\| itemId\)\) throw new Error/g).length, 2);
});

const QUOTED = `角色.背包.物品["${KEY}"]`;
const DOTTED = `角色.背包.物品.${KEY}`;
const otherEntry = { 物品ID: 'other', 名称: '杂物', 数量: 3 };

test('模型指令（keyItemCommandViolation）：重要道具条目一律不许模型写（引号括号、点号、数组下标、别名键）；祖先容器覆盖须数量完全相同', () => {
  const shapes = {
    '{[id]:item}': { [KEY]: keyEntry(1), other: otherEntry },
    '[item]': [otherEntry, keyEntry(1)],
    '{alias:item}': { 素帕: keyEntry(1), other: otherEntry },
  };
  const entryKeys = { '{[id]:item}': [QUOTED, DOTTED], '[item]': ['角色.背包.物品[1]', '角色.背包.物品.1'], '{alias:item}': ['角色.背包.物品.素帕', '角色.背包.物品["素帕"]'] };
  for (const [shape, items] of Object.entries(shapes)) {
    const v = cmd => K.keyItemCommandViolation({ 角色: { 背包: { 物品: items } } }, cmd);
    for (const entry of entryKeys[shape]) {
      for (const cmd of [
        { action: 'delete', key: entry },
        { action: 'delete', key: `${entry}.数量` },
        { action: 'set', key: `${entry}.数量`, value: 0 },
        { action: 'set', key: `${entry}.数量`, value: 5 },
        { action: 'add', key: `${entry}.数量`, value: -1 },
        { action: 'add', key: `${entry}.数量`, value: 1 },
        { action: 'set', key: `${entry}.物品ID`, value: 'other' },
        { action: 'set', key: `${entry}.已装备`, value: true },
        { action: 'set', key: entry, value: keyEntry(1) },
        { action: 'set', key: entry, value: null },
      ]) assert.match(v(cmd) || '', /重要道具「云纹素帕」/, `${shape} ${JSON.stringify(cmd)}`);
    }
    for (const cmd of [
      { action: 'set', key: '角色.背包.物品', value: {} },
      { action: 'set', key: '角色.背包.物品', value: { [KEY]: keyEntry(2) } },
      { action: 'set', key: '角色.背包', value: { 物品: { other: otherEntry } } },
      { action: 'set', key: '角色', value: {} },
      { action: 'delete', key: '角色.背包.物品' },
      { action: 'delete', key: '角色.背包' },
      { action: 'delete', key: '角色' },
    ]) assert.match(v(cmd) || '', /重要道具「云纹素帕」/, `${shape} ${JSON.stringify(cmd)}`);
    for (const cmd of [
      { action: 'set', key: '角色.背包.物品', value: { [KEY]: keyEntry(1), 新物: { 物品ID: '新物', 数量: 1 } } },
      { action: 'set', key: '角色.属性.气血.当前', value: 1 },
    ]) assert.equal(v(cmd), null, `${shape} ${JSON.stringify(cmd)}`);
  }
  // 背包里没有也不许模型凭空写出持有条件
  const empty = cmd => K.keyItemCommandViolation({ 角色: { 背包: { 物品: { other: otherEntry } } } }, cmd);
  for (const cmd of [
    { action: 'set', key: `${QUOTED}.数量`, value: 1 },
    { action: 'set', key: `${DOTTED}.数量`, value: 1 },
    { action: 'set', key: QUOTED, value: keyEntry(1) },
    { action: 'set', key: '角色.背包.物品.随便', value: keyEntry(1) },
    { action: 'set', key: '角色.背包.物品.other.物品ID', value: KEY },
    { action: 'set', key: '角色.背包.物品', value: { other: otherEntry, x: keyEntry(1) } },
    { action: 'set', key: '角色.背包', value: { 物品: [keyEntry(1)] } },
    { action: 'push', key: '角色.背包.物品', value: keyEntry(1) },
    { action: 'delete', key: QUOTED },
  ]) assert.match(empty(cmd) || '', /重要道具「云纹素帕」/, `空背包 ${JSON.stringify(cmd)}`);
  for (const cmd of [
    { action: 'delete', key: '角色.背包.物品.other' },
    { action: 'set', key: '角色.背包.物品.other.数量', value: 1 },
    { action: 'set', key: '角色.背包.物品', value: {} },
    { action: 'delete', key: '角色.背包.物品' },
  ]) assert.equal(empty(cmd), null, `空背包放行 ${JSON.stringify(cmd)}`);
});

test('模型指令走校验链（validateModelCommandPipeline）：Codex 五条反例与各形状都拒；lcq.* 剧本仍是原来的整体拒绝原因', async () => {
  const run = async (save, cmd) => pipeline.validateModelCommandPipeline([structuredClone(cmd)], save);
  const held = () => { const save = makeSave({ items: { [KEY]: keyEntry() } }); runtimeOf(save).modId = 'lyl.xiaoyingzhou_blacksea_trap'; return save; };
  for (const cmd of [
    { action: 'delete', key: QUOTED },
    { action: 'set', key: `${QUOTED}.数量`, value: 0 },
    { action: 'add', key: `${QUOTED}.数量`, value: -1 },
    { action: 'set', key: `${QUOTED}.物品ID`, value: 'other' },
    { action: 'delete', key: DOTTED },
  ]) {
    const save = held();
    const r = await run(save, cmd);
    assert.equal(r.validCommands.length, 0, JSON.stringify(cmd));
    assert.match(r.rejectedCommands[0].errors[0], /重要道具「云纹素帕」/, JSON.stringify(cmd));
    assert.equal(qty(save), 1);
  }
  // 第五条：没私定的档凭空写数量 → 拒（否则嫁祸变体会被改成②）
  const none = makeSave({});
  runtimeOf(none).modId = 'lyl.xiaoyingzhou_blacksea_trap';
  const forged = await run(none, { action: 'set', key: `${QUOTED}.数量`, value: 1 });
  assert.equal(forged.validCommands.length, 0);
  assert.match(forged.rejectedCommands[0].errors[0], /重要道具「云纹素帕」/);
  // 数组形、别名键
  for (const [items, key] of [[[{ 物品ID: 'other', 名称: '杂物', 数量: 1 }, keyEntry(1)], '角色.背包.物品[1].数量'], [{ 素帕: keyEntry(1) }, '角色.背包.物品.素帕.数量']]) {
    const save = held();
    save.角色.背包.物品 = items;
    const r = await run(save, { action: 'set', key, value: 0 });
    assert.equal(r.validCommands.length, 0, key);
    assert.match(r.rejectedCommands[0].errors[0], /重要道具「云纹素帕」/, key);
  }
  // 别的物品照常放行
  const ok = await run(held(), { action: 'set', key: '角色.背包.物品.lcq.item.np006', value: itemEntry('lcq.item.np006') });
  assert.equal(ok.rejectedCommands.filter(r => /重要道具/.test(r.errors.join(''))).length, 0);
  // lcq.* 剧本：原来的整体拒绝原因不变
  const lcq = await run(makeSave({ items: { [KEY]: keyEntry() } }), { action: 'delete', key: DOTTED });
  assert.equal(lcq.validCommands.length, 0);
  assert.match(lcq.rejectedCommands[0].errors[0], /道具身份、数量与获得\/消耗仅可由本地道具合同写入/);
});

test('AI 修档链（executeValidatedRepairCommands）：接同一判定；数组下标、别名键、点号与引号写法写重要道具都拒，物品不动', async () => {
  for (const [items, key, read] of [
    [() => [{ 物品ID: 'other', 名称: '杂物', 数量: 1 }, keyEntry(1)], '角色.背包.物品.1.数量', s => s.角色.背包.物品[1].数量],
    [() => ({ 素帕: keyEntry(1) }), '角色.背包.物品.素帕.数量', s => s.角色.背包.物品.素帕.数量],
    [() => ({ [KEY]: keyEntry(1) }), `${DOTTED}.数量`, qty],
    [() => ({ [KEY]: keyEntry(1) }), `${QUOTED}.数量`, qty],
  ]) {
    const save = { 角色: { 背包: { 物品: items() } } };
    const errors = await repairPipeline.executeValidatedRepairCommands(save, {}, [{ action: 'set', key, value: 0 }]);
    assert.ok(errors.some(e => /修复指令已拒绝: 重要道具「云纹素帕」/.test(e)), `${key}: ${errors}`);
    assert.equal(read(save), 1, key);
  }
  const empty = { 角色: { 背包: { 物品: {} } } };
  const errors = await repairPipeline.executeValidatedRepairCommands(empty, {}, [{ action: 'set', key: `${DOTTED}.数量`, value: 1 }]);
  assert.ok(errors.some(e => /重要道具「云纹素帕」/.test(e)));
  assert.deepEqual(empty.角色.背包.物品, {});
  const fine = { 角色: { 背包: { 物品: {} } }, 元数据: {} };
  assert.deepEqual(await repairPipeline.executeValidatedRepairCommands(fine, {}, [{ action: 'set', key: '元数据.备注', value: 'x' }]).then(e => e.filter(x => /重要道具/.test(x))), []);
});

test('场面碎水晶（loot.useNicheCrystal）扣减处也查重要道具', () => {
  assert.match(read('src/modules/sceneModule/host/loot.ts'), /if\(isKeyItem\(NICHE_CRYSTAL\)\)throw new Error/);
});

test('调试面板（GameVariableSaveDataSection.handleDeleteItem）不拦：调试工具', () => {
  assert.doesNotMatch(read('src/components/dashboard/components/GameVariableSaveDataSection.vue'), /isKeyItem/);
});

test('Codex 二轮：数组背包不许模型改 length 截掉重要道具（没有重要道具时不管）；自带点号的普通物品键不误拒', async () => {
  const other = { 物品ID: 'lcq.item.np006', 名称: '别的东西', 类型: '其他', 数量: 1, 描述: '' };
  for (const items of [[other, keyEntry()], [keyEntry(), other]]) {
    for (const cmd of [{ action: 'add', key: '角色.背包.物品.length', value: -1 }, { action: 'set', key: '角色.背包.物品.length', value: 0 }, { action: 'set', key: '角色.背包.物品["length"]', value: 1 }])
      assert.match(K.keyItemCommandViolation({ 角色: { 背包: { 物品: items } } }, cmd) || '', /重要道具/, JSON.stringify(cmd));
  }
  assert.equal(K.keyItemCommandViolation({ 角色: { 背包: { 物品: [other] } } }, { action: 'set', key: '角色.背包.物品.length', value: 0 }), null);
  const save = makeSave();
  save.角色.背包.物品 = [structuredClone(other), keyEntry()];
  runtimeOf(save).modId = 'lyl.xiaoyingzhou_blacksea_trap';
  const r = await pipeline.validateModelCommandPipeline([{ action: 'add', key: '角色.背包.物品.length', value: -1 }], save);
  assert.equal(r.validCommands.length, 0);
  // 普通物品存在一个以信物 id 开头、自带点号的独立键上：删它、改它都不该被当成碰信物
  const oddKey = `${KEY}.x`;
  const bag = { 角色: { 背包: { 物品: { [oddKey]: structuredClone(other) } } } };
  assert.equal(K.keyItemCommandViolation(bag, { action: 'delete', key: `角色.背包.物品["${oddKey}"]` }), null);
  assert.equal(K.keyItemCommandViolation(bag, { action: 'set', key: `角色.背包.物品["${oddKey}"].数量`, value: 0 }), null);
  assert.match(K.keyItemCommandViolation(bag, { action: 'set', key: `角色.背包.物品["${oddKey}"].物品ID`, value: KEY }) || '', /重要道具/, '往普通条目里写信物 id 仍拒');
  assert.match(K.keyItemCommandViolation(bag, { action: 'set', key: `角色.背包.物品["${KEY}"].数量`, value: 1 }) || '', /重要道具/, '真正的信物键仍拒');
});

test('Codex 三轮：规范键上即使是别的物品（数量 0 的占位）也不许模型写；AI 修档链（按 . 切）不放行加引号的独立点号键', async () => {
  const squat = { 角色: { 背包: { 物品: { [KEY]: { 物品ID: 'lcq.item.np006', 数量: 0 } } } } };
  for (const cmd of [{ action: 'set', key: `${QUOTED}.数量`, value: 1 }, { action: 'add', key: `${QUOTED}.数量`, value: 1 }, { action: 'delete', key: QUOTED }])
    assert.match(K.keyItemCommandViolation(squat, cmd) || '', /重要道具/, JSON.stringify(cmd));
  const save = makeSave({ items: { [KEY]: { 物品ID: 'lcq.item.np006', 名称: '别的东西', 类型: '其他', 数量: 0, 描述: '' } } });
  runtimeOf(save).modId = 'lyl.xiaoyingzhou_blacksea_trap';
  const r = await pipeline.validateModelCommandPipeline([{ action: 'set', key: `${QUOTED}.数量`, value: 1 }], save);
  assert.equal(r.validCommands.length, 0);
  const oddKey = `${KEY}.x`;
  const bag = { 角色: { 背包: { 物品: { [oddKey]: { 物品ID: 'lcq.item.np006', 数量: 3 } } } } };
  const cmd = { action: 'set', key: `角色.背包.物品["${oddKey}"].数量`, value: 0 };
  assert.equal(K.keyItemCommandViolation(bag, cmd), null, '模型执行器认得这个键');
  assert.match(K.keyItemCommandViolation(bag, cmd, { dotSplitExecutor: true }) || '', /重要道具/, '修档执行器按 . 切，认不出，按前缀拒');
});
