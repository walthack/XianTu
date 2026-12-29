// 8095 切片 · 第三、四轮返修：壳调用层的换场交错、同档重进与在途写请求、重复撤回。
// 仓内浏览器模块直接接临时 HTTP 服务，控制请求断线与回包顺序。
// 不读 dist-slice、不启动真实模型、不碰玩家存档。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createShell } from '../src/slice/shell.js';
import { createSource, tempDirs, fullJudge } from './loadSliceHarness.mjs';
import { createSliceServer } from '../scripts/slice/server.mjs';
import { bootMain, NEW_KEY, OLD_KEY, recoverDraft } from '../src/slice/api.js';

const A = 'v7:lvji_tent', B = 'v7:lvzhi_chain';
const CHECK = { n_read: '读法', f_route: 'check', a_acts: [{ type: 'say', text: '请太后明示' }], d_public: '你开口试探。', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'weak', risk: 'high' }, n_touch: [], o_force: 'na' };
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

async function page({ judgeGate, writerGate } = {}) {
  const dirs = tempDirs('race');
  const server = createSliceServer({
    source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, storyWaitMs: 2000, log: () => {},
    callJudge: async () => { if (judgeGate) await judgeGate(); return ({ ok: true, provider: 'local', model: 'fake', content: JSON.stringify(fullJudge(CHECK)), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }); },
    writerStream: async ({ onChunk }) => { if (writerGate) await writerGate(); const text = '帐中一时无人说话，只听得见炭火轻响。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' }; },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake',
  });
  servers.push(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/api/v7/`;
  const direct = async (p) => (await fetch(base + p)).json();

  // 回包闸：请求照常立刻打到服务端，只是命中 hold 的那一条先不交给壳，等放行
  const holds = [], sent = [], streams = [], broken = [], lost = [];
  const hold = (pred) => { let open; const h = { pred, gate: new Promise(r => { open = r; }) }; holds.push(h); return () => { holds.splice(holds.indexOf(h), 1); open(); }; };
  const stubFetch = (url, init) => {
    const path = String(url).replace('./api/v7/', ''), body = init && init.body ? JSON.parse(init.body) : null;
    if (broken.some((f, i) => f(path, body) && broken.splice(i, 1))) throw new Error('断网'); // 这一条根本没到服务端
    sent.push({ path, body });
    const h = holds.find(x => x.pred(path, body));
    return fetch(base + path, init).then(async response => {
      const j = await response.json();
      if (lost.some((f, i) => f(path, body) && lost.splice(i, 1))) throw new Error('回包中断');
      if (h) await h.gate;
      return { json: async () => j };
    });
  };
  const data = new Map();
  const textBox = anything({
    setSelectionRange(start, end, direction) {
      Object.assign(textBox, { selectionStart: start, selectionEnd: end, selectionDirection: direction });
    },
  });
  const W = anything({
    localStorage: { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)) },
    document: anything({ baseURI: 'http://slice.test/', getElementById: id => id === 'v7-text' ? textBox : anything(), querySelectorAll: () => [], activeElement: null }),
    location: { search: '', reload() {} }, confirm: () => false, fetch: stubFetch,
    EventSource: function (url) { this.url = url; streams.push(this); this.close = () => { this.closed = true; }; },
    setTimeout: () => 0, clearTimeout: () => {}, requestAnimationFrame: () => 0, matchMedia: () => ({ matches: false }),
  });
  const boot = bootMain(W, { NEW_KEY, OLD_KEY, manual: true });
  boot.build(await direct('scenes'), await direct('map'));
  const T = createShell(W, boot);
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
  return { T, boot, server, base, hold, sent, streams, direct, consistent, synced, server$, breakNext: (pred) => broken.push(pred), loseNext: (pred) => lost.push(pred) };
}
const until = async (cond) => {
  const deadline = Date.now() + 5000;
  while (!(await cond())) {
    if (Date.now() >= deadline) throw new Error('等待请求交错超时');
    await new Promise(r => setTimeout(r, 5));
  }
};
const pause = (ms = 80) => new Promise(r => setTimeout(r, ms));
const SAY = '臣有一事想请太后明示。', SAY2 = '臣还有一事，想再请太后明示。';

{
  const name = '仓内壳';
  test(`壳交错·${name}：进 B 的回包还在路上时从 A 发出的行动，迟到后不能把 B 盖成 A`, async () => {
    const { T, hold, sent, streams, direct, consistent } = await page();
    await T.enter(A);
    await consistent(A, '进了 A');
    const freeB = hold((p, b) => p === 'open' && b.scene === B), freeAct = hold(p => p === 'act');
    const goB = T.enter(B);                                         // 从「更多」进 B：回包先扣着
    await until(() => sent.some(x => x.path === 'open' && x.body.scene === B));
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
    const { T, hold, sent, consistent } = await page();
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
    const { T, hold, consistent } = await page();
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
    const { T, hold, sent, synced, server$ } = await page();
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
    const { T, hold, sent, synced, server$ } = await page();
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
    const { T, hold, sent, synced } = await page();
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
    const { T, synced, breakNext } = await page();
    await T.enter(B); await T.act(SAY);
    const card = T.st.card.actionId;
    breakNext(p => p === 'resolve');
    await T.resolve('revise');                                       // 这一条没到服务端
    assert.equal(T.st.card.actionId, card, '明确没发出，仍可操作原卡');
    assert.match(T.st.banner, /未发送/);
    await T.enter(B);                                                // 没有卡死；服务端的卡还在，重进后回到页面上
    assert.equal(T.st.card && T.st.card.actionId, card);
    await T.resolve('abandon');                                      // 互斥已放开
    assert.equal(T.st.card, null);
    await synced(B, '放弃后');
  });

  // —— 第四轮：同一场内重复撤回。第一次撤回的回包扣着，再点第二次；三条用例分别接着换幕出新卡、出新卡并确认、同幕出新卡
  const dupRevise = async () => {
    const pg = await page(), { T, hold, server$ } = pg;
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
    const { T, boot } = await page();
    await T.enter(B); await T.act(SAY);
    const card = T.st.card, rq = boot.claim(card.actionId);
    assert.deepEqual([boot.mine(rq, card), boot.mine(rq, { actionId: 'other' }), boot.mine(rq, null), boot.mine(null, card)], [true, false, false, false]);
    const newer = boot.claim(card.actionId);
    assert.ok(boot.mine(newer, card));
    assert.equal(boot.mine(rq, card), false);
    await T.enter(B);                                                // 重进：算进了新的一场
    assert.equal(boot.mine(newer, T.st.card), false, '重进之前发出的请求不再管重进之后的卡');
    assert.equal(T.st.card.actionId, card.actionId);
  });
}

// r4：服务端收齐 POST 并占用该档后切断 socket，让真正的 fetch 失败。
// 重进的旧 view 已在路上。自动核对必须等落账，不能只等浏览器的 Promise。
for (const op of ['act', 'stage']) {
  test(`已收包后断线 · ${op} · 同档等待，异档可读，重试不越幕、不换卡`, { timeout: 8000 }, async () => {
    let release;
    const gate = new Promise(done => { release = done; });
    const { T, server, base, hold, sent, synced, server$ } = await page({
      [op === 'act' ? 'judgeGate' : 'writerGate']: () => gate,
    });
    const post = async (path, body) => (await fetch(base + path, { method: 'POST', body: JSON.stringify(body) })).json();
    await T.enter(A);
    await T.enter(B);
    if (op === 'stage') { await T.act(SAY); await T.resolve('roll'); }
    const save = T.st.view.save;
    const views = () => sent.filter(x => x.path === 'view?save=' + save).length;
    const unhold = hold(path => path === 'view?save=' + save);
    let response;
    server.prependListener('request', (req, res) => {
      if (req.url === '/api/v7/' + op && !response) response = res;
    });
    try {
      const entering = T.enter(B);
      await until(() => views() === 1);
      await pause(30);
      const writing = op === 'act' ? T.act(SAY) : T.nextStage();
      await until(() => response?.req.complete);
      // 直接的并发请求也已看到写锁，原请求尚未开始回包。
      assert.equal((await post('notice', { save })).code, 'BUSY');
      assert.equal(response.headersSent, false);
      response.destroy();
      await until(() => T.st.syncing);
      unhold();
      await until(() => views() >= 2);
      const peek = server$(B);
      assert.equal((await server$(A)).scene, A);
      assert.equal(await Promise.race([peek.then(() => 'stale'), pause().then(() => 'waiting')]), 'waiting');
      await T.act(SAY2); await T.nextStage();
      assert.match(T.st.busy, /核对/);
      assert.equal(sent.filter(x => x.path === op).length, 1);
      release();
      await Promise.all([writing, entering, peek]);
      assert.equal(T.st.busy, '');
      if (op === 'stage') {
        assert.deepEqual(await synced(B, '只过一幕'), [1, 3]);
        const retry = sent.find(x => x.path === op).body;
        assert.equal(retry.expectedStage, 0);
        for (const payload of [retry, { save }]) assert.equal((await post('stage', payload)).code, 'STALE_STAGE');
        assert.deepEqual(await synced(B, '旧请求重放'), [1, 3]);
      } else {
        assert.deepEqual(await synced(B, '出卡不涨版本'), [0, 1]);
        const id = T.st.card.actionId;
        await T.act(SAY2);
        assert.equal(sent.filter(x => x.path === op).length, 1);
        for (const path of ['act', 'stage']) {
          const r = await post(path, { save, text: SAY2, expectedStage: 0 });
          assert.equal(r.code, 'PENDING_CARD');
          assert.equal(r.view.pending.actionId, id);
        }
        await T.resolve('abandon');
        assert.equal((await server$(B)).pending, null);
      }
    } finally { release(); }
  });
}

test('提交结果未知且回读失败：保持待核对，确认、撤回、行动、换幕均不可发，重进成功后恢复', async () => {
  const { T, sent, synced, loseNext, breakNext } = await page();
  await T.enter(B);
  await T.act(SAY);
  loseNext(path => path === 'resolve');
  breakNext(path => path.startsWith('view?'));
  await T.resolve('abandon');
  assert.match(T.st.busy, /尚未核对/);
  const before = sent.length;
  await T.resolve('roll');
  await T.resolve('revise');
  await T.act(SAY2);
  await T.nextStage();
  assert.equal(sent.length, before);
  await T.enter(B);
  assert.equal(T.st.busy, '');
  assert.equal(T.st.card, null);
  await T.act(SAY2);
  assert.ok(T.st.card);
  await synced(B, '核对后可以继续');
});

test('同档确认后重进，正文按 actionId 重订，旧流收尾不写进新流', async () => {
  let release;
  const gate = new Promise(done => { release = done; });
  const { T, streams } = await page({ writerGate: () => gate });
  try {
    await T.enter(B);
    await T.act(SAY);
    await T.resolve('roll');
    await T.enter(B);
    const [old, current] = streams;
    assert.equal(old.closed, true);
    assert.equal(current.url, old.url);
    old.onmessage({ data: JSON.stringify({ done: true, text: '旧正文' }) });
    old.onerror();
    assert.equal(T.st.stream.text, '');
    current.onmessage({ data: JSON.stringify({ done: true, text: '正文' }) });
    assert.equal(T.st.view.feed.at(-1).text, '正文');
  } finally { release(); }
});

test('已改选别档时取消旧进场等待，撤回的迟到响应不改新场', async () => {
  const { T, hold, synced } = await page();
  await T.enter(B);
  await T.act(SAY);
  const allow = hold(path => path === 'resolve');
  const writing = T.resolve('revise');
  const waiting = T.enter(B);
  try {
    await T.enter(A);
    assert.equal(await Promise.race([waiting.then(() => true), pause(300).then(() => false)]), true);
  } finally { allow(); }
  await writing;
  await synced(A, '换档完成');
});

test('三乙 · 新稿未建案就断线，同档同版本回读时作废卡原话只作兜底', () => {
  const previous = { save: 'save-B', dyn: { ver: 1 } };
  const view = { ...previous, pending: null, restore: SAY };
  assert.equal(recoverDraft(previous, view, SAY2), SAY2);
  assert.equal(recoverDraft(previous, view, ''), SAY);
});

test('三乙 · 断线保留反向选区，丢失撤回回包仍能找回原稿，确认已落账则清空', async () => {
  const { T, breakNext, loseNext, sent } = await page();
  await T.enter(B);
  const selection = { text: SAY, start: 1, end: 3, direction: 'backward' };
  T.st.selection = { ...selection };
  breakNext(p => p === 'act');
  await T.act(SAY);
  assert.equal(T.st.draft, SAY);
  assert.deepEqual(T.st.selection, selection);
  loseNext(p => p === 'act');
  await T.act(SAY);
  assert.ok(T.st.card);
  assert.equal(T.st.draft, '');
  loseNext(p => p === 'resolve');
  await T.resolve('abandon');
  assert.equal(T.st.card, null);
  assert.equal(T.st.draft, SAY);
  assert.deepEqual(T.st.selection, selection);
  await T.act(SAY);
  loseNext(p => p === 'resolve');
  await T.resolve('roll');
  assert.deepEqual([T.st.draft, T.st.selection, T.st.view.turn], ['', null, 1]);
  assert.equal(sent.filter(r => r.path === 'act').length, 2, '回读只核账，不自动重发');
});
