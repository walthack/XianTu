// 六朝仙途 · 8095 切片 —— 同源服务（静态文件逐个授权 ＋ /api/v7/*）
// 静态文件只发清单里登记过的：公开目录认构建清单（manifest.public.files），外置素材认素材清单锁（assets.lock.json：{ version, files: { 相对路径: sha256 } }）。
// 没登记的文件（试稿、临时文件）、摘要对不上的、类型不在放行表里的、真实路径跑出根目录的（符号链接）一律不发；结局图另要带档号，且那一档确实到了这个结局。
// createSliceServer(deps) 只组装、不监听、不读环境变量：测试注入源码数据源、假模型和临时档目录。
// 直接运行本文件才是正式启动：读 dist-slice/private 的打包数据源与清单、部署区的角色提示、独立档与日志目录。
import http from "node:http";
import { createReadStream, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createDm } from "./dm.mjs";
import { createStore } from "./store.mjs";
import { createModels, parseModelJson, stripThink } from "./models.mjs";

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".svg": "image/svg+xml", ".ico": "image/x-icon", ".woff2": "font/woff2",
};
const PRIVATE_PATH = /^\/(private|v7-private|v7-logs|saves|logs|state|persona|compat)(\/|$)/; // 私有包、清单、档、日志、角色提示：一律 403，不看文件在不在
const ASSET_PATH = /^\/(art|ui-skin)\//; // 外置素材：从部署区的素材根取，不进仓库、不进公开包
const ASSET_TYPES = new Set([".png", ".jpg", ".jpeg", ".webp"]); // 素材只放行图片
const ENDING_PATH = /^art\/endings\//;
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const fileDigest = (abs) => new Promise((resolve, reject) => { const h = createHash("sha256"); createReadStream(abs).on("error", reject).on("data", (d) => h.update(d)).on("end", () => resolve(h.digest("hex"))); });
const digests = new Map(); // 真实路径 → { key: 修改时间＋大小, sha }：文件没变就不重算

export function sendJson(res, status, obj) {
  const buf = Buffer.from(JSON.stringify(obj));
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Content-Length": buf.length, "Cache-Control": "no-store" });
  res.end(buf);
}

