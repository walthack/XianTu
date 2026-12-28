// 「不带」不结算此人的人物线进度与好感（总策划 2026-12-16 定，#270 跟进）。选择、落账、推进都走正式引擎。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { formalNewSave, loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

// 新换人规则总开关已打开（用户 2026-12-19 定）：入队拍不再问「带上／不带」。本文件测的是总开关关闭时的旧流程（回退用），这里固定为关闭。
const SWAP_RULES = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
SWAP_RULES.setPartySwapRulesForTest({ ...SWAP_RULES.partySwapRules(), enabled: false });
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair = await loadTs('../src/utils/dataRepair.ts');
const ABS = await loadTs('../src/modules/scenarioMods/absenceVariants.ts');
const F = await loadTs('../src/modules/scenarioMods/partyRefusal.ts');
const mods = (await loadMainlineMods()).map(mod => ABS.mountAbsenceActionsOnMod(mod));
const NY = 'liuchao.character.ning_yu', ZI = 'liuchao.character.xiao_zi', DAJI = 'liuchao.character.su_daji';
const JOIN = 'lcq.event.s02_06', CURE = 'lcq.event.shanghou_cures_ice_gu';
const SONG = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return', TQ = 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return';
const TAKE = A.partyAbsenceRules().partyRejoinChoice.take, LEAVE = A.partyAbsenceRules().partyRejoinChoice.leave;

function start(id) {
  const mod = mods.find(m => m.scenario.events.some(e => e.id === id));
  const save = init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(), init.buildStrictScenarioInitialization(mod)), r = rt(save);
  r.worldTurn = 1;
  const e = r.events.find(e => e.id === id);
  if (!e.questLineBeatId) {
    r.activeEventIds = [id];
    r.currentChapterId = r.chapters.find(c => c.eventIds.includes(id))?.id || r.currentChapterId;
    const loc = r.canon.locations.find(l => l.id === e.locationId);
    if (loc) save.角色.位置 = { 描述: loc.name, 地点ID: loc.id, ...loc.coordinates };
  }
  return save;
}
function past(r, ...ids) {
  for (const id of ids) (r.chronicle ||= []).push({ id: 'chronicle.prev.' + id, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });
}
const aff = (save, id) => { const o = save.社交?.关系 || {}; for (const [k, v] of Object.entries(o)) if (k === id || v?.角色ID === id) return v.好感度; return undefined; };
const acts = (save, id) => [...R.getCurrentStoryEventActions(save), ...R.getCurrentStoryExplorationActions(save)].filter(a => a.eventId === id);
function pick(save, id, word) {
  const list = acts(save, id).filter(a => a.label.includes(word));
  assert.equal(list.length, 1, JSON.stringify(acts(save, id).map(a => a.label)));
  return list[0];
}
/** 选完后推进两次：共历事件好感在完成后的下一次推进结算。 */
function finish(save, action) {
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  let after = R.advanceScenarioRuntime(save).saveData;
  after = R.advanceScenarioRuntime(after).saveData;
  return after;
}
function ningyuJoin() {
  const save = start(JOIN), r = rt(save);
  // 内置关的事件都标了 sharedExperience: suppress（PR-B）。这里拿掉入队拍的标记：测的是「不带」只扣她一个人的共历好感。
  delete r.events.find(e => e.id === JOIN).sharedExperience;
  r.flags['character.ning_yu.status'] = 'departed';
  I.syncPlayerLedgers(r);
  return save;
}
function village(id) {
  const save = start(id), r = rt(save);
  past(r, JOIN, CURE);
  (r.travelLedger ||= {}).doneEventIds = ['lcq.event.shanghou_revealed'];
  (r.acquaintances ||= {})[NY] = { kind: 'encountered' };
  I.syncPlayerLedgers(r);
  return save;
}

test('按钮文案统一为「带上」「不带」', () => {
  assert.equal(TAKE, '带上');
  assert.equal(LEAVE, '不带');
});

test('凝羽入队拍选「不带」：她的共历好感不结算，同拍别人的共历好感照常', () => withFixedHost(async () => {
  const save = ningyuJoin();
  const before = { ny: aff(save, NY), daji: aff(save, DAJI) };
  const leave = finish(structuredClone(save), pick(save, JOIN, LEAVE));
  assert.equal(aff(leave, NY), before.ny, '不带：凝羽好感不变');
  assert.ok(aff(leave, DAJI) > before.daji, '同拍苏妲己的共历好感照常');
  assert.ok(!P.isInParty(rt(leave), NY));
  assert.ok(rt(leave).completedEventIds.includes(JOIN), '这一拍照常完成');
}));

test('凝羽入队拍选「带上」：她的共历好感照常结算', () => withFixedHost(async () => {
  const save = ningyuJoin();
  const before = aff(save, NY);
  const take = finish(structuredClone(save), pick(save, JOIN, TAKE));
  assert.ok(aff(take, NY) > before, '带上：凝羽共历好感照常');
  assert.ok(P.isInParty(rt(take), NY));
}));

