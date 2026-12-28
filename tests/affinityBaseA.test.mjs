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

test('PR-C: 旧上限清空，九人防备留在姿态档案，苏妲己冲突未裁定', () => {
  const { stance, affinityCaps } = read('src/modules/contentPacks/packs/characters/profiles.json');
  assert.deepEqual(affinityCaps, []);
  assert.deepEqual(A.AFFINITY_CAPS, []);
  const profile = id => stance.find(p => p.entities.some(e => e.id === id));
  for (const [id, name, guard] of [
    ['liuchao.character.yi_xin', '义姁', /太后，不是主角.*医者而非后宫成员.*私下仍守分寸/],
    ['liuchao.character.hu_fu_ren', '胡夫人', /危及太后/],
    ['liuchao.character.qi_yu_xian', '齐羽仙', /双面间谍/],
    ['liuchao.character.su_daji', '苏妲己', /拉锯/],
    ['lyg.character.np060', '黛绮丝', /教门利益/],
    ['liuchao.character.a_jiman_bana', '阿姬曼·芭娜', /家园族人/],
    ['lcq.enemy.gui_wu_wang', '鬼巫王', /赐予秩序/],
    ['liuchao.character.jing_li', '惊理', /绝对强者/],
    ['lyg.character.she_fu_ren', '蛇夫人', /投奔前/],
  ]) {
    assert.match(profile(id).constant.join(''), guard);
    for (const key of [id, name]) {
      assert.equal(A.affinityCapFor(key, '陌生人'), null, key);
      assert.equal(A.formatAffinityCap(key, '陌生人'), '', key);
    }
  }
  assert.match(profile('liuchao.character.su_daji').note, /#113.*C06.*冲突.*待用户裁定/);
  assert.doesNotMatch(profile('liuchao.character.jian_yu_ji').constant.join(''), /亲密线属正典留白|不得续写/);
});

test('d: 感情线主人通用豁免读取配置开关，支持 id、名字和 displayName', () => {
  const config = GAME_NUMBERS.affinity.caps;
  assert.equal(config.liftForRomanceLineOwners, true);
  assert.equal(read('mod-kit/numbers-progress.json').affinity.caps.liftForRomanceLineOwners, true);
  assert.equal(read('mod-kit/game-numbers.qingyu.json').affinity.caps.liftForRomanceLineOwners, true);
  // 合成“已有上限又拥有人物线”的情况；同一入口开关两态必须行为不同。
  const synthetic = { names: ['凝羽', '乐明珠', '蛇夫人'], cap: 19, reason: 'test', liftedBy: 'test' };
  const previous = config.liftForRomanceLineOwners;
  A.AFFINITY_CAPS.push(synthetic);
  try {
    for (const [id, name] of [[NY, '凝羽'], [LMZ, '乐明珠']]) {
      config.liftForRomanceLineOwners = false;
      assert.equal(A.affinityCapFor(name, '陌生人'), synthetic);
      assert.equal(A.affinityCapFor(id, '陌生人'), synthetic);
      config.liftForRomanceLineOwners = true;
      assert.equal(A.affinityCapFor(name, '陌生人'), null);
      assert.equal(A.affinityCapFor(id, '陌生人'), null);
      assert.equal(A.affinityCapFor('test.unknown', '陌生人', name), null);
    }
    assert.equal(A.affinityCapFor('蛇夫人', '陌生人'), synthetic, '非感情线主人不豁免合成上限');
  } finally {
    config.liftForRomanceLineOwners = previous;
    A.AFFINITY_CAPS.splice(A.AFFINITY_CAPS.indexOf(synthetic), 1);
  }
});

test('d: 豁免只认线数据的 romance，普通人物线的主人照旧受上限', () => {
  const marked = Q.QUEST_LINES.filter(l => l.romance).map(l => l.id).sort();
  assert.deepEqual(marked, ['line.char.le_mingzhu.bond', 'line.char.ning_yu']);
  const plain = { kind: 'character', ownerCharacterIds: [NY] };
  assert.deepEqual([...A.romanceLineOwnerNames([plain])], [], '只有 kind=character 不豁免');
  assert.ok(A.romanceLineOwnerNames([{ ...plain, romance: true }]).has('凝羽'));
  const table = read('mod-kit/quest-lines/lines.json'), side = table.lines.find(l => l.kind === 'side');
  side.romance = true;
  assert.throws(() => Q.parseQuestLines(table), /invalid romance/);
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

// g／h：旧档错过的关键拍补做，只补阶段、不补好感（规则库 R-063）；从读档修补走到正式结算和下一次推进。
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const packs = await loadTs('../src/modules/contentPacks/index.ts');
const rt = await loadTs('../src/modules/scenarioMods/runtime.ts');
const rail = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const loadRepairs = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const HARPOON = 'beat.lmz.l3_harpoon';
const runtimeOf = save => save.世界.状态.剧本模组;
const affinityOf = save => save.社交.关系[LMZ].好感度;
function harpoonSave(questLineState) {
  const beat = bond.beats.find(b => b.id === HARPOON);
  const mod = packs.applyContentPackOverlays(read(`src/modules/scenarioMods/builtins/data/${beat.stageId}.json`));
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod));
  const r = runtimeOf(save), loc = r.canon.locations.find(l => l.id === beat.locationId);
  r.currentChapterId = rail.getCanonRailProfile(r)?.chapterId ?? r.chapters[0].id;
  r.activeEventIds = ['lcq.event.pull_harpoon_lemingzhu'];
  r.completedEventIds = []; r.affinityGrantedEventIds = []; r.worldTurn = 10;
  save.角色.位置 = { 描述: loc.name, 地点ID: loc.id, x: loc.coordinates?.x ?? 0, y: loc.coordinates?.y ?? 0 };
  save.社交.关系[LMZ] = { ...save.社交.关系[LMZ], 角色ID: LMZ, 名字: '乐明珠', 好感度: 55 };
  (r.acquaintances ||= {})[LMZ] = { characterId: LMZ, kind: 'encountered' };
  r.questLineState = { version: 1, receipts: { 'beat.lmz.l1_crow': { receiptId: 'old', turn: 1, outcome: 'success' } }, ...questLineState };
  loadRepairs.applyLoadRepairs(save);
  return save;
}
const harpoonActions = save => rt.getCurrentStoryExplorationActions(save)
  .filter(a => a.eventId === 'lcq.event.pull_harpoon_lemingzhu_ins_lmz_harpoon');
const harpoonWeights = [['act.lmz.l3.pull', 'aff.w.lmz.harpoon_pull'], ['act.lmz.l3.bandage', 'aff.w.lmz.harpoon_bandage']];
for (const hostDelta of [undefined, 12]) {
  test(`g: 旧档错过的拔叉拍读档后可补做，记关键拍、好感不变（模型评估 ${hostDelta ?? '无'}）`, () => {
    for (const [actionId] of harpoonWeights) {
      const save = harpoonSave({ expired: { [HARPOON]: 7 } });
      const state = runtimeOf(save).questLineState;
      assert.equal(state.expired[HARPOON], undefined, '过期已清，可以补做');
      assert.equal(state.missed[HARPOON], 7, '留下曾错过标记');
      loadRepairs.applyLoadRepairs(save);
      assert.equal(runtimeOf(save).questLineState.missed[HARPOON], 7, '再读一次档，标记不变');
      const selection = harpoonActions(save).find(a => a.actionId === actionId);
      assert.ok(selection, actionId);
      const before = affinityOf(save);
      runtimeOf(save).worldTurn++;
      const result = rt.recordStoryEventStructuredAction(save, { ...selection, ...(hostDelta === undefined ? {} : { lineAffinityDelta: hostDelta }) });
      assert.equal(result.completed, true);
      const next = rt.advanceScenarioRuntime(save).saveData, after = runtimeOf(next).questLineState;
      assert.equal(affinityOf(next), before, '补做和随后的推进都不加好感');
      assert.equal(after.receipts[HARPOON].outcome, 'success', '记入关键拍');
      assert.deepEqual(after.affinityChanges || [], []);
      assert.equal(after.missed[HARPOON], 7);
      const context = ctx(LMZ, before, Object.keys(after.receipts));
      assert.equal(Q.relationStageOf(bond, context), 'R1', '重逢拍没做，还到不了 R2');
      context.doneBeatIds.push('beat.lmz.l4_reunion');
      assert.equal(Q.relationStageOf(bond, context), 'R2', '补做的拔叉拍算数');
      assert.equal(Q.relationStageOf(bond, { ...context, doneBeatIds: context.doneBeatIds.filter(id => id !== HARPOON) }), 'R1');
    }
  });
}
test('h: 没错过的拔叉拍正常首次完成，照配置加好感', () => {
  for (const [actionId, weightId] of harpoonWeights) {
    const save = harpoonSave({}), selection = harpoonActions(save).find(a => a.actionId === actionId);
    assert.equal(runtimeOf(save).questLineState.missed, undefined);
    assert.ok(selection, actionId);
    const before = affinityOf(save);
    runtimeOf(save).worldTurn++;
    assert.equal(rt.recordStoryEventStructuredAction(save, selection).completed, true);
    const next = rt.advanceScenarioRuntime(save).saveData;
    assert.equal(affinityOf(next), before + Q.LINE_RESOURCES.affinityWeights[weightId]);
    assert.ok(runtimeOf(next).questLineState.receipts[HARPOON]);
  }
});
test('i: 原事件已走完的旧档——人回到海神庙、乐明珠在场可补做拔叉且不加好感；离开海神庙就不出（现状，离场后的补法留给 PR-D）', () => {
  const HOST = 'lcq.event.pull_harpoon_lemingzhu';
  const finished = () => {
    const save = harpoonSave({ expired: { [HARPOON]: 7 } }), r = runtimeOf(save);
    r.activeEventIds = [];
    (r.chronicle ||= []).push({ id: 'chronicle.prev.' + HOST, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });
    loadRepairs.applyLoadRepairs(save);
    return save;
  };
  const save = finished(), [selection] = harpoonActions(save);
  assert.ok(selection, '原事件已完成、不再激活，仍可补做');
  const before = affinityOf(save);
  runtimeOf(save).worldTurn++;
  assert.equal(rt.recordStoryEventStructuredAction(save, selection).completed, true);
  const next = rt.advanceScenarioRuntime(save).saveData;
  assert.equal(affinityOf(next), before);
  assert.equal(runtimeOf(next).questLineState.receipts[HARPOON].outcome, 'success');

  const away = finished(), r = runtimeOf(away);
  const elsewhere = r.canon.locations.find(l => l.id !== bond.beats.find(b => b.id === HARPOON).locationId && l.coordinates);
  away.角色.位置 = { 描述: elsewhere.name, 地点ID: elsewhere.id, x: elsewhere.coordinates.x, y: elsewhere.coordinates.y };
  assert.deepEqual(harpoonActions(away), []);
  assert.equal(r.questLineState.missed[HARPOON], 7, '曾错过标记留着，回到场景仍可补');
});
