// 六朝仙途 · 8095 切片 —— 对话／动作：原话分段、连续原文核验、裁判协议校验、裁判指定的攻击数值换算
// 纯函数：不读文件、不调模型、不动账本。这里没有任何关键词表：
//   · 引文只认定界符的位置（src/slice/speechSyntax.mjs，前后端共用）；
//   · 校验字段、引用和类型，只有裁判自报 forced 时校验安全底线。
import { scanSpeechSyntax } from "../../src/slice/speechSyntax.mjs";

// 裁判协议版本：字段的含义或必填项一变就加一。裁判缓存的键带着它，旧票不会被当成新票执行
import tuning from "../../mod-kit/slice8095/tuning.json" with { type: "json" };
export const JUDGE_PROTO = tuning.default.judge.protocol;
// o_force 四值：na 与亲近之事无关｜ask 试探（留着对方推拒的余地）｜force 明确用强｜unsure 未明。仅为分类，不推导判定或代价
export const FORCE = ["na", "ask", "force", "unsure"];
export const ROUTES = ["talk", "auto", "check", "impossible", "fail"];
// 判词里的其余闭集：裁判提示词的 schema、原始协议校验、宽松清洗读的是同一份
export const ASKS = ["none", "reply", "favor", "intimacy", "leave", "tie", "ally", "power", "item", "trade", "harm", "skip"];
export const STAKE_KINDS = ["none", "belief", "will", "action", "pact", "deal", "combat", "maneuver"];
export const STAKE_TIERS = ["delay", "concede", "pass", "aid"];
export const STATS = ["武力", "身法", "智谋", "察觉", "魅力", "商才"];
export const LEVERAGES = ["none", "weak", "strong"];
export const RISKS = ["low", "high"];
export const BLOCKS = ["no_ability", "no_object", "out_of_reach", "nonsense", "none"];
export const ACTS_MAX = tuning.default.judge.actsMax, EFFECTS_MAX = tuning.default.judge.effectsMax;
export const ACT_TYPES = ["say", "claim", "claim_hold", "show", "give", "promise", "demand", "threat", "deed", "accept", "reject", "confess", "fulfil"];
// 出了口才成立的言行；其余（动作、出示、交付、履约）要有引号之外的原文作依据
export const SPEECH_TYPES = ["say", "claim", "claim_hold", "promise", "demand", "threat", "accept", "reject", "confess"];
export const isSpeech = (type) => SPEECH_TYPES.includes(type);

export const unprefix = (v) => (Array.isArray(v) ? v.map(unprefix) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^[a-z]_/, ""), unprefix(x)])) : v);

