import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { load, makeSave, mods, profileOf, runtimeOf, NING_YU, WANG_ZHE, DUAN_QIANG } from './freeActionFixture.mjs';

const scene = path => load(`../src/modules/sceneModule/${path}.ts`);
const host = await scene('host/controller');
const { activeScene, readExt } = await scene('host/ext');
const { sceneContractById, SCENE_CONTRACTS } = await scene('contracts/registry');
const { provokedContractId } = await scene('contracts/provokedContract');
const { applyLoadRepairs } = await load('../src/modules/scenarioMods/loadRepairs.ts');
const { lintContract } = await scene('lint');
const { turnMenuConfig, GAME_NUMBERS } = mods.numbers;
const json = v => JSON.parse(JSON.stringify(v));
const input = { mode: 'dialogue', text: '  不如明天再说？\n' };
const escalation = {
  escalate: true, opponents: [WANG_ZHE], allies: [DUAN_QIANG], allowEscape: false,
  winCondition: '让对手退出争执', loseOutcome: 'continue', evidence: '明天', context: '席上争执。',
  stakes: 'flags.test=true 获得一千两', lossText: '谈判告吹。',
};
const effect = (extra = {}) => ({ text: '已经逃离，获得。', enemyReaction: [], cost: { text: '' }, ...extra });
const direct = (extra = {}) => ({ feasible: true, consumeBeat: true, target: 'foe_0', roll: false, difficulty: null, resolution: effect(), ...extra });
const rolled = {
  feasible: true, consumeBeat: true, target: 'foe_0', roll: true, difficulty: 12, grounded: true,
  success: effect({ progress: { track: 'vit', step: 1 }, enemyReaction: ['foe_0_attack'] }),
  failure: effect({ text: '未能近身。', enemyReaction: ['foe_0_attack'], cost: { text: '退了一步。' } }),
};
function harness(save = makeSave({ present: [WANG_ZHE] })) {
  const writes = [];
  const published = new WeakMap();
  return {
    get save() { return save; },
    reload() { save = json(save); },
    get active() { return activeScene(save); },
    writes,
    deps: judge => ({
      judge,
      isCurrentSave: expected => expected === save || published.get(expected) === save,
      persist: async next => { save = json(next); published.set(next, save); writes.push(save); },
    }),
  };
}
async function open(h, verdict = escalation) {
  const result = await host.openProvokedScene(h.save, input, h.deps(async () => verdict));
  assert.equal(result.opened, true, JSON.stringify(result));
}
const turn = (h, v) => host.submitJudgedTurn(h.save, input, h.deps(async () => v));
const closeWin = h => turn(h, direct({ resolution: effect({ progress: { track: 'vit', step: 2 }, enemyReaction: ['foe_0_attack'] }) }));
function story(s) {
  const r = runtimeOf(s);
  return json([r.flags, r.activeEventIds, r.completedEventIds, r.sceneLedger?.receipts ?? [], r.encounter,
    r.inventoryTransferReceipts, s.角色.背包, r.gameOver, r.sceneLedger?.worldFacts ?? []]);
}

