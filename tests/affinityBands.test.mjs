// PR-F 五档好感：九档按配置分组推出档界，检定修正 +2..−2；配置体检的反例；档名正文在内容包；触顶／触底通知；低好感修复路径。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const numbers = await loadTs('../src/modules/sceneModule/numbers.ts');
const P = await loadTs('../src/modules/scenarioMods/characterPhases.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const { tierAffinityDelta } = await loadTs('../src/modules/scenarioMods/affinityTier.ts');
const N = numbers.GAME_NUMBERS;
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('五档边界与检定修正：−61/−60、−11/−10、39/40、79/80 各在档界两侧', () => {
  const rows = [
    [-100, 'veryLow', 2], [-61, 'veryLow', 2], [-60, 'veryLow', 2],
    [-59, 'low', 1], [-11, 'low', 1], [-10, 'low', 1],
    [-9, 'neutral', 0], [0, 'neutral', 0], [39, 'neutral', 0],
    [40, 'high', -1], [79, 'high', -1],
    [80, 'veryHigh', -2], [100, 'veryHigh', -2],
  ];
  for (const [value, band, modifier] of rows) {
    assert.equal(P.affinityBandOf(value), band, `好感 ${value}`);
    assert.equal(P.bandCheckModifier(value), modifier, `好感 ${value}`);
  }
  // 越界值先钳到两端
  assert.equal(P.affinityBandOf(999), 'veryHigh');
  assert.equal(P.affinityBandOf(-999), 'veryLow');
});

test('档界由九档分组推出：改分组，档界跟着九档走；改修正值，修正跟着变', () => {
  const before = structuredClone(N.affinity.bands);
  try {
    numbers.applyGameNumbers({ affinity: { bands: { tiers: { neutral: ['stranger'], high: ['acquainted', 'trusted', 'close'] }, checkModifier: { high: -3 } } } });
    assert.equal(P.affinityBandOf(N.affinity.tiers.acquainted[0]), 'high');
    assert.equal(P.affinityBandOf(N.affinity.tiers.acquainted[0] - 1), 'neutral');
    assert.equal(P.bandCheckModifier(N.affinity.tiers.acquainted[0]), -3);
  } finally {
    numbers.applyGameNumbers({ affinity: { bands: before } });
  }
  assert.equal(P.affinityBandOf(N.affinity.tiers.acquainted[0]), 'neutral', '已还原');
});

test('四个档界数字不写进配置的 bands 段，也不写进五档代码', () => {
  const bands = JSON.parse(read('../mod-kit/numbers-progress.json')).affinity.bands;
  assert.deepEqual(Object.keys(bands).sort(), ['checkModifier', 'note', 'order', 'tiers']);
  assert.ok(Object.values(bands.tiers).flat().every((id) => typeof id === 'string'), 'tiers 里只有九档 id');
  assert.deepEqual(bands.checkModifier, { veryLow: 2, low: 1, neutral: 0, high: -1, veryHigh: -2 });
  const code = read('../src/modules/scenarioMods/characterPhases.ts') + read('../src/modules/scenarioMods/freeAction/dangerTier.ts');
  for (const edge of ['-60', '-10', '40', '80']) assert.ok(!new RegExp(`(^|[^\\w.])${edge}([^\\w.]|$)`).test(code), `代码里出现了 ${edge}`);
  assert.equal(JSON.parse(read('../mod-kit/game-numbers.qingyu.json')).affinity.bands.order.length, 5, '兼容合并件已重新生成');
});

test('配置体检：默认通过；漏档、重复、跨组不连续、顺序与 order 不一致、修正缺键或非整数都报错', () => {
  const check = (patch) => {
    const affinity = structuredClone(N.affinity);
    patch(affinity.bands);
    return numbers.validateAffinityBands(affinity);
  };
  assert.deepEqual(numbers.validateAffinityBands(N.affinity), []);
  const bad = [
    ['四组也能覆盖九档，但不符合五档合同', (b) => {
      b.order.pop();
      b.tiers.high.push(...b.tiers.veryHigh);
      delete b.tiers.veryHigh;
      delete b.checkModifier.veryHigh;
    }],
    ['含逗号的拼接项不能冒充两个 id', (b) => { b.tiers.low = ['hostile,wary']; }],
    ['漏一档', (b) => b.tiers.low.pop()],
    ['一档出现两次', (b) => b.tiers.high.push('sworn')],
    ['组内不连续', (b) => { b.tiers.low = ['hostile', 'stranger']; b.tiers.neutral = ['wary', 'acquainted']; }],
    ['先后与 order 不一致', (b) => b.order.reverse()],
    ['order 有重复', (b) => b.order.push('low')],
    ['tiers 少一组', (b) => delete b.tiers.veryHigh],
    ['tiers 多一组', (b) => { b.tiers.extra = ['sworn']; }],
    ['空组', (b) => { b.tiers.veryHigh = []; }],
    ['未知九档 id', (b) => { b.tiers.veryHigh = ['bonded']; }],
    ['修正缺键', (b) => delete b.checkModifier.neutral],
    ['修正多键', (b) => { b.checkModifier.extra = 0; }],
    ['修正非整数', (b) => { b.checkModifier.low = 0.5; }],
    ['修正是字符串', (b) => { b.checkModifier.low = '1'; }],
  ];
  for (const [name, patch] of bad) assert.ok(check(patch).length > 0, name);
  assert.ok(numbers.validateAffinityBands({ tiers: N.affinity.tiers }).length > 0, '没有 bands 段');
});

test('热改不合格的五档配置整份拒绝（LCQ-NUM-008），GAME_NUMBERS 不变', () => {
  const before = structuredClone(N.affinity.bands);
  assert.throws(() => numbers.applyGameNumbers({ affinity: { bands: { tiers: { veryHigh: ['close', 'sworn'] } } } }), (err) => err.code === 'LCQ-NUM-008' && /bands/.test(err.message));
  assert.throws(() => numbers.applyGameNumbers({ affinity: { bands: { checkModifier: { low: 1.5 } } } }), (err) => err.code === 'LCQ-NUM-008');
  assert.deepEqual(N.affinity.bands, before);
});

test('九档区间断裂、重叠或倒置都拒绝，热改失败不污染当前配置', () => {
  const before = structuredClone(N.affinity);
  for (const trusted of [[41, 59], [39, 59], [40, 39]]) {
    const tiers = { ...before.tiers, trusted };
    assert.match(numbers.validateAffinityBands({ ...before, tiers }).join(), /tiers\.trusted/);
    assert.throws(() => numbers.applyGameNumbers({ affinity: { tiers: { trusted } } }), { code: 'LCQ-NUM-008' });
    assert.deepEqual(N.affinity, before);
  }
  assert.throws(() => numbers.applyGameNumbers({ affinity: { bands: { tiers: { low: ['hostile,wary'] } } } }), { code: 'LCQ-NUM-008' });
  assert.deepEqual(N.affinity, before);
});

test('热改内部档界同步更新既有九档引用、五档与难度，整体上下限须重启', async () => {
  const { tierOf } = await loadTs('../src/modules/scenarioMods/affinityLadder.ts');
  const before = structuredClone(N.affinity), trusted = tierOf(40), acquainted = tierOf(39);
  try {
    numbers.applyGameNumbers({ affinity: { tiers: { acquainted: [20, 40], trusted: [41, 59] } } });
    assert.equal(tierOf(40), acquainted);
    assert.equal(tierOf(41), trusted);
    assert.deepEqual([acquainted.max, trusted.min], [40, 41]);
    assert.deepEqual([P.affinityBandOf(40), P.bandCheckModifier(40), P.bandCheckModifier(41)], ['neutral', 0, -1]);
  } finally {
    numbers.applyGameNumbers({ affinity: { tiers: before.tiers } });
  }
  assert.equal(tierOf(40), trusted);
  for (const affinity of [
    { range: { min: -101 }, tiers: { nemesis: [-101, -80] } },
    { range: { max: 101 }, tiers: { sworn: [80, 101] } },
  ]) {
    assert.throws(() => numbers.applyGameNumbers({ affinity }), /全局上下限变更须重启/);
    assert.deepEqual(N.affinity, before);
  }
});

test('档名正文在内容包文本 affinity.band.<id>，数值文件里没有档名', () => {
  for (const id of N.affinity.bands.order) {
    assert.ok(typeof CONTENT_PACKS.texts[`affinity.band.${id}`] === 'string' && CONTENT_PACKS.texts[`affinity.band.${id}`], id);
    assert.equal(P.affinityBandLabel(id), CONTENT_PACKS.texts[`affinity.band.${id}`]);
  }
  const labels = N.affinity.bands.order.map((id) => CONTENT_PACKS.texts[`affinity.band.${id}`]);
  assert.equal(new Set(labels).size, labels.length, '五个档名互不相同');
  const raw = read('../mod-kit/numbers-progress.json');
  const section = raw.slice(raw.indexOf('"bands"'), raw.indexOf('"thresholds"'));
  for (const label of labels) assert.ok(!section.replace(/"note": "[^"]*",/, '').includes(label), `数值文件 bands 段里出现了档名「${label}」`);
});

test('低好感修复路径（现有行为）：好感 −60 与 −30 时，正向裁判档位至少实得 minAppliedAbs', () => {
  const min = N.affinity.judge.minAppliedAbs;
  for (const favor of [-60, -30]) {
    for (let tier = 1; tier <= N.affinity.judge.maxAbsTier; tier++) {
      const shaped = tierAffinityDelta(tier, favor, 0);
      assert.ok(shaped.delta >= min, `好感 ${favor} 档位 +${tier} 实得 ${shaped.delta}`);
    }
  }
});

const saveWith = (profiles = {}) => ({ 世界: { 状态: { 剧本模组: { chronicle: [] } } }, 社交: { 关系: profiles } });
const WHO = 'liuchao.character.lv_zhi';

test('触顶／触底通知：全局上下限截住时留一条，截成 0 也留；没截住不留；界面只取序号之后的', () => {
  const save = saveWith({ [WHO]: { 角色ID: WHO, 名字: '吕雉', 好感度: 98 } });
  // 专测全局上限，先结束汉线的阶段上限。
  save.世界.状态.剧本模组.flags = { 'line.han.outcome': 'resolved' };
  const { max, min } = N.affinity.range;
  assert.equal(P.affinityBoundSeq(save), 0);
  assert.deepEqual(P.settleAffinityDelta(save, WHO, 50, 5), { to: 55 }, '没截住：结果里没有 bound，也不留通知');
  assert.equal(P.affinityBoundSeq(save), 0);

  const part = P.settleAffinityDelta(save, WHO, max - 2, 5);
  assert.deepEqual([part.to, part.bound, part.hintTextIds], [max, 'ceiling', []]);
  assert.equal(P.affinityBoundSeq(save), 1);
  assert.deepEqual(P.affinityBoundLines(save, 0), [`吕雉的好感已到眼下的上限，这回实得 +2。`]);

  const zero = P.settleAffinityDelta(save, WHO, max, 3);
  assert.deepEqual([zero.to, zero.bound], [max, 'ceiling']);
  assert.deepEqual(P.affinityBoundLines(save, 1), [`吕雉的好感已到眼下的上限，这回实得 0。`], '截成 0 的也有一行');
  assert.deepEqual(P.affinityBoundLines(save, 0), [`吕雉的好感已到眼下的上限，这回实得 0。`], '每人只留最近一条');

  const floor = P.settleAffinityDelta(save, WHO, min + 1, -4);
  assert.deepEqual([floor.to, floor.bound], [min, 'floor']);
  assert.deepEqual(P.affinityBoundLines(save, 2), [`吕雉的好感已到眼下的下限，这回实得 -1。`]);
  assert.deepEqual(P.affinityBoundLines(save, P.affinityBoundSeq(save)), [], '这一拍之前的不再报');
  assert.deepEqual(P.affinityBoundLines(saveWith(), 0), [], '旧档没有这一项');
});

test('触顶提示：卡住这一侧的人物阶段写了提示就用它的正文，全局范围卡住的用通用句', () => {
  assert.equal(P.affinityBoundText({ bound: 'ceiling', from: 70, to: 79, hintTextIds: ['affinity.band.high'] }, '吕雉'), CONTENT_PACKS.texts['affinity.band.high']);
  assert.equal(P.affinityBoundText({ bound: 'floor', from: -20, to: -24, hintTextIds: [] }, '吕雉'), '吕雉的好感已到眼下的下限，这回实得 -4。');
});

test('界面接线：主面板判定卡列难度分解，回包处理后补触顶／触底回执；发送前记序号', () => {
  const vue = read('../src/components/dashboard/MainGamePanel.vue');
  assert.equal(vue.split('v-for="part in judgementDifficultyParts(pendingJudgement)"').length - 1, 2, '新旧两处判定卡都列');
  assert.match(vue, /const affinityBoundSeqBefore = affinityBoundSeq\(gameStateStore\.toSaveData\(\)\)/);
  assert.match(vue, /affinityBoundLines\(boundSave, affinityBoundSeqBefore\)/);
  assert.ok(vue.indexOf('const affinityBoundSeqBefore') > vue.indexOf('settleFreeActionTurn(freeActionSave'), '自由行动票的触顶／触底走它自己的回执，序号在票结算之后记');
  assert.ok(vue.indexOf('affinityBoundLines(boundSave') > vue.indexOf('const affinityBoundSeqBefore'));
});
