// 8095 切片 · 隔离：切片的范围表不进主游戏的正式试玩集合，主游戏的动作句保持原样。
// 本文件单独用主仓已有的 loadReconcileChainHarness（它一导入就加载 runtime.ts）；不与 loadSliceHarness 或 loadTs 混用。
// 不只比文件哈希：用正式模式、已到场、可执行的合成档真走一遍 getCurrentStoryEventActions。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load, R, quiet } from './loadReconcileChainHarness.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SCOPE = JSON.parse(readFileSync(join(ROOT, 'mod-kit/slice8095/scope.json'), 'utf8'));
const { CONTENT_PACKS } = await load('modules/contentPacks/index.ts');
const NS = await load('modules/scenarioMods/playtestNarrativeScope.ts');
const B = await load('modules/scenarioMods/builtins/index.ts');
const I = await load('modules/scenarioMods/strictInitializer.ts');
const DR = await load('utils/dataRepair.ts');

// 切片引用的六个真实事件（写死在这里作对照；范围表若改了它们，下面第一条会先报）
const REAL_EVENTS = ['lcq.event.yun_ruyao_private_vow', 'lcq.event.s08_05_breakthrough', 'lcq.event.s08_06_pursuit_repelled', 'lyl.event.han_palace_endgame_01_beat', 'lyl.event.han_palace_endgame_07_beat', 'lyg.event.debut_lvzhi'];
const HAN_FIRST = REAL_EVENTS[3], TEMPLATE_PREFIX = '我按当前主线目标行动：';

test('范围表引用的真实事件正是这六个', () => {
  const real = SCOPE.scenes.flatMap(sc => sc.acts).map(a => a.eventId).filter(Boolean);
  assert.deepEqual([...new Set(real)].sort(), [...REAL_EVENTS].sort());
});

test('正式试玩集合保持基线：五个试玩，六个事件都不在任何试玩的事件窗里', () => {
  assert.deepEqual(CONTENT_PACKS.playtests.map(p => p.id), ['qingyu', 'nanhuang-1', 'nanhuang-2', 'nanhuang-3', 'landing']);
  const scoped = new Set(CONTENT_PACKS.playtests.flatMap(p => p.eventIds));
  for (const id of REAL_EVENTS) {
    assert.ok(!scoped.has(id), `${id} 不在试玩事件窗里`);
    assert.equal(NS.isQingyuOpeningPlaytestEventId(id), false);
    assert.equal(NS.isScopedPlayerPresentationEvent(id), false);
    assert.equal(NS.isScopedPlayerPresentationEvent(id, 'playtest'), false);
  }
  // 正对照：现有试玩事件仍在范围内（否则上面的 false 说明不了什么）
  const known = CONTENT_PACKS.playtests[0].eventIds[0];
  assert.ok(known && scoped.has(known));
  assert.equal(NS.isScopedPlayerPresentationEvent(known), true);
  assert.ok(!CONTENT_PACKS.playtests.some(p => /slice|8095|v7/i.test(`${p.id} ${p.kind} ${p.extensionKey}`)), '没有切片试玩注册');
  assert.ok(!existsSync(join(ROOT, 'src/modules/contentPacks/packs/slice8095')), '没有切片内容包目录');
});

function formalSave(modId) {
  const mod = B.BUILTIN_SCENARIO_MODS.find(m => m.manifest.id === modId);
  assert.ok(mod, `内置关 ${modId} 已物化`);
  const save = I.applyStrictScenarioInitializationToSave(DR.createMinimalSaveDataV3(), I.buildStrictScenarioInitialization(mod, '2026-11-01T00:00:00.000Z'));
  return quiet(() => R.advanceScenarioRuntime(save)).saveData;
}

test('汉宫首拍的动作句：正式模式下仍是去掉模板前缀的原句', () => {
  let save = formalSave('lyl.han_palace_endgame'), action = null;
  for (let n = 0; n < 60 && !action; n++) {
    const acts = R.getCurrentStoryEventActions(save);
    assert.ok(acts.length > 0, `第 ${n} 步有可执行的动作`);
    action = acts.find(a => a.eventId === HAN_FIRST) || null;
    if (action) break;
    quiet(() => R.recordStoryEventStructuredAction(save, acts[0]));
    save = quiet(() => R.advanceScenarioRuntime(save)).saveData;
  }
  assert.ok(action, '走到了汉宫首拍，且已到场、可执行');
  assert.equal(save.世界.状态.剧本模组.storyMode, undefined, '正式模式（不是试玩档）');
  assert.equal(action.source, 'event_engine', '是合同动作，不是赶路');
  assert.equal(action.actionText, `${TEMPLATE_PREFIX}前往吕冀营帐查探情况`, '事件数据里的动作文本没有被改');
  assert.equal(action.playerLine, '我前往吕冀营帐查探情况');
  assert.ok(!action.playerLine.includes(TEMPLATE_PREFIX), '玩家看到的句子不带模板前缀');
});

test('正对照：现有试玩事件走同一入口，仍按试玩范围出句', () => {
  const known = CONTENT_PACKS.playtests[0].eventIds[0];
  const save = formalSave('lcq.stage_01');
  const acts = R.getCurrentStoryEventActions(save).filter(a => a.eventId === known);
  assert.ok(acts.length > 0, `开局就在试玩事件 ${known} 上`);
  for (const a of acts) assert.ok(a.playerLine && !a.playerLine.includes(TEMPLATE_PREFIX));
});

test('切片代码没有接进主游戏：src 里只有 src/slice 自己引用切片数据', async () => {
  const { execFileSync } = await import('node:child_process');
  // grep 退出码 1 才是「没有命中」；别的错误（找不到 grep、目录读不了、表达式写错）照抛，不当成没有命中
  const grep = (pattern) => { try { return execFileSync('grep', ['-rlE', pattern, 'src', '--include=*.ts', '--include=*.vue'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').filter(Boolean); } catch (e) { if (e.status === 1) return []; throw e; } };
  assert.ok(grep('createSliceSource').some(f => f.startsWith('src/slice/')), '正对照：这个 grep 确实搜得到东西');
  assert.throws(() => grep('('), '表达式写错时报错，而不是当成没有命中');
  assert.deepEqual(grep('mod-kit/slice8095|npc-constraints\\.json').filter(f => !f.startsWith('src/slice/')), []);
  assert.deepEqual(grep("from ['\"](@/slice|\\.\\./slice|\\./slice|\\.\\./\\.\\./slice)").filter(f => !f.startsWith('src/slice/')), []);
});
