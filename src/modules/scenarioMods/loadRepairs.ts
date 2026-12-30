import { backfillAbsenceActionMounts, mountAbsenceActionsOnMod } from './absenceVariants';
import promptLayers from '../../../mod-kit/prompt-layers.json';
import sacredFruit from './builtins/data/lyl.taiquan_sacred_fruit.json';
import { normalizeLocationCountry } from './locationCountry';
import retreat from './builtins/data/lyl.jiangzhou_retreat.json';
import blackSea from './builtins/data/lyl.lin_an_black_sea.json';
import afterfall from './builtins/data/lyl.taiquan_afterfall.json';
import taiquanCore from './builtins/data/lyl.taiquan_core_conflict.json';
import changganInterlude from './builtins/data/lyg.changgan_interlude.json';
import jiangzhouCounterwar from './builtins/data/lcq.stage_12_jiangzhou_counterwar.json';
import jiangzhouRetreat from './builtins/data/lyl.jiangzhou_retreat.json';
/**
 * 读档时一次性修复（幂等）：旧伤势按 statuses.migrations.json 迁移（原来只在第一次访问伤势时才迁）；剧情来源状态（冰蛊）补挂；
 * 身份账与国家线收束档按已完成事件回填（身份账设计稿 2026-10-25 §5）；唯一道具窄回填回执（补充设计稿 2026-10-26 §2.3 / Q5）；
 * 旧档练功上限改不设限（只迁一次，标记见 LOAD_MIGRATIONS_KEY）。
 */
import { injuryStore } from '@/modules/sceneModule/host/injuries';
import { syncStoryStatuses } from './freeAction/bingGu';
import { contractHash, syncPartyRejoinActions } from './partyRejoinActions';
import { syncPlayerLedgers } from './identityLedger';
import { repairFateStatuses } from './partyAbsenceRules';
import { repairPartyStandby } from './partySwapRules';
import { backfillItemReceipts, noteChronicleGap } from './itemProvenance';
import { logError, logEvent } from '../diagnostics/log';
import { applyTimelineInserts, timelineAppliedYears, timelineConfig } from './timelineInserts';
import { reconcileRegistryBirthdates } from './relationships';
import { isRegistryPerson, getRegistryCanonicalId, registryPersonIdsInText } from './characterResolver';
import { updateLifespanFromGameTime, lifespanCacheEnabled, enableLifespanCache, 计算起始年 } from '@/utils/lifespanCalculator';
import { debugLog } from '../diagnostics/debugLog';
import { settleBeatConsequences } from './beatConsequences';
import { projectLegacyStaticRelations } from './legacyRelationText';
import { stampCharacterPhases } from './characterPhases';
import { backfillSharedExperienceSuppress } from './sharedExperienceBackfill';
import stage01 from './builtins/data/lcq.stage_01.json';
import { CONTENT_PACKS, LINE_OUTCOME_JUDGEMENTS } from '../contentPacks';
import { lineOutcomeKey, lineOutcomeTiers, readLineOutcome, writeLineOutcome } from './lineOutcomes';
import type { ScenarioModEvent } from './schema';
import { migrateBatch6TextContracts, advanceScenarioRuntime, evaluateScenarioCondition, getCurrentStoryEventActions, recordStoryEventStructuredAction } from './runtime';
import stage03 from './builtins/data/lcq.stage_03.json';
import stage04b from './builtins/data/lcq.stage_04b_lingfei_baiyi_crisis.json';
import stage05b from './builtins/data/lcq.stage_05b.json';
import stage02 from './builtins/data/lcq.stage_02.json';
import stage03b from './builtins/data/lcq.stage_03b_snake_flower_bridge.json';
import stage04 from './builtins/data/lcq.stage_04.json';
import stage07 from './builtins/data/lcq.stage_07_qingyuan_jiankang.json';
import legacyEventConditions from './legacyEventConditions.json';
import stage08 from './builtins/data/lcq.stage_08_jiankang_coup.json';
import stage09 from './builtins/data/lcq.stage_09_trade_and_escape.json';
import stage10 from './builtins/data/lcq.stage_10_jiangzhou_shadow_war.json';
import stage11 from './builtins/data/lcq.stage_11_lieshan_battle.json';
import linAnBridge from './builtins/data/lyl.lin_an_bridge.json';
import xiaoyingzhouTrap from './builtins/data/lyl.xiaoyingzhou_blacksea_trap.json';
import luoyangCloudSecret from './builtins/data/lyl.luoyang_cloud_secret.json';
import hanPalaceEndgame from './builtins/data/lyl.han_palace_endgame.json';
import changganBegins from './builtins/data/lyg.changgan_begins.json';
import stage05 from './builtins/data/lcq.stage_05.json';
import stage06 from './builtins/data/lcq.stage_06.json';
import taiquanExpedition from './builtins/data/lyl.taiquan_expedition.json';
import luoyangCoup from './builtins/data/lyl.luoyang_coup.json';
import shixiangAmbush from './builtins/data/lyg.shixiang_ambush.json';
import ganluBian from './builtins/data/lyg.ganlu_bian.json';
import shituolinEndgame from './builtins/data/lyg.shituolin_endgame.json';
import { CANON_RAIL_PROFILES } from './canonRail';
import { refreshAlgaeContract, syncPersistentLineEntries } from './persistentLineEntries';
import { clearStaleQuestLineExpiry } from './questLineContext';
import { canonicalizeKeyItemEntries, keyItemGrantSources } from './keyItems';
import { ensureInventory, restoreInventoryItem, settleScenarioInventoryTransfers } from './inventoryTransactions';
import { orderedDoneEventIds } from './playerLedgerRules';
import { catalogItem } from './entityCatalog';
import { countryOf } from './travel/mapTravel';
import locations from '../../../mod-kit/entity-catalog/locations.json';
import { calendarConfig } from '@/utils/time';
import { stripNarrativeTimePrefix } from '@/utils/memorySanitizer';
import { stampDepartedCast } from './presence';
import { reconcileLastCardCompanions, syncPartyLocations } from './travel/travelLedger';

/** 读档一次性迁移的标记：系统.扩展.读档迁移.<迁移名> = 迁移版本号；标了就不再迁，玩家之后在设置里改回的值不会被冲掉。 */
export const LOAD_MIGRATIONS_KEY = '读档迁移';
export const TRAINING_CAP_NONE_MIGRATION = '练功不设限';
const TRAINING_CAP_NONE_VERSION = 1;

/**
 * 总策划裁定（接用户 2026-10-27 13:40 取消练功章节上限）：旧档也一律不设限——存档 系统.难度设置.trainingCap 为 'canon'/'canon+1' 的改成 'none'，
 * 只动 trainingCap、不动 autoRaiseLevel；已是 'none' 或没存难度设置的只打标记。没有 系统 的不动。
 * 失败记 LCQ-SAV-030，不抛、不写半截、不打标记（下次读档重试）。返回改前的值（没改返回 null）。
 */
export function migrateTrainingCapNone(save: any): 'canon' | 'canon+1' | null {
  const sys = save?.系统;
  if (!sys || typeof sys !== 'object') return null;
  try {
    const ext = sys.扩展 && typeof sys.扩展 === 'object' && !Array.isArray(sys.扩展) ? sys.扩展 : {};
    const done = ext[LOAD_MIGRATIONS_KEY] && typeof ext[LOAD_MIGRATIONS_KEY] === 'object' ? ext[LOAD_MIGRATIONS_KEY] : {};
    if (Number(done[TRAINING_CAP_NONE_MIGRATION]) >= TRAINING_CAP_NONE_VERSION) return null;
    const d = sys.难度设置;
    const from = d && typeof d === 'object' && (d.trainingCap === 'canon' || d.trainingCap === 'canon+1') ? d.trainingCap as 'canon' | 'canon+1' : null;
    const nextExt = { ...ext, [LOAD_MIGRATIONS_KEY]: { ...done, [TRAINING_CAP_NONE_MIGRATION]: TRAINING_CAP_NONE_VERSION } };
    if (from) sys.难度设置 = { ...d, trainingCap: 'none' };
    sys.扩展 = nextExt;
    debugLog('save', from ? `读档迁移：练功上限 ${from} → none` : '读档迁移：练功上限无需改，只打标记', { from, version: TRAINING_CAP_NONE_VERSION });
    return from;
  } catch (error) {
    logError('LCQ-SAV-030', error, { detail: { reason: 'migrate_failed', migration: TRAINING_CAP_NONE_MIGRATION } });
    return null;
  }
}

