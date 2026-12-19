// 在队账 T7（身份账补充设计稿 2026-10-26 §3 / §3.8；总策划已审 Q4）：party.<characterId> 以显式在队账为准——
// 开局关在队名单 → 按编年史完成顺序应用离队/入队（whenReceiptId 区分玩家选择，同一事件先离后入）→ 去掉场景账里记为死亡的人（不读 departedCast）。
// 不加存档字段；启发式同行名单不参与。规则均为测试夹具（setPlayerLedgerRulesForTest / 显式入参），仓库规则表首版为空。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

// 顺序加载，保证规则表夹具与 ledgerConditions 看到同一份 playerLedgerRules.ts
const loaded = (async () => {
  const rules = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
  const party = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
  const ledger = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
  const absence = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
  const swap = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
  const store = await loadTs('../src/modules/diagnostics/store.ts');
  return { rules, party, ledger, absence, store, swap };
})();

const NING_YU = 'liuchao.character.ning_yu';
const XIAO = 'liuchao.character.xiao_yao_yi';
const XIAO_ZI = 'liuchao.character.xiao_zi';
const WU_ER = 'liuchao.character.wu_er_lang';
const YUN = 'liuchao.character.yun_cang_feng';
const XIE_YI = 'liuchao.character.xie_yi';
const ALLY = 'test.character.ally';
const OTHER = 'test.character.other';
const PROLOGUE = 'lcq.stage_01';
const LATER = 'lcq.stage_03';
const table = (patch = {}) => ({ version: 1, identityGrants: [], identityRevokes: [], lineOutcomes: [], itemGroups: [], partyJoins: [], partyLeaves: [], partyOpenings: [], ...patch });
const entry = (stageId, eventId, sequence) => ({ id: `chronicle.${stageId}.${eventId}`, type: 'event', stageId, title: '', sequence });
/** 编年史按给定顺序完成 doneIds；夹具事件挂进本关 events，orderedDoneEventIds 才认 */
const runtimeOf = ({ stageId = PROLOGUE, doneIds = [], eventIds = doneIds, receipts = [], departedCast, dead, modId = stageId } = {}) => ({
  modId,
  events: eventIds.map(id => ({ id })),
  chronicle: doneIds.map((id, i) => entry(stageId, id, i + 1)),
  completedEventIds: [],
  pathReceipts: Object.fromEntries(receipts.map(receiptId => [receiptId, { receiptId }])),
  ...(departedCast ? { departedCast } : {}),
  ...(dead ? { sceneLedger: { actors: Object.fromEntries(dead.map(id => [id, { status: 'dead' }])) } } : {}),
  flags: {},
});
const inParty = (characterId) => ({ path: `party.${characterId}`, operator: 'eq', value: true });

async function withRules(rulesTable, fn) {
  const { rules } = await loaded;
  rules.setPlayerLedgerRulesForTest(rulesTable);
  try { return await fn(); } finally { rules.setPlayerLedgerRulesForTest(undefined); }
}

