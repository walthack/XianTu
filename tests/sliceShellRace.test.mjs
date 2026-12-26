// 8095 切片 · 第三、四轮返修：壳调用层的换场交错、同档重进与在途写请求、重复撤回。
// 走的是壳自己的 enter、api、act、resolve、nextStage（经 hookShell 接线后的原函数），接口打到进程内的源码服务，只把回包的交付顺序握在手里。
// 默认用仓库里的替身壳（tests/fixtures/sliceShellStandin.js，调用路径与锚点同外置壳）；给了 SLICE_COMPAT_ROOT 时，再用锁定的外置壳各跑一遍。
// 不读 dist-slice、不启动真实模型、不碰玩家存档。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSource, tempDirs } from './loadSliceHarness.mjs';
import { createSliceServer } from '../scripts/slice/server.mjs';
import { bootMain, hookShell, loadCompat, NEW_KEY, OLD_KEY } from '../scripts/slice/compat.mjs';

const A = 'v7:lvji_tent', B = 'v7:lvzhi_chain';
const STANDIN = readFileSync(new URL('./fixtures/sliceShellStandin.js', import.meta.url), 'utf8');
const CHECK = { n_read: '读法', f_route: 'check', a_acts: [{ type: 'say', text: '请太后示下' }], d_public: '你开口试探。', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'weak', risk: 'high' }, n_touch: [] };
const servers = [];
after(async () => { for (const s of servers) { s.closeAllConnections(); await new Promise(r => s.close(r)); } });

/** 什么都能点、能调、能赋值的页面替身：壳照常画界面，但画到哪儿都不报错。 */
function anything(fixed = {}) {
  const bag = { ...fixed };
  const p = new Proxy(function () {}, {
    get: (_, k) => (k in bag ? bag[k] : k === 'then' ? undefined : k === Symbol.toPrimitive ? () => '' : k === Symbol.iterator ? () => [][Symbol.iterator]() : k === 'length' ? 0 : anything()),
    set: (_, k, v) => { bag[k] = v; return true; },
    has: (_, k) => k in bag,
    apply: () => anything(),
    construct: () => anything(),
  });
  return p;
}

