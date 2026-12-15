// 汉线「上汤脚店案」一拍＋岳遗产链读「认识卢景」（用户 2026-12-15 13:39 定甲版）。
// 新拍排在「广源行旧账」之后、太泉余波第 8 拍之前，默认路线必经；做完后相识账里卢景＝见过。
// 锁：月旦评、霍府别院、武帝像前（汉线收束拍）三拍的 conditions 和主线动作的 visibleWhen 各有一条「相识账里有卢景」。
//   这三拍都在主线顺序上，引擎按顺序激活、不判 conditions（runtime.ts 只对主线顺序以外的拍判），真正拦住的是 visibleWhen：
//   轮到这一拍但没有相识时只剩引擎自带的「留意四周」，交原来的动作不落账。
// 全部走引擎真实入口：正式建档 + mainlineWalker 的 step 推进；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const repairs = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const NV = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');

const LU = 'liuchao.character.lu_jing';
const AF = 'lyl.taiquan_afterfall', LY = 'lyl.luoyang_cloud_secret', MJ = 'lyg.mijing_rumen';
const JIN = 'lyl.event.jin_guangyuan_ledger', CASE = 'lyl.event.han_case_with_lujing', BEAT08 = 'lyl.event.taiquan_afterfall_08_beat';
const LOCKS = { 'lyl.event.han_yuedan_ping': LY, 'lyl.event.han_huo_villa': LY, 'lyg.event.s02_09': MJ };
const CLOSE = 'lyg.event.s02_09';
const LOCK = { path: `acq.${LU}`, operator: 'exists' };
// 锁住时的提示（总策划 2026-12-15 14:40 代定第 3 条）：三拍各一条只换目标的说法，读「相识账里卢景低于见过」。
const HINT = '星月湖尚不信任你——先结识卢景，岳帅留下的线索才会对你敞开';

const MODS = await loadMainlineMods();
const modOf = (id, mods = MODS) => mods.find(m => m.manifest.id === id);
const eventOf = (mod, id) => mod.scenario.events.find(e => e.id === id);
const lu = save => rt(save).acquaintances?.[LU];
const quiet = async fn => { const k = ['log', 'info', 'warn', 'debug'], o = k.map(x => console[x]); k.forEach(x => { console[x] = () => {}; }); try { return await fn(); } finally { k.forEach((x, i) => { console[x] = o[i]; }); } };

/** 汉线几关没有创角预设，补第一关的年龄，其余照正式建档路径。 */
const AGE = modOf('lcq.stage_01').scenario.opening.creationPreset.age;
function startAt(mod) {
  const opening = mod.scenario.opening;
  return formalNewSave(opening.creationPreset ? mod : { ...mod, scenario: { ...mod.scenario, opening: { ...opening, creationPreset: { age: AGE } } } });
}
/** 走到 until 成立；记下新拍与三把锁轮到、完成时的相识档。走不到就报停在哪。 */
function walk(save, until, { mods = MODS, limit = 600 } = {}) {
  const active = {}, done = {}, before = {};
  for (let n = 0; n < limit; n++) {
    const s = rt(save);
    for (const id of [CASE, ...Object.keys(LOCKS)]) {
      if (s.activeEventIds.includes(id) && !(id in active)) { active[id] = lu(save)?.kind ?? null; before[id] = structuredClone(save); }
      if (s.completedEventIds.includes(id) && !(id in done)) done[id] = lu(save)?.kind ?? null;
    }
    if (until(save)) return { save, active, done, before };
    save = step(save, mods, n).save;
  }
  assert.fail(`走不到：停在 ${rt(save).modId}，活跃 ${rt(save).activeEventIds}`);
}
const inStage = id => save => rt(save).modId === id;
const completed = id => save => rt(save).completedEventIds.includes(id);
const run = fn => withFixedHost(() => quiet(fn));

/** 改之前的关：没有新拍、三拍没有锁。 */
const OLD_MODS = MODS.map(mod => {
  if (![AF, LY, MJ].includes(mod.manifest.id)) return mod;
  const old = structuredClone(mod), sc = old.scenario;
  sc.events = sc.events.filter(e => e.id !== CASE);
  for (const c of sc.chapters) c.eventIds = c.eventIds.filter(id => id !== CASE);
  delete sc.initialFlags['event.han_case_with_lujing.done'];
  for (const e of sc.events) if (LOCKS[e.id]) {
    e.conditions = e.conditions.filter(c => c.path !== LOCK.path);
    for (const a of e.playerCompletionContract.actions) delete a.visibleWhen;
  }
  return old;
});

