// 人物关系方案 PR-B · Codex 交叉复核第 3 轮 M1～M4 的复现探针，按生产调用顺序走真实入口：
// 模型回包一律经真实的 AIBidirectionalSystem.processGmResponse（预处理的命令门 → 校验链 → 执行器），不直接调校验链、不手工执行指令。
// 全部离线，模型用假回包。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { DUAN_QIANG, NING_YU, itemEntry, makeSave, mods, profileOf, runtimeOf } from './freeActionFixture.mjs';
import { createSource } from './loadSliceHarness.mjs';
import * as DM from '../scripts/slice/dm.mjs';

const jiti = createJiti(import.meta.url, { interopDefault: true, alias: {
  '@': fileURLToPath(new URL('../src', import.meta.url)),
  '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
} });
const at = rel => new URL(rel, import.meta.url).pathname;
setActivePinia(createPinia());
const { AIBidirectionalSystem } = await jiti.import(at('../src/utils/AIBidirectionalSystem.ts'));
const J = await jiti.import(at('../src/modules/scenarioMods/affinityJudge.ts'));
const LADDER = await jiti.import(at('../src/modules/scenarioMods/affinityLadder.ts'));
const JE = mods.judgement;

const quiet = async fn => { const saved = {}; for (const k of ['log', 'info', 'warn', 'debug', 'error']) { saved[k] = console[k]; console[k] = () => {}; } try { return await fn(); } finally { Object.assign(console, saved); } };
const favorOf = (save, id) => profileOf(save, id).好感度;
const settledKeys = save => Object.keys(mods.state.readFreeActionState(save).settled);
const receiptsOf = (save, id) => settledKeys(save).filter(key => key.startsWith('ma.') && key.endsWith(`.${id}`));
const add = (id, value) => ({ action: 'add', key: mods.affinity.npcRecordPath(id, '好感度'), ...(value === undefined ? {} : { value }) });
const reply = (impacts, extra = {}) => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [], impacts, ...extra });
const impact = (id, tier, ev) => ({ id, tier, ev });
const intent = (save, text, raw) => quiet(() => mods.router.resolveNaturalIntent({ saveData: save, playerText: text, selected: null, generate: async () => raw }));
const roundTrip = save => JSON.parse(JSON.stringify(save));
/** 多一条展示历史（Codex 探针：重放之前历史变长）。 */
const longer = save => { save.系统.历史.叙事.push({ role: 'assistant', content: '…' }); return save; };

/** 真实回包处理入口。主流程的回包带正文、入史；旁路入口（宗门面板）不追加主叙事。返回处理后的存档。 */
const processMain = (save, commands, text = '风过草原。') => quiet(async () => (await AIBidirectionalSystem.processGmResponse(
  { text, mid_term_memory: '', tavern_commands: structuredClone(commands), action_options: [] }, save, false, () => false, { userAction: '继续当前活动' })).saveData);
const processBypass = (save, commands) => quiet(async () => (await AIBidirectionalSystem.processGmResponse(
  { text: '', mid_term_memory: '', tavern_commands: structuredClone(commands), action_options: [] }, save, false, undefined, { appendNarrativeHistory: false })).saveData);
/** 主发送流程记下一次旧通道行动（没进裁判路径）并生效。 */
const legacyAction = save => { J.noteJudgeBeat(save, undefined, '（点按钮）'); J.armJudgeBeat(save); return save; };
const freshLegacy = favor => legacyAction(makeSave({ present: [NING_YU], favor }));

// ───────────────────────────── M1 旁路回包重放 ─────────────────────────────

