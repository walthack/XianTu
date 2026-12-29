// 危机态（追击、交战、脱险）回归：查看文本、背景、立绘神情与界面标记跟着这一拍的状态切换；非危机拍不受影响。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createData } from '../src/slice/data.js'
import { createInspect } from '../src/slice/inspect.js'
import { createThreat } from '../src/slice/threat.js'
import { createSource, ROOT } from './loadSliceHarness.mjs'

const readJson = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'))
const SCENES = readJson('mod-kit/slice8095/scenes.json')
const PRESENT = readJson('mod-kit/slice8095/presentation.json')
const SCOPE = readJson('mod-kit/slice8095/scope.json')
const LOCK = readJson('scripts/slice/assets.lock.json')
const source = createSource()
const catalog = source.publicCatalog()
const T = createThreat(catalog)

// 仿浏览器端：公开目录 ＋ 当幕动态表拼成这一幕的数据（同 api.js 的 apply）
function stageKit(scene, stage) {
  const dyn = source.dynamicFor(scene, stage)
  const B = {
    ...catalog,
    art: { ...catalog.art, [scene]: { ...catalog.art[scene], bg: [dyn.art.bg] } },
    cast: { ...catalog.cast, [scene]: { env: { label: dyn.cast.env?.label || '四周', text: [dyn.cast.env?.text] }, who: dyn.cast.who } },
    people: { ...catalog.people, ...Object.fromEntries(Object.entries(dyn.people).map(([k, p]) => [k, { ...catalog.people[k], ...p }])) },
    intro: { [scene]: [dyn.intro] },
    inspect: { ...catalog.inspect, chars: dyn.inspect.chars, scenes: { [scene]: { stages: [dyn.inspect.scene.stage], hotspots: dyn.inspect.scene.hotspots } } },
  }
  const D = createData(B)
  return { dyn, D, I: createInspect(D, B) }
}
const clock = (scene, stage) => `第${SCENES[scene].stages[stage].clock.day}日·${SCENES[scene].stages[stage].clock.slot}`
// 玩家视图里与展示有关的那几项；mode＝对方战术原键（dm.mjs viewFor 的 field.foe.mode）
const view = (scene, stage, mode, over = {}) => ({
  scene, clock: clock(scene, stage), expr: 'neutral', npc: { id: SCENES[scene].npc, name: '苏妲己' },
  stage: { index: stage, done: false }, ending: null,
  ...(mode ? { field: { foe: { mode } } } : {}), ...over,
})
const ctx = (v) => ({ scene: v.scene, stage: v.stage.index, clock: v.clock, expr: T.exprFor(T.stateFor(v), v.expr), npc: v.npc.id, threat: (T.stateFor(v) || {}).id || '' })
const char = (id, zone) => ({ key: `char:${id}:${zone}`, kind: 'char', id, zone })
const BG = { key: 'scene:bg', kind: 'bg', label: '' }

test('危机态由战场视图里的战术决定：追击、交战、甩开、脱险；没有战场或已到结局就没有', () => {
  const s = 'v7:sudaji'
  assert.deepEqual([T.stateFor(view(s, 0, 'pursue')).id, T.stateFor(view(s, 0, 'pursue')).label, T.stateFor(view(s, 0, 'pursue')).tone], ['chase', '追击中', 'danger'])
  assert.equal(T.stateFor(view(s, 0, 'guard')).id, 'fight')
  assert.equal(T.stateFor(view(s, 0, 'hesitate')).id, 'fight')
  assert.deepEqual([T.stateFor(view(s, 0, 'search')).id, T.stateFor(view(s, 0, 'search')).tone], ['lull', 'wary'])
  assert.deepEqual([T.stateFor(view(s, 0, 'withdraw')).id, T.stateFor(view(s, 0, 'withdraw')).tone], ['clear', ''])
  assert.equal(T.stateFor(view(s, 0, 'pursue', { stage: { index: 0, done: true } })).id, 'clear', '本幕已收束：不再显示追击')
  assert.equal(T.stateFor(view(s, 2, null)), null, '隔帘说话那一幕没有战场视图')
  assert.equal(T.stateFor(view('v7:yunruyao', 0, null)), null)
  assert.equal(T.stateFor(view(s, 0, 'pursue', { ending: { title: '终' } })), null)
  assert.equal(T.stateFor(view(s, 0, 'unknown')), null, '认不得的战术不硬套')
  // 规则是通用配置：不出现任何场名
  assert.ok(!JSON.stringify([PRESENT.threat, PRESENT.timeOfDay]).includes('v7:'))
  for (const id of [...Object.values(PRESENT.threat.byTactic), PRESENT.threat.done]) assert.ok(PRESENT.threat.states[id], `状态 ${id} 有定义`)
})

