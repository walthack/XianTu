// 人物关系方案 PR-B · Codex 交叉复核第 6 轮必改 A（M3）的 A1、A2、A3 复现探针，按生产调用顺序走真实入口：
// 行动识别经真实的 resolveNaturalIntent（假模型回包），自由行动经真实的 issueFreeActionJudgement／settleFreeActionTurn，
// 模型回包一律经真实的 AIBidirectionalSystem.processGmResponse（带实际的判定回执）。全部离线。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { createPinia, setActivePinia } from 'pinia';
import { DUAN_QIANG, NING_YU, WANG_ZHE, XIE_YI, itemEntry, makeSave, mods, profileOf, runtimeOf } from './freeActionFixture.mjs';

const jiti = createJiti(import.meta.url, { interopDefault: true, alias: {
  '@': fileURLToPath(new URL('../src', import.meta.url)),
  '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
} });
const at = rel => new URL(rel, import.meta.url).pathname;
setActivePinia(createPinia());
const quiet = async fn => { const saved = {}; for (const k of ['log', 'info', 'warn', 'debug', 'error']) { saved[k] = console[k]; console[k] = () => {}; } try { return await fn(); } finally { Object.assign(console, saved); } };
const { AIBidirectionalSystem } = await jiti.import(at('../src/utils/AIBidirectionalSystem.ts'));
const J = await jiti.import(at('../src/modules/scenarioMods/affinityJudge.ts'));
const JE = mods.judgement;

const favorOf = (save, id) => profileOf(save, id).好感度;
const reply = (impacts, extra = {}) => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [], impacts, ...extra });
const impact = (id, tier, ev) => ({ id, tier, ev });
const intent = (save, text, raw) => quiet(() => mods.router.resolveNaturalIntent({ saveData: save, playerText: text, selected: null, generate: async () => raw }));
const roundTrip = save => JSON.parse(JSON.stringify(save));
const gm = () => ({ text: '风过草原。', mid_term_memory: '', tavern_commands: [], action_options: [] });
const processMain = (save, text, resolution) => quiet(async () => (await AIBidirectionalSystem.processGmResponse(gm(), save, false, () => false,
  { userAction: text, ...(resolution ? { judgementResolution: resolution } : {}) })).saveData);
const beatOf = save => runtimeOf(save).affinityJudge.beat;
const giftTicket = (evidence, itemId = null, targetId = NING_YU) => ({ actionClass: 'give', variant: 'gift', targetId, degree: 'normal', performed: 'yes', evidence, itemId });
const castTicket = evidence => ({ actionClass: 'cast', variant: 'transfer_qi', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence, itemId: null });
const ticketRows = record => (record.tickets || []).map(t => [`${t.actionClass}.${t.variant}`, t.targetId, t.itemId, t.ev, t.unmet === true]);

const GIFT = 'test.item.gift', NOT_OWNED = 'test.item.not_owned';
const CAST_TEXT = '我为凝羽传功，再把玉佩送给段强，王哲在旁看着';

/**
 * 签卡分支的生产顺序（MainGamePanel）：路由 → 记行动 → 签卡并绑卡 → 存档 JSON 往返 → 确认 → 记结果、生效
 * → 二次执行按回执结算（票列表为空）→ 主回包（带实际回执）。第 40 章、玩家四阶，凝羽 60、段强和王哲 0。
 */
async function judgedTurn(text, outcome, tickets, wangEvidence) {
  let save = makeSave({ present: [NING_YU, WANG_ZHE], favor: { [NING_YU]: 60, [WANG_ZHE]: 0, [DUAN_QIANG]: 0 }, chapter: 40, realm: mods.realm.levelName(4) });
  const routed = await intent(save, text, reply([impact(WANG_ZHE, 2, wangEvidence)], { tickets }));
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  const issue = mods.turn.issueFreeActionJudgement(save, routed.freeActionTickets);
  assert.ok(issue.issued, '前提：传功出了判定卡');
  J.holdJudgeBeat(save);
  save = roundTrip(save);
  const resolution = JE.resolvePendingJudgement(save, issue.issued.id, { currentTurn: save.系统.历史.叙事.length, testOutcome: outcome });
  J.noteJudgeOutcome(save, resolution.outcome);
  assert.equal(J.armJudgeBeat(save), true);
  const settled = mods.turn.settleFreeActionTurn(save, [], resolution);
  return { routed, settled, beat: structuredClone(beatOf(save)), out: await processMain(save, text, resolution) };
}

