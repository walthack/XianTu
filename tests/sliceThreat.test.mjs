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
// 在确认过的原图上独立取样，避免拿热区本身推算命中点。
const fightPoints = readJson('tests/fixtures/slice-sudaji-fight.json').points
const source = createSource()
const catalog = source.publicCatalog()
const T = createThreat(catalog)

// 仿浏览器端：公开目录 ＋ 当幕动态表拼成这一幕的数据（同 api.js 的 apply）
function stageKit(scene, stage) {
  const dyn = source.dynamicFor(scene, stage)
  const B = {
    ...catalog,
    art: { ...catalog.art, [scene]: { ...catalog.art[scene], bg: [dyn.art.bg], threat: dyn.art.threat } },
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
const ctx = (v) => ({
  scene: v.scene, stage: v.stage.index, clock: v.clock, expr: T.exprFor(T.stateFor(v), v.expr), npc: v.npc.id, tier: 'cold', threat: (T.stateFor(v) || {}).id || '',
  things: { ...T.foeAt(v), ...Object.fromEntries((v.field && v.field.objects ? [...v.field.objects, ...v.field.exits] : []).map((o) => [o.name, o.state])) },
})
const char = (id, zone) => ({ key: `char:${id}:${zone}`, kind: 'char', id, zone })
const BG = { key: 'scene:bg', kind: 'bg', label: '' }

test('危机态由战场视图里的战术决定：追击、交战、甩开、脱险；没有战场或已到结局就没有', () => {
  const s = 'v7:sudaji'
  assert.deepEqual([T.stateFor(view(s, 0, 'pursue')).id, T.stateFor(view(s, 0, 'pursue')).label, T.stateFor(view(s, 0, 'pursue')).tone], ['chase', '追击中', 'danger'])
  assert.equal(T.stateFor(view(s, 0, 'guard')).id, 'fight')
  assert.equal(T.stateFor(view(s, 0, 'hesitate')).id, 'held', '迟疑的这一息没有逼上来：算被牵制，不报交手')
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

test('内院追杀：查看苏妲己读到的是眼下的逼迫，不是平日的静态描述', () => {
  const { I } = stageKit('v7:sudaji', 0)
  const chase = ctx(view('v7:sudaji', 0, 'pursue'))
  assert.equal(chase.threat, 'chase')
  const attire = I.layersFor(char('su_daji', 'attire'), chase, {}).layers
  assert.match(attire[0], /整个人都朝你这边压着/)
  assert.match(I.layersFor(char('su_daji', 'hands'), chase, {}).layers[0], /指尖已经转过来对着你/)
  assert.match(I.layersFor(char('su_daji', 'head'), chase, {}).layers[0], /只剩冷意/, '头面文案跟着画面上的怒容走')
  // 她退走之后是拉开距离的文案，不回平日的近看描述（细节见第二轮返修的测试）
  const clear = ctx(view('v7:sudaji', 0, 'withdraw'))
  assert.match(I.layersFor(char('su_daji', 'attire'), clear, {}).layers[0], /^拉开了这一段/)
  assert.doesNotMatch(I.layersFor(char('su_daji', 'head'), clear, {}).layers[0], /眉眼含着三分笑/)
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
  assert.match(I.layersFor(BG, chase, { field: '' }).layers[0], /暮色.*冲着你的命来/)
  assert.match(I.layersFor(BG, ctx(view('v7:sudaji', 0, 'search')), { field: '' }).layers[0], /追不过来/)
  assert.match(I.layersFor(BG, ctx(view('v7:sudaji', 0, 'pursue', { stage: { index: 0, done: true } })), { field: '' }).layers[0], /静了下来/)
})

test('同类危机拍复用同一机制：湖畔追击与长街夜战', () => {
  const lake = stageKit('v7:sudaji', 1)
  const lakeChase = ctx(view('v7:sudaji', 1, 'pursue'))
  assert.match(lake.I.layersFor(char('su_daji', 'attire'), lakeChase, {}).layers[0], /整个人都朝你这边压着/)
  assert.match(lake.I.layersFor(BG, ctx(view('v7:sudaji', 1, 'withdraw')), { field: '' }).layers[0], /已经退走/)
  const mill = stageKit('v7:mill', 0)
  const done = ctx(view('v7:mill', 0, 'withdraw'))
  const arch = (c) => mill.I.layersFor({ key: 'scene:arch', kind: 'hot', id: 'arch', label: '街口' }, c, {}).layers[0]
  assert.match(arch(done), /牌坊底下眼下没有人/)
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
    const grade = id === 'v7:sudaji' && i === 1 ? 'night' : ''
    assert.equal(T.gradeFor(bg, `第${st.clock.day}日·${st.clock.slot}`), grade, `${id}#${i}（${st.clock.slot}）用的 ${bg} 与时段相符`)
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
  assert.deepEqual(T.cssVars('threat', 'danger').slice(0, 3), [['--sl-threat-vignette', '0.62'], ['--sl-threat-tint', '0.16'], ['--sl-threat-pulse', '2.4s']])
  assert.deepEqual(T.cssVars('threat', ''), [])
})

test('界面接了危机态：场面区标记、状态牌、立绘神情与样式规则都在', () => {
  const shell = readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), css = readFileSync(`${ROOT}/src/slice/slice.css`, 'utf8')
  assert.match(shell, /mark\(el, 'threat', tone/)
  assert.match(shell, /data-testid="threat-badge"/)
  assert.match(shell, /T\.showFor\(v, ART\[v\.scene\], react\)/)
  assert.match(shell, /setExpr\(v\.scene, pid, show\.expr\)/)
  assert.doesNotMatch(shell + readFileSync(`${ROOT}/src/slice/threat.js`, 'utf8') + readFileSync(`${ROOT}/src/slice/inspect.js`, 'utf8'), /=== 'v7:sudaji'|=== "v7:sudaji"/, '不按场名写死')
  for (const sel of ['[data-threat] .un-scene .un-pic::after', '[data-threat="danger"] .un-lead-fig', '.sl-threat', '.un-pic[data-grade]']) assert.ok(css.includes(sel), sel)
})

// —— 第一轮复核返修 ——
const DM = await import('../scripts/slice/dm.mjs')
DM.bindSource(source)
// 真实结算：裁判回包 → 清洗 → 定案 → 结算 → 玩家视图
const judged = (input, kind, effects, over = {}) => ({
  dc:13, result:{success:'本手结果。',great:'占先。',fail:'失手。',crit_fail:'失手。'},fail:effects,critical:[],  understanding: 'readable', a_read: '读法', b_acts: [{ i_outcome: 'done', a_text: input, b_type: 'deed', c_ref: '' }], c_hidden: '', d_public: '你出手。', e_ask: 'none', f_route: 'check', g_block: 'none',
  h_stake: { a_kind: kind, b_tier: 'concede', c_stat: '武力', d_leverage: 'weak', e_risk: 'high', f_share: 0 }, i_breach: false, j_effects: effects, k_great: effects, n_touch: [], o_force: 'na', ...over, // o_force：对话／动作第二批甲起必填（与亲近无关填 na）
})
function battle(scene) {
  const sc = DM.scenesNow()[scene], S = DM.newSession(scene)
  // over：裁判回包里要另填的字段（例如可选的 l_expr、b_acts）
  const turn = (input, kind, effects, tier = 'success', over = {}) => {
    const judge = DM.normJudge(judged(input, kind, effects, over))
    assert.equal(judge.acts[0].type, over.b_acts ? over.b_acts[0].b_type : 'deed', '回包里的动作类型合法：清洗后原样保留，不被改成台词')
    const { plan, fault } = DM.buildPlan(S, sc, input, judge)
    assert.ok(plan, `建案通过${fault ? `：${fault}` : ''}`)
    const result = DM.commitAction(S, sc, plan, { confirms: {} }, tier)
    return { result, v: DM.viewFor(S, sc) }
  }
  return { turn, view: () => DM.viewFor(S, sc), next: () => DM.nextStage(S, sc) }
}
const eff = (a_op, b_target, c_value, e_ttl = 0) => ({ a_op, b_target, c_value, d_text: '', e_ttl })

test('按危机态选全身立绘与背景：配置位在当幕美术配置里，填了用配置的图键，留空回落到原图', () => {
  // 预期图键一律从配置算：以后接新立绘只改素材和 presentation.json，这里不用跟着改
  const at = (x, i) => (Array.isArray(x) ? x[Math.min(i, x.length - 1)] : x) || ''
  for (const [id, a] of Object.entries(PRESENT.art)) {
    if (!a.threat) continue
    for (const state of ['chase', 'fight', 'held']) assert.ok(a.threat[state] && 'lead' in a.threat[state] && 'bg' in a.threat[state] || id !== 'v7:sudaji', `${id} 的 ${state} 配置位留好`)
    SCENES[id].stages.forEach((_, i) => {
      const { dyn, D } = stageKit(id, i)
      for (const [state, o] of Object.entries(a.threat)) assert.deepEqual([dyn.art.threat[state].lead, dyn.art.threat[state].bg], [at(o.lead, i), at(o.bg, i)], `${id}#${i} ${state}：当幕动态表把配置位带给前端`)
      for (const mode of ['pursue', 'guard', 'hesitate', 'search', 'withdraw']) {
        const show = T.showFor(view(id, i, mode), D.ART[id]), o = a.threat[show.state.id] || {}
        assert.deepEqual([show.lead, show.bg], [at(o.lead, i) || a.lead, at(o.bg, i) || at(a.bg, i)], `${id}#${i} ${mode}：配了用配置的，没配用原图`)
        if (show.lead) assert.ok(SCOPE.scenes.find((s) => s.id === id).acts[i].assetRefs.includes(`lead:${show.lead}`))
      }
    })
  }
  // 配置留空的替身：回落到原图
  const blank = T.showFor(view('v7:sudaji', 0, 'pursue'), { lead: 'base_lead', bg: ['base_bg'], threat: { chase: { lead: '', bg: '' } } })
  assert.deepEqual([blank.lead, blank.bg], ['base_lead', 'base_bg'])
  assert.deepEqual(source.dynamicFor('v7:yunruyao', 0).art.threat, {}, '没有危机拍的场不带配置')
  // 配置里填了的图键都得是登记在素材锁里的
  for (const [id, a] of Object.entries(PRESENT.art)) for (const [state, o] of Object.entries(a.threat || {})) {
    assert.ok(PRESENT.threat.states[state], `${id} 的 ${state} 是已定义的危机态`)
    for (const k of [o.lead].flat().filter(Boolean)) assert.match(LOCK.files[`art/lead/${k}.webp`] || '', /^[a-f0-9]{64}$/, `${id} ${state} 立绘 ${k} 已登记`)
    for (const k of [o.bg].flat().filter(Boolean)) assert.match(LOCK.files[`art/scenes/${k}.png`] || '', /^[a-f0-9]{64}$/, `${id} ${state} 背景 ${k} 已登记`)
  }
})

// 与桌面查看一样，角色编号和当前全身立绘键分开传。这里按不透明像素测范围，实图透明度另由桌面冒烟验证。
function hitLead(I, v, show, x, y) {
  const fig = {
    id: v.npc.id, lead: show.lead, box: { left: 0, top: 0, width: 1, height: 1 },
    nat: { w: 1, h: 1 }, fit: 'fill', pos: [0.5, 0.5], alpha: () => 255,
  }
  return I.hitTest({ scene: v.scene, stage: v.stage.index, x, y, figs: [fig], threat: show.state?.id })
}

test('内院追杀：三种危机态使用动作立绘和对应部位，脱险、收幕、结局还原', () => {
  const id = 'v7:sudaji', { D, I } = stageKit(id, 0)
  const yard = (mode, over) => view(id, 0, mode, over)
  const held = { field: { foe: { mode: 'pursue', status: ['受制'] } } }
  for (const v of [yard('pursue'), yard('guard'), yard('pursue', held)]) {
    const s = T.showFor(v, D.ART[id])
    if (v.field.foe.mode === 'guard') {
      assert.equal(s.lead, 'su_daji_fight')
      continue
    }
    assert.equal(s.lead, 'su_daji_chase_v2')
    // 取自 987 × 1400 原画的下颌、前手、后手、颈链、衣袖。
    for (const [x, y, zone] of [[500, 493, 'head'], [260, 880, 'hands'], [905, 671, 'hands'], [507, 534, 'neck'], [360, 619, 'attire']])
      assert.equal(hitLead(I, v, s, x / 987, y / 1400).zone, zone, `${s.state.id} @ ${x},${y}`)
  }
  for (const v of [yard(null), yard('search'), yard('withdraw'), yard('pursue', { stage: { index: 0, done: true } }), yard('guard', { ending: { title: '终' } })]) {
    const s = T.showFor(v, D.ART[id])
    assert.equal(s.lead, 'su_daji')
    assert.equal(hitLead(I, v, s, 0.37, 0.44).zone, 'hands')
  }
})

test('湖畔与磨坊：追击、转守、受制用动作图，甩开与退走回落，事后隔帘谈话保持原图', () => {
  for (const [id, stage] of [['v7:mill', 0], ['v7:sudaji', 1], ['v7:sudaji', 2]]) {
    const { D, I } = stageKit(id, stage)
    const cfg = I.charCfg('su_daji', id, stage)
    const refs = SCOPE.scenes.find(sc => sc.id === id).acts[stage].assetRefs
    const bg = ['street__night', 'loc_jiankang', 'street'][stage]
    assert.ok(refs.includes('scene:' + bg))
    assert.equal(refs.includes('lead:su_daji_chase_v2'), stage !== 2)
    // 第 2 幕实际无战场，也用模拟危机态验证数组末项的回落。
    for (const mode of ['pursue', 'guard', 'hesitate', 'search', 'withdraw', null]) {
      const v = view(id, stage, mode), s = T.showFor(v, D.ART[id])
      assert.equal(s.bg, bg)
      if (stage !== 2 && ['pursue', 'guard', 'hesitate'].includes(mode)) {
        assert.deepEqual([s.lead, s.expr, s.state.tone], [mode === 'guard' ? 'su_daji_fight' : 'su_daji_chase_v2', 'angry', 'danger'])
        if (mode === 'guard') continue
        for (const [x, y, zone] of [[500, 493, 'head'], [260, 880, 'hands'], [905, 671, 'hands'], [507, 534, 'neck']])
          assert.equal(hitLead(I, v, s, x / 987, y / 1400).zone, zone)
        continue
      }
      assert.equal(s.lead, 'su_daji')
      for (const [x, y, zone] of [[0.37, 0.44, 'hands'], [0.48, 0.77, 'hands'], [0.5, 0.2, 'head'], [0.5, 0.35, 'neck']]) {
        const t = hitLead(I, v, s, x, y)
        assert.equal(t.zone, zone, `${id}#${stage} ${mode} @ ${x},${y}`)
        assert.deepEqual(t.rects, cfg[zone].rects)
        if (mode === 'pursue' && zone === 'hands') assert.match(I.look({}, t, ctx(v), {}).text, /指尖已经转过来对着你/)
      }
    }
  }
})

test('另一角色只配立绘和部位即可换姿势，未配的图仍用原范围', () => {
  const id = 'v7:yuncangfeng', { D, I, dyn } = stageKit(id, 0)
  const who = dyn.cast.who.find(w => w.main).id
  const art = { ...D.ART[id], threat: { fight: { lead: 'yun_cangfeng_guard' } } }
  const chars = { [who]: { ...dyn.inspect.chars[who], hands: { rectsByLead: { yun_cangfeng_guard: [[0.1, 0.5, 0.2, 0.6]] } } } }
  const custom = createInspect(D, { inspect: { ...catalog.inspect, chars, scenes: {} } })
  for (const mode of ['guard', 'pursue', null]) {
    const v = view(id, 0, mode, { npc: { id: who, name: '云苍峰' } }), s = T.showFor(v, art)
    assert.equal(s.lead, mode === 'guard' ? 'yun_cangfeng_guard' : 'yun_cangfeng')
    assert.equal(hitLead(I, v, s, 0.5, 0.6).zone, 'hands', '未配置新范围时仍可查看原位置')
    assert.equal(hitLead(custom, v, s, 0.5, 0.6).zone, mode === 'guard' ? 'attire' : 'hands')
    assert.equal(hitLead(custom, v, s, 0.15, 0.55).zone, mode === 'guard' ? 'hands' : 'attire')
  }
})

test('按危机态选图：同幕同神情 chase → fight → clear，配了图就换图，没配的态还原', () => {
  const art = { lead: 'base_lead', bg: ['base_bg'], threat: { chase: { lead: 'chase_lead', bg: 'chase_bg' }, fight: { lead: 'fight_lead', bg: '' }, clear: { lead: '', bg: '' } } }
  const at = (mode, over) => { const s = T.showFor(view('v7:sudaji', 0, mode, over), art); return [s.state && s.state.id, s.lead, s.bg, s.expr] }
  assert.deepEqual(at('pursue'), ['chase', 'chase_lead', 'chase_bg', 'angry'])
  assert.deepEqual(at('guard'), ['fight', 'fight_lead', 'base_bg', 'angry'], '同是怒容，交战态用自己的图；背景没配回落')
  assert.deepEqual(at('withdraw'), ['clear', 'base_lead', 'base_bg', 'neutral'], '脱险：还原')
  assert.deepEqual(at('pursue'), ['chase', 'chase_lead', 'chase_bg', 'angry'], '再追上来：再换回去')
  assert.deepEqual(at(null), [null, 'base_lead', 'base_bg', 'neutral'], '非危机拍不读这份配置')
  // 逐幕数组：后端按当幕取
  const src = createSource()
  assert.equal(typeof src.dynamicFor('v7:sudaji', 1).art.threat.chase.lead, 'string')
  // 换了姿势的图可以给部位另配范围：命中与正文读同一份
  const people = { foe: { name: '刀手', she: '他', role: '', brief: '' } }
  const I = createInspect({ PEOPLE: people, CAST: {}, INTRO: {} },
    { inspect: { ...catalog.inspect, chars: { foe: { hands: { rects: [[0.3, 0.5, 0.7, 0.72]], text: ['平日的手。'], threat: { chase: { rects: [[0, 0, 1, 0.04]], text: ['举过头顶的手。'] } } } } }, scenes: {} } })
  const fig = { id: 'foe', box: { left: 0, top: 0, width: 100, height: 100 }, nat: { w: 100, h: 100 }, fit: 'fill', pos: [0.5, 0.5], alpha: () => 255 }
  const hit = (threat, lead) => I.hitTest({ scene: 'x', stage: 0, clock: '', x: 50, y: 2, figs: [{ ...fig, lead }], threat }).zone
  assert.deepEqual([hit('chase'), hit('chase', 'old_lead'), hit('')], ['hands', 'hands', 'attire'])
})

test('苏妲己本人由追击转守势（真实结算）：衣着与手部第一层是守势文案，不回平日文案', () => {
  const b = battle('v7:sudaji')
  const { result, v } = b.turn('我抢先出手，逼她回防', 'combat', [eff('tactic', 'su_daji', 'guard')])
  assert.ok(result.lines.some((l) => /转攻为守/.test(l)), result.lines.join(''))
  assert.equal(v.field.foe.mode, 'guard')
  const { I, D } = stageKit('v7:sudaji', 0)
  const show = T.showFor(v, D.ART['v7:sudaji'])
  assert.deepEqual([show.state.id, show.state.label, show.expr], ['fight', '交战中', 'angry'])
  const c = ctx(v)
  const attire = I.layersFor(char('su_daji', 'attire'), c, {}).layers, hands = I.layersFor(char('su_daji', 'hands'), c, {}).layers
  assert.match(attire[0], /没有往前逼/)
  assert.doesNotMatch(attire[0], /^苏妲己一身朱红织金的衣裙/)
  assert.match(hands[0], /一手抬在胸前/, '未点中动作图时用原立绘守势')
  assert.doesNotMatch(hands.join(''), /像是全不设防/)
  // 专属优先规则不变：人物自己写了危机文案的部位，不混进通用人形的
  assert.doesNotMatch(hands.join(''), /守着门户的架势/)
  for (const zone of ['attire', 'hands']) for (const state of ['chase', 'fight', 'held']) assert.ok(I.charCfg('su_daji', 'v7:sudaji', 0)[zone].threat[state].text.length >= 3, `${zone} 有 ${state} 文案`)
})

test('查看颈肩：对方的反应先选出来，再过一次危机态映射；明确的别的神情与非危机拍照旧', () => {
  const { I, D } = stageKit('v7:sudaji', 0), art = D.ART['v7:sudaji'], neck = char('su_daji', 'neck')
  for (const mode of ['pursue', 'guard']) {
    const v = view('v7:sudaji', 0, mode), c = ctx(v)
    const faces = [1, 2, 3].map((n) => T.showFor(v, art, I.reactFor(neck, n, c)).expr)
    assert.deepEqual(faces, ['angry', 'angry', 'angry'], `${mode}：前两层不回日常脸`)
    assert.equal(T.showFor(v, art, '').expr, 'angry', '退出查看')
    assert.equal(T.showFor(v, art, 'happy').expr, 'happy', '明确的别的神情照旧')
    assert.equal(T.showFor({ ...v, expr: 'surprised' }, art, '').expr, 'surprised')
  }
  const calm = view('v7:sudaji', 2, null), s2 = stageKit('v7:sudaji', 2)
  assert.deepEqual([1, 2, 3].map((n) => T.showFor(calm, s2.D.ART['v7:sudaji'], s2.I.reactFor(neck, n, { ...ctx(calm), tier: 'cold' })).expr), ['neutral', 'neutral', 'angry'], '非危机拍的反应不动')
})

test('对方受制（真实结算）：结算写没有逼上来，界面写暂被牵制，不写紧追；状态过了才回到追击', () => {
  const b = battle('v7:sudaji'), { I, D } = stageKit('v7:sudaji', 0), art = D.ART['v7:sudaji']
  const t1 = b.turn('我抄起石凳砸向她脚下，绊住她', 'combat', [eff('status', 'su_daji', '受制', 2)], 'success', {result:{success:'苏妲己这一息没有逼上来。'}})
  assert.ok(t1.result.lines.includes('苏妲己这一息没有逼上来。'), t1.result.lines.join(''))
  assert.deepEqual([t1.v.field.foe.mode, t1.v.field.foe.status], ['pursue', ['受制']], '裁判这边：战术仍是紧追，身上带着受制')
  const s = T.showFor(t1.v, art).state
  assert.deepEqual([s.id, s.label, s.tone], ['held', '暂被牵制', 'danger'])
  assert.doesNotMatch(s.label + s.status, /追|逼近|交手/, '不误报移动')
  const c = ctx(t1.v)
  assert.equal(c.threat, 'held')
  const texts = ['attire', 'hands'].map((z) => I.layersFor(char('su_daji', z), c, {}).layers.join('')).join('') + I.layersFor(BG, c, { field: '' }).layers.join('')
  assert.match(texts, /这一息没有逼上来/)
  assert.doesNotMatch(texts, /一步也没有停|步步逼命|正朝你逼过来/)
  const t2 = b.turn('我退后一步', 'maneuver', [], 'success', {result:{success:'苏妲己这一息没有逼上来。'}})
  assert.ok(t2.result.lines.includes('苏妲己这一息没有逼上来。'))
  assert.equal(T.showFor(t2.v, art).state.id, 'held')
  const t3 = b.turn('我再退一步', 'maneuver', [])
  assert.ok(!t3.result.lines.includes('苏妲己这一息没有逼上来。'))
  assert.deepEqual([t3.v.field.foe.status, T.showFor(t3.v, art).state.id], [[], 'chase'], '状态过了：回到追击')
  // 阻追状态的名单是配置，且优先级在「已退走／本幕收束」之后
  assert.deepEqual(Object.keys(PRESENT.threat.byStatus).sort(), ['受制', '目盲', '迟疑'].sort())
  assert.equal(T.stateFor(view('v7:sudaji', 0, 'withdraw', { field: { foe: { mode: 'withdraw', status: ['受制'] } } })).id, 'clear')
  assert.equal(T.stateFor(view('v7:sudaji', 0, 'pursue', { field: { foe: { mode: 'pursue', status: ['受制'] } }, stage: { index: 0, done: true } })).id, 'clear')
  assert.equal(T.stateFor(view('v7:sudaji', 0, 'pursue', { field: { foe: { mode: 'pursue', status: ['失衡'] } } })).id, 'chase', '不阻追的状态不算')
  // 通用人形同样有被牵制的文案
  assert.ok(catalog.inspect.humanoid.hands.threat.held && catalog.inspect.humanoid.head.threat.held)
})

test('脱险时人物卡不写「眼下」；当幕展示配置可以改状态牌文字', () => {
  assert.equal(PRESENT.threat.states.clear.status, '')
  const shell = readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8')
  assert.match(shell, /const now = threat \? threat\.status : '就在你面前'/)
  assert.match(shell, /if \(presentNow\(pid\) && now\) rows\.push\(kv\('眼下', now\)\)/)
  const mill = stageKit('v7:mill', 0), m = T.showFor(view('v7:mill', 0, 'pursue'), mill.D.ART['v7:mill']).state
  assert.deepEqual([m.id, m.label, m.tone], ['chase', '截杀中', 'danger'], '长街夜战：她是拦在街口，不是从后面追')
  assert.equal(T.showFor(view('v7:mill', 0, 'guard'), mill.D.ART['v7:mill']).state.label, '交战中', '没改的态用通用文字')
  const yard = stageKit('v7:sudaji', 0)
  assert.equal(T.showFor(view('v7:sudaji', 0, 'pursue'), yard.D.ART['v7:sudaji']).state.label, '追击中', '留空的配置位不盖掉通用文字')
})

test('物件已毁、已用之后（真实结算），热区文案跟着变；没变的照旧', () => {
  const b = battle('v7:sudaji'), { I } = stageKit('v7:sudaji', 0)
  const hot = (id, label) => ({ key: `scene:${id}`, kind: 'hot', id, label })
  const c0 = ctx(b.view())
  assert.match(I.layersFor(hot('lantern', '廊下灯笼'), c0, {}).layers[0], /挂着一排纸灯笼/)
  const { v } = b.turn('我扯下灯笼砸过去', 'combat', [eff('object', '廊下灯笼', 'destroyed')])
  assert.equal(v.field.objects.find((o) => o.name === '廊下灯笼').state, '已毁')
  const c1 = ctx(v), lantern = I.layersFor(hot('lantern', '廊下灯笼'), c1, {}).layers.join('')
  assert.match(lantern, /已经毁了/)
  assert.doesNotMatch(lantern, /刚点上|一扯就落/)
  assert.match(I.layersFor(hot('bench', '石凳'), c1, {}).layers[0], /围着几只石鼓凳/, '石凳没动：照旧')
  assert.doesNotMatch(I.layersFor(BG, c1, { field: '' }).layers.join(''), /都在原处/)
  assert.notEqual(I.seenKey(hot('lantern', ''), c0), I.seenKey(hot('lantern', ''), c1), '灯笼换了文案：层数从头数')
  assert.equal(I.seenKey(hot('bench', ''), c0), I.seenKey(hot('bench', ''), c1))
  // 热区对着的物件名、出口名、区域名和状态名都得是战场里真有的
  const names = (w) => [...Object.values(w.objects), ...Object.values(w.exits)].map((o) => o.name), zones = (w) => Object.values(w.zones).map((z) => z.name)
  for (const [, id, stage] of ACTS) {
    const world = SCENES[id].stages[stage].world || SCENES[id].world
    for (const h of stageKit(id, stage).dyn.inspect.scene.hotspots.filter(x => x.thing)) {
      const zone = zones(world).includes(h.thing)
      assert.ok(zone || names(world).includes(h.thing), `${id}#${stage} ${h.id} → ${h.thing}`)
      for (const k of Object.keys(h.states)) assert.ok((zone ? [PRESENT.threat.foeHere] : ['已用', '已毁', '封死']).includes(k))
    }
  }
})

test('查看层数：只有文案跟着状态换了的目标才分开计数', () => {
  const { I } = stageKit('v7:sudaji', 0)
  const gate = { key: 'scene:bench', kind: 'hot', id: 'bench', label: '石凳' }, attire = char('su_daji', 'attire'), seen = {}
  const chase = ctx(view('v7:sudaji', 0, 'pursue')), fight = ctx(view('v7:sudaji', 0, 'guard')), clear = ctx(view('v7:sudaji', 0, 'withdraw'))
  assert.deepEqual([chase, chase, fight, chase, clear].map((c) => I.look(seen, gate, c, {}).n), [1, 2, 3, 4, 4], '石凳的文案不随危机态变：接着看，看完就封顶')
  assert.deepEqual([chase, fight, chase].map((c) => I.look(seen, attire, c, {}).n), [1, 1, 2], '衣着换了一套文案：分开数，回到旧状态接着看')
  assert.deepEqual([chase, fight, clear].map((c) => I.look(seen, BG, c, { field: '' }).n), [1, 2, 1], '环境只有脱险那一套不同')
  // 只换名字、范围（换了姿势的图）而正文没换的覆盖：不分开计数
  const I2 = createInspect({ PEOPLE: {}, CAST: {}, INTRO: {} }, { inspect: { ...catalog.inspect, chars: {}, scenes: { x: { stages: [{ name: '院', bg: ['一', '二', '三'] }], hotspots: [
    { id: 'door', name: '门', rects: [[0, 0, 0.1, 0.1]], text: ['门一', '门二', '门三'], thing: '门扇', threat: { fight: { name: '半掩的门', rects: [[0.5, 0.5, 0.6, 0.6]] } }, states: { 封死: { name: '封死的门' } } },
  ] } } } })
  const door = { key: 'scene:door', kind: 'hot', id: 'door', label: '门' }, at = (threat, state) => ({ scene: 'x', stage: 0, clock: '', threat, things: { 门扇: state } }), seen2 = {}
  assert.equal(I2.sceneCfg('x', 0, '', 'fight', {}).hotspots[0].name, '半掩的门', '名字与范围照换')
  assert.deepEqual([at('chase', '开着'), at('fight', '开着'), at('chase', '封死')].map((c) => I2.look(seen2, door, c, {}).text), ['门一', '门二', '门三'], '正文没换：接着往下看')
})

test('危机效果的纯数值都在 tuning.json，样式里只读变量；保留减少动效', () => {
  const css = readFileSync(`${ROOT}/src/slice/slice.css`, 'utf8'), fx = readJson('mod-kit/slice8095/tuning.json').default.presentation.threat
  const block = css.slice(css.indexOf('危机态（追击、交战）与时段调色'))
  assert.doesNotMatch(block, /opacity: \.72|contrast\(1\.06\)|saturate\(\.94\)|sl-threat-pulse 1s/)
  for (const k of ['pulse-min', 'lamp-pulse', 'lead-contrast', 'lead-saturate', 'lead-glow']) {
    assert.ok(block.includes(`var(--sl-threat-${k},`), `样式读 --sl-threat-${k}`)
    for (const tone of Object.keys(fx)) assert.ok(fx[tone][k] !== undefined, `${tone}.${k} 有数值`)
  }
  assert.deepEqual(Object.keys(fx.danger).sort(), Object.keys(fx.wary).sort(), '各色调给全同一组变量，切换时不留上一档的值')
  assert.deepEqual([fx.danger['pulse-min'], fx.danger['lead-contrast'], fx.danger['lead-saturate'], fx.danger['lamp-pulse']], [0.72, 1.06, 0.94, '1s'], '数值与原先写死的一致')
  assert.match(block, /prefers-reduced-motion: reduce\) \{ \.ui-new \[data-threat\] \.un-scene \.un-pic::after, \.ui-new \.sl-threat > i \{ animation: none; \} \}/)
})

// —— 第二轮复核返修 ——
const ZONES = ['head', 'hands', 'neck', 'attire']
const DAILY = /像是全不设防|这副闲散的样子|松松闲闲|^苏妲己一身朱红织金的衣裙|眉眼含着三分笑|她察觉了你的目光|看够了没有/ // 平日（近看、对着你）的文案
// 点选：按苏妲己立绘上的相对位置命中部位（手部取胸前那只手，衣着取裙幅）
const SPOT = { hands: [0.37, 0.44], attire: [0.5, 0.62] }
function click(I, zone, c) {
  const z = I.zoneAt(I.charCfg('su_daji', c.scene, c.stage), SPOT[zone][0], SPOT[zone][1], c.threat)
  assert.equal(z.zone, zone, `${c.threat || '平日'}：点到 ${zone}`)
  return char('su_daji', z.zone)
}

test('暂时甩开（真实结算）：点选苏妲己手部、衣着，首层与续看都是搜寻中的文案，不回平日文案', () => {
  const b = battle('v7:sudaji'), { I, D } = stageKit('v7:sudaji', 0)
  const { result, v } = b.turn('我藏身柱后，甩开她', 'maneuver', [eff('tactic', 'su_daji', 'search')])
  assert.ok(result.lines.some((l) => /失了.*踪迹/.test(l)), result.lines.join(''))
  assert.equal(v.field.foe.mode, 'search')
  const show = T.showFor(v, D.ART['v7:sudaji']), c = { ...ctx(v), expr: show.expr }
  assert.deepEqual([show.state.id, show.state.label, c.threat], ['lull', '暂时甩开', 'lull'])
  const seen = {}, vars = { field: '' }
  for (const zone of ['hands', 'attire']) {
    const t = click(I, zone, c), first = I.look(seen, t, c, vars), next = I.advance(seen, { t, ...first }, c, vars)
    assert.match(first.text, /失了你的踪迹/, `${zone} 首层`)
    assert.equal(next.n, 2)
    assert.match(next.text, /找|搜/, `${zone} 续看仍是搜寻`)
  }
  for (const zone of ZONES) {
    const L = I.layersFor(char('su_daji', zone), c, vars)
    assert.ok(L.layers.length >= 3, `${zone} 有 lull 文案`)
    for (const line of [...L.layers, L.cap]) assert.doesNotMatch(line, DAILY, `${zone}：${line.slice(0, 16)}`)
    assert.match(L.layers.join(''), /找|搜/, `${zone} 留着搜寻的压力`)
  }
  assert.equal(I.reactFor(char('su_daji', 'neck'), 1, c), '', '她没察觉你在看：不给反应神情')
  // 先在追击里看过的层数不带进来
  const seen2 = {}, chase = ctx(view('v7:sudaji', 0, 'pursue'))
  I.look(seen2, char('su_daji', 'hands'), chase, vars)
  assert.equal(I.look(seen2, char('su_daji', 'hands'), c, vars).n, 1)
})

test('脱险收场（真实结算）：点选苏妲己手部、衣着，写的是拉开距离后的情形，不写她仍在面前', () => {
  const b = battle('v7:sudaji'), { I, D } = stageKit('v7:sudaji', 0)
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  const { result, v } = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'),eff('escape','程宗扬','')])
  assert.ok(result.lines.some((l) => /脱出/.test(l)), result.lines.join(''))
  assert.equal(v.stage.done, true, '这一幕已经收场')
  const show = T.showFor(v, D.ART['v7:sudaji']), c = { ...ctx(v), expr: show.expr }
  assert.deepEqual([show.state.id, show.state.label, c.threat], ['clear', '', 'clear'])
  const HERE = /就在眼前|在你面前|对着你；|她察觉|朝你轻轻勾|你退|你往哪边/ // 仍在面前、还在对你出手的写法
  const seen = {}, vars = { field: '' }
  for (const zone of ['hands', 'attire']) {
    const t = click(I, zone, c), first = I.look(seen, t, c, vars), next = I.advance(seen, { t, ...first }, c, vars)
    assert.match(first.text, /^拉开了这一段/, `${zone} 首层`)
    assert.equal(next.n, 2)
    assert.doesNotMatch(first.text + next.text, DAILY)
  }
  for (const zone of ZONES) {
    const L = I.layersFor(char('su_daji', zone), c, vars)
    for (const line of [...L.layers, L.cap]) {
      assert.doesNotMatch(line, DAILY, `${zone}：${line.slice(0, 16)}`)
      assert.doesNotMatch(line, HERE, `${zone}：${line.slice(0, 16)}`)
    }
    assert.match(L.layers[0], /拉开了这一段/, `${zone} 首层交代已经拉开距离`)
  }
  // 对方自己退走同样走这一套（文案兼容两种脱险）
  const gone = ctx(view('v7:sudaji', 0, 'withdraw'))
  assert.deepEqual(I.layersFor(char('su_daji', 'hands'), gone, vars).layers, I.layersFor(char('su_daji', 'hands'), c, vars).layers)
  assert.doesNotMatch(ZONES.map((z) => I.layersFor(char('su_daji', z), gone, vars).layers.join('')).join(''), /你抢先|闩|门/, '不写死是哪一种脱险、哪一处场地')
  // lull 里看过一层，再到 clear：从首层看起，不接平日第二层
  const seen2 = {}, lull = ctx(view('v7:sudaji', 0, 'search'))
  I.look(seen2, char('su_daji', 'hands'), lull, vars)
  assert.match(I.look(seen2, char('su_daji', 'hands'), c, vars).text, /^拉开了这一段/)
})

test('第 2 幕（隔帘说话）的日常文本保留；lull／clear 文案不写死场名', () => {
  const s2 = stageKit('v7:sudaji', 2), calm = ctx(view('v7:sudaji', 2, null))
  assert.match(s2.I.layersFor(char('su_daji', 'hands'), calm, {}).layers[0], /像是全不设防/)
  assert.match(s2.I.layersFor(char('su_daji', 'hands'), calm, {}).layers[1], /这副闲散的样子/)
  assert.match(s2.I.layersFor(char('su_daji', 'attire'), calm, {}).layers[0], /^苏妲己一身朱红织金的衣裙/)
  assert.match(s2.I.layersFor(char('su_daji', 'attire'), calm, {}).layers[1], /松松闲闲/)
  assert.match(s2.I.layersFor(char('su_daji', 'head'), calm, {}).layers[0], /同前几日动手时判若两人/)
  assert.match(s2.I.layersFor(char('su_daji', 'neck'), { ...calm, tier: 'plain' }, {}).layers[0], /她察觉了你的目光/)
  const own = readJson('mod-kit/slice8095/inspect.json').chars.su_daji
  for (const zone of ZONES) for (const state of ['lull', 'clear']) {
    assert.ok(own[zone].threat[state].text.length >= 2, `${zone} 有 ${state} 文案`)
    assert.doesNotMatch(JSON.stringify(own[zone].threat[state]), /院|廊|巷|湖|街|磨坊|灯笼|石凳/, `${zone}.${state} 是人物文案，哪一场都能用`)
  }
})

test('战术迟疑成功（真实结算）：结算写这一息没有逼上来，追击态查看不作连续移动的断言', () => {
  const b = battle('v7:sudaji'), { I, D } = stageKit('v7:sudaji', 0)
  const { result, v } = b.turn('我虚晃一刀，叫她一时迟疑', 'combat', [eff('tactic', 'su_daji', 'hesitate'),eff('tactic','su_daji','pursue')], 'success', {result:{success:'苏妲己这一息没有逼上来。'}})
  assert.ok(result.lines.includes('苏妲己这一息没有逼上来。'), result.lines.join(''))
  assert.deepEqual([v.field.foe.mode, v.field.foe.status], ['pursue', []], '与持续状态「迟疑」不同：战术当手还原，身上不留状态')
  const show = T.showFor(v, D.ART['v7:sudaji']), c = { ...ctx(v), expr: show.expr }
  assert.deepEqual([show.state.id, show.state.label], ['chase', '追击中'], '状态牌仍报追击：说的是接下来的威胁')
  const MOVING = /一步也没有停|没有停|一步不落|又近了|越来越近|步步|正朝你逼过来|逼了上来|便进一步|追上来了/ // 对刚过去这一息的连续移动断言
  const vars = { field: '' }
  const attire = I.layersFor(click(I, 'attire', c), c, vars).layers
  assert.match(attire[0], /朝你这边压着.*没有半点要放过你的意思/, '首层写眼下的逼迫感')
  for (const zone of ZONES) for (const line of I.layersFor(char('su_daji', zone), c, vars).layers) assert.doesNotMatch(line, MOVING, `${zone}：${line.slice(0, 16)}`)
  for (const line of I.layersFor(BG, c, vars).layers) assert.doesNotMatch(line, MOVING, `环境：${line.slice(0, 16)}`)
  // 通用人形的追击文案同样不作这类断言
  const H = catalog.inspect.humanoid
  for (const zone of ['head', 'hands', 'attire', 'figure']) assert.doesNotMatch(H[zone].threat.chase.text.join(''), MOVING, `通用 ${zone}`)
  // 持续状态「迟疑」是另一条路：身上带状态，显示暂被牵制
  const b2 = battle('v7:sudaji'), held = b2.turn('我喝住她', 'combat', [eff('status', 'su_daji', '迟疑', 2)]).v
  assert.deepEqual([held.field.foe.status, T.showFor(held, D.ART['v7:sudaji']).state.id], [['迟疑'], 'held'])
})

test('物件消耗后（真实结算）：环境文案不再说灯笼刚点上，汇总把可用的与用不上的分开列', () => {
  const b = battle('v7:sudaji'), { I } = stageKit('v7:sudaji', 0)
  const { v } = b.turn('我扯下灯笼砸过去', 'combat', [eff('object', '廊下灯笼', 'destroyed')])
  assert.equal(v.field.objects.find((o) => o.name === '廊下灯笼').state, '已毁')
  for (const mode of ['pursue', 'guard', 'search', 'withdraw']) {
    const c = { ...ctx(v), threat: T.stateFor(view('v7:sudaji', 0, mode)).id }
    assert.doesNotMatch(I.layersFor(BG, c, { field: '' }).layers.join(''), /灯笼/, `${mode}：环境正文不依赖灯笼还在`)
  }
  assert.doesNotMatch(stageKit('v7:mill', 0).I.layersFor(BG, ctx(view('v7:mill', 0, 'pursue')), { field: '' }).layers.join(''), /灯笼/)
  // 汇总由 threat.js 的 fieldText 拼（shell.js 的 envText 只转一手）：可用的与用不上的分开列
  assert.match(T.fieldText(v, '程宗扬'), /手边可用的：院中的石凳。已经用不上的：[^。、]+的廊下灯笼（已毁）。/)
  assert.match(readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), /return T\.fieldText\(v, PEOPLE\[HERO\]\.name\)/)
})

// —— 第三轮复核返修 ——
// 依赖不确定历史的断言：此前有没有受击、对方有没有受伤或乱过、是不是一直在逼近、是谁先离开、物件是怎样用掉或毁掉的
const HISTORY = /没有落到你身上|没有打中|没有伤到|侥幸|自始至终|没有乱过|没有碰响过|没沾上|头一回|追了这一[路场]|交手的痕迹|方才堵|烧焦|扯下来|不在原处|刚点上|浓得化不开|步步|一步也没有停|没有移开过|脚下慢了下来|不再往前逼/
const HANDS3 = /^眼下已经拉开了距离.*下一回再见，仍得提防/
// 走到湖畔：内院两手脱出，再换幕
function lake() {
  const b = battle('v7:sudaji')
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'), eff('tactic', 'su_daji', 'search'), eff('escape', '程宗扬', '')])
  b.next()
  assert.equal(b.view().stage.index, 1)
  return b
}
const third = (I, zone, c) => {
  const seen = {}, t = click(I, zone, c), vars = { field: '' }
  return [1, 2, 3].map(() => I.look(seen, t, c, vars).text)[2]
}

test('湖畔第二手反击命中与援军到场同回合（真实结算）：脱险后手部第三层不否认挨过打；未受击的对照读到同一句', () => {
  const { I, D } = stageKit('v7:sudaji', 1)
  const run = (kind2, tier2) => {
    const b = lake(), hp0 = b.view().hero.hp
    const t1 = b.turn('我举刀虚晃，叫她迟疑', 'combat', [eff('tactic', 'su_daji', 'hesitate')])
    assert.equal(t1.v.stage.done, false, '第一手：援军未到')
    const t2 = b.turn('我试着侧身闪开她这一击', kind2, [], tier2, tier2==='fail' ? {fail:[eff('strike','程宗扬','riposte')],result:{fail:'苏妲己反手一击，程宗扬挨了一记。'}} : {})
    return { hp0, hp1: t1.v.hero.hp, t2 }
  }
  // 两份判词中仅第一份包含反击。
  const hit = run('combat', 'fail'), lines = hit.t2.result.lines.join('')
  assert.match(lines, /苏妲己反手一击，程宗扬挨了一记。/)
  assert.match(lines, /小紫与萧遥逸赶到湖畔/, '同一回合援军到场')
  assert.equal(hit.t2.v.hero.hp, hit.hp1 - 12, '这一回合确实挨了打')
  assert.equal(hit.t2.v.stage.done, true)
  const c = { ...ctx(hit.t2.v), expr: T.showFor(hit.t2.v, D.ART['v7:sudaji']).expr }
  assert.equal(c.threat, 'clear')
  const text = third(I, 'hands', c)
  assert.match(text, HANDS3)
  assert.doesNotMatch(text, HISTORY)
  // 对照：第二手抢攻得手，没有挨打
  const safe = run('combat', 'success')
  assert.doesNotMatch(safe.t2.result.lines.join(''), /挨了/)
  assert.deepEqual([safe.t2.v.hero.hp, safe.t2.v.stage.done], [safe.hp0, true], '气血没有掉')
  assert.equal(third(I, 'hands', ctx(safe.t2.v)), text, '受没受击读到同一句：文案只看眼下')
  // 内院：先挨一记反击再封门脱出，同样不否认
  const yard = stageKit('v7:sudaji', 0), b = battle('v7:sudaji'), hp = b.view().hero.hp
  assert.equal(b.turn('我挥刀硬拼', 'combat', [eff('strike', '程宗扬', 'riposte')], 'fail').v.hero.hp, hp - 12)
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  const out = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'), eff('tactic', 'su_daji', 'search'), eff('escape', '程宗扬', '')]).v
  assert.equal(out.stage.done, true)
  assert.equal(third(yard.I, 'hands', ctx(out)), text)
})

test('危机查看文案通读：各场景、人物、通用人形、热区、各态各层、封顶提示都不依赖不确定的历史', () => {
  const INS = readJson('mod-kit/slice8095/inspect.json'), found = []
  // 危机态覆盖（threat）与物件状态覆盖（states）下的全部字符串
  const walk = (o, path, inside) => {
    if (typeof o === 'string') { if (inside) found.push([path, o]) }
    else if (o && typeof o === 'object') for (const [k, x] of Object.entries(o)) walk(x, `${path}.${k}`, inside || k === 'threat' || k === 'states')
  }
  walk(INS, 'inspect', false)
  walk(PRESENT.threat, 'presentation.threat', true)
  for (const a of Object.values(PRESENT.art)) walk(a.threat || {}, 'presentation.art.threat', true)
  assert.ok(found.length > 150, `通读到 ${found.length} 条`)
  for (const [path, line] of found) assert.doesNotMatch(line, HISTORY, `${path}：${line.slice(0, 20)}`)
  // 有战场的两场：环境正文、热区正文、开场人物一句同样过一遍
  for (const id of ['v7:sudaji', 'v7:mill']) {
    const sc = INS.scenes[id], battleStages = SCENES[id].stages.map((st, i) => (st.social ? -1 : i)).filter((i) => i >= 0)
    for (const i of battleStages) for (const line of sc.stages[i].bg) assert.doesNotMatch(line, HISTORY, `${id}#${i} 环境`)
    for (const h of sc.hotspots.filter((h) => !h.when || h.when.stages.some((i) => battleStages.includes(i)))) for (const line of h.text) assert.doesNotMatch(line, HISTORY, `${id} ${h.id}`)
    for (const w of PRESENT.stageText.cast[id].who) for (const i of battleStages) assert.doesNotMatch([w.look].flat()[Math.min(i, [w.look].flat().length - 1)], HISTORY, `${id}#${i} 人物一句`)
  }
  // 被牵制那一态可能是目盲：不写她的眼睛盯着谁、低头看什么
  const held = [INS.humanoid, INS.chars.su_daji].flatMap((c) => Object.values(c).map((z) => JSON.stringify((z && z.threat && z.threat.held) || '')))
  assert.doesNotMatch(held.join(''), /眼睛还咬着|瞥了一眼|盯着你/)
})

test('通用人形有甩开、脱险文案；湖畔与长街的环境有甩开文案', () => {
  const people = { foe: { name: '刀手', she: '他', role: '', brief: '' } }
  const I = createInspect({ PEOPLE: people, CAST: { x: { env: { label: '四周', text: [''] }, who: [{ id: 'foe', main: true, look: '刀手提刀立在巷口。' }] } }, INTRO: {} },
    { inspect: { ...catalog.inspect, chars: {}, scenes: {} } })
  const at = (threat) => ({ scene: 'x', stage: 0, clock: '第1日·午', expr: 'neutral', tier: 'plain', threat })
  for (const zone of ['head', 'hands', 'neck', 'attire']) {
    const lull = I.layersFor(char('foe', zone), at('lull'), {}), clear = I.layersFor(char('foe', zone), at('clear'), {}), daily = I.layersFor(char('foe', zone), at(''), {})
    assert.match(lull.layers.join(''), /找/, `${zone} 甩开：对方在找你`)
    assert.match(clear.layers[0], /^隔开了这一段/, `${zone} 脱险：已经隔开`)
    for (const L of [lull, clear]) {
      assert.notDeepEqual(L.layers, daily.layers, `${zone} 不回平日文案`)
      for (const line of [...L.layers, L.cap]) assert.doesNotMatch(line, /察觉了你的目光|失礼|没有多余的动作|\{/, `${zone}：${line.slice(0, 16)}`)
    }
  }
  assert.ok(catalog.inspect.humanoid.figure.threat.lull && catalog.inspect.humanoid.figure.threat.clear)
  for (const state of ['lull', 'clear']) assert.equal(I.reactFor(char('foe', 'neck'), 1, at(state)), '', `${state}：对方没在看你，不给反应神情`)
  assert.equal(I.reactFor(char('foe', 'neck'), 1, at('')), 'neutral', '平日照旧')
  // 环境：湖畔、长街暂时甩开时不再读到追击那一套
  for (const [id, i] of [['v7:sudaji', 1], ['v7:mill', 0]]) {
    const k = stageKit(id, i), bg = (mode) => k.I.layersFor(BG, ctx(view(id, i, mode)), { field: '' }).layers
    assert.match(bg('search')[0], /失了你的踪迹，追不过来/, `${id}#${i}`)
    assert.notDeepEqual(bg('search'), bg('pursue'))
  }
})

test('长街夜战街口热区按对方眼下所在的区域显示（真实结算）；脱险后不算在场', () => {
  const b = battle('v7:mill'), { I } = stageKit('v7:mill', 0)
  const arch = (v) => I.layersFor({ key: 'scene:arch', kind: 'hot', id: 'arch', label: '街口' }, ctx(v), {}).layers
  const v0 = b.view()
  assert.deepEqual(T.foeAt(v0), { 长街: PRESENT.threat.foeHere })
  assert.match(arch(v0)[0], /苏妲己眼下就在这条长街上/)
  const v1 = b.turn('我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊'),eff('move','su_daji','磨坊')]).v
  assert.ok(v1.field.zones.find((z) => z.name === '磨坊').here.includes('苏妲己'), '她追进了磨坊')
  assert.deepEqual(T.foeAt(v1), { 磨坊: PRESENT.threat.foeHere })
  assert.match(arch(v1)[0], /苏妲己眼下不在长街上/)
  assert.doesNotMatch(arch(v0).join('') + arch(v1).join(''), /亲自堵在那里|她站住了|立在牌坊正下方/)
  // 已脱险：她人还记在原来的区域里，但不算在场，读到的是街口空了
  const gone = { ...v0, field: { ...v0.field, foe: { ...v0.field.foe, mode: 'withdraw' } } }
  assert.deepEqual(T.foeAt(gone), {})
  assert.match(arch(gone)[0], /牌坊底下眼下没有人/)
  assert.deepEqual(T.foeAt(view('v7:sudaji', 2, null)), {}, '没有战场：不带')
  // 区域名不和物件、出口重名，状态名来自配置
  for (const sc of Object.values(SCENES)) if (sc.world) for (const w of [sc.world, ...sc.stages.map((s) => s.world).filter(Boolean)]) {
    const names = [...Object.values(w.objects || {}), ...Object.values(w.exits || {})].map((o) => o.name)
    for (const z of Object.values(w.zones)) assert.ok(!names.includes(z.name), z.name)
  }
  assert.doesNotMatch(readFileSync(`${ROOT}/src/slice/threat.js`, 'utf8') + readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), /对方在此|长街|磨坊/, '状态名与区域名都不写进代码')
})

