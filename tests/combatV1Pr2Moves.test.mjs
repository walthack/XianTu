// PR2 只拿未注册模板和抽象合同做回合制测试；宿主测试复用真机档的 V3 结构。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadTs} from './loadTs.mjs';
import {mod, makeContract, CTX} from './sceneModuleFixture.mjs';
import {readSaveFixture} from './advanceToScene.mjs';

globalThis.location = {search:'?sceneModule=on',hostname:'localhost'};
const moduleOf = name => loadTs('../src/modules/sceneModule/' + name + '.ts');
const {turnMenuConfig, applyGameNumbers, GAME_NUMBERS} = await moduleOf('numbers');
const {validateAgainstRegistry} = await moduleOf('numbersRegistry');
const {moveLoadoutOf, syncSceneMoves} = await moduleOf('host/moveLoadout');
const {snapshotLevels} = await moduleOf('host/factors');
const {sceneTurnMenu, submitSceneInput, sceneCandidate, submitSceneMove, confirmSceneAction} = await moduleOf('host/controller');
const {activeScene} = await moduleOf('host/ext');
const {SCENE_CONTRACTS, registerSceneContracts, sceneContractById} = await moduleOf('contracts/registry');
const cfg = turnMenuConfig();
const template = JSON.parse(readFileSync(new URL('../src/modules/sceneModule/contracts/provoked/' + cfg.dynamicBattle.template + '.template.json', import.meta.url)));
const fixture = () => readSaveFixture('./fixtures/playtest-08e0/f06-mid-beat18.json');
function duel() {
  const [c] = registerSceneContracts([template]);
  c.parties.find(p => p.side === 'opposed').ref = 'liuchao.character.wu_er_lang';
  return c;
}
function actor() {
  return {
    技能: {装备栏:['乙','甲'], 掌握技能:[{技能名称:'甲',熟练度:50},{技能名称:'乙',熟练度:230}]},
    功法: {当前功法ID:'book', 功法进度:{book:{已解锁技能:['初式','末式'],熟练度:180}}},
    背包: {物品:{book:{名称:'功法',已解锁技能:['旧镜像'],修炼进度:20}}},
  };
}
function tune(t, patch) {
  const before = structuredClone(cfg);
  t.after(() => applyGameNumbers({combat:{turnMenu:before}}));
  applyGameNumbers({combat:{turnMenu:patch}});
}
function plan(c,state,id) {
  const checked = mod.validateMove(c,state,mod.moveSlip(c,state,id),CTX);
  assert.ok(checked.plan,checked.code);
  return checked.plan;
}

test('动态战仅提供模板，填入总表 ID 后通过合同体检并取实时等级，未注册或锁死等级',async()=>{
  const c = duel(), foe = c.parties.find(p=>p.side==='opposed');
  assert.equal(sceneContractById(c.meta.id),undefined);
  assert.equal(c.meta.playMode,cfg.dynamicBattle.playMode);
  assert.equal(foe.fixedLevel,undefined);
  assert.equal(foe.tracks[0].id,cfg.dynamicBattle.trackId);
  assert.equal(foe.tracks[0].ending.finalState,cfg.dynamicBattle.finalStates.default);
  assert.deepEqual(cfg.dynamicBattle.finalStates.nonLethal,['击退','制伏']);
  assert.ok(cfg.dynamicBattle.finalStates.nonLethal.includes(cfg.dynamicBattle.finalStates.protected));
  assert.deepEqual(mod.lintContract(c).errors,[]);
  const {state} = mod.beginScene(c);
  snapshotLevels(await fixture(),c,state);
  assert.ok(Number.isFinite(state.levels.pc) && Number.isFinite(state.levels.foe));
});

