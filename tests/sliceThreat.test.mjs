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
  things: { ...T.foeAt(v, catalog.art[v.scene]), ...Object.fromEntries((v.field && v.field.objects ? [...v.field.objects, ...v.field.exits] : []).map((o) => [o.name, o.state])) },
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
const judged = (input, kind, effects) => ({
  a_read: '读法', b_acts: [{ a_text: input, b_type: 'do', c_ref: '' }], c_hidden: '', d_public: '你出手。', e_ask: 'none', f_route: 'check', g_block: 'none',
  h_stake: { a_kind: kind, b_tier: 'concede', c_stat: '武力', d_leverage: 'weak', e_risk: 'high', f_share: 0 }, i_breach: false, j_effects: effects, k_great: [],
})
function battle(scene) {
  const sc = DM.scenesNow()[scene], S = DM.newSession(scene)
  const turn = (input, kind, effects, tier = 'success') => {
    const { plan } = DM.buildPlan(S, sc, input, DM.normJudge(judged(input, kind, effects)))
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
      for (const mode of ['pursue', 'guard', 'search', 'withdraw']) {
        const show = T.showFor(view(id, i, mode), D.ART[id]), o = a.threat[show.state.id] || {}
        assert.deepEqual([show.lead, show.bg], [at(o.lead, i) || a.lead, at(o.bg, i) || at(a.bg, i)], `${id}#${i} ${mode}：配了用配置的，没配用原图`)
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
  const hit = (threat) => I.hitTest({ scene: 'x', stage: 0, clock: '', x: 50, y: 2, figs: [fig], threat }).zone
  assert.deepEqual([hit('chase'), hit('')], ['hands', 'attire'])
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
  assert.match(hands[0], /两只手都收了回来/)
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
  const t1 = b.turn('我抄起石凳砸向她脚下，绊住她', 'combat', [eff('status', 'su_daji', '受制', 2)])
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
  const t2 = b.turn('我退后一步', 'maneuver', [])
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
  assert.match(I.layersFor(hot('lantern', '廊下灯笼'), c0, {}).layers[0], /都点着/)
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
  for (const id of ['v7:sudaji', 'v7:mill']) for (const h of readJson('mod-kit/slice8095/inspect.json').scenes[id].hotspots.filter((x) => x.thing)) {
    const zone = zones(SCENES[id].world).includes(h.thing)
    assert.ok(zone || names(SCENES[id].world).includes(h.thing), `${id} ${h.id} → ${h.thing}`)
    for (const k of Object.keys(h.states)) assert.ok((zone ? [PRESENT.threat.foeHere] : ['已用', '已毁', '封死']).includes(k))
  }
})

test('查看层数：只有文案跟着状态换了的目标才分开计数', () => {
  const { I } = stageKit('v7:sudaji', 0)
  const gate = { key: 'scene:gate', kind: 'hot', id: 'gate', label: '院门' }, attire = char('su_daji', 'attire'), seen = {}
  const chase = ctx(view('v7:sudaji', 0, 'pursue')), fight = ctx(view('v7:sudaji', 0, 'guard')), clear = ctx(view('v7:sudaji', 0, 'withdraw'))
  assert.deepEqual([chase, chase, fight, chase, clear].map((c) => I.look(seen, gate, c, {}).n), [1, 2, 3, 4, 4], '院门的文案不随危机态变：接着看，看完就封顶')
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
  const { result, v } = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked')])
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
  const { result, v } = b.turn('我虚晃一刀，叫她一时迟疑', 'combat', [eff('tactic', 'su_daji', 'hesitate')])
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
  const shell = readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8')
  assert.match(shell, /const ready = f\.objects\.filter\(\(o\) => o\.state === '完好'\)/)
  assert.match(shell, /'手边可用的：' \+ ready\.map/)
  assert.match(shell, /'已经用不上的：' \+ spent\.map/)
})

// —— 第三轮复核返修 ——
// 依赖不确定历史的断言：此前有没有受击、对方有没有受伤或乱过、是不是一直在逼近、是谁先离开、物件是怎样用掉或毁掉的
const HISTORY = /没有落到你身上|没有打中|没有伤到|侥幸|自始至终|没有乱过|没有碰响过|没沾上|头一回|追了这一[路场]|交手的痕迹|方才堵|烧焦|扯下来|不在原处|刚点上|浓得化不开|步步|一步也没有停|没有移开过|脚下慢了下来|不再往前逼/
const HANDS3 = /^眼下已经拉开了距离.*下一回再见，仍得提防/
// 走到湖畔：内院两手脱出，再换幕
function lake() {
  const b = battle('v7:sudaji')
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked')])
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
    const t2 = b.turn('我试着侧身闪开她这一击', kind2, [], tier2)
    return { hp0, hp1: t1.v.hero.hp, t2 }
  }
  const hit = run('maneuver', 'fail'), lines = hit.t2.result.lines.join('')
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
  assert.equal(b.turn('我挥刀硬拼', 'combat', [], 'fail').v.hero.hp, hp - 12)
  b.turn('我夺路冲向院门', 'maneuver', [eff('move', '程宗扬', '院门')])
  const out = b.turn('我冲出门去，反手闩死院门', 'maneuver', [eff('move', '程宗扬', '门外巷'), eff('exit', '院门门扇', 'blocked')]).v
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
  assert.deepEqual(T.foeAt(v0, catalog.art['v7:mill']), { 长街: PRESENT.threat.foeHere })
  assert.match(arch(v0)[0], /人就在这条长街上/)
  const v1 = b.turn('我退进磨坊', 'maneuver', [eff('move', '程宗扬', '磨坊')]).v
  assert.ok(v1.field.zones.find((z) => z.name === '磨坊').here.includes('苏妲己'), '她追进了磨坊')
  assert.deepEqual(T.foeAt(v1, catalog.art['v7:mill']), { 磨坊: PRESENT.threat.foeHere })
  assert.match(arch(v1)[0], /眼下不在长街上，她在磨坊那一头/)
  assert.doesNotMatch(arch(v0).join('') + arch(v1).join(''), /亲自堵在那里|她站住了|立在牌坊正下方/)
  // 已脱险：她人还记在原来的区域里，但不算在场，读到的是街口空了
  const gone = { ...v0, field: { ...v0.field, foe: { ...v0.field.foe, mode: 'withdraw' } } }
  assert.deepEqual(T.foeAt(gone, catalog.art['v7:mill']), {})
  assert.match(arch(gone)[0], /牌坊底下眼下没有人/)
  assert.deepEqual(T.foeAt(view('v7:sudaji', 2, null), catalog.art['v7:sudaji']), {}, '没有战场：不带')
  // 区域名不和物件、出口重名，状态名来自配置
  for (const sc of Object.values(SCENES)) if (sc.world) for (const w of [sc.world, ...sc.stages.map((s) => s.world).filter(Boolean)]) {
    const names = [...Object.values(w.objects || {}), ...Object.values(w.exits || {})].map((o) => o.name)
    for (const z of Object.values(w.zones)) assert.ok(!names.includes(z.name), z.name)
  }
  assert.doesNotMatch(readFileSync(`${ROOT}/src/slice/threat.js`, 'utf8') + readFileSync(`${ROOT}/src/slice/shell.js`, 'utf8'), /对方在此|长街|磨坊/, '状态名与区域名都不写进代码')
})
