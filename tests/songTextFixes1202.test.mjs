// 2026-12-02 总策划代定：宋线两处文案纠错。
// 1) s12_06 好水川：我方是星月湖（程宗扬率左翼截堵），对手是宋军龙卫第一军，桑怿是敌方指挥使、战死在本场；
//    原按钮「支援龙卫第一军抗敌」把敌我写反了。
// 2) s12_12 城门：输档（s12_10 打输）必达句写明火攻没能退敌；赢档不变。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
const packs=await loadTs('../src/modules/contentPacks/index.ts');
const NV=await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const STAGE='lcq.stage_12_jiangzhou_counterwar';
const raw=await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`,import.meta.url),'utf8');
const mod=packs.applyContentPackOverlays(JSON.parse(raw));
const byId=new Map(mod.scenario.events.map(e=>[e.id,e]));
const RAIL=new Map((await readFile(new URL('../src/modules/contentPacks/packs/song/rails.generated.json',import.meta.url),'utf8').then(JSON.parse)).flatMap(x=>x.contracts||[]).map(c=>[c.eventId,c.mustReach]));
const FLAG='scene.song_s12_10.result';
const view=(event,flags)=>{const r={flags,completedEventIds:[],events:[]};return NV.resolveScenarioEventNarrative(event,flags,undefined,r,{世界:{状态:{剧本模组:r}}});};

test('s12_06 好水川：敌我按原著（星月湖围歼宋军龙卫第一军）',()=>{
 const e=byId.get('lcq.event.s12_06_dragon_guard_routs');assert.ok(e);
 const reach='好水川一战，程宗扬率左翼截堵宋军，中路斯明信与卢景联手斩杀宋军龙卫第一军指挥使桑怿，龙卫第一军溃败。';
 assert.equal(e.objective,'配合围歼龙卫第一军');
 const [a]=e.playerCompletionContract.actions;
 assert.equal(a.label,'配合围歼龙卫第一军');
 assert.equal(a.actionText,'我率左翼配合星月湖中路，截堵并击溃宋军龙卫第一军。');
 assert.equal(e.description,'星月湖在好水川以铁丝网分割宋军，斯明信与卢景联手斩杀宋军龙卫第一军指挥使桑怿，龙卫第一军溃败，宋军前线被撕开缺口。');
 assert.equal(e.axisBeat,reach);
 assert.equal(RAIL.get(e.id),reach,'rail 必达句跟 axisBeat 一致');
 assert.ok(!raw.includes('支援龙卫第一军'),'全关数据不再出现「支援龙卫第一军」');
 assert.ok(!JSON.stringify(mod).includes('支援龙卫第一军'),'套完内容包后也不出现');
});

test('s12_12 城门：输档必达句写明火攻没能退敌，赢档不变',()=>{
 const e=byId.get('lcq.event.s12_12_gate_fire');assert.ok(e);
 // 改前值取自 25d5f269
 const WIN_DESC='星月湖以水泥门闸和滚油火攻消灭冲车部队，江州守城取得关键胜势。';
 const WIN_REACH='星月湖军以水泥门闸和滚油火攻，消灭进入城门洞的宋军冲车部队。';
 assert.equal(e.description,WIN_DESC);assert.equal(e.axisBeat,WIN_REACH);assert.equal(RAIL.get(e.id),WIN_REACH);
 for(const flags of [{[FLAG]:'win'},{}]){const v=view(e,flags);assert.equal(v.axisBeat,WIN_REACH);assert.equal(v.mustReach,undefined);}
 const lose=view(e,{[FLAG]:'lose'});
 for(const s of [lose.axisBeat,lose.mustReach]){
  assert.match(s,/火攻/);assert.match(s,/火攻没能把宋军逼退/);
  assert.ok(s.startsWith('秦翰亲自督战，宋军猛攻江州城门；星月湖勉强支撑'),'保留原句');
 }
 assert.equal(lose.description,'秦翰亲自督战，宋军猛攻江州城门；星月湖勉强支撑。','输档 description 不改');
 assert.equal(lose.actionLabel,'在城门顶住宋军的猛攻','输档按钮不改');
});
