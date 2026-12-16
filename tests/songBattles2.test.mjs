// 2026-12-01 21:49 用户拍板宋线战斗拍第二批：s12_10 救萧遥逸战秦翰＝宋线唯一胜负判档。
// 赢＝resolved（江州守住），输＝unresolved（江州没守住、可继续）；两档都记 done、萧遥逸重伤生还、孟非卿接战收尾。
// 收束档挂在宋线原收束事件上（line-compass closedWhen），按 s12_10 合同写下的 scene.song_s12_10.result 分档；没有旗标的旧档不写档，按 closedWhen 兜底；
// 围城段 s12_11–s12_16、lyl s01_01／s01_02 按同一旗标换输档文本，没有旗标（旧档）一律取赢档（现状）文本。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
const host=await loadTs('../src/modules/sceneModule/host/controller.ts');
const ext=await loadTs('../src/modules/sceneModule/host/ext.ts');
const mod=await loadTs('../src/modules/sceneModule/index.ts');
const registry=await loadTs('../src/modules/sceneModule/contracts/registry.ts');
const rt=await loadTs('../src/modules/scenarioMods/runtime.ts');
const init=await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const repair=await loadTs('../src/utils/dataRepair.ts');
const packs=await loadTs('../src/modules/contentPacks/index.ts');
const LO=await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
const PLR=await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const LCP=await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const LC=await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const NV=await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const data=id=>readFile(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`,import.meta.url),'utf8').then(JSON.parse).then(packs.applyContentPackOverlays);
const runtime=save=>save.世界.状态.剧本模组;
function enable(){globalThis.location={search:'?sceneModule=on',hostname:'localhost',href:'http://localhost/?sceneModule=on'};}
function harness(save){let current=save;return {get save(){return current;},deps:{persist:async s=>{current=structuredClone(s);}}};}

const STAGE='lcq.stage_12_jiangzhou_counterwar',BOSS='lcq.event.s12_10_rescue_xiao',CONTRACT='combat.song.s12_10.qin_han';
const CLOSE='lyl.event.xiaoyingzhou_cement_truce',CLOSE_STAGE='lyl.xiaoyingzhou_blacksea_trap',TQ_MEET='lyl.event.taiquan_sacred_fruit_06',TQ_STAGE='lyl.taiquan_sacred_fruit'; // PR-03：宋收束末拍移回宋线内部
const FLAG='scene.song_s12_10.result';
const done=(r,id)=>LC.evaluateLedgerCondition({path:`done.${id}`,operator:'eq',value:true},r);

async function atBoss(){
 const save=init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(),init.buildStrictScenarioInitialization(await data(STAGE)));
 const r=runtime(save),index=r.events.findIndex(e=>e.id===BOSS);
 assert.ok(index>=0);
 for(const event of r.events.slice(0,index)){r.completedEventIds.push(event.id);for(const cond of event.completion||[])if(cond.path.startsWith('flags.'))r.flags[cond.path.slice(6)]=cond.value;}
 // 前史：与苏妲己订下南荒之约（宋线卡 knownWhen 读它），真实存档到 s12 必有这一条。
 (r.chronicle||=[]).push({id:'chronicle.lcq.stage_02.lcq.event.sudaji_south_pact',type:'event',stageId:'lcq.stage_02',title:'',sequence:r.chronicle.length+1});
 r.activeEventIds=[BOSS];const e=r.events[index],loc=r.canon.locations.find(l=>l.id===e.locationId);
 if(loc)save.角色.位置={描述:loc.name,x:loc.coordinates.x,y:loc.coordinates.y,地点ID:loc.id};
 return save;
}
async function fight(outcome){
 enable();const h=harness(await atBoss());
 const cand=host.sceneCandidate(h.save);
 assert.equal(cand?.contract.meta.id,CONTRACT,'s12_10 挂上了本场合同');
 assert.equal(rt.recordStoryEventStructuredAction(h.save,cand.selection).reason,'scene_module_required','不能绕开战斗直接推进');
 await host.submitSceneInput(h.save,'我攻击秦翰',h.deps);
 assert.ok(ext.activeScene(h.save),'进入场面');
 if(outcome==='win'){
  ext.activeScene(h.save).state.forced={action:Array(40).fill(20),defense:Array(200).fill(20)};
  for(let n=0;n<12&&ext.activeScene(h.save);n++){
   if(!ext.activeScene(h.save).pending)await host.submitSceneInput(h.save,'我攻击秦翰',h.deps);
   await host.confirmSceneAction(h.save,h.deps);
  }
 }else{
  const a=ext.activeScene(h.save);a.state.status='decided';a.state.outcome={kind:'lose',reason:'fixture defeat'};
  await host.finishScene(h.save,h.deps);
 }
 assert.equal(ext.activeScene(h.save),null);
 assert.equal(ext.readExt(h.save).history.at(-1)?.outcome,outcome);
 return h;
}
/** 宋线卡还在不在（当前线或「别处还有事」）。 */
function songCard(save){
 const view=LCP.lineCompassView(save,{focusEventId:rt.getScenarioFocusEvent(runtime(save))?.id,compassPointer:()=>'去某处 · 见某人'});
 return view.current?.lineId==='song'||view.others.some(o=>o.lineId==='song');
}
/** 把本关主线顺序（axisSeq）上 until 之前（不给则全部）的事件记为完成，再走一次真实的回合推进。 */
function playTo(save,until){
 const r=runtime(save),end=until?r.events.find(e=>e.id===until).axisSeq:Infinity;
 for(const event of r.events.filter(e=>!until||e.axisSeq<end)){
  if(!r.completedEventIds.includes(event.id))r.completedEventIds.push(event.id);
  const id=`chronicle.${r.modId}.${event.id}`;
  if(!(r.chronicle||=[]).some(c=>c.id===id))r.chronicle.push({id,type:'event',stageId:r.modId,title:event.name,sequence:r.chronicle.length+1});
 }
 return rt.advanceScenarioRuntime(save).saveData;
}

test('s12_10 合同：过 lint、挂在 s12_10、必打不限拍、只有赢输两档、输了继续、输档主角带伤、不碰谢艺、不写匕首',()=>{
 const c=registry.sceneContractById(CONTRACT);assert.ok(c);
 const lint=mod.lintContract(c);assert.deepEqual(lint.errors,[]);assert.deepEqual(lint.warnings,[]);
 assert.equal(registry.sceneContractForEvent(BOSS)?.meta.id,CONTRACT);
 assert.equal(c.meta.hook.required,true);assert.equal(c.clock,undefined);
 assert.equal(c.defeat.outcome.type,'continue');
 assert.deepEqual(Object.keys(c.closing).sort(),['lose','win']);
 assert.equal(c.closing.win.flags[FLAG],'win');assert.equal(c.closing.lose.flags[FLAG],'lose');
 assert.ok(c.closing.lose.fixedCosts.some(x=>x.target==='pc'&&/^wound\./.test(x.effect)));
 assert.equal(c.parties.find(p=>p.side==='opposed').ref,'liuchao.character.qin_han');
 for(const k of ['win','lose']){
  const facts=c.meta.hook.completionSceneByOutcome[k].fixedFacts.join('');
  assert.match(facts,/萧遥逸重伤，但活着/);assert.match(facts,/孟非卿赶到，接下了秦翰/);
 }
 assert.match(c.meta.hook.completionSceneByOutcome.lose.fixedFacts.join(''),/秦翰没有受伤/);
 const s=JSON.stringify(c);assert.ok(!s.includes('xieyi'));assert.ok(!s.includes('匕首'));
 assert.ok(!s.includes('line.'),'合同不直写收束档');
});

for(const outcome of ['win','lose']){
 test(`s12_10 ${outcome}：事件完成、done 记上、不结束游戏、后一拍轮到；判档旗标记上、未到收束事件不写 line.song.outcome、线卡仍在`,async()=>{
  const h=await fight(outcome),r=runtime(h.save);
  assert.ok(r.completedEventIds.includes(BOSS));
  assert.equal(done(r,BOSS),true,'太泉由头读的 done.s12_10 两档都记');
  assert.equal(r.gameOver,undefined);
  assert.ok(rt.getScenarioFocusEvent(r)?.id && rt.getScenarioFocusEvent(r).id!==BOSS,'后一拍能轮到');
  assert.equal(r.flags[FLAG],outcome);
  if(outcome==='lose')assert.ok(h.save.角色.效果.some(e=>String(e.状态名称).includes('外伤')),'输档主角带伤');
  // 战斗结果只落在判档旗标上；收束档要等宋线收束事件，后面临安各步的线卡不能提前收起。
  assert.equal(LO.syncLineOutcomes(r),0);
  assert.equal(LO.readLineOutcome(r.flags,'song'),undefined);
  assert.equal(LO.lineClosed('song',r),false);
  assert.equal(songCard(h.save),true,'宋线卡仍在');
  assert.ok(!Object.keys(r.flags).some(k=>k.includes('xieyi.state')),'不写 xieyi.state');
 });
 test(`s12_10 ${outcome} 后围城段走到 s12_18：s12_15 擒惊理照样在、照样完成`,async()=>{
  const h=await fight(outcome);let save=h.save;
  for(let n=0;n<40;n++){
   const r=runtime(save);if(r.completedEventIds.includes('lcq.event.s12_18_linan_grain_order'))break;
   const focus=rt.getScenarioFocusEvent(r);const action=rt.getCurrentStoryEventActions(save).find(a=>a.eventId===focus?.id);
   assert.ok(action,`第 ${n} 步 ${focus?.id} 有可走的动作`);
   assert.ok(rt.recordStoryEventStructuredAction(save,action).attempted);
   save=rt.advanceScenarioRuntime(save).saveData;
  }
  const r=runtime(save);
  for(const id of ['s12_11_siege_begins','s12_12_gate_fire','s12_13_long_siege','s12_14_chenxing_appears','s12_15_capture_jingli','s12_16_corpse_poison','s12_17_shanghou_stays','s12_18_linan_grain_order'])
   assert.ok(r.completedEventIds.includes(`lcq.event.${id}`),id);
  assert.equal(r.gameOver,undefined);
 });
}

test('旧档：正停在 s12_10（读档 JSON 往返）仍能接上战斗，不卡死',async()=>{
 enable();const save=await atBoss();
 rt.getCurrentStoryEventActions(save);
 const loaded=JSON.parse(JSON.stringify(save));
 assert.ok(rt.getCurrentStoryEventActions(loaded).length>0);
 assert.equal(host.sceneCandidate(loaded)?.contract.meta.id,CONTRACT);
});

// 围城段文本：赢档／没有旗标（旧档）＝现状原句；输档换成下表。表里没有的事件三种情况都是原句。
const LOSE_TEXT={
 'lcq.event.s12_11_siege_begins':'秦翰没有受伤，亲自督战，宋军再攻江州城；星月湖勉强支撑。',
 'lcq.event.s12_12_gate_fire':'秦翰亲自督战，宋军猛攻江州城门；星月湖勉强支撑。',
 'lcq.event.s12_13_long_siege':'秦翰亲自督战，宋军围住江州不退；星月湖勉强支撑。',
 'lcq.event.s12_16_corpse_poison':'秦翰亲自督战，宋军攻势不减；星月湖勉强支撑。',
 'lyl.event.s01_01':'秦翰没有受伤，亲自督战再攻江州；星月湖支撑不住，弃守江州、撤出。',
};
// 2026-12-02 总策划：城门拍输档必达句补「火攻没能把宋军逼退」，description 不换。
const LOSE_REACH={'lcq.event.s12_12_gate_fire':'秦翰亲自督战，宋军猛攻江州城门；星月湖勉强支撑，火攻没能把宋军逼退。'};
const UNCHANGED=['lcq.event.s12_14_chenxing_appears','lcq.event.s12_15_capture_jingli','lcq.event.s12_17_shanghou_stays','lcq.event.s12_18_linan_grain_order'];
const RAIL=new Map((await readFile(new URL('../src/modules/contentPacks/packs/song/rails.generated.json',import.meta.url),'utf8').then(JSON.parse)).flatMap(x=>x.contracts||[]).map(c=>[c.eventId,c.mustReach]));
async function eventsOf(stage){return (await data(stage)).scenario.events;}
const viewRt=(event,flags,doneIds=[])=>{const r={flags,completedEventIds:doneIds,events:[]};return NV.resolveScenarioEventNarrative(event,flags,undefined,r,{世界:{状态:{剧本模组:r}}});};

test('围城段与江州退军：赢档、没有旗标、输档三种情况各取哪一版',async()=>{
 const events=[...await eventsOf(STAGE),...await eventsOf('lyl.jiangzhou_retreat')];
 const byId=new Map(events.map(e=>[e.id,e]));
 for(const id of [...Object.keys(LOSE_TEXT),...UNCHANGED,'lyl.event.s01_02']){
  const e=byId.get(id);assert.ok(e,id);
  for(const flags of [{[FLAG]:'win'},{}]){
   const v=viewRt(e,flags,['lcq.event.tuntian_post']);
   assert.equal(v.description,e.description,`${id} 赢档/旧档取原句`);assert.equal(v.mustReach,undefined);
  }
  const lose=viewRt(e,{[FLAG]:'lose'},['lcq.event.tuntian_post']);
  if(LOSE_TEXT[id]){
   assert.equal(lose.description,LOSE_TEXT[id]);assert.equal(lose.axisBeat,LOSE_REACH[id]||LOSE_TEXT[id]);assert.equal(lose.mustReach,LOSE_REACH[id]||LOSE_TEXT[id]);
   assert.ok(RAIL.get(id)&&RAIL.get(id)!==lose.mustReach,`${id} 的必达句换掉了原句`);
  }else if(UNCHANGED.includes(id)){assert.equal(lose.description,e.description,`${id} 输档不换`);assert.equal(lose.mustReach,undefined);}
 }
 // s12_15 擒惊理：两档都在、原句「擒获」不变（太泉钥匙）。
 assert.match(byId.get('lcq.event.s12_15_capture_jingli').description,/惊理/);
 // 按钮与任务日志目标：s12_12、s12_16 输档跟着换，赢档不换。
 for(const [id,objective] of [['lcq.event.s12_12_gate_fire','在城门顶住宋军的猛攻'],['lcq.event.s12_16_corpse_poison','在宋军攻势下撑住江州城防']]){
  const e=byId.get(id),save=f=>({世界:{状态:{剧本模组:{flags:f,completedEventIds:[],events:[]}}}});
  assert.equal(NV.variantQuestObjective(e,save({[FLAG]:'lose'})),objective);
  assert.equal(NV.variantQuestObjective(e,save({[FLAG]:'win'})),undefined);
  assert.equal(NV.variantQuestObjective(e,save({})),undefined);
  assert.equal(viewRt(e,{[FLAG]:'lose'}).actionLabel,objective);
 }
 assert.equal(viewRt(byId.get('lyl.event.s01_01'),{[FLAG]:'lose'}).name,'星月湖弃守江州');
 assert.equal(viewRt(byId.get('lcq.event.s12_16_corpse_poison'),{[FLAG]:'lose'}).name,'江州苦撑');
});

test('输了赴临安：有宋职（tuntian_post 已完成）才换失势口吻；没宋职的输档照用原句（身份判定不动）',async()=>{
 const e=(await eventsOf('lyl.jiangzhou_retreat')).find(x=>x.id==='lyl.event.s01_02');
 const withPost=viewRt(e,{[FLAG]:'lose'},['lcq.event.tuntian_post']);
 assert.match(withPost.description,/江州已经丢了。程宗扬仍按原有的宋职乘船离江州赴临安，此行是失势而去/);
 assert.match(withPost.mustReach,/失势/);
 assert.equal(viewRt(e,{[FLAG]:'lose'},[]).description,e.description);
 assert.equal(viewRt(e,{[FLAG]:'win'},['lcq.event.tuntian_post']).description,e.description);
});

test('所有输档变体只认 s12_10 的判档旗标，不含谢艺、匕首、亲密描写',async()=>{
 const events=[...await eventsOf(STAGE),...await eventsOf('lyl.jiangzhou_retreat')];
 const variants=events.flatMap(e=>(e.narrativeVariants||[]).filter(v=>v.when.some(c=>c.path===`flags.${FLAG}`)).map(v=>[e.id,v]));
 assert.deepEqual(variants.map(([id])=>id).sort(),[...Object.keys(LOSE_TEXT),'lyl.event.s01_02'].sort());
 for(const [,v] of variants){
  assert.ok(v.when.some(c=>c.path===`flags.${FLAG}`&&c.operator==='eq'&&c.value==='lose'));
  const s=JSON.stringify(v);assert.ok(!/xieyi|谢艺|匕首/.test(s));
 }
});

test('规则表：宋线在收束事件（线卡 closedWhen）上按 s12_10 明确胜负判两档',()=>{
 const rules=PLR.playerLedgerRules();
 assert.deepEqual(PLR.validatePlayerLedgerRules(rules),[]);
 assert.deepEqual(rules.lineOutcomes.filter(r=>r.lineId==='song'),['win','lose'].map(result=>({eventId:CLOSE,lineId:'song',outcome:result==='win'?'resolved':'unresolved',when:[{path:`flags.${FLAG}`,operator:'eq',value:result}]})));
});

for(const [result,tier] of [['win','resolved'],['lose','unresolved'],['旧档无结果',undefined]]){
 test(`跨关 ${result}：s12 真实切关走到小瀛洲，收束事件前线卡在、不写档；收束事件（水泥换休战）完成时${tier?`写 ${tier}`:'不写档、按 closedWhen 收束'}`,async()=>{
  let save=(await fight(result==='lose'?'lose':'win')).save;
  const want=tier?result:undefined;
  if(!tier)delete runtime(save).flags[FLAG];
  // 切关函数会跳过默认路线隔离的关，所以给它后续全部关。
  const mods=await Promise.all(['lyl.jiangzhou_retreat','lyl.lin_an_black_sea','lyl.lin_an_bridge','lyl.taiquan_expedition',CLOSE_STAGE,TQ_STAGE].map(data));
  const visited=[];
  for(let n=0;n<12&&runtime(save).modId!==CLOSE_STAGE;n++){
   save=playTo(save);
   const r=runtime(save);
   assert.equal(r.nextStageReadyId,r.nextStageId,r.modId);
   const moved=init.transitionToNextScenarioStage(save,mods);
   assert.equal(moved.ok,true,moved.reason);save=moved.saveData;
   const now=runtime(save);visited.push(now.modId);
   assert.equal(now.flags[FLAG],want,`${now.modId} 仍读得到战斗结果`);
   assert.equal(LO.readLineOutcome(now.flags,'song'),undefined,now.modId);
   assert.equal(LO.lineClosed('song',now),false,now.modId);
   assert.equal(songCard(save),true,`${now.modId} 宋线卡仍在`);
  }
  assert.ok(visited.includes('lyl.jiangzhou_retreat')&&visited.at(-1)===CLOSE_STAGE,visited.join());
  // 小瀛洲关内：rail 末拍之前的拍（含八臂收束 trap_10）走完，水泥换休战还没做，不收束。
  save=playTo(save,CLOSE);
  assert.ok(!runtime(save).completedEventIds.includes(CLOSE));
  assert.ok(runtime(save).completedEventIds.includes('lyl.event.xiaoyingzhou_blacksea_trap_10_beat'),'八臂收束已过');
  assert.equal(LO.lineClosed('song',runtime(save)),false);
  assert.equal(songCard(save),true);
  // 玩家点收束拍的按钮，由回合推进自己结算并同步收束档，测试不直接调同步。
  const action=rt.getCurrentStoryEventActions(save).find(a=>a.eventId===CLOSE);
  assert.ok(action,'收束拍有可走的动作');
  assert.ok(rt.recordStoryEventStructuredAction(save,action).attempted);
  save=rt.advanceScenarioRuntime(save).saveData;
  let r=runtime(save);
  assert.ok(r.completedEventIds.includes(CLOSE));
  assert.equal(r.modId,CLOSE_STAGE,'收束发生在小瀛洲关内，不进太泉');
  assert.equal(LO.readLineOutcome(r.flags,'song'),tier);
  assert.equal(LO.lineClosed('song',r),true);
  assert.equal(songCard(save),false,'宋线卡在水泥换休战完成时收起');
  assert.equal(r.gameOver,undefined);
  assert.equal(LO.syncLineOutcomes(r),0,'幂等');
  // 之后进太泉、做完股东大会，宋档不变（太泉大会不再是宋收束点）。
  for(let n=0;n<4&&runtime(save).modId!==TQ_STAGE;n++){
   save=playTo(save);
   const moved=init.transitionToNextScenarioStage(save,mods);
   assert.equal(moved.ok,true,moved.reason);save=moved.saveData;
  }
  assert.equal(runtime(save).modId,TQ_STAGE);
  save=playTo(save);
  r=runtime(save);
  assert.ok(r.completedEventIds.includes(TQ_MEET),'股东大会已完成');
  assert.equal(LO.readLineOutcome(r.flags,'song'),tier);
  assert.equal(LO.lineClosed('song',r),true);
  assert.equal(LO.syncLineOutcomes(r),0,'幂等');
 });
}

test('负例：第一批四场和其它合同都不写 s12_10 判档旗标，也不写 line.*；宋线失败收束事件仍为空表',()=>{
 for(const c of registry.SCENE_CONTRACTS.filter(c=>c.meta.id!==CONTRACT)){
  const s=JSON.stringify(c.closing||{});
  assert.ok(!s.includes(FLAG),c.meta.id);assert.ok(!s.includes('"line.'),c.meta.id);
 }
 for(const id of ['combat.song.s10_06.yu_baiying','combat.song.s10_08.blacksea_lair','combat.song.s11_06.guo_zun','combat.song.s12_06.haoshuichuan'])
  assert.ok(registry.sceneContractById(id),id);
 assert.deepEqual(packs.FAILURE_CLOSURE_EVENTS.song,[]);
});

test('读档修补：已在江州两关里、事件没有输档说法的旧档补上；已有变体的拍、已完成的拍不动；幂等；别的关不动',async()=>{
 const LR=await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
 for(const stage of ['lcq.stage_12_jiangzhou_counterwar','lyl.jiangzhou_retreat']){
  const fresh=init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(),init.buildStrictScenarioInitialization(await data(stage)));
  const r=runtime(fresh),withVariants=r.events.filter(e=>e.narrativeVariants?.length);
  const lose=withVariants.filter(e=>JSON.stringify(e.narrativeVariants).includes(FLAG));
  assert.ok(lose.length>0,stage);
  assert.equal(LR.backfillSongDefeatVariants(r),0,'新档不用补');
  const kept=structuredClone(lose[0].narrativeVariants);
  for(const e of lose.slice(1))delete e.narrativeVariants;
  const doneOne=lose.at(-1);
  if(lose.length>2)r.completedEventIds.push(doneOne.id);
  const expected=lose.length-1-(lose.length>2?1:0);
  assert.equal(LR.backfillSongDefeatVariants(r),expected);
  assert.equal(LR.backfillSongDefeatVariants(r),0,'幂等');
  assert.deepEqual(lose[0].narrativeVariants,kept,'已有变体的拍不动');
  if(lose.length>2)assert.equal(doneOne.narrativeVariants,undefined,'已完成的拍不补');
 }
 const other=init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(),init.buildStrictScenarioInitialization(await data('lcq.stage_11_lieshan_battle')));
 assert.equal(LR.backfillSongDefeatVariants(runtime(other)),0);
});
