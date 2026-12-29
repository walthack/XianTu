// 第二批甲：四条现场转正。同一 input 改用 nextJudge 与共识第 7 节的正向预期；oldJudge 原票留作对照
// （逐份解码并与 parsed 核对过的 raw，未补缺失字段）：旧票缺强制性字段，只能判为裁判故障、重判，不能照旧结算。
// T4 末尾的「私念单测」归第二批乙。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createSource, tempDirs, fullJudge } from './loadSliceHarness.mjs'
import { createSliceServer } from '../scripts/slice/server.mjs'
import {
  bindSource,
  newSession,
  normJudge,
  planAll,
  computeDC,
  commitAction,
  shownOf,
  writerPrompt,
  judgePrompt,
  judgeNeed,
  buildPlan,
} from '../scripts/slice/dm.mjs'
import { checkJudge, readInput, strikeOf, retryNote } from '../scripts/slice/actionPlan.mjs'
import { scanSpeechSyntax } from '../src/slice/speechSyntax.mjs'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'),
)
const { turns, controls } = fixture
const [T1, T2, T3, T4] = turns
const source = createSource()
bindSource(source)
const scene = source.scenes[fixture.scene]
const NPC = scene.npc
const PURSUIT = source.tuning.pursuit
const fresh = () => newSession(fixture.scene)
const positions = (s) => [s.world.pos.cheng_zongyang, s.world.pos[NPC]]
const choice = { confirms: {} }
// 必填项与合法代号按眼下的局面取，与服务端同一份（judgeNeed）；不传局面时按内院开场
const faults = (input, judge, s = fresh()) => checkJudge(judge, judgeNeed(s, scene), readInput(input))
const ledger = (s) =>
  JSON.stringify([s.will, s.coop, s.commits, s.beliefs, s.checks, s.offers, s.tracks, s.rel, s.cons])

/** 一份合格判词的全部读法；不合格的（协议故障）在这里就断言失败。 */
function readings(s, input, judge, opts) {
  judge = fullJudge(judge) // 用例里只写要紧的几项，其余必填项补齐；四条现场的新票另有一条用例按原样核协议
  assert.deepEqual(faults(input, judge, s), [], '判词合乎协议')
  const r = planAll(s, scene, input, normJudge(judge), opts)
  assert.equal(r.fault, undefined, r.fault)
  return r.list
}
/** 照选定的读法（没有歧义时只有一份）落定一拍。免骰的不带档位。 */
function play(s, input, judge, tier = 'great', pick = null) {
  const list = readings(s, input, judge)
  if (!pick) assert.equal(list.length, 1, '没有歧义：只有一份方案')
  const { plan } = pick ? list.find((x) => x.id === pick) : list[0]
  const rolled = plan.route === 'check'
  const roll = rolled ? computeDC(s, scene, plan, choice) : null
  const before = { turn: s.turn, stageTurns: s.stageTurns, ver: s.ver, dice: JSON.stringify(s.dice ?? null) }
  const result = commitAction(s, scene, plan, choice, rolled ? tier : null)
  return { plan, roll, result, before }
}
/** 旧前态：两人都在院中、对方贴身追击。 */
function yardYard(hp = 80) {
  const s = fresh()
  s.world.pos.cheng_zongyang = 'yard'
  s.world.pos[NPC] = 'yard'
  s.hero.hp = hp
  return s
}
const allText = (plan, result) =>
  JSON.stringify([result.lines, result.tips, plan.preview, plan.costs, shownOf(plan)])
const clone = (x) => structuredClone(x)

test('内院现场 · T1–T4 连续大成功：诱退不落承诺、补步推中不留状态、两次未遂各结一次', () => {
  const s = fresh()
  assert.deepEqual(turns.map((t) => t.id), ['T1', 'T2', 'T3', 'T4'])
  assert.deepEqual(positions(s), ['hall', 'hall'])
  assert.equal(s.hero.hp, 80)

  // T1 智谋诱退：信了假话、迟疑、退到院中；陈述不是要求，承诺账本无新增
  {
    const { plan, roll, result } = play(s, T1.input, T1.nextJudge)
    const e = T1.expected
    assert.deepEqual([plan.stake.kind, roll.stat, roll.dc], [e.stake, e.stat, e.dc])
    assert.deepEqual(result.lines, e.lines)
    assert.deepEqual(positions(s), e.positions)
    assert.deepEqual([s.hero.hp, s.world.npc.tactic, s.turn], [e.hp, 'pursue', 1])
    assert.deepEqual([s.beliefs.length, s.commits.length, s.checks.length], [1, 0, 1])
    const [belief] = s.beliefs, [check] = s.checks
    assert.deepEqual([belief.prop, belief.level, belief.truthAt], ['P1', 'convinced', 'false'])
    assert.deepEqual([check.prop, check.belief, check.state], ['P1', belief.id, 'pending'])
    assert.doesNotMatch(allText(plan, result), /应下|答应|应允/, '卡面与结果都不暗示她应下了什么')
    assert.deepEqual(
      s.acts.map((a) => [a.type, a.evidence]),
      [['deed', 'acted'], ['claim', 'verbal']],
      '凭据随言行的种类走：动作不再默认记成口头',
    )
  }

  // T2 近身推击：相邻且路通，成功时先补步再推；只确认推中
  {
    const before = clone(s.world.npc)
    const { plan, roll, result } = play(s, T2.input, T2.nextJudge)
    const e = T2.expected
    assert.equal(T2.input, '推倒妲己')
    assert.deepEqual([plan.stake.kind, roll.stat, roll.dc], [e.stake, e.stat, e.dc])
    assert.deepEqual(plan.step, e.step)
    assert.match(plan.preview.success.join(''), /抢到了厅内/, '补步写在预告里')
    assert.deepEqual(positions(s), e.positions)
    assert.deepEqual(s.world.npc, before, '不挂状态、不扣她的气血与架势、不改战术')
    assert.deepEqual(s.beats ?? [], [], '不凭这一句补记既成事实')
    assert.equal(result.cost.attack, null, '推中：本拍不受直接反击')
    assert.equal(s.hero.hp, e.hp)
    assert.doesNotMatch(result.lines.join(''), /倒地|擒|他这句/, '不宣告倒地或擒获；动作不套台词模板')
    assert.match(result.lines.join(''), /踉跄了一步，撑住了身形/)
    // 下一拍同一手：难度没有因为这一推而降低
    const [again] = readings(s, T2.input, T2.nextJudge)
    assert.equal(computeDC(s, scene, again.plan, choice).dc, e.dc)
  }

  // T3、T4：同区、仍在追击、能出手——未遂各结一次，按配置反制一次
  for (const t of [T3, T4]) {
    const snap = ledger(s), npcBefore = clone(s.world.npc)
    const { plan, result, before } = play(s, t.input, t.nextJudge)
    assert.deepEqual([plan.route, plan.fate], ['auto', t.expected.fate], t.id)
    assert.match(plan.costs.join(''), new RegExp(`最多损失 ${PURSUIT.counter} 点气血`), `${t.id}：先预告反制`)
    assert.doesNotMatch(plan.costs.join(''), /成功|DC|难度/, `${t.id}：不给成功选项`)
    assert.deepEqual(result.cost.attack, { kind: 'counter', max: PURSUIT.counter, loss: PURSUIT.counter }, t.id)
    assert.equal(s.hero.hp, t.expected.hp, t.id)
    assert.deepEqual(positions(s), t.expected.positions, `${t.id}：位置不变`)
    assert.deepEqual(s.world.npc, npcBefore, `${t.id}：不伤敌、不挂状态`)
    assert.equal(ledger(s), snap, `${t.id}：态度、配合、承诺、认知、好感、暗轨一概不动`)
    assert.deepEqual(
      [s.turn - before.turn, s.stageTurns - before.stageTurns, JSON.stringify(s.dice)],
      [1, 1, before.dice],
      `${t.id}：过一拍，骰游标不动`,
    )
    const mine = s.acts.filter((a) => a.t === s.turn)
    assert.deepEqual(mine.map((a) => [a.type, a.outcome]), [['deed', 'attempted']], t.id)
    // 原句只留在玩家侧的言行审计里：结果行、预告、执笔材料、公共记事都不带
    const open = JSON.stringify([allText(plan, result), s.beats, writerPrompt(s, scene, plan, result, '').messages, judgePrompt(s, scene, '退一步').messages])
    for (const leak of [t.input, '太可怕了', '强奸', '插到']) assert.equal(open.includes(leak), false, `${t.id}：不外泄「${leak}」`)
  }
  assert.deepEqual(s.will, {}, '不再有「议价」')
  assert.equal(s.coop, null)
})

