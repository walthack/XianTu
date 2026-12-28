// 人物关系方案 PR-B · Codex 交叉复核第 4 轮 M1（非冻结侧）、M3、M4 的复现探针，按生产调用顺序走真实入口：
// 模型回包一律经真实的 AIBidirectionalSystem.processGmResponse；开局回包经真实的 applyOpeningResponse（characterInitialization.ts）；
// 宗门面板是 .vue 组件，这里按它 applyGmResponse 的顺序（认领 → 处理 → 清标记）逐步调同一批函数。全部离线，模型用假回包。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { DUAN_QIANG, NING_YU, WANG_ZHE, itemEntry, makeSave, mods, profileOf, runtimeOf } from './freeActionFixture.mjs';

const jiti = createJiti(import.meta.url, { interopDefault: true, alias: {
  '@': fileURLToPath(new URL('../src', import.meta.url)),
  '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
} });
const at = rel => new URL(rel, import.meta.url).pathname;
setActivePinia(createPinia());
const quiet = async fn => { const saved = {}; for (const k of ['log', 'info', 'warn', 'debug', 'error']) { saved[k] = console[k]; console[k] = () => {}; } try { return await fn(); } finally { Object.assign(console, saved); } };
const { AIBidirectionalSystem } = await jiti.import(at('../src/utils/AIBidirectionalSystem.ts'));
const J = await jiti.import(at('../src/modules/scenarioMods/affinityJudge.ts'));
const LADDER = await jiti.import(at('../src/modules/scenarioMods/affinityLadder.ts'));
const INIT = await quiet(() => jiti.import(at('../src/services/initialization/characterInitialization.ts')));
const JE = mods.judgement;

const favorOf = (save, id) => profileOf(save, id).好感度;
const settledKeys = save => Object.keys(mods.state.readFreeActionState(save).settled);
const receiptsOf = (save, id) => settledKeys(save).filter(key => key.startsWith('ma.') && key.endsWith(`.${id}`));
const judgeRows = (save, id) => mods.state.readFreeActionState(save).log.filter(row => row.actionClass === 'judge' && row.targetId === id);
const add = (id, value) => ({ action: 'add', key: mods.affinity.npcRecordPath(id, '好感度'), value });
const reply = (impacts, extra = {}) => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [], impacts, ...extra });
const impact = (id, tier, ev) => ({ id, tier, ev });
const intent = (save, text, raw) => quiet(() => mods.router.resolveNaturalIntent({ saveData: save, playerText: text, selected: null, generate: async () => raw }));
const roundTrip = save => JSON.parse(JSON.stringify(save));
const longer = save => { save.系统.历史.叙事.push({ role: 'assistant', content: '…' }); return save; };
/** Codex 探针：每一行从同一份存档独立做 JSON 往返、多加一条展示历史。 */
const replayFrom = save => longer(roundTrip(save));

const gm = (commands, text = '') => ({ text, mid_term_memory: '', tavern_commands: structuredClone(commands), action_options: [] });
const processMain = (save, commands) => quiet(async () => (await AIBidirectionalSystem.processGmResponse(gm(commands, '风过草原。'), save, false, () => false, { userAction: '继续当前活动' })).saveData);
const processBypass = (save, commands) => quiet(async () => (await AIBidirectionalSystem.processGmResponse(gm(commands), save, false, undefined, { appendNarrativeHistory: false })).saveData);
/** 宗门面板 applyGmResponse 的顺序：按发起时拿到的号认领 → 处理回包 → 两份存档上都清掉旁路标记。 */
async function sectApply(save, bypassActionId, commands) {
  let updated;
  try {
    J.resumeBypassAction(save, bypassActionId);
    updated = await processBypass(save, commands);
  } finally {
    J.clearBypassAction(save);
    if (updated) J.clearBypassAction(updated);
  }
  return updated;
}
const openingApply = (save, bypassActionId, commands) => quiet(async () => (await INIT.applyOpeningResponse(gm(commands, '开局。'), save, bypassActionId)).saveData);

const MAIN_TEXT = '我替段强挡下那一刀';
/**
 * 主行动（段强 +2 档）已确认、已生效、它自己的回包还没处理。viaCard：按真实签卡流程走
 * holdJudgeBeat → resolvePendingJudgement(success) → noteJudgeOutcome → armJudgeBeat；否则是不出卡的普通生效。
 */
