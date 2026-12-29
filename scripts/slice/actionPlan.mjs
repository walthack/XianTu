// 六朝仙途 · 8095 切片 —— 对话／动作：原话分段、连续原文核验、裁判协议校验、追兵直接攻击表（共识方案第二批乙）
// 纯函数：不读文件、不调模型、不动账本。这里没有任何关键词表：
//   · 引文只认定界符的位置（src/slice/speechSyntax.mjs，前后端共用）；
//   · 「是不是用强」「这一手求什么」只认裁判的结构化字段，程序只核对它们彼此对不对得上、能不能唯一绑定到一条有出处的动作。
import { scanSpeechSyntax } from "../../src/slice/speechSyntax.mjs";

// 裁判协议版本：字段的含义或必填项一变就加一。裁判缓存的键带着它，旧票不会被当成新票执行
import tuning from "../../mod-kit/slice8095/tuning.json" with { type: "json" };
export const JUDGE_PROTO = tuning.default.judge.protocol;
// o_force 四值：na 与亲近之事无关｜ask 试探（留着对方推拒的余地）｜force 明确用强｜unsure 分不清，交玩家确认读法
export const FORCE = ["na", "ask", "force", "unsure"];
export const ROUTES = ["talk", "auto", "check", "impossible"];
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
// o_force 与所求、约束两路对不对得上。对不上的既不能据此处罚，也不能据此放行：算裁判没按约定作答
export function forceFault(o, required = true) {
  if (!required && o.force == null && o.understanding) return "";
  const touch = Array.isArray(o.touch) && o.touch.length > 0, near = o.ask === "intimacy" || touch;
  if (!FORCE.includes(o.force)) return "o_force 缺失或不在 na｜ask｜force｜unsure 之内";
  if (o.force === "na" && near) return "o_force 填了 na，但 e_ask 是 intimacy 或 n_touch 非空：两处对不上";
  if ((o.force === "force" || o.force === "unsure") && !near) return "o_force 填了 force 或 unsure，但 e_ask 不是 intimacy、n_touch 也是空的：两处对不上";
  return "";
}
// 原始答复的协议校验（在宽松清洗、建案与写缓存之前）。返回违反的各项，空数组＝合格。
// need 由 dm.judgeNeed 按眼下的局面给出，裁判提示词的 schema.required 也出自它：必填项只有这一份。
//   need.codes 本回合发给裁判的约束代号（n_touch 只能填这些）｜need.touch、need.tracks、need.impacts 这三栏本回合要不要带
const str = (v) => typeof v === "string";
export function checkJudge(raw, need, read) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["答复不是一个 JSON 对象"];
  const o = unprefix(raw), bad = [];
  const one = (v, list, what) => { if (!list.includes(v)) bad.push(`${what} 须是 ${list.join("｜")} 之一`); };
  if (!str(o.read)) bad.push("a_read 须是字符串");
  if (!str(o.hidden) || !str(o.public)) bad.push("c_hidden、d_public 须是字符串（没有就填空串）");
  one(o.understanding, UNDERSTANDING, "understanding");
  one(o.ask, ASKS, "e_ask");
  one(o.route, ROUTES, "f_route");
  one(o.block, BLOCKS, "g_block");
  if (o.route === "impossible" && o.block === "none") bad.push("f_route 是 impossible 时 g_block 必须写明原因代号");
  const sk = o.stake;
  if (!sk || typeof sk !== "object" || Array.isArray(sk)) bad.push("h_stake 须是对象，六项都要写");
  else {
    one(sk.kind, STAKE_KINDS, "h_stake.a_kind"); one(sk.tier, STAKE_TIERS, "h_stake.b_tier"); one(sk.stat, STATS, "h_stake.c_stat");
    one(sk.leverage, LEVERAGES, "h_stake.d_leverage"); one(sk.risk, RISKS, "h_stake.e_risk");
    if (!Number.isInteger(sk.share)) bad.push("h_stake.f_share 须是整数（用不到填 0）");
  }
  if (typeof o.breach !== "boolean") bad.push("i_breach 须是 true 或 false");
  for (const [k, name] of [["effects", "j_effects"], ["great", "k_great"]]) {
    if (!Array.isArray(o[k])) bad.push(`${name} 须是数组（没有就写 []）`);
    else if (o[k].length > EFFECTS_MAX) bad.push(`${name} 至多 ${EFFECTS_MAX} 条`);
    else if (o[k].some(e => !e || typeof e !== "object" || !str(e.op) || !str(e.target) || !str(e.value))) bad.push(`${name} 每条都要有 a_op、b_target、c_value`);
  }
  if (!Array.isArray(o.acts) || (!o.acts.length && o.understanding === "readable")) bad.push("b_acts 不能为空：逐条列出他的言行");
  else if (o.acts.length > ACTS_MAX) bad.push(`b_acts 至多 ${ACTS_MAX} 条：合并零碎的片段，只列原话里有的言行`);
  else {
    o.acts.forEach((a, i) => {
      if (!a || typeof a !== "object" || !ACT_TYPES.includes(a.type)) bad.push(`b_acts[${i}].b_type 不在约定的类型之内`);
      if (!a || !str(a.text) || isBlank(a.text)) bad.push(`b_acts[${i}].a_text 是空的`);
      if (a && typeof a === "object") checkItem(a, i, o.acts, need, read, bad);
      if (!a || !str(a.ref)) bad.push(`b_acts[${i}].c_ref 须是字符串（没有就填空串）`);
    });
    if (o.understanding === "readable" && !o.acts.some(a => a && str(a.text) && locate(read, a.text).some(at => at.seg === a.segment))) bad.push("b_acts 里没有一条 a_text 是原话的连续片段：必须照抄原话，不能改写，也不能跨过引号拼接");
  }
  if (need.tracks && !Array.isArray(o.tracks)) bad.push("m_tracks 须是数组（一条都不沾也要写出 []）");
  const codes = need.codes || [];
  if (need.touch && !Array.isArray(o.touch)) bad.push("n_touch 须是数组（一条都不沾也要写出 []）");
  else if (o.touch != null && (!Array.isArray(o.touch) || o.touch.some(k => !codes.includes(k)))) bad.push(codes.length ? `n_touch 只能填本回合【约束判别】给出的代号（${codes.join("、")}）` : "这一回合没有【约束判别】一栏：n_touch 只能是空数组");
  if (need.impacts) {
    if (!Array.isArray(o.impacts)) bad.push("p_impacts 须是数组（没有就写 []）");
    // 非空时逐条核 schema 的必填项与类型（空数组照旧合法）：缺项的票走纠错重判，不进缓存。结构合格而依据不成立的，仍由建案归零
    else o.impacts.forEach((x, i) => { if (!x || typeof x !== "object" || Array.isArray(x) || !str(x.id) || !Number.isInteger(x.tier) || !str(x.ev)) bad.push(`p_impacts[${i}] 须三项俱全：a_id（字符串）、b_tier（整数）、c_ev（字符串：照抄原话里的依据）`); });
  }
  const f = forceFault(o, need.touch);
  if (f) bad.push(f);
  else if ((o.force === "force" || o.force === "unsure") && Array.isArray(o.acts) && !o.acts.some(a => a && a.type === "deed")) bad.push("o_force 填了 force 或 unsure，b_acts 里却没有一条 b_type 为 deed 的动作：强行与否必须落在一条具体的动作上");
  return bad;
}
// 重试时附给裁判的纠错说明：只说上一次违反了协议的哪几项、这是第几次。不改玩家原话，不加任何语义词表
export function retryNote(n, fault) {
  const what = fault.paths && fault.paths.length ? `上一次的答复没有按约定作答（${fault.cls}）：${fault.paths.slice(0, 6).join("；")}。` : `上一次没有收到可用的答复（${fault.cls}）。`;
  return `【纠错】这是第 ${n} 次作答。${what}玩家的原话与局面都没有变：请严格按约定重新输出完整的 JSON。`;
}

