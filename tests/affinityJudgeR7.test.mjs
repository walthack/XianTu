// 人物关系方案 PR-B · Codex 交叉复核第 7 轮必改 R7-1 的复现探针：成了事的票与没成事的票只在边缘共用几个字时，
// 旁观者引成功动作那一段照结，引没成事那一段不结。按生产调用顺序走真实入口（同 affinityJudgeR6），全部离线。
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
const solid = text => [...text.replace(/[，。、]/g, '')].length;

const GIFT = 'test.item.gift', NOT_OWNED = 'test.item.not_owned';
const CAST_TEXT = '我先凝神运气再为凝羽传功，再把玉佩送给段强，王哲在旁看着';
const GIFT_EV = '传功，再把玉佩送给段强';

/** 签卡分支的生产顺序（同 affinityJudgeR6）：第 40 章、玩家四阶，凝羽 60、段强和王哲 0。 */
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

// 签卡主例三行：赠礼票固定「传功，再把玉佩送给段强」（没执行），只变传功票的摘录长度。
for (const [castEv, width, label] of [
  ['为凝羽传功', 5, '成功票更窄'],
  ['凝神运气再为凝羽传功', 10, '两票等宽'],
  ['先凝神运气再为凝羽传功', 11, '没成事的票更窄'],
]) {
  test(`R7-1 签卡主例 · 传功票「${castEv}」（${width} 字，${label}）：王哲引「为凝羽传功」+5，引「玉佩送给段强」0`, async () => {
    assert.deepEqual([solid(castEv), solid(GIFT_EV)], [width, 10], '前提：两张票的实字数');
    const tickets = [castTicket(castEv), giftTicket(GIFT_EV, null, DUAN_QIANG)];
    const cast = await judgedTurn(CAST_TEXT, 'success', tickets, '为凝羽传功');
    assert.deepEqual((cast.beat.tickets || []).map(t => [t.ev, t.unmet === true]), [[castEv, false], [GIFT_EV, true]], '前提：账上两张票，赠礼没执行');
    assert.deepEqual([favorOf(cast.out, NING_YU), favorOf(cast.out, DUAN_QIANG), cast.settled.givenFacts.length], [63, 0, 0], '前提：传功成了，赠礼 0 条');
    assert.equal(favorOf(cast.out, WANG_ZHE), 5, '引成功的传功照给（r7 复现：等宽、未成票更窄两行原来是 0）');
    assert.equal(J.affinityJudgeStats(cast.out).action_failed ?? 0, 0);
    const gift = await judgedTurn(CAST_TEXT, 'success', tickets, '玉佩送给段强');
    assert.equal(favorOf(gift.out, WANG_ZHE), 0, '引没执行的赠礼不给');
    assert.equal(J.affinityJudgeStats(gift.out).action_failed, 1);
    // 引成功票全文照给；整段引没成事的赠礼票不给；传功没成时两种引用都不结
    assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', tickets, castEv)).out, WANG_ZHE), 5, '引成功票全文');
    assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', tickets, GIFT_EV)).out, WANG_ZHE), 0, '引没成事的赠礼票全文');
    assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'failure', tickets, '为凝羽传功')).out, WANG_ZHE), 0);
    assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'failure', tickets, '玉佩送给段强')).out, WANG_ZHE), 0);
  });
}

test('R7-1 签卡主例 · 另一句原话「我先凝神运气为凝羽传功，再把玉佩送给段强」同样：引传功 +5，引赠礼 0', async () => {
  const text = '我先凝神运气为凝羽传功，再把玉佩送给段强，王哲在旁看着';
  const tickets = [castTicket('先凝神运气为凝羽传功'), giftTicket(GIFT_EV, null, DUAN_QIANG)];
  assert.equal(favorOf((await judgedTurn(text, 'success', tickets, '为凝羽传功')).out, WANG_ZHE), 5);
  assert.equal(favorOf((await judgedTurn(text, 'success', tickets, '玉佩送给段强')).out, WANG_ZHE), 0);
});

