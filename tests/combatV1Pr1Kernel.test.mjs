// 回合制战斗 V1 · PR1（内核放开与旧档兼容）：
// 1) combat.turnMenu 配置底座经 registry 登记校验、由 numbers.ts 读；
// 2) 合同升兼容版本时 alignContract 留住玩家没确认的一手／收场选项；
// 3) 仓库里现有的三份真机战中存档，读档 → 接着打一手，拍数、骰位、气血、待确认动作接得上。
//    f03-before、f06-mid-beat18 是整份存档，走宿主链路；f09-stuck-beat25 只有战斗状态和气血（不是整份存档），走内核结算。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadTs} from './loadTs.mjs';
import {readSaveFixture} from './advanceToScene.mjs';
import {referencePlan} from '../scripts/combat-reference-plan.mjs';
globalThis.location={search:'?sceneModule=on',hostname:'localhost'};
const host=await loadTs('../src/modules/sceneModule/host/controller.ts'),ext=await loadTs('../src/modules/sceneModule/host/ext.ts');
const registry=await loadTs('../src/modules/sceneModule/contracts/registry.ts'),core=await loadTs('../src/modules/sceneModule/index.ts');
const {sceneContext}=await loadTs('../src/modules/sceneModule/host/factors.ts');
const numbers=await loadTs('../src/modules/sceneModule/numbers.ts');
const {validateAgainstRegistry,FIELD_SPECS}=await loadTs('../src/modules/sceneModule/numbersRegistry.ts');
const {GAME_NUMBERS,turnMenuConfig,applyGameNumbers}=numbers;
const {CONTENT_PACKS}=await loadTs('../src/modules/contentPacks/index.ts');
const read=path=>JSON.parse(readFileSync(new URL(path,import.meta.url),'utf8'));
const F03='./fixtures/playtest-08e0/f03-before.json',F06='./fixtures/playtest-08e0/f06-mid-beat18.json',F09='./fixtures/playtest-6ccb/f09-stuck-beat25.json';

function harness(save,reply){
 const h={save,asked:0,persisted:0};
 h.deps={persist:async s=>{h.persisted++;h.save=structuredClone(s);},askIntent:async()=>{h.asked++;return JSON.stringify({...reply,inputClass:'action'});},askNarrative:async()=>''};
 return h;
}
const active=h=>ext.activeScene(h.save);
const hpOf=h=>structuredClone(h.save.角色.属性.气血);
/** 同一份存档、同一手，内核单独算一遍：这一拍该扣主角多少气血（按上限比例）。 */
function expectedHp(save,c,state,plan,text){
 const out=core.confirmAction(c,structuredClone(state),plan,sceneContext(save,c,text)),pc=c.parties.find(p=>p.player).id,hp=save.角色.属性.气血;
 return {state:out.state,hp:Math.max(0,hp.当前-Math.round(hp.上限*(out.state.hpLoss?.[pc]||0)))};
}
/** 临时把仓库里的合同升一个兼容版本（可顺手换打法），测完原样放回。 */
async function withBumped(contractId,patch,fn){
 const c=registry.sceneContractById(contractId),meta=structuredClone(c.meta);
 Object.assign(c.meta,{version:meta.version+1,compatibleStateVersions:[...(meta.compatibleStateVersions||[]),meta.version],...patch});
 try{return await fn(c,meta);}finally{c.meta=meta;}
}

test('配置底座：combat.turnMenu 在 numbers-combat.json，合并件已重新生成，turnMenuConfig() 读到的就是它；两项拍板开关默认开', ()=>{
 const pack=read('../mod-kit/numbers-combat.json').combat.turnMenu;
 assert.deepEqual(read('../mod-kit/game-numbers.qingyu.json').combat.turnMenu,pack,'兼容合并件与分包一致');
 assert.deepEqual(turnMenuConfig(),pack);assert.equal(turnMenuConfig(),GAME_NUMBERS.combat.turnMenu,'热改后读到的是同一个对象');
 assert.equal(pack.lockMovesInCombat,true,'四招战前配好、开战后锁定（用户 2026-12-30 定）');
 assert.equal(pack.showEnemyIntent,true,'显示敌方下回合意图倾向（用户 2026-12-30 定）');
 assert.deepEqual(Object.keys(pack.randomEncounter.difficulty),Object.keys(GAME_NUMBERS.difficulty.presets),'随机遇敌三档与难度预设同名');
 for(const move of pack.fallbackMoves)assert.ok(pack.profiles[move.profile],move.id);
 assert.ok(pack.profiles[pack.sceneSpecial.profile]);
 for(const key of ['slots','equipSlots','lockMovesInCombat','showEnemyIntent','profiles','fallbackMoves','sceneSpecial.slot','sceneSpecial.profile','proficiency.step','proficiency.perStep','proficiency.cap','randomEncounter.playMode','randomEncounter.difficulty'])
  assert.ok(FIELD_SPECS.some(spec=>spec.path==='combat.turnMenu.'+key&&spec.required&&spec.section==='combat'),key+' 已登记');
});

