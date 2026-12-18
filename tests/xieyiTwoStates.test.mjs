// 谢艺只有已死、养伤中两种状态（规则库 R-081；总策划 2026-12-17 22:58）：
// ① 失踪的动作和分版全部撤掉；② 旧档里写成失踪、只剩失踪标记、或被模型改回「活着」的，读档改正，晋宋三拍有主线按钮；③ 模型指令不能把已死的人改回活着；
// ④ 生死只由南荒托付那一拍决定，养伤线上也改不成已死（用户 2026-12-18）；⑤ 分歧落账不再写出失踪。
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
  ['只有失踪标记、没有状态', { [STATUS]: undefined, [ABSENCE]: true }, 'dead'],
  ['养伤线上只有失踪标记、没有状态', { [STATUS]: undefined, [ABSENCE]: true, [LONGREST]: true }, 'longrest'],
  ['已死写成不标准的 Dead（带空格、大写）', { [STATUS]: ' Dead ' }, 'dead'],
  ['养伤写成不标准的 LongRest', { [STATUS]: 'LongRest', [LONGREST]: true }, 'longrest'],
  ["状态写养伤、养伤旗标是字符串 'true'（Codex 第三轮）", { [STATUS]: 'longrest', [LONGREST]: 'true' }, 'longrest'],
  ["状态写已死、养伤旗标是字符串 'true'", { [STATUS]: 'dead', [LONGREST]: 'true' }, 'longrest'],
  ['状态写养伤、没有养伤旗标', { [STATUS]: 'longrest' }, 'dead'],
  ['养伤线上状态写成已死', { [STATUS]: 'dead', [LONGREST]: true }, 'longrest'],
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

test('③ 已死的人，状态键下的异常值一律拒（对象、数组、更深一层的键）', async () => {
  const save = checkpoint('formal-jin-entry');
  for (const [key, value] of [
    [STATUS, {}], [STATUS, []], [STATUS, ['dead']], [STATUS, { value: 'dead' }], [STATUS + '.value', 'dead'], [STATUS, true], [STATUS, 0],
    ['character.xie_yi', { status: {} }], ['character', { xie_yi: { status: ['dead'] } }],
  ]) assert.equal(await send(save, key, value), false, `${key} = ${JSON.stringify(value)} 应被拒`);
  for (const value of [' Dead ', 'Dead', 'dead ', 'DEAD']) assert.equal(await send(save, STATUS, value), false, `不标准写法 ${JSON.stringify(value)} 应被拒`);
  const living = 'character.ning_yu.status';
  assert.equal(await send(save, living, ' Dead '), false, '没死的人也只收标准写法');
  assert.equal(await send(save, living, 'dead'), true);
});

test('④ 谢艺的生死只由托付那一拍决定：养伤线上模型指令改不成已死，也关不掉养伤分支', async () => {
  const save = checkpoint('formal-jin-entry');
  Object.assign(rt(save).flags, { [STATUS]: 'longrest', [LONGREST]: true });
  for (const [key, value] of [
    [STATUS, 'dead'], [STATUS, 'alive'], [STATUS, 'missing'], [STATUS, null], [STATUS, {}], ['character.xie_yi', { status: 'dead' }],
    [LONGREST, false], [LONGREST, 'false'], [LONGREST, null], [LONGREST, {}], [LONGREST + '.x', true], ['branch.lcq', { if_xieyi_longrest: { active: false } }],
  ]) assert.equal(await send(save, key, value), false, `${key} = ${JSON.stringify(value)} 应被拒`);
  assert.equal(await send(save, STATUS, 'longrest'), true, '原样重写照常放行');
  assert.equal(await send(save, LONGREST, true), true);
  assert.equal(await send(save, LONGREST, 'true'), false, "字符串 'true' 不算原样重写：落盘后读档改正和生死锁都不认它");
  assert.equal(await send(save, STATUS, 'LongRest'), false);
  const dead = checkpoint('formal-jin-entry');
  assert.equal(await send(dead, LONGREST, false), true, '已死线上原样写 false 放行');
  assert.equal(await send(dead, LONGREST, 'false'), false);
});

