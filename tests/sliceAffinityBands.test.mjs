// 8095 切片 · 五档情分对齐（PR-F）：难度里的情分修正与主库同一份五档（affinity.bands），正负同一口径，交手与腾挪不吃；
// 好感落账走主库的方向性限幅，触顶／触底在结果条提示里写明实得。不启动真实模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSource, load } from './loadSliceHarness.mjs';
import * as DM from '../scripts/slice/dm.mjs';

const SCENE = 'v7:lvji_tent';
const source = createSource();
DM.bindSource(source);
const sc = DM.scenesNow()[SCENE], NPC = sc.npc;
const { GAME_NUMBERS } = await load('modules/sceneModule/numbers.ts');
const P = await load('modules/scenarioMods/characterPhases.ts');
const judged = (input, extra = {}) => ({
  understanding: 'readable', a_read: '读法', b_acts: [{ a_text: input, b_type: 'say', c_ref: '' }], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
  h_stake: { a_kind: 'none', b_tier: 'concede', c_stat: '智谋', d_leverage: 'none', e_risk: 'low', f_share: 0 }, i_breach: false, j_effects: [], k_great: [], n_touch: [], o_force: 'na', p_impacts: [], ...extra,
});
const stake = (a_kind) => ({ h_stake: { a_kind, b_tier: 'concede', c_stat: '智谋', d_leverage: 'none', e_risk: 'low', f_share: 0 } });
const TEXT = '臣请太后暂且宽心';
const session = (affinity) => { const S = DM.newSession(SCENE); S.rel[NPC].affinity = affinity; return S; };
const dcAt = (affinity, kind = 'belief', as = null) => {
  const S = session(affinity), { plan } = DM.buildPlan(S, sc, TEXT, DM.normJudge(judged(TEXT, stake(kind))));
  return DM.computeDC(S, sc, as ? { ...plan, stake: { ...plan.stake, kind: as } } : plan, { confirms: {} });
};
const relation = (d) => d.parts.filter((p) => p.kind === 'relation');

test('数据源投影：五档与修正就是主库的函数和数值，档名取内容包正文', () => {
  for (const value of [-100, -61, -60, -59, -11, -10, -9, 39, 40, 79, 80, 100]) {
    assert.equal(source.affinityBands.bandOf(value), P.affinityBandOf(value), `好感 ${value}`);
    assert.equal(source.affinityBands.checkModifier(value), P.bandCheckModifier(value), `好感 ${value}`);
  }
  for (const band of GAME_NUMBERS.affinity.bands.order) assert.equal(source.affinityBands.label(band), P.affinityBandLabel(band));
});

test('难度的情分修正按五档：档界两侧 −61/−60/−59、−11/−10/−9、39/40、79/80，标签带档名', () => {
  const base = dcAt(0).dc;
  const rows = [[-61, 2], [-60, 2], [-59, 1], [-11, 1], [-10, 1], [-9, 0], [0, 0], [39, 0], [40, -1], [79, -1], [80, -2], [100, -2]];
  for (const [affinity, modifier] of rows) {
    const d = dcAt(affinity);
    assert.equal(d.dc, base + modifier, `好感 ${affinity}`);
    if (!modifier) assert.deepEqual(relation(d), [], `好感 ${affinity}：中性档不出这一条`);
    else assert.deepEqual(relation(d), [{ label: `彼此的情分（${source.affinityBands.label(source.affinityBands.bandOf(affinity))}）`, v: modifier, hidden: false, kind: 'relation' }]);
  }
});

test('与旧阈值的差别（行为变化）：30–39 不再 −1；60–79 由 −2 改 −1；−10 至 −29 新增 +1；−30 至 −59 由 +2 改 +1', () => {
  const base = dcAt(0).dc, mod = (affinity) => dcAt(affinity).dc - base;
  assert.deepEqual([30, 39].map(mod), [0, 0]);
  assert.deepEqual([60, 79].map(mod), [-1, -1]);
  assert.deepEqual([-10, -29].map(mod), [1, 1]);
  assert.deepEqual([-30, -59].map(mod), [1, 1]);
  assert.deepEqual([-60, -100].map(mod), [2, 2]);
  assert.deepEqual([80, 100].map(mod), [-2, -2]);
});

test('交手与腾挪不吃情分修正（正负都不吃）；让步、相信、关系跃迁这些言语类都吃', () => {
  for (const kind of ['combat', 'maneuver']) for (const affinity of [-80, -30, 50, 90]) assert.deepEqual(relation(dcAt(affinity, 'belief', kind)), [], `${kind} 好感 ${affinity}`);
  for (const kind of ['belief', 'action', 'pact']) assert.equal(relation(dcAt(90, 'belief', kind))[0].v, -2, kind);
});

test('修正值与分组取自配置：改 affinity.bands，切片难度跟着变', async () => {
  const numbers = await load('modules/sceneModule/numbers.ts');
  const before = structuredClone(GAME_NUMBERS.affinity.bands.checkModifier), base = dcAt(0).dc;
  try {
    numbers.applyGameNumbers({ affinity: { bands: { checkModifier: { high: -3 } } } });
    assert.equal(dcAt(50).dc, base - 3);
  } finally { numbers.applyGameNumbers({ affinity: { bands: { checkModifier: before } } }); }
  assert.equal(dcAt(50).dc, base - 1, '已还原');
});

