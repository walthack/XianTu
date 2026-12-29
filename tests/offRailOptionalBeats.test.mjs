// 挂在后面章、默认路线走不到的可选拍改挂首章（总策划 2026-12-01 12:06 代定第 1、2 条）。
// rail 关整关停在首章，挂在后面章里又不在 rail 上的拍不会激活。这 9 拍改挂首章并按原著序写窗口：
//   晋第 7 关   秦桧再现          冰蛊已解（读主角状态栏 status.poison.ice_gu；总策划 2026-12-29 代定，原先跨关读 done.* 已废止）且「殇侯交代商号」完成后，到本关结束
//               秦桧归入麾下      同上，且「秦桧再现」完成后
//   晋第 10 关  审问元行健        破道观线索（s10_06）之后、先发制人（s10_07）之前
//               了结元行健        审问完成后，到本关结束
//               银库四六分成      阴阳鱼线索（s10_09）之后、小紫危局（s10_10）之前
//   晋第 11 关  听清三川口战果    中军陷落（s11_07）之后、江州戒严（s11_08）之前
//               秋少君反目        同上，且了结过元行健（跨关读 done.*）
//   汉宫关      赵氏逃宫          定陶王得救（06）之后、秘境入口（07）之前
//   唐终关      谎称斩杀妖祟      太皇太后返老（13）之后、受封大都护之前
// 秦桧两拍原先没有可选拍标记（exploration），进了活跃列表也没有按钮，这次一并补上。
// 全部走引擎真实入口：正式新档 + mainlineWalker 的 step 推进；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const ST = await loadTs('../src/modules/scenarioMods/actorStatusRead.ts');
const PI = await loadTs('../src/modules/scenarioMods/playerIdentity.ts');
const AS = await loadTs('../src/modules/scenarioMods/freeAction/actorStatus.ts');

const QIN_DEBUT = 'lcq.event.s07_debut_qinhui';
const QIN_JOIN = 'lcq.event.s07_qinhui_join';
const YUAN_ASK = 'lcq.event.yuanxingjian_interrogated';
const YUAN_KILL = 'lcq.event.yuanxingjian_disposed';
const VAULT = 'lcq.event.blacksea_vault_split';
const RUMOR = 'lcq.event.sanchuankou_result_rumor';
const QIU = 'lcq.event.qiushaojun_breaks_with_linzhilan';
const ZHAO = 'lyl.event.zhao_sisters_flee_north_palace';
const DEMON = 'lyg.event.claim_slew_demon';

/** [拍, 窗口开（此事件完成后），窗口关（此事件完成后；null＝到本关结束）] */
const WINDOWS = [
  [QIN_DEBUT, 'lcq.event.s07_00a_shanghou_trading_house', null],
  [YUAN_ASK, 'lcq.event.s10_06_ruined_temple', 'lcq.event.s10_07_preemptive_strike'],
  [VAULT, 'lcq.event.s10_09_yin_yang_fish', 'lcq.event.s10_10_xiaozi_crisis'],
  [RUMOR, 'lcq.event.s11_07_camp_falls', 'lcq.event.s11_08_jiangzhou_lockdown'],
  [ZHAO, 'lyl.event.han_palace_endgame_06_beat', 'lyl.event.han_palace_endgame_07_beat'],
  [DEMON, 'lyg.event.shituolin_endgame_13_beat', 'lyg.event.shituolin_endgame_title_daduhu'],
];
const MOVED = [QIN_DEBUT, QIN_JOIN, YUAN_ASK, YUAN_KILL, VAULT, RUMOR, QIU, ZHAO, DEMON];

const done = save => L.orderedDoneEventIds(rt(save));
const clone = save => structuredClone(save);
const focusId = save => R.getScenarioFocusEvent(rt(save))?.id;
const offers = (save, id) => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === id);
const stageOf = (mods, id) => mods.find(m => m.scenario.events.some(e => e.id === id));

