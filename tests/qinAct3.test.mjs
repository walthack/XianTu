// 秦线第三幕「掌秦」Q-18～Q-22（07-秦.md §2-4、§6）：Q-18 二选一写路径回执；扶支 Q-19→Q-20（战）→Q-21（战）→Q-22 收束 resolved，
// 不扶支只走 Q-23 收束 unresolved；两支用 skipWhen 读 back_ji 回执互斥。Q-20／Q-21 打输＝现有通用战败结局（fatalEventIds），不写 lineOutcome。
// 用真实旧档夹具（qin-entry-ready：入秦阈值已达）读档、地图入秦，再逐拍走真实运行时与真实战斗宿主。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(
  "export async function load(url, context, next) { if (url.endsWith('.mp3')) return { format: 'module', source: 'export default ' + JSON.stringify(url), shortCircuit: true }; return next(url, context); }"));
const { loadTs } = await import('./loadTs.mjs');
const quiet = async fn => { const k = ['log', 'info', 'warn', 'error', 'debug'], o = k.map(x => console[x]); k.forEach(x => { console[x] = () => {}; }); try { return await fn(); } finally { k.forEach((x, i) => { console[x] = o[i]; }); } };

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const T = await loadTs('../src/modules/scenarioMods/actionTime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const L = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const { unwrapDadBundle } = await loadTs('../src/utils/dadBundle.ts');
const { isSaveDataV3, migrateSaveDataToLatest } = await loadTs('../src/utils/saveMigration.ts');
const { validateSaveDataV3 } = await loadTs('../src/utils/saveValidationV3.ts');
const fallback = await loadTs('../src/utils/saveLoadFallback.ts');
const repairs = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const calendar = await loadTs('../src/utils/calendarMigration.ts');
const host = await loadTs('../src/modules/sceneModule/host/controller.ts');
const ext = await loadTs('../src/modules/sceneModule/host/ext.ts');
const registry = await loadTs('../src/modules/sceneModule/contracts/registry.ts');
const sceneMod = await loadTs('../src/modules/sceneModule/index.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const { getMapEntryReturnOffer } = await loadTs('../src/modules/scenarioMods/mapEntryReturn.ts');
const { CANON_RAIL_PROFILES } = await loadTs('../src/modules/scenarioMods/canonRail.ts');

const QIN = 'lyg.qin_xianyang';
const XIANYANG = 'liuchao.location.xianyang';
const q = name => `liuchao.event.qin_${name}`;
const CHOOSE = q('act3_choose'), TRADE = q('act3_trade_route'), BAIQI = q('act3_baiqi'), RAID = q('raid_branch');
const OVERTHROW = q('close_overthrow'), DEFAULT = q('close_default');
const BACK_BRANCH = [TRADE, BAIQI, RAID, OVERTHROW];
const BACK = `${CHOOSE}.path.back_ji`, STAY = `${CHOOSE}.path.stay_out`;
const JADE = 'liuchao.item.xuanshui_jade', LEDGER = 'liuchao.item.guangyuan_secret_ledger';
const FAIL_COMBAT = 'lcq.ending.fail.combat';
const OLD_RAIL = ['hook_fangshi_rumor', 'enter_xianyang', 'find_xu', 'entry_camp', 'king_refuses', 'xu_auspice', 'new_year_banquet',
  'palace_sealed', 'succession_fight', 'purge_hunted', 'heimohai_message', 'xiaoling_villa', 'bo_family', 'close_default'].map(q);

const rt = save => save.世界.状态.剧本模组;
const read = key => JSON.parse(readFileSync(new URL(`./fixtures/qin-replay/${key}.json`, import.meta.url), 'utf8'));
function importBundle(bundle, name) {
  const unwrapped = unwrapDadBundle(bundle);
  assert.equal(unwrapped.payload.saves[0].存档名, name);
  const raw = unwrapped.payload.saves[0].存档数据;
  const save = isSaveDataV3(raw) ? raw : migrateSaveDataToLatest(raw).migrated;
  assert.equal(validateSaveDataV3(save).isValid, true);
  return save;
}
async function loadLikeGame(save, label) {
  const disk = JSON.parse(JSON.stringify(save));
  return quiet(async () => {
    const outcome = await fallback.validateLoadedSave('qin-act3', label, disk, { keep: 0, readBackup: async () => null });
    assert.equal(outcome.status, 'ok', `${label} 读档校验未通过`);
    repairs.applyLoadRepairs(outcome.data);
    calendar.migrateCalendar(outcome.data);
    return outcome.data;
  });
}
function sceneOn() { globalThis.location = { search: '?sceneModule=on', hostname: 'localhost', href: 'http://localhost/?sceneModule=on' }; }
function sceneOff() { delete globalThis.location; }

/** 记下每次同步后出现过的激活拍。 */
function track(save, seen) { for (const id of rt(save).activeEventIds) seen.add(id); return save; }

/** 当前主拍走一次真实合同动作（可指定动作 id），结算片刻、再同步。 */
function beat(save, seen, tag, actionId) {
  let s = track(R.advanceScenarioRuntime(save).saveData, seen);
  const focus = R.getScenarioFocusEvent(rt(s));
  const actions = R.getCurrentStoryEventActions(s);
  const action = actionId ? actions.find(a => a.actionId === actionId)
    : actions.find(a => focus?.playerCompletionContract?.actions.some(c => c.id === a.actionId)) || actions[0];
  assert.ok(action, `${tag}：${focus?.id} 没有可走的动作${actionId ? ' ' + actionId : ''}`);
  const receipt = R.recordStoryEventStructuredAction(s, action);
  assert.equal(receipt.completed, true, `${tag}：${JSON.stringify(receipt)}`);
  T.settleActionTime(s, { action_time: { tier: '片刻' } }, { timeActionId: `qin-act3-test:${tag}` }, null, false, false);
  return { save: track(R.advanceScenarioRuntime(s).saveData, seen), focus: focus?.id ?? null };
}

/** 读入秦阈值已达的旧档、地图入秦，走到 Q-18 成为主拍为止。 */
async function toChoose(seen, strip = false) {
  let save = await loadLikeGame(importBundle(read('qin-entry-ready'), '秦线旧档-入秦阈值已达-口信已记下'), 'qin-entry-ready');
  assert.equal(await quiet(async () => M.settleMapTravel(save, M.selectMapTravel(save, XIANYANG))), true);
  for (let n = 0; n < 40 && R.getScenarioFocusEvent(rt(R.advanceScenarioRuntime(save).saveData))?.id !== CHOOSE; n++) {
    save = (await quiet(async () => beat(save, seen, 'pre-' + n))).save;
  }
  save = track(R.advanceScenarioRuntime(save).saveData, seen);
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, CHOOSE, 'Q-17 之后轮到 Q-18');
  assert.ok(rt(save).completedEventIds.includes(q('bo_family')));
  if (strip) for (const e of rt(save).events) delete e.skipWhen;
  return save;
}

const deps = save => { let current = save; return { get save() { return current; }, deps: { persist: async s => { current = structuredClone(s); } } }; };
function force(save, action, defense) { ext.activeScene(save).state.forced = { action: Array(40).fill(action), defense: Array(200).fill(defense) }; }

/** 当前主拍是战斗拍：开战，按 win/lose 收场。返回收场后的存档。 */
async function fight(save, seen, eventId, contractId, text, kind) {
  const h = deps(save);
  const cand = host.sceneCandidate(h.save);
  assert.equal(cand?.contract.meta.id, contractId, `${eventId} 挂上 ${contractId}`);
  assert.equal(R.recordStoryEventStructuredAction(h.save, cand.selection).reason, 'scene_module_required', '不能绕开战斗直接推进');
  await quiet(() => host.submitSceneInput(h.save, text, h.deps));
  assert.ok(ext.activeScene(h.save), '进入场面');
  if (kind === 'win') {
    force(h.save, 20, 20);
    for (let n = 0; n < 12 && ext.activeScene(h.save); n++) {
      if (!ext.activeScene(h.save).pending) await quiet(() => host.submitSceneInput(h.save, text, h.deps));
      await quiet(() => host.confirmSceneAction(h.save, h.deps));
    }
  } else {
    const a = ext.activeScene(h.save); a.state.status = 'decided'; a.state.outcome = { kind: 'lose', reason: 'fixture defeat' };
    await quiet(() => host.finishScene(h.save, h.deps));
  }
  assert.equal(ext.readExt(h.save).history.at(-1)?.outcome, kind);
  assert.equal(ext.activeScene(h.save), null);
  if (kind === 'win') {
    assert.ok(rt(h.save).completedEventIds.includes(eventId), `${eventId} 赢了算完成`);
    return track(R.advanceScenarioRuntime(h.save).saveData, seen);
  }
  return h.save;
}

/** 选扶，走到 Q-20 成为主拍。 */
async function toBaiqi(seen, strip = false) {
  let save = await toChoose(seen, strip);
  save = (await quiet(async () => beat(save, seen, 'choose', 'back_gongzi_ji'))).save;
  assert.equal(Boolean(rt(save).pathReceipts?.[BACK]), true);
  assert.equal(rt(save).pathReceipts?.[STAY], undefined);
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, TRADE, '扶：Q-18 之后轮到 Q-19');
  save = (await quiet(async () => beat(save, seen, 'trade'))).save;
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, BAIQI, 'Q-19 之后轮到 Q-20');
  return save;
}

