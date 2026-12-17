// 凝羽死亡／失踪时两处山村接回（总策划 2026-12-17 17:31 交办；用户 20:54 定）：死亡时两处按钮都不出；
// 失踪时照常出，点了不在队、不写已接回旗标、不记人物线进度，正文与编年史是「未能同行」版。
// 南荒驿馆会合：死亡、失踪都不拦，用「未能同行」文案、不写已会合；拆信不等它。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, withFixedHost } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const H = await loadTs('../src/modules/scenarioMods/stayRejoin.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const V = await loadTs('../src/modules/scenarioMods/validator.ts');
const QV = await loadTs('../src/modules/scenarioMods/questLineView.ts');
const PR = await loadTs('../src/modules/scenarioMods/partyRejoinActions.ts');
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
const MISSING = CASES.filter(c => c.status === 'missing'), DEAD = CASES.filter(c => c.status === 'dead');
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

test('死亡：两处接回按钮都不出，已经摆出来的也点不动；状态正常时照出', () => withFixedHost(async () => {
  for (const { id, status, source } of DEAD) {
    const tag = [id, status, source].join(' ');
    const save = village(id), shown = offers(save, id);
    assert.ok(shown.length > 0, id + ' 状态正常时有按钮');
    SOURCES[source](rt(save), status);
    assert.equal(offers(save, id).length, 0, tag);
    for (const action of shown) {
      const tried = structuredClone(save);
      rt(tried).worldTurn++;
      assert.notEqual(R.recordStoryEventStructuredAction(tried, action).completed, true, tag);
      assert.equal(rt(tried).flags[FLAG], undefined, tag);
    }
    const next = R.advanceScenarioRuntime(save).saveData;
    assert.equal(offers(next, id).length, 0, tag + ' 推进后');
    assert.ok(!rt(next).completedEventIds.includes(id), tag);
  }
}));

