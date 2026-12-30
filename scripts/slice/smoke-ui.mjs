// 只在本次冒烟自建的模拟实例上写入，--base 模式不调用。
import { readFileSync } from 'node:fs'
import path from 'node:path'

// 内院追杀第 0 幕该用哪张全身立绘、哪张背景：从展示配置算（追击态配了图用配置的，留空用原图）。
// 以后接入新立绘只改素材和 presentation.json，这里的预期跟着配置走。
const PRESENT = JSON.parse(readFileSync(new URL('../../mod-kit/slice8095/presentation.json', import.meta.url), 'utf8'))
const INSPECT = JSON.parse(readFileSync(new URL('../../mod-kit/slice8095/inspect.json', import.meta.url), 'utf8'))
const FIGHT_SAMPLE = JSON.parse(readFileSync(new URL('../../tests/fixtures/slice-sudaji-fight.json', import.meta.url), 'utf8'))
const first = (x) => (Array.isArray(x) ? x[0] : x) || ''
// 内院第 0 幕背景上的实物热区（院门、廊下灯笼、石凳……）：从查看配置读，换图换热区时这里不用跟着改
const YARD_HOTS = INSPECT.scenes['v7:sudaji'].hotspots.filter((h) => !h.when || !h.when.stages || h.when.stages.includes(0))
const YARD = PRESENT.art['v7:sudaji'],
  YARD_CHASE = (YARD.threat || {}).chase || {},
  yardLead = (state) => first(YARD.threat?.[state]?.lead) || YARD.lead,
  OPEN_BG = first(YARD_CHASE.bg) || first(YARD.bg)

async function checkEditor(page, input, check) {
  const speech = page.locator('#v7-speech'), deed = page.locator('#v7-deed')
  const select = (a, b = a, dir = 'none') =>
    input.evaluate((el, args) => el.setSelectionRange(...args), [a, b, dir])
  const expect = async (name, value, at, talking, end = at, direction) => {
    const state = await input.evaluate(el => [
      el.value, el.selectionStart, el.selectionEnd, el.selectionDirection, document.activeElement === el,
      document.querySelector('.sl-modes [aria-pressed=true]')?.id,
    ])
    check(name, state[0] === value && state[1] === at && state[2] === end &&
      (!direction || state[3] === direction) && state[4] && state[5] === (talking ? 'v7-speech' : 'v7-deed'),
      JSON.stringify(state))
  }
  await expect('默认动作', '', 0, false)
  await page.keyboard.insertText('退一步')
  await speech.click()
  await expect('鼠标配对并置中', '退一步「」', 4, true)
  await page.keyboard.insertText('别追！')
  await input.press('ArrowLeft')
  await input.press('F2')
  await expect('从中间退出保留后半句', '退一步「别追！」', 8, false)
  await input.press('ControlOrMeta+z')
  await expect('撤销退出回到引文中间', '退一步「别追！」', 6, true)
  await deed.click()
  await page.keyboard.insertText('转身')
  await input.press('F2')
  await page.keyboard.insertText('快走！')
  await page.keyboard.insertText('」')
  await expect('同句再开，手打右引号越过自动闭符', '退一步「别追！」转身「快走！」', 15, false)
  await input.fill('退一步别追')
  await select(3, 5, 'backward')
  await speech.click()
  await expect('反向选区包裹', '退一步「别追」', 6, true)
  await page.keyboard.type('!')
  await input.press('ControlOrMeta+z')
  await expect('先撤普通输入', '退一步「别追」', 6, true)
  await input.press('ControlOrMeta+z')
  await expect('再撤包裹并恢复反向选区', '退一步别追', 3, false, 5, 'backward')
  await input.press('ArrowRight')
  await page.keyboard.type('a')
  await input.press('F2')
  await input.press('ControlOrMeta+z')
  await expect('单步撤销空对不连带前文', '退一步别追a', 6, false)
  await input.press('ControlOrMeta+z')
  await expect('仍能撤掉前一笔普通输入', '退一步别追', 5, false)
  await input.fill('')
  await input.press('F2')
  await deed.click()
  await expect('只撤刚插入的空对', '', 0, false)
  await input.press('ControlOrMeta+z')
  await expect('撤销空对删除时光标回到中间', '「」', 1, true)
  await input.fill('')
  await page.keyboard.insertText('「」')
  await input.press('ArrowLeft')
  await input.press('F2')
  await expect('手打空对保留', '「」', 2, false)
  await input.fill('走“快『跑』”')
  await select(1, 7)
  await speech.click()
  await expect('选整对复用外层', '走“快『跑』”', 6, true)
  await select(0, 3)
  await speech.click()
  check('跨界只提示', (await input.inputValue()) === '走“快『跑』”' &&
    (await page.locator('#v7-syntax').textContent()).includes('调整选区'))
  await input.fill('')
  await input.press('F2')
  await input.evaluate(el => {
    const data = new DataTransfer()
    data.setData('text/plain', '『走』」')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
  })
  check('粘贴闭符不自动跳过或改写', (await input.inputValue()) === '「『走』」」')
  await input.fill('走『快跑')
  await deed.click()
  await expect('唯一缺口按原符号补闭', '走『快跑』', 5, false)
  await input.fill('「快跑”')
  await deed.click()
  check('错配仅定位', (await input.inputValue()) === '「快跑”' &&
    (await page.locator('#v7-syntax').innerText()).includes('1–4'))
  await input.fill('')
  const session = await page.context().newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: '走', selectionStart: 1, selectionEnd: 1 })
  await speech.click()
  await deed.click()
  await speech.click()
  await input.press('F2')
  await expect('组字期间不移动光标、不加引号', '走', 1, false)
  await session.send('Input.insertText', { text: '走开' })
  await session.detach()
  await page.waitForFunction(() => document.querySelector('#v7-text')?.value === '走开「」')
  await expect('最终落字后只执行最后一次点击', '走开「」', 3, true)
  await input.fill('')
}