/** 一个不出卡的完整回合：路由 → 记行动并生效 → 真实自由行动结算 → 真实回包处理。 */
async function turn(save, text, raw) {
  const routed = await intent(save, text, raw);
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  J.armJudgeBeat(save);
  const settled = mods.turn.settleFreeActionTurn(save, routed.freeActionTickets || [], undefined);
  return { routed, settled, beat: structuredClone(beatOf(save)), out: await processMain(save, text) };
}

// ───────────────────────────── A1 · 成了事的票摘得宽，不能替另一张没成事的票领分 ─────────────────────────────

test('A1 签卡例：成功的传功票摘成「为凝羽传功，再把玉佩送给段强」，没执行的赠礼票「玉佩送给段强」——王哲只引赠礼那一段不得 0→5；引传功照给', async () => {
  const tickets = [castTicket('为凝羽传功，再把玉佩送给段强'), giftTicket('玉佩送给段强', null, DUAN_QIANG)];
  const done = await judgedTurn(CAST_TEXT, 'success', tickets, '玉佩送给段强');
  assert.deepEqual(ticketRows(done.beat), [['cast.transfer_qi', NING_YU, null, '为凝羽传功，再把玉佩送给段强', false], ['give.gift', DUAN_QIANG, null, '玉佩送给段强', true]], '前提：账上两张票，赠礼没执行');
  assert.equal(done.settled.givenFacts.length, 0, '前提：赠礼 0 条');
  assert.deepEqual([favorOf(done.out, NING_YU), favorOf(done.out, DUAN_QIANG)], [63, 0], '前提：传功成了，段强没收到玉佩');
  assert.equal(favorOf(done.out, WANG_ZHE), 0, 'r6 复现：原来 0→5');
  assert.equal(J.affinityJudgeStats(done.out).action_failed, 1);
  // 成功的传功不被误伤；传功没成时两种引用都不结
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', tickets, '为凝羽传功')).out, WANG_ZHE), 5, '引成功的传功照给');
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'failure', tickets, '为凝羽传功')).out, WANG_ZHE), 0);
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'failure', tickets, '玉佩送给段强')).out, WANG_ZHE), 0);
});

test('A1 反向对照：传功票「为凝羽传功」成功、没执行的赠礼票摘成「为凝羽传功，再把玉佩送给段强」——王哲引传功仍 +5，引赠礼为 0（相交的引用不一律拒）', async () => {
  const tickets = [castTicket('为凝羽传功'), giftTicket('为凝羽传功，再把玉佩送给段强', null, DUAN_QIANG)];
  const cast = await judgedTurn(CAST_TEXT, 'success', tickets, '为凝羽传功');
  assert.deepEqual(ticketRows(cast.beat).map(row => [row[0], row[4]]), [['cast.transfer_qi', false], ['give.gift', true]]);
  assert.equal(favorOf(cast.out, WANG_ZHE), 5, '引成功的传功照给');
  const gift = await judgedTurn(CAST_TEXT, 'success', tickets, '玉佩送给段强');
  assert.deepEqual([favorOf(gift.out, WANG_ZHE), favorOf(gift.out, DUAN_QIANG), gift.settled.givenFacts.length], [0, 0, 0], '引没执行的赠礼不给');
});

test('A1 无卡金钗送成例：成功票「金钗送给凝羽，再把玉佩送给凝羽」盖住没执行的「，再把玉佩送给凝羽」——段强只引「玉佩送给凝羽」不得 0→5；引送成的金钗照给', async () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
  const tickets = [giftTicket('金钗送给凝羽，再把玉佩送给凝羽', GIFT), giftTicket('，再把玉佩送给凝羽')];
  const owned = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: { [GIFT]: itemEntry(GIFT) } });
  const done = await turn(owned(), text, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets }));
  assert.deepEqual(ticketRows(done.beat), [['give.gift', NING_YU, GIFT, '金钗送给凝羽，再把玉佩送给凝羽', false], ['give.gift', NING_YU, null, '，再把玉佩送给凝羽', true]], '前提：账上两张票，物品号分别是金钗和空');
  assert.equal(done.settled.givenFacts.length, 1, '前提：只有一次 give');
  assert.equal(favorOf(done.out, NING_YU), 33);
  assert.equal(favorOf(done.out, DUAN_QIANG), 0, 'r6 复现：原来 0→5');
  assert.equal(favorOf((await turn(owned(), text, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets }))).out, DUAN_QIANG), 5, '金钗送成了，照给');
  assert.equal(favorOf((await turn(owned(), text, reply([impact(DUAN_QIANG, 2, '夸凝羽剑法好')], { tickets }))).out, DUAN_QIANG), 5, '独立说出口的夸奖照结');
});

