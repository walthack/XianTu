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
  // 查看时对方的态度档位（颈肩身段按它分文案）：那一态在配置里定了档位（states[态].tier）就用它，没定的用平日算出来的
  const tierFor = (state, tier) => (state && state.tier) || tier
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
  // 对方已经退走（战术映射到 done 那一态）：人不在场了。裁判那边仍记着对方最后站的位置，展示时不再把对方算在任何一处。
  // 与「本幕收束但对方没走」（例如你脱出去、对方被隔在后头）不同：那时对方仍在原处
  const gone = (v) => !!(v && v.field && T.done && (T.byTactic || {})[(v.field.foe || {}).mode] === T.done)
  // 给玩家看的战场：各处「谁在这里」的名单去掉已退走的对方。凡是要把在场名单显示出来或据此换文案的，都读这一份
  function fieldFor(v) {
    const f = v && v.field
    if (!f || !gone(v)) return f || null
    return { ...f, zones: (f.zones || []).map((z) => ({ ...z, here: z.here.filter((n) => n !== v.npc.name) })) }
  }
  // 战场汇总（查看环境时的 {field}）：各处有谁、出口、手边可用与已经用不上的物件、死气。self＝主角在名单里的名字，显示成「你」
  function fieldText(v, self) {
    const f = fieldFor(v)
    if (!f) return ''
    const L = [
      f.zones
        .map(
          (z) =>
            `${z.name}${z.here.length ? `（${z.here.map((n) => (n === self ? '你' : n)).join('、')}在这里）` : ''}${z.hazard ? `，有${z.hazard}` : ''}${z.sight ? `，${z.sight}` : ''}`,
        )
        .join('；') + '。',
    ]
    if (f.exits.length) L.push(f.exits.map((e) => `${e.name}${e.state}`).join('，') + '。')
    const at = (o) => (o.name.includes(o.zone) ? o.name : `${o.zone}的${o.name}`) // 名字里已经带着所在之处的，不再重复一遍
    const ready = f.objects.filter((o) => o.state === '完好'),
      spent = f.objects.filter((o) => o.state !== '完好')
    if (ready.length) L.push('手边可用的：' + ready.map(at).join('、') + '。')
    if (spent.length) L.push('已经用不上的：' + spent.map((o) => `${at(o)}（${o.state}）`).join('、') + '。')
    if (f.qi) L.push(`此地死气${f.qi.field === '无' ? '全无' : `很${f.qi.field}`}，你体内蓄着 ${f.qi.held}。`)
    return L.join('')
  }
  // 对方眼下所在的区域，给查看热区按「对方在不在这一处」换文案用（热区的 thing 写区域名，states 的键是配置里的 foeHere）。
  // 已退走的不在任何一处；本幕收束但对方没走的，仍在原处
  function foeAt(v) {
    const f = T.foeHere && fieldFor(v),
      z = f && (f.zones || []).find((z) => z.here.includes(v.npc.name))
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
  return { STATES, stateFor, exprFor, showFor, tierFor, gone, fieldFor, fieldText, foeAt, gradeFor, cssVars }
}
