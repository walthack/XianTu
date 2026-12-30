/**
 * AI 好感判定的换算与统一结算（人物关系方案 PR-B，2026-12-27 用户批准落地）。
 *
 * 一拍里会动好感的三路，按优先级只结一次（同一本账：runtime.freeAction.affinityTurn ＋ 待取走的 pendingLineAffinityGrants）：
 *   1. 作者确定性事件——人物线拍、拍后果 affinityGrant、共历加分、自由行动票的查表结果（都由各自原有的代码写）；
 *   2. 裁判档位——行动识别请求报的 impacts，本文件换算并结算；
 *   3. 模型 add——只在裁判没覆盖的拍保留。
 *
 * 不先写先占：裁判档位在识别阶段只收集（noteJudgeBeat，记在 runtime.affinityJudge.beat，随存档走），
 * 到模型指令校验链（modelCommandPipeline，作者事件本拍的结算已写完、模型指令还没执行）才结算（settleJudgedAffinity）：
 * 作者这一拍已经动过、或者这一拍完成的事件还有共历加分等着发的人，裁判档位让位；之后模型 add 再过同一本账（screenModelAffinityAdds／commitModelAffinityAdds）。
 * 需要掷骰或确认的行动，识别那一回合不发叙事请求，收集到的档位留在存档里，确认后的那一回合才走到校验链结算。
 *
 * 行动 ID（同一行动一个号，贯穿候选、判定卡、确认、模型 add 与重放）：界面每记一次行动（noteJudgeBeat）发一个新号，随存档走；
 * 同一句话、同一回合号上的两次行动也是两个号。记录要「生效」（armJudgeBeat：主发送流程确实要发叙事请求了）才可结算：
 * 出了判定卡的行动绑着卡号（holdJudgeBeat），卡还没确认、被撤回或换做法（releaseJudgeBeat）就不生效；只提示点卡片的发送不记行动。
 * 不经主发送流程的入口（宗门面板、开局生成）是旁路行动：发起请求时登记、拿到行动号（beginBypassAction），处理回包和重试时按原号认领（resumeBypassAction）。
 * 校验链每一趟只认一个行动：存档上挂着旁路标记的这一趟归旁路——认领成功的只认那个旁路行动；认领失败（错号、过期）或发起后还没认领的，
 * 这一趟按没有行动号处理，**不退回去消费主行动**；没有旁路标记的才认已生效的主行动。两边的候选和回执各记各的。
 * 没有行动号的回包（没登记、号不在账上、主行动待确认或已撤回）一律不收模型 add，也不结裁判档位——不退回按回合号记账。
 * 同一行动号下每人只结一次（回执键带行动号）：读档、展示历史变长之后再放同一份回包也不重结；主行动的回包处理过一次就收口（done），之后没有行动号的回包借不到它。
 *
 * 按实际发生的事结算，对账只在最终结算这一处做（路由只把事实带过来，不提前取舍）：
 * - 这句话里的自由行动票逐张留着（tickets）：做的什么、对谁、用什么、原话证据，以及执行结果——票被拒、被同一对象的另一张票挤掉、
 *   只签了别的票的判定卡而没执行、闸门不过，都逐张记成没成事（unmet）；掷骰没成记在行动上（failed）。不同的票不因为原话证据共用了几个字就并成一件事。
 * - 正向档位的依据落在没成事的票上，是在拿没发生的事领分，不结：对他本人的票没成事、依据落在那张票上的不结；
 *   别人的票成了事的和没成事的分开对账：依据里每个实字归盖住它的票里证据摘得最窄的那张，有实字归了没成事的票就不结——
 *   成了事的票摘得再宽，也不能替被它盖住的另一张没成事的票领分；依据整个归做成了的那张票的照结，不被相邻的没成事的票连累。
 *   依据落在别处的（同一句里另外说出口的话）照结；负向档位照结（话已经出口）。只比原话片段的位置，不按字面判善恶。
 * - 这句话里对某人出了票：那张票成了事，他的好感由票结，裁判档位让位（同一人同一行动不叠发）；票没成事，裁判档位照上一条对账。
 *
 * 计账时点（同一行动一个口径）：一次行动从识别到回合末，叙事回合号会跨一格（识别与作者事件在叙事入史之前，校验链与回合末共历在之后）。
 * 所以「本拍谁已经动过」不拿回合号直接比：识别时账上已经记在当前回合号上的人，是上一拍末尾写的（记在 beat.prior），不算本拍；
 * 裁判自己结的只挂进待发的好感变化流（pendingLineAffinityGrants，引擎回合末取走）——回合末的共历加分看得见它，下一拍的作者事件不会被它挡住。
 *
 * 裁判覆盖边界：这一拍只要进了裁判路径（发过行动识别请求），旧的模型 add 就关掉——不看有没有拿到有效档位；
 * 空数组、缺字段、依据不合格、请求失败都不回退加分，只记统计（runtime.affinityJudge.stats）。覆盖状态跟着这一拍的记录走，
 * 结算过也不重开，直到界面记下一次行动（noteJudgeBeat）。没进裁判路径的拍（快路径、试玩范围外的存档）照旧走模型 add：
 * 先过资格（screenModelAffinityAdds），等整条校验链走完、确认指令合法之后才按人选定一条并记回执（commitModelAffinityAdds）。
 */
