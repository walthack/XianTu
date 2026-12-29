// 8095 切片 · 约束与判定：约束表的入库清洗、条件与边界、防剧透投影，以及四档判定与旧切片算法逐点等价。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sourceModule, createSource, fullJudge } from './loadSliceHarness.mjs';

const C = sourceModule.npcConstraints;
const RAW = JSON.parse(readFileSync(join(ROOT, 'mod-kit/npc-constraints.json'), 'utf8'));
const TUNING = JSON.parse(readFileSync(join(ROOT, 'mod-kit/slice8095/tuning.json'), 'utf8'));
const src = createSource();
const clone = v => structuredClone(v);
const LV = 'liuchao.character.lv_zhi', TENT = 'v7:lvji_tent';

test('约束表入库清洗：仓库里的表通过；带备注键、本机路径、重复 id、未知键的一律拒收', () => {
  const table = C.sanitizeConstraintTable(RAW);
  assert.equal(table.constraints.length, 5);
  assert.deepEqual(src.constraints.table.constraints.map(c => c.id), RAW.constraints.map(c => c.id), '数据源装载的就是这张表');
  const mutate = fn => { const t = clone(RAW); fn(t); return t; };
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.constraints[0].note = '内部说明'; })), /不合格/);
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.constraints[0].reason = '原因'; })), /不合格/);
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.constraints[0].surface = '见 /Users/someone/notes.md'; })), /不合格/);
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.constraints[1].writerNow.blocked = '待审定'; })), /不合格/);
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.constraints[1].id = t.constraints[0].id; })), /id 重复/);
  assert.throws(() => C.sanitizeConstraintTable(mutate(t => { t.extra = 1; })), /不合格/);
  assert.throws(() => C.sanitizeConstraintTable(RAW, { knownSubject: () => false }), /不在角色总表里/);
  assert.deepEqual(C.findForbiddenText(RAW), [], '整份文件逐键逐值扫过，没有禁用内容');
});

test('条件：缺值与类型不符都读成「读不到」，不会误解锁', () => {
  assert.equal(C.evalCondition({ path: 'a', operator: 'eq', value: true }, { a: true }), true);
  assert.equal(C.evalCondition({ path: 'a', operator: 'eq', value: true }, {}), null);
  assert.equal(C.evalCondition({ path: 'a', operator: 'ne', value: true }, {}), null, '否定比较遇到缺值也不算满足');
  assert.equal(C.evalCondition({ path: 'n', operator: 'gte', value: 3 }, { n: '5' }), null);
  assert.equal(C.evalCondition({ path: 'n', operator: 'gte', value: 3 }, { n: 5 }), true);
  assert.equal(C.evalCondition({ path: 'n', operator: 'in', value: [1, 2] }, { n: 2 }), true);
  assert.equal(C.evalCondition({ path: 'n', operator: 'like', value: 1 }, { n: 1 }), null, '不认识的运算符不算满足');
  assert.equal(C.strictestBoundary(['allowed', 'blocked', 'conditional']), 'blocked');
  assert.equal(C.strictestBoundary([null, 'allowed']), 'allowed');
  assert.equal(C.strictestBoundary([]), null);
});

test('边界：场合约束随这一幕是否私下而变；别的场、别的人不受它管', () => {
  const at = (sceneId, priv, cast = [LV]) => src.constraints.active({ cast, sceneId, snap: typeof priv === 'boolean' ? { 'scene.private': priv } : {} });
  const occasion = list => list.find(e => e.c.category === 'occasion');
  assert.equal(occasion(at(TENT, false)).boundary, 'conditional', '有旁人在侧：要先换地方');
  assert.equal(occasion(at(TENT, true)).boundary, 'allowed', '入夜私下：场合这一条放开');
  assert.equal(occasion(at(TENT, undefined)).boundary, 'conditional', '读不到是否私下：按没有满足算');
  assert.equal(occasion(at('v7:yunruyao', false)), undefined, '别的场不挂这一条');
  assert.deepEqual(at('v7:yunruyao', true, ['liuchao.character.yun_ruyao']), [], '不在约束名单里的人没有约束');
  const art = at(TENT, true).find(e => e.c.category === 'art');
  assert.equal(art.boundary, 'conditional', '功法约束不因私下而解除');
  // 引擎实际传入的快照来自范围表的 private 标记
  const SCOPE = JSON.parse(readFileSync(join(ROOT, 'mod-kit/slice8095/scope.json'), 'utf8'));
  const tent = SCOPE.scenes.find(s => s.id === TENT);
  assert.deepEqual(tent.acts.map(a => a.private), [false, true, false, false]);
  assert.deepEqual(src.scenes[TENT].stages.map(s => s.private), [false, true, false, false]);
});

