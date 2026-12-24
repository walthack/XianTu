// 总策划 2026-12-01 14:02 代定第 6、7、9 条，14:15 补充交办第 1、2 条。
// 6. 太泉圣果关：开场落在临安；「抵达苍澜镇」完成后落在苍澜镇（原先整关显示「汉·洛都」）。
// 7. 主角走地图到达的那一下，在队且在场的人当回合跟上。
// 9. 「河图带人离阵」配乐写死「秘境探幽」。
// 14:15-1. 「下首阳山」一拍改在首阳山发生、完成后落在舞都；按钮文字和不知舞都时的说法。
// 14:15-2. 元行健两拍、秦桧归入麾下、云如瑶私奔的按钮文字与对象。
// 16:40 剧情核对回执：股东大会改挂「临安收束」章；下首阳山一拍相关人物义纵换冯源（名册补冯源，义纵改挂云如瑶私奔）；
//   「出太泉、不知舞都」的说法补给模型的说明、axisBeat、目标，条件补「已传送离阵」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const saveOf = name => structuredClone(json(`tests/fixtures/checkpoints/${name}.json`).saves[0].存档数据);
const stageOf = id => json(`src/modules/scenarioMods/builtins/data/${id}.json`);
const XIAO_ZI = 'liuchao.character.xiao_zi';
const SHOUYANG_EVENT = 'lyl.event.han_shouyang_gaoyanei';

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, rows: [], atShouyang: null };
  for (let n = 0; n < 900 && rt(save).modId !== 'lyl.luoyang_cloud_secret'; n++) {
    const focus = R.getScenarioFocusEvent(rt(save))?.id;
    if (rt(save).modId === 'lyl.taiquan_sacred_fruit') out.rows.push({ focus, where: save.角色.位置.描述, actions: R.getCurrentStoryEventActions(save).map(a => a.actionId) });
    if (focus === SHOUYANG_EVENT && !out.atShouyang) out.atShouyang = structuredClone(save);
    save = step(save, mods, n).save;
  }
  return out;
});

test('太泉圣果关：临安几拍人在宋·临安，「抵达苍澜镇」做完落在太泉·苍澜镇，之后去火山口是太泉境内', () => {
  const where = Object.fromEntries(W.rows.filter(r => r.focus).map(r => [r.focus.replace('lyl.event.', ''), r.where]));
  for (const id of ['taiquan_sacred_fruit_01', 'taiquan_sacred_fruit_02', 'taiquan_sacred_fruit_03', 'sacred_against_lin', 'sacred_jin_drought',
    'taiquan_sacred_fruit_04', 'taiquan_sacred_fruit_05', 'taiquan_sacred_fruit_06', 'taiquan_sacred_fruit_07']) assert.equal(where[id], '宋·临安', id);
  const rowsOf = id => W.rows.filter(r => r.focus === `lyl.event.${id}`);
  for (const id of ['taiquan_sacred_fruit_08', 'taiquan_sacred_fruit_09']) for (const r of rowsOf(id)) assert.equal(r.where, '太泉·苍澜镇', id);
  assert.ok(!W.rows.some(r => r.where.startsWith('汉·')), '这一关不该再显示汉国地点');
  // 「抵达苍澜镇」之前不出「前往」（跨国的「前往」在页面上要开世界地图）。
  for (const r of W.rows.filter(r => r.focus !== 'lyl.event.taiquan_sacred_fruit_10')) assert.ok(!r.actions.some(id => id.startsWith('travel:')), r.focus);
  const crater = rowsOf('taiquan_sacred_fruit_10');
  assert.deepEqual(crater[0].actions, ['travel:lyl.location.taiquan_crater']);
  assert.equal(crater[0].where, '太泉·苍澜镇');
  assert.equal(crater.at(-1).where, '太泉·火山口');
});

test('「抵达苍澜镇」在临安发出时不出「跨国出行请先开地图」提示', () => {
  const stage = stageOf('lyl.taiquan_sacred_fruit');
  assert.equal(stage.scenario.opening.locationId, 'liuchao.location.linan');
  const event = stage.scenario.events.find(e => e.id === 'lyl.event.taiquan_sacred_fruit_07');
  assert.equal(event.arrivalLocationId, 'liuchao.location.canglan');
  assert.equal(event.locationId, undefined);
});

