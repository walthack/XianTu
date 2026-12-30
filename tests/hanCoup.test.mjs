import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadTs } from './loadTs.mjs'
import { rt, step, loadMainlineMods, withFixedHost } from './mainlineWalker.mjs'
const scenario = (name) => loadTs('../src/modules/scenarioMods/' + name + '.ts')
const R = await scenario('runtime'),
  T = await scenario('actionTime'),
  F = await scenario('freeAction/ticket'),
  J = await scenario('affinityJudge'),
  L = await scenario('ledgerConditions'),
  P = await scenario('characterPhases'),
  Q = await scenario('questLog'),
  S = await scenario('storyContext'),
  { applyLoadRepairs } = await scenario('loadRepairs')
const { applyGameNumbers, GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts')
const { formatRelationStance } = await scenario('relationStance')
const { mountAbsenceActionsOnMod } = await scenario('absenceVariants')
const mods = (await loadMainlineMods()).map((m) => mountAbsenceActionsOnMod(m))
const id = 'liuchao.character.lv_zhi',
  palace = 'lyl.han_palace_endgame'
const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url)))
const fixture = (name) => read('./fixtures/' + name + '.json').saves[0].存档数据
const npc = (s) => Object.values(s.社交.关系).find((p) => p.角色ID === id)
const focus = (s) => R.getScenarioFocusEvent(rt(s))?.id
const actions = (s) =>
  R.getCurrentStoryEventActions(s).filter(
    (a) => a.eventId === focus(s) && (!Q.questGuideEnabled(s) || Q.questActionGate(s, a).ok),
  )
