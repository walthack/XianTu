import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { computed, reactive } from 'vue';
import { load, makeSave, mods, runtimeOf, ticket, WANG_ZHE, profileOf } from './freeActionFixture.mjs';

const { useGameStateStore } = await load('../src/stores/gameStateStore.ts');
const { createPanelCombatHost, PanelCheckpointError, panelNarrativeStore } = await load('../src/components/dashboard/panelCombatHost.ts');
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
  const meta = reactive({ root: { active: live, slot: {} } });
  const refresh = () => { meta.root = { ...meta.root }; };
  const ops = {
    active: () => meta.root.active, slotRecord: () => meta.root.slot, read, reset: () => live.reset, busy: () => live.busy,
    publish: async next => { game.loadFromSaveData(next); writes.push(read()); await Promise.resolve(); refresh(); },
    backup: async name => { backups.push(name); await Promise.resolve(); refresh(); },
  };
  const begin = createPanelCombatHost(ops);
  return { game, ops, live, read, writes, backups, begin, meta, active: () => activeScene(read()) };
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
    h => h.begin('dialogue', escalate), h => h.meta.root.slot = {},
    h => { h.live.存档槽位 = '二'; h.live.存档槽位 = '一'; },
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

const { preparation, previewSelection, equipSelection, panelTurnMenu } = await load('../src/components/dashboard/panelCombatMoves.ts');

test('战前选三项技能和当前功法招，战中锁定，意图随开关，点招读取确认单并走原骰流', async t => {
  const h = panel(), save = h.read();
  save.角色.功法 = { 当前功法ID: 'book', 功法进度: { book: { 已解锁技能: ['起式', '末式'] } } };
  h.game.loadFromSaveData(save);
  const setup = h.begin('action', escalate);
  const options = preparation(setup.source);
  assert.deepEqual(options.techniques, ['起式','末式']);
  const picked = { bar: ['踏雪','回风','试剑'], technique: '起式' };
  assert.deepEqual(previewSelection(setup.source, picked).map(m => m.label), [...picked.bar, '起式']);
  await equipSelection(setup.source, picked, setup.deps);
  const opened = await h.begin('action', escalate).submit(text);
  assert.equal(opened.route, 'combat');
  const menu = panelTurnMenu(h.read());
  assert.equal(menu.locked, true);
  assert.equal(menu.intents.length, 1);
  assert.ok(menu.names[menu.intents[0].party]);
  assert.deepEqual(menu.moves.map(m => m.label), [...picked.bar, '起式']);
  const cfg = mods.numbers.turnMenuConfig(), initial = structuredClone(cfg);
  t.after(() => mods.numbers.applyGameNumbers({ combat: { turnMenu: initial } }));
  mods.numbers.applyGameNumbers({ combat: { turnMenu: { showEnemyIntent: false } } });
  assert.deepEqual(panelTurnMenu(h.read()).intents, []);
  const change = h.begin('action', escalate);
  await equipSelection(change.source, options.selection, change.deps);
  assert.deepEqual(h.read().角色.技能.装备栏, picked.bar);
  h.game.skillState.装备栏 = [];
  h.game.skillState.功法招 = '末式';
  assert.deepEqual(panelTurnMenu(h.read()).moves.map(m => m.label), [...picked.bar, '起式']);
  const noJudge = async () => assert.fail('点招不应提交裁判');
  const pick = h.begin('action', noJudge);
  const [move] = menu.moves;
  assert.equal((await controller.submitSceneMove(pick.source, move.slip, pick.deps)).ok, true);
  assert.equal(panelTurnMenu(h.read()), undefined);
  const resume = h.read();
  const pending = h.active().pending;
  assert.equal(pending.label, move.label);
  h.game.loadFromSaveData(resume);
  assert.deepEqual(h.active().pending, pending);
  const confirm = h.begin('action', noJudge);
  const previous = runtimeOf(confirm.source).worldTurn;
  await controller.confirmSceneAction(confirm.source, confirm.deps);
  assert.equal(runtimeOf(h.read()).worldTurn, previous + 1);
  assert.equal(h.active()?.state.cursors.action ?? h.writes.at(-2).系统.扩展.场面模块.active.state.cursors.action, 1);
});

test('发布即认领自己的断点，写盘在途重载不认领新档，不越档收束', async () => {
  const h = panel();
  await h.begin('action', escalate).submit(text);
  const writing = Promise.withResolvers(), saved = Promise.withResolvers();
  h.ops.publish = async next => {
    h.game.loadFromSaveData(next);
    h.writes.push(h.read());
    saved.resolve(next);
    await writing.promise;
  };
  const win = { ...turn, resolution: { ...effect, progress: { track: 'vit', step: 2 } } };
  const session = h.begin('action', async () => JSON.stringify(win));
  const response = session.submit(text);
  const checkpoint = await saved.promise;
  assert.equal(session.deps.isCurrentSave(checkpoint), true);
  assert.equal(session.deps.isCurrentSave(session.source), false);
  assert.equal(h.active().state.status, 'decided');
  h.game.loadFromSaveData(h.read());
  writing.resolve();
  assert.equal((await response).code, 'scene_changed');
  assert.equal(h.writes.length, 2);
  assert.equal(session.deps.isCurrentSave(checkpoint), false);
  await assert.rejects(() => session.deps.persist(checkpoint), /aborted/);
  assert.equal(h.writes.length, 2);
});

