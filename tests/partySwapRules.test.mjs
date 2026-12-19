import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { formalNewSave, loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const rules = S.partySwapRules();
const START = 'lcq.stage_01', ENTRY = 'lyl.event.taiquan_sacred_fruit_01';
const JOIN = 'lcq.event.s02_06', TRUST = 'lcq.event.xieyi_entrustment', RESCUE = 'lcq.event.s12_10_rescue_xiao';
const MEET = 'lyl.event.taiquan_sacred_fruit_06', XIAO = 'liuchao.character.xiao_yao_yi';
const runtime = (...ids) => ({
  modId: START, pathReceipts: {},
  chronicle: ids.map((id, sequence) => ({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence })),
});

test('真实配置校验：新规则口径、开关已打开（用户 2026-12-19 定）、旧的进线换人字段已撤', () => {
  assert.deepEqual(S.validatePartySwapRules(rules), []);
  assert.equal(S.partySwapEnabled(), true);
  assert.equal(rules.version, 2);
  assert.equal(rules.inLineFullPolicy, 'swapAtJoin');
  assert.deepEqual(rules.recall, { anytimeWhenNotFull: true, swapOnSiteWhenFull: true, blockedStatuses: ['longrest'] });
  assert.deepEqual(rules.standby, { absenceText: true, skipAffinity: true });
  assert.deepEqual(rules.legacy, { waitlistAsStandby: true, overCapacityForceSwap: true });
  assert.equal(rules.storyLocks.length, 23); // 逐条核对在 partyStoryLocks.test.mjs
  assert.equal(rules.texts.lockedNote, '眼下情势紧迫，脱身后方可调换同伴');
  for (const key of ['lineEntries', 'extraLines', 'entrySwapWithoutJoin']) assert.equal(key in rules, false, key);
  assert.equal('entrySwap' in rules.texts, false);
  for (const { characterId } of L.playerLedgerRules().partyJoins) {
    const location = S.standbyLocationOf(characterId);
    assert.equal(location.characterId, characterId);
  }
  // 六个待命地点（总策划 2026-12-19 15:00 定）。
  assert.deepEqual(rules.standbyLocations.map(item => [item.characterId.split('.').at(-1), item.locationId, item.label]), [
    ['ning_yu', 'liuchao.location.jiankang', '建康·玉鸡巷程宅'], ['xiao_zi', 'liuchao.location.jiangzhou', '江州·星月湖大营'],
    ['xiao_yao_yi', 'liuchao.location.jiangzhou', '江州·刺史府'], ['wu_er_lang', 'lcq.location.huamiao_village', '南荒·花苗寨'],
    ['yun_cang_feng', 'liuchao.location.jiankang', '建康·云氏商号'], ['xie_yi', 'liuchao.location.jiangzhou', '江州·星月湖大营'],
  ]);
  assert.equal(S.standbyLocationOf('unknown'), undefined);
});

test('坏引用、缺项、重复、错误类型与枚举分别报错', () => {
  const lock = { id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST] };
  assert.deepEqual(S.validatePartySwapRules({ ...rules, storyLocks: [lock] }), []);
  for (const [pattern, mutate] of [
    [/version/, r => r.version = 1],
    [/storyLocks 必须是数组/, r => delete r.storyLocks],
    [/storyLocks.id/, r => r.storyLocks = [{ ...lock, id: '' }]],
    [/storyLocks.id.*重复/, r => r.storyLocks = [lock, lock]],
    [/起点 eventId/, r => r.storyLocks = [{ ...lock, startEventId: 'unknown' }]],
    [/起点 eventId/, r => r.storyLocks = [{ ...lock, startEventId: XIAO }]],
    [/endEventIds/, r => r.storyLocks = [{ ...lock, endEventIds: [] }]],
    [/终点 eventId/, r => r.storyLocks = [{ ...lock, endEventIds: ['unknown'] }]],
    [/终点 eventId/, r => r.storyLocks = [{ ...lock, endEventIds: [JOIN] }]],
    [/缺少入队角色/, r => r.standbyLocations.pop()],
    [/characterId/, r => r.standbyLocations[0].characterId = ENTRY],
    [/重复/, r => r.standbyLocations.push(r.standbyLocations[0])],
    [/locationId/, r => r.standbyLocations[0].locationId = 'unknown'],
    [/locationId/, r => r.standbyLocations[0].locationId = 'placeholder.standby.ning_yu'],
    // 玉鸡巷是真地点，但从别国走不到：待命地点只认跨国可点落点。
    [/不是跨国可点落点 liuchao.location.jiankang_yuji_xiang/, r => r.standbyLocations[0].locationId = 'liuchao.location.jiankang_yuji_xiang'],
    [/inLineFullPolicy/, r => r.inLineFullPolicy = 'unknown'],
    [/recall.anytimeWhenNotFull/, r => r.recall.anytimeWhenNotFull = 'true'],
    [/recall.swapOnSiteWhenFull/, r => delete r.recall.swapOnSiteWhenFull],
    [/recall.blockedStatuses/, r => delete r.recall.blockedStatuses],
    [/recall.blockedStatuses/, r => r.recall.blockedStatuses = ['']],
    [/legacy.overCapacityForceSwap/, r => r.legacy = { waitlistAsStandby: true, overCapacityForceSwapAtNextEntry: true }],
    ...Object.keys(rules.texts).map(key => [new RegExp('texts[.]' + key), r => delete r.texts[key]]),
  ]) {
    const bad = structuredClone(rules);
    mutate(bad);
    assert.match(S.validatePartySwapRules(bad).join('\n'), pattern);
  }
});

