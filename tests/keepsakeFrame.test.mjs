// V4 云如瑶定情信物（用户 2026-12-29 定案，规则库 R-009、R-091）：
// 寒夜私定发「云纹素帕」（重要道具）；旧档读档补发；人物卡可见状态「舞都重逢」；宋线剑玉姬嫁祸两拍的变体改读看得见的东西（持有信物、人物卡状态），
// 三种分支的判定逻辑和文字不变，只换读取载体——下面用三种档逐一对照新旧条件选中的变体。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { makeSave, runtimeOf } from './freeActionFixture.mjs';
import { loadTs } from './loadTs.mjs';

const repairs = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const view = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const ledger = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const cards = await loadTs('../src/modules/scenarioMods/characterCardStates.ts');
const rules = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const npcCard = await loadTs('../src/modules/scenarioMods/npcCardLayer.ts');
const keyItems = await loadTs('../src/modules/scenarioMods/keyItems.ts');
const itemProvenance = await loadTs('../src/modules/scenarioMods/itemProvenance.ts');
const json = p => JSON.parse(readFileSync(new URL('../' + p, import.meta.url), 'utf8'));

const KEY = 'lcq.item.yunwen_handkerchief';
const YUN = 'liuchao.character.yun_ru_yao';
const STATE = 'liuchao.cardstate.yun_ru_yao_wudu_reunion';
const VOW_STAGE = 'lcq.stage_09_trade_and_escape', VOW = 'lcq.event.yun_ruyao_private_vow';
const WUDU_STAGE = 'lyl.taiquan_afterfall', WUDU = 'lyl.event.han_wudu_bingsi';
const TRAP_STAGE = 'lyl.xiaoyingzhou_blacksea_trap';
const stage09 = json(`src/modules/scenarioMods/builtins/data/${VOW_STAGE}.json`);
const trap = json(`src/modules/scenarioMods/builtins/data/${TRAP_STAGE}.json`);
const FRAME_EVENTS = ['lyl.event.xiaoyingzhou_blacksea_trap_09_beat', 'lyl.event.song_ruyao_frame'];

const chron = (stageId, eventId, sequence) => ({ id: `chronicle.${stageId}.${eventId}`, type: 'event', stageId, sequence, title: eventId });
/** 停在宋线小瀛洲关的档：vow / wudu 决定编年史里有没有私定、舞都饼肆。 */
function trapSave({ vow, wudu }) {
  const chronicle = [];
  if (vow) chronicle.push(chron(VOW_STAGE, VOW, 1));
  if (wudu) chronicle.push(chron(WUDU_STAGE, WUDU, 2));
  return {
    角色: { 背包: { 物品: {} } },
    世界: { 状态: { 剧本模组: { modId: TRAP_STAGE, events: structuredClone(trap.scenario.events), chronicle, completedEventIds: [], flags: {}, worldTurn: 9 } } },
  };
}
/** 旧条件：把新读取载体换回原来的隐藏完成记录（本次改动的逆映射）。 */
const OLD_PATH = { [`item.${KEY}.held`]: `done.${VOW}`, [`cardState.${STATE}`]: `done.${WUDU}` };
const withOldConditions = event => ({ ...event, narrativeVariants: event.narrativeVariants.map(v => ({ ...v, when: v.when.map(c => ({ ...c, path: OLD_PATH[c.path] || c.path })) })) });
const FIELDS = ['name', 'description', 'axisBeat', 'objective'];
const textOf = obj => Object.fromEntries(FIELDS.map(k => [k, obj[k]]));
const resolved = (event, save) => { const rt = runtimeOf(save); return textOf(view.resolveScenarioEventNarrative(event, rt.flags, undefined, rt, save)); };

test('发放：寒夜私定唯一动作 success 时按 inventoryTransfers 发云纹素帕（有回执），本关内容引用了它', () => {
  const event = stage09.scenario.events.find(e => e.id === VOW);
  const action = event.playerCompletionContract.actions[0];
  assert.equal(action.id, 'visit_yun_ruyao_before_jiangzhou');
  assert.deepEqual(action.outcomeEffects.success.inventoryTransfers, [{ transferId: `${VOW}.inventory.yunwen_handkerchief`, itemId: KEY, quantity: 1 }]);
  assert.ok(stage09.content.items.some(ref => ref.id === KEY));
  assert.equal(event.critical, false);
});