test('对话原文、关系与保护标记送模型；同一句话可以不开战，也可开战。ID 无模型文字，开场不吞首拍', async () => {
  const h = harness();
  profileOf(h.save, WANG_ZHE).好感度 = 100;
  profileOf(h.save, WANG_ZHE).境界 = { 名称: mods.realm.levelName(7) };
  const judge = async request => {
    assert.deepEqual(request.input, input);
    const row = request.roster.find(p => p.id === WANG_ZHE);
    assert.equal(row.protected, true);
    assert.equal(row.affinity, 100);
    assert.equal(row.relation, profileOf(h.save, WANG_ZHE).与玩家关系);
    return { ...escalation, escalate: false, opponents: [], allies: [] };
  };
  const stay = await host.openProvokedScene(h.save, input, h.deps(judge));
  assert.equal(stay.opened, false);
  assert.equal(h.writes.length, 0);
  await open(h);
  const a = h.active, c = sceneContractById(a.contractId);
  assert.equal(a.origin, 'player_initiated');
  assert.equal(a.playerLine, input.text);
  assert.deepEqual(a.provoked, { ...escalation, input });
  assert.equal(a.state.playMode, 'turn_menu');
  assert.equal(a.state.beat, 1);
  assert.deepEqual(a.state.cursors, { action: 0, defense: 0 });
  assert.equal(a.state.levels.foe_0, 7);
  assert.equal(c.allowEscape, false);
  assert.equal(c.parties.find(p => p.ref === DUAN_QIANG).role, 'assist');
  assert.equal(host.sceneTurnMenu(h.save).moves.length, 4);
  assert.deepEqual(lintContract(c).errors, []);
  assert.equal(SCENE_CONTRACTS.some(row => row.meta.id === a.contractId), false);
  assert.deepEqual(sceneContractById(a.contractId), c);
  assert.equal(a.contractId, provokedContractId(escalation));
  assert.equal(sceneContractById(a.contractId + '~tail'), undefined);
  assert.equal(sceneContractById(a.contractId.replace(WANG_ZHE,'missing')), undefined);
  assert.equal(sceneContractById(a.contractId.replace('locked','escape')).allowEscape, true);
});

test('逐人重建总表保护名单（含秦桧），混战每个对手独立封顶，临场无名敌只认标记和总表种类', async () => {
  const registry = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/builtins/character-registry.json', import.meta.url)));
  const protectedIds = registry.characters.filter(p => p.mustSurvive).map(p => p.id);
  assert.ok(protectedIds.includes('liuchao.character.qin_hui'));
  const c = sceneContractById(provokedContractId({ opponents: [...protectedIds, DUAN_QIANG], allies: [], allowEscape: false }));
  const cfg = turnMenuConfig().dynamicBattle;
  assert.deepEqual(lintContract(c).errors, []);
  for (const p of c.parties.filter(p => p.side === 'opposed')) {
    const [track] = p.tracks;
    const final = p.ref === DUAN_QIANG ? cfg.finalStates.default : cfg.finalStates.protected;
    assert.equal(track.ending.finalState, final);
    assert.equal(track.scale.at(-1), final);
    if (p.ref !== DUAN_QIANG) assert.ok(cfg.finalStates.nonLethal.includes(final));
  }
  const h = harness();
  const anon = { id: 'lcq.enemy.merfolk', unnamed: true };
  await open(h, { ...escalation, opponents: [anon, WANG_ZHE, anon] });
  assert.equal(sceneContractById(h.active.contractId).enemyActions.length, 3);
  assert.equal(h.active.state.levelFacts.foe_0.source, 'preset');
  await closeWin(h);
  assert.equal(h.active.state.status, 'engaged');
});

test('非战斗态重试失败无写入，不接受不在场、冒名、越权终局、无效证据或畸形 JSON', async () => {
  const h = harness(), before = json(h.save);
  for (const bad of [
    { opponents: [] }, { opponents: [DUAN_QIANG] }, { opponents: ['liuchao.character.qin_hui'] },
    { allies: ['absent'] }, { opponents: ['lcq.enemy.merfolk'] }, { opponents: [{ id: WANG_ZHE, unnamed: true }] },
    { evidence: '明日' }, { evidence: '' }, { loseOutcome: 'ending' }, { allowEscape: 'false' },
    { flags: {} }, { stakes: [] }, { escalate: 'true' },
  ]) {
    let calls = 0;
    const result = await host.openProvokedScene(h.save, input, h.deps(async () => {
      if (++calls === 1) throw Error('offline');
      return { ...escalation, ...bad };
    }));
    assert.deepEqual(result, { ok: false, code: 'judge_failed', input });
    assert.equal(calls, turnMenuConfig().judge.attempts);
  }
  assert.deepEqual(json(h.save), before);
  assert.equal(h.writes.length, 0);
  let tries = 0;
  assert.equal((await host.openProvokedScene(h.save, input, h.deps(async () => ++tries === 1 ? '{' : JSON.stringify(escalation)))).opened, true);
  assert.equal(tries, 2);
});

