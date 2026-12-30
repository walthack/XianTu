// 存档契约变更登记（mod-kit/save-contract-records.json）：登记要逐项对得上数据才算数，旧档兼容要真成立。
// 依据：裁定簿 #253（建康那一拍退役）、7d059692（太泉「寻找出口」换完成标记）、PR #267（三川口改回正文口径）、裁定簿 #217（第 4 关揭示拍记在第47章）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { canonStageInputs } from '../scripts/canon-stage-inputs.mjs';
import { axisInputs } from '../scripts/canon-axis-inputs.mjs';
import { applySaveContractRecords, checkSaveContractRecords } from '../scripts/save-contract-records.mjs';

const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const records = json('mod-kit/save-contract-records.json');
const snapshot = json('mod-kit/generated/deepseek-v4-flash/character-canon/SAVE-CONTRACT.json');
const sha = text => createHash('sha256').update(text).digest('hex');

function minimal() {
  const beat = '新摘要', old = '旧摘要';
  return {
    records: {
      retiredEvents: [{ stageId: 's', eventId: 'e.gone', flagPaths: ['flags.event.gone.done'], basis: 'b', commit: 'c', verifiedBy: ['t'] }],
      movedCompletionFlags: [{ stageId: 's', eventId: 'e.moved', from: 'flags.chapter.a.done', to: 'flags.event.moved.done', basis: 'b', commit: 'c', verifiedBy: ['t'] }],
      supersededTimelineBeats: [{ axisId: 'bk.2.1', stageId: 's', eventId: 'e.beat', timelineSha256: sha(old), bindingSha256: sha(beat), basis: 'b', commit: 'c', verifiedBy: ['t'] }],
      eventAnchors: [{ stageId: 's', eventId: 'e.anchor', axisId: 'bk.1.1', eventAnchor: '书·#0', axisAnchor: '书·#1', basis: 'b', commit: 'c', verifiedBy: ['t'] }],
    },
    data: {
      snapshot: { stages: { s: { eventIds: ['e.gone', 'e.moved'], eventFlagPaths: { 'e.gone': ['flags.event.gone.done'], 'e.moved': ['flags.chapter.a.done'] } } } },
      stages: [{ document: { manifest: { id: 's' }, scenario: { initialFlags: {}, chapters: [{ id: 'c.a', completion: [{ path: 'flags.chapter.a.done' }] }], events: [
        { id: 'e.moved', completion: [{ path: 'flags.event.moved.done' }] },
        { id: 'e.beat', axisId: 'bk.2.1', axisBeat: beat },
        { id: 'e.anchor', axisId: 'bk.1.1', axisAnchor: '书·#0' },
      ] } } }],
      timelineNodes: [{ anchor: '书·#1', beat: 'x' }, { anchor: '书·#2', beat: old }],
      axisNodes: [{ axisId: 'bk.1.1', anchor: '书·#1', beat: 'x' }, { axisId: 'bk.2.1', anchor: '书·#2', beat }],
    },
    found: ['s.eventIds: frozen value missing: e.gone', 's.e.moved.completion: frozen value missing: flags.chapter.a.done', 'bk.2.1: binding/timeline beat mismatch', 's/e.anchor: axisAnchor mismatch'],
  };
}
const run = ({ records: r, data, found }) => applySaveContractRecords(found, checkSaveContractRecords(r, data));

test('登记逐项对上才解释对应的差异；没登记的差异照报', () => {
  assert.deepEqual(run(minimal()), []);
  const extra = minimal();
  extra.found.push('s.eventIds: frozen value missing: e.other');
  assert.deepEqual(run(extra), ['s.eventIds: frozen value missing: e.other']);
});

test('拍正文和摘要值两种读法结论相同（有源读正文，无源读投影）', () => {
  const hashed = minimal();
  for (const list of [hashed.data.timelineNodes, hashed.data.axisNodes]) for (const node of list) node.beat = sha(node.beat);
  assert.deepEqual(run(hashed), []);
});