test('真实战场视图带战术原键：进场即追击，事后一幕没有战场', async () => {
  const dm = await import('../scripts/slice/dm.mjs')
  dm.bindSource(source)
  for (const id of ['v7:sudaji', 'v7:mill']) {
    const sc = source.scenes[id], S = dm.newSession(id)
    const v = dm.viewFor(S, sc)
    assert.equal(v.field.foe.mode, 'pursue')
    assert.equal(v.field.foe.tactic, '紧追', '原有的中文战况不变')
    assert.equal(T.stateFor(v).id, 'chase', `${id} 开场就是追击`)
  }
  const calm = source.scenes['v7:yunruyao']
  assert.equal(dm.viewFor(dm.newSession('v7:yunruyao'), calm).field, undefined)
})

test('立绘神情：追击与交战里待机脸换成怒容，裁判给的别的神情照旧；非危机拍不换', () => {
  const chase = T.stateFor(view('v7:sudaji', 0, 'pursue'))
  assert.equal(T.exprFor(chase, 'neutral'), 'angry')
  assert.equal(T.exprFor(chase, 'surprised'), 'surprised')
  assert.equal(T.exprFor(chase, 'happy'), 'happy')
  assert.equal(T.exprFor(T.stateFor(view('v7:sudaji', 0, 'search')), 'neutral'), 'neutral')
  assert.equal(T.exprFor(null, 'neutral'), 'neutral')
  for (const st of Object.values(PRESENT.threat.states)) for (const to of Object.values(st.expr || {})) {
    assert.ok(PRESENT.exprs.includes(to))
    assert.match(LOCK.files[`art/expressions/su_daji/${to}.png`], /^[a-f0-9]{64}$/, '换用的是已登记的现成表情')
  }
})

test('内院追杀：查看苏妲己读到的是她正逼过来，不是平日的静态描述', () => {
  const { I } = stageKit('v7:sudaji', 0)
  const chase = ctx(view('v7:sudaji', 0, 'pursue'))
  assert.equal(chase.threat, 'chase')
  const attire = I.layersFor(char('su_daji', 'attire'), chase, {}).layers
  assert.match(attire[0], /正朝你逼过来/)
  assert.match(I.layersFor(char('su_daji', 'hands'), chase, {}).layers[0], /指尖已经转过来对着你/)
  assert.match(I.layersFor(char('su_daji', 'head'), chase, {}).layers[0], /只剩冷意/, '头面文案跟着画面上的怒容走')
  // 她退走之后回到原来的文案
  const clear = ctx(view('v7:sudaji', 0, 'withdraw'))
  assert.match(I.layersFor(char('su_daji', 'attire'), clear, {}).layers[0], /^苏妲己一身朱红织金的衣裙/)
  assert.match(I.layersFor(char('su_daji', 'head'), clear, {}).layers[0], /眉眼含着三分笑/)
  // 危机态换了一套文案：已看层数分开记
  const seen = {}
  assert.equal(I.look(seen, char('su_daji', 'attire'), chase, {}).n, 1)
  assert.equal(I.look(seen, char('su_daji', 'attire'), chase, {}).n, 2)
  assert.equal(I.look(seen, char('su_daji', 'attire'), clear, {}).n, 1)
})

