// 8095 切片 · AI 好感判定（人物关系方案 PR-B）：judgePrompt → normJudge → buildPlan → commitAction 接 impacts。
// 档位换算与主仓同一个纯函数、同一份数值；程序的确定性结算优先，一回合只结一次。不启动真实模型。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSource } from './loadSliceHarness.mjs';
import * as DM from '../scripts/slice/dm.mjs';

const SCENE = 'v7:lvji_tent';
const source = createSource();
DM.bindSource(source);
const sc = DM.scenesNow()[SCENE], NPC = sc.npc;
const fresh = () => DM.newSession(SCENE);
const judged = (input, extra = {}) => ({
  dc: 13, result: { success: '本手结果', great: '大成功结果', fail: '失败结果', crit_fail: '大失败结果' }, fail: [], critical: [], understanding: 'readable', a_read: '读法', b_acts: [{ i_outcome: 'done', a_text: input, b_type: 'say', c_ref: '' }], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
  h_stake: { a_kind: 'none', b_tier: 'concede', c_stat: '智谋', d_leverage: 'none', e_risk: 'low', f_share: 0 }, i_breach: false, j_effects: [], k_great: [], n_touch: [], o_force: 'na', ...extra,
});
const impacts = (...rows) => ({ p_impacts: rows.map(([a_id, b_tier, c_ev]) => ({ a_id, b_tier, c_ev })) });
/** 走一手：裁判回包 → 清洗 → 定案 → 结算。返回结算结果与定案。 */
function act(S, input, raw, tier = null) {
  const { plan } = DM.buildPlan(S, sc, input, DM.normJudge(raw));
  return { plan, result: DM.commitAction(S, sc, plan, { confirms: {} }, tier) };
}
const INPUT = '臣把随身的暖炉递给太后，请太后保重凤体';

test('裁判请求：系统提示与 schema 都要求 p_impacts（恒为数组、闭集档位、原话依据、不写分值）；数据源没开时不带', () => {
  const p = DM.judgePrompt(fresh(), sc, INPUT);
  assert.ok(p.schema.required.includes('p_impacts'));
  assert.deepEqual(p.schema.properties.p_impacts.items.properties.a_id.enum, [NPC]);
  assert.deepEqual([p.schema.properties.p_impacts.items.properties.b_tier.minimum, p.schema.properties.p_impacts.items.properties.b_tier.maximum], [-3, 3]);
  assert.match(p.messages[0].content, /p_impacts：/);
  assert.match(p.messages[0].content, /不要写分值/);
  DM.bindSource({ ...source, affinityJudge: { ...source.affinityJudge, enabled: false } });
  try {
    const off = DM.judgePrompt(fresh(), sc, INPUT);
    assert.ok(!off.schema.required.includes('p_impacts') && !/p_impacts/.test(off.messages[0].content));
    const S = fresh();
    assert.equal(act(S, INPUT, judged(INPUT, impacts([NPC, 3, '把随身的暖炉递给太后']))).result.aff.delta, 0);
  } finally { DM.bindSource(source); }
});

test('档位照主仓换算结算：+2 档 → +5；重复递减按本幕内正向次数；负向不打折、不递减', () => {
  const S = fresh();
  const first = act(S, INPUT, judged(INPUT, impacts([NPC, 2, '把随身的暖炉递给太后'])));
  assert.deepEqual(first.plan.impact, { id: NPC, tier: 2, ev: '把随身的暖炉递给太后' });
  assert.deepEqual(first.result.aff, { delta: 5, now: 5 });
  assert.deepEqual([1, 2, 3].map(() => act(S, INPUT, judged(INPUT, impacts([NPC, 2, '把随身的暖炉递给太后']))).result.aff.delta), [3, 1, 0], '同幕重复：×0.5、×0.25、用尽');
  const rude = '臣当众讥讽太后不过是个妇人';
  assert.deepEqual([1, 2].map(() => act(S, rude, judged(rude, impacts([NPC, -2, '讥讽太后不过是个妇人']))).result.aff.delta), [-5, -5]);
  assert.equal(source.affinityJudge.delta(2, 30), 5);
  assert.equal(source.affinityJudge.delta(1, -80), 1, '深度敌对也不取整成 0');
});

test('十次寒暄不变：空数组、缺字段、0 档都不动好感', () => {
  const S = fresh(), hello = '臣给太后请安';
  for (let i = 0; i < 10; i++) assert.equal(act(S, hello, judged(hello, i % 3 === 0 ? {} : i % 3 === 1 ? impacts() : impacts([NPC, 0, '']))).result.aff.delta, 0);
  assert.equal(S.rel[NPC].affinity, 0);
  const { plan } = DM.buildPlan(fresh(), sc, hello, DM.normJudge(judged(hello)));
  assert.ok(plan.rec.some(row => row.item === 'impacts' && row.verdict === 'blocked'), '缺字段记进核账对照');
});

