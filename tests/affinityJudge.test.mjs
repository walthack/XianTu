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

const turnOf = save => save.系统.历史.叙事.length;
/** 叙事入史：getNarrativeTurn 从这里起加一。真实回合里它夹在作者事件之后、模型指令校验链之前。 */
const narrate = save => { save.系统.历史.叙事.push({ role: 'assistant', content: '…' }); };
/** 回合末：引擎（advanceScenarioRuntime）取走待发的好感变化流。 */
const endBeat = save => { delete runtimeOf(save).pendingLineAffinityGrants; };
/**
 * 一个完整回合，按生产调用顺序：行动识别 → 记下本拍裁判结果 → 作者事件／自由行动票（author，叙事入史之前）→ 叙事入史 →
 * 模型指令校验链（裁判档位在这里结算、模型 add 在这里过账）→ 执行放行的 add → 回合末。
 */
async function turn(save, text, raw, commands = [], { judged = true, author } = {}) {
  const result = judged ? await intent(save, text, typeof raw === 'function' ? raw : async () => raw) : { kind: 'button' };
  J.noteJudgeBeat(save, result.affinityJudge, text);
  const authored = author?.(save, result);
  narrate(save);
  const piped = await pipe(save, commands);
  endBeat(save);
  return { result, authored, ...piped };
}
async function pipe(save, commands) {
  const out = await quiet(() => validateModelCommandPipeline(structuredClone(commands), save));
  for (const cmd of out.validCommands) if (cmd.action === 'add' && /好感度$/.test(cmd.key)) profileOf(save, mods.affinity.splitRecordPath(cmd.key)[2]).好感度 += cmd.value;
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
  J.noteJudgeBeat(save, result.affinityJudge, text);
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

test('验收：重试、断线恢复、确认卡重放不重复结算——同一回合同一句话是同一个回执', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const text = '我替凝羽挡下那一刀', raw = reply([impact(NING_YU, 3, '替凝羽挡下那一刀')]);
  const once = async () => { const r = await intent(save, text, async () => raw); J.noteJudgeBeat(save, r.affinityJudge, text); return pipe(save, []); };
  await once();
  assert.equal(favorOf(save, NING_YU), 20);
  const receipt = runtimeOf(save).affinityJudge.beat.receiptId;
  // 重试：叙事失败后同一回合原话重发（识别重跑、回执不变）
  await once();
  assert.equal(runtimeOf(save).affinityJudge.beat.receiptId, receipt);
  assert.equal(favorOf(save, NING_YU), 20);
  // 即使本拍占位被清（读回旧账）、模型这次换了档位，回执结过就不再结
  delete runtimeOf(save).freeAction.affinityTurn[NING_YU];
  delete runtimeOf(save).pendingLineAffinityGrants;
  const again = await intent(save, text, async () => reply([impact(NING_YU, 2, '替凝羽挡下那一刀')]));
  J.noteJudgeBeat(save, again.affinityJudge, text);
  assert.deepEqual(J.settleJudgedAffinity(save).rows.map(r => r.reason), ['replayed']);
  assert.equal(favorOf(save, NING_YU), 20);
  // 校验链被别的入口再跑一次：这一拍的记录已处理过，不再结；仍然是裁判拍（旧通道不重开，见 B2 回归）
  assert.deepEqual(J.settleJudgedAffinity(save), { entered: true, rows: [] });
  assert.equal(favorOf(save, NING_YU), 20);
});

test('需掷骰或确认的行动：识别那一回合只收集；断线恢复（存档序列化往返）后，确认那一回合才结算，只结一次', async () => {
  let save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } });
  const text = '我冒险替凝羽引开追兵';
  const result = await intent(save, text, async () => reply([impact(NING_YU, 2, '替凝羽引开追兵')]));
  J.noteJudgeBeat(save, result.affinityJudge, text);
  assert.equal(favorOf(save, NING_YU), 10, '判定卡待确认：没有走到校验链，不结');
  save = JSON.parse(JSON.stringify(save));
  // 确认后的二次执行：不重跑识别、不重记（界面不调 noteJudgeBeat），校验链取存档里那份记录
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
  assert.deepEqual(result.affinityJudge.impacts.map(i => i.id), [DUAN_QIANG]);
  assert.deepEqual(result.affinityJudge.discards, [{ reason: 'covered_by_ticket', id: NING_YU }]);
});

