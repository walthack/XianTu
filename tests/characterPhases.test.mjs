import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compileContentPacks } from '../scripts/content-packs.mjs';
import {
  CONTENT_PACKS,
  raw,
  textTable,
  phases,
  stages,
  compile,
  scenario,
  id,
  han,
  ding,
  end,
  start,
  rt,
  npc,
  tiers,
  range,
} from './characterPhasesFixture.mjs';

const P = await scenario('characterPhases'),
  { tierOf } = await scenario('affinityLadder');
const floor = tiers.wary[0],
  ceiling = tiers.close[1];
const bounds = (s) => P.resolveCharacterPhases(s, id);
const saveAt = (state) => ({ 世界: { 状态: { 剧本模组: state } } });
test.beforeEach(() => {
  CONTENT_PACKS.characterPhases = structuredClone(phases);
});
test('生产表将态度、汉线数值上限与宫变窗口分开；done 条件编译为真实关 id', () => {
  for (const file of ['packs/characters/character-phases.json', 'generated/catalog.json']) {
    const data = JSON.parse(readFileSync(new URL('../src/modules/contentPacks/' + file, import.meta.url)));
    const production = data.characterPhases ?? data;
    assert.deepEqual(production.phases.filter(p => p.actorId === id).map(p => p.id), ['lv_zhi.attitude', 'lv_zhi.han_unsettled', 'lv_zhi.coup', 'lv_zhi.after_coup']);
    assert.ok(production.phases.filter(p => p.actorId === id).every(p => !p.ceilingTier && !p.floorTier));
    assert.equal(production.phases.find(p => p.id === 'lv_zhi.han_unsettled').ceiling, 80);
    assert.deepEqual(production.windows.find(w => w.id === 'han_coup'),
      (data.characterPhases ? phases : raw).windows[0]);
  }
  assert.equal(phases.phases[0].when[0].stageId, han);
  assert.equal(phases.windows[0].closedWhen[1].stageId, ding);
});
test('专属态度只允许无条件、下限连续覆盖且递增的单表，反向存在条件只认国家线结算', async () => {
  const first = { minTier: 'nemesis', textId: 'phase.lv_zhi.hint' };
  const next = { min: 0, textId: first.textId };
  const phase = { id: 'attitude', actorId: id, when: [], attitudeTiers: [first, next] };
  const check = (...rows) => compile({ ...raw, phases: rows });
  assert.deepEqual((await check(phase)).phases[0].attitudeTiers.map(t => t.min), [range.min, 0]);
  for (const attitudeTiers of [[], [next], [first, next, next], [first, { ...next, min: 0.5 }],
    [first, { ...next, minTier: 'trusted' }], [{ ...first, minTier: 'unknown' }]]) {
    await assert.rejects(check({ ...phase, attitudeTiers }), /attitude|minTier/);
  }
  await assert.rejects(check(phase, { ...phase, id: 'duplicate' }), /attitudeTiers/);
  await assert.rejects(check({ ...phase, when: raw.phases[0].when }), /attitudeTiers/);
  await assert.rejects(check({ ...phase, when: [{ ...raw.phases[0].when[0], negate: true }] }), /invalid condition/);
});
test('方向性区间只拦向外的增量，保留真实值与极低档', () => {
  const s = start(-75);
  assert.deepEqual(bounds(s).leverage, raw.phases[0].leverage);
  assert.equal(bounds(s).floor, range.min);
  assert.equal(bounds(s).ceiling, range.max);
  rt(s).completedEventIds = [end];
  const b = bounds(s);
  assert.deepEqual(
    [b.floor, b.ceiling, b.phaseIds, b.hintTextIds],
    [floor, ceiling, ['lv_zhi.after', 'lv_zhi.floor'], ['phase.lv_zhi.hint']],
  );
  assert.equal(npc(s).好感度, -75);
  assert.equal(tierOf(npc(s).好感度).id, 'grudge');
  for (const [from, delta, to, bound] of [
    [-75, -5, -75, 'floor'],
    [-75, 5, -70],
    [90, 5, 90, 'ceiling'],
    [90, -5, 85],
    [floor + 1, -5, floor, 'floor'],
    [ceiling - 1, 5, ceiling, 'ceiling'],
  ]) {
    const result = P.applyDirectionalBounds(from, delta, b);
    assert.deepEqual([result.to, result.bound], [to, bound]);
  }
  assert.equal(
    P.settleAffinityDelta(s, id, ceiling, 5, { staticCap: ceiling + 1, bypassWindow: true }).to,
    ceiling + 1,
  );
  assert.equal(P.settleAffinityDelta(s, id, range.max, 5, { bypassWindow: true }).to, range.max);
  for (const [index, min, max] of [
    [1, range.min, ceiling],
    [2, floor, range.max],
  ]) {
    CONTENT_PACKS.characterPhases.phases = [phases.phases[index]];
    assert.deepEqual([bounds(s).floor, bounds(s).ceiling], [min, max]);
  }
});
test('交集冲突只保留全局范围，查询不计数，结算记诊断', () => {
  const s = start();
  rt(s).completedEventIds = [end];
  CONTENT_PACKS.characterPhases.phases[2].floorTier = 'sworn';
  assert.equal(bounds(s).conflict, true);
  assert.equal(P.settleAffinityDelta(s, id, ceiling, 1).to, ceiling + 1);
  assert.equal(rt(s).affinityJudge.stats.phase_conflict, 1);
});
test('首次登记只补缺项，用编年史数组位置区分新档、旧档、烘焙缺拍和明确否定', () => {
  const visit = { type: 'stage', stageId: han, sequence: 800 };
  const s = saveAt({ modId: ding, chronicle: [visit] });
  assert.equal(P.stampCharacterPhases(s), phases.phases.length);
  rt(s).chronicle.push(visit);
  assert.equal(P.stampCharacterPhases(s), 0);
  assert.equal(rt(s).characterPhases.seen['lv_zhi.before'], 1);
  assert.deepEqual(
    bounds(s).uncertain,
    phases.phases.map((p) => p.id),
  );
  assert.deepEqual(bounds(s).leverage, []);
  assert.equal(bounds(s).ceiling, range.max);
  rt(s).characterPhases.seen['lv_zhi.before'] = 0;
  assert.deepEqual(bounds(s).leverage, raw.phases[0].leverage);
  Object.assign(rt(s), { modId: han, events: [] });
  assert.equal(bounds(s).uncertain.length, 3);
  CONTENT_PACKS.characterPhases.phases[0].when.push({ path: 'line.han.outcome', operator: 'exists' });
  assert.deepEqual(bounds(s).uncertain, ['lv_zhi.after', 'lv_zhi.floor']);
  rt(s).completedEventIds = [end];
  assert.deepEqual(bounds(s).uncertain, []);
  assert.equal(bounds(s).floor, floor);
  for (const file of ['modules/scenarioMods/loadRepairs', 'stores/gameStateStore']) {
    const src = readFileSync(new URL('../src/' + file + '.ts', import.meta.url), 'utf8');
    assert.match(src, /backfillSharedExperienceSuppress\((\w+)\);\s*stampCharacterPhases\(\1\);/);
  }
});
test('窗口按未过滤的世界事实关闭，不清空历史', () => {
  const s = start(ceiling);
  assert.deepEqual(P.windowClosed(s, 'han_coup'), { closed: false });
  for (const [index, patch] of [
    [0, { offscreenResolvedEventIds: [end], completedEventIds: [end] }],
    [1, { completedEventIds: ['lyg.event.s01_01'] }],
    [2, { flags: { 'character.liu_jian.status': 'dead' } }],
    [3, { flags: { 'line.han.outcome': 'unresolved' } }],
    [4, { flags: { 'character.lv_zhi.status': 'dead' } }],
  ]) {
    const copy = structuredClone(s);
    Object.assign(rt(copy), patch);
    assert.deepEqual(P.windowClosed(copy, 'han_coup'), { closed: true, by: phases.windows[0].closedWhen[index].path });
    assert.equal(npc(copy).好感度, ceiling);
  }
});
test('编译拒绝非法条件、档位、区间、人物、正文、作者意图与未停发共历的上限人物', async () => {
  for (const [patch, error] of [
    [{ when: [{ path: 'favor.' + id, operator: 'gte', value: tiers.trusted[0] }] }, /favor/],
    [{ when: [{ path: 'done.unknown', operator: 'eq', value: true }] }, /stage/],
    [{ ceilingTier: 'unknown' }, /tier/],
    [{ ceiling: 80 }, /ceiling/],
    [{ ceilingTier: undefined, ceiling: 80.5 }, /ceiling/],
    [{ ceilingTier: undefined, ceiling: range.max + 1 }, /ceiling/],
    [{ ceilingTier: undefined, ceiling: range.min - 1 }, /ceiling/],
    [{ ceilingTier: undefined, ceiling: 0, onAlreadyAbove: undefined }, /onAlreadyAbove/],
    [{ floorTier: 'sworn' }, /floor/],
    [{ onAlreadyAbove: undefined }, /onAlreadyAbove/],
    [{ actorId: 'unknown' }, /character/],
    [{ hintTextId: 'missing' }, /text/],
    [{ onAlreadyAbove: 'paired_consequence', consequenceEventId: end }, /negative/],
  ]) {
    const f = structuredClone(raw);
    Object.assign(f.phases[1], patch);
    await assert.rejects(compile(f), error);
  }
  for (const when of [
    [],
    raw.phases[2].when,
    [...raw.phases[2].when, { path: 'line.han.outcome', operator: 'exists' }],
  ]) {
    const f = structuredClone(raw);
    Object.assign(f.phases[2], { floorTier: 'sworn', when });
    await assert.rejects(compile(f), /floor > ceiling/);
  }
  const source = structuredClone(stages),
    event = source.get(han).scenario.events.find((e) => e.id === end);
  event.relatedCharacterIds = [id];
  delete event.sharedExperience;
  await assert.rejects(compile(raw, source), /suppress/);
  const numeric = structuredClone(raw);
  delete numeric.phases[1].ceilingTier;
  numeric.phases[1].ceiling = 80;
  await assert.rejects(compile(numeric, source), /suppress/);
  CONTENT_PACKS.characterPhases = await compile(numeric);
  const s = start(79);
  rt(s).completedEventIds = [end];
  assert.deepEqual(P.settleAffinityDelta(s, id, 79, 5), { to: 80, bound: 'ceiling', hintTextIds: ['phase.lv_zhi.hint'] });
  assert.equal(P.settleAffinityDelta(s, id, 82, 5).to, 82);
  event.consequences = [{ kind: 'affinityGrant', characterId: id, grade: 'normal' }];
  await compile(raw, source);
});
test('吕雉权威待命时关窗，即便当前场景仍记在场', async (t) => {
  const { playerLedgerRules } = await scenario('playerLedgerRules');
  const { appendStandbyRecord } = await scenario('partyLedger');
  const s = start(),
    openings = playerLedgerRules().partyOpenings;
  openings.push({ stageId: han, characterIds: [id] });
  t.after(() => openings.pop());
  rt(s).sceneLedger = { actors: { [id]: { characterId: id, status: 'present' } } };
  appendStandbyRecord(rt(s), id, 'dismiss');
  assert.deepEqual(P.windowClosed(s, 'han_coup'), { closed: true, by: 'absent.' + id });
});

test('汉宫夹具从独立 manifest 经完整内容包编译生成，编译不修改生产表', async t => {
  const packsDir = await mkdtemp(join(import.meta.dirname, '../_newbot_tmp/phase-pack-'));
  t.after(() => rm(packsDir, { recursive: true, force: true }));
  const pack = join(packsDir, 'characters');
  await mkdir(pack);
  const manifest = { schemaVersion: 1, id: 'qingyu.characters', characterPhases: ['phases.json'], texts: ['texts.json'] };
  for (const [file, data] of Object.entries({ manifest, phases: raw, texts: textTable })) {
    await writeFile(join(pack, file + '.json'), JSON.stringify(data));
  }
  const catalog = await compileContentPacks({ packsDir });
  assert.deepEqual(catalog.characterPhases, phases);
  assert.equal(catalog.texts[phases.windows[0].closedTextId], '这件事已经过去。');
});