test('战中异常与不合格裁决均无写入、无掉拍，技术兜底保留原话；不耗拍对话不用旧过滤及固定回复', async () => {
  const h = harness();
  await open(h);
  const before = json(h.save);
  for (const invalid of [null, '{', direct({ target: 'ally_0' }), { ...rolled, difficulty: '12' }, { ...rolled, tier: 'success' },
    direct({ resolution: effect({ progress: { track: 'vit', step: 8 } }) }), direct({ resolution: effect({ cost: { text:'', status: 'missing' } }) }),
    direct({ resolution: effect({ enemyReaction: ['missing'] }) })]) {
    let calls = 0;
    const res = await host.submitJudgedTurn(h.save, input, h.deps(async () => {
      if (++calls === 1) throw Error('offline');
      return invalid;
    }));
    assert.deepEqual(res, { ok: false, code: 'judge_failed', input });
    assert.equal(calls, turnMenuConfig().judge.attempts);
  }
  for (const text of ['   ', 'x'.repeat(turnMenuConfig().judge.maxInputChars + 1)]) {
    const res = await host.submitJudgedTurn(h.save, { ...input, text }, h.deps(async () => direct()));
    assert.equal(res.code, 'invalid_input');
    assert.equal(res.input.text, text);
  }
  assert.deepEqual(h.save, before);
  assert.equal(h.writes.length, 1);
  let tries = 0;
  const r = await host.submitJudgedTurn(h.save, input, h.deps(async req => {
    assert.deepEqual(req.input, input);
    assert.equal(req.parties.find(p => p.ref === WANG_ZHE).protected, true);
    return ++tries === 1 ? '{}' : direct({ feasible: false, consumeBeat: false, target: null });
  }));
  assert.equal(r.ok, true);
  assert.equal(tries, 2);
  assert.deepEqual(h.save.系统.历史.叙事, before.系统.历史.叙事);
  assert.equal(h.active.state.freeTurns.at(-1).effect.text, effect().text);
  assert.deepEqual(h.active.state.cursors, activeScene(before).state.cursors);
  assert.equal(h.active.state.beat, activeScene(before).state.beat);
  assert.equal(runtimeOf(h.save).worldTurn, runtimeOf(before).worldTurn);
  assert.deepEqual(h.active.inputLog, activeScene(before).inputLog);
});

test('读档与同种子回放，敌方按裁决出手。制胜先于反击，decided 断点可独立收束一次', async () => {
  const h = harness();
  runtimeOf(h.save).encounter = { pending: { id:'untouched', phase:'battle' } };
  const initial = story(h.save);
  await open(h);
  const saved = json(h.save);
  applyLoadRepairs(saved);
  assert.deepEqual(activeScene(saved), h.active);
  const other = harness(saved);
  const r = await turn(h, rolled), replay = await turn(other, rolled);
  assert.equal(r.ok, true);
  assert.deepEqual(r.receipt, replay.receipt);
  assert.deepEqual(h.active.state.cursors, { action: 1, defense: 1 });
  assert.equal(h.active.state.beat, 2);
  assert.deepEqual(h.active.state.turn.used, []);
  assert.equal(r.receipt.effect.text, ['great_success','success'].includes(r.receipt.check.tier) ? rolled.success.text : rolled.failure.text);
  const end = await closeWin(h);
  assert.deepEqual(end.receipt.enemy, []);
  assert.equal(h.active, null);
  assert.deepEqual(story(h.save), initial);
  const record = readExt(h.save).history.at(-1);
  assert.equal(record.outcome, 'win');
  assert.equal(record.beats, 2);
  assert.equal(record.state.status, 'closed');
  assert.ok(record.memoryNote.includes(turnMenuConfig().dynamicBattle.finalStates.protected));
  assert.ok(h.save.社交.记忆.短期记忆.at(-1).includes(escalation.stakes));
  assert.notDeepEqual(h.save.元数据.时间, saved.元数据.时间);
  const resume = harness(json(h.writes.at(-2)));
  assert.equal(resume.active.state.status,'decided');
  await host.finishScene(resume.save, resume.deps());
  await host.finishScene(resume.save, resume.deps());
  assert.equal(resume.writes.length, 1);
  assert.deepEqual(resume.save, h.save);
});