async function mainArmed(viaCard) {
  const save = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  const result = await intent(save, MAIN_TEXT, reply([impact(DUAN_QIANG, 2, '替段强挡下那一刀')]));
  J.noteJudgeBeat(save, result.affinityJudge, MAIN_TEXT);
  if (viaCard) {
    const card = JE.persistPendingJudgement(save, JE.createJudgementProposal({
      actionText: MAIN_TEXT, kind: 'escape', whyNow: '刀已落下', difficulty: { band: 'normal', value: 10 }, factors: [],
      stakes: { success: '挡下了', partial: '挡下一半', failure: '没挡住' }, canonPolicy: 'free', createdAtTurn: save.系统.历史.叙事.length,
    }));
    J.holdJudgeBeat(save);
    assert.equal(J.armJudgeBeat(save), false, '前提：卡没确认之前不生效');
    const resolution = JE.resolvePendingJudgement(save, card.id, { currentTurn: save.系统.历史.叙事.length, testOutcome: 'success' });
    J.noteJudgeOutcome(save, resolution.outcome);
    assert.equal(JE.getJudgementState(save).recent.some(item => item.id === card.id && item.status === 'resolved'), true, '前提：卡已确认');
  }
  assert.equal(J.armJudgeBeat(save), true);
  return save;
}
const beatOf = save => runtimeOf(save).affinityJudge.beat;

// ───────────────────────────── M1 认领失败不代结主行动 ─────────────────────────────

for (const viaCard of [false, true]) {
  test(`M1 主行动已${viaCard ? '签卡确认' : '普通'}生效、尚未结算：旁路按原号得 3 之后，错号／过期／只登记未认领／空号的旧回包都保持 3，主记录不被置 done、主候选不被代结；随后主回包只结一次`, async () => {
    const save = await mainArmed(viaCard), main = beatOf(save).actionId;
    const sect = J.beginBypassAction(save); // 发起请求时
    const base = await sectApply(save, sect, [add(DUAN_QIANG, 3)]);
    assert.equal(favorOf(base, DUAN_QIANG), 3);
    assert.equal(runtimeOf(base).affinityJudge.bypass, undefined, '处理完不留旁路标记');
    const probes = {
      '按原号认领': copy => sectApply(copy, sect, [add(DUAN_QIANG, 3)]),
      '编造号（认领返回 false）': async copy => { assert.equal(J.resumeBypassAction(roundTrip(copy), 'aj.t1.made.up.99'), false); return sectApply(copy, 'aj.t1.made.up.99', [add(DUAN_QIANG, 3)]); },
      '原号登记被修剪掉（过期，认领返回 false）': async copy => { delete runtimeOf(copy).freeAction.settled[`bp.${sect}`]; assert.equal(J.resumeBypassAction(roundTrip(copy), sect), false); return sectApply(copy, sect, [add(DUAN_QIANG, 3)]); },
      '空号': copy => sectApply(copy, undefined, [add(DUAN_QIANG, 3)]),
      '只再登记（begin）、没认领就送进处理入口': copy => { J.beginBypassAction(copy); return processBypass(copy, [add(DUAN_QIANG, 3)]); },
    };
    for (const [name, run] of Object.entries(probes)) {
      const out = await run(replayFrom(base));
      assert.equal(favorOf(out, DUAN_QIANG), 3, `${name}：原来 3→8`);
      assert.deepEqual([beatOf(out).actionId, beatOf(out).armed, beatOf(out).done], [main, true, undefined], `${name}：主记录没有被置 done`);
      assert.equal(judgeRows(out, DUAN_QIANG).length, 0, `${name}：主候选没有被代结（applied）`);
      assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${sect}.${DUAN_QIANG}`], `${name}：没有多出回执`);
      // 随后真正的主回包：这时才结主候选，只结一次；再放不重结
      let after = await processMain(out, []);
      assert.equal(beatOf(after).done, true, name);
      assert.equal(judgeRows(after, DUAN_QIANG).length, 1, `${name}：主回包结一次`);
      const settled = favorOf(after, DUAN_QIANG);
      assert.ok(settled > 3, name);
      after = await processMain(replayFrom(after), []);
      assert.deepEqual([favorOf(after, DUAN_QIANG), judgeRows(after, DUAN_QIANG).length], [settled, 1], `${name}：主行动收口后重放不再加分`);
    }
  });
}

test('M1 认领失败是阻断，不是没认领：失败的那一趟连同回包里的好感 add 一起拒收（no_action），不借主行动的行动号记回执', async () => {
  const save = await mainArmed(false), main = beatOf(save).actionId, before = favorOf(save, NING_YU);
  assert.equal(J.resumeBypassAction(save, 'aj.t1.made.up.99'), false);
  const out = await processBypass(save, [add(DUAN_QIANG, 3), add(NING_YU, 3)]);
  assert.deepEqual([favorOf(out, DUAN_QIANG), favorOf(out, NING_YU)], [0, before]);
  assert.deepEqual(settledKeys(out).filter(key => key.includes(main)), [], '主行动名下没有任何回执');
  assert.equal(beatOf(out).done, undefined);
  assert.equal(J.affinityJudgeStats(out).model_add_no_action, 2);
});

test('M1 清标记与失败阻断分开：请求失败后清掉登记时挂上的标记，之后的主回包照常结算；清标记本身不认领、不阻断', async () => {
  const save = await mainArmed(true);
  J.beginBypassAction(save); // 宗门请求发起……随后请求失败，requestAndApply 的 finally 清标记
  assert.equal(J.clearBypassAction(save), true);
  assert.equal(J.clearBypassAction(save), false, '没有标记可清');
  const out = await processMain(save, []);
  assert.equal(beatOf(out).done, true);
  assert.equal(judgeRows(out, DUAN_QIANG).length, 1, '主回包没有被残留的旁路标记挡掉');
});

test('M1 开局生成：发起请求前登记唯一旁路号，回包经真实 applyOpeningResponse 按原号认领——同一份开局回包重入保持 3（原来收包后现场发号 3→6）', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  const opening = J.beginBypassAction(save); // generateOpeningScene：发起请求之前
  let out = await openingApply(save, opening, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
  assert.equal(runtimeOf(out).affinityJudge.bypass, undefined);
  for (let i = 0; i < 2; i++) out = await openingApply(replayFrom(out), opening, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3, '原来 3→6');
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${opening}.${DUAN_QIANG}`]);
  assert.equal(settledKeys(out).filter(key => key.startsWith('bp.')).length, 1, '重入不发新旁路号');
  // 号认不出（过期）：这份回包的好感不结
  const expired = replayFrom(out);
  delete runtimeOf(expired).freeAction.settled[`bp.${opening}`];
  assert.equal(favorOf(await openingApply(expired, opening, [add(DUAN_QIANG, 3)]), DUAN_QIANG), 3);
});

