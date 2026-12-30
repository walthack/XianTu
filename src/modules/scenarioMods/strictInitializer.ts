import { reservedStageWrites, assertOrdinaryFlag } from '../contentPacks/publicResults';
import { stampCharacterPhases } from './characterPhases';
import { enableLifespanCache } from '@/utils/lifespanCalculator';
import { canonicalLocationCountry } from './locationCountry';
import { mapEntryReady, type MapEntry } from './mapEntries';
import { mapEntryReturnTarget, mapEntryReturnText } from './mapEntryReturn';
import {overlayPackPlaytestOpening, contentPackPersistentFlagIds, contentPackConsequenceFlagIds} from '../contentPacks';
import { syncStoryStatuses } from './freeAction/bingGu';
import {levelOf} from '../../utils/realmUtils';
import {initializeLevel} from './levelProgression';
import { logEvent } from '../diagnostics/log';
import {canonicalEntityId} from './namedEntities';
import {ENTITY_SAVE_FORMAT} from './entitySaveFormat';
import { catalogItem, resolveScenarioContent } from './entityCatalog';
import { sameCanonicalLocation } from './travel/locationIds';
import { backfillRelationshipIds, migrateRuntimePersonRecords, relationshipOf } from './ledger/affinityIdentity';
import type { PlayerLocation, SaveData, WorldInfo } from '@/types/game';

import type { ScenarioMod } from './schema';
import { buildExpandScenarioInitialization, type ExpandScenarioInitialization } from './expandInitializer';
import { settleNanhuangStageTransition, currentTravelCompanions, reconcileLastCardCompanions } from './travel/travelLedger';
import { withNativeScenarioLocationType } from './locationTypes';
import { advanceScenarioRuntime, createScenarioProgress, getInitialScenarioChapterId, type ScenarioProgressState, type ScenarioChronicleEntry } from './runtime';
import { applyScenarioRelationshipsToSave } from './relationships';
import { projectLegacyStaticRelations } from './legacyRelationText';
import { noteLineRelationLabel } from './lineRelationLabels';
import { claimsIntimateTitle } from './acquaintanceLedger';
import { getCanonRailProfile, isDefaultLineQuarantinedStageId } from './canonRail';
import { overlayQingyuStage02Opening } from './qingyuOpeningPlaytest';
import { overlayXingyuehuQuestPlaytestStage, XINGYUEHU_QUEST_PLAYTEST_KIND } from './xingyuehuQuestPlaytest';
import {
  overlayXingyuehuLandingPlaytestStage,
  XINGYUEHU_LANDING_PLAYTEST_EXTENSION_KEY,
  XINGYUEHU_LANDING_PLAYTEST_KIND,
} from './xingyuehuLandingPlaytest';
import { departedPresentNames } from './presence';
import { syncPlayerLedgers } from './identityLedger';
import { LINE_FLAG_PREFIX } from './lineOutcomes';
import { DEADLINE_FLAG_PREFIX } from './progressDeadlines';
import { applyTimelineInserts } from './timelineInserts';

export interface ScenarioModRuntimeState extends ScenarioProgressState {
  entitySaveFormat: number;
  /** 仅章拍地图入口写入；省略时沿用整关 rail，兼容既有存档。 */
  mapEntryStart?: string;
  questLineState: import('./questLines').LineState;
  schema: ScenarioMod['schema'];
  version: ScenarioMod['version'];
  modId: string;
  modName: string;
  modVersion: string;
  axisVersion?: string;
  axisOrder?: number;
  axisSeqLo?: number | null;
  axisSeqHi?: number | null;
  prevStageId?: string | null;
  prevStageName?: string | null;
  nextStageId?: string | null;
  nextStageName?: string | null;
  mode: 'strict';
  lockedFields: string[];
  contentAccess: NonNullable<ScenarioMod['rules']['contentAccess']>;
  currentChapterId: string | null;
  flags: Record<string, string | number | boolean | null>;
  canon: {
    factions: NonNullable<ScenarioMod['canon']>['factions'];
    locations: NonNullable<ScenarioMod['canon']>['locations'];
    characters: NonNullable<ScenarioMod['canon']>['characters'];
    playerRelationships: NonNullable<ScenarioMod['canon']>['playerRelationships'];
    relationships: NonNullable<ScenarioMod['canon']>['relationships'];
    skills: NonNullable<ScenarioMod['content']>['skills'];
    techniques: NonNullable<ScenarioMod['content']>['techniques'];
    items: NonNullable<ScenarioMod['content']>['items'];
  };
  opening: ScenarioMod['scenario']['opening'];
}

export interface StrictScenarioInitialization {
  worldInfo: WorldInfo;
  runtimeState: ScenarioModRuntimeState;
  initialLocation: PlayerLocation;
}