test('无功法无装备自动补满四格，防御与调息可结算，胜负先于敌方反击',()=>{
  const c = duel(), {state} = mod.beginScene(c,{seed:81,forced:{action:[20]}});
  const menu = mod.turnMenuView(c,state,CTX);
  assert.deepEqual(menu.moves.map(m=>m.label),['普攻','重击','防御','调息']);
  assert.ok(menu.moves.every(m=>m.usable));
  const play = id => mod.confirmAction(c,state,plan(c,state,id),CTX);
  assert.deepEqual(play('guard').result.tagsCreated,['guarded']);
  assert.ok(play('recover').result.healed);
  const win = play('heavy_attack');
  assert.equal(win.state.outcome.kind,'win');
  assert.deepEqual(win.result.enemy,[]);
  assert.equal(mod.turnMenuView(c,win.state,CTX),undefined);
  assert.deepEqual(state.turn.used,[]);
});

test('V3 装备栏与当前功法按进度读取，战前装配、锁定、读档、解除锁定，剧情目标占第四格',t=>{
  const save = {角色:actor()}, c = duel(), loadout = moveLoadoutOf(save);
  const state = JSON.parse(JSON.stringify(mod.beginScene(c,{loadout}).state));
  assert.deepEqual(state.turn.moves.map(m=>m.label),['乙','甲','普攻','末式']);
  assert.equal(state.turn.moves[3].techniqueRef,'book');
  assert.equal(state.turn.moves[3].proficiency,180);
  save.角色.技能.装备栏 = ['甲'];
  assert.equal(syncSceneMoves(save,c,state),false);
  assert.equal(state.turn.moves[0].skillRef,'乙');
  tune(t,{lockMovesInCombat:false});
  assert.equal(syncSceneMoves(save,c,state),true);
  assert.equal(state.turn.moves[0].skillRef,'甲');
  c.goals = [...mod.DEFAULT_COMBAT_GOALS,{id:'rescue',type:'support',baseDifficulty:9,label:'护人',availability:{fromBeat:2}}];
  c.turnMenu = {sceneSpecial:{goal:'rescue'}};
  const special = mod.beginScene(c,{loadout}).state;
  const move = mod.turnMenuView(c,special,CTX).moves[3];
  assert.equal(move.label,'护人');
  assert.equal(move.isSceneSpecial,true);
  assert.equal(move.why,'goal_unavailable');
  special.beat++;
  assert.equal(plan(c,special,move.id).goal,'rescue');
  assert.equal(mod.assembleMoves(c)[3].goal,'rescue');
});

test('装备技能与第四格功法招重复时原位补齐四招，场合招占位时保留装备技能',()=>{
  const 角色 = actor(), c = duel();
  角色.技能.装备栏 = ['乙','末式','甲'];
  角色.技能.掌握技能.push({技能名称:'末式',熟练度:50});
  const loadout = moveLoadoutOf({角色});
  const moves = mod.assembleMoves(c,loadout);
  assert.deepEqual(moves.map(m=>m.label),['乙','普攻','甲','末式']);
  assert.equal(moves[3].id,'technique:book');
  assert.equal(moves[3].proficiency,180);

  c.goals = [...mod.DEFAULT_COMBAT_GOALS,{id:'rescue',type:'support',baseDifficulty:9,label:'护人'}];
  c.turnMenu = {sceneSpecial:{goal:'rescue'}};
  assert.deepEqual(mod.assembleMoves(c,loadout).map(m=>m.id),['skill:乙','skill:末式','skill:甲','special:rescue']);
});

test('菜单与验单共用目标和档位，不能绕过四格、改出力、改群攻或点名同伴',()=>{
  const c = duel(), {state} = mod.beginScene(c);
  const slip = mod.moveSlip(c,state,'basic_attack');
  const reject = patch => mod.validateMove(c,state,{...slip,...patch},CTX).code;
  for (const patch of [{move:undefined},{move:'missing'},{goal:'guard'},{magnitude:3}]) assert.equal(reject(patch),'bad_move');
  for (const patch of [{targets:[]},{targets:['pc']},{scope:'all'},{scope:'group'}]) assert.equal(reject(patch),'bad_target');
  assert.equal(mod.validateMove(c,state,mod.moveSlip(c,state,'guard',['foe']),CTX).code,'bad_target');
  assert.equal(mod.moveSlip(c,state,'missing'),undefined);
});

