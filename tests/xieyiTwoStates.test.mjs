// 谢艺只有已死、养伤中两种状态（规则库 R-081；总策划 2026-12-17 22:58）：
// ① 失踪的动作和分版全部撤掉；② 旧档里写成失踪、或被模型改回「活着」的，读档改正，晋宋三拍有主线按钮；③ 模型指令不能把已死的人改回活着。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/modules/contentPacks/index.ts');
const L = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const pipeline = await loadTs('../src/utils/modelCommandPipeline.ts');
const STATUS = 'character.xie_yi.status', LONGREST = 'branch.lcq.if_xieyi_longrest.active', ABSENCE = 'world.xieyi_absence.active';
const checkpoint = name => JSON.parse(readFileSync(new URL(`./fixtures/checkpoints/${name}.json`, import.meta.url), 'utf8')).saves[0].存档数据;
const rt = save => save.世界.状态.剧本模组;
const stage = id => P.applyContentPackOverlays(JSON.parse(readFileSync(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`, import.meta.url), 'utf8')));
const S07 = stage('lcq.stage_07_qingyuan_jiankang'), LIN = stage('lyl.lin_an_bridge');

test('① 晋宋三拍没有失踪的动作和分版', () => {
  for (const [mod, id] of [[S07, 'lcq.event.xiaoyaoyi_arrives'], [S07, 'lcq.event.s07_05_eight_steeds_informed'], [LIN, 'lyl.event.lin_an_bridge_xieyi_tomb']]) {
    const event = mod.scenario.events.find(e => e.id === id);
    assert.doesNotMatch(JSON.stringify(event), /missing|xieyi_absence|下落未明|下落不明|失踪/, id);
  }
});

for (const [name, flags, want, removed] of [
  ['失踪', { [STATUS]: 'missing', [ABSENCE]: true }, 'dead'],
  ['被模型改回活着', { [STATUS]: 'alive' }, 'dead'],
  ['养伤线上写成失踪', { [STATUS]: 'missing', [LONGREST]: true }, 'longrest'],
  ['养伤线上写成活着', { [STATUS]: 'alive', [LONGREST]: true }, 'longrest'],
]) {
  test(`② 读档改正：${name} → ${want}，晋、宋三拍都有对应按钮`, () => {
    const save = checkpoint('formal-jin-entry');
    Object.assign(rt(save).flags, flags);
    L.applyLoadRepairs(save);
    assert.equal(rt(save).flags[STATUS], want);
    assert.equal(rt(save).flags[ABSENCE], undefined);
    const again = structuredClone(rt(save).flags);
    L.applyLoadRepairs(save);
    assert.deepEqual(rt(save).flags, again, '再读一次不变');
    const buttons = (mod, id, flagsNow) => {
      const event = structuredClone(mod.scenario.events.find(e => e.id === id));
      const chapter = mod.scenario.chapters.find(c => (c.eventIds || []).includes(id));
      const s = { 角色: { 位置: { 描述: '晋·建康', locationId: 'liuchao.location.jiankang' } }, 世界: { 状态: { 剧本模组: {
        modId: mod.manifest.id, flags: { ...mod.scenario.initialFlags, ...flagsNow }, chapters: structuredClone(mod.scenario.chapters), currentChapterId: chapter.id,
        events: [event], activeEventIds: [id], completedEventIds: [], completedChapterIds: [], offscreenResolvedEventIds: [],
        eventActionStates: {}, pathReceipts: {}, playerKnowledge: {}, stallTurns: 0, worldTurn: 1, canon: structuredClone(mod.canon),
      } } } };
      const first = R.getCurrentStoryEventActions(s).find(a => a.actionId === 'meet_yueshuang_outside_linan');
      if (first) { R.recordStoryEventStructuredAction(s, first); rt(s).worldTurn += 1; }
      return R.getCurrentStoryEventActions(s).map(a => a.actionId);
    };
    const now = Object.fromEntries([STATUS, LONGREST].filter(k => rt(save).flags[k] !== undefined).map(k => [k, rt(save).flags[k]]));
    const dead = want === 'dead';
    assert.deepEqual(buttons(S07, 'lcq.event.xiaoyaoyi_arrives', now), [dead ? 'deliver_ashes' : 'escort_wounded']);
    assert.deepEqual(buttons(S07, 'lcq.event.s07_05_eight_steeds_informed', now), dead ? ['report_death'] : ['claim_escort', 'claim_investigate']);
    assert.deepEqual(buttons(LIN, 'lyl.event.lin_an_bridge_xieyi_tomb', now), [dead ? 'worship_yue_and_xieyi_tomb' : 'worship_yue_only']);
  });
}

test('② 不该动的不动：已死、养伤、状态缺值；托付还没做完的档', () => {
  for (const flags of [{ [STATUS]: 'dead' }, { [STATUS]: 'longrest', [LONGREST]: true }, {}]) {
    const runtime = { flags: { ...flags }, completedEventIds: ['lcq.event.xieyi_entrustment'] };
    assert.equal(A.repairFateStatuses(runtime), 0);
    assert.deepEqual(runtime.flags, flags);
  }
  const before = { flags: { [STATUS]: 'missing', [ABSENCE]: true }, completedEventIds: [] };
  assert.equal(A.repairFateStatuses(before), 0);
  assert.equal(before.flags[STATUS], 'missing');
});

const send = async (save, key, value) => (await pipeline.validateModelCommandPipeline([{ action: 'set', key: '世界.状态.剧本模组.flags.' + key, value }], save)).validCommands.length === 1;

test('③ 已死的人，模型指令改不回活着（含嵌套写法、养伤分支标记）', async () => {
  const save = checkpoint('formal-jin-entry');
  assert.equal(rt(save).flags[STATUS], 'dead');
  for (const [key, value] of [
    [STATUS, 'alive'], [STATUS, 'missing'], [STATUS, null], ['character.xie_yi', { status: 'alive' }], ['character', { xie_yi: { status: 'longrest' } }],
    [LONGREST, true], ['branch.lcq', { if_xieyi_longrest: { active: true } }],
  ]) assert.equal(await send(save, key, value), false, `${key} = ${JSON.stringify(value)} 应被拒`);
  assert.equal(await send(save, STATUS, 'dead'), true, '重复写已死照常放行');
});

test('③ 通用：凝羽记为已死后同样改不回；没死的人照常可写', async () => {
  const save = checkpoint('formal-jin-entry');
  const key = 'character.ning_yu.status';
  assert.equal(await send(save, key, 'alive'), true);
  rt(save).flags[key] = 'dead';
  assert.equal(await send(save, key, 'alive'), false);
  delete rt(save).flags[key];
  (rt(save).divergences ??= []).push({ id: 'd', eventId: 'x', worldDelta: '', evidence: '', sequence: 1, characterStates: [{ characterId: 'liuchao.character.ning_yu', status: 'dead' }] });
  assert.equal(await send(save, key, 'alive'), false, '分歧账里记的已死也算');
});
