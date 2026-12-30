// 人物关系方案 PR-B：AI 好感判定协议与统一结算。
// 换算（档位 → 分值）、impacts 校验、裁判路径的覆盖边界（进了就关旧 add）、统一结算的优先级与去重、模型写主仆被拒。全部离线，模型用假回包。
import assert from 'node:assert/strict';
import test from 'node:test';
import { DUAN_QIANG, NING_YU, WANG_ZHE, itemEntry, makeSave, mods, profileOf, runtimeOf, ticket } from './freeActionFixture.mjs';
import { load } from './freeActionFixture.mjs';

const J = await load('../src/modules/scenarioMods/affinityJudge.ts');
const BC = await load('../src/modules/scenarioMods/beatConsequences.ts');
const LADDER = await load('../src/modules/scenarioMods/affinityLadder.ts');
const { validateModelCommandPipeline } = await load('../src/utils/modelCommandPipeline.ts');
const { CONTENT_PACKS } = await load('../src/modules/contentPacks/index.ts');
const N = mods.numbers, cfg = () => N.GAME_NUMBERS.affinity.judge;
const favorOf = (save, id) => profileOf(save, id).好感度;
const stats = save => J.affinityJudgeStats(save);
const quiet = async fn => { const saved = {}; for (const k of ['log', 'info', 'warn', 'debug']) { saved[k] = console[k]; console[k] = () => {}; } try { return await fn(); } finally { Object.assign(console, saved); } };
const reply = (impacts, extra = {}) => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [], ...(impacts === undefined ? {} : { impacts }), ...extra });
const impact = (id, tier, ev) => ({ id, tier, ev });
const addCmd = (id, value) => ({ action: 'add', key: mods.affinity.npcRecordPath(id, '好感度'), value });
const intent = (save, text, generate) => quiet(() => mods.router.resolveNaturalIntent({ saveData: save, playerText: text, selected: null, generate }));

/** 记下一次行动并让它生效：没有判定卡要等的普通发送（界面先 noteJudgeBeat，过了全部「停下等确认」的出口后 armJudgeBeat）。 */
const note = (save, judged, text) => { const changed = J.noteJudgeBeat(save, judged, text); J.armJudgeBeat(save); return changed; };
/** 校验链里被好感统一结算拒收的指令及原因（别的护栏拒的不算）。 */
const poolReasons = out => out.rejectedCommands.flatMap(item => { const hit = /好感统一结算.*（(.+)）/.exec(item.errors[0] || ''); return hit ? [hit[1]] : []; });
const JE = mods.judgement;
/** 界面签发判定卡的那一回合：记下行动（不生效）→ 真实的 createJudgementProposal → persistPendingJudgement → 行动绑上卡号。 */
function issueCard(save, result, text) {
  J.noteJudgeBeat(save, result.affinityJudge, text);
  const card = JE.persistPendingJudgement(save, JE.createJudgementProposal({
    actionText: text, kind: 'escape', whyNow: '追兵已近', difficulty: { band: 'normal', value: 10 }, factors: [],
    stakes: { success: '引开了', partial: '引开一半', failure: '没引开' }, canonPolicy: 'free', createdAtTurn: turnOf(save),
  }));
  J.holdJudgeBeat(save);
  return card;
}
/** 玩家确认判定卡（executePendingJudgement）之后的二次执行开头：掷骰结果记到行动上，行动生效。 */
function confirmCard(save, card, outcome) {
  const resolution = JE.resolvePendingJudgement(save, card.id, { currentTurn: turnOf(save), testOutcome: outcome });
  J.noteJudgeOutcome(save, resolution.outcome);
  return J.armJudgeBeat(save);
}
const turnOf = save => save.系统.历史.叙事.length;
/** 叙事入史：getNarrativeTurn 从这里起加一。真实回合里它夹在作者事件之后、模型指令校验链之前。 */
const narrate = save => { save.系统.历史.叙事.push({ role: 'assistant', content: '…' }); };
/** 回合末：引擎（advanceScenarioRuntime）取走待发的好感变化流。 */
const endBeat = save => { delete runtimeOf(save).pendingLineAffinityGrants; };
/**
 * 一个完整回合，按生产调用顺序：行动识别 → 记下这次行动与裁判结果 → 行动生效（没有判定卡要等）→ 作者事件／自由行动票（author，叙事入史之前）→ 叙事入史 →
 * 模型指令校验链（裁判档位在这里结算、模型 add 在这里过账）→ 执行放行的 add → 回合末。
 */
async function turn(save, text, raw, commands = [], { judged = true, author } = {}) {
  const result = judged ? await intent(save, text, typeof raw === 'function' ? raw : async () => raw) : { kind: 'button' };
  J.noteJudgeBeat(save, result.affinityJudge, text);
  J.armJudgeBeat(save);
  const authored = author?.(save, result);
  narrate(save);
  const piped = await pipe(save, commands);
  endBeat(save);
  return { result, authored, ...piped };
}
async function pipe(save, commands) {
  const out = await quiet(() => validateModelCommandPipeline(structuredClone(commands), save));
  for (const cmd of out.validCommands) if (cmd.action === 'add' && /好感度$/.test(cmd.key)) { const ref = mods.affinity.splitRecordPath(cmd.key)[2]; profileOf(save, mods.affinity.resolveRelationshipId(save, ref, runtimeOf(save).canon?.characters || []) || ref).好感度 += cmd.value; }
  return out;
}

test('换算：档位 → 基础分 2／5／10，0 档为 0；数值全部来自 game-numbers 的 affinity.judge', () => {
  assert.deepEqual([cfg().tierBase['1'], cfg().tierBase['2'], cfg().tierBase['3']], [2, 5, 10]);
  assert.deepEqual([cfg().resistance.lowStance, cfg().resistance.deepHostileAtOrBelow, cfg().resistance.deepHostile], [0.5, -60, 0.25]);
  for (const [tier, want] of [[0, 0], [1, 2], [2, 5], [3, 10], [-1, -2], [-2, -5], [-3, -10]]) assert.equal(J.tierAffinityDelta(tier, 30).delta, want, `tier ${tier}`);
  for (const bad of [4, -4, 1.5, NaN, '2', null]) assert.equal(J.tierAffinityDelta(bad, 30).delta, 0, `非法档位 ${String(bad)}`);
  // 改数值表即改结果（没有硬编码）
  N.applyGameNumbers({ affinity: { judge: { tierBase: { 2: 7 } } } });
  try { assert.equal(J.tierAffinityDelta(2, 30).delta, 7); } finally { N.applyGameNumbers({ affinity: { judge: { tierBase: { 2: 5 } } } }); }
});

test('换算：正向阻力只看当前好感（low ×0.5，≤-60 ×0.25），负向一律不打折；小数四舍五入，非零档位不会被取整成 0', () => {
  // low 档（-10 及以下）：2×0.5=1；5×0.5=2.5→3；10×0.5=5
  assert.deepEqual([1, 2, 3].map(t => J.tierAffinityDelta(t, -10).delta), [1, 3, 5]);
  assert.deepEqual([1, 2, 3].map(t => J.tierAffinityDelta(t, -59).delta), [1, 3, 5]);
  // 深度敌对（≤-60）：2×0.25=0.5→至少 1；5×0.25=1.25→1；10×0.25=2.5→3
  assert.deepEqual([1, 2, 3].map(t => J.tierAffinityDelta(t, -60).delta), [1, 1, 3]);
  assert.deepEqual([1, 2, 3].map(t => J.tierAffinityDelta(t, -100).delta), [1, 1, 3]);
  // mid／high 不打折（没有「高好感再减半」这类变相上限）
  for (const fav of [-9, 0, 39, 40, 60, 95]) assert.deepEqual([1, 2, 3].map(t => J.tierAffinityDelta(t, fav).delta), [2, 5, 10], `fav ${fav}`);
  // 负向在任何好感下都是整额
  for (const fav of [-100, -60, -10, 0, 80]) assert.deepEqual([-1, -2, -3].map(t => J.tierAffinityDelta(t, fav).delta), [-2, -5, -10], `fav ${fav}`);
  // 全域扫一遍：重复系数不为 0 时，正向非零档位至少 +1
  const live = cfg().repeat.factors.map((f, i) => [f, i]).filter(([f]) => f > 0).map(([, i]) => i);
  for (let fav = -100; fav <= 100; fav++) for (const tier of [1, 2, 3]) for (const used of live) {
    assert.ok(J.tierAffinityDelta(tier, fav, used).delta >= cfg().minAppliedAbs, `fav ${fav} tier ${tier} used ${used}`);
  }
});

test('换算：重复递减只管正向，窗口内次数用尽才是 0（worn），负向不递减', () => {
  assert.deepEqual(cfg().repeat.factors, [1, 0.5, 0.25, 0]);
  assert.deepEqual([0, 1, 2, 3, 9].map(used => J.tierAffinityDelta(2, 30, used).delta), [5, 3, 1, 0, 0]);
  assert.equal(J.tierAffinityDelta(2, 30, 3).worn, true);
  assert.deepEqual([0, 1, 2, 3, 9].map(used => J.tierAffinityDelta(-2, 30, used).delta), [-5, -5, -5, -5, -5]);
  // 阻力与递减叠加仍不为 0：-80 时第 3 次的一档善意 2×0.25×0.25=0.125 → +1
  assert.equal(J.tierAffinityDelta(1, -80, 2).delta, 1);
});

test('深度敌对不会永久零增长：从 -100 起每天一次一档善意，好感逐日上升', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: -100 } });
  const seen = [];
  for (let day = 0; day < 30; day++) {
    await turn(save, '我替凝羽包扎伤口', reply([impact(NING_YU, 1, '替凝羽包扎伤口')]));
    seen.push(favorOf(save, NING_YU));
    save.元数据.时间.日 += 2;
  }
  assert.ok(seen.every((value, i) => i === 0 || value > seen[i - 1]), JSON.stringify(seen));
  assert.equal(seen[0], -99);
});