test('从战前槽开战切到工作槽，外部切档中断备份不会改错槽或覆盖内容', async () => {
  const { slotName, workingSlotName } = mods.numbers.GAME_NUMBERS.combat.preBattleSave;
  const h = panel();
  h.live.存档槽位 = slotName;
  assert.equal((await h.begin('action', escalate).submit(text)).route, 'combat');
  assert.deepEqual(h.backups, [workingSlotName, slotName]);
  assert.equal(h.live.存档槽位, workingSlotName);
  const other = panel();
  other.live.存档槽位 = slotName;
  other.ops.backup = async () => { other.live.存档槽位 = '玩家新档'; };
  assert.equal((await other.begin('action', escalate).submit(text)).code, 'scene_changed');
  assert.equal(other.live.存档槽位, '玩家新档');
  assert.equal(other.writes.length, 0);
});

test('执行 MainGamePanel 的 sendMessage 入口，错误保留整句，开战与战中不落旧出票或剧情路径', async () => {
  const { readFileSync } = await import('node:fs');
  const ts = (await import('typescript')).default;
  const file = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const block = file.slice(file.indexOf('async function runSceneOperationInner'), file.indexOf('const executePendingJudgement ='))
    .replace("await import('@/services/gameModelModules')", 'transport');
  const compiled = ts.transpile(block, { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext });
  const h = panel(), cell = value => ({ value }), noop = () => {};
  h.live.busy = false;
  const requests = [], warnings = [], errors = [];
  let raw = '{}';
  const context = {
    PanelCheckpointError, beginPanelCombat: h.begin, gameStateStore: h.game, activeScene, runtimeOf, hostNeeded: controller.hostNeeded,
    sceneModuleEnabled: () => true, sceneGenerationId: () => 'offline',
    transport: { runGameModelModule: async (id, request) => {
      requests.push({ id, ...JSON.parse(request.input) });
      return { raw };
    } },
    hasActiveCharacter: cell(true), isAIProcessing: { get value() { return h.live.busy; } },
    uiStore: { setAIProcessing(value) { h.live.busy = value; } },
    turnLedger: {}, beginTurn: noop, signalTurnComplete: noop, currentDiagnosticTurnId: noop,
    persistAIProcessingState: noop, sealDiagnosticTurn: noop, beginBeatStallProbe: noop, finishBeatStallProbe: noop,
    aiResetToken: 0, inputText: cell(text), combatMode: cell('dialogue'), selectedScenarioEngineAction: cell(null),
    lastSelectedActionOption: cell(''), keyBeatConfirmedByCard: false, scenarioGameOver: cell(null),
    playtestFinished: cell(false), intentHoldMessage: cell(''), freeActionReceipts: cell([]),
    branchDecision: cell(null), pendingJudgement: cell(null), selectedCultivationTime: cell(null),
    toast: { warning: message => warnings.push(message), error: message => errors.push(message) },
  };
  const send = Function(...Object.keys(context), compiled + '\nreturn sendMessage;')(...Object.values(context));
  await send();
  assert.deepEqual(errors, []);
  assert.equal(warnings.length, 1);
  assert.equal(context.inputText.value, text);
  assert.equal(h.writes.length, 0);
  assert.equal(h.live.busy, false);
  raw = await escalate();
  await Promise.all([send(), send()]);
  assert.equal(context.inputText.value, '');
  assert.equal(h.writes.length, 1);
  assert.equal(requests.at(-1).id, 'intent');
  assert.deepEqual(requests.at(-1).input, { mode: 'dialogue', text });
  context.inputText.value = text;
  context.combatMode.value = 'action';
  raw = JSON.stringify({ ...turn, consumeBeat: false });
  await send();
  assert.deepEqual(requests.at(-1).input, { mode: 'action', text });
  assert.equal(requests.at(-1).kind, 'turn');
  assert.deepEqual(context.freeActionReceipts.value, [effect.text]);
  assert.equal(h.writes.length, 2);
  assert.equal(context.inputText.value, '');
  assert.deepEqual(errors, []);
  assert.equal(requests.length, mods.numbers.turnMenuConfig().judge.attempts + 2);
  assert.equal(context.uiStore.lastSentUserIntentText, text);
  h.ops.publish = async next => { h.game.loadFromSaveData(next); throw Error('quota'); };
  context.inputText.value = text;
  raw = JSON.stringify(turn);
  await send();
  assert.equal(context.inputText.value, '');
  assert.match(errors.at(-1), /内存.*写入失败/);
  assert.equal(h.live.busy, false);
  assert.equal(h.active().state.freeTurns.length, 2);
});