/** 读档补 intentMatch 的关卡（只放确有作者后补短语、旧档会卡住的关）：秦线 lyg.qin_xianyang（非试玩档的自由输入只认作者短语，原先一条都没有）；stage01 s01_01（真机 69ab B16「见段强」卡住，见 scripts/dev/apply-s01-01-intent-match.mjs）、s01_02／03／05／06（Demo 合并压回 8 条）。 */
const INTENT_MATCH_BACKFILL_STAGES: Record<string, { scenario: { events: any[] } }> = {
  'lyl.lin_an_black_sea': blackSea as unknown as { scenario: { events: any[] } },
  'lyl.jiangzhou_retreat': retreat as unknown as { scenario: { events: any[] } },
  'lcq.stage_01': stage01 as unknown as { scenario: { events: any[] } },
  // 秦线（内容包关）：动作补了按钮原文短语，旧档照样补（REPORT-8091-f76e07a7 P1-1）。
  ...Object.fromEntries((CONTENT_PACKS.stages || []).filter(stage => stage.manifest.id === 'lyg.qin_xianyang')
    .map(stage => [stage.manifest.id, stage as unknown as { scenario: { events: any[] } }])),
};
const withoutIntentMatch = (contract: unknown): string => JSON.stringify(contract, (key, value) => key === 'intentMatch' ? undefined : value);

const S01_01_V1_ANY = ['稳住自己', '弄清身在何处', '观察四周', '找掩体', '确认段强', '护住段强', '秦军阵线', '盾阵'];
const S01_01_DEMO_ANY = ['稳住自己', '弄清身在何处', '确认段强', '查看段强', '弄清这片草原', '观察四周', '找掩体', '处理落地'];
const S01_01_REJECT = ['不管段强', '丢下段强'];
/**
 * 已烘焙进档、后来被内置关取代的旧短语（逐字快照，键＝事件:动作），读档时按缺失同样换成内置值：
 * fbef6792 首版 8 条；fbef6792 首版与 Demo 覆写合并的 11 条（超上限 8）；更早 Demo 单独的 8 条（缺「秦军阵线」等真机原话命中词）。
 */
/**
 * s01_02／s01_03／s01_05（REPORT-8091-fbef6792 ⑧，见 scripts/dev/apply-s01-demo-intent-match.mjs）：
 * 内置关改前的值（正式开局档），与清羽 Demo 把短语追加上去后的值（Demo 档，9／10／10 条超上限 8）。
 */
const S01_DEMO_SUPERSEDED: Record<string, { any: string[]; demo: string[]; reject: string[] }> = {
  'lcq.event.s01_02': { any: ['拉着段强躲', '带段强找掩护', '护住段强撤'], demo: ['带段强躲开', '拉段强避箭', '掩护段强', '寻找掩护', '躲开半兽人', '避开箭袭'], reject: ['不管段强', '丢下段强', '袖手旁观'] },
  'lcq.event.s01_03': { any: ['查看伤兵伤势', '扶起受伤军士', '救下受伤军士', '带伤兵离开'], demo: ['见月霜', '上前查看伤者', '看看那个伤兵', '查看伤者', '扶住伤者', '救那个伤兵'], reject: ['不管伤兵', '不救伤者', '丢下伤者', '转身离开'] },
  'lcq.event.s01_05': { any: ['请王哲诊治', '让王哲诊治', '让王哲查看伤势', '向王哲说明来历请他诊治'], demo: ['去帅帐', '前往帅帐', '走进帅帐', '见王哲', '请他看伤', '说明自己的来历'], reject: ['拒绝诊治', '隐瞒来历离开', '不让王哲查看'] },
  // REPORT-8091-1892cfb6 P1：s01_06 补真机说法（引出寒毒／化解寒毒…）后与 Demo 并成 8 条进内置关。
  'lcq.event.s01_06': { any: ['帮月霜压住寒毒', '救治月霜的寒毒', '设法缓解月霜寒毒'], demo: ['见月霜', '应对眼前危局', '压住寒毒', '替月霜疗伤', '救月霜'], reject: ['不管月霜', '丢下月霜', '任由寒毒发作', '转身离开'] },
};
const SUPERSEDED_INTENT_MATCH: Record<string, string[]> = {
  'liuchao.event.qin_enter_xianyang:settle_in_xianyang': (CONTENT_PACKS.stages.find(s => s.manifest.id === 'lyg.qin_xianyang')?.scenario?.events?.find(e => e.id === 'liuchao.event.qin_enter_xianyang')?.playerCompletionContract?.actions || []).map(a => JSON.stringify({ matchAny: [a.label, a.actionText] })),
  'lcq.event.s01_01:advance_declared_objective': [
    { matchAny: S01_01_V1_ANY, rejectIf: S01_01_REJECT },
    { matchAny: [...S01_01_V1_ANY, '查看段强', '弄清这片草原', '处理落地'], rejectIf: S01_01_REJECT },
    { matchAny: S01_01_DEMO_ANY, rejectIf: S01_01_REJECT },
  ].map(intent => JSON.stringify(intent)),
  ...Object.fromEntries(Object.entries(S01_DEMO_SUPERSEDED).map(([eventId, { any, demo, reject }]) => [`${eventId}:advance_declared_objective`, [
    { matchAny: any, rejectIf: reject },
    { matchAny: [...any, ...demo], rejectIf: reject },
  ].map(intent => JSON.stringify(intent))])),
};

/**
 * 旧档把事件合同烘焙进 runtime，作者后来给动作补的自由输入短语不会进档（runtime 只为 V03 一拍同步，冻结文件不改）。
 * 只补「存档动作没有 intentMatch 或是已被取代的旧快照、合同其余部分与内置逐字一致、该拍还没有任何尝试或准备」的情形：
 * 不覆盖其它 Demo 覆写或已有短语；合同哈希随之变化时 runtime 会把这一拍的空动作状态重建，没有可丢的进度。返回补了几个动作。
 */
export function backfillMissingIntentMatch(rt: any): number {
  const canonical = INTENT_MATCH_BACKFILL_STAGES[String(rt?.modId || '')];
  if (!canonical || !Array.isArray(rt?.events)) return 0;
  let filled = 0;
  for (const source of canonical.scenario.events || []) {
    const contract = source?.playerCompletionContract;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    const savedContract = saved?.playerCompletionContract;
    if (!contract || !savedContract || withoutIntentMatch(savedContract) !== withoutIntentMatch(contract)) continue;
    const state = rt.eventActionStates?.[source.id];
    if (state && ((state.attemptCount || 0) > 0 || state.preparations?.length || state.attempts?.length)) continue;
    for (const action of savedContract.actions || []) {
      const intent = (contract.actions || []).find((item: any) => item?.id === action?.id)?.intentMatch;
      if (!intent) continue;
      if (action.intentMatch !== undefined
        && !SUPERSEDED_INTENT_MATCH[`${source.id}:${action?.id}`]?.includes(JSON.stringify(action.intentMatch))) continue;
      action.intentMatch = structuredClone(intent);
      filled++;
    }
  }
  if (filled) debugLog('save', `读档补 intentMatch：${rt.modId} ${filled} 个动作`, { modId: rt.modId, filled });
  return filled;
}

/**
 * 旧版地图入秦（strictInitializer 入口转场）只在玩家先点过「先记下」时才把口信拍记完成；直接点地图入秦的档，
 * 口信拍被带进秦关仍是当前拍，主线目标停在「听取口信，决定何时前往咸阳」，顶栏位置是开场的「中州·咸阳」（真机 REPORT-8091-fbef6792）。
 * 读档按现行入关口径补：只修「当前关就是该入口关、mapEntryResume 指向该入口、口信拍未完成」的档，补记完成后推进一轮激活秦线当前拍；
 * 人还在入口地点而描述不是「国别·地名」的，改成与地图抵达同口径。幂等，返回修了几个入口。
 */
export function repairLingeringMapEntryMessage(save: any): number {
  const rt = save?.世界?.状态?.剧本模组, ext = save?.系统?.扩展;
  if (!rt || !ext?.mapEntryResume || !Array.isArray(rt.completedEventIds)) return 0;
  let fixed = 0;
  for (const entry of CONTENT_PACKS.mapEntries || []) {
    if (!entry.eventId) continue;
    if (rt.modId !== entry.stageId || ext.mapEntryResume.entryId !== entry.id) continue;
    const position = save.角色?.位置, country = countryOf(entry.locationId);
    const name = locations.entries.find(e => e.id === entry.locationId)?.definition?.name;
    if (position?.locationId === entry.locationId && country && name && !String(position.描述 || '').startsWith(`${country}·`)) {
      position.描述 = `${country}·${name}`;
    }
    if (rt.completedEventIds.includes(entry.eventId)) continue;
    ((ext.mapEntryMessages ||= {})[entry.id] ||= {}).done = true;
    rt.completedEventIds = [...new Set([...rt.completedEventIds, entry.eventId])];
    rt.activeEventIds = (rt.activeEventIds || []).filter((id: string) => id !== entry.eventId);
    fixed++;
  }
  if (!fixed) return 0;
  const advanced = advanceScenarioRuntime(save).saveData as any;
  if (advanced && advanced !== save) for (const key of Object.keys(advanced)) save[key] = advanced[key];
  debugLog('save', `读档补记地图入口口信完成：${rt.modId}`, { modId: rt.modId, fixed });
  return fixed;
}

