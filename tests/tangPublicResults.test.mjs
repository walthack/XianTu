// PR 1 不向正式包添加剧情（PR 2 的三拍另见 tangOutcomeBeats.test.mjs）。只在测试副本为既有唐线主轨拍登记出口，实际走动作、推进与读档接口。
import test from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { compileContentPacks } from '../scripts/content-packs.mjs';
import { loadTs } from './loadTs.mjs';
import { rt, step, loadMainlineMods, withFixedHost } from './mainlineWalker.mjs';

const mod = name => loadTs(`../src/modules/scenarioMods/${name}.ts`);
const R = await mod('runtime'), O = await mod('lineOutcomes'), B = await mod('beatConsequences');
const { publicResultViews, syncPublicResults, PublicResultError } = await mod('publicResults');
const { applyLoadRepairs } = await mod('loadRepairs');
const { startWorldEvent } = await mod('worldEvents');
const { validateScenarioMod } = await mod('validator');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const root = resolve(import.meta.dirname, '..');
const stageId = 'lyg.changgan_interlude', eventId = 'lyg.event.changgan_interlude_02_beat';
const actionId = 'advance_declared_objective', flag = 'branch.tangPublic.pledge';
const reg = { eventId, key: 'pledge' };
const row = { kind: 'publicResult', actionId, outcome: 'success', key: reg.key, value: true, textKey: 'test.filed' };
const texts = { 'test.filed': '文书已经送达', 'test.failed': '未能送达', 'test.declined': '主动辞让' };
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const fixture = async key => (await read(join(root, 'tests/fixtures/lines-replay', key + '.json'))).saves[0].存档数据;
const stage = await read(join(root, 'src/modules/scenarioMods/builtins/data', stageId + '.json'));
const beat = state => state.events.find(e => e.id === eventId);
const definition = { eventId, lineId: 'tang', stageId, flag, labels: { done: '已办', undone: '未办' }, bindings: [row] };