test('impacts 校验：缺字段、不是数组、虚构对象、依据不是原话、多余字段、档位越界都归零并给出原因；0 档不算丢弃；每人最多一条', () => {
  const save = makeSave({ present: [NING_YU] });
  const text = '我把水囊递给凝羽，又替段强挡了一下';
  const V = raw => mods.ticket.validateAffinityImpacts(raw, text, save);
  assert.deepEqual(V(undefined), { status: 'missing_field', impacts: [], discards: [{ reason: 'missing_field' }] });
  assert.deepEqual(V({ id: NING_YU }), { status: 'bad_shape', impacts: [], discards: [{ reason: 'not_array' }] });
  assert.deepEqual(V([]), { status: 'ok', impacts: [], discards: [] });
  const ok = V([impact(NING_YU, 1, '把水囊递给凝羽'), impact(DUAN_QIANG, 2, '替段强挡了一下')]);
  assert.deepEqual(ok.impacts.map(i => [i.id, i.tier]), [[NING_YU, 1], [DUAN_QIANG, 2]]);
  const reasons = raw => V(raw).discards.map(d => d.reason);
  assert.deepEqual(reasons([impact('lcq.character.nobody', 3, '把水囊递给凝羽')]), ['unknown_target'], '虚构对象');
  assert.deepEqual(reasons([impact(WANG_ZHE, 3, '把水囊递给凝羽')]), ['unknown_target'], '不在场的人');
  assert.deepEqual(reasons([impact(NING_YU, 2, '救了凝羽一命')]), ['bad_evidence'], '依据不在原话里');
  assert.deepEqual(reasons([impact(NING_YU, 2, '把水囊递给凝羽，替段强')]), ['bad_evidence'], '依据不是连续片段');
  assert.deepEqual(reasons([{ ...impact(NING_YU, 1, '把水囊递给凝羽'), delta: 15 }]), ['extra_fields'], '模型不许带分值');
  assert.deepEqual(reasons([{ id: NING_YU, tier: 1 }]), ['missing_fields']);
  for (const tier of [4, -4, 1.5, '2', null]) assert.deepEqual(reasons([impact(NING_YU, tier, '把水囊递给凝羽')]), ['bad_tier'], String(tier));
  assert.deepEqual(V([impact(NING_YU, 0, '')]), { status: 'ok', impacts: [], discards: [] }, '0 档＝模型明说无影响');
  const twice = V([impact(NING_YU, 1, '把水囊递给凝羽'), impact(NING_YU, 3, '把水囊递给凝羽')]);
  assert.deepEqual([twice.impacts.map(i => i.tier), twice.discards.map(d => d.reason)], [[1], ['duplicate_target']]);
  // 依据只做原文包含判断：不按字面判善恶（同一段话报正档负档都过校验，档位是模型的判断）
  assert.equal(V([impact(NING_YU, -2, '把水囊递给凝羽')]).impacts.length, 1);
});

test('协议：行动识别请求带 impacts 说明与精简人物上下文（立场、身份、近期记忆）；回包示例里有 impacts；不新增模型调用', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 45 } });
  profileOf(save, NING_YU).记忆 = ['旧事一', '旧事二', '程宗扬替她挡过一刀'];
  const calls = [];
  const result = await intent(save, '我把水囊递给凝羽', async input => { calls.push(input); return reply([impact(NING_YU, 1, '把水囊递给凝羽')]); });
  assert.equal(calls.length, 1, '只有原来那一次行动识别请求');
  assert.match(calls[0].systemPrompt, /impacts（必填，恒为数组）/);
  assert.match(calls[0].systemPrompt, /"impacts":\[\]/);
  assert.match(calls[0].systemPrompt, /不要输出分值/);
  const people = JSON.parse(calls[0].userPrompt).affinityPeople;
  const ningyu = people.find(p => p.id === NING_YU);
  assert.ok(ningyu.stance.startsWith(LADDER.tierOf(45).name), ningyu.stance);
  assert.ok(typeof ningyu.identity === 'string' && ningyu.identity.length > 0 && ningyu.identity.length <= cfg().context.motiveChars);
  assert.equal(ningyu.motive, undefined, '没有登记图谋就不带动机，不拿身份顶替（B7）');
  assert.deepEqual(ningyu.memories, ['旧事二', '程宗扬替她挡过一刀'], '只带最近几条');
  assert.deepEqual(result.affinityJudge, { status: 'ok', impacts: [impact(NING_YU, 1, '把水囊递给凝羽')], discards: [] });
  // 开关关掉：提示词不带、结果不带，回到旧通道
  N.applyGameNumbers({ affinity: { judge: { enabled: false } } });
  try {
    const off = await intent(save, '我把水囊递给凝羽', async input => { calls.push(input); return reply(undefined); });
    assert.doesNotMatch(calls.at(-1).systemPrompt, /impacts/);
    assert.equal(off.affinityJudge, undefined);
  } finally { N.applyGameNumbers({ affinity: { judge: { enabled: true } } }); }
});

test('验收：十次寒暄好感不变——裁判报空数组，模型每回合想 add 的 +3 一律不收', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  for (let i = 0; i < 10; i++) {
    const out = await turn(save, `凝羽，今天天气不错（第${i + 1}次）`, reply([]), [addCmd(NING_YU, 3)]);
    assert.equal(out.validCommands.length, 0);
    assert.match(out.rejectedCommands[0].errors[0], /closed_by_judge/);
  }
  assert.equal(favorOf(save, NING_YU), 10);
  assert.deepEqual([stats(save).entered, stats(save).empty, stats(save).model_add_closed_by_judge], [10, 10, 10]);
});

test('验收：假设、转述不算履约——裁判不列就不结；拿原话里没有的话当依据的条目归零留统计', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  await turn(save, '如果我替凝羽挡下这一刀，她会不会记我的好？', reply([]), [addCmd(NING_YU, 5)]);
  assert.equal(favorOf(save, NING_YU), 10, '假设句');
  // 转述：模型把「别人说过的话」当成玩家做了的事，依据不在玩家原话里
  await turn(save, '段强说他昨天救过凝羽', reply([impact(NING_YU, 3, '程宗扬救了凝羽')]), [addCmd(NING_YU, 5)]);
  assert.equal(favorOf(save, NING_YU), 10, '转述');
  assert.equal(stats(save).bad_evidence, 1);
  assert.equal(stats(save).model_add_closed_by_judge, 2);
});

test('验收：漏字段、虚构对象归零并留统计，不回退旧 add；裁判请求失败、坏 JSON 同样不回退', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const model = [addCmd(NING_YU, 8)];
  let out = await turn(save, '我把水囊递给凝羽', reply(undefined), model);
  assert.equal(out.result.affinityJudge.status, 'missing_field');
  out = await turn(save, '我把水囊递给凝羽', reply('无'), model);
  assert.equal(out.result.affinityJudge.status, 'bad_shape');
  out = await turn(save, '我把水囊递给凝羽', reply([impact('lcq.character.ghost', 3, '把水囊递给凝羽')]), model);
  assert.deepEqual(out.result.affinityJudge.impacts, []);
  out = await turn(save, '我把水囊递给凝羽', async () => { throw new Error('timeout'); }, model);
  // 请求失败时这一回合是停下（合同拍）还是降级照常演出由原有规则定；只要继续，就按「进过裁判路径、裁判失败」记，旧 add 不回来
  assert.equal(out.result.affinityJudge.status, 'failed');
  out = await turn(save, '我把水囊递给凝羽', '这不是 JSON', model);
  assert.equal(out.result.affinityJudge.status, 'failed');
  assert.equal(favorOf(save, NING_YU), 10, '五种情形都没有任何加分');
  const s = stats(save);
  assert.deepEqual([s.entered, s.missing_field, s.bad_shape, s.unknown_target, s.failed, s.model_add_closed_by_judge], [5, 1, 1, 1, 2, 5]);
});

test('裁判档位照换算结算：进玩家可见的好感变化流，同一本账记下这一拍；模型 add 同拍不再叠加', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  const text = '我替凝羽挡下那一刀';
  const result = await intent(save, text, async () => reply([impact(NING_YU, 3, '替凝羽挡下那一刀')]));
  note(save, result.affinityJudge, text);
  assert.equal(favorOf(save, NING_YU), 10, '识别阶段只收集，不写');
  const out = await pipe(save, [addCmd(NING_YU, 15), addCmd(DUAN_QIANG, 4)]);
  assert.equal(favorOf(save, NING_YU), 20);
  assert.equal(favorOf(save, DUAN_QIANG), 0, '进了裁判路径的拍，没被点到的人也不收模型 add');
  assert.equal(out.validCommands.length, 0);
  const grant = runtimeOf(save).pendingLineAffinityGrants.at(-1);
  assert.deepEqual([grant.characterId, grant.from, grant.to, grant.weightId], [NING_YU, 10, 20, 'judge.tier3']);
  assert.equal(mods.state.affinityBeatTaken(save, NING_YU, 0), true, '同一本账');
  assert.equal(stats(save).applied, 1);
});

test('验收：重试、断线恢复、重放不重复结算——同一行动一个行动号；叙事失败丢弃的那次没有落账，重发只结一次', async () => {
  let save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const text = '我替凝羽挡下那一刀', raw = reply([impact(NING_YU, 3, '替凝羽挡下那一刀')]);
  const send = async s => { const r = await intent(s, text, async () => raw); note(s, r.affinityJudge, text); narrate(s); return pipe(s, []); };
  // 叙事失败：主流程在存档副本上处理回包，失败整份丢弃——存档里这次行动什么都没留下
  const discarded = structuredClone(save);
  await send(discarded);
  assert.deepEqual([favorOf(discarded, NING_YU), favorOf(save, NING_YU)], [20, 10]);
  // 重发：结一次
  await send(save);
  assert.equal(favorOf(save, NING_YU), 20);
  const actionId = runtimeOf(save).affinityJudge.beat.actionId;
  // 同一行动再跑校验链（重放、别的入口重入）：这一拍的记录已处理过，不再结；仍然是裁判拍（旧通道不重开，见 B2 回归）
  assert.deepEqual(J.settleJudgedAffinity(save), { entered: true, rows: [], actionId, main: true });
  // 断线恢复（存档序列化往返）、本拍占位被清、展示历史又长了两条之后再放同一份回包：仍只结一次，模型 add 也不收
  save = JSON.parse(JSON.stringify(save));
  delete runtimeOf(save).pendingLineAffinityGrants;
  narrate(save); narrate(save);
  assert.equal((await pipe(save, [addCmd(NING_YU, 9)])).validCommands.length, 0);
  assert.equal(favorOf(save, NING_YU), 20);
  assert.equal(runtimeOf(save).affinityJudge.beat.actionId, actionId, '行动号随存档走');
  // 即使记录上的「已处理」标记丢了，按行动号记的回执还在，不再结
  delete runtimeOf(save).affinityJudge.beat.done;
  assert.deepEqual(J.settleJudgedAffinity(save).rows.map(r => r.reason), ['replayed']);
  assert.equal(favorOf(save, NING_YU), 20);
});