export async function checkShell(page, base, check, assets, mockJudge) {
  page.setDefaultTimeout(6000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const go = async (scene) => {
    await page.goto(base + '/?v7=' + encodeURIComponent('v7:' + scene), {
      waitUntil: 'domcontentloaded',
    })
    await page.locator('#sc-box').waitFor()
  }
  const cg = page.getByTestId('event-image')
  const image = async (name) => {
    await cg.waitFor()
    check(
      name,
      await cg.evaluate(
        (el, file) =>
          el.naturalWidth > 0 &&
          el.src.endsWith(file) &&
          getComputedStyle(el).objectFit === 'contain',
        name,
      ),
    )
  }
  const advance = async (intro = true) => {
    if (intro) await page.locator('[data-page]').last().click()
    await page.locator('#v7-adv').click()
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/stage')),
      page.locator('#v7-adv').click(),
    ])
  }
  // 从诸国索引进入两座城的 SVG 图，点场景入口后返回世界层。
  check('世界图地点分组', (await page.getByTestId('map-node').count()) === 75)
  for (const [nation, city, node, scene] of [
    ['jin', '建康', 'yunfu', 'yunruyao'],
    ['han', '洛都', 'lvji', 'lvji_tent'],
  ]) {
    await page.locator(`#nation-index [data-nation=${nation}]`).click()
    await page.getByTestId('map-goto-city').click()
    await page.getByTestId('map-enter-city').click()
    await page.locator(`[data-node=${node}]`).click()
    check(
      city + '城内图与入口',
      (await page.locator(`[data-city="${city}"] svg`).count()) === 1 &&
        (await page.locator(`[data-enter="v7:${scene}"]`).isVisible()),
    )
    await page.getByTestId('city-to-world').click()
  }
  let opens = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/open')) opens++
  })
  for (const query of ['1', 'constructor', '%XX']) {
    await page.goto(base + '/?v7=' + query, { waitUntil: 'networkidle' })
  }
  check('首页、未知和损坏深链不建档', opens === 0)
  if (assets) {
    await go('yunruyao')
    await image('v7_cold_night_vow.jpg')
    if (process.env.SLICE_SHOTS) {
      for (const [width, height] of [
        [1280, 720],
        [1440, 900],
        [1920, 1080],
        [2560, 1080],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForLoadState('networkidle')
        await page.screenshot({
          path: path.join(process.env.SLICE_SHOTS, `${width}x${height}.png`),
        })
      }
      await page.setViewportSize({ width: 1280, height: 720 })
    }
    const text = page.locator('#v7-say')
    const first = await text.innerText()
    await cg.click()
    check('点图只收图', !(await cg.count()) && (await text.innerText()) === first)
    await page.reload({ waitUntil: 'networkidle' })
    check('同档刷新不重播', !(await cg.count()) && (await text.innerText()) === first)
    // 在模拟实例拦截图片与 view，覆盖缺图、迟到图片和结局优先级。保留真实 HTTP 路由权限检查。
    const eventUrl = '**/art/events/v7_cold_night_vow.jpg'
    const replay = async () => {
      await page.evaluate(() => sessionStorage.clear())
      await go('yunruyao')
    }
    await page.route(eventUrl, (route) => route.fulfill({ status: 404 }))
    await replay()
    await page.waitForLoadState('networkidle')
    check(
      '事件图缺失回退场景，保留文字和目标',
      !(await cg.count()) &&
        (await page.getByTestId('ui-new-track').isVisible()) &&
        (await text.innerText()) === first,
    )
    await page.unroute(eventUrl)
    let deliver
    const delayed = new Promise((done) => {
      deliver = done
    })
    await page.route(eventUrl, async (route) => {
      await delayed
      await route.continue()
    })
    await replay()
    await page.locator('[data-verb=go]').click()
    deliver()
    await page.waitForLoadState('networkidle')
    check(
      '迟到事件图不遮住前往面板',
      !(await cg.count()) && (await page.locator('[data-pad=go]').isVisible()),
    )
    await page.unroute(eventUrl)
    const viewUrl = '**/api/v7/view?save=*'
    await page.route(viewUrl, async (route) => {
      const response = await route.fetch()
      const json = await response.json()
      json.view.ending = { title: '模拟结局', image: 'art/scenes/warehouse.png' }
      await route.fulfill({ response, json })
    })
    await replay()
    const ending = page.getByTestId('ending-cg')
    await ending.waitFor()
    check('结局优先于开场事件图', !(await cg.count()))
    await page.locator('[data-verb=look]').click()
    check('查看暂时隐藏结局图', await ending.isHidden())
    await page.keyboard.press('Escape')
    check('退出查看恢复结局图', await ending.isVisible())
    await page.unroute(viewUrl)
    await go('sudaji')
    await image('v7_courtyard_breakthrough.jpg')
    await page.locator('[data-page]').last().click()
    const last = await text.innerText()
    await page.locator('#intro-next').click()
    check('末页再翻收图，保留末页文字', !(await cg.count()) && (await text.innerText()) === last)
    await checkThreat(page, check)
    await advance(false)
    await image('v7_mochou_rescue.jpg')
    await advance()
    await page.locator('#sc-box[data-turn-state=idle]').waitFor()
    check('第三幕无事件图', !(await cg.count()))
    await go('yuncangfeng')
    const lead = page.locator('#sc-lead img')
    await lead.evaluate((el) => el.decode())
    check('云苍峰长立绘', (await lead.getAttribute('src')).endsWith('/yun_cangfeng.webp'))
  }
  for (const viewport of [{ width: 1024, height: 768 }, { width: 390, height: 844 }, { width: 844, height: 390 }]) {
    const touch = await page.context().browser().newPage({ hasTouch: true, viewport })
    try {
      touch.setDefaultTimeout(6000)
      await touch.goto(base + '/?v7=v7%3Alvji_tent')
      await touch.locator('[data-verb=act]').tap()
      const buttons = touch.locator('.sl-modes button')
      const boxes = await buttons.evaluateAll(keys =>
        keys.map(key => {
          const { width, height } = key.getBoundingClientRect()
          return [width, height]
        }),
      )
      check(
        `触屏 ${viewport.width}px 两键各至少 44×44`,
        await touch.evaluate(() => matchMedia('(pointer: coarse)').matches) &&
          boxes.length === 2 && boxes.every(([w, h]) => w >= 44 && h >= 44),
        JSON.stringify(boxes),
      )
      await touch.locator('#v7-speech').tap()
      const field = touch.getByTestId('game-input')
      const speech = await field.inputValue()
      await field.press('F2')
      check('触屏点对话加引号，F2 不切换', speech === '「」' && await field.inputValue() === speech)
      await touch.locator('#v7-deed').tap()
      check('触屏点动作退回空输入', await field.inputValue() === '')
    } finally {
      await touch.close()
    }
  }
  await go('lvji_tent')
  if (assets) await image('v7_lvji_tent_visit.jpg')
  await page.locator('[data-verb=act]').click()
  check(
    '互动收图，吕冀头像保留，主立绘为吕雉',
    !(await cg.count()) &&
      (await page.locator('[data-tgt=lv_ji] i').getAttribute('style')).includes('lv_ji.png') &&
      (await page.locator('#sc-lead img').getAttribute('src')).endsWith('lv_zhi.webp'),
  )
  const input = page.getByTestId('game-input'),
    count = page.getByTestId('input-count')
  let acts = 0
  page.on('request', (r) => {
    if (r.url().endsWith('/act')) acts++
  })
  check('单行输入', await input.evaluate((el) => el.matches('input[type=text]')))
  await checkEditor(page, input, check)
  check('编辑和切换均未发送', acts === 0)
  await input.fill('字'.repeat(179))
  check('剩余21字未提示', await count.isHidden())
  for (const n of [180, 199, 200, 201]) {
    await input.fill('字'.repeat(n - 2) + '😀')
    check(
      `JS length ${n}`,
      (await count.isVisible()) && (await count.innerText()).startsWith(n + '/200'),
    )
  }
  await page.getByTestId('send-button').click()
  check('超限保留草稿', (await input.inputValue()).length === 201 && acts === 0)
  await input.fill('')
  await input.evaluate((el) => {
    const data = new DataTransfer()
    data.setData('text/plain', '一\r\n二\n三')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, cancelable: true }))
    el.dispatchEvent(new CompositionEvent('compositionstart'))
  })
  await input.press('Enter')
  await input.evaluate((el) => {
    el.dispatchEvent(new CompositionEvent('compositionend'))
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }))
    return new Promise((done) => setTimeout(done, 0))
  })
  await input.press('Shift+Enter')
  check('粘贴折空格，选词和 Shift+Enter 不提交', (await input.inputValue()) === '一 二 三' && !acts)
  await input.fill('字'.repeat(198) + '😀')
  await Promise.all([page.waitForResponse((r) => r.url().endsWith('/act')), input.press('Enter')])
  await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  check('200 字普通回车只发一次', acts === 1)
  check('成功清空后回到动作', (await input.inputValue()) === '' &&
    await page.locator('#v7-deed').getAttribute('aria-pressed') === 'true')
  await input.fill('退「别追」')
  await input.evaluate(el => el.setSelectionRange(2, 4, 'backward'))
  await page.route('**/api/v7/act', route => route.abort(), { times: 1 })
  await Promise.all([page.waitForResponse(r => r.url().includes('/view?')), input.press('Enter')])
  await input.waitFor()
  check('断线回读后恢复原文、选区及对话高亮',
    await input.evaluate(el => el.value === '退「别追」' && el.selectionStart === 2 &&
      el.selectionEnd === 4 && el.selectionDirection === 'backward' && document.activeElement === el) &&
    await page.locator('#v7-speech').getAttribute('aria-pressed') === 'true')
  for (let i = 2; i <= 9; i++) {
    await input.fill('问候第' + i + '回')
    await Promise.all([page.waitForResponse((r) => r.url().endsWith('/act')), input.press('Enter')])
    await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  }
  check('只显示最近八轮', (await page.getByTestId('flow-round').count()) === 8)
  await page.locator('#v7-log').click()
  check('回看含第九轮之前的旧记录', (await page.locator('#modal').innerText()).includes('😀'))
  await page.locator('#modal-close').click()
  for (const menu of ['hero', 'bag', 'rel', 'quest', 'save', 'settings']) {
    await page.locator(`[data-menu=${menu}]`).click()
    await page.locator('#modal-close').waitFor()
    if (menu === 'hero') {
      for (const [id, role, brief] of [
        ['cheng_zongyang', '你扮演的人', '从别处来到六朝的人'],
        ['lv_ji', '襄邑侯', '襄邑侯吕冀是太后吕雉之弟'],
      ]) {
        await page.locator(`[data-hero=${id}]`).click()
        const head = page.locator(`[data-person=${id}] .sl-phead`)
        check(
          '人物卡身份与简介 · ' + role,
          (await head.locator('small').innerText()).includes(role) &&
            (await head.locator('p').innerText()).includes(brief),
        )
      }
    }
    if (menu === 'settings') {
      const roll = page.getByTestId('set-roll-card')
      check('判定卡默认开启', await roll.isChecked())
      await roll.uncheck()
    }
    await page.locator('#modal-close').click()
  }
  await page.reload({ waitUntil: 'networkidle' })
  await page.locator('[data-menu=settings]').click()
  check(
    '六个面板可开关，判定卡关闭偏好刷新保留',
    !(await page.getByTestId('set-roll-card').isChecked()),
  )
  await page.locator('#modal-close').click()
  // 沿用同档，关闭低风险判定卡。只切换隔离服务的模拟裁判，仍走正式预检与结算。
  Object.assign(mockJudge, {
    f_route: 'check',
    e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'weak', risk: 'low' },
  })
  const submit = async (target, line) => {
    await page.locator('[data-tgt=' + target + ']').click()
    const selected = await page
      .locator('[data-tgt][aria-checked=true]')
      .evaluateAll((els) => els.map((el) => el.dataset.tgt))
    check('对象单选 ' + target, selected.length === 1 && selected[0] === target)
    await input.fill(line)
    const [response] = await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/act')),
      page.getByTestId('send-button').click(),
    ])
    const data = await response.json()
    if (data.kind === 'result') await page.locator('#sc-box[data-turn-state=idle]').waitFor()
    return [response.request().postDataJSON(), data]
  }
  await page.locator('[data-verb=act]').click()
  const [side, sideResult] = await submit('lv_ji', '请问吕将军可曾收到信？')
  check(
    '对副对象照裁判判词检定',
    side.target === 'lv_ji' && sideResult.kind === 'result' && !!sideResult.roll,
  )
  const [none, low] = await submit('none', '可否听我一言？')
  check(
    '不指定对象，关闭卡片后低风险自动掷骰',
    !none.target && none.alwaysCard === false && low.kind === 'result' && !!low.roll,
  )
  mockJudge.understanding = 'uncertain'
  const [, ambiguous] = await submit('lv_zhi', '臣有个想法。')
  const confirm = page.getByTestId('judgement-roll')
  check('裁判给出检定即可确认', ambiguous.kind === 'card' && !await confirm.isDisabled())
  const [decision] = await Promise.all([page.waitForResponse(r => r.url().endsWith('/resolve')), confirm.click()])
  const chosen = await decision.json()
  check('按裁判检定并结算一拍', chosen.kind === 'result' && !!chosen.roll && chosen.view.dyn.ver === ambiguous.view.dyn.ver + 1)
  await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  mockJudge.understanding = 'readable'
  mockJudge.e_stake.risk = 'high'
  const line = '臣请太后明察。'
  const [main, high] = await submit('lv_zhi', line)
  const card = page.getByTestId('judgement-card')
  await card.waitFor()
  check(
    '主对象高风险仍预检，列出修正与成败',
    main.target === 'lv_zhi' &&
      high.kind === 'card' &&
      (await card.innerText()).includes('难度') &&
      (await card.innerText()).includes('失败'),
  )
  await page.reload({ waitUntil: 'domcontentloaded' })
  check('刷新保留同一张确认卡', (await card.getAttribute('data-action')) === high.card.actionId)
  const [revise] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/resolve')),
    page.locator('#v7-revise').click(),
  ])
  const revised = await revise.json()
  check(
    '撤回不落账，原话恢复',
    revised.kind === 'revised' &&
      revised.view.dyn.ver === high.view.dyn.ver &&
      (await input.inputValue()).includes(line),
  )
  await input.fill('「请留步')
  await input.press('Enter')
  await page.locator('#v7-repair').waitFor()
  check('漏配先定位，未选读法不得确认', await confirm.isDisabled() && (await card.innerText()).includes('1–4'))
  await page.locator('#v7-repair').click()
  await input.waitFor()
  check('补齐先撤回原卡，留在编辑框待重判', (await input.inputValue()) === '「请留步」' && !(await card.count()))
  await input.press('ControlOrMeta+z')
  check('补齐可撤销', (await input.inputValue()) === '「请留步')
  await submit('lv_zhi', '臣另有一事，请太后过目。')
  await page.getByTestId('judgement-roll').click()
  await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  check('确认后显示内联骰点', await page.getByTestId('flow-dice').last().isVisible())
  await page.locator('[data-menu=map]').click()
  await page.locator('#map-back').click()
  check('地图返回原场', await page.locator('#sc-box').isVisible())
  await page.locator('#btn-more').click()
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/open')),
    page.locator('[data-more-scene="v7:mill"]').click(),
  ])
  await page.locator('#more').waitFor({ state: 'hidden' })
  check(
    '更多进入练习场',
    (await page.locator('#sc-box').isVisible()) && (await page.locator('#more').isHidden()),
  )
  await page.locator('[data-menu=hero]').click()
  await page.locator('[data-hero=lv_ji]').click()
  const detail = await page.getByTestId('hero-detail').innerText()
  check('离开营帐后保留吕冀简介，撤下当幕伤情', detail.includes('襄邑侯吕冀是太后吕雉之弟') && !detail.includes('重伤卧床'))
  await page.locator('#modal-close').click()
  await checkBands(page, go, check, mockJudge)
  await checkWindow(page, base, check, mockJudge)
}