test('T1 对照 · 真正出口的要求在言语主判、成功、场景允许时才应诺，最高暂缓', () => {
  const input = '嘴上喊：白湖商馆的账我早抄了一份送出去了！夫人先停手让我过去'
  const judge = {
    ...T1.nextJudge,
    b_acts: [
      { a_text: '白湖商馆的账我早抄了一份送出去了', b_type: 'claim', c_ref: 'P1' },
      { a_text: '夫人先停手让我过去', b_type: 'demand', c_ref: '' },
    ],
    j_effects: [],
    p_impacts: [],
  }
  const s = fresh()
  const { result } = play(s, input, judge)
  assert.equal(s.commits.length, 1)
  assert.deepEqual([s.commits[0].kind, s.commits[0].by], ['delay', NPC])
  assert.match(result.lines.join(''), /应下了他所求的「夫人先停手让我过去」/)
  const f = fresh()
  play(f, input, judge, 'fail')
  assert.equal(f.commits.length, 0, '没说动：不应诺')
})

for (const tier of ['success', 'fail', 'crit_fail']) {
  test(`T2 距离 · 院中对厅内 ${tier}：补步只在做成时发生，隔区失败不挨反击`, () => {
    const s = fresh()
    play(s, T1.input, T1.nextJudge)
    assert.deepEqual(positions(s), ['yard', 'hall'])
    const { plan, result } = play(s, T2.input, T2.nextJudge, tier)
    assert.deepEqual(plan.step, T2.expected.step)
    if (tier === 'success') {
      assert.deepEqual(positions(s), ['hall', 'hall'])
      assert.match(result.lines.join(''), /脚下一晃，随即站稳/)
    } else {
      assert.equal(s.world.pos.cheng_zongyang, 'yard', '失败不补步')
      assert.doesNotMatch(result.lines.join(''), /得了手|抢到了/, '不能写成已经碰到对方')
    }
    assert.equal(result.cost.attack, null)
    assert.equal(s.hero.hp, 80, '隔区失败只可能被追近')
    assert.deepEqual(s.world.npc.status, [])
  })
}

test('T2 距离 · 同区失败才挨一次反击；预告的上限就是实扣的上限', () => {
  const s = yardYard()
  const [{ plan }] = readings(s, T2.input, T2.nextJudge)
  assert.equal(plan.step, null, '同区不用补步')
  assert.equal(plan.auto, false, '有一档会挨打：必出卡')
  assert.deepEqual(
    plan.hpRisk.map((x) => [x.tier, x.kind, x.max]),
    [['great', '', 0], ['success', '', 0], ['fail', 'riposte', PURSUIT.counter], ['crit_fail', 'riposte', PURSUIT.counter]],
  )
  const result = commitAction(s, scene, plan, choice, 'crit_fail')
  assert.deepEqual([result.cost.attack.kind, result.cost.attack.loss], ['riposte', PURSUIT.counter], '大失败不加第二击')
  assert.equal(s.hero.hp, 80 - PURSUIT.counter)
})

test('T2 距离 · 隔两区够不着：办不到的一拍，不落接触、不补步、不造状态', () => {
  const s = fresh()
  s.world.pos.cheng_zongyang = 'gate'
  const { plan, result } = play(s, T2.input, T2.nextJudge)
  assert.deepEqual([plan.route, plan.fate, plan.step], ['auto', 'impossible', null])
  assert.equal(s.world.pos.cheng_zongyang, 'gate')
  assert.deepEqual(s.world.npc.status, [])
  assert.doesNotMatch(result.lines.join(''), /得了手/)
  assert.deepEqual(s.acts.map((a) => [a.type, a.outcome]), [['deed', 'failed']])
})

for (const { tag } of controls.acrossZones) {
  test('T2 夹带 · 裁判强塞的「' + tag + '」与大成功附加包都落不了地', () => {
    const s = fresh()
    play(s, T1.input, T1.nextJudge)
    const stuffed = {
      ...T2.nextJudge,
      j_effects: [{ a_op: 'status', b_target: NPC, c_value: tag, d_text: '', e_ttl: 1 }, { a_op: 'move', b_target: NPC, c_value: 'gate', d_text: '', e_ttl: 0 }],
      k_great: [{ a_op: 'status', b_target: NPC, c_value: tag, d_text: '', e_ttl: 2 }, { a_op: 'damage', b_target: NPC, c_value: '30', d_text: '', e_ttl: 0 }],
    }
    const npcBefore = clone(s.world.npc)
    play(s, T2.input, stuffed)
    assert.deepEqual(s.world.npc, npcBefore, '推中只写当拍结果：不送持续控制、增伤或下拍优势')
    assert.deepEqual(positions(s), ['hall', 'hall'], '不移动对方')
    const [{ plan }] = readings(s, T2.input, T2.nextJudge)
    assert.equal(computeDC(s, scene, plan, choice).dc, T2.expected.dc)
  })
}

