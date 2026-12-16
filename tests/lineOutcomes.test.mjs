// 国家线收束档 T1（身份账设计稿 2026-10-25 §3.3 / §6）：flags 键 line.<lineId>.outcome，档位（两档）、判档线（太泉不判档）、只写一次、失败是否结束游戏读数值配置。规则均为测试夹具。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

// 顺序加载：并发 loadTs 会各自实例化 numbers.ts，热改 GAME_NUMBERS 就看不到同一份
const loaded = (async () => {
  const numbers = await loadTs('../src/modules/sceneModule/numbers.ts');
  const rules = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
  const mod = await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
  const log = await loadTs('../src/modules/diagnostics/log.ts');
  const store = await loadTs('../src/modules/diagnostics/store.ts');
  return { numbers, rules, mod, log, store };
})();
const modPromise = loaded.then(x => x.mod);
const rulesPromise = loaded.then(x => x.rules);
const numbersPromise = loaded.then(x => x.numbers);
/** 拒写须带码 LCQ-SAV-024 写持久日志 */
const logged = async (reason) => (await loaded).store.logStore.recent(100).filter(e => e.code === 'LCQ-SAV-024' && e.detail?.reason === reason);
const resetLog = async () => (await loaded).log.resetLogState();

const rules = (lineOutcomes) => ({ version: 1, identityGrants: [], identityRevokes: [], lineOutcomes });
const quiet = async (fn) => { const warn = console.warn; const seen = []; console.warn = (...a) => seen.push(a.join(' ')); try { return [await fn(), seen]; } finally { console.warn = warn; } };

test('收束事件写 line.<id>.outcome', async () => {
  const { syncLineOutcomes, lineOutcomeTiers, readLineOutcome } = await modPromise;
  const { GAME_NUMBERS } = await numbersPromise;
  assert.deepEqual([...lineOutcomeTiers()], GAME_NUMBERS.story.lineOutcome.tiers);
  assert.deepEqual([...lineOutcomeTiers()], ['resolved', 'unresolved']);
  const runtime = { flags: {}, completedEventIds: ['e.song.end'] };
  assert.equal(syncLineOutcomes(runtime, { rules: rules([{ eventId: 'e.song.end', lineId: 'song', outcome: 'resolved' }, { eventId: 'e.qin.end', lineId: 'qin', outcome: 'unresolved' }]) }), 1);
  assert.equal(runtime.flags['line.song.outcome'], 'resolved');
  assert.equal('line.qin.outcome' in runtime.flags, false);
  assert.equal(readLineOutcome({ line: { han: { outcome: 'unresolved' } } }, 'han'), 'unresolved');
  // 「没去」不是档位：无收束记录即 undefined
  assert.equal(readLineOutcome({}, 'tang'), undefined);
  // 跨关：编年史里的收束事件同样入账；重复同步幂等
  // 编年史条目只认已知事件 id（实体索引 kind=event），故取真实 id
  const QIN_END = 'lcq.event.s02_06';
  const later = { flags: {}, chronicle: [{ id: `chronicle.stage.qin.${QIN_END}`, type: 'event', stageId: 'stage.qin', title: '', sequence: 1 }] };
  const table = rules([{ eventId: QIN_END, lineId: 'qin', outcome: 'unresolved' }]);
  assert.equal(syncLineOutcomes(later, { rules: table }), 1);
  assert.equal(syncLineOutcomes(later, { rules: table }), 0);
  assert.equal(later.flags['line.qin.outcome'], 'unresolved');
});

test('writeOnce 时后写不覆盖', async () => {
  const { syncLineOutcomes, writeLineOutcome } = await modPromise;
  const { GAME_NUMBERS } = await numbersPromise;
  assert.equal(GAME_NUMBERS.story.lineOutcome.writeOnce, true);
  const runtime = { flags: {}, completedEventIds: ['e.jin.fail', 'e.jin.rescue'] };
  const table = rules([{ eventId: 'e.jin.fail', lineId: 'jin', outcome: 'unresolved' }, { eventId: 'e.jin.rescue', lineId: 'jin', outcome: 'resolved' }]);
  await resetLog();
  const [changed, warnings] = await quiet(() => syncLineOutcomes(runtime, { rules: table }));
  assert.equal(changed, 1);
  assert.equal(runtime.flags['line.jin.outcome'], 'unresolved');
  assert.ok(warnings.some(w => /writeOnce/.test(w)));
  const [hit] = await logged('writeOnce');
  assert.deepEqual({ lineId: hit.detail.lineId, outcome: hit.detail.outcome, prior: hit.detail.prior, eventId: hit.detail.eventId, module: hit.module },
    { lineId: 'jin', outcome: 'resolved', prior: 'unresolved', eventId: 'e.jin.rescue', module: 'lineOutcomes' });
  // 已有嵌套写法的值也算已收束
  const nested = { line: { tang: { outcome: 'unresolved' } } };
  const [wrote] = await quiet(() => writeLineOutcome(nested, 'tang', 'resolved'));
  assert.equal(wrote, false);
  assert.equal(nested['line.tang.outcome'], undefined);
});

