import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { formalNewSave, loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const { CONTENT_PACKS: packs } = await loadTs('../src/modules/contentPacks/index.ts');
const rules = S.partySwapRules();
const START = 'lcq.stage_01', ENTRY = 'lyl.event.taiquan_sacred_fruit_01';
const JOIN = 'lcq.event.s02_06', TRUST = 'lcq.event.xieyi_entrustment', RESCUE = 'lcq.event.s12_10_rescue_xiao';
const MEET = 'lyl.event.taiquan_sacred_fruit_06', XIAO = 'liuchao.character.xiao_yao_yi';
const runtime = (...ids) => ({
  modId: START, pathReceipts: {},
  chronicle: ids.map((id, sequence) => ({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence })),
});

test('真实配置校验与八条线入口（含塞外、太泉和秦地图）', () => {
  assert.deepEqual(S.validatePartySwapRules(rules), []);
  assert.equal(S.partySwapEnabled(), false);
  assert.equal(rules.inLineFullPolicy, 'swapAtJoin');
  assert.equal(rules.entrySwapWithoutJoin, true);
  assert.deepEqual(rules.recall, { anytimeWhenNotFull: true, swapOnlyAtLineEntry: true });
  assert.deepEqual(rules.standby, { absenceText: true, skipAffinity: true });
  assert.deepEqual(rules.legacy, { waitlistAsStandby: true, overCapacityForceSwapAtNextEntry: true });
  assert.equal(rules.lineEntries.length, 8);
  assert.equal(S.lineOfStage(START), 'saiwai');
  assert.equal(S.lineEntryOf('lcq.event.s01_01'), 'saiwai');
  assert.equal(S.lineEntryOf(ENTRY), 'taiquan');
  const firstStages = new Map();
  for (const stageId of packs.storyAxis.stageOrder) {
    const line = S.lineOfStage(stageId);
    assert.ok(line, stageId);
    if (!firstStages.has(line)) firstStages.set(line, stageId);
  }
  // 从关中间进的地图入口（带 start）可以跨线：登记到哪条线由配置表定，不要求等于所在关的地区线。
  const midStageEntryLines = { song_skip_jin: 'song', taiquan_skip_song: 'taiquan' };
  for (const { id, stageId, eventId, start } of packs.mapEntries) {
    const line = S.lineOfStage(stageId);
    assert.ok(line, stageId);
    if (start) {
      assert.ok(midStageEntryLines[id], id);
      assert.equal(S.lineEntryOf(start.eventId), midStageEntryLines[id], id);
      continue;
    }
    assert.equal(S.lineEntryOf(eventId), line);
    if (!firstStages.has(line)) firstStages.set(line, stageId);
  }
  assert.equal(S.lineOfStage('lcq.stage_09_trade_and_escape'), 'jin');
  assert.equal(firstStages.size, 8);
  for (const [line, stage] of firstStages) {
    const first = packs.rails.find(rail => rail.modId === stage).orderedEventIds[0];
    assert.equal(S.lineEntryOf(first), line, stage);
  }
  for (const { characterId } of L.playerLedgerRules().partyJoins) {
    const location = S.standbyLocationOf(characterId);
    assert.equal(location.characterId, characterId);
    assert.equal(location.label, '【待剧情给地点】');
    assert.equal(location.locationId, 'placeholder.standby.' + characterId.split('.').at(-1));
  }
  assert.equal(S.standbyLocationOf('unknown'), undefined);
  assert.equal(S.lineOfStage('unknown'), undefined);
});

test('插入拍按宿主区分太泉入口与宋线内接回', () => {
  const entry = 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return';
  const inside = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return';
  assert.equal(S.lineEntryOf(entry), 'taiquan');
  assert.equal(S.hostEventId(entry), ENTRY);
  assert.equal(S.isLineEntry(entry), true);
  assert.equal(S.lineEntryOf(inside), undefined);
  assert.equal(S.isLineEntry(inside), false);
});

test('坏引用、缺项、重复、错误类型与枚举分别报错', () => {
  for (const [pattern, mutate] of [
    [/lineId/, r => r.lineEntries[0].lineId = 'unknown'],
    [/eventId/, r => r.lineEntries[0].eventIds = ['unknown']],
    [/eventId/, r => r.lineEntries[0].eventIds = [XIAO]],
    [/eventIds/, r => r.lineEntries[0].eventIds = []],
    [/重复/, r => r.lineEntries.push(r.lineEntries[0])],
    [/缺少入队角色/, r => r.standbyLocations.pop()],
    [/characterId/, r => r.standbyLocations[0].characterId = ENTRY],
    [/重复/, r => r.standbyLocations.push(r.standbyLocations[0])],
    [/locationId/, r => r.standbyLocations[0].locationId = 'unknown'],
    [/inLineFullPolicy/, r => r.inLineFullPolicy = 'unknown'],
    [/recall.anytimeWhenNotFull/, r => r.recall.anytimeWhenNotFull = 'true'],
    ...Object.keys(rules.texts).map(key => [new RegExp('texts[.]' + key), r => delete r.texts[key]]),
  ]) {
    const bad = structuredClone(rules);
    mutate(bad);
    assert.match(S.validatePartySwapRules(bad).join('\n'), pattern);
  }
});

test('换人判定矩阵覆盖入队、进线、接回及各开关', t => {
  t.after(() => S.setPartySwapRulesForTest());
  const partial = runtime(JOIN, TRUST), full = runtime(JOIN, TRUST, RESCUE);
  assert.equal(S.partyCapacity(), 3);
  assert.equal(S.occupiedCount(full), 3);
  assert.equal(S.isPartyFull(full), true);
  assert.equal(S.isPartyFull(partial), false);
  const switches = [true, false];
  let count = 0;
  for (const inLineFullPolicy of ['swapAtJoin', 'waitlist'])
  for (const anytimeWhenNotFull of switches)
  for (const swapOnlyAtLineEntry of switches)
  for (const entrySwapWithoutJoin of switches) {
    const recall = { anytimeWhenNotFull, swapOnlyAtLineEntry };
    S.setPartySwapRulesForTest({ ...rules, inLineFullPolicy, recall, entrySwapWithoutJoin });
    for (const atEntry of switches) for (const isFull of switches) {
      const eventId = atEntry ? ENTRY : JOIN;
      const check = (kind, allowed, reason) => {
        const actual = S.swapAllowed(isFull ? full : partial, { kind, eventId });
        const label = JSON.stringify({ kind, atEntry, isFull, inLineFullPolicy, entrySwapWithoutJoin, recall });
        assert.deepEqual(actual, { allowed, reason }, label);
        count++;
      };
      if (!isFull) check('join', false, 'not_full');
      else if (atEntry) check('join', true, 'swap_at_entry');
      else if (inLineFullPolicy === 'waitlist') check('join', false, 'waitlist');
      else check('join', true, 'in_line_exception');
      const canAdjust = atEntry && entrySwapWithoutJoin;
      check('entry', canAdjust, canAdjust ? 'swap_at_entry' : atEntry ? 'entry_disabled' : 'not_entry');
      const canRecall = isFull ? atEntry && swapOnlyAtLineEntry : anytimeWhenNotFull;
      check('recall', canRecall, !canRecall ? 'recall_unavailable' : isFull ? 'swap_at_entry' : 'not_full_direct');
    }
  }
  assert.equal(count, 192);
});

test('推导失败不当作空队放行，配置失败关闭入口', t => {
  t.after(() => S.setPartySwapRulesForTest());
  assert.equal(S.swapAllowed({ chronicle: {} }, { kind: 'recall' }).allowed, false);
  S.setPartySwapRulesForTest({ ...rules, enabled: true, lineEntries: [] });
  assert.equal(S.partySwapEnabled(), false);
  assert.equal(S.swapAllowed(runtime(), { kind: 'entry', eventId: ENTRY }).allowed, false);
});

test('占名额只计普通同行，强制同行限定在当前关且须存活', () => {
  const state = { ...runtime(JOIN, RESCUE, MEET), modId: 'lyl.taiquan_sacred_fruit' };
  assert.deepEqual(P.partyForcedMembers(state), new Set([XIAO]));
  assert.equal(S.occupiedCount(state), 1);
  assert.equal(S.occupyingMembers(state).has(XIAO), false);
  for (const other of [{ ...state, modId: START }, { ...state, sceneLedger: { actors: { [XIAO]: { status: 'dead' } } } }]) {
    assert.equal(P.partyRoster(other).has(XIAO), false);
    assert.equal(S.partyForcedMembers(other).size, 0);
  }
});

test('只有生效的普通入队才能覆盖先前的剧情强制标记', t => {
  const original = L.playerLedgerRules();
  t.after(() => L.setPlayerLedgerRulesForTest());
  const forced = original.partyJoins.find(rule => rule.plotForced && !rule.onlyInStageIds);
  const ordinary = { eventId: RESCUE, characterId: forced.characterId, whenDoneEventId: JOIN };
  L.setPlayerLedgerRulesForTest({ ...original, partyJoins: [forced, ordinary] });
  assert.ok(P.partyForcedMembers(runtime(forced.eventId, RESCUE)).has(forced.characterId));
  const state = runtime(forced.eventId, JOIN, RESCUE);
  assert.ok(P.partyRoster(state).has(forced.characterId));
  assert.equal(P.partyForcedMembers(state).has(forced.characterId), false);
  assert.ok(S.occupyingMembers(state).has(forced.characterId));
});

test('正式主线占名额：谢艺托付前四人仅一人占位，萧遥逸获救后占位、太泉会合后强制', () => withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === START));
  let trusted = false, rescued = false;
  for (let n = 0; n < 6000; n++) {
    const state = rt(save);
    if (!trusted && R.getScenarioFocusEvent(state)?.id === TRUST) {
      assert.equal(P.partyRoster(state).size, 4);
      assert.deepEqual(S.partyForcedMembers(state), new Set(['liuchao.character.wu_er_lang', 'liuchao.character.yun_cang_feng', 'liuchao.character.xie_yi']));
      assert.equal(S.occupiedCount(state), 1);
      trusted = true;
    }
    if (!rescued && state.completedEventIds.includes(RESCUE)) {
      assert.ok(trusted, '应走过谢艺托付');
      assert.ok(S.occupyingMembers(state).has(XIAO));
      rescued = true;
    }
    if (state.completedEventIds.includes(MEET)) {
      assert.ok(rescued, '应走过救萧拍');
      assert.equal(S.lineOfStage(state.modId), 'taiquan');
      assert.ok(S.partyForcedMembers(state).has(XIAO));
      assert.equal(S.occupyingMembers(state).has(XIAO), false);
      return;
    }
    save = step(save, mods, n).save;
  }
  assert.fail('未走到太泉会合');
}));
