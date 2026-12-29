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
    return JSON.stringify({ ...now, stake: { kind: "none", tier: "concede", stat: "智谋", leverage: "none", risk: "low", share: 0, ...(now.stake || {}) }, acts: [{ text, type: "say", ref: "", class: "verbal", variant: "", segment: 0, context: null }], public: text });
  };
  const manifest = JSON.parse(readFileSync(path.join(PRIV, "manifest.json"), "utf8"));
  const assetRoot = !manifest.backendOnly && process.env.SLICE_ASSET_ROOT;
  const source = createSliceSource({ personas: PERSONAS, build: manifest });
  await bands(source);
  const server = createSliceServer({
    publicFiles: manifest.public?.files, ...(assetRoot ? releaseAssets(manifest, process.env) : {}),
    source, publicDir: path.join(ROOT, "dist-slice/public"), saveDir: path.join(tmp, "saves"), logDir: path.join(tmp, "logs"),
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

// 五档情分各一条难度断言：打包产物里的五档修正与主库同一份（affinity.bands），判定卡难度＝基础＋修正；交手不吃
async function bands(source) {
  const DM = await import("./dm.mjs");
  DM.bindSource(source);
  const scene = source.sceneIds.find(id => /lvji_tent/.test(id)) || source.sceneIds[0], sc = DM.scenesNow()[scene], text = "臣请太后暂且宽心";
  const plan = (S, kind) => { const p = DM.buildPlan(S, sc, text, DM.normJudge({ understanding: "readable", a_read: "冒烟", b_acts: [{ a_text: text, b_type: "say", c_ref: "" }], c_hidden: "", d_public: "", e_ask: "none", f_route: "talk", g_block: "none", h_stake: { a_kind: "belief", b_tier: "concede", c_stat: "智谋", d_leverage: "none", e_risk: "low", f_share: 0 }, i_breach: false, j_effects: [], k_great: [], n_touch: [], o_force: "na", p_impacts: [] })).plan; return kind ? { ...p, stake: { ...p.stake, kind } } : p; };
  const at = (affinity, kind) => { const S = DM.newSession(scene); S.rel[sc.npc].affinity = affinity; return DM.computeDC(S, sc, plan(S, kind), { confirms: {} }); };
  const base = at(0).dc;
  for (const [affinity, band, mod] of [[-80, "veryLow", 2], [-30, "low", 1], [0, "neutral", 0], [50, "high", -1], [90, "veryHigh", -2]]) {
    const d = at(affinity), rel = d.parts.filter(p => p.kind === "relation");
    const ok = source.affinityBands.bandOf(affinity) === band && d.dc === base + mod && (mod ? rel.length === 1 && rel[0].v === mod && rel[0].label === `彼此的情分（${source.affinityBands.label(band)}）` : rel.length === 0);
    check(`五档情分 · ${band}（好感 ${affinity}）：难度修正 ${mod > 0 ? "+" : ""}${mod}`, ok, `难度 ${d.dc}，基础 ${base}`);
  }
  check("交手不吃情分修正", [-80, 90].every(a => at(a, "combat").parts.every(p => p.kind !== "relation")));
  const top = source.bounds.apply(98, 5), low = source.bounds.apply(-98, -5), free = source.bounds.apply(10, 5);
  check("好感落账的区间：到上限、到下限各带标记，区间内不带", top.to === 100 && top.bound === "ceiling" && low.to === -100 && low.bound === "floor" && free.to === 15 && !free.bound);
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
