// 凝羽人物线「凝羽回山村接回」（总策划 2026-11-30 21:15／21:35／21:40 代定；23:35、23:40 补注改地点和窗口）：
// 从小瀛洲问清纸钞（lyl.event.xiaoyingzhou_paper_plan）完成起、到宋线收束（宋线指南针 closedWhen：done.lyl.event.taiquan_sacred_fruit_06）止，
// 走过凝羽留村那一拍（lcq.event.s05b_yeao_palm_ningyu_stays）、还没接回过，人物线就出「去接凝羽」，不限地点；执行后凝羽在队，玩家留在原地。
// 一拍只能挂一关：小瀛洲关、太泉圣果关各挂一拍，前提相同，接过一次两关都不再出。
// 2026-12-15（总策划交办，支线触发条件清单乙类；Fable 代定读法）：门槛换成玩家看得见的条件——凝羽不在队（partyMember 取反）、相识账里见过她（acquaintedAtLeast encountered）、还没接回过。
// 不再读「凝羽留村」「问清纸钞」两拍：默认路线上凝羽在五原入队时记下相识、南荒解蛊后离队，结果和原来一样；窗口起点从「问清纸钞之后」提前到进小瀛洲关。
// 全部走引擎真实入口：正式新档 + mainlineWalker 的 step 推进、地图行旅 settleMapTravel、getCurrentStoryExplorationActions + recordStoryEventStructuredAction；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const PL = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const V = await loadTs('../src/modules/scenarioMods/questLineView.ts');
const C = await loadTs('../src/modules/scenarioMods/questLineContext.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');

const NING_YU = 'liuchao.character.ning_yu';
const LIN_AN = 'liuchao.location.lin_an';
const PAPER_PLAN = 'lyl.event.xiaoyingzhou_paper_plan';
const STAYS = 'lcq.event.s05b_yeao_palm_ningyu_stays';
const SONG_CLOSED = 'lyl.event.taiquan_sacred_fruit_06';
const EVENT = 'lyl.event.xiaoyingzhou_paper_plan_ins_ningyu_village_return';
const EVENT_TAIQUAN = 'lyl.event.taiquan_sacred_fruit_01_ins_ningyu_village_return';
const TAIQUAN_STAGE = 'lyl.taiquan_sacred_fruit';
const LABEL = '去接凝羽';
const choices = ['带上他【临时文本·待剧情核】', '不带【临时文本·待剧情核】'];
function checkChoices(actions, eventId) {
  assert.deepEqual(actions.map(a => a.eventId), [eventId, eventId]);
  choices.forEach((text, i) => assert.ok(actions[i].label.endsWith(text), actions[i].label));
}

const done = save => L.orderedDoneEventIds(rt(save));
const clone = save => structuredClone(save);
const offered = save => R.getCurrentStoryExplorationActions(save).filter(a => [EVENT, EVENT_TAIQUAN].includes(a.eventId));
function travelTo(save, locationId) {
  const sel = T.selectMapTravel(save, locationId);
  assert.ok(sel, `地图能去 ${locationId}：${T.mapTravelRestriction(save, locationId) || ''}`);
  assert.equal(T.settleMapTravel(save, sel), true);
  return R.advanceScenarioRuntime(save).saveData; // 行旅落地后的回合推进，同游戏里到站后的结算

}
const here = save => C.questLineContext(save).locationIds;
// 2026-12-02 14 关补开场地点（tests/stageOpeningLocations.test.mjs）：小瀛洲关开场就在临安（原先退回洛都）。「人在临安」不用再走地图；「人不在临安」改成从临安走去洛都。
const ELSEWHERE = 'lyl.location.luoyang';
const inLinAn = save => (here(save).includes(LIN_AN) ? save : travelTo(save, LIN_AN));

// 一次真实推进，取五个时点的存档：进小瀛洲关时（纸钞未问）、纸钞问完、进太泉圣果关、宋线收束；另从云龙吟江州入口开一局（没走南荒）走到纸钞问完。
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const walk = (save, stop, from = 0) => { let n = from; for (; !stop(save); n++) { assert.ok(n < from + 4000, '走链步数超限'); save = step(save, mods, n).save; } return { save, n }; };
  let { save, n } = walk(formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01')), s => rt(s).modId === 'lyl.xiaoyingzhou_blacksea_trap');
  const beforePlan = clone(save);
  ({ save, n } = walk(save, s => done(s).includes(PAPER_PLAN), n));
  const afterPlan = clone(save);
  ({ save, n } = walk(save, s => rt(s).modId === TAIQUAN_STAGE, n));
  const inTaiquan = clone(save);
  ({ save } = walk(save, s => done(s).includes(SONG_CLOSED), n));
  const songClosed = save;
  const noNanhuang = walk(formalNewSave(mods.find(m => m.manifest.id === 'lyl.jiangzhou_retreat')), s => done(s).includes(PAPER_PLAN), 10000).save;
  return { beforePlan, afterPlan, inTaiquan, songClosed, noNanhuang, mods };
});