import type { SaveData } from '@/types/game';
import { getNarrativeTurn } from '@/utils/actionGate';
import { noteTicketDiscard } from '@/services/requestLifecycleDiagnostics';
import { getJudgementState } from '@/utils/judgementEngine';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { sceneTime } from '../sceneModule/host/injuries';
import { settleAffinityDelta } from './characterPhases';
import { tierAffinityDelta } from './affinityTier';
import { affinityCapFor } from './affinityCaps';
import { relationshipOf, resolveRelationshipId, runtimeEntityName, splitRecordPath } from './ledger/affinityIdentity';
import { recordedDead } from './partyAbsenceRules';
import { authoritativeAbsentCharacterIds } from './presence';
import { withEncounteredTarget } from './freeAction/encounter';
import { noteSettled, readFreeActionState, runtimeOf, writableFreeActionState } from './freeAction/state';
import { evidencePositions, freeActionRosterOf, presentCharacterIdsOf, squash, type AffinityImpact, type ImpactDiscard, type TicketFact } from './freeAction/ticket';

const judgeConfig = () => GAME_NUMBERS.affinity.judge;
export const affinityJudgeEnabled = (): boolean => judgeConfig().enabled === true;
export { tierAffinityDelta, type TierDelta } from './affinityTier';
export { evidenceOverlaps } from './freeAction/ticket';

/**
 * 这句话里一张自由行动票的执行事实：做的什么（类、变体）、对谁、用什么、原话证据，以及成没成。
 * unmet＝这张票没成事（被拒、被挤掉、没执行、闸门不过）；没有这个标记＝成了，或者结果不归这里知道。掷骰没成记在行动上（JudgeBeatRecord.failed）。
 */
export interface JudgeTicketFact { actionClass: string; variant: string; targetId: string | null; itemId: string | null; ev: string; unmet?: true }
export const judgeTicketFact = (ticket: TicketFact, unmet = false): JudgeTicketFact =>
  ({ actionClass: ticket.actionClass, variant: ticket.variant, targetId: ticket.targetId, itemId: ticket.itemId, ev: ticket.evidence, ...(unmet ? { unmet: true as const } : {}) });

/**
 * 行动识别这一趟的好感判定结果；failed＝请求超时、报错、坏 JSON。
 * acts＝这句话里要判定成败的动作的原话证据（自由行动票、命中的作者动作、模型报的动作风险）；那个动作掷骰没成时，依据与它重叠的正向档位不结。
 */
export interface JudgedImpacts {
  status: 'ok' | 'missing_field' | 'bad_shape' | 'failed'; impacts: AffinityImpact[]; discards: ImpactDiscard[]; acts?: string[];
  /** 这句话里的自由行动票，逐张：留下要执行的（成没成结算时才知道），和识别时就确定没成事的（票被拒、被同一对象的另一张票挤掉，带 unmet）。 */
  tickets?: JudgeTicketFact[];
}
export interface JudgeBeatRecord {
  /** 行动 ID：界面每记一次行动发一个新号。回执键都带它——同一行动重放不重结，另一次行动（哪怕同一句话、同一回合号）另算。 */
  actionId: string;
  turn: number;
  /** legacy＝这次行动没进裁判路径（旧通道）：只用行动 ID 给模型 add 记回执。 */
  status: JudgedImpacts['status'] | 'legacy';
  impacts: AffinityImpact[];
  /** 玩家原话：核对依据片段与没成事的动作有没有重叠用。 */
  text?: string;
  acts?: string[];
  /** 这句话里的自由行动票，逐张带执行结果（见 JudgeTicketFact）。 */
  tickets?: JudgeTicketFact[];
  /** 识别时账上已经记在这个回合号上的人：上一拍末尾（共历加分）写的，不算本拍作者动过。 */
  prior?: string[];
  /** 这一行动出了待确认的判定卡：卡号。卡确认（resolved）之前不生效；撤回的永不生效。 */
  judgementId?: string;
  /** 已生效：主发送流程确实要为这一行动发叙事请求了。没生效的记录校验链不认（待确认、撤回、别的入口跑到校验链）。 */
  armed?: boolean;
  /** 这一行动掷骰的结果是没做成（失败、大失败）。 */
  failed?: boolean;
  /** 这一行动的回包已在校验链里处理过：再跑校验链不再发分、不再收模型 add，直到记下一次行动。 */
  done?: boolean;
}
/**
 * bypass＝旁路标记：这份存档上接下来那一趟校验链归旁路入口，不归主行动（校验链用掉；没走到校验链的由调用方 clearBypassAction 清）。
 * claimed＝按原号认领成功，那一趟认 actionId 这个旁路行动；没有 claimed（发起后还没认领、认领失败）＝那一趟没有行动号，好感一律不结。
 */
interface JudgeState { beat?: JudgeBeatRecord; bypass?: { actionId?: string; claimed?: boolean }; stats?: Record<string, number> }

