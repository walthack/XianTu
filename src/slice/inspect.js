export function createInspect(D, B) {
  const ALPHA_MIN = B.inspect.alphaMin

  const HUMANOID = B.inspect.humanoid

  const CHARS = B.inspect.chars

  const SCENES = B.inspect.scenes
  const BG_CAP = '四下又看了一圈。眼下再细看，也发现不了新的内容了。'
  const HOT_CAP = '{name}已经看得够仔细了。眼下再细看，也发现不了新的内容了。'

  const clampI = (i, n) => Math.max(0, Math.min(i | 0, n - 1))
  const inRect = (r, u, v) => u >= r[0] && u <= r[2] && v >= r[1] && v <= r[3]
  const inRects = (rs, u, v) => (rs || []).some((r) => inRect(r, u, v))
  const fill = (t, vars) =>
    String(t == null ? '' : t).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] != null ? vars[k] : ''))
  const slotOf = (clock) =>
    String(clock || '')
      .split('·')
      .pop()

  function mergeZone(base, over) {
    if (!over) return base
    const out = { ...base, ...over }
    const bt = base && base.text,
      ot = over.text
    if (ot && !Array.isArray(ot)) out.text = { ...(Array.isArray(bt) ? { neutral: bt } : bt || {}), ...ot }
    if (ot && !over.threat) delete out.threat // 人物自己写了这一处的文案：通用的危机态文案不再盖上来
    return out
  }
  // 危机态（追击、交战、脱险……见 threat.js）：部位、场景、热区都可以带一份 threat: { 态: { 要换的字段 } }，眼下是哪一态就盖哪一份。
  // 正文若两边都按神情分（{ 神情: [层] }），按神情合并：那一态只写要换的神情，没写的神情沿用原有那一套
  const byExpr = (x) => !!x && !Array.isArray(x) && typeof x === 'object'
  // 按神情分的正文眼下选中的是哪一份：这一神情的；沉醉没有就读笑脸；再没有读平常的。正文与已看层数的键都用它
  const exprKey = (text, expr) =>
    text[expr] ? expr : expr === 'bliss' && text.happy ? 'happy' : text.neutral ? 'neutral' : Object.keys(text)[0]
  const byThreat = (def, threat) => {
    const o = def && def.threat && threat && def.threat[threat]
    if (!o) return def
    return byExpr(def.text) && byExpr(o.text) ? { ...def, ...o, text: { ...def.text, ...o.text } } : { ...def, ...o }
  }
  // 热区对着战场里的一件东西（thing＝视图里的物件名、出口名，或区域名）时，可以按它眼下的状态（已毁、已用、封死……；区域是「对方在此」）换文案：states: { 状态: { 要换的字段 } }
  const byThing = (def, things) => {
    const o = def && def.thing && def.states && things && def.states[things[def.thing]]
    return o ? { ...def, ...o } : def
  }
  function charCfg(id, sceneId, stage) {
    const sc = SCENES[sceneId],
      stg = sc ? sc.stages[clampI(stage, sc.stages.length)] : null
    const layers = [CHARS[id], stg && stg.chars && stg.chars[id]].filter(Boolean)
    const cfg = {
      id,
      body: HUMANOID.body,
      special: [],
      head: HUMANOID.head,
      hands: HUMANOID.hands,
      neck: HUMANOID.neck,
      attire: HUMANOID.attire,
      figure: HUMANOID.figure,
      cap: HUMANOID.cap,
      custom: !!CHARS[id],
    }
    for (const L of layers) {
      for (const z of ['head', 'hands', 'neck', 'attire', 'figure']) cfg[z] = mergeZone(cfg[z], L[z])
      if (L.special) cfg.special = L.special
      if (L.cap) cfg.cap = L.cap
      if (L.body) cfg.body = L.body
    }
    return cfg
  }
  const TIERS = B.inspect.tiers,
    PACT_RE = /定约|盟约/
  function tierFor(view) {
    const v = view || {},
      rel = String((v.npc && v.npc.relation) || ''),
      will = (Array.isArray(v.attitudes) ? v.attitudes : []).map((a) => a && a.value)
    if (v.expr === 'angry') return 'cold'
    if (v.expr === 'bliss') return 'warm'
    if (will.includes('愿配合') || PACT_RE.test(rel)) return 'warm'
    if (v.field || will.includes('拒绝') || (rel === '敌对' && !will.includes('议价'))) return 'cold'
    return 'plain'
  }
  function neckDef(def, t, v) {
    const k = v && TIERS.includes(v.tier) && (!v.npc || v.npc === t.id) ? v.tier : 'plain',
      o = def && def.tiers && def.tiers[k]
    return o ? { ...def, ...o } : def
  }
  // 只用实际显示的全身立绘覆盖范围。未配该图时沿用危机态或常态范围，文案仍按危机态取。
  function zoneAt(cfg, u, v, threat, lead) {
    for (const s of cfg.special || []) if (inRects(s.rects, u, v)) return { zone: `special:${s.id}`, def: s }
    for (const zone of ['head', 'hands', 'neck']) {
      const def = byThreat(cfg[zone], threat)
      if (!def) continue
      const rects = lead && def.rectsByLead?.[lead]
      if (inRects(rects || def.rects, u, v)) return { zone, def: rects ? { ...def, rects } : def }
    }
    return { zone: 'attire', def: byThreat(cfg.attire, threat) }
  }
  function sceneCfg(sceneId, stage, clock, threat, things) {
    const sc = SCENES[sceneId],
      cast = D.CAST[sceneId],
      at = (x) => (Array.isArray(x) ? x[clampI(stage, x.length)] : x)
    const stg = byThreat(sc ? sc.stages[clampI(stage, sc.stages.length)] : null, threat)
    const slot = slotOf(clock)
    const hotspots = (sc ? sc.hotspots || [] : [])
      .filter(
        (h) =>
          !h.when ||
          ((!h.when.stages || h.when.stages.includes(stage)) && (!h.when.slots || h.when.slots.includes(slot))),
      )
      .map((h) => byThing(byThreat(h, threat), things))
    return {
      name: (stg && stg.name) || (cast && at(cast.env.label)) || '四周',
      bg: stg ? stg.bg : null,
      cap: (stg && stg.cap) || BG_CAP,
      hotspots,
      custom: !!stg,
    }
  }

  function imgPoint(box, nat, fit, pos, x, y) {
    if (!box || !nat || !(box.width > 0) || !(box.height > 0) || !(nat.w > 0) || !(nat.h > 0)) return null
    const kx = box.width / nat.w,
      ky = box.height / nat.h
    let sx = kx,
      sy = ky
    if (fit === 'cover') sx = sy = Math.max(kx, ky)
    else if (fit === 'contain') sx = sy = Math.min(kx, ky)
    else if (fit === 'none') sx = sy = 1
    const dw = nat.w * sx,
      dh = nat.h * sy
    const ox = (box.width - dw) * pos[0],
      oy = (box.height - dh) * pos[1]
    const px = x - box.left,
      py = y - box.top
    if (px < 0 || py < 0 || px > box.width || py > box.height) return null // 被元素框裁掉的部分看不见，不算
    const u = (px - ox) / dw,
      v = (py - oy) / dh
    return u < 0 || v < 0 || u > 1 || v > 1 ? null : [u, v]
  }
  function imgRect(box, nat, fit, pos, r) {
    const kx = box.width / nat.w,
      ky = box.height / nat.h
    let sx = kx,
      sy = ky
    if (fit === 'cover') sx = sy = Math.max(kx, ky)
    else if (fit === 'contain') sx = sy = Math.min(kx, ky)
    else if (fit === 'none') sx = sy = 1
    const dw = nat.w * sx,
      dh = nat.h * sy,
      ox = (box.width - dw) * pos[0],
      oy = (box.height - dh) * pos[1]
    return { left: ox + r[0] * dw, top: oy + r[1] * dh, width: (r[2] - r[0]) * dw, height: (r[3] - r[1]) * dh }
  }

  const nameOf = (id) => (D.PEOPLE[id] || {}).name || '那人'
  function hitTest(o) {
    const { scene, stage, clock, x, y } = o
    for (const f of o.figs || []) {
      if (f.clip && (x < f.clip.left || x > f.clip.right || y < f.clip.top || y > f.clip.bottom)) continue
      if (f.sil) {
        if (f.hit && f.hit(x, y))
          return { key: `char:${f.id}:figure`, kind: 'char', id: f.id, zone: 'figure', label: nameOf(f.id), fig: f }
        continue
      }
      const p = imgPoint(f.box, f.nat, f.fit, f.pos, x, y)
      if (!p) continue
      const cfg = charCfg(f.id, scene, stage),
        a = f.alpha ? f.alpha(p[0], p[1]) : null
      if (a == null ? !inRect(cfg.body, p[0], p[1]) : a <= ALPHA_MIN) continue // 透明：穿到下一层
      const z = zoneAt(cfg, p[0], p[1], o.threat, f.lead)
      return {
        key: `char:${f.id}:${z.zone}`,
        kind: 'char',
        id: f.id,
        zone: z.zone,
        label: `${nameOf(f.id)}${z.def.tag ? `·${z.def.tag}` : ''}`,
        rects: z.def.rects || null,
        fig: f,
      }
    }
    const p = o.pic ? imgPoint(o.pic.box, o.pic.nat, 'cover', [0.5, 0.5], x, y) : null
    if (!p) return null
    const sc = sceneCfg(scene, stage, clock, o.threat, o.things)
    for (const h of sc.hotspots)
      if (inRects(h.rects, p[0], p[1]))
        return { key: `scene:${h.id}`, kind: 'hot', id: h.id, label: h.name, rects: h.rects }
    return { key: 'scene:bg', kind: 'bg', label: sc.name }
  }

  const NOBODY = [
    '你打量了对方一眼，一时看不出什么。',
    '再看一眼，对方身上仍没有特别惹眼的地方。',
    '看得再久，这个人也只是寻常模样，没有值得记下的东西。',
  ] // 连人物资料都没有：给几句通用的，不留空
  const tidy = (arr, vars, fb) => {
    const out = [...new Set((arr || []).map((x) => fill(x, vars)).filter(Boolean))]
    return out.length ? out : [fb]
  }
  const poseText = (source, lead, expr) => {
    const pose = source?.textByLead?.[lead]
    return byExpr(pose) ? pose[expr] : pose
  }
  // 正文和计层共用同一次选择。危机态可以只配图文；沿用部位或态度档原文时，也沿用那里的图文。
  function charCopy(def, t, v) {
    const active = byThreat(def, v.threat)
    const state = def.threat?.[v.threat]
    const expr = byExpr(active.text) ? exprKey(active.text, v.expr) : null
    const merged = byExpr(def.text) && byExpr(state?.text)
    const lead = t.fig?.lead
    const statePose = poseText(state, lead, expr)
    const useState = !!statePose || (merged ? expr in state.text : state?.text != null)
    const layers = useState ? statePose : poseText(def, lead, expr)
    const th = useState ? `|${v.threat}${merged ? ':' + expr : ''}` : ''
    return {
      text: layers || (expr ? active.text[expr] : active.text),
      cap: active.cap,
      suffix: layers ? `${th}|${lead}` : th,
    }
  }
  function layersFor(t, v, vars) {
    const stage = v.stage
    if (t.kind === 'char') {
      const p = D.PEOPLE[t.id] || {},
        cfg = charCfg(t.id, v.scene, stage),
        cast = D.CAST[v.scene]
      const w = cast && cast.who.find((x) => x.id === t.id),
        look = w ? (Array.isArray(w.look) ? w.look[clampI(stage, w.look.length)] : w.look) : ''
      const pv = {
        name: p.name || '那人',
        she: p.she || '对方',
        role: p.role || '',
        brief: p.brief || '',
        look: look || p.brief || '',
        ...vars,
      }
      let def = t.zone.startsWith('special:')
        ? cfg.special.find((s) => `special:${s.id}` === t.zone) || cfg.attire
        : cfg[t.zone] || cfg.attire
      if (t.zone === 'neck') def = neckDef(def, t, v) // 颈肩身段按态度档位取文案与封顶提示
      const copy = charCopy(def, t, v)
      const cap = fill(copy.cap || cfg.cap, pv)
      if (!D.PEOPLE[t.id]) return { layers: NOBODY, cap }
      return { layers: tidy(copy.text, pv, `${pv.name}，${pv.role}。${pv.brief}`), cap }
    }
    const sc = sceneCfg(v.scene, stage, v.clock, v.threat, v.things)
    if (t.kind === 'hot') {
      const h = sc.hotspots.find((x) => x.id === t.id) || {}
      return {
        layers: tidy(h.text, vars, `${t.label}。眼下看不出特别之处。`),
        cap: fill(h.cap || HOT_CAP, { name: h.name || t.label }),
      }
    }
    if (sc.bg) return { layers: tidy(sc.bg, vars, '四下看了一圈，一时没有特别惹眼的东西。'), cap: sc.cap }
    const cast = D.CAST[v.scene],
      intro = (D.INTRO[v.scene] || [])[clampI(stage, (D.INTRO[v.scene] || []).length || 1)] || {}
    const env = cast && cast.env.text ? cast.env.text[clampI(stage, cast.env.text.length)] : ''
    return {
      layers: tidy([env || intro.scene, intro.now], vars, '四下看了一圈，一时没有特别惹眼的东西。'),
      cap: sc.cap,
    }
  }
  const depthFor = (t, v, vars) => layersFor(t, v || {}, vars).layers.length
  function textFor(t, n, v, vars) {
    const L = layersFor(t, v, vars)
    return n > L.layers.length ? L.cap : L.layers[Math.max(1, n | 0) - 1]
  }

  const scopeKey = (v) => `${v.scene}|${v.stage}|${v.clock}`
  // 已看层数的键。只有这一处的文案真的跟着危机态（或物件状态）换了一套，才分开计数；文案没变的目标换了状态也接着原来的层数
  function seenKey(t, v) {
    const sc = SCENES[v.scene]
    let def = null
    if (t.kind === 'char') {
      const cfg = charCfg(t.id, v.scene, v.stage)
      def = t.zone.startsWith('special:') ? null : t.zone === 'neck' ? neckDef(cfg.neck, t, v) : cfg[t.zone]
      return `${scopeKey(v)}|${t.key}${def ? charCopy(def, t, v).suffix : ''}`
    } else if (sc)
      def =
        t.kind === 'hot' ? (sc.hotspots || []).find((h) => h.id === t.id) : sc.stages[clampI(v.stage, sc.stages.length)]
    const swaps = (o) => !!o && (o.text != null || o.bg != null) // 只换了名字、范围、反应而正文没换的，不分开计
    const o = def && def.threat && v.threat && def.threat[v.threat]
    const th = swaps(o) ? `|${v.threat}` : ''
    const thing =
      def && def.thing && def.states && v.things && swaps(def.states[v.things[def.thing]]) ? `|${v.things[def.thing]}` : ''
    return `${scopeKey(v)}|${t.key}${th}${thing}`
  }
  function look(seen, t, v, vars) {
    const k = seenKey(t, v),
      had = seen[k] || 0,
      L = layersFor(t, v, vars),
      depth = L.layers.length,
      capped = had >= depth
    if (!capped) seen[k] = had + 1
    const n = capped ? depth + 1 : had + 1
    return {
      n,
      capped,
      title: `查看 · ${t.kind === 'char' ? nameOf(t.id) : t.label}`,
      text: capped ? L.cap : L.layers[n - 1],
    }
  }

  function advance(seen, cur, v, vars) {
    return !cur || !cur.t || cur.capped || cur.n > depthFor(cur.t, v, vars) ? null : look(seen, cur.t, v, vars)
  }
  function reactFor(t, n, v) {
    if (!t || t.kind !== 'char' || t.zone !== 'neck') return ''
    const r = byThreat(neckDef(charCfg(t.id, v.scene, v.stage).neck, t, v), v.threat).react || [] // 与正文读同一份定义
    return r[Math.min(n, r.length) - 1] || ''
  }

  const CANVAS = B.inspect.canvas
  function fitScale(vw, vh) {
    const k = Math.min(vw / CANVAS.w, vh / CANVAS.h)
    return { k, left: (vw - CANVAS.w * k) / 2, top: (vh - CANVAS.h * k) / 2 }
  }

  return {
    ALPHA_MIN,
    HUMANOID,
    CHARS,
    SCENES,
    CANVAS,
    charCfg,
    zoneAt,
    sceneCfg,
    imgPoint,
    imgRect,
    hitTest,
    textFor,
    layersFor,
    depthFor,
    scopeKey,
    seenKey,
    look,
    advance,
    reactFor,
    tierFor,
    TIERS,
    fitScale,
  }
}
