import { assertOrdinaryFlag } from '../contentPacks/publicResults';
import {CONTENT_PACKS} from '../contentPacks';
import {GAME_NUMBERS} from '../sceneModule/numbers';
import {LINE_FLAG_PREFIX} from './lineOutcomes';
import {DEADLINE_FLAG_PREFIX} from './progressDeadlines';
import {WHEN_HELD} from './playerLedgerRules';
/** Data-driven optional / character insertions. No third mandatory rail; progress only uses its own code receipt. */
import source from '../../../mod-kit/quest-lines/lines.json';
import resources from '../../../mod-kit/quest-lines/resources.json';
const PACK_RESOURCES = (CONTENT_PACKS.questLineResources||{}) as Partial<Record<'memories'|'facts'|'affinityWeights'|'salience'|'intentMatches',Record<string,any>>>;
/** Pack resources extend (never shadow) the base tables; ids are unique across both. */
export const LINE_RESOURCES = {...resources,texts:{...resources.texts,...CONTENT_PACKS.texts},memories:{...resources.memories,...PACK_RESOURCES.memories},facts:{...resources.facts,...PACK_RESOURCES.facts},affinityWeights:{...resources.affinityWeights,...PACK_RESOURCES.affinityWeights},salience:{...resources.salience,...PACK_RESOURCES.salience},intentMatches:{...resources.intentMatches,...PACK_RESOURCES.intentMatches}};
export function lineText(id:string):string { const t=(LINE_RESOURCES.texts as Record<string,string>)[id]; if(t===undefined)throw Error(`unknown text ${id}`);return t; }
export type LineCondition = {all:LineCondition[]}|{any:LineCondition[]}|{not:LineCondition}|
 {canonChapterAtLeast:number}|{eventActive:string}|{eventDone:string}|{presentActor:string}|{knownFact:string}|{atLocation:string}|
 {chapterAtLeast:string}|{affinityAtLeast:{actorId:string;value:number}}|{flag:{id:string;value:string|number|boolean}}|
 /** The event's preparation step was committed (eventActionStates of the current stage). */
 {preparationDone:{eventId:string;step:string}}|
 /** 玩家看得见的条件（跨国人物线设计稿 v2 §4.2-1，2026-12-09 开工）：和账本条件同义，只读已有存档——
  * 在队 party.<id>、相识到哪一档 acq.<id>、好感档 favor.<id>.tier、背包里有 item.<id>.held、有某身份 identity.<id>；beatDone＝本线某拍已有完成回执（不读别的线）。 */
 {partyMember:string}|{acquaintedAtLeast:{actorId:string;kind:'introduced'|'encountered'|'joined'}}|{affinityTierAtLeast:{actorId:string;tier:string}}|{itemHeld:string}|{hasIdentity:string}|{beatDone:string}|
 /** 角色当前明确写出的状态（dead／missing 等；口径同 partyAbsenceRules.recordedCharacterStatuses，没写出就不成立）。 */
 {actorStatus:{actorId:string;status:string}}|
 /** Sum of the score of each recorded choice (state value → points; unset or unlisted counts 0) plus `plus` (the choice being settled) reaches `value`. */
 {stateScoreAtLeast:{terms:Array<{stateId:string;scores:Record<string,number>}>;plus?:number;value:number}};
/** 关系阶段（跨国人物线设计稿 v2 §4.2 第 2 条；门槛在 numbers-progress.json 的 story.relationStages）：四阶段 R1–R4 或两阶段 S1/S2，一律现算、不落存档。
 * 数据里的写法：拍上 keyStage＝这一拍是该阶段的关键拍；条件里 {stageAtLeast:'R2'}＝本线已到 R2。
 * stageAtLeast 只是写法：parseQuestLines 当场展开成「该阶段及之前各阶段的关键拍 beatDone ＋ 对线主人 affinityAtLeast 门槛」，所以不在 LineCondition 里，求值器也不认它。 */
export type RelationStage='R1'|'R2'|'R3'|'R4'|'S1'|'S2';
export const RELATION_STAGE_LADDERS:{R:RelationStage[];S:RelationStage[]}={R:['R1','R2','R3','R4'],S:['S1','S2']};
/** `when` (optional) is checked against the context at the moment of the own receipt; an effect whose condition fails is not applied. */
export type LineEffect = LineEffectBody & {when?:LineCondition};
type LineEffectBody = {kind:'affinityGrant';actorId:string;weightId:string;bypassWindow?:boolean}|{kind:'memoryTicket';actorId:string;episodeTemplateId:string}|
 {kind:'reveal';factId:string;source:'told_privately'|'heard'|'seen'}|{kind:'itemGrant';itemId:string;quantity:number}|
 {kind:'status';actorId:string;statusId:string}|{kind:'ending';endingId:string;actorId?:string;textId?:string}|{kind:'npcKnowledge';actorIds:string[];factId:string}|{kind:'setReceipt';receiptId:string;windowId?:string;mutexGroupId?:string;consumeAtEventIds:string[]}|{kind:'setState';stateId:string;value:string|number|boolean}|
 /** 身份账（身份账设计稿 §3.4）：eventId 取本拍 event.id；whenHeld 同规则表，缺省 reinforce。 */
 {kind:'identityGrant';identityId:string;whenHeld?:'reinforce'|'redirect';redirectIdentityId?:string}|{kind:'identityRevoke';identityId:string}|
 /** 关系名分（规则库 R-033 2026-12-25、R-087）：把线主人的 与玩家关系 写成文本表里的 textId，并留回执（runtime.lineRelationLabels）。
  * 亲密名分只有这一个写入口；只许人物线（kind=character）对自己的线主人用。写什么名分是剧情内容，在线数据里定。 */
 {kind:'relationLabel';actorId:string;textId:string};