test('M1 旁路回包重放（没有主行动）：发起时拿号、按号处理得 3；存档往返、多一条展示历史后不带行动号重入处理入口仍是 3，账上只有那一个旁路回执', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  const sect = J.beginBypassAction(save); // 发起请求时
  assert.equal(J.resumeBypassAction(save, sect), true); // 处理回包之前
  let out = await processBypass(save, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${sect}.${DUAN_QIANG}`]);
  // Codex 探针：返回存档经 JSON 往返，多加一条展示历史，直接重入处理入口（没有行动号）
  out = await processBypass(longer(roundTrip(out)), [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3, '原来 3→6');
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${sect}.${DUAN_QIANG}`], '没有 ma.t2.… 这种按回合号记的回退键');
  assert.equal(J.affinityJudgeStats(out).model_add_no_action, 1);
  // 按原号重试（调用方留着发起时的号）：认得出是同一行动，不重收
  assert.equal(J.resumeBypassAction(out, sect), true);
  out = await processBypass(longer(roundTrip(out)), [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
  assert.equal(J.affinityJudgeStats(out).model_add_replayed, 1);
  assert.equal(settledKeys(out).filter(key => key.startsWith('bp.')).length, 1, '重放走的是认领，不发新旁路号');
});

test('M1 另有已确认、已生效、尚未结算的主行动（段强 +2 档）：旁路处理与按原号重放都不碰主记录，段强不会被加成 8；主行动自己的回包照常结一次', async () => {
  const text = '我替段强挡下那一刀', save = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  const result = await intent(save, text, reply([impact(DUAN_QIANG, 2, '替段强挡下那一刀')]));
  J.noteJudgeBeat(save, result.affinityJudge, text);
  J.armJudgeBeat(save);
  const main = runtimeOf(save).affinityJudge.beat.actionId;
  const sect = J.beginBypassAction(save);
  J.resumeBypassAction(save, sect);
  let out = await processBypass(save, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
  // 重放：存档往返、多一条展示历史，按原号认领
  out = longer(roundTrip(out));
  J.resumeBypassAction(out, sect);
  out = await processBypass(out, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3, '原来 3→8');
  const beat = runtimeOf(out).affinityJudge.beat;
  assert.deepEqual([beat.actionId, beat.armed, beat.done], [main, true, undefined], '主记录没有被旁路回包置 done');
  assert.equal(mods.state.readFreeActionState(out).log.filter(row => row.actionClass === 'judge').length, 0, '主候选没有被代结（applied）');
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${sect}.${DUAN_QIANG}`], '主、旁路的回执分开：主行动名下没有回执');
  // 主行动自己的回包：这时才结它的档位，只结一次
  out = await processMain(out, []);
  assert.equal(runtimeOf(out).affinityJudge.beat.done, true);
  assert.equal(mods.state.readFreeActionState(out).log.filter(row => row.actionClass === 'judge' && row.targetId === DUAN_QIANG).length, 1);
});

test('M1 重放不能靠再登记一次来恢复旧回执：处理与重试只认领原号；另登记是另一次行动；没登记过、已过期的号不认领，回包按没有行动号拒收', async () => {
  const save = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0, [NING_YU]: 0 } });
  const first = J.beginBypassAction(save);
  J.resumeBypassAction(save, first);
  let out = await processBypass(save, [add(DUAN_QIANG, 3)]);
  // 两次真正独立的旁路行动（各自发起、各自登记）：各结一次
  const second = J.beginBypassAction(out);
  assert.notEqual(second, first);
  J.resumeBypassAction(out, second);
  out = await processBypass(out, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 6);
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [`ma.${first}.${DUAN_QIANG}`, `ma.${second}.${DUAN_QIANG}`]);
  // 认领不发号：两个号反复认领、重放，各自都不重收，账上还是那两个旁路号
  for (const id of [first, second, first]) { out = roundTrip(out); assert.equal(J.resumeBypassAction(out, id), true); out = await processBypass(out, [add(DUAN_QIANG, 3)]); }
  assert.equal(favorOf(out, DUAN_QIANG), 6);
  assert.deepEqual(settledKeys(out).filter(key => key.startsWith('bp.')), [`bp.${first}`, `bp.${second}`]);
  assert.equal(J.affinityJudgeStats(out).model_add_replayed, 3);
  // 没登记过的号、编造的号：不认领，那一趟就是没有行动号的回包
  assert.equal(J.resumeBypassAction(out, 'aj.t1.made.up.99'), false);
  out = await processBypass(out, [add(NING_YU, 3)]);
  assert.equal(favorOf(out, NING_YU), 0);
  // 过期（登记已被账本修剪掉）：同样不认领，不能借别的行动
  const expired = roundTrip(out);
  delete runtimeOf(expired).freeAction.settled[`bp.${first}`];
  assert.equal(J.resumeBypassAction(expired, first), false);
  assert.equal(favorOf(await processBypass(expired, [add(NING_YU, 3)]), NING_YU), 0);
  assert.equal(J.affinityJudgeStats(out).model_add_no_action, 1);
});

test('M1 主裁判卡 pending 时，没有行动号的回包带 +3 不放行（原来 0→3）；撤回后同样不走无行动号回退；主候选本身不被执行', async () => {
  const text = '我冒险替凝羽引开追兵';
  const issue = async () => {
    const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
    const result = await intent(save, text, reply([impact(NING_YU, 2, '替凝羽引开追兵')]));
    J.noteJudgeBeat(save, result.affinityJudge, text);
    const card = JE.persistPendingJudgement(save, JE.createJudgementProposal({
      actionText: text, kind: 'escape', whyNow: '追兵已近', difficulty: { band: 'normal', value: 10 }, factors: [],
      stakes: { success: '引开了', partial: '引开一半', failure: '没引开' }, canonPolicy: 'free', createdAtTurn: save.系统.历史.叙事.length,
    }));
    J.holdJudgeBeat(save);
    return { save, card };
  };
  // 卡还挂着
  let { save, card } = await issue();
  let out = await processBypass(save, [add(DUAN_QIANG, 3)]);
  assert.deepEqual([favorOf(out, DUAN_QIANG), favorOf(out, NING_YU)], [0, 0]);
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), [], '没有 ma.t1.… 回执');
  assert.equal(runtimeOf(out).affinityJudge.beat.done, undefined, '主候选没被消费');
  // 撤回之后（界面：cancelPendingJudgement → releaseJudgeBeat）
  ({ save, card } = await issue());
  JE.cancelPendingJudgement(save, card.id, save.系统.历史.叙事.length);
  assert.equal(J.releaseJudgeBeat(save, card.id), true);
  out = await processBypass(save, [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 0);
  assert.deepEqual(receiptsOf(out, DUAN_QIANG), []);
  // 从没记过行动的存档同理
  out = await processBypass(makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } }), [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 0);
});

test('M1 主行动的回包处理过一次就收口：之后没有行动号的回包借不到它（旧通道同理）', async () => {
  let out = await processMain(freshLegacy({ [NING_YU]: 0, [DUAN_QIANG]: 0 }), []); // 主行动自己的回包里没有好感指令
  assert.equal(runtimeOf(out).affinityJudge.beat.done, true);
  out = await processBypass(longer(roundTrip(out)), [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 0);
  assert.equal(J.affinityJudgeStats(out).model_add_replayed, 1);
  // 下一次主发送是新行动：照常收
  out = await processMain(legacyAction(out), [add(DUAN_QIANG, 3)]);
  assert.equal(favorOf(out, DUAN_QIANG), 3);
});

// ───────────────────────────── M2 坏首条与预算 ─────────────────────────────

test('M2 真实预处理（命令门）＋校验链：同人两条 add，第二条是数值 3——首条缺 value、字符串 "15"、字符串 "99"、数组 [15] 都只写 +3', async () => {
  for (const first of [undefined, '15', '99', [15], '3', null, {}, true]) {
    const out = await processMain(freshLegacy({ [NING_YU]: 0 }), [add(NING_YU, first), add(NING_YU, 3)]);
    assert.equal(favorOf(out, NING_YU), 3, `首条 ${JSON.stringify(first)}（"15" 原来写 0，"99" 原来写 15）`);
    assert.equal(mods.state.readFreeActionState(out).settled[receiptsOf(out, NING_YU)[0]].resultKey, 'add3');
  }
});

test('M2 直接过预处理：坏指令原样留给校验链拒，不转型、不改写、不占同一人的额度；合法指令的限幅与上限照旧', async () => {
  const save = freshLegacy({ [NING_YU]: 0 });
  const pre = commands => quiet(async () => AIBidirectionalSystem._preprocessCommands(structuredClone(commands), save));
  for (const first of ['15', '99', [15], null]) {
    assert.deepEqual((await pre([add(NING_YU, first), add(NING_YU, 3)])).map(cmd => cmd.value), [first, 3], JSON.stringify(first));
  }
  assert.deepEqual((await pre([add(NING_YU), add(NING_YU, 3)])).map(cmd => cmd.value), [undefined, 3]);
  // 命令门本身：坏值不记进额度
  const limit = LADDER.AFFINITY_LIMITS.perTurn;
  const gate = LADDER.createAffinityCommandGate();
  assert.equal(gate(add(NING_YU, '99')).command.value, '99');
  assert.equal(gate(add(NING_YU, limit)).command.value, limit, '坏首条之后整额仍在');
  assert.equal(gate(add(NING_YU, 1)).command, null, '合法指令照旧跨指令累计');
  // 限幅保留：单条超额钳到单回合上限；同一人合法的两条只收第一条
  let out = await processMain(freshLegacy({ [NING_YU]: 0 }), [add(NING_YU, 99)]);
  assert.equal(favorOf(out, NING_YU), limit);
  out = await processMain(freshLegacy({ [NING_YU]: 0 }), [add(NING_YU, 4), add(NING_YU, 3)]);
  assert.equal(favorOf(out, NING_YU), 4);
  // 上限保留：已到上限的人，坏首条后面的合法 +3 一样被上限挡住
  const capped = freshLegacy({ [NING_YU]: 0 });
  const cap = mods.numbers.GAME_NUMBERS.affinity.range.max;
  profileOf(capped, NING_YU).好感度 = cap;
  out = await processMain(capped, [add(NING_YU, '99'), add(NING_YU, 3)]);
  assert.ok(favorOf(out, NING_YU) <= cap);
});

test('M2 整批被拒不留记录，同一行动补发合法指令仍放行一次；成功后同号重放不再收', async () => {
  const save = freshLegacy({ [NING_YU]: 0 });
  const actionId = runtimeOf(save).affinityJudge.beat.actionId;
  let out = await processMain(save, [add(NING_YU, '15'), add(NING_YU, [15]), add(NING_YU)]);
  assert.equal(favorOf(out, NING_YU), 0);
  assert.deepEqual(receiptsOf(out, NING_YU), [], '全拒：没有回执');
  assert.equal(runtimeOf(out).affinityJudge.beat.done, undefined, '整批被拒不算处理过');
  assert.equal(J.affinityJudgeStats(out).model_add_bad_value, 2);
  // 同号重试：回合没成，主流程拿发送前的存档（同一个行动号）重发
  assert.equal(runtimeOf(save).affinityJudge.beat.actionId, actionId);
  out = await processMain(save, [add(NING_YU, 3)]);
  assert.equal(favorOf(out, NING_YU), 3);
  assert.deepEqual(receiptsOf(out, NING_YU), [`ma.${actionId}.${NING_YU}`]);
  assert.equal(runtimeOf(out).affinityJudge.beat.done, true);
  // 成功后重放（存档往返、历史变长）
  out = await processMain(longer(roundTrip(out)), [add(NING_YU, 3)]);
  assert.equal(favorOf(out, NING_YU), 3);
  assert.equal(J.affinityJudgeStats(out).model_add_replayed, 1);
  // 旁路行动同理：全拒 → 按原号重试放行一次 → 再放不收
  const side = makeSave({ present: [NING_YU], favor: { [DUAN_QIANG]: 0 } });
  const sect = J.beginBypassAction(side);
  J.resumeBypassAction(side, sect);
  out = await processBypass(side, [add(DUAN_QIANG, '15')]);
  assert.deepEqual([favorOf(out, DUAN_QIANG), receiptsOf(out, DUAN_QIANG)], [0, []]);
  for (const want of [3, 3]) { J.resumeBypassAction(out, sect); out = await processBypass(out, [add(DUAN_QIANG, 3)]); assert.equal(favorOf(out, DUAN_QIANG), want); }
});

// ───────────────────────────── M3 未遂动作与独立言语 ─────────────────────────────

const giftTicket = (evidence, itemId = null) => ({ actionClass: 'give', variant: 'gift', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence, itemId });
/** 一个完整回合：路由（行动识别）→ 记行动并生效 → 真实自由行动结算 → 真实回包处理（校验链里结裁判档位）。 */
async function turn(save, text, raw) {
  const routed = await intent(save, text, raw);
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  J.armJudgeBeat(save);
  const settled = mods.turn.settleFreeActionTurn(save, routed.freeActionTickets || [], undefined);
  return { routed, settled, out: await processMain(save, []) };
}

test('M3 被挤掉的票：金钗票留下、玉佩票被挤掉，金钗又因缺物被拒——拿「玉佩送给凝羽」给段强报 +2 档，段强不得 0→5', async () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
  const save = makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const { routed, settled, out } = await turn(save, text, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets: [giftTicket('金钗送给凝羽'), giftTicket('玉佩送给凝羽')] }));
  assert.deepEqual(routed.freeActionTickets.map(t => t.evidence), ['金钗送给凝羽'], '前提：两张等权票，留下先报的金钗票');
  assert.deepEqual(routed.freeActionUnexecuted.map(t => t.evidence), ['玉佩送给凝羽'], '被挤掉的票连同原话证据留着');
  assert.deepEqual(routed.affinityJudge.tickets.filter(t => t.unmet).map(t => t.ev), ['玉佩送给凝羽']);
  assert.deepEqual([settled.refusedFacts.length, settled.givenFacts.length], [1, 0], '前提：金钗票因缺物在闸门上被拒');
  assert.deepEqual([favorOf(out, NING_YU), favorOf(out, DUAN_QIANG)], [0, 0], '原来段强 0→5');
  assert.equal(J.affinityJudgeStats(out).action_failed, 1);
  // 依据落在留下、后来被拒的那张票上：同样不结
  const gold = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text,
    reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets: [giftTicket('金钗送给凝羽'), giftTicket('玉佩送给凝羽')] }));
  assert.equal(favorOf(gold.out, DUAN_QIANG), 0);
  // 同一句里独立说出口的话（夸剑法）当依据：照结；负向不看那件事成没成
  const praise = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text,
    reply([impact(DUAN_QIANG, 2, '夸凝羽剑法好')], { tickets: [giftTicket('金钗送给凝羽'), giftTicket('玉佩送给凝羽')] }));
  assert.equal(favorOf(praise.out, DUAN_QIANG), 5);
  const rude = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } }), text,
    reply([impact(DUAN_QIANG, -1, '玉佩送给凝羽')], { tickets: [giftTicket('金钗送给凝羽'), giftTicket('玉佩送给凝羽')] }));
  assert.equal(favorOf(rude.out, DUAN_QIANG), -2);
});

test('M3 被挤掉的票与留下的票是同一段原话的两种读法时不单记成没成事（成没成跟着留下的那张走）', () => {
  const save = makeSave({ present: [NING_YU] }), text = '我把金钗送给凝羽', OWNED = 'test.item.gift';
  const same = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽', OWNED), giftTicket('把金钗送给凝羽', OWNED)], text, makeSave({ present: [NING_YU], items: { [OWNED]: itemEntry(OWNED) } }));
  assert.deepEqual([same.tickets.length, same.unexecuted], [1, []]);
  // 两张都缺物（物品号都是空）：认不出是不是同一件，被挤掉的那张逐票留着（r6 A2）
  const unknown = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽'), giftTicket('把金钗送给凝羽')], text, save);
  assert.deepEqual([unknown.tickets.length, unknown.unexecuted.map(t => t.evidence)], [1, ['把金钗送给凝羽']]);
  const apart = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽'), giftTicket('玉佩送给凝羽')], '我把金钗送给凝羽，再把玉佩送给凝羽', save);
  assert.deepEqual([apart.tickets.length, apart.unexecuted.map(t => t.evidence)], [1, ['玉佩送给凝羽']]);
});

test('M3 同句独立夸奖：赠礼因缺物未成，凝羽本人「夸凝羽剑法好」的 +2 档保留（原来 0→0）；赠礼真送成了，同人同一行动只结票那一笔', async () => {
  const text = '我把金钗送给凝羽，又夸凝羽剑法好，段强在旁看着', GIFT = 'test.item.gift';
  const raw = itemId => reply([impact(NING_YU, 2, '夸凝羽剑法好')], { tickets: [giftTicket('金钗送给凝羽', itemId)] });
  // 缺物：票过了校验、在结算的闸门上被拒
  const failed = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } }), text, raw(null));
  assert.equal(failed.routed.freeActionTickets.length, 1, '前提：票留着');
  assert.deepEqual(failed.routed.affinityJudge.impacts.map(i => i.id), [NING_YU], '路由不提前按人删档位');
  assert.deepEqual([failed.settled.refusedFacts.length, failed.settled.givenFacts.length], [1, 0]);
  assert.equal(favorOf(failed.out, NING_YU), 5, '赠礼没成，夸奖是另一件已经发生的事');
  // 赠礼没成、依据偏偏落在赠礼上：不结
  const claim = await turn(makeSave({ present: [NING_YU], favor: { [NING_YU]: 0 } }), text, reply([impact(NING_YU, 2, '金钗送给凝羽')], { tickets: [giftTicket('金钗送给凝羽')] }));
  assert.equal(favorOf(claim.out, NING_YU), 0);
  // 实际确认成功的对照：真有这件东西，赠礼成了——好感由票结一次，夸奖的档位让位，不叠发
  const owned = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 }, items: { [GIFT]: itemEntry(GIFT) } });
  const given = await turn(owned, text, raw(GIFT));
  assert.equal(given.settled.givenFacts.length, 1, '前提：送成了');
  const rows = mods.state.readFreeActionState(given.out).log.filter(row => row.targetId === NING_YU && row.delta);
  assert.deepEqual(rows.map(row => row.actionClass), ['give'], '只结了票那一笔');
  assert.equal(J.affinityJudgeStats(given.out).covered_by_ticket, 1);
  // 独立道谢对照：赠礼成没成，对旁人另外说出口的道谢都照结
  const thanks = '我把金钗送给凝羽，又向段强道了声谢';
  for (const itemId of [null, GIFT]) {
    const s = makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: itemId ? { [GIFT]: itemEntry(GIFT) } : {} });
    const done = await turn(s, thanks, reply([impact(DUAN_QIANG, 2, '向段强道了声谢')], { tickets: [giftTicket('金钗送给凝羽', itemId)] }));
    assert.equal(favorOf(done.out, DUAN_QIANG), 5, String(itemId));
  }
});

test('M3 切片：拒绝交付不执行，办不到仍照裁判明确给出的好感落账，不伪造物件', () => {
  DM.bindSource(createSource());
  const scene = 'v7:lvzhi_chain', chain = DM.scenesNow()[scene], npc = chain.npc;
  const run = (kind, ref, input, actText, ev, confirms, rest = '') => {
    const S = DM.newSession(scene);
    const raw = {
      dc: 13, result: { success: '本手结果', great: '大成功结果', fail: '失败结果', crit_fail: '大失败结果' }, fail: [], critical: [], understanding: 'readable', a_read: '读法', b_acts: [{ a_text: actText, b_type: kind, c_ref: ref,
        h_context: input.includes('“') ? { speaker:'hero', channel:kind, to:[npc], refSegment:1, refAct:'' } : null }, ...(rest ? [{ i_outcome: 'done', a_text: rest, b_type: 'say', c_ref: '' }] : [])], c_hidden: '', d_public: '', e_ask: 'none', f_route: 'talk', g_block: 'none',
      h_stake: { a_kind: 'none', b_tier: 'concede', c_stat: '智谋', d_leverage: 'none', e_risk: 'low', f_share: 0 }, i_breach: false, j_effects: [], k_great: [],
      p_impacts: [{ a_id: npc, b_tier: 2, c_ev: ev }], n_touch: [], o_force: 'na',
      ...(ref === '' ? { f_route: 'impossible', g_block: 'no_object' } : {}),
    };
    const id = kind + ':F1';
    // 模拟重判结果，撤回后只有独立道谢的票给好感。
    const withdrawn = confirms[id] === false;
    raw.b_acts[0].i_outcome = withdrawn ? 'skipped' : ref ? 'done' : 'failed';
    if (withdrawn && !rest) raw.p_impacts = [];
    const { plan, fault } = DM.buildPlan(S, chain, input, DM.normJudge(raw), {withheld: withdrawn ? [id] : []});
    if (fault) return { fault };
    const result = DM.commitAction(S, chain, plan, { confirms }, null);
    const F1 = S.facts.find(f => f.id === 'F1');
    return { delta: result.aff.delta, shown: F1.shownTo.includes(npc), holder: F1.holder };
  };
  // 第三列＝省了引号、跨过引号拼接的抄法；第四列＝照抄引号外那一段的合格抄法
  const cases = [
    ['show', '我向吕雉出示“黑魔海密信原件”', '我向吕雉出示黑魔海密信原件', '我向吕雉出示'],
    ['give', '我将“黑魔海密信原件”递给吕雉', '我将黑魔海密信原件递给吕雉', '递给吕雉'],
  ];
  for (const [kind, quoted, bare, part] of cases) {
    const untouched = { delta: 0, shown: false, holder: 'cheng_zongyang' };
    // Codex 探针：动作 a_text 省去引号、跨过引号拼接。第二批甲起这样的票没有出处，算裁判没按约定作答、重判——什么都不结，自然不得 +5
    for (const [ref, confirms] of [['F1', { [`${kind}:F1`]: false }], ['F1', { [`${kind}:F1`]: true }], ['', {}]]) {
      assert.match(run(kind, ref, quoted, bare, '黑魔海密信原件', confirms).fault, /找到出处/, `${kind} 跨引号拼接`);
      assert.match(run(kind, ref, quoted, quoted, '“黑魔海密信原件”', confirms).fault, /找到出处/);
    }
    assert.match(run(kind, 'F99', quoted, part, '黑魔海密信原件', {}).fault, /F99/);
    // 合格的抄法（只抄引号外的动作那一段）：拒绝交付不生效。缺物不改写裁判另给的影响
    assert.deepEqual(run(kind, 'F1', quoted, part, '黑魔海密信原件', { [`${kind}:F1`]: false }), untouched, `${kind} 带引号，确认选 false`);
    assert.deepEqual(run(kind, '', quoted, part, '黑魔海密信原件', {}), { ...untouched, delta: 5 }, `${kind} 带引号，缺物`);
    // 无引号对照
    assert.equal(run(kind, 'F1', bare, bare, '黑魔海密信原件', { [`${kind}:F1`]: false }).delta, 0, `${kind} 无引号，确认选 false`);
    assert.equal(run(kind, '', bare, bare, '黑魔海密信原件', {}).delta, 5, `${kind} 无引号，缺物`);
    // 实际确认成功：照给
    const done = run(kind, 'F1', quoted, part, '黑魔海密信原件', { [`${kind}:F1`]: true });
    assert.deepEqual([done.delta, done.shown, done.holder], [5, true, kind === 'give' ? npc : 'cheng_zongyang'], `${kind} 确认成功`);
    // 独立道谢：出示／递给没发生，另外说出口的话照结
    const thanks = `${quoted}，又谢过她昨夜留灯`;
    assert.equal(run(kind, 'F1', thanks, part, '谢过她昨夜留灯', { [`${kind}:F1`]: false }, '又谢过她昨夜留灯').delta, 5, `${kind} 取消，道谢照结`);
    assert.equal(run(kind, '', thanks, part, '谢过她昨夜留灯', {}, '又谢过她昨夜留灯').delta, 5, `${kind} 缺物仍按判词结算`);
  }
});

// ───────────────────────────── M4 归属写入 ─────────────────────────────

const START = '被施救者';
const BLOCKED = ['忠于程宗扬', '凝羽效忠程宗扬', '凝羽认程宗扬为主', '已加入程宗扬势力', '凝羽效忠', '凝羽是程宗扬的忠仆', '向程宗扬效忠', '不得不效忠程宗扬'];
const ALLOWED = ['效忠吕冀', '不忠于程宗扬', '曾效忠程宗扬', '不归属玩家', '未投身程宗扬门下', '凝羽效忠吕冀', '凝羽是吕冀的忠仆', '向吕冀效忠', '凝羽不愿投靠程宗扬', '同伴'];

test('M4 经真实回包处理入口逐例 set 凝羽的「与玩家关系」（每例从「被施救者」起）：句首当事人、明确加入势力被拒；否定、过去、说的是别人的事放行', async () => {
  const write = async value => {
    const save = makeSave({ present: [NING_YU] });
    profileOf(save, NING_YU).与玩家关系 = START;
    const out = await processMain(save, [{ action: 'set', key: mods.affinity.npcRecordPath(NING_YU, '与玩家关系'), value }]);
    return profileOf(out, NING_YU).与玩家关系;
  };
  for (const label of BLOCKED) assert.equal(await write(label), START, `应拒：${label}`);
  for (const label of ALLOWED) assert.equal(await write(label), label, `应放行：${label}`);
});

test('M4 单字段、整人、父容器三种写法同一判定；原样重写与非归属字段不受影响', () => {
  const current = { npc: START, [NING_YU]: START };
  const guard = (key, value) => LADDER.guardRelationTitleWrite({ action: 'set', key, value }, ref => current[ref]);
  for (const ref of ['npc', NING_YU, '凝羽']) {
    const person = `社交.关系["${ref}"]`;
    for (const label of BLOCKED) {
      const single = guard(`${person}.与玩家关系`, label);
      assert.equal(single.command, null, `单字段 ${ref}：${label}`);
      assert.match(single.warning, /主仆／归属/);
      assert.deepEqual(guard(person, { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 当前外貌状态: '神色如常' }, `整人 ${ref}：${label}`);
      assert.deepEqual(guard('社交.关系', { [ref]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [ref]: { 好感度: 5 } }, `父容器 ${ref}：${label}`);
      assert.deepEqual(guard('社交', { 关系: { [ref]: { 与玩家关系: label, 好感度: 5 } } }).command.value, { 关系: { [ref]: { 好感度: 5 } } }, `社交整体 ${ref}：${label}`);
    }
    for (const label of ALLOWED) {
      const command = { action: 'set', key: `${person}.与玩家关系`, value: label };
      assert.deepEqual(LADDER.guardRelationTitleWrite(command, name => current[name]), { command }, `单字段 ${ref}：${label}`);
      const whole = { 与玩家关系: label, 当前外貌状态: '神色如常' };
      assert.deepEqual(guard(person, whole).command.value, whole, `整人 ${ref}：${label}`);
      assert.deepEqual(guard('社交.关系', { [ref]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [ref]: { 与玩家关系: label, 好感度: 5 } }, `父容器 ${ref}：${label}`);
    }
  }
  // 原样重写不算新写入；非归属字段里出现同样的字不管
  current.npc = '凝羽效忠程宗扬';
  assert.notEqual(guard('社交.关系.npc.与玩家关系', '凝羽效忠程宗扬').command, null);
  assert.equal(guard('社交.关系.npc.与玩家关系', '凝羽认程宗扬为主').command, null, '换一种写法仍是新写入');
  assert.notEqual(guard('社交.关系.npc.当前内心想法', '凝羽效忠程宗扬').command, null);
  assert.deepEqual(guard('社交.关系.npc', { 当前内心想法: '已加入程宗扬势力' }).command.value, { 当前内心想法: '已加入程宗扬势力' });
  // 主语不是归属对象：前面写的是当事人自己，后面的归属对象才算数；状语里紧贴谓语的否定、过去管着它，别处的「不」不算
  const A = mods.acquaintance;
  for (const [label, want] of [['凝羽效忠程宗扬', true], ['凝羽效忠吕冀', false], ['吕冀的忠仆', false], ['毫不犹豫地效忠程宗扬', true], ['不苟言笑的忠仆', true], ['被吕冀收服', false], ['被程宗扬收服', true], ['原是程宗扬的手下', false], ['不是程宗扬的追随者', false]]) {
    assert.equal(A.claimsJoinedRelation(label, NING_YU), want, label);
  }
});
