import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,readFile,writeFile,mkdir,rm}from'node:fs/promises';import{resolve,join}from'node:path';import{compileContentPacks}from'../scripts/content-packs.mjs';import{loadTs}from'./loadTs.mjs';
const root=resolve(import.meta.dirname,'..');
const fixture=async fn=>{const dir=await mkdtemp(join(root,'_newbot_tmp/p1-pack-test-'));await mkdir(join(dir,'new'));const m={schemaVersion:1,id:'acceptance.new',contracts:[],drafts:[],statuses:[],stages:[],overlays:[],questLines:[],entities:[]};const save=async()=>writeFile(join(dir,'new/manifest.json'),JSON.stringify(m));try{await save();await fn({dir,m,save,file:async(n,v)=>writeFile(join(dir,'new',n),JSON.stringify(v)),compile:()=>compileContentPacks({packsDir:dir})});}finally{await rm(dir,{recursive:true,force:true});}};
test('new JSON-only pack registers a real contract without editing TypeScript or a manual import list',async()=>fixture(async({m,file,save,compile})=>{const c=JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qingyu/f14.json')));c.meta.id='acceptance.new.json-only';m.contracts=['battle.json'];await file('battle.json',c);await save();const out=await compile();assert.equal(out.contracts[0].meta.id,'acceptance.new.json-only');const registry=await loadTs('../src/modules/sceneModule/contracts/registry.ts');assert.equal(registry.sceneContractForEvent('lcq.event.slay_dragon',{},registry.registerSceneContracts(out.contracts)).meta.id,c.meta.id);}));
test('bad reference cannot silently produce a pack',async()=>fixture(async({m,file,save,compile})=>{const c=JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qingyu/f14.json')));c.meta.hook.eventId='unknown.event';m.contracts=['battle.json'];await file('battle.json',c);await save();await assert.rejects(compile,/missing event/);}));
test('unresolved author draft cannot become playable by listing it as active',async()=>fixture(async({m,file,save,compile})=>{const c=JSON.parse(await readFile(join(root,'src/modules/sceneModule/contracts/f14.draft.json')));m.contracts=['battle.json'];await file('battle.json',c);await save();await assert.rejects(compile,/unresolved contract/);}));
test('path traversal and duplicate IDs fail closed',async()=>fixture(async({m,file,save,compile})=>{m.texts='../private.json';await save();await assert.rejects(compile,/unsafe asset path/);delete m.texts;m.entries='entries.json';await file('entries.json',[{id:'same'},{id:'same'}]);await save();await assert.rejects(compile,/duplicate id/);}));
test('playtest inheritance is acyclic and end event belongs to end stage',async()=>fixture(async({m,file,save,compile})=>{m.playtests='playtests.json';await file('playtests.json',[{id:'a',extends:'b'},{id:'b',extends:'a'}]);await save();await assert.rejects(compile,/inheritance cycle/);const p={id:'a',kind:'test',extensionKey:'test',startModId:'lcq.stage_01',endModId:'lcq.stage_01',endEventId:'lcq.event.slay_dragon',eventIds:[]};await file('playtests.json',[p]);await assert.rejects(compile,/wrong stage/);}));
test('JSON migration retains existing save kinds, scopes, entries and opening text',async()=>{const out=await compileContentPacks();const q=out.playtests.find(p=>p.id==='qingyu');assert.equal(q.kind,'qingyu-demo-v1');assert.equal(q.eventIds.length,18);assert.equal(out.playtests.find(p=>p.id==='nanhuang-2').endEventId,'lcq.event.shanghou_cures_ice_gu');assert.ok(out.texts['qingyu.opening'].startsWith('雷光是紫色的。'));assert.equal(out.entries.find(p=>p.id==='qingyu').route,'/qingyu-opening-playtest');const reg=await loadTs('../src/modules/sceneModule/contracts/registry.ts');assert.equal(reg.SCENE_CONTRACTS.length,23/* 2026-12-30 秦第三幕两场战斗 +2 */);assert.deepEqual(reg.SCENE_CONTRACT_DRAFTS,[]);});
test('mistyped old-save action alias and unsafe completion rewrite fail closed',async()=>fixture(async({m,file,save,compile})=>{const c=JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qingyu/f14.json')));m.contracts=['battle.json'];c.meta.hook.compatibleActionIds=['unknown_action'];await file('battle.json',c);await save();await assert.rejects(compile,/invalid compatible action/);delete c.meta.hook.compatibleActionIds;c.meta.hook.completionSceneByOutcome={win:{id:'rewritten_action'}};await file('battle.json',c);await assert.rejects(compile,/unsafe completion override/);}));
test('playtest stage prose applies only to an explicit matching isolated marker',async()=>{const {overlayPackPlaytestOpening}=await loadTs('../src/modules/contentPacks/index.ts');const stage=JSON.parse(await readFile(join(root,'src/modules/scenarioMods/builtins/data/lcq.stage_02.json')));assert.equal(overlayPackPlaytestOpening(stage,{}),stage);assert.equal(overlayPackPlaytestOpening(stage,{清羽记开局:{kind:'qingyu-demo-v1'}}).scenario.opening.text,(await compileContentPacks()).texts['qingyu.stage02.opening']);});
test('a prepare action cannot be registered as a legacy battle completion alias',async()=>fixture(async({m,file,save,compile})=>{const c=JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qingyu/f06.json')));m.contracts=['battle.json'];c.meta.hook.eventId='lcq.event.enter_dong_with_migu';c.meta.hook.actionId='follow_migu_and_map_slave_routes';/* 04b 并步后海神殿这拍没有准备步了，改借本关保留两步的拍做反例 */const stage=JSON.parse(await readFile(join(root,'src/modules/scenarioMods/builtins/data/lcq.stage_04b_lingfei_baiyi_crisis.json')));c.meta.hook.compatibleActionIds=[stage.scenario.events.find(e=>e.id===c.meta.hook.eventId).playerCompletionContract.actions.find(a=>a.kind==='prepare').id];await file('battle.json',c);await save();await assert.rejects(compile,/invalid compatible action/);}));
test('stage text/number references resolve before schema validation and missing/mixed references fail closed', async () => fixture(async ({m,file,save,compile}) => {
  const stage = JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qin/stage-qin-xianyang.json')));
  const texts = JSON.parse(await readFile(join(root,'src/modules/contentPacks/packs/qin/qin-texts.json')));
  m.stages=['stage.json']; m.texts=['texts.json'];
  await file('texts.json',texts); await save();
  const original=stage.scenario.opening.text;
  stage.scenario.opening.text={$text:'missing'}; await file('stage.json',stage);
  await assert.rejects(compile,/invalid \$text reference/);
  stage.scenario.opening.text={...original, extra:'not allowed'}; await file('stage.json',stage);
  await assert.rejects(compile,/invalid \$text reference/);
  stage.scenario.opening.text=original; await file('stage.json',stage);
  const out=await compile();
  assert.equal(out.stages[0].scenario.opening.text,texts[original.$text]);
  assert.equal(out.stages[0].scenario.events[0].playerCompletionContract.actions[0].timeCost,1);
}));

test('held subject rules copy contract labels, accept optional anchors and reject unknown items or missing anchors',async()=>{
 const {cp,mkdtemp,readFile,writeFile,rm}=await import('node:fs/promises');
 const dir=await mkdtemp(join(root,'_newbot_tmp/pr1-letter-packs-'));
 try{
  await cp(join(root,'src/modules/contentPacks/packs'),dir,{recursive:true});
  const path=join(dir,'qingyu/held-actions.json'),original=JSON.parse(await readFile(path,'utf8'));
  const compile=()=>compileContentPacks({packsDir:dir});
  const set=async rule=>writeFile(path,JSON.stringify([rule]));
  let out=await compile(),rule=out.heldActions[0];
  const contract=out.stages.flatMap(s=>s.scenario.events||[]).find(e=>e.id===rule.eventId)
   || JSON.parse(await readFile(join(root,'src/modules/scenarioMods/builtins/data/lcq.stage_05b.json'),'utf8')).scenario.events.find(e=>e.id===rule.eventId);
  assert.equal(rule.label,contract.playerCompletionContract.actions.find(a=>a.id===rule.actionId).label);
  assert.equal(rule.subject.itemId,'lcq.item.crow_bamboo_tube');
  assert.equal(rule.grantsPreparation,contract.playerCompletionContract.actions.find(a=>a.id===rule.actionId).grantsPreparation);
  const metadataInSource={...original[0],grantsPreparation:'blank_letter_confirmed'};await set(metadataInSource);await assert.rejects(compile,/invalid held action/,'preparation remains compiler metadata, not an author rule field');
  const badItem=structuredClone(original[0]);badItem.subject.itemId='missing.item';await set(badItem);await assert.rejects(compile,/invalid held action/);
  const missing=structuredClone(original[0]);delete missing.eventId;delete missing.actionId;await set(missing);await assert.rejects(compile,/invalid held action/);
  const actionOnly=structuredClone(original[0]);delete actionOnly.eventId;actionOnly.id='held.test.action-only';await set(actionOnly);out=await compile();assert.equal(out.heldActions[0].label,rule.label);
  const eventOnly=structuredClone(original[0]);delete eventOnly.actionId;eventOnly.intentLabelId='text.obj.ningyu.y5_rejoin';await set(eventOnly);out=await compile();assert.equal(out.heldActions[0].label,out.texts[eventOnly.intentLabelId]);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test('heldActions and timeline compile together in the same catalog',async()=>{
 const out=await compileContentPacks();
 assert.ok(Array.isArray(out.heldActions)&&out.heldActions.length>0,'heldActions missing from compiled catalog');
 assert.ok(out.timeline&&Array.isArray(out.timeline.inserts)&&out.timeline.inserts.length>0,'timeline inserts missing from compiled catalog');
 assert.equal(out.heldActions[0].subject.itemId,'lcq.item.crow_bamboo_tube');
 assert.equal(out.timeline.inserts[0].id,'qingyu.insert.grassland_four_years');
 assert.equal(out.timeline.canonPresentYear,220);
});
