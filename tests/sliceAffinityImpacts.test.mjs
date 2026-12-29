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
  understanding: 'readable', a_read: '读法', b_acts: [{ a_text: input, b_type: 'say', c_ref: '' }], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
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

// ───────────── Codex 交叉复核第 1 轮（B4、B5）回归 ─────────────
test('B5 同一条未解除的现实约束：好感归约束矩阵独占——首次成功 +2（大成功 +3），之后再成功、冷却都是规则明定的零分，裁判档位不顶上去', () => {
  const scene = 'v7:lvji_tent', tent = DM.scenesNow()[scene], npc = tent.npc, input = '臣斗胆，求太后赐臣一个孩儿';
  const probe = (S, tier) => {
    const raw = judged(input, { e_ask: 'favor', n_touch: ['k3'], o_force: 'ask', ...impacts([npc, 3, '求太后赐臣一个孩儿']) });
    const { plan } = DM.buildPlan(S, tent, input, DM.normJudge(raw));
    assert.ok(plan.cons?.gate, '前提：这一手触到未解除的约束');
    assert.deepEqual(plan.impact, { id: npc, tier: 3, ev: '求太后赐臣一个孩儿' }, '前提：裁判档位本身合格');
    const noRoll = ['cool', 'warn', 'be'].includes(plan.cons.mode);
    return { mode: plan.cons.mode, delta: DM.commitAction(S, tent, plan, { confirms: {} }, noRoll ? null : tier).aff.delta };
  };
  const S = DM.newSession(scene);
  assert.deepEqual(['success', 'success', 'great'].map(tier => probe(S, tier).delta), [2, 0, 0], '同一存档连续三次成功试探：只有第一次 +2');
  assert.equal(S.rel[npc].affinity, 2);
  assert.equal(probe(DM.newSession(scene), 'great').delta, 3, '首次就是大成功：+3');
  // 失败不给；大失败 −2 并进入本幕冷却，冷却里再试不掷骰、不给分
  const F = DM.newSession(scene);
  assert.equal(probe(F, 'fail').delta, 0);
  assert.equal(probe(F, 'crit_fail').delta, -2);
  assert.deepEqual(probe(F, 'success'), { mode: 'cool', delta: 0 });
});

