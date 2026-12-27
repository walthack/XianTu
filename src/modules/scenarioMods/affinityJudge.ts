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
 * 作者这一拍已经动过、或者这一拍完成的事件还有共历加分等着发的人，裁判档位让位；之后模型 add 再过同一本账（poolModelAffinityAdds）。
 * 需要掷骰或确认的行动，识别那一回合不发叙事请求，收集到的档位留在存档里，确认后的那一回合才走到校验链结算；掷骰没成的，正向档位不结。
 *
 * 计账时点（同一行动一个口径）：一次行动从识别到回合末，叙事回合号会跨一格（识别与作者事件在叙事入史之前，校验链与回合末共历在之后）。
 * 所以「本拍谁已经动过」不拿回合号直接比：识别时账上已经记在当前回合号上的人，是上一拍末尾写的（记在 beat.prior），不算本拍；
 * 裁判自己结的只挂进待发的好感变化流（pendingLineAffinityGrants，引擎回合末取走）——回合末的共历加分看得见它，下一拍的作者事件不会被它挡住。
 *
 * 裁判覆盖边界：这一拍只要进了裁判路径（发过行动识别请求），旧的模型 add 就关掉——不看有没有拿到有效档位；
 * 空数组、缺字段、依据不合格、请求失败都不回退加分，只记统计（runtime.affinityJudge.stats）。覆盖状态跟着这一拍的记录走，
 * 结算过也不重开，直到界面记下一次行动（noteJudgeBeat）。没进裁判路径的拍（快路径、试玩范围外的存档）照旧走模型 add。
 */
import type { SaveData } from '@/types/game';
import { getNarrativeTurn } from '@/utils/actionGate';
import { noteTicketDiscard } from '@/services/requestLifecycleDiagnostics';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { sceneTime } from '../sceneModule/host/injuries';
import { clampAffinity } from './affinityLadder';
import { tierAffinityDelta } from './affinityTier';
import { affinityCapFor } from './affinityCaps';
import { relationshipOf, resolveRelationshipId, runtimeEntityName, splitRecordPath } from './ledger/affinityIdentity';
import { recordedDead } from './partyAbsenceRules';
import { authoritativeAbsentCharacterIds } from './presence';
import { withEncounteredTarget } from './freeAction/encounter';
import { noteSettled, readFreeActionState, runtimeOf, writableFreeActionState } from './freeAction/state';
import { freeActionRosterOf, presentCharacterIdsOf, squash, type AffinityImpact, type ImpactDiscard } from './freeAction/ticket';

const judgeConfig = () => GAME_NUMBERS.affinity.judge;
export const affinityJudgeEnabled = (): boolean => judgeConfig().enabled === true;
export { tierAffinityDelta, type TierDelta } from './affinityTier';

/** 行动识别这一趟的好感判定结果；failed＝请求超时、报错、坏 JSON。 */
export interface JudgedImpacts { status: 'ok' | 'missing_field' | 'bad_shape' | 'failed'; impacts: AffinityImpact[]; discards: ImpactDiscard[] }
export interface JudgeBeatRecord {
  /** 行动回执：回合＋玩家原话。重试、断线恢复、确认卡重放都算回同一个回执，结算过的人不再结。 */
  receiptId: string;
  turn: number;
  status: JudgedImpacts['status'];
  impacts: AffinityImpact[];
  /** 识别时账上已经记在这个回合号上的人：上一拍末尾（共历加分）写的，不算本拍作者动过。 */
  prior?: string[];
  /** 这一行动掷骰的结果是没做成（失败、大失败）：正向档位不结。 */
  failed?: boolean;
  /** 已在校验链里结算过：同一行动再跑校验链不再发分；旧通道仍关着，直到记下一次行动。 */
  done?: boolean;
}
interface JudgeState { beat?: JudgeBeatRecord; stats?: Record<string, number> }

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

function receiptOf(turn: number, playerText: string): string {
  let hash = 2166136261;
  for (const ch of squash(playerText)) { hash ^= ch.codePointAt(0)!; hash = Math.imul(hash, 16777619) >>> 0; }
  return `aj.t${turn}.${hash.toString(36)}`;
}

/**
 * 记下这一拍的裁判结果（只收集，不结算）。judged 为空＝这一拍没进裁判路径：清掉上一拍留下的记录，模型 add 照旧通道走。
 * 判定确认回合（不重跑识别）不要调用：留着签发那一回合记下的记录，回执不变。返回存档有没有被改。
 */