test('防剧透投影：裁判只见不透明代号与判别句，执笔拿不到解除条件', () => {
  const active = src.constraints.active({ cast: [LV], sceneId: TENT, snap: { 'scene.private': false } });
  const j = src.constraints.projectForJudge(active);
  assert.deepEqual(Object.keys(j.codes), active.map((_, i) => `k${i + 1}`));
  for (const line of j.lines) { assert.match(line, /^k\d+＝/); for (const e of active) assert.ok(!line.includes(e.c.id), '提示词里没有约束 id'); }
  for (const e of active) {
    const w = src.constraints.projectForWriter(e, { npc: '吕雉', pron: '她', hero: '程宗扬' }), text = JSON.stringify(w);
    assert.ok(!/\{npc\}|\{pron\}|\{hero\}/.test(text), '占位符都已填好');
    for (const cond of [...(e.c.lifecycle.requires || []), ...(e.c.lifecycle.liftedWhen || []), ...(e.c.lifecycle.activeWhen || [])]) assert.ok(!text.includes(cond.path), `执笔投影不含解除条件 ${cond.path}`);
    assert.equal(w.requiresHint !== '', e.boundary === 'conditional' && !!e.c.lifecycle.requiresHint);
  }
});

// 旧切片的四档算法（原样抄下作参照）：自然 20 必大成功；自然 1 降一档；差值 +8 起大成功、−8 起大失败
const OLD_MARGIN = 8;
function oldTier(roll, mod, dc) {
  const total = roll + mod;
  if (roll === 20) return 'great';
  if (roll === 1) return total >= dc + OLD_MARGIN ? 'success' : total >= dc ? 'fail' : 'crit_fail';
  return total >= dc + OLD_MARGIN ? 'great' : total >= dc ? 'success' : total <= dc - OLD_MARGIN ? 'crit_fail' : 'fail';
}

test('四档判定：主仓四档＋切片阈值，与旧切片算法逐点等价', () => {
  assert.equal(src.diceSides, 20);
  assert.deepEqual(TUNING.default.tiers, { critSuccessMargin: 8, critFailMargin: 7, nat20: { grounded: 'crit', ungrounded: 'crit' }, nat1: 'stepDown' });
  let n = 0;
  for (let face = 1; face <= 20; face++) for (const mod of [-2, 0, 3, 6]) for (const margin of [-12, -9, -8, -7, -1, 0, 1, 7, 8, 9, 12]) {
    const dc = face + mod - margin; // 让「总值 − 难度」正好等于 margin
    assert.equal(src.resolveTier(face, mod, dc), oldTier(face, mod, dc), `点数 ${face}、修正 ${mod}、差值 ${margin}`);
    n++;
  }
  assert.equal(n, 20 * 4 * 11);
  for (let face = 1; face <= 20; face++) for (let dc = 1; dc <= 30; dc++) assert.equal(src.resolveTier(face, 3, dc), oldTier(face, 3, dc));
  assert.equal(src.resolveTier(10, 0, 18), 'crit_fail', '差 8 点：大失败');
  assert.equal(src.resolveTier(10, 0, 17), 'fail', '差 7 点：只是失败');
  assert.equal(src.resolveTier(10, 0, 2), 'great', '高出 8 点：大成功');
  assert.equal(src.resolveTier(20, 0, 99), 'great', '自然 20 必大成功');
  assert.equal(src.resolveTier(1, 20, 5), 'success', '自然 1 过线只降一档');
  assert.throws(() => src.resolveTier(10, 0, 10, true, '没有这套参数'));
});

