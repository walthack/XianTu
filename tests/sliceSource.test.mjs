// 8095 切片 · 数据源：直读 TS 源码建只读索引（不依赖 dist-slice、旧 demo 目录或外置部署输入）。
// 覆盖：内置关与包内关确实物化；范围表逐条解析得到；缺角色提示拒绝接管；地图只做展示投影、六处例外有漂移检测；
// 公开目录与当幕动态表不带后幕内容；迁入 mod-kit 的数据不含本机路径与内部备注。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ROOT, shimStats, sourceModule, createSource, load } from './loadSliceHarness.mjs';

const require = createRequire(import.meta.url);
const readJson = rel => JSON.parse(readFileSync(join(ROOT, rel), 'utf8'));
const SCOPE = readJson('mod-kit/slice8095/scope.json');
const PRESENT = readJson('mod-kit/slice8095/presentation.json');
const src = createSource();

test('直读源码：内置关经 require.context 物化，包内关并入', async () => {
  const B = await load('modules/scenarioMods/builtins/index.ts');
  assert.equal(shimStats.builtinsCompiled, 1, 'builtins/index.ts 只编译一次，且走了 context 垫片');
  const dataFiles = readdirSync(join(ROOT, 'src/modules/scenarioMods/builtins/data')).filter(f => f.endsWith('.json')).length;
  assert.ok(dataFiles > 0 && B.BUILTIN_SCENARIO_MODS.length >= dataFiles, `内置关 ${B.BUILTIN_SCENARIO_MODS.length} 个（data 目录 ${dataFiles} 个文件）`);
  const ids = new Set(B.BUILTIN_SCENARIO_MODS.map(m => m.manifest.id));
  for (const sc of SCOPE.scenes) for (const act of sc.acts) assert.ok(ids.has(act.modId), `${act.id} 的关 ${act.modId} 已装载`);
  assert.equal(src.version().counts.mods, B.BUILTIN_SCENARIO_MODS.length);
});

test('范围表：六场十五幕，每一幕的关、事件、在场名单都解析得到', async () => {
  const B = await load('modules/scenarioMods/builtins/index.ts');
  assert.deepEqual(sourceModule.validateScope(B.BUILTIN_SCENARIO_MODS), []);
  assert.equal(src.sceneIds.length, 6);
  assert.equal(SCOPE.scenes.reduce((n, sc) => n + sc.acts.length, 0), 15);
  const diag = src.diagnostics();
  for (const sc of SCOPE.scenes) {
    assert.equal(src.scenes[sc.id].stages.length, sc.acts.length, `${sc.id} 的幕数与范围表一致`);
    for (const [i, act] of sc.acts.entries()) {
      if (act.eventId) assert.ok(diag.mods[act.modId].includes(act.eventId), `${act.id} 的事件在 ${act.modId} 里`);
      for (const key of act.presentIds) assert.ok(sc.cast.some(c => c.key === key), `${act.id} 的在场者 ${key} 在本场授权名单里`);
      assert.equal(src.actContext(sc.id, i, { relations: [] }).actId, act.id);
    }
  }
});

test('缺必需的角色提示：拒绝接管，不带病启动', () => {
  assert.throws(() => sourceModule.createSliceSource({ personas: {} }), /拒绝接管/);
  assert.throws(() => sourceModule.createSliceSource({ personas: { lv_zhi: { judge: '', writer: '' } } }), /拒绝接管/);
});