test('意图只读，按当前拍的出手计划、在场与终态变化，关闭不出数据',t=>{
  const c = duel();
  Object.assign(c.enemyActions[0],{intent:'heavy',schedule:{onBeats:[1]}});
  const {state} = mod.beginScene(c), before = structuredClone(state);
  assert.deepEqual(mod.turnMenuView(c,state,CTX).intents,[{party:'foe',tendency:'heavy',label:'蓄力重击'}]);
  assert.deepEqual(state,before);
  state.beat++;
  assert.equal(mod.enemyIntents(c,state)[0].tendency,'guard');
  state.tracks.foe.vit = 2;
  assert.deepEqual(mod.enemyIntents(c,state),[]);
  tune(t,{showEnemyIntent:false});
  assert.deepEqual(mod.enemyIntents(c,before),[]);
});

test('同伴只给被动加值，轮转也不会挨打，只有合同点名的终结技可以出手',t=>{
  const c = makeContract(), ally = c.parties.find(p=>p.id==='ally');
  c.meta.playMode = 'turn_menu';
  ally.ref = 'liuchao.character.wu_er_lang';
  const {state} = mod.beginScene(c,{seed:75,forced:{action:[20,20],defense:[20,20,20,20]}});
  const menu = mod.turnMenuView(c,state,CTX);
  assert.deepEqual(Object.keys(menu.companions[0]).sort(),['buffs','party','ref']);
  assert.ok(mod.assistModifier(c,state,CTX,'action')>0);
  assert.deepEqual(mod.resolveAssistSkills(c,state,CTX),[]);
  const hit = mod.confirmAction(c,state,plan(c,state,'basic_attack'),CTX);
  const next = mod.confirmAction(c,hit.state,plan(c,hit.state,'guard'),CTX);
  assert.deepEqual(next.result.enemy.map(r=>r.target),['pc','pc']);
  const skill = mod.assistConfig().byActor[ally.ref].skills[0], saved = structuredClone(skill);
  t.after(()=>Object.assign(skill,saved));
  Object.assign(skill,{effect:'trackShift',values:[1,1,1]});
  assert.deepEqual(mod.resolveAssistSkills(c,state,CTX),[]);
  c.assist = {finishers:[skill.id]};
  assert.equal(mod.resolveAssistSkills(c,state,CTX)[0].applied,true);
  assert.equal(state.tracks.foe_a.vit,1);
});

test('数值与合同体检拒收无效引用',()=>{
  for (const edit of [
    m=>{m.dynamicBattle.finalStates.protected='倒下';},
    m=>{m.enemyIntent.acting='unknown';},
    m=>{m.techniqueMove.slot=m.slots+1;},
    m=>{m.equipMove.profile='missing';},
    m=>{m.fallbackMoves[0].goalType='missing';},
  ]) {
    const tree = structuredClone(GAME_NUMBERS);
    edit(tree.combat.turnMenu);
    assert.ok(validateAgainstRegistry(tree,'cold').length);
  }
  const c = duel();
  c.turnMenu = {sceneSpecial:{goal:'none'},goals:{push:'guard'}};
  c.enemyActions[0].intent='none';
  const errors = mod.lintContract(c).errors.join('\n');
  assert.match(errors,/sceneSpecial/);
  assert.match(errors,/goals.push/);
  assert.match(errors,/intent/);
});

async function battle(t) {
  const save = await fixture(), c = duel();
  // 只在本测试进程里临时注册模板副本，保留 V3 真实宿主上下文，不触发主动战入口。
  SCENE_CONTRACTS.push(c);
  t.after(()=>SCENE_CONTRACTS.splice(SCENE_CONTRACTS.indexOf(c),1));
  const {技能,功法} = actor();
  Object.assign(save.角色,{技能,功法});
  save.角色.属性.灵气 = {当前:85,上限:100};
  const a = activeScene(save);
  a.contractId = c.meta.id;
  a.state = mod.beginScene(c,{seed:9281,loadout:moveLoadoutOf(save)}).state;
  snapshotLevels(save,c,a.state);
  return {save,c};
}
function harness(source) {
  const h = {save:structuredClone(source),writes:0,narrations:0};
  h.deps = {
    persist:async next=>{h.writes++; h.save=structuredClone(next);},
    askIntent:async()=>assert.fail('结构化点招不经过识别层'),
    askNarrative:async()=>{h.narrations++;return '你站稳脚步，注视着对手。';},
  };
  return h;
}

