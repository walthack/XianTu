// PR-F 检定的关系修正：对象好感所在的五档给难度 +2..−2；只有 relationCheck 为真的行动类吃；判定卡带难度分解；旧档没有分解的卡照旧。
// 低好感的 give／cast 仍按 needsGoodwill 拒绝（final.md 第 6 节第 3 条：不改规则，只把现有行为钉住）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { load, makeSave, mods, ticket, itemEntry, runJudged, profileOf, NING_YU, DUAN_QIANG } from './freeActionFixture.mjs';

const tier = await load('../src/modules/scenarioMods/freeAction/dangerTier.ts');
const { CONTENT_PACKS } = await load('../src/modules/contentPacks/index.ts');
const engine = mods.judgement;
const N = () => mods.numbers.GAME_NUMBERS;
const cfg = () => mods.config.freeActionConfig();
const spec = (cls, variant) => mods.config.variantSpecOf(cls, variant);
const sum = (parts) => parts.reduce((total, part) => total + part.value, 0);
const issue = (save, tk) => {
  const prepared = mods.plan.prepareFreeAction(save, tk, {});
  assert.equal(prepared.kind, 'issued', JSON.stringify(prepared));
  return prepared.proposal;
};
const withFavor = (favor, extra = {}) => makeSave({ present: [NING_YU], favor: { [NING_YU]: favor }, ...extra });
// 五档各取一个值：档界两侧已在 affinityBands.test.mjs 覆盖
const BAND_ROWS = [[-80, 'veryLow', 2], [-30, 'low', 1], [0, 'neutral', 0], [50, 'high', -1], [90, 'veryHigh', -2]];

test('言语类吃关系修正：五档各 +2／+1／0／−1／−2，判定卡难度＝基础＋修正，分解求和等于难度', () => {
  const base = spec('verbal', 'threaten').difficulty;
  for (const [favor, band, modifier] of BAND_ROWS) {
    const proposal = issue(withFavor(favor), ticket('verbal', 'threaten', NING_YU));
    assert.equal(proposal.difficulty.value, base + modifier, `好感 ${favor}`);
    assert.equal(sum(proposal.difficultyParts), proposal.difficulty.value, '分解求和等于难度');
    assert.deepEqual(proposal.difficultyParts[0], { label: CONTENT_PACKS.texts['free.judgement.difficulty.base'], value: base, source: 'base' });
    const relation = proposal.difficultyParts.filter((part) => part.source === 'relation');
    if (!modifier) assert.deepEqual(relation, [], '中性档修正为 0，不出这一条');
    else assert.deepEqual(relation, [{ label: `与凝羽的情分（${CONTENT_PACKS.texts[`affinity.band.${band}`]}）`, value: modifier, source: 'relation' }]);
  }
});

test('施术类吃关系修正（高、极高档；低好感的施术在闸门就被拒，见下）', () => {
  const base = spec('cast', 'bandage').difficulty;
  for (const [favor, modifier] of [[0, 0], [50, -1], [90, -2]]) {
    const save = withFavor(favor, { items: { 'lcq.item.jinchuang_yao': itemEntry('lcq.item.jinchuang_yao') } });
    const tk = ticket('cast', 'bandage', NING_YU, { itemId: 'lcq.item.jinchuang_yao' });
    const spec0 = spec('cast', 'bandage');
    assert.equal(tier.adjustedDifficulty(save, tk, spec0), base + modifier, `好感 ${favor}`);
    assert.equal(sum(tier.difficultyPartsOf(save, tk, spec0)), base + modifier);
  }
});

test('肢体冲突不吃关系修正：好感再高再低，难度都是基础值，分解只有基础一条', () => {
  const base = spec('physical', 'attack').difficulty;
  for (const [favor] of BAND_ROWS) {
    const proposal = issue(withFavor(favor), ticket('physical', 'attack', NING_YU));
    assert.equal(proposal.difficulty.value, base, `好感 ${favor}`);
    assert.deepEqual(proposal.difficultyParts.map((part) => part.source), ['base']);
  }
});

test('无对象的票不吃关系修正：场面类只有基础与地点危险档', () => {
  const field = ticket('field', 'scene_act', null), save = withFavor(90);
  assert.deepEqual(tier.difficultyModifiers({ save, spec: spec('field', 'scene_act'), ticket: field, tier: 'safe' }), []);
  save.角色.位置.locationId = 'lyg.location.daming_palace';
  const proposal = issue(save, field), shift = cfg().classes.field.dangerTierShift.fortress;
  assert.deepEqual(proposal.difficultyParts.map((part) => [part.source, part.value]), [['base', spec('field', 'scene_act').difficulty], ['dangerTier', shift]]);
  assert.equal(sum(proposal.difficultyParts), proposal.difficulty.value);
});

test('对象没有关系记录时不出关系修正', () => {
  const save = withFavor(90), stranger = ticket('verbal', 'threaten', 'liuchao.character.nobody_here');
  assert.deepEqual(tier.difficultyModifiers({ save, spec: spec('verbal', 'threaten'), ticket: stranger, tier: 'safe' }), []);
});