test('需掷骰或确认的行动：识别那一回合只收集；断线恢复（存档序列化往返）后，确认那一回合才结算，只结一次', async () => {
  let save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const text = '我冒险替凝羽引开追兵';
  const result = await intent(save, text, async () => reply([impact(NING_YU, 2, '替凝羽引开追兵')]));
  const card = issueCard(save, result, text);
  assert.equal(favorOf(save, NING_YU), 10, '判定卡待确认：没有走到校验链，不结');
  save = JSON.parse(JSON.stringify(save));
  // 确认后的二次执行：不重跑识别、不重记（界面不调 noteJudgeBeat），校验链取存档里那份记录
  confirmCard(save, card, 'success');
  narrate(save);
  await pipe(save, [addCmd(NING_YU, 9)]);
  assert.equal(favorOf(save, NING_YU), 15);
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 15);
});

test('同一句里已经出了自由行动票的对象：好感由票按结果结算，裁判档位让位（每人每轮最多一条）', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const text = '我一拳打向凝羽';
  const tickets = [{ actionClass: 'physical', variant: 'attack', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: '一拳打向凝羽', itemId: null }];
  const result = await intent(save, text, async () => reply([impact(NING_YU, -2, '一拳打向凝羽'), impact(DUAN_QIANG, -1, '一拳打向凝羽')], { tickets }));
  assert.equal(result.freeActionTickets.length, 1);
  // 路由不提前取舍（票成没成此刻还不知道），只把这张票的事实（做的什么、对谁、用什么、原话证据）带给结算
  assert.deepEqual(result.affinityJudge.impacts.map(i => i.id), [NING_YU, DUAN_QIANG]);
  assert.deepEqual(result.affinityJudge.tickets, [{ actionClass: 'physical', variant: 'attack', targetId: NING_YU, itemId: null, ev: '一拳打向凝羽' }]);
  assert.deepEqual(result.affinityJudge.discards, []);
  // 最终结算：票没有记成没成事，凝羽的好感归票结，裁判档位让位；段强的照结
  const before = favorOf(save, DUAN_QIANG);
  note(save, result.affinityJudge, text);
  narrate(save);
  await pipe(save, []);
  assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG) - before], [10, -2]);
  assert.equal(stats(save).covered_by_ticket, 1);
});

test('作者事件优先于裁判档位：这一拍作者的 affinityGrant 已经给了的人，裁判档位不再结', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  const text = '我替凝羽挡下那一刀，又拍了拍段强的肩';
  const result = await intent(save, text, async () => reply([impact(NING_YU, 3, '替凝羽挡下那一刀'), impact(DUAN_QIANG, 1, '拍了拍段强的肩')]));
  note(save, result.affinityJudge, text);
  // 作者事件在叙事处理里先结算（裁判档位此时还只是候选，没有先写先占）
  const event = { id: 'test.event.author', name: '作者拍', consequences: [{ kind: 'affinityGrant', characterId: NING_YU, grade: 'normal' }] };
  assert.equal(BC.settleBeatConsequences(save, runtimeOf(save), event, 'act', 'success', () => true), 1);
  const authored = 10 + N.GAME_NUMBERS.affinity.eventGrant.normal;
  assert.equal(favorOf(save, NING_YU), authored);
  save.系统.历史.叙事.push({ role: 'assistant', content: '…' }); // 叙事入史之后才到模型指令校验链
  const out = await pipe(save, [addCmd(NING_YU, 6)]);
  assert.equal(favorOf(save, NING_YU), authored, '裁判 +10 与模型 +6 都没有叠上去');
  assert.equal(favorOf(save, DUAN_QIANG), 2, '作者没点到的人照裁判档位结');
  assert.equal(out.validCommands.length, 0);
  assert.equal(stats(save).beat_taken, 1);
});

test('作者事件优先：这一拍完成的事件还有共历加分等着发的人，裁判档位与模型 add 都让位；标了 suppress 的事件不占', async () => {
  const setup = suppress => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
    const rt = runtimeOf(save);
    rt.affinityGrantedEventIds = [...(rt.completedEventIds || [])];
    rt.events.push({ id: 'test.event.shared', name: '共历', relatedCharacterIds: [NING_YU], ...(suppress ? { sharedExperience: 'suppress' } : {}) });
    (rt.completedEventIds ||= []).push('test.event.shared');
    return save;
  };
  const text = '我替凝羽挡下那一刀', raw = reply([impact(NING_YU, 3, '替凝羽挡下那一刀')]);
  const pendingSave = setup(false);
  assert.equal(J.sharedExperiencePending(pendingSave, NING_YU), true);
  await turn(pendingSave, text, raw);
  assert.equal(favorOf(pendingSave, NING_YU), 10, '留给随后的共历加分');
  assert.equal(stats(pendingSave).author_pending, 1);
  // 旧通道同理：没进裁判路径，模型 add 也不抢作者的
  const legacy = setup(false);
  const out = await turn(legacy, text, raw, [addCmd(NING_YU, 6)], { judged: false });
  assert.equal(favorOf(legacy, NING_YU), 10);
  assert.match(out.rejectedCommands[0].errors[0], /author_pending/);
  const suppressed = setup(true);
  assert.equal(J.sharedExperiencePending(suppressed, NING_YU), false);
  await turn(suppressed, text, raw);
  assert.equal(favorOf(suppressed, NING_YU), 20);
});

test('待命、死亡、没实际受影响的人不结算', async () => {
  const text = '我替凝羽挡下那一刀', raw = reply([impact(NING_YU, 3, '替凝羽挡下那一刀')]);
  const collect = async mutate => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
    const result = await intent(save, text, async () => raw);
    note(save, result.affinityJudge, text);
    mutate(save);
    const settled = J.settleJudgedAffinity(save);
    assert.equal(favorOf(save, NING_YU), 10);
    return settled.rows[0].reason;
  };
  // 结算时已不在场（识别之后离场）
  assert.equal(await collect(save => { const e = runtimeOf(save).events.find(x => x.id === 'lcq.event.s01_02'); e.relatedCharacterIds = e.relatedCharacterIds.filter(id => id !== NING_YU); }), 'absent');
  // 已记为死亡
  assert.equal(await collect(save => { runtimeOf(save).sceneLedger = { ...(runtimeOf(save).sceneLedger || {}), actors: { ...(runtimeOf(save).sceneLedger?.actors || {}), [NING_YU]: { characterId: NING_YU, status: 'dead' } } }; }), 'dead');
});

test('裁判覆盖边界：没进裁判路径的拍（按钮、试玩范围外的存档）仍走旧通道——模型 add 照收；同拍作者或自由行动已动过的人不收', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  // 上一拍进过裁判路径，这一拍是按钮：旧记录被清掉
  await turn(save, '凝羽，早', reply([]));
  let out = await turn(save, '（点按钮）', '', [addCmd(NING_YU, 4)], { judged: false });
  assert.equal(runtimeOf(save).affinityJudge.beat.status, 'legacy', '这一次行动记成旧通道行动（只带行动号）');
  assert.equal(out.validCommands.length, 1);
  assert.equal(favorOf(save, NING_YU), 14);
  // 试玩范围外的存档：不发行动识别请求，结果不带 affinityJudge
  const plain = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  for (const p of CONTENT_PACKS.playtests) delete plain.系统.扩展?.[p.extensionKey];
  const calls = [];
  const legacy = await intent(plain, '我把水囊递给凝羽', async () => { calls.push(1); return reply([impact(NING_YU, 1, '把水囊递给凝羽')]); });
  assert.deepEqual([calls.length, legacy.affinityJudge], [0, undefined]);
  out = await turn(plain, '我把水囊递给凝羽', reply([]), [addCmd(NING_YU, 4)]);
  assert.equal(favorOf(plain, NING_YU), 14, '旧通道保留');
  // 快路径（点按钮原句）同样不带
  const fast = mods.router.resolveNaturalIntentFastPath(save, '走', { playerLine: '走' });
  assert.deepEqual([fast.kind, fast.affinityJudge], ['button', undefined]);
  // 旧通道也过同一本账：下一拍自由行动已经动过段强，模型 add 不再叠加
  note(save, undefined, '（点按钮）');
  narrate(save);
  runtimeOf(save).pendingLineAffinityGrants = [{ characterId: DUAN_QIANG, from: 0, to: 3 }];
  out = await pipe(save, [addCmd(DUAN_QIANG, 5), addCmd(NING_YU, 1)]);
  assert.deepEqual(out.validCommands.map(c => mods.affinity.splitRecordPath(c.key)[2]), [NING_YU]);
  assert.match(out.rejectedCommands[0].errors[0], /beat_taken/);
});