test('地图：读权威地点做展示投影，六处例外逐条核对，不改源数据', () => {
  const file = join(ROOT, 'mod-kit/entity-catalog/locations.json'), before = readFileSync(file, 'utf8');
  const map = src.map();
  assert.equal(readFileSync(file, 'utf8'), before, '权威地点文件没有被写');
  assert.deepEqual(map.drift, [], '六处例外的源坐标与国别仍与登记时一致');
  assert.equal(PRESENT.locationExceptions.length, 6);
  const hide = PRESENT.locationExceptions.filter(e => e.action === 'hideWorldMark').map(e => e.id);
  assert.deepEqual(map.hideWorldMark, hide);
  assert.equal(Object.keys(map.displayNation).length, 5);
  for (const id of hide) assert.ok(!map.points.some(p => p.id === id), '隐藏点不单独画');
  const coords = new Set(map.points.map(p => `${p.x},${p.y}`));
  assert.equal(coords.size, map.points.length, '同坐标的地点已并成一个点');
  for (const e of PRESENT.locationExceptions.filter(x => x.action === 'displayNation')) {
    const p = map.points.find(x => x.members.includes(e.id));
    assert.ok(p, `${e.id} 在图上`);
    if (p.id === e.id) { assert.equal(p.nation, e.displayNation); assert.equal(p.country, e.expect.country, '只改展示国别，源国别原样保留'); }
  }
  assert.ok(map.points.some(p => p.playable), '可进的城有标记');
});

test('地图：例外登记的源值一旦变了，漂移检测报出来', () => {
  const ex = PRESENT.locationExceptions[0];
  const entry = (x) => ({ definition: { id: ex.id, name: '甲', type: '', description: '', country: ex.expect.country, coordinates: { x, y: ex.expect.y } } });
  const args = { config: PRESENT.map, nations: PRESENT.nations, exceptions: [ex], playableIds: [] };
  assert.deepEqual(sourceModule.sliceMap.buildSliceMap({ ...args, entries: [entry(ex.expect.x)] }).drift, []);
  assert.equal(sourceModule.sliceMap.buildSliceMap({ ...args, entries: [entry(ex.expect.x + 1)] }).drift.length, 1);
});

test('程宗扬和吕冀的公开身份与简介对齐试玩版，吕冀的伤情只在营帐当幕展示', () => {
  const { people } = src.publicCatalog();
  const hero = people.cheng_zongyang, lv = people.lv_ji;
  assert.equal(hero.role, '你扮演的人');
  assert.equal(hero.brief, '从别处来到六朝的人，如今行商为官，周旋在各方之间。试玩版里你扮演他。');
  assert.equal(lv.role, '襄邑侯');
  assert.equal(lv.brief, '襄邑侯吕冀是太后吕雉之弟，吕氏族人。');
  const tent = src.dynamicFor('v7:lvji_tent', 0).people.lv_ji;
  assert.deepEqual([tent.role, tent.brief], [lv.role, lv.brief], '当幕表不能清空公开卡');
  assert.equal(tent.state, '被中行说刺了十七刀，重伤卧床。');
  assert.equal(src.dynamicFor('v7:lvji_tent', 1).people.lv_ji, undefined);
});

test('公开目录与当幕动态表：只有入口所需的公开内容，不带后幕', () => {
  const cat = src.publicCatalog(), catText = JSON.stringify(cat);
  for (const [id, a] of Object.entries(cat.art)) { assert.ok(a.bg.length <= 1 && a.node.length <= 1 && a.next.length === 0, `${id} 的目录美术只到第一幕`); }
  for (const [key, p] of Object.entries(cat.people)) {
    assert.deepEqual([p.tie, p.edge, p.state], ['', '', ''], '关系与近况不常驻');
    if (!['cheng_zongyang', 'lv_ji'].includes(key)) assert.deepEqual([p.role, p.brief], ['', '']);
  }
  for (const sc of SCOPE.scenes) {
    const intro = PRESENT.stageText.intro[sc.id] || [];
    for (const [i, page] of intro.entries()) for (const text of Object.values(page || {})) {
      assert.ok(!catText.includes(text), `${sc.id} 第 ${i + 1} 幕的开场不在常驻目录里`);
      for (let k = 0; k < sc.acts.length; k++) if (k !== Math.min(i, sc.acts.length - 1) && !Object.values(intro[k] || {}).includes(text)) assert.ok(!JSON.stringify(src.dynamicFor(sc.id, k)).includes(text), `${sc.id} 第 ${k + 1} 幕的动态表里没有第 ${i + 1} 幕的开场`);
    }
    for (let k = 0; k < sc.acts.length; k++) {
      const dyn = src.dynamicFor(sc.id, k);
      assert.deepEqual(Object.keys(dyn.people).sort(), [...sc.acts[k].presentIds].sort(), `${sc.id} 第 ${k + 1} 幕只给在场者的细节`);
      assert.deepEqual(Object.keys(dyn.inspect.chars).filter(x => !sc.acts[k].presentIds.includes(x)), []);
    }
  }
});

