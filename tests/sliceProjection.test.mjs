// 8095 切片 · 投影：主仓当关人物、关系与轨道位置怎样分给裁判、执笔与玩家。
// 覆盖：在场关系只算这一幕在场的人；阶段卡只放行已审的备注类别；玩家视图不带后台设定；
// 角色提示按受众分开（执笔拿不到秘密原因）；存档读视图只读；登记兜底只在明列的例外上发生。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, sourceModule, createSource, PERSONA_SENTINEL } from './loadSliceHarness.mjs';

const SCOPE = JSON.parse(readFileSync(join(ROOT, 'mod-kit/slice8095/scope.json'), 'utf8'));
const src = createSource();
const P = sourceModule.projection;
const ctx = (scene, stage, relations = []) => src.actContext(scene, stage, { relations });
const TENT = 'v7:lvji_tent';

test('在场关系：只算这一幕在场的人，离场的不带', () => {
  const day = ctx(TENT, 0), night = ctx(TENT, 1);
  assert.match(day.relations, /吕冀是吕雉的弟弟/);
  assert.equal(night.relations, '', '入夜吕冀已不在场：不再带姐弟关系');
  assert.deepEqual(night.projection.player.map(p => p.key).sort(), ['cheng_zongyang', 'lv_zhi']);
  assert.ok(!night.card.judge.includes('同场·吕冀') && !night.card.writer.includes('吕冀：'), '离场的人不进底卡');
});

test('玩家视图：只有名字与代词，没有任何后台设定', () => {
  for (const sc of SCOPE.scenes) for (let i = 0; i < sc.acts.length; i++) {
    for (const p of ctx(sc.id, i).projection.player) assert.deepEqual(Object.keys(p).sort(), ['id', 'key', 'name', 'pron']);
  }
});

test('底卡：只放行已审的备注类别；体貌只给执笔', () => {
  const allowed = { judge: ['称呼', '谈吐', '底线', '关系', '本阶段禁用', '关系身份门禁'], writer: ['称呼', '谈吐', '底线', '关系', '本阶段禁用', '关系身份门禁', '体貌'] };
  let sawLook = false;
  for (const sc of SCOPE.scenes) for (let i = 0; i < sc.acts.length; i++) {
    const c = ctx(sc.id, i);
    for (const who of ['judge', 'writer']) {
      const body = c.card[who].replace(/^【[^】]*】/, ''); // 去掉栏目标题
      for (const m of body.matchAll(/【([^】]+)】/g)) assert.ok(allowed[who].includes(m[1]), `${sc.id}#${i} 的${who === 'judge' ? '裁判' : '执笔'}底卡出现未放行的备注类别【${m[1]}】`);
      for (const v of c.projection[who]) for (const n of v.notes || []) assert.ok(allowed[who].some(t => n.startsWith(`【${t}】`)), `投影里的备注都在白名单内：${n.slice(0, 12)}`);
    }
    assert.ok(!c.card.judge.includes('【体貌】'));
    sawLook ||= c.card.writer.includes('【体貌】');
  }
  assert.ok(sawLook, '至少有一场的执笔底卡带体貌（否则这条检查是空的）');
});

test('角色提示：裁判拿行为依据，执笔只拿语气；别的场与公开面都没有', () => {
  for (const scene of [TENT, 'v7:lvzhi_chain']) for (let i = 0; i < src.scenes[scene].stages.length; i++) {
    const p = ctx(scene, i).persona;
    assert.ok(p.judge.includes(PERSONA_SENTINEL.judge) && p.judge.includes(PERSONA_SENTINEL.secret), `${scene}#${i} 每一幕都投给裁判`);
    assert.ok(p.writer.includes(PERSONA_SENTINEL.writer), `${scene}#${i} 每一幕都投给执笔`);
    assert.ok(!p.writer.includes(PERSONA_SENTINEL.secret) && !p.writer.includes(PERSONA_SENTINEL.judge), '执笔拿不到秘密原因与裁判依据');
  }
  for (const scene of ['v7:yunruyao', 'v7:sudaji', 'v7:yuncangfeng', 'v7:mill']) assert.deepEqual(ctx(scene, 0).persona, { judge: '', writer: '' }, `${scene} 不是她的场：不投`);
  const publicText = JSON.stringify([src.publicCatalog(), src.version(), src.map(), ...SCOPE.scenes.flatMap(sc => sc.acts.map((_, i) => src.dynamicFor(sc.id, i)))]);
  for (const s of Object.values(PERSONA_SENTINEL)) assert.ok(!publicText.includes(s), '公开目录、动态表、地图与版本里没有角色提示');
});

test('国家线位置：真实拍给出轨道位置，测桩不给', () => {
  assert.match(ctx(TENT, 0).rail, /汉国线.*第 9 拍（共 18 拍）/);
  assert.ok(ctx('v7:sudaji', 0).rail.includes('拍'));
  assert.match(ctx('v7:mill', 0).rail, /不对应主仓的任何一拍/, '补测桩明说不对应任何一拍');
  assert.ok(!/第 \d+ 拍/.test(ctx('v7:mill', 0).rail));
  assert.ok(!/lyl\.|lcq\.|event\./.test(ctx(TENT, 0).rail), '不把内部 ID 写进提示');
});

test('人物来源：当关有卡的用阶段卡，只有明列的例外退回登记', () => {
  const from = {};
  for (const sc of SCOPE.scenes) for (let i = 0; i < sc.acts.length; i++) for (const t of ctx(sc.id, i).projection.truth) (from[t.key] ||= new Set()).add(t.from);
  assert.deepEqual([...from.lv_zhi], ['stage']);
  assert.deepEqual([...from.lv_ji], ['stage']);
  assert.deepEqual(Object.keys(from).filter(k => from[k].has('registry')).sort(), ['su_daji', 'yun_ru_yao'], '退回登记的只有这两位（当关没有阶段卡）');
});

test('存档读视图：逐项取值、只读、不回写', () => {
  const input = { modId: 'lyl.han_palace_endgame', relations: [{ characterId: 'liuchao.character.lv_zhi', name: '吕雉', label: '初识', affinity: 3 }] };
  const snapshot = JSON.stringify(input);
  const save = P.buildSaveView(input);
  assert.equal(save.社交.关系.吕雉.好感度, 3);
  assert.throws(() => { 'use strict'; save.社交.关系.吕雉.好感度 = 99; }, TypeError);
  assert.throws(() => { 'use strict'; save.社交.关系.新人 = {}; }, TypeError);
  assert.equal(JSON.stringify(input), snapshot, '传入的事实没有被改');
  assert.throws(() => P.buildSaveView({ modId: input.modId, relations: [input.relations[0], input.relations[0]] }), /重名/);
  assert.throws(() => P.buildSaveView({ relations: [] }), /缺 modId/);
  const before = JSON.stringify(src.scenes[TENT]);
  ctx(TENT, 0, input.relations);
  assert.equal(JSON.stringify(src.scenes[TENT]), before, '投影不改场面数据');
});

test('关系标签随存档事实进投影，不串到别的幕', () => {
  const a = src.dynamicFor(TENT, 0, '初识'), b = src.dynamicFor(TENT, 0, '');
  assert.equal(a.people.lv_zhi.edge, '初识');
  assert.equal(b.people.lv_zhi.edge, '');
  assert.equal(a.people.lv_ji.edge, '', '关系标签只给主对象');
});
