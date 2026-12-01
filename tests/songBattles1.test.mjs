// 2026-12-01 21:49 用户拍板「宋线战斗拍方案甲」第一批：给已有事件挂战斗合同（不新建事件），只分赢、输两档；
// 输＝主角带伤、原著结果照走、事件照样完成。s11_06 设拍数：拖到头算郭遵带人走成，记为输。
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
const data=id=>readFile(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`,import.meta.url),'utf8').then(JSON.parse).then(packs.applyContentPackOverlays);
const runtime=save=>save.世界.状态.剧本模组;
function enable(){globalThis.location={search:'?sceneModule=on',hostname:'localhost',href:'http://localhost/?sceneModule=on'};}
function harness(save){let current=save;return {get save(){return current;},deps:{persist:async s=>{current=structuredClone(s);}}};}
function force(save,action,defense){ext.activeScene(save).state.forced={action:Array(40).fill(action),defense:Array(200).fill(defense)};}

const CASES=[
 {stage:'lcq.stage_10_jiangzhou_shadow_war',eventId:'lcq.event.s10_06_ruined_temple',contractId:'combat.song.s10_06.yu_baiying',text:'我攻击虞白樱'},
 {stage:'lcq.stage_10_jiangzhou_shadow_war',eventId:'lcq.event.s10_08_lair_reversal',contractId:'combat.song.s10_08.blacksea_lair',text:'我攻击青貙'},
 {stage:'lcq.stage_11_lieshan_battle',eventId:'lcq.event.s11_06_snow_battle',contractId:'combat.song.s11_06.guo_zun',text:'我截住郭遵，抢回月霜'},
 {stage:'lcq.stage_12_jiangzhou_counterwar',eventId:'lcq.event.s12_06_dragon_guard_routs',contractId:'combat.song.s12_06.haoshuichuan',text:'我攻击任怀亮',then:{party:'ren_huailiang',text:'我攻击任福'}},
];

/** 从关卡数据建一份停在指定事件上的存档：前面的事件全部记完成。 */
async function atEvent({stage,eventId}){
 const save=init.applyStrictScenarioInitializationToSave(repair.createMinimalSaveDataV3(),init.buildStrictScenarioInitialization(await data(stage)));
 const r=runtime(save),index=r.events.findIndex(e=>e.id===eventId);
 assert.ok(index>=0,eventId);
 for(const event of r.events.slice(0,index)){r.completedEventIds.push(event.id);for(const cond of event.completion||[])if(cond.path.startsWith('flags.'))r.flags[cond.path.slice(6)]=cond.value;}
 r.activeEventIds=[eventId];const e=r.events[index],loc=r.canon.locations.find(l=>l.id===e.locationId);
 if(loc)save.角色.位置={描述:loc.name,x:loc.coordinates.x,y:loc.coordinates.y,地点ID:loc.id};
 return {save,next:r.events[index+1]?.id};
}
async function enter(c){
 enable();const {save,next}=await atEvent(c);const h=harness(save);
 const cand=host.sceneCandidate(h.save);
 assert.equal(cand?.contract.meta.id,c.contractId,'事件挂上了本场合同');
 assert.equal(rt.recordStoryEventStructuredAction(h.save,cand.selection).reason,'scene_module_required','不能绕开战斗直接推进');
 await host.submitSceneInput(h.save,c.text,h.deps);
 assert.ok(ext.activeScene(h.save),'进入场面');
 return {h,next};
}
function assertCompletedAndNext(h,c,next){
 const r=runtime(h.save);
 assert.equal(ext.activeScene(h.save),null);
 assert.ok(r.completedEventIds.includes(c.eventId),'事件完成');
 assert.equal(r.gameOver,undefined,'不结束游戏');
 if(next)assert.notEqual(rt.getScenarioFocusEvent(r)?.id,c.eventId,'后一拍能轮到');
}

test('四份宋线合同：过 lint、挂在各自事件、只有赢输两档、输了继续',()=>{
 for(const c of CASES){
  const contract=registry.sceneContractById(c.contractId);assert.ok(contract,c.contractId);
  const lint=mod.lintContract(contract);assert.deepEqual(lint.errors,[]);assert.deepEqual(lint.warnings,[]);
  assert.equal(registry.sceneContractForEvent(c.eventId)?.meta.id,c.contractId);
  assert.equal(contract.defeat.outcome.type,'continue');
  assert.deepEqual(Object.keys(contract.closing).sort(),['lose','win']);
  assert.ok(contract.closing.lose.fixedCosts.some(x=>x.target==='pc'&&/^wound\./.test(x.effect)),'输档落主角伤势');
  assert.ok(!JSON.stringify(contract).includes('xieyi'),'不碰谢艺状态');
 }
 // 只有 s11_06 设拍数，其余不限拍。
 for(const c of CASES)assert.equal(registry.sceneContractById(c.contractId).clock?.beats,c.eventId.includes('s11_06')?6:undefined);
});

test('负例：s11_01 捧日军这一批不挂合同（可选场现成机制表达不了），也不碰 s12_10',()=>{
 assert.equal(registry.sceneContractForEvent('lcq.event.s11_01_pengri_arrives'),undefined);
 assert.equal(registry.sceneContractForEvent('lcq.event.s12_10_rescue_xiao'),undefined);
});

for(const c of CASES){
 test(`${c.eventId} 赢：事件完成，后一拍能轮到`,async()=>{
  const {h,next}=await enter(c);force(h.save,20,20);
  for(let n=0;n<12&&ext.activeScene(h.save);n++){
   const a=ext.activeScene(h.save),done=c.then&&a.state.tracks[c.then.party]?.vit>=2;
   if(!a.pending)await host.submitSceneInput(h.save,done?c.then.text:c.text,h.deps);
   await host.confirmSceneAction(h.save,h.deps);
  }
  assert.equal(ext.readExt(h.save).history.at(-1)?.outcome,'win');
  assertCompletedAndNext(h,c,next);
  assert.equal(runtime(h.save).flags[`scene.song_${c.eventId.match(/s1\d_\d\d/)[0]}.result`],'win');
 });
 test(`${c.eventId} 输：主角带伤、事件照样完成、后一拍能轮到`,async()=>{
  const {h,next}=await enter(c);
  const a=ext.activeScene(h.save);a.state.status='decided';a.state.outcome={kind:'lose',reason:'fixture defeat'};
  await host.finishScene(h.save,h.deps);
  assert.equal(ext.readExt(h.save).history.at(-1).outcome,'lose');
  assertCompletedAndNext(h,c,next);
  const label=c.eventId.includes('s11_06')?'重伤':'外伤';
  assert.ok(h.save.角色.效果.some(e=>String(e.状态名称).includes(label)),`落${label}`);
 });
}

test('s11_06 拖到拍数用完判输，月霜活着，事件完成',async()=>{
 const c=CASES.find(x=>x.eventId.includes('s11_06'));
 const {h,next}=await enter(c);force(h.save,1,20);
 const beats=registry.sceneContractById(c.contractId).clock.beats;
 for(let n=0;n<beats+2&&ext.activeScene(h.save);n++){
  if(!ext.activeScene(h.save).pending)await host.submitSceneInput(h.save,c.text,h.deps);
  await host.confirmSceneAction(h.save,h.deps);
 }
 const rec=ext.readExt(h.save).history.at(-1);
 assert.equal(rec.outcome,'lose');assert.equal(rec.beats,beats);
 assertCompletedAndNext(h,c,next);
 assert.match(registry.sceneContractById(c.contractId).closing.lose.text,/月霜活着/);
 assert.ok(h.save.角色.效果.some(e=>String(e.状态名称).includes('重伤')));
});

test('旧档：已停在这一拍（读档 JSON 往返）仍会接上新合同，不卡死',async()=>{
 enable();
 for(const c of CASES){
  const {save}=await atEvent(c);
  rt.getCurrentStoryEventActions(save); // 旧版本读过这一拍：eventActionStates 已落账
  const loaded=JSON.parse(JSON.stringify(save));
  const actions=rt.getCurrentStoryEventActions(loaded);
  assert.ok(actions.length>0,'读档后仍有可走的动作');
  assert.equal(host.sceneCandidate(loaded)?.contract.meta.id,c.contractId);
 }
});

test('s11_06 挂合同后，「未赴烈山」场外结算照旧（合同不写 required，不挡这一组）',async()=>{
 enable();
 assert.notEqual(registry.sceneContractById('combat.song.s11_06.guo_zun').meta.hook.required,true);
 const {save}=await atEvent({stage:'lcq.stage_11_lieshan_battle',eventId:'lcq.event.s11_01_pengri_arrives'});
 const owner=runtime(save).events.find(e=>e.offscreenResolution);
 runtime(save).stallTurns=owner.offscreenResolution.afterStallTurns;
 const {saveData}=rt.advanceScenarioRuntime(save);
 assert.equal(runtime(saveData).flags[owner.offscreenResolution.flagKey],true);
 assert.ok(runtime(saveData).offscreenResolvedEventIds.includes('lcq.event.s11_06_snow_battle'));
});