test("④ 养伤旗标落成字符串 'true' 的档：和剧情条件一样当它开着，按养伤线算，读档时旗标改成布尔值", () => {
  const runtime = { flags: { [STATUS]: 'missing', [LONGREST]: 'true' }, completedEventIds: ['lcq.event.xieyi_entrustment'] };
  assert.equal(A.lockedFate(runtime, 'xie_yi').status, 'longrest');
  assert.equal(A.repairFateStatuses(runtime), 1);
  assert.deepEqual(runtime.flags, { [STATUS]: 'longrest', [LONGREST]: true });
  const falsy = { flags: { [STATUS]: 'longrest', [LONGREST]: 'false' }, completedEventIds: ['lcq.event.xieyi_entrustment'] };
  assert.equal(A.lockedFate(falsy, 'xie_yi').status, 'dead');
  assert.equal(A.repairFateStatuses(falsy), 1);
  assert.equal(falsy.flags[STATUS], 'dead');
});

test('④ 旧档状态和养伤旗标对不上：读档改正和生死锁给同一个结论，两个方向都按旗标', async () => {
  const done = ['lcq.event.xieyi_entrustment'];
  for (const [status, flag, want] of [
    ['longrest', 'true', 'longrest'], ['longrest', undefined, 'dead'], ['longrest', false, 'dead'], [' LongRest ', 'false', 'dead'],
    ['dead', true, 'longrest'], ['dead', 'true', 'longrest'], [' Dead ', true, 'longrest'],
  ]) {
    const runtime = { flags: { [STATUS]: status, ...(flag === undefined ? {} : { [LONGREST]: flag }) }, completedEventIds: done };
    const label = `${JSON.stringify(status)} 配 ${JSON.stringify(flag)}`;
    assert.equal(A.lockedFate(runtime, 'xie_yi').status, want, label);
    assert.equal(A.repairFateStatuses(runtime), 1, label);
    assert.equal(runtime.flags[STATUS], want, label);
    assert.equal(A.lockedFate(runtime, 'xie_yi').status, runtime.flags[STATUS], `${label}：改正后状态和生死锁一致`);
    if (want === 'longrest') assert.equal(runtime.flags[LONGREST], true, `${label}：开着的旗标是布尔值`);
    assert.equal(A.repairFateStatuses(runtime), 0, `${label}：再读一次不动`);
  }
  // 走真实读档：改正后模型指令原样重写放行、写反被拒（按钮见上面 ② 的同名三组）。
  for (const [status, flag, dead] of [['longrest', undefined, true], ['longrest', 'true', false], ['dead', true, false]]) {
    const save = checkpoint('formal-jin-entry');
    Object.assign(rt(save).flags, { [STATUS]: status, [LONGREST]: flag });
    L.applyLoadRepairs(save);
    assert.equal(rt(save).flags[STATUS], dead ? 'dead' : 'longrest');
    assert.equal(await send(save, STATUS, dead ? 'dead' : 'longrest'), true);
    assert.equal(await send(save, STATUS, dead ? 'longrest' : 'dead'), false);
    assert.equal(await send(save, LONGREST, !dead), true);
    assert.equal(await send(save, LONGREST, dead), false);
  }
});

test("④ 还没经过读档改正、旗标是字符串 'true' 的运行中存档：守卫也按养伤线锁", async () => {
  const save = checkpoint('formal-jin-entry');
  Object.assign(rt(save).flags, { [STATUS]: 'longrest', [LONGREST]: 'true' });
  assert.equal(await send(save, LONGREST, false), false);
  assert.equal(await send(save, STATUS, 'dead'), false);
  assert.equal(await send(save, LONGREST, true), true);
});

