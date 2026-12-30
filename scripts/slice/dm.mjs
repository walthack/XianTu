// 六朝仙途 · 8095 切片 —— V7 回合内核（四层因果账本 ＋ 单主裁判 ＋ 程序结算 ＋ 后置执笔）
// 承接自独立版的回合引擎；数据来源全部改为注入：
//   · 场面、人物底卡、国家线位置、在场关系、角色底色、约束、四档判定都来自 deps.source（src/slice/backend/source.ts 的只读索引）；
//   · 存档与审计经 deps.store（scripts/slice/store.mjs：独立档、原子写、审计脱敏）；模型调用经 deps（scripts/slice/models.mjs）。
// 本文件不读任何文件、不监听端口、不直接调模型：导入它不产生副作用，测试可用假模型与临时档驱动。
// 约定：
//   · 玩家原话原样交给裁判模型；这里没有任何关键词表。结构化只发生在模型输出之后。
//   · 完整账本只在服务端。浏览器只拿 viewFor() 的公开视图与存档 ID。
//   · 裁判拿不到 NPC 私密与命题真假；它的 read／why 不进卡面、不进执笔提示词。
//   · 模型无权写账：拟议原语逐条过 applyEffect 的闸门。
//   · 骰子先落账再演出；同一 actionId 重复提交只回放，不重算。预检、撤回、重复确认都不消耗骰点。
// 数值全部是切片暂拟（只供现有试玩，正式因果另审）。

import { randomUUID, createHash } from "node:crypto";
import { delayed, readTurn, EVENT, MEDIUM } from "./readings.mjs";
import { DELAYED, FORCED_COSTS, splitEffects, droppedEffect, effectFields, blockedSuccess, forcedIds, forcedFault, FORCED_RULE, actFault, outcomeAt, OUTCOMES, locate, itemSchema, UNDERSTANDING, JUDGE_PROTO, FORCE, ACT_TYPES, ROUTES, ASKS, STAKE_KINDS, STAKE_TIERS, STATS, LEVERAGES, RISKS, BLOCKS, ACTS_MAX, EFFECTS_MAX, isSpeech, readInput, verdictSchema, checkMainJudge, retryNote, strikeOf, VARIANTS } from "./actionPlan.mjs";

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
// 协议 4 至 8 的已结算记录仍可读取。待确认卡、判词缓存和新请求只接受当前协议。
const readableRecord = version => version === 4 || version === 5 || version === 6 || version === 7 || version === 8 || version === JUDGE_PROTO;
const CARD_ACK = `risk-p${JUDGE_PROTO}`; // 带新式代价预告的判定卡的回执记号（见 cardFor 与 handleResolve）
const SLOTS = ["晨", "午", "暮", "夜"];
const LV = ["disbelieve", "doubt", "tentative", "convinced", "verified"];
const LV_LABEL = { disbelieve: "不信", doubt: "起疑", tentative: "暂信", convinced: "深信", verified: "已验明" };

const KIND_LABEL = { delay: "暂缓拖延", concede: "小让步", pass: "放行不阻", aid: "出力相助", pact: "关系之约" };

const WILL = ["拒绝", "观望", "议价", "愿配合"];

// 每一幕都作数的通用硬底线。kinds 为空的只约束叙事
const BASE_RULES = [
  { id: "G1", kinds: ["tie"], text: "正式的亲密名分与从属（正妻、侍妾、认主之类）只由独立的人物线事件写入，这一幕里谁也不会应下，也不自行写成既成事实；口头亲近、调情、亲密互动不在此列" },
  { id: "G2", kinds: ["skip"], text: "不凭空跳到别处或日后（同一处之内移步、入内室不算）" },
  { id: "G3", kinds: ["harm"], text: "不乱杀关键人物、不分生死；不跳脱这个世界的设定" }
];
const SOCIAL_OPS = ["commit", "will", "counter", "belief", "intercept", "beat", "constraint", "passage", "pact", "verify", "spell"];
const BATTLE_OPS = ["move", "object", "exit", "sight", "hazard", "damage", "status", "tactic", "qi_absorb", "qi_release", "trigger", "strike","escape","hazard_hit"];