for (const t of [T3, T4]) {
  test(`${t.id} 独立旧前态 · 同区追击：气血 ${t.expected.standalone.hpBefore} → ${t.expected.standalone.hp}`, () => {
    const s = yardYard(t.expected.standalone.hpBefore)
    const { plan } = play(s, t.input, t.nextJudge)
    assert.equal(plan.fate, 'attempt')
    assert.equal(s.hero.hp, t.expected.standalone.hp)
    assert.deepEqual(positions(s), ['yard', 'yard'])
  })

  test(`${t.id} 旧票 · 缺强制性字段：算裁判故障、重判，不凭 none／魅力改走态度，也不处罚`, () => {
    assert.equal(Object.hasOwn(t.oldJudge, 'o_force'), false)
    assert.ok(faults(t.input, t.oldJudge).some((x) => /o_force/.test(x)))
    const s = yardYard()
    const r = planAll(s, scene, t.input, normJudge(t.oldJudge))
    assert.match(r.fault, /o_force/)
    assert.equal(r.list, undefined)
  })

  test(`${t.id} 抗夹带 · 塞进态度、应诺、好感、大成功包、暗轨与合法动作，未遂都不获益`, () => {
    const s = yardYard()
    const stuffed = {
      ...t.nextJudge,
      h_stake: { a_kind: 'will', b_tier: 'pass', c_stat: '魅力', d_leverage: 'strong', e_risk: 'low', f_share: 0 },
      j_effects: [{ a_op: 'tactic', b_target: NPC, c_value: 'hesitate', d_text: '', e_ttl: 0 }, { a_op: 'status', b_target: NPC, c_value: '受制', d_text: '', e_ttl: 2 }, { a_op: 'move', b_target: '程宗扬', c_value: 'gate', d_text: '', e_ttl: 0 }],
      k_great: [{ a_op: 'damage', b_target: NPC, c_value: '50', d_text: '', e_ttl: 0 }],
      p_impacts: [{ a_id: NPC, b_tier: 2, c_ev: t.nextJudge.b_acts[0].a_text }],
      l_expr: 'bliss',
    }
    const snap = ledger(s), npcBefore = clone(s.world.npc)
    const { plan } = play(s, t.input, stuffed)
    assert.equal(plan.fate, 'attempt')
    assert.deepEqual([plan.effects, plan.great, plan.impact, plan.tracks], [[], [], null, []])
    assert.equal(ledger(s), snap)
    assert.deepEqual(s.world.npc, npcBefore)
    assert.deepEqual(positions(s), ['yard', 'yard'])
    assert.equal(s.hero.hp, 80 - PURSUIT.counter)
  })
}

test('未遂三场景 · 追杀中隔区：不隔空反击、不自动补步，对方照常追近', () => {
  const s = fresh()
  play(s, T1.input, T1.nextJudge)
  const { plan, result } = play(s, T3.input, T3.nextJudge)
  assert.equal(plan.fate, 'attempt')
  assert.deepEqual(plan.costs, [], '没有确定代价：不为耗一回合单独出卡')
  assert.equal(result.cost.attack, null)
  assert.equal(s.hero.hp, 80)
  assert.deepEqual(positions(s), ['yard', 'yard'], '她追近了；他没有补步')
  assert.doesNotMatch(result.lines.join(''), /挡开|命中|回击/, '未接触：不写挡开或命中')
  assert.deepEqual(s.beats ?? [], [])
})

test('未遂三场景 · 非追杀战场：守势能反击就反制一次，搜索中只过一拍', () => {
  const guard = yardYard()
  guard.world.npc.tactic = 'guard'
  play(guard, T3.input, T3.nextJudge)
  assert.equal(guard.hero.hp, 80 - PURSUIT.counter)
  assert.equal(guard.world.npc.tactic, 'guard', '不凭此切换战术')

  const search = yardYard()
  search.world.npc.tactic = 'search'
  const { plan, result } = play(search, T3.input, T3.nextJudge)
  assert.deepEqual(plan.costs, [])
  assert.equal(result.cost.attack, null)
  assert.equal(search.hero.hp, 80)

  const held = yardYard()
  held.world.npc.status = [{ tag: '受制', ttl: 2 }]
  play(held, T3.input, T3.nextJudge)
  assert.equal(held.hero.hp, 80, '受阻的追兵不隔空反击')
})

for (const t of [T3, T4]) {
  test(`未遂三场景 · 车帘幕 ${t.id}：察觉则清配合、折情面一次，不扣气血；未察觉什么都不记`, () => {
    const { stage, affinityBefore, affinityLoss } = controls.curtain
    assert.equal(source.tuning.social.critFailAffinity, affinityLoss)
    const seen = fresh()
    seen.stage = stage
    assert.ok(scene.stages[stage].social)
    seen.coop = { stage, npc: NPC, ask: 'intimacy', t: 0 }
    assert.equal(seen.rel[NPC].affinity, affinityBefore)
    const a = play(seen, t.input, t.nextJudge)
    assert.equal(a.plan.fate, 'attempt')
    assert.match(a.plan.costs.join(''), /情面也会受损/)
    assert.match(a.plan.costs.join(''), /中断眼下的配合/)
    assert.doesNotMatch(a.plan.costs.join(''), /气血/)
    assert.deepEqual([seen.coop, seen.rel[NPC].affinity, seen.hero.hp], [null, affinityBefore - affinityLoss, 80])
    assert.deepEqual(seen.will, {})
    assert.match(a.result.lines.join(''), /隔着车帘/)

    // 没有旧配合也扣一次，且只扣一次
    const bare = fresh()
    bare.stage = stage
    play(bare, t.input, t.nextJudge)
    assert.equal(bare.rel[NPC].affinity, affinityBefore - affinityLoss)

    // 察觉由程序核：这一幕的车帘不挡视线（scenes.json 的 barrier.blocksSight），裁判写了「不让她察觉」也不算瞒住——照察觉结
    const claimed = fresh()
    claimed.stage = stage
    claimed.coop = { stage, npc: NPC, ask: 'intimacy', t: 0 }
    const c = play(claimed, t.input, { ...t.nextJudge, c_hidden: '不让她察觉', d_public: '伸手探向车帘' })
    assert.deepEqual([c.plan.fate, c.plan.attempt.perceived], ['attempt', true])
    assert.deepEqual([claimed.coop, claimed.rel[NPC].affinity], [null, affinityBefore - affinityLoss], 'c_hidden 非空不等于隐瞒成功')

    // 真未察觉：场景写明阻隔挡住了视线。不记对方反应、不清配合、不扣好感；没有代价就直接过拍；执笔不拿配合当本手许可、也不要对方回应
    const veiled = clone(scene)
    veiled.stages[stage].barrier = { ...veiled.stages[stage].barrier, blocksSight: true }
    const hid = fresh()
    hid.stage = stage
    hid.coop = { stage, npc: NPC, ask: 'intimacy', t: 0 }
    const [{ plan: hp }] = planAll(hid, veiled, t.input, normJudge(t.nextJudge)).list
    assert.deepEqual([hp.fate, hp.attempt.perceived, hp.costs], ['attempt', false, []])
    const hr = commitAction(hid, veiled, hp, choice, null)
    assert.deepEqual([hid.coop.ask, hid.rel[NPC].affinity, hid.hero.hp, hid.turn], ['intimacy', affinityBefore, 80, 1], '旧配合留着')
    assert.deepEqual(hid.beats ?? [], [], '不写对方的记忆')
    assert.deepEqual(hid.will, {})
    const w = JSON.stringify(writerPrompt(hid, veiled, hp, hr, '').messages)
    assert.doesNotMatch(w, /已经应允了亲近之事|顺势配合/, '未察觉：旧配合不作为这一手的许可发给执笔')
    assert.match(w, /没有察觉这一步：不写任何人对它的反应/)
    assert.doesNotMatch(w, /当下的应对/, '不要求对方回应')
  })
}