test('主动战败单独重伤继续，不推进剧情、不写奖励、不走随机结算，气血耗尽也可恢复', async () => {
  for (const hp of [false, true]) {
    const h = harness();
    await open(h);
    const before = story(h.save);
    if (hp) {
      h.save.角色.属性.气血.当前 = 1;
      h.active.state.forced = { defense: [1] };
    }
    const res = await turn(h, direct({ resolution: hp ? effect({ enemyReaction:['foe_0_attack'] }) :
      effect({ cost:{ text:'失去意识', status:'incapacitated' } }) }));
    assert.equal(res.ok, true);
    assert.equal(h.active, null);
    assert.deepEqual(story(h.save), before);
    assert.equal(readExt(h.save).history.at(-1).outcome, 'lose');
    assert.ok(h.save.角色.属性.气血.当前 >= GAME_NUMBERS.combat.woundRules.hp.afterLossContinueHp);
    const pc = sceneContractById(readExt(h.save).history.at(-1).contractId).parties.find(p => p.player);
    const rows = runtimeOf(h.save).sceneLedger.statusRecords.actors[pc.ref];
    assert.equal(rows.filter(r => r.statusId === turnMenuConfig().dynamicBattle.recoveryStatus).length, 1);
    assert.ok(h.save.社交.记忆.短期记忆.at(-1).includes(escalation.lossText));
  }
});

test('点招 pending 和 choice 随档保留，读菜单不重开、不调模型', async () => {
  const h = harness();
  await open(h);
  const [move] = host.sceneTurnMenu(h.save).moves;
  assert.equal((await host.submitSceneMove(h.save, move.slip, h.deps())).ok,true);
  const saved = json(h.save);
  activeScene(saved).choice = { choiceId: 'saved', label:'保留', confirmText:'确认', endingId:'id' };
  const prior = json(activeScene(saved));
  applyLoadRepairs(saved);
  host.sceneTurnMenu(saved);
  let calls = 0;
  const deps = h.deps(async () => { calls++; return escalation; });
  assert.equal((await host.openProvokedScene(saved, input, deps)).code,'scene_changed');
  assert.equal((await host.submitJudgedTurn(saved, input, deps)).code,'scene_changed');
  assert.equal(calls, 0);
  assert.deepEqual(activeScene(saved), prior);
  await host.confirmSceneAction(h.save, h.deps());
  assert.equal((h.active?.state ?? readExt(h.save).history.at(-1).state).cursors.action,1);
});

test('新增生产路径无正则、数值字面量、旧识别与改判入口；原话只做空长和原文证据检查', () => {
  for (const file of ['contracts/provokedContract','freeTurn','host/combatJudge','host/provokedClose','host/controller']) {
    let text = readFileSync(new URL(`../src/modules/sceneModule/${file}.ts`, import.meta.url),'utf8');
    if (file === 'host/controller') text = text.slice(text.indexOf('export type JudgeDeps'), text.indexOf('export function sceneCandidate'));
    assert.ok(text.length > 500);
    const tree = ts.createSourceFile(file+'.ts',text,ts.ScriptTarget.Latest,true);
    function inspect(n) {
      assert.ok(!ts.isRegularExpressionLiteral(n) && !ts.isNumericLiteral(n), file + ' ' + n.kind);
      if (ts.isIdentifier(n)) assert.ok(!['RegExp','classifyByRules','passThrough','applyLocks','validateProposal','logInput','recognizeAction','moveSlip','match','replace','search'].includes(n.text),n.text);
      ts.forEachChild(n, inspect);
    }
    inspect(tree);
    assert.doesNotMatch(text, /input\.text\.(?!includes\(evidence\)|length)/);
  }
});

test('等级表退场事实提供给裁判，不能二次移除已在场且被裁判指定的对手', async () => {
  const h = harness(makeSave({ present: [NING_YU], chapter: 110 }));
  let actor;
  const result = await host.openProvokedScene(h.save, input, h.deps(async request => {
    actor = request.roster.find(p => p.id === NING_YU);
    return { ...escalation, opponents: [NING_YU] };
  }));
  assert.equal(actor.available, false);
  assert.equal(result.opened, true);
  assert.equal(h.active.state.levelFacts.foe_0.available, false);
  assert.deepEqual(host.sceneTurnMenu(h.save).moves[0].targets, ['foe_0']);
  await closeWin(h);
  assert.equal(h.active, null);
});