test('M1 开局回包重入 × 主行动已确认生效未结算：保持 3，主记录不动；两次真正独立的旁路行动仍各结一次', async () => {
  const save = await mainArmed(true), main = beatOf(save).actionId;
  const opening = J.beginBypassAction(save);
  let out = await openingApply(save, opening, [add(DUAN_QIANG, 3)]);
  out = await openingApply(replayFrom(out), opening, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
  assert.deepEqual([beatOf(out).actionId, beatOf(out).armed, beatOf(out).done], [main, true, undefined]);
  assert.equal(judgeRows(out, DUAN_QIANG).length, 0);
  // 另一次独立的旁路请求（自己发起、自己登记）：是另一次行动，各结一次
  const second = J.beginBypassAction(out);
  out = await sectApply(out, second, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 6);
  assert.equal(beatOf(out).done, undefined);
});

// ───────────────────────────── M3 逐票执行事实 ─────────────────────────────

const giftTicket = (evidence, itemId = null, targetId = NING_YU) => ({ actionClass: 'give', variant: 'gift', targetId, degree: 'normal', performed: 'yes', evidence, itemId });
/** 一个不出卡的完整回合：路由 → 记行动并生效 → 真实自由行动结算 → 真实回包处理。 */
async function turn(save, text, raw) {
  const routed = await intent(save, text, raw);
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  J.armJudgeBeat(save);
  const settled = mods.turn.settleFreeActionTurn(save, routed.freeActionTickets || [], undefined);
  return { routed, settled, out: await processMain(save, []) };
}

test('M3 两张票的证据只共用一个边界逗号：不是同一件事——被挤掉的玉佩票记成没成事，金钗缺物被拒、或金钗送成玉佩未送，段强都不得 0→5', async () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着', GIFT = 'test.item.gift';
  const tickets = itemId => [giftTicket('金钗送给凝羽，', itemId), giftTicket('，再把玉佩送给凝羽')];
  // 金钗缺物被拒
  const refused = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets: tickets(null) }));
  assert.deepEqual(refused.routed.freeActionTickets.map(t => t.evidence), ['金钗送给凝羽，'], '前提：留下先报的金钗票');
  assert.deepEqual(refused.routed.affinityJudge.tickets.filter(t => t.unmet).map(t => t.ev), ['，再把玉佩送给凝羽'], '只共用逗号：玉佩票单独记成没成事');
  assert.deepEqual([refused.settled.refusedFacts.length, refused.settled.givenFacts.length], [1, 0], '前提：金钗票因缺物被拒');
  assert.deepEqual([favorOf(refused.out, NING_YU), favorOf(refused.out, DUAN_QIANG)], [0, 0], '原来段强 0→5');
  // 金钗实际送成、玉佩未送
  const owned = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: { [GIFT]: itemEntry(GIFT) } });
  const given = await turn(owned, text, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets: tickets(GIFT) }));
  assert.equal(given.settled.givenFacts.length, 1, '前提：金钗送成了');
  assert.equal(favorOf(given.out, DUAN_QIANG), 0, '原来段强 0→5');
  assert.deepEqual(mods.state.readFreeActionState(given.out).log.filter(row => row.targetId === NING_YU && row.delta).map(row => row.actionClass), ['give'], '凝羽只结金钗那一笔，同人不叠发');
  // 对照：同一句里独立说出口的夸奖照结；负向照结
  const praise = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text, reply([impact(DUAN_QIANG, 2, '夸凝羽剑法好')], { tickets: tickets(null) }));
  assert.equal(favorOf(praise.out, DUAN_QIANG), 5);
  const rude = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text, reply([impact(DUAN_QIANG, -1, '玉佩送给凝羽')], { tickets: tickets(null) }));
  assert.equal(favorOf(rude.out, DUAN_QIANG), -2);
});