// 五档情分（PR-F）：判定卡沿用裁判给出的最终难度；结果条的好感提示显示触顶。
// 云苍峰一场起始好感在「有交情」档。触顶提示由拦截的结算回包注入（一场之内打不到上限），这里只验界面渲染；引擎何时产出见 tests/sliceAffinityBands.test.mjs。
async function checkBands(page, go, check, mockJudge) {
  await go('yuncangfeng')
  if ((await page.locator('[data-verb=act]').getAttribute('aria-pressed')) !== 'true') await page.locator('[data-verb=act]').click()
  Object.assign(mockJudge, { understanding: 'readable', f_route: 'check', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'none', risk: 'high' } })
  await page.getByTestId('game-input').fill('云老哥，这笔买卖我是诚心来谈的。')
  const [acted] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/act')), page.getByTestId('send-button').click()])
  const sent = await acted.json()
  await page.getByTestId('judgement-roll').waitFor()
  const factors = await page.locator('.judgement-preflight-factors').innerText()
  check('云苍峰有交情时仍显示裁判难度，不二次修正',
    sent.card.dc === 13 && factors.includes('裁判难度 13') && await page.getByTestId('card-relation').count() === 0)
  const tip = '云苍峰好感已到上限，实得 +0'
  const resolveUrl = (url) => url.pathname.endsWith('/resolve')
  await page.route(resolveUrl, async (route) => {
    const response = await route.fetch(), data = await response.json()
    const last = [...(data.view?.feed || [])].reverse().find((it) => it.t === 'result')
    if (last) last.tips = [...(last.tips || []), tip]
    await route.fulfill({ response, json: data })
  })
  await page.getByTestId('judgement-roll').click()
  await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  await page.unroute(resolveUrl)
  const shown = page.getByTestId('flow-state').last().locator('.sl-tip.bound')
  check(
    '结果条出现触顶提示：好感提示标明已到上限与实得',
    (await shown.count()) === 1 && (await shown.innerText()) === tip && !(await shown.evaluate((el) => el.classList.contains('down'))),
    (await shown.count()) ? await shown.innerText() : '没有渲染',
  )
  await page.locator('[data-menu=hero]').click()
  await page.locator('[data-hero=yun_cang_feng]').click()
  const detail = await page.getByTestId('hero-detail').innerText()
  check('云苍峰人物栏仍显示交情', detail.includes('交情') && !detail.includes('当前态度'), detail)
  await page.locator('#modal-close').click()
}

