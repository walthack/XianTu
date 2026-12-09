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