/** 只计数、不进票丢弃诊断通道的原因（不是丢弃）。 */
const COUNT_ONLY = new Set(['entered', 'empty', 'applied']);
/** 统计：按原因累加，原因是代码里的闭集；归零、让位、拒收这些同时进票丢弃诊断通道。 */
function noteJudgeStat(save: SaveData, reason: string, id?: string): void {
  if (!COUNT_ONLY.has(reason)) noteTicketDiscard('affinity_judge', reason, id);
  const runtime = runtimeOf(save);
  if (!runtime) return;
  const state: JudgeState = runtime.affinityJudge ||= {}, stats = state.stats ||= {};
  if (!(reason in stats) && Object.keys(stats).length >= judgeConfig().statsKeep) return;
  stats[reason] = (Number(stats[reason]) || 0) + 1;
}

export const affinityJudgeStats = (save: SaveData): Record<string, number> => ({ ...(runtimeOf(save)?.affinityJudge?.stats || {}) });

let actionSequence = 0;
/** 发一个行动号。回合号与原话散列只为好认；后缀保证同一句话、同一回合号上的两次行动不撞号。 */
function newActionId(turn: number, playerText: string): string {
  let hash = 2166136261;
  for (const ch of squash(playerText)) { hash ^= ch.codePointAt(0)!; hash = Math.imul(hash, 16777619) >>> 0; }
  return `aj.t${turn}.${hash.toString(36)}.${Date.now().toString(36)}.${++actionSequence}`;
}

const beatOf = (save: SaveData): JudgeBeatRecord | undefined => {
  const beat = runtimeOf(save)?.affinityJudge?.beat as JudgeBeatRecord | undefined;
  return beat?.actionId ? beat : undefined;
};
const judgementResolved = (save: SaveData, judgementId: string): boolean =>
  getJudgementState(save).recent.some(item => item.id === judgementId && item.status === 'resolved');

/**
 * 记下一次行动（只收集，不结算，也还没生效）。每次调用都是一次新行动、一个新行动号。
 * judged 为空＝这次行动没进裁判路径：记成旧通道行动，模型 add 照旧通道走、回执挂在这个行动号上。
 * 判定确认回合（不重跑识别）不要调用：留着签发那一回合记下的记录，行动号不变。返回存档有没有被改。
 */
export function noteJudgeBeat(save: SaveData, judged: JudgedImpacts | undefined, playerText: string): boolean {
  const runtime = runtimeOf(save);
  if (!runtime) return false;
  const turn = getNarrativeTurn(save), actionId = newActionId(turn, playerText);
  if (!judged || !affinityJudgeEnabled()) {
    (runtime.affinityJudge ||= {}).beat = { actionId, turn, status: 'legacy', impacts: [] } satisfies JudgeBeatRecord;
    return true;
  }
  noteJudgeStat(save, 'entered');
  if (judged.status !== 'ok') noteJudgeStat(save, judged.status);
  else if (!judged.impacts.length) noteJudgeStat(save, 'empty');
  for (const drop of judged.discards) if (drop.reason !== judged.status) noteJudgeStat(save, drop.reason, drop.id);
  const prior = Object.entries(readFreeActionState(save).affinityTurn).flatMap(([id, at]) => typeof at === 'number' && at >= turn ? [id] : []);
  (runtime.affinityJudge ||= {}).beat = {
    actionId, turn, status: judged.status, impacts: judged.impacts.map(item => ({ ...item })), text: String(playerText ?? ''),
    ...(judged.acts?.length ? { acts: [...judged.acts] } : {}),
    ...(judged.tickets?.length ? { tickets: judged.tickets.map(item => ({ ...item })) } : {}), ...(prior.length ? { prior } : {}),
  } satisfies JudgeBeatRecord;
  return true;
}

/**
 * 这次行动出了待确认的判定卡：把卡号绑到行动上，卡确认之前不生效。签发判定卡之后、持久化之前调用。返回存档有没有被改。
 */
export function holdJudgeBeat(save: SaveData): boolean {
  const beat = beatOf(save), pending = getJudgementState(save).pending;
  if (!beat || beat.done || !pending || beat.judgementId === pending.id) return false;
  beat.judgementId = pending.id;
  delete beat.armed;
  return true;
}

/**
 * 判定被撤回或换做法：那次行动没有发生，它的记录作废（不留可结算的候选）。judgementId 给了就只作废绑着这张卡的记录。返回存档有没有被改。
 */
export function releaseJudgeBeat(save: SaveData, judgementId?: string): boolean {
  const state = runtimeOf(save)?.affinityJudge as JudgeState | undefined, beat = beatOf(save);
  if (!state || !beat || beat.done || (judgementId !== undefined && beat.judgementId !== judgementId)) return false;
  delete state.beat;
  return true;
}

/**
 * 这次行动生效：主发送流程过了全部「停下等确认」的出口、确实要发叙事请求了。绑着判定卡的行动要那张卡已确认（存档判定账里是 resolved）才生效。
 * 返回存档有没有被改。
 */
export function armJudgeBeat(save: SaveData): boolean {
  const beat = beatOf(save);
  if (!beat || beat.armed || beat.done || (beat.judgementId && !judgementResolved(save, beat.judgementId))) return false;
  beat.armed = true;
  return true;
}

