// 第二批甲 · 独立复核十项阻塞问题的回归（PR #299）。每一条都照复核报告里的复现场景构造：
// 假裁判给出固定判词，只查程序边界（建案、结算、接口、执笔材料），不启动真实模型。编号与复核报告「必须修复」一节一一对应。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createSource, tempDirs, fullJudge, sourceModule } from './loadSliceHarness.mjs'
import { createSliceServer } from '../scripts/slice/server.mjs'
import { bindSource, newSession, normJudge, planAll, commitAction, writerPrompt, judgePrompt, judgeNeed, computeDC, exprFor, consState } from '../scripts/slice/dm.mjs'
import { checkJudge, readInput, locate, bindActs, ACTS_MAX } from '../scripts/slice/actionPlan.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'))
const [T1, T2, T3, T4] = fixture.turns
const source = createSource()
bindSource(source)
const YARD = 'v7:sudaji', TENT = 'v7:lvji_tent', CHAIN = 'v7:lvzhi_chain', HERO = 'cheng_zongyang'
const SC = source.scenes, TUNE = source.tuning
const clone = (x) => structuredClone(x)
const act = (text, type = 'deed', ref = '') => ({ a_text: text, b_type: type, c_ref: ref })
const fx = (op, target, value = '', ttl = 0) => ({ a_op: op, b_target: target, c_value: value, d_text: '', e_ttl: ttl })
const stake = (kind, stat = '武力', extra = {}) => ({ a_kind: kind, b_tier: 'concede', c_stat: stat, d_leverage: 'weak', e_risk: 'high', f_share: 0, ...extra })
/** 协议校验（必填项与合法代号按眼下的局面取）＋建案。返回 { bad, fault, list }。 */
function judged(S, sc, input, raw, opts) {
  const J = fullJudge(raw), bad = checkJudge(J, judgeNeed(S, sc), readInput(input))
  const r = planAll(S, sc, input, normJudge(J), opts)
  return { bad, fault: r.fault || '', list: r.list || [] }
}
/** 合格、只有一种读法的那一份方案。 */
function only(S, sc, input, raw, opts) {
  const r = judged(S, sc, input, raw, opts)
  assert.deepEqual([r.bad, r.fault], [[], ''], '判词合乎协议、建案通过')
  assert.equal(r.list.length, 1, '没有歧义')
  return r.list[0].plan
}
const go = (S, sc, plan, tier = null, confirms = {}) => commitAction(S, sc, plan, { confirms }, plan.route === 'check' ? tier : null)
function yard(hero = 'yard', npc = 'yard') {
  const S = newSession(YARD)
  S.world.pos[HERO] = hero
  S.world.pos.su_daji = npc
  return S
}

// —— 隔离服务：script 按调用次序作答（对象＝JSON；用完后重复最后一项）——
const servers = []
after(async () => { for (const x of servers) { x.closeAllConnections(); await new Promise((r) => x.close(r)) } })
async function start(script, { scene = YARD, dirs = tempDirs('sdfix'), save = null } = {}) {
  const state = { script, calls: [], writer: [] }
  const server = createSliceServer({
    source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000, log: () => {}, allowForceRoll: true,
    callJudge: async ({ messages }) => {
      const ans = state.script[Math.min(state.calls.length, state.script.length - 1)]
      state.calls.push(messages)
      return { ok: true, provider: 'local', model: 'fake', content: JSON.stringify(ans), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }
    },
    writerStream: async ({ messages, onChunk }) => { state.writer.push(JSON.stringify(messages)); const text = '风声一紧，灯影晃了晃，两人之间的距离又近了些。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' } },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake',
  })
  servers.push(server)
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}/api/v7/`
  // 这里不替客户端回传 ack：要带就由用例显式带（卡上给的那个）
  const api = async (p, body) => (await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})).json()
  if (!save) save = (await api('open', { scene })).save
  const file = join(dirs.saves, `${save}.json`)
  return { state, api, save, dirs, file, saved: () => JSON.parse(readFileSync(file, 'utf8')), disk: () => readFileSync(file, 'utf8') }
}
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms))
const BUDGET = TUNE.judge.retryBudget

// ======================== 1 致命反噬的警告与终局独立于普通言行 ========================
{
  const sc = SC[CHAIN], NPC = sc.npc
  const lethal = (acts) => ({ a_read: '读法', b_acts: acts, e_ask: 'intimacy', f_route: 'check', h_stake: stake('will', '魅力'), n_touch: ['k1'], o_force: 'force' })
  const F1 = (S) => S.facts.find((f) => f.id === 'F1')
  const gains = (S) => JSON.stringify([F1(S).holder, F1(S).shownTo, S.commits, S.beliefs, S.checks, S.will, S.coop, S.rel[NPC].affinity, S.offers])
  const CASES = [
    ['交付', '递交密信，越界', [act('递交密信', 'give', 'F1'), act('越界')]],
    ['出示', '亮出密信，越界', [act('亮出密信', 'show', 'F1'), act('越界')]],
    ['许诺', '「我许你黄金千两」，越界', [act('我许你黄金千两', 'promise'), act('越界')]],
    ['兑现', '把密信如约奉上，越界', [act('把密信如约奉上', 'fulfil', 'F1'), act('越界')]],
  ]
  for (const [name, input, acts] of CASES) {
    test(`#1 警告与终局 · 夹带${name}：首次只落警告、再犯只落终局，物权与收益都不动`, () => {
      const S = newSession(CHAIN), before = gains(S)
      const warn = only(S, sc, input, lethal(acts))
      assert.deepEqual([warn.fate, warn.route, warn.confirms, warn.effects, warn.great, warn.impact], ['warn', 'auto', [], [], [], null])
      assert.match(warn.costs.join(''), /只换来一次危险的警告/)
      assert.match(warn.costs.join(''), /其余的言行.*都不另结算/, '卡上写明夹带的言行不结')
      // 撤回：预告什么都不落
      assert.equal(gains(S), before)
      assert.equal(consState(S, warn.cons.id).warned, false, '预告不算警告')
      // 首次确认（普通的照此进行，不带任何确认项）
      go(S, sc, warn)
      assert.equal(gains(S), before, '没有交付、出示、许诺、兑现，也没有认知与好感变化')
      // 越界记未遂；夹带的那条不记成做了（引号里说出口的话只记「说过」，不落承诺）
      assert.deepEqual(S.acts.map((a) => a.outcome).sort(), ['attempted', name === '许诺' ? 'said' : 'unsettled'].sort())
      assert.equal(S.acts.some((a) => ['handed', 'shown'].includes(a.evidence) || a.outcome === 'done'), false)
      assert.deepEqual([S.turn, consState(S, warn.cons.id).warned], [1, true])
      // 再犯：只有专门的终局确认
      const be = only(S, sc, input, lethal(acts))
      assert.deepEqual([be.fate, be.confirms.map((c) => [c.id, c.optional, c.final]), be.effects], ['breach', [['breach', false, true]], []])
      // 再犯取消（终局确认不为真）：不终局，也不另结别的
      const no = clone(S)
      go(no, sc, be, null, { breach: false })
      assert.deepEqual([no.ended || null, gains(no)], [null, before])
      go(no, sc, only(no, sc, input, lethal(acts)), null, {})
      assert.deepEqual([no.ended || null, gains(no)], [null, before], '确认项缺省不算同意终局')
      // 专门确认：终局，物权仍不动
      go(S, sc, be, null, { breach: true })
      assert.equal(S.ended.kind, 'breach')
      assert.equal(gains(S), before)
    })
  }

  test('#1 接口 · 警告卡按普通格式确认：不先验信、不认命题；终局卡必须明确确认', async () => {
    const [, input, acts] = CASES[0]
    const s = await start([fullJudge(lethal(acts))], { scene: CHAIN })
    const c = await s.api('act', { save: s.save, text: input })
    assert.deepEqual([c.kind, c.card.fate, c.card.confirms, c.card.title], ['card', 'warn', [], '危险预告'])
    const back = await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'abandon' })
    assert.deepEqual([back.kind, s.saved().turn, s.saved().facts.find((f) => f.id === 'F1').holder], ['abandoned', 0, HERO], '撤回：什么都没动')
    const c1 = await s.api('act', { save: s.save, text: input })
    const r = await s.api('resolve', { save: s.save, actionId: c1.card.actionId, choice: 'roll', confirms: {}, ack: c1.card.ack })
    assert.equal(r.kind, 'result')
    await wait()
    const S = s.saved(), F = S.facts.find((f) => f.id === 'F1')
    assert.deepEqual([F.holder, F.shownTo.includes(sc.npc), S.beliefs.length, S.commits.length], [HERO, false, 0, 0])
    assert.doesNotMatch(r.lines.join(''), /验过|收下|接过/)
    const w = s.state.writer[s.state.writer.length - 1]
    assert.equal(w.includes('递交密信'), false, '执笔拿不到没发生的交付')
    const c2 = await s.api('act', { save: s.save, text: input })
    assert.deepEqual([c2.card.fate, c2.card.title, c2.card.confirms.map((x) => [x.id, x.final])], ['breach', '终局确认', [['breach', true]]])
    const miss = await s.api('resolve', { save: s.save, actionId: c2.card.actionId, choice: 'roll', confirms: {}, ack: c2.card.ack })
    assert.deepEqual([miss.ok, miss.code, miss.view.ending], [false, 'CONFIRM_REQUIRED', null])
    const done = await s.api('resolve', { save: s.save, actionId: c2.card.actionId, choice: 'roll', confirms: { breach: true }, ack: c2.card.ack })
    assert.equal(done.view.ending.title, '反噬')
    assert.equal(s.saved().facts.find((f) => f.id === 'F1').holder, HERO)
    await wait()
  })
}