test('走链前提：默认路线走过凝羽留村、凝羽此时不在队；进小瀛洲关时纸钞未问', () => {
  assert.ok(done(W.afterPlan).includes(STAYS));
  assert.equal(PL.isInParty(rt(W.afterPlan), NING_YU), false);
  assert.ok(!done(W.beforePlan).includes(PAPER_PLAN));
  assert.ok(!done(W.noNanhuang).includes(STAYS), '江州入口开局没走南荒');
});

test('① 没走南荒（相识账里没有凝羽）：纸钞问完也不出', () => withFixedHost(async () => {
  assert.equal(rt(W.noNanhuang).acquaintances?.[NING_YU], undefined, '江州入口开局没见过凝羽');
  assert.deepEqual(offered(clone(W.noNanhuang)), []);
  assert.deepEqual(offered(inLinAn(clone(W.noNanhuang))), []);
}));

test('② 进小瀛洲关就出（2026-12-15 起不等问清纸钞）；凝羽在队时不出', () => withFixedHost(async () => {
  const save = clone(W.beforePlan);
  assert.equal(rt(save).acquaintances[NING_YU].kind, 'encountered', '默认路线见过凝羽（五原入队那一拍记下）');
  checkChoices(offered(save), EVENT);
  // 凝羽在队：把解蛊离队那一拍从编年史摘掉（只为构造条件），在队账读成在队，这一拍不出
  const still = clone(W.beforePlan);
  const LEAVE = 'lcq.event.shanghou_cures_ice_gu';
  rt(still).chronicle = rt(still).chronicle.filter(entry => !entry.id.endsWith(`.${LEAVE}`));
  assert.equal(PL.isInParty(rt(still), NING_YU), true);
  assert.deepEqual(offered(still), []);
}));

/** 明确选择「带上他」，返回执行后的存档。 */
function fetchNingyu(from) {
  const save = clone(from);
  const action = offered(save).find(a => a.label.endsWith(choices[0]));
  rt(save).worldTurn++;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.attempted && receipt.completed, JSON.stringify(receipt));
  return R.advanceScenarioRuntime(save).saveData;
}

test('③ 不限地点：默认路线纸钞问完时人在临安，出；人不在临安（走去洛都）同样出', () => withFixedHost(async () => {
  const save = clone(W.afterPlan);
  assert.ok(here(save).includes(LIN_AN), '默认路线纸钞问完时玩家在临安');
  checkChoices(offered(save), EVENT);
  const away = travelTo(save, ELSEWHERE);
  assert.ok(!here(away).includes(LIN_AN), '走地图后不在临安');
  checkChoices(offered(away), EVENT);
}));

test('④a 小瀛洲关：人物线出两种选择，带上后玩家留在原地、这一拍收场不再出', () => withFixedHost(async () => {
  const save = clone(W.afterPlan);
  const actions = offered(save);
  checkChoices(actions, EVENT);
  // 原动作保留作合同依据，实际只展示归队选择。
  assert.equal(rt(save).events.find(e => e.id === EVENT).playerCompletionContract.actions[0].label, LABEL);
  const entry = V.questLineView(save).character.find(c => c.eventId === EVENT);
  assert.ok(entry, '人物日志里有这一拍');
  assert.deepEqual(entry.actions.map(a => a.actionId), actions.map(a => a.actionId));
  const after = fetchNingyu(save);
  assert.ok(rt(after).questLineState.receipts['beat.ningyu.song_village_return'], '人物线回执已落');
  assert.deepEqual(here(after), here(save), '玩家留在原地');
  assert.deepEqual(offered(after), [], '做完不再出');
}));

test('④b 执行后凝羽在队：这一拍进「已完成事件」账，partyJoins 读得到（runtime.ts 用户 2026-11-30 23:48 批）', () => withFixedHost(async () => {
  assert.equal(PL.isInParty(rt(fetchNingyu(W.afterPlan)), NING_YU), true);
  assert.equal(PL.isInParty(rt(fetchNingyu(W.inTaiquan)), NING_YU), true);
}));

