// V4 返修（Codex 复核 P1-1，2026-12-30）：停在晋第 9 关、私定还没做、存档里烘焙的是旧事件定义（私定动作没有发放）、本关 canon.items 没有素帕的旧档，
// 读档修补（applyLoadRepairs）之后不再读档、直接完成私定 → 当场 1 件 1 回执 → 沿主链走到宋线嫁祸拍，选中②原著版。
// 全部走引擎真实入口（正式新档 + mainlineWalker 的 step、getCurrentStoryExplorationActions + recordStoryEventStructuredAction），同 ruyaoFrame.test.mjs。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const repairs = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');

const KEY = 'lcq.item.yunwen_handkerchief';
const VOW = 'lcq.event.yun_ruyao_private_vow';
const FAINTS = 'lcq.event.s09_02_yun_ruyao_faints';
const FRAME = 'lyl.event.song_ruyao_frame';
const SONG_STAGE = 'lyl.xiaoyingzhou_blacksea_trap';
const done = save => L.orderedDoneEventIds(rt(save));
const focusId = save => R.getScenarioFocusEvent(rt(save))?.id;
const vowAction = save => rt(save).events.find(e => e.id === VOW).playerCompletionContract.actions[0];

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const walk = (save, stop, from = 0) => { let n = from; for (; !stop(save); n++) { assert.ok(n < from + 6000, '走链步数超限'); save = step(save, mods, n).save; } return { save, n }; };
  let { save, n } = walk(formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01')), s => done(s).includes(FAINTS));
  // 造旧档：私定动作退回旧定义（基线 58b277d0 的这一拍＝现值去掉 outcomeEffects），本关 canon.items 去掉素帕
  delete vowAction(save).outcomeEffects;
  rt(save).canon.items = rt(save).canon.items.filter(item => item.id !== KEY);
  const legacy = structuredClone(save);
  repairs.applyLoadRepairs(save);
  const repaired = structuredClone(save);
  const [offer] = R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === VOW);
  assert.ok(offer, '昏厥之后出私定这一拍');
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, offer);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  save = R.advanceScenarioRuntime(save).saveData;
  const afterVow = structuredClone(save);
  ({ save } = walk(save, s => focusId(s) === FRAME, n + 10000));
  return { mods, legacy, repaired, afterVow, atFrame: save };
});

test('旧档形状：私定动作没有发放、canon.items 没有素帕；读档修补后两样都补上（只追加缺的那条转移）', () => {
  assert.equal(vowAction(W.legacy).outcomeEffects, undefined);
  assert.ok(!rt(W.legacy).canon.items.some(item => item.id === KEY));
  assert.deepEqual(vowAction(W.repaired).outcomeEffects, { success: { inventoryTransfers: [{ transferId: `${VOW}.inventory.yunwen_handkerchief`, itemId: KEY, quantity: 1 }] } });
  assert.equal(rt(W.repaired).canon.items.filter(item => item.id === KEY).length, 1);
});

test('不再读档直接完成私定：当场 1 件、1 条回执', () => {
  assert.equal(W.afterVow.角色.背包.物品[KEY]?.数量, 1);
  assert.equal(rt(W.afterVow).inventoryTransferReceipts.filter(r => r.itemId === KEY).length, 1);
});

test('推进到宋线嫁祸拍：选中②原著版', () => {
  const state = rt(W.atFrame);
  assert.equal(state.modId, SONG_STAGE);
  const event = state.events.find(e => e.id === FRAME);
  const text = V.resolveScenarioEventNarrative(event, state.flags, state.divergences, state, W.atFrame).description;
  // ② 原著版：借小产嫁祸萧遥逸；③ 甲版是账目嫁祸主角（同 ruyaoFrame.test.mjs 的判别；殇侯按称呼投影显示，不逐字比）
  assert.match(text, /小侯爷/);
  assert.match(text, /萧遥逸/);
  assert.doesNotMatch(text, /账目/);
  assert.equal(W.atFrame.角色.背包.物品[KEY]?.数量, 1);
});

test('寒夜私定实得的云纹素帕：四种用物行动在票校验、准备和结算都拒绝交出，使用专用台词', async () => {
  const { freeActionRosterOf, validateFreeActionTickets } = await loadTs('../src/modules/scenarioMods/freeAction/ticket.ts');
  const { prepareFreeAction } = await loadTs('../src/modules/scenarioMods/freeAction/plan.ts');
  const { settleFreeAction } = await loadTs('../src/modules/scenarioMods/freeAction/settle.ts');
  const { renderReceipts } = await loadTs('../src/modules/scenarioMods/freeAction/facts.ts');
  const save = structuredClone(W.afterVow);
  const [target] = freeActionRosterOf(save);
  assert.ok(target, '私定后有在场人物');
  const facts = ['这件东西不能给出去'];
  for (const [actionClass, variant] of [['give', 'gift'], ['give', 'feed_pill'], ['cast', 'heal'], ['cast', 'bandage']]) {
    const ticket = { actionClass, variant, targetId: target.id, itemId: KEY, degree: 'normal', performed: 'yes', evidence: '用云纹素帕' };
    const checked = validateFreeActionTickets([ticket], ticket.evidence, save);
    assert.deepEqual(checked.tickets, []);
    assert.deepEqual(checked.refusals, facts, variant);
    assert.deepEqual(renderReceipts({ refused: checked.refusals, given: [], others: 0 }), ['没成事：这件东西不能给出去']);
    assert.equal(checked.unexecuted[0].itemId, KEY);
    assert.deepEqual(prepareFreeAction(save, ticket), { kind: 'refused', reason: 'key_item', facts });
    // 绕过准备，模拟旧票直接进入结算复查。
    const resolution = actionClass === 'cast' ? { id: variant, status: 'resolved', outcome: 'success' } : undefined;
    const result = settleFreeAction(save, ticket, resolution);
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'key_item');
    assert.deepEqual(result.facts, facts);
    assert.equal(save.角色.背包.物品[KEY].数量, 1);
  }
});
