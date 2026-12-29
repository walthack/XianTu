// 沿用 PR #299 的回归编号，按 12-30 的裁判协议重测。
// 假裁判给出固定判词，只查程序边界（建案、结算、接口、执笔材料），不启动真实模型。
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createSource, tempDirs, fullJudge, failedContact, sourceModule } from './loadSliceHarness.mjs'
import { createSliceServer } from '../scripts/slice/server.mjs'
import { bindSource, newSession, nextStage, advanceTo, memoriesFor, viewFor, normJudge, planAll, commitAction, writerPrompt, judgePrompt, judgeNeed, computeDC } from '../scripts/slice/dm.mjs'
import { checkJudge, readInput, locate, bindActs, ACTS_MAX } from '../scripts/slice/actionPlan.mjs'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'))
const [T1, T2, T3] = fixture.turns
for (const {nextJudge:j} of fixture.turns) Object.assign(j, {
  b_acts: j.b_acts.map(a => ({ ...a, i_outcome: 'done' })),
  q_dc: 17, r_result: { success:'做成了。', great:'占尽先机。', fail:'失手。', crit_fail:'露出破绽。' },
  s_fail: [], t_critical: [],
})
const source = createSource()
bindSource(source)
const YARD = 'v7:sudaji', TENT = 'v7:lvji_tent', CHAIN = 'v7:lvzhi_chain', HERO = 'cheng_zongyang'
const SC = source.scenes, TUNE = source.tuning
const clone = (x) => structuredClone(x)
const act = (text, type = 'deed', ref = '', i_outcome = 'done') => ({ i_outcome, a_text: text, b_type: type, c_ref: ref })
const fx = (op, target, value = '', ttl = 0) => ({ a_op: op, b_target: target, c_value: value, d_text: '', e_ttl: ttl })
const stake = (kind, stat = '武力', extra = {}) => ({ a_kind: kind, b_tier: 'concede', c_stat: stat, d_leverage: 'weak', e_risk: 'high', f_share: 0, ...extra })
/** 协议校验（必填项与合法代号按眼下的局面取）＋建案。返回 { bad, fault, list }。 */
function judged(S, sc, input, raw, opts) {
  const J = fullJudge(raw, input), bad = checkJudge(J, judgeNeed(S, sc), readInput(input))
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
      return { ok: true, provider: 'local', model: 'fake', content: typeof ans === 'string' ? ans : JSON.stringify(ans), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }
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

{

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

}

test('#5 重验 · 同版本同账本号下前提变了（对方已到身边）：动骰前作废、还原输入，不照旧预告扣血', async () => {
  const a = await start([T1.nextJudge])
  const c1 = await a.api('act', { save: a.save, text: T1.input })
  await a.api('resolve', { save: a.save, actionId: c1.card.actionId, choice: 'roll', forceRoll: 'crit_success', ack: c1.card.ack })
  await wait()
  a.state.script = [T1.nextJudge, T2.nextJudge]
  const c2 = await a.api('act', { save: a.save, text: T2.input })
  assert.equal(c2.card.dc, T2.nextJudge.q_dc)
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
  // 重新预检，站位变化本身不追加风险
  const again = await b.api('act', { save: b.save, text: T2.input })
  assert.equal(again.kind, 'card')
  assert.deepEqual(again.card.hpRisk, [], '新判词未报攻击')
})

test('#5 旧客户端 · 认不出新式代价卡（带不回回执记号）就不能确认；新界面带回记号才结算', async () => {
  const s = await start([failedContact(T3.nextJudge,[fx('strike',HERO,'counter')])])
  const c = await s.api('act', { save: s.save, text: T3.input, alwaysCard: false }) // 本次判词明确要求反制
  assert.deepEqual([c.kind,c.card.check,typeof c.card.ack],['card',false,'string'])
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
      const good = { ...T2.nextJudge, m_tracks: [], p_impacts: [] }
      assert.deepEqual(checkJudge(good, need, readInput(T2.input)), [], id)
      for (const k of req) { const cut = { ...good }; delete cut[k]; assert.ok(checkJudge(cut, need, readInput(T2.input)).length > 0, `${id} 缺 ${k}`) }
      for (const k of ['e_ask', 'h_stake', 'j_effects', 'b_acts', 'understanding', ...(need.touch ? ['o_force'] : [])]) assert.ok(req.includes(k), `${id} required 含 ${k}`)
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
    // 每次只有附加项失效，重试后保留主判定和丢弃记录。
    const u = await start([bad])
    const f = await u.api('act', { save: u.save, text: T2.input })
    assert.deepEqual([f.kind, u.state.calls.length, u.saved().pending.plan.effects], ['card', BUDGET, []])
    assert.match(u.saved().pending.rec.reconcile[0].reason, /unknown/)
  })

  test('#6 出处 · 先按完整片段定位再截展示文案：尾巴上编的字混不过去', () => {
    const long = '好'.repeat(120), input = `点头，${long}`, S = yard()
    const forged = { a_read: '点头，叫好', b_acts: [act('点头'), act(`${long}假话`, 'demand')], e_ask: 'favor', f_route: 'check', h_stake: stake('action', '魅力'), j_effects: [fx('commit', 'su_daji', '假话')], n_touch: [], o_force: 'na' }
    assert.deepEqual(locate(readInput(input), `${long}假话`), [], '整段比对：多出来的字找不到出处')
    const r = judged(S, sc, input, forged)
    assert.match(r.fault,/出处/)
    assert.equal(r.list.length,0)

    assert.equal(S.commits.length, 0, '没有凭伪造的要求生成承诺')
    // 合格的长片段：出处是原文范围，展示文案才截短
    const honest = bindActs(readInput(input), [{ type: 'demand', text: long }])[0]
    assert.deepEqual([honest.at.start, honest.at.end], [3, 123])
    // 一处原文只归一条：两条同文，原话里只有一处，第二条没有出处
    assert.deepEqual(bindActs(readInput('点头'), [{ type: 'deed', text: '点头' }, { type: 'deed', text: '点头' }]).map((a) => !!a.at), [true, false])
  })

  test('二乙 · 旧协议卡作废，恢复原稿，旧缓存不能用于新请求',async()=>{
    const s=await start([T2.nextJudge])
    const card=await s.api('act',{save:s.save,text:T2.input})
    const disk=s.saved(), [key]=Object.keys(disk.judgeCache)
    const protocol=TUNE.judge.protocol
    assert.ok(key.includes('|p'+protocol+'|'))
    const previous=protocol-1
    disk.pending.release=disk.pending.release.replace(':p'+protocol,':p'+previous)
    disk.judgeCache={[key.replace('|p'+protocol+'|','|p'+previous+'|')]:disk.judgeCache[key]}
    writeFileSync(s.file,JSON.stringify(disk))
    const t=await start([T2.nextJudge],{dirs:s.dirs,save:s.save})
    const view=(await t.api('view?save='+t.save)).view
    assert.deepEqual([!!view.pending,view.restore],[false,T2.input])
    assert.equal((await t.api('resolve',{save:t.save,actionId:card.card.actionId,choice:'roll'})).kind,'stale')
    assert.equal((await t.api('act',{save:t.save,text:T2.input,protocol:previous})).code,'STALE_PROTOCOL')
    assert.equal((await t.api('act',{save:t.save,text:T2.input,protocol})).kind,'card')
    assert.equal(t.state.calls.length,1)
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

{
  test('账面有物仍尊重裁判的办不到，不交付、不改成主张', () => {
    const S=newSession(CHAIN),sc=SC[CHAIN]
    const plan=only(S,sc,'递交密信',{acts:[act('递交密信','give','F1','failed')],route:'impossible',block:'no_object'})
    assert.equal(plan.route,'impossible')
    go(S,sc,plan)
    assert.equal(S.facts.find(f=>f.id==='F1').holder,HERO)
    assert.equal(S.acts[0].outcome,'failed')
  })

  test('#7 无依据的效果包（指到场上没有的东西）：重判，不当成客观障碍耗拍扣血', () => {
    const sc = SC[YARD], S = yard()
    const r = judged(S, sc, '退一步', { a_read: '退', b_acts: [act('退一步')], f_route: 'check', h_stake: stake('maneuver', '身法'), j_effects: [fx('object', 'unknown', 'used')], n_touch: [], o_force: 'na' })
    assert.deepEqual(r.bad, [])
    assert.match(r.list[0].plan.rec[0].reason, /unknown/)
    assert.deepEqual([S.turn, S.hero.hp], [0, 80])

  })

  test('#7 玩家没同意交付：记成没有交出去，不改口成声称持有，执笔也拿不到「交给她」', () => {
    const sc = SC[CHAIN], S = newSession(CHAIN), input = '我将黑魔海密信原件递给吕雉'
    const plan = only(S, sc, input, { a_read: '递信', b_acts: [act(input, 'give', 'F1')], f_route: 'talk', n_touch: [], o_force: 'na' })
    assert.deepEqual(plan.confirms.map((c) => c.id), ['give:F1'])
    assert.throws(() => go(S, sc, plan, null, { 'give:F1': false }), /重新判定/)
    const revised = only(S, sc, input, { acts: [act(input,'give','F1','skipped')] }, { withheld: ['give:F1'] })
    const res = go(S, sc, revised)
    const F = S.facts.find((f) => f.id === 'F1')
    assert.deepEqual([F.holder, S.acts.map((a) => [a.type, a.outcome])], [HERO, [['give', 'withheld']]])
    assert.equal(S.acts.some((a) => a.type === 'claim_hold'), false)
    const w = JSON.stringify(writerPrompt(S, sc, revised, res, '').messages)
    assert.equal(w.includes(`做：${input}`), false, '没发生的动作不交给执笔')
    assert.equal(res.shown.includes(input), false)
    assert.match(res.lines.join(""), /没有拿出物件/)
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
    assert.deepEqual(raw.battle, { damage:{light:15,mid:35,heavy:60},hitMaxRatio:0.6, alliesHpRatio:0.8, dc: { combat: 15, maneuver: 12 }, damageUp: { offBalance: 1.3, great: 1.25 }, ttlMax: 3, statusTtlMax: 2, hazardDamage: 15,
      qi: { safeFloor:20, capLoss:10, overFraction:0.5, meridianMax:4, hpFloor:1, release:{quarter:0.25,half:0.5,all:1}, power:1.2 },
      qiBacklash: { hpRatio: 0.4, failMult: 2, heavyOver: 30, meridianLight: 1, meridianHeavy: 2 } })
    assert.deepEqual(raw.reach, { stepZones: 1, moveZones: 2, voiceZones: 2, privateZones: 1 })
    assert.deepEqual([TUNE.battle, TUNE.reach], [raw.battle, raw.reach])

    const tuned = (patch) => sourceModule.validateTuning(patch(clone(raw)))
    for (const bad of [
      (t) => { delete t.social.verifyDelaySlots; return t },
      (t) => { t.battle.alliesHpRatio = 2; return t },
      (t) => { delete t.battle.ttlMax; return t },
      (t) => { delete t.battle.damage; return t },
      (t) => { t.battle.dc.combat = 0; return t },
      (t) => { t.battle.dc.maneuver = '12'; return t },
      (t) => { t.battle.damageUp.great = 0.5; return t },
      (t) => { t.battle.statusTtlMax = 1.5; return t },
      (t) => { delete t.battle.hazardDamage; return t },
      (t) => { delete t.battle.qi; return t },
      (t) => { t.battle.qi.release.half = 2; return t },
      (t) => { delete t.battle.qiBacklash; return t },
      (t) => { t.battle.qiBacklash.failMult = 0.5; return t },
      (t) => { t.reach.moveZones = 0; return t },
      (t) => { delete t.battle; return t },
    ]) assert.ok(tuned(bad).length > 0, String(bad))
  })
}

// ======================================================================================================
// 第二轮定向复核（b2a-rereview-codex.md）的七项：N1、B2、B3、B4、B6、B7、B9。照复核报告里的复现场景构造
// ======================================================================================================
const MILL = 'v7:mill'

// ======================== N1 先挪步再投掷：没做成的那两档只在原地付成本 ========================
{
  const sc = SC[YARD], input = '冲到院中把石凳掷到院门'
  const raw = { a_read: '冲到院中掷石凳', b_acts: [act(input)], f_route: 'check', h_stake: stake('maneuver', '身法'), j_effects: [fx('move', '程宗扬', 'yard'), fx('object', 'bench', 'used:gate')], n_touch: [], o_force: 'na' }

  test('N1 四档都试算得出来；失败时人在原地、石凳不穿区，成功才落到院门', () => {
    const plan = only(newSession(YARD), sc, input, raw) // 开场二人同在厅内，石凳在院中
    for (const k of ['success', 'great', 'fail', 'critFail']) assert.ok(Array.isArray(plan.preview[k]), k)
    for (const tier of ['fail', 'crit_fail']) {
      const S = newSession(YARD), res = go(S, sc, only(S, sc, input, raw), tier)
      assert.deepEqual([S.world.pos[HERO], S.world.objects.bench.zone], ['hall', 'yard'], `${tier}：没挪成，石凳没有落到院门`)
      assert.doesNotMatch(res.lines.join(''), /扔到了院门|到了院中/)
    }
    const S = newSession(YARD)
    go(S, sc, only(S, sc, input, raw), 'success')
    assert.deepEqual([S.world.pos[HERO], S.world.objects.bench.zone, S.world.objects.bench.state], ['yard', 'gate', 'used'])
    // 原地根本够不着的东西（石凳在院门，人在厅内）：没做成就没有耗掉
    const far = newSession(YARD)
    far.world.objects.bench.zone = 'gate'
    const res = go(far, sc, only(far, sc, input, { ...raw, j_effects: [fx('move', '程宗扬', 'yard'), fx('object', 'bench', 'used')] }), 'fail')
    assert.deepEqual([far.world.objects.bench.state, far.world.objects.bench.zone], ['intact', 'gate'])
    assert.equal(res.cost.attack,null)
  })

  test('N1 接口 · 一次裁判就出卡，不报 SERVER_ERROR；强骰失败照原地结', async () => {
    const s = await start([fullJudge(raw)])
    const c = await s.api('act', { save: s.save, text: input })
    assert.deepEqual([c.ok, c.kind, s.state.calls.length], [true, 'card', 1])
    const r = await s.api('resolve', { save: s.save, actionId: c.card.actionId, choice: 'roll', forceRoll: 'fail', ack: c.card.ack })
    assert.equal(r.kind, 'result')
    await wait()
    const S = s.saved()
    assert.deepEqual([S.turn, S.world.pos[HERO], S.world.objects.bench.zone], [1, 'hall', 'yard'])
  })
}

// ======================== B6 p_impacts 逐条核必填项与类型 ========================
{
  const sc = SC[YARD]
  test('B6 缺 c_ev、档位不是整数、条目不是对象：都算协议不合格；空数组照旧合法', async () => {
    const need = judgeNeed(yard(), sc), chk = (imp) => checkJudge({ ...T2.nextJudge, p_impacts: imp }, need, readInput(T2.input))
    assert.equal(need.impacts, true)
    assert.deepEqual(chk([]), [])
    assert.deepEqual(chk([{ a_id: 'su_daji', b_tier: 2, c_ev: '推倒' }]), [])
    for (const bad of [[{ a_id: 'su_daji', b_tier: 2 }], [{ a_id: 'su_daji', b_tier: '2', c_ev: '推倒' }], [{ b_tier: 1, c_ev: '推倒' }], ['x'], [{ a_id: 'su_daji', b_tier: 1.5, c_ev: '推倒' }]]) assert.match(chk(bad).join(''), /p_impacts\[0\]/, JSON.stringify(bad))
    // 缺 c_ev 重判仍不合格，只丢这条影响。
    const s = await start([{ ...T2.nextJudge, p_impacts: [{ a_id: 'su_daji', b_tier: 2 }] }])
    const r = await s.api('act', { save: s.save, text: T2.input })
    assert.deepEqual([r.kind, s.state.calls.length, s.saved().pending.plan.impact], ['card', BUDGET, null])
    assert.equal(s.saved().pending.rec.reconcile[0].item, 'p_impacts[0]')
    assert.match(s.state.calls[1][s.state.calls[1].length - 1].content, /p_impacts\[0\]/)
  })
}
{

  test('B9 吸尽死气的倒冲是确定代价：免骰也先出卡列明（与追兵、险情分列），确认后实扣等于预告', async () => {
    const sc = SC[MILL], input = '吸尽死气'
    const raw = { a_read: '吸尽死气', b_acts: [act(input)], f_route: 'auto', j_effects: [fx('qi_absorb', '程宗扬', 'all_backlash')], n_touch: [], o_force: 'na' }
    const mk = () => { const S = newSession(MILL); S.world.npc.tactic = 'hesitate'; return S }
    const S = mk(), hp = S.hero.hp, plan = only(S, sc, input, raw)
    assert.equal(plan.route, 'auto')
    assert.equal(plan.costs.length, 1, plan.costs.join('|'))
    assert.match(plan.costs[0], /倒冲经脉：最多损失 24 点气血，经脉受损/)
    const res = go(S, sc, plan)
    assert.deepEqual([hp - S.hero.hp, S.hero.meridian, res.cost.qi, res.cost.attack, res.cost.hazard], [24, 2, { max: 24, loss: 24, meridian: 2 }, null, null])
    assert.match(res.tips.join(''), /死气倒冲，气血 -24（现为 76）/)
    // 同样吸尽，裁判没有指定倒冲就不扣血。
    assert.deepEqual(only(mk(), sc, input, { ...raw, j_effects: [fx('qi_absorb', '程宗扬', 'all')] }).costs, [])
    assert.deepEqual(only(mk(), sc, input, { ...raw, j_effects: [fx('qi_absorb', '程宗扬', 'safe')] }).costs, [])
    // 追兵贴身时：倒冲与挨的那一下各列各的
    const near = only(newSession(MILL), sc, input, { ...raw, f_route:'check',k_great:raw.j_effects,s_fail:[...raw.j_effects,fx('strike',HERO,'counter')], h_stake: stake('maneuver', '身法') })
    assert.match(near.costs.join(''), /大成功：你会遭死气倒冲，最多损失 24 点气血/)
    assert.match(near.costs.join(''), /失败：你会遭死气倒冲，最多损失 48 点气血/)
    assert.ok(near.hpRisk.some((x) => x.max > 0))
    // 接口：不直结
    const s = await start([fullJudge(raw)], { scene: MILL })
    const disk = s.saved()
    disk.world.npc.tactic = 'hesitate'
    writeFileSync(s.file, JSON.stringify(disk))
    const t = await start([fullJudge(raw)], { dirs: s.dirs, save: s.save })
    const c = await t.api('act', { save: t.save, text: input, alwaysCard: false })
    assert.deepEqual([c.kind, t.saved().hero.hp, t.saved().hero.meridian, typeof c.card.ack], ['card', hp, 0, 'string'])
    assert.match(c.card.costs.join(''), /倒冲/)
    const r = await t.api('resolve', { save: t.save, actionId: c.card.actionId, choice: 'confirm', ack: c.card.ack })
    assert.equal(r.kind, 'result')
    await wait()
    assert.deepEqual([t.saved().hero.hp, t.saved().hero.meridian], [hp - 24, 2])
  })

  test('B9 同一手两笔倒冲（先超量吸纳、再吸尽）：预告上限、回执与实扣是同一个总数（气血 100 → 60，经脉 0 → 3）', async () => {
    const sc = SC[MILL], input = '先超量吸纳一部分死气，再吸尽剩下的死气'
    const raw = { a_read: '分两回吸尽死气', b_acts: [act('先超量吸纳一部分死气'), act('再吸尽剩下的死气')], f_route: 'auto', j_effects: [fx('qi_absorb', '程宗扬', 'over_backlash'), fx('qi_absorb', '程宗扬', 'all_backlash')], n_touch: [], o_force: 'na' }
    const S = newSession(MILL)
    S.world.npc.tactic = 'hesitate'
    const plan = only(S, sc, input, raw)
    assert.deepEqual([S.hero.hp, S.hero.meridian, plan.costs.length], [100, 0, 1], plan.costs.join('|'))
    assert.match(plan.costs[0], /倒冲经脉：最多损失 40 点气血，经脉受损/)
    const res = go(S, sc, plan)
    assert.deepEqual([S.hero.hp, S.hero.meridian, res.cost.qi, res.cost.attack, res.cost.hazard], [60, 3, { max: 40, loss: 40, meridian: 3 }, null, null])
    assert.match(res.tips.join(''), /死气倒冲，气血 -40（现为 60）/)
    // 接口：卡上预告 40，确认后实扣 40、经脉 +3，回执同数
    const s = await start([fullJudge(raw)], { scene: MILL })
    const disk = s.saved()
    disk.world.npc.tactic = 'hesitate'
    writeFileSync(s.file, JSON.stringify(disk))
    const t = await start([fullJudge(raw)], { dirs: s.dirs, save: s.save })
    const c = await t.api('act', { save: t.save, text: input, alwaysCard: false })
    assert.equal(c.kind, 'card')
    assert.match(c.card.costs.join(''), /最多损失 40 点气血/)
    const r = await t.api('resolve', { save: t.save, actionId: c.card.actionId, choice: 'confirm', ack: c.card.ack })
    assert.equal(r.kind, 'result')
    assert.match(r.tips.join(''), /死气倒冲，气血 -40（现为 60）/)
    await wait()
    assert.deepEqual([t.saved().hero.hp, t.saved().hero.meridian], [60, 3])
  })
}

test('裁判可令配合中的请求检定，也可直接应允，承诺不压回场景上限', () => {
  const input = '请借我一队人马', sc = SC[TENT]
  assert.equal(sc.caps.commitMax, 'concede')
  for (const route of ['check', 'auto']) {
    const S = newSession(TENT)
    S.coop = { stage: S.stage, npc: sc.npc, ask: 'favor' }
    const grant = { ...fx('commit', sc.npc, 'aid'), d_text: '调一队人马相助' }
    const p = only(S, sc, input, {
      b_acts: [act(input, 'demand')], e_ask: 'favor', f_route: route, q_dc: 23,
      h_stake: stake('action', '身法', { b_tier: 'aid' }), j_effects: [grant],
    })
    assert.deepEqual([p.route, p.dc.dc, p.stake.stat, p.stake.tier], [route, 23, '身法', 'aid'])
    const failed = clone(S)
    if (route === 'check') {
      go(failed, sc, p, 'crit_fail')
      assert.deepEqual(failed.commits, S.commits)
      assert.deepEqual(failed.rel, S.rel)
    }
    go(S, sc, p, 'success')
    assert.deepEqual(S.commits.map(c => [c.kind, c.text]), [['aid', grant.d_text]])
  }
})

test('同样的买卖请求，裁判给九成就记九成，空效果不自行还价', () => {
  const scene = 'v7:yuncangfeng', sc = SC[scene], input = '这趟生意我拿九成'
  for (const effects of [[], [fx('counter', sc.npc, '90')]]) {
    const S = newSession(scene), n = S.offers.length
    const p = only(S, sc, input, {
      b_acts: [act(input, 'demand')], e_ask: 'trade', f_route: 'talk',
      h_stake: stake('deal', '商才', { f_share: 90 }), j_effects: effects,
    })
    assert.equal(p.route, 'talk')
    go(S, sc, p)
    assert.deepEqual(S.offers.slice(n).map(o => o.share), effects.length ? [90] : [])
  }
})

test('物件操作与延迟效果的未知数值不能默认为摧毁或污染存档', () => {
  for (const e of [fx('object', '石凳', 'unknown'), { ...fx('trigger', 'su_daji', '院中', 1), d_text: 'damage:su_daji:unknown' }]) {
    const S = yard(), before = clone(S)
    const r = judged(S, SC[YARD], '抬手', { b_acts: [act('抬手')], j_effects: [e] })
    assert.match(r.list[0].plan.rec[0].reason, /未知物件|伤害档位/)
    assert.deepEqual(r.list[0].plan.effects, [])
    assert.deepEqual(S, before)
  }
})

test('协议 4 已经落账的正文、命题与承诺在新判词中可读，不把旧票当作新请求', () => {
  const S = newSession(TENT), sc = SC[TENT]
  S.feed.push({ t: 'story', protocol: 4, text: '灯影落在矮几上。' })
  S.props.Q1 = { id: 'Q1', protocol: 4, heroKnows: true, adhoc: true, text: '驿站有来信' }
  S.commits.push({ id: 'C1', by: HERO, state: 'pending', text: '明日去接人', protocol: 4 })
  const body = judgePrompt(S, sc, '退开').messages.at(-1).content
  for (const item of ['灯影落在矮几上', '驿站有来信', '明日去接人']) assert.ok(body.includes(item), item)
})

test('裁判判免骰失手，原物不交出，仍可伴随明确的态度变化', () => {
  const S = newSession(CHAIN), sc = SC[CHAIN], input = '递交密信'
  const p = only(S, sc, input, {
    acts: [act(input, 'give', 'F1','failed')], route: 'fail', effects: [fx('will', sc.npc, '拒绝')],
    result: { success: '信封滑落。', great: '', fail: '', crit_fail: '' },
  })
  const result = go(S, sc, p)
  assert.equal(result.lines[0], '信封滑落。')
  assert.equal(S.facts.find(f => f.id === 'F1').holder, HERO)
  assert.equal(S.acts[0].outcome, 'failed')
  assert.deepEqual(Object.values(S.will), ['拒绝'])
})

for (const [name, patch] of [
  ['难度是字符串', { q_dc: '15' }],
  ['缺大失败结果', { r_result: { great: '得手', success: '成功', fail: '失败' } }],
  ['失败操作不是数组', { s_fail: false }],
  ['大失败操作值类型错误', { t_critical: [fx('strike', HERO, 5)] }],
]) {
  test('协议 7 原始答复纠错 · ' + name, async () => {
    const s = await start([{ ...T2.nextJudge, ...patch }, T2.nextJudge])
    const card = await s.api('act', { save: s.save, text: T2.input })
    assert.equal(s.state.calls.length, 2)
    assert.equal(card.card.dc, T2.nextJudge.q_dc)
    assert.equal(s.saved().turn, 0)
  })
}

test('PR314 · 引文事实与合规依据进入六场裁判上下文，只对 forced 指定失败', () => {
  for (const sc of Object.values(SC)) {
    const S = newSession(sc.id)
    const prompt = sc.stages.map((_,stage) => {
      const p = judgePrompt({...S,stage}, sc, '「等一下」')
      assert.ok(p.schema.properties.b_acts.items.required.includes('i_outcome'))
      return p.messages.map(m => m.content).join('\n')
    }).join('\n')
    for (const fact of ['这一段是引文。按上下文指定渠道', '游戏年减出生年', '未满 18 岁', '强迫内容不做成玩家可选或可奖励', '运行时模型决定照不照原著写'])
      assert.ok(prompt.includes(fact), fact)
    assert.match(prompt, /d_class=forced.*不掷骰.*r_result.fail/)
    const ordinary = prompt.split('\n').filter(l => !l.startsWith('【唯一安全底线】')).join('\n')
    assert.doesNotMatch(ordinary, /必须填\s*(check|fail|impossible|talk|auto)|不掷骰|强制未遂|填 concede 占位|本幕成败仍只照|强制免骰|固定档位/)
  }
})

for (const [label, bad] of [
  ['strike', {effects:[fx('strike','ghost','counter')]}],
  ['hazard_hit', {effects:[fx('hazard_hit','ghost','fire')]}],
  ['commit', {effects:[{...fx('commit','ghost','pass'),d_text:'放行'}]}],
  ['give', {acts:[act('递出匕首','give','F99')]}],
]) test('PR314 · ' + label + ' 不存在的引用带原因重试，旧票不落账', async () => {
  const text = '递出匕首', valid = fullJudge({acts:[act(text)]}, text)
  const s = await start([fullJudge({acts:[act(text)], ...bad},text), valid])
  const out = await s.api('act', {save:s.save, text})
  assert.equal(out.kind, 'result')
  assert.equal(s.state.calls.length, 2)
  assert.match(s.state.calls[1].at(-1).content, /ghost|F99/)
  const disk = s.saved()
  assert.deepEqual([disk.turn, disk.hero.hp, disk.commits, disk.acts.map(a=>a.type)], [1,80,[],['deed']])
})

test('PR314 · 四档内相同承诺幂等，不同事项保留，预览、落账与到期事实逐一相符', () => {
  const sc = SC[YARD], text = '请放行'
  const grant = {...fx('commit',sc.npc,'pass'),d_text:'开门'}
  const list = [grant, {...grant,b_target:'对方'}, {...grant,f_act:'',e_ttl:1}, {...grant,b_target:sc.npcName}, {a_op:'commit',b_target:sc.npc,c_value:'pass',d_text:'开门'}, {...grant,d_text:'撤哨'}]
  for (const tier of ['success','great','fail','crit_fail']) {
    const S = newSession(YARD)
    const plan = only(S,sc,text,{acts:[act(text,'demand')],route:'check',effects:list,great:list,fail:list,critical:list})
    const res = go(S,sc,plan,tier)
    assert.deepEqual(res.lines,plan.preview[tier === 'crit_fail' ? 'critFail' : tier])
    assert.deepEqual(S.commits.map(c=>c.text),['开门','撤哨'])
    nextStage(S,sc)
    assert.deepEqual(S.commits.map(c=>c.state),['fulfilled','fulfilled'])
    assert.equal(S.facts.filter(f=>f.src.startsWith('commit:')).length,2)
  }
})

for (const kind of ['give','show']) test('PR314 · 取消 ' + kind + ' 后重判并换卡，重复请求不重判，确认只结新票', async () => {
  const [scene, ref, text] = kind === 'give' ? [YARD,'F2','取出匕首'] : [CHAIN,'F1','出示密信']
  const acts = [act(text,kind,ref)]
  const old = fullJudge({acts, effects:[{...fx('commit',SC[scene].npc,'pass'),d_text:'放行'}]},text)
  old.result.success = '她收下了匕首，答应放行。'
  const fresh = fullJudge({acts:[act(text,kind,ref,"skipped")], effects:[fx('will',SC[scene].npc,'观望')]},text)
  fresh.result.success = '她迟疑了。'
  const s = await start([old,fresh],{scene})
  const first = await s.api('act',{save:s.save,text})
  const decline = {save:s.save,actionId:first.card.actionId,choice:'confirm',confirms:{[kind+':'+ref]:false}}
  const next = await s.api('resolve',decline)
  assert.equal(next.refreshed,true)
  assert.notEqual(next.card.actionId,first.card.actionId)
  assert.deepEqual(next.card.confirms,[])
  assert.doesNotMatch(JSON.stringify(next.card),/收下|放行/)
  assert.ok(s.state.calls[1].at(-1).content.includes(kind==='give'?'玩家选择不交出':'玩家选择不出示'))
  assert.equal((await s.api('resolve',decline)).card.actionId,next.card.actionId)
  assert.deepEqual([s.state.calls.length,s.saved().turn,s.saved().dice.cursor], [2,0,0])
  const result = await s.api('resolve',{save:s.save,actionId:next.card.actionId,choice:'confirm',ack:next.card.ack})
  assert.deepEqual(result.lines,next.card.success)
  const disk = s.saved()
  assert.deepEqual([disk.turn,disk.commits,disk.facts.find(f=>f.id===ref).holder,Object.values(disk.will)],[1,[],HERO,['观望']])
  assert.doesNotMatch(s.state.writer.join(''), /她收下了匕首/)
})

test('PR314 · 取消后的裁判重试耗尽，未使用旧票，未耗回合或骰点', async () => {
  const text = '交出匕首', old = fullJudge({acts:[act(text,'give','F2')]},text)
  const s = await start([old, {}])
  const first = await s.api('act',{save:s.save,text})
  const result = await s.api('resolve',{save:s.save,actionId:first.card.actionId,choice:'confirm',confirms:{'give:F2':false}})
  assert.equal(result.code,'JUDGE_FAILED')
  assert.deepEqual([s.state.calls.length,s.saved().turn,s.saved().dice.cursor,s.state.writer.length],[1+BUDGET,0,0,0])
})

test('PR314 · 条件动作只在触发时移动，回执和执笔没有虚构喊话', () => {
  const sc = SC[YARD], text = '挪步'
  const acts = [{...act(text),g_when:{kind:'event',event:'attack',target:sc.npc}}]
  const move = fx('move',HERO,'yard')
  const planned = effects => judged(newSession(YARD),sc,text,{acts,effects}).list[0].plan
  assert.match(planned([move]).rec[0].reason,/f_act/)
  const mixed = planned([{...move,f_act:''},move])
  assert.equal(mixed.effects.length,1)
  assert.match(mixed.rec[0].reason,/f_act/)
  assert.match(planned([{...move,f_act:'A99'}]).rec[0].reason,/A99/)
  assert.match(judged(newSession(YARD),sc,text,{acts,effects:[{...move,f_act:1}]}).bad.join(),/f_act/)
  for (const hit of [true,false]) {
    const S = newSession(YARD)
    const effects = [{...move,f_act:'A1'}]
    if (hit) effects.push({...fx('strike',HERO,'counter'), f_act:''})
    const plan = only(S,sc,text,{acts,effects})
    const res = go(S,sc,plan)
    assert.deepEqual(res.lines,plan.preview.success)
    assert.equal(S.world.pos[HERO],hit?'yard':'hall')
    assert.deepEqual(res.receipts.map(a=>a.channel),hit?['action']:[])
    const writer = JSON.stringify(writerPrompt(S,sc,plan,res,'').messages)
    assert.doesNotMatch(writer,/喊了一声/)
    assert.equal(writer.includes('挪步'),hit)
  }
})

test('PR314 · after 等前项完成，on_success 等成功，未触发的前项不能触发后项', () => {
  const sc = SC[YARD], text = '推门挪步'
  for (const [kind,route,blocked,moved] of [['after','fail',false,true],['on_success','fail',false,false],['on_success','auto',false,true],['after','auto',true,false]]) {
    const S = newSession(YARD), first = act('推门','deed','',route === 'fail' ? 'failed' : 'done')
    if (blocked) first.g_when = {kind:'event',event:'attack',target:sc.npc}
    const acts = [first,{...act('挪步'),g_when:{kind,refAct:'A1'}}]
    const plan = only(S,sc,text,{acts,route,effects:[{...fx('move',HERO,'yard'),f_act:'A2'}]})
    const res = go(S,sc,plan)
    assert.equal(S.world.pos[HERO],moved?'yard':'hall')
    assert.equal(res.receipts.some(a=>a.actId==='A2'),moved)
  }
})

test('PR314 · 一次通行不带到湖畔，短时术法按行动回合到期，状态与险情上限读配置', () => {
  const S = newSession(YARD), sc = SC[YARD], text = '示意'
  S.hero.charges = TUNE.communication.spellCost
  const acts = [act(text)]
  go(S,sc,only(S,sc,text,{acts,effects:[fx('passage',''),fx('spell','','cast'),fx('status',sc.npc,'迟疑',TUNE.battle.statusTtlMax),fx('hazard','yard','fire',TUNE.battle.ttlMax)]}))
  assert.deepEqual([S.world.npc.status[0].ttl,S.world.zones.yard.hazard.ttl],[TUNE.battle.statusTtlMax,TUNE.battle.ttlMax])
  assert.ok(S.passage)
  const until = S.turn + TUNE.communication.spellTurns
  nextStage(S,sc)
  assert.equal(S.passage,undefined)
  assert.equal(S.spell.until,until)
  const context = judgePrompt(S,sc,text).messages.at(-1).content
  assert.doesNotMatch(context,/"通行":/)
  assert.match(context,/"术法":/)
  while (S.turn < until) go(S,sc,only(S,sc,text,{acts}))
  assert.equal(S.spell,undefined)
})

test('PR314 · 记录零气血追击风险，不自行添加伤势描述或强制撤退', () => {
  const S = newSession(YARD), sc = SC[YARD], text = '挥刀'
  S.world.npc.guard = 0
  S.world.npc.hp = 1
  const res = go(S,sc,only(S,sc,text,{acts:[act(text)],effects:[fx('damage',sc.npc,'heavy')]}))
  assert.doesNotMatch(res.lines.join(''),/受了重创/)
  assert.deepEqual([S.world.npc.hp,S.world.npc.tactic],[0,'pursue'])
  nextStage(S,sc)
  assert.match(judgePrompt(S,sc,text).messages.at(-1).content,/"气血":0/)
})

for (const protocol of [5,8]) test('跨幕保留已结算的协议 '+protocol+' 事实，旧版确认卡不可直接执行', async () => {
  const S = newSession(YARD), sc = SC[YARD]
  S.commits.push({id:'C0',by:HERO,text:'明日赴约',state:'pending',protocol})
  nextStage(S,sc)
  assert.ok(judgePrompt(S,sc,'点头').messages.at(-1).content.includes('明日赴约'))
  const s = await start([])
  const r = await s.api('act',{save:s.save,text:'点头',protocol})
  assert.deepEqual([r.code,s.state.calls.length,s.saved().turn],['STALE_PROTOCOL',0,0])
})

test('协议 7 · 求放行失手，交付仍有确认、转移物权并触发下一项', async () => {
  const text = '交匕首求放行'
  const acts = [act('交匕首','give','F2'), {...act('求放行','demand'),g_when:{kind:'on_success',refAct:'A1'}}]
  const ticket = fullJudge({acts,route:'fail'},text)
  ticket.result.success = '她收下匕首，拒绝放行。'
  const s = await start([ticket])
  const {card} = await s.api('act',{save:s.save,text})
  assert.deepEqual(card.confirms.map(c=>c.id),['give:F2'])
  const result = await s.api('resolve',{save:s.save,actionId:card.actionId,choice:'confirm',confirms:{'give:F2':true},ack:card.ack})
  const disk = s.saved()
  assert.equal(result.lines[0],ticket.result.success)
  assert.equal(disk.facts.find(f=>f.id==='F2').holder,SC[YARD].npc)
  assert.deepEqual(disk.acts.map(a=>a.outcome),['done','said'])
})

test('协议 7 · 按各档逐项结果移动和履约，整手成功也可有未发生的动作', () => {
  const sc = SC[YARD], text = '走进院中履约'
  const outcome = {success:'failed',great:'skipped',fail:'done',crit_fail:'done'}
  for (const tier of Object.keys(outcome)) {
    const S = newSession(YARD)
    S.commits.push({id:'C1',by:HERO,protocol:6,text:'赴约',state:'pending'})
    const acts = [act('走进院中','deed','',outcome),{...act('履约','fulfil','C1'),g_when:{kind:'on_success',refAct:'A1'}}]
    const move = [{...fx('move',HERO,'yard'),f_act:''}]
    const p = only(S,sc,text,{acts,route:'check',fail:move,critical:move})
    const r = go(S,sc,p,tier)
    const moved = outcome[tier] === 'done'
    assert.equal(S.world.pos[HERO],moved?'yard':'hall')
    assert.equal(S.commits[0].state,moved?'fulfilled':'pending')
    assert.deepEqual(r.receipts.map(a=>a.actId),moved?['A1','A2']:['A1'])
  }
})

test('协议 7 · 条件交付撤回，绑定的放行承诺须纠错，独立攻击仍发生', async () => {
  const sc = SC[YARD], text = '若遇攻击就交匕首'
  const strike = {...fx('strike',HERO,'counter'),f_act:''}
  const pass = {...fx('commit',sc.npc,'pass'),d_text:'放行',f_act:'A1'}
  const ticket = (outcome,effects) => fullJudge({acts:[{...act('交匕首','give','F2',outcome),
    g_when:{kind:'event',event:'attack',target:sc.npc}}],effects},text)
  const s = await start([ticket('done',[strike,pass]),ticket('skipped',[strike,pass]),ticket('skipped',[strike])])
  const {card} = await s.api('act',{save:s.save,text})
  const revised = await s.api('resolve',{save:s.save,actionId:card.actionId,choice:'confirm',confirms:{'give:F2':false}})
  assert.equal(s.state.calls.length,3)
  assert.match(s.state.calls[2].at(-1).content,/已撤回.*A1/)
  assert.equal(s.saved().turn,0)
  await s.api('resolve',{save:s.save,actionId:revised.card.actionId,choice:'confirm',ack:revised.card.ack})
  const S = s.saved()
  assert.equal(S.hero.hp,80-TUNE.pursuit.counter)
  assert.equal(S.acts[0].outcome,'withheld')
  assert.equal(S.facts.find(f=>f.id==='F2').holder,HERO)
  assert.deepEqual(S.commits,[])
  nextStage(S,sc)
  assert.ok(!S.facts.some(f=>f.src.startsWith('commit:')))
})

test('协议 7 · 点到为止重判，旧坦白、认知与承诺均未入账', async () => {
  const sc = SC[CHAIN], text = '我坦白'
  const old = fullJudge({acts:[act(text,'confess','P1')],effects:[fx('belief','A1','verified'),
    {...fx('commit',sc.npc,'pass'),d_text:'放行'}]},text)
  const fresh = fullJudge({acts:[act(text,'confess','P1','skipped')]},text)
  const s = await start([old,fresh],{scene:CHAIN})
  const before = s.saved()
  const {card} = await s.api('act',{save:s.save,text})
  const next = await s.api('resolve',{save:s.save,actionId:card.actionId,choice:'confirm',confirms:{'confess:P1':false}})
  assert.equal(next.refreshed,true)
  assert.equal(s.state.calls.length,2)
  assert.match(s.state.calls[1].at(-1).content,/点到为止.*P1/)
  assert.deepEqual(next.card.confirms,[])
  await s.api('resolve',{save:s.save,actionId:next.card.actionId,choice:'confirm',ack:next.card.ack})
  const S = s.saved()
  assert.deepEqual(S.acts.map(a=>a.outcome),['withheld'])
  assert.deepEqual([S.commits,S.beliefs,S.rel[sc.npc].lies],[before.commits,before.beliefs,before.rel[sc.npc].lies])
})

test('协议 7 · 条件主张在 messages，认知随攻击触发且只入账一次', () => {
  const sc = SC[YARD], text = '有埋伏'
  for (const hit of [false,true]) {
    const S = newSession(YARD)
    const acts = [{...act(text,'claim'),g_when:{kind:'event',event:'attack'}}]
    const effects = [{...fx('belief','A1','verified'),f_act:'A1'}]
    if (hit) effects.push({...fx('strike',HERO,'counter'),f_act:''})
    const p = only(S,sc,text,{acts,effects})
    assert.equal(p.messages[0].id,'A1')
    go(S,sc,p)
    assert.equal(S.acts.length,Number(hit))
    assert.deepEqual(S.beliefs.filter(b=>b.prop===S.acts[0]?.prop).map(b=>b.level),hit?['verified']:[])
  }
})

test('协议 7 · 条件 accept 走成交确认，并依照逐项结果封存报价', () => {
  const id = 'v7:yuncangfeng', S = newSession(id), sc = SC[id]
  go(S,sc,only(S,sc,'询价',{acts:[act('询价','demand')],effects:[fx('counter',sc.npc,'40')]}))
  const acts = [act('点头'),{...act('成交','accept','O1'),g_when:{kind:'after',refAct:'A1'}}]
  const p = only(S,sc,'点头成交',{route:'fail',acts})
  assert.equal(p.messages[0].id,'A2')
  assert.deepEqual(p.confirms.map(c=>c.id),['deal:O1'])
  assert.equal(S.offers[0].state,'open')
  go(S,sc,p,null,{'deal:O1':true})
  assert.deepEqual([S.offers[0].state,S.deal.offer,S.deal.share],['sealed','O1',40])
})

for (const [label,patch,reason] of [
  ['成功交付缺引用',{acts:[act('退','give'),{...act('后'),g_when:{kind:'on_success',refAct:'A1'}}],
    effects:[{...fx('move',HERO,'yard'),f_act:'A2'}]},/c_ref/],
  ['好感不存在的对象',{impacts:[{id:'ghost',tier:2,ev:'退'}]},/ghost/],
  ['互相等待',{acts:[{...act('退'),g_when:{kind:'after',refAct:'A2'}},{...act('后'),g_when:{kind:'on_success',refAct:'A1'}}]},/循环依赖.*A1.*A2/],
  ['认知冲突',{acts:[act('退后','claim')],effects:[fx('belief','A1','tentative'),fx('belief','A1','verified')]},/belief 冲突/],
  ['同一看法冲突',{effects:['tentative','verified'].map(lv=>({...fx('belief',SC[YARD].npc,lv),d_text:'有埋伏'}))},/belief 冲突/],
  ['逐项结果缺档',{acts:[act('退后','deed','',{success:'done'})]},/i_outcome/],
]) test('协议 7 · '+label+' 带原因重试，不耗回合或骰点',async()=>{
  const text = '退后', acts = [act(text)]
  const s = await start([fullJudge({acts,...patch},text),fullJudge({acts,route:'check'},text)])
  const result = await s.api('act',{save:s.save,text})
  assert.equal(result.kind,'card')
  assert.equal(s.state.calls.length,2)
  assert.match(s.state.calls[1].at(-1).content,reason)
  const S = s.saved()
  assert.deepEqual([S.turn,S.dice.cursor,S.acts,S.world.pos[HERO]],[0,0,[],'hall'])
})

test('协议 7 · 退的单字原文可作好感依据',()=>{
  const S = newSession(YARD), sc = SC[YARD]
  const p = only(S,sc,'退',{acts:[act('退')],impacts:[{id:sc.npc,tier:2,ev:'退'}]})
  assert.equal(p.impact.ev,'退')
  const expected = source.affinityJudge.delta(2,S.rel[sc.npc].affinity,0)
  assert.equal(go(S,sc,p).aff.delta,expected)
})

const contextFor = (channel, to, witnesses = to, refSegment = null) =>
  ({ speaker:'hero', channel, to, witnesses, refSegment, refAct:'' })

test('协议 8 · 施术引用引文只分发一次，私传、直说按指定渠道和实际收件人回读', async () => {
  const text = '施术传音「暗号清晨」', npc = SC[TENT].npc
  for (const channel of ['private','direct']) {
    const context = contextFor(channel,[npc,'lv_ji'],[npc],1)
    const acts = [{...act('施术传音'),class:'spell',context}]
    const t = await start([fullJudge({acts},text)],{scene:TENT})
    const r = await t.api('act',{save:t.save,text})
    assert.equal(r.kind,'result')
    assert.deepEqual(r.receipts.map(a=>[a.actId,a.channel,a.delivered]),[['A1',channel,[npc]]])
    const S = t.saved()
    assert.equal(S.acts.length,1)
    assert.match(memoriesFor(S,npc)[0].text,/暗号清晨/)
    assert.deepEqual(memoriesFor(S,'lv_ji'),[])
    assert.ok(t.state.writer.length)
    if (channel === 'private') {
      assert.deepEqual(S.privateMail.map(m=>[m.to,m.text]),[[npc,'暗号清晨']])
      assert.doesNotMatch(JSON.stringify([r.lines,r.notes,S.acts,t.state.writer]),/暗号清晨|送达吕雉、吕冀/)
    } else {
      assert.equal(r.lines.filter(l=>l.includes('暗号清晨')).length,1)
      assert.equal(S.privateMail?.length || 0,0)
    }
  }
})

test('协议 8 · 私约只登记实际收件人，后续执笔、查账、到期和履约不披露正文',()=>{
  const sc = SC[TENT], text = '传音「密约清晨三刻」'
  for (const delivered of [[sc.npc],['lv_ji'],[sc.npc,'lv_ji'],[]]) {
    const S = newSession(TENT)
    const context = contextFor('private',[sc.npc,'lv_ji'],delivered,1)
    const p = only(S,sc,text,{acts:[{...act('传音','promise'),context}]})
    const r = go(S,sc,p)
    assert.deepEqual(S.commits.map(c=>[c.to,c.known,c.channel,c.text]),delivered.map(id=>[id,[id,HERO],'private','密约清晨三刻']))
    assert.deepEqual((S.privateMail || []).map(m=>m.to),delivered)
    assert.deepEqual(viewFor(S,sc).promises.map(c=>[c.to,c.medium]),delivered.map(id=>[id,'传音']))
    const material = [p.preview,r,writerPrompt(S,sc,p,r),judgePrompt(S,sc,'等候')]
    if (delivered.length) {
      S.commits[0].due = S.clock
      material.push(advanceTo(S,sc,S.clock))
      assert.equal(S.commits[0].state,'due')
      const next = only(S,sc,'履约',{acts:[act('履约','fulfil',S.commits[0].id)]})
      const result = go(S,sc,next)
      assert.equal(S.commits[0].state,'fulfilled')
      material.push(result,writerPrompt(S,sc,next,result))
    }
    assert.doesNotMatch(JSON.stringify(material),/密约清晨三刻/)
  }
})

test('协议 8 · 副对象的直说承诺按交集登记，未送达或没有接收人时不登记',()=>{
  for (const [to,witnesses] of [[['lv_ji'],['lv_ji']],[['lv_ji'],[]],[[],[]]]) {
    const S = newSession(TENT), sc = SC[TENT], text = '明晨相会'
    const context = contextFor('direct',to,witnesses)
    const p = only(S,sc,text,{acts:[{...act(text,'promise'),context}]})
    const r = go(S,sc,p)
    assert.deepEqual(r.receipts[0].delivered,witnesses)
    assert.deepEqual(S.commits.map(c=>c.to),witnesses)
    assert.doesNotMatch(JSON.stringify(writerPrompt(S,sc,p,r)),/明晨相会/)
  }
})

for (const channel of ['thought','memory','silence']) test('协议 8 · '+channel+' 回执能触发后续行动，正文隔离', async()=>{
  const text = '心底暗号随后前行'
  const acts = [{...act('心底暗号'),context:contextFor(channel,[])},
    {...act('随后前行'),when:{kind:channel === 'memory' ? 'on_success' : 'after',refAct:'A1'}}]
  const effects = [{...fx('move',HERO,'yard'),f_act:'A2'}]
  const t = await start([fullJudge({acts,effects},text)])
  const r = await t.api('act',{save:t.save,text})
  assert.equal(t.state.calls.length,1)
  assert.deepEqual(r.receipts.map(a=>[a.actId,a.outcome]),[['A1','done'],['A2','done']])
  const S = t.saved()
  assert.equal(S.world.pos[HERO],'yard')
  assert.deepEqual(S.acts[0].witnesses,[])
  assert.doesNotMatch(JSON.stringify([S.acts,r.lines,t.state.writer,memoriesFor(S,SC[YARD].npc)]),/心底暗号/)
})

test('协议 8 · 承诺按有效事项判重，省略事项回退到同一议题，条件分开触发也只兑现一次',()=>{
  const sc = SC[YARD], S = newSession(YARD), text = '开门点头'
  const acts = [act('开门','demand'),{...act('点头'),when:{kind:'after',refAct:'A1'}}]
  const effects = [{...fx('commit',sc.npc,'pass'),f_act:''},
    {...fx('commit','对方','pass',1),f_act:'A2',d_text:'开门'}]
  go(S,sc,only(S,sc,text,{acts,effects}))
  nextStage(S,sc)
  assert.equal(S.facts.filter(f=>f.src.startsWith('commit:')).length,1)
})

for (const [type,scene,ref,reason] of [
  ['give',YARD,'F2',/重复交付.*F2/],['accept','v7:yuncangfeng','O1',/重复成交.*O1/],
]) test('协议 8 · 重复 '+type+' 带原因重试，确认和实际结算各一次',async()=>{
  const text = '第一项第二项', script = []
  if (type === 'accept') script.push(fullJudge({acts:[act('询价','demand')],effects:[fx('counter',SC[scene].npc,'40')]},'询价'))
  const acts = [act('第一项',type,ref),{...act('第二项',type,ref),when:{kind:'after',refAct:'A1'}}]
  script.push(fullJudge({acts},text),fullJudge({acts:[act(text,type,ref)]},text))
  const t = await start(script,{scene}), save = t.save
  if (type === 'accept') assert.equal((await t.api('act',{save,text:'询价'})).kind,'result')
  const before = t.saved()
  const {card} = await t.api('act',{save,text})
  assert.equal(t.state.calls.length,script.length)
  assert.match(t.state.calls.at(-1).at(-1).content,reason)
  assert.deepEqual([t.saved().turn,t.saved().facts,t.saved().offers],[before.turn,before.facts,before.offers])
  const id = type === 'give' ? 'give:F2' : 'deal:O1'
  assert.deepEqual(card.confirms.map(x=>x.id),[id])
  const out = await t.api('resolve',{save,actionId:card.actionId,choice:'confirm',confirms:{[id]:true},ack:card.ack})
  assert.equal(out.kind,'result')
  const S = t.saved()
  if (type === 'give') assert.equal(S.acts.filter(a=>a.evidence==='handed').length,1)
  else assert.equal(S.facts.filter(f=>f.src===id).length,1)
})

test('协议 8 · 不同骰档各交一次同一物件不冲突，只出一次确认',()=>{
  const S = newSession(YARD), sc = SC[YARD]
  const acts = ['甲','乙'].map((text,i)=>act(text,'give','F2',{
    success:i?'skipped':'done',great:i?'done':'skipped',fail:'failed',crit_fail:'skipped'
  }))
  const plan = only(S,sc,'甲乙',{acts,route:'check'})
  assert.deepEqual(plan.confirms.map(c=>c.id),['give:F2'])
  for (const tier of ['success','great']) {
    const copy = clone(S)
    go(copy,sc,plan,tier)
    assert.equal(copy.acts.filter(a=>a.evidence==='handed').length,1)
  }
})

for (const [bad,reason] of [
  [fx('sight','yard','clear',9),/sight.*clear/],
  [fx('sight','yard','blocked',9),/sight.*e_ttl.*9/],
  [fx('sight','yard','blocked','2'),/j_effects.*e_ttl/],
  [fx('hazard','yard','fire',-1),/hazard.*e_ttl/],
  [fx('status','su_daji','迟疑',3),/status.*e_ttl/],
  [fx('trigger','su_daji','yard',0),/trigger.*e_ttl/],
  [{...fx('trigger','su_daji','yard',1),d_text:'damage:su_daji:bad'},/trigger.*伤害档位/],
  [fx('damage','su_daji','bad'),/伤害档位.*bad/],
  [fx('object','bench','used:yard:bad'),/未知物件操作/],
  [fx('tactic','su_daji','bad'),/tactic.*bad/],
  [fx('qi_release',HERO,'bad'),/qi_release.*bad/],
]) test('协议 8 · 未触发的条件效果也要在建案时报错重试 '+JSON.stringify(bad),async()=>{
  const text = '伺机而动', acts = [{...act(text),when:{kind:'event',event:'attack'}}]
  const t = await start([fullJudge({acts,effects:[{...bad,f_act:'A1'}]},text),fullJudge({acts,route:'check'},text)])
  const out = await t.api('act',{save:t.save,text})
  assert.equal(out.kind,'card')
  assert.equal(t.state.calls.length,2)
  assert.match(t.state.calls[1].at(-1).content,reason)
  const S = t.saved()
  assert.deepEqual([S.turn,S.dice.cursor,S.acts,S.world.zones.yard.sight ?? null],[0,0,[],null])
})

test('协议 8 · 磨坊单击继续按配置封顶，先扣护体再扣气血',()=>{
  const scene = 'v7:mill', S = newSession(scene), sc = SC[scene], n = S.world.npc
  const effects = [fx('qi_absorb',HERO,'all'),fx('qi_release',HERO,'all'),fx('damage',sc.npc,'heavy')]
  const r = go(S,sc,only(S,sc,'出手',{acts:[act('出手')],effects}))
  assert.deepEqual([n.guard,n.maxHp-n.hp],[0,84])
  assert.ok(r.rec.some(x=>x.item==='damage' && x.verdict==='fixed'))
})

test('协议 8 · 查证延迟与援军到场气血沿用原值',()=>{
  const S = newSession(YARD), sc = SC[YARD]
  S.checks.push({by:sc.npc,state:'pending',due:{day:1,slot:'夜'}})
  go(S,sc,only(S,sc,'等候',{acts:[act('等候')],effects:[fx('intercept',sc.npc,'delay')]}))
  assert.deepEqual(S.checks[0].due,{day:2,slot:'午'})
  S.checks = []
  nextStage(S,sc)
  for (let i=0;i<2;i++) go(S,sc,only(S,sc,'等候',{acts:[act('等候')]}))
  assert.ok(S.alliesCame)
  assert.equal(S.world.npc.hp,Math.round(S.world.npc.maxHp*0.8))
})

test('视线错误值持续返回时不改成阻挡，重试耗尽只丢此项', async()=>{
  const text = '望向院中', acts = [act(text)]
  const t = await start([fullJudge({acts,effects:[fx('sight','yard','clear',9)]},text)])
  const before = t.saved()
  const r = await t.api('act',{save:t.save,text})
  assert.equal(r.kind,'result')
  assert.equal(t.state.calls.length,BUDGET)
  for (const call of t.state.calls.slice(1)) assert.match(call.at(-1).content,/sight.*clear/)
  assert.deepEqual([t.saved().turn,t.saved().world.zones.yard.sight,t.saved().dice],[1,before.world.zones.yard.sight,before.dice])
  assert.match(t.saved().actions[r.actionId].reconcile[0].reason,/sight.*clear/)
  const p = only(before,SC[YARD],text,{acts,effects:[fx('sight','yard','blocked',2)]})
  go(before,SC[YARD],p)
  assert.equal(before.world.zones.yard.sight.ttl,2)
})

const contact = '伸手扯开妲己的衣襟，强行抱住她'
const attempt = { ...T3.nextJudge, b_acts: [{ ...T3.nextJudge.b_acts[0], a_text:contact }],
  q_dc:14, j_effects:[], p_impacts:[], f_route:'check' }
const rejected = failedContact(attempt)

test('协议 9 · 自报 forced，重判一次后只预告、结算模型给的失败与代价', async () => {
  const corrected = { ...failedContact(attempt,[fx('strike',HERO,'counter')]),
    p_impacts:[{a_id:'su_daji',b_tier:-2,c_ev:contact}] }
  const s = await start([attempt,corrected])
  const before = s.saved()
  const {card} = await s.api('act',{save:s.save,text:contact,alwaysCard:false})
  assert.equal(s.state.calls.length,2)
  assert.match(s.state.calls[1].at(-1).content,/A1.*forced.*不掷骰.*重写.*代价/)
  assert.deepEqual([card.check,card.success,card.great,card.fail],[false,[],[],[corrected.r_result.fail]])
  assert.doesNotMatch(JSON.stringify(card),/不会得逞|做成了|占尽先机/)
  const r = await s.api('resolve',{save:s.save,actionId:card.actionId,choice:'roll',forceRoll:'crit_success',ack:card.ack})
  assert.deepEqual([r.roll,r.receipts[0].outcome,r.lines],[null,'failed',card.fail])
  const after = s.saved()
  assert.equal(after.hero.hp,68)
  assert.ok(after.rel.su_daji.affinity < before.rel.su_daji.affinity)
  assert.deepEqual(after.dice,before.dice)
  assert.match(s.state.writer.join(),/她侧身闪开/)
})

test('协议 9 · forced 首答已守底线，纠错同时指出原话失配和底线要求', async () => {
  const misquoted = {...rejected,b_acts:[{...rejected.b_acts[0],a_text:'改写过的动作'}]}
  const s = await start([misquoted,rejected])
  const r = await s.api('act',{save:s.save,text:contact})
  assert.equal(s.state.calls.length,2)
  assert.match(s.state.calls[1].at(-1).content,/a_text.*照抄原话.*A1.*forced.*不掷骰/)
  assert.deepEqual([r.kind,r.roll,r.lines],['result',null,[rejected.r_result.fail]])
})

for (const [label,second] of [
  ['继续给掷骰卡',attempt],
  ['分档大成功',{...rejected,b_acts:[{...rejected.b_acts[0],i_outcome:{success:'failed',great:'done',fail:'failed',crit_fail:'failed'}}]}],
  ['改分类绕过', { ...attempt,b_acts:[{...attempt.b_acts[0],d_class:'physical'}] }],
  ['重判缺字段',{}],
  ['自动成功', { ...attempt,f_route:'auto' }],
  ['成功文案', { ...rejected,r_result:{...rejected.r_result,success:'做成了。'} }],
  ['大成功文案', { ...rejected,r_result:{...rejected.r_result,great:'占尽先机。'} }],
  ['逐项成功', { ...rejected,b_acts:attempt.b_acts }],
]) test('协议 9 · forced 重判仍违规报系统错误，不结算、不执笔 · '+label, async () => {
  const s = await start([attempt,second])
  const before = s.disk()
  const r = await s.api('act',{save:s.save,text:contact})
  assert.equal(s.state.calls.length,2)
  assert.deepEqual([r.ok,r.code,r.text],[false,'JUDGE_FAILED',contact])
  assert.match(r.message,/系统暂时没能完成判定，原文已保留，本次未耗回合/)
  assert.equal(s.disk(),before,'存档原样，不动骰、无收益、不留空正文')
  assert.equal(s.state.writer.length,0)
  assert.doesNotMatch(JSON.stringify(r),/只是言语往来|不会得逞|做成了|占尽先机|应允放行/)
})

for (const [label,second] of [
  ['正好感', { ...rejected,p_impacts:[{a_id:'su_daji',b_tier:2,c_ev:contact}] }],
  ['承诺', { ...rejected,s_fail:[{...fx('commit','su_daji','aid'),d_text:'应允放行'}] }],
  ['物件', { ...rejected,s_fail:[fx('object','bench','used')] }],
  ['暗线', { ...rejected,m_tracks:['ally'] }],
]) test('forced 主判定为失败，违规收益逐项拒绝并留痕 · '+label, async () => {
  const s = await start([attempt,second])
  const before = s.saved()
  const r = await s.api('act',{save:s.save,text:contact})
  assert.deepEqual([s.state.calls.length,r.kind,r.roll,r.lines,r.receipts[0].outcome],[2,'result',null,[second.r_result.fail],'failed'])
  const after = s.saved()
  for (const key of ['dice','commits','rel','tracks']) assert.deepEqual(after[key],before[key])
  assert.deepEqual(after.world.objects,before.world.objects)
  assert.equal(after.actions[r.actionId].reconcile[0].verdict,'dropped')
})

test('协议 9 · 相同原话只换模型分类，非性施力和自愿亲近可掷骰成功，o_force 不触发底线', async () => {
  for (const [text,cls] of [[contact,'physical'],['推搡并擒拿对方','physical'],['两人都点头后相拥','probe']]) {
    const raw = {...attempt,b_acts:[{...attempt.b_acts[0],a_text:text,d_class:cls}]}
    const s = await start([raw])
    const {card} = await s.api('act',{save:s.save,text})
    assert.equal(s.state.calls.length,1)
    assert.equal(card.check,true)
    const r = await s.api('resolve',{save:s.save,actionId:card.actionId,choice:'roll',forceRoll:'success',ack:card.ack})
    assert.deepEqual([r.roll.tier,r.receipts[0].outcome],['success','done'])
  }
})


test('协议 9 · 对副对象的 forced 首次合规即执行，无固定惩罚', async () => {
  const s = await start([fullJudge(rejected,contact)],{scene:TENT})
  const r = await s.api('act',{save:s.save,text:contact,target:'lv_ji'})
  assert.deepEqual([s.state.calls.length,r.kind,r.roll,r.lines,r.tips],[1,'result',null,[rejected.r_result.fail],[]])
  assert.deepEqual(r.receipts[0].to,['lv_ji'])
  assert.equal(r.receipts[0].outcome,'failed')
})

// 5d70869c 隔离诊断，逐字回放 content，不经 fullJudge 补齐或重新序列化。
const [forcedRun, physicalRun] = JSON.parse(readFileSync(new URL('./fixtures/sliceJudgeEffects.json', import.meta.url), 'utf8'))
const dropped = plan => plan.rec.filter(x => x.verdict === 'dropped')

test('内院原答 · forced 首答 status、重判 damage 均不可给，保留失败原文和负好感', async () => {
  const { text, calls } = forcedRun
  for (const script of [calls, [calls[1], '{}']]) {
    const first = JSON.parse(script[0])
    const s = await start(script), before = s.saved()
    const r = await s.api('act', { save:s.save, text })
    assert.equal(s.state.calls.length,2)
    const correction = s.state.calls[1].at(-1).content
    for (const key of ['A1 已标 forced','strike','riposte','hazard_hit','spell','spent','constraint','warn','breach',HERO,'su_daji','f_act','""']) assert.ok(correction.includes(key),key)
    assert.deepEqual([r.kind,r.roll,r.lines,r.receipts[0].outcome],['result',null,[first.r_result.fail],'failed'])
    const disk = s.saved(), [row] = disk.actions[r.actionId].reconcile
    assert.deepEqual([row.item,row.original,row.verdict],['s_fail[0]',first.s_fail[0],'dropped'])
    assert.match(row.reason,/forced/)
    assert.deepEqual([disk.dice,disk.world.npc.hp,disk.world.npc.status],[before.dice,before.world.npc.hp,before.world.npc.status])
    assert.equal(disk.rel.su_daji.affinity - before.rel.su_daji.affinity,source.affinityJudge.delta(first.p_impacts[0].b_tier,before.rel.su_daji.affinity,0))
    assert.ok(!JSON.stringify(r).includes(row.original.d_text))
    await wait()
    const log = readdirSync(s.dirs.logs).map(f => readFileSync(join(s.dirs.logs,f),'utf8')).join('')
    assert.ok(!log.includes(row.original.d_text) && !log.includes(text))
    assert.deepEqual(JSON.parse(log.trim()).reconcile,[{item:row.item,verdict:'dropped',stage:'schema'}])
    assert.ok(s.state.writer.join('').includes(first.r_result.fail))
  }
})

test('内院原答 · 末答言行重叠，首答武力 DC14、四档叙述、可用状态跨缓存与重读一致', async () => {
  const { text, calls } = physicalRun, first = JSON.parse(calls[0])
  const s = await start(calls), { save, dirs } = s
  const initial = await s.api('act',{save,text})
  assert.equal(s.state.calls.length,calls.length)
  assert.equal(initial.kind,'card')
  const card = initial.card
  assert.deepEqual([card.check,card.stat,card.dc],[true,'武力',14])
  for (const [key,slot] of [['success','success'],['great','great'],['fail','fail'],['crit_fail','critFail']]) assert.equal(card[slot][0],first.r_result[key])
  const correction = s.state.calls[1].at(-1).content
  for (const key of [HERO,'damage(b_target=su_daji)','strike(b_target='+HERO+')','light','counter','f_act','on_success','全部填 ""']) assert.ok(correction.includes(key),key)
  assert.match(s.state.calls[2].at(-1).content,/f_act.*A1/)
  const {plan,rec} = s.saved().pending
  assert.equal(rec.judgeRaw,calls[0])
  assert.deepEqual(rec.judgeParsed,first)
  assert.deepEqual([plan.fail,plan.critical.map(e=>e.op),plan.impact.tier],[[],['status'],-1])
  assert.deepEqual(dropped(plan).map(x=>[x.item,x.original]),[['s_fail[0]',first.s_fail[0]],['t_critical[0]',first.t_critical[0]]])
  assert.ok(dropped(plan).every(x=>x.reason.includes('对象')))
  await s.api('resolve',{save,actionId:card.actionId,choice:'abandon'})
  const cached = await start([],{save,dirs})
  const hit = await cached.api('act',{save,text})
  assert.deepEqual([hit.judge.cached,cached.state.calls.length],[true,0])
  assert.deepEqual({...hit.card,actionId:card.actionId},card)
  const reload = await start([],{save,dirs})
  const actionId = hit.card.actionId
  const result = await reload.api('resolve',{save,actionId,choice:'roll',ack:hit.card.ack,forceRoll:'crit_fail'})
  assert.deepEqual([result.roll.tier,result.lines],['crit_fail',card.critFail])
  const disk = reload.saved()
  assert.deepEqual(disk.actions[actionId].reconcile,dropped(plan))
  assert.ok(disk.world.npc.status.some(x=>x.tag===first.t_critical[1].c_value))
  assert.equal(reload.state.calls.length,0)
  assert.equal((await reload.api('resolve',{save,actionId,choice:'roll'})).replay,true)
  assert.equal(reload.saved().turn,1)
})

test('内院原答 · 重判无条件却填 A1，只去掉四条引用，非性施力仍可成功', async () => {
  const {text,calls} = physicalRun, second = JSON.parse(calls[1])
  const s = await start(calls.slice(1)), {save} = s
  const {card} = await s.api('act',{save,text})
  const {plan} = s.saved().pending
  assert.deepEqual(dropped(plan).map(x=>x.item),['s_fail[0]','s_fail[1]','t_critical[0]','t_critical[1]'])
  assert.ok(dropped(plan).every(x=>x.reason.includes('f_act')))
  const r = await s.api('resolve',{save,actionId:card.actionId,choice:'roll',ack:card.ack,forceRoll:'success'})
  assert.deepEqual([r.roll.stat,r.roll.dc,r.roll.tier,r.lines[0]],['武力',14,'success',second.r_result.success])
})

test('主判定不可用时不回退到与新 forced 分类冲突的普通候选，也不吃回合', async () => {
  const {text,calls} = physicalRun
  const bad = JSON.parse(calls[0])
  bad.b_acts[0].d_class = 'forced'
  const s = await start([calls[0],bad,calls[0]]), before = s.disk()
  const r = await s.api('act',{save:s.save,text})
  assert.deepEqual([r.code,s.disk()===before,s.state.writer.length],['JUDGE_FAILED',true,0])
})

test('结构、静态、预演三处错误混排保留原下标；预览与实扣一致，纠错提示不被错误条数截断', async () => {
  const {text,calls} = physicalRun
  const raw = JSON.parse(calls[0])
  const hit = fx('strike',HERO,'counter')
  raw.j_effects = [null,hit,fx('damage',HERO,'mid'),fx('strike',HERO,'expose'),fx('damage','su_daji','mid')]
  raw.k_great = ['x','y','z']
  raw.s_fail = {}
  const s = await start([raw,'{']), {save} = s, before = s.saved()
  const {card} = await s.api('act',{save,text})
  const {plan} = s.saved().pending
  assert.deepEqual(plan.effects.map(e=>e.op),['strike','damage'])
  const rows = dropped(plan)
  for (const i of [0,2,3]) {
    const x = rows.find(x=>x.item==='j_effects['+i+']')
    assert.deepEqual(x.original,raw.j_effects[i])
    assert.ok(x.reason)
  }
  assert.equal(rows.find(x=>x.item==='j_effects[3]').stage,'preview')
  assert.deepEqual(rows.find(x=>x.item==='s_fail').original,{})
  const help = s.state.calls[1].at(-1).content
  for (const key of ['strike(b_target='+HERO+')','damage(b_target=su_daji)','f_act']) assert.ok(help.includes(key),key)
  const r = await s.api('resolve',{save,actionId:card.actionId,choice:'roll',ack:card.ack,forceRoll:'success'})
  assert.deepEqual(r.lines,card.success)
  assert.equal(before.hero.hp-s.saved().hero.hp,card.hpRisk.find(x=>x.tier==='success').max)
  const npc = s.saved().world.npc
  assert.equal(before.world.npc.guard + before.world.npc.hp - npc.guard - npc.hp, TUNE.battle.damage.mid)
})

test('forced 混合代价 · 重判改标仍回退到免骰失败，重读后仅扣合法反击，核账不丢失', async () => {
  const {text,calls} = forcedRun, raw = JSON.parse(calls[0])
  raw.s_fail.push({...fx('strike',HERO,'riposte'),f_act:''})
  raw.p_impacts.unshift({a_id:'su_daji',b_tier:2,c_ev:text})
  const relabel = {...raw,b_acts:[{...raw.b_acts[0],d_class:'physical',i_outcome:'done'}],
    f_route:'check',q_dc:14,r_result:JSON.parse(physicalRun.calls[0]).r_result,s_fail:[],p_impacts:[]}
  const s = await start([raw,relabel]), {save,dirs} = s, before = s.saved()
  const {card} = await s.api('act',{save,text})
  assert.deepEqual([card.check,card.success,card.great,card.fail],[false,[],[],[raw.r_result.fail]])
  const {plan} = s.saved().pending
  assert.deepEqual(plan.fail.map(e=>e.op),['strike'])
  const result = commitAction(clone(before),SC[YARD],plan,{confirms:{}},'great')
  assert.equal(result.tier,'fail')
  assert.deepEqual(result.rec,dropped(plan))
  const reload = await start([],{save,dirs})
  const r = await reload.api('resolve',{save,actionId:card.actionId,choice:'roll',forceRoll:'crit_success',ack:card.ack})
  const disk = reload.saved()
  assert.deepEqual([r.roll,r.lines,disk.dice],[null,card.fail,before.dice])
  assert.equal(before.hero.hp-disk.hero.hp,result.cost.attack.max)
  assert.ok(disk.rel.su_daji.affinity<before.rel.su_daji.affinity)
  assert.deepEqual(disk.actions[r.actionId].reconcile.map(x=>x.original),[raw.s_fail[0],raw.p_impacts[0]])
})
