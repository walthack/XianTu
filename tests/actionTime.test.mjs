import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
const T = await loadTs('../src/modules/scenarioMods/actionTime.ts');
const C = await loadTs('../src/utils/time.ts');
const M = await loadTs('../src/utils/calendarMigration.ts');
const G = await loadTs('../src/utils/timeCommandGuard.ts');
const P = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const base = () => ({元数据:{时间:{年:220,月:1,日:30,小时:23,分钟:50}},角色:{位置:{描述:'中州·建康',locationId:'liuchao.location.jiankang'}},系统:{扩展:{}},世界:{状态:{剧本模组:{worldTurn:1}}}});
for (const [tier,minutes] of [['一瞬',0],['片刻',15],['一时辰',120],['半日',360],['一日',1440],['数日',3*1440]]) test(`六档 ${tier}`,()=>assert.equal(T.parseActionTime({tier,...(tier==='数日'?{days:3}:{})}),minutes));
for (const v of [undefined,null,{}, {tier:'片 刻'},{tier:'数日',days:0},{tier:'数日',days:-1},{tier:'数日',days:1.5},{tier:'数日',days:'3'},{tier:'数日',days:Infinity}]) test(`非法载荷 ${JSON.stringify(v)}`,()=>assert.equal(T.parseActionTime(v),15));
test('数日上限30；其他档days忽略；一天也属合法正整数',()=>{assert.equal(T.parseActionTime({tier:'数日',days:31}),30*1440);assert.equal(T.parseActionTime({tier:'数日',days:30}),30*1440);assert.equal(T.parseActionTime({tier:'数日',days:1}),1440);assert.equal(T.parseActionTime({tier:'一瞬',days:999}),0);});
for(const path of ['元数据','元数据.时间','元数据.时间.年','元数据.时间.月','元数据.时间.日','元数据.时间.小时','元数据.时间.分钟','元数据.时间.相对日','元数据["时间"]["年"]','时间.年','系统','系统.扩展','系统.扩展.actionTime.receipts','元数据.calendarVersion'])test(`禁写 ${path}`,()=>assert.match(G.localTimeCommandViolation({key:path,action:'set',value:{}}),/LCQ-SAV-037/));
test('角色效果生成时间允许',()=>assert.equal(G.localTimeCommandViolation({key:'角色.效果[0].生成时间',action:'set'}),undefined));
test('跨月、跨年、大跳使用360天历法',()=>{const t=base().元数据.时间;assert.deepEqual(C.gameTimeFromMinutes(C.gameTimeMinutes(t)+15),{年:220,月:2,日:1,小时:0,分钟:5});assert.deepEqual(C.normalizeGameTime({...t,月:12,分钟:65}),{年:221,月:1,日:1,小时:0,分钟:5});assert.equal(C.gameTimeMinutes({...t,年:224})-C.gameTimeMinutes(t),1440*1440);});
test('回执0档保留、重放不重扣、冲突拒绝',()=>{const s=base(), before=structuredClone(s.元数据.时间);T.settleTime(s,'a',0,'model');assert.deepEqual(s.元数据.时间,before);T.settleTime(s,'a',0,'model');assert.throws(()=>T.settleTime(s,'a',15,'model'),/039/);});
test('玩家多个修炼选择按顺序结算，超过模型上限不截断',()=>{const s=base(),start=C.gameTimeMinutes(s.元数据.时间);const selections=[{kind:'cultivation',days:7,actionId:'c1'},{kind:'cultivation',days:3650,actionId:'c2'}];T.settleActionTime(s,{action_time:{tier:'片刻'}},{timeActionId:'turn',cultivationSelections:selections},null,false,false);assert.equal(C.gameTimeMinutes(s.元数据.时间)-start,(3650+7)*1440);assert.deepEqual(Object.keys(s.系统.扩展.actionTime.receipts),['cultivation:c1','cultivation:c2']);T.settleActionTime(s,{}, {timeActionId:'turn',cultivationSelections:selections},null,false,false);assert.equal(C.gameTimeMinutes(s.元数据.时间)-start,3657*1440);});
test('修炼days非法拒绝且不部分写入',()=>{const s=base(),before=structuredClone(s);assert.throws(()=>T.settleActionTime(s,{}, {timeActionId:'t',cultivationSelections:[{kind:'cultivation',days:7,actionId:'a'},{kind:'cultivation',days:3651,actionId:'b'}]},null,false,false),/039/);assert.deepEqual(s,before);});
test('旧拍120分钟；声明一瞬0；dayPart显示不扣',()=>{for(const [card,expected] of [[{dayPart:'夜'},120],[{dayPart:'夜',action_time:{tier:'一瞬'}},0]]){const s=base(),n=C.gameTimeMinutes(s.元数据.时间);T.settleActionTime(s,{moduleReceipt:{id:'b'}},{},card,true,false);assert.equal(C.gameTimeMinutes(s.元数据.时间)-n,expected);}});
test('初始化和生成错误无耗时',()=>{const s=base(),before=structuredClone(s);T.settleActionTime(s,{}, {timeActionId:'x'},null,false,true);T.settleActionTime(s,{generationError:{}},{timeActionId:'x'},null,false,false);assert.deepEqual(s,before);});
test('旧绝对分钟平移保留剩余时长、elapsed与null；二次迁移幂等',()=>{const s=base(),t=s.元数据.时间,date=new Date(0);date.setUTCFullYear(t.年,t.月-1,t.日);date.setUTCHours(t.小时,t.分钟,0,0);const old=date.getTime()/60000;const rt=s.世界.状态.剧本模组;rt.sceneLedger={statusRecords:{actors:{npc:[{appliedAt:old-60,expiresAt:old+120},{appliedAt:old,expiresAt:null}]},groups:{},disabilities:{npc:[{appliedAt:old,expiresAt:null}]}}};rt.maiguClock={npc:{lastDoseAt:old-300,withdrawalAt:old-30}};s.系统.扩展.lcq_shiweimo={endedAt:old-45};M.migrateCalendar(s);const now=C.gameTimeMinutes(t);assert.equal(rt.sceneLedger.statusRecords.actors.npc[0].expiresAt-now,120);assert.equal(now-rt.maiguClock.npc.lastDoseAt,300);assert.equal(now-s.系统.扩展.lcq_shiweimo.endedAt,45);assert.equal(rt.sceneLedger.statusRecords.actors.npc[1].expiresAt,null);const once=structuredClone(s);M.migrateCalendar(s);assert.deepEqual(s,once);});
test('损坏时间戳迁移原子失败',()=>{const s=base();s.世界.状态.剧本模组.maiguClock={a:{lastDoseAt:23},b:{lastDoseAt:'broken'}};const before=structuredClone(s);assert.throws(()=>M.migrateCalendar(s),/040/);assert.deepEqual(s,before);});
test('国别来自country，晋宋跨国；未知不猜',()=>{assert.equal(P.countryOf('liuchao.location.jiankang'),'晋');assert.equal(P.countryOf('liuchao.location.changan'),'唐');assert.equal(P.countryOf('unknown'),undefined);assert.equal(P.isCrossCountry('liuchao.location.jiankang','liuchao.location.lin_an'),true);});
test('地图非法/过期/文字伪造选择不得改变位置或日历',()=>{const s=base(),before=structuredClone(s);assert.equal(P.settleMapTravel(s,{source:'model',actionId:'fake',routeId:'fake',fromId:'liuchao.location.jiankang',toId:'liuchao.location.changan'}),false);assert.deepEqual(s,before);assert.equal(P.selectMapTravel(s,'liuchao.location.changan')?.routeId,'xc:晋:唐');});

