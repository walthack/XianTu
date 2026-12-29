// R-019（用户 2026-12-16 定）：大祭开始后，其余国家线按实际走到哪里结算，没完成、没开始的一律按失败。
// 包声明 world-events.json 的 settlesOpenLinesAs；开祭当下由 startWorldEvent 结算（整链测试与 qinEntryWiring 断言），syncLineOutcomes 里另有一遍旧档补写，本文件测的是后者。已收束的线（写过档的、只靠收束事件回读的）不动；太泉不判档不写。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const O = await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
const FESTIVAL = P.CONTENT_PACKS.worldEvents.find(x => x.id === 'heimohaiFestival');
const closer = id => P.CONTENT_PACKS.lineCompass.lines.find(l => l.lineId === id).closedWhen[0].path.slice('done.'.length);
const outcomes = rt => Object.fromEntries(Object.entries(rt.flags).filter(([k]) => k.startsWith('line.')));

test('大祭声明把未收束的判档线写成失败档', () => {
  assert.equal(FESTIVAL.settlesOpenLinesAs, 'unresolved');
});

test('旧档补写：没收束的判档线写 unresolved，已收束的不动，太泉不写', () => {
  // 南荒走完（无写档规则，靠收束事件回读）；宋打赢收束；晋、汉、唐、秦没完成
  const rt = { flags: { 'scene.song_s12_10.result': 'win' }, completedEventIds: [closer('nanhuang'), closer('song'), FESTIVAL.eventId] };
  assert.equal(O.syncLineOutcomes(rt), 5);
  assert.deepEqual(outcomes(rt), {
    'line.song.outcome': 'resolved', 'line.jin.outcome': 'unresolved', 'line.han.outcome': 'unresolved',
    'line.tang.outcome': 'unresolved', 'line.qin.outcome': 'unresolved',
  });
  assert.equal(O.lineClosed('nanhuang', rt), true);
  assert.equal(O.syncLineOutcomes(rt), 0, '重复同步不再改');
});

test('没开祭：未收束的线不写档', () => {
  const rt = { flags: {}, completedEventIds: [closer('nanhuang')] };
  assert.equal(O.syncLineOutcomes(rt), 0);
  assert.deepEqual(outcomes(rt), {});
});

test('开祭前已写失败档的线不重复写、不报拒写', () => {
  const rt = { flags: { 'line.song.outcome': 'unresolved', 'line.qin.outcome': 'unresolved' }, completedEventIds: [FESTIVAL.eventId] };
  assert.equal(O.syncLineOutcomes(rt), 4);
  assert.equal(rt.flags['line.song.outcome'], 'unresolved');
});