/** 把一拍的按钮点到完成（有的拍分两步）；返回点过的按钮 id。 */
function play(save, id) {
  const clicked = [];
  for (let i = 0; i < 4 && !done(save).includes(id); i++) {
    const offer = offers(save, id)[0];
    if (!offer) break;
    assert.ok(R.recordStoryEventStructuredAction(save, offer).attempted, `${id} ${offer.actionId}`);
    clicked.push(offer.actionId);
    save = R.advanceScenarioRuntime(save).saveData;
  }
  return { save, clicked };
}

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, before: {}, open: {}, after: {}, seen: Object.fromEntries(MOVED.map(id => [id, false])), travel: [] };
  for (let n = 0; n < 1500; n++) {
    const d = done(save);
    const modId = rt(save).modId;
    for (const [id, opens, closes] of WINDOWS) {
      if (stageOf(mods, id).manifest.id !== modId) continue;
      if (!out.before[id] && focusId(save) === opens) out.before[id] = clone(save);
      if (!out.open[id] && d.includes(opens) && !(closes && d.includes(closes))) out.open[id] = clone(save);
      if (closes && !out.after[id] && d.includes(closes)) out.after[id] = clone(save);
    }
    for (const id of MOVED) {
      if (!offers(save, id).length) continue;
      out.seen[id] = true;
      if (R.getCurrentStoryEventActions(save).some(a => a.actionId.startsWith('travel:'))) out.travel.push(id);
    }
    const next = step(save, mods, n).save;
    if (rt(next).modId === 'lyg.shituolin_endgame' && done(next).length === d.length && n > 100 && !focusId(next)) { save = next; break; }
    save = next;
  }
  out.end = save;
  return out;
});

test('改挂后的章归属：9 拍都挂在本关首章，后面的章里不再有', () => {
  for (const id of MOVED) {
    const stage = stageOf(W.mods, id);
    const [first, ...rest] = stage.scenario.chapters;
    assert.ok(first.eventIds.includes(id), `${id} 应挂首章`);
    for (const chapter of rest) assert.ok(!chapter.eventIds.includes(id), `${id} 不应留在 ${chapter.id}`);
    const event = stage.scenario.events.find(e => e.id === id);
    assert.equal(event.critical, false);
    assert.ok(event.exploration, `${id} 要有可选拍标记才出按钮`);
  }
});

test('默认路线：6 拍在各自窗口里出过按钮；3 拍要先点前一拍，默认路线不出；没点都不挡主线', () => {
  for (const id of [QIN_DEBUT, YUAN_ASK, VAULT, RUMOR, ZHAO, DEMON]) assert.equal(W.seen[id], true, `${id} 应出过按钮`);
  for (const id of [QIN_JOIN, YUAN_KILL, QIU]) assert.equal(W.seen[id], false, `${id} 默认路线不应出`);
  assert.equal(rt(W.end).modId, 'lyg.shituolin_endgame', '默认路线照样走到唐终关');
  const d = done(W.end);
  for (const id of MOVED) assert.ok(!d.includes(id), `${id} 默认路线没点，不应落账`);
  // 9 拍里只有「听清三川口战果」挂着地点（江州）；它出按钮时人就在江州，不该多出一条「前往」
  assert.ok(!W.travel.includes(RUMOR));
});

for (const [id, opens, closes] of WINDOWS) {
  test(`窗口：${id.split('.').pop()} 在 ${opens.split('.').pop()} 完成前不出，完成后出${closes ? `，${closes.split('.').pop()} 完成后收` : '，到本关结束'}`, () => withFixedHost(async () => {
    assert.ok(W.before[id] && W.open[id], '走链采到窗口前后的存档');
    assert.equal(offers(clone(W.before[id]), id).length, 0, '窗口开之前不出');
    assert.ok(offers(clone(W.open[id]), id).length >= 1, '窗口里出按钮');
    if (closes) {
      assert.equal(offers(clone(W.after[id]), id).length, 0, '窗口关闭后不出');
      assert.ok(!rt(W.after[id]).activeEventIds.includes(id), '窗口关闭后不占活跃列表');
    }
    const focusBefore = focusId(W.open[id]);
    const { save } = play(clone(W.open[id]), id);
    assert.ok(done(save).includes(id), '点了落账');
    assert.equal(focusId(save), focusBefore, '主线焦点不变');
  }));
}