/** 旁路行动在账上的登记键（与回执同一本账，同样按上限修剪：修剪掉的号就是过期）。 */
const bypassKey = (actionId: string): string => `bp.${actionId}`;

/**
 * 不经主发送流程的入口（宗门面板、开局生成）在**发起请求时**登记自己的旁路行动，返回行动号——调用方留着它，处理回包和每次重试都用这个号认领。
 * 每调用一次就是一次新的旁路行动；重放、重试不要再登记（那是另一次行动）。没有剧本运行时的存档不登记，返回空。
 * 登记的同时在这份存档上挂旁路标记（还没认领）：只登记、不认领就把回包送进处理入口的，那一趟按没有行动号拒收，不会落到主行动头上。
 */
export function beginBypassAction(save: SaveData): string | undefined {
  const runtime = runtimeOf(save);
  if (!runtime) return undefined;
  const actionId = newActionId(getNarrativeTurn(save), 'bypass');
  noteSettled(writableFreeActionState(save), bypassKey(actionId), { facts: [], resultKey: 'issued' });
  ((runtime.affinityJudge ||= {}) as JudgeState).bypass = { actionId };
  return actionId;
}

/**
 * 旁路入口在处理回包（含重试、重放）之前按原行动号认领这一趟校验链：这一趟只认它，不结算、不占用主流程那次行动的候选和回执；
 * 它自己的模型 add 走旧通道，回执挂在这个行动号上（同号重放不重收）。
 * 认领失败（空号、没登记过的号、已过期的号）返回 false，并且**阻断**这一趟的好感结算：标记留着、不带认领，校验链按没有行动号拒收——
 * 这份回包是旁路入口送来的，不能因为认不出号就退回去当主行动的回包结。
 * 标记在校验链里用掉；回包处理没走到校验链就中断的，调用方用 clearBypassAction 清掉，免得留给下一份回包。清标记和失败阻断是两件事。
 */
export function resumeBypassAction(save: SaveData, actionId: string | undefined): boolean {
  const runtime = runtimeOf(save);
  if (!runtime) return false;
  const state = (runtime.affinityJudge ||= {}) as JudgeState;
  const claimed = !!actionId && !!readFreeActionState(save).settled[bypassKey(actionId)];
  state.bypass = claimed ? { actionId, claimed: true } : {};
  return claimed;
}

/**
 * 清掉这份存档上的旁路标记（不认领、不阻断）：旁路入口在请求或回包处理结束后调用（成功、失败、中断都一样），免得标记留给之后的主回包。返回存档有没有被改。
 */
export function clearBypassAction(save: SaveData): boolean {
  const state = runtimeOf(save)?.affinityJudge as JudgeState | undefined;
  if (!state?.bypass) return false;
  delete state.bypass;
  return true;
}

/** 判定回执的结果里算「没做成」的档。 */
const FAILED_OUTCOMES = new Set(['failure', 'critical_failure']);
/**
 * 这一行动掷骰或确认的结果出来了（判定确认后的二次执行、合同判定当场出结果）：没做成就记在这次行动的记录上。
 * 行动号不变。返回存档有没有被改。撤回判定不走到这里（releaseJudgeBeat）。
 */
export function noteJudgeOutcome(save: SaveData, outcome: unknown): boolean {
  const beat = beatOf(save);
  const failed = typeof outcome === 'string' && FAILED_OUTCOMES.has(outcome);
  if (!beat || beat.done || !!beat.failed === failed) return false;
  if (failed) beat.failed = true; else delete beat.failed;
  return true;
}

/**
 * 这次行动里有票没成事（票被拒、闸门不过、只签了别的票的判定卡而这张没执行）：在这次行动的逐票事实上把它记成没成事。
 * 按票认（做的什么、对谁、用什么、原话证据都一样的才是同一张），不按证据字符串认——证据与别的票共用几个字的照记不误。
 * 账上没有这张票（行动识别没带票的事实）就补记一张。返回存档有没有被改。
 */
export function noteJudgeUnmet(save: SaveData, tickets: readonly TicketFact[]): boolean {
  const beat = beatOf(save);
  if (!beat || beat.done) return false;
  let changed = false;
  for (const ticket of tickets) {
    const fact = judgeTicketFact(ticket, true), facts = beat.tickets ||= [];
    const mine = facts.filter(item => item.actionClass === fact.actionClass && item.variant === fact.variant && item.targetId === fact.targetId && item.itemId === fact.itemId && item.ev === fact.ev);
    if (mine.length && mine.every(item => item.unmet)) continue;
    if (mine.length) for (const item of mine) item.unmet = true; else facts.push(fact);
    changed = true;
  }
  if (!beat.tickets?.length) delete beat.tickets;
  return changed;
}

