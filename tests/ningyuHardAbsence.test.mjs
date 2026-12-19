// 凝羽死亡后（总策划 2026-12-17 17:31 交办；用户 20:54、21:37 定）：两处山村接回按钮都不出，不在队，人物线断掉；
// 南荒驿馆会合不拦，用「未能同行」文案、不写已会合；拆信不等它。她没有「失踪」状态，读到 missing 当没写。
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
const C = await loadTs('../src/modules/scenarioMods/questLineContext.ts');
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
const DEAD = VILLAGES.flatMap(id => Object.keys(SOURCES).map(source => ({ id, status: 'dead', source })));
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

test('旧档：接回拍已完成、没有选择回执，死亡后不再推导为在队；状态正常的旧档照旧在队', () => {
  for (const { id, status, source } of DEAD) {
    const save = village(id), r = rt(save);
    past(r, id);
    r.flags[FLAG] = true;
    assert.equal(P.isInParty(r, NY), true, id + ' 状态正常的旧档不变');
    SOURCES[source](r, status);
    LR.applyLoadRepairs(save);
    assert.equal(P.isInParty(rt(save), NY), false, [id, status, source].join(' '));
  }
});

test('带上之后才死亡：不再推导为在队', () => withFixedHost(async () => {
  for (const { id, status, source } of DEAD) {
    const save = village(id);
    // 总开关打开后接回拍不再问带不带，只有原动作一项。
    const r = rt(finish(save, offers(save, id).find(a => a.actionId.endsWith('.take')) || offers(save, id)[0]));
    assert.equal(P.isInParty(r, NY), true, id);
    SOURCES[source](r, status);
    assert.equal(P.isInParty(r, NY), false, [id, status, source].join(' '));
  }
}));

// ── 南荒驿馆会合（Y5 选「留下」之后）──
const REJOIN = 'lcq.event.blank_letter_and_dagu_ins_ningyu_rejoin', REJOIN_BEAT = 'beat.ningyu.y5_rejoin', REJOINED = 'branch.ningyu.y5_rejoined';
const LETTER = 'lcq.event.blank_letter_and_dagu', OPEN = 'open_blank_letter_in_person', OPENED = 'blank_letter_confirmed';
const inn = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/nanhuang-05b-inn-stay-before-rejoin.json', import.meta.url), 'utf8')).saves[0].存档数据);
const INN_CASES = Object.keys(SOURCES).map(source => ({ status: 'dead', source }));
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

test('南荒会合拍，死亡：照常可点，用「未能同行」文案，不写已会合、不记人物线进度；之后能拆信', () => withFixedHost(async () => {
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
    openLetter(after);
  }
}));

test('南荒会合拍，死亡：不点会合也能直接拆信，拆完会合拍收起，主线这一拍走得完', () => withFixedHost(async () => {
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

test('死亡时驿馆会合拍的按钮与任务提示换成中性句；原来的手打说法仍然认', () => withFixedHost(async () => {
  const hint = (save, id) => QV.questLineView(save).character.find(row => row.eventId === id)?.objective;
  for (const { status, source } of INN_CASES) {
    const tag = [status, source].join(' '), own = A.partyBlockedVariant(REJOIN, NY), save = innWith(status, source);
    const [offer] = offers(save, REJOIN), action = contractOf(save, REJOIN).actions.find(a => a.id === offer.actionId);
    assert.ok(own.label && own.objective, tag);
    assert.deepEqual([action.label, action.actionText, offer.playerLine, hint(save, REJOIN)], [own.label, own.label, own.label, own.objective], tag);
    assert.ok(action.intentMatch.matchAny.includes('等小魏带凝羽'), tag);
  }
}));

test('她没有失踪状态：任一来源写出 missing 都当没写，接回、会合照常', () => withFixedHost(async () => {
  for (const source of Object.keys(SOURCES)) {
    for (const id of VILLAGES) {
      const plain = village(id), save = village(id);
      SOURCES[source](rt(save), 'missing');
      assert.deepEqual(offers(save, id).map(a => a.label), offers(plain, id).map(a => a.label), [id, source].join(' '));
      const r = rt(finish(save, offers(save, id).find(a => a.actionId.endsWith('.take')) || offers(save, id)[0]));
      assert.equal(P.isInParty(r, NY), true, [id, source].join(' '));
      assert.equal(r.flags[FLAG], true, [id, source].join(' '));
    }
  }
  for (const source of ['flags', 'divergences']) {
    const save = innWith('missing', source), [offer] = offers(save, REJOIN);
    assert.match(offer.label, /小魏带凝羽到驿馆会合$/, source);
    assert.equal(letterOffer(save), undefined, source + ' 会合之前照旧不能拆信');
    assert.equal(rt(finish(save, offer)).flags[REJOINED], true, source);
  }
}));

test('死亡后人物线断掉：除驿馆会合拍外，她的拍都不再出', () => withFixedHost(async () => {
  const line = Q.QUEST_LINES.find(l => l.beats.some(b => b.id === REJOIN_BEAT));
  const others = line.beats.filter(b => b.id !== REJOIN_BEAT);
  for (const beat of others) {
    const text = JSON.stringify(beat.requires);
    assert.ok(text.includes(`"presentActor":"${NY}"`) || text.includes('"status":"dead"'), beat.id);
  }
  for (const source of Object.keys(SOURCES)) {
    const save = village(VILLAGES[0]), r = rt(save);
    ((r.sceneLedger ||= {}).actors ||= {})[NY] = { characterId: NY, status: 'present' };
    assert.ok(C.questLineContext(save).presentActorIds.includes(NY), source);
    SOURCES[source](r, 'dead');
    assert.ok(!C.questLineContext(save).presentActorIds.includes(NY), source);
  }
}));

test('人物线在场判定：她写成 missing 当没写，仍算在场；其他人写成 missing 照旧不算在场', () => withFixedHost(async () => {
  const other = 'liuchao.character.su_da_ji', present = (id, status) => {
    const save = village(VILLAGES[0]), r = rt(save);
    ((r.sceneLedger ||= {}).actors ||= {})[id] = { characterId: id, status: 'present' };
    assert.ok(C.questLineContext(save).presentActorIds.includes(id), id + ' 构造：原本在场');
    r.flags[`character.${id.split('.').at(-1)}.status`] = status;
    return C.questLineContext(save).presentActorIds.includes(id);
  };
  assert.equal(present(NY, 'missing'), true);
  assert.equal(present(NY, 'departed'), false);
  assert.equal(present(NY, 'dead'), false);
  assert.equal(present(other, 'missing'), false);
}));
