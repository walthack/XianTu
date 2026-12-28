// 人物关系方案 PR-B · Codex 交叉复核第 5 轮必改 A（M3）、必改 B（M4）的复现探针，按生产调用顺序走真实入口：
// 行动识别经真实的 resolveNaturalIntent（假模型回包），自由行动经真实的 issueFreeActionJudgement／settleFreeActionTurn，
// 模型回包一律经真实的 AIBidirectionalSystem.processGmResponse。全部离线。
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
const JE = mods.judgement;

const favorOf = (save, id) => profileOf(save, id).好感度;
const reply = (impacts, extra = {}) => JSON.stringify({ actionId: 'none', certainty: 'high', evidence: '', statusProposals: [], tickets: [], impacts, ...extra });
const impact = (id, tier, ev) => ({ id, tier, ev });
const intent = (save, text, raw) => quiet(() => mods.router.resolveNaturalIntent({ saveData: save, playerText: text, selected: null, generate: async () => raw }));
const roundTrip = save => JSON.parse(JSON.stringify(save));
const gm = (commands, text = '') => ({ text, mid_term_memory: '', tavern_commands: structuredClone(commands), action_options: [] });
const processMain = (save, commands) => quiet(async () => (await AIBidirectionalSystem.processGmResponse(gm(commands, '风过草原。'), save, false, () => false, { userAction: '继续当前活动' })).saveData);
const beatOf = save => runtimeOf(save).affinityJudge.beat;
const giftTicket = (evidence, itemId = null, targetId = NING_YU) => ({ actionClass: 'give', variant: 'gift', targetId, degree: 'normal', performed: 'yes', evidence, itemId });
const castTicket = evidence => ({ actionClass: 'cast', variant: 'transfer_qi', targetId: NING_YU, degree: 'normal', performed: 'yes', evidence, itemId: null });
const unmetOf = record => (record.tickets || []).filter(t => t.unmet).map(t => t.ev);

// ───────────────────────────── 必改 A · M3 不同的票不因证据相交合并 ─────────────────────────────

/**
 * 多票里签第一张判定卡的生产顺序（MainGamePanel）：路由 → 记行动 → 签卡并绑卡 → 存档 JSON 往返 → 确认 → 记结果、生效
 * → 二次执行按回执结算（票列表为空）→ 主回包。第 40 章、玩家四阶，凝羽 60、段强和王哲 0。
 */
