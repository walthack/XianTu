// PR-03 宋线收束移回宋线内部（总策划 2026-12-16 16:12 定末拍＝lyl.event.xiaoyingzhou_cement_truce，水泥换休战）。
// 由复现测试 ④（repro04_song_taiquan_gate）的宋收束部分转成正式测试：
// - 只走宋线、宋战胜，做到宋线末拍即收束，不必进太泉；
// - 只做太泉股东大会、没走宋，宋不算收束。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';

const loaded = (async () => ({
  rules: await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts'),
  unlock: await loadTs('../src/modules/scenarioMods/lineUnlock.ts'),
  outcomes: await loadTs('../src/modules/scenarioMods/lineOutcomes.ts'),
  ledger: await loadTs('../src/modules/scenarioMods/identityLedger.ts'),
  repairs: await loadTs('../src/modules/scenarioMods/loadRepairs.ts'),
  rail: await loadTs('../src/modules/scenarioMods/canonRail.ts'),
  packs: await loadTs('../src/modules/contentPacks/index.ts'),
}))();

const CEMENT = 'lyl.event.xiaoyingzhou_cement_truce';
const TRAP10 = 'lyl.event.xiaoyingzhou_blacksea_trap_10_beat';
const MEET = 'lyl.event.taiquan_sacred_fruit_06';
const BOSS = 'lcq.event.s12_10_rescue_xiao';
const RESULT = 'scene.song_s12_10.result';
const XYZ = 'lyl.xiaoyingzhou_blacksea_trap';
const TQ = 'lyl.taiquan_sacred_fruit';

const entry = (stageId, eventId, sequence) => ({ id: 'chronicle.' + stageId + '.' + eventId, type: 'event', stageId, title: '', sequence });
const saveOf = ({ realm = { 名称: '坐照', 阶段: '初期' }, flags = {}, done = [] } = {}) => ({
  角色: { 属性: { 境界: realm } },
  世界: { 状态: { 剧本模组: { modId: 'lcq.stage_01', events: [], chronicle: done.map(([s, e], i) => entry(s, e, i + 1)), completedEventIds: [], flags: structuredClone(flags) } } },
});
const rt = s => s.世界.状态.剧本模组;
const songRules = rules => rules.playerLedgerRules().lineOutcomes.filter(r => r.lineId === 'song');

test('规则落点：宋两条判档规则与宋线卡 closedWhen 都挂在宋线内部末拍水泥换休战，不再挂太泉股东大会', async () => {
  const { rules, packs } = await loaded;
  assert.deepEqual(songRules(rules).map(r => [r.eventId, r.outcome]), [[CEMENT, 'resolved'], [CEMENT, 'unresolved']]);
  assert.deepEqual(songRules(rules).map(r => r.when), [
    [{ path: 'flags.' + RESULT, operator: 'eq', value: 'win' }],
    [{ path: 'flags.' + RESULT, operator: 'eq', value: 'lose' }],
  ]);
  const song = packs.CONTENT_PACKS.lineCompass.lines.find(l => l.lineId === 'song');
  assert.deepEqual(song.closedWhen, [{ path: 'done.' + CEMENT, operator: 'eq', value: true }]);
  assert.ok(!JSON.stringify(rules.playerLedgerRules().lineOutcomes).includes(MEET), '规则表收束档不再引用太泉股东大会');
});

for (const [result, tier] of [['win', 'resolved'], ['lose', 'unresolved']]) {
  test('只走宋线、宋战' + (result === 'win' ? '胜' : '败') + '：做到水泥换休战即写 ' + tier + ' 并收束，不进太泉', async () => {
    const { outcomes, ledger } = await loaded;
    const save = saveOf({ flags: { [RESULT]: result }, done: [[XYZ, BOSS], [XYZ, TRAP10]] });
    ledger.syncPlayerLedgers(rt(save));
    assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), undefined, '八臂收束还不是末拍');
    assert.equal(outcomes.lineClosed('song', rt(save)), false);
    rt(save).chronicle.push(entry(XYZ, CEMENT, 3));
    ledger.syncPlayerLedgers(rt(save));
    assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), tier);
    assert.equal(outcomes.lineClosed('song', rt(save)), true);
    assert.ok(outcomes.closedLineIds(rt(save)).includes('song'));
  });
}

test('只做太泉股东大会、没走宋：宋不算收束，太泉门的「≥1 线收束」不因此满足', async () => {
  const { outcomes, ledger, unlock } = await loaded;
  const save = saveOf({ done: [[TQ, MEET]] });
  ledger.syncPlayerLedgers(rt(save));
  assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), undefined);
  assert.equal(outcomes.lineClosed('song', rt(save)), false);
  assert.ok(!outcomes.closedLineIds(rt(save)).includes('song'));
  const st = unlock.lineUnlockStatus(save, 'taiquan');
  assert.ok(st.missing.includes('lines'), JSON.stringify(st));
});

test('太泉门的「≥1 线收束」只靠宋线满足：宋战胜并做到水泥换休战，没进太泉', async () => {
  const { ledger, unlock } = await loaded;
  const save = saveOf({ flags: { [RESULT]: 'win' }, done: [[XYZ, BOSS], [XYZ, CEMENT]] });
  ledger.syncPlayerLedgers(rt(save));
  const st = unlock.lineUnlockStatus(save, 'taiquan');
  assert.ok(!st.missing.includes('lines'), JSON.stringify(st));
  // PR-04：冰蛊项只看解蛊证据，这个夹具没解蛊，所以缺 deadline；线数一项仍只靠宋线满足
  assert.deepEqual(st.missing, ['deadline'], '境界坐照、宋已收束，没解蛊：只缺冰蛊一项');
});