export function buildStrictScenarioInitialization(
  mod: ScenarioMod,
  generatedAt = new Date().toISOString(),
): StrictScenarioInitialization {
  // Pinia exposes the selected Mod as a reactive Proxy. Normalize the JSON
  // contract before cloning nested values into the save runtime.
  mod = resolveScenarioContent(mod);
  reservedStageWrites(mod.scenario).forEach(assertOrdinaryFlag);

  if (mod.rules.mode !== 'strict') {
    throw new Error(`Scenario Mod "${mod.manifest.id}" is not configured for strict initialization.`);
  }

  const continents = mod.world.continents || [];
  const factions = mod.canon?.factions || [];
  const factionRelationships = mod.canon?.factionRelationships || [];
  const locations = mod.canon?.locations || [];
  const openingLocation = locations.find(location => sameCanonicalLocation(location.id, mod.scenario.opening.locationId)) || locations[0];
  const firstContinentName = continents[0]?.name || '未定大陆';
  const mapConfig = mod.world.map?.mapConfig || {
    width: 10000,
    height: 10000,
    minLng: 0,
    maxLng: 10000,
    minLat: 0,
    maxLat: 10000,
  };

  const worldInfo: WorldInfo = {
    世界名称: mod.world.name,
    世界背景: mod.world.background,
    世界纪元: mod.world.era,
    特殊设定: [...(mod.world.specialRules || [])],
    生成时间: generatedAt,
    版本: `scenario-mod:${mod.manifest.id}@${mod.manifest.version}`,
    大陆信息: continents.map(continent => ({
      名称: continent.name,
      name: continent.name,
      描述: continent.description || '',
      大洲边界: continent.bounds ? structuredClone(continent.bounds) : undefined,
      主要势力: factions
        .filter(faction => {
          const headquarters = locations.find(location => location.id === faction.headquartersLocationId);
          return !headquarters?.continentId || headquarters.continentId === continent.id;
        })
        .map(faction => faction.name),
    })),
    势力信息: factions.map(faction => {
      const headquarters = locations.find(location => location.id === faction.headquartersLocationId);
      const continent = continents.find(item => item.id === headquarters?.continentId);
      return {
        id: canonicalEntityId('faction',faction.id),
        名称: faction.name,
        类型: faction.type || '中立宗门',
        等级: faction.level || '三流',
        所在大洲: continent?.name || firstContinentName,
        位置: headquarters?.coordinates ? structuredClone(headquarters.coordinates) : headquarters?.name || '位置未定',
        势力范围: faction.territory ? structuredClone(faction.territory) : undefined,
        描述: faction.description || '',
        特色: faction.features || [],
        对外关系: factionRelationships
          .filter(rel => rel.fromFactionId === faction.id || rel.toFactionId === faction.id)
          .map(rel => {
            const otherId = rel.fromFactionId === faction.id ? rel.toFactionId : rel.fromFactionId;
            return { 目标势力: factions.find(item => item.id === otherId)?.name || otherId, 关系: rel.relation, 分数: rel.score };
          }),
      };
    }),
    地点信息: locations.map(location => {
      const continent = continents.find(item => item.id === location.continentId);
      const faction = factions.find(item => item.id === location.factionId);
      return withNativeScenarioLocationType({
        id: canonicalEntityId('location',location.id),
        名称: location.name,
        country: location.country,
        位置: continent?.name || firstContinentName,
        ...(location.region ? { 地域: location.region } : {}),
        coordinates: location.coordinates ? structuredClone(location.coordinates) : undefined,
        坐标: location.coordinates ? structuredClone(location.coordinates) : undefined,
        描述: location.description || '',
        特色: location.features?.join('、') || '',
        安全等级: location.safety || '较安全',
        开放状态: location.status || '开放',
        相关势力: faction ? [faction.name] : [],
      }, location.type);
    }),
    地图配置: mapConfig,
  };
  (worldInfo as unknown as Record<string, unknown>).剧本地图 = {
    atlasId: mod.world.map?.atlasId,
    locked: mod.world.map?.locked ?? mod.rules.mode === 'strict',
    backgroundImage: mod.world.map?.backgroundImage,
  };

  const runtimeState: ScenarioModRuntimeState = {
    schema: mod.schema,
    version: mod.version,
    modId: mod.manifest.id,
    modName: mod.manifest.name,
    modVersion: mod.manifest.version,
    axisVersion: mod.manifest.axisVersion,
    axisOrder: mod.manifest.axisOrder,
    axisSeqLo: mod.manifest.axisSeqLo,
    axisSeqHi: mod.manifest.axisSeqHi,
    prevStageId: mod.manifest.prevStageId,
    prevStageName: mod.manifest.prevStageName,
    nextStageId: mod.manifest.nextStageId,
    nextStageName: mod.manifest.nextStageName,
    mode: 'strict',
    lockedFields: [...(mod.rules.lockedFields || [])],
    contentAccess: structuredClone(mod.rules.contentAccess || []),
    entitySaveFormat: ENTITY_SAVE_FORMAT,
    questLineState: {version:1,receipts:{}},
    currentChapterId: getInitialScenarioChapterId(mod),
    flags: { ...(mod.scenario.initialFlags || {}) },
    // 新档从建档起就是空数组：让"字段不存在"只代表旧档。
    // 否则新档第一轮也会走"首次登记不补发"分支，把真实完成的第一个事件吞掉。
    affinityGrantedEventIds: [],
    canon: {
      factions: structuredClone(mod.canon?.factions || []),
      locations: structuredClone(mod.canon?.locations || []),
      characters: structuredClone(mod.canon?.characters || []),
      playerRelationships: structuredClone(mod.canon?.playerRelationships || []),
      relationships: structuredClone(mod.canon?.relationships || []),
      skills: structuredClone(mod.content?.skills || []),
      techniques: structuredClone(mod.content?.techniques || []),
      items: structuredClone(mod.content?.items || []),
    },
    opening: structuredClone(mod.scenario.opening),
    ...createScenarioProgress(mod),
  };

  const locationName = openingLocation?.name || '开场地点';
  const continentName = continents.find(item => item.id === openingLocation?.continentId)?.name || firstContinentName;
  const openingCoordinates = openingLocation?.coordinates || { x: 5000, y: 5000 };

  return {
    worldInfo,
    runtimeState,
    initialLocation: {
      locationId: openingLocation ? canonicalEntityId('location',openingLocation.id) : undefined,
      描述: `${canonicalLocationCountry(openingLocation?.id) || continentName}·${locationName}`,
      x: openingCoordinates.x,
      y: openingCoordinates.y,
    },
  };
}

/**
 * 开局对齐出生年：出生年 = 当前年 − 年龄。年龄取 角色.属性.寿命.当前，没有就取开局预设的 age；都没有记 LCQ-SAV-019，不猜。
 * 出生的月日晚于开局日期时改成开局当天，免得刚开局就少算一岁。寿元（寿命.上限）不动。
 */
export function alignBirthWithStartYear(save: SaveData, presetAge?: unknown): boolean {
  const now = (save as any)?.元数据?.时间, identity = (save as any)?.角色?.身份;
  const life = Number((save as any)?.角色?.属性?.寿命?.当前), preset = Number(presetAge), year = Number(now?.年);
  const age = Number.isFinite(life) && life > 0 ? life : Number.isFinite(preset) && preset > 0 ? preset : NaN;
  if (!identity || !Number.isFinite(year) || !Number.isFinite(age)) {
    logEvent({ code: 'LCQ-SAV-019', detail: { hasIdentity: !!identity, year: now?.年 ?? null, life: (save as any)?.角色?.属性?.寿命?.当前 ?? null, presetAge: presetAge ?? null } });
    return false;
  }
  const birth = identity.出生日期 && typeof identity.出生日期 === 'object' ? identity.出生日期 : {};
  const month = Number(birth.月) || 1, day = Number(birth.日) || 1, nowMonth = Number(now.月) || 1, nowDay = Number(now.日) || 1;
  const later = month > nowMonth || (month === nowMonth && day > nowDay);
  identity.出生日期 = { ...birth, 年: year - Math.floor(age), 月: later ? nowMonth : month, 日: later ? nowDay : day };
  return true;
}