test('嫁祸两拍：条件只换读取载体（item.<信物>.held / cardState.<舞都重逢>），operator、value、顺序与文字不变；不再读隐藏完成记录', () => {
  for (const id of FRAME_EVENTS) {
    const event = trap.scenario.events.find(e => e.id === id);
    const paths = event.narrativeVariants.flatMap(v => v.when.map(c => c.path));
    assert.ok(!paths.some(p => p === `done.${VOW}` || p === `done.${WUDU}`), id);
  }
  const frame = trap.scenario.events.find(e => e.id === 'lyl.event.song_ruyao_frame');
  assert.deepEqual(frame.narrativeVariants.map(v => v.when), [
    [{ path: `cardState.${STATE}`, operator: 'eq', value: true }],
    [{ path: `item.${KEY}.held`, operator: 'eq', value: true }, { path: `cardState.${STATE}`, operator: 'eq', value: false }],
    [],
  ]);
  const overlay = json(`mod-kit/canon-authority-overlays/${TRAP_STAGE}.json`);
  assert.ok(!JSON.stringify(overlay).includes(`done.${VOW}`) && !JSON.stringify(overlay).includes(`done.${WUDU}`), '覆盖层同步');
});

test('三种档新旧条件对照：(1) 私定、未到舞都（读档补发之后）→②；(2) 私定、舞都已完成 →①；(3) 没私定 →③；另加没私定但舞都完成 →①', () => {
  const cases = [
    { name: '(1)', vow: true, wudu: false, frame: 1, beat09: 0 },
    { name: '(2)', vow: true, wudu: true, frame: 0, beat09: 1 },
    { name: '(3)', vow: false, wudu: false, frame: 2, beat09: 1 },
    { name: '(3b)', vow: false, wudu: true, frame: 0, beat09: 1 },
  ];
  for (const c of cases) {
    const save = trapSave(c);
    repairs.repairKeyItemGrants(save);
    assert.equal(!!save.角色.背包.物品[KEY], c.vow, `${c.name} 补发与否`);
    for (const [id, expected] of [['lyl.event.song_ruyao_frame', c.frame], ['lyl.event.xiaoyingzhou_blacksea_trap_09_beat', c.beat09]]) {
      const event = runtimeOf(save).events.find(e => e.id === id);
      const want = textOf(event.narrativeVariants[expected]);
      assert.deepEqual(resolved(event, save), want, `${c.name} ${id} 新条件`);
      assert.deepEqual(resolved(withOldConditions(event), save), want, `${c.name} ${id} 旧条件`);
    }
  }
});

const R0 = { granted: 0, restored: 0, contracts: 0, definitions: 0, moved: 0 };
test('读档补发：已私定旧档补发一件并写回执；没私定不发；已有的不重发；有回执但已不在背包 → 只放回实例、不新写回执；再读一次不变', () => {
  const save = trapSave({ vow: true, wudu: false });
  assert.deepEqual(repairs.repairKeyItemGrants(save), { ...R0, granted: 1 });
  const rt = runtimeOf(save);
  assert.equal(save.角色.背包.物品[KEY].数量, 1);
  assert.equal(save.角色.背包.物品[KEY].名称, '云纹素帕');
  assert.deepEqual(rt.inventoryTransferReceipts.map(r => [r.transferId, r.itemId, r.sourceEventId, r.actionId]), [[`${VOW}.inventory.yunwen_handkerchief`, KEY, VOW, 'visit_yun_ruyao_before_jiangzhou']]);
  const snapshot = structuredClone(save);
  assert.deepEqual(repairs.repairKeyItemGrants(save), R0);
  assert.deepEqual(save, snapshot, '再读一次不变');

  const none = trapSave({ vow: false, wudu: false });
  assert.deepEqual(repairs.repairKeyItemGrants(none), R0);
  assert.deepEqual(none.角色.背包.物品, {});

  const held = trapSave({ vow: true, wudu: false });
  held.角色.背包.物品[KEY] = { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 };
  assert.equal(repairs.repairKeyItemGrants(held).granted, 0);
  assert.equal(held.角色.背包.物品[KEY].数量, 1);

  const receipted = trapSave({ vow: true, wudu: false });
  const receipt = { transferId: 'x', itemId: KEY, itemName: '云纹素帕', quantity: 1, sourceEventId: VOW, actionId: 'a', outcome: 'success', settledAtTurn: 1 };
  runtimeOf(receipted).inventoryTransferReceipts = [structuredClone(receipt)];
  assert.deepEqual(repairs.repairKeyItemGrants(receipted), { ...R0, restored: 1 });
  assert.equal(receipted.角色.背包.物品[KEY].数量, 1);
  assert.equal(receipted.角色.背包.物品[KEY].物品ID, KEY);
  assert.deepEqual(runtimeOf(receipted).inventoryTransferReceipts, [receipt], '回执原样，不新写');
  const again = structuredClone(receipted);
  assert.deepEqual(repairs.repairKeyItemGrants(receipted), R0);
  assert.deepEqual(receipted, again, '再读一次不变');

  // 场外结算／missed 的拍不算完成（口径同旧 done.*）：不补也不放回
  for (const mark of [{ offscreenResolvedEventIds: [VOW] }, { missedEventIds: [VOW] }]) {
    const off = trapSave({ vow: false, wudu: false });
    Object.assign(runtimeOf(off), mark, { inventoryTransferReceipts: [structuredClone(receipt)] });
    assert.deepEqual(repairs.repairKeyItemGrants(off), R0, JSON.stringify(mark));
    assert.deepEqual(off.角色.背包.物品, {});
  }
});