test('宿主实走提交与确认，热改档位、熟练与真气只算一次，同种子读档重放一致，连点与旧拍不重复结算',async t=>{
  tune(t,{profiles:{technique:{magnitude:1,difficultyShift:2,qiCostRatio:0.15,usesPerBattle:1}},proficiency:{step:100,perStep:2,cap:3}});
  const {save,c} = await battle(t);
  const run = async()=>{
    const h = harness(save), start = activeScene(h.save).state;
    const slip = mod.moveSlip(c,start,'skill:乙');
    h.save.角色.技能.装备栏 = ['甲']; // 已开战，锁定
    assert.deepEqual(await submitSceneMove(h.save,slip,h.deps),{ok:true});
    const preview = activeScene(h.save).pending.preview;
    assert.equal(preview.modifierParts.proficiency,3);
    assert.equal(preview.difficultyParts.move,2);
    assert.equal(preview.plan.magnitude,1);
    assert.equal(h.save.角色.属性.灵气.当前,85);
    assert.deepEqual(await submitSceneMove(h.save,slip,h.deps),{ok:true});
    assert.equal(h.writes,1,'重复提交相同预览不写第二次');
    const checkpoint = JSON.parse(JSON.stringify(h.save));
    const stale = structuredClone(checkpoint);
    activeScene(stale).pending.cursor++;
    await assert.rejects(confirmSceneAction(stale,h.deps),/stale_scene_preview/);
    await Promise.all([confirmSceneAction(checkpoint,h.deps),confirmSceneAction(checkpoint,h.deps)]);
    await confirmSceneAction(checkpoint,h.deps);
    const a = activeScene(h.save);
    assert.equal(h.narrations,1);
    assert.equal(h.writes,3);
    assert.equal(a.state.beat,start.beat+1);
    assert.equal(a.state.cursors.action,start.cursors.action+1);
    assert.equal(h.save.角色.属性.灵气.当前,70);
    assert.deepEqual(a.state.turn.used,[slip.move]);
    assert.deepEqual(a.state.turn.qiDue,[]);
    assert.equal((await submitSceneMove(h.save,slip,h.deps)).code,'stale_beat');
    assert.equal((await submitSceneMove(h.save,mod.moveSlip(c,a.state,slip.move),h.deps)).code,'bad_move');
    assert.equal(mod.turnMenuView(c,a.state,CTX).moves[0].usesLeft,0);
    assert.equal(h.writes,3);
    return {state:a.state,result:a.last.result};
  };
  assert.deepEqual(await run(),await run());
});

test('合同兼容升版后重交同一张 MoveSlip 只写回一次对齐结果，不重复记招或结算',async t=>{
  const {save,c} = await battle(t), h = harness(save);
  const slip = mod.moveSlip(c,activeScene(h.save).state,'skill:乙');
  assert.ok((await submitSceneMove(h.save,slip,h.deps)).ok);
  const old = activeScene(h.save), pending = structuredClone(old.pending);
  old.pending.preview = {stale:true};
  c.meta = {...c.meta,version:c.meta.version+1,compatibleStateVersions:[c.meta.version]};

  assert.ok((await submitSceneMove(h.save,slip,h.deps)).ok);
  assert.equal(h.writes,2);
  const aligned = activeScene(h.save);
  assert.deepEqual(aligned.state,{...old.state,contractVersion:c.meta.version});
  assert.deepEqual(aligned.pending,pending);
  assert.match(aligned.notice,/再确认一次/);
  assert.deepEqual(aligned.inputLog,old.inputLog);
  assert.equal(h.narrations,0);
  assert.ok((await submitSceneMove(h.save,slip,h.deps)).ok);
  assert.equal(h.writes,2,'同版本重复提交仍不写档');
});

