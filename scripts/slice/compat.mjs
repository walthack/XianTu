// 六朝仙途 · 8095 切片 —— 旧壳兼容层（只在 PR 1 用；换成 Vue 入口后整份删除）
// 旧页面的模板、样式与纯函数不入仓库：首次用提取模式从核准的五个文件里取出、剥掉全部内嵌数据、换好锚点，
// 固化成部署区里的只读外置壳；以后构建只认这份外置壳（带摘要锁），不再读旧目录。
//   · sanitizeShell(files)：纯函数。每个锚点必须恰好命中一次，未命中或多命中都抛错（拒构建）。
//   · extractCompat / loadCompat / buildPublic：读写文件的薄壳。
//   · bootMain：浏览器端启动脚本（序列化后写成 boot.js）。先取同版 map、scenes，再启动旧闭包；
//     常驻公开目录只放入口所需的公开名称与空占位，当幕动态表随 view 原位换入、换幕时先撤销。
//   · hookShell(js)：组公开目录时给锁定的外置壳接上「请求票」「模式通知」与「归属核对」：迟到的旧档响应拦在换表之前，
//     旧场发出的请求回来时人已进了别的场，壳也不再动忙状态、待确认卡、视图与正文流。
//     同一个档的读档排在这个档的写请求之后；确认、撤回、放弃同一时刻只放一条，回包认请求身份。
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export const SOURCE_FILES = ["index.html", "shell.js", "shell.css", "shell-data.js", "shell-inspect.js"];
export const SHELL_FILES = ["slice.html", "shell.js", "shell.css", "shell-data.js", "shell-inspect.js"];
// 核准模板的文件摘要（2026-12-26 核对）。旧目录里的文件变了，就得重新核对再改这里
export const SOURCE_DIGESTS = {
  "index.html": "7ead54834c7fd1721a2c257d0a1700c5b6174287f9d5d06ddf483518a3611845",
  "shell.js": "89cc80cd7b3d1d2457e7cbc0234a8b6c7666168129b71c722892ffc96c0fa43d",
  "shell.css": "3ea57494631799b56c9bf78d016a3832d3e02f01b7a6165b5aeebec14711328b",
  "shell-data.js": "43dc6e22e765a3d739730ca74f60ccce389b80a1c55ab62eca2fd7b34bf96a0d",
  "shell-inspect.js": "47b84ab34ca0829ec44b2a8f621f8ac75d8de746d83d4503ac96911017b7392e",
};
export const NEW_KEY = "liuchao.v7.ui.v2", OLD_KEY = "liuchao.v7.ui";
const LOCK = "compat.lock.json";
const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");

// ======================== 锚点替换 ========================
/** 恰好命中一次才替换；what 用在报错里。from 可以是字符串或不带 g 标志的正则。 */
export function replaceOnce(text, from, to, what) {
  const hits = typeof from === "string" ? text.split(from).length - 1 : (text.match(new RegExp(from.source, from.flags.replace("g", "") + "g")) || []).length;
  if (hits !== 1) throw new Error(`兼容壳：锚点「${what}」命中 ${hits} 次（要恰好 1 次），拒绝构建`);
  return text.replace(from, () => to);
}

/** 从 start 处的 { 或 [ 起，找到配对的收尾位置（跳过字符串、模板串与注释）。 */
function literalEnd(text, start) {
  const open = text[start];
  if (open !== "{" && open !== "[") return -1;
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === "`") { for (i++; i < text.length && text[i] !== c; i++) if (text[i] === "\\") i++; continue; }
    if (c === "/" && text[i + 1] === "/") { i = text.indexOf("\n", i); if (i < 0) return -1; continue; }
    if (c === "/" && text[i + 1] === "*") { i = text.indexOf("*/", i) + 1; if (i < 1) return -1; continue; }
    if (c === "{" || c === "[") depth++;
    else if ((c === "}" || c === "]") && --depth === 0) return i;
  }
  return -1;
}

/** 把「  const NAME = <对象或数组字面量>;」整段换成「  const NAME = expr;」。 */
export function replaceConstLiteral(text, name, expr) {
  const re = new RegExp(`^  const ${name} = `, "gm"), hits = [...text.matchAll(re)];
  if (hits.length !== 1) throw new Error(`兼容壳：数据表 ${name} 命中 ${hits.length} 次（要恰好 1 次），拒绝构建`);
  const from = hits[0].index, start = from + hits[0][0].length, end = literalEnd(text, start);
  if (end < 0 || text[end + 1] !== ";") throw new Error(`兼容壳：数据表 ${name} 不是完整的字面量，拒绝构建`);
  return `${text.slice(0, from)}  const ${name} = ${expr};${text.slice(end + 2)}`;
}