test('配置底座：registry 挡住缺字段、类型错、引用对不上的 turnMenu', ()=>{
 const base=()=>structuredClone(GAME_NUMBERS),errs=edit=>{const tree=base();edit(tree.combat.turnMenu,tree);return validateAgainstRegistry(tree,'cold').join('\n');};
 assert.equal(errs(()=>{}),'');
 assert.match(errs((_,tree)=>{delete tree.combat.turnMenu;}),/缺字段：combat\.turnMenu\.slots/);
 assert.match(errs(t=>{delete t.showEnemyIntent;}),/缺字段：combat\.turnMenu\.showEnemyIntent/);
 assert.match(errs(t=>{t.lockMovesInCombat='yes';}),/combat\.turnMenu\.lockMovesInCombat 须为 bool/);
 assert.match(errs(t=>{t.equipSlots=t.slots+1;}),/equipSlots 不得超过 slots/);
 assert.match(errs(t=>{t.fallbackMoves.pop();}),/fallbackMoves 至少要有 equipSlots/);
 assert.match(errs(t=>{t.fallbackMoves[0].profile='nope';}),/fallbackMoves\[0\]\.profile=nope 不在 combat\.turnMenu\.profiles/);
 assert.match(errs(t=>{t.fallbackMoves[1].id=t.fallbackMoves[0].id;}),/补位招重复/);
 assert.match(errs(t=>{t.fallbackMoves[0].target='everyone';}),/fallbackMoves\[0\]\.target 须为/);
 assert.match(errs(t=>{t.profiles.basic.magnitude=4;}),/profiles\.basic\.magnitude 须为/);
 assert.match(errs(t=>{t.fallbackMoves[0].profile=['basic'];}),/fallbackMoves\[0\]\.profile=basic 不在 combat\.turnMenu\.profiles/,'档位名须是字符串：数组转成字符串后碰巧同名也不收');
 assert.match(errs(t=>{t.profiles.basic.magnitude='2';}),/profiles\.basic\.magnitude 须为/);
 assert.match(errs(t=>{t.profiles.basic.qiCostRatio=2;}),/profiles\.basic\.qiCostRatio 须为零到一之间的比例/);
 assert.match(errs(t=>{t.profiles.basic.qiCostRatio=-0.5;}),/profiles\.basic\.qiCostRatio 须为零到一之间的比例/);
 assert.equal(errs(t=>{t.profiles.basic.qiCostRatio=1;}),'');assert.equal(errs(t=>{t.profiles.basic.qiCostRatio=0.5;}),'');
 assert.match(errs(t=>{t.slots=0;}),/combat\.turnMenu\.slots 须为正数/);
 assert.match(errs(t=>{t.equipSlots=-1;}),/combat\.turnMenu\.equipSlots 不得为负/);
 assert.match(errs(t=>{t.proficiency.step=0;}),/proficiency\.step 须为正数/);
 assert.match(errs(t=>{t.proficiency.perStep=-1;}),/proficiency\.perStep 不得为负/);
 assert.match(errs(t=>{t.proficiency.cap=-1;}),/proficiency\.cap 不得为负/);
 assert.match(errs(t=>{t.sceneSpecial.slot=0;}),/sceneSpecial\.slot 须为正数/);
 // 出力档认代码里的权威取值，不认加价表的键：冷启动把加价表和招式档位一起改掉也不放行
 for(const bad of [4,0,-1])assert.match(errs((t,tree)=>{tree.sceneDefaults.pricing.premium[String(bad)]=0;t.profiles.basic.magnitude=bad;}),/profiles\.basic\.magnitude 须为出力档/,`加价表里添了 ${bad} 档也不收`);
 for(const ok of core.MAGNITUDES)assert.equal(errs(t=>{t.profiles.basic.magnitude=ok;}),'');
 assert.equal(core.validateMove(registry.sceneContractById('combat.f06.merfolk'),core.beginScene(registry.sceneContractById('combat.f06.merfolk')).state,{formatVersion:1,beat:1,goal:'repel',magnitude:4},{factors:0,playerDefense:0}).code,'bad_format','点选单子认的是同一份');
 assert.match(errs(t=>{t.profiles.basic.usesPerBattle=-1;}),/profiles\.basic\.usesPerBattle/);
 assert.match(errs(t=>{t.profiles.basic.damage=9;}),/未知字段：combat\.turnMenu\.profiles\.basic\.damage/);
 assert.match(errs(t=>{t.sceneSpecial.slot=t.slots+1;}),/sceneSpecial\.slot 不得超过 slots/);
 assert.match(errs(t=>{t.sceneSpecial.profile='nope';}),/sceneSpecial\.profile=nope/);
 assert.match(errs(t=>{t.randomEncounter.playMode='auto';}),/randomEncounter\.playMode 须为 dialogue_dice\/turn_menu 之一/);
 assert.match(errs(t=>{delete t.randomEncounter.difficulty.严苛;}),/randomEncounter\.difficulty 的键须与 difficulty\.presets 一致/);
 assert.match(errs(t=>{t.randomEncounter.difficulty.标准.chanceMul=-1;}),/difficulty\.标准\.chanceMul/);
});

