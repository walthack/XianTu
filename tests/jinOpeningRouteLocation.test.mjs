// 晋国第一关开头几拍的位置（总策划 2026-12-09 20:10 代定）：「返程」是路上的拍，位置显示「北上途中」；「晋都建康」完成时落到建康。
// 之前这几拍都没登记地点，正文已写到建康，顶栏还是「南荒·碧鲮族」（REPORT-8092-19279332）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const mods = await loadMainlineMods();
const entry = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/formal-jin-entry.json', import.meta.url), 'utf8')).saves[0].存档数据);
const RETURN = 'lcq.event.s07_00b_return_north', ARRIVE = 'lcq.event.s07_00c_arrive_jiankang', JIANKANG = 'liuchao.location.jiankang';
const done = (save, id) => (rt(save).completedEventIds || []).includes(id);
const walkUntil = async (save, id) => {
  await withFixedHost(async () => { for (let n = 0; n < 12 && !done(save, id); n++) save = step(save, mods, n).save; });
  assert.ok(done(save, id), `${id} 走得到`);
  return save;
};

test('返程一拍完成后位置是「北上途中」；晋都建康一拍完成后人在建康', async () => {
  assert.equal(V.storyRouteLocation(RETURN), '北上途中');
  const stage = mods.find(mod => mod.manifest.id === 'lcq.stage_07_qingyuan_jiankang');
  assert.equal(stage.scenario.events.find(event => event.id === ARRIVE).arrivalLocationId, JIANKANG);
  let save = entry();
  assert.equal(save.角色.位置.描述, '南荒·碧鲮族');
  save = await walkUntil(save, RETURN);
  assert.equal(save.角色.位置.描述, '中州·北上途中');
  save = await walkUntil(save, ARRIVE);
  assert.equal(save.角色.位置.描述, '晋·建康');
  assert.equal(save.角色.位置.locationId, JIANKANG);
});

test('读档修补：已在这一关、事件里没有落点的旧档补上；已完成的不补；别的关不动；幂等', async () => {
  const old = entry();
  delete rt(old).events.find(event => event.id === ARRIVE).arrivalLocationId;
  assert.equal(LR.backfillArrivalLocation(rt(old)), 1);
  assert.equal(rt(old).events.find(event => event.id === ARRIVE).arrivalLocationId, JIANKANG);
  assert.equal(LR.backfillArrivalLocation(rt(old)), 0, '幂等');
  const past = await walkUntil(entry(), ARRIVE);
  delete rt(past).events.find(event => event.id === ARRIVE).arrivalLocationId;
  assert.equal(LR.backfillArrivalLocation(rt(past)), 0, '已完成的拍不补');
  const other = entry();
  rt(other).modId = 'lcq.stage_08_jiankang_coup';
  delete rt(other).events.find(event => event.id === ARRIVE).arrivalLocationId;
  assert.equal(LR.backfillArrivalLocation(rt(other)), 0, '别的关不动');
});

// 「清远斩吴」「小紫现身」补事件地点（总策划 2026-12-09 21:06 代定第 3 条）：之前人在建康就能点「在清远斩杀吴行德」，到下一拍「王哲密信」才出「去清远」。
const KILL_WU = 'lcq.event.s07_02_kill_wu', XIAOZI = 'lcq.event.s07_03_xiaozi_appears', QINGYUAN = 'liuchao.location.qingyuan_jin';

test('清远斩吴、小紫现身登记在清远：斩吴完成时人已在清远，回建康的拍之前不离开', async () => {
  let save = await walkUntil(entry(), 'lcq.event.s07_01_old_case');
  assert.equal(save.角色.位置.locationId, JIANKANG);
  await withFixedHost(async () => { for (let n = 0; n < 6 && !done(save, KILL_WU); n++) save = step(save, mods, n).save; });
  assert.ok(done(save, KILL_WU));
  assert.equal(save.角色.位置.描述, '晋·清远');
  await withFixedHost(async () => { for (let n = 0; n < 6 && !done(save, XIAOZI); n++) { save = step(save, mods, n).save; assert.equal(save.角色.位置.locationId, QINGYUAN); } });
  assert.ok(done(save, XIAOZI));
});

test('读档修补：旧档里这两拍没有地点的补上；已完成的不补；别的关不动；幂等', async () => {
  const strip = save => { for (const id of [KILL_WU, XIAOZI]) delete rt(save).events.find(event => event.id === id).locationId; return save; };
  const old = strip(entry());
  assert.equal(LR.backfillStage07EventLocation(rt(old)), 2);
  assert.equal(rt(old).events.find(event => event.id === KILL_WU).locationId, QINGYUAN);
  assert.equal(LR.backfillStage07EventLocation(rt(old)), 0, '幂等');
  let past = entry();
  await withFixedHost(async () => { for (let n = 0; n < 14 && !done(past, KILL_WU); n++) past = step(past, mods, n).save; });
  assert.equal(LR.backfillStage07EventLocation(rt(strip(past))), 1, '已完成的斩吴不补，只补小紫现身');
  const other = strip(entry());
  rt(other).modId = 'lcq.stage_08_jiankang_coup';
  assert.equal(LR.backfillStage07EventLocation(rt(other)), 0, '别的关不动');
});
