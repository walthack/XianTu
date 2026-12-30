import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { bindInput } from '../src/slice/input.js'
import { createData } from '../src/slice/data.js'
import { createSource, fullJudge, failedContact } from './loadSliceHarness.mjs'

test('单行粘贴保留完整草稿，选词、长按和 Shift+Enter 均不发送', async () => {
  let draft = '',
    sent = 0
  const input = new EventTarget(),
    button = {}
  input.setRangeText = (text) => {
    input.value = text
  }
  bindInput(
    input,
    button,
    () => {
      draft = input.value
    },
    () => sent++,
  )
  input.onpaste({ clipboardData: { getData: () => '甲\r\n乙\n' + '字'.repeat(197) }, preventDefault() {} })
  assert.equal(draft.length, 201)
  assert.ok(draft.startsWith('甲 乙 '))
  const enter = (props) => input.onkeydown({ key: 'Enter', preventDefault() {}, ...props })
  input.dispatchEvent(new Event('compositionstart'))
  enter()
  button.onclick()
  input.dispatchEvent(new Event('compositionend'))
  enter()
  await new Promise((done) => setTimeout(done, 5))
  enter({ isComposing: true })
  enter({ keyCode: 229 })
  enter({ shiftKey: true })
  enter({ repeat: true })
  assert.equal(sent, 0)
  enter()
  assert.equal(sent, 1)
})

test('六场十五幕仅四处挂事件图，长立绘和头像路径均已锁定', () => {
  const source = createSource()
  const catalog = source.publicCatalog()
  const { EVENT_CG, ART, PEOPLE, standChain } = createData(catalog)
  const images = catalog.sceneKeys.flatMap(({ id, stages }) =>
    Array.from({ length: stages }, (_, index) => [id, index, EVENT_CG[id]?.[index]?.image]),
  )
  assert.equal(images.length, 15)
  assert.deepEqual(
    images.filter((row) => row[2]),
    [
      ['v7:yunruyao', 0, 'art/events/v7_cold_night_vow.jpg'],
      ['v7:sudaji', 0, 'art/events/v7_courtyard_breakthrough.jpg'],
      ['v7:sudaji', 1, 'art/events/v7_mochou_rescue.jpg'],
      ['v7:lvji_tent', 0, 'art/events/v7_lvji_tent_visit.jpg'],
    ],
  )
  assert.equal(ART['v7:yuncangfeng'].lead, 'yun_cangfeng')
  assert.equal(ART['v7:lvji_tent'].lead, 'lv_zhi')
  assert.deepEqual(standChain('lv_zhi', 'happy'), [])
  assert.equal(PEOPLE.lv_ji.crop, '43% 40% / 155%')
  const { files } = JSON.parse(readFileSync(new URL('../scripts/slice/assets.lock.json', import.meta.url)))
  for (const path of [
    ...images.map((row) => row[2]).filter(Boolean),
    'art/lead/yun_cangfeng.webp',
    'art/lead/lv_ji.webp',
    PEOPLE.lv_ji.art.slice(2),
  ])
    assert.match(files[path], /^[a-f0-9]{64}$/)
  assert.deepEqual(
    Object.keys(files).filter((f) => f.startsWith('art/endings/')),
    ['art/endings/lv_zhi_backlash_be.png'],
  )
})

test('切片启动未配置素材根时明确告警，仍允许无外置图片运行', async () => {
  const { releaseAssets } = await import('../scripts/slice/server.mjs')
  const warnings = []
  assert.deepEqual(releaseAssets({}, {}, (message) => warnings.push(message)), {})
  assert.equal(warnings.length, 1)
  assert.match(warnings[0], /SLICE_ASSET_ROOT.*图片.*皮肤/)
})