const dropLine = (text, re, what) => replaceOnce(text, re, "", what);
const stripLineComments = (text) => text.split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n"); // 旧注释里有内部备注与旧路径，外置壳不留

const DATA_TABLES = { // 旧数据表 → 启动数据里的字段
  NATIONS: "B.nations", NATION_FIX: "B.displayNation", BRIEF: "B.locationBrief", ROUTES: "B.decorRoutes", CITY: "B.city", ART: "B.art", OPEN: "B.open", EXTRA: "B.extra",
  GOAL: "B.goal", INTRO: "B.intro", PEOPLE: "B.people", FACTIONS: "B.factions", CAST: "B.cast", TOPICS: "B.topics", EXPRS: "B.exprs",
};
const INSPECT_TABLES = { HUMANOID: "B.inspect.humanoid", CHARS: "B.inspect.chars", SCENES: "B.inspect.scenes" };
const LEFTOVER = /\/Users\/|v7-private|real-data|orig-ui|server\.mjs/; // 外置壳里不该再出现的旧路径

/**
 * 核准模板 → 剥掉数据、换好锚点的外置壳。纯函数；任何一处锚点对不上都抛错。
 * @param {Record<string,string>} files 键是 SOURCE_FILES 的五个文件名
 */
export function sanitizeShell(files) {
  for (const f of SOURCE_FILES) if (typeof files[f] !== "string") throw new Error(`兼容壳：缺模板文件 ${f}`);
  // —— 页面：样式、底图换成构建时从仓库复制的同名文件；三个脚本换成一个启动脚本
  let html = files["index.html"];
  html = replaceOnce(html, /[ \t]*<!--[^\n]*orig-ui[^\n]*-->\n/, "", "页面里说明旧样式来源的注释");
  html = replaceOnce(html, `href="./orig-ui/ui-new.css"`, `href="./ui-new.css"`, "外壳样式");
  html = replaceOnce(html, `href="./orig-ui/ui-new-skin.css"`, `href="./ui-new-skin.css"`, "皮肤样式");
  html = replaceOnce(html, `src="./real-data/liuchao-world-map.jpg"`, `src="./liuchao-world-map.jpg"`, "大地图底图");
  html = replaceOnce(html, /[ \t]*<script src="\.\/shell-data\.js"><\/script>\s*<script src="\.\/shell-inspect\.js"><\/script>\s*<script src="\.\/shell\.js"><\/script>/, `  <script src="./boot.js"></script>`, "三个脚本标签");

  // —— 交互脚本
  let js = files["shell.js"];
  js = replaceOnce(js, /const KEY = "liuchao\.v7\.ui";[^\n]*/, `const KEY = "${NEW_KEY}"; // 独立新键；旧键只在首次由启动脚本只读导入`, "浏览器存储键");
  js = replaceOnce(js, `try { store = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { store = {}; }`, `store = window.__SL_BOOT.loadStore(KEY);`, "读浏览器存储");
  js = replaceOnce(js, `const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* 忽略 */ } };`, `const save = () => window.__SL_BOOT.saveStore(KEY, store);`, "写浏览器存储");
  js = replaceOnce(js, /const PREFER = \[[^\]\n]*\];/, `const PREFER = window.__SL_BOOT.data.map.prefer;`, "优先城名表");
  js = replaceOnce(js, /const SKIP = \[[^\]\n]*\];[^\n]*/, `const SKIP = window.__SL_BOOT.data.hideWorldMark; // 不单独画点的地点由服务端给`, "地图隐藏点");
  js = replaceOnce(js, /const TYPE_CLS = \{[^}\n]*\};/, `const TYPE_CLS = window.__SL_BOOT.data.map.typeClass;`, "地点类型样式表");
  js = replaceOnce(js, /const TYPE_NAME = \{[^}\n]*\};/, `const TYPE_NAME = window.__SL_BOOT.data.map.typeName;`, "地点类型名称表");
  js = replaceOnce(js, /const MAP_W = \d+, MAP_H = \d+, MAX_S = [\d.]+;/, `const MAP_W = window.__SL_BOOT.data.map.width, MAP_H = window.__SL_BOOT.data.map.height, MAX_S = window.__SL_BOOT.data.map.maxScale;`, "底图尺寸");
  js = replaceOnce(js, `try { entries = (await (await fetch("./real-data/locations.json")).json()).entries || []; } catch { toast("地点数据读不到"); }`, `entries = window.__SL_BOOT.data.mapEntries;`, "地点数据地址");
  js = replaceOnce(js, `return j && typeof j === "object" ? j : { ok: false, message: "代理返回异常" };`, `return j && typeof j === "object" ? window.__SL_BOOT.seen(path, j) : { ok: false, message: "代理返回异常" };`, "接口响应入口");
  js = replaceOnce(js, "if (!fresh && store.saves[sceneId]) { const r = await api(`view?save=${store.saves[sceneId]}`); if (r.ok) v = r.view; }",
    "if (!fresh && store.saves[sceneId]) { const r = await api(`view?save=${store.saves[sceneId]}`); if (r.ok) v = r.view; else if (!window.__SL_BOOT.reopen(sceneId, r, store)) { toast(\"这一场的存档暂时读不到，没有另开新档。请再试一次。\"); return; } }", "已有槽读档失败的处理");
  js = replaceOnce(js, "const r = await api(`view?save=${store.saves[id]}`); st.others[id] = r.ok ? r.view : null;", "const r = await api(`view?save=${store.saves[id]}&peek=1`); st.others[id] = r.ok ? r.view : null;", "跨场只读摘要");
  js = replaceOnce(js, "${c.check ? `<button type=\"button\" class=\"sl-force-roll\" id=\"v7-force-great\"", "${c.check && window.__SL_BOOT.allowForceRoll === true ? `<button type=\"button\" class=\"sl-force-roll\" id=\"v7-force-great\"", "强骰按钮");
  js = replaceOnce(js, `window.addEventListener("DOMContentLoaded", async () => {`, `window.__SL_BOOT.start(async () => {`, "启动时机");
  js = replaceOnce(js, `toast("后端不可用：请经 node server.mjs 打开本页")`, `toast("后端不可用，请稍后再试")`, "后端不可用提示");
  js = js.replace(/连不上本地服务 server\.mjs/g, "连不上切片服务");
  js = stripLineComments(js);

  // —— 展示数据：表全部换成启动数据里的引用，文件里只留纯函数
  let data = files["shell-data.js"];
  data = replaceOnce(data, /const JK = "[^"\n]+", LY = "[^"\n]+";/, `const B = window.__SL_BOOT.data;\n  const JK = B.cities[0], LY = B.cities[1];`, "两座可进城的地点键");
  for (const [name, expr] of Object.entries(DATA_TABLES)) data = replaceConstLiteral(data, name, expr);
  data = stripLineComments(data);

  // —— 察看：人形模板、各人热区与文案、各场热区都由服务端给
  let insp = files["shell-inspect.js"];
  insp = replaceOnce(insp, `const D = window.SL_DATA;`, `const D = window.SL_DATA, B = window.__SL_BOOT.data;`, "察看模块的数据入口");
  insp = dropLine(insp, /^  const LV_ATTIRE = [^\n]*\n/m, "内嵌的衣着文案");
  insp = dropLine(insp, /^  const PALACE_HALL = [^\n]*\n/m, "内嵌的旧热区坐标");
  for (const [name, expr] of Object.entries(INSPECT_TABLES)) insp = replaceConstLiteral(insp, name, expr);
  insp = stripLineComments(insp);

  const css = files["shell.css"].replace(/\/\*[\s\S]*?\*\//g, ""); // 样式注释里有旧目录名与制作备注，不留
  const out = { "slice.html": html, "shell.js": js, "shell.css": css, "shell-data.js": data, "shell-inspect.js": insp };
  for (const [f, text] of Object.entries(out)) { const m = LEFTOVER.exec(text); if (m) throw new Error(`兼容壳：${f} 里还留着旧路径「${m[0]}」，拒绝构建`); }
  return out;
}