test('秦桧：出现条件读的是主角状态栏的「冰蛊已解」（不读别的国家线的完成记录）；「归入麾下」要先点过「再现」', () => withFixedHost(async () => {
  const stage = stageOf(W.mods, QIN_DEBUT);
  for (const id of [QIN_DEBUT, QIN_JOIN]) {
    const conds = stage.scenario.events.find(e => e.id === id).conditions;
    assert.deepEqual(conds.find(c => c.path === 'status.poison.ice_gu'), { path: 'status.poison.ice_gu', operator: 'eq', value: false }, id);
    assert.ok(!conds.some(c => String(c.path).startsWith('done.')), id + ' 不再跨线读 done.*');
  }
  const hasIceGu = save => ST.actorStatusRecords(save, PI.scenarioPlayerId(save)).some(r => r.statusId === 'poison.ice_gu');
  assert.equal(hasIceGu(W.open[QIN_DEBUT]), false, '默认路线到建康时冰蛊已解，状态栏里没有');
  assert.equal(offers(clone(W.open[QIN_DEBUT]), QIN_DEBUT).length, 1);
  // 负例：冰蛊还挂在身上，秦桧不出现；清掉后才出现
  const poisoned = clone(W.open[QIN_DEBUT]);
  assert.ok(AS.applyActorStatus(poisoned, PI.scenarioPlayerId(poisoned), 'poison.ice_gu', { sourceId: 'test.ice_gu', minutes: null }).ok);
  assert.equal(hasIceGu(poisoned), true);
  rt(poisoned).activeEventIds = rt(poisoned).activeEventIds.filter(id => id !== QIN_DEBUT);
  const stillPoisoned = R.advanceScenarioRuntime(poisoned).saveData;
  assert.ok(!rt(stillPoisoned).activeEventIds.includes(QIN_DEBUT), '冰蛊未解：秦桧再现不激活');
  assert.equal(offers(stillPoisoned, QIN_DEBUT).length, 0);
  assert.equal(offers(clone(W.open[QIN_DEBUT]), QIN_JOIN).length, 0);
  const debut = play(clone(W.open[QIN_DEBUT]), QIN_DEBUT).save;
  assert.equal(offers(debut, QIN_JOIN).length, 1, '再现完成后才出归入麾下');
  const joined = play(debut, QIN_JOIN).save;
  assert.ok(done(joined).includes(QIN_JOIN));
  assert.equal(offers(joined, QIN_DEBUT).length + offers(joined, QIN_JOIN).length, 0, '点完不再出');
}));

test('元行健：审问完成后才出「了结」（并步第三批后一个入口）；了结过，晋第 11 关才出「秋少君反目」', () => withFixedHost(async () => {
  assert.equal(offers(clone(W.open[YUAN_ASK]), YUAN_KILL).length, 0);
  const asked = play(clone(W.open[YUAN_ASK]), YUAN_ASK).save;
  assert.ok(offers(asked, YUAN_KILL).length >= 1, '审问完成后出了结');
  const killed = play(asked, YUAN_KILL);
  assert.deepEqual(killed.clicked, ['kill_yuanxingjian_himself']);
  assert.ok(done(killed.save).includes(YUAN_KILL));
  // 接着按默认路线走到晋第 11 关的窗口
  let save = killed.save;
  let inWindow = null;
  for (let n = 0; n < 200 && rt(save).modId !== 'lcq.stage_12_jiangzhou_counterwar'; n++) {
    const d = done(save);
    if (rt(save).modId === 'lcq.stage_11_lieshan_battle') {
      const open = d.includes('lcq.event.s11_07_camp_falls') && !d.includes('lcq.event.s11_08_jiangzhou_lockdown');
      assert.equal(offers(save, QIU).length > 0, open, `秋少君反目只在窗口里出（第 ${n} 步）`);
      if (open && !inWindow) inWindow = clone(save);
    }
    save = step(save, W.mods, n).save;
  }
  assert.ok(inWindow, '走到了晋第 11 关的窗口');
  assert.ok(done(play(inWindow, QIU).save).includes(QIU));
  // 没了结过元行健的档（默认路线）：同一窗口里不出秋少君反目
  assert.equal(offers(clone(W.open[RUMOR]), QIU).length, 0);
}));

test('听清三川口战果：并步后一个入口点完落账', () => withFixedHost(async () => {
  const { save, clicked } = play(clone(W.open[RUMOR]), RUMOR);
  assert.deepEqual(clicked, ['confirm_sanchuankou_song_rout']);
  assert.ok(done(save).includes(RUMOR));
}));

