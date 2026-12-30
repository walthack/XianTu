import assert from 'node:assert/strict';
import test from 'node:test';
import { createPinia, setActivePinia } from 'pinia';
import { computed, reactive } from 'vue';
import { load, makeSave, mods, runtimeOf, ticket, WANG_ZHE, NING_YU, itemEntry, profileOf } from './freeActionFixture.mjs';

const { useGameStateStore } = await load('../src/stores/gameStateStore.ts');
const { createPanelCombatHost, PanelCheckpointError } = await load('../src/components/dashboard/panelCombatHost.ts');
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
  const { useUIStore } = await load('../src/stores/uiStore.ts');
  const ui = useUIStore();
  const prior = globalThis.sessionStorage;
  globalThis.sessionStorage = new Proxy({}, { get() { throw Error('blocked'); } });
  try {
    const errors = [];
    const run = Function('isAIProcessing','hasActiveCharacter','aiResetToken','uiStore','currentDiagnosticTurnId','toast','sealDiagnosticTurn','PanelCheckpointError',
      cut('async function runSceneOperationInner','async function judgePanelInput') + 'return runSceneOperationInner;')(
      computed(() => ui.isAIProcessing), { value: true }, 0, ui, () => { throw Error('init'); },
      { error: e => errors.push(e) }, () => {}, PanelCheckpointError);
    await run(() => assert.fail());
    assert.match(errors[0], /init/);
    assert.equal(ui.isAIProcessing, false);
    ui.setAIProcessing(true, { memoryOnly: true });
    assert.equal(ui.isAIProcessing, true);
    ui.setAIProcessing(false, { memoryOnly: true });
    assert.equal(ui.isAIProcessing, false);
  } finally { globalThis.sessionStorage = prior; }
});

// 执行实际面板的发送、出票、确认、续执行和 finally。模型、存储和与本例无关的展示模块离线替代。
async function ordinaryPanel({ line = text, response = intent } = {}) {
  const { readFileSync } = await import('node:fs');
  const ts = (await import('typescript')).default;
  const file = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const block = file.slice(file.indexOf('const persistJudgementSave ='), file.indexOf('// 随机遇敌：故事回合成功收尾'))
    + file.slice(file.indexOf('async function runSceneOperationInner'), file.indexOf('const changePendingJudgement ='))
    .replaceAll("await import('@/services/gameModelModules')", 'transport');
  const compiled = ts.transpile(block, { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext });
  const h = panel(), cell = value => ({ value }), noop = () => {}, empty = () => [];
  h.live.busy = false;
  const messages = [], calls = [], saves = [], pendingJudgement = cell(null);
  h.game.conversationAutoSaveEnabled = true;
  const refreshPendingJudgement = () => { pendingJudgement.value = mods.judgement.getJudgementState(h.read()).pending; };
  const context = {
    computed, ...mods.turn, ...mods.judgement, ...await load('../src/modules/scenarioMods/actionTime.ts'),
    notePlayerText: noop, ...mods.router, ...mods.config,
    ...await load('../src/modules/scenarioMods/affinityJudge.ts'),
    ...await load('../src/utils/judgementPreflight.ts'), ...await load('../src/utils/saveTurnRollback.ts'),
    ...await load('../src/utils/actionGate.ts'),
    PanelCheckpointError, beginPanelCombat: h.begin, gameStateStore: h.game, activeScene, runtimeOf, hostNeeded: controller.hostNeeded,
    sceneModuleEnabled: () => true, sceneGenerationId: () => 'offline',
    transport: { runGameModelModule: async () => {
      calls.push('judge');
      return { raw: JSON.stringify({ combat: { ...combat, opponents: [], evidence: line.trim(), escalate: false }, intent: response }) };
    } },
    hasActiveCharacter: cell(true), isAIProcessing: { get value() { return h.live.busy; } },
    uiStore: { get isAIProcessing() { return h.live.busy; }, setAIProcessing(value) { h.live.busy = value; },
      setStreamingContent: noop, setCurrentGenerationId: noop, resetStreamingState: noop },
    turnLedger: {}, beginTurn: noop, signalTurnComplete: noop, currentDiagnosticTurnId: noop,
    persistAIProcessingState: noop, sealDiagnosticTurn: noop, beginBeatStallProbe: noop, finishBeatStallProbe: noop,
    aiResetToken: 0, inputText: cell(line), combatMode: cell('dialogue'), selectedScenarioEngineAction: cell(null),
    lastSelectedActionOption: cell(''), keyBeatConfirmedByCard: false, scenarioGameOver: cell(null),
    playtestFinished: cell(false), intentHoldMessage: cell(''), freeActionReceipts: cell([]),
    branchDecision: cell(null), pendingJudgement, selectedCultivationTime: cell(null), refreshPendingJudgement,
    toast: Object.fromEntries(['info','success','warning','error'].map(k => [k, m => messages.push([k,m])])),
    actionQueue: {
      pendingActions: [], getActionPrompt: () => '',
      clearActions() { calls.push('clear'); this.pendingActions = []; },
      removeAction(id) { this.pendingActions = this.pendingActions.filter(row => row.id !== id); },
    },
    resolveBeatText: noop, stageDepartureOffer: cell(null), reconcileNaturalIntentMetadata: noop,
    BUILTIN_SCENARIO_MODS: [], applyBeatDeadlines: noop, calculateAgeFromBirthdate: () => 20,
    resolveStoryEventActionFromText: noop, resolveWuyuanOpenWorldSelectionFromText: noop,
    domesticTypedTravel: noop, intentSaveFingerprint: () => 'same',
    isKeyBeatCardAction: noop, BAIHU_GAMBLE_REFUSAL_SOURCE: 'gamble', resolveBaihuGambleRefusalFromText: noop,
    explorationContractJudgement: noop, takeBeatOpenWorldJudgement: noop, isBeatJudgedOpenWorldAction: noop,
    beatOpenWorldOutcomeSettles: noop, freeActionOwnsText: noop, prepareBeatDeadlineTurn: noop,
    ...mods.facts, ...await load('../src/modules/scenarioMods/freeAction/selfConsumable.ts'),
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
      saveToSlot: async name => calls.push(name), saveCurrentGame: async options => saves.push(options) },
    bidirectionalSystem: { async processPlayerAction(_message, _character, options) {
      calls.push(options.playerIntentText);
      assert.equal(options.shouldAbort(), false);
      return { text: '正文', transactionCommitted: true };
    } },
  };
  const api = Function(...Object.keys(context), compiled + '\nreturn {sendMessage, executePendingJudgement};')(...Object.values(context));
  return { ...h, ...api, calls, messages, saves, context, pendingJudgement };
}