test('A1 路由拒绝回归：赠礼在路由阶段已拒（物品号不存在／对象不在场），成功的传功票摘得再宽，王哲引那段赠礼也是 0（父提交 0，上一提交 5）', async () => {
  // 段强在场，物品号 test.item.not_owned 不在背包
  const noItem = [castTicket('为凝羽传功，再把玉佩送给段强'), giftTicket('玉佩送给段强', NOT_OWNED, DUAN_QIANG)];
  const a = await judgedTurn(CAST_TEXT, 'success', noItem, '玉佩送给段强');
  assert.deepEqual(a.routed.freeActionTickets.map(t => `${t.actionClass}.${t.variant}`), ['cast.transfer_qi'], '前提：赠礼票没过路由');
  assert.deepEqual(a.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: DUAN_QIANG, itemId: NOT_OWNED, evidence: '玉佩送给段强' }]);
  assert.equal(a.routed.freeActionRefusals.length, 1, '前提：有本地拒绝事实');
  assert.deepEqual([favorOf(a.out, NING_YU), favorOf(a.out, DUAN_QIANG), a.settled.givenFacts.length], [63, 0, 0]);
  assert.equal(favorOf(a.out, WANG_ZHE), 0);
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', noItem, '为凝羽传功')).out, WANG_ZHE), 5, '成功的传功照给');
  // 同句把段强换成不在场的谢艺，物品号 null
  const text = '我为凝羽传功，再把玉佩送给谢艺，王哲在旁看着';
  const absent = [castTicket('为凝羽传功，再把玉佩送给谢艺'), giftTicket('玉佩送给谢艺', null, XIE_YI)];
  const b = await judgedTurn(text, 'success', absent, '玉佩送给谢艺');
  assert.deepEqual(b.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: XIE_YI, itemId: null, evidence: '玉佩送给谢艺' }], '前提：谢艺不在场，赠礼票没过路由');
  assert.deepEqual([favorOf(b.out, NING_YU), b.settled.givenFacts.length], [63, 0]);
  assert.equal(favorOf(b.out, WANG_ZHE), 0);
  assert.equal(favorOf((await judgedTurn(text, 'success', absent, '为凝羽传功')).out, WANG_ZHE), 5, '成功的传功照给');
});

// ───────────────────────────── A2 · 两张缺物票（物品号都是空）不按证据包含合并 ─────────────────────────────

test('A2 金钗、玉佩都缺物：第二票摘成「把金钗送给凝羽，再把玉佩送给凝羽」盖住第一票「金钗送给凝羽，再」也不并掉——段强凭没送出的玉佩不得 0→5', async () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
  const wide = '把金钗送给凝羽，再把玉佩送给凝羽';
  const tickets = [giftTicket('金钗送给凝羽，再'), giftTicket(wide)];
  const fresh = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const done = await turn(fresh(), text, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets }));
  assert.deepEqual(done.routed.freeActionTickets.map(t => t.evidence), ['金钗送给凝羽，再'], '前提：留下先报的金钗票');
  assert.deepEqual(done.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: null, evidence: wide }], '被挤掉的那张逐票留着（r6 复现：原来被并掉，玉佩的证据丢了）');
  assert.deepEqual(ticketRows(done.beat).map(row => [row[3], row[4]]), [['金钗送给凝羽，再', true], [wide, true]], '两张都没成事');
  assert.deepEqual([done.settled.refusedFacts.length, done.settled.givenFacts.length], [1, 0], '前提：金钗缺物被拒，赠礼 0 条');
  assert.deepEqual([favorOf(done.out, NING_YU), favorOf(done.out, DUAN_QIANG)], [0, 0], 'r6 复现：原来段强 0→5');
  // 同一句里独立说出口的夸奖照结；负向照结
  assert.equal(favorOf((await turn(fresh(), text, reply([impact(DUAN_QIANG, 2, '夸凝羽剑法好')], { tickets }))).out, DUAN_QIANG), 5);
  assert.equal(favorOf((await turn(fresh(), text, reply([impact(DUAN_QIANG, -1, '玉佩送给凝羽')], { tickets }))).out, DUAN_QIANG), -2);
});

