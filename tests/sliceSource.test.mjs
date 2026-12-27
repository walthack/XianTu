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

test('范围表：六场十三幕，每一幕的关、事件、在场名单都解析得到', async () => {
  const B = await load('modules/scenarioMods/builtins/index.ts');
  assert.deepEqual(sourceModule.validateScope(B.BUILTIN_SCENARIO_MODS), []);
  assert.equal(src.sceneIds.length, 6);
  assert.equal(SCOPE.scenes.reduce((n, sc) => n + sc.acts.length, 0), 13);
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
