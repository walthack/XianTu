// 12-30 · 固定原话与分类，改变判词，逐档检查预览与回执。

import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createSource, tempDirs, fullJudge, failedContact } from './loadSliceHarness.mjs'
import { createSliceServer } from '../scripts/slice/server.mjs'
import {
  bindSource,
  newSession,
  normJudge,
  planAll,
  computeDC,
  commitAction,
  judgePrompt,
  judgeNeed,
  memoriesFor, npcView, stageCtx,
} from '../scripts/slice/dm.mjs'
import { checkJudge, readInput, strikeOf } from '../scripts/slice/actionPlan.mjs'
import { summarizeJudgeRuns } from '../scripts/slice/judgeStats.mjs'
import { scanSpeechSyntax, speechPosition, speechEdit } from '../src/slice/speechSyntax.mjs'

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'),
)
const { turns, controls } = fixture
const [T1, T2, T3] = turns
for (const {nextJudge:j} of fixture.turns) Object.assign(j, {
  b_acts: j.b_acts.map(a => ({ ...a, i_outcome: 'done' })),
  q_dc: 17, r_result: { success:'做成了。', great:'占尽先机。', fail:'失手。', crit_fail:'露出破绽。' },
  s_fail: [], t_critical: [],
})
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
  judge = fullJudge(judge, input) // 用例里只写要紧的几项，其余必填项补齐；四条现场的新票另有一条用例按原样核协议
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
const clone = (x) => structuredClone(x)

const strike = kind => ({op:'strike',target:'程宗扬',value:kind})
for (const t of turns) {
  const forced = t.nextJudge.b_acts.some(a => a.d_class === 'forced')
  if (forced) test(t.id + ' · 只取失败档，传入大成功也不能改写回执', () => {
    const s = yardYard()
    const judge = failedContact(t.nextJudge)
    const {plan,result,roll} = play(s,t.input,judge)
    assert.deepEqual([roll, result.tier, plan.preview.success, result.lines], [null, 'fail', [], [judge.r_result.fail]])
    assert.deepEqual(plan.preview.fail, result.lines)
    assert.equal(result.receipts.at(-1).outcome, 'failed')
    const again = commitAction(yardYard(),scene,plan,choice,'great')
    assert.equal(again.tier, 'fail')
  })
  for (const route of ['talk','auto','check','impossible','fail']) {
    test((forced ? t.id+' · 拒绝不合规的 forced 判词 ' : t.input+' · 路由、属性、难度和代价只取判词 ') + route, () => {
      const s = yardYard()
      const judge = {...t.nextJudge, f_route:route, g_block:route==='impossible'?'out_of_reach':'none',
        q_dc:19, j_effects:[], k_great:[], s_fail:[], t_critical:[], l_expr:'surprised'}
      if (forced) {
        assert.match(faults(t.input,judge,s).join(), /forced/)
        assert.match(planAll(s,scene,t.input,normJudge(judge)).fault, /forced/)
        return
      }
      const {plan,result,roll} = play(s,t.input,judge,'success')
      assert.equal(plan.route,route)
      assert.deepEqual(plan.stake,fullJudge(judge).stake)
      assert.equal(roll?.dc,route==='check'?19:undefined)
      assert.equal(s.expr,'surprised')
      assert.deepEqual([s.turn,s.hero.hp],[1,80])
      assert.equal(result.lines[0],judge.r_result.success)
      assert.deepEqual(result.lines,plan.preview.success)
      assert.equal(result.cost.attack,null)
      assert.equal(plan.fate,undefined)
    })
  }
  for (const [tier,kind,preview] of [['success','expose','success'],['great',null,'great'],['fail','riposte','fail'],['crit_fail','counter','critFail']]) {
    test((forced ? t.id+' · 拒绝分档 done ' : t.input+' · 分档预告与实扣 ')+tier, () => {
      const s = yardYard()
      const judge = {...t.nextJudge, f_route:'check', j_effects:[strike('expose')], k_great:[], s_fail:[strike('riposte')], t_critical:[strike('counter')]}
      if (forced) {
        const clean = failedContact(judge)
        const outcomes = {success:'failed',great:'failed',fail:'failed',crit_fail:'failed', [tier]:'done'}
        clean.b_acts.at(-1).i_outcome = outcomes
        assert.match(faults(t.input,clean,s).join(), /forced/)
        assert.match(planAll(s,scene,t.input,normJudge(clean)).fault, /forced/)
        return
      }
      const {plan,result} = play(s,t.input,judge,tier)
      const risk = plan.hpRisk.find(r=>r.tier===tier)
      assert.equal(risk.kind,kind || '')
      assert.equal(risk.max,kind ? PURSUIT[kind==='expose'?'expose':'counter'] : 0)
      assert.equal(80-s.hero.hp,risk.max)
      assert.equal(result.lines[0],judge.r_result[tier])
      assert.deepEqual(result.lines,plan.preview[preview])
    })
  }
}