test('P0-1 数组形背包：六件物品的数组背包读档补发后七件都在，数量等字段原样；非对象元素丢弃', () => {
  const save = trapSave({ vow: true, wudu: false });
  const six = [1, 2, 3, 4, 5].map(i => ({ 物品ID: `test.item.${i}`, 名称: `物${i}`, 数量: i + 1, 描述: `d${i}` }));
  six.push({ 名称: '无 id 旧物', 数量: 7 });
  save.角色.背包.物品 = [...six, null, 'junk'];
  assert.equal(repairs.repairKeyItemGrants(save).granted, 1);
  const bag = save.角色.背包.物品;
  assert.equal(Array.isArray(bag), false);
  assert.equal(Object.keys(bag).length, 7);
  for (const item of six) assert.deepEqual(Object.values(bag).find(row => row.名称 === item.名称), item);
  assert.deepEqual(bag.legacy_5, six[5], '没有 物品ID 的用 legacy_<下标>');
  assert.equal(bag[KEY].数量, 1);
});

test('P1-4 持有判据一致：{[id]:item}、[item]、{alias:item} 三种形状读档后人物卡、heldKeyItems、item.*.held 三处一致；别名与规范键并存数量取较大、不相加', () => {
  const shapes = {
    '{[id]:item}': () => ({ [KEY]: { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 }, other: { 物品ID: 'other', 数量: 2 } }),
    '[item]': () => [{ 物品ID: 'other', 数量: 2 }, { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 }],
    '{alias:item}': () => ({ 素帕: { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 }, other: { 物品ID: 'other', 数量: 2 } }),
  };
  for (const [shape, items] of Object.entries(shapes)) {
    const save = trapSave({ vow: true, wudu: false });
    save.角色.背包.物品 = items();
    repairs.repairKeyItemGrants(save);
    const bag = save.角色.背包.物品;
    assert.deepEqual(Object.keys(bag).sort(), [KEY, 'other'].sort(), shape);
    assert.equal(bag.other.数量, 2, `${shape} 别的条目不动`);
    assert.deepEqual(cards.characterCardExtras(save, YUN).keepsakes, ['云纹素帕'], `${shape} 人物卡`);
    assert.deepEqual(keyItems.heldKeyItems(save).map(row => [row.key, row.itemId, row.quantity]), [[KEY, KEY, 1]], `${shape} heldKeyItems`);
    assert.equal(itemProvenance.itemHeldNow(save, KEY), true, `${shape} item.*.held`);
    assert.equal(runtimeOf(save).inventoryTransferReceipts?.length || 0, 0, `${shape} 已持有不补发`);
  }
  const both = trapSave({ vow: true, wudu: false });
  both.角色.背包.物品 = { [KEY]: { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 }, 素帕: { 物品ID: KEY, 名称: '云纹素帕', 数量: 2 } };
  assert.equal(repairs.repairKeyItemGrants(both).moved, 1);
  assert.deepEqual(both.角色.背包.物品, { [KEY]: { 物品ID: KEY, 名称: '云纹素帕', 数量: 2 } });
  assert.equal(repairs.repairKeyItemGrants(both).moved, 0, '幂等');
});

