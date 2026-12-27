// 六朝仙途 · 8095 切片 —— 构建
//   npm run build:slice                      打服务端数据源（dist-slice/private）＋ 组公开目录（dist-slice/public，需要 SLICE_COMPAT_ROOT 指向提取好的外置壳）
//   npm run build:slice -- --backend-only    只打服务端数据源（没有外置壳的环境做产物检查用）
//   SLICE_EXTRACT_COMPAT=1 SLICE_COMPAT_ROOT=<核准模板目录> SLICE_COMPAT_OUT=<外置壳目录> npm run build:slice    首次提取外置壳（只做这一件事）
//   SLICE_LOCK_ASSETS=1 SLICE_ASSET_ROOT=<素材根> SLICE_ASSET_LIST=<核准清单.json：相对路径数组> SLICE_ASSET_LOCK=<输出的清单锁> npm run build:slice    生成素材清单锁（只做这一件事）
// 只读校验内容包目录是否过期；不重建内置关、不改任何仓库文件。
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import webpack from "webpack";
import config from "../../webpack.slice-node.config.js";
import { buildPublic, extractCompat } from "./compat.mjs";
import { lockAssets } from "./server.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const OUT = path.join(ROOT, "dist-slice"), PRIV = path.join(OUT, "private"), PUB = path.join(OUT, "public");
const env = process.env, backendOnly = process.argv.includes("--backend-only");
const say = (t) => process.stdout.write(`${t}\n`);
const fail = (t) => { process.stderr.write(`切片构建失败：${t}\n`); process.exit(1); };
const git = (...a) => { try { return execFileSync("git", a, { cwd: ROOT, encoding: "utf8" }).trim(); } catch { return ""; } }; // 不在 git 里：版本留空

if (env.SLICE_EXTRACT_COMPAT === "1") {
  try { const lock = extractCompat({ root: env.SLICE_COMPAT_ROOT, out: env.SLICE_COMPAT_OUT }); say(`外置壳已提取到 ${env.SLICE_COMPAT_OUT}（${Object.keys(lock.files).length} 个文件，带摘要锁）`); }
  catch (e) { fail(e.message); }
  process.exit(0);
}

if (env.SLICE_LOCK_ASSETS === "1") {
  try {
    if (!env.SLICE_ASSET_ROOT || !env.SLICE_ASSET_LIST || !env.SLICE_ASSET_LOCK) throw new Error("要同时给 SLICE_ASSET_ROOT、SLICE_ASSET_LIST、SLICE_ASSET_LOCK");
    const lock = lockAssets({ root: env.SLICE_ASSET_ROOT, list: JSON.parse(readFileSync(env.SLICE_ASSET_LIST, "utf8")) });
    writeFileSync(env.SLICE_ASSET_LOCK, JSON.stringify(lock, null, 2) + "\n"); say(`素材清单锁已写到 ${env.SLICE_ASSET_LOCK}（${Object.keys(lock.files).length} 个文件）`);
  } catch (e) { fail(e.message); }
  process.exit(0);
}

if (spawnSync(process.execPath, ["scripts/content-packs.mjs", "--check"], { cwd: ROOT, stdio: "inherit" }).status !== 0) fail("内容包目录校验没过（node scripts/content-packs.mjs --check）");
if (!backendOnly && !env.SLICE_COMPAT_ROOT) fail("没有指定 SLICE_COMPAT_ROOT（提取好的外置壳目录）。只想打服务端数据源请加 --backend-only");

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
  try { manifest.public = buildPublic({ compatRoot: env.SLICE_COMPAT_ROOT, outDir: PUB, repoRoot: ROOT }); }
  catch (e) { fail(e.message); }
}
writeFileSync(path.join(PRIV, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
say(`切片构建完成：${info.modules.length} 个模块 → dist-slice/private/source.cjs${backendOnly ? "（只打了服务端数据源）" : `；公开目录 ${Object.keys(manifest.public.files).length} 个文件`}`);