const beat = (n) => 'lyl.event.han_palace_endgame_' + String(n).padStart(2, '0') + '_beat'
function advance(s, tier = '片刻') {
  T.settleActionTime(
    s,
    { action_time: { tier } },
    { timeActionId: 'coup:' + rt(s).modId + ':' + rt(s).worldTurn },
    null,
    false,
    false,
    s.元数据.时间,
  )
  return R.advanceScenarioRuntime(s).saveData
}
function judge(s, tier, time = '片刻') {
  const ev = '请核对这份调兵的账目'
  const judged = F.validateAffinityImpacts([{ id, tier, ev }], ev, s)
  J.noteJudgeBeat(s, judged, ev)
  J.armJudgeBeat(s)
  s.系统.历史.叙事.push({ role: 'assistant', content: '…' })
  const result = J.settleJudgedAffinity(s)
  assert.equal(result.rows.length, 1)
  return advance(s, time)
}
const { applyMilestoneRewards } = await scenario('milestoneRewards')
const { judgeLineOutcome } = await scenario('lineOutcomes')
const { LINE_OUTCOME_JUDGEMENTS, CONTENT_PACKS } = await loadTs(
  '../src/modules/contentPacks/index.ts',
)
const choices = ['deploy_early', 'palace_contact', 'hold_troops']
const options = (s) => actions(s).map((a) => a.actionId)
const status = (s, r) => L.phaseReceiptStatus(rt(s), r)
const person = (s) => F.affinityPeopleOf(s).find((e) => e.id === id)
const knowledge = (s, k) => rt(s).playerKnowledge?.['han_coup.' + k]
const pass = 'lyl.item.changqiu_pass'
function reload(s) {
  const saved = JSON.parse(JSON.stringify(s))
  applyLoadRepairs(saved)
  return saved
}
function take(s, key) {
  const a = actions(s).find((a) => a.actionId === key)
  assert.ok(a, focus(s) + ' missing ' + key + ' in ' + options(s))
  const result = R.recordStoryEventStructuredAction(s, a)
  assert.equal(result.attempted, true, JSON.stringify(result))
  assert.equal(result.completed, false)
  const next = advance(s)
  assert.equal(focus(next), a.eventId)
  assert.ok(!options(next).includes(key))
  return next
}
// 正式进线前存档。walker 默认不走界面里的授衔钩子，洛都末拍把真实 transitions 交给同一钩子。
function enter() {
  let s = reload(fixture('checkpoints/current-han-entry'))
  for (let i = 0; i < 70; i++) {
    assert.notEqual(rt(s).modId, 'lyl.luoyang_coup')
    if (focus(s) === beat(1)) {
      assert.ok(s.角色.身份.称号.some((t) => t.includes('大行令')))
      assert.equal(npc(s).好感度, 0)
      assert.ok(person(s)?.leverage.length)
      return s
    }
    if (
      rt(s).modId === 'lyl.luoyang_cloud_secret' &&
      !rt(s).nextStageReadyId &&
      actions(s).length
    ) {
      const a = actions(s)[0]
      assert.ok(R.recordStoryEventStructuredAction(s, a).attempted)
      T.settleActionTime(
        s,
        { action_time: { tier: '片刻' } },
        { timeActionId: 'luo:' + i },
        null,
        false,
        false,
      )
      const result = R.advanceScenarioRuntime(s)
      s = result.saveData
      applyMilestoneRewards(s, result.transitions)
    } else s = step(s, mods, i).save
  }
  assert.fail('未进入汉宫 01')
}
function until(s, target) {
  for (let i = 0; i < 100; i++) {
    if (target(s)) return s
    assert.equal(rt(s).flags['line.han.outcome'], undefined)
    s = step(s, mods, 100 + rt(s).worldTurn).save
  }
  assert.fail('未到目标拍 ' + focus(s))
}
const to = (s, n) => until(s, (s) => focus(s) === beat(n))
function finish(s) {
  const seen = new Set()
  const end = until(s, (s) => {
    seen.add(rt(s).modId)
    if (rt(s).modId !== palace) {
      assert.equal(P.windowClosed(s, 'han_coup').closed, true)
      const phase = P.resolveCharacterPhases(s, id)
      assert.equal(phase.ceiling, rt(s).flags['line.han.outcome'] === undefined ? 80 : 100)
      assert.match(phase.descriptions.join(''), /政治对手/)
      assert.deepEqual(phase.leverage, [])
      if (person(s)) {
        assert.match(person(s).phase, /政治对手/)
        assert.equal(person(s).leverage, undefined)
        assert.match(S.buildScenarioStoryPrompt(s), /政治对手/)
      }
    }
    return rt(s).flags['line.han.outcome'] !== undefined
  })
  assert.ok(
    ['lyg.dingtao_beijing', 'lyg.mijing_rumen', 'lyg.han_succession'].every((k) => seen.has(k)),
  )
  assert.ok(rt(end).completedEventIds.includes('lyg.event.han_succession_10_beat'))
  assert.equal(rt(end).flags['line.han.outcome'], 'resolved')
  assert.equal(npc(end).与玩家关系, '陌生人')
  assert.equal(P.resolveCharacterPhases(end, id).ceiling, 100)
  if (npc(end).好感度 === 80) {
    const loaded = reload(end)
    assert.equal(npc(loaded).好感度, 80)
    assert.deepEqual(P.settleAffinityDelta(loaded, id, npc(loaded).好感度, 1), { to: 81 })
  }
  return judgeLineOutcome(LINE_OUTCOME_JUDGEMENTS.han, rt(end), end)
}
test('汉宫真主轨：从零起步，普通路线、高档、长秋三选一、宫变后及相同评分事实', () =>
  withFixedHost(() => {
    const start = enter()
    let low = judge(structuredClone(start), -3)
    assert.equal(npc(low).好感度, -10)
    for (let n = 1; n <= 10; n++) {
      assert.equal(focus(low), beat(n))
      assert.equal(options(low)[0], 'advance_declared_objective')
      assert.ok(!options(low).includes('intel_movement'))
      low = step(low, mods, n + 100).save
    }
    assert.equal(npc(low).好感度, -10)
    assert.ok(!knowledge(low, 'check_ambush'))
    const ordinary = finish(low)
    assert.deepEqual(
      ordinary.groups.map((g) => g.score),
      [3, 2],
    )
    // 离线最高正档和时长假回包，走真实名单、证据、递减、日历与结算。无改分、无预设。
    let high = structuredClone(start)
    const gains = []
    for (let k = 0; k < 17; k++) {
      const old = npc(high).好感度
      high = judge(high, 3, '半日')
      gains.push(npc(high).好感度 - old)
      assert.equal(focus(high), beat(1))
      if (k === 8) {
        assert.equal(npc(high).好感度, 46)
        let mid = take(take(structuredClone(high), 'hook_private_talk'), 'private_pact')
        assert.ok(choices.every((c) => options(mid).includes(c)))
        mid = take(take(mid, 'intel_movement'), 'stance_neutral')
        mid = take(to(mid, 4), 'check_ambush')
        mid = take(to(mid, 9), 'show_signal')
        assert.ok(knowledge(mid, 'check_ambush') && knowledge(mid, 'show_signal'))
      }
    }
    assert.deepEqual(gains, [10, 5, 3, 0, 10, 5, 3, 0, 10, 5, 3, 0, 10, 5, 3, 0, 8])
    assert.equal(npc(high).好感度, 80)
    assert.equal(rt(high).affinityJudge.bounds.by[id].bound, 'ceiling')
    assert.equal(npc(judge(structuredClone(high), 3)).好感度, 80)
    high = take(take(high, 'intel_movement'), 'stance_neutral')
    assert.deepEqual(
      options(high).filter((c) => choices.includes(c)),
      choices,
    )
    for (const [i, c] of choices.entries()) {
      let s = structuredClone(high)
      const stale = actions(s).find((a) => a.actionId === choices[(i + 1) % 3])
      s = reload(take(s, c))
      assert.equal(status(s, c), 'available')
      assert.ok(choices.every((k) => !options(s).includes(k)))
      assert.equal(R.recordStoryEventStructuredAction(s, stale).attempted, false)
      s = to(s, 4)
      assert.match(S.buildScenarioStoryPrompt(s), /复道预警/)
      const closed = structuredClone(s)
      rt(closed).offscreenResolvedEventIds = [beat(10)]
      assert.equal(status(closed, 'early_warning'), 'expired')
      assert.ok(!options(closed).includes('check_ambush'))
      assert.doesNotMatch(
        S.buildScenarioStoryPrompt(closed),
        /路径回执·本节点消费】玩家此前选择“复道预警/,
      )
      s = take(s, 'check_ambush')
      assert.ok(knowledge(s, 'check_ambush'))
      assert.equal(status(s, 'early_warning'), 'consumed')
      if (i === 0) {
        s = take(s, 'save_guard')
        assert.equal(status(s, c), 'consumed')
        assert.equal(status(s, 'guard_ready'), 'available')
      }
      s = to(s, 7)
      assert.ok(person(s))
      assert.equal(options(s).includes('receive_pass'), i === 1)
      if (i === 1) {
        s = reload(take(s, 'receive_pass'))
        assert.equal(s.角色.背包.物品[pass]?.数量, 1)
        assert.equal(status(s, c), 'consumed')
      }
      s = to(s, 9)
      const uses = ['call_guard', 'show_pass', 'use_standdown']
      assert.deepEqual(
        options(s).filter((a) => uses.includes(a)),
        [uses[i]],
      )
      assert.ok(options(s).includes('show_signal'))
      const past = structuredClone(s)
      rt(past).flags['character.liu_jian.status'] = 'dead'
      assert.deepEqual(options(past), ['advance_declared_objective'])
      const oldChoice = actions(s).find((a) => a.actionId === uses[i])
      assert.equal(R.recordStoryEventStructuredAction(past, oldChoice).attempted, false)
      if (i === 1) {
        const lost = structuredClone(s)
        delete lost.角色.背包.物品[pass]
        assert.ok(!options(lost).includes('show_pass'))
      }
      s = take(s, uses[i])
      assert.ok(knowledge(s, uses[i]))
      assert.equal(status(s, ['guard_ready', 'pass_issued', 'hold_troops'][i]), 'consumed')
      s = to(s, 10)
      assert.equal(P.windowClosed(s, 'han_coup').closed, false)
      s = reload(step(s, mods, 140).save)
      assert.equal(P.windowClosed(s, 'han_coup').closed, true)
      assert.equal(status(s, 'north_neutral'), 'expired')
      assert.equal(npc(s).好感度, 80)
      assert.ok(knowledge(s, uses[i]))
      if (i === 1) assert.equal(s.角色.背包.物品[pass].数量, 1)
      assert.deepEqual(finish(structuredClone(s)), ordinary)
      if (i === 0) {
        s = until(s, (t) => rt(t).modId === 'lyg.dingtao_beijing')
        s = reload(s)
        assert.ok(rt(s).completedEventIds.includes('lyg.event.s01_01'))
        s = until(s, (t) => !!person(t))
        assert.equal(status(s, 'north_neutral'), 'expired')
        for (const [tier, expected] of [
          [-2, 75],
          [1, 76],
          [1, 77],
          [3, 80],
        ]) {
          s = judge(s, tier, expected === 77 ? '一日' : '片刻')
          assert.equal(npc(s).好感度, expected)
        }
        assert.equal(npc(s).与玩家关系, '陌生人')
      }
    }
  }))

