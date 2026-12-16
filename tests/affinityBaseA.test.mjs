import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const read = path => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const A = await loadTs('../src/modules/scenarioMods/affinityCaps.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const { evaluateLedgerCondition } = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const NY = 'liuchao.character.ning_yu', LMZ = 'liuchao.character.le_mingzhu';
const ningyu = Q.QUEST_LINES.find(l => l.id === 'line.char.ning_yu');
const bond = Q.QUEST_LINES.find(l => l.id === 'line.char.le_mingzhu.bond');
const pan = Q.QUEST_LINES.find(l => l.id === 'line.char.le_mingzhu');
const expectedStages = {
  'beat.ningyu.y3_fire': 'R1', 'beat.ningyu.y6_door': 'R2',
  'beat.lmz.l1_crow': 'R1', 'beat.lmz.l3_harpoon': 'R2', 'beat.lmz.l4_reunion': 'R2',
};
const rawLines = [
  ...read('mod-kit/quest-lines/lines.json').lines,
  ...read('src/modules/contentPacks/packs/qingyu/lines-ningyu.json'),
  ...read('src/modules/contentPacks/packs/qingyu/lines-lemingzhu.json'),
];
const ctx = (owner, affinity = 0, doneBeatIds = []) => ({
  completedEventIds: [], activeEventIds: [], presentActorIds: [], knownFactIds: [],
  chapterOrder: {}, currentChapterOrder: 0, affinity: { [owner]: affinity }, flags: {}, doneBeatIds,
});
function containsKey(value, key) {
  if (!value || typeof value !== 'object') return false;
  return Object.hasOwn(value, key) || Object.values(value).some(v => containsKey(v, key));
}
const requiresEvent = (beat, id) => assert.ok(beat.requires.all.some(c => c.eventDone === id), beat.id);

// a：既校验标记的精确集合，也走实际阶段求值器。
test('a: 两条线恰有指定的五个 keyStage', () => {
  const stages = lines => Object.fromEntries(lines.flatMap(l => l.beats.filter(b => b.keyStage).map(b => [b.id, b.keyStage])));
  assert.deepEqual(stages([ningyu, bond]), expectedStages);
  assert.deepEqual(stages(rawLines), expectedStages);
});
for (const [line, first] of [[bond, 'beat.lmz.l1_crow'], [ningyu, 'beat.ningyu.y3_fire']]) {
  test(`a: ${line.id} 好感达标仍须完成首个关键拍才到 R1`, () => {
    const owner = line.ownerCharacterIds[0];
    for (const affinity of [20, 100]) assert.equal(Q.relationStageOf(line, ctx(owner, affinity)), undefined);
    assert.equal(Q.relationStageOf(line, ctx(owner, 20, [first])), 'R1');
    assert.equal(Q.relationStageOf(line, ctx(owner, 19, [first])), undefined);
  });
}

test('b: 解析后的全部人物线 entry/requires/closeWhen 没有章节门', () => {
  for (const line of Q.QUEST_LINES.filter(l => l.kind === 'character')) {
    for (const [where, condition] of [
      ['entry', line.entry], ['closeWhen', line.closeWhen],
      ...line.beats.flatMap(b => [[`${b.id}.requires`, b.requires], [`${b.id}.closeWhen`, b.closeWhen]]),
    ]) assert.equal(containsKey(condition, 'canonChapterAtLeast'), false, `${line.id}.${where}`);
  }
});

test('c: 同场事件、解蛊条件与三条相识入口保留', () => {
  requiresEvent(ningyu.beats.find(b => b.id === 'beat.ningyu.y3_fire'), 'lcq.event.rainforest_black_shoal');
  for (const id of ['beat.ningyu.song_village_return', 'beat.ningyu.song_village_return_taiquan']) {
    requiresEvent(ningyu.beats.find(b => b.id === id), 'lcq.event.shanghou_cures_ice_gu');
  }
  for (const [line, owner] of [[ningyu, NY], [bond, LMZ], [pan, LMZ]]) {
    assert.deepEqual(line.entry, { acquaintedAtLeast: { actorId: owner, kind: 'encountered' } });
  }
});

test('d: 吕雉和月霜上限条目移除，其余十一条仍生效', () => {
  const caps = read('src/modules/contentPacks/packs/characters/profiles.json').affinityCaps;
  assert.equal(caps.length, 11);
  for (const [id, name] of [['liuchao.character.lv_zhi', '吕雉'], ['lcq.character.yue_shuang', '月霜']]) {
    assert.ok(!caps.some(c => c.entities.some(e => e.id === id)), id);
    assert.equal(A.affinityCapFor(name), null);
    assert.equal(A.affinityCapFor(id), null);
  }
  for (const [name, cap] of [['义姁', 39], ['鬼巫王', -10], ['蛇夫人', 19], ['泉玉姬', 19]]) {
    assert.equal(A.affinityCapFor(name, '陌生人')?.cap, cap, name);
  }
});

test('d: 人物线主人通用豁免读取配置开关，支持 id、名字和 displayName', () => {
  const config = GAME_NUMBERS.affinity.caps;
  assert.equal(config.liftForCharacterLineOwners, true);
  assert.equal(read('mod-kit/numbers-progress.json').affinity.caps.liftForCharacterLineOwners, true);
  assert.equal(read('mod-kit/game-numbers.qingyu.json').affinity.caps.liftForCharacterLineOwners, true);
  // 合成“已有上限又拥有人物线”的情况；同一入口开关两态必须行为不同。
  const synthetic = { names: ['凝羽', '乐明珠'], cap: 19, reason: 'test', liftedBy: 'test' };
  const previous = config.liftForCharacterLineOwners;
  A.AFFINITY_CAPS.push(synthetic);
  try {
    for (const [id, name] of [[NY, '凝羽'], [LMZ, '乐明珠']]) {
      config.liftForCharacterLineOwners = false;
      assert.equal(A.affinityCapFor(name, '陌生人'), synthetic);
      assert.equal(A.affinityCapFor(id, '陌生人'), synthetic);
      config.liftForCharacterLineOwners = true;
      assert.equal(A.affinityCapFor(name, '陌生人'), null);
      assert.equal(A.affinityCapFor(id, '陌生人'), null);
      assert.equal(A.affinityCapFor('test.unknown', '陌生人', name), null);
    }
    assert.equal(A.affinityCapFor('蛇夫人', '陌生人')?.cap, 19, '没有人物线的上限仍在');
  } finally {
    config.liftForCharacterLineOwners = previous;
    A.AFFINITY_CAPS.splice(A.AFFINITY_CAPS.indexOf(synthetic), 1);
  }
});

function maxGrant(beat) {
  const sum = effects => effects.filter(e => e.kind === 'affinityGrant').reduce((n, e) => {
    const weight = Q.LINE_RESOURCES.affinityWeights[e.weightId];
    assert.equal(typeof weight, 'number', `${beat.id}: ${e.weightId} 必须可解析`);
    return n + weight;
  }, 0);
  const actions = Object.values(beat.byAction || {});
  return sum(beat.onComplete) + (actions.length ? Math.max(...actions.map(sum)) : 0);
}
test('e: 解析后的每拍最高好感合计凝羽 26、乐明珠 25，红光见证 +2', () => {
  assert.deepEqual(ningyu.beats.map(maxGrant), [5, 6, 4, 0, 8, 1, 1, 1, 0, 0]);
  assert.equal(ningyu.beats.reduce((sum, b) => sum + maxGrant(b), 0), 26);
  assert.deepEqual([...pan.beats, ...bond.beats].map(maxGrant), [5, 5, 3, 5, 5, 2]);
  assert.equal([...pan.beats, ...bond.beats].reduce((sum, b) => sum + maxGrant(b), 0), 25);
  const redlight = bond.beats.find(b => b.id === 'beat.lmz.l5_redlight');
  const grant = redlight.byAction['act.lmz.l5.witness'].find(e => e.kind === 'affinityGrant');
  assert.deepEqual(grant, { kind: 'affinityGrant', actorId: LMZ, weightId: 'aff.w.lmz.redlight_witness' });
  assert.equal(Q.LINE_RESOURCES.affinityWeights[grant.weightId], 2);
  for (const [action, weight, value] of [
    ['act.lmz.promise_silence', 'aff.w.lmz.pan_promise', 5],
    ['act.lmz.hard_truth', 'aff.w.lmz.pan_hard_truth', 1],
  ]) {
    assert.equal(pan.beats[0].byAction[action].find(e => e.kind === 'affinityGrant').weightId, weight);
    assert.equal(Q.LINE_RESOURCES.affinityWeights[weight], value, '旧 mod-kit 线可解析包内权重');
  }
});

test('f: 五个关键拍不阶段自锁、不因章节关窗，只凭相识记录可进线', () => {
  for (const line of rawLines) for (const beat of line.beats.filter(b => b.id in expectedStages)) {
    assert.equal(containsKey(beat.requires, 'stageAtLeast'), false, beat.id);
    assert.equal(containsKey(beat.closeWhen, 'canonChapterAtLeast'), false, beat.id);
    const owner = line.ownerCharacterIds[0];
    const runtime = { flags: {}, acquaintances: { [owner]: { characterId: owner, kind: 'encountered' } } };
    const context = ctx(owner);
    context.ledger = (path, operator, value) => evaluateLedgerCondition({ path, operator, value }, runtime);
    assert.equal(Q.lineConditionMet(line.entry, context), true, `${beat.id}: 只相识、无事件或章节进度`);
    runtime.acquaintances = {};
    assert.equal(Q.lineConditionMet(line.entry, context), false, `${beat.id}: 未相识不开线`);
  }
});