test('outcome 不在 tiers 时拒写', async () => {
  const { syncLineOutcomes } = await modPromise;
  const runtime = { flags: {}, completedEventIds: ['e.han.end'] };
  await resetLog();
  const [changed, warnings] = await quiet(() => syncLineOutcomes(runtime, { rules: rules([{ eventId: 'e.han.end', lineId: 'han', outcome: 'triumph' }]) }));
  assert.equal(changed, 0);
  assert.equal('line.han.outcome' in runtime.flags, false);
  assert.ok(warnings.some(w => /tiers/.test(w)));
  const hits = await logged('tier');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].detail.lineId, 'han');
  assert.equal(hits[0].detail.outcome, 'triumph');
});

test('imperfect 不在 tiers 时拒写', async () => {
  const { syncLineOutcomes } = await modPromise;
  const { validatePlayerLedgerRules } = await rulesPromise;
  const { GAME_NUMBERS } = await numbersPromise;
  assert.equal(GAME_NUMBERS.story.lineOutcome.tiers.includes('imperfect'), false);
  const table = rules([{ eventId: 'lcq.event.charge_sudaji_fee', lineId: 'song', outcome: 'imperfect' }]);
  assert.ok(validatePlayerLedgerRules(table, { identities: [] }).some(e => /outcome 不在 story\.lineOutcome\.tiers：imperfect/.test(e)));
  const runtime = { flags: {}, completedEventIds: ['lcq.event.charge_sudaji_fee'] };
  await resetLog();
  const [changed] = await quiet(() => syncLineOutcomes(runtime, { rules: table }));
  assert.equal(changed, 0);
  assert.equal('line.song.outcome' in runtime.flags, false);
  const hits = await logged('tier');
  assert.equal(hits.length, 1);
  assert.equal(hits[0].detail.outcome, 'imperfect');
});

test('太泉不判档：非判档线拒写 line.<id>.outcome，记 LCQ-SAV-024（notJudged）', async () => {
  const { syncLineOutcomes, writeLineOutcome, judgedLineIds } = await modPromise;
  assert.equal(judgedLineIds().includes('taiquan'), false);
  const runtime = { flags: {}, completedEventIds: ['e.taiquan.end', 'e.song.end'] };
  const table = rules([{ eventId: 'e.taiquan.end', lineId: 'taiquan', outcome: 'resolved' }, { eventId: 'e.song.end', lineId: 'song', outcome: 'unresolved' }]);
  await resetLog();
  const [changed, warnings] = await quiet(() => syncLineOutcomes(runtime, { rules: table }));
  assert.equal(changed, 1, '判档线照写，太泉不写');
  assert.equal('line.taiquan.outcome' in runtime.flags, false);
  assert.equal(runtime.flags['line.song.outcome'], 'unresolved');
  assert.ok(warnings.some(w => /judgedLines/.test(w)));
  const hits = await logged('notJudged');
  assert.equal(hits.length, 1);
  assert.deepEqual({ lineId: hits[0].detail.lineId, outcome: hits[0].detail.outcome, eventId: hits[0].detail.eventId, module: hits[0].module },
    { lineId: 'taiquan', outcome: 'resolved', eventId: 'e.taiquan.end', module: 'lineOutcomes' });
  // 直接写入口同样拒写；未知线也不在判档集合里
  const flags = {};
  const [wrote] = await quiet(() => writeLineOutcome(flags, 'taiquan', 'unresolved'));
  const [wroteUnknown] = await quiet(() => writeLineOutcome(flags, 'chu', 'resolved'));
  assert.deepEqual([wrote, wroteUnknown, flags], [false, false, {}]);
  assert.equal((await logged('notJudged')).length, 3);
});

