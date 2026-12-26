// 8095 切片 · 回合与兼容壳：注入源码数据源、假裁判与假执笔、临时档目录；兼容壳用内存里的最小模板。
// 不启动真实模型、不读 dist-slice、不读旧目录、不碰玩家存档。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSource, tempDirs, PERSONA_SENTINEL } from './loadSliceHarness.mjs';
import { createSliceServer } from '../scripts/slice/server.mjs';
import { scrubAudit, createStore } from '../scripts/slice/store.mjs';
import { sanitizeShell, replaceOnce, replaceConstLiteral, bootMain, NEW_KEY, OLD_KEY } from '../scripts/slice/compat.mjs';

const TENT = 'v7:lvji_tent';
const SECRET_INPUT = '臣想请太后明示，刘建一事朝廷打算如何处置？暗号·QWERTY-INPUT-0042';
const JUDGE = {
  talk: { n_read: '裁判读法·ZXQ-READ-5566', f_route: 'talk', a_acts: [{ type: 'say', text: '问安' }], d_public: '你开口问安。', n_touch: [] },
  check: { n_read: '裁判读法·ZXQ-READ-5566', f_route: 'check', a_acts: [{ type: 'say', text: '请太后示下' }], d_public: '你开口试探。', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'weak', risk: 'high' }, n_touch: [] },
};
const servers = [];
after(async () => { for (const s of servers) { s.closeAllConnections(); await new Promise(r => s.close(r)); } });