test('未升级后沿用同一宿主认领连续写入，过期时不能出票或再取档结算', async () => {
  for (const invalidate of [null, h => h.live.存档槽位 = '二', h => h.game.loadFromSaveData(h.read()), h => h.live.reset++, h => h.game.attributes.气血.当前--]) {
    const h = panel();
    const session = h.begin('action', async () => JSON.stringify({ combat: { ...combat, escalate: false }, intent }));
    assert.equal((await session.submit(text)).route, 'ordinary');
    session.migrate(() => { h.game.attributes.气血.当前--; });
    const save = h.read();
    const writing = session.deps.persist(save);
    assert.ok(session.deps.isCurrentSave(save));
    if (invalidate) {
      invalidate(h);
      await assert.rejects(writing, /aborted/);
      assert.throws(session.check, /aborted/);
      await assert.rejects(session.deps.persist(save), /aborted/);
      assert.equal(h.writes.length, 1);
    } else {
      await writing;
      session.check();
      await session.deps.persist(h.read());
      assert.equal(h.writes.length, 2);
    }
  }
});

test('工作槽迁移失败禁止开战，普通备份失败仍可在原槽开战', async () => {
  const { slotName, workingSlotName } = mods.numbers.GAME_NUMBERS.combat.preBattleSave;
  for (const failed of [workingSlotName, slotName]) {
    const h = panel();
    if (failed === workingSlotName) h.live.存档槽位 = slotName;
    h.ops.backup = async name => { if (name === failed) throw Error('quota'); };
    const opening = h.begin('action', escalate).submit(text);
    if (failed === workingSlotName) {
      await assert.rejects(opening, /工作槽/);
      assert.equal(h.live.存档槽位, slotName);
      assert.equal(h.writes.length, 0);
      assert.equal(h.active(), null);
    } else {
      assert.equal((await opening).route, 'combat');
      assert.equal(h.live.存档槽位, '一');
    }
  }
});

test('确认点招写盘失败停在已掷骰的内存断点，不进叙事、不重放', async () => {
  const h = panel();
  await h.begin('action', escalate).submit(text);
  const pick = h.begin('action', escalate);
  await controller.submitSceneMove(pick.source, panelTurnMenu(h.read()).moves[0].slip, pick.deps);
  let calls = 0;
  const confirm = h.begin('action', escalate, async () => { calls++; return ''; });
  h.ops.publish = async next => { h.game.loadFromSaveData(next); throw Error('quota'); };
  await assert.rejects(controller.confirmSceneAction(confirm.source, confirm.deps), PanelCheckpointError);
  await assert.rejects(confirm.deps.persist(confirm.source), /aborted/);
  assert.equal(h.active().pending, null);
  assert.equal(h.active().state.cursors.action, 1);
  const retry = h.begin('action', escalate);
  await assert.rejects(controller.confirmSceneAction(retry.source, retry.deps), /没有待确认/);
  assert.equal(h.active().state.cursors.action, 1);
  assert.equal(calls, 0);
});

test('裁判的坚持三拍只作情境，两套面板和裁判提示共用实际胜利条件', async () => {
  const h = panel();
  const { sceneContractById } = await load('../src/modules/sceneModule/contracts/registry.ts');
  const { combatView } = await load('../src/components/uiNew/combatView.ts');
  const winCondition = '坚持三拍即可脱身';
  const objective = '胜利条件：所有对手退出战斗';
  let prompt;
  await h.begin('action', async req => {
    prompt = req.system;
    return JSON.stringify({ combat: { ...combat, winCondition } });
  }).submit(text);
  assert.ok(prompt.includes(objective));
  const a = h.active();
  assert.equal(a.provoked.winCondition, winCondition);
  assert.equal(controller.sceneBrief(h.read()).split('\n')[0], objective);
  assert.equal(combatView(sceneContractById(a.contractId), a, runtimeOf(h.read())).objective, objective);
});