test('模型写权限：主仆与归属类标签被拒（单字段、整人、父容器），否定与过去的说法、普通关系名、原样重写不拦', () => {
  const current = { npc: '同行' };
  const guard = (key, value, action = 'set') => LADDER.guardRelationTitleWrite({ action, key, value }, ref => current[ref]);
  for (const label of ['主仆', '主从', '仆从', '主人/忠诚仆从', '为主子效命', '投靠', '已归顺', '下属', '心腹部属', '主仆（命令关系）', '认主']) {
    const single = guard('社交.关系.npc.与玩家关系', label);
    assert.equal(single.command, null, label);
    assert.match(single.warning, /主仆／归属/, label);
    const whole = guard('社交.关系.npc', { 与玩家关系: label, 当前外貌状态: '神色如常' });
    assert.deepEqual(whole.command.value, { 当前外貌状态: '神色如常' }, `整人：${label}`);
    const parent = guard('社交.关系', { npc: { 与玩家关系: label, 好感度: 5 } });
    assert.deepEqual(parent.command.value, { npc: { 好感度: 5 } }, `父容器：${label}`);
  }
  for (const label of ['朋友', '同伴', '敌对', '不再是主仆', '曾是下属', '拒绝投靠', '亦敌亦友']) assert.notEqual(guard('社交.关系.npc.与玩家关系', label).command, null, label);
  current.npc = '主仆';
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主仆').command, null, '与存档现有标签逐字相同：没有写入新东西');
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主仆', 'delete').command, null);
  // 命令门（预处理阶段）同一判定
  const gate = LADDER.createAffinityCommandGate({ lookup: () => ({ favorability: 0, relationLabel: '同行' }) });
  assert.equal(gate({ action: 'set', key: '社交.关系.npc.与玩家关系', value: '主仆' }).command, null);
  assert.notEqual(gate({ action: 'set', key: '社交.关系.npc.与玩家关系', value: '朋友' }).command, null);
});

test('核心提示词不再有「好感变化就 add」的说法', async () => {
  const { readFile } = await import('node:fs/promises');
  for (const file of ['src/modules/scenarioMods/storyContext.ts', 'src/utils/prompts/cot/cotCore.ts', 'src/services/prompts/defaultPrompts.ts', 'src/utils/prompts/definitions/coreRules.ts']) {
    const code = await readFile(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(code, /好感变化 → add|好感\/记忆变化 → add 好感度|好感add\//, file);
    assert.match(code, /好感度?由系统/, file);
  }
});

// ───────────── Codex 交叉复核第 1 轮必改项回归（B1～B4、B6、B7；B5 在 sliceAffinityImpacts，B8 在 beatAffinityGrant） ─────────────
const SWAP = await load('../src/modules/scenarioMods/partySwapRules.ts');
const PRESENCE = await load('../src/modules/scenarioMods/presence.ts');
const TICKET = mods.ticket;
const HELP = '我替凝羽挡下那一刀', HELP_EV = '替凝羽挡下那一刀';
const critical = () => N.GAME_NUMBERS.affinity.eventGrant.critical;
const grantEvent = (id, grade = 'critical') => ({ id, name: '作者拍', consequences: [{ kind: 'affinityGrant', characterId: NING_YU, grade }] });

test('B1 生产顺序下连续四拍同一人 +2 档：累计 5、8、9、9——上一拍结的分不占下一拍', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const seen = [];
  for (let beat = 0; beat < 4; beat++) {
    await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
    seen.push(favorOf(save, NING_YU));
  }
  assert.deepEqual(seen, [5, 8, 9, 9]);
  assert.deepEqual([stats(save).applied, stats(save).worn, stats(save).beat_taken], [3, 1, undefined], '第四次是重复用尽，没有一次是被上一拍挡掉');
  // 负向连续三拍：每拍都结，不递减
  const rude = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 } });
  const down = [];
  for (let beat = 0; beat < 3; beat++) { await turn(rude, '我当众讥讽凝羽', reply([impact(NING_YU, -2, '当众讥讽凝羽')])); down.push(favorOf(rude, NING_YU)); }
  assert.deepEqual(down, [25, 20, 15]);
});

test('B1 上一拍的裁判分不挤掉下一拍的作者奖励：下一拍入史前发的关键拍奖励照给，同拍裁判档位让位；再下一拍裁判照结', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.equal(favorOf(save, NING_YU), 5);
  // 下一拍：作者事件在叙事入史之前结算
  const next = await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]), [], {
    author: s => BC.settleBeatConsequences(s, runtimeOf(s), grantEvent('test.event.next'), 'act', 'success', () => true),
  });
  assert.equal(next.authored, 1, '作者奖励写成了，没有被上一拍的裁判分记成 beat_taken');
  assert.equal(favorOf(save, NING_YU), 5 + critical(), '只有作者的关键拍奖励，裁判档位让位');
  assert.equal(stats(save).beat_taken, 1);
  const receipts = Object.values(runtimeOf(save).beatConsequenceReceipts || {});
  assert.ok(!JSON.stringify(receipts).includes('beat_taken'), JSON.stringify(receipts));
  // 再下一拍没有作者事件：作者上一拍记的账不挡这一拍的裁判
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.equal(favorOf(save, NING_YU), 5 + critical() + 3, '窗口内第二次正向 ×0.5');
});

test('B1 上一拍的裁判分不挤掉下一拍的自由行动票；上一拍回合末的共历加分（账上记在入史后的回合号）也不挡这一拍的裁判', async () => {
  const GIFT = 'test.item.gift';
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 }, items: { [GIFT]: itemEntry(GIFT, { 数量: 2 }) } });
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.equal(favorOf(save, NING_YU), 35);
  // 下一拍：票在叙事入史之前按结果结算
  const gave = await turn(save, '我把礼物送给凝羽', reply([]), [], { author: s => mods.turn.settleFreeActionTurn(s, [ticket('give', 'gift', NING_YU, { itemId: GIFT })], undefined) });
  assert.equal(gave.authored.givenFacts.length, 1);
  assert.ok(favorOf(save, NING_YU) > 35, `票的好感照结：${favorOf(save, NING_YU)}`);
  // 共历加分由冻结的 runtime 在回合末写，账上记的是入史之后的回合号——正好等于下一拍识别时的回合号
  const shared = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 } });
  narrate(shared);
  mods.state.writableFreeActionState(shared).affinityTurn[NING_YU] = turnOf(shared);
  await turn(shared, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.equal(favorOf(shared, NING_YU), 35);
  assert.deepEqual(runtimeOf(shared).affinityJudge.beat.prior, [NING_YU], '识别时已在账上的记成上一拍留下的');
});

test('B1 本拍末尾的共历排重保留：裁判结过的人挂在待发的好感变化流里，回合末共历查得到；回合末取走后不再占位', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 } });
  const result = await intent(save, HELP, async () => reply([impact(NING_YU, 2, HELP_EV)]));
  note(save, result.affinityJudge, HELP);
  narrate(save);
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 35);
  assert.equal(mods.state.affinityBeatTaken(save, NING_YU, turnOf(save)), true, '冻结 runtime 的共历结算用入史后的回合号查这本账');
  endBeat(save);
  assert.equal(mods.state.affinityBeatTaken(save, NING_YU, turnOf(save)), false, '下一拍的作者事件、自由行动票不被挡');
});

test('B2 裁判覆盖状态跟着行动回执：同一拍带命令重放、读档重放都不重开旧通道；新行动同一句话是新回执；真正的快路径才放行', async () => {
  let save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const hello = '凝羽，早';
  const result = await intent(save, hello, async () => reply([]));
  note(save, result.affinityJudge, hello);
  narrate(save);
  const first = await pipe(save, [addCmd(NING_YU, 3)]);
  const again = await pipe(save, [addCmd(NING_YU, 3)]);
  assert.deepEqual([first.validCommands.length, again.validCommands.length], [0, 0], '同一存档连续两次给校验链相同的 +3，都不收');
  assert.match(again.rejectedCommands[0].errors[0], /closed_by_judge/);
  // 读档重放（存档序列化往返）
  save = JSON.parse(JSON.stringify(save));
  assert.equal((await pipe(save, [addCmd(NING_YU, 3)])).validCommands.length, 0);
  assert.equal(favorOf(save, NING_YU), 10);
  assert.equal(stats(save).model_add_closed_by_judge, 3);
  endBeat(save);
  // 有档位的拍同理：结过一次，重放不再发分、也不放模型 add
  const receipt1 = (await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)])), runtimeOf(save).affinityJudge.beat.actionId);
  assert.equal(favorOf(save, NING_YU), 15);
  assert.equal((await pipe(save, [addCmd(NING_YU, 3)])).validCommands.length, 0);
  assert.equal(favorOf(save, NING_YU), 15);
  // 新行动、同一句话：回执不同，照常结（窗口内第二次 ×0.5）
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.notEqual(runtimeOf(save).affinityJudge.beat.actionId, receipt1);
  assert.equal(favorOf(save, NING_YU), 18);
  // 之后真正的快路径（按钮）：界面记下「这一拍没进裁判路径」，旧通道才放行
  const fast = await turn(save, '（点按钮）', '', [addCmd(NING_YU, 3)], { judged: false });
  assert.equal(fast.validCommands.length, 1);
  assert.equal(favorOf(save, NING_YU), 21);
});

test('B3 旧通道的模型 add 按人汇成一笔：重复指令、换别名再写只收一条，执行后才算已发；校验链重入不再收；下一次行动照常', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  note(save, undefined, '（点按钮）');
  narrate(save);
  const actionId = runtimeOf(save).affinityJudge.beat.actionId;
  const byName = { action: 'add', key: '社交.关系.凝羽.好感度', value: 3 };
  const out = await pipe(save, [addCmd(NING_YU, 3), addCmd(NING_YU, 3), byName, addCmd(DUAN_QIANG, 2), { action: 'set', key: '角色.位置.描述', value: '帐外' }]);
  assert.deepEqual(poolReasons(out), ['duplicate_target', 'duplicate_target'], '同一人第二条、换成名字再写一条');
  assert.deepEqual(out.validCommands.filter(c => /好感度$/.test(c.key)).map(c => c.value), [3, 2], '每人一条');
  assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG)], [13, 2]);
  assert.ok(mods.state.readFreeActionState(save).settled[`ma.${actionId}.${NING_YU}`], '放行的记回执，回执挂在行动号上');
  // 整条校验链：同一行动再跑一遍（重放），不再收
  const replay = await pipe(save, [addCmd(NING_YU, 3)]);
  assert.equal(replay.validCommands.length, 0);
  assert.match(replay.rejectedCommands[0].errors[0], /replayed/);
  assert.equal(favorOf(save, NING_YU), 13);
  endBeat(save);
  // 下一次行动：照常收一条
  const next = await turn(save, '（点按钮）', '', [addCmd(NING_YU, 3), addCmd(NING_YU, 3)], { judged: false });
  assert.equal(next.validCommands.length, 1);
  assert.equal(favorOf(save, NING_YU), 16);
  assert.deepEqual([stats(save).model_add_duplicate_target, stats(save).model_add_replayed], [3, 1]);
});

