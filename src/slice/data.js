export function createData(B) {
  const JK = B.cities[0],
    LY = B.cities[1]

  const NATIONS = B.nations
  const NATION_FIX = B.displayNation

  const BRIEF = B.locationBrief

  const ROUTES = B.decorRoutes

  const CITY = B.city

  const ART = B.art
  const EVENT_CG = {
    'v7:yunruyao': [{ image: 'art/events/v7_cold_night_vow.jpg', title: '寒夜私定' }],
    'v7:sudaji': [
      { image: 'art/events/v7_courtyard_breakthrough.jpg', title: '程宅内院突围' },
      { image: 'art/events/v7_mochou_rescue.jpg', title: '莫愁湖畔·援军退敌' },
    ],
    'v7:lvji_tent': [{ image: 'art/events/v7_lvji_tent_visit.jpg', title: '吕冀营帐探伤' }],
  }
  const OPEN = B.open
  const EXTRA = B.extra // 另外两段练手用的段落：只在「更多」里留入口

  const GOAL = B.goal
  const goalFor = (scene, stage) => {
    const g = GOAL[scene]
    return g ? { arc: g.arc, step: g.step[Math.min(Math.max(0, stage | 0), g.step.length - 1)] } : null
  }

  const INTRO = B.intro

  const PEOPLE = B.people
  const FACTIONS = B.factions

  const CAST = B.cast

  const TOPICS = B.topics

  const EXPRS = B.exprs
  const exprChain = (id, expr) => {
    const p = PEOPLE[id],
      e = EXPRS.includes(expr) ? expr : 'neutral'
    if (!p || !p.expr) return []
    return e === 'bliss' ? (p.bliss ? ['bliss', 'happy'] : ['happy']) : [e]
  }

  const standChain = (id, expr) => {
    const p = PEOPLE[id],
      st = p && p.stand,
      e = EXPRS.includes(expr) ? expr : 'neutral'
    if (!st || st.main === false || !st.dir || !Array.isArray(st.has)) return []
    return [...new Set(e === 'bliss' ? ['bliss', 'happy', 'neutral'] : [e, 'neutral'])].filter((k) =>
      st.has.includes(k),
    )
  }
  const SLOTS = { left: 0, center: 0.5, right: 1 }
  const num = (v, d, lo, hi) => {
    const n = Number(v)
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d
  }
  const standPos = (scene, id) => {
    const o = { ...((PEOPLE[id] || {}).stand || {}), ...((ART[scene] || {}).stand || {}) },
      slot = o.slot in SLOTS ? o.slot : 'right'
    return {
      slot,
      x: SLOTS[slot],
      dx: num(o.dx, 0, -100, 100),
      dy: num(o.dy, 0, -100, 100),
      scale: num(o.scale, 1, 0.2, 3),
    }
  }

  const rollDetail = (roll) => {
    if (!roll) return ''
    const mod = Number(roll.mod) || 0
    return `${roll.stat} ${roll.face}${mod < 0 ? '-' : '+'}${Math.abs(mod)}＝${roll.total} / 难度 ${roll.dc}`
  }

  return {
    GOAL,
    goalFor,
    rollDetail,
    standChain,
    standPos,
    JK,
    LY,
    NATIONS,
    NATION_FIX,
    BRIEF,
    ROUTES,
    CITY,
    ART,
    EVENT_CG,
    OPEN,
    EXTRA,
    INTRO,
    PEOPLE,
    FACTIONS,
    CAST,
    TOPICS,
    EXPRS,
    exprChain,
  }
}