test('合同：两场战斗挂在 Q-20／Q-21，败局写现有通用战败结局；Q-21 赢发玄水玉与密档', () => {
  const a = registry.sceneContractById('combat.qin.baiqi_camp'), b = registry.sceneContractById('combat.qin.branch_raid');
  assert.equal(registry.sceneContractForEvent(BAIQI)?.meta.id, 'combat.qin.baiqi_camp');
  assert.equal(registry.sceneContractForEvent(RAID)?.meta.id, 'combat.qin.branch_raid');
  for (const c of [a, b]) {
    const lint = sceneMod.lintContract(c); assert.deepEqual(lint.errors, []); assert.deepEqual(lint.warnings, []);
    assert.deepEqual(c.defeat.outcome, { type: 'ending', endingId: FAIL_COMBAT });
  }
  assert.deepEqual(b.closing.win.rewards.map(r => r.itemId), [JADE, LEDGER]);
  assert.deepEqual(a.closing.win.rewards, []);
  assert.ok(!/小玲儿|岳霏/.test(JSON.stringify([a, b])), '合同正文不点小玲儿、不点岳霏');
});

async function runBack(strip = false) {
  sceneOn();
  try {
  const seen = new Set();
  let save = await toBaiqi(seen, strip);
  save = await fight(save, seen, BAIQI, 'combat.qin.baiqi_camp', '我攻击死士', 'win');
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, RAID, 'Q-20 赢后轮到 Q-21');
  save = await fight(save, seen, RAID, 'combat.qin.branch_raid', '我攻击龙宸杀手', 'win');
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, OVERTHROW, 'Q-21 赢后轮到 Q-22');
  save = (await quiet(async () => beat(save, seen, 'overthrow'))).save;
  const s = rt(save);
  assert.deepEqual(s.completedEventIds.slice(-6), [q('bo_family'), CHOOSE, ...BACK_BRANCH]);
  assert.equal(s.completedEventIds.includes(DEFAULT), false);
  assert.equal(seen.has(DEFAULT), false, 'Q-23 从未激活');
  assert.equal(s.flags['event.qin_close_default.void'], true, 'Q-23 被 skipWhen 作废');
  assert.equal(s.flags['line.qin.outcome'], 'resolved');
  assert.equal(L.resolveLedgerPath('line.qin.outcome', s, save).value, 'resolved');
  for (const item of [JADE, LEDGER]) assert.equal(L.resolveLedgerPath(`item.${item}.held`, s, save).value, true, item);
  assert.equal(s.gameOver ?? false, false);
  assert.deepEqual(s.activeEventIds, []);
  const rail = CANON_RAIL_PROFILES.find(p => p.modId === QIN).orderedEventIds;
  assert.ok(rail.every(id => s.completedEventIds.includes(id) || s.flags[`event.${id.replace('liuchao.event.', '')}.void`] === true), '整轨都已结算');
  assert.equal(s.currentChapterId, null, '四章都已完成');
  assert.ok(getMapEntryReturnOffer(save), '关已走完，可回主链（秦关 nextStageId 为空，走 mapEntryReturn）');
  assert.ok(s.completedChapterIds.includes('lyg.chapter.qin_xianyang_act3'));
  } finally { sceneOff(); }
}
test('① 选扶：Q-18→Q-19→Q-20 赢→Q-21 赢→Q-22；resolved、Q-23 未出现、两件物品入包、关可正常出', () => runBack());