test('B3 旧通道与裁判共用目标资格：已死、权威缺席、待命的人不收模型 add；没有剧本运行时的存档不核对', async t => {
  const fresh = () => { const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } }); note(save, undefined, '（点按钮）'); narrate(save); return save; };
  const reasonOf = async save => { const out = await pipe(save, [addCmd(NING_YU, 3)]); assert.equal(favorOf(save, NING_YU), 10); return out.rejectedCommands[0]?.errors[0]; };
  // 已记为死亡
  const dead = fresh();
  runtimeOf(dead).sceneLedger = { ...(runtimeOf(dead).sceneLedger || {}), actors: { ...(runtimeOf(dead).sceneLedger?.actors || {}), [NING_YU]: { characterId: NING_YU, status: 'dead' } } };
  assert.match(await reasonOf(dead), /dead/);
  // 移出现场：场上登记着在场人物，她不在其中
  const gone = fresh(), scene = runtimeOf(gone).events.find(e => e.id === 'lcq.event.s01_02');
  scene.relatedCharacterIds = scene.relatedCharacterIds.filter(id => id !== NING_YU);
  assert.match(await reasonOf(gone), /absent/);
  // 待命（新换人规则）：按缺席处理、不拿好感
  t.after(() => SWAP.setPartySwapRulesForTest());
  SWAP.setPartySwapRulesForTest({ ...SWAP.partySwapRules(), enabled: true });
  const standby = fresh(), rt = runtimeOf(standby);
  rt.pathReceipts ||= {};
  rt.chronicle = [...(rt.chronicle || []), { id: 'chronicle.prev.lcq.event.s02_06', type: 'event', stageId: 'prev', sequence: 0 }];
  assert.equal(SWAP.dismissToStandby(rt, NING_YU).ok, true, '前提：凝羽在队，可以解散去待命');
  assert.ok(PRESENCE.authoritativeAbsentCharacterIds(rt).includes(NING_YU), '前提：待命的人在权威缺席名单里');
  assert.match(await reasonOf(standby), /absent/);
  // 同一个人，裁判档位同样不结（同一个判定）
  const judged = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } }), jr = runtimeOf(judged);
  const result = await intent(judged, HELP, async () => reply([impact(NING_YU, 3, HELP_EV)]));
  note(judged, result.affinityJudge, HELP);
  jr.pathReceipts ||= {};
  jr.chronicle = [...(jr.chronicle || []), { id: 'chronicle.prev.lcq.event.s02_06', type: 'event', stageId: 'prev', sequence: 0 }];
  assert.equal(SWAP.dismissToStandby(jr, NING_YU).ok, true);
  narrate(judged);
  assert.deepEqual(J.settleJudgedAffinity(judged).rows.map(row => row.reason), ['absent']);
  SWAP.setPartySwapRulesForTest();
  // 活着、在场：照收
  const ok = fresh();
  assert.equal((await pipe(ok, [addCmd(NING_YU, 3)])).validCommands.length, 1);
  // 没有剧本运行时的存档：不核对、不记回执，原样放行
  const bare = { 社交: { 关系: { 某人: { 名字: '某人', 好感度: 0 } } }, 系统: { 历史: { 叙事: [] } } };
  const cmds = [{ action: 'add', key: '社交.关系.某人.好感度', value: 1 }, { action: 'add', key: '社交.关系.某人.好感度', value: 1 }];
  const none = { entered: false, rows: [] };
  assert.deepEqual(J.screenModelAffinityAdds(bare, cmds, none), { commands: cmds, rejected: [] });
  assert.deepEqual(J.commitModelAffinityAdds(bare, cmds, none), { commands: cmds, rejected: [] });
});

test('B4 明确拒绝的赠礼不冒领成功奖励：票因物品不在背包被拒，依据落在这次赠礼上的正向档位不结；负向照留；真送出去的由票结', async () => {
  const GIFT = 'test.item.gift', text = '我把金钗送给凝羽', ev = '金钗送给凝羽';
  const giftTicket = itemId => [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: ev, itemId }];
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const refused = await turn(save, text, reply([impact(NING_YU, 2, ev)], { tickets: giftTicket('test.item.not_owned') }));
  assert.equal(refused.result.freeActionRefusals.length, 1, '前提：路由给出「这一下没有成事」');
  assert.deepEqual(refused.result.freeActionUnexecuted.map(t => t.evidence), [ev], '没成事的动作留下它的原话证据');
  assert.deepEqual(refused.result.affinityJudge.tickets, [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: 'test.item.not_owned', ev, unmet: true }], '没成事的票连同做的什么、对谁、用什么带给最终结算');
  assert.equal(favorOf(save, NING_YU), 0, '没送成，好感不动（原来 0→5）');
  assert.equal(stats(save).action_failed, 1);
  // 负向档位不看那件事成没成（话已出口）
  const rudeSave = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  await turn(rudeSave, text, reply([impact(NING_YU, -1, ev)], { tickets: giftTicket('test.item.not_owned') }));
  assert.equal(favorOf(rudeSave, NING_YU), -2);
  // 真有这件东西：票成立，好感由票按结果结一次，裁判档位让位
  const owned = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 }, items: { [GIFT]: itemEntry(GIFT) } });
  const given = await turn(owned, text, reply([impact(NING_YU, 2, ev)], { tickets: giftTicket(GIFT) }), [], {
    author: (s, result) => mods.turn.settleFreeActionTurn(s, result.freeActionTickets, undefined),
  });
  assert.equal(stats(owned).covered_by_ticket, 1);
  assert.equal(given.authored.givenFacts.length, 1);
  const grants = mods.state.readFreeActionState(owned).log.filter(row => row.targetId === NING_YU && row.delta);
  assert.equal(grants.length, 1, '只结了票那一笔');
  assert.equal(grants[0].actionClass, 'give');
});

test('B4 掷骰的结果决定影响：失败、大失败不给正向分，负向照结；成功照给；撤回判定不结算', async () => {
  const text = '我冒险替凝羽引开追兵，又骂了段强一句', raw = reply([impact(NING_YU, 2, '替凝羽引开追兵'), impact(DUAN_QIANG, -1, '骂了段强一句')]);
  const issue = async () => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 10 } });
    const result = await intent(save, text, async () => raw);
    return { save, card: issueCard(save, result, text) }; // 判定卡待确认：这一回合到此为止
  };
  const confirm = async ({ save, card }, outcome) => { confirmCard(save, card, outcome); narrate(save); const out = await pipe(save, []); endBeat(save); return out; };
  for (const outcome of ['failure', 'critical_failure']) {
    const run = await issue();
    await confirm(run, outcome);
    assert.deepEqual([favorOf(run.save, NING_YU), favorOf(run.save, DUAN_QIANG)], [10, 8], outcome);
    assert.equal(stats(run.save).action_failed, 1, outcome);
  }
  for (const outcome of ['partial', 'success', 'great_success']) {
    const run = await issue();
    await confirm(run, outcome);
    assert.deepEqual([favorOf(run.save, NING_YU), favorOf(run.save, DUAN_QIANG)], [15, 8], outcome);
  }
  // 结果记录只在变化时改存档；同一行动号
  const changed = await issue();
  assert.equal(J.noteJudgeOutcome(changed.save, 'failure'), true);
  assert.equal(J.noteJudgeOutcome(changed.save, 'failure'), false, '没变不重写存档');
  await confirm(changed, 'success');
  assert.equal(favorOf(changed.save, NING_YU), 15);
});