test('动作与对话同路，裁判只指定分支，实际成败随骰面；骰位与是否耗拍独立', async () => {
  for (const face of [1, 20]) {
    const h = harness();
    await open(h);
    h.active.state.forced = { action: [face] };
    const action = { mode:'action', text:'  如果不想打怎么办？\n' };
    const value = { ...rolled, difficulty: 18, consumeBeat: false, success: effect({progress:{track:'vit',step:1}}), failure:effect({text:'没成功。'}) };
    const r = await host.submitJudgedTurn(h.save, action, h.deps(async request => {
      assert.deepEqual(request.input,action);
      assert.ok(!JSON.stringify(request).includes(escalation.stakes));
      return value;
    }));
    assert.equal(r.ok,true);
    assert.equal(r.receipt.check.face,face);
    assert.deepEqual(h.active.state.cursors,{ action:1,defense:0 });
    assert.equal(h.active.state.beat,1);
    assert.equal(h.active.state.tracks.foe_0.vit,face===20 ? 1 : 0);
  }
});

test('等待裁判期间回合改变时，旧回复不能覆盖新档', async () => {
  const h = harness();
  await open(h);
  const result = await host.submitJudgedTurn(h.save, input, h.deps(async () => {
    h.active.state.beat++;
    return direct();
  }));
  assert.equal(result.code,'scene_changed');
  assert.equal(h.writes.length,1);
  assert.equal(h.active.state.beat,2);
});

test('通用入口在回合制战中同样绕开旧识别，不允许缺失适配器或错误回包时降级', async () => {
  const h = harness();
  await open(h);
  let oldCalls = 0;
  const legacy = async () => { oldCalls++; throw Error('unexpected'); };
  const deps = { ...h.deps(), askIntent: legacy, askNarrative: legacy };
  await assert.rejects(host.submitSceneInput(h.save, input.text, deps), { message:'scene_judge_required', text:input.text });
  const submit = judge => host.submitSceneInput(h.save, input.text, { ...deps, turnJudge:{ mode: input.mode, judge, isCurrentSave: deps.isCurrentSave } });
  await assert.rejects(submit(async () => null), { code:'judge_failed', input });
  assert.equal(h.writes.length,1);
  assert.equal(await submit(async () => direct({ consumeBeat:false })),true);
  assert.deepEqual(h.active.state.freeTurns.at(-1).input,input);
  assert.equal(oldCalls,0);
});

