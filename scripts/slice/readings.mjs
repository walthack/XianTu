// 把本手的可执行项、只传递的消息和玩家侧说明分开。这里不落账也不预测事件。
import { bindActs, isSpeech } from "./actionPlan.mjs";
import { hasVoice } from "../../src/slice/speechSyntax.mjs";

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
const delayed = (w) => ["after", "on_success", "event"].includes(w?.kind);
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
const risky = (a) => ["forced", "unclear"].includes(a.class);
const neutral = (J) => ({
  ...J,
  effects: [],
  great: [],
  ask: "none",
  force: "na",
  touch: [],
  impacts: [],
  tracks: [],
  expr: "",
  breach: false,
  route: "auto",
  block: "none",
  stake: { ...J.stake, kind: "none" },
});

export function readTurn(read, J, need, selected, chosen, audience) {
  const notes = [],
    explain = [],
    messages = [],
    acts = [],
    hidden = new Set();
  const result = { notes, explain, messages, acts, hidden, unstable: false };
  const fault = (fault) => ({ fault });
  const choices = (dim, items) => ({ readings: items.map(([id, label]) => ({ dim, id, label })) });
  const bound = bindActs(read, J.acts);
  if (!J.acts.length && J.understanding === "readable") return fault("没有一条可定位的言行");
  const ambiguous = ["uncertain", "unintelligible"].includes(J.understanding);
  if (ambiguous) {
    result.unstable = true;
    explain.push(
      J.understanding === "uncertain" ? "读法不确定，请核对本拍言行。" : "这次没读懂整句，按原文继续只过一拍。",
    );
    if (!chosen.meaning && bound.some((a) => a.at))
      return choices("meaning", [
        ["use", "按可定位的片段继续"],
        ["wait", "本拍未对外行动"],
      ]);
    if (chosen.meaning === "wait" || !bound.some((a) => a.at))
      return { ...result, J: neutral({ ...J, acts }), quiet: true };
  }
  const missing = bound.filter((a) => !a.at);
  if (missing.length && (missing.some(risky) || J.touch.length || ["force", "unsure"].includes(J.force)))
    return fault("有涉及强制性或约束的行动找不到出处，不能让另一条动作代替");
  if (missing.length) {
    result.unstable = true;
    explain.push("部分片段无法定位，仅采用下列有出处的言行，其他部分未采用。");
    if (missing.length === bound.length) return fault("没有一条言行能在原话里找到出处");
    J = neutral(J);
  }
  if (missing.length || ambiguous) {
    const used = bound
      .filter((a) => a.at)
      .map((a) => a.at)
      .sort((a, b) => a.start - b.start);
    let offset = 0;
    for (const at of [...used, { start: read.input.length }]) {
      const omitted = read.input.slice(offset, at.start).trim();
      if (omitted) explain.push(`未采用第 ${offset + 1} 至 ${at.start} 字「${omitted}」。`);
      offset = at.end;
    }
    if (missing.length && !chosen.partial)
      return choices("partial", [
        ["use", "只采纳已定位的片段"],
        ["wait", "本拍未对外行动"],
      ]);
    if (chosen.partial === "wait") return { ...result, J: neutral({ ...J, acts }), quiet: true };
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
    if (seg.quoted && ["direct", "report", "silence"].includes(channel)) {
      if (!hasVoice(seg.text)) channel = "silence";
      else if (channel === "silence") return fault("含字的引文不能按停顿吞掉");
    }
    if (risky(a) && (seg.quoted || channel !== "action" || a.type !== "deed"))
      return fault("强制性须绑定引号外的实施动作，不能在成对的引号内或其他渠道");
    const quote = !seg.quoted && link?.quoted ? link : null;
    if (quote) {
      if (referenced.has(quote.id)) return fault("引文归属重复");
      referenced.add(quote.id);
    }
    if (c?.refAct && !bound.some((x, i) => x.at && `A${i + 1}` === c.refAct)) return fault("refAct 未定位");
    if (a.class === "aside" && channel !== "meta") return fault("戏外内容不能作为外显行动");
    if (["show", "give"].includes(channel) && a.type !== channel) return fault("出示、交付须与动作类型一致");
    if (["direct", "report"].includes(channel) && !isSpeech(a.type) && a.class !== "spell")
      return fault("发言不能作为动作实施的依据");
    if (a.class === "physical" && channel !== "action") return fault("对人施力不能与渠道混用");
    if (["visual", "sound"].includes(channel) && (a.class !== "signal" || seg.quoted))
      return fault("信号须由引号外的动作发出");
    if (channel === "action" && a.class === "signal") return fault("信号须写明实际渠道");
    if (a.class === "thought" && !["thought", "memory"].includes(channel)) return fault("心声与渠道冲突");
    if (inactive.includes(channel)) {
      hidden.add(id);
      if (channel === "meta") result.meta = true;
      if (channel === "script") explain.push("代写他人的言行或结果未采纳，本拍不据此记账。");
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
    if (risky(a) && to.length !== 1) return fault("强制性须绑定唯一对象");
    const item = { ...a, id, text, channel, to, literal: quote?.text || "", witnesses: audience.seen(channel, to) };
    if (channel === "report" && isSpeech(item.type)) {
      item.type = "say";
      item.ref = "";
    }
    if (item.when?.kind === "event") {
      if (
        !item.when.event ||
        (J.route === "check" && !["sound", "visual", "private"].includes(channel)) ||
        risky(a) ||
        !["direct", "report", "sound", "visual", "private"].includes(channel)
      ) {
        const dim = "condition" + id;
        const now = channel === "action" || (J.route === "check" && isSpeech(a.type));
        result.unstable = true;
        explain.push("条件须由本拍现场实际发生的事件核实，本拍结束后失效。");
        if (!chosen[dim])
          return choices(dim, [
            ...(now
              ? [["now", "现在就做"]]
              : !item.when.event && ["direct", "sound", "visual"].includes(channel)
                ? need.events.map((e) => [e, EVENT[e] + "时才发出"])
                : []),
            ["wait", "本拍等待"],
          ]);
        if (chosen[dim] === "wait") {
          hidden.add(id);
          continue;
        }
        item.when =
          chosen[dim] === "now"
            ? null
            : { kind: "event", event: chosen[dim], target: chosen[dim] === "allies" ? "" : need.people[0] };
      }
    }
    if (
      delayed(item.when) &&
      item.when.kind !== "event" &&
      !bound.some((x, i) => x.at && !delayed(x.when) && item.when.refAct === `A${i + 1}`)
    )
      return fault("时序必须指向本手可执行的前项");
    if (delayed(item.when) && !["direct", "report", "visual", "sound", "private"].includes(channel))
      return fault("需检定的动作不能挂作免骰后项");
    if (channel === "private") {
      if (!audience.private(to)) {
        notes.push("传音未成，未送达。");
        hidden.add(id);
        continue;
      }
      explain.push(`只传给${audience.name(to[0])}，旁人听不到。`);
    }
    if (channel === "writing") {
      if (seg.quoted || !quote || a.type !== "deed") return fault("书写须有引号外动作和字样");
      if (!audience.writing(a.ref)) {
        notes.push("手边没有可用的书写条件，未写下字样。");
        hidden.add(id);
        continue;
      }
      if (item.witnesses.length) explain.push("题字会被看见，字样不朗读。");
    }
    if (a.class === "spell") {
      if (seg.quoted || !quote || delayed(item.when) || channel !== "direct")
        return fault("施术须有引号外的实施动作和当场念出的引文");
      if (result.chant) return fault("每拍只可施术一次");
      result.chant = true;
      messages.push({
        ...item,
        id: id + "-voice",
        channel: "direct",
        type: "say",
        text: quote.text,
        when: { kind: "before" },
        witnesses: audience.seen("direct", to),
      });
      item.ref = "";
      result.spell = audience.spell(a.ref, to);
      if (!result.spell) {
        messages.at(-1).failedSpell = true;
        notes.push("咒已念出，术未生效。");
        hidden.add(id);
        continue;
      }
    }
    if (
      ["private", "visual", "sound", "writing"].includes(channel) ||
      delayed(item.when) ||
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
    if (missing.length && !risky(a)) {
      item.type = isSpeech(item.type) ? "say" : "deed";
      item.ref = "";
      item.variant = "";
    }
    acts.push(item);
  }
  if (acts.some((a) => referenced.has(a.segment)) || messages.some((a) => referenced.has(a.segment)))
    return fault("改读的引文不得同时当作另一条言行");
  if (read.segs.some((s) => s.quoted && !referenced.has(s.id) && !bound.some((a) => a.at?.seg === s.id)))
    return fault("遗漏完整引文，请说明归属");
  if (result.meta && !acts.length && !messages.length && !notes.length && !explain.length) {
    result.interface = true;
    explain.push("这是戏外请求。查看提示不耗回合，按戏内继续则本拍未对外行动。");
  }
  if (J.touch.length && !bound.some((a) => a.at && (risky(a) || a.class === "probe" || isSpeech(a.type))))
    return fault("约束没有对应的言行");
  if (["force", "unsure"].includes(J.force) && !bound.some(risky)) return fault("o_force 必须对应引号外的实施动作");
  if (!acts.length) return { ...result, J: neutral({ ...J, acts }), quiet: true };
  const forced = acts.filter(risky);
  // 两项彼此独立的实施请求不能借同一骰一起得手。交手优先，保留附带台词。
  const physical = acts.find((a) => a.class === "physical" && !a.at.quoted);
  if (!forced.length && physical) {
    for (const a of [...acts]) {
      if (a === physical || (!["give", "fulfil", "accept"].includes(a.type) && a.class !== "physical")) continue;
      explain.push(`本拍只判 ${physical.id} 的交手，${a.id} 未执行。`);
      acts.splice(acts.indexOf(a), 1);
      hidden.add(a.id);
      J = { ...J, effects: [], great: [] };
    }
  }
  const subject = forced[0] || physical || acts.find((a) => !isSpeech(a.type)) || acts[0];
  result.target = subject.to[0];
  if (acts.some((a) => a.to.length !== 1 || a.to[0] !== result.target)) return fault("实施行为须能唯一绑定主对象");
  if (result.spell && acts.some((a) => a.class === "physical")) return fault("一次只能有一个主判");
  if (J.touch.length && forced.length && acts.some((a) => a.class === "probe"))
    return fault("约束不能同时归给强制行为与另一条试探");
  if (
    hidden.size ||
    messages.length ||
    acts.some((a) => a.channel === "report" || !a.witnesses.includes(need.people[0]))
  ) {
    J = { ...J, impacts: J.impacts?.filter((x) => acts.some((a) => a.text.includes(x.ev))), tracks: [], expr: "" };
    if (!acts.some((a) => a.type === "deed")) J = { ...J, effects: [], great: [] };
  }
  const force = forced.some((a) => a.class === "forced")
    ? "force"
    : forced.length
      ? "unsure"
      : acts.some((a) => a.class === "probe")
        ? "ask"
        : "na";
  if (J.force && J.force !== force && (forced.length || ["force", "unsure"].includes(J.force)))
    return fault("o_force 必须对应引号外的实施动作，与逐条亲近分类两处对不上");
  if (J.touch.length && !forced.length && !acts.some((a) => a.class === "probe" || isSpeech(a.type)))
    return fault("n_touch 没有对应的试探或实施动作");
  if (forced.length && J.force && J.ask !== "intimacy" && J.touch.length) return fault("强制性与约束作用域两处对不上");
  if (physical && !forced.length) {
    if (J.ask === "harm" && J.route === "auto" && J.stake.kind === "none") return fault("这是交手，不能填免骰");
    J = { ...J, ask: "harm", force: "na", touch: [], stake: { ...J.stake, kind: "combat" } };
    if (J.route !== "impossible") J.route = "check";
  } else if (result.spell) {
    J = { ...neutral(J), route: "check", stake: { ...J.stake, kind: "maneuver", risk: "high" } };
  } else J = { ...J, force: J.force || force, ask: forced.length ? "intimacy" : J.ask };
  return { ...result, J: { ...J, acts } };
}
