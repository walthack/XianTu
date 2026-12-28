// 藻丝一拍并步（lcq.event.side_biling_algae_silk，剧情策划 2026-12-04 23:29 核定选乙：单入口必达，不依赖云苍峰在场）：
// - 源头在支线表 mod-kit/quest-lines（lines.json＋resources.json），内置关 04b 的事件是投影；
// - 「打听」并进收尾动作 act.commission_algae_purchase（id 保留），一步完成这一拍，不再要准备；
//   入口名＝清单「向碧鲮族打听并收购藻丝」，填入的话＝原「打听」「下单」两步原句相接，完成提示＝原两步完成提示相接；
// - act.have_yun_examine_algae 降为云苍峰在场才出的可选点缀，不要准备、点了不结算，文案不动；
// - 原「打听」步的 4 条作者短语没挂到会结算的入口上（挂上就成了「只打听也结算」），待定，见 ../ualg-task/summary.md；
// - 旧档：事件表里还是旧三步合同、没取过藻丝的，读档换成现在的合同（persistentLineEntries.refreshAlgaeContract）。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const entries = await loadTs('../src/modules/scenarioMods/persistentLineEntries.ts');
const nir = await loadTs('../src/modules/scenarioMods/naturalIntentRouter.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const rail = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const cp = await loadTs('../src/modules/contentPacks/index.ts');

const BASE = '072c894a';
const STAGE = 'lcq.stage_04b_lingfei_baiyi_crisis';
const EV = 'lcq.event.side_biling_algae_silk';
const ASK = 'act.ask_biling_for_nylon', YUN_LOOK = 'act.have_yun_examine_algae', BUY = 'act.commission_algae_purchase';
const YUN = 'liuchao.character.yun_cang_feng';
const LABEL = '向碧鲮族打听并收购藻丝';
const ASK_ONLY = ['我向碧鲮人打听霓龙丝。', '打听霓龙丝', '哪里有霓龙丝', '询问霓龙丝', '找霓龙丝'];
// 核定必达句「向碧鲮女子打听霓龙丝，得知海里的藻丝后拍板各色都要、真金白银下单收购。」在填入的话／完成提示里的落点
const MUST_TEXT = ['打听霓龙丝', '下单收购各色藻丝'];
const MUST_OUTCOME = ['打听霓龙丝', '湿藻丝', '各色都要', '真金白银地收购', '交给你藻丝样品'];

const file = `src/modules/scenarioMods/builtins/data/${STAGE}.json`;
const BEFORE = parseSansSuppress(execSync(`git show ${BASE}:${file}`, { maxBuffer: 1e8 }).toString());
const NOW = parseSansSuppress(fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const OLD_EVENT = BEFORE.scenario.events.find(e => e.id === EV);
const OLD = OLD_EVENT.playerCompletionContract;
const NOW_EVENT = NOW.scenario.events.find(e => e.id === EV);
const oldAction = id => OLD.actions.find(a => a.id === id);
const nowAction = id => NOW_EVENT.playerCompletionContract.actions.find(a => a.id === id);

// 04b 里这一拍开着的存档（同 questLineSamples 的 side 夹具）
function fixture() {
  const mod = structuredClone(NOW);
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod));
  const r = rt(save), b = q.QUEST_LINES.find(l => l.kind === 'side').beats[0];
  r.currentChapterId = rail.getCanonRailProfile(r).chapterId;
  r.completedEventIds = ['lcq.event.biling_bay_stance'];
  r.activeEventIds = ['lcq.event.ruins_ghost_warriors'];
  r.affinityGrantedEventIds = [...r.completedEventIds];
  r.worldTurn = 10;
  const loc = r.canon.locations.find(l => l.id === b.locationId);
  save.角色.位置 = { 描述: loc.name, 地点ID: loc.id, x: loc.coordinates.x, y: loc.coordinates.y };
  return { save, r, b };
}
const present = (r, id) => { ((r.sceneLedger ||= { receipts: [], actors: {}, injuries: {}, names: {}, worldFacts: [] }).actors ||= {})[id] = { status: 'present' }; };
const offered = save => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === EV);
const click = (f, id) => { const a = offered(f.save).find(x => x.actionId === id); assert.ok(a, `${id} offered`); f.r.worldTurn++; return R.recordStoryEventStructuredAction(f.save, a); };
const receipt = f => f.r.questLineState?.receipts?.[f.b.id];