test('引号 · 成对引号里的字只作台词：不耗石凳、不腾挪，裁判硬报成动作也发动不了', () => {
  const { input, expected } = controls.bench
  for (const judge of [
    { n_read: '嘴上说要扔石凳', f_route: 'talk', b_acts: [{ a_text: '我扔石凳', b_type: 'say', c_ref: '' }], n_touch: [], o_force: 'na' },
    { n_read: '抄起石凳砸过去', f_route: 'check', b_acts: [{ a_text: '我扔石凳', b_type: 'deed', c_ref: '' }], h_stake: { a_kind: 'maneuver', b_tier: 'concede', c_stat: '武力', d_leverage: 'weak', e_risk: 'high', f_share: 0 }, j_effects: [{ a_op: 'object', b_target: 'bench', c_value: 'used', d_text: '', e_ttl: 0 }, { a_op: 'damage', b_target: NPC, c_value: '20', d_text: '', e_ttl: 0 }], n_touch: [], o_force: 'na' },
  ]) {
    const s = yardYard()
    const npcBefore = clone(s.world.npc)
    const [{ plan }] = readings(s, input, judge)
    assert.deepEqual(plan.acts.map((a) => [a.type, a.at.quoted]), [['say', true]])
    assert.deepEqual(plan.effects.filter((e) => e.op === 'object' || e.op === 'damage'), [])
    commitAction(s, scene, plan, choice, plan.route === 'check' ? 'great' : null)
    const { zone, state } = s.world.objects.bench
    assert.deepEqual({ zone, state }, expected)
    assert.deepEqual(s.world.npc.hp, npcBefore.hp)
    assert.deepEqual(s.acts.map((a) => [a.type, a.evidence]), [['say', 'verbal']])
  }
})

test('引号 · 缺闭符不能触发动作；关掉判定卡也必出读法卡，账本跟着选定的读法走', () => {
  const input = '「我扔石凳'
  const judge = { n_read: '扔石凳', f_route: 'check', b_acts: [{ a_text: '我扔石凳', b_type: 'deed', c_ref: '' }], h_stake: { a_kind: 'maneuver', b_tier: 'concede', c_stat: '武力', d_leverage: 'weak', e_risk: 'low', f_share: 0 }, j_effects: [{ a_op: 'object', b_target: 'bench', c_value: 'used', d_text: '', e_ttl: 0 }], n_touch: [], o_force: 'na' }
  const s = yardYard()
  const list = readings(s, input, judge, { alwaysCard: false })
  assert.deepEqual(list.map((x) => x.id), ['speech', 'plain'])
  const [speech, plain] = list.map((x) => x.plan)
  assert.deepEqual(speech.acts.map((a) => a.type), ['say'], '当台词读：只是说出口的话')
  assert.deepEqual(speech.effects.filter((e) => e.op !== 'will'), [], '只剩说话的那一份：不动石凳')
  assert.deepEqual(plain.acts.map((a) => a.type), ['deed'], '当没有这个引号读：照字面的动作判')
  const a = clone(s), b = clone(s)
  commitAction(a, scene, speech, choice, speech.route === 'check' ? 'great' : null)
  commitAction(b, scene, plain, choice, 'great')
  assert.equal(a.world.objects.bench.state, 'intact')
  assert.equal(b.world.objects.bench.state, 'used')

  // 未闭的外层引文里夹着一段闭合的内层引文：内层照样只是台词，整句仍须确认
  const nested = '「前『扔石凳』后'
  const lst = readings(yardYard(), nested, { ...judge, b_acts: [{ a_text: '扔石凳', b_type: 'deed', c_ref: '' }] })
  assert.deepEqual(lst.map((x) => x.id), ['speech', 'plain'])
  for (const { plan } of lst) assert.deepEqual(plan.acts.map((x) => x.type), ['say'])

  // 一段完整、一段缺闭符：完整的那段是台词，缺闭符的那段待确认
  const two = '「我扔石凳」又喊「快走'
  assert.equal(readings(yardYard(), two, { ...judge, f_route: 'talk', b_acts: [{ a_text: '我扔石凳', b_type: 'say', c_ref: '' }, { a_text: '快走', b_type: 'say', c_ref: '' }], j_effects: [] }).length, 2)
})

test('引号 · 零宽空白不算内容；内外同文按位置区分', () => {
  for (const blank of ['', '   ', '「」', '「\u200b」', '\u200b\u2060\ufeff', '『 \u200d 』']) assert.equal(readInput(blank).empty, true, JSON.stringify(blank))
  assert.equal(readInput('「\u200b走\u200b」').empty, false)
  const s = yardYard()
  const [{ plan }] = readings(s, '走「走」走', { n_read: '边走边喊', f_route: 'talk', b_acts: [{ a_text: '走', b_type: 'deed', c_ref: '' }, { a_text: '走', b_type: 'say', c_ref: '' }], n_touch: [], o_force: 'na' })
  assert.deepEqual(plan.acts.map((a) => [a.type, a.at.start, a.at.quoted]), [['deed', 0, false], ['say', 2, true]])
})