export function noteJudgeBeat(save: SaveData, judged: JudgedImpacts | undefined, playerText: string): boolean {
  const runtime = runtimeOf(save);
  if (!runtime) return false;
  if (!judged || !affinityJudgeEnabled()) {
    if (!runtime.affinityJudge?.beat) return false;
    delete runtime.affinityJudge.beat;
    return true;
  }
  const turn = getNarrativeTurn(save);
  noteJudgeStat(save, 'entered');
  if (judged.status !== 'ok') noteJudgeStat(save, judged.status);
  else if (!judged.impacts.length) noteJudgeStat(save, 'empty');
  for (const drop of judged.discards) if (drop.reason !== judged.status) noteJudgeStat(save, drop.reason, drop.id);
  const prior = Object.entries(readFreeActionState(save).affinityTurn).flatMap(([id, at]) => typeof at === 'number' && at >= turn ? [id] : []);
  (runtime.affinityJudge ||= {}).beat = { receiptId: receiptOf(turn, playerText), turn, status: judged.status, impacts: judged.impacts.map(item => ({ ...item })), ...(prior.length ? { prior } : {}) };
  return true;
}

/** 判定回执的结果里算「没做成」的档。 */
const FAILED_OUTCOMES = new Set(['failure', 'critical_failure']);
/**
 * 这一行动掷骰或确认的结果出来了（判定确认后的二次执行、合同判定当场出结果）：没做成就记在这一拍的记录上，结算时正向档位不结。
 * 回执不变。返回存档有没有被改。撤回判定不走到这里：没有二次执行，也就没有结算。
 */
export function noteJudgeOutcome(save: SaveData, outcome: unknown): boolean {
  const beat = runtimeOf(save)?.affinityJudge?.beat as JudgeBeatRecord | undefined;
  const failed = typeof outcome === 'string' && FAILED_OUTCOMES.has(outcome);
  if (!beat || beat.done || !!beat.failed === failed) return false;
  if (failed) beat.failed = true; else delete beat.failed;
  return true;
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
}

/**
 * 结算这一拍收集到的裁判档位。只在模型指令校验链里调一次（作者事件已写完之后）。
 * 每条依次核对：同一回执已结过（重放）→ 不在场／待命／已死／没有关系记录（没实际受影响）→ 作者本拍已动过或待发 → 换算为 0（重复用尽）→ 已到上限。
 * 写成的进同一本账（affinityTurn）、玩家可见的好感变化流（pendingLineAffinityGrants）和幂等键（settled）。
 */
export function settleJudgedAffinity(save: SaveData): JudgeSettlement {
  const runtime = runtimeOf(save), beat = runtime?.affinityJudge?.beat as JudgeBeatRecord | undefined;
  // 记录比现在早不止一个叙事回合：那是更早的行动留下的（没经界面的入口跑到校验链），不算这一拍。
  if (!beat || getNarrativeTurn(save) > beat.turn + 1) return { entered: false, rows: [] };
  // 同一行动再跑校验链（重放、别的入口重入）：不再发分，旧通道照样关着。
  if (beat.done) return { entered: true, rows: [] };
  beat.done = true;
  const rows: JudgeSettleRow[] = [];
  const skip = (impact: AffinityImpact, reason: string): JudgeSettleRow => { noteJudgeStat(save, reason, impact.id); return { id: impact.id, tier: impact.tier, applied: false, reason }; };
  for (const impact of beat.impacts) {
    rows.push(withEncounteredTarget(save, impact.id, () => settleOne(save, beat, impact, skip), row => row.applied));
  }
  return { entered: true, rows };
}