test('候选接管时隐藏模式，初始化失败释放 busy，会话存储拒绝时仍可操作', async () => {
  const { readFileSync } = await import('node:fs');
  const ts = (await import('typescript')).default;
  const file = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const cut = (start, end) => ts.transpile(file.slice(file.indexOf(start), file.indexOf(end)), { target: ts.ScriptTarget.ESNext });
  const h = panel(), flag = { value: false }, selected = reactive({ value: null });
  const show = Function('computed','turnMenu','currentScene','combatSaveData','runtimeOf','hostNeeded','selectedScenarioEngineAction','sceneModuleEnabled','scenarioGameOver','playtestFinished','branchDecisionInputLocked',
    cut('const showCombatInput =','const currentCrystalAvailable =') + 'return showCombatInput;')(
    computed, flag, flag, { value: h.read() }, runtimeOf, (_, choice) => Boolean(choice), selected, () => true, flag, flag, flag);
  assert.equal(show.value, true);
  selected.value = { eventId: '必经' };
  assert.equal(show.value, false);
  const { useUIStore, persistProcessingFlag } = await load('../src/stores/uiStore.ts');
  const ui = useUIStore();
  const prior = globalThis.sessionStorage;
  globalThis.sessionStorage = new Proxy({}, { get() { throw Error('blocked'); } });
  try {
    const errors = [];
    const run = Function('isAIProcessing','hasActiveCharacter','aiResetToken','uiStore','currentDiagnosticTurnId','persistAIProcessingState','toast','sealDiagnosticTurn','PanelCheckpointError',
      cut('async function runSceneOperationInner','async function judgePanelInput') + 'return runSceneOperationInner;')(
      computed(() => ui.isAIProcessing), { value: true }, 0, ui, () => { throw Error('init'); }, () => persistProcessingFlag(ui.isAIProcessing),
      { error: e => errors.push(e) }, () => {}, PanelCheckpointError);
    await run(() => assert.fail());
    assert.match(errors[0], /init/);
    assert.equal(ui.isAIProcessing, false);
    ui.setAIProcessing(true);
    assert.equal(ui.isAIProcessing, true);
    ui.resetStreamingState();
    assert.equal(ui.isAIProcessing, false);
  } finally { globalThis.sessionStorage = prior; }
});