test('凝羽接回拍选「不带」：人物线拍进度不记、接回旗标不写；选「带上」照常记', () => withFixedHost(async () => {
  for (const id of [SONG, TQ]) {
    const beat = Q.QUEST_LINES.flatMap(l => l.beats).find(b => b.eventId === id);
    const save = village(id);
    const leave = finish(structuredClone(save), pick(save, id, LEAVE)), rl = rt(leave);
    assert.equal(rl.questLineState?.receipts?.[beat.id], undefined, id + ' 不带：人物线拍进度不记');
    assert.equal(rl.flags['branch.ningyu.song_village_returned'], undefined);
    const take = finish(structuredClone(save), pick(save, id, TAKE)), rtk = rt(take);
    assert.ok(rtk.questLineState.receipts[beat.id], id + ' 带上：人物线拍进度照常');
    assert.equal(rtk.flags['branch.ningyu.song_village_returned'], true);
  }
}));

test('老档：读档修补不回算已结算的好感与人物线进度', () => withFixedHost(async () => {
  const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  const save = ningyuJoin();
  const leave = finish(structuredClone(save), pick(save, JOIN, LEAVE));
  const snap = s => structuredClone([aff(s, NY), aff(s, DAJI), rt(s).questLineState?.receipts ?? {}, rt(s).pathReceipts ?? {}]);
  const before = snap(leave);
  LR.applyLoadRepairs(leave);
  assert.deepEqual(snap(leave), before);
}));


test('被拒期间，自由行动好感照常写入（不受共历好感拦截影响）', () => withFixedHost(async () => {
  const FA = await loadTs('../src/modules/scenarioMods/freeAction/settle.ts');
  const PRESET = mods.find(m => m.manifest.id === 'lcq.stage_01').scenario.opening.creationPreset;
  const mod = mods.find(m => m.manifest.id === 'lcq.stage_01'), opening = mod.scenario.opening;
  let save = formalNewSave({ ...mod, scenario: { ...mod.scenario, opening: { ...opening, creationPreset: opening.creationPreset ?? PRESET } } });
  for (let n = 0; !acts(save, JOIN).length; n++) { assert.ok(n < 3000, '步数超限'); save = step(save, mods, n).save; }
  rt(save).flags['character.ning_yu.status'] = 'departed';
  I.syncPlayerLedgers(rt(save));
  rt(save).worldTurn++;
  assert.ok(R.recordStoryEventStructuredAction(save, pick(save, JOIN, LEAVE)).completed);
  save = R.advanceScenarioRuntime(save).saveData;
  delete rt(save).flags['character.ning_yu.status'];
  let tried = 0;
  for (let n = 0; n < 1500 && P.refusedCompanions(rt(save)).has(NY) && !tried; n++) {
    const focus = R.getScenarioFocusEvent(rt(save));
    if (focus && F.refusalMode(rt(save), focus, NY) === 'separate') {
      const GIFT = 'test.item.gift';
      save.角色.背包 ??= {}; save.角色.背包.物品 ??= {};
      save.角色.背包.物品[GIFT] = { 物品ID: GIFT, 名称: GIFT, 类型: '丹药', 数量: 3 };
      const before = aff(save, NY);
      const res = FA.settleFreeAction(save, { actionClass: 'give', variant: 'gift', targetId: NY, degree: 'normal', performed: 'yes', evidence: '…', itemId: GIFT });
      assert.ok(res.ok, JSON.stringify(res));
      assert.ok(aff(save, NY) > before, focus.id + ' 被拒期间自由行动送礼后凝羽好感照常增加');
      tried++;
    }
    if (!tried) save = step(save, mods, n).save;
  }
  assert.equal(tried, 1, '被拒期间应遇到凝羽本人在场的拍');
}));

test('separate 情形：被拒的凝羽在「找她的拍」进行中，入队拍的共历好感也不发给她', () => withFixedHost(async () => {
  const PRESET = mods.find(m => m.manifest.id === 'lcq.stage_01').scenario.opening.creationPreset;
  const mod = mods.find(m => m.manifest.id === 'lcq.stage_01'), opening = mod.scenario.opening;
  let save = formalNewSave({ ...mod, scenario: { ...mod.scenario, opening: { ...opening, creationPreset: opening.creationPreset ?? PRESET } } });
  for (let n = 0; !acts(save, JOIN).length; n++) { assert.ok(n < 3000, '步数超限'); save = step(save, mods, n).save; }
  rt(save).flags['character.ning_yu.status'] = 'departed';
  I.syncPlayerLedgers(rt(save));
  const before = aff(save, NY);
  rt(save).worldTurn++;
  assert.ok(R.recordStoryEventStructuredAction(save, pick(save, JOIN, LEAVE)).completed);
  save = R.advanceScenarioRuntime(save).saveData;
  delete rt(save).flags['character.ning_yu.status'];
  // 推进到入队拍 s02_06 的共历好感结算完成为止。
  for (let n = 0; !(rt(save).affinityGrantedEventIds || []).includes(JOIN); n++) { assert.ok(n < 20, '共历结算未发生'); save = step(save, mods, n).save; }
  const r = rt(save);
  assert.ok(P.refusedCompanions(r).has(NY), '凝羽仍处于被拒期间');
  const separate = (r.activeEventIds || []).filter(id => F.refusalMode(r, r.events.find(e => e.id === id), NY) === 'separate');
  assert.ok(separate.length, '结算时有「找她的拍」在进行：' + JSON.stringify(r.activeEventIds));
  assert.ok(!F.refusedAbsentIds(r).includes(NY), '#270 的 refusedAbsentIds 在 separate 拍把她算作例外');
  assert.equal(aff(save, NY), before, 'separate 拍期间被拒的凝羽也不拿共历好感');
}));