test('配置底座：两项开关可热改，改坏了整份拒绝', ()=>{
 try{
  applyGameNumbers({combat:{turnMenu:{lockMovesInCombat:false,showEnemyIntent:false}}});
  assert.equal(turnMenuConfig().lockMovesInCombat,false);assert.equal(turnMenuConfig().showEnemyIntent,false);
  assert.throws(()=>applyGameNumbers({combat:{turnMenu:{equipSlots:turnMenuConfig().slots+1}}}),/LCQ-NUM-008/);
  assert.equal(turnMenuConfig().equipSlots,read('../mod-kit/numbers-combat.json').combat.turnMenu.equipSlots);
 }finally{applyGameNumbers({combat:{turnMenu:{lockMovesInCombat:true,showEnemyIntent:true}}});}
});

test('旧档一 · 真机 F03 开局（合同已从第 5 版升到兼容的新版，档里留着一手没确认）：读档直接点确认——那一手留着、预览按新合同重出、不掷骰；再确认才结算，拍数、骰位、气血接得上', async()=>{
 const h=harness(await readSaveFixture(F03)),c=registry.sceneContractById('combat.f03.mountain_stream_fog');
 const raw=read(F03).payload.saves[0].存档数据.系统.扩展[ext.SCENE_HOST_KEY].active;
 assert.equal('playMode' in raw.state,false,'这份档存下时还没有「打法」标记');
 assert.ok(raw.state.contractVersion<c.meta.version&&c.meta.compatibleStateVersions.includes(raw.state.contractVersion),'档里的合同版本比现行旧，且在兼容名单里');
 const a0=structuredClone(active(h)),hp0=hpOf(h);
 assert.equal(a0.state.playMode,'dialogue_dice','读档时按当时唯一的打法补上');
 assert.equal(a0.state.beat,1);assert.deepEqual(a0.state.cursors,{action:0,defense:0});
 assert.equal(a0.pending.by,'model');assert.equal(a0.pending.text,'我协助武二郎击退鬼王峒武士');
 // 第一次确认：只对齐合同，不结算
 await host.confirmSceneAction(h.save,h.deps);
 const a1=active(h);
 assert.equal(a1.state.contractVersion,c.meta.version);assert.equal(a1.state.playMode,'dialogue_dice');
 assert.deepEqual({...a1.pending,preview:null},{...a0.pending,preview:null},'待确认的一手原样留着：计划、原话、来源、预览时的骰位');
 assert.deepEqual(a1.pending.preview,core.previewAction(c,a1.state,a1.pending.plan,sceneContext(h.save,c,a1.pending.text)),'预览是按现行合同重出的');
 assert.match(a1.notice,/再确认一次/);
 assert.equal(a1.state.beat,1);assert.deepEqual(a1.state.cursors,a0.state.cursors);assert.deepEqual(a1.state.counters,a0.state.counters);
 assert.deepEqual({...a1.state,contractVersion:0},{...a0.state,contractVersion:0},'除合同版本号外战斗状态一字不动');
 assert.deepEqual(hpOf(h),hp0);assert.equal(h.asked,0,'不重新问模型');
 // 第二次确认：按留下的那一手结算
 const want=expectedHp(h.save,c,a1.state,a1.pending.plan,a1.pending.text);
 await host.confirmSceneAction(h.save,h.deps);
 const a2=active(h);
 assert.equal(a2.state.status,'engaged');assert.equal(a2.state.beat,2,'拍数 1 → 2');
 assert.equal(a2.state.cursors.action,1,'玩家检定骰位 0 → 1');
 assert.deepEqual(a2.state.cursors,want.state.cursors,'防御骰位与内核单算一致');assert.ok(a2.state.cursors.defense>0);
 assert.deepEqual(a2.state.counters,want.state.counters);assert.equal(a2.state.counters.actions,1);
 assert.equal(a2.state.seed,a0.state.seed);assert.deepEqual(a2.state.tracks,want.state.tracks);
 assert.deepEqual(hpOf(h),{...hp0,当前:want.hp},'气血按这一拍挨的打扣，上限不动');
 assert.equal(a2.pending,null);assert.equal(a2.last.playerText,a0.pending.text);assert.equal(a2.last.result.beat,1);assert.equal(a2.last.result.index,0);
 assert.equal(h.asked,0);
});