export function applyStrictScenarioInitializationToSave(
  saveData: SaveData,
  initialization: StrictScenarioInitialization,
  grantStarterInventory = true,
  alignBirth = true,
): SaveData {
  const next = structuredClone(saveData);
  next.世界 = {
    ...(next.世界 || {}),
    信息: initialization.worldInfo,
    状态: {
      ...((next.世界?.状态 as Record<string, unknown>) || {}),
      剧本模组: initialization.runtimeState,
    },
  };
  stampCharacterPhases(next);
  next.角色.位置 = initialization.initialLocation;
  initializeLevel(next);
  // 出生年只在新开档对齐（按原著当下年）；切关沿用存档出生年（年龄＝当前年−出生年现算），否则跳年后每次切关都把出生年往后挪。
  if (alignBirth && alignBirthWithStartYear(next, initialization.runtimeState.opening?.creationPreset?.age)) {
    enableLifespanCache(next);
  }
  // 直接从插入点之后的关卡开局或切关时，已经过了的时间线插入事件静默补拨（不播过场）；在对齐出生年之后，年龄跟着长。
  applyTimelineInserts(next, { silent: true });
  if(initialization.runtimeState.modId==='lcq.stage_01'){
    const item=catalogItem('lcq.item.np012');
    if(item){next.角色.背包 ||= {金钱:{},物品:{}} as any;next.角色.背包.物品 ||= {};
      next.角色.背包.物品[item.id] ||= {物品ID:item.id,名称:item.name,描述:item.description,类型:'其他',数量:1,品质:{quality:'凡',grade:0},已装备:false} as any;}
  }
  next.系统.扩展 = {
    ...(next.系统.扩展 || {}),
    剧本模组: {
      modId: initialization.runtimeState.modId,
      modName: initialization.runtimeState.modName,
      modVersion: initialization.runtimeState.modVersion,
      mode: initialization.runtimeState.mode,
    },
  };
  return noteEstablishedRelations(applyScenarioRelationshipsToSave(next, {
    ...initialization.runtimeState.canon,
    opening: initialization.runtimeState.opening,
  }, initialization.worldInfo.生成时间, grantStarterInventory));
}

export async function resolveInitialWorldInfo(
  scenarioMod: ScenarioMod | null,
  generateWorld: () => Promise<WorldInfo>,
): Promise<{
  worldInfo: WorldInfo;
  strictInitialization?: StrictScenarioInitialization;
  expandInitialization?: ExpandScenarioInitialization;
}> {
  if (scenarioMod?.rules.mode === 'strict') {
    const strictInitialization = buildStrictScenarioInitialization(scenarioMod, new Date().toISOString());
    return { worldInfo: strictInitialization.worldInfo, strictInitialization };
  }
  const generatedWorld = await generateWorld();
  if (scenarioMod?.rules.mode === 'expand') {
    const expandInitialization = buildExpandScenarioInitialization(scenarioMod, generatedWorld);
    return { worldInfo: expandInitialization.worldInfo, expandInitialization };
  }
  return { worldInfo: generatedWorld };
}

// ===== 关卡切换（消费 stage_ready 信号；此前信号存在但无任何代码执行切关） =====
export interface StageTransitionResult {
  saveData: SaveData;
  ok: boolean;
  reason?: string;
  from?: string;
  to?: string;
  toName?: string;
}

function findLedgerIdCollision(
  fresh: Record<string, unknown> | undefined,
  inherited: Record<string, unknown>,
): string | undefined {
  const freshIds = new Set(Object.keys(fresh || {}));
  return Object.keys(inherited).find(id => freshIds.has(id));
}

/**
 * 把存档推进到下一关：换 世界.信息/剧本模组运行时/开场位置，
 * 但**保留**玩家全部状态与 NPC 累积关系（好感度/与玩家关系/记忆），并携带不在新关花名册的旧 NPC。
 * 仅当 nextStageReadyId 就绪（本关关键剧情已完成）才允许。
 */
export function transitionToNextScenarioStage(saveData: SaveData, modsOverride?: ScenarioMod[]): StageTransitionResult {
  return transitionScenarioStage(saveData, modsOverride);
}

/** Only map selections call this entry; retain the paused source independently of the target runtime. */
export function transitionToMapEntryStage(saveData: SaveData, entry: MapEntry, mods?: ScenarioMod[]): StageTransitionResult {
  if (!mapEntryReady(saveData, entry)) return { saveData, ok: false, reason: '入口尚未开放' };
  const source = structuredClone(saveData);
  const result = transitionScenarioStage(source, mods, entry);
  if (result.ok) {
    const ext = (result.saveData as any).系统.扩展;
    ext.mapEntryResume = { entryId: entry.id, runtime: structuredClone((saveData as any).世界.状态.剧本模组), position: structuredClone(saveData.角色.位置) };
    if (entry.start) (ext.mapEntryVisits ||= {})[entry.id] = true;
  }
  return result;
}

function loadBuiltinMods(): ScenarioMod[] | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- builtins use require.context and are unavailable to the Node harness.
    return (require('./builtins') as { BUILTIN_SCENARIO_MODS: ScenarioMod[] }).BUILTIN_SCENARIO_MODS;
  } catch { return undefined; /* lcq-allow: 调用方按「内置剧情模组不可用」拒绝切关 */ }
}

/** 跨关携带的世界线 flag（切关与地图入口返回同一口径）。 */
function isWorldlineFlagKey(key: string, persistentContractFlags: ReadonlySet<string>): boolean {
  return persistentContractFlags.has(key)
    || contentPackConsequenceFlagIds().has(key)
    || key.startsWith('branch.')
    || key.startsWith('scene.')
    || key.startsWith('character.')
    || key.endsWith('.void')
    || key.startsWith('world.baihu.')
    || key.startsWith(LINE_FLAG_PREFIX)
    || key.startsWith(DEADLINE_FLAG_PREFIX)
    || key === 'event.gamble_bond_signed.refused_capture'
    || key === 'event.gamble_bond_signed.outcome';
}

const eventGrantFields = ['affinityGrantedEventIds', 'reputationGrantedEventIds'] as const;
type EventGrantField = typeof eventGrantFields[number];
type EventRewardState = Pick<ScenarioModRuntimeState, 'completedEventIds' | 'affinityGrantedEventIds'> & {
  reputationGrantedEventIds?: string[];
  offscreenResolvedEventIds?: string[];
};
type PendingEventGrants = Record<EventGrantField, Set<string>>;

