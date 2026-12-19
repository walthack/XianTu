// PR-01：复现用例 repro02_party_order 转正式测试（逻辑通顺性审查 P08、P14、P15、P17）。
// 离队/死亡/失踪后，别的线晚做的入队拍不再把人加回队伍；白名单只放凝羽接回（接回修法在 PR-05）。
// 通用「事件写入 status」：唐线 buddhist_conspiracy_02_beat 写 character.xiao_zi.status=missing；谢艺维持 runtime 原逻辑。
// 用仓库规则表 mod-kit/player-ledger-rules.json 与 mod-kit/party-absence-rules.json。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const PL = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const ABS = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const ID = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const SW = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
// 新换人规则总开关已打开（用户 2026-12-19 定）：入队拍不再问带不带，离队（不是死亡、失踪）的人再遇入队拍直接入队（PR #281）。
// PR-01「离队后晚做的入队拍不加回」只在总开关关闭的旧规则下成立，用 legacy 包起来测。
const legacy = fn => { SW.setPartySwapRulesForTest({ ...SW.partySwapRules(), enabled: false }); try { return fn(); } finally { SW.setPartySwapRulesForTest(); } };
const RULES = (await import('../mod-kit/party-absence-rules.json', { with: { type: 'json' } })).default;

const WU = 'liuchao.character.wu_er_lang', YUN = 'liuchao.character.yun_cang_feng', XIE = 'liuchao.character.xie_yi', ZI = 'liuchao.character.xiao_zi', NY = 'liuchao.character.ning_yu', XIAO = 'liuchao.character.xiao_yao_yi';
const stageOf = id => id.startsWith('lyl.') ? 'lyl.stage' : id.startsWith('lyg.') ? 'lyg.stage' : 'lcq.stage';
const mk = (done, extra = {}) => ({
  modId: 'lcq.stage_01',
  events: [],
  chronicle: done.map((id, i) => ({ id: 'chronicle.' + stageOf(id) + '.' + id, type: 'event', stageId: stageOf(id), title: '', sequence: i + 1 })),
  completedEventIds: [], flags: {}, ...extra,
});
const inParty = (done, who, extra) => PL.isInParty(mk(done, extra), who);

const WUER_JOIN = 'lcq.event.wuerlang_joins', SHOAL = 'lcq.event.rainforest_black_shoal', DEPART = 'lcq.event.s05b_wuer_suli_depart';
const ENTRUST = 'lcq.event.xieyi_entrustment', TANG_KIDNAP = 'lyg.event.buddhist_conspiracy_02_beat', YEYING = 'lcq.event.s10_02_yeying_pass';
const NY_JOIN = 'lcq.event.s02_06', NY_LEAVE = 'lcq.event.shanghou_cures_ice_gu';
const NY_RETURN_SONG = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return', NY_RETURN_TQ = 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return';

test('配置：白名单只放凝羽接回两拍；状态写入只接小紫唐线失踪；挡住入队的状态为 dead/missing/departed', () => {
  assert.deepEqual(RULES.partyRejoinAllowlist.map(r => [r.eventId, r.characterId]), [[NY_RETURN_SONG, NY], [NY_RETURN_TQ, NY]]);
  assert.deepEqual(RULES.characterStatusWrites.map(r => [r.eventId, r.characterId, r.status]), [[TANG_KIDNAP, ZI, 'missing']]);
  assert.deepEqual(RULES.partyStateBlocksJoin, ['dead', 'missing', 'departed']);
});

test('②-1 武二郎：正常顺序离队后不在队；晚做招募不再把他加回', () => {
  assert.equal(inParty([WUER_JOIN, DEPART], WU), false);
  assert.equal(legacy(() => inParty([DEPART, WUER_JOIN], WU)), false);
  assert.equal(inParty([DEPART, WUER_JOIN], WU), true, '总开关打开：晚做的入队拍直接入队');
});

test('②-2 云苍峰：分手后晚做黑石滩不再把他加回', () => {
  assert.equal(inParty([SHOAL, DEPART], YUN), false);
  assert.equal(legacy(() => inParty([DEPART, SHOAL], YUN)), false);
  assert.equal(inParty([DEPART, SHOAL], YUN), true, '总开关打开：晚做的入队拍直接入队');
});

