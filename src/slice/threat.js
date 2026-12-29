// 危机态：这一拍眼下是在追击、交战、被牵制，还是已经脱险。
// 只读玩家视图里已有的字段（战场视图 field、对方战术 foe.mode、对方身上已公开的状态 foe.status、本幕是否收束、时钟时段）；
// 哪种战术／状态算哪一态、每一态显示什么，都写在 mod-kit/slice8095/presentation.json 的 threat／timeOfDay 里，这里不认具体场名。
// 当幕美术配置（presentation.json 的 art[场].threat[态]）可以按态换全身立绘键 lead、背景键 bg，改状态牌文字 label／status；留空就用原来的。
export function createThreat(B) {
  const T = B.threat || {},
    STATES = T.states || {},
    DAY = B.timeOfDay || {}
  const filled = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, x]) => x !== '' && x != null))
  const pick = (id, art) => (id && STATES[id] ? { id, ...STATES[id], ...filled(((art && art.threat) || {})[id]) } : null)
  const slotOf = (clock) =>
    String(clock || '')
      .split('·')
      .pop()
  // 没有战场视图（寻常对话、战后叙话）就没有危机态；本幕已经收束的走 done 那一态。
  // 对方已退走（战术映射到 done 那一态）同样算脱险；其后才看对方身上有没有阻住追击的状态（byStatus），最后才按战术。
  function stateFor(v, art) {
    const f = v && v.field
    if (!f || v.ending) return null
    if (v.stage && v.stage.done) return pick(T.done, art)
    const foe = f.foe || {},
      byTactic = (T.byTactic || {})[foe.mode]
    if (byTactic && byTactic === T.done) return pick(byTactic, art)
    const tag = (foe.status || []).find((s) => (T.byStatus || {})[s])
    return pick(tag ? T.byStatus[tag] : byTactic, art)
  }
  // 危机态里把「待机」那几档神情换成更贴近的现成表情；裁判给了别的神情就照旧
  const exprFor = (state, expr) => (state && state.expr && state.expr[expr]) || expr
  // 这一拍画面上实际用的图与神情：全身立绘键、背景键先看当幕按态配的，没配回落到原图；
  // 神情先定候选（查看时对方的反应 react，否则后端给的），再过一次危机态映射
  function showFor(v, art, react) {
    const a = art || {},
      bgs = a.bg || [],
      state = stateFor(v, a)
    return {
      state,
      lead: (state && state.lead) || a.lead || '',
      bg: (state && state.bg) || bgs[Math.min(v.stage.index, bgs.length - 1)] || '',
      expr: exprFor(state, react || v.expr),
    }
  }
  // 对方眼下所在的区域，给查看热区按「对方在不在这一处」换文案用（热区的 thing 写区域名，states 的键是配置里的 foeHere）。
  // 已脱险那一态不算在场：对方已经退走，或已经被甩在后头
  function foeAt(v, art) {
    const s = stateFor(v, art),
      z = s && s.id !== T.done && T.foeHere && (v.field.zones || []).find((z) => z.here.includes(v.npc.name))
    return z ? { [z.name]: T.foeHere } : {}
  }
  // 背景键的变体后缀（xx__night）对不上此刻时段时，回落到这一时段的调色；对得上或白天返回空
  function gradeFor(bg, clock) {
    const d = DAY[slotOf(clock)]
    if (!d || !bg) return ''
    return (d.variants || []).includes(String(bg).split('__')[1] || '') ? '' : d.grade || ''
  }
  // 数值（暗角、色调、脉动、立绘滤镜、调色）来自 tuning.json 的 presentation，原样变成样式变量
  const cssVars = (group, key) =>
    Object.entries(((B.fx || {})[group] || {})[key] || {}).map(([k, v]) => [`--sl-${group}-${k}`, String(v)])
  return { STATES, stateFor, exprFor, showFor, foeAt, gradeFor, cssVars }
}