test('P2-3 发放拍识别：带 skipWhen、带场外结算的拍不当来源；补合同只追加缺的那条转移，旧动作别的 outcomeEffects 保留', () => {
  const base = structuredClone(stage09);
  const sources = stages => keyItems.keyItemGrantSources(stages).map(row => row.eventId);
  assert.deepEqual(sources([base]), [VOW]);
  const skip = structuredClone(base); skip.scenario.events.find(e => e.id === VOW).skipWhen = [{ path: 'flags.x', operator: 'eq', value: true }];
  assert.deepEqual(sources([skip]), []);
  const off = structuredClone(base); off.scenario.events.find(e => e.id === VOW).offscreenResolution = { outcome: 'success', summary: 'x' };
  assert.deepEqual(sources([off]), []);

  const baked = structuredClone(stage09.scenario.events);
  const other = { transferId: 'other.transfer', itemId: 'lcq.item.np006', quantity: 1 };
  baked.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects = { success: { inventoryTransfers: [other], note: 'keep' }, failure: { foo: 1 } };
  const save = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: { modId: VOW_STAGE, events: baked, chronicle: [], completedEventIds: [], flags: {}, canon: { items: [] } } } } };
  assert.deepEqual(repairs.repairKeyItemGrants(save), { ...R0, contracts: 1, definitions: 1 });
  const effects = runtimeOf(save).events.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects;
  assert.deepEqual(effects, { success: { inventoryTransfers: [other, { transferId: `${VOW}.inventory.yunwen_handkerchief`, itemId: KEY, quantity: 1 }], note: 'keep' }, failure: { foo: 1 } });
});

test('P2-1 已停在宋线小瀛洲关的旧档：嫁祸、放生池两拍烘焙的旧 done.* 条件按对照表精确换成新载体，补 playerVisibleHint；文字不动；地图暂存运行时同样处理；幂等', () => {
  const OLD = { [`item.${KEY}.held`]: `done.${VOW}`, [`cardState.${STATE}`]: `done.${WUDU}` };
  const legacyEvents = () => structuredClone(trap.scenario.events).map(event => FRAME_EVENTS.includes(event.id)
    ? { ...event, narrativeVariants: event.narrativeVariants.map(({ playerVisibleHint, ...v }) => ({ ...v, when: v.when.map(c => ({ ...c, path: OLD[c.path] || c.path })) })) }
    : event);
  const save = trapSave({ vow: true, wudu: false });
  runtimeOf(save).events = legacyEvents();
  save.系统 = { 扩展: { mapEntryResume: { runtime: { modId: TRAP_STAGE, events: legacyEvents() } } } };
  // 作者改过的写法（不在对照表）不动
  const tampered = runtimeOf(save).events.find(e => e.id === 'lyl.event.song_ruyao_frame');
  tampered.narrativeVariants[0].when[0].value = 'odd';
  assert.equal(repairs.repairLegacyVariantConditions(save), 2 + 3, "本档 3 个带条件的变体去掉改过的 1 个，暂存 3 个");
  for (const rt of [runtimeOf(save), save.系统.扩展.mapEntryResume.runtime]) {
    for (const id of FRAME_EVENTS) {
      const now = trap.scenario.events.find(e => e.id === id);
      const saved = rt.events.find(e => e.id === id);
      saved.narrativeVariants.forEach((v, i) => {
        if (rt === runtimeOf(save) && v === tampered.narrativeVariants[0]) {
          assert.deepEqual(v.when, [{ path: `done.${WUDU}`, operator: 'eq', value: 'odd' }], '对不上的不动');
          return;
        }
        assert.deepEqual(v, now.narrativeVariants[i], `${id}#${i}`);
      });
    }
  }
  const snapshot = structuredClone(save);
  assert.equal(repairs.repairLegacyVariantConditions(save), 0);
  assert.deepEqual(save, snapshot, '幂等');
  assert.match(readFileSync(new URL('../src/modules/scenarioMods/loadRepairs.ts', import.meta.url), 'utf8'), /\n  repairLegacyVariantConditions\(save\);\n/, 'applyLoadRepairs 接上了');
});