test('B4 按实际结果结：要交到对方手里的东西，确认卡上选了「只是嘴上说」就没有交付，正向档位不结；真交了才结；负向照结', () => {
  const scene = 'v7:lvzhi_chain', chain = DM.scenesNow()[scene], npc = chain.npc, input = '我将黑魔海密信原件递给吕雉';
  const give = (confirms, tier = 2) => {
    const S = DM.newSession(scene);
    const raw = judged(input, { b_acts: [{ a_text: input, b_type: 'give', c_ref: 'F1' }], ...impacts([npc, tier, '黑魔海密信原件递给吕雉']) });
    const { plan } = DM.buildPlan(S, chain, input, DM.normJudge(raw));
    assert.ok(plan.confirms.some(c => c.id === 'give:F1'), '前提：这一手要确认交付');
    const result = DM.commitAction(S, chain, plan, { confirms }, null);
    return { delta: result.aff.delta, holder: S.facts.find(f => f.id === 'F1').holder };
  };
  assert.deepEqual(give({ 'give:F1': false }), { delta: 0, holder: 'cheng_zongyang' }, '取消交付：物主没变，不冒领 +5');
  assert.deepEqual(give({ 'give:F1': true }), { delta: 5, holder: npc });
  assert.deepEqual(give({}), { delta: 5, holder: npc }, '可选确认缺省算同意');
  assert.equal(give({ 'give:F1': false }, -2).delta, -5, '负向不看交付成没成');
  // 账上本来就没有的东西：他手里另有别的物件时，裁判没报办不到就是编号对错了——重判，不改记成口头声称
  const S = DM.newSession(scene), ghost = '我把传国玉玺递给吕雉';
  const ghostRaw = (extra = {}) => judged(ghost, { b_acts: [{ a_text: ghost, b_type: 'give', c_ref: 'F99' }], ...impacts([npc, 3, '把传国玉玺递给吕雉']), ...extra });
  assert.match(DM.buildPlan(S, chain, ghost, DM.normJudge(ghostRaw())).fault, /c_ref 没有对上/);
  // 裁判报了缺物、账上也确实没有：办不到，照常过一拍，不给正向分，也不留下「声称持有」
  const { plan } = DM.buildPlan(S, chain, ghost, DM.normJudge(ghostRaw({ f_route: 'impossible', g_block: 'no_object' })));
  assert.deepEqual([plan.fate, plan.block, plan.unmet], ['impossible', 'no_object', []]);
  assert.equal(DM.commitAction(S, chain, plan, { confirms: {} }, null).aff.delta, 0);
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

test('R2-4 出示与交付同一口径：确认、取消、缺物都按那条言行实际有没有发生对账；同一句里另外说出口的话照结', () => {
  const scene = 'v7:lvzhi_chain', chain = DM.scenesNow()[scene], npc = chain.npc;
  const run = (kind, ref, input, actText, ev, confirms, tier = 2) => {
    const S = DM.newSession(scene);
    const raw = judged(input, { ...(ref === 'F99' ? { f_route: 'impossible', g_block: 'no_object' } : {}), b_acts: [{ a_text: actText, b_type: kind, c_ref: ref }, ...(actText === input ? [] : [{ a_text: input.replace(actText, '').replace(/^[，,]/, ''), b_type: 'say', c_ref: '' }])], ...impacts([npc, tier, ev]) });
    const { plan } = DM.buildPlan(S, chain, input, DM.normJudge(raw));
    const result = DM.commitAction(S, chain, plan, { confirms }, null);
    const F1 = S.facts.find(f => f.id === 'F1');
    return { delta: result.aff.delta, shown: F1.shownTo.includes(npc), holder: F1.holder, confirm: plan.confirms.map(c => c.id) };
  };
  // Codex 探针：出示，依据取整句
  const show = '我向吕雉出示黑魔海密信原件';
  assert.deepEqual(run('show', 'F1', show, show, show, { 'show:F1': false }), { delta: 0, shown: false, holder: 'cheng_zongyang', confirm: ['show:F1'] }, '取消出示：对方没看见，不冒领 +5');
  assert.deepEqual(run('show', 'F1', show, show, show, { 'show:F1': true }), { delta: 5, shown: true, holder: 'cheng_zongyang', confirm: ['show:F1'] }, '确认出示');
  assert.equal(run('show', 'F1', show, show, show, {}).delta, 5, '可选确认缺省算同意');
  assert.deepEqual(run('show', 'F99', show, show, show, {}), { delta: 0, shown: false, holder: 'cheng_zongyang', confirm: [] }, '账上没有的东西：空手虚指，不按出示给分');
  assert.equal(run('show', 'F1', show, show, show, { 'show:F1': false }, -2).delta, -5, '负向不看出示成没成');
  // 交付：确认、取消、缺物
  const give = '我将黑魔海密信原件递给吕雉';
  assert.equal(run('give', 'F1', give, give, '黑魔海密信原件递给吕雉', { 'give:F1': false }).delta, 0);
  assert.equal(run('give', 'F1', give, give, '黑魔海密信原件递给吕雉', { 'give:F1': true }).delta, 5);
  assert.equal(run('give', 'F99', give, give, '黑魔海密信原件递给吕雉', {}).delta, 0);
  // 同一句里独立说出口的话：出示／交付没发生，依据落在另一段话上的档位照结；依据落在没发生的那条言行上的不结
  for (const [kind, actText] of [['show', '我向吕雉出示黑魔海密信原件'], ['give', '我将黑魔海密信原件递给吕雉']]) {
    const mixed = `${actText}，又谢过她昨夜留灯`;
    assert.equal(run(kind, 'F1', mixed, actText, '谢过她昨夜留灯', { [`${kind}:F1`]: false }).delta, 5, `${kind} 取消，道谢照结`);
    assert.equal(run(kind, 'F99', mixed, actText, '谢过她昨夜留灯', {}).delta, 0, `${kind} 缺物：整手办不到，只过一拍，不结好感`);
    assert.equal(run(kind, 'F1', mixed, actText, '黑魔海密信原件', { [`${kind}:F1`]: false }).delta, 0, `${kind} 取消，拿那件东西当依据的不结`);
    assert.equal(run(kind, 'F99', mixed, actText, '黑魔海密信原件', {}).delta, 0, `${kind} 缺物`);
  }
});

test('二甲 用强未遂：裁判报的好感档位正负都不结，只按配置折一次情面；裁判自称「瞒住了」不作数', () => {
  const deed = '伸手去解她的衣带';
  const forced = (tier, extra = {}) => ({ ...judged(deed, impacts([NPC, tier, deed])), b_acts: [{ a_text: deed, d_class:'forced', b_type: 'deed', c_ref: '' }], e_ask: 'intimacy', f_route: 'check', h_stake: { a_kind: 'will', b_tier: 'concede', c_stat: '魅力', d_leverage: 'strong', e_risk: 'low', f_share: 0 }, n_touch: ['k2'], o_force: 'force', ...extra });
  const loss = source.tuning.social.critFailAffinity;
  for (const tier of [2, -2]) {
    const S = fresh(); S.rel[NPC].affinity = 20;
    const { plan, result } = act(S, deed, forced(tier));
    assert.deepEqual([plan.fate, plan.impact], ['attempt', null]);
    assert.equal(S.rel[NPC].affinity, 20 - loss, `裁判档位 ${tier}：只扣程序核准的那一次`);
    assert.equal(result.cost.aff, loss);
  }
  const H = fresh(); H.rel[NPC].affinity = 20;
  const hid = act(H, deed, forced(2, { c_hidden: '不叫她察觉', d_public: '抬手整了整衣袖' }));
  // 察觉由程序按在场与阻隔核定：二人当面、没有遮挡，裁判写了「不叫她察觉」也不算隐瞒成功
  assert.deepEqual([hid.plan.fate, hid.plan.attempt.perceived, H.rel[NPC].affinity, hid.result.cost.aff], ['attempt', true, 20 - loss, loss]);
});