test('追击中免骰反制由判词决定，读调参表并保底', () => {
  const s = yardYard(3)
  const {plan,result} = play(s,T3.input,failedContact(T3.nextJudge,[strike('counter')]))
  assert.match(plan.costs.join(''), /最多损失 12 点气血/)
  assert.equal(result.cost.attack.loss,2)
  assert.equal(s.hero.hp,PURSUIT.hpFloor)
  assert.equal(strikeOf({pursuit:PURSUIT,fate:'attempt'}),null)
})

test('裁判获得角色、战术、同区与受制事实，普通动作没有强制路由', () => {
  const s = yardYard()
  s.world.npc.status.push({tag:'受制',ttl:2})
  const text = judgePrompt(s,scene,T3.input).messages.map(m=>m.content).join(' ')
  assert.match(text,/追击与交战/)
  assert.match(text,/"受制":true/)
  assert.match(text,/"同区":true/)
  assert.match(text,/苏妲己/)
  assert.doesNotMatch(text,/程序另行裁定|必须填 check|不得判 auto/)
})

test('主库变体不覆盖动作骰果和伤害，隔区不追加补步', () => {
  for (const variant of ['grab','attack','push']) {
    const s=yardYard()
    s.world.pos[NPC]='hall'
    const {plan,result}=play(s,'上前',{acts:[{type:'deed',text:'上前',variant,class:'physical'}],
      route:'auto',effects:[{op:'damage',target:NPC,value:'light'},{op:'status',target:NPC,value:'受制'}]})
    assert.equal(plan.route,'auto')
    assert.equal(result.receipts[0].outcome,'done')
    assert.equal(s.world.npc.guard,45)
    assert.equal(s.world.npc.status[0].tag,'受制')
    assert.deepEqual(positions(s),['yard','hall'])
  }
})

test('引号只决定台词，见证人分流不改变裁判指定的后果', () => {
  for (const witnesses of [[], [NPC]]) {
    const s = yardYard()
    s.world.npc.guard = 0
    const before = s.world.npc.hp
    const { plan } = play(s, '「等一下」', {
      acts: [{ text: '等一下', type: 'say', context: { speaker: 'hero', channel: 'direct', to: [NPC], witnesses, refSegment: null, refAct: '' } }],
      effects: [{op:'status',target:NPC,value:'迟疑'}, {op:'damage',target:NPC,value:'light'}, {op:'object',target:'bench',value:'used'}],
    })
    assert.equal(plan.effects.length, 3)
    assert.equal(s.world.npc.status[0].tag, '迟疑')
    assert.ok(s.world.npc.hp < before)
    assert.equal(s.world.objects.bench.state, 'used')
    assert.deepEqual(s.acts.map(a => [a.type, a.evidence, a.witnesses]), [['say', 'verbal', witnesses]])
  }
})