test('作者四年跳跃只在s02_04（五原为奴）成功步骤首次结算，已完成旧档不追补；旧档已在s01_06跳过的不再跳', async()=>{
  const { CONTENT_PACKS }=await loadTs('../src/modules/contentPacks/index.ts');
  const { applyStepSceneLedger }=await loadTs('../src/modules/scenarioMods/fixedEndingNarratives.ts');
  const event=CONTENT_PACKS.overlays.find(o=>o.stageId==='lcq.stage_02').events.find(e=>e.id==='lcq.event.s02_04');
  assert.equal(event.playerCompletionContract.actions[0].timeAdvance.years,4);
  const s=base(),rt=s.世界.状态.剧本模组;Object.assign(rt,{modId:'lcq.stage_02',events:[event],completedEventIds:[]});
  const start=C.gameTimeMinutes(s.元数据.时间),action=event.playerCompletionContract.actions[0];
  applyStepSceneLedger(s,rt,event.id,action.id);assert.equal(C.gameTimeMinutes(s.元数据.时间)-start,1440*1440);
  applyStepSceneLedger(s,rt,event.id,action.id);assert.equal(C.gameTimeMinutes(s.元数据.时间)-start,1440*1440);
  const old=base(),oldRt=old.世界.状态.剧本模组;Object.assign(oldRt,{modId:'lcq.stage_02',events:[event],completedEventIds:[event.id]});
  const before=structuredClone(old.元数据.时间);applyStepSceneLedger(old,oldRt,event.id,action.id);assert.deepEqual(old.元数据.时间,before);
  const jumped=base(),jRt=jumped.世界.状态.剧本模组;Object.assign(jRt,{modId:'lcq.stage_02',events:[event],completedEventIds:[]});
  T.settleTime(jumped,'author:lcq.event.s01_06::advance_declared_objective',1440*1440,'author');
  const mid=structuredClone(jumped.元数据.时间);applyStepSceneLedger(jumped,jRt,event.id,action.id);assert.deepEqual(jumped.元数据.时间,mid);
  assert.equal(jRt.timeSkipInterlude,undefined,'没跳就不接过渡叙述');
});
test('同拍路程覆盖作者演出档位，不相加',()=>{const s=base(),rt=s.世界.状态.剧本模组;rt.travelLedger={timeConsumedAtTurn:1,lastCard:{receiptId:'route:a'}};const before=structuredClone(s.元数据.时间);T.settleActionTime(s,{moduleReceipt:{id:'b'},action_time:{tier:'数日',days:30}},{},{action_time:{tier:'半日'}},true,false);assert.deepEqual(s.元数据.时间,before);});
test('丢弃动作克隆同时丢弃时间回执；同原档可重试且不串档',()=>{const s=base(),before=structuredClone(s),clone=structuredClone(s);T.settleTime(clone,'same',15,'model');assert.deepEqual(s,before);T.settleTime(s,'same',15,'model');assert.deepEqual(s.元数据.时间,clone.元数据.时间);const other=base();T.settleTime(other,'same',15,'model');assert.deepEqual(other.元数据.时间,s.元数据.时间);});
test('模型模块JSON透传档位，旧纯文本仍能读取正文',async()=>{const m=await loadTs('../src/modules/scenarioMods/modularTurn.ts');const raw=JSON.stringify({text:'你向掌柜问起近来的消息。',action_time:{tier:'一瞬'}});assert.equal(m.readModuleNarrative(raw),'你向掌柜问起近来的消息。');assert.deepEqual(m.readModuleActionTime(raw),{tier:'一瞬'});assert.equal(m.readModuleActionTime('你坐下来。'),undefined);});
test('时间配置所有叶子必填、错误热改整份回退',async()=>{const n=await loadTs('../src/modules/sceneModule/numbers.ts');const r=await loadTs('../src/modules/sceneModule/numbersRegistry.ts');const before=structuredClone(n.GAME_NUMBERS);for(const field of r.FIELD_SPECS.filter(f=>f.path.startsWith('story.actionTime.'))){const copy=structuredClone(before),parts=field.path.split('.'),last=parts.pop();const parent=parts.reduce((o,k)=>o[k],copy);delete parent[last];assert.ok(r.validateAgainstRegistry(copy,'cold').some(e=>e.includes(field.path)),field.path);}assert.throws(()=>n.applyGameNumbers({story:{actionTime:{minutes:{moment:-1}}}}),/LCQ-NUM/);assert.deepEqual(structuredClone(n.GAME_NUMBERS),before);});
test('麻古跨过渴求与戒断两个阈值按实际经过时间戒除',async()=>{const maigu=await loadTs('../src/modules/scenarioMods/freeAction/maigu.ts');const cfg=maigu.maiguConfig(),s=base(),rt=s.世界.状态.剧本模组;rt.modId='test';rt.flags={};const now=C.gameTimeMinutes(s.元数据.时间);s.元数据.calendarVersion=1;rt.sceneLedger={receipts:[],actors:{},injuries:{},names:{},worldFacts:[],statusRecords:{version:1,actors:{npc:[{statusId:cfg.addictionStatus,label:'麻古成瘾',sourceScene:'free:maigu.dose',appliedAt:now-10000,expiresAt:null,effects:{},remove:[]}]},groups:{},groupLabels:{}}};rt.maiguClock={npc:{lastDoseAt:now-cfg.addiction.cravingMinutes-cfg.addiction.quitMinutes}};assert.ok(maigu.syncMaigu(s).includes('-npc:'+cfg.addictionStatus));assert.equal(rt.maiguClock.npc,undefined);});

