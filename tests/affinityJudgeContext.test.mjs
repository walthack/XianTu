// PR-F 裁判上下文：affinityPeopleOf 每人带五档档名（band），命中人物阶段时带筹码标签正文（leverage）；
// 判不准的阶段不带；不带好感上下限数字、阶段 id、未来事件、窗口关闭条件。挂的是测试配置（tests/fixtures/character-phases.han.json），不代表对吕雉的设定。
import test from 'node:test';
import assert from 'node:assert/strict';
import { scenario, id, end, han, rt, start, tiers, phases, raw, CONTENT_PACKS, textTable } from './characterPhasesFixture.mjs';

const T = await scenario('freeAction/ticket');
const eventId = 'lyl.event.han_palace_endgame_03_beat';
CONTENT_PACKS.characterPhases = phases;
Object.assign(CONTENT_PACKS.texts, textTable);

function present(from, patch) {
  const save = start(from), r = rt(save);
  r.activeEventIds = [eventId];
  r.events.find((e) => e.id === eventId).relatedCharacterIds = [id];
  patch?.(r);
  return save;
}
const lvZhi = (save) => T.affinityPeopleOf(save).find((p) => p.id === id);
const band = (key) => CONTENT_PACKS.texts[`affinity.band.${key}`];
const leverageTexts = raw.phases[0].leverage.map((tag) => textTable[`phase.leverage.${tag}`]);

test('每人带五档档名：好感在哪一档，band 就是那一档的正文', () => {
  for (const [favor, key] of [[tiers.grudge[1], 'veryLow'], [tiers.wary[1], 'low'], [0, 'neutral'], [tiers.trusted[0], 'high'], [tiers.sworn[0], 'veryHigh']]) {
    assert.equal(lvZhi(present(favor)).band, band(key), `好感 ${favor}`);
  }
  for (const person of T.affinityPeopleOf(present(0))) assert.ok(typeof person.band === 'string' && person.band, person.id);
});

test('命中阶段的筹码标签以正文进上下文（宫变未了）；阶段过去后不再带', () => {
  const before = lvZhi(present(10));
  assert.deepEqual(before.leverage, leverageTexts);
  const after = lvZhi(present(10, (r) => { r.completedEventIds = [end]; }));
  assert.equal(after.leverage, undefined, '宫变已了的阶段没有筹码标签');
});

test('判不准的阶段不带筹码：旧档在登记之前已离开汉宫关，那一拍有没有发生无从确认', () => {
  const save = present(10, (r) => {
    r.modId = 'lyg.dingtao_beijing';
    r.chronicle = [{ stageId: han }];
    r.characterPhases = { v: 1, seen: Object.fromEntries(raw.phases.map((p) => [p.id, 1])) };
  });
  const P = lvZhi(save);
  assert.ok(P, '人还在场');
  assert.equal(P.leverage, undefined);
  assert.ok(P.band, '档名照带：它只看真实好感');
});

test('不带上下限数字、阶段 id、筹码内部 id、未来事件与窗口关闭条件', () => {
  for (const save of [present(tiers.close[1]), present(tiers.close[1], (r) => { r.completedEventIds = [end]; })]) {
    const person = lvZhi(save), sent = JSON.stringify(person);
    assert.deepEqual(Object.keys(person).filter((key) => !['id', 'name', 'stance', 'band', 'leverage', 'relation', 'motive', 'identity', 'keyMemories', 'memories'].includes(key)), []);
    for (const leak of ['floor', 'ceiling', 'phaseIds', 'uncertain', 'hintTextId', 'closedWhen', 'han_coup', end, ...raw.phases.map((p) => p.id), ...raw.phases[0].leverage, ...Object.values(textTable).filter((text) => !leverageTexts.includes(text))])
      assert.ok(!sent.includes(leak), `带出了 ${leak}`);
    assert.ok(!/\d/.test(String(person.band) + (person.leverage || []).join('')), '档名与筹码里没有数字');
    assert.ok(!sent.includes(String(tiers.close[1])) && !sent.includes(String(tiers.wary[0])), '没有上下限数值');
  }
});

test('提示里说明 band 与 leverage 怎么用；请求体带的就是这份名单', () => {
  const section = T.impactsPromptSection(present(10));
  assert.match(section.system, /band是此人与玩家情分的粗档/);
  assert.match(section.system, /leverage是此人眼下握有、可以拿来谈的筹码/);
  assert.deepEqual(section.payload.affinityPeople.find((p) => p.id === id).leverage, leverageTexts);
});

test('编译门禁：筹码标签必须有正文（phase.leverage.<标签>），缺了编译报错', async () => {
  const { compileCharacterPhases } = await import('../scripts/content-pack-core-formats.mjs');
  const { stages } = await import('./characterPhasesFixture.mjs');
  const compileWith = (table) => compileCharacterPhases([{ packId: 'qingyu.characters', value: raw }], { stages, builtinStageIds: [...stages.keys()], textTable: table });
  const { ['phase.leverage.court_intel']: _dropped, ...missing } = textTable;
  await assert.rejects(async () => compileWith(missing), /phase\.leverage\.court_intel|court_intel/);
  await assert.doesNotReject(async () => compileWith(textTable));
});