test('作者事件优先于裁判档位：这一拍作者的 affinityGrant 已经给了的人，裁判档位不再结', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  const text = '我替凝羽挡下那一刀，又拍了拍段强的肩';
  const result = await intent(save, text, async () => reply([impact(NING_YU, 3, '替凝羽挡下那一刀'), impact(DUAN_QIANG, 1, '拍了拍段强的肩')]));
  J.noteJudgeBeat(save, result.affinityJudge, text);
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
    J.noteJudgeBeat(save, result.affinityJudge, text);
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
  assert.equal(runtimeOf(save).affinityJudge.beat, undefined);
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
  J.noteJudgeBeat(save, result.affinityJudge, HELP);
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
  J.noteJudgeBeat(save, result.affinityJudge, hello);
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
  const receipt1 = (await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)])), runtimeOf(save).affinityJudge.beat.receiptId);
  assert.equal(favorOf(save, NING_YU), 15);
  assert.equal((await pipe(save, [addCmd(NING_YU, 3)])).validCommands.length, 0);
  assert.equal(favorOf(save, NING_YU), 15);
  // 新行动、同一句话：回执不同，照常结（窗口内第二次 ×0.5）
  await turn(save, HELP, reply([impact(NING_YU, 2, HELP_EV)]));
  assert.notEqual(runtimeOf(save).affinityJudge.beat.receiptId, receipt1);
  assert.equal(favorOf(save, NING_YU), 18);
  // 之后真正的快路径（按钮）：界面记下「这一拍没进裁判路径」，旧通道才放行
  const fast = await turn(save, '（点按钮）', '', [addCmd(NING_YU, 3)], { judged: false });
  assert.equal(fast.validCommands.length, 1);
  assert.equal(favorOf(save, NING_YU), 21);
});

test('B3 旧通道的模型 add 按人汇成一笔：重复指令、换别名再写只收一条并记回执；校验链重入不再收；下一拍照常', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10, [DUAN_QIANG]: 0 } });
  J.noteJudgeBeat(save, undefined, '（点按钮）');
  narrate(save);
  const byName = { action: 'add', key: '社交.关系.凝羽.好感度', value: 3 };
  const pool = J.poolModelAffinityAdds(save, [addCmd(NING_YU, 3), addCmd(NING_YU, 3), byName, addCmd(DUAN_QIANG, 2), { action: 'set', key: '角色.位置.描述', value: '帐外' }], false);
  assert.deepEqual(pool.rejected.map(item => item.reason), ['duplicate_target', 'duplicate_target'], '同一人第二条、换成名字再写一条');
  assert.equal(pool.commands.length, 3, '每人一条，别的指令原样留下');
  assert.ok(mods.state.readFreeActionState(save).settled[`ma.t${turnOf(save)}.${NING_YU}`], '放行的记回执');
  // 整条校验链：同一回合再跑一遍，不再收
  const replay = await pipe(save, [addCmd(NING_YU, 3)]);
  assert.equal(replay.validCommands.length, 0);
  assert.match(replay.rejectedCommands[0].errors[0], /replayed/);
  assert.equal(favorOf(save, NING_YU), 10, '这个测试里第一批没有执行，重放也没有写');
  endBeat(save);
  // 下一拍（新回合号）：照常收一条
  const next = await turn(save, '（点按钮）', '', [addCmd(NING_YU, 3), addCmd(NING_YU, 3)], { judged: false });
  assert.equal(next.validCommands.length, 1);
  assert.equal(favorOf(save, NING_YU), 13);
  assert.deepEqual([stats(save).model_add_duplicate_target, stats(save).model_add_replayed], [3, 1]);
});

test('B3 旧通道与裁判共用目标资格：已死、权威缺席、待命的人不收模型 add；没有剧本运行时的存档不核对', async t => {
  const fresh = () => { const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 10 } }); J.noteJudgeBeat(save, undefined, '（点按钮）'); narrate(save); return save; };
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
  J.noteJudgeBeat(judged, result.affinityJudge, HELP);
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
  assert.deepEqual(J.poolModelAffinityAdds(bare, cmds, false), { commands: cmds, rejected: [] });
});