async function compile(edit, validateContracts = false) {
  const dir = await mkdtemp(join(root, '_newbot_tmp/public-results-'));
  try {
    await cp(join(root, 'src/modules/contentPacks/packs'), dir, { recursive: true });
    const path = name => join(dir, 'tang', name + '.json');
    const manifest = await read(path('manifest'));
    manifest.publicResults = ['public-results.json'];
    manifest.overlays = ['test-overlay.json'];
    manifest.texts.push('test-texts.json');
    // 测试副本只留这一条测试登记：正式包 PR 2 的三拍（及其主轨插入块）从副本里拿掉。
    const lines = await read(path('nation-lines'));
    delete lines.find(line => line.lineId === 'tang').outcomeJudgement;
    await writeFile(path('nation-lines'), JSON.stringify(lines));
    const formal = new Set((await read(path('outcome-beats'))).flatMap(o => o.events.map(e => e.id)));
    await writeFile(path('rail-extra-beats'), JSON.stringify((await read(path('rail-extra-beats'))).filter(b => !b.eventIds.some(id => formal.has(id)))));
    const event = structuredClone(beat(stage.scenario));
    event.consequences = [structuredClone(row)];
    const registrations = [{ ...reg }];
    edit?.(event, registrations, manifest);
    for (const [name, body] of Object.entries({ manifest, 'public-results': registrations,
      'test-overlay': [{ stageId, events: [event] }], 'test-texts': texts })) await writeFile(path(name), JSON.stringify(body));
    return await compileContentPacks({ packsDir: dir, validateContracts });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

test('注册表由本轮内容包编译，正式唐线只登记 PR 2 三拍的公开结果，判档仅使用这三项', async () => {
  assert.deepEqual((CONTENT_PACKS.publicResults ?? []).map(x => [x.eventId, x.flag]), [
    ['lyg.event.tang_taiyi_shangqing_visit', 'branch.tangPublic.pledge'],
    ['lyg.event.tang_fanmi_daciensi_confront', 'branch.tangPublic.rebuff'],
    ['lyg.event.tang_daming_state_religion', 'branch.tangPublic.petition'],
  ]);
  const judgement = CONTENT_PACKS.nationLines.find(x => x.lineId === 'tang').outcomeJudgement;
  assert.deepEqual(judgement.groups.flatMap(g => g.items.flatMap(i => i.when.map(c => c.path))).sort(),
    CONTENT_PACKS.publicResults.map(d => 'flags.' + d.flag).sort());
  assert.deepEqual((await compile(undefined, true)).publicResults, [definition]);
  const copy = structuredClone(stage);
  beat(copy.scenario).consequences = [row];
  assert.equal(validateScenarioMod(copy).valid, false);
  assert.equal(validateScenarioMod(copy, { publicResults: [definition] }).valid, true);
  beat(copy.scenario).playerCompletionContract.actions[0].id = 'unregistered_action';
  assert.equal(validateScenarioMod(copy, { publicResults: [definition] }).valid, false);
});

test('编译拒绝未知事件、动作、非结拍出口、漏配、重复、越权、假布尔和缺文案', async () => {
  const change = fields => e => Object.assign(e.consequences[0], fields);
  for (const [edit, reason] of [
    [(_, list) => list.push({ key: 'rebuff', eventId: 'unknown' }), /unknown event/],
    [change({ actionId: 'unlisted' }), /unknown action/],
    [change({ outcome: 'failure' }), /non-settling/],
    [e => { e.consequences = []; }, /missing binding/],
    [e => { e.playerCompletionContract.actions[0].kind = 'prepare'; }, /no settling/],
    [(_, list) => list.push(reg), /duplicate registration/],
    [e => e.consequences.push(row), /duplicate binding/],
    [(_, list) => { list[0].key = 'line.tang.outcome'; }, /unauthorized key/],
    [change({ key: 'rebuff' }), /unauthorized/],
    [change({ value: 'false' }), /invalid publicResult/],
    [change({ when: [] }), /invalid publicResult/],
    [change({ textKey: 'absent' }), /missing text/],
    [e => { e.completion[0].path = 'flags.' + flag; }, /reserved flag/],
  ]) await assert.rejects(compile(edit), reason);
});

async function registered(fn, bindings = [row]) {
  const previous = CONTENT_PACKS.publicResults;
  CONTENT_PACKS.publicResults = [{ ...definition, bindings }];
  Object.assign(CONTENT_PACKS.texts, texts);
  try { await fn(); } finally {
    if (previous) CONTENT_PACKS.publicResults = previous;
    else delete CONTENT_PACKS.publicResults;
    for (const id of Object.keys(texts)) delete CONTENT_PACKS.texts[id];
  }
}

async function complete() {
  let save = await fixture('tang-mid');
  const event = beat(rt(save));
  event.consequences = [structuredClone(row)];
  assert.deepEqual(publicResultViews(rt(save), 'tang'), []);
  const mods = await loadMainlineMods();
  return withFixedHost(async () => {
    for (let n = 0; n < 8 && !rt(save).completedEventIds.includes(eventId); n++) save = step(save, mods, n).save;
    assert.ok(rt(save).completedEventIds.includes(eventId));
    return save;
  });
}

test('真实唐线动作落账，重复结算及重排不重发，跨关回执可回看', () => registered(async () => {
  const save = await complete(), state = rt(save);
  assert.equal(state.flags[flag], true);
  assert.equal(state.flags['line.tang.outcome'], undefined);
  const expected = [{ eventId, actionId, key: reg.key, outcome: 'success', value: true, status: '已办', reason: texts[row.textKey] }];
  assert.deepEqual(publicResultViews(state, 'tang'), expected);
  assert.deepEqual(publicResultViews(state, 'han'), []);
  const event = beat(state);
  event.consequences.unshift({ kind: 'relationLabel', actionId: 'other' });
  assert.equal(B.settleBeatConsequences(save, state, event, actionId, 'success', () => true), 0);
  assert.equal(syncPublicResults(state), 0);
  const mods = await loadMainlineMods();
  let next = save;
  for (let n = 0; n < 100 && rt(next).modId === stageId; n++) next = step(next, mods, n).save;
  assert.notEqual(rt(next).modId, stageId);
  assert.deepEqual(publicResultViews(rt(next), 'tang'), expected);
  delete rt(next).flags[flag];
  assert.equal(syncPublicResults(rt(next)), 1);
  assert.deepEqual(publicResultViews(rt(next), 'tang'), expected);
}));

test('丢旗标及回执按已结拍尝试恢复；两次读档幂等，无同拍凭据时报错', () => registered(async () => {
  const save = await complete(), state = rt(save);
  delete state.flags[flag];
  delete state.beatConsequenceReceipts[eventId + '#publicResult:' + flag];
  const missing = structuredClone(save);
  applyLoadRepairs(save);
  assert.equal(state.flags[flag], true);
  const receipt = structuredClone(state.beatConsequenceReceipts);
  applyLoadRepairs(save);
  assert.deepEqual(state.beatConsequenceReceipts, receipt);
  const bad = rt(missing);
  bad.eventActionStates.other = bad.eventActionStates[eventId];
  delete bad.eventActionStates[eventId];
  assert.throws(() => applyLoadRepairs(missing), PublicResultError);
  assert.equal(Object.hasOwn(bad.flags, flag), false);
  assert.equal(bad.flags['line.tang.outcome'], undefined);
}));

const failed = { ...row, outcome: 'failure', value: false, textKey: 'test.failed' };
const declined = { ...row, actionId: 'decline', value: false, textKey: 'test.declined' };
test('同一拍的失败和辞让走引擎正式出口，直接回执和推进后回看一致', () => registered(async () => {
  function addChoices(event) {
    const contract = event.playerCompletionContract;
    const action = contract.actions[0];
    contract.kind = 'local_condition';
    contract.settleOn = ['success', 'failure'];
    action.successWhen = [{ path: event.completion[0].path, operator: 'eq', value: true }];
    action.unmetOutcome = 'failure';
    contract.actions.push({ ...action, id: declined.actionId, label: '辞让', actionText: '我辞让。',
      successWhen: [{ path: event.completion[0].path, operator: 'neq', value: true }], unmetOutcome: 'partial' });
    event.consequences = [row, failed, declined];
  }
  assert.deepEqual((await compile(addChoices)).publicResults[0].bindings, [row, failed, declined]);
  for (const choice of [failed, declined]) {
    const save = await fixture('tang-mid');
    addChoices(beat(rt(save)));
    const action = R.getCurrentStoryEventActions(save).find(a => a.actionId === choice.actionId);
    assert.ok(action);
    const settlement = R.recordStoryEventStructuredAction(save, action);
    assert.equal(settlement.completed, true);
    assert.equal(settlement.outcome, choice.outcome);
    const [receipt] = publicResultViews(rt(save), 'tang');
    assert.equal(receipt.reason, texts[choice.textKey]);
    assert.equal(receipt.status, '未办');
    const next = R.advanceScenarioRuntime(save).saveData;
    assert.ok(rt(next).completedEventIds.includes(eventId));
    assert.deepEqual(publicResultViews(rt(next), 'tang'), [receipt]);
    assert.equal(rt(next).flags[flag], false);
  }
}, [row, failed, declined]));

test('检定失败与主动辞让都显示未办，保留不同原因；未结拍尝试不补写', () => registered(async () => {
  for (const choice of [failed, declined]) {
    const state = { modId: stageId, flags: {}, eventActionStates: { [eventId]: {
      attempts: [{ actionId: choice.actionId, outcome: choice.outcome, attemptedAtTurn: 4 }], readyAtTurn: 4,
    } } };
    assert.equal(syncPublicResults(state), 0);
    assert.equal(Object.hasOwn(state.flags, flag), false);
    state.completedEventIds = [eventId];
    assert.equal(syncPublicResults(state), 1);
    assert.equal(state.flags[flag], false);
    const [view] = publicResultViews(state, 'tang');
    assert.equal(view.status, '未办');
    assert.equal(view.reason, texts[choice.textKey]);
    assert.equal(syncPublicResults(state), 0);
    state.flags[flag] = true;
    assert.throws(() => O.syncLineOutcomes(state), PublicResultError);
  }
}, [row, failed, declined]));

test('伪造事件、动作、值、文案均不能写，开祭前核账失败不改变进度', () => registered(async () => {
  const save = await complete(), state = rt(save);
  for (const patch of [{ value: false }, { textKey: 'test.failed' }, { key: 'petition' }]) {
    const event = { ...beat(state), consequences: [{ ...row, ...patch }] };
    assert.throws(() => B.settleBeatConsequences(save, state, event, actionId, 'success', () => true), PublicResultError);
  }
  assert.throws(() => B.settleBeatConsequences(save, state, beat(state), 'other', 'success', () => true), PublicResultError);
  assert.throws(() => B.settleBeatConsequences(save, state, { ...beat(state), id: 'other' }, actionId, 'success', () => true), PublicResultError);
  const old = await fixture('tang-end'), before = structuredClone(rt(old).completedEventIds);
  const festival = CONTENT_PACKS.worldEvents.find(x => x.id === 'heimohaiFestival');
  assert.throws(() => startWorldEvent(old, festival.id, { source: 'player', actionId: festival.actionId }), PublicResultError);
  assert.deepEqual(rt(old).completedEventIds, before);
  assert.equal(old.系统.扩展[festival.startedExtensionKey], undefined);
  assert.equal(rt(old).flags['line.tang.outcome'], undefined);
}));

test('模型命令、通用 effect、任务线、初始旗标和场面回写均不能改保留区', async () => {
  const { guardScenarioModCommands } = await mod('canonGuard');
  const { applyDeterministicEffects } = await loadTs('../src/utils/judgementEngine.ts');
  const { parseQuestLines } = await mod('questLines');
  const { LINE_EFFECT_HANDLERS } = await mod('questLineEffects');
  const { applyWriteBack } = await loadTs('../src/modules/sceneModule/host/writeback.ts');
  const save = await fixture('tang-mid');
  const rootKey = '世界.状态.剧本模组.flags';
  const attempts = [rootKey, ...['branch', 'branch.tangPublic', flag, flag + '.child', 'branch.tangPublic.other'].map(k => rootKey + '.' + k),
    rootKey + '["branch.tangPublic.pledge"]', rootKey + ".branch['tangPublic'].pledge", '世界.状态.剧本模组.beatConsequenceReceipts',
    '系统.扩展.mapEntryResume.runtime.flags.' + flag].map(key => ({ action: 'set', key, value: true }));
  const { mergeDeferredReconcileResult } = await mod('deferredReconcileMerge');
  const isolated = structuredClone(save);
  rt(isolated).flags[flag] = true;
  rt(isolated).flags.branch = { tangPublic: { pledge: true }, ordinary: true };
  assert.equal(mergeDeferredReconcileResult(save, structuredClone(save), isolated), true);
  assert.deepEqual(rt(save).flags.branch, { ordinary: true });
  const result = guardScenarioModCommands(save, [...attempts, { action: 'set', key: rootKey + '.branch.other', value: true }]);
  assert.equal(result.rejected.length, attempts.length);
  assert.equal(result.accepted.length, 1);
  const { validateModelCommandPipeline } = await loadTs('../src/utils/modelCommandPipeline.ts');
  const checked = await validateModelCommandPipeline(structuredClone(attempts), save);
  assert.equal(checked.validCommands.length, 0);
  assert.equal(checked.rejectedCommands.length, attempts.length);
  applyDeterministicEffects(save, attempts);
  assert.equal(rt(save).flags[flag], undefined);
  for (const stateId of ['branch', 'branch.tangPublic', flag, flag + '.child']) {
    const effect = { kind: 'setState', stateId, value: true };
    const table = { version: 1, lines: [{ id: 'line.test.result', kind: 'side', name: '测试', entryHint: '测试',
      ownerCharacterIds: [], entry: { eventDone: eventId }, beats: [{ id: 'beat.test.result', mode: 'standalone',
        hostEventId: null, eventId, objective: '测试', completedBy: { eventActionReceipt: { eventId, actionId } }, onComplete: [effect] }] }] };
    assert.throws(() => parseQuestLines(table, id => id, {}), /reserved flag/);
    assert.throws(() => LINE_EFFECT_HANDLERS.setState.apply(effect, { r: rt(save) }), /reserved flag/);
  }
  const copy = structuredClone(stage);
  copy.scenario.initialFlags = { [flag]: true };
  assert.equal(validateScenarioMod(copy).valid, false);
  assert.throws(() => applyWriteBack(save, CONTENT_PACKS.contracts[0], {}, { flags: { [flag]: true } }), /reserved flag/);
  assert.equal(rt(save).flags[flag], undefined);
});