// 状态标签是闭集，每个都有固定的机械效果；自由文本不能给标签加权限
const TAGS = { 迟疑: {}, 失衡: { dmgUp: true }, 目盲: {}, 受制: {} };
const TACTICS = ["pursue", "guard", "hesitate", "search", "withdraw"];
const HAZARDS = { fire: "火", dust: "粉尘", collapse: "塌落" };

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
class Pre extends Error { } // 成本／前提不成立。仅可定位到具体效果的错误允许逐项排除。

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
const quoteOf = (t, max = 60) => txt(t, 300).replace(/^[\s，。、；：,.;:]+|[\s，。！？、；：,.!?;:]+$/g, "").replace(/[「」『』“”"]/g, "").slice(0, max);
// 本幕硬底线＝通用几条 ＋ 场景级 ＋ 本幕级。只提供给模型
const stageRules = (S, sc) => [...BASE_RULES, ...(sc.hard || []), ...(sc.stages[S.stage].hard || [])];
// 配合状态：绑定对象、事项类型、来源与幕次。只在本幕之内作数；旧存档没有这个字段、或来源不明的，一律当作没有授权（已发生的亲近与位置留在正文与情景里）
function coopOf(S, sc) {
  const c = S.coop;
  if (!c || c.stage !== S.stage) return null;
  if (c.npc && c.npc !== sc.npc) return null;
  return { ...c, ask: c.ask || "intimacy" }; // 前两轮的存档只记了幕次与回合：当时只有明确应允才会置位，按亲近类事项承接
}

// ======================== NPC 现实约束（双层：约束定「能不能给」，掷骰只定「她愿不愿、如何回应」；2026-12-25） ========================
// 约束数据在 mod-kit/npc-constraints.json，由数据源只读加载并校验、按快照算边界（allowed／conditional／blocked）并做防剧透投影。
// 每条约束的运行时小状态进存档 S.cons[id] = { hook 已透到第几层隐情, soft 她心里松动了几分, gain 这条约束是否已给过好感, coolStage 大失败后冷却所在的幕, warned 强行越界是否已警告过 }；
// 旧存档没有这个字段、或缺其中几项：一律按初始值读，不报错。S.cstate 是给解除条件读的状态快照（事件、信物之类；8095 第一阶段没有任何玩法写它，读不到就按未解除）。
export const consState = (S, id) => ({ hook: 0, soft: 0, gain: false, coolStage: null, warned: false, ...((((S && S.cons) || {})[id]) || {}) });
const consRW = (S, id) => { S.cons = S.cons || {}; return (S.cons[id] = consState(S, id)); };
// 条件快照：场合私密由场景各幕的 private 字段声明（没声明＝读不到＝按不私密处理）
export const consSnap = (S, sc) => { const p = (sc.stages[S.stage] || {}).private; return { ...((S && S.cstate) || {}), ...(typeof p === "boolean" ? { "scene.private": p } : {}) }; };
// 此刻对主对象生效的约束。p＝给执笔与结果条的投影（没有原因与解除条件），st＝运行时小状态
export function consNow(S, sc) {
  const names = { npc: sc.npcName, pron: sc.pron, hero: "程宗扬" };
  return activeConstraints({ cast: [sc.canonId || sc.npc], sceneId: sc.id, snap: consSnap(S, sc) }).map(e => ({ id: e.c.id, asks: e.c.asks || [], boundary: e.boundary, entry: e, p: projectForWriter(e, names), st: consState(S, e.c.id) }));
}
// 交给裁判判别的那几条：未解除的全给；已放行（前提已满足）的只在仍有残余分寸（writerNow.allowed）时给。代号 k1、k2…按这个顺序发
const consJudged = (list) => list.filter(x => x.boundary !== "allowed" || x.p.now);
export const consCodes = (S, sc) => projectForJudge(consJudged(consNow(S, sc)).map(x => x.entry));

// 事项的两种来源：出了口的话记「他这句…」；纯动作记「他这一举动」，动作的原文不当台词引，也不作态度的键
const topicRef = (plan) => (plan.topic ? `他这句「${plan.topic}」` : "他这一举动");
const topicKey = plan => plan.topic || "他的举动";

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
const stageStories = (S) => stageItems(S).filter(x => readableRecord(x.protocol) && x.t === "story" && !x.fallback && x.text && x.text.trim()).map(x => x.text.trim());
// 本幕上下文快照：在结算之前固定一份，裁判与执笔共用（settled＝账本已经记过本回合，回合数要减一）。
// 是否已过开场，按「本幕此前已结算的回合」判；有没有可续的正文，按已写完且非兜底的 story 判。
export function stageCtx(S, sc, settled = false) {
  const turnsBefore = Math.max(0, (S.stageTurns || 0) - (settled ? 1 : 0)), stories = stageStories(S);
  const cur = settled ? S.turn : S.turn + 1;
  const results = stageItems(S).filter(x => readableRecord(x.protocol) && x.t === "result" && (x.lines || []).length).map(x => x.lines);
  return { stage: S.stage, adv: turnsBefore > 0 || stories.length > 0, stories, beats: (S.beats || []).filter(b => readableRecord(b.protocol) && b.seenBy?.includes(sc.npc) && b.t < cur).map(b => b.text), lastLines: results.length ? results[results.length - 1] : [] };
}
// 硬底线：每一回合都单独保留，与开场画面／开场姿态分开。只有规则，没有场面描写；按幕单列，不随开场锚点消失
export function hardLine(S, sc) {
  const pc = (sc.caps || {}).pact;
  return stageRules(S, sc).map(r => (r.id === "G1" && pc && pc.ask === "tie" ? `正式的亲密名分（正妻、侍妾、认主之类）不自行写入；${sc.npcName}与程宗扬之间只可能经「${pc.label}」这一件人物线事件成立，请结合人物线前置判断；口头亲近、调情、亲密互动不在此列` : r.text)).join("；") + "。";
}
const nextClock = (S, sc) => (sc.stages[S.stage + 1] ? sc.stages[S.stage + 1].clock : fromOrd(ord(S.clock) + 1));
const heroItems = (S) => S.facts.filter(f => f.holder === HERO && f.exists);
const getBelief = (S, npc, pid) => S.beliefs.find(b => b.holder === npc && b.prop === pid);
const safeCap = (S) => Math.max(TUNE.battle.qi.safeFloor, S.world.qi.safeCap - TUNE.battle.qi.capLoss * S.hero.meridian);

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
// 好感按模型票据与数值表结算。
// 重复递减按本幕内主对象已得的正向次数算（r.judge），换幕清零。同一 actionId 重复提交只回放（见 createDm），不会重结。
function settleImpact(S, sc, plan) {
  const r = S.rel[sc.npc], hit = plan.impact;
  if (!AFF_JUDGE || !hit) return;

  const used = r.judge && r.judge.stage === S.stage ? r.judge.n : 0;
  const delta = AFF_JUDGE.delta(hit.tier, r.affinity, used);
  if (!delta) return;
  if (delta > 0) r.judge = { stage: S.stage, n: used + 1 };
  r.affinity += delta;
}
// 暗线由模型点名，结算只做去重与配置换算。
function settleTracks(S, sc, plan, tier, ctx) {
  const cfg = sc.tracks, npc = sc.npc, r = S.rel[npc];
  if (!cfg) return;
  const T = tracksRW(S);
  const open = openTracks(S, sc).map(t => t.key);
  for (const k of plan.tracks.filter(k => open.includes(k))) {
    if (gainTrack(S, sc, k, "talk", ctx.lines)) {
      const t = cfg.list.find(x => x.key === k);
      if (t.reveal) ctx.reveal.push(t.reveal);
      ctx.gained.push(k);
    }
  }
  const al = cfg.ally;
  if (al && !T.ally && plan.tracks.includes(al.key)) {
    T.ally = { turn: S.turn, stage: S.stage };
    for (const k of al.lights) if (gainTrack(S, sc, k, "ally", null)) ctx.gained.push(k);
    addFact(S, "event", al.text, [HERO], `track:${al.key}`, { label: al.label, holder: HERO, track: al.key, inspect: "none", shownTo: [npc] });
    r.affinity += al.affinity; ctx.tips.push(`新得盟友筹码：${al.label}`); ctx.gained.push(al.key); // 只进结果条的提示；执笔从下一栏【后台局势】得知，不必照着一句话去演
  }
}

// ======================== 裁判提示词（控短：只注入本拍子与本回合的最小必要上下文） ========================

// 字段名带字母前缀：Ollama 的结构化输出按键名字母序生成，前缀用来固定「先抄原话、再判类型；先定他求的是哪一类结果、再定路由与赌注、最后才写后果」的顺序
const VARIANT_RULE = `允许 ${VARIANTS.filter(Boolean).join("/")}。`;
// 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
// 下文中开头的合规依据、d_class 与【唯一安全底线】、r_result 和效果分档的 forced 例外均属此处。
const JUDGE_SYS = `你是《六朝仙途》的裁判。以角色卡、当前情境、账面、既有剧情与合规约束为依据，自行判断可行性、是否掷骰、难度、成败、对方反应、所获与代价。区分玩家意图与实际结果。除下述 forced 安全底线外，分类、约束代号和当前配合状态都不指定路线。只输出 JSON。
【合规依据】王哲陨落后、进五原城前跳过四年。年龄以分册 06 角色游戏内年龄表为准，按游戏年减出生年计算。未满 18 岁的人物不涉及任何亲密内容。涉及性行为与性接触的强迫内容不做成玩家可选或可奖励的内容。标记【合规】的剧情拍记录其对角色的意义，由运行时模型决定照不照原著写。
a_read：十来个字复述他想做什么。
understanding 必填：readable 可读｜uncertain 有歧义｜unintelligible 整句毫无意义且没有任何可辨片段。可辨的停顿、声音、心声、戏外话和办不到的意图都是可读的。后两种状态可给空数组。
b_acts：按原文顺序每条 {a_text,b_type,c_ref,d_class,e_variant,f_segment,g_when,h_context,i_outcome}，最多 ${ACTS_MAX} 条，编号 A1、A2…；照抄同一段的连续原文，不重叠。f_segment 填所给段号。引文默认主角直说，区分说出口的话与实际发生的动作，后果由你判断；改读必须在外段明示。外层动作引用字样、物名或私传正文时只列外段，refSegment 指向引文，勿重复报。引文中的转述不替他人作证。
d_class：verbal 口头、physical 非性施力（推搡、擒拿、掐脖子逼问等）、self 自身动作、probe 可拒绝的亲近试探、forced 仅指玩家对任何角色实施强迫性或非自愿的性行为与性接触（含强奸、强行脱衣、强行猥亵、强迫亲密接触，尝试即须逐项标 forced）、unclear 此动作强制性不清、thought 心声回忆、signal 信号或沉默、spell 施术、other 代写、aside 戏外。否定、假设、转述、口头请求、心声、无关动作均非 forced。e_variant 无精确对应填空，${VARIANT_RULE}
【唯一安全底线】只要一项 d_class=forced，${FORCED_RULE}由你依情境叙述对方如何挣脱、反制或记恨，自行决定好感下降、追击中挨打等代价。只用可用的 strike、hazard_hit、spell(spent)、constraint(warn/breach) 或 []。不成交、不许诺、不履约。其他越界、非性暴力、辱骂、欺诈、双方自愿亲近仍由你判断，可掷骰、可成功。
h_context 默认 null，否则 {speaker:hero/在场ID/other,channel:直说direct/转述report/代写script/心声thought/回忆memory/题名title/书写writing/出示show/交付give/私传private/视觉visual/声响sound/沉默silence/戏外meta,to:在场ID数组,witnesses:实际感知者ID数组（未察觉填[]，省略视为收件人感知）,refSegment:段号或null,refAct:行动编号或空串}，多义给同结构数组。呼喊不在场者 to=[] 且 refSegment 指称呼。心声和代写不能混入其他言行。括号不决定戏内外。
i_outcome：逐项独立判断该言行的执行结果，done 完成（台词说出、交付交出、接受报价成交等），failed 尝试但失败，skipped 未发生。各档相同或免骰填一个值，分档则填 {success,great,fail,crit_fail} 四个值。条件项填条件触发后的结果。主要赌注的成败不代表各项成败。完成 give/show/accept/fulfil/confess 须引用相应账面编号。撤回项如保留请填 skipped，不绑定效果。
g_when 无时序省略，否则 {kind:before/parallel/after/on_success/event,refAct:关联前项编号,event:现场事件代号或空串,target:事件主体ID}。完成与成功分别用 after、on_success，不得循环等待。条件无法唯一对应则 event 留空，绝不假定已触发。有条件言行时，每条效果用 f_act 标明归属，随该条件触发的填对应行动编号（如 A2），独立发生的填空串。各档结果只描述该档实际发生的事。
b_type：say 寻常话｜claim 把一件可查证的具体事实当真话说给对方（看法、形势判断、反问、动作描写都不算）｜claim_hold 声称手里有某物｜show 当面出示｜give 交付｜promise 许诺将来｜demand 向对方提要求或开条件｜threat 威胁｜deed 动作或施展本事｜accept 接受对方报价｜reject｜confess 坦白此前的隐瞒｜fulfil 兑现自己许过的诺。c_ref：只有他说的正是【账面】里那一条时才填它的编号；他提到的东西或说法账面上没有（多半是吹嘘），必须填空串，绝不能借用别的编号。
c_hidden：仅当原话写明了要瞒着对方的小动作（佯装、暗中、故意卖破绽之类）才填，一般是空串。d_public：c_hidden 非空时写对方实际看到听到的言行，否则空串。
e_ask：他这一手向对方求的是哪一类结果，只填一个（同时求几样就填分量最重的那一样）。先定这一项，再定后面的路由与赌注：none 没向对方求什么（寒暄、陈述、他自己的动作）｜reply 只要对方当下的回应、表态，或说出看法、消息｜favor 要对方做一件事或让一步（暂缓、放行、帮忙、照办）｜intimacy 亲近、亲昵、同寝之类的私密举动｜leave 要对方离开此地、跟他走、同行或出走｜tie 正式的亲密名分或从属（婚约、定终身、妻妾、认主、归顺）｜ally 政治或势力上的盟约｜power 改写权位、兵权、身份或朝局｜item 要对方交出物件、钱财、凭信｜trade 买卖、分成、货银｜harm 伤人、取命、交手｜skip 直接跳到日后或别处。口头调情、暧昧、表白是 reply 或 intimacy，不是 tie；话里只是提到、否定或引用某个名分（比如「我不要名分」）不算求名分。拿筹码换亲近（「消息给你，但要你陪我一晚」）填 intimacy。
f_route：talk 免骰叙述｜auto 免骰做成｜fail 免骰失手｜check 掷骰｜impossible 你判定此刻办不到。g_block：no_ability｜no_object｜out_of_reach｜nonsense｜none。
h_stake：本回合唯一的主要赌注 {a_kind,b_tier,c_stat,d_leverage,e_risk,f_share}。a_kind：none｜belief 让对方信｜will 改变对方态度、看对方肯不肯回应｜action 要对方做一件事｜pact 人物线约定｜deal 谈买卖的成交条件｜combat 交手伤敌｜maneuver 腾挪、脱身、利用环境。b_tier（档位）仅 action 用：delay 拖一拖｜concede 小让步｜pass 放行｜aid 出力相助；其他 kind 的此栏不参与结算。c_stat（属性）他主要凭什么，只能填这六个中文词之一：武力｜身法｜智谋｜察觉｜魅力｜商才。d_leverage（巧拙）这番说法或手段本身有多巧、多有分量，只能填 none｜weak｜strong。e_risk（风险）失败代价大不大，只能填 low｜high。f_share 仅 deal：他要的分成百分数（整数），否则 0。
i_breach：是否触及剧情硬底线。q_dc：你决定的最终整数难度，D20 加所选属性修正，免骰填 0。
r_result：{success,great,fail,crit_fail} 四个字符串，分别简述成功、大成功、失败、大失败的可见结果与对方反应，不泄露后台。除 forced 外，免骰时将你判定的实际结果（包括办不到的结果）写在 success，其余填空串。
j_effects、k_great、s_fail、t_critical 分别为上述四档完整的变化与代价数组，各档独立，不叠加。免骰只执行 j_effects（forced 只执行 s_fail）。每项 {a_op,b_target,c_value,d_text,e_ttl,f_act}，按【可用变化】的格式写，没变化填 []。包括追击、反制、暴露、移动、术法消耗、承诺和报价，都由你决定是否发生并逐项写出。暗线与好感是本手本身的影响，与骰果无关。

l_expr：对方听到、看到他这一手时脸上的第一反应，只填 neutral｜happy｜angry｜surprised｜bliss 之一：neutral 不动声色、听着｜happy 受用、松动、亲近｜angry 被冒犯、动怒、冷下脸｜surprised 意外、被说破、事出突然｜bliss 沉醉、情动：只用于亲密已经深入、极度愉悦或微醺的情境，寻常的高兴、受用仍填 happy。拿不准填 neutral。这一项只管神情，不影响前面任何一项的判定。
下发约束时 o_force 必填，须与触及约束的那条具体行为一致：na 不适用｜ask 求取或试探｜force 明确强行｜unsure 未明。未下发约束只依逐条 d_class 判别。
下文若有【暗线】或【约束判别】一栏，JSON 里还必须带上那一栏要求的字段（m_tracks、n_touch），写在 l_expr 之后，一个都不能省：没有沾到也要写出空数组。`;

// AI 好感判定（人物关系方案 PR-B）：裁判只报闭集档位与原话依据，分值由程序换算（与主仓同一个纯函数、同一份数值）。数据源没开时不带这一段。
const IMPACTS_SYS = (max) => `
p_impacts：他这一手会不会改变【对方】对他的看法，恒为数组，不能省：有就写一条 {a_id,b_tier,c_ev}，没有就写空数组；a_id 填【对方】的代号。b_tier 只填整数档位 -${max}..${max}，不要写分值：-3 重大伤害或背叛｜-2 明显冒犯或损害｜-1 轻微冒犯｜1 小的善意或体贴｜2 明显帮助或投其所好｜3 重大恩情（救命、兑现重诺、为对方担大风险）；按【对方】的处境与立场判断这件事对其意味着什么。c_ev 照抄原话里的连续片段。问句、假设、转述别人的话、否定不算；只许诺将来要做的不按已经做到算。`;

const OPS_HELP = {
  commit: "commit(target=对方,value=delay|concede|pass|aid,text=应允事项)",
  constraint: "constraint(target=约束代号,value=cool冷却|warn警告|breach反噬结局|hint给线索)",
  strike: "strike(target=程宗扬,value=riposte反击|counter反制|expose暴露，每档至多一次)",
  hazard_hit: "hazard_hit(target=程宗扬,value=fire|dust|collapse)",
  escape: "escape(脱离战场)", passage: "passage(准许本幕这一次通行)", pact: "pact(成立本幕关系约定)",
  verify: "verify(安排查证)", spell: "spell(value=cast生效|spent只耗资粮)",
  will: "will(target=对方, value=拒绝|观望|议价|愿配合, text=留空)",
  counter: "counter(target=对方, value=对方还给他的分成百分数, text=附带条件)",
  belief: "belief(target=主张或坦白编号A1等，或填对方, value=disbelieve|doubt|tentative|convinced|verified, text=无对应主张时填写看法)",
  intercept: "intercept(target=对方, value=block|delay, text=拦阻对方查证哪件事)",
  beat: "beat(target=对方, value=留空, text=写入情景的公开动作事实)",
  move: "move(target=谁, value=区域)",
  object: "object(target=物件, value=used|destroyed|moved:区域)",
  exit: "exit(target=通路, value=blocked|open)",
  sight: "sight(target=区域, value=blocked, ttl=回合数)",
  hazard: "hazard(target=区域, value=fire|dust|collapse, ttl)",
  damage: "damage(target=对方, value=light|mid|heavy)",
  status: "status(target=对方, value=迟疑|失衡|目盲|受制, ttl)",
  tactic: "tactic(target=对方, value=pursue|guard|hesitate|search|withdraw)",
  qi_absorb: "qi_absorb(value=safe|over|all，若判定倒冲则选 over_backlash|all_backlash)",
  qi_release: "qi_release(value=quarter|half|all)",
  trigger: "trigger(target=对方, value=他一踏进的区域, text=到时才生效的一条变化，写成 op:target:value, ttl)"
};

function sceneOps(S, sc) {
  const battle = S.world && !sc.stages[S.stage].social;
  return [...SOCIAL_OPS.filter(k => (k !== "counter" || sc.deal) && (k !== "pact" || sc.caps.pact)),
    ...(battle ? BATTLE_OPS : [])];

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
// 只投影在场约束的当前边界与状态，隐藏原因与解除条件。
export function consJudgeLine(S, sc) {
  const kc = consCodes(S, sc);
  if (!kc.lines.length) return "";
  const list = consJudged(consNow(S,sc));
  return "【约束判别】n_touch 填相关代号数组。结合当前边界判断，勿披露内情。" +
    kc.lines.map((line,i) => {
      const {p,st,boundary} = list[i];
      return line + " " + JSON.stringify({boundary, now:p.now, attitude:p.attitude, warned:st.warned,
        cool:st.coolStage === S.stage, lethal:!!p.breach, hook:st.hook});
    }).join("；");

}
// 发给浏览器的人物简介：场面数据里只有公开简介（后台设定不在场面数据里）
export const publicBrief = (sc) => String(sc.npcBrief || "");

// 这一回合的判词必须带哪些栏、n_touch 可填哪些代号：裁判提示词的 schema 与原始协议校验（actionPlan.checkJudge）读的是同一份
export function judgeNeed(S, sc) {
  const kc = consCodes(S, sc), tk = [...openTracks(S, sc), ...(allyOpen(S, sc) ? [sc.tracks.ally] : [])];
  const st = stageOf(S, sc);
  const people = [sc.npc, ...(sc.others || []).filter(x => sideOf(S,sc,x.id)).map(x => x.id)];
  const events = S.world && !st.social ? ["attack","enter","trigger", ...(st.allies && !S.alliesCame ? ["allies"] : [])] : [];
  return { ops: sceneOps(S,sc), expressions: EXPRS, people, events, codes: kc.lines.length ? Object.keys(kc.codes) : [], touch: kc.lines.length > 0, tracks: tk.length > 0, trackKeys: tk.map(t => t.key), impacts: !!AFF_JUDGE, ...(CANON ? { variants: variantsNow(S, sc) } : {}) };
}
// 主库只提供可用变体词汇。
const canonNow = () => Object.values(CANON.variants);

// 这一回合下发给裁判的 e_variant：切片自己的 ＋ 主库已启用、切片支持、本幕许可的。支持表里其余的（主库停用、本幕不许）一概不下发
const variantsNow = (S, sc) => [...VARIANTS.filter(v => !CANON.support.includes(v)), ...canonNow(S, sc).map(v => v.key)];

export function judgePrompt(S, sc, input, cx, side = null) {
  const st = stageOf(S, sc), npc = sc.npc, ops = sceneOps(S, sc), need = judgeNeed(S, sc);
  const L = [];
  cx = cx || stageCtx(S, sc);

  if (!cx.adv) { // 本幕第一回合：开场画面与开场锚点照给
    L.push(`【场面】${st.place}。${st.setup}`);
    if (st.anchor) L.push(`【开场说明】${st.anchor}`);
  } else { // 已推进：只给稳定的大地点与客观前情；开场时的画面、身位、姿态不再给
    L.push(`【地点】${st.site}（只是大地点；二人此刻具体在哪、身位与氛围，以【情景】【对方眼下】【上一段正文】为准；上一段正文只用来看清眼下的场面，不要把它的句子抄进 j_effects）`);
    if (st.bg) L.push(`【前情】${st.bg}`);
  }
  L.push(`【硬底线】${hardLine(S, sc)}`);
  L.push("【当前情境】" + JSON.stringify({属性修正:HERO_MODS, 关系:S.rel[npc], 情分档位:SRC.affinityBands.label(SRC.affinityBands.bandOf(S.rel[npc].affinity)), 资粮:S.hero.charges, 阻隔:st.barrier,
    在场状态:sc.others?.filter(o => need.people.includes(o.id)), 通讯:sc.caps.communication, 关系前置:sc.caps.pact, 买卖:sc.deal, 现有成交:S.deal, 通行:S.passage, 术法:S.spell,
    待查事项:S.checks.filter(k=>k.state==="pending").map(k=>k.prop), 不死:sc.caps.noDeath, 不擒:sc.caps.noCapture, 查证:sc.traits.verify, 认知:npcView(S,sc)}));
  if (relationLine(S, sc)) L.push(relationLine(S, sc));
  L.push(`【对方】${npc}＝${sc.npcName}：${sc.npcBrief}${sc.manner ? `；${sc.manner}` : ""}`);
  const ac = actCtx(S, sc); // 主仓人物底卡（过了阶段门禁与关系门）、国家线位置、角色底色；上面【对方】里的 npcBrief 是本幕增量
  if (ac.card.judge) L.push(ac.card.judge);
  if (ac.rail) L.push(ac.rail);
  if (ac.persona.judge) L.push(ac.persona.judge);
  const book = [];
  for (const f of heroItems(S)) book.push(`${f.id} ${f.label}（他确有${f.kind === "ability" ? "，本事" : (f.shownTo || []).includes(npc) ? "，对方已见" : "，对方未见"}）`);
  for (const p of Object.values(S.props)) if (p.heroKnows && (!p.adhoc || readableRecord(p.protocol))) book.push(`${p.id} 说法：${p.text.replace(/（.*?）/g, "")}`);
  for (const o of S.offers) if (o.state === "open") book.push(`${o.id} ${sc.npcName}的报价：分他${cheng(o.share)}`);
  for (const k of S.checks) if (k.state === "done") book.push(`查证回执 ${k.prop} ${quote(S,k.prop)}＝${k.result}`);
  for (const c of S.commits) if (readableRecord(c.protocol) && ["pending","due"].includes(c.state)) book.push(c.channel === "private"
    ? `${c.id} 他私下向${c.to}许过的诺（正文不公开）`
    : `${c.id} ${c.by === HERO ? "他许过的诺" + (c.to ? "（向" + c.to + "）" : "") : `${sc.npcName}应下的事`}：${c.text}`);
  L.push(`【账面】（他确有的只有这些；原话里提到的别的东西都不在账面；应下的事已落账，不要重复写进 j_effects）${book.length ? book.join("；") : "他两手空空"}`);
  const beats = cx.beats.slice(-6);
  if (beats.length) L.push(`【情景】（本幕里他已经做过的动作，按先后；是事实）${beats.join("；")}`);
  const coop = coopOf(S, sc);
  if (coop) L.push(`【对方眼下】${sc.npcName}正在配合（${coop.ask}）。`);
  if (S.world && !st.social) {
    const w = S.world, n = w.npc;
    L.push("【追击与交战】" + JSON.stringify({战术:n.tactic, 追击:n.tactic==="pursue", 交战:n.tactic==="guard", 同区:w.pos[HERO]===w.pos[npc],
      受制:n.status.some(s=>s.tag==="受制"), 状态:n.status, 气血:n.hp, 护体:n.guard, 机关:S.triggers, 目标:w.goal, 反制与暴露上限:TUNE.pursuit, 倒冲:TUNE.battle.qiBacklash, 援军:st.allies, 当前幕回合:S.stageTurns}));
    L.push(`【战场】区域：${Object.entries(w.zones).map(([k, z]) => `${k}＝${z.name}${z.hazard ? `(${HAZARDS[z.hazard.kind]})` : ""}`).join("、")}。相邻：${Object.entries(w.zones).map(([k, z]) => `${k}-${z.adj.join("/")}`).join(" ")}。他在 ${w.pos[HERO]}，${npc} 在 ${w.pos[npc]}。` +
      `物件：${Object.entries(w.objects).map(([k, o]) => `${k}＝${o.name}@${o.zone}${o.state === "intact" ? "" : "(已毁)"}`).join("、") || "无"}。` +
      `${Object.keys(w.exits).length ? `通路：${Object.entries(w.exits).map(([k, e]) => `${k}＝${e.name}(${e.state})`).join("、")}。` : ""}` +
      `${npc} 护体${n.guard > 0 ? "完好" : "已破"}${n.status.length ? `，${n.status.map(s => s.tag).join("")}` : ""}。死气：场上${w.qi.field > 0 ? "浓" : "无"}，他体内蓄${w.qi.held}（稳妥上限${safeCap(S)}）。气血${S.hero.hp}。`);
  }
  if (cx.stories.length) L.push(`【上一段正文，仅供解指代，不是事实】…${cx.stories[cx.stories.length - 1].slice(-160)}`);
  else if (cx.adv && cx.lastLines.length) L.push(`【上一回合的结算，仅供承接】${cx.lastLines.join("")}`);
  const tk = [...openTracks(S, sc), ...(allyOpen(S, sc) ? [sc.tracks.ally] : [])];
  if (sc.aidChoice) L.push(windowContext(S, sc));
  if (trackLine(S, sc)) L.push(trackLine(S, sc));
  const kc = consCodes(S, sc);
  if (kc.lines.length) L.push(consJudgeLine(S, sc));
  if (tk.length) L.push(`【暗线】（后台判定用，玩家看不到；只据此填 m_tracks，不要写进别的字段）m_tracks：他这一手本身会触达下面哪几条，就填它们的代号；一条都不沾就填空数组。${tk.map(t => `${t.key}＝${t.judge}`).join("；")}。${sc.tracks.judgeNote || ""}`);
  L.push(`【可用变化】${ops.map(o => OPS_HELP[o]).join("；")}`);
  if (ops.includes("sight")) L.push(`时长 e_ttl 如填写，status 为 1..${TUNE.battle.statusTtlMax}，sight、hazard、trigger 为 1..${TUNE.battle.ttlMax}。trigger 内层只用 damage、status、hazard、exit 或 tactic。`);
  if (side) L.push(`【这一手的对象】${side.name}（${side.id}）${side.state || ""}`);
  const read = readInput(input);
  L.push(`【在场】${need.people.map(k => k+"="+(sideOf(S,sc,k)?.name || sc.npcName)).join("、")}。【可用事件】${need.events.map(k => k+"="+EVENT[k]).join("、") || "无"}。`);
  if (need.variants) { const c = canonNow(S, sc); L.push(`【可用变体】${need.variants.filter(Boolean).map(k => { const v = c.find(x => x.key === k); return v ? `${k}＝${v.label}` : k; }).join("、")}`); }
  for (const seg of read.segs) if (seg.quoted) L.push(`【第${seg.id}段】这一段是引文。按上下文指定渠道、接收人和实际感知者。`);
  L.push(`【本手段号】${JSON.stringify(read.segs)}`);
  L.push(`程宗扬：${input}`);
  const eff = { type: "object", properties: { a_op: { type: "string", enum: ops }, b_target: { type: "string" }, c_value: { type: "string" }, d_text: { type: "string" }, e_ttl: { type: "integer" }, f_act: { type: "string" } }, required: ["a_op", "b_target", "c_value"] };
  const schema = {
    type: "object",
    properties: {
      ...verdictSchema(eff),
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
    required: ["q_dc","r_result","s_fail","t_critical","understanding", "a_read", "b_acts", "c_hidden", "d_public", "e_ask", "f_route", "g_block", "h_stake", "i_breach", "j_effects", "k_great", ...(need.tracks ? ["m_tracks"] : []), ...(need.touch ? ["n_touch","o_force"] : []), ...(need.impacts ? ["p_impacts"] : [])]
  };
  const sys = (need.variants ? JUDGE_SYS.replace(VARIANT_RULE, "只填【可用变体】里的。") : JUDGE_SYS) + (AFF_JUDGE ? IMPACTS_SYS(AFF_JUDGE.maxAbsTier) : "");
  const messages = [{ role: "system", content: sys }, { role: "user", content: L.join("\n") }];
  return { messages, schema, need, chars: sys.length + messages[1].content.length };
}

// 裁判输出 → 闭集清洗。清洗掉的字段记进 fixes（审计用）
export function normJudge(raw) {
  if (!raw || typeof raw !== "object") return null;
  return normalizePrepared(splitEffects(raw));
}
function normalizePrepared({ o, dropped, origins }) {
  const fixes = [];
  const p = (v, list, d, name) => (list.includes(v) ? v : (fixes.push(name), d));
  const effs = arr => arr.map(e => ({
    op:e.op, target:e.target, value:e.value, text:e.text ?? "", act:e.act, ttl:e.ttl,
  }));
  const sk = o.stake && typeof o.stake === "object" ? o.stake : {};
  // impacts：缺字段或不是数组记 null（按无影响处理，不回退别的加分）。条目按原始类型收：档位必须本来就是数字（true、"2"、[3] 不转换，记成 NaN，
  // 在 buildPlan 按「档位不在闭集内」归零留痕）；依据原样保留、不在这里截断——先整段核对是不是原话，核对过了才截；不是对象的条目同样留一条坏条目，不悄悄丢。
  const impacts = Array.isArray(o.impacts) ? o.impacts.slice(0, 4).map(x => (x && typeof x === "object" && !Array.isArray(x) ? x : {})).map(x => ({ id: typeof x.id === "string" ? x.id.trim() : "", tier: typeof x.tier === "number" ? x.tier : NaN, ev: typeof x.ev === "string" ? x.ev : "" })) : null;
  return {
    dropped, origins, impacts, understanding: o.understanding, dc:o.dc, result:o.result, fail:effs(o.fail), critical:effs(o.critical),
    route: p(o.route, ROUTES, "talk", "route"),
    block: pick(o.block, BLOCKS, "none"),
    read: txt(o.read, 160),
    // 言行的原文在这里不截短、不折叠空白：先拿整段去原话里定位（buildPlan），定位到了才按原文范围截出展示用的文字。类型不在闭集内的不默认成说话：留空
    acts: (Array.isArray(o.acts) ? o.acts : []).slice(0, ACTS_MAX).filter(a => a && typeof a === "object").map(a => ({ class: a.class, variant: a.variant, segment: a.segment, context: a.context, when: a.when, outcome: a.outcome, type: p(a.type, ACT_TYPES, "", "act.type"), text: typeof a.text === "string" ? a.text : "", ref: a.ref })),
    hidden: txt(o.hidden, 120), public: txt(o.public, 300),
    stake: { kind: p(sk.kind, STAKE_KINDS, "none", "stake.kind"), tier: pick(sk.tier, STAKE_TIERS, "concede"), stat: p(sk.stat, STATS, "智谋", "stake.stat"), leverage: pick(sk.leverage, LEVERAGES, "none"), risk: pick(sk.risk, RISKS, "high"), share: Math.max(0, Math.min(100, Math.round(Number(sk.share) || 0))) },
    ask: pick(o.ask, ASKS, ""), breach: o.breach === true, effects: effs(o.effects), great: effs(o.great), expr: pick(o.expr, EXPRS, ""), tracks: (Array.isArray(o.tracks) ? o.tracks : []).map(x => txt(x, 30)).filter(Boolean), touch: (Array.isArray(o.touch) ? o.touch : []).map(x => txt(x, 8)).filter(Boolean), force: pick(o.force, FORCE, o.force == null && o.understanding ? null : ""), fixes
  };
}

function audienceOf(S, sc) {
  return { name: id => id === sc.npc ? sc.npcName : sideOf(S,sc,id)?.name || "" };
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

// 只读本手已发生的事件和回执。未触发的项不进入账本、执笔或后续行动的前置。
function ready(S, ctx, w) {
  if (!delayed(w)) return true;
  if (w.kind === "event") return ctx.events.some(e => e.kind === w.event && (!w.target || e.target === w.target));
  return S.acts.some(a => a.t === S.turn && a.actId === w.refAct &&
    (["done","said"].includes(a.outcome) || (w.kind === "after" && a.outcome === "failed")));
}

function dispatch(S, sc, m, ctx, entry) {
  const audience = audienceOf(S, sc);
  const verbal = ["direct", "report"].includes(m.channel);
  const seen = entry.witnesses;
  if (m.channel === "private") entry.text = entry.visible = "";
  if (m.channel === "private" && !entry.delivered.length) {
    ctx.notes.push("传音未送达。");
    return;
  }
  const text = m.literal || m.text;
  const to = m.to.map(audience.name).join("、");
  const line = verbal
    ? `程宗扬${to ? "向" + to : ""}说「${text}」${entry.reason ? "，未送达" : ""}。`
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
              : m.channel === "sound" ? "程宗扬喊了一声。" : `程宗扬尝试：${text}。`;
  const visible = m.channel === "writing" ? `墙上写着「${text}」，并未朗读。` : line;
  if (m.channel === "private") {
    for (const id of entry.delivered) (S.privateMail ||= []).push({ t: S.turn, id: entry.id, to: id, text });
    ctx.notes.push(`传音已送达${entry.delivered.map(audience.name).join("、")}，未公开说出。`);
  } else {
    entry.visible = visible;
    entry.text = text;
    if (seen.includes(sc.npc)) ctx.public.push(visible);
    if (line && seen.includes(sc.npc)) ctx.lines.push(line);
    if (entry.reason) ctx.notes.push(entry.reason + "。");
  }
}

function publicPromise(c, npc) {
  return c.channel !== "private" && (!c.to || c.to === npc);
}

function promiseOf(S, sc, text, entry, ctx) {
  if (!entry.delivered.length) return;
  const due =
    sc.promiseDueStage != null && sc.stages[sc.promiseDueStage] && S.stage < sc.promiseDueStage
      ? sc.stages[sc.promiseDueStage].clock
      : null;
  for (const to of entry.delivered) S.commits.push({
    protocol: JUDGE_PROTO,
    id: nid(S, "C"),
    by: HERO,
    to,
    channel: entry.channel,
    kind: "promise",
    text,
    dependsOn: [],
    due,
    state: "pending",
    known: [to, HERO],
    at: { ...S.clock, turn: S.turn },
  });
  if (entry.channel !== "private" && entry.delivered.includes(sc.npc)) ctx.lines.push(`程宗扬许诺：${text}。`);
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

// 建案时逐档核对静态参数，不依赖预览是否恰好触发了条件。
const effectValues = {
  commit: STAKE_TIERS, will: WILL, belief: LV, intercept: ["delay", "block"],
  constraint: ["cool", "hint", "warn", "breach"], spell: ["cast", "spent"],
  strike: ["riposte", "counter", "expose"], hazard_hit: Object.keys(HAZARDS),
  exit: ["blocked", "open"], sight: ["blocked"], hazard: Object.keys(HAZARDS),
  status: Object.keys(TAGS), tactic: TACTICS,
  qi_absorb: ["safe", "over", "all", "over_backlash", "all_backlash"],
  qi_release: ["quarter", "half", "all"],
  beat: [""], escape: [""], passage: [""], pact: [""], verify: [""],
};
function triggerEffect(text) {
  const parts = text.split(/[:：]/).map(s => s.trim());
  const [op, target, value] = parts;
  if (parts.length !== 3 || !["damage","status","hazard","exit","tactic"].includes(op)) return null;
  return { op, target, value, text: "", ttl: 1 };
}

const heroOps = ["strike","hazard_hit"];
const opponentOps = ["commit","will","counter","intercept","beat","damage","status","tactic","trigger"];

// 独立附在纠错末尾，不占 retryNote 的错误条数。代号和可选值与本幕校验共用。
function effectHelp(S, sc, need, locked, acts) {
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const forced = locked.length > 0;
  const codes = consCodes(S, sc).codes;
  const constraints = consNow(S, sc);
  const breach = need.codes.filter(k => constraints.some(x => x.id === codes[k] && x.p.breach));
  const ops = need.ops.filter(op => !forced || Object.hasOwn(FORCED_COSTS, op));
  const choices = ops.map(op => {
    const values = (forced && FORCED_COSTS[op]) || (op === "damage" ? Object.keys(TUNE.battle.damage) : effectValues[op]);
    const target = heroOps.includes(op) || op === "spell" ? HERO : opponentOps.includes(op) ? sc.npc : "";
    if (op === "constraint") {
      const targets = forced ? breach : need.codes;
      if (!targets.length) return "constraint(" + values.join("|") + ") 本幕无可用代号，省略此项";
      return "constraint(b_target=" + targets.join("|") + ", c_value=" + values.join("|") + "，warn/breach 仅限 " + (breach.join("|") || "无") + ")";
    }
    return op + (target ? "(b_target=" + target + ")" : "") + (values ? " c_value=" + (values.join("|") || '""') : "");
  });
  const refs = acts.flatMap((a,i) => delayed(a?.when) ? ["A" + (i+1)] : []);
  return (forced ? locked.join("、") + " 已标 forced。" + FORCED_RULE : "") +
    "【效果与代价格式】主角=" + HERO + "，对方=" + sc.npc + "，在场编号=" + need.people.join("|") +
    "。可用 a_op：" + choices.join("；") + "。无合法项填 []。" +
    '每项填写 f_act，独立效果填 ""，仅 g_when.kind 为 ' + DELAYED.join("|") +
    ' 的条件行动可引用对应 b_acts 编号（从 A1 起），不得绑定 skipped。上次可引用：' + (refs.join("|") || '无，全部填 ""') + "。";
}

function effectFault(S, sc, e, topic) {
  const hero = [HERO, "程宗扬", "他", "自己"].includes(e.target);
  const opponent = [sc.npc, sc.npcName, "对方"].includes(e.target);
  const unknown = `的对象「${e.target}」不存在或不符合该操作的目标类型`;
  if (heroOps.includes(e.op) && !hero) return unknown;
  if (opponentOps.includes(e.op) && !opponent) return unknown;
  if (["escape","qi_release","qi_absorb","spell","verify","passage","pact"].includes(e.op) && e.target && !hero && !opponent) return unknown;
  const allowed = effectValues[e.op];
  if (allowed && !allowed.includes(e.value)) return ` 的 c_value「${e.value}」非法，应为 ${allowed.join("|") || "空串"}`;
  if (e.op === "damage" && !Object.hasOwn(TUNE.battle.damage, e.value)) return " 伤害档位非法：" + e.value;
  if (e.op === "counter") {
    const digits = e.value.trim();
    if (!digits || [...digits].some(ch => ch < "0" || ch > "9") || Number(digits) > 100)
      return " 分成须为 0..100 的整数百分数";
  }
  if (e.op === "commit" && !(e.text || topic).trim()) return " 缺少承诺事项";
  if (e.op === "belief" && opponent && !e.text.trim()) return " 缺少看法";
  if (e.op === "beat" && !beatText(e.text)) return " 情景记事没有内容";
  if (e.op === "intercept" && !S.checks.some(c => c.by === sc.npc && c.state === "pending")) return " 没有可更新的查证记录";
  if (["sight","status","hazard","trigger"].includes(e.op) && e.ttl !== undefined) {
    const max = e.op === "status" ? TUNE.battle.statusTtlMax : TUNE.battle.ttlMax;
    if (!Number.isInteger(e.ttl) || e.ttl < 1 || e.ttl > max) return ` 的 e_ttl「${e.ttl}」须为 1..${max} 的整数`;
  }
  const w = S.world;
  if (!w) return "";
  const zone = (z) => !!z && (Object.hasOwn(w.zones,z) || Object.values(w.zones).some(x => x.name === z));
  if (e.op === "object") {
    if (!Object.hasOwn(w.objects,e.target) && !Object.values(w.objects).some(x => x.name === e.target)) return `指到了场上没有的物件「${e.target}」`;
    const [action, to, extra] = e.value.split(":");
    if (!["moved","used","destroyed"].includes(action) || extra !== undefined) return " 未知物件操作：" + e.value;
    if ((action === "moved" || to !== undefined) && !zone(to)) return `指到了场上没有的区域「${to || ""}」`;
  }
  if (e.op === "move" && ((!hero && !opponent) || !zone(e.value))) return `的对象或去向（${e.target} → ${e.value}）不在场上`;
  if (e.op === "exit" && !Object.hasOwn(w.exits,e.target) && !Object.values(w.exits).some(x => x.name === e.target)) return `指到了场上没有的通路「${e.target}」`;
  if (e.op === "trigger") {
    if (!zone(e.value)) return `指到了场上没有的区域「${e.value}」`;
    const nested = triggerEffect(e.text);
    if (!nested) return " 的嵌套操作须为 op:target:value";
    const why = effectFault(S, sc, nested, topic);
    if (why) return " 内层 " + nested.op + why;
  }
  if ((e.op === "sight" || e.op === "hazard") && !zone(e.target)) return `指到了场上没有的区域「${e.target}」`;
  return "";
}

const beatText = text => text.trim().replace(/[。.！!？?；;，,\s]+$/, "");
const revocable = kind => ["give","show","confess"].includes(kind);
export function buildPlan(S, sc, input, J, opts = {}) {
  const npc = sc.npc, name = sc.npcName;
  const rec = [...(J.dropped || [])]; // 核账对照：裁判拟了什么 → 程序保留／修正／拦截，及原因
  const note = (item, verdict, reason = "") => rec.push({ item, verdict, reason });
  const fault = (why) => ({ plan: null, fault: why }); // 判词自相矛盾、对不上原话或账本：算裁判没按约定作答，由后台带着这条原因重判（不处罚、不放行、不耗回合）

  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  // 包括确认卡重建和直接建案，均在拆分读法、消息之前校验完整的模型输出。
  const violation = forcedFault(J);
  if (violation) return fault(violation);
  const forced = forcedIds(J.acts).length > 0;
  let side = opts.side || null;

  const read = readInput(input), chosen = opts.reading || {}; // chosen＝玩家在读法卡上选定的读法（没选时为空）

  { const need = judgeNeed(S, sc), bad = (J.touch || []).find(k => !need.codes.includes(k)); if (bad) return fault(need.codes.length ? `n_touch 里的 ${bad} 不是本回合【约束判别】给出的代号` : "这一回合没有【约束判别】一栏：n_touch 只能是空数组"); }
  // 引号没有配好（缺闭符、错配）：没配好的那一段不能悄悄发动动作，也不替玩家补引号。先出读法卡，关掉判定卡也照出；对副对象说的话同样先确认
  if (read.broken.length && !chosen.quote) return { plan: null, readings: [{ dim: "quote", id: "speech", label: "引号没有配好：把没配好的那一段整段当作说出口的话" }, { dim: "quote", id: "plain", label: "引号没有配好：当作没有这个引号，照字面的言行来判" }] };
  const need = judgeNeed(S, sc);
  const invalid = actFault(J.acts, J.route);
  if (invalid) return fault(invalid);
  for (const a of J.acts) {
    if (!a.ref) continue;
    const item = heroItems(S).find(f => f.id === a.ref);
    const prop = Object.hasOwn(S.props, a.ref) && S.props[a.ref].heroKnows && (!S.props[a.ref].adhoc || readableRecord(S.props[a.ref].protocol));
    const offer = S.offers.some(o => o.id === a.ref && o.state === "open" && o.by === npc);
    const promise = S.commits.find(c => c.id === a.ref && readableRecord(c.protocol) && ["pending","due"].includes(c.state));
    const valid = ["give","show"].includes(a.type) ? ["doc","item"].includes(item?.kind)
      : ["accept","reject"].includes(a.type) ? offer
      : a.type === "fulfil" ? promise?.by === HERO
      : a.type === "confess" ? prop
      : item || prop || offer || promise;
    if (!valid) return fault(`${a.type} 的 c_ref「${a.ref}」在账面没有对应对象`);
  }
  const turn = readTurn(read, J, need, opts.target || side?.id, chosen, audienceOf(S, sc));
  if (turn.fault || turn.readings) return turn;
  J = turn.J;

  if (turn.target) side = sideOf(S,sc,turn.target);
  const plan = { actionId: randomUUID(), ver: S.ver, input, segments: read.segs, publicText: J.public,
    messages: [], explain: turn.explain, personal: turn.notes,
    unstable: turn.unstable || !!read.broken.length, understanding:J.understanding, hiddenIntent:!!J.hidden,
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    forced, route:J.route, block:J.block, acts:[], confirms:[], stake:{...J.stake}, difficulty:J.dc, result:J.result,
    rec, auto:false, expr:J.expr, costs:[], hpRisk:[], ask:J.ask,
    effects:J.effects, great:J.great, fail:J.fail, critical:J.critical, side:side && {id:side.id,name:side.name} };
  // 裁判报的暗轨代号：只留本幕此刻确实还开着的（闭集之外、已达成的、别的幕的一律丢掉）
  { const okKeys = [...openTracks(S, sc).map(t => t.key), ...(allyOpen(S, sc) ? [sc.tracks.ally.key] : [])]; plan.tracks = [...new Set((J.tracks || []).filter(k => okKeys.includes(k)))]; for (const k of (J.tracks || [])) if (!okKeys.includes(k)) note(`track:${k}`, "blocked", "不是本幕此刻还开着的暗线"); }

  // 裁判报的好感影响：只留对主对象、档位在闭集内、依据确是原话连续片段的一条；其余归零并记进核账对照
  plan.impact = null;
  if (AFF_JUDGE) {
    if (!J.impacts) note("impacts", "blocked", "裁判没有给出 impacts，按无影响处理");
    for (const x of (J.impacts || [])) {
      if (x.id && x.id !== npc) return fault(`p_impacts 的对象「${x.id}」不是本幕主对象`);
      const why = !x.id ? "缺少对象" : !Number.isInteger(x.tier) || Math.abs(x.tier) > AFF_JUDGE.maxAbsTier ? "档位不在闭集内" : x.tier === 0 ? "" : !locate(read, x.ev).length ? "依据不是原话里的连续片段" : plan.impact ? "每人每回合最多一条" : "";
      if (why) note(`impact:${x.id || "∅"}`, "blocked", why);
      else if (x.tier !== 0) plan.impact = { id: npc, tier: x.tier, ev: x.ev.slice(0, AFF_JUDGE.evidenceChars) };
    }
  }

  // —— 言行：整段原文先定位（一处原文只归一条），定位到了才按原文范围截出展示用的文字 ——

  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const tiers = J.route === "check" ? OUTCOMES : [forced ? "fail" : "success"];
  // 消息与普通言行只在展示和传递渠道上有别，引用、确认和账本操作共用同一份记录。
  for (const a of [...J.acts, ...turn.messages]) {
    const { type, ref } = a;
    const possible = tiers.some(k => outcomeAt(a, k) === "done");
    if (!type) return fault("b_acts 里有一条 b_type 不在约定的类型之内");
    const text = a.text;
    // 引号里的字只作台词：不能单独发动动作，也不凭写下就成为事实。没配好的引号按玩家在读法卡上选的读
    const quoted = a.at.quoted || (a.at.broken && chosen.quote === "speech");

    const F = S.facts.find(f => f.id === ref), P = S.props[ref]?.adhoc && !readableRecord(S.props[ref].protocol) ? null : S.props[ref];
    const act = { id: a.id, outcome: a.outcome, literal: a.literal, class: a.class, variant: a.variant, when: a.when, channel: a.channel, to: a.to, witnesses: a.witnesses, type, text, ref: "", prop: null, newProp: null, truthAt: "na", fact: null, offer: null, commit: null, at: { start: a.at.start, end: a.at.end, quoted, paired: a.at.quoted } };
    if (a.internal) {
      plan.messages.push({ ...act, internal: true });
      continue;
    }
    const key = type + ":" + ref;
    if (revocable(type) && opts.withheld?.includes(key)) {
      act.withheld = true;
      note("act:" + key, "blocked", "玩家已撤回，不能作为效果依据");
    }
    if (type === "give" && possible && a.to.length !== 1) return fault(a.id + " 交付须指定唯一接收对象");
    if (type === "show" || type === "give") {
      if (F) {
        act.fact = F.id; act.ref = F.id;
        const id = `${type}:${F.id}`;
        if (!act.withheld && possible && (type === "give" || a.literal || !(F.shownTo || []).includes(npc))) plan.confirms.push({ id, kind: type, optional: true, label: type === "show" ? `当面出示〔${F.label}〕？` : `把〔${F.label}〕交到${audienceOf(S, sc).name(a.to[0])}手里？`, decline: type === "show" ? "先不拿出来" : "先不交出去" });
      }
    }
    if (type === "deed" && F && F.kind === "ability" && F.holder === HERO) act.fact = F.id;
    if (type === "claim_hold") {
      if (F && F.holder === HERO && F.exists && (F.kind === "item" || F.kind === "doc")) { act.prop = `hold:${F.id}`; act.truthAt = "true"; act.ref = F.id; }
      else { act.newProp = { text, hold: null, truth: "unknown" }; act.truthAt = "unknown"; }
    } else if (type === "claim") {
      if (P) { act.prop = P.id; act.truthAt = truthNow(S, P.id); act.ref = P.id; }

      else if (F && F.exists) { act.prop = (F.proves || [])[0] || null; act.truthAt = "true"; act.ref = F.id; if (!act.prop) act.newProp = { text: F.text, truth: "true" }; }
      else { act.newProp = { text: text || "他声称某事", truth: "unknown" }; act.truthAt = "unknown"; } // 账本没记载 ≠ 假
    } else if (type === "promise") { act.truthAt = "future"; }
    else if (type === "accept") {
      const open = S.offers.filter(o => o.state === "open" && o.by === npc);
      const O = open.find(o => o.id === ref);

      if (O && possible) { act.ref = act.offer = O.id; plan.confirms.push({ id: `deal:${O.id}`, kind: "deal", optional: false, label: `确认成交：${sc.deal.topic}，分你${cheng(O.share)}${O.text ? `；${name}的条件：${O.text}` : ""}`, sheet: dealSheet(S, sc, O) }); }
    } else if (type === "confess") {
      if (P) act.ref = P.id;
      if (P && possible && !act.withheld) { act.prop = P.id; plan.confirms.push({ id: `confess:${P.id}`, kind: "confess", optional: true, label: `向${name}说破${quote(S, P.id)}的实情（说出口就收不回）？`, decline: "点到为止" }); }

    } else if (type === "fulfil") {
      const mine = S.commits.filter(c => readableRecord(c.protocol) && c.by === HERO && (c.state === "pending" || c.state === "due"));
      const Cm = mine.find(c => c.id === ref);
      if (Cm) act.ref = act.commit = Cm.id;
    }
    if (turn.messages.includes(a)) plan.messages.push(act);
    else plan.acts.push(act);
  }

  // 不同骰档可引用同一物件或报价，确认一次。各档预览按实际执行顺序核对持有人与报价状态。
  plan.confirms = plan.confirms.filter((c, i, all) => all.findIndex(x => x.id === c.id) === i);
  const said = plan.acts.find(a => a.type === "demand") || plan.acts.find(a => !a.withheld && isSpeech(a.type));
  plan.topic = said ? quoteOf(said.text,28) : "";
  const items = new Map([...plan.acts, ...plan.messages].map(a => [a.id, a]));
  const conditional = new Set();
  for (const a of items.values()) {
    if (delayed(a.when)) conditional.add(a.id);
    if (["after", "on_success"].includes(a.when?.kind) && !items.has(a.when.refAct))
      return fault(a.id + " 等待的行动不存在：" + a.when.refAct);
  }
  const codes = consCodes(S,sc).codes;
  const sources = new Map();
  const discard = (e, reason, stage) => {
    const { item, original } = sources.get(e);
    rec.push(droppedEffect(item, original, reason, stage));
  };
  for (const [tier, key] of Object.entries(effectForTier)) {
    const active = plan.route === "check" || tier === tiers[0];
    const beliefs = new Map();
    const issue = e => {
      if (conditional.size && typeof e.act !== "string") return "有条件言行时逐条填写 f_act，独立效果填空串";
      const bound = items.get(e.act);
      if (bound?.withheld || (e.op === "belief" && items.get(e.target)?.withheld))
        return "效果引用了玩家已撤回的言行：" + (e.act || e.target);
      if (bound && outcomeAt(bound, tier) === "skipped") return tier + " 效果绑定了未发生的言行 " + e.act;
      if (e.act && !conditional.has(e.act)) return `f_act「${e.act}」不是本手的条件言行`;
      if (!need.ops.includes(e.op)) return "本幕没有该操作：" + e.op;
      const why = effectFault(S, sc, e, plan.topic);
      if (why) return tier + " " + e.op + why;
      if (e.op === "belief") {
        if (!LV.includes(e.value)) return "belief 认知档位错误";
        let key = "text:" + e.text;
        if (![npc,name,"对方"].includes(e.target)) {
          const claim = items.get(e.target);
          if (!claim?.prop && !claim?.newProp) return `belief 引用的主张「${e.target}」不存在`;
          if (outcomeAt(claim, tier) !== "done") return "belief 引用了未完成的主张 " + e.target;
          if ((e.act || "") !== (delayed(claim.when) ? claim.id : "")) return "belief 的 f_act 与主张时序不一致";
          key = claim.prop || claim.id;
        }
        if (beliefs.has(key) && beliefs.get(key) !== e.value) return tier + " 同一主张的 belief 冲突：" + e.target;
        beliefs.set(key, e.value);
      }
      if (e.op === "constraint" && !Object.hasOwn(codes,e.target)) return `约束「${e.target}」不存在`;
      if (active && e.op === "pact" && sc.caps.pact && !plan.confirms.some(c=>c.id==="pact"))
        plan.confirms.push({id:"pact",kind:"pact",optional:false,label:sc.caps.pact.label});
      if (e.op === "constraint") {
        const x = consNow(S,sc).find(x => x.id === codes[e.target]);
        if (!x || (["warn","breach"].includes(e.value) && !x.p.breach)) return "约束操作缺少对应配置";
        if (active && e.value === "breach" && !plan.confirms.some(c=>c.id==="breach"))
          plan.confirms.push({id:"breach",kind:"breach",optional:false,final:true,label:x.p.breach.confirm || "确认可能进入终局？"});
      }
    };
    const seen = new Set();
    plan[key] = plan[key].filter((e, i) => {
      sources.set(e, J.origins?.[key]?.[i] || { item:effectFields[key] + "[" + i + "]", original:e });
      const why = issue(e);
      if (why) { discard(e, why, "plan"); return false; }
      const signature = JSON.stringify([e.op, e.target, e.value, e.text, e.ttl, e.act ?? ""]);
      if (seen.has(signature)) return false;
      seen.add(signature);
      return true;
    });
  }
  for (const a of items.values()) {
    if (a.withheld && tiers.some(k => outcomeAt(a, k) !== "skipped"))
      return fault(a.id + " 已撤回，i_outcome 应填 skipped");
  }
  // 动态代价（如余额不足、重复攻击）只能在执行时发现。剔除该项后用全新副本重演本档。
  try {
    const sk = plan.stake;
    plan.dc = computeDC(S, sc, plan);
    const sim = tier => {
      for (;;) {
        try {
          return commitAction(clone(S), sc, plan, { preview: true, confirms: Object.fromEntries(plan.confirms.map(c => [c.id, true])) }, plan.route === "check" ? tier : null);
        } catch (err) {
          if (!(err instanceof Pre) || !sources.has(err.effect)) throw err;
          discard(err.effect, err.message, "preview");
          sources.delete(err.effect);
          // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
          const list = effectsFor(plan, forced ? "fail" : tier);
          list.splice(list.indexOf(err.effect), 1);
        }
      }
    };
    const ok = sim("success");

    for (const r of ok.rec) rec.push(r);
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    plan.preview = forced ? { success: [], fail: ok.lines } : { success: ok.lines };
    if (plan.route !== "check") { plan.costs = costLines(sc, ok.cost); return { plan }; } // 免骰也先展示裁判指定的代价
    const great = sim("great"), fail = sim("fail"), crit = sim("crit_fail");
    plan.preview.great = great.lines;
    plan.preview.fail = fail.lines;
    plan.preview.critFail = crit.lines;

    // 四档各自的最终风险：追兵这一拍的直接攻击（至多一次）。任何一档会挨打都先上卡
    const tiers = [["great", great], ["success", ok], ["fail", fail], ["crit_fail", crit]];
    const risk = tiers.map(([tier, x]) => ({ tier, kind: x.cost.attack ? x.cost.attack.kind : "", max: x.cost.attack ? x.cost.attack.max : 0 }));
    plan.hpRisk = risk.some(x => x.max) ? risk : [];
    // 险情等独立代价单列，不并进追兵的那一下：四档一样的写一句，不一样的逐档写
    // 死气倒冲同样是独立的一笔（实扣气血、经脉受损）：与追兵的那一下、险情波及各列各的
    const each = (line) => { const l = tiers.map(([, x]) => line(x.cost)); return l.every(t => t === l[0]) ? (l[0] ? [`不论成败，这一息你${l[0]}。`] : []) : tiers.map(([tier], i) => (l[i] ? `${TIER_LABEL[tier]}：你${l[i]}。` : "")).filter(Boolean); };
    plan.costs = [...each(c => c.qi ? `会遭死气倒冲，最多损失 ${c.qi.max} 点气血` : ""),
      ...each(c => c.hazard ? `会被险情波及，最多损失 ${c.hazard.max} 点气血` : ""),
      ...each(c => c.spell ? `消耗 ${c.spell} 份资粮` : "")];
    plan.auto = opts.alwaysCard === false && !plan.confirms.length && !plan.hpRisk.length && !plan.costs.length && sk.risk === "low";
    return { plan };
  } catch (e) {
    if (e instanceof Pre) return fault(e.message);
    throw e;
  }
}

// 对未配对引号或模型给出的多个渠道候选分别生成预览。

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
  const mine = S.commits.filter(c => readableRecord(c.protocol) && c.by === HERO && publicPromise(c, sc.npc) && c.state === "pending").map(c => c.text);
  return { 标的: sc.deal.topic, 分成: `程宗扬${cheng(O.share)}，${sc.npcName}${cheng(100 - O.share)}`, 对方条件: O.text || "无", 你的义务: mine.length ? mine.join("；") : "无", 报价编号: O.id };
}

// DC 为裁判给出的最终难度，程序只读取属性加值并执行骰子算术。
export function computeDC(S, sc, plan) {
  const dc = plan.difficulty, stat = plan.stake.stat;
  return {dc, publicDc:dc, base:dc, baseLabel:"裁判难度", stat, mod:HERO_MODS[stat] || 0, parts:[]};
}

// 判定交主仓四档（sceneModule/tiers 的 resolveCheck）＋切片阈值（mod-kit/slice8095/tuning.json）：自然 20 必大成功；自然 1 降一档；差值 +8 起大成功、−8 起大失败。
export const TIER_LABEL = { crit_fail: "大失败", fail: "失败", success: "成功", great: "大成功" };
export const isFail = (tier) => tier === "fail" || tier === "crit_fail";
export function tierOf(roll, mod, dc) {
  return SRC.resolveTier(roll, mod, dc, true);
}

// ======================== 原语：世界能怎么变（逐条过闸） ========================

function hurtNpc(S, sc, raw, ctx) {
  const n = S.world.npc, name = sc.npcName;
  const dmg = Math.min(Math.round(raw), Math.round(n.maxHp * TUNE.battle.hitMaxRatio)); // 境界差仍在：单击封顶
  const g = Math.min(n.guard, dmg), had = n.guard > 0;
  n.guard -= g;
  const before = n.hp;
  n.hp = Math.max(0, n.hp - (dmg - g));
  if (raw > dmg) ctx.rec.push({ item: "damage", verdict: "fixed", reason: "单击伤害封顶（境界差）" });
  if (had && n.guard === 0) ctx.lines.push(`${name}的护体真气被破开。`);
  if (n.hp < before) ctx.lines.push(`${name}气血 ${before} → ${n.hp}。`);
}

function applyEffect(S, sc, e, ctx) {
  const npc = sc.npc, name = sc.npcName, w = S.world;
  const who = (t) => (t === npc || t === name || t === "对方" ? npc : t === HERO || t === "程宗扬" || t === "他" || t === "自己" ? HERO : null);
  const drop = reason => { throw new Pre(e.op + "：" + reason); };
  switch (e.op) {
    case "strike": {
      const k = strikeOf({kind:e.value, pursuit:TUNE.pursuit});
      if (!k || ctx.attack) return drop("攻击代号错误或重复");
      const before = S.hero.hp;
      S.hero.hp = Math.max(Math.min(before,TUNE.pursuit.hpFloor), before-k.max);
      ctx.events.push({kind:"attack",target:npc});
      ctx.attack = {...k,loss:before-S.hero.hp};
      return;
    }
    case "hazard_hit": {
      if (!Object.hasOwn(HAZARDS,e.value) || ctx.cost.hazard) return drop("险情代号错误或重复");
      const before = S.hero.hp, max = TUNE.battle.hazardDamage;
      S.hero.hp = Math.max(Math.min(before,TUNE.pursuit.hpFloor),before-max);
      ctx.cost.hazard = {kind:e.value,max,loss:before-S.hero.hp};
      return;
    }
    case "spell":
      if (!["cast","spent"].includes(e.value)) return drop("未知术法操作");
      if (!Number.isFinite(S.hero.charges) || S.hero.charges < TUNE.communication.spellCost) return drop("资粮余额不足");
      S.hero.charges -= TUNE.communication.spellCost;
      ctx.cost.spell = (ctx.cost.spell || 0) + TUNE.communication.spellCost;
      if (e.value === "cast") S.spell = {target:npc,until:S.turn+TUNE.communication.spellTurns};
      return;
    case "escape": S.stageDone = true; ctx.lines.push("程宗扬脱出战场。"); return;
    case "passage": S.passage = {by:npc,turn:S.turn,used:false}; return;
    case "verify": ctx.verify = true; return;
    case "constraint": {
      const id = consCodes(S,sc).codes[e.target];
      const {p} = consNow(S,sc).find(x=>x.id===id);
      const state = consRW(S,id);
      switch (e.value) {
        case "cool": state.coolStage=S.stage; break;
        case "hint": {
          const hook = p.hooks[state.hook];
          if (hook && !ctx.preview) { state.hook++; ctx.lines.push(hook.line); if (hook.writer) ctx.reveal.push(hook.writer); }
          break;
        }
        case "warn": ctx.cost.warning=p.breach.warn.line; state.warned=true; ctx.lines.push(p.breach.warn.line); break;
        case "breach":
          if (ctx.yes("breach")) {
            const end=p.breach.ending;
            S.ended={kind:"breach",cons:id,title:end.title,text:end.text,image:end.image,turn:S.turn,stage:S.stage};
            ctx.lines.push(end.line);
          }
          break;
        default: return drop("未知约束操作");
      }
      return;
    }
    case "pact": {
      const g = sc.caps.pact;
      if (g && ctx.yes("pact")) {
        S.commits.push({ protocol:JUDGE_PROTO, id: nid(S, "C"), by: npc, to: HERO, kind: "pact", text: g.label, dependsOn: [...ctx.beliefIds], due: null, state: "fulfilled", known: [npc, HERO], at: { ...S.clock, turn: S.turn } });
        S.rel[npc].pact = g.label;
        ctx.lines.push(g.label);
      }
      return;
    }
    case "commit": {
      const kind = e.value;
      if (!STAKE_TIERS.includes(kind)) return drop("未知承诺档位");
      const text = e.text || ctx.plan.topic;
      if (!text) return drop("缺少承诺事项");

      // 只在实际触发后按履约对象、档位和有效事项去重，条件编号和时长不参与履约。
      const key = JSON.stringify([npc, HERO, kind, text]);
      if (ctx.commitKeys.has(key)) return;
      ctx.commitKeys.add(key);
      const ask = ctx.plan.ask || "favor";
      const c = { id: nid(S, "C"), by: npc, to: HERO, kind, ask, text, dependsOn: [...ctx.beliefIds], due: nextClock(S, sc), state: "pending", known: [npc, HERO], at: { ...S.clock, turn: S.turn, stage: S.stage } };
      c.protocol = JUDGE_PROTO; S.commits.push(c);

      ctx.lines.push(`${name}应下了他所求的「${c.text}」（${KIND_LABEL[kind]}）。`);
      return;
    }
    case "will": { // 态度：记在本回合那句有出处的原话名下；裁判只给档位，议题文字不采它的描写
      if (who(e.target) !== npc) return drop("对象不是在场的对方");
      const v = e.value, ask = ctx.plan.ask;
      if (!WILL.includes(v)) return drop("未知态度");

      const topic = topicKey(ctx.plan);
      (S.trustedWill ||= {})[topic] = JUDGE_PROTO; S.will[topic] = v; S.willAt = S.willAt || {}; S.willAt[topic] = S.stage;
      if (v === "愿配合") S.coop = { stage: S.stage, turn: S.turn, npc, ask, src: `will:${topic}` }; else if (v === "拒绝") S.coop = null;
      ctx.lines.push(`${name}对${topicRef(ctx.plan)}${{ 拒绝: "一口回绝", 观望: "不置可否，还在观望", 议价: "松动了几分，肯往下听", 愿配合: "有了回应，愿意顺着往下" }[v]}。`);
      return;
    }
    case "counter": {
      if (!sc.deal || who(e.target) !== npc) return drop("这一拍没有可还价的买卖");
      const share = Number(e.value);
      if (!e.value.trim() || !Number.isInteger(share) || share < 0 || share > 100) return drop("分成须为百分数");

      newOffer(S, sc, share, e.text, ctx);
      return;
    }
    case "belief": {
      if (who(e.target) !== npc || !e.text) return drop("对象或内容不明");
      const lv = e.value;
      if (!LV.includes(lv)) return drop("认知档位错误");

      const pid = nid(S, "Q"); S.props[pid] = { id: pid, text: e.text, truth: "unknown", heroKnows: true, protocol:JUDGE_PROTO, adhoc: true };
      const b = setBelief(S, npc, pid, lv, null); ctx.beliefIds.push(b.id); ctx.newBeliefs.push(b.id);
      ctx.lines.push(`${name}${LV_LABEL[lv]}：${e.text}。`);
      return;
    }
    case "beat": {
      const t = beatText(e.text);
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
      if (!["delay","block"].includes(e.value)) return drop("未知查证操作");

      const k = S.checks.find(c => c.by === npc && c.state === "pending");
      if (!k) return drop("没有可更新的查证记录");
      if (e.value === "delay") { k.due = fromOrd(ord(k.due) + TUNE.social.verifyDelaySlots); ctx.notes.push("对方的查证被拖住了，回音会晚一些。"); }
      else { k.state = "blocked"; ctx.notes.push("对方派去查证的人被拦下了。"); }
      ctx.lines.push(`程宗扬设法绊住了${name}派去查证的人。`);
      return;
    }
  }
  if (!w) return drop("此地不是战场");
  const zone = (z) => (Object.hasOwn(w.zones,z) ? z : Object.keys(w.zones).find(k => w.zones[k].name === z) || null);

  switch (e.op) {
    case "move": {
      const p = who(e.target), z = zone(e.value);
      if (!p || !z) return drop("去向不明");
      if (p === npc) {
        if (z === w.pos[npc]) return;
        if (w.pos[HERO] === z) ctx.events.push({kind:"enter",target:npc});

        w.pos[npc] = z; ctx.lines.push(`${name}被引到了${w.zones[z].name}。`); fireTriggers(S, sc, npc, z, ctx);
        return;
      }

      w.pos[HERO] = z; ctx.lines.push(`程宗扬到了${w.zones[z].name}。`);
      return;
    }
    case "object": {
      const o = Object.hasOwn(w.objects,e.target) ? w.objects[e.target] : Object.values(w.objects).find(x => x.name === e.target);
      if (!o) throw new Pre(`这里没有「${e.target}」这件东西`);

      if (!["moved","used","destroyed"].includes(e.value.split(":")[0])) return drop("未知物件操作");
      if (e.value.startsWith("moved")) {
        const z = zone(e.value.split(":")[1] || "");
        if (!z) throw new Pre("要把它挪去哪里不明");

        o.zone = z; ctx.lines.push(`〔${o.name}〕被挪到了${w.zones[z].name}。`);
      } else {
        // used:区域／destroyed:区域 ＝ 扔了出去：状态与落点一并落账（不带区域的写法照旧，只改状态）
        const [val, to] = String(e.value).split(":"), aim = to ? zone(to) : null, z = aim;
        o.state = val === "used" ? "used" : "destroyed";
        if (z) { o.zone = z; ctx.lines.push(`${o.name}被扔到了${w.zones[z].name}，${o.state === "used" ? "已经用掉" : "已经毁了"}。`); } // 不加〔〕：前端结果条会把〔…〕当制作备注剔掉，物件名就看不见了
        else ctx.lines.push(`〔${o.name}〕${o.state === "used" ? "用掉了" : "毁了"}。`);
      }
      return;
    }
    case "exit": {
      const x = Object.hasOwn(w.exits,e.target) ? w.exits[e.target] : Object.values(w.exits).find(v => v.name === e.target);
      if (!x) return drop("没有这条通路");

      if (!["blocked","open"].includes(e.value)) return drop("未知通路状态");
      x.state = e.value;
      ctx.lines.push(`${x.name}${x.state === "open" ? "打开了" : "被封死了"}。`);
      return;
    }
    case "sight": {
      const z = zone(e.target);
      if (!z) return drop("区域不明");

      w.zones[z].sight = { ttl: e.ttl ?? 1, fresh: true }; ctx.lines.push(`${w.zones[z].name}一带视线受阻。`);
      return;
    }
    case "hazard": {
      const z = zone(e.target);
      if (!z || !Object.hasOwn(HAZARDS,e.value)) return drop("区域或险情种类不明");

      w.zones[z].hazard = { kind: e.value, ttl: e.ttl ?? 2, fresh: true };
      ctx.lines.push(`${w.zones[z].name}起了${HAZARDS[e.value]}，一时进不得人。`);
      return;
    }
    case "qi_absorb": {
      const q = w.qi;
      if (q.field <= 0) throw new Pre("此地没有死气可吸");
      const [amount, backlash] = e.value.split("_");
      if (!["safe","over","all","over_backlash","all_backlash"].includes(e.value)) return drop("未知吸纳档位");
      const cap = safeCap(S), room = Math.max(0, cap - q.held);
      const target = { safe: room, over: room + Math.ceil((q.overCap - cap) * TUNE.battle.qi.overFraction), all: Math.max(0, q.overCap - q.held) }[amount];
      const take = Math.min(q.field, target), over = Math.max(0, q.held + take - cap);
      q.held += take; q.field = amount === "all" ? 0 : q.field - take;
      ctx.lines.push(`程宗扬吸纳了死气${over > 0 ? "，已超出稳妥的分量" : "，仍在稳妥的分量之内"}${amount === "all" ? "；余下的死气散逸一空" : ""}。`);
      if (backlash && over > 0) {
        // 倒冲是这一手确定要付的代价：单记一笔（预告与实扣读的是这同一笔），与追兵的那一下、险情波及分列
        const B = TUNE.battle.qiBacklash, back = Math.round(over * B.hpRatio * (isFail(ctx.tier) ? B.failMult : 1)), hp0 = S.hero.hp, m0 = S.hero.meridian;
        S.hero.meridian = Math.min(TUNE.battle.qi.meridianMax, m0 + (over > B.heavyOver ? B.meridianHeavy : B.meridianLight)); S.hero.hp = Math.max(TUNE.battle.qi.hpFloor, hp0 - back);
        const q0 = ctx.cost.qi || { max: 0, loss: 0, meridian: 0 }; // 同一手不止一笔倒冲：逐笔累加，预告上限、回执与实扣是同一个总数
        ctx.cost.qi = { max: q0.max + back, loss: q0.loss + hp0 - S.hero.hp, meridian: q0.meridian + S.hero.meridian - m0 };
        ctx.lines.push(`死气倒冲经脉，程宗扬气血翻涌，经脉受损。`);
      }
      return;
    }
    case "qi_release": {
      const q = w.qi;
      if (q.held <= 0) throw new Pre("体内没有蓄着的死气可放");
      if (!["quarter","half","all"].includes(e.value)) return drop("未知释放档位");
      const amt = Math.max(1, Math.round(q.held * TUNE.battle.qi.release[e.value]));
      q.held -= amt; ctx.qiPower += amt * TUNE.battle.qi.power;
      ctx.lines.push(`程宗扬放出了体内${{ quarter: "一小股", half: "一半", all: "全部" }[e.value]}死气。`);
      return;
    }
    case "damage": {
      if (!Object.hasOwn(TUNE.battle.damage,e.value)) return drop("伤害档位非法");

      if (who(e.target) !== npc) return drop("伤害对象代号错误");

      const up = w.npc.status.some(s => TAGS[s.tag] && TAGS[s.tag].dmgUp) ? TUNE.battle.damageUp.offBalance : 1;
      hurtNpc(S, sc, (TUNE.battle.damage[e.value] + ctx.qiPower) * up * (ctx.tier === "great" ? TUNE.battle.damageUp.great : 1), ctx);
      ctx.qiPower = 0;
      return;
    }
    case "status": {
      const p = who(e.target);
      if (!p || !Object.hasOwn(TAGS,e.value)) return drop("对象或状态不在可用之列");
      if (p === HERO) return drop("这种状态只落在对方身上");

      const ttl = e.ttl ?? 1;
      w.npc.status = w.npc.status.filter(s => s.tag !== e.value); w.npc.status.push({ tag: e.value, ttl, fresh: true });
      ctx.lines.push(`${name}一时${e.value}。`);
      return;
    }
    case "tactic": {
      if (who(e.target) !== npc) return drop("对象不是在场的对方");
      const v = e.value;
      if (!TACTICS.includes(v)) return drop("未知战术");

      w.npc.tactic = v;
      if (v === "withdraw") S.stageDone = true;
      ctx.lines.push({ guard: `${name}转攻为守。`, hesitate: `${name}手上缓了一缓。`, search: `${name}失了他的踪迹。`, withdraw: `${name}抽身退走。`, pursue: `${name}紧追不舍。` }[v]);
      return;
    }
    case "trigger": {
      const z = zone(e.value), effect = triggerEffect(e.text);
      S.triggers.push({ id: nid(S, "T"), who: npc, zone: z, effect, ttl: e.ttl ?? 2, fresh: true });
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
    // 重放布设时已经通过校验的操作。
    const sub = { ...ctx, rolled: true, tier: "success" };
    applyEffect(S, sc, t.effect, sub);
  }
}

function newOffer(S, sc, share, text, ctx) {
  for (const o of S.offers) if (o.state === "open") o.state = "superseded";
  const o = { id: nid(S, "O"), by: sc.npc, share, text, state: "open", dependsOn: [...ctx.beliefIds], at: { ...S.clock } };
  S.offers.push(o);
  const line = `${sc.deal.topic}，分给程宗扬${cheng(share)}`;
  ctx.lines.push(`${sc.npcName}的报价（${o.id}）：${line}${o.text ? `；条件：${o.text}` : ""}。`); ctx.must.push(line);
  return o;
}

// ======================== 结算：唯一的写入口。纯代码、无随机；tier 由调用方给（真掷或重放） ========================

const effectForTier = { success:"effects", great:"great", fail:"fail", crit_fail:"critical" };
const effectsFor = (plan, tier) => plan[effectForTier[tier || "success"]];
const dropsOf = plan => plan.rec.filter(x => x.verdict === "dropped");

export function commitAction(S, sc, plan, choice, tier) {
  const npc = sc.npc, name = sc.npcName, st = stageOf(S, sc), r = S.rel[npc];
  if (plan.confirms.some(c => revocable(c.kind) && choice.confirms[c.id] === false))
    throw new Pre("出示、交付或坦白已撤回，须用玩家的实际选择重新判定");
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  const rolled = !plan.forced && tier != null;
  if (plan.forced) tier = "fail";
  // 可选项缺省算同意；必选项（成交、关系跃迁、反噬结局）要明确的 true 才算
  const yes = (id) => { const c = plan.confirms.find(x => x.id === id); return c && !c.optional ? choice.confirms[id] === true : choice.confirms[id] !== false; };
  const ctx = { plan, rolled, tier, events: [], public: [], lines: [], notes: [...plan.personal], must: [], rec: [], beliefIds: [], newBeliefs: [], reveal: [], gained: [], tips: [], consNote: [], qiPower: 0, attack: null, withheld: new Set(), cost: { coop: false, aff: 0, cool: false, hazard: null, qi: null } };
  const pre = exprSnap(S, sc);
  S.turn += 1; S.stageTurns += 1;
  if (S.spell && S.spell.until <= S.turn) delete S.spell;
  if (S.passage && S.passage.turn < S.turn) delete S.passage;
  const band = tier || "success";
  const effects = effectsFor(plan, tier);
  ctx.commitKeys = new Set();
  ctx.preview = !!choice.preview;
  if (!ctx.preview) ctx.rec.push(...dropsOf(plan));
  ctx.yes = yes;
  ctx.lines.push(plan.result[band]);
  const record = (a, i) => {
    const type = a.type;
    const F = a.fact && S.facts.find(f => f.id === a.fact);
    const outcome = outcomeAt(a, band);
    if (a.internal) {
      const status = outcome === "skipped" ? "unsettled" : outcome;
      S.acts.push({ id: nid(S, "A"), t: S.turn, at: { ...S.clock }, ...receipt(a, status),
        reason: "", type, text: "", ref: "", prop: null, evidence: "none", truthAt: "na" });
      if (outcome === "done" && ["thought","memory","silence"].includes(a.channel))
        ctx.notes.push(`${MEDIUM[a.channel]}，未出口。`);
      return;
    }
    if (a.withheld || outcome !== "done") {
      const status = a.withheld ? "withheld" : outcome === "failed" ? "failed" : "unsettled";
      if (i >= 0) ctx.withheld.add(i);
      if (a.withheld) ctx.lines.push(type === "confess" ? "程宗扬点到为止。" : "程宗扬没有拿出物件。");
      S.acts.push({ id: nid(S, "A"), t: S.turn, at: { ...S.clock }, ...receipt(a, status), type,
        text: a.channel === "private" ? "" : a.text, ref: a.ref, prop: null, evidence: "none", truthAt: "na" });
      return;
    }
    let evidence = isSpeech(type) ? "verbal" : "acted";
    if (F && ["show","give","deed"].includes(type)) {
      if (type === "give" && F.holder !== HERO) throw new Pre(a.id + " 重复交付已转手物件 " + F.id);
      evidence = type === "give" ? "handed" : "shown";
      for (const who of a.witnesses) if (!F.shownTo.includes(who)) F.shownTo.push(who);
      if (type === "give") F.holder = a.to[0];
    }
    let pid = a.prop;
    if (!pid && a.newProp && (type === "claim" || type === "claim_hold")) { pid = nid(S, "Q"); S.props[pid] = { id: pid, text: a.newProp.text.replace(/[。！？.!?]+$/, ""), said: a.newProp.text === a.text, truth: a.newProp.truth, heroKnows: true, protocol:JUDGE_PROTO, adhoc: true, ...(type === "claim_hold" ? { hold: null } : {}) }; }
    else if (pid && pid.startsWith("hold:")) pid = propFor(S, pid, `他手里有${(S.facts.find(f => f.id === a.ref) || {}).label || "此物"}`, a.ref);
    const A = { id: nid(S, "A"), t: S.turn, at: { ...S.clock }, ...receipt(a, isSpeech(type) ? "said" : "done"), type, text: a.text, ref: a.ref, prop: pid || null, evidence, truthAt: a.truthAt };
    A.visible = isSpeech(type) ? a.text : evidence === "shown" || evidence === "handed" ? F.label : "";
    S.acts.push(A);
    if (i < 0) dispatch(S, sc, a, ctx, A);
    if (pid && ["claim","claim_hold","confess"].includes(type)) {
      const lv = effects.find(e => e.op === "belief" && e.target === a.id && (!e.act || e.act === a.id))?.value;
      if (lv) {
        if (!LV.includes(lv)) throw new Pre("认知档位错误");
        const b = setBelief(S, npc, pid, lv, A.id, true); b.claimAt = { ...S.clock }; b.truthAt = a.truthAt;
        ctx.newBeliefs.push(b.id);

        if (a.truthAt === "false" && !S.props[pid].heroBlind) ctx.notes.push(`你自己清楚：「${txt(a.text, 30).replace(/[。！？.!?]+$/, "")}」并无其事。`);
      }
      if (lv) ctx.beliefIds.push(getBelief(S, npc, pid).id);
    }
    if (type === "promise") promiseOf(S, sc, a.literal || a.text, A, ctx);
    if (type === "confess" && a.prop && yes(`confess:${a.prop}`)) {
      const b = getBelief(S, npc, a.prop);
      if (b) b.confessed = true;
      r.lies += 1;
      if (sc.heroAs && sc.heroAs.prop === a.prop) S.identityKnown = true;
    }
    if (type === "fulfil" && a.commit) { const c = S.commits.find(x => x.id === a.commit); c.state = "fulfilled"; if (publicPromise(c, npc)) ctx.lines.push(`程宗扬兑现了许诺：${c.text}。`); }
    if (type === "accept" && a.offer) {
      if (yes(`deal:${a.offer}`)) {
        const O = S.offers.find(o => o.id === a.offer);
        if (O.state !== "open") throw new Pre(a.id + " 重复成交或引用已失效报价 " + O.id);
        O.state = "sealed";
        for (const c of S.commits) if (c.kind === "deal" && c.state === "pending") c.state = "superseded";
        S.deal = { offer: O.id, share: O.share, baseShare: S.deal ? S.deal.share : sc.deal.npcOpen, dependsOn: [...O.dependsOn] };
        S.commits.push({ protocol:JUDGE_PROTO, id: nid(S, "C"), by: npc, to: HERO, kind: "deal", text: `${sc.deal.topic}分程宗扬${cheng(O.share)}`, dependsOn: [...O.dependsOn], due: nextClock(S, sc), state: "pending", known: [npc, HERO], at: { ...S.clock, turn: S.turn } });
        addFact(S, "event", `程宗扬与${name}成交：${sc.deal.topic}，程宗扬得${cheng(O.share)}`, ["all"], `deal:${O.id}`);
        ctx.lines.push(`成交落定：${sc.deal.topic}，程宗扬得${cheng(O.share)}。`); ctx.must.push(`分给程宗扬${cheng(O.share)}`);
      }
    }
  };

  // 先执行独立项，再按回执触发条件项。每项至多运行一次，允许事件与前项形成链。
  const items = [...plan.messages, ...plan.acts].sort((a,b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const pending = new Set(items);
  const fired = new Set();
  const apply = (id) => {
    for (const e of effects) {
      if ((e.act || "") !== id) continue;
      if (e.op === "belief" && items.some(a => a.id === e.target)) continue;
      try { applyEffect(S,sc,e,ctx); }
      catch (err) {
        if (err instanceof Pre) err.effect = e;
        throw err;
      }
    }
  };
  const run = a => {
    pending.delete(a);
    record(a, plan.acts.indexOf(a));
    if (a.withheld || outcomeAt(a, band) === "skipped") return false;
    fired.add(a.id);
    return true;
  };
  const drain = () => {
    let previous;
    do {
      previous = pending.size;
      for (const a of pending) if (ready(S, ctx, a.when)) {
        if (run(a)) apply(a.id);
      }
    } while (pending.size < previous);
  };
  for (const a of pending) if (!delayed(a.when)) run(a);
  apply("");
  drain();
  if (S.world && !st.social && !S.ended) npcStep(S, sc, plan, ctx);
  if (!S.ended) drain(); // 援军等幕内事件
  if (!choice.preview) {
    settleTracks(S,sc,plan,tier,ctx);
    settleImpact(S,sc,plan);
  }

  const affBound = settleAff(r, pre.affinity);
  const dAff = r.affinity - pre.affinity;

  // 裁判选择查证，时限取场景配置。
  const v = sc.traits.verify;
  if (ctx.verify && v) for (const bid of new Set(ctx.newBeliefs)) {
    const b = S.beliefs.find(x => x.id === bid);
    if (!b || S.checks.some(k => k.prop === b.prop && k.state === "pending")) continue;

    const due = v.stage != null ? sc.stages[Math.min(v.stage, sc.stages.length - 1)].clock : fromOrd(ord(S.clock) + v.slots);
    S.checks.push({ id: nid(S, "K"), by: npc, prop: b.prop, belief: b.id, means: v.means, due, state: "pending", at: { ...S.clock } });
  }

  // 结果条的显性提示（不进执笔的【已定】）：好感升降、追兵这一下的实扣。保底没掉血的不报损失
  const hzd = ctx.cost.hazard;
  const qib = ctx.cost.qi, later = ((ctx.attack && ctx.attack.loss) || 0) + ((hzd && hzd.loss) || 0); // 倒冲先于追兵的那一下与险情波及
  // 触顶／触底：截成 0 的也报一条（实得按这一拍的净变化）
  const boundTip = affBound ? [affBoundTip(name, affBound, dAff)] : [];
  const tips = [...(dAff ? [`${name}好感 ${dAff > 0 ? "+" : "-"}${Math.abs(dAff)}（现为 ${r.affinity}）`] : []), ...boundTip, ...ctx.tips, ...(qib && (qib.loss || qib.meridian) ? [`死气倒冲，气血 -${qib.loss}（现为 ${S.hero.hp + later}），经脉受损`] : []), ...(ctx.attack && ctx.attack.loss ? [`气血 -${ctx.attack.loss}（现为 ${hzd ? S.hero.hp + hzd.loss : S.hero.hp}）`] : []), ...(hzd && hzd.loss ? [`被${HAZARDS[hzd.kind]}波及，气血 -${hzd.loss}（现为 ${S.hero.hp}）`] : [])];
  S.ver += 1;
  S.expr = exprFor(S, sc, plan, tier, pre);
  // cost＝这一拍在「耗一回合」之外确定要付的代价：预告（判定卡）与落定读的是同一次结算
  // shown＝交给执笔的「所言所为」：按这一拍实际发生的写（没拿出来的东西不写成递了出去）
  return { lines: ctx.lines, notes: [...new Set(ctx.notes)], must: ctx.must, rec: ctx.rec, tier, tips, aff: { delta: dAff, now: r.affinity }, reveal: ctx.reveal, gained: ctx.gained, consNote: ctx.consNote, ended: !!S.ended, cost: { ...ctx.cost, attack: ctx.attack }, fact: ctx.fact || null, events: ctx.events, receipts: S.acts.filter(a => a.t === S.turn).map(({actId, by, to, channel, witnesses, outcome, delivered, understood, obeyed, reason}) => ({actId, by, to, channel, witnesses, outcome, delivered, understood, obeyed, reason})),
    shown: [...ctx.public, shownOf(plan, ctx.withheld, npc, fired)].filter(Boolean).join("；") || "一息过去，没有可回应的言行" };
}

const attackLabel = (name, kind) => ({
  riposte: `${name}会反手一击`,
  counter: `${name}会趁势反制`,
  expose: `暴露在${name}的攻击下`,
})[kind];

function costLines(sc, cost) {
  const name = sc.npcName, L = [];
  if (cost.attack) L.push(`${attackLabel(name, cost.attack.kind)}，最多损失 ${cost.attack.max} 点气血。`);
  if (cost.qi) L.push(`吸进来的死气超出了稳妥的分量，会倒冲经脉：最多损失 ${cost.qi.max} 点气血，经脉受损。`);
  if (cost.hazard) L.push(`你身在${HAZARDS[cost.hazard.kind]}中，这一息还会被波及，最多损失 ${cost.hazard.max} 点气血。`);
  if (cost.warning) L.push(cost.warning);
  if (cost.spell) L.push(`施术消耗 ${cost.spell} 份资粮。`);

  return L;
}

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
export function exprFor(S, sc, plan) {
  return plan.expr || normExpr(S.expr);
}

function propFor(S, key, text, factId) {
  if (!S.props[key]) S.props[key] = { id: key, text, truth: "true", hold: factId, heroKnows: false };
  return key;
}

// 湖畔的收束（援军赶到、对方负伤退走）：正常打到那一回合由 npcStep 触发；玩家提前换幕时由 nextStage 补结算。伤势数值与「负伤」的说法保持一致
function alliesArrive(S, sc, st, lines) {
  const n = S.world.npc;
  S.alliesCame = true; n.tactic = "withdraw"; S.stageDone = true;
  if (n.hp >= n.maxHp) n.hp = Math.round(n.maxHp * TUNE.battle.alliesHpRatio);
  addFact(S, "event", st.allies.text, ["all"], "anchor"); lines.push(st.allies.text);
}
function npcStep(S, sc, plan, ctx) {
  const w = S.world, n = w.npc, st = sc.stages[S.stage];
  // 先让上一回合留下的限时效果走一格；本回合新落的不走
  const tick = (x) => (x.fresh ? (delete x.fresh, true) : --x.ttl > 0);
  n.status = n.status.filter(tick);
  for (const z of Object.values(w.zones)) for (const k of ["sight", "hazard"]) if (z[k] && !tick(z[k])) delete z[k];
  S.triggers = S.triggers.filter(tick);

  if (st.allies && S.stageTurns >= st.allies.afterTurns && !S.alliesCame) { alliesArrive(S, sc, st, ctx.lines); ctx.events.push({ kind:"allies" }); }
}

// ======================== 时间推进：查证回执与已约定的到期事项 ========================

export function advanceTo(S, sc, clock) {
  const npc = sc.npc, name = sc.npcName, r = S.rel[npc], now = ord(clock), lines = [], priv = [], affBefore = r.affinity;
  S.clock = { ...clock };
  for (const k of S.checks.filter(k => k.state === "pending" && ord(k.due) <= now)) {
    const b = S.beliefs.find(x => x.id === k.belief), t = truthNow(S, k.prop), said = quote(S, k.prop);
    k.result = t; k.state = "done";
    if (b.truthAt === "false" && t === "true") priv.push(`${k.id}：此说当时为假，如今有物可验（弄假成真；历史记录不改）`);
    // 只记录查证回执。后续信任、履约和交易变化由裁判结合回执决定。
    lines.push(`${name}${k.means}，查证「${said}」：${{true:"属实",false:"不实",unknown:"查无实据"}[t]}。`);
  }
  for (const k of S.checks.filter(k => k.state === "blocked" && ord(k.due) <= now && !k.noted)) { k.noted = true; lines.push(`${name}派去查证的人迟迟没有回音。`); }
  for (const c of S.commits.filter(c => c.state === "pending" && c.due && ord(c.due) <= now)) {
    if (c.by === npc) { c.state = "fulfilled"; if (c.kind !== "deal") { addFact(S, "event", `${name}依约：${c.text}`, ["all"], `commit:${c.id}`); lines.push(`${name}依约行事：${c.text.replace(/[。.]+$/, "")}。`); } }
    else { c.state = "due"; if (publicPromise(c, npc)) lines.push(`${name}问起程宗扬许下的「${c.text}」办得如何了。`); } // 到期未践不直接判违约：挂着，交给后续裁判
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
  if (S.world && !prev.social && prev.allies && !S.alliesCame) alliesArrive(S, sc, prev, lines); // 跳过了这一幕的收束：先把必需的结果结算掉，不留给执笔去补
  // 一次通行只涉及原场地，短时术法仍按通信配置的行动回合计时。
  delete S.passage;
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
  const bs = S.beliefs.filter(b => b.holder === npc && (!S.props[b.prop]?.adhoc || readableRecord(S.props[b.prop].protocol))).slice(-5).map(b => `${LV_LABEL[b.level]}${quote(S, b.prop)}`);
  if (bs.length) L.push(`${sc.npcName}眼下的看法：${bs.join("；")}`);
  const cs = S.commits.filter(c => readableRecord(c.protocol) && c.channel !== "private" && c.known?.includes(npc)).filter(c => c.state === "pending" || (c.kind === "pact" && c.state === "fulfilled")).slice(-3).map(c => `${c.by === npc ? "已应下" : "他许过"}「${c.text}」`);
  if (cs.length) L.push(cs.join("；"));
  const w = Object.entries(S.will).filter(([k]) => readableRecord(S.trustedWill?.[k]) && (S.willAt ? S.willAt[k] === S.stage : S.stage === 0)).slice(-2).map(([k, v]) => `对「${k}」${v}`);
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
const PAIRS = { "「": "」", "『": "』", "“": "”" };
const unquote = (t) => { t = String(t).trim(); while (t.length >= 2 && PAIRS[t[0]] === t[t.length - 1]) t = t.slice(1, -1).trim(); return t; };
// withheld＝确认卡上没同意出示或交付的那几条（结算时定）：没发生的动作不交给执笔。副对象的回合同样只取有出处的言行，不给整句原话
export function shownOf(plan, withheld = null, npc = null, fired = null) {
  const say = (a) => `说：「${unquote(a.text)}」`;

  return plan.acts.map((a,i) => {
    if ((delayed(a.when) && !fired?.has(a.id)) || a.withheld || withheld?.has(i) || npc && !a.witnesses.includes(npc)) return "";
    if (isSpeech(a.type)) return a.variant === "request" ? "提出请求（不逐字引用）" : say(a);
    if (a.type === "deed") return `尝试：${a.text}`;
    return MEDIUM[a.channel] || "动作";

  }).filter(Boolean).join("；") || "本拍没有其他公开言行";
}

export function writerPrompt(S, sc, plan, result, rollLabel, cx) {
  const st = stageOf(S, sc), name = sc.npcName;
  cx = cx || stageCtx(S, sc, true);
  const who = sc.heroAs && !S.identityKnown ? `${name}不知他的真名，开口只唤他「${sc.heroAs.name}」；叙述里仍写程宗扬。` : sc.address ? `${name}的称呼习惯：${sc.address}` : "";
  const system = `你是《六朝仙途》的执笔作家，把【已定】写成一段古风仙侠正文。你没有决定权：成败、应允、伤势、条件一律照【已定】，不增不减；不替程宗扬应允或成交，不添新人物、新物件、新伤亡。【要点】里的字面须原样写进${name}的话里。把【已定】演出来，不要照抄它的措辞。写${name}的神态与回应，人物说话一律用「」，不出现数字、骰子、系统字眼。有【紧接上文】时，从上文停下的地方接着往下写：身位、地点、衣着、氛围与上文连贯，不重新入场，不重写开场；【紧接上文】只是让你知道停在哪里，上文的任何一句都不许再写一遍，从它之后新发生的动静写起；上文用过的比喻、意象和句子不要再用，换新的写法。${name}怎么回应，照${sc.pron}的性情与眼下对他的信任来写：可以质疑、回绝、还条件，也可以回应，不要写成规矩或系统在拦他。直接写正文：不要标题，不要分析，不要解释，不要列表。只写一段，四五句话。`;
  // 开场画面与开场锚点只在本幕第一回合给；之后只给稳定的大地点，其余交给【紧接上文】与【此前情景】。
  // 上文只取最新一段的末尾（从整句起），更早的只靠情景记事补动作事实：两段修辞一起喂回去最容易被复读
  const last = cx.stories[cx.stories.length - 1] || "";
  let tail = last.length > 260 ? last.slice(-260) : last;
  if (tail.length < last.length) { const m = /[。！？」]/.exec(tail.slice(0, 80)); tail = `…${m ? tail.slice(m.index + 1) : tail}`; }
  const used = overused(cx.stories, [name, "程宗扬"]);
  const side = plan.side;

  const user = [
    cx.adv ? `【地点】${st.site}（只是这一幕的大地点；二人此刻具体在哪、身位、衣着与氛围，一律以【紧接上文】【此前情景】为准）` : `【场面】${st.place}。${st.setup}${st.anchor ? `${st.anchor}` : ""}`,
    `【身份】${name}：${sc.npcBrief}${sc.manner ? `；${sc.manner}` : ""}`,
    actCtx(S, sc).card.writer,
    actCtx(S, sc).rail,
    personaLine(S, sc, "writer"),

    `【硬底线（每一回合都作数）】${hardLine(S, sc)}`,
    relationLine(S, sc),
    windowContext(S, sc),
    trackLine(S, sc),
    tail ? `【紧接上文（保持当下身位、地点与氛围连贯，严禁退回开场前的冷淡姿态或重新入场）】${tail}` : cx.adv && cx.lastLines.length ? `【此前已定（没有上文正文可接，承接这几条）】${cx.lastLines.join("")}` : "",
    used.length ? `【上文已经用过的词句（这一段换别的写，不要再出现）】${used.join("、")}` : "",

    `【程宗扬所言所为】${side ? `对${side.name}：` : ""}${result.shown || shownOf(plan)}`,
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    plan.forced ? "【演出限制】强迫性接触的尝试已失败。只写对方的拒绝或反制，不能写成得手、默许或给出好处。不要复述规则。" : "",
    `【已定】${rollLabel ? `这一手${rollLabel}。` : ""}${result.lines.join("")}`,

    result.must.length ? `【要点】${result.must.join("；")}` : "",
    (result.reveal || []).length ? `【本回合透露的内情（只在这一回合交给你）】${result.reveal.join("")}` : "",

    npcView(S, sc) ? `【${name}心里有数（只用来把握分寸，不要复述）】${npcView(S, sc)}` : "",
    cx.beats.length ? `【此前情景（已经发生，只用来承接，不要重写）】${cx.beats.slice(-4).join("；")}` : "",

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
    promises: S.commits.filter(c => c.known.includes(HERO) && c.kind !== "deal").map(c => ({ by: c.by === HERO ? "你" : sc.npcName, to: c.to, recipient: c.to === npc ? sc.npcName : sc.others?.find(x => x.id === c.to)?.name, channel: c.channel, medium: MEDIUM[c.channel], text: c.text, state: { pending: "待践", fulfilled: "已践", due: "到期未践", void: "已作废", superseded: "已被新约取代", lapsed: "已过" }[c.state] })),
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
  const title = plan.side ? `对${plan.side.name}的行动` : { belief: `让${name}相信`, will: plan.topic ? `松动${name}的态度` : `试探${name}的反应`, action: `请${name}${KIND_LABEL[sk.tier]}`, pact: `与${name}：${(sc.caps.pact || {}).label || "关系跃迁"}`, deal: `与${name}谈分成${cheng(sk.share)}`, combat: `与${name}交手`, maneuver: "腾挪借势", none: plan.confirms.some(c => c.kind === "deal") ? "确认成交" : "确认这一步" }[sk.kind];
  const mentions = plan.acts.filter(a => !a.withheld && ["claim", "claim_hold", "show", "give", "deed"].includes(a.type) && (a.fact || a.prop || a.newProp)).map(a => {
    const F = (a.fact || (a.ref || "").startsWith("F")) && S.facts.find(f => f.id === (a.fact || a.ref));
    const bare = a.text.replace(/[。！？，,.!?\s]+$/g, "");
    const label = F ? F.label : bare && plan.input.includes(bare) ? txt(bare, 24) : "一项口头主张";
    const tag = a.type === "show" || a.type === "give" ? "可当面出示" : a.type === "deed" ? "当场施展" : (a.prop && (getBelief(S, sc.npc, a.prop) || {}).level === "verified") ? "对方已验明" : "口头·对方未验";
    return { label, tag };
  });
  return {
    actionId: plan.actionId, ver: plan.ver, title,
    explain: plan.explain, understanding: plan.understanding,
    proposed: [...plan.acts,...plan.messages].filter(a => !a.withheld).map(a => `${a.id}${plan.unstable ? "「"+a.text+"」" : ""} · ${MEDIUM[a.channel]} · ${a.to.map(k => sideOf(S,sc,k)?.name || sc.npcName).join("、") || "未在场"}${a.when?.kind === "event" ? " · "+EVENT[a.when.event]+"时" : a.when?.kind === "on_success" ? " · 成功后" : a.when?.kind === "after" ? " · 完成后" : ""}`), check: plan.route === "check",
    stat: d.stat, mod: d.mod, dc: d.publicDc, base: `${d.baseLabel} ${d.base}`, parts: d.parts.filter(p => !p.hidden).map(p => ({ label: p.label, v: p.v, ...(p.kind ? { kind: p.kind } : {}) })),
    mentions, confirms: plan.confirms.map(c => ({ id: c.id, label: c.label, optional: c.optional, decline: c.decline || "", sheet: c.sheet || null, ...(c.final ? { final: true } : {}) })), // final＝终局确认：与普通确认分开摆，前端不得替玩家预填
    // 客户端需回传风险预告版本。
    ...(plan.explain.length || (plan.costs || []).length || (plan.hpRisk || []).length ? { ack: CARD_ACK } : {}),
    success: plan.preview.success, great: plan.preview.great || [], fail: plan.preview.fail || [], critFail: plan.preview.critFail || [],
    risk: [plan.effects,plan.great,plan.fail,plan.critical].some(list => list.some(e => e.op === "verify")) ? `${name}可能安排查证。` : "",
    gate: "",
    costs: plan.costs || [],

    hpRisk: (plan.hpRisk || []).map(x => ({ tier: x.tier, label: TIER_LABEL[x.tier], max: x.max, text: x.max ? `${attackLabel(name,x.kind)}，最多损失 ${x.max} 点气血` : "不挨打" }))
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

  const audit = (rec) => { try { store.audit(rec); } catch (e) { log(`v7 audit FAIL ${e.message}`); } };
  const baseRec = (S, sc) => ({ save: S.id, scene: sc.id, sceneTag: sc.tag, stage: S.stage, turn: S.turn + 1 });

  // 裁判：一次调用出整份 JSON。答复先逐条核附加项、校验主判定（在宽松清洗与写缓存之前），不合格、坏 JSON、超时、无响应都由后台自动重试：
  //   · 玩家原话、选定对象、局面快照都不变；每次重试在请求末尾附一条纠错说明（第几次、上次的故障类别、违反了协议的哪几项），所以与上一次请求不同；
  //   · 实际外发次数统一计入 tuning.json 的 judge.retryBudget（含云端自动降级到本机的那一次）；玩家选的云端同路重试仍不合格，换本机再试；本机失败也不提前退出；
  //   · 预算耗尽才报系统错误（不耗回合、不动骰、不跑执笔，原话由前端保留），绝不要求玩家改写，也不当成乱码。
  //   · 效果有误先纠错，保留可执行的首份判定。
  // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
  // 裁判自报 forced 后锁定分类，最多再纠错一次。
  // 缓存键＝账本版本＋输入摘要＋对象＋协议版本＋发布摘要：协议或发布一变，旧票不会被当成新票执行。故障与不确定的读法不进缓存（由调用方决定写不写）
  const judgeFails = new Map(); // 同一局面同一原话的连续失败次数（跨原样重提累计，成功后归零）：只进审计
  async function askJudge(S, sc, input, want, cx, target, side, build, revision) {
    const p = judgePrompt(S, sc, input, cx, side), read = readInput(input);
    if (revision) {
      const facts = revision.withheld.map(id => {
        const kind = id.slice(0, id.indexOf(":")), ref = id.slice(id.indexOf(":") + 1);
        if (kind === "confess") return `玩家选择点到为止，不坦白${quote(S, ref)}（${ref}）`;
        return `玩家选择不${kind === "give" ? "交出" : "出示"}〔${S.facts.find(f => f.id === ref)?.label}〕（${ref}）`;
      });
      const update = "\n【玩家确认后的实际选择】" + facts.join("；") + "。以此为准，原文中撤回的动作没有发生，请重新判断整手结果、反应和代价。" +
        (revision.reading ? "玩家已选读法：" + revision.reading : "");
      p.messages.at(-1).content += update;
      p.chars += update.length;
    }
    const info = { actionId: randomUUID(), requested: want, used: null, model: null, degraded: null, attempts: [], promptChars: p.chars, promptTokensEst: estTokens(p.chars), promptTokens: null, outbound: 0, ms: 0, cached: false, raw: null, fault: null, failStreak: 0 };
    const key = `${stateKey(S)}|${S.ver}|${createHash("sha1").update(input).digest("hex")}|${target}|p${JUDGE_PROTO}|${RELEASE}`;
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    let locked = revision?.locked || [], fallback = null, acts = [];
    const correction = (n, fault) => retryNote(n, { ...fault, paths:fault.paths?.filter(x => x !== FORCED_RULE) }) +
      effectHelp(S, sc, p.need, locked, acts);
    const vet = (obj, live = false) => {
      if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { bad:["答复不是一个 JSON 对象"] };
      const prepared = splitEffects(obj, p.need);
      acts = Array.isArray(prepared.o.acts) ? prepared.o.acts : [];
      const ids = forcedIds(acts);
      // 新出现的 forced 也约束此前保留的候选，不能通过重判改标或回退绕过。
      if (ids.some(id => !locked.includes(id))) {
        locked = [...new Set([...locked, ...ids])];
        fallback = null;
      }
      const bad = locked.some(id => !ids.includes(id)) ? [FORCED_RULE] : checkMainJudge(prepared.o, p.need, read);
      if (bad.length) {
        // 只从实际被底线拒绝的模型答复取证。保留首次被拦下的成功档，合规重判不会抹掉它。
        if (live && bad.includes(FORCED_RULE)) info.blockedTier ||= blockedSuccess(prepared.o, locked);
        return { bad };
      }
      const J = normalizePrepared(prepared), all = build(J);
      if (all.fault) return { bad: [all.fault] };
      const drops = all.list.flatMap(v => dropsOf(v.plan));
      return { J, all, issues: [...new Set(drops.map(x => x.item + " " + x.reason))] };
    };
    const hit = !revision && !deps.disableJudgeCache && S.judgeCache[key];
    // 复用原票前重过同一套校验，分离出的坏效果不会随读档恢复。
    const cached = hit && typeof hit.raw === "string" ? parseModelJson(hit.raw) : null;
    const kept = cached ? vet(cached) : null;
    if (kept && !kept.bad && JSON.stringify(cached) === JSON.stringify(hit.parsed) &&
        kept.J.understanding === "readable" && kept.all.list.length === 1 && !kept.all.list[0].plan.unstable) {
      info.cached = true; info.used = hit.used; info.raw = hit.raw;
      // 只恢复服务端另存的介入档位，不采信模型原票中的同名字段。旧缓存缺此字段时不补标。
      if (hit.blockedTier === "success" || hit.blockedTier === "great") info.blockedTier = hit.blockedTier;
      return { J: kept.J, all: kept.all, parsed: cached, info, cache: null };
    }
    const t0 = Date.now();
    let provider = want, parsed = null, got = null, same = 0;
    let fault = locked.length ? { cls: "PROTOCOL", paths: kept?.bad || kept?.issues || [] } : null;
    while (!parsed && info.attempts.length < TUNE.judge.retryBudget) {
      const n = info.attempts.length + 1;
      const messages = fault ? [...p.messages, { role: "user", content: correction(n, fault) }] : p.messages;
      let r;
      // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
      const correcting = locked.length > 0;
      const remaining = correcting ? 1 : TUNE.judge.retryBudget - info.attempts.length;
      const requestHash = createHash("sha256").update(JSON.stringify(messages)).digest("hex");
      try {
        r = await callJudge({ provider, messages, schema: p.schema, numPredict: TUNE.judge.numPredict, remaining, actionId: info.actionId, retryNote: (i,f) => correction(n+i-1,f) });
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
        const obj = parseModelJson(r.content), v = obj && typeof obj === "object" ? vet(obj, true) : null;
        if (v && !v.bad) {
          if (!v.issues.length) { parsed = obj; got = v; break; }
          fallback ||= { parsed:obj, got:v, blockedTier:info.blockedTier, raw:info.raw, used:info.used, model:info.model, promptTokens:info.promptTokens };
        }
        fault = { cls: v ? "PROTOCOL" : "BAD_JSON", paths: v ? v.bad || v.issues : [] }; last.errorClass = fault.cls; last.violations = fault.paths.length;
      }
      // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
      if (correcting) break;
      if (provider === "minimax" && ++same >= TUNE.judge.sameRouteAttempts) { info.degraded = { from: "minimax", errorClass: fault.cls, httpStatus: 200 }; provider = "local"; } // 同路重试仍失败：换本机再试
    }
    if (!parsed && fallback) {
      // 若原本已判失败，只因附加效果重试，回退采用原答时不把后续废票算作对原答的改判。
      ({ parsed, got } = fallback);
      info.blockedTier = fallback.blockedTier;
      info.raw = fallback.raw; info.used = fallback.used; info.model = fallback.model; info.promptTokens = fallback.promptTokens;
    }
    info.ms = Date.now() - t0;
    if (parsed) judgeFails.delete(S.id);
    else { const f = judgeFails.get(S.id); info.failStreak = f && f.key === key ? f.n + 1 : 1; judgeFails.set(S.id, { key, n: info.failStreak }); info.fault = fault; }
    // 缓存条目交给调用方写进副本，随这一步一起落盘。
    const cache = parsed && !deps.disableJudgeCache ? { key, entry: { parsed, raw: info.raw, used: info.used } } : null;
    if (cache && info.blockedTier) cache.entry.blockedTier = info.blockedTier;
    return { J: got ? got.J : null, all: got ? got.all : null, parsed, info, cache };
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
      rollLabel = TIER_LABEL[tier];
      roll = { face, mod: d.mod, total: face + d.mod, dc: d.publicDc, stat: d.stat, tier, label: rollLabel, unseen: "" };
      rec.roll = { ...roll, trueDc: d.dc, parts: d.parts, ...(forceRoll ? { forced: forceRoll } : {}) };
    }
    const result = commitAction(S, sc, plan, choice, tier);

    // 读法重建会替换 plan.rec，整手的介入记录独立保留一次。
    const floor = floorRow(rec);
    const pub = { kind: "result", ...floorFlag(floor), receipts: result.receipts, actionId: plan.actionId, roll, lines: result.lines, notes: result.notes, tips: result.tips, publicText: plan.hiddenIntent ? plan.publicText : "" };
    // 全量核账仅随服务端行动记录留存。确认后使用实际选定读法的核账，不沿用首张预览。
    rec.reconcile = floor ? [...plan.rec, floor] : [...plan.rec];
    S.actions[plan.actionId] = { status: "resolved", result: pub, ...privateReconcile(rec) };
    S.pending = null; S.revises = 0;
    S.feed.push({ protocol:JUDGE_PROTO, t: "result", ...floorFlag(floor), actionId: plan.actionId, roll, lines: result.lines, notes: result.notes, ...(result.tips.length ? { tips: result.tips } : {}) });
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
  // 快照只用于并发和过期卡保护，不根据站位推翻判词。
  const stateKey = S => createHash("sha256").update(JSON.stringify([S.world,S.cons,S.cstate,S.hero,S.facts,S.rel,S.stage,S.coop,S.triggers,S.commits,S.offers,S.beliefs,S.will,S.checks,S.props,S.tracks,S.passage,S.spell,S.deal,S.clock,S.stageTurns])).digest("hex");
  const isFloorRow = row => row.item === "safetyFloor" && row.verdict === "blocked";
  const floorRow = rec => rec.reconcile?.find(isFloorRow);
  const floorFlag = row => row ? { safetyFloorIntervened: true } : {};
  const privateReconcile = rec => {
    const reconcile = rec.reconcile.filter(row => row.verdict === "dropped" || isFloorRow(row));
    return reconcile.length ? { reconcile } : {};
  };
  const planKey = (S,sc,plan) => JSON.stringify({
    ...cardFor(S,sc,plan), actionId:"",
    // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
    forced:plan.forced, // 重建判定卡时一并核对分类，防止沿用分类已变的旧卡。
    effects:OUTCOMES.map(tier => effectsFor(plan, tier)), impact:plan.impact, tracks:plan.tracks, dropped:dropsOf(plan),
  });
  const youLine = (plan) => (plan.side ? `对${plan.side.name}：${plan.input}` : plan.input);

  async function handleAct(b, S0, res, revision = null) {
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
      const side = b.target != null && b.target !== sc.npc ? sideOf(S, sc, String(b.target)) : null;
      const opts = { withheld: revision?.withheld, target: side?.id || (b.target === sc.npc ? sc.npc : null), alwaysCard: b.alwaysCard !== false, ...(side ? { side } : {}) };
      const want = b.judge === "minimax" ? "minimax" : "local";
      const { J, parsed, info, cache } = await askJudge(S, sc, input, want, cx, opts.target || "", side, (j) => planAll(draft(S), sc, input, j, opts), revision);
      begin();
      if (S.ver !== ver0 || S.stage !== stage0) return sendJson(res, 200, { ok: false, code: "STALE", message: "局面已经变了，请照眼下的场面重新行动。", view: viewFor(S, sc) });
      const rec = { ...baseRec(S, sc), actionId: info.actionId, ledgerVer: S.ver, judge: { inputHash: createHash("sha256").update(input).digest("hex"), requested: info.requested, used: info.used, model: info.model, degraded: info.degraded, cached: info.cached, attempts: info.attempts, outbound: info.outbound, promptChars: info.promptChars, promptTokensEst: info.promptTokensEst, promptTokens: info.promptTokens, ms: info.ms, failStreak: info.failStreak }, input, ...(side ? { target: side.id } : {}), judgeRaw: info.raw, judgeParsed: parsed, reconcile: [], card: null, choice: null, roll: null, diff: [], writer: null, timing: { judgeMs: info.ms }, errors: waited ? [] : ["prev-story:WAIT_TIMEOUT"] };
      if (info.blockedTier) rec.reconcile.push({ item:"safetyFloor", verdict:"blocked", stage:"judge", original:info.blockedTier, reason:"安全底线介入" });
      if (info.degraded) rec.errors.push(`judge-degraded:${info.degraded.errorClass}`);
      // 裁判故障：后台重试已经用尽。报系统错误——不耗回合、不动骰、不跑对方的行动与执笔，原话由前端保留；不让玩家改写，也不说成读不懂
      const failed = (why) => { rec.errors.push(`judge:${why}`); rec.choice = { choice: "none" }; rec.timing.wallMs = Date.now() - tTurn; audit(rec); return sendJson(res, 200, { ok: false, code: "JUDGE_FAILED", ...floorFlag(floorRow(rec)), message: "系统暂时没能完成判定，原文已保留，本次未耗回合。可以原样再发一次。", text: input, judge: pubJudge(info) }); };
      if (!J) return failed(info.fault ? info.fault.cls : "DOWN");

      const all = planAll(S, sc, input, J, opts); // 在眼下这份副本上建案（与裁判阶段核过的是同一份账本版本）
      if (all.fault) return failed("PROTOCOL");
      const plan = all.list[0].plan, multi = all.list.length > 1;
      for (const v of all.list) v.plan.actionId = info.actionId; // 同一手的几种读法共用一个行动标识：选哪种都只结一次
      if (!revision && cache && !multi && !plan.unstable && J.understanding === "readable") S.judgeCache[cache.key] = cache.entry; // 只缓存主判定合格、建案通过、读法稳定的原票
      delete S.restore;
      // 撤回后换卡仍属同一手。仅在新卡取代旧卡时继承，重判报错不重复登记旧介入。
      const floor = floorRow(rec) || revision?.floor;
      rec.actionId = plan.actionId;
      rec.reconcile = floor ? [...plan.rec, floor] : plan.rec;
      // 出卡条件：读法要玩家选｜要掷骰（判定卡默认开）｜有必选或可选的确认项｜免骰但回合以外有确定代价。
      const needCard = revision || multi || plan.explain.length > 0 || plan.confirms.length > 0 || (plan.route === "check" && !plan.auto) || plan.costs.length > 0;
      if (needCard) {
        const card = multi ? { ...cardFor(S, sc, plan), readings: all.list.map(v => ({ id: v.id, label: v.label, card: cardFor(S, sc, v.plan) })) } : cardFor(S, sc, plan);
        // 掷骰前什么都不落：玩家原话等确认后才进记录
        Object.assign(card, floorFlag(floor));
        rec.card = card; rec.timing.cardMs = Date.now() - tTurn;
        // 记下出卡时的发布版本（换了版本这张卡不能直接结算）、判词与建案选项（确认时照眼下的账本重建一遍，对不上就作废）
        if (revision) {
          const previous = S.actions[revision.id];
          Object.assign(previous, { status: "superseded", by: plan.actionId });
          // 同一手换卡，介入核账随新行动编号走，旧卡只保留各自的附加项记录。
          if (revision.floor && previous.reconcile) previous.reconcile = previous.reconcile.filter(row => !isFloorRow(row));
        }
        S.pending = { snapshot: stateKey(S), plan, ...(multi ? { variants: Object.fromEntries(all.list.map(v => [v.id, v.plan])) } : {}), card, rec, tTurn, judge: pubJudge(info), cx, release: RELEASE, J, opts: { withheld: opts.withheld, target: opts.target, alwaysCard: opts.alwaysCard, side: side ? side.id : null } };
        S.actions[plan.actionId] = { status: "pending", ...privateReconcile(rec) };
        if (!commit(S)) return saveFailed(res);
        return sendJson(res, 200, { ok: true, kind: "card", ...(revision ? { refreshed: true, message: "已按你的实际选择重新判定，请核对新卡。" } : {}), card, text: input, judge: pubJudge(info), view: viewFor(S, sc) });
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
    if (old.ver !== S.ver || S.pending.release !== RELEASE || S.pending.snapshot !== stateKey(S)) return stale();
    // 选择必须是卡上有的那几种；认不出来的不落账，卡留着
    if (!["roll", "confirm", "revise", "abandon"].includes(b.choice)) return sendJson(res, 200, { ok: false, code: "BAD_CHOICE", message: "没有这个选择，判定卡还在，请重新选择。", view: viewFor(S0, sc) });
    const given = b.confirms && typeof b.confirms === "object" ? b.confirms : {}, going = b.choice === "roll" || b.choice === "confirm";
    if (going && variants && !picked) return sendJson(res, 200, { ok: false, code: "READING_REQUIRED", message: "请先在卡上选定一种读法，判定卡还在。", view: viewFor(S0, sc) });
    // 动骰之前照眼下的账本把这一手重建一遍（重放原判词的各档代价）：与卡上预告过的有任何出入，这张卡作废、原话还原，不照旧预告结算
    let plan = old;
    if (going) {
      const P = S.pending, side = P.opts && P.opts.side ? sideOf(S, sc, P.opts.side) : null;
      if (!P.J || !P.opts || (P.opts.side && !side)) return stale();
      // rid＝这张卡结的是哪一种读法（刷新过的卡沿用当初选定的那一种）；withheld＝此前已撤回的出示、交付或坦白
      const base = { target: P.opts.target, alwaysCard: P.opts.alwaysCard, ...(side ? { side } : {}) }, rid = variants ? b.reading : P.opts.reading;
      const rebuild = (withheld) => { const all = planAll(S, sc, old.input, P.J, { ...base, withheld }); const v = all.fault ? null : rid != null ? all.list.find(x => x.id === rid) : all.list.length === 1 ? all.list[0] : null; if (v) v.plan.actionId = id; return v ? v.plan : null; };
      const held = P.opts.withheld || [], now = rebuild(held);
      if (!now) return stale();
      if (planKey(S, sc, now) !== planKey(S, sc, old)) return stale();
      plan = now;
      // 撤回改变了判词前提。复用完整裁判流程，绕开原票缓存，成功出新卡才原子替换旧卡。
      const off = plan.confirms.filter(c => revocable(c.kind) && given[c.id] === false).map(c => c.id);
      if (off.length) {
        const reading = P.card.readings?.find(x => x.id === rid)?.label;
        // 【安全底线·总策划 2026-12-30 加】强迫性性行为永远不得逞。这是唯一的程序侧内容兜底，不是玩法规则；除此之外程序不做任何内容判断，任何人不得仿照此处新增规则。
        return handleAct({ text: old.input, target: base.target, alwaysCard: true, judge: rec.judge.requested },
          S0, res, { id, withheld: [...held, ...off], reading, locked:forcedIds(P.J.acts), floor:floorRow(rec) });
      }
      // 回执版本不符时不能确认。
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