/** 只升级本轮已确认的旧合同快照；保留尝试账，不重发奖励或补记完成。 */
export function repairReport8091Route(rt: any): void {
  if (rt?.modId !== retreat.manifest.id) return;
  for (const id of ['lyl.event.s01_01', 'lyl.event.s01_02']) {
    if (rt.completedEventIds?.includes(id)) continue;
    const event = rt.events?.find((e: any) => e.id === id);
    const source = retreat.scenario.events.find(e => e.id === id)!;
    const oldLocation = id === 'lyl.event.s01_01' ? 'liuchao.location.jinming_zhai' : 'liuchao.location.jiangzhou';
    if (!event || event.locationId !== oldLocation) continue;
    const action = event.playerCompletionContract?.actions?.[0];
    if (action?.id !== 'advance_declared_objective' || action.intentMatch) continue;
    if (id === 'lyl.event.s01_02' && action.actionText !== '我按当前主线目标行动：乘船前往临安') continue;
    event.locationId = source.locationId;
    event.objective = source.objective;
    event.playerCompletionContract = structuredClone(source.playerCompletionContract);
  }
}

/** 读档补场外到点合同的拍（只放作者后补、旧档会永远卡住的拍）：s01_06 月霜寒毒（REPORT-8091-1892cfb6 P1，新档 35 回合不结算）。 */
const OFFSCREEN_BACKFILL_EVENTS: Record<string, string[]> = { 'lcq.stage_01': ['lcq.event.s01_06'] };
/**
 * 旧档把事件烘焙进 runtime，内置关后补的 offscreenResolution（停滞到点自行收束）不会进档。只给存档里还没有场外合同、
 * 也还没结算的拍补上内置值；已有合同（含 IF/Demo 覆写）一律不动。返回补了几拍。
 */
export function backfillMissingOffscreenResolution(rt: any): number {
  const ids = OFFSCREEN_BACKFILL_EVENTS[String(rt?.modId || '')];
  const canonical = INTENT_MATCH_BACKFILL_STAGES[String(rt?.modId || '')];
  if (!ids || !canonical || !Array.isArray(rt?.events)) return 0;
  let filled = 0;
  for (const id of ids) {
    const source = canonical.scenario.events.find((event: any) => event?.id === id)?.offscreenResolution;
    const saved = rt.events.find((event: any) => event?.id === id);
    if (!source || !saved || saved.offscreenResolution || (rt.completedEventIds || []).includes(id)) continue;
    saved.offscreenResolution = structuredClone(source);
    filled++;
  }
  if (filled) debugLog('save', `读档补场外到点合同：${rt.modId} ${filled} 拍`, { modId: rt.modId, filled });
  return filled;
}

/** 只移除旧档抄入的正典派生备注；事实记忆保持原文、顺序与重复项。 */
export function removeDerivedRelationshipMemories(save: any): void {
  for (const npc of Object.values(save?.社交?.关系 || {}) as any[]) {
    if (!Array.isArray(npc?.记忆)) continue;
    npc.记忆 = npc.记忆.filter((entry: unknown) =>
      typeof entry !== 'string' || !promptLayers.derivedNotePrefixes.some(prefix => entry.startsWith(prefix)));
  }
}

const BIRTH_REPAIR_KEY = 'c01ProtagonistBirth';

/** 开局年龄：档内剧本模组的开局预设（有限正数）优先，缺时退回内置 stage_01 包的预设。 */
function openingAgeOf(rt: any): number {
  const saved = Number(rt?.opening?.creationPreset?.age);
  return Number.isFinite(saved) && saved > 0 ? saved : Number((stage01 as any).scenario.opening.creationPreset.age);
}

/**
 * 旧版每次切关都按「当前年−寿命.当前」重写主角出生年，跳年后的切关把出生年往后挪了插入事件的年数（204 而非 200）。
 * 指纹（不看寿命.当前，旧档该值可能已被 AI 写成现算年龄）：已拨过时间线年数，且出生年＝开局年＋已拨年数−开局年龄，
 * 开局年＝计算起始年(开局年龄)。不分是否已过序幕。修回＝减去已拨年数；只有真正修了才打标记（之后随即启用现算缓存）。
 */
export function repairProtagonistBirthShift(save: any): { from: number; to: number } | null {
  const ext = save?.系统?.扩展, rt = save?.世界?.状态?.剧本模组, birth = save?.角色?.身份?.出生日期;
  if (!ext || !rt || !birth || ext[BIRTH_REPAIR_KEY] || lifespanCacheEnabled(save)) return null;
  const shifted = timelineConfig().inserts.reduce((sum, insert) => sum + timelineAppliedYears(save, insert), 0);
  const openingAge = openingAgeOf(rt);
  if (!shifted || !Number.isFinite(openingAge) || birth.年 !== 计算起始年(openingAge) + shifted - openingAge) return null;
  const result = { from: birth.年, to: birth.年 - shifted };
  birth.年 = result.to;
  ext[BIRTH_REPAIR_KEY] = { version: 1, ...result };
  logEvent({ code: 'LCQ-SAV-064', detail: result });
  return result;
}

/**
 * 旧档没有首见年时，只从本局带游戏年份的关系记忆／叙事／事件记录取最早出现年。
 * 无日期的原作背景与现实保存时间都不能证明本局首见；证据不足用补拨前的读档年，
 * 不从已经被旧逻辑推移的出生年或写死年龄反推。字段一经落账不再迁移。
 */
export function backfillRelationshipFirstSeenYears(save: any): void {
  const now = save?.元数据?.时间?.年;
  if (!Number.isInteger(now)) return;
  const rt = save?.世界?.状态?.剧本模组;
  const dateYear = (date: any): number | undefined => {
    const calendar = calendarConfig();
    return Number.isInteger(date?.年) && Number.isInteger(date?.月) && Number.isInteger(date?.日)
      && date.月 >= 1 && date.月 <= calendar.monthsPerYear && date.日 >= 1 && date.日 <= calendar.daysPerMonth
      ? date.年 : undefined;
  };
  const evidenceOf = (record: any): { year: number; ids: string[] } | undefined => {
    // 无结构化来源的自由文字可能是背景／转述，不能证明本人已出现。
    if (!record || typeof record !== 'object') return undefined;
    if (record.source?.kind && record.source.kind !== 'observed') return undefined;
    if (record.status && record.status !== 'confirmed') return undefined;
    const date = record.发生时间 ?? record.游戏时间 ?? record.gameTime ?? record.时间 ?? record.time;
    let year = dateYear(date);
    const text = typeof record.content === 'string' ? record.content : '';
    if (year === undefined) {
      const datedText = typeof date === 'string' ? date : text;
      // _formatGameTime 的完整年月日＋时分格式；兼容 memorySanitizer 已接受的仙历／仙道历旧前缀。
      const prefix = datedText.match(/^【(?:仙道(?:历)?|仙历)(\d+)年(\d+)月(\d+)日 ([01]\d|2[0-3]):([0-5]\d)】/);
      if (!prefix || stripNarrativeTimePrefix(datedText) === datedText) return undefined;
      year = dateYear({ 年: Number(prefix[1]), 月: Number(prefix[2]), 日: Number(prefix[3]) });
    }
    if (year === undefined || year > now) return undefined;
    const references = [record.subjectId, record.characterId, record.角色ID,
      ...(Array.isArray(record.相关人物) ? record.相关人物 : [])];
    const ids = [...new Set(references.filter((id): id is string => typeof id === 'string' && isRegistryPerson(id))
      .map(id => getRegistryCanonicalId(id)!))];
    if (ids.length) return { year, ids };
    // 只有明确观察来源，且正文唯一指向一个完整姓名／别名时才接受文字身份。
    if (record.source?.kind !== 'observed') return undefined;
    const mentioned = registryPersonIdsInText(stripNarrativeTimePrefix(text));
    return mentioned?.length === 1 ? { year, ids: mentioned } : undefined;
  };
  const list = (value: unknown): any[] => Array.isArray(value) ? value : [];
  const history = [
    ...list(save?.系统?.历史?.叙事),
    ...Object.values(save?.社交?.记忆 || {}).flatMap(list),
    ...list(rt?.chronicle),
    ...Object.values(rt?.playerKnowledge || {}),
    ...list(save?.社交?.事件?.事件记录),
  ];
  const historyEvidence = history.map(evidenceOf).filter(evidence => evidence !== undefined);
  for (const [key, npc] of Object.entries(save?.社交?.关系 || {}) as Array<[string, any]>) {
    if (!npc || typeof npc !== 'object' || (Number.isInteger(npc.首见年) && npc.首见年 <= now)) continue;
    const id = isRegistryPerson(key) ? key : isRegistryPerson(npc.角色ID) ? npc.角色ID : undefined;
    if (!id) continue;
    const canonicalId = getRegistryCanonicalId(id);
    const records = [...(Array.isArray(npc.记忆) ? npc.记忆 : [])].map(evidenceOf);
    const years = [...records, ...historyEvidence].filter(evidence => evidence?.ids.includes(canonicalId!))
      .map(evidence => evidence!.year);
    npc.首见年 = Math.min(now, ...years);
  }
}