test('未升级交回主干发卡与确认，复用同一意图，备份、结算、叙事和清队列各一次', async () => {
  const h = await ordinaryPanel();
  await h.sendMessage();
  const card = h.pendingJudgement.value;
  assert.ok(card, JSON.stringify(h.messages));
  assert.equal(card.authorityReceipt.kind, 'free_action_judgement');
  assert.equal(h.context.inputText.value, text);
  assert.deepEqual(h.calls, ['judge']);
  assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 100);
  await h.executePendingJudgement('success');
  const state = mods.judgement.getJudgementState(h.read());
  assert.equal(state.pending, undefined);
  assert.equal(state.recent.filter(item => item.id === card.id).length, 1);
  assert.equal(profileOf(h.read(), WANG_ZHE).好感度, 90);
  assert.deepEqual(h.calls, ['judge', '上次对话', text.trim(), 'clear'], JSON.stringify(h.messages));
  assert.equal(h.context.inputText.value, '');
  assert.ok(h.saves.length && h.saves.every(options => options === undefined));
  assert.match(h.messages.at(-1)[1], /已保存/);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.backups, []);
});

test('裁判已返回未升级，交回普通流程前切档，旧输入不进入新档', async () => {
  const h = await ordinaryPanel();
  // 在战斗宿主结束、sendMessage 尚未恢复执行的交界处切档。
  h.context.uiStore.setAIProcessing = value => {
    h.live.busy = value;
    if (!value) h.live.存档槽位 = '二';
  };
  await h.sendMessage();
  assert.equal(h.live.存档槽位, '二');
  assert.deepEqual(h.calls, ['judge']);
  assert.equal(h.pendingJudgement.value, null);
  assert.deepEqual(h.saves, []);
  assert.deepEqual(h.writes, []);
  assert.deepEqual(h.backups, []);
});

test('免骰赠礼写入中断，主干发送流程不会提前移除尚未结算的用药', async () => {
  const line = '我把金钗送给凝羽', itemId = 'test.item.gift';
  const gift = ticket('give', 'gift', NING_YU, { itemId, evidence: '金钗送给凝羽' });
  const h = await ordinaryPanel({ line, response: { ...intent, tickets: [gift] } });
  h.game.loadFromSaveData(makeSave({ present: [NING_YU], favor: { [NING_YU]: 30 }, items: { [itemId]: itemEntry(itemId) } }));
  const use = { id: 'dose', type: 'use', itemId: 'lcq.item.np013', quantity: 1 };
  h.context.actionQueue.pendingActions.push(use);
  h.context.actionQueue.getActionPrompt = () => '使用朱箓蛇丹';
  h.context.characterStore.saveCurrentGame = async options => {
    assert.equal(options, undefined);
    if (!h.read().角色.背包.物品[itemId]) throw Error('赠礼写入中断');
  };
  await assert.rejects(h.sendMessage(), /赠礼写入中断/);
  assert.deepEqual(h.calls, ['judge', '上次对话']);
  assert.deepEqual(h.context.actionQueue.pendingActions, [use]);
  assert.equal(runtimeOf(h.read()).buttonUseReceipt, undefined);
  assert.deepEqual(h.writes, []);
});

test('IndexedDB 默认在 put 成功时返回，战斗断点等提交并报告 put 后的事务中止', async () => {
  const { readFileSync } = await import('node:fs');
  const ts = (await import('typescript')).default;
  const file = readFileSync(new URL('../src/utils/indexedDBManager.ts', import.meta.url), 'utf8');
  const block = file.slice(file.indexOf('export async function saveData('), file.indexOf('export async function saveCharacters('));
  const compiled = ts.transpile(block.replace('export ', ''), { target: ts.ScriptTarget.ESNext });
  for (const result of ['default', 'commit', 'abort']) {
    const request = {};
    const transaction = { objectStore: () => ({ put: () => request }) };
    const open = async () => ({ transaction: () => transaction });
    const write = Function('openDatabase', 'STORE_NAME', compiled + '\nreturn saveData;')(open, 'test');
    let finished = false;
    const pending = write('slot', {}, { localOnly: true, ...(result === 'default' ? {} : { waitForCommit: true }) })
      .then(() => { finished = true; });
    await new Promise(resolve => setImmediate(resolve));
    request.onsuccess?.();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(finished, result === 'default');
    if (result === 'abort') {
      transaction.onabort();
      await assert.rejects(pending, /事务中止/);
    } else {
      if (result === 'commit') transaction.oncomplete();
      await pending;
      assert.ok(finished);
    }
  }
});
