// 8095 切片 · 第二轮返修的五处加固：存档失败不报成功｜必选确认与旧卡｜静态文件逐个授权｜额度未知持续降级｜迟到响应不动新场景。
// 第三轮补：额度命令出错判未知、并发争最后一个外发名额。壳调用层的换场交错在 sliceShellRace.test.mjs。
// 直读源码：注入源码数据源、假裁判与假执笔、临时档目录、替身额度查询。不读 dist-slice、不启动真实模型、不碰玩家存档。
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createSource, tempDirs, fullJudge, failedContact } from './loadSliceHarness.mjs';
import { createSliceServer, lockAssets } from '../scripts/slice/server.mjs';
import { createStore } from '../scripts/slice/store.mjs';
import { createModels } from '../scripts/slice/models.mjs';
import { bootMain, NEW_KEY, OLD_KEY } from '../src/slice/api.js';

const TENT = 'v7:lvji_tent', ENDING = 'art/endings/lv_zhi_backlash_be.png';
const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const QUESTION = '臣想请太后明示，刘建一事朝廷打算如何处置？';
const GREETING = '臣给太后问安。';
const JUDGE = {
  talk: text => ({ n_read: '读法', f_route: 'talk', a_acts: [{ type: 'say', text }], d_public: text, n_touch: [], o_force: 'na' }),
  check: { n_read: '读法', f_route: 'check', a_acts: [{ type: 'say', text: QUESTION }], d_public: '你开口试探。', e_stake: { kind: 'belief', tier: 'concede', stat: '智谋', leverage: 'weak', risk: 'high' }, n_touch: [], o_force: 'na' },
  // 强行越过带致命反噬的约束：第一次只给警告，第二次出必选的反噬确认卡
  force: { n_read: '读法', e_stake: { kind: 'action', tier: 'concede', stat: '武力', leverage: 'none', risk: 'high' }, g_ask: 'intimacy', n_touch: ['k1'], o_force: 'force' },
};
const servers = [];
after(async () => { for (const s of servers) { s.closeAllConnections(); await new Promise(r => s.close(r)); } });

