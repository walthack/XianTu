/**
 * Numbers registry：段级 / 字段级形状表。
 * - 冷启动（默认三分包合并后）：缺段、缺必填、类型错 → LCQ-NUM-007
 * - 热改合并后：已登记叶子的范围 / 枚举 / 元组 → LCQ-NUM-008（与 004 并列，模块业务仍走 006）
 * 与 registerNumbersValidator 分工：registry = 结构／类型／粗范围；validator = 跨字段业务。
 */
import { PACK_NATION_LINE_IDS, CLOSURE_TALLY_LINE_IDS, JUDGED_LINE_IDS, COMPASS_CONDITIONS } from '../contentPacks';
import { MAGNITUDES, MOVE_GOAL_TYPES, MOVE_TARGETS, PLAY_MODES } from './types';

export type FieldKind = 'number' | 'int' | 'bool' | 'string' | 'object' | 'array' | 'tuple2';

export type NumberSign = 'positive' | 'nonNegative';

export type NumbersSection = 'combat' | 'progress' | 'runtime' | 'assist';

// 【暂拟】主动战只配置重伤继续。裁判合同和配置校验共用这一枚举。
export const DYNAMIC_LOSE_OUTCOMES = ['continue'] as const;

export interface FieldSpec {
  path: string;
  kind: FieldKind;
  required?: boolean;
  min?: number;
  max?: number;
  /** 字符串枚举：取值只能是其中之一 */
  oneOf?: readonly string[];
  /** 数值的符号：positive＝须为正数，nonNegative＝不得为负（见 SIGN_RULES） */
  sign?: NumberSign;
  section: NumbersSection;
}

/** 三分包顶层段归属（与 mod-kit/numbers-*.json 一致）。 */
export const SECTION_KEYS: Record<NumbersSection, readonly string[]> = {
  combat: ['combat', 'difficulty', 'judgement', 'factors', 'weights', 'goalModifiers', 'sceneDefaults', 'historicalPrototype', 'encounter'],
  progress: ['levels', 'training', 'techniques', 'status', 'currency', 'freeAction', 'affinity', 'reputation', 'lineBonds', 'npcCard', 'story', 'shop', 'crafting', 'loot'],
  runtime: ['version', 'tuning', 'diagnostics', 'saves', 'aiRetry', 'feedback', 'e2eSmoke', 'perf', 'ui', 'crossCountryTravel', 'narrative', 'prompt'],
  assist: ['assist'],
};

/** 36 个顶层键：version 为 int，其余为必填 object。 */
export const REQUIRED_TOP: ReadonlyArray<{ key: string; kind: 'int' | 'object'; section: NumbersSection }> = [
  { key: 'crossCountryTravel', kind: 'object', section: 'runtime' },
  { key: 'version', kind: 'int', section: 'runtime' },
  { key: 'levels', kind: 'object', section: 'progress' },
  { key: 'factors', kind: 'object', section: 'combat' },
  { key: 'combat', kind: 'object', section: 'combat' },
  { key: 'training', kind: 'object', section: 'progress' },
  { key: 'difficulty', kind: 'object', section: 'combat' },
  { key: 'currency', kind: 'object', section: 'progress' },
  { key: 'weights', kind: 'object', section: 'combat' },
  { key: 'goalModifiers', kind: 'object', section: 'combat' },
  { key: 'sceneDefaults', kind: 'object', section: 'combat' },
  { key: 'historicalPrototype', kind: 'object', section: 'combat' },
  { key: 'lineBonds', kind: 'object', section: 'progress' },
  { key: 'npcCard', kind: 'object', section: 'progress' },
  { key: 'affinity', kind: 'object', section: 'progress' },
  { key: 'reputation', kind: 'object', section: 'progress' },
  { key: 'status', kind: 'object', section: 'progress' },
  { key: 'techniques', kind: 'object', section: 'progress' },
  { key: 'freeAction', kind: 'object', section: 'progress' },
  { key: 'tuning', kind: 'object', section: 'runtime' },
  { key: 'judgement', kind: 'object', section: 'combat' },
  { key: 'diagnostics', kind: 'object', section: 'runtime' },
  { key: 'saves', kind: 'object', section: 'runtime' },
  { key: 'aiRetry', kind: 'object', section: 'runtime' },
  { key: 'feedback', kind: 'object', section: 'runtime' },
  { key: 'e2eSmoke', kind: 'object', section: 'runtime' },
  { key: 'perf', kind: 'object', section: 'runtime' },
  { key: 'assist', kind: 'object', section: 'assist' },
  { key: 'story', kind: 'object', section: 'progress' },
  { key: 'shop', kind: 'object', section: 'progress' },
  { key: 'crafting', kind: 'object', section: 'progress' },
  { key: 'ui', kind: 'object', section: 'runtime' },
  { key: 'loot', kind: 'object', section: 'progress' },
  { key: 'encounter', kind: 'object', section: 'combat' },
  { key: 'narrative', kind: 'object', section: 'runtime' },
  { key: 'prompt', kind: 'object', section: 'runtime' },
];

/** 7 条并行国家线 id（身份账设计稿 2026-10-25 §10 Q2；均在实体索引 kind=line，nanhuang/qin 登记于 entity-catalog/lines.json）。其中哪些判档读各线包 nation-lines.json 的 judged（G4），这里不写。
 * 由各线包 manifest.nationLines 派生（秦线 PR C），顺序按包里的 order；加线只改包数据。 */
export const NATION_LINE_IDS: readonly string[] = PACK_NATION_LINE_IDS;

/** story.lineUnlock.<lineId> 每线允许的键（太泉解锁设计稿 2026-10-27 §2；不设 enforce 开关，总策划 2026-10-27 定）。 */
export const LINE_UNLOCK_KEYS: readonly string[] = ['note', 'minRealmLevel', 'minClosedLines', 'countTiers', 'requireDeadlinesCleared', 'deadlineEvidenceEventIds'];

/** 推理档取值（MiniMax 官方 reasoning_effort；off＝不发送）。主叙事 mainNarrative.effort 与双模型后端 mod-kit/dual-model.json backend.reasoningEffort 共用。 */
export const REASONING_EFFORT_LEVELS: readonly string[] = ['off', 'low', 'medium', 'high', 'xhigh', 'max'];