test('解除锁定后，预览到确认之间换装会撤销旧预览，不吞拍、不扣真气',async t=>{
  tune(t,{lockMovesInCombat:false});
  const {save,c} = await battle(t), h = harness(save);
  const state = activeScene(h.save).state;
  assert.ok((await submitSceneMove(h.save,mod.moveSlip(c,state,'skill:乙'),h.deps)).ok);
  h.save.角色.技能.装备栏 = ['甲'];
  assert.equal(sceneTurnMenu(h.save).moves[0].skillRef,'甲');
  assert.equal(activeScene(h.save).state.turn.moves[0].skillRef,'乙','读菜单不写档');
  await confirmSceneAction(h.save,h.deps);
  const a = activeScene(h.save);
  assert.equal(a.pending,null);
  assert.equal(a.state.turn.moves[0].label,'甲');
  assert.deepEqual(a.state.cursors,state.cursors);
  assert.equal(h.narrations,0);
  assert.equal(h.save.角色.属性.灵气.当前,85);
});

test('宿主开场从战前档装配，进场动作不自动消耗首拍，切回存档无需重新识别',async t=>{
  const h = harness(await fixture());
  h.save.系统.扩展.场面模块.active = null;
  const {技能,功法} = actor();
  Object.assign(h.save.角色,{技能,功法});
  const {contract,selection} = sceneCandidate(h.save);
  const c = duel();
  c.meta.hook = structuredClone(contract.meta.hook);
  SCENE_CONTRACTS.unshift(c);
  t.after(()=>SCENE_CONTRACTS.splice(SCENE_CONTRACTS.indexOf(c),1));
  assert.equal(await submitSceneInput(h.save,selection.actionText,h.deps,selection),true);
  const a = activeScene(h.save);
  assert.equal(a.contractId,c.meta.id);
  assert.equal(a.pending,null);
  assert.deepEqual(a.state.turn.moves.map(m=>m.label),['乙','甲','普攻','末式']);
  assert.equal(a.state.cursors.action,0);
  assert.equal(h.writes,1);
});

test('空装备格、未掌握技能按原位补，第四个装备不能挤占功法格',()=>{
  const role = actor();
  role.技能.装备栏 = ['','甲','未知','乙'];
  const moves = mod.assembleMoves(duel(),moveLoadoutOf({角色:role}));
  assert.deepEqual(moves.map(m=>m.label),['普攻','甲','重击','末式']);
});

test('首次写档失败可以重试，骰位落档后中断不能重放同一张确认卡',async t=>{
  const {save,c} = await battle(t), h = harness(save);
  assert.ok((await submitSceneMove(h.save,mod.moveSlip(c,activeScene(h.save).state,'skill:甲'),h.deps)).ok);
  const card = h.save;
  await assert.rejects(confirmSceneAction(card,{persist:async()=>{throw Error('disk');}}),/disk/);
  await assert.rejects(confirmSceneAction(card,{...h.deps,aborted:()=>true}),/scene_host_aborted/);
  assert.equal(activeScene(h.save).state.cursors.action,1);
  await assert.rejects(confirmSceneAction(card,h.deps),/scene_host_aborted/);
  assert.equal(h.writes,2);
});

test('群攻只选在场、可推进、未倒下的对手，预览和验单一致',t=>{
  tune(t,{equipMove:{target:'group'}});
  const c = makeContract();
  c.meta.playMode = 'turn_menu';
  const {state} = mod.beginScene(c,{loadout:moveLoadoutOf({角色:actor()})});
  assert.deepEqual(plan(c,state,'skill:乙').targets,['foe_a','foe_b']);
  state.hpDowned = {foe_a:true};
  assert.deepEqual(mod.turnMenuView(c,state,CTX).moves[0].targets,['foe_b']);
  assert.deepEqual(plan(c,state,'skill:乙').targets,['foe_b']);
  state.present.foe_b = false;
  state.departed.push('foe_b');
  assert.equal(mod.turnMenuView(c,state,CTX).moves[0].why,'bad_target');
});