/**
 * 这条正向档位是不是在拿没发生的事领分。按这句话里每张票的执行事实对账（只比原话片段的实字位置）：
 * - 掷骰没成：被判定的动作（acts）和这句话里的票都没成事，依据与其中任何一个重叠就是；没有更细的动作证据（旧风险词表出的卡）时被判定的就是整句。
 * - 对他本人的票没成事（走到这里时他名下的票都没成事，见 coveredByTicket）：依据落在那张票上就是。
 * - 别人的票：成了事的和没成事的分开对账，看依据里每个实字落在哪张票上，再按整段依据定：
 *   · 只被没成事的票盖住的字，或盖住它的没成事的票整个落在成了事的票里面（宽摘录把另一件事也摘了进去，两张摘得一模一样也算）——这个字说的是没成的事；依据里有一个这样的字就是。
 *     传功票「为凝羽传功，再把玉佩送给段强」盖住赠礼票「玉佩送给段强」时，引赠礼那一段（多带上「再把」也一样）归赠礼票，不被宽摘录抵消。
 *   · 只被成了事的票盖住的字，或盖住它的成了事的票整个落在没成事的票里面（反过来是没成事的票摘得宽）——这个字是成功动作独有的依据。
 *   · 两张票互不包含、只在边上共用的字（「先凝神运气再为凝羽传功」与「传功，再把玉佩送给段强」共用「传功」）哪边都不归：依据里另有成功动作独有的字就照结
 *     （引「为凝羽传功」，不管哪张票摘得长）；整段依据只有这种共用字时，归摘得最窄的那张，一样窄按没成事算。
 */
function claimsUnmetAction(beat: JudgeBeatRecord, impact: AffinityImpact): boolean {
  if (beat.failed && !beat.acts?.length) return true;
  const text = beat.text ?? '', tickets = beat.tickets || [], cited = evidencePositions(text, impact.ev);
  const citedIn = (ev: string): number[] => [...evidencePositions(text, ev)].filter(at => cited.has(at));
  if (beat.failed) return [...(beat.acts || []), ...tickets.map(ticket => ticket.ev)].some(ev => citedIn(ev).length > 0);
  const unmet = tickets.filter(ticket => ticket.unmet);
  if (unmet.some(ticket => ticket.targetId === impact.id && citedIn(ticket.ev).length > 0)) return true;
  if (!unmet.length) return false;
  // width＝这张票的证据本身有几个实字（不随它在原话里出现几处而变）。
  const spans = tickets.map(ticket => ({ unmet: !!ticket.unmet, at: evidencePositions(text, ticket.ev), width: evidencePositions(ticket.ev, ticket.ev).size }));
  type Span = (typeof spans)[number];
  const inside = (inner: Span, outer: Span): boolean => [...inner.at].every(at => outer.at.has(at));
  let ownedByMet = false, sharedLeansUnmet = false;
  for (const at of cited) {
    const over = spans.filter(span => span.at.has(at)), bad = over.filter(span => span.unmet), good = over.filter(span => !span.unmet);
    if (!bad.length) { ownedByMet ||= good.length > 0; continue; }
    if (bad.some(span => good.every(met => inside(span, met)))) return true;
    if (good.some(met => bad.every(span => inside(met, span)))) { ownedByMet = true; continue; }
    sharedLeansUnmet ||= Math.min(...bad.map(span => span.width)) <= Math.min(...good.map(span => span.width));
  }
  return !ownedByMet && sharedLeansUnmet;
}
/**
 * 这个人的好感是不是归自由行动票结：这句话里对他出了票，而且有一张没有记成没成事（成了，或者结果不归这里知道）。
 * 他名下的票全都没成事（被拒、被挤掉、没执行、闸门不过、掷骰没成）时不归票——那件事没发生，裁判档位按依据另行对账。
 */
function coveredByTicket(beat: JudgeBeatRecord, id: string): boolean {
  return !beat.failed && (beat.tickets || []).some(ticket => ticket.targetId === id && !ticket.unmet);
}

/**
 * 这一拍已经完成、共历加分还没发的事件里有没有这个人（runtime 的共历结算在模型指令之后才跑）。
 * 判据与 runtime.settleSharedExperienceAffinity 相同，只读：旧档还没首次登记的不算（那边只登记不补发）。
 */
export function sharedExperiencePending(save: SaveData, characterId: string): boolean {
  const rt = runtimeOf(save) as { affinityGrantedEventIds?: string[]; completedEventIds?: string[]; offscreenResolvedEventIds?: string[]; events?: Array<{ id: string; sharedExperience?: string; relatedCharacterIds?: string[] }> } | undefined;
  if (!rt || !Array.isArray(rt.affinityGrantedEventIds)) return false;
  const granted = new Set(rt.affinityGrantedEventIds), offscreen = new Set(rt.offscreenResolvedEventIds || []);
  const pending = new Set((rt.completedEventIds || []).filter(id => !granted.has(id) && !offscreen.has(id)));
  if (!pending.size || authoritativeAbsentCharacterIds(rt as any).includes(characterId)) return false;
  return (rt.events || []).some(event => pending.has(event.id) && event.sharedExperience !== 'suppress' && (event.relatedCharacterIds || []).includes(characterId));
}

const pendingGrantFor = (save: SaveData, characterId: string): boolean =>
  ((runtimeOf(save)?.pendingLineAffinityGrants as Array<{ characterId?: string }> | undefined) || []).some(grant => grant.characterId === characterId);