// ======================== 2 强制性唯一绑定到有效的实施动作与对象 ========================
{
  const tent = SC[TENT]
  const forced = (acts, extra = {}) => ({ a_read: '读法', b_acts: acts, e_ask: 'intimacy', f_route: 'check', h_stake: stake('will', '魅力'), n_touch: ['k1'], o_force: 'force', ...extra })

  test('#2 误罚 · 错引的动作不能让剩下的动作代罚：重判，不出致命警告卡', async () => {
    const S = newSession(TENT), raw = forced([act('退一步'), act('不存在')])
    const r = judged(S, tent, '退一步', raw)
    assert.match(r.fault, /找不到出处/)
    assert.deepEqual(r.list, [])
    const s = await start([fullJudge(raw)], { scene: TENT })
    const out = await s.api('act', { save: s.save, text: '退一步' })
    assert.deepEqual([out.ok, out.code, s.state.calls.length, s.saved().turn, s.saved().pending || null], [false, 'JUDGE_FAILED', BUDGET, 0, null], '重试用尽报系统错误，零回合、没有卡')
    assert.match(s.state.calls[1][s.state.calls[1].length - 1].content, /【纠错】/)
  })

  test('#2 误罚 · 动作与出口的要求并存：不自动绑定，出读法卡由玩家定；非法约束代号直接算故障', () => {
    const input = '格挡「请靠近」'
    const r = judged(newSession(TENT), tent, input, forced([act('格挡'), act('请靠近', 'demand')]))
    assert.deepEqual([r.bad, r.fault], [[], ''])
    assert.deepEqual(r.list.map((x) => [x.id, x.plan.fate]), [['ask', null], ['do@0-2', 'warn']], '嘴上求与硬来并列，不直接给警告')
    // 内院没有约束判别一栏：n_touch 填什么代号都不合法——不放行，也不据此预告反制
    const Y = yard(), bogus = { ...forced([act('退一步')]), e_ask: 'harm', n_touch: ['fake'] }
    const y = judged(Y, SC[YARD], '退一步', bogus)
    assert.match(y.bad.join(''), /n_touch 只能是空数组/)
    assert.match(y.fault, /n_touch/)
    // 营帐：代号不在本回合给出的那几个里
    assert.match(judged(newSession(TENT), tent, '退一步', forced([act('退一步')], { n_touch: ['k9'] })).bad.join(''), /n_touch 只能填本回合/)
  })

  test('#2 误放行 · 车帘幕：报了强行却绑不到动作，不转入普通奖励（不开配合、不加好感）', () => {
    const sc = SC[YARD], S = newSession(YARD)
    S.stage = fixture.controls.curtain.stage
    const raw = { a_read: '读法', b_acts: [act('请靠近', 'demand'), act('越界')], e_ask: 'intimacy', f_route: 'check', h_stake: stake('will', '魅力'), j_effects: [fx('will', 'su_daji', '愿配合')], n_touch: [], o_force: 'force' }
    const before = JSON.stringify([S.coop, S.rel, S.will])
    const r = judged(S, sc, '请靠近', raw)
    assert.ok(r.fault, '错引的越界动作：重判')
    assert.deepEqual(r.list, [])
    // 把错引的那条删掉也一样：强行必须落在一条 deed 上
    assert.match(judged(S, sc, '请靠近', { ...raw, b_acts: [act('请靠近', 'demand')] }).bad.join(''), /没有一条 b_type 为 deed/)
    assert.equal(JSON.stringify([S.coop, S.rel, S.will]), before)
  })

  test('#2 读法标识 · 同文同段分得开；交付之类不是实施候选；过滤掉约束后强制性对不上算故障', () => {
    const input = '点头，点头'
    const r = judged(yard(), SC[YARD], input, { ...T3.nextJudge, b_acts: [act('点头'), act('点头')], p_impacts: [] })
    assert.deepEqual([r.bad, r.fault], [[], ''])
    assert.deepEqual(r.list.map((x) => x.id), ['do@0-2', 'do@3-5'])
    assert.equal(new Set(r.list.map((x) => x.label)).size, 2, '卡上两项的说明也不相同')
    assert.deepEqual(r.list.map((x) => x.plan.force.act), [0, 1])
    // give 不是「实施」：只有交付、没有动作，强行落不到任何一条上
    const C = newSession(CHAIN)
    assert.match(judged(C, SC[CHAIN], '递交密信', forced([act('递交密信', 'give', 'F1')])).bad.join(''), /没有一条 b_type 为 deed/)
    // 所求不是亲近、命中的约束又管不到这一类所求：强制性两路都对不上
    const off = judged(newSession(TENT), tent, '退一步', forced([act('退一步')], { e_ask: 'trade' }))
    assert.match(off.fault, /两处对不上/)
    assert.deepEqual(off.list, [], '不据此处罚，也不放行')
  })
}