test('仓库规则表：凝羽、小紫、萧遥逸按现有时点入队离队（总策划 2026-11-28 06:44 代定；凝羽入队按 11-29 20:59 更正从五原初见苏妲己起），开局名单仍为空', async () => {
  const { rules, party } = await loaded;
  const repo = rules.playerLedgerRules();
  assert.deepEqual(repo.partyJoins, [
    { eventId: 'lcq.event.s02_06', characterId: NING_YU },
    { eventId: 'lcq.event.xieyi_entrustment', characterId: XIAO_ZI },
    { eventId: 'lcq.event.s12_10_rescue_xiao', characterId: XIAO },
    { eventId: 'lcq.event.wuerlang_joins', characterId: WU_ER, plotForced: true },
    { eventId: 'lcq.event.rainforest_black_shoal', characterId: YUN, plotForced: true },
    { eventId: 'lcq.event.rainforest_black_shoal', characterId: XIE_YI, plotForced: true },
    // 凝羽山村接回（剧情策划 2026-11-30 核定）：小瀛洲关、太泉圣果关各挂一拍，接过一次另一拍不再出。
    { eventId: 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return', characterId: NING_YU },
    { eventId: 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return', characterId: NING_YU },
    // 用户 2026-12-01 09:38：宋线已救萧遥逸时进太泉强制带他。
    { eventId: 'lyl.event.taiquan_sacred_fruit_06', characterId: XIAO, plotForced: true, whenDoneEventId: 'lcq.event.s12_10_rescue_xiao', onlyInStageIds: ['lyl.taiquan_sacred_fruit', 'lyl.taiquan_core_conflict', 'lyl.taiquan_afterfall'] },
  ]);
  assert.deepEqual(repo.partyLeaves, [
    // PR-05：凝羽已被山村接回（两拍任一在此前完成）时，解蛊确认不再移出她。
    { eventId: 'lcq.event.shanghou_cures_ice_gu', characterId: NING_YU, unlessDoneEventIds: ['lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return', 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return'] },
    { eventId: 'lcq.event.xieyi_entrustment', characterId: XIE_YI },
    { eventId: 'lcq.event.s05b_wuer_suli_depart', characterId: WU_ER },
    { eventId: 'lcq.event.s05b_wuer_suli_depart', characterId: YUN },
    // 出阵后离队：默认路线不经过「传送离阵」，读出阵后第一拍「下首阳，赴舞都」；两处都挂。
    { eventId: 'lyl.event.han_shouyang_gaoyanei', characterId: XIAO },
    { eventId: 'lyl.event.taiquan_portal_exit', characterId: XIAO },
    // 唐线渭水被掳（剧情策划 2026-12-01 11:15 核定起点）；归队拍待补。
    { eventId: 'lyg.event.buddhist_conspiracy_02_beat', characterId: XIAO_ZI },
  ]);
  assert.deepEqual(repo.partyOpenings, []);
  const roster = doneIds => [...party.partyRoster(runtimeOf({ doneIds }))];
  assert.deepEqual(roster(['lcq.event.s02_05']), []);
  assert.deepEqual(roster(['lcq.event.s02_06']), [NING_YU]);
  assert.deepEqual(roster(['lcq.event.s02_06', 'lcq.event.xieyi_entrustment']), [NING_YU, XIAO_ZI]);
  assert.deepEqual(roster(['lcq.event.s02_06', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu']), [XIAO_ZI], '凝羽留村疗伤后不在队');
  assert.deepEqual(roster(['lcq.event.s02_06', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu', 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return']), [XIAO_ZI, NING_YU], '去山村接回后重新在队');
  assert.deepEqual(roster(['lcq.event.s02_06', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu', 'lcq.event.s12_10_rescue_xiao']), [XIAO_ZI, XIAO]);
  // 南荒剧情强制同行三人（剧情策划 2026-11-30 01:40 拍点）：武二郎伏虎入队，云苍峰、谢艺黑石滩渡河入队；谢艺托付当场离队，武二郎、云苍峰林子分手离队。
  const nanhuang = ['lcq.event.s02_06', 'lcq.event.wuerlang_joins', 'lcq.event.rainforest_black_shoal', 'lcq.event.xieyi_entrustment', 'lcq.event.s05b_wuer_suli_depart'];
  assert.deepEqual(roster(nanhuang.slice(0, 2)), [NING_YU, WU_ER]);
  assert.deepEqual(roster(nanhuang.slice(0, 3)), [NING_YU, WU_ER, YUN, XIE_YI], '三人不占名额');
  assert.deepEqual(roster(nanhuang.slice(0, 4)), [NING_YU, WU_ER, YUN, XIAO_ZI], '谢艺托付当场离队，小紫同拍入队');
  assert.deepEqual(roster(nanhuang), [NING_YU, XIAO_ZI]);
  assert.deepEqual(roster(['lcq.event.s12_10_rescue_xiao']), [XIAO], '从中途开局、没走南荒：只有救下的萧遥逸');
});

test('队伍上限 story.party.maxSize＝3：队满后入队的排候补读成不在队，有人离队或离场后按入队先后补上', async () => {
  const { party, ledger } = await loaded;
  const numbers = await loadTs('../src/modules/sceneModule/numbers.ts');
  assert.equal(numbers.GAME_NUMBERS.story.party.maxSize, 3);
  const [A, B, C, D, E] = ['a', 'b', 'c', 'd', 'e'].map(n => `test.character.${n}`);
  const join = (n, characterId) => ({ eventId: `test.event.join_${n}`, characterId });
  const rulesTable = table({
    partyJoins: [join('a', A), join('b', B), join('c', C), join('d', D), join('e', E)],
    partyLeaves: [{ eventId: 'test.event.leave_b', characterId: B }, { eventId: 'test.event.leave_d', characterId: D }],
  });
  const roster = (doneIds, extra = {}) => [...party.partyRoster(runtimeOf({ doneIds, ...extra }), rulesTable)];
  const joins = ['a', 'b', 'c', 'd', 'e'].map(n => `test.event.join_${n}`);
  assert.deepEqual(roster(joins.slice(0, 3)), [A, B, C]);
  assert.deepEqual(roster(joins), [A, B, C], '第 4、5 人排候补');
  assert.deepEqual(roster([...joins, 'test.event.leave_b']), [A, C, D], '空出一位，先入队的候补补上');
  assert.deepEqual(roster([...joins, 'test.event.leave_d']), [A, B, C], '候补自己离队，不占位');
  assert.deepEqual(roster([...joins, 'test.event.leave_d', 'test.event.leave_b']), [A, C, E]);
  assert.deepEqual(roster(joins, { dead: [A, D] }), [B, C, E], '死亡的在队者空出位置，死亡的候补不补');
  await withRules(rulesTable, () => {
    const runtime = runtimeOf({ doneIds: joins });
    assert.equal(ledger.evaluateLedgerCondition(inParty(C), runtime), true);
    assert.equal(ledger.evaluateLedgerCondition(inParty(D), runtime), false, '候补读成不在队');
  });
});

test('剧情强制同行 plotForced：不占上限、不排候补，离队和死亡照常去掉', async () => {
  const { party } = await loaded;
  const [A, B, C, D, F, G] = ['a', 'b', 'c', 'd', 'f', 'g'].map(n => `test.character.${n}`);
  const join = (n, characterId, extra = {}) => ({ eventId: `test.event.join_${n}`, characterId, ...extra });
  const rulesTable = table({
    partyJoins: [join('a', A), join('b', B), join('f', F, { plotForced: true }), join('c', C), join('g', G, { plotForced: true }), join('d', D), join('d_forced', D, { plotForced: true })],
    partyLeaves: [{ eventId: 'test.event.leave_f', characterId: F }, { eventId: 'test.event.leave_a', characterId: A }],
  });
  const roster = (doneIds, extra = {}) => [...party.partyRoster(runtimeOf({ doneIds, ...extra }), rulesTable)];
  const joins = ['a', 'b', 'f', 'c', 'g', 'd'].map(n => `test.event.join_${n}`);
  assert.deepEqual(roster(joins.slice(0, 5)), [A, B, F, C, G], '3 个普通同伴 + 2 个剧情强制，都在队');
  assert.deepEqual(roster(joins), [A, B, F, C, G], '第 4 个普通同伴照样排候补');
  assert.deepEqual(roster([...joins, 'test.event.leave_f']), [A, B, C, G], '剧情强制的人离队，不给候补腾位置');
  assert.deepEqual(roster([...joins, 'test.event.leave_a']), [B, F, C, G, D], '普通同伴离队，候补补上');
  assert.deepEqual(roster(joins, { dead: [G] }), [A, B, F, C], '剧情强制的人死亡照常去掉');
  assert.deepEqual(roster([...joins, 'test.event.join_d_forced']), [A, B, F, C, G, D], '候补被剧情强制入队：直接在队');
});

test('whenDoneEventId / unlessDoneEventIds：只看此前（含本事件）已完成的事件', async () => {
  const { party, rules } = await loaded;
  const [A, B] = ['a', 'b'].map(n => `test.character.${n}`);
  const rulesTable = table({
    partyJoins: [
      { eventId: 'test.event.x', characterId: A, whenDoneEventId: 'test.event.pre' },
      { eventId: 'test.event.x', characterId: B, unlessDoneEventIds: ['test.event.met1', 'test.event.met2'] },
    ],
  });
  const roster = doneIds => [...party.partyRoster(runtimeOf({ doneIds }), rulesTable)];
  assert.deepEqual(roster(['test.event.x']), [B]);
  assert.deepEqual(roster(['test.event.pre', 'test.event.x']), [A, B]);
  assert.deepEqual(roster(['test.event.x', 'test.event.pre']), [B], '之后才完成的不算');
  assert.deepEqual(roster(['test.event.met2', 'test.event.x']), []);
  assert.deepEqual(roster(['test.event.x', 'test.event.met1']), [B], '之后才遇见不撤回');
  const errors = rules.validatePlayerLedgerRules(table({ partyJoins: [{ eventId: 'lcq.event.s02_06', characterId: NING_YU, whenDoneEventId: 'nope.event', unlessDoneEventIds: ['nope.event2'], onlyInStageIds: [PROLOGUE] }] }));
  assert.ok(errors.some(e => e.includes('whenDoneEventId 未知')) && errors.some(e => e.includes('unlessDoneEventIds 未知')) && errors.some(e => e.includes('onlyInStageIds 只能写在 plotForced')), errors.join('\n'));
});

test('仓库规则表：萧遥逸股东大会后转剧情强制同行、出阵后离队（用户 2026-12-01 09:38）；夜影关不再让小紫入队（南荒必走，2026-12-17）', async () => {
  const { party } = await loaded;
  const roster = (doneIds, modId = 'lyl.taiquan_sacred_fruit') => [...party.partyRoster(runtimeOf({ doneIds, modId }))];
  const RESCUE = 'lcq.event.s12_10_rescue_xiao', MEET = 'lyl.event.taiquan_sacred_fruit_06', EXIT = 'lyl.event.taiquan_portal_exit', YEYING = 'lcq.event.s10_02_yeying_pass';
  const song = ['lcq.event.s02_06', 'lcq.event.xiaozi_first_appears', 'lcq.event.xieyi_entrustment', YEYING, RESCUE];
  assert.deepEqual(roster(song), [NING_YU, XIAO_ZI, XIAO], '走过南荒：夜影关不重复入队');
  assert.deepEqual(roster([...song, MEET]), [NING_YU, XIAO_ZI, XIAO], '收束后仍随队进太泉');
  assert.deepEqual(roster([...song, MEET], 'lyl.taiquan_core_conflict'), [NING_YU, XIAO_ZI, XIAO], '太泉三关里都在队');
  assert.deepEqual(roster([...song, MEET], 'lyg.qin_xianyang'), [NING_YU, XIAO_ZI], '收束后不进太泉、改去秦线：不跟着');
  assert.deepEqual(roster([...song, MEET, EXIT]), [NING_YU, XIAO_ZI], '出阵后离队');
  assert.deepEqual(roster([...song, MEET, 'lyl.event.han_shouyang_gaoyanei']), [NING_YU, XIAO_ZI], '默认路线：下首阳那一拍起离队');
  assert.deepEqual(roster(['lcq.event.s02_06', YEYING, MEET]), [NING_YU], '没救过萧遥逸：股东大会不把他加进来');
  // 唐线渭水被掳：「小紫失踪」一拍起小紫离队（归队拍待补）
  const tang = [...song, MEET, 'lyl.event.han_shouyang_gaoyanei', 'lyg.event.buddhist_conspiracy_01_beat'];
  assert.deepEqual(roster(tang, 'lyg.buddhist_conspiracy'), [NING_YU, XIAO_ZI], '失踪前在队');
  assert.deepEqual(roster([...tang, 'lyg.event.buddhist_conspiracy_02_beat'], 'lyg.buddhist_conspiracy'), [NING_YU], '「小紫失踪」起离队');
  // 队满时：萧遥逸转成剧情强制后不占名额（夹具规则多加一名普通同伴验证候补补位）
  const { rules } = await loaded;
  const repo = rules.playerLedgerRules();
  const extra = { ...repo, partyJoins: [...repo.partyJoins, { eventId: 'test.event.join_ally', characterId: ALLY }] };
  const withAlly = doneIds => [...party.partyRoster(runtimeOf({ doneIds, modId: 'lyl.taiquan_sacred_fruit' }), extra)];
  assert.deepEqual(withAlly([...song, 'test.event.join_ally']), [NING_YU, XIAO_ZI, XIAO], '宋线里萧遥逸占名额，第 4 人候补');
  assert.deepEqual(withAlly([...song, 'test.event.join_ally', MEET]), [NING_YU, XIAO_ZI, XIAO, ALLY], '收束拍起萧遥逸不占名额，候补补上');
  // 小紫兜底已撤
  assert.deepEqual(roster(['lcq.event.s02_06', 'lcq.event.s10_01_jiangzhou_order']), [NING_YU]);
  assert.deepEqual(roster(['lcq.event.s02_06', YEYING]), [NING_YU]);
});

test('规则表为空时 party.* 恒为 false', async () => {
  const { party, ledger } = await loaded;
  const runtime = runtimeOf({ doneIds: ['test.event.a'] });
  assert.equal(party.partyRoster(runtime).size, 0);
  assert.equal(party.isInParty(runtime, NING_YU), false);
  assert.deepEqual(ledger.resolveLedgerPath(`party.${NING_YU}`, runtime), { handled: true, value: false }, '不在队为 false 不是 undefined');
  assert.equal(ledger.evaluateLedgerCondition(inParty(NING_YU), runtime), false);
  assert.equal(ledger.evaluateLedgerCondition({ path: `party.${NING_YU}`, operator: 'neq', value: true }, runtime), true);
});

test('开局关名单生效且按编年史首条 stageId 取', async () => {
  const { party } = await loaded;
  const rulesTable = table({ partyOpenings: [{ stageId: PROLOGUE, characterIds: [NING_YU] }, { stageId: LATER, characterIds: [ALLY] }] });
  // 从序幕开局：编年史首条在序幕，切到后面的关仍按序幕名单
  const fromPrologue = runtimeOf({ doneIds: ['test.event.a'], modId: LATER });
  fromPrologue.chronicle.push(entry(LATER, 'test.event.b', 9));
  fromPrologue.events.push({ id: 'test.event.b' });
  assert.equal(party.partyOpeningStage(fromPrologue), PROLOGUE);
  assert.deepEqual([...party.partyRoster(fromPrologue, rulesTable)], [NING_YU]);
  // 编年史乱序存放也取 sequence 最小那条
  fromPrologue.chronicle.reverse();
  assert.equal(party.partyOpeningStage(fromPrologue), PROLOGUE);
  // 试玩入口从后面的关开局：首条在该关
  const fromLater = runtimeOf({ stageId: LATER, doneIds: ['test.event.b'] });
  assert.deepEqual([...party.partyRoster(fromLater, rulesTable)], [ALLY]);
  // 还没有编年史：取当前 modId
  assert.equal(party.partyOpeningStage(runtimeOf({ stageId: LATER })), LATER);
  assert.deepEqual([...party.partyRoster(runtimeOf({ stageId: LATER }), rulesTable)], [ALLY]);
  // 名单里没有本关：空
  assert.equal(party.partyRoster(runtimeOf({ stageId: 'lcq.stage_02' }), rulesTable).size, 0);
});

test('入队/离队按完成顺序，同事件先离后入', async t => {
  const { party, swap } = await loaded;
  t.after(() => swap.setPartySwapRulesForTest());
  const rulesTable = table({
    partyJoins: [{ eventId: 'test.event.join', characterId: ALLY }, { eventId: 'test.event.swap', characterId: ALLY }],
    partyLeaves: [{ eventId: 'test.event.leave', characterId: ALLY }, { eventId: 'test.event.swap', characterId: ALLY }],
  });
  const roster = (doneIds) => [...party.partyRoster(runtimeOf({ doneIds }), rulesTable)];
  assert.deepEqual(roster(['test.event.join']), [ALLY]);
  assert.deepEqual(roster(['test.event.join', 'test.event.leave']), []);
  // 新换人规则总开关已打开（用户 2026-12-19 定）：离队的人再遇入队拍直接入队（PR #281）；PR-01 的「不加回」只在总开关关闭时成立。
  assert.deepEqual(roster(['test.event.leave', 'test.event.join']), [ALLY], '总开关打开：后来的入队拍直接入队');
  swap.setPartySwapRulesForTest({ ...swap.partySwapRules(), enabled: false });
  assert.deepEqual(roster(['test.event.leave', 'test.event.join']), [], 'PR-01（总开关关闭）：离队在前、后来的入队不再把人加回（白名单除外）');
  swap.setPartySwapRulesForTest();
  assert.deepEqual(roster(['test.event.join', 'test.event.leave', 'test.event.swap']), [ALLY], '同一事件既离又入：先离后入，结果在队');
  // 本关 completedEventIds 里编年史尚未落账的同回合空档也算（orderedDoneEventIds 口径）
  const pending = runtimeOf({ doneIds: ['test.event.join'], eventIds: ['test.event.join', 'test.event.leave'] });
  pending.completedEventIds = ['test.event.leave'];
  assert.equal(party.partyRoster(pending, rulesTable).has(ALLY), false);
});

test('whenReceiptId 不满足时离队规则不生效（选留队）', async () => {
  const { party } = await loaded;
  const LEAVE = 'rcpt.test.ally.leave';
  const rulesTable = table({
    partyOpenings: [{ stageId: PROLOGUE, characterIds: [ALLY] }],
    partyLeaves: [{ eventId: 'test.event.parting', characterId: ALLY, whenReceiptId: LEAVE }],
  });
  assert.equal(party.partyRoster(runtimeOf({ doneIds: ['test.event.parting'] }), rulesTable).has(ALLY), true, '没有离队回执＝选了留队');
  assert.equal(party.partyRoster(runtimeOf({ doneIds: ['test.event.parting'], receipts: ['rcpt.test.ally.stay'] }), rulesTable).has(ALLY), true, '别的回执不算');
  assert.equal(party.partyRoster(runtimeOf({ doneIds: ['test.event.parting'], receipts: [LEAVE] }), rulesTable).has(ALLY), false, '走了离队路径');
  assert.equal(party.partyRoster(runtimeOf({ doneIds: [], receipts: [LEAVE] }), rulesTable).has(ALLY), true, '事件没完成时回执不单独生效');
});

test('场景账里记为死亡的角色不在队；只在 departedCast 里（暂时不在场）的仍在队', async () => {
  const { party } = await loaded;
  const rulesTable = table({ partyOpenings: [{ stageId: PROLOGUE, characterIds: [ALLY, OTHER] }], partyJoins: [{ eventId: 'test.event.join', characterId: NING_YU }] });
  const runtime = runtimeOf({ doneIds: ['test.event.join'], dead: [ALLY, NING_YU] });
  assert.deepEqual([...party.partyRoster(runtime, rulesTable)], [OTHER], '死亡后入队规则也救不回');
  const away = runtimeOf({ doneIds: ['test.event.join'], departedCast: [ALLY, { id: NING_YU }] });
  assert.deepEqual([...party.partyRoster(away, rulesTable)], [ALLY, OTHER, NING_YU], 'departedCast 混着暂时不在场的人，不拿它剔人');
});

test('七线全排列下最终在队情况：离队后不再被后来的入队加回（PR-01，总开关关闭的旧规则）', async t => {
  const { party, swap } = await loaded;
  t.after(() => swap.setPartySwapRulesForTest());
  swap.setPartySwapRulesForTest({ ...swap.partySwapRules(), enabled: false });
  // 七条线各一个夹具事件：三条入队、三条离队、一条与此人无关（只动 OTHER）
  const lines = ['nanhuang', 'jin', 'song', 'han', 'tang', 'qin', 'taiquan'];
  const eventOf = line => `test.event.${line}`;
  const join = new Set(['nanhuang', 'song', 'tang']);
  const leave = new Set(['jin', 'han', 'qin']);
  const rulesTable = table({
    partyOpenings: [{ stageId: PROLOGUE, characterIds: [OTHER] }],
    partyJoins: [...join].map(line => ({ eventId: eventOf(line), characterId: ALLY })),
    partyLeaves: [...[...leave].map(line => ({ eventId: eventOf(line), characterId: ALLY })), { eventId: eventOf('taiquan'), characterId: OTHER }],
  });
  const permute = (rest, prefix = []) => rest.length ? rest.flatMap((x, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...prefix, x])) : [prefix];
  const orders = permute(lines);
  assert.equal(orders.length, 5040);
  for (const order of orders) {
    const roster = party.partyRoster(runtimeOf({ doneIds: order.map(eventOf) }), rulesTable);
    const lastJoin = [...order].reverse().find(line => join.has(line));
    // PR-01：只要发生过离队，入队就不能把他加回；没离队过时，入队过即在队。
    assert.equal(roster.has(ALLY), lastJoin !== undefined && !order.some(line => leave.has(line)), order.join('>'));
    assert.equal(roster.has(OTHER), false, '太泉离队事件不论先后都生效');
  }
});

test('凝羽夹具：没走南荒一直在队；选离队后不在队；接回后在队', async () => {
  const { ledger } = await loaded;
  // 夹具 id 只在测试里（§3.2：不进仓库规则表）；接回事件的激活门槛（deadline.* eq due）属 T8
  const PARTING = 'test.event.nanhuang_parting';
  const RETURN = 'test.event.shancun_return';
  const LEAVE = 'rcpt.test.ningyu.leave';
  const rulesTable = table({
    partyOpenings: [{ stageId: PROLOGUE, characterIds: [NING_YU] }],
    partyLeaves: [{ eventId: PARTING, characterId: NING_YU, whenReceiptId: LEAVE }],
    partyJoins: [{ eventId: RETURN, characterId: NING_YU }],
  });
  // PR-01：接回归队走白名单（仓库白名单是凝羽山村接回两拍；这里换成夹具接回事件）。
  const { absence } = await loaded;
  absence.setPartyAbsenceRulesForTest({ version: 1, partyRejoinAllowlist: [{ eventId: RETURN, characterId: NING_YU }] });
  await withRules(rulesTable, () => {
    const check = runtime => ledger.evaluateLedgerCondition(inParty(NING_YU), runtime);
    const others = ['test.event.jin_a', 'test.event.song_a'];
    assert.equal(check(runtimeOf({ doneIds: others })), true, '没走南荒：开局在队一直在队');
    assert.equal(check(runtimeOf({ doneIds: [...others, PARTING] })), true, '到离队点选留队');
    assert.equal(check(runtimeOf({ doneIds: [PARTING, ...others], receipts: [LEAVE] })), false, '选离队后不在队');
    assert.equal(check(runtimeOf({ doneIds: [PARTING, ...others, RETURN], receipts: [LEAVE] })), true, '接回后在队');
    assert.equal(check(runtimeOf({ stageId: LATER, doneIds: others })), false, '从别的关开局，凝羽不在开局名单');
  });
  absence.setPartyAbsenceRulesForTest(undefined);
});

test('推导抛错时按不在队并记 SAV-026 一次', async () => {
  const { party, ledger, store } = await loaded;
  const rulesTable = table({ partyOpenings: [{ stageId: PROLOGUE, characterIds: [ALLY] }] });
  const broken = { ...runtimeOf(), chronicle: { not: 'an array' } };
  const logged = () => store.logStore.recent(200).filter(e => e.code === 'LCQ-SAV-026' && e.detail?.reason === 'derive_failed');
  const warn = console.warn; const error = console.error;
  console.warn = () => {}; console.error = () => {};
  try {
    const before = logged().length;
    assert.equal(party.partyRoster(broken, rulesTable).size, 0);
    await withRules(rulesTable, () => {
      assert.equal(party.isInParty(broken, ALLY), false);
      assert.equal(ledger.evaluateLedgerCondition(inParty(ALLY), broken), false, '偏保守：按不在队，倾向锁节点');
    });
    assert.equal(logged().length - before, 1, '读取频繁，同一 reason 只记一次');
    assert.equal(logged()[0].module, 'partyLedger');
  } finally {
    console.warn = warn; console.error = error;
  }
});