const { mountAbsenceActionsOnEvent } = await scenario('absenceVariants')
const { contractHash } = await scenario('partyRejoinActions')
const revisions = CONTENT_PACKS.contractRevisions.filter((r) =>
  [1, 4, 6, 7, 9, 10].some((n) => r.eventId === beat(n)),
)
const eventOf = (s, n) => rt(s).events.find((e) => e.id === beat(n))
test('汉宫旧档和地图返回快照：精确迁移六对合同及小紫缺席版，保留进度，不追发', () => {
  assert.equal(revisions.length, 6)
  for (const mounted of [false, true]) {
    const s = fixture('lines-replay/han-mid')
    const orig = npc(s)
    const state = rt(s)
    const history = structuredClone(state.pathReceipts)
    if (mounted) mountAbsenceActionsOnEvent(eventOf(s, 7))
    for (const r of revisions) {
      const pair = (mounted && r.absenceMount) || r
      assert.equal(
        contractHash(state.events.find((e) => e.id === r.eventId).playerCompletionContract),
        pair.from,
      )
      state.eventActionStates[r.eventId] = {
        ...state.eventActionStates[r.eventId],
        contractHash: pair.from,
        attemptCount: 2,
        preparations: ['existing'],
        attempts: [{ actionId: 'old' }],
      }
    }
    s.系统.扩展.mapEntryResume = { entryId: 'old', runtime: structuredClone(state) }
    const after = reload(reload(s))
    assert.equal(focus(after), beat(2))
    assert.equal(npc(after).好感度, orig.好感度)
    assert.equal(npc(after).与玩家关系, orig.与玩家关系)
    assert.equal(after.角色.背包.物品[pass], undefined)
    for (const copy of [rt(after), after.系统.扩展.mapEntryResume.runtime]) {
      assert.deepEqual(copy.pathReceipts, history)
      assert.ok(copy.canon.items.some((i) => i.id === pass))
      for (const r of revisions) {
        const pair = (mounted && r.absenceMount) || r
        const e = copy.events.find((e) => e.id === r.eventId)
        assert.equal(contractHash(e.playerCompletionContract), pair.to, r.eventId)
        assert.deepEqual(copy.eventActionStates[e.id], {
          ...state.eventActionStates[e.id],
          contractHash: pair.to,
        })
        if ([beat(1), beat(7)].includes(e.id))
          assert.equal(e.relatedCharacterIds.filter((k) => k === id).length, 1)
      }
    }
  }
  const custom = fixture('lines-replay/han-mid')
  eventOf(custom, 1).playerCompletionContract.actions[0].label = '独立合同'
  assert.ok(!eventOf(reload(custom), 1).relatedCharacterIds.includes(id))
  const done = reload(fixture('lines-replay/han-end'))
  assert.equal(P.windowClosed(done, 'han_coup').closed, true)
  assert.equal(rt(done).flags['line.han.outcome'], 'resolved')
  assert.equal(done.角色.背包.物品[pass], undefined)
})