// —— 第四轮复核返修 ——
// 「玩家最终实际读到」的查看文本矩阵：三个危机幕 × 真实结算走到的各状态 × 各神情 × 苏妲己各部位、环境、各热区 × 各层与封顶提示。
// 上下文照 shell.js 的 inspCtx／inspVars 拼（神情过危机态映射、态度档位用 tierFor、{field} 用实际战场汇总），读的是解析后的最终文字，
// 没有专属覆盖而回落到别处的文案也在里面。设 SLICE_INSPECT_MATRIX=文件路径 可把整张矩阵写出来通读。
const HERO_NAME = '程宗扬'
const ACTS = [['内院', 'v7:sudaji', 0], ['湖畔', 'v7:sudaji', 1], ['长街', 'v7:mill', 0]]
const start = (id, i) => (i === 1 ? lake() : battle(id))
const strike = (b) => { b.turn('我全力重击', 'combat', [eff('damage', 'su_daji', 'heavy'), eff('tactic', 'su_daji', 'withdraw')], 'great'); return b }
const act1 = (b, input, kind, effects, tier) => { b.turn(input, kind, effects, tier); return b }
// 每条：[名称, 期望危机态, 怎样走到]。走不到的（那一幕没有这条路）返回 null
const ROUTES = [
  ['追击·开场', 'chase', (b) => b],
  ['交战·转守', 'fight', (b) => act1(b, '我抢先出手，逼她回防', 'combat', [eff('tactic', 'su_daji', 'guard')])],
  ...['目盲', '受制', '迟疑'].map((tag) => [`被牵制·${tag}`, 'held', (b) => act1(b, '我出手牵制她', 'combat', [eff('status', 'su_daji', tag, 2)])]),
  ['被牵制·目盲·次回合', 'held', (b, i) => i === 1 ? null : act1(act1(b, '我出手牵制她', 'combat', [eff('status', 'su_daji', '目盲', 2)]), '我退后一步', 'maneuver', [])],
  ['被牵制·目盲·她受惊', 'held', (b) => act1(b, '我出手牵制她', 'combat', [eff('status', 'su_daji', '目盲', 2)]), 'surprised'],
  ...[['灯笼已毁', '廊下灯笼', 'destroyed'], ['石凳已用', '石凳', 'used'], ['石凳挪到院门', '石凳', 'moved:院门'], ['灯笼挪到院门', '廊下灯笼', 'moved:院门']].map(([n, o, val]) =>
    [`追击·${n}`, 'chase', (b, i, id) => (id === 'v7:sudaji' && i === 0 ? act1(act1(b, '我退到院中', 'maneuver', [eff('move', '程宗扬', '院中')]), '我动那件东西', 'maneuver', [eff('object', o, val)]) : null)]),
  ...[['灯笼已用', '檐下灯笼', 'used'], ['灯笼已毁', '檐下灯笼', 'destroyed'], ['面粉已毁', '面粉麻袋', 'destroyed'], ['灯笼挪进磨坊', '檐下灯笼', 'moved:磨坊']].map(([n, o, val]) =>
    [`追击·${n}`, 'chase', (b, i, id) => (id === 'v7:mill' ? act1(b, '我动那件东西', 'maneuver', [eff('object', o, val)]) : null)]),
  ['追击·小舟已用', 'chase', (b, i) => (i === 1 ? act1(b, '我解开小舟推出去', 'maneuver', [eff('object', '系在栈桥的小舟', 'used')]) : null)],
  ['追击·吸尽死气破护体', 'chase', (b, i, id) => (id === 'v7:mill' ? act1(act1(b, '我吸尽此地死气', 'maneuver', [eff('qi_absorb', '程宗扬', 'all')]), '我一刀破她护体', 'combat', [eff('damage', 'su_daji', 'heavy')], 'great') : null)],
  ['暂时甩开', 'lull', (b) => act1(b, '我藏身暗处，甩开她', 'maneuver', [eff('tactic', 'su_daji', 'search')])],
  ['对方退走·重击', 'clear', (b) => strike(b)],
  ['对方退走·援军到', 'clear', (b, i) => (i === 1 ? act1(act1(b, '我举刀虚晃', 'combat', [eff('tactic', 'su_daji', 'hesitate')]), '我抢攻', 'combat', []) : null)],
  ['自己脱出·封门', 'clear', (b, i, id) => (id === 'v7:sudaji' && i === 0 ? act1(act1(b, '我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')]), '我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'), eff('tactic', 'su_daji', 'search'), eff('escape', '程宗扬', '')]) : null)],
  ['追击·换了区域', 'chase', (b, i, id) => (id === 'v7:mill' ? act1(b, '我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊')]) : null)],
  ['追击·同区挨打', 'chase', (b, i, id) => (id === 'v7:mill' ? act1(act1(b, '我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊')]), '我近身挥刀', 'combat', [eff('strike', '程宗扬', 'riposte')], 'fail') : null)],
  ['被牵制·目盲·分处两区', 'held', (b, i, id) => (id === 'v7:mill' ? act1(act1(b, '我扬起面粉迷她的眼', 'combat', [eff('status', 'su_daji', '目盲', 2)]), '我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊')]) : null)],
]
function matrix() {
  const rows = []
  for (const [actName, id, i] of ACTS) {
    const { I, D } = stageKit(id, i), art = D.ART[id]
    for (const [route, want, go, exprOnly] of ROUTES) {
      const b = go(start(id, i), i, id)
      if (!b) continue
      const v0 = b.view()
      for (const expr of exprOnly ? [exprOnly] : PRESENT.exprs) {
        const v = { ...v0, expr }
        const show = T.showFor(v, art), state = (show.state || {}).id || ''
        if (state !== want) { rows.push({ actName, route, expr, state, want, unreached: true }); continue }
        const c = { scene: id, stage: i, clock: v.clock, expr: show.expr, tier: T.tierFor(show.state, I.tierFor(v)), npc: v.npc.id, threat: state,
          things: { ...T.foeAt(v), ...Object.fromEntries([...v.field.objects, ...v.field.exits].map((o) => [o.name, o.state])) } }
        const vars = { field: T.fieldText(v, HERO_NAME) }
        const targets = [...['head', 'hands', 'neck', 'attire', 'figure'].map((z) => [`苏妲己·${z}`, { ...char('su_daji', z), fig: { lead: show.lead } }]),
          ['环境', BG], ...I.sceneCfg(id, i, c.clock, c.threat, c.things).hotspots.map((h) => [`热区·${h.name}`, { key: `scene:${h.id}`, kind: 'hot', id: h.id, label: h.name }])]
        for (const [target, t] of targets) {
          const L = I.layersFor(t, c, vars)
          rows.push({ actName, route, expr, shown: show.expr, tier: c.tier, state, target, v, foe: v.field.foe, texts: [...L.layers, L.cap], react: L.layers.map((_, n) => I.reactFor(t, n + 1, c)).join(',') })
        }
      }
    }
  }
  return rows
}
const MATRIX = matrix()
if (process.env.SLICE_INSPECT_MATRIX) {
  // 相同的一组文字合并成一块，块头列出在哪些幕、哪些路径、哪些神情下读到
  const blocks = new Map()
  for (const r of MATRIX.filter((r) => !r.unreached)) {
    const k = `${r.target}\n${r.texts.join('\n')}`
    if (!blocks.has(k)) blocks.set(k, { r, at: new Set() })
    blocks.get(k).at.add(`${r.state}｜${r.actName}｜${r.route}｜${r.foe.status.join('') || '-'}｜${r.foe.guard}｜态度${r.tier}｜神情${r.expr}→${r.shown}${r.react.replace(/,/g, '') ? `｜反应${r.react}` : ''}`)
  }
  const out = [`共 ${MATRIX.length} 格，合并后 ${blocks.size} 块`, ...MATRIX.filter((r) => r.unreached).map((r) => `走不到：${r.actName}｜${r.route}｜神情${r.expr}（实际 ${r.state || '无'}，期望 ${r.want}）`)]
  for (const { r, at } of blocks.values()) out.push('', `## ${r.target}`, ...[...at].map((x) => `  @ ${x}`), ...r.texts.map((x, n) => `  ${n === r.texts.length - 1 ? '封顶' : n + 1}. ${x}`))
  const { writeFileSync } = await import('node:fs')
  writeFileSync(process.env.SLICE_INSPECT_MATRIX, out.join('\n') + '\n')
}