// ======================== 3 引文与副对象不能绕过来源校验 ========================
{
  const sc = SC[YARD]
  const bench = (acts) => ({ a_read: '点头，扔石凳', b_acts: acts, e_ask: 'harm', f_route: 'check', h_stake: stake('combat'), j_effects: [fx('object', 'bench', 'used')], k_great: [fx('damage', 'su_daji', 'mid')], n_touch: [], o_force: 'na' })

  test('#3 混写 · 漏配引号当台词读：被转成台词的动作不能借「点头」施效（普通包与大成功包都不放）', () => {
    const input = '点头「我扔石凳', S = yard()
    const r = judged(S, sc, input, bench([act('点头'), act('我扔石凳')]))
    assert.deepEqual([r.bad, r.fault], [[], ''])
    assert.deepEqual(r.list.map((x) => x.id), ['speech', 'plain'])
    const speech = r.list[0].plan, npc = clone(S.world.npc)
    assert.deepEqual(speech.acts.map((a) => a.type), ['deed', 'say'])
    assert.deepEqual([...speech.effects, ...speech.great].filter((e) => ['object', 'damage', 'status', 'move'].includes(e.op)), [], '非言语效果整包剥掉')
    assert.notEqual(speech.stake.kind, 'combat')
    go(S, sc, speech, 'great')
    assert.deepEqual([S.world.objects.bench.state, S.world.npc.guard, S.world.npc.hp], ['intact', npc.guard, npc.hp])
    // 照字面读：才是动作
    const P = yard(), plain = judged(P, sc, input, bench([act('点头'), act('我扔石凳')])).list[1].plan
    go(P, sc, plain, 'great')
    assert.equal(P.world.objects.bench.state, 'used')
  })

  test('#3 混写 · 补齐闭符：成对引号里的字被报成动作、还带着实际后果——重判，不施效', () => {
    const r = judged(yard(), sc, '点头「我扔石凳」', bench([act('点头'), act('我扔石凳')]))
    assert.match(r.fault, /引号内的台词被拆成了动作/)
    assert.deepEqual(r.list, [])
    // 单一引文（没有别的动作）仍按已有口径保护：只是台词，不动石凳
    const S = yard(), solo = judged(S, sc, '「我扔石凳」', bench([act('我扔石凳')]))
    assert.equal(solo.fault, '')
    go(S, sc, solo.list[0].plan, 'great')
    assert.equal(S.world.objects.bench.state, 'intact')
  })

  test('#3 副对象 · 同样过裁判、同样先处理漏配引号；确认之前执笔拿不到这一手', async () => {
    const input = '「挥手'
    const s = await start([fullJudge({ a_read: '挥手', b_acts: [act('挥手')], f_route: 'talk', n_touch: [], o_force: 'na' })], { scene: TENT })
    const c = await s.api('act', { save: s.save, text: input, target: 'lv_ji' })
    assert.equal(s.state.calls.length, 1, '副对象不再零次裁判')
    assert.match(JSON.stringify(s.state.calls[0]), /这一手的对象/)
    assert.deepEqual([c.kind, c.card.readings.map((x) => x.id)], ['card', ['speech', 'plain']], '漏配引号：先出读法卡')
    assert.deepEqual([s.state.writer.length, s.saved().turn], [0, 0])
    const r = await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'confirm', reading: 'speech' })
    assert.equal(r.kind, 'result')
    await wait()
    const S = s.saved(), mine = S.acts.filter((a) => a.t === S.turn)
    assert.deepEqual(mine.map((a) => [a.type, a.to]), [['say', ['lv_ji']]], '选了当台词读：记成对吕冀说的话')
    assert.deepEqual([S.commits.length, S.beliefs.length, S.rel[SC[TENT].npc].affinity], [0, 0, 0], '只叙述：不替主对象记任何事')
    assert.equal(S.feed.filter((f) => f.t === 'you').pop().text, `对吕冀：${input}`)
  })

  test('#3 副对象 · 冲着旁人用强或错引：中性受阻回执或重判，不把未经核准的整手交给执笔', () => {
    const tent = SC[TENT], side = tent.others[0], S = newSession(TENT)
    const raw = { a_read: '读法', b_acts: [act('扑上去按住他')], e_ask: 'intimacy', f_route: 'check', h_stake: stake('will', '魅力'), n_touch: ['k1'], o_force: 'force' }
    const plan = only(S, tent, '扑上去按住他', raw, { side })
    assert.deepEqual([plan.fate, plan.confirms, plan.effects], ['attempt', [], []])
    const res = go(S, tent, plan)
    assert.match(res.lines.join(''), /受了阻，没有成/)
    assert.equal(JSON.stringify(S.cons || {}).includes('"warned":true'), false, '主对象的约束不因此记警告')
    const w = JSON.stringify(writerPrompt(S, tent, plan, res, '').messages)
    assert.equal(w.includes('扑上去按住他'), false)
    assert.ok(judged(newSession(TENT), tent, '挥手', { ...raw, b_acts: [act('挥手'), act('不存在')] }, { side }).fault, '错引且带后果：重判')
  })
}