/** 恢复亲历进度；历史奖励只登记，来源中确知尚未结算的奖励留给下一次推进。 */
function restoreChronicleEventProgress(runtime: ScenarioModRuntimeState & {
  chronicle?: ScenarioChronicleEntry[];
  reputationGrantedEventIds?: string[];
}, pendingSources: EventRewardState[]): PendingEventGrants {
  // 必须在写回 completed/granted 前计算（返回路径的 runtime 本身也是来源之一）。
  // 声望、好感各算各的；已结算记录优先：任一来源记为已结算（或场外结算）的事件，别的来源即使还挂着待结算也不再发。
  const settled = Object.fromEntries(eventGrantFields.map(field => [field, new Set(pendingSources.flatMap(source => [
    // 缺字段的旧档来源：其全部完成事件视为已结算，只登记，不反推补发。
    ...(Array.isArray(source[field]) ? source[field] : source.completedEventIds || []),
    ...(source.offscreenResolvedEventIds || []),
  ]))])) as PendingEventGrants;
  const pending = Object.fromEntries(eventGrantFields.map(field => [field,
    new Set(pendingSources.flatMap(source => source.completedEventIds || []).filter(id => !settled[field].has(id)))])) as PendingEventGrants;
  const recorded = new Set((runtime.chronicle || [])
    .filter(entry => entry.type === 'event' && entry.stageId === runtime.modId)
    .map(entry => entry.id));
  const restored = runtime.events.filter(event => recorded.has(`chronicle.${runtime.modId}.${event.id}`));
  const ids = restored.map(event => event.id);
  for (const field of eventGrantFields) {
    // 缺字段的旧档须登记全部既有完成事件，不能因创建了部分数组而意外补发。
    const granted = runtime[field] === undefined ? runtime.completedEventIds : runtime[field];
    pending[field] = new Set(ids.filter(id => pending[field].has(id)));
    // 已结算优先覆盖 runtime 全部已完成事件：编年史里没有的拍，别的来源已结算时也要补上标记，否则内部推进会再发一次。
    const settledElsewhere = (runtime.completedEventIds || []).filter(id => settled[field].has(id));
    runtime[field] = [...new Set([...granted, ...ids, ...settledElsewhere])].filter(id => !pending[field].has(id));
  }
  runtime.completedEventIds = [...new Set([...runtime.completedEventIds, ...ids])];
  runtime.activeEventIds = runtime.activeEventIds.filter(id => !ids.includes(id));
  for (const event of restored) {
    for (const condition of event.completion || []) {
      // 完成合同的 flag 等值条件可以精确恢复；不从历史反推背包、数值或其他世界状态。
      if (condition.path.startsWith('flags.') && condition.operator === 'eq' && condition.value !== undefined) {
        runtime.flags[condition.path.slice('flags.'.length)] = condition.value;
      }
    }
  }
  return pending;
}

/**
 * R-087 唯一例外：开局前就已成立、不依赖玩家选择的既定初始关系。关卡预填关系标了 establishedBeforeStart 的，
 * 建档把预填写进存档时留一条初始回执（lineRelationLabels.ts），这条关系名才算确认过的名分。没标的预填照旧写进存档，但不算确认。
 * 只认存档标签此刻与预填逐字相同的。切关也经过这里，哪些回执作数由切关那边筛（只留连续游玩中第一次登记的人的）。
 */
function noteEstablishedRelations(save: SaveData): SaveData {
  const runtime = (save as any).世界?.状态?.剧本模组;
  for (const declared of runtime?.canon?.playerRelationships || []) {
    if (declared?.establishedBeforeStart !== true) continue;
    const npc = relationshipOf(save as any, declared.characterId)?.profile as { 与玩家关系?: unknown; 名字?: unknown } | undefined;
    if (!npc || npc.与玩家关系 !== declared.relation) continue;
    noteLineRelationLabel(runtime, declared.characterId, { label: declared.relation, atTurn: Math.max(0, Number(runtime.worldTurn) || 0), initialStageId: String(runtime.modId || ''), characterId: declared.characterId, establishedBeforeStart: true }, typeof npc.名字 === 'string' ? npc.名字 : undefined);
  }
  return save;
}

/** 切关内部推进只激活剧情；恢复的待结算奖励仍由玩家下一次推进发放。 */
function advanceWithDeferredEventGrants(saveData: SaveData, pending: PendingEventGrants): ReturnType<typeof advanceScenarioRuntime> {
  const next = structuredClone(saveData);
  const runtime = (next as any).世界.状态.剧本模组 as EventRewardState;
  // 临时屏蔽内部推进的奖励扫描；完成列表始终保留，章/拍收束仍走生产路径。
  for (const field of eventGrantFields) runtime[field] = [...new Set([...(runtime[field] || []), ...pending[field]])];
  const advanced = advanceScenarioRuntime(next);
  const advancedRuntime = (advanced.saveData as any).世界.状态.剧本模组 as EventRewardState;
  for (const field of eventGrantFields) {
    advancedRuntime[field] = (advancedRuntime[field] || []).filter(id => !pending[field].has(id));
  }
  return advanced;
}

/**
 * 自由行动账里属于「本局经济规则」的部分，切关、地图入口往返都带着走：已结算的幂等键、同一拍同一人只动一次的记录、
 * 同类重复递减的窗口、传功预算与冷却、夺取递减。它们按游戏时间和叙事回合记，这两个钟不随切关重置；不带的话换一关
 * 重复行为又拿到首次数值。focus（本回合被作用的人）是当前场景的临时状态，不带。
 */
function carriedFreeActionState(runtime: any): Record<string, unknown> | undefined {
  const state = runtime?.freeAction;
  if (!state || typeof state !== 'object' || Array.isArray(state)) return undefined;
  const ledger = structuredClone(state) as Record<string, unknown>;
  delete ledger.focus;
  return ledger;
}

/**
 * 地图入口关走完后回到出发关：以入关时存下的出发关 runtime（mapEntryResume.runtime）为底恢复关内进度，
 * 玩家历史（编年史、身份/相识/知识账、世界线 flag 等）取入口关当前值。不另计时，不重发初始物品。
 */