// 危机态的画面：同一幕里不刷新页面，只改回包里的对方战术／状态与当幕按态选图的配置（测试替身图键），
// 看全身立绘、背景、头像神情、状态牌、查看文案和人物卡跟着换、再还原。进来时停在内院追杀第 0 幕（真实开场视图）。
async function checkThreat(page, check) {
  const patch = { foe: null, art: null, expr: '' }
  const actUrl = '**/api/v7/{act,resolve}'
  await page.route(actUrl, async (route) => {
    const response = await route.fetch()
    const json = await response.json()
    if (json.view && json.view.field) {
      Object.assign(json.view.field.foe, patch.foe)
      if (patch.art) json.view.dyn.art.threat = patch.art
      if (patch.expr) json.view.expr = patch.expr
    }
    await route.fulfill({ response, json })
  })
  const input = page.getByTestId('game-input')
  const turn = async (foe, art = null, expr = '') => {
    Object.assign(patch, { foe, art, expr })
    if (!(await input.isVisible())) await page.locator('[data-verb=act]').click()
    await input.fill('且慢。')
    const [response] = await Promise.all([page.waitForResponse((r) => r.url().endsWith('/act')), input.press('Enter')])
    if ((await response.json()).kind === 'card') {
      await page.getByTestId('judgement-roll').click()
    }
    await page.locator('#sc-box[data-turn-state=idle]').waitFor()
  }
  const now = () =>
    page.evaluate(() => {
      const badge = document.querySelector('[data-testid="threat-badge"]')
      return {
        lead: document.querySelector('#sc-lead img').getAttribute('src'),
        bg: document.getElementById('sc-pic').dataset.bg,
        face: document.getElementById('sc-face').dataset.x || '',
        state: document.getElementById('scene-view').dataset.threatState || '',
        badge: badge ? badge.textContent : '',
      }
    })
  // 换姿势时图片会重建，等解码完成再按透明度寻找命中点。
  const ready = () => page.locator('#sc-lead img.sl-ready').evaluate((img) => img.decode())
  await ready()
  const portrait = () => page.locator('#sc-lead img.sl-ready').evaluate((img) => {
    const b = img.getBoundingClientRect(), pic = document.querySelector('#sc-pic').getBoundingClientRect()
    const hit = (u, v) => window.__inspectHit(b.left + u * b.width, b.top + v * b.height)?.kind
    return {
      fits: getComputedStyle(img).objectFit === 'contain' && b.left >= pic.left && b.right <= pic.right &&
        Math.abs(b.width - b.height * img.naturalWidth / img.naturalHeight) < 1,
      masked: getComputedStyle(img).maskImage !== 'none',
      glow: getComputedStyle(img.parentNode).filter.includes('drop-shadow'),
      // v2 原图左右毛皮都不透明，遮罩后应穿透；前手和脸部仍然可点。
      through: [hit(.005, .86), hit(.995, .86)].every(k => k === 'bg' || k === 'hot'),
      solid: hit(.5, .27) === 'char' && hit(.26, .63) === 'char',
    }
  })
  const viewport = page.viewportSize()
  for (const width of [820, 821]) {
    await page.setViewportSize({ width, height: 1200 })
    await page.waitForFunction(fixed => document.documentElement.classList.contains('sl-fixed') === fixed, width > 820)
    const shot = await portrait()
    check(`追击立绘 ${width}×1200：等比入框，先遮罩再投光，边缘点穿`,
      shot.fits && shot.masked && shot.glow && shot.through && shot.solid, JSON.stringify(shot))
  }
  await page.setViewportSize(viewport)
  await page.waitForFunction(() => document.documentElement.classList.contains('sl-fixed'))
  // 在立绘上找一个命中指定部位的点
  const spot = (zone) =>
    page.evaluate((key) => {
      const f = window.__inspectFigs()[0]
      for (let j = 1; j < 60; j++)
        for (let i = 1; i < 30; i++) {
          const x = Math.round(f.box[0] + (f.box[2] * i) / 30),
            y = Math.round(f.box[1] + (f.box[3] * j) / 60)
          // 四邻也命中同一处才用：不取压在轮廓边上的点
          if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([dx, dy]) => (window.__inspectHit(x + dx, y + dy) || {}).key === key))
            return [x, y]
        }
      return null
    }, zone.includes(':') ? zone : 'char:su_daji:' + zone)
  const look = async (zone, point) => {
    if ((await page.locator('[data-verb=look]').getAttribute('aria-pressed')) !== 'true')
      await page.locator('[data-verb=look]').click()
    await ready()
    // 桌面全身图按原比例显示。指定原图坐标时直接点击，避免从命中结果反查点位掩盖范围错位。
    const at = point
      ? await page.locator('#sc-lead img').evaluate((img, [u, v]) => {
          const r = img.getBoundingClientRect()
          return [r.left + u * r.width, r.top + v * r.height]
        }, point)
      : await spot(zone)
    await page.mouse.click(at[0], at[1])
    return { text: await page.locator('#v7-say').innerText(), ...(await now()) }
  }
  const more = async () => (await page.locator('#v7-say').click(), await page.locator('#v7-say').innerText())
  // 背景上的实物热区：在整幅画面里找一个命中它的点（没被立绘、界面盖住），真点上去，读到的是它自己的首层
  const spotPic = (key) =>
    page.evaluate((key) => {
      const r = document.getElementById('sc-pic').getBoundingClientRect()
      for (let j = 1; j < 80; j++)
        for (let i = 1; i < 120; i++) {
          const x = Math.round(r.left + (r.width * i) / 120),
            y = Math.round(r.top + (r.height * j) / 80)
          if ([[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]].every(([dx, dy]) => (window.__inspectHit(x + dx, y + dy) || {}).key === key))
            return [x, y]
        }
      return null
    }, key)
  const hots = []
  for (const h of YARD_HOTS) {
    if ((await page.locator('[data-verb=look]').getAttribute('aria-pressed')) !== 'true')
      await page.locator('[data-verb=look]').click()
    const at = await spotPic('scene:' + h.id)
    if (at) await page.mouse.click(at[0], at[1])
    hots.push({ id: h.id, at, text: at ? await page.locator('#v7-say').innerText() : '' })
    await page.keyboard.press('Escape')
  }
  check(
    '内院实物热区（院门、廊下灯笼、石凳）在画面上点得到，读到各自的首层',
    hots.length >= 3 && hots.every((x, i) => x.at && x.text.includes(YARD_HOTS[i].text[0].slice(0, 12))),
    hots.map((x) => `${x.id}@${x.at}:${x.text.slice(0, 10)}`).join('｜'),
  )
  const s0 = await now()
  check(
    '追击开场：全身立绘与背景按配置（追击态没配图就是原图）、怒容、追击牌',
    s0.lead.endsWith(`/${yardLead('chase')}.webp`) && s0.bg === OPEN_BG && s0.face.endsWith('/angry.png') && s0.state === 'chase' && s0.badge.includes('追击中'),
    JSON.stringify(s0),
  )
  const a0 = await look('attire')
  await page.keyboard.press('Escape')
  check(
    '追击中查看衣着：写眼下的逼迫，不断言她一步没停',
    a0.text.includes('朝你这边压着') && !/一步也没有停|又近了/.test(a0.text),
    a0.text.slice(0, 30),
  )
  const n1 = await look('neck'),
    n2 = await look('neck')
  await page.keyboard.press('Escape')
  const n3 = await now()
  check(
    '追击中查看颈肩：前两层与退出查看后都是怒容，不回日常脸',
    [n1, n2, n3].every((x) => x.face.endsWith('/angry.png')),
    [n1, n2, n3].map((x) => x.face).join(' '),
  )
  // 同幕切换：chase 配了图 → fight 没配 → 被牵制 → 脱险
  const ART = { chase: { lead: 'yun_cangfeng', bg: 'street__night' }, fight: { lead: '', bg: '' } }
  await turn({ mode: 'pursue', status: [] }, ART)
  const chase = await now()
  const complete = await portrait()
  check('同幕切换到完整轮廓，不沿用前图遮罩', complete.fits && !complete.masked, JSON.stringify(complete))
  check(
    '按态选图：追击态配了全身立绘与背景就换图',
    chase.lead.endsWith('/yun_cangfeng.webp') && chase.bg === 'street__night' && chase.face.endsWith('/su_daji/angry.png'),
    JSON.stringify(chase),
  )
  await turn({ mode: 'guard', tactic: '守势', status: [] }, ART)
  const fight = await now()
  check(
    '按态选图：转入交战（没配图）还原到原立绘与原背景',
    fight.lead.endsWith(`/${YARD.lead}.webp`) && fight.bg === first(YARD.bg) && fight.state === 'fight' && fight.badge.includes('交战中'),
    JSON.stringify(fight),
  )
  const original = await look('hands', [0.37, 0.44])
  await page.keyboard.press('Escape')
  check(
    '交战时显示原图：实点胸前的手读到守势文案',
    original.lead.endsWith(`/${YARD.lead}.webp`) && original.text.includes('一手抬在胸前'),
    original.text.slice(0, 30),
  )
  // 同一交战态换回真实配置，实点胸前、腰侧两手，姿势专文从首层开始。
  await turn({ mode: 'guard', tactic: '守势', status: [] })
  await ready()
  const guard = await portrait()
  check('交战图等比入框，先遮罩再投光，边缘点穿', guard.fits && guard.masked === FIGHT_SAMPLE.masked && guard.glow && guard.through, JSON.stringify(guard))
  const attire = await look('attire'),
    hands = await look('hands', FIGHT_SAMPLE.points.hands[0]),
    waist = await look('hands', FIGHT_SAMPLE.points.hands[1])
  await page.keyboard.press('Escape')
  check(
    '交战时换回动作图：实点两手续读封挡和蓄势，衣着也按交战态读取',
    hands.lead.endsWith(`/${yardLead('fight')}.webp`) && attire.text.includes('狐裘绕过腰带') && hands.text.includes('一手横在胸前') && waist.text.includes('掌心朝外'),
    attire.text.slice(0, 24) + '｜' + hands.text.slice(0, 24),
  )
  // 交手时她笑着（裁判给了高兴的神情）：头像照旧是笑脸，头面读到的是带戒备、带威胁的笑，不回平日闲谈
  await turn({ mode: 'guard', tactic: '守势', status: [] }, null, 'happy')
  const gh = await look('head'),
    guardHappy = [gh.text, await more(), await more(), await more()]
  await page.keyboard.press('Escape')
  await turn({ mode: 'pursue', tactic: '紧追', status: [] }, null, 'happy')
  const ch = await look('head'),
    chaseHappy = [ch.text, await more(), await more(), await more()]
  await page.keyboard.press('Escape')
  check(
    '交战、追击中她笑着：头像是笑脸，查看头面四层是交手时的笑，不读平日闲谈',
    gh.state === 'fight' &&
      ch.state === 'chase' &&
      [gh, ch].every((x) => x.face.endsWith('/happy.png')) &&
      guardHappy[0].includes('那笑却只浮在面上') &&
      guardHappy[3].includes('这一笑是饵') &&
      chaseHappy[0].includes('一瞬不瞬地咬着你') &&
      chaseHappy[3].includes('没有打算放过你') &&
      !/被逗乐|兴致好的时候|多说两句|接着往下说/.test(guardHappy.join('') + chaseHappy.join('')),
    [...guardHappy, ...chaseHappy].map((x) => x.slice(0, 12)).join('｜'),
  )
  await turn({ mode: 'pursue', tactic: '紧追', status: ['受制'] })
  const held = await now()
  check(
    '对方受制：状态牌写暂被牵制，不写紧追',
    held.state === 'held' && held.badge.includes('暂被牵制') && !held.badge.includes('紧追') && held.lead.endsWith(`/${yardLead('held')}.webp`),
    JSON.stringify(held),
  )
  await turn({ mode: 'pursue', tactic: '紧追', status: ['目盲'] })
  const blind = [(await look('head')).text, await more(), await more(), (await look('neck')).text, await more()]
  await page.keyboard.press('Escape')
  check(
    '对方目盲：查看头面、颈肩与续看都不写她看着你',
    blind[0].includes('被绊住') && blind[3].includes('肩颈却没有松') && !/盯着你|钉在你身上|目光在你身上|察觉了你的目光|看够了没有/.test(blind.join('')),
    blind.map((x) => x.slice(0, 16)).join('｜'),
  )
  await turn({ mode: 'search', tactic: '搜寻', status: [] })
  const lullHands = await look('hands'),
    lullHands2 = { text: (await page.locator('#v7-say').click(), await page.locator('#v7-say').innerText()) },
    lullAttire = await look('attire')
  await page.keyboard.press('Escape')
  check(
    '暂时甩开后查看苏妲己：手部首层、续看与衣着都是搜寻文案，不回平日文案',
    lullHands.state === 'lull' && lullHands.lead.endsWith(`/${YARD.lead}.webp`) &&
      lullHands.badge.includes('暂时甩开') &&
      lullHands.text.includes('失了你的踪迹') &&
      lullHands2.text.includes('她是在找你') &&
      lullAttire.text.includes('一处一处地找') &&
      !/像是全不设防|这副闲散的样子|松松闲闲/.test(lullHands.text + lullHands2.text + lullAttire.text),
    [lullHands, lullHands2, lullAttire].map((x) => x.text.slice(0, 20)).join('｜'),
  )
  const whoHere = async () => ((await page.locator('.who-here').count()) ? await page.locator('.who-here').innerText() : '')
  const hereLull = await whoHere()
  await turn({ mode: 'withdraw', tactic: '已退走', status: [] })
  const clear = await now()
  const hereClear = await whoHere()
  check('底栏「在场」：搜寻时仍列她，退走后不再列她（无人可列就不显示这一栏）', hereLull.includes('苏妲己') && hereClear === '', `${hereLull}｜${hereClear}`)
  const clearHands = await look('hands'),
    clearAttire = await look('attire')
  const deep = [(await look('hands')).text]
  for (let i = 0; i < 3; i++) deep.push((await page.locator('#v7-say').click(), await page.locator('#v7-say').innerText()))
  await page.keyboard.press('Escape')
  check(
    '脱险后手部续看到底：只说眼下够不到、下一回仍得提防，不断言这一回有没有挨打',
    deep.some((x) => x.includes('眼下已经拉开了距离') && x.includes('仍得提防')) && !/没有落到你身上|侥幸|自始至终/.test(deep.join('')),
    deep.map((x) => x.slice(0, 16)).join('｜'),
  )
  check(
    '脱险后查看苏妲己：手部与衣着写拉开距离后的情形，不接平日文案',
    clearHands.text.startsWith('拉开了这一段') &&
      clearAttire.text.startsWith('拉开了这一段') &&
      !/像是全不设防|这副闲散的样子|松松闲闲|朱红织金的衣裙，领口/.test(clearHands.text + clearAttire.text),
    clearHands.text.slice(0, 20) + '｜' + clearAttire.text.slice(0, 20),
  )
  const bg = [(await look('scene:bg')).text, await more()]
  await page.keyboard.press('Escape')
  check(
    '对方退走后查看环境续看：在场名单里只有你，没有她',
    bg[1].includes('（你在这里）') && !/苏妲己[^）]*在这里）/.test(bg.join('')),
    bg.map((x) => x.slice(0, 40)).join('｜'),
  )
  await page.locator('[data-menu=hero]').click()
  await page.locator('[data-hero=su_daji]').click()
  const card = await page.getByTestId('hero-detail').innerText()
  await page.locator('#modal-close').click()
  check(
    '脱险：撤下状态牌，人物卡不再写就在你面前',
    clear.state === 'clear' && !clear.badge && clear.lead.endsWith(`/${YARD.lead}.webp`) && card.includes('已退走') && !card.includes('就在你面前'),
    JSON.stringify(clear),
  )
  await page.unroute(actUrl)
}