test('登记对不上数据就报错，原差异也不放过', () => {
  const cases = [
    [m => m.data.stages[0].document.scenario.events.push({ id: 'e.gone' }), /该 id 仍在关卡里/],
    [m => m.data.stages[0].document.scenario.events.push({ id: 'e.new', completion: [{ path: 'flags.event.gone.done' }] }), /完成标记被挪用：e.new/],
    [m => { m.data.stages[0].document.scenario.initialFlags['event.gone.done'] = false; }, /仍在初始旗标里/],
    [m => { m.records.retiredEvents[0].flagPaths = []; }, /flagPaths 与冻结清单不一致/],
    [m => m.data.stages[0].document.scenario.events[0].completion.push({ path: 'flags.chapter.a.done' }), /仍在用 from/],
    [m => { m.data.stages[0].document.scenario.events[0].completion = []; }, /没有用 to/],
    [m => { m.data.timelineNodes[1].beat = '又改了'; }, /时间线摘要与登记不符/],
    [m => { m.data.axisNodes[1].beat = '又改了'; }, /绑定表摘要与登记不符/],
    [m => { m.data.stages[0].document.scenario.events[1].axisBeat = '别的'; }, /axisBeat 与绑定表摘要不同/],
    [m => { m.data.stages[0].document.scenario.events[2].axisAnchor = '书·#9'; }, /axisAnchor 与登记不符/],
    [m => { m.data.axisNodes.push({ axisId: 'bk.0.1', anchor: '书·#0', beat: 'y' }); m.data.timelineNodes.push({ anchor: '书·#0', beat: 'y' }); }, /已有同锚点节点 bk.0.1/],
    [m => { delete m.records.eventAnchors[0].basis; }, /缺 basis/],
    [m => { m.records.eventAnchors[0].verifiedBy = []; }, /缺 verifiedBy/],
  ];
  for (const [mutate, expected] of cases) {
    const m = minimal();
    mutate(m);
    const out = run(m);
    assert.ok(out.some(message => expected.test(message)), `${expected}: ${out.join(' | ')}`);
    assert.ok(out.length >= 2, `登记失效后原差异仍在：${out.join(' | ')}`);
  }
});

test('登记文件不收别的类别（不能当忽略名单用）', () => {
  const m = minimal();
  m.records.ignore = ['s.eventIds: frozen value missing: e.other'];
  m.found.push('s.eventIds: frozen value missing: e.other');
  assert.deepEqual(run(m), ['s.eventIds: frozen value missing: e.other', 'save-contract-records: 未知类别 ignore']);
});

test('差异消失后登记过期，要求删除', () => {
  const m = minimal();
  m.found = m.found.slice(1);
  assert.deepEqual(run(m), ['save-contract-records retiredEvents e.gone: 没有对应的差异，登记已过期，应删除']);
});

test('仓库现有登记：五条逐项对得上冻结清单、内置关和主轴表，引用的验证测试都在', () => {
  const root = new URL('..', import.meta.url).pathname;
  const { fallback, stages: inputs } = canonStageInputs(root);
  const stages = inputs.map(({ book, path }) => ({ book, document: JSON.parse(readFileSync(path, 'utf8')) }));
  const axis = axisInputs(`${root}mod-kit/generated/deepseek-v4-flash/character-canon`, fallback);
  const checked = checkSaveContractRecords(records, { snapshot, stages, timelineNodes: axis('story-timeline').nodes, axisNodes: axis('axis-binding').nodes });
  assert.deepEqual(checked.errors, []);
  assert.equal(checked.explained.size, 5);
  for (const kind of ['retiredEvents', 'movedCompletionFlags', 'supersededTimelineBeats', 'eventAnchors']) {
    for (const record of records[kind]) for (const file of record.verifiedBy) assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
  }
});