export function transitionFromMapEntryStage(saveData: SaveData, modsOverride?: ScenarioMod[]): StageTransitionResult {
  const target = mapEntryReturnTarget(saveData);
  if (!target) return { saveData, ok: false, reason: '入口关剧情尚未走完' };
  const { entry } = target;
  const mods = modsOverride || loadBuiltinMods();
  const mod = mods?.find(item => item.manifest.id === target.base.modId);
  if (!mod) return { saveData, ok: false, reason: `未找到出发关模组 ${target.base.modId}` };
  const next = structuredClone(saveData) as any;
  const cur = next.世界.状态.剧本模组;
  const ext = next.系统.扩展;
  syncPlayerLedgers(cur);
  if (cur.gameOver) return { saveData, ok: false, reason: '本局已结束' };
  const base = structuredClone(ext.mapEntryResume.runtime);
  const persistent = contentPackPersistentFlagIds();
  const keepFlags = (flags: Record<string, unknown> | undefined, worldline: boolean) =>
    Object.fromEntries(Object.entries(flags || {}).filter(([key]) => isWorldlineFlagKey(key, persistent) === worldline));
  // 入关时入口关拿到的是出发关世界线 flag 的副本，入口关的值更新；出发关自己的事件 flag 原样恢复，入口关的关内 flag 不带回。
  base.flags = { ...keepFlags(base.flags, false), ...keepFlags(cur.flags, true) };
  const chronicle = structuredClone(Array.isArray(cur.chronicle) ? cur.chronicle : []);
  const chronicleId = `chronicle.mapEntryReturn.${entry.id}`;
  if (!chronicle.some((item: any) => item?.id === chronicleId)) {
    chronicle.push({
      // 章拍入口可从后续关返回：记走完的那一关，与标题同源。
      id: chronicleId, type: 'stage', stageId: String(cur.modId),
      title: entry.returnChronicleTextId ? mapEntryReturnText(entry.returnChronicleTextId, base) : `完成「${cur.modName || cur.modId}」`,
      sequence: chronicle.length + 1,
    });
  }
  base.chronicle = chronicle;
  // lineRelationLabels：人物线写下的名分回执，是玩家历史，入口关里新写的要带回来。
  for (const field of ['playerIdentities', 'acquaintances', 'stanceStates', 'playerKnowledge', 'pathReceipts', 'npcPrivateKnowledge', 'lineRelationLabels']) {
    if (base[field] === undefined && cur[field] === undefined) continue;
    base[field] = { ...(base[field] || {}), ...(cur[field] || {}) };
  }
  // 阶段登记按 seen 内的阶段 id 合并，保留出发关独有的首次登记位置。
  if (cur.characterPhases) {
    base.characterPhases = {
      ...cur.characterPhases,
      seen: { ...base.characterPhases?.seen, ...cur.characterPhases.seen },
    };
  }
  // 自由行动的重复递减、已结算回执等以入口关当前值为准（入关时就是从出发关带过去的），不退回入关前的快照。
  const freeActionLedger = carriedFreeActionState(cur);
  if (freeActionLedger) base.freeAction = freeActionLedger;
  for (const field of ['divergences', 'questLineState', 'inventoryTransferReceipts', 'locationLoot', 'sceneLedger', 'personIdentities', 'reconciledRegistryVersion', 'baihuGambleRefusal', 'beatConsequenceReceipts', 'partyStandby']) {
    if (cur[field] !== undefined) base[field] = structuredClone(cur[field]);
  }
  const departed = [...new Set([...(base.departedCast || []), ...(cur.departedCast || [])])];
  if (departed.length) base.departedCast = departed;
  // 出发关快照里的路途卡是入关前存的：同行名单按现在的在队账对一次，已离队的人（如凝羽）不跟着快照回来。
  reconcileLastCardCompanions(base);
  // 出发关快照里可能残留入关前的开场卡，不能再展示。
  delete base.stageEntryPresentation;
  next.世界.状态.剧本模组 = base;
  next.世界.信息 = buildStrictScenarioInitialization(mod).worldInfo;
  next.角色.位置 = structuredClone(ext.mapEntryResume.position);
  ext.剧本模组 = { modId: base.modId, modName: base.modName, modVersion: base.modVersion, mode: base.mode };
  delete ext.mapEntryResume;
  backfillRelationshipIds(next, base.canon?.characters);
  // 最近一段正文附带的建议是按入口关写的（同地图抵达 clearDepartureActionOptions）。
  const latest = next.系统?.历史?.叙事?.at?.(-1);
  if (latest && Array.isArray(latest.actionOptions) && latest.actionOptions.length) latest.actionOptions = [];
  // 同关入口在快照之后完成的拍也要恢复，避免旧完成列表重放新编年史里的事件。
  const pendingGrants = restoreChronicleEventProgress(base, [cur, base]);
  const advanced = advanceWithDeferredEventGrants(next, pendingGrants);
  const advancedRuntime = (advanced.saveData as any).世界.状态.剧本模组;
  const presentation = entry.returnTextId ? mapEntryReturnText(entry.returnTextId, base) : '';
  if (presentation) {
    advancedRuntime.stageEntryPresentation = {
      fromStageId: String(cur.modId),
      ...(cur.modName ? { fromStageName: String(cur.modName) } : {}),
      toStageId: String(base.modId),
      ...(base.modName ? { toStageName: String(base.modName) } : {}),
      enteredAtTurn: Math.max(0, Number(advancedRuntime.worldTurn) || 0),
      text: presentation,
    };
  }
  syncStoryStatuses(advanced.saveData);
  return { saveData: advanced.saveData, ok: true, from: cur.modId, to: base.modId, toName: base.modName };
}

