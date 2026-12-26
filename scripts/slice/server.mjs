// 六朝仙途 · 8095 切片 —— 同源服务（静态白名单 ＋ /api/v7/*）
// createSliceServer(deps) 只组装、不监听、不读环境变量：测试注入源码数据源、假模型和临时档目录。
// 直接运行本文件才是正式启动：读 dist-slice/private 的打包数据源与清单、部署区的角色提示、独立档与日志目录。
import http from "node:http";
import { createReadStream, readFileSync } from "node:fs";
import { stat } from "node:fs/promises";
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

async function serveFile(req, res, root, rel) {
  const abs = path.resolve(root, "." + rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) return deny(res, 403, "403 Forbidden");
  let st;
  try { st = await stat(abs); } catch { st = null; } // 没有这个文件：下面回 404
  if (!st || !st.isFile()) return deny(res, 404, "404 Not Found");
  const mtime = st.mtime.toUTCString(), html = path.extname(abs).toLowerCase() === ".html";
  if (!html && req.headers["if-modified-since"] === mtime) { res.writeHead(304); return res.end(); }
  res.writeHead(200, { "Content-Type": MIME[path.extname(abs).toLowerCase()] || "application/octet-stream", "Content-Length": st.size, "Last-Modified": mtime, "Cache-Control": html ? "no-store" : "no-cache" });
  if (req.method === "HEAD") return res.end();
  createReadStream(abs).on("error", () => res.destroy()).pipe(res);
}

/**
 * @param {object} deps source（切片数据源）、publicDir（公开白名单目录）、saveDir／logDir（独立档与审计）必填；
 *   assetRoot（外置素材根）、allowForceRoll（强骰，缺省关）、callJudge／writerStream／judgeStats／writerModel（模型，测试给假的）、log 可选。
 */
export function createSliceServer(deps) {
  const { source, publicDir, assetRoot = "", log = () => {} } = deps;
  if (!source || !publicDir) throw new Error("切片服务：缺数据源或公开目录");
  const pub = path.resolve(publicDir), assets = assetRoot ? path.resolve(assetRoot) : "";
  const store = deps.store || createStore({ saveDir: deps.saveDir, logDir: deps.logDir });
  const route = createDm({
    source, store, sendJson, readBody, parseModelJson, stripThink, log,
    callJudge: deps.callJudge, writerStream: deps.writerStream, judgeStats: deps.judgeStats, writerModel: deps.writerModel,
    allowForceRoll: deps.allowForceRoll === true, storyWaitMs: deps.storyWaitMs, degraded: deps.degraded,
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
      if (ASSET_PATH.test(rel)) return assets ? await serveFile(req, res, assets, rel) : deny(res, 404, "404 Not Found");
      await serveFile(req, res, pub, rel);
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
  const digest = createHash("sha256").update(raw).digest("hex");
  if (lock.sha256 !== digest) throw new Error("角色提示：文件摘要与锁定值不符");
  const data = JSON.parse(raw.toString("utf8"));
  if (!data || typeof data.personas !== "object") throw new Error("角色提示：格式不对（要 { version, personas }）");
  return Object.fromEntries(Object.entries(data.personas).map(([k, p]) => [k, { version: String(data.version || ""), judge: String(p.judge || ""), writer: String(p.writer || "") }]));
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
      source, publicDir: path.join(ROOT, "dist-slice/public"), assetRoot: env.SLICE_ASSET_ROOT || "",
      saveDir: need("V7_SAVE_DIR"), logDir: need("V7_LOG_DIR"), allowForceRoll: env.SLICE_ALLOW_FORCE_ROLL === "1", log, ...models,
    });
    const HOST = env.HOST || "127.0.0.1", PORT = Number(env.PORT || 18095);
    server.listen(PORT, HOST, () => log(`xiantu slice listening on http://${HOST}:${PORT} sha=${manifest.sha || "dev"} scenes=${source.sceneIds.length}`));
  } catch (e) {
    process.stderr.write(`切片服务启动失败：${e && e.message}\n`);
    process.exit(1);
  }
}