test('R7-1 路由拒绝变体：11 字传功票成功，赠礼票「传功，再把玉佩送给段强」物品号不在背包、路由已拒——王哲引传功 +5，引赠礼 0', async () => {
  const tickets = [castTicket('先凝神运气再为凝羽传功'), giftTicket(GIFT_EV, NOT_OWNED, DUAN_QIANG)];
  const cast = await judgedTurn(CAST_TEXT, 'success', tickets, '为凝羽传功');
  assert.deepEqual(cast.routed.freeActionTickets.map(t => `${t.actionClass}.${t.variant}`), ['cast.transfer_qi'], '前提：赠礼票没过路由');
  assert.deepEqual(cast.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: DUAN_QIANG, itemId: NOT_OWNED, evidence: GIFT_EV }]);
  assert.equal(cast.routed.freeActionRefusals.length, 1, '前提：有本地拒绝事实');
  assert.deepEqual([favorOf(cast.out, NING_YU), favorOf(cast.out, DUAN_QIANG), cast.settled.givenFacts.length], [63, 0, 0]);
  assert.equal(favorOf(cast.out, WANG_ZHE), 5, 'r7 复现：原来 0');
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', tickets, '玉佩送给段强')).out, WANG_ZHE), 0);
});

test('R7-1 无卡同因例：金钗票「先从怀里取出金钗送给凝羽」送成，玉佩票「凝羽，再把玉佩送给凝羽」缺物被挤——段强引金钗／玉佩／夸奖为 5／0／5', async () => {
  const text = '我先从怀里取出金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
  const first = '先从怀里取出金钗送给凝羽', second = '凝羽，再把玉佩送给凝羽';
  const tickets = [giftTicket(first, GIFT), giftTicket(second)];
  const owned = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: { [GIFT]: itemEntry(GIFT) } });
  const run = cited => turn(owned(), text, reply([impact(DUAN_QIANG, 2, cited)], { tickets }));
  const gold = await run('金钗送给凝羽');
  assert.deepEqual((gold.beat.tickets || []).map(t => [t.itemId, t.ev, t.unmet === true]), [[GIFT, first, false], [null, second, true]], '前提：账上两张票，玉佩票没成事');
  assert.deepEqual([gold.settled.givenFacts.length, favorOf(gold.out, NING_YU)], [1, 33], '前提：只有一次 give');
  assert.equal(favorOf(gold.out, DUAN_QIANG), 5, '金钗送成了，照给（r7 复现：原来 0）');
  assert.equal(favorOf((await run('玉佩送给凝羽')).out, DUAN_QIANG), 0, '玉佩没送出');
  assert.equal(favorOf((await run('夸凝羽剑法好')).out, DUAN_QIANG), 5, '独立说出口的夸奖照结');
});

test('R7-1 归属边界：宽成功票整个盖住没成事的票时，引文多带几个只在宽票上的字（「再把玉佩送给段强」）仍归没成事的赠礼；只引两票共用的那几个字按摘得窄的算、一样窄按没成事算', async () => {
  // 宽成功票「为凝羽传功，再把玉佩送给段强」盖住赠礼票「玉佩送给段强」：「再把」只在宽票上，但那一段说的是赠礼
  const text = '我为凝羽传功，再把玉佩送给段强，王哲在旁看着';
  const wide = [castTicket('为凝羽传功，再把玉佩送给段强'), giftTicket('玉佩送给段强', null, DUAN_QIANG)];
  assert.equal(favorOf((await judgedTurn(text, 'success', wide, '再把玉佩送给段强')).out, WANG_ZHE), 0);
  // 只引共用的「传功」：成功票更窄 → 归传功；等宽、没成事的票更窄 → 不给
  const shared = castEv => judgedTurn(CAST_TEXT, 'success', [castTicket(castEv), giftTicket(GIFT_EV, null, DUAN_QIANG)], '传功');
  assert.equal(favorOf((await shared('为凝羽传功')).out, WANG_ZHE), 5);
  assert.equal(favorOf((await shared('凝神运气再为凝羽传功')).out, WANG_ZHE), 0);
  assert.equal(favorOf((await shared('先凝神运气再为凝羽传功')).out, WANG_ZHE), 0);
  // 引文跨到没成事的票独有的字上（「为凝羽传功，再把」）：不给
  assert.equal(favorOf((await judgedTurn(CAST_TEXT, 'success', [castTicket('先凝神运气再为凝羽传功'), giftTicket(GIFT_EV, null, DUAN_QIANG)], '为凝羽传功，再把')).out, WANG_ZHE), 0);
});