// Codex 复核 #317 的三条返修：线卡与两拍同一判据；「归入麾下」的中蛊负例；已在本关的旧档读档对齐条件。
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const playerOf = save => PI.scenarioPlayerId(save);
const poison = save => assert.ok(AS.applyActorStatus(save, playerOf(save), 'poison.ice_gu', { sourceId: 'test.ice_gu', minutes: null }).ok);
const OLD_CONDITION = { path: 'done.lcq.event.shanghou_cures_ice_gu', operator: 'eq', value: true };
const NEW_CONDITION = { path: 'status.poison.ice_gu', operator: 'eq', value: false };

test('秦桧「归入麾下」：再现做完后重新中蛊就不出，和「再现」同一判据', () => withFixedHost(async () => {
  const debut = play(clone(W.open[QIN_DEBUT]), QIN_DEBUT).save;
  assert.equal(offers(debut, QIN_JOIN).length, 1);
  const poisoned = clone(debut);
  poison(poisoned);
  rt(poisoned).activeEventIds = rt(poisoned).activeEventIds.filter(id => id !== QIN_JOIN);
  const next = R.advanceScenarioRuntime(poisoned).saveData;
  assert.ok(!rt(next).activeEventIds.includes(QIN_JOIN));
  assert.equal(offers(next, QIN_JOIN).length, 0);
}));

test('晋线线卡「去建康」一步与秦桧两拍同一判据：冰蛊挂着不成立，解了才成立；不再读解蛊事件的完成记录', () => {
  const line = LC.lineCompassTable().lines.find(l => l.lineId === 'jin');
  const arrive = line.steps.find(s => s.id === 'jin_arrive_from_nanhuang');
  assert.ok(arrive.when.some(c => JSON.stringify(c) === JSON.stringify(NEW_CONDITION)));
  assert.ok(!JSON.stringify(arrive.when).includes('done.'), '线卡这一步不再读 done.*');
  // 把「到建康」及之后的完成记录摘掉，回到这一步还没走的时点，再比有蛊／没蛊
  const base = clone(W.open[QIN_DEBUT]);
  const idx = line.steps.indexOf(arrive);
  const later = new Set(line.steps.slice(idx).map(s => s.eventId).filter(Boolean));
  const state = rt(base);
  state.completedEventIds = state.completedEventIds.filter(id => !later.has(id));
  state.chronicle = state.chronicle.filter(entry => ![...later].some(id => String(entry?.id).endsWith('.' + id)));
  assert.equal(LC.activeLineCompassStep(base, 'jin')?.id, arrive.id, '没蛊：线卡停在「去建康」');
  const poisoned = clone(base);
  poison(poisoned);
  assert.notEqual(LC.activeLineCompassStep(poisoned, 'jin')?.id, arrive.id, '冰蛊挂着：线卡不给「去建康」');
});

test('旧档：已在本关、事件表里还是旧条件的两拍，读档对齐到读状态栏；对不上的不动；做完的不动；再读一次不变', () => withFixedHost(async () => {
  const toOld = (save, state = rt(save)) => {
    for (const id of [QIN_DEBUT, QIN_JOIN]) {
      const event = state.events.find(e => e.id === id);
      event.conditions = event.conditions.map(c => (c.path === NEW_CONDITION.path ? { ...OLD_CONDITION } : c));
    }
    return save;
  };
  const conditionsOf = (save, id) => rt(save).events.find(e => e.id === id).conditions;
  const builtin = id => stageOf(W.mods, id).scenario.events.find(e => e.id === id).conditions;
  const old = toOld(clone(W.open[QIN_DEBUT]));
  assert.ok(conditionsOf(old, QIN_DEBUT).some(c => c.path === OLD_CONDITION.path));
  assert.equal(LR.repairStage07StatusConditions(old), 2);
  for (const id of [QIN_DEBUT, QIN_JOIN]) assert.deepEqual(conditionsOf(old, id), builtin(id), id);
  assert.equal(LR.repairStage07StatusConditions(old), 0, '幂等');
  // 对不上的不动：条数不同；那一条的值不同；别的条目被作者改过；那一条读的是别的事件（仍是 done.* eq true）
  const longer = toOld(clone(W.open[QIN_DEBUT]));
  conditionsOf(longer, QIN_DEBUT).push({ path: 'flags.custom.extra', operator: 'eq', value: true });
  const negated = toOld(clone(W.open[QIN_DEBUT]));
  conditionsOf(negated, QIN_DEBUT).find(c => c.path === OLD_CONDITION.path).value = false;
  const edited = toOld(clone(W.open[QIN_DEBUT]));
  conditionsOf(edited, QIN_DEBUT).find(c => c.path !== OLD_CONDITION.path).value = 'custom';
  const otherPath = toOld(clone(W.open[QIN_DEBUT]));
  conditionsOf(otherPath, QIN_DEBUT).find(c => c.path === OLD_CONDITION.path).path = 'done.lcq.event.s07_10_dragon_fang';
  for (const [name, save] of Object.entries({ longer, negated, edited, otherPath })) {
    const before = structuredClone(conditionsOf(save, QIN_DEBUT));
    assert.equal(LR.repairStage07StatusConditions(save), 1, name + '：只换对得上的「归入麾下」');
    assert.deepEqual(conditionsOf(save, QIN_DEBUT), before, name);
  }
  // 字段书写顺序不同照样认
  const reordered = toOld(clone(W.open[QIN_DEBUT]));
  rt(reordered).events.find(e => e.id === QIN_DEBUT).conditions = conditionsOf(reordered, QIN_DEBUT).map(c => ({ value: c.value, operator: c.operator, path: c.path }));
  assert.equal(LR.repairStage07StatusConditions(reordered), 2);
  // 做完的不动；别的关不动
  const played = toOld(play(clone(W.open[QIN_DEBUT]), QIN_DEBUT).save);
  assert.equal(LR.repairStage07StatusConditions(played), 1, '「再现」已完成不换，只换「归入麾下」');
  assert.equal(LR.repairStage07StatusConditions(clone(W.open[ZHAO])), 0);
}));