/** 高频叶子：挡住缺字段 / 类型 / 粗范围；其余叶子仍靠补丁 typeof 对齐默认。 */
export const FIELD_SPECS: readonly FieldSpec[] = [
  { path: 'e2eSmoke.nanhuangEncounters.enabled', kind: 'bool', required: true, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.flag', kind: 'string', required: true, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.encounterChance', kind: 'number', required: true, min: 0, max: 1, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.leopardChance', kind: 'number', required: true, min: 0, max: 1, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.overrideParams.chance', kind: 'string', required: true, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.overrideParams.chanceMul', kind: 'string', required: true, section: 'runtime' },
  { path: 'e2eSmoke.nanhuangEncounters.overrideParams.leopardChance', kind: 'string', required: true, section: 'runtime' },
  // 稀有遇见（通用，白尾豹为其中一条；REPORT-8091-f76e07a7）：条目逐项体检在 rareEncounters.ts 的 registerNumbersValidator。
  { path: 'e2eSmoke.rareEncounters.paramPrefix', kind: 'string', required: true, section: 'runtime' },
  { path: 'e2eSmoke.rareEncounters.chanceMulParam', kind: 'string', required: true, section: 'runtime' },
  { path: 'story.actionTime.prologueYears', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.timeline.canonPresentYear', kind: 'int', required: true, min: 1, section: 'progress' },
  // 插入事件拨钟的计时器口径（设计稿 2026-11-11 §2；timelineInsertTimers.ts 读）：类别策略与锚点逐项体检在该文件的 registerNumbersValidator。
  { path: 'story.timeline.insertTimers.categories', kind: 'object', required: true, section: 'progress' },
  { path: 'story.beatProgress.deadlineTurns', kind: 'object', required: true, section: 'progress' },
  { path: 'story.beatProgress.departureIdleTurns', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.beatProgress.departureIdleNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.beatProgress.actionIdleTurns', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.beatProgress.actionIdleNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.beatProgress.missNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.enabledDev', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.objectiveMaxChars', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.quest.hintTurns', kind: 'array', required: true, section: 'progress' },
  { path: 'story.quest.approachTurns', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.quest.deadlineWarnTurns', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.quest.deadlineWarnText', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.showMarkersDefault', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.markerStyle', kind: 'object', required: true, section: 'progress' },
  { path: 'story.quest.logUpdatedNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.missNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.departureObjective', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.anywhereText', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.missedText', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.doneMax', kind: 'int', required: true, min: 1, section: 'progress' },
  // 任务模式拍子按意图结算（设计稿 2026-11-04 方案 A＋第九节收窄；naturalIntentRouter.resolveBeatJudge 读）。
  { path: 'story.quest.intentSettle', kind: 'object', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.minCertainty', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.excludeKinds', kind: 'array', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.logEvidenceLength', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.clarifyNotice', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge', kind: 'object', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.model', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.maxTokens', kind: 'int', required: true, min: 16, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.maxTokensWithReasoning', kind: 'int', required: true, min: 16, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.reasoningEffort', kind: 'string', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.timeoutMs', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.timeoutRetries', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.maxActions', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.evidenceMaxChars', kind: 'int', required: true, min: 2, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.sendPlace', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.sendPeople', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.maxPeople', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.sendActionText', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.doMaxChars', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.sendContext', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.ctxMaxChars', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.quest.intentSettle.beatJudge.returnRisk', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.quest.beatStall', kind: 'object', required: true, section: 'progress' },
  { path: 'story.quest.beatStall.textChars', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.narrativeTurnBudget.totalMs', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.narrativeTurnBudget.notice', kind: 'string', required: true, section: 'progress' },
  // 罗盘移动按路程折天只用于这些剧情节点（actionTime.questTravelMinutes 读；2026-11-02 总策划定收窄）。
  { path: 'story.actionTime.questRouteDays.eventIds', kind: 'array', required: true, section: 'progress' },
  { path: 'story.actionTime.minutes.instant', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.actionTime.minutes.moment', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.actionTime.minutes.shichen', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.actionTime.minutes.halfDay', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.actionTime.days.oneDay', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.actionTime.severalDays.maxDays', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.actionTime.cultivation.minDays', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.actionTime.cultivation.maxDays', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.actionTime.calendar.daysPerMonth', kind: 'int', required: true, min: 30, max: 30, section: 'progress' },
  { path: 'story.actionTime.calendar.monthsPerYear', kind: 'int', required: true, min: 12, max: 12, section: 'progress' },
  { path: 'story.actionTime.calendar.version', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.actionTime.fallbackTier', kind: 'string', required: true, oneOf: ['片刻'], section: 'progress' },
  { path: 'aiRetry.reasoning.modelPattern', kind: 'string', required: true, section: 'runtime' },
  { path: 'aiRetry.reasoning.minMaxTokens', kind: 'int', required: true, min: 1, max: 384000, section: 'runtime' },
  { path: 'aiRetry.reasoning.tokenMultiplier', kind: 'int', required: true, min: 1, max: 16, section: 'runtime' },
  { path: 'aiRetry.reasoning.minTimeoutMs', kind: 'int', required: true, min: 1000, max: 3600000, section: 'runtime' },
  { path: 'aiRetry.reasoning.timeoutMultiplier', kind: 'int', required: true, min: 1, max: 16, section: 'runtime' },
  { path: 'aiRetry.reasoning.retryMultiplier', kind: 'int', required: true, min: 2, max: 16, section: 'runtime' },
  { path: 'aiRetry.reasoning.budgetTokens', kind: 'int', required: true, min: 0, max: 128000, section: 'runtime' },
  { path: 'narrative.detailRetention', kind: 'string', required: true, oneOf: ['localOnly', 'none'], section: 'runtime' },
  { path: 'narrative.noSummaryMarker', kind: 'string', required: true, section: 'runtime' },
  { path: 'prompt.recentContext.tailChars', kind: 'int', required: true, min: 0, section: 'runtime' },
  { path: 'aiRetry.reasoning.mainNarrative.effort', kind: 'string', required: true, oneOf: REASONING_EFFORT_LEVELS, section: 'runtime' },
  { path: 'aiRetry.reasoning.mainNarrative.modelPattern', kind: 'string', required: true, section: 'runtime' },
  { path: 'aiRetry.reasoning.mainNarrative.hostPattern', kind: 'string', required: true, section: 'runtime' },
  { path: 'aiRetry.reasoning.opening.effort', kind: 'string', required: true, oneOf: REASONING_EFFORT_LEVELS, section: 'runtime' },
  { path: 'aiRetry.reasoning.sceneNarration.effort', kind: 'string', required: true, oneOf: REASONING_EFFORT_LEVELS, section: 'runtime' },
  { path: 'story.trades', kind: 'array', required: true, section: 'progress' },
  { path: 'shop.sites', kind: 'object', required: true, section: 'progress' },
  // 搜刮回刷与战后搜尸（用户 2026-10-28 13:48 第5条）；categories 取值白名单在 locationLoot.ts 校验。
  { path: 'loot.namedQuantity', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'loot.texts.success', kind: 'string', required: true, section: 'progress' },
  { path: 'loot.texts.empty', kind: 'string', required: true, section: 'progress' },
  { path: 'loot.respawn.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'loot.respawn.intervalDays', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'loot.respawn.categories', kind: 'array', required: true, section: 'progress' },
  { path: 'loot.spoils.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'loot.spoils.categories', kind: 'array', required: true, section: 'progress' },
  { path: 'loot.texts.exhausted', kind: 'string', required: true, section: 'progress' },
  { path: 'loot.texts.respawnHint', kind: 'string', required: true, section: 'progress' },
  { path: 'loot.texts.namedMissing', kind: 'string', required: true, section: 'progress' },
  // 随机遇敌（用户 2026-10-28 13:48；10-19 三步）；tiers/difficulty 键与取值、regions 正则在 randomEncounter.ts 深层校验。
  { path: 'encounter.enabled', kind: 'bool', required: true, section: 'combat' },
  { path: 'encounter.tiers', kind: 'object', required: true, section: 'combat' },
  { path: 'encounter.difficulty', kind: 'object', required: true, section: 'combat' },
  { path: 'encounter.regions', kind: 'object', required: true, section: 'combat' },
  { path: 'encounter.maxCount', kind: 'int', required: true, min: 1, section: 'combat' },
  { path: 'encounter.receiptsKeep', kind: 'int', required: true, min: 1, section: 'combat' },
  { path: 'encounter.prompt.foreshadow', kind: 'string', required: true, section: 'combat' },
  { path: 'encounter.prompt.reveal', kind: 'string', required: true, section: 'combat' },
  { path: 'encounter.rareEncounters', kind: 'object', required: true, section: 'combat' },
  { path: 'encounter.rareEncounters.legacyLeopardEntryId', kind: 'string', required: true, section: 'combat' },
  { path: 'encounter.rareEncounters.entries', kind: 'array', required: true, section: 'combat' },
  { path: 'story.stepScene.minutesPerBeat', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.lineOutcome.tiers', kind: 'array', required: true, section: 'progress' },
  { path: 'story.lineOutcome.writeOnce', kind: 'bool', required: true, section: 'progress' },
  { path: 'story.lineUnlock.taiquan.minRealmLevel', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.lineUnlock.taiquan.minClosedLines', kind: 'int', required: true, min: 0, section: 'progress' },
  { path: 'story.lineUnlock.taiquan.countTiers', kind: 'array', required: true, section: 'progress' },
  { path: 'story.identity.kinds', kind: 'array', required: true, section: 'progress' },
  { path: 'story.identity.prompt.maxItems', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.itemProvenance.dedupeBy', kind: 'string', required: true, oneOf: ['everObtained', 'currentlyHeld'], section: 'progress' },
  { path: 'story.party.maxSize', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.progressDeadline.limits', kind: 'object', required: true, section: 'progress' },
  { path: 'lineBonds.majorResponse.delta', kind: 'number', required: true, min: 0, section: 'progress' },
  { path: 'lineBonds.majorResponse.salienceFloor', kind: 'number', required: true, min: 0, section: 'progress' },
  { path: 'lineBonds.majorResponse.memoryKeep', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'judgement.dice.sides', kind: 'int', required: true, min: 2, section: 'combat' },
  { path: 'combat.baselineDc', kind: 'number', required: true, section: 'combat' },
  { path: 'crossCountryTravel.dayCap', kind: 'int', required: true, min: 1, section: 'runtime' },
  { path: 'crossCountryTravel.liPerDay', kind: 'int', required: true, min: 1, section: 'runtime' },
  { path: 'crossCountryTravel.capitals', kind: 'object', required: true, section: 'runtime' },
  { path: 'crossCountryTravel.rawDays', kind: 'object', required: true, section: 'runtime' },
  { path: 'crossCountryTravel.destinations', kind: 'object', required: true, section: 'runtime' },
  { path: 'crossCountryTravel.destinationRawDays', kind: 'object', required: true, section: 'runtime' },
  // 国内路程（地图国内代表点与罗盘移动共用，travel/routeDays.ts、mapTravel.ts 读；REPORT-8091-f76e07a7 P1-2 登记）。
  { path: 'crossCountryTravel.domesticRepresentative.enabled', kind: 'bool', required: true, section: 'runtime' },
  { path: 'crossCountryTravel.domesticRepresentative.minDays', kind: 'int', required: true, min: 0, section: 'runtime' },
  { path: 'crossCountryTravel.domesticRepresentative.coordinateLi', kind: 'number', required: true, min: 0, section: 'runtime' },
  // 剧情写死的跨国转场（如五原→南荒商队）：罗盘移动照旧由事件引擎落位；其余跨国罗盘只写准备、引导地图（REPORT-8091-75eaaee0 P2-2）。
  { path: 'crossCountryTravel.storyTransitionEventIds', kind: 'array', required: true, section: 'runtime' },
  { path: 'tuning.timeoutMs', kind: 'int', required: true, min: 1, section: 'runtime' },
  { path: 'ui.rightSidebar.showSecondaryLines', kind: 'bool', required: true, section: 'runtime' },
  { path: 'ui.rightSidebar.showLineCompass', kind: 'bool', required: true, section: 'runtime' },
  { path: 'ui.legacyPilotActionOptions.min', kind: 'int', required: true, min: 2, max: 4, section: 'runtime' },
  { path: 'ui.legacyPilotActionOptions.max', kind: 'int', required: true, min: 2, max: 4, section: 'runtime' },
  { path: 'ui.worldSelection.showGenericWorlds', kind: 'bool', required: true, section: 'runtime' },
  { path: 'ui.modeSelection.showGenericStart', kind: 'bool', required: true, section: 'runtime' },
  { path: 'story.qin.actionTimeCost', kind: 'int', required: true, min: 1, max: 1, section: 'progress' },
  { path: 'story.lineCompass.hint.maxChars', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'story.lineCompass.hint.bannedWords', kind: 'array', required: true, section: 'progress' },
  { path: 'story.lineCompass.qinEntry.minClosedLines', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'diagnostics.debug.categories', kind: 'object', required: true, section: 'runtime' },
  { path: 'affinity.caps.liftForRomanceLineOwners', kind: 'bool', required: true, section: 'progress' },
  { path: 'affinity.range.min', kind: 'number', required: true, section: 'progress' },
  { path: 'affinity.range.max', kind: 'number', required: true, section: 'progress' },
  { path: 'affinity.tiers.nemesis', kind: 'tuple2', required: true, section: 'progress' },
  { path: 'affinity.tiers.sworn', kind: 'tuple2', required: true, section: 'progress' },
  { path: 'affinity.judge.enabled', kind: 'bool', required: true, section: 'progress' },
  { path: 'affinity.judge.maxAbsTier', kind: 'int', required: true, min: 1, max: 3, section: 'progress' },
  { path: 'affinity.judge.tierBase', kind: 'object', required: true, section: 'progress' },
  { path: 'affinity.judge.resistance.lowStance', kind: 'number', required: true, section: 'progress' },
  { path: 'affinity.judge.resistance.deepHostileAtOrBelow', kind: 'number', required: true, section: 'progress' },
  { path: 'affinity.judge.resistance.deepHostile', kind: 'number', required: true, section: 'progress' },
  { path: 'affinity.judge.minAppliedAbs', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'affinity.judge.repeat.windowMinutes', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'affinity.judge.repeat.factors', kind: 'array', required: true, section: 'progress' },
  { path: 'affinity.judge.evidenceChars', kind: 'int', required: true, min: 2, section: 'progress' },
  { path: 'status.senseRange', kind: 'object', required: true, section: 'progress' },
  { path: 'status.psycheRange', kind: 'object', required: true, section: 'progress' },
  { path: 'status.permanentMinutesThreshold', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'status.bingGu.qiCapRatio', kind: 'number', required: true, min: 0, max: 1, section: 'progress' },
  { path: 'status.bingGu.backlash.dc', kind: 'int', required: true, min: 1, section: 'progress' },
  { path: 'status.bingGu.backlash.hpLossRatio', kind: 'number', required: true, min: 0, max: 1, section: 'progress' },
  { path: 'status.freeText.minConfidence', kind: 'number', required: true, min: 0, max: 1, section: 'progress' },
  { path: 'sceneDefaults.brief.narrateMaxChars', kind: 'int', required: true, min: 1, section: 'combat' },
  { path: 'sceneDefaults.auditKeep', kind: 'int', required: true, min: 1, section: 'combat' },
  { path: 'weights.combat', kind: 'array', required: true, section: 'combat' },
  { path: 'weights.social', kind: 'array', required: true, section: 'combat' },
  { path: 'combat.woundRules.profiles', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.preBattleSave.enabled', kind: 'bool', required: true, section: 'combat' },
  { path: 'combat.preBattleSave.slotName', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.preBattleSave.workingSlotName', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.narrationBudget.totalMs', kind: 'int', required: true, min: 0, section: 'combat' },
  { path: 'combat.sceneClose.fatalEventIds', kind: 'array', required: true, section: 'combat' },
  { path: 'combat.sceneClose.loseHeadline', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.heal.baseDifficulty', kind: 'number', required: true, section: 'combat' },
  { path: 'combat.heal.byTier', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.heal.itemHpGainByGrade', kind: 'object', required: true, section: 'combat' },
  // 回合制点招的配置底座（战斗 V1 PR1）：档位表、补位招、三档难度的逐项形状与交叉引用在下方 validateAgainstRegistry 的「回合制点招」一段。
  { path: 'combat.turnMenu.slots', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.equipSlots', kind: 'int', required: true, sign: 'nonNegative', section: 'combat' },
  { path: 'combat.turnMenu.lockMovesInCombat', kind: 'bool', required: true, section: 'combat' },
  { path: 'combat.turnMenu.showEnemyIntent', kind: 'bool', required: true, section: 'combat' },
  { path: 'combat.turnMenu.profiles', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.turnMenu.proficiency.step', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.proficiency.perStep', kind: 'number', required: true, sign: 'nonNegative', section: 'combat' },
  { path: 'combat.turnMenu.proficiency.cap', kind: 'number', required: true, sign: 'nonNegative', section: 'combat' },
  { path: 'combat.turnMenu.fallbackMoves', kind: 'array', required: true, section: 'combat' },
  // 四招装配、敌方意图倾向、动态战模板（战斗 V1 PR2）：逐项形状与交叉引用同在下方「回合制点招」一段。
  { path: 'combat.turnMenu.equipMove', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.turnMenu.techniqueMove.slot', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.enemyIntent.acting', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.enemyIntent.idle', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.enemyIntent.tendencies', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.turnMenu.judge.attempts', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.judge.maxInputChars', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.loseOutcome', kind: 'string', required: true, oneOf: DYNAMIC_LOSE_OUTCOMES, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.recoveryStatus', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.template', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.playMode', kind: 'string', required: true, oneOf: PLAY_MODES, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.trackId', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.finalStates.default', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.finalStates.protected', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.dynamicBattle.finalStates.nonLethal', kind: 'array', required: true, section: 'combat' },
  { path: 'combat.turnMenu.sceneSpecial.slot', kind: 'int', required: true, sign: 'positive', section: 'combat' },
  { path: 'combat.turnMenu.sceneSpecial.profile', kind: 'string', required: true, section: 'combat' },
  { path: 'combat.turnMenu.randomEncounter.playMode', kind: 'string', required: true, oneOf: PLAY_MODES, section: 'combat' },
  { path: 'combat.turnMenu.randomEncounter.difficulty', kind: 'object', required: true, section: 'combat' },
  { path: 'combat.woundRules.hp.keepHp', kind: 'number', required: true, min: 0, section: 'combat' },
  { path: 'combat.woundRules.hp.combatDownedAt', kind: 'number', required: true, min: 0, section: 'combat' },
  { path: 'combat.woundRules.hp.afterLossContinueHp', kind: 'number', required: true, min: 1, section: 'combat' },
  { path: 'combat.woundRules.hp.playerDownedLoses', kind: 'bool', required: false, section: 'combat' },
  { path: 'combat.woundRules.hp.randomPlayerDownedByHpOnly', kind: 'bool', required: true, section: 'combat' },
  { path: 'combat.woundRules.afterWin.clearLight', kind: 'bool', required: true, section: 'combat' },
  { path: 'combat.woundRules.afterWin.statuses', kind: 'array', required: true, section: 'combat' },
  { path: 'crafting.levelTierCaps', kind: 'array', required: true, section: 'progress' },
  { path: 'crafting.uncraftableTiers', kind: 'array', required: true, section: 'progress' },
  { path: 'crafting.daoProficiency', kind: 'array', required: true, section: 'progress' },
  { path: 'crafting.successRateRange.min', kind: 'int', required: true, min: 0, max: 100, section: 'progress' },
  { path: 'crafting.successRateRange.max', kind: 'int', required: true, min: 0, max: 100, section: 'progress' },
  { path: 'assist.defaultRole', kind: 'string', required: true, section: 'assist' },
  { path: 'assist.maxActive', kind: 'int', required: true, min: 0, section: 'assist' },
  { path: 'assist.levelCount', kind: 'int', required: true, min: 1, section: 'assist' },
  { path: 'assist.simulationAffinity', kind: 'number', required: true, section: 'assist' },
  { path: 'assist.affinityLevels', kind: 'object', required: true, section: 'assist' },
  { path: 'assist.byActor', kind: 'object', required: true, section: 'assist' },
];

/** 回合制点招的招式对象（同 ActionPlan.scope 加 self）；结构枚举，不是调参数值。权威取值在 types.ts 的 MOVE_TARGETS。 */
export const TURN_MENU_TARGETS: readonly string[] = MOVE_TARGETS;

function atPath(tree: unknown, path: string): unknown {
  let node: unknown = tree;
  for (const part of path.split('.')) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return node;
}

function kindOk(value: unknown, kind: FieldKind): boolean {
  switch (kind) {
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'int': return typeof value === 'number' && Number.isInteger(value);
    case 'bool': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'object': return !!value && typeof value === 'object' && !Array.isArray(value);
    case 'array': return Array.isArray(value);
    case 'tuple2': return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'number' && Number.isFinite(v));
    default: return false;
  }
}

/** 符号与比例的通用规则，不写数值：正数大于自己的相反数，非负数不小于自己的相反数；比例（零到一）自乘不超过自己。 */
const SIGN_RULES: Record<NumberSign, { ok: (value: number) => boolean; text: string }> = {
  positive: { ok: value => value > -value, text: '须为正数' },
  nonNegative: { ok: value => value >= -value, text: '不得为负' },
};
const isUnitRatio = (value: number): boolean => value * value <= value;

export type RegistryMode = 'cold' | 'patch';

/** 返回错误消息列表（不含错误码前缀）；空 = 通过。 */
export function validateAgainstRegistry(tree: unknown, mode: RegistryMode = 'cold'): string[] {
  const errors: string[] = [];
  if (!tree || typeof tree !== 'object' || Array.isArray(tree)) {
    errors.push('数值根须为对象');
    return errors;
  }
  const root = tree as Record<string, unknown>;

  if (mode === 'cold') {
    for (const { key, kind } of REQUIRED_TOP) {
      if (!(key in root)) { errors.push(`缺段：${key}`); continue; }
      if (!kindOk(root[key], kind)) errors.push(`段类型无效：${key} 须为 ${kind}`);
    }
    // 未知顶层键（拆文件/合并漂移）
    const allowed = new Set(REQUIRED_TOP.map(s => s.key));
    for (const key of Object.keys(root)) if (!allowed.has(key)) errors.push(`未知顶层段：${key}`);
  }

  for (const spec of FIELD_SPECS) {
    const value = atPath(tree, spec.path);
    if (value === undefined) {
      if (mode === 'cold' || spec.required) errors.push(`缺字段：${spec.path}`);
      continue;
    }
    if (!kindOk(value, spec.kind)) {
      errors.push(`字段类型无效：${spec.path} 须为 ${spec.kind}`);
      continue;
    }
    if (typeof value === 'number') {
      if (spec.min !== undefined && value < spec.min) errors.push(`字段范围无效：${spec.path} < ${spec.min}`);
      if (spec.max !== undefined && value > spec.max) errors.push(`字段范围无效：${spec.path} > ${spec.max}`);
      if (spec.sign && !SIGN_RULES[spec.sign].ok(value)) errors.push(`字段范围无效：${spec.path} ${SIGN_RULES[spec.sign].text}`);
    }
    if (spec.oneOf && typeof value === 'string' && !spec.oneOf.includes(value)) errors.push(`字段范围无效：${spec.path} 须为 ${spec.oneOf.join('/')} 之一：${value}`);
    if (spec.kind === 'array' && Array.isArray(value) && value.length === 0) errors.push(`字段范围无效：${spec.path} 不能为空数组`);
  }

  const cultivationMin = atPath(tree, 'story.actionTime.cultivation.minDays');
  const cultivationMax = atPath(tree, 'story.actionTime.cultivation.maxDays');
  if (typeof cultivationMin === 'number' && typeof cultivationMax === 'number' && cultivationMin > cultivationMax) errors.push('story.actionTime.cultivation.minDays 须不大于 maxDays');

  // 交叉：好感两端须覆盖档端
  const rangeMin = atPath(tree, 'affinity.range.min');
  const rangeMax = atPath(tree, 'affinity.range.max');
  const nemesis = atPath(tree, 'affinity.tiers.nemesis') as number[] | undefined;
  const sworn = atPath(tree, 'affinity.tiers.sworn') as number[] | undefined;
  if (typeof rangeMin === 'number' && typeof rangeMax === 'number') {
    if (!(rangeMin < rangeMax)) errors.push('affinity.range.min 须小于 max');
    if (Array.isArray(nemesis) && nemesis[0] !== rangeMin) errors.push('affinity.range.min 须等于 tiers.nemesis[0]');
    if (Array.isArray(sworn) && sworn[1] !== rangeMax) errors.push('affinity.range.max 须等于 tiers.sworn[1]');
  }

  const fatalEvents = atPath(tree, 'combat.sceneClose.fatalEventIds');
  if (Array.isArray(fatalEvents) && (fatalEvents.some(id => typeof id !== 'string' || !id.trim()) || new Set(fatalEvents).size !== fatalEvents.length)) errors.push('combat.sceneClose.fatalEventIds 须为不重复的非空事件 id');
  // 回合制点招（combat.turnMenu）：档位逐项形状；格数、补位招、场合招、三档难度之间的引用要对得上。
  type Row = Record<string, unknown>;
  const turnMenu = atPath(tree, 'combat.turnMenu') as Row | undefined;
  if (turnMenu && kindOk(turnMenu, 'object')) {
    const at = 'combat.turnMenu';
    const profiles = kindOk(turnMenu.profiles, 'object') ? turnMenu.profiles as Row : {};
    for (const [id, profile] of Object.entries(profiles)) {
      if (!kindOk(profile, 'object')) { errors.push(`字段类型无效：${at}.profiles.${id} 须为 object`); continue; }
      const { magnitude, difficultyShift, qiCostRatio, usesPerBattle, ...extra } = profile as Record<string, unknown>;
      for (const key of Object.keys(extra)) errors.push(`未知字段：${at}.profiles.${id}.${key}（只有 magnitude / difficultyShift / qiCostRatio / usesPerBattle）`);
      // 出力档认代码里的权威取值（MAGNITUDES，与点选单子同一份），不认数值表自己的键：表是可以被一并改掉的
      if (!(MAGNITUDES as readonly unknown[]).includes(magnitude)) errors.push(`字段范围无效：${at}.profiles.${id}.magnitude 须为出力档（${MAGNITUDES.join(' / ')}）`);
      if (!kindOk(difficultyShift, 'number')) errors.push(`字段类型无效：${at}.profiles.${id}.difficultyShift 须为 number`);
      if (!kindOk(qiCostRatio, 'number') || !isUnitRatio(qiCostRatio as number)) errors.push(`字段范围无效：${at}.profiles.${id}.qiCostRatio 须为零到一之间的比例`);
      if (!kindOk(usesPerBattle, 'int') || !SIGN_RULES.nonNegative.ok(usesPerBattle as number)) errors.push(`字段范围无效：${at}.profiles.${id}.usesPerBattle 须为整数且${SIGN_RULES.nonNegative.text}`);
    }
    if (!Object.keys(profiles).length) errors.push(`字段范围无效：${at}.profiles 不能为空`);
    const { fallbackMoves } = turnMenu, sceneSpecial = turnMenu.sceneSpecial as Row | undefined;
    const slots = kindOk(turnMenu.slots, 'int') ? turnMenu.slots as number : undefined, equipSlots = kindOk(turnMenu.equipSlots, 'int') ? turnMenu.equipSlots as number : undefined;
    if (slots !== undefined && equipSlots !== undefined && equipSlots > slots) errors.push(`字段范围无效：${at}.equipSlots 不得超过 slots`);
    const checkMove = (move: Row, where: string) => {
      if (typeof move.profile !== 'string' || !Object.hasOwn(profiles, move.profile)) errors.push(`字段范围无效：${where}.profile=${String(move.profile)} 不在 ${at}.profiles`);
      if (!TURN_MENU_TARGETS.includes(move.target as string)) errors.push(`字段范围无效：${where}.target 须为 ${TURN_MENU_TARGETS.join(' / ')} 之一`);
      if (!(MOVE_GOAL_TYPES as readonly unknown[]).includes(move.goalType)) errors.push(`字段范围无效：${where}.goalType 须为 ${MOVE_GOAL_TYPES.join(' / ')} 之一`);
      if ((move.goalType === 'push') === (move.target === 'self')) errors.push(`字段范围无效：${where}.target 推轨道须指向对手，支援或疗伤须指向自身`);
    };
    if (Array.isArray(fallbackMoves)) {
      (fallbackMoves as Row[]).forEach((move, i) => {
        const where = `${at}.fallbackMoves[${i}]`;
        if (!kindOk(move, 'object')) { errors.push(`字段类型无效：${where} 须为 object`); return; }
        if (typeof move.id !== 'string' || !move.id) errors.push(`字段类型无效：${where}.id 须为非空字符串`);
        else if ((fallbackMoves as Row[]).findIndex(row => row?.id === move.id) !== i) errors.push(`补位招重复：${where}.id=${move.id}`);
        if (typeof move.label !== 'string' || !move.label) errors.push(`字段类型无效：${where}.label 须为非空字符串`);
        checkMove(move, where);
      });
      if (slots !== undefined && fallbackMoves.length < slots) errors.push(`字段范围无效：${at}.fallbackMoves 至少要有 slots（${slots}）招，装备栏全空、没有功法招也没有场合招时才补得满`);
    }
    // 装备栏技能招、功法招：档位、对象、目标类别
    for (const key of ['equipMove', 'techniqueMove']) {
      const spec = turnMenu[key] as Row | undefined, where = `${at}.${key}`;
      if (!spec || !kindOk(spec, 'object')) continue;
      checkMove(spec, where);
      if (slots !== undefined && kindOk(spec.slot, 'int') && (spec.slot as number) > slots) errors.push(`字段范围无效：${where}.slot 不得超过 slots`);
    }
    // 敌方意图倾向：每个倾向有显示字样；两个缺省倾向须在表里
    const enemyIntent = turnMenu.enemyIntent as Row | undefined;
    if (enemyIntent && kindOk(enemyIntent, 'object') && kindOk(enemyIntent.tendencies, 'object')) {
      const tendencies = enemyIntent.tendencies as Row;
      for (const [id, def] of Object.entries(tendencies)) {
        if (!kindOk(def, 'object') || typeof (def as Row).label !== 'string' || !(def as Row).label) errors.push(`字段类型无效：${at}.enemyIntent.tendencies.${id}.label 须为非空字符串`);
      }
      for (const key of ['acting', 'idle']) {
        if (typeof enemyIntent[key] === 'string' && !Object.hasOwn(tendencies, enemyIntent[key] as string)) errors.push(`字段范围无效：${at}.enemyIntent.${key}=${String(enemyIntent[key])} 不在 ${at}.enemyIntent.tendencies`);
      }
    }
    // 动态战：非致死终态是不重复的非空字样；「不能死」名单对手的封顶终态须是其中之一
    const finalStates = atPath(tree, 'combat.turnMenu.dynamicBattle.finalStates') as Row | undefined;
    if (finalStates && kindOk(finalStates, 'object') && Array.isArray(finalStates.nonLethal)) {
      const nonLethal = finalStates.nonLethal as unknown[];
      if (nonLethal.some(label => typeof label !== 'string' || !label) || new Set(nonLethal).size !== nonLethal.length) errors.push(`${at}.dynamicBattle.finalStates.nonLethal 须为不重复的非空字样`);
      if (typeof finalStates.protected === 'string' && !nonLethal.includes(finalStates.protected)) errors.push(`字段范围无效：${at}.dynamicBattle.finalStates.protected=${finalStates.protected} 不在 nonLethal 里`);
    }
    if (sceneSpecial && kindOk(sceneSpecial, 'object')) {
      if (slots !== undefined && kindOk(sceneSpecial.slot, 'int') && (sceneSpecial.slot as number) > slots) errors.push(`字段范围无效：${at}.sceneSpecial.slot 不得超过 slots`);
      if (typeof sceneSpecial.profile === 'string' && !Object.hasOwn(profiles, sceneSpecial.profile)) errors.push(`字段范围无效：${at}.sceneSpecial.profile=${sceneSpecial.profile} 不在 ${at}.profiles`);
    }
    const tiers = atPath(tree, 'combat.turnMenu.randomEncounter.difficulty') as Record<string, Row> | undefined, presets = atPath(tree, 'difficulty.presets');
    if (tiers && kindOk(tiers, 'object') && kindOk(presets, 'object')) {
      const want = Object.keys(presets as object), got = Object.keys(tiers);
      if (got.length !== want.length || want.some(id => !Object.hasOwn(tiers, id))) errors.push(`${at}.randomEncounter.difficulty 的键须与 difficulty.presets 一致（${want.join(' / ')}）`);
      for (const [id, tier] of Object.entries(tiers)) {
        if (!kindOk(tier, 'object')) { errors.push(`字段类型无效：${at}.randomEncounter.difficulty.${id} 须为 object`); continue; }
        if (!kindOk(tier.chanceMul, 'number') || !SIGN_RULES.nonNegative.ok(tier.chanceMul as number)) errors.push(`字段范围无效：${at}.randomEncounter.difficulty.${id}.chanceMul ${SIGN_RULES.nonNegative.text}`);
        if (!kindOk(tier.levelShift, 'int')) errors.push(`字段类型无效：${at}.randomEncounter.difficulty.${id}.levelShift 须为 int`);
      }
    }
  }

  // 判档线与失败是否结束游戏（G4）已搬进各线包 nation-lines.json 的 judged／failEndsGame，形状与「failEndsGame 只写在判档线上」由编译器校验；下文 minClosedLines 上限读判档线条数
  const judged = JUDGED_LINE_IDS;

  // 交叉：整线解锁（太泉解锁设计稿 2026-10-27 §2）。键须为国家线（另可有 note）；每线只许 LINE_UNLOCK_KEYS；
  // minRealmLevel ≤ levels.max、minClosedLines ≤ 判档线条数（否则门永远打不开）、countTiers ⊆ lineOutcome.tiers 不重复；
  // requireDeadlinesCleared 空数组合法（＝不读期限），故不进 FIELD_SPECS（array 一律禁空），在这里校验；期限 id 与规则表的交叉核对不在这里
  const lineUnlock = atPath(tree, 'story.lineUnlock');
  if (lineUnlock !== undefined && !kindOk(lineUnlock, 'object')) errors.push('字段类型无效：story.lineUnlock 须为 object');
  else if (lineUnlock !== undefined) {
    const levelMax = atPath(tree, 'levels.max');
    const tiers = atPath(tree, 'story.lineOutcome.tiers');
    const specified = new Set(FIELD_SPECS.map(s => s.path));
    for (const [lineId, conf] of Object.entries(lineUnlock as Record<string, unknown>)) {
      const at = `story.lineUnlock.${lineId}`;
      if (lineId === 'note') { if (typeof conf !== 'string') errors.push(`字段类型无效：${at} 须为 string`); continue; }
      if (!NATION_LINE_IDS.includes(lineId)) { errors.push(`未知国家线：${at}`); continue; }
      if (!kindOk(conf, 'object')) { errors.push(`字段类型无效：${at} 须为 object`); continue; }
      const table = conf as Record<string, unknown>;
      for (const key of Object.keys(table)) if (!LINE_UNLOCK_KEYS.includes(key)) errors.push(`未知字段：${at}.${key}（只有 ${LINE_UNLOCK_KEYS.join(' / ')}）`);
      if ('note' in table && typeof table.note !== 'string') errors.push(`字段类型无效：${at}.note 须为 string`);
      // 已在 FIELD_SPECS 的（taiquan）不重复报形状；其余线在这里补形状
      for (const [key, kind] of [['minRealmLevel', 'int'], ['minClosedLines', 'int'], ['countTiers', 'array']] as const) {
        if (specified.has(`${at}.${key}`)) continue;
        const value = table[key];
        if (value === undefined) errors.push(`缺字段：${at}.${key}`);
        else if (!kindOk(value, kind)) errors.push(`字段类型无效：${at}.${key} 须为 ${kind}`);
        else if (kind === 'int' && (value as number) < 0) errors.push(`字段范围无效：${at}.${key} < 0`);
        else if (kind === 'array' && (value as unknown[]).length === 0) errors.push(`字段范围无效：${at}.${key} 不能为空数组`);
      }
      const { minRealmLevel, minClosedLines, countTiers, requireDeadlinesCleared } = table;
      if (kindOk(minRealmLevel, 'int') && typeof levelMax === 'number' && (minRealmLevel as number) > levelMax) errors.push(`字段范围无效：${at}.minRealmLevel > levels.max（${levelMax}）`);
      if (kindOk(minClosedLines, 'int') && (minClosedLines as number) > judged.length) errors.push(`字段范围无效：${at}.minClosedLines > story.lineOutcome.judgedLines 条数（${judged.length}），门永远打不开`);
      if (Array.isArray(countTiers)) countTiers.forEach((tier, i) => {
        if (!Array.isArray(tiers) || !tiers.includes(tier)) errors.push(`字段范围无效：${at}.countTiers[${i}]=${String(tier)} 不在 story.lineOutcome.tiers`);
        else if (countTiers.indexOf(tier) !== i) errors.push(`档位重复：${at}.countTiers[${i}]=${String(tier)}`);
      });
      if (requireDeadlinesCleared === undefined) errors.push(`缺字段：${at}.requireDeadlinesCleared`);
      else if (!Array.isArray(requireDeadlinesCleared)) errors.push(`字段类型无效：${at}.requireDeadlinesCleared 须为 array`);
      else requireDeadlinesCleared.forEach((id, i) => {
        if (typeof id !== 'string' || !id) errors.push(`字段类型无效：${at}.requireDeadlinesCleared[${i}] 须为非空字符串`);
        else if (requireDeadlinesCleared.indexOf(id) !== i) errors.push(`期限重复：${at}.requireDeadlinesCleared[${i}]=${id}`);
      });
      // PR-04：deadlineEvidenceEventIds 可选；{ 期限 id: 事件 id 数组 }，事件 id 非空不重复；期限 id 不在 requireDeadlinesCleared 里时该项不起作用（requireDeadlinesCleared=[] 仍＝不读期限）
      const evidence = table.deadlineEvidenceEventIds;
      if (evidence !== undefined) {
        if (!kindOk(evidence, 'object')) errors.push(`字段类型无效：${at}.deadlineEvidenceEventIds 须为 object`);
        else for (const [deadlineId, list] of Object.entries(evidence as Record<string, unknown>)) {
          const where = `${at}.deadlineEvidenceEventIds.${deadlineId}`;
          if (!Array.isArray(list)) { errors.push(`字段类型无效：${where} 须为 array`); continue; }
          list.forEach((e, i) => {
            if (typeof e !== 'string' || !e) errors.push(`字段类型无效：${where}[${i}] 须为非空字符串`);
            else if (list.indexOf(e) !== i) errors.push(`事件重复：${where}[${i}]=${e}`);
          });
        }
      }
    }
  }

  // 交叉：当前线卡（右栏线入口复用分析 2026-10-27 §5.1）。定性词须为非空字符串（地区→线映射已移到各线包 nationLines，内容包编译期校验，秦线 PR C）
  // 包声明的 compass.<id> 阈值引用数值权威路径时（阶段 2a，秦入口 story.lineCompass.qinEntry.minClosedLines）：不得超过计入线数（计入线由各线包 countsTowardClosedLines 派生，同 NATION_LINE_IDS）
  for (const condition of COMPASS_CONDITIONS) {
    if (condition.kind !== 'closedLinesAtLeast' || typeof condition.min !== 'string') continue;
    const threshold = atPath(tree, condition.min);
    if (typeof threshold === 'number' && threshold > CLOSURE_TALLY_LINE_IDS.length) errors.push(`${condition.min} 不得超过计入线数`);
  }
  const bannedWords = atPath(tree, 'story.lineCompass.hint.bannedWords');
  if (Array.isArray(bannedWords)) bannedWords.forEach((word, i) => {
    if (typeof word !== 'string' || !word.trim()) errors.push(`字段类型无效：story.lineCompass.hint.bannedWords[${i}] 须为非空字符串`);
  });

  // 形状：进度期限每项 { due:int≥1, urgentAt:int, 0≤urgentAt<due }（键集合与规则表的交叉核对在 validatePlayerLedgerRules）
  const deadlineLimits = atPath(tree, 'story.progressDeadline.limits');
  if (kindOk(deadlineLimits, 'object')) {
    for (const [id, limit] of Object.entries(deadlineLimits as Record<string, unknown>)) {
      const at = `story.progressDeadline.limits.${id}`;
      if (!kindOk(limit, 'object')) { errors.push(`字段类型无效：${at} 须为 object`); continue; }
      const { due, urgentAt, ...extra } = limit as Record<string, unknown>;
      for (const key of Object.keys(extra)) errors.push(`未知字段：${at}.${key}（只有 due / urgentAt）`);
      if (!kindOk(due, 'int')) errors.push(`字段类型无效：${at}.due 须为 int`);
      else if ((due as number) < 1) errors.push(`字段范围无效：${at}.due < 1`);
      if (!kindOk(urgentAt, 'int')) errors.push(`字段类型无效：${at}.urgentAt 须为 int`);
      else if ((urgentAt as number) < 0) errors.push(`字段范围无效：${at}.urgentAt < 0`);
      else if (kindOk(due, 'int') && (urgentAt as number) >= (due as number)) errors.push(`字段范围无效：${at}.urgentAt 须小于 due`);
    }
  }

  return errors;
}

/** 合并三分包：键不得重叠。 */
export function mergeNumberPacks(...packs: Record<string, unknown>[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pack of packs) {
    if (!pack || typeof pack !== 'object' || Array.isArray(pack)) throw new Error('数值分包须为对象');
    for (const [key, value] of Object.entries(pack)) {
      if (key in out) throw new Error(`数值分包键重叠：${key}`);
      out[key] = value;
    }
  }
  return out;
}