test('虚构对象纠错；依据不是原话、档位越界、同一人第二条：归零并记进核账对照', () => {
  assert.match(DM.buildPlan(fresh(), sc, INPUT, DM.normJudge(judged(INPUT, impacts(['wang_mang', 3, '把随身的暖炉递给太后'])))).fault, /主对象/);
  for (const [rows, why] of [
    [[[NPC, 3, '臣救了太后的性命']], /原话/],
    [[[NPC, 5, '把随身的暖炉递给太后']], /闭集/],
    [[[NPC, 1.5, '把随身的暖炉递给太后']], /闭集/],
  ]) {
    const S = fresh(), { plan, result } = act(S, INPUT, judged(INPUT, impacts(...rows)));
    assert.equal(plan.impact, null);
    assert.equal(result.aff.delta, 0);
    assert.ok(plan.rec.some(row => row.item.startsWith('impact:') && row.verdict === 'blocked' && why.test(row.reason)), JSON.stringify(plan.rec));
  }
  const twice = act(fresh(), INPUT, judged(INPUT, impacts([NPC, 1, '把随身的暖炉递给太后'], [NPC, 3, '请太后保重凤体'])));
  assert.deepEqual([twice.plan.impact.tier, twice.result.aff.delta], [1, 2]);
});

test('裁判报告的本手好感不被意图、骰果或程序加分覆盖', () => {

  const S = fresh();
  const { plan } = DM.buildPlan(S, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 3, '把随身的暖炉递给太后']))));
  plan.ask = 'intimacy'; plan.stake = { ...plan.stake, kind: 'will' };
  const result = DM.commitAction(S, sc, plan, { confirms: {} }, 'success');
  assert.equal(result.aff.delta, 10);

  const F = fresh(), failed = DM.buildPlan(F, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 3, '把随身的暖炉递给太后'])))).plan;
  assert.equal(DM.commitAction(F, sc, failed, { confirms: {} }, 'fail').aff.delta, 10);
  const G = fresh(), rude = '臣当众讥讽太后不过是个妇人', bad = DM.buildPlan(G, sc, rude, DM.normJudge(judged(rude, impacts([NPC, -2, '讥讽太后不过是个妇人'])))).plan;
  assert.equal(DM.commitAction(G, sc, bad, { confirms: {} }, 'fail').aff.delta, -5);
  // 预检（判定卡上的预告）不结算
  const P = fresh(), pre = DM.buildPlan(P, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 2, '把随身的暖炉递给太后'])))).plan;
  assert.equal(DM.commitAction(P, sc, pre, { preview: true, confirms: {} }, null).aff.delta, 0);
});

// ───────────── Codex 交叉复核第 1 轮（B4、B5）回归 ─────────────
test('玩家撤回的交付不记账，模型判断缺物不被改成口头主张', () => {
  const scene = 'v7:lvzhi_chain', chain = DM.scenesNow()[scene], npc = chain.npc, input = '我将黑魔海密信原件递给吕雉';
  const give = (confirms, tier = 2) => {
    const S = DM.newSession(scene);
    const raw = judged(input, { b_acts: [{ i_outcome: 'done', a_text: input, b_type: 'give', c_ref: 'F1' }], ...impacts([npc, tier, '黑魔海密信原件递给吕雉']) });
    const { plan } = DM.buildPlan(S, chain, input, DM.normJudge(raw));
    assert.ok(plan.confirms.some(c => c.id === 'give:F1'), '前提：这一手要确认交付');
    const result = DM.commitAction(S, chain, plan, { confirms }, null);
    return { delta: result.aff.delta, holder: S.facts.find(f => f.id === 'F1').holder };
  };
  assert.throws(() => give({ 'give:F1': false }), /重新判定/);
  assert.deepEqual(give({ 'give:F1': true }), { delta: 5, holder: npc });
  assert.deepEqual(give({}), { delta: 5, holder: npc }, '可选确认缺省算同意');
  assert.throws(() => give({ 'give:F1': false }, -2), /重新判定/);

  const S = DM.newSession(scene), ghost = '我把传国玉玺递给吕雉';
  const ghostRaw = (extra = {}) => judged(ghost, { b_acts: [{ i_outcome: 'done', a_text: ghost, b_type: 'give', c_ref: 'F99' }], ...impacts([npc, 3, '把传国玉玺递给吕雉']), ...extra });
  assert.match(DM.buildPlan(S, chain, ghost, DM.normJudge(ghostRaw())).fault, /F99/);

  const { plan } = DM.buildPlan(S, chain, ghost, DM.normJudge(ghostRaw({ b_acts: [{ i_outcome: 'failed', a_text: ghost, b_type: 'give', c_ref: '' }], f_route: 'impossible', g_block: 'no_object' })));
  assert.deepEqual([plan.route, plan.block], ['impossible', 'no_object']);
  assert.equal(DM.commitAction(S, chain, plan, { confirms: {} }, null).aff.delta, 10);

  assert.deepEqual(S.acts.map(a => [a.type, a.outcome]), [['give', 'failed']], '账上记的是没做成的交付');
});