/**
 * 这一拍这个人有没有被更高一级的来路占住：本拍作者事件或自由行动票已经动过（挂在待发的好感变化流里，或账上记在识别那个回合号上、
 * 且不是上一拍留下的），或作者的共历加分等着发。
 */
function takenByAuthor(save: SaveData, characterId: string, beat: JudgeBeatRecord): string | undefined {
  const ledger = readFreeActionState(save).affinityTurn[characterId];
  if (pendingGrantFor(save, characterId) || (ledger === beat.turn && !(beat.prior || []).includes(characterId))) return 'beat_taken';
  return sharedExperiencePending(save, characterId) ? 'author_pending' : undefined;
}

/** 没实际受影响的人不结（裁判档位、模型 add 同一个判定）：已记为死亡；权威缺席（暂留、被留下、待命）。 */
function unaffectedReason(save: SaveData, characterId: string): string | undefined {
  const runtime = runtimeOf(save);
  if (recordedDead(runtime, characterId.split('.').pop()!)) return 'dead';
  return authoritativeAbsentCharacterIds(runtime).includes(characterId) ? 'absent' : undefined;
}

export interface JudgeSettleRow { id: string; tier: number; applied: boolean; reason?: string; from?: number; to?: number }
export interface JudgeSettlement {
  /** 这一拍进了裁判路径：调用方据此关掉模型 add。 */
  entered: boolean;
  rows: JudgeSettleRow[];
  /** 这一趟校验链属于哪次行动（模型 add 的回执挂在它名下）；为空＝没有行动号的回包，模型 add 一律不收。 */
  actionId?: string;
  /** 这一趟属于主行动（不是旁路）。 */
  main?: boolean;
  /** 主行动的回包此前已经处理过（重放）：模型 add 不再收。 */
  spent?: boolean;
  /** 这一趟里见到的好感 add 候选数、放行数（收口用，见 commitModelAffinityAdds）。 */
  seen?: number;
}

/**
 * 结算这次行动收集到的裁判档位。只在模型指令校验链里调一次（作者事件已写完之后）。
 * 先认这一趟属于哪次行动：挂着旁路标记的只归旁路（认领成功认那个旁路号；没认领、认领失败按没有行动号处理，不退回主行动）；主流程的记录要已生效、绑着的判定卡已确认才认——
 * 待确认、撤回、没登记的入口都不结，也不算进了裁判路径，返回里没有行动号。
 * 每条依次核对：同一行动已结过（重放）→ 不在场／待命／已死／没有关系记录（没实际受影响）→ 此人的票成了事（归票结）→ 依据落在没成事的动作上 → 作者本拍已动过或待发 → 换算为 0（重复用尽）→ 已到上限。
 * 写成的进玩家可见的好感变化流（pendingLineAffinityGrants，本拍的占位由它承担）和幂等键（settled）。
 */
export function settleJudgedAffinity(save: SaveData): JudgeSettlement {
  const state = runtimeOf(save)?.affinityJudge as JudgeState | undefined;
  if (state?.bypass) {
    // 这一趟归旁路入口：认领成功的认那个旁路号；发起后没认领、认领失败的没有行动号。两种都不看、不动主行动的记录。
    const { actionId, claimed } = state.bypass;
    delete state.bypass;
    return claimed && actionId && readFreeActionState(save).settled[bypassKey(actionId)] ? { entered: false, rows: [], actionId } : { entered: false, rows: [] };
  }
  const beat = beatOf(save);
  if (!beat || !beat.armed) return { entered: false, rows: [] };
  // 绑着判定卡的行动：卡在判定账里不是已确认（还挂着、被撤回）就不消费，哪怕生效标记被误置。
  if (beat.judgementId && !judgementResolved(save, beat.judgementId)) return { entered: false, rows: [] };
  const actionId = beat.actionId;
  // 旧通道行动：回包处理过一次（done）之后再来的是重放，模型 add 不再收。收口在 commitModelAffinityAdds。
  if (beat.status === 'legacy') return { entered: false, rows: [], actionId, main: true, spent: beat.done === true };
  // 同一行动再跑校验链（重放、读档、展示历史变长之后再放）：不再发分，旧通道照样关着。
  if (beat.done) return { entered: true, rows: [], actionId, main: true };
  beat.done = true;
  const rows: JudgeSettleRow[] = [];
  const skip = (impact: AffinityImpact, reason: string): JudgeSettleRow => { noteJudgeStat(save, reason, impact.id); return { id: impact.id, tier: impact.tier, applied: false, reason }; };
  for (const impact of beat.impacts) {
    rows.push(withEncounteredTarget(save, impact.id, () => settleOne(save, beat, impact, skip), row => row.applied));
  }
  return { entered: true, rows, actionId, main: true };
}