test('失踪时走接回拍：不在队、不写已接回旗标、不记人物线进度，拍照常完成', () => withFixedHost(async () => {
  assert.equal(VILLAGES.length, 2);
  for (const { id, status, source } of MISSING) {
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

test('失踪时走接回拍：正文与编年史都是「未能同行」版，不演接回', () => withFixedHost(async () => {
  for (const { id, status, source } of MISSING) {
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
    rt(fresh).flags['character.ning_yu.status'] = 'missing';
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

// ── 南荒驿馆会合（Y5 选「留下」之后）──
const REJOIN = 'lcq.event.blank_letter_and_dagu_ins_ningyu_rejoin', REJOIN_BEAT = 'beat.ningyu.y5_rejoin', REJOINED = 'branch.ningyu.y5_rejoined';
const LETTER = 'lcq.event.blank_letter_and_dagu', OPEN = 'open_blank_letter_in_person', OPENED = 'blank_letter_confirmed';
const inn = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/nanhuang-05b-inn-stay-before-rejoin.json', import.meta.url), 'utf8')).saves[0].存档数据);
const INN_CASES = ['dead', 'missing'].flatMap(status => Object.keys(SOURCES).map(source => ({ status, source })));
const letterOffer = save => R.getCurrentStoryEventActions(save).find(a => a.actionId === OPEN);
function openLetter(save) {
  const action = letterOffer(save);
  assert.ok(action, '可以拆信');
  rt(save).worldTurn++;
  assert.equal(R.recordStoryEventStructuredAction(save, action).attempted, true);
  assert.ok(rt(save).eventActionStates[LETTER].preparations.includes(OPENED));
}
/** 旧档、新档都从检查点起：设状态后过一遍读档，再推进一回合。 */
function innWith(status, source) {
  const save = inn();
  SOURCES[source](rt(save), status);
  LR.applyLoadRepairs(save);
  return R.advanceScenarioRuntime(save).saveData;
}

test('南荒会合拍，状态正常：会合之前拆信照旧暂扣，会合后写已会合', () => withFixedHost(async () => {
  const save = inn();
  assert.equal(letterOffer(save), undefined);
  assert.equal(H.heldActions(save).length, 1);
  const r = rt(finish(save, offers(save, REJOIN)[0]));
  assert.equal(r.flags[REJOINED], true);
  assert.ok(r.pathReceipts['rcpt.ningyu.y5_rejoin']);
  assert.ok(r.questLineState.receipts[REJOIN_BEAT]);
}));

test('南荒会合拍，死亡／失踪：照常可点，用「未能同行」文案，不写已会合、不记人物线进度；之后能拆信，找回来也不再扣', () => withFixedHost(async () => {
  for (const { status, source } of INN_CASES) {
    const tag = [status, source].join(' '), own = A.partyBlockedVariant(REJOIN, NY);
    const save = innWith(status, source), list = offers(save, REJOIN);
    assert.equal(list.length, 1, tag);
    const action = contractOf(save, REJOIN).actions.find(a => a.id === list[0].actionId);
    assert.deepEqual([action.outcomeText.success, action.outcomeText.partial, action.outcomeText.failure], Array(3).fill(own.outcome), tag);
    const after = finish(save, list[0]), r = rt(after);
    assert.ok(r.pathReceipts[A.rejoinReceipt(REJOIN, NY, 'blocked')], tag);
    assert.equal(r.flags[REJOINED], undefined, tag);
    assert.equal(r.pathReceipts['rcpt.ningyu.y5_rejoin'], undefined, tag);
    assert.equal(r.questLineState?.receipts?.[REJOIN_BEAT], undefined, tag);
    const entry = r.chronicle.find(e => e.id.endsWith('.' + REJOIN));
    assert.deepEqual([entry.title, entry.detail], [own.chronicleTitle, own.chronicleDetail], tag);
    assert.equal(offers(after, REJOIN).length, 0, tag + ' 不重复出');
    if (source === 'flags') {
      const found = structuredClone(after);
      delete rt(found).flags['character.ning_yu.status'];
      assert.equal(offers(found, REJOIN).length, 0);
      openLetter(found);
    }
    openLetter(after);
  }
}));

test('南荒会合拍，死亡／失踪：不点会合也能直接拆信，拆完会合拍收起，主线这一拍走得完', () => withFixedHost(async () => {
  for (const { status, source } of INN_CASES) {
    const tag = [status, source].join(' ');
    let save = innWith(status, source);
    assert.equal(H.heldActions(save).length, 0, tag);
    openLetter(save);
    save = R.advanceScenarioRuntime(save).saveData;
    assert.equal(offers(save, REJOIN).length, 0, tag);
    for (let i = 0; i < 8 && !rt(save).completedEventIds.includes(LETTER); i++) {
      const action = R.getCurrentStoryEventActions(save).find(a => a.eventId === LETTER);
      assert.ok(action, tag + ' 拆信这一拍还有下一步');
      rt(save).worldTurn++;
      R.recordStoryEventStructuredAction(save, action);
      save = R.advanceScenarioRuntime(save).saveData;
    }
    assert.ok(rt(save).completedEventIds.includes(LETTER), tag);
    assert.equal(rt(save).flags[REJOINED], undefined, tag);
  }
}));

test('会合拍展开出「未能同行」动作后，关文件照样过校验', () => {
  const mod = structuredClone(mods.find(m => m.scenario.events.some(e => e.id === REJOIN)));
  assert.deepEqual(V.validateScenarioMod(mod).issues, []);
  PR.syncPartyRejoinActions({ events: mod.scenario.events, flags: { 'character.ning_yu.status': 'dead' } });
  const contract = mod.scenario.events.find(e => e.id === REJOIN).playerCompletionContract;
  assert.ok(contract.actions.some(a => a.id.endsWith('.blocked')));
  assert.deepEqual(V.validateScenarioMod(mod).issues, []);
});

test('受阻时的按钮与任务提示换成中性句，状态恢复后用回原文；原来的手打说法仍然认', () => withFixedHost(async () => {
  const hint = (save, id) => QV.questLineView(save).character.find(row => row.eventId === id)?.objective;
  for (const { status, source } of INN_CASES) {
    const tag = [status, source].join(' '), own = A.partyBlockedVariant(REJOIN, NY), save = innWith(status, source);
    const [offer] = offers(save, REJOIN), action = contractOf(save, REJOIN).actions.find(a => a.id === offer.actionId);
    assert.ok(own.label && own.objective, tag);
    assert.deepEqual([action.label, action.actionText, offer.playerLine, hint(save, REJOIN)], [own.label, own.label, own.label, own.objective], tag);
    assert.ok(action.intentMatch.matchAny.includes('等小魏带凝羽'), tag);
  }
  const back = innWith('missing', 'flags');
  delete rt(back).flags['character.ning_yu.status'];
  const next = R.advanceScenarioRuntime(back).saveData;
  assert.equal(hint(next, REJOIN), beatOf(REJOIN).objective);
  assert.match(offers(next, REJOIN)[0].label, /小魏带凝羽到驿馆会合$/);
  for (const { id, status, source } of MISSING) {
    const save = village(id);
    assert.equal(hint(save, id), beatOf(id).objective, id);
    SOURCES[source](rt(save), status);
    assert.equal(hint(save, id), A.partyBlockedVariant(id, NY).objective, id);
  }
}));