test('缺胜负记录：做到水泥换休战不猜档、不写 line.song.outcome；按 closedWhen 兜底算收束，不永久锁死', async () => {
  const { outcomes, ledger } = await loaded;
  const save = saveOf({ done: [[XYZ, BOSS], [XYZ, CEMENT]] });
  ledger.syncPlayerLedgers(rt(save));
  assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), undefined);
  assert.equal(outcomes.lineClosed('song', rt(save)), true);
  rt(save).flags[RESULT] = 'unknown';
  ledger.syncPlayerLedgers(rt(save));
  assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), undefined, '非 win/lose 的值不当成任一档');
});

test('老档：已完成水泥换休战、有胜负记录、没做太泉股东大会的存档，读档修补后补写宋档；已写的档不回滚；不补发奖励', async () => {
  const { outcomes, repairs } = await loaded;
  for (const [result, tier] of [['win', 'resolved'], ['lose', 'unresolved']]) {
    const save = saveOf({ flags: { [RESULT]: result }, done: [[XYZ, BOSS], [XYZ, CEMENT]] });
    const bagBefore = JSON.stringify(save.角色.背包 ?? null);
    repairs.applyLoadRepairs(save);
    assert.equal(outcomes.readLineOutcome(rt(save).flags, 'song'), tier);
    assert.equal(JSON.stringify(save.角色.背包 ?? null), bagBefore, '不补发奖励');
    const again = structuredClone(save);
    repairs.applyLoadRepairs(save);
    assert.deepEqual(save, again, '幂等');
  }
  // 已写 resolved 的老档，即使胜负记录是 lose，也不回滚
  const kept = saveOf({ flags: { [RESULT]: 'lose', 'line.song.outcome': 'resolved' }, done: [[XYZ, CEMENT], [TQ, MEET]] });
  repairs.applyLoadRepairs(kept);
  assert.equal(outcomes.readLineOutcome(rt(kept).flags, 'song'), 'resolved');
});

test('老档：只做太泉股东大会、没走宋的存档，读档后宋仍不算收束', async () => {
  const { outcomes, repairs } = await loaded;
  const save = saveOf({ done: [[TQ, MEET]] });
  repairs.applyLoadRepairs(save);
  assert.equal(outcomes.lineClosed('song', rt(save)), false);
});

test('① 水泥换休战在小瀛洲关 rail 上、紧接八臂收束之后，是本关 rail 末拍；太泉圣果关 rail 从 taiquan_sacred_fruit_01 起', async () => {
  const { rail } = await loaded;
  const xyz = rail.CANON_RAIL_PROFILES.find(p => p.modId === XYZ).orderedEventIds;
  assert.equal(xyz.at(-1), CEMENT);
  assert.equal(xyz.at(-2), TRAP10);
  const extras = JSON.parse(await readFile(new URL('../src/modules/contentPacks/packs/song/rail-extra-beats.json', import.meta.url), 'utf8'));
  assert.ok(extras.some(x => x.modId === XYZ && x.afterEventId === TRAP10 && x.eventIds.includes(CEMENT)), 'rail-extra-beats 把水泥换休战挂在八臂收束之后');
  const tq = rail.CANON_RAIL_PROFILES.find(p => p.modId === TQ).orderedEventIds;
  assert.equal(tq[0], 'lyl.event.taiquan_sacred_fruit_01');
  assert.ok(!tq.includes(CEMENT));
});

test('② 宋线默认关链 stage_12 → … → 小瀛洲 → 太泉圣果；s12_10 是 stage_12 rail 上的必经拍，且没有 skipWhen', async () => {
  const { rail, packs } = await loaded;
  const s12 = rail.CANON_RAIL_PROFILES.find(p => p.modId === 'lcq.stage_12_jiangzhou_counterwar').orderedEventIds;
  assert.ok(s12.includes(BOSS));
  const data = async id => packs.applyContentPackOverlays(JSON.parse(await readFile(new URL('../src/modules/scenarioMods/builtins/data/' + id + '.json', import.meta.url), 'utf8')));
  const chain = [];
  for (let id = 'lcq.stage_12_jiangzhou_counterwar'; id && id !== TQ; id = (await data(id)).manifest.nextStageId) chain.push(id);
  assert.deepEqual(chain, ['lcq.stage_12_jiangzhou_counterwar', 'lyl.jiangzhou_retreat', 'lyl.lin_an_black_sea', 'lyl.lin_an_bridge', 'lyl.taiquan_expedition', XYZ]);
  const boss = (await data('lcq.stage_12_jiangzhou_counterwar')).scenario.events.find(e => e.id === BOSS);
  assert.equal(boss.critical, true);
  assert.equal(boss.skipWhen, undefined);
  const cement = (await data(XYZ)).scenario.events.find(e => e.id === CEMENT);
  assert.equal(cement.critical, true);
  assert.equal(cement.skipWhen, undefined);
});

test('③ song_yuntao_niaoren、song_shareholder_meet 两步仍挂太泉事件，本次不搬', async () => {
  const { packs } = await loaded;
  const steps = packs.CONTENT_PACKS.lineCompass.lines.find(l => l.lineId === 'song').steps;
  assert.deepEqual(steps.filter(s => ['song_yuntao_niaoren', 'song_shareholder_meet'].includes(s.id)).map(s => s.eventId),
    ['lyl.event.taiquan_sacred_fruit_04', MEET]);
});
