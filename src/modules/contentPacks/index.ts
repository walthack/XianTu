import raw from './generated/catalog.json';
import type {Contract,StatusDef} from '@/modules/sceneModule/types';
import type {ScenarioMod} from '@/modules/scenarioMods/schema';
export interface PackPlaytest {id:string;kind:string;extensionKey:string;startModId:string;endModId:string;endEventId:string;eventIds:string[];scope?:string;characterId?:string;slot?:string;openingTextId?:string;stageOpeningTextIds?:Record<string,string>;autoStallTurns?:number;timerWeaveEventIds?:string[];nextId?:string}
export interface PackEntry {id:string;label:string;route:string;group:'primary'|'legacy';icon:'Moon'|'Orbit'|'Feather';testId:string;playtestId?:string}
export interface PackOverlay {stageId:string;events:ScenarioMod['scenario']['events'];chapterBindings?:Record<string,string[]>}
export interface PackTimelineInsert {id:string;anchor:{afterAxisSeq?:number;beforeAxisSeq:number};years:number;order:number;yearsPath?:string;trigger?:{kind:'openWorldRoute';routeId:string};passedWhen?:{anyEventDone?:string[];minAxisSeq?:number;sliceEntered?:string};interludeTextKey?:string;supersedes?:string[]}
/** 包里的二级线（manifest.secondaryLines）：SecondaryLine 加 after（插在哪条线后面）；作者 note 编译时已剥掉。全部包里至多一条不写 after（排最前，TS 表须为空，F0a）。 */
export type PackSecondaryLine=import('../scenarioMods/secondaryLines').SecondaryLine&{after?:string};
export interface PackTimeline {canonPresentYear:number;inserts:PackTimelineInsert[];characterDebuts:Record<string,number>}
export const CONTENT_PACKS=raw as unknown as {publicResults?:import('./publicResults').PublicResultDefinition[];version:string;mapEntries:import('../scenarioMods/mapEntries').MapEntry[];mapRoutes:import('../scenarioMods/travel/mapTravel').MapTravelRoute[];heldActions:import('../scenarioMods/stayRejoin').HeldActionRule[];rails?:(import('../scenarioMods/canonRail').CanonRailProfile&{handReviewed?:true})[];stageMeta?:import('./stageMeta').StageMeta[];secondaryLines?:PackSecondaryLine[];lineCriticalEvents?:import('./coreFormats').PackLineCriticalEvent[];characterBeats?:import('./coreFormats').PackCharacterBeats;storyAxis?:import('./coreFormats').PackStoryAxis|null;locationAliases?:import('./coreFormats').PackLocationAliases;characterPhases?:import('./coreFormats').PackCharacterPhases;characterProfiles?:import('./coreFormats').PackCharacterProfiles;ifBranches?:import('./coreFormats').PackIfBranches;endings?:import('./presentationFormats').PackEnding[];openWorldSlices?:import('./presentationFormats').PackOpenWorldSlice[];persistentEntries?:import('./presentationFormats').PackPersistentEntry[];contracts:Contract[];drafts:Contract[];statuses:StatusDef[];stages:ScenarioMod[];overlays:PackOverlay[];questLines:any[];questLineResources?:Partial<Record<'memories'|'facts'|'affinityWeights'|'salience'|'intentMatches',Record<string,any>>>;entities:{kind:'item'|'skill'|'technique';entry:any}[];texts:Record<string,string>;playtests:PackPlaytest[];entries:PackEntry[];lineCompass?:{version:1;note?:string;lines:any[]};lineCompassPlaces?:Record<string,string>;lineCompassPlaceIds?:Record<string,string>;timeline:PackTimeline;worldEvents?:import('../scenarioMods/worldEvents').WorldEvent[];contractRevisions?:import('./coreFormats').PackContractRevision[];assets?:import('./assets').PackAssets};
export function packPlaytest(id:string):PackPlaytest {const p=CONTENT_PACKS.playtests.find(p=>p.id===id);if(!p)throw Error(`缺少试玩定义 ${id}`);return p;}
export function packText(id:string):string {const t=CONTENT_PACKS.texts[id];if(t===undefined)throw Error(`缺少正文 ${id}`);return t;}
export function applyContentPackOverlays(input:ScenarioMod):ScenarioMod {const next=structuredClone(input);for(const o of CONTENT_PACKS.overlays.filter(o=>o.stageId===next.manifest.id)){for(const e of o.events||[]){const at=(next.scenario.events||[]).findIndex(x=>x.id===e.id);if(at<0)(next.scenario.events||=[]).push(structuredClone(e));else next.scenario.events![at]=structuredClone(e);}
  for(const [chapterId,ids] of Object.entries(o.chapterBindings||{})){
    const chapter=(next.scenario.chapters||[]).find(c=>c.id===chapterId);
    if(chapter)chapter.eventIds=[...new Set([...(chapter.eventIds||[]),...ids])];
  }
 }return next;}

export function overlayPackPlaytestOpening(input:ScenarioMod,extensions:Record<string,unknown>|undefined):ScenarioMod {
  const p=CONTENT_PACKS.playtests.find(p=>(extensions?.[p.extensionKey] as {kind?:string}|undefined)?.kind===p.kind&&p.stageOpeningTextIds?.[input.manifest.id]);
  if(!p)return input;
  const next=structuredClone(input);next.scenario.opening.text=packText(p.stageOpeningTextIds![input.manifest.id]);return next;
}

/** Contract hook flags are settled worldline facts needed by later scenes. */
export function contentPackPersistentFlagIds(): ReadonlySet<string> {
  return new Set(CONTENT_PACKS.contracts.flatMap(c => [c.meta.hook.requiredFlag, c.meta.hook.escapeFlag, c.meta.hook.consumedFlag].filter((id): id is string => !!id)));
}

/** IF 后果登记的旗标（ifBranches.consequences[].flagKey，如失踪后果）是跨关的世界线事实，切关时一并保留。 */
export function contentPackConsequenceFlagIds(): ReadonlySet<string> {
  return new Set((CONTENT_PACKS.ifBranches?.consequences ?? []).map(c => c.flagKey).filter((id): id is string => !!id));
}

/** 国家线注册与地区映射（秦线 PR C），见 nationLines.ts；sceneModule 只许引用本模块（tests/sceneModuleIsolation.test.mjs），numbersRegistry.ts 经这里取。 */
export { NATION_LINES, PACK_NATION_LINE_IDS, NATION_LINE_OF_REGION, CLOSURE_TALLY_LINE_IDS, FAILURE_CLOSURE_EVENTS, JUDGED_LINE_IDS, FAIL_ENDS_GAME, LINE_OUTCOME_JUDGEMENTS, COMPASS_CONDITIONS } from './nationLines';
export type { NationLine, CompassCondition, LineOutcomeJudgement } from './nationLines';