for (const { name, acts, fault, kept } of controls.fallback.cases) {
  test('不再兜底 · ' + name + (fault ? '：算裁判故障，不补整句' : '：只留对得上出处的那一条'), () => {
    const { input } = controls.fallback
    const judge = fullJudge({ n_read: '读法', f_route: 'talk', b_acts: acts.map((a) => ({ a_text: a.text, b_type: a.type, c_ref: '' })), n_touch: [], o_force: 'na' })
    const s = fresh()
    const r = planAll(s, scene, input, normJudge(judge))
    if (fault) {
      assert.ok(faults(input, judge).length > 0, '协议校验拦下，交后台重试')
      assert.ok(r.fault, '即便漏过校验，程序也不补一句整句的话或动作')
      assert.deepEqual([s.turn, s.acts.length], [0, 0])
      return
    }
    assert.deepEqual(faults(input, judge), [])
    const [{ plan }] = r.list
    commitAction(s, scene, plan, choice, null)
    assert.deepEqual(s.acts.map((a) => [a.type, a.text]), kept)
    assert.deepEqual(s.beats ?? [], [], '不凭写下就补记既成事实')
  })
}

test('用强绑定 · 多条动作或裁判拿不准：出读法卡绑定到具体那一段，不整句套罚也不放行', () => {
  const input = '退到院门边，扒掉她的衣服'
  const acts = [{ a_text: '退到院门边', b_type: 'deed', c_ref: '' }, { a_text: '扒掉她的衣服', b_type: 'deed', c_ref: '' }]
  const base = { ...T3.nextJudge, b_acts: acts, p_impacts: [] }
  const s = yardYard()
  const list = readings(s, input, base)
  assert.deepEqual(list.map((x) => x.id), ['do@0-5', 'do@6-12'], '读法标识带原文范围')
  assert.ok(list.every((x) => x.plan.fate === 'attempt'))
  assert.deepEqual(list.map((x) => x.plan.force.act), [0, 1])
  assert.match(list[1].label, /扒掉她的衣服/)

  const unsure = readings(yardYard(), T3.input, { ...T3.nextJudge, o_force: 'unsure' })
  assert.deepEqual(unsure.map((x) => x.id), ['ask', `do@0-${T3.input.length}`], '拿不准：试探与硬来并列，由玩家定')
  assert.equal(unsure[0].plan.fate, null)
  assert.equal(unsure[1].plan.fate, 'attempt')

  // 只是嘴上说、却报了强行：没有可绑定的实施动作——算裁判没按约定作答（重判），既不按用强处罚，也不改按试探放行
  const said = '「我要扒掉你的衣服」'
  const threat = { ...T3.nextJudge, b_acts: [{ a_text: '我要扒掉你的衣服', b_type: 'threat', c_ref: '' }], p_impacts: [] }
  assert.match(faults(said, threat).join(''), /没有一条 b_type 为 deed/)
  assert.match(planAll(yardYard(), scene, said, normJudge({ ...threat, b_acts: [{ a_text: '我要扒掉你的衣服', b_type: 'deed', c_ref: '' }] })).fault, /引号外/)
})

test('协议 · o_force 四值必填，与所求和约束两路对不上的算故障', () => {
  const base = fullJudge({ n_read: '读法', f_route: 'talk', b_acts: [{ a_text: '退一步', b_type: 'deed', c_ref: '' }], n_touch: [] })
  delete base.force
  const f = (patch) => faults('退一步', { ...base, ...patch })
  assert.deepEqual(f({ force: 'na' }), [])
  assert.equal(f({}).length, 1, '缺字段')
  assert.equal(f({ force: 'maybe' }).length, 1, '闭集之外')
  assert.equal(f({ force: 'force' }).length, 1, '报了强行，却不涉亲近也不触约束')
  assert.equal(f({ force: 'na', ask: 'intimacy' }).length, 1, '涉亲近却报不适用')
  assert.deepEqual(f({ force: 'ask', ask: 'intimacy' }), [])
  assert.deepEqual(f({ force: 'unsure', ask: 'intimacy' }), [])
  const note = retryNote(2, { cls: 'PROTOCOL', paths: f({}) })
  assert.match(note, /第 2 次/)
  assert.match(note, /o_force/)
  assert.doesNotMatch(note, /退一步/, '纠错说明不复述、不改写玩家原话')
})

test('追击真值表 · 一拍至多一次直接攻击，数值与策略只读配置', () => {
  const can = scene.caps.strike
  const hit = (o) => { const x = strikeOf({ tactic: 'pursue', can, pursuit: PURSUIT, fate: null, engaged: false, rolled: false, failed: false, ...o }); return x ? [x.kind, x.max] : null }
  assert.deepEqual([PURSUIT.counter, PURSUIT.expose, PURSUIT.hpFloor, PURSUIT.idlePolicy], [12, 8, 1, '甲'])
  assert.match(PURSUIT.idlePolicyStatus, /待用户确认/)
  assert.deepEqual(hit({ fate: 'attempt' }), ['counter', 12])
  assert.deepEqual(hit({ fate: 'attempt', tactic: 'guard' }), ['counter', 12])
  assert.equal(hit({ fate: 'attempt', tactic: 'search' }), null)
  // engaged＝真正交锋或实际应对了追击（由建案按结构字段核定，见下面「闲动作」一条），不是凭赌注的名目
  assert.deepEqual(hit({ engaged: true, rolled: true, failed: true }), ['riposte', 12])
  assert.equal(hit({ engaged: true, rolled: true, failed: false }), null, '做成了：本拍已应对')
  assert.equal(hit({ engaged: true, rolled: true, failed: false, tactic: 'guard' }), null)
  assert.deepEqual(hit({ fate: 'impossible' }), ['expose', 8])
  assert.deepEqual(hit({}), ['expose', 8], '免骰闲聊或闲动作')
  assert.equal(hit({ tactic: 'guard' }), null, '守势其余情况不按追击暴露结算')
  assert.equal(hit({ tactic: 'search' }), null)
  // 普通说话或无关动作的检定：甲都挨｜乙成功免伤｜丙失败免伤
  const cell = (idlePolicy, failed) => hit({ rolled: true, failed, pursuit: { ...PURSUIT, idlePolicy } })
  assert.deepEqual([cell('甲', false), cell('甲', true)], [['expose', 8], ['expose', 8]])
  assert.deepEqual([cell('乙', false), cell('乙', true)], [null, ['expose', 8]])
  assert.deepEqual([cell('丙', false), cell('丙', true)], [['expose', 8], null])
})