const rowsOf = (pred) => MATRIX.filter((r) => !r.unreached && pred(r))
const each = (rows, re, why) => { for (const r of rows) for (const line of r.texts) assert.doesNotMatch(line, re, `${why}｜${r.actName}｜${r.route}｜神情${r.expr}｜${r.target}`) }
// 写她看得见你、目光或指尖对着你、你在她视线里
const SEES = /盯着你|盯死了你|钉在你身上|看着你|察觉了你的目光|接住你的目光|眼睛.{0,10}(跟着你|咬着你|离开你)|目光在你身上|从你身上挪开|对视|眼波|睨|瞥|眼皮底下|对着你|朝你/
// 由区域推出的距离、位置与视野；物件的固定位置；随数值变的护体与死气
const PRESUMED = /不在跟前|眼皮底下|离你还是那么远|几十步|你就出不去|横在院子当中|系在檐钩上的，一扯|都点着|堵在街口|护体真气|贴着地面流|浓得化不开|堆的可都是面粉|脚步反倒慢了/

test('最终文本矩阵：三个危机幕都走到了追击、交战、目盲、受制、迟疑、甩开、退走，内院另有自己脱出；没有走不到的格子', () => {
  assert.deepEqual(MATRIX.filter((r) => r.unreached).map((r) => `${r.actName}｜${r.route}｜${r.expr}`), [])
  for (const [actName] of ACTS) {
    const routes = new Set(rowsOf((r) => r.actName === actName).map((r) => r.route))
    for (const need of ['追击·开场', '交战·转守', '被牵制·目盲', '被牵制·受制', '被牵制·迟疑', '被牵制·目盲·她受惊', '暂时甩开', '对方退走·重击']) assert.ok(routes.has(need), `${actName} ${need}`)
    for (const target of ['苏妲己·head', '苏妲己·hands', '苏妲己·neck', '苏妲己·attire', '苏妲己·figure', '环境'])
      for (const expr of PRESENT.exprs) assert.ok(rowsOf((r) => r.actName === actName && r.route === '追击·开场' && r.target === target && r.expr === expr).length === 1, `${actName} ${target} ${expr}`)
  }
  assert.ok(rowsOf((r) => r.route === '自己脱出·封门').length && rowsOf((r) => r.route === '对方退走·援军到').length)
  assert.deepEqual([...new Set(rowsOf((r) => r.target.startsWith('热区')).map((r) => r.target))].sort(), ['热区·廊下灯笼', '热区·檐下灯笼', '热区·石凳', '热区·小舟', '热区·街口', '热区·院门'].sort())
  for (const r of rowsOf(() => true)) for (const line of r.texts) assert.ok(line && !/[{}]|undefined|null/.test(line), `${r.actName}｜${r.route}｜${r.target}：没有空行、没有没展开的占位符`)
})