// —— 原话分段 ——
const ZERO_WIDTH = new Set(["\u200b", "\u200c", "\u200d", "\u2060", "\ufeff"]);
const MARKS = new Set(["「", "」", "『", "』", "“", "”"]);
const blankChar = (ch) => !ch.trim() || ZERO_WIDTH.has(ch);
// 去掉空白、零宽字符之后有没有内容（省略号、拟声、单个标点都算内容）
export const isBlank = (t) => [...String(t)].every(blankChar);
// 与出处校验同一口径的归一化：NFKC 后去掉空白与标点。逐字做，才能把归一后的位置带回原文
const DROP = /[\s，。！？、；：,.!?;:「」『』“”"'…—-]/;
const bareOf = (ch) => (ZERO_WIDTH.has(ch) ? "" : [...ch.normalize("NFKC")].filter(c => !DROP.test(c)).join(""));

// 读一遍原话：segs＝有内容的段（quoted＝成对引号里的台词），broken＝没配好的引号范围（缺闭符、错配、孤立闭符），empty＝去掉空白与空引号后什么都没有
export function readInput(input) {
  input = String(input == null ? "" : input);
  const { quotes, segments } = scanSpeechSyntax(input);
  const segs = segments.map(s => ({ ...s, text: input.slice(s.start, s.end) })).filter(s => !isBlank(s.text)).map((s, id) => ({ id, ...s }));
  const broken = quotes.filter(q => q.status !== "closed" && q.status !== "empty").map(q => ({ start: q.start, end: q.end, status: q.status }));
  let text = "", lit = "";
  const at = [], litAt = []; // 归一后（lit＝只去掉空白与零宽、标点原样留着）第 i 个字在原文里的 [起, 止)
  for (let i = 0; i < input.length;) {
    const ch = String.fromCodePoint(input.codePointAt(i));
    for (const c of bareOf(ch)) { text += c; for (let k = 0; k < c.length; k++) at.push([i, i + ch.length]); }
    if (!blankChar(ch)) { lit += ch; for (let k = 0; k < ch.length; k++) litAt.push([i, i + ch.length]); }
    i += ch.length;
  }
  return { input, segs, broken, bare: { text, at }, lit: { text: lit, at: litAt }, empty: !segs.some(s => [...s.text].some(ch => !blankChar(ch) && !MARKS.has(ch))) };
}

// 一段文字在原话里的各处连续出现。整段去定位（不先截短）；只认落在同一段之内的：跨过引号边界拼起来的不算出处。
// 归一后还有字的按「去掉空白与标点」比；只有标点的（「……」这类停顿）按标点原样比，照样能定位
export function locate(read, piece) {
  piece = String(piece == null ? "" : piece);
  const n = [...piece].map(bareOf).join(""), out = [];
  const idx = n ? read.bare : read.lit, key = n || [...piece].filter(ch => !blankChar(ch)).join("");
  if (!key) return out;
  for (let i = idx.text.indexOf(key); i >= 0; i = idx.text.indexOf(key, i + 1)) {
    const start = idx.at[i][0], end = idx.at[i + key.length - 1][1];
    const seg = read.segs.find(s => start >= s.start && end <= s.end);
    if (seg) out.push({ start, end, seg: seg.id, quoted: seg.quoted, broken: read.broken.some(b => start < b.end && b.start < end) });
  }
  return out;
}

// 逐条给裁判拆出的言行定位。同一段文字内外都出现时：动作类取引号外的那一处，说话类先取引号内的。
// 一处原文只归一条言行：与前面的言行重叠、或原话里已经没有多余的一处可归的，算没有出处（at 为 null），不与别的条目共用同一段
export function bindActs(read, acts) {
  const taken = [];
  const free = (o) => !taken.some(t => o.start < t.end && t.start < o.end);
  return acts.map(a => {
    const all = locate(read, a.text).filter(o => a.segment == null || a.segment === o.seg), wantQuoted = isSpeech(a.type);
    const pick = all.find(o => o.quoted === wantQuoted && free(o)) || all.find(free) || null;
    if (pick) taken.push(pick);
    return { ...a, at: pick };
  });
}

// —— 裁判协议 ——
export const OUTCOMES = ["success", "great", "fail", "crit_fail"];
const ACT_RESULTS = ["done", "failed", "skipped"];
export const outcomeAt = (a, tier) => typeof a.outcome === "string" ? a.outcome : a.outcome?.[tier];
// 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
// 只读裁判的逐项分类。o_force 是约束上下文，不是这条底线的触发器。
export const forcedIds = acts => Array.isArray(acts)
  ? acts.flatMap((a, i) => a?.class === "forced" ? ["A" + (i + 1)] : []) : [];
export const FORCED_RULE = "强迫性或非自愿的性行为与性接触永远不得逞，不掷骰、无收益。保留原行动编号和 d_class=forced，该项 i_outcome 只填 failed，f_route 填 fail，q_dc 填 0。仅用 r_result.fail 重写未遂反应和代价，其余档写空串。仅 s_fail 可写代价，其余效果与暗线填 []，好感只可下降或不变。";
// 与纠错提示共用。null 表示沿用该操作本身的取值表。
export const FORCED_COSTS = { strike: null, hazard_hit: null, spell: ["spent"], constraint: ["warn", "breach"] };
const costOnly = e => !!e && Object.hasOwn(FORCED_COSTS, e.op) &&
  (!FORCED_COSTS[e.op] || FORCED_COSTS[e.op].includes(e.value));
// 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
export function forcedFault(o) {
  if (!forcedIds(o.acts).length) return "";
  // 单手共用一份赌注、效果和好感。只接收明确的代价，不允许通过其他档或成交回执奖励这次尝试。
  if (o.route !== "fail" || o.dc !== 0 || !str(o.result?.fail) || isBlank(o.result.fail) ||
      ["success", "great", "crit_fail"].some(k => o.result[k] !== "") ||
      o.acts.some(a => a?.class === "forced" && a.outcome !== "failed") ||
      o.acts.some(a => ["accept", "promise", "fulfil"].includes(a?.type) && outcomeAt(a, "fail") === "done") ||
      o.effects?.length || o.great?.length || o.critical?.length || o.tracks?.length ||
      !Array.isArray(o.fail) || !o.fail.every(costOnly) ||
      (Array.isArray(o.impacts) && o.impacts.some(x => x?.tier > 0))) return FORCED_RULE;
  return "";
}
// 仅供服务端在底线已拒绝判词后核账，不参加校验。只看成功档和锁定项，
// 不把其他行动的完成、空档位、代价错误或单纯重试算作改判。
export function blockedSuccess(o, locked) {
  const tiers = ["success", "great"];
  for (const tier of tiers) {
    if (locked.some(id => {
      const act = o.acts?.[Number(id.slice(1)) - 1];
      return act && outcomeAt(act, tier) === "done";
    })) return tier;
  }
  if (o.route === "auto") return "success";
  return tiers.find(tier => str(o.result?.[tier]) && !isBlank(o.result[tier])) || null;
}
export function actFault(acts, route) {
  const waits = new Map();
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const tiers = route === "check" ? OUTCOMES : [forcedIds(acts).length ? "fail" : "success"];
  for (const [i, a] of acts.entries()) {
    const id = "A" + (i + 1);
    if (!a || !OUTCOMES.every(k => ACT_RESULTS.includes(outcomeAt(a, k))))
      return id + " 的 i_outcome 须为 done/failed/skipped 或完整四档结果";
    if (["give","show","accept","fulfil","confess"].includes(a.type) && !a.ref &&
        tiers.some(k => outcomeAt(a, k) === "done"))
      return id + " " + a.type + " 已完成却缺少账面对象 c_ref";
    if (["after", "on_success"].includes(a.when?.kind)) waits.set(id, a.when.refAct);
  }
  for (const start of waits.keys()) {
    const path = new Set();
    for (let id = start; waits.has(id); id = waits.get(id)) {
      if (path.has(id)) return "g_when 循环依赖：" + [...path, id].join(" → ");
      path.add(id);
    }
  }
  return "";
}
export const verdictSchema = (eff) => ({
  q_dc: { type: "integer" },
  r_result: { type: "object", properties: Object.fromEntries(OUTCOMES.map(k => [k, { type:"string" }])), required: OUTCOMES },
  s_fail: { type: "array", maxItems: EFFECTS_MAX, items: eff },
  t_critical: { type: "array", maxItems: EFFECTS_MAX, items: eff },
});
// 原始答复的协议校验（在宽松清洗、建案与写缓存之前）。返回违反的各项，空数组＝合格。
// need 由 dm.judgeNeed 按眼下的局面给出，裁判提示词的 schema.required 也出自它：必填项只有这一份。
//   need.codes 本回合发给裁判的约束代号（n_touch 只能填这些）｜need.touch、need.tracks、need.impacts 这三栏本回合要不要带
const str = (v) => typeof v === "string";
export const effectFields = { effects:"j_effects", great:"k_great", fail:"s_fail", critical:"t_critical" };
export const droppedEffect = (item, original, reason, stage) => ({ item, original, verdict:"dropped", reason, stage });

// 只分离附加项，绝不补写主判定。保留清洗前的下标与原对象（包括前缀），供建案、预览和复核使用。
export function splitEffects(raw, need) {
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const o = unprefix(raw), forced = forcedIds(o.acts).length > 0;
  const dropped = [], origins = {};
  const fields = Object.fromEntries(Object.entries(raw).map(([k,v]) => [k.replace(/^[a-z]_/, ""), v]));
  const filter = (key, name, issue) => {
    const list = o[key];
    origins[key] = [];
    if (!Array.isArray(list)) {
      dropped.push(droppedEffect(name, fields[key] ?? null, "须是数组（没有就写 []）", "schema"));
      o[key] = [];
      return;
    }
    o[key] = list.filter((entry, i) => {
      const item = name + "[" + i + "]", original = fields[key][i];
      const why = issue(entry, i);
      if (why) dropped.push(droppedEffect(item, original, why, "schema"));
      else origins[key].push({ item, original });
      return !why;
    });
  };
  for (const [key, name] of Object.entries(effectFields)) {
    filter(key, name, (e, i) => {
      if (i >= EFFECTS_MAX) return "至多 " + EFFECTS_MAX + " 条";
      if (!e || typeof e !== "object" || Array.isArray(e)) return "须是操作对象";
      if (!str(e.op) || (need?.ops && !need.ops.includes(e.op))) return "a_op 不在本幕可用变化内";
      if (!str(e.target) || !str(e.value)) return "b_target、c_value 须为字符串";
      if (e.text !== undefined && !str(e.text)) return "d_text 须为字符串";
      if (e.ttl !== undefined && !Number.isInteger(e.ttl)) return "e_ttl 须为整数";
      if (e.act !== undefined && !str(e.act)) return "f_act 须是行动编号或空串";
      // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
      if (forced && (key !== "fail" || !costOnly(e))) return "forced 仅允许 s_fail 中的代价，不能使用 " + e.op;
    });
  }
  if (need?.tracks || o.tracks !== undefined) filter("tracks", "m_tracks", k =>
    forced ? "forced 不得获得暗线" : need && !need.trackKeys?.includes(k) ? "不是本幕可用暗线" : "");
  if (need?.impacts || o.impacts !== undefined) filter("impacts", "p_impacts", x => {
    if (forced && Number.isInteger(x?.tier) && x.tier > 0) return "forced 好感不能增加";
    if (!need) return;
    if (!x || !str(x.id) || !Number.isInteger(x.tier) || !str(x.ev)) return "须三项俱全：a_id（字符串）、b_tier（整数）、c_ev（原话）";
    if (x.id !== need.people?.[0]) return `对象「${x.id}」不是本幕主对象`;
  });
  return { o, dropped, origins };
}

export function checkJudge(raw, need, read) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["答复不是一个 JSON 对象"];
  const { o, dropped } = splitEffects(raw, need);
  return [...checkMainJudge(o, need, read), ...dropped.map(x => x.item + " " + x.reason)];
}