// 执行实际面板的发送、出票、确认、续执行和 finally。模型、存储和与本例无关的展示模块离线替代。
async function ordinaryPanel({ line = text, response = intent, cultivation, queue = [], queueText = '', reloadFirst = true, pill = false } = {}) {
  const { readFileSync } = await import('node:fs');
  const ts = (await import('typescript')).default;
  const file = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const queueBlock = file.slice(file.indexOf('// 检查动作是否可撤回'), file.indexOf('// 选择行动选项（默认替换输入框内容）'));
  const block = queueBlock + file.slice(file.indexOf('async function backupPanelTurn'), file.indexOf('// （移除逐条总结逻辑）'))
    .replaceAll("await import('@/services/gameModelModules')", 'transport');
  const compiled = ts.transpile(block, { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext });
  const h = panel(), cell = value => ({ value }), noop = () => {}, empty = () => [];
  h.live.busy = false;
  if (cultivation) {
    const save = h.read();
    save.角色.属性.境界 = { 名称: mods.realm.levelName(1), 阶段: '中期', 当前进度: 30, 下一级所需: 100 };
    h.game.loadFromSaveData(save);
  }
  const messages = [], calls = [], saves = [], pendingJudgement = cell(null);
  const refreshPendingJudgement = () => { pendingJudgement.value = mods.judgement.getJudgementState(h.read()).pending; };
  const flags = {};
  Object.assign(h.ops, panelNarrativeStore(h.game));
  const publish = h.ops.publish;
  h.ops.publish = async next => {
    await publish(next);
    refreshPendingJudgement();
    if (flags.failLock && pendingJudgement.value?.lockedRoll) throw Error('quota');
    if (flags.afterPublish && mods.judgement.getJudgementState(next).recent.at(-1)?.status === 'resolved') {
      if (flags.afterPublish === 'disk') throw Error('quota');
      const newer = h.read();
      runtimeOf(newer).background = '写盘中更新';
      h.game.loadFromSaveData(newer);
    }
  };
  const context = {
    computed, ...mods.turn, ...mods.judgement, ...await load('../src/modules/scenarioMods/actionTime.ts'),
    persistJudgementSave: next => h.ops.publish(next), notePlayerText: noop, ...mods.router, ...mods.config,
    ...await load('../src/modules/scenarioMods/affinityJudge.ts'),
    ...await load('../src/utils/judgementPreflight.ts'), ...await load('../src/utils/saveTurnRollback.ts'),
    ...await load('../src/utils/actionGate.ts'),
    PanelCheckpointError, beginPanelCombat: h.begin, gameStateStore: h.game, activeScene, runtimeOf, hostNeeded: controller.hostNeeded,
    sceneModuleEnabled: () => true, sceneGenerationId: () => 'offline',
    transport: { runGameModelModule: async () => {
      calls.push('judge');
      return { raw: JSON.stringify(cultivation ? response : { combat: { ...combat, evidence: line.trim(), escalate: false }, intent: response }) };
    } },
    hasActiveCharacter: cell(true), isAIProcessing: { get value() { return h.live.busy; } },
    uiStore: { get isAIProcessing() { return h.live.busy; }, setAIProcessing(value) { h.live.busy = value; },
      setStreamingContent: noop, setCurrentGenerationId: noop, resetStreamingState: noop },
    turnLedger: {}, beginTurn: noop, signalTurnComplete: noop, currentDiagnosticTurnId: noop,
    persistAIProcessingState: noop, sealDiagnosticTurn: noop, beginBeatStallProbe: noop, finishBeatStallProbe: noop,
    aiResetToken: 0, inputText: cell(line), combatMode: cell('dialogue'), selectedScenarioEngineAction: cell(null),
    lastSelectedActionOption: cell(''), keyBeatConfirmedByCard: false, scenarioGameOver: cell(null),
    playtestFinished: cell(false), intentHoldMessage: cell(''), freeActionReceipts: cell([]),
    branchDecision: cell(null), pendingJudgement, selectedCultivationTime: cell(cultivation ? { text: line, selection: cultivation } : null), refreshPendingJudgement,
    toast: Object.fromEntries(['info','success','warning','error'].map(k => [k, m => messages.push([k,m])])),
    actionQueue: {
      pendingActions: structuredClone(queue), getActionPrompt() { return this.pendingActions.length ? queueText : ''; },
      removeAction(id) { this.pendingActions = this.pendingActions.filter(a => a.id !== id); },
    },
    resolveBeatText: noop, stageDepartureOffer: cell(null), reconcileNaturalIntentMetadata: noop,
    BUILTIN_SCENARIO_MODS: [], applyBeatDeadlines: noop, calculateAgeFromBirthdate: () => 20,
    resolveStoryEventActionFromText: noop, resolveWuyuanOpenWorldSelectionFromText: noop,
    domesticTypedTravel: noop, combatSaveData: computed(h.read), intentSaveFingerprint: () => 'same',
    isKeyBeatCardAction: noop, BAIHU_GAMBLE_REFUSAL_SOURCE: 'gamble', resolveBaihuGambleRefusalFromText: noop,
    explorationContractJudgement: noop, takeBeatOpenWorldJudgement: noop, isBeatJudgedOpenWorldAction: noop,
    beatOpenWorldOutcomeSettles: noop, freeActionOwnsText: noop, prepareBeatDeadlineTurn: noop,
    renderSelfConsumableReceipt: noop, inventoryCounts: noop, settleSelfConsumable: noop, renderInventoryBlock: () => '', renderReceipts: empty,
    affinityBoundSeq: noop, questGuideOn: cell(false), judgementPromptLabels: () => ({}),
    cultivationProgressNote: noop, JUDGEMENT_RECEIPT_NO_COPY: '', mapPreparation: noop,
    nextTick: async fn => fn?.(), adjustTextareaHeight: noop, inputRef: cell(null), yieldBackgroundAudit: noop,
    ownedQingyuTurnId: null, beginQingyuTurnLongRequests: noop, releaseQingyuTurnLongRequests: noop,
    streamingContent: cell(''), rawStreamingContent: cell(''), streamingMessageIndex: cell(null), useStreaming: cell(false),
    isTavernEnvFlag: true, selectedImages: cell([]), GAME_NUMBERS: mods.numbers.GAME_NUMBERS,
    captureAIResponseError: async fn => ({ response: await fn() }), raceTurnBudget: async promise => ({ value: await promise }),
    isCanceledError: () => false, validateProcessedAIResponse: () => ({ isValid: true }),
    finishCombatNarrative: (_save, body) => body, latestMessageText: cell(null), currentNarrative: cell(null),
    recordTurnNarrative: noop, getLastTurnTelemetry: noop, pilotOptionsDiagnostic: noop, narrativeTriggers: noop,
    GAME_MODEL_MODULES: [], undisclosedSelfFactTerms: noop, affinityBoundLines: empty, tickEncounterAfterTurn: noop,
    clearImages: noop, noteLinePrompts: empty, deadlineResolvedThisTurn: empty, noteStageDepartureIdleTurn: noop,
    noteBeatActionIdleTurn: noop, questGuideEnabled: noop, startModuleBackground: noop, scheduleBackgroundAudit: noop,
    startConsistencyAfterCommit: noop, consistencyHostFrom: noop,
    characterStore: { rootState: { 当前激活存档: h.live }, activeCharacterProfile: {}, activeSaveSlot: { 存档名: '一' },
      saveToSlot: noop, saveCurrentGame: async options => {
        saves.push(options);
        if (flags.failSave) throw Error('disk');
      } },
    bidirectionalSystem: { async processPlayerAction(message, _character, options) {
      calls.push(options.playerIntentText);
      flags.message = message;
      flags.selections = options.cultivationSelections;
      flags.beat = runtimeOf(h.read()).affinityJudge?.beat;
      if (flags.background) {
        const newer = h.read();
        runtimeOf(newer).background = '新进度';
        h.game.loadFromSaveData(newer);
        flags.aborted = options.shouldAbort();
      }
      if (flags.failStory) throw Error('offline');
      const next = h.read();
      next.系统.历史.叙事.push({ userIntent: options.playerIntentText, content: '正文' });
      if (options.shouldAbort()) throw Error('stale');
      h.game.loadFromSaveData(next);
      if (options.shouldAbort()) throw Error('self-abort');
      options.onStateChange(next);
      return { text: '正文', transactionCommitted: true };
    } },
  };
  // 面板将引擎的同名撤回函数导入为 cancelStoredJudgement。
  context.cancelStoredJudgement = context.cancelPendingJudgement;
  delete context.cancelPendingJudgement;
  if (pill) {
    const { EnhancedActionQueueManager } = await load('../src/utils/enhancedActionQueue.ts');
    const { useActionQueueStore } = await load('../src/stores/actionQueueStore.ts');
    const { scenarioPlayerId } = await load('../src/modules/scenarioMods/playerIdentity.ts');
    localStorage.removeItem('dao_undo_actions');
    localStorage.removeItem('dao_action_queue');
    Object.assign(context, mods.facts, await load('../src/modules/scenarioMods/freeAction/selfConsumable.ts'),
      { enhancedActionQueue: new EnhancedActionQueueManager(), actionQueue: useActionQueueStore() });
    const save = h.read();
    const item = { 物品ID: 'lcq.item.np013', 名称: '朱箓蛇丹', 类型: '丹药', 数量: 2 };
    save.角色.背包.物品[item.物品ID] = item;
    assert.ok(mods.actorStatus.applyActorStatus(save, scenarioPlayerId(save), 'poisoned', { sourceId: 'test' }).ok);
    h.game.loadFromSaveData(save);
    h.game.saveGame = async () => {};
    assert.ok(await context.enhancedActionQueue.useItem(item));
    flags.useId = context.actionQueue.pendingActions[0].id;
  }
  const api = Function(...Object.keys(context), compiled + '\nreturn {sendMessage, executePendingJudgement, cancelPendingJudgement, removeActionFromQueue, clearActionQueue};')(...Object.values(context));
  await api.sendMessage();
  assert.equal(pendingJudgement.value?.panelAction?.text, line, JSON.stringify(messages));
  function reload() {
    h.game.loadFromSaveData(JSON.parse(JSON.stringify(h.read())));
    context.inputText.value = '';
    context.actionQueue.pendingActions = [];
    context.selectedCultivationTime.value = null;
    refreshPendingJudgement();
  }
  if (reloadFirst) reload();
  return { ...h, ...api, reload, calls, messages, flags, saves, context, pendingJudgement };
}