test('relationCheck 开关在配置里：默认 verbal／cast 开，physical／solo／field 关；关掉言语、打开肢体，修正跟着变', () => {
  const classes = cfg().classes;
  assert.deepEqual(Object.fromEntries(Object.entries(classes).filter(([, raw]) => raw.relationCheck !== undefined).map(([cls, raw]) => [cls, raw.relationCheck])),
    { physical: false, verbal: true, cast: true, solo: false, field: false });
  const save = withFavor(90), verbal = ticket('verbal', 'threaten', NING_YU), attack = ticket('physical', 'attack', NING_YU);
  const modifier = N().affinity.bands.checkModifier.veryHigh;
  try {
    mods.numbers.applyGameNumbers({ freeAction: { classes: { verbal: { relationCheck: false }, physical: { relationCheck: true } } } });
    assert.equal(tier.adjustedDifficulty(save, verbal, spec('verbal', 'threaten')), spec('verbal', 'threaten').difficulty);
    assert.equal(tier.adjustedDifficulty(save, attack, spec('physical', 'attack')), spec('physical', 'attack').difficulty + modifier);
  } finally {
    mods.numbers.applyGameNumbers({ freeAction: { classes: { verbal: { relationCheck: true }, physical: { relationCheck: false } } } });
  }
  assert.equal(tier.adjustedDifficulty(save, verbal, spec('verbal', 'threaten')), spec('verbal', 'threaten').difficulty + modifier, '已还原');
  // 没写这一项的类按不吃处理
  const saved = classes.verbal.relationCheck;
  try { delete classes.verbal.relationCheck; assert.deepEqual(tier.difficultyModifiers({ save, spec: spec('verbal', 'threaten'), ticket: verbal, tier: 'safe' }), []); }
  finally { classes.verbal.relationCheck = saved; }
  const broken = structuredClone(cfg()); broken.classes.verbal.relationCheck = 'yes';
  assert.ok(mods.config.validateFreeActionConfig(broken).some((line) => /relationCheck/.test(line)));
});

test('修正值来自配置：改 affinity.bands.checkModifier，判定卡难度跟着变', () => {
  const save = withFavor(50), tk = ticket('verbal', 'taunt', NING_YU), base = spec('verbal', 'taunt').difficulty;
  const before = N().affinity.bands.checkModifier.high;
  try {
    mods.numbers.applyGameNumbers({ affinity: { bands: { checkModifier: { high: -4 } } } });
    assert.equal(tier.adjustedDifficulty(save, tk, spec('verbal', 'taunt')), base - 4);
  } finally { mods.numbers.applyGameNumbers({ affinity: { bands: { checkModifier: { high: before } } } }); }
});

test('每次检定只取一份关系修正：两张票各对各的对象，各自只有一条', () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 90, [DUAN_QIANG]: -80 } });
  for (const [who, modifier] of [[NING_YU, -2], [DUAN_QIANG, 2]]) {
    const parts = tier.difficultyPartsOf(save, ticket('verbal', 'threaten', who), spec('verbal', 'threaten'));
    assert.deepEqual(parts.filter((part) => part.source === 'relation').map((part) => part.value), [modifier]);
  }
});

test('判定卡的难度分解随卡入档、随回执带出；确认后的回执校验照常通过', () => {
  const save = withFavor(50);
  const { prepared, resolution, result } = runJudged(save, ticket('verbal', 'threaten', NING_YU), 'success');
  assert.equal(prepared.kind, 'issued');
  assert.deepEqual(resolution.difficultyParts, prepared.proposal.difficultyParts);
  assert.ok(result.ok, JSON.stringify(result));
  const kept = engine.getJudgementState(JSON.parse(JSON.stringify(save))).recent.at(-1);
  assert.deepEqual(kept.difficultyParts, prepared.proposal.difficultyParts, '存档往返后还在');
  assert.ok(engine.verifyResolvedJudgementReceipt(save, resolution), '带分解的回执与账本一致');
  assert.equal(engine.verifyResolvedJudgementReceipt(save, { ...resolution, difficultyParts: [{ label: '基础难度', value: 1, source: 'base' }] }), null, '改过分解的回执不认');
});