test('A2 对照：真正的重复识别（同一件背包里的金钗报了两遍）只结一笔、不多记没成事的票；不用物品的动作照旧按证据包含认重复', async () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
  const tickets = [giftTicket('金钗送给凝羽', GIFT), giftTicket('把金钗送给凝羽', GIFT)];
  const owned = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: { [GIFT]: itemEntry(GIFT) } });
  const done = await turn(owned(), text, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets }));
  assert.deepEqual([done.routed.freeActionTickets.length, done.routed.freeActionUnexecuted], [1, undefined], '只留一票，没有额外的没成事票');
  assert.deepEqual(ticketRows(done.beat), [['give.gift', NING_YU, GIFT, '金钗送给凝羽', false]]);
  assert.equal(done.settled.givenFacts.length, 1);
  assert.deepEqual(mods.state.readFreeActionState(done.out).log.filter(row => row.targetId === NING_YU && row.delta).map(row => row.actionClass), ['give'], '凝羽只结一笔');
  assert.deepEqual([favorOf(done.out, NING_YU), favorOf(done.out, DUAN_QIANG)], [33, 5], '金钗送成了，段强引它照给');
  // 判定函数：物品号相同且非空才认同一件；两张都空（缺物）不认；不用物品的变体（传功）物品号恒为空，照旧
  const fact = (evidence, over = {}) => ({ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: null, evidence, ...over });
  const same = (a, b) => mods.ticket.sameTicketAction(text, a, b);
  assert.equal(same(fact('金钗送给凝羽', { itemId: GIFT }), fact('把金钗送给凝羽', { itemId: GIFT })), true);
  assert.equal(same(fact('金钗送给凝羽'), fact('把金钗送给凝羽')), false, '两张都缺物：认不出是不是同一件');
  assert.equal(same(fact('金钗送给凝羽，再'), fact('把金钗送给凝羽，再把玉佩送给凝羽')), false);
  const cast = evidence => ({ actionClass: 'cast', variant: 'transfer_qi', targetId: NING_YU, itemId: null, evidence });
  assert.equal(mods.ticket.sameTicketAction('我为凝羽传功', cast('凝羽传功'), cast('为凝羽传功')), true);
});

// ───────────────────────────── A3 · 已拒票的证据不截短 ─────────────────────────────

test('A3 超长拒票证据留完整片段：39 字的赠礼证据缺物被拒，段强只引末尾的「玉佩送给凝羽」仍是 0（父提交 0，上一提交 5）；独立言语照结', async () => {
  const text = '我从几年前离开故乡时母亲亲手缝好一直贴身收藏的那个小锦囊里取出一枚玉佩送给凝羽，段强在旁看着';
  const long = text.split('，')[0];
  assert.equal([...long].length, 39, '前提：证据超过提示要求的 30 字');
  const fresh = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const run = (evidence, cited, tier = 2) => turn(fresh(), text, reply([impact(DUAN_QIANG, tier, cited)], { tickets: [giftTicket(evidence, NOT_OWNED)] }));
  const done = await run(long, '玉佩送给凝羽');
  assert.equal(done.routed.freeActionTickets, undefined, '前提：赠礼票没过路由');
  assert.deepEqual(done.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: NOT_OWNED, evidence: long }], '拒票证据是已核对的完整片段，不截到 30 字');
  assert.equal(done.routed.freeActionRefusals.length, 1, '前提：本地明确报缺物');
  assert.deepEqual(ticketRows(done.beat), [['give.gift', NING_YU, NOT_OWNED, long, true]]);
  assert.deepEqual([done.settled.givenFacts.length, favorOf(done.out, NING_YU)], [0, 0], '没送礼：凝羽不加分');
  assert.equal(favorOf(done.out, DUAN_QIANG), 0, 'r6 复现：原来 0→5');
  assert.equal(J.affinityJudgeStats(done.out).action_failed, 1);
  // 短证据对照
  assert.equal(favorOf((await run('玉佩送给凝羽', '玉佩送给凝羽')).out, DUAN_QIANG), 0);
  // 独立说出口的话照结（依据不落在拒票上）；负向照结
  assert.equal(favorOf((await run(long, '段强在旁看着')).out, DUAN_QIANG), 5);
  assert.equal(favorOf((await run(long, '玉佩送给凝羽', -1)).out, DUAN_QIANG), -2);
});

test('A3 短证据对照：原话「我把玉佩送给凝羽，段强在旁看着」缺物被拒，段强引「玉佩送给凝羽」为 0，引独立的话照结', async () => {
  const text = '我把玉佩送给凝羽，段强在旁看着';
  const fresh = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
  const run = cited => turn(fresh(), text, reply([impact(DUAN_QIANG, 2, cited)], { tickets: [giftTicket('我把玉佩送给凝羽', NOT_OWNED)] }));
  const done = await run('玉佩送给凝羽');
  assert.deepEqual(done.routed.freeActionUnexecuted.map(t => t.evidence), ['我把玉佩送给凝羽']);
  assert.deepEqual([favorOf(done.out, NING_YU), favorOf(done.out, DUAN_QIANG), done.settled.givenFacts.length], [0, 0, 0]);
  assert.equal(favorOf((await run('段强在旁看着')).out, DUAN_QIANG), 5);
});