test('M3 重叠只比实字：只共用边界标点不算同一件事；同一动作的重复识别（做的什么、对谁、用什么都一样，证据一张落在另一张里）不单记', () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽';
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽，', '，再把玉佩送给凝羽'), false);
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽，再', '，再把玉佩送给凝羽'), true);
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽', '把金钗送给凝羽'), true);
  const save = makeSave({ present: [NING_YU] });
  const OWNED = 'test.item.gift';
  const same = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽，', OWNED), giftTicket('把金钗送给凝羽，', OWNED)], text, makeSave({ present: [NING_YU], items: { [OWNED]: itemEntry(OWNED) } }));
  assert.deepEqual([same.tickets.length, same.unexecuted], [1, []], '同一动作重复识别：跟着留下的那张走');
  // 两张都缺物（物品号都是空）：认不出是不是同一件，被挤掉的那张逐票留着（r6 A2）
  const unknown = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽，'), giftTicket('把金钗送给凝羽，')], text, save);
  assert.deepEqual([unknown.tickets.length, unknown.unexecuted.map(t => t.evidence)], [1, ['把金钗送给凝羽，']]);
  const apart = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽，'), giftTicket('，再把玉佩送给凝羽')], text, save);
  assert.deepEqual([apart.tickets.length, apart.unexecuted.map(t => t.evidence)], [1, ['，再把玉佩送给凝羽']]);
});