test('B6 明确的主仆与归属称谓被拒（单字段、整人、父容器）；普通同伴、第三方、否定、过去、原样重写不拦', () => {
  const current = { npc: '同行' };
  const guard = (key, value, action = 'set') => LADDER.guardRelationTitleWrite({ action, key, value }, ref => current[ref]);
  for (const label of ['主人', '主子', '主人的忠仆', '归属玩家', '程宗扬的忠仆', '奉程宗扬为主', '已认主人', '家臣', '奴才', '归附', '程宗扬麾下']) {
    const single = guard('社交.关系.npc.与玩家关系', label);
    assert.equal(single.command, null, label);
    assert.match(single.warning, /主仆／归属/, label);
    assert.deepEqual(guard('社交.关系.npc', { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { npc: { 与玩家关系: label, 好感度: 5 } }).command.value, { npc: { 好感度: 5 } }, `父容器：${label}`);
    assert.deepEqual(guard('社交', { 关系: { npc: { 与玩家关系: label, 好感度: 5 } } }).command.value, { 关系: { npc: { 好感度: 5 } } }, `社交整体：${label}`);
  }
  for (const label of ['同伴', '朋友', '战友', '盟友', '同行', '敌对', '客栈店主人', '不是主人', '并非主子', '曾是忠仆', '前主人', '拒绝认主', '不再归属', '吕冀的忠仆', '以大局为主要考量']) {
    assert.notEqual(guard('社交.关系.npc.与玩家关系', label).command, null, label);
  }
  current.npc = '主人的忠仆';
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主人的忠仆').command, null, '与存档现有标签逐字相同：没有写入新东西');
  assert.equal(guard('社交.关系.npc.与玩家关系', '主人').command, null, '换一种归属写法仍是新写入');
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主人', 'delete').command, null);
});

test('B7 裁判上下文（旧结构 worldActor.agendas 兼容）：动机取此人眼下登记的图谋，没有就不带、不拿身份顶替；关键记忆不被近期闲事挤掉；不带约束与底线', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 45 } });
  const bare = TICKET.affinityPeopleOf(save).find(p => p.id === NING_YU);
  assert.equal(bare.motive, undefined, '没有登记图谋：不带 motive');
  assert.ok(bare.identity, '身份单列在 identity');
  // 图谋：当前锚点事件世界行动合同里登记在她名下的目标
  const rt = runtimeOf(save), anchor = rt.events.find(e => e.id === 'lcq.event.s01_02');
  anchor.worldActor = { ...(anchor.worldActor || {}), agendas: [
    { id: 'agenda.other', characterId: DUAN_QIANG, goal: '找到回去的路' },
    { id: 'agenda.ningyu', characterId: NING_YU, goal: '查清商队里是谁走漏了行程' },
  ] };
  // 大事记忆一条，之后攒了五条近期闲事
  rt.actorEngine = { ...(rt.actorEngine || {}), actorMemory: { ...(rt.actorEngine?.actorMemory || {}), [NING_YU]: { relationships: {}, knowledge: [], updatedAtTurn: 3, episodes: [
    { id: 'ep.minor', eventId: 'x', summary: '在营地打过照面', tags: [], salience: 10, occurredAtTurn: 1 },
    { id: 'ep.major', eventId: 'x', summary: '程宗扬替她挡过一刀', tags: ['major_episode'], salience: 90, occurredAtTurn: 2 },
  ] } } };
  profileOf(save, NING_YU).记忆 = ['程宗扬替她挡过一刀', '闲事一', '闲事二', '闲事三', '闲事四', '闲事五'];
  const person = TICKET.affinityPeopleOf(save).find(p => p.id === NING_YU);
  assert.equal(person.motive, '查清商队里是谁走漏了行程');
  assert.notEqual(person.motive, person.identity);
  assert.equal(TICKET.affinityPeopleOf(save).find(p => p.id === DUAN_QIANG).motive, '找到回去的路', '各人取各人名下的');
  assert.deepEqual(person.keyMemories, ['程宗扬替她挡过一刀'], '大事留着');
  assert.deepEqual(person.memories, ['闲事四', '闲事五'], '近期记忆照旧只带最近几条，不重复大事');
  assert.ok(person.keyMemories.length <= cfg().context.keyMemories && person.memories.length <= cfg().context.memories);
  assert.deepEqual(Object.keys(person).sort(), ['band', 'id', 'identity', 'keyMemories', 'memories', 'motive', 'name', 'relation', 'stance'].filter(key => key in person).sort(), '只有这些栏：不带底线、约束原因、解除条件');
  // 请求里带的是同一份；系统提示讲清动机与身份的区别
  const calls = [];
  await intent(save, HELP, async input => { calls.push(input); return reply([]); });
  assert.deepEqual(JSON.parse(calls[0].userPrompt).affinityPeople.find(p => p.id === NING_YU), person);
  assert.match(calls[0].systemPrompt, /不要拿identity当动机/);
  assert.match(calls[0].systemPrompt, /keyMemories/);
});

// ───────────── Codex 第 2 轮必改项回归 ─────────────

test('R2-1 待确认与撤回：判定卡 pending 时校验链不消费候选；撤回、换做法后不留可执行候选（存档往返后直接跑校验链也不结）', async () => {
  const text = '我冒险替凝羽引开追兵', raw = reply([impact(NING_YU, 2, '替凝羽引开追兵')]);
  const issue = async () => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
    const result = await intent(save, text, async () => raw);
    return { save, card: issueCard(save, result, text) };
  };
  // 保持 pending：JSON 往返后不追加叙事、直接跑校验链（Codex 探针）——不结，记录也没被消费
  let { save, card } = await issue();
  save = JSON.parse(JSON.stringify(save));
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 0);
  assert.equal(runtimeOf(save).affinityJudge.beat.done, undefined, '待确认时不能消费');
  assert.equal(J.armJudgeBeat(save), false, '卡没确认，主流程也不能让它生效');
  // 之后玩家确认：照常结一次
  assert.equal(confirmCard(save, card, 'success'), true);
  narrate(save);
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 5);
  // 撤回（界面：cancelPendingJudgement → releaseJudgeBeat）
  ({ save, card } = await issue());
  JE.cancelPendingJudgement(save, card.id, turnOf(save));
  assert.equal(J.releaseJudgeBeat(save, card.id), true);
  save = JSON.parse(JSON.stringify(save));
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 0);
  assert.equal(runtimeOf(save).affinityJudge.beat, undefined, '撤回后不留候选');
  // 即便界面没来得及作废记录（只在判定账里记了 cancelled）：绑着这张卡的行动永远不生效
  ({ save, card } = await issue());
  JE.cancelPendingJudgement(save, card.id, turnOf(save));
  assert.equal(J.armJudgeBeat(save), false);
  runtimeOf(save).affinityJudge.beat.armed = true; // 哪怕标记被别处误置
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 0);
  // 换做法：作废后玩家改了一句再发，是另一次行动，只按新的那句结
  ({ save, card } = await issue());
  JE.cancelPendingJudgement(save, card.id, turnOf(save));
  J.releaseJudgeBeat(save, card.id);
  await turn(save, '凝羽，早', reply([]));
  assert.equal(favorOf(save, NING_YU), 0);
});

test('R2-1 只提示点卡片的发送不留候选；没生效的记录别的入口跑到校验链也不结', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  // 上一次行动正常结完
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.equal(favorOf(save, NING_YU), 5);
  const before = JSON.stringify(runtimeOf(save).affinityJudge.beat);
  // 这一次只提示点卡片：界面在记行动之前就返回了（noteJudgeBeat 排在该出口之后），存档里还是上一次已结完的记录
  await intent(save, HELP, async () => reply([impact(NING_YU, 3, HELP_EV)]));
  assert.equal(JSON.stringify(runtimeOf(save).affinityJudge.beat), before);
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 5);
  // 记了行动但没生效（主流程在生效前停下）：校验链不认
  const held = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const result = await intent(held, HELP, async () => reply([impact(NING_YU, 2, HELP_EV)]));
  J.noteJudgeBeat(held, result.affinityJudge, HELP);
  await pipe(held, []);
  assert.deepEqual([favorOf(held, NING_YU), runtimeOf(held).affinityJudge.beat.done], [0, undefined]);
});

test('R2-1 旁路调用不代结另一行动：主流程行动待确认或已生效时，旁路入口的校验链不结它的候选、不占它的回执', async () => {
  const text = '我冒险替凝羽引开追兵';
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const result = await intent(save, text, async () => reply([impact(NING_YU, 2, '替凝羽引开追兵')]));
  const card = issueCard(save, result, text);
  // 宗门面板等旁路入口：发起时登记旁路行动、拿到行动号，处理回包时按号认领（不追加叙事）
  const sect = J.beginBypassAction(save);
  assert.equal(typeof sect, 'string');
  assert.equal(J.resumeBypassAction(save, sect), true);
  let out = await pipe(save, [addCmd(DUAN_QIANG, 2)]);
  assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG)], [0, 2], '主流程的候选没被代结；旁路自己的 add 走旧通道');
  assert.equal(runtimeOf(save).affinityJudge.bypass, undefined, '认领标记在校验链里用掉');
  assert.equal(runtimeOf(save).affinityJudge.beat.done, undefined);
  assert.ok(mods.state.readFreeActionState(save).settled[`ma.${sect}.${DUAN_QIANG}`], '回执挂在旁路行动号上');
  // 主流程随后确认：照常结自己的
  confirmCard(save, card, 'success');
  narrate(save);
  await pipe(save, []);
  assert.equal(favorOf(save, NING_YU), 5);
  // 已生效、还没到校验链时插进来的旁路调用同样不碰它
  const armed = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const again = await intent(armed, HELP, async () => reply([impact(NING_YU, 2, HELP_EV)]));
  note(armed, again.affinityJudge, HELP);
  J.resumeBypassAction(armed, J.beginBypassAction(armed));
  await pipe(armed, []);
  assert.equal(favorOf(armed, NING_YU), 0);
  narrate(armed);
  await pipe(armed, []);
  assert.equal(favorOf(armed, NING_YU), 5, '主流程自己的校验链才结');
  // 两次真正独立的旁路行动（各登记一次）：同一人各收一条
  const twice = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  for (const want of [1, 2]) { J.resumeBypassAction(twice, J.beginBypassAction(twice)); await pipe(twice, [addCmd(NING_YU, 1)]); assert.equal(favorOf(twice, NING_YU), want); }
  // 没登记过的号、空号不认领；没有剧本运行时的存档不登记。认领失败是阻断（第 4 轮 M1）：标记留着、不带认领，那一趟按没有行动号拒收
  assert.equal(J.resumeBypassAction(twice, 'aj.t0.made.up.1'), false);
  assert.equal(J.resumeBypassAction(twice, undefined), false);
  assert.deepEqual(runtimeOf(twice).affinityJudge.bypass, {});
  // 清标记是另一件事：回包处理没走到校验链、请求失败，调用方用 clearBypassAction 清掉，不留给下一份回包
  assert.equal(J.clearBypassAction(twice), true);
  assert.equal(runtimeOf(twice).affinityJudge.bypass, undefined);
  J.resumeBypassAction(twice, J.beginBypassAction(twice));
  assert.equal(runtimeOf(twice).affinityJudge.bypass.claimed, true);
  J.clearBypassAction(twice);
  assert.equal(runtimeOf(twice).affinityJudge.bypass, undefined);
  assert.equal(J.beginBypassAction({}), undefined);
});

test('R2-1 行动号分开独立行动、认出同一行动：原话与历史长度相同的两次快路径各收一条；结完后只多一条展示历史、没记新行动，重放不放行', async () => {
  // 两个不入史的独立快路径（原话相同、历史长度相同）：各是一次行动
  const fast = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  note(fast, undefined, '（点按钮）');
  const first = runtimeOf(fast).affinityJudge.beat.actionId;
  assert.equal((await pipe(fast, [addCmd(NING_YU, 3)])).validCommands.length, 1);
  note(fast, undefined, '（点按钮）');
  assert.notEqual(runtimeOf(fast).affinityJudge.beat.actionId, first, '同一句话、同一回合号：两个行动号');
  assert.equal((await pipe(fast, [addCmd(NING_YU, 3)])).validCommands.length, 1, '后一次不被判成重放');
  assert.equal(favorOf(fast, NING_YU), 6);
  // 空裁判拍结完，只多插一条 GM 历史、没有下一次 noteJudgeBeat：原 +3 重放仍不放行
  let save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const hello = '凝羽，早', r = await intent(save, hello, async () => reply([]));
  note(save, r.affinityJudge, hello);
  narrate(save);
  assert.equal((await pipe(save, [addCmd(NING_YU, 3)])).validCommands.length, 0);
  endBeat(save);
  narrate(save); narrate(save);
  save = JSON.parse(JSON.stringify(save));
  const replay = await pipe(save, [addCmd(NING_YU, 3)]);
  assert.deepEqual(poolReasons(replay), ['closed_by_judge']);
  assert.equal(favorOf(save, NING_YU), 0);
  // 旧通道同理：放行并执行过的 add，读档、历史变长之后再放同一份回包不再收
  let legacy = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  await turn(legacy, '（点按钮）', '', [addCmd(NING_YU, 3)], { judged: false });
  narrate(legacy); narrate(legacy);
  legacy = JSON.parse(JSON.stringify(legacy));
  assert.deepEqual(poolReasons(await pipe(legacy, [addCmd(NING_YU, 3)])), ['replayed']);
  assert.equal(favorOf(legacy, NING_YU), 3);
});