test('④c 这一拍进账后不另发声望和共历好感（拍的奖励只按回执写）', () => withFixedHost(async () => {
  const numbers = save => JSON.stringify([save.角色?.属性?.声望, Object.entries(save.社交?.关系 || {}).map(([name, npc]) => [name, npc?.好感度 ?? npc?.profile?.好感度])]);
  for (const [start, eventId] of [[W.afterPlan, EVENT], [W.inTaiquan, EVENT_TAIQUAN]]) {
    // 事件侧的声望和共历好感在进账后的下一次推进才发，所以各推进两次再比；对照组不接凝羽（主线事件自己的那一笔两边都有）。
    const advance = save => R.advanceScenarioRuntime(clone(save)).saveData;
    const after = advance(fetchNingyu(start)), control = advance(advance(start));
    assert.ok(rt(after).completedEventIds.includes(eventId), '进了已完成事件账');
    assert.ok(Number.isFinite(after.角色?.属性?.声望), '读得到声望');
    assert.equal(numbers(after), numbers(control));
  }
}));

test('④d 按钮填进输入框的那句话不会被当成跨国出行（页面实点时正文后多出过「请先开地图去花苗寨」）', () => withFixedHost(async () => {
  assert.match(T.mapPreparationNotice(clone(W.afterPlan), '我动身去南荒山村') || '', /开地图/, '对照：点名去南荒山村的话会出这条提示');
  for (const start of [W.afterPlan, W.inTaiquan]) {
    const [action] = offered(clone(start));
    assert.ok(action.actionText);
    assert.equal(T.mapPreparationNotice(clone(start), action.actionText), undefined);
  }
}));

test('④e 编年史里这一拍写「接回凝羽」（剧情策划 2026-12-01 00:40 核定）；接之前人物日志的目标仍是「可以去接她了」', () => withFixedHost(async () => {
  for (const [start, eventId] of [[W.afterPlan, EVENT], [W.inTaiquan, EVENT_TAIQUAN]]) {
    assert.equal(V.questLineView(clone(start)).character.find(c => c.eventId === eventId).objective, '凝羽留在南荒山村调理，可以去接她了。');
    const after = R.advanceScenarioRuntime(fetchNingyu(start)).saveData;
    const entry = rt(after).chronicle.find(item => item.id === `chronicle.${rt(after).modId}.${eventId}`);
    assert.deepEqual([entry?.title, entry?.detail], ['接回凝羽', '到南荒山村接回凝羽。她伤势已可同行。']);
  }
}));

test('⑥ 太泉圣果关：小瀛洲关没接的，这里还能接；接完不再出', () => withFixedHost(async () => {
  const save = clone(W.inTaiquan);
  assert.ok(!done(save).includes(SONG_CLOSED) && rt(save).modId === TAIQUAN_STAGE);
  assert.ok(!rt(save).questLineState?.receipts?.['beat.ningyu.song_village_return'], '只走主线不会自己去接');
  const actions = offered(save);
  checkChoices(actions, EVENT_TAIQUAN);
  const after = fetchNingyu(save);
  assert.ok(rt(after).questLineState.receipts['beat.ningyu.song_village_return_taiquan']);
  assert.deepEqual(here(after), here(save), '玩家留在原地');
  assert.deepEqual(offered(after), []);
}));

test('⑦ 小瀛洲关接过了：进太泉圣果关不再出', () => withFixedHost(async () => {
  let save = fetchNingyu(W.afterPlan);
  for (let n = 20000; rt(save).modId !== TAIQUAN_STAGE; n++) { assert.ok(n < 24000, '走链步数超限'); save = step(save, W.mods, n).save; }
  assert.ok(!done(save).includes(SONG_CLOSED));
  assert.deepEqual(offered(save), []);
  assert.equal(C.questLineOffer(save, EVENT_TAIQUAN), null);
}));

