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

test('读档补发：已私定旧档补发一件并写回执；没私定不发；已有的不重发；有回执但已不在背包也不重发；再读一次不变', () => {
  const save = trapSave({ vow: true, wudu: false });
  assert.deepEqual(repairs.repairKeyItemGrants(save), { granted: 1, contracts: 0 });
  const rt = runtimeOf(save);
  assert.equal(save.角色.背包.物品[KEY].数量, 1);
  assert.equal(save.角色.背包.物品[KEY].名称, '云纹素帕');
  assert.deepEqual(rt.inventoryTransferReceipts.map(r => [r.transferId, r.itemId, r.sourceEventId, r.actionId]), [[`${VOW}.inventory.yunwen_handkerchief`, KEY, VOW, 'visit_yun_ruyao_before_jiangzhou']]);
  const snapshot = structuredClone(save);
  assert.deepEqual(repairs.repairKeyItemGrants(save), { granted: 0, contracts: 0 });
  assert.deepEqual(save, snapshot, '再读一次不变');

  const none = trapSave({ vow: false, wudu: false });
  assert.deepEqual(repairs.repairKeyItemGrants(none), { granted: 0, contracts: 0 });
  assert.deepEqual(none.角色.背包.物品, {});

  const held = trapSave({ vow: true, wudu: false });
  held.角色.背包.物品[KEY] = { 物品ID: KEY, 名称: '云纹素帕', 数量: 1 };
  assert.equal(repairs.repairKeyItemGrants(held).granted, 0);
  assert.equal(held.角色.背包.物品[KEY].数量, 1);

  const receipted = trapSave({ vow: true, wudu: false });
  runtimeOf(receipted).inventoryTransferReceipts = [{ transferId: 'x', itemId: KEY, itemName: '云纹素帕', quantity: 1, sourceEventId: VOW, actionId: 'a', outcome: 'success', settledAtTurn: 1 }];
  assert.equal(repairs.repairKeyItemGrants(receipted).granted, 0);
  assert.equal(receipted.角色.背包.物品[KEY], undefined);
});

test('烘焙旧合同：停在 09 关、私定还没做、存档动作缺发放 → 读档补上内置关的 outcomeEffects；已有尝试的不动；幂等', () => {
  const baked = structuredClone(stage09.scenario.events);
  delete baked.find(e => e.id === VOW).playerCompletionContract.actions[0].outcomeEffects;
  const save = { 角色: { 背包: { 物品: {} } }, 世界: { 状态: { 剧本模组: { modId: VOW_STAGE, events: baked, chronicle: [], completedEventIds: [], flags: {} } } } };
  assert.deepEqual(repairs.repairKeyItemGrants(save), { granted: 0, contracts: 1 });
  const action = runtimeOf(save).events.find(e => e.id === VOW).playerCompletionContract.actions[0];
  assert.equal(action.outcomeEffects.success.inventoryTransfers[0].itemId, KEY);
  assert.deepEqual(repairs.repairKeyItemGrants(save), { granted: 0, contracts: 0 });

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