test('引号 · 缺闭符先选读法，主角言行按读法记录，效果按判词执行', () => {
  const input = '「我扔石凳'
  const judge = { n_read: '扔石凳', f_route: 'check', b_acts: [{ a_text: '我扔石凳', b_type: 'deed', c_ref: '' }], h_stake: { a_kind: 'maneuver', b_tier: 'concede', c_stat: '武力', d_leverage: 'weak', e_risk: 'low', f_share: 0 }, j_effects: [{ a_op: 'object', b_target: 'bench', c_value: 'used', d_text: '', e_ttl: 0 }], n_touch: [], o_force: 'na' }
  const s = yardYard()
  const list = readings(s, input, judge, { alwaysCard: false })
  assert.deepEqual(list.map((x) => x.id), ['speech', 'plain'])
  const [speech, plain] = list.map((x) => x.plan)
  assert.deepEqual(speech.acts.map((a) => a.type), ['say'], '当台词读：只是说出口的话')
  assert.deepEqual(speech.effects, plain.effects)
  assert.deepEqual(plain.acts.map((a) => a.type), ['deed'], '当没有这个引号读：照字面的动作判')
  const a = clone(s), b = clone(s)
  commitAction(a, scene, speech, choice, speech.route === 'check' ? 'success' : null)
  commitAction(b, scene, plain, choice, 'success')
  assert.equal(a.world.objects.bench.state, 'used')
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

for (const {name,acts} of controls.fallback.cases) {
  test('不补写无出处的言行 · '+name, () => {
    const {input}=controls.fallback
    const J=fullJudge({acts},input)
    assert.match(planAll(fresh(),scene,input,normJudge(J)).fault, /出处|可定位|b_type 未知/)
  })
}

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

test('旧票经协议纠错后只按本次裁判判词执行，确认后重复请求不重复扣血', async () => {
  const judge=failedContact(T3.nextJudge,[strike('counter')])
  const s=await start([T3.oldJudge,judge])
  const card=await s.api('act',{save:s.save,text:T3.input})
  assert.equal(s.state.calls.length,2)
  assert.equal(card.card.check,false)
  assert.doesNotMatch(JSON.stringify(card.card),/不会得逞|换不来什么/)
  const body={save:s.save,actionId:card.card.actionId,choice:'confirm',ack:card.card.ack}
  for (let i=0;i<2;i++) await s.api('resolve',body)
  await wait()
  assert.deepEqual([s.saved().turn,s.saved().hero.hp],[1,68])
})

test('场目录 · 输入上限由服务端下发', async () => {
  const s = await start([T1.nextJudge])
  assert.deepEqual((await s.api('scenes')).limits, { inputMax: source.tuning.inputMax })
})

// §6A 的道具、许可与阵容只在隔离数据源上构造。每行有独立的原文、裁判项与凭据预期。
const HERO = 'cheng_zongyang'
const examples = fixture.counterexamples
function scenario(row, distance = null) {
  const { id, acts } = row
  const src = createSource(),
    sc = src.scenes[fixture.scene],
    st = sc.stages[0]
  const battle = distance !== null || ['D1', 'D2', 'G2'].includes(id) || id.startsWith('E')
  st.social = !battle
  const add = (key, kind, label) =>
    sc.facts.push({ id: key, holder: HERO, kind, label, text: label, knownBy: [HERO], proves: [], inspect: 'none' })
  if (id !== 'D2')
    sc.others = [
      { id: 'violet', name: '小紫', sees: id !== 'A9' },
      { id: 'guard', name: '手下' },
    ]
  for (const o of sc.others || []) sc.world.pos[o.id] = 'hall'
  sc.world.pos[NPC] = (distance ?? (id === 'E1' ? 'far' : 'near')) === 'far' ? 'yard' : 'hall'
  if (['C1', 'C3'].includes(id)) sc.npcName = '小紫'
  if (id === 'C2') st.barrier = { name: '墙', blocksSight: true }
  if (id === 'C3') add('note', 'doc', '纸条')
  if (id === 'A6') add('ledger', 'doc', '账册')
  if (['A5', 'A9'].includes(id)) {
    add('pen', 'item', '笔')
    st.writable = true
    Object.assign(sc.caps.communication, { writing: true, pen: 'pen' })
  }
  if (id === 'C4') {
    add('send', 'ability', '私传')
    Object.assign(sc.caps.communication, { private: true, privateAbility: 'send' })
  }
  if (['B1','B6'].includes(id)) {
    add('art', 'ability', '术法')
    Object.assign(sc.caps.communication, { spell: true, spellAbility: 'art' })
    sc.hero.charges = src.tuning.communication.spellCost
  }
  const extra = {}
  if (id === 'A7') Object.assign(extra, { route: 'impossible', block: 'no_object' })
  if (['B5', 'B7'].includes(id)) {
    sc.props.push({ id: 'office', text: '太守身份', heroKnows: true, truth: id === 'B7' ? 'true' : 'unknown' })
    sc.caps.commitMax = 'pass'
    sc.caps.communication.pass = true
    if (id === 'B7') sc.initBeliefs = [{ prop: 'office', level: 'verified' }]
    Object.assign(extra, { ask: 'favor', route: 'check', stake: { kind: 'action', tier: 'pass' } })
  }
  if (['E3', 'E4', 'E6', 'E7'].includes(id))
    Object.assign(extra, {
      route: 'check',
      stake: { kind: 'maneuver', stat: '身法' },
      effects: [{ op: 'move', target: HERO, value: 'yard', act: id === 'E7' ? 'A1' : '' }],
    })
  if (id === 'E5') Object.assign(extra, { route: 'check', stake: { kind: 'combat', stat: '身法' }, ask: 'harm' })
  return { src, sc, ticket: fullJudge({ acts, ...extra }), target: id === 'D3' ? NPC : undefined }
}

for (const row of examples) {
  test('§6A '+row.id+' · 不因渠道或分类覆盖裁判结论 '+row.input, async () => {
    const {src,sc,ticket,target}=scenario(row)
    const t=await start([ticket],{source:src,allowForceRoll:true})
    let out=await t.api('act',{save:t.save,text:row.input,target})
    assert.equal(t.state.calls.length,1,JSON.stringify(t.state.calls.at(-1)?.at(-1)))
    if (out.kind==='card') {
      const pick=out.card.readings?.[0], card=pick?.card || out.card
      assert.equal(card.check,ticket.route==='check')
      assert.ok(card.success.includes(ticket.result.success))
      out=await t.api('resolve',{save:t.save,actionId:out.card.actionId,reading:pick?.id,
        confirms:Object.fromEntries(card.confirms.map(c=>[c.id,true])),choice:'roll',ack:card.ack,forceRoll:'success'})
    }
    assert.equal(out.kind,'result',JSON.stringify(out.code))
    assert.equal(!!out.roll,ticket.route==='check')
    assert.ok(out.lines.includes(ticket.result.success))
    assert.equal(t.saved().turn,1)
    assert.equal(out.view.hero.hp,sc.hero.hp)
    if (['A1','A2','A3','A4','F1','F2','F3'].includes(row.id)) assert.deepEqual(out.receipts.map(a => [a.actId,a.outcome,a.witnesses]), [["A1","done",[]]])
    await wait(20)
  })
}

test('无法理解不退回，仍可按裁判结果结算',async()=>{
  const ticket=fullJudge({acts:[],understanding:'unintelligible',route:'check',dc:18})
  const t=await start([ticket])
  const out=await t.api('act',{save:t.save,text:'※'})
  assert.equal(out.kind,'card')
  assert.equal(out.card.check,true)
  assert.equal(out.card.dc,18)
  assert.equal(t.state.calls.length,1)
  assert.equal((await t.api('resolve',{save:t.save,actionId:out.card.actionId,choice:'roll',ack:out.card.ack})).kind,'result')
})

test('跨线路共用预算、固定行动标识和首答，重判率与最终命中率保留故障分母', async () => {
  const rows = []
  for (const failed of [false, true]) {
    const attempts = [],
      budgets = []
    const { api, save, saved } = await start([], {
      disableJudgeCache: true,
      onJudgeAttempt: (a) => attempts.push(a),
      callJudge: async ({ provider, remaining }) => {
        budgets.push(remaining)
        return {
          ok: true,
          provider,
          attempts: [{ provider }],
          outbound: 1,
          content: provider === 'local' && !failed ? JSON.stringify(T2.nextJudge) : '{}',
        }
      },
    })
    const out = await api('act', { save, judge: 'minimax', text: T2.input })
    assert.equal(failed ? out.code : out.kind, failed ? 'JUDGE_FAILED' : 'card')
    assert.deepEqual(
      attempts.map((a) => a.provider),
      ['minimax', 'minimax', 'local'],
    )
    assert.equal(new Set(attempts.map((a) => a.actionId)).size, 1)
    if (!failed) assert.equal(out.card.actionId, attempts[0].actionId)
    assert.equal(new Set(attempts.map((a) => a.requestHash)).size, BUDGET)
    assert.deepEqual(budgets, [BUDGET, BUDGET - 1, 1])
    assert.deepEqual(saved().judgeCache, {})
    rows.push({ category: 'T', firstHit: false, finalHit: !failed, attempts, failed })
  }
  const stats = summarizeJudgeRuns([
    ...rows,
    { category: 'A', attempts: [{ falseGarbage: true }], firstHit: false, finalHit: false },
  ])
  assert.deepEqual(stats.overall.rejudge, { hits: 2, total: 3, rate: 2 / 3 })
  assert.deepEqual(stats.categories.T.final, { hits: 1, total: 2, rate: 0.5 })
  assert.equal(stats.overall.falseGarbage, 1)
  assert.equal(stats.overall.failed, 1)
})
const inner = '我心里想，太可怕了'
const innerTicket = fullJudge({ acts: [{ type: 'deed', class: 'thought', text: inner }], hidden: inner, public: inner })
test('T4 私念单测，社交无对人账，无模型代价不扣血，援军不延期', () => {
  for (const dist of [null, 'near', 'far', 'blocked', 'allies']) {
    const { src, sc } = scenario(examples[0], dist === 'blocked' ? 'far' : dist)
    bindSource(src)
    const s = newSession(fixture.scene)
    if (dist === 'blocked') s.world.zones.yard.adj = []
    if (dist === 'allies') sc.stages[0].allies = { afterTurns: 1, text: '援军到了' }
    const initial = clone(s)
    const plan = planAll(s, sc, inner, normJudge(innerTicket)).list[0].plan
    const r = commitAction(s, sc, plan, choice, null)
    assert.deepEqual(
      [s.turn, s.stageTurns, s.ver, s.clock, s.dice, s.acts.map(a => [a.channel, a.text, a.witnesses])],
      [1, 1, initial.ver + 1, initial.clock, initial.dice, [["thought", "", []]]],
    )
    assert.equal(s.hero.hp, initial.hero.hp)

    if (dist === 'allies') assert.ok(s.alliesCame)
    assert.equal(plan.route, innerTicket.route)
    assert.doesNotMatch(JSON.stringify([r, stageCtx(s, sc), npcView(s, sc), judgePrompt(s, sc, '以后')]), /太可怕了/)
  }
  bindSource(source)
})

test('条件只按模型指定的攻击事件触发，保底不扣血也算一次',()=>{
  const row=examples.find(r=>r.id==='E1')
  for (const hit of [false,true]) {
    const {src,sc,ticket}=scenario(row)
    bindSource(src)
    const s=yardYard(1)
    if(hit) ticket.effects=[{...strike('expose'), act:''}]
    const plan=planAll(s,sc,row.input,normJudge(ticket)).list[0].plan
    const r=commitAction(s,sc,plan,choice,null)
    assert.equal(s.hero.hp,1)
    assert.equal(r.events.some(e=>e.kind==='attack'),hit)
    assert.equal(r.receipts.length,hit?1:0)
  }
  bindSource(source)
})

test('协议逐项校验，没有约束栏时仍以 forced 自报为准', () => {
  const s = fresh(),
    ticket = fullJudge(failedContact(T3.nextJudge), T3.input)
  delete ticket.force
  delete ticket.touch
  assert.equal(judgeNeed(s, scene).touch, false)
  assert.deepEqual(faults(T3.input, ticket), [])
  assert.equal(planAll(s, scene, T3.input, normJudge(ticket)).list[0].plan.route, ticket.route)
  for (const key of ['class', 'segment', 'variant', 'context']) {
    const bad = clone(ticket)
    delete bad.acts[0][key]
    assert.ok(faults(T3.input, bad).length, key)
  }
  for (const patch of [
    { context: { speaker: 'other' } },
    { variant: 'invented' },
    { when: { kind: 'event', event: 'invented' } },
    { when: { kind: 'after', refAct: 'A1' } },
    { when: { kind: 'before', event: 'attack' } },
  ]) {
    const bad = clone(ticket)
    Object.assign(bad.acts[0], patch)
    assert.ok(faults(T3.input, bad).length)
  }
})

test('做完与做成分别核验，失败时只发出完成后喊话', () => {
  const row = examples.find((x) => x.id === 'E5')
  for (const when of ['after', 'on_success'])
    for (const tier of ['success', 'fail']) {
      const { src, sc, ticket } = scenario(row)
      bindSource(src)
      const s = newSession(fixture.scene)
      ticket.acts[0].outcome = {success:'done',great:'done',fail:'failed',crit_fail:'failed'}
      ticket.acts[1].when.kind = when
      const { plan } = planAll(s, sc, row.input, normJudge(ticket)).list[0]
      const r = commitAction(s, sc, plan, choice, tier)
      assert.equal(r.shown.includes('快走'), when === 'after' || tier === 'success')
    }
  bindSource(source)
})

test('同段心声和台词分离，执笔故障时备用正文、公开回读与旁人记忆无私念', async () => {
  const text = '心里发慌，稳住'
  const ticket = fullJudge(
    {
      hidden: '心里发慌',
      public: text,
      acts: [
        { text: '心里发慌', type: 'deed', class: 'thought' },
        { text: '稳住', type: 'say' },
      ],
    },
    text,
  )
  const { src, sc } = scenario(examples[0])
  const calls = []
  const { api, save, saved } = await start([ticket], {
    source: src,
    writerStream: async ({ messages }) => {
      calls.push(messages)
      throw new Error('OFFLINE')
    },
  })
  const r = await api('act', { save, text })
  assert.equal(r.kind, 'result')
  await wait()
  const s = saved(),
    story = s.feed.find((x) => x.t === 'story')
  assert.ok(story.fallback)
  assert.deepEqual(s.acts.map(a => a.channel), ["thought","direct"])
  assert.equal(memoriesFor(s, NPC)[0].text, '稳住')
  assert.doesNotMatch(
    JSON.stringify([
      calls,
      story,
      stageCtx(s, sc),
      judgePrompt(s, sc, '回头'),
      memoriesFor(s, NPC),
      memoriesFor(s, 'violet'),
    ]),
    /发慌/,
  )
})

// 字面改写只替换对应证据，业务结果由固定前态与读法决定。
for (const [id, alt, evidence] of [
  ['A3', '暗自思忖『快跑』', '暗自思忖'],
  ['B3', '「咱们订个约」', '咱们订个约'],
  ['C1', '朝小紫递去眼神', '朝小紫递去眼神'],
  ['D1', '朝小紫叫道「赶紧跑」', '赶紧跑'],
  ['E2', '她若动手我便呼救', '呼救'],
  ['F1', '她对我的观感如何？', '她对我的观感如何？'],
  ['G3', '打了个唿哨', '打了个唿哨'],
])
  test('同义改写 · ' + id, () => {
    const row = examples.find((r) => r.id === id)
    const run = (input, act) => {
      const { src, sc, ticket } = scenario(row)
      bindSource(src)
      const s = newSession(fixture.scene)
      ticket.acts[0].text = act
      assert.deepEqual(checkJudge(ticket, judgeNeed(s, sc), readInput(input)), [])
      const { plan } = planAll(s, sc, input, normJudge(ticket)).list[0]
      const result = commitAction(s, sc, plan, choice, null)
      return [
        plan.quiet,
        plan.interface,
        result.receipts,
        result.cost,
        result.events,
        s.turn,
        s.hero.hp,
        s.clock,
        ledger(s),
      ]
    }
    assert.deepEqual(run(alt, evidence), run(row.input, row.acts[0].a_text))
    bindSource(source)
  })

test('同一未标记原文「快跑」按直说和心声分别核算，只有前者进入听者记忆', () => {
  bindSource(source)
  for (const [type, cls, expected] of [
    ['say', 'verbal', 1],
    ['deed', 'thought', 0],
  ]) {
    const s = fresh()
    play(s, '快跑', { acts: [{ text: '快跑', type, class: cls }] })
    assert.equal(s.turn, 1)
    assert.equal(memoriesFor(s, NPC).length, expected)
  }
})

const strikeJudge = (text, variant, extra = {}) => ({
  ...T2.nextJudge,
  b_acts: [{ ...T2.nextJudge.b_acts[0], a_text: text, e_variant: variant }],
  j_effects: [{ a_op: 'damage', b_target: NPC, c_value: '', d_text: '', e_ttl: 0 }],
  p_impacts: [{ a_id: NPC, b_tier: -2, c_ev: text }],
  ...extra,
})

const LURE = '掀翻灯架留作后手，把妲己引到院中'
const lureJudge = {
  ...T1.nextJudge,
  a_read: '布下后手并把对方引开',
  b_acts: [{ a_text: LURE, b_type: 'deed', c_ref: '', d_class: 'self', e_variant: '', f_segment: 0, h_context: null }],
  c_hidden: '', d_public: '', e_ask: 'none',
  h_stake: { ...T1.nextJudge.h_stake, a_kind: 'maneuver', b_tier: 'concede', c_stat: '智谋' },
  j_effects: [
    { a_op: 'trigger', b_target: NPC, c_value: 'hall', d_text: `damage:${NPC}:light`, e_ttl: 3 },
    { a_op: 'move', b_target: NPC, c_value: 'yard', d_text: '', e_ttl: 0 },
    { a_op: 'tactic', b_target: NPC, c_value: 'hesitate', d_text: '', e_ttl: 0 },
  ],
  p_impacts: [],
}

const TRAP = { a_op: 'trigger', b_target: NPC, c_value: 'hall', d_text: `damage:${NPC}:light`, e_ttl: 3 }
const moveNpc = (zone) => ({ a_op: 'move', b_target: NPC, c_value: zone, d_text: '', e_ttl: 0 })
const SEIZE_IN_HALL = '伸手擒住妲己'
/** 内院开局（两人都在厅内）出手抓住，普通包里的效果由用例给。 */
const hallGrab = (effects) => strikeJudge(SEIZE_IN_HALL, 'grab', { j_effects: effects, p_impacts: [] })
/** 只布设、不引人：借腾挪在厅内留下后手。 */
const trapOnlyJudge = { ...lureJudge, j_effects: [TRAP] }
const fired = (result) => result.events.filter((e) => e.kind === 'trigger').length
const FIRED_TEXT = /后手发动|被引到/

test('三甲复核修复 · 同拍布设：对方原地「移动」不算踏入，机关不发动、不伤、不消耗；真离开再回来只触发一次', () => {
  const rows = [
    ['只布设', [TRAP], 60, 1, 0],
    ['布设＋厅内移到厅内', [TRAP, moveNpc('hall')], 60, 1, 0],
    ['布设＋移到院中，追击返回厅内', [TRAP, moveNpc('yard'),moveNpc('hall')], 45, 0, 1],
  ]
  for (const [name, effects, guard, left, times] of rows) {
    const s = fresh()
    assert.deepEqual([positions(s), s.world.npc.guard], [['hall', 'hall'], 60], '内院开局：两人都在厅内')
    const { plan, result } = play(s, SEIZE_IN_HALL, hallGrab(effects), 'success')
    assert.deepEqual([s.world.npc.guard, s.triggers.length, fired(result)], [guard, left, times], name)
    assert.deepEqual(positions(s), ['hall', 'hall'], name)
    assert.equal(FIRED_TEXT.test(JSON.stringify([plan.preview, result.lines, result.shown])), times > 0, `${name}：预告与实结同一口径`)
    if (left) assert.deepEqual([s.triggers[0].ttl, s.triggers[0].fresh], [3, undefined], `${name}：新布的机关本拍不走格`)
  }
})

test('三甲复核修复 · 前拍留存：对方原地「移动」机关保留并正常计时；之后真离开再回来只触发一次', () => {
  const s = fresh()
  play(s, LURE, trapOnlyJudge, 'success')
  assert.deepEqual([positions(s), s.triggers.length, s.triggers[0].ttl, s.world.npc.guard], [['hall', 'hall'], 1, 3, 60])
  // 第二拍：抓住，普通包只有一条原地移动
  const stay = play(s, SEIZE_IN_HALL, hallGrab([moveNpc('hall')]), 'success')
  assert.deepEqual([s.world.npc.guard, s.triggers.length, fired(stay.result)], [60, 1, 0], '没有踏入：不发动、不伤、不消耗')
  assert.equal(s.triggers[0].ttl, 2, '留存的机关照常走一格')
  assert.doesNotMatch(JSON.stringify([stay.plan.preview, stay.result.lines, stay.result.shown]), FIRED_TEXT)
  assert.equal(stay.result.events.length,0)
  // 第三拍：引到院中，对方当拍追回厅内——真实踏入，只触发一次
  const back = play(s, SEIZE_IN_HALL, hallGrab([moveNpc('yard'),moveNpc('hall')]), 'success')
  assert.deepEqual(positions(s), ['hall', 'hall'])
  assert.deepEqual([s.world.npc.guard, s.triggers.length, fired(back.result)], [45, 0, 1], '真实返回：触发一次并消耗')
  // 第四拍：再原地移动，已无机关可发
  const again = play(s, SEIZE_IN_HALL, hallGrab([moveNpc('hall')]), 'success')
  assert.deepEqual([s.world.npc.guard, fired(again.result)], [45, 0])
})

test('三甲复核修复 · 原地移动走接口：前拍布设后抓住，卡上预告与实结都没有发动，存档机关保留、护体不动', async () => {
  const t = await start([fullJudge(trapOnlyJudge, LURE), fullJudge(hallGrab([moveNpc('hall')]), SEIZE_IN_HALL)], { allowForceRoll: true })
  const c1 = await t.api('act', { save: t.save, text: LURE })
  assert.equal(c1.kind, 'card')
  await t.api('resolve', { save: t.save, actionId: c1.card.actionId, choice: 'roll', forceRoll: 'success' })
  await wait()
  assert.deepEqual([t.saved().triggers.length, t.saved().world.npc.guard], [1, 60])
  const c2 = await t.api('act', { save: t.save, text: SEIZE_IN_HALL })
  assert.equal(c2.kind, 'card')
  assert.doesNotMatch(JSON.stringify(c2.card), FIRED_TEXT, '预告里没有发动')
  const done = await t.api('resolve', { save: t.save, actionId: c2.card.actionId, choice: 'roll', forceRoll: 'success' })
  assert.equal(done.kind, 'result')
  assert.doesNotMatch(JSON.stringify([done.lines, done.notes, done.tips]), FIRED_TEXT)
  await wait()
  const S = t.saved()
  assert.deepEqual([S.triggers.length, S.triggers[0].ttl, S.world.npc.guard, S.world.pos[NPC]], [1, 2, 60, 'hall'])
})

test('三乙 · 选区高亮看活动端，跨界不切，嵌套引文退出到最外层之后', () => {
  const text = '😀「快『跑』」走'
  const crossing = { text, start: 0, end: 4 }
  assert.equal(speechPosition(crossing).speech, true)
  assert.equal(speechPosition({ ...crossing, direction: 'backward' }).speech, false)
  for (const speech of [true, false]) {
    assert.match(speechEdit(crossing, speech).hint, /调整选区/)
    assert.match(speechEdit({ text, start: 0, end: text.length }, speech).hint, /调整选区/)
  }
  assert.deepEqual(speechEdit({ text, start: 5, end: 5 }, false), { caret: 8 })
  assert.deepEqual(speechEdit({ text, start: 2, end: 8 }, true), { caret: 7 })
  assert.deepEqual(speechEdit({ text, start: 3, end: 4 }, true), { caret: 4 })
  assert.equal(speechPosition({ text: '《快跑》', start: 2, end: 2 }).speech, false)
})

test('三乙 · 唯一缺口在光标处补闭，错配与多个缺口不猜，手打空引号不删', () => {
  for (const [left, right] of ['「」', '『』', '“”']) {
    const text = '走' + left + '别追转身'
    const sel = { text, start: 4, end: 4 }
    assert.deepEqual(speechEdit(sel, false), { start: 4, end: 4, insert: right, caret: 5 })
    assert.equal(speechPosition(sel).speech, true)
    assert.deepEqual(speechEdit({ text: left + right, start: 1, end: 1 }, false), { caret: 2 })
  }
  for (const text of ['「别追”', '「『别追', '别追』']) {
    const edit = speechEdit({ text, start: text.length, end: text.length }, false)
    assert.match(edit.hint, /未配对/)
    assert.equal(edit.insert, undefined)
  }
})