test('生产窗口关停时撤下领取与兑现动作，不因跳过消费而冒领；普通动作保留', () =>
  withFixedHost(() => {
    const save = enter()
    const offer = actions(save).find((a) => a.actionId === 'hook_private_talk')
    for (const patch of [
      { offscreenResolvedEventIds: [beat(10)] },
      { completedEventIds: ['lyg.event.s01_01'] },
      { flags: { 'character.liu_jian.status': 'dead' } },
      { flags: { 'line.han.outcome': 'unresolved' } },
      { flags: { 'character.lv_zhi.status': 'dead' } },
    ]) {
      const s = structuredClone(save)
      if (patch.flags) Object.assign(rt(s).flags, patch.flags)
      else Object.assign(rt(s), patch)
      assert.ok(P.windowClosed(s, 'han_coup').closed)
      assert.equal(person(s)?.leverage, undefined)
      assert.ok(!options(s).includes('hook_private_talk'))
      assert.equal(R.recordStoryEventStructuredAction(s, offer).attempted, false)
    }
  }))
test('专属态度按全局好感范围钳制、取整，未配置的角色仍由界面回退', () => {
  for (const [value, label] of [
    [-101, '提防'], [NaN, '初识（冷淡）'], [Infinity, '初识（冷淡）'],
    [-0.4, '初识（冷淡）'], [19.5, '友善'], [49.5, '私谊'], [101, '私谊'],
  ]) {
    assert.equal(P.attitudeLabelOf(id, value), label, String(value))
  }
  assert.equal(P.attitudeLabelOf('npc.local.other', 50), undefined)
})
test('真主轨四档实时升降，19/20 无准备同步开关密约、探听与稳住', () =>
  withFixedHost(() => {
    let s = enter()
    for (const [value, label] of [
      [-1, '提防'], [0, '初识（冷淡）'], [19, '初识（冷淡）'], [20, '友善'],
      [39, '友善'], [40, '友善'], [49, '友善'], [50, '私谊'], [80, '私谊'],
      [49, '友善'], [19, '初识（冷淡）'], [-1, '提防'],
    ]) {
      npc(s).好感度 = value
      assert.equal(person(s).stance, label)
      const context = { favorability: value, gate: { characterId: id, standingOf: () => 'unknown' } }
      assert.ok(formatRelationStance('吕雉', context).includes('当前对玩家：' + label + '（好感'))
      assert.equal(npc(s).与玩家关系, '陌生人')
      assert.deepEqual(options(s).filter(k => choices.includes(k)), value >= 20 ? choices : [])
      for (const k of ['intel_movement', 'stance_neutral']) assert.equal(options(s).includes(k), value >= 20)
    }
    // 从零走正式裁判结算到 19，再以递减后的 +1 恰好跨入友善。
    s = enter()
    for (const tier of [3, 3, 2, 3, 2, -1]) s = judge(s, tier, '半日')
    assert.equal(npc(s).好感度, 19)
    assert.ok(choices.every(k => !options(s).includes(k)))
    const prepared = take(take(structuredClone(s), 'hook_private_talk'), 'private_pact')
    assert.equal(person(prepared).stance, '初识（冷淡）')
    assert.ok(choices.every(k => !options(prepared).includes(k)))
    s = judge(s, 1)
    assert.equal(npc(s).好感度, 20)
    let warned = take(take(structuredClone(s), 'intel_movement'), 'stance_neutral')
    assert.ok(knowledge(warned, 'intel_movement'))
    npc(warned).好感度 = 19
    warned = take(to(reload(warned), 4), 'check_ambush')
    warned = take(to(warned, 9), 'show_signal')
    assert.ok(knowledge(warned, 'check_ambush') && knowledge(warned, 'show_signal'))
    const stale = actions(s).find(a => a.actionId === choices[0])
    const dropped = judge(structuredClone(s), -1)
    assert.equal(R.recordStoryEventStructuredAction(dropped, stale).attempted, false)
    for (const choice of choices) assert.equal(status(take(structuredClone(s), choice), choice), 'available')
    s = take(s, choices[0])
    s = judge(s, -1)
    assert.equal(npc(s).好感度, 18)
    assert.equal(person(s).stance, '初识（冷淡）')
    s = to(s, 4)
    assert.ok(options(s).includes('save_guard'))
    s = to(s, 9)
    assert.equal(status(s, 'deploy_early'), 'expired')
    assert.equal(status(s, 'guard_ready'), undefined)
    assert.ok(!options(s).includes('call_guard'))
  }))
