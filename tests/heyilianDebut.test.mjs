// 何漪莲补出场第一步（用户 2026-12-02 00:45 定「方案 C 一起上」，本批只做方案 A＋B＋清废稿残留）：
// A＝太泉下水道救人一拍做实在场；B＝汉宫政变夜一拍挂洛帮、文案写班超联络何漪莲备船（她本人不算在场）；
// 清理＝前四关开局预设「被救／25」、太泉核心关废稿四件套。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const HE = 'liuchao.character.he_yilian';
const YIN = 'liuchao.character.yin_fulan';
const LUOBANG = 'liuchao.faction.x3521715ccf';
const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const stage = id => json(`src/modules/scenarioMods/builtins/data/${id}.json`);
const event = (id, eventId) => stage(id).scenario.events.find(e => e.id === eventId);
const railContract = (rel, eventId) => json(rel).flatMap(p => p.contracts || []).find(c => c.eventId === eventId);

test('方案 A：下水道救人一拍何漪莲、尹馥兰在场，地点与同关行淫兽一拍相同', () => {
  const e = event('lyl.taiquan_afterfall', 'lyl.event.taiquan_afterfall_02_beat');
  assert.ok(e.relatedCharacterIds.includes(HE));
  assert.ok(e.relatedCharacterIds.includes(YIN));
  assert.equal(e.locationId, event('lyl.taiquan_afterfall', 'lyl.event.xingyin_beast_traps').locationId);
});

test('方案 A：文案与必达句按广源行弃子灭口写，不再是「被小紫弃」', () => {
  const e = event('lyl.taiquan_afterfall', 'lyl.event.taiquan_afterfall_02_beat');
  const contract = railContract('src/modules/contentPacks/packs/taiquan/rails.generated.json', e.id);
  assert.equal(contract.mustReach, e.axisBeat, '生成档必达句与事件 axisBeat 同一句');
  for (const text of [e.description, e.axisBeat, contract.mustReach]) {
    assert.doesNotMatch(text, /被小紫弃/);
    assert.match(text, /庞白鸿/);
    assert.match(text, /洛帮帮主/);
  }
  assert.deepEqual(contract.forbiddenInCanon, ['改写本拍原著结果', '提前演出后续剧情'], '不加新门禁');
});

test('方案 B：出宫拥立定陶王一拍挂洛帮，何漪莲不算在场；文案与必达句写班超联络她备船', () => {
  const e = event('lyl.han_palace_endgame', 'lyl.event.arrange_escape_route');
  assert.ok(e.relatedFactionIds.includes(LUOBANG));
  assert.ok(!e.relatedCharacterIds.includes(HE), 'relatedCharacterIds＝在场人物，她由班超另行联络');
  const contract = railContract('src/modules/contentPacks/packs/han/rail-extra-beats.json', e.id);
  for (const text of [e.description, contract.mustReach]) {
    assert.match(text, /拥立定陶王/);
    assert.match(text, /班超联络上洛帮帮主何漪莲/);
    assert.match(text, /津门河湾/);
  }
});

test('相识：下水道一拍之前的四关不再预设何漪莲「被救」，之后两关保留', () => {
  for (const id of ['lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap', 'lyl.taiquan_sacred_fruit', 'lyl.taiquan_afterfall']) {
    assert.ok(!stage(id).canon.playerRelationships.some(p => p.characterId === HE), id);
  }
  for (const id of ['lyl.luoyang_cloud_secret', 'lyl.han_palace_endgame']) {
    const p = stage(id).canon.playerRelationships.find(item => item.characterId === HE);
    assert.deepEqual([p?.relation, p?.favorability], ['被救', 25], id);
  }
});

test('太泉核心关：废稿四件套已清', () => {
  const d = stage('lyl.taiquan_core_conflict');
  assert.doesNotMatch(d.world.background, /何漪莲|尹馥兰/);
  assert.doesNotMatch(d.scenario.opening.text, /何漪莲|尹馥兰|愿意帮助你/);
  assert.ok(!d.scenario.opening.featuredCharacterIds.includes(YIN));
  assert.ok(!d.canon.playerRelationships.some(p => p.characterId === HE));
  assert.ok(!d.canon.relationships.some(r => r.fromCharacterId === HE || r.toCharacterId === HE));
});

test('何漪莲有姿态档案，且不带名册里的大将军府串档人设', async () => {
  const { STANCE_PROFILES, hasStanceProfile } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  assert.ok(hasStanceProfile('何漪莲'));
  const p = STANCE_PROFILES.find(item => item.names.includes('何漪莲'));
  const text = [...p.constant, ...Object.values(p.bands).flat()].join('');
  assert.match(text, /洛帮/);
  assert.doesNotMatch(text, /大将军|将军府|何进|娇蛮|刁蛮|任性|千金/);
});

test('何漪莲登下水道救人一拍的人物高光', () => {
  const highlights = json('src/modules/contentPacks/packs/characters/character-beats.json').highlights;
  assert.ok(highlights.some(h => h.name === '何漪莲' && h.eventIds.includes('lyl.event.taiquan_afterfall_02_beat')));
});

test('反例：隔离关 s06_02 没有被改挂', () => {
  const coup = stage('lyl.luoyang_coup');
  const e = coup.scenario.events.find(item => item.id === 'lyl.event.s06_02');
  assert.ok(!e.relatedCharacterIds.includes(HE));
  assert.equal(e.relatedFactionIds, undefined);
  assert.doesNotMatch(e.description, /津门河湾/);
  const p = coup.canon.playerRelationships.find(item => item.characterId === HE);
  assert.deepEqual([p?.relation, p?.favorability], ['救与被救', 5]);
});