test('旧档二 · 真机 F06 第 18 拍（档里没有待确认动作）：读档说一手、确认——拍数 18 → 19、骰位顺着往下走、气血按挨的打扣；同一份档重放结果一样', async()=>{
 const reply={goal:'repel',claim:{magnitude:1,scope:'single',targets:['merfolk']},levers:[]};
 const play=async()=>{
  const h=harness(await readSaveFixture(F06),reply),c=registry.sceneContractById('combat.f06.merfolk'),a0=structuredClone(active(h)),hp0=hpOf(h);
  assert.equal(a0.state.contractVersion,c.meta.version,'这份档的合同版本就是现行版本');
  assert.equal(a0.state.playMode,'dialogue_dice');assert.equal(a0.state.beat,18);assert.deepEqual(a0.state.cursors,{action:17,defense:29});assert.equal(a0.pending,null);
  await host.submitSceneInput(h.save,'我挥刀制服鲛人',h.deps);
  const a1=active(h);
  assert.equal(a1.pending.cursor,17);assert.equal(a1.state.beat,18);assert.deepEqual(a1.state.cursors,a0.state.cursors,'出预览不动骰位');assert.deepEqual(hpOf(h),hp0);
  const want=expectedHp(h.save,c,a1.state,a1.pending.plan,a1.pending.text);
  await host.confirmSceneAction(h.save,h.deps);
  const a2=active(h);
  assert.equal(a2.state.status,'engaged');assert.equal(a2.state.beat,19);assert.equal(a2.state.cursors.action,18);
  assert.deepEqual(a2.state.cursors,want.state.cursors);assert.ok(a2.state.cursors.defense>a0.state.cursors.defense);
  assert.equal(a2.state.counters.actions,a0.state.counters.actions+1);assert.deepEqual(a2.state.counters,want.state.counters);
  assert.equal(a2.state.seed,a0.state.seed);assert.equal(a2.state.playMode,'dialogue_dice');
  assert.deepEqual(hpOf(h),{...hp0,当前:want.hp});
  assert.equal(a2.pending,null);assert.equal(a2.choice,null);assert.equal(a2.last.result.beat,18);assert.equal(a2.last.result.index,17);
  return {state:a2.state,hp:hpOf(h),result:a2.last.result};
 };
 assert.deepEqual(await play(),await play());
});