test('内院追杀：背景换成暮色内院，环境文案与热区对上新图，不再提石桥', () => {
  const { dyn, I } = stageKit('v7:sudaji', 0)
  assert.equal(dyn.art.bg, 'courtyard__dusk')
  assert.match(LOCK.files['art/scenes/courtyard__dusk.png'], /^[a-f0-9]{64}$/)
  assert.ok(SCOPE.scenes.find((s) => s.id === 'v7:sudaji').acts[0].assetRefs.includes('scene:courtyard__dusk'))
  const chase = ctx(view('v7:sudaji', 0, 'pursue'))
  const cfg = I.sceneCfg('v7:sudaji', 0, chase.clock, chase.threat)
  assert.deepEqual(cfg.hotspots.map((h) => h.id), ['gate', 'lantern', 'bench'])
  const world = SCENES['v7:sudaji'].world
  assert.ok(world.objects.lantern && world.objects.bench && world.exits.door, '热区对应的是战场里真有的物件与出口')
  const all = JSON.stringify([dyn.inspect.scene, I.layersFor(BG, chase, { field: '' }).layers])
  assert.doesNotMatch(all, /石桥|河巷|垂柳|一派安宁/)
  assert.match(I.layersFor(BG, chase, { field: '' }).layers[0], /暮色.*步步逼命/)
  assert.match(I.layersFor(BG, ctx(view('v7:sudaji', 0, 'search')), { field: '' }).layers[0], /追不过来/)
  assert.match(I.layersFor(BG, ctx(view('v7:sudaji', 0, 'pursue', { stage: { index: 0, done: true } })), { field: '' }).layers[0], /静了下来/)
})

test('同类危机拍复用同一机制：湖畔追击与长街夜战', () => {
  const lake = stageKit('v7:sudaji', 1)
  const lakeChase = ctx(view('v7:sudaji', 1, 'pursue'))
  assert.match(lake.I.layersFor(char('su_daji', 'attire'), lakeChase, {}).layers[0], /正朝你逼过来/)
  assert.match(lake.I.layersFor(BG, ctx(view('v7:sudaji', 1, 'withdraw')), { field: '' }).layers[0], /已经退走/)
  const mill = stageKit('v7:mill', 0)
  const done = ctx(view('v7:mill', 0, 'withdraw'))
  const arch = (c) => mill.I.layersFor({ key: 'scene:arch', kind: 'hot', id: 'arch', label: '街口' }, c, {}).layers[0]
  assert.match(arch(ctx(view('v7:mill', 0, 'pursue'))), /亲自堵在那里/)
  assert.match(arch(done), /已经不在了/)
  assert.match(mill.I.layersFor(char('su_daji', 'hands'), ctx(view('v7:mill', 0, 'pursue')), {}).layers[0], /指尖已经转过来对着你/)
})

test('没有专属文案的人物在危机拍里走通用危机文案；人物自己写了文案的部位不被通用文案盖掉', () => {
  const people = { foe: { name: '刀手', she: '他', role: '', brief: '' } }
  const I = createInspect({ PEOPLE: people, CAST: { x: { env: { label: '四周', text: [''] }, who: [{ id: 'foe', main: true, look: '刀手提刀立在巷口。' }] } }, INTRO: {} },
    { inspect: { ...catalog.inspect, chars: { own: { hands: { text: ['自己的手部文案。'] } } }, scenes: {} } })
  const at = (threat) => ({ scene: 'x', stage: 0, clock: '第1日·午', expr: 'neutral', threat })
  assert.match(I.layersFor(char('foe', 'hands'), at('chase'), {}).layers[0], /随时会落到你身上/)
  assert.match(I.layersFor(char('foe', 'hands'), at('fight'), {}).layers[0], /守着门户/)
  assert.match(I.layersFor(char('foe', 'hands'), at(''), {}).layers[0], /没有多余的动作/, '平日照旧')
  assert.equal(I.charCfg('own', 'x', 0).hands.threat, undefined)
  assert.ok(I.charCfg('own', 'x', 0).head.threat.chase, '没自己写的部位仍有通用危机文案')
})

