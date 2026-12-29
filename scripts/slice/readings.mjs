// 把本手的可执行项、只传递的消息和玩家侧说明分开。这里不落账也不预测事件。
import { bindActs, isSpeech } from "./actionPlan.mjs";

export const EVENT = { attack: "追兵直接攻击", enter: "追兵进入同区", allies: "援军到场", trigger: "机关触发" };
export const MEDIUM = {
  direct: "直说",
  report: "转述",
  script: "代写",
  thought: "心声",
  memory: "回忆",
  title: "题名",
  writing: "书写",
  show: "出示",
  give: "交付",
  private: "传音",
  visual: "手势",
  sound: "发声",
  silence: "停顿",
  meta: "戏外",
  action: "动作",
};
export const delayed = (w) => ["after", "on_success", "event"].includes(w?.kind);
const kindOf = (a) =>
  a.class === "thought"
    ? "thought"
    : a.class === "aside"
      ? "meta"
      : a.class === "other"
        ? "script"
        : isSpeech(a.type)
          ? "direct"
          : ["show", "give"].includes(a.type)
            ? a.type
            : "action";
const inactive = ["thought", "memory", "script", "meta", "silence", "title"];
export function readTurn(read, J, need, selected, chosen, audience) {
  const notes = [],
    explain = [],
    messages = [],
    acts = [];
  const result = { notes, explain, messages, acts, unstable: false };
  const fault = (fault) => ({ fault });
  const choices = (dim, items) => ({ readings: items.map(([id, label]) => ({ dim, id, label })) });
  const bound = bindActs(read, J.acts);
  if (!J.acts.length && J.understanding === "readable") return fault("没有一条可定位的言行");
  if (bound.some(a => !a.at)) return fault("言行在指定段未找到出处，须为互不重叠的连续原文");
  if (J.understanding !== "readable") {
    result.unstable = true;
    explain.push("裁判对读法不确定，请核对本拍判词。");
  }
  const referenced = new Set();
  for (const [index, a] of bound.entries()) {
    if (!a.type) return fault("b_acts.b_type 未知");
    if (!a.at) continue;
    const id = `A${index + 1}`;
    let c = a.context;
    if (Array.isArray(c)) {
      const dim = "context" + id;
      if (!chosen[dim])
        return choices(
          dim,
          c.map((x, i) => [
            `${id}.${i}`,
            `${id} · ${MEDIUM[x.channel]} · ${x.speaker} → ${x.to.map(audience.name).join("、") || "未指定"}`,
          ]),
        );
      c = c.find((_, i) => chosen[dim] === `${id}.${i}`);
    }
    let channel = c?.channel || kindOf(a);
    const seg = read.segs[a.at.seg],
      link = read.segs[c?.refSegment];
    const outer = seg.quoted ? link : seg;
    if (a.class === "other") channel = "script";
    if (channel === "title" && ["show", "give"].includes(a.type)) channel = a.type;
    if (c && c.speaker !== "hero" && channel !== "memory") channel = "script";
    if (seg.quoted && !outer && !["action", "direct", "report", "silence"].includes(channel))
      return fault("引文改读必须引用引号外的段号");
    if (seg.quoted && outer?.quoted) return fault("改读依据不能是另一段引文");
    const quote = !seg.quoted && link?.quoted ? link : null;
    if (quote) {
      if (referenced.has(quote.id)) return fault("引文归属重复");
      referenced.add(quote.id);
    }
    if (c?.refAct && !bound.some((x, i) => x.at && `A${i + 1}` === c.refAct)) return fault("refAct 未定位");
    if (inactive.includes(channel)) {
      if (["thought", "memory", "silence"].includes(channel)) notes.push(`${MEDIUM[channel]}，未出口。`);
      continue;
    }
    const text =
      seg.quoted && bound.filter((b) => b.at?.seg === seg.id).length === 1
        ? seg.text
        : read.input.slice(a.at.start, a.at.end);
    const absent =
      c && !c.to.length && link && !link.quoted && ["direct", "report", "private", "visual"].includes(channel);
    let to = absent ? [] : c?.to.length ? c.to : [selected || need.people[0]];
    if (c?.to.length && selected && !to.includes(selected)) {
      const dim = "target" + id;
      if (!chosen[dim])
        return choices(dim, [
          ["named", `按原文，向${to.map(audience.name).join("、")}`],
          ["selected", `按点选，向${audience.name(selected)}`],
        ]);
      if (chosen[dim] === "selected") to = [selected];
    }
    // 在见证人分流之前统一引文读法。这里只标记说话人和渠道，不裁掉效果。
    const speech = a.at.quoted || (a.at.broken && chosen.quote === "speech");
    if (speech && !isSpeech(a.type)) {
      a.type = "say";
      a.ref = "";
      channel = "direct";
    }
    const item = { ...a, id, text, channel, to, literal: quote?.text || "", witnesses: c?.witnesses ?? to };
    if (a.class === "spell" && quote) {
      messages.push({ ...item, id: id + "-voice", channel: "direct", type: "say", text: quote.text });
    }
    if (
      ["private", "visual", "sound", "writing"].includes(channel) ||
      (delayed(item.when) && isSpeech(a.type)) ||
      (isSpeech(a.type) &&
        ((!to.includes(need.people[0]) && !selected) ||
          !item.witnesses.includes(need.people[0]) ||
          !item.witnesses.includes(to[0]) ||
          to.length !== 1 ||
          ["contract", "order"].includes(a.variant)))
    ) {
      messages.push(item);
      continue;
    }
    acts.push(item);
  }
  if (acts.some((a) => referenced.has(a.segment)) || messages.some((a) => referenced.has(a.segment)))
    return fault("改读的引文不得同时当作另一条言行");
  if (read.segs.some((s) => s.quoted && !referenced.has(s.id) && !bound.some((a) => a.at?.seg === s.id)))
    return fault("遗漏完整引文，请说明归属");
  result.target = acts[0]?.to[0] || selected;
  // 渠道只决定原文分发，不改变本手判词。即便没有公开言行，后果也照常结算。
  return { ...result, J: { ...J, acts } };
}