test('藻丝数据：主入口一步＋云苍峰可选验看；入口名、填入的话、完成提示对；云苍峰那步只去掉了准备要求；本关别的拍与事件以外不变', () => {
  const { actions } = NOW_EVENT.playerCompletionContract;
  assert.deepEqual(OLD.actions.map(a => a.id), [ASK, YUN_LOOK, BUY], '原来三步');
  assert.deepEqual(actions.map(a => a.id), [BUY, YUN_LOOK], '主入口在前，收尾 id 不换');
  const buy = nowAction(BUY), ask = oldAction(ASK), oldBuy = oldAction(BUY);
  assert.equal(buy.label, LABEL);
  assert.equal(buy.kind, 'attempt');
  assert.deepEqual(buy.requiresPreparation, [], '主入口不要准备');
  assert.equal(buy.grantsPreparation, undefined);
  assert.equal(buy.actionText, `${ask.actionText.replace(/。$/, '')}；${oldBuy.actionText.replace(/^我/, '再')}`, '原两步原句相接');
  assert.equal(buy.fallbackText, ask.fallbackText + oldBuy.fallbackText, '完成提示＝原两步相接');
  for (const k of ['success', 'partial', 'failure']) assert.equal(buy.outcomeText[k], ask.outcomeText[k] + oldBuy.outcomeText[k], k);
  for (const w of MUST_TEXT) assert.ok(buy.actionText.includes(w), `填入的话缺「${w}」`);
  for (const w of MUST_OUTCOME) assert.ok(buy.fallbackText.includes(w), `完成提示缺「${w}」`);
  assert.deepEqual(buy.requiresPresentCharacterIds, ask.requiresPresentCharacterIds, '原打听步要碧鲮女子在场，主入口照带');
  const { label: _a, actionText: _b, fallbackText: _c, outcomeText: _d, requiresPresentCharacterIds: _e, ...restBuy } = buy;
  const { label: _f, actionText: _g, fallbackText: _h, outcomeText: _i, requiresPresentCharacterIds: _j, requiresPreparation: _k, ...restOldBuy } = oldBuy;
  assert.deepEqual({ ...restBuy, requiresPreparation: undefined }, { ...restOldBuy, requiresPreparation: undefined }, '其余字段同原收尾步');
  const { requiresPreparation: was, ...yunRest } = oldAction(YUN_LOOK);
  assert.deepEqual(was, ['prep.nylon_asked']);
  assert.deepEqual(nowAction(YUN_LOOK), { ...yunRest, requiresPreparation: [] }, '验看步只去掉准备要求，文案不动');
  assert.match(nowAction(YUN_LOOK).fallbackText, /太细太薄，织不成衣料/);
  const { playerCompletionContract: _x, ...rest } = NOW_EVENT;
  const { playerCompletionContract: _y, ...oldRest } = OLD_EVENT;
  assert.deepEqual(rest, oldRest, '合同外字段原样（事件说明「只有明确下单才结算」未动）');
  const others = doc => doc.scenario.events.filter(e => e.id !== EV);
  assert.deepEqual(others(NOW), others(BEFORE), '别的拍原样');
  const { scenario: { events: _p, ...restNow }, ...topNow } = NOW;
  const { scenario: { events: _q, ...restOld }, ...topOld } = BEFORE;
  assert.deepEqual([topNow, restNow], [topOld, restOld], '事件以外原样');
});

test('藻丝包开：常驻入口模板（04b 之后各关补进的那份）与内置关同一份合同', () => {
  const entry = cp.CONTENT_PACKS.persistentEntries.find(x => x.eventId === EV);
  assert.deepEqual(entry.templateEvent.playerCompletionContract, NOW_EVENT.playerCompletionContract);
});

test('藻丝主入口：云苍峰不在场只出一个入口，一步完成，发样品、记回执', () => {
  const f = fixture();
  assert.deepEqual(offered(f.save).map(a => a.actionId), [BUY], '云苍峰不在场不出「请他看」');
  const x = click(f, BUY);
  assert.equal(x.completed, true);
  assert.ok(x.inventorySettlements.some(s => s.receipt.itemId === 'lcq.item.biling_algae_sample'));
  assert.ok(f.r.pathReceipts['rcpt.side.biling_algae_silk.ordered']);
  assert.ok(receipt(f));
  assert.equal(offered(f.save).length, 0, '完成后不再出');
});

test('藻丝只打听不结算：只说打听的话认不成任何动作；填入的整句认成主入口', () => {
  const f = fixture();
  for (const text of ASK_ONLY) assert.equal(nir.resolveOptionalLineAlias(f.save, text), undefined, text);
  assert.equal(receipt(f), undefined);
  assert.equal(nir.resolveOptionalLineAlias(f.save, nowAction(BUY).actionText)?.actionId, BUY);
  // 否定仍优先（负例）
  assert.equal(nir.resolveOptionalLineAlias(f.save, '我打听霓龙丝，但先不下单收购藻丝。'), undefined);
});

test('藻丝云苍峰在场才出「请他看」：点了不结算，主入口仍在、一步完成', () => {
  const f = fixture();
  present(f.r, YUN);
  assert.deepEqual(offered(f.save).map(a => a.actionId), [BUY, YUN_LOOK]);
  assert.equal(nir.resolveOptionalLineAlias(f.save, '我请云苍峰看看这藻丝能不能织。')?.actionId, YUN_LOOK);
  const look = click(f, YUN_LOOK);
  assert.equal(look.completed, false, '点了不结算');
  assert.equal(receipt(f), undefined);
  assert.ok(!f.r.pathReceipts?.['rcpt.side.biling_algae_silk.ordered']);
  assert.deepEqual(offered(f.save).map(a => a.actionId), [BUY], '看过不再出，主入口还在');
  assert.equal(click(f, BUY).completed, true);
});