const FORCED = 'liuchao.character.xie_yi', SHOAL = 'lcq.event.rainforest_black_shoal';
const HOME = 'liuchao.location.jiangzhou';

test('入队判定：未满直接入队不问，满员按 inLineFullPolicy，在哪一拍都一样', t => {
  t.after(() => S.setPartySwapRulesForTest());
  const partial = runtime(JOIN, TRUST), full = runtime(JOIN, TRUST, RESCUE);
  assert.equal(S.partyCapacity(), 3);
  assert.equal(S.occupiedCount(full), 3);
  assert.equal(S.isPartyFull(full), true);
  assert.equal(S.isPartyFull(partial), false);
  for (const inLineFullPolicy of ['swapAtJoin', 'waitlist']) {
    S.setPartySwapRulesForTest({ ...rules, inLineFullPolicy });
    assert.deepEqual(S.swapAllowed(partial, { kind: 'join' }), { allowed: false, reason: 'not_full' });
    assert.deepEqual(S.swapAllowed(full, { kind: 'join' }), inLineFullPolicy === 'swapAtJoin'
      ? { allowed: true, reason: 'swap_at_join' } : { allowed: false, reason: 'waitlist' });
    // 战斗中一律不换人（R-026），不看满员入队走哪种办法；未满时本来就不问。
    assert.deepEqual(S.swapAllowed(full, { kind: 'join', inCombat: true }), { allowed: false, reason: 'in_combat' });
    assert.deepEqual(S.swapAllowed(partial, { kind: 'join', inCombat: true }), { allowed: false, reason: 'not_full' });
  }
});

test('解散判定：在队的普通同伴随时可解散，战斗中、剧情锁定、剧情强制、不在队各有原因', t => {
  t.after(() => S.setPartySwapRulesForTest());
  // 黑石滩渡河之后、托付拍之前：谢艺、云苍峰剧情强制同行，另有一人占名额。
  const state = runtime(JOIN, SHOAL);
  const forced = [...S.partyForcedMembers(state)];
  assert.ok(forced.includes(FORCED), '夹具应有剧情强制同行');
  const member = [...S.occupyingMembers(state)][0];
  assert.ok(member, '夹具应有占名额的同伴');
  const ask = (ctx, s = state) => S.swapAllowed(s, { kind: 'dismiss', ...ctx });
  assert.deepEqual(ask({ characterId: member }), { allowed: true, reason: 'dismiss_to_standby' });
  assert.deepEqual(ask({ characterId: member, inCombat: true }), { allowed: false, reason: 'in_combat' });
  assert.deepEqual(ask({ characterId: FORCED }), { allowed: false, reason: 'forced_member' });
  assert.deepEqual(ask({ characterId: XIAO }), { allowed: false, reason: 'not_in_party' });
  assert.deepEqual(ask({}), { allowed: false, reason: 'not_in_party' });
  S.setPartySwapRulesForTest({ ...rules, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST] }] });
  assert.deepEqual(ask({ characterId: member }), { allowed: false, reason: 'story_locked' });
  assert.notEqual(ask({ characterId: member }, runtime(JOIN, SHOAL, TRUST)).reason, 'story_locked', '终点完成后解除');
  assert.deepEqual(ask({ characterId: member, inCombat: true }), { allowed: false, reason: 'in_combat' });
});