/**
 * 给外置壳的交互脚本接上请求票、模式通知与归属核对（纯函数；组公开目录时做，不改外置壳本身，锚点同样要恰好命中一次）：
 *   · 每个接口请求都改经启动脚本的 call 发出：取票（进场请求记目标档与目标场，场内请求记当时已进入的是第几场）、
 *     同一个档的读写排序、响应带着票过 seen，都在 call 里做；壳原来的请求函数改名 api0，只管收发；
 *   · 读档进场把「要进哪一场」一并交给票，回包里的场对不上就不放行；
 *   · 行动、换幕：发出前记下已进入的是第几场，回来后先核对；人已进了别的场，就不清卡、不改忙状态、不写视图、不开正文流；
 *   · 确认、撤回、放弃：发出前先领请求身份（同一场里已有一条在途就不发）；回来后核对这条请求还管着眼下这张卡，才清卡、清忙状态；
 *   · 地图与场面互切时通知启动脚本：回地图撤掉当幕动态值，回场面再换回来。
 */
export function hookShell(js) {
  const AT = "const at = window.__SL_BOOT.at(); ", LEFT = "if (window.__SL_BOOT.left(at)) return;";
  js = replaceOnce(js, "async function api(path, body) {", "async function api(path, body, want) { return window.__SL_BOOT.call(path, body, want, api0); }\n  async function api0(path, body) {", "接口请求入口");
  js = replaceOnce(js, "window.__SL_BOOT.seen(path, j)", "j", "接口响应入口（改由 call 带票过闸）");
  js = replaceOnce(js, "await api(`view?save=${store.saves[sceneId]}`)", "await api(`view?save=${store.saves[sceneId]}`, undefined, sceneId)", "读档进场（带预期的场）");
  js = replaceOnce(js, `const r = await api("act", `, `${AT}const r = await api("act", `, "行动请求");
  js = replaceOnce(js, `    st.busy = "";\n    if (r.view) st.view = r.view;\n    judgeBanner(r.judge);`, `    ${LEFT}\n    st.busy = "";\n    if (r.view) st.view = r.view;\n    judgeBanner(r.judge);`, "行动回包的归属核对");
  js = replaceOnce(js, "const c = st.card; if (!c || st.busy) return;", "const c = st.card; if (!c || st.busy) return;\n    const at = window.__SL_BOOT.claim(c.actionId); if (!at) return;", "确认与撤回请求（领请求身份）");
  js = replaceOnce(js, `    st.busy = ""; st.card = null;`, `    if (!window.__SL_BOOT.mine(at, st.card)) return;\n    st.busy = ""; st.card = null;`, "确认与撤回回包的归属核对");
  js = replaceOnce(js, `const r = await api("stage", `, `${AT}const r = await api("stage", `, "换幕请求");
  js = replaceOnce(js, `    st.busy = ""; if (r.view) st.view = r.view;`, `    ${LEFT}\n    st.busy = ""; if (r.view) st.view = r.view;`, "换幕回包的归属核对");
  js = replaceOnce(js, "function setMode(mode) {", "function setMode(mode) {\n    window.__SL_BOOT.mode(mode);", "地图与场面切换");
  return js;
}