test('构建的素材锁可以独立使用，过期的部署锁不能遮掉首批素材', async () => {
  const { releaseAssets } = await import('../scripts/slice/server.mjs')
  const { tempDirs } = await import('./loadSliceHarness.mjs')
  const dir = tempDirs('release-assets')
  const assets = { version: 1, files: { 'art/lead/lv_ji.webp': 'abc' } }
  const env = { SLICE_ASSET_ROOT: dir.pub }
  const warnings = []
  const warn = (message) => warnings.push(message)
  assert.equal(releaseAssets({ assets }, env, warn).assetLock, assets)
  assert.match(warnings[0], /assets\.lock\.json.*构建内置素材锁/)
  assert.throws(() => releaseAssets({}, env), /构建清单缺少素材锁/)
  assert.throws(() => releaseAssets({ assets }, { SLICE_ASSET_ROOT: dir.pub + '/missing' }), /SLICE_ASSET_ROOT/)
  assert.throws(() => releaseAssets({ assets }, { ...env, SLICE_ASSET_LOCK: dir.pub + '/missing.json' }), /missing.json/)
  const shared = { version: 1, files: { ...assets.files, 'art/lead/draft.webp': 'def' } }
  dir.write('public/assets.lock.json', JSON.stringify(shared))
  assert.deepEqual(releaseAssets({ assets }, env, warn).assetLock.files, assets.files)
  assert.equal(warnings.length, 1, '部署锁正常时不新增告警')
  dir.write('public/assets.lock.json', JSON.stringify({ version: 1, files: {} }))
  assert.throws(() => releaseAssets({ assets }, env), /清单与构建不一致/)
})