test('烘焙旧合同：停在 09 关、私定还没做、存档动作缺发放 → 读档补上内置关的 outcomeEffects；已有尝试的不动；幂等', () => {
  const baked = structuredClone(stage09.scenario.events);
  delete baked.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects;
  const save = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: { modId: VOW_STAGE, events: baked, chronicle: [], completedEventIds: [], flags: {} } } } };
  assert.deepEqual(repairs.repairKeyItemGrants(save), { ...R0, contracts: 1, definitions: 1 });
  assert.equal(runtimeOf(save).canon.items.filter(item => item.id === KEY).length, 1, '物品定义补进 canon.items');
  const action = runtimeOf(save).events.find(e => e.id === VOW).playerCompletionContract.actions[0];
  assert.equal(action.outcomeEffects.success.inventoryTransfers[0].itemId, KEY);
  assert.deepEqual(repairs.repairKeyItemGrants(save), R0);

  // 地图支线暂存的出发关：同样补合同与物品定义，不在那里补实例
  const paused = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: { modId: 'some.other.stage', events: [], chronicle: [], completedEventIds: [], flags: {} } } },
    系统: { 扩展: { mapEntryResume: { runtime: { modId: VOW_STAGE, events: structuredClone(baked), chronicle: [], completedEventIds: [], flags: {}, canon: { items: [] } } } } } };
  delete paused.系统.扩展.mapEntryResume.runtime.events.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects;
  assert.deepEqual(repairs.repairKeyItemGrants(paused), { ...R0, contracts: 1, definitions: 1 });
  assert.equal(paused.系统.扩展.mapEntryResume.runtime.canon.items[0].id, KEY);
  assert.deepEqual(paused.角色.背包.物品, {});

  const tried = structuredClone(save);
  delete runtimeOf(tried).events.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects;
  runtimeOf(tried).eventActionStates = { [VOW]: { attemptCount: 1 } };
  assert.equal(repairs.repairKeyItemGrants(tried).contracts, 0);
  assert.match(readFileSync(new URL('../src/modules/scenarioMods/loadRepairs.ts', import.meta.url), 'utf8'), /\n  repairKeyItemGrants\(save\);\n/, 'applyLoadRepairs 接上了');
});

test('人物卡可见状态：规则表 characterCardStates 一条（云如瑶「舞都重逢」← 舞都饼肆）；校验 characterId / eventId / 重复 id', () => {
  assert.deepEqual(rules.playerLedgerRules().characterCardStates, [{ id: STATE, characterId: YUN, label: '舞都重逢', eventId: WUDU }]);
  const base = rules.playerLedgerRules();
  const bad = states => rules.validatePlayerLedgerRules({ ...base, characterCardStates: states });
  assert.deepEqual(bad(base.characterCardStates), []);
  assert.ok(bad([{ ...base.characterCardStates[0], characterId: 'no.such' }]).some(e => e.includes('characterId 未知')));
  assert.ok(bad([{ ...base.characterCardStates[0], eventId: 'no.such' }]).some(e => e.includes('eventId 未知')));
  assert.ok(bad([base.characterCardStates[0], base.characterCardStates[0]]).some(e => e.includes('id 重复')));
  assert.ok(bad([{ ...base.characterCardStates[0], label: '' }]).some(e => e.includes('缺 label')));
});

test('账本条件 cardState.<id>：由编年史现算，只收 eq / neq；未知 id 形状不对', () => {
  const rt = runtimeOf(trapSave({ vow: false, wudu: true }));
  const cond = (operator, value, path = `cardState.${STATE}`) => ledger.evaluateLedgerCondition({ path, operator, value }, rt);
  assert.equal(cond('eq', true), true);
  assert.equal(cond('neq', true), false);
  assert.equal(cond('exists', undefined), false);
  assert.equal(ledger.evaluateLedgerCondition({ path: `cardState.${STATE}`, operator: 'eq', value: false }, runtimeOf(trapSave({ vow: false, wudu: false }))), true);
  assert.equal(ledger.parseLedgerPath('cardState.no.such').invalid, true);
  assert.equal(cond('eq', true, 'cardState.no.such'), false);
});