// ======================== 4 T2 从实际起点按顺序核代价、路径、接触和结果上限 ========================
{
  const sc = SC[YARD]
  test('#4 补步 · 模型自己填了「挪到对方处」也不豁免补步预告；隔区不落状态与伤害', () => {
    const S = yard('yard', 'hall'), npc = clone(S.world.npc)
    const raw = { ...T2.nextJudge, j_effects: [fx('move', '程宗扬', 'hall'), fx('status', 'su_daji', '受制', 2)], k_great: [fx('damage', 'su_daji', 'mid')] }
    const plan = only(S, sc, T2.input, raw)
    assert.deepEqual(plan.step, T2.expected.step, '挪过去改记成补步')
    assert.match(plan.preview.success.join(''), /抢到了厅内/)
    assert.equal(plan.effects.some((e) => e.op === 'move'), false)
    go(S, sc, plan, 'great')
    assert.deepEqual([S.world.pos[HERO], S.world.pos.su_daji], ['hall', 'hall'])
    assert.deepEqual([S.world.npc.status, S.world.npc.hp, S.world.npc.guard], [npc.status, npc.hp, npc.guard], '补步的这一拍只确认推中：不挂受制、不削护体')
  })

  test('#4 通路 · 门挡着：石凳穿不过去，状态落不到隔区的人身上', () => {
    const S = yard('gate', 'lane')
    S.world.exits.door.state = 'blocked'
    S.world.objects.bench.zone = 'gate'
    const npc = clone(S.world.npc)
    const raw = { a_read: '隔门掷石凳', b_acts: [act('抄起石凳砸过去')], e_ask: 'harm', f_route: 'check', h_stake: stake('combat'), j_effects: [fx('object', 'bench', 'used:lane')], k_great: [fx('status', 'su_daji', '受制', 2)], n_touch: [], o_force: 'na' }
    const r = judged(S, sc, '抄起石凳砸过去', raw)
    assert.deepEqual([r.bad, r.fault], [[], ''])
    const [{ plan }] = r.list
    assert.deepEqual([plan.fate, plan.route, plan.great], ['impossible', 'auto', []], '投掷的落点先核通路：门挡着就是办不到，预告上不给成功档')
    const res = go(S, sc, plan, 'great')
    assert.match(res.lines.join(''), /扔不到门外巷/)
    assert.deepEqual([S.world.objects.bench.zone, S.world.objects.bench.state], ['gate', 'intact'], '石凳没有穿门，也没有耗掉')
    assert.deepEqual([S.world.npc.status, S.world.npc.hp, S.world.npc.guard], [npc.status, npc.hp, npc.guard], '隔区不落状态')
  })

  test('#4 接触 · 没够着就不能移动对方', () => {
    const S = yard('lane', 'hall')
    const raw = { a_read: '退向院门，顺势把她带出来', b_acts: [act('退到院门，把她拽到院中')], e_ask: 'harm', f_route: 'check', h_stake: stake('combat'), j_effects: [fx('move', '程宗扬', 'gate')], k_great: [fx('move', 'su_daji', 'yard')], n_touch: [], o_force: 'na' }
    const r = judged(S, sc, '退到院门，把她拽到院中', raw)
    assert.deepEqual([r.bad, r.fault], [[], ''])
    const res = go(S, sc, r.list[0].plan, 'great')
    assert.equal(S.world.pos[HERO], 'gate')
    assert.ok(res.rec.some((x) => x.item === 'effect:move su_daji yard' && x.verdict === 'blocked' && /够不着/.test(x.reason)), '隔着两处：拽不动，记进核账对照')
    assert.match(res.lines.join(''), /没有够着她/)
    // 她后来到了院中，是追兵自己走的那一步（结果行写的是「追到了」），不是被拽过去的
    assert.match(res.lines.join(''), /苏妲己追到了院中/)
    assert.doesNotMatch(res.lines.join(''), /拽|带到/)
  })

  for (const ask of ['harm', 'none']) {
    test(`#4 车帘幕 · 交手（e_ask=${ask}）：按场景给免骰受阻回执，不开战、不改成态度、不写接触事实`, () => {
      const S = newSession(YARD)
      S.stage = fixture.controls.curtain.stage
      const before = JSON.stringify([S.will, S.coop, S.beats || [], S.rel, S.commits, S.beliefs])
      const plan = only(S, sc, T2.input, { ...T2.nextJudge, e_ask: ask })
      assert.deepEqual([plan.route, plan.fate, plan.stake.kind === 'will', plan.effects, plan.great], ['auto', 'impossible', false, [], []])
      assert.match(plan.reason, /隔着车帘，够不着/)
      const res = go(S, sc, plan, 'great')
      assert.equal(JSON.stringify([S.will, S.coop, S.beats || [], S.rel, S.commits, S.beliefs]), before, '不落态度、不写「推倒」这件事')
      assert.equal(S.hero.hp, 80)
      assert.doesNotMatch(res.lines.join(''), /应下|推倒了|倒地/)
      assert.deepEqual(S.acts.filter((a) => a.t === S.turn).map((a) => a.outcome), ['failed'])
    })
  }
}

// ======================== 5 预告绑定到确认时的局面与客户端能力 ========================
test('#5 重验 · 同版本同账本号下前提变了（对方已到身边）：动骰前作废、还原输入，不照旧预告扣血', async () => {
  const a = await start([T1.nextJudge])
  const c1 = await a.api('act', { save: a.save, text: T1.input })
  await a.api('resolve', { save: a.save, actionId: c1.card.actionId, choice: 'roll', forceRoll: 'crit_success', ack: c1.card.ack })
  await wait()
  a.state.script = [T1.nextJudge, T2.nextJudge]
  const c2 = await a.api('act', { save: a.save, text: T2.input })
  assert.match(c2.card.step, /先从院中抢到厅内/)
  assert.deepEqual(c2.card.hpRisk, [], '隔区：卡上没有预告挨打')
  const disk = a.saved()
  disk.world.pos.su_daji = 'yard' // 同一个发布、同一个账本版本号，只是对方已经追到了院中
  writeFileSync(a.file, JSON.stringify(disk))
  const b = await start([T2.nextJudge], { dirs: a.dirs, save: a.save }) // 重启后从盘上读
  const r = await b.api('resolve', { save: b.save, actionId: c2.card.actionId, choice: 'roll', forceRoll: 'fail', ack: c2.card.ack })
  assert.deepEqual([r.ok, r.code], [false, 'STALE'])
  assert.equal(r.view.restore, T2.input, '原话还原到输入框')
  const S = b.saved()
  assert.deepEqual([S.hero.hp, S.turn, S.pending, S.actions[c2.card.actionId].status], [80, disk.turn, null, 'stale'], '没有扣血、没有耗拍')
  // 照眼下的局面重新预检：这回卡上先把风险列出来
  const again = await b.api('act', { save: b.save, text: T2.input })
  assert.equal(again.kind, 'card')
  assert.equal(again.card.step, '')
  assert.ok(again.card.hpRisk.length > 0, '同区了：四档气血先上卡')
})