/** 起源码服务 ＋ 启动脚本 ＋ 一份壳。scripts 是按顺序执行的壳脚本文本（最后一份是交互脚本）。 */
async function page(scripts) {
  const dirs = tempDirs('race');
  const server = createSliceServer({
    source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000, log: () => {},
    callJudge: async () => ({ ok: true, provider: 'local', model: 'fake', content: JSON.stringify(CHECK), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }),
    writerStream: async ({ onChunk }) => { const text = '帐中一时无人说话，只听得见炭火轻响。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' }; },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake',
  });
  servers.push(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v7/`;
  const direct = async (p) => (await fetch(base + p)).json();

  // 回包闸：请求照常立刻打到服务端，只是命中 hold 的那一条先不交给壳，等放行
  const holds = [], sent = [], streams = [], broken = [];
  const hold = (pred) => { let open; const h = { pred, gate: new Promise(r => { open = r; }) }; holds.push(h); return () => { holds.splice(holds.indexOf(h), 1); open(); }; };
  const stubFetch = async (url, init) => {
    const path = String(url).replace('./api/v7/', ''), body = init && init.body ? JSON.parse(init.body) : null;
    if (broken.some((f, i) => f(path, body) && broken.splice(i, 1))) throw new Error('断网'); // 这一条根本没到服务端
    sent.push({ path, body });
    const h = holds.find(x => x.pred(path, body));
    const j = await (await fetch(base + path, init)).json();
    if (h) await h.gate;
    return { json: async () => j };
  };
  const data = new Map();
  const W = anything({
    localStorage: { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) },
    document: anything({ baseURI: 'http://slice.test/', getElementById: () => anything(), querySelectorAll: () => [], activeElement: null }),
    location: { search: '', reload() {} }, confirm: () => false, fetch: stubFetch,
    EventSource: function (url) { streams.push(url); this.close = () => {}; },
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0, matchMedia: () => ({ matches: false }),
  });
  const boot = bootMain(W, { NEW_KEY, OLD_KEY, manual: true });
  boot.build(await direct('scenes'), await direct('map'));
  boot.start = () => {}; // 启动回调只管地图初始化与键盘绑定，这里不走
  // 壳脚本里的裸名字（document、fetch、localStorage……）都落到页面替身上；语言自带的全局照旧
  const scope = new Proxy({}, { has: (_, k) => typeof k === 'string' && (k === 'window' || k in W || !(k in globalThis)), get: (_, k) => (k === 'window' ? W : typeof k === 'string' ? W[k] : undefined) });
  const last = scripts.length - 1;
  scripts.forEach((code, i) => {
    if (i === last) { const end = code.lastIndexOf('})();'); assert.ok(end > 0, '交互脚本是一个立即执行的闭包'); code = `${code.slice(0, end)}  window.__T = { st, store, enter, act, resolve, nextStage, setMode };\n${code.slice(end)}`; }
    new Function('scope', `with (scope) {\n${code}\n}`)(scope);
  });
  const T = W.__T;
  /** 档号、动态表、待确认卡是否都指着同一场：壳状态、启动脚本的当幕表、服务端的档三方对照。 */
  const consistent = async (scene, why) => {
    const sv = T.store.saves[scene], srv = (await direct(`view?save=${sv}&peek=1`)).view, other = scene === A ? B : A;
    assert.deepEqual([T.st.sceneId, T.st.view.scene, T.st.view.save, T.st.view.dyn.scene, T.st.view.dyn.save], [scene, scene, sv, scene, sv], `${why}：壳的场、视图、档号`);
    assert.ok(Array.isArray(boot.data.intro[scene]) && boot.data.intro[other] === undefined && boot.data.goal[other] === undefined && boot.data.topics[other] === undefined, `${why}：动态表（开场白、目标、话头）只有这一场的`);
    assert.equal(T.st.card ? T.st.card.actionId : null, srv.pending ? srv.pending.actionId : null, `${why}：壳上的待确认卡就是这一档在服务端的那张`);
  };
  /** 同一个档里：页面与服务端的幕序号、版本一致，待确认卡是同一张。返回 [幕序号, 版本]。 */
  const synced = async (scene, why) => {
    await consistent(scene, why);
    const srv = (await direct(`view?save=${T.store.saves[scene]}&peek=1`)).view, at = [T.st.view.stage.index, T.st.view.dyn.ver];
    assert.deepEqual(at, [srv.stage.index, srv.dyn.ver], `${why}：页面与服务端的幕、版本`);
    return at;
  };
  const server$ = async (scene) => (await direct(`view?save=${T.store.saves[scene]}&peek=1`)).view;
  return { T, boot, hold, sent, streams, direct, consistent, synced, server$, breakNext: (pred) => broken.push(pred) };
}
const until = async (cond) => { while (!(await cond())) await new Promise(r => setTimeout(r, 5)); };
const pause = (ms = 80) => new Promise(r => setTimeout(r, ms));
const SAY = '臣有一事想请太后明示。', SAY2 = '臣还有一事，想再请太后明示。';

const SHELLS = [['替身壳', () => [hookShell(STANDIN)]]];
if (process.env.SLICE_COMPAT_ROOT) SHELLS.push(['锁定的外置壳', () => { const { files } = loadCompat(process.env.SLICE_COMPAT_ROOT); return [files['shell-data.js'], files['shell-inspect.js'], hookShell(files['shell.js'])]; }]);
test('外置壳交错用例：给了 SLICE_COMPAT_ROOT 才用锁定的外置壳再跑一遍', { skip: process.env.SLICE_COMPAT_ROOT ? false : '没有给 SLICE_COMPAT_ROOT：以下用例只跑了替身壳' }, () => { assert.equal(SHELLS.length, 2); });

for (const [name, scripts] of SHELLS) {
  test(`壳交错·${name}：进 B 的回包还在路上时从 A 发出的行动，迟到后不能把 B 盖成 A`, async () => {
    const { T, hold, sent, streams, direct, consistent } = await page(scripts());
    await T.enter(A);
    await consistent(A, '进了 A');
    const freeB = hold((p, b) => p === 'open' && b.scene === B), freeAct = hold(p => p === 'act');
    const goB = T.enter(B);                                         // 从「更多」进 B：回包先扣着
    while (!sent.some(x => x.path === 'open' && x.body.scene === B)) await new Promise(r => setImmediate(r)); // 等进场请求真的发出去（外置壳进场前还要先等场目录）
    const lateA = T.act('臣想请太后明示，刘建一事朝廷打算如何处置？'); // 人还在 A：发出一手要判定的行动
    await new Promise(r => setTimeout(r, 150));                     // 两条请求都已到服务端并处理完，回包都扣着
    const aSave = T.store.saves[A];
    assert.deepEqual(sent.filter(x => x.path === 'act').map(x => x.body.save), [aSave], '这一手确实是从 A 发出去的');
    freeB(); await goB;
    await consistent(B, 'B 的开场回包交付后');
    freeAct(); await lateA;
    await consistent(B, 'A 的行动回包迟到后');
    assert.deepEqual([T.st.busy, T.st.card, T.st.mode, streams.length], ['', null, 'scene', 0], 'B 不忙、没有 A 的判定卡、没有替 A 开正文流');
    assert.ok((await direct(`view?save=${aSave}&peek=1`)).view.pending, '（A 那一手在服务端确实出了卡，只是不该出现在 B 里）');
    // 接着在 B 行动：发给 B 的档，出的是 B 的卡；确认时取的也是 B 的档
    await T.act('臣有一事想请太后明示。');
    assert.equal(sent.filter(x => x.path === 'act').pop().body.save, T.store.saves[B]);
    assert.ok(T.st.card, 'B 自己的行动照常出卡');
    await consistent(B, '在 B 出卡后');
    await T.resolve('abandon');
    assert.deepEqual([sent.filter(x => x.path === 'resolve').pop().body.save, T.st.card], [T.store.saves[B], null]);
    await consistent(B, '在 B 放弃这张卡后');
    // 回到 A：A 那张卡还在，仍归 A
    await T.enter(A);
    await consistent(A, '回到 A');
    assert.ok(T.st.card, 'A 的卡回到 A 才出现');
  });

  test(`壳交错·${name}：A 的撤回回包等进了 B 才到（STALE_RESPONSE），不清 B 的卡、不清 B 的忙状态`, async () => {
    const { T, hold, sent, consistent } = await page(scripts());
    await T.enter(B); await T.act('臣有一事想请太后明示。');
    await T.enter(A); await T.act('臣想请太后明示，刘建一事朝廷打算如何处置？');
    const aCard = T.st.card.actionId, aSave = T.store.saves[A], bSave = T.store.saves[B];
    await consistent(A, 'A、B 各有一张待确认卡，人在 A');
    const freeRevise = hold((p, b) => p === 'resolve' && b.save === aSave);
    const revise = T.resolve('revise');                              // 在 A 撤回：回包扣着
    await T.enter(B);                                                // B 读档成功
    await consistent(B, '读档进了 B');
    const bCard = T.st.card.actionId;
    assert.notEqual(bCard, aCard);
    const freeRoll = hold((p, b) => p === 'resolve' && b.save === bSave);
    const roll = T.resolve('roll');                                  // B 正在落账：忙着
    assert.equal(T.st.busy, '落账中…');
    freeRevise(); await revise;                                      // A 的撤回回包这时才到
    assert.deepEqual([T.st.busy, T.st.card && T.st.card.actionId, T.st.banner, T.st.draft, T.st.verb], ['落账中…', bCard, '', '', null], '迟到的撤回回包：B 的卡、忙状态、提示与输入框都没动');
    assert.deepEqual([T.st.sceneId, T.st.view.scene, T.st.view.save], [B, B, bSave]);
    freeRoll(); await roll;
    assert.deepEqual([T.st.busy, T.st.card, T.st.view.save, T.st.view.pending], ['', null, bSave, null], 'B 自己的确认照常落账');
    assert.deepEqual(sent.filter(x => x.path === 'resolve').map(x => [x.body.save, x.body.actionId, x.body.choice]), [[aSave, aCard, 'revise'], [bSave, bCard, 'roll']]);
    await consistent(B, 'B 落账后');
    await T.enter(A);
    await consistent(A, '回到 A：撤回在服务端已生效，卡不在了');
    assert.equal(T.st.card, null);
  });

  test(`壳交错·${name}：A 的换幕回包等进了 B 才到，不动 B 的视图与忙状态`, async () => {
    const { T, hold, consistent } = await page(scripts());
    await T.enter(A);
    const freeStage = hold(p => p === 'stage');
    const stage = T.nextStage();
    T.st.busy = '';                                                  // 换幕请求挂着不回时，玩家仍可能经别的入口离开；这里直接放开忙锁来造这种交错
    await T.enter(B);
    T.st.busy = 'B 正忙';
    freeStage(); await stage;
    assert.equal(T.st.busy, 'B 正忙');
    T.st.busy = '';
    await consistent(B, 'A 的换幕回包迟到后');
  });

  // —— 第四轮：同档重进与在途写请求。全程不手动改忙状态；enter、nextStage、act、resolve 就是「更多」、换幕、发送、卡上三个按钮各自调的那个函数，各自的忙与卡判断原样生效
  test(`同档重进·${name}：重进的读档回包先交付、换幕回包后交付，页面与服务端一致停在第二幕，再换幕不跳幕`, async () => {
    const { T, hold, sent, synced, server$ } = await page(scripts());
    await T.enter(B);
    assert.deepEqual(await synced(B, '进了连续场第一幕'), [0, 1]);
    const views = () => sent.filter(x => x.path.startsWith('view?') && !x.path.includes('peek')).length, v0 = views();
    const freeView = hold(p => p.startsWith('view?') && !p.includes('peek')), freeStage = hold(p => p === 'stage');
    const again = T.enter(B);                                        // 从「更多」再点当前这一场：读档回包扣着
    await until(() => views() > v0);
    const stage = T.nextStage();                                     // 趁这时换幕
    await until(async () => (await server$(B)).stage.index === 1);   // 服务端已换到第二幕
    assert.equal(T.st.busy, '时辰推移…');
    freeView(); await pause();                                       // 先交付先前的读档
    freeStage(); await Promise.all([again, stage]);                  // 后交付换幕
    assert.deepEqual(await synced(B, '两条回包都交付后'), [1, 2], '页面与服务端都在第二幕');
    assert.equal(T.st.busy, '');
    await T.nextStage();                                             // 依页面再换一幕
    assert.deepEqual(await synced(B, '再换一幕'), [2, 3], '从第二幕到第三幕，没有跳幕');
    assert.equal(sent.filter(x => x.path === 'stage').length, 2);
  });

  test(`同档重进·${name}：重进的读档回包先交付、行动回包后交付，页面显示服务端那张待确认卡，下一手换不掉它`, async () => {
    const { T, hold, sent, synced, server$ } = await page(scripts());
    await T.enter(B);
    const views = () => sent.filter(x => x.path.startsWith('view?') && !x.path.includes('peek')).length, v0 = views();
    const freeView = hold(p => p.startsWith('view?') && !p.includes('peek')), freeAct = hold(p => p === 'act');
    const again = T.enter(B);
    await until(() => views() > v0);
    const acting = T.act(SAY);                                       // 趁这时出手
    await until(async () => !!(await server$(B)).pending);           // 服务端已出卡
    const card = (await server$(B)).pending.actionId;
    freeView(); await pause();
    freeAct(); await Promise.all([again, acting]);
    assert.equal(T.st.card && T.st.card.actionId, card, '页面上就是服务端那张待确认卡');
    await synced(B, '两条回包都交付后');
    assert.equal(T.st.busy, '');
    await T.act(SAY2);                                               // 卡还在：下一手发不出去
    assert.equal(sent.filter(x => x.path === 'act').length, 1, '没有第二手行动打到服务端');
    assert.equal((await server$(B)).pending.actionId, card, '服务端的卡没有被换掉');
    await T.resolve('abandon');
    assert.equal(T.st.card, null);
    await synced(B, '放弃这张卡后');
  });

  test(`同档重进·${name}：撤回还没回来就重进这一场，读档排在撤回之后，拿到的是撤回后的状态`, async () => {
    const { T, hold, sent, synced } = await page(scripts());
    await T.enter(B); await T.act(SAY);
    const views = () => sent.filter(x => x.path.startsWith('view?') && !x.path.includes('peek')).length, v0 = views();
    const freeRevise = hold(p => p === 'resolve');
    const revise = T.resolve('revise');                              // 撤回不占忙状态，回包扣着
    const again = T.enter(B);
    await pause();
    assert.equal(views(), v0, '撤回还没回来：读档先不发');
    freeRevise(); await Promise.all([revise, again]);
    assert.equal(views(), v0 + 1);
    assert.equal(T.st.card, null);
    await synced(B, '撤回与重进都落定后');
  });

  test(`同档重进·${name}：写请求没发出去（断网）也放开排队与互斥，之后照常重进、照常放弃`, async () => {
    const { T, synced, breakNext } = await page(scripts());
    await T.enter(B); await T.act(SAY);
    const card = T.st.card.actionId;
    breakNext(p => p === 'resolve');
    await T.resolve('revise');                                       // 这一条没到服务端
    assert.equal(T.st.card, null, '壳按原样收起这张卡并给出提示');
    await T.enter(B);                                                // 没有卡死；服务端的卡还在，重进后回到页面上
    assert.equal(T.st.card && T.st.card.actionId, card);
    await T.resolve('abandon');                                      // 互斥已放开
    assert.equal(T.st.card, null);
    await synced(B, '放弃后');
  });

  // —— 第四轮：同一场内重复撤回。第一次撤回的回包扣着，再点第二次；三条用例分别接着换幕出新卡、出新卡并确认、同幕出新卡
  const dupRevise = async () => {
    const pg = await page(scripts()), { T, hold, server$ } = pg;
    await T.enter(B); await T.act(SAY);
    const first = T.st.card.actionId;
    let n = 0;
    const freeFirst = hold(p => p === 'resolve' && n++ === 0);
    const revise1 = T.resolve('revise');                             // 第一次撤回：回包扣着
    await until(async () => !(await server$(B)).pending);            // 服务端已撤回
    await T.resolve('revise');                                       // 第二次撤回
    const resolves = () => pg.sent.filter(x => x.path === 'resolve').map(x => [x.body.actionId, x.body.choice]);
    return { ...pg, first, freeFirst, revise1, resolves };
  };

  test(`重复撤回·${name}：换到下一幕出了新卡，旧撤回的回包迟到，不清新卡`, async () => {
    const { T, synced, first, freeFirst, revise1, resolves } = await dupRevise();
    await T.nextStage(); await T.act(SAY2);
    freeFirst(); await revise1;
    await synced(B, '旧撤回回包交付后');                              // 页面上的卡就是服务端那一张（有就都有，没有就都没有）
    assert.equal(T.st.busy, '');
    assert.deepEqual(resolves(), [[first, 'revise']], '第一次撤回没回来之前，第二次撤回没有发出去');
    await T.nextStage(); await T.act(SAY2);                          // 落定之后照常换幕、出新卡
    assert.ok(T.st.card && T.st.card.actionId !== first);
    assert.deepEqual(await synced(B, '之后换幕出新卡'), [1, 2]);
  });

  test(`重复撤回·${name}：新卡正在落账，旧撤回的回包迟到，不清忙状态也不清卡`, async () => {
    const { T, hold, sent, synced, first, freeFirst, revise1, resolves } = await dupRevise();
    await T.act(SAY2);
    const freeRoll = hold((p, b) => p === 'resolve' && b.choice === 'roll');
    const roll = T.resolve('roll');
    const rolling = sent.some(x => x.path === 'resolve' && x.body.choice === 'roll'), card = T.st.card && T.st.card.actionId;
    freeFirst(); await revise1;
    assert.equal(T.st.busy, rolling ? '落账中…' : '', '忙状态只归发出确认的那条请求管');
    if (rolling) assert.equal(T.st.card && T.st.card.actionId, card, '落账中的卡还在');
    freeRoll(); await roll;
    await synced(B, '都落定后');
    assert.deepEqual(resolves(), [[first, 'revise']], '第一次撤回没回来之前，第二次撤回与确认都没有发出去');
  });

  test(`重复撤回·${name}：同一幕同一版本出了新卡，旧撤回的回包迟到，不清新卡`, async () => {
    const { T, synced, first, freeFirst, revise1, resolves } = await dupRevise();
    await T.act(SAY2);
    freeFirst(); await revise1;
    assert.deepEqual(await synced(B, '旧撤回回包交付后'), [0, 1]);
    assert.deepEqual(resolves(), [[first, 'revise']]);
  });

  test(`重复撤回·${name}：回包认请求身份——换了场，或页面上已不是那张卡，都轮不到它清卡`, async () => {
    const { T, boot } = await page(scripts());
    await T.enter(B); await T.act(SAY);
    const card = T.st.card, rq = boot.claim(card.actionId);
    assert.deepEqual([boot.mine(rq, card), boot.mine(rq, { actionId: 'other' }), boot.mine(rq, null), boot.mine(null, card)], [true, false, false, false]);
    await T.enter(B);                                                // 重进：算进了新的一场
    assert.equal(boot.mine(rq, T.st.card), false, '重进之前发出的请求不再管重进之后的卡');
    assert.equal(T.st.card.actionId, card.actionId);
  });
}

test('外置壳接线：请求票、预期的场、归属核对与模式通知的锚点各命中一次，缺了或多了都拒绝构建', () => {
  const out = hookShell(STANDIN);
  assert.ok(out.includes('async function api(path, body, want) { return window.__SL_BOOT.call(path, body, want, api0); }\n  async function api0(path, body) {'), '每个请求都经启动脚本的 call 发出（取票、同档读写排序、带票过闸）');
  assert.ok(out.includes('return j && typeof j === "object" ? j : { ok: false') && !out.includes('__SL_BOOT.seen('), '壳原来的请求函数只管收发');
  assert.ok(out.includes('await api(`view?save=${store.saves[sceneId]}`, undefined, sceneId)'), '读档进场带着预期的场');
  assert.ok(out.includes('function setMode(mode) {\n    window.__SL_BOOT.mode(mode);'), '切换模式先通知启动脚本');
  for (const [call, first] of [['act', 'st.busy = "";\n    if (r.view) st.view = r.view;'], ['stage', 'st.busy = ""; if (r.view) st.view = r.view;']]) {
    assert.ok(out.includes(`const at = window.__SL_BOOT.at(); const r = await api("${call}", `), `${call}：发出前记下已进入的是第几场`);
    assert.ok(out.includes(`    if (window.__SL_BOOT.left(at)) return;\n    ${first}`), `${call}：改忙状态、清卡、写视图之前先核对归属`);
  }
  assert.equal(out.split('window.__SL_BOOT.left(at)').length - 1, 2);
  assert.ok(out.includes('const c = st.card; if (!c || st.busy) return;\n    const at = window.__SL_BOOT.claim(c.actionId); if (!at) return;'), '确认、撤回、放弃：改忙状态、发请求之前先领请求身份，已有一条在途就不发');
  assert.ok(out.includes('    if (!window.__SL_BOOT.mine(at, st.card)) return;\n    st.busy = ""; st.card = null;'), '确认、撤回、放弃：清卡、清忙状态之前先核对请求身份');
  assert.ok(out.indexOf('__SL_BOOT.claim(') < out.indexOf('st.busy = "落账中…"'), '领身份在占忙状态之前');
  assert.doesNotThrow(() => new Function(out));
  assert.throws(() => hookShell(STANDIN.replace('function setMode(mode) {', 'function setView(mode) {')), /「地图与场面切换」命中 0 次/);
  assert.throws(() => hookShell(STANDIN.replace('async function api(path, body) {', 'async function api(path) {')), /「接口请求入口」命中 0 次/);
  assert.throws(() => hookShell(STANDIN.replace('st.busy = ""; st.card = null;', 'st.card = null; st.busy = "";')), /「确认与撤回回包的归属核对」命中 0 次/);
  assert.throws(() => hookShell(STANDIN.replace('const r = await api("act", ', 'const res = await api("act", ')), /「行动请求」命中 0 次/);
  assert.throws(() => hookShell(STANDIN.replace('const c = st.card; if (!c || st.busy) return;', 'const c = st.card; if (!c) return;')), /「确认与撤回请求（领请求身份）」命中 0 次/);
  assert.throws(() => hookShell(out), /命中 0 次/, '已经接过线的壳不重复接');
});