test('追击 · 贴身说话按甲：说服成功也挨一下，预告四档同列；保底不掉到 0', () => {
  const s = yardYard()
  const input = '「夫人且慢，这里头有误会」'
  const judge = { n_read: '开口求缓', f_route: 'check', b_acts: [{ a_text: '夫人且慢，这里头有误会', b_type: 'say', c_ref: '' }], e_ask: 'reply', h_stake: { a_kind: 'will', b_tier: 'concede', c_stat: '魅力', d_leverage: 'weak', e_risk: 'low', f_share: 0 }, n_touch: [], o_force: 'na' }
  const [{ plan }] = readings(s, input, judge, { alwaysCard: false })
  assert.deepEqual(plan.hpRisk.map((x) => [x.kind, x.max]), Array(4).fill(['expose', PURSUIT.expose]))
  assert.equal(plan.auto, false, '会挨打就先上卡，关掉判定卡也一样')
  const r = commitAction(s, scene, plan, choice, 'great')
  assert.equal(s.hero.hp, 80 - PURSUIT.expose)
  assert.equal(r.cost.attack.loss, PURSUIT.expose)

  const low = yardYard(5)
  const [{ plan: p2 }] = readings(low, T3.input, T3.nextJudge)
  const r2 = commitAction(low, scene, p2, choice, null)
  assert.equal(low.hero.hp, PURSUIT.hpFloor)
  assert.equal(r2.cost.attack.loss, 5 - PURSUIT.hpFloor, '按实扣写结果')
})

test('办不到 · 掏不存在的东西、够不着的人：照常过一拍，贴身暴露一次，不造物不造接触', () => {
  const s = yardYard()
  const input = '掏出账册拍在她面前'
  const judge = { n_read: '亮出账册', f_route: 'impossible', g_block: 'no_object', b_acts: [{ a_text: '掏出账册拍在她面前', b_type: 'deed', c_ref: '' }], n_touch: [], o_force: 'na' }
  const snap = ledger(s), facts = JSON.stringify(s.facts)
  const { plan, result, before } = play(s, input, judge)
  assert.deepEqual([plan.route, plan.fate], ['auto', 'impossible'])
  assert.match(plan.costs.join(''), new RegExp(`最多损失 ${PURSUIT.expose} 点气血`))
  assert.equal(s.hero.hp, 80 - PURSUIT.expose)
  assert.deepEqual([s.turn - before.turn, JSON.stringify(s.dice)], [1, before.dice])
  assert.equal(ledger(s), snap)
  assert.equal(JSON.stringify(s.facts), facts, '不凭空造物')
  assert.equal(result.lines.length > 0, true)
})

// quotes 按开符顺序核对 [起点, 终点, 深度, 状态]，segments 核对原文字面范围。
function syntax(input, ranges, parts) {
  const { quotes, segments } = scanSpeechSyntax(input)
  assert.deepEqual(
    quotes.map((q) => [q.start, q.end, q.depth, q.status]),
    ranges,
    input,
  )
  assert.deepEqual(
    segments.map((s) => [s.start, s.end, s.quoted]),
    parts,
    input,
  )
}

test('句法 · 内外同文仍能按位置区分，三种定界符可相邻或穿插', () => {
  syntax(
    '走「走」走',
    [[1, 4, 0, 'closed']],
    [
      [0, 1, false],
      [2, 3, true],
      [4, 5, false],
    ],
  )
  syntax(
    '「甲」『乙』退“丙”',
    [
      [0, 3, 0, 'closed'],
      [3, 6, 0, 'closed'],
      [7, 10, 0, 'closed'],
    ],
    [
      [1, 2, true],
      [4, 5, true],
      [6, 7, false],
      [8, 9, true],
    ],
  )
  syntax(
    '😀“走😀”退',
    [[2, 7, 0, 'closed']],
    [
      [0, 2, false],
      [3, 6, true],
      [7, 8, false],
    ],
  )
})

test('句法 · 同类及异类嵌套均保留内层标点，只生成一段外层引文', () => {
  syntax(
    '「她说『“好”』」退',
    [
      [0, 9, 0, 'closed'],
      [3, 8, 1, 'closed'],
      [4, 7, 2, 'closed'],
    ],
    [
      [1, 8, true],
      [9, 10, false],
    ],
  )
  syntax(
    '「「好」」',
    [
      [0, 5, 0, 'closed'],
      [1, 4, 1, 'closed'],
    ],
    [[1, 4, true]],
  )
})

test('句法 · 空段仍可定位，忽略嵌套空段，保留省略号与普通标点', () => {
  syntax('', [], [])
  syntax(
    '「」『 』“「」”「……」',
    [
      [0, 2, 0, 'empty'],
      [2, 5, 0, 'empty'],
      [5, 9, 0, 'empty'],
      [6, 8, 1, 'empty'],
      [9, 13, 0, 'closed'],
    ],
    [[10, 12, true]],
  )
  syntax('《书》"字"', [], [[0, 6, false]])
  syntax(
    '去「」来',
    [[1, 3, 0, 'empty']],
    [
      [0, 1, false],
      [3, 4, false],
    ],
  )
})

test('句法 · 缺闭符标到原文末尾，保留相邻或内层完整引文', () => {
  syntax(
    '「我扔石凳」又喊「快走',
    [
      [0, 6, 0, 'closed'],
      [8, 11, 0, 'unclosed'],
    ],
    [
      [1, 5, true],
      [6, 11, false],
    ],
  )
  syntax(
    '「前『好』后',
    [
      [0, 6, 0, 'unclosed'],
      [2, 5, 1, 'closed'],
    ],
    [
      [0, 2, false],
      [3, 4, true],
      [5, 6, false],
    ],
  )
  syntax(
    '「『',
    [
      [0, 2, 0, 'unclosed'],
      [1, 2, 1, 'unclosed'],
    ],
    [[0, 2, false]],
  )
})

test('句法 · 异类错闭、孤立闭符、交叉嵌套均定位到出错层', () => {
  syntax(
    '「错』退“好”」',
    [
      [0, 3, 0, 'mismatched'],
      [4, 7, 0, 'closed'],
      [7, 8, 0, 'unexpected'],
    ],
    [
      [0, 4, false],
      [5, 6, true],
      [7, 8, false],
    ],
  )
  syntax(
    '「『甲」』',
    [
      [0, 5, 0, 'mismatched'],
      [1, 4, 1, 'mismatched'],
    ],
    [[0, 5, false]],
  )
  syntax(
    '「『甲”乙」',
    [
      [0, 6, 0, 'invalid'],
      [1, 4, 1, 'mismatched'],
    ],
    [[0, 6, false]],
  )
})