test('地图已登记跨国路线核验解锁、起点；点选一次按路线天数抵达，重放不重扣',async()=>{const {CONTENT_PACKS}=await loadTs('../src/modules/contentPacks/index.ts');const routes=CONTENT_PACKS.mapRoutes;routes.push({id:'test.map.jin_song',fromId:'liuchao.location.jiankang',toId:'liuchao.location.lin_an',dayCost:1.5,unlockWhen:['test.open']});try{const s=base(),rt=s.世界.状态.剧本模组;assert.equal(P.selectMapTravel(s,'liuchao.location.lin_an'),undefined);rt.completedEventIds=['test.open'];const choice=P.selectMapTravel(s,'liuchao.location.lin_an');assert.ok(choice);const before=C.gameTimeMinutes(s.元数据.时间);const stale={...choice,fromId:'liuchao.location.changan'};assert.equal(P.settleMapTravel(s,stale),false);assert.equal(C.gameTimeMinutes(s.元数据.时间),before);assert.equal(P.settleMapTravel(s,choice),true);assert.equal(C.gameTimeMinutes(s.元数据.时间)-before,1.5*1440);assert.equal(s.角色.位置.locationId,'liuchao.location.lin_an');assert.equal(P.settleMapTravel(s,choice),true);assert.equal(C.gameTimeMinutes(s.元数据.时间)-before,1.5*1440);assert.equal(P.settleMapTravel(s,{...choice,toId:'liuchao.location.changan'}),false);}finally{routes.pop();}});
test('国别调整与获批江州晴州地图修正：其余原字段保持',async()=>{const {readFileSync}=await import('node:fs');const {execFileSync}=await import('node:child_process');const rel='mod-kit/entity-catalog/locations.json';const old=JSON.parse(execFileSync('git',['show','HEAD:'+rel],{encoding:'utf8',maxBuffer:1<<26}));const now=JSON.parse(readFileSync(new URL('../'+rel,import.meta.url),'utf8'));// 本批用户批准将光明观堂合并光明观，除此之外仍逐值保护原字段。
const merged=old.entries.find(e=>e.id==='liuchao.location.guang_ming_guan');
const retired=old.entries.find(e=>e.id==='liuchao.location.guangming');
if(retired){
 merged.aliases=[...new Set([...merged.aliases,retired.id,retired.definition.name,...retired.aliases])];
 for(const [stage,d] of Object.entries(retired.stageVariants))if(!merged.stageVariants[stage])merged.stageVariants[stage]={...d,id:merged.id};
 merged.migratedFrom.push(...retired.migratedFrom);
 old.entries=old.entries.filter(e=>e!==retired);
}
// 唐线终关只接受与关内正典一致的两条变体。合入后 HEAD 已有变体，继续逐值保护。
const stage='lyg.shituolin_endgame';
const file='src/modules/scenarioMods/builtins/data/'+stage+'.json';
const locations=JSON.parse(readFileSync(new URL('../'+file,import.meta.url),'utf8')).canon.locations;
for(const id of ['lyg.location.shangshenguan','lyg.location.daming_palace']){
 const entry=old.entries.find(e=>e.id===id);
 if(entry.stageVariants[stage])continue;
 const variant=locations.find(l=>l.id===id);
 assert.equal(variant.country,'唐');
 if(id==='lyg.location.shangshenguan'){
  assert.equal(variant.name,'长安上清观');
  entry.definition={...variant,name:entry.definition.name};
 }
 entry.stageVariants[stage]=variant;
 entry.migratedFrom.push(file+'#canon.locations[id='+id+']');
 entry.migratedFrom.sort();
}
for(const entry of old.entries) {
 if(entry.id==='liuchao.location.changan')entry.authoritativeFields=['description'];
 if(entry.id==='liuchao.location.changan')for(const d of [entry.definition,...Object.values(entry.stageVariants||{})])if(d.description)d.description=d.description.replaceAll('热闘','热闹');
 if(entry.id==='lcq.location.grassland'){entry.authoritativeFields=['coordinates'];for(const d of [entry.definition,...Object.values(entry.stageVariants||{})])d.coordinates={x:1200,y:4650};}
 if(!['liuchao.location.jiangzhou','liuchao.location.qingzhou'].includes(entry.id))continue;
 for(const d of [entry.definition,...Object.values(entry.stageVariants||{})]) {
  if(entry.id==='liuchao.location.jiangzhou'){if(d.region)d.region='晋国';if(d.description)d.description=d.description.replaceAll('宋国边境重要城市','晋国边境重要城市');}
  else if(d.region)d.region='宋国';
 }
}
const strip=x=>{if(Array.isArray(x))return x.map(strip);if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).filter(([k])=>k!=='country').map(([k,v])=>[k,strip(v)]));return x;};assert.deepEqual(strip({...now,entries:now.entries.filter(e=>old.entries.some(o=>o.id===e.id))}),strip(old));for(const e of now.entries)if(e.definition.country)assert.equal(typeof e.definition.country,'string');});
test('跨年旧效果保留elapsed与剩余分钟，过期效果不变永久',async()=>{const status=await loadTs('../src/utils/statusEffectManager.ts');const s=base();s.元数据.时间={年:221,月:1,日:1,小时:0,分钟:0};const started={年:220,月:12,日:30,小时:0,分钟:0};s.角色.效果=[{生成时间:started,持续时间分钟:10080},{生成时间:{...started},持续时间分钟:60}];M.migrateCalendar(s);assert.equal(status.calculateRemainingMinutes(s.角色.效果[0],s.元数据.时间),1440);assert.equal(status.calculateRemainingMinutes(s.角色.效果[1],s.元数据.时间),0);});
test('现实毫秒误入历史游戏时间戳时拒绝迁移，不平移现实时间',()=>{const s=base();s.世界.状态.剧本模组.maiguClock={npc:{lastDoseAt:Date.now()}};const before=structuredClone(s);assert.throws(()=>M.migrateCalendar(s),/040/);assert.deepEqual(s,before);});
test('准备跨国保持普通模型档位；正文不得宣告另一国已到达',()=>{const s=base();assert.match(P.mapPreparation(s,'我准备去唐国'),/打开地图/);assert.equal(P.mapArrivalViolation(s,'你已经抵达唐国。'),true);assert.equal(P.mapArrivalViolation(s,'你来到晋国。'),false);const now=C.gameTimeMinutes(s.元数据.时间);T.settleActionTime(s,{action_time:{tier:'一时辰'}},{timeActionId:'prep'},null,false,false);assert.equal(C.gameTimeMinutes(s.元数据.时间)-now,120);assert.equal(s.角色.位置.locationId,'liuchao.location.jiankang');});