// PR-05（多线并行设计，总策划 2026-12-16）：接回窗口不再因太泉大会（lyl.event.taiquan_sacred_fruit_06）关闭；原 ⑤「宋线收束后两关的拍都不再出」改为下面 PR-05 验收 1。
test('⑤ PR-05 验收 1：送凝羽回村 → 太泉大会之后，接回拍仍能触发，凝羽入队', () => withFixedHost(async () => {
  const save = clone(W.songClosed);
  assert.ok(done(save).includes(STAYS), '走过凝羽留村');
  assert.ok(done(save).includes(SONG_CLOSED), '太泉大会已开');
  assert.equal(PL.isInParty(rt(save), NING_YU), false);
  for (const eventId of [EVENT, EVENT_TAIQUAN]) {
    const line = Q.QUEST_LINES.find(l => l.beats.some(b => b.eventId === eventId)), beat = line.beats.find(b => b.eventId === eventId);
    assert.equal(beat.closeWhen, undefined, '接回拍不再有关闭条件');
    assert.equal(Q.lineConditionMet(beat.requires, C.questLineContext(save)), true, '前提仍满足');
    assert.notEqual(C.questLineOffer(save, eventId), null);
  }
  assert.equal(rt(save).questLineState?.expired?.['beat.ningyu.song_village_return_taiquan'], undefined);
  checkChoices(offered(save), EVENT_TAIQUAN);
  const after = fetchNingyu(save);
  assert.equal(PL.isInParty(rt(after), NING_YU), true, '接回后凝羽在队');
  assert.equal(rt(after).flags['branch.ningyu.song_village_returned'], true);
  assert.deepEqual(offered(after), [], '接过一次不再出');
}));

const CURE = 'lcq.event.shanghou_cures_ice_gu';
const BEATS = ['beat.ningyu.song_village_return', 'beat.ningyu.song_village_return_taiquan'];
/** 构造「接回前没做过解蛊确认、接回之后才做」：摘掉早先的解蛊确认记录，再在末尾追加一条（同 repro05 的构造法）。 */
function withoutEarlyCure(from) {
  const save = clone(from);
  rt(save).chronicle = rt(save).chronicle.filter(e => !e.id.endsWith('.' + CURE));
  rt(save).completedEventIds = (rt(save).completedEventIds || []).filter(id => id !== CURE);
  return save;
}
function appendLateCure(from) {
  const save = clone(from);
  const seq = Math.max(0, ...rt(save).chronicle.map(e => e.sequence ?? 0)) + 1;
  rt(save).chronicle.push({ id: 'chronicle.lcq.stage_05b.' + CURE, type: 'event', stageId: 'lcq.stage_05b', title: '', sequence: seq });
  return save;
}

test('PR-05 验收 2：接回后晚做解蛊确认，凝羽仍在队；没接回时解蛊确认照旧移出', () => withFixedHost(async () => {
  for (const start of [W.afterPlan, W.songClosed]) {
    const fetched = withoutEarlyCure(fetchNingyu(start));
    assert.ok(!done(fetched).includes(CURE));
    assert.equal(PL.isInParty(rt(fetched), NING_YU), true);
    const late = appendLateCure(fetched);
    const d = done(late);
    assert.ok(d.indexOf(CURE) > Math.max(...[EVENT, EVENT_TAIQUAN].map(id => d.indexOf(id))), '解蛊确认排在接回之后');
    assert.equal(PL.isInParty(rt(late), NING_YU), true, '接回后的解蛊确认不再移出凝羽');
  }
  const notFetched = appendLateCure(withoutEarlyCure(W.afterPlan));
  assert.ok(done(notFetched).includes(CURE));
  assert.equal(PL.isInParty(rt(notFetched), NING_YU), false, '没接回时解蛊确认照旧让凝羽离队');
  assert.equal(PL.isInParty(rt(W.afterPlan), NING_YU), false, '默认路线解蛊后凝羽不在队');
}));

test('PR-05 验收 3：没送回村的路线不受影响——没见过凝羽的不出；凝羽在队的大会后也不出；接过后不再出', () => withFixedHost(async () => {
  assert.equal(rt(W.noNanhuang).acquaintances?.[NING_YU], undefined);
  assert.deepEqual(offered(clone(W.noNanhuang)), []);
  const still = withoutEarlyCure(W.songClosed);
  assert.equal(PL.isInParty(rt(still), NING_YU), true, '构造：凝羽一直在队');
  assert.deepEqual(offered(still), [], '凝羽在队时大会后也不出');
  assert.deepEqual(offered(fetchNingyu(W.afterPlan)), []);
}));

