import { portraitCache } from './portrait.js'
import { createData } from './data.js'
import { createInspect } from './inspect.js'
import { createThreat } from './threat.js'
import { speechPosition } from './speechSyntax.mjs'
import { bindInput, selectionOf } from './input.js'
import { NEW_KEY as KEY, recoverDraft } from './api.js'

export function createShell(window, boot) {
  const { document, Image, EventSource, location } = window
  const D = createData(boot.data)
  const I = createInspect(D, boot.data)
  const T = createThreat(boot.data)
  const { JK, NATIONS, CITY, ART, OPEN, EXTRA, INTRO, PEOPLE, FACTIONS, CAST, TOPICS } = D
  const showNow = (v, react) => T.showFor(v, ART[v.scene], react) // 画面上此刻该用的危机态、全身立绘键、背景键与神情（见 threat.js）
  const HERO = 'cheng_zongyang'
  const $ = (id) => document.getElementById(id)
  const esc = (t) =>
    String(t == null ? '' : t).replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
    )
  const clean = (t) =>
    String(t == null ? '' : t)
      .replace(/〔[^〕]*〕/g, '')
      .replace(/（实验数据）/g, '')
      .trim()
  const you = (t) => clean(t).replace(/程宗扬|他/g, '你')
  const clamp = (x, a, b) => Math.min(b, Math.max(a, x))
  const NUM = '一二三四五六七八九十'
  const REDUCED = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const store = boot.loadStore(KEY)
  store.saves = store.saves || {}
  store.judge = store.judge || 'local'
  if (Object.hasOwn(store, 'alwaysCard')) {
    delete store.alwaysCard
    boot.saveStore(KEY, store)
  }
  const save = () => boot.saveStore(KEY, store)

  const PREFER = boot.data.map.prefer
  const SKIP = boot.data.hideWorldMark // 不单独画点的地点由服务端给
  const TYPE_CLS = boot.data.map.typeClass
  const TYPE_NAME = boot.data.map.typeName
  const SIL = `<svg class="un-sil" viewBox="0 0 240 460" preserveAspectRatio="xMinYMax meet"><defs><linearGradient id="un-sil-g-m" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#18224a"/><stop offset="1" stop-color="#070a18"/></linearGradient></defs><g fill="url(#un-sil-g-m)"><ellipse cx="120" cy="16" rx="12" ry="11"/><rect x="98" y="14" width="44" height="5" rx="2.5"/><ellipse cx="120" cy="60" rx="28" ry="34"/><rect x="108" y="86" width="24" height="24"/><path d="M120 102 C92 104 66 112 50 132 C34 156 26 210 20 270 C10 300 2 340 0 380 V460 H240 V380 C238 340 230 300 220 270 C214 210 206 156 190 132 C174 112 148 104 120 102Z"/></g></svg>`
  const ORN = `<i class="un-orn-c tl"></i><i class="un-orn-c tr"></i><i class="un-orn-c bl"></i><i class="un-orn-c br"></i><i class="un-orn-m mt"></i><i class="un-orn-m mb"></i>`

  const st = {
    mode: 'map',
    layer: 'world',
    city: null,
    nation: null,
    sel: null,
    csel: null,
    locs: [],
    judgeInfo: boot.judge,
    syncing: false,
    sceneId: null,
    view: null,
    busy: '',
    card: null,
    reading: '',
    lastInput: '',
    draft: '',
    selection: null,
    banner: '',
    bannerFloor: false,
    stream: null,
    es: null,
    picks: {},
    verb: null,
    talkTo: null,
    look: null,
    page: 0,
    eventCg: null,
    advArm: false,
    flowKey: '',
    modal: null,
    more: false,
    others: {},
    heroSel: HERO,
    relSel: null,
    questTab: 'note',
  }

  const api = boot.call
  const needsSync = (r) =>
    ['UNKNOWN', 'BUSY', 'SERVER_ERROR', 'PENDING_CARD', 'STALE_STAGE', 'STALE_RELEASE'].includes(r.code)
  async function reconcile(draft = '') {
    st.busy = '正在核对存档，请稍候…'
    st.syncing = true
    st.draft = draft
    render()
    await enter(st.sceneId)
  }
  let toastTimer = 0
  function toast(text) {
    const el = $('toast')
    el.textContent = text
    el.hidden = false
    window.clearTimeout(toastTimer)
    toastTimer = window.setTimeout(() => {
      el.hidden = true
    }, 2400)
  }
  const locById = (id) => st.locs.find((l) => l.id === id) || null
  const hereLoc = () =>
    st.view && ART[st.view.scene] ? ART[st.view.scene].loc : store.last && ART[store.last] ? ART[store.last].loc : JK
  const hereNode = () =>
    st.view && ART[st.view.scene]
      ? ART[st.view.scene].node[Math.min(st.view.stage.index, ART[st.view.scene].node.length - 1)]
      : ''
  const sceneName = (id) => (ART[id] ? ART[id].name : id)
  const nationOf = (l) =>
    NATIONS.find((n) => n.id === D.NATION_FIX[l.id]) || NATIONS.find((n) => n.country.includes(l.country)) || null
  const avatar = (pid, cls) => {
    const p = PEOPLE[pid] || {}
    return p.art
      ? `<i class="sl-av ${cls || ''}" style="background:url('${p.art}') ${p.crop} no-repeat"></i>`
      : `<i class="sl-av txt ${cls || ''}">${esc((p.name || '？').slice(-1))}</i>`
  }

  const PHONE = window.matchMedia
    ? window.matchMedia('(orientation: portrait) and (max-width: 820px)')
    : { matches: false }
  let fitK = 1
  function fitShell() {
    const on = !PHONE.matches,
      root = document.documentElement
    fitK = on ? I.fitScale(window.innerWidth, window.innerHeight).k : 1
    root.classList.toggle('sl-fixed', on)
    root.style.setProperty('--sl-fit', String(fitK))
  }
  fitShell()
  window.addEventListener('resize', fitShell)

  const MAP_W = boot.data.map.width,
    MAP_H = boot.data.map.height,
    MAX_S = boot.data.map.maxScale
  const mp = { s: 1, x: 0, y: 0, fit: 1, ready: false, tier: '', anim: 0 }
  function applyMap() {
    const vp = $('map-vp'),
      w = vp.clientWidth,
      h = vp.clientHeight
    if (!w || !h) return
    mp.fit = Math.min(w / MAP_W, h / MAP_H)
    if (!mp.ready) {
      mp.s = mp.fit
      mp.ready = true
    }
    mp.s = clamp(mp.s, mp.fit, MAX_S)
    const mw = MAP_W * mp.s,
      mh = MAP_H * mp.s
    mp.x = mw <= w ? (w - mw) / 2 : clamp(mp.x, w / 2 - mw, w / 2)
    mp.y = mh <= h ? (h - mh) / 2 : clamp(mp.y, h / 2 - mh, h / 2)
    const inner = $('map-inner')
    inner.style.transform = `translate(${mp.x}px, ${mp.y}px) scale(${mp.s})`
    inner.style.setProperty('--inv', String(1 / mp.s))
    const tier = mp.s >= mp.fit * 1.45 ? 'detail' : 'world'
    if (tier !== mp.tier) {
      mp.tier = tier
      vp.dataset.tier = tier
      renderLegend()
      if (tier === 'world' && !mp.anim) {
        st.sel = null
        markSel()
        renderMapBox()
      }
    }
    layoutLabels()
  }
  function flyTo(s, x, y) {
    // 平滑挪过去；系统开了「减少动态效果」就直接到位
    window.cancelAnimationFrame(mp.anim)
    mp.anim = 0
    if (REDUCED) {
      mp.s = s
      mp.x = x
      mp.y = y
      applyMap()
      return
    }
    const s0 = mp.s,
      x0 = mp.x,
      y0 = mp.y,
      t0 = performance.now(),
      dur = 620
    const step = (now) => {
      const k = Math.min(1, (now - t0) / dur),
        e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2
      mp.s = s0 + (s - s0) * e
      mp.x = x0 + (x - x0) * e
      mp.y = y0 + (y - y0) * e
      mp.anim = k < 1 ? window.requestAnimationFrame(step) : 0
      applyMap()
    }
    mp.anim = window.requestAnimationFrame(step)
  }
  function flyPoint(px, py, s, tight) {
    const vp = $('map-vp'),
      w = vp.clientWidth,
      h = vp.clientHeight
    s = clamp(s, mp.fit, MAX_S)
    let x = w / 2 - px * s,
      y = h / 2 - py * s
    if (tight) {
      const mw = MAP_W * s,
        mh = MAP_H * s
      x = mw <= w ? (w - mw) / 2 : clamp(x, w - mw, 0)
      y = mh <= h ? (h - mh) / 2 : clamp(y, h - mh, 0)
    }
    flyTo(s, x, y)
  }
  function flyBox(b) {
    const vp = $('map-vp'),
      s = clamp(Math.min(vp.clientWidth / (b[2] - b[0]), vp.clientHeight / (b[3] - b[1])) * 0.96, mp.fit * 1.5, MAX_S)
    flyPoint((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, s, true)
  }
  function zoomAt(cx, cy, factor) {
    window.cancelAnimationFrame(mp.anim)
    mp.anim = 0
    const s0 = mp.s,
      s1 = clamp(s0 * factor, mp.fit, MAX_S)
    mp.x = cx - (cx - mp.x) * (s1 / s0)
    mp.y = cy - (cy - mp.y) * (s1 / s0)
    mp.s = s1
    applyMap()
  }
  function bindMap() {
    const vp = $('map-vp')
    let drag = null
    vp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      const mk = e.target.closest('.sl-mk'),
        nt = e.target.closest('.sl-nt')
      drag = {
        x: e.clientX,
        y: e.clientY,
        ox: mp.x,
        oy: mp.y,
        moved: false,
        loc: mk ? mk.dataset.loc : null,
        nation: nt ? nt.dataset.nation : null,
      }
    })
    window.addEventListener('pointermove', (e) => {
      if (!drag) return
      const dx = (e.clientX - drag.x) / fitK,
        dy = (e.clientY - drag.y) / fitK
      if (!drag.moved && Math.hypot(dx, dy) < 5) return
      window.cancelAnimationFrame(mp.anim)
      mp.anim = 0
      drag.moved = true
      vp.classList.add('drag')
      mp.x = drag.ox + dx
      mp.y = drag.oy + dy
      applyMap()
    })
    window.addEventListener('pointerup', () => {
      if (!drag) return
      const d = drag
      drag = null
      vp.classList.remove('drag')
      if (d.moved) return
      if (d.nation) selectNation(d.nation)
      else if (d.loc) selectLoc(d.loc)
      else if (st.sel) selectLoc(null)
    })
    vp.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault()
        const r = vp.getBoundingClientRect()
        zoomAt((e.clientX - r.left) / fitK, (e.clientY - r.top) / fitK, e.deltaY < 0 ? 1.15 : 1 / 1.15)
      },
      { passive: false },
    )
    vp.addEventListener('dblclick', (e) => {
      if (e.target.closest('.sl-mk, .sl-nt')) return
      const r = vp.getBoundingClientRect()
      zoomAt((e.clientX - r.left) / fitK, (e.clientY - r.top) / fitK, 1.5)
    })
    window.addEventListener('resize', () => {
      if (st.mode === 'map') applyMap()
    })
  }
  function loadLocs() {
    const entries = boot.data.mapEntries
    const groups = new Map()
    for (const e of entries) {
      const d = e.definition || {},
        c = d.coordinates || {}
      if (typeof c.x !== 'number' || typeof c.y !== 'number' || SKIP.includes(d.id)) continue
      const k = `${c.x},${c.y}`
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k).push({
        id: d.id,
        name: d.name,
        type: d.type || '',
        country: d.country || '',
        desc: d.description || '',
        x: c.x,
        y: c.y,
      })
    }
    st.locs = [...groups.values()].map((g) => {
      const main = g.find((l) => OPEN[l.id]) || g.find((l) => PREFER.includes(l.name)) || g[0]
      return { ...main, px: (main.x / 10000) * MAP_W, py: (main.y / 10000) * MAP_H, w: 0 }
    })
    for (const l of st.locs) l.nation = (nationOf(l) || {}).id || ''
    buildMarks()
  }
  function briefOf(l) {
    if (D.BRIEF[l.id]) return D.BRIEF[l.id]
    const seen = new Set(),
      out = []
    for (const s of String(l.desc || '')
      .replace(/（[^）]*）/g, '')
      .split(/[。！？\s]+/)
      .map((x) => x.trim())
      .filter(Boolean)) {
      const key = s.slice(0, 4)
      if (seen.has(key)) continue
      if (out.length && out.join('。').length + s.length > 64) break
      seen.add(key)
      out.push(s)
      if (out.length >= 2) break
    }
    let t = out.join('。')
    if (t.length > 76) t = t.slice(0, t.lastIndexOf('，', 76) > 20 ? t.lastIndexOf('，', 76) : 76)
    return t ? `${t}。` : '这里暂时没有更多记载。'
  }
  function buildMarks() {
    $('map-routes').innerHTML =
      `<svg viewBox="0 0 ${MAP_W} ${MAP_H}" aria-hidden="true">${D.ROUTES.map((d) => `<path d="${d}"/>`).join('')}</svg>` +
      D.ROUTES.map((d, i) =>
        [0, 1, 2]
          .map(
            (j) =>
              `<i class="sl-cv c${j}" style="offset-path:path('${d}');animation-duration:${70 + i * 14}s;animation-delay:${-(i * 17) - j * 1.3}s"></i>`,
          )
          .join(''),
      ).join('') +
      [0, 1, 2]
        .map(
          (i) =>
            `<span class="sl-bird b${i}" aria-hidden="true"><svg viewBox="0 0 60 30"><path d="M2 14 Q10 2 18 12 Q26 2 34 14"/><path d="M30 24 Q36 15 42 23 Q48 15 54 24"/><path d="M40 8 Q45 1 50 7 Q55 1 60 8"/></svg></span>`,
        )
        .join('')
    $('map-marks').innerHTML =
      NATIONS.map((n) => {
        const open = st.locs.some((l) => l.nation === n.id && OPEN[l.id])
        return `<button type="button" class="sl-nt${open ? ' open' : ''}" data-nation="${n.id}" data-testid="map-nation" style="left:${n.tag[0]}px;top:${n.tag[1]}px" title="${esc(n.name)}：点开看这一国的城池与地标"><b>${esc(n.name)}</b>${open ? `<em>◆</em>` : ''}</button>`
      }).join('') +
      st.locs
        .map(
          (l, i) =>
            `<button type="button" class="sl-mk ${TYPE_CLS[l.type] || 'town'}${OPEN[l.id] ? ' open' : ''}" data-loc="${esc(l.id)}" data-i="${i}" data-testid="map-node" data-open="${OPEN[l.id] ? 1 : 0}" style="left:${l.px}px;top:${l.py}px" title="${esc(l.name)}"><i class="dot"></i><span class="nm">${esc(l.name)}</span></button>`,
        )
        .join('') +
      `<i class="sl-me" id="map-me"><b>你在此</b></i>`
    st.mkEls = [...document.querySelectorAll('#map-marks .sl-mk')]
    renderNationIndex()
    placeMe()
    markSel()
    applyMap()
  }
  function placeMe() {
    const me = $('map-me'),
      h = locById(hereLoc())
    if (me && h) {
      me.style.left = `${h.px}px`
      me.style.top = `${h.py}px`
    }
  }
  function markSel() {
    ;(st.mkEls || []).forEach((m) => m.classList.toggle('sel', m.dataset.loc === st.sel))
    document
      .querySelectorAll('.sl-nt, .sl-nidx [data-nation]')
      .forEach((b) => b.classList.toggle('on', b.dataset.nation === st.nation))
  }
  function layoutLabels() {
    if (mp.tier !== 'detail' || !st.mkEls || !st.mkEls.length) return
    const s = mp.s,
      here = hereLoc(),
      dots = [],
      boxes = []
    const rank = (l) => (l.id === st.sel ? 0 : l.id === here ? 1 : OPEN[l.id] ? 2 : PREFER.includes(l.name) ? 3 : 4)
    const order = st.locs.map((l, i) => i).sort((a, b) => rank(st.locs[a]) - rank(st.locs[b]) || a - b)
    const hit = (r, q) => r[0] < q[0] + q[2] && q[0] < r[0] + r[2] && r[1] < q[1] + q[3] && q[1] < r[1] + r[3]
    const shown = []
    for (const i of order) {
      const l = st.locs[i],
        el = st.mkEls[i],
        cx = l.px * s,
        cy = l.py * s
      const tuck = dots.some((d) => Math.hypot(d[0] - cx, d[1] - cy) < 17)
      el.classList.toggle('tuck', tuck)
      if (!tuck) {
        dots.push([cx, cy])
        shown.push(i)
      }
    }
    const dotRects = dots.map((d) => [d[0] - 8, d[1] - 8, 16, 16])
    for (const i of shown) {
      const l = st.locs[i],
        el = st.mkEls[i],
        cx = l.px * s,
        cy = l.py * s
      if (!l.w) l.w = el.lastElementChild.offsetWidth || l.name.length * 13 + 14
      const w = l.w,
        cand = {
          r: [cx + 11, cy - 10, w, 20],
          l: [cx - 11 - w, cy - 10, w, 20],
          t: [cx - w / 2, cy - 32, w, 20],
          tr: [cx + 7, cy - 29, w, 20],
          tl: [cx - 7 - w, cy - 29, w, 20],
        }
      let pos = ''
      for (const k of ['r', 'l', 't', 'tr', 'tl']) {
        const r = cand[k]
        if (
          !boxes.some((b) => hit(r, b)) &&
          !dotRects.some((d) => hit(r, d) && !(Math.abs(d[0] + 8 - cx) < 1 && Math.abs(d[1] + 8 - cy) < 1))
        ) {
          pos = k
          break
        }
      }
      if (!pos && l.id === st.sel) pos = 'r'
      if (pos) boxes.push(cand[pos])
      if (el.dataset.pos !== pos) el.dataset.pos = pos
    }
  }
  function renderNationIndex() {
    const here = locById(hereLoc())
    $('nation-index').innerHTML =
      `<h5>六朝诸国</h5>` +
      NATIONS.map((n) => {
        const list = st.locs.filter((l) => l.nation === n.id),
          open = list.some((l) => OPEN[l.id])
        return `<button type="button" data-nation="${n.id}" class="${st.nation === n.id ? 'on' : ''}"><b>${esc(n.name)}</b><small>${n.cap ? `${esc(n.cap)} · ` : ''}${list.length} 处</small>${open ? `<em title="有可进入的剧情">◆</em>` : ''}${here && here.nation === n.id ? `<i title="你在这里"></i>` : ''}</button>`
      }).join('')
    $('nation-index')
      .querySelectorAll('[data-nation]')
      .forEach((b) => {
        b.onclick = () => selectNation(b.dataset.nation)
      })
  }
  function legendOpen() {
    return store.legend == null ? mp.tier !== 'detail' : !!store.legend
  }
  function renderLegend() {
    const el = $('map-legend')
    if (!el) return
    const open = legendOpen()
    el.classList.toggle('collapsed', !open)
    el.innerHTML =
      `<button type="button" class="sl-lg-h" id="legend-toggle" data-testid="legend-toggle" aria-expanded="${open}"><span>图例</span><i>${open ? '收' : '展'}</i></button>` +
      (open
        ? `<div class="sl-lg-items"><div><i class="g open"></i>可进入的剧情</div><div><i class="g town"></i>城池村镇</div><div><i class="g blessed"></i>秘境洞府</div><div><i class="g danger"></i>凶险之地</div><div><i class="g special"></i>地标遗迹</div><div><i class="g me"></i>你的位置</div></div>`
        : '')
    $('legend-toggle').onclick = () => {
      store.legend = !legendOpen()
      save()
      renderLegend()
      renderCmd()
    }
  }
  function selectNation(id) {
    const n = NATIONS.find((x) => x.id === id)
    if (!n) return
    st.nation = id
    st.sel = null
    markSel()
    renderMapBox()
    flyBox(n.box)
  }
  function selectLoc(id) {
    st.sel = id || null
    const l = st.sel && locById(st.sel)
    if (l && l.nation) st.nation = l.nation
    markSel()
    layoutLabels()
    renderMapBox()
  }
  function worldView() {
    st.nation = null
    st.sel = null
    markSel()
    renderMapBox()
    const vp = $('map-vp')
    flyTo(mp.fit, (vp.clientWidth - MAP_W * mp.fit) / 2, (vp.clientHeight - MAP_H * mp.fit) / 2)
  }
  function locate() {
    if (st.layer === 'city') {
      st.csel = hereNode() || null
      renderCity()
      renderMapBox()
      const me = document.querySelector('.sl-cn.here')
      if (me) {
        me.classList.remove('ping')
        void me.offsetWidth
        me.classList.add('ping')
      } else toast('你眼下不在这座城的哪一处')
      return
    }
    const h = locById(hereLoc())
    if (!h) return
    st.sel = h.id
    st.nation = h.nation || st.nation
    markSel()
    renderMapBox()
    flyPoint(h.px, h.py, Math.max(mp.s, mp.fit * 2.6))
    const me = $('map-me')
    me.classList.remove('ping')
    void me.offsetWidth
    me.classList.add('ping')
  }

  function openCity(id) {
    if (!CITY[id]) {
      toast('这座城的城内图还没有画')
      return
    }
    st.layer = 'city'
    st.city = id
    st.csel = ART[st.sceneId] && ART[st.sceneId].loc === id ? hereNode() || null : null
    st.modal = null
    setMode('map')
  }
  function openWorld() {
    st.layer = 'world'
    setMode('map')
  }
  function renderCity() {
    const c = CITY[st.city],
      el = $('city-vp')
    if (!c) {
      el.innerHTML = ''
      return
    }
    const here = st.view && ART[st.view.scene] && ART[st.view.scene].loc === st.city ? hereNode() : ''
    const [wx, wy, ww, wh] = c.wall
    const hill = (h) =>
      Array.from({ length: h.n }, (_, i) => {
        const x = h.x + i * 150 + (i % 2) * 30,
          y = h.y + (i % 2) * 14
        return `<path class="hill" d="M${x} ${y + 34} L${x + 38} ${y - 8} L${x + 62} ${y + 14} L${x + 84} ${y - 2} L${x + 122} ${y + 34}"/>`
      }).join('') + (h.label ? `<text class="geo" x="${h.lx}" y="${h.ly}">${h.label}</text>` : '')
    const svg = `<svg viewBox="0 0 1200 600" preserveAspectRatio="none" aria-hidden="true">
      <defs><pattern id="sl-ward" width="44" height="44" patternUnits="userSpaceOnUse"><path d="M44 0H0V44" fill="none" stroke="#a88a4e" stroke-opacity=".13"/></pattern></defs>
      ${(c.waters || []).map((w) => `<path class="water${w.wide ? ' wide' : ''}" d="${w.d}"/><text class="geo w" x="${w.lx}" y="${w.ly}">${w.label}</text>`).join('')}
      ${(c.lakes || []).map((k) => `<ellipse class="lake" cx="${k.cx}" cy="${k.cy}" rx="${k.rx}" ry="${k.ry}"/>`).join('')}
      ${(c.hills || []).map(hill).join('')}
      <rect class="ward" x="${wx}" y="${wy}" width="${ww}" height="${wh}" rx="8" fill="url(#sl-ward)"/>
      <rect class="wall" x="${wx}" y="${wy}" width="${ww}" height="${wh}" rx="8"/><rect class="wall in" x="${wx + 7}" y="${wy + 7}" width="${ww - 14}" height="${wh - 14}" rx="4"/>
      ${(c.blocks || []).map((b) => `<rect class="block" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}"/>`).join('')}
      ${(c.roads || []).map((r) => `<path class="road" d="${r[0]}"/>`).join('')}
      ${c.roadLabel ? `<text class="geo r" x="${c.roadLabel.x}" y="${c.roadLabel.y}">${c.roadLabel.text}</text>` : ''}
      <g class="north" transform="translate(1130 70)"><path d="M0 -34 L9 6 L0 0 L-9 6Z"/><text x="0" y="30">北</text></g>
    </svg>`
    el.innerHTML =
      `<div class="sl-city" data-testid="city-map" data-city="${esc(c.name)}">${svg}` +
      c.nodes
        .map((n) => {
          const open = (n.scenes || []).length > 0
          return `<button type="button" class="sl-cn ${n.kind}${open ? ' open' : ''}${n.id === here ? ' here' : ''}${n.id === st.csel ? ' sel' : ''}" data-node="${n.id}" data-testid="city-node" style="left:${n.x / 12}%;top:${n.y / 6}%"><i class="d"></i><span class="nm">${esc(n.name)}</span>${open ? `<em class="q">◆</em>` : ''}${n.id === here ? `<b class="me">你在此</b>` : ''}</button>`
        })
        .join('') +
      `</div><button type="button" class="pq sm on sl-city-back" id="city-back" data-testid="city-to-world">切回六朝大地图</button><div class="sl-city-cap">${esc(c.title)} · 示意</div>`
    el.querySelectorAll('[data-node]').forEach((b) => {
      b.onclick = () => {
        st.csel = st.csel === b.dataset.node ? null : b.dataset.node
        renderCity()
        renderMapBox()
      }
    })
    $('city-back').onclick = openWorld
  }

  function presetSelector(sid, id) {
    const choices = boot.data.presets?.[sid]
    if (!choices) return ''
    return `<label class="sl-preset">起始情分<select data-testid="${id}" id="${id}">
      ${choices.map(p => `<option value="${esc(p.band)}" ${p.band === 'neutral' ? 'selected' : ''}>${esc(p.label)}</option>`).join('')}
    </select></label>`
  }
  function renderMapBox() {
    const box = $('map-box')
    const back = st.view
      ? `<button type="button" class="pq" id="map-back" data-testid="ui-new-panel-close">回到剧情</button>`
      : ''
    const entry = (sid) => (store.saves[sid] ? '' : presetSelector(sid, 'start-band')) +
      `<button type="button" class="pq on" data-enter="${esc(sid)}" data-testid="ui-new-map-act">${esc(sceneName(sid))}${store.saves[sid] ? `<small>接着走</small>` : ''}</button>`
    let who = '',
      head = '',
      text = '',
      extra = '',
      acts = ''
    if (st.layer === 'city') {
      const c = CITY[st.city] || { nodes: [], name: '' },
        n = c.nodes.find((x) => x.id === st.csel),
        hn = c.nodes.find((x) => x.id === hereNode() && st.view && ART[st.view.scene].loc === st.city)
      if (n) {
        who = n.name
        head = [c.name + '城内', n === hn ? '你在这里' : '', (n.scenes || []).length ? '有可进入的剧情' : '']
          .filter(Boolean)
          .join('　')
        text = n.brief
        acts = (n.scenes || []).map(entry).join('')
      } else {
        who = c.title
        head = hn ? `你在：${hn.name}` : '城内示意图'
        text = '点图上的地方看说明；带 ◆ 的地方眼下有剧情可以进入。'
        extra = '想去别的城，先切回六朝大地图。'
      }
    } else {
      const l = st.sel && locById(st.sel),
        n = !l && st.nation && NATIONS.find((x) => x.id === st.nation)
      if (l) {
        const open = OPEN[l.id] || null
        who = l.name
        head = [
          TYPE_NAME[l.type] || l.type || '地点',
          (NATIONS.find((x) => x.id === l.nation) || {}).name || l.country,
          open ? '有可进入的剧情' : '试玩版暂未开放',
        ]
          .filter(Boolean)
          .join('　')
        text = briefOf(l)
        acts =
          (open || []).map(entry).join('') +
          (CITY[l.id]
            ? `<button type="button" class="pq" id="map-city" data-testid="map-enter-city">进城看看</button>`
            : '')
      } else if (n) {
        const list = st.locs.filter((x) => x.nation === n.id),
          open = list.filter((x) => OPEN[x.id])
        who = n.name
        head = `图上记有 ${list.length} 处地点`
        text = n.brief
        extra = open.length
          ? `眼下可进入剧情的城：${open.map((x) => x.name).join('、')}。`
          : '这一国在试玩版里暂未开放，可以先看看图。'
        acts = open
          .map(
            (x) =>
              `<button type="button" class="pq on" data-goloc="${esc(x.id)}" data-testid="map-goto-city">看${esc(x.name)}</button>`,
          )
          .join('')
      } else {
        const h = locById(hereLoc()),
          hn = h && NATIONS.find((x) => x.id === h.nation)
        who = '六朝'
        head = `你在：${h ? `${hn ? hn.name : h.country} · ${h.name}` : '晋 · 建康'}`
        text = '点图上的国名，展开那一国的城池与地标。带 ◆ 的国里，眼下有剧情可以进入。'
        extra = '拖动可移图，滚轮可缩放。'
      }
    }
    box.innerHTML = `<div class="un-who">${esc(who)}</div><div class="sl-mbox"><div class="sl-mbox-t" data-testid="map-box-text"><small class="un-map-head" data-testid="ui-new-map-head">${esc(head)}</small><p data-testid="ui-new-map-body">${esc(text)}</p>${extra ? `<small>${esc(extra)}</small>` : ''}</div><div class="sl-mbox-b">${acts}${back}</div></div>`
    box.querySelectorAll('[data-enter]').forEach((b) => {
      b.onclick = () => enter(b.dataset.enter, false, $('start-band')?.value)
    })
    box.querySelectorAll('[data-goloc]').forEach((b) => {
      b.onclick = () => {
        const l = locById(b.dataset.goloc)
        selectLoc(l.id)
        flyPoint(l.px, l.py, Math.max(mp.s, mp.fit * 2.6), true)
      }
    })
    const mc = $('map-city')
    if (mc) mc.onclick = () => openCity(st.sel)
    const bk = $('map-back')
    if (bk) bk.onclick = () => setMode('scene')
  }

  function setMode(mode) {
    boot.mode(mode)
    st.mode = mode
    st.more = false
    inspHoverClear()
    const city = st.layer === 'city'
    $('shell').classList.toggle('sl-mapmode', mode === 'map')
    $('map-panel').hidden = mode !== 'map'
    $('map-box').hidden = mode !== 'map'
    $('scene-view').hidden = mode !== 'scene'
    if (mode === 'map') {
      $('map-world').hidden = city
      $('city-vp').hidden = !city
      $('map-ttl').textContent = city ? (CITY[st.city] || {}).title || '城内' : '六朝大地图'
      if (city) renderCity()
      else {
        placeMe()
        renderNationIndex()
        markSel()
        window.requestAnimationFrame(applyMap)
      }
      renderMapBox()
    }
    render()
  }
  async function enter(sceneId, fresh, band) {
    if (st.busy && !st.syncing) return
    let v = null
    if (!fresh && store.saves[sceneId]) {
      const r = await api(`view?save=${store.saves[sceneId]}`, undefined, sceneId)
      if (r.ok) v = r.view
      else if (r.code === 'STALE_RESPONSE') return
      else if (st.syncing || !boot.reopen(sceneId, r, store)) {
        if (st.syncing) {
          st.busy = '尚未核对存档，请重新同步。'
          render()
        }
        toast('这一场的存档暂时读不到，没有另开新档。请再试一次。')
        return
      }
    }
    if (!v) {
      const r = await api('open', { scene: sceneId, band })
      if (!r.ok) {
        toast(r.message || '开场失败')
        return
      }
      v = r.view
      store.saves[sceneId] = r.save
    }
    if (st.es) {
      st.es.close()
      st.es = null
    }
    const previous = st.syncing ? st.view : null
    const draft = recoverDraft(previous, v, st.draft)
    if (!previous || previous.save !== v.save || previous.dyn.ver !== v.dyn.ver || (!v.pending && draft !== st.selection?.text))
      st.selection = null
    store.last = sceneId
    save()
    if (fresh) for (const k of Object.keys(inspSeen)) if (k.startsWith(`${sceneId}|`)) delete inspSeen[k] // 重开这一场：察看计数从头来
    Object.assign(st, {
      sceneId,
      view: v,
      card: v.pending || null,
      picks: {},
      reading: '',
      busy: '',
      banner: '',
      bannerFloor: false,
      stream: null,
      syncing: false,
      draft,
      lastInput: '',
      verb: draft ? 'act' : null,
      talkTo: null, targetPicked: false,
      look: null,
      page: 0,
      advArm: false,
      modal: null,
    })
    delete st.others[sceneId]
    beginIntro(v)
    const story = lastOf(v, 'story')?.it
    if (story && !story.text && story.stage === v.stage.index) startStream(story.actionId)
    setMode('scene')
    if (draft) refocus()
  }

  const lastOf = (v, t) => {
    for (let i = v.feed.length - 1; i >= 0; i--) if (v.feed[i].t === t) return { it: v.feed[i], i }
    return null
  }
  function introPages(v, it, stage) {
    const d = (INTRO[v.scene] || [])[stage],
      lines = (it.lines || []).map(clean).filter(Boolean),
      pages = []
    const arrival = v.window?.arrival
    if (arrival) {
      const other = lines.slice(arrival.results.length + arrival.details.length)
      if (other.length) pages.push({ k: '其间', text: other.join('\n') })
      for (const text of arrival.story) pages.push({ k: '其间', text })
    } else if (lines.length) pages.push({ k: '其间', text: lines.map((l) => `◆ ${l}`).join('\n') })
    if (!d) {
      pages.push({ k: '现场', text: clean(it.text) })
      return pages
    }
    if (d.recap) pages.push({ k: '前情提要', text: d.recap })
    pages.push({ k: '现场', text: d.scene })
    pages.push({ k: '眼下', text: d.now })
    return pages
  }
  function current(v) {
    // 字框里放的：察看到的 ＞ 最近这一手的正文 ＞ 开场／换幕的几页
    if (st.look) return { who: st.look.title, text: st.look.text, look: true }
    const it = v.feed[v.feed.length - 1]
    if (!it) return { who: '', text: '' }
    if (it.t === 'story') {
      const live = st.stream && st.stream.actionId === it.actionId
      return {
        who: '',
        text: live ? st.stream.text : it.text,
        story: true,
        live: live && !st.stream.done,
        actionId: it.actionId,
      }
    }
    if (it.t === 'scene' || it.t === 'stage') {
      const pages = introPages(v, it, v.stage.index)
      st.page = clamp(st.page, 0, pages.length - 1)
      return {
        who: pages[st.page].k,
        text: pages[st.page].text,
        intro: true,
        pages,
        page: st.page,
        last: st.page === pages.length - 1,
      }
    }
    if (it.t === 'result') return { who: '', text: (it.lines || []).map((l) => `◆ ${clean(l)}`).join('\n') }
    return { who: '', text: clean(it.text || '') }
  }
  function latestResult(v) {
    // 最近一手的结算（它后面最多只跟着这一手的正文）
    const r = lastOf(v, 'result')
    return r && r.i >= v.feed.length - 2 ? r.it : null
  }
  const TIER = { great: '大成功', success: '成功', fail: '失败', crit_fail: '大失败' }
  const FLOW_MAX = 8
  function rounds(v) {
    let from = 0
    for (let i = v.feed.length - 1; i >= 0; i--)
      if (v.feed[i].t === 'scene' || v.feed[i].t === 'stage') {
        from = i + 1
        break
      }
    const out = []
    let cur = null
    const fresh = () => {
      cur = { you: '', res: null, story: null }
      out.push(cur)
    }
    for (const it of v.feed.slice(from)) {
      if (it.t === 'you') {
        fresh()
        cur.you = it.text
      } else if (it.t === 'result') {
        if (!cur || cur.res || cur.story) fresh()
        cur.res = it
      } else if (it.t === 'story') {
        if (!cur || cur.story) fresh()
        cur.story = it
      }
    }
    return out
  }
  const tipHtml = (l) =>
    `<span class="sl-tip${/好感 -|^危险|已到下限/.test(l) ? ' down' : ''}${/好感已到(上|下)限/.test(l) ? ' bound' : ''}" data-testid="flow-tip">${esc(l)}</span>`
  // 只认服务端随对应结果或错误送来的标记，不能从失败档或模型文案推断。
  const floorNote = (active) => active === true
    ? '<small class="sl-safety-floor" data-testid="safety-floor">安全底线介入</small>'
    : ''
  function flowHtml(v) {
    const all = rounds(v),
      rs = all.slice(-FLOW_MAX),
      wait = !!(st.busy || st.card)
    if (!rs.length && !wait) return ''
    const one = (r, now) => {
      const live = !!(r.story && st.stream && st.stream.actionId === r.story.actionId)
      const text = r.story ? (live ? st.stream.text : r.story.text) : ''
      const roll = r.res && r.res.roll,
        lines = r.res ? (r.res.lines || []).map(clean).filter(Boolean) : [],
        notes = r.res ? (r.res.notes || []).map(clean).filter(Boolean) : []
      const tips = r.res ? (r.res.tips || []).map(clean).filter(Boolean) : [] // 好感升降、新得盟友筹码：单独做成醒目的小标签
      const state = !r.res
        ? ''
        : roll || lines.length || notes.length || tips.length
          ? `<div class="sl-rd-st" data-testid="flow-state">${roll ? `<b class="tier-${esc(roll.tier)}">${esc(TIER[roll.tier] || roll.label)}</b><span class="sl-rd-dice" data-testid="flow-dice">${esc(D.rollDetail(roll))}</span>` : ''}${tips.map(tipHtml).join('')}${lines.map((l) => `<span>◆ ${esc(l)}</span>`).join('')}${notes.map((l) => `<span class="nt">（只有你知道）${esc(l)}</span>`).join('')}</div>`
          : `<div class="sl-rd-st none" data-testid="flow-state"><span>只是言语往来，局面未变。</span></div>`
      return `<div class="sl-rd${now ? ' now' : ''}" data-testid="flow-round">${r.you ? `<div class="sl-rd-you"><i>你</i><span>${esc(r.you)}</span></div>` : ''}<div class="sl-rd-tx"${live ? ` id="v7-live"` : ''}>${esc(text)}${live && !st.stream.done ? `<span class="sl-caret"></span>` : ''}</div>${state}${floorNote(r.res?.safetyFloorIntervened)}</div>`
    }
    const pend = wait
      ? `<div class="sl-rd now wait" data-testid="ui-new-waiting">${st.lastInput ? `<div class="sl-rd-you"><i>你</i><span>${esc(st.lastInput)}</span></div>` : ''}<div class="sl-rd-wait"><span class="un-dot-pulse"></span><span>${esc(st.busy || '等你在判定卡上定夺…')}</span></div></div>`
      : ''
    return (
      (all.length > rs.length
        ? `<div class="sl-rd-more">更早的 ${all.length - rs.length} 轮在右上角「回看」里</div>`
        : '') +
      rs.map((r, i) => one(r, !wait && i === rs.length - 1)).join('') +
      pend +
      endHtml(v)
    )
  }
  function endHtml(v) {
    const e = v && v.ending
    if (!e) return ''
    return `<div class="sl-rd sl-ending" data-testid="game-ending" role="status"><div class="sl-rd-st"><b class="tier-crit_fail">结局 · ${esc(e.title)}</b></div><div class="sl-rd-tx">${esc(e.text)}</div><div class="sl-rd-st none"><span>这一局到此为止。要再来，在「更多 · 存档」里重开这一场。</span></div></div>`
  }
  function resultCard(it, mini) {
    const r = it.roll
    return (
      `<section class="judgement-result-card${mini ? ' mini' : ''}${r && r.tier === 'crit_fail' ? ' crit-fail' : ''}" data-testid="judgement-result"><div class="judgement-preflight-title">${r ? `判定结果 · ${esc(r.label)}` : '这一步的结果'}</div>` +
      (r
        ? `<div class="judgement-preflight-factors"><span>骰点 ${r.face}</span><span>${esc(r.stat)} +${r.mod}</span><span>总值 ${r.total}</span><span class="dc">难度 ${r.dc}</span><span class="tier-${esc(r.tier)}">${esc(TIER[r.tier] || r.label)}</span></div>${r.unseen ? `<small>${esc(r.unseen)}</small>` : ''}`
        : '') +
      `<div class="more">${(it.lines || []).map((l) => `<div>◆ ${esc(clean(l))}</div>`).join('') || (r ? '' : '<small>只是言语往来，局面未变。</small>')}${(it.notes || []).map((l) => `<small>（只有你知道）${esc(clean(l))}</small>`).join('')}${(it.tips || []).length ? `<div class="sl-tips">${it.tips.map((l) => tipHtml(clean(l))).join('')}</div>` : ''}</div></section>`
    )
  }
  // 读法卡：服务端并列给出几种读法，各带一份完整预告。玩家选定后才显示那一份，也才能照此进行
  const cardNow = (c) => (c && c.readings ? (c.readings.find((x) => x.id === st.reading) || {}).card || null : c)
  function deckCard(top) {
    const c = cardNow(top) || { ...top, title: '先选定读法', check: false, confirms: [], mentions: [], success: [], great: [], fail: [], critFail: [], costs: [], hpRisk: [], gate: '', risk: '' },
      unread = !!top.readings && !cardNow(top)
    const syntax = !COARSE && top.readings && st.selection && speechPosition(st.selection)
    const repair = syntax?.hint
      ? `<small>${syntax.hint}${syntax.open ? ' <button type="button" class="sl-x" id="v7-repair">补齐引号</button>' : ''}</small>`
      : ''
    const reads = top.readings
      ? `<div class="sl-confirm sl-readings" data-testid="card-readings"><div>这句话有几种读法，请先选定一种：</div>${top.readings.map((x) => `<label><input type="radio" name="v7-reading" value="${esc(x.id)}" ${st.reading === x.id ? 'checked' : ''}> ${esc(x.label)}</label>`).join('')}</div>`
      : ''
    const conf = c.confirms
      .map(
        (x) =>
          `<div class="sl-confirm"><div>${esc(x.label)}</div>${
            x.sheet
              ? `<table>${Object.entries(x.sheet)
                  .map(([k, val]) => `<tr><th>${esc(k)}</th><td>${esc(val)}</td></tr>`)
                  .join('')}</table>`
              : ''
          }` +
          (x.final
            ? `<label class="sl-final" data-testid="card-final"><input type="checkbox" name="v7f-${esc(x.id)}" ${st.picks[x.id] === true ? 'checked' : ''}> 我已看清：确认之后这一局就此终了，不可撤回</label><small>不勾选就不能照此进行；不想走这一步请点「撤回」。</small>`
            : x.optional
            ? `<label><input type="radio" name="v7c-${esc(x.id)}" value="1" ${st.picks[x.id] !== false ? 'checked' : ''}> 是</label><label><input type="radio" name="v7c-${esc(x.id)}" value="0" ${st.picks[x.id] === false ? 'checked' : ''}> ${esc(x.decline || '否')}</label>`
            : `<small>不可撤回；不想走这一步请点「撤回」。</small>`) +
          `</div>`,
      )
      .join('')
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    const stakes = c.check
      ? `<small><b>成功</b>${c.success.map(esc).join('')}</small>${c.great.length ? `<small><b>大成功</b>${c.great.map(esc).join('')}</small>` : ''}<small class="bad"><b>失败</b>${c.fail.map(esc).join('')}</small>${(c.critFail || []).length ? `<small class="bad crit"><b>大失败</b>${c.critFail.map(esc).join('')}</small>` : ''}`
      : unread
        ? ''
        : `<small><b>这一步会</b>${(c.fail?.length ? c.fail : c.success).map(esc).join('')}</small>`
    // 服务端预告的代价：只展示，不在前端另算
    const hp = c.hpRisk || []
    const costs =
      (c.costs || []).map((l) => `<small class="bad" data-testid="card-cost"><b>代价</b>${esc(l)}</small>`).join('') +
      (hp.length
        ? `<small class="bad" data-testid="card-hp"><b>气血</b>${hp.every((x) => x.text === hp[0].text) ? `无论成败，${esc(hp[0].text)}。` : hp.map((x) => `${esc(x.label)}：${esc(x.text)}`).join('；') + '。'}</small>`
        : '')
    // 终局确认与普通确认分开：要玩家自己勾选，前端不替他预填
    const unsure = c.confirms.some((x) => x.final && st.picks[x.id] !== true)
    const details = unread ? '' : [...(c.explain || []), ...(c.proposed || [])].map(line => `<small>${esc(line)}</small>`).join('')
    const go = unread ? '请先选定读法' : c.check ? '确认并掷骰' : (c.costs || []).length ? '照此进行' : '确认'
    return `<div class="un-deck" data-testid="ui-new-deck"><section class="judgement-preflight-card" data-testid="judgement-card" data-action="${esc(c.actionId)}">
      <div class="judgement-preflight-title">${c.check ? '行动判定（尚未掷骰）' : '行动确认'} · ${esc(c.title)}</div>
      ${st.lastInput ? `<div class="judgement-preflight-action">${esc(st.lastInput)}</div>` : ''}
      ${c.check ? `<div class="judgement-preflight-factors"><span>${esc(c.stat)} +${c.mod}</span><span>${esc(c.base)}</span>${c.parts.map((p) => `<span${p.kind === 'relation' ? ' class="rel" data-testid="card-relation"' : ''}>${esc(p.label)} ${p.v > 0 ? '+' : ''}${p.v}</span>`).join('')}<span class="dc">难度 ${c.dc}</span></div>` : ''}
      ${c.mentions.length ? `<small>你提到：${c.mentions.map((m) => `〔${esc(m.label)}〕${esc(m.tag)}`).join('　')}</small>` : ''}
      ${c.gate ? `<small class="bad" data-testid="card-gate">${esc(c.gate)}</small>` : ''}
      ${repair}${reads}${details}${conf}${stakes}${floorNote(!unread && top.safetyFloorIntervened)}${costs}${c.risk ? `<small class="bad"><b>穿帮</b>${esc(c.risk)}</small>` : ''}
      <div class="judgement-preflight-actions"><button type="button" id="v7-roll" data-testid="judgement-roll" ${st.busy || unread || unsure ? 'disabled' : ''}>${go}</button>${c.check && boot.allowForceRoll === true ? `<button type="button" class="sl-force-roll" id="v7-force-great" data-testid="judgement-force-great" title="测试用：这一掷必出大成功" ${st.busy ? 'disabled' : ''}>必大成功</button><button type="button" class="sl-force-roll" id="v7-force-fail" data-testid="judgement-force-fail" title="测试用：这一掷必出大失败" ${st.busy ? 'disabled' : ''}>必大失败</button>` : ''}<button type="button" id="v7-revise" ${st.busy ? 'disabled' : ''}>换一种做法</button><button type="button" id="v7-abandon" ${st.busy ? 'disabled' : ''}>撤回</button></div>
    </section></div>`
  }

  function castNow(v) {
    const c = CAST[v.scene] || { env: { label: '四周' }, who: [{ id: v.npc.id, main: true, look: v.npc.brief }] }
    const at = (x) => (Array.isArray(x) ? x[Math.min(v.stage.index, x.length - 1)] : x) // 按幕给的取本幕那一个
    return {
      env: { ...c.env, label: at(c.env.label) },
      who: c.who
        .filter((w) => !w.stages || w.stages.includes(v.stage.index))
        .map((w) => ({ ...w, look: at(w.look) })),
    }
  }
  const stageMoved = (v) => rounds(v).length > 0
  function latestPublic(v) {
    const rs = rounds(v)
    for (let i = rs.length - 1; i >= 0; i--) {
      const ls = rs[i].res ? (rs[i].res.lines || []).map(clean).filter(Boolean) : []
      if (ls.length) return ls.slice(0, 3).join('')
    }
    return ''
  }
  const battleNow = (v) => !!v.field
  function envText(v) {
    const f = v.field,
      c = castNow(v)
    if (!f) {
      const open = (c.env.text || [])[Math.min(v.stage.index, (c.env.text || []).length - 1)] || clean(v.stage.place)
      if (!stageMoved(v)) return open
      const now = latestPublic(v)
      return `${clean(v.stage.place).split('，')[0]}。${now ? `眼下：${now}` : ''}\n前情（刚到这里时）：${open}`
    }
    return T.fieldText(v, PEOPLE[HERO].name)
  }
  function topicsFor(v, w) {
    if (!w.main) return []
    const t = (TOPICS[v.scene] || [])[v.stage.index]
    return t || (v.stage.index === 0 && !battleNow(v) ? v.examples : [])
  }
  const movesFor = (v) => (v.stage.index === 0 && battleNow(v) ? v.examples : [])
  let padItems = []
  function padHtml(v) {
    const k = st.verb
    padItems = []
    if (!k || st.card || st.busy) return ''
    const cast = castNow(v),
      over = v.stage.done && v.field
    const head = (t, sub, extra) =>
      `<div class="sl-pad-h"><b>${esc(t)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}<i class="sp"></i>${extra || ''}<button type="button" class="sl-x" id="pad-close">收起</button></div>`
    const rows = (items, cls) => {
      padItems = items
      return `<div class="sl-pad-rows ${cls || ''}" data-testid="ui-new-action-options">${items.map((m, i) => `<button type="button" class="un-act" data-pi="${i}">${m.av || `<em>${NUM[i] || i + 1}</em>`}<span>${esc(m.label)}${m.note ? `<small>　${esc(m.note)}</small>` : ''}</span></button>`).join('')}</div>`
    }
    const chips = v.items.length
      ? `<div class="sl-chips" data-testid="pad-chips"><span>可提及</span>${v.items.map((i, n) => `<button type="button" data-chip="${n}" title="${esc(you(i.text))}">${esc(i.label)}</button>`).join('')}</div>`
      : ''
    const modes = `<div role="group" aria-label="对话／动作" class="sl-modes">
      <button type="button" id="v7-speech" aria-pressed="false">对话</button>
      <button type="button" id="v7-deed" aria-pressed="true">动作</button></div>`
    const input = (ph, btn) =>
      `<div class="un-inp sl-inp">${modes}<input aria-label="互动内容" aria-describedby="v7-syntax" type="text" id="v7-text" class="game-input" data-testid="game-input" placeholder="${esc(ph)}"><span class="sl-inp-cnt" id="v7-cnt" data-testid="input-count" role="status" aria-live="polite" hidden></span><button type="button" class="pq sm on" id="v7-send" data-testid="send-button">${st.retry === st.draft ? '按原文再判一次' : btn}</button></div><small id="v7-syntax" role="status"></small>`
    if (k === 'look') return '' // 察看不再弹列表：进入画布点选（见下面「察看：画布点选」）
    if (k === 'go') {
      const c = CITY[ART[v.scene].loc]
      return `<div class="sl-pad" data-pad="go" data-testid="verb-pad">${head('前往', '离开这里。这一幕会原样留着，随时可以回来')}${rows(
        [
          ...(c ? [{ label: `到${c.name}城内走走`, note: '打开城内图', run: () => openCity(ART[v.scene].loc) }] : []),
          { label: '回六朝大地图', note: '去别的城', run: openWorld },
        ],
      )}</div>`
    }
    if (v.ending)
      return `<div class="sl-pad" data-testid="verb-pad">${head('互动', '')}<p class="sl-pad-note" data-testid="ending-note">这一局已经终了。要再来，在「更多 · 存档」里重开这一场。</p></div>`
    if (over)
      return `<div class="sl-pad" data-testid="verb-pad">${head('互动', '')}<p class="sl-pad-note">这一幕已经收场。字框右下角可以接着往后走。</p></div>`
    const main = cast.who.find((x) => x.main) || cast.who[0]
    if (st.talkTo !== 'none' && !cast.who.some((x) => x.id === st.talkTo)) st.talkTo = main.id
    const w = cast.who.find((x) => x.id === st.talkTo) || null,
      p = w ? PEOPLE[w.id] : null
    const tgt =
      cast.who.length > 1
        ? `<div class="sl-tgt" data-testid="talk-target" role="radiogroup" aria-label="对象">${cast.who.map((x) => `<button type="button" role="radio" aria-checked="${x.id === st.talkTo}" class="${x.id === st.talkTo ? 'on' : ''}" data-tgt="${esc(x.id)}">${avatar(x.id, 's')}对${esc(PEOPLE[x.id].name)}</button>`).join('')}<button type="button" role="radio" aria-checked="${st.talkTo === 'none'}" class="${st.talkTo === 'none' ? 'on' : ''}" data-tgt="none">不指定</button></div>`
        : `<span class="sl-to" data-testid="talk-target">${avatar(main.id, 's')}对 <b>${esc(PEOPLE[main.id].name)}</b></span>`
    const ideas = battleNow(v) ? movesFor(v) : w ? topicsFor(v, w) : []
    const openIdeas = !!st.showTopics && ideas.length > 0
    const list = openIdeas
      ? rows(
          ideas.map((t) => ({
            label: t,
            run: () => {
              st.showTopics = false
              prefill(t)
            },
          })),
          'full',
        )
      : ''
    const bar =
      ideas.length || chips
        ? `<div class="sl-bar" data-testid="pad-bar">${ideas.length ? `<button type="button" class="sl-x${openIdeas ? ' on' : ''}" id="pad-topics" data-testid="pad-topics" aria-expanded="${openIdeas}" title="点开看几句现成的开头，点一下填进输入框，可以再改">现成开头 ${openIdeas ? '▴' : '▾'}</button>` : ''}${chips}</div>`
        : ''
    const ph = !COARSE
      ? 'F2 切换对话／动作，切到对话自动加引号，也可手打。'
      : !p
        ? '写下要说的话、要做的事……（成不成由判定说了算）'
        : !w.main
          ? `对${p.name}说什么、做什么……（${p.she || '对方'}未必应得了）`
          : `对${p.name}说什么、做什么……（可以边说边做，成不成由判定说了算）`
    return `<div class="sl-pad" data-pad="act" data-testid="verb-pad"><div class="sl-pad-h"><b>互动</b>${tgt}<i class="sp"></i><button type="button" class="sl-x" id="pad-close">收起</button></div>${list}${bar}${input(ph, '落笔')}</div>`
  }
  // 输入上限由服务端给（tuning.json）；没取到时前端不拦，由服务端把关
  const INPUT_MAX = (boot.limits && boot.limits.inputMax) || Infinity,
    INPUT_WARN = 20
  function inputCount() {
    const t = $('v7-text'),
      c = $('v7-cnt')
    if (!t || !c) return
    if (COARSE) $('v7-syntax').textContent = speechPosition(selectionOf(t)).hint
    const n = t.value.length
    c.hidden = n < INPUT_MAX - INPUT_WARN
    c.classList.toggle('full', n >= INPUT_MAX)
    c.textContent =
      n > INPUT_MAX
        ? `${n}/${INPUT_MAX} 已超出上限，请缩短`
        : n === INPUT_MAX
          ? `${n}/${INPUT_MAX} 已到上限`
          : `${n}/${INPUT_MAX}`
  }
  function focusInput() {
    const t = $('v7-text')
    if (t) {
      const sel = st.selection
      t.focus()
      if (sel?.text === t.value) t.setSelectionRange(sel.start, sel.end, sel.direction)
      else t.setSelectionRange(t.value.length, t.value.length)
    }
  }
  function prefill(text) {
    st.draft = text
    st.selection = null
    render()
    focusInput()
  }
  function submit() {
    const t = $('v7-text'),
      text = String(t ? t.value : '')
    if (!text.trim()) {
      focusInput()
      return
    }
    if (t.value.length > INPUT_MAX) {
      inputCount()
      focusInput()
      return
    } // 点「可提及」等填进来超了上限：不发，原文留着让玩家自己删
    const w = castNow(st.view).who.find((x) => x.id === st.talkTo)
    st.selection = selectionOf(t)
    act(text, text, w && (!w.main || st.targetPicked) ? w.id : '') // 对场上别的人说或做：对象单独传给后端（只作叙述，不替主对象记承诺或配合）；主对象与「不指定」都原样发
  }

  const inspSeen = {},
    inspSent = {},
    portrait = portraitCache(document),
    bgNat = {}
  const inspecting = () => st.mode === 'scene' && st.verb === 'look' && !!st.view && !st.card && !st.busy && !st.modal
  function preparePortrait(img) {
    const { mask, foot } = portrait(img)
    img.style.maskImage = mask
    img.style.setProperty('--foot', (100 * foot) + '%')
    img.style.setProperty('--ratio', img.naturalWidth / img.naturalHeight)
    img.classList.add('sl-ready')
    queueInspHover()
  }
  const objPos = (t) => {
    const p = String(t || '')
      .split(/\s+/)
      .map((x) => (x.endsWith('%') ? parseFloat(x) / 100 : 0.5))
    return [Number.isFinite(p[0]) ? p[0] : 0.5, Number.isFinite(p[1]) ? p[1] : 0.5]
  }
  function imgFig(id, img, lead) {
    const cs = window.getComputedStyle(img)
    const opacity = Number(cs.opacity) * Number(window.getComputedStyle(img.parentNode).opacity)
    const { alpha } = portrait(img)
    return {
      id,
      lead,
      el: img,
      box: img.getBoundingClientRect(),
      nat: { w: img.naturalWidth, h: img.naturalHeight },
      fit: cs.objectFit || 'fill',
      pos: objPos(cs.objectPosition),
      alpha: (u, v) => {
        const a = alpha(u, v)
        return a == null ? null : a * opacity
      },
    }
  }
  function silHit(svg, x, y) {
    // 剪影：点在形状的填充上才算
    try {
      const g = svg.querySelector('g'),
        p = new DOMPoint(x, y).matrixTransform(g.getScreenCTM().inverse())
      return [...g.children].some((s) => s.isPointInFill && s.isPointInFill(p))
    } catch {
      // lcq-allow: 剪影已卸载或变换不可逆时按未命中处理
      return false
    }
  }
  const leadId = (v) => CAST[v.scene]?.who.find((w) => w.main)?.id || ART[v.scene]?.lead
  function inspFigs() {
    const v = st.view,
      art = ART[v.scene] || {},
      out = []
    const seen = (n) => !!n && !n.classList.contains('off') && Number(window.getComputedStyle(n).opacity) > 0.05
    const lead = $('sc-lead'),
      stand = $('sc-stand')
    if (seen(lead)) {
      const img = lead.querySelector('img.un-lead-img'),
        sil = lead.querySelector('svg.un-sil')
      if (img) {
        if (img.classList.contains('sl-ready') && Number(window.getComputedStyle(img).opacity) > 0.05)
          out.push(imgFig(leadId(v), img, lead.dataset.k))
      } else if (sil) out.push({ id: v.npc.id, sil: true, el: sil, hit: (x, y) => silHit(sil, x, y) })
    }
    if (art.lead && seen(stand) && stand.classList.contains('on')) {
      // 表情叠化中，按绘制顺序从新到旧命中；画框之外的部分不可点。
      const box = stand.getBoundingClientRect()
      for (const ly of [...stand.querySelectorAll('img.sl-ly')].reverse()) {
        if (seen(ly)) out.push({ ...imgFig(leadId(v), ly), clip: box })
      }
    }
    return out
  }
  const inspCtx = (v) => ({
    scene: v.scene,
    stage: v.stage.index,
    clock: v.clock,
    expr: showNow(v).expr,
    tier: T.tierFor(showNow(v).state, I.tierFor(v)),
    npc: v.npc && v.npc.id,
    threat: (showNow(v).state || {}).id || '',
    things: {
      ...T.foeAt(v),
      ...Object.fromEntries((v.field ? [...v.field.objects, ...v.field.exits] : []).map((o) => [o.name, o.state])),
    },
  }) // tier＝对方当下的态度档位（只读视图里已有的字段），颈肩身段的反应按它分三档
  function inspHit(x, y) {
    // 页面坐标（clientX／clientY）→ 命中的目标；不在画面上返回 null
    const v = st.view,
      pic = $('sc-pic')
    if (!v || !pic || st.mode !== 'scene') return null
    return I.hitTest({
      ...inspCtx(v),
      x,
      y,
      figs: inspFigs(),
      pic: { box: pic.getBoundingClientRect(), nat: bgNat[pic.dataset.bg] || { w: 2560, h: 1600 } },
    })
  }
  let inspHover = null,
    inspRaf = 0,
    inspAt = null
  function inspHoverSet(host) {
    if (host === inspHover) return
    if (inspHover) inspHover.classList.remove('sl-insp-fig-hover')
    inspHover = host
    if (host) host.classList.add('sl-insp-fig-hover')
  }
  function inspHoverSync() {
    inspRaf = 0
    const t = inspAt && inspecting() ? inspHit(inspAt[0], inspAt[1]) : null
    inspHoverSet(t && t.kind === 'char' ? t.fig.el.parentNode : null)
    // 指针不动时，人物也可能正在入场、换图或切换表情。
    if (inspAt && inspecting() && [$('sc-lead'), $('sc-stand')].some((n) => n?.getAnimations({ subtree: true }).length))
      inspRaf = window.requestAnimationFrame(inspHoverSync)
  }
  function queueInspHover() {
    if (inspAt && !inspRaf) inspRaf = window.requestAnimationFrame(inspHoverSync)
  }
  window.addEventListener('resize', queueInspHover)
  function inspHoverMove(e) {
    if (!inspecting() || !e.target.closest('.un-top')) {
      inspHoverClear()
      return
    }
    inspAt = [e.clientX, e.clientY]
    queueInspHover() // 每帧至多判一次
  }
  function inspHoverClear() {
    inspAt = null
    inspHoverSet(null)
  }
  function inspClick(e) {
    if (!inspecting() || !e.target.closest('.un-top')) return
    const t = inspHit(e.clientX, e.clientY),
      v = st.view
    if (!t) return
    e.preventDefault()
    inspShow(t, I.look(inspSeen, t, inspCtx(v), inspVars(v))) // 看完该处全部层数之后只有封顶提示；哪一次都不发请求
  }
  const inspVars = (v) => ({ field: v.field ? envText(v) : '' })
  function inspShow(t, r) {
    st.look = {
      title: r.title,
      text: r.text,
      target: t.key,
      t,
      n: r.n,
      capped: r.capped,
      expr: I.reactFor(t, r.n, inspCtx(st.view)),
    }
    render()
    inspNotice(t, r)
  }
  async function inspNotice(t, r) {
    const v = st.view,
      k = `${v.save}|${v.stage.index}|${t.key}`
    if (r.capped || r.n < 3 || inspSent[k]) return
    inspSent[k] = 1
    const x = await api('notice', { save: v.save, key: t.key, n: r.n })
    if (!x.ok) delete inspSent[k]
    if (needsSync(x) && !st.busy && st.view?.save === v.save) return reconcile()
    if (!x.ok || !(x.lines || []).length || !x.view || !st.view || st.view.save !== v.save) return
    st.view = x.view
    if (st.look && st.look.target === t.key) st.look.text += `\n\n◆ ${x.lines.map(clean).join('')}`
    toast('有了新的发现，已记入「任务 · 实情与情报」')
    render()
  }
  function inspAdvance() {
    // 字框上左键／空格／回车：同一处的下一层；已经停在封顶提示上就结束
    if (!st.look || !st.view) return
    const r = I.advance(inspSeen, st.look, inspCtx(st.view), inspVars(st.view))
    if (r) inspShow(st.look.t, r)
    else inspExit()
  }
  function inspExit() {
    if (st.verb === 'look') st.verb = null
    st.look = null
    render()
  } // 回到平常：收起察看内容，头像表情跟着恢复
  const selecting = () => {
    const g = window.getSelection && window.getSelection()
    return !!g && String(g).length > 0
  }
  function bindInspect() {
    const sv = $('scene-view')
    sv.addEventListener('mousemove', inspHoverMove)
    sv.addEventListener('mouseleave', inspHoverClear)
    sv.addEventListener('click', inspClick)
    sv.addEventListener('click', (e) => {
      if (
        st.look &&
        !st.modal &&
        e.button === 0 &&
        e.target.closest('#sc-boxw') &&
        !e.target.closest('button, a, input, textarea, select, label, [data-page]') &&
        !selecting()
      )
        inspAdvance()
    }) // 字框主体上左键：下一层（拖选文字不算）
    sv.addEventListener('contextmenu', (e) => {
      if (
        !(st.look || inspecting()) ||
        st.modal ||
        !e.target.closest('.un-top, #sc-boxw') ||
        e.target.closest('input, textarea')
      )
        return
      e.preventDefault()
      inspExit()
    }) // 画面或字框上右键：结束察看
    window.__inspectHit = (x, y) => {
      const t = inspHit(x, y),
        v = st.view
      return t
        ? {
            key: t.key,
            label: t.label,
            tip: `查看：${t.label}`,
            kind: t.kind,
            seen: inspSeen[I.seenKey(t, inspCtx(v))] || 0,
            scope: I.scopeKey(inspCtx(v)),
          }
        : null
    }
    window.__inspectFigs = () =>
      st.view && st.mode === 'scene'
        ? inspFigs().map((f) => {
            const b = f.el.getBoundingClientRect()
            return {
              id: f.id,
              sil: !!f.sil,
              box: [b.left, b.top, b.width, b.height],
              nat: f.nat || null,
              fit: f.fit || '',
              pos: f.pos || null,
              alphaReadable: f.sil ? null : f.alpha(0.5, 0.5) != null,
            }
          })
        : []
  }

  const { EXPRS, exprChain, standChain, standPos } = D
  function swapLayer(host, urls) {
    const want = urls.length ? urls[0].src : ''
    if ((host.dataset.x || '') === want) return
    const first = !host.dataset.x
    host.dataset.x = want
    const drop = () => {
      host.classList.remove('on')
      host.removeAttribute('data-expr')
      host.querySelectorAll('img.sl-ly').forEach((n) => n.remove())
    }
    if (!want) return drop()
    const load = (i) => {
      if (host.dataset.x !== want) return
      const u = urls[i]
      if (!u) return drop()
      const img = new Image()
      img.className = 'sl-ly'
      img.alt = ''
      img.dataset.expr = u.k
      img.decoding = 'async'
      img.draggable = false
      img.onerror = () => load(i + 1) // 这一张不成：试下一张，都不成就撤层
      img.onload = () => {
        if (host.dataset.x !== want || !host.isConnected) return
        if (host.id === 'sc-stand') preparePortrait(img)
        const olds = [...host.querySelectorAll('img.sl-ly')]
        if (!olds.length) img.classList.add('first') // 头一张：跟着所在区整体淡入，不另做动效
        host.appendChild(img)
        host.classList.add('on')
        host.dataset.expr = u.k
        if (olds.length) window.setTimeout(() => {
          olds.forEach((n) => n.remove())
          if (host.id === 'sc-stand') queueInspHover()
        }, 900) // 新图盖稳之后再撤旧图
      }
      img.src = u.src
    }
    load(0)
    return first
  }
  function setExpr(scene, id, expr) {
    const p = (id && PEOPLE[id]) || {},
      stand = $('sc-stand'),
      face = $('sc-face')
    const sUrl = (k) => `./art/standing/${p.stand.dir}/${k}.png`,
      fUrl = (k) => `./art/expressions/${p.expr}/${k}.png`
    const pos = standPos(scene, id)
    stand.dataset.slot = pos.slot
    stand.style.setProperty('--sx', pos.x)
    stand.style.setProperty('--sdx', pos.dx)
    stand.style.setProperty('--sdy', pos.dy)
    stand.style.setProperty('--ss', pos.scale)
    if (
      swapLayer(
        stand,
        standChain(id, expr).map((k) => ({ k, src: sUrl(k) })),
      )
    )
      for (const k of p.stand.has) if (k !== standChain(id, expr)[0]) new Image().src = sUrl(k) // 其余几张先取回来，切换时不等网络
    const chain = exprChain(id, expr),
      show = !!(p.art || chain.length)
    face.hidden = !show
    face.dataset.fit = p.fit || ''
    face.style.background = p.art ? `url('${p.art}') ${p.crop} no-repeat` : ''
    if (
      swapLayer(
        face,
        chain.map((k) => ({ k, src: fUrl(k) })),
      )
    )
      for (const k of EXPRS) if (k !== chain[0] && exprChain(id, k)[0] === k) new Image().src = fUrl(k)
  }

  function windowPanel(v, cur) {
    if (st.busy || st.card || cur.look) return ''
    const c = v.aidChoice
    if (c && st.deferredAid === c.actionId)
      return '<button type="button" class="sl-reopen" id="aid-toggle">择一暗助</button>'
    if (c) return `<section class="sl-window sl-choice" data-testid="aid-card">
      <button type="button" id="aid-toggle">稍后再选</button>
      <h3>${esc(c.title)}</h3><p>${esc(c.lead)}</p>
      <div>${c.options.map(o => `<button type="button" data-aid="${esc(o.id)}"><b>${esc(o.label)}</b><strong>${esc(o.tag)}</strong>${esc(o.desc)}</button>`).join('')}</div>
      <small>${esc(c.lockNote)}</small></section>`
    const a = v.window?.arrival
    if (!a || !cur.intro || st.verb) return ''
    const r = a.roll
    return `<aside class="sl-window sl-arrival" data-testid="arrival">
      <h3>${esc(v.window.situation)}</h3>
      ${r ? `<div class="sl-check">${r.parts.map(p => `<div>${esc(p.label)}　${p.v}</div>`).join('')}
        骰点 ${r.face} ＋ ${esc(r.stat)} ${r.mod}　对 难度 ${r.dc}　<b>${esc(r.label)}</b></div>` : ''}
      ${a.results.map(l => `<p>${esc(l)}</p>`).join('')}
      ${a.details.map(l => `<strong>${esc(l)}</strong>`).join('')}</aside>`
  }
  async function pickAid(pick) {
    const v = st.view
    if (st.busy || !v.aidChoice) return
    st.busy = '落账中…'
    render()
    const at = boot.at()
    const r = await api('aid', { save: v.save, actionId: v.aidChoice.actionId, pick })
    if (boot.left(at)) return
    if (needsSync(r)) return reconcile()
    st.busy = ''
    if (r.view) st.view = r.view
    if (!r.ok) setBanner(r.message)
    else st.verb = null
    render()
  }

  function trackHtml(v) {
    const g = D.goalFor ? D.goalFor(v.scene, v.stage.index) : null,
      title = clean(v.stage.title),
      stage = `第 ${v.stage.index + 1}／${v.stage.count} 幕${title ? ` · ${esc(title)}` : ''}`
    return g
      ? `<aside class="sl-track goal" data-testid="ui-new-track"><div class="t" data-testid="track-arc">${esc(g.arc)}</div><div class="s" data-testid="track-step">${esc(g.step)}</div><div class="m">${stage}</div></aside>`
      : `<aside class="sl-track" data-testid="ui-new-track"><div class="t">${esc(sceneName(v.scene))}</div><div class="s">${stage}</div></aside>`
  }
  function beginIntro(v) {
    st.page = 0
    st.eventCg = null
    const cg = D.EVENT_CG[v.scene]?.[v.stage.index]
    if (!cg || v.ending || st.card || !current(v).intro) return
    const key = `${KEY}.event.${v.scene}`,
      mark = `${v.save}|${v.stage.index}`
    try {
      if (window.sessionStorage.getItem(key) === mark) return
    } catch {
      // lcq-allow: 禁用标签页存储时只在本次进场展示
    }
    st.eventCg = { ...cg, key, mark }
  }
  function dismissEvent() {
    st.eventCg = null
    render()
  }

  function setEndCg(v, cur) {
    if (!cur.intro || v.ending || st.verb || st.busy || st.card || st.advArm) st.eventCg = null
    const sec = $('sc-pic').parentNode,
      event = st.eventCg,
      cg = v.ending || event
    const src = cg?.image ? `./${cg.image}` : ''
    if ((sec.dataset.endcg || '') === src) return
    if (src) sec.dataset.endcg = src
    else delete sec.dataset.endcg
    const old = $('sc-endcg')
    if (old) old.remove()
    if (!src) return
    const im = new Image()
    im.alt = event ? cg.title : `结局 · ${cg.title}`
    im.decoding = 'async'
    im.draggable = false
    im.dataset.testid = event ? 'event-image' : 'ending-image'
    if (event)
      im.onerror = () => {
        if (st.eventCg === event) dismissEvent()
      }
    im.onload = () => {
      if (sec.dataset.endcg !== src || !sec.isConnected || $('sc-endcg')) return
      const d = document.createElement(event ? 'button' : 'div')
      d.className = 'sl-endcg'
      d.id = 'sc-endcg'
      d.dataset.testid = event ? 'event-cg' : 'ending-cg'
      d.appendChild(im)
      if (event) {
        d.type = 'button'
        d.title = '收起事件图'
        d.onclick = dismissEvent
        d.setAttribute('aria-label', `收起事件图 · ${cg.title}`)
        try {
          window.sessionStorage.setItem(event.key, event.mark)
        } catch {
          // lcq-allow: 无法记下已读标记仍可在本次收图
        }
      }
      sec.insertBefore(d, $('sc-over'))
      if (!event && st.verb && st.verb !== 'look') {
        st.verb = null
        render()
      } // 结局图出来时收起还开着的动作面板，不压在图上；玩家仍可再点开
    }
    im.src = src
  }
  function renderScene() {
    const el = $('scene-view'),
      v = st.view
    if (!v) {
      el.innerHTML = ''
      el.dataset.key = ''
      return
    }
    if (el.dataset.key !== v.save) {
      el.dataset.key = v.save
      el.innerHTML =
        `<div class="un-top"><section class="un-scene un-framed" data-testid="ui-new-scene">${ORN}<div class="un-pic" id="sc-pic" role="img" aria-label="场景图"></div><div class="sl-stand off" id="sc-stand" aria-hidden="true" data-testid="scene-stand"></div><div class="un-over" id="sc-over"></div></section>` +
        `<section class="un-lead" aria-hidden="true" data-testid="ui-new-lead"><div class="un-lead-fig off" id="sc-lead"></div></section></div><section class="un-box sl-dual" id="sc-boxw"><aside class="sl-face off" id="sc-face" aria-hidden="true" data-testid="face-zone" hidden></aside><div class="sl-box-main" id="sc-box" data-testid="turn-status"></div></section>`
    }
    const old = $('v7-text'),
      focused = old && document.activeElement === old
    const art = ART[v.scene] || { lead: '', bg: [] },
      pid = leadId(v)
    const show = showNow(v, st.look && st.look.t.id === pid && st.look.expr), // 察看颈肩身段时对方的反应只换这里的显示；st.look 一清就回到后端给的表情
      bg = show.bg
    const cur = current(v),
      over = v.stage.done && v.field
    const pad = v.aidChoice && st.deferredAid !== v.aidChoice.actionId ? '' : padHtml(v),
      res = !st.card && !st.busy && !cur.intro ? latestResult(v) : null
    const flow = cur.look || (cur.intro && !st.busy && !st.card) ? '' : flowHtml(v) // 察看、开场分页照旧；其余时候字框放本幕最近几轮
    const oldSay = $('v7-say'),
      prevTop = oldSay && oldSay.classList.contains('sl-flow') ? oldSay.scrollTop : null
    const pic = $('sc-pic')
    if (pic.dataset.bg !== bg) {
      pic.dataset.bg = bg
      pic.style.backgroundImage = bg ? `url('./art/scenes/${bg}.png')` : 'none'
    }
    const threat = show.state,
      tone = (threat && threat.tone) || '',
      grade = T.gradeFor(bg, v.clock)
    const mark = (node, name, val, vars) => {
      if (val) node.dataset[name] = val
      else delete node.dataset[name]
      for (const [k, x] of vars) node.style.setProperty(k, x)
    }
    mark(el, 'threat', tone, T.cssVars('threat', tone)) // 危机态：整个场面区换色调、压暗角（样式见 slice.css 的 [data-threat]）
    mark(el, 'threatState', threat ? threat.id : '', [])
    mark(pic, 'grade', grade, T.cssVars('grade', grade)) // 背景图没有这一时段的版本：按时段调色
    if (bg && !bgNat[bg]) {
      const im = new Image()
      im.onload = () => {
        bgNat[bg] = { w: im.naturalWidth, h: im.naturalHeight }
      }
      im.src = `./art/scenes/${bg}.png`
    } // 场景原图尺寸：察看热区换算用
    const lead = $('sc-lead'),
      leadKey = show.lead || `sil:${v.npc.name}` // 缓存键按最终图键：危机态配了别的全身立绘就换图，离开那一态换回来
    if (lead.dataset.k !== leadKey) {
      lead.dataset.k = leadKey
      lead.dataset.lead = v.npc.name
      lead.classList.add('off')
      if (show.lead) {
        const img = new Image()
        img.className = 'un-lead-img'
        img.alt = ''
        img.onload = () => {
          if (img.parentNode === lead) preparePortrait(img)
        }
        lead.replaceChildren(img)
        img.src = `./art/lead/${show.lead}.webp`
      } else lead.innerHTML = SIL
    }
    setExpr(v.scene, pid, show.expr)
    setEndCg(v, cur)
    const stand = $('sc-stand'),
      face = $('sc-face')
    const hideLead = !!(
      cur.intro &&
      (cur.pages[cur.page].k === '前情提要' ||
        (cur.pages[cur.page].k === '其间' && cur.pages.some((p) => p.k === '前情提要')))
    )
    for (const n of [lead, stand, face]) {
      n.classList.toggle('sl-intro-hidden', hideLead)
      if (hideLead) n.classList.add('off')
      else if (n.classList.contains('off')) {
        window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
          if (n.classList.contains('sl-intro-hidden')) return
          n.classList.remove('off')
          queueInspHover()
        }))
      }
    }
    const overEl = $('sc-over')
    const insp = inspecting()
    el.querySelector('.un-top').classList.toggle('sl-inspect', insp)
    if (!insp) inspHoverClear()
    else queueInspHover() // 退出查看：立刻撤掉人物高亮；仍在查看：按鼠标此刻的位置重判一次（画面换了就跟着撤）
    overEl.className = `un-over${st.card ? ' scene-card' : ''}`
    overEl.innerHTML = st.card
      ? deckCard(st.card)
      : `${trackHtml(v)}${threat && threat.label ? `<div class="sl-threat" data-testid="threat-badge" role="status"><i></i><b>${esc(threat.label)}</b>${threat.status ? `<span>${esc(v.npc.name)}${esc(threat.status)}</span>` : ''}</div>` : ''}${v.aidChoice ? '' : res && res.roll ? resultCard(res, !!pad) : ''}${windowPanel(v, cur)}${pad}${insp ? `<div class="sl-insp-banner" data-testid="inspect-banner" role="status"><b>查看中</b>${cur.look ? '点下方字框接着细看，点画面换一处' : '点画面上的人或景物'}<small>右键或 Esc 结束</small></div>` : ''}`
    const box = $('sc-box')
    box.dataset.turnState = st.busy ? 'busy' : st.card ? 'card' : cur.live ? 'streaming' : 'idle'
    $('sc-boxw').classList.toggle('sl-looking', !!cur.look)
    if (cur.look) {
      box.dataset.lookTarget = st.look.target
      box.dataset.lookN = String(st.look.n)
    } else {
      delete box.dataset.lookTarget
      delete box.dataset.lookN
    }
    const adv =
      v.stage.next && !v.ending && !st.card && !st.busy
        ? `<button type="button" class="sl-adv${st.advArm ? ' arm' : ''}${over ? ' cue' : ''}" id="v7-adv" data-testid="stage-advance">${st.advArm ? '确定？再点一次' : `▸ ${esc((art.next || [])[v.stage.index] || '往后')}`}</button>`
        : ''
    const next =
      cur.intro && (!cur.last || st.eventCg)
        ? `<button type="button" class="un-next" id="intro-next" data-testid="intro-next" title="${cur.last ? '收起事件图' : '下一页'}"><span>▼</span></button>`
        : ''
    const foot = cur.look
      ? `<span class="sl-look-tip" data-testid="inspect-next-tip">${st.look.capped ? '▼ 再点一下结束查看' : '▼ 点这里接着细看'}</span><button type="button" class="sl-adv" id="look-back" data-testid="inspect-exit" title="结束查看（右键或 Esc 也可以）">结束查看</button>`
      : cur.intro
        ? `<span class="un-dots" data-testid="intro-dots">${cur.pages.map((p, i) => `<i class="${i === cur.page ? 'c' : i < cur.page ? 'd' : ''}" data-page="${i}" title="${p.k}"></i>`).join('')}</span>${next}${cur.last ? adv : ''}`
        : adv
    box.innerHTML = `
      ${cur.who && !flow ? `<div class="un-who" data-testid="ui-new-speaker">${esc(cur.who)}</div>` : ''}
      <div class="un-plan split solo" data-testid="ui-new-plan">
        <div class="un-plan-a${flow ? ' flow' : ''}">
          ${st.banner ? `<p class="un-hint warn" role="status" data-testid="v7-banner">${esc(st.banner)}${floorNote(st.bannerFloor)}</p>` : ''}
          ${
            flow
              ? `<div class="un-end-say sl-flow" id="v7-say" data-testid="ui-new-end-text" tabindex="0" aria-label="本幕最近几轮">${flow}</div>`
              : `<div class="un-end-say${cur.story ? '' : ' n'}${cur.intro ? ' intro' : ''}" id="v7-say" data-testid="ui-new-end-text">${esc(cur.text)}</div>`
          }
          ${cur.intro && cur.last && !st.verb && !flow ? `<p class="un-hint">右边三个牌子：查看、互动、前往。</p>` : ''}
          ${v.hint ? `<p class="un-hint warn">${esc(v.hint)}</p>` : ''}
          ${over ? `<p class="un-hint" role="status">这一幕已经收场。</p>` : ''}
        </div>
        <div class="un-plan-b"></div>
        <div class="un-plan-c"><div class="un-ctl"><button type="button" id="v7-log" data-testid="ui-new-log">回看</button></div></div>
      </div><div class="sl-foot">${st.busy ? '' : foot}</div>`
    const say = $('v7-say'),
      flowKey = flow ? `${v.save}|${v.feed.length}|${st.busy}|${st.card ? st.card.actionId : ''}` : ''
    if (say) say.scrollTop = !flow ? 0 : flowKey === st.flowKey && prevTop != null ? prevTop : say.scrollHeight
    st.flowKey = flowKey
    if (st.syncing) {
      const retry = document.createElement('button')
      retry.className = 'pq sm on'
      retry.textContent = '重新同步'
      retry.onclick = () => enter(st.sceneId)
      box.querySelector('.sl-foot').appendChild(retry)
    }
    const lg = $('v7-log')
    if (lg) lg.onclick = () => openModal('log')
    const nx = $('intro-next')
    if (nx) nx.onclick = introNext
    box.querySelectorAll('[data-page]').forEach((d) => {
      d.onclick = () => {
        st.page = Number(d.dataset.page)
        render()
      }
    })
    const lb = $('look-back')
    if (lb) lb.onclick = inspExit
    const toggle = $('aid-toggle')
    if (toggle) toggle.onclick = () => {
      st.deferredAid = st.deferredAid === v.aidChoice.actionId ? null : v.aidChoice.actionId
      render()
    }
    overEl.querySelectorAll('[data-aid]').forEach(b => { b.onclick = () => pickAid(b.dataset.aid) })
    const ad = $('v7-adv')
    if (ad)
      ad.onclick = () => {
        if (st.advArm) {
          nextStage()
          return
        }
        st.advArm = true
        render()
        window.setTimeout(() => {
          if (st.advArm) {
            st.advArm = false
            render()
          }
        }, 3500)
      }
    if (pad) {
      overEl.querySelectorAll('[data-pi]').forEach((b) => {
        b.onclick = () => padItems[Number(b.dataset.pi)].run()
      })
      $('pad-close').onclick = () => {
        st.verb = null
        render()
      }
      overEl.querySelectorAll('[data-tgt]').forEach((b) => {
        b.onclick = () => {
          st.targetPicked = true
          st.talkTo = b.dataset.tgt
          render()
          focusInput()
        }
      })
      const tp = $('pad-topics')
      if (tp)
        tp.onclick = () => {
          st.showTopics = !st.showTopics
          render()
          focusInput()
        }
      const t = $('v7-text')
      if (t) {
        t.value = st.draft
        if (focused) focusInput()
        else if (st.selection?.text === t.value)
          t.setSelectionRange(st.selection.start, st.selection.end, st.selection.direction)
        inputCount()
        bindInput(
          t,
          $('v7-send'),
          () => {
            st.draft = t.value
            inputCount()
          },
          submit,
          {
            shortcut: !COARSE,
            speech: $('v7-speech'), deed: $('v7-deed'), hint: $('v7-syntax'),
            remember: sel => { st.selection = sel },
          },
        )
        overEl.querySelectorAll('[data-chip]').forEach((b) => {
          b.onclick = () => {
            t.value += v.items[Number(b.dataset.chip)].label
            st.draft = t.value
            inputCount()
            focusInput()
          }
        })
      }
    }
    if (st.card) {
      $('v7-roll').onclick = () => resolve('roll')
      if ($('v7-repair')) $('v7-repair').onclick = () => resolve('abandon', undefined, true)
      $('v7-revise').onclick = () => resolve('revise')
      $('v7-abandon').onclick = () => resolve('abandon')
      const fg = $('v7-force-great'),
        ff = $('v7-force-fail')
      if (fg) fg.onclick = () => resolve('roll', 'crit_success')
      if (ff) ff.onclick = () => resolve('roll', 'crit_fail') // 测试用
      overEl.querySelectorAll('.sl-confirm input[type="radio"]').forEach((r) => {
        r.onchange = () => {
          if (r.name === 'v7-reading') {
            st.reading = r.value
            st.picks = {}
            render()
          } else st.picks[r.name.slice(4)] = r.value === '1'
        }
      })
      overEl.querySelectorAll('.sl-confirm input[type="checkbox"]').forEach((r) => {
        r.onchange = () => {
          st.picks[r.name.slice(4)] = r.checked
          render()
        }
      })
    }
  }
  function introNext() {
    if (st.eventCg && current(st.view).last) {
      dismissEvent()
      return
    }
    st.page += 1
    render()
  }

  const VERBS = [
    ['look', '查看'],
    ['act', '互动'],
    ['go', '前往'],
  ] // 「交谈」「行动」合成一个「互动」
  const MENU = [
    ['hero', '人物'],
    ['bag', '背包'],
    ['rel', '关系'],
    ['map', '地图'],
    ['quest', '任务'],
    ['save', '存档'],
    ['settings', '设置'],
  ]
  function mapActs() {
    // 地图页右列的四个牌子换成地图自己的
    const city = st.layer === 'city'
    return [
      ['locate', '定位', '回到你眼下所在的地方'],
      city ? ['world', '大地图', '切回六朝大地图'] : ['world', '全图', '回到看全六朝的视野'],
      ['legend', '图例', '展开或收起图例'],
      st.view
        ? ['scene', '回剧情', '回到正在进行的那一幕']
        : city
          ? ['world', '出城', '切回六朝大地图']
          : ['city', '进城', '打开你所在这座城的城内图'],
    ]
  }
  function renderCmd() {
    const inScene = st.mode === 'scene' && st.view
    const idle = inScene && !st.busy && !st.card && !st.verb && !(st.view.stage.done && st.view.field)
    const top = inScene
      ? VERBS.map(([k, label]) => {
          const insp = k === 'look' && st.verb === k
          return `<button type="button" class="pq${st.verb === k ? ' on' : ''}${k === 'act' && idle ? ' cue' : ''}${insp ? ' sl-insp-on' : ''}" data-verb="${k}" data-testid="ui-new-verb"${k === 'look' ? ` aria-pressed="${insp}" title="${insp ? '再点一次结束查看' : '点一下，再点画面上想看的人或景物'}"` : ''}>${label}${insp ? `<small class="sl-insp-hint" data-testid="inspect-hint">点画面查看</small>` : ''}</button>`
        }).join('')
      : mapActs()
          .map(
            ([k, label, tip], i) =>
              `<button type="button" class="pq${k === 'legend' && st.layer !== 'city' && legendOpen() ? ' on' : ''}" data-mapact="${k}" data-mi="${i}" data-testid="map-act" title="${tip}"${k === 'legend' && st.layer === 'city' ? ' disabled' : ''}>${label}</button>`,
          )
          .join('')
    $('cmd').innerHTML =
      top +
      `<div class="un-rule"></div>` +
      MENU.map(
        ([k, label]) =>
          `<button type="button" class="mi${(k === 'map' ? st.mode === 'map' && !st.modal : st.modal === k) ? ' on' : ''}" data-menu="${k}" data-testid="ui-new-menu"><i></i>${label}</button>`,
      ).join('') +
      `<button type="button" class="mi more${st.more ? ' on' : ''}" id="btn-more" data-testid="ui-new-more"><i></i>更多</button>`
    document.querySelectorAll('[data-verb]').forEach((b) => {
      b.onclick = () => clickVerb(b.dataset.verb)
    })
    document.querySelectorAll('[data-mapact]').forEach((b) => {
      b.onclick = () => clickMapAct(b.dataset.mapact)
    })
    document.querySelectorAll('[data-menu]').forEach((b) => {
      b.onclick = () => clickMenu(b.dataset.menu)
    })
    $('btn-more').onclick = () => {
      st.more = !st.more
      render()
    }
    const more = $('more')
    more.hidden = !st.more
    if (st.more) {
      more.innerHTML =
        `<div class="un-label">别的段落</div>` +
        EXTRA.map(
          (id) =>
            `<button type="button" class="mi small" data-more-scene="${id}"><i></i>${esc(sceneName(id))}</button>`,
        ).join('') +
        `<div class="un-rule" style="width:100%"></div><button type="button" class="mi" data-more="close"><i></i>收起</button>`
      more.querySelectorAll('[data-more-scene]').forEach((b) => {
        b.onclick = () => {
          st.more = false
          enter(b.dataset.moreScene)
        }
      })
      more.querySelectorAll('[data-more]').forEach((b) => {
        b.onclick = () => {
          st.more = false
          render()
        }
      })
    }
  }
  function clickVerb(k) {
    st.more = false
    st.modal = null
    if (st.busy || st.card) return
    const cur = current(st.view)
    if (cur.intro) st.page = cur.pages.length - 1 // 开场还没翻完就点了动作：直接到「眼下」
    st.look = null
    st.advArm = false
    st.verb = st.verb === k ? null : k
    render()
    if (st.verb === 'act') focusInput()
  }
  function clickMapAct(k) {
    st.more = false
    st.modal = null
    if (k === 'locate') locate()
    else if (k === 'world') {
      if (st.layer === 'city') openWorld()
      else worldView()
    } else if (k === 'legend') {
      store.legend = !legendOpen()
      save()
      renderLegend()
    } else if (k === 'scene') setMode('scene')
    else if (k === 'city') openCity(hereLoc())
    renderCmd()
  }
  function clickMenu(k) {
    st.more = false
    if (k === 'map') {
      st.modal = null
      if (st.mode === 'scene') {
        const loc = ART[st.view.scene].loc
        if (CITY[loc]) openCity(loc)
        else openWorld()
      } // 剧情里点「地图」：先看所在这座城
      else if (st.view) setMode('scene')
      else render()
      return
    }
    openModal(st.modal === k ? null : k)
  }
  function renderBar() {
    const v = st.mode === 'scene' ? st.view : null,
      h = locById(hereLoc())
    const hp = st.view ? st.view.hero : null,
      qi = v && v.field && v.field.qi
    const stat = (label, cur, max) =>
      `<span class="st">${label}<u><i style="width:${max ? Math.round(100 * Math.min(1, cur / max)) : 0}%"></i></u>${cur == null ? '—' : cur}</span>`
    const where = v
      ? clean(v.stage.place)
      : st.layer === 'city' && st.mode === 'map'
        ? `${(CITY[st.city] || {}).name || ''}城内`
        : h
          ? `${h.country}·${h.name}`
          : '晋·建康'
    // 对方已退走的不列；被隔在后头没走的照列。一个人也不剩就不显示这一栏
    const here = v
      ? castNow(v)
          .who.filter((w) => !(w.id === v.npc.id && T.gone(v)))
          .map((w) => PEOPLE[w.id].name)
          .join('、')
      : ''
    $('bar').innerHTML =
      `<b>${esc(where)}</b><span>${esc(v ? v.clock : st.layer === 'city' ? '城内图' : '六朝大地图')}</span>${
        here
          ? `<span class="who-here">在场　${esc(here)}</span>`
          : ''
      }${st.view?.window?.preset ? `<span class="sl-trial" data-testid="trial">试玩预设 · ${esc(st.view.window.preset)}</span>` : ''}<span class="sp"></span>` +
      stat('气血', hp ? hp.hp : null, hp ? hp.maxHp : 0) +
      (qi ? stat('死气', qi.held, qi.overCap) : stat('灵气', null, 0)) +
      stat('神识', null, 0)
  }
  function renderJudge() {
    const mm = st.judgeInfo && st.judgeInfo.minimax,
      noKey = !(mm && mm.keyPresent)
    $('sl-judge').innerHTML =
      `<span>裁判</span><button type="button" data-judge="local" class="${store.judge === 'local' ? 'on' : ''}" data-testid="judge-local">本地 35B</button><span>｜</span><button type="button" data-judge="minimax" class="${store.judge === 'minimax' ? 'on' : ''}" data-testid="judge-minimax" ${noKey ? 'disabled' : ''} title="${noKey ? '服务未带订阅密钥' : 'MiniMax 订阅；遇额度用尽、超时或拒答会自动降级本地并提示'}">MiniMax</button>`
    document.querySelectorAll('[data-judge]').forEach((b) => {
      b.onclick = () => {
        store.judge = b.dataset.judge
        save()
        render()
      }
    })
  }

  function openModal(k) {
    st.verb = null
    st.modal = k
    if (k === 'hero' || k === 'rel') loadOthers()
    render()
  }
  async function loadOthers() {
    const ids = Object.keys(store.saves).filter((id) => id !== st.sceneId && ART[id] && !st.others[id])
    if (!ids.length) return
    await Promise.all(
      ids.map(async (id) => {
        const r = await api(`view?save=${store.saves[id]}&peek=1`)
        st.others[id] = r.ok ? r.view : null
      }),
    )
    if (st.modal === 'hero' || st.modal === 'rel') renderModal()
  }
  const viewsAll = () =>
    [
      st.view,
      ...Object.entries(st.others)
        .filter(([id]) => id !== st.sceneId)
        .map(([, v]) => v),
    ].filter(Boolean)
  function metIds() {
    // 已经照过面的人：眼下这一场在场的排前面，再是走过的别的场里的
    const out = []
    for (const v of viewsAll())
      for (const w of (CAST[v.scene] || { who: [] }).who) if (!out.includes(w.id)) out.push(w.id)
    return out
  }
  const mainView = (pid) => viewsAll().find((v) => v.npc.id === pid) || null
  const presentNow = (pid) => !!(st.view && castNow(st.view).who.some((w) => w.id === pid))
  const sec = (title, body) => `<div class="sl-sec"><h4>${esc(title)}</h4>${body}</div>`
  const kv = (k, val, tail) =>
    `<div class="sl-kv"><span>${esc(k)}</span><b style="font-weight:400">${esc(val)}</b>${tail ? `<i>${esc(tail)}</i>` : ''}</div>`
  const needScene = `<p class="sl-note">先在大地图上选一处带 ◆ 的地方，进入剧情后这里才有内容。</p>`
  function statusRows(pid, brief) {
    const p = PEOPLE[pid],
      mv = mainView(pid),
      rows = []
    const threat = st.view && st.view.npc.id === pid ? showNow(st.view).state : null
    const now = threat ? threat.status : '就在你面前' // 危机态里按那一态的说明写；那一态没有说明（已脱险）就不写这一行，免得和战况对不上
    if (presentNow(pid) && now) rows.push(kv('眼下', now))
    if (p.state) rows.push(kv('近况', p.state))
    if (mv) {
      if (!mv.npc.bond) rows.push(kv('交情', mv.npc.relation))
      if (mv.window && !brief) {
        const w = mv.window
        rows.push(kv('当前处境', w.situation), kv('已得承诺', w.promises.join('、') || '暂无'),
          kv('暗助状态', w.aid), kv('窗口状态', w.status))
      }
      if (mv.npc.bond) rows.push(kv('当前态度', mv.npc.bond))
      for (const h of mv.npc.hints || [])
        rows.push(`<div class="sl-hintline" data-testid="person-hint">${esc(h)}</div>`) // 试探出隐情之后才有的一句旁白式短句（后端按约束给，旧存档没有这一项）
      if (mv.field) rows.push(kv('战况', `${mv.field.foe.guard}，${mv.field.foe.wound}，${mv.field.foe.tactic}`))
      if (!brief) for (const a of mv.attitudes) rows.push(kv('态度', `对「${a.topic}」`, a.value)) // 关系图下方只列关系、交情、近况；各件事上的态度在人物页
    }
    return rows.join('') || `<div class="sl-note">眼下没有更多可说的。</div>`
  }
  function heroBody() {
    const v = st.view,
      ids = [HERO, ...metIds()]
    if (!ids.includes(st.heroSel)) st.heroSel = HERO
    const pid = st.heroSel,
      p = PEOPLE[pid]
    const tabs = `<div class="sl-ptabs" data-testid="hero-tabs">${ids.map((id) => `<button type="button" class="${id === pid ? 'on' : ''}" data-hero="${id}">${avatar(id, 's')}<span>${esc(PEOPLE[id].name)}</span></button>`).join('')}</div>`
    let detail
    if (pid === HERO) {
      const h = v ? v.hero : null,
        abil = v ? v.items.filter((i) => i.kind === 'ability') : []
      detail =
        sec(
          '状态',
          h
            ? kv('气血', `${h.hp} / ${h.maxHp}`) +
                (h.silver ? kv('银铢', h.silver) : '') +
                (v.field && v.field.qi
                  ? kv(
                      '死气',
                      `体内蓄着 ${v.field.qi.held}`,
                      `稳妥 ${v.field.qi.safeCap}／极限 ${v.field.qi.overCap}`,
                    )
                  : '') +
                (v.field && v.field.meridian ? kv('经脉', `带伤 ${v.field.meridian} 级`) : '')
            : `<div class="sl-note">进入剧情后这里会有气血等状态。</div>`,
        ) +
        (h
          ? sec(
              '能耐',
              `<div class="sl-mods">${Object.entries(h.mods)
                .map(([n, x]) => `<span>${esc(n)}<b>+${x}</b></span>`)
                .join('')}</div>`,
            )
          : '') +
        (abil.length ? sec('本事', abil.map((i) => kv(i.label, you(i.text))).join('')) : '')
    } else detail = sec(mainView(pid)?.npc.bond ? '近况与态度' : '近况与交情', statusRows(pid))
    return (
      tabs +
      `<div class="sl-pdetail" data-testid="hero-detail" data-person="${esc(pid)}"><div class="sl-phead">${avatar(pid, 'l')}<div><h3>${esc(p.name)}</h3><small>${esc(p.role)}${p.faction ? ` · ${esc(FACTIONS[p.faction])}` : ''}</small><p>${esc(p.brief)}</p></div></div>${detail}</div>`
    )
  }
  function relBody() {
    const ids = metIds(),
      W = 1000,
      H = 380,
      cx = 500,
      cy = 186
    const sorted = [...ids].sort((a, b) => String(PEOPLE[a].faction).localeCompare(String(PEOPLE[b].faction)))
    const pos = {},
      fpos = {},
      facs = [...new Set(sorted.map((id) => PEOPLE[id].faction).filter(Boolean))]
    if (facs.length <= 1) {
      // 只照过一方的人：人在左右，势力在下
      const n = sorted.length
      sorted.forEach((id, i) => {
        const a = ((n === 1 ? 0 : n === 2 ? i * 180 : -90 + ((i + 0.5) * 360) / n) * Math.PI) / 180
        pos[id] = [cx + 255 * Math.cos(a), cy + 112 * Math.sin(a)]
      })
      for (const f of facs) fpos[f] = [cx, cy + 160]
    } else {
      // 几方的人：同一方的排在同一侧，势力牌在更外侧
      const side = { r: [], l: [] },
        fside = {}
      for (const f of facs) {
        const k = side.r.length <= side.l.length ? 'r' : 'l'
        fside[f] = k
        side[k].push(...sorted.filter((id) => PEOPLE[id].faction === f))
      }
      for (const k of ['r', 'l'])
        side[k].forEach((id, i) => {
          const m = side[k].length,
            deg = m === 1 ? 0 : -40 + (i * 80) / (m - 1),
            a = (deg * (m === 2 ? 0.64 : 1) * Math.PI) / 180,
            sx = k === 'r' ? 1 : -1
          pos[id] = [cx + sx * 320 * Math.cos(a), cy + 160 * Math.sin(a)]
        })
      for (const f of facs) {
        const ms = sorted.filter((id) => PEOPLE[id].faction === f)
        fpos[f] = [cx + (fside[f] === 'r' ? 1 : -1) * 442, ms.reduce((t, id) => t + pos[id][1], 0) / ms.length]
      }
    }
    const lbl = (x, y, t, cls) => {
      const w = [...t].reduce((n, c) => n + (c > '\u2e7f' ? 14.5 : 5), 0) + 12
      return `<g class="lb ${cls || ''}"><rect x="${x - w / 2}" y="${y - 11}" width="${w}" height="22" rx="3"/><text x="${x}" y="${y + 5}">${esc(t)}</text></g>`
    }
    const svg =
      `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><ellipse class="ring" cx="${cx}" cy="${cy}" rx="300" ry="130"/>` +
      sorted
        .map((id) => {
          const mv = mainView(id),
            [x, y] = pos[id]
          return (
            `<line class="e${st.relSel === id ? ' on' : ''}" x1="${cx}" y1="${cy}" x2="${x}" y2="${y}"/>` +
            lbl(cx + (x - cx) * 0.53, cy + (y - cy) * 0.53, `${PEOPLE[id].edge}${mv ? ` · ${mv.npc.bond || mv.npc.relation}` : ''}`)
          )
        })
        .join('') +
      sorted
        .filter((id) => PEOPLE[id].faction)
        .map((id) => {
          const [x, y] = pos[id],
            [fx, fy] = fpos[PEOPLE[id].faction]
          return (
            `<line class="e f" x1="${x}" y1="${y}" x2="${fx}" y2="${fy}"/>` +
            lbl((x + fx) / 2, (y + fy) / 2, PEOPLE[id].tie, 'f')
          )
        })
        .join('') +
      `</svg>`
    const node = (id, x, y, cls) =>
      `<button type="button" class="sl-rn ${cls}${st.relSel === id ? ' sel' : ''}" data-rel="${id}" data-testid="rel-node" style="left:${(x / W) * 100}%;top:${(y / H) * 100}%">${avatar(id, 'm')}<span>${esc(PEOPLE[id].name)}</span></button>`
    const sel = st.relSel && (PEOPLE[st.relSel] || FACTIONS[st.relSel]) ? st.relSel : null
    let info
    if (!sel)
      info = `<p class="sl-note">${ids.length ? '点图上的人或势力，看这一层关系的说明。线上写的是你们的关系与眼下的交情。' : '你还没有同谁照过面。进入剧情后，这里会连出人物与势力。'}</p>`
    else if (FACTIONS[sel])
      info = `<h4>${esc(FACTIONS[sel])}</h4><p>${esc(
        sorted
          .filter((id) => PEOPLE[id].faction === sel)
          .map((id) => `${PEOPLE[id].name}（${PEOPLE[id].tie}）`)
          .join('、'),
      )}</p>`
    else {
      const p = PEOPLE[sel]
      info =
        sel === HERO
          ? `<h4>程宗扬</h4><p>${esc(p.brief)}</p>`
          : `<h4>${esc(p.name)}<small>${esc(p.role)}</small></h4><p>${esc(p.brief)}</p><div class="sl-rel-rows">${kv('关系', p.edge)}${statusRows(sel, true)}</div><button type="button" class="pq sm" data-see="${sel}" data-testid="rel-see">看此人</button>`
    }
    return (
      `<div class="sl-rel" data-testid="rel-graph">${svg}${node(HERO, cx, cy, 'hero')}${sorted.map((id) => node(id, pos[id][0], pos[id][1], '')).join('')}` +
      facs
        .map(
          (f) =>
            `<button type="button" class="sl-rn fac${st.relSel === f ? ' sel' : ''}" data-rel="${f}" data-testid="rel-faction" style="left:${(fpos[f][0] / W) * 100}%;top:${(fpos[f][1] / H) * 100}%"><span>${esc(FACTIONS[f])}</span></button>`,
        )
        .join('') +
      `</div><div class="sl-rel-info" data-testid="rel-info">${info}</div>`
    )
  }
  function questBody() {
    const v = st.view,
      tab = st.questTab
    const tabs = `<div class="sl-tabs">${[
      ['note', '眼下与约定'],
      ['intel', '实情与情报'],
      ['plots', '可走的剧情'],
    ]
      .map(([k, t]) => `<button type="button" class="pq xs${tab === k ? ' on' : ''}" data-qtab="${k}">${t}</button>`)
      .join('')}</div>`
    if (tab === 'plots')
      return (
        tabs +
        `<div class="sl-rows">${Object.entries(OPEN)
          .flatMap(([loc, list]) =>
            list.map(
              (sid) =>
                `<button type="button" class="un-act" data-enter="${esc(sid)}"><em>${esc(CITY[loc].name)}</em><span>${esc(sceneName(sid))}<small>　对 ${esc(PEOPLE[CAST[sid].who[0].id].name)} · ${store.saves[sid] ? '有进度，可接着走' : '未开始'}</small></span></button>`,
            ),
          )
          .join('')}</div><p class="sl-note">其余国家与地点照原样留在大地图上，试玩版暂未开放。</p>`
      )
    if (!v) return tabs + needScene
    const d = (INTRO[v.scene] || [])[v.stage.index]
    const chips = v.items.filter((i) => i.kind === 'event' || i.kind === 'state')
    const led = [
      ...v.offers.map((o) => kv('报价', `分你${o.share}${o.text ? `；${o.text}` : ''}`, o.state)),
      ...v.promises.map((p) => kv(p.by === '你' ? '你许的' : `${p.by}应的`, clean(p.text), [p.medium, p.recipient, p.state].filter(Boolean).join(' · '))),
      ...v.attitudes.map((a) => kv('态度', `对「${a.topic}」`, a.value)),
      ...v.hooks.map((h) => kv('后患', clean(h))),
    ]
    if (tab === 'note')
      return (
        tabs +
        sec(
          '眼下之事',
          stageMoved(v) && latestPublic(v)
            ? `<p class="sl-now" data-testid="quest-now"><b>${esc(sceneName(v.scene))}</b>　${esc(latestPublic(v))}</p><p class="sl-note">前情（这一幕开头）：${esc(d ? d.now : clean(v.stage.title))}</p>`
            : `<p class="sl-now" data-testid="quest-now"><b>${esc(sceneName(v.scene))}</b>　${esc(d ? d.now : clean(v.stage.title))}</p>`,
        ) +
        sec('约定与后患', led.join('') || `<div class="sl-note">眼下还没有。</div>`)
      )
    return (
      tabs +
      sec(
        '你掌握的实情与筹码',
        chips.length
          ? chips.map((i) => kv(i.label, you(i.text), i.shown ? '已向对方说破' : '对方还不知道')).join('') +
              `<p class="sl-note">这些是你知道、对方未必知道的事。要用，在互动里直接说出来。</p>`
          : `<div class="sl-note">眼下没有。</div>`,
      ) +
      sec(
        '已知的传闻与情报',
        v.known.length
          ? v.known.map((x) => `<div class="sl-li">${esc(clean(x))}</div>`).join('')
          : `<div class="sl-note">眼下没有。</div>`,
      )
    )
  }
  function bagBody() {
    const v = st.view
    if (!v) return needScene
    const things = v.items.filter((i) => i.kind === 'item' || i.kind === 'doc')
    return (
      `<div class="sl-bag" data-testid="bag-grid">${things.map((i) => `<div class="sl-slot"><b>${esc(i.label)}</b><p>${esc(you(i.text))}</p><small>${i.shown ? '对方已经见过' : '还没有亮出来'}</small></div>`).join('')}${v.hero.silver ? `<div class="sl-slot"><b>银铢</b><p>${v.hero.silver} 枚</p><small>盘缠</small></div>` : ''}</div>` +
      (things.length || v.hero.silver
        ? ''
        : `<p class="sl-empty" data-testid="bag-empty">行囊里眼下没有要紧的物件。</p>`)
    )
  }
  function logBody() {
    const v = st.view
    if (!v) return needScene
    let stage = -1
    return v.feed
      .map((it) => {
        if (it.t === 'scene' || it.t === 'stage') {
          stage += 1
          const d = stage === v.stage.index ? v.dyn.intro : v.pastIntros?.[stage]
          return `<div class="un-log-entry"><div class="un-log-intent">${esc(sceneName(v.scene))} · 第 ${stage + 1} 幕</div>${(it.lines || []).map((l) => `<div>◆ ${esc(clean(l))}</div>`).join('')}${d ? `${d.recap ? `<div><i class="k">前情提要</i>${esc(d.recap)}</div>` : ''}<div><i class="k">现场</i>${esc(d.scene)}</div><div><i class="k">眼下</i>${esc(d.now)}</div>` : `<div>${esc(clean(it.text))}</div>`}</div>`
        }
        if (it.t === 'you') return `<div class="un-log-entry you">你：${esc(it.text)}</div>`
        if (it.t === 'result')
          return `<div class="un-log-entry">${it.roll ? `<div class="roll">骰点 ${it.roll.face}　${esc(it.roll.stat)} +${it.roll.mod} ＝ ${it.roll.total}　对 难度 ${it.roll.dc}　${esc(it.roll.label)}</div>` : ''}${(it.lines || []).map((l) => `<div>◆ ${esc(clean(l))}</div>`).join('')}${(it.notes || []).map((l) => `<div class="roll">（只有你知道）${esc(clean(l))}</div>`).join('')}${(it.tips || []).map((l) => `<div class="roll">${esc(clean(l))}</div>`).join('')}${floorNote(it.safetyFloorIntervened)}</div>`
        if (it.t === 'story')
          return `<div class="un-log-entry" style="white-space:pre-wrap">${esc(st.stream && st.stream.actionId === it.actionId ? st.stream.text : it.text)}</div>`
        return ''
      })
      .join('')
  }
  function modalBody(k) {
    const v = st.view
    if (k === 'log') return ['回看', logBody()]
    if (k === 'hero') return ['人物', heroBody()]
    if (k === 'bag') return ['背包', bagBody()]
    if (k === 'rel') return ['关系', relBody()]
    if (k === 'quest') return ['任务 · 记事', questBody()]
    if (k === 'save')
      return [
        '存档',
        sec(
          '这一场',
          v
            ? kv('剧情', sceneName(v.scene)) +
                kv('进度', `第 ${v.stage.index + 1}／${v.stage.count} 幕 · 已出手 ${v.turn} 次`) +
                `<p class="sl-note">进度随走随记，关掉页面再来可以接着走。</p>${presetSelector(v.scene, 'reset-band')}<div class="sl-rows"><button type="button" class="un-act" id="v7-reset"><em>重</em><span>重开这一场<small>　从这段剧情的开头再来，当前进度不再接续</small></span></button></div>`
            : needScene,
        ),
      ]
    if (k === 'settings') {
      const j = st.judgeInfo,
        mm = j && j.minimax,
        noKey = !(mm && mm.keyPresent)
      return [
        '设置',
        sec('版本', esc(boot.release.split(':')[0].slice(0, 8))) +
          sec(
            '裁判模型',
            `<label class="sl-opt"><input type="radio" name="set-judge" value="local" ${store.judge === 'local' ? 'checked' : ''}>本地 35B（默认）</label><label class="sl-opt"><input type="radio" name="set-judge" value="minimax" ${store.judge === 'minimax' ? 'checked' : ''} ${noKey ? 'disabled' : ''}>MiniMax 订阅${noKey ? '（服务未带密钥）' : mm ? `（${esc(mm.model)}）` : ''}</label><p class="sl-note">正文固定由本地 35B 流式写出。云端遇额度用尽、超时或拒答会自动降级本地，并在字框里明示。</p>`,
          ) +
          sec(
            '判定卡',
            `<label class="sl-opt"><input type="checkbox" id="set-always" data-testid="set-roll-card" ${store.rollCard !== false ? 'checked' : ''}>需要掷骰时先看判定卡，由你亲手掷（默认开；关掉后低风险检定在后台自动掷）</label>`,
          ),
      ]
    }
    return ['', '']
  }
  function renderModal() {
    const m = $('modal')
    m.hidden = !st.modal
    if (!st.modal) {
      m.innerHTML = ''
      return
    }
    const [title, body] = modalBody(st.modal)
    m.innerHTML = `<div class="un-modal-box un-framed" data-testid="ui-new-panel" data-modal="${esc(st.modal)}">${ORN}<div class="un-modal-ttl"><span class="pq on sl-ttl">${esc(title)}</span></div><div class="un-modal-close"><button type="button" class="pq xs on" id="modal-close" data-testid="ui-new-panel-close">收起</button></div><div class="un-pane" id="modal-pane">${body}</div></div>`
    $('modal-close').onclick = () => {
      st.modal = null
      render()
    }
    m.onclick = (e) => {
      if (e.target === m) {
        st.modal = null
        render()
      }
    }
    m.querySelectorAll('[data-enter]').forEach((b) => {
      b.onclick = () => enter(b.dataset.enter)
    })
    m.querySelectorAll('[data-hero]').forEach((b) => {
      b.onclick = () => {
        st.heroSel = b.dataset.hero
        renderModal()
      }
    })
    m.querySelectorAll('[data-rel]').forEach((b) => {
      b.onclick = () => {
        st.relSel = st.relSel === b.dataset.rel ? null : b.dataset.rel
        renderModal()
      }
    })
    m.querySelectorAll('[data-see]').forEach((b) => {
      b.onclick = () => {
        st.heroSel = b.dataset.see
        st.modal = 'hero'
        render()
      }
    })
    m.querySelectorAll('[data-qtab]').forEach((b) => {
      b.onclick = () => {
        st.questTab = b.dataset.qtab
        renderModal()
      }
    })
    const rs = $('v7-reset')
    if (rs)
      rs.onclick = () => {
        if (!st.busy) enter(st.sceneId, true, $('reset-band')?.value)
      }
    m.querySelectorAll('input[name="set-judge"]').forEach((r) => {
      r.onchange = () => {
        store.judge = r.value
        save()
        renderJudge()
      }
    })
    const al = $('set-always')
    if (al)
      al.onchange = () => {
        store.rollCard = al.checked
        save()
      }
    if (st.modal === 'log') {
      const p = $('modal-pane')
      p.scrollTop = p.scrollHeight
    }
  }
  function render() {
    if (st.mode === 'scene') renderScene()
    renderCmd()
    renderBar()
    renderJudge()
    renderModal()
  }

  function setBanner(text, response) {
    st.banner = text
    st.bannerFloor = response?.safetyFloorIntervened === true
  }
  function judgeBanner(j) {
    if (!j) return
    setBanner(j.degraded
      ? `本回合裁判已从 MiniMax 降级到本地 35B（原因：${j.degraded.reason}${j.degraded.httpStatus ? `，HTTP ${j.degraded.httpStatus}` : ''}）。`
      : '')
  }
  async function act(raw, shown, target) {
    const text = String(raw || ''),
      draft = shown || text
    if (!text || st.busy || st.card || !st.view) return
    if (st.selection?.text !== draft)
      st.selection = { text: draft, start: draft.length, end: draft.length, direction: 'none' }
    st.draft = ''
    setBanner('')
    st.look = null
    st.advArm = false
    st.showTopics = false
    st.retry = null
    st.lastInput = target && PEOPLE[target] ? `对${PEOPLE[target].name}：${draft}` : draft
    st.busy = '裁判正在读你的原话…'
    render()
    const at = boot.at()
    const r = await api('act', {
      save: st.view.save,
      text,
      protocol: boot.protocol,
      judge: store.judge,
      alwaysCard: store.rollCard !== false,
      ...(target ? { target } : {}),
    })
    if (boot.left(at)) return
    if (needsSync(r)) return reconcile(draft)
    st.busy = ''
    if (r.view) st.view = r.view
    judgeBanner(r.judge)
    if (!r.ok) {
      setBanner(r.message || '这一步没有成功，请再试。', r)
      st.draft = draft
      if (r.code === 'UNINTELLIGIBLE') st.retry = draft
      render()
      refocus()
      return
    }
    if (r.kind === 'card') {
      st.card = r.card
      st.picks = {}
      st.reading = ''
      render()
      return
    }
    if (r.kind === 'result') { st.selection = null; startStream(r.actionId) }
    render()
    refocus() // 出手之后面板不收：接着说、接着做
  }
  const COARSE = window.matchMedia && window.matchMedia('(pointer: coarse)').matches
  function refocus() {
    if (st.verb === 'act' && !COARSE) focusInput()
  } // 触屏上不自动弹键盘，免得挡住刚出来的正文
  async function resolve(choice, forceRoll, repair = false) {
    const top = st.card,
      c = cardNow(top)
    if (!top || st.busy) return
    if (!c && choice === 'roll') return // 读法卡：没选定读法不能照此进行
    const confirms = {}
    for (const x of c ? c.confirms : []) confirms[x.id] = x.final ? st.picks[x.id] === true : st.picks[x.id] !== false
    if (choice === 'roll' && c.confirms.some((x) => x.final && !confirms[x.id])) return // 终局确认没勾：不替玩家确认，请求不发
    const at = boot.claim(top.actionId)
    if (!at) return
    if (choice === 'roll') {
      st.busy = '落账中…'
      render()
    }
    const r = await api('resolve', {
      save: st.view.save,
      actionId: top.actionId,
      choice,
      confirms,
      ...(top.readings && st.reading ? { reading: st.reading } : {}),
      ...(c && c.ack ? { ack: c.ack } : {}), // 这张卡的代价预告本界面已显示：把回执记号原样带回
      ...(forceRoll ? { forceRoll } : {}),
    })
    if (!boot.mine(at, st.card)) return
    if (needsSync(r)) return reconcile(st.selection?.text)
    st.busy = ''
    st.card = r.view ? r.view.pending || null : top
    if (r.view) st.view = r.view
    if (!r.ok) {
      setBanner(r.message || '这张卡已失效。', r)
      if (!st.card && r.view && r.view.restore) {
        st.draft = r.view.restore // 卡作废：原话放回输入框，由玩家照眼下的局面重提
        st.verb = 'act'
      }
      render()
      if (!st.card && st.draft) refocus()
      return
    }
    if (st.bannerFloor) setBanner('')
    if (r.kind === 'abandoned' && r.text && !r.replay) {
      st.draft = r.text // 撤回：原话放回输入框
      st.verb = 'act'
      render()
      focusInput()
      // 先撤销旧预告，再在原稿末尾补闭。玩家重新落笔后才按新原文判读。
      if (repair && speechPosition(selectionOf($('v7-text'))).open) {
        $('v7-text').setSelectionRange(r.text.length, r.text.length)
        $('v7-deed').click()
      }
      return
    }
    if (r.kind === 'card') {
      // 收回了要出示／交付的东西，判定或代价随之变了：服务端换了一张新的预告，照新卡再确认
      st.picks = {}
      st.reading = ''
      setBanner(r.message || '')
      render()
      return
    }
    if (r.kind === 'revised') {
      st.draft = r.text || st.lastInput || ''
      st.verb = 'act'
      render()
      focusInput()
      return
    }
    if (r.kind === 'result') { st.selection = null; startStream(r.actionId) }
    render()
    refocus()
  }
  function startStream(actionId) {
    if (st.es) st.es.close()
    st.stream = { actionId, text: '', done: false }
    const es = (st.es = new EventSource(`./api/v7/stream?save=${st.view.save}&action=${actionId}`))
    const paint = () => {
      // 只改这一轮的正文；玩家没往上翻时才跟着滚到底
      const say = $('v7-say'),
        live = $('v7-live')
      if (!say || !live || st.stream.actionId !== actionId) return
      const stick = say.scrollHeight - say.scrollTop - say.clientHeight < 48
      live.innerHTML = esc(st.stream.text) + (st.stream.done ? '' : `<span class="sl-caret"></span>`)
      if (stick) say.scrollTop = say.scrollHeight
    }
    es.onmessage = (e) => {
      if (st.es !== es) return
      let d
      try {
        d = JSON.parse(e.data)
      } catch {
        // lcq-allow: 丢弃单帧坏数据，后续 done 或读档会给完整正文
        return
      }
      if (d.reset) {
        st.stream.text = ''
        paint()
      }
      if (d.t) {
        st.stream.text += d.t
        paint()
      }
      if (d.done) {
        st.stream.text = d.text || st.stream.text
        st.stream.done = true
        es.close()
        st.es = null
        const it = st.view.feed.find((f) => f.t === 'story' && f.actionId === actionId)
        if (it) it.text = st.stream.text
        paint()
        const box = $('sc-box')
        if (box) box.dataset.turnState = 'idle'
      }
    }
    es.onerror = () => {
      if (st.es !== es) return
      es.close()
      st.es = null
      st.stream.done = true
      paint()
    } // 断流不影响已落的账；重进场景会从服务端取回正文
  }
  async function nextStage() {
    if (st.busy || st.card) return
    st.verb = null
    st.look = null
    st.advArm = false
    st.lastInput = ''
    st.selection = null
    st.draft = ''
    st.showTopics = false
    if (st.bannerFloor) setBanner('')
    st.busy = '时辰推移…'
    render()
    const at = boot.at()
    const r = await api('stage', { save: st.view.save, expectedStage: st.view.stage.index })
    if (boot.left(at)) return
    if (needsSync(r)) return reconcile()
    st.busy = ''
    if (r.view) st.view = r.view
    if (!r.ok) setBanner(r.message || '眼下还不能往后走')
    else {
      beginIntro(st.view)
      st.talkTo = null
    }
    render()
  }

  function start() {
    bindMap()
    bindInspect()
    setMode('map')
    window.addEventListener('keydown', (e) => {
      if (e.isComposing || e.keyCode === 229) return
      if (e.key === 'Escape') {
        if (st.modal || st.more) {
          st.modal = null
          st.more = false
          render()
        } else if (st.verb || st.look) {
          st.verb = null
          st.look = null
          render()
        }
        return
      }
      const tag = (document.activeElement && document.activeElement.tagName) || ''
      if (
        (e.key === 'Enter' || e.key === ' ') &&
        st.look &&
        st.mode === 'scene' &&
        !st.modal &&
        !st.more &&
        !e.isComposing &&
        !/^(BUTTON|TEXTAREA|INPUT|SELECT|A)$/.test(tag)
      ) {
        e.preventDefault()
        inspAdvance()
        return
      } // 察看中：与左键点字框一样；焦点在按钮或输入框上时不抢
      if (
        (e.key === 'Enter' || e.key === ' ') &&
        st.mode === 'scene' &&
        !st.modal &&
        !st.verb &&
        !e.isComposing &&
        !/^(INPUT|TEXTAREA|BUTTON)$/.test(tag) &&
        $('intro-next')
      ) {
        e.preventDefault()
        introNext()
      }
    })
    $('scene-view').addEventListener('click', (e) => {
      if ($('intro-next') && e.target.closest('#sc-boxw') && !e.target.closest('button, [data-page]')) introNext()
    })
    loadLocs()
    renderMapBox()
    render()
    const id = new URLSearchParams(location.search).get('v7')
    if (id && id !== '1' && Object.hasOwn(ART, id)) enter(id)
  }
  return { start, st, store, enter, act, resolve, nextStage, setMode }
}