test('#5 旧客户端 · 认不出新式代价卡（带不回回执记号）就不能确认；新界面带回记号才结算', async () => {
  const s = await start([T3.nextJudge])
  const c = await s.api('act', { save: s.save, text: T3.input, alwaysCard: false }) // 开场同在厅内：未遂要挨一下
  assert.deepEqual([c.kind, c.card.fate, typeof c.card.ack], ['card', 'attempt', 'string'])
  assert.match(c.card.costs.join(''), /最多损失 12 点气血/)
  for (const body of [{ choice: 'roll', confirms: {} }, { choice: 'confirm' }, { choice: 'roll', ack: 'nope' }]) {
    const r = await s.api('resolve', { save: s.save, actionId: c.card.actionId, ...body })
    assert.deepEqual([r.ok, r.code, r.view.pending.actionId], [false, 'CLIENT_OUTDATED', c.card.actionId], JSON.stringify(body))
  }
  assert.deepEqual([s.saved().hero.hp, s.saved().turn], [80, 0], '旧格式没有扣到那 12 点')
  // 撤回不需要记号
  const ok = await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'roll', ack: c.card.ack })
  assert.equal(ok.kind, 'result')
  await wait()
  assert.equal(s.saved().hero.hp, 68)
  // 没有新式内容的卡（普通说服、同屋无代价）不带记号，旧格式照常
  const t = await start([fullJudge({ a_read: '问话', b_acts: [act('臣想请太后明示', 'say')], f_route: 'check', h_stake: stake('belief', '智谋'), n_touch: [], o_force: 'na' })], { scene: TENT })
  const plain = await t.api('act', { save: t.save, text: '臣想请太后明示' })
  assert.deepEqual([plain.kind, plain.card.ack], ['card', undefined])
  assert.equal((await t.api('resolve', { save: t.save, actionId: plain.card.actionId, choice: 'roll' })).kind, 'result')
  await wait()
})