/** 走一手：裁判回包 → 清洗 → 定案 → 结算。 */
function act(S, input, raw, tier = null) {
  const { plan } = DM.buildPlan(S, sc, input, DM.normJudge(raw));
  return DM.commitAction(S, sc, plan, { confirms: {} }, tier);
}
const WARM = '臣把随身的暖炉递给太后，请太后保重凤体';
const warm = (tier) => judged(WARM, { p_impacts: [{ a_id: NPC, b_tier: tier, c_ev: '把随身的暖炉递给太后' }] });
const RUDE = '太后这点见识，也配执掌长秋宫';
const rude = (tier) => judged(RUDE, { p_impacts: [{ a_id: NPC, b_tier: tier, c_ev: '也配执掌长秋宫' }] });
const { max, min } = GAME_NUMBERS.affinity.range;

test('触顶：只差 1 点到上限时 +3 档实得 +1，结果条写明已到上限与实得；已在上限再加，实得 +0 也报一条', () => {
  const S = session(max - 1), result = act(S, WARM, warm(3));
  assert.equal(S.rel[NPC].affinity, max);
  assert.deepEqual(result.aff, { delta: 1, now: max });
  assert.deepEqual(result.tips.filter((tip) => /好感/.test(tip)), [`${sc.npcName}好感 +1（现为 ${max}）`, `${sc.npcName}好感已到上限，实得 +1`]);
  const T = session(max), zero = act(T, WARM, warm(3));
  assert.equal(T.rel[NPC].affinity, max);
  assert.deepEqual(zero.tips.filter((tip) => /好感/.test(tip)), [`${sc.npcName}好感已到上限，实得 +0`], '截成 0 的也显示一行');
});

test('触底：只差 1 点到下限时 −3 档实得 −1，写明已到下限；区间之内不出这条提示', () => {
  const S = session(min + 1), result = act(S, RUDE, rude(-3));
  assert.equal(S.rel[NPC].affinity, min);
  assert.deepEqual(result.tips.filter((tip) => /好感/.test(tip)), [`${sc.npcName}好感 -1（现为 ${min}）`, `${sc.npcName}好感已到下限，实得 -1`]);
  const mid = act(session(10), WARM, warm(2));
  assert.ok(mid.aff.delta > 0);
  assert.ok(!mid.tips.some((tip) => /已到(上|下)限/.test(tip)));
});

test('换幕查实谎言扣 10，触底只报实际扣分，截成零也进换幕记录', () => {
  for (const [from, to, applied] of [[-99, -100, -1], [-100, -100, 0], [-80, -90, null]]) {
    const S = session(from);
    S.props.P1 = { text: '援军已经到了', truth: 'false' };
    S.beliefs.push({ id: 'B1', holder: NPC, prop: 'P1', level: 'convinced', truthAt: 'false' });
    S.checks.push({ id: 'K1', prop: 'P1', belief: 'B1', means: '遣人查证', due: sc.stages[1].clock, state: 'pending' });
    const result = DM.nextStage(S, sc);
    assert.equal(S.checks.at(-1).result, 'false');
    assert.equal(S.rel[NPC].affinity, to);
    const expected = applied === null ? [] : [`${sc.npcName}好感已到下限，实得 ${applied}`];
    for (const lines of [result.lines, S.feed.at(-1).lines]) {
      assert.deepEqual(lines.filter(line => line.includes('好感')), expected);
    }
  }
});

test('数据源的限幅口径：到上限、到下限各带标记，区间之内与零变化不带', () => {
  assert.deepEqual(source.bounds.apply(min + 2, -10), { to: min, bound: 'floor' });
  assert.deepEqual(source.bounds.apply(max - 2, 10), { to: max, bound: 'ceiling' });
  assert.deepEqual(source.bounds.apply(max, 4), { to: max, bound: 'ceiling' });
  assert.deepEqual(source.bounds.apply(0, 7), { to: 7 });
  assert.deepEqual(source.bounds.apply(0, 0), { to: 0 });
});

test('引擎与界面接线：落账不再自带 ±100 的字面量；判定卡把关系因子标出来，界面给它单独的样式', () => {
  const dm = readFileSync(new URL('../scripts/slice/dm.mjs', import.meta.url), 'utf8');
  assert.ok(!/AFF_MIN|AFF_MAX/.test(dm), '好感上下限只从数据源来');
  assert.ok(!/r\.affinity >= 60 \? -2/.test(dm), '旧的写死阈值已去掉');
  assert.equal(dm.split('settleAff(r, ').length - 1, 3, '一拍结算、冒进失手、换幕三处落账都走区间');
  assert.match(dm, /\.\.\.\(p\.kind \? \{ kind: p\.kind \} : \{\}\)/, '判定卡的公开因子带 kind');
  const shell = readFileSync(new URL('../src/slice/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /p\.kind === 'relation' \? ' class="rel" data-testid="card-relation"'/);
  assert.match(shell, /好感已到\(上\|下\)限/);
  const css = readFileSync(new URL('../src/slice/slice.css', import.meta.url), 'utf8');
  assert.match(css, /judgement-preflight-factors span\.rel/);
  assert.match(css, /\.sl-tip\.bound/);
});