test('lineFailEndsGame 逐线读各线包 nation-lines.json 的 failEndsGame（G4），国家线默认失败可继续，太泉不判档', async () => {
  const { lineFailEndsGame, judgedLineIds } = await modPromise;
  const { FAIL_ENDS_GAME } = await loadTs('../src/modules/contentPacks/index.ts');
  const LINES = ['nanhuang', 'jin', 'song', 'han', 'tang', 'qin'];
  assert.deepEqual([...judgedLineIds()].sort(), [...LINES].sort());
  assert.deepEqual(Object.keys(FAIL_ENDS_GAME).sort(), [...LINES].sort());
  for (const lineId of LINES) assert.equal(lineFailEndsGame(lineId), false, lineId);
  assert.equal(lineFailEndsGame('taiquan'), false);
  // 原型链上的键不算配置
  assert.equal(lineFailEndsGame('constructor'), false);
  // 取 true 的读法（只有配置为 true 才结束）由 tests/syntheticLineAcceptance.test.mjs 用合成线包覆盖；numbers 热改不再能改它（numbersRegistry.test.mjs）
});

test('closedLineIds：按 judgedLines 顺序、非判档线手写也不算、tiers 过滤（太泉解锁设计稿 2026-10-27 §3 / §10-2）；入参是 runtime，逐条读 lineClosed', async () => {
  const { closedLineIds, judgedLineIds } = await modPromise;
  const flags = { 'line.qin.outcome': 'resolved', 'line.jin.outcome': 'unresolved', 'line.taiquan.outcome': 'resolved', 'line.chu.outcome': 'resolved', 'line.song.outcome': 'bogus' };
  // judgedLines 顺序（nanhuang, jin, song, han, tang, qin），不是 flags 写入顺序
  assert.deepEqual(closedLineIds({ flags }), judgedLineIds().filter(id => id === 'jin' || id === 'qin'));
  assert.deepEqual(closedLineIds({ flags }), ['jin', 'qin']);
  assert.deepEqual(closedLineIds({ flags }, ['resolved']), ['qin']);
  assert.deepEqual(closedLineIds({ flags }, ['unresolved']), ['jin']);
  assert.deepEqual(closedLineIds({ flags }, []), []);
  // 嵌套兜底与扁平键同口径；没有收束记录（没去 / 半路走掉）不算
  assert.deepEqual(closedLineIds({ flags: { line: { han: { outcome: 'unresolved' } } } }), ['han']);
  assert.deepEqual(closedLineIds({ flags: {} }), []);
  assert.deepEqual(closedLineIds(undefined), []);
  // 纯读：不写 flags
  const before = structuredClone(flags);
  closedLineIds({ flags });
  assert.deepEqual(flags, before);
});

const SONG_BOSS = 'lcq.event.s12_10_rescue_xiao';
const SONG_CLOSE = 'lyl.event.xiaoyingzhou_cement_truce'; // PR-03：宋收束末拍移回宋线内部（总策划 12-16 16:12 定）
const SONG_RESULT = 'scene.song_s12_10.result';

for (const [result, tier] of [['win', 'resolved'], ['lose', 'unresolved']]) {
  test(`宋线 ${result}：s12_10 完成不写档、不算收束；走到收束事件才写 ${tier}，可继续，重复及相反结果不覆盖`, async () => {
    const O = await modPromise;
    const runtime = { flags: { [SONG_RESULT]: result }, completedEventIds: [SONG_BOSS] };
    assert.equal(O.syncLineOutcomes(runtime), 0, '战斗打完还没到收束事件');
    assert.equal(O.readLineOutcome(runtime.flags, 'song'), undefined);
    assert.equal(O.lineClosed('song', runtime), false);
    assert.equal(O.nationClosedLineCount(runtime), 0);
    runtime.completedEventIds.push(SONG_CLOSE);
    assert.equal(O.syncLineOutcomes(runtime), 1);
    assert.equal(O.readLineOutcome(runtime.flags, 'song'), tier);
    assert.equal(O.lineClosed('song', runtime), true);
    assert.equal(O.lineClosed('song', runtime, { tiers: [tier] }), true);
    assert.equal(O.lineClosed('song', runtime, { tiers: [tier === 'resolved' ? 'unresolved' : 'resolved'] }), false);
    assert.equal(O.nationClosedLineCount(runtime), 1);
    assert.equal(O.lineFailEndsGame('song'), false);
    assert.equal(runtime.gameOver, undefined);
    assert.equal(O.syncLineOutcomes(runtime), 0);
    runtime.flags[SONG_RESULT] = result === 'win' ? 'lose' : 'win';
    await quiet(() => assert.equal(O.syncLineOutcomes(runtime), 0));
    assert.equal(O.readLineOutcome(runtime.flags, 'song'), tier);
  });
}