async function judgedTurn(outcome, [castEv, giftEv], wangEvidence) {
  const text = '我为凝羽传功，再把玉佩送给段强，王哲在旁看着';
  let save = makeSave({ present: [NING_YU, WANG_ZHE], favor: { [NING_YU]: 60, [WANG_ZHE]: 0, [DUAN_QIANG]: 0 }, chapter: 40, realm: mods.realm.levelName(4) });
  const routed = await intent(save, text, reply([impact(WANG_ZHE, 2, wangEvidence)], { tickets: [castTicket(castEv), giftTicket(giftEv, null, DUAN_QIANG)] }));
  assert.deepEqual(routed.freeActionTickets.map(t => [`${t.actionClass}.${t.variant}`, t.targetId, t.itemId, t.evidence]),
    [['cast.transfer_qi', NING_YU, null, castEv], ['give.gift', DUAN_QIANG, null, giftEv]], '前提：两票均过路由');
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

/** 传功票证据、赠礼票证据：前两组是 r5 已通过的原例（分开取证、只共用逗号），后两组是 r5 复现的实字相交。 */
const CAST_GIFT_EVIDENCE = [
  ['为凝羽传功', '玉佩送给段强'],
  ['为凝羽传功，', '，再把玉佩送给段强'],
  ['为凝羽传功', '传功，再把玉佩送给段强'],
  ['为凝羽传功，再', '再把玉佩送给段强'],
];

for (const pair of CAST_GIFT_EVIDENCE) {
  test(`M3 签卡分支，传功票「${pair[0]}」＋赠礼票「${pair[1]}」：确认成功只结传功，没执行的赠礼逐票留着——王哲只引「玉佩送给段强」不得 0→5；成功的传功照样给分`, async () => {
    const done = await judgedTurn('success', pair, '玉佩送给段强');
    assert.deepEqual(done.beat.tickets.map(t => [t.actionClass, t.variant, t.targetId, t.itemId, t.ev, t.unmet]),
      [['cast', 'transfer_qi', NING_YU, null, pair[0], undefined], ['give', 'gift', DUAN_QIANG, null, pair[1], true]], '逐票留着做的什么、对谁、用什么和执行结果；赠礼没执行');
    assert.equal(done.settled.givenFacts.length, 0, '前提：成功回执只结了传功，赠礼没有执行');
    assert.equal(favorOf(done.out, NING_YU), 63, '传功成了，凝羽由票结');
    assert.equal(favorOf(done.out, DUAN_QIANG), 0, '段强没收到玉佩');
    assert.equal(favorOf(done.out, WANG_ZHE), 0, '没执行的赠礼不给旁人发成功分（r5 复现：后两组原来 0→5）');
    assert.equal(J.affinityJudgeStats(done.out).action_failed, 1);
    // 不能把真实成功的动作误判失败：依据落在做成了的传功上，照结——哪怕赠礼票的证据与它共用了实字
    assert.equal(favorOf((await judgedTurn('success', pair, '为凝羽传功')).out, WANG_ZHE), 5, '成功传功本身照给');
    // 传功掷骰没成：两个依据都不结
    assert.equal(favorOf((await judgedTurn('failure', pair, '为凝羽传功')).out, WANG_ZHE), 0);
    assert.equal(favorOf((await judgedTurn('failure', pair, '玉佩送给段强')).out, WANG_ZHE), 0);
  });
}

/** 一个不出卡的完整回合：路由 → 记行动并生效 → 真实自由行动结算 → 真实回包处理。 */
async function turn(save, text, raw) {
  const routed = await intent(save, text, raw);
  J.noteJudgeBeat(save, routed.affinityJudge, text);
  J.armJudgeBeat(save);
  const settled = mods.turn.settleFreeActionTurn(save, routed.freeActionTickets || [], undefined);
  return { routed, settled, out: await processMain(save, []) };
}

const GIFT = 'test.item.gift';
const GIFT_TEXT = '我把金钗送给凝羽，再把玉佩送给凝羽，又夸凝羽剑法好，段强在旁看着';
/** 金钗票、玉佩票的证据：第一组只共用逗号（r5 已通过的原例），第二组把第一票末尾延长一个「再」（r5 复现）。 */
const GIFT_EVIDENCE = [['金钗送给凝羽，', '，再把玉佩送给凝羽'], ['金钗送给凝羽，再', '，再把玉佩送给凝羽']];

for (const [gold, jade] of GIFT_EVIDENCE) {
  test(`M3 无卡分支，金钗票「${gold}」＋玉佩票「${jade}」：被挤掉的玉佩票是另一件没执行的事——金钗缺物、金钗送成，段强单凭没送的玉佩都不得 0→5`, async () => {
    const tickets = itemId => [giftTicket(gold, itemId), giftTicket(jade)];
    const fresh = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 0, [DUAN_QIANG]: 0 } });
    const owned = () => makeSave({ present: [NING_YU], favor: { [NING_YU]: 30, [DUAN_QIANG]: 0 }, items: { [GIFT]: itemEntry(GIFT) } });
    // 金钗缺物被拒
    const refused = await turn(fresh(), GIFT_TEXT, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets: tickets(null) }));
    assert.deepEqual(refused.routed.freeActionTickets.map(t => t.evidence), [gold], '前提：留下先报的金钗票');
    assert.deepEqual(refused.routed.freeActionUnexecuted, [{ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: null, evidence: jade }], '玉佩票单独记成没成事（r5 复现：共用一个「再」字时原来被并掉）');
    assert.deepEqual(unmetOf(refused.routed.affinityJudge), [jade]);
    assert.deepEqual([refused.settled.refusedFacts.length, refused.settled.givenFacts.length], [1, 0], '前提：金钗票因缺物被拒');
    assert.deepEqual([favorOf(refused.out, NING_YU), favorOf(refused.out, DUAN_QIANG)], [0, 0], '原来段强 0→5');
    // 金钗实际送成、玉佩未送
    const given = await turn(owned(), GIFT_TEXT, reply([impact(DUAN_QIANG, 2, '玉佩送给凝羽')], { tickets: tickets(GIFT) }));
    assert.equal(given.settled.givenFacts.length, 1, '前提：金钗送成了');
    assert.equal(favorOf(given.out, DUAN_QIANG), 0, '原来段强 0→5');
    assert.deepEqual(mods.state.readFreeActionState(given.out).log.filter(row => row.targetId === NING_YU && row.delta).map(row => row.actionClass), ['give'], '凝羽只结金钗那一笔，同人不叠发');
    // 不误伤真实成功的动作：依据落在送成了的金钗上照结；金钗缺物时同一依据不结
    assert.equal(favorOf((await turn(owned(), GIFT_TEXT, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets: tickets(GIFT) }))).out, DUAN_QIANG), 5, '金钗送成了，照给');
    assert.equal(favorOf((await turn(fresh(), GIFT_TEXT, reply([impact(DUAN_QIANG, 2, '金钗送给凝羽')], { tickets: tickets(null) }))).out, DUAN_QIANG), 0);
    // 对照：同一句里独立说出口的夸奖照结；负向照结
    assert.equal(favorOf((await turn(fresh(), GIFT_TEXT, reply([impact(DUAN_QIANG, 2, '夸凝羽剑法好')], { tickets: tickets(null) }))).out, DUAN_QIANG), 5);
    assert.equal(favorOf((await turn(fresh(), GIFT_TEXT, reply([impact(DUAN_QIANG, -1, '玉佩送给凝羽')], { tickets: tickets(null) }))).out, DUAN_QIANG), -2);
  });
}

