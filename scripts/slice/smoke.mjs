// 六朝仙途 · 8095 切片 —— 冒烟检查
//   npm run smoke:slice                                    临时端口、模拟模型、实测仓内页面。给 SLICE_ASSET_ROOT 再验图片
//   npm run smoke:slice -- --artifact-only                  只查产物：模块清单、冷启动、六场投影、一次假结算（不要浏览器、不调真模型）
//   npm run smoke:slice -- --base=http://127.0.0.1:18095    对着一个已启动的候选实例查接口与页面（只读；有 playwright-core 可用的浏览器时再开页面）
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PRIV = path.join(ROOT, "dist-slice/private"), BUNDLE = path.join(PRIV, "source.cjs");
const args = process.argv.slice(2), base = (args.find(a => a.startsWith("--base=")) || "").slice(7).replace(/\/+$/, "");
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok: !!ok }); process.stdout.write(`${ok ? "✓" : "✗"} ${name}${detail ? `　${detail}` : ""}\n`); };
const finish = () => { const bad = results.filter(r => !r.ok).length; process.stdout.write(`\n冒烟检查：${results.length - bad} 过／${bad} 败\n`); process.exit(bad ? 1 : 0); };

// 不该进服务端数据源的模块：浏览器框架、本地库、主游戏回合运行时与提示词组装
const FORBIDDEN = [/node_modules\/(vue|pinia|pixi\.js|idb)\//, /scenarioMods\/runtime\.ts/, /AIBidirectionalSystem/, /storyContext/, /npcCardLayer/, /mapTravel/, /locationLoot/, /\.vue$/];
const PERSONAS = { lv_zhi: { version: "smoke-1", judge: "冒烟用的合成角色提示（裁判）", writer: "冒烟用的合成角色提示（执笔）" } };

async function artifact() {
  if (!existsSync(BUNDLE)) { check("产物存在：dist-slice/private/source.cjs", false, "先跑 npm run build:slice"); return; }
  const stats = JSON.parse(readFileSync(path.join(PRIV, "stats.json"), "utf8"));
  const dragged = stats.modules.filter(m => m && FORBIDDEN.some(re => re.test(m)));
  check(`模块清单里没有浏览器端与主游戏运行时（共 ${stats.modules.length} 个模块）`, dragged.length === 0, dragged.slice(0, 5).join("，"));

  // 冷启动：全新 Node 子进程，确认没有 window／document／localStorage／indexedDB 也能建索引、投影六场
  const probe = `
    for (const g of ["window", "document", "localStorage", "indexedDB"]) if (typeof globalThis[g] !== "undefined") throw new Error("不该有 " + g);
    const { createSliceSource } = require(${JSON.stringify(BUNDLE)});
    const src = createSliceSource({ personas: ${JSON.stringify(PERSONAS)}, build: { sha: "smoke" } });
    let acts = 0;
    for (const id of src.sceneIds) for (let i = 0; i < src.scenes[id].stages.length; i++) { const c = src.actContext(id, i, { relations: [] }); if (!c.actId || typeof c.card.judge !== "string") throw new Error("投影不完整 " + id + "#" + i); src.dynamicFor(id, i); acts++; }
    process.stdout.write(JSON.stringify({ scenes: src.sceneIds.length, acts, points: src.map().points.length, version: src.version() }));`;
  const child = spawnSync(process.execPath, ["-e", probe], { encoding: "utf8", env: { PATH: process.env.PATH } });
  let cold = null;
  try { cold = JSON.parse(child.stdout); } catch { cold = null; } // 子进程没按约定输出：下面按失败记
  check("冷启动：全新进程里建索引并逐幕投影", child.status === 0 && !!cold, child.status === 0 ? "" : String(child.stderr).trim().split("\n").pop());
  if (cold) {
    check("六场都在", cold.scenes === 6, `${cold.scenes} 场 ${cold.acts} 幕`);
    check("地图有点位", cold.points > 0, `${cold.points} 个点`);
    check("版本投影带摘要与计数", !!(cold.version.digest && cold.version.digest.slice && cold.version.counts.mods > 0));
  }

  // 一次假结算：打包产物 ＋ 服务工厂 ＋ 假裁判／假执笔 ＋ 临时档
  const { createSliceSource } = createRequire(import.meta.url)(BUNDLE);
  const { createSliceServer, releaseAssets } = await import("./server.mjs");
  const tmp = mkdtempSync(path.join(tmpdir(), "xiantu-slice-smoke-"));
  // 合乎协议的整票（必填项与闭集都齐，键名不带字母前缀）；页面只改路线和赌注
  const judge = { understanding: "readable", read: "冒烟", hidden: "", ask: "none", route: "talk", block: "none", stake: { kind: "none", tier: "concede", stat: "智谋", leverage: "none", risk: "low", share: 0 }, breach: false, effects: [], great: [], tracks: [], touch: [], force: "na", impacts: [] };
  const bare = (v) => (Array.isArray(v) ? v.map(bare) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^[a-z]_/, ""), bare(x)])) : v);
  // 接口与页面会提交不同原文。只从裁判消息末行取本手原话，沿用页面设置的路线和风险。
  const judgeReply = (messages) => {
    const line = messages.at(-1).content.split("\n").at(-1);
    const prefix = "程宗扬：";
    if (!line.startsWith(prefix)) throw new Error("冒烟裁判未找到本手原文");
    const text = line.slice(prefix.length);
    const now = bare(judge);
    return JSON.stringify({ dc: 13, result: { success: '本手结果', great: '大成功结果', fail: '失败结果', crit_fail: '大失败结果' }, fail: [], critical: [], ...now, stake: { kind: "none", tier: "concede", stat: "智谋", leverage: "none", risk: "low", share: 0, ...(now.stake || {}) }, acts: [{ outcome: "done", text, type: "say", ref: "", class: "verbal", variant: "", segment: 0, context: null }], public: text });
  };
  const manifest = JSON.parse(readFileSync(path.join(PRIV, "manifest.json"), "utf8"));
  const assetRoot = !manifest.backendOnly && process.env.SLICE_ASSET_ROOT;
  const source = createSliceSource({ personas: PERSONAS, build: manifest });
  await bands(source);
  await palaceWindow(source);
  const { createStore } = await import("./store.mjs");
  const store = createStore({ saveDir: path.join(tmp, "saves"), logDir: path.join(tmp, "logs") });
  const save = store.save;
  store.save = s => {
    if (s.scene === "v7:lvji_tent" && s.preset && !s.turn && !s.stage) s.dice.seed = "145";
    save(s);
  };
  const server = createSliceServer({
    publicFiles: manifest.public?.files, ...(assetRoot ? releaseAssets(manifest, process.env) : {}),
    source, store, publicDir: path.join(ROOT, "dist-slice/public"), saveDir: path.join(tmp, "saves"), logDir: path.join(tmp, "logs"),
    callJudge: async ({ messages }) => ({ ok: true, provider: "local", model: "fake", content: judgeReply(messages), attempts: [{ provider: "local", model: "fake", httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }),
    writerStream: async ({ onChunk }) => { onChunk("（冒烟正文）"); return { text: "（冒烟正文）", promptTokens: null, evalCount: 1, doneReason: "stop" }; },
    judgeStats: () => ({ localModel: "fake", writerModel: "fake" }), writerModel: "fake",
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const at = `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(`临时服务 ${at}，模拟裁判和执笔\n`);
  const call = async (p, body) => { const r = await fetch(`${at}/api/v7/${p}`, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}); return { status: r.status, json: await r.json() }; };
  try {
    const scenes = await call("scenes");
    check("场目录：六场、强骰缺省关", scenes.json.ok && scenes.json.scenes.length === 6 && scenes.json.allowForceRoll === false);
    const open = await call("open", { scene: scenes.json.scenes[0].id });
    check("开场：建出独立存档并带当幕动态表", open.json.ok && !!open.json.save && !!open.json.view.dyn);
    const act = await call("act", { save: open.json.save, text: "你好。" });
    check("一手行动：假裁判走通并落账", act.json.ok === true, act.json.ok ? `kind=${act.json.kind}` : `${act.json.code || ""}`);
    const forced = await call("resolve", { save: open.json.save, actionId: "x", forceRoll: "crit_success" });
    check("未授权强骰被拒（403）", forced.status === 403);
    const priv = await fetch(`${at}/private/source.cjs`);
    check("私有路径不可取（403）", priv.status === 403);
    if (!args.includes("--artifact-only")) {
      if (assetRoot) {
        const files = Object.keys(manifest.assets.files).filter(f => !f.startsWith("art/endings/"));
        const missing = [];
        for (const file of files) if (!(await fetch(at + "/" + file, { method: "HEAD" })).ok) missing.push(file);
        check(`素材清单逐项校验 ${files.length} 张`, !missing.length, missing.join(", "));
        check("未达结局不能取图", (await fetch(at + "/art/endings/lv_zhi_backlash_be.png?save=" + open.json.save)).status === 403);
      }
      await live(at, judge);
    }
  } finally { server.closeAllConnections(); await new Promise(r => server.close(r)); rmSync(tmp, { recursive: true, force: true }); }
}

// 情分档位提供背景，不在切片额外增减裁判最终难度。
async function bands(source) {
  const DM = await import("./dm.mjs");
  DM.bindSource(source);
  const scene = source.sceneIds.find(id => /lvji_tent/.test(id)) || source.sceneIds[0], sc = DM.scenesNow()[scene], text = "臣请太后暂且宽心";
  const plan = (S, kind) => { const p = DM.buildPlan(S, sc, text, DM.normJudge({ dc: 17, result: { success: "判断结果", great: "", fail: "", crit_fail: "" }, fail: [], critical: [], understanding: "readable", a_read: "冒烟", b_acts: [{ i_outcome: "done", a_text: text, b_type: "say", c_ref: "" }], c_hidden: "", d_public: "", e_ask: "none", f_route: "talk", g_block: "none", h_stake: { a_kind: "belief", b_tier: "concede", c_stat: "智谋", d_leverage: "none", e_risk: "low", f_share: 0 }, i_breach: false, j_effects: [], k_great: [], n_touch: [], o_force: "na", p_impacts: [] })).plan; return kind ? { ...p, stake: { ...p.stake, kind } } : p; };
  const at = (affinity, kind) => { const S = DM.newSession(scene); S.rel[sc.npc].affinity = affinity; return DM.computeDC(S, sc, plan(S, kind), { confirms: {} }); };
  for (const [affinity, band] of [[-80, "veryLow"], [-30, "low"], [0, "neutral"], [50, "high"], [90, "veryHigh"]]) {
    const d = at(affinity);
    check(`五档情分 · ${band}（好感 ${affinity}）沿用裁判难度`, source.affinityBands.bandOf(affinity) === band && d.dc === 17 && !d.parts.length);
  }
  check("交手不吃情分修正", [-80, 90].every(a => at(a, "combat").parts.every(p => p.kind !== "relation")));
  const top = source.bounds.apply(98, 5), low = source.bounds.apply(-98, -5), free = source.bounds.apply(10, 5);
  check("好感落账的区间：到上限、到下限各带标记，区间内不带", top.to === 100 && top.bound === "ceiling" && low.to === -100 && low.bound === "floor" && free.to === 15 && !free.bound);
}

// 只回放结构化裁判票。以切片真实的好感递减、履约、暗轨、骰序和换幕逻辑走到凤辇前。
async function palaceWindow(source) {
  const D = await import("./dm.mjs"), id = "v7:lvji_tent", sc = source.scenes[id];
  const view = s => D.viewFor(s, sc), advance = s => D.nextStage(s, sc);
  const load = s => JSON.parse(JSON.stringify(s));
  const fresh = band => D.newSession(id, band);
  const act = (s, { text = "臣以自身安危担保，断不会泄密", type = "say", tracks = [], impact = false, route = "check" } = {}) => {
    const ref = type === "fulfil" ? s.commits.find(c => c.by === "cheng_zongyang" && c.state === "pending").id : "";
    const j = D.normJudge({ understanding: "readable", read: "回放", acts: [{ outcome: "done", text, type, ref }], force: "na",
      dc: 15, result: { success: "应下。", great: "应允。", fail: "未成。", crit_fail: "失手。" },
      effects: [], great: [], fail: [], critical: [],
      route, ask: "none", block: "none", stake: { kind: route === "check" ? "belief" : "none", tier: "concede", stat: "智谋", leverage: "none", risk: "high", share: 0 },
      tracks, impacts: impact ? [{ id: sc.npc, tier: 3, ev: text }] : [] });
    const { plan, fault } = D.buildPlan(s, sc, text, j);
    if (!plan) throw Error(fault);
    const result = D.commitAction(s, sc, plan, { confirms: {} }, plan.route === "check" ? "great" : null);
    return { plan, result };
  };
  const facts = s => s.facts.filter(f => f.exists).map(f => f.src);
  const [ambush, assault] = sc.stages.slice(2).map(st => st.arrival);
  const [b04, b09, b10] = [...ambush.eventIds, ...assault.eventIds];
  const picks = sc.aidChoice.options.map(o => o.id);
  const { cap, tiers } = source.tuning.attitude[sc.npc];
  for (const p of sc.presets) {
    const s = fresh(p.band);
    check(`入口 ${p.label} 只给情分`, source.affinityBands.bandOf(s.rel[sc.npc].affinity) === p.band &&
      !s.tracks && !s.coop && !s.commits.length && !s.aid && !view(s).aidChoice && !!s.preset === (p.band !== "neutral"));
  }
  const low = fresh("low");
  advance(low); advance(low);
  check("冷淡 · 04 无帮助，未掷骰", low.hero.hp === 85 && facts(low).includes(b04) && !low.dice.cursor);
  advance(low);
  check("冷淡 · 09 无帮助仍走完，10 关窗", low.hero.hp === 69 && low.dice.cursor === 1 && view(low).window.arrival.roll.dc === 14 && low.window.closed.by === b10);
  const mid = fresh();
  const earn = () => { for (let j = 0; j < 3; j++) act(mid, { impact: true }); };
  const bond = s => view(s).npc.bond, aff = s => s.rel[sc.npc].affinity;
  earn();
  check("平常 · 营帐一幕从零只到初识，到不了私谊", aff(mid) === 18 && bond(mid) === "初识（冷淡）", String(aff(mid)));
  act(mid, { tracks: ["intel_movement", "stance_neutral", "bond_private"] });
  check("裁判点名 bond_private 不进档、不加好感、不落事实", aff(mid) === 18 && bond(mid) === "初识（冷淡）" && !mid.tracks.got.bond_private &&
    mid.tracks.got.stance_neutral && !mid.facts.some(f => f.src === "track:bond_private"));
  advance(mid); earn();
  act(mid, { text: "臣答应亲自禀明前因", type: "promise" });
  const before = mid.rel[sc.npc].affinity;
  act(mid, { text: "臣依约禀明前因", type: "fulfil" });
  check("履约只核销对应承诺，不在裁判票外另加情分", mid.commits.some(c => c.state === "fulfilled") && mid.rel[sc.npc].affinity === before);
  check("平常 · 两幕好感票进友善，只看好感就出密约卡", aff(mid) === 36 && bond(mid) === "友善" && !!view(mid).aidChoice && !mid.tracks.got.private_pact, String(aff(mid)));
  advance(mid);
  check("友善 · 有情报，04 预警并锁放行", mid.hero.hp === 94 && mid.window.benefits.warn && mid.window.benefits.pass_neutral && facts(mid).includes(b04));
  const { min: cold } = tiers[1], { min: warm } = tiers[2], { min: ally } = tiers[3];
  for (const [value, label, card] of [[-1, "提防", false], [cold, "初识（冷淡）", false], [warm - 1, "初识（冷淡）", false], [warm, "友善", true], [ally - 1, "友善", true], [ally, "私谊", true]]) {
    const s = fresh(); advance(s); s.rel[sc.npc].affinity = value;
    check(`态度档只看好感 · ${value} ＝ ${label}，密约卡${card ? "出" : "不出"}`, bond(s) === label && !!view(s).aidChoice === card);
  }
  for (const value of [warm - 1, warm, ally]) {
    const s = fresh(); advance(s); s.rel[sc.npc].affinity = value;
    advance(s);
    const getsAid = value >= warm, locked = load(s);
    check(`夜谈离场 ${value} · 无情报、无密约`, !s.aid && !s.tracks?.got?.intel_movement && !s.tracks?.got?.stance_neutral &&
      s.window.benefits.warn === getsAid && s.window.benefits.pass_neutral === getsAid &&
      s.hero.hp === (getsAid ? 94 : 85) && (!getsAid || s.window.arrivals[2].story.join("").includes("吕雉遣来")));
    locked.rel[sc.npc].affinity = getsAid ? cold : ally;
    const prompt = D.judgePrompt(locked, sc, "待会儿怎么走？").messages.at(-1).content;
    advance(locked);
    check(`离场 ${value} 后好感反转 · 不补发不回收`, prompt.includes("永安宫外围放行" + (getsAid ? "有" : "无")) &&
      locked.hero.hp === (getsAid ? 84 : 69));
  }
  const top = fresh("high"); top.rel[sc.npc].affinity = cap - 2;
  const capped = act(top, { impact: true }).result;
  check(`好感封顶 ${cap}，超出作废并提示`, aff(top) === cap && capped.tips.some(t => t.includes("已到上限")));
  const close = fresh("veryHigh");
  act(close, { tracks: ["intel_movement", "stance_neutral"] });
  advance(close); advance(close);
  check("私谊 · 04 预警少损，09 放行资格锁定", close.hero.hp === 94 && close.window.benefits.pass_neutral && facts(close).includes(b04));
  close.rel[sc.npc].affinity = 0;
  advance(close);
  check("放行不受后来情分变化影响", close.hero.hp === 84 && view(close).window.arrival.roll.dc === 14 && close.dice.cursor === 1);
  const deep = fresh("veryHigh");
  act(deep, { tracks: ["hook_private_talk", "private_pact"] });
  advance(deep);
  check("私谊 · 进长秋宫即出卡，不看暗线", !!view(deep).aidChoice && !deep.tracks.got.private_pact);
  const pact = act(deep, { route: "talk", tracks: ["private_pact"] });
  const card = view(deep).aidChoice;
  check("私下约定来自裁判票，不强改 talk 路线", pact.plan.route === "talk" && !!card && card.options.length === 3);
  const plain = load(deep);
  advance(plain); advance(plain);
  for (const pick of picks) {
    const s = load(deep);
    D.chooseAid(s, sc, card.actionId, pick);
    const snap = JSON.stringify(s);
    check(`${pick} · 同号回放、改选拒绝`, D.chooseAid(s, sc, card.actionId, pick)?.replay &&
      !D.chooseAid(s, sc, card.actionId, picks.find(k => k !== pick)) && !D.chooseAid(s, sc, "other", pick) && !view(s).aidChoice && JSON.stringify(s) === snap);
    advance(s);
    const guard = pick === "pre_fortify", token = pick === "palace_pass", stand = pick === "north_standdown";
    check(`${pick} · 04 气血、护卫、腰牌`, s.hero.hp === (guard ? 100 : 94) && !s.dice.cursor && facts(s).includes(b04) &&
      s.facts.some(f => f.id === "guards_intact") === guard && s.facts.some(f => f.id === "palace_pass_token" && f.storyItem) === token);
    const saved = load(s);
    saved.dice = { seed: "145", cursor: 2 }; // 此处下一个自然点为 1
    advance(saved);
    const r = view(saved).window.arrival;
    check(`${pick} · CH-02 比未选档有实际收益，09 检定与明细`, saved.hero.hp > plain.hero.hp && saved.hero.hp === (guard ? 96 : token ? 94 : 89) &&
      saved.aid.used.at === (guard ? b04 : b09) && (token ? !r.roll && r.autoSuccess && saved.dice.cursor === 2 && !saved.facts.find(f => f.id === "palace_pass_token").exists
      : r.roll.dc === (stand ? 10 : 14) && saved.dice.cursor === 3 && (!stand || r.roll.parts[1].label === assault.standdownCheckLabel && r.loss === 5)));
    const again = load(saved);
    check(`${pick} · 重进不重结，主干事实与兑现保留`, !advance(again) && view(again).window.status.includes("已兑现") &&
      [b04, b09, b10].every(id => facts(again).filter(x => x === id).length === 1) && JSON.stringify(again) === JSON.stringify(saved));
    if (stand) {
      s.dice.seed = "145"; advance(s);
      check("按兵成功 · 降难放行", s.hero.hp === 94 && !D.isFail(view(s).window.arrival.roll.tier));
    }
  }
  const edge = load(deep);
  edge.rel[sc.npc].affinity = 100;
  for (const stage of [1, 2]) {
    for (const text of ["请交出兵权，派北宫禁军平叛", "请即刻擒杀刘建"]) {
      const prompt = D.judgePrompt(edge, sc, text).messages.at(-1).content;
      const { plan, result } = act(edge, { text });
      check(`幕 ${stage} · 越界大成功仍保留裁判路线和未决局面`, prompt.includes("不擒刘建") && prompt.includes("不交出北宫兵权") &&
        plan.route === "check" && result.tier === "great" && !facts(edge).includes(b09) && !facts(edge).includes(b10) && !edge.window.closed && !edge.aid);
    }
    advance(edge);
  }
  const closed = JSON.stringify(edge.window);
  const ask = "昨夜的宫变，再给我一面腰牌吧";
  const { plan } = act(edge, { text: ask, route: "talk", tracks: ["private_pact"] });
  check("宫变已了 · 事实先落，裁判知道旧约不续，情分情报保留", edge.window.closed.by === b10 && [b04,b09,b10].every(id => facts(edge).includes(id)) &&
    edge.rel[sc.npc].affinity === 100 && edge.tracks.got.private_pact && JSON.stringify(edge.window) === closed && !edge.aid &&
    plan.route === "talk" && D.judgePrompt(edge, sc, ask).messages.at(-1).content.includes("那一夜已经过去") && !D.chooseAid(edge, sc, card.actionId, picks[0]));
  const expired = load(deep);
  advance(expired);
  expired.aid = { pick: "palace_pass", stage: 1, turn: 1, used: null }; // 无腰牌回执，未兑现
  advance(expired);
  check("未兑现暗助过期", view(expired).window.status.includes("已过期") && !expired.aid.used);
  const old = fresh();
  delete old.window; delete old.aid;
  old.tracks = { got: {}, ally: { turn: 1, stage: 0 }, sour: 1 };
  check("旧档的 tracks.ally／sour 不报错，也不决定档位", bond(old) === "初识（冷淡）" && D.trackLine(old, sc).includes("只是初识"));
  old.hero.hp = source.tuning.pursuit.hpFloor;
  check("旧档按未选未关闭读", !view(old).window.closed && !view(old).aidChoice);
  advance(old); advance(old); advance(old);
  check("旧档走完四幕，气血保底", old.window.closed.by === b10 && old.hero.hp === source.tuning.pursuit.hpFloor);
}

async function live(base, mockJudge = null) {
  const get = async (p) => { const r = await fetch(`${base}${p}`, { redirect: "manual" }); let json = null; try { json = await r.clone().json(); } catch { json = null; } return { status: r.status, json, headers: r.headers }; }; // 非 JSON 的响应只看状态码
  const version = await get("/api/v7/version");
  check("version：ready 并带版本与计数", version.status === 200 && version.json && version.json.ready === true && version.json.counts && version.json.counts.scenes === 6, version.json ? `sha=${String(version.json.sha).slice(0, 8) || "dev"}` : "");
  const scenes = await get("/api/v7/scenes"), map = await get("/api/v7/map"), judge = await get("/api/v7/judge-status");
  check("scenes：六场，allowForceRoll 是布尔值", scenes.json && scenes.json.scenes.length === 6 && typeof scenes.json.allowForceRoll === "boolean");
  check("map：有点位，且与 scenes 同一发布号", map.json && map.json.points.length > 0 && map.json.release === scenes.json.release);
  check("judge-status 可取", judge.status === 200 && judge.json && judge.json.ok === true);
  for (const p of ["/v7-private/constraints.json", "/v7-logs/", "/private/source.cjs", "/private/manifest.json"]) check(`私有路径 ${p} 拒绝（403）`, (await get(p)).status === 403);
  const root = await get("/?v7=1");
  check("根路径带查询串转到 /slice.html", root.status === 302 && root.headers.get("location") === "/slice.html?v7=1");
  check("页面可取", (await get("/slice.html")).status === 200);
  let chromium = null;
  try { ({ chromium } = await import("playwright-core")); } catch { chromium = null; } // 没装浏览器驱动：只做接口检查
  if (!chromium) return;
  let browser = null;
  try { browser = await chromium.launch(process.env.XIANTU_CHROMIUM_EXECUTABLE ? { executablePath: process.env.XIANTU_CHROMIUM_EXECUTABLE } : { channel: "chrome" }); } catch { process.stdout.write("（本机没有可用的浏览器，页面检查跳过）\n"); return; } // 没有浏览器可执行文件（启动约定与主入口的浏览器冒烟相同）
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } }), errors = [];
    page.on("pageerror", e => errors.push(String(e.message)));
    await page.goto(`${base}/slice.html`, { waitUntil: "networkidle" });
    await page.waitForSelector("#map-marks .sl-mk, #map-marks .sl-nt", { timeout: 15000 });
    check("页面：大地图画出标记，没有脚本报错", errors.length === 0, errors.slice(0, 2).join("；"));
    check("页面：缺省不渲染强骰按钮", (await page.locator("#v7-force-great").count()) === 0);
    if (mockJudge) {
      const { checkShell } = await import("./smoke-ui.mjs");
      await checkShell(page, base, check, !!process.env.SLICE_ASSET_ROOT, mockJudge);
      check("交互过程没有页面异常", !errors.length, errors.join("；"));
    }
  } finally { await browser.close(); }
}

try { if (base) await live(base); else if (!args.length || args.includes("--artifact-only")) await artifact(); else throw new Error("未知参数"); }
catch (e) { check("冒烟检查中途出错", false, e && e.message); }
finish();