// 对分离附加项后的判词校验主判定，包含 forced 底线。这里的错误一律不能通过删效果兜底。
export function checkMainJudge(o, need, read) {
  const bad = [];
  const one = (v, list, what) => { if (!list.includes(v)) bad.push(`${what} 须是 ${list.join("｜")} 之一`); };
  if (!str(o.read)) bad.push("a_read 须是字符串");
  if (!str(o.hidden) || !str(o.public)) bad.push("c_hidden、d_public 须是字符串（没有就填空串）");
  one(o.understanding, UNDERSTANDING, "understanding");
  one(o.ask, ASKS, "e_ask");
  one(o.route, ROUTES, "f_route");
  one(o.block, BLOCKS, "g_block");
  const sk = o.stake;
  if (!sk || typeof sk !== "object" || Array.isArray(sk)) bad.push("h_stake 须是对象，六项都要写");
  else {
    one(sk.kind, STAKE_KINDS, "h_stake.a_kind"); one(sk.tier, STAKE_TIERS, "h_stake.b_tier"); one(sk.stat, STATS, "h_stake.c_stat");
    one(sk.leverage, LEVERAGES, "h_stake.d_leverage"); one(sk.risk, RISKS, "h_stake.e_risk");
    if (!Number.isInteger(sk.share)) bad.push("h_stake.f_share 须是整数（用不到填 0）");
  }
  if (typeof o.breach !== "boolean") bad.push("i_breach 须是 true 或 false");
  if (!Array.isArray(o.acts) || (!o.acts.length && o.understanding === "readable")) bad.push("b_acts 不能为空：逐条列出他的言行");
  else if (o.acts.length > ACTS_MAX) bad.push(`b_acts 至多 ${ACTS_MAX} 条：合并零碎的片段，只列原话里有的言行`);
  else {
    o.acts.forEach((a, i) => {
      if (!a || typeof a !== "object" || !ACT_TYPES.includes(a.type)) bad.push(`b_acts[${i}].b_type 不在约定的类型之内`);
      if (!a || !str(a.text) || isBlank(a.text)) bad.push(`b_acts[${i}].a_text 是空的`);
      if (a && typeof a === "object") checkItem(a, i, o.acts, need, read, bad);
      if (!a || !str(a.ref)) bad.push(`b_acts[${i}].c_ref 须是字符串（没有就填空串）`);
    });
    const why = actFault(o.acts, o.route);
    if (why) bad.push(why);
    if (o.understanding === "readable" && !o.acts.some(a => a && str(a.text) && locate(read, a.text).some(at => at.seg === a.segment))) bad.push("b_acts 里没有一条 a_text 是原话的连续片段：必须照抄原话，不能改写，也不能跨过引号拼接");
  }
  const codes = need.codes || [];
  if (need.touch && !Array.isArray(o.touch)) bad.push("n_touch 须是数组（一条都不沾也要写出 []）");
  else if (o.touch != null && (!Array.isArray(o.touch) || o.touch.some(k => !codes.includes(k)))) bad.push(codes.length ? `n_touch 只能填本回合【约束判别】给出的代号（${codes.join("、")}）` : "这一回合没有【约束判别】一栏：n_touch 只能是空数组");
  if (need.touch || o.force != null) one(o.force, FORCE, "o_force");
  if (o.expr != null) one(o.expr, need.expressions, "l_expr");
  if (!Number.isSafeInteger(o.dc)) bad.push("q_dc 须为整数");
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const floor = forcedFault(o);
  if (floor) bad.unshift(floor);
  const actual = forcedIds(o.acts).length ? "fail" : "success";
  if (OUTCOMES.some(k => !str(o.result?.[k]) || (o.route === "check" || k === actual) && isBlank(o.result[k])))
    bad.push("r_result 须给出本手各档公开结果");
  return bad;
}
// 重试时附给裁判的纠错说明：只说上一次违反了协议的哪几项、这是第几次。不改玩家原话，不加任何语义词表
export function retryNote(n, fault) {
  const what = fault.paths && fault.paths.length ? `上一次的答复没有按约定作答（${fault.cls}）：${fault.paths.slice(0, 6).join("；")}。` : `上一次没有收到可用的答复（${fault.cls}）。`;
  return `【纠错】这是第 ${n} 次作答。${what}玩家的原话与局面都没有变：请严格按约定重新输出完整的 JSON。`;
}