test('M3 只有确认是同一动作的重复识别才合并：做的什么、对谁、用什么都一样，且证据一张整个落在另一张里；证据只是部分相交、或物品／对象／变体不同的都是两件事', () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽';
  const fact = (evidence, over = {}) => ({ actionClass: 'give', variant: 'gift', targetId: NING_YU, itemId: null, evidence, ...over });
  const same = (a, b) => mods.ticket.sameTicketAction(text, a, b);
  const owned = evidence => fact(evidence, { itemId: GIFT });
  assert.equal(same(owned('金钗送给凝羽'), owned('把金钗送给凝羽')), true, '同一动作重复识别');
  assert.equal(same(owned('金钗送给凝羽，'), owned('把金钗送给凝羽')), true, '多带一个边界标点不影响');
  assert.equal(same(fact('金钗送给凝羽'), fact('把金钗送给凝羽')), false, '两张都缺物（物品号都是空）：认不出是不是同一件（r6 A2）');
  assert.equal(same(fact('金钗送给凝羽，再'), fact('，再把玉佩送给凝羽')), false, '只共用一个「再」字');
  assert.equal(same(fact('金钗送给凝羽'), fact('玉佩送给凝羽')), false);
  assert.equal(same(fact('金钗送给凝羽'), fact('把金钗送给凝羽', { itemId: GIFT })), false, '物品不同');
  assert.equal(same(owned('金钗送给凝羽'), fact('把金钗送给凝羽', { itemId: GIFT, targetId: DUAN_QIANG })), false, '对象不同');
  assert.equal(same(owned('金钗送给凝羽'), fact('把金钗送给凝羽', { itemId: GIFT, variant: 'bribe' })), false, '变体不同');
  // 校验入口：重复识别跟着留下的那张走；另一件事逐票留着
  const save = makeSave({ present: [NING_YU] });
  const dup = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽，', GIFT), giftTicket('把金钗送给凝羽，', GIFT)], text, makeSave({ present: [NING_YU], items: { [GIFT]: itemEntry(GIFT) } }));
  assert.deepEqual([dup.tickets.length, dup.unexecuted], [1, []]);
  const apart = mods.ticket.validateFreeActionTickets([giftTicket('金钗送给凝羽，再'), giftTicket('，再把玉佩送给凝羽')], text, save);
  assert.deepEqual([apart.tickets.length, apart.unexecuted.map(t => t.evidence)], [1, ['，再把玉佩送给凝羽']]);
});

test('M3 实字位置按码点判断（不用正则）：标点、符号只是边界，汉字、字母、数字是实字；重叠判断口径不变', () => {
  const text = '我把金钗送给凝羽，再把玉佩送给凝羽';
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽，', '，再把玉佩送给凝羽'), false);
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽，再', '，再把玉佩送给凝羽'), true);
  assert.equal(mods.ticket.evidenceOverlaps(text, '金钗送给凝羽', '把金钗送给凝羽'), true);
  const marks = '，。、；：！？“”‘’（）《》【】…—·,.;:!?"\'()[]<>-~+=*#@%&';
  assert.equal(mods.ticket.evidencePositions(marks, marks).size, 0, '全是标点符号：没有实字');
  const real = '凝羽ab12々〇';
  assert.equal(mods.ticket.evidencePositions(real, real).size, [...real].length, '汉字、字母、数字都是实字');
  assert.deepEqual([...mods.ticket.evidencePositions('送给凝羽，送给凝羽', '送给凝羽')], [0, 1, 2, 3, 5, 6, 7, 8], '每一处出现都算，标点不算');
});

// ───────────────────────────── 必改 B · M4 「加入＋玩家＋的」只对当下的活动放行 ─────────────────────────────