function settleOne(save: SaveData, beat: JudgeBeatRecord, impact: AffinityImpact, skip: (impact: AffinityImpact, reason: string) => JudgeSettleRow): JudgeSettleRow {
  const runtime = runtimeOf(save), id = impact.id, key = `${beat.receiptId}.${id}`;
  if (readFreeActionState(save).settled[key]) return skip(impact, 'replayed');
  const profile = relationshipOf(save as any, id)?.profile as { 好感度?: unknown; 与玩家关系?: unknown } | undefined;
  if (!profile) return skip(impact, 'no_record');
  const unaffected = unaffectedReason(save, id) || (freeActionRosterOf(save).some(entry => entry.id === id) ? undefined : 'absent');
  if (unaffected) return skip(impact, unaffected);
  // 掷骰没成：那件事没做成，不按做成了给正向分；负向（冒犯已经出口）照结。
  if (impact.tier > 0 && beat.failed) return skip(impact, 'action_failed');
  const taken = takenByAuthor(save, id, beat);
  if (taken) return skip(impact, taken);

  const cfg = judgeConfig(), now = sceneTime(save), group = `${id}:judge`;
  const ledger = readFreeActionState(save).repeatLedger[group];
  const inWindow = ledger !== undefined && now - ledger.since < cfg.repeat.windowMinutes, used = inWindow ? ledger.count : 0, since = inWindow ? ledger.since : now;
  const from = Number(profile.好感度) || 0, shaped = tierAffinityDelta(impact.tier, from, used);
  if (shaped.worn) return skip(impact, 'worn');
  const name = runtimeEntityName(runtime, id);
  const cap = affinityCapFor(id, typeof profile.与玩家关系 === 'string' ? profile.与玩家关系 : undefined, name, runtime)?.cap ?? GAME_NUMBERS.affinity.range.max;
  const to = clampAffinity(shaped.delta > 0 ? Math.max(from, Math.min(cap, from + shaped.delta)) : from + shaped.delta);
  if (to === from) return skip(impact, 'capped');

  const turn = getNarrativeTurn(save);
  profile.好感度 = to;
  // 不往 affinityTurn 记回合号：此刻叙事已入史，记下去就是下一拍识别时的回合号，会把下一拍的作者事件挡掉。本拍的占位由下面的待发好感变化流承担。
  const state = writableFreeActionState(save);
  if (shaped.delta > 0) state.repeatLedger[group] = { count: Math.min(used + 1, cfg.repeat.factors.length), since };
  state.log.push({ key, turn, actionClass: 'judge', variant: `tier${impact.tier}`, targetId: id, delta: to - from });
  noteSettled(state, key, { facts: [], resultKey: `tier${impact.tier}` });
  (runtime.pendingLineAffinityGrants ||= []).push({ characterId: id, from, to, weightId: `judge.tier${impact.tier}`, receiptId: key, name: name || id });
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

/**
 * 模型 add 过同一本账：先把这一批指令里的好感 add 按人物稳定 ID 汇到一起，逐人核对，每人至多放行一条，放行的记回执。
 * 只看 `社交.关系.<人>.好感度` 的 add，别的指令原样留下。
 * - 这一拍进了裁判路径：一律拒（closed_by_judge），不看裁判有没有给出有效档位；
 * - 没进裁判路径（旧通道）：同一人的第二条（重复指令、换个名字或别名再写一条）拒（duplicate_target）；同一回合已经放行过的（校验链重入）拒（replayed）；
 *   已死、权威缺席（暂留、被留下、待命）、场上登记了在场人物而他不在其中的人拒——与裁判档位同一个判定；作者本拍已动过（好感变化流里挂着）、或作者的共历加分等着发的人拒。
 * 放行的 add 不占作者的位（它排在最后，占了位会让回合末才跑的共历加分被跳过），只记回执（settled：`ma.t<回合>.<人>`）。
 * 单回合净变化与上限仍由命令门（createAffinityCommandGate）钳制。没有剧本运行时的存档不核对，照旧放行。
 */
export function poolModelAffinityAdds(save: SaveData, commands: unknown[], judgeEntered: boolean): ModelAddPool {
  const runtime = runtimeOf(save), pool: ModelAddPool = { commands: [], rejected: [] };
  const turn = getNarrativeTurn(save), seen = new Set<string>();
  // 场上登记了在场人物时，有关系档案却不在场的人同样算没受影响（场景没登记在场人物、或此人还没有档案的不核对这一项）。
  let present: Set<string> | undefined;
  const offScene = (id: string): boolean => {
    if (!Array.isArray(runtime?.events) || !relationshipOf(save as any, id)) return false;
    present ||= presentCharacterIdsOf(save);
    return present.size > 0 && !present.has(id);
  };
  for (const command of commands) {
    const ref = affinityAddRef(command);
    if (ref === undefined || (!runtime && !judgeEntered)) { pool.commands.push(command); continue; }
    const id = resolveRelationshipId(save as any, ref, runtime?.canon?.characters || []) || ref, key = `ma.t${turn}.${id}`;
    // 旧通道不比回合号：校验链跑在叙事入史之后，本拍作者动过的人都还挂在待发的好感变化流里（引擎回合末才清），看它就够。
    const reason = judgeEntered ? 'closed_by_judge'
      : seen.has(id) ? 'duplicate_target'
      : readFreeActionState(save).settled[key] ? 'replayed'
      : unaffectedReason(save, id) || (offScene(id) ? 'absent' : pendingGrantFor(save, id) ? 'beat_taken' : sharedExperiencePending(save, id) ? 'author_pending' : undefined);
    if (reason) { noteJudgeStat(save, `model_add_${reason}`, id); pool.rejected.push({ command, reason }); continue; }
    seen.add(id);
    noteSettled(writableFreeActionState(save), key, { facts: [], resultKey: `add${Number((command as { value?: unknown }).value) || 0}` });
    pool.commands.push(command);
  }
  return pool;
}