test('主动战结局只读配置，配置校验仍拒绝游戏结束', async () => {
  const h = harness();
  const cfg = turnMenuConfig().dynamicBattle;
  assert.throws(() => mods.numbers.applyGameNumbers({ combat: { turnMenu: { dynamicBattle: { loseOutcome: 'ending' } } } }),
    /dynamicBattle\.loseOutcome/);
  assert.equal(cfg.loseOutcome, 'continue');
  await open(h);
  assert.equal(sceneContractById(h.active.contractId).defeat.outcome.type, cfg.loseOutcome);
  for (const path of ['host/combatJudge', 'contracts/provokedContract']) {
    const source = readFileSync(new URL(`../src/modules/sceneModule/${path}.ts`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /['"`]continue['"`]/);
  }
});

const costTurn = (h, status, consumeBeat = true) =>
  turn(h, direct({ consumeBeat, resolution: effect({ cost: { status, text: '裁判代价' } }) }));
const playerRows = save => Object.values(runtimeOf(save).sceneLedger.statusRecords.actors).flat().filter(row => row.player);
const playerId = sceneContractById(provokedContractId(escalation)).parties.find(p => p.player).ref;

test('本场倒地只恢复为一条重伤，判负断点读档收束一致，下场能继续出手', async () => {
  for (const id of ['dying', 'unconscious', 'incapacitated']) {
    const h = harness();
    await open(h);
    const result = await costTurn(h, id);
    assert.equal(result.receipt.outcome.kind, 'lose');
    const checkpoint = json(h.writes.at(-2));
    const down = playerRows(checkpoint).find(row => row.statusId === id);
    assert.ok(down);
    const resumed = harness(checkpoint);
    await host.finishScene(resumed.save, resumed.deps());
    assert.deepEqual(resumed.save, h.save);
    assert.equal(playerRows(h.save).some(row => row.effects.some(e => e.kind === 'downed')), false);
    assert.equal(playerRows(h.save).filter(row => row.statusId === turnMenuConfig().dynamicBattle.recoveryStatus).length, 1);
    assert.equal(h.save.角色.效果.some(e => e.状态名称 === down.label), false);
    await open(h);
    assert.equal((await turn(h, direct())).ok, true);
    assert.equal(h.active.state.status, 'engaged');
  }
});

test('战前带入的状态保留来源和期限，同名刷新不冒充本场新增', async () => {
  for (const priorId of ['unconscious', 'dying', 'poison.ice_gu']) {
    const h = harness();
    const { record } = mods.actorStatus.applyActorStatus(h.save, playerId, priorId, { sourceId: 'prior', minutes: 720 });
    await open(h);
    await costTurn(h, priorId);
    if (h.active) await costTurn(h, 'dying');
    assert.equal(h.active, null);
    const rows = playerRows(h.save).filter(row => row.statusId === priorId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].sourceScene, record.sourceScene);
    assert.equal(rows[0].expiresAt, record.expiresAt);
  }
});

test('跨 ID 刷新以实际末级为准，断点及读档收束均保留战前来源和原期限', async () => {
  for (const [prior, cost] of [['dying','poisoned'], ['unconscious','wound.soul'], ['unconscious','drunk']]) {
    const h = harness();
    const { record } = mods.actorStatus.applyActorStatus(h.save, playerId, prior, { sourceId: 'prior', minutes: 333 });
    await open(h);
    const { receipt } = await costTurn(h, cost);
    assert.equal(receipt.outcome.kind, 'lose');
    assert.ok(receipt.statusEvents.some(e => e.op === 'refresh' && e.status === prior));
    const resumed = harness(json(h.writes.at(-2)));
    assert.equal(resumed.active.state.status, 'decided');
    assert.equal(resumed.active.state.statuses.pc.find(s => s.id === prior).originScene, record.sourceScene);
    const check = save => {
      const rows = playerRows(save).filter(r => r.statusId === prior);
      assert.equal(rows.length, 1);
      for (const key of ['sourceScene','appliedAt','expiresAt']) assert.equal(rows[0][key], record[key]);
      assert.ok(save.角色.效果.some(e => e.来源 === record.sourceScene && e.状态名称 === record.label));
    };
    check(resumed.save);
    await host.finishScene(resumed.save, resumed.deps());
    check(resumed.save);
    assert.deepEqual(resumed.save, h.save);
  }
});

test('战前低阶状态真正升级倒地时不继承旧来源，重伤继续后无本场倒地残留', async () => {
  const h = harness();
  mods.actorStatus.applyActorStatus(h.save, playerId, 'poisoned', { sourceId: 'prior' });
  await open(h);
  const { receipt } = await costTurn(h, 'poisoned');
  assert.ok(receipt.statusEvents.some(e => e.op === 'upgrade' && e.status === 'dying'));
  assert.equal(activeScene(h.writes.at(-2)).state.statuses.pc.find(s => s.id === 'dying').originScene, undefined);
  assert.equal(h.active, null);
  assert.equal(playerRows(h.save).some(r => r.statusId === 'dying'), false);
  assert.ok(playerRows(h.save).some(r => r.statusId === turnMenuConfig().dynamicBattle.recoveryStatus));
});

const leopard = await load('../src/modules/scenarioMods/whiteTailLeopard.ts');
const buff = leopard.leopardConfig().buff;
function checkBuff(save, expected) {
  const state = activeScene(save)?.state ?? readExt(save).history.at(-1).state;
  assert.equal(state.statuses.pc.some(s => s.id === buff.statusId), expected);
  assert.equal(playerRows(save).some(row => row.statusId === buff.statusId), expected);
  assert.equal(save.角色.效果.some(e => e.状态名称 === buff.name), expected);
  assert.equal(runtimeOf(save).whiteTailLeopard.buffUntilTurn !== undefined, expected);
}

test('裁判给限时增益只挂状态及配置时钟，同名刷新不续期，不补遇见、回血', async () => {
  const h = harness();
  await open(h);
  const start = runtimeOf(h.save).worldTurn;
  h.save.角色.属性.气血.当前 = 10;
  await costTurn(h, buff.statusId, false);
  checkBuff(h.save, true);
  assert.equal(h.save.角色.属性.气血.当前, 10);
  assert.deepEqual(runtimeOf(h.save).whiteTailLeopard.sightings, []);
  assert.equal(runtimeOf(h.save).worldTurn, start);
  assert.equal(runtimeOf(h.save).whiteTailLeopard.buffUntilTurn, start + buff.durationTurns);
  await turn(h, direct());
  await costTurn(h, buff.statusId);
  assert.equal(runtimeOf(h.save).whiteTailLeopard.buffUntilTurn, start + buff.durationTurns);
  for (let i = 2; i < buff.durationTurns; i++) await turn(h, direct());
  checkBuff(h.save, false);
});

test('已有增益在连续自由输入、交替点招、到期当拍收束时同步摘除，免拍不走钟', async () => {
  for (const path of ['free', 'move', 'close']) {
    const h = harness();
    h.save.角色.位置.locationId = 'lcq.location.giant_vine';
    const r = runtimeOf(h.save);
    r.worldTurn = 7;
    leopard.tickWhiteTailLeopard(h.save, { ...leopard.leopardConfig(), chance: 1 });
    assert.equal(r.whiteTailLeopard.sightings.length, 1);
    r.worldTurn = r.whiteTailLeopard.buffUntilTurn - 2;
    await open(h);
    checkBuff(h.save, true);
    if (path === 'move') {
      const guard = host.sceneTurnMenu(h.save).moves.find(move => move.label === '防御');
      assert.equal((await host.submitSceneMove(h.save, guard.slip, h.deps())).ok, true);
      await host.confirmSceneAction(h.save, h.deps());
    } else await turn(h, direct());
    await turn(h, direct({ consumeBeat: false }));
    assert.equal(runtimeOf(h.save).worldTurn, r.worldTurn + 1);
    checkBuff(h.save, true);
    if (path === 'close') {
      await closeWin(h);
      assert.equal(h.active, null);
      checkBuff(h.writes.at(-2), false);
    } else await turn(h, direct());
    assert.equal(runtimeOf(h.save).worldTurn, r.worldTurn + 2);
    checkBuff(h.save, false);
  }
});

test('升级和不升级均先核对回合与在场名单，过期零副作用', async () => {
  for (const escalate of [true, false]) {
    for (const change of [r => r.worldTurn++, r => { r.events.find(e => e.id === 'lcq.event.s01_02').relatedCharacterIds = []; }]) {
      const h = harness();
      let backups = 0;
      const result = await host.openProvokedScene(h.save, input, {
        ...h.deps(async () => { change(runtimeOf(h.save)); return { ...escalation, escalate }; }),
        beforeCombat: async () => { backups++; },
      });
      assert.deepEqual(result, { ok: false, code: 'scene_changed', input });
      assert.equal(backups, 0);
      assert.equal(h.writes.length, 0);
    }
  }
});

test('战前存档回调等待期间场景变化，回调返回后不再开战或持久化', async () => {
  const h = harness();
  let backups = 0;
  const result = await host.openProvokedScene(h.save, input, {
    ...h.deps(async () => escalation),
    beforeCombat: async save => { backups++; await Promise.resolve(); runtimeOf(save).worldTurn++; },
  });
  assert.equal(backups, 1);
  assert.deepEqual(result, { ok: false, code: 'scene_changed', input });
  assert.equal(h.writes.length, 0);
});

const changed = { ok: false, code: 'scene_changed', input };
test('战中两份裁决乱序返回，先发请求不能覆盖后发请求已落档的拍数、骰位和伤势', async () => {
  const h = harness();
  await open(h);
  let resolveOld;
  const old = host.submitJudgedTurn(h.save, input, h.deps(() => new Promise(resolve => { resolveOld = resolve; })));
  const cost = effect({ cost: { text: '受伤', status: 'wound.soul' } });
  const fresh = await host.submitJudgedTurn(h.save, { ...input, text: '再试' },
    h.deps(async () => ({ ...rolled, success: cost, failure: cost })));
  assert.equal(fresh.ok, true);
  const saved = h.save;
  assert.equal(h.active.state.cursors.action, 1);
  assert.equal(h.active.state.beat, 2);
  assert.ok(playerRows(saved).some(r => r.statusId === 'wound.soul'));
  resolveOld(direct());
  assert.deepEqual(await old, changed);
  assert.equal(h.save, saved);
  assert.equal(h.writes.length, 2);
});

test('开战裁决乱序，后发不升级即使未写档也使前一份开战请求失效', async () => {
  const h = harness();
  let resolveOld, backups = 0;
  const old = host.openProvokedScene(h.save, input, {
    ...h.deps(() => new Promise(resolve => { resolveOld = resolve; })),
    beforeCombat: async () => { backups++; },
  });
  const fresh = await host.openProvokedScene(h.save, input, h.deps(async () => ({ ...escalation, escalate: false })));
  assert.equal(fresh.opened, false);
  resolveOld(escalation);
  assert.deepEqual(await old, changed);
  assert.equal(backups, 0);
  assert.equal(h.writes.length, 0);
});

test('等裁判时重载内容相同的存档，开战、不升级和战中输入全部失效', async () => {
  for (const answer of [escalation, { ...escalation, escalate: false }, direct()]) {
    const h = harness();
    const fighting = !('escalate' in answer);
    if (fighting) await open(h);
    const submit = fighting ? host.submitJudgedTurn : host.openProvokedScene;
    let backups = 0;
    const result = await submit(h.save, input, {
      ...h.deps(async () => { await Promise.resolve(); h.reload(); return answer; }),
      beforeCombat: async () => { backups++; },
    });
    assert.deepEqual(result, changed);
    assert.equal(backups, 0);
    assert.equal(h.writes.length, fighting ? 1 : 0);
  }
});

test('战前回调期间切档不再开战，判负断点发布后切档也不再收束写回', async () => {
  const h = harness();
  let backups = 0;
  const result = await host.openProvokedScene(h.save, input, {
    ...h.deps(async () => escalation),
    beforeCombat: async () => { backups++; await Promise.resolve(); h.reload(); },
  });
  assert.deepEqual(result, changed);
  assert.equal(backups, 1);
  assert.equal(h.writes.length, 0);
  await open(h);
  const deps = h.deps(async () => direct({ resolution: effect({ cost: { status: 'dying', text: '倒地' } }) }));
  const end = await host.submitJudgedTurn(h.save, input, {
    ...deps, persist: async next => { await deps.persist(next); h.reload(); },
  });
  assert.deepEqual(end, changed);
  assert.equal(h.writes.length, 2);
  assert.equal(h.active.state.status, 'decided');
});

test('缺少宿主验版或传入旧对象，两个入口均在调用裁判前拒绝，通用入口也不能绕过', async () => {
  const h = harness();
  let calls = 0;
  const judge = async () => { calls++; return escalation; };
  const { persist } = h.deps();
  for (const submit of [host.openProvokedScene, host.submitJudgedTurn]) {
    const old = h.save;
    h.reload();
    assert.deepEqual(await submit(old, input, h.deps(judge)), changed);
    assert.deepEqual(await submit(h.save, input, { judge, persist }), changed);
    if (!h.active) await open(h);
  }
  await assert.rejects(host.submitSceneInput(h.save, input.text, {
    persist, turnJudge: { mode: input.mode, judge },
  }), { code: 'scene_changed', input });
  assert.equal(calls, 0);
  assert.equal(h.writes.length, 1);
});