test('人物卡取数：状态按编年史、所持信物按背包现有且 keepsakeOf 指向此人；没有就空（整行不显示）；两处界面接上', () => {
  const save = trapSave({ vow: true, wudu: true });
  assert.deepEqual(cards.characterCardExtras(save, YUN), { states: ['舞都重逢'], keepsakes: [] }, '补发之前背包里还没有');
  repairs.repairKeyItemGrants(save);
  assert.deepEqual(cards.characterCardExtras(save, YUN), { states: ['舞都重逢'], keepsakes: ['云纹素帕'] });
  assert.deepEqual(cards.characterCardExtras(save, 'liuchao.character.cheng_zongyang'), { states: [], keepsakes: [] });
  assert.deepEqual(cards.characterCardExtras(trapSave({ vow: false, wudu: false }), YUN), { states: [], keepsakes: [] });
  const panel = readFileSync(new URL('../src/components/dashboard/RelationshipNetworkPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /v-if="selectedCardExtras\.states\.length"[\s\S]{0,120}>状态</);
  assert.match(panel, /v-if="selectedCardExtras\.keepsakes\.length"[\s\S]{0,120}>所持信物</);
});

test('发给模型的角色卡：有状态或信物时多一行，没有就不加', () => {
  const save = makeSave({});
  const rt = runtimeOf(save);
  rt.canon.characters.push({ id: YUN, name: '云如瑶', profile: {} });
  const before = npcCard.readNpcCard(save, YUN)?.card || [];
  assert.ok(!before.some(line => line.includes('所持信物') || line.startsWith('状态：')));
  rt.chronicle = [...(rt.chronicle || []), chron(WUDU_STAGE, WUDU, 999)];
  save.角色.背包.物品[KEY] = { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 };
  const after = npcCard.readNpcCard(save, YUN).card;
  assert.deepEqual(after.filter(line => !before.includes(line)), ['状态：舞都重逢；所持信物（在主角身上）：云纹素帕']);
});

test('规范键被别的物品占着（Codex 二轮 P1-A）：异物无损挪回自己的键，信物数量不混进去；没私定的档不会因此被读成持有，分支仍是③', () => {
  const foreign = () => ({ 物品ID: 'lcq.item.np006', 名称: '别的东西', 数量: 3 });
  const hanky = n => ({ 物品ID: KEY, 名称: '云纹素帕', 数量: n });
  // 已私定：别名键上有真信物（数量 9），规范键被异物占着
  const vowed = trapSave({ vow: true, wudu: false });
  vowed.角色.背包.物品 = { [KEY]: foreign(), alias: hanky(9) };
  repairs.repairKeyItemGrants(vowed);
  assert.deepEqual(vowed.角色.背包.物品, { 'lcq.item.np006': foreign(), [KEY]: hanky(9) });
  assert.equal(itemProvenance.itemHeldNow(vowed, KEY), true);
  assert.deepEqual(keyItems.heldKeyItems(vowed).map(row => row.itemId), [KEY]);
  assert.equal(runtimeOf(vowed).inventoryTransferReceipts?.length || 0, 0, '真信物在，不补发');
  // 已私定、无回执、没有真信物：异物挪走后照常补发一件
  const lost = trapSave({ vow: true, wudu: false });
  lost.角色.背包.物品 = { [KEY]: foreign() };
  assert.equal(repairs.repairKeyItemGrants(lost).granted, 1);
  assert.equal(lost.角色.背包.物品['lcq.item.np006'].数量, 3);
  assert.equal(lost.角色.背包.物品[KEY].物品ID, KEY);
  assert.equal(lost.角色.背包.物品[KEY].数量, 1);
  // 已私定、有回执：放回实例，不新写回执
  const receipted = trapSave({ vow: true, wudu: false });
  receipted.角色.背包.物品 = { [KEY]: foreign() };
  runtimeOf(receipted).inventoryTransferReceipts = [{ transferId: 'x', itemId: KEY, quantity: 1 }];
  assert.equal(repairs.repairKeyItemGrants(receipted).restored, 1);
  assert.equal(receipted.角色.背包.物品[KEY].物品ID, KEY);
  assert.equal(runtimeOf(receipted).inventoryTransferReceipts.length, 1);
  // 异物自己的键也被占：用备用键，两件都留着
  const crowded = trapSave({ vow: true, wudu: false });
  crowded.角色.背包.物品 = { [KEY]: foreign(), 'lcq.item.np006': { 物品ID: 'lcq.item.np006', 数量: 1 }, alias: hanky(1) };
  repairs.repairKeyItemGrants(crowded);
  assert.deepEqual(Object.keys(crowded.角色.背包.物品).sort(), [KEY, 'lcq.item.np006', 'legacy_lcq.item.np006'].sort());
  assert.equal(crowded.角色.背包.物品['legacy_lcq.item.np006'].数量, 3);
  // 没私定：异物占着规范键 → 挪走，不算持有，嫁祸拍与空背包的档同一分支（③）
  const never = trapSave({ vow: false, wudu: false });
  never.角色.背包.物品 = { [KEY]: foreign() };
  repairs.repairKeyItemGrants(never);
  assert.equal(itemProvenance.itemHeldNow(never, KEY), false);
  assert.equal(never.角色.背包.物品[KEY], undefined);
  const frame = trap.scenario.events.find(event => event.id === 'lyl.event.song_ruyao_frame');
  assert.deepEqual(resolved(frame, never), resolved(frame, trapSave({ vow: false, wudu: false })));
  assert.notDeepEqual(resolved(frame, never), resolved(frame, vowed));
});

test('异常旧合同（Codex 二轮 P2-B）：存档动作的 inventoryTransfers 不是数组 → 不抛错，原数据留着，不补', () => {
  const save = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: { modId: VOW_STAGE, events: structuredClone(stage09.scenario.events), chronicle: [], completedEventIds: [], flags: {}, worldTurn: 1 } } } };
  const action = runtimeOf(save).events.find(event => event.id === VOW).playerCompletionContract.actions[0];
  action.outcomeEffects = { success: { inventoryTransfers: {} } };
  assert.equal(repairs.repairKeyItemGrants(save).contracts, 0);
  assert.deepEqual(action.outcomeEffects.success.inventoryTransfers, {});
});