const FROM_START = await run(() => walk(startAt(modOf('lcq.stage_01')), completed(CLOSE), { limit: 900 }));

// 排在第 8 拍「卖官渠道」之后：人是在第 8 拍才从舞都到洛都的（P1-2 汉线舞都段），查案在洛都接的生意。原著里查案（第 20 集）在第 8 拍（#176）之前。
test('新拍在主线顺序上紧接太泉余波第 8 拍（人到洛都）之后、第 9 拍之前，必经且不挂地点', () => {
  const rail = CR.getCanonRailProfile(rt(startAt(modOf(AF)))).orderedEventIds;
  const at = rail.indexOf(CASE);
  assert.ok(at > 0);
  assert.deepEqual(rail.slice(at - 2, at + 2), [JIN, BEAT08, CASE, 'lyl.event.taiquan_afterfall_09_beat']);
  const e = eventOf(modOf(AF), CASE);
  assert.equal(e.critical, true);
  assert.equal(e.locationId, undefined);
  assert.deepEqual(e.relatedCharacterIds, ['liuchao.character.cheng_zongyang', LU]);
});

test('默认路线：新拍之前不认识卢景，做完后相识账记「见过」、出处是这一拍', () => {
  assert.equal(FROM_START.active[CASE], null);
  const { kind, atEventId, atStageId } = lu(FROM_START.save);
  assert.deepEqual({ kind, atEventId, atStageId }, { kind: 'encountered', atEventId: CASE, atStageId: AF });
});

test('三把锁：conditions 和主线动作各有一条「相识账里有卢景」，原有条件还在', () => {
  for (const [id, stage] of Object.entries(LOCKS)) {
    const { conditions, playerCompletionContract: { actions } } = eventOf(modOf(stage), id);
    assert.deepEqual(actions.map(a => a.visibleWhen), [[LOCK]], id);
    assert.equal(conditions.length, 2, id);
    assert.match(conditions[0].path, /^flags\.event\..+\.done$/);
    assert.deepEqual(conditions[1], LOCK, id);
  }
});

test('反例：没有卢景相识时三拍都不出主线按钮、交原来的动作也完不成；补回相识就能完成', () => run(() => {
  for (const id of Object.keys(LOCKS)) {
    const ready = FROM_START.before[id];
    const action = R.getCurrentStoryEventActions(ready).find(a => a.eventId === id && !a.actionId.startsWith('travel:'));
    assert.ok(action, `${id} 有主线动作`);
    const record = lu(ready);
    const locked = structuredClone(ready), s = rt(locked);
    // 账里删掉，并摘掉本关会再把这个人记进账的来源（开场名单、已完成的拍）
    delete s.acquaintances[LU];
    if (s.opening?.featuredCharacterIds) s.opening.featuredCharacterIds = s.opening.featuredCharacterIds.filter(x => x !== LU);
    for (const e of s.events) if (e.relatedCharacterIds) e.relatedCharacterIds = e.relatedCharacterIds.filter(x => x !== LU);
    let save = R.advanceScenarioRuntime(locked).saveData;
    assert.equal(lu(save), undefined, `${id}：来源已摘干净`);
    // 引擎自带的兜底：没有可做的动作时只给一条过时间的「留意四周」，不落完成
    assert.deepEqual(R.getCurrentStoryEventActions(save).map(a => a.actionId), [`idle:${id}`], `${id} 不出主线按钮`);
    // 锁住时任务日志和发给模型的目标换成提示句；有相识时照原目标
    const event = eventOf({ scenario: rt(save) }, id);
    assert.equal(NV.variantQuestObjective(event, save), HINT, `${id} 锁住时的提示`);
    assert.equal(NV.resolveScenarioEventNarrative(event, rt(save).flags, undefined, rt(save), save).objective, HINT);
    assert.equal(NV.variantQuestObjective(eventOf({ scenario: rt(ready) }, id), ready), undefined, `${id} 有相识时不换`);
    assert.equal(NV.resolveScenarioEventNarrative(event, rt(ready).flags, undefined, rt(ready), ready).objective, event.objective);
    const receipt = R.recordStoryEventStructuredAction(save, action);
    assert.equal(receipt.attempted, false, `${id} 交动作被拒`);
    for (let n = 0; n < 3; n++) save = step(save, MODS, n).save;
    assert.ok(!rt(save).completedEventIds.includes(id), `${id} 完不成`);

    rt(save).acquaintances[LU] = structuredClone(record);
    save = walk(save, completed(id), { limit: 12 }).save;
    assert.ok(rt(save).completedEventIds.includes(id), `${id} 有相识后能完成`);
  }
}));