test('最终文本矩阵：被牵制（目盲、受制、迟疑）读到的每一层和封顶提示，都不写她看得见你；没有专属覆盖的回落路径一并在内', () => {
  const held = rowsOf((r) => r.state === 'held')
  assert.ok(held.length > 200, `被牵制共 ${held.length} 格`)
  each(held, SEES, '被牵制')
  each(held, /像是全不设防|眉眼含着三分笑|看够了没有|我数到三|好看么/, '被牵制不回平日文案')
  for (const r of held.filter((r) => r.target === '苏妲己·neck')) assert.equal(r.react.replace(/,/g, ''), '', '被牵制：查看颈肩不换反应神情')
  // 通用人形同样补齐：目盲时不回落到「察觉了你的目光」
  const people = { foe: { name: '刀手', she: '他', role: '', brief: '' } }
  const I = createInspect({ PEOPLE: people, CAST: { x: { env: { label: '四周', text: [''] }, who: [{ id: 'foe', main: true, look: '刀手提刀立在巷口。' }] } }, INTRO: {} }, { inspect: { ...catalog.inspect, chars: {}, scenes: {} } })
  for (const zone of ['head', 'hands', 'neck', 'attire', 'figure']) for (const tier of catalog.inspect.tiers) {
    const c = { scene: 'x', stage: 0, clock: '第1日·午', expr: 'angry', tier, npc: 'foe', threat: 'held' }, L = I.layersFor(char('foe', zone), c, {})
    for (const line of [...L.layers, L.cap]) assert.doesNotMatch(line, /察觉了你的目光|抬眼看|迎着你的目光|失礼|扫了你一眼|没有多余的动作/, `通用 ${zone} ${tier}：${line.slice(0, 16)}`)
    assert.equal(I.reactFor(char('foe', zone), 1, c), '')
  }
})