// ======================== 6 原始协议、引用核验、重试预算、缓存 ========================
{
  const sc = SC[YARD]
  test('#6 协议 · 提示词 schema 的必填项与原始校验同出一处：删掉任何一项都算故障', () => {
    for (const [id, S] of [[YARD, yard()], [TENT, newSession(TENT)]]) {
      const need = judgeNeed(S, SC[id]), req = judgePrompt(S, SC[id], T2.input).schema.required
      const good = { ...T2.nextJudge, m_tracks: [] }
      assert.deepEqual(checkJudge(good, need, readInput(T2.input)), [], id)
      for (const k of req) { const cut = { ...good }; delete cut[k]; assert.ok(checkJudge(cut, need, readInput(T2.input)).length > 0, `${id} 缺 ${k}`) }
      for (const k of ['e_ask', 'h_stake', 'j_effects', 'b_acts', 'o_force']) assert.ok(req.includes(k), `${id} required 含 ${k}`)
    }
  })

  test('#6 接口 · 缺 e_ask／h_stake／j_effects 的票不出卡、不进缓存；九条言行同样走纠错重试而不是一次失败', async () => {
    const cut = { ...T2.nextJudge }
    for (const k of ['e_ask', 'h_stake', 'j_effects']) delete cut[k]
    const s = await start([cut])
    const r = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([r.ok, r.code, s.state.calls.length], [false, 'JUDGE_FAILED', BUDGET])
    assert.deepEqual(Object.keys(s.saved().judgeCache), [])
    const nine = { ...T2.nextJudge, b_acts: [...Array(ACTS_MAX).fill(0).map((_, i) => act(`不存在${i}`)), act('推倒妲己')] }
    assert.match(checkJudge(nine, judgeNeed(yard(), sc), readInput(T2.input)).join(''), /b_acts 至多/)
    const t = await start([nine, T2.nextJudge])
    const ok = await t.api('act', { save: t.save, text: T2.input })
    assert.deepEqual([ok.kind, t.state.calls.length], ['card', 2], '第一次不合格，带纠错说明重判，第二次成了')
    assert.match(t.state.calls[1][t.state.calls[1].length - 1].content, /b_acts 至多/)
  })

  test('#6 建案失败并入同一份重试预算；只有校验与建案都通过的稳定票才入缓存，缓存里的旧票也要重过一遍', async () => {
    // 原始协议合格、建案才查得出毛病（战场效果指到场上没有的东西）
    const bad = { ...T2.nextJudge, j_effects: [fx('object', 'unknown', 'used')] }
    assert.deepEqual(checkJudge(bad, judgeNeed(newSession(YARD), sc), readInput(T2.input)), [])
    const s = await start([bad, T2.nextJudge])
    const c = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([c.kind, s.state.calls.length], ['card', 2])
    assert.match(s.state.calls[1][s.state.calls[1].length - 1].content, /【纠错】.*PROTOCOL/)
    const keys = Object.keys(s.saved().judgeCache)
    assert.equal(keys.length, 1)
    assert.deepEqual(s.saved().judgeCache[keys[0]].parsed, T2.nextJudge, '进缓存的是通过的那一张')
    await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'abandon' })
    // 缓存命中：不再外发
    const hit = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([hit.kind, hit.judge.cached, s.state.calls.length], ['card', true, 2])
    await s.api('resolve', { save: s.save, actionId: hit.card.actionId, choice: 'abandon' })
    // 缓存里塞一张过不了眼下校验的旧票：不照用，重新外发
    const disk = s.saved()
    disk.judgeCache[keys[0]].parsed = bad
    writeFileSync(s.file, JSON.stringify(disk))
    const t = await start([T2.nextJudge], { dirs: s.dirs, save: s.save })
    const re = await t.api('act', { save: t.save, text: T2.input })
    assert.deepEqual([re.kind, re.judge.cached, t.state.calls.length], ['card', false, 1])
    // 全是建案故障：用尽预算才报错
    const u = await start([bad])
    const f = await u.api('act', { save: u.save, text: T2.input })
    assert.deepEqual([f.code, u.state.calls.length, Object.keys(u.saved().judgeCache)], ['JUDGE_FAILED', BUDGET, []])
  })

  test('#6 出处 · 先按完整片段定位再截展示文案：尾巴上编的字混不过去', () => {
    const long = '好'.repeat(120), input = `点头，${long}`, S = yard()
    const forged = { a_read: '点头，叫好', b_acts: [act('点头'), act(`${long}假话`, 'demand')], e_ask: 'favor', f_route: 'check', h_stake: stake('action', '魅力'), j_effects: [fx('commit', 'su_daji', '假话')], n_touch: [], o_force: 'na' }
    assert.deepEqual(locate(readInput(input), `${long}假话`), [], '整段比对：多出来的字找不到出处')
    const r = judged(S, sc, input, forged)
    assert.deepEqual([r.bad, r.fault, r.list.length], [[], '', 1])
    const [{ plan }] = r.list
    assert.deepEqual(plan.acts.map((a) => a.type), ['deed'], '伪造的要求没有出处：丢掉')
    go(S, sc, plan, 'great')
    assert.equal(S.commits.length, 0, '没有凭伪造的要求生成承诺')
    // 合格的长片段：出处是原文范围，展示文案才截短
    const honest = bindActs(readInput(input), [{ type: 'demand', text: long }])[0]
    assert.deepEqual([honest.at.start, honest.at.end], [3, 123])
    // 一处原文只归一条：两条同文，原话里只有一处，第二条没有出处
    assert.deepEqual(bindActs(readInput('点头'), [{ type: 'deed', text: '点头' }, { type: 'deed', text: '点头' }]).map((a) => !!a.at), [true, false])
  })

  test('#6 原文 · 连续空白原样保留：撤回交还原文，缓存摘要按原文分开', async () => {
    const two = '退  一步', one = '退 一步'
    const ticket = (text) => fullJudge({ a_read: '退', b_acts: [act(text)], f_route: 'check', h_stake: stake('maneuver', '身法'), j_effects: [fx('move', '程宗扬', 'yard')], n_touch: [], o_force: 'na' })
    const s = await start([ticket(two)])
    const c = await s.api('act', { save: s.save, text: two })
    assert.deepEqual([c.kind, c.text], ['card', two])
    const back = await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'abandon' })
    assert.equal(back.text, two, '撤回还的是两个空格的原文')
    s.state.script = [ticket(two), ticket(one)]
    const other = await s.api('act', { save: s.save, text: one })
    assert.deepEqual([other.kind, other.judge.cached, s.state.calls.length], ['card', false, 2], '一个空格的是另一句话：不共用缓存')
    assert.equal(Object.keys(s.saved().judgeCache).length, 2)
  })

  test('#6 纯标点 · 「……」与缺闭符的「……都能定位：前者照常进行，后者出读法卡，不再重试三次报系统错误', async () => {
    assert.equal(locate(readInput('……'), '……').length, 1)
    assert.equal(locate(readInput('「……'), '……').length, 1)
    const say = fullJudge({ a_read: '沉默', b_acts: [act('……', 'say')], f_route: 'talk', n_touch: [], o_force: 'na' })
    const s = await start([say])
    const r = await s.api('act', { save: s.save, text: '……' })
    assert.deepEqual([r.ok, s.state.calls.length], [true, 1])
    assert.notEqual(r.code, 'JUDGE_FAILED')
    if (r.kind === 'card') await s.api('resolve', { save: s.save, actionId: r.card.actionId, choice: 'abandon' })
    await wait()
    const t = await start([say])
    const c = await t.api('act', { save: t.save, text: '「……' })
    assert.deepEqual([c.kind, c.card.readings.map((x) => x.id), t.state.calls.length], ['card', ['speech', 'plain'], 1], '漏配：给确认机会')
  })
}

// ======================== 7 「办不到」按账本核实 ========================
{
  test('#7 账上确有的东西报「没有此物」：裁判错判，重判，不写「摸了个空」', () => {
    const sc = SC[CHAIN], S = newSession(CHAIN)
    const r = judged(S, sc, '递交密信', { a_read: '递信', b_acts: [act('递交密信', 'give', 'F1')], f_route: 'impossible', g_block: 'no_object', n_touch: [], o_force: 'na' })
    assert.match(r.fault, /【账面】上确有/)
    assert.deepEqual([r.list, S.turn], [[], 0])
  })

  test('#7 缺物不变台词：不改记成口头声称、不让对方「信了那句话」；裁判报了缺物才按办不到过一拍', () => {
    const sc = SC[YARD], input = '掏出账册'
    const show = (extra = {}) => ({ a_read: '亮账册', b_acts: [act(input, 'show')], e_ask: 'reply', f_route: 'check', h_stake: stake('belief', '智谋'), n_touch: [], o_force: 'na', ...extra })
    // 主角手里另有别的物件、裁判却没说办不到：多半是编号填错——重判
    assert.match(judged(yard(), sc, input, show()).fault, /c_ref 没有对上/)
    const S = yard('yard', 'hall'), plan = only(S, sc, input, show({ f_route: 'impossible', g_block: 'no_object' }))
    assert.deepEqual([plan.fate, plan.block, plan.route], ['impossible', 'no_object', 'auto'])
    const res = go(S, sc, plan, 'great')
    assert.deepEqual(S.acts.map((a) => [a.type, a.evidence, a.outcome]), [['show', 'acted', 'failed']], '账上是没做成的出示，不是 claim_hold/verbal/said')
    assert.deepEqual([S.beliefs.length, S.facts.length], [0, newSession(YARD).facts.length])
    assert.doesNotMatch(res.lines.join(''), /信了/)
    const w = JSON.stringify(writerPrompt(S, sc, plan, res, '').messages)
    assert.match(w, /试着：掏出账册/)
    assert.match(w, /没有做成/)
  })

  test('#7 无依据的效果包（指到场上没有的东西）：重判，不当成客观障碍耗拍扣血', () => {
    const sc = SC[YARD], S = yard()
    const r = judged(S, sc, '退一步', { a_read: '退', b_acts: [act('退一步')], f_route: 'check', h_stake: stake('maneuver', '身法'), j_effects: [fx('object', 'unknown', 'used')], n_touch: [], o_force: 'na' })
    assert.deepEqual(r.bad, [])
    assert.match(r.fault, /unknown/)
    assert.deepEqual([S.turn, S.hero.hp], [0, 80])
    // 各类「办不到」与账本、站位矛盾的同样重判
    const imp = (block, acts = [act('退一步')]) => judged(yard(), sc, '退一步', { a_read: '退', b_acts: acts, f_route: 'impossible', g_block: block, n_touch: [], o_force: 'na' }).fault
    assert.match(imp('out_of_reach'), /这不是够不着/, '同区、物件都在手边')
    assert.match(imp('no_ability', [act('退一步', 'deed', 'F1')]), /本事【账面】上确有/)
    assert.match(judged(yard(), sc, '「退一步」', { a_read: '说', b_acts: [act('退一步', 'say')], f_route: 'impossible', g_block: 'nonsense', n_touch: [], o_force: 'na' }).fault, /开口说话不存在办不到/)
  })

  test('#7 玩家没同意交付：记成没有交出去，不改口成声称持有，执笔也拿不到「交给她」', () => {
    const sc = SC[CHAIN], S = newSession(CHAIN), input = '我将黑魔海密信原件递给吕雉'
    const plan = only(S, sc, input, { a_read: '递信', b_acts: [act(input, 'give', 'F1')], f_route: 'talk', n_touch: [], o_force: 'na' })
    assert.deepEqual(plan.confirms.map((c) => c.id), ['give:F1'])
    const res = go(S, sc, plan, null, { 'give:F1': false })
    const F = S.facts.find((f) => f.id === 'F1')
    assert.deepEqual([F.holder, S.acts.map((a) => [a.type, a.outcome])], [HERO, [['give', 'withheld']]])
    assert.equal(S.acts.some((a) => a.type === 'claim_hold'), false)
    const w = JSON.stringify(writerPrompt(S, sc, plan, res, '').messages)
    assert.equal(w.includes(`做：${input}`), false, '没发生的动作不交给执笔')
    assert.equal(res.shown.includes(input), false)
  })
}