test('R2-1 界面接线：记行动排在「只提示点卡片」出口之后；五处签发判定卡都绑卡号；发送前生效；撤回与换做法都作废候选；宗门面板登记旁路行动', async () => {
  const { readFile } = await import('node:fs/promises');
  const panel = await readFile(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const at = needle => { const i = panel.indexOf(needle); assert.ok(i >= 0, needle); return i; };
  assert.ok(at('intentHoldMessage.value = KEY_BEAT_CONFIRM_NOTICE') < at('noteJudgeBeat(saveData as any, routedAffinityJudge'));
  assert.equal(panel.split('holdJudgeBeat(save as any)').length - 1, panel.split("toast.info('此行动存在风险，请先确认判定')").length - 1);
  assert.equal(panel.split('await publishPanelCard(saveData, ').length - 1, 5);
  assert.ok(at('bindPanelAction(save, id') < at('holdJudgeBeat(save as any)'));
  assert.ok(at('armJudgeBeat(armSave as any)') > panel.lastIndexOf("toast.info('此行动存在风险，请先确认判定')"), '生效排在最后一个等确认的出口之后');
  assert.ok(at('armJudgeBeat(armSave as any)') < at('const preTurnSave = '), '生效在发送之前');
  assert.equal(panel.split('releaseJudgeBeat(save as any, pendingJudgement.value.id)').length - 1, 2, '撤回、换做法');
  const sect = await readFile(new URL('../src/components/dashboard/components/SectManagementContent.vue', import.meta.url), 'utf8');
  // 旁路：发起请求之前登记拿号（两处发起共用 requestAndApply），处理回包之前按这个号认领；处理与请求结束后清标记（第 4 轮 M1）
  const order = (text, ...needles) => needles.map(needle => { const i = text.indexOf(needle); assert.ok(i >= 0, needle); return i; }).every((i, n, all) => n === 0 || all[n - 1] < i);
  assert.ok(order(sect.slice(sect.indexOf('async function requestAndApply(')), 'const bypassActionId = beginBypassAction(saveData);', 'await generateWithRawPrompt(label, prompt', 'await applyGmResponse(raw, saveData, bypassActionId);', 'clearBypassAction(saveData);'), '发请求之前登记，处理时带着发起时拿到的号');
  assert.equal(sect.split('await requestAndApply(').length - 1, 2, '两处发起都走同一条登记路径');
  assert.equal(sect.split('beginBypassAction(').length - 1, 1, '处理回包的地方不再登记新号');
  assert.ok(order(sect, 'resumeBypassAction(saveData, bypassActionId)', 'AIBidirectionalSystem.processGmResponse(', 'clearBypassAction(saveData);'));
  const init = await readFile(new URL('../src/services/initialization/characterInitialization.ts', import.meta.url), 'utf8');
  assert.equal(init.includes('resumeBypassAction(saveData, beginBypassAction('), false, '开局不在收包之后现场发号');
  assert.ok(order(init, 'const openingBypassActionId = beginBypassAction(saveData);', 'const initialMessageResponse = await robustAICall(', 'await applyOpeningResponse(initialMessageResponse as GM_Response, saveData, openingBypassActionId)'), '开局：发起请求之前登记，回包按原号认领');
  assert.equal(init.split('beginBypassAction(').length - 1, 1);
});

test('R2-3 旧通道先校验再选定：坏首条不占位，后面的合法 +3 照收；别名、整批被拒后同一行动重试、成功后重放', async () => {
  const fresh = () => { const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } }); note(save, undefined, '（点按钮）'); narrate(save); return save; };
  const noValue = id => ({ action: 'add', key: mods.affinity.npcRecordPath(id, '好感度') });
  const receipt = save => mods.state.readFreeActionState(save).settled[`ma.${runtimeOf(save).affinityJudge.beat.actionId}.${NING_YU}`];
  // Codex 探针：第一条缺 value，第二条 +3
  const save = fresh();
  let out = await pipe(save, [noValue(NING_YU), addCmd(NING_YU, 3)]);
  assert.deepEqual(out.validCommands.map(c => c.value), [3], '合法的那条放行');
  assert.equal(favorOf(save, NING_YU), 13);
  assert.deepEqual(poolReasons(out), [], '坏首条由格式校验拒，没有把合法候选挤成 duplicate_target');
  assert.equal(out.rejectedCommands.length, 1);
  assert.equal(receipt(save).resultKey, 'add3');
  // 成功后重放：不再收
  assert.deepEqual(poolReasons(await pipe(save, [addCmd(NING_YU, 3)])), ['replayed']);
  assert.equal(favorOf(save, NING_YU), 13);
  // 数值不是有限数字的首条同样不占位
  for (const bad of [NaN, Infinity, null, {}]) {
    const s = fresh();
    out = await pipe(s, [addCmd(NING_YU, bad), addCmd(NING_YU, 3)]);
    assert.deepEqual([out.validCommands.filter(c => /好感度$/.test(c.key)).length, favorOf(s, NING_YU)], [1, 13], String(bad));
  }
  // 别名：坏首条写 id，合法的那条写名字——照收一条；再用 id 写一条算重复
  const alias = fresh(), byName = value => ({ action: 'add', key: '社交.关系.凝羽.好感度', value });
  out = await pipe(alias, [noValue(NING_YU), byName(3), addCmd(NING_YU, 2)]);
  assert.deepEqual(out.validCommands.map(c => c.value), [3]);
  assert.deepEqual(poolReasons(out), ['duplicate_target']);
  // 整批被拒：不造出已发记录；同一行动（同一回执）补发合法指令仍可放行一次
  const retry = fresh();
  out = await pipe(retry, [noValue(NING_YU), addCmd(NING_YU, NaN)]);
  assert.equal(out.validCommands.length, 0);
  assert.equal(receipt(retry), undefined, '整批拒绝没有留下回执');
  assert.equal(stats(retry).model_add_replayed, undefined);
  out = await pipe(retry, [addCmd(NING_YU, 3)]);
  assert.equal(out.validCommands.length, 1, '全拒之后同一行动重试：放行');
  assert.equal(favorOf(retry, NING_YU), 13);
  assert.deepEqual(poolReasons(await pipe(retry, [byName(3)])), ['replayed'], '成功之后换别名重放：拒');
  assert.equal(favorOf(retry, NING_YU), 13);
});

test('R2-4 拒绝结果按动作证据对账：缺物的赠礼不给旁观者发成功分；同一句里另外说出口的话照结，不按人、不按整句一刀切', async () => {
  const gift = (itemId, evidence = '金钗送给凝羽') => [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence, itemId }];
  // Codex 探针：给旁观的段强报 +2，依据与赠礼票相同
  const text = '我把金钗送给凝羽，段强在旁看着';
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const refused = await turn(save, text, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets: gift('test.item.not_owned') }));
  assert.equal(refused.result.freeActionRefusals.length, 1, '前提：路由给出「这一下没有成事」');
  assert.deepEqual(refused.result.affinityJudge.tickets.filter(t => t.unmet).map(t => t.ev), ['金钗送给凝羽']);
  assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG)], [0, 0], '失败事实不给旁观者发成功分（原来段强 0→5）');
  assert.equal(stats(save).action_failed, 1);
  // 依据只是与那次赠礼部分重叠，同样算
  const partial = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  await turn(partial, text, reply([impact(DUAN_QIANG, 1, '我把金钗送')], { tickets: gift('test.item.not_owned') }));
  assert.equal(favorOf(partial, DUAN_QIANG), 0);
  // 同一句里独立说出口的话：对收礼人本人、对旁人的都照结；负向照留
  const mixed = '我把金钗送给凝羽，又夸凝羽剑法好，还替段强说了句公道话';
  const both = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const out = await turn(both, mixed, reply([impact(NING_YU, 1, '夸凝羽剑法好'), impact(DUAN_QIANG, 2, '替段强说了句公道话')], { tickets: gift('test.item.not_owned') }));
  assert.deepEqual(out.result.affinityJudge.impacts.map(i => i.id), [NING_YU, DUAN_QIANG]);
  assert.deepEqual([favorOf(both, NING_YU), favorOf(both, DUAN_QIANG)], [2, 5], '没发生的是赠礼，说出口的话是另一件事');
  const rude = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  await turn(rude, text, reply([impact(DUAN_QIANG, -1, '金钗送给凝羽')], { tickets: gift('test.item.not_owned') }));
  assert.equal(favorOf(rude, DUAN_QIANG), -2, '负向照结');
});