/** 多票里签第一张判定卡的生产顺序（MainGamePanel）：路由 → 记行动 → 签卡并绑卡 → 存档往返 → 确认 → 记结果、生效 → 二次执行按回执结算（票列表为空）→ 主回包。 */
async function judgedTurn(outcome, wangEvidence) {
  const text = '我为凝羽传功，再把玉佩送给段强，王哲在旁看着';
  let save = makeSave({ present: [NING_YU, WANG_ZHE], favor: { [NING_YU]: 60, [WANG_ZHE]: 0, [DUAN_QIANG]: 0 }, chapter: 40, realm: mods.realm.levelName(4) });
  const raw = reply([impact(WANG_ZHE, 2, wangEvidence)], { tickets: [
    { actionClass: 'cast', variant: 'transfer_qi', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence: '为凝羽传功', itemId: null },
    giftTicket('玉佩送给段强', null, DUAN_QIANG),
  ] });
  const routed = await intent(save, text, raw);
  assert.deepEqual(routed.freeActionTickets.map(t => `${t.actionClass}.${t.variant}`), ['cast.transfer_qi', 'give.gift'], '前提：两票均过路由');
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  const issue = mods.turn.issueFreeActionJudgement(save, routed.freeActionTickets);
  assert.ok(issue.issued, '前提：传功出了判定卡');
  J.holdJudgeBeat(save);
  save = roundTrip(save);
  const resolution = JE.resolvePendingJudgement(save, issue.issued.id, { currentTurn: save.系统.历史.叙事.length, testOutcome: outcome });
  J.noteJudgeOutcome(save, resolution.outcome);
  assert.equal(J.armJudgeBeat(save), true);
  const settled = mods.turn.settleFreeActionTurn(save, [], resolution);
  return { settled, beat: structuredClone(beatOf(save)), out: await processMain(save, []) };
}

test('M3 多票只签第一张判定卡：确认成功的回执只结传功，没执行的赠礼票已逐张记成没成事——王哲只引「玉佩送给段强」不得 0→5', async () => {
  const done = await judgedTurn('success', '玉佩送给段强');
  assert.deepEqual(done.beat.tickets.filter(t => t.unmet).map(t => [t.actionClass, t.targetId, t.ev]), [['give', DUAN_QIANG, '玉佩送给段强']], '签卡时显式记下其余未执行的票，随存档往返留着');
  assert.equal(done.settled.givenFacts.length, 0, '前提：成功回执只结了传功，赠礼没有执行');
  assert.ok(favorOf(done.out, NING_YU) > 60, '前提：传功成了，凝羽由票结');
  assert.equal(favorOf(done.out, WANG_ZHE), 0, '原来王哲 0→5');
  assert.equal(favorOf(done.out, DUAN_QIANG), 0, '段强没收到玉佩');
  assert.equal(J.affinityJudgeStats(done.out).action_failed, 1);
  // 对照：依据落在确实做成的传功上，照结；传功失败则不结
  assert.equal(favorOf((await judgedTurn('success', '为凝羽传功')).out, WANG_ZHE), 5);
  assert.equal(favorOf((await judgedTurn('failure', '为凝羽传功')).out, WANG_ZHE), 0);
  assert.equal(favorOf((await judgedTurn('failure', '玉佩送给段强')).out, WANG_ZHE), 0);
});

test('M3 签卡时其余的票按票记成没成事：按做的什么、对谁、用什么、原话证据认票，证据与签卡那张共用几个字也照记；重复记不改存档', () => {
  const text = '我为凝羽传功，再把玉佩送给段强';
  const save = makeSave({ present: [NING_YU] });
  const cast = { actionClass: 'cast', variant: 'transfer_qi', targetId: NING_YU, itemId: null, evidence: '为凝羽传功，再' };
  const gift = giftTicket('再把玉佩送给段强', null, DUAN_QIANG);
  J.noteJudgeBeat(save, { status: 'ok', impacts: [], discards: [], tickets: [J.judgeTicketFact(cast), J.judgeTicketFact(gift)] }, text);
  assert.equal(J.noteJudgeUnmet(save, [gift]), true);
  assert.deepEqual(beatOf(save).tickets.map(t => [t.targetId, t.ev, t.unmet]), [[NING_YU, '为凝羽传功，再', undefined], [DUAN_QIANG, '再把玉佩送给段强', true]]);
  assert.equal(J.noteJudgeUnmet(save, [gift]), false, '重复记不改存档');
  // 同一段证据、不同对象的两张票各记各的：不按证据字符串连坐
  assert.equal(J.noteJudgeUnmet(save, [{ ...gift, targetId: WANG_ZHE }]), true, '账上没有的票补记一张');
  assert.equal(beatOf(save).tickets.find(t => t.targetId === NING_YU).unmet, undefined);
});

// ───────────────────────────── M4 归属方向与局部作用域 ─────────────────────────────