// —— 追兵的直接攻击（共识第 5.4 节真值表）——
// 调用时玩家这一手的效果与成本已经落完，追兵还没有移动；调用方已确认双方同区、追兵没有受阻或迟疑。一次行动至多一次。
// can＝场景声明的可用反应（scenes.json 的 caps.strike：各类攻击在哪几种战术下打得出来）；数值与策略只读 tuning.json。
// 返回 { kind: riposte 反击｜counter 反制｜expose 贴身暴露, max } 或 null
// engaged＝这一手是真正的交锋或确实在应对追击的腾挪（由 dm.buildPlan 按判词的结构定）；点头之类的闲动作即使要掷骰也不算
export function strikeOf({ tactic, can, pursuit, fate, engaged, rolled, failed }) {
  const ok = (k) => ((can || {})[k] || []).includes(tactic);
  if (fate === "attempt") return ok("counter") ? { kind: "counter", max: pursuit.counter } : null;
  if (!fate && rolled && engaged) return failed && ok("riposte") ? { kind: "riposte", max: pursuit.counter } : null; // 做成了＝这一拍已经应对了追击
  if (!ok("expose")) return null;
  const hit = !rolled || pursuit.idlePolicy === "甲" || (pursuit.idlePolicy === "乙" ? failed : !failed); // 免骰一律暴露；检定按策略：甲都挨｜乙成功免伤｜丙失败免伤
  return hit ? { kind: "expose", max: pursuit.expose } : null;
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
// 主库事实档（第三批甲）：这一档在主库事实表里是什么，只作上限，不产生任何切片状态。
// 保护降档只用这个变体自己的那张表（攻击的降档不套给抓住）；场景声明不擒（caps.noCapture）时，算「擒住」的档退回该变体没做成的那一档。
// 返回 { fact, by: 降档的原因 protected｜noCapture, damage: 这一档许不许伤害落账 }
export function factOf(spec, tier, caps, rules) {
  let fact = spec.facts[tier];
  const by = [];
  if (caps.noDeath && spec.protectedCap[fact]) { fact = spec.protectedCap[fact]; by.push("protected"); }
  if (caps.noCapture && rules.captureFacts.includes(fact)) { fact = spec.facts.fail; by.push("noCapture"); }
  return { fact, by, damage: rules.damageFacts.includes(fact) };
}
const WHEN = ["before", "parallel", "after", "on_success", "event"];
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
    to: { type: "array", items: enumeration(need.people) },
    refSegment: { type: ["integer", "null"] },
    refAct: string,
  });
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
      h_context: { anyOf: [{ type: "null" }, context, { type: "array", items: context }] },
    },
    ["a_text", "b_type", "c_ref", "d_class", "e_variant", "f_segment", "h_context"],
  );
}