test('旧档：建康关已烘焙进存档的退役拍照旧可激活、按原完成标记结算，读档不报错', async () => {
  const { eventId, stageId, flagPaths: [flagPath] } = records.retiredEvents[0];
  const flag = flagPath.slice('flags.'.length);
  const stage = json(`src/modules/scenarioMods/builtins/data/${stageId}.json`);
  assert.ok(!stage.scenario.events.some(e => e.id === eventId), '现行内置关没有这一拍');
  // 照 fa701a88 之前的样子把这一拍放回关卡再建档（开放条件、完成条件、动作合同为当时原值；说明文字与本测试无关，从略）。
  stage.scenario.initialFlags[flag] = false;
  stage.scenario.chapters.find(c => c.id === 'lcq.chapter.stage_08_jiankang_coup_ambush').eventIds.push(eventId);
  stage.scenario.events.push({
    id: eventId, name: '旧版首次接触', description: '旧版首次接触',
    conditions: ['ashes_delivered', 'wounded_escorted'].map(path => ({ path: `pathReceipts.lcq.event.xiaoyaoyi_arrives.path.${path}`, operator: 'neq', value: true })),
    completion: [{ path: flagPath, operator: 'eq', value: true }],
    relatedCharacterIds: ['liuchao.character.xiao_yao_yi'], critical: false, objective: '完成首次接触',
    playerCompletionContract: { kind: 'objective_action', settleOn: ['success'], actions: [{ id: 'advance_curated_event', label: '完成首次接触', actionText: '我留在现场观察并回应。', timeCost: 1, outcomeText: { success: '已完成。', partial: '无。', failure: '无。' } }] },
  });
  const { createMinimalSaveDataV3 } = await loadTs('../src/utils/dataRepair.ts');
  const { applyStrictScenarioInitializationToSave, buildStrictScenarioInitialization } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
  const { advanceScenarioRuntime } = await loadTs('../src/modules/scenarioMods/runtime.ts');
  const { applyLoadRepairs } = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  let save = applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(stage, '2026-12-10T00:00:00.000Z'));
  const rt = () => save.世界.状态.剧本模组;
  applyLoadRepairs(save);
  save = advanceScenarioRuntime(save).saveData;
  assert.ok(rt().events.some(e => e.id === eventId), '读档后这一拍仍在档里');
  assert.ok(rt().activeEventIds.includes(eventId) && !rt().completedEventIds.includes(eventId));
  rt().flags[flag] = true;
  save = advanceScenarioRuntime(save).saveData;
  assert.ok(rt().completedEventIds.includes(eventId), '按原完成标记结算');
});

test('旧档：太泉「寻找出口」换完成标记有读档修补，原标记仍归所在章', async () => {
  const { stageId, eventId, from, to } = records.movedCompletionFlags[0];
  const stage = json(`src/modules/scenarioMods/builtins/data/${stageId}.json`);
  assert.ok(stage.scenario.chapters.some(c => (c.completion || []).some(x => x.path === from)), '原标记仍是所在章的完成标记');
  const { repairTaiquanCoreSharedCompletion } = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
  const current = stage.scenario.events.find(e => e.id === eventId);
  assert.equal(current.completion[0].path, to);
  // 旧档的样子：这一拍和上一拍共用所在章的完成标记，标记表里没有新标记。
  const oldEvents = () => structuredClone(stage.scenario.events).map(e => (e.id === eventId ? { ...e, completion: [{ path: from, operator: 'eq', value: true }] } : e));
  const state = { modId: stageId, events: oldEvents(), completedEventIds: [], flags: {} };
  assert.equal(repairTaiquanCoreSharedCompletion(state), 1);
  assert.deepEqual(state.events.find(e => e.id === eventId).completion, current.completion);
  assert.equal(state.flags[to.slice('flags.'.length)], false);
  assert.equal(repairTaiquanCoreSharedCompletion(state), 0, '幂等');
  const done = { modId: stageId, events: oldEvents(), completedEventIds: [eventId], flags: {} };
  assert.equal(repairTaiquanCoreSharedCompletion(done), 0, '已完成的拍不动');
});