test('旧档二 · 同一份 F06 档，合同后来升了兼容版本并改成 turn_menu：这场仍按档里记的打法打完，一手说到一半也不丢', async()=>{
 await withBumped('combat.f06.merfolk',{playMode:'turn_menu'},async c=>{
  assert.deepEqual(core.lintContract(c).errors,[],'换成 turn_menu 的 F06 过 lint');
  const reply={goal:'repel',claim:{magnitude:1,scope:'single',targets:['merfolk']},levers:[]};
  const h=harness(await readSaveFixture(F06),reply);
  // 先在旧版本下说好一手（档里留下待确认动作），再换合同
  const old=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;
  old.pending={plan:{goal:'repel',magnitude:1,scope:'single',targets:['merfolk'],levers:[],cash:[],text:'我挥刀制服鲛人'},text:'我挥刀制服鲛人',preview:{stale:true},by:'model',dropped:[],cursor:old.state.cursors.action};
  const hp0=hpOf(h);
  await host.confirmSceneAction(h.save,h.deps);
  const a1=active(h);
  assert.equal(a1.state.contractVersion,c.meta.version);assert.equal(a1.state.playMode,'dialogue_dice','打法跟存档走，不跟合同走');
  assert.equal(a1.pending.text,'我挥刀制服鲛人');assert.equal(a1.pending.cursor,17);assert.notDeepEqual(a1.pending.preview,{stale:true});
  assert.equal(a1.state.beat,18);assert.deepEqual(a1.state.cursors,{action:17,defense:29});assert.deepEqual(hpOf(h),hp0);
  const want=expectedHp(h.save,c,a1.state,a1.pending.plan,a1.pending.text);
  await host.confirmSceneAction(h.save,h.deps);
  const a2=active(h);
  assert.equal(a2.state.beat,19);assert.deepEqual(a2.state.cursors,want.state.cursors);assert.equal(a2.state.playMode,'dialogue_dice');
  assert.deepEqual(hpOf(h),{...hp0,当前:want.hp});assert.equal(h.asked,0);
  // 说话和点选两条路在这场里都照旧收
  await host.submitSceneInput(h.save,'我挥刀制服鲛人',h.deps);assert.equal(active(h).pending.by,'model');
  assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,beat:19,goal:'repel',targets:['merfolk']},h.deps),{ok:true});
 });
 assert.equal(registry.sceneContractById('combat.f06.merfolk').meta.playMode,undefined,'测完合同原样放回');
});

test('收场选项等确认时合同升了兼容版本（F06 真机档做底，换上带收场选项的合同重新开打，不是真机现场）：选项留着；新合同里已经没有的选项才清掉', async()=>{
 const withChoice=CONTENT_PACKS.contracts.map(row=>registry.sceneContractById(row.meta.id)).find(c=>c&&core.playerChoicesOf(c).length);
 assert.ok(withChoice,'仓库里有带收场选项的合同');
 const choice=core.playerChoicesOf(withChoice)[0];
 const setup=async()=>{
  const h=harness(await readSaveFixture(F06)),a=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;
  a.contractId=withChoice.meta.id;a.state=core.beginScene(withChoice).state;a.pending=null;
  assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,choiceId:choice.id},h.deps),{ok:true});
  return h;
 };
 const kept=await setup(),stored=structuredClone(active(kept).choice);
 await withBumped(withChoice.meta.id,{},async c=>{
  await host.confirmSceneChoice(kept.save,kept.deps);
  assert.deepEqual(active(kept).choice,stored,'对齐合同不丢收场选项');assert.equal(active(kept).state.contractVersion,c.meta.version);assert.equal(active(kept).state.status,'engaged','这一次只对齐，不结算');
 });
 const gone=await setup();gone.save.系统.扩展[ext.SCENE_HOST_KEY].active.choice.choiceId='removed_choice';
 await withBumped(withChoice.meta.id,{},async()=>{
  await host.confirmSceneChoice(gone.save,gone.deps);
  assert.equal(active(gone).choice,null);assert.match(active(gone).notice,/请重新输入/);
 });
});

test('收场选项等确认时合同升了兼容版本，同一个选项换了确认文案和去向的结局：确认卡按新合同重填（选项 id 不变、提示再确认一次），再确认按新合同执行', async()=>{
 const withChoice=CONTENT_PACKS.contracts.map(row=>registry.sceneContractById(row.meta.id)).find(c=>c&&core.playerChoicesOf(c).length);
 const row=core.playerChoicesOf(withChoice)[0],before={...row};
 const h=harness(await readSaveFixture(F06)),a=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;
 a.contractId=withChoice.meta.id;a.state=core.beginScene(withChoice).state;a.pending=null;
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,choiceId:row.id},h.deps),{ok:true});
 const stored=structuredClone(active(h).choice);
 assert.deepEqual(stored,{choiceId:before.id,label:before.label,confirmText:before.confirmText,endingId:before.endingId});
 try{
  await withBumped(withChoice.meta.id,{},async c=>{
   Object.assign(row,{label:'新的选项名',confirmText:'新的确认文案',endingId:'lcq.ending.test.renamed'});
   assert.deepEqual(core.lintContract(c).errors,[],'换了文案和结局的合同过 lint');
   await host.confirmSceneChoice(h.save,h.deps);
   const a1=active(h);
   assert.deepEqual(a1.choice,{choiceId:before.id,label:'新的选项名',confirmText:'新的确认文案',endingId:'lcq.ending.test.renamed'},'确认卡上是新合同的文案和结局，选项 id 不变');
   assert.match(a1.notice,/再确认一次/);assert.equal(a1.state.contractVersion,c.meta.version);assert.equal(a1.state.status,'engaged','这一次只对齐，不结算');
   const shown=a1.choice.endingId;
   await host.confirmSceneChoice(h.save,h.deps);
   const closed=h.save.系统.扩展[ext.SCENE_HOST_KEY];
   assert.equal(closed.active,null,'第二次确认才收场');
   assert.equal(closed.history.at(-1).endingId,shown,'执行的结局就是确认卡上显示的那个');
   assert.equal(closed.history.at(-1).state.outcome.choiceId,before.id);
  });
 }finally{Object.assign(row,before);}
});