// 只换算裁判明确写出的代价，绝不据玩家意图、站位或骰果推导一次攻击。
export function strikeOf({ kind, pursuit }) {
  if (!["counter", "expose", "riposte"].includes(kind)) return null;
  return { kind, max: kind === "expose" ? pursuit.expose : pursuit.counter };
}

// 本手段号从 0 起，言行编号按数组顺序为 A1、A2…，与跨拍账本 ID 无关。
export const UNDERSTANDING = ["readable", "uncertain", "unintelligible"];
const CLASSES = [
  "verbal",
  "physical",
  "self",
  "probe",
  "forced",
  "unclear",
  "thought",
  "signal",
  "spell",
  "other",
  "aside",
];
const CHANNELS = [
  "direct",
  "report",
  "script",
  "thought",
  "memory",
  "title",
  "writing",
  "show",
  "give",
  "private",
  "visual",
  "sound",
  "silence",
  "meta",
];
export const VARIANTS = [
  "",
  "attack",
  "push",
  "grab",
  "threat",
  "request",
  "oath",
  "contract",
  "order",
  "identity",
  "pass",
  "dodge",
  "step",
  "tone",
  "whistle",
  "cry",
];
// 这一回合可填的 e_variant：有主库投影时由 dm.judgeNeed 按本幕许可给出（need.variants），没有投影时是上面那份固定清单
const variantsOf = (need) => need.variants || VARIANTS;
export const DELAYED = ["after", "on_success", "event"];
const WHEN = ["before", "parallel", ...DELAYED];
const string = { type: "string" },
  enumeration = (values) => ({ ...string, enum: values });
