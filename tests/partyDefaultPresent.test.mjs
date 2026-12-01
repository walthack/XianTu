// 用户 2026-12-01 09:38 定（甲）：在队的人默认在场，路途卡「同行」也显示在队的人。
// 例外：权威暂留（进鬼王峒时凝羽留在峒外）、场景账明确记了去向的人。六朝测试 2026-11-30 报告 P1：晋、宋、秦进线档读入后小紫算离场、同行还是凝羽。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const P = await loadTs('../src/modules/scenarioMods/presence.ts');
const S = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const PL = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const saveOf = name => json(`tests/fixtures/checkpoints/${name}.json`).saves[0].存档数据;
const rt = save => save.世界.状态.剧本模组;
const XIAO_ZI = 'liuchao.character.xiao_zi', NING_YU = 'liuchao.character.ning_yu';

test('晋、宋、秦进线档：在队的人在场、在同行里，不在离场名单里；已离队的凝羽不沿用上一张路途卡', () => {
  for (const [line, party] of [['jin', ['小紫']], ['song', ['小紫']], ['qin', ['小紫']]]) {
    const save = saveOf(`formal-${line}-entry`), state = rt(save);
    assert.ok(Array.isArray(state.departedCast) && state.departedCast.includes(XIAO_ZI), `${line}：档里 departedCast 仍记着小紫（现象的来源）`);
    const departed = P.departedPresentNames(state);
    const present = S.computeScenarioPresence(save).presentNames;
    const companions = T.currentTravelCompanions(save, state);
    for (const name of party) {
      assert.ok(!departed.includes(name), `${line}：${name} 不该算离场`);
      assert.ok(present.has(name), `${line}：${name} 该在场`);
      assert.ok(companions.includes(name), `${line}：${name} 该在同行里`);
    }
    assert.ok(!PL.partyRoster(state).has(NING_YU) && !companions.includes('凝羽'), `${line}：凝羽已留村，不在同行里`);
    if (line === 'qin') assert.ok(!present.has('萧遥逸') && !companions.includes('萧遥逸'), '秦：萧遥逸收束后不跟来咸阳');
  }
});

test('例外：权威暂留的人不算在场；场景账明确记了离开的人不算在场', () => {
  const stay = saveOf('nanhuang-05b-inn-stay-before-rejoin'), state = rt(stay);
  assert.ok(PL.partyRoster(state).has(NING_YU), '凝羽在队');
  assert.ok(P.authoritativeAbsentCharacterIds(state).includes(NING_YU), '夹具：凝羽暂留峒外');
  assert.ok(!P.partyPresentCharacterIds(state).includes(NING_YU));
  assert.ok(P.departedPresentNames(state).includes('凝羽'));
  assert.ok(!S.computeScenarioPresence(stay).presentNames.has('凝羽'));
  assert.ok(!T.currentTravelCompanions(stay, state).includes('凝羽'));

  const song = saveOf('formal-song-entry'), s = rt(song);
  s.sceneLedger ||= { receipts: [], actors: {} };
  s.sceneLedger.actors[XIAO_ZI] = { name: '小紫', characterId: XIAO_ZI, status: 'departed', eventId: 'test.event', actionId: 'test' };
  assert.ok(P.departedPresentNames(s).includes('小紫'));
  assert.ok(!S.computeScenarioPresence(song).presentNames.has('小紫'));
});

test('不在队的人照旧：南荒进线档里小紫还没入队，不因这条规则在场', () => {
  const save = saveOf('formal-nanhuang-entry'), state = rt(save);
  assert.ok(!PL.partyRoster(state).has(XIAO_ZI));
  assert.ok(!S.computeScenarioPresence(save).presentNames.has('小紫'));
  for (const name of ['凝羽', '武二郎']) assert.ok(S.computeScenarioPresence(save).presentNames.has(name), name);
});