// ======================== 文件读写 ========================
/** 提取模式：从核准的旧文件（按摘要核对）产出只读外置壳与摘要锁。root 只读，out 是部署区目录。 */
export function extractCompat({ root, out, digests = SOURCE_DIGESTS }) {
  if (!root || !out) throw new Error("兼容壳提取：要同时给 SLICE_COMPAT_ROOT（核准模板所在目录）和 SLICE_COMPAT_OUT（外置壳输出目录）");
  const files = {};
  for (const f of SOURCE_FILES) {
    const buf = readFileSync(path.join(root, f));
    if (sha256(buf) !== digests[f]) throw new Error(`兼容壳提取：${f} 的摘要与核准值不符，拒绝提取`);
    files[f] = buf.toString("utf8");
  }
  const shell = sanitizeShell(files);
  mkdirSync(out, { recursive: true });
  for (const [f, text] of Object.entries(shell)) writeFileSync(path.join(out, f), text);
  const lock = { version: 1, source: digests, files: Object.fromEntries(Object.entries(shell).map(([f, text]) => [f, sha256(Buffer.from(text))])) };
  writeFileSync(path.join(out, LOCK), JSON.stringify(lock, null, 2) + "\n");
  return lock;
}

/** 读外置壳并按摘要锁核对；没有锁（比如误指到旧目录）或摘要不符都抛错。 */
export function loadCompat(root) {
  if (!root) throw new Error("兼容壳：没有指定 SLICE_COMPAT_ROOT（外置壳目录）");
  let lock;
  try { lock = JSON.parse(readFileSync(path.join(root, LOCK), "utf8")); }
  catch { throw new Error(`兼容壳：${root} 里没有摘要锁 ${LOCK}。这不是提取好的外置壳；先用提取模式（SLICE_EXTRACT_COMPAT=1）产出`); }
  const files = {};
  for (const f of SHELL_FILES) {
    const buf = readFileSync(path.join(root, f));
    if (!lock.files || sha256(buf) !== lock.files[f]) throw new Error(`兼容壳：${f} 的摘要与锁定值不符，拒绝构建`);
    files[f] = buf.toString("utf8");
  }
  return { files, lock };
}