// 新上下文从洛都城内开档，按钮、确认、换幕和读档走真实接口。只替换裁判票与临时档骰序。
async function checkWindow(page, base, check, judge) {
  const browser = page.context().browser()
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' })
  p.setDefaultTimeout(8000)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  const shot = async name => {
    await p.evaluate(async () => {
      await document.fonts.ready
      await Promise.all([...document.images].filter(i => i.src && i.offsetWidth).map(i => i.decode().catch(() => null)))
    })
    const dir = process.env.SLICE_SCREENSHOT_DIR
    await p.screenshot({ animations: 'disabled', ...(dir ? { path: path.join(dir, name + '.png') } : {}) })
  }
  const click = sel => p.locator(sel).click()
  const tid = name => p.getByTestId(name)
  const advance = async intro => {
    if (intro) await p.locator('[data-page]').last().click()
    await click('#v7-adv')
    await Promise.all([p.waitForResponse(r => r.url().endsWith('/stage')), click('#v7-adv')])
    await p.locator('#sc-box[data-turn-state=idle]').waitFor()
  }
  async function play(text, track) {
    Object.assign(judge, { f_route: 'check', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'none', risk: 'high' },
      tracks: [track], impacts: [{ id: 'lv_zhi', tier: 2, ev: text.slice(0, 8) }] })
    if (!(await tid('game-input').isVisible())) await click('[data-verb=act]')
    if (await p.locator('[data-tgt=lv_zhi]').count()) await click('[data-tgt=lv_zhi]')
    await tid('game-input').fill(text)
    await tid('send-button').click()
    await tid('judgement-roll').waitFor()
    if (track === 'hook_private_talk') {
      const factors = await p.locator('.judgement-preflight-factors').innerText()
      check('友善 · 保留裁判难度，不重复计入情分', factors.includes('裁判难度 13') && await tid('card-relation').count() === 0)
      await shot('03-relation')
    }
    await tid('judgement-roll').click()
    await p.locator('#sc-box[data-turn-state=idle]').waitFor()
  }
  try {
    await p.goto(base + '/?v7=1', { waitUntil: 'networkidle' })
    await click('#nation-index [data-nation=han]')
    await tid('map-goto-city').click()
    await tid('map-enter-city').click()
    await click('[data-node=lvji]')
    const preset = tid('start-band')
    check('入口 · 四档默认初识', await preset.inputValue() === 'neutral' && await preset.locator('option').count() === 4)
    await preset.selectOption('high')
    await shot('01-entry')
    await click('[data-enter="v7:lvji_tent"]')
    await tid('trial').waitFor()
    check('友善 · 试玩预设标记', (await tid('trial').innerText()).includes('友善'))
    await shot('02-preset')
    await play('臣愿当面说明北宫异动的来由，可否入夜再谈？', 'hook_private_talk')
    const tip = tid('flow-state').last().locator('.sl-tip').first()
    check('友善 · 实际好感变化', (await tip.innerText()).includes('吕雉好感 +'))
    await shot('04-affinity')
    await advance(false)
    await tid('aid-card').waitFor()
    check('长秋密约 · 友善档进长秋宫即出卡，三项互斥按钮', await p.locator('[data-aid]').count() === 3)
    check('不可改选提示完整可见', await tid('aid-card').evaluate(el => el.scrollHeight <= el.clientHeight + 1))
    await shot('05-choice')
    await click('#aid-toggle')
    check('可暂收暗助卡继续互动', await tid('game-input').isVisible() || await p.locator('[data-verb=act]').isVisible())
    await play('臣已回绝剑玉姬，今夜你我各行其便，彼此留一线照应。', 'private_pact')
    await tid('aid-card').waitFor()
    const [response] = await Promise.all([p.waitForResponse(r => r.url().endsWith('/aid')), click('[data-aid=north_standdown]')])
    const picked = await response.json()
    check('暗助落账，选择卡消失', picked.ok && !picked.view.aidChoice && picked.view.window.aid.includes('暗中按兵'))
    const replay = await p.request.post(base + '/api/v7/aid', { data: response.request().postDataJSON() })
    const data = await replay.json()
    check('按钮请求实际重放不重记', data.replay && data.view.ver === picked.view.ver)
    await advance(false)
    await tid('arrival').waitFor()
    check('复道遇伏 · 气血实损', (await tid('arrival').innerText()).includes('实损 6'))
    await shot('06-ambush')
    await advance(true)
    const lines = await tid('arrival').innerText()
    check('永安宫 · 按兵降难，失败减半', lines.includes('吕雉已令北宫巡卫按兵') && lines.includes('少损 5') && lines.includes('实损 5'), lines)
    await shot('07-assault')
    await click('[data-menu=hero]')
    await click('[data-hero=lv_zhi]')
    const detail = await tid('hero-detail').innerText()
    check('关窗 · 人物栏与常驻标记', ['当前处境','已得承诺','私下约定','暗助状态','窗口状态','宫变已了 · 暗助「暗中按兵」已兑现','当前态度','私谊'].every(t => detail.includes(t)) && !detail.includes('交情') && await tid('trial').isVisible(), detail)
    await shot('08-closed')
    check('宫变窗口无页面异常', !errors.length, errors.join('；'))
  } catch (error) {
    await shot('window-error')
    throw new Error(error.message + errors.join('；'))
  } finally { await p.close() }
}