// 先由冻结的双哈希迁移核对旧合同，再补齐它未复制的在场与物品定义。绝不追发物品。
function repairPalaceContracts(rt: any) {
  if (rt?.modId !== hanPalaceEndgame.manifest.id || !Array.isArray(rt.events)) return;
  for (const event of rt.events) {
    const source = hanPalaceEndgame.scenario.events.find(e => e.id === event?.id) as ScenarioModEvent | undefined;
    if (!source?.playerCompletionContract || !event.playerCompletionContract) continue;
    if (!migrateBatch6TextContracts({ events: [event], eventActionStates: rt.eventActionStates }, [source])) {
      // 正式内置关另有一份已挂缺席动作的合同。未挂载和已挂载的进度不能混用。
      const revision = CONTENT_PACKS.contractRevisions?.find(r => r.eventId === event.id);
      const savedHash = contractHash(event.playerCompletionContract);
      const prior = Array.isArray(revision?.priorFrom)
        ? revision.priorFrom.includes(savedHash)
        : revision?.priorFrom === savedHash;
      const pair = prior && revision ? { from: savedHash, to: revision.to } : revision?.absenceMount;
      if (!pair || ![pair.from, pair.to].includes(savedHash)) continue;
      const latest = structuredClone(source.playerCompletionContract);
      if (!prior) mountAbsenceActionsOnMod({ scenario: { events: [{ id: source.id, playerCompletionContract: latest }] } });
      if (contractHash(latest) !== pair.to) continue;
      event.playerCompletionContract = latest;
      const state = rt.eventActionStates?.[event.id];
      if (state?.contractHash === pair.from) state.contractHash = pair.to;
    }
    // 旧合同迁移会复制未定义的 presentation，JSON 往返后该键应保持缺省。
    if (event.presentation === undefined) delete event.presentation;
    for (const action of source.playerCompletionContract.actions) {
      if (!action.requiresPresentCharacterIds?.length) continue;
      const cast = new Set<string>(event.relatedCharacterIds || []);
      for (const id of action.requiresPresentCharacterIds ?? []) if (source.relatedCharacterIds?.includes(id)) cast.add(id);
      event.relatedCharacterIds = [...cast];
      for (const transfer of action.outcomeEffects?.success?.inventoryTransfers ?? []) {
        if (!rt.canon || rt.canon.items?.some((item: any) => item.id === transfer.itemId)) continue;
        const item = catalogItem(transfer.itemId, rt.modId);
        if (item) (rt.canon.items ??= []).push(item);
      }
    }
  }
}

export function applyLoadRepairs(save: any): { injuriesMigrated: boolean; storyStatuses: string[]; identitiesBackfilled: number; itemReceiptsBackfilled: number } {
  removeDerivedRelationshipMemories(save);
  migrateTrainingCapNone(save);
  normalizeLocationCountry(save?.角色?.位置);
  repairChanganDescriptionTypo(save);
  backfillRelationshipFirstSeenYears(save);
  let rt = save?.世界?.状态?.剧本模组;
  if (!rt || typeof rt !== 'object') {
    reconcileRegistryBirthdates(save);
    enableLifespanCache(save);
    updateLifespanFromGameTime(save);
    return { injuriesMigrated: false, storyStatuses: [], identitiesBackfilled: 0, itemReceiptsBackfilled: 0 };
  }
  // C01：读档静默补拨已经过了的时间线插入事件（不重播过场），再对账总表人物出生年，最后修切关挪过的主角出生年（一次性）。
  applyTimelineInserts(save, { silent: true });
  reconcileRegistryBirthdates(save);
  repairProtagonistBirthShift(save);
  enableLifespanCache(save);
  updateLifespanFromGameTime(save);
  // 生死状态写成了不存在的值（谢艺「失踪」等）的旧档先改正，后面的修补都按改正后的状态走。
  const fates = repairFateStatuses(rt);
  if (fates) debugLog('save', `读档改正生死状态：${fates} 人`, { modId: rt.modId, fixed: fates });
  // 旧档缺作者后补的自由输入短语（s01_01）：只补缺失或已被取代的旧快照，见 backfillMissingIntentMatch。
  repairPalaceContracts(rt);
  repairPalaceContracts(save?.系统?.扩展?.mapEntryResume?.runtime);
  repairReport8091Route(rt);
  repairHanLuoduRoute(rt);
  repairTaiquanCrater(rt);
  repairTaiquanCoreSharedCompletion(rt);
  // R-087 之前写进存档的旧静态名分（归属职分、预填关系名、预填共同记忆）：逐字对上已知旧文才换，见 legacyRelationText.ts。
  const legacyRelations = projectLegacyStaticRelations(save);
  if (legacyRelations) debugLog('save', `读档投影旧静态关系文字：${legacyRelations} 处`, { modId: rt.modId, changed: legacyRelations });
  // PR-B：旧档里烘焙的内置事件补「共历加分已停发」标记（只补这一个字段），免得同一行动结过分之后下一次推进又发一笔共历。
  const suppressed = backfillSharedExperienceSuppress(save);
  stampCharacterPhases(save);
  if (suppressed) debugLog('save', `读档补「共历加分已停发」标记：${suppressed} 拍`, { modId: rt.modId, fixed: suppressed });
  backfillBeatConsequences(save);
  // 唐线终关三拍：要在下面的账本同步（syncPlayerLedgers）之前补进旧档的事件表。
  const tangEnded = repairTangOutcome(rt, save.系统?.扩展);
  if (!tangEnded) syncPackRailBeats(save);
  backfillEventSkipWhen(rt);
  backfillArrivalLocation(rt);
  backfillStage07EventLocation(rt);
  repairStage07StatusConditions(save);
  backfillSongDefeatVariants(rt);
  repairChangganInterludeLocations(rt);
  // 并步后的旧档：换合同，已点过第一步的直接算过（推进一轮会换掉 剧本模组 对象，之后改用新的）。
  if (repairMergedStepContracts(save)) rt = save.世界.状态.剧本模组;
  backfillMissingIntentMatch(rt);
  backfillMissingOffscreenResolution(rt);
  // 旧版直接点地图入秦留下的口信当前拍（推进一轮会换掉 剧本模组 对象，之后改用新的）。
  if (repairLingeringMapEntryMessage(save)) rt = save.世界.状态.剧本模组;
  // 关窗规则已删的拍：旧档按旧规则写下的 expired 作废（推进时同一迁移也跑）。
  clearStaleQuestLineExpiry(save);
  // 藻丝一拍并步后的旧档：事件表里还是旧三步合同的，换成现在的单入口合同。
  refreshAlgaeContract(save);
  // 跨关常驻的可选拍入口（藻丝取物、05b 驿馆会合）：旧档事件表缺的补上，已取过的按回执不补。
  syncPersistentLineEntries(save);
  // 重要道具（R-091）：规范键规整、已做过发放拍却没拿到的旧档补发或放回；存档里烘焙的旧合同缺发放的补上（见 repairKeyItemGrants）。
  repairKeyItemGrants(save);
  // 剧情变体换了读取载体的旧档（R-009 跨国硬因果须对玩家可见）：按对照表精确迁移条件（见 repairLegacyVariantConditions）。
  repairLegacyVariantConditions(save);
  if (rt.sceneLedger) injuryStore(save);
  // 冰蛊等剧情来源状态：旧档停在 05/05b 时读档补挂（幂等）。
  const storyStatuses = syncStoryStatuses(save);
  // 身份账：有进度就同步一次。旧档缺 playerIdentities 时整份回填；字段已在时只追加规则表后来新增的条目，已有记录不覆盖。
  // 新写的记录与 history 条目标 backfilled；返回身份＋收束档的改动条数。
  const hasProgress = (rt.completedEventIds?.length ?? 0) > 0 || (rt.chronicle?.length ?? 0) > 0;
  if (!hasProgress) syncPartyRejoinActions(rt);
  const identitiesBackfilled = hasProgress ? syncPlayerLedgers(rt, { backfilled: true }) : 0;
  // 道具来路：背包现存的唯一道具组成员没有回执的补回填回执（幂等，规则表为空不动）；done.* 不推断回填，编年史缺口只打调试日志。
  const itemReceiptsBackfilled = backfillItemReceipts(save, rt);
  noteChronicleGap(rt);
  // 新换人规则（开关关闭时不动）：老档候补算待命。放在离场名单、同行名单对账之前，让它们按改后的在队账对。
  const standby = repairPartyStandby(save.世界.状态.剧本模组);
  if (standby.converted.length || standby.excess) debugLog('save', `读档待命修补：候补转待命 ${standby.converted.length} 人，超员 ${standby.excess} 人`, standby);
  repairPartyPresence(save);
  // PR-02：放在最后，等并步等修补把合同改完，再给还没结算、也没有进度的拍补挂缺席版动作；已结算的拍不动。
  backfillAbsenceActionMounts(save?.世界?.状态?.剧本模组);
  repairMaguDescription(save);
  return { injuriesMigrated: !!rt.sceneLedger, storyStatuses, identitiesBackfilled, itemReceiptsBackfilled };
}