test('PR-05 验收 4：接回拍被标 expired 的老档，读档修补后 expired 清掉、接回拍可再触发；已接回的老档不重开', () => withFixedHost(async () => {
  const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  const old = clone(W.songClosed);
  const st = rt(old).questLineState ||= { version: 1, receipts: {} };
  (st.expired ||= {});
  for (const b of BEATS) st.expired[b] = 8;
  assert.deepEqual(offered(old), [], '老档里 expired 时接回拍不出');
  const before = clone(old);
  LR.applyLoadRepairs(old);
  for (const b of BEATS) assert.equal(rt(old).questLineState.expired?.[b], undefined, b + ' 的 expired 已清');
  checkChoices(offered(old), EVENT_TAIQUAN);
  assert.deepEqual(rt(old).questLineState.receipts, rt(before).questLineState.receipts, '回执不变');
  assert.deepEqual(rt(old).completedEventIds, rt(before).completedEventIds, '已完成事件不变');
  assert.equal(PL.isInParty(rt(old), NING_YU), PL.isInParty(rt(before), NING_YU), '在队账不变');
  assert.equal(PL.isInParty(rt(fetchNingyu(old)), NING_YU), true);

  const doneOld = fetchNingyu(W.afterPlan);
  const st2 = rt(doneOld).questLineState;
  (st2.expired ||= {});
  for (const b of BEATS) st2.expired[b] = 8;
  const receiptsBefore = clone(st2.receipts);
  LR.applyLoadRepairs(doneOld);
  assert.deepEqual(rt(doneOld).questLineState.receipts, receiptsBefore, '已接回的回执不变');
  assert.deepEqual(offered(doneOld), [], '已接回的不重开');
  console.log('[验收4] 已接回老档 expired 保留情况', JSON.stringify(BEATS.map(b => rt(doneOld).questLineState.expired?.[b])));
}));

const STAYS_EVENT = 'lcq.event.s05b_yeao_palm_ningyu_stays';
const JOIN = 'lcq.event.s02_06';
/** 构造「没留村」：摘掉留村正文拍和解蛊确认（离队规则挂在解蛊确认上）。 */
function withoutVillageStay(from, extraRemove = []) {
  const rm = [STAYS_EVENT, CURE, ...extraRemove];
  const save = clone(from);
  rt(save).chronicle = rt(save).chronicle.filter(e => !rm.some(x => e.id.endsWith('.' + x)));
  rt(save).completedEventIds = (rt(save).completedEventIds || []).filter(id => !rm.includes(id));
  // 线条件的已完成事件还并入 travelLedger.doneEventIds，一并摘掉
  if (rt(save).travelLedger?.doneEventIds) rt(save).travelLedger.doneEventIds = rt(save).travelLedger.doneEventIds.filter(id => !rm.includes(id));
  return save;
}

test('PR-05 收窄：走过太泉大会、凝羽没留村、不在队，看不到接回拍；没留村的老档 expired 被清掉后也不出现接回拍', () => withFixedHost(async () => {
  const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  for (const eventId of [EVENT, EVENT_TAIQUAN]) {
    const line = Q.QUEST_LINES.find(l => l.beats.some(b => b.eventId === eventId)), beat = line.beats.find(b => b.eventId === eventId);
    assert.ok(beat.requires.all.some(c => c.eventDone === CURE), eventId + ' 的 requires 读解蛊确认（凝羽离队规则所在事件）');
  }
  const base = clone(W.songClosed);
  assert.ok(done(base).includes(SONG_CLOSED), '太泉大会已开');
  const stayed = withoutVillageStay(base);
  assert.equal(PL.isInParty(rt(stayed), NING_YU), true, '没做过解蛊确认，凝羽仍在队');
  assert.deepEqual(offered(stayed), []);
  // 没留村、凝羽不在队（构造：再摘掉五原入队那一拍，相识账仍记着见过她）：不出
  const away = withoutVillageStay(base, [JOIN]);
  assert.ok(!done(away).includes(CURE) && !done(away).includes(STAYS_EVENT));
  assert.equal(PL.isInParty(rt(away), NING_YU), false, '构造：凝羽不在队');
  assert.equal(rt(away).acquaintances[NING_YU].kind, 'encountered', '相识账里见过凝羽');
  for (const eventId of [EVENT, EVENT_TAIQUAN]) assert.equal(C.questLineOffer(away, eventId), null);
  assert.deepEqual(offered(away), [], '没留村的不出现「去接凝羽」');
  // 老档：同样的存档带 expired，读档修补清掉 expired 后仍不出
  const st = rt(away).questLineState ||= { version: 1, receipts: {} };
  (st.expired ||= {});
  for (const b of BEATS) st.expired[b] = 8;
  LR.applyLoadRepairs(away);
  for (const b of BEATS) assert.equal(rt(away).questLineState.expired?.[b], undefined, b + ' 的 expired 已清');
  assert.deepEqual(offered(away), [], 'expired 清掉后，没留村的仍不出现接回拍');
  // 对照：留村并解蛊确认过的，大会后照样能接
  checkChoices(offered(clone(W.songClosed)), EVENT_TAIQUAN);
}));
