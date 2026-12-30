/**
 * 国家线收束档（身份账设计稿 2026-10-25 §3.2 / §3.3）：写进 flags 扁平键 line.<lineId>.outcome，不另加存档字段。
 * 档位集合（resolved/unresolved；「没去」＝无收束记录，不是档位）与是否只写一次只读数值配置 story.lineOutcome.{tiers,writeOnce}；判档线集合与失败是否结束游戏读各线包 nation-lines.json 的 judged／failEndsGame（G4）；写入只由规则表驱动，按完成顺序幂等同步。
 * 「这条线收束了没有」只有一个读取点 lineClosed（总策划定，真机 1f9f24127b4e 报告③）：当前线卡、compass.anyLineClosed、太泉解锁都读它。
 */
import { isReservedResultFlag } from '../contentPacks/publicResults';
import { PublicResultError, syncPublicResults } from './publicResults';
import { evaluateLedgerCondition } from './ledgerConditions';
import type { ScenarioCondition } from './schema';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { orderedDoneEventIds, playerLedgerRules, type PlayerLedgerRules } from './playerLedgerRules';
import { logError } from '../diagnostics/log';
import { debugEnabled, debugLog } from '../diagnostics/debugLog';
import { CONTENT_PACKS, CLOSURE_TALLY_LINE_IDS, FAILURE_CLOSURE_EVENTS, JUDGED_LINE_IDS, FAIL_ENDS_GAME, LINE_OUTCOME_JUDGEMENTS } from '../contentPacks';
import type { LineOutcomeJudgement } from '../contentPacks';

export const lineOutcomeTiers = (): readonly string[] => GAME_NUMBERS.story.lineOutcome.tiers;

/** 判档线集合（各线包 nation-lines.json judged: true，按 order；G4 自 numbers 的 story.lineOutcome.judgedLines 搬来；用户 2026-10-26 定太泉不判档）。 */
export const judgedLineIds = (): readonly string[] => JUDGED_LINE_IDS;

/** 该判档线失败是否当场结束游戏（各线包 nation-lines.json failEndsGame，编译器保证只写在、且必写在判档线上）；只有配置为 true 才结束，非判档线（如太泉）与未知 id 一律 false。本函数只读配置，不接游戏结束流程。 */
export const lineFailEndsGame = (lineId: string): boolean =>
  Object.prototype.hasOwnProperty.call(FAIL_ENDS_GAME, lineId) && FAIL_ENDS_GAME[lineId] === true;

/** 国家线 flags 命名空间：收束档只有规则表这一个写入口（模型 set、任务线 setState 都不得写），切关时整段继承。 */
export const LINE_FLAG_PREFIX = 'line.';

export const lineOutcomeKey = (lineId: string): string => `${LINE_FLAG_PREFIX}${lineId}.outcome`;

