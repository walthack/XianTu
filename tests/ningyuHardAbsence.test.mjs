// 凝羽死亡／失踪时两处山村接回（总策划 2026-12-17 17:31 交办）：不在队、不写已接回旗标、不记人物线进度，正文与编年史是「未能同行」版。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, withFixedHost } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const mods = await loadMainlineMods();
const NY = 'liuchao.character.ning_yu', FLAG = 'branch.ningyu.song_village_returned';
const JOIN = 'lcq.event.s02_06', CURE = 'lcq.event.shanghou_cures_ice_gu';
const VILLAGES = A.partyAbsenceRules().partyRejoinAllowlist.filter(r => r.characterId === NY).map(r => r.eventId);
/** 状态的三个来源，任一处写出死亡或失踪都算。 */
const SOURCES = {
  flags: (r, status) => { r.flags['character.ning_yu.status'] = status; },
  sceneLedger: (r, status) => { ((r.sceneLedger ||= {}).actors ||= {})[NY] = { characterId: NY, status }; },
  divergences: (r, status) => { r.divergences = [{ characterStates: [{ characterId: NY, status }] }]; },
};
const CASES = VILLAGES.flatMap(id => ['dead', 'missing'].flatMap(status => Object.keys(SOURCES).map(source => ({ id, status, source }))));
const offers = (save, id) => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === id);
const beatOf = id => Q.QUEST_LINES.flatMap(l => l.beats).find(b => b.eventId === id);
const contractOf = (save, id) => rt(save).events.find(e => e.id === id).playerCompletionContract;

function past(r, ...ids) {
  for (const id of ids) (r.chronicle ||= []).push({ id: 'chronicle.prev.' + id, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });
}
function village(id) {
  const mod = mods.find(m => m.scenario.events.some(e => e.id === id));
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod)), r = rt(save);
  r.worldTurn = 1;
  past(r, JOIN, CURE);
  (r.travelLedger ||= {}).doneEventIds = ['lcq.event.shanghou_revealed'];
  (r.acquaintances ||= {})[NY] = { kind: 'encountered' };
  I.syncPlayerLedgers(r);
  return save;
}
function finish(save, action) {
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  return R.advanceScenarioRuntime(save).saveData;
}

test('死亡／失踪时走接回拍：不在队、不写已接回旗标、不记人物线进度，拍照常完成', () => withFixedHost(async () => {
  assert.equal(VILLAGES.length, 2);
  for (const { id, status, source } of CASES) {
    const tag = [id, status, source].join(' ');
    const save = village(id);
    SOURCES[source](rt(save), status);
    const list = offers(save, id);
    assert.equal(list.length, 1, tag);
    const r = rt(finish(save, list[0]));
    assert.ok(r.pathReceipts[A.rejoinReceipt(id, NY, 'blocked')], tag);
    assert.equal(P.isInParty(r, NY), false, tag);
    assert.equal(r.flags[FLAG], undefined, tag + ' 不写已接回旗标');
    assert.equal(r.questLineState?.receipts?.[beatOf(id).id], undefined, tag + ' 不记人物线进度');
    assert.ok(r.completedEventIds.includes(id), tag);
  }
}));

test('死亡／失踪时走接回拍：正文与编年史都是「未能同行」版，不演接回', () => withFixedHost(async () => {
  for (const { id, status, source } of CASES) {
    const tag = [id, status, source].join(' '), own = A.partyBlockedVariant(id, NY);
    assert.ok(own, tag);
    const save = village(id);
    SOURCES[source](rt(save), status);
    const [offer] = offers(save, id);
    const action = contractOf(save, id).actions.find(a => a.id === offer.actionId);
    assert.deepEqual([...Object.values(action.outcomeText), action.fallbackText], Array(4).fill(own.outcome), tag);
    assert.equal(action.cast, undefined, tag);
    const entry = rt(finish(save, offer)).chronicle.find(e => e.id.endsWith('.' + id));
    assert.deepEqual([entry.title, entry.detail], [own.chronicleTitle, own.chronicleDetail], tag);
  }
}));

test('旧档：接回拍已完成、没有选择回执，死亡／失踪也不再推导为在队；状态正常的旧档照旧在队', () => {
  for (const { id, status, source } of CASES) {
    const save = village(id), r = rt(save);
    past(r, id);
    r.flags[FLAG] = true;
    assert.equal(P.isInParty(r, NY), true, id + ' 状态正常的旧档不变');
    SOURCES[source](r, status);
    LR.applyLoadRepairs(save);
    assert.equal(P.isInParty(rt(save), NY), false, [id, status, source].join(' '));
  }
});

test('带上之后才死亡／失踪：不再推导为在队', () => withFixedHost(async () => {
  for (const { id, status, source } of CASES) {
    const save = village(id);
    const r = rt(finish(save, offers(save, id).find(a => a.actionId.endsWith('.take'))));
    assert.equal(P.isInParty(r, NY), true, id);
    SOURCES[source](r, status);
    assert.equal(P.isInParty(r, NY), false, [id, status, source].join(' '));
  }
}));

test('旧档里已生成的受阻动作还是接回正文：读档后换成「未能同行」版，动作 id 与准备进度不变，重复读档不再改', () => withFixedHost(async () => {
  for (const id of VILLAGES) {
    const fresh = village(id), own = A.partyBlockedVariant(id, NY);
    const pristine = mods.flatMap(m => m.scenario.events).find(e => e.id === id).playerCompletionContract.actions[0];
    const blocked = contractOf(fresh, id).actions.find(a => a.id.endsWith('.blocked'));
    for (const key of ['outcomeText', 'fallbackText', 'sceneObjective', 'cast', 'sceneLocation']) {
      if (pristine[key] === undefined) delete blocked[key]; else blocked[key] = structuredClone(pristine[key]);
    }
    rt(fresh).flags['character.ning_yu.status'] = 'dead';
    const ids = contractOf(fresh, id).actions.map(a => a.id);
    LR.applyLoadRepairs(fresh);
    const after = contractOf(fresh, id);
    assert.deepEqual(after.actions.map(a => a.id), ids);
    assert.equal(after.actions.find(a => a.id.endsWith('.blocked')).outcomeText.success, own.outcome, id);
    const snapshot = structuredClone(after);
    LR.applyLoadRepairs(fresh);
    assert.deepEqual(contractOf(fresh, id), snapshot);
    assert.equal(rt(finish(fresh, offers(fresh, id)[0])).flags[FLAG], undefined);
  }
}));