test('②-3 谢艺：托付离队、死亡后晚做黑石滩不再把他加回（flags 记 dead，或场景账记 dead）', () => {
  assert.equal(inParty([SHOAL, ENTRUST, 'lcq.event.s06_03'], XIE, { flags: { 'character.xie_yi.status': 'dead' } }), false);
  assert.equal(inParty([ENTRUST, 'lcq.event.s06_03', SHOAL], XIE, { flags: { 'character.xie_yi.status': 'dead' } }), false);
  assert.equal(inParty([ENTRUST, 'lcq.event.s06_03', SHOAL], XIE, { flags: { 'character.xie_yi.status': 'dead' }, sceneLedger: { actors: { [XIE]: { status: 'dead' } } } }), false);
});

test('②-3b 谢艺：只有 character.xie_yi.status=dead、没有离队记录时，入队拍也不加回；缺值不按死亡处理；missing 不是他的状态，当没写', () => {
  assert.equal(inParty([SHOAL], XIE, { flags: { 'character.xie_yi.status': 'dead' } }), false);
  assert.equal(inParty([SHOAL], XIE, { flags: { 'character.xie_yi.status': 'missing' } }), true);
  assert.equal(inParty([SHOAL], XIE), true, '缺值：照常入队');
});

test('②-4 小紫：唐被掳后晚做托付不再把她加回', () => {
  assert.equal(inParty([ENTRUST, TANG_KIDNAP], ZI), false);
  assert.equal(inParty([TANG_KIDNAP, ENTRUST], ZI), false);
});

test('②-5 / 范围③ 小紫：唐被掳后宋线夜影关 s10_02 不补入（兜底已撤，南荒必走 2026-12-17）', () => {
  assert.equal(inParty([TANG_KIDNAP, YEYING], ZI), false);
  assert.equal(inParty([ENTRUST, TANG_KIDNAP, YEYING], ZI), false);
  assert.equal(inParty([YEYING], ZI), false, '夜影关不再是小紫的入队拍');
});

test('范围① 事件写入 status：唐被掳完成后写 character.xiao_zi.status=missing，幂等，不覆盖已写值', () => {
  const rt = mk([TANG_KIDNAP]);
  assert.equal(ABS.syncCharacterStatusWrites(rt), 1);
  assert.equal(rt.flags['character.xiao_zi.status'], 'missing');
  assert.equal(ABS.syncCharacterStatusWrites(rt), 0);
  const kept = mk([TANG_KIDNAP], { flags: { 'character.xiao_zi.status': 'alive' } });
  assert.equal(ABS.syncCharacterStatusWrites(kept), 0);
  assert.equal(kept.flags['character.xiao_zi.status'], 'alive', '已写结果不回滚');
  const before = mk([ENTRUST]);
  assert.equal(ABS.syncCharacterStatusWrites(before), 0);
  assert.equal(before.flags['character.xiao_zi.status'], undefined);
});

test('范围① 账本同步：回合推进时写入；读档回填（backfilled）不写，读档前后进度不变', () => {
  const turn = mk([TANG_KIDNAP]);
  ID.syncPlayerLedgers(turn);
  assert.equal(turn.flags['character.xiao_zi.status'], 'missing');
  const load = mk([TANG_KIDNAP]);
  ID.syncPlayerLedgers(load, { backfilled: true });
  assert.equal(load.flags['character.xiao_zi.status'], undefined);
  assert.equal(PL.isInParty(load, ZI), false, '老档读入后、下一次推进前，也按失踪处理');
});

test('范围① 谢艺维持现状：status 写入表不含谢艺', () => {
  assert.equal(RULES.characterStatusWrites.some(r => r.characterId === XIE), false);
});

test('白名单：凝羽留村后，宋/太泉接回仍能归队', () => {
  assert.equal(inParty([NY_JOIN, NY_LEAVE, NY_RETURN_SONG], NY), true);
  assert.equal(inParty([NY_JOIN, NY_LEAVE, NY_RETURN_TQ], NY), true);
});

test('②-6 凝羽：接回后晚做解蛊确认不再移出（PR-05 已修）', () => {
  assert.equal(inParty([NY_JOIN, NY_RETURN_TQ, NY_LEAVE], NY), true);
  assert.equal(inParty([NY_JOIN, NY_RETURN_SONG, NY_LEAVE], NY), true);
  // 没接回过：解蛊确认照旧让凝羽离队
  assert.equal(inParty([NY_JOIN, NY_LEAVE], NY), false);
});

test('萧遥逸：离队后不进白名单，晚做救萧或太泉强制同行都不加回', () => {
  const late = ['lyl.event.taiquan_portal_exit', 'lcq.event.s12_10_rescue_xiao'];
  assert.equal(legacy(() => inParty(late, XIAO)), false);
  assert.equal(inParty(late, XIAO), true, '总开关打开：晚做的入队拍直接入队');
});