test('下首阳山：人在汉·首阳山直接出合同动作，按钮「下首阳山，去舞都」，做完落在汉·舞都', () => {
  const save = structuredClone(W.atShouyang);
  assert.equal(save.角色.位置.描述, '汉·首阳山');
  const actions = R.getCurrentStoryEventActions(save);
  assert.deepEqual(actions.map(a => a.actionId), ['descend_shouyang_to_wudu']);
  const shown = V.storyActionPresentation(actions[0], save);
  // 默认路线走过临安丰乐楼交易（知道舞都）：原句。
  // 名册补了冯源、填入的话里点到他，按钮的对象一栏跟着显示冯源。
  assert.equal(shown.label, '行动 · 冯源 · 下首阳山，去舞都');
  assert.equal(shown.playerLine, '我下首阳山，与冯源他们会合后讨了马匹，赶往舞都。');
  // 没做过丰乐楼交易（不知道舞都）：换按钮文字和填入的话，合同动作不变。
  const unaware = structuredClone(save), TRUCE = 'lyl.event.xiaoyingzhou_cement_truce';
  rt(unaware).chronicle = (rt(unaware).chronicle || []).filter(row => !String(row.id).endsWith(`.${TRUCE}`));
  rt(unaware).completedEventIds = rt(unaware).completedEventIds.filter(id => id !== TRUCE);
  const other = V.storyActionPresentation(R.getCurrentStoryEventActions(unaware)[0], unaware);
  assert.equal(other.actionId, 'descend_shouyang_to_wudu');
  assert.equal(other.label, '行动 · 冯源 · 下首阳山，找个镇子落脚');
  assert.equal(other.playerLine, '我下首阳山，与冯源他们会合后讨了马匹，先找个镇子落脚。');
  const told = V.resolveScenarioEventNarrative(rt(unaware).events.find(e => e.id === SHOUYANG_EVENT), rt(unaware).flags, undefined, rt(unaware), unaware);
  assert.equal(told.objective, '下首阳山，与冯源他们会合，再找个镇子落脚');
  assert.equal(told.axisBeat, '程宗扬出太泉后下首阳山，在山脚与冯源、高智商一行会合，随后往山下镇子落脚。');
  assert.match(told.description, /随他们先找个镇子落脚。$/);
  assert.doesNotMatch(told.description, /舞都|云如瑶/);
  const known = V.resolveScenarioEventNarrative(rt(save).events.find(e => e.id === SHOUYANG_EVENT), rt(save).flags, undefined, rt(save), save);
  assert.equal(known.objective, '下首阳山，与冯源他们会合，再赶往舞都');
  assert.match(known.description, /赶往舞都。$/);
  assert.equal(M.mapPreparationNotice(unaware, other.playerLine), undefined);
  assert.equal(M.mapPreparationNotice(save, shown.playerLine), undefined, '不该多出跨国提示');
  assert.ok(R.recordStoryEventStructuredAction(save, actions[0]).attempted);
  const after = R.advanceScenarioRuntime(save).saveData;
  assert.ok(rt(after).completedEventIds.includes(SHOUYANG_EVENT));
  assert.equal(after.角色.位置.描述, '汉·舞都');
  assert.equal(after.社交.关系[XIAO_ZI].当前位置.描述, '汉·舞都', '小紫当回合跟到舞都');
});

test('下首阳山的两种说法：知道舞都用原句，不知道舞都换按钮文字和填入的话；由边境入汉的说法不变', () => {
  const event = stageOf('lyl.taiquan_afterfall').scenario.events.find(e => e.id === SHOUYANG_EVENT);
  assert.equal(event.locationId, 'liuchao.location.shangyang_mountain');
  assert.equal(event.arrivalLocationId, 'liuchao.location.wudu');
  assert.equal(event.playerCompletionContract.actions[0].label, '下首阳山，去舞都');
  assert.deepEqual(event.narrativeVariants.map(v => [v.when.map(c => [c.path, c.operator, c.value]), v.actionLabel, v.actionText]), [
    [[['flags.branch.lyl.han_border_entry.active', 'eq', true]], undefined, undefined],
    [[['done.lyl.event.taiquan_portal_exit', 'eq', true], ['done.lyl.event.xiaoyingzhou_cement_truce', 'neq', true]], '下首阳山，找个镇子落脚', '我下首阳山，与冯源他们会合后讨了马匹，先找个镇子落脚。'],
  ]);
});