async function runStay(strip = false) {
  const seen = new Set();
  let save = await toChoose(seen, strip);
  save = (await quiet(async () => beat(save, seen, 'choose', 'stay_out_of_court'))).save;
  assert.equal(Boolean(rt(save).pathReceipts?.[STAY]), true);
  assert.equal(rt(save).pathReceipts?.[BACK], undefined);
  assert.equal(R.getScenarioFocusEvent(rt(save))?.id, DEFAULT, '不扶：Q-18 之后直接轮到 Q-23');
  save = (await quiet(async () => beat(save, seen, 'default'))).save;
  const s = rt(save);
  assert.deepEqual(s.completedEventIds.slice(-3), [q('bo_family'), CHOOSE, DEFAULT]);
  for (const id of BACK_BRANCH) {
    assert.equal(seen.has(id), false, `${id} 从未激活`);
    assert.equal(s.completedEventIds.includes(id), false);
  }
  assert.equal(s.flags['line.qin.outcome'], 'unresolved');
  for (const item of [JADE, LEDGER]) assert.notEqual(L.resolveLedgerPath(`item.${item}.held`, s, save).value, true, item);
  assert.deepEqual(s.activeEventIds, []);
  assert.equal(s.currentChapterId, null);
  assert.ok(getMapEntryReturnOffer(save));
}
test('② 选不扶：Q-18→Q-23；unresolved，扶支四拍从未出现', () => runStay());