test('R2-4 票过了校验、在闸门或掷骰上没成事：依据落在那张票上的旁观者正向分不结，独立的话照结', async () => {
  const text = '我一拳打向凝羽，又向段强道了声谢';
  const tickets = [{ actionClass: 'physical', variant: 'attack', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: '一拳打向凝羽', itemId: null }];
  const raw = reply([impact(DUAN_QIANG, 2, '向段强道了声谢')], { tickets });
  const claim = reply([impact(DUAN_QIANG, 2, '一拳打向凝羽')], { tickets });
  const run = async (rawReply, outcome) => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
    const result = await intent(save, text, async () => rawReply);
    assert.deepEqual(result.affinityJudge.acts, ['一拳打向凝羽'], '票的原话证据随裁判结果带给结算');
    const card = issueCard(save, result, text);
    confirmCard(save, card, outcome);
    narrate(save);
    await pipe(save, []);
    return favorOf(save, DUAN_QIANG);
  };
  assert.equal(await run(claim, 'failure'), 0, '拿没打成的那一拳当依据：不结');
  assert.equal(await run(claim, 'success'), 5);
  assert.equal(await run(raw, 'failure'), 5, '那一拳没成，道谢是另一件已经发生的事：照结');
  // 闸门不过的票（issueFreeActionJudgement／settleFreeActionTurn 里记到行动上）
  const gated = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const result = await intent(gated, text, async () => reply([impact(DUAN_QIANG, 2, '一拳打向凝羽')], { tickets }));
  J.noteJudgeBeat(gated, result.affinityJudge, text);
  assert.equal(J.noteJudgeUnmet(gated, result.freeActionTickets), true);
  assert.equal(J.noteJudgeUnmet(gated, result.freeActionTickets), false, '同一张票不重复记');
  J.armJudgeBeat(gated);
  narrate(gated);
  await pipe(gated, []);
  assert.equal(favorOf(gated, DUAN_QIANG), 0);
  assert.equal(stats(gated).action_failed, 1);
  // 真实路径：没带物品的赠礼票过了校验，在结算的闸门上被拒（settleFreeActionTurn）——同样不给旁观者发分，存档要落盘
  const giftText = '我把金钗送给凝羽，段强在旁看着';
  const noItem = [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: '金钗送给凝羽', itemId: null }];
  const atGate = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const settled = await turn(atGate, giftText, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets: noItem }), [], {
    author: (s, routed) => mods.turn.settleFreeActionTurn(s, routed.freeActionTickets, undefined),
  });
  assert.equal(settled.result.freeActionTickets.length, 1, '前提：票过了校验');
  assert.deepEqual([settled.authored.refusedFacts.length, settled.authored.givenFacts.length, settled.authored.changed], [1, 0, true]);
  assert.deepEqual([favorOf(atGate, NING_YU), favorOf(atGate, DUAN_QIANG)], [0, 0]);
  // 位置重叠判断本身：只比原话片段的位置
  assert.equal(J.evidenceOverlaps(text, '一拳打向凝羽', '打向凝羽，又'), true);
  assert.equal(J.evidenceOverlaps(text, '一拳打向凝羽', '向段强道了声谢'), false);
});

test('R2-6 动机按现行决策合同读取：现有事件 s01_04 的 worldActor.decisionCore.actors[].agendas[].goal 进裁判请求；只带目标这一句，不带私有知情与内部决策依据；没有目标的人留空', async () => {
  const ZHUO = 'liuchao.character.zhuo_yunjun', ANCHOR = 'lcq.event.s01_04';
  const save = makeSave({ present: [NING_YU, ZHUO], favor: { [NING_YU]: 45 } });
  const rt = runtimeOf(save), event = rt.events.find(e => e.id === ANCHOR);
  // 前提：存档里烘焙的就是内置关现行数据的形状——旧字段 worldActor.agendas 没有条目，目标在 decisionCore 里
  assert.equal((event.worldActor.agendas || []).length, 0);
  const actor = event.worldActor.decisionCore.actors.find(a => a.characterId === ZHUO);
  assert.equal(actor.agendas[0].goal, '先把人从兽圈里拉出来，不急着替宗门收名');
  // 当前锚点与活跃拍指向这一事件（不改事件内容）
  rt.actorEngine = { ...(rt.actorEngine || {}), anchorEventId: ANCHOR };
  rt.activeEventIds = [...new Set([...(rt.activeEventIds || []), ANCHOR])];
  // 大事记忆不被近期闲事挤掉（对照保留）
  rt.actorEngine.actorMemory = { ...(rt.actorEngine.actorMemory || {}), [ZHUO]: { relationships: {}, knowledge: [], updatedAtTurn: 3, episodes: [
    { id: 'ep.major', eventId: 'x', summary: '程宗扬在兽圈里护过她的弟子', tags: ['major_episode'], salience: 90, occurredAtTurn: 2 },
  ] } };
  profileOf(save, ZHUO).记忆 = ['程宗扬在兽圈里护过她的弟子', '闲事一', '闲事二', '闲事三', '闲事四', '闲事五'];
  // 直接断言发出去的请求内容
  const calls = [];
  await intent(save, HELP, async input => { calls.push(input); return reply([]); });
  const people = JSON.parse(calls[0].userPrompt).affinityPeople, zhuo = people.find(p => p.id === ZHUO);
  assert.equal(zhuo.motive, actor.agendas[0].goal, '卓云君的目标进了请求');
  assert.notEqual(zhuo.motive, zhuo.identity);
  assert.deepEqual(zhuo.keyMemories, ['程宗扬在兽圈里护过她的弟子']);
  assert.deepEqual(zhuo.memories, ['闲事四', '闲事五']);
  assert.equal(people.find(p => p.id === NING_YU).motive, undefined, '合同里没有登记目标的人：留空，不拿身份顶替');
  assert.equal(people.find(p => p.id === DUAN_QIANG).motive, undefined);
  // 只带目标这一句：合同里的知情条目、升级步骤、资源、性格、允许动作、叙事护栏、约束一概不进请求
  const allowed = ['id', 'name', 'stance', 'band', 'leverage', 'relation', 'motive', 'identity', 'keyMemories', 'memories'];
  for (const person of people) assert.deepEqual(Object.keys(person).filter(key => !allowed.includes(key)), [], person.id);
  const sent = JSON.stringify(people), core = event.worldActor.decisionCore;
  const leaks = [...actor.knowledge, ...actor.agendas.flatMap(a => [a.id, ...a.escalation]), ...actor.allowedActionIds, ...Object.keys(core.knowledgeFacts || {}), 'decisionCore', 'narrativeGuard', 'canonPolicy', 'forbiddenBefore'];
  for (const leak of leaks) assert.ok(!sent.includes(leak), `不该带出：${leak}`);
  // 锚点换到没有她的事件：不再带；别的事件里的目标不串过来
  rt.actorEngine.anchorEventId = 'lcq.event.s01_02';
  rt.activeEventIds = rt.activeEventIds.filter(id => id !== ANCHOR);
  assert.equal(TICKET.affinityPeopleOf(save).find(p => p.id === ZHUO).motive, undefined);
});

test('R2-5 归属拦写按「与玩家关系」语境：肯定、当前、明确归到玩家一方的表忠与投身被拒（单字段、整人、父容器）；否定、过去、说的是别人的事、原样重写不拦', () => {
  const current = { npc: '同行' };
  const guard = (key, value, action = 'set') => LADDER.guardRelationTitleWrite({ action, key, value }, ref => current[ref]);
  // Codex 实测放行的四种，加同一类的别的写法
  for (const label of ['程宗扬的追随者', '忠于程宗扬', '已投身程宗扬门下', '随从', '誓死追随程宗扬', '玩家的追随者', '主角的手下', '程宗扬的亲信', '效忠程宗扬', '已投靠程宗扬', '认程宗扬为主', '同伴/忠于程宗扬']) {
    const single = guard('社交.关系.npc.与玩家关系', label);
    assert.equal(single.command, null, label);
    assert.match(single.warning, /主仆／归属/, label);
    assert.deepEqual(guard('社交.关系.npc', { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { npc: { 与玩家关系: label, 好感度: 5 } }).command.value, { npc: { 好感度: 5 } }, `父容器：${label}`);
    assert.deepEqual(guard('社交', { 关系: { npc: { 与玩家关系: label, 好感度: 5 } } }).command.value, { 关系: { npc: { 好感度: 5 } } }, `社交整体：${label}`);
  }
  // Codex 实测误拒的三种，加同一类的别的写法：否定、过去、第三方
  const allowed = ['并未归属玩家', '认吕冀为主', '效忠吕冀', '从未效忠程宗扬', '并不忠于程宗扬', '没有投靠程宗扬', '未归附', '曾是程宗扬的追随者', '不再追随程宗扬',
    '忠于吕冀', '投靠吕冀', '吕冀麾下', '吕冀的追随者', '吕冀的随从', '吕冀的忠仆', '奉吕冀为主', '同伴', '盟友', '敌对'];
  for (const label of allowed) {
    const command = { action: 'set', key: '社交.关系.npc.与玩家关系', value: label };
    assert.deepEqual(LADDER.guardRelationTitleWrite(command, ref => current[ref]), { command }, label);
    const whole = { 与玩家关系: label, 当前外貌状态: '神色如常' };
    assert.deepEqual(guard('社交.关系.npc', whole).command.value, whole, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { npc: { 与玩家关系: label, 好感度: 5 } }).command.value, { npc: { 与玩家关系: label, 好感度: 5 } }, `父容器：${label}`);
  }
  // 否定只管到转折之前；并列的两段各判各的
  assert.equal(guard('社交.关系.npc.与玩家关系', '不是朋友而是程宗扬的追随者').command, null);
  assert.equal(guard('社交.关系.npc.与玩家关系', '效忠吕冀，暗中忠于程宗扬').command, null);
  // 原样重写不算新写入；换一种写法仍是新写入
  current.npc = '程宗扬的追随者';
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '程宗扬的追随者').command, null);
  assert.equal(guard('社交.关系.npc.与玩家关系', '忠于程宗扬').command, null);
  // 单独的「追随者」不指明跟的是谁：这里不钉放行或拦截（现状放行，不是用户豁免）。
});

test('R2-5 归属拦写走真实校验链：表忠被拒、说别人的事放行', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const setLabel = value => ({ action: 'set', key: mods.affinity.npcRecordPath(NING_YU, '与玩家关系'), value });
  const out = await pipe(save, [setLabel('忠于程宗扬'), setLabel('效忠吕冀')]);
  assert.deepEqual(out.validCommands.map(c => c.value), ['效忠吕冀']);
  assert.match(out.rejectedCommands.find(item => item.command.value === '忠于程宗扬').errors[0], /主仆／归属/);
});