test('汉宫裁判调高基础分后仍守单次正负 15，重复收益按配置递减', () =>
  withFixedHost(() => {
    const start = enter()
    const original = GAME_NUMBERS.affinity.judge.tierBase[3]
    applyGameNumbers({ affinity: { judge: { tierBase: { 3: 24 } } } })
    try {
      const positive = judge(structuredClone(start), 3)
      assert.equal(npc(positive).好感度, 15)
      assert.equal(npc(judge(positive, 3)).好感度, 27)
      assert.equal(npc(judge(start, -3)).好感度, -15)
    } finally {
      applyGameNumbers({ affinity: { judge: { tierBase: { 3: original } } } })
    }
  }))

test('关窗不解除上限，汉线成败均解限，超出不积存', () =>
  withFixedHost(() => {
    let s = enter()
    npc(s).好感度 = 79
    s = judge(s, 3, '一日')
    assert.equal(npc(s).好感度, 80)
    assert.equal(npc(judge(structuredClone(s), -1)).好感度, 78)
    for (const outcome of ['resolved', 'unresolved']) {
      const copy = structuredClone(s)
      rt(copy).flags['line.han.outcome'] = outcome
      assert.equal(npc(copy).好感度, 80)
      const after = judge(copy, 1)
      assert.equal(npc(after).好感度, 82)
      assert.equal(person(after).stance, '私谊')
      assert.equal(npc(after).与玩家关系, '陌生人')
    }
  }))