test('目盲两回合（真实结算）：点头面、颈肩一路看到封顶，默认转怒容与惊讶两条路都不写她看着你；状态过了才回到平日的逼视', () => {
  for (const [id, i] of [['v7:sudaji', 0], ['v7:mill', 0]]) {
    const { I, D } = stageKit(id, i), art = D.ART[id], b = battle(id)
    const t1 = b.turn('我扬手迷她的眼', 'combat', [eff('status', 'su_daji', '目盲', 2)])
    assert.deepEqual(t1.v.field.foe.status, ['目盲'])
    const t2 = b.turn('我退后一步', 'maneuver', [])
    assert.deepEqual([t2.v.field.foe.status, T.showFor(t2.v, art).state.label], [['目盲'], '暂被牵制'], '第二回合仍目盲')
    for (const v of [t1.v, t2.v, { ...t1.v, expr: 'surprised' }, { ...t2.v, expr: 'neutral' }]) {
      const show = T.showFor(v, art), c = { ...ctx(v), expr: show.expr, tier: T.tierFor(show.state, I.tierFor(v)) }
      for (const zone of ['head', 'neck']) {
        const t = char('su_daji', zone), seen = {}, read = []
        for (let k = 0; k < 8; k++) { const r = I.look(seen, t, c, {}); read.push(r.text); if (r.capped) break }
        assert.ok(read.length >= 4, `${id} ${zone}：${read.length} 层连封顶`)
        for (const line of read) assert.doesNotMatch(line, SEES, `${id} ${zone} 神情${v.expr}→${show.expr}：${line.slice(0, 20)}`)
        assert.match(read.join(''), zone === 'head' ? /像是在听/ : /肩颈却没有松/)
        assert.match(read.join(''), zone === 'head' ? /耳珰/ : /金项圈.*金链/, '细节还在')
      }
      assert.match(I.layersFor(char('su_daji', 'head'), c, {}).layers[0], show.expr === 'surprised' ? /朱唇微张/ : /眉头拧起/, '文字跟着画面上的神情')
    }
    b.turn('我再退一步', 'maneuver', [])
    const v3 = b.view()
    assert.deepEqual([v3.field.foe.status, T.showFor(v3, art).state.id], [[], 'chase'])
    assert.match(I.layersFor(char('su_daji', 'neck'), ctx(v3), {}).layers[0], /一瞬不瞬地钉在你身上/, '目盲过了：照旧')
  }
})

