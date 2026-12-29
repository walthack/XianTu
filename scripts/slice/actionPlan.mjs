// 六朝仙途 · 8095 切片 —— 对话／动作：原话分段、连续原文核验、裁判协议校验、追兵直接攻击表（共识方案第二批甲）
// 纯函数：不读文件、不调模型、不动账本。这里没有任何关键词表：
//   · 引文只认定界符的位置（src/slice/speechSyntax.mjs，前后端共用）；
//   · 「是不是用强」「这一手求什么」只认裁判的结构化字段，程序只核对它们彼此对不对得上、能不能唯一绑定到一条有出处的动作。
import { scanSpeechSyntax } from "../../src/slice/speechSyntax.mjs";

// 裁判协议版本：字段的含义或必填项一变就加一。裁判缓存的键带着它，旧票不会被当成新票执行
export const JUDGE_PROTO = 2;
// o_force 四值：na 与亲近之事无关｜ask 试探（留着对方推拒的余地）｜force 明确用强｜unsure 分不清，交玩家确认读法
export const FORCE = ["na", "ask", "force", "unsure"];
export const ROUTES = ["talk", "auto", "check", "impossible"];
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
  let text = "";
  const at = []; // 归一后第 i 个字在原文里的 [起, 止)
  for (let i = 0; i < input.length;) {
    const ch = String.fromCodePoint(input.codePointAt(i));
    for (const c of bareOf(ch)) { text += c; for (let k = 0; k < c.length; k++) at.push([i, i + ch.length]); }
    i += ch.length;
  }
  return { input, segs, broken, bare: { text, at }, empty: !segs.some(s => [...s.text].some(ch => !blankChar(ch) && !MARKS.has(ch))) };
}

// 一段文字在原话里的各处连续出现。只认落在同一段之内的：跨过引号边界拼起来的不算出处
export function locate(read, piece) {
  const n = [...String(piece == null ? "" : piece)].map(bareOf).join(""), out = [];
  if (!n) return out;
  const { text, at } = read.bare;
  for (let i = text.indexOf(n); i >= 0; i = text.indexOf(n, i + 1)) {
    const start = at[i][0], end = at[i + n.length - 1][1];
    const seg = read.segs.find(s => start >= s.start && end <= s.end);
    if (seg) out.push({ start, end, seg: seg.id, quoted: seg.quoted, broken: read.broken.some(b => start < b.end && b.start < end) });
  }
  return out;
}

// 逐条给裁判拆出的言行定位。同一段文字内外都出现时：动作类取引号外的那一处，说话类先取引号内的；已被前面的言行占用的位置靠后
export function bindActs(read, acts) {
  const taken = new Set();
  return acts.map(a => {
    const all = locate(read, a.text), wantQuoted = isSpeech(a.type);
    const pick = all.find(o => o.quoted === wantQuoted && !taken.has(o.start)) || all.find(o => !taken.has(o.start)) || all.find(o => o.quoted === wantQuoted) || all[0] || null;
    if (pick) taken.add(pick.start);
    return { ...a, at: pick };
  });
}

// —— 裁判协议 ——
// o_force 与所求、约束两路对不对得上。对不上的既不能据此处罚，也不能据此放行：算裁判没按约定作答
export function forceFault(o) {
  const touch = Array.isArray(o.touch) && o.touch.length > 0, near = o.ask === "intimacy" || touch;
  if (!FORCE.includes(o.force)) return "o_force 缺失或不在 na｜ask｜force｜unsure 之内";
  if (o.force === "na" && near) return "o_force 填了 na，但 e_ask 是 intimacy 或 n_touch 非空：两处对不上";
  if ((o.force === "force" || o.force === "unsure") && !near) return "o_force 填了 force 或 unsure，但 e_ask 不是 intimacy、n_touch 也是空的：两处对不上";
  return "";
}
// 原始答复的协议校验（在宽松清洗与写缓存之前）。返回违反的各项，空数组＝合格。程序没法保守兜底的字段才在此列
export function checkJudge(raw, need, read) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return ["答复不是一个 JSON 对象"];
  const o = unprefix(raw), bad = [];
  if (!ROUTES.includes(o.route)) bad.push("f_route 须是 talk｜auto｜check｜impossible 之一");
  if (!Array.isArray(o.acts) || !o.acts.length) bad.push("b_acts 不能为空：逐条列出他的言行");
  else {
    o.acts.forEach((a, i) => {
      if (!a || typeof a !== "object" || !ACT_TYPES.includes(a.type)) bad.push(`b_acts[${i}].b_type 不在约定的类型之内`);
      if (!a || typeof a.text !== "string" || isBlank(a.text)) bad.push(`b_acts[${i}].a_text 是空的`);
    });
    if (!o.acts.some(a => a && typeof a.text === "string" && locate(read, a.text).length)) bad.push("b_acts 里没有一条 a_text 是原话的连续片段：必须照抄原话，不能改写，也不能跨过引号拼接");
  }
  if (need.touch && !Array.isArray(o.touch)) bad.push("n_touch 须是数组（一条都不沾也要写出 []）");
  const f = forceFault(o);
  if (f) bad.push(f);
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
export function strikeOf({ tactic, can, pursuit, fate, stake, rolled, failed }) {
  const ok = (k) => ((can || {})[k] || []).includes(tactic);
  if (fate === "attempt") return ok("counter") ? { kind: "counter", max: pursuit.counter } : null;
  if (!fate && rolled && (stake === "combat" || stake === "maneuver")) return failed && ok("riposte") ? { kind: "riposte", max: pursuit.counter } : null; // 做成了＝这一拍已经应对了追击
  if (!ok("expose")) return null;
  const hit = !rolled || pursuit.idlePolicy === "甲" || (pursuit.idlePolicy === "乙" ? failed : !failed); // 免骰一律暴露；检定按策略：甲都挨｜乙成功免伤｜丙失败免伤
  return hit ? { kind: "expose", max: pursuit.expose } : null;
}