test('接回判定：须在待命地点，未满直接入队、满员现场替换，已死或养伤、战斗、剧情锁定不可接回', t => {
  t.after(() => S.setPartySwapRulesForTest());
  const partial = runtime(JOIN, TRUST), full = runtime(JOIN, TRUST, RESCUE);
  const ask = (s, ctx) => S.swapAllowed(s, { kind: 'recall', characterId: XIAO, locationId: HOME, ...ctx });
  assert.deepEqual(ask(partial, {}), { allowed: true, reason: 'not_full_direct' });
  assert.deepEqual(ask(partial, { locationId: 'elsewhere' }), { allowed: false, reason: 'not_at_standby_location' });
  assert.deepEqual(ask(partial, { locationId: undefined }), { allowed: false, reason: 'not_at_standby_location' });
  assert.deepEqual(ask(partial, { characterId: 'unknown' }), { allowed: false, reason: 'not_at_standby_location' });
  assert.deepEqual(ask(partial, { inCombat: true }), { allowed: false, reason: 'in_combat' });
  assert.deepEqual(ask(full, {}), { allowed: false, reason: 'already_in_party' });
  const dead = { ...partial, flags: { 'character.xiao_yao_yi.status': 'dead' } };
  assert.deepEqual(ask(dead, {}), { allowed: false, reason: 'dead_or_recovering' });
  const departed = { ...partial, flags: { 'character.xiao_yao_yi.status': 'departed' } };
  assert.deepEqual(ask(departed, {}), { allowed: false, reason: 'dead_or_recovering' });
  // 养伤（longrest）不在入队用的状态表里，由 recall.blockedStatuses 补上，只管接回。
  const resting = { ...partial, flags: { 'character.xiao_yao_yi.status': 'longrest' } };
  assert.deepEqual(ask(resting, {}), { allowed: false, reason: 'dead_or_recovering' });
  assert.equal(A.characterBlockedByStatus(resting, XIAO), false, '入队用的状态表不变');
  S.setPartySwapRulesForTest({ ...rules, recall: { ...rules.recall, blockedStatuses: [] } });
  assert.deepEqual(ask(resting, {}), { allowed: true, reason: 'not_full_direct' });
  assert.deepEqual(ask(dead, {}), { allowed: false, reason: 'dead_or_recovering' });
  S.setPartySwapRulesForTest();

  // 满员夹具里萧遥逸已在队；把他的入队规则换给别人，造出「三人满、萧遥逸不在队」来测现场替换。
  const original = L.playerLedgerRules();
  t.after(() => L.setPlayerLedgerRulesForTest());
  const filler = original.partyJoins.find(rule => rule.characterId === XIAO && !rule.plotForced);
  const spare = 'liuchao.character.wu_er_lang';
  L.setPlayerLedgerRulesForTest({ ...original, partyJoins: [...original.partyJoins.filter(rule => rule !== filler), { eventId: filler.eventId, characterId: spare }] });
  assert.equal(S.occupiedCount(full), 3);
  assert.equal(S.occupyingMembers(full).has(XIAO), false);
  assert.deepEqual(ask(full, {}), { allowed: true, reason: 'swap_on_site' });
  for (const [recall, isFull, expected] of [
    [{ anytimeWhenNotFull: false, swapOnSiteWhenFull: true }, false, 'recall_unavailable'],
    [{ anytimeWhenNotFull: true, swapOnSiteWhenFull: false }, true, 'recall_unavailable'],
    [{ anytimeWhenNotFull: false, swapOnSiteWhenFull: true }, true, 'swap_on_site'],
    [{ anytimeWhenNotFull: true, swapOnSiteWhenFull: false }, false, 'not_full_direct'],
  ]) {
    S.setPartySwapRulesForTest({ ...rules, recall: { ...rules.recall, ...recall } });
    assert.equal(ask(isFull ? full : partial, {}).reason, expected, JSON.stringify({ recall, isFull }));
  }
  S.setPartySwapRulesForTest({ ...rules, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: ['lcq.event.s01_01'] }] });
  assert.deepEqual(ask(partial, {}), { allowed: false, reason: 'story_locked' });
});

test('剧情锁定段：起点完成后锁定，任一终点完成后解除；表为空不锁', t => {
  t.after(() => S.setPartySwapRulesForTest());
  assert.equal(S.storyLockOf(runtime(JOIN)), undefined);
  const a = { id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST, RESCUE] };
  const b = { id: 'lock.b', startEventId: RESCUE, endEventIds: [MEET] };
  S.setPartySwapRulesForTest({ ...rules, storyLocks: [a, b] });
  assert.equal(S.storyLockOf(runtime()), undefined);
  assert.equal(S.storyLockOf(runtime(TRUST)), undefined, '只完成终点不算锁定');
  assert.equal(S.storyLockOf(runtime(JOIN)).id, 'lock.a');
  assert.equal(S.storyLockOf(runtime(JOIN, TRUST)), undefined);
  assert.equal(S.storyLockOf(runtime(JOIN, RESCUE)).id, 'lock.b', '第二个终点解除 a，同一拍是 b 的起点');
  assert.equal(S.storyLockOf(runtime(JOIN, RESCUE, MEET)), undefined);
});

test('推导失败不当作空队放行，配置失败关闭入口且不锁', t => {
  t.after(() => S.setPartySwapRulesForTest());
  for (const kind of ['join', 'dismiss', 'recall']) {
    assert.deepEqual(S.swapAllowed({ chronicle: {} }, { kind, characterId: XIAO, locationId: HOME }), { allowed: false, reason: 'roster_unavailable' });
  }
  S.setPartySwapRulesForTest({ ...rules, enabled: true, storyLocks: [{ id: 'lock.a', startEventId: 'unknown', endEventIds: [TRUST] }] });
  assert.equal(S.partySwapEnabled(), false);
  assert.equal(S.storyLockOf(runtime(JOIN)), undefined);
  for (const kind of ['join', 'dismiss', 'recall']) {
    assert.deepEqual(S.swapAllowed(runtime(JOIN), { kind, characterId: XIAO, locationId: HOME }), { allowed: false, reason: 'invalid_rules' });
  }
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
      assert.equal(state.modId, 'lyl.taiquan_sacred_fruit');
      assert.ok(S.partyForcedMembers(state).has(XIAO));
      assert.equal(S.occupyingMembers(state).has(XIAO), false);
      return;
    }
    save = step(save, mods, n).save;
  }
  assert.fail('未走到太泉会合');
}));