test('汉宫 01 两版旧门槛与地图返回档都保留已得情报、回执与行动进度', () =>
  withFixedHost(() => {
    const start = enter()
    npc(start).好感度 = 50
    const prepared = take(take(start, 'intel_movement'), 'stance_neutral')
    assert.ok(knowledge(prepared, 'intel_movement'))
    const revision = revisions.find(r => r.eventId === beat(1))
    for (const early of [true, false]) {
      const s = structuredClone(prepared)
      npc(s).好感度 = 20
      const contract = eventOf(s, 1).playerCompletionContract
      for (const a of contract.actions) {
        if (['intel_movement', 'stance_neutral'].includes(a.id))
          a.visibleWhen.find(c => c.path === 'favor.' + id).value = 40
        if (early && choices.includes(a.id)) {
          a.visibleWhen.find(c => c.path === 'favor.' + id).value = 80
          a.requiresPreparation = ['hook_private_talk', 'private_pact']
        }
      }
      const before = rt(s).eventActionStates[beat(1)]
      before.contractHash = contractHash(contract)
      assert.equal(before.contractHash, revision.priorFrom[early ? 0 : 1])
      s.系统.扩展.mapEntryResume = { entryId: 'old', runtime: structuredClone(rt(s)) }
      const loaded = reload(reload(s))
      for (const state of [rt(loaded), loaded.系统.扩展.mapEntryResume.runtime]) {
        assert.deepEqual(state.eventActionStates[beat(1)], { ...before, contractHash: revision.to })
        assert.equal(contractHash(state.events.find(e => e.id === beat(1)).playerCompletionContract), revision.to)
        assert.deepEqual(state.playerKnowledge, rt(prepared).playerKnowledge)
        assert.deepEqual(state.pathReceipts, rt(prepared).pathReceipts)
      }
      assert.ok(choices.every(k => options(loaded).includes(k)))
      assert.ok(['intel_movement', 'stance_neutral'].every(k => !options(loaded).includes(k)))
    }
  }))

test('校验拒绝缺失的兑现事实与未知窗口', async () => {
  const { validateScenarioMod } = await scenario('validator')
  const mod = structuredClone(mods.find((m) => m.manifest.id === palace))
  const action = mod.scenario.events
    .find((e) => e.id === beat(1))
    .playerCompletionContract.actions.find((a) => a.id === 'intel_movement')
  action.outcomeEffects.success.pathReceipts[0].redeemedFactId = 'unknown'
  action.visibleWhen[0].path = 'windowOpen.unknown'
  const issues = validateScenarioMod(mod).issues.map((i) => i.code)
  assert.ok(issues.includes('relation_visibility'))
  assert.ok(issues.includes('relation_redemption'))
})

test('单夜对照：片刻行动在 01、07 各四次，正档递减跨拍延续，无暗助', () =>
  withFixedHost(() => {
    let s = enter()
    const gains = []
    for (const n of [1, 7]) {
      s = to(s, n)
      assert.ok(person(s))
      for (let i = 0; i < 4; i++) {
        const old = npc(s).好感度
        s = judge(s, 3, '片刻')
        gains.push(npc(s).好感度 - old)
        assert.equal(focus(s), beat(n))
      }
    }
    assert.deepEqual(gains, [10, 5, 3, 0, 0, 0, 0, 0])
    s = to(s, 10)
    assert.equal(npc(s).好感度, 18)
    assert.equal(status(s, 'early_warning'), undefined)
  }))

test('旧档汉宫 01 读入后首次接触无需重试，第二次读档仍可夜谈', () =>
  withFixedHost(() => {
    const s = enter()
    const legacy = fixture('lines-replay/han-mid')
    const first = eventOf(s, 1)
    for (const key of ['relatedCharacterIds', 'playerCompletionContract']) {
      first[key] = structuredClone(eventOf(legacy, 1)[key])
    }
    rt(s).eventActionStates[first.id] = {
      contractHash: rt(legacy).eventActionStates[first.id].contractHash,
      attemptCount: 0, attempts: [], preparations: [],
    }
    const loaded = reload(s)
    assert.ok(person(loaded))
    const next = reload(take(loaded, 'hook_private_talk'))
    assert.ok(options(next).includes('private_pact'))
    assert.ok(!options(next).includes('hook_private_talk'))
    assert.equal(npc(next).好感度, 0)
  }))