function checkItem(a, i, acts, need, read, bad) {
  const fail = (msg) => bad.push(`b_acts[${i}].${msg}`);
  const id = `A${i + 1}`;
  const ref = (k) => !k || (k !== id && acts.some((_, j) => k === `A${j + 1}`));
  if (!CLASSES.includes(a.class)) fail("d_class 缺失或非法");
  if (!variantsOf(need).includes(a.variant)) fail(need.variants ? `e_variant 只能填空串或本回合【可用变体】里的（${need.variants.filter(Boolean).join("、")}）` : "e_variant 缺失或非法");
  if (!Number.isInteger(a.segment) || !read.segs[a.segment]) fail("f_segment 必须是本次段号");
  if (["forced", "unclear", "physical", "spell"].includes(a.class) && a.type !== "deed")
    fail("d_class 实施动作必须是 deed");
  const ctxs = Array.isArray(a.context) ? a.context : [a.context];
  if (!ctxs.length) fail("h_context 无候选");
  for (const c of ctxs) {
    if (c === null && !Array.isArray(a.context)) continue;
    if (
      !c ||
      !["hero", "other", ...(need.people || [])].includes(c.speaker) ||
      !CHANNELS.includes(c.channel) ||
      !Array.isArray(c.to) ||
      c.to.some((k) => !need.people?.includes(k)) ||
      new Set(c.to).size !== c.to.length ||
      !str(c.refAct) ||
      !ref(c.refAct) ||
      !(c.refSegment === null || (Number.isInteger(c.refSegment) && read.segs[c.refSegment])) ||
      Object.keys(c).some((k) => !["speaker", "channel", "to", "refAct", "refSegment"].includes(k))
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
