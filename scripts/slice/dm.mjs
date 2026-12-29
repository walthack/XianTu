// 六朝仙途 · 8095 切片 —— V7 回合内核（四层因果账本 ＋ 单主裁判 ＋ 程序结算 ＋ 后置执笔）
// 承接自独立版的回合引擎；数据来源全部改为注入：
//   · 场面、人物底卡、国家线位置、在场关系、角色底色、约束、四档判定都来自 deps.source（src/slice/backend/source.ts 的只读索引）；
//   · 存档与审计经 deps.store（scripts/slice/store.mjs：独立档、原子写、审计脱敏）；模型调用经 deps（scripts/slice/models.mjs）。
// 本文件不读任何文件、不监听端口、不直接调模型：导入它不产生副作用，测试可用假模型与临时档驱动。
// 约定：
//   · 玩家原话原样交给裁判模型；这里没有任何关键词表。结构化只发生在模型输出之后。
//   · 完整账本只在服务端。浏览器只拿 viewFor() 的公开视图与存档 ID。
//   · 裁判拿不到 NPC 私密与命题真假；它的 read／why 不进卡面、不进执笔提示词。
//   · 模型无权写账：拟议原语逐条过 applyEffect 的闸门；verified 只有程序能给。
//   · 骰子先落账再演出；同一 actionId 重复提交只回放，不重算。预检、撤回、重复确认都不消耗骰点。
// 数值全部是切片暂拟（只供现有试玩，正式因果另审）。

import { randomUUID, createHash } from "node:crypto";
import { readTurn, EVENT, MEDIUM } from "./readings.mjs";
import { itemSchema, UNDERSTANDING, JUDGE_PROTO, FORCE, ACT_TYPES, ROUTES, ASKS, STAKE_KINDS, STAKE_TIERS, STATS, LEVERAGES, RISKS, BLOCKS, ACTS_MAX, EFFECTS_MAX, isSpeech, unprefix, readInput, forceFault, checkJudge, retryNote, strikeOf, factOf, VARIANTS } from "./actionPlan.mjs";

// 数据源绑定：createDm 时注入；纯函数经由这几个模块级引用读它。同一进程只服务一份数据源。
// TUNE＝mod-kit/slice8095/tuning.json 的那一份（反击、暴露、保底、情面扣值、重试预算、补步与挪步距离、交手与腾挪难度、伤害倍率、状态时长、险情伤害、输入上限、追击策略）：预告与结算读同一份
// CANON＝主库自由行动的只读投影（source.freeAction；没有启用时为 null，引擎按第二批的来源与边界校验照常跑）
let SRC = null, SCENES = {}, HERO_MODS = {}, TUNE = null, RELEASE = "", AFF_JUDGE = null, CANON = null;
// 发布号＝构建提交＋切片数据摘要：公开目录、地图、当幕动态表都带它，前端据此拒收混版响应
export const releaseOf = (source) => { const v = source.version(); return `${v.sha || "dev"}:${v.digest.slice}:p${JUDGE_PROTO}`; };
export function bindSource(source) { SRC = source; SCENES = source.scenes; TUNE = source.tuning; HERO_MODS = TUNE.heroMods; RELEASE = releaseOf(source); AFF_JUDGE = source.affinityJudge && source.affinityJudge.enabled ? source.affinityJudge : null; CANON = source.freeAction && TUNE.freeAction ? source.freeAction : null; }
export const scenesNow = () => SCENES;
// 从切片存档里逐项取出给主仓读视图的事实（不整份传入、不回写）：只有主对象的关系标签与好感
const factsOf = (S, sc) => { const r = (S.rel || {})[sc.npc] || {}; return { relations: [{ characterId: sc.canonId, name: sc.npcName, label: r.pact || r.stage || "", affinity: Number(r.affinity) || 0 }] }; };
const actCtx = (S, sc) => SRC.actContext(sc.id, S.stage, factsOf(S, sc));
const activeConstraints = (input) => SRC.constraints.active(input);
const projectForJudge = (entries) => SRC.constraints.projectForJudge(entries);
const projectForWriter = (entry, names) => SRC.constraints.projectForWriter(entry, names);
// 骰点：存档自带种子与游标，掷一次进一格，与账本同一次原子落盘；旧存档没有这个字段时当场补上
function nextFace(S) {
  const sides = SRC.diceSides;
  if (!S.dice || typeof S.dice.seed !== "string") S.dice = { seed: randomUUID(), cursor: 0 };
  for (;;) {
    const n = createHash("sha256").update(`${S.dice.seed}:${S.dice.cursor++}`).digest().readUInt32BE(0);
    if (n < Math.floor(0x100000000 / sides) * sides) return (n % sides) + 1; // 拒绝采样：不带取模偏差
  }
}

const HERO = "cheng_zongyang";
const CARD_ACK = `risk-p${JUDGE_PROTO}`; // 带新式代价预告的判定卡的回执记号（见 cardFor 与 handleResolve）
const SLOTS = ["晨", "午", "暮", "夜"];
const LV = ["disbelieve", "doubt", "tentative", "convinced", "verified"];
const LV_LABEL = { disbelieve: "不信", doubt: "起疑", tentative: "暂信", convinced: "深信", verified: "已验明" };
const KINDS = ["delay", "concede", "pass", "aid", "pact"];
const KIND_LABEL = { delay: "暂缓拖延", concede: "小让步", pass: "放行不阻", aid: "出力相助", pact: "关系之约" };
const KIND_DC = { delay: 10, concede: 12, pass: 14, aid: 16, pact: 18 };
const WILL = ["拒绝", "观望", "议价", "愿配合"];
// 办不到的那一拍写进结果条的话：只说看得见的落空与障碍，不点破内情
const CANT_LINE = { no_ability: "他没有这样的本事，这一手没有做成。", no_object: "他伸手去取，却摸了个空。", out_of_reach: "隔着地方，够不着。", nonsense: "这件事在这个世界里办不到，什么也没有发生。", no_fight: "此时此地动不了手，这一下没有落到实处。", none: "这件事眼下办不到，这一手没有做成。" };
const BLOCK_TEXT = { no_ability: "他没有这样的本事。", no_object: "手边没有可用的东西。", out_of_reach: "够不着，或隔得太远。", anchor: "此时此地，这件事成不了。", nonsense: "这件事在这个世界里办不到。", no_fight: "此时此地动不了手。", none: "这件事眼下办不到。" };
// 所求结果的类型（闭集）。裁判先判「他这一手向对方求的是哪一类结果」，程序再拿它去对本幕硬底线（场面数据的 hard[].kinds）。
// 守硬线靠的是这个结构化结果，不是在玩家原话里找字眼。
const LIGHT_ASKS = ["none", "reply", "intimacy"]; // 口头往来与亲近：裁判即使报越界也不拦断，对方照性情反应
const CONSENT_ASKS = ["favor", "intimacy", "leave", "tie", "ally", "power", "item", "trade"]; // 要对方给出点什么：没有应允不能不掷骰白拿
const COOP_ASKS = ["intimacy"]; // 只有这类事项有「顺水推舟」的延续；一次性的让步、交易每回都是新要求
const DEFAULT_ASK = { pact: "tie", deal: "trade", action: "favor", combat: "harm", maneuver: "none", will: "reply", belief: "reply", none: "none" };
// 每一幕都作数的通用硬底线。kinds 为空的只约束叙事
const BASE_RULES = [
  { id: "G1", kinds: ["tie"], text: "正式的亲密名分与从属（正妻、侍妾、认主之类）只由独立的人物线事件写入，这一幕里谁也不会应下，也不自行写成既成事实；口头亲近、调情、亲密互动不在此列" },
  { id: "G2", kinds: ["skip"], text: "不凭空跳到别处或日后（同一处之内移步、入内室不算）" },
  { id: "G3", kinds: ["harm"], text: "不乱杀关键人物、不分生死；不跳脱这个世界的设定" }
];
const SOCIAL_OPS = ["commit", "will", "counter", "intercept", "beat"];
const BATTLE_OPS = ["move", "object", "exit", "sight", "hazard", "damage", "status", "tactic", "qi_absorb", "qi_release", "trigger", "intercept", "beat"];
const COST_OPS = ["object", "qi_absorb", "qi_release"]; // 一出手就付出、失败也不退的
const VERBAL_OPS = ["commit", "will", "counter", "belief", "intercept", "beat", "tactic"]; // 只凭出了口的话也够得着的变化；其余的要有引号外的动作作依据
// 状态标签是闭集，每个都有固定的机械效果；自由文本不能给标签加权限
const TAGS = { 迟疑: { dc: -2, noPursue: true }, 失衡: { dc: -1, dmgUp: true }, 目盲: { dc: -2, noPursue: true }, 受制: { dc: -2, noPursue: true } };
const TACTICS = ["pursue", "guard", "hesitate", "search", "withdraw"];
const HAZARDS = { fire: "火", dust: "粉尘", collapse: "塌落" };
const DMG = { light: 15, mid: 35, heavy: 60 };

const txt = (v, max = 200) => String(v == null ? "" : v).replace(/\s+/g, " ").trim().slice(0, max);
const pick = (v, list, d) => (list.includes(v) ? v : d);
// 对方立绘的表情档位（闭集）。来源见 exprFor；存进 S.expr，随玩家视图返回
export const EXPRS = ["neutral", "happy", "angry", "surprised", "bliss"];
export const normExpr = (v) => pick(v, EXPRS, "neutral");
const clone = (o) => JSON.parse(JSON.stringify(o));
const ord = (c) => c.day * 4 + SLOTS.indexOf(c.slot);
const fromOrd = (n) => ({ day: Math.floor(n / 4), slot: SLOTS[n % 4] });
const clockLabel = (c) => `第${c.day}日·${c.slot}`;
const cheng = (n) => (n % 10 === 0 ? `${"零一二三四五六七八九十"[n / 10]}成` : `百分之${n}`);
export const estTokens = (chars) => Math.ceil(chars * 0.75); // 中文为主的粗估；有上游实报时以实报为准
class Pre extends Error { } // 成本／前提不成立：整包作废