test('股东大会挂在「临安收束」章，事件先后和地点不变', () => {
  const stage = stageOf('lyl.taiquan_sacred_fruit'), [linan, canglan] = stage.scenario.chapters, id = n => `lyl.event.${n}`;
  assert.equal(linan.id, 'lyl.chapter.taiquan_sacred_fruit_linan_close');
  // 2026-12-02 何漪莲苍澜水果巷（可选拍，不在主线顺序上）照「不在 rail 上的拍挂首章」挂在本章末尾；股东大会仍是本章最后一个主线拍
  assert.equal(linan.eventIds.filter(x => x !== id('char_he_yilian_canglan_alley')).at(-1), id('taiquan_sacred_fruit_06'));
  assert.deepEqual(canglan.eventIds, ['07', '08', '09', '10'].map(n => id(`taiquan_sacred_fruit_${n}`)));
  assert.equal(stage.scenario.events.find(e => e.id === id('taiquan_sacred_fruit_06')).locationId, undefined);
  const focusOrder = [...new Set(W.rows.map(r => r.focus).filter(Boolean))].map(x => x.replace('lyl.event.', ''));
  assert.deepEqual(focusOrder.filter(x => /^taiquan_sacred_fruit_\d+$/.test(x)), ['01', '02', '03', '04', '05', '06', '07', '08', '09', '10'].map(n => `taiquan_sacred_fruit_${n}`));
});

test('下首阳山一拍相关人物是冯源不是义纵；名册有冯源；义纵挂在云如瑶私奔', () => {
  const stage = stageOf('lyl.taiquan_afterfall'), ev = id => stage.scenario.events.find(e => e.id === id);
  assert.deepEqual(ev(SHOUYANG_EVENT).relatedCharacterIds, ['liuchao.character.cheng_zongyang', XIAO_ZI, 'liuchao.character.shang_zhen_yu',
    'liuchao.character.feng_yuan', 'liuchao.character.gao_zhishang', 'liuchao.character.qing_mian_shou']);
  const feng = stage.canon.characters.filter(c => c.id === 'liuchao.character.feng_yuan');
  assert.equal(feng.length, 1);
  assert.deepEqual([feng[0].name, feng[0].locationId, feng[0].level], ['冯源', 'liuchao.location.shangyang_mountain', null]);
  assert.equal(stage.canon.characters.filter(c => c.id === 'lyl.character.np039').length, 1);
  assert.deepEqual(ev('lyl.event.taiquan_afterfall_06_beat').relatedCharacterIds, ['liuchao.character.cheng_zongyang', 'lyl.character.np039']);
});

test('元行健两拍、秦桧归入麾下、云如瑶私奔：按钮文字、对象、填入的话', () => {
  const s10 = stageOf('lcq.stage_10_jiangzhou_shadow_war').scenario.events, s07 = stageOf('lcq.stage_07_qingyuan_jiankang').scenario.events;
  const asked = s10.find(e => e.id === 'lcq.event.yuanxingjian_interrogated'), ended = s10.find(e => e.id === 'lcq.event.yuanxingjian_disposed');
  assert.equal(asked.presentation.targetLabel, '元行健');
  assert.deepEqual([asked.playerCompletionContract.actions[0].label, asked.playerCompletionContract.actions[0].actionText], ['审问元行健', '我把元行健拿下审问，要问出他听谁的。']);
  assert.equal(ended.presentation.targetLabel, '元行健');
  const join = s07.find(e => e.id === 'lcq.event.s07_qinhui_join').playerCompletionContract.actions[0];
  assert.deepEqual([join.label, join.actionText], ['把秦桧收入麾下', '我把秦桧收入麾下，听他改称主公。']);
  const elope = stageOf('lyl.taiquan_afterfall').scenario.events.find(e => e.id === 'lyl.event.taiquan_afterfall_06_beat').playerCompletionContract.actions[0];
  // 2026-12-22 国家线人物关系解耦（用户 12-21 19:15）：这一拍改成只演登门受阻，不再替玩家私奔
  assert.deepEqual([elope.label, elope.actionText], ['到云家登门，商议云如瑶的事', '我到云家登门，商议云如瑶的事。']);
});

