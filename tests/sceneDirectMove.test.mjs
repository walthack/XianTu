// 战斗接口规格（docs/2026-12-08-战斗接口规格.md）第一、二节的两个口子：
// 「打法」标记 meta.playMode，和「直接交一手」入口 submitSceneMove（不经识别层，不合规矩整张拒收）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {loadTs} from './loadTs.mjs';
import {readSaveFixture} from './advanceToScene.mjs';
import {mod,makeContract,CTX,begin} from './sceneModuleFixture.mjs';
globalThis.location={search:'?sceneModule=on',hostname:'localhost'};
const host=await loadTs('../src/modules/sceneModule/host/controller.ts'),ext=await loadTs('../src/modules/sceneModule/host/ext.ts');
const heal=await loadTs('../src/modules/sceneModule/host/combatHeal.ts');
const {contentDefinition}=await loadTs('../src/modules/scenarioMods/entityCatalog.ts');
const store=await loadTs('../src/modules/diagnostics/store.ts');
const {GAME_NUMBERS}=await loadTs('../src/modules/sceneModule/numbers.ts');
const {CONTENT_PACKS}=await loadTs('../src/modules/contentPacks/index.ts');
const F06='./fixtures/playtest-08e0/f06-mid-beat18.json';

function harness(save){
 const h={save,asked:0,persisted:0,narrationRequests:[]};
 h.deps={persist:async s=>{h.persisted++;h.save=structuredClone(s);},askIntent:async()=>{h.asked++;return JSON.stringify({goal:'repel',claim:{magnitude:1,scope:'single',targets:['merfolk']},levers:[],inputClass:'action'});},askNarrative:async req=>{h.narrationRequests.push(req);return '';}};
 return h;
}
const active=h=>ext.activeScene(h.save);
const rejects=()=>store.logStore.recent(5000).filter(e=>e.code==='LCQ-SAV-066');
const slip=(state,extra={})=>({formatVersion:1,beat:state.beat,goal:'attack',targets:['foe_a'],...extra});

test('打法标记：不写就是 dialogue_dice，开打时记进战斗状态；turn_menu 过 lint、开打记成 turn_menu；写了表里没有的值 lint 报错', ()=>{
 const c=makeContract();
 assert.equal(mod.playModeOf(c),'dialogue_dice');
 assert.equal(begin(c).state.playMode,'dialogue_dice');
 assert.equal(begin(makeContract({meta:{...c.meta,playMode:'dialogue_dice'}})).state.playMode,'dialogue_dice');
 const menu=makeContract({meta:{...c.meta,playMode:'turn_menu'}});
 assert.deepEqual(mod.lintContract(menu).errors,mod.lintContract(c).errors,'写 turn_menu 不多出任何 lint 错误');
 assert.equal(mod.playModeOf(menu),'turn_menu');
 assert.equal(begin(menu).state.playMode,'turn_menu');
 assert.match(mod.lintContract(makeContract({meta:{...c.meta,playMode:'auto'}})).errors.join('\n'),/meta\.playMode = "auto" 不在可选值里/);
 assert.throws(()=>begin(makeContract({meta:{...c.meta,playMode:'auto'}})));
});

test('打法标记：21 份战斗文件一个字没加，随机遇敌没有文件，取出来都是 dialogue_dice', ()=>{
 assert.equal(CONTENT_PACKS.contracts.length,21);
 for(const c of CONTENT_PACKS.contracts){assert.equal(c.meta.playMode,undefined,c.meta.id);assert.equal(mod.playModeOf(c),'dialogue_dice');}
});

test('单子 → 计划：合规矩的原样变成一手（没有原话）；默认出一分力、打一个', ()=>{
 const c=makeContract(),{state}=begin(c);
 assert.deepEqual(mod.validateMove(c,state,slip(state),CTX),{plan:{goal:'attack',magnitude:1,scope:'single',targets:['foe_a'],levers:[],cash:[],text:''}});
 const full=mod.validateMove(c,state,slip(state,{magnitude:2,scope:'group',targets:['foe_a','foe_b'],levers:[{element:'blade',verb:'slash'}],label:'劈砍',itemId:'x'}),CTX);
 assert.deepEqual(full.plan,{goal:'attack',magnitude:2,scope:'group',targets:['foe_a','foe_b'],levers:[{element:'blade',verb:'slash'}],cash:[],text:''});
});