export const bootScript = () => `// 8095 切片启动脚本（由 scripts/slice/compat.mjs 生成）\n(${bootMain.toString()})(window, ${JSON.stringify({ NEW_KEY, OLD_KEY })});\n`;

/** 组公开目录：外置壳 ＋ 启动脚本 ＋ 仓库里的样式与底图。返回各文件摘要。 */
export function buildPublic({ compatRoot, outDir, repoRoot }) {
  const { files, lock } = loadCompat(compatRoot);
  mkdirSync(outDir, { recursive: true });
  const digest = {};
  const put = (name, buf) => { writeFileSync(path.join(outDir, name), buf); digest[name] = sha256(Buffer.from(buf)); };
  for (const f of SHELL_FILES) put(f, f === "shell.js" ? hookShell(files[f]) : files[f]);
  put("boot.js", bootScript());
  for (const [name, rel] of [["ui-new.css", "src/styles/ui-new.css"], ["ui-new-skin.css", "src/styles/ui-new-skin.css"], ["liuchao-world-map.jpg", "src/assets/world-map/liuchao-world-map.jpg"]]) {
    copyFileSync(path.join(repoRoot, rel), path.join(outDir, name));
    digest[name] = sha256(readFileSync(path.join(outDir, name)));
  }
  return { files: digest, compat: lock.files };
}