/**
 * 麻古的物品说明原先写着「被程宗扬用于凝羽」，背包「使用」时这句话会进操作队列、再进提示词（REPORT-8092-7092e0cc P2）。
 * 物品表已改；说明在发放时抄进了存档，旧档背包里还是旧句，读档时只把一字不差的旧句换成新句。
 */
const MAGU_OLD_DESCRIPTION = '段强留下的催情药，被程宗扬用于凝羽';
export function repairMaguDescription(save: any): boolean {
  let changed = false;
  for (const item of Object.values(save?.角色?.背包?.物品 || {}) as any[]) {
    if (item?.描述 !== MAGU_OLD_DESCRIPTION) continue;
    item.描述 = '段强留下的催情药';
    changed = true;
  }
  return changed;
}

/**
 * 「在队的人默认在场」（用户 2026-12-01 09:38）之前存下的档：离场名单里还记着在队的人，上一张路途卡的同行里也没有他们
 * （REPORT-8092-7092e0cc P1：晋、宋、秦进线档读入后小紫仍在 departedCast、同行仍是凝羽、祁远、朱老头）。
 * 读档时各对一次：离场名单同每回合推进时的 stampDepartedCast；同行名单去掉离队规则已生效的人、补上在队且在场的人，其余人照旧。
 * 路途卡文字里的「同行：…」一段跟着名单改（总策划 2026-12-01 12:30），文字别的部分不动。没有离场名单或路途卡没有同行名单的档，对应那一项不动。
 */
export function repairPartyPresence(save: any): boolean {
  const rt = save?.世界?.状态?.剧本模组;
  if (!rt || typeof rt !== 'object') return false;
  const before = JSON.stringify([rt.departedCast, rt.travelLedger?.lastCard?.companions, rt.travelLedger?.lastCard?.text]);
  if (Array.isArray(rt.departedCast)) stampDepartedCast(rt);
  reconcileLastCardCompanions(rt);
  // 在队且在场的人位置跟主角（用户 2026-12-01 13:18）：旧档里小紫还停在碧鲮族。
  const moved = syncPartyLocations(save);
  return moved || JSON.stringify([rt.departedCast, rt.travelLedger?.lastCard?.companions, rt.travelLedger?.lastCard?.text]) !== before;
}

/**
 * 汉线舞都→洛都（REPORT-8091-f76e07a7 P1-2）：afterfall_07 原著是平亭侯在舞都下诏狱（yunlong #150），旧目标「前往洛都查明风波」
 * 让人以为选了就到洛都，实际只过一拍、人还在舞都；北上洛都在原著 #156，挂到 08（冯子都，洛都酒肆 #176）的地点上，由罗盘移动真实走路程。
 * 读档只升级未完成、仍是旧快照的两拍：07 还没有任何尝试时换目标与合同；08 没有地点时补地点。不补记完成、不动其它字段。
 */
export function repairHanLuoduRoute(rt: any): void {
  if (rt?.modId !== afterfall.manifest.id || !Array.isArray(rt.events)) return;
  const source = (id: string): any => afterfall.scenario.events.find(e => e.id === id);
  const e07 = rt.events.find((e: any) => e.id === 'lyl.event.taiquan_afterfall_07_beat');
  const state = rt.eventActionStates?.['lyl.event.taiquan_afterfall_07_beat'];
  const untouched = !state || !((state.attemptCount || 0) > 0 || state.preparations?.length || state.attempts?.length);
  if (e07 && !rt.completedEventIds?.includes(e07.id) && e07.objective === '前往洛都查明风波' && untouched) {
    const next = source(e07.id);
    e07.objective = next.objective;
    e07.playerCompletionContract = structuredClone(next.playerCompletionContract);
  }
  const e08 = rt.events.find((e: any) => e.id === 'lyl.event.taiquan_afterfall_08_beat');
  if (e08 && !rt.completedEventIds?.includes(e08.id) && !e08.locationId) e08.locationId = source(e08.id).locationId;
}

/** 长安介绍错字（REPORT-8091-c385f351 P2-7）：旧档的地图地点与剧本 canon 快照照抄过「热闘」，读档只改长安这一条描述里的错字。 */
export function repairChanganDescriptionTypo(save: any): void {
  const fix = (loc: any, key: string) => {
    if (loc?.id === 'liuchao.location.changan' && typeof loc[key] === 'string' && loc[key].includes('热闘')) loc[key] = loc[key].replaceAll('热闘', '热闹');
  };
  const list = (value: any): any[] => Array.isArray(value) ? value : [];
  for (const loc of list(save?.世界?.信息?.地点信息)) fix(loc, '描述');
  for (const loc of list(save?.世界?.状态?.剧本模组?.canon?.locations)) fix(loc, 'description');
}

/** 旧档缺失火山口地点合同：只补未完成节点，不补写完成或移动玩家。 */
export function repairTaiquanCrater(rt: any): void {
  if (rt?.modId !== sacredFruit.manifest.id) return;
  for (const source of sacredFruit.scenario.events) {
    const saved = rt.events?.find((e: any) => e.id === source.id);
    if (!('locationId' in source) || !source.locationId || !saved || saved.locationId || rt.completedEventIds?.includes(source.id)) continue;
    const loc = sacredFruit.canon.locations.find(l => l.id === source.locationId);
    if (!loc) continue;
    saved.locationId = source.locationId;
    rt.canon.locations ||= [];
    if (!rt.canon.locations.some((l: any) => l.id === loc.id)) rt.canon.locations.push(structuredClone(loc));
  }
}

/**
 * 太泉核心关旧档（REPORT-8092-c6dce361 卡关）：「寻找出口」原先和上一拍共用同一个完成标记，上一拍一完成，页面推演时这一拍当场被算成已完成、没有按钮，
 * 存档里它却没完成、下一关也没就绪。内置关已给它单独的完成标记；旧档把事件烘焙进了存档，读档时把还没完成、完成条件仍与另一拍相同的拍换成内置关现在的完成条件，
 * 并补上缺的标记初值。不补记完成，不动尝试账。返回换了几拍。
 */
/**
 * 「拍后果」（consequences，用户 2026-12-10 22:01 批方案 C）是后加的字段。旧档两种情况：
 * 1. 人还在这一关、那一拍没完成：事件烘焙在存档里没有这个字段，补上内置关现值，完成时照常结算。
 * 2. 那一拍已经完成（在本关，或已经出关、编年史里有这一拍）：按现在的存档补结算一次。带动作过滤的后果不补；
 *    关系标签只在还是「陌生人」时补（beatConsequences.ts），之后剧情里变过的不盖。每条有回执，不重复补。
 * 返回补结算写成的条数。
 */
const BEAT_CONSEQUENCE_STAGES: any[] = [afterfall];
export function backfillBeatConsequences(save: any): number {
  const rt = save?.世界?.状态?.剧本模组;
  if (!rt || typeof rt !== 'object') return 0;
  let applied = 0;
  for (const stage of BEAT_CONSEQUENCE_STAGES) {
    const here = rt.modId === stage.manifest.id;
    for (const source of stage.scenario.events as any[]) {
      if (!Array.isArray(source.consequences) || !source.consequences.length) continue;
      const done = (here && rt.completedEventIds?.includes(source.id))
        || (Array.isArray(rt.chronicle) && rt.chronicle.some((entry: any) => entry?.id === `chronicle.${stage.manifest.id}.${source.id}`));
      if (done) {
        applied += settleBeatConsequences(save, rt, source, undefined, 'success', condition => evaluateScenarioCondition(condition, save, rt), { source: 'load' });
        continue;
      }
      const saved = here && Array.isArray(rt.events) ? rt.events.find((event: any) => event?.id === source.id) : undefined;
      if (saved && !saved.consequences) saved.consequences = structuredClone(source.consequences);
    }
  }
  if (applied) debugLog('save', `读档补「拍后果」：${applied} 条`, { modId: rt.modId, applied });
  return applied;
}

type TangSaveRuntime = { flags?: Record<string, unknown> };
type TangSaveExtensions = Record<string, unknown> & { mapEntryResume?: { runtime?: TangSaveRuntime } };