test('单子不合规矩：整张拒收，只回代号，战斗状态不动', ()=>{
 const c=makeContract({goals:[...makeContract().goals,{id:'late',label:'后手',baseDifficulty:10,track:'vit',availability:{fromBeat:3}},{id:'pick',label:'点杀',baseDifficulty:10,track:'vit',targetIds:['foe_a']}]});
 const {state}=begin(c),before=structuredClone(state);
 const code=(extra,st=state)=>mod.validateMove(c,st,slip(st,extra),CTX).code;
 assert.equal(code({formatVersion:2}),'bad_format');
 assert.equal(mod.validateMove(c,state,{formatVersion:1,goal:'attack'},CTX).code,'bad_format','缺 beat');
 assert.equal(mod.validateMove(c,state,null,CTX).code,'bad_format');
 assert.equal(code({magnitude:4}),'bad_format');
 assert.equal(code({beat:state.beat+1}),'stale_beat');
 assert.equal(code({goal:'persuade'}),'unknown_goal');
 assert.equal(code({goal:'late'}),'goal_unavailable');
 assert.equal(code({targets:['nobody']}),'bad_target');
 assert.equal(code({goal:'pick',targets:['foe_b']}),'bad_target','对象不归这个目标管');
 assert.equal(code({goal:'pick',targets:[]}),'bad_target','这个目标限定了对象，对象必填');
 assert.equal(code({levers:[{element:'cannon',verb:'fire'}]}),'bad_lever');
 assert.equal(code({levers:[{element:'blade',verb:'slash'},{element:'blade',verb:'slash'}]}),'bad_lever');
 assert.equal(code({cash:['hidden']}),'bad_format','态势不在场上');
 const gone=structuredClone(state);gone.present.foe_a=false;
 assert.equal(code({},gone),'bad_target','对象不在场');
 const used=structuredClone(state);used.leverUses.bomb=1;
 assert.equal(code({levers:[{element:'bomb',verb:'throw'}]},used),'bad_lever','已经用完');
 assert.equal(mod.validateMove(c,state,slip(state,{levers:[{element:'bomb',verb:'throw'}]}),CTX).plan.levers.length,1,'没用过的照收');
 assert.deepEqual(state,before);
});

test('原著锁只认原话：点选的一手没有原话，不被改写；说话那条路照旧', ()=>{
 const c=makeContract({locks:[{id:'boss_lock',matchHints:['杀死首领'],reply:'你动不了他',redirectTo:'guard'}]}),{state}=begin(c);
 const menu=mod.validateMove(c,state,slip(state,{targets:['boss'],label:'杀死首领'}),CTX).plan;
 assert.equal(mod.applyLocks(c,menu).lock,undefined);assert.equal(mod.applyLocks(c,menu).plan.goal,'attack');
 assert.equal(mod.applyLocks(c,{...menu,text:'我杀死首领'}).plan.goal,'guard');
});

test('宿主：读档后直接交一手——不问模型，出的预览和说同一手时一样；确认后拍数加一，战报、回看、给描写模型的都写「玩家选择」', async()=>{
 const typed=harness(await readSaveFixture(F06));
 await host.submitSceneInput(typed.save,'我挥刀制服鲛人',typed.deps);
 const h=harness(await readSaveFixture(F06)),beat=active(h).state.beat;
 // 说话那条路认出来的是几分力，单子上就填几分力，比的是同一手
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,beat,goal:'repel',targets:['merfolk'],magnitude:active(typed).pending.plan.magnitude},h.deps),{ok:true});
 const p=active(h).pending;
 assert.equal(h.asked,0);assert.equal(p.by,'menu');assert.equal(p.text,'');
 assert.match(p.label,/^制服鲛人 → .+/);
 assert.deepEqual(p.preview,{...active(typed).pending.preview,plan:{...active(typed).pending.preview.plan,text:''}},'没有原话不影响成算');
 await host.confirmSceneAction(h.save,h.deps);
 const a=active(h);
 assert.equal(a.state.beat,beat+1);
 assert.equal(a.last.playerText,'玩家选择：'+p.label);
 assert.equal(h.save.系统.历史.叙事[a.narrativeIndex].userIntent,'玩家选择：'+p.label);
 assert.equal(a.inputLog.entries.at(-1).text,'玩家选择：'+p.label);
 assert.equal(h.narrationRequests.length>0,true);
 assert.match(h.narrationRequests[0].user,new RegExp('【玩家选择】'+p.label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')));
 assert.doesNotMatch(h.narrationRequests[0].user,/【玩家原话】/);
 // 连点：上一拍的单子再交一次
 const before=structuredClone(h.save),logged=rejects().length;
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,beat,goal:'repel',targets:['merfolk']},h.deps),{ok:false,code:'stale_beat',message:''});
 assert.deepEqual(h.save,before,'拒收不存档');
 assert.equal(rejects().length,logged+1);assert.equal(rejects().at(-1).detail.reason,'stale_beat');
});

test('宿主：说话那条路给描写模型的仍是「玩家原话」', async()=>{
 const h=harness(await readSaveFixture(F06));
 await host.submitSceneInput(h.save,'我挥刀制服鲛人',h.deps);await host.confirmSceneAction(h.save,h.deps);
 assert.match(h.narrationRequests[0].user,/【玩家原话】我挥刀制服鲛人/);
 assert.equal(active(h).last.playerText,'我挥刀制服鲛人');
});