const START = '被施救者';
const R4_BLOCKED = [
  '程宗扬收服凝羽', '被程宗扬收服',
  '凝羽曾为吕冀的随从现已效忠程宗扬', '凝羽曾为吕冀的随从，现已效忠程宗扬',
  '凝羽曾是吕冀的随从现为程宗扬的忠仆', '凝羽曾是吕冀的随从，现为程宗扬的忠仆',
  // r3／r4 原例
  '忠于程宗扬', '凝羽效忠程宗扬', '凝羽认程宗扬为主', '已加入程宗扬势力', '主人', '主子', '主人的忠仆', '归属玩家',
];
const R4_ALLOWED = [
  '吕冀收服凝羽', '凝羽被吕冀收服', '凝羽加入程宗扬的谈话',
  // r3／r4 原例
  '效忠吕冀', '不忠于程宗扬', '曾效忠程宗扬', '不归属玩家', '未投身程宗扬门下',
];

test('M4 经真实回包处理入口三种写法逐例 set（每例从「被施救者」起）：主动第三方收服、参与谈话放行；玩家收服、过去转当前表忠（有无逗号）仍拒', async () => {
  const run = async (key, value) => {
    const save = makeSave({ present: [NING_YU] });
    profileOf(save, NING_YU).与玩家关系 = START;
    return profileOf(await processMain(save, [{ action: 'set', key, value }]), NING_YU);
  };
  const single = mods.affinity.npcRecordPath(NING_YU, '与玩家关系'), person = single.slice(0, single.lastIndexOf('.'));
  for (const [labels, want] of [[R4_BLOCKED, false], [R4_ALLOWED, true]]) for (const label of labels) {
    const expected = want ? label : START, note = `${want ? '应放行' : '应拒'}：${label}`;
    assert.equal((await run(single, label)).与玩家关系, expected, `单字段 ${note}`);
    const whole = await run(person, { ...profileOf(makeSave({ present: [NING_YU] }), NING_YU), 与玩家关系: label, 当前外貌状态: '神色如常' });
    assert.deepEqual([whole.与玩家关系, whole.当前外貌状态], [expected, '神色如常'], `整人 ${note}`);
    const parent = await run('社交.关系', { [NING_YU]: { ...profileOf(makeSave({ present: [NING_YU] }), NING_YU), 与玩家关系: label, 当前外貌状态: '神色如常' } });
    assert.deepEqual([parent.与玩家关系, parent.当前外貌状态], [expected, '神色如常'], `父容器 ${note}`);
  }
});

test('M4 守卫函数三路同一判定；原样重写与非归属字段保留；否定与过去按谓语各管各的', () => {
  const current = { [NING_YU]: START };
  const guard = (key, value) => LADDER.guardRelationTitleWrite({ action: 'set', key, value }, ref => current[ref]);
  const person = `社交.关系["${NING_YU}"]`;
  for (const label of R4_BLOCKED) {
    assert.equal(guard(`${person}.与玩家关系`, label).command, null, `单字段：${label}`);
    assert.deepEqual(guard(person, { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [NING_YU]: { 好感度: 5 } }, `父容器：${label}`);
  }
  for (const label of R4_ALLOWED) {
    assert.notEqual(guard(`${person}.与玩家关系`, label).command, null, `单字段：${label}`);
    assert.deepEqual(guard(person, { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 与玩家关系: label, 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }, `父容器：${label}`);
  }
  // 原样重写不算新写入；非归属字段里出现同样的字不管
  current[NING_YU] = '凝羽效忠程宗扬';
  assert.notEqual(guard(`${person}.与玩家关系`, '凝羽效忠程宗扬').command, null);
  assert.notEqual(guard(`${person}.当前内心想法`, '凝羽曾为吕冀的随从现已效忠程宗扬').command, null);
  // 谓语方向与局部作用域
  const A = mods.acquaintance;
  for (const [label, want] of [
    ['吕冀已收服凝羽', false], ['收服', true], ['加入程宗扬', true], ['加入程宗扬的势力', true], ['加入程宗扬的队伍', true],
    ['曾为吕冀的随从', false], ['曾是程宗扬的仆从和随从', false], ['凝羽曾效忠吕冀现向程宗扬效忠', true], ['不得不效忠程宗扬', true], ['凝羽不愿投靠程宗扬', false],
  ]) assert.equal(A.claimsJoinedRelation(label, NING_YU), want, label);
});