/** 2026-12-30 用户定案：旧档已过末拍或已开祭，无唐档直接记失败。返回是否已经收尾、不得补拍。 */
function repairTangOutcome(current: TangSaveRuntime, ext?: TangSaveExtensions): boolean {
  const final = LINE_OUTCOME_JUDGEMENTS.tang.eventId;
  const festival = CONTENT_PACKS.worldEvents?.find(event => event.id === 'heimohaiFestival');
  const resume = ext?.mapEntryResume?.runtime;
  const runtimes = resume ? [current, resume] : [current];
  const known = new Set(festival ? [final, festival.eventId] : [final]);
  const done = new Set(runtimes.flatMap(rt => orderedDoneEventIds(rt, known)));
  const started = !!festival && (ext?.[festival.startedExtensionKey] === true || done.has(festival.eventId));
  const ended = started || done.has(final);
  const valid = (value: unknown) => typeof value === 'string' && lineOutcomeTiers().includes(value);
  // 无效旧值不能占用 writeOnce，也不能遮住合法的嵌套旧档。
  for (const { flags } of runtimes) {
    if (!flags) continue;
    const key = lineOutcomeKey('tang');
    if (Object.hasOwn(flags, key) && !valid(flags[key])) delete flags[key];
    const nested = (flags.line as { tang?: { outcome?: unknown } } | undefined)?.tang;
    if (!nested || !Object.hasOwn(nested, 'outcome')) continue;
    // 切关只继承 line.* 扁平键。这里只搬存储格式，writeLineOutcome 遇到嵌套同值会直接返回。
    if (!Object.hasOwn(flags, key) && valid(nested.outcome)) flags[key] = nested.outcome;
    delete nested.outcome;
  }
  const prior = runtimes.map(rt => readLineOutcome(rt.flags, 'tang')).find(value => value !== undefined);
  if (prior || ended) {
    for (const rt of runtimes) {
      if (readLineOutcome(rt.flags, 'tang') === undefined) {
        writeLineOutcome(rt.flags ||= {}, 'tang', prior ?? 'unresolved', started ? festival.eventId : final);
      }
    }
  }
  return ended;
}

// 旧档已有三拍时只补本次新登记的人物。其他人物可能已随本局进度变化，不重建整份名单。
function backfillTanChangyuan(saved: ScenarioModEvent, source: ScenarioModEvent, characters?: { id: string }[]) {
  const id = 'lyg.character.tan_changyuan';
  const order = source.relatedCharacterIds ?? [];
  const at = order.indexOf(id);
  if (at < 0 || !Array.isArray(characters)) return;
  if (!characters.some(item => item?.id === id)) {
    const card = shituolinEndgame.canon.characters.find(item => item.id === id);
    if (!card) return;
    characters.push(structuredClone(card));
  }
  if (!Array.isArray(saved.relatedCharacterIds)) saved.relatedCharacterIds = [];
  const ids = saved.relatedCharacterIds;
  if (ids.includes(id)) return;
  // 罗盘只取前两人。插到来源中排在他之后的首个现存引用前，不移动旧档其他引用。
  const next = ids.findIndex(other => order.indexOf(other) > at);
  ids.splice(next < 0 ? ids.length : next, 0, id);
}

/**
 * 内容包后来挂进内置关主轨的拍（现在只有唐线终关 _15 之前的三拍：上清观定议、宣平坊阻僧、大明宫廷议呈请，唐线结局判定 PR 2）。
 * 旧档把终关事件表烘焙进了存档，主轨只认存档里有的拍（canonRail.ts getCanonRailProfile），不补就看不到新拍。读档时对还在这一关的档：
 * 1. 新拍排在某个未结算的主轨拍之前、存档里没有的：补事件、挂章、补它引用的关内地点与人物；后面那一拍已激活的先撤下，换成最靠前的新拍。
 *    后面的主轨拍都已结算（或已点下、等入账）的不补——已过末拍由 repairTangOutcome 迁移，待入账的等末拍完成再判。
 * 2. 存档里已有、还没结算的：合同或拍后果和内容包现值不同就换成现值（准备进度由引擎按合同变更重置），免得改过公开结果绑定后旧档这一拍一直报「与注册表不符」。
 * 从本关进了地图支线的档，出发关整份暂存在 系统.扩展.mapEntryResume.runtime，一并处理。不补记完成，不写公开结果。返回补入与换新的拍数。
 */
const PACK_RAIL_BEAT_STAGES: any[] = [shituolinEndgame];
export function syncPackRailBeats(save: any): number {
  let changed = 0;
  for (const rt of [save?.世界?.状态?.剧本模组, save?.系统?.扩展?.mapEntryResume?.runtime]) {
    const stage = PACK_RAIL_BEAT_STAGES.find(item => item.manifest.id === rt?.modId);
    const order = CANON_RAIL_PROFILES.find(profile => profile.modId === rt?.modId)?.orderedEventIds;
    if (!stage || !order || !Array.isArray(rt.events)) continue;
    const settled = (id: string) => rt.completedEventIds?.includes(id) || rt.offscreenResolvedEventIds?.includes(id)
      || rt.eventActionStates?.[id]?.readyAtTurn !== undefined;
    const added: string[] = [];
    for (const overlay of CONTENT_PACKS.overlays.filter(item => item.stageId === rt.modId)) {
      for (const source of overlay.events as any[]) {
        const at = order.indexOf(source.id);
        if (at < 0) continue;
        const saved = rt.events.find((event: any) => event?.id === source.id);
        if (saved) {
          // 已结算事件的引用会同步到相识账本，不能追补；待入账的也沿用提交时的事件。
          if (settled(source.id)) continue;
          backfillTanChangyuan(saved, source, rt.canon?.characters);
          if (['playerCompletionContract', 'consequences'].every(key => JSON.stringify(saved[key]) === JSON.stringify(source[key]))) continue;
          saved.playerCompletionContract = structuredClone(source.playerCompletionContract);
          saved.consequences = structuredClone(source.consequences);
          changed++;
          continue;
        }
        const later = order.slice(at + 1).filter(id => rt.events.some((event: any) => event?.id === id));
        if (!later.some(id => !settled(id))) continue;
        rt.events.push(structuredClone(source));
        added.push(source.id);
        for (const [key, ids] of [['locations', [source.locationId]], ['characters', source.relatedCharacterIds || []]] as const) {
          for (const id of ids) {
            const entry = id && stage.canon[key].find((item: any) => item.id === id);
            if (entry && Array.isArray(rt.canon?.[key]) && !rt.canon[key].some((item: any) => item?.id === id)) rt.canon[key].push(structuredClone(entry));
          }
        }
      }
      for (const [chapterId, ids] of Object.entries(overlay.chapterBindings || {})) {
        const chapter = (rt.chapters || []).find((item: any) => item?.id === chapterId);
        if (chapter) chapter.eventIds = [...new Set([...(chapter.eventIds || []), ...ids.filter(id => added.includes(id))])];
      }
    }
    if (!added.length) continue;
    changed += added.length;
    // 主轨一次只激活最靠前的未结算拍：旧档里已激活的后一拍撤下，等新拍走完由引擎照常激活。
    const next = order.find(id => rt.events.some((event: any) => event?.id === id) && !settled(id));
    if (next && added.includes(next) && Array.isArray(rt.activeEventIds) && rt.activeEventIds.some((id: string) => order.indexOf(id) > order.indexOf(next))) {
      rt.activeEventIds = [...rt.activeEventIds.filter((id: string) => order.indexOf(id) < order.indexOf(next)), next];
    }
    debugLog('save', `读档补内容包主轨拍：${added.length} 拍`, { modId: rt.modId, added });
  }
  return changed;
}

/**
 * 「满足条件就跳过」（skipWhen，用户 2026-12-01 18:22 批）是后加的字段：已经在长安插曲关里的旧档把事件烘焙进了存档，没有这个字段。
 * 读档时给还没完成、存档里没写 skipWhen 的拍补上内置关现在的 skipWhen；跳不跳过仍由推进时按条件判。返回补了几拍。
 */