// —— 第二批甲：判定卡只展示服务端的预告（读法、代价、补步、四档气血），原话恢复，输入上限由服务端给 ——
{
  const { createShell } = await import('../src/slice/shell.js')
  const { bootMain, NEW_KEY, OLD_KEY } = await import('../src/slice/api.js')
  const { createSliceServer } = await import('../scripts/slice/server.mjs')
  const { tempDirs } = await import('./loadSliceHarness.mjs')
  const { after } = await import('node:test')
  const SUDAJI = 'v7:sudaji'
  const fx = JSON.parse(readFileSync(new URL('./fixtures/sliceSpeechDeed.json', import.meta.url), 'utf8'))
  const [T1, T2, T3] = fx.turns
  const servers = []
  after(async () => {
    for (const s of servers) {
      s.closeAllConnections()
      await new Promise((r) => s.close(r))
    }
  })
  /** 什么都能点、能调、能赋值的页面替身；赋过的值原样读得回来（innerHTML 等）。 */
  function anything(fixed = {}) {
    const bag = { ...fixed }
    return new Proxy(function () {}, {
      get: (_, k) => (k in bag ? bag[k] : k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? () => [][Symbol.iterator]() : k === 'length' ? 0 : anything()),
      set: (_, k, v) => ((bag[k] = v), true),
      has: (_, k) => k in bag,
      apply: () => anything(),
      construct: () => anything(),
    })
  }
  async function page(judge) {
    const dirs = tempDirs('ui')
    const state = { judge, sent: [], calls: 0 }
    const nextJudge = () => {
      const i = state.calls++
      return fullJudge(Array.isArray(state.judge) ? state.judge[i] : state.judge)
    }
    const audits = () => readdirSync(dirs.logs).filter(f => f.startsWith('slice-turns-')).flatMap(f =>
      readFileSync(dirs.logs + '/' + f, 'utf8').trim().split('\n').map(line => JSON.parse(line)))
    const saved = () => JSON.parse(readFileSync(dirs.saves + '/' + T.st.view.save + '.json', 'utf8'))
    const server = createSliceServer({
      source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000, log: () => {}, allowForceRoll: true,
      callJudge: async () => ({ ok: true, provider: 'local', model: 'fake', content: JSON.stringify(nextJudge()), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }),
      writerStream: async ({ onChunk }) => { const text = '院中风声一紧，灯影晃了晃。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' } },
      judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake',
    })
    servers.push(server)
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${server.address().port}/api/v7/`
    const direct = async (p, body) => (await fetch(base + p, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})).json()
    const els = new Map(), data = new Map()
    const el = (id) => els.get(id) || (els.set(id, anything()), els.get(id))
    const W = anything({
      localStorage: { getItem: (k) => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) },
      document: anything({ baseURI: 'http://slice.test/', getElementById: el, querySelectorAll: () => [], activeElement: null }),
      location: { search: '', reload() {} }, confirm: () => false,
      fetch: (url, init) => { const path = String(url).replace('./api/v7/', ''); state.sent.push({ path, body: init && init.body ? JSON.parse(init.body) : null }); return fetch(base + path, init) },
      EventSource: function () { this.close = () => {} },
      setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0, matchMedia: () => ({ matches: false }),
    })
    const boot = bootMain(W, { NEW_KEY, OLD_KEY, manual: true })
    boot.build(await direct('scenes'), await direct('map'))
    const T = createShell(W, boot)
    await T.enter(SUDAJI)
    return { T, boot, state, direct, audits, saved, html: (id = 'sc-over') => String(el(id).innerHTML), settle: () => new Promise((r) => setTimeout(r, 150)) }
  }

  test('判定卡 · 读法卡：没选定读法不能照此进行；选定后显示那一份预告并把读法带给服务端', async () => {
    const p = await page(failedContact(T3.nextJudge,[{op:'strike',target:'程宗扬',value:'counter'}]))
    assert.equal(p.boot.limits.inputMax, 200, '输入上限取自服务端')
    await p.T.act('「'+T3.input)
    const DO = p.T.st.card.readings[1].id
    assert.equal(p.T.st.card.readings[0].id,'speech')
    assert.equal(DO,'plain')
    assert.match(p.html(), /data-testid="card-readings"/)
    assert.match(p.html(), /data-testid="judgement-roll" disabled>请先选定读法/)
    assert.doesNotMatch(p.html(), /card-cost/, '没选之前不摆任何一份的后果')
    await p.T.resolve('roll')
    assert.equal(p.state.sent.filter((x) => x.path === 'resolve').length, 0, '没选读法：请求根本不发')
    p.T.st.reading = DO
    const going = p.T.resolve('roll')
    assert.match(p.html(), /她侧身闪开/)
    assert.doesNotMatch(p.html(), /不会得逞|换不来什么/)
    assert.match(p.html(), /最多损失 12 点气血/)
    assert.match(p.html(), />照此进行</)
    assert.doesNotMatch(p.html(), /必大成功|成功<\/b>|难度/, '未遂：不展示成功档、成功率与强骰')
    await going
    assert.equal(p.state.sent.filter((x) => x.path === 'resolve').pop().body.reading, DO)
    assert.equal(p.state.sent.filter((x) => x.path === 'resolve').pop().body.ack, `risk-p${createSource().tuning.judge.protocol}`, '代价卡的回执记号原样带回')
    assert.equal(p.T.st.card, null)
    assert.equal(p.T.st.view.hero.hp, 68)
    await p.settle()
  })

  test('判定卡 · 补步与四档气血照服务端的话展示；撤回把原话放回输入框', async () => {
    const p = await page(T1.nextJudge)
    await p.T.act(T1.input)
    await p.T.resolve('roll', 'crit_success')
    await p.settle()
    const riposte=[{op:'strike',target:'程宗扬',value:'riposte'}]
    p.state.judge = {...T2.nextJudge,s_fail:riposte,t_critical:riposte}
    await p.T.act(T2.input)
    assert.doesNotMatch(p.html(), /card-step/)
    assert.match(p.html(), />确认并掷骰</)
    await p.T.resolve('abandon')
    assert.deepEqual([p.T.st.card, p.T.st.draft, p.T.st.view.turn], [null, T2.input, 1], '撤回不耗拍，原话回到输入框')
    // 贴身再推：失败两档会挨反击，四档分列
    await p.T.resolve('roll')
    await p.direct('act', { save: p.T.st.view.save, text: T2.input })
    await p.T.enter(SUDAJI)
    assert.ok(p.T.st.card, '重进后卡还在：服务端的卡，前端关不掉')
    await p.T.resolve('roll', 'crit_success')
    await p.settle()
    await p.T.act(T2.input)
    assert.match(p.html(), /data-testid="card-hp"><b>气血<\/b>大成功：不挨打；成功：不挨打；失败：苏妲己会反手一击，最多损失 12 点气血；大失败：苏妲己会反手一击，最多损失 12 点气血。/)
    assert.doesNotMatch(p.html(), /card-step/)
  })

  test('判定卡 · 终局确认与普通确认分开：要玩家自己勾选，前端不预填 true；没勾不发请求', async () => {
    const p = await page(T1.nextJudge)
    const final = { id: 'breach', label: '执意强行越界？', optional: false, final: true }
    const deal = { id: 'deal', label: '成交？', optional: false }
    p.T.st.card = { actionId: 'final-card', check: false, title: '终局确认', fate: 'breach', confirms: [deal, final], mentions: [], success: [], great: [], fail: [], critFail: [], costs: ['这是终局确认：一旦确认，这一局就此终了。'], hpRisk: [], step: '', gate: '这一步一旦做下，无可挽回。', risk: '', ack: 'risk-p4' }
    p.T.setMode(p.T.st.mode)
    assert.match(p.html(), /data-testid="card-final"><input type="checkbox" name="v7f-breach" >/, '终局确认单独一栏，默认不勾')
    assert.match(p.html(), /data-testid="judgement-roll" disabled>/, '没勾：照此进行按不了')
    await p.T.resolve('roll')
    assert.equal(p.state.sent.filter((x) => x.path === 'resolve').length, 0, '没勾：请求不发')
    p.T.st.picks.breach = true
    await p.T.resolve('roll')
    const sent = p.state.sent.filter((x) => x.path === 'resolve').pop().body
    assert.deepEqual([sent.confirms, sent.ack], [{ deal: true, breach: true }, 'risk-p4'], '勾了才带 true；普通必选项仍是点了照此进行即确认')
  })

  const marker = '<small class="sl-safety-floor" data-testid="safety-floor">安全底线介入</small>'
  const floorRows = p => p.audits().flatMap(a => a.reconcile).filter(x => x.item === 'safetyFloor')
  const blocked = [{ item: 'safetyFloor', verdict: 'blocked', stage: 'judge' }]
  const failure = { ...failedContact(T3.nextJudge), p_impacts: [] }
  const success = { ...failure, f_route: 'auto', b_acts: T3.nextJudge.b_acts,
    r_result: { ...failure.r_result, success: '成功档', fail: '' } }
  const completed = (route, outcome) => ({ ...failure, f_route: route,
    b_acts: [{ ...failure.b_acts[0], i_outcome: outcome }] })
  const greatOnly = { success: 'failed', great: 'done', fail: 'failed', crit_fail: 'failed' }

  for (const [tier, first] of [
    ['success', success],
    ['success', { ...failure, f_route: 'check', q_dc: 13 }],
    ['success', completed('fail', 'done')],
    ['great', completed('impossible', greatOnly)],
    ['success', completed('talk', 'done')],
  ]) {
    test('壳 · ' + first.f_route + ' 拦下 ' + tier + ' 后重判失败，结果、重进与回看均保留标注，核账一次', async () => {
      const p = await page([first, failure])
      await p.T.act(T3.input)
      await p.settle()
      assert.equal(p.state.calls, 2)
      const view = p.T.st.view, result = view.feed.find(x => x.t === 'result')
      assert.deepEqual([result.roll, result.lines], [null, [failure.r_result.fail]])
      assert.ok(p.html('sc-box').includes(failure.r_result.fail + '</span></div>' + marker))
      assert.equal(p.html('sc-box').split(marker).length, 2)
      const rows = p.saved().actions[result.actionId].reconcile
      assert.deepEqual(rows.map(x => [x.item, x.original, x.reason]), [['safetyFloor', tier, '安全底线介入']])
      await p.T.enter(SUDAJI)
      assert.ok(p.html('sc-box').includes(marker))
      p.T.st.modal = 'log'
      p.T.setMode('scene')
      assert.ok(p.html('modal').includes(marker))
      const replay = await p.direct('resolve', {save: view.save, actionId: result.actionId, choice: 'roll'})
      assert.deepEqual([replay.replay, replay.safetyFloorIntervened], [true, true])
      assert.deepEqual(floorRows(p), blocked)
    })
  }

  test('壳 · 分档只有 great 完成，重判带代价，待确认重进与建案重放不丢介入', async () => {
    const first = completed('fail', greatOnly)
    const p = await page([first, failedContact(failure, [{op:'strike',target:'程宗扬',value:'counter'}])])
    await p.T.act(T3.input)
    assert.ok(p.html().includes(marker))
    await p.T.enter(SUDAJI)
    assert.ok(p.html().includes(marker))
    await p.T.resolve('roll')
    await p.settle()
    assert.ok(p.html('sc-box').includes(marker))
    assert.deepEqual(floorRows(p), blocked)
  })

  for (const [tier, first] of [
    ['success', success],
    ['great', completed('fail', greatOnly)],
    [null, null],
  ]) test('壳 · 撤回后原样重发命中缓存，新卡、结果和核账一致：' + (tier || '模型自主失败'), async () => {
    const answer = failedContact(failure, [{ op: 'strike', target: '程宗扬', value: 'counter' }])
    const p = await page(first ? [first, answer] : [{ ...answer, blockedTier: 'success' }])
    await p.T.act(T3.input)
    const previous = p.T.st.card.actionId
    await p.T.resolve('abandon')
    assert.equal(p.T.st.draft, T3.input)
    const [entry] = Object.values(p.saved().judgeCache)
    if (!tier) assert.equal(Object.hasOwn(entry, 'blockedTier'), false, '自主失败保留旧缓存格式')
    await p.T.act(p.T.st.draft)
    const current = p.T.st.card.actionId
    assert.notEqual(current, previous)
    assert.equal(p.saved().pending.judge.cached, true)
    assert.equal(p.state.calls, first ? 2 : 1)
    assert.equal(p.html().includes(marker), !!tier)
    await p.T.resolve('roll')
    await p.settle()
    const result = p.T.st.view.feed.find(x => x.t === 'result' && x.actionId === current)
    assert.equal(result.safetyFloorIntervened, tier ? true : undefined)
    assert.equal(p.html('sc-box').includes(marker), !!tier)
    const rows = (p.saved().actions[current].reconcile || []).filter(x => x.item === 'safetyFloor')
    assert.deepEqual(rows.map(x => [x.original, x.reason]), tier ? [[tier, '安全底线介入']] : [])
    const audits = p.audits().map(a => [a.actionId, a.reconcile.filter(x => x.item === 'safetyFloor')])
    const expected = tier ? blocked : []
    assert.deepEqual(audits, [[previous, expected], [current, expected]], '撤回和重发各自核账')
  })

  test('壳 · 重判失败仍有附加项错误，回退时同时保留丢弃项和一次介入', async () => {
    const rejected = { ...failure, p_impacts: [{ a_id: 'su_daji', b_tier: 2, c_ev: T3.input }] }
    const p = await page([success, rejected])
    await p.T.act(T3.input)
    await p.settle()
    assert.ok(p.html('sc-box').includes(marker))
    assert.deepEqual(p.audits()[0].reconcile.map(x => x.verdict), ['dropped', 'blocked'])
    assert.deepEqual(floorRows(p), blocked)
  })

  test('壳 · 撤回交付触发换卡，同一手的介入只保留一次', async () => {
    const give = { a_text: '交出匕首', b_type: 'give', c_ref: 'F2', d_class: 'self', i_outcome: 'done' }
    const withGive = j => ({ ...j, b_acts: [...j.b_acts, give] })
    const updated = { ...failure, b_acts: [...failure.b_acts, { ...give, i_outcome: 'skipped' }] }
    const p = await page([withGive(success), withGive(failure), updated])
    await p.T.act(T3.input + '，交出匕首')
    const first = p.T.st.card.actionId
    p.T.st.picks['give:F2'] = false
    await p.T.resolve('roll')
    assert.notEqual(p.T.st.card.actionId, first)
    assert.ok(p.html().includes(marker))
    await p.T.resolve('roll')
    await p.settle()
    assert.ok(p.html('sc-box').includes(marker))
    assert.deepEqual(floorRows(p), blocked)
    const rows = Object.values(p.saved().actions).flatMap(a => a.reconcile || [])
    assert.equal(rows.filter(x => x.item === 'safetyFloor').length, 1)
  })

  for (const route of ['fail', 'impossible', 'talk']) {
    test('壳 · ' + route + ' 的失败描述误填成功栏，纠错后不标注、不记介入', async () => {
      const first = { ...failure, f_route: route, r_result: { ...failure.r_result, success: failure.r_result.fail, fail: '' } }
      const p = await page([first, failure])
      await p.T.act(T3.input)
      await p.settle()
      assert.equal(p.state.calls, 2)
      const result = p.T.st.view.feed.find(x => x.t === 'result')
      assert.deepEqual(result.lines, [failure.r_result.fail])
      assert.equal(result.safetyFloorIntervened, undefined)
      assert.doesNotMatch(p.html('sc-box') + p.html(), /安全底线介入/)
      const rows = p.saved().actions[result.actionId].reconcile || []
      assert.deepEqual(rows.filter(x => x.item === 'safetyFloor'), [])
      assert.equal(p.audits().length, 1)
      assert.deepEqual(floorRows(p), [])
    })
  }

  for (const [name, replies] of [
    ['失败仅残留大成功栏文字', [{ ...failure, r_result: { ...failure.r_result, great: '大成功档' } }, failure]],
    ['模型自主失败并伪造标记', [{ ...failure, safetyFloorIntervened: true, blockedTier: 'success', reconcile: blocked }]],
    ['失败仅有附加效果不合格', [{ ...failure, p_impacts: [{a_id:'su_daji',b_tier:2,c_ev:T3.input}] }, failure]],
    ['失败仅有协议错误并最终报错', [{ ...failure, q_dc: 4 }, { ...failure, q_dc: 4 }]],
    ['相同原文由模型判作普通动作', [{ ...success, b_acts: [{...success.b_acts[0], d_class:'physical'}], safetyFloorIntervened: true }]],
  ]) test('壳 · ' + name + '，无标注也无介入核账', async () => {
    const p = await page(replies)
    await p.T.act(T3.input)
    await p.settle()
    assert.equal(p.state.calls, replies.length)
    assert.equal(p.audits().length, 1)
    assert.deepEqual(floorRows(p), [])
    assert.doesNotMatch(p.html('sc-box') + p.html(), /安全底线介入/)
    assert.equal(p.T.st.view.feed.some(x => x.safetyFloorIntervened), false)
  })

  test('壳 · forced 重判仍违规，错误下标注一次，保留草稿，不展示结果条或空正文', async () => {
    const p = await page(T3.nextJudge)
    const before = p.T.st.view
    await p.T.act(T3.input)
    assert.match(p.T.st.banner, /系统暂时没能完成判定，原文已保留/)
    assert.deepEqual([p.T.st.draft, p.T.st.view, p.T.st.card, p.T.st.stream], [T3.input, before, null, null])
    assert.ok(p.html('sc-box').includes(p.T.st.banner + marker + '</p>'))
    assert.deepEqual(floorRows(p), blocked)
    assert.doesNotMatch(p.html('sc-box'), /只是言语往来|不会得逞/)
    p.state.judge = failure
    await p.T.act(T3.input)
    await p.settle()
    assert.doesNotMatch(p.html('sc-box'), /安全底线介入/)
    assert.deepEqual(floorRows(p), blocked)
  })

  test('壳 · 办不到不再退回；裁判故障保留原话、报系统错误', async () => {
    const p = await page({ j_effects:[{op:'strike',target:'程宗扬',value:'expose'}],result:{success:'账册未能取出。', great:'', fail:'', crit_fail:''},n_read: '亮出账册', f_route: 'impossible', g_block: 'no_object', b_acts: [{ a_text: '掏出账册', b_type: 'deed', c_ref: '' }], n_touch: [], o_force: 'na' })
    await p.T.act('掏出账册')
    assert.equal(p.T.st.card.check,false)
    assert.match(p.html(), /账册未能取出/)

    assert.match(p.html(), /最多损失 8 点气血/)
    await p.T.resolve('roll')
    assert.deepEqual([p.T.st.view.turn, p.T.st.view.hero.hp], [1, 72], '照常过一拍，贴身暴露一次')
    await p.settle()
    p.state.judge = { nonsense: true }
    await p.T.act('退一步')
    assert.match(p.T.st.banner, /系统暂时没能完成判定，原文已保留/)
    assert.deepEqual([p.T.st.draft, p.T.st.view.turn, p.T.st.card], ['退一步', 1, null])
  })
}

test('三乙 · F2 限焦点、非连发、非选词收尾，缺原生编辑命令时撤销只恢复一次', async () => {
  const input = Object.assign(new EventTarget(), {
    value: '退一步别追', selectionStart: 3, selectionEnd: 5, selectionDirection: 'backward',
    ownerDocument: {},
    focus() { this.ownerDocument.activeElement = this },
    setSelectionRange(a, b, direction) {
      this.selectionStart = a
      this.selectionEnd = b
      this.selectionDirection = direction
    },
    setRangeText(insert, a, b) { this.value = this.value.slice(0, a) + insert + this.value.slice(b) },
  })
  const btn = () => ({ setAttribute(k, v) { this[k] = v } })
  const controls = { speech: btn(), deed: btn(), hint: {}, remember() {} }
  bindInput(input, {}, () => {}, () => assert.fail('切换不发'), controls)
  const f2 = props => input.onkeydown({ key: 'F2', preventDefault() {}, ...props })
  f2()
  input.focus()
  f2({ repeat: true })
  input.dispatchEvent(new Event('compositionstart'))
  f2()
  input.dispatchEvent(new Event('compositionend'))
  f2()
  await new Promise(done => setTimeout(done, 0))
  assert.equal(input.value, '退一步别追')
  f2()
  assert.equal(input.value, '退一步「别追」')
  assert.equal(controls.speech['aria-pressed'], 'true')
  let intercepted = 0
  const undo = () => input.onkeydown({ key: 'z', ctrlKey: true, preventDefault() { intercepted++ } })
  input.value += '转身'
  input.oninput()
  undo()
  assert.equal(intercepted, 0)
  input.value = '退一步「别追」'
  input.oninput()
  undo()
  undo()
  assert.equal(intercepted, 1)
  assert.deepEqual([input.value, input.selectionStart, input.selectionEnd, input.selectionDirection],
    ['退一步别追', 3, 5, 'backward'])
  assert.equal(controls.deed['aria-pressed'], 'true')
})