test('普通行动整链：读档空框确认，锁骰写盘失败后手动保存重载，原骰点只结算一次', async () => {
  const h = await ordinaryPanel();
  h.flags.failLock = true;
  await h.executePendingJudgement('success');
  assert.equal(h.context.inputText.value, text);
  const locked = h.pendingJudgement.value.lockedRoll;
  assert.ok(locked);
  assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 100);
  h.flags.failLock = false;
  h.reload();
  await Promise.all([h.executePendingJudgement('failure'), h.executePendingJudgement()]);
  const result = mods.judgement.getJudgementState(h.read());
  assert.equal(result.recent.at(-1).roll, locked.roll);
  assert.equal(result.recent.at(-1).outcome, 'success');
  assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 90);
  assert.deepEqual(h.calls, ['judge', text.trim()], JSON.stringify(h.messages));
  assert.deepEqual(h.saves, [{ throwOnFailure: true }], JSON.stringify(h.messages));
  assert.match(h.messages.at(-1)[1], /已保存/);
});

test('普通行动整链：后台同槽写入后叙事失败不回滚，不声称成功', async () => {
  const h = await ordinaryPanel({ reloadFirst: false });
  Object.assign(h.flags, { background: true, failStory: true });
  await h.executePendingJudgement('success');
  assert.equal(h.flags.aborted, true, JSON.stringify(h.messages));
  assert.equal(runtimeOf(h.read()).background, '新进度');
  assert.equal(h.context.inputText.value, '');
  assert.match(JSON.stringify(h.messages), /已结算.*叙事中断/);
  await h.sendMessage();
  await h.executePendingJudgement();
  assert.deepEqual(h.calls, ['judge', text.trim()]);
  assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 90);
  assert.equal(mods.judgement.getJudgementState(h.read()).recent.length, 1);
  assert.deepEqual(h.saves, []);
  assert.doesNotMatch(JSON.stringify(h.messages), /已撤回|已保存/);
});

test('普通行动整链：最终保存和撤回写盘失败均明确报错，回滚后继续复用原骰点', async () => {
  for (const failStory of [true, false]) {
    const h = await ordinaryPanel();
    Object.assign(h.flags, { failStory, failSave: true });
    await h.executePendingJudgement('success');
    assert.deepEqual(h.saves, [{ throwOnFailure: true }], JSON.stringify(h.messages));
    assert.doesNotMatch(JSON.stringify(h.messages), /已撤回|已保存|天机重现/);
    assert.match(h.messages.at(-1)[1], failStory ? /撤回.*失败/ : /存档失败/);
    if (failStory) {
      const { roll } = h.pendingJudgement.value.lockedRoll;
      assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 100);
      Object.assign(h.flags, { failStory: false, failSave: false });
      await h.executePendingJudgement();
      assert.equal(mods.judgement.getJudgementState(h.read()).recent.at(-1).roll, roll);
      assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 90);
    }
  }
});