test('对方退走（真实结算）：背景续看实际展开的名单里没有她；自己封门脱出时她仍在院中', () => {
  const second = (id, i, v) => {
    const { I } = stageKit(id, i), seen = {}, c = ctx(v), vars = { field: T.fieldText(v, HERO_NAME) }
    return [1, 2].map(() => I.look(seen, BG, c, vars).text)
  }
  const HERE = /（[^）]*苏妲己[^）]*在这里）/
  // 湖畔：第二手援军到场
  const lk = lake()
  lk.turn('我举刀虚晃', 'combat', [eff('tactic', 'su_daji', 'hesitate')])
  const lv = lk.turn('我抢攻', 'combat', []).v
  assert.deepEqual([lv.stage.done, lv.field.foe.mode], [true, 'withdraw'])
  assert.ok(lv.field.zones.some((z) => z.here.includes('苏妲己')), '裁判那边仍记着她最后的位置')
  const lt = second('v7:sudaji', 1, lv)
  assert.match(lt[0], /苏妲己已经退走/)
  assert.match(lt[1], /湖岸（你在这里）/)
  assert.doesNotMatch(lt.join(''), HERE)
  // 长街：连续重击到她退走
  const mv = strike(battle('v7:mill')).view()
  assert.deepEqual([mv.stage.done, mv.field.foe.mode, mv.field.foe.tactic], [true, 'withdraw', '已退走'])
  const mt = second('v7:mill', 0, mv)
  assert.match(mt[0], /已经退走了/)
  assert.match(mt[1], /长街（你在这里）；磨坊。.*这条街，总算空了出来/)
  assert.doesNotMatch(mt.join(''), HERE)
  assert.deepEqual(T.foeAt(mv), {}, '退走：不算在任何一处')
  // 内院：封门脱出，收场但她没走
  const b = battle('v7:sudaji')
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门'), eff('move', 'su_daji', '院中')])
  const yv = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'), eff('tactic', 'su_daji', 'search'), eff('escape', '程宗扬', '')]).v
  assert.deepEqual([yv.stage.done, yv.field.foe.mode, T.gone(yv)], [true, 'search', false])
  const yt = second('v7:sudaji', 0, yv)
  assert.match(yt[1], /院中（苏妲己在这里）；院门；门外巷（你在这里）。院门门扇封死。/)
  assert.deepEqual(T.foeAt(yv), { 院中: PRESENT.threat.foeHere }, '没走：仍在原处')
  // 内院她自己退走：名单里同样没有她，院门读到收场后的文案
  const wv = strike(battle('v7:sudaji')).view()
  assert.equal(T.gone(wv), true)
  assert.doesNotMatch(second('v7:sudaji', 0, wv).join(''), HERE)
  // 机制是通用的：凡读 fieldFor／fieldText 的地方都不带已退走的人；整张矩阵里退走各格没有一处把她列为在场
  const gone = rowsOf((r) => T.gone(r.v))
  assert.ok(gone.length > 100)
  each(gone, /（[^）]*苏妲己[^）]*在这里）|就在这条长街上|眼下不在长街上/, '退走后不列为在场')
  assert.equal(T.fieldFor(view('v7:sudaji', 2, null)), null, '没有战场：不带')
  assert.doesNotMatch(readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), /z\.here|\.zones/, '界面不自己拼在场名单')
})

test('长街街口（真实结算）：同区、分区、目盲、退走时的续看，只交代她在不在长街，不推断距离和她看不看得见', () => {
  const { I } = stageKit('v7:mill', 0), ARCH = { key: 'scene:arch', kind: 'hot', id: 'arch', label: '街口' }
  const all = (v) => { const L = I.layersFor(ARCH, ctx(v), {}); return [...L.layers, L.cap] }
  const NEAR = /不在跟前|眼皮底下|在她眼前|你就出不去|护体/
  // 两人都进了磨坊，近身挥刀失败，挨了反击
  const b = battle('v7:mill')
  b.turn('我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊'), eff('move', 'su_daji', '磨坊')])
  const hp = b.view().hero.hp, hit = b.turn('我近身挥刀', 'combat', [eff('strike', '程宗扬', 'riposte')], 'fail')
  assert.ok(hit.v.hero.hp < hp, '同在磨坊，挨了反击')
  assert.deepEqual(hit.v.field.zones.find((z) => z.name === '磨坊').here, ['程宗扬', '苏妲己'])
  const same = all(hit.v)
  assert.match(same[0], /苏妲己眼下不在长街上。$/)
  assert.match(same[1], /她虽不在牌坊底下，却没有罢手/)
  for (const line of same) assert.doesNotMatch(line, NEAR)
  // 她目盲留在长街，你进了磨坊：分处两区
  const b2 = battle('v7:mill')
  b2.turn('我扬起面粉迷她的眼', 'combat', [eff('status', 'su_daji', '目盲', 2)])
  const apart = b2.turn('我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊')]).v
  assert.deepEqual([apart.field.zones.find((z) => z.name === '长街').here, apart.field.foe.status], [['苏妲己'], ['目盲']])
  const blind = all(apart)
  assert.match(blind[0], /苏妲己眼下就在这条长街上。$/)
  for (const line of blind) assert.doesNotMatch(line, new RegExp(`${NEAR.source}|${SEES.source}`))
  // 退走
  const goneText = all(strike(battle('v7:mill')).view())
  assert.match(goneText[0], /牌坊底下眼下没有人/)
  assert.doesNotMatch(goneText.join(''), /苏妲己|她/)
})

test('最终文本矩阵：各态读到的文字不与那一态矛盾，也不依赖不确定的历史、距离、物件原位和护体死气余量', () => {
  const all = rowsOf(() => true)
  each(all, HISTORY, '历史断言')
  each(all, PRESUMED, '推断出来的距离、位置、数值')
  each(rowsOf((r) => r.state === 'lull'), /察觉了你的目光|盯着你|盯死了你|钉在你身上|看够了没有|我数到三/, '甩开：她没在看你')
  each(rowsOf((r) => r.state === 'clear'), /整个人都朝你这边压着|指尖已经转过来对着你|察觉了你的目光|我数到三|冲着你的命来|一路追到了这里|正在赶来/, '脱险：不回追击文案')
  each(rowsOf((r) => r.state === 'clear' || r.state === 'lull').filter((r) => r.target.startsWith('苏妲己')), DAILY, '甩开与脱险不回平日近看')
  // 危机里查看颈肩不走亲近档：配置里追击、交战、被牵制三态的档位定为 cold
  each(rowsOf((r) => ['chase', 'fight', 'held'].includes(r.state) && r.target === '苏妲己·neck'), /没有蓄劲|胆子再大些|是我许你看的|好看么/, '危机里不读亲近档')
  assert.deepEqual(['chase', 'fight', 'held', 'lull', 'clear'].map((k) => T.tierFor(PRESENT.threat.states[k], 'warm')), ['cold', 'cold', 'cold', 'warm', 'warm'])
  assert.equal(T.tierFor(null, 'warm'), 'warm', '非危机拍照旧')
  // 物件挪动、用掉、毁掉之后，热区与汇总各说各的现状
  const moved = rowsOf((r) => r.route === '追击·石凳挪到院门' && r.expr === 'neutral')
  assert.match(moved.find((r) => r.target === '环境').texts[1], /院门的石凳/)
  assert.doesNotMatch(moved.find((r) => r.target === '热区·石凳').texts.join(''), /此刻|眼下.*当中/)
  const dry = rowsOf((r) => r.route === '追击·吸尽死气破护体' && r.expr === 'neutral')
  assert.equal(dry[0].foe.guard, '护体已破')
  assert.match(dry.find((r) => r.target === '环境').texts[1], /此地死气全无/)
  each(dry, /死气.{0,12}(流|浓|最多)|伤不到她/, '死气吸尽、护体已破')
  assert.match(T.fieldText(lake().view(), HERO_NAME), /手边可用的：系在栈桥的小舟。/, '名字里带着所在之处的物件不重复一遍')
})

// —— 第五轮复核返修 ——
// 平日闲谈的写法：预设玩家刚说过话、她有兴致往下听、不设防
const CHAT = /被逗乐|兴致好的时候|多说两句|接着往下说|舍不得让这点乐子断|像是全不设防|看不出杀意|由着你看|胆子再大些|没有动手的打算/
// 照界面的拼法（shell.js 的 inspCtx）从视图取查看上下文：神情用视图里结算出来的那一个，不另外替换
const liveCtx = (I, D, v) => {
  const show = T.showFor(v, D.ART[v.scene])
  return { show, c: { ...ctx(v), expr: show.expr, tier: T.tierFor(show.state, I.tierFor(v)) } }
}
// 一路点到封顶：返回各层和封顶提示
const readAll = (I, t, c, vars = { field: '' }) => {
  const seen = {}, out = []
  for (let k = 0; k < 9; k++) { const r = I.look(seen, t, c, vars); out.push(r.text); if (r.capped) break }
  return out
}