test('非危机拍不受影响：没有危机态、神情不换、文案与原先一致、热区不变', () => {
  for (const [scene, stage] of [['v7:yunruyao', 0], ['v7:yuncangfeng', 0], ['v7:lvji_tent', 0], ['v7:lvzhi_chain', 1], ['v7:sudaji', 2]]) {
    const v = view(scene, stage, null), c = ctx(v), { I, dyn } = stageKit(scene, stage)
    assert.equal(T.stateFor(v), null)
    assert.deepEqual([c.threat, c.expr], ['', 'neutral'])
    assert.equal(I.scopeKey(c), `${scene}|${stage}|${v.clock}`, '查看计数的键不变')
    for (const zone of ['head', 'hands', 'attire']) {
      const plain = I.layersFor(char(v.npc.id, zone), c, {}).layers
      assert.deepEqual(I.layersFor(char(v.npc.id, zone), { ...c, threat: undefined }, {}).layers, plain)
      assert.doesNotMatch(plain.join(''), /逼过来|随时会落到你身上|冲着你来的/)
    }
    assert.equal(T.gradeFor(dyn.art.bg, v.clock), '', `${scene}#${stage} 的背景与时段相符，不加调色`)
  }
  const s2 = stageKit('v7:sudaji', 2)
  assert.deepEqual(s2.I.sceneCfg('v7:sudaji', 2, clock('v7:sudaji', 2), '').hotspots.map((h) => h.id), ['arch'])
})

test('背景跟着时段：各幕背景的变体与时钟相符；对不上时回落到调色，数值都在 tuning.json', () => {
  for (const [id, sc] of Object.entries(SCENES)) sc.stages.forEach((st, i) => {
    const bgs = PRESENT.art[id].bg, bg = bgs[Math.min(i, bgs.length - 1)]
    assert.equal(T.gradeFor(bg, `第${st.clock.day}日·${st.clock.slot}`), '', `${id}#${i}（${st.clock.slot}）用的 ${bg} 与时段相符`)
  })
  assert.equal(T.gradeFor('loc_jiankang', '第1日·暮'), 'dusk', '白天图放在暮色里：调色兜底')
  assert.equal(T.gradeFor('courtyard__dusk', '第1日·夜'), 'night')
  assert.equal(T.gradeFor('street__night', '第1日·暮'), '')
  assert.equal(T.gradeFor('street', '第1日·午'), '')
  assert.equal(T.gradeFor('', '第1日·夜'), '')
  const fx = readJson('mod-kit/slice8095/tuning.json').default.presentation
  assert.deepEqual(catalog.fx, fx)
  for (const tone of new Set(Object.values(PRESENT.threat.states).map((s) => s.tone).filter(Boolean))) assert.ok(fx.threat[tone], `危机色调 ${tone} 有数值`)
  for (const d of Object.values(PRESENT.timeOfDay)) assert.ok(fx.grade[d.grade])
  assert.deepEqual(T.cssVars('threat', 'danger'), [['--sl-threat-vignette', '0.62'], ['--sl-threat-tint', '0.16'], ['--sl-threat-pulse', '2.4s']])
  assert.deepEqual(T.cssVars('threat', ''), [])
})

test('界面接了危机态：场面区标记、状态牌、立绘神情与样式规则都在', () => {
  const shell = readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), css = readFileSync(`${ROOT}/src/slice/slice.css`, 'utf8')
  assert.match(shell, /mark\(el, 'threat', tone/)
  assert.match(shell, /data-testid="threat-badge"/)
  assert.match(shell, /\|\| exprNow\(v\)\)/)
  assert.doesNotMatch(shell + readFileSync(`${ROOT}/src/slice/threat.js`, 'utf8') + readFileSync(`${ROOT}/src/slice/inspect.js`, 'utf8'), /=== 'v7:sudaji'|=== "v7:sudaji"/, '不按场名写死')
  for (const sel of ['[data-threat] .un-scene .un-pic::after', '[data-threat="danger"] .un-lead-fig', '.sl-threat', '.un-pic[data-grade]']) assert.ok(css.includes(sel), sel)
})