function settleOne(save: SaveData, beat: JudgeBeatRecord, impact: AffinityImpact, skip: (impact: AffinityImpact, reason: string) => JudgeSettleRow): JudgeSettleRow {
  const runtime = runtimeOf(save), id = impact.id, key = `${beat.actionId}.${id}`;
  if (readFreeActionState(save).settled[key]) return skip(impact, 'replayed');
  const profile = relationshipOf(save as any, id)?.profile as { 好感度?: unknown; 与玩家关系?: unknown } | undefined;
  if (!profile) return skip(impact, 'no_record');
  const unaffected = unaffectedReason(save, id) || (freeActionRosterOf(save).some(entry => entry.id === id) ? undefined : 'absent');
  if (unaffected) return skip(impact, unaffected);
  // 这句话里对他出了票、票也成了事：好感由票结，同一人同一行动不叠发。票没成事的往下按依据对账。
  if (coveredByTicket(beat, id)) return skip(impact, 'covered_by_ticket');
  // 没成事的动作不按做成了给正向分——只管依据落在那个动作上的；同一句里另外说出口的话、负向（冒犯已经出口）照结。
  if (impact.tier > 0 && claimsUnmetAction(beat, impact)) return skip(impact, 'action_failed');
  const taken = takenByAuthor(save, id, beat);
  if (taken) return skip(impact, taken);

  const cfg = judgeConfig(), now = sceneTime(save), group = `${id}:judge`;
  const ledger = readFreeActionState(save).repeatLedger[group];
  const inWindow = ledger !== undefined && now - ledger.since < cfg.repeat.windowMinutes, used = inWindow ? ledger.count : 0, since = inWindow ? ledger.since : now;
  const from = Number(profile.好感度) || 0, shaped = tierAffinityDelta(impact.tier, from, used);
  if (shaped.worn) return skip(impact, 'worn');
  const name = runtimeEntityName(runtime, id);
  const cap = affinityCapFor(id, typeof profile.与玩家关系 === 'string' ? profile.与玩家关系 : undefined, name, runtime)?.cap;
  // 裁判直接落账，不经过模型 add 的单次限幅。先按配置递减，再守同一上限。
  const limit = GAME_NUMBERS.affinity.limits.perTurn;
  const delta = Math.max(-limit, Math.min(limit, shaped.delta));
  const { to, bound } = settleAffinityDelta(save, id, from, delta, { staticCap: cap });
  if (to === from) return skip(impact, bound === 'floor' ? 'floored' : 'capped');

  const turn = getNarrativeTurn(save);
  profile.好感度 = to;
  // 不往 affinityTurn 记回合号：此刻叙事已入史，记下去就是下一拍识别时的回合号，会把下一拍的作者事件挡掉。本拍的占位由下面的待发好感变化流承担。
  const state = writableFreeActionState(save);
  if (shaped.delta > 0) state.repeatLedger[group] = { count: Math.min(used + 1, cfg.repeat.factors.length), since };
  state.log.push({ key, turn, actionClass: 'judge', variant: `tier${impact.tier}`, targetId: id, delta: to - from });
  noteSettled(state, key, { facts: [], resultKey: `tier${impact.tier}` });
  (runtime.pendingLineAffinityGrants ||= []).push({ characterId: id, from, to, ...(bound && { bound }), weightId: `judge.tier${impact.tier}`, receiptId: key, name: name || id });
  noteJudgeStat(save, 'applied', id);
  return { id, tier: impact.tier, applied: true, from, to };
}

/** 指令是不是 `社交.关系.<人>.好感度` 的 add；是就返回路径里写的人物键（id 或名字、别名）。 */
function affinityAddRef(command: unknown): string | undefined {
  const cmd = command as { action?: unknown; key?: unknown } | null;
  if (!cmd || typeof cmd !== 'object' || cmd.action !== 'add' || typeof cmd.key !== 'string') return undefined;
  const tokens = splitRecordPath(cmd.key);
  return tokens[0] === '社交' && tokens[1] === '关系' && tokens.length === 4 && tokens[3] === '好感度' ? tokens[2] : undefined;
}

export interface ModelAddPool { commands: unknown[]; rejected: Array<{ command: unknown; reason: string }> }

const modelAddKey = (settlement: JudgeSettlement, id: string): string => `ma.${settlement.actionId}.${id}`;
/** 好感 add 的值是不是原生的有限数字。字符串 "15"、数组 [15] 这类不转型——转了型就能绕过限幅。 */
const nativeAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const stableIdOf = (save: SaveData, ref: string): string => resolveRelationshipId(save as any, ref, runtimeOf(save)?.canon?.characters || []) || ref;

/**
 * 模型 add 过同一本账，第一步：资格。只看 `社交.关系.<人>.好感度` 的 add，别的指令原样留下。这一步不选定、不记回执——指令合不合法此时还没校验。
 * - 值写了但不是原生的有限数字（字符串、数组、对象、NaN）：拒（bad_value）。排在格式校验之前——那一步会把 "15" 转成 15；没有剧本运行时的存档同样拒。
 *   缺 value 字段的留给格式校验拒。
 * - 这一拍进了裁判路径：一律拒（closed_by_judge），不看裁判有没有给出有效档位；
 * - 这一趟没有行动号（没登记的入口、号不在账上的旁路、主行动待确认或已撤回）：拒（no_action），不退回按回合号记账；
 * - 没进裁判路径（旧通道）：同一行动已经放行过的、主行动的回包已处理过的（校验链重入、重放）拒（replayed）；已死、权威缺席（暂留、被留下、待命）、
 *   场上登记了在场人物而他不在其中的人拒——与裁判档位同一个判定；作者本拍已动过（好感变化流里挂着）、或作者的共历加分等着发的人拒。
 * 没有剧本运行时的存档不核对这些，照旧放行。
 */