test('追击、交战里她笑着（真实结算，不替换视图神情）：头面读到带威胁、带戒备的笑，不回平日闲谈', () => {
  const { I, D } = stageKit('v7:sudaji', 0), HEAD = char('su_daji', 'head')
  const say = (text) => ({ l_expr: 'happy', b_acts: [{ i_outcome: 'done', a_text: text, b_type: 'say', c_ref: '' }] })
  const daily = stageKit('v7:sudaji', 2).I.layersFor(HEAD, { ...ctx(view('v7:sudaji', 2, null)), expr: 'happy' }, {}).layers
  assert.match(daily.join(''), /兴致好的时候，她肯多说两句.*像在等你接着往下说/, '对照：战后隔帘说话那一幕，平日的笑脸文案照旧')
  const cases = []
  // 一、只有动作，直接逼她转守，裁判指定高兴／沉醉
  for (const l_expr of ['happy', 'bliss']) {
    const r = battle('v7:sudaji').turn('我虚晃一刀逼她收招', 'combat', [eff('tactic', 'su_daji', 'guard')], 'great', { l_expr })
    assert.ok(r.result.lines.includes('苏妲己转攻为守。'), r.result.lines.join(''))
    cases.push([`转守·裁判给 ${l_expr}`, r.v, 'guard', l_expr, 'fight'])
  }
  // 二、开口问话的意愿检定做成，裁判指定高兴和反击，同一回合她照旧出手
  const ASK = '夫人可敢告诉我，你为何非取我性命不可？'
  const b2 = battle('v7:sudaji'), hp = b2.view().hero.hp
  const r2 = b2.turn(ASK, 'will', [eff('strike', '程宗扬', 'expose')], 'great', say(ASK))
  assert.ok(r2.v.hero.hp < hp, `这一回合仍挨了打：${hp} → ${r2.v.hero.hp}`)
  cases.push(['追击·问话做成·指定神情', r2.v, 'pursue', 'happy', 'chase'])
  // 三、先逼她转守，再问话
  const b3 = battle('v7:sudaji')
  b3.turn('我抢先出手，逼她回防', 'combat', [eff('tactic', 'su_daji', 'guard')], 'great')
  cases.push(['转守后问话·省略神情', b3.turn(ASK, 'will', [], 'great', say(ASK)).v, 'guard', 'happy', 'fight'])
  for (const [name, v, mode, expr, state] of cases) {
    assert.deepEqual([v.field.foe.mode, v.expr], [mode, expr], `${name}：视图里的战术与神情来自结算`)
    const { show, c } = liveCtx(I, D, v)
    assert.deepEqual([show.state.id, show.expr, c.threat], [state, expr, state], `${name}：画面上照旧是笑脸`)
    const read = readAll(I, HEAD, c)
    assert.equal(read.length, 5, `${name}：四层连封顶`)
    for (const line of read) assert.doesNotMatch(line, CHAT, `${name}：${line.slice(0, 16)}`)
    assert.notDeepEqual(read.slice(0, 4), daily, `${name}：不是平日那一套`)
    assert.match(read[0], state === 'chase' ? /^苏妲己在笑。.*一瞬不瞬地咬着你/ : /那笑却只浮在面上.*守着你的肩和手/, `${name} 首层`)
    assert.match(read[1], state === 'chase' ? /她笑着，也一样下得去手/ : /是在笑，也是在防/, `${name} 续看`)
    assert.match(read[3], state === 'chase' ? /没有打算放过你/ : /这一笑是饵/, `${name} 末层`)
    assert.match(read.join(''), /簪花.*流苏/, '头面的细节还在')
    assert.match(read[4], /^你又打量了苏妲己一回/, `${name} 封顶`)
  }
  // 对照：怒容、惊讶在追击与交战里照旧
  for (const mode of ['pursue', 'guard']) {
    const at = (expr) => I.layersFor(HEAD, { ...ctx(view('v7:sudaji', 0, mode)), expr }, {}).layers
    assert.match(at('angry')[0], /眉头拧起.*只剩冷意/)
    assert.match(at('surprised')[0], /眼睛睁圆了，朱唇微张，像是没料准你/)
    assert.deepEqual(at('bliss'), at('happy'), '沉醉没有单独的图：读笑脸那一套')
    assert.notDeepEqual(at('happy'), at('angry'))
  }
  // 被牵制时笑着：同样不回平日的笑，也不写她看着你（那一态可能是目盲）
  const held = battle('v7:sudaji').turn('我扬手迷她的眼', 'combat', [eff('status', 'su_daji', '目盲', 2)], 'great', { l_expr: 'happy' }).v
  assert.deepEqual([held.field.foe.status, held.expr], [['目盲'], 'happy'])
  const hr = readAll(I, HEAD, liveCtx(I, D, held).c)
  assert.match(hr[0], /被绊住了，没有逼上来，唇角却还挂着笑/)
  for (const line of hr) assert.doesNotMatch(line, new RegExp(`${CHAT.source}|${SEES.source}`), line.slice(0, 16))
  // 搜寻、脱险各有一套不分神情的文案，照旧
  for (const mode of ['search', 'withdraw']) for (const expr of ['happy', 'bliss'])
    assert.deepEqual(I.layersFor(HEAD, { ...ctx(view('v7:sudaji', 0, mode)), expr }, {}).layers, I.layersFor(HEAD, ctx(view('v7:sudaji', 0, mode)), {}).layers)
})

test('危机态按神情合并正文：那一态只写要换的神情，没写的神情沿用原有那一套；整段数组照旧整套替换', () => {
  const { I } = stageKit('v7:sudaji', 0), own = readJson('mod-kit/slice8095/inspect.json').chars.su_daji.head
  for (const state of ['chase', 'fight']) assert.deepEqual(Object.keys(own.threat[state].text), ['happy'], `${state} 只补笑脸`)
  const c = (mode, expr) => ({ ...ctx(view('v7:sudaji', 0, mode)), expr })
  assert.deepEqual(I.layersFor(char('su_daji', 'head'), c('pursue', 'angry'), {}).layers, own.text.angry)
  assert.deepEqual(I.layersFor(char('su_daji', 'head'), c('pursue', 'happy'), {}).layers, own.threat.chase.text.happy)
  assert.deepEqual(I.layersFor(char('su_daji', 'head'), c('search', 'happy'), {}).layers, own.threat.lull.text, '数组：整套替换')
  // 这一态的正文换了一套：已看层数与平日分开记
  assert.notEqual(I.seenKey(char('su_daji', 'head'), c('pursue', 'happy')), I.seenKey(char('su_daji', 'head'), { ...c('pursue', 'happy'), threat: '' }))
})

test('已看层数与正文共用神情选择：那一态没换的神情跨追击、交战接着看；那一态换了的笑脸各自从首层看起', () => {
  const { I, D } = stageKit('v7:sudaji', 0), HEAD = char('su_daji', 'head'), own = readJson('mod-kit/slice8095/inspect.json').chars.su_daji.head
  const c = (mode, expr) => ({ ...ctx(view('v7:sudaji', 0, mode)), expr })
  const CAP = /^你又打量了苏妲己一回/
  // 怒容、惊讶：追击、交战都读原文，同一份已看记录接着往下，读完封顶
  for (const expr of ['angry', 'surprised']) {
    const seen = {}, got = ['pursue', 'guard', 'pursue', 'guard', 'guard', 'pursue'].map((m) => I.look(seen, HEAD, c(m, expr), {}))
    assert.deepEqual(got.slice(0, 4).map((r) => r.text), own.text[expr], `${expr}：追击转守、再转回，一层一层接着看`)
    assert.deepEqual(got.map((r) => r.n), [1, 2, 3, 4, 5, 5], `${expr} 层数`)
    for (const r of got.slice(4)) assert.ok(r.capped && CAP.test(r.text), `${expr}：读完后两态都是封顶`)
    assert.equal(I.seenKey(HEAD, c('pursue', expr)), I.seenKey(HEAD, { ...c('pursue', expr), threat: '' }), `${expr}：与没有危机态时是同一份记录`)
  }
  // 笑脸：追击、交战各有一套，各自从首层看起，互不相扰；沉醉回落到笑脸，与笑脸同一份记录
  const seen = {}
  for (let k = 0; k < 5; k++) I.look(seen, HEAD, c('pursue', 'angry'), {})
  assert.ok(I.look(seen, HEAD, c('pursue', 'angry'), {}).capped, '追击怒容已读满')
  const smile = [c('pursue', 'happy'), c('pursue', 'bliss'), c('guard', 'bliss'), c('pursue', 'happy'), c('guard', 'happy')].map((x) => I.look(seen, HEAD, x, {}))
  assert.deepEqual(smile.map((r) => r.n), [1, 2, 1, 3, 2], '同一战术下怒容读满后换成笑脸：从首层看起，不直接封顶')
  assert.deepEqual(smile.map((r) => r.text), [0, 1, 0, 2, 1].map((i, k) => own.threat[k === 2 || k === 4 ? 'fight' : 'chase'].text.happy[i]))
  assert.ok(I.look(seen, HEAD, c('guard', 'angry'), {}).capped, '换回怒容：原文早已读满，仍是封顶')
  for (const m of ['pursue', 'guard']) {
    for (let k = 0; k < 4; k++) I.look(seen, HEAD, c(m, 'happy'), {})
    const r = I.look(seen, HEAD, c(m, 'bliss'), {})
    assert.ok(r.capped && CAP.test(r.text), `${m} 笑脸读完封顶`)
  }
  // 整套数组替换（搜寻、脱险）照旧按态分开计，不带神情；没有危机态的幕，键照旧不分神情
  const key = (mode, expr, over = {}) => I.seenKey(HEAD, { ...c(mode, expr), ...over })
  for (const [mode, state] of [['search', 'lull'], ['withdraw', 'clear']]) {
    assert.ok(key(mode, 'happy').endsWith(`|${state}`), `${mode}：${key(mode, 'happy')}`)
    assert.equal(key(mode, 'happy'), key(mode, 'angry'))
  }
  const daily = (expr) => stageKit('v7:sudaji', 2).I.seenKey(HEAD, { ...ctx(view('v7:sudaji', 2, null)), expr })
  assert.equal(daily('happy'), daily('angry'))
  assert.ok(daily('happy').endsWith('|char:su_daji:head'), daily('happy'))
  // 真实结算复现：追击里读到第一层，逼她转守（裁判省略神情，头像仍是怒容），同一幕同一时钟再看是第二层；读满后再转回也是封顶
  for (const first of [1, 4]) {
    const b = battle('v7:sudaji'), seen2 = {}, at = (v) => liveCtx(I, D, v).c
    const before = at(b.view())
    assert.deepEqual([before.threat, before.expr], ['chase', 'angry'])
    for (let k = 0; k < first; k++) I.look(seen2, HEAD, before, {})
    const r = b.turn('我虚晃一刀逼她收招', 'combat', [eff('tactic', 'su_daji', 'guard')], 'great')
    const after = at(r.v)
    assert.deepEqual([after.threat, after.expr, after.clock], ['fight', 'angry', before.clock], '转守后仍是怒容，时钟没动')
    const next = I.look(seen2, HEAD, after, {})
    if (first === 1) assert.deepEqual([next.n, next.text], [2, own.text.angry[1]], '读过一层：转守后接第二层')
    else assert.ok(next.capped && CAP.test(next.text), '读满四层：转守后是封顶提示，不从头重读')
  }
})

test('底栏「在场」不列已退走的对方；被隔在后头没走的照列', () => {
  const shell = readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8')
  assert.match(shell, /const here = v\s*\? castNow\(v\)\s*\.who\.filter\(\(w\) => !\(w\.id === v\.npc\.id && T\.gone\(v\)\)\)/)
  assert.match(shell, /here\s*\? `<span class="who-here">在场　\$\{esc\(here\)\}<\/span>`/)
  assert.equal(T.gone(view('v7:sudaji', 0, 'withdraw')), true, '退走')
  assert.equal(T.gone(view('v7:sudaji', 0, 'pursue', { stage: { index: 0, done: true } })), false, '本幕收束但她没走（封门隔在院内）')
})

