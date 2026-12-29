// status.<statusId>：主角状态栏里现在有没有这个状态（总策划 2026-12-29 代定「V5 秦桧改读玩家可见的解蛊状态」用）。
// 读存档里的主角状态账；没存档读不到（一律不成立）。只收 eq。状态 id 须在状态目录里。
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const LC = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const { evaluateScenarioCondition } = await loadTs('../src/modules/scenarioMods/runtime.ts');
const { parseScenarioMod, validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { applyStrictScenarioInitializationToSave, buildStrictScenarioInitialization } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const AS = await loadTs('../src/modules/scenarioMods/freeAction/actorStatus.ts');
const PI = await loadTs('../src/modules/scenarioMods/playerIdentity.ts');

const rawMod = async () => JSON.parse(await readFile(new URL('./fixtures/scenario-mod/minimal.json', import.meta.url), 'utf8'));
const rt = save => save.世界.状态.剧本模组;
const cond = (value, operator = 'eq') => ({ path: 'status.poison.ice_gu', operator, value });

async function save() {
  const s = await initialized();
  rt(s).opening = { ...(rt(s).opening || {}), playerCharacterId: 'liuchao.character.cheng_zongyang' };
  return s;
}
async function initialized() {
  return applyStrictScenarioInitializationToSave(
    { 元数据: { 时间: { 年: 224, 月: 1, 日: 1, 小时: 8, 分钟: 0 } }, 角色: { 位置: { 描述: '旧地点' } }, 世界: { 信息: {}, 状态: {} }, 系统: { 扩展: {} } },
    buildStrictScenarioInitialization(parseScenarioMod(await rawMod()), '2026-06-22T00:00:00.000Z'),
  );
}

test('解析：status.<id> 是账本路径，只收 eq', () => {
  assert.deepEqual(LC.parseLedgerPath('status.poison.ice_gu'), { kind: 'status', id: 'poison.ice_gu' });
  assert.deepEqual(LC.ledgerOperatorsOf(LC.parseLedgerPath('status.poison.ice_gu')), ['eq']);
});

test('求值：没挂＝false，挂上＝true；变体与事件条件两条路结果一致', async () => {
  const s = await save();
  const playerId = PI.scenarioPlayerId(s);
  assert.ok(playerId, '夹具里认得出主角');
  assert.equal(LC.evaluateLedgerCondition(cond(false), rt(s), s), true);
  assert.equal(LC.evaluateLedgerCondition(cond(true), rt(s), s), false);
  assert.equal(evaluateScenarioCondition(cond(false), s, rt(s)), true);
  assert.ok(AS.applyActorStatus(s, playerId, 'poison.ice_gu', { sourceId: 'test', minutes: null }).ok);
  assert.equal(LC.evaluateLedgerCondition(cond(true), rt(s), s), true);
  assert.equal(LC.evaluateLedgerCondition(cond(false), rt(s), s), false);
  assert.equal(evaluateScenarioCondition(cond(false), s, rt(s)), false);
  assert.equal(evaluateScenarioCondition(cond(true), s, rt(s)), true);
});

test('负例：没传存档读不到，eq true / eq false 都不成立；neq 不支持', async () => {
  const s = await save();
  for (const value of [true, false]) {
    assert.equal(LC.evaluateLedgerCondition(cond(value), rt(s)), false);
    assert.equal(evaluateScenarioCondition(cond(value), undefined, rt(s)), false);
  }
  assert.equal(LC.evaluateLedgerCondition(cond(true, 'neq'), rt(s), s), false);
});

test('校验：未知状态 id、neq、非布尔值都拒收；正确写法零问题', async () => {
  const codes = async conditions => { const raw = await rawMod(); raw.scenario.events[0].conditions = conditions; return validateScenarioMod(raw).issues.map(i => i.code); };
  assert.deepEqual(await codes([cond(false)]), []);
  assert.ok((await codes([{ path: 'status.no.such_status', operator: 'eq', value: false }])).includes('missing_reference'));
  assert.ok((await codes([cond(true, 'neq')])).includes('invalid_enum'));
  assert.ok((await codes([cond('yes')])).includes('invalid_value'));
});