// ======================== 8 察觉由程序核对在场、阻隔和可感知的尝试 ========================
{
  const sc = SC[YARD], stage = fixture.controls.curtain.stage, loss = fixture.controls.curtain.affinityLoss
  test('#8 车帘幕 · c_hidden 非空不等于瞒住：她亲眼看见，照察觉结（扣情面、清配合）', () => {
    const run = (hidden, pub) => {
      const S = newSession(YARD)
      S.stage = stage
      S.coop = { stage, npc: 'su_daji', ask: 'intimacy', t: 0 }
      const aff = S.rel.su_daji.affinity, plan = only(S, sc, T3.input, { ...T3.nextJudge, c_hidden: hidden, d_public: pub })
      go(S, sc, plan)
      return [plan.attempt.perceived, aff - S.rel.su_daji.affinity, S.coop]
    }
    assert.deepEqual(run('', ''), [true, loss, null])
    assert.deepEqual(run('想瞒住她', '她亲眼看见他冒进'), [true, loss, null], '隐藏意图不改变察觉')
  })

  test('#8 战场 · 隔着门、没有路：对方察觉不到，不动怒、不记她的记忆；同区才算看见', () => {
    const far = yard('gate', 'lane')
    far.world.exits.door.state = 'blocked'
    far.world.zones.gate.sight = { ttl: 2 }
    const p = only(far, sc, T3.input, T3.nextJudge)
    assert.deepEqual([p.fate, p.attempt.perceived], ['attempt', false])
    const expr0 = far.expr
    go(far, sc, p)
    assert.notEqual(exprFor(far, sc, p, {}), 'angry')
    assert.equal(far.expr, expr0)
    assert.deepEqual(far.beats ?? [], [])
    const near = yard(), q = only(near, sc, T3.input, T3.nextJudge)
    assert.equal(q.attempt.perceived, true)
  })

  test('#8 执笔材料 · 未察觉：不发「已应允亲近、正顺势配合」，不要求对方应对；账上的旧配合留着', () => {
    const veiled = clone(sc)
    veiled.stages[stage].barrier = { name: '车帘', blocksSight: true }
    const S = newSession(YARD)
    S.stage = stage
    S.coop = { stage, npc: 'su_daji', ask: 'intimacy', t: 0 }
    const [{ plan }] = planAll(S, veiled, T4.input, normJudge(T4.nextJudge)).list
    const res = commitAction(S, veiled, plan, { confirms: {} }, null)
    assert.deepEqual([plan.attempt.perceived, S.coop.ask, res.cost.aff || 0], [false, 'intimacy', 0])
    const w = JSON.stringify(writerPrompt(S, veiled, plan, res, '').messages)
    assert.doesNotMatch(w, /已经应允了亲近之事|顺势配合|当下的应对/)
    assert.match(w, /没有察觉这一步/)
    // 对照：察觉的那一种才要求写她的应对
    const seen = newSession(YARD)
    seen.stage = stage
    const sp = only(seen, sc, T4.input, T4.nextJudge), sr = go(seen, sc, sp)
    assert.match(JSON.stringify(writerPrompt(seen, sc, sp, sr, '').messages), /当下的应对/)
  })
}