function transitionScenarioStage(saveData: SaveData, modsOverride?: ScenarioMod[], entry?: MapEntry): StageTransitionResult {
  const rt = (saveData as any)?.世界?.状态?.剧本模组;
  if (!rt?.modId) return { saveData, ok: false, reason: '当前存档无剧本运行时' };
  const demoEnd = (saveData as any)?.系统?.扩展?.清羽记开局;
  if (demoEnd?.kind === 'qingyu-demo-v1' && demoEnd.endEventId && demoEnd.endModId === rt.modId
    && rt.completedEventIds?.includes(demoEnd.endEventId)) {
    return { saveData, ok: false, reason: '本期南荒试玩已结束' };
  }
  const configuredTargetId = entry?.stageId || rt.nextStageId;
  if (!configuredTargetId) return { saveData, ok: false, reason: '已是最终关，无下一关' };
  if (!entry && rt.nextStageReadyId !== configuredTargetId) return { saveData, ok: false, reason: '本关关键剧情尚未完成' };
  const mods = modsOverride || loadBuiltinMods();
  if (!mods) return { saveData, ok: false, reason: '内置剧情模组不可用' };
  let targetId = configuredTargetId;
  let mod = (mods || []).find(item => item.manifest.id === targetId);
  const skipped = new Set<string>();
  // Do not silently enter a legacy freeform/mismatched stage from the default
  // route. Follow its declared continuation; entering it itself requires IF.
  while (mod && isDefaultLineQuarantinedStageId(targetId)) {
    if (skipped.has(targetId)) return { saveData, ok: false, reason: `隔离关卡转场循环：${targetId}` };
    skipped.add(targetId);
    targetId = mod.manifest.nextStageId || '';
    mod = targetId ? (mods || []).find(item => item.manifest.id === targetId) : undefined;
  }
  if (!mod) return { saveData, ok: false, reason: `未找到下一关模组 ${targetId}` };
  if (entry?.start) {
    const chapter = mod.scenario.chapters?.find(c => c.id === entry.start!.chapterId);
    const rail = getCanonRailProfile({ modId: targetId });
    if (!chapter?.eventIds?.includes(entry.start.eventId) || !rail?.orderedEventIds.includes(entry.start.eventId)) {
      return { saveData, ok: false, reason: '入口章/拍不在目标关主线上' };
    }
  }
  if ((saveData as any)?.系统?.扩展?.清羽记开局?.kind === 'qingyu-demo-v1') {
    mod = overlayQingyuStage02Opening(mod);
  }
  if ((saveData as any)?.系统?.扩展?.星月湖任务线试玩?.kind === XINGYUEHU_QUEST_PLAYTEST_KIND) {
    mod = overlayXingyuehuQuestPlaytestStage(mod);
  } else if ((saveData as any)?.系统?.扩展?.[XINGYUEHU_LANDING_PLAYTEST_EXTENSION_KEY]?.kind === XINGYUEHU_LANDING_PLAYTEST_KIND) {
    mod = overlayXingyuehuLandingPlaytestStage(mod);
  }

  mod=overlayPackPlaytestOpening(mod,(saveData as any)?.系统?.扩展);
  // 身份账与收束档：取快照前先补同步一次，防止本关最后一拍完成的事件没入账就被切关丢掉（completedEventIds 按新关重置）。
  syncPlayerLedgers(rt);
  // 补同步可能让进度期限到期并按 onDue 结束本局（补充设计稿 2026-10-26 §10-T10）：不切关，否则 gameOver 留在旧关、due 锁存却被新关继承
  if (rt.gameOver) return { saveData, ok: false, reason: '本局已结束' };
  backfillRelationshipIds(saveData, rt.canon?.characters);
  // 跨关带走的关系标签要有来路：R-087 之前的旧静态名分先按已知旧文投影掉（读档时也做，这里兜住没经过读档修补的存档），见 legacyRelationText.ts。
  projectLegacyStaticRelations(saveData);
  const relationSnapshot = structuredClone((saveData as any)?.社交?.关系 || {});
  // 本局已经登记过的人（按记录键和人物 id 都认）：切关后他们一律用旧档的关系，新关的预填与他们无关。
  const knownRelationIds = new Set<string>(Object.entries<any>(relationSnapshot).flatMap(([key, npc]) => [key, ...(npc?.角色ID ? [String(npc.角色ID)] : [])]));
  // 世界线分歧是玩家历史，不是当前关卡模板数据。切关时必须跨关携带；
  // 关内进度先按模板初始化，目标关已有的编年史事件在首次推进前恢复。
  const divergenceSnapshot = structuredClone(Array.isArray(rt.divergences) ? rt.divergences : []);
  stampCharacterPhases(saveData);
  const chronicleSnapshot = structuredClone(Array.isArray(rt.chronicle) ? rt.chronicle : []);
  // 相识账本同理：玩家见过谁是**玩家历史**，换一关不会变回没见过。
  // 不继承的话，孙寿在云龙认识过的事实到燕歌就消失，stage-projection 又会按原著快照
  // 直接给她"内宅侍婢"的身份——正是 R3-12 要解决的那个矛盾。
  const acquaintanceSnapshot = structuredClone(
    rt.acquaintances && typeof rt.acquaintances === 'object' ? rt.acquaintances : {},
  );
  // 身份账同理：持有/撤销过哪些身份是玩家历史，跨关携带。
  const playerIdentitiesSnapshot = structuredClone(
    rt.playerIdentities && typeof rt.playerIdentities === 'object' ? rt.playerIdentities : {},
  );
  const departedCastSnapshot = [...new Set(departedPresentNames(rt))];
  // 关系姿态同理：滞回状态跨关保留，否则每次切关姿态都从瞬时值重来，
  // "维持 ≥1 游戏日才翻档"在关卡边界上就失效了。
  const stanceSnapshot = structuredClone(
    rt.stanceStates && typeof rt.stanceStates === 'object' ? rt.stanceStates : {},
  );
  const playerKnowledgeSnapshot = structuredClone(
    rt.playerKnowledge && typeof rt.playerKnowledge === 'object' ? rt.playerKnowledge : {},
  );
  const pathReceiptsSnapshot = structuredClone(
    rt.pathReceipts && typeof rt.pathReceipts === 'object' ? rt.pathReceipts : {},
  );
  const npcPrivateKnowledgeSnapshot = structuredClone(
    rt.npcPrivateKnowledge && typeof rt.npcPrivateKnowledge === 'object' ? rt.npcPrivateKnowledge : {},
  );
  const inventoryTransferReceiptsSnapshot = structuredClone(
    Array.isArray(rt.inventoryTransferReceipts) ? rt.inventoryTransferReceipts : [],
  );
  // 章拍入口是半路离开，另用一个 id：日后正常走完这一关再切到同一目标关时，「完成」条目仍能记上。
  const stageChronicleId = entry?.start ? `chronicle.mapEntry.${entry.id}` : `chronicle.stage.${rt.modId}.${targetId}`;
  if (!chronicleSnapshot.some((item: any) => item?.id === stageChronicleId)) {
    chronicleSnapshot.push({
      id: stageChronicleId,
      type: 'stage', stageId: String(rt.modId || ''),
      title: `${entry?.start ? '暂离' : '完成'}「${rt.modName || rt.modId}」`,
      detail: `进入「${mod.manifest.name}」`,
      sequence: chronicleSnapshot.length + 1,
    });
  }
  const persistentContractFlags = contentPackPersistentFlagIds();
  const inheritedWorldlineFlags = Object.fromEntries(Object.entries(rt.flags || {}).filter(([key]) => isWorldlineFlagKey(key, persistentContractFlags)));
  const inheritedBaihuGambleRefusal = rt.baihuGambleRefusal && typeof rt.baihuGambleRefusal === 'object'
    ? structuredClone(rt.baihuGambleRefusal)
    : undefined;
  const initialization = buildStrictScenarioInitialization(mod);
  const next = applyStrictScenarioInitializationToSave(saveData, initialization, false, false);
  // 回填累积关系：旧值(好感/关系/记忆等)优先，新关正典只补新增字段
  const relations = (next as any).社交.关系 as Record<string, any>;
  // 连续游玩中第一次登记的人（晚登场）：新关的人物卡和预填是按「玩家照原著走过前面」写的，不能直接当成本局事实（规则库 R-063：
  // 不预填正向好感、不预填记忆，负向预填保留）。
  //   - 记忆清空：这条记录刚由建档建出来，里面只有两类静态文字——人物卡自带的记忆（profile.memories）和预填共同记忆。
  //     背景留在人物资料层（canon.characters[].profile），之后真的发生的事和互动照常往这里写。有没有预填关系都一样（只在 NPC 关系边里的人也清）。
  //   - 正向预填好感归 0。
  //   - 预填的关系名声称亲密名分的换成「相识」（名分只由人物线确认事件写入）；标了开局前既定的例外（R-087），留初始回执、原文保留。
  // 直接从这一关开档不走这里，预填照旧。
  const declaredIds = new Set((mod.canon?.playerRelationships || []).map(item => item.characterId));
  // 新关建档时给所有标了开局前既定的预填都留了初始回执（并在新关的相识账本记了一笔）；只有晚登场的人的作数。
  const freshRuntime = (next as any).世界.状态.剧本模组;
  const freshReceipts: Record<string, any> = freshRuntime.lineRelationLabels || {};
  delete freshRuntime.lineRelationLabels;
  const established: Record<string, any> = {};
  const lateIds = new Set<string>();
  for (const [key, npc] of Object.entries<any>(relations)) {
    if (!npc || typeof npc !== 'object' || knownRelationIds.has(key) || (npc.角色ID && knownRelationIds.has(String(npc.角色ID)))) continue;
    const id = String(npc.角色ID || key);
    lateIds.add(id);
    npc.记忆 = [];
    if ((declaredIds.has(id) || declaredIds.has(key)) && (Number(npc.好感度) || 0) > 0) npc.好感度 = 0;
    if (freshReceipts[id]?.label === npc.与玩家关系) established[id] = freshReceipts[id];
    else if (claimsIntimateTitle(npc.与玩家关系)) npc.与玩家关系 = '相识';
  }
  // 已登记的人沿用旧档关系：新关给他们留的初始回执、相识账本那一笔都不作数（旧档的相识账本随后整本带过来）。
  for (const id of Object.keys(freshReceipts)) if (!lateIds.has(id)) delete freshRuntime.acquaintances?.[id];
  for (const [name, old] of Object.entries<any>(relationSnapshot)) {
    if (relations[name]) {
      const fresh = relations[name];
      // 已登记者的关系、好感和记忆是存档独有的字段。先移除模板值，连缺失状态一起继承。
      const defaults = { ...fresh };
      for (const field of ['与玩家关系', '好感度', '记忆']) delete defaults[field];
      relations[name] = { ...defaults, ...old, 名字: fresh.名字, 境界: (levelOf(fresh.境界)??-1)>(levelOf(old.境界)??-1)?fresh.境界:old.境界||fresh.境界 };
    } else {
      relations[name] = old; // 跨关携带旧 NPC（后宫/同行者不因换关消失）
    }
  }
  backfillRelationshipIds(next, (next as any).世界.状态.剧本模组?.canon?.characters);
  const newRuntime = (next as any).世界.状态.剧本模组;
  if (rt.questLineState) newRuntime.questLineState = structuredClone(rt.questLineState);
  migrateRuntimePersonRecords(newRuntime);
  const knowledgeCollision = findLedgerIdCollision(newRuntime.playerKnowledge, playerKnowledgeSnapshot);
  if (knowledgeCollision) {
    return { saveData, ok: false, reason: `跨关玩家知识 ID 冲突：${knowledgeCollision}` };
  }
  const pathCollision = findLedgerIdCollision(newRuntime.pathReceipts, pathReceiptsSnapshot);
  if (pathCollision) {
    return { saveData, ok: false, reason: `跨关路径回执 ID 冲突：${pathCollision}` };
  }
  newRuntime.reconciledRegistryVersion = rt.reconciledRegistryVersion;
  if (divergenceSnapshot.length) newRuntime.divergences = divergenceSnapshot;
  for (const field of ['locationLoot', 'sceneLedger', 'personIdentities', 'beatConsequenceReceipts', 'partyStandby', 'lineRelationLabels']) if ((rt as any)[field]) (newRuntime as any)[field] = structuredClone((rt as any)[field]);
  // 晚登场的人里开局前既定的初始关系：回执并进带过来的回执账（两边的人不重叠）。
  if (Object.keys(established).length) (newRuntime as any).lineRelationLabels = { ...((newRuntime as any).lineRelationLabels || {}), ...established };
  const freeActionLedger = carriedFreeActionState(rt);
  if (freeActionLedger) (newRuntime as any).freeAction = freeActionLedger;
  if (chronicleSnapshot.length) newRuntime.chronicle = chronicleSnapshot;
  if (Object.keys(acquaintanceSnapshot).length) {
    newRuntime.acquaintances = { ...(newRuntime.acquaintances || {}), ...acquaintanceSnapshot };
  }
  if (Object.keys(playerIdentitiesSnapshot).length) {
    newRuntime.playerIdentities = { ...(newRuntime.playerIdentities || {}), ...playerIdentitiesSnapshot };
  }
  if (departedCastSnapshot.length) newRuntime.departedCast = departedCastSnapshot;
  migrateRuntimePersonRecords(newRuntime);
  if (Object.keys(stanceSnapshot).length) {
    newRuntime.stanceStates = { ...(newRuntime.stanceStates || {}), ...stanceSnapshot };
  }
  newRuntime.playerKnowledge = {
    ...(newRuntime.playerKnowledge || {}),
    ...playerKnowledgeSnapshot,
  };
  if (rt.characterPhases) newRuntime.characterPhases = structuredClone(rt.characterPhases);
  newRuntime.pathReceipts = {
    ...(newRuntime.pathReceipts || {}),
    ...pathReceiptsSnapshot,
  };
  newRuntime.npcPrivateKnowledge = {
    ...(newRuntime.npcPrivateKnowledge || {}),
    ...npcPrivateKnowledgeSnapshot,
  };
  if (inventoryTransferReceiptsSnapshot.length) {
    newRuntime.inventoryTransferReceipts = inventoryTransferReceiptsSnapshot;
  }
  Object.assign(newRuntime.flags, inheritedWorldlineFlags);
  if (inheritedBaihuGambleRefusal) {
    (newRuntime as { baihuGambleRefusal?: unknown }).baihuGambleRefusal = inheritedBaihuGambleRefusal;
  }
  // 行旅账跨关携带；转关强制路线先落回执再定位置（开场地点只在账为空时生效）。
  if (!entry) settleNanhuangStageTransition(next, newRuntime, String(rt.modId), targetId, rt.travelLedger, currentTravelCompanions(saveData, rt));
  if (entry?.start) {
    // 仅投影可达的后缀，不把跳过的章、拍、完成 flag 写进历史。
    const rail = getCanonRailProfile(newRuntime)!;
    const chapterIndex = newRuntime.chapters.findIndex((c: any) => c.id === entry.start!.chapterId);
    const chapter = newRuntime.chapters[chapterIndex];
    const skippedIds = new Set<string>([
      ...newRuntime.chapters.slice(0, chapterIndex).flatMap((c: any) => c.eventIds),
      ...chapter.eventIds.slice(0, chapter.eventIds.indexOf(entry.start.eventId)),
      ...rail.orderedEventIds.slice(0, rail.orderedEventIds.indexOf(entry.start.eventId)),
    ]);
    // rail 顺序可能跨章交错；起点之后的 rail 拍始终保留。
    for (const id of rail.orderedEventIds.slice(rail.orderedEventIds.indexOf(entry.start.eventId))) skippedIds.delete(id);
    // 挂在前章的可选拍，若前置拍都在起点之后（正常路线也要走到后缀才触发），改挂起始章保留；前置在被跳过部分的照旧略去。
    const doneBy = new Map<string, string>(newRuntime.events.flatMap((e: any) => [[`done.${e.id}`, e.id],
      ...(e.completion || []).map((c: any) => [c.path, e.id])]));
    const carriedIds = [...skippedIds].filter(id => {
      const event = newRuntime.events.find((e: any) => e.id === id);
      if (!event || event.critical !== false || rail.orderedEventIds.includes(id)) return false;
      const needs = (event.conditions || []).filter((c: any) => c.operator === 'eq' && c.value === true && doneBy.has(c.path)).map((c: any) => doneBy.get(c.path)!);
      return needs.length > 0 && needs.every((need: string) => !skippedIds.has(need));
    });
    for (const id of carriedIds) skippedIds.delete(id);
    newRuntime.events = newRuntime.events.filter((e: any) => !skippedIds.has(e.id));
    newRuntime.chapters = newRuntime.chapters.slice(chapterIndex).map((c: any) => ({ ...c, eventIds: c.eventIds.filter((id: string) => !skippedIds.has(id)) }));
    newRuntime.chapters[0].eventIds = [...new Set([...newRuntime.chapters[0].eventIds, ...carriedIds])];
    newRuntime.currentChapterId = entry.start.chapterId;
    newRuntime.activeEventIds = [];
    newRuntime.completedEventIds = newRuntime.completedEventIds.filter((id: string) => !skippedIds.has(id));
    newRuntime.mapEntryStart = entry.id;
  } else if (entry?.eventId) {
    // 从地图点入口地点入关，本身就是口信要玩家做的「决定前往」：不论之前点没点「先记下」，口信拍一律记为已完成。
    // 旧版只在「先记下」后才记完成，直接点地图入秦时口信拍原样带进秦关、仍是当前拍，
    // 主线目标停在「听取口信，决定何时前往咸阳」（真机 REPORT-8091-fbef6792）。
    const ext = (next as any).系统.扩展;
    ((ext.mapEntryMessages ||= {})[entry.id] ||= {}).done = true;
    newRuntime.completedEventIds = [...new Set([...newRuntime.completedEventIds, entry.eventId])];
    newRuntime.activeEventIds = newRuntime.activeEventIds.filter((id: string) => id !== entry.eventId);
  }
  const pendingGrants = !entry ? restoreChronicleEventProgress(newRuntime, [rt]) : undefined;
  // 立即推进一轮：激活新关首章/首批事件
  const advanced = pendingGrants ? advanceWithDeferredEventGrants(next, pendingGrants) : advanceScenarioRuntime(next);
  // 首轮推进做记忆格式修补时会将缺字段物化为空数组。只还原这种空值，保留新事件实际写入的记忆。
  const advancedRelations = advanced.saveData.社交?.关系;
  for (const [id, old] of Object.entries<any>(relationSnapshot)) {
    const npc = advancedRelations?.[id];
    if (old && !Object.hasOwn(old, '记忆') && Array.isArray(npc?.记忆) && !npc.记忆.length) delete npc.记忆;
  }
  const advancedRuntime = (advanced.saveData as any)?.世界?.状态?.剧本模组;
  if (advancedRuntime) {
    advancedRuntime.stageEntryPresentation = {
      fromStageId: String(rt.modId),
      ...(rt.modName ? { fromStageName: String(rt.modName) } : {}),
      toStageId: targetId,
      ...(mod.manifest.name ? { toStageName: mod.manifest.name } : {}),
      enteredAtTurn: Math.max(0, Number(advancedRuntime.worldTurn) || 0),
      text: entry?.start ? '' : String(mod.scenario.opening.text || '').trim(),
    };
  }
  // fee4：冰蛊等剧情来源状态原来只在「模型叙事可写状态」时由兜底入口补挂，清羽记本地叙事走不到，05/05b 从没挂上。进段时补挂一次。
  syncStoryStatuses(advanced.saveData);
  return { saveData: advanced.saveData, ok: true, from: rt.modId, to: targetId, toName: mod.manifest.name };
}
