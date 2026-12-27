// 只在本次冒烟自建的模拟实例上写入，--base 模式不调用。
import path from 'node:path'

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
  const advance = async () => {
    await page.locator('[data-page]').last().click()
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
    await advance()
    await image('v7_mochou_rescue.jpg')
    await advance()
    await page.locator('#sc-box[data-turn-state=idle]').waitFor()
    check('第三幕无事件图', !(await cg.count()))
    await go('yuncangfeng')
    const lead = page.locator('#sc-lead img')
    await lead.evaluate((el) => el.decode())
    check('云苍峰长立绘', (await lead.getAttribute('src')).endsWith('/yun_cangfeng.webp'))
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
    '对副对象只作叙述',
    side.target === 'lv_ji' && sideResult.kind === 'result' && !sideResult.roll,
  )
  const [none, low] = await submit('none', '可否听我一言？')
  check(
    '不指定对象，关闭卡片后低风险自动掷骰',
    !none.target && none.alwaysCard === false && low.kind === 'result' && !!low.roll,
  )
  mockJudge.e_stake.risk = 'high'
  const line = '臣请太后明察。'
  const [main, high] = await submit('lv_zhi', line)
  const card = page.getByTestId('judgement-card')
  await card.waitFor()
  check(
    '主对象高风险仍预检，列出修正与成败',
    !main.target &&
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
}