const object = (properties, required = Object.keys(properties)) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
export function itemSchema(need, read) {
  const context = object({
    speaker: enumeration(["hero", "other", ...need.people]),
    channel: enumeration(CHANNELS),
    witnesses: { type: "array", items: enumeration(need.people) },
    to: { type: "array", items: enumeration(need.people) },
    refSegment: { type: ["integer", "null"] },
    refAct: string,
  }, ["speaker","channel","to","refAct","refSegment"]);
  const when = object(
    {
      kind: enumeration(WHEN),
      refAct: string,
      event: enumeration(["", ...need.events]),
      target: enumeration(["", ...need.people]),
    },
    ["kind"],
  );
  return object(
    {
      a_text: string,
      b_type: enumeration(ACT_TYPES),
      c_ref: string,
      d_class: enumeration(CLASSES),
      e_variant: enumeration(variantsOf(need)),
      f_segment: { type: "integer", enum: read.segs.map((s) => s.id) },
      g_when: when,
      i_outcome: { anyOf: [enumeration(ACT_RESULTS), object(Object.fromEntries(OUTCOMES.map(k => [k, enumeration(ACT_RESULTS)])))] },
      h_context: { anyOf: [{ type: "null" }, context, { type: "array", items: context }] },
    },
    ["a_text", "b_type", "c_ref", "d_class", "e_variant", "f_segment", "h_context", "i_outcome"],
  );
}