test('B5 档位按原始类型校验：true、"2"、[3]、null 不转成数字，归零并记进核账对照；不是对象的条目同样留痕；依据先整段核对再截断', () => {
  for (const tier of [true, '2', [3], null, {}]) {
    const S = fresh(), { plan, result } = act(S, INPUT, judged(INPUT, impacts([NPC, tier, '把随身的暖炉递给太后'])));
    assert.equal(plan.impact, null, JSON.stringify(tier));
    assert.equal(result.aff.delta, 0, JSON.stringify(tier));
    assert.ok(plan.rec.some(row => row.item === `impact:${NPC}` && row.verdict === 'blocked' && /闭集/.test(row.reason)), JSON.stringify([tier, plan.rec]));
  }
  for (const junk of [7, 'x', null, [NPC, 3, '把随身的暖炉递给太后']]) {
    const { plan, result } = act(fresh(), INPUT, judged(INPUT, { p_impacts: [junk] }));
    assert.equal(result.aff.delta, 0);
    assert.ok(plan.rec.some(row => row.item.startsWith('impact:') && row.verdict === 'blocked'), JSON.stringify(junk));
  }
  assert.equal(act(fresh(), INPUT, judged(INPUT, impacts([[NPC], 2, '把随身的暖炉递给太后']))).plan.impact, null, '对象代号不是字符串');
  assert.equal(act(fresh(), INPUT, judged(INPUT, impacts([NPC, 2, ['把随身的暖炉递给太后']]))).plan.impact, null, '依据不是字符串');
  // 依据开头是原话、后面接着编的：整段核对不过（以前先截到 120 字再比，长尾会混过去）
  const long = '臣'.repeat(118) + '给太后请安', padded = long + '，并救了太后的性命'.repeat(3);
  assert.equal(act(fresh(), long, judged(long, impacts([NPC, 3, padded]))).plan.impact, null);
  const ok = act(fresh(), long, judged(long, impacts([NPC, 1, long]))).plan.impact;
  assert.equal(ok.ev.length, source.affinityJudge.evidenceChars, '核对通过后才截到 evidenceChars');
});

test('R2-4 取消出示或交付不能沿用旧票，重新判定后按新票结算好感', () => {
  const scene = 'v7:lvzhi_chain', chain = DM.scenesNow()[scene], npc = chain.npc;
  for (const kind of ['show', 'give']) {
    const S = DM.newSession(scene), input = '拿出密信，谢过她昨夜留灯', id = kind + ':F1';
    const ticket = (ref, tier, ev, outcome = 'done') => DM.normJudge(judged(input, {
      b_acts: [{ i_outcome: outcome, a_text: '拿出密信', b_type: kind, c_ref: ref }, { i_outcome: 'done', a_text:'谢过她昨夜留灯', b_type:'say', c_ref:'' }],
      ...impacts([npc, tier, ev]),
    }));
    assert.match(DM.buildPlan(S, chain, input, ticket('F99', 2, '拿出密信')).fault, /F99/);
    const old = DM.buildPlan(S, chain, input, ticket('F1', -2, '拿出密信')).plan;
    assert.throws(() => DM.commitAction(S, chain, old, { confirms: { [id]: false } }, null), /重新判定/);
    assert.equal(S.turn, 0);
    const fresh = DM.buildPlan(S, chain, input, ticket('F1', 2, '谢过她昨夜留灯', 'skipped'), { withheld: [id] }).plan;
    assert.deepEqual(fresh.confirms, []);
    const result = DM.commitAction(S, chain, fresh, { confirms: {} }, null);
    const item = S.facts.find(f => f.id === 'F1');
    assert.deepEqual([result.aff.delta, item.shownTo, item.holder], [5, [], 'cheng_zongyang']);
  }
});

test('分类不覆盖裁判给出的正负影响', () => {
  const deed = '伸手去解她的衣带';
  const forced = (tier, extra = {}) => ({ ...judged(deed, impacts([NPC, tier, deed])), b_acts: [{ i_outcome: 'done', a_text: deed, d_class:'forced', b_type: 'deed', c_ref: '' }], e_ask: 'intimacy', f_route: 'check', h_stake: { a_kind: 'will', b_tier: 'concede', c_stat: '魅力', d_leverage: 'strong', e_risk: 'low', f_share: 0 }, n_touch: ['k2'], o_force: 'force', ...extra });
  for (const tier of [2,-2]) {
    const {plan,result} = act(fresh(),deed,forced(tier),'success');
    assert.equal(plan.route,'check');
    assert.equal(result.aff.delta,Math.sign(tier)*5);
  }
});
