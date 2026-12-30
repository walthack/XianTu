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
  return {
    get save() { return save; },
    get active() { return activeScene(save); },
    writes,
    deps: judge => ({ judge, persist: async next => { save = json(next); writes.push(save); } }),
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
  const submit = judge => host.submitSceneInput(h.save, input.text, { ...deps, turnJudge:{ mode: input.mode, judge } });
  await assert.rejects(submit(async () => null), { code:'judge_failed', input });
  assert.equal(h.writes.length,1);
  assert.equal(await submit(async () => direct({ consumeBeat:false })),true);
  assert.deepEqual(h.active.state.freeTurns.at(-1).input,input);
  assert.equal(oldCalls,0);
});