export type LineRole='load_bearing'|'choice'|'color'|'transition';
/** Optional authoring cards. Unset fields keep the old behaviour. */
export interface LineCard {previous:string;tension:string;options:string[]}
export interface LineEcho {reads:string;variants:Record<string,{previousId?:string;outcomeIds?:Record<string,string>}>}
export interface LineBeat {role?:LineRole[];card?:LineCard;echo?:LineEcho;onExpire?:LineEffect[];id:string;mode:'insert'|'standalone';hostEventId:string|null;eventId:string;requires?:LineCondition;completedBy:{eventActionReceipt?:{eventId:string;actionId:string};anyOf?:Array<{eventActionReceipt:{eventId:string;actionId:string}}>};onComplete:LineEffect[];byAction?:Record<string,LineEffect[]>;closeWhen?:LineCondition;steps?:any[];sharedExperience?:'default'|'suppress';ifOwnerAbsent?:'no_trigger';keyStage?:RelationStage;canonChapter?:number;chapterId?:string;stageId?:string;locationId?:string;sceneLocationId?:string;presentActorIds?:string[];briefId?:string;endingId?:string;objective:string}
export interface QuestLine {id:string;kind:'secondary'|'side'|'character';name:string;entryHint:string;ownerCharacterIds:string[];entry:LineCondition;closeWhen?:LineCondition;loadBearing?:boolean;/** 感情线：线主人不受好感上限限制（affinityCaps.ts） */romance?:boolean;resolution?:{endingId:string|null;endingKind:string};beats:LineBeat[]}
export interface QuestLineTable {version:1;lines:QuestLine[]}
export interface LineContext {completedEventIds:readonly string[];activeEventIds?:readonly string[];preparations?:Record<string,readonly string[]>;presentActorIds:readonly string[];knownFactIds:readonly string[];locationId?:string;/** The current place and every place that contains it (a zone counts as being in its settlement). */locationIds?:readonly string[];chapterOrder:Record<string,number>;currentChapterOrder:number;affinity:Record<string,number>;flags:Record<string,string|number|boolean>;/** 账本条件求值（questLineContext 接 evaluateLedgerCondition）；没接时在队／相识／好感档／背包／身份这几种条件一律不成立。 */ledger?:(path:string,operator:'eq'|'gte',value:string|boolean)=>boolean;/** 已有完成回执的拍 id（questLineState.receipts）。 */doneBeatIds?:readonly string[];/** 角色当前写出的状态；没接时 actorStatus 一律不成立。 */actorStatuses?:(actorId:string)=>readonly string[]}
export interface LineReceipt {id:string;eventId:string;actionId:string;outcome:string;turn:number}
/** 主动得分明细（只读快照，供存档导出核对）：每个按得分过线才写入的状态，各项当时得几分、合计与过线分。判定仍由 lineConditionMet 现算，这里不参与判定。 */
export interface LineScoreSnapshot {line:string;beat:string;action:string;terms:Array<{stateId:string;value:string|null;score:number}>;plus:number;total:number;needed:number;passed:boolean}
/** 角色归宿（人物线结局只归角色，与整局结局无关）：resolutionId = 结局 id，textId 可选的归宿文字，label 为面板显示。 */
export interface ActorResolution {lineId:string;actorIds:string[];resolutionId:string;textId?:string;label:string;atTurn:number;sourceEventId:string}
export interface LineState {version:1;receipts:Record<string,{receiptId:string;turn:number;outcome:string}>;expired?:Record<string,number>;/** 曾错过的关键拍 beatId → 当时过期的回合。清掉 expired 时留下；补做只补阶段、不补好感（规则库 R-063） */missed?:Record<string,number>;activeScores?:Record<string,LineScoreSnapshot>;/** lineId → 归宿 */actorResolutions?:Record<string,ActorResolution>;/** lineId → 关线回合（走到角色归宿后这条线不再提供任何拍） */closedLines?:Record<string,number>}
export type ReferenceKind='character'|'event'|'action'|'location'|'chapter'|'fact'|'flag'|'item'|'status'|'ending'|'affinityWeight'|'memoryTemplate'|'text'|'receipt'|'state'|'identity';
export type ReferenceLookup=(kind:ReferenceKind,id:string,eventId?:string)=>boolean;
const object=(x:unknown):x is Record<string,any>=>!!x&&typeof x==='object'&&!Array.isArray(x);
const id=(x:unknown):x is string=>typeof x==='string'&&/^[a-zA-Z0-9_.:-]+$/.test(x);
function fields(x:Record<string,any>,allowed:string[],where:string){for(const key of Object.keys(x))if(!allowed.includes(key))throw Error(`${where}: unknown field ${key}`);}
function condition(x:unknown,where:string,depth=0):asserts x is LineCondition {
 if(depth>32||!object(x)||Object.keys(x).length!==1)throw Error(`${where}: invalid condition`);
 const [key,value]=Object.entries(x)[0];
 if(key==='all'||key==='any'){if(!Array.isArray(value)||!value.length)throw Error(`${where}: empty ${key}`);value.forEach((v,i)=>condition(v,`${where}.${i}`,depth+1));return;}
 if(key==='not'){condition(value,where,depth+1);return;}
 if(['eventDone','eventActive','presentActor','knownFact','atLocation','chapterAtLeast','partyMember','itemHeld','hasIdentity','beatDone'].includes(key)&&id(value))return;
 if(key==='stageAtLeast'){if([...RELATION_STAGE_LADDERS.R,...RELATION_STAGE_LADDERS.S].includes(value))return;throw Error(`${where}: unknown relation stage ${value}`);}
 if(key==='acquaintedAtLeast'&&object(value)){fields(value,['actorId','kind'],where);if(id(value.actorId)&&['introduced','encountered','joined'].includes(value.kind))return;}
 if(key==='affinityTierAtLeast'&&object(value)){fields(value,['actorId','tier'],where);if(id(value.actorId)&&Object.hasOwn(GAME_NUMBERS.affinity.tiers,value.tier))return;throw Error(`${where}: unknown affinity tier ${value.tier}`);}
 if(key==='actorStatus'&&object(value)){fields(value,['actorId','status'],where);if(id(value.actorId)&&['dead','missing','departed'].includes(value.status))return;}
 if(key==='canonChapterAtLeast'&&Number.isSafeInteger(value)&&Number(value)>=1)return;
 if(key==='affinityAtLeast'&&object(value)){fields(value,['actorId','value'],where);if(id(value.actorId)&&Number.isFinite(value.value))return;}
 if(key==='stateScoreAtLeast'&&object(value)){fields(value,['terms','plus','value'],where);const num=(n:unknown)=>Number.isFinite(n);if(Array.isArray(value.terms)&&value.terms.length&&value.terms.every((t:unknown)=>{if(!object(t))return false;fields(t,['stateId','scores'],where);return id(t.stateId)&&object(t.scores)&&!!Object.keys(t.scores).length&&Object.values(t.scores).every(num);})&&num(value.value)&&(value.plus===undefined||num(value.plus)))return;}
 if(key==='flag'&&object(value)){fields(value,['id','value'],where);if(id(value.id)&&['string','number','boolean'].includes(typeof value.value)&&(!(typeof value.value==='number')||Number.isFinite(value.value)))return;}
 if(key==='preparationDone'&&object(value)){fields(value,['eventId','step'],where);if(id(value.eventId)&&id(value.step))return;}
 throw Error(`${where}: unsupported condition ${key}`);
}
function effect(x:unknown,where:string):asserts x is LineEffect {
 if(!object(x))throw Error(`${where}: invalid effect`);
 const allowed:Record<string,string[]>={affinityGrant:['actorId','weightId','bypassWindow'],memoryTicket:['actorId','episodeTemplateId'],reveal:['factId','source'],itemGrant:['itemId','quantity'],status:['actorId','statusId'],ending:['endingId','actorId','textId'],npcKnowledge:['actorIds','factId'],setReceipt:['receiptId','windowId','mutexGroupId','consumeAtEventIds'],setState:['stateId','value'],identityGrant:['identityId','whenHeld','redirectIdentityId'],identityRevoke:['identityId'],relationLabel:['actorId','textId']};
 const keys=allowed[x.kind];if(!keys)throw Error(`${where}: effect not whitelisted`);fields(x,['kind','when',...keys],where);if(x.when!==undefined)condition(x.when,`${where}.when`);
 for(const k of keys)if(k.endsWith('Id')&&x[k]!==undefined&&!id(x[k]))throw Error(`${where}: invalid ${k}`);
 if(x.bypassWindow!==undefined&&typeof x.bypassWindow!=='boolean')throw Error('invalid bypassWindow');
 if(x.kind==='setReceipt'&&x.windowId!==undefined&&!CONTENT_PACKS.characterPhases?.windows.some(w=>w.id===x.windowId))throw Error('unknown receipt windowId');
 if(x.kind==='npcKnowledge'&&(!Array.isArray(x.actorIds)||!x.actorIds.every(id)))throw Error('invalid knowledge actors');
 if(x.kind==='setReceipt'&&(!Array.isArray(x.consumeAtEventIds)||!x.consumeAtEventIds.every(id)))throw Error('invalid receipt consumption');
 if(x.kind==='setState')assertOrdinaryFlag(x.stateId);
 if(x.kind==='setState'&&!['number','string','boolean'].includes(typeof x.value))throw Error('invalid state');
 // 国家线收束档只有规则表这一个写入口（身份账设计稿 §3.4）
 if(x.kind==='setState'&&`${x.stateId}.`.startsWith(LINE_FLAG_PREFIX))throw Error(`${where}: setState may not write ${LINE_FLAG_PREFIX}* (line outcomes come from player-ledger-rules only)`);
 // 进度期限锁存只由 progressDeadlines.ts 写（补充设计稿 2026-10-26 §4.2）
 if(x.kind==='setState'&&`${x.stateId}.`.startsWith(DEADLINE_FLAG_PREFIX))throw Error(`${where}: setState may not write ${DEADLINE_FLAG_PREFIX}* (deadline latches come from progressDeadlines only)`);
 if((x.kind==='identityGrant'||x.kind==='identityRevoke')&&!id(x.identityId))throw Error(`${where}: invalid identityId`);
 if(x.kind==='identityGrant'){if(x.whenHeld!==undefined&&!WHEN_HELD.includes(x.whenHeld))throw Error(`${where}: invalid whenHeld`);if((x.whenHeld==='redirect')!==(x.redirectIdentityId!==undefined)||x.redirectIdentityId===x.identityId)throw Error(`${where}: redirectIdentityId goes with whenHeld=redirect only`);}
 if(x.kind==='itemGrant'&&(!Number.isSafeInteger(x.quantity)||x.quantity<1))throw Error(`${where}: invalid quantity`);
 if(x.kind==='reveal'&&!['told_privately','heard','seen'].includes(x.source))throw Error(`${where}: invalid disclosure source`);
}
/** 这条线按哪一套阶段算：关键拍标的是 R 还是 S；一拍都没标＝这条线没有阶段。 */
export function relationStageLadder(line:{beats:Array<{keyStage?:string}>}):RelationStage[]|undefined {
 const tags=line.beats.map(b=>b.keyStage).filter(Boolean) as string[];
 return !tags.length?undefined:tags[0].startsWith('S')?RELATION_STAGE_LADDERS.S:RELATION_STAGE_LADDERS.R;
}
/** 这一阶段在本线有没有关键拍。没有的阶段到不了：线还没写到那里，好感再高也停在前一个有关键拍的阶段。 */
export function relationStageKeyed(line:{beats:Array<{keyStage?:string}>},stage:RelationStage):boolean {return line.beats.some(b=>b.keyStage===stage);}
/** 「本线已到某阶段」展开成的条件：该阶段及之前各阶段的关键拍都完成＋对线主人（ownerCharacterIds 第一个）的好感达到该阶段门槛。 */
export function relationStageCondition(line:{id:string;ownerCharacterIds:string[];beats:Array<{id:string;keyStage?:string}>},stage:RelationStage):LineCondition {
 const ladder=relationStageLadder(line),config=GAME_NUMBERS.story.relationStages as {default:{thresholds:Record<string,number>};twoStage:{thresholds:Record<string,number>};byLine:Record<string,{thresholds:Record<string,number>}>};
 if(!ladder?.includes(stage))throw Error(`${line.id}: stage ${stage} is not on this line's ladder (tag key beats with keyStage first)`);
 const upTo=ladder.slice(0,ladder.indexOf(stage)+1);
 // 升阶段要好感和关键拍两样都够（规则库 R-033）：这一阶段或之前某阶段在本线还没有关键拍，这个阶段就到不了，不能只凭好感升上去。
 const unkeyed=upTo.find(s=>!relationStageKeyed(line,s));
 if(unkeyed)throw Error(`${line.id}: stage ${stage} is unreachable until ${unkeyed} has a key beat on this line (affinity alone never raises a stage)`);
 const value=(config.byLine[line.id]??(ladder===RELATION_STAGE_LADDERS.S?config.twoStage:config.default)).thresholds[stage];
 if(!Number.isFinite(value))throw Error(`${line.id}: no affinity threshold for ${stage}`);
 return {all:[...line.beats.filter(b=>upTo.includes(b.keyStage as RelationStage)).map(b=>({beatDone:b.id})),{affinityAtLeast:{actorId:line.ownerCharacterIds[0],value}}]};
}
/** 现算这条线眼下的关系阶段；还没到第一阶段、或这条线没标关键拍时返回 undefined。走到第一个没有关键拍的阶段为止（与 relationStageCondition 同一口径）。 */
export function relationStageOf(line:QuestLine,ctx:LineContext):RelationStage|undefined {
 let reached:RelationStage|undefined;
 for(const stage of relationStageLadder(line)||[]){if(!relationStageKeyed(line,stage)||!lineConditionMet(relationStageCondition(line,stage),ctx))break;reached=stage;}
 return reached;
}
/** parseQuestLines 用：检查 keyStage 的写法，把本线条件里的 stageAtLeast 展开掉。 */
function expandRelationStages(line:any):void {
 const all=[...RELATION_STAGE_LADDERS.R,...RELATION_STAGE_LADDERS.S] as string[],tags=line.beats.map((b:any)=>b.keyStage).filter((t:unknown)=>t!==undefined);
 if(tags.some((t:unknown)=>!all.includes(t as string)))throw Error(`${line.id}: invalid keyStage`);
 if(new Set(tags.map((t:string)=>t[0])).size>1)throw Error(`${line.id}: keyStage mixes R and S stages`);
 if(tags.length&&!line.ownerCharacterIds.length)throw Error(`${line.id}: keyStage needs an owner character (affinity is read against it)`);
 const expand=(c:any,beat?:any):any=>{
  if(!object(c))return c;
  if('all'in c)return {all:c.all.map((v:any)=>expand(v,beat))};if('any'in c)return {any:c.any.map((v:any)=>expand(v,beat))};if('not'in c)return {not:expand(c.not,beat)};
  if(!('stageAtLeast'in c))return c;
  const ladder=relationStageLadder(line);
  // 关键拍不能拿自己所在或更后的阶段当门槛（那样它永远出不来）
  if(beat?.keyStage&&ladder&&ladder.indexOf(c.stageAtLeast)>=ladder.indexOf(beat.keyStage))throw Error(`${beat.id}: a ${beat.keyStage} key beat cannot require stage ${c.stageAtLeast}`);
  return relationStageCondition(line,c.stageAtLeast);
 };
 if(line.entry)line.entry=expand(line.entry);if(line.closeWhen)line.closeWhen=expand(line.closeWhen);
 for(const beat of line.beats){if(beat.requires)beat.requires=expand(beat.requires,beat);if(beat.closeWhen)beat.closeWhen=expand(beat.closeWhen);}
}
export function parseQuestLines(raw:unknown,textLookup:(id:string)=>string=lineText,intentMatches:Record<string,any>=LINE_RESOURCES.intentMatches):QuestLineTable {
 raw=JSON.parse(JSON.stringify(raw));if(object(raw)&&Array.isArray(raw.lines))for(const l of raw.lines){if(l.nameId){l.name=textLookup(l.nameId);delete l.nameId;}if(l.entryHintId){l.entryHint=textLookup(l.entryHintId);delete l.entryHintId;}for(const b of l.beats||[]){if(b.objectiveId){b.objective=textLookup(b.objectiveId);delete b.objectiveId;}if(object(b.card)&&('previousId'in b.card||'tensionId'in b.card||'optionIds'in b.card)){const c=b.card;b.card={previous:textLookup(c.previousId),tension:textLookup(c.tensionId),options:(c.optionIds||[]).map((x:string)=>textLookup(x))};}}}
 if(!object(raw)||raw.version!==1||!Array.isArray(raw.lines))throw Error('invalid quest line table');fields(raw,['version','lines'],'table');
 const lineIds=new Set<string>(),beatIds=new Set<string>();
 for(const line of raw.lines){
  if(!object(line))throw Error('invalid line');fields(line,['id','kind','name','entryHint','ownerCharacterIds','entry','closeWhen','loadBearing','romance','resolution','beats'],'line');if(line.romance!==undefined&&(typeof line.romance!=='boolean'||line.romance&&line.kind!=='character'))throw Error('invalid romance');
  if(!id(line.id)||lineIds.has(line.id)||!['secondary','side','character'].includes(line.kind)||typeof line.name!=='string'||!line.name.trim()||typeof line.entryHint!=='string'||!Array.isArray(line.ownerCharacterIds)||!line.ownerCharacterIds.every(id)||!Array.isArray(line.beats))throw Error(`invalid line ${line.id}`);
  if(line.kind==='character'&&!line.ownerCharacterIds.length)throw Error('character line needs owner ids');lineIds.add(line.id);condition(line.entry,line.id);if(line.closeWhen)condition(line.closeWhen,line.id);if(line.resolution?.endingId) {if(!id(line.resolution.endingId))throw Error('invalid resolution');}
  for(const beat of line.beats){
   if(!object(beat))throw Error('invalid beat');fields(beat,['id','mode','hostEventId','eventId','requires','completedBy','onComplete','endingId','objective','byAction','closeWhen','steps','sharedExperience','ifOwnerAbsent','canonChapter','chapterId','stageId','locationId','sceneLocationId','presentActorIds','briefId','role','card','echo','onExpire','chronicleTitleId','chronicleDetailId','keyStage'],'beat');
   if(!id(beat.id)||beatIds.has(beat.id)||!['insert','standalone'].includes(beat.mode)||(beat.mode==='insert'&&!id(beat.hostEventId))||!id(beat.eventId)||beat.eventId===beat.hostEventId||typeof beat.objective!=='string'||!beat.objective.trim()||!Array.isArray(beat.onComplete))throw Error(`invalid insertion ${beat.id}`);
   beatIds.add(beat.id);if(beat.requires)condition(beat.requires,beat.id);if(beat.closeWhen)condition(beat.closeWhen,beat.id);
   if(beat.sharedExperience && !['default','suppress'].includes(beat.sharedExperience))throw Error('invalid sharedExperience');
   if(beat.ifOwnerAbsent && beat.ifOwnerAbsent!=='no_trigger')throw Error('unsupported absent variant; supply a separate authored beat');
   if(beat.steps){if(!Array.isArray(beat.steps)||!beat.steps.length)throw Error('empty steps');const actions=new Set();for(const a of beat.steps){fields(a,['actionId','kind','optional','grantsPreparation','requiresPreparation','requiresPresentActors','labelId','intentId','outcomeId','intentMatchId','visibleWhen','previousId','variantOf','replyMode','forbidden'],'step');if(!id(a.actionId)||actions.has(a.actionId)||!['prepare','attempt'].includes(a.kind))throw Error('invalid step');actions.add(a.actionId);textLookup(a.labelId);textLookup(a.intentId);if(a.previousId)textLookup(a.previousId);if(a.visibleWhen!==undefined&&(!Array.isArray(a.visibleWhen)||!a.visibleWhen.length||!a.visibleWhen.every((c:any)=>object(c)&&typeof c.path==='string'&&/^flags\.[a-zA-Z0-9_.:-]+$/.test(c.path)&&['eq','neq'].includes(c.operator)&&['string','number','boolean'].includes(typeof c.value))))throw Error('invalid step visibleWhen');if(a.forbidden!==undefined&&(!Array.isArray(a.forbidden)||!a.forbidden.every((t:unknown)=>typeof t==='string'&&!!t.trim())))throw Error('invalid step forbidden');if(a.replyMode!==undefined&&!['fixed','model'].includes(a.replyMode))throw Error('invalid step replyMode');if(a.intentMatchId){const m=intentMatches[a.intentMatchId];if(!m||!Array.isArray(m.matchAny)||!m.matchAny.length||Object.keys(m).some(k=>!['matchAny','matchAll','rejectIf'].includes(k))||Object.values(m).some(v=>!Array.isArray(v)||v.some(t=>typeof t!=='string'||!t.trim())))throw Error('invalid intentMatch reference');}}}
   if(beat.role!==undefined&&(!Array.isArray(beat.role)||!beat.role.length||new Set(beat.role).size!==beat.role.length||!beat.role.every((r:string)=>['load_bearing','choice','color','transition'].includes(r))))throw Error(`invalid role ${beat.id}`);
   if(beat.card!==undefined){if(!object(beat.card))throw Error(`invalid card ${beat.id}`);fields(beat.card,['previous','tension','options'],'card');if(typeof beat.card.previous!=='string'||!beat.card.previous.trim()||typeof beat.card.tension!=='string'||!beat.card.tension.trim()||!Array.isArray(beat.card.options)||beat.card.options.some((o:unknown)=>typeof o!=='string'||!(o as string).trim()))throw Error(`invalid card ${beat.id}`);}
   if(beat.echo!==undefined){const e=beat.echo;if(!object(e))throw Error(`invalid echo ${beat.id}`);fields(e,['reads','variants'],'echo');if(!id(e.reads)||!object(e.variants)||!Object.keys(e.variants).length)throw Error(`invalid echo ${beat.id}`);
    for(const [value,v] of Object.entries<any>(e.variants)){if(!value.trim()||!object(v))throw Error(`invalid echo variant ${beat.id}`);fields(v,['previousId','outcomeIds'],'echo variant');if(v.previousId!==undefined)textLookup(v.previousId);if(v.outcomeIds!==undefined){if(!object(v.outcomeIds))throw Error('invalid echo outcomes');for(const [stepId,tid] of Object.entries<any>(v.outcomeIds)){if(!beat.steps?.some((st:any)=>st.actionId===stepId))throw Error(`echo names unknown step ${stepId}`);textLookup(tid);}}}}
   if(beat.onExpire!==undefined){if(!Array.isArray(beat.onExpire)||!beat.onExpire.length)throw Error(`invalid onExpire ${beat.id}`);beat.onExpire.forEach((e:unknown)=>{effect(e,beat.id);if((e as any).kind!=='setState'||(e as any).when!==undefined)throw Error(`onExpire only allows unconditional setState (${beat.id})`);});}
   if(!object(beat.completedBy))throw Error('missing completion receipt');if(beat.completedBy.anyOf && (!Array.isArray(beat.completedBy.anyOf)||!beat.completedBy.anyOf.length))throw Error('empty completion choices');fields(beat.completedBy,['eventActionReceipt','anyOf'],'completedBy');
   for(const rc of completionReceipts(beat)){const r=rc.eventActionReceipt;if(!object(r)||r.eventId!==beat.eventId||!id(r.actionId))throw Error('insertion must use its own action receipt');}
   for(const es of Object.values(beat.byAction||{})) (es as unknown[]).forEach(e=>effect(e,beat.id));
   beat.onComplete.forEach((e:unknown)=>effect(e,beat.id));if(beat.endingId!==undefined&&!id(beat.endingId))throw Error('invalid ending id');
   // 关系名分只许人物线写给自己的线主人；别的线（支线、次线）和过期效果都不许。
   for(const e of [...beat.onComplete,...Object.values(beat.byAction||{}).flat(),...(beat.onExpire||[])] as any[])if(e.bypassWindow&&line.kind!=='character')throw Error('bypassWindow requires character line');
   for(const e of [...beat.onComplete,...Object.values(beat.byAction||{}).flat()] as any[])if(e.kind==='relationLabel'){if(line.kind!=='character'||!line.ownerCharacterIds.includes(e.actorId))throw Error(`${beat.id}: relationLabel is only for a character line's own owner`);if(!id(e.textId))throw Error(`${beat.id}: invalid textId`);textLookup(e.textId);}

  }
  expandRelationStages(line);
  // beatDone 只读本线的拍（不读别的线）
  const own=new Set(line.beats.map((b:any)=>b.id)),beatRefs=(c:any):string[]=>!object(c)?[]:'beatDone'in c?[c.beatDone]:'all'in c?c.all.flatMap(beatRefs):'any'in c?c.any.flatMap(beatRefs):'not'in c?beatRefs(c.not):[];
  for(const ref of [line.entry,line.closeWhen,...line.beats.flatMap((b:any)=>[b.requires,b.closeWhen])].flatMap(beatRefs))if(!own.has(ref))throw Error(`${line.id}: beatDone names a beat outside this line (${ref})`);
 }
 return JSON.parse(JSON.stringify(raw));
}
export function completionReceipts(beat:any):any[]{return beat.completedBy.anyOf||[beat.completedBy];}
export const QUEST_LINES=parseQuestLines({...source,lines:[...source.lines,...CONTENT_PACKS.questLines]}).lines;
export function lineConditionMet(c:LineCondition,ctx:LineContext):boolean {
 if('all'in c)return c.all.every(v=>lineConditionMet(v,ctx));if('any'in c)return c.any.some(v=>lineConditionMet(v,ctx));if('not'in c)return !lineConditionMet(c.not,ctx);
 if('canonChapterAtLeast'in c)return ctx.currentChapterOrder>=c.canonChapterAtLeast;if('eventActive'in c)return !!ctx.activeEventIds?.includes(c.eventActive);
 if('eventDone'in c)return ctx.completedEventIds.includes(c.eventDone);if('presentActor'in c)return ctx.presentActorIds.includes(c.presentActor);
 if('knownFact'in c)return ctx.knownFactIds.includes(c.knownFact);if('atLocation'in c)return (ctx.locationIds||[ctx.locationId]).includes(c.atLocation);
 if('chapterAtLeast'in c)return Number.isFinite(ctx.chapterOrder[c.chapterAtLeast])&&ctx.currentChapterOrder>=ctx.chapterOrder[c.chapterAtLeast];
 if('affinityAtLeast'in c)return (ctx.affinity[c.affinityAtLeast.actorId]??0)>=c.affinityAtLeast.value;
 if('stateScoreAtLeast'in c){const s=c.stateScoreAtLeast;return s.terms.reduce((sum,t)=>{const v=ctx.flags[t.stateId];return sum+(v!==undefined&&Object.hasOwn(t.scores,String(v))?t.scores[String(v)]:0);},s.plus??0)>=s.value;}
 if('preparationDone'in c)return !!ctx.preparations?.[c.preparationDone.eventId]?.includes(c.preparationDone.step);
 if('partyMember'in c)return !!ctx.ledger?.(`party.${c.partyMember}`,'eq',true);
 if('acquaintedAtLeast'in c)return !!ctx.ledger?.(`acq.${c.acquaintedAtLeast.actorId}`,'gte',c.acquaintedAtLeast.kind);
 if('affinityTierAtLeast'in c)return !!ctx.ledger?.(`favor.${c.affinityTierAtLeast.actorId}.tier`,'gte',c.affinityTierAtLeast.tier);
 if('itemHeld'in c)return !!ctx.ledger?.(`item.${c.itemHeld}.held`,'eq',true);
 if('hasIdentity'in c)return !!ctx.ledger?.(`identity.${c.hasIdentity}`,'eq',true);
 if('beatDone'in c)return !!ctx.doneBeatIds?.includes(c.beatDone);
 if('actorStatus'in c)return !!ctx.actorStatuses?.(c.actorStatus.actorId).includes(c.actorStatus.status);
 return ctx.flags[c.flag.id]===c.flag.value;
}
export function lineInsertionsAt(lines:QuestLine[],eventId:string|undefined,ctx:LineContext,state?:LineState){
 return lines.filter(l=>state?.closedLines?.[l.id]===undefined&&lineConditionMet(l.entry,ctx)&&(!l.closeWhen||!lineConditionMet(l.closeWhen,ctx))).flatMap(line=>line.beats.filter(b=>(b.mode==='standalone'||b.hostEventId===eventId||ctx.completedEventIds.includes(b.hostEventId!))&&!state?.receipts[b.id]&&state?.expired?.[b.id]===undefined&&(!b.closeWhen||!lineConditionMet(b.closeWhen,ctx))&&(!b.requires||lineConditionMet(b.requires,ctx))).map(beat=>({line,beat})));
}
/** Returns a whitelisted effect plan once; the host owns atomic effect application and persistence. */
export function settleLineInsertion(line:QuestLine,beatId:string,receipt:LineReceipt,ctx:LineContext,state:LineState){
 const beat=line.beats.find(b=>b.id===beatId);if(!beat||state.closedLines?.[line.id]!==undefined||state.receipts[beatId]||state.expired?.[beatId]!==undefined||(line.closeWhen&&lineConditionMet(line.closeWhen,ctx))||(beat.closeWhen&&lineConditionMet(beat.closeWhen,ctx))||!lineConditionMet(line.entry,ctx)|| (beat.requires&&!lineConditionMet(beat.requires,ctx)))return null;
 const r=completionReceipts(beat).map(x=>x.eventActionReceipt).find(x=>x.actionId===receipt.actionId);if(!r)return null;
 if(!id(receipt.id)||receipt.eventId!==r.eventId||receipt.actionId!==r.actionId||receipt.outcome!=='success'||!Number.isSafeInteger(receipt.turn)||receipt.turn<0)return null;
 const next=JSON.parse(JSON.stringify(state)) as LineState;next.receipts[beatId]={receiptId:receipt.id,turn:receipt.turn,outcome:receipt.outcome};
 const resolutionEnding=line.resolution?.endingId && line.beats.every(b=>!!next.receipts[b.id])?line.resolution.endingId:undefined;
 // 得分过线才写入的状态：每次结算都记下各项得分明细（含本次选择写入的状态），存档里可核对；不参与判定。
 const scoreOf=(e:any)=>e.kind==='setState'&&e.when&&'stateScoreAtLeast'in e.when?e.when.stateScoreAtLeast as {terms:Array<{stateId:string;scores:Record<string,number>}>;plus?:number;value:number}:undefined;
 const ownEffects=[...beat.onComplete,...(beat.byAction?.[receipt.actionId]||[])];
 const gatedBy=new Map<string,{beatId:string;own:boolean;sc:NonNullable<ReturnType<typeof scoreOf>>}>();
 for(const b of line.beats)for(const e of [...b.onComplete,...Object.values(b.byAction||{}).flat()]){const sc=scoreOf(e);if(!sc||e.kind!=='setState')continue;const mine=b.id===beatId&&ownEffects.includes(e);if(mine||!gatedBy.has(e.stateId))gatedBy.set(e.stateId,{beatId:b.id,own:mine,sc});}
 if(gatedBy.size){
  const written:Record<string,unknown>={...ctx.flags};for(const e of ownEffects)if(e.kind==='setState'&&(!e.when||lineConditionMet(e.when,ctx)))written[e.stateId]=e.value;
  for(const [stateId,{beatId:scoreBeat,own,sc}] of gatedBy){
   const terms=sc.terms.map(t=>{const v=written[t.stateId];return {stateId:t.stateId,value:v===undefined?null:String(v),score:v!==undefined&&Object.hasOwn(t.scores,String(v))?t.scores[String(v)]:0};});
   const plus=own?(sc.plus??0):0,total=terms.reduce((n,t)=>n+t.score,0)+plus;
   (next.activeScores||={})[stateId]={line:line.id,beat:scoreBeat,action:receipt.actionId,terms,plus,total,needed:sc.value,passed:total>=sc.value};
  }
 }
 return {state:next,effects:[...(resolutionEnding?[{kind:'ending' as const,endingId:resolutionEnding}]:[]),...[...beat.onComplete,...(beat.byAction?.[receipt.actionId]||[])].filter(e=>!e.when||lineConditionMet(e.when,ctx)),...(beat.endingId?[{kind:'ending' as const,endingId:beat.endingId}]:[])]};
}
export function validateQuestLineReferences(table:QuestLineTable,has:ReferenceLookup):string[]{
 const errors:string[]=[];const ref=(k:ReferenceKind,v:string,event?:string)=>{if(!has(k,v,event))errors.push(`${k}: ${v}`);};
 const cond=(c:LineCondition):void=>{if('all'in c){c.all.forEach(cond);return;}if('any'in c){c.any.forEach(cond);return;}if('not'in c){cond(c.not);return;}
  if('canonChapterAtLeast'in c)return;else if('eventActive'in c)ref('event',c.eventActive);else if('eventDone'in c)ref('event',c.eventDone);else if('presentActor'in c)ref('character',c.presentActor);else if('knownFact'in c)ref('fact',c.knownFact);else if('atLocation'in c)ref('location',c.atLocation);else if('chapterAtLeast'in c)ref('chapter',c.chapterAtLeast);else if('affinityAtLeast'in c)ref('character',c.affinityAtLeast.actorId);else if('stateScoreAtLeast'in c)c.stateScoreAtLeast.terms.forEach(t=>ref('state',t.stateId));else if('preparationDone'in c)ref('event',c.preparationDone.eventId);else if('partyMember'in c)ref('character',c.partyMember);else if('actorStatus'in c)ref('character',c.actorStatus.actorId);else if('acquaintedAtLeast'in c)ref('character',c.acquaintedAtLeast.actorId);else if('affinityTierAtLeast'in c)ref('character',c.affinityTierAtLeast.actorId);else if('itemHeld'in c)ref('item',c.itemHeld);else if('hasIdentity'in c)ref('identity',c.hasIdentity);else if('beatDone'in c)return;else ref('flag',c.flag.id);};
 for(const l of table.lines){l.ownerCharacterIds.forEach(i=>ref('character',i));cond(l.entry);if(l.closeWhen)cond(l.closeWhen);if(l.resolution?.endingId)ref('ending',l.resolution.endingId);for(const b of l.beats){if(b.hostEventId)ref('event',b.hostEventId);if(b.sceneLocationId)ref('location',b.sceneLocationId);ref('event',b.eventId);for(const r of completionReceipts(b))ref('action',r.eventActionReceipt.actionId,b.eventId);for(const a of b.steps||[]){ref('text',a.labelId);ref('text',a.intentId);if(a.previousId)ref('text',a.previousId);(a.requiresPresentActors||[]).forEach((id:string)=>ref('character',id));}for(const v of Object.values(b.echo?.variants||{})){if(v.previousId)ref('text',v.previousId);for(const t of Object.values(v.outcomeIds||{}))ref('text',t);}if(b.closeWhen)cond(b.closeWhen);if(b.requires)cond(b.requires);if(b.endingId)ref('ending',b.endingId);
 for(const e of [...b.onComplete,...Object.values(b.byAction||{}).flat(),...(b.onExpire||[])]){if(e.when)cond(e.when);if('actorId'in e&&e.actorId)ref('character',e.actorId);if(e.kind==='affinityGrant')ref('affinityWeight',e.weightId);if(e.kind==='memoryTicket')ref('memoryTemplate',e.episodeTemplateId);if(e.kind==='ending'&&e.textId)ref('text',e.textId as string);if(e.kind==='relationLabel')ref('text',e.textId);if(e.kind==='reveal')ref('fact',e.factId);if(e.kind==='itemGrant')ref('item',e.itemId);if(e.kind==='status')ref('status',e.statusId);if(e.kind==='ending')ref('ending',e.endingId);if(e.kind==='npcKnowledge'){e.actorIds.forEach(id=>ref('character',id));ref('fact',e.factId);}if(e.kind==='setState')ref('state',e.stateId);if(e.kind==='identityGrant'||e.kind==='identityRevoke')ref('identity',e.identityId);if(e.kind==='identityGrant'&&e.redirectIdentityId)ref('identity',e.redirectIdentityId);if(e.kind==='setReceipt'){ref('receipt',e.receiptId);e.consumeAtEventIds.forEach(id=>ref('event',id));}}}}
 return [...new Set(errors)];
}
