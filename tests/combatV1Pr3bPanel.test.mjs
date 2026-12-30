import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { load, makeSave, mods, runtimeOf, ticket, WANG_ZHE, profileOf } from './freeActionFixture.mjs';

const { useGameStateStore } = await load('../src/stores/gameStateStore.ts');
const { createPanelCombatHost } = await load('../src/components/dashboard/panelCombatHost.ts');
const scene = name => load(`../src/modules/sceneModule/host/${name}.ts`);
const { activeScene } = await scene('ext');
const { reseedActiveSceneAfterLoad } = await scene('rngSalt');
const controller = await scene('controller');
const text = '  席间我推王哲一把。\n';
const combat = {
  escalate: true, opponents: [WANG_ZHE], allies: [], winCondition: '让对方退出争执',
  loseOutcome: 'continue', allowEscape: true, stakes: '席间失和', evidence: '推王哲',
};
const intent = { actionId: 'none', certainty: 'high', tickets: [
  ticket('physical', 'attack', WANG_ZHE, { evidence: '推王哲一把' }),
], impacts: [], statusProposals: [] };
const effect = { text: '对手退后。', cost: { text: '' }, enemyReaction: [] };
const turn = { feasible: true, target: 'foe_0', roll: false, consumeBeat: true, difficulty: null, resolution: effect };
const escalate = async () => JSON.stringify({ combat, intent });

function panel() {
  setActivePinia(createPinia());
  const game = useGameStateStore();
  const save = makeSave({ present: [WANG_ZHE], favor: { [WANG_ZHE]: 100 } });
  save.角色.技能 = { 掌握技能: ['试剑','回风','踏雪'].map(技能名称 => ({ 技能名称 })), 装备栏: [], 冷却: {} };
  game.loadFromSaveData(save);
  const live = reactive({ 角色ID: '甲', 存档槽位: '一', reset: 0, busy: true });
  const writes = [], backups = [];
  const read = () => game.toSaveData();
  const ops = {
    active: () => live, read, reset: () => live.reset, busy: () => live.busy,
    publish: async next => { game.loadFromSaveData(next); writes.push(read()); },
    backup: async name => { backups.push(name); },
  };
  const begin = createPanelCombatHost(ops);
  return { game, ops, live, read, writes, backups, begin, active: () => activeScene(read()) };
}

test('主面板真实 Pinia 存取，社交对话升级作废原票，原样续打不重掷，战中只交裁判', async () => {
  const h = panel(), requests = [];
  const ask = async req => {
    requests.push(JSON.parse(req.user));
    return requests.length === 1 ? escalate() : JSON.stringify(turn);
  };
  const start = h.begin('dialogue', ask);
  const world = runtimeOf(start.source).worldTurn;
  const decision = await start.submit(text);
  assert.equal(decision.route, 'combat');
  assert.equal(decision.intent, undefined);
  assert.deepEqual(requests[0].input, { mode: 'dialogue', text });
  assert.equal(requests[0].roster.find(row => row.id === WANG_ZHE).affinity, 100);
  assert.equal(h.writes.length, 1);
  assert.equal(h.backups.length, 1);
  assert.equal(runtimeOf(h.read()).worldTurn, world);
  assert.ok(!mods.judgement.getJudgementState(h.read()).pending);
  const checkpoint = h.read(), state = h.active().state;
  assert.equal(reseedActiveSceneAfterLoad(checkpoint), false);
  h.game.loadFromSaveData(checkpoint);
  assert.deepEqual(h.active().state, state);
  assert.equal(requests.length, 1);
  const result = await h.begin('action', ask).submit(text);
  assert.equal(result.receipt.effect.text, effect.text);
  assert.equal(requests.length, 2);
  assert.equal(requests[1].kind, 'turn');
  assert.deepEqual(requests[1].input, { mode: 'action', text });
  assert.ok(!requests[1].intentData);
  assert.equal(runtimeOf(h.read()).worldTurn, world + 1);
  assert.equal(h.active().state.freeTurns.length, 1);
});

test('未升级只发一次请求，原路由复用同一回包，发票和结算各一次', async () => {
  const h = panel();
  let calls = 0;
  const result = await h.begin('action', async () => {
    calls++;
    return JSON.stringify({ combat: { ...combat, escalate: false, opponents: [] }, intent });
  }).submit(text);
  assert.equal(result.route, 'ordinary');
  assert.equal(h.writes.length, 0);
  assert.equal(h.backups.length, 0);
  const save = h.read();
  const routed = await mods.router.resolveNaturalIntent({ saveData: save, playerText: text.trim(), generate: async () => result.intent });
  assert.equal(calls, 1);
  assert.equal(routed.freeActionTickets.length, 1);
  const { issued } = mods.turn.issueFreeActionJudgement(save, routed.freeActionTickets);
  const resolution = mods.judgement.resolvePendingJudgement(save, issued.id, { currentTurn: 1, testOutcome: 'success' });
  assert.ok(mods.turn.settleFreeActionTurn(save, [], resolution).changed);
  assert.equal(mods.turn.settleFreeActionTurn(save, [], resolution).changed, false);
  assert.equal(profileOf(save, WANG_ZHE).好感度, 90);
});

test('角色、槽位、同内容重载、重置、原位写入或新请求均使旧回复失效', async () => {
  for (const invalidate of [
    h => h.live.角色ID = '乙', h => h.live.存档槽位 = '二', h => h.live.reset++,
    h => h.game.loadFromSaveData(h.read()), h => h.game.attributes.气血.当前--,
    h => h.begin('dialogue', escalate),
  ]) {
    const h = panel(), response = Promise.withResolvers();
    const pending = h.begin('action', () => response.promise).submit(text);
    invalidate(h);
    response.resolve(await escalate());
    const result = await pending;
    assert.equal(result.code, 'scene_changed', String(invalidate));
    assert.equal(h.writes.length, 0);
    assert.equal(h.backups.length, 0);
  }
});

test('未升级回包与战中裁决均受验版约束，坏格式重试耗尽不写入，回执留原话', async () => {
  const h = panel();
  const session = h.begin('action', async () => {
    h.game.loadFromSaveData(h.read());
    return JSON.stringify({ combat: { ...combat, escalate: false }, intent });
  });
  assert.equal((await session.submit(text)).code, 'scene_changed');
  for (const fighting of [false, true]) {
    if (fighting) await h.begin('dialogue', escalate).submit(text);
    let calls = 0;
    const before = h.writes.length;
    const failed = await h.begin('dialogue', async () => { calls++; return '{}'; }).submit(text);
    assert.equal(failed.code, 'judge_failed');
    assert.deepEqual(failed.input, { mode: 'dialogue', text });
    assert.equal(calls, mods.numbers.turnMenuConfig().judge.attempts);
    assert.equal(h.writes.length, before);
  }
  const reply = Promise.withResolvers();
  const pending = h.begin('action', () => reply.promise).submit(text);
  h.live.存档槽位 = '二';
  reply.resolve(JSON.stringify(turn));
  assert.equal((await pending).code, 'scene_changed');
  assert.equal(h.writes.length, 1);
});