test('旧存档兼容：没有 difficultyParts 的待确认卡照旧读出、照旧能掷骰结算；坏掉的分解整项丢弃，卡本身不丢', () => {
  const save = withFavor(50);
  const proposal = issue(save, ticket('verbal', 'threaten', NING_YU));
  // 模拟旧档：把入档的待确认卡上的分解删掉
  const old = JSON.parse(JSON.stringify(save));
  const walk = (node) => { if (node && typeof node === 'object') { if (node.pending && node.pending.id === proposal.id) delete node.pending.difficultyParts; Object.values(node).forEach(walk); } };
  walk(old);
  const pending = engine.getJudgementState(old).pending;
  assert.equal(pending.id, proposal.id);
  assert.equal(pending.difficultyParts, undefined, '旧卡没有这一项');
  assert.deepEqual(pending.difficulty, proposal.difficulty, '难度总数照旧');
  const resolution = engine.resolvePendingJudgement(old, proposal.id, { currentTurn: 1, testOutcome: 'success' });
  assert.equal(resolution.status, 'resolved');
  assert.ok(!('difficultyParts' in resolution));
  assert.ok(engine.verifyResolvedJudgementReceipt(old, resolution), '没有分解的旧回执照常通过校验');
  assert.ok(mods.settle.settleFromResolution(old, resolution, {}).ok);
  // 分解里混进不合格的条目：整项不要（缺一条加不回总数），卡照常
  const bad = JSON.parse(JSON.stringify(save));
  const spoil = (node) => { if (node && typeof node === 'object') { if (node.pending && node.pending.id === proposal.id) node.pending.difficultyParts = [{ label: '基础难度', value: 13, source: 'base' }, { label: '', value: 'x', source: 'relation' }]; Object.values(node).forEach(spoil); } };
  spoil(bad);
  const kept = engine.getJudgementState(bad).pending;
  assert.equal(kept.id, proposal.id);
  assert.equal(kept.difficultyParts, undefined);
});

// ───────────── 低好感 give／cast：现有 needsGoodwill 行为（不改，只钉住） ─────────────

test('低好感（低姿态，好感 ≤ stance.lowMax）时赠物被拒 low_goodwill：不出卡、不扣物、不动好感；高一点就照常', () => {
  const lowMax = N().affinity.stance.lowMax, item = 'lcq.item.jinchuang_yao';
  for (const favor of [lowMax, -30, -80]) {
    const save = withFavor(favor, { items: { [item]: itemEntry(item) } });
    const prepared = mods.plan.prepareFreeAction(save, ticket('give', 'gift', NING_YU, { itemId: item }), {});
    assert.deepEqual([prepared.kind, prepared.reason], ['refused', 'low_goodwill'], `好感 ${favor}`);
    assert.equal(profileOf(save, NING_YU).好感度, favor);
    assert.equal(save.角色.背包.物品[item].数量, 1);
  }
  const ok = withFavor(lowMax + 1, { items: { [item]: itemEntry(item) } });
  assert.notEqual(mods.plan.prepareFreeAction(ok, ticket('give', 'gift', NING_YU, { itemId: item }), {}).reason, 'low_goodwill');
});

test('低好感时施术（疗伤、包扎、传功）同样被拒 low_goodwill，不签发判定卡；同一伤、同一药，好感高一点就出卡', () => {
  const lowMax = N().affinity.stance.lowMax;
  // 对方确有可治之伤、手里确有对症的药：排除「无可治」「没有物品」，只剩好感这一道门
  const HEAL = 'test.item.heal_pill', STICK = 'test.item.hemostatic';
  const deps = { itemEffect: (id) => ({ tags: { [HEAL]: ['heal'], [STICK]: ['hemostatic'] }[id] ?? [], onUse: [] }) };
  const build = (favor) => {
    const save = withFavor(favor, { items: { [HEAL]: itemEntry(HEAL), [STICK]: itemEntry(STICK) } });
    for (const status of ['bleeding', 'wound.external']) mods.actorStatus.applyActorStatus(save, NING_YU, status);
    return save;
  };
  const tickets = { heal: ticket('cast', 'heal', NING_YU, { itemId: HEAL }), bandage: ticket('cast', 'bandage', NING_YU, { itemId: STICK }), transfer_qi: ticket('cast', 'transfer_qi', NING_YU) };
  for (const [variant, tk] of Object.entries(tickets)) {
    assert.equal(spec('cast', variant).needsGoodwill, true, `${variant} 仍要求对方肯接受`);
    for (const favor of [lowMax, -60]) {
      const save = build(favor), prepared = mods.plan.prepareFreeAction(save, tk, deps);
      assert.deepEqual([prepared.kind, prepared.reason], ['refused', 'low_goodwill'], `${variant} 好感 ${favor}`);
      assert.equal(engine.getJudgementState(save).pending, undefined);
      assert.deepEqual([save.角色.背包.物品[HEAL].数量, save.角色.背包.物品[STICK].数量], [1, 1], '不扣物');
    }
  }
  for (const variant of ['heal', 'bandage']) assert.equal(mods.plan.prepareFreeAction(build(lowMax + 1), tickets[variant], deps).kind, 'issued', `${variant} 好感刚过低姿态就能出卡`);
  assert.equal(spec('give', 'gift').needsGoodwill, true);
  assert.equal(spec('give', 'feed_pill').needsGoodwill, 'byItemTag');
});

test('低好感时言语仍可出卡（修复关系靠言行走裁判档位），只是难度按五档加', () => {
  const proposal = issue(withFavor(-60), ticket('verbal', 'deceive', NING_YU));
  assert.equal(proposal.difficulty.value, spec('verbal', 'deceive').difficulty + N().affinity.bands.checkModifier.veryLow);
});