test('旧档：两拍已在活跃列表、身上挂着冰蛊——读档后当场就不出按钮、手打原句也不认（不等下一次推进）', () => withFixedHost(async () => {
  const B = await loadTs('../src/modules/scenarioMods/beatProgress.ts');
  const toOld = save => {
    for (const id of [QIN_DEBUT, QIN_JOIN]) {
      const event = rt(save).events.find(e => e.id === id);
      event.conditions = event.conditions.map(c => (c.path === NEW_CONDITION.path ? { ...OLD_CONDITION } : c));
    }
    return save;
  };
  for (const [id, base] of [[QIN_DEBUT, clone(W.open[QIN_DEBUT])], [QIN_JOIN, play(clone(W.open[QIN_DEBUT]), QIN_DEBUT).save]]) {
    const save = toOld(base);
    poison(save);
    assert.ok(rt(save).activeEventIds.includes(id), id + ' 旧条件下已在活跃列表');
    const line = offers(save, id)[0]?.actionText;
    assert.ok(line, id + ' 读档前有按钮');
    LR.applyLoadRepairs(save);
    assert.ok(!rt(save).activeEventIds.includes(id), id + ' 读档后摘出活跃列表');
    assert.equal(offers(save, id).length, 0, id + ' 读档后当场没有按钮');
    const hit = B.resolveBeatText(save, line, W.mods);
    assert.notEqual(hit?.action?.selection?.eventId, id, id + ' 手打原句不认');
  }
  // 没挂冰蛊的旧档：条件换了，按钮照常在
  const healthy = toOld(clone(W.open[QIN_DEBUT]));
  LR.applyLoadRepairs(healthy);
  assert.equal(offers(healthy, QIN_DEBUT).length, 1);
}));

test('旧档：从本关进了地图支线，暂存的出发关也对齐（回来不再按旧条件出秦桧）', () => withFixedHost(async () => {
  const save = clone(W.open[QIN_DEBUT]);
  const paused = structuredClone(rt(save));
  for (const id of [QIN_DEBUT, QIN_JOIN]) {
    const event = paused.events.find(e => e.id === id);
    event.conditions = event.conditions.map(c => (c.path === NEW_CONDITION.path ? { ...OLD_CONDITION } : c));
  }
  save.系统 = { ...(save.系统 || {}), 扩展: { ...(save.系统?.扩展 || {}), mapEntryResume: { entryId: 'test', runtime: paused, position: structuredClone(save.角色.位置) } } };
  rt(save).modId = 'lyl.guangyang_canal';
  assert.equal(LR.repairStage07StatusConditions(save), 2);
  for (const id of [QIN_DEBUT, QIN_JOIN]) {
    assert.deepEqual(paused.events.find(e => e.id === id).conditions, stageOf(W.mods, id).scenario.events.find(e => e.id === id).conditions, id);
  }
  assert.equal(LR.repairStage07StatusConditions(save), 0, '幂等');
}));
