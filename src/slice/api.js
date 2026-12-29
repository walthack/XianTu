export const NEW_KEY = 'liuchao.v7.ui.v2',
  OLD_KEY = 'liuchao.v7.ui'
export function bootMain(W, KEYS, mount) {
  const doc = W.document,
    SAVE_ID = /^[a-f0-9-]{6,40}$/
  const clone = (v) => JSON.parse(JSON.stringify(v))
  const fill = (n, v) => Array.from({ length: Math.max(1, n) }, () => v)
  const B = { data: null, allowForceRoll: false, limits: {}, release: '', storeLocked: false }
  let base = null,
    applied = null,
    stages = {},
    sceneIds = []
  // 「要去哪」与「已经在哪」分开记：seq 是进场请求的序号（只认最后发出的那一次）；epoch 是已经进了第几场（进场回包放行时才进一格）；
  // cur 是已进入那一场最近放行的当幕表。mode：眼下是地图还是场面。pinned：地图上留着「人在哪」的那一场
  let seq = 0,
    epoch = 0,
    mode = 'map',
    cur = null,
    pinned = null
  // 同一个档的读写排序。lanes：每个档已发出的写请求数（n）与还没回来的写请求（on）。
  // resolving：在途的那一条确认、撤回或放弃；claimed：刚领了身份、紧接着就要发出去的那一条
  const lanes = Object.create(null)
  let resolving = null,
    claimed = null,
    latest = null

  // —— 提示条（启动失败、存储损坏、混版）：自己画，不依赖界面
  function notice(text, label, run) {
    let el = doc.getElementById('sl-boot-note')
    if (!el) {
      el = doc.createElement('div')
      el.id = 'sl-boot-note'
      el.setAttribute(
        'style',
        'position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:9999;max-width:80vw;padding:10px 16px;background:#141a33;color:#e8d59a;border:1px solid #b6c0de;border-radius:6px;font-size:14px;line-height:1.6',
      )
      doc.body.appendChild(el)
    }
    el.textContent = text
    if (label) {
      const b = doc.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.setAttribute('style', 'margin-left:12px')
      b.onclick = run
      el.appendChild(b)
    }
    return el
  }
  const clearNotice = () => {
    const el = doc.getElementById('sl-boot-note')
    if (el) el.remove()
  }

  // —— 浏览器存储：新键独立；旧键只读一次、从不写删
  function importOld() {
    const out = { saves: {}, judge: 'local', imported: { from: KEYS.OLD_KEY, at: new Date().toISOString() } }
    let old = null
    try {
      old = JSON.parse(W.localStorage.getItem(KEYS.OLD_KEY) || 'null')
    } catch {
      // lcq-allow: 只读导入旧指针，旧数据损坏时不覆盖原键
      old = null
    } // 旧键读不出：当作没有旧档
    if (!old || typeof old !== 'object') return out
    for (const [scene, id] of Object.entries(old.saves && typeof old.saves === 'object' ? old.saves : {}))
      if (sceneIds.includes(scene) && typeof id === 'string' && SAVE_ID.test(id)) out.saves[scene] = id
    if (old.judge === 'local' || old.judge === 'minimax') out.judge = old.judge
    if (typeof old.rollCard === 'boolean') out.rollCard = old.rollCard
    if (typeof old.last === 'string' && out.saves[old.last]) out.last = old.last
    return out
  }
  let writeWarned = false
  const write = (key, value) => {
    try {
      W.localStorage.setItem(key, JSON.stringify(value))
      return true
    } catch {
      // lcq-allow: 存储不可写时已向玩家提示，保留本局内存指针
      if (!writeWarned) {
        writeWarned = true
        notice('进度指针存不进浏览器（存储已满或被禁用）。这一局照常能玩，但关掉页面后入口可能找不回来。')
      }
      return false
    }
  }
  B.loadStore = (key) => {
    let raw = null
    try {
      raw = W.localStorage.getItem(key)
    } catch {
      // lcq-allow: 读取受限时锁定存储并在页面提示
      B.storeLocked = true
      notice('读不到浏览器存储，这一次不会保存进度指针。')
      return {}
    }
    if (raw === null) {
      const s = importOld()
      write(key, s)
      return s
    }
    try {
      const s = JSON.parse(raw)
      if (s && typeof s === 'object' && !Array.isArray(s)) return s
    } catch {
      // lcq-allow: 损坏的新键保留原值，由玩家选择是否重建
    }
    B.storeLocked = true // 损坏的新键原样留着，不覆盖；玩家点了恢复才动
    notice('本地的进度指针读不出来，暂时没有覆盖它。', '备份后重建', () => {
      try {
        if (W.localStorage.getItem(`${key}.broken`) === null) W.localStorage.setItem(`${key}.broken`, raw)
        W.localStorage.setItem(key, JSON.stringify(importOld()))
        W.location.reload()
      } catch {
        // lcq-allow: 备份失败在同一提示条显示，不上报存档内容
        notice('重建失败：浏览器存储写不进去。')
      }
    })
    return {}
  }
  B.saveStore = (key, store) => {
    if (!B.storeLocked) write(key, store)
  }
  // 已有槽读不到：服务端明确说没有这个档，且玩家当场确认，才另开；原档号记进 orphans，不丢
  B.reopen = (sceneId, r, store) => {
    if (!r || r.code !== 'BAD_SAVE') return false
    if (!W.confirm('这一场原来的存档在服务端找不到了。要另开一份新档吗？\n原档号会记下来，不会被删除。')) return false
    const o = store.orphans && typeof store.orphans === 'object' ? store.orphans : (store.orphans = {})
    ;(o[sceneId] = Array.isArray(o[sceneId]) ? o[sceneId] : []).push(store.saves[sceneId])
    return true
  }

  // —— 当幕动态表：先撤销上一幕，再整幕换入；表对象本身不换（旧闭包拿着引用）
  function undo() {
    if (!applied) return
    const d = B.data,
      sc = applied.scene
    delete d.goal[sc]
    delete d.intro[sc]
    delete d.topics[sc]
    delete d.inspect.scenes[sc]
    d.cast[sc] = clone(base.cast[sc])
    d.art[sc] = clone(base.art[sc])
    for (const k of applied.people) d.people[k] = clone(base.people[k])
    for (const k of Object.keys(d.inspect.chars)) delete d.inspect.chars[k]
    applied = null
  }
  const unpin = () => {
    if (pinned) {
      B.data.art[pinned] = clone(base.art[pinned])
      pinned = null
    }
  }
  function apply(dyn) {
    undo()
    unpin()
    const d = B.data,
      sc = dyn.scene,
      n = stages[sc] || dyn.stages || 1
    if (!base.art[sc]) return // 不在公开目录里的场：不填
    if (dyn.intro) d.intro[sc] = fill(n, dyn.intro)
    if (dyn.topics) d.topics[sc] = fill(n, dyn.topics)
    if (dyn.goal) d.goal[sc] = { arc: dyn.goal.arc, step: fill(n, dyn.goal.step) }
    const c = dyn.cast || {},
      env = c.env || base.cast[sc].env
    d.cast[sc] = {
      env: {
        label: env.label == null ? '四周' : env.label,
        text: fill(n, Array.isArray(env.text) ? env.text[0] : env.text),
      },
      who: (c.who || []).map((w) => ({ id: w.id, main: w.main, look: fill(n, w.look) })),
    }
    const a = dyn.art || {}
    d.art[sc] = {
      ...clone(base.art[sc]),
      bg: fill(n, a.bg || ''),
      node: fill(n, a.node || ''),
      next: fill(n, a.next || ''),
      threat: a.threat || {},
    }
    const people = Object.keys(dyn.people || {}).filter((k) => base.people[k])
    for (const k of people) d.people[k] = { ...clone(base.people[k]), ...dyn.people[k] }
    const insp = dyn.inspect || {}
    for (const [k, v] of Object.entries(insp.chars || {})) d.inspect.chars[k] = v
    if (insp.scene && insp.scene.stage)
      d.inspect.scenes[sc] = { stages: fill(n, insp.scene.stage), hotspots: insp.scene.hotspots || [] }
    applied = { save: dyn.save, scene: sc, stage: dyn.stage, ver: dyn.ver, people }
  }
  // —— 请求票：带当幕表的接口。进场（open、view）记这是第几次进场请求、目标档与目标场；
  //    场内请求记发出时已进入的是第几场、发给哪个档。目录、地图、跨场只读摘要（peek）不用票
  const SCENE_CALLS = ['open', 'view', 'act', 'resolve', 'stage', 'notice', 'aid']
  const callOf = (path) => {
    const p = String(path)
    return /[?&]peek=1(&|$)/.test(p) ? '' : p.split('?')[0]
  }
  let cancelWait
  B.ticket = (path, body, want) => {
    const name = callOf(path)
    if (!SCENE_CALLS.includes(name)) return null
    const q = /[?&]save=([^&]+)/.exec(String(path)),
      save = body && typeof body.save === 'string' ? body.save : q ? q[1] : null
    if (name !== 'open' && name !== 'view') return { epoch, save }
    cancelWait?.()
    seq += 1 // 进场（读档或另开）：此前发出、还没回来的进场请求全部作废
    return { enter: seq, save, scene: name === 'open' && body ? body.scene : want || null }
  }
  // 界面发场内请求前记下已进入的是第几场，回包后用 left 核对：人已进了别的场，这条回包就不归眼下这一场管
  B.at = () => epoch
  B.left = (at) => at !== epoch
  // 确认、撤回、放弃的请求身份：同一场里已有一条在途，就不再发第二条（连点两次撤回、撤回没回来又点确认，都只算第一条）。
  // 回包后用 mine 核对：人没换场，页面上的卡还是这条请求发出时的那一张，才轮得到它清卡、清忙状态
  B.claim = (actionId) => (resolving && resolving.epoch === epoch ? null : (latest = claimed = { epoch, actionId }))
  B.mine = (rq, card) => !!rq && rq === latest && rq.epoch === epoch && !!card && card.actionId === rq.actionId
  async function send(path, body) {
    // 只有调用 fetch 前才能断定未发送。超时、断线、坏响应都必须回读。
    let sent = false
    try {
      const init = body
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
        : { cache: 'no-store' }
      if (body && W.navigator?.onLine === false) throw new Error('offline')
      const request = W.fetch(`./api/v7/${path}`, { ...init, signal: AbortSignal.timeout(90000) })
      sent = true
      const r = await request
      const j = await r.json()
      if (
        r.status >= 500 ||
        typeof j?.ok !== 'boolean' ||
        (!j.ok && !j.code) ||
        (j.ok && (body || path.startsWith('view?')) && !j.view?.dyn)
      )
        throw new Error('bad response')
      return j
    } catch {
      // lcq-allow: 按发送阶段返回错误码，交给界面核对，不记录原话
      if (!sent) return { ok: false, code: 'NOT_SENT', message: '请求未发送，请检查连接后重试。' }
      return { ok: false, code: 'UNKNOWN', message: '连接中断，尚未核对结果。' }
    }
  }

  // 每个场内请求都在这里核对归属。
  //   · 写请求（行动、确认与撤回、换幕、察看留痕）照常立刻发出，在自己那个档上登记到回来为止，成败都注销；
  //   · 读档进场排在同一个档的写请求之后：发之前等在途的写请求回来；读档往返期间这个档又有写请求发出，
  //     手里这份就是旧快照，不交给界面，等写请求回来后重取。这样旧快照盖不住更新的状态，也遮不掉在途的换幕、行动与落账；
  //   · 等的时候又点了别处进场（票已不是最后一张）：不再发，也不再等。
  B.call = async (path, body, want) => {
    const tk = B.ticket(path, body, want),
      name = callOf(path)
    if (!tk || !tk.save || name === 'open') return B.seen(path, await send(path, body), tk)
    const lane = lanes[tk.save] || (lanes[tk.save] = { n: 0, on: new Set() })
    if (!tk.enter) {
      const rq = name === 'resolve' ? claimed : null,
        p = send(path, body)
      if (rq) {
        claimed = null
        resolving = rq
      }
      lane.n += 1
      lane.on.add(p)
      try {
        return B.seen(path, await p, tk)
      } finally {
        lane.on.delete(p)
        if (rq && resolving === rq) resolving = null
      }
    }
    for (;;) {
      while (lane.on.size && tk.enter === seq) {
        const cancelled = new Promise((done) => {
          cancelWait = done
        })
        await Promise.race([Promise.allSettled([...lane.on]), cancelled])
        if (tk.enter === seq) cancelWait = null
      }
      const n = lane.n,
        j = tk.enter === seq ? await send(path, body) : null
      if (tk.enter !== seq || (!lane.on.size && lane.n === n)) return B.seen(path, j, tk)
    }
  }
  // 地图与场面互切：回地图撤掉当幕动态值（只留这一场「人在哪」的城内落点，地图要用它标位置）；回到场面再把最近放行的那一幕换回来
  B.mode = (m) => {
    mode = m
    if (m !== 'map') {
      if (cur && !applied) apply(cur)
      return
    }
    if (!applied) return
    const sc = applied.scene,
      node = B.data.art[sc].node
    undo()
    B.data.art[sc].node = node
    pinned = sc
  }
  // 界面每拿到一个接口响应都先过这里：混版与迟到的响应不放行，连 view 也不交给界面，免得旧档的画面盖住新场。
  //   · 进场回包：只认最后发出的那一次进场请求，回包的档、场要与票上的目标相符；放行后才算进了这一场。
  //   · 场内回包：发出时已进入的那一场必须还是眼下这一场，票上的档、回包的档与场都要与已进入的相符——
  //     进场还在路上时从旧场发出的请求，新场一放行就作废，不会把新场换回旧场。
  B.seen = (path, j, tk) => {
    if (!SCENE_CALLS.includes(callOf(path))) return j
    const stale = { ok: false, code: 'STALE_RESPONSE', message: '收到一条过期的回应，已忽略' }
    if (!tk) return stale
    if (tk.enter ? tk.enter !== seq : tk.epoch !== epoch || !cur || tk.save !== cur.save) return stale
    const dyn = j && j.view && j.view.dyn
    if (!dyn) return j
    if (dyn.release !== B.release) {
      notice('服务已经更新，请刷新页面后继续。', '刷新', () => W.location.reload())
      return { ok: false, code: 'STALE_RELEASE', message: '服务已经更新，请刷新页面后继续' }
    }
    if (
      tk.enter
        ? (tk.save && dyn.save !== tk.save) || (tk.scene && dyn.scene !== tk.scene)
        : dyn.save !== cur.save || dyn.scene !== cur.scene
    )
      return stale
    if (cur && cur.save === dyn.save && (dyn.ver < cur.ver || dyn.stage < cur.stage)) return stale
    if (tk.enter) epoch += 1
    cur = dyn
    if (mode !== 'map') apply(dyn) // 人在地图上：先记着，回到场面时再换入
    return j
  }

  // —— 启动：先取同版的场目录与地图，再按顺序初始化界面；缺表就停在重试，不让半初始化的壳运行
  const get = async (p) => {
    const j = await send(p)
    if (!j || j.ok !== true) throw new Error(p)
    return j
  }
  B.build = (s, m) => {
    const c = s.catalog
    if (!c || !m || !Array.isArray(m.entries) || s.release !== m.release) throw new Error('mixed')
    B.release = s.release
    B.protocol = s.version?.digest?.protocol
    B.judge = s.judge
    B.allowForceRoll = s.allowForceRoll === true
    B.limits = { inputMax: Number.isInteger(s.limits && s.limits.inputMax) && s.limits.inputMax > 0 ? s.limits.inputMax : 0 } // 输入上限由服务端给；缺了就不在前端拦
    stages = Object.fromEntries(c.sceneKeys.map((k) => [k.id, k.stages]))
    sceneIds = c.sceneKeys.map((k) => k.id)
    const cast = Object.fromEntries(
      Object.entries(c.cast).map(([id, x]) => [
        id,
        { env: { label: '四周', text: [''] }, who: x.who.map((w) => ({ id: w.id, main: w.main, look: [''] })) },
      ]),
    )
    base = { cast: clone(cast), art: clone(c.art), people: clone(c.people) }
    B.data = {
      presets: Object.fromEntries((s.scenes || []).filter(x => x.presets).map(x => [x.id, x.presets])),
      cities: c.cities,
      nations: c.nations,
      displayNation: m.displayNation,
      hideWorldMark: m.hideWorldMark,
      mapEntries: m.entries,
      locationBrief: c.locationBrief,
      decorRoutes: c.decorRoutes,
      city: c.city,
      art: c.art,
      open: c.open,
      extra: c.extra,
      people: c.people,
      factions: c.factions,
      cast,
      exprs: c.exprs,
      threat: c.threat,
      timeOfDay: c.timeOfDay,
      fx: c.fx,
      map: { ...c.map, width: m.width, height: m.height },
      goal: {},
      intro: {},
      topics: {},
      inspect: { ...c.inspect, chars: {}, scenes: {} },
    }
  }
  B.boot = async () => {
    clearNotice()
    try {
      const [s, m] = await Promise.all([get('scenes'), get('map')])
      B.build(s, m)
    } catch {
      // lcq-allow: 启动失败显示重试入口，禁止混版运行
      notice('切片数据没有取到，页面还没有启动。', '重试', () => B.boot())
      return false
    } // 取不到或混版：停在重试
    mount(B)
    return true
  }
  if (!KEYS.manual) B.boot()
  return B
}

// 写请求断线后，以回读结果为准。已结算、换档或换幕时不重放旧草稿。
export function recoverDraft(previous, view, draft) {
  if (view.pending) return ''
  const same = previous?.save === view.save && previous.dyn.ver === view.dyn.ver
  return (same && draft) || view.restore || ''
}