test('从第一关和各汉线关起档：轮到锁拍时都已认识卢景，汉线走到收束', () => run(() => {
  const routes = { 'lcq.stage_01': FROM_START };
  for (const id of [AF, LY, 'lyl.han_palace_endgame', 'lyg.dingtao_beijing', MJ]) routes[id] = walk(startAt(modOf(id)), completed(CLOSE));
  for (const [id, route] of Object.entries(routes)) {
    const passed = Object.keys(LOCKS).filter(lock => lock in route.done);
    const expected = ['lcq.stage_01', AF, LY].includes(id) ? Object.keys(LOCKS) : [CLOSE];
    assert.deepEqual(passed, expected, id);
    for (const lock of passed) assert.equal(route.active[lock], 'encountered', `${id} → ${lock}`);
  }
  // 汉嗣关在三拍之后起档，不经过锁
  assert.ok(!modOf('lyg.han_succession').scenario.events.some(e => e.id in LOCKS));
}));

test('旧档①：人在太泉余波、存档里没有新拍——照旧走完进洛都，洛都开场认识卢景，汉线能收束', () => run(() => {
  const old = walk(startAt(modOf(AF, OLD_MODS)), completed(JIN), { mods: OLD_MODS }).save;
  assert.ok(!rt(old).events.some(e => e.id === CASE));
  repairs.applyLoadRepairs(old);
  const entered = walk(old, inStage(LY)).save;
  assert.ok(!rt(entered).completedEventIds.includes(CASE));
  assert.equal(lu(R.advanceScenarioRuntime(entered).saveData)?.kind, 'encountered');
  assert.deepEqual(eventOf({ scenario: rt(entered) }, 'lyl.event.han_yuedan_ping').conditions[1], LOCK, '进洛都用的是新条件');
  const end = walk(entered, completed(CLOSE));
  for (const id of Object.keys(LOCKS)) assert.equal(end.active[id], 'encountered', id);
}));

test('旧档②：人在洛都、存档里是没有锁的旧条件——照旧走完', () => run(() => {
  const old = startAt(modOf(LY, OLD_MODS));
  repairs.applyLoadRepairs(old);
  assert.equal(eventOf({ scenario: rt(old) }, 'lyl.event.han_yuedan_ping').conditions.length, 1);
  const end = walk(old, completed(CLOSE));
  assert.ok('lyl.event.han_yuedan_ping' in end.done && 'lyl.event.han_huo_villa' in end.done);
}));

test('旧档③：人已过洛都（汉宫、定陶），之后进秘境用新条件——收束拍能完成；连相识账都没有卢景的也行', () => run(() => {
  let old = walk(startAt(modOf(AF, OLD_MODS)), inStage('lyl.han_palace_endgame'), { mods: OLD_MODS }).save;
  for (const stage of ['lyl.han_palace_endgame', 'lyg.dingtao_beijing']) {
    old = walk(old, inStage(stage), { mods: OLD_MODS }).save;
    for (const forget of [false, true]) {
      const save = structuredClone(old);
      if (forget) delete rt(save).acquaintances[LU];
      repairs.applyLoadRepairs(save);
      const end = walk(save, completed(CLOSE));
      assert.equal(end.active[CLOSE], 'encountered', `${stage} 清掉相识＝${forget}`);
      assert.deepEqual(eventOf({ scenario: rt(end.save) }, CLOSE).conditions[1], LOCK);
    }
  }
}));

test('入库旧档：太泉中段、太泉收束、汉宫中段三份都能走到汉线收束', () => run(() => {
  for (const key of ['taiquan-mid', 'taiquan-end', 'han-mid']) {
    const bundle = JSON.parse(readFileSync(new URL(`./fixtures/lines-replay/${key}.json`, import.meta.url), 'utf8'));
    const find = v => (v && typeof v === 'object' ? (v.世界?.状态?.剧本模组 ? v : Object.values(v).map(find).find(Boolean)) : null);
    const save = find(bundle);
    repairs.applyLoadRepairs(save);
    const end = walk(save, completed(CLOSE));
    assert.equal(end.active[CLOSE], 'encountered', key);
  }
}));