test('藻丝作者短语：下单、验看两组原样挂在新单步／验看步上；原打听步 4 条没挂到会结算的入口上（待定）', () => {
  assert.deepEqual(nowAction(BUY).intentMatch, oldAction(BUY).intentMatch);
  assert.deepEqual(nowAction(YUN_LOOK).intentMatch, oldAction(YUN_LOOK).intentMatch);
  assert.ok(NOW_EVENT.playerCompletionContract.actions.every(a => a.intentMatch?.matchAny?.length));
  assert.deepEqual(oldAction(ASK).intentMatch.matchAny, ['打听霓龙丝', '哪里有霓龙丝', '询问霓龙丝', '找霓龙丝']);
  for (const p of oldAction(ASK).intentMatch.matchAny) assert.ok(!nowAction(BUY).intentMatch.matchAny.includes(p), p);
});

// 默认路线：可选拍，不点；从第一关走到 04b 之后
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { stages: [], offeredAt04b: 0, inv: false };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (out.stages.at(-1) !== state.modId) out.stages.push(state.modId);
    if (out.stages.includes(STAGE) && state.modId !== STAGE) break;
    if (state.modId === STAGE && R.getCurrentStoryExplorationActions(save).some(a => a.eventId === EV)) out.offeredAt04b++;
    save = step(save, mods, n).save;
  }
  const r = rt(save);
  return { ...out, done: (r.completedEventIds || []).includes(EV), beatReceipt: r.questLineState?.receipts?.['beat.side.biling_algae_silk.01'], path: r.pathReceipts?.['rcpt.side.biling_algae_silk.ordered'] };
});

test('藻丝默认路线：走得过 04b，这一拍不被点、不完成、不发样品', () => {
  assert.ok(W.stages.includes(STAGE) && W.stages.at(-1) !== STAGE, W.stages.join(','));
  assert.equal(W.done, false);
  assert.equal(W.beatReceipt, undefined);
  assert.equal(W.path, undefined);
});

// 旧档：这一拍的旧三步合同烘焙在事件表里
const oldSave = (...clicks) => {
  const f = fixture();
  f.r.events.find(e => e.id === EV).playerCompletionContract = structuredClone(OLD);
  delete f.r.eventActionStates?.[EV];
  if (clicks.includes(YUN_LOOK)) present(f.r, YUN);
  for (const id of clicks) click(f, id);
  return f;
};
const contractOf = f => f.r.events.find(e => e.id === EV).playerCompletionContract;

test('藻丝旧档没点过：读档换成单入口合同，只出一个入口；再读一次不变', () => {
  const f = oldSave();
  assert.deepEqual(offered(f.save).map(a => a.actionId), [ASK], '旧档先出打听');
  LR.applyLoadRepairs(f.save);
  assert.deepEqual(contractOf(f), NOW_EVENT.playerCompletionContract);
  assert.deepEqual(offered(f.save).map(a => a.actionId), [BUY]);
  assert.equal(entries.refreshAlgaeContract(f.save), 0, '幂等');
  assert.equal(receipt(f), undefined, '不补记完成');
});

test('藻丝旧档只点过打听：读档不卡，主入口一步完成', () => {
  const f = oldSave(ASK);
  assert.deepEqual(f.r.eventActionStates[EV].preparations, ['prep.nylon_asked']);
  LR.applyLoadRepairs(f.save);
  assert.deepEqual(contractOf(f), NOW_EVENT.playerCompletionContract, '换成单入口合同');
  assert.deepEqual(offered(f.save).map(a => a.actionId), [BUY]);
  assert.equal(click(f, BUY).completed, true);
  assert.ok(receipt(f));
});

test('藻丝旧档点过请云苍峰看：读档不卡，主入口一步完成', () => {
  const f = oldSave(ASK, YUN_LOOK);
  LR.applyLoadRepairs(f.save);
  assert.deepEqual(contractOf(f), NOW_EVENT.playerCompletionContract);
  assert.equal(click(f, BUY).completed, true);
  assert.ok(receipt(f));
});

test('藻丝旧档已完成：读档不换合同、回执不变', () => {
  const f = oldSave(ASK, BUY);
  const done = structuredClone(receipt(f));
  assert.ok(done);
  LR.applyLoadRepairs(f.save);
  assert.deepEqual(contractOf(f), OLD, '合同原样');
  assert.deepEqual(receipt(f), done);
  assert.equal(offered(f.save).length, 0);
});

test('藻丝负例：旧合同里没有现在的主入口动作（收尾 id 对不上）就不换，准备标记还在', () => {
  const f = oldSave(ASK);
  contractOf(f).actions.at(-1).id += '_renamed';
  assert.equal(entries.refreshAlgaeContract(f.save), 0);
  assert.equal(contractOf(f).actions.length, 3);
  assert.deepEqual(f.r.eventActionStates[EV].preparations, ['prep.nylon_asked']);
});