// ======================== 浏览器端启动脚本 ========================
// 注意：这个函数会被 toString() 写进 boot.js，在浏览器里独立运行，不能引用本文件里的其他东西。
export function bootMain(W, KEYS) {
  const doc = W.document, SAVE_ID = /^[a-f0-9-]{6,40}$/;
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const fill = (n, v) => Array.from({ length: Math.max(1, n) }, () => v);
  const B = W.__SL_BOOT = { data: null, allowForceRoll: false, release: "", storeLocked: false };
  let base = null, applied = null, stages = {}, sceneIds = [];
  // 「要去哪」与「已经在哪」分开记：seq 是进场请求的序号（只认最后发出的那一次）；epoch 是已经进了第几场（进场回包放行时才进一格）；
  // cur 是已进入那一场最近放行的当幕表。mode：眼下是地图还是场面。pinned：地图上留着「人在哪」的那一场
  let seq = 0, epoch = 0, mode = "map", cur = null, pinned = null;
  // 同一个档的读写排序。lanes：每个档已发出的写请求数（n）与还没回来的写请求（on）。
  // resolving：在途的那一条确认、撤回或放弃；claimed：刚领了身份、紧接着就要发出去的那一条
  const lanes = {};
  let resolving = null, claimed = null;

  // —— 提示条（启动失败、存储损坏、混版）：自己画，不依赖旧壳
  function notice(text, label, run) {
    let el = doc.getElementById("sl-boot-note");
    if (!el) { el = doc.createElement("div"); el.id = "sl-boot-note"; el.setAttribute("style", "position:fixed;left:50%;top:18px;transform:translateX(-50%);z-index:9999;max-width:80vw;padding:10px 16px;background:#141a33;color:#e8d59a;border:1px solid #b6c0de;border-radius:6px;font-size:14px;line-height:1.6"); doc.body.appendChild(el); }
    el.textContent = text;
    if (label) { const b = doc.createElement("button"); b.type = "button"; b.textContent = label; b.setAttribute("style", "margin-left:12px"); b.onclick = run; el.appendChild(b); }
    return el;
  }
  const clearNotice = () => { const el = doc.getElementById("sl-boot-note"); if (el) el.remove(); };

  // —— 浏览器存储：新键独立；旧键只读一次、从不写删
  function importOld() {
    const out = { saves: {}, judge: "local", imported: { from: KEYS.OLD_KEY, at: new Date().toISOString() } };
    let old = null;
    try { old = JSON.parse(W.localStorage.getItem(KEYS.OLD_KEY) || "null"); } catch { old = null; } // 旧键读不出：当作没有旧档
    if (!old || typeof old !== "object") return out;
    for (const [scene, id] of Object.entries(old.saves && typeof old.saves === "object" ? old.saves : {})) if (sceneIds.includes(scene) && typeof id === "string" && SAVE_ID.test(id)) out.saves[scene] = id;
    if (old.judge === "local" || old.judge === "minimax") out.judge = old.judge;
    if (typeof old.rollCard === "boolean") out.rollCard = old.rollCard;
    if (typeof old.last === "string" && out.saves[old.last]) out.last = old.last;
    return out;
  }
  let writeWarned = false;
  const write = (key, value) => {
    try { W.localStorage.setItem(key, JSON.stringify(value)); return true; }
    catch { if (!writeWarned) { writeWarned = true; notice("进度指针存不进浏览器（存储已满或被禁用）。这一局照常能玩，但关掉页面后入口可能找不回来。"); } return false; }
  };
  B.loadStore = (key) => {
    let raw = null;
    try { raw = W.localStorage.getItem(key); } catch { B.storeLocked = true; notice("读不到浏览器存储，这一次不会保存进度指针。"); return {}; }
    if (raw === null) { const s = importOld(); write(key, s); return s; }
    try { const s = JSON.parse(raw); if (s && typeof s === "object" && !Array.isArray(s)) return s; } catch { /* 新键损坏：下面给恢复入口，不直接覆盖 */ }
    B.storeLocked = true; // 损坏的新键原样留着，不覆盖；玩家点了恢复才动
    notice("本地的进度指针读不出来，暂时没有覆盖它。", "备份后重建", () => {
      try { if (W.localStorage.getItem(`${key}.broken`) === null) W.localStorage.setItem(`${key}.broken`, raw); W.localStorage.setItem(key, JSON.stringify(importOld())); W.location.reload(); }
      catch { notice("重建失败：浏览器存储写不进去。"); }
    });
    return {};
  };
  B.saveStore = (key, store) => { if (!B.storeLocked) write(key, store); };
  // 已有槽读不到：服务端明确说没有这个档，且玩家当场确认，才另开；原档号记进 orphans，不丢
  B.reopen = (sceneId, r, store) => {
    if (!r || r.code !== "BAD_SAVE") return false;
    if (!W.confirm("这一场原来的存档在服务端找不到了。要另开一份新档吗？\n原档号会记下来，不会被删除。")) return false;
    const o = store.orphans && typeof store.orphans === "object" ? store.orphans : (store.orphans = {});
    (o[sceneId] = Array.isArray(o[sceneId]) ? o[sceneId] : []).push(store.saves[sceneId]);
    return true;
  };

  // —— 当幕动态表：先撤销上一幕，再整幕换入；表对象本身不换（旧闭包拿着引用）
  function undo() {
    if (!applied) return;
    const d = B.data, sc = applied.scene;
    delete d.goal[sc]; delete d.intro[sc]; delete d.topics[sc]; delete d.inspect.scenes[sc];
    d.cast[sc] = clone(base.cast[sc]); d.art[sc] = clone(base.art[sc]);
    for (const k of applied.people) d.people[k] = clone(base.people[k]);
    for (const k of Object.keys(d.inspect.chars)) delete d.inspect.chars[k];
    applied = null;
  }
  const unpin = () => { if (pinned) { B.data.art[pinned] = clone(base.art[pinned]); pinned = null; } };
  function apply(dyn) {
    undo(); unpin();
    const d = B.data, sc = dyn.scene, n = stages[sc] || dyn.stages || 1;
    if (!base.art[sc]) return; // 不在公开目录里的场：不填
    if (dyn.intro) d.intro[sc] = fill(n, dyn.intro);
    if (dyn.topics) d.topics[sc] = fill(n, dyn.topics);
    if (dyn.goal) d.goal[sc] = { arc: dyn.goal.arc, step: fill(n, dyn.goal.step) };
    const c = dyn.cast || {}, env = c.env || base.cast[sc].env;
    d.cast[sc] = { env: { label: env.label == null ? "四周" : env.label, text: fill(n, Array.isArray(env.text) ? env.text[0] : env.text) }, who: (c.who || []).map(w => ({ id: w.id, main: w.main, look: fill(n, w.look) })) };
    const a = dyn.art || {};
    d.art[sc] = { ...clone(base.art[sc]), bg: fill(n, a.bg || ""), node: fill(n, a.node || ""), next: fill(n, a.next || "") };
    const people = Object.keys(dyn.people || {}).filter(k => base.people[k]);
    for (const k of people) d.people[k] = { ...clone(base.people[k]), ...dyn.people[k] };
    const insp = dyn.inspect || {};
    for (const [k, v] of Object.entries(insp.chars || {})) d.inspect.chars[k] = v;
    if (insp.scene && insp.scene.stage) d.inspect.scenes[sc] = { stages: fill(n, insp.scene.stage), hotspots: insp.scene.hotspots || [] };
    applied = { save: dyn.save, scene: sc, stage: dyn.stage, ver: dyn.ver, people };
  }
  // —— 请求票：带当幕表的六个接口。进场（open、view）记这是第几次进场请求、目标档与目标场；
  //    场内请求记发出时已进入的是第几场、发给哪个档。目录、地图、跨场只读摘要（peek）不用票
  const SCENE_CALLS = ["open", "view", "act", "resolve", "stage", "notice"];
  const callOf = (path) => { const p = String(path); return /[?&]peek=1(&|$)/.test(p) ? "" : p.split("?")[0]; };
  B.ticket = (path, body, want) => {
    const name = callOf(path);
    if (!SCENE_CALLS.includes(name)) return null;
    const q = /[?&]save=([^&]+)/.exec(String(path)), save = body && typeof body.save === "string" ? body.save : q ? q[1] : null;
    if (name !== "open" && name !== "view") return { epoch, save };
    seq += 1; // 进场（读档或另开）：此前发出、还没回来的进场请求全部作废
    return { enter: seq, save, scene: name === "open" && body ? body.scene : want || null };
  };
  // 旧壳发场内请求前记下已进入的是第几场，回包后用 left 核对：人已进了别的场，这条回包就不归眼下这一场管
  B.at = () => epoch;
  B.left = (at) => at !== epoch;
  // 确认、撤回、放弃的请求身份：同一场里已有一条在途，就不再发第二条（连点两次撤回、撤回没回来又点确认，都只算第一条）。
  // 回包后用 mine 核对：人没换场，页面上的卡还是这条请求发出时的那一张，才轮得到它清卡、清忙状态
  B.claim = (actionId) => (resolving && resolving.epoch === epoch ? null : (claimed = { epoch, actionId }));
  B.mine = (rq, card) => !!rq && rq.epoch === epoch && !!card && card.actionId === rq.actionId;
  // 旧壳的每个接口请求都从这里发（send 是壳原来的请求函数，只管收发，不抛错）。
  //   · 写请求（行动、确认与撤回、换幕、察看留痕）照常立刻发出，在自己那个档上登记到回来为止，成败都注销；
  //   · 读档进场排在同一个档的写请求之后：发之前等在途的写请求回来；读档往返期间这个档又有写请求发出，
  //     手里这份就是旧快照，不交给旧壳，等写请求回来后重取。这样旧快照盖不住更新的状态，也遮不掉在途的换幕、行动与落账；
  //   · 等的时候又点了别处进场（票已不是最后一张）：不再发，也不再等。
  B.call = async (path, body, want, send) => {
    const tk = B.ticket(path, body, want), name = callOf(path);
    if (!tk || !tk.save || name === "open") return B.seen(path, await send(path, body), tk);
    const lane = lanes[tk.save] || (lanes[tk.save] = { n: 0, on: new Set() });
    if (!tk.enter) {
      const rq = name === "resolve" ? claimed : null, p = send(path, body);
      if (rq) { claimed = null; resolving = rq; }
      lane.n += 1; lane.on.add(p);
      try { return B.seen(path, await p, tk); }
      finally { lane.on.delete(p); if (rq && resolving === rq) resolving = null; }
    }
    for (;;) {
      while (lane.on.size && tk.enter === seq) await Promise.allSettled([...lane.on]);
      const n = lane.n, j = tk.enter === seq ? await send(path, body) : null;
      if (tk.enter !== seq || (!lane.on.size && lane.n === n)) return B.seen(path, j, tk);
    }
  };
  // 地图与场面互切：回地图撤掉当幕动态值（只留这一场「人在哪」的城内落点，地图要用它标位置）；回到场面再把最近放行的那一幕换回来
  B.mode = (m) => {
    mode = m;
    if (m !== "map") { if (cur && !applied) apply(cur); return; }
    if (!applied) return;
    const sc = applied.scene, node = B.data.art[sc].node;
    undo(); B.data.art[sc].node = node; pinned = sc;
  };
  // 旧壳每拿到一个接口响应都先过这里：混版与迟到的响应不放行，连 view 也不交给旧壳，免得旧档的画面盖住新场。
  //   · 进场回包：只认最后发出的那一次进场请求，回包的档、场要与票上的目标相符；放行后才算进了这一场。
  //   · 场内回包：发出时已进入的那一场必须还是眼下这一场，票上的档、回包的档与场都要与已进入的相符——
  //     进场还在路上时从旧场发出的请求，新场一放行就作废，不会把新场换回旧场。
  B.seen = (path, j, tk) => {
    if (!SCENE_CALLS.includes(callOf(path))) return j;
    const stale = { ok: false, code: "STALE_RESPONSE", message: "收到一条过期的回应，已忽略" };
    if (!tk) return stale;
    if (tk.enter ? tk.enter !== seq : tk.epoch !== epoch || !cur || tk.save !== cur.save) return stale;
    const dyn = j && j.view && j.view.dyn;
    if (!dyn) return j;
    if (dyn.release !== B.release) { notice("服务已经更新，请刷新页面后继续。", "刷新", () => W.location.reload()); return { ok: false, code: "STALE_RELEASE", message: "服务已经更新，请刷新页面后继续" }; }
    if (tk.enter ? (tk.save && dyn.save !== tk.save) || (tk.scene && dyn.scene !== tk.scene) : dyn.save !== cur.save || dyn.scene !== cur.scene) return stale;
    if (cur && cur.save === dyn.save && (dyn.ver < cur.ver || dyn.stage < cur.stage)) return stale;
    if (tk.enter) epoch += 1;
    cur = dyn;
    if (mode !== "map") apply(dyn); // 人在地图上：先记着，回到场面时再换入
    return j;
  };
  B.start = (run) => run();

  // —— 启动：先取同版的场目录与地图，再按顺序装旧闭包；缺表就停在重试，不让半初始化的壳运行
  const get = async (p) => { const r = await W.fetch(`./api/v7/${p}`, { cache: "no-store" }); const j = await r.json(); if (!j || j.ok !== true) throw new Error(p); return j; };
  const loadScript = (src) => new Promise((resolve, reject) => { const s = doc.createElement("script"); s.src = src; s.async = false; s.onload = resolve; s.onerror = () => reject(new Error(src)); doc.body.appendChild(s); });
  B.build = (s, m) => {
    const c = s.catalog;
    if (!c || !m || !Array.isArray(m.entries) || s.release !== m.release) throw new Error("mixed");
    B.release = s.release; B.allowForceRoll = s.allowForceRoll === true;
    stages = Object.fromEntries(c.sceneKeys.map(k => [k.id, k.stages])); sceneIds = c.sceneKeys.map(k => k.id);
    const cast = Object.fromEntries(Object.entries(c.cast).map(([id, x]) => [id, { env: { label: "四周", text: [""] }, who: x.who.map(w => ({ id: w.id, main: w.main, look: [""] })) }]));
    base = { cast: clone(cast), art: clone(c.art), people: clone(c.people) };
    B.data = {
      cities: c.cities, nations: c.nations, displayNation: m.displayNation, hideWorldMark: m.hideWorldMark, mapEntries: m.entries, locationBrief: c.locationBrief,
      decorRoutes: c.decorRoutes, city: c.city, art: c.art, open: c.open, extra: c.extra, people: c.people, factions: c.factions, cast, exprs: c.exprs,
      map: { ...c.map, width: m.width, height: m.height }, goal: {}, intro: {}, topics: {}, inspect: { humanoid: c.inspect.humanoid, chars: {}, scenes: {} },
    };
  };
  B.boot = async () => {
    clearNotice();
    try {
      const [s, m] = await Promise.all([get("scenes"), get("map")]);
      B.build(s, m);
    } catch { notice("切片数据没有取到，页面还没有启动。", "重试", () => B.boot()); return false; } // 取不到或混版：停在重试
    for (const src of ["./shell-data.js", "./shell-inspect.js", "./shell.js"]) await loadScript(src);
    return true;
  };
  if (!KEYS.manual) B.boot();
  return B;
}
