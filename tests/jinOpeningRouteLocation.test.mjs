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
  // 进线档 2026-12-09 整份重生后，起点是本关的开场地点（12-02 补的）；重生前的旧档停在上一关末尾的「南荒·碧鲮族」。
  assert.equal(save.角色.位置.描述, '南荒·南荒山谷');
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

// 这一关发生在建康的 9 拍也登记在建康（总策划 2026-12-09 22:05 第 2 条）：之前没登记，玩家自己走开（比如留在清远）后这些拍在外地照样能点完。
// 没登记的 5 拍是有意的：殇侯交代商号（人还在南荒）、返程（路上的拍）、晋都建康（靠完成后落点进城，登记了会在路上多出跨国「去建康」）、
// 秦桧再现／秦桧归入麾下（可选拍，从南荒一路带到建康，哪里都能谈）。
const IN_JIANKANG = ['xiaoyaoyi_arrives', 's07_01_old_case', 's07_04_zhuo_subdued', 's07_05_eight_steeds_informed', 's07_06_water_assassins',
  's07_07_dragon_hall', 's07_08_palace_escape', 's07_09_hengtang_ambush', 's07_10_dragon_fang'].map(id => `lcq.event.${id}`);
const NOT_REGISTERED = ['s07_00a_shanghou_trading_house', 's07_00b_return_north', 's07_00c_arrive_jiankang', 's07_debut_qinhui', 's07_qinhui_join'].map(id => `lcq.event.${id}`);
const stage07 = mods.find(mod => mod.manifest.id === 'lcq.stage_07_qingyuan_jiankang');

test('建康的 9 拍登记在建康；有意不登记的 5 拍没有地点；全关 20 拍都数到了', () => {
  const at = id => stage07.scenario.events.find(event => event.id === id).locationId;
  for (const id of IN_JIANKANG) assert.equal(at(id), JIANKANG, id);
  for (const id of NOT_REGISTERED) assert.equal(at(id), undefined, id);
  assert.equal(stage07.scenario.events.length, 20);
  assert.equal(stage07.scenario.events.filter(event => event.locationId).length, 15);
});

test('人走开到清远：登记后先回建康再做「水鬼暗杀」；没登记的旧事件（对照）在清远就做完了', async () => {
  const WATER = 'lcq.event.s07_06_water_assassins';
  let save = entry(), qingyuan;
  await withFixedHost(async () => {
    for (let n = 0; n < 30 && !done(save, 'lcq.event.xiao_opens_resources'); n++) { save = step(save, mods, n).save; if (save.角色.位置.locationId === QINGYUAN) qingyuan = structuredClone(save.角色.位置); }
  });
  assert.ok(done(save, 'lcq.event.xiao_opens_resources') && qingyuan);
  const away = () => { const copy = structuredClone(save); copy.角色.位置 = structuredClone(qingyuan); return copy; };
  await withFixedHost(async () => {
    let now = away();
    now = step(now, mods, 0).save;
    assert.equal(now.角色.位置.locationId, JIANKANG);
    assert.ok(!done(now, WATER), '第一手只是回建康');
    now = step(now, mods, 1).save;
    assert.ok(done(now, WATER));
    let old = away();
    delete rt(old).events.find(event => event.id === WATER).locationId;
    old = step(old, mods, 0).save;
    assert.equal(old.角色.位置.locationId, QINGYUAN);
    assert.ok(done(old, WATER));
  });
});

test('读档修补：旧档里建康 9 拍没有地点的一并补上', () => {
  const old = entry();
  for (const id of IN_JIANKANG) delete rt(old).events.find(event => event.id === id).locationId;
  assert.equal(LR.backfillStage07EventLocation(rt(old)), 9);
  for (const id of IN_JIANKANG) assert.equal(rt(old).events.find(event => event.id === id).locationId, JIANKANG);
  for (const id of NOT_REGISTERED) assert.equal(rt(old).events.find(event => event.id === id).locationId, undefined);
  assert.equal(LR.backfillStage07EventLocation(rt(old)), 0, '幂等');
});