export function readBody(req, limit = 256 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { reject(new Error("请求体过大")); req.destroy(); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

// 只接受同源页面或非浏览器客户端的 API 调用，防别的网站借用户浏览器打本机服务
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

const deny = (res, status, text) => { res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" }); res.end(text); };

/** 只发 files（相对路径 → sha256）里登记过、类型放行、真实路径仍在 root 内、内容摘要与登记值一致的文件。 */
async function serveFile(req, res, root, rel, files, types = null) {
  const name = rel.replace(/^\/+/, ""), want = Object.hasOwn(files, name) ? files[name] : null, ext = path.extname(name).toLowerCase();
  if (typeof want !== "string" || !MIME[ext] || (types && !types.has(ext))) return deny(res, 404, "404 Not Found"); // 没登记、或类型不放行
  let abs, st;
  try {
    const base = await realpath(root);
    abs = await realpath(path.join(base, name));
    if (!abs.startsWith(base + path.sep)) return deny(res, 403, "403 Forbidden"); // 符号链接指到了根目录外面
    st = await stat(abs);
  } catch { st = null; } // 没有这个文件：下面回 404
  if (!st || !st.isFile()) return deny(res, 404, "404 Not Found");
  const key = `${st.mtimeMs}:${st.size}`;
  let d = digests.get(abs);
  if (!d || d.key !== key) { d = { key, sha: await fileDigest(abs) }; digests.set(abs, d); }
  if (d.sha !== want) return deny(res, 404, "404 Not Found"); // 内容与登记的不是同一份
  const mtime = st.mtime.toUTCString(), html = path.extname(abs).toLowerCase() === ".html";
  if (!html && req.headers["if-modified-since"] === mtime) { res.writeHead(304); return res.end(); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(abs).toLowerCase()] || "application/octet-stream", "Content-Length": st.size, "Last-Modified": mtime, "Cache-Control": html ? "no-store" : "no-cache" });
  if (req.method === "HEAD") return res.end();
  createReadStream(abs).on("error", () => res.destroy()).pipe(res);
}

/**
 * @param {object} deps source（切片数据源）、publicDir（公开白名单目录）、saveDir／logDir（独立档与审计）必填；
 *   publicFiles（公开目录的文件清单：文件名 → sha256，取自构建清单；不给就什么静态文件都不发）、
 *   assetRoot（外置素材根）＋ assetLock（素材清单锁，给了素材根就必须给）、allowForceRoll（强骰，缺省关）、callJudge／writerStream／judgeStats／writerModel（模型，测试给假的）、log 可选。
 */
export function createSliceServer(deps) {
  const { source, publicDir, assetRoot = "", log = () => {} } = deps;
  if (!source || !publicDir) throw new Error("切片服务：缺数据源或公开目录");
  const pub = path.resolve(publicDir), assets = assetRoot ? path.resolve(assetRoot) : "";
  const publicFiles = deps.publicFiles || {}, assetFiles = (deps.assetLock && deps.assetLock.files) || null;
  if (assets && !assetFiles) throw new Error("切片服务：配了素材根却没有素材清单锁");
  // 结局图：约束表里登记的结局图，加上 art/endings/ 下的全部文件，都要按档授权
  const endingImages = new Set(((source.constraints && source.constraints.table && source.constraints.table.constraints) || []).map(c => c.breach && c.breach.ending && c.breach.ending.image).filter(Boolean));
  const store = deps.store || createStore({ saveDir: deps.saveDir, logDir: deps.logDir });
  const route = createDm({
    source, store, sendJson, readBody, parseModelJson, stripThink, log,
    callJudge: deps.callJudge, writerStream: deps.writerStream, judgeStats: deps.judgeStats, writerModel: deps.writerModel,
    onJudgeAttempt: deps.onJudgeAttempt, disableJudgeCache: deps.disableJudgeCache === true, allowForceRoll: deps.allowForceRoll === true, storyWaitMs: deps.storyWaitMs, degraded: deps.degraded,
  });
  return http.createServer(async (req, res) => {
    const t0 = Date.now();
    let pathname = "/";
    try {
      const url = new URL(req.url, "http://localhost");
      pathname = url.pathname;
      if (pathname.startsWith("/api/")) {
        if (!sameOrigin(req)) return sendJson(res, 403, { ok: false, code: "CROSS_ORIGIN", message: "只接受同源调用" });
        if (await route(pathname, req, res)) return;
        return sendJson(res, 404, { ok: false, code: "NOT_FOUND", message: "没有这个接口" });
      }
      if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, { Allow: "GET, HEAD" }); return res.end(); }
      if (pathname === "/" || pathname === "/index.html") { res.writeHead(302, { Location: `/slice.html${url.search}`, "Cache-Control": "no-store" }); return res.end(); } // 根路径保留查询串
      let rel;
      try { rel = decodeURIComponent(pathname); } catch { return deny(res, 400, "400 Bad Request"); }
      if (rel.split("/").some(seg => seg.startsWith(".")) || PRIVATE_PATH.test(rel)) return deny(res, 403, "403 Forbidden");
      if (ASSET_PATH.test(rel)) {
        if (!assets) return deny(res, 404, "404 Not Found");
        const name = rel.slice(1);
        if ((ENDING_PATH.test(name) || endingImages.has(name)) && !route.endingImage(url.searchParams.get("save"), name)) return deny(res, 403, "403 Forbidden"); // 这一档还没到这个结局
        return await serveFile(req, res, assets, rel, assetFiles, ASSET_TYPES);
      }
      await serveFile(req, res, pub, rel, publicFiles);
    } catch (e) {
      log(`ERROR ${req.method} ${pathname} ${e && e.message}`);
      if (!res.headersSent) sendJson(res, 500, { ok: false, code: "SERVER_ERROR", message: "服务内部错误" });
      else res.destroy();
    } finally {
      if (!/^\/api\/v7\/stream/.test(pathname)) log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - t0}ms`);
    }
  });
}

/** 部署区的服务端角色提示：personas.json ＋ personas.lock.json（sha256）。缺文件或摘要不符就抛错，不带病启动。 */
export function loadPersonas(root) {
  if (!root) throw new Error("角色提示：没有指定 SLICE_PERSONA_ROOT");
  const raw = readFileSync(path.join(root, "personas.json"));
  const lock = JSON.parse(readFileSync(path.join(root, "personas.lock.json"), "utf8"));
  const digest = sha256(raw);
  if (lock.sha256 !== digest) throw new Error("角色提示：文件摘要与锁定值不符");
  const data = JSON.parse(raw.toString("utf8"));
  if (!data || typeof data.personas !== "object") throw new Error("角色提示：格式不对（要 { version, personas }）");
  return Object.fromEntries(Object.entries(data.personas).map(([k, p]) => [k, { version: String(data.version || ""), judge: String(p.judge || ""), writer: String(p.writer || "") }]));
}

/** 读素材清单锁（{ version, files: { 相对路径: sha256 } }）。缺文件或格式不对就抛错，不带病启动。 */
export function loadAssetLock(file) {
  const lock = JSON.parse(readFileSync(file, "utf8"));
  if (!lock || typeof lock.files !== "object" || !lock.files || Object.values(lock.files).some(v => typeof v !== "string")) throw new Error("素材清单锁：格式不对（要 { version, files: { 相对路径: sha256 } }）");
  return lock;
}

/** 正式服务和冒烟用同一清单。兼容部署区显式锁，没有单独发锁时使用此次构建带的锁。 */
export function releaseAssets(manifest, env, warn = message => process.stderr.write(`切片服务告警：${message}\n`)) {
  const assetRoot = env.SLICE_ASSET_ROOT;
  if (!assetRoot) {
    warn("未设置 SLICE_ASSET_ROOT，外置图片和界面皮肤不可用。请按 docs/slice-8095.md 配置素材目录。");
    return {};
  }
  if (!statSync(assetRoot, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`SLICE_ASSET_ROOT 不是有效的素材目录：${assetRoot}`);
  }
  if (!manifest.assets?.files || !Object.keys(manifest.assets.files).length) {
    throw new Error("构建清单缺少素材锁，请检查 scripts/slice/assets.lock.json 并重新运行 npm run build:slice");
  }
  const file = path.join(assetRoot, "assets.lock.json");
  const override = env.SLICE_ASSET_LOCK || (existsSync(file) && file);
  if (!override) {
    warn(`未找到 ${file}，使用构建内置素材锁。请将 scripts/slice/assets.lock.json 复制到素材根目录。`);
  } else {
    const assetLock = loadAssetLock(override);
    for (const [name, hash] of Object.entries(manifest.assets.files)) {
      if (assetLock.files[name] !== hash) throw new Error("部署区素材清单与构建不一致：" + name);
    }
  }
  // 部署区可共用更大的素材库，本站只发本次构建核准的文件。
  return { assetRoot, assetLock: manifest.assets };
}

/** 生成素材清单锁。list 是逐个核准过的相对路径；不在素材目录下、类型不放行、真实路径跑出素材根的，直接抛错。 */
export function lockAssets({ root, list }) {
  const base = realpathSync(root), files = {};
  for (const rel of list) {
    if (typeof rel !== "string" || !ASSET_PATH.test(`/${rel}`) || rel.split("/").some(seg => seg.startsWith(".")) || !ASSET_TYPES.has(path.extname(rel).toLowerCase())) throw new Error(`素材清单锁：${rel} 不是可登记的素材路径`);
    const abs = realpathSync(path.join(base, rel));
    if (!abs.startsWith(base + path.sep)) throw new Error(`素材清单锁：${rel} 的真实路径不在素材根里`);
    files[rel] = sha256(readFileSync(abs));
  }
  return { version: 1, files };
}

// ======================== 正式启动（只在直接运行时） ========================
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const env = process.env, log = (...a) => process.stdout.write(`${new Date().toISOString()} ${a.join(" ")}\n`);
  const need = (k) => { if (!env[k]) throw new Error(`切片服务：必须设置环境变量 ${k}`); return env[k]; };
  try {
    const priv = path.join(ROOT, "dist-slice/private");
    const manifest = JSON.parse(readFileSync(path.join(priv, "manifest.json"), "utf8"));
    const { createSliceSource } = createRequire(import.meta.url)(path.join(priv, "source.cjs"));
    const source = createSliceSource({ personas: loadPersonas(need("SLICE_PERSONA_ROOT")), build: { sha: manifest.sha, builtAt: manifest.builtAt } });
    const models = createModels(env);
    const server = createSliceServer({
      source, publicDir: path.join(ROOT, "dist-slice/public"), publicFiles: (manifest.public && manifest.public.files) || {},
      ...releaseAssets(manifest, env),
      saveDir: need("V7_SAVE_DIR"), logDir: need("V7_LOG_DIR"), allowForceRoll: env.SLICE_ALLOW_FORCE_ROLL === "1", log, ...models,
    });
    const HOST = env.HOST || "127.0.0.1", PORT = Number(env.PORT || 18095);
    server.listen(PORT, HOST, () => log(`xiantu slice listening on http://${HOST}:${PORT} sha=${manifest.sha || "dev"} scenes=${source.sceneIds.length}`));
  } catch (e) {
    process.stderr.write(`切片服务启动失败：${e && e.message}\n`);
    process.exit(1);
  }
}