test('「河图带人离阵」配乐写死秘境探幽', () => {
  const meta = json('src/modules/contentPacks/packs/taiquan/stage-meta.json').find(m => m.presentation?.events?.['lyl.event.pan_hetu_exit']);
  assert.equal(meta.presentation.events['lyl.event.pan_hetu_exit'].mood, 'explore');
  assert.match(readFileSync(new URL('../src/utils/musicLibrary.ts', import.meta.url), 'utf8'), /explore: \[\{ id: 'explore', title: '秘境探幽'/);
});

test('走地图到达的那一下：在队且在场的小紫当回合就在新地点，不用等下一回合推进', () => {
  const save = saveOf('formal-song-entry'), rel = save.社交.关系;
  T.syncPartyLocations(save);
  const from = save.角色.位置.locationId;
  assert.equal(rel[XIAO_ZI].当前位置.locationId, from);
  const locations = json('mod-kit/entity-catalog/locations.json').entries.map(e => e.id);
  const selection = locations.filter(id => id !== from).map(id => M.selectMapTravel(save, id)).find(Boolean);
  assert.ok(selection, '找得到一条可走的地图路线');
  assert.equal(M.settleMapTravel(save, selection), true);
  assert.notEqual(save.角色.位置.locationId, from);
  assert.equal(rel[XIAO_ZI].当前位置.locationId, save.角色.位置.locationId);
  assert.equal(rel[XIAO_ZI].当前位置.描述, save.角色.位置.描述);
});

// 总策划 2026-12-01 17:00 代定第 2、3 条：说法写了 mustReach 时主线合同的「本拍必须达成」跟着换；任务日志的目标也跟着说法换。
test('下首阳山不知舞都的说法：发给模型的「本拍必须达成」和任务日志的目标都换成落脚那一版；知道舞都的档不变', async () => {
  const { buildScenarioStoryPrompt } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
  const Q = await loadTs('../src/modules/scenarioMods/questLog.ts');
  const TRUCE = 'lyl.event.xiaoyingzhou_cement_truce';
  const known = structuredClone(W.atShouyang);
  const unaware = structuredClone(W.atShouyang);
  rt(unaware).completedEventIds = rt(unaware).completedEventIds.filter(id => id !== TRUCE);
  rt(unaware).chronicle = (rt(unaware).chronicle || []).filter(c => !String(c.id).endsWith(TRUCE));
  const must = save => buildScenarioStoryPrompt(save).match(/【Canon Rail·默认正典】本拍必须达成：([^\n]*)/)?.[1];
  const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
  const QC = GAME_NUMBERS.story.quest, prev = QC.enabled;
  const goal = save => { QC.enabled = true; try { return Q.questLogView(save, W.mods).current.find(e => e.eventId === SHOUYANG_EVENT)?.objective; } finally { QC.enabled = prev; } };

  assert.match(must(known), /随即赶往舞都/);
  assert.equal(goal(known), '下首阳山，与冯源他们会合，再赶往舞都');
  assert.equal(must(unaware), '程宗扬下首阳山，在山脚与冯源、哈迷蚩、青面兽和高智商一行会合，得知此地是汉国首阳山，讨了马匹，随冯源往山下镇子落脚。');
  assert.equal(goal(unaware), '下首阳山，与冯源他们会合，再找个镇子落脚');
  assert.doesNotMatch(buildScenarioStoryPrompt(unaware).match(/【Canon Rail·默认正典】[^\n]*/)[0], /赶往舞都/);
});
