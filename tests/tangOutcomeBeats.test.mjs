// 唐线结局判定 PR 2、3：终关 _14 与 _15 之间的三拍（上清观定议、宣平坊阻僧、大明宫廷议呈请）与进行中旧档兼容。
// 全部走正式接口：从正式创角或真实样本 lines-replay/tang-mid 沿主轨推进进终关，逐拍点合同动作；不手填公开结果旗标、不改完成列表。
// 旧档夹具 fixtures/tang-outcome/old-endgame-*.json 由基线（无三拍）代码从同一样本推进得到，见各文件 generatedBy。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { formalNewSave, rt, step, loadMainlineMods, withFixedHost } from './mainlineWalker.mjs';

const mod = name => loadTs(`../src/modules/scenarioMods/${name}.ts`);
const R = await mod('runtime'), I = await mod('strictInitializer'), T = await mod('actionTime');
const CR = await mod('canonRail'), ME = await mod('mapEntries'), MR = await mod('mapEntryReturn');
const { lineClosed, lineOutcomeEpilogues, syncLineOutcomes, readLineOutcome } = await mod('lineOutcomes');
const { worldEventViews, startWorldEvent } = await mod('worldEvents');
const { isInParty } = await mod('partyLedger');
const { formatQuestCompass, storyActionPresentation } = await mod('eventNarrativeView');
const { publicResultViews } = await mod('publicResults');
const { applyLoadRepairs, syncPackRailBeats } = await mod('loadRepairs');
const { validateSaveDataV3 } = await loadTs('../src/utils/saveValidationV3.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const fixture = async path => (await read(`./fixtures/${path}.json`)).saves[0].存档数据;

const TAN = 'lyg.character.tan_changyuan';
const STAGE = 'lyg.shituolin_endgame', E = id => `lyg.event.${id}`;
const B1 = E('tang_taiyi_shangqing_visit'), B2 = E('tang_fanmi_daciensi_confront'), B3 = E('tang_daming_state_religion');
const BEATS = [B1, B2, B3], E14 = E('shituolin_endgame_14_beat'), E15 = E('shituolin_endgame_15_beat');
const FLAG = { pledge: 'branch.tangPublic.pledge', rebuff: 'branch.tangPublic.rebuff', petition: 'branch.tangPublic.petition' };
const numbers = (await read('../mod-kit/numbers-progress.json')).story.tangOutcome;
const builtin = await read(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`);
const beatsOf = () => CONTENT_PACKS.overlays.find(o => o.stageId === STAGE && o.events.some(e => e.id === B1)).events;
const mods = [...await loadMainlineMods(), ...CONTENT_PACKS.stages];
const focusId = save => R.getScenarioFocusEvent(rt(save))?.id;
const offered = save => R.getCurrentStoryEventActions(save).map(a => a.actionId);
const results = save => Object.fromEntries(Object.entries(FLAG).map(([key, flag]) => [key, rt(save).flags[flag]]));

let clock = 0;
/** 点当前拍的一个合同动作；人不在本拍地点时先走正式的移动动作。返回 { save, settlement }。 */
function act(save, actionId) {
  for (let n = 0; n < 3; n++) {
    const actions = R.getCurrentStoryEventActions(save);
    const action = actions.find(a => a.actionId === actionId) || actions.find(a => a.actionId.startsWith('travel:'));
    assert.ok(action, `${actionId} 不在当前可选动作里：${actions.map(a => a.actionId).join('、')}`);
    const settlement = R.recordStoryEventStructuredAction(save, action);
    assert.ok(settlement.attempted, JSON.stringify(settlement));
    T.settleActionTime(save, { action_time: { tier: '片刻' } }, { timeActionId: `tang-outcome:${clock++}` }, null, false, false);
    save = R.advanceScenarioRuntime(save).saveData;
    if (action.actionId === actionId) return { save, settlement };
  }
  assert.fail(`${actionId} 没有轮到`);
}
/** 走到指定拍成为当前拍（移动到场后、能看到本拍合同动作）。 */
function arrive(save, eventId) {
  for (let n = 0; n < 4 && offered(save).some(id => id.startsWith('travel:')); n++) save = act(save, offered(save).find(id => id.startsWith('travel:'))).save;
  assert.equal(focusId(save), eventId);
  return save;
}
function walkUntil(save, done, limit = 400) {
  for (let n = 0; n < limit && !done(save); n++) save = step(save, mods, 9000 + n).save;
  assert.ok(done(save), '主轨没有走到预期位置');
  return save;
}
const serialized = value => JSON.parse(JSON.stringify(value));
/** 存读一次：序列化后走读档修复。 */
function reload(save) {
  const loaded = serialized(save);
  applyLoadRepairs(loaded);
  return loaded;
}
const tier = save => readLineOutcome(rt(save).flags, 'tang');
const festivalCard = save => worldEventViews(save).find(card => card.id === 'heimohaiFestival');
function checkFestival(save, expected) {
  const card = festivalCard(save);
  assert.equal(card.view.available, true);
  assert.equal(card.view.blocked, '');
  const choice = { source: 'player', actionId: card.actionId };
  assert.equal(startWorldEvent(save, card.id, choice).ok, true);
  assert.equal(save.系统.扩展.festivalStarted, true);
  assert.equal(tier(save), expected);
  assert.equal(startWorldEvent(save, card.id, choice).ok, false);
  const first = reload(save);
  assert.equal(tier(first), expected);
  assert.deepEqual(rt(reload(first)).flags, rt(first).flags);
}
const finish15 = save => walkUntil(save, s => rt(s).completedEventIds.includes(E15), 12);

// 真实样本推进一次，各用例从同一个「_14 已过、拍 1 刚轮到」的检查点克隆。
const walked = await withFixedHost(async () => {
  let save = await fixture('lines-replay/tang-mid');
  const stages = [rt(save).modId];
  save = walkUntil(save, s => {
    if (stages.at(-1) !== rt(s).modId) stages.push(rt(s).modId);
    return rt(s).modId === STAGE && rt(s).completedEventIds.includes(E14);
  }, 3000);
  return { save, stages };
});
const atBeat1 = () => structuredClone(walked.save);

test('三拍经唐包挂进终关主轨：原 16 拍顺序不变，三拍在 _14 与 _15 之间；登记三项公开结果，末拍判档、不动计数点', () => {
  const rail = CONTENT_PACKS.rails.find(r => r.modId === STAGE);
  const old = builtin.scenario.events.map(e => e.id);
  assert.equal(rail.orderedEventIds.length, 19);
  assert.deepEqual(rail.orderedEventIds.slice(-5), [E14, ...BEATS, E15]);
  const original = rail.orderedEventIds.filter(id => !BEATS.includes(id));
  assert.equal(original.length, 16);
  assert.ok(original.every(id => old.includes(id)));
  assert.deepEqual(original, [...Array.from({ length: 13 }, (_, i) => E(`shituolin_endgame_${String(i + 1).padStart(2, '0')}_beat`)), E('shituolin_endgame_title_daduhu'), E14, E15]);
  assert.deepEqual(original.slice(-4), [E('shituolin_endgame_13_beat'), E('shituolin_endgame_title_daduhu'), E14, E15]);
  assert.deepEqual(rail.contracts.map(c => c.eventId), rail.orderedEventIds);
  assert.deepEqual(CONTENT_PACKS.publicResults.map(d => [d.eventId, d.flag, d.stageId, d.lineId]),
    BEATS.map((id, i) => [id, Object.values(FLAG)[i], STAGE, 'tang']));
  const tang = CONTENT_PACKS.nationLines.find(x => x.lineId === 'tang');
  const { eventId, groups } = tang.outcomeJudgement;
  assert.equal(eventId, E15);
  assert.deepEqual(groups.map(g => [g.id, g.passScore, g.items.map(i => [i.id, i.weight])]),
    [['petition', 1, [['petition', 1]]], ['footing', 1, [['pledge', 1], ['rebuff', 1]]]]);
  for (const item of groups.flatMap(g => g.items)) {
    assert.deepEqual(item.when, [{ path: 'flags.' + FLAG[item.id], operator: 'eq', value: true }]);
  }
  const compass = CONTENT_PACKS.lineCompass.lines.find(l => l.lineId === 'tang');
  assert.deepEqual(compass.closedWhen, [{ path: 'done.lyg.event.buddhist_conspiracy_11_beat', operator: 'eq', value: true }], '收束计数点仍是甘露 11');
  // _15 原审讯合同零改动：加载后的事件与内置关原件一字不差。
  const loaded = mods.find(m => m.manifest.id === STAGE);
  assert.deepEqual(loaded.scenario.events.find(e => e.id === E15), builtin.scenario.events.find(e => e.id === E15));
  assert.deepEqual(loaded.scenario.chapters.at(-1).eventIds.slice(-3), BEATS);
});

test('每拍都有属性快路、不看属性的准备慢路和主动放弃；门槛取自数值配置并写在按钮上；锦囊与卓云君只是准备入口', () => {
  const thresholds = [];
  for (const event of beatsOf()) {
    const contract = event.playerCompletionContract, actions = contract.actions;
    assert.equal(event.critical, true);
    assert.equal(event.conditions, undefined, '必经拍，不设人物线或他国线前置条件');
    assert.deepEqual([contract.kind, contract.settleOn], ['local_condition', ['success', 'failure']]);
    const attr = a => (a.successWhen || []).filter(c => c.path.startsWith('attr.'));
    const fast = actions.filter(a => attr(a).length);
    assert.ok(fast.length >= 1);
    for (const a of fast) {
      assert.equal(a.kind, undefined);
      assert.equal(a.requiresPreparation, undefined);
      assert.equal(a.unmetOutcome, 'failure', '检定未过也结拍');
      assert.equal(attr(a).length, 1);
      assert.ok(a.label.includes(`${attr(a)[0].path === 'attr.charm' ? '魅力' : '心性'} ${attr(a)[0].value} 以上`), a.label);
      thresholds.push(attr(a)[0].value);
    }
    const prepares = actions.filter(a => a.kind === 'prepare');
    assert.ok(prepares.some(p => !attr(p).length && actions.some(a => a.kind !== 'prepare' && a.requiresPreparation?.includes(p.grantsPreparation) && !attr(a).length)));
    assert.ok(event.consequences.some(c => c.value === false && c.textKey.endsWith('.declined')));
    // 准备动作不写公开结果；每条绑定都指向会结拍的动作。
    assert.ok(event.consequences.every(c => c.kind === 'publicResult' && actions.find(a => a.id === c.actionId).kind !== 'prepare'));
    // 条件只读玩家看得见的东西：属性、背包、在队，以及前两拍自己的公开结果。
    const paths = actions.flatMap(a => [...(a.successWhen || []), ...(a.visibleWhen || [])].map(c => c.path));
    assert.ok(paths.every(p => /^(attr\.(charm|temperament)|item\.lcq\.item\.jin_nang\.held|party\.liuchao\.character\.zhuo_yunjun|flags\.branch\.tangPublic\.(pledge|rebuff)|flags\.event\.tang_\w+\.done)$/.test(p)), paths.join(' '));
  }
  assert.deepEqual(thresholds, [numbers.pledgeTemperament, numbers.rebuffCharm, numbers.rebuffTemperament, numbers.petitionPledgeOnlyTemperament, numbers.petitionRebuffOnlyCharm]);
  const beat1 = beatsOf()[0].playerCompletionContract.actions;
  for (const id of ['present_wangzhe_pouch', 'invoke_zhuo_yunjun_intro']) assert.equal(beat1.find(a => a.id === id).kind, 'prepare');
  assert.deepEqual(beat1.find(a => a.id === 'invoke_zhuo_yunjun_intro').requiresPresentCharacterIds, ['liuchao.character.zhuo_yunjun']);
});

test('终关补了长安上清观（与汉线北邙山上清观是两处）、大明宫和五名角色引用；三拍引用都在关内', () => {
  const locations = new Map(builtin.canon.locations.map(l => [l.id, l])), characters = new Set(builtin.canon.characters.map(c => c.id));
  assert.equal(locations.get('lyg.location.shangshenguan').name, '长安上清观');
  assert.equal(locations.get('lyg.location.shangshenguan').country, '唐');
  assert.ok(!locations.has('lyl.location.shangshenguan'));
  assert.ok(locations.has('lyg.location.daming_palace'));
  for (const id of [TAN, 'liuchao.character.zhao_gui_zhen', 'liuchao.character.li_yan', 'liuchao.character.xin_yong', 'lyg.character.shi_temeipu']) assert.ok(characters.has(id), id);
  for (const event of beatsOf()) {
    assert.ok(locations.has(event.locationId), event.locationId);
    assert.equal(event.relatedCharacterIds.filter(id => id === TAN).length, 1);
    assert.ok(event.relatedCharacterIds.every(id => characters.has(id)));
  }
  assert.deepEqual(beatsOf().map(e => e.locationId), ['lyg.location.shangshenguan', 'liuchao.location.changan', 'lyg.location.daming_palace']);
});

test('谭长元补卡、出生年、总表、终关和尾声同名，手工补卡不重复写源卡出生年表', async () => {
  const supplements = await read('../mod-kit/character-registry-supplements.json');
  const registry = await read('../src/modules/scenarioMods/builtins/character-registry.json');
  const years = await read('../mod-kit/character-birth-years.json');
  const [card] = supplements.characters.filter(c => c.id === TAN);
  assert.deepEqual(registry.characters.filter(c => c.id === TAN), [card]);
  assert.equal(card.canonicalName, '谭长元');
  assert.equal(card.staticProfile.birthYear, 202);
  assert.equal(card.birthYearBasis, '用户定');
  assert.ok(!years.entries.some(c => c.id === TAN));
  assert.equal(builtin.canon.characters.find(c => c.id === TAN).name, card.canonicalName);
  assert.ok(CONTENT_PACKS.texts['tang.outcome.resolved'].includes(card.canonicalName));
});

const beat = (runtime, id) => runtime.events.find(e => e.id === id);
// 模拟三拍已上线、谭长元尚未建卡的旧档，从这里走正式动作，避免先给他记上相识。
function beforeTanCard(...otherMissing) {
  const save = atBeat1(), runtime = rt(save);
  const missing = new Set([TAN, ...otherMissing]);
  runtime.canon.characters = runtime.canon.characters.filter(c => !missing.has(c.id));
  for (const id of BEATS) {
    const event = beat(runtime, id);
    event.relatedCharacterIds = event.relatedCharacterIds.filter(c => !missing.has(c));
  }
  return save;
}

test('旧档：三拍已在、上清观已准备，补齐谭长元及三拍引用，连读不重复、不重置准备', () => withFixedHost(async () => {
  const old = act(arrive(beforeTanCard(), B1), 'present_wangzhe_pouch').save;
  const save = reload(old);
  assert.ok(validateSaveDataV3(save).isValid);
  assert.equal(rt(save).canon.characters.filter(c => c.id === TAN).length, 1);
  for (const id of BEATS) assert.equal(rt(save).events.find(e => e.id === id).relatedCharacterIds.filter(c => c === TAN).length, 1);
  assert.deepEqual(rt(save).eventActionStates, rt(old).eventActionStates);
  assert.deepEqual(rt(reload(save)), rt(save));
  assert.equal(results(act(save, 'seal_taiyi_pledge_by_pouch').save).pledge, true);
}));

test('旧档：三拍按来源顺序补引用，首拍罗盘与新档一致', () => {
  const current = rt(atBeat1()), loaded = rt(reload(beforeTanCard()));
  for (const id of BEATS) assert.deepEqual(beat(loaded, id).relatedCharacterIds, beat(current, id).relatedCharacterIds);
  const compass = formatQuestCompass(beat(loaded, B1), loaded);
  assert.match(compass, /见赵归真 · 见谭长元/);
  assert.equal(compass, formatQuestCompass(beat(current, B1), current));
});

test('旧档：已有三拍只补谭长元，缺失的赵归真不补，档内额外引用保留', () => {
  const zhao = 'liuchao.character.zhao_gui_zhen', extra = 'liuchao.character.li_yan';
  const old = beforeTanCard(zhao);
  beat(rt(old), B1).relatedCharacterIds.push(extra);
  const loaded = rt(reload(old));
  assert.deepEqual(loaded.canon.characters.filter(c => c.id !== TAN), rt(old).canon.characters);
  for (const source of beatsOf()) {
    const expected = source.relatedCharacterIds.filter(id => id !== zhao);
    if (source.id === B1) expected.push(extra);
    assert.deepEqual(beat(loaded, source.id).relatedCharacterIds, expected);
  }
});

function checkPartialRepair(before, after) {
  assert.ok(before.completedEventIds.includes(B1));
  assert.deepEqual(beat(after, B1), beat(before, B1));
  assert.deepEqual(after.acquaintances, serialized(before.acquaintances));
  for (const id of [B2, B3]) {
    assert.deepEqual(beat(after, id).relatedCharacterIds, beatsOf().find(e => e.id === id).relatedCharacterIds);
  }
}

test('旧档：首拍已完成，只补后两拍，首拍和相识账本原样保留', () => withFixedHost(async () => {
  const old = act(beforeTanCard(), 'decline_taiyi_pledge').save;
  checkPartialRepair(rt(old), rt(reload(old)));
}));

test('旧档：三拍已结、_15 未结，读档不补卡，推进末拍也不追记谭长元相识', () => withFixedHost(async () => {
  let old = beforeTanCard();
  for (const action of ['decline_taiyi_pledge', 'yield_avenue_to_fanmi', 'decline_state_religion_petition']) old = act(old, action).save;
  assert.equal(focusId(old), E15);
  assert.deepEqual(rt(old).completedEventIds.slice(-3), BEATS);
  const loaded = reload(old);
  assert.deepEqual(rt(loaded).events, rt(old).events);
  assert.deepEqual(rt(loaded).canon.characters, rt(old).canon.characters);
  assert.deepEqual(rt(loaded).acquaintances, serialized(rt(old).acquaintances));
  const finished = finish15(loaded);
  assert.equal(rt(finished).acquaintances[TAN], undefined);
  assert.deepEqual(rt(finished).acquaintances, rt(finish15(serialized(old))).acquaintances);
}));

test('旧档：已提交待入账和场外结算都不改，只补未结的第三拍', () => withFixedHost(async () => {
  const old = arrive(beforeTanCard(), B1);
  const action = R.getCurrentStoryEventActions(old).find(a => a.actionId === 'decline_taiyi_pledge');
  assert.equal(R.recordStoryEventStructuredAction(old, action).completed, true);
  assert.ok(!rt(old).completedEventIds.includes(B1) && rt(old).eventActionStates[B1].readyAtTurn !== undefined);
  // 场外状态单独构造，三拍在正常主轨中均为必经拍。
  (rt(old).offscreenResolvedEventIds ??= []).push(B2);
  const loaded = rt(reload(old));
  for (const id of [B1, B2]) assert.deepEqual(beat(loaded, id), beat(rt(old), id));
  assert.deepEqual(loaded.acquaintances, serialized(rt(old).acquaintances));
  assert.deepEqual(beat(loaded, B3).relatedCharacterIds, beat(rt(atBeat1()), B3).relatedCharacterIds);
}));

test('旧档：首拍完成后入秦，返回快照和回到终关后都只补后两拍', () => withFixedHost(async () => {
  const old = act(beforeTanCard(), 'decline_taiyi_pledge').save;
  const entered = I.transitionToMapEntryStage(old, CONTENT_PACKS.mapEntries.find(e => e.id === 'qin'), mods);
  assert.ok(entered.ok, entered.reason);
  const saved = entered.saveData.系统.扩展.mapEntryResume.runtime;
  const loaded = reload(entered.saveData);
  checkPartialRepair(saved, loaded.系统.扩展.mapEntryResume.runtime);
  const back = finishQinAndReturn(loaded);
  assert.equal(focusId(back), B2);
  assert.deepEqual(beat(rt(back), B1), beat(saved, B1));
  assert.equal(rt(back).acquaintances[TAN], undefined);
  assert.ok(beat(rt(back), B2).relatedCharacterIds.includes(TAN));
}));

test('真实主轨：受封、_14 之后依次是三拍再到 _15；全走准备慢路三项都办成，末拍判解决', () => withFixedHost(async () => {
  assert.deepEqual(walked.stages.at(-1), STAGE);
  assert.deepEqual(rt(walked.save).completedEventIds.slice(-2), [E('shituolin_endgame_title_daduhu'), E14]);
  let save = arrive(atBeat1(), B1);
  assert.equal(save.角色.位置.描述, '唐·长安上清观');
  assert.equal(save.角色.位置.locationId, 'lyg.location.shangshenguan');
  // 卓云君现在没有入队途径：引见入口与它的收束都不出现。王哲锦囊在背包里，入口出现。
  assert.deepEqual(offered(save), ['collect_daoist_signatures', 'present_wangzhe_pouch', 'convince_tan_by_cultivation', 'decline_taiyi_pledge']);
  let r = act(save, 'collect_daoist_signatures');
  assert.equal(r.settlement.completed, false);
  assert.deepEqual(results(r.save), { pledge: undefined, rebuff: undefined, petition: undefined }, '准备不结拍、不写结果');
  save = reload(r.save); // 准备之后存读，准备进度还在
  assert.ok(offered(save).includes('seal_taiyi_pledge_by_signatures'));
  r = act(save, 'seal_taiyi_pledge_by_signatures');
  assert.deepEqual([r.settlement.completed, r.settlement.outcome], [true, 'success']);
  save = reload(r.save); // 两拍之间存读
  save = arrive(save, B2);
  assert.deepEqual(offered(save), ['verify_palace_altar_and_xinyong', 'persuade_xinyong_publicly', 'hold_avenue_by_authority', 'yield_avenue_to_fanmi']);
  save = act(save, 'verify_palace_altar_and_xinyong').save;
  save = act(save, 'expose_fanmi_with_evidence').save;
  save = arrive(reload(save), B3);
  assert.equal(save.角色.位置.描述, '唐·大明宫');
  assert.deepEqual(offered(save), ['petition_with_both', 'decline_state_religion_petition']);
  save = act(save, 'petition_with_both').save;
  assert.equal(focusId(save), E15);
  assert.deepEqual(offered(save), ['advance_declared_objective']);
  save = finish15(save);
  assert.deepEqual(rt(save).completedEventIds.slice(-5), [E14, ...BEATS, E15]);
  assert.deepEqual(results(save), { pledge: true, rebuff: true, petition: true });
  assert.equal(tier(save), 'resolved');
  assert.deepEqual(publicResultViews(rt(save), 'tang').map(v => [v.actionId, v.status]),
    [['seal_taiyi_pledge_by_signatures', '已办'], ['expose_fanmi_with_evidence', '已办'], ['petition_with_both', '已办']]);
  const again = reload(save);
  assert.deepEqual(rt(again).flags, rt(reload(again)).flags, '读档两次结果不变');
  assert.deepEqual(results(again), { pledge: true, rebuff: true, petition: true });
}));

// 样本主角心性 6、魅力 5：拍 1 快路过（门槛 6），拍 2 两条快路都不过（魅力 6、心性 7），拍 3 高门槛（8）都不过。
const ROUTES = [
  { name: '王哲锦囊只省准备：出示后仍要当面定议才立约', steps: ['present_wangzhe_pouch', 'seal_taiyi_pledge_by_pouch', 'yield_avenue_to_fanmi', 'prepare_pledge_court_brief', 'petition_with_pledge_only_prepared'],
    want: { pledge: true, rebuff: false, petition: true }, texts: ['pledge.true', 'rebuff.declined', 'petition.pledge_only'] },
  { name: '拍 1 快路过、拍 2 检定未过、拍 3 奉契力陈未过：三拍都结拍并走到 _15', steps: ['convince_tan_by_cultivation', 'persuade_xinyong_publicly', 'petition_with_pledge_only_fast'],
    want: { pledge: true, rebuff: false, petition: false }, texts: ['pledge.true', 'rebuff.failed', 'petition.failed_pledge_only'], outcomes: ['success', 'failure', 'failure'] },
  { name: '拍 1 放弃、拍 2 慢路成、拍 3 担保快路未过', steps: ['decline_taiyi_pledge', 'verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence', 'petition_with_rebuff_only_fast'],
    want: { pledge: false, rebuff: true, petition: false }, texts: ['pledge.declined', 'rebuff.true', 'petition.failed_rebuff_only'] },
  { name: '只有挫密：先议定担保细则再入殿，太乙代表当庭接受担保', steps: ['decline_taiyi_pledge', 'verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence', 'prepare_guarantor_endorsement', 'petition_with_rebuff_only_prepared'],
    want: { pledge: false, rebuff: true, petition: true }, texts: ['pledge.declined', 'rebuff.true', 'petition.rebuff_only'] },
  { name: '拍 2 威势快路未过；前两项都没成时仍可开口进言，不成', steps: ['decline_taiyi_pledge', 'hold_avenue_by_authority', 'petition_without_footing'],
    want: { pledge: false, rebuff: false, petition: false }, texts: ['pledge.declined', 'rebuff.failed', 'petition.no_footing'] },
  { name: '三拍全部主动放弃', steps: ['decline_taiyi_pledge', 'yield_avenue_to_fanmi', 'decline_state_religion_petition'],
    want: { pledge: false, rebuff: false, petition: false }, texts: ['pledge.declined', 'rebuff.declined', 'petition.declined'] },
  { name: '前两项都成仍可辞让，辞让即未呈请', steps: ['convince_tan_by_cultivation', 'verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence', 'decline_state_religion_petition'],
    want: { pledge: true, rebuff: true, petition: false }, texts: ['pledge.true', 'rebuff.true', 'petition.declined'] },
];
for (const route of ROUTES) {
  test(`真实主轨逐项：${route.name}`, () => withFixedHost(async () => {
    let save = atBeat1();
    const outcomes = [];
    for (const actionId of route.steps) {
      const r = act(save, actionId);
      if (r.settlement.completed) outcomes.push(r.settlement.outcome);
      save = r.save;
    }
    if (route.outcomes) assert.deepEqual(outcomes, route.outcomes);
    assert.equal(outcomes.length, 3, '三拍各结一次');
    save = finish15(reload(save));
    assert.deepEqual(rt(save).completedEventIds.slice(-5), [E14, ...BEATS, E15]);
    assert.deepEqual(results(save), route.want);
    assert.deepEqual(publicResultViews(rt(save), 'tang').map(v => [v.status, v.reason]),
      route.texts.map((key, i) => [Object.values(route.want)[i] ? '已办' : '未办', CONTENT_PACKS.texts[`tang.public.${key}`]]));
    const { pledge, rebuff, petition } = route.want;
    assert.equal(tier(save), petition && (pledge || rebuff) ? 'resolved' : 'unresolved');
  }));
}

test('拍 3 各路径只出现对应入口；属性达到高门槛时快路可成（属性是玩家看得见的条件）', () => withFixedHost(async () => {
  const toBeat3 = (first, second) => {
    let save = atBeat1();
    for (const id of [...first, ...second]) save = act(save, id).save;
    return arrive(save, B3);
  };
  const slow2 = ['verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence'];
  assert.deepEqual(offered(toBeat3(['convince_tan_by_cultivation'], ['yield_avenue_to_fanmi'])),
    ['petition_with_pledge_only_fast', 'prepare_pledge_court_brief', 'decline_state_religion_petition']);
  assert.deepEqual(offered(toBeat3(['decline_taiyi_pledge'], slow2)),
    ['petition_with_rebuff_only_fast', 'prepare_guarantor_endorsement', 'decline_state_religion_petition']);
  assert.deepEqual(offered(toBeat3(['decline_taiyi_pledge'], ['yield_avenue_to_fanmi'])), ['petition_without_footing', 'decline_state_religion_petition']);
  for (const [first, second, attr, actionId, text] of [
    [['convince_tan_by_cultivation'], ['yield_avenue_to_fanmi'], '心性', 'petition_with_pledge_only_fast', 'pledge_only'],
    [['decline_taiyi_pledge'], slow2, '魅力', 'petition_with_rebuff_only_fast', 'rebuff_only'],
  ]) {
    const save = toBeat3(first, second);
    save.角色.身份.后天六司[attr] += 3;
    const r = act(save, actionId);
    assert.deepEqual([r.settlement.completed, r.settlement.outcome], [true, 'success']);
    assert.equal(rt(r.save).flags[FLAG.petition], true);
    assert.equal(tier(r.save), undefined);
    assert.equal(tier(finish15(reload(r.save))), 'resolved');
    assert.equal(publicResultViews(rt(r.save), 'tang').at(-1).reason, CONTENT_PACKS.texts[`tang.public.petition.${text}`]);
  }
}));

test('旧档：已在终关、_14 已过、_15 未做——读档补入三拍并从拍 1 接上，读两次不变', () => withFixedHost(async () => {
  const old = await fixture('tang-outcome/old-endgame-before15');
  assert.equal(rt(old).events.length, 18);
  assert.ok(BEATS.every(id => !rt(old).events.some(e => e.id === id)));
  assert.equal(focusId(old), E15, '不迁移时旧档直接轮到 _15，看不到三拍');
  assert.equal(CR.getCanonRailProfile(rt(old)).orderedEventIds.length, 16);
  let save = reload(old);
  assert.equal(rt(save).events.length, 21);
  assert.equal(CR.getCanonRailProfile(rt(save)).orderedEventIds.length, 19);
  assert.equal(focusId(save), B1);
  assert.ok(!rt(save).activeEventIds.includes(E15) && rt(save).activeEventIds.includes(B1));
  assert.deepEqual(rt(save).chapters.at(-1).eventIds.slice(-3), BEATS);
  for (const id of ['lyg.location.shangshenguan', 'lyg.location.daming_palace']) assert.ok(rt(save).canon.locations.some(l => l.id === id), id);
  for (const id of [TAN, 'liuchao.character.zhao_gui_zhen', 'liuchao.character.li_yan', 'liuchao.character.xin_yong', 'lyg.character.shi_temeipu']) assert.ok(rt(save).canon.characters.some(c => c.id === id), id);
  assert.deepEqual(rt(save).completedEventIds, rt(old).completedEventIds, '不补记完成');
  assert.deepEqual(results(save), { pledge: undefined, rebuff: undefined, petition: undefined });
  assert.deepEqual(rt(reload(save)), rt(save));
  // 接着走：拍 1 放弃、拍 2 慢路、拍 3 担保慢路，再到 _15。
  for (const id of ['decline_taiyi_pledge', 'verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence', 'prepare_guarantor_endorsement', 'petition_with_rebuff_only_prepared']) save = act(reload(save), id).save;
  save = finish15(save);
  assert.deepEqual(rt(save).completedEventIds.slice(-5), [E14, ...BEATS, E15]);
  assert.deepEqual(results(save), { pledge: false, rebuff: true, petition: true });
  assert.equal(tier(save), 'resolved');
}));

test('旧档：刚进终关——读档补入三拍，当前拍不变，沿主轨走到 _14 后接三拍', () => withFixedHost(async () => {
  const old = await fixture('tang-outcome/old-endgame-entry');
  const before = focusId(old);
  let save = reload(old);
  assert.equal(focusId(save), before);
  assert.deepEqual(rt(save).activeEventIds, rt(old).activeEventIds);
  assert.equal(CR.getCanonRailProfile(rt(save)).orderedEventIds.length, 19);
  save = walkUntil(save, s => rt(s).completedEventIds.includes(E15));
  assert.deepEqual(rt(save).completedEventIds.slice(-5), [E14, ...BEATS, E15]);
  assert.deepEqual(results(save), { pledge: true, rebuff: true, petition: true });
}));

function finishQinAndReturn(save) {
  for (let n = 0; n < 60 && !MR.getMapEntryReturnOffer(save); n++) {
    const action = R.getCurrentStoryEventActions(save)[0];
    if (action) assert.ok(R.recordStoryEventStructuredAction(save, action).attempted);
    save = R.advanceScenarioRuntime(save).saveData;
  }
  const back = I.transitionFromMapEntryStage(save, mods);
  assert.ok(back.ok, back.reason);
  return back.saveData;
}

test('旧档：从终关走地图入秦时存下的出发关快照同样补入；秦关走完回到终关接拍 1', () => withFixedHost(async () => {
  let save = await fixture('tang-outcome/old-endgame-before15');
  const entry = CONTENT_PACKS.mapEntries.find(e => e.id === 'qin');
  assert.ok(ME.mapEntryReady(save, entry));
  const entered = I.transitionToMapEntryStage(save, entry, mods);
  assert.ok(entered.ok, entered.reason);
  save = entered.saveData;
  assert.equal(save.系统.扩展.mapEntryResume.runtime.events.length, 18);
  save = reload(save);
  const snapshot = save.系统.扩展.mapEntryResume.runtime;
  assert.equal(rt(save).modId, 'lyg.qin_xianyang');
  assert.equal(snapshot.events.length, 21);
  assert.ok(snapshot.activeEventIds.includes(B1) && !snapshot.activeEventIds.includes(E15));
  save = finishQinAndReturn(save);
  assert.equal(rt(save).modId, STAGE);
  assert.equal(focusId(save), B1);
  save = walkUntil(save, s => rt(s).completedEventIds.includes(E15));
  assert.deepEqual(rt(save).completedEventIds.slice(-4), [...BEATS, E15]);
  assert.deepEqual(results(save), { pledge: true, rebuff: true, petition: true });
}));

const tangKey = 'line.tang.outcome';
// 只改迁移后档位的存储格式，保留实际三拍、回执、完成记录和编年史。
function nestTangOutcome(flags) {
  assert.ok(flags[tangKey]);
  ((flags.line ??= {}).tang ??= {}).outcome = flags[tangKey];
  delete flags[tangKey];
}

for (const [sample, hasBeats] of [['lines-replay/tang-end', false], ['tang-outcome/pr2-done', true]]) {
  test(`旧档：${sample} 迁移失败档改用嵌套格式，连读、入秦、返回、再读均保持失败`, () => withFixedHost(async () => {
    const old = await fixture(sample);
    assert.equal(tier(old), undefined);
    assert.ok(rt(old).completedEventIds.includes(E15));
    assert.deepEqual(publicResultViews(rt(old), 'tang').map(v => v.value), hasBeats ? [true, true, true] : []);
    let save = reload(old);
    assert.equal(tier(save), 'unresolved');
    nestTangOutcome(rt(save).flags);
    assert.ok(validateSaveDataV3(save).isValid);
    function checkTwice(s) {
      const first = reload(s);
      assert.equal(rt(first).flags[tangKey], 'unresolved');
      const second = reload(first);
      assert.deepEqual(rt(second).flags, rt(first).flags);
      return second;
    }
    save = checkTwice(save);
    const entry = CONTENT_PACKS.mapEntries.find(e => e.id === 'qin');
    assert.ok(ME.mapEntryReady(save, entry));
    const entered = I.transitionToMapEntryStage(save, entry, mods);
    assert.ok(entered.ok, entered.reason);
    save = entered.saveData;
    assert.equal(rt(save).modId, 'lyg.qin_xianyang');
    assert.equal(rt(save).flags[tangKey], 'unresolved');
    const snapshot = save.系统.扩展.mapEntryResume.runtime;
    assert.equal(snapshot.flags[tangKey], 'unresolved');
    nestTangOutcome(snapshot.flags);
    save = checkTwice(save);
    assert.equal(save.系统.扩展.mapEntryResume.runtime.flags[tangKey], 'unresolved');
    save = finishQinAndReturn(save);
    assert.equal(rt(save).modId, STAGE);
    assert.equal(tier(save), 'unresolved');
    save = checkTwice(save);
    assert.deepEqual(results(save), results(old));
  }));
}

test('唐档格式兼容：合法扁平优先，秦关缺档时从嵌套返回快照恢复解决档', () => withFixedHost(async () => {
  const end = finish15(atBeat1());
  assert.equal(tier(end), 'resolved');
  const migrated = reload(await fixture('tang-outcome/pr2-done'));
  const flags = rt(end).flags;
  const resolved = flags[tangKey];
  nestTangOutcome(flags);
  flags[tangKey] = tier(migrated);
  assert.equal(tier(reload(end)), 'unresolved', '冲突时保留合法扁平值');
  flags[tangKey] = 'invalid';
  const repaired = reload(end);
  assert.equal(rt(repaired).flags[tangKey], resolved, '非法扁平值不遮挡合法嵌套值');

  const entry = CONTENT_PACKS.mapEntries.find(e => e.id === 'qin');
  const entered = I.transitionToMapEntryStage(repaired, entry, mods);
  assert.ok(entered.ok, entered.reason);
  const qin = entered.saveData;
  nestTangOutcome(qin.系统.扩展.mapEntryResume.runtime.flags);
  delete rt(qin).flags[tangKey];
  const loaded = reload(qin);
  assert.equal(rt(loaded).flags[tangKey], resolved);
  assert.equal(loaded.系统.扩展.mapEntryResume.runtime.flags[tangKey], resolved);
}));

test('旧档：_15 已完成的（tang-end）直接记失败，不补拍、不补公开结果；不在终关的（tang-mid）不动', async () => {
  for (const key of ['tang-end', 'tang-mid']) {
    const old = await fixture(`lines-replay/${key}`);
    const count = rt(old).events.length;
    assert.equal(syncPackRailBeats(structuredClone(old)), 0);
    const save = reload(old);
    assert.equal(rt(save).events.length, count);
    assert.ok(BEATS.every(id => !rt(save).events.some(e => e.id === id)));
    assert.deepEqual(results(save), { pledge: undefined, rebuff: undefined, petition: undefined });
    assert.equal(tier(save), key === 'tang-end' ? 'unresolved' : undefined);
    assert.deepEqual(rt(reload(save)).flags, rt(save).flags);
    if (key === 'tang-end') checkFestival(save, 'unresolved');
  }
});

test('存档里烘焙的三拍和内容包现值对不上时：没结算的拍读档换成现值，之后照常结拍；已结算的拍不动', () => withFixedHost(async () => {
  let save = act(arrive(atBeat1(), B1), 'decline_taiyi_pledge').save;
  const stale = id => {
    const event = rt(save).events.find(e => e.id === id);
    event.consequences = event.consequences.map(c => ({ ...c, textKey: 'tang.public.old_wording' }));
    return event;
  };
  stale(B1); stale(B2);
  save = reload(save);
  assert.equal(rt(save).events.find(e => e.id === B1).consequences[0].textKey, 'tang.public.old_wording', '已结算的拍保持存档原样');
  assert.deepEqual(rt(save).events.find(e => e.id === B2).consequences, beatsOf()[1].consequences);
  save = act(save, 'yield_avenue_to_fanmi').save;
  assert.deepEqual(results(save), { pledge: false, rebuff: false, petition: undefined });
}));

test('真实主轨：拍 1 心性未达，拍 2 两条快路分别达标，按钮显示当下属性，失败照常推进', () => withFixedHost(async () => {
  const checkButton = (save, id, name, value) => {
    const action = R.getCurrentStoryEventActions(save).find(a => a.actionId === id);
    const view = storyActionPresentation(action, save);
    assert.ok(view.label.includes(`当前${name} ${value}`), view.label);
    assert.deepEqual({ ...view, label: action.label }, action);
  };
  for (const [id, name, threshold] of [
    ['persuade_xinyong_publicly', '魅力', numbers.rebuffCharm],
    ['hold_avenue_by_authority', '心性', numbers.rebuffTemperament],
  ]) {
    let save = arrive(atBeat1(), B1);
    const low = numbers.pledgeTemperament - 1;
    save.角色.身份.先天六司.心性 = low;
    checkButton(save, 'convince_tan_by_cultivation', '心性', low);
    const failed = act(save, 'convince_tan_by_cultivation');
    assert.equal(failed.settlement.outcome, 'failure');
    save = arrive(reload(failed.save), B2);
    assert.equal(publicResultViews(rt(save), 'tang')[0].reason, CONTENT_PACKS.texts['tang.public.pledge.failed']);
    save.角色.身份.后天六司[name] = threshold - save.角色.身份.先天六司[name];
    checkButton(save, id, name, threshold);
    save = arrive(reload(act(save, id).save), B3);
    save = finish15(act(save, 'decline_state_religion_petition').save);
    assert.deepEqual(results(save), { pledge: false, rebuff: true, petition: false });
    assert.equal(tier(save), 'unresolved');
  }
}));

test('旧档：_15 动作已提交、尚待推进入账时不倒退补拍', () => withFixedHost(async () => {
  const save = await fixture('tang-outcome/old-endgame-before15');
  const action = R.getCurrentStoryEventActions(save).find(a => a.eventId === E15 && a.actionId === 'advance_declared_objective');
  assert.ok(action);
  assert.equal(R.recordStoryEventStructuredAction(save, action).completed, true);
  assert.ok(!rt(save).completedEventIds.includes(E15));
  const loaded = reload(save);
  assert.ok(!rt(loaded).events.some(e => BEATS.includes(e.id)));
  const finished = finish15(loaded);
  assert.equal(rt(finished).completedEventIds.filter(id => id === E15).length, 1);
  assert.equal(tier(loaded), undefined);
  assert.equal(tier(finished), 'unresolved');
}));

test('只有已登记的公开结果合同允许第九个动作，超出上限仍报错', async () => {
  const { validateScenarioMod } = await mod('validator');
  const stage = structuredClone(mods.find(m => m.manifest.id === STAGE));
  const actions = stage.scenario.events.find(e => e.id === B3).playerCompletionContract.actions;
  const rangeError = options => validateScenarioMod(stage, options).issues.some(i => i.code === 'invalid_range' && i.path.endsWith('.playerCompletionContract.actions'));
  assert.equal(actions.length, 9);
  assert.equal(rangeError(), false);
  assert.equal(rangeError({ publicResults: [] }), true);
  actions.push({ ...actions.at(-1), id: 'extra_action' });
  assert.equal(rangeError(), true);
});

test('正式创角至唐末拍：甘露计数，余波末、_14、廷议都不判；末拍敕谕与开祭结果一致', () => withFixedHost(async () => {
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const checkOpen = s => {
    assert.equal(lineClosed('tang', rt(s)), true, '甘露已计数');
    assert.equal(tier(s), undefined);
    assert.deepEqual(lineOutcomeEpilogues(rt(s)), []);
    const card = festivalCard(s);
    assert.equal(card.view.available, false);
    assert.equal(startWorldEvent(s, card.id, { source: 'player', actionId: card.actionId }).ok, false);
    const first = reload(s);
    assert.equal(tier(first), undefined);
    assert.deepEqual(rt(reload(first)).flags, rt(first).flags);
  };
  for (const id of [E('buddhist_conspiracy_11_beat'), E('ganlu_aftershock_09_beat'), E14]) {
    save = walkUntil(save, s => rt(s).completedEventIds.includes(id), 6000);
    checkOpen(save);
  }
  assert.equal(focusId(save), B1);
  assert.equal(isInParty(rt(save), 'liuchao.character.zhuo_yunjun'), false);
  const pledge = ['collect_daoist_signatures', 'seal_taiyi_pledge_by_signatures'];
  const rebuff = ['verify_palace_altar_and_xinyong', 'expose_fanmi_with_evidence'];
  const routes = [
    ['低属性慢路', [...pledge, ...rebuff, 'petition_with_both'], [true, true, true], 'resolved'],
    ['奉契力陈', [...pledge, 'persuade_xinyong_publicly', 'petition_with_pledge_only_fast'], [true, false, true], 'resolved'],
    ['借背书', ['decline_taiyi_pledge', ...rebuff, 'prepare_guarantor_endorsement', 'petition_with_rebuff_only_prepared'], [false, true, true], 'resolved'],
    ['辞让', [...pledge, ...rebuff, 'decline_state_religion_petition'], [true, true, false], 'unresolved'],
  ];
  for (const [name, actions, abc, expected] of routes) {
    let branch = structuredClone(save);
    const identity = branch.角色.身份;
    if (name === '低属性慢路') {
      identity.先天六司.心性 = identity.先天六司.魅力 = 1;
      identity.后天六司.心性 = identity.后天六司.魅力 = 0;
    }
    if (name === '奉契力陈') identity.后天六司.心性 = numbers.petitionPledgeOnlyTemperament - identity.先天六司.心性;
    for (const action of actions) branch = act(branch, action).save;
    assert.deepEqual(Object.values(results(branch)), abc, name);
    assert.equal(focusId(branch), E15);
    checkOpen(branch);
    const end = finish15(reload(branch));
    assert.equal(isInParty(rt(end), 'liuchao.character.zhuo_yunjun'), false);
    assert.equal(tier(end), expected, name);
    assert.equal(!!rt(end).gameOver, false);
    assert.deepEqual(lineOutcomeEpilogues(rt(end)), [CONTENT_PACKS.texts['tang.outcome.' + expected]]);
    assert.match(lineOutcomeEpilogues(rt(end))[0], expected === 'resolved' ? /争取到了太乙真宗/ : /蕃密上台，成为唐国国教/);
    assert.equal(syncLineOutcomes(rt(end)), 0);
    const again = reload(end);
    assert.equal(tier(again), expected);
    assert.deepEqual(rt(reload(again)).flags, rt(again).flags);
    checkFestival(end, expected);
  }
}));