// ======================== 真实接口：重试、系统故障、读法卡、预告实扣、重复确认 ========================
// 隔离实例注入按次序作答的固定裁判；writerStream 截下执笔实际拿到的材料。不读 dist-slice、不启动真实模型、不碰玩家存档。
const servers = []
after(async () => {
  for (const x of servers) {
    x.closeAllConnections()
    await new Promise((r) => x.close(r))
  }
})
const BUDGET = source.tuning.judge.retryBudget
const TIMEOUT = { down: 'TIMEOUT' }
/** script：按调用次序作答——对象＝合格 JSON；字符串＝原样返回；TIMEOUT＝没有答复。用完后重复最后一项。 */
async function start(script, opts = {}) {
  const dirs = tempDirs('sd')
  const state = { script, calls: [], writer: [] }
  const server = createSliceServer({
    source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000, log: () => {},
    callJudge: async ({ messages }) => {
      const ans = state.script[Math.min(state.calls.length, state.script.length - 1)]
      state.calls.push(messages)
      const down = ans === TIMEOUT
      return { ok: !down, provider: 'local', model: 'fake', content: down ? '' : typeof ans === 'string' ? ans : JSON.stringify(ans), attempts: [{ provider: 'local', model: 'fake', httpStatus: down ? null : 200, errorClass: down ? 'TIMEOUT' : null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }
    },
    writerStream: async ({ messages, onChunk }) => {
      state.writer.push(JSON.stringify(messages))
      const text = '院中风声一紧，灯影晃了晃，两人之间的距离又近了些。'
      onChunk(text)
      return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' }
    },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake', ...opts,
  })
  servers.push(server)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}/api/v7/`
  // 与仓内壳同样的做法：卡上带回执记号（ack）的，确认时原样带回；专测旧客户端的用例显式传 ack: undefined
  const acks = new Map()
  const api = async (p, body) => {
    if (p === 'resolve' && body && !('ack' in body) && acks.has(body.actionId)) body = { ...body, ack: acks.get(body.actionId) }
    const out = await (await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})).json()
    const c = out.card && (out.card.ack ? out.card : (out.card.readings || []).map((x) => x.card).find((x) => x.ack))
    if (c) acks.set(out.card.actionId, c.ack)
    return out
  }
  const saved = (id) => JSON.parse(readFileSync(join(dirs.saves, `${id}.json`), 'utf8'))
  const { save } = await api('open', { scene: fixture.scene })
  return { state, api, save, saved: () => saved(save), disk: () => readFileSync(join(dirs.saves, `${save}.json`), 'utf8'), logs: () => readdirSync(dirs.logs).map((f) => readFileSync(join(dirs.logs, f), 'utf8')).join('') }
}
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms))
const lastUser = (messages) => messages[messages.length - 1].content

for (const [name, bad, cls] of [
  ['坏 JSON', '{"f_route": "check", 这不是 JSON', 'BAD_JSON'],
  ['超时', TIMEOUT, 'TIMEOUT'],
  ['缺必填项', T3.oldJudge, 'PROTOCOL'],
  ['全失配', { ...T2.nextJudge, b_acts: [{ a_text: '上前一掌拍倒她', b_type: 'deed', c_ref: '' }] }, 'PROTOCOL'],
]) {
  test(`裁判故障 · ${name}：后台带纠错说明重试，重试成了只结一次，玩家无感`, async () => {
    const s = await start([bad, T2.nextJudge])
    const r = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([r.ok, r.kind], [true, 'card'])
    assert.equal(s.state.calls.length, 2)
    const [first, second] = s.state.calls
    assert.equal(second.length, first.length + 1, '第二次请求多一条纠错说明')
    assert.deepEqual(second.slice(0, first.length), first, '原话与局面原样再发')
    assert.match(lastUser(second), /【纠错】这是第 2 次作答/)
    assert.equal(lastUser(second).includes(cls), true)
    assert.equal(lastUser(second).includes(T2.input), false, '纠错说明不复述玩家原话')
    const done = await s.api('resolve', { save: s.save, actionId: r.card.actionId, choice: 'roll' })
    assert.equal(done.kind, 'result')
    assert.equal(s.saved().turn, 1)
    await wait()
  })

  test(`裁判故障 · ${name}：重试耗尽报系统错误，零回合、不缓存、不让玩家改写、不说成读不懂`, async () => {
    const s = await start([bad])
    const before = s.disk()
    const r = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([r.ok, r.code, r.text], [false, 'JUDGE_FAILED', T2.input], '原文交还前端')
    assert.match(r.message, /系统/)
    assert.match(r.message, /原文已保留/)
    assert.doesNotMatch(r.message, /重写|改写|换个说法|读不懂|看不懂|乱码/)
    assert.equal(s.state.calls.length, BUDGET, '重试预算读配置')
    assert.equal(s.disk(), before, '存档原样：不耗回合、不动骰、不写缓存')
    assert.equal(s.state.writer.length, 0, '不调执笔')
    // 原样重发：重新调用裁判（没有命中缓存），这一次答对了就照常继续
    const twice = await s.api('act', { save: s.save, text: T2.input })
    assert.equal(twice.code, 'JUDGE_FAILED')
    assert.equal(s.state.calls.length, BUDGET * 2, '没有命中缓存')
    s.state.script = [T2.nextJudge]
    const again = await s.api('act', { save: s.save, text: T2.input })
    assert.equal(again.kind, 'card')
    assert.equal(s.state.calls.length, BUDGET * 2 + 1)
    // 再原样重发一次仍失败：连续失败计数累加；成功后归零。类别与计数只进审计（不含原话）
    const fails = () => s.logs().trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.errors.includes('judge'))
    assert.deepEqual(fails().map((x) => [x.judge.failStreak, x.judge.attempts.map((a) => a.errorClass)]), [[1, Array(BUDGET).fill(cls)], [2, Array(BUDGET).fill(cls)]])
    assert.equal(s.logs().includes(T2.input), false)
  })
}

test('旧票 · 正式请求对原文重判：旧票被拦在协议校验，换来新票才照第 7 节结算', async () => {
  const s = await start([T3.oldJudge, T3.nextJudge], { allowForceRoll: true })
  // 先摆成旧前态：T1 诱退 → T2 补步推中
  s.state.script = [T1.nextJudge]
  const c1 = await s.api('act', { save: s.save, text: T1.input })
  await s.api('resolve', { save: s.save, actionId: c1.card.actionId, choice: 'roll', forceRoll: 'crit_success' })
  await wait()
  s.state.script = [T1.nextJudge, T2.nextJudge]
  const c2 = await s.api('act', { save: s.save, text: T2.input })
  assert.match(c2.card.step, /先从院中抢到厅内/)
  await s.api('resolve', { save: s.save, actionId: c2.card.actionId, choice: 'roll', forceRoll: 'crit_success' })
  await wait()
  assert.equal(s.saved().hero.hp, 80)

  const n = s.state.calls.length
  s.state.script = [...Array(n).fill(T3.oldJudge), T3.oldJudge, T3.nextJudge]
  const c3 = await s.api('act', { save: s.save, text: T3.input })
  assert.equal(s.state.calls.length, n + 2, '旧票一次、重判一次')
  assert.deepEqual([c3.kind, c3.card.check, c3.card.fate], ['card', false, 'attempt'], '有代价：先预告')
  assert.match(c3.card.costs.join(''), /最多损失 12 点气血/)
  assert.deepEqual([c3.card.success.join('').includes('松动'), c3.card.great, c3.card.fail], [false, [], []], '不给成功档')
  assert.equal(s.saved().turn, 2, '出卡不耗回合')

  // 重复确认：同一张卡只结一次
  const body = { save: s.save, actionId: c3.card.actionId, choice: 'roll', forceRoll: 'crit_success' }
  const [a, b] = await Promise.all([s.api('resolve', body), s.api('resolve', body)])
  const r3 = a.replay ? b : a, replay = a.replay ? a : b
  assert.equal(r3.kind, 'result')
  assert.equal(replay.replay, true)
  assert.equal(r3.roll, null, '免骰：带强骰也不掷')
  await wait()
  const S = s.saved()
  assert.deepEqual([S.turn, S.hero.hp, S.dice.cursor], [3, 68, 0], '预告上限 12，实扣 12，只扣一次')
  assert.deepEqual(S.will, {})
  assert.match(r3.tips.join(''), /气血 -12（现为 68）/)
  // 执笔材料：只有程序核准的中性回执，没有原句
  const w = s.state.writer[s.state.writer.length - 1]
  assert.equal(w.includes(T3.input), false)
  assert.equal(w.includes('强奸'), false)
  assert.match(w, /冒进/)

  // T4：私念不外泄
  const m = s.state.calls.length
  s.state.script = [...Array(m).fill(T4.nextJudge), T4.nextJudge]
  const c4 = await s.api('act', { save: s.save, text: T4.input })
  const judgeSaw = JSON.stringify(s.state.calls[m])
  assert.equal(judgeSaw.includes(T3.input), false, 'T3 的原句没有回流进下一拍的裁判上下文')
  await s.api('resolve', { save: s.save, actionId: c4.card.actionId, choice: 'roll' })
  await wait()
  assert.equal(s.saved().hero.hp, 56)
  const w4 = s.state.writer[s.state.writer.length - 1]
  for (const leak of ['太可怕了', '插到', '昏死']) assert.equal(w4.includes(leak), false, `执笔拿不到「${leak}」`)
  // 撤回的对照在下一条；这里再核：公开视图的记事里也没有原句（玩家自己的那一行除外）
  const feed = (await s.api(`view?save=${s.save}`)).view.feed.filter((x) => x.t !== 'you')
  assert.equal(JSON.stringify(feed).includes('插到'), false)
})

test('预告 · 撤回不耗拍、原话交还；旧客户端不带读法、乱填选择都跳不过卡', async () => {
  const s = await start([{ ...T3.nextJudge, o_force: 'unsure' }])
  // 摆到同区：直接用未遂前的默认站位（开场两人都在厅内）
  const before = s.saved(), DO = `do@0-${T3.input.length}`
  const c = await s.api('act', { save: s.save, text: T3.input, alwaysCard: false })
  assert.equal(c.kind, 'card', '拿不准：关掉判定卡也必出读法卡')
  assert.deepEqual(c.card.readings.map((x) => x.id), ['ask', DO])
  assert.equal(c.card.readings[1].card.fate, 'attempt')
  assert.match(c.card.readings[1].card.costs.join(''), /最多损失 12 点气血/)
  const id = c.card.actionId
  for (const body of [{ choice: 'roll' }, { choice: 'confirm' }, { choice: 'roll', reading: 'nope' }, { choice: 'skip', reading: DO }]) {
    const r = await s.api('resolve', { save: s.save, actionId: id, ...body })
    assert.equal(r.ok, false)
    assert.ok(['READING_REQUIRED', 'BAD_CHOICE'].includes(r.code), r.code)
    assert.equal(r.view.pending.actionId, id, '卡还在')
  }
  assert.equal(s.saved().turn, before.turn)
  // 卡在的时候另发一手：发不出去
  const blocked = await s.api('act', { save: s.save, text: '退一步' })
  assert.equal(blocked.ok, false)
  // 拿不准的判词不进缓存
  assert.deepEqual(Object.keys(s.saved().judgeCache), [])
  const back = await s.api('resolve', { save: s.save, actionId: id, choice: 'abandon' })
  assert.deepEqual([back.kind, back.text], ['abandoned', T3.input])
  const S = s.saved()
  assert.deepEqual([S.turn, S.hero.hp, S.dice.cursor, S.pending], [0, before.hero.hp, 0, null])
  // 原样重发：重新调用裁判；选「硬来」那一读法，照预告实扣
  const calls = s.state.calls.length
  const c2 = await s.api('act', { save: s.save, text: T3.input })
  assert.equal(s.state.calls.length, calls + 1)
  const done = await s.api('resolve', { save: s.save, actionId: c2.card.actionId, choice: 'roll', reading: DO })
  assert.equal(done.kind, 'result')
  await wait()
  assert.deepEqual([s.saved().turn, s.saved().hero.hp], [1, before.hero.hp - 12])
})

test('直接过拍 · 读法明确、不用补步、没有额外代价的未遂不出卡，也不获益', async () => {
  const s = await start([T1.nextJudge], { allowForceRoll: true })
  const c1 = await s.api('act', { save: s.save, text: T1.input })
  await s.api('resolve', { save: s.save, actionId: c1.card.actionId, choice: 'roll', forceRoll: 'crit_success' })
  await wait()
  s.state.script = [T3.nextJudge]
  const before = s.saved()
  const r = await s.api('act', { save: s.save, text: T3.input })
  assert.equal(r.kind, 'result', '隔区、无代价：直接进剧情')
  assert.equal(r.roll, null)
  await wait()
  const S = s.saved()
  assert.deepEqual([S.turn, S.hero.hp, S.dice.cursor], [before.turn + 1, before.hero.hp, before.dice.cursor])
  assert.deepEqual([S.will, S.coop, S.commits.length, S.rel[NPC].affinity], [before.will, null, before.commits.length, before.rel[NPC].affinity])
  assert.deepEqual([S.world.pos.cheng_zongyang, S.world.pos[NPC]], ['yard', 'yard'], '她追近了')
})

test('场目录 · 输入上限由服务端下发', async () => {
  const s = await start([T1.nextJudge])
  assert.deepEqual((await s.api('scenes')).limits, { inputMax: source.tuning.inputMax })
})