/** 扁平键优先，嵌套兜底。 */
export function readLineOutcome(flags: Record<string, unknown> | undefined, lineId: string): string | undefined {
  if (!flags) return undefined;
  const key = lineOutcomeKey(lineId);
  if (Object.prototype.hasOwnProperty.call(flags, key)) return flags[key] as string | undefined;
  let node: unknown = flags;
  for (const part of key.split('.')) {
    if (!node || typeof node !== 'object') return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  return typeof node === 'string' ? node : undefined;
}

/** 线的下一步表里的收束条件（line-compass.json closedWhen）：只许 done.*，可含 anyOf 组（validator 拦）。结构同 lineCompass.ts 的 LineCompassCondition，这里不反向依赖它。 */
type ClosedWhenCondition = { path?: string; operator?: string; value?: unknown; anyOf?: ClosedWhenCondition[] };
type ClosureLine = { lineId?: string; closedWhen?: ClosedWhenCondition[] };

export interface LineClosedOptions {
  /** 计入的收束档（太泉解锁读 story.lineUnlock.<id>.countTiers）；缺省取全部档位 */
  tiers?: readonly string[];
  /** 线的下一步表（右栏卡传它求值的表，测试夹具可替换）；缺省读内容包 line-compass.json */
  lines?: readonly ClosureLine[];
}

const packLines = (): readonly ClosureLine[] => ((CONTENT_PACKS as { lineCompass?: { lines?: ClosureLine[] } }).lineCompass?.lines) ?? [];

/** done.<eventId> eq/neq 按编年史（orderedDoneEventIds）判；别的路径一律不成立。 */
function closedWhenHolds(conds: readonly ClosedWhenCondition[], done: ReadonlySet<string>): boolean {
  const one = (c: ClosedWhenCondition): boolean => {
    if (Array.isArray(c?.anyOf)) return c.anyOf.some(one);
    if (typeof c?.path !== 'string' || !c.path.startsWith('done.')) return false;
    const actual = done.has(c.path.slice('done.'.length));
    return c.operator === 'eq' ? actual === c.value : c.operator === 'neq' ? actual !== c.value : false;
  };
  return conds.every(one);
}

const lastFallback = new Map<string, boolean>();

/**
 * 国家线是否已收束——唯一读取点（总策划定）。纯读，不写 flags。
 * ① line.<id>.outcome 已写（档位在 story.lineOutcome.tiers 里）：档位在 opts.tiers 里即收束，resolved、unresolved 都算；
 * ② 没写、规则表 lineOutcomes 里有这条线的无条件规则：未收束（等规则写档）；
 * ③ 规则表里没有本线规则或只有条件规则（旧档可能缺条件记录）：退回读线的下一步表里配好的收束事件 closedWhen，按编年史判，记 identity 调试日志（结果变了才记）。
 * 「没去」「半路走掉」＝没有收束记录、也没走到收束事件，都不算（用户 2026-10-27 01:12 定）。不编各线胜负规则，规则表留给剧情侧填。
 * 太泉不计入由调用方的线集合决定（judgedLines、计入线 CLOSURE_TALLY_LINE_IDS 都不含 taiquan）。
 */
export function lineClosed(lineId: string, runtime: unknown, opts: LineClosedOptions = {}): boolean {
  const flags = (runtime as { flags?: Record<string, unknown> } | undefined)?.flags;
  const outcome = readLineOutcome(flags && typeof flags === 'object' ? flags : undefined, lineId);
  if (outcome !== undefined && lineOutcomeTiers().includes(outcome)) return (opts.tiers ?? lineOutcomeTiers()).includes(outcome);
  // 正式失败终点由各线包 nation-lines.json 的 failureClosureEvents 登记；空表不猜失败。与正常 closedWhen 并行，不关闭旧档回退。
  const failures = FAILURE_CLOSURE_EVENTS;
  const done = new Set(orderedDoneEventIds(runtime));
  if (failures[lineId]?.some(eventId => done.has(eventId))) return (opts.tiers ?? lineOutcomeTiers()).includes('unresolved');
  if (playerLedgerRules().lineOutcomes.some(rule => rule.lineId === lineId && !rule.when?.length)) return false;
  const closedWhen = (opts.lines ?? packLines()).find(line => line.lineId === lineId)?.closedWhen;
  const closed = !!closedWhen?.length && closedWhenHolds(closedWhen, done);
  if (debugEnabled('identity') && lastFallback.get(lineId) !== closed) {
    lastFallback.set(lineId, closed);
    debugLog('identity', `[收束] ${lineId}：规则表 lineOutcomes 没有本线无条件规则，退回读线的下一步表收束事件（closedWhen，按编年史）→ ${closed ? '已收束' : '未收束'}`, () => ({ lineId, closedWhen }));
  }
  return closed;
}

/** 已收束的计入线条数（各线包 countsTowardClosedLines 为 true 的线，按 order）；同线多终点、重复完成记录均只计一次。 */
export function nationClosedLineCount(runtime: unknown): number {
  return [...new Set(CLOSURE_TALLY_LINE_IDS)].filter(lineId => lineClosed(lineId, runtime)).length;
}

/** 已收束的判档线（太泉解锁设计稿 2026-10-27 §3）：按 judgedLineIds() 的顺序逐条读 lineClosed；tiers 缺省取全部档位。非判档线（太泉）不在其中。纯读，不写 flags。 */
export function closedLineIds(runtime: unknown, tiers: readonly string[] = lineOutcomeTiers()): string[] {
  return judgedLineIds().filter(lineId => lineClosed(lineId, runtime, { tiers }));
}

/** 写一条收束档；返回是否有改动。非判档线（不在 judgedLines，如太泉）与不在 tiers 里的档位拒写；writeOnce 时已收束的线不覆盖（同值静默跳过）；拒写记 LCQ-SAV-024。 */
export function writeLineOutcome(flags: Record<string, unknown>, lineId: string, outcome: string, eventId?: string): boolean {
  const from = eventId ? `（事件 ${eventId}）` : '';
  if (!judgedLineIds().includes(lineId)) {
    logError('LCQ-SAV-024', `${lineId} 不在 story.lineOutcome.judgedLines（非判档线），拒写收束档 ${String(outcome)}${from}`, { detail: { reason: 'notJudged', lineId, outcome, eventId } });
    return false;
  }
  if (!lineOutcomeTiers().includes(outcome)) {
    logError('LCQ-SAV-024', `${lineId} 收束档 ${String(outcome)} 不在 story.lineOutcome.tiers，拒写${from}`, { detail: { reason: 'tier', lineId, outcome, eventId } });
    return false;
  }
  const prior = readLineOutcome(flags, lineId);
  if (prior === outcome) return false;
  if (prior !== undefined && GAME_NUMBERS.story.lineOutcome.writeOnce) {
    logError('LCQ-SAV-024', `${lineId} 已收束为 ${prior}，writeOnce 不覆盖为 ${outcome}${from}`, { detail: { reason: 'writeOnce', lineId, outcome, prior, eventId } });
    return false;
  }
  flags[lineOutcomeKey(lineId)] = outcome;
  return true;
}

export interface SyncLineOutcomesOptions {
  /** 旧档回填。flags 只存档位字串，不落 backfilled 标记；保留参数与身份同步对齐 */
  backfilled?: boolean;
  /** 测试夹具可替换规则表；缺省读 mod-kit/player-ledger-rules.json */
  rules?: PlayerLedgerRules;
  /** 持物等账本条件需要的存档；不传时沿用账本求值的缺省行为 */
  save?: unknown;
  /** 测试夹具可替换综合判定表；缺省读各线包 nation-lines.json 的 outcomeJudgement */
  judgements?: Readonly<Record<string, LineOutcomeJudgement>>;
}

/** 与事件变体相同：账本条件交现有求值器，flags 路径兼容嵌套及扁平场景旗标，仅 eq/neq。 */
function outcomeConditionHolds(condition: ScenarioCondition, runtime: unknown, save?: unknown): boolean {
  const ledger = evaluateLedgerCondition(condition, runtime, save);
  if (ledger !== undefined) return ledger;
  if (!condition.path.startsWith('flags.')) return false;
  const flags = (runtime as { flags?: Record<string, unknown> }).flags ?? {};
  const key = condition.path.slice('flags.'.length);
  if (isReservedResultFlag(key)) {
    const value = flags[key];
    if (typeof value !== 'boolean') throw new PublicResultError(key, '缺少公开结果');
    return condition.operator === 'eq' ? value === condition.value : condition.operator === 'neq' && value !== condition.value;
  }
  let actual: unknown = flags;
  for (const part of key.split('.')) {
    actual = actual && typeof actual === 'object' && !Array.isArray(actual)
      ? (actual as Record<string, unknown>)[part] : undefined;
  }
  if (actual === undefined) actual = flags[key];
  return condition.operator === 'eq' ? actual === condition.value
    : condition.operator === 'neq' ? actual !== condition.value : false;
}

export interface JudgementGroupScore { id: string; label: string; score: number; passScore: number; passed: boolean; items: Array<{ id: string; label: string; weight: number; met: boolean }> }
/**
 * 综合判定算分（纯读）：分项的 when 全成立才得它的 weight；每组得分都够 passScore 才是 resolved。
 * 条件求值同规则表的 when（账本条件＋flags.* 的 eq/neq）；这里拿不到存档本体，item.*.held／attr.*／favor.*／unlock.* 读不到，别用。
 */
export function judgeLineOutcome(judgement: LineOutcomeJudgement, runtime: unknown, save?: unknown): { outcome: 'resolved' | 'unresolved'; groups: JudgementGroupScore[] } {
  const groups = judgement.groups.map(group => {
    const items = group.items.map(item => ({ id: item.id, label: item.label, weight: item.weight,
      met: item.when.every(condition => outcomeConditionHolds(condition as ScenarioCondition, runtime, save)) }));
    const score = items.reduce((sum, item) => sum + (item.met ? item.weight : 0), 0);
    return { id: group.id, label: group.label, score, passScore: group.passScore, passed: score >= group.passScore, items };
  });
  return { outcome: groups.every(group => group.passed) ? 'resolved' : 'unresolved', groups };
}

/**
 * 把还没判出成败的判档线一律写成 tier；已有结果的不动，非判档线不写。返回改动条数。世界事件 settlesOpenLinesAs 用（R-019）。
 * 「还没判出成败」：声明了综合判定（outcomeJudgement）的线看有没有档位——它的 closedWhen 只管计数，过了收束点但判定拍还没到也算没判；
 * 其余的线沿用 lineClosed（没有档位时退回 closedWhen）。
 */
export function settleOpenLines(runtime: unknown, tier: string, eventId?: string, judgements: Readonly<Record<string, LineOutcomeJudgement>> = LINE_OUTCOME_JUDGEMENTS): number {
  const rt = runtime as { flags?: Record<string, unknown> };
  syncPublicResults(runtime);
  let changed = 0;
  for (const lineId of judgedLineIds()) {
    const settled = Object.prototype.hasOwnProperty.call(judgements, lineId) ? readLineOutcome(rt.flags, lineId) !== undefined : lineClosed(lineId, runtime);
    if (settled) continue;
    rt.flags ||= {};
    if (writeLineOutcome(rt.flags, lineId, tier, eventId)) changed += 1;
  }
  return changed;
}

/** 末拍完成后在本关宣示。只读已落账档位，廷议和预览不另算胜负。 */
export function lineOutcomeEpilogues(rt?: { completedEventIds?: string[]; flags?: Record<string, unknown> }): string[] {
  return Object.entries(LINE_OUTCOME_JUDGEMENTS).flatMap(([lineId, judgement]) => {
    if (!rt?.completedEventIds?.includes(judgement.eventId)) return [];
    const tier = readLineOutcome(rt.flags, lineId);
    const text = tier && CONTENT_PACKS.texts[`${lineId}.outcome.${tier}`];
    return text ? [text] : [];
  });
}

interface JudgementRuntime {
  flags?: Record<string, unknown>;
  events?: Array<{ id: string }>;
}

function commitJudgement(rt: JudgementRuntime, lineId: string, judgement: LineOutcomeJudgement, save?: unknown): boolean {
  if (readLineOutcome(rt.flags, lineId) !== undefined) return false;
  const { eventId } = judgement;
  // 旧终关的 _15 动作可能已提交、读档后才入账。仅旧事件表整段没有三拍时按旧档处理。
  // 新版有三拍但缺结果仍交公开结果机制报错，不能把漏账算作辞让。
  const events = rt.events;
  if (lineId === 'tang' && events?.some(e => e.id === eventId)
    && !CONTENT_PACKS.publicResults?.some(d => d.lineId === lineId && events.some(e => e.id === d.eventId))) {
    return writeLineOutcome(rt.flags ||= {}, lineId, 'unresolved', eventId);
  }
  const judged = judgeLineOutcome(judgement, rt, save);
  const written = writeLineOutcome(rt.flags ||= {}, lineId, judged.outcome, eventId);
  if (written && debugEnabled('identity')) debugLog('identity', `[收束] ${lineId} 综合判定 → ${judged.outcome}`, () => ({ lineId, eventId, groups: judged.groups }));
  return written;
}

/** 点开祭时先核公开结果，只补当前关已经完成的判定拍，不重放其他关的判档和收束规则。 */
export function syncStageJudgements(rt: JudgementRuntime): void {
  syncPublicResults(rt);
  const done = orderedDoneEventIds(rt);
  for (const [lineId, judgement] of Object.entries(LINE_OUTCOME_JUDGEMENTS)) {
    if (rt.events?.some(e => e.id === judgement.eventId) && done.includes(judgement.eventId)) {
      commitJudgement(rt, lineId, judgement);
    }
  }
}

/** 按完成顺序扫规则表写 runtime.flags['line.<lineId>.outcome']；返回改动条数。 */
export function syncLineOutcomes(runtime: unknown, opts: SyncLineOutcomesOptions = {}): number {
  syncPublicResults(runtime);
  const rules = opts.rules ?? playerLedgerRules();
  // 世界事件声明 settlesOpenLinesAs（R-019，大祭）：开始当下由 worldEvents.ts 的 startWorldEvent 结算；这里按编年史补写本改动之前就已开祭的旧档。
  const settles = new Map<string, string>();
  for (const def of ((CONTENT_PACKS as { worldEvents?: Array<{ eventId: string; settlesOpenLinesAs?: string }> }).worldEvents) ?? []) {
    if (def.settlesOpenLinesAs) settles.set(def.eventId, def.settlesOpenLinesAs);
  }
  const judgementsByEvent = new Map<string, Array<[string, LineOutcomeJudgement]>>();
  for (const [lineId, judgement] of Object.entries(opts.judgements ?? LINE_OUTCOME_JUDGEMENTS)) {
    judgementsByEvent.set(judgement.eventId, [...(judgementsByEvent.get(judgement.eventId) || []), [lineId, judgement]]);
  }
  if (!rules.lineOutcomes.length && !settles.size && !judgementsByEvent.size) return 0;
  const rt = runtime as JudgementRuntime;
  const byEvent = new Map<string, PlayerLedgerRules['lineOutcomes']>();
  for (const rule of rules.lineOutcomes) byEvent.set(rule.eventId, [...(byEvent.get(rule.eventId) || []), rule]);
  let changed = 0;
  // 世界事件的 eventId 不在已知事件表里：不另外认的话，编年史里的开祭条目会被滤掉、只能从本关 completedEventIds 补在末尾，开祭与判定拍的先后就丢了（跨关后甚至读不到）。
  for (const eventId of orderedDoneEventIds(runtime, new Set(settles.keys()))) {
    for (const rule of byEvent.get(eventId) || []) {
      if (rule.when && !rule.when.every(condition => outcomeConditionHolds(condition, runtime, opts.save))) continue;
      rt.flags ||= {};
      if (writeLineOutcome(rt.flags, rule.lineId, rule.outcome, eventId)) changed += 1;
    }
    // 综合判定（nation-lines.json outcomeJudgement）：判定拍完成时算分写档；writeOnce 下已写过的不再动。
    for (const [lineId, judgement] of judgementsByEvent.get(eventId) || []) {
      if (commitJudgement(rt, lineId, judgement, opts.save)) changed += 1;
    }
    // 旧档补写：开祭当下已由 startWorldEvent 结算过的档，这里各线都已收束，不再改。
    // 按完成顺序走到开祭这一条时，排在它后面的判定拍还没轮到，带综合判定的线此刻没有档位 → 记成 tier；之后轮到判定拍时已有档位，不再改（开祭在先的旧档不会被补成 resolved）。
    const tier = settles.get(eventId);
    if (tier !== undefined) changed += settleOpenLines(runtime, tier, eventId, opts.judgements);
  }
  return changed;
}
