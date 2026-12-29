// 危机态：这一拍眼下是在追击、交战，还是已经脱险。
// 只读玩家视图里已有的字段（战场视图 field、对方战术 foe.mode、本幕是否收束、时钟时段）；
// 哪种战术算哪一态、每一态显示什么，都写在 mod-kit/slice8095/presentation.json 的 threat／timeOfDay 里，这里不认具体场名。
export function createThreat(B) {
  const T = B.threat || {},
    STATES = T.states || {},
    DAY = B.timeOfDay || {}
  const pick = (id) => (id && STATES[id] ? { id, ...STATES[id] } : null)
  const slotOf = (clock) =>
    String(clock || '')
      .split('·')
      .pop()
  // 没有战场视图（寻常对话、战后叙话）就没有危机态；本幕已经收束的走 done 那一态
  function stateFor(v) {
    const f = v && v.field
    if (!f || v.ending) return null
    if (v.stage && v.stage.done) return pick(T.done)
    return pick((T.byTactic || {})[f.foe && f.foe.mode])
  }
  // 危机态里把「待机」那几档神情换成更贴近的现成表情；裁判给了别的神情就照旧
  const exprFor = (state, expr) => (state && state.expr && state.expr[expr]) || expr
  // 背景键的变体后缀（xx__night）对不上此刻时段时，回落到这一时段的调色；对得上或白天返回空
  function gradeFor(bg, clock) {
    const d = DAY[slotOf(clock)]
    if (!d || !bg) return ''
    return (d.variants || []).includes(String(bg).split('__')[1] || '') ? '' : d.grade || ''
  }
  // 数值（暗角、色调、脉动周期、调色）来自 tuning.json 的 presentation，原样变成样式变量
  const cssVars = (group, key) =>
    Object.entries(((B.fx || {})[group] || {})[key] || {}).map(([k, v]) => [`--sl-${group}-${k}`, String(v)])
  return { STATES, stateFor, exprFor, gradeFor, cssVars }
}