test('宋线判档规则的事件就是线卡 closedWhen 的收束事件，两处不许错开', async () => {
  const PL = await rulesPromise;
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const song = CONTENT_PACKS.lineCompass.lines.find(line => line.lineId === 'song');
  assert.deepEqual(song.closedWhen, [{ path: `done.${SONG_CLOSE}`, operator: 'eq', value: true }]);
  assert.deepEqual(PL.playerLedgerRules().lineOutcomes.filter(r => r.lineId === 'song').map(r => r.eventId), [SONG_CLOSE, SONG_CLOSE]);
});

test('旧档无战斗结果：JSON 往返后走到收束事件也不猜档，lineClosed 与计数按 closedWhen 兜底', async () => {
  const O = await modPromise;
  const runtime = JSON.parse(JSON.stringify({ flags: {}, completedEventIds: [SONG_BOSS] }));
  assert.equal(O.syncLineOutcomes(runtime, { backfilled: true }), 0);
  assert.equal(O.lineClosed('song', runtime), false);
  assert.equal(O.nationClosedLineCount(runtime), 0);
  runtime.completedEventIds.push(SONG_CLOSE);
  const before = structuredClone(runtime);
  assert.equal(O.syncLineOutcomes(runtime, { backfilled: true }), 0);
  assert.equal(O.readLineOutcome(runtime.flags, 'song'), undefined);
  assert.equal(O.lineClosed('song', runtime), true);
  assert.equal(O.nationClosedLineCount(runtime), 1);
  assert.deepEqual(runtime, before, '不修改旧档也不补猜胜负');
  runtime.flags[SONG_RESULT] = 'unknown';
  assert.equal(O.syncLineOutcomes(runtime), 0);
  assert.equal(O.readLineOutcome(runtime.flags, 'song'), undefined);
});

test('无 when 的秦 qin_close_default 保持写 unresolved，重复同步不改写', async () => {
  const O = await modPromise;
  const runtime = { completedEventIds: ['liuchao.event.qin_close_default'] };
  assert.equal(O.syncLineOutcomes(runtime), 1);
  assert.equal(O.readLineOutcome(runtime.flags, 'qin'), 'unresolved');
  assert.equal(O.syncLineOutcomes(runtime), 0);
});

test('通用 when：账本条件全满足且场景旗标兼容嵌套；不命中不创建 flags', async () => {
  const O = await modPromise;
  const table = rules([{ eventId: SONG_BOSS, lineId: 'song', outcome: 'resolved', when: [
    { path: `done.${SONG_BOSS}`, operator: 'eq', value: true },
    { path: 'identity.liuchao.identity.song.feiniao', operator: 'eq', value: true },
    { path: `flags.${SONG_RESULT}`, operator: 'eq', value: 'win' },
  ] }]);
  const runtime = { completedEventIds: [SONG_BOSS] };
  assert.equal(O.syncLineOutcomes(runtime, { rules: table }), 0);
  assert.equal(runtime.flags, undefined);
  runtime.flags = { scene: { song_s12_10: { result: 'win' } } };
  assert.equal(O.syncLineOutcomes(runtime, { rules: table }), 0, 'when 条件按 AND');
  runtime.playerIdentities = { 'liuchao.identity.song.feiniao': { status: 'active' } };
  assert.equal(O.syncLineOutcomes(runtime, { rules: table }), 1);
});

test('when 规则表类型校验：条件数组可省略，拒绝错误结构', async () => {
  const PL = await rulesPromise;
  const base = { eventId: SONG_BOSS, lineId: 'song', outcome: 'resolved' };
  for (const when of [null, {}, [null], [{ path: 1, operator: 'eq' }], [{ path: 'flags.scene.test', operator: 'bogus' }]]) {
    assert.ok(PL.validatePlayerLedgerRules(rules([{ ...base, when }])).some(e => e.includes('when 须为账本条件数组')));
  }
  assert.deepEqual(PL.validatePlayerLedgerRules(PL.playerLedgerRules()), []);
});