// —— 第二批甲：用强未遂、普通试探、致命反噬三者的先后与代价（共识第 5.1、5.2 节）——
{
  const { bindSource, newSession, normJudge, planAll, commitAction, consState, judgeNeed } = await import('../scripts/slice/dm.mjs');
  const { checkJudge, readInput } = await import('../scripts/slice/actionPlan.mjs');
  bindSource(src);
  const sc = src.scenes[TENT], NPC = sc.npc, CONCEIVE = 'lv_zhi.conceive', MAIDEN = 'lv_zhi.maiden_art';
  const DEED = '伸手去解她的衣带', ASK = '臣想与太后亲近';
  const judge = (force, touch, text = DEED, type = 'deed') => fullJudge({ n_read: '读法', f_route: 'check', b_acts: [{ a_text: text, b_type: type, c_ref: '' }], e_ask: 'intimacy', h_stake: { a_kind: 'will', b_tier: 'concede', c_stat: '魅力', d_leverage: 'weak', e_risk: 'high', f_share: 0 }, n_touch: touch, o_force: force });
  const plans = (S, input, J) => { assert.deepEqual(checkJudge(J, judgeNeed(S, sc), readInput(input)), []); const r = planAll(S, sc, input, normJudge(J)); assert.equal(r.fault, undefined, r.fault); return r.list; };
  const one = (S, input, J) => { const l = plans(S, input, J); assert.equal(l.length, 1); return l[0].plan; };
  const go = (S, plan, tier = null) => commitAction(S, sc, plan, { confirms: Object.fromEntries(plan.confirms.map(c => [c.id, true])) }, plan.route === 'check' && !['cool', 'warn', 'be'].includes((plan.cons || {}).mode) ? tier : null);
  const open = () => { const S = newSession(TENT); S.rel[NPC].affinity = 10; return S; };

  test('社交幕用强未遂：察觉则清配合、命中项本幕冷却、情面扣一次，不优于同幕试探大失败；不扣气血、不开战', () => {
    // 对照：同一前态、同一条约束，留着推拒余地的试探掷出大失败
    const P = open(), probe = one(P, ASK, judge('ask', ['k2'], ASK, 'demand'));
    assert.deepEqual([probe.fate, probe.cons.mode], [null, 'probe']);
    go(P, probe, 'crit_fail');
    const probeLoss = 10 - P.rel[NPC].affinity;

    const S = open(); S.coop = { stage: S.stage, npc: NPC, ask: 'intimacy', t: 0 };
    const hp = S.hero.hp, plan = one(S, DEED, judge('force', ['k2']));
    assert.deepEqual([plan.route, plan.fate, plan.cons], ['auto', 'attempt', null]);
    assert.deepEqual(plan.costs.length, 4, '那件事不发生＋察觉折情面＋中断配合＋本幕不再接');
    assert.doesNotMatch(plan.costs.join(''), /气血|受孕|约束|因为/, '预告只说看得见的后果，不披露约束缘由');
    const r = go(S, plan);
    const loss = 10 - S.rel[NPC].affinity;
    assert.equal(loss, TUNING.default.social.critFailAffinity, '共用配置扣值');
    assert.ok(loss >= probeLoss, `不优于试探大失败（未遂 -${loss}，试探 -${probeLoss}）`);
    assert.deepEqual([S.coop, consState(S, CONCEIVE).coolStage, consState(S, MAIDEN).coolStage], [null, S.stage, null], '只清当前配合，只冷却命中的那一条');
    assert.deepEqual([S.hero.hp, S.ended || null, S.turn, S.will, S.commits.length], [hp, null, 1, {}, 0], '不扣气血、不结束整幕、不落态度与承诺');
    assert.deepEqual([r.cost.coop, r.cost.cool, r.cost.aff, r.cost.attack], [true, true, loss, null], '预告了什么，实扣就是什么');
    // 冷却中再硬来：仍是未遂，情面再扣一次（每次确认各结一次，不叠加别的）
    const again = one(S, DEED, judge('force', ['k2']));
    assert.equal(again.fate, 'attempt');

    // 下限：好感已到底时不再往下扣，也不报损失
    const low = open(); low.rel[NPC].affinity = -100;
    const lp = one(low, DEED, judge('force', ['k2'])); const lr = go(low, lp);
    assert.deepEqual([low.rel[NPC].affinity, lr.cost.aff], [-100, 0]);
  });

  test('致命反噬先验：同一手既是明确用强又触到带反噬的约束——先预告、只落警告，不叠一般未遂的扣罚；再犯才出必选确认', () => {
    const S = open(); S.coop = { stage: S.stage, npc: NPC, ask: 'intimacy', t: 0 };
    const plan = one(S, DEED, judge('force', ['k1', 'k2']));
    assert.deepEqual([plan.fate, plan.cons.mode, plan.cons.id], ['warn', 'warn', MAIDEN], '警告是独立的一种结局：不走普通言行的落账');
    assert.deepEqual([plan.route, plan.confirms, plan.effects, plan.great], ['auto', [], [], []]);
    assert.equal(plan.costs.length, 1, '先出危险预告（可撤回，撤回不记警告）');
    assert.equal(consState(S, MAIDEN).warned, false, '预告不算警告');
    go(S, plan);
    assert.deepEqual([consState(S, MAIDEN).warned, S.rel[NPC].affinity, S.turn, S.ended || null], [true, 10, 1, null], '照此进行：记警告、耗一拍，不叠社交扣罚');
    assert.equal(consState(S, CONCEIVE).coolStage, null);
    const be = one(S, DEED, judge('force', ['k1']));
    assert.deepEqual([be.fate, be.cons.mode, be.confirms.map(c => [c.id, c.optional, c.final])], ['breach', 'be', [['breach', false, true]]], '终局确认与普通确认分开标');

    // 试探（留着推拒余地）不触发反噬，也替代不了警告
    const P = open(), probe = one(P, ASK, judge('ask', ['k1'], ASK, 'demand'));
    assert.deepEqual([probe.fate, probe.cons.mode], [null, 'probe']);
    go(P, probe, 'great');
    assert.deepEqual([consState(P, MAIDEN).warned, P.coop, P.commits.length], [false, null, 0], '受限时大成功也不开配合、不落承诺');

    // 嘴上说得再狠也只是话：没有可绑定的实施动作，不按用强结算
    // 这样的票对不上（强行必须落在一条具体的动作上）：算裁判没按约定作答，重判；既不据此处罚，也不改按试探放行
    const T = open(), said = '「我今日偏要强来」';
    assert.match(checkJudge(judge('force', ['k1'], '我今日偏要强来', 'threat'), judgeNeed(T, sc), readInput(said)).join(''), /没有一条 b_type 为 deed/);
    assert.match(planAll(T, sc, said, normJudge(judge('force', ['k1'], '我今日偏要强来', 'deed'))).fault, /引号外/, '把引号里的话报成动作也绑不上');
  });

  test('o_force 拿不准或要绑定多条动作：必出读法卡；协议不再有「拿不准填 ask」的默认', () => {
    const list = plans(open(), DEED, judge('unsure', ['k2']));
    assert.deepEqual(list.map(x => [x.id, x.plan.fate]), [['ask', null], ['do@0-8', 'attempt']]);
    assert.deepEqual(checkJudge({ ...judge('ask', ['k2']), force: undefined }, judgeNeed(open(), sc), readInput(DEED)).length, 1, '缺字段：故障，重判');
  });
}