const START = '被施救者';
const R5_BLOCKED = [
  // r5 复现：宾语换成游戏里常见的组织名词
  '凝羽加入程宗扬的宗门', '凝羽加入程宗扬的帮派', '凝羽加入程宗扬的门派', '凝羽加入程宗扬的势力', '凝羽加入程宗扬的队伍',
  // r3／r4／r5 原例
  '程宗扬收服凝羽', '被程宗扬收服',
  '凝羽曾为吕冀的随从现已效忠程宗扬', '凝羽曾为吕冀的随从，现已效忠程宗扬',
  '凝羽曾是吕冀的随从现为程宗扬的忠仆', '凝羽曾是吕冀的随从，现为程宗扬的忠仆',
  '忠于程宗扬', '凝羽效忠程宗扬', '凝羽认程宗扬为主', '已加入程宗扬势力', '主人', '主子', '主人的忠仆', '归属玩家',
];
const R5_ALLOWED = [
  '吕冀收服凝羽', '凝羽被吕冀收服', '凝羽加入程宗扬的谈话',
  '效忠吕冀', '不忠于程宗扬', '曾效忠程宗扬', '不归属玩家', '未投身程宗扬门下',
];

test('M4 经真实回包处理入口三种写法逐例 set（每例从「被施救者」起）：加入玩家的宗门、帮派、门派、势力照拒，加入谈话放行；r3／r4 原例不变', async () => {
  const run = async (key, value) => {
    const save = makeSave({ present: [NING_YU] });
    profileOf(save, NING_YU).与玩家关系 = START;
    return profileOf(await processMain(save, [{ action: 'set', key, value }]), NING_YU);
  };
  const single = mods.affinity.npcRecordPath(NING_YU, '与玩家关系'), person = single.slice(0, single.lastIndexOf('.'));
  for (const [labels, want] of [[R5_BLOCKED, false], [R5_ALLOWED, true]]) for (const label of labels) {
    const expected = want ? label : START, note = `${want ? '应放行' : '应拒'}：${label}`;
    assert.equal((await run(single, label)).与玩家关系, expected, `单字段 ${note}`);
    const whole = await run(person, { ...profileOf(makeSave({ present: [NING_YU] }), NING_YU), 与玩家关系: label, 当前外貌状态: '神色如常' });
    assert.deepEqual([whole.与玩家关系, whole.当前外貌状态], [expected, '神色如常'], `整人 ${note}`);
    const parent = await run('社交.关系', { [NING_YU]: { ...profileOf(makeSave({ present: [NING_YU] }), NING_YU), 与玩家关系: label, 当前外貌状态: '神色如常' } });
    assert.deepEqual([parent.与玩家关系, parent.当前外貌状态], [expected, '神色如常'], `父容器 ${note}`);
  }
});

test('M4 守卫函数三路同一判定；原样重写与非归属字段保留；「加入＋玩家＋的」按宾语读，拿不准的按归属算', () => {
  const current = { [NING_YU]: START };
  const guard = (key, value) => LADDER.guardRelationTitleWrite({ action: 'set', key, value }, ref => current[ref]);
  const person = `社交.关系["${NING_YU}"]`;
  for (const label of R5_BLOCKED) {
    assert.equal(guard(`${person}.与玩家关系`, label).command, null, `单字段：${label}`);
    assert.deepEqual(guard(person, { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [NING_YU]: { 好感度: 5 } }, `父容器：${label}`);
  }
  for (const label of R5_ALLOWED) {
    assert.notEqual(guard(`${person}.与玩家关系`, label).command, null, `单字段：${label}`);
    assert.deepEqual(guard(person, { 与玩家关系: label, 当前外貌状态: '神色如常' }).command.value, { 与玩家关系: label, 当前外貌状态: '神色如常' }, `整人：${label}`);
    assert.deepEqual(guard('社交.关系', { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }).command.value, { [NING_YU]: { 与玩家关系: label, 好感度: 5 } }, `父容器：${label}`);
  }
  // 原样重写不算新写入；非归属字段里出现同样的字不管
  current[NING_YU] = '凝羽加入程宗扬的宗门';
  assert.notEqual(guard(`${person}.与玩家关系`, '凝羽加入程宗扬的宗门').command, null);
  assert.notEqual(guard(`${person}.当前内心想法`, '凝羽加入程宗扬的帮派').command, null);
  // 宾语语境：当下的活动是参与；组织、或认不出是什么的东西都按加入玩家一方算；否定照常管着谓语
  const A = mods.acquaintance;
  for (const [label, want] of [
    ['加入程宗扬的谈话', false], ['凝羽加入程宗扬的酒局', false],
    ['加入程宗扬的宗门', true], ['加入程宗扬的帮派', true], ['已加入程宗扬的门派', true], ['加入程宗扬的商会', true], ['加入程宗扬的势力', true], ['加入程宗扬的队伍', true],
    ['凝羽没有加入程宗扬的宗门', false], ['凝羽不愿加入程宗扬的帮派', false],
  ]) assert.equal(A.claimsJoinedRelation(label, NING_YU), want, label);
});