test('最终文本矩阵与全体在场人物：追击、交战、被牵制里各部位、各神情都读不到平日闲谈；笑脸不回落到平日那一套', () => {
  const crisis = rowsOf((r) => ['chase', 'fight', 'held'].includes(r.state) && r.target.startsWith('苏妲己'))
  assert.ok(crisis.length > 500, `共 ${crisis.length} 格`)
  each(crisis, CHAT, '危机里不读闲谈')
  // 通用检查，不认场名：凡有战场的幕，名单上的每个人、每个部位、每一态，笑脸与沉醉读到的都不是平日那一套
  let n = 0
  for (const [id, sc] of Object.entries(SCENES)) sc.stages.forEach((st, i) => {
    if (!(sc.world || st.world) || st.social) return
    // 平日对照取平常、亲近两档（颈肩按档分文案）；危机里的档位照界面的算法：那一态定了档位用它，没定的按最亲近的算
    const { I, dyn } = stageKit(id, i), base = { scene: id, stage: i, clock: clock(id, i) }
    for (const w of dyn.cast.who) for (const zone of ['head', 'hands', 'neck', 'attire', 'figure']) for (const expr of ['happy', 'bliss']) {
      const daily = ['plain', 'warm'].map((tier) => I.layersFor(char(w.id, zone), { ...base, npc: w.id, expr, tier, threat: '' }, {}).layers)
      for (const [state, def] of Object.entries(PRESENT.threat.states)) {
        const L = I.layersFor(char(w.id, zone), { ...base, npc: w.id, expr, tier: T.tierFor(def, 'warm'), threat: state }, {})
        for (const d of daily) assert.notDeepEqual(L.layers, d, `${id}#${i} ${w.id} ${zone} ${state} ${expr}：回落到了平日文案`)
        for (const line of [...L.layers, L.cap]) assert.doesNotMatch(line, CHAT, `${id}#${i} ${w.id} ${zone} ${state} ${expr}`)
        n++
      }
    }
  })
  assert.ok(n >= 150, `查了 ${n} 格`)
  // 通用人形（没有专属文案的人）同查
  const people = { foe: { name: '刀手', she: '他', role: '', brief: '' } }
  const G = createInspect({ PEOPLE: people, CAST: { x: { env: { label: '四周', text: [''] }, who: [{ id: 'foe', main: true, look: '刀手提刀立在巷口。' }] } }, INTRO: {} }, { inspect: { ...catalog.inspect, chars: {}, scenes: {} } })
  for (const zone of ['head', 'hands', 'neck', 'attire', 'figure']) for (const expr of PRESENT.exprs) for (const tier of catalog.inspect.tiers) {
    const base = { scene: 'x', stage: 0, clock: '第1日·午', expr, tier, npc: 'foe' }, daily = G.layersFor(char('foe', zone), { ...base, threat: '' }, {}).layers
    for (const [state, def] of Object.entries(PRESENT.threat.states)) {
      const L = G.layersFor(char('foe', zone), { ...base, tier: T.tierFor(def, tier), threat: state }, {})
      assert.notDeepEqual(L.layers, daily, `通用 ${zone} ${state} ${expr} ${tier}`)
      for (const line of [...L.layers, L.cap]) assert.doesNotMatch(line, /察觉了你的目光|失礼|没有多余的动作|没有动手的打算|由着你看|不拿你当外人/, `通用 ${zone} ${state} ${expr} ${tier}：${line.slice(0, 16)}`)
    }
  }
})

test('封门脱出后查看苏妲己：写的是回想，不写隔着门还看得见；长街灯笼热区不定位到某一盏', () => {
  const b = battle('v7:sudaji'), { I, D } = stageKit('v7:sudaji', 0)
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  const out = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked'), eff('tactic', 'su_daji', 'search'), eff('escape', '程宗扬', '')]).v
  assert.deepEqual([out.stage.done, T.gone(out)], [true, false], '她被隔在门里')
  const c = liveCtx(I, D, out).c
  for (const zone of ZONES) {
    const read = readAll(I, char('su_daji', zone), c)
    assert.match(read[0], /^拉开了这一段.*眼下已经看不见了/, `${zone} 首层`)
    for (const line of read) assert.doesNotMatch(line, /看不真切|还留着一点亮|只剩一点碎光|只剩暗处一点颜色|看得出的只有/, `${zone}：${line.slice(0, 16)}`)
  }
  assert.match(readAll(I, char('su_daji', 'neck'), c)[0], /你记得的只有方才那几眼/)
  // 她自己退走读同一套
  const gone = strike(battle('v7:sudaji')).view()
  for (const zone of ZONES) assert.deepEqual(I.layersFor(char('su_daji', zone), liveCtx(I, D, gone).c, {}).layers, I.layersFor(char('su_daji', zone), c, {}).layers)
  // 长街灯笼：挪进磨坊后热区三层都不说哪一盏挂在哪里
  const mill = stageKit('v7:mill', 0), mv = battle('v7:mill').turn('我摘下灯笼提进磨坊', 'maneuver', [eff('object', '檐下灯笼', 'moved:磨坊')]).v
  const lamp = mill.I.layersFor({ key: 'scene:lantern', kind: 'hot', id: 'lantern', label: '檐下灯笼' }, liveCtx(mill.I, mill.D, mv).c, {}).layers
  assert.equal(lamp.length, 3)
  assert.match(lamp[2], /这一排灯笼都是拿细麻绳系在檐钩上的/)
  assert.doesNotMatch(lamp.join(''), /那一盏|窗板/)
})

test('交战图只登记在三幕，逐幕验证双手、颈肩、头面与衣着的原图采样点', () => {
  const acts = SCOPE.scenes.flatMap(sc => sc.acts.flatMap((act, i) => act.assetRefs.includes('lead:su_daji_fight') ? [[sc.id, i]] : []))
  assert.deepEqual(acts, [['v7:sudaji', 0], ['v7:sudaji', 1], ['v7:mill', 0]])
  assert.match(LOCK.files['art/lead/su_daji_fight.webp'], /^[a-f0-9]{64}$/)
  for (const [id, i] of acts) {
    const { I, D } = stageKit(id, i), v = view(id, i, 'guard'), show = T.showFor(v, D.ART[id])
    assert.equal(show.lead, 'su_daji_fight')
    for (const [zone, points] of Object.entries(fightPoints)) for (const point of points)
      assert.equal(hitLead(I, v, show, ...point).zone, zone, `${id}#${i} @ ${point}`)
  }
})

test('三幕交战：实际命中的立绘决定手部四层、衣袖与续看进度', () => {
  for (const [, id, i] of ACTS) {
    const { I, D } = stageKit(id, i), v = view(id, i, 'guard'), c = ctx(v)
    const show = T.showFor(v, D.ART[id]), seen = {}
    const hand = hitLead(I, v, show, ...fightPoints.hands[0])
    const plain = hitLead(I, v, { lead: 'su_daji' }, 0.37, 0.44)
    const sleeve = hitLead(I, v, show, ...fightPoints.attire[0])
    assert.match(I.look(seen, plain, c, {}).text, /一手抬在胸前/)
    const layers = I.layersFor(hand, c, {}).layers
    assert.equal(layers.length, 4)
    for (const [n, re] of [/横在胸前.*腰侧/, /咽喉.*手腕/, /腰侧的手腕.*转了半圈/, /五指.*一合.*脉门/].entries()) {
      const r = I.look(seen, hand, c, {})
      assert.equal(r.n, n + 1)
      assert.match(r.text, re)
    }
    const clothes = I.layersFor(sleeve, c, {}).layers
    assert.equal(clothes.length, 4)
    for (const [n, re] of [/狐裘绕过腰带/, /广袖一高一低/, /腰侧的狐裘/, /送进她掌里/].entries()) assert.match(clothes[n], re)
    assert.doesNotMatch([...layers, ...clothes].join(''), /向前探出|张在身后|扬在半空|搭着狐裘/)
    const old = hitLead(I, v, { lead: 'su_daji_chase_v2' }, 260 / 987, 880 / 1400)
    assert.match(I.look(seen, old, c, {}).text, /一手向前探出/)
    assert.equal(I.look(seen, plain, c, {}).n, 2)
    assert.ok(I.look(seen, hand, c, {}).capped)
  }
})

test('湖畔的小舟热区跟随物件状态，湖畔和长街的环境文案区分交战和牵制', () => {
  const { I } = stageKit('v7:sudaji', 1), c = ctx(view('v7:sudaji', 1, 'pursue'))
  const boat = I.hitTest({ ...c, x: 280, y: 680, pic: { box: { left: 0, top: 0, width: 1000, height: 1000 }, nat: { w: 1, h: 1 } } })
  assert.equal(boat.id, 'boat')
  const seen = {}
  for (const [state, re] of [['完好', /篷顶/], ['已用', /派过用场/], ['已毁', /小舟已毁/]]) {
    const r = I.look(seen, boat, { ...c, things: { 系在栈桥的小舟: state } }, {})
    assert.equal(r.n, 1)
    assert.match(r.text, re)
  }
  assert.match(rowsOf(r => r.route === '追击·小舟已用' && r.target === '热区·小舟')[0].texts[0], /派过用场/)
  for (const [id, i] of [['v7:sudaji', 1], ['v7:mill', 0]]) {
    const { I } = stageKit(id, i)
    for (const [mode, re] of [['guard', /交手/], ['hesitate', /牵制/]]) {
      const text = I.layersFor(BG, ctx(view(id, i, mode)), { field: '战场汇总' }).layers.join('')
      assert.match(text, re)
      assert.match(text, /战场汇总/)
    }
  }
})

test('三幕按实图查看：冷档颈肩、受制手部和头面只在动作图换文，普通图保留原层次', () => {
  for (const [, id, i] of ACTS) {
    const { I, D } = stageKit(id, i)
    const points = {
      head: [[500 / 987, 493 / 1400], [0.5, 0.2]],
      neck: [[507 / 987, 534 / 1400], [0.5, 0.35]],
      hands: [[260 / 987, 880 / 1400], [0.37, 0.44]],
    }
    const pair = (mode, zone, expr = 'neutral') => {
      const v = view(id, i, mode, { expr }), { show, c } = liveCtx(I, D, v)
      const [a, b] = points[zone]
      const action = hitLead(I, v, show, ...(mode === 'guard' ? fightPoints[zone][0] : a)), plain = hitLead(I, v, { lead: 'su_daji' }, ...b)
      assert.deepEqual([show.lead, action.zone, plain.zone], [mode === 'guard' ? 'su_daji_fight' : 'su_daji_chase_v2', zone, zone])
      const fresh = readAll(I, action, c), original = readAll(I, plain, c)
      assert.deepEqual([fresh.length, fresh.at(-1)], [original.length, original.at(-1)])
      assert.deepEqual(original, readAll(I, char('su_daji', zone), c), '没有立绘键也保留原文')
      assert.equal(I.seenKey(action, c) === I.seenKey(plain, c), fresh.join('') === original.join(''))
      return { fresh, original, action, c }
    }
    const seen = {}
    for (const mode of ['pursue', 'guard']) {
      const neck = pair(mode, 'neck'), head = pair(mode, 'head')
      assert.equal(neck.fresh.length, 5)
      if (mode === 'guard') {
        assert.match(neck.fresh[0], /横起的手背/)
        assert.match(neck.fresh[1], /肩头却已稳住/)
        assert.match(neck.fresh[2], /护住咽喉/)
        assert.match(neck.fresh[3], /腰侧的手指/)
        assert.match(head.fresh[1], /连头也没偏/)
        assert.match(head.fresh[2], /耳珰直直垂着/)
        assert.doesNotMatch([...head.fresh, ...neck.fresh].join(''), /前扑|一跃而起|向前探出|飞扬的鬓发/)
      } else {
        assert.match(neck.fresh[1], /金链.*荡了起来/)
        assert.match(neck.fresh[2], /向前探出的五指.*看够了没有/)
        assert.match(neck.fresh[3], /指尖.*我数到三/)
        assert.match(head.fresh[1], /鬓发和白绢流苏一齐向后扬开/)
        assert.match(head.fresh[2], /耳珰从飞扬的鬓发间/)
      }
      assert.match(neck.original[2], /抬在胸前.*按住了锁骨间的坠子/)
      assert.match(head.original[1], /流苏却纹丝不乱/)
      assert.match(head.original[2], /耳珰静静垂着/)
      for (const part of [head, neck]) assert.equal(I.look(seen, part.action, part.c, {}).n, 1, '不同姿势的专文分开计层')
      const surprised = pair(mode, 'head', 'surprised')
      assert.deepEqual(surprised.fresh, surprised.original)
    }
    for (const expr of ['happy', 'bliss']) {
      const smile = pair('guard', 'head', expr)
      assert.match(smile.fresh[2], /簪花稳稳当当/)
      assert.match(smile.original[2], /流苏也垂得笔直/)
      const chase = pair('pursue', 'head', expr)
      assert.deepEqual(chase.fresh, chase.original)
    }
    const hand = pair('hesitate', 'hands')
    assert.equal(hand.fresh.length, 5)
    assert.match(hand.fresh[0], /一只手已探了出来.*绊住了/)
    assert.match(hand.fresh[3], /探出的那只手.*连本带利/)
    assert.doesNotMatch(hand.fresh.join(''), /停在半途|没有递出来/)
    assert.match(hand.original[0], /停在半途.*没有递出来/)
    assert.match(hand.original[3], /停在半途/)
    for (const zone of ['head', 'neck']) {
      const held = pair('hesitate', zone)
      assert.deepEqual(held.fresh, held.original, '受制正文优先，不能套用怒容或冷档专文')
    }
  }
})

test('危机态只配 textByLead 时，指定图仍读专文，其他图沿用部位原文和进度', () => {
  const hands = { text: ['原文'], threat: { chase: { textByLead: { action: ['探手'] } } } }
  const I = createInspect({ PEOPLE: { foe: { name: '刀手' } }, CAST: {} },
    { inspect: { ...catalog.inspect, chars: { foe: { hands } }, scenes: {} } })
  const c = { scene: 'x', stage: 0, threat: 'chase' }, seen = {}
  const target = (lead) => ({ ...char('foe', 'hands'), fig: { lead } })
  assert.equal(I.look(seen, target('plain'), c, {}).text, '原文')
  assert.equal(I.look(seen, target('action'), c, {}).text, '探手')
  assert.ok(I.look(seen, target('plain'), { ...c, threat: '' }, {}).capped)
})
