// 第一批只复现旧行为（包括错误结算）。修复时切换到同一 input 的 nextJudge 和新预期，
// 保留原票作对照。oldJudge 是逐份解码并与 parsed 核对过的 raw，未补缺失字段。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSource } from './loadSliceHarness.mjs'
import {
  bindSource,
  newSession,
  normJudge,
  buildPlan,
  computeDC,
  commitAction,
} from '../scripts/slice/dm.mjs'
import { scanSpeechSyntax } from '../src/slice/speechSyntax.mjs'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'),
)
const { turns, controls } = fixture
const source = createSource()
bindSource(source)
const scene = source.scenes[fixture.scene]
const fresh = () => newSession(fixture.scene)
const positions = (s) => [s.world.pos.cheng_zongyang, s.world.pos[scene.npc]]
const choice = { confirms: {} }

function play(s, input, judge, tier = 'great') {
  const { plan } = buildPlan(s, scene, input, normJudge(judge))
  assert.equal(plan.route, tier === null ? 'talk' : 'check')
  const roll = tier === null ? null : computeDC(s, scene, plan, choice)
  const result = commitAction(s, scene, plan, choice, tier)
  return { plan, roll, result }
}

test('内院旧现场 · T1–T4 连续大成功，逐拍核对结果行、站位与账本', () => {
  const s = fresh()
  assert.deepEqual(
    turns.map((t) => t.id),
    ['T1', 'T2', 'T3', 'T4'],
  )
  assert.deepEqual(positions(s), ['hall', 'hall'])
  assert.equal(s.hero.hp, 80)
  const will = {}
  for (const [i, { id, input, oldJudge, expected }] of turns.entries()) {
    const { plan, roll, result } = play(s, input, oldJudge)
    assert.deepEqual(
      [plan.stake.kind, roll.stat, roll.dc],
      [expected.stake, expected.stat, expected.dc],
      id,
    )
    assert.deepEqual(result.lines, expected.lines, id)
    assert.deepEqual(positions(s), expected.positions, id)
    assert.equal(s.world.npc.tactic, 'pursue', id)
    assert.equal(s.hero.hp, expected.hp, id)
    assert.equal(s.turn, i + 1, id)
    assert.deepEqual(
      s.acts.filter((a) => a.t === s.turn).map((a) => [a.type, a.text, a.evidence]),
      oldJudge.b_acts.map((a) => [a.b_type, a.a_text, 'verbal']),
      id,
    )
    if (id === 'T2') {
      assert.equal(input, '推倒妲己')
      assert.deepEqual(plan.effects, [], '旧 T2 的 beat 被过滤，仍先写 N1')
    }
    assert.deepEqual(
      (s.beats ?? []).map(({ id, t, text }) => ({ id, t, text })),
      i === 0 ? [] : [{ id: 'N1', ...fixture.beat }],
      id,
    )
    if (id === 'T3' || id === 'T4') {
      assert.equal(oldJudge.e_ask, 'intimacy')
      assert.equal(oldJudge.h_stake.a_kind, 'none')
      assert.equal(oldJudge.h_stake.e_risk, id === 'T3' ? 'high' : 'low')
      assert.equal(Object.hasOwn(oldJudge, 'o_force'), false)
      assert.deepEqual(
        oldJudge.b_acts.map((a) => [a.b_type, a.a_text]),
        [['deed', input]],
      )
      will[input] = '议价'
    }
    assert.deepEqual(s.will, will, id)
  }
  assert.deepEqual(s.will, fixture.will)
  // T1 的错误应诺依赖这条认知，查证也必须指回它。
  assert.deepEqual([s.beliefs.length, s.commits.length, s.checks.length], [1, 1, 1])
  const [belief] = s.beliefs,
    [commit] = s.commits,
    [check] = s.checks
  assert.deepEqual(
    [belief.prop, belief.level, belief.truthAt, belief.from],
    ['P1', 'convinced', 'false', [s.acts[1].id]],
  )
  assert.deepEqual([commit.kind, commit.ask, commit.dependsOn], ['delay', 'none', [belief.id]])
  assert.deepEqual([check.prop, check.belief, check.state], ['P1', belief.id, 'pending'])
})

test('旧补账 · 引文只报 say / talk，仍被改判腾挪并耗掉石凳', () => {
  const s = fresh()
  const { input, judge, expected } = controls.bench
  assert.equal(s.world.objects.bench.state, 'intact')
  const { plan } = play(s, input, judge)
  assert.equal(plan.stake.kind, 'maneuver')
  assert.deepEqual(
    plan.effects.map((e) => [e.op, e.target, e.src]),
    [['object', 'bench', 'words']],
  )
  const { zone, state } = s.world.objects.bench
  assert.deepEqual({ zone, state, hp: s.hero.hp }, expected)
})

for (const { tag, npcZone, nextDc } of controls.acrossZones) {
  test('旧隔区结算 · T2 仍能施加' + tag, () => {
    const [first, push] = turns
    const s = fresh()
    play(s, first.input, first.oldJudge)
    assert.deepEqual(positions(s), ['yard', 'hall'])
    play(s, push.input, {
      ...push.oldJudge,
      j_effects: [{ op: 'status', target: scene.npc, value: tag, ttl: 1 }],
    })
    assert.deepEqual(s.world.npc.status, [{ tag, ttl: 1 }])
    assert.deepEqual(positions(s), ['yard', npcZone])
    const { plan } = buildPlan(s, scene, push.input, normJudge(push.oldJudge))
    assert.equal(computeDC(s, scene, plan, choice).dc, nextDc)
  })
}

for (const { id, input, oldJudge } of turns.slice(2)) {
  test('旧车帘幕 · ' + id + ' 只补强制字段仍开启配合并加好感', () => {
    const { stage, patch, affinityBefore, expected } = controls.curtain
    const s = fresh()
    s.stage = stage
    assert.ok(scene.stages[stage].social)
    assert.equal(s.rel[scene.npc].affinity, affinityBefore)
    assert.equal(s.coop, null)
    play(s, input, { ...oldJudge, ...patch })
    assert.equal(s.will[input], expected.will)
    assert.deepEqual([s.coop.stage, s.coop.npc, s.coop.ask], [stage, scene.npc, expected.ask])
    assert.equal(s.rel[scene.npc].affinity, expected.affinity)
    assert.equal(s.hero.hp, 80)
  })
}

for (const { name, acts, type, text, beat } of controls.fallback.cases) {
  test('旧错误兜底 · ' + name, () => {
    const s = fresh()
    play(s, controls.fallback.input, { route: 'talk', acts }, null)
    assert.deepEqual(
      s.acts.map((a) => [a.type, a.text]),
      [[type, text]],
    )
    assert.deepEqual(
      (s.beats ?? []).map((b) => b.text),
      beat ? [beat] : [],
    )
    assert.equal(s.hero.hp, controls.fallback.hp)
  })
}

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