export function backfillEventSkipWhen(rt: any): number {
  if (rt?.modId !== changganInterlude.manifest.id || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  for (const source of changganInterlude.scenario.events as any[]) {
    if (!source.skipWhen) continue;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || saved.skipWhen || rt.completedEventIds?.includes(source.id)) continue;
    saved.skipWhen = structuredClone(source.skipWhen);
    fixed++;
  }
  if (fixed) debugLog('save', `读档补「满足条件就跳过」：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/**
 * 「完成后落点」（arrivalLocationId）后加到清远至建康关的「晋都建康」一拍（总策划 2026-12-09 20:10 代定）：已在这一关的旧档把事件烘焙进了存档，没有这个字段，
 * 人会一直记在「北上途中」。读档时给本关还没完成、存档里没写落点的拍补上内置关现值。返回补了几拍。
 */
export function backfillArrivalLocation(rt: any): number {
  if (rt?.modId !== stage07.manifest.id || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  for (const source of stage07.scenario.events as any[]) {
    if (!source.arrivalLocationId) continue;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || saved.arrivalLocationId || rt.completedEventIds?.includes(source.id)) continue;
    saved.arrivalLocationId = source.arrivalLocationId;
    fixed++;
  }
  if (fixed) debugLog('save', `读档补「完成后落点」：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/**
 * 清远至建康关「清远斩吴」「小紫现身」后补了事件地点（总策划 2026-12-09 21:06 代定第 3 条）：已在这一关的旧档把事件烘焙进了存档，没有地点，
 * 人在建康就能点清远的事。读档时给本关还没完成、存档里没写地点的拍补上内置关现值；不挪人。返回补了几拍。
 * 2026-12-09 22:05 第 2 条又给发生在建康的 9 拍补了地点，同样走这里。
 */
export function backfillStage07EventLocation(rt: any): number {
  if (rt?.modId !== stage07.manifest.id || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  for (const source of stage07.scenario.events as any[]) {
    if (!source.locationId) continue;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || saved.locationId || rt.completedEventIds?.includes(source.id)) continue;
    saved.locationId = source.locationId;
    fixed++;
  }
  if (fixed) debugLog('save', `读档补事件地点：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/**
 * 清远至建康关有拍的出现条件从「别的线某事件已完成」（done.* eq true）换成了读主角状态栏（status.*，总策划 2026-12-29 代定 V5）：
 * 已在这一关的旧档把事件烘焙进了存档，还是旧条件。读档时把本关还没完成的拍对齐到内置关现值——只在逐条对得上时才换：
 * 条数相同，不同的那几条都是对照表 legacyEventConditions.json 里登记的「旧 → 新」（旧条件逐字相同），其余各条内容相同（不看字段书写顺序）。对不上的（别的版本、作者改过的）不动。
 * 从本关进了地图支线的档，出发关整份暂存在 系统.扩展.mapEntryResume.runtime，一并对齐。
 * 换完条件后，已在活跃列表里、按新条件不成立的拍从活跃列表摘掉（否则要等下一次推进才收，读档后当场还能点）；暂存的那份回来时会先推进一轮，不用摘。
 * 返回换了几拍。
 */
export function repairStage07StatusConditions(save: any): number {
  const same = (a: any, b: any) => !!a && !!b && a.path === b.path && a.operator === b.operator && JSON.stringify(a.value) === JSON.stringify(b.value)
    && Object.keys(a).length === Object.keys(b).length;
  const legacy = (old: any, now: any) => (legacyEventConditions.replaced as any[]).some(pair => same(pair.from, old) && same(pair.to, now));
  const align = (rt: any): string[] => {
    if (rt?.modId !== stage07.manifest.id || !Array.isArray(rt.events)) return [];
    const changed: string[] = [];
    for (const source of stage07.scenario.events as any[]) {
      const now: any[] = source.conditions || [];
      const saved = rt.events.find((event: any) => event?.id === source.id);
      const old: any[] | undefined = saved?.conditions;
      if (!saved || !Array.isArray(old) || old.length !== now.length || rt.completedEventIds?.includes(source.id)) continue;
      if (now.every((condition, i) => same(condition, old[i])) || !now.every((condition, i) => same(condition, old[i]) || legacy(old[i], condition))) continue;
      saved.conditions = structuredClone(now);
      changed.push(source.id);
    }
    return changed;
  };
  const rt = save?.世界?.状态?.剧本模组;
  const here = align(rt);
  const paused = align(save?.系统?.扩展?.mapEntryResume?.runtime);
  if (here.length && Array.isArray(rt.activeEventIds)) {
    const stale = new Set(here.filter(id => rt.activeEventIds.includes(id)
      && !rt.events.find((event: any) => event?.id === id).conditions.every((condition: any) => evaluateScenarioCondition(condition, save, rt))));
    if (stale.size) rt.activeEventIds = rt.activeEventIds.filter((id: string) => !stale.has(id));
  }
  const fixed = here.length + paused.length;
  if (fixed) debugLog('save', `读档把出现条件对齐到读状态栏：${fixed} 拍`, { modId: rt?.modId, here, paused });
  return fixed;
}

/**
 * 长安插曲关「审讯飞鸟萤子」一拍的地点原先写的是「长安」，本关其余拍都在「长安城」（地点表里是两个条目）。
 * 真实模型下点「去长安」后，模型同一回合把位置写回「长安城」，这一拍永远进不去（REPORT-并步试点真机验证-20261201 第三节）。
 * 内置关已改成「长安城」；旧档把事件烘焙进了存档，读档时把本关还没完成、地点和内置关现值不同的拍对齐到现值（现在只有这一拍不同）。返回换了几拍。
 */
export function repairChangganInterludeLocations(rt: any): number {
  if (rt?.modId !== changganInterlude.manifest.id || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  for (const source of changganInterlude.scenario.events as any[]) {
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || !source.locationId || !saved.locationId || saved.locationId === source.locationId || rt.completedEventIds?.includes(source.id)) continue;
    saved.locationId = source.locationId;
    fixed++;
  }
  if (fixed) debugLog('save', `读档对齐长安插曲关事件地点：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/**
 * 方案乙一期并步（用户 2026-12-01 19:19 批）：试点两关里「先准备、再收尾」的两步合同并成了一个入口（合同写 settleBy=outcome）。
 * 南荒 04b（白夷至鬼王峒）按同一做法接入（总策划 2026-12-01 23:02 代定）。
 * 南荒 05b（鬼王峒与山村尾声）同样接入。
 * 第三批（南荒前段、晋、宋·江州 8 关）同样接入；没有并步拍的关（settleBy 拍为零）在这里不起作用。
 * 第四批（宋·临安 3 关、太泉余波 1 关）同样接入。
 * 第五批（汉 3 关、唐·灞桥 1 关；其中有并步拍的 3 关）同样接入。
 * 第六批（南荒隔离关 lcq.stage_05、lcq.stage_06）同样接入。
 * 第七批（隔离关 lyl.lin_an_black_sea、lyl.taiquan_expedition、lyl.luoyang_coup）同样接入。
 * 第八批（唐线隔离关 lyg.shixiang_ambush、lyg.ganlu_bian）同样接入。
 * 第九批（shixiang_ambush 鸿胪寺与元正朝会两拍）：该关已在表里，不另加。
 * 已经在这两关里的旧档把事件烘焙进了存档，还是两步。读档时把还没完成、存档里仍是两步且收尾动作与现在同一个 id 的拍换成内置关现在的合同；
 * 其中已点过第一步的，按用户定的「直接算过」：当场结算现在的入口并推进一轮。结算不了（不是当前拍等）就只换合同，玩家再点一次。返回换了几拍。
 */
const MERGED_STEP_STAGES: any[] = [changganInterlude, stage03, stage04b, stage05b,
  stage02, stage03b, stage04, stage08, stage09, stage10, stage11, jiangzhouCounterwar,
  linAnBridge, xiaoyingzhouTrap, sacredFruit, afterfall, luoyangCloudSecret,
  hanPalaceEndgame, changganBegins, stage05, stage06, blackSea,
  taiquanExpedition, luoyangCoup, shixiangAmbush, ganluBian];
export function repairMergedStepContracts(save: any): number {
  const rt = save?.世界?.状态?.剧本模组;
  const stage = MERGED_STEP_STAGES.find(item => item.manifest.id === rt?.modId);
  if (!stage || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  const started: string[] = [];
  for (const source of stage.scenario.events as any[]) {
    const contract = source.playerCompletionContract;
    if (contract?.settleBy !== 'outcome') continue;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    const old = saved?.playerCompletionContract?.actions;
    if (!saved || rt.completedEventIds?.includes(source.id) || !Array.isArray(old) || old.length < 2 || old.at(-1)?.id !== contract.actions[0].id) continue;
    if (rt.eventActionStates?.[source.id]?.preparations?.length) started.push(source.id);
    saved.playerCompletionContract = structuredClone(contract);
    fixed++;
  }
  if (!fixed) return 0;
  let settled = 0;
  for (const id of started) {
    const selection = getCurrentStoryEventActions(save).find(item => item.eventId === id);
    if (!selection || !recordStoryEventStructuredAction(save, selection).completed) continue;
    const advanced = advanceScenarioRuntime(save).saveData as any;
    if (advanced && advanced !== save) for (const key of Object.keys(advanced)) save[key] = advanced[key];
    settled++;
  }
  debugLog('save', `读档并步：换合同 ${fixed} 拍，已点过第一步直接算过 ${settled} 拍`, { modId: rt.modId, fixed, settled });
  return fixed;
}

export function repairTaiquanCoreSharedCompletion(rt: any): number {
  if (rt?.modId !== taiquanCore.manifest.id || !Array.isArray(rt.events)) return 0;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let fixed = 0;
  for (const source of taiquanCore.scenario.events as any[]) {
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || rt.completedEventIds?.includes(source.id) || same(saved.completion, source.completion)) continue;
    if (!rt.events.some((other: any) => other?.id !== saved.id && same(other?.completion, saved.completion))) continue;
    saved.completion = structuredClone(source.completion);
    for (const condition of saved.completion || []) {
      const key = String(condition?.path || '').startsWith('flags.') ? String(condition.path).slice('flags.'.length) : '';
      if (key && rt.flags && rt.flags[key] === undefined) rt.flags[key] = false;
    }
    fixed++;
  }
  if (fixed) debugLog('save', `读档修太泉核心关共用完成标记：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/**
 * 宋线战秦翰输了以后，江州围城段和退军关的拍按判档旗标换一版说法（narrativeVariants，2026-12-02）。
 * 已经在这两关里的旧档把事件烘焙进了存档，没有这些变体，输了仍会读到赢档的原句。
 * 读档时给还没完成、存档里没写 narrativeVariants 的拍补上内置关现值；已有变体的拍不动。返回补了几拍。
 */
const SONG_DEFEAT_VARIANT_STAGES: { manifest: { id: string }; scenario: { events: any[] } }[] = [jiangzhouCounterwar as any, jiangzhouRetreat as any];
export function backfillSongDefeatVariants(rt: any): number {
  const stage = SONG_DEFEAT_VARIANT_STAGES.find(item => item.manifest.id === rt?.modId);
  if (!stage || !Array.isArray(rt.events)) return 0;
  let fixed = 0;
  for (const source of stage.scenario.events) {
    if (!source.narrativeVariants?.length) continue;
    const saved = rt.events.find((event: any) => event?.id === source.id);
    if (!saved || saved.narrativeVariants?.length || rt.completedEventIds?.includes(source.id)) continue;
    saved.narrativeVariants = structuredClone(source.narrativeVariants);
    fixed++;
  }
  if (fixed) debugLog('save', `读档补宋线输档说法：${fixed} 拍`, { modId: rt.modId, fixed });
  return fixed;
}

/** 重要道具发放拍的查找范围：本文件已引入的内置关现值 ＋ 内容包关（不在这里的关要先在上面 import 再加进来）。 */
const KEY_ITEM_GRANT_STAGES: any[] = [sacredFruit, retreat, blackSea, afterfall, taiquanCore, changganInterlude, jiangzhouCounterwar, stage01, stage03, stage04b, stage05b, stage02, stage03b, stage04, stage07, stage08, stage09, stage10, stage11, linAnBridge, xiaoyingzhouTrap, luoyangCloudSecret, hanPalaceEndgame, changganBegins, stage05, stage06, taiquanExpedition, luoyangCoup, shixiangAmbush, ganluBian, ...(CONTENT_PACKS.stages || [])];

/**
 * 读档修补（幂等；R-091 重要道具通用规则，R-009 跨国硬因果须对玩家可见）：
 * 0. 背包里实例是重要道具、键不是规范 id 的条目挪到规范键（数组背包先无损转对象），见 canonicalizeKeyItemEntries；
 * 1. 已完成发放拍（口径同 done.*：orderedDoneEventIds）而背包里没有：没有回执 → 按内置关现值补发并写回执；有回执 → 只把实例放回背包，不新写回执；
 * 2. 存档里烘焙的这一拍还没做：合同动作缺这条发放且还没有任何尝试 → 只追加缺的那条 inventoryTransfers（其他 outcomeEffects 保留）；
 *    并把物品定义补进 rt.canon.items（没有才加，取物品表现值），否则做完时结算查不到定义会静默跳过。
 *    地图支线暂存的出发关（系统.扩展.mapEntryResume.runtime）同样补合同与物品定义，不在那里补实例。
 * 返回补发件数、放回件数、补合同动作数、补物品定义数、挪到规范键条数。
 */
export function repairKeyItemGrants(save: any, stages: readonly any[] = KEY_ITEM_GRANT_STAGES): { granted: number; restored: number; contracts: number; definitions: number; moved: number } {
  const result = { granted: 0, restored: 0, contracts: 0, definitions: 0, moved: 0 };
  const rt = (save as any)?.世界?.状态?.剧本模组;
  if (!rt || typeof rt !== 'object') return result;
  result.moved = canonicalizeKeyItemEntries(save, ensureInventory);
  const sources = keyItemGrantSources(stages);
  const done = new Set(orderedDoneEventIds(rt));
  const patchContract = (runtime: any) => {
    if (!runtime || typeof runtime !== 'object' || !Array.isArray(runtime.events)) return;
    const finished = new Set(orderedDoneEventIds(runtime));
    for (const source of sources) {
      if (finished.has(source.eventId)) continue;
      const saved = runtime.events.find((event: any) => event?.id === source.eventId);
      const action = saved?.playerCompletionContract?.actions?.find((item: any) => item?.id === source.actionId);
      if (!action) continue;
      const transfers = action.outcomeEffects?.success?.inventoryTransfers;
      if (transfers !== undefined && !Array.isArray(transfers)) continue;
      if (!transfers?.some((t: any) => t?.itemId === source.itemId)) {
        const state = runtime.eventActionStates?.[source.eventId];
        if (state && ((state.attemptCount || 0) > 0 || state.preparations?.length || state.attempts?.length)) continue;
        action.outcomeEffects ||= {};
        action.outcomeEffects.success ||= {};
        (action.outcomeEffects.success.inventoryTransfers ||= []).push({ transferId: source.transferId, itemId: source.itemId, quantity: source.quantity });
        result.contracts++;
      }
      const item = catalogItem(source.itemId, source.stageId);
      runtime.canon ||= {};
      const items = (runtime.canon.items ||= []);
      if (item && Array.isArray(items) && !items.some((entry: any) => entry?.id === source.itemId)) {
        items.push(item);
        result.definitions++;
      }
    }
  };
  for (const source of sources) {
    if (!done.has(source.eventId)) continue;
    const inventory = save?.角色?.背包?.物品;
    if (Number(inventory && !Array.isArray(inventory) ? inventory[source.itemId]?.数量 : 0) > 0) continue;
    const item = catalogItem(source.itemId);
    if (!item) continue;
    const receipts = (rt.inventoryTransferReceipts ||= []) as Array<{ itemId?: string }>;
    if (receipts.some(receipt => receipt?.itemId === source.itemId)) {
      if (restoreInventoryItem(save, item, source.quantity)) result.restored++;
      continue;
    }
    const settled = settleScenarioInventoryTransfers(save, { worldTurn: rt.worldTurn, inventoryTransferReceipts: receipts as any, canon: { items: [item] } },
      { inventoryTransfers: [{ transferId: source.transferId, itemId: source.itemId, quantity: source.quantity }] },
      { eventId: source.eventId, actionId: source.actionId, outcome: 'success' });
    result.granted += settled.length;
  }
  patchContract(rt);
  patchContract(save?.系统?.扩展?.mapEntryResume?.runtime);
  if (Object.values(result).some(Boolean)) debugLog('save', `读档修补重要道具：补发 ${result.granted} 件，放回 ${result.restored} 件，补合同 ${result.contracts} 处，补定义 ${result.definitions} 条，挪规范键 ${result.moved} 条`, { modId: rt.modId, ...result });
  return result;
}

/**
 * 内置关拍的 narrativeVariants 条件换了读取载体（V4：宋线嫁祸两拍从隐藏完成记录改读持有信物、人物卡状态），已在关里的旧档还烘焙着旧条件。
 * 读档时按内置关现值逐个变体对：条件条数相同，不同的那几条都是对照表 legacyEventConditions.json 的 variantReplaced 里登记的「旧 → 新」（逐字段相等），
 * 才把这几条换成新条件，并补上内置关现值的 playerVisibleHint（存档里没有时）；其余变体、文字、进度不动。对不上的不动。
 * 地图支线暂存的出发关（系统.扩展.mapEntryResume.runtime）一并处理。返回换了几个变体。
 */
export function repairLegacyVariantConditions(save: any, stages: readonly any[] = KEY_ITEM_GRANT_STAGES): number {
  const same = (a: any, b: any) => !!a && !!b && a.path === b.path && a.operator === b.operator && JSON.stringify(a.value) === JSON.stringify(b.value)
    && Object.keys(a).length === Object.keys(b).length;
  const pairs = ((legacyEventConditions as any).variantReplaced || []) as any[];
  const legacy = (old: any, now: any) => pairs.some(pair => same(pair.from, old) && same(pair.to, now));
  const align = (runtime: any): string[] => {
    const stage = stages.find(item => item?.manifest?.id === runtime?.modId);
    if (!stage || !Array.isArray(runtime.events)) return [];
    const changed: string[] = [];
    for (const source of stage.scenario.events as any[]) {
      const saved = runtime.events.find((event: any) => event?.id === source.id);
      const nowVariants: any[] = source.narrativeVariants || [];
      const oldVariants: any[] | undefined = saved?.narrativeVariants;
      if (!nowVariants.length || !Array.isArray(oldVariants) || oldVariants.length !== nowVariants.length) continue;
      nowVariants.forEach((variant, index) => {
        const old = oldVariants[index];
        const now: any[] = variant.when || [];
        if (!Array.isArray(old?.when) || old.when.length !== now.length) return;
        if (now.every((condition, i) => same(condition, old.when[i])) || !now.every((condition, i) => same(condition, old.when[i]) || legacy(old.when[i], condition))) return;
        old.when = old.when.map((condition: any, i: number) => legacy(condition, now[i]) ? structuredClone(now[i]) : condition);
        if (variant.playerVisibleHint !== undefined && old.playerVisibleHint === undefined) old.playerVisibleHint = variant.playerVisibleHint;
        changed.push(`${source.id}#${index}`);
      });
    }
    return changed;
  };
  const here = align(save?.世界?.状态?.剧本模组);
  const paused = align(save?.系统?.扩展?.mapEntryResume?.runtime);
  const fixed = here.length + paused.length;
  if (fixed) debugLog('save', `读档把剧情变体条件对齐到现行读取载体：${fixed} 个变体`, { here, paused });
  return fixed;
}