test('规范键占位的边角（Codex 三轮）：异物 物品ID 不是字符串也先挪到备用键，不吞真信物；装备槽引用跟着条目换键', () => {
  const save = trapSave({ vow: true, wudu: false });
  save.角色.背包.物品 = { [KEY]: { 物品ID: 123, 数量: 3 }, alias: { 物品ID: KEY, 名称: '云纹素帕', 数量: 9 } };
  repairs.repairKeyItemGrants(save);
  assert.deepEqual(save.角色.背包.物品, { [`legacy_${KEY}`]: { 物品ID: 123, 数量: 3 }, [KEY]: { 物品ID: KEY, 名称: '云纹素帕', 数量: 9 } });
  assert.deepEqual(keyItems.heldKeyItems(save).map(row => [row.itemId, row.quantity]), [[KEY, 9]]);
  const never = trapSave({ vow: false, wudu: false });
  never.角色.背包.物品 = { [KEY]: { 物品ID: 123, 数量: 0 } };
  repairs.repairKeyItemGrants(never);
  assert.equal(never.角色.背包.物品[KEY], undefined);
  assert.equal(itemProvenance.itemHeldNow(never, KEY), false);
  // 装备槽：异物（已装备的佩剑）占着规范键，装备1 指着它
  const sword = () => ({ 物品ID: 'lcq.item.np006', 名称: '佩剑', 数量: 1, 已装备: true });
  const unvowed = trapSave({ vow: false, wudu: false });
  unvowed.角色.背包.物品 = { [KEY]: sword() };
  unvowed.角色.装备 = { 装备1: KEY, 装备2: null };
  repairs.repairKeyItemGrants(unvowed);
  assert.deepEqual(unvowed.角色.装备, { 装备1: 'lcq.item.np006', 装备2: null });
  const vowed = trapSave({ vow: true, wudu: false });
  vowed.角色.背包.物品 = { [KEY]: sword(), 'lcq.item.np006': { 物品ID: 'lcq.item.np006', 数量: 1 } };
  vowed.角色.装备 = { 装备1: KEY };
  repairs.repairKeyItemGrants(vowed);
  assert.equal(vowed.角色.装备.装备1, 'legacy_lcq.item.np006', '撞键用备用键时也跟着改');
  assert.equal(vowed.角色.背包.物品['legacy_lcq.item.np006'].名称, '佩剑');
  assert.equal(vowed.角色.背包.物品[KEY].物品ID, KEY, '补发的素帕在规范键上');
});