/** 起一个注入实例。dirs 可沿用上一个实例的（模拟重启）；failSave() 为真时写盘抛错。 */
async function start(opts = {}) {
  const { dirs = tempDirs('harden'), source = createSource(), ...rest } = opts;
  const state = { judge: JUDGE.talk(QUESTION), failSave: false, writerCalls: 0, logs: [] };
  const real = createStore({ saveDir: dirs.saves, logDir: dirs.logs });
  const store = { ...real, save: (S) => { if (state.failSave) throw Object.assign(new Error(`ENOSPC: no space left, write '${dirs.saves}/${S.id}.json'`), { code: 'ENOSPC' }); real.save(S); } };
  const server = createSliceServer({
    source, publicDir: dirs.pub, store, storyWaitMs: 2000, log: (...a) => state.logs.push(a.join(' ')),
    callJudge: async () => ({ ok: true, provider: 'local', model: 'fake', content: JSON.stringify(fullJudge(state.judge)), attempts: [{ provider: 'local', model: 'fake', httpStatus: 200, errorClass: null, ms: 1 }], outbound: 1, degraded: null, promptTokens: null }),
    writerStream: async ({ onChunk }) => { state.writerCalls++; const text = '帐中一时无人说话，只听得见炭火轻响，她抬眼看了你一眼。'; onChunk(text); return { text, promptTokens: null, evalCount: 1, doneReason: 'stop' }; },
    judgeStats: () => ({ localModel: 'fake', writerModel: 'fake' }), writerModel: 'fake', ...rest,
  });
  servers.push(server);
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const raw = (p, init) => fetch(`${base}${p}`, { redirect: 'manual', ...init });
  // 与仓内壳同样的做法：卡上带回执记号（ack）的，确认时原样带回（专测旧客户端的用例自己显式传 ack）
  const api = async (p, body) => {
    if (p === 'resolve' && body && !('ack' in body) && ACKS.has(body.actionId)) body = { ...body, ack: ACKS.get(body.actionId) };
    const r = await raw(`/api/v7/${p}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}), out = { status: r.status, ...(await r.json()) };
    const c = out.card && (out.card.ack ? out.card : (out.card.readings || []).map(x => x.card).find(x => x.ack));
    if (c) ACKS.set(out.card.actionId, c.ack);
    return out;
  };
  const file = id => join(dirs.saves, `${id}.json`);
  const disk = id => readFileSync(file(id), 'utf8');
  const view = async id => (await api(`view?save=${id}`)).view;
  return { dirs, state, raw, api, file, disk, saved: id => JSON.parse(disk(id)), view };
}
const ACKS = new Map();
const settle = async (ms = 150) => new Promise(r => setTimeout(r, ms)); // 等后置执笔把正文落完
const act = (s, save, judge, text = QUESTION) => {
  s.state.judge = judge;
  return s.api('act', { save, text });
};
const force = (s, save, text, value = "breach") => act(s, save, failedContact({
  ...JUDGE.force, b_acts: [{ type: 'deed', text, d_class: 'forced' }], d_public: text,
}, [{op:"constraint",target:"k1",value}]), text);
/** 走到必选的反噬确认卡：第一次强行先出危险预告、照此进行只得警告，第二次出必选确认卡。 */
async function toBreachCard(s) {
  const open = await s.api('open', { scene: TENT });
  const pre = await force(s, open.save, '我不管她肯不肯，强行按住她。', 'warn');
  assert.equal(pre.kind, 'card', '第一次强行：先出危险预告，可撤回');
  assert.deepEqual([pre.card.check, pre.card.confirms.length, pre.card.costs.length], [false, 0, 1]);
  const warn = await s.api('resolve', { save: open.save, actionId: pre.card.actionId, choice: 'roll' });
  assert.equal(warn.kind, 'result', '照此进行：只落危险警告');
  await settle();
  const card = await force(s, open.save, '我仍旧不管不顾，继续强行。');
  assert.equal(card.kind, 'card');
  assert.deepEqual(card.card.confirms.map(c => [c.id, c.optional]), [['breach', false]], '第二次强行：必选的反噬确认');
  return { save: open.save, actionId: card.card.actionId };
}

// ======================== 1 存档失败 ========================
test('存档失败·建档：不回档号、不留内存档，重试成功', async () => {
  const s = await start();
  s.state.failSave = true;
  const bad = await s.api('open', { scene: TENT });
  assert.deepEqual([bad.ok, bad.code, bad.save, bad.view], [false, 'SAVE_FAILED', undefined, undefined]);
  assert.deepEqual(readdirSync(s.dirs.saves), [], '盘上没有档，也没有残留的临时文件');
  assert.ok(s.state.logs.some(l => /save FAIL ENOSPC/.test(l)) && !s.state.logs.some(l => l.includes(s.dirs.saves)), '日志只记错误码，不带目录与档号');
  s.state.failSave = false;
  const ok = await s.api('open', { scene: TENT });
  assert.equal(ok.ok, true);
  assert.deepEqual(readdirSync(s.dirs.saves), [`${ok.save}.json`]);
});

test('存档失败·预检：卡不成立，内存档与盘上一致，重试出卡', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT }), before = s.disk(open.save);
  s.state.failSave = true;
  const bad = await act(s, open.save, JUDGE.check);
  assert.deepEqual([bad.ok, bad.code, bad.card], [false, 'SAVE_FAILED', undefined]);
  assert.equal(s.disk(open.save), before, '盘上没动');
  assert.equal((await s.view(open.save)).pending, null, '内存里也没有这张卡');
  s.state.failSave = false;
  const card = await act(s, open.save, JUDGE.check);
  assert.equal(card.kind, 'card');
  assert.equal(s.saved(open.save).pending.plan.actionId, card.card.actionId, '重试后卡落了盘');
});

test('存档失败·结算：不报成功、不启动执笔、骰点不动；重试才落账', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT });
  const card = await act(s, open.save, JUDGE.check), id = card.card.actionId, before = s.disk(open.save);
  s.state.failSave = true;
  const bad = await s.api('resolve', { save: open.save, actionId: id, choice: 'roll' });
  assert.deepEqual([bad.ok, bad.code, bad.kind, bad.roll], [false, 'SAVE_FAILED', undefined, undefined]);
  await settle();
  assert.equal(s.state.writerCalls, 0, '没落盘的回合不启动执笔');
  assert.equal(s.disk(open.save), before, '盘上仍是待确认的卡');
  const mem = await s.view(open.save);
  assert.equal(mem.pending.actionId, id, '内存档与盘上一致：卡还在');
  assert.ok(!mem.feed.some(f => f.t === 'result' || f.t === 'story'), '内存里没有落账的痕迹');
  assert.deepEqual([s.saved(open.save).turn, s.saved(open.save).dice.cursor], [0, 0]);
  s.state.failSave = false;
  const ok = await s.api('resolve', { save: open.save, actionId: id, choice: 'roll' });
  assert.equal(ok.kind, 'result');
  assert.deepEqual([s.saved(open.save).turn, s.saved(open.save).dice.cursor, s.saved(open.save).pending], [1, 1, null]);
  await settle();
  assert.equal(s.state.writerCalls, 1);
  assert.ok(s.saved(open.save).feed.find(f => f.t === 'story' && f.actionId === id).text.length > 0, '正文补进了盘上的档');
  assert.deepEqual((await s.view(open.save)).feed, s.saved(open.save).feed, '正文补完后内存档与盘上仍一致');
});

test('存档失败·不出卡的一手与换幕：都不生效，重试成功', async () => {
  const s = await start();
  const open = await s.api('open', { scene: TENT }), before = s.disk(open.save);
  s.state.failSave = true;
  const talk = await act(s, open.save, JUDGE.talk(QUESTION));
  assert.deepEqual([talk.ok, talk.code], [false, 'SAVE_FAILED']);
  const stage = await s.api('stage', { save: open.save, expectedStage: 0 });
  assert.deepEqual([stage.ok, stage.code, stage.view], [false, 'SAVE_FAILED', undefined]);
  await settle();
  assert.equal(s.state.writerCalls, 0);
  assert.equal(s.disk(open.save), before);
  const mem = await s.view(open.save);
  assert.deepEqual([mem.stage.index, mem.feed.length], [0, s.saved(open.save).feed.length], '内存里仍是第一幕、没有多出记录');
  s.state.failSave = false;
  const next = await s.api('stage', { save: open.save, expectedStage: 0 });
  assert.deepEqual([next.ok, next.view.stage.index, s.saved(open.save).stage], [true, 1, 1]);
});

// ======================== 2 必选确认与旧卡 ========================
test('必选确认：不给确认、给错类型、选择不合法，都不落账、不触发结局，卡留着', async () => {
  const s = await start();
  const { save, actionId } = await toBreachCard(s), before = s.disk(save);
  const tries = [
    [{ choice: 'roll' }, 'CONFIRM_REQUIRED'], [{ choice: 'confirm', confirms: {} }, 'CONFIRM_REQUIRED'],
    [{ choice: 'roll', confirms: { breach: 'true' } }, 'CONFIRM_REQUIRED'], [{ choice: 'roll', confirms: { breach: 1 } }, 'CONFIRM_REQUIRED'], [{ choice: 'roll', confirms: { breach: null } }, 'CONFIRM_REQUIRED'],
    [{ confirms: { breach: true } }, 'BAD_CHOICE'], [{ choice: 'yes', confirms: { breach: true } }, 'BAD_CHOICE'], [{ choice: ['roll'], confirms: { breach: true } }, 'BAD_CHOICE'],
  ];
  for (const [body, code] of tries) {
    const r = await s.api('resolve', { save, actionId, ...body });
    assert.deepEqual([r.ok, r.code, r.kind], [false, code, undefined], JSON.stringify(body));
    assert.equal(r.view.ending, null); assert.equal(r.view.pending.actionId, actionId);
  }
  assert.equal(s.disk(save), before, '盘上没动：卡还在、没有结局');
  const done = await s.api('resolve', { save, actionId, choice: 'roll', confirms: { breach: true } });
  assert.equal(done.kind, 'result');
  assert.equal(done.view.ending.title, '反噬');
  assert.equal(s.saved(save).ended.kind, 'breach');
});

test('必选确认：明确说不就是放弃，不触发结局', async () => {
  const s = await start();
  const { save, actionId } = await toBreachCard(s);
  const r = await s.api('resolve', { save, actionId, choice: 'roll', confirms: { breach: false } });
  assert.deepEqual([r.ok, r.kind, r.view.ending, r.view.pending], [true, 'abandoned', null, null]);
  assert.equal(s.saved(save).ended, undefined);
});

test('旧卡：换了发布版本的待确认卡不能直接结算，要重新预检', async () => {
  const a = await start({ source: createSource({ build: { sha: 'aaaaaaa' } }) });
  const { save, actionId } = await toBreachCard(a), before = a.disk(save);
  assert.equal(a.saved(save).pending.release.startsWith('aaaaaaa:'), true, '卡上记着出卡时的发布版本');
  const b = await start({ dirs: a.dirs, source: createSource({ build: { sha: 'bbbbbbb' } }) }); // 同一个档目录、另一个发布版本：相当于升级后重启
  assert.equal((await b.view(save)).pending, null, '读档时旧卡已作废');
  assert.equal((await b.view(save)).restore, '我仍旧不管不顾，继续强行。', '旧卡作废：原话留给前端放回输入框，供重提');
  const r = await b.api('resolve', { save, actionId, choice: 'roll', confirms: { breach: true } });
  assert.notEqual(r.kind, 'result'); assert.equal(r.kind, 'stale'); assert.equal(r.view.ending, null);
  assert.equal(b.disk(save), before, '没有落账');
  const again = await force(b, save, '我仍旧不管不顾，继续强行。');
  assert.equal(again.kind, 'card', '照眼下的规则重新预检，出新卡');
  assert.notEqual(again.card.actionId, actionId);
  assert.equal(b.saved(save).pending.release.startsWith('bbbbbbb:'), true);
});

test('旧卡：没有版本记号的卡、约束前提已变的卡，都作废', async () => {
  const a = await start();
  const one = await toBreachCard(a), two = await toBreachCard(a);
  const s1 = a.saved(one.save); delete s1.pending.release; writeFileSync(a.file(one.save), JSON.stringify(s1)); // 第一轮版本写下的卡：没有版本记号
  const s2 = a.saved(two.save); for (const k of Object.keys(s2.cons)) s2.cons[k].warned = false; writeFileSync(a.file(two.save), JSON.stringify(s2)); // 同版本，但「已警告过」的前提不成立了
  const b = await start({ dirs: a.dirs }); // 重启后从盘上读
  const r1 = await b.api('resolve', { save: one.save, actionId: one.actionId, choice: 'roll', confirms: { breach: true } });
  assert.deepEqual([r1.kind, r1.view.ending, r1.view.pending], ['stale', null, null]);
  const r2 = await b.api('resolve', { save: two.save, actionId: two.actionId, choice: 'roll', confirms: { breach: true } });
  assert.deepEqual([r2.ok, r2.code, r2.view.ending, r2.view.pending], [false, 'STALE', null, null], '结算前重算约束：前提对不上就作废');
  assert.equal(r2.view.restore, '我仍旧不管不顾，继续强行。', '作废时保留输入');
  assert.deepEqual([b.saved(two.save).ended, b.saved(two.save).pending, b.saved(two.save).actions[two.actionId].status], [undefined, null, 'stale'], '作废也落了盘');
});

// ======================== 3 静态文件逐个授权 ========================
test('静态授权：只发登记过、摘要相符、类型放行、真实路径在根内的文件', async () => {
  const dirs = tempDirs('assets'), PNG = Buffer.from('fake-png-approved'), DRAFT = Buffer.from('fake-png-draft');
  for (const [rel, buf] of [['assets/art/scenes/hall.png', PNG], ['assets/art/scenes/hall_v1.png', DRAFT], ['assets/art/scenes/changed.png', PNG], ['assets/art/scenes/tool.js', 'x'], ['assets/ui-skin/frame.webp', PNG], ['outside/secret.png', PNG], ['public/slice.html', '<!doctype html><title>t</title>'], ['public/extra.html', 'x'], ['public/shell.js', 'ok']]) dirs.write(rel, buf);
  const root = join(dirs.base, 'assets');
  symlinkSync(join(dirs.base, 'outside/secret.png'), join(root, 'art/scenes/link.png'));
  const lock = lockAssets({ root, list: ['art/scenes/hall.png', 'art/scenes/changed.png', 'ui-skin/frame.webp'] });
  assert.deepEqual(lock, { version: 1, files: { 'art/scenes/hall.png': sha(PNG), 'art/scenes/changed.png': sha(PNG), 'ui-skin/frame.webp': sha(PNG) } });
  assert.throws(() => lockAssets({ root, list: ['art/scenes/link.png'] }), /真实路径不在素材根里/, '越根的符号链接登记不进清单');
  assert.throws(() => lockAssets({ root, list: ['art/scenes/tool.js'] }), /不是可登记的素材路径/);
  assert.throws(() => lockAssets({ root, list: ['saves/x.png'] }), /不是可登记的素材路径/);
  // 即使有人手改清单把越根链接和脚本塞进去，服务也不发
  lock.files['art/scenes/link.png'] = sha(PNG); lock.files['art/scenes/tool.js'] = sha('x');
  dirs.write('assets/art/scenes/changed.png', 'tampered-after-lock');
  assert.throws(() => createSliceServer({ source: createSource(), publicDir: dirs.pub, saveDir: dirs.saves, logDir: dirs.logs, assetRoot: root }), /没有素材清单锁/);
  const s = await start({ dirs, assetRoot: root, assetLock: lock, publicFiles: { 'slice.html': sha('<!doctype html><title>t</title>'), 'shell.js': sha('not-this-content') } });
  const status = async p => (await s.raw(p)).status;
  const ok = await s.raw('/art/scenes/hall.png');
  assert.deepEqual([ok.status, ok.headers.get('content-type'), Buffer.from(await ok.arrayBuffer()).toString()], [200, 'image/png', 'fake-png-approved']);
  assert.equal(await status('/ui-skin/frame.webp'), 200);
  assert.equal(await status('/art/scenes/hall_v1.png'), 404, '试稿没登记：不发');
  assert.equal(await status('/art/scenes/nothing.png'), 404);
  assert.equal(await status('/art/scenes/changed.png'), 404, '登记后内容被换过：摘要不符，不发');
  assert.equal(await status('/art/scenes/tool.js'), 404, '类型不在放行表里：不发');
  assert.equal(await status('/art/scenes/link.png'), 403, '符号链接指到根外：不发');
  assert.equal(await status('/art/scenes/..%2f..%2foutside%2fsecret.png'), 403);
  assert.equal(await status('/slice.html'), 200, '公开目录：清单里的文件照发');
  assert.equal(await status('/extra.html'), 404, '公开目录里没登记的文件：不发');
  assert.equal(await status('/shell.js'), 404, '公开目录里摘要不符的文件：不发');
});

test('静态授权：结局图只对已到这个结局的那一档放行，试稿取不到', async () => {
  const dirs = tempDirs('ending'), IMG = Buffer.from('fake-ending-image');
  dirs.write(`assets/${ENDING}`, IMG); dirs.write('assets/art/endings/lv_zhi_backlash_be_v1.png', 'draft-1'); dirs.write('assets/art/endings/lv_zhi_backlash_be_v2.png', 'draft-2');
  const root = join(dirs.base, 'assets');
  const s = await start({ dirs, assetRoot: root, assetLock: lockAssets({ root, list: [ENDING] }) });
  const status = async p => (await s.raw(p)).status;
  const { save, actionId } = await toBreachCard(s), other = (await s.api('open', { scene: TENT })).save;
  for (const p of [`/${ENDING}`, `/${ENDING}?save=${save}`, `/${ENDING}?save=${other}`, `/${ENDING}?save=nope`]) assert.equal(await status(p), 403, `达成前 ${p.split('?')[1] || '不带档号'}：不发`);
  const done = await s.api('resolve', { save, actionId, choice: 'roll', confirms: { breach: true } });
  assert.equal(done.view.ending.image, `${ENDING}?save=${save}`, '视图里的结局图地址带着档号');
  const img = await s.raw(`/${done.view.ending.image}`);
  assert.deepEqual([img.status, Buffer.from(await img.arrayBuffer()).toString()], [200, 'fake-ending-image']);
  assert.equal(await status(`/${ENDING}`), 403, '达成后不带档号仍不发');
  assert.equal(await status(`/${ENDING}?save=${other}`), 403, '别的档没到这个结局：不发');
  for (const v of ['_v1', '_v2']) assert.equal(await status(`/art/endings/lv_zhi_backlash_be${v}.png?save=${save}`), 403, `试稿 ${v} 取不到`);
  assert.ok(existsSync(join(root, 'art/endings/lv_zhi_backlash_be_v1.png')), '（试稿文件确实在素材根里）');
});

// ======================== 4 额度未知持续降级 ========================
function fakeModels(quotaSeq, env = {}) {
  const calls = { quota: 0, cloud: 0, local: 0 };
  const res = (obj) => ({ status: 200, text: async () => JSON.stringify(obj) });
  const models = createModels({ MINIMAX_API_KEY: 'test-key', MINIMAX_API_HOST: 'http://cloud.invalid', OLLAMA_URL: 'http://local.invalid', ...env }, {
    quota: async () => { const q = quotaSeq[Math.min(calls.quota, quotaSeq.length - 1)]; calls.quota++; return q; },
    fetch: async (url) => (String(url).startsWith('http://cloud.invalid') ? (calls.cloud++, res({ choices: [{ message: { content: '{"f_route":"talk"}' }, finish_reason: 'stop' }] })) : (calls.local++, res({ message: { content: '{"f_route":"talk"}' }, done_reason: 'stop' }))),
  });
  const judge = () => models.callJudge({ provider: 'minimax', messages: [], schema: {}, numPredict: 10 });
  return { models, calls, judge };
}

test('额度闸：查询失败、缺字段、不是数字，都不记成已查过；每一手重查，查到有效额度才恢复云端', async () => {
  const bad = [{ ok: false }, { ok: false }, { ok: true, intervalPct: 80 }, { ok: true, intervalPct: '80', weeklyPct: 90 }, { ok: true, intervalPct: NaN, weeklyPct: 90 }, { ok: true, intervalPct: 80, weeklyPct: null }, null];
  const m = fakeModels([...bad, { ok: true, intervalPct: 80, weeklyPct: 90 }]);
  for (let i = 0; i < bad.length; i++) {
    const r = await m.judge();
    assert.deepEqual([r.provider, r.degraded.errorClass, m.calls.cloud, m.calls.quota, m.calls.local], ['local', 'QUOTA_UNKNOWN', 0, i + 1, i + 1], `第 ${i + 1} 手仍降级到本地，没有外发云端`);
    assert.equal(m.models.judgeStats().minimax.quota, null, '失败结果没有被记下');
  }
  const ok = await m.judge();
  assert.deepEqual([ok.provider, ok.degraded, m.calls.cloud, m.calls.quota], ['minimax', null, 1, bad.length + 1], '重新查到两项有效百分比：恢复云端');
  await m.judge();
  assert.deepEqual([m.calls.cloud, m.calls.quota], [2, bad.length + 1], '有效结果才缓存：下一手不必重查');
});

test('额度闸：低于下限即停用云端；每 10 次外发复核时查不到，同样转本地并持续重查', async () => {
  const low = fakeModels([{ ok: true, intervalPct: 12, weeklyPct: 90 }]);
  for (let i = 0; i < 2; i++) { const r = await low.judge(); assert.deepEqual([r.provider, r.degraded.errorClass, low.calls.cloud], ['local', 'QUOTA_FLOOR', 0]); }
  const m = fakeModels([{ ok: true, intervalPct: 80, weeklyPct: 90 }, { ok: false }, { ok: false }, { ok: true, intervalPct: 70, weeklyPct: 90 }]);
  for (let i = 0; i < 10; i++) assert.equal((await m.judge()).provider, 'minimax');
  assert.deepEqual([m.calls.cloud, m.calls.quota], [10, 1]);
  for (let i = 0; i < 2; i++) { const r = await m.judge(); assert.deepEqual([r.provider, r.degraded.errorClass, m.calls.cloud], ['local', 'QUOTA_UNKNOWN', 10], '复核查不到：不再外发'); }
  assert.equal((await m.judge()).provider, 'minimax', '复核恢复后继续用云端');
  assert.deepEqual([m.calls.cloud, m.calls.quota], [11, 4]);
});

// —— 第三轮返修：额度命令出错一律判未知；最后一个外发名额不会被两边同时占走
test('额度闸：额度命令出错（退出码非 0、被信号终止、超时、起不来），输出再像样也判未知、不缓存、走本地；命令正常且数据有效才恢复', async () => {
  const GOOD = JSON.stringify({ model_remains: [{ model_name: 'general', current_interval_remaining_percent: 80, current_weekly_remaining_percent: 90 }] });
  const errs = [
    Object.assign(new Error('Command failed: mmx quota'), { code: 1 }),
    Object.assign(new Error('Command failed: mmx quota'), { killed: true, signal: 'SIGTERM', code: null }), // execFile 的超时就是这样报的
    Object.assign(new Error('Command failed: mmx quota'), { signal: 'SIGKILL', code: null }),
    Object.assign(new Error('spawn mmx ENOENT'), { code: 'ENOENT' }),
  ];
  const calls = { exec: 0, cloud: 0, local: 0 };
  let err = errs[0];
  const res = (obj) => ({ status: 200, text: async () => JSON.stringify(obj) });
  const models = createModels({ MINIMAX_API_KEY: 'test-key', MINIMAX_API_HOST: 'http://cloud.invalid', OLLAMA_URL: 'http://local.invalid' }, {
    execFile: (cmd, args, opts, cb) => { calls.exec++; assert.deepEqual([cmd, args], ['mmx', ['quota']]); setImmediate(() => cb(err, GOOD, '')); }, // 每次都带着能解析的有效输出
    fetch: async (url) => (String(url).startsWith('http://cloud.invalid') ? (calls.cloud++, res({ choices: [{ message: { content: '{"f_route":"talk"}' }, finish_reason: 'stop' }] })) : (calls.local++, res({ message: { content: '{"f_route":"talk"}' }, done_reason: 'stop' }))),
  });
  const judge = () => models.callJudge({ provider: 'minimax', messages: [], schema: {}, numPredict: 10 });
  for (let i = 0; i < errs.length * 2; i++) { // 每种错连着两手：第二手不能吃到第一手的缓存
    err = errs[Math.floor(i / 2)];
    const r = await judge();
    assert.deepEqual([r.provider, r.degraded.errorClass, calls.cloud, calls.exec, calls.local], ['local', 'QUOTA_UNKNOWN', 0, i + 1, i + 1], `命令出错（${err.message}）：第 ${i + 1} 手走本地、没有外发云端、下一手重查`);
    assert.deepEqual([models.judgeStats().minimax.quota, models.judgeStats().minimax.outbound], [null, 0], '没有把这次输出记成可用额度');
  }
  err = null;
  const ok = await judge();
  assert.deepEqual([ok.provider, ok.degraded, calls.cloud, calls.exec], ['minimax', null, 1, errs.length * 2 + 1], '命令正常、两项百分比有效：恢复云端');
  assert.equal(models.judgeStats().minimax.quota.ok, true);
  // 已经缓存了可用额度之后，复核时命令出错：缓存清掉，持续走本地
  for (let i = 0; i < 9; i++) assert.equal((await judge()).provider, 'minimax');
  err = errs[0];
  for (let i = 0; i < 2; i++) { const r = await judge(); assert.deepEqual([r.provider, r.degraded.errorClass, calls.cloud, models.judgeStats().minimax.quota], ['local', 'QUOTA_UNKNOWN', 10, null]); }
});

test('额度闸：两个档同时争最后一个外发名额（V7_MINIMAX_MAX_CALLS=1），云端最多外发一次，另一个走本地', async () => {
  const calls = { quota: 0, cloud: 0, local: 0 }, reply = JSON.stringify(fullJudge(JUDGE.talk(GREETING)));
  const res = (obj) => ({ status: 200, text: async () => JSON.stringify(obj) });
  const models = createModels({ MINIMAX_API_KEY: 'test-key', MINIMAX_API_HOST: 'http://cloud.invalid', OLLAMA_URL: 'http://local.invalid', V7_MINIMAX_MAX_CALLS: '1' }, {
    quota: async () => { calls.quota++; await settle(30); return { ok: true, intervalPct: 80, weeklyPct: 90 }; }, // 两边都查到有效额度，且都要等一会儿
    fetch: async (url) => { const cloud = String(url).startsWith('http://cloud.invalid'); calls[cloud ? 'cloud' : 'local']++; await settle(10); return cloud ? res({ choices: [{ message: { content: reply }, finish_reason: 'stop' }] }) : res({ message: { content: reply }, done_reason: 'stop' }); },
  });
  const s = await start({ callJudge: models.callJudge, judgeStats: models.judgeStats });
  const one = await s.api('open', { scene: TENT }), two = await s.api('open', { scene: TENT });
  assert.notEqual(one.save, two.save);
  const say = (save) => s.api('act', { save, text: GREETING, judge: 'minimax' });
  const [r1, r2] = await Promise.all([say(one.save), say(two.save)]);
  assert.deepEqual([r1.ok, r2.ok, calls.quota], [true, true, 2], '两个档的两手都成了，也确实同时在等额度查询');
  assert.ok(calls.cloud <= 1, `云端外发 ${calls.cloud} 次，不得超过上限 1`);
  assert.deepEqual([calls.cloud, calls.local, models.judgeStats().minimax.outbound, models.judgeStats().minimax.disabled], [1, 1, 1, 'CALL_CAP'], '一个走云端，另一个明确降级到本地');
  assert.deepEqual([r1.judge.used, r2.judge.used].sort(), ['local', 'minimax']);
  // 直接并发四手再争：上限已满，全部走本地
  await Promise.all([0, 1, 2, 3].map(() => models.callJudge({ provider: 'minimax', messages: [], schema: {}, numPredict: 10 })));
  assert.deepEqual([calls.cloud, models.judgeStats().minimax.outbound], [1, 1]);
});

test('额度闸：占了名额但请求没能发出去，名额退回，不算一次外发', async () => {
  const m = fakeModels([{ ok: true, intervalPct: 80, weeklyPct: 90 }], { V7_MINIMAX_MAX_CALLS: '1' });
  const bad = await m.models.callJudge({ provider: 'minimax', messages: [{ role: 'user', content: 1n }], schema: {}, numPredict: 10 }).catch(e => e); // 请求体序列化不了：云端与本地都发不出去
  assert.ok(bad instanceof Error || bad.ok === false);
  assert.deepEqual([m.calls.cloud, m.models.judgeStats().minimax.outbound, m.models.judgeStats().minimax.disabled], [0, 0, ''], '没发出去：名额退回，上限没有被这一次占掉');
  const ok = await m.judge();
  assert.deepEqual([ok.provider, m.calls.cloud, m.models.judgeStats().minimax.outbound], ['minimax', 1, 1], '退回的名额还能用');
  assert.equal((await m.judge()).degraded.errorClass, 'CALL_CAP');
  assert.equal(m.calls.cloud, 1);
});

// ======================== 5 迟到响应与回地图 ========================
function fakeWindow() {
  const data = new Map();
  const el = () => ({ setAttribute() {}, appendChild() {}, remove() {}, set textContent(t) {} });
  return { localStorage: { getItem: k => (data.has(k) ? data.get(k) : null), setItem: (k, v) => data.set(k, String(v)), removeItem: k => data.delete(k) }, document: { getElementById: () => null, createElement: el, body: { appendChild() {} } }, location: { reload() {} }, confirm: () => false, fetch: async () => { throw new Error('offline'); } };
}
const CATALOG = {
  cities: ['c1', 'c2'], nations: [], decorRoutes: [], city: {}, locationBrief: {}, open: { c1: ['a', 'b'] }, extra: [], factions: {}, exprs: ['neutral'], map: { maxScale: 2, prefer: [], typeClass: {}, typeName: {} },
  art: { a: { loc: 'c1', lead: 'p', name: '营帐', bg: ['bgA'], node: ['nodeA0'], next: [] }, b: { loc: 'c1', lead: 'q', name: '别院', bg: ['bgB'], node: ['nodeB0'], next: [] } },
  people: { p: { name: '甲', role: '', tie: '', edge: '', brief: '', state: '' }, q: { name: '乙', role: '', tie: '', edge: '', brief: '', state: '' } },
  cast: { a: { who: [{ id: 'p', main: true }] }, b: { who: [{ id: 'q', main: true }] } }, inspect: { humanoid: {} }, sceneKeys: [{ id: 'a', stages: 2 }, { id: 'b', stages: 1 }],
};
const dynOf = (scene, save, over = {}) => ({ release: 'r1', save, scene, stage: 0, stages: scene === 'a' ? 2 : 1, ver: 1, intro: { scene: `${scene} 开场` }, topics: [`${scene} 话头`], goal: { arc: `${scene} 方向`, step: '一' },
  art: { bg: `bg-${scene}`, node: `node-${scene}`, next: '' }, cast: { env: { label: '四周', text: '环境' }, who: [{ id: scene === 'a' ? 'p' : 'q', main: true, look: `${scene} 的样子` }] },
  people: { [scene === 'a' ? 'p' : 'q']: { role: '', tie: '', edge: '', brief: `${scene} 简介`, state: '' } }, inspect: { chars: {}, scene: { stage: { name: '一' }, hotspots: [] } }, ...over });
function boot() {
  const B = bootMain(fakeWindow(), { NEW_KEY, OLD_KEY, manual: true });
  B.build({ ok: true, release: 'r1', allowForceRoll: false, catalog: structuredClone(CATALOG) }, { ok: true, release: 'r1', entries: [], displayNation: {}, hideWorldMark: [], width: 10, height: 5 });
  B.mode('map'); // 仓内壳启动后先在地图上
  const res = (dyn, more = {}) => ({ ok: true, view: { dyn }, ...more });
  return { B, d: B.data, res };
}
const STALE = { ok: false, code: 'STALE_RESPONSE', message: '收到一条过期的回应，已忽略' };

test('迟到响应：换档之后，旧档迟到的响应整条挡掉，新场景的动态表不动', () => {
  const { B, d, res } = boot();
  const tA = B.ticket('open', { scene: 'a' });
  assert.deepEqual(B.seen('open', res(dynOf('a', 'aaaaaa')), tA).ok, true); B.mode('scene');
  assert.deepEqual([d.intro.a, d.people.p.brief], [[{ scene: 'a 开场' }, { scene: 'a 开场' }], 'a 简介']);
  const lateNotice = B.ticket('notice', { save: 'aaaaaa', key: 'k', n: 3 }), lateAct = B.ticket('act', { save: 'aaaaaa', text: 'x' }); // 在 A 场里发出、还没回来
  B.mode('map');
  const tB = B.ticket('open', { scene: 'b' });
  B.seen('open', res(dynOf('b', 'bbbbbb')), tB); B.mode('scene');
  const snap = JSON.stringify(d);
  assert.deepEqual([d.intro.a, d.intro.b, d.people.p.brief, d.people.q.brief], [undefined, [{ scene: 'b 开场' }], '', 'b 简介']);
  // A 的三条迟到响应：notice、act（带新版本的 view）、以及不带当幕表的失败回包
  assert.deepEqual(B.seen('notice', res(dynOf('a', 'aaaaaa', { ver: 2 }), { kind: 'notice', lines: ['x'] }), lateNotice), STALE);
  assert.deepEqual(B.seen('act', res(dynOf('a', 'aaaaaa', { ver: 3 }), { kind: 'result' }), lateAct), STALE, '连 view 也不交给仓内壳');
  assert.deepEqual(B.seen('act', { ok: false, code: 'BUSY' }, lateAct), STALE);
  assert.equal(JSON.stringify(d), snap, 'B 场的动态表原样');
  // B 场自己的后续响应照常放行
  const tAct = B.ticket('act', { save: 'bbbbbb', text: 'y' });
  assert.equal(B.seen('act', res(dynOf('b', 'bbbbbb', { ver: 2, intro: { scene: 'b 第二手' } })), tAct).ok, true);
  assert.deepEqual(d.intro.b, [{ scene: 'b 第二手' }]);
});

test('迟到响应：并发进两场只认后发的；票对不上档或场、没有票，都不放行', () => {
  const { B, d, res } = boot();
  const tA = B.ticket('open', { scene: 'a' }), tB = B.ticket('view?save=bbbbbb'); // 连点两场：A 另开，B 读档
  assert.deepEqual(B.seen('open', res(dynOf('a', 'aaaaaa')), tA), STALE, '先发的进场请求后到或先到都作废');
  assert.equal(B.seen('view?save=bbbbbb', res(dynOf('b', 'bbbbbb')), tB).ok, true); B.mode('scene');
  assert.deepEqual([d.intro.a, d.intro.b], [undefined, [{ scene: 'b 开场' }]]);
  assert.deepEqual(B.seen('open', res(dynOf('a', 'aaaaaa')), tA), STALE);
  const snap = JSON.stringify(d);
  assert.deepEqual(B.seen('act', res(dynOf('a', 'aaaaaa', { ver: 5 })), B.ticket('act', { save: 'bbbbbb' })), STALE, '回包里的档不是请求的那个档');
  assert.deepEqual(B.seen('open', res(dynOf('b', 'cccccc')), (B.ticket('open', { scene: 'a' }))), STALE, '回包里的场不是请求的那一场');
  assert.deepEqual(B.seen('view?save=bbbbbb', res(dynOf('a', 'bbbbbb')), B.ticket('view?save=bbbbbb', undefined, 'b')), STALE, '读档进场：回包里的场不是调用方要进的那一场');
  assert.deepEqual(B.seen('act', res(dynOf('b', 'bbbbbb', { ver: 9 }))), STALE, '没有票：不放行');
  assert.equal(JSON.stringify(d), snap);
  const peek = res(dynOf('a', 'aaaaaa', { ver: 9 }));
  assert.equal(B.ticket('view?save=aaaaaa&peek=1'), null); assert.equal(B.seen('view?save=aaaaaa&peek=1', peek, null), peek, '跨场只读摘要不用票，也不动当幕表');
  const scenes = { ok: true, scenes: [] };
  assert.equal(B.seen('scenes', scenes, B.ticket('scenes')), scenes, '目录类接口不受影响');
  assert.equal(JSON.stringify(d), snap);
});

test('回地图：撤掉当幕动态值（只留城内落点），回到场面再换回；地图上到的响应先记着', () => {
  const { B, d, res } = boot();
  B.seen('open', res(dynOf('a', 'aaaaaa', { stage: 1, art: { bg: 'bgA2', node: 'nodeA2', next: '' } })), B.ticket('open', { scene: 'a' }));
  assert.deepEqual([d.intro.a, d.people.p.brief], [undefined, ''], '人还在地图上：先不换入');
  B.mode('scene');
  assert.deepEqual([d.intro.a[0].scene, d.people.p.brief, d.cast.a.who[0].look[0], d.art.a.bg, d.art.a.node], ['a 开场', 'a 简介', 'a 的样子', ['bgA2', 'bgA2'], ['nodeA2', 'nodeA2']]);
  const late = B.ticket('act', { save: 'aaaaaa' });
  B.mode('map');
  assert.deepEqual([d.intro.a, d.topics.a, d.goal.a, d.people.p.brief, d.cast.a.who[0].look, d.art.a.bg, d.inspect.scenes.a], [undefined, undefined, undefined, '', [''], ['bgA'], undefined], '回地图：当幕动态值已撤');
  assert.deepEqual(d.art.a.node, ['nodeA2', 'nodeA2'], '城内落点留着：地图靠它标人在哪');
  assert.equal(B.seen('act', res(dynOf('a', 'aaaaaa', { stage: 1, ver: 2, intro: { scene: 'a 第二手' } })), late).ok, true, '同一档的响应在地图上照收');
  assert.equal(d.intro.a, undefined, '但不动表');
  B.mode('scene');
  assert.equal(d.intro.a[0].scene, 'a 第二手', '回到场面：换入的是最近放行的那一份');
  B.mode('map');
  B.seen('open', res(dynOf('b', 'bbbbbb')), B.ticket('open', { scene: 'b' })); B.mode('scene');
  assert.deepEqual([d.art.a.node, d.art.a.bg, d.intro.a, d.intro.b[0].scene], [['nodeA0'], ['bgA'], undefined, 'b 开场'], '进了别的场：上一场留在地图上的落点也撤掉');
});
