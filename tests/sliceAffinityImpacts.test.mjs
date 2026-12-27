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
  a_read: '读法', b_acts: [{ a_text: input, b_type: 'say', c_ref: '' }], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
  h_stake: { a_kind: 'none', b_tier: 'concede', c_stat: '智谋', d_leverage: 'none', e_risk: 'low', f_share: 0 }, i_breach: false, j_effects: [], k_great: [], ...extra,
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

test('虚构对象、依据不是原话、档位越界、同一人第二条：归零并记进核账对照', () => {
  for (const [rows, why] of [
    [[['wang_mang', 3, '把随身的暖炉递给太后']], /主对象/],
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

test('程序的确定性结算优先：这一手已经有确定性结算动过好感，裁判档位不再叠加；掷骰没成，正向档位不结', () => {
  // 撒谎被当场识破之类的确定性结算走原有逻辑；这里用最直接的一条：结算前好感已被本手的确定性规则改动
  const S = fresh();
  const { plan } = DM.buildPlan(S, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 3, '把随身的暖炉递给太后']))));
  plan.ask = 'intimacy'; plan.stake = { ...plan.stake, kind: 'will' }; // 亲近之事掷骰做成：程序给 +4
  const result = DM.commitAction(S, sc, plan, { confirms: {} }, 'success');
  assert.equal(result.aff.delta, 4, '只有程序的 +4，没有再加裁判的 +10');
  // 掷骰失败：事没做成，正向档位不结；负向照结
  const F = fresh(), failed = DM.buildPlan(F, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 3, '把随身的暖炉递给太后'])))).plan;
  assert.equal(DM.commitAction(F, sc, failed, { confirms: {} }, 'fail').aff.delta, 0);
  const G = fresh(), rude = '臣当众讥讽太后不过是个妇人', bad = DM.buildPlan(G, sc, rude, DM.normJudge(judged(rude, impacts([NPC, -2, '讥讽太后不过是个妇人'])))).plan;
  assert.equal(DM.commitAction(G, sc, bad, { confirms: {} }, 'fail').aff.delta, -5);
  // 预检（判定卡上的预告）不结算
  const P = fresh(), pre = DM.buildPlan(P, sc, INPUT, DM.normJudge(judged(INPUT, impacts([NPC, 2, '把随身的暖炉递给太后'])))).plan;
  assert.equal(DM.commitAction(P, sc, pre, { preview: true, confirms: {} }, null).aff.delta, 0);
});
