// npm run build:slice 生成独立浏览器和服务端产物。--backend-only 仅构建服务端。
// 外置图片按 assets.lock.json 单独发布，给 SLICE_ASSET_ROOT 可在构建时校验实物。
//   SLICE_LOCK_ASSETS=1 SLICE_ASSET_ROOT=<素材根> SLICE_ASSET_LIST=<核准清单.json：相对路径数组> SLICE_ASSET_LOCK=<输出的清单锁> npm run build:slice    生成素材清单锁（只做这一件事）
// 只读校验内容包目录是否过期；不重建内置关、不改任何仓库文件。
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import webpack from "webpack";
import config from "../../webpack.slice-node.config.js";
import browser from "../../webpack.slice.config.js";
import { createHash } from "node:crypto";
import { lockAssets } from "./server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "dist-slice"), PRIV = path.join(OUT, "private"), PUB = path.join(OUT, "public");
const env = process.env, backendOnly = process.argv.includes("--backend-only");
const say = (t) => process.stdout.write(`${t}\n`);
const fail = (t) => { process.stderr.write(`切片构建失败：${t}\n`); process.exit(1); };
const git = (...a) => { try { return execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return ""; } }; // 不在 git 里：版本留空

if (env.SLICE_LOCK_ASSETS === "1") {
  try {
    if (!env.SLICE_ASSET_ROOT || !env.SLICE_ASSET_LIST || !env.SLICE_ASSET_LOCK) throw new Error("要同时给 SLICE_ASSET_ROOT、SLICE_ASSET_LIST、SLICE_ASSET_LOCK");
    const lock = lockAssets({ root: env.SLICE_ASSET_ROOT, list: JSON.parse(readFileSync(env.SLICE_ASSET_LIST, "utf8")) });
    writeFileSync(env.SLICE_ASSET_LOCK, JSON.stringify(lock, null, 2) + "\n"); say(`素材清单锁已写到 ${env.SLICE_ASSET_LOCK}（${Object.keys(lock.files).length} 个文件）`);
  } catch (e) { fail(e.message); }
  process.exit(0);
}

if (spawnSync(process.execPath, ["scripts/content-packs.mjs", "--check"], { cwd: ROOT, stdio: "inherit" }).status !== 0) fail("内容包目录校验没过（node scripts/content-packs.mjs --check）");

rmSync(PRIV, { recursive: true, force: true }); rmSync(PUB, { recursive: true, force: true });
mkdirSync(PRIV, { recursive: true });

const stats = await new Promise((resolve, reject) => webpack(config, (err, s) => (err ? reject(err) : resolve(s)))).catch(e => fail(e.message));
const info = stats.toJson({ all: false, modules: true, errors: true, warnings: true, assets: true });
if (stats.hasErrors()) fail(info.errors.map(e => e.message).join("\n"));
// 模块清单：冒烟检查据此确认没有把浏览器端与主游戏运行时拖进来
writeFileSync(path.join(PRIV, "stats.json"), JSON.stringify({ modules: info.modules.map(m => m.name).sort(), warnings: info.warnings.length }, null, 2) + "\n");

const manifest = {
  sha: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain") !== "", builtAt: new Date().toISOString(), node: process.version,
  backendOnly, public: null,
};
if (!backendOnly) {
  const web = await new Promise((resolve, reject) => webpack(browser, (err, s) => err ? reject(err) : resolve(s)));
  if (web.hasErrors()) fail(web.toString({ all: false, errors: true }));
  const files = {};
  for (const [name, source] of Object.entries({
    "slice.js": null, "slice.html": "slice/index.html", "slice.css": "slice/slice.css",
    "ui-new.css": "styles/ui-new.css", "ui-new-skin.css": "styles/ui-new-skin.css",
    "liuchao-world-map.jpg": "assets/world-map/liuchao-world-map.jpg",
  })) {
    const target = path.join(PUB, name);
    if (source) copyFileSync(path.join(ROOT, "src", source), target);
    files[name] = createHash("sha256").update(readFileSync(target)).digest("hex");
  }
  manifest.public = { files };
  manifest.assets = JSON.parse(readFileSync(new URL("./assets.lock.json", import.meta.url), "utf8"));
  const list = Object.keys(manifest.assets.files);
  if (env.SLICE_ASSET_ROOT) {
    const lock = lockAssets({ root: env.SLICE_ASSET_ROOT, list });
    for (const name of list) if (lock.files[name] !== manifest.assets.files[name]) fail("素材摘要不一致：" + name);
    say("外置素材校验通过：" + list.length);
  }
}
writeFileSync(path.join(PRIV, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
say(`切片构建完成：${info.modules.length} 个模块 → dist-slice/private/source.cjs${backendOnly ? "（只打了服务端数据源）" : `；公开目录 ${Object.keys(manifest.public.files).length} 个文件`}`);