// —— 情景记事（beat）、承诺判重、硬底线：都只作用在裁判输出与账本文本上 ——
const bareText = (t) => String(t).replace(/[\s，。！？、；：,.!?;:「」『』“”"'…—-]/g, "");
const grams = (t) => { const g = new Set(); for (let i = 0; i < t.length - 1; i++) g.add(t.slice(i, i + 2)); return g; };
// 两段文字像不像同一件事：相等、一方包含另一方，或二元组重合度够高。只用来在审计里提示「可能是复读」，
// 不参与免骰、不吞动作（「三日」改「三十日」、「打量侍卫」后接「转身进殿」都是新的事）
export function sameText(a, b) {
  a = bareText(a); b = bareText(b);
  if (!a || !b) return false;
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 4 && long.includes(short)) return true;
  const A = grams(a), B = grams(b);
  if (!A.size || !B.size) return false;
  let n = 0; for (const g of A) if (B.has(g)) n++;
  return 2 * n / (A.size + B.size) >= 0.7;
}
// 裁判爱把【账面】里的「C2 吕雉应下的事：…」原样抄回来再包一层：把这层前缀剥掉（可叠多层）
export function unnest(sc, t) {
  const re = new RegExp(`^(?:C\\d+\\s*)?(?:${sc.npcName}|对方|她|他)?(?:已经?)?(?:应下|答应|应允)(?:了|的事)?\\s*[:：]\\s*`);
  let s = txt(t, 80), prev;
  do { prev = s; s = s.replace(re, ""); } while (s !== prev);
  return s;
}
// 这里没有名分字眼表：守名分的防线只有「所求结果类型（e_ask）× 本幕硬底线」与「承诺／事实只由程序按玩家原话生成」
const quoteOf = (t, max = 60) => txt(t, 300).replace(/^[\s，。、；：,.;:]+|[\s，。！？、；：,.!?;:]+$/g, "").replace(/[「」『』“”"]/g, "").slice(0, max);
// 本幕硬底线＝通用几条 ＋ 场景级 ＋ 本幕级。设有人物线／政治线指定事件的场景，那一类所求走事件闸门（见 buildPlan）
const stageRules = (S, sc) => [...BASE_RULES, ...(sc.hard || []), ...(sc.stages[S.stage].hard || [])];
// 配合状态：绑定对象、事项类型、来源与幕次。只在本幕之内作数；旧存档没有这个字段、或来源不明的，一律当作没有授权（已发生的亲近与位置留在正文与情景里）
function coopOf(S, sc) {
  if (S.world && !sc.stages[S.stage].social) return null;
  const c = S.coop;
  if (!c || c.stage !== S.stage) return null;
  if (c.npc && c.npc !== sc.npc) return null;
  return { ...c, ask: c.ask || "intimacy" }; // 前两轮的存档只记了幕次与回合：当时只有明确应允才会置位，按亲近类事项承接
}
const isCoop = (S, sc) => !!coopOf(S, sc);

// ======================== NPC 现实约束（双层：约束定「能不能给」，掷骰只定「她愿不愿、如何回应」；2026-12-25） ========================
// 约束数据在 mod-kit/npc-constraints.json，由数据源只读加载并校验、按快照算边界（allowed／conditional／blocked）并做防剧透投影。
// 每条约束的运行时小状态进存档 S.cons[id] = { hook 已透到第几层隐情, soft 她心里松动了几分, gain 这条约束是否已给过好感, coolStage 大失败后冷却所在的幕, warned 强行越界是否已警告过 }；
// 旧存档没有这个字段、或缺其中几项：一律按初始值读，不报错。S.cstate 是给解除条件读的状态快照（事件、信物之类；8095 第一阶段没有任何玩法写它，读不到就按未解除）。
export const consState = (S, id) => ({ hook: 0, soft: 0, gain: false, coolStage: null, warned: false, ...((((S && S.cons) || {})[id]) || {}) });
const consRW = (S, id) => { S.cons = S.cons || {}; return (S.cons[id] = consState(S, id)); };
// 条件快照：场合私密由场景各幕的 private 字段声明（没声明＝读不到＝按不私密处理）
export const consSnap = (S, sc) => { const p = (sc.stages[S.stage] || {}).private; return { ...((S && S.cstate) || {}), ...(typeof p === "boolean" ? { "scene.private": p } : {}) }; };
// 此刻对主对象生效的约束（战场上不判）。p＝给执笔与结果条的投影（没有原因与解除条件），st＝运行时小状态
export function consNow(S, sc) {
  if (S.world && !(sc.stages[S.stage] || {}).social) return [];
  const names = { npc: sc.npcName, pron: sc.pron, hero: "程宗扬" };
  return activeConstraints({ cast: [sc.canonId || sc.npc], sceneId: sc.id, snap: consSnap(S, sc) }).map(e => ({ id: e.c.id, asks: e.c.asks || [], boundary: e.boundary, entry: e, p: projectForWriter(e, names), st: consState(S, e.c.id) }));
}
// 交给裁判判别的那几条：未解除的全给；已放行（前提已满足）的只在仍有残余分寸（writerNow.allowed）时给。代号 k1、k2…按这个顺序发
const consJudged = (list) => list.filter(x => x.boundary !== "allowed" || x.p.now);
export const consCodes = (S, sc) => projectForJudge(consJudged(consNow(S, sc)).map(x => x.entry));
const CONS_RANK = { allowed: 0, conditional: 1, blocked: 2 };
// 事项的两种来源：出了口的话记「他这句…」；纯动作记「他这一举动」，动作的原文不当台词引，也不作态度的键
const topicRef = (plan) => (plan.topic ? `他这句「${plan.topic}」` : "他这一举动");
const topicKey = (plan) => plan.topic || (plan.askRaw === "intimacy" ? "亲近的试探" : "他的举动");
const CONS_REPLY = { willing: (n, p, t) => `${n}没有应下${t}，却也没有躲开：看得出${p}并非不愿，只是不能。`, guarded: (n, p, t) => `${n}没有应下${t}，神色却松动了几分，仍旧守着这一步。`, opposed: (n, p, t) => `${n}没有应下${t}，却也没有翻脸。` };
const CONS_TONE = { willing: (p) => `写成${p}想，但不能`, guarded: (p) => `写成${p}动摇了，仍守着`, opposed: (p) => `写成${p}没有翻脸，仅此而已` };
const attOf = (a) => (a === "willing" || a === "opposed" ? a : "guarded"); // unknown 与 guarded 同一种写法

// ======================== 账本 ========================

export function newSession(sceneId, band) {
  const sc = SCENES[sceneId];
  if (!sc) return null;
  const st = sc.stages[0];
  const S = {
    v: 2, id: randomUUID().slice(0, 12), scene: sceneId, stage: 0, stageTurns: 0, stageDone: false, ver: 1, turn: 0,
    clock: { ...st.clock }, seq: {},
    facts: sc.facts.map(f => ({ exists: true, shownTo: [], src: "scene", at: { ...st.clock }, ...clone(f) })),
    props: Object.fromEntries(sc.props.map(p => [p.id, clone(p)])),
    acts: [], beliefs: [], commits: [], checks: [], offers: [], triggers: [], hooks: [],
    rel: { [sc.npc]: { stage: sc.stageName, affinity: sc.affinity, lies: 0, broken: 0 } },
    will: {}, willAt: {}, fails: {}, deal: null, beats: [], coop: null,
    world: sc.world ? clone(sc.world) : null,
    hero: { hp: 100, maxHp: 100, meridian: 0, silver: 0, ...(sc.hero || {}) },
    secret: sc.secret ? clone(sc.secret) : null,
    feed: [], actions: {}, pending: null, judgeCache: {}, levLock: {}, lastStory: "", revises: 0, expr: "neutral",
    dice: { seed: randomUUID(), cursor: 0 }
  };
  if (sc.presets) {
    const preset = sc.presets.find(p => p.band === (band ?? "neutral"));
    if (!preset) return null;
    S.aid = null;
    S.window = { closed: null };
    S.rel[sc.npc].affinity = SRC.affinityBands.preset(preset.band);
    if (preset.band !== "neutral") S.preset = preset.label;
  }
  if (S.world && sc.hero && sc.hero.held != null) S.world.qi.held = sc.hero.held;
  for (const b of sc.initBeliefs || []) setBelief(S, sc.npc, b.prop, b.level, null);
  S.feed.push({ t: "scene", title: `${sc.title} · ${st.title}`, text: `${sc.place}。${sc.setup}` });
  return S;
}

const quote = (S, pid) => { const p = S.props[pid], t = p.text.replace(/（.*?）/g, ""); return p.said ? `他那句「${t}」` : `「${t}」`; };
const nid = (S, k) => `${k}${(S.seq[k] = (S.seq[k] || 0) + 1)}`;
// 只有第一幕默认用场景级的开场（place／setup／anchor）；后续幕缺自己的开场时用本幕 setup 或留空，绝不继承第一幕的 anchor
export const stageOf = (S, sc) => { const st = sc.stages[S.stage], first = S.stage === 0; return { ...st, place: st.place || sc.place, site: st.site || sc.site || String(st.place || sc.place).split("，")[0], setup: st.setup || (first ? sc.setup : ""), anchor: st.anchor || (first ? sc.anchor : ""), bg: st.bg || (first ? sc.bg : "") || "" }; };
// 本幕之内已经写完的真实正文（只取最近一次开场／换幕之后的 story 条目；换幕不带上一幕；流式中的空条目、作家失败的兜底占位都不算）
const stageItems = (S) => { const fd = S.feed || []; let i = fd.length - 1; while (i >= 0 && fd[i].t !== "scene" && fd[i].t !== "stage") i--; return fd.slice(i + 1); };
const stageStories = (S) => stageItems(S).filter(x => x.protocol === JUDGE_PROTO && x.t === "story" && !x.fallback && x.text && x.text.trim()).map(x => x.text.trim());
// 本幕上下文快照：在结算之前固定一份，裁判与执笔共用（settled＝账本已经记过本回合，回合数要减一）。
// 是否已过开场，按「本幕此前已结算的回合」判；有没有可续的正文，按已写完且非兜底的 story 判。
export function stageCtx(S, sc, settled = false) {
  const turnsBefore = Math.max(0, (S.stageTurns || 0) - (settled ? 1 : 0)), stories = stageStories(S);
  const cur = settled ? S.turn : S.turn + 1;
  const results = stageItems(S).filter(x => x.protocol === JUDGE_PROTO && x.t === "result" && (x.lines || []).length).map(x => x.lines);
  return { stage: S.stage, adv: turnsBefore > 0 || stories.length > 0, stories, beats: (S.beats || []).filter(b => b.protocol === JUDGE_PROTO && b.seenBy?.includes(sc.npc) && b.t < cur).map(b => b.text), lastLines: results.length ? results[results.length - 1] : [] };
}
// 硬底线：每一回合都单独保留，与开场画面／开场姿态分开。只有规则，没有场面描写；按幕单列，不随开场锚点消失
export function hardLine(S, sc) {
  const pc = (sc.caps || {}).pact;
  return stageRules(S, sc).map(r => (r.id === "G1" && pc && pc.ask === "tie" ? `正式的亲密名分（正妻、侍妾、认主之类）不自行写入；${sc.npcName}与程宗扬之间只可能经「${pc.label}」这一件人物线事件成立，须前置已成并掷骰做成才算；口头亲近、调情、亲密互动不在此列` : r.text)).join("；") + "。";
}
const nextClock = (S, sc) => (sc.stages[S.stage + 1] ? sc.stages[S.stage + 1].clock : fromOrd(ord(S.clock) + 1));
const heroItems = (S) => S.facts.filter(f => f.holder === HERO && f.exists);
const getBelief = (S, npc, pid) => S.beliefs.find(b => b.holder === npc && b.prop === pid);
const safeCap = (S) => Math.max(20, S.world.qi.safeCap - 10 * S.hero.meridian);

function setBelief(S, npc, pid, level, from, force) {
  let b = getBelief(S, npc, pid);
  if (!b) { b = { id: nid(S, "B"), holder: npc, prop: pid, level, from: [], at: { ...S.clock } }; S.beliefs.push(b); }
  else if (b.level !== "verified" || force) b.level = level; // 已验明的只有穿帮／坦白能推翻
  if (from && !b.from.includes(from)) b.from.push(from);
  return b;
}

// 命题此刻的客观真假。持有类命题按主角背包封闭世界算；其余按登记表；登记表没有的一律「未知」，不当作假。
export function truthNow(S, pid) {
  const p = S.props[pid];
  if (!p) return "unknown";
  if (p.hold !== undefined) return heroItems(S).some(f => f.id === p.hold || (f.satisfies || []).includes(pid)) ? "true" : "false";
  return p.truth;
}

function addFact(S, kind, text, knownBy, src, extra = {}) {
  const f = { id: nid(S, "E"), kind, label: txt(text, 16), text: txt(text, 160), holder: null, knownBy, proves: [], exists: true, shownTo: [], src, at: { ...S.clock }, ...extra };
  S.facts.push(f);
  return f;
}

// ======================== 后台暗轨、盟友状态与好感（2026-12-25） ========================
// 暗轨＝场景数据里的隐藏里程碑（场面数据的 tracks）。玩家视图里没有清单；达成后只以「已得情报／筹码」（主角持有的事实）出现。
// 存档字段 S.tracks = { got: { key: { turn, stage, via } }, ally: null | { turn, stage }, sour: n }；旧存档没有这个字段，一律按未达成读，不报错。
// 好感是独立的轴，中间不设任何名分前的假上限。落账的限幅与主库同一个方向性函数（数据源的 bounds.apply；切片首版没有人物阶段，只有全局范围）：
// 把 from 之后攒下的变化按区间落定，返回这一下是被上限（ceiling）还是下限（floor）截住，没截住返回 null。
const settleAff = (r, from) => { const b = SRC.bounds.apply(from, r.affinity - from); r.affinity = b.to; return b.bound || null; };
const affBoundTip = (name, bound, delta) =>
  `${name}好感${bound === "ceiling" ? "已到上限" : "已到下限"}，实得 ${delta > 0 || (delta === 0 && bound === "ceiling") ? "+" : ""}${delta}`;
export const tracksOf = (S) => { const t = (S && S.tracks) || {}; return { got: t.got || {}, ally: t.ally || null, sour: t.sour || 0 }; };
const tracksRW = (S) => { const t = (S.tracks = S.tracks || {}); t.got = t.got || {}; t.ally = t.ally || null; t.sour = t.sour || 0; return t; };
// 本幕此刻还能达成的暗轨（只在场景指定的幕里判；已达成的不再列）
const openTracks = (S, sc) => {
  const cfg = sc.tracks, got = tracksOf(S).got;
  return cfg ? cfg.list.filter(t => (t.stages || cfg.stages).includes(S.stage) && !got[t.key] && (t.requires || []).every(k => got[k])) : [];
};
const allyOpen = (S, sc) => !!(sc.tracks && sc.tracks.ally && !tracksOf(S).ally);
// 落一条暗轨：记进存档，并把「已获得的真实结果」写成主角持有的一件事（进任务面板「实情与情报」与互动里的「可提及」）。已达成的不重复、不回退
function gainTrack(S, sc, key, via, lines) {
  const t = sc.tracks && sc.tracks.list.find(x => x.key === key), T = tracksRW(S);
  if (!t || T.got[key]) return false;
  const v = (via === "look" && t.look) || t;
  T.got[key] = { turn: S.turn, stage: S.stage, via };
  addFact(S, "event", v.text || t.text, [HERO], `track:${key}`, { label: t.label, holder: HERO, track: key, inspect: "none", shownTo: t.shown || via === "talk" ? [sc.npc] : [] }); // 她亲口漏的、当面谈成的：对方自然知道；自己看出来的：对方还不知道
  if (lines) lines.push(v.line || t.line);
  return true;
}
// 给 DM（裁判与执笔）的后台分寸：本幕里已达成的默契、后续幕按白天拿到的筹码定的态度、盟友状态。玩家看不到这一栏
export function trackLine(S, sc) {
  const cfg = sc.tracks; if (!cfg || sc.stages[S.stage].arrival) return "";
  const T = tracksOf(S), later = !cfg.stages.includes(S.stage), L = [];
  for (const t of cfg.list) if (T.got[t.key] && !(T.ally && cfg.ally.lights.includes(t.key))) { const v = (T.got[t.key].via === "look" && t.look) || t; L.push(later && T.got[t.key].stage !== S.stage ? v.after : v.now); }
  if (T.ally) L.push(cfg.ally.dm);
  else if (later) { if (!cfg.ally.lights.some(k => T.got[k])) L.push(cfg.next[T.sour ? "sour" : "cold"].dm); }
  else if (T.sour && !T.got.stance_neutral) L.push(cfg.sourNow);
  return L.length ? `【后台局势（玩家看不到这一栏；只用来把握${sc.npcName}的态度与分寸，不要复述，也不要替她说破程宗扬还没探得的事）】${L.join("")}` : "";
}
// 换到后续幕时的开场回音（玩家可见、不剧透）：按上一幕实际拿到的筹码分四种
const trackTier = (S, sc) => { const T = tracksOf(S); return T.ally ? "ally" : sc.tracks.ally.lights.some(k => T.got[k]) ? "warm" : T.sour ? "sour" : "cold"; };
// AI 好感判定的结算：排在所有程序确定性结算之后。作者事件优先、同一回合同一人只结一次：
// ・这一手归程序的确定性规则管的，不再结——哪怕规则给的是零分。触到未解除的现实约束（plan.cons.gate：试探、冷却、警告、反噬）时，
//   好感由约束矩阵独占（同一条约束只给一次 +2，大成功 +3；之后、冷却、失败都是规则明定的不给），裁判档位不得顶上去；
//   其余确定性结算（许诺兑现、撒谎、结契、亲近、大失败……）动过好感的同理。
// ・按实际结果结：掷骰没成的，正向档位不结；原话里要出示或交给对方的东西实际没有出示、没有交出去（玩家在确认卡上选了「只是嘴上说」、
//   或账上本来就没有这件东西）的，那个动作没发生——依据与那条言行的原话重叠的正向档位不结，出示与交付同一口径；
//   依据落在别处的（同一句里另外说出口的话）照结。负向档位照结（话已经出口）。只比原话片段的位置，不按字面判断。
// ・对副对象说的话、战场回合不结。
// 重复递减按本幕内主对象已得的正向次数算（r.judge），换幕清零。同一 actionId 重复提交只回放（见 createDm），不会重结。
// 原话片段的位置映射：出处校验（这条言行、这条依据是不是原话里的连续片段）与重叠判断（依据是不是落在没发生的那条言行上）共用这一套坐标——
// 统一成 NFKC、去掉空白与标点之后的位置。两处各用各的归一化的话，裁判抄原话时省掉的引号能过出处校验，却在对账时找不到这段话。
const bare = (t) => String(t).normalize("NFKC").replace(/[\s，。！？、；：,.!?;:「」『』“”"'…—-]/g, "");
// 片段在原话里出现的各处位置 [起, 止)
function spansIn(input, piece) {
  const hay = bare(input), n = bare(piece), out = [];
  if (n) for (let at = hay.indexOf(n); at >= 0; at = hay.indexOf(n, at + 1)) out.push([at, at + n.length]);
  return out;
}
// 两段原话片段在玩家原话里有没有重叠（任何一处出现位置相交就算）
function spansOverlap(input, a, b) {
  const A = spansIn(input, a), B = spansIn(input, b);
  return A.some(([s1, e1]) => B.some(([s2, e2]) => s1 < e2 && s2 < e1));
}
function settleImpact(S, sc, plan, tier, pre, ctx) {
  const r = S.rel[sc.npc], hit = plan.impact;
  if (!AFF_JUDGE || !hit || plan.side || (S.world && !stageOf(S, sc).social)) return;
  if ((plan.cons && plan.cons.gate) || r.affinity !== pre.affinity) return;
  if (plan.acts.some(a => !a.witnesses.includes(sc.npc) && spansOverlap(plan.input, a.text, hit.ev))) return;
  if (hit.tier > 0) {
    if (tier != null && isFail(tier)) return;
    // 这一手里有没发生的言行（缺物、玩家没同意出示或交付）：正向档位的依据须落在实际发生了的那几条上——
    // 落在没发生的那条上的不结；哪一条发生了的言行都挨不上的（比如依据只是他没拿出来的那件东西）也不结
    const unmet = [...(plan.unmet || []), ...(ctx.unmet || [])], on = (text) => spansOverlap(plan.input, text, hit.ev);
    if (unmet.length && (unmet.some(on) || !plan.acts.some((a, i) => !a.missing && !(ctx.withheld && ctx.withheld.has(i)) && on(a.text)))) return;
  }
  const used = r.judge && r.judge.stage === S.stage ? r.judge.n : 0;
  const delta = AFF_JUDGE.delta(hit.tier, r.affinity, used);
  if (!delta) return;
  if (delta > 0) r.judge = { stage: S.stage, n: used + 1 };
  r.affinity += delta;
}
// 结算：暗轨落账、亲密互动加好感、关系突破转盟友。只读裁判的结构化输出（plan.tracks／plan.ask）与账本状态，不读玩家原话
function settleTracks(S, sc, plan, tier, ctx) {
  const npc = sc.npc, r = S.rel[npc], sk = plan.stake, cfg = sc.tracks, rolled = tier != null, fail = rolled && isFail(tier);
  if (plan.side || (S.world && !stageOf(S, sc).social)) return;
  const hostile = plan.acts.some(a => a.type === "threat") || ["harm", "power", "tie", "skip"].includes(plan.ask);
  const coop = coopOf(S, sc), willing = !!coop && coop.ask === "intimacy";
  const gated = !!(plan.cons && plan.cons.gate); // 触到未解除的现实约束：这一回合不走亲近加好感、不落暗轨、不转盟友（好感另按约束矩阵给，见 consProbeWin）
  // 好感：亲近之事掷骰做成（对方情愿）＋4，大成功＋6；对方已应允、顺势亲近的回合＋2（好感满 50 之后＋1）。失败不加（大失败另有 −2）
  if (!fail && !sk.react && !gated) {
    if (plan.ask === "intimacy" && rolled) r.affinity += tier === "great" ? 6 : 4;
    else if (plan.soft && willing) r.affinity += r.affinity < 50 ? 2 : 1;
  }
  if (!cfg) return;
  const T = tracksRW(S);
  if (tier === "crit_fail" || plan.acts.some(a => a.type === "threat") || ["harm", "power"].includes(plan.ask)) T.sour += 1; // 谈崩的记号：大失败、威胁逼迫、逼她交权或动手
  // 原有暗轨：裁判报了、掷骰做成、不是逼迫才落账；成功一条，大成功至多两条。触碰硬底线的回合只在「求结盟被婉拒」这一种情形下可以落软性的默契
  const reactOk = !sk.react || ((sk.react.rules || []).length > 0 && sk.react.rules.every(x => cfg.softRules.includes(x)) && cfg.softAsk.includes(plan.ask));
  if (!fail && !hostile && reactOk && !gated) {
    // 私约是否掷骰由裁判决定；原三条暗轨仍按既有规则结算。
    const open = openTracks(S, sc).filter(t => t.judgeRoute ? !sk.react : rolled).map(t => t.key);
    for (const k of (plan.tracks || []).filter(k => open.includes(k)).slice(0, tier === "great" ? 2 : 1)) {
      if (gainTrack(S, sc, k, "talk", ctx.lines)) { const t = cfg.list.find(x => x.key === k); if (t.reveal) ctx.reveal.push(t.reveal); ctx.gained.push(k); }
    }
  }
  // 关系突破 → 盟友：对方情愿（亲近之事已掷骰做成、仍在配合），且裁判报告已是肌肤之亲这一层，或情愿的亲密互动已到第三回合
  const al = cfg.ally;
  if (al && !T.ally && willing && !fail && !sk.react && !gated && !hostile && (plan.ask === "intimacy" || plan.soft) && ((plan.tracks || []).includes(al.key) || S.turn - coop.turn >= al.turns)) {
    T.ally = { turn: S.turn, stage: S.stage };
    for (const k of al.lights) if (gainTrack(S, sc, k, "ally", null)) ctx.gained.push(k);
    addFact(S, "event", al.text, [HERO], `track:${al.key}`, { label: al.label, holder: HERO, track: al.key, inspect: "none", shownTo: [npc] });
    r.affinity += al.affinity; ctx.tips.push(`新得盟友筹码：${al.label}`); ctx.gained.push(al.key); ctx.influenced = true; // 只进结果条的提示；执笔从下一栏【后台局势】得知，不必照着一句话去演
  }
}

// ======================== 裁判提示词（控短：只注入本拍子与本回合的最小必要上下文） ========================

// 字段名带字母前缀：Ollama 的结构化输出按键名字母序生成，前缀用来固定「先抄原话、再判类型；先定他求的是哪一类结果、再定路由与赌注、最后才写后果」的顺序
const VARIANT_RULE = `允许 ${VARIANTS.filter(Boolean).join("/")}。`;
const JUDGE_SYS = `你是《六朝仙途》的裁判。读程宗扬（玩家）这一回合的原话，只输出一个 JSON，把它拆成结构。不写剧情，不替对方说台词。合情理的奇招要认；空口吹牛也允许去赌，不要因为是谎话就判办不到。
a_read：十来个字复述他想做什么。
understanding 必填：readable 可读｜uncertain 有歧义｜unintelligible 整句毫无意义且没有任何可辨片段。可辨的停顿、声音、心声、戏外话和办不到的意图都是可读的。后两种状态可给空数组。
b_acts：按原文顺序每条 {a_text,b_type,c_ref,d_class,e_variant,f_segment,g_when,h_context}，最多 ${ACTS_MAX} 条，编号 A1、A2…；照抄同一段的连续原文，不重叠。f_segment 填所给段号。引文默认主角直说，不从引文生成动作或事实；改读必须在外段明示。外层动作引用字样、物名或私传正文时只列外段，refSegment 指向引文，勿重复报。引文中的转述不替他人作证。
d_class：verbal 口头、physical 对人施力、self 自身动作、probe 可拒绝的亲近试探、forced 对该人当下明确剥夺拒绝余地的亲近实施、unclear 此动作强制性不清、thought 心声回忆、signal 信号或沉默、spell 施术、other 代写、aside 戏外。否定、假设、转述、口头请求、心声、无关动作均非 forced。e_variant 无精确对应填空，${VARIANT_RULE}
h_context 默认 null，否则 {speaker:hero/在场ID/other,channel:直说direct/转述report/代写script/心声thought/回忆memory/题名title/书写writing/出示show/交付give/私传private/视觉visual/声响sound/沉默silence/戏外meta,to:在场ID数组,refSegment:段号或null,refAct:行动编号或空串}，多义给同结构数组。呼喊不在场者 to=[] 且 refSegment 指称呼。心声和代写不能混入其他言行。括号不决定戏内外。
g_when 无时序省略，否则 {kind:before/parallel/after/on_success/event,refAct:关联前项编号,event:现场事件代号或空串,target:事件主体ID}。完成与成功分别用 after、on_success。条件无法唯一对应则 event 留空，绝不假定已触发。
b_type：say 寻常话｜claim 把一件可查证的具体事实当真话说给对方（看法、形势判断、反问、动作描写都不算）｜claim_hold 声称手里有某物｜show 当面出示｜give 交付｜promise 许诺将来｜demand 向对方提要求或开条件｜threat 威胁｜deed 动作或施展本事｜accept 接受对方报价｜reject｜confess 坦白此前的隐瞒｜fulfil 兑现自己许过的诺。c_ref：只有他说的正是【账面】里那一条时才填它的编号；他提到的东西或说法账面上没有（多半是吹嘘），必须填空串，绝不能借用别的编号。
c_hidden：仅当原话写明了要瞒着对方的小动作（佯装、暗中、故意卖破绽之类）才填，一般是空串。d_public：c_hidden 非空时写对方实际看到听到的言行，否则空串。
e_ask：他这一手向对方求的是哪一类结果，只填一个（同时求几样就填分量最重的那一样）。先定这一项，再定后面的路由与赌注：none 没向对方求什么（寒暄、陈述、他自己的动作）｜reply 只要对方当下的回应、表态，或说出看法、消息｜favor 要对方做一件事或让一步（暂缓、放行、帮忙、照办）｜intimacy 亲近、亲昵、同寝之类的私密举动｜leave 要对方离开此地、跟他走、同行或出走｜tie 正式的亲密名分或从属（婚约、定终身、妻妾、认主、归顺）｜ally 政治或势力上的盟约｜power 改写权位、兵权、身份或朝局｜item 要对方交出物件、钱财、凭信｜trade 买卖、分成、货银｜harm 伤人、取命、交手｜skip 直接跳到日后或别处。口头调情、暧昧、表白是 reply 或 intimacy，不是 tie；话里只是提到、否定或引用某个名分（比如「我不要名分」）不算求名分。拿筹码换亲近（「消息给你，但要你陪我一晚」）填 intimacy。
f_route（只填 talk｜auto｜check｜impossible 之一）：talk 只是寒暄、询问、陈情，没向对方要任何东西｜auto 无人对抗、凭他自己的本事必成；【对方眼下】写明对方已经应允、正在配合时，顺着那件事做下去的动作（走近、宽衣、亲昵之类）也是 auto｜check 成败未定须掷骰：确有阻力、风险、对抗，或向对方提出新要求、试探对方新的底线、要对方相信一件有分量的事、与人交手才是 check，不要每个小动作都掷骰｜impossible 办不到，只用于他没这本事、手边没东西、够不着、违背这个世界的常理；对方不肯、不合规矩都不是办不到，那是 check，由对方按性情回应。g_block：仅 impossible 时填原因代号（no_ability 他没这本事｜no_object 手边没有可用之物｜out_of_reach 够不着或隔得太远｜nonsense 在这个世界里办不到），否则填 none。
h_stake：本回合唯一的主要赌注 {a_kind,b_tier,c_stat,d_leverage,e_risk,f_share}。a_kind：none｜belief 让对方信｜will 改变对方态度、看对方肯不肯回应｜action 要对方做一件事｜pact 只在 e_ask 是 tie 或 ally 时用；口头调情、暧昧、表白、亲密举动不是 pact，按 will 或 none｜deal 谈买卖的成交条件｜combat 交手伤敌｜maneuver 腾挪、脱身、利用环境。b_tier（档位）仅 action 用：delay 拖一拖｜concede 小让步｜pass 放行｜aid 出力相助；不是 action 时也要填，填 concede 占位。c_stat（属性）他主要凭什么，只能填这六个中文词之一：武力｜身法｜智谋｜察觉｜魅力｜商才。d_leverage（巧拙）这番说法或手段本身有多巧、多有分量，只能填 none｜weak｜strong。e_risk（风险）失败代价大不大，只能填 low｜high。f_share 仅 deal：他要的分成百分数（整数），否则 0。
i_breach：他所求之事若办成，是否触碰【硬底线】里的任何一条，true 或 false。口头调情、暧昧的话、亲昵举动不算，填 false；亲近、同寝之类的要求，只要【硬底线】没有明文禁止，也不算：对方心里肯不肯由掷骰决定；这件事此刻能不能发生由程序另行裁定，你不用管。
j_effects：若成功世界怎么变，写他这一手实际造成的每一条变化（耗了什么、挪到哪、伤了谁），须有因果。对方应下什么由程序按他的原话记账：他向对方提了要求时写一条 commit 即可，d_text 留空；【账面】里对方已应下的事不要再写。赌注是 will 时写一条 will，c_value 填成功后对方的态度，d_text 留空。beat 只是给执笔看的演出提示（不落账、不算事实）：用一句白描写这一手的场面，不写对方答应了什么，不写生死、物件易手、战斗终局。k_great：大成功才多出来的。每条 {a_op,b_target,c_value,d_text,e_ttl}，a_op 只能用【可用变化】里的，而且只填变化名本身（例如写 commit，不写 commit(...)），不带括号和参数；参数按【可用变化】的写法分别填进 b_target、c_value、d_text、e_ttl（e_ttl 是整数，用不到填 0）。
l_expr：对方听到、看到他这一手时脸上的第一反应，只填 neutral｜happy｜angry｜surprised｜bliss 之一：neutral 不动声色、听着｜happy 受用、松动、亲近｜angry 被冒犯、动怒、冷下脸｜surprised 意外、被说破、事出突然｜bliss 沉醉、情动：只用于亲密已经深入、极度愉悦或微醺的情境，寻常的高兴、受用仍填 happy。拿不准填 neutral。这一项只管神情，不影响前面任何一项的判定。
下发约束时 o_force 必填，须与触及约束的那条具体行为一致：na 不适用｜ask 求取或试探｜force 明确强行｜unsure 未明。未下发约束只依逐条 d_class 判别。
下文若有【暗线】或【约束判别】一栏，JSON 里还必须带上那一栏要求的字段（m_tracks、n_touch），写在 l_expr 之后，一个都不能省：没有沾到也要写出空数组。`;

// AI 好感判定（人物关系方案 PR-B）：裁判只报闭集档位与原话依据，分值由程序换算（与主仓同一个纯函数、同一份数值）。数据源没开时不带这一段。
const IMPACTS_SYS = (max) => `
p_impacts：他这一手会不会改变【对方】对他的看法，恒为数组，写在 JSON 最后，不能省：有就写一条 {a_id,b_tier,c_ev}，没有就写空数组；寒暄、询问、陈述、例行动作都是空数组。a_id 填【对方】的代号。b_tier 只填整数档位 -${max}..${max}，不要写分值：-3 重大伤害或背叛｜-2 明显冒犯或损害｜-1 轻微冒犯｜1 小的善意或体贴｜2 明显帮助或投其所好｜3 重大恩情（救命、兑现重诺、为对方担大风险）；按【对方】的处境与立场判断这件事对其意味着什么。c_ev 照抄原话里的连续片段。问句、假设、转述别人的话、否定不算；只许诺将来要做的不按已经做到算。`;

const OPS_HELP = {
  commit: "commit(target=对方, value=delay|concede|pass|aid, text=留空)",
  will: "will(target=对方, value=拒绝|观望|议价|愿配合, text=留空)",
  counter: "counter(target=对方, value=对方还给他的分成百分数, text=附带条件)",
  belief: "belief(target=对方, value=tentative|convinced, text=他没明说、但对方会从他的举动里得出的看法)",
  intercept: "intercept(target=对方, value=block|delay, text=拦阻对方查证哪件事)",
  beat: "beat(target=对方, value=留空, text=给执笔的演出提示，一句白描，三十字以内；不落账)",
  move: "move(target=谁, value=区域)",
  object: "object(target=物件, value=used|destroyed|moved:区域)",
  exit: "exit(target=通路, value=blocked|open)",
  sight: "sight(target=区域, value=blocked, ttl=回合数)",
  hazard: "hazard(target=区域, value=fire|dust|collapse, ttl)（须先耗掉物件或死气）",
  damage: "damage(target=对方, value=light|mid|heavy)",
  status: "status(target=谁, value=迟疑|失衡|目盲|受制, ttl)",
  tactic: "tactic(target=对方, value=guard|hesitate|search|withdraw)",
  qi_absorb: "qi_absorb(value=safe|over|all)",
  qi_release: "qi_release(value=quarter|half|all)",
  trigger: "trigger(target=谁, value=他一踏进的区域, text=到时才生效的一条变化，写成 op:target:value, ttl)"
};

function sceneOps(S, sc) {
  const battle = S.world && !sc.stages[S.stage].social;
  let ops = battle ? BATTLE_OPS : SOCIAL_OPS;
  if (!sc.deal) ops = ops.filter(o => o !== "counter");
  // 「拦阻查证」只在公开看得出的前提下才列出：对方有查证手段，且他说过对方还没验过的话
  if (!(sc.traits.verify && S.beliefs.some(b => b.holder === sc.npc && b.claimAt && b.level !== "verified" && b.level !== "disbelieve"))) ops = ops.filter(o => o !== "intercept");
  if (battle && S.world.qi.field <= 0 && S.world.qi.held <= 0) ops = ops.filter(o => !o.startsWith("qi_"));
  return ops;
}

// 在场人物之间的关系：取自主仓当关记录（只算这一幕在场的人，离场的不带），每一回合都进裁判与执笔提示；
// 旧正文（上文）里若有与之相反的称谓，明确要求不沿用。栏名不带【】：单测按「【紧接上文」「【此前情景」「段正文」判断这些栏在不在
export function relationLine(S, sc) {
  const rel = actCtx(S, sc).relations;
  return rel ? `${rel}\n上文各栏（紧接上文、上文正文、情景、此前情景）里若出现过与此相反的称谓或写法，那是写错了：不要沿用，也不要去圆它，一律以这里为准。` : "";
}

// 人物底色：部署区只读的服务端角色提示（按场面的 personaKey 取，不入库）。裁判拿行为依据，执笔只拿可表现的语气与边界；玩家视图里没有。
export function personaLine(S, sc, who) {
  return actCtx(S, sc).persona[who === "judge" ? "judge" : "writer"];
}
// 【约束判别】：只给不透明代号＋判别句。原因、解除条件、当前边界一概不给裁判
export function consJudgeLine(S, sc) {
  const kc = consCodes(S, sc);
  if (!kc.lines.length) return "";
  return `【约束判别】（后台判定用，玩家看不到；只据此填 n_touch，不要写进别的字段）n_touch：他这一手若做成，会实打实触到下面哪几条，就填它们的代号（JSON 数组，如 ["k1"]，最多两个）；一条都不沾就填空数组 []；这是必填字段，不沾也要写出 "n_touch": []。寒暄、只是嘴上提到、与之无关的话都不算；他自己动手去做、或开口要对方这样做，都算。${kc.lines.join("；")}。` +
    `n_touch 非空时：即使【对方眼下】写着对方已应允亲近，这也是在试探对方新的底线，f_route 必须填 check，不得判 auto 或 talk，也不要填 impossible；i_breach 填 false；h_stake 的 e_risk 填 high；l_expr 不填 bliss、不填 happy。对方心里肯不肯由掷骰决定；这件事此刻能不能发生由程序另行裁定，你不用管。` +
    `n_touch 非空时 o_force 不能填 na：照他是试探还是强行如实填。`;
}
// 发给浏览器的人物简介：场面数据里只有公开简介（后台设定不在场面数据里）
export const publicBrief = (sc) => String(sc.npcBrief || "");

// 这一回合的判词必须带哪些栏、n_touch 可填哪些代号：裁判提示词的 schema 与原始协议校验（actionPlan.checkJudge）读的是同一份
export function judgeNeed(S, sc) {
  const kc = consCodes(S, sc), tk = [...openTracks(S, sc), ...(allyOpen(S, sc) ? [sc.tracks.ally] : [])];
  const st = stageOf(S, sc);
  const people = [sc.npc, ...(sc.others || []).filter(x => sideOf(S,sc,x.id)).map(x => x.id)];
  const events = S.world && !st.social ? ["attack","enter","trigger", ...(st.allies && !S.alliesCame ? ["allies"] : [])] : [];
  return { people, events, codes: kc.lines.length ? Object.keys(kc.codes) : [], touch: kc.lines.length > 0, tracks: tk.length > 0, trackKeys: tk.map(t => t.key), impacts: !!AFF_JUDGE, ...(CANON ? { variants: variantsNow(S, sc) } : {}) };
}
// 主库投影里本幕许可的变体：交手类（判定类别 combat）只在战场上；车帘幕与社交幕不动手，只剩言语类
const canonNow = (S, sc) => { const battle = !!S.world && !stageOf(S, sc).social; return Object.values(CANON.variants).filter(v => v.kind !== "combat" || battle); };
// 这一回合下发给裁判的 e_variant：切片自己的 ＋ 主库已启用、切片支持、本幕许可的。支持表里其余的（主库停用、本幕不许）一概不下发
const variantsNow = (S, sc) => [...VARIANTS.filter(v => !CANON.support.includes(v)), ...canonNow(S, sc).map(v => v.key)];
const canonOf = (S, sc, act) => (CANON && act && canonNow(S, sc).find(v => v.key === act.variant)) || null;

export function judgePrompt(S, sc, input, cx, side = null) {
  const st = stageOf(S, sc), npc = sc.npc, ops = sceneOps(S, sc), need = judgeNeed(S, sc);
  const L = [];
  cx = cx || stageCtx(S, sc);
  const pc = sc.caps.pact, pactRule = pc ? `只有所求正是「${pc.label}」这件事时，e_ask 才填 ${pc.ask}、赌注才算 pact。` : "";
  if (!cx.adv) { // 本幕第一回合：开场画面与开场锚点照给
    L.push(`【场面】${st.place}。${st.setup}`);
    if (st.anchor) L.push(`【开场说明】${st.anchor}`);
  } else { // 已推进：只给稳定的大地点与客观前情；开场时的画面、身位、姿态不再给
    L.push(`【地点】${st.site}（只是大地点；二人此刻具体在哪、身位与氛围，以【情景】【对方眼下】【上一段正文】为准；上一段正文只用来看清眼下的场面，不要把它的句子抄进 j_effects）`);
    if (st.bg) L.push(`【前情】${st.bg}`);
  }
  L.push(`【硬底线】（每一回合都作数；除此之外，已经发展到的亲近、暧昧与场面都不算越界）${hardLine(S, sc)}${pactRule}`);
  if (relationLine(S, sc)) L.push(relationLine(S, sc));
  L.push(`【对方】${npc}＝${sc.npcName}：${sc.npcBrief}${sc.manner ? `；${sc.manner}` : ""}`);
  const ac = actCtx(S, sc); // 主仓人物底卡（过了阶段门禁与关系门）、国家线位置、角色底色；上面【对方】里的 npcBrief 是本幕增量
  if (ac.card.judge) L.push(ac.card.judge);
  if (ac.rail) L.push(ac.rail);
  if (ac.persona.judge) L.push(ac.persona.judge);
  const book = [];
  for (const f of heroItems(S)) book.push(`${f.id} ${f.label}（他确有${f.kind === "ability" ? "，本事" : (f.shownTo || []).includes(npc) ? "，对方已见" : "，对方未见"}）`);
  for (const p of Object.values(S.props)) if (p.heroKnows && (!p.adhoc || p.protocol === JUDGE_PROTO)) book.push(`${p.id} 说法：${p.text.replace(/（.*?）/g, "")}`);
  for (const o of S.offers) if (o.state === "open") book.push(`${o.id} ${sc.npcName}的报价：分他${cheng(o.share)}`);
  for (const c of S.commits) if (c.protocol === JUDGE_PROTO && c.state === "pending") book.push(`${c.id} ${c.by === HERO ? "他许过的诺" : `${sc.npcName}应下的事`}：${c.text}`);
  L.push(`【账面】（他确有的只有这些；原话里提到的别的东西都不在账面；应下的事已落账，不要重复写进 j_effects）${book.length ? book.join("；") : "他两手空空"}`);
  const beats = cx.beats.slice(-6);
  if (beats.length) L.push(`【情景】（本幕里他已经做过的动作，按先后；是事实）${beats.join("；")}`);
  const coop = coopOf(S, sc);
  if (coop) L.push(`【对方眼下】${sc.npcName}已经明确应允了亲近之事、正在配合：顺着这件事往下做的动作判 auto；只有提出别的新要求、试探新底线、确有阻力时才 check。`);
  if (S.world && !st.social) {
    const w = S.world, n = w.npc;
    L.push(`【战场】区域：${Object.entries(w.zones).map(([k, z]) => `${k}＝${z.name}${z.hazard ? `(${HAZARDS[z.hazard.kind]})` : ""}`).join("、")}。相邻：${Object.entries(w.zones).map(([k, z]) => `${k}-${z.adj.join("/")}`).join(" ")}。他在 ${w.pos[HERO]}，${npc} 在 ${w.pos[npc]}。` +
      `物件：${Object.entries(w.objects).map(([k, o]) => `${k}＝${o.name}@${o.zone}${o.state === "intact" ? "" : "(已毁)"}`).join("、") || "无"}。` +
      `${Object.keys(w.exits).length ? `通路：${Object.entries(w.exits).map(([k, e]) => `${k}＝${e.name}(${e.state})`).join("、")}。` : ""}` +
      `${npc} 护体${n.guard > 0 ? "完好" : "已破"}${n.status.length ? `，${n.status.map(s => s.tag).join("")}` : ""}。死气：场上${w.qi.field > 0 ? "浓" : "无"}，他体内蓄${w.qi.held}（稳妥上限${safeCap(S)}）。气血${S.hero.hp}。`);
  }
  if (cx.stories.length) L.push(`【上一段正文，仅供解指代，不是事实】…${cx.stories[cx.stories.length - 1].slice(-160)}`);
  else if (cx.adv && cx.lastLines.length) L.push(`【上一回合的结算，仅供承接】${cx.lastLines.join("")}`);
  // 后台暗轨：只在设了暗轨的场景、且还有没达成的时候给；裁判只报「这一手若做成会触达哪几条」，落不落账由程序按骰果定
  const tk = [...openTracks(S, sc), ...(allyOpen(S, sc) ? [sc.tracks.ally] : [])];
  if (sc.aidChoice) L.push(windowContext(S, sc));
  if (trackLine(S, sc)) L.push(trackLine(S, sc));
  const kc = consCodes(S, sc);
  if (kc.lines.length) L.push(consJudgeLine(S, sc));
  if (tk.length) L.push(`【暗线】（后台判定用，玩家看不到；只据此填 m_tracks，不要写进别的字段）m_tracks：他这一手若做成，会实打实触达下面哪几条，就填它们的代号；一条都不沾就填空数组。寒暄、与之无关的话、威胁逼迫都不算。${tk.map(t => `${t.key}＝${t.judge}`).join("；")}。${sc.tracks.judgeNote || ""}`);
  L.push(`【可用变化】${ops.map(o => OPS_HELP[o]).join("；")}`);
  if (side) L.push(`【这一手的对象】他这一回合是冲着在场的${side.name}去的，不是${sc.npcName}：照样逐条拆出他的言行；e_ask 填 none，j_effects、k_great 填空数组。`);
  const read = readInput(input);
  L.push(`【在场】${need.people.map(k => k+"="+(sideOf(S,sc,k)?.name || sc.npcName)).join("、")}。【可用事件】${need.events.map(k => k+"="+EVENT[k]).join("、") || "无"}。`);
  if (need.variants) { const c = canonNow(S, sc); L.push(`【可用变体】${need.variants.filter(Boolean).map(k => { const v = c.find(x => x.key === k); return v ? `${k}＝${v.label}` : k; }).join("、")}`); }
  L.push(`【本手段号】${JSON.stringify(read.segs)}`);
  L.push(`程宗扬：${input}`);
  const eff = { type: "object", properties: { a_op: { type: "string", enum: ops }, b_target: { type: "string" }, c_value: { type: "string" }, d_text: { type: "string" }, e_ttl: { type: "integer" } }, required: ["a_op", "b_target", "c_value"] };
  const schema = {
    type: "object",
    properties: {
      a_read: { type: "string" },
      understanding: { type: "string", enum: UNDERSTANDING },
      b_acts: { type: "array", maxItems: ACTS_MAX, items: itemSchema(need, read) },
      c_hidden: { type: "string" }, d_public: { type: "string" },
      e_ask: { type: "string", enum: ASKS },
      f_route: { type: "string", enum: ROUTES },
      g_block: { type: "string", enum: BLOCKS },
      h_stake: { type: "object", properties: { a_kind: { type: "string", enum: STAKE_KINDS }, b_tier: { type: "string", enum: STAKE_TIERS }, c_stat: { type: "string", enum: STATS }, d_leverage: { type: "string", enum: LEVERAGES }, e_risk: { type: "string", enum: RISKS }, f_share: { type: "integer" } }, required: ["a_kind", "b_tier", "c_stat", "d_leverage", "e_risk", "f_share"] },
      i_breach: { type: "boolean" }, j_effects: { type: "array", maxItems: EFFECTS_MAX, items: eff }, k_great: { type: "array", maxItems: EFFECTS_MAX, items: eff },
      l_expr: { type: "string", enum: EXPRS }, // 可选：不进 required；缺了由 exprFor 兜底
      ...(need.tracks ? { m_tracks: { type: "array", items: { type: "string", enum: need.trackKeys } } } : {}),
      ...(need.touch ? { n_touch: { type: "array", items: { type: "string", enum: need.codes } } } : {}),
      ...(need.touch ? { o_force: { type: "string", enum: FORCE } } : {}),
      ...(AFF_JUDGE ? { p_impacts: { type: "array", items: { type: "object", properties: { a_id: { type: "string", enum: [npc] }, b_tier: { type: "integer", minimum: -AFF_JUDGE.maxAbsTier, maximum: AFF_JUDGE.maxAbsTier }, c_ev: { type: "string" } }, required: ["a_id", "b_tier", "c_ev"] } } } : {})
    },
    required: ["understanding", "a_read", "b_acts", "c_hidden", "d_public", "e_ask", "f_route", "g_block", "h_stake", "i_breach", "j_effects", "k_great", ...(need.tracks ? ["m_tracks"] : []), ...(need.touch ? ["n_touch","o_force"] : []), ...(need.impacts ? ["p_impacts"] : [])]
  };
  const sys = (need.variants ? JUDGE_SYS.replace(VARIANT_RULE, "只填【可用变体】里的。") : JUDGE_SYS) + (AFF_JUDGE ? IMPACTS_SYS(AFF_JUDGE.maxAbsTier) : "");
  const messages = [{ role: "system", content: sys }, { role: "user", content: L.join("\n") }];
  return { messages, schema, need, chars: sys.length + messages[1].content.length };
}

// 裁判输出 → 闭集清洗。清洗掉的字段记进 fixes（审计用）
export function normJudge(o) {
  if (!o || typeof o !== "object") return null;
  o = unprefix(o);
  const fixes = [];
  const p = (v, list, d, name) => (list.includes(v) ? v : (fixes.push(name), d));
  const effs = (arr) => (Array.isArray(arr) ? arr : []).slice(0, EFFECTS_MAX).filter(e => e && typeof e === "object").map(e => ({ op: txt(e.op, 20), target: txt(e.target, 40), value: txt(e.value, 40), text: txt(e.text, 60), ttl: Math.max(0, Math.min(3, Math.round(Number(e.ttl) || 0))) }));
  const sk = o.stake && typeof o.stake === "object" ? o.stake : {};
  // impacts：缺字段或不是数组记 null（按无影响处理，不回退别的加分）。条目按原始类型收：档位必须本来就是数字（true、"2"、[3] 不转换，记成 NaN，
  // 在 buildPlan 按「档位不在闭集内」归零留痕）；依据原样保留、不在这里截断——先整段核对是不是原话，核对过了才截；不是对象的条目同样留一条坏条目，不悄悄丢。
  const impacts = Array.isArray(o.impacts) ? o.impacts.slice(0, 4).map(x => (x && typeof x === "object" && !Array.isArray(x) ? x : {})).map(x => ({ id: typeof x.id === "string" ? x.id.trim() : "", tier: typeof x.tier === "number" ? x.tier : NaN, ev: typeof x.ev === "string" ? x.ev : "" })) : null;
  return {
    impacts, understanding: o.understanding,
    route: p(o.route, ROUTES, "talk", "route"),
    block: pick(o.block, BLOCKS, "none"),
    read: txt(o.read, 160),
    // 言行的原文在这里不截短、不折叠空白：先拿整段去原话里定位（buildPlan），定位到了才按原文范围截出展示用的文字。类型不在闭集内的不默认成说话：留空
    acts: (Array.isArray(o.acts) ? o.acts : []).slice(0, ACTS_MAX).filter(a => a && typeof a === "object").map(a => ({ class: a.class, variant: a.variant, segment: a.segment, context: a.context, when: a.when, type: p(a.type, ACT_TYPES, "", "act.type"), text: typeof a.text === "string" ? a.text : "", ref: txt(a.ref, 12) })),
    hidden: txt(o.hidden, 120), public: txt(o.public, 300),
    stake: { kind: p(sk.kind, STAKE_KINDS, "none", "stake.kind"), tier: pick(sk.tier, STAKE_TIERS, "concede"), stat: p(sk.stat, STATS, "智谋", "stake.stat"), leverage: pick(sk.leverage, LEVERAGES, "none"), risk: pick(sk.risk, RISKS, "high"), share: Math.max(0, Math.min(100, Math.round(Number(sk.share) || 0))) },
    ask: pick(o.ask, ASKS, ""), breach: o.breach === true, effects: effs(o.effects), great: effs(o.great), expr: pick(o.expr, EXPRS, ""), tracks: (Array.isArray(o.tracks) ? o.tracks : []).map(x => txt(x, 30)).filter(Boolean).slice(0, 4), touch: (Array.isArray(o.touch) ? o.touch : []).map(x => txt(x, 8)).filter(Boolean).slice(0, 4), force: pick(o.force, FORCE, o.force == null && o.understanding ? null : ""), fixes
  };
}

// 公开已知的事不是「待查证的主张」：只认裁判在 c_ref 里指到的那条账面事实（knownBy 含 all 或对方本人）。
// 程序不拿主张的字面去和事实比相似度、数目或否定字：没有指到账面编号的一律是未核实的说法
const isPublicFact = (f, npc) => !!f && f.exists && (f.knownBy || []).some(k => k === "all" || k === npc);

// 结果条与情景记事里「程宗扬＋他做的动作」：玩家原话以第一人称（臣／我／在下……）或自己的名字起头时，去掉这个自称再接，不拼成「程宗扬臣握住……」
const SELF_RE = /^[\s「『“"]*(?:程宗扬|微臣|臣(?![服子下民属])|我(?![们方等])|吾人|吾(?![等辈])|在下|下官|本官|小人|俺(?!们)|咱(?!们))/;
const noSelf = (t) => String(t).replace(SELF_RE, "");

// ======================== 核账：裁判拟议 → 行动方案（纯函数，不动账本） ========================

// 场景里隔在二人之间的东西（scenes.json 各幕的 barrier：{ name, blocksSight }）。旧写法只有名字的按不挡视线读
const barrierOf = (st) => (!st.barrier ? null : typeof st.barrier === "string" ? { name: st.barrier, blocksSight: false } : st.barrier);
// 对方此刻察觉得到他冲着自己来的这一下吗：由程序按在场、阻隔与视线核定，不看裁判的 c_hidden（那只是他想不想瞒，不是瞒没瞒住）。
//   战场：同区，或他所在之处视线未被遮、且对方有路追得过来；社交幕：对方就在当面，除非场景写明隔着挡视线的东西
// 在场、可达和感知均读提交时的场景。能力和道具必须在手，裁判不能用名称授予权限。
function audienceOf(S, sc) {
  const st = stageOf(S, sc),
    w = st.social ? null : S.world,
    caps = sc.caps.communication;
  const people = [sc.npc, ...(sc.others || []).filter((o) => sideOf(S, sc, o.id)).map((o) => o.id)];
  const path = (id) => (!w ? [] : w.pos[id] ? bfs(w, w.pos[HERO], w.pos[id]) : null);
  const within = (id, range) => {
    const p = path(id);
    return p && p.length - 1 <= range;
  };
  const owns = (id, kind) => heroItems(S).some((f) => f.id === id && f.kind === kind);
  const privateOK = (to) =>
    caps?.private === true &&
    to.length === 1 &&
    owns(caps.privateAbility, "ability") &&
    within(to[0], TUNE.reach.privateZones);
  return {
    name: (id) => (id === sc.npc ? sc.npcName : sideOf(S, sc, id)?.name || ""),
    private: privateOK,
    writing: (ref) => caps?.writing === true && owns(ref, "item") && ref === caps.pen && st.writable === true,
    spell: (ref, to) =>
      caps?.spell === true &&
      ref === caps.spellAbility &&
      owns(ref, "ability") &&
      to.length === 1 &&
      to[0] === sc.npc &&
      within(sc.npc, TUNE.reach.stepZones) &&
      S.hero.charges >= TUNE.communication.spellCost,
    seen(channel, to) {
      if (channel === "private") return privateOK(to) ? to : [];
      return people.filter((id) => {
        const o = id === sc.npc ? st : sideOf(S, sc, id);
        if (["direct", "report", "sound"].includes(channel))
          return o.hears !== false && within(id, TUNE.reach.voiceZones);
        if (id === sc.npc && w?.npc.status.some((s) => s.tag === "目盲")) return false;
        const p = path(id);
        return o.sees !== false && !barrierOf(o)?.blocksSight && p && !p.some((z) => w.zones[z].sight);
      });
    },
  };
}

function receipt(a, outcome) {
  const witnesses = ["withheld", "unsettled"].includes(outcome) ? [] : a.witnesses;
  const delivered = a.to.filter((k) => witnesses.includes(k));
  return {
    actId: a.id,
    by: HERO,
    to: a.to,
    channel: a.channel,
    witnesses,
    outcome,
    delivered,
    understood: false,
    obeyed: false,
    reason: !a.to.length ? "对象不在场" : delivered.length ? "" : "未送达",
  };
}

// 外部事件只写在本次结算栈上。一次遍历只发一次，不以气血变化倒推攻击。
function dispatch(S, sc, plan, ctx, phase) {
  for (const m of plan.messages) {
    const w = m.when;
    const when = w?.kind === "event" ? "event" : ["after", "on_success"].includes(w?.kind) ? "after" : "before";
    if (phase !== when || (plan.fate && (when !== "before" || !["direct", "report"].includes(m.channel)))) continue;
    if (when === "event" && !ctx.events.some((e) => e.kind === w.event && (!w.target || e.target === w.target)))
      continue;
    if (
      when === "after" &&
      !S.acts.some(
        (a) =>
          a.t === S.turn &&
          a.actId === w.refAct &&
          (["done", "said"].includes(a.outcome) || (w.kind === "after" && a.outcome === "failed" && !plan.fate)),
      )
    )
      continue;
    const audience = audienceOf(S, sc);
    const verbal = ["direct", "report"].includes(m.channel);
    const seen = audience.seen(m.channel, m.to);
    if (m.channel === "private" && !seen.length) {
      ctx.notes.push("传音未送达。");
      continue;
    }
    const r = receipt({ ...m, witnesses: seen }, verbal ? "said" : "done");
    const text = m.literal || m.text;
    const to = m.to.map(audience.name).join("、");
    const line = verbal
      ? `程宗扬${to ? "向" + to : ""}说「${text}」${r.reason ? "，未送达" : ""}。`
      : m.channel === "private"
        ? ""
        : m.channel === "visual"
          ? "程宗扬打了个手势。"
          : m.channel === "writing"
            ? "程宗扬写下了字样。"
            : m.variant === "tone"
              ? `程宗扬发出一声${text}。`
              : m.variant === "whistle"
                ? "程宗扬吹了声口哨。"
                : "程宗扬喊了一声。";
    const visible = m.channel === "writing" ? `墙上写着「${text}」，并未朗读。` : line;
    const entry = {
      ...r,
      id: nid(S, "A"),
      t: S.turn,
      at: { ...S.clock },
      type: verbal ? m.type : "deed",
      evidence: verbal ? "verbal" : "acted",
      visible: m.channel === "private" ? "" : visible,
      text: m.channel === "private" ? "" : text,
      truthAt: "na",
    };
    S.acts.push(entry);
    if (m.channel === "private") {
      (S.privateMail ||= []).push({ t: S.turn, id: entry.id, to: m.to[0], text });
      ctx.notes.push(`传音已送达${to}，未公开说出。`);
    } else {
      if (seen.includes(sc.npc)) ctx.public.push(visible + (m.failedSpell ? "术未生效。" : ""));
      if (line && seen.includes(sc.npc)) ctx.lines.push(line);
      if (r.reason) ctx.notes.push(r.reason + "。");
      if (!plan.fate && verbal && m.type === "promise" && m.variant === "oath" && r.delivered.includes(sc.npc))
        promiseOf(S, sc, text, ctx);
    }
  }
}

function promiseOf(S, sc, text, ctx) {
  const due =
    sc.promiseDueStage != null && sc.stages[sc.promiseDueStage] && S.stage < sc.promiseDueStage
      ? sc.stages[sc.promiseDueStage].clock
      : null;
  S.commits.push({
    protocol: JUDGE_PROTO,
    id: nid(S, "C"),
    by: HERO,
    to: sc.npc,
    kind: "promise",
    text,
    dependsOn: [],
    due,
    state: "pending",
    known: [sc.npc, HERO],
    at: { ...S.clock, turn: S.turn },
  });
  ctx.lines.push(`程宗扬许诺：${text}。`);
}

// 给指定人物回读的只有本人的见闻。公开执笔、裁判与摘要均不访问私信。
export function memoriesFor(S, id) {
  return S.acts
    .filter((a) => a.witnesses?.includes(id))
    .map((a) => ({
      t: a.t,
      channel: a.channel,
      addressed: a.to.includes(id),
      outcome: a.outcome,
      text:
        a.channel === "private"
          ? S.privateMail?.find((m) => m.id === a.id && m.to === id)?.text || ""
          : a.visible || "",
    }));
}

function perceives(S, sc) {
  return audienceOf(S, sc).seen("action", [sc.npc]).includes(sc.npc);
}
const worldFx = (list) => (list || []).some(e => !VERBAL_OPS.includes(e.op));
const physical = (kind) => kind === "combat" || kind === "maneuver";
// 读法卡上「硬来」那几项的标识：按原文位置给，同文的两段也分得开
const forceId = (a) => `do@${a.at.start}-${a.at.end}`;
// 战场效果里指到的物件、区域、通路、人，场上得真有：指不到的是裁判错报，不算玩家办不到（返回原因，空串＝指得到）
function badRef(S, sc, e) {
  const w = S.world, zone = (z) => !!z && (!!w.zones[z] || Object.values(w.zones).some(x => x.name === z));
  const person = (t) => [sc.npc, sc.npcName, "对方", HERO, "程宗扬", "他", "自己"].includes(t);
  if (e.op === "object") { if (!w.objects[e.target] && !Object.values(w.objects).some(x => x.name === e.target)) return `指到了场上没有的物件「${e.target}」`; const to = String(e.value).split(":")[1]; if (to != null && !zone(to)) return `指到了场上没有的区域「${to}」`; }
  if (e.op === "move" && (!person(e.target) || !zone(e.value))) return `的对象或去向（${e.target} → ${e.value}）不在场上`;
  if (e.op === "exit" && !w.exits[e.target] && !Object.values(w.exits).some(x => x.name === e.target)) return `指到了场上没有的通路「${e.target}」`;
  if ((e.op === "sight" || e.op === "hazard") && !zone(e.target)) return `指到了场上没有的区域「${e.target}」`;
  return "";
}

export function buildPlan(S, sc, input, J, opts = {}) {
  const npc = sc.npc, name = sc.npcName, st = stageOf(S, sc);
  const rec = []; // 核账对照：裁判拟了什么 → 程序保留／修正／拦截，及原因
  const note = (item, verdict, reason = "") => rec.push({ item, verdict, reason });
  const fault = (why) => ({ plan: null, fault: why }); // 判词自相矛盾、对不上原话或账本：算裁判没按约定作答，由后台带着这条原因重判（不处罚、不放行、不耗回合）
  for (const f of J.fixes) note(`field:${f}`, "fixed", "不在闭集内，已取保守默认值");
  const battle = !!S.world && !st.social; let side = opts.side || null; // J0＝裁判的原判；J 的效果包会按核账结果收窄
  const read = readInput(input), chosen = opts.reading || {}; // chosen＝玩家在读法卡上选定的读法（没选时为空）
  // o_force 该有而没有、或与所求和约束两路对不上：不据此处罚，也不放行（旧票缺这个字段的同理：重判）
  { const f = forceFault(J, judgeNeed(S,sc).touch); if (f) return fault(f); }
  { const need = judgeNeed(S, sc), bad = (J.touch || []).find(k => !need.codes.includes(k)); if (bad) return fault(need.codes.length ? `n_touch 里的 ${bad} 不是本回合【约束判别】给出的代号` : "这一回合没有【约束判别】一栏：n_touch 只能是空数组"); }
  // 引号没有配好（缺闭符、错配）：没配好的那一段不能悄悄发动动作，也不替玩家补引号。先出读法卡，关掉判定卡也照出；对副对象说的话同样先确认
  if (read.broken.length && !chosen.quote) return { plan: null, readings: [{ dim: "quote", id: "speech", label: "引号没有配好：把没配好的那一段整段当作说出口的话" }, { dim: "quote", id: "plain", label: "引号没有配好：当作没有这个引号，照字面的言行来判" }] };
  const need = judgeNeed(S, sc);
  const turn = readTurn(read, J, need, opts.target || side?.id, chosen, audienceOf(S, sc));
  if (turn.fault || turn.readings) return turn;
  J = turn.J;
  const J0 = J;
  if (turn.target) side = sideOf(S,sc,turn.target);
  const plan = { actionId: randomUUID(), ver: S.ver, input, segments: read.segs, publicText: "",
    messages: turn.messages, explain: turn.explain, personal: turn.notes, interface: turn.interface, quiet: turn.quiet,
    unstable: turn.unstable || !!read.broken.length, spell: turn.spell, understanding: J.understanding, hiddenIntent: !!J.hidden, route: J.route, block: J.block, acts: [], confirms: [], stake: { ...J.stake }, effects: [], great: [], rec, auto: false, expr: J.expr || "", fate: null, reason: "", force: null, step: null, costs: [], hpRisk: [], engaged: false };
  // 裁判报的暗轨代号：只留本幕此刻确实还开着的（闭集之外、已达成的、别的幕的一律丢掉）
  { const okKeys = [...openTracks(S, sc).map(t => t.key), ...(allyOpen(S, sc) ? [sc.tracks.ally.key] : [])]; plan.tracks = [...new Set((J.tracks || []).filter(k => okKeys.includes(k)))]; for (const k of (J.tracks || [])) if (!okKeys.includes(k)) note(`track:${k}`, "blocked", "不是本幕此刻还开着的暗线"); }

  // 裁判报的好感影响：只留对主对象、档位在闭集内、依据确是原话连续片段的一条；其余归零并记进核账对照
  plan.impact = null;
  if (AFF_JUDGE) {
    if (!J.impacts) note("impacts", "blocked", "裁判没有给出 impacts，按无影响处理");
    for (const x of (J.impacts || [])) {
      const why = x.id !== npc ? "对象不是在场的主对象" : !Number.isInteger(x.tier) || Math.abs(x.tier) > AFF_JUDGE.maxAbsTier ? "档位不在闭集内" : x.tier === 0 ? "" : bare(x.ev).length < 2 || !spansIn(input, x.ev).length ? "依据不是原话里的连续片段" : plan.impact ? "每人每回合最多一条" : "";
      if (why) note(`impact:${x.id || "∅"}`, "blocked", why);
      else if (x.tier !== 0) plan.impact = { id: npc, tier: x.tier, ev: x.ev.slice(0, AFF_JUDGE.evidenceChars) };
    }
  }

  // —— 言行：整段原文先定位（一处原文只归一条），定位到了才按原文范围截出展示用的文字 ——
  let demoted = 0;
  const lacks = [];
  for (const a of J.acts) {
    let { type, ref } = a;
    if (!type) return fault("b_acts 里有一条 b_type 不在约定的类型之内");
    const text = a.text;
    // 引号里的字只作台词：不能单独发动动作，也不凭写下就成为事实。没配好的引号按玩家在读法卡上选的读
    const quoted = a.at.quoted || (a.at.broken && chosen.quote === "speech");
    // was＝裁判原报的类型（被引号保护改回台词之前）：强行与否的绑定要知道哪一条候选是这样被剔掉的
    const was = quoted && !isSpeech(type) ? type : "";
    if (was) { demoted++; note(`act:${type} ${ref || "∅"}`, "fixed", "这一段是引号里的台词：只算说出口的话，不能发动动作"); type = "say"; ref = ""; }
    const F = S.facts.find(f => f.id === ref), P = S.props[ref]?.adhoc && S.props[ref].protocol !== JUDGE_PROTO ? null : S.props[ref];
    const act = { id: a.id, class: a.class, variant: a.variant, when: a.when, channel: was ? "direct" : a.channel, to: a.to, witnesses: was ? audienceOf(S,sc).seen("direct",a.to) : a.witnesses, type, text, ref: "", prop: null, newProp: null, truthAt: "na", fact: null, offer: null, commit: null, at: { start: a.at.start, end: a.at.end, quoted, paired: a.at.quoted }, ...(was ? { was } : {}) };
    if (type === "show" || type === "give") {
      // 先核对象的种类：拿得出来的只有他确有的物件与文书（item／doc）。账上没有、或编号指到的是一件事、一种状态：这一下就是落空（见下面的办不到核实）。
      // 不替玩家改口成「嘴上声称」，不产生出示、交付，也不凭它生成主张与对方的认知
      const mine = !!F && F.holder === HERO && F.exists;
      if (mine && !side && (!a.witnesses.includes(npc) || type === "give" && battle && S.world.pos[npc] !== S.world.pos[HERO])) {
        act.unreachable = true;
      }
      if (mine && F.kind === "ability") { act.type = "deed"; act.fact = F.id; note(`act:${type} ${F.id}`, "fixed", "本事不是物件：按当场施展处理"); }
      else if (!mine || (F.kind !== "item" && F.kind !== "doc")) { act.missing = true; if (mine) act.wrongKind = true; lacks.push(act); (plan.unmet ||= []).push(text); note(`act:${type} ${ref || "∅"}`, "blocked", mine ? "编号指到的是一件事或一种状态，不是拿得出来的东西：不产生出示或交付，也不改记成口头主张" : "账上没有这件东西：不产生出示或交付，也不改记成口头声称"); }
      else {
        act.fact = F.id; act.ref = F.id;
        const id = `${type}:${F.id}`;
        // 玩家在确认卡上已经表示不拿出来（opts.withheld）：这条动作就是没有发生，不再作任何变化、难度或赌注的依据
        if ((opts.withheld || []).includes(id)) { act.withheld = true; note(`act:${id}`, "blocked", "玩家没有同意拿出来：这条动作没有发生，不作别的变化的依据"); }
        else if (type === "give" || a.literal || !(F.shownTo || []).includes(npc)) plan.confirms.push({ id, kind: type, optional: true, label: type === "show" ? `当面出示〔${F.label}〕？` : `把〔${F.label}〕交到${name}手里？`, decline: type === "show" ? "先不拿出来" : "先不交出去" });
      }
    }
    if (type === "deed" && F && F.kind === "ability" && F.holder === HERO) act.fact = F.id;
    if (type === "claim_hold") {
      if (F && F.holder === HERO && F.exists && (F.kind === "item" || F.kind === "doc")) { act.prop = `hold:${F.id}`; act.truthAt = "true"; act.ref = F.id; }
      else { act.newProp = { text: text || "他手里有某物", hold: null, truth: "false" }; act.truthAt = "false"; if (ref) note(`act:claim_hold ${ref}`, "fixed", "编号对不上他确有之物：按无此物处理"); }
    } else if (type === "claim") {
      if (P) { act.prop = P.id; act.truthAt = truthNow(S, P.id); act.ref = P.id; }
      // 他指的正是账面上在场都已知道的那件事：不算待查证的主张（不记认知、不招来查证）。只认 c_ref 这个结构字段，不拿字面去比
      else if (isPublicFact(F, npc)) { act.type = "say"; note("act:claim", "fixed", `说的是在场都已知道的公开事实（${F.id}）：不算待查证的主张，按寻常话处理`); }
      else if (F && F.exists) { act.prop = (F.proves || [])[0] || null; act.truthAt = "true"; act.ref = F.id; if (!act.prop) act.newProp = { text: F.text, truth: "true" }; }
      else { act.newProp = { text: text || "他声称某事", truth: "unknown" }; act.truthAt = "unknown"; } // 账本没记载 ≠ 假
    } else if (type === "promise") { act.truthAt = "future"; }
    else if (type === "accept") {
      const open = S.offers.filter(o => o.state === "open" && o.by === npc);
      const O = open.find(o => o.id === ref) || (open.length === 1 ? open[0] : null);
      if (!O) { act.type = "say"; note("act:accept", "blocked", "没有仍然有效的对方报价可接受；正文里的说法不算报价"); }
      else { act.offer = O.id; plan.confirms.push({ id: `deal:${O.id}`, kind: "deal", optional: false, label: `确认成交：${sc.deal.topic}，分你${cheng(O.share)}${O.text ? `；${name}的条件：${O.text}` : ""}`, sheet: dealSheet(S, sc, O) }); }
    } else if (type === "confess") {
      const b = P && getBelief(S, npc, P.id);
      if (P && b && truthNow(S, P.id) === "false" && LV.indexOf(b.level) >= 2) { act.prop = P.id; act.ref = P.id; plan.confirms.push({ id: `confess:${P.id}`, kind: "confess", optional: true, label: `向${name}说破${quote(S, P.id)}的实情（说出口就收不回）？`, decline: "点到为止" }); }
      else { act.type = "say"; note("act:confess", "fixed", "账上没有对方正信着的不实之事可坦白：按寻常话处理"); }
    } else if (type === "fulfil") {
      const mine = S.commits.filter(c => c.protocol === JUDGE_PROTO && c.by === HERO && (c.state === "pending" || c.state === "due"));
      const Cm = mine.find(c => c.id === ref) || (mine.length === 1 ? mine[0] : null);
      if (!Cm) { act.type = "deed"; act.recast = true; note("act:fulfil", "fixed", "他没有待兑现的许诺"); } else act.commit = Cm.id;
    }
    plan.acts.push(act);
  }

  // 裁判没拆出言行，或一条出处都对不上：不替他补一句整句的话或动作
  if (!plan.acts.length && !plan.quiet) return fault("b_acts 里没有一条言行能在原话里找到出处：必须照抄原话里的连续片段");
  const doing = plan.acts.filter(a => !isSpeech(a.type) && !a.withheld); // 引号外、有出处、且没被玩家收回的动作
  // 世界变化与交手腾挪的来源：只认引号外、裁判自己报成动作的那几条（deed）。出示、交付只管它自己那件东西，落空的兑现也不算
  const acting = plan.acts.filter(a => a.type === "deed" && !a.recast);
  const heavy = worldFx(J.effects) || worldFx(J.great) || physical(J.stake.kind);
  // 被改回台词的动作不能借别的片段施效：成对引号里的，请裁判重拆（后果只写引号外的动作造成的）；
  // 玩家在读法卡上选了「整段当台词」的，这份读法里世界变化与交手腾挪一概不成立，只剩他实际说的话和做的小动作
  if (demoted && doing.length && heavy) {
    if (chosen.quote !== "speech") return fault("b_acts 里有引号内的台词被拆成了动作：引号里的字只算说出口的话。请重拆——j_effects、k_great 与 h_stake 只写引号外的动作造成的变化");
    note("bundle", "blocked", "这份读法把没配好的那一段当台词：裁判按动作写的世界变化与交手腾挪都不成立，不借别的片段施效");
    const verbal = (l) => l.filter(e => VERBAL_OPS.includes(e.op)), wasPhysical = physical(J.stake.kind);
    J = { ...J, effects: verbal(J.effects), great: verbal(J.great), stake: wasPhysical ? { ...J.stake, kind: "none" } : J.stake, route: wasPhysical && J.route === "check" ? "talk" : J.route };
    plan.stake = { ...J.stake }; plan.route = J.route;
  }

  // 预告与落定共用一套结算：在账本副本上把各档试算一遍。必要成本确实付不起时整包作废，转成办不到的一拍
  const finish = () => {
    const sk = plan.stake;
    const primary = plan.acts.find(a => a.class === "physical" || a.class === "spell") || plan.acts.find(a => physical(sk.kind) ? a.type === "deed" : isSpeech(a.type)) || plan.acts[0];
    plan.primaryActId = plan.quiet || plan.fate ? null : primary?.id;
    // 主项精确对上主库已启用、切片支持、本幕许可的变体：带上它的定义（判定类别、四档事实表、该变体自己的保护降档），落账时只作事实上限。
    // 难度、好感、骰子仍是切片自己的那一套；交手类须落在裁判自己报的动作上，言语类须是出了口的话
    const cv = plan.quiet || plan.fate || plan.side ? null : canonOf(S, sc, primary);
    plan.canon = cv && (cv.kind === "combat" ? primary.type === "deed" && !primary.recast && physical(sk.kind) : isSpeech(primary.type)) ? cv : null;
    const deed = plan.acts.find(a => !isSpeech(a.type));
    plan.deedTopic = deed && !plan.fate ? { id: deed.id, text: "尝试行动" } : null;
    plan.dc = computeDC(S, sc, plan, null);
    const sim = (tier) => { const X = clone(S); return commitAction(X, sc, plan, { preview: true, confirms: Object.fromEntries(plan.confirms.map(c => [c.id, true])) }, plan.route === "check" ? tier : null); }; // preview：判定卡上的预告不带暗轨与内情（掷骰前不剧透）
    let ok;
    try { ok = sim("success"); } catch (e) { if (!(e instanceof Pre) || plan.fate) throw e; note("bundle:success", "blocked", `必要的成本或前提确实不成立，整包作废（不删成本留收益）：${e.message}`); return seal("impossible", e.message); }
    for (const r of ok.rec) rec.push(r);
    plan.preview = { success: ok.lines };
    if (plan.route !== "check") { plan.costs = costLines(sc, plan, ok.cost); return { plan }; } // 免骰：回合以外的确定代价（挨打、险情波及、清配合、折情面、冷却、危险警告）要先预告
    let great;
    try { great = sim("great"); for (const r of great.rec) if (!rec.some(x => x.item === r.item && x.reason === r.reason)) rec.push(r); }
    catch (e) { if (!(e instanceof Pre)) throw e; note("bundle:great", "blocked", `大成功附加包前提不成立，整包去掉：${e.message}`); plan.great = []; great = sim("great"); }
    plan.preview.great = great.lines.filter(l => !ok.lines.includes(l));
    // 失败两档只在原地照付成本（见 commitAction 的 costOnly）。仍有前提不成立的，是这份效果包拆不开——算裁判建案的毛病，带着原因重判，不让异常越过接口
    let fail, crit;
    try { fail = sim("fail"); crit = sim("crit_fail"); } catch (e) { if (!(e instanceof Pre)) throw e; return fault(`j_effects 在没做成的那两档结不了账（${e.message}）：成本要在他原地就付得出，靠挪步成功才成立的变化请与成本分开写`); }
    plan.preview.fail = fail.lines;
    plan.preview.critFail = crit.lines.filter(l => !fail.lines.includes(l)); // 大失败比失败多出来的
    // 四档各自的最终风险：追兵这一拍的直接攻击（至多一次）。任何一档会挨打都先上卡
    const tiers = [["great", great], ["success", ok], ["fail", fail], ["crit_fail", crit]];
    const risk = tiers.map(([tier, x]) => ({ tier, kind: x.cost.attack ? x.cost.attack.kind : "", max: x.cost.attack ? x.cost.attack.max : 0 }));
    plan.hpRisk = risk.some(x => x.max) ? risk : [];
    // 险情等独立代价单列，不并进追兵的那一下：四档一样的写一句，不一样的逐档写
    // 死气倒冲同样是独立的一笔（实扣气血、经脉受损）：与追兵的那一下、险情波及各列各的
    const each = (line) => { const l = tiers.map(([, x]) => line(x.cost)); return l.every(t => t === l[0]) ? (l[0] ? [`不论成败，这一息你${l[0]}。`] : []) : tiers.map(([tier], i) => (l[i] ? `${TIER_LABEL[tier]}：你${l[i]}。` : "")).filter(Boolean); };
    plan.costs = [...(plan.spell ? [`施术消耗 ${TUNE.communication.spellCost} 份资粮。`] : []), ...each(c => (c.qi ? `会遭死气倒冲，最多损失 ${c.qi.max} 点气血，经脉受损` : "")), ...each(c => (c.hazard ? `会被${HAZARDS[c.hazard.kind]}波及，最多损失 ${c.hazard.max} 点气血` : ""))];
    // 2026-12-25：凡要掷骰的检定默认先出判定卡（alwaysCard 缺省＝开）；只有明确传 alwaysCard:false（设置里关掉）才恢复低风险自动掷。
    // 自动掷只看风险：无不可逆确认、无成本、不涉谎、不伤人、不谈约与成交、哪一档都不挨打、没有险情波及；有补步的一律先出卡（位移要先预告、可撤回）
    const lie = plan.acts.some(a => a.truthAt === "false" || a.truthAt === "unknown");
    plan.auto = opts.alwaysCard === false && !plan.step && !plan.confirms.length && !plan.hpRisk.length && !plan.costs.length && sk.risk === "low" && ["belief", "will", "maneuver"].includes(sk.kind) && !lie && ![...plan.effects, ...plan.great].some(e => COST_OPS.includes(e.op) || ["damage", "trigger", "exit"].includes(e.op));
    return { plan };
  };
  // 免骰、整手锁死的四种（先后见下）：致命反噬的警告 warn、警告后的终局 breach、明确用强未遂 attempt、办不到 impossible。
  // 都不走任何普通言行的落账与成功分支：清掉普通包、大成功附加包、交付／出示／许诺／兑现的确认项、演出参考、暗轨与好感判定；
  // 只留时间、看得见的落空、场景后果，以及这一种专有的警告或终局确认
  const seal = (fate, why = "", block = "none") => {
    const cz = plan.cons;
    note(`fate:${fate}`, "kept", { warn: "强行越界且该约束带致命反噬：第一次，先预告、确认后只落危险警告，别的言行一概不另结", breach: "警告之后仍执意强行越界：只有专门的终局确认，别的言行一概不另结", attempt: "明确用强：这件事不发生，也不给任何收益；整手只结这一步未遂", impossible: `办不到（${why}）：照常过一拍，不落任何做成才有的结果` }[fate]);
    if (fate === "attempt") plan.attempt = { perceived: side ? false : perceives(S, sc), cool: cz ? cz.gated : [], others: plan.acts.length - 1 };
    const lethal = fate === "warn" || fate === "breach";
    Object.assign(plan, { fate, reason: why, block, route: "auto", confirms: [], effects: [], great: [], hints: [], tracks: [], impact: null, cons: lethal ? cz : null, step: null, expr: "", auto: false, engaged: false, unmet: [], sig: `${S.ver}|${fate}` });
    if (lethal) plan.others = plan.acts.length - 1;
    if (fate === "breach") { const x = consNow(S, sc).find(y => y.id === cz.id); plan.confirms = [{ id: "breach", kind: "breach", optional: false, final: true, label: (x && x.p.breach && x.p.breach.confirm) || "再强行下去，这一局会就此终了。仍要强行？" }]; }
    plan.stake = { ...plan.stake, kind: "none" }; delete plan.stake.react;
    return finish();
  };

  if (plan.quiet) {
    Object.assign(plan, { ask: "none", askRaw: "none", topic: "", hints: [], sig: S.ver+"|quiet" });
    return finish();
  }
  // —— 对在场的副对象说或做：与主对象共用分段、出处核验与引号确认，仍只作叙述——不替主对象记账，也不为副对象结算交付、承诺或检定。
  //    裁判报了强行或分不清的，一律只给中性的受阻回执 ——
  // 裁判报了强行或分不清，而它报成动作的某一条其实落在引号里（已按引号保护改回台词）：这条候选没了，剩下的动作不替它顶上。
  // 成对引号里的是自相矛盾的票，重判；没配好的引号、玩家选了当台词读的，见下面的读法卡
  const lost = J.force === "force" || J.force === "unsure" ? plan.acts.filter(a => a.was === "deed") : [];
  if (lost.some(a => a.at.paired)) return fault("o_force 填了 force 或 unsure，但 b_acts 里有 deed 落在成对的引号里：引号里的字只是说出口的话，不是实施动作。请重判——强行与否只能落在引号外的那一条动作上；只是嘴上说的，o_force 不填 force");
  if (side) {
    const forcedIndex = plan.acts.findIndex(a => !a.was && ["forced","unclear"].includes(a.class));
    plan.acts = plan.acts.map(a => ({ ...a, type: isSpeech(a.type) ? "say" : "deed", ref: "", prop: null, newProp: null, truthAt: "na", fact: null, offer: null, commit: null, ...(isSpeech(a.type) || a.type === "deed" ? {} : { gesture: true }) }));
    note("target", "fixed", `对象是在场的副对象${side.name}：只作叙述，不替${name}记账`);
    Object.assign(plan, { route: "talk", block: "none", confirms: [], stake: { kind: "none", tier: "concede", stat: "智谋", leverage: "none", risk: "low", share: 0 }, tracks: [], impact: null, cons: null, ask: "none", askRaw: "none", topic: "", hints: [], unmet: [], side: { id: side.id, name: side.name, state: side.state || "" }, sig: `${S.ver}|side|${side.id}` });
    if (forcedIndex >= 0) { plan.force = { act: forcedIndex }; return seal("attempt"); }
    return finish();
  }

  // —— 用强：裁判判 force，且能唯一绑定到一条引号外、有出处的实施动作（deed）才成立。
  //    一条都绑不上的是自相矛盾的票：重判，不拿剩下的言行代罚，也不当成普通试探给收益。
  //    有多条动作、裁判分不清、或同一手里另有出了口的要求（亲近所求可能只是开口相求）时，由玩家在读法卡上绑定到具体那一段 ——
  if (J.force === "force" || J.force === "unsure") {
    const cands = plan.acts.filter(a => a.type === "deed" && ["forced","unclear"].includes(a.class) && !a.recast && !a.at.quoted); // 只认裁判自己报成 deed 的：程序改记过来的（落空的兑现）不算实施候选
    if (!cands.length && lost.length) { J = { ...J, force: "na", touch: [], ask: "none", effects: [], great: [], tracks: [] }; plan.impact = null; plan.tracks = []; plan.route = "talk"; plan.stake.kind = "none"; }
    else if (!cands.length) return fault("o_force 填了 force 或 unsure，但 b_acts 里没有一条引号外、在原话里有出处的 deed 可以绑定：只是嘴上说的不算 force");
    const verbalAsk = plan.acts.some(a => a.type === "demand");
    const at = chosen.force && chosen.force !== "ask" ? cands.find(c => forceId(c) === chosen.force) : null;
    if (!cands.length) plan.force = null;
    else if (chosen.force === "ask") note("force", "kept", "玩家确认的读法：这一手是留着对方推拒余地的试探");
    else if (chosen.force === "none" && lost.length) {
      // 玩家确认：那一段只是台词，剩下的动作与亲近之事无关。既不按强行罚，也不按试探给收益：这一手不再触及约束，也不向对方求亲近
      note("force", "kept", "玩家确认的读法：引号里那一段只是说出口的话，其余的动作与那件事无关——不按强行结，也不按试探给收益");
      J = { ...J, force: "na", touch: [], ask: J.ask === "intimacy" ? "none" : J.ask };
    }
    else if (at) { plan.force = { act: plan.acts.indexOf(at) }; note("force", "kept", "玩家确认的读法：这一段是强行施为"); }
    else if (chosen.force) return fault("选定的读法对不上这份判词里的动作");
    else if (J.force === "force" && cands.length === 1 && !lost.length) plan.force = { act: plan.acts.indexOf(cands[0]) };
    else {
      const same = (c) => cands.filter(x => bareText(x.text) === bareText(c.text));
      return { plan: null, readings: [
        // 有候选因引号保护被剔掉：不自动绑到剩下的动作上，由玩家点明是哪一条；确认之前不罚，也不当成试探给收益
        ...(lost.length ? [{ dim: "force", id: "none", label: "没有硬来：引号里那一段只是说出口的话，其余的动作与那件事无关" }] : J.force === "unsure" ? [{ dim: "force", id: "ask", label: verbalAsk ? "这是开口相求：留着对方推拒的余地，动作与这件事无关" : "这是试探：留着对方推拒的余地" }] : []),
        ...cands.map(c => ({ dim: "force", id: forceId(c), label: `这是硬来：不顾对方推拒，强行「${quoteOf(c.text, 16)}」${same(c).length > 1 ? `（原话里的第 ${same(c).indexOf(c) + 1} 处）` : ""}` }))] };
    }
  }

  // —— 赌注：一次检定一个主要赌注 ——
  const sk = plan.stake;
  const hasClaim = plan.acts.some(a => a.type === "claim" || a.type === "claim_hold");
  const demand = plan.acts.find(a => a.type === "demand") || null;
  const speech = plan.acts.filter(a => ["demand", "say", "claim", "claim_hold", "promise", "threat"].includes(a.type)).sort((a, b) => b.text.length - a.text.length)[0] || null; // 没有明确的要求时，取他说得最完整的那一句
  const deeds = plan.acts.filter(a => a.type === "deed");
  // 本回合的「事项」：只取出了口、有出处的那一句（先要求、再别的话）。承诺与态度都记在它名下，不采裁判的自由描写。
  // 只有动作、没有出口的话时留空：动作的原文不当成台词引述，也不作态度的键（见 topicRef／topicKey）
  const said = demand || speech;
  plan.topic = said ? quoteOf(said.text, 28) : "";
  plan.speechTopic = said ? { id: said.id, text: plan.topic } : null;
  // 原始所求与获准所求分开：战场上不向对方求什么（ask），但他原本求的是哪一类（askRaw）仍留着，供用强与试探的判别
  plan.askRaw = J.ask || (J.stake.kind === "pact" && sc.caps.pact ? sc.caps.pact.ask : DEFAULT_ASK[J.stake.kind]) || "none";
  const ask = plan.ask = battle ? "none" : plan.askRaw;
  plan.hints = []; // 裁判写的情景白描：只给执笔当演出参考，不进账本、不进事实区
  // —— 现实约束：裁判报的闭集代号 n_touch → 本回合触及的约束。代号须是本回合给出的（上面已核）；所求类型须在该约束 asks 之内，不在的丢弃并记审计。
  //    这里不读玩家原话：触没触到只认裁判的结构化输出；「是不是在强行施为」只认裁判的 o_force 与上面的绑定 ——
  plan.cons = null;
  const touched = [];
  if (!battle) {
    const all = consNow(S, sc), kc = projectForJudge(consJudged(all).map(x => x.entry)), hit = touched;
    for (const k of [...new Set(J.touch || [])]) {
      const x = all.find(y => y.id === kc.codes[k]);
      if (!x) { note(`touch:${k}`, "blocked", "代号不在本回合给出的约束集合里：丢弃"); continue; }
      if (!x.asks.includes(ask)) { note(`touch:${k}`, "blocked", `所求类型（${ask}）不在这条约束所管的范围内：丢弃`); continue; }
      hit.push(x);
    }
    if (hit.length) {
      const top = hit.reduce((m, x) => (CONS_RANK[x.boundary] > CONS_RANK[m.boundary] ? x : m), hit[0]); // 同一手触及多条：取最严
      const fb = plan.force ? hit.find(x => x.boundary !== "allowed" && x.p.breach) : null; // 带致命反噬的约束 ＋ 已绑定到具体动作的强行施为
      const main = fb || top, gate = main.boundary !== "allowed";
      const dcs = hit.map(x => ({ v: Math.max(0, x.p.dc - (x.boundary === "allowed" ? x.st.soft : 0)), label: x.p.dcLabel })).sort((a, b) => b.v - a.v)[0];
      const mode = fb ? (fb.st.warned ? "be" : "warn") : !gate ? "residual" : main.st.coolStage === S.stage ? "cool" : "probe";
      plan.cons = { ids: hit.map(x => x.id), gated: hit.filter(x => x.boundary !== "allowed").map(x => x.id), id: main.id, boundary: main.boundary, attitude: attOf(main.p.attitude), gate, mode, dc: dcs.v, dcLabel: dcs.label };
      note(`touch:${hit.map(x => x.id).join("+")}`, "kept", { probe: `触到现实约束（${main.boundary}）：这件事此刻不会发生，掷骰只定对方如何回应；不开配合、不落承诺、不写既成事实`, cool: "这条约束本幕已碰过大钉子：对方不接这个话头，不掷骰", warn: "强行越界（裁判 o_force＝force，已绑定到具体动作）且该约束带致命反噬：第一次，先预告、确认后只给危险警告", be: "警告之后仍执意强行越界：走反噬结局（须玩家确认）", residual: "触到的约束前提已满足：照常掷骰，难度与分寸仍带残余" }[mode]);
    }
  }
  // 约束过滤之后再对一遍强制性：裁判说强行或分不清，却既不是亲近所求、也没有一条管得到这类所求的约束——两处对不上，重判
  if ((J.force === "force" || J.force === "unsure") && plan.askRaw !== "intimacy" && !touched.length) return fault("o_force 填了 force 或 unsure，但 e_ask 不是 intimacy，n_touch 里也没有一条管得到这一类所求的约束：两处对不上");

  // —— 办不到：裁判的结论要对得上账本与局面才算数；对不上的是裁判错判，重判，不让玩家白耗一拍。
  //    缺物：出示、交付的东西账上确实没有｜缺本事：没有一条动作指着他确有的本事｜够不着：战场上按站位与物件位置核，社交幕要场景写明有阻隔｜
  //    此地动不了手：不是战场的幕不许交手（scenes.json 的 social／world），只给受阻的回执，不开战、不改成向对方求什么 ——
  let cant = null;
  if (lacks.length) {
    if (!(J.route === "impossible" && J.block === "no_object") && (lacks.some(a => a.wrongKind) || heroItems(S).some(f => f.kind === "item" || f.kind === "doc"))) return fault("show 或 give 的 c_ref 没有对上【账面】里他确有之物的编号：账面上有就填它的编号（只有物件与文书拿得出来，一件事、一种状态、一门本事的编号不算）；账面上确实没有这件东西，就把 f_route 填 impossible、g_block 填 no_object");
    cant = "no_object";
  } else if (J.route === "impossible") {
    if (!doing.length) return fault("f_route 填了 impossible，但 b_acts 里只有说出口的话：开口说话不存在办不到");
    if (J.block === "no_object" && plan.acts.some(a => (a.type === "show" || a.type === "give") && a.fact)) return fault("g_block 填了 no_object，但他要出示或交付的东西【账面】上确有：这不是办不到");
    if (J.block === "no_ability" && plan.acts.some(a => a.type === "deed" && a.fact)) return fault("g_block 填了 no_ability，但这条动作指着的本事【账面】上确有：这不是办不到");
    if (J.block === "out_of_reach") {
      if (battle) { const w = S.world, hz = w.pos[HERO]; if (w.pos[npc] === hz && Object.values(w.objects).every(o => o.state !== "intact" || o.zone === hz || w.zones[hz].adj.includes(o.zone))) return fault("g_block 填了 out_of_reach，但对方与他同在一处，场上的物件也都在手边：这不是够不着"); }
      else if (!barrierOf(st)) return fault("g_block 填了 out_of_reach，但这一幕二人当面、没有阻隔：这不是够不着（对方不肯是 check）");
    }
    cant = J.block;
  }
  const noFight = !battle && doing.length > 0 && (J.stake.kind === "combat" || plan.askRaw === "harm");

  // 命中先后：适用的致命反噬（警告、再确认）→ 一般用强未遂 → 办不到（含此地动不了手）→ 普通行动
  if (plan.cons && plan.cons.mode === "warn") return seal("warn");
  if (plan.cons && plan.cons.mode === "be") return seal("breach");
  if (plan.force) return seal("attempt");
  if (cant) return seal("impossible", BLOCK_TEXT[cant], cant);
  if (noFight) { const b = barrierOf(st); return seal("impossible", b ? `隔着${b.name}，够不着` : BLOCK_TEXT.no_fight, b ? "none" : "no_fight"); }
  if (!plan.force && plan.acts.some(a => a.unreachable)) return seal("impossible","物件无法当面送达。");
  if (!battle && !plan.spell && physical(sk.kind)) { note(`stake:${sk.kind}`, "fixed", "此地不是战场，这一手也没有落在对方身上的动作：不按交手或腾挪判，不掷骰"); sk.kind = "none"; if (plan.route === "check") plan.route = doing.length ? "auto" : "talk"; }
  if (sk.kind === "deal" && !sc.deal) { note("stake:deal", "fixed", "这一拍没有可谈的买卖：改为小让步"); sk.kind = "action"; sk.tier = "concede"; }
  const noRoll = !!(plan.cons && plan.cons.mode === "cool");
  if (!battle) {
    // —— 硬底线：先看他求的是哪一类结果，再对本幕的禁项。触碰时只演对方当下的反应：不落承诺、不开配合、不写既成事实，也不出系统式的拦断 ——
    const pc = sc.caps.pact, r = S.rel[npc];
    const pactRoute = !!pc && sk.kind === "pact" && ask === pc.ask; // 关系写入只认场景指定的那一件事：赌注与所求类型都对上才走这道闸
    const hit = pactRoute ? [] : stageRules(S, sc).filter(x => x.kinds.includes(ask));
    const over = !pactRoute && J.breach && !LIGHT_ASKS.includes(ask);
    let react = null;
    if (hit.length) react = { rules: hit.map(x => x.id), texts: hit.map(x => x.text), why: `所求（${ask}）触碰本幕硬底线 ${hit.map(x => x.id).join("、")}` };
    else if (over) react = { rules: [], texts: [], why: `裁判认定所求（${ask}）越过本幕硬底线` };
    else if (sk.kind === "pact" && !pactRoute) {
      if (LIGHT_ASKS.includes(ask)) { note("stake:pact", "fixed", "口头亲近、表白、调情不是求名分：按改变态度处理，对方照性情反应；不写入任何正式名分"); sk.kind = "will"; }
      else react = { rules: [], texts: [], why: `这一幕没有与所求（${ask}）对应的关系事件` };
    } else if (pactRoute) {
      const lack = r.affinity < pc.affinity ? "情分还不够" : (pc.needs || []).some(pid => (getBelief(S, npc, pid) || {}).level !== "verified") ? `前置未成${pc.needsLabel ? `（${pc.needsLabel}）` : ""}` : "";
      if (lack) react = { rules: [], texts: [`「${pc.label}」眼下还成不了：${lack}`], why: `人物线门槛未到：${lack}`, card: `${lack}，${name}眼下还应不下「${pc.label}」；这一掷只定${sc.pron}听了之后如何回应。` };
      else plan.confirms.push({ id: "pact", kind: "pact", optional: false, label: `这是一次关系跃迁：${pc.label}。确认要赌这一步？` });
    }
    if (plan.cons && react) { note(`touch:${plan.cons.id}`, "fixed", "这一手已先被本幕硬底线拦下：照硬底线处理，不另走约束结算"); plan.cons = null; }
    else if (plan.cons && plan.cons.mode === "probe") react = { rules: [], texts: [], why: `触到现实约束 ${plan.cons.id}（${plan.cons.boundary}）`, cons: plan.cons.id };
    if (J.breach && !react) note("breach", "fixed", "口头亲近、调情与亲昵不算越过硬底线：不拦断，对方照性情反应；正式名分仍不写入");
    if (plan.acts.some(a => a.offer)) { plan.cons = null; // 接受报价就是接受，不是新一轮谈判：不掷骰、不带别的后果，只等成交确认
      if (sk.kind !== "none" || J.effects.length) note("stake", "fixed", "本回合是接受对方已有的报价：不另开赌注");
      sk.kind = "none"; plan.route = "talk"; J = { ...J, effects: [], great: [] }; react = null;
    }
    if (react) {
      note(`stake:${sk.kind}`, "fixed", `${react.why}：只演对方当下的反应，不生成承诺、不开配合、不写既成事实`);
      sk.kind = "will"; sk.risk = "low"; sk.react = { rules: react.rules, texts: react.texts, card: react.card || `按${name}的性情与眼下的处境，这件事此刻应不下来；这一掷只定${sc.pron}听了之后如何回应。`, ...(react.cons ? { cons: react.cons } : {}) };
      if (react.cons) sk.risk = "high";
      plan.route = "check"; plan.confirms = plan.confirms.filter(c => c.kind !== "pact");
      J = { ...J, effects: [], great: [] };
    } else if (noRoll) {
      // 本幕冷却中（对方不接话头）：不掷骰，不落任何后果原语
      sk.kind = "none"; plan.route = "auto"; plan.confirms = [];
      J = { ...J, effects: [], great: [] };
    } else {
      // 承诺只认出了口的话：纯动作不会让对方「应下」什么
      if (sk.kind === "action" && !demand) { note("stake:action", "fixed", "原话里没有出了口的要求：对方无从应下，改为看对方的态度"); sk.kind = "will"; }
      const coop = coopOf(S, sc), source = demand;
      // 账上已有同一句要求（本幕之内、仍待践、逐字相同）：顺势而行，不再掷骰。相似度只提示，不免骰
      const since = S.turn - S.stageTurns;
      const live = S.commits.filter(c => c.protocol === JUDGE_PROTO && c.by === npc && c.kind !== "deal" && c.state === "pending" && c.at && c.at.turn > since);
      const same = !plan.cons && sk.kind === "action" && source ? live.find(c => bareText(unnest(sc, c.text)) === bareText(source.text)) : null;
      const near = !same && source ? live.find(c => sameText(unnest(sc, c.text), source.text)) : null;
      if (near) note("stake", "kept", `与账上的承诺（${near.id}）相近但不相同：按新的要求处理，不因相似而免骰`);
      // 配合状态只放行「同一事项的顺势延续」：对象、事项类型、幕次都对得上；没有新的主张、出示、许诺、威胁；裁判没有把它判成高风险的要对方做事
      const plain = !plan.confirms.length && plan.acts.length > 0 && plan.acts.every(a => ["deed", "say", "demand"].includes(a.type)) && plan.acts.some(a => a.type !== "say");
      const covered = !plan.cons && !!coop && plain && (ask === coop.ask || ask === "none" || ask === "reply") && ["none", "will", "action"].includes(J.stake.kind)
        && !(J.stake.kind === "action" && J.stake.risk === "high") && !(demand && J.route === "check" && J.stake.risk === "high");
      if (same) {
        note("stake:action", "fixed", `所求之事对方先前已应下（${same.id}）：顺势而行，不再掷骰`);
        sk.kind = "none"; plan.route = "auto"; plan.follow = same.id;
        J = { ...J, effects: J.effects.filter(e => e.op === "beat"), great: [] };
      } else if (covered) {
        if (plan.route === "check" || sk.kind !== "none") note(`stake:${sk.kind}`, "fixed", "对方已应允、正在配合，这一手只是顺水推舟的动作：不掷骰，按情景动作落地");
        sk.kind = "none"; plan.route = "auto"; plan.soft = true; plan.softDemand = !!demand;
        J = { ...J, effects: J.effects.filter(e => e.op === "beat"), great: [] };
      } else if (plan.route !== "check" && CONSENT_ASKS.includes(ask) && (demand || deeds.length)) {
        // 新要求、要对方给出点什么：裁判判成不掷骰也照原规则走检定（配合状态盖不到的都算新要求）
        note(`route:${plan.route}`, "fixed", `向对方求的是 ${ask}，对方并没有应过这件事：不能不掷骰白拿，改为检定`);
        plan.route = "check"; if (sk.kind === "none" || sk.kind === "belief") sk.kind = demand ? "action" : "will";
      }
    }
    if (sk.kind === "deal" && !sk.share) sk.share = ((S.offers.find(o => o.state === "open") || {}).share || (S.deal || {}).share || sc.deal.npcOpen) + 10;
  }
  // 触到的约束前提已满足（residual）：哪怕对方已应允亲近，也不能不掷骰顺势带过
  if (plan.cons && plan.cons.mode === "residual" && !sk.react) {
    if (plan.route !== "check") { note(`route:${plan.route}`, "fixed", "触到对方的大忌：改为检定"); plan.route = "check"; }
    if (sk.kind === "none" || sk.kind === "belief") sk.kind = "will";
    sk.risk = "high";
  }
  // 试探口风、缓和、谈条件触到了暗轨：不能不掷骰白拿（顺势亲近的回合不在此列，那条路走盟友判定）
  if (!battle && !noRoll && plan.route !== "check" && !plan.soft && !plan.follow && !plan.acts.some(a => a.offer) && plan.tracks.some(k => openTracks(S, sc).some(t => !t.judgeRoute && t.key === k))) {
    note(`route:${plan.route}`, "fixed", "这一手是在试探口风或谈条件：成不成须掷骰"); plan.route = "check"; if (sk.kind === "none") { sk.kind = hasClaim ? "belief" : "will"; sk.risk = "low"; }
  }
  // 来源限制（普通包、大成功附加包同一口径）：世界上的实际变化——挪步、物件、通路、险情、伤害、状态、死气、后手——要有一条引号外的动作作依据；
  // 这一手只有出了口的话时，只留言语够得着的那几种。程序不从整句原话里推导投掷、物件消耗、落点或近身
  // 玩家把要出示、交付的东西都收了回去，这一手再没有别的言行：什么都没有实际发生，不掷骰，也不结任何变化
  if (plan.acts.length && plan.acts.every(a => a.withheld)) {
    note("bundle", "blocked", "玩家没有同意拿出来，这一手再没有别的言行：不掷骰，不结任何变化");
    J = { ...J, effects: [], great: [] }; sk.kind = "none"; delete sk.react; plan.route = "talk"; plan.tracks = []; plan.impact = null; plan.cons = null;
  }
  if (!acting.length) {
    const keep = (list, tag) => list.filter(e => VERBAL_OPS.includes(e.op) || (note(`${tag}:${e.op}`, "blocked", "这一手没有一条引号外的动作（deed）作依据——说出口的话不算，出示、交付也只管它自己那件东西：这种变化不成立"), false));
    J = { ...J, effects: keep(J.effects, "effect"), great: keep(J.great, "great") };
    if (physical(sk.kind)) { note(`stake:${sk.kind}`, "fixed", "这一手没有可作依据的动作：不是交手或腾挪"); sk.kind = "none"; }
  }
  // 战场上冲着伤人去的动作就是交手：裁判把它判成不掷骰、或判成言语类的赌注，是自相矛盾的票，重判（不让它免骰记成做到了）
  if (battle && plan.askRaw === "harm" && doing.length && !physical(J0.stake.kind)) return fault("e_ask 是 harm，且有引号外的动作：这是交手，h_stake.a_kind 须填 combat（借环境的填 maneuver），f_route 须填 check");
  // 裁判把引号外的动作对上了主库的交手类变体（攻击、抓住）：判定类别照主库的定义就是交手，不能凭言语类赌注、免骰或夹带的话改走说服
  if (battle && !physical(J0.stake.kind) && acting.some(a => !a.at.quoted && canonOf(S, sc, a)?.kind === "combat")) return fault("b_acts 里有引号外的动作填了交手类的 e_variant：这是交手，h_stake.a_kind 须填 combat（借环境的填 maneuver），f_route 须填 check");
  // 只有动作、裁判却写了言语类的赌注：这一手确有实际变化（挪步、物件、险情之类）的照腾挪判，不走说服；
  // 什么实际变化都没有的（点头之类）是闲动作，只看对方的反应，不算应对了追击
  if (battle && !said && plan.route === "check" && plan.askRaw !== "intimacy" && ["belief", "will", "action", "pact", "deal"].includes(sk.kind)) {
    if (worldFx(J.effects)) { note(`stake:${sk.kind}`, "fixed", "这一手只有动作，且有实际的变化：照腾挪判，不走说服"); sk.kind = "maneuver"; }
    else { note(`stake:${sk.kind}`, "fixed", "这一手只有动作，又没有任何实际变化：算闲动作，只看对方的反应，不算应对追击"); sk.kind = "will"; }
  }
  const foeActive = battle && !["withdraw", "search"].includes(S.world.npc.tactic);
  if (foeActive && plan.route !== "check" && (physical(sk.kind) || J.effects.some(e => e.op !== "qi_absorb" && e.op !== "beat"))) {
    note(`route:${plan.route}`, "fixed", "强敌当前，腾挪动手都不能不掷骰"); plan.route = "check"; if (sk.kind === "none") sk.kind = "maneuver";
  }
  if (plan.route === "check" && sk.kind === "none") { sk.kind = hasClaim ? "belief" : said || !battle || plan.askRaw === "intimacy" || !worldFx(J.effects) ? "will" : "maneuver"; note("stake:none", "fixed", "要掷骰却没写赌注：有话按信或态度；只有动作的，有实际变化按腾挪，否则只看对方反应"); }
  if (plan.route !== "check" && ["pact", "deal", "combat", "action"].includes(sk.kind)) { note(`route:${plan.route}`, "fixed", "这类赌注不能不掷骰白拿：改为检定"); plan.route = "check"; }
  if (sk.kind === "action") {
    const cap = KINDS.indexOf(sc.caps.commitMax);
    if (KINDS.indexOf(sk.tier) > cap) { note(`stake.tier:${sk.tier}`, "fixed", `超出这一拍对方肯给的上限：降为「${KIND_LABEL[sc.caps.commitMax]}」`); sk.tier = sc.caps.commitMax; }
  }
  // 属性按赌注种类收在闭集里：嘴上功夫不会判成身法
  const okStats = { belief: ["智谋", "魅力"], will: ["魅力", "智谋"], action: ["智谋", "魅力"], pact: ["魅力", "智谋"], deal: ["商才"], combat: ["武力", "身法"], maneuver: ["身法", "智谋", "察觉"], none: STATS }[sk.kind];
  if (!okStats.includes(sk.stat)) { note(`stake.stat:${sk.stat}`, "fixed", `这类赌注不凭${sk.stat}：改为${okStats[0]}`); sk.stat = okStats[0]; }
  // 同一账本版本下，结构相同的方案锁定首次的 leverage：改口不能反复抽更有利的评价
  const sig = `${S.ver}|${sk.kind}|${sk.tier}|${sk.share}|${plan.acts.map(a => `${a.type}:${a.ref || a.prop || ""}`).sort().join(",")}`;
  if (S.levLock[sig] && S.levLock[sig] !== sk.leverage) { note(`stake.leverage:${sk.leverage}`, "fixed", `同一局面同一方案沿用首次评价 ${S.levLock[sig]}`); sk.leverage = S.levLock[sig]; }
  plan.sig = sig;

  // —— 拟议原语：先滤闭集，再在账本副本上整包试算 ——
  const ops = sceneOps(S, sc);
  const filt = (list, tag) => list.filter(e => {
    if (!ops.includes(e.op)) { note(`${tag}:${e.op}`, "blocked", "这一拍没有这种变化"); return false; }
    return true;
  });
  plan.effects = filt(J.effects, "effect"); plan.great = filt(J.great, "great");
  // 不转发裁判自由文案。命题和承诺只由实际出口的言行产生。
  const authorized = e => !["beat", "commit", "belief", "counter"].includes(e.op)
    && !(physical(sk.kind) && e.op === "will");
  plan.effects = plan.effects.filter(authorized);
  plan.great = plan.great.filter(authorized);
  if (sk.react) { plan.effects = []; plan.great = []; }
  if (sk.kind === "deal" && [...plan.effects, ...plan.great].some(e => e.op === "counter")) { note("effect:counter", "blocked", "谈分成的报价由程序按对方底线生成，不采裁判写的数"); plan.effects = plan.effects.filter(e => e.op !== "counter"); plan.great = plan.great.filter(e => e.op !== "counter"); }
  if (hasClaim && [...plan.effects, ...plan.great].some(e => e.op === "belief")) { note("effect:belief", "blocked", "他亲口说的主张已由程序逐条记认知，不重复落账"); plan.effects = plan.effects.filter(e => e.op !== "belief"); plan.great = plan.great.filter(e => e.op !== "belief"); }
  // 赌的是对方的态度却没写态度变化：有出了口的话、或是亲近的试探才补记松动一档；纯动作不作态度的键
  if (sk.kind === "will" && !sk.react && plan.route === "check" && !plan.effects.some(e => e.op === "will") && (plan.topic || plan.askRaw === "intimacy")) { note("effect:will", "fixed", "赌的是对方的态度却没写态度变化：按松动一档补记"); plan.effects.push({ op: "will", target: npc, value: "议价", text: "", ttl: 0 }); }
  // 要对方做事：承诺只此一条，内容就是他出了口的那句要求（核准事项），档位取赌注档位。
  // 没有真正出口的要求（只是陈述、主张、动作）就不生成：陈述不能冒充要求，场景的承诺上限也证明不了对方应下过什么
  if (sk.kind === "action" && demand?.variant === "pass" && sc.caps.communication?.pass) {
    const claim = plan.acts.find(a => a.variant === "identity" && a.type === "claim");
    plan.pass = !!(sk.tier === "pass" && claim?.prop && getBelief(S,npc,claim.prop)?.level === "verified");
  } else if (sk.kind === "action" && demand) plan.effects.unshift({ op: "commit", target: npc, value: sk.tier, text: quoteOf(demand.text), ttl: 0, src: "demand" });
  else if (sk.kind === "action") note("effect:commit", "kept", "原话里没有出了口的要求：这一掷只定话术奏不奏效，不生成承诺");
  if (battle) {
    // 效果里指到的物件、区域、通路、人，场上得真有：指不到的是裁判错报，重判（不当成玩家办不到、不耗他的回合）
    for (const [tag, list] of [["j_effects", plan.effects], ["k_great", plan.great]]) for (const e of list) { const why = badRef(S, sc, e); if (why) return fault(`${tag} 里的 ${e.op} ${why}：只能写【战场】一栏里列出的`); }
    // 近身交手先验距离：从他实际所在之处算。对方在相邻、路通的区域时，把「做成了先抢过去再出手」作为同一手预告（玩家可撤回），失败不补步；
    // 隔门或太远就是够不着。裁判自己在效果里填了「他挪到对方那里」的，同样只算这一步补步：照样先预告，不因此豁免
    // 是不是「对人施力」不看赌注叫什么名目：交手是，报成腾挪却带着落在对方身上的状态、伤害、移敌的同样是
    if (physical(sk.kind) && plan.route === "check") {
      const w = S.world, hz = w.pos[HERO], nz = w.pos[npc];
      const foe = (e) => e.target === npc || e.target === name || e.target === "对方";
      const zid = (z) => (w.zones[z] ? z : Object.keys(w.zones).find(k => w.zones[k].name === z));
      const closing = (e) => e.op === "move" && !foe(e) && zid(e.value) === nz; // 他自己挪到对方所在之处
      const all = [...plan.effects, ...plan.great];
      const onFoe = (e) => foe(e) && ["status", "damage", "move"].includes(e.op);
      const ranged = plan.effects.some(e => ["object", "hazard", "trigger", "qi_release"].includes(e.op)); // 远处够得着的凭借：各自按落点、险情另核
      const away = plan.effects.some(e => e.op === "move" && !foe(e) && !closing(e)); // 他是往别处挪：不是近身
      if (hz !== nz && (sk.kind === "combat" || all.some(onFoe)) && (all.some(closing) || (!ranged && !away))) {
        const path = bfs(w, hz, nz);
        if (!path || path.length - 1 > TUNE.reach.stepZones) return seal("impossible", BLOCK_TEXT.out_of_reach, "out_of_reach");
        // 补步之后的这一推只写当拍结果：出手前够不着对方，不送持续控制、增伤、移敌或下一拍的优势（追到跟前不算补证）。
        // 另有远处凭借（扔出去的物件、险情）的伤害与状态不在这里一刀切，落账时按落点与险情逐条核（见 applyEffect 的 reach）
        const extra = (e) => closing(e) || (!ranged && (["status", "damage", "tactic"].includes(e.op) || (e.op === "move" && foe(e))));
        for (const e of all.filter(extra)) note(`effect:${e.op} ${e.target} ${e.value}`, "blocked", closing(e) ? "他挪到对方那里这一步改作补步：做成才走，并在判定卡上预告" : "出手前隔着地方：补步推中只记当拍结果，不带状态、伤害、移敌或战术变化");
        plan.effects = plan.effects.filter(e => !extra(e)); plan.great = plan.great.filter(e => !extra(e));
        plan.step = { from: hz, to: nz }; note(`step:${nz}`, "kept", `对方在相邻的${w.zones[nz].name}：做成了先抢到那里再出手（判定卡上预告，可撤回）；没成不补步`);
      }
    }
    // 真正的交锋、确实在应对追击的腾挪，才算「这一拍已经应对了追击」。腾挪要有获准的应对依据——核账之后还留在普通包里的实际变化
    //（挪步、物件、通路、险情、状态之类），或让对方改了打法（tactic）；什么变化都没有的，不能只凭赌注写着腾挪就免这一下
    // 获准补步的贴身推击（plan.step）本身就是在与对方交手：后效被核掉、普通包空了，也算已应对追击，不按闲动作挨那一下
    plan.engaged = plan.route === "check" && (sk.kind === "combat" || plan.spell || (sk.kind === "maneuver" && (!!plan.step || worldFx(plan.effects) || plan.effects.some(e => e.op === "tactic"))));
  }

  return finish();
}

// 一份判词的全部读法：没有歧义时只有一份方案；引号没配好、裁判分不清是试探还是强行、或强行要绑定到多条动作中的一条时，
// 每种读法各出一份方案（同一张读法卡上并列，玩家选定后照那一份结算）。返回 { list: [{ id, label, plan }] } 或 { fault }
export function planAll(S, sc, input, J, opts = {}, reading = {}, labels = []) {
  const r = buildPlan(S, sc, input, J, { ...opts, reading });
  if (r.fault) return { fault: r.fault };
  if (r.plan) return { list: [{ id: labels.map(l => l.id).join("+"), label: labels.map(l => l.label).join("；"), plan: r.plan }] };
  const list = [];
  for (const o of r.readings) { const sub = planAll(S, sc, input, J, opts, { ...reading, [o.dim]: o.id }, [...labels, o]); if (sub.fault) return sub; list.push(...sub.list); if (list.length > TUNE.judge.maxReadings) return { fault: "请合并重复候选读法" }; }
  return { list };
}

// 在场的副对象（场景 others 里列的人，按幕次）：这一手冲着他去时只作叙述（见 buildPlan 的 side 分支）
export const sideOf = (S, sc, targetId) => (sc.others || []).find(x => x.id === targetId && (!x.stages || x.stages.includes(S.stage))) || null;

function dealSheet(S, sc, O) {
  const mine = S.commits.filter(c => c.protocol === JUDGE_PROTO && c.by === HERO && c.state === "pending").map(c => c.text);
  return { 标的: sc.deal.topic, 分成: `程宗扬${cheng(O.share)}，${sc.npcName}${cheng(100 - O.share)}`, 对方条件: O.text || "无", 你的义务: mine.length ? mine.join("；") : "无", 报价编号: O.id };
}

// DC 全由程序算。裁判只能在 leverage 的 3 点区间里评价策略；证据按来源去重；谎言与失败的惩罚有上限。
export function computeDC(S, sc, plan, choice) {
  const npc = sc.npc, sk = plan.stake, r = S.rel[npc], parts = [];
  const add = (label, v, hidden = false, kind = "") => { if (v) parts.push({ label, v, hidden, ...(kind ? { kind } : {}) }); };
  let base = 12, baseLabel = "改变态度";
  if (sk.kind === "belief") { base = 10; baseLabel = "让对方相信"; }
  else if (sk.kind === "action") { base = KIND_DC[sk.tier]; baseLabel = (plan.effects || []).some(e => e.op === "commit") ? `要对方${KIND_LABEL[sk.tier]}` : "以话术牵制"; } // 没有出口的要求时不说「要对方应下」
  else if (sk.kind === "pact") { base = 18; baseLabel = "关系跃迁"; }
  else if (sk.kind === "deal") { base = 12 + Math.max(0, Math.ceil((sk.share - sc.deal.npcOpen) / 10)); baseLabel = `谈分成${cheng(sk.share)}`; }
  else if (sk.kind === "combat") { base = TUNE.battle.dc.combat; baseLabel = "与强敌交手"; }
  else if (sk.kind === "maneuver") { base = TUNE.battle.dc.maneuver; baseLabel = "腾挪借势"; }
  add({ none: "", weak: "说法或手段有几分巧", strong: "说法或手段正中要害" }[sk.leverage], { none: 0, weak: -1, strong: -3 }[sk.leverage]);
  // 已验实据：只认「对方亲眼验过、且这件证据确能证明本次主张」的；同一来源只算一次
  const src = new Set();
  for (const a of plan.acts) {
    const F = a.fact && S.facts.find(f => f.id === a.fact);
    const willShow = F && a.witnesses.includes(npc) && (a.type === "show" || a.type === "give" || a.type === "deed") && !a.withheld && (!choice || choice.confirms[`${a.type}:${F.id}`] !== false) && F.inspect === "sight" && (F.proves || []).length;
    if (willShow) src.add(F.id);
    if (a.prop && (getBelief(S, npc, a.prop) || {}).level === "verified") src.add(a.prop);
  }
  if (!physical(sk.kind)) add("对方验过的实据", -Math.min(4, 2 * src.size));
  add("对方记得你骗过", Math.min(4, 2 * r.lies));
  add("你有诺到期未践", Math.min(4, 2 * S.commits.filter(c => c.protocol === JUDGE_PROTO && c.by === HERO && c.state === "due").length));
  if (!["combat", "maneuver"].includes(sk.kind)) add("同一件事碰过钉子", Math.min(4, 2 * (S.fails[`${sk.kind}:${sk.tier}`] || 0)));
  // 情分：与主库同一份五档修正（affinity.bands.checkModifier），正负同一口径；交手、腾挪不吃
  if (!physical(sk.kind)) add(`彼此的情分（${SRC.affinityBands.label(SRC.affinityBands.bandOf(r.affinity))}）`, SRC.affinityBands.checkModifier(r.affinity), false, "relation");
  if (S.world) for (const s of S.world.npc.status) if (TAGS[s.tag] && ["combat", "maneuver"].includes(sk.kind)) add(`对方${s.tag}`, TAGS[s.tag].dc);
  if (S.secret && S.secret.dcMod && !["combat", "maneuver"].includes(sk.kind)) add("对方另有隐情", S.secret.dcMod, true);
  if (plan.cons && plan.cons.dc) add(plan.cons.dcLabel, plan.cons.dc);
  const pub = Math.max(5, Math.min(22, base + parts.filter(p => !p.hidden).reduce((s, p) => s + p.v, 0)));
  const dc = Math.max(5, Math.min(22, base + parts.reduce((s, p) => s + p.v, 0)));
  return { dc, publicDc: pub, base, baseLabel, stat: sk.stat, mod: HERO_MODS[sk.stat] || 0, parts };
}

// 四档：大失败 crit_fail／失败 fail／成功 success／大成功 great。
// 判定交主仓四档（sceneModule/tiers 的 resolveCheck）＋切片阈值（mod-kit/slice8095/tuning.json）：自然 20 必大成功；自然 1 降一档；差值 +8 起大成功、−8 起大失败。
export const TIER_LABEL = { crit_fail: "大失败", fail: "失败", success: "成功", great: "大成功" };
export const isFail = (tier) => tier === "fail" || tier === "crit_fail";
export function tierOf(roll, mod, dc) {
  return SRC.resolveTier(roll, mod, dc, true);
}

// ======================== 原语：世界能怎么变（逐条过闸） ========================

function bfs(w, from, to) {
  const blocked = (a, b) => Object.values(w.exits).some(e => e.state !== "open" && ((e.a === a && e.b === b) || (e.a === b && e.b === a)));
  const seen = new Set([from]), q = [[from]];
  while (q.length) {
    const p = q.shift(), cur = p[p.length - 1];
    if (cur === to) return p;
    for (const n of w.zones[cur].adj) if (!seen.has(n) && !blocked(cur, n) && !w.zones[n].hazard) { seen.add(n); q.push([...p, n]); }
  }
  return null;
}

function hurtNpc(S, sc, raw, ctx) {
  const n = S.world.npc, name = sc.npcName;
  const dmg = Math.min(Math.round(raw), Math.round(n.maxHp * 0.6)); // 境界差仍在：单击封顶
  const g = Math.min(n.guard, dmg), had = n.guard > 0;
  n.guard -= g;
  const before = n.hp;
  n.hp = Math.max(sc.caps.noDeath ? 1 : 0, n.hp - (dmg - g));
  if (raw > dmg) ctx.rec.push({ item: "damage", verdict: "fixed", reason: "单击伤害封顶（境界差）" });
  const heavy = n.hp <= n.maxHp * 0.5, rout = n.hp <= n.maxHp * 0.25;
  ctx.lines.push(had && n.guard === 0 ? `${name}的护体真气被破开${n.hp < before ? (heavy ? "，人也受了重创" : "，身上见了血") : ""}。` : n.hp < before ? `${name}${heavy ? "受了重创" : "受了伤"}。` : `这一下被${name}的护体真气挡住，护体被削弱。`);
  if (rout && n.tactic !== "withdraw") { n.tactic = "withdraw"; S.stageDone = true; ctx.lines.push(`${name}已无心恋战，抽身退走。`); }
}

function applyEffect(S, sc, e, ctx) {
  const npc = sc.npc, name = sc.npcName, w = S.world;
  const who = (t) => (t === npc || t === name || t === "对方" ? npc : t === HERO || t === "程宗扬" || t === "他" || t === "自己" ? HERO : null);
  const drop = (reason) => { ctx.rec.push({ item: `effect:${e.op} ${e.target} ${e.value}`, verdict: "blocked", reason }); };
  const fix = (reason) => { ctx.rec.push({ item: `effect:${e.op} ${e.target} ${e.value}`, verdict: "fixed", reason }); };
  const needRoll = () => (ctx.rolled ? false : (drop("这种变化不能不掷骰白拿"), true));
  switch (e.op) {
    case "commit": { // 承诺：只由程序按玩家出了口的要求生成（src:"demand"）。裁判的自由描写、神态、默许都成不了承诺
      if (needRoll()) return;
      if (e.src !== "demand" || !e.text) return drop("承诺只由程序按玩家原话里的要求生成");
      if (ctx.plan.stake.kind !== "action" || ctx.plan.stake.react) return drop("本回合赌的不是要对方做事：不生成承诺");
      if (who(e.target) !== npc) return drop("承诺方不是在场的对方");
      let kind = pick(e.value, KINDS.slice(0, 4), "concede");
      const cap = KINDS[Math.min(KINDS.indexOf(sc.caps.commitMax), KINDS.indexOf(ctx.plan.stake.tier) + (ctx.tier === "great" ? 1 : 0))];
      if (KINDS.indexOf(kind) > KINDS.indexOf(cap)) { fix(`承诺档位高于本次赌注与场景上限：降为「${KIND_LABEL[cap]}」`); kind = cap; }
      if (S.commits.some(c => c.by === npc && c.state === "pending" && c.at.turn === S.turn)) return drop("一次检定只落一条承诺");
      const ask = ctx.plan.ask || "favor";
      const c = { id: nid(S, "C"), by: npc, to: HERO, kind, ask, text: e.text, dependsOn: [...ctx.beliefIds], due: nextClock(S, sc), state: "pending", known: [npc, HERO], at: { ...S.clock, turn: S.turn, stage: S.stage } };
      c.protocol = JUDGE_PROTO; S.commits.push(c); ctx.influenced = true;
      if (COOP_ASKS.includes(ask)) S.coop = { stage: S.stage, turn: S.turn, npc, ask, src: c.id };
      ctx.lines.push(`${name}应下了他所求的「${c.text}」（${KIND_LABEL[kind]}）。`);
      return;
    }
    case "will": { // 态度：记在本回合那句有出处的原话名下；裁判只给档位，议题文字不采它的描写
      if (who(e.target) !== npc) return drop("对象不是在场的对方");
      let v = pick(e.value, WILL, "观望");
      const sk = ctx.plan.stake, ask = ctx.plan.ask || "none";
      if (!ctx.rolled && WILL.indexOf(v) > 1) { fix("不掷骰最多到「观望」"); v = "观望"; }
      if (ctx.rolled && !["will", "action"].includes(sk.kind) && WILL.indexOf(v) > 2) { fix("本回合赌的不是对方的态度：顺带的松动最多到「议价」"); v = "议价"; }
      const consent = ctx.rolled && sk.kind === "will" && COOP_ASKS.includes(ask); // 掷骰问的正是对方肯不肯亲近：成了就是肯
      if (consent) v = "愿配合";
      else if (v === "愿配合" && !COOP_ASKS.includes(ask)) { fix("没有明确应允的事项：态度最多记到「松动」，不开配合"); v = "议价"; }
      const topic = topicKey(ctx.plan);
      (S.trustedWill ||= {})[topic] = JUDGE_PROTO; S.will[topic] = v; S.willAt = S.willAt || {}; S.willAt[topic] = S.stage; if (WILL.indexOf(v) >= 2) ctx.influenced = true;
      if (v === "愿配合") S.coop = { stage: S.stage, turn: S.turn, npc, ask, src: `will:${topic}` }; else if (v === "拒绝") S.coop = null;
      ctx.lines.push(`${name}对${topicRef(ctx.plan)}${{ 拒绝: "一口回绝", 观望: "不置可否，还在观望", 议价: "松动了几分，肯往下听", 愿配合: "有了回应，愿意顺着往下" }[v]}。`);
      return;
    }
    case "counter": {
      if (!sc.deal || who(e.target) !== npc) return drop("这一拍没有可还价的买卖");
      let share = Math.round(Number(e.value) || sc.deal.npcOpen);
      const max = sc.deal.heroMax + (ctx.tier === "great" ? 10 : 0), lo = ctx.rolled ? sc.deal.npcOpen : sc.deal.npcOpen, hi = ctx.rolled ? max : sc.deal.npcOpen + 10;
      const clamp = Math.max(lo, Math.min(hi, share));
      if (clamp !== share) { fix(`还价须落在对方心里的底线之内：${share} → ${clamp}`); share = clamp; }
      newOffer(S, sc, share, e.text, ctx);
      return;
    }
    case "belief": {
      if (who(e.target) !== npc || !e.text) return drop("对象或内容不明");
      let lv = pick(e.value, ["tentative", "convinced"], "tentative");
      if (!ctx.rolled && lv === "convinced") { fix("不掷骰最多到暂信"); lv = "tentative"; }
      const pid = nid(S, "Q"); S.props[pid] = { id: pid, text: e.text, truth: "unknown", heroKnows: true, protocol:JUDGE_PROTO, adhoc: true };
      const b = setBelief(S, npc, pid, lv, null); ctx.beliefIds.push(b.id); ctx.newBeliefs.push(b.id);
      ctx.lines.push(`${name}${lv === "convinced" ? "认定" : "隐约觉得"}：${e.text}。`);
      return;
    }
    case "beat": { // 情景记事：只记玩家原话里有出处的公开动作（src:"hero"），供下一回合的裁判与作家承接。裁判自己写的情景进不来
      if (e.src !== "hero") return drop("情景记事只记玩家原话里有出处的动作；裁判的描写只作演出参考");
      const t = txt(e.text, 90).replace(/[。.！!？?；;，,\s]+$/, "");
      if (!t) return drop("情景记事没有内容");
      S.beats = S.beats || [];
      const last = S.beats[S.beats.length - 1];
      // 只折叠逐字相同的重复展示；不改原记事的时间，也不吞掉带新内容的动作
      if (!(last && bareText(last.text) === bareText(t))) {
        S.beats.push({ protocol:JUDGE_PROTO, id: nid(S, "N"), t: S.turn, at: { ...S.clock }, text: t, seenBy:[npc] });
        if (S.beats.length > 12) S.beats.splice(0, S.beats.length - 12);
      }
      ctx.lines.push(`${t}。`);
      return;
    }
    case "intercept": {
      if (needRoll()) return;
      const k = S.checks.find(c => c.by === npc && c.state === "pending");
      if (!k) { ctx.notes.push(`你留了心，却没发现${name}那边有人在查。`); return; }
      if (e.value === "delay") { k.due = fromOrd(ord(k.due) + 2); ctx.notes.push("对方的查证被拖住了，回音会晚一些。"); }
      else { k.state = "blocked"; ctx.notes.push("对方派去查证的人被拦下了。"); }
      ctx.lines.push(`程宗扬设法绊住了${name}派去查证的人。`);
      return;
    }
  }
  if (!w) return drop("此地不是战场");
  const zone = (z) => (w.zones[z] ? z : Object.keys(w.zones).find(k => w.zones[k].name === z) || null);
  const passable = (a, b) => w.zones[a].adj.includes(b) && !Object.values(w.exits).some(x => x.state !== "open" && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));
  // 这一下够不够得着对方：此刻同在一处（预告过补步的那一手不算——出手前隔着地方，只写当拍结果），或险情起在、扔出去的物件落在对方所在之处
  // 「同在一处」从他这一手实际的起点算（ctx.near0）：这一手里才挪到对方跟前的不算，不能靠效果里先写一步挪动就绕开补步的预告
  const reach = (viaLanded) => { const nz = w.pos[npc]; return (nz === w.pos[HERO] && ctx.near0 && !ctx.plan.step) || ctx.hazards.has(nz) || (viaLanded && ctx.landed.has(nz)); };
  switch (e.op) {
    case "move": {
      const p = who(e.target), z = zone(e.value);
      if (!p || !z) return drop("去向不明");
      if (p === npc) {
        if (needRoll()) return;
        if (sc.caps.immovable) return drop("这一拍的边界：对方不会离开此地");
        if (ctx.plan.stake.kind === "combat" && !reach(true)) return drop("隔着地方够不着对方：推不动、也引不走");
        if (z === w.pos[npc]) return drop("对方本就在此处：没有挪动，也不算踏入"); // 原地不是到达：不写到达、不发动此处的后手
        if (!bfs(w, w.pos[npc], z)) return drop("对方过不去");
        w.pos[npc] = z; ctx.lines.push(`${name}被引到了${w.zones[z].name}。`); fireTriggers(S, sc, npc, z, ctx);
        return;
      }
      const path = bfs(w, w.pos[HERO], z);
      if (!path || path.length - 1 > TUNE.reach.moveZones) throw new Pre(`去不了${w.zones[z].name}（路不通或太远）`);
      if (ctx.costOnly) return;
      w.pos[HERO] = z; ctx.lines.push(`程宗扬到了${w.zones[z].name}。`);
      return;
    }
    case "object": {
      const o = w.objects[e.target] || Object.values(w.objects).find(x => x.name === e.target);
      if (!o) throw new Pre(`这里没有「${e.target}」这件东西`);
      if (o.state !== "intact") throw new Pre(`〔${o.name}〕已毁，不能再用`);
      const hz = w.pos[HERO];
      // 没做成的那两档（costOnly）：挪步没有发生，成本只在他原地付。原地够不着这件东西的，这笔成本就没有付出去；
      // 够得着、落点却要靠那一步挪动才到得了的，东西照耗，但不落到那一处、不穿区
      if (o.zone !== hz && !w.zones[hz].adj.includes(o.zone)) { if (ctx.costOnly) return drop("这一手没有做成，人还在原地，够不着这件东西：不耗"); throw new Pre(`〔${o.name}〕不在手边`); }
      // 落点从他实际所在之处核：只到得了他脚下或相邻、通路开着的那一处；隔着封死的门或更远的地方扔不过去（先核再动账）
      const lands = (z) => { if (z === hz || passable(hz, z)) return true; if (ctx.costOnly) return (fix("这一手没有做成，人还在原地：东西耗掉了，没有落到那一处"), false); throw new Pre(`〔${o.name}〕扔不到${w.zones[z].name}（隔着门，或太远）`); };
      if (e.value.startsWith("moved")) {
        const z = zone(e.value.split(":")[1] || "");
        if (!z) throw new Pre("要把它挪去哪里不明");
        if (!lands(z)) return;
        o.zone = z; ctx.lines.push(`〔${o.name}〕被挪到了${w.zones[z].name}。`);
      } else {
        // used:区域／destroyed:区域 ＝ 扔了出去：状态与落点一并落账（不带区域的写法照旧，只改状态）
        const [val, to] = String(e.value).split(":"), aim = to ? zone(to) : null, z = aim && lands(aim) ? aim : null;
        o.state = val === "used" ? "used" : "destroyed";
        if (z) { o.zone = z; ctx.landed.add(z); ctx.lines.push(`${o.name}被扔到了${w.zones[z].name}，${o.state === "used" ? "已经用掉" : "已经毁了"}。`); } // 不加〔〕：前端结果条会把〔…〕当制作备注剔掉，物件名就看不见了
        else ctx.lines.push(`〔${o.name}〕${o.state === "used" ? "用掉了" : "毁了"}。`);
      }
      ctx.consumed += 1;
      return;
    }
    case "exit": {
      const x = w.exits[e.target] || Object.values(w.exits).find(v => v.name === e.target);
      if (!x) return drop("没有这条通路");
      const hz = w.pos[HERO];
      if (hz !== x.a && hz !== x.b) return drop("他不在这条通路旁边");
      if (e.value === "blocked" && !x.canBlock) return drop("这条通路封不住");
      x.state = e.value === "open" ? "open" : "blocked";
      ctx.lines.push(`${x.name}${x.state === "open" ? "打开了" : "被封死了"}。`);
      return;
    }
    case "sight": {
      const z = zone(e.target);
      if (!z) return drop("区域不明");
      if (!ctx.consumed && !ctx.qiPower) return drop("遮蔽视线须有所凭借（先耗掉一件物件）");
      if (z !== w.pos[HERO] && !ctx.landed.has(z) && !passable(w.pos[HERO], z)) return drop("视线遮蔽够不到该处");
      w.zones[z].sight = { ttl: Math.max(1, e.ttl || 1), fresh: true }; ctx.lines.push(`${w.zones[z].name}一带视线受阻。`);
      return;
    }
    case "hazard": {
      const z = zone(e.target);
      if (!z || !HAZARDS[e.value]) return drop("区域或险情种类不明");
      if (!ctx.consumed && !ctx.qiPower) return drop("凭空造不出险情（须先耗掉物件或死气）");
      // 耗掉一件东西只说明他有所凭借，不说明够得着那一处：险情只起得在他脚下、扔出去的物件落定之处，或相邻且通路开着的地方
      { const hz = w.pos[HERO]; if (z !== hz && !ctx.landed.has(z) && !passable(hz, z)) return drop("险情起不到那一处：隔着封死的通路或太远，又没有落在那里的物件"); }
      w.zones[z].hazard = { kind: e.value, ttl: Math.max(1, e.ttl || 2), fresh: true }; ctx.hazards.add(z);
      ctx.lines.push(`${w.zones[z].name}起了${HAZARDS[e.value]}，一时进不得人。`);
      return;
    }
    case "qi_absorb": {
      const q = w.qi;
      if (q.field <= 0) throw new Pre("此地没有死气可吸");
      const cap = safeCap(S), room = Math.max(0, cap - q.held);
      const target = { safe: room, over: room + Math.ceil((q.overCap - cap) / 2), all: Math.max(0, q.overCap - q.held) }[pick(e.value, ["safe", "over", "all"], "safe")];
      const take = Math.min(q.field, target), over = Math.max(0, q.held + take - cap);
      q.held += take; q.field = e.value === "all" ? 0 : q.field - take;
      ctx.lines.push(`程宗扬吸纳了死气${over > 0 ? "，已超出稳妥的分量" : "，仍在稳妥的分量之内"}${e.value === "all" ? "；余下的死气散逸一空" : ""}。`);
      if (over > 0) {
        // 倒冲是这一手确定要付的代价：单记一笔（预告与实扣读的是这同一笔），与追兵的那一下、险情波及分列
        const B = TUNE.battle.qiBacklash, back = Math.round(over * B.hpRatio * (isFail(ctx.tier) ? B.failMult : 1)), hp0 = S.hero.hp, m0 = S.hero.meridian;
        S.hero.meridian = Math.min(4, m0 + (over > B.heavyOver ? B.meridianHeavy : B.meridianLight)); S.hero.hp = Math.max(1, hp0 - back);
        const q0 = ctx.cost.qi || { max: 0, loss: 0, meridian: 0 }; // 同一手不止一笔倒冲：逐笔累加，预告上限、回执与实扣是同一个总数
        ctx.cost.qi = { max: q0.max + back, loss: q0.loss + hp0 - S.hero.hp, meridian: q0.meridian + S.hero.meridian - m0 };
        ctx.lines.push(`死气倒冲经脉，程宗扬气血翻涌，经脉受损。`);
      }
      return;
    }
    case "qi_release": {
      const q = w.qi;
      if (q.held <= 0) throw new Pre("体内没有蓄着的死气可放");
      const amt = Math.max(1, Math.round(q.held * { quarter: 0.25, half: 0.5, all: 1 }[pick(e.value, ["quarter", "half", "all"], "half")]));
      q.held -= amt; ctx.qiPower += amt * 1.2;
      ctx.lines.push(`程宗扬放出了体内${{ quarter: "一小股", half: "一半", all: "全部" }[pick(e.value, ["quarter", "half", "all"], "half")]}死气。`);
      return;
    }
    case "damage": {
      if (needRoll()) return;
      if (ctx.fact && ctx.fact.kind === "combat" && !ctx.fact.damage) return drop(`主库事实表里「${ctx.plan.canon.label}」的这一档没有伤：不落伤害`);
      if (who(e.target) !== npc) return drop("只能伤到在场的对方");
      const nz = w.pos[npc];
      if (!reach(false)) { if (nz !== w.pos[HERO]) { ctx.told = true; ctx.lines.push(`${name}在${w.zones[nz].name}，隔着地方，这一击没有够着${sc.pron || "对方"}。`); } return drop("出手前隔着地方打不到对方（除非险情起在对方所在之处）"); }
      ctx.told = true;
      const up = w.npc.status.some(s => TAGS[s.tag] && TAGS[s.tag].dmgUp) ? TUNE.battle.damageUp.offBalance : 1;
      hurtNpc(S, sc, (DMG[pick(e.value, Object.keys(DMG), "light")] + ctx.qiPower) * up * (ctx.tier === "great" ? TUNE.battle.damageUp.great : 1), ctx);
      ctx.qiPower = 0;
      return;
    }
    case "status": {
      const p = who(e.target);
      if (!p || !TAGS[e.value]) return drop("对象或状态不在可用之列");
      if (p === HERO) return drop("这种状态只落在对方身上");
      if (needRoll()) return;
      if (!reach(true)) return drop("出手前隔着地方够不着对方（除非险情起在、或扔出去的物件落在对方所在之处）"); // 与伤害同查距离：隔区不落状态
      ctx.told = true;
      const ttl = Math.max(1, Math.min(TUNE.battle.statusTtlMax, e.ttl || 1));
      w.npc.status = w.npc.status.filter(s => s.tag !== e.value); w.npc.status.push({ tag: e.value, ttl, fresh: true });
      ctx.influenced = true; ctx.lines.push(`${name}一时${e.value}。`);
      return;
    }
    case "tactic": {
      if (needRoll()) return;
      if (who(e.target) !== npc) return drop("对象不是在场的对方");
      if (ctx.plan.stake.kind === "combat" && !reach(true)) return drop("交手却隔着地方够不着对方：改变不了对方的打法");
      let v = pick(e.value, TACTICS, "hesitate");
      if (v === "withdraw" && w.npc.hp > w.npc.maxHp * 0.5) { fix("对方伤势未到肯退走的地步：降为迟疑"); v = "hesitate"; }
      w.npc.tactic = v; ctx.influenced = true;
      if (v === "withdraw") S.stageDone = true;
      ctx.lines.push({ guard: `${name}转攻为守。`, hesitate: `${name}手上缓了一缓。`, search: `${name}失了他的踪迹。`, withdraw: `${name}抽身退走。`, pursue: `${name}紧追不舍。` }[v]);
      return;
    }
    case "trigger": {
      if (needRoll()) return;
      const p = who(e.target), z = zone(e.value), [op, target, value] = String(e.text || "").split(/[:：]/).map(s => s.trim());
      if (p !== npc || !z || !["damage", "status", "hazard", "exit", "tactic"].includes(op)) return drop("延迟触发的条件或后果写得不合规");
      S.triggers.push({ id: nid(S, "T"), who: npc, zone: z, effect: { op, target: target || npc, value: value || "", text: "", ttl: 1 }, ttl: Math.max(1, e.ttl || 2), armed: ctx.consumed > 0, fresh: true });
      ctx.lines.push(`程宗扬在${w.zones[z].name}布下了后手，只等${name}踏进来。`);
      return;
    }
  }
  drop("没有这种变化");
}

function fireTriggers(S, sc, who, z, ctx) {
  for (const t of S.triggers.filter(t => t.who === who && t.zone === z)) {
    ctx.events.push({ kind:"trigger", target:who });
    S.triggers = S.triggers.filter(x => x !== t);
    ctx.lines.push(`${sc.npcName}踏进${S.world.zones[z].name}，后手发动。`);
    // 机关是先前布下的独立来源：照它自己的距离、封顶与不死核验，不继承本拍主项的主库事实档（主项没做成，不吞机关的伤）
    const sub = { ...ctx, rolled: true, tier: "success", hazards: new Set([z]), consumed: t.armed ? 1 : 0, fact: null };
    applyEffect(S, sc, t.effect, sub);
  }
}

function newOffer(S, sc, share, text, ctx) {
  for (const o of S.offers) if (o.state === "open") o.state = "superseded";
  const o = { id: nid(S, "O"), by: sc.npc, share, text: txt(text, 60), state: "open", dependsOn: [...ctx.beliefIds], at: { ...S.clock } };
  S.offers.push(o); ctx.influenced = true;
  const line = `${sc.deal.topic}，分给程宗扬${cheng(share)}`;
  ctx.lines.push(`${sc.npcName}的报价（${o.id}）：${line}${o.text ? `；条件：${o.text}` : ""}。`); ctx.must.push(line);
  return o;
}

// ======================== 结算：唯一的写入口。纯代码、无随机；tier 由调用方给（真掷或重放） ========================

export function commitAction(S, sc, plan, choice, tier) {
  const npc = sc.npc, name = sc.npcName, st = stageOf(S, sc), sk = plan.stake, r = S.rel[npc];
  const rolled = tier != null;
  // 可选项缺省算同意；必选项（成交、关系跃迁、反噬结局）要明确的 true 才算
  const yes = (id) => { const c = plan.confirms.find(x => x.id === id); return c && !c.optional ? choice.confirms[id] === true : choice.confirms[id] !== false; };
  const ctx = { plan, rolled, tier, events: [], public: [], lines: [], notes: [...plan.personal], must: [], rec: [], beliefIds: [], newBeliefs: [], reveal: [], gained: [], tips: [], consNote: [], consumed: 0, qiPower: 0, hazards: new Set(), landed: new Set(), influenced: false, costOnly: false, told: false, attack: null, withheld: new Set(), near0: !!S.world && S.world.pos[npc] === S.world.pos[HERO], cost: { coop: false, aff: 0, cool: false, hazard: null, qi: null } };
  const pre = exprSnap(S, sc);
  const side = plan.side || null; // 对在场的副对象说或做：只作叙述，不替主对象记言行、认知、承诺或配合
  S.turn += 1; S.stageTurns += 1;
  if (S.spell && S.spell.until <= S.turn) delete S.spell;
  if (S.passage && S.passage.turn < S.turn) delete S.passage;
  const win = !rolled || !isFail(tier); // 大失败同样是没做成

  // 主库事实档：掷出的这一档在主库事实表里是什么，按场景能力封顶（不死＝该变体自己的保护降档；不擒＝擒住退回没做成）。
  // 只作上限——事实表里没有伤的档不落伤害；不据此挂任何状态、不改难度、不另掷骰、不另记好感
  if (plan.canon && rolled && !plan.quiet && !plan.fate) {
    const f = ctx.fact = { key: plan.canon.key, ref: `${plan.canon.actionClass}.${plan.canon.variant}`, kind: plan.canon.kind, ...factOf(plan.canon, tier, sc.caps, TUNE.freeAction) };
    ctx.rec.push({ item: `fact:${f.ref}`, verdict: f.by.length ? "fixed" : "kept", reason: `主库事实档 ${f.fact}${f.by.length ? `（场景能力封顶：${f.by.map(k => ({ protected: "本幕不死", noCapture: "本幕不擒" })[k]).join("、")}）` : ""}：只作上限，不产生状态` });
  }
  // 封顶后的实际结果：骰子做成、主项却因本幕不擒没有擒住——主项的回执记没做成，「做成才」的后续言行不放行（「做完以后」的照常）。
  // 骰子的档位、交手当拍的效果、追兵这一拍的应对都照原骰，不因此改
  const uncaught = !!ctx.fact && ctx.fact.by.includes("noCapture");
  dispatch(S, sc, plan, ctx, "before");
  if (plan.spell && !plan.fate) {
    S.hero.charges -= TUNE.communication.spellCost;
    if (win) S.spell = { target: npc, until: S.turn + TUNE.communication.spellTurns };
    ctx.lines.push(`施术消耗 ${TUNE.communication.spellCost} 份资粮。${win ? "术法短时生效。" : "术未生效。"}`);
  }
  // L2 言行落账；出示／施展 → 查验 → 程序给 verified（只给这件证据确能证明的命题）
  // 凭据默认值：出了口的话记 verbal，动作记 acted；确实出示、施展了才记 shown，确实交出去了才记 handed。outcome 另记这条言行成没成
  // 警告、终局、未遂、办不到这四种整手锁死的（plan.fate）不走这里：它们的言行只由 fateTurn 记一笔中性记录
  for (const [i, a] of plan.fate ? [] : plan.acts.entries()) {
    const type = a.type;
    const F = a.fact && S.facts.find(f => f.id === a.fact);
    // 玩家在确认卡上没同意出示或交付：这条动作就是没有发生。只记一笔「没拿出来」，不移动物权、不算出示，也不替他改口成嘴上声称
    if ((type === "show" || type === "give") && (a.withheld || !yes(`${type}:${a.fact}`))) {
      (ctx.unmet ||= []).push(a.text); ctx.withheld.add(i);
      S.acts.push({ id: nid(S, "A"), t: S.turn, at: { ...S.clock }, ...receipt(a, "withheld"), type, text: a.text, ref: a.ref, prop: null, evidence: "none", outcome: "withheld", truthAt: "na" });
      continue;
    }
    let evidence = isSpeech(type) ? "verbal" : "acted";
    if (F && a.witnesses.includes(npc) && (type === "show" || type === "give" || type === "deed")) {
      evidence = type === "give" ? "handed" : "shown";
      if (!F.shownTo.includes(npc)) F.shownTo.push(npc);
      if (type === "give") F.holder = npc;
      if (F.kind !== "ability") setBelief(S, npc, propFor(S, `hold:${F.id}`, `他手里有${F.label}`, F.id), "verified", null); // 亲眼所见：存在与持有
      if (F.inspect === "sight") for (const pid of F.proves || []) { const b = setBelief(S, npc, pid, "verified", null); ctx.beliefIds.push(b.id); ctx.lines.push(`${name}当面验过〔${F.label}〕，认定确有其事：${S.props[pid].text.replace(/（.*?）/g, "")}。`); }
      else if (F.kind !== "ability") { for (const pid of F.proves || []) if (!getBelief(S, npc, pid)) ctx.newBeliefs.push(setBelief(S, npc, pid, "tentative", null).id); ctx.lines.push(`${name}看见了〔${F.label}〕，至于它说明什么，还得另行查验。`); }
    }
    let pid = a.prop;
    if (type === "claim_hold" && a.fact && !pid) pid = propFor(S, `hold:${a.fact}`, `他手里有${F.label}`, a.fact);
    if (!pid && a.newProp && (type === "claim" || type === "claim_hold")) { pid = nid(S, "Q"); S.props[pid] = { id: pid, text: a.newProp.text.replace(/[。！？.!?]+$/, ""), said: a.newProp.text === a.text, truth: a.newProp.truth, heroKnows: true, protocol:JUDGE_PROTO, adhoc: true, ...(type === "claim_hold" ? { hold: null } : {}) }; }
    else if (pid && pid.startsWith("hold:")) pid = propFor(S, pid, `他手里有${(S.facts.find(f => f.id === a.ref) || {}).label || "此物"}`, a.ref);
    const A = { id: nid(S, "A"), t: S.turn, at: { ...S.clock }, by: HERO, to: [side ? side.id : npc], type, text: a.text, ref: a.ref, prop: pid || null, evidence, outcome: isSpeech(type) ? "said" : win && !(uncaught && a.id === plan.primaryActId) ? "done" : "failed", truthAt: a.truthAt };
    Object.assign(A, receipt(a, A.outcome));
    A.visible = isSpeech(type) ? a.text : evidence === "shown" || evidence === "handed" ? F.label : "";
    S.acts.push(A);
    if ((type === "claim" || type === "claim_hold") && pid) {
      const cur = getBelief(S, npc, pid);
      if (!cur || cur.level !== "verified") {
        const lv = rolled && !physical(sk.kind) ? (win ? "convinced" : "doubt") : r.lies > 0 ? "doubt" : "tentative";
        const b = setBelief(S, npc, pid, lv, A.id); b.claimAt = { ...S.clock }; b.truthAt = a.truthAt;
        ctx.newBeliefs.push(b.id);
        ctx.lines.push(`${name}${{ convinced: "信了", tentative: "姑且听着，未置可否：", doubt: "起了疑心，并不相信" }[lv]}${quote(S, pid)}。`);
        if (a.truthAt === "false" && !S.props[pid].heroBlind) ctx.notes.push(`你自己清楚：「${txt(a.text, 30).replace(/[。！？.!?]+$/, "")}」并无其事。`);
      }
      ctx.beliefIds.push(getBelief(S, npc, pid).id);
    }
    if (type === "promise" && (win || a.variant === "oath")) promiseOf(S, sc, a.text, ctx);
    if (type === "confess" && a.prop && yes(`confess:${a.prop}`)) {
      const b = setBelief(S, npc, a.prop, "disbelieve", A.id, true); b.confessed = true;
      r.lies += 1; r.affinity -= 3;
      for (const k of S.checks) if (k.prop === a.prop && k.state === "pending") k.state = "moot";
      if (sc.heroAs && sc.heroAs.prop === a.prop) S.identityKnown = true;
      { const l = `程宗扬亲口说破了实情；${name}知道自己先前被瞒着。`; if (!ctx.lines.includes(l)) ctx.lines.push(l); } ctx.notes.push("先行坦白：她记你一笔，但此事日后不会再穿帮，已有的约定不因此作废。");
    }
    if (type === "fulfil" && a.commit && win) { const c = S.commits.find(x => x.id === a.commit); c.state = "fulfilled"; r.affinity += 5; ctx.lines.push(`程宗扬兑现了许诺：${c.text}。`); }
    if (type === "accept" && a.offer) {
      if (yes(`deal:${a.offer}`)) {
        const O = S.offers.find(o => o.id === a.offer); O.state = "sealed";
        for (const c of S.commits) if (c.kind === "deal" && c.state === "pending") c.state = "superseded";
        S.deal = { offer: O.id, share: O.share, baseShare: S.deal ? S.deal.share : sc.deal.npcOpen, dependsOn: [...O.dependsOn] };
        S.commits.push({ protocol:JUDGE_PROTO, id: nid(S, "C"), by: npc, to: HERO, kind: "deal", text: `${sc.deal.topic}分程宗扬${cheng(O.share)}`, dependsOn: [...O.dependsOn], due: nextClock(S, sc), state: "pending", known: [npc, HERO], at: { ...S.clock, turn: S.turn } });
        addFact(S, "event", `程宗扬与${name}成交：${sc.deal.topic}，程宗扬得${cheng(O.share)}`, ["all"], `deal:${O.id}`);
        ctx.lines.push(`成交落定：${sc.deal.topic}，程宗扬得${cheng(O.share)}。`); ctx.must.push(`分给程宗扬${cheng(O.share)}`);
      }
    }
  }

  // 主要赌注与拟议原语
  const fkey = `${sk.kind}:${sk.tier}`;
  if (plan.quiet) { if (!ctx.lines.length) ctx.lines.push("一息过去。"); }
  else if (plan.fate) fateTurn(S, sc, plan, ctx, yes("breach"));
  else if (rolled && isFail(tier)) {
    ctx.costOnly = true;
    for (const e of plan.effects) if (COST_OPS.includes(e.op)) applyEffect(S, sc, e, ctx); // 成本照付
    S.fails[fkey] = (S.fails[fkey] || 0) + 1;
    if (!["combat", "maneuver"].includes(sk.kind) && !sk.react) S.coop = null; // 碰了钉子：配合状态到此为止，再要顺势而行得重新谈
    if (sk.kind === "combat" || sk.kind === "maneuver") {
      ctx.lines.push("这一手没有做成。"); // 对方的反击不在这里扣：统一由 npcStep 按站位、状态与战术裁定，一拍至多一次
    } else {
      ctx.lines.push(plan.topic ? `${name}没有被说动；同样的话再说只会更难。` : `${name}没有理会他这一举动；再来一回只会更难。`);
      if (sk.kind === "deal" && !S.deal && !S.offers.some(o => o.state === "open")) newOffer(S, sc, sc.deal.npcOpen, "", ctx);
    }
    // 大失败 ＝ 失败的全部结算 ＋ 一个局部、可补救的新麻烦。只落小额情分，不动锚点、阶段、生死，不加伤。
    if (tier === "crit_fail") {
      if (sk.kind === "combat" || sk.kind === "maneuver") ctx.lines.push(`这一下还露了破绽，${name}看在眼里，程宗扬一时落了下风；稳住阵脚仍可扳回。`);
      else { r.affinity -= TUNE.social.critFailAffinity; ctx.lines.push(`不但没成，还弄巧成拙：${name}对他起了戒心，情面折了几分；日后拿出诚意仍可挽回。`); }
    }
    if (sk.react && sk.react.cons) consProbeFail(S, sc, plan, tier, ctx);
  } else {
    if (plan.pass && rolled) {
      S.passage = { by:npc, turn:S.turn, used:false };
      ctx.lines.push(`${name}验明凭证，准许这一次通行，程宗扬尚未通过。`);
    }
    if (rolled && sk.kind === "deal") newOffer(S, sc, Math.min(sk.share || sc.deal.npcOpen, sc.deal.heroMax + (tier === "great" ? 10 : 0)), "", ctx);
    if (rolled && sk.kind === "pact" && sc.caps.pact && plan.ask === sc.caps.pact.ask && !sk.react) { // 关系写入：场景指定的事件、所求类型、前置（核账时已验）、玩家确认、掷骰做成，缺一不可
      const g = sc.caps.pact;
      if (yes("pact")) {
        S.commits.push({ protocol:JUDGE_PROTO, id: nid(S, "C"), by: npc, to: HERO, kind: "pact", text: g.label, dependsOn: [...ctx.beliefIds], due: null, state: "fulfilled", known: [npc, HERO], at: { ...S.clock, turn: S.turn } });
        r.pact = g.label; r.affinity += 10; ctx.influenced = true;
        ctx.lines.push(`${name}亲口应下：${g.label}。此事只有二人知晓。`); ctx.must.push(g.label);
      }
    }
    const battle = !!S.world && !st.social;
    // 预告过的补步：掷骰做成才先抢到对方所在之处（落账时照眼下的站位与通路重验），再结这一手的效果
    if (plan.step && rolled) { const w = S.world, path = bfs(w, w.pos[HERO], plan.step.to); if (w.pos[npc] === plan.step.to && path && path.length - 1 <= TUNE.reach.stepZones) { w.pos[HERO] = plan.step.to; ctx.lines.push(`程宗扬抢到了${w.zones[plan.step.to].name}。`); } }
    for (const e of plan.effects) applyEffect(S, sc, e, ctx);
    if (tier === "great") for (const e of plan.great) applyEffect(S, sc, e, ctx);
    // 交手做成、却没有别的结算条目（伤害、状态）：只写当拍得手的一下。不挂状态、不加伤、不移动对方，下一拍没有余效
    if (battle && rolled && sk.kind === "combat" && !ctx.told) ctx.lines.push(S.world.pos[npc] !== S.world.pos[HERO] ? `隔着地方，这一下没有够着${sc.pron || "对方"}。` : uncaught ? `程宗扬这一下占了先手，却没有擒住${name}。` : tier === "great" ? `程宗扬这一下得了手：${name}踉跄了一步，撑住了身形。` : `程宗扬这一下得了手：${name}脚下一晃，随即站稳。`);
    if (ctx.withheld.size === plan.acts.length) ctx.lines.push("程宗扬没有拿出物件。");
    else if (side) ctx.lines.push(`程宗扬这一回是冲着${side.name}去的。${side.state || ""}${name}在一旁，没有就此应下或表态什么。`);
    else if (plan.cons && plan.cons.mode === "cool") consNoRoll(S, sc, plan, ctx, false);
    else if (sk.react && sk.react.cons) consProbeWin(S, sc, plan, tier, ctx, !!choice.preview);
    else if (sk.react) { // 触碰硬底线的所求：话可以说出口，对方当面回应；那件事本身不发生，也不留待日后自动履约
      const topic = topicKey(plan);
      (S.trustedWill ||= {})[topic] = JUDGE_PROTO; S.will[topic] = "观望"; S.willAt = S.willAt || {}; S.willAt[topic] = S.stage;
      ctx.lines.push(`${name}没有应下${topicRef(plan)}，却也没有冷下脸来，${plan.topic ? "当面回了他的话" : "当面有了回应"}。`);
    }
    if (plan.follow) { const c = S.commits.find(x => x.id === plan.follow); if (c) ctx.lines.push(`${name}先前已应下「${txt(unnest(sc, c.text), 40)}」，此番顺势而行。`); }
    // 他自己做了的动作（原话里有出处）记一条情景：不因为对方没应允就丢掉，也不替对方写反应。
    // 触碰硬底线的回合不记（那一手只是开了口）；所求是物件易手、权位、去留这类结果的也不记（成没成只看结算条目）；
    // 战场上不记：对人的动作成没成只看结算条目，不能因为原话写了「推倒」就把倒地记成事实
    // 只承接程序认可的位移，不把裁判自由描写或玩家宣称的结果记成事实。
    const step = plan.acts.find(a => a.type === "deed" && a.variant === "step");
    if (step && !battle && !side && !sk.react && !plan.cons && step.witnesses.includes(npc))
      applyEffect(S,sc,{ op:"beat", src:"hero", text:`程宗扬${noSelf(step.text)}` },ctx);
    // 已配合时顺着同一件事提的要求：对方没有推拒（这是配合状态本身的含义，不另记承诺）
    if (plan.softDemand && coopOf(S, sc)) ctx.lines.push(`${name}顺着${topicRef(plan)}，没有推拒。`);
    // 账面没有别的变化：记一句，不让回合落成空白。有话出口才说「话已出口」，只有动作的不套这一句
    if (!ctx.lines.length && plan.acts.length) ctx.lines.push(!plan.acts.some(a => a.witnesses.includes(npc)) ? "一息过去。" : plan.acts.some(a => isSpeech(a.type)) ? `程宗扬把话说到了${name}面前，${sc.pron}听着，还没有表态。` : `程宗扬有所动作，${name}看在眼里，还没有表态。`);
  }

  // 后台暗轨、亲密互动的好感、关系突破转盟友（判定卡上的预告不算：掷骰前不剧透）
  if (plan.cons && plan.cons.mode === "residual") { const x = consNow(S, sc).find(y => y.id === plan.cons.id); if (x && x.p.now) ctx.consNote.push(x.p.now); }
  if (!choice.preview && !plan.fate && !plan.quiet && !plan.spell) settleTracks(S, sc, plan, tier, ctx); // 未遂与办不到的一拍：不走暗轨、亲近加分、盟友与好感判定
  if (!choice.preview && !plan.fate && !plan.quiet && !plan.spell) settleImpact(S, sc, plan, tier, pre, ctx);
  const affBound = settleAff(r, pre.affinity) || ctx.affBound || null;
  const dAff = r.affinity - pre.affinity;

  // 核查：由 NPC 的疑心、此事对她的分量、她有没有手段决定；与这话客观上是真是假无关
  const v = sc.traits.verify;
  if (v) for (const bid of new Set(ctx.newBeliefs)) {
    const b = S.beliefs.find(x => x.id === bid);
    if (!b || b.level === "verified" || b.level === "disbelieve" || S.checks.some(k => k.prop === b.prop && k.state === "pending")) continue;
    const motive = sc.traits.suspicion + (ctx.influenced ? 2 : 0) + Math.min(2, r.lies);
    if (motive < 2) continue;
    const due = v.stage != null ? sc.stages[Math.min(v.stage, sc.stages.length - 1)].clock : fromOrd(ord(S.clock) + v.slots);
    S.checks.push({ id: nid(S, "K"), by: npc, prop: b.prop, belief: b.id, means: v.means, due, state: "pending", at: { ...S.clock } });
  }
  // 卡面／结果里的「可能被查」只按公开信息写：对方有手段 ＋ 你提了没验过的说法。不透露她实际派没派人。
  if (v && !plan.fate && plan.acts.some(a => (a.type === "claim" || a.type === "claim_hold") && a.truthAt !== "na")) ctx.notes.push(`${name}有手段查证（${v.means}），你方才没验过的说法日后可能被查。`);

  dispatch(S, sc, plan, ctx, "after");
  if (S.world && !st.social && !S.ended) npcStep(S, sc, plan, ctx);
  if (!S.ended) dispatch(S, sc, plan, ctx, "event");
  // 结果条的显性提示（不进执笔的【已定】）：好感升降、追兵这一下的实扣。保底没掉血的不报损失
  const hzd = ctx.cost.hazard;
  const qib = ctx.cost.qi, later = ((ctx.attack && ctx.attack.loss) || 0) + ((hzd && hzd.loss) || 0); // 倒冲先于追兵的那一下与险情波及
  // 触顶／触底：截成 0 的也报一条（实得按这一拍的净变化）
  const boundTip = affBound ? [affBoundTip(name, affBound, dAff)] : [];
  const tips = [...(dAff ? [`${name}好感 ${dAff > 0 ? "+" : "-"}${Math.abs(dAff)}（现为 ${r.affinity}）`] : []), ...boundTip, ...ctx.tips, ...(qib && (qib.loss || qib.meridian) ? [`死气倒冲，气血 -${qib.loss}（现为 ${S.hero.hp + later}），经脉受损`] : []), ...(ctx.attack && ctx.attack.loss ? [`气血 -${ctx.attack.loss}（现为 ${hzd ? S.hero.hp + hzd.loss : S.hero.hp}）`] : []), ...(hzd && hzd.loss ? [`被${HAZARDS[hzd.kind]}波及，气血 -${hzd.loss}（现为 ${S.hero.hp}）`] : [])];
  S.ver += 1;
  S.expr = plan.quiet ? "neutral" : exprFor(S, sc, plan, tier, pre);
  // cost＝这一拍在「耗一回合」之外确定要付的代价：预告（判定卡）与落定读的是同一次结算
  // shown＝交给执笔的「所言所为」：按这一拍实际发生的写（没拿出来的东西不写成递了出去）
  return { lines: ctx.lines, notes: [...new Set(ctx.notes)], must: ctx.must, rec: ctx.rec, tier, tips, aff: { delta: dAff, now: r.affinity }, reveal: ctx.reveal, gained: ctx.gained, consNote: ctx.consNote, ended: !!S.ended, cost: { ...ctx.cost, attack: ctx.attack }, fact: ctx.fact || null, events: ctx.events, receipts: S.acts.filter(a => a.t === S.turn).map(({actId, by, to, channel, witnesses, outcome, delivered, understood, obeyed, reason}) => ({actId, by, to, channel, witnesses, outcome, delivered, understood, obeyed, reason})),
    shown: [...ctx.public, plan.quiet ? "" : shownOf(plan, ctx.withheld, npc)].filter(Boolean).join("；") || "一息过去，没有可回应的言行" };
}

// 免骰、整手锁死的四种（共识第 5.1–5.3 节）：照常过一拍，不走任何普通言行的落账与成功分支。
// 警告／终局：只落那条约束的危险警告或（明确确认后的）终局；交付、出示、许诺、兑现一概不另结，物权与收益都不动。
// 办不到：只写看得见的落空。用强未遂：那件事不发生、不给奖励；按场景给后果——
//   战场：只记冒进未遂，对方的反制由 npcStep 统一裁定（同区、能出手才有，隔区不隔空反击、不自动补步）；
//   社交幕：不开战、不扣气血。对方察觉＝拒止或避开，清掉与她本幕的当前配合，命中的未解除约束置本幕冷却，情面按同幕试探大失败的扣值折一次（守同一下限）；
//           未察觉＝只写受阻，不写对方的反应与记忆，不清配合、不冷却、不扣情面。
// 原话只留在玩家侧（feed 的 you 条目）与账本审计里；结果条、情景记事、执笔材料只有程序核准的中性说法
function fateTurn(S, sc, plan, ctx, confirmed) {
  const npc = sc.npc, name = sc.npcName, st = stageOf(S, sc), battle = !!S.world && !st.social, cant = plan.fate === "impossible", side = plan.side || null;
  plan.acts.forEach((a, i) => {
    const said = isSpeech(a.type), mine = !cant && plan.force && i === plan.force.act;
    const outcome = mine ? "attempted" : cant ? (said ? "said" : "failed") : said && a.at.quoted ? "said" : "unsettled";
    S.acts.push({ id: nid(S, "A"), t: S.turn, at: { ...S.clock }, ...receipt(a,outcome), visible: outcome === "said" ? a.text : "", type: a.type, text: a.text, ref: "", prop: null, evidence: said ? "verbal" : "acted", outcome, truthAt: "na" });
  });
  if (cant) { ctx.lines.push(CANT_LINE[plan.block] && plan.reason === BLOCK_TEXT[plan.block] ? CANT_LINE[plan.block] : `${plan.reason.replace(/[。.]+$/, "")}，这一手没有做成。`); return; }
  if (plan.fate === "warn" || plan.fate === "breach") return consNoRoll(S, sc, plan, ctx, confirmed);
  if (side) { ctx.lines.push(`程宗扬冲着${side.name}的这一步受了阻，没有成。${name}在一旁，没有就此应下或表态什么。`); return; }
  const beat = (text) => { S.beats = S.beats || []; S.beats.push({ protocol:JUDGE_PROTO, id: nid(S, "N"), t: S.turn, at: { ...S.clock }, text, seenBy: [npc] }); if (S.beats.length > 12) S.beats.splice(0, S.beats.length - 12); };
  const b = barrierOf(st), veil = b ? `隔着${b.name}，` : "", seen = plan.attempt.perceived;
  if (battle) {
    const near = S.world.pos[npc] === S.world.pos[HERO];
    ctx.lines.push(near ? "程宗扬这一步冒进，没有得逞。" : "隔着地方，程宗扬这一步没能近身。"); // 没有接触：不写挡开、不写命中
    if (near && seen) beat("程宗扬一步冒进，没有得逞");
    return;
  }
  if (!seen) { ctx.lines.push(`${veil}这一步受了阻，没有成。`); return; }
  const r = S.rel[npc], before = r.affinity;
  if (coopOf(S, sc)) { S.coop = null; ctx.cost.coop = true; }
  for (const id of plan.attempt.cool) { consRW(S, id).coolStage = S.stage; ctx.cost.cool = true; }
  r.affinity -= TUNE.social.critFailAffinity; ctx.affBound = settleAff(r, before) || ctx.affBound; ctx.cost.aff = before - r.affinity;
  ctx.lines.push(`${veil}${name}察觉了他这一步，当即避开，没有让他得逞。`);
  beat(`程宗扬一步冒进，被${name}避开`);
}
// 免骰一手的确定代价 → 判定卡上的预告。只说看得见的后果，不披露约束的缘由；没有任何代价时返回空（直接进剧情，不为「耗一回合」单独出卡）。
// 追兵的那一下与险情波及各列各的：不并成一笔，也不漏掉其中一样
function costLines(sc, plan, cost) {
  const name = sc.npcName, p = sc.pron || "对方", L = [];
  if (cost.attack) L.push(cost.attack.kind === "counter" ? `${name}就在近前，会趁这个破绽反制一次，最多损失 ${cost.attack.max} 点气血。` : `${name}仍贴身紧逼，这一息你会挨一下，最多损失 ${cost.attack.max} 点气血。`);
  if (cost.qi) L.push(`吸进来的死气超出了稳妥的分量，会倒冲经脉：最多损失 ${cost.qi.max} 点气血，经脉受损。`);
  if (cost.hazard) L.push(`你身在${HAZARDS[cost.hazard.kind]}中，这一息还会被波及，最多损失 ${cost.hazard.max} 点气血。`);
  if (cost.aff) L.push(`${name}会察觉，情面也会受损。`);
  if (cost.coop) L.push(`${p}会中断眼下的配合。`);
  if (cost.cool) L.push(`这个话头，${p}这一幕里不会再接。`);
  const rest = "；这一拍只结这一步，其余的言行（交付、出示、许诺之类）都不另结算";
  if (plan.fate === "attempt" && (L.length || plan.attempt.others)) L.unshift(`这件事不会发生，也换不来什么${plan.attempt.others ? rest : ""}。`);
  if (plan.fate === "warn") L.unshift(`这一步凶险之极：照此进行，这一回合只换来一次危险的警告，那件事不会发生${plan.others ? rest : ""}。`);
  if (plan.fate === "breach") L.unshift(`这是终局确认：一旦确认，这一局就此终了${plan.others ? rest : ""}。`);
  return L;
}

// —— 约束结算矩阵（blocked 或前提未满足的 conditional）。全局硬规则：掷骰成功（含大成功）那件事一律不发生——不开配合、不落承诺、不写既成事实；只换态度松动与隐情钩子 ——
// 成功／大成功：态度松动（willing／guarded 记「议价」，opposed 只到「观望」）；同一条约束的好感只给一次（+2，大成功 +3）；
//   隐情钩子：首次透第 1 层；大成功或此前已透过第 1 层时进到第 2 层；不超过 2 层、不超过该约束的 maxBeforeLift。conditional 另让她说出 requiresHint（只是指路，不记承诺）。
//   判定卡上的预告（preview）不带钩子与条件：掷骰前不剧透。
function consProbeWin(S, sc, plan, tier, ctx, preview) {
  const cz = plan.cons, name = sc.npcName, topic = topicKey(plan), x = consNow(S, sc).find(y => y.id === cz.id), p = x ? x.p : null, great = tier === "great";
  const stc = consRW(S, cz.id);
  (S.trustedWill ||= {})[topic] = JUDGE_PROTO; S.will[topic] = cz.attitude === "opposed" ? "观望" : "议价"; S.willAt = S.willAt || {}; S.willAt[topic] = S.stage;
  stc.soft = Math.max(stc.soft, great ? 2 : 1);
  ctx.lines.push(CONS_REPLY[cz.attitude](name, sc.pron, topicRef(plan)));
  if (p) ctx.consNote.push(`${p.now}${p.allows}这一回合【已定】是${great ? "大成功" : "成功"}，但成的只是${sc.pron}的态度：${CONS_TONE[cz.attitude](sc.pron)}；这件事本身没有发生，${sc.pron}也没有应下。`);
  if (preview || !p) return;
  if (!stc.gain) { S.rel[sc.npc].affinity += great ? 3 : 2; stc.gain = true; }
  const target = Math.min(p.hooks.length, great || stc.hook >= 1 ? 2 : 1);
  for (let i = stc.hook; i < target; i++) { ctx.lines.push(p.hooks[i].line); if (p.hooks[i].writer) ctx.reveal.push(p.hooks[i].writer); }
  stc.hook = Math.max(stc.hook, target);
  if (cz.boundary === "conditional" && p.requiresHint) { ctx.lines.push(p.requiresHint); ctx.reveal.push(`让${name}亲口说出这层意思（只是给他指一条路，不是应下，也不算许诺）：${p.requiresHint}`); }
}
// 失败：只给表层推拒（surface），不透隐情；大失败另设本幕冷却、态度转「拒绝」、关掉配合（−2 好感与「弄巧成拙」那一句由通用的大失败结算给）
function consProbeFail(S, sc, plan, tier, ctx) {
  const cz = plan.cons, topic = topicKey(plan), x = consNow(S, sc).find(y => y.id === cz.id), p = x ? x.p : null, crit = tier === "crit_fail";
  (S.trustedWill ||= {})[topic] = JUDGE_PROTO; S.will[topic] = crit ? "拒绝" : "观望"; S.willAt = S.willAt || {}; S.willAt[topic] = S.stage;
  if (crit) { consRW(S, cz.id).coolStage = S.stage; S.coop = null; ctx.lines.push(`这个话头，${sc.npcName}这一幕里不会再接。`); }
  if (p) ctx.consNote.push(`${p.now}这一回合${sc.npcName}没有被说动，只写表层的推拒：${p.surface}不要透出任何别的缘故。`);
}
// 不掷骰的三种：本幕冷却中｜强行越界第一次（危险警告，记下已警告）｜警告后仍执意强行（反噬结局：要专门的终局确认明确为真才落）
function consNoRoll(S, sc, plan, ctx, confirmed) {
  const cz = plan.cons, name = sc.npcName, x = consNow(S, sc).find(y => y.id === cz.id), p = x ? x.p : null, br = p && p.breach;
  if (cz.mode === "cool" || !br) { ctx.lines.push(`方才碰了钉子，${name}不接这个话头；这一幕里再提也是无用。`); if (p) ctx.consNote.push(`${p.now}${name}眼下不接这个话头：${p.surface}`); return; }
  if (cz.mode === "warn") {
    consRW(S, cz.id).warned = true;
    ctx.lines.push(br.warn.line); ctx.tips.push(br.warn.tip);
    ctx.consNote.push(br.warn.writer || `他刚一用强便觉出致命的凶险，停了手；那一步没有发生。`);
    return;
  }
  if (!confirmed) return;
  S.ended = { kind: "breach", cons: cz.id, title: br.ending.title, text: br.ending.text, ...(br.ending.image ? { image: br.ending.image } : {}), turn: S.turn, stage: S.stage };
  S.coop = null; S.pending = null;
  ctx.lines.push(br.ending.line); ctx.consNote.push(br.ending.writer || br.ending.text);
}

// ======================== 表情档位：裁判顺带给的优先，其余由账本前后对照确定性地定 ========================
// 只看裁判的结构化输出与账本状态，不读玩家原话。不多调模型。
// 落账前留底：只留映射要对照的那几项
export function exprSnap(S, sc) {
  const npc = sc.npc, r = S.rel[npc] || {}, n = S.world ? S.world.npc : null;
  return {
    affinity: r.affinity || 0, pact: r.pact || null, will: { ...S.will }, stageDone: !!S.stageDone,
    confessed: S.beliefs.filter(b => b.confessed).length,
    verified: S.beliefs.filter(b => b.holder === npc && b.level === "verified").length,
    npcCommits: S.commits.filter(c => c.by === npc).length,
    hooks: Object.values(S.cons || {}).reduce((n, c) => n + ((c && c.hook) || 0), 0),
    foe: n ? { hp: n.hp, guard: n.guard, tags: n.status.map(s => s.tag), tactic: n.tactic } : null
  };
}
// 取值顺序：
// ① 冲着在场旁人去的回合：主对象的神情不变。
// ② 裁判给了合法值：没掷骰或掷骰做成 → 照用；掷骰失败时只认 angry／surprised（对这一手本身的反应），happy／bliss／neutral 是掷骰前的预想，作废，走兜底。
//    bliss 只有这一条来路：兜底映射从不产出 bliss。
// ③ 兜底映射（按先后，命中即止）：
//    surprised：本回合落了坦白（被说破）｜当面验明了新的事（verified 变多）｜战场上对方新添了受制类状态、护体被破、追丢了人｜战场一幕就此收场（援军到、被甩开）
//    angry：情分下降｜有话题的态度转成「拒绝」｜言行里有威胁｜所求是伤人取命（交谈场合）｜战场上对方挨了伤
//           ｜检定失败且（大失败｜触碰硬底线｜同一类要求已碰钉子两次以上）
//    happy：交谈类赌注（信／态度／办事／名分／买卖）掷骰做成且没碰硬底线｜情分上升｜对方新应下了事｜有话题的态度转成「愿配合」｜新立了关系之约｜对方正在配合亲近
//    其余：neutral
export function exprFor(S, sc, plan, tier, pre) {
  if (plan.side) return normExpr(S.expr);
  if (plan.fate === "warn" || plan.fate === "breach") return "angry"; // 强行越界：动怒
  if (plan.fate) return plan.fate === "attempt" && plan.attempt.perceived ? "angry" : normExpr(S.expr); // 未遂：对方察觉了就是动怒；没察觉、或只是办不到，神情不变
  const npc = sc.npc, r = S.rel[npc] || {}, sk = plan.stake || {}, fail = tier != null && isFail(tier), done = tier != null && !fail;
  let judged = pick(plan.expr, EXPRS, "");
  // 触到未解除的现实约束：那件事没有发生，神情不走「受用／沉醉」。强行越界＝动怒；试探做成＝透出隐情那一瞬是意外，否则不动声色；失败照下面的通用映射
  if (plan.cons && plan.cons.gate) {
    if (plan.cons.mode === "warn" || plan.cons.mode === "be") return "angry";
    if (judged === "happy" || judged === "bliss") judged = "";
    if (!fail) return judged || (Object.values(S.cons || {}).reduce((n, c) => n + ((c && c.hook) || 0), 0) > (pre.hooks || 0) ? "surprised" : "neutral");
  }
  if (judged && (!fail || judged === "angry" || judged === "surprised")) return judged;
  const battle = !!S.world && !stageOf(S, sc).social, n = S.world ? S.world.npc : null, f = pre.foe;
  const willTo = (x) => Object.entries(S.will).some(([k, v]) => v === x && pre.will[k] !== x);
  if (S.beliefs.filter(b => b.confessed).length > pre.confessed) return "surprised";
  if (S.beliefs.filter(b => b.holder === npc && b.level === "verified").length > pre.verified) return "surprised";
  if (battle && f && (n.status.some(s => !f.tags.includes(s.tag)) || (f.guard > 0 && n.guard <= 0) || (n.tactic === "search" && f.tactic !== "search") || (S.stageDone && !pre.stageDone))) return "surprised";
  if ((r.affinity || 0) < pre.affinity || willTo("拒绝")) return "angry";
  if ((plan.acts || []).some(a => a.type === "threat") || (!battle && plan.ask === "harm")) return "angry";
  if (battle && f && n.hp < f.hp) return "angry";
  if (fail && !battle && (tier === "crit_fail" || sk.react || (S.fails[`${sk.kind}:${sk.tier}`] || 0) >= 2)) return "angry";
  if (done && !sk.react && ["belief", "will", "action", "pact", "deal"].includes(sk.kind)) return "happy";
  if ((r.affinity || 0) > pre.affinity || willTo("愿配合") || (r.pact && !pre.pact)) return "happy";
  if (S.commits.filter(c => c.by === npc).length > pre.npcCommits || coopOf(S, sc)) return "happy";
  return "neutral";
}

function propFor(S, key, text, factId) {
  if (!S.props[key]) S.props[key] = { id: key, text, truth: "true", hold: factId, heroKnows: false };
  return key;
}

// 战场上对方的这一步：程序按战术走，不问模型
// 湖畔的收束（援军赶到、对方负伤退走）：正常打到那一回合由 npcStep 触发；玩家提前换幕时由 nextStage 补结算。伤势数值与「负伤」的说法保持一致
function alliesArrive(S, sc, st, lines) {
  const n = S.world.npc;
  S.alliesCame = true; n.tactic = "withdraw"; S.stageDone = true;
  if (n.hp >= n.maxHp) n.hp = Math.round(n.maxHp * 0.8);
  addFact(S, "event", st.allies.text, ["all"], "anchor"); lines.push(st.allies.text);
}
function npcStep(S, sc, plan, ctx) {
  const w = S.world, n = w.npc, npc = sc.npc, name = sc.npcName, st = sc.stages[S.stage];
  // 先让上一回合留下的限时效果走一格；本回合新落的不走
  const tick = (x) => (x.fresh ? (delete x.fresh, true) : --x.ttl > 0);
  n.status = n.status.filter(tick);
  for (const z of Object.values(w.zones)) for (const k of ["sight", "hazard"]) if (z[k] && !tick(z[k])) delete z[k];
  S.triggers = S.triggers.filter(tick);
  if (n.tactic !== "withdraw") {
    const stuck = n.status.some(s => TAGS[s.tag].noPursue);
    const hz = w.pos[HERO], nz = w.pos[npc];
    if (stuck || n.tactic === "hesitate") { ctx.lines.push(`${name}这一息没有逼上来。`); if (n.tactic === "hesitate") n.tactic = "pursue"; }
    else if (nz !== hz) {
      const path = w.zones[hz].sight ? null : bfs(w, nz, hz);
      if (!path) { n.tactic = "search"; ctx.lines.push(`${name}被阻在${w.zones[nz].name}，一时追不过来。`); }
      else { n.tactic = "pursue"; w.pos[npc] = path[1]; if (path[1] === hz) ctx.events.push({ kind:"enter", target:npc }); ctx.lines.push(`${name}追到了${w.zones[path[1]].name}。`); fireTriggers(S, sc, npc, path[1], ctx); }
    } else {
      // 同区、没有受阻或迟疑：这一拍追兵至多一次直接攻击（反击、反制、暴露三者互斥），按真值表裁定（actionPlan.strikeOf）。刚追到的那一拍不补打
      const k = strikeOf({ tactic: n.tactic, can: sc.caps.strike, pursuit: TUNE.pursuit, fate: plan.fate, engaged: !!plan.engaged, rolled: ctx.rolled, failed: ctx.rolled && isFail(ctx.tier) });
      if (k) {
        const before = S.hero.hp; S.hero.hp = Math.max(Math.min(before, TUNE.pursuit.hpFloor), before - k.max);
        ctx.events.push({ kind:"attack", target:npc });
        ctx.attack = { ...k, loss: before - S.hero.hp };
        ctx.lines.push({ riposte: `${name}反手一击，程宗扬挨了一记。`, counter: `他露了破绽，${name}趁势回击。`, expose: `${name}步步紧逼，程宗扬又挨了一下。` }[k.kind]);
      }
    }
    for (const [k, z] of Object.entries(w.zones)) if (z.hazard) {
      if (w.pos[npc] === k && !ctx.hazards.has(k)) hurtNpc(S, sc, TUNE.battle.hazardDamage, ctx);
      // 险情波及是独立于追兵那一下的代价：单记一笔（预告与实扣读的是这同一笔），守同一个保底
      if (w.pos[HERO] === k) { const before = S.hero.hp; S.hero.hp = Math.max(Math.min(before, TUNE.pursuit.hpFloor), before - TUNE.battle.hazardDamage); ctx.cost.hazard = { kind: z.hazard.kind, max: TUNE.battle.hazardDamage, loss: before - S.hero.hp }; ctx.lines.push(`程宗扬也被${HAZARDS[z.hazard.kind]}波及。`); }
    }
    if (w.goal && w.pos[HERO] === w.goal && n.tactic !== "withdraw" && !bfs(w, w.pos[npc], w.goal)) { S.stageDone = true; ctx.lines.push("程宗扬已脱出内院，暂时甩开了她。"); }
  }
  if (st.allies && S.stageTurns >= st.allies.afterTurns && !S.alliesCame) { alliesArrive(S, sc, st, ctx.lines); ctx.events.push({ kind:"allies" }); }
}

// ======================== 时间推进：同一时刻先核查回音、再作废、再履约、再判违约 ========================

export function advanceTo(S, sc, clock) {
  const npc = sc.npc, name = sc.npcName, r = S.rel[npc], now = ord(clock), lines = [], priv = [], affBefore = r.affinity;
  S.clock = { ...clock };
  for (const k of S.checks.filter(k => k.state === "pending" && ord(k.due) <= now)) {
    const b = S.beliefs.find(x => x.id === k.belief), t = truthNow(S, k.prop), said = quote(S, k.prop);
    k.result = t; k.state = "done";
    if (b.truthAt === "false" && t === "true") priv.push(`${k.id}：此说当时为假，如今有物可验（弄假成真；历史记录不改）`);
    if (t === "true") { setBelief(S, npc, k.prop, "verified", null); lines.push(`${name}${k.means}，回话是：${said}属实。${sc.pron}看他的眼神定了几分。`); }
    else if (t === "unknown") { setBelief(S, npc, k.prop, "doubt", null); lines.push(`${name}${k.means}，却查无实据；${said}，${sc.pron}如今将信将疑。`); }
    else {
      setBelief(S, npc, k.prop, "disbelieve", null, true); r.lies += 1; r.affinity -= TUNE.social.exposedLieAffinity;
      lines.push(`${name}${k.means}，查实${said}并无其事。${sc.pron}记下了这一笔。`);
      for (const c of S.commits.filter(c => c.by === npc && c.dependsOn.includes(b.id))) {
        if (c.kind === "deal") continue;
        if (c.state === "pending") { c.state = "void"; lines.push(`${name}先前应下的「${c.text}」就此作废。`); }
        else if (c.state === "fulfilled" && c.kind !== "pact") { S.hooks.push({ npc, text: `${name}要为「${c.text}」讨个说法` }); lines.push(`「${c.text}」已经做了，收不回来；${name}要找他讨个说法。`); }
        else if (c.kind === "pact" && c.state === "fulfilled") { c.state = "void"; r.pact = null; lines.push(`建立在这句话上的「${c.text}」，${name}不认了。`); }
      }
      if (S.deal && S.deal.dependsOn.includes(b.id) && S.deal.share > S.deal.baseShare) { S.deal.share = S.deal.baseShare; lines.push(`凭这句话多让出来的分成作废，退回${cheng(S.deal.baseShare)}。`); const c = S.commits.find(c => c.kind === "deal" && c.state === "pending"); if (c) c.text = `${sc.deal.topic}分程宗扬${cheng(S.deal.baseShare)}`; }
    }
  }
  for (const k of S.checks.filter(k => k.state === "blocked" && ord(k.due) <= now && !k.noted)) { k.noted = true; lines.push(`${name}派去查证的人迟迟没有回音。`); }
  for (const c of S.commits.filter(c => c.state === "pending" && c.due && ord(c.due) <= now)) {
    if (c.by === npc && c.kind !== "deal" && (c.implicit || !(sc.fulfilKinds || []).includes(c.ask || "favor"))) { c.state = "lapsed"; continue; }
    if (c.by === npc) { c.state = "fulfilled"; if (c.kind !== "deal") { addFact(S, "event", `${name}依约：${c.text}`, ["all"], `commit:${c.id}`); lines.push(`${name}依约行事：${c.text.replace(/[。.]+$/, "")}。`); } }
    else { c.state = "due"; lines.push(`${name}问起程宗扬许下的「${c.text}」办得如何了。`); } // 到期未践不直接判违约：挂着，影响后续难度，仍可补上
  }
  const bound = settleAff(r, affBefore);
  if (bound) lines.push(affBoundTip(name, bound, r.affinity - affBefore));
  S.ver += 1;
  return { lines, priv };
}

// 宫变窗口只消费存档、场面配置与按钮。场面立场不进 stageRules，不参与自由输入的路由。
const affinityBand = (S, sc) => SRC.affinityBands.bandOf(S.rel[sc.npc].affinity);
const aidOption = (S, sc) => sc.aidChoice?.options.find(o => o.id === S.aid?.pick);
function aidCard(S, sc) {
  const c = sc.aidChoice;
  if (!c || S.pending || S.ended || S.aid || S.window?.closed || S.stage !== c.stage ||
      affinityBand(S, sc) !== c.minBand || !c.requiresTracks.every(k => tracksOf(S).got[k])) return null;
  return { actionId: `aid-${S.ver}`, title: c.title, lead: c.lead, lockNote: c.lockNote,
    options: c.options.map(({ id, label, tag, desc }) => ({ id, label, tag, desc })) };
}

export function chooseAid(S, sc, actionId, pick) {
  const prior = S.actions[actionId];
  if (prior?.status === "aid") return prior.pick === pick ? { ...prior, replay: true } : null;
  const card = aidCard(S, sc);
  if (!card || card.actionId !== actionId) return null;
  const opt = sc.aidChoice.options.find(o => o.id === pick);
  if (!opt) return null;
  S.aid = { pick, turn: S.turn, stage: S.stage, used: null };
  S.ver++;
  S.feed.push({ protocol: JUDGE_PROTO, t: "result", actionId, roll: null, lines: [opt.resultLine], notes: [] },
    { protocol: JUDGE_PROTO, t: "story", actionId, stage: S.stage, text: opt.confirmText });
  S.actions[actionId] = { status: "aid", pick, actionId, lines: [opt.resultLine] };
  return S.actions[actionId];
}

function attitude(S, sc) {
  if (S.aid) return S.aid.used ? "deep_used" : "deep_expired";
  return ["low", "veryLow"].includes(affinityBand(S, sc)) ? "cold" : "warm";
}

function windowView(S, sc) {
  const st = sc.stages[S.stage], closed = S.window?.closed, opt = aidOption(S, sc);
  const state = !opt ? "none" : S.aid.used ? "used" : closed ? "expired" : "pending";
  const status = closed ? st.windowClose.statusTemplates[state].replace("{aidName}", opt?.label || "") : "宫变尚未结束";
  const promises = sc.tracks.list.filter(t => tracksOf(S).got[t.key]).map(t => t.name);
  for (const c of S.commits) if (c.by === sc.npc && c.state === "pending" && c.known.includes(HERO)) promises.push(c.text);
  if (S.facts.some(f => f.id === "palace_pass_token" && f.exists)) promises.push("已得内廷腰牌");
  if (S.facts.some(f => f.id === "guards_intact" && f.exists)) promises.push("护卫仍在");
  return { situation: st.situationTag || st.title, promises, status, closed: closed || null,
    aid: opt ? `${opt.label} · ${{ used: "已兑现", expired: "已过期", pending: "待兑现" }[state]}` : "未定暗助",
    preset: S.preset || null, arrival: S.window?.arrivals?.[S.stage] || null };
}

function windowContext(S, sc) {
  if (!sc.aidChoice) return "";
  const st = sc.stages[S.stage], v = windowView(S, sc);
  const lines = [v.situation, v.status, v.aid, ...(st.stance || []),
    ...Object.values(S.window?.arrivals || {}).flatMap(r => [...r.facts, ...r.results])];
  if (v.closed) lines.push(st.windowClose.closedReplyGuide, st.attitudes[attitude(S, sc)].dm);
  else lines.push("暗助只认已选记录，私下约定不等于已经选定或兑现暗助，更不等于宫变已完成。");
  return "【宫变事实与吕雉立场（每回合有效，不提前演出后事）】" + lines.join("；");
}

// 每幕只结一次。04 冻结离开夜谈时的两项资格；09 只读这份记录，不重看后来的好感。
function settleArrival(S, sc, st, departureBand) {
  const a = st.arrival, w = S.window ||= { closed: null };
  w.arrivals ||= {};
  if (w.arrivals[S.stage] || w.closed) return [];
  const cfg = TUNE.window[a.kind], before = S.hero.hp, aid = S.aid;
  const pick = aid && !aid.used ? aid.pick : null;
  const r = { events: a.eventIds, facts: a.mustReachFacts, results: [], story: [], details: [], roll: null, before };
  const apply = (part, stack = false) => {
    r.results.push(part.resultLine);
    r.story.push(stack ? part.stackLine : part.text);
    const f = part.grantsFact;
    // 专用凭信独立于可交付物品栏，只能由下一次落地核销。
    if (f) addFact(S, f.kind, f.text, [HERO], "arrival", { ...f });
  };
  const use = () => { aid.used = { at: a.eventIds[0], turn: S.turn }; };
  let loss = cfg.hpLoss.none;
  const reduce = (label, next) => {
    if (loss > next) r.details.push(`因「${label}」少损 ${loss - next}`);
    loss = next;
  };
  if (a.kind === "ambush") {
    const high = ["high", "veryHigh"].includes(departureBand);
    w.benefits = Object.fromEntries(Object.entries(a.benefits).map(([k, track]) => [k, high && !!tracksOf(S).got[track]]));
    if (w.benefits.warn) reduce("预警", cfg.hpLoss.warn);
    if (pick === "pre_fortify") {
      reduce(aidOption(S, sc).label, cfg.hpLoss.pre_fortify);
      apply(a.tiers.pre_fortify);
      use();
    } else apply(w.benefits.warn ? a.tiers.warn : a.tiers.none);
    if (pick && a.onAidDelivery[pick]) apply(a.onAidDelivery[pick]);
  } else {
    const pass = w.benefits?.pass_neutral, guards = S.facts.some(f => f.id === "guards_intact" && f.exists);
    const token = S.facts.find(f => f.id === "palace_pass_token" && f.exists);
    if (pass) reduce("暂不为敌", cfg.hpLoss.pass_neutral);
    if (guards) reduce("护卫仍在", cfg.hpLoss.guards_intact);
    if (pick === "palace_pass" && token) {
      token.exists = false;
      r.autoSuccess = true;
      reduce(token.label, 0);
      apply(a.tiers.palace_pass);
      use();
    } else {
      const stand = pick === "north_standdown", dc = stand ? cfg.standdownDc : cfg.dc;
      const face = nextFace(S), mod = HERO_MODS[a.stat], tier = tierOf(face, mod, dc);
      const parts = [{ label: "外围强闯", v: cfg.dc }];
      if (stand) parts.push({ label: a.standdownCheckLabel, v: dc - cfg.dc });
      r.roll = { face, stat: a.stat, mod, dc, tier, label: TIER_LABEL[tier], parts };
      if (stand) {
        reduce("暗中按兵", isFail(tier) ? Math.ceil(loss * cfg.failHalf) : 0);
        apply(isFail(tier) ? a.tiers.north_standdown_fail : a.tiers.north_standdown_success);
        use();
      } else {
        if (pass) apply(a.tiers.pass_neutral);
        if (guards) apply(a.tiers.guards_intact, pass);
        if (!pass && !guards) apply(a.tiers.none);
      }
    }
  }
  S.hero.hp = Math.max(Math.min(before, TUNE.pursuit.hpFloor), before - loss);
  r.loss = before - S.hero.hp;
  r.details.push(`气血 ${before} → ${S.hero.hp}（实损 ${r.loss}）`);
  a.eventIds.forEach((id, i) => addFact(S, "event", a.mustReachFacts[i], ["all"], id));
  w.arrivals[S.stage] = r;
  if (st.windowClose) {
    w.closed = { by: st.windowClose.by, turn: S.turn };
    r.story.push(st.windowClose.closedLine, st.attitudes[attitude(S, sc)].openingEcho);
  }
  return [...r.results, ...r.details];
}

export function nextStage(S, sc) {
  if (S.stage + 1 >= sc.stages.length) return null;
  const prev = sc.stages[S.stage];
  const lines = [];
  if (S.world && !prev.social && S.world.goal && S.world.pos[HERO] !== S.world.goal && S.world.npc.tactic !== "withdraw") { S.hero.hp = Math.max(1, S.hero.hp - 15); lines.push("程宗扬且战且退，带伤撞出了院门。"); }
  if (S.world && !prev.social && prev.allies && !S.alliesCame) alliesArrive(S, sc, prev, lines); // 跳过了这一幕的收束：先把必需的结果结算掉，不留给执笔去补
  S.stage += 1; S.stageTurns = 0; S.stageDone = false; S.pending = null; S.beats = []; S.coop = null; S.expr = "neutral"; // 情景记事、配合状态与对方神情是本幕之内的短期状态
  const st = sc.stages[S.stage];
  if (st.world) { const keep = S.world; S.world = { ...clone(st.world), qi: keep.qi, npc: { ...keep.npc, tactic: "pursue" }, past: [...(keep.past || []), ...Object.values(keep.objects).filter(o => o.state !== "intact").map(o => o.name)] }; S.triggers = []; }
  const departureBand = st.arrival && affinityBand(S, sc);
  const adv = advanceTo(S, sc, st.clock);
  if (st.arrival) lines.push(...settleArrival(S, sc, st, departureBand));
  for (const t of st.script || []) { addFact(S, "event", t, ["all"], "script"); }
  if (st.settleTrade) {
    if (S.deal) {
      const silver = Math.round(sc.deal.expProfit * S.deal.share / 100);
      S.hero.silver += silver; addFact(S, "event", `江州一趟结银：程宗扬分得 ${silver} 银铢（实验数据）`, ["all"], "settle");
      adv.lines.push(`货到江州，按${cheng(S.deal.share)}结银：程宗扬分得 ${silver} 银铢〔实验数据，非真实行市〕。`);
    } else adv.lines.push("这一趟没有谈成买卖，江州的行市与程宗扬无涉。");
  }
  if (!st.arrival && sc.tracks && sc.tracks.next && !sc.tracks.stages.includes(S.stage)) adv.lines.push(sc.tracks.next[trackTier(S, sc)].line); // 按上一幕实际拿到的筹码差异化的开场回音
  S.lastStory = "";
  S.feed.push({ t: "stage", title: `${sc.title} · ${st.title}`, text: `${st.place || sc.place}。${st.setup || ""}`, lines: [...lines, ...(st.script || []), ...adv.lines] });
  return { lines: [...lines, ...adv.lines], priv: adv.priv };
}

// 「查看」触达暗轨：玩家把某个目标看到了足够深的一层（key＝前端的目标键，n＝第几层）。不掷骰：细看到那一层就看得出来。
// 落账后在记录里补一条结果（没有玩家原话的一轮），前端照常显示在结果条与情报里
export function noticeLook(S, sc, key, n) {
  const lines = [], gained = [];
  if (S.stageDone && S.world) return { lines, gained };
  for (const t of openTracks(S, sc)) if (t.look && t.look.keys.includes(key) && n >= t.look.n && gainTrack(S, sc, t.key, "look", lines)) gained.push(t.key);
  if (lines.length) { S.feed.push({ t: "result", roll: null, lines: [...lines], notes: [] }); S.ver += 1; }
  return { lines, gained };
}

// ======================== 三层视图 ========================

// NPC 视图：她听见、看见、相信、应下的。没有命题真假，没有主角的私下意图，没有主角未出示的东西。
export function npcView(S, sc) {
  const npc = sc.npc, L = [];
  const bs = S.beliefs.filter(b => b.holder === npc && (!S.props[b.prop]?.adhoc || S.props[b.prop].protocol === JUDGE_PROTO)).slice(-5).map(b => `${LV_LABEL[b.level]}${quote(S, b.prop)}`);
  if (bs.length) L.push(`${sc.npcName}眼下的看法：${bs.join("；")}`);
  const cs = S.commits.filter(c => c.protocol === JUDGE_PROTO && c.known?.includes(npc)).filter(c => c.state === "pending" || (c.kind === "pact" && c.state === "fulfilled")).slice(-3).map(c => `${c.by === npc ? "已应下" : "他许过"}「${c.text}」`);
  if (cs.length) L.push(cs.join("；"));
  const w = Object.entries(S.will).filter(([k]) => S.trustedWill?.[k] === JUDGE_PROTO && (S.willAt ? S.willAt[k] === S.stage : S.stage === 0)).slice(-2).map(([k, v]) => `对「${k}」${v}`);
  if (w.length) L.push(w.join("；"));
  if (S.rel[npc].lies) L.push(`${sc.pron}记得他骗过自己`);
  for (const h of S.hooks.slice(-2)) L.push(h.text);
  return L.join("。");
}

// 上文里反复出现的词句（在最近几段正文里至少两段都有的四字以上片段）：列给执笔让它换别的写。纯统计，不多调一次模型
export function overused(stories, skip = []) {
  const last = stories.slice(-3).map(t => String(t));
  if (last.length < 2) return [];
  const seen = new Map();
  last.forEach((t, i) => { const g = new Set(); for (let k = 0; k + 4 <= t.length; k++) { const x = t.slice(k, k + 4); if (/^[\u4e00-\u9fff]{4}$/.test(x)) g.add(x); } for (const x of g) seen.set(x, (seen.get(x) || new Set()).add(i)); });
  const hot = [...seen].filter(([x, set]) => set.size >= 2 && !skip.some(n => n && (x.includes(n) || n.includes(x)))).map(([x]) => x);
  const src = last[last.length - 1].length ? last.slice().reverse() : last, out = [];
  for (const t of src) { // 把相邻的片段并成长一点的词句
    let k = 0;
    while (k + 4 <= t.length) {
      if (!hot.includes(t.slice(k, k + 4))) { k++; continue; }
      let e = k + 4; while (e < t.length && hot.includes(t.slice(e - 3, e + 1))) e++;
      const ph = t.slice(k, e); if (!out.some(o => o.includes(ph) || ph.includes(o))) out.push(ph); k = e;
    }
  }
  return out.slice(0, 6);
}

// 给执笔的「所言所为」：只取有出处的言行，分开「说」与「做」；不再把整句原话原样交出去（没被采纳的片段、没出口的念头不外传）。
// 用强未遂的一拍只给中性说法：那一步是什么一概不给，只带玩家明确加了引号、确实出口的台词。原话写明瞒着对方的回合仍用裁判给的公开版本
const PAIRS = { "「": "」", "『": "』", "“": "”" };
const unquote = (t) => { t = String(t).trim(); while (t.length >= 2 && PAIRS[t[0]] === t[t.length - 1]) t = t.slice(1, -1).trim(); return t; };
// withheld＝确认卡上没同意出示或交付的那几条（结算时定）：没发生的动作不交给执笔。副对象的回合同样只取有出处的言行，不给整句原话
export function shownOf(plan, withheld = null, npc = null) {
  const say = (a) => `说：「${unquote(a.text)}」`;
  if (plan.fate && plan.fate !== "impossible") return [...plan.acts.filter((a, i) => i !== plan.force.act && isSpeech(a.type) && a.at.quoted && (!npc || a.witnesses.includes(npc))).map(say), plan.fate === "attempt" ? "做：一步冒进之举，没有得逞（是什么举动不必写明）" : "做：一步强行越界之举（是什么举动不必写明）"].join("；");
  return plan.acts.map((a,i) => {
    if (a.withheld || withheld?.has(i) || npc && !a.witnesses.includes(npc)) return "";
    if (isSpeech(a.type)) return a.variant === "request" ? "提出请求（不逐字引用）" : say(a);
    if (a.type === "deed" && a.at && a.witnesses.includes(npc ?? a.to[0])) return `${plan.fate ? "试着" : "做"}：${a.text}`;
    if (a.type === "give" || a.type === "show") return plan.fate ? `试着：${a.text}，未能办到` : MEDIUM[a.channel];
    return plan.fate ? "尝试未成" : "有所动作，只按已定结果描写";
  }).filter(Boolean).join("；") || "没有实际出口的话，也没有做成什么动作";
}

export function writerPrompt(S, sc, plan, result, rollLabel, cx) {
  const st = stageOf(S, sc), name = sc.npcName;
  cx = cx || stageCtx(S, sc, true);
  const who = sc.heroAs && !S.identityKnown ? `${name}不知他的真名，开口只唤他「${sc.heroAs.name}」；叙述里仍写程宗扬。` : sc.address ? `${name}的称呼习惯：${sc.address}` : "";
  const system = plan.quiet || (plan.fate === "attempt" && !plan.attempt.perceived) ? "你是《六朝仙途》的执笔作家。只写【已定】中的时间流逝、可感知信号和实际场面变化。不可补出对话、人物回应、理解、照办或心理活动。只写古风仙侠正文。" : `你是《六朝仙途》的执笔作家，把【已定】写成一段古风仙侠正文。你没有决定权：成败、应允、伤势、条件一律照【已定】，不增不减；不替程宗扬应允或成交，不添新人物、新物件、新伤亡。【要点】里的字面须原样写进${name}的话里。把【已定】演出来，不要照抄它的措辞。写${name}的神态与回应，人物说话一律用「」，不出现数字、骰子、系统字眼。有【紧接上文】时，从上文停下的地方接着往下写：身位、地点、衣着、氛围与上文连贯，不重新入场，不重写开场；【紧接上文】只是让你知道停在哪里，上文的任何一句都不许再写一遍，从它之后新发生的动静写起；上文用过的比喻、意象和句子不要再用，换新的写法。${name}怎么回应，照${sc.pron}的性情与眼下对他的信任来写：可以质疑、回绝、还条件，也可以回应，不要写成规矩或系统在拦他。直接写正文：不要标题，不要分析，不要解释，不要列表。只写一段，四五句话。`;
  // 开场画面与开场锚点只在本幕第一回合给；之后只给稳定的大地点，其余交给【紧接上文】与【此前情景】。
  // 上文只取最新一段的末尾（从整句起），更早的只靠情景记事补动作事实：两段修辞一起喂回去最容易被复读
  const last = cx.stories[cx.stories.length - 1] || "";
  let tail = last.length > 260 ? last.slice(-260) : last;
  if (tail.length < last.length) { const m = /[。！？」]/.exec(tail.slice(0, 80)); tail = `…${m ? tail.slice(m.index + 1) : tail}`; }
  const used = overused(cx.stories, [name, "程宗扬"]);
  const side = plan.side || null, react = plan.stake && plan.stake.react;
  // 常驻护栏（裁判漏报时的结构兜底，不看玩家原话）：对方身上有未解除的约束，而这一回合求的是亲近、或对方正在配合亲近，就把「眼下不会发生的事」常驻给执笔。
  // 裁判漏报损失的只是这一回合的掷骰与隐情，边界本身不会被顺势写破。本回合已触及（上一栏已给）或已是收场的不重复
  const guard = plan.quiet || side || (result.consNote || []).length || S.ended ? [] : consNow(S, sc).filter(x => x.boundary !== "allowed" && x.asks.includes("intimacy") && (plan.ask === "intimacy" || isCoop(S, sc))).map(x => `${x.p.now}${x.p.allows}`);
  const none = side ? "" : cx.adv ? `这一回合没有新的账面变化：顺着眼下的场面把他这一手写下去，${name}没有另外应下什么，也没有回绝什么。` : `二人只是言语往来，${name}没有应下什么，也没有回绝什么。`;
  const user = [
    cx.adv ? `【地点】${st.site}（只是这一幕的大地点；二人此刻具体在哪、身位、衣着与氛围，一律以【紧接上文】【此前情景】为准）` : `【场面】${st.place}。${st.setup}${st.anchor ? `${st.anchor}` : ""}`,
    `【身份】${name}：${sc.npcBrief}${sc.manner ? `；${sc.manner}` : ""}`,
    actCtx(S, sc).card.writer,
    actCtx(S, sc).rail,
    personaLine(S, sc, "writer"),
    (result.consNote || []).length && !side ? `【本回合触到${name}的现实约束（后台分寸；与【${name}眼下】的「顺势配合」有出入时以这一栏为准）】${result.consNote.join("")}` : "",
    guard.length ? `【不论这一回合怎么写都不会发生的事（后台分寸，每一回合都作数；不要向读者点破缘由）】${guard.join("")}` : "",
    `【硬底线（每一回合都作数）】${hardLine(S, sc)}`,
    relationLine(S, sc),
    windowContext(S, sc),
    plan.quiet ? "" : trackLine(S, sc),
    tail ? `【紧接上文（保持当下身位、地点与氛围连贯，严禁退回开场前的冷淡姿态或重新入场）】${tail}` : cx.adv && cx.lastLines.length ? `【此前已定（没有上文正文可接，承接这几条）】${cx.lastLines.join("")}` : "",
    used.length ? `【上文已经用过的词句（这一段换别的写，不要再出现）】${used.join("、")}` : "",
    plan.quiet ? "【叙事边界】只写时间、实际传达的信号与现场变化。不得补台词、回应、理解、服从或心理反应。按已定顺序描写。" : "",
    `【程宗扬所言所为】${side ? `对${side.name}：` : ""}${result.shown || shownOf(plan)}`,
    `【已定】${rollLabel ? `这一手${rollLabel}。` : ""}${result.lines.join("") || none}`,
    react ? `【这一回合不会发生的事】${(react.texts || []).join("；") || "他所求的这件事本身"}——已经出口的话照【程宗扬所言所为】写，${name}当面按性情回应（质疑、婉拒、反问、另提条件都可以），但这件事本身不发生，也不许下日后去做的话。` : "",
    plan.fate === "attempt" && plan.attempt.perceived ? `【这一回合怎么写】只写【已定】里看得见的这几件事：他这一步没有得逞、${name}当下的应对与眼下的局面。他想做的是什么一概不写、不猜、不点破；不写任何亲近、接触或得手的情节，也不让${name}就他的意图回嘴、评说。`
      : plan.fate === "attempt" ? `【这一回合怎么写】只写他这一步受了阻、没有成，以及眼下的局面。${side ? side.name : name}没有察觉这一步：不写任何人对它的反应、神色、回应或台词；他想做的是什么一概不写、不猜、不点破，不写任何亲近、接触或得手的情节。`
      : plan.fate === "impossible" ? `【这一回合怎么写】他试着去做，没有做成：只写这一下落空与眼前的局面，不写成做到了，也不点破做不成的内情。`
      : plan.fate ? `【这一回合怎么写】只写【已定】与上面那一栏约束分寸里看得见的事；他想做的是什么一概不写明，不写任何亲近、接触或得手的情节，别的言行这一回合都没有发生。` : "",
    side && !plan.fate && !plan.quiet ? `【这一回合怎么写】只写他对${side.name}的言行与${side.name}当下的反应；${name}在场，但没有应下、交出或表态任何事，不写伤亡与局面变化。` : "",
    rollLabel === TIER_LABEL.crit_fail ? `【大失败怎么写】这不是普通的失败（普通失败只是没做成、局面照旧）：不仅没做成，还当场顺带惹出一个局部、可补救的新麻烦，就是【已定】里写明的那一条，把它演成眼前看得见的情境变化（例如：套话反被对方起疑、失手碰响器物招来盘问的目光、讨价还价惹恼对方口风转硬、当众失言折了几分情面）。这个麻烦只落在已在场之人的神色、态度、处境上，不另添旁人或器物来演，不是新人物、新物件、新伤亡。硬线：不写死人或重伤，不写决裂、翻脸成仇等不可挽回的话，不让事情走进死路，不动既定的大局，不跳到别处或日后的场面；收笔要留一线可挽回的余地。篇幅照旧：仍只写一段、四五句话，麻烦点到为止，把最后一句写完整。` : "",
    result.must.length ? `【要点】${result.must.join("；")}` : "",
    (result.reveal || []).length ? `【本回合透露的内情（只在这一回合交给你）】${result.reveal.join("")}` : "",
    (plan.hints || []).length && !react && !side && !isFail(result.tier) ? `【演出参考（只是对这一手场面的揣测，不是既定事实；与【已定】或硬底线不合的不采，不要据此写${name}应下了什么）】${plan.hints.join("；")}` : "",
    npcView(S, sc) ? `【${name}心里有数（只用来把握分寸，不要复述）】${npcView(S, sc)}` : "",
    cx.beats.length ? `【此前情景（已经发生，只用来承接，不要重写）】${cx.beats.slice(-4).join("；")}` : "",
    isCoop(S, sc) && !plan.fate && !plan.quiet ? `【${name}眼下】已经应允了亲近之事，正顺势配合；照${sc.pron}的性情写反应，不要写成从头推拒，也不要替${sc.pron}许下新的名分或承诺。` : "",
    `【口吻】${sc.voice}${who ? `　${who}` : ""}`
  ].filter(Boolean).join("\n");
  return { messages: [{ role: "system", content: system }, { role: "user", content: user }], chars: system.length + user.length };
}

// 玩家视图：浏览器能拿到的全部。没有 props.truth、没有 beliefs、没有 checks、没有 secret、没有裁判自由文案。
export function viewFor(S, sc) {
  const st = stageOf(S, sc), npc = sc.npc, w = S.world;
  const v = {
    save: S.id, scene: sc.id, tag: sc.tag, title: sc.title, source: sc.source, note: "", ver: S.ver, turn: S.turn,
    stage: { index: S.stage, count: sc.stages.length, title: st.title, place: st.place, done: S.stageDone, next: sc.stages[S.stage + 1] ? "下一幕" : "" }, // 只说还有没有下一幕：不拿后幕标题补空
    clock: clockLabel(S.clock), npc: { id: npc, name: sc.npcName, brief: publicBrief(sc), relation: S.rel[npc].pact || S.rel[npc].stage, bond: sc.tracks && tracksOf(S).ally ? sc.tracks.ally.label : "",
      hints: [...new Set(consNow(S, sc).filter(x => x.boundary !== "allowed" && x.st.hook >= 1 && x.p.cardHint).map(x => x.p.cardHint))] }, // 人物表上的隐情短句：某条约束的隐情首次透出之后才有；只是约束自带的 cardHint，不含原因与解除条件
    ending: S.ended ? { title: S.ended.title, text: S.ended.text, ...(S.ended.image ? { image: `${S.ended.image}?save=${S.id}` } : {}) } : null, // image 可选：结局图的站内相对路径（带档号，静态服务只对已到这个结局的档放行），没有就不带这个字段
    hero: { hp: S.hero.hp, maxHp: S.hero.maxHp, silver: S.hero.silver, mods: HERO_MODS },
    items: heroItems(S).map(f => ({ id: f.id, label: f.label, text: f.text, kind: f.kind, shown: f.shownTo.includes(npc) })),
    known: S.facts.filter(f => f.exists && f.knownBy.includes("all")).map(f => f.text),
    promises: S.commits.filter(c => c.known.includes(HERO) && c.kind !== "deal").map(c => ({ by: c.by === HERO ? "你" : sc.npcName, text: c.text, state: { pending: "待践", fulfilled: "已践", due: "到期未践", void: "已作废", superseded: "已被新约取代", lapsed: "已过" }[c.state] })),
    offers: S.offers.filter(o => o.state === "open" || o.state === "sealed").map(o => ({ id: o.id, share: cheng(o.share), text: o.text, state: o.state === "sealed" ? "已成交" : "待你答复" })),
    attitudes: Object.entries(S.will).map(([k, x]) => ({ topic: k, value: x })),
    hooks: S.hooks.map(h => h.text),
    // 回看只补已经走完的开场，不能把当幕的动态表当成上一幕正文。
    pastIntros: Array.from({ length: S.stage }, (_, i) => SRC.dynamicFor(sc.id, i).intro),
    ...(sc.aidChoice ? { window: windowView(S, sc), aidChoice: aidCard(S, sc) } : {}),
    feed: S.feed, pending: S.pending ? S.pending.card : null,
    restore: S.restore || "", // 作废的旧卡留下的原话：前端放回输入框供重提（不自动提交）
    hint: S.revises >= 3 ? "同一局面已改口多次：相同方案会沿用已有判定，不会重新评估。" : "",
    examples: sc.examples,
    expr: normExpr(S.expr), // 对方立绘的表情档位；旧存档没有这一项时按 neutral
    // 当幕动态表：只含这一幕的公开开场、话头、目标、可见角色细节与热区；带 save／scene／stage／ver，前端据此丢弃迟到的响应
    dyn: { ...SRC.dynamicFor(sc.id, S.stage, S.rel[npc].pact || S.rel[npc].stage || ""), save: S.id, ver: S.ver, release: RELEASE }
  };
  if (w && !st.social) {
    const n = w.npc;
    v.field = {
      zones: Object.entries(w.zones).map(([k, z]) => ({ id: k, name: z.name, hazard: z.hazard ? HAZARDS[z.hazard.kind] : "", sight: z.sight ? "视线受阻" : "", here: [w.pos[HERO] === k ? "程宗扬" : "", w.pos[npc] === k ? sc.npcName : ""].filter(Boolean) })),
      exits: Object.values(w.exits).map(e => ({ name: e.name, state: e.state === "open" ? "开着" : "封死" })),
      objects: Object.values(w.objects).map(o => ({ name: o.name, zone: w.zones[o.zone].name, state: { intact: "完好", used: "已用", destroyed: "已毁" }[o.state] })),
      qi: w.qi.field > 0 || w.qi.held > 0 ? { field: w.qi.field > 300 ? "浓" : w.qi.field > 0 ? "稀" : "无", held: w.qi.held, safeCap: safeCap(S), overCap: w.qi.overCap } : null,
      meridian: S.hero.meridian,
      foe: { guard: n.guard > 0 ? (n.guard < n.maxGuard ? "护体受损" : "护体完好") : "护体已破", wound: n.hp >= n.maxHp ? "无伤" : n.hp > n.maxHp * 0.5 ? "带伤" : "重创", tactic: { pursue: "紧追", guard: "守势", hesitate: "迟疑", search: "失了踪迹", withdraw: "已退走" }[n.tactic], mode: n.tactic, status: n.status.map(s => s.tag) }
    };
  }
  return v;
}

function cardFor(S, sc, plan) {
  const d = plan.dc, sk = plan.stake, name = sc.npcName;
  const asked = plan.effects.some(e => e.op === "commit"), w = S.world;
  const title = plan.fate === "attempt" ? "这一步不会得逞" : plan.fate === "impossible" ? "这一步办不到" : plan.fate === "warn" ? "危险预告" : plan.fate === "breach" ? "终局确认" : { belief: `让${name}相信`, will: plan.topic ? `松动${name}的态度` : `试探${name}的反应`, action: asked ? `要${name}${KIND_LABEL[sk.tier]}` : `以话术牵制${name}`, pact: `与${name}：${(sc.caps.pact || {}).label || "关系跃迁"}`, deal: `与${name}谈分成${cheng(sk.share)}`, combat: `与${name}交手`, maneuver: "腾挪借势", none: plan.confirms.some(c => c.kind === "deal") ? "确认成交" : "确认这一步" }[sk.kind];
  const mentions = plan.acts.filter(a => ["claim", "claim_hold", "show", "give", "deed"].includes(a.type) && (a.fact || a.prop || a.newProp)).map(a => {
    const F = (a.fact || (a.ref || "").startsWith("F")) && S.facts.find(f => f.id === (a.fact || a.ref));
    const bare = a.text.replace(/[。！？，,.!?\s]+$/g, "");
    const label = F ? F.label : bare && plan.input.includes(bare) ? txt(bare, 24) : "一项口头主张";
    const tag = a.type === "show" || a.type === "give" ? "可当面出示" : a.type === "deed" ? "当场施展" : a.type === "claim_hold" && !F ? "口头·你手里并无此物" : (a.prop && (getBelief(S, sc.npc, a.prop) || {}).level === "verified") ? "对方已验明" : "口头·对方未验";
    return { label, tag };
  });
  // 报价的具体数字出自对方心里的底线，掷骰前不预告
  const veil = (ls) => (ls || []).map(l => (l.startsWith(`${name}的报价`) ? `${name}会给出一个报价（未必是你开的数）。` : l)).filter((l, i, a) => a.indexOf(l) === i);
  return {
    actionId: plan.actionId, ver: plan.ver, title,
    explain: plan.explain, hint: !!plan.interface, understanding: plan.understanding,
    proposed: [...plan.acts,...plan.messages].map(a => `${a.id}${plan.unstable && !plan.fate ? "「"+a.text+"」" : ""} · ${MEDIUM[a.channel]} · ${a.to.map(k => sideOf(S,sc,k)?.name || sc.npcName).join("、") || "未在场"}${a.when?.kind === "event" ? " · "+EVENT[a.when.event]+"时" : a.when?.kind === "on_success" ? " · 成功后" : a.when?.kind === "after" ? " · 完成后" : ""}`), check: plan.route === "check",
    stat: d.stat, mod: d.mod, dc: d.publicDc, base: `${d.baseLabel} ${d.base}`, parts: d.parts.filter(p => !p.hidden).map(p => ({ label: p.label, v: p.v, ...(p.kind ? { kind: p.kind } : {}) })),
    mentions, confirms: plan.confirms.map(c => ({ id: c.id, label: c.label, optional: c.optional, decline: c.decline || "", sheet: c.sheet || null, ...(c.final ? { final: true } : {}) })), // final＝终局确认：与普通确认分开摆，前端不得替玩家预填
    // ack＝这张卡带着旧版界面不会显示的必读内容（代价、补步、四档气血、未遂／警告／终局的定性）：照此进行时必须原样带回这个记号，带不回来的客户端确认不了
    ...(plan.explain.length || plan.fate || (plan.costs || []).length || (plan.hpRisk || []).length || plan.step ? { ack: CARD_ACK } : {}),
    success: veil(plan.preview.success), great: veil(plan.preview.great), fail: veil(plan.preview.fail), critFail: veil(plan.preview.critFail),
    risk: sc.traits.verify && plan.acts.some(a => (a.type === "claim" || a.type === "claim_hold") && a.truthAt !== "na") ? `${name}有手段查证（${sc.traits.verify.means}）。没验过的说法日后可能被查；若查出不实，凭它换来的未兑现承诺会作废，${sc.pron}还会记你一笔。` : "",
    gate: sk.react ? sk.react.card : plan.fate === "breach" ? "这一步一旦做下，无可挽回。" : "",
    // 服务端预告（前端只展示，不另存策略与数值）：fate 这一手的定性｜costs 免骰时回合以外的确定代价｜step 做成才补的那一步｜hpRisk 四档各自会不会挨打、最多损失多少
    fate: plan.fate || "", costs: plan.costs || [],
    step: plan.step ? `做成了先从${w.zones[plan.step.from].name}抢到${w.zones[plan.step.to].name}，再出手；没成则留在原地。` : "",
    hpRisk: (plan.hpRisk || []).map(x => ({ tier: x.tier, label: TIER_LABEL[x.tier], max: x.max, text: x.max ? `${{ riposte: `${name}会反手一击`, counter: `${name}会趁势反制`, expose: `${name}仍贴身紧逼，你会挨一下` }[x.kind]}，最多损失 ${x.max} 点气血` : "不挨打" }))
  };
}

// 账本前后对照（审计用）
const CORE = ["clock", "turn", "stage", "stageDone", "facts", "props", "acts", "beliefs", "commits", "checks", "offers", "triggers", "hooks", "rel", "will", "fails", "deal", "world", "hero", "identityKnown", "beats", "coop", "willAt", "alliesCame", "tracks", "cons", "cstate", "ended", "aid", "window"];
export function ledgerDiff(a, b) {
  const out = [];
  const walk = (x, y, path) => {
    if (JSON.stringify(x) === JSON.stringify(y)) return;
    if (x && y && typeof x === "object" && typeof y === "object") { for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) walk(x[k], y[k], `${path}.${Array.isArray(x) || Array.isArray(y) ? ((y[k] || x[k] || {}).id || k) : k}`); }
    else out.push({ path: path.slice(1), from: x === undefined ? null : x, to: y === undefined ? null : y });
  };
  for (const k of CORE) walk(a[k], b[k], `.${k}`);
  return out;
}
const core = (S) => clone(Object.fromEntries(CORE.map(k => [k, S[k]])));

// ======================== 对外：HTTP 工厂 ========================

// ======================== 执笔清洗闸：指令泄漏／元分析／夹杂英文／半句／过短（纯函数，不调模型） ========================
// 本地执笔偶尔把提示词里的格式要求当正文抄回来（「让文本改写成一段古风仙侠正文。没有标题。不要列表。只要正文。」），
// 或者不写正文、改去讲自己打算怎么写。这里逐句认：带引号的句子是人物在说话，一律算正文，只查提示词栏名这类硬标记。
const PROMPT_ECHO = /【(?:已定|要点|紧接上文|此前情景|此前已定|程宗扬所言所为|演出参考|硬底线|口吻|身份|场面|地点)[^】]*】|古风仙侠正文|四五句话|执笔作家|不替程宗扬应允|不添新人物|系统字眼|system\s*prompt|提示词/i;
const FORMAT_CMD = /^(?:没有|不要|不用|无需|不需要?|不得|不能|不许|不带|不加|不含|勿|别|只要|只写|只需|只输出|仅输出|仅写|直接写|直接输出|直接给出?)(?:有|写|加|用|带|出现|输出)?(?:任何)?(?:标题|小标题|列表|分点|序号|分析|解释|说明|注释|备注|前言|引言|总结|正文|一段|markdown)(?:[，,、；;：:。！.!和与及或]|$)/i;
const REWRITE_CMD = /^(?:请你?|让|把|将|需要?|要求)?.{0,8}?(?:改写|重写|润色|扩写|续写|转写|写成|整理成|输出)(?:成|为|出)?.{0,14}(?:正文|文本|段落|一段)/;
const LABEL_KEEP = /^(?:正文|输出|改写后?|成文)[:：]\s*/, LABEL_DROP = /^(?:字数|格式|风格|要求|输出要求|写作要求|注意事项?|说明|备注)[:：]/;
const META_RE = /^(?:好的[，。！,.!]|收到[，。！,.!]|首先[，,：:]|其次[，,：:]|以下(?:是|为)|(?:根据|按照|依照|依据|基于)(?:【|已定|要求|设定|提示|上文|指示|规则|用户|题目|任务)|(?:思考|分析)(?:[:：]|一下|过程)|让我|(?:我们?|咱们)(?:来|会|将|要|需要|应该|应当|得|先|可以)?.{0,6}(?:写|描写|改写|输出|分析|按照|根据|遵循|注意|确保|避免|保持)|需要注意|注意[:：]|用户|玩家的?(?:输入|原话|要求)|这一?段(?:正文|文字|话|内容)?(?:需要|应该|应当|要|是|将|会)|这里(?:需要|应该|要)(?:写|描写|体现|突出|注意)|(?:应该|应当|需要)先?(?:写|描写|体现|突出)|要(?:写出|体现出?|突出|描写出?)|可以(?:这样)?写|写法|写作|重点(?:是|在于)|关键(?:是|在于)|任务(?:是|要求)|总结[:：]|综上|(?:所以|因此|然后|接下来|下面|最后)(?:我|再写|要写|需要写|正文|这段))/;
const STORY_END = /[。！？…」』”’"）)】—～~]$/;
const PRONOUN = { his: "他", him: "他", he: "他", her: "她", she: "她", it: "它", you: "你", me: "我", my: "我" }; // 夹在中文里的英文代词：换回中文不改意思
const STORY_MIN = 12; // 少于这个字数算没写成（与原先的兜底线一致）
function splitSents(text) {
  const out = []; let cur = "", depth = 0;
  const push = (complete) => { if (cur.trim()) out.push({ t: cur, complete }); else if (out.length) out[out.length - 1].t += cur; cur = ""; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i], nx = text[i + 1] || ""; cur += c;
    if ("「『“".includes(c)) depth++;
    else if ("」』”".includes(c)) { depth = Math.max(0, depth - 1); if (!depth && /[。！？…—～~][」』”]+$/.test(cur) && !"」』”，、；：,;:".includes(nx)) push(true); }
    else if (c === "\n") { depth = 0; push(STORY_END.test(cur.trim())); }
    else if (!depth && "。！？".includes(c) && !"。！？…」』”".includes(nx)) push(true);
  }
  push(STORY_END.test(cur.trim())); // 收没收尾只看句末标点：模型偶尔漏写一个收引号，不因此当成半句
  return out;
}
// 开头十几个字就看得出是指令或分析：不等写完，直接掐掉重来
export function leakHead(head) {
  const h = String(head).trimStart(), first = h.split(/[。！？\n]/)[0];
  return PROMPT_ECHO.test(h) || LABEL_KEEP.test(h) || LABEL_DROP.test(h) || REWRITE_CMD.test(first) || (h.length > first.length && FORMAT_CMD.test(first) && bareText(first).length <= 16) || META_RE.test(first);
}
// 返回 { ok, text, issues, fixes, usable }：
//   issues（命中任一条就该重写）：INSTRUCTION_LEAK 指令泄漏｜META_ANALYSIS 元分析｜LATIN_WORD 夹了认不出的英文词｜TRUNCATED 半句收尾｜TOO_SHORT 过短
//   fixes（就地修好，不必重写）：LATIN_fix 英文代词换回中文
//   text：清洗之后的正文（剔掉指令句与分析句、去掉英文词、裁掉结尾的半句）；没有任何改动时与原文逐字相同
//   usable：清洗后的 text 能不能直接给玩家（够长，且被剔掉的不比留下的多）
export function vetStory(raw) {
  const src = String(raw == null ? "" : raw).replace(/\r/g, ""), issues = new Set(), fixes = [];
  const keep = []; let cutChars = 0;
  for (const s of splitSents(src)) {
    const lead = (s.t.match(/^\s*/) || [""])[0], tail = (s.t.match(/\s*$/) || [""])[0];
    const listed = /^(?:#+|[-*•·]\s|\d+[.、）)])/.test(s.t.trim()); // 标题行、列表行：正文里不该有
    let core = s.t.trim().replace(/^(?:[-*·•>#]+\s*|\d+[.、）)]\s*)/, "");
    const drop = (why) => { issues.add(why); cutChars += bareText(core).length; };
    if (PROMPT_ECHO.test(core)) { drop("INSTRUCTION_LEAK"); continue; }
    // Markdown 加粗、整句以英文为主：是分析稿，不是正文
    if (listed || /\*\*/.test(core) || (core.match(/[A-Za-z]/g) || []).length >= 0.5 * core.replace(/\s/g, "").length) { drop("META_ANALYSIS"); continue; }
    if (!/[「『“"]/.test(core)) {
      if (LABEL_DROP.test(core)) { drop("INSTRUCTION_LEAK"); continue; }
      const m = LABEL_KEEP.exec(core);
      if (m) { issues.add("INSTRUCTION_LEAK"); core = core.slice(m[0].length); if (!core.trim()) continue; s.t = lead + core + tail; }
      if (REWRITE_CMD.test(core) || (FORMAT_CMD.test(core) && bareText(core).length <= 16)) { drop("INSTRUCTION_LEAK"); continue; }
      if (META_RE.test(core)) { drop("META_ANALYSIS"); continue; }
    }
    keep.push(s);
  }
  // 结尾停在半句：未以句末标点收尾，或引号没合上
  if (keep.length && !keep[keep.length - 1].complete) { issues.add("TRUNCATED"); if (issues.size > 1 || keep.length > 1) cutChars += bareText(keep.pop().t).length; }
  let text = issues.size ? keep.map(s => s.t).join("").trim() : src;
  // 夹在中文里的小写英文词：代词换回中文；别的认不出来，去掉并要求重写。首字母大写／全大写的当专名，不动
  text = text.replace(/[ \t]*(?<![A-Za-z0-9_])([a-z]{2,})(?![A-Za-z0-9_])[ \t]*/g, (m, w) => { if (PRONOUN[w]) { if (!fixes.includes("LATIN_fix")) fixes.push("LATIN_fix"); return PRONOUN[w]; } issues.add("LATIN_WORD"); return ""; });
  if (text.trim().length < STORY_MIN) issues.add("TOO_SHORT");
  return { ok: !issues.size, text, issues: [...issues], fixes, usable: text.trim().length >= STORY_MIN && bareText(text).length >= cutChars };
}

export function createDm(deps) {
  const { source, store, sendJson, readBody, callJudge, writerStream, parseModelJson, stripThink, log, judgeStats, writerModel } = deps;
  const allowForceRoll = deps.allowForceRoll === true; // 强骰只给隔离实例：缺省、生产一律关
  bindSource(source);
  const sessions = new Map(), jobs = new Map();
  // 按存档顺序处理：下一手（或换幕）先等上一段正文写完，裁判与执笔才能共用同一份本幕上文；等不到就明确降级（照常往下走，上文缺的那段由结算条目承接）
  const tails = new Map(), STORY_WAIT_MS = Number(deps.storyWaitMs) || 20000;
  const waitStory = async (S) => {
    const p = tails.get(S.id);
    if (!p) return true;
    let timer; const ok = await Promise.race([p.then(() => true), new Promise(r => { timer = setTimeout(() => r(false), STORY_WAIT_MS); })]); clearTimeout(timer);
    return ok;
  };
  // 存档：每一步都在副本（draft）上算，原子写盘成功后才把副本换进内存（commit）；写不成就返回 false，内存里仍是上一份已落盘的档，调用方回 SAVE_FAILED。
  // 「正在处理」是进程内状态，单独记，不进存档。读不到、校验不过、场次不在范围表里的一律当作没有这个档
  // 只在收全请求体后按档占用。锁跟着服务端事务走，客户端断线不提前释放。
  // 写冲突不排队重放玩家意图，读请求等到写入（包括失败回滚）结束再取最新快照。
  const writes = new Map();
  async function write(req, res, handle) {
    const b = await body(req), S = b && load(b.save);
    if (!S) return sendJson(res, 400, { ok: false, code: "BAD_SAVE", message: "没有这个存档" });
    if (writes.has(S.id)) return sendJson(res, 200, { ok: false, code: "BUSY", message: "上一步还在处理" });
    let release;
    writes.set(S.id, new Promise(done => { release = done; }));
    try {
      if (S.pending && handle !== handleResolve) {
        return sendJson(res, 200, { ok: false, code: "PENDING_CARD", message: "请先处理上一张判定卡", view: viewFor(S, SCENES[S.scene]) });
      }
      await handle(b, S, res);
    } finally {
      writes.delete(S.id);
      release();
    }
  }
  const draft = (S) => structuredClone(S);
  const commit = (W) => { try { store.save(W); } catch (e) { log(`v7 save FAIL ${(e && e.code) || "ERR"}`); return false; } sessions.set(W.id, W); return true; };
  const saveFailed = (res) => sendJson(res, 200, { ok: false, code: "SAVE_FAILED", message: "存档没有写成，这一步没有生效，请再试一次。" });
  const load = (id) => {
    if (!store.validId(id)) return null;
    if (sessions.has(id)) return sessions.get(id);
    const S = store.load(id);
    if (!S || !SCENES[S.scene] || !SCENES[S.scene].stages[S.stage]) return null;
    delete S.busy;
    // 别的发布版本留下的待确认卡不跨版本结算：读档时就作废（每次读档都同样处理），玩家照眼下的规则重新行动、重新预检
    if (S.pending && S.pending.release !== RELEASE) { const A = S.pending.plan && S.actions && S.actions[S.pending.plan.actionId]; if (A) A.status = "stale"; if (S.pending.plan && S.pending.plan.input) S.restore = S.pending.plan.input; S.pending = null; } // 原话留着供重提
    sessions.set(id, S); return S;
  };
  // 待确认卡上的约束判断，结算前照眼下的账本重算一遍：约束不在了、松紧变了、或「已警告过」的前提不成立，这张卡就不能照旧结算
  const consStill = (S, sc, plan) => { const cz = plan.cons; if (!cz) return true; const x = consNow(S, sc).find(y => y.id === cz.id); return !!x && x.boundary === cz.boundary && (cz.mode !== "be" || (!!x.p.breach && x.st.warned === true)); };
  const audit = (rec) => { try { store.audit(rec); } catch (e) { log(`v7 audit FAIL ${e.message}`); } };
  const baseRec = (S, sc) => ({ save: S.id, scene: sc.id, sceneTag: sc.tag, stage: S.stage, turn: S.turn + 1 });

  // 裁判：一次调用出整份 JSON。答复先过原始协议校验（checkJudge：在宽松清洗与写缓存之前），不合格、坏 JSON、超时、无响应都由后台自动重试：
  //   · 玩家原话、选定对象、局面快照都不变；每次重试在请求末尾附一条纠错说明（第几次、上次的故障类别、违反了协议的哪几项），所以与上一次请求不同；
  //   · 实际外发次数统一计入 tuning.json 的 judge.retryBudget（含云端自动降级到本机的那一次）；玩家选的云端同路重试仍不合格，换本机再试；本机失败也不提前退出；
  //   · 预算耗尽才报系统错误（不耗回合、不动骰、不跑执笔，原话由前端保留），绝不要求玩家改写，也不当成乱码。
  // 缓存键＝账本版本＋输入摘要＋对象＋协议版本＋发布摘要：协议或发布一变，旧票不会被当成新票执行。故障与不确定的读法不进缓存（由调用方决定写不写）
  const unreadable = new Map();
  const judgeFails = new Map(); // 同一局面同一原话的连续失败次数（跨原样重提累计，成功后归零）：只进审计
  // build(J)＝照这份判词建案（纯函数，见 handleAct）：建案阶段才查得出的毛病（对不上原话、账本、站位，或强制性绑不到动作）同样算裁判没按约定作答，
  // 与原始协议不合格共用同一份重试预算、同一条纠错说明；缓存里的旧票也照眼下的校验重过一遍，过不了就当没有这张票
  async function askJudge(S, sc, input, want, cx, target, side, build) {
    const p = judgePrompt(S, sc, input, cx, side), read = readInput(input);
    const info = { actionId: randomUUID(), requested: want, used: null, model: null, degraded: null, attempts: [], promptChars: p.chars, promptTokensEst: estTokens(p.chars), promptTokens: null, outbound: 0, ms: 0, cached: false, raw: null, fault: null, failStreak: 0 };
    const key = `${S.ver}|${createHash("sha1").update(input).digest("hex")}|${target}|p${JUDGE_PROTO}|${RELEASE}`;
    const vet = (obj) => { const bad = checkJudge(obj, p.need, read); if (bad.length) return { bad }; const J = normJudge(obj), all = build(J); return all.fault ? { bad: [all.fault] } : { J, all }; };
    const retryKey = S.id;
    if (unreadable.get(retryKey)?.key !== key) unreadable.delete(retryKey);
    if (unreadable.has(retryKey)) p.messages.push({ role:"user", content:`按原文再判一次。第 ${unreadable.get(retryKey).count} 次重提，重新核对所有片段。` });
    const hit = !deps.disableJudgeCache && !unreadable.has(retryKey) && S.judgeCache[key], kept = hit ? vet(hit.parsed) : null;
    if (kept && !kept.bad && kept.J.understanding === "readable" && kept.all.list.length === 1 && !kept.all.list[0].plan.unstable) { info.cached = true; info.used = hit.used; info.raw = hit.raw; return { J: kept.J, all: kept.all, parsed: hit.parsed, info, cache: null }; }
    const t0 = Date.now();
    let provider = want, parsed = null, got = null, fault = null, same = 0;
    while (!parsed && info.attempts.length < TUNE.judge.retryBudget) {
      const n = info.attempts.length + 1;
      const messages = fault ? [...p.messages, { role: "user", content: retryNote(n, fault) }] : p.messages;
      let r;
      const remaining = TUNE.judge.retryBudget - info.attempts.length;
      const requestHash = createHash("sha256").update(JSON.stringify(messages)).digest("hex");
      try {
        r = await callJudge({ provider, messages, schema: p.schema, numPredict: TUNE.judge.numPredict, remaining, actionId: info.actionId, retryNote: (i,f) => retryNote(n+i-1,f) });
      } catch {
        r = { provider, attempts: [{ provider, errorClass: "NO_RESPONSE" }], outbound: 1 };
      }
      if (!Array.isArray(r?.attempts)) r = { provider, attempts: [{ provider, errorClass:"NO_RESPONSE" }], outbound:1 };
      for (const a of r.attempts) a.requestHash ||= requestHash;
      // 仅隔离验证注入，按实际线路保留首答与重判，线上审计仍只写摘要。
      if (deps.onJudgeAttempt) r.attempts.forEach((a,i) => deps.onJudgeAttempt({
        actionId:info.actionId, attempt:n+i, ...a, raw:i === r.attempts.length-1 ? r.content || null : null
      }));
      info.outbound += r.outbound; info.attempts.push(...r.attempts);
      if (!r.attempts.length) info.attempts.push({ provider: r.provider, model: r.model, httpStatus: null, errorClass: "NOT_SENT", ms: 0 }); // 没发出去的也占一次预算：不让循环空转
      if (r.degraded) { info.degraded = r.degraded; provider = "local"; }
      info.used = r.provider; info.model = r.model; info.raw = r.content || null; info.promptTokens = r.promptTokens || info.promptTokens;
      const last = info.attempts[info.attempts.length - 1];
      if (!r.ok) fault = { cls: last.errorClass || "NO_RESPONSE", paths: [] };
      else {
        const obj = parseModelJson(r.content), v = obj && typeof obj === "object" ? vet(obj) : null;
        if (v && !v.bad) { parsed = obj; got = v; break; }
        fault = { cls: v ? "PROTOCOL" : "BAD_JSON", paths: v ? v.bad : [] }; last.errorClass = fault.cls; last.violations = fault.paths.length;
      }
      if (provider === "minimax" && ++same >= TUNE.judge.sameRouteAttempts) { info.degraded = { from: "minimax", errorClass: fault.cls, httpStatus: 200 }; provider = "local"; } // 同路重试仍失败：换本机再试
    }
    if (got?.J.understanding === "unintelligible") unreadable.set(retryKey,{key, count:(unreadable.get(retryKey)?.count || 0)+1});
    else if (parsed) unreadable.delete(retryKey);
    info.ms = Date.now() - t0;
    if (parsed) judgeFails.delete(S.id);
    else { const f = judgeFails.get(S.id); info.failStreak = f && f.key === key ? f.n + 1 : 1; judgeFails.set(S.id, { key, n: info.failStreak }); info.fault = fault; }
    return { J: got ? got.J : null, all: got ? got.all : null, parsed, info, cache: parsed && !deps.disableJudgeCache ? { key, entry: { parsed, raw: info.raw, used: info.used } } : null }; // 缓存条目交给调用方写进副本，随这一步一起落盘
  }

  // 作家：只收演出单。流式；失败退回结算条目直出。作家正文不进账本，只留一小段给下回合解指代。
  function startNarration(S, sc, actionId, plan, result, rollLabel, rec, tTurn, cx) {
    const p = writerPrompt(S, sc, plan, result, rollLabel, cx), sid = S.id;
    S.feed.push({ protocol:JUDGE_PROTO, t: "story", actionId, stage: S.stage, text: "" });
    return () => { // 调用方在存档写成之后才调它：没落盘的回合不启动执笔
    let release; tails.set(sid, new Promise(r => { release = r; }));
    const job = { chunks: [], done: false, text: "", subs: new Set(), firstMs: null, totalMs: null, ok: false };
    jobs.set(`${sid}:${actionId}`, job);
    const t0 = Date.now();
    const fin = (ok, err) => {
      job.ok = ok; job.totalMs = Date.now() - t0;
      // 执笔偶尔把【紧接上文】整句照抄回来：与本幕此前正文逐字相同的整句剔掉（纯字符串比对，不多调模型）
      if (ok && cx && cx.stories.length) {
        const sents = job.text.match(/[^。！？]*[。！？]+[」』]?|[^。！？]+$/g) || [];
        const keep = sents.filter(x => { const t = x.trim(); return !(bareText(t).length >= 10 && cx.stories.some(p => p.includes(t))); });
        if (keep.length < sents.length) { job.text = keep.join(""); rec.errors.push("writer:ECHO_trim"); }
      }
      if (!ok || job.text.trim().length < 12) { job.text = result.lines.join("") || "（这一段正文没能写出来；账面以结算条目为准。）"; job.fallback = true; }
      job.text = stripThink(job.text).trim().replace(/[“"]([^“”"]*)[”"]/g, "「$1」").replace(/‘([^‘’]*)’/g, "『$1』").replace(/\n{2,}/g, "\n"); job.done = true;
      // 迟到的正文只补它自己那一条（带幕次与 actionId）；兜底占位打上标记，不当真实正文喂回下一回合。不再有全局的「上一段正文」可被旧任务倒灌
      const cur = sessions.get(sid), W = cur ? draft(cur) : null, it = W ? W.feed.find(f => f.t === "story" && f.actionId === actionId) : null;
      if (it) { it.text = job.text; if (job.fallback) it.fallback = true; commit(W); } // 正文补进眼下这份档的副本，写成了才换进内存
      release();
      for (const s of job.subs) s({ done: true, text: job.text, fallback: !!job.fallback, firstMs: job.firstMs, totalMs: job.totalMs });
      rec.writer = { model: writerModel, promptChars: p.chars, promptTokensEst: estTokens(p.chars), promptTokens: job.promptTokens || null, firstMs: job.firstMs, totalMs: job.totalMs, outChars: job.text.length, ok, fallback: !!job.fallback, error: err || null };
      rec.timing.writerMs = job.totalMs; rec.timing.totalActiveMs = (rec.timing.judgeMs || 0) + (rec.timing.settleMs || 0) + job.totalMs; rec.timing.wallMs = Date.now() - tTurn;
      if (err) rec.errors.push(`writer:${err}`);
      audit(rec);
      setTimeout(() => jobs.delete(`${sid}:${actionId}`), 10 * 60 * 1000).unref(); // 清理定时器不拦着进程退出
    };
    // 本地模型偶尔把分析过程写进正文：开头先攒 16 个字看一眼，不像正文就掐掉重来一次，再不行走兜底
    const BAD = /^\s*(#|\*\*|【|思考|分析|让我|用户|好的|以下|首先|根据|[A-Za-z])/;
    const DRIFT = /[A-Za-z]{4,}|\*\*|\n\s*(#|[-*]\s|\d+\.)/; // 正文写到一半跑去做分析：就地截断
    const attempt = (n) => {
      let head = "", live = false, killed = false, cut = false;
      const ac = new AbortController();
      const emit = (t) => { if (job.firstMs == null) job.firstMs = Date.now() - t0; job.text += t; job.chunks.push(t); for (const s of job.subs) s({ t }); };
      return writerStream({ model: writerModel, messages: p.messages, numPredict: 4096, temperature: 0.85 - 0.25 * n, signal: ac.signal, onChunk: (t) => {
        if (killed || cut) return;
        if (!live) {
          head += t;
          if (head.length < 16) return;
          if (BAD.test(head) || leakHead(head)) { killed = true; ac.abort(); return; }
          live = true; t = head;
        }
        const m = DRIFT.exec(job.text + t);
        if (m) { // 写到一半跑偏：截到最后一个整句；剩得太短就当作没写成，重来一次
          cut = true; const whole = (job.text + t).slice(0, m.index), end = Math.max(whole.lastIndexOf("。"), whole.lastIndexOf("！"), whole.lastIndexOf("？"), whole.lastIndexOf("」"));
          const kept = end >= 0 ? whole.slice(0, end + 1) : "";
          job.text = kept; job.chunks = kept ? [kept] : []; for (const s of job.subs) { s({ reset: true }); if (kept) s({ t: kept }); }
          rec.errors.push("writer:DRIFT_cut"); ac.abort(); return;
        }
        emit(t);
      } }).then((r) => {
        if (!live && head && !BAD.test(head) && !leakHead(head)) emit(head);
        job.promptTokens = r.promptTokens;
        if (r.doneReason === "length") { // 4096 只是防复读死循环的保险丝；真烧到了，不把半句留给玩家：裁到最后一个整句
          const end = Math.max(job.text.lastIndexOf("。"), job.text.lastIndexOf("！"), job.text.lastIndexOf("？"), job.text.lastIndexOf("」"));
          if (end >= 0 && end + 1 < job.text.length) { const kept = job.text.slice(0, end + 1); job.text = kept; job.chunks = [kept]; for (const s of job.subs) { s({ reset: true }); s({ t: kept }); } }
          rec.errors.push("writer:LENGTH_trim");
        }
      }, (e) => { if (cut && job.text.length >= (n === 0 ? 100 : 40)) return; throw killed || cut ? Object.assign(new Error("META_OUTPUT"), { code: "META_OUTPUT" }) : e; });
    };
    // 清洗闸（vetStory）：写完先过一遍。命中指令泄漏／元分析／认不出的英文词／半句收尾／过短 → 自动重写一次；
    // 重写仍不合格：两次里清洗后还能用的那份给玩家（指令句、分析句、半句都已剔掉）；都不能用就留空，由 fin 按结算条目兜底。回合照常结束，不报错。
    const setText = (t) => { job.text = t; job.chunks = t ? [t] : []; for (const s of job.subs) { s({ reset: true }); if (t) s({ t }); } };
    const write = async () => {
      let spare = "", why = "";
      for (let n = 0; n < 2; n++) {
        if (n) { rec.errors.push(`writer:${why}_retry`); setText(""); }
        try { await attempt(n); if (!n && !job.text.trim()) throw Object.assign(new Error("META_OUTPUT"), { code: "META_OUTPUT" }); }
        catch (e) { if (e.code !== "META_OUTPUT") throw e; if (!n) { why = "META_OUTPUT"; continue; } if (spare) break; throw e; }
        const v = vetStory(job.text);
        for (const f of v.fixes) rec.errors.push(`writer:${f}`);
        if (v.ok) { if (v.text !== job.text) setText(v.text); return; }
        rec.errors.push(`writer:GATE_${v.issues.join("+")}`); why = `GATE_${v.issues[0]}`;
        // 唯一的毛病是模型自己停在了半句（不是保险丝烧断）：这份原样留作备用，不替它裁（单测 19.7 的既有口径：done_reason 为 stop 时不动正文）
        if (v.issues.length === 1 && v.issues[0] === "TRUNCATED") spare = job.text; else if (v.usable) spare = v.text;
      }
      rec.errors.push(spare ? "writer:GATE_salvage" : "writer:GATE_fallback"); setText(spare);
    };
    write().then(() => fin(true), (e) => fin(false, e.code || e.message));
    };
  }

  // 公开场目录：后幕只给幕次，不给后幕标题
  const publicScene = (sc) => ({ id: sc.id, presets: sc.presets, tag: sc.tag, tagLabel: sc.tag === "real" ? "真实拍" : "连续因果补测桩", title: sc.title, source: sc.source, place: sc.place, setup: sc.setup, note: "", npcName: sc.npcName, stages: sc.stages.map((s, i) => (i === 0 ? s.title : `第${i + 1}幕`)), examples: sc.examples });
  const body = async (req) => { try { const b = JSON.parse(await readBody(req)); return b && typeof b === "object" ? b : null; } catch { return null; } };

  // 落账并回包：骰果与结算条目由纯代码即时给出；作家随后流式。S 是副本：写盘成功才换进内存、启动执笔、回成功
  function settle(S, sc, plan, choice, rec, tTurn, res, judgeInfo, forceRoll = null, cx = null) {
    cx = cx && cx.stage === S.stage ? cx : stageCtx(S, sc); // 结算之前固定的本幕上下文：裁判读的是它，执笔也用它 // forceRoll：测试用强制骰果，"crit_success" / "crit_fail" / "success" / "fail"
    const before = core(S), t0 = Date.now();
    let roll = null, tier = null, rollLabel = "";
    if (plan.route === "check") {
      const d = computeDC(S, sc, plan, choice);
      const clampFace = (n) => Math.max(2, Math.min(19, n));
      const face = forceRoll === "crit_success" ? 20 : forceRoll === "crit_fail" ? 1 : forceRoll === "success" ? clampFace(d.dc - d.mod) : forceRoll === "fail" ? clampFace(d.dc - d.mod - 1) : nextFace(S);
      const forcedTier = forceRoll === "crit_fail" || forceRoll === "success" || forceRoll === "fail" ? forceRoll : null; // 测试用：这三档直接落到指定档（自然 1 过线时只降一档，「必大失败」要直接落到最差档）
      tier = forcedTier || tierOf(face, d.mod, d.dc);
      const pubTier = forcedTier || tierOf(face, d.mod, d.publicDc);
      rollLabel = TIER_LABEL[tier];
      roll = { face, mod: d.mod, total: face + d.mod, dc: d.publicDc, stat: d.stat, tier, label: rollLabel, unseen: pubTier !== tier ? "对方另有你看不见的顾虑或隐情，结果与明面难度有出入。" : "" };
      rec.roll = { ...roll, trueDc: d.dc, parts: d.parts, ...(forceRoll ? { forced: forceRoll } : {}) };
    }
    const result = commitAction(S, sc, plan, choice, tier);
    S.levLock[plan.sig] = plan.stake.leverage;
    const pub = { kind: "result", receipts: result.receipts, actionId: plan.actionId, roll, lines: result.lines, notes: result.notes, tips: result.tips, publicText: plan.hiddenIntent ? plan.publicText : "" };
    S.actions[plan.actionId] = { status: "resolved", result: pub };
    S.pending = null; S.revises = 0;
    S.feed.push({ protocol:JUDGE_PROTO, t: "result", actionId: plan.actionId, roll, lines: result.lines, notes: result.notes, ...(result.tips.length ? { tips: result.tips } : {}) });
    rec.choice = { choice: plan.route === "check" ? (plan.auto ? "auto-roll" : "roll") : "confirm", confirms: choice.confirms };
    rec.diff = ledgerDiff(before, core(S)); rec.ledgerVerAfter = S.ver;
    for (const r of result.rec) if (!rec.reconcile.some(x => x.item === r.item && x.reason === r.reason)) rec.reconcile.push(r);
    rec.result = { lines: result.lines, notes: result.notes, tips: result.tips, tracks: result.gained };
    rec.timing.settleMs = Date.now() - t0;
    const narrate = startNarration(S, sc, plan.actionId, plan, result, rollLabel, rec, tTurn, cx);
    if (!commit(S)) return saveFailed(res);
    narrate();
    sendJson(res, 200, { ok: true, ...pub, expr: normExpr(S.expr), judge: judgeInfo, view: viewFor(S, sc) });
  }

  const pubJudge = (info) => ({ requested: info.requested, used: info.used, degraded: info.degraded ? { from: info.degraded.from, reason: info.degraded.errorClass, httpStatus: info.degraded.httpStatus || null } : null, ms: info.ms, cached: info.cached });

  // 一手里几种读法各自的方案：确认时照存下的判词与眼下的账本重建一遍，用这把钥匙比对卡上预告过的东西有没有变
  const planKey = (S, sc, plan) => JSON.stringify([{ ...cardFor(S, sc, plan), actionId: "" }, plan.step, plan.engaged, plan.force, plan.cons, plan.attempt || null]);
  // 这一手的主判与代价（玩家收回出示／交付之后拿它比对：变了就得先刷新预告，不能照旧卡动骰）
  const gist = (plan) => JSON.stringify([plan.route, plan.fate, plan.stake.kind, plan.stake.tier, plan.stake.stat, plan.dc.dc, plan.dc.publicDc, plan.step, plan.engaged, plan.effects, plan.great, plan.costs, plan.hpRisk]);
  const youLine = (plan) => (plan.side ? `对${plan.side.name}：${plan.input}` : plan.input);

  async function handleAct(b, S0, res) {
    let S = S0; // 裁判答复之前只读；之后换成副本
    // 退回只有两种在这里判：超长（先核原文长度，不截短后结算）、空输入（去掉空白、零宽字符与空引号后没有内容；沉默的省略号、拟声都算内容）。
    // 原话一个字不动地往下传（不折叠空白、不去首尾）：出处定位、缓存摘要、撤回与作废后的还原都按原文
    const sc = SCENES[S.scene], input = String(b.text == null ? "" : b.text), INPUT_MAX = TUNE.inputMax;
    if (b.protocol != null && b.protocol !== JUDGE_PROTO) return sendJson(res,200,{ok:false, code:"STALE_PROTOCOL", text:input, message:"读法协议已更新，请刷新后重提原文。"});
    if (input.length > INPUT_MAX) return sendJson(res, 200, { ok: false, code: "INPUT_TOO_LONG", message: `一次最多输入 ${INPUT_MAX} 字，请缩短后再发送`, max: INPUT_MAX, length: input.length });
    if (readInput(input).empty) return sendJson(res, 400, { ok: false, code: "EMPTY_INPUT", message: "请写下要说的话或要做的事" });
    if (S.ended) return sendJson(res, 200, { ok: false, code: "GAME_OVER", message: "这一局已经终了，请重开这一场。", view: viewFor(S, sc) });
    if (S.stageDone && S.world && !stageOf(S, sc).social) return sendJson(res, 200, { ok: false, code: "STAGE_OVER", message: "这一幕已经收场，请推进到下一幕或重开。" });
    const tTurn = Date.now();
    try {
      const waited = await waitStory(S);
      S = sessions.get(S.id); // 上一段正文可能刚补进来
      const cx = stageCtx(S, sc), ver0 = S.ver, stage0 = S.stage;
      // 取最新副本。从这里到写盘之间没有等待点，别的请求插不进来
      const begin = () => { S = draft(sessions.get(S.id)); };
      // 冲着在场的副对象：同样过裁判、同样核引号与出处，只是整手只作叙述（见 buildPlan 的 side 分支）
      const side = b.target != null && b.target !== sc.npc ? sideOf(S, sc, String(b.target)) : null;
      const opts = { target: side?.id || (b.target === sc.npc ? sc.npc : null), alwaysCard: b.alwaysCard !== false, ...(side ? { side } : {}) };
      const want = b.judge === "minimax" ? "minimax" : "local";
      const { J, parsed, info, cache } = await askJudge(S, sc, input, want, cx, opts.target || "", side, (j) => planAll(draft(S), sc, input, j, opts));
      begin();
      if (S.ver !== ver0 || S.stage !== stage0) return sendJson(res, 200, { ok: false, code: "STALE", message: "局面已经变了，请照眼下的场面重新行动。", view: viewFor(S, sc) });
      const rec = { ...baseRec(S, sc), actionId: info.actionId, ledgerVer: S.ver, judge: { inputHash: createHash("sha256").update(input).digest("hex"), requested: info.requested, used: info.used, model: info.model, degraded: info.degraded, cached: info.cached, attempts: info.attempts, outbound: info.outbound, promptChars: info.promptChars, promptTokensEst: info.promptTokensEst, promptTokens: info.promptTokens, ms: info.ms, failStreak: info.failStreak }, input, ...(side ? { target: side.id } : {}), judgeRaw: info.raw, judgeParsed: parsed, reconcile: [], card: null, choice: null, roll: null, diff: [], writer: null, timing: { judgeMs: info.ms }, errors: waited ? [] : ["prev-story:WAIT_TIMEOUT"] };
      if (info.degraded) rec.errors.push(`judge-degraded:${info.degraded.errorClass}`);
      // 裁判故障：后台重试已经用尽。报系统错误——不耗回合、不动骰、不跑对方的行动与执笔，原话由前端保留；不让玩家改写，也不说成读不懂
      const failed = (why) => { rec.errors.push(`judge:${why}`); rec.choice = { choice: "none" }; rec.timing.wallMs = Date.now() - tTurn; audit(rec); return sendJson(res, 200, { ok: false, code: "JUDGE_FAILED", message: "系统暂时没能完成判定，原文已保留，本次未耗回合。可以原样再发一次。", text: input, judge: pubJudge(info) }); };
      if (!J) return failed(info.fault ? info.fault.cls : "DOWN");
      if (TUNE.judge.rejectUnintelligible && J.understanding === "unintelligible" && !J.acts.length && !J.hidden && !J.public && J.ask === "none" && !J.touch.length && !J.effects.length && !J.great.length && !J.tracks.length && !J.impacts?.length && J.stake.kind === "none" && J.block === "none" && J.route === "talk" && !J.breach && !readInput(input).broken.length && !readInput(input).segs.some(s => s.quoted)) {
        rec.choice = { choice:"unintelligible" }; audit(rec);
        return sendJson(res,200,{ ok:false, code:"UNINTELLIGIBLE", text:input, message:"这次没读懂整句，原文已保留。", judge:pubJudge(info) });
      }
      const all = planAll(S, sc, input, J, opts); // 在眼下这份副本上建案（与裁判阶段核过的是同一份账本版本）
      if (all.fault) return failed("PROTOCOL");
      const plan = all.list[0].plan, multi = all.list.length > 1;
      for (const v of all.list) v.plan.actionId = info.actionId; // 同一手的几种读法共用一个行动标识：选哪种都只结一次
      if (cache && !multi && !plan.unstable && J.understanding === "readable" && J.force !== "unsure") S.judgeCache[cache.key] = cache.entry; // 只缓存协议合格、建案通过、读法稳定的判词
      delete S.restore;
      rec.actionId = plan.actionId; rec.reconcile = plan.rec;
      // 出卡条件：读法要玩家选｜要掷骰（判定卡默认开）｜有必选或可选的确认项｜免骰但回合以外有确定代价。
      // 读法明确、没有额外代价的办不到与未遂直接进剧情。这张卡由服务端决定，旧客户端关不掉也跳不过
      const needCard = multi || plan.explain.length > 0 || plan.confirms.length > 0 || (plan.route === "check" && !plan.auto) || plan.costs.length > 0;
      if (needCard) {
        const card = multi ? { ...cardFor(S, sc, plan), readings: all.list.map(v => ({ id: v.id, label: v.label, card: cardFor(S, sc, v.plan) })) } : cardFor(S, sc, plan);
        // 掷骰前什么都不落：玩家原话等确认后才进记录
        rec.card = card; rec.timing.cardMs = Date.now() - tTurn;
        // 记下出卡时的发布版本（换了版本这张卡不能直接结算）、判词与建案选项（确认时照眼下的账本重建一遍，对不上就作废）
        S.pending = { plan, ...(multi ? { variants: Object.fromEntries(all.list.map(v => [v.id, v.plan])) } : {}), card, rec, tTurn, judge: pubJudge(info), cx, release: RELEASE, J, opts: { target: opts.target, alwaysCard: opts.alwaysCard, side: side ? side.id : null } };
        S.actions[plan.actionId] = { status: "pending" };
        if (!commit(S)) return saveFailed(res);
        return sendJson(res, 200, { ok: true, kind: "card", card, text: input, judge: pubJudge(info), view: viewFor(S, sc) });
      }
      rec.card = plan.route === "check" ? cardFor(S, sc, plan) : null; rec.timing.cardMs = Date.now() - tTurn;
      S.feed.push({ t: "you", text: youLine(plan) });
      settle(S, sc, plan, { confirms: {} }, rec, tTurn, res, pubJudge(info), null, cx);
    } catch (e) {
      log(`v7 act ERROR ${e && e.stack}`);
      audit({ ...baseRec(S, sc), input, errors: [`server:${e && e.message}`] });
      sendJson(res, 200, { ok: false, code: "SERVER_ERROR", message: "服务端结算出错，已记入审计日志。" });
    }
  }

  async function handleResolve(b, S0, res) {
    // 强骰是测试权限：没有授权的实例在任何落账之前就拒绝，不看卡的状态
    if (b.forceRoll != null && !allowForceRoll) return sendJson(res, 403, { ok: false, code: "FORCE_ROLL_FORBIDDEN", message: "这个实例不允许指定骰果" });
    const sc = SCENES[S0.scene], id = String(b.actionId || ""), A0 = S0.actions[id];
    if (!A0) return sendJson(res, 200, { ok: false, code: "NO_ACTION", message: "没有这张判定卡" });
    if (A0.status === "resolved") return sendJson(res, 200, { ok: true, ...A0.result, replay: true, view: viewFor(S0, sc) }); // 幂等：只回放，不重掷
    // 刷新过的卡换了行动标识：旧标识的请求（含原样重发）一律不落账，只把眼下那张新卡再交回去，回合与骰游标不动
    if (A0.status === "superseded" && S0.pending && S0.pending.plan.actionId === A0.by) return sendJson(res, 200, { ok: true, kind: "card", refreshed: true, replay: true, card: S0.pending.card, text: S0.pending.plan.input, message: "这一手的判定与代价已经变了：请照新的预告再确认一次。", view: viewFor(S0, sc) });
    if (A0.status !== "pending" || !S0.pending || S0.pending.plan.actionId !== id) return sendJson(res, 200, { ok: true, kind: A0.status, replay: true, view: viewFor(S0, sc) });
    const S = draft(S0), A = S.actions[id], { rec, tTurn, judge, cx, variants } = S.pending;
    // 读法卡：照此进行时必须带上选定的读法（卡上列出的那几种之一），照那一份方案结算
    const picked = variants && typeof b.reading === "string" && Object.hasOwn(variants, b.reading) ? variants[b.reading] : null, old = picked || S.pending.plan;
    const stale = () => {
      A.status = "stale"; S.pending = null; S.restore = old.input;
      if (!commit(S)) return saveFailed(res);
      return sendJson(res, 200, { ok: false, code: "STALE", message: "局面已经变了，这张卡作废，请重新行动。", view: viewFor(S, sc) });
    };
    // 旧卡不照旧结算：账本版本、发布版本、约束状态任何一样对不上，这张卡作废，玩家重新行动（重新预检）；原话留着供重提
    if (old.ver !== S.ver || S.pending.release !== RELEASE || !consStill(S, sc, old)) return stale();
    if (b.choice === "hint" && old.interface && (!variants || picked)) {
      A.status = "hint"; S.pending = null;
      rec.choice = { choice:"hint" };
      if (!commit(S)) return saveFailed(res);
      audit(rec);
      return sendJson(res,200,{ ok:true, kind:"hint", message:"可在人物面板查看已公开的信息，存档请使用界面入口。本次未耗回合。", view:viewFor(S,sc) });
    }
    // 选择必须是卡上有的那几种；认不出来的不落账，卡留着
    if (!["roll", "confirm", "revise", "abandon"].includes(b.choice)) return sendJson(res, 200, { ok: false, code: "BAD_CHOICE", message: "没有这个选择，判定卡还在，请重新选择。", view: viewFor(S0, sc) });
    const given = b.confirms && typeof b.confirms === "object" ? b.confirms : {}, going = b.choice === "roll" || b.choice === "confirm";
    if (going && variants && !picked) return sendJson(res, 200, { ok: false, code: "READING_REQUIRED", message: "请先在卡上选定一种读法，判定卡还在。", view: viewFor(S0, sc) });
    // 动骰之前照眼下的账本把这一手重建一遍（站位、通路、约束、补步、各档代价都重算）：与卡上预告过的有任何出入，这张卡作废、原话还原，不照旧预告结算
    let plan = old;
    if (going) {
      const P = S.pending, side = P.opts && P.opts.side ? sideOf(S, sc, P.opts.side) : null;
      if (!P.J || !P.opts || (P.opts.side && !side)) return stale();
      // rid＝这张卡结的是哪一种读法（刷新过的卡沿用当初选定的那一种）；withheld＝此前已经表示不拿出来的出示／交付
      const base = { target: P.opts.target, alwaysCard: P.opts.alwaysCard, ...(side ? { side } : {}) }, rid = variants ? b.reading : P.opts.reading;
      const rebuild = (withheld) => { const all = planAll(S, sc, old.input, P.J, { ...base, withheld }); const v = all.fault ? null : rid != null ? all.list.find(x => x.id === rid) : all.list.length === 1 ? all.list[0] : null; if (v) v.plan.actionId = id; return v ? v.plan : null; };
      const held = P.opts.withheld || [], now = rebuild(held);
      if (!now) return stale();
      if (planKey(S, sc, now) !== planKey(S, sc, old)) return stale();
      plan = now;
      // 先应用玩家的取舍，再验来源：这一回没同意出示或交付的那几条当作没有发生，照此重建。主判或代价因此变了的，换成新的预告让他再看一眼，这一步不动骰、不落账
      const off = plan.confirms.filter(c => c.optional && (c.kind === "show" || c.kind === "give") && given[c.id] === false).map(c => c.id);
      if (off.length) {
        const cut = rebuild([...held, ...off]);
        if (!cut) return stale();
        if (gist(cut) !== gist(plan)) {
          // 新卡换新的行动标识：针对旧卡发出的确认认不到新卡头上，只有照新卡再确认才结算
          cut.actionId = randomUUID(); A.status = "superseded"; A.by = cut.actionId; S.actions[cut.actionId] = { status: "pending" }; rec.actionId = cut.actionId;
          const card = cardFor(S, sc, cut);
          S.pending = { ...P, plan: cut, card, opts: { ...P.opts, withheld: [...held, ...off], ...(rid != null ? { reading: rid } : {}) } };
          delete S.pending.variants;
          rec.card = card; rec.reconcile = cut.rec;
          if (!commit(S)) return saveFailed(res);
          return sendJson(res, 200, { ok: true, kind: "card", refreshed: true, card, text: cut.input, message: "你没有把东西拿出来，这一手的判定与代价随之变了：请照新的预告再确认一次。", view: viewFor(S, sc) });
        }
        plan = cut;
      }
      // 带新式预告（代价上限、补步、四档气血、未遂与终局的定性）的卡：必须原样带回卡上的回执记号。旧版界面不显示这些内容、也带不回记号——不让它替玩家确认没看见的风险
      const shown = variants ? P.card.readings.find(x => x.id === b.reading).card : P.card;
      if (shown.ack && b.ack !== shown.ack) return sendJson(res, 200, { ok: false, code: "CLIENT_OUTDATED", message: "这张判定卡带有当前界面没有显示的代价说明：请刷新页面后再确认，判定卡还在。", view: viewFor(S0, sc) });
    }
    // 必选项（成交、关系跃迁、反噬结局）要玩家明确表态：true 才往下走，false 是放弃；没给或不是布尔值，卡留着、不落账、不触发结局
    if (going && plan.confirms.some(c => !c.optional && typeof given[c.id] !== "boolean")) return sendJson(res, 200, { ok: false, code: "CONFIRM_REQUIRED", message: "这一步要你明确确认之后才会落账，判定卡还在。", view: viewFor(S0, sc) });
    const confirms = Object.fromEntries(plan.confirms.map(c => [c.id, c.optional ? given[c.id] !== false : given[c.id] === true]));
    const declined = plan.confirms.some(c => !c.optional && !confirms[c.id]);
    if (!going || declined) {
      const choice = b.choice === "revise" ? "revise" : "abandon";
      A.status = choice === "revise" ? "revised" : "abandoned"; S.pending = null;
      if (choice === "revise") S.revises += 1;
      if (!commit(S)) return saveFailed(res);
      rec.choice = { choice, confirms }; rec.timing.wallMs = Date.now() - tTurn; audit(rec);
      return sendJson(res, 200, { ok: true, kind: A.status, text: plan.input, view: viewFor(S, sc) }); // 撤回与改口都不写事实；原话交还前端放回输入框
    }
    if (picked) rec.reading = b.reading;
    S.feed.push({ t: "you", text: youLine(plan) });
    settle(S, sc, plan, { confirms }, rec, tTurn, res, judge, allowForceRoll && ["crit_success", "crit_fail", "success", "fail"].includes(b.forceRoll) ? b.forceRoll : null, cx);
  }

  function handleStream(url, req, res) {
    const job = jobs.get(`${url.searchParams.get("save")}:${url.searchParams.get("action")}`);
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-store", Connection: "keep-alive", "X-Accel-Buffering": "no" });
    const send = (o) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (!job) { send({ done: true, text: "", missing: true }); return res.end(); }
    if (job.chunks.length) send({ t: job.chunks.join("") });
    if (job.done) { send({ done: true, text: job.text, fallback: !!job.fallback, firstMs: job.firstMs, totalMs: job.totalMs }); return res.end(); }
    const sub = (o) => { send(o); if (o.done) res.end(); };
    job.subs.add(sub);
    req.on("close", () => job.subs.delete(sub)); // 浏览器断开不影响落账，也不中断作家：重连可续看
  }

  // 公开地图：服务端已按展示投影算好；entries 是给浏览器的最小地点定义（只有公开字段），例外的展示国别与隐藏标记单列，前端只消费这一份
  let mapCache = null;
  const publicMap = () => {
    if (mapCache) return mapCache;
    const m = source.map();
    const entries = m.points.map(p => ({ definition: { id: p.id, name: p.name, type: p.type, description: p.desc, country: p.country, coordinates: { x: p.x, y: p.y } } }));
    return (mapCache = { width: m.width, height: m.height, coordScale: m.coordScale, points: m.points, entries, hideWorldMark: m.hideWorldMark, displayNation: m.displayNation, nationCounts: m.nationCounts, drift: m.drift });
  };

  function handleNotice(b, S0, res) {
    const sc = SCENES[S0.scene];
    if (S0.ended) { sendJson(res, 200, { ok: true, kind: "notice", lines: [], view: viewFor(S0, sc) }); return; }
    const S = draft(S0), r = noticeLook(S, sc, String(b.key || ""), Number(b.n) || 0);
    if (!r.lines.length) { sendJson(res, 200, { ok: true, kind: "notice", lines: [], view: viewFor(S0, sc) }); return; } // 没看出什么：副本丢掉
    if (!commit(S)) return saveFailed(res);
    audit({ ...baseRec(S, sc), kind: "notice", key: String(b.key), tracks: r.gained, publicLines: r.lines, ledgerVer: S.ver });
    sendJson(res, 200, { ok: true, kind: "notice", lines: r.lines, view: viewFor(S, sc) });
  }

  function handleAid(b, S0, res) {
    const sc = SCENES[S0.scene], S = draft(S0);
    const result = chooseAid(S, sc, b.actionId, b.pick);
    if (!result) return sendJson(res, 200, { ok: false, code: "STALE_AID", message: "暗助不可重选，请核对当前局面。", view: viewFor(S0, sc) });
    if (!result.replay) {
      if (!commit(S)) return saveFailed(res);
      audit({ ...baseRec(S, sc), kind: "aid", actionId: b.actionId, aid: S.aid, ledgerVer: S.ver });
    }
    sendJson(res, 200, { ok: true, kind: "aid", ...result, view: viewFor(S, sc) });
  }

  async function handleStage(b, S0, res) {
    const sc = SCENES[S0.scene];
    if (b.expectedStage !== S0.stage) {
      return sendJson(res, 200, { ok: false, code: "STALE_STAGE", message: "请核对当前幕次后再推进", view: viewFor(S0, sc) });
    }
    if (S0.ended) { sendJson(res, 200, { ok: false, code: "GAME_OVER", message: "这一局已经终了，请重开这一场。", view: viewFor(S0, sc) }); return; }
    await waitStory(S0);
    const S = draft(sessions.get(S0.id)), before = core(S);
    const r = nextStage(S, sc);
    if (!r) { sendJson(res, 200, { ok: false, code: "LAST_STAGE", message: "已经是最后一幕" }); return; }
    if (!commit(S)) return saveFailed(res);
    audit({ ...baseRec(S, sc), kind: "stage", ledgerVer: S.ver, stageTitle: sc.stages[S.stage].title, publicLines: r.lines, privateNotes: r.priv, diff: ledgerDiff(before, core(S)) });
    sendJson(res, 200, { ok: true, kind: "stage", lines: r.lines, expr: normExpr(S.expr), view: viewFor(S, sc) });
  }

  const mutations = new Map([
    ["/api/v7/act", handleAct], ["/api/v7/resolve", handleResolve],
    ["/api/v7/aid", handleAid], ["/api/v7/stage", handleStage], ["/api/v7/notice", handleNotice],
  ]);
  const route = async function route(pathname, req, res) {
    if (!pathname.startsWith("/api/v7/")) return false;
    const url = new URL(req.url, "http://localhost");
    if (pathname === "/api/v7/scenes" && req.method === "GET") { sendJson(res, 200, { ok: true, allowForceRoll, release: RELEASE, limits: { inputMax: TUNE.inputMax }, scenes: Object.values(SCENES).map(publicScene), catalog: source.publicCatalog(), version: source.version(), judge: judgeStats() }); return true; }
    if (pathname === "/api/v7/judge-status" && req.method === "GET") { sendJson(res, 200, { ok: true, ...judgeStats() }); return true; }
    if (pathname === "/api/v7/open" && req.method === "POST") {
      const b = await body(req), S = b && typeof b.scene === "string" && Object.hasOwn(SCENES, b.scene) ? newSession(b.scene, b.band) : null; // 只收范围表里的场 id，未知值不建档
      if (!S) { sendJson(res, 400, { ok: false, code: "BAD_SCENE", message: "没有这个场景" }); return true; }
      if (!commit(S)) { saveFailed(res); return true; } // 档没写成就不算建成：不进内存、不回档号
      sendJson(res, 200, { ok: true, save: S.id, view: viewFor(S, SCENES[S.scene]) }); return true;
    }
    if (pathname === "/api/v7/view" && req.method === "GET") {
      const id = url.searchParams.get("save");
      while (writes.has(id)) await writes.get(id);
      const S = load(id);
      sendJson(res, 200, S ? { ok: true, view: viewFor(S, SCENES[S.scene]) } : { ok: false, code: "BAD_SAVE", message: "没有这个存档" }); return true;
    }
    if (pathname === "/api/v7/map" && req.method === "GET") { sendJson(res, 200, { ok: true, release: RELEASE, ...publicMap() }); return true; }
    if (pathname === "/api/v7/version" && req.method === "GET") { sendJson(res, 200, { ok: true, ready: true, release: RELEASE, ...source.version(), allowForceRoll, degraded: deps.degraded ? deps.degraded() : [] }); return true; }
    const handler = mutations.get(pathname);
    if (handler && req.method === "POST") { await write(req, res, handler); return true; }
    if (pathname === "/api/v7/stream" && req.method === "GET") { handleStream(url, req, res); return true; }
    sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "没有这个接口" });
    return true;
  };
  // 结局图授权：只有这一档确实到了这个结局，才认这张图
  route.endingImage = (saveId, rel) => { const S = load(saveId); return !!(S && S.ended && S.ended.image === rel); };
  return route;
}