async function start(opts = {}) {
  const dirs = tempDirs('turn'), state = { judge: JUDGE.talk, judgeCalls: 0, prompts: [] };
  const server = createSliceServer({
    source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000,
    callJudge: async ({ messages }) => { state.judgeCalls++; state.prompts.push(JSON.stringify(messages)); return { ok: true, provider: 'local', model: 'fake', content: JSON.stringify(state.judge), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }; },
    writerStream: async ({ messages, onChunk }) => { state.prompts.push(JSON.stringify(messages)); state.writerPrompt = JSON.stringify(messages); const text = '帐中一时无人说话，只听得见炭火轻响，她抬眼看了你一眼。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' }; },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake', ...opts,
  });
  servers.push(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = (p, init) => fetch(`${base}${p}`, { redirect: 'manual', ...init });
  const api = async (p, body) => { const r = await raw(`/api/v7/${p}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}); return { status: r.status, ...(await r.json()) }; };
  const saved = id => JSON.parse(readFileSync(join(dirs.saves, `${id}.json`), 'utf8'));
  const logs = () => readdirSync(dirs.logs).map(f => readFileSync(join(dirs.logs, f), 'utf8')).join('');
  return { dirs, state, base, raw, api, saved, logs };
}
const settle = async (ms = 150) => new Promise(r => setTimeout(r, ms)); // 等后置执笔把正文与审计落完

test('场目录与开场：强骰缺省关，后幕标题不外露，未知场次不建档', async () => {
  const s = await start();
  const scenes = await s.api('scenes');
  assert.equal(scenes.allowForceRoll, false);
  assert.equal(scenes.scenes.length, 6);
  for (const sc of scenes.scenes) assert.deepEqual(sc.stages.slice(1), sc.stages.slice(1).map((_, i) => `第${i + 2}幕`), `${sc.id} 的后幕只给幕次`);
  assert.equal((await s.api('map')).release, scenes.release, '地图与场目录同一发布号');
  for (const scene of ['v7:nope', '__proto__', 'constructor', 7, null]) assert.equal((await s.api('open', { scene })).ok, false, `未知场次 ${String(scene)} 不建档`);
  assert.deepEqual(readdirSync(s.dirs.saves), [], '没有多出存档');
  const open = await s.api('open', { scene: TENT });
  assert.match(open.save, /^[a-f0-9-]{6,40}$/);
  assert.equal(open.view.stage.next, '下一幕', '只说还有下一幕，不给后幕标题');
  assert.deepEqual([open.view.dyn.scene, open.view.dyn.stage, open.view.dyn.save, open.view.dyn.release], [TENT, 0, open.save, scenes.release]);
  assert.ok(open.view.dyn.intro && !JSON.stringify(open.view).includes(PERSONA_SENTINEL.judge));
  const disk = s.saved(open.save);
  assert.equal(disk.busy, undefined, '进程内状态不落盘');
  assert.deepEqual([typeof disk.dice.seed, disk.dice.cursor], ['string', 0]);
  assert.deepEqual(readdirSync(s.dirs.saves), [`${open.save}.json`], '原子写：没有残留的临时文件');
  const version = await s.api('version');
  assert.deepEqual([version.ready, version.allowForceRoll, version.counts.scenes], [true, false, 6]);
});

test('一手对话：假裁判走通；角色提示进裁判与执笔提示词但各拿各的，响应里没有', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT });
  const act = await s.api('act', { save: open.save, text: SECRET_INPUT });
  assert.equal(act.ok, true); assert.equal(act.kind, 'result');
  await settle();
  const judgePrompt = s.state.prompts[0];
  assert.ok(judgePrompt.includes(PERSONA_SENTINEL.judge), '裁判提示词带角色提示');
  assert.ok(judgePrompt.includes('吕冀是吕雉的弟弟'), '裁判提示词带在场关系');
  assert.ok(s.state.writerPrompt.includes(PERSONA_SENTINEL.writer) && !s.state.writerPrompt.includes(PERSONA_SENTINEL.secret) && !s.state.writerPrompt.includes(PERSONA_SENTINEL.judge), '执笔拿不到秘密原因');
  assert.ok(!s.state.writerPrompt.includes(JUDGE.talk.n_read), '裁判的读法不进执笔提示词');
  const view = (await s.api(`view?save=${open.save}`)).view;
  for (const leak of [...Object.values(PERSONA_SENTINEL), JUDGE.talk.n_read]) { assert.ok(!JSON.stringify(act).includes(leak)); assert.ok(!JSON.stringify(view).includes(leak), '回看里也没有'); }
  const stream = await (await s.raw(`/api/v7/stream?save=${open.save}&action=${act.actionId}`)).text();
  for (const leak of Object.values(PERSONA_SENTINEL)) assert.ok(!stream.includes(leak), 'SSE 里没有');
});

test('审计日志：不记原话、裁判原文、档号与正文', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT });
  await s.api('act', { save: open.save, text: SECRET_INPUT });
  await settle();
  const log = s.logs();
  assert.ok(log.length > 0, '有审计记录');
  for (const leak of ['QWERTY-INPUT-0042', '臣想请太后', JUDGE.talk.n_read, open.save, '炭火轻响', ...Object.values(PERSONA_SENTINEL)]) assert.ok(!log.includes(leak), `日志里没有「${leak.slice(0, 8)}」`);
  const rec = JSON.parse(log.trim().split('\n')[0]);
  assert.equal(rec.scene, TENT); assert.equal(rec.inputChars, SECRET_INPUT.length); assert.match(rec.saveHash, /^[a-f0-9]{12}$/);
  const scrubbed = scrubAudit({ save: 'abcdef12', scene: TENT, input: 'x', judgeRaw: 'RAW', judgeParsed: { a: 1 }, result: { lines: ['L'] }, card: { title: 'T' }, privateNotes: ['P'], apiKey: 'sk-secret', errors: ['writer:自由文本 不该进来', 'judge:BAD_JSON'] });
  assert.ok(!/RAW|sk-secret|自由文本|"L"|"T"|"P"|abcdef12/.test(JSON.stringify(scrubbed)));
  assert.deepEqual(scrubbed.errors, ['writer', 'judge']);
});

test('掷骰：未授权强骰在落账前被拒；正常掷骰落账；同一 actionId 只回放不重掷', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT });
  s.state.judge = JUDGE.check;
  const card = await s.api('act', { save: open.save, text: '臣想请太后明示，刘建一事朝廷打算如何处置？' });
  assert.equal(card.kind, 'card'); assert.equal(card.card.check, true);
  const id = card.card.actionId, before = readFileSync(join(s.dirs.saves, `${open.save}.json`), 'utf8');
  for (const forceRoll of ['crit_success', 'crit_fail', 'success', 'fail', 'anything', true]) {
    const r = await s.api('resolve', { save: open.save, actionId: id, choice: 'roll', forceRoll });
    assert.deepEqual([r.status, r.code], [403, 'FORCE_ROLL_FORBIDDEN']);
  }
  assert.equal(readFileSync(join(s.dirs.saves, `${open.save}.json`), 'utf8'), before, '被拒的强骰没有动存档');
  assert.equal(s.saved(open.save).dice.cursor, 0, '预检与被拒的请求不消耗骰点');
  const r1 = await s.api('resolve', { save: open.save, actionId: id, choice: 'roll' });
  assert.equal(r1.kind, 'result'); assert.ok(r1.roll.face >= 1 && r1.roll.face <= 20); assert.equal(r1.roll.forced, undefined);
  assert.equal(s.saved(open.save).dice.cursor, 1, '掷一次进一格，随账本一起落盘');
  const r2 = await s.api('resolve', { save: open.save, actionId: id, choice: 'roll' });
  assert.equal(r2.replay, true); assert.deepEqual(r2.roll, r1.roll, '重复提交只回放');
  assert.equal(s.saved(open.save).dice.cursor, 1, '回放不消耗骰点');
  assert.equal(s.state.judgeCalls, 1);
});

test('隔离实例显式开强骰：场目录下发 true，指定骰果生效', async () => {
  const s = await start({ allowForceRoll: true });
  assert.equal((await s.api('scenes')).allowForceRoll, true);
  const open = await s.api('open', { scene: TENT });
  s.state.judge = JUDGE.check;
  const card = await s.api('act', { save: open.save, text: '臣想请太后明示，刘建一事朝廷打算如何处置？' });
  const r = await s.api('resolve', { save: open.save, actionId: card.card.actionId, choice: 'roll', forceRoll: 'crit_fail' });
  assert.deepEqual([r.roll.face, r.roll.tier], [1, 'crit_fail']);
  assert.equal(s.saved(open.save).dice.cursor, 0, '指定的骰果不走骰点游标');
});

test('存档：档号校验、坏档当作没有、换幕带出新一幕的动态表', async () => {
  const s = await start();
  for (const save of ['../etc/passwd', 'ABCDEF', 'a'.repeat(41), '']) assert.equal((await s.api(`view?save=${encodeURIComponent(save)}`)).ok, false);
  writeFileSync(join(s.dirs.saves, 'abcdef12.json'), '{"id":"abcdef12","scene":"v7:lvji_tent","sta');
  assert.equal((await s.api('view?save=abcdef12')).ok, false, '写了一半的坏档当作没有');
  writeFileSync(join(s.dirs.saves, 'abcdef13.json'), JSON.stringify({ id: 'abcdef13', scene: 'v7:gone', stage: 0 }));
  assert.equal((await s.api('view?save=abcdef13')).ok, false, '场次不在范围表里的档不接');
  const store = createStore({ saveDir: s.dirs.saves, logDir: s.dirs.logs });
  assert.throws(() => store.save({ id: '../x', scene: TENT, stage: 0 }), /档号不合法/);
  const open = await s.api('open', { scene: TENT }), intro0 = JSON.stringify(open.view.dyn.intro);
  const next = await s.api('stage', { save: open.save });
  assert.equal(next.ok, true);
  assert.deepEqual([next.view.dyn.stage, next.view.stage.index, next.view.stage.next], [1, 1, '']);
  assert.notEqual(JSON.stringify(next.view.dyn.intro), intro0);
  assert.deepEqual(Object.keys(next.view.dyn.people).sort(), ['lv_zhi'], '入夜只剩在场的人');
  assert.ok(next.view.dyn.ver > open.view.dyn.ver);
});

test('静态与来源：只出公开白名单，私有路径 403，根路径带查询串转页，跨源调用拒绝', async () => {
  const page = '<!doctype html><title>t</title>';
  const s = await start({ publicFiles: { 'slice.html': createHash('sha256').update(page).digest('hex') } });
  s.dirs.write('public/slice.html', page);
  s.dirs.write('saves/leak.json', '{}');
  assert.equal((await s.raw('/slice.html')).status, 200);
  const root = await s.raw('/?v7=v7%3Alvji_tent');
  assert.deepEqual([root.status, root.headers.get('location')], [302, '/slice.html?v7=v7%3Alvji_tent']);
  for (const p of ['/private/source.cjs', '/private/manifest.json', '/v7-private/constraints.json', '/v7-logs/', '/saves/leak.json', '/logs/x', '/.env', '/%2e%2e/saves/leak.json', '/..%2fsaves%2fleak.json']) assert.equal((await s.raw(p)).status, 403, `${p} 拒绝`);
  assert.equal((await s.raw('/nothing.js')).status, 404);
  assert.equal((await s.raw('/art/lead/x.webp')).status, 404, '没配外置素材根：素材路径不存在');
  assert.equal((await s.raw('/slice.html', { method: 'POST' })).status, 405);
  const cross = await s.raw('/api/v7/scenes', { headers: { Origin: 'http://evil.example' } });
  assert.equal(cross.status, 403);
  assert.equal((await s.raw('/api/v7/nope')).status, 404);
});

// ======================== 兼容壳（内存里的最小模板） ========================
const TEMPLATE = {
  'index.html': ['<head>', '  <!-- 外壳样式照搬 orig-ui/ 的复制件 -->', '  <link rel="stylesheet" href="./orig-ui/ui-new.css" />', '  <link rel="stylesheet" href="./orig-ui/ui-new-skin.css" />', '</head><body>',
    '<img class="sl-map-img" src="./real-data/liuchao-world-map.jpg" />', '  <script src="./shell-data.js"></script>', '  <script src="./shell-inspect.js"></script>', '  <script src="./shell.js"></script>', '</body>'].join('\n'),
  'shell.js': ['(function () {', '  const KEY = "liuchao.v7.ui"; // 旧键', '  let store = {};', '  try { store = JSON.parse(localStorage.getItem(KEY) || "{}") || {}; } catch { store = {}; }',
    '  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* 忽略 */ } };', '  const PREFER = ["甲城"];', '  const SKIP = ["some.location"]; // 旧说明',
    '  const TYPE_CLS = { 秘境: "blessed" };', '  const TYPE_NAME = { landmark: "地标" };', '  const MAP_W = 100, MAP_H = 50, MAX_S = 2.6;',
    '  // 内部备注：这里以前读 real-data',
    '  async function loadLocs() { let entries = []; try { entries = (await (await fetch("./real-data/locations.json")).json()).entries || []; } catch { toast("地点数据读不到"); } return entries; }',
    '  async function api(path) { const j = {}; return j && typeof j === "object" ? j : { ok: false, message: "代理返回异常" }; }',
    '  async function enter(sceneId, fresh) { if (!ok) { toast("后端不可用：请经 node server.mjs 打开本页"); return; } let v = null; if (!fresh && store.saves[sceneId]) { const r = await api(`view?save=${store.saves[sceneId]}`); if (r.ok) v = r.view; } }',
    '  async function loadOthers() { const r = await api(`view?save=${store.saves[id]}`); st.others[id] = r.ok ? r.view : null; }',
    '  const card = (c) => `${c.check ? `<button type="button" class="sl-force-roll" id="v7-force-great">必大成功</button>` : ""}`;',
    '  window.addEventListener("DOMContentLoaded", async () => { await loadLocs(); });', '})();'].join('\n'),
  'shell.css': '/* 来自 orig-ui/ 的说明 */\n.sl-map { color: red; }\n',
  'shell-data.js': ['window.SL_DATA = (function () {', '  const JK = "a.location.one", LY = "b.location.two";', '  const NATIONS = [{ id: "han", brief: "内嵌简介；带分号 ] } 的字符串" }];', '  const NATION_FIX = { "x": "jin" };',
    '  const BRIEF = { [LY]: "内嵌城市简介" };', '  const ROUTES = ["M0 0"];', '  const CITY = { /* 注释里的 } */ a: { nodes: [] } };', '  const ART = { s: { bg: ["x"] } };', '  const OPEN = { [JK]: ["s"] };', '  const EXTRA = ["t"]; // 说明',
    '  const GOAL = { s: { arc: "内嵌目标", step: ["一"] } };', '  const goalFor = (scene) => GOAL[scene] || null;', '  const INTRO = { s: [{ scene: `内嵌剧情 ${1 + 1} 段` }] };', '  const PEOPLE = { p: { name: "内嵌人物", brief: "人物推断" } };',
    '  const FACTIONS = { f: "派" };', '  const CAST = { s: { who: [] } };', '  const TOPICS = { s: [["内嵌话头"]] };', '  const EXPRS = ["neutral"];', '  return { GOAL, goalFor, JK, LY, NATIONS, PEOPLE };', '})();'].join('\n'),
  'shell-inspect.js': ['window.SL_INSPECT = (function () {', '  const D = window.SL_DATA;', '  const HUMANOID = { body: [0, 0, 1, 1] };', '  const LV_ATTIRE = (where) => [`内嵌衣着文案 ${where}`];', '  const CHARS = { p: { head: { text: ["内嵌热区文案"] } } };',
    '  const PALACE_HALL = [.1, .2, .3, .4], STREET_ARCH = [.5, .5, .6, .7];', '  const SCENES = { s: { stages: [{ bg: ["内嵌场景文案"] }] } };', '  const clampI = (i, n) => Math.max(0, Math.min(i | 0, n - 1));', '  return { HUMANOID, CHARS, SCENES, clampI };', '})();'].join('\n'),
};

test('兼容壳：模板里的数据表全部剥掉、锚点全部换好，纯函数保留', () => {
  const out = sanitizeShell(TEMPLATE), all = Object.values(out).join('\n');
  assert.deepEqual(Object.keys(out), ['slice.html', 'shell.js', 'shell.css', 'shell-data.js', 'shell-inspect.js']);
  for (const gone of ['内嵌', '人物推断', 'orig-ui', 'real-data', 'server.mjs', '内部备注', 'a.location.one', 'some.location', `"${OLD_KEY}"`]) assert.ok(!all.includes(gone), `外置壳里没有「${gone}」`);
  assert.ok(out['slice.html'].includes('<script src="./boot.js"></script>') && !out['slice.html'].includes('shell-data.js'));
  assert.ok(out['slice.html'].includes('href="./ui-new.css"') && out['slice.html'].includes('src="./liuchao-world-map.jpg"'));
  assert.ok(out['shell.js'].includes(`const KEY = "${NEW_KEY}"`) && out['shell.js'].includes('window.__SL_BOOT.loadStore(KEY)') && out['shell.js'].includes('window.__SL_BOOT.saveStore(KEY, store)'));
  assert.ok(out['shell.js'].includes('c.check && window.__SL_BOOT.allowForceRoll === true ?'), '强骰按钮只在授权时渲染');
  assert.ok(out['shell.js'].includes('window.__SL_BOOT.reopen(sceneId, r, store)'), '已有槽读档失败不自动另开');
  assert.ok(out['shell.js'].includes('&peek=1`'), '跨场只读摘要带标记');
  assert.ok(out['shell-data.js'].includes('const goalFor = (scene) => GOAL[scene] || null;') && out['shell-inspect.js'].includes('const clampI ='), '纯函数原样保留');
  assert.ok(out['shell-data.js'].includes('const CITY = B.city;') && out['shell-inspect.js'].includes('const SCENES = B.inspect.scenes;'));
  for (const f of ['shell.js', 'shell-data.js', 'shell-inspect.js']) assert.doesNotThrow(() => new Function(out[f]), `${f} 仍是合法脚本`);
});

test('兼容壳：锚点未命中或多命中都拒绝构建', () => {
  const broken = (file, from, to) => ({ ...TEMPLATE, [file]: TEMPLATE[file].replace(from, to) });
  assert.throws(() => sanitizeShell(broken('shell.js', 'const KEY = "liuchao.v7.ui";', 'const KEY = "other";')), /命中 0 次/);
  assert.throws(() => sanitizeShell(broken('shell.js', '  const SKIP = ["some.location"]; // 旧说明', '  const SKIP = ["a"];\n  const SKIP = ["b"];')), /命中 2 次/);
  assert.throws(() => sanitizeShell(broken('shell-data.js', '  const TOPICS = ', '  const TOPICZ = ')), /TOPICS 命中 0 次/);
  assert.throws(() => sanitizeShell(broken('shell-data.js', '  const EXPRS = ["neutral"];', '  const EXPRS = ["neutral"')), /不是完整的字面量/);
  assert.throws(() => sanitizeShell(broken('shell.js', '})();', '  const leftover = "./real-data/x.json";\n})();')), /还留着旧路径/);
  assert.throws(() => sanitizeShell({ ...TEMPLATE, 'shell.css': undefined }), /缺模板文件/);
  assert.throws(() => replaceOnce('a b a', 'a', 'c', '甲'), /命中 2 次/);
  assert.equal(replaceConstLiteral('  const X = { a: "}", b: [1, { c: `]` }] };\n  const Y = 1;', 'X', 'B.x'), '  const X = B.x;\n  const Y = 1;');
});

// —— 启动脚本：在假的浏览器环境里跑
function fakeWindow(initial = {}) {
  const data = new Map(Object.entries(initial)), writes = [], removed = [], notes = [];
  const el = () => ({ setAttribute() {}, appendChild(c) { (this.children ||= []).push(c); }, remove() { notes.push('__cleared__'); }, set textContent(t) { notes.push(t); }, children: [] });
  const W = {
    localStorage: { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => { writes.push(k); data.set(k, String(v)); }, removeItem: k => { removed.push(k); data.delete(k); } },
    document: { getElementById: () => null, createElement: el, body: { appendChild() {} } },
    location: { reload() {} }, confirm: () => false, fetch: async () => { throw new Error('offline'); },
  };
  return { W, data, writes, removed, notes };
}
const CATALOG = {
  cities: ['c1', 'c2'], nations: [], decorRoutes: [], city: {}, locationBrief: {}, open: { c1: ['s'] }, extra: [], factions: {}, exprs: ['neutral'], map: { maxScale: 2, prefer: [], typeClass: {}, typeName: {} },
  art: { s: { loc: 'c1', lead: 'p', name: '场', bg: ['bg0'], node: ['n0'], next: [] }, t: { loc: 'c1', lead: '', name: '别场', bg: ['x'], node: [''], next: [] } },
  people: { p: { name: '甲', art: 'a.png', role: '', tie: '', edge: '', brief: '', state: '' }, q: { name: '乙', role: '', tie: '', edge: '', brief: '', state: '' } },
  cast: { s: { who: [{ id: 'p', main: true }, { id: 'q', main: false }] }, t: { who: [] } }, inspect: { humanoid: {} }, sceneKeys: [{ id: 's', stages: 2 }, { id: 't', stages: 1 }],
};
const SCENES_RES = { ok: true, release: 'r1', allowForceRoll: false, catalog: CATALOG }, MAP_RES = { ok: true, release: 'r1', entries: [], displayNation: {}, hideWorldMark: [], width: 10, height: 5 };
const dyn = (over = {}) => ({ release: 'r1', save: 'aaaaaa', scene: 's', stage: 0, stages: 2, ver: 1, intro: { scene: '第一幕开场' }, topics: ['话头一'], goal: { arc: '大方向', step: '第一步' },
  art: { bg: 'bg0', node: 'n0', next: '等到入夜' }, cast: { env: { label: '四周', text: '环境一' }, who: [{ id: 'p', main: true, look: '样子一' }, { id: 'q', main: false, look: '乙的样子' }] },
  people: { p: { role: '身份', tie: '称呼', edge: '初识', brief: '简介一', state: '' }, q: { role: '乙身份', tie: '', edge: '', brief: '', state: '伤着' } }, inspect: { chars: { p: { head: {} } }, scene: { stage: { name: '一' }, hotspots: [] } }, ...over });
const boot = (initial) => { const env = fakeWindow(initial); const B = bootMain(env.W, { NEW_KEY, OLD_KEY, manual: true }); B.build(structuredClone(SCENES_RES), structuredClone(MAP_RES)); return { ...env, B }; };
// 旧壳的一次接口往返：发出时取票，回来时带票过闸（body 缺省时从响应里取档号与场次，等于「请求的就是这个档」）
const call = (B, path, j, body) => { const d = j.view.dyn, name = path.split('?')[0]; return B.seen(path, j, B.ticket(path, body || (name === 'open' ? { scene: d.scene } : name === 'view' ? undefined : { save: d.save }))); };

test('启动脚本：新键不存在时只读导入旧键一次；旧键从不写删', () => {
  const old = JSON.stringify({ saves: { s: 'abcdef-123456', ghost: 'abcdef-999999', t: '../../etc' }, judge: 'minimax', rollCard: false, last: 's', junk: { deep: 1 } });
  const { B, data, writes, removed } = boot({ [OLD_KEY]: old });
  const store = B.loadStore(NEW_KEY);
  assert.deepEqual(store.saves, { s: 'abcdef-123456' }, '只复制范围内场次的合法档号');
  assert.deepEqual([store.judge, store.rollCard, store.last, store.imported.from, store.junk], ['minimax', false, 's', OLD_KEY, undefined]);
  assert.equal(data.get(OLD_KEY), old, '旧键内容原样');
  assert.ok(!writes.includes(OLD_KEY) && !removed.includes(OLD_KEY), '旧键没有被写或删');
  assert.deepEqual(writes, [NEW_KEY]);
  data.set(OLD_KEY, JSON.stringify({ saves: { t: 'ffffff-000000' } }));
  assert.deepEqual(boot(Object.fromEntries(data)).B.loadStore(NEW_KEY).saves, { s: 'abcdef-123456' }, '新键已在：不再读旧键');
});

test('启动脚本：新键损坏不覆盖；写失败不中断', () => {
  const { B, data, writes, notes } = boot({ [NEW_KEY]: '{"saves":{"s":"abc', [OLD_KEY]: JSON.stringify({ saves: { s: 'abcdef-123456' } }) });
  assert.deepEqual(B.loadStore(NEW_KEY), {});
  B.saveStore(NEW_KEY, { saves: { s: 'ffffff-111111' } });
  assert.equal(data.get(NEW_KEY), '{"saves":{"s":"abc', '损坏的新键原样留着');
  assert.deepEqual(writes, []); assert.ok(notes.some(t => /读不出来/.test(t)), '给了恢复提示');
  const full = boot({ [NEW_KEY]: '{}' });
  full.W.localStorage.setItem = () => { throw new Error('quota'); };
  assert.doesNotThrow(() => full.B.saveStore(NEW_KEY, { saves: {} }));
  assert.ok(full.notes.some(t => /存不进浏览器/.test(t)));
});

test('启动脚本：已有槽读不到时不自动另开；服务端明确没有且玩家确认才另开，原档号留底', () => {
  const { B, W } = boot({});
  const store = { saves: { s: 'abcdef-123456' } };
  assert.equal(B.reopen('s', { ok: false, code: 'PROXY_UNREACHABLE' }, store), false, '连不上：只能重试');
  assert.equal(B.reopen('s', { ok: false, code: 'BAD_SAVE' }, store), false, '玩家没确认：不另开');
  W.confirm = () => true;
  assert.equal(B.reopen('s', { ok: false, code: 'BAD_SAVE' }, store), true);
  assert.deepEqual(store.orphans, { s: ['abcdef-123456'] });
});

test('启动脚本：当幕动态表原位换入，换幕先撤销；迟到、混版、跨场摘要都不动当幕表', () => {
  const { B } = boot({});
  const d = B.data, refs = { intro: d.intro, people: d.people, cast: d.cast, art: d.art, chars: d.inspect.chars };
  assert.deepEqual([d.intro, d.topics, d.goal, d.people.p.brief, d.cast.s.who[0].look], [{}, {}, {}, '', ['']], '启动后只有空占位');
  const r1 = { ok: true, view: { dyn: dyn() } };
  B.mode('scene');
  assert.equal(call(B, 'open', r1), r1);
  assert.deepEqual(d.intro.s, [{ scene: '第一幕开场' }, { scene: '第一幕开场' }], '后幕的格子填的是当前幕，没有未来内容');
  assert.deepEqual([d.people.p.brief, d.people.p.art, d.people.q.state, d.goal.s.step[1], d.art.s.bg, d.art.s.name], ['简介一', 'a.png', '伤着', '第一步', ['bg0', 'bg0'], '场']);
  assert.ok(d.inspect.chars.p && d.inspect.scenes.s);
  // 换到第二幕：乙离场
  call(B, 'stage', { ok: true, view: { dyn: dyn({ stage: 1, ver: 2, intro: { scene: '第二幕开场' }, topics: null, goal: null, cast: { env: null, who: [{ id: 'p', main: true, look: '样子二' }] }, people: { p: { role: '身份', tie: '', edge: '熟识', brief: '简介二', state: '' } }, inspect: { chars: {}, scene: { stage: null, hotspots: [] } } }) } });
  assert.deepEqual(d.intro.s, [{ scene: '第二幕开场' }, { scene: '第二幕开场' }]);
  assert.deepEqual([d.topics.s, d.goal.s, d.people.q.state, d.people.p.brief, d.inspect.chars.p, d.inspect.scenes.s], [undefined, undefined, '', '简介二', undefined, undefined], '上一幕的动态值已撤销');
  assert.ok(!JSON.stringify(d).includes('第一幕开场') && !JSON.stringify(d).includes('伤着'));
  // 迟到的第一幕响应
  const late = call(B, 'act', { ok: true, view: { dyn: dyn({ ver: 1 }) } });
  assert.deepEqual([late.ok, late.code, late.view], [false, 'STALE_RESPONSE', undefined]);
  assert.equal(d.people.p.brief, '简介二');
  // 混版
  const mixed = call(B, 'act', { ok: true, view: { dyn: dyn({ release: 'r2', stage: 1, ver: 3 }) } });
  assert.deepEqual([mixed.ok, mixed.code], [false, 'STALE_RELEASE']);
  // 跨场只读摘要：别场的 view 不进当幕表
  const peek = { ok: true, view: { dyn: dyn({ scene: 't', save: 'bbbbbb', people: { p: { brief: '别场里的简介' } } }) } };
  assert.equal(B.seen('view?save=bbbbbb&peek=1', peek), peek);
  assert.equal(d.people.p.brief, '简介二'); assert.equal(d.intro.t, undefined);
  // 换场：上一场的动态值清掉
  call(B, 'open', { ok: true, view: { dyn: dyn({ scene: 't', save: 'cccccc', stages: 1, cast: { env: null, who: [] }, people: {}, goal: null, topics: null, intro: { scene: '别场开场' } }) } });
  assert.deepEqual([d.intro.s, d.people.p.brief, d.cast.s.who[0].look, d.art.s.bg], [undefined, '', [''], ['bg0']]);
  assert.deepEqual(d.intro.t, [{ scene: '别场开场' }]);
  assert.ok(d.intro === refs.intro && d.people === refs.people && d.cast === refs.cast && d.art === refs.art && d.inspect.chars === refs.chars, '表对象本身没换（旧闭包拿着引用）');
});

test('启动脚本：场目录与地图不同版、或取不到，就停在重试，不启动旧壳', async () => {
  const env = fakeWindow({}), B = bootMain(env.W, { NEW_KEY, OLD_KEY, manual: true });
  assert.throws(() => B.build(structuredClone(SCENES_RES), { ...MAP_RES, release: 'r2' }));
  assert.equal(B.data, null);
  assert.equal(await B.boot(), false);
  assert.ok(env.notes.some(t => /没有取到/.test(t)));
  assert.equal(B.allowForceRoll, false, '缺字段视为不允许强骰');
});