test('模型风险卡读档沿用原话和队列，失败锁骰恢复后不再问意图，原好感行动生效', async () => {
  const line = '  我向王哲说明来意。 ';
  const response = { ...intent, tickets: [], risk: 'social', riskEv: '说明来意' };
  const queueText = '【操作】整理背包';
  const h = await ordinaryPanel({ line, response, queueText, queue: [{ type: 'custom', id: 'old', timestamp: 8 }] });
  assert.equal(h.pendingJudgement.value.kind, 'social');
  assert.equal(h.pendingJudgement.value.authorityReceipt, undefined);
  const id = h.pendingJudgement.value.id;
  h.flags.failLock = true;
  await h.executePendingJudgement('failure');
  const locked = h.pendingJudgement.value.lockedRoll;
  h.reload();
  h.context.inputText.value = '下一句';
  h.context.actionQueue.pendingActions.push({ id: 'new' });
  h.flags.failLock = false;
  await h.executePendingJudgement('success');
  assert.deepEqual(h.calls, ['judge', line.trim()], JSON.stringify(h.messages));
  assert.ok(h.flags.message.includes(queueText));
  assert.equal(h.flags.beat.judgementId, id);
  assert.ok(h.flags.beat.armed && h.flags.beat.failed);
  assert.equal(mods.judgement.getJudgementState(h.read()).recent.at(-1).roll, locked.roll);
  assert.equal(h.context.inputText.value, '下一句');
  assert.deepEqual(h.context.actionQueue.pendingActions, [{ id: 'new' }]);
});

test('自修卡读档和撤回后保留 60 天与队列选择，计时使用原 actionId', async () => {
  const line = '我闭关修炼';
  const cultivation = { kind: 'cultivation', days: 60, actionId: 'chosen' };
  const queued = { kind: 'cultivation', days: 7, actionId: 'queued' };
  const response = { ...intent, tickets: [ticket('solo', 'train', null, { evidence: '修炼' })] };
  const h = await ordinaryPanel({ line, cultivation, response, queueText: '【操作】行功',
    queue: [{ id: 'q', timestamp: 6, type: 'cultivate', cultivation: queued }] });
  assert.equal(h.pendingJudgement.value.authorityReceipt.variant, 'train');
  h.flags.failStory = true;
  await h.executePendingJudgement('success');
  assert.deepEqual(h.flags.selections, [queued, cultivation]);
  const roll = h.pendingJudgement.value.lockedRoll.roll;
  h.reload();
  h.flags.failStory = false;
  await h.executePendingJudgement('failure');
  assert.deepEqual(h.flags.selections, [queued, cultivation]);
  const result = mods.judgement.getJudgementState(h.read()).recent.at(-1);
  assert.equal(result.roll, roll);
  assert.equal(result.outcome, 'success');
  assert.deepEqual(h.calls, ['judge', line, line]);
  const save = h.read();
  h.context.settleActionTime(save, {}, { timeActionId: 'story', cultivationSelections: h.flags.selections }, {}, false, false);
  const receipts = save.系统.扩展.actionTime.receipts;
  assert.equal(receipts['cultivation:chosen'].minutes, 60 * 1440);
  assert.equal(receipts['cultivation:queued'].minutes, 7 * 1440);
});

test('行动上下文缺失或不完整时保留判定和好感候选，不读输入框替代', async () => {
  const h = await ordinaryPanel();
  const card = h.pendingJudgement.value;
  for (const patch of [null, { text: '' }, { queue: null }, { cultivation: { kind: 'cultivation', days: 60 } }]) {
    const save = h.read();
    if (patch) mods.judgement.bindPanelAction(save, card.id, { ...card.panelAction, ...patch });
    else {
      delete save.系统.扩展.判定.pending.panelAction;
      save.系统.扩展.判定.pending.panelInput = text;
    }
    h.game.loadFromSaveData(save);
    h.context.inputText.value = '不应使用的草稿';
    await h.executePendingJudgement('success');
    const state = mods.judgement.getJudgementState(h.read());
    assert.equal(state.pending.id, card.id);
    assert.equal(state.pending.lockedRoll, undefined);
    assert.equal(state.recent.length, 0);
    assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 100);
    assert.match(h.messages.at(-1)[1], /资料不完整/);
  }
});