test('F13 这类写了统一战败结局的合同升了兼容版本、收场选项自己的去向又改成别的：确认卡上显示的就是收场实际落的结局，再确认写进历史的是同一个', async()=>{
 const c0=registry.sceneContractById('combat.f13.ghost_king_final'),row=core.playerChoicesOf(c0)[0],before={...row},unified=c0.defeat.outcome.endingId;
 assert.equal(c0.defeat.outcome.type,'ending');assert.ok(unified);
 const h=harness(await readSaveFixture(F06)),a=h.save.系统.扩展[ext.SCENE_HOST_KEY].active;
 a.contractId=c0.meta.id;a.state=core.beginScene(c0).state;a.pending=null;
 assert.deepEqual(await host.submitSceneMove(h.save,{formatVersion:1,choiceId:row.id},h.deps),{ok:true});
 try{
  await withBumped(c0.meta.id,{},async c=>{
   row.endingId='lcq.ending.fail.combat';assert.notEqual(row.endingId,unified);
   assert.deepEqual(core.lintContract(c).errors,[],'换了选项去向的合同过 lint');
   await host.confirmSceneChoice(h.save,h.deps);
   const a1=active(h);
   assert.equal(a1.state.status,'engaged','这一次只对齐，不结算');assert.match(a1.notice,/再确认一次/);
   assert.equal(a1.choice.endingId,unified,'确认卡上是合同统一战败结局，不是选项自己写的那个');
   await host.confirmSceneChoice(h.save,h.deps);
   const closed=h.save.系统.扩展[ext.SCENE_HOST_KEY];
   assert.equal(closed.active,null,'第二次确认才收场');
   assert.equal(closed.history.at(-1).endingId,unified,'写进历史的结局和确认卡上的一致');
   assert.equal(closed.history.at(-1).state.outcome.choiceId,before.id);
  });
 }finally{Object.assign(row,before);}
});

test('旧档三 · 真机 F09 第 25 拍战斗状态（只有状态和气血，不是整份存档）：补上打法后接着结算一手——骰位 24 → 25，主角已倒下所以当拍判负、敌方不再出手，气血不再扣', ()=>{
 const fx=read(F09).f09Stuck,c=registry.sceneContractById('combat.f09.yinsha');
 assert.equal(fx.active.contractVersion,c.meta.version);assert.equal('playMode' in fx.active,false);
 const wrapped={系统:{扩展:{[ext.SCENE_HOST_KEY]:{version:1,active:{state:structuredClone(fx.active),pending:null,choice:null},history:[],stall:{}}}}};
 const state=ext.readExt(wrapped).active.state;
 assert.equal(state.playMode,'dialogue_dice');assert.deepEqual({...state,playMode:undefined},{...fx.active,playMode:undefined},'读出来只多了打法一项');
 assert.equal(state.beat,25);assert.deepEqual(state.cursors,{action:24,defense:1});assert.equal(fx.hp.当前,1);
 const plan=referencePlan(c,state,{factors:0,playerDefense:0});assert.ok(plan);
 const run=()=>core.confirmAction(c,structuredClone(state),plan,{factors:0,playerDefense:0});
 const out=run();
 assert.equal(out.result.beat,25);assert.equal(out.result.index,24);
 assert.deepEqual(out.state.cursors,{action:25,defense:1},'玩家骰位走一格，敌方没再掷');
 assert.equal(out.state.counters.actions,fx.active.counters.actions+1);assert.equal(out.state.counters.defenseRolls,fx.active.counters.defenseRolls);
 assert.equal(out.state.status,'decided');assert.equal(out.state.outcome.kind,'lose');assert.equal(out.state.beat,25,'当拍分出胜负，不再进下一拍');
 assert.deepEqual(out.state.hpLoss||{},{},'没有新的气血损失要写回');assert.equal(out.state.playMode,'dialogue_dice');
 assert.deepEqual(run(),out,'同一份状态重放结果一样');
});
