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
 * 作者这一拍已经动过、或者这一拍完成的事件还有共历加分等着发的人，裁判档位让位；之后模型 add 再过同一本账（gateModelAffinityAdd）。
 * 需要掷骰或确认的行动，识别那一回合不发叙事请求，收集到的档位留在存档里，确认后的那一回合才走到校验链结算。
 *
 * 裁判覆盖边界：这一拍只要进了裁判路径（发过行动识别请求），旧的模型 add 就关掉——不看有没有拿到有效档位；
 * 空数组、缺字段、依据不合格、请求失败都不回退加分，只记统计（runtime.affinityJudge.stats）。没进裁判路径的拍（快路径、试玩范围外的存档）照旧走模型 add。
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
import { affinityBeatTaken, noteSettled, readFreeActionState, runtimeOf, writableFreeActionState } from './freeAction/state';
import { freeActionRosterOf, squash, type AffinityImpact, type ImpactDiscard } from './freeAction/ticket';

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
  /** 已在校验链里处理过（结算、关旧通道）；之后别的入口再跑校验链不把它当成「这一拍」。 */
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
  (runtime.affinityJudge ||= {}).beat = { receiptId: receiptOf(turn, playerText), turn, status: judged.status, impacts: judged.impacts.map(item => ({ ...item })) };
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

/** 这一拍这个人有没有被更高一级的来路占住：账上本拍已动过（作者事件、自由行动票），或作者的共历加分等着发。 */
function takenByAuthor(save: SaveData, characterId: string, sinceTurn: number): string | undefined {
  const ledger = readFreeActionState(save).affinityTurn[characterId];
  if ((typeof ledger === 'number' && ledger >= sinceTurn) || affinityBeatTaken(save, characterId, getNarrativeTurn(save))) return 'beat_taken';
  return sharedExperiencePending(save, characterId) ? 'author_pending' : undefined;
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
  if (!beat || beat.done) return { entered: false, rows: [] };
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
  if (recordedDead(runtime, id.split('.').pop()!)) return skip(impact, 'dead');
  if (authoritativeAbsentCharacterIds(runtime).includes(id) || !freeActionRosterOf(save).some(entry => entry.id === id)) return skip(impact, 'absent');
  const taken = takenByAuthor(save, id, beat.turn);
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
  const state = writableFreeActionState(save);
  state.affinityTurn[id] = turn;
  if (shaped.delta > 0) state.repeatLedger[group] = { count: Math.min(used + 1, cfg.repeat.factors.length), since };
  state.log.push({ key, turn, actionClass: 'judge', variant: `tier${impact.tier}`, targetId: id, delta: to - from });
  noteSettled(state, key, { facts: [], resultKey: `tier${impact.tier}` });
  (runtime.pendingLineAffinityGrants ||= []).push({ characterId: id, from, to, weightId: `judge.tier${impact.tier}`, receiptId: key, name: name || id });
  noteJudgeStat(save, 'applied', id);
  return { id, tier: impact.tier, applied: true, from, to };
}

/**
 * 模型 add 过同一本账。返回拒绝原因；放行返回 undefined。只看 `社交.关系.<人>.好感度` 的 add，别的指令不管。
 * - 这一拍进了裁判路径：一律拒（closed_by_judge），不看裁判有没有给出有效档位；
 * - 没进裁判路径（旧通道）：这个人本拍已被作者事件动过（好感变化流里挂着）、或作者的共历加分等着发，拒；否则放行。
 * 放行的模型 add 不在账上占位：它排在最后，占了位会让随后才跑的作者共历加分被跳过。单回合净变化与上限仍由命令门（createAffinityCommandGate）钳制。
 */
export function gateModelAffinityAdd(save: SaveData, command: unknown, judgeEntered: boolean): string | undefined {
  const cmd = command as { action?: unknown; key?: unknown } | null;
  if (!cmd || typeof cmd !== 'object' || cmd.action !== 'add' || typeof cmd.key !== 'string') return undefined;
  const tokens = splitRecordPath(cmd.key);
  if (tokens[0] !== '社交' || tokens[1] !== '关系' || tokens.length !== 4 || tokens[3] !== '好感度') return undefined;
  const reject = (reason: string, id: string): string => { noteJudgeStat(save, `model_add_${reason}`, id); return reason; };
  const id = resolveRelationshipId(save as any, tokens[2], runtimeOf(save)?.canon?.characters || []) || tokens[2];
  if (judgeEntered) return reject('closed_by_judge', id);
  const runtime = runtimeOf(save);
  if (!runtime) return undefined;
  // 旧通道不比回合号：校验链跑在叙事入史之后，本拍作者写的账记在上一个回合号上，和上一拍末尾的共历加分分不开；
  // 本拍作者动过的人都还挂在待发的好感变化流里（引擎回合末才清），看它就够。
  if (((runtime.pendingLineAffinityGrants as Array<{ characterId?: string }> | undefined) || []).some(grant => grant.characterId === id)) return reject('beat_taken', id);
  return sharedExperiencePending(save, id) ? reject('author_pending', id) : undefined;
}
