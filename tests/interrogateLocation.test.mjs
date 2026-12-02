// 长安插曲关「审讯飞鸟萤子」一拍的地点改成和本关其余拍一样的「长安城」（lyg.location.changan）。
// 原先写「长安」（liuchao.location.changan）：真实模型下点「去长安」后模型把位置写回「长安城」，这一拍进不去（REPORT-并步试点真机验证-20261201 第三节）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const B = 'lyg.event.interrogate_feiniao_yingzi', STAGE = 'lyg.changgan_interlude';
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, travels: [] };
  for (let n = 0; n < 6000; n++) {
    const r = rt(save);
    if (r.modId === STAGE) {
      const first = R.getCurrentStoryEventActions(save)[0];
      if (first?.actionId.startsWith('travel:')) out.travels.push(`${focusOf(save)} ${first.actionId}`);
      if (focusOf(save) === B && !out.at) out.at = structuredClone(save);
    } else if (out.at) break;
    const next = step(save, mods, n);
    if (!next) break;
    save = next.save;
  }
  return out;
});

test('数据：这一拍的地点是长安城，和本关其余写了长安的拍同一个 id', () => {
  const events = W.mods.find(m => m.manifest.id === STAGE).scenario.events;
  assert.equal(events.find(e => e.id === B).locationId, 'lyg.location.changan');
  assert.deepEqual(events.filter(e => e.locationId === 'liuchao.location.changan').map(e => e.id), []);
});

// 2026-12-02 14 关补开场地点（tests/stageOpeningLocations.test.mjs）：本关开场地点写成长安城，进关时那一次「去长安」也没有了。
test('默认路线：轮到这一拍时人已在本拍地点，直接出审讯的入口，不用先「去长安」；本关进关就在长安城，一次都不用走', () => {
  assert.ok(W.at, '默认路线走得到这一拍');
  assert.deepEqual(R.getCurrentStoryEventActions(W.at).filter(a => a.eventId === B).map(a => a.actionId), ['record_feiniao_three_refusals']);
  assert.deepEqual(W.travels, []);
});

test('旧档：存档里这一拍还写着旧地点，读档换过来；已完成的不动；再读一次不变', () => {
  const old = structuredClone(W.at);
  rt(old).events.find(e => e.id === B).locationId = 'liuchao.location.changan';
  assert.ok(R.getCurrentStoryEventActions(old)[0].actionId.startsWith('travel:'), '旧档先出「去长安」');
  assert.equal(LR.repairChangganInterludeLocations(rt(old)), 1);
  assert.deepEqual(R.getCurrentStoryEventActions(old).filter(a => a.eventId === B).map(a => a.actionId), ['record_feiniao_three_refusals']);
  assert.equal(LR.repairChangganInterludeLocations(rt(old)), 0);
  const done = structuredClone(W.at);
  rt(done).events.find(e => e.id === B).locationId = 'liuchao.location.changan';
  rt(done).completedEventIds.push(B);
  assert.equal(LR.repairChangganInterludeLocations(rt(done)), 0);
});