for (const [label, lose] of [['Q-20', BAIQI], ['Q-21', RAID]]) {
  test(`③ ${label} 打输：游戏结束、结局为现有通用战败结局、不写 lineOutcome`, async t => {
    t.after(sceneOff);
    sceneOn();
    const seen = new Set();
    let save = await toBaiqi(seen);
    if (lose === RAID) save = await fight(save, seen, BAIQI, 'combat.qin.baiqi_camp', '我攻击死士', 'win');
    const contractId = lose === BAIQI ? 'combat.qin.baiqi_camp' : 'combat.qin.branch_raid';
    save = await fight(save, seen, lose, contractId, lose === BAIQI ? '我攻击死士' : '我攻击龙宸杀手', 'lose');
    const s = rt(save);
    assert.equal(s.gameOver?.endingId, FAIL_COMBAT);
    assert.equal(s.gameOver?.sourceEventId, lose);
    assert.equal(s.flags['line.qin.outcome'], undefined, '不写 lineOutcome');
    assert.equal(s.completedEventIds.includes(OVERTHROW), false);
    assert.equal(s.completedEventIds.includes(DEFAULT), false);
    if (lose === BAIQI) for (const item of [JADE, LEDGER]) assert.notEqual(L.resolveLedgerPath(`item.${item}.held`, s, save).value, true);
  });
}

test('④ 反例：摘掉存档里各拍的 skipWhen 后，①② 的互斥断言会红', async () => {
  await assert.rejects(() => runStay(true), /Q-18 之后直接轮到 Q-23/);
  await assert.rejects(() => runBack(true), /Q-23 从未激活|Q-23 被 skipWhen 作废/);
});

test('⑤ 旧档：已在秦关中段的存档（事件表烘焙、没有第三幕新拍）按旧事件表走完，不卡、不插新拍、写 unresolved', async () => {
  let save = await loadLikeGame(importBundle(read('qin-rail-mid'), '秦线旧档-秦关中段'), 'qin-rail-mid');
  const baked = rt(save).events.map(e => e.id);
  assert.equal(baked.includes(CHOOSE), false, '旧档烘焙的事件表里没有 Q-18');
  assert.ok(CANON_RAIL_PROFILES.find(p => p.modId === QIN).orderedEventIds.includes(CHOOSE), '实时 rail 里有 Q-18');
  const seen = new Set();
  for (let n = 0; n < 40 && !rt(save).completedEventIds.includes(DEFAULT); n++) save = (await quiet(async () => beat(save, seen, 'old-' + n))).save;
  const s = rt(save);
  assert.deepEqual(s.completedEventIds, OLD_RAIL);
  for (const id of [CHOOSE, ...BACK_BRANCH]) assert.equal(seen.has(id), false, `${id} 没被插进旧档`);
  assert.equal(s.events.some(e => e.id === CHOOSE), false);
  assert.equal(s.flags['line.qin.outcome'], 'unresolved');
  assert.deepEqual(s.activeEventIds, []);
  assert.equal(s.currentChapterId, null);
});
