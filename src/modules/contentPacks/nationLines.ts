/**
 * 国家线注册与地区映射（秦线 PR C）：各线包 manifest.nationLines 编译出的 catalog.nationLines（编译器已按 order 排好、查过重）。
 * 只 import 生成的 catalog.json，不 import 任何 TS 模块：contentPacks/index.ts 转导出，numbersRegistry.ts 再转导出 NATION_LINE_IDS，不会成环。
 */
import raw from './generated/catalog.json';

export interface NationLine {
  lineId: string; order: number; regions: string[];
  /** 是否计入收束计数（compass.anyLineClosed、秦入口计数等；阶段 2a 自 numbers 的 story.lineCompass.anyLineClosed.lineIds 搬来），必填 */
  countsTowardClosedLines: boolean;
  /** 失败收束事件（任一已完成即判本线 unresolved 收束；阶段 2a 自 numbers 的 story.lineOutcome.failureClosureEvents 搬来），只许计入线写，缺省为空 */
  failureClosureEvents?: string[];
  /** 是否判收束档（G4 自 numbers 的 story.lineOutcome.judgedLines 搬来），缺省为不判档（太泉不写） */
  judged?: boolean;
  /** 该判档线失败（unresolved）是否当场结束游戏（G4 自 numbers 的 story.lineOutcome.failEndsGame 搬来）；只许、且必须写在 judged: true 的线上 */
  failEndsGame?: boolean;
  /** 综合判定（2026-12-29）：eventId 完成时按分项算分写收束档，每组得分都够 passScore 才是 resolved，否则 unresolved；只许写在 judged: true 的线上。写档在 lineOutcomes.ts */
  outcomeJudgement?: LineOutcomeJudgement;
}
export interface LineOutcomeJudgementItem { id: string; label: string; weight: number; when: Array<{ path: string; operator: string; value?: unknown }> }
export interface LineOutcomeJudgementGroup { id: string; label: string; passScore: number; items: LineOutcomeJudgementItem[] }
export interface LineOutcomeJudgement { note?: string; eventId: string; groups: LineOutcomeJudgementGroup[] }

/** 参数化派生条件 compass.<id>（阶段 2a，各包 manifest.compassConditions）：已收束的计入线数 ≥ min；min 是整数或数值权威路径（运行时现读，热改有效）；
 * unlessLineClosedByWorldEvent：该线已被世界事件关闭时恒为 false（先判这一条、后计数）。 */
export interface ClosedLinesCompassCondition { id: string; kind: 'closedLinesAtLeast'; min: number | string; unlessLineClosedByWorldEvent?: string }
/** sinceEventId 已完成，且它之后编年史里的事件都在它那一关或 lineIds 的线里（别的线、不属任何国家线的关都算去了别处）（汉线「下首阳山」卡片：出阵后还没去别处，总策划 2026-11-27 04:58 代定）。 */
export interface NoOtherLineEventsCompassCondition { id: string; kind: 'noOtherLineEventsSince'; sinceEventId: string; lineIds: string[] }
export type CompassCondition = ClosedLinesCompassCondition | NoOtherLineEventsCompassCondition;

/** 按 order 排好的国家线（右栏「别处」的显示顺序同此）。 */
export const NATION_LINES: readonly NationLine[] = (raw as unknown as { nationLines: NationLine[] }).nationLines;

/** 国家线 id，顺序同 NATION_LINES。 */
export const PACK_NATION_LINE_IDS: readonly string[] = NATION_LINES.map(line => line.lineId);

/** 地区名（mod-kit/entity-ledger/overrides.json stageRegions 的值）→ 国家线 id；塞外等不登记的地区没有键。 */
export const NATION_LINE_OF_REGION: Readonly<Record<string, string>> = Object.fromEntries(NATION_LINES.flatMap(line => line.regions.map(region => [region, line.lineId])));

/** 计入收束计数的国家线 id，顺序同 NATION_LINES（按 order）。 */
export const CLOSURE_TALLY_LINE_IDS: readonly string[] = NATION_LINES.filter(line => line.countsTowardClosedLines).map(line => line.lineId);

/** 计入线 → 失败收束事件（没写为空表）；非计入线没有键。 */
export const FAILURE_CLOSURE_EVENTS: Readonly<Record<string, readonly string[]>> = Object.fromEntries(NATION_LINES.filter(line => line.countsTowardClosedLines).map(line => [line.lineId, line.failureClosureEvents ?? []]));

/** 判档线 id（judged: true），顺序同 NATION_LINES（按 order）。 */
export const JUDGED_LINE_IDS: readonly string[] = NATION_LINES.filter(line => line.judged === true).map(line => line.lineId);

/** 判档线 → 失败是否结束游戏（编译器保证判档线都写了布尔）；非判档线没有键。 */
export const FAIL_ENDS_GAME: Readonly<Record<string, boolean>> = Object.fromEntries(NATION_LINES.filter(line => line.judged === true).map(line => [line.lineId, line.failEndsGame === true]));

/** 包声明的参数化派生条件（编译器已查过 id 唯一、不是保留 id anyLineClosed）。 */
export const COMPASS_CONDITIONS: readonly CompassCondition[] = (raw as unknown as { compassConditions: CompassCondition[] }).compassConditions;

/** 各线的综合判定声明（nation-lines.json outcomeJudgement），键＝lineId；没声明的线不在其中。 */
export const LINE_OUTCOME_JUDGEMENTS: Readonly<Record<string, LineOutcomeJudgement>> = Object.fromEntries(NATION_LINES.filter(line => line.outcomeJudgement).map(line => [line.lineId, line.outcomeJudgement as LineOutcomeJudgement]));
