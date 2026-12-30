// 8095 切片 · 好感档位进裁判上下文，最终难度取裁判原值。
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
  q_dc: 17, r_result: { success: '本手结果', great: '占先', fail: '失手', crit_fail: '受挫' }, s_fail: [], t_critical: [],
  understanding: 'readable', a_read: '读法', b_acts: [{ i_outcome: 'done', a_text: input, b_type: 'say', c_ref: '' }], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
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

// 吕雉有按人物的态度档（调参表 attitude.lv_zhi）：裁判上下文里的档名取这四档；没有配置的人物仍取五档。
const ATT = source.tuning.attitude[NPC];
const tierLabel = (affinity) => ATT.tiers.findLast((t, i) => !i || affinity >= t.min).label;

test('态度档边界进裁判上下文，所有赌注沿用裁判最终难度', () => {
  assert.deepEqual([-1, 0, 19, 20, 49, 50].map(tierLabel), ['提防', '初识（冷淡）', '初识（冷淡）', '友善', '友善', '私谊']);
  const other = DM.scenesNow()['v7:yuncangfeng'], O = DM.newSession('v7:yuncangfeng');
  assert.ok(DM.judgePrompt(O, other, TEXT).messages.at(-1).content.includes(`"情分档位":"${source.affinityBands.label(source.affinityBands.bandOf(O.rel[other.npc].affinity))}"`), '没有态度档配置的人物仍取五档档名');
  for (const affinity of [-100, -61, -60, -59, -30, -11, -10, -9, -1, 0, 19, 20, 39, 40, 49, 50, 79, 80, 100]) {
    const prompt = DM.judgePrompt(session(affinity), sc, TEXT)
    assert.ok(prompt.messages.at(-1).content.includes(`"情分档位":"${tierLabel(affinity)}"`), `好感 ${affinity}`)
    for (const kind of ['combat', 'maneuver', 'belief', 'action', 'pact']) {
      const d = dcAt(affinity, kind)
      assert.equal(d.dc, 17)
      assert.deepEqual(relation(d), [])
    }
  }
})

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
  const max = ATT.cap; // 吕雉在 8095（汉线窗口）里的好感上限，低于全局上限；超出作废
  assert.ok(max < GAME_NUMBERS.affinity.range.max);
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

test('换幕查证回执给下次裁判，不自动扣好感或推翻承诺', () => {
  for (const from of [-99, -100, -80]) {
    const S = session(from);
    S.props.P1 = { text: '援军已经到了', truth: 'false' };
    S.beliefs.push({ id: 'B1', holder: NPC, prop: 'P1', level: 'convinced', truthAt: 'false' });
    S.checks.push({ id: 'K1', prop: 'P1', belief: 'B1', means: '遣人查证', due: sc.stages[1].clock, state: 'pending' });
    const result = DM.nextStage(S, sc);
    assert.equal(S.checks.at(-1).result, 'false');
    assert.equal(S.rel[NPC].affinity, from);
    assert.match(DM.judgePrompt(S, sc, TEXT).messages.at(-1).content, /查证回执 P1.*false/)
    const expected = []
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
  assert.equal(dm.split('settleAff(r, ').length - 1, 2, '回合和换幕共用数值区间，不另扣冒进代价');
  assert.match(dm, /\.\.\.\(p\.kind \? \{ kind: p\.kind \} : \{\}\)/, '判定卡的公开因子带 kind');
  const shell = readFileSync(new URL('../src/slice/shell.js', import.meta.url), 'utf8');
  assert.match(shell, /p\.kind === 'relation' \? ' class="rel" data-testid="card-relation"'/);
  assert.match(shell, /好感已到\(上\|下\)限/);
  const css = readFileSync(new URL('../src/slice/slice.css', import.meta.url), 'utf8');
  assert.match(css, /judgement-preflight-factors span\.rel/);
  assert.match(css, /\.sl-tip\.bound/);
});

test('只改吕雉 warm 的下限，夜谈密约和离场两项助力一起移动', () => {
  const tuning = structuredClone(source.tuning);
  const warm = tuning.attitude[NPC].tiers.find(t => t.key === 'warm');
  warm.min += 3;
  DM.bindSource({ ...source, tuning });
  try {
    for (const value of [warm.min - 1, warm.min]) {
      const S = session(value), eligible = value >= warm.min;
      DM.nextStage(S, sc);
      assert.equal(!!DM.viewFor(S, sc).aidChoice, eligible);
      DM.nextStage(S, sc);
      assert.deepEqual(S.window.benefits, { warn: eligible, pass_neutral: eligible });
    }
  } finally {
    DM.bindSource(source);
  }
});

test('密约确认只限三选一，两项额外照应仍按离场态度锁定', () => {
  for (const pick of ['pre_fortify', 'palace_pass']) {
    const S = session(20);
    DM.nextStage(S, sc);
    const card = DM.viewFor(S, sc).aidChoice;
    assert.match(card.lockNote, /友善或私谊，另得复道预警和永安宫外围放行/);
    DM.chooseAid(S, sc, card.actionId, pick);
    assert.match(S.feed.at(-1).text, /密约三择其一/);
    assert.doesNotMatch(S.feed.at(-1).text, /只办这一桩|便只这一桩/);
    DM.nextStage(S, sc);
    assert.deepEqual(S.window.benefits, { warn: true, pass_neutral: true });
  }
});

test('裁判与执笔按当前私谊写暗助意愿，升降档不改夜谈离场事实，关窗不续旧约', () => {
  const prompts = S => [
    DM.judgePrompt(S, sc, TEXT),
    DM.writerPrompt(S, sc, {}, { shown: TEXT, lines: [], must: [] }),
  ].map(p => p.messages.at(-1).content);
  for (const [from, to] of [[20, 50], [50, 20], [19, 50], [50, 19]]) {
    const S = session(from);
    DM.nextStage(S, sc);
    for (const text of prompts(S)) {
      if (from >= 20) assert.match(text, /友善或私谊.*预警复道伏兵.*永安宫外围放行/);
      assert.equal(text.includes('按住北宫的人'), from >= 50);
    }
    DM.nextStage(S, sc);
    S.rel[NPC].affinity = to;
    const locked = from >= 20 ? '有' : '无';
    for (const text of prompts(S)) {
      assert.ok(text.includes(`复道预警${locked}，永安宫外围放行${locked}`));
      assert.ok(text.includes(sc.tracks.next[DM.attitudeTier(S, sc).key].dm));
      assert.equal(text.includes('按住北宫的人'), to >= 50);
      assert.doesNotMatch(text, /离开长秋宫夜谈时若/);
    }
    DM.nextStage(S, sc);
    for (const text of prompts(S)) assert.doesNotMatch(text, /按住北宫的人/);
  }
});