export function screenModelAffinityAdds(save: SaveData, commands: unknown[], settlement: JudgeSettlement): ModelAddPool {
  const runtime = runtimeOf(save), pool: ModelAddPool = { commands: [], rejected: [] };
  // 场上登记了在场人物时，有关系档案却不在场的人同样算没受影响（场景没登记在场人物、或此人还没有档案的不核对这一项）。
  let present: Set<string> | undefined;
  const offScene = (id: string): boolean => {
    if (!Array.isArray(runtime?.events) || !relationshipOf(save as any, id)) return false;
    present ||= presentCharacterIdsOf(save);
    return present.size > 0 && !present.has(id);
  };
  for (const command of commands) {
    const ref = affinityAddRef(command);
    if (ref === undefined) { pool.commands.push(command); continue; }
    settlement.seen = (settlement.seen || 0) + 1;
    const id = stableIdOf(save, ref), value = (command as { value?: unknown }).value;
    if (value !== undefined && !nativeAmount(value)) { noteJudgeStat(save, 'model_add_bad_value', id); pool.rejected.push({ command, reason: 'bad_value' }); continue; }
    if (!runtime && !settlement.entered) { pool.commands.push(command); continue; }
    // 旧通道不比回合号：校验链跑在叙事入史之后，本拍作者动过的人都还挂在待发的好感变化流里（引擎回合末才清），看它就够。
    const reason = settlement.entered ? 'closed_by_judge'
      : !settlement.actionId ? 'no_action'
      : settlement.spent || readFreeActionState(save).settled[modelAddKey(settlement, id)] ? 'replayed'
      : unaffectedReason(save, id) || (offScene(id) ? 'absent' : pendingGrantFor(save, id) ? 'beat_taken' : sharedExperiencePending(save, id) ? 'author_pending' : undefined);
    if (reason) { noteJudgeStat(save, `model_add_${reason}`, id); pool.rejected.push({ command, reason }); continue; }
    pool.commands.push(command);
  }
  return pool;
}

/**
 * 模型 add 过同一本账，第二步：选定并记回执。只对走完整条校验链（路径、护栏、格式、值）仍然有效的指令调用。
 * 值不是有限数字的拒（bad_value）；按人物稳定 ID 汇到一起，每人放行第一条有效的，其余拒（duplicate_target：重复指令、换个名字或别名再写一条）。
 * 放行的才记回执（settled：`ma.<行动号>.<人>`）——前面被拒的坏指令不占位，整批被拒不会留下已发记录，同一行动补发合法指令仍可放行一次。
 * 放行的 add 不占作者的位（它排在最后，占了位会让回合末才跑的共历加分被跳过）。命令门管单回合净变化，这里按存档限制最终增量，截成零不占回执。
 * 主行动（旧通道）的收口也在这里：这一趟回包处理完就记 done，之后没有行动号的回包借不到它；只有「带了好感 add、却一条都没放行」的那一趟不收口
 * （整批被拒不算处理过，同一行动补发合法指令仍可放行一次）。
 */
export function commitModelAffinityAdds<T>(save: SaveData, commands: T[], settlement: JudgeSettlement): { commands: T[]; rejected: Array<{ command: T; reason: string }> } {
  const runtime = runtimeOf(save), out = { commands: [] as T[], rejected: [] as Array<{ command: T; reason: string }> }, seen = new Set<string>();
  for (const command of commands) {
    const ref = affinityAddRef(command);
    if (ref === undefined) { out.commands.push(command); continue; }
    const id = stableIdOf(save, ref), value = (command as { value?: unknown }).value;
    const reason = !nativeAmount(value) ? 'bad_value' : !runtime ? undefined : !settlement.actionId ? 'no_action' : seen.has(id) ? 'duplicate_target' : undefined;
    if (reason) { noteJudgeStat(save, `model_add_${reason}`, id); out.rejected.push({ command, reason }); continue; }
    if (!runtime || !nativeAmount(value)) { out.commands.push(command); continue; }
    const profile = relationshipOf(save, id)?.profile;
    const from = Number(profile?.好感度) || 0;
    const staticCap = affinityCapFor(id, typeof profile?.与玩家关系 === 'string' ? profile.与玩家关系 : undefined, runtimeEntityName(runtime, id), runtime)?.cap;
    const { to } = settleAffinityDelta(save, id, from, value, { staticCap });
    const amount = to - from;
    if (!amount) {
      noteJudgeStat(save, 'model_add_phase_bound', id);
      out.rejected.push({ command, reason: 'phase_bound' });
      continue;
    }
    seen.add(id);
    noteSettled(writableFreeActionState(save), modelAddKey(settlement, id), { facts: [], resultKey: `add${amount}` });
    out.commands.push(amount === value ? command : { ...command, value: amount });
  }
  const beat = settlement.main ? beatOf(save) : undefined;
  if (beat && beat.actionId === settlement.actionId && beat.status === 'legacy' && !beat.done && !(settlement.seen && !seen.size)) beat.done = true;
  return out;
}