test('版本投影：只有版本、计数与摘要', () => {
  const v = createSource({ build: { sha: 'abc123', builtAt: '2026-12-27T00:00:00.000Z' } }).version();
  assert.equal(v.sha, 'abc123');
  assert.deepEqual(v.counts.scenes, 6);
  assert.ok(v.builtinVersion && v.catalogVersion && v.registryVersion && v.digest.slice && v.digest.rails);
  assert.ok(!/[\u4e00-\u9fff]{6,}/.test(JSON.stringify(v)), '版本投影里没有正文');
});

test('迁入 mod-kit 的切片数据：没有本机路径、内部备注与旧私有字段', () => {
  const files = [...readdirSync(join(ROOT, 'mod-kit/slice8095')).map(f => `mod-kit/slice8095/${f}`), 'mod-kit/npc-constraints.json'];
  assert.deepEqual(files.filter(f => f.endsWith('.json')).length, 6);
  for (const f of files) {
    const text = readFileSync(join(ROOT, f), 'utf8');
    assert.ok(!/\/Users\/|\/home\/|\/Volumes\/|file:\/\/|v7-private|待审定|实验数据|现编|暂拟/.test(text), `${f} 不含本机路径与内部备注`);
    assert.ok(!/"(npcPrivate|persona|canonRank|liftNote|note|reason)"\s*:/.test(text), `${f} 不含旧私有字段`);
  }
});