test('④ 分歧对账也守生死锁：托付完成后两个方向都写不反，不开养伤分支、不落账', async () => {
  const D = await loadTs('../src/modules/scenarioMods/divergenceLedger.ts');
  const input = status => [{ id: 'lcq.event.s06_03', verdict: 'void', evidence: 'e', worldDelta: `对账说谢艺 ${status}`, characterStates: { 'liuchao.character.xie_yi': status, 'liuchao.character.xiao_zi': 'missing' } }];
  const done = ['lcq.event.xieyi_entrustment'];
  for (const status of ['longrest', 'alive', 'incapacitated', ' LongRest ']) {
    const flags = { [STATUS]: 'dead' };
    const runtime = { flags: { ...flags }, completedEventIds: done };
    assert.deepEqual(D.recordReconcileDivergences(runtime, input(status)), [], `已死线上对账写 ${status}`);
    assert.deepEqual(runtime.flags, flags);
    assert.deepEqual(runtime.divergences, []);
  }
  for (const status of ['dead', 'alive', 'DEAD']) {
    const flags = { [STATUS]: 'longrest', [LONGREST]: true };
    const runtime = { flags: { ...flags }, completedEventIds: done };
    assert.deepEqual(D.recordReconcileDivergences(runtime, input(status)), [], `养伤线上对账写 ${status}`);
    assert.deepEqual(runtime.flags, flags);
  }
  const same = { flags: { [STATUS]: 'longrest', [LONGREST]: true }, completedEventIds: done };
  assert.equal(D.recordReconcileDivergences(same, input('longrest')).length, 1, '和定下的一样照常落账');
  assert.equal(same.flags[STATUS], 'longrest');
  const sameDead = { flags: { [STATUS]: 'dead' }, completedEventIds: done };
  assert.equal(D.recordReconcileDivergences(sameDead, input(' Dead ')).length, 1);
  assert.equal(sameDead.flags[STATUS], 'dead', '落盘是标准写法');
  assert.equal(sameDead.flags[LONGREST], undefined);
  const before = { flags: {}, completedEventIds: [] };
  assert.equal(D.recordReconcileDivergences(before, input('longrest')).length, 1, '托付完成前（引擎救治成功就走这里）照常写');
  assert.equal(before.flags[STATUS], 'longrest');
  assert.equal(before.flags[LONGREST], true);
});

test('④ 托付还没做完时不锁：状态照常可写', async () => {
  const save = checkpoint('formal-jin-entry');
  const r = rt(save);
  delete r.flags[STATUS];
  A.setPartyAbsenceRulesForTest({ ...A.partyAbsenceRules(), fateStatuses: A.partyAbsenceRules().fateStatuses.map(rule => ({ ...rule, eventId: 'no.such.event' })) });
  try { assert.equal(await send(save, STATUS, 'longrest'), true); } finally { A.setPartyAbsenceRulesForTest(); }
});

test('⑤ 分歧落账：谢艺、凝羽的 missing 不写旗标、不进账、不进提示词；别人的 missing 照写', async () => {
  const D = await loadTs('../src/modules/scenarioMods/divergenceLedger.ts');
  const runtime = { flags: {} };
  const added = D.recordReconcileDivergences(runtime, [{ id: 'lcq.event.s06_03', verdict: 'void', evidence: 'e', worldDelta: '战场被洪水冲毁',
    characterStates: { 'liuchao.character.xie_yi': 'MISSING', 'liuchao.character.ning_yu': 'missing', 'liuchao.character.xiao_zi': 'missing' } }]);
  assert.deepEqual(added[0].characterStates, [{ characterId: 'liuchao.character.xiao_zi', status: 'missing' }]);
  assert.deepEqual(runtime.flags, { 'character.xiao_zi.status': 'missing' });
  const old = [{ id: 'd', eventId: 'lcq.event.s06_03', worldDelta: '旧档里的一条', evidence: '', sequence: 1, characterStates: [{ characterId: 'liuchao.character.xie_yi', status: 'missing' }, { characterId: 'liuchao.character.xiao_zi', status: 'missing' }] }];
  const prompt = D.formatDivergencePrompt(old);
  assert.doesNotMatch(prompt, /xie_yi/);
  assert.match(prompt, /xiao_zi=missing/);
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