test('已发布判定后写盘失败或同槽更新，不再发送原话和原队列', async () => {
  for (const afterPublish of ['disk', 'background']) {
    const h = await ordinaryPanel({ reloadFirst: false, queueText: '整理背包',
      queue: [{ id: 'submitted', timestamp: 11, type: 'custom' }] });
    h.flags.afterPublish = afterPublish;
    await h.executePendingJudgement('success');
    assert.equal(h.context.inputText.value, '');
    assert.deepEqual(h.context.actionQueue.pendingActions, []);
    assert.equal(h.live.busy, false);
    assert.match(JSON.stringify(h.messages), /行动已结算，叙事未开始/);
    if (afterPublish === 'disk') assert.match(JSON.stringify(h.messages), /手动保存/);
    else assert.equal(runtimeOf(h.read()).background, '写盘中更新');
    await h.sendMessage();
    await h.executePendingJudgement();
    assert.deepEqual(h.calls, ['judge']);
    assert.equal(mods.judgement.getJudgementState(h.read()).recent.length, 1);
    assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 90);
  }
});

function checkPill(h, count, cured, save = h.read()) {
  const runtime = runtimeOf(save);
  assert.equal(save.角色.背包.物品['lcq.item.np013'].数量, count);
  assert.equal(Object.values(runtime.sceneLedger.statusRecords.actors).flat().some(row => row.statusId === 'poisoned'), !cured);
  assert.deepEqual(runtime.buttonUseReceipt?.ids, cured ? [h.flags.useId] : undefined);
}

test('待确认卡锁住关联蛇丹，撤回判定后才可退药，重发不再解毒', async () => {
  const h = await ordinaryPanel({ pill: true, reloadFirst: false });
  await h.removeActionFromQueue(0);
  checkPill(h, 1, false);
  await h.clearActionQueue();
  assert.equal(h.context.actionQueue.pendingActions[0].id, h.flags.useId);
  await h.cancelPendingJudgement();
  await h.removeActionFromQueue(0);
  checkPill(h, 2, false);
  assert.equal(h.context.actionQueue.pendingActions.length, 0);
  await h.sendMessage();
  await h.executePendingJudgement('success');
  assert.equal(h.calls.at(-1), text.trim(), JSON.stringify(h.messages));
  checkPill(h, 2, false);
});

test('发卡后再用同名蛇丹，只允许退回新增的一份，原判定照常解毒', async () => {
  const h = await ordinaryPanel({ pill: true, reloadFirst: false });
  const { actionQueue, enhancedActionQueue } = h.context;
  assert.ok(await enhancedActionQueue.useItem(h.read().角色.背包.物品['lcq.item.np013']));
  assert.equal(actionQueue.pendingActions.length, 2);
  await h.removeActionFromQueue(0);
  assert.equal(actionQueue.pendingActions.length, 2);
  await h.removeActionFromQueue(1);
  assert.deepEqual(actionQueue.pendingActions.map(item => item.id), [h.flags.useId]);
  checkPill(h, 1, false);
  await h.executePendingJudgement('success');
  checkPill(h, 1, true);
});

test('蛇丹在判定发布时解毒并登记一次，写盘失败、同槽更新都保留药效', async () => {
  for (const afterPublish of [undefined, 'disk', 'background']) {
    const h = await ordinaryPanel({ pill: true, reloadFirst: false });
    h.flags.afterPublish = afterPublish;
    await h.executePendingJudgement('success');
    const published = h.writes.find(save => mods.judgement.getJudgementState(save).recent.at(-1)?.status === 'resolved');
    assert.ok(published, JSON.stringify(h.messages));
    checkPill(h, 1, true, published);
    assert.deepEqual(JSON.parse(localStorage.getItem('dao_action_queue')), []);
    if (afterPublish) {
      assert.deepEqual(h.calls, ['judge']);
      assert.match(JSON.stringify(h.messages), /行动已结算，叙事未开始/);
      if (afterPublish === 'background') assert.equal(runtimeOf(h.read()).background, '写盘中更新');
    } else {
      assert.match(h.flags.message, /服下了朱箓蛇丹.*解除了中毒/);
      assert.match(h.flags.message, /失去朱箓蛇丹×1/);
      assert.equal(h.context.freeActionReceipts.value.filter(line => line.includes('朱箓蛇丹')).length, 1);
    }
    h.reload();
    await h.executePendingJudgement();
    checkPill(h, 1, true);
  }
});

test('读档空队列从判定快照服药，叙事回滚后原骰点重试只留一次药效', async () => {
  const h = await ordinaryPanel({ pill: true });
  h.flags.failStory = true;
  await h.executePendingJudgement('success');
  checkPill(h, 1, false);
  const roll = h.pendingJudgement.value.lockedRoll.roll;
  h.reload();
  h.flags.failStory = false;
  await h.executePendingJudgement();
  assert.equal(mods.judgement.getJudgementState(h.read()).recent.at(-1).roll, roll);
  assert.match(h.flags.message, /解除了中毒/);
  checkPill(h, 1, true);
});