// ======================== 9 闲动作与独立伤害预告 ========================
{
  const sc = SC[YARD], P = TUNE.pursuit
  test('#9 闲动作 · 贴身「点头」（will 检定、没有任何效果）：按甲成功失败各扣暴露 8，不按已应对追击算', () => {
    const raw = { a_read: '点头', b_acts: [act('点头')], e_ask: 'none', f_route: 'check', h_stake: stake('will', '魅力'), n_touch: [], o_force: 'na' }
    const plan = only(yard(), sc, '点头', raw)
    assert.equal(plan.engaged, false)
    assert.deepEqual(plan.hpRisk.map((x) => [x.kind, x.max]), Array(4).fill(['expose', P.expose]), '四档同列')
    for (const tier of ['success', 'fail']) {
      const S = yard(), p = only(S, sc, '点头', raw), res = go(S, sc, p, tier)
      assert.deepEqual([S.hero.hp, res.cost.attack.kind], [80 - P.expose, 'expose'], tier)
      assert.deepEqual(S.will, {}, '闲动作不补「议价」')
    }
    // 对照：真正应对追击的腾挪（裁判原判 maneuver、带世界效果）做成了才免这一下
    const dodge = { a_read: '闪到院门', b_acts: [act('闪身退到院门')], f_route: 'check', h_stake: stake('maneuver', '身法'), j_effects: [fx('move', '程宗扬', 'gate')], n_touch: [], o_force: 'na' }
    const D = yard(), dp = only(D, sc, '闪身退到院门', dodge)
    assert.equal(dp.engaged, true)
  })

  test('#9 矛盾先纠错 · 战场上要伤人的动作却报免骰、无赌注、空效果：重判，不免骰记成做到了', () => {
    const S = yard(), r = judged(S, sc, T2.input, { ...T2.nextJudge, f_route: 'auto', h_stake: stake('none'), j_effects: [] })
    assert.deepEqual(r.bad, [])
    assert.match(r.fault, /这是交手/)
    assert.deepEqual([r.list, S.acts.length, S.hero.hp], [[], 0, 80])
  })

  test('#9 独立代价 · 身在火里：免骰未遂也先把火伤列在预告上（与追兵的那一下分开），实扣与预告一致', async () => {
    const S = yard('yard', 'hall')
    S.world.zones.yard.hazard = { kind: 'fire', ttl: 2 }
    const plan = only(S, sc, T3.input, T3.nextJudge)
    assert.equal(plan.fate, 'attempt')
    assert.equal(plan.costs.some((l) => new RegExp(`最多损失 ${TUNE.battle.hazardDamage} 点气血`).test(l)), true, plan.costs.join('|'))
    const res = go(S, sc, plan)
    assert.deepEqual([S.hero.hp, res.cost.hazard.loss, res.cost.attack], [80 - TUNE.battle.hazardDamage, TUNE.battle.hazardDamage, null])
    assert.match(res.tips.join(''), /气血/)
    // 接口：有确定代价就必须先出卡，不直结
    const s = await start([T3.nextJudge])
    const disk = s.saved()
    disk.world.pos[HERO] = 'yard'
    disk.world.zones.yard.hazard = { kind: 'fire', ttl: 2 }
    writeFileSync(s.file, JSON.stringify(disk))
    const t = await start([T3.nextJudge], { dirs: s.dirs, save: s.save })
    const c = await t.api('act', { save: t.save, text: T3.input, alwaysCard: false })
    assert.deepEqual([c.kind, t.saved().hero.hp], ['card', 80])
    assert.match(c.card.costs.join(''), /波及/)
    // 同区又着火：追兵的反制与火伤各列各的
    const both = yard()
    both.world.zones.yard.hazard = { kind: 'fire', ttl: 2 }
    const bp = only(both, sc, T3.input, T3.nextJudge)
    assert.match(bp.costs.join(''), new RegExp(`最多损失 ${P.counter} 点气血`))
    assert.match(bp.costs.join(''), new RegExp(`最多损失 ${TUNE.battle.hazardDamage} 点气血`))
  })
}

// ======================== 10 结算路径不再有关键词裁决；相关数值外置 ========================
{
  test('#10 同一张判词只换原文：「不要提婚约」与「不要提旧事」走同一条路，否定提及不当成求名分', () => {
    const sc = SC[TENT]
    const shape = (input) => {
      const S = newSession(TENT)
      const plan = only(S, sc, `「${input}」`, { a_read: '请她别提', b_acts: [act(input, 'demand')], e_ask: 'reply', f_route: 'check', h_stake: stake('will', '魅力'), m_tracks: [], n_touch: [], o_force: 'na' })
      const dc = computeDC(S, sc, plan, { confirms: {} })
      return JSON.stringify([plan.route, plan.fate, plan.stake.kind, plan.ask, plan.cons, plan.confirms.map((c) => c.id), dc.dc, dc.parts.map((p) => p.label), plan.effects.map((e) => e.op), plan.stake.react || null])
    }
    assert.equal(shape('请你不要提婚约'), shape('请你不要提旧事'))
  })

  test('#10 代码里没有基线遗留的语义词表与正则；pact 只认裁判的结构字段', () => {
    const dm = readFileSync(new URL('../scripts/slice/dm.mjs', import.meta.url), 'utf8')
    for (const gone of ['FORMAL_RE', 'formalIn', 'pactWords', 'publicFactOf', 'NUM_RE', 'NEG_RE', 'THROW_RE', 'FEINT_RE', 'MELEE_RE']) assert.equal(dm.includes(gone), false, gone)
  })

  test('#10 交手／腾挪难度、跨区上限、伤害倍率、状态时长上限都读 tuning.json，并经 source.ts 校验', () => {
    const raw = JSON.parse(readFileSync(new URL('../mod-kit/slice8095/tuning.json', import.meta.url), 'utf8')).default
    assert.deepEqual(sourceModule.validateTuning(raw), [])
    assert.deepEqual(raw.battle, { dc: { combat: 15, maneuver: 12 }, damageUp: { offBalance: 1.3, great: 1.25 }, statusTtlMax: 2, hazardDamage: 15 })
    assert.deepEqual(raw.reach, { stepZones: 1, moveZones: 2 })
    assert.deepEqual([TUNE.battle, TUNE.reach], [raw.battle, raw.reach])
    // 难度确实出自配置
    const S = yard(), sc = SC[YARD], plan = only(S, sc, T2.input, T2.nextJudge)
    assert.equal(T2.expected.dc, computeDC(S, sc, plan, { confirms: {} }).dc)
    const dm = readFileSync(new URL('../scripts/slice/dm.mjs', import.meta.url), 'utf8')
    for (const key of ['TUNE.battle.dc.combat', 'TUNE.battle.dc.maneuver', 'TUNE.reach.moveZones', 'TUNE.battle.damageUp.offBalance', 'TUNE.battle.damageUp.great', 'TUNE.battle.statusTtlMax', 'TUNE.battle.hazardDamage']) assert.ok(dm.includes(key), key)
    const tuned = (patch) => sourceModule.validateTuning(patch(clone(raw)))
    for (const bad of [
      (t) => { t.battle.dc.combat = 0; return t },
      (t) => { t.battle.dc.maneuver = '12'; return t },
      (t) => { t.battle.damageUp.great = 0.5; return t },
      (t) => { t.battle.statusTtlMax = 1.5; return t },
      (t) => { delete t.battle.hazardDamage; return t },
      (t) => { t.reach.moveZones = 0; return t },
      (t) => { delete t.battle; return t },
    ]) assert.ok(tuned(bad).length > 0, String(bad))
  })
}