test('B4 明确拒绝的赠礼不冒领成功奖励：票因物品不在背包被拒，同一对象的正向档位不结；负向照留；真送出去的由票结', async () => {
  const GIFT = 'test.item.gift', text = '我把金钗送给凝羽', ev = '金钗送给凝羽';
  const giftTicket = itemId => [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: ev, itemId }];
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } });
  const refused = await turn(save, text, reply([impact(NING_YU, 2, ev)], { tickets: giftTicket('test.item.not_owned') }));
  assert.equal(refused.result.freeActionRefusals.length, 1, '前提：路由给出「这一下没有成事」');
  assert.deepEqual(refused.result.freeActionRefusedTargets, [NING_YU]);
  assert.deepEqual(refused.result.affinityJudge.impacts, []);
  assert.deepEqual(refused.result.affinityJudge.discards, [{ reason: 'action_refused', id: NING_YU }]);
  assert.equal(favorOf(save, NING_YU), 0, '没送成，好感不动（原来 0→5）');
  assert.equal(stats(save).action_refused, 1);
  // 负向档位不看那件事成没成（话已出口）
  const rude = await intent(makeSave({ present: [NING_YU] }), text, async () => reply([impact(NING_YU, -1, ev)], { tickets: giftTicket('test.item.not_owned') }));
  assert.deepEqual(rude.affinityJudge.impacts.map(item => item.tier), [-1]);
  // 真有这件东西：票成立，好感由票按结果结一次，裁判档位让位
  const owned = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 }, items: { [GIFT]: itemEntry(GIFT) } });
  const given = await turn(owned, text, reply([impact(NING_YU, 2, ev)], { tickets: giftTicket(GIFT) }), [], {
    author: (s, result) => mods.turn.settleFreeActionTurn(s, result.freeActionTickets, undefined),
  });
  assert.deepEqual(given.result.affinityJudge.discards, [{ reason: 'covered_by_ticket', id: NING_YU }]);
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
    J.noteJudgeBeat(save, result.affinityJudge, text); // 判定卡待确认：这一回合到此为止
    return save;
  };
  const confirm = async (save, outcome) => { J.noteJudgeOutcome(save, outcome); narrate(save); const out = await pipe(save, []); endBeat(save); return out; };
  for (const outcome of ['failure', 'critical_failure']) {
    const save = await issue();
    await confirm(save, outcome);
    assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG)], [10, 8], outcome);
    assert.equal(stats(save).action_failed, 1, outcome);
  }
  for (const outcome of ['partial', 'success', 'great_success']) {
    const save = await issue();
    await confirm(save, outcome);
    assert.deepEqual([favorOf(save, NING_YU), favorOf(save, DUAN_QIANG)], [15, 8], outcome);
  }
  // 结果先记成失败、重掷改判成功（同一回执）：按最后的结果
  const changed = await issue();
  assert.equal(J.noteJudgeOutcome(changed, 'failure'), true);
  assert.equal(J.noteJudgeOutcome(changed, 'failure'), false, '没变不重写存档');
  await confirm(changed, 'success');
  assert.equal(favorOf(changed, NING_YU), 15);
  // 撤回判定：没有二次执行，不走校验链；下一次行动换掉这条记录，旧档位不会补结
  const cancelled = await issue();
  await turn(cancelled, '凝羽，早', reply([]));
  assert.deepEqual([favorOf(cancelled, NING_YU), favorOf(cancelled, DUAN_QIANG)], [10, 10]);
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
  for (const label of ['同伴', '朋友', '战友', '盟友', '同行', '敌对', '客栈店主人', '追随者', '不是主人', '并非主子', '曾是忠仆', '前主人', '拒绝认主', '不再归属', '吕冀的忠仆', '以大局为主要考量']) {
    assert.notEqual(guard('社交.关系.npc.与玩家关系', label).command, null, label);
  }
  current.npc = '主人的忠仆';
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主人的忠仆').command, null, '与存档现有标签逐字相同：没有写入新东西');
  assert.equal(guard('社交.关系.npc.与玩家关系', '主人').command, null, '换一种归属写法仍是新写入');
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '主人', 'delete').command, null);
});

test('B7 裁判上下文：动机取此人眼下登记的图谋，没有就不带、不拿身份顶替；关键记忆不被近期闲事挤掉；不带约束与底线', async () => {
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
  assert.deepEqual(Object.keys(person).sort(), ['id', 'identity', 'keyMemories', 'memories', 'motive', 'name', 'relation', 'stance'].filter(key => key in person).sort(), '只有这些栏：不带底线、约束原因、解除条件');
  // 请求里带的是同一份；系统提示讲清动机与身份的区别
  const calls = [];
  await intent(save, HELP, async input => { calls.push(input); return reply([]); });
  assert.deepEqual(JSON.parse(calls[0].userPrompt).affinityPeople.find(p => p.id === NING_YU), person);
  assert.match(calls[0].systemPrompt, /不要拿identity当动机/);
  assert.match(calls[0].systemPrompt, /keyMemories/);
});