test('宿主：不合规矩的单子带给玩家看的话（文字在内容包），不在战斗里只回代号', async()=>{
 const h=harness(await readSaveFixture(F06)),beat=active(h).state.beat,before=structuredClone(h.save);
 const send=extra=>host.submitSceneMove(h.save,{formatVersion:1,beat,goal:'repel',targets:['merfolk'],...extra},h.deps);
 assert.deepEqual(await send({goal:'persuade'}),{ok:false,code:'unknown_goal',message:'这一手现在用不了。'});
 assert.deepEqual(await send({targets:['nobody']}),{ok:false,code:'bad_target',message:'打不到那个对象。'});
 assert.deepEqual(await send({levers:[{element:'cannon',verb:'fire'}]}),{ok:false,code:'bad_lever',message:'那样东西现在借不上。'});
 assert.deepEqual(await send({itemId:'lcq.item.not_in_bag'}),{ok:false,code:'bad_item',message:'这样东西现在用不了。'});
 assert.deepEqual(await send({formatVersion:9}),{ok:false,code:'bad_format',message:''});
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,choiceId:'nope'},h.deps),{ok:false,code:'bad_choice',message:''});
 assert.equal(h.persisted,0);assert.deepEqual(h.save,before);
 const idle=structuredClone(h.save);idle.系统.扩展[ext.SCENE_HOST_KEY].active=null;
 assert.deepEqual(await host.submitSceneMove(idle,{formatVersion:1,beat,goal:'repel',targets:['merfolk']},h.deps),{ok:false,code:'no_active_battle',message:''});
});

test('宿主：收场选项也走点选——交 choiceId，等确认', async()=>{
 const h=harness(await readSaveFixture(F06));
 const c=CONTENT_PACKS.contracts.find(row=>mod.playerChoicesOf(row).length),choice=mod.playerChoicesOf(c)[0];
 assert.ok(choice,'f10 有收场选项');
 const a=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;a.contractId=c.meta.id;a.state=mod.beginScene(c).state;a.pending=null;
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,choiceId:choice.id},h.deps),{ok:true});
 assert.deepEqual(active(h).choice,{choiceId:choice.id,label:choice.label,confirmText:choice.confirmText,endingId:choice.endingId});
 assert.equal(active(h).pending,null);
});

test('战中疗伤：点选的一手用 itemId 指明用哪样药；不是疗伤药、背包里没有、目标不是疗伤的都拒收', async()=>{
 const catalog=JSON.parse(await readFile(new URL('../mod-kit/entity-catalog/index.json',import.meta.url),'utf8'));
 const tags=GAME_NUMBERS.combat.heal.itemTags,ids=JSON.stringify(catalog).match(/lcq\.item\.[a-z0-9_]+/g)||[];
 const medicine=[...new Set(ids)].find(id=>(contentDefinition('item',id)?.effectTags||[]).some(t=>tags.includes(t)));
 const other=[...new Set(ids)].find(id=>contentDefinition('item',id)&&!(contentDefinition('item',id).effectTags||[]).some(t=>tags.includes(t)));
 assert.ok(medicine&&other,'物品表里找得到一样疗伤药和一样别的东西');
 const h=harness(await readSaveFixture(F06)),beat=active(h).state.beat,goal=GAME_NUMBERS.combat.heal.goalId;
 h.save.角色.背包.物品={[medicine]:{名称:contentDefinition('item',medicine).name,数量:1},[other]:{名称:contentDefinition('item',other).name,数量:1}};
 h.save.角色.属性.气血.当前=10;
 assert.equal(heal.healItemById(h.save,medicine).itemId,medicine);assert.equal(heal.healItemById(h.save,other),undefined);
 const send=extra=>host.submitSceneMove(h.save,{formatVersion:1,beat,goal,...extra},h.deps);
 assert.equal((await send({itemId:other})).code,'bad_item');
 assert.equal((await send({goal:'repel',targets:['merfolk'],itemId:medicine})).code,'bad_item','不是疗伤的一手带了药');
 assert.deepEqual(await send({itemId:medicine}),{ok:true});
 assert.equal(active(h).pending.itemId,medicine);
 active(h).state.forced={action:Array(4).fill(20),defense:Array(40).fill(20)};
 const saved=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;saved.state.forced={action:Array(4).fill(20),defense:Array(40).fill(20)};saved.state.cursors={action:0,defense:0};saved.pending.cursor=0;
 await host.confirmSceneAction(h.save,h.deps);
 assert.equal(h.save.角色.背包.物品[medicine],undefined,'药用掉一份');
 assert.equal(active(h)?.last.result.healReceipt.item,medicine);
});