test('切片测试不依赖构建产物与旧目录', () => {
  const harness = readFileSync(join(ROOT, 'tests/loadSliceHarness.mjs'), 'utf8');
  assert.ok(!/from ['"][^'"]*dist-slice|liuchao-map-slice-demo/.test(harness));
  assert.ok(!Object.keys(require('node:module')._cache || {}).some(k => k.includes('dist-slice')), '进程里没有加载过构建产物');
});

// ======================== 第三批甲：主库自由行动的只读投影 ========================
const TUNING_JSON = readJson('mod-kit/slice8095/tuning.json').default;
const MAIN_TIERS = { crit_fail: 'critical_failure', fail: 'failure', success: 'success', great: 'great_success' };
const mainFreeAction = async () => {
  const [{ GAME_NUMBERS }, { variantSpecOf }] = await Promise.all([load('modules/sceneModule/numbers.ts'), load('modules/scenarioMods/freeAction/config.ts')]);
  return { cfg: GAME_NUMBERS.freeAction, variantSpecOf };
};

test('主库投影：只收主库已启用、切片支持的变体，定义照主库合并后的那一份', async () => {
  const { cfg, variantSpecOf } = await mainFreeAction(), P = src.freeAction;
  assert.deepEqual(P.support, Object.keys(TUNING_JSON.freeAction.variants).sort());
  assert.deepEqual(Object.keys(P.variants).sort(), ['attack', 'grab', 'threat'], '主库已启用 ∩ 切片支持');
  for (const [key, v] of Object.entries(P.variants)) {
    const [actionClass, variant] = TUNING_JSON.freeAction.variants[key].split('.');
    const spec = variantSpecOf(actionClass, variant, cfg);
    assert.ok(spec.enabled && spec.route === 'judge' && spec.effect === 'none', `${key} 在主库是启用的判定类变体`);
    assert.deepEqual([v.key, v.actionClass, v.variant, v.label, v.kind], [key, actionClass, variant, spec.label, spec.kind], '类别、变体、称呼、判定类别照主库');
    assert.deepEqual([v.target, v.needsItem, v.itemTags], [spec.target === 'none' ? 'none' : 'person', spec.needsItem === true, spec.itemTags || []], '目标及物品要求照主库');
    assert.deepEqual(v.protectedCap, spec.protectedCap || {}, '保护降档是这个变体自己的那张表');
    // 四档按 TIER_OUT 的键反查主库事实表
    assert.deepEqual(Object.keys(v.facts).sort(), Object.keys(MAIN_TIERS).sort(), '只有切片的四档');
    for (const [tier, main] of Object.entries(MAIN_TIERS)) assert.equal(v.facts[tier], spec.npcOutcomes[main], `${key} ${tier} → ${main}`);
    // 难度、好感基础点、结果系数不进投影：切片保留自己的结算
    for (const k of ['difficulty', 'base', 'outcomeFactor', 'modifierProfile', 'hint']) assert.ok(!(k in v), `${key} 不带主库的 ${k}`);
  }
  assert.deepEqual(P.variants.attack.protectedCap, { subdue: 'wound' });
  assert.deepEqual(P.variants.grab.protectedCap, {}, '攻击的保护降档不套给抓住');
  assert.ok(!/partial|perfect/.test(JSON.stringify(P)), '投影里没有 partial／perfect');
});

test('主库投影：停用的捆绑、没接入落账的夺元、主库没有的变体，写进支持表也不收', async () => {
  const { cfg } = await mainFreeAction();
  const P = sourceModule.projectFreeAction({ attack: 'physical.attack', bind: 'physical.bind', drain_qi: 'physical.drain_qi', kiss: 'intimate.kiss', ghost: 'physical.nope' });
  assert.deepEqual(Object.keys(P.variants), ['attack']);
  assert.ok(!/bind|drain|捆绑|夺元/.test(JSON.stringify([P.variants, P.intimate])), '捆绑与夺元的定义不进投影');
  // 主库把某个变体停用、或整个自由行动关掉：投影跟着收掉
  const off = structuredClone(cfg); off.classes.physical.variants.attack.enabled = false;
  assert.deepEqual(Object.keys(sourceModule.projectFreeAction({ attack: 'physical.attack', grab: 'physical.grab' }, off).variants), ['grab']);
  const closed = { ...structuredClone(cfg), enabled: false }, none = sourceModule.projectFreeAction(TUNING_JSON.freeAction.variants, closed);
  assert.deepEqual([Object.keys(none.variants), none.intimate.variants], [[], []]);
});

test('主库投影：亲近类只有分类与边界，不带主库的关系表、门槛与反应效果，也不授许可', async () => {
  const { cfg } = await mainFreeAction(), I = src.freeAction.intimate;
  assert.equal(I.license, false);
  assert.deepEqual(Object.keys(I).sort(), ['actionClass', 'label', 'license', 'variants']);
  assert.deepEqual([I.actionClass, I.label], ['intimate', cfg.classes.intimate.label]);
  assert.ok(I.variants.length > 0 && I.variants.every(v => Object.keys(v).sort().join() === 'label,variant'));
  assert.ok(!Object.values(src.freeAction.variants).some(v => v.actionClass === 'intimate'), '亲近类不是可执行的变体');
  assert.ok(!/matrix|reactionEffect|temperament|needsGoodwill|minGoodwill|gateTier/i.test(JSON.stringify(src.freeAction)), '不移植主库关系表');
});

test('主库投影只读：改投影副本不动主库数值，每份数据源各拿各的', async () => {
  const { cfg } = await mainFreeAction(), before = JSON.stringify(cfg);
  const a = createSource();
  a.freeAction.variants.attack.facts.great = 'subdue'; a.freeAction.variants.attack.label = '改';
  assert.equal(JSON.stringify(cfg), before, '主库数值没有被改');
  assert.deepEqual(createSource().freeAction, src.freeAction);
});

test('主库投影摘要进版本摘要与发布号：主库定义一变，切片摘要与发布号跟着变；协议号不动', async () => {
  const { cfg } = await mainFreeAction(), { releaseOf } = await import('../scripts/slice/dm.mjs');
  const v = src.version();
  assert.equal(v.digest.freeAction, src.freeAction.digest);
  assert.match(v.digest.freeAction, /^[0-9a-f]{16}$/);
  assert.equal(v.digest.protocol, TUNING_JSON.judge.protocol, '协议号照旧');
  assert.equal(releaseOf(src), `dev:${v.digest.slice}:p${TUNING_JSON.judge.protocol}`);
  // 主库的事实表变了：投影摘要、切片摘要、发布号都变
  const changed = structuredClone(cfg); changed.classes.physical.variants.grab.npcOutcomes.success = 'block';
  const other = createSource({ freeActionConfig: changed }), w = other.version();
  assert.notEqual(w.digest.freeAction, v.digest.freeAction);
  assert.notEqual(w.digest.slice, v.digest.slice);
  assert.notEqual(releaseOf(other), releaseOf(src), '裁判缓存键与判定卡都带发布号：旧缓存、旧卡跟着作废');
  // 投影不取的字段（难度、好感基础点）变了：摘要不动
  const same = structuredClone(cfg); same.classes.physical.variants.attack.base = -99; same.classes.physical.variants.attack.difficulty = 30;
  assert.equal(createSource({ freeActionConfig: same }).version().digest.slice, v.digest.slice);
  assert.equal(createSource().version().digest.slice, v.digest.slice, '同一份定义摘要稳定');
});

test('调参表的 freeAction 段：形状不对拒绝接管；整段撤掉仍合格（回退）', () => {
  const base = structuredClone(TUNING_JSON), bad = t => sourceModule.validateTuning(t);
  assert.deepEqual(bad(base), []);
  const { freeAction: _drop, ...without } = base;
  assert.deepEqual(bad(without), [], '撤掉投影后调参表仍合格');
  assert.ok(bad({ ...base, freeAction: { ...base.freeAction, variants: { attack: 'attack' } } }).length, '变体须写成 类.变体');
  assert.ok(bad({ ...base, freeAction: { ...base.freeAction, captureFacts: 'subdue' } }).length);
  assert.ok(bad({ ...base, freeAction: { ...base.freeAction, damageFacts: [''] } }).length);
});

test('宫变窗口：04 须在 07 之前，跨关只接汉宫余拍，09、10 不得倒序或提前关闭', async () => {
  const { BUILTIN_SCENARIO_MODS: mods } = await load('modules/scenarioMods/builtins/index.ts');
  const check = change => {
    const scenes = readJson('mod-kit/slice8095/scenes.json');
    const [, , entry, throne] = scenes['v7:lvji_tent'].stages;
    change(entry, throne);
    assert.ok(sourceModule.validateScope(mods, scenes).length);
  };
  check(entry => { entry.arrival.eventIds[0] = 'lyl.event.han_palace_endgame_07_beat'; });
  check(entry => { entry.arrival.eventIds[0] = 'lyl.event.han_palace_endgame_09_beat'; });
  check((_, throne) => { throne.arrival.modId = 'lyg.dingtao_beijing'; });
  check((_, throne) => { throne.arrival.eventIds.reverse(); throne.windowClose.by = throne.arrival.eventIds.at(-1); });
  check((_, throne) => { throne.windowClose.by = throne.arrival.eventIds[0]; });
  check((_, throne) => { throne.arrival.eventIds[0] = '不存在'; });
});

test('宫变窗口：损失档、难度和败损倍率校验，入口情分取五档边界', () => {
  const tuning = readJson('mod-kit/slice8095/tuning.json').default;
  for (const change of [
    t => { delete t.window; },
    t => { t.window.ambush.hpLoss.pre_fortify = 1; },
    t => { t.window.assault.hpLoss.guards_intact = -1; },
    t => { t.window.assault.standdownDc = t.window.assault.dc; },
    t => { t.window.assault.failHalf = 1; },
  ]) {
    const t = structuredClone(tuning);
    change(t);
    assert.ok(sourceModule.validateTuning(t).length);
  }
  const { preset, bandOf } = src.affinityBands;
  assert.equal(preset('neutral'), 0);
  for (const b of ['low', 'high', 'veryHigh']) {
    assert.equal(bandOf(preset(b)), b);
    assert.notEqual(bandOf(preset(b) + (b === 'low' ? 1 : -1)), b);
  }
});