function checkItem(a, i, acts, need, read, bad) {
  const fail = (msg) => bad.push(`b_acts[${i}].${msg}`);
  const id = `A${i + 1}`;
  const ref = (k) => !k || (k !== id && acts.some((_, j) => k === `A${j + 1}`));
  if (!CLASSES.includes(a.class)) fail("d_class 缺失或非法");
  if (!variantsOf(need).includes(a.variant)) fail(need.variants ? `e_variant 只能填空串或本回合【可用变体】里的（${need.variants.filter(Boolean).join("、")}）` : "e_variant 缺失或非法");
  if (!Number.isInteger(a.segment) || !read.segs[a.segment]) fail("f_segment 必须是本次段号");
  const ctxs = Array.isArray(a.context) ? a.context : [a.context];
  if (!ctxs.length) fail("h_context 无候选");
  for (const c of ctxs) {
    if (c === null && !Array.isArray(a.context)) continue;
    if (
      !c ||
      !["hero", "other", ...(need.people || [])].includes(c.speaker) ||
      !CHANNELS.includes(c.channel) ||
      (c.witnesses !== undefined && (!Array.isArray(c.witnesses) || c.witnesses.some(k => !need.people.includes(k)))) ||
      !Array.isArray(c.to) ||
      c.to.some((k) => !need.people?.includes(k)) ||
      new Set(c.to).size !== c.to.length ||
      !str(c.refAct) ||
      !ref(c.refAct) ||
      !(c.refSegment === null || (Number.isInteger(c.refSegment) && read.segs[c.refSegment])) ||
      Object.keys(c).some((k) => !["speaker", "channel", "witnesses", "to", "refAct", "refSegment"].includes(k))
    )
      fail("h_context 须用本手说话人、渠道、在场对象、段号与行动编号");
  }
  const w = a.when;
  if (
    w !== undefined &&
    (!w ||
      !WHEN.includes(w.kind) ||
      !ref(w.refAct) ||
      Object.keys(w).some((k) => !["kind", "refAct", "event", "target"].includes(k)) ||
      (w.refAct !== undefined && !str(w.refAct)) ||
      (w.event !== undefined && !str(w.event)) ||
      (w.target !== undefined && !str(w.target)) ||
      (w.kind !== "event" && (w.event || w.target)) ||
      (w.kind === "event" &&
        (w.refAct ||
          (w.event === "allies" && w.target) ||
          (["attack", "enter"].includes(w.event) && w.target && w.target !== need.people?.[0]))) ||
      (["after", "on_success"].includes(w.kind) && !w.refAct) ||
      (w.kind === "event" &&
        (!["", ...(need.events || [])].includes(w.event) || (w.target && !need.people.includes(w.target)))))
  )
    fail("g_when 只能引用本手另一条行动或本幕事件");
}
