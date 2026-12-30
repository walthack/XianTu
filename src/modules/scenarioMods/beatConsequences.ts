/**
 * 拍后果表（方案 C，用户 2026-12-10 22:01 批）：事件数据里用 `consequences` 声明「这一拍完成后要结算什么」，这里按种类分给处理器。
 * runtime.ts 的动作结算只调一次 settleBeatConsequences；加一种新后果 = 在 BEAT_CONSEQUENCE_HANDLERS 加一个处理器，并在检查器登记，不再动冻结文件。
 *
 * - relationLabel：改人物关系标签，如「陌生人」→「被救」。亲密名分不许从这里发（名分只由人物线确认事件写入）。
 * - affinityGrant（2026-12-27，人物关系与好感跨关方案第 3 步）：这一拍完成时给点名的人物加一档好感，见 AffinityGrantConsequence。
 *   这只是机制：哪些拍、给谁、给哪一档由国家线关键大事清单定，清单用户还没定，内置关一条都没挂。
 * - 每条后果可带 when（现成的条件写法）、actionId、outcome 三种过滤；都不写就是「这一拍完成即生效」。
 * - 每条结算一次，回执记在 runtime.beatConsequenceReceipts（切关时带着走）。条件不成立也记回执：以后读档不回头补。
 * - 普通处理器出错只记日志。publicResult 单独核验真实结拍动作，失败抛出技术错误。
 */
import { checkResultFields } from '../contentPacks/publicResults';
import { settlePublicResult } from './publicResults';
import type { SaveData } from '@/types/game';
import type { ScenarioCondition, ScenarioModEvent } from './schema';
import type { RuntimeState } from './runtime';
import { relationshipOf } from './ledger/affinityIdentity';
import { NON_TITLE_JOINED_RE, claimsCurrentRelation, claimsIntimateTitle } from './acquaintanceLedger';
import { applyPartyLeaveRecord } from './partyRejoinActions';
import { debugLog } from '../diagnostics/debugLog';
import { getNarrativeTurn } from '@/utils/actionGate';
import { affinityCapFor } from './affinityCaps';
import { settleAffinityDelta } from './characterPhases';
import { affinityBeatTaken, writableFreeActionState } from './freeAction/state';
import { authoritativeAbsentCharacterIds } from './presence';
import { GAME_NUMBERS } from '../sceneModule/numbers';

export interface BeatConsequence {
  kind: string;
  /** 全部成立才生效；按结算那一刻的存档判。 */
  when?: ScenarioCondition[];
  /** 只在走这个动作完成时生效。 */
  actionId?: string;
  /** 只在这个结果下生效；不写按 success。 */
  outcome?: string;
  [field: string]: unknown;
}

export interface BeatConsequenceReceipt { status: 'applied' | 'skipped'; reason?: string; atTurn: number; source: 'action' | 'load' }
export interface BeatConsequenceOptions {
  /** 'load'＝读档时按已完成的拍补；补的时候不知道当时走了哪个动作，带 actionId 过滤的后果不补。 */
  source?: 'action' | 'load';
}
interface Context { save: SaveData; runtime: RuntimeState; event: ScenarioModEvent; source: 'action' | 'load' }
type Handler = {
  /** 内容检查：返回问题说明，没问题返回 undefined。 */
  check: (consequence: BeatConsequence, known: { characterIds: ReadonlySet<string> }) => string | undefined;
  /** 返回没写成的原因；写成了返回 undefined。 */
  apply: (consequence: BeatConsequence, context: Context) => string | undefined;
};

/**
 * 国家线关键大事加好感（一拍一份清单，取代这一拍的一刀切共历加分）：
 *   { "kind": "affinityGrant", "characterId": "…", "grade": "critical" }
 * - grade 是档位名，数值取 game-numbers 的 affinity.eventGrant[grade]；事件数据里不写裸数字。现有档位只有共历加分沿用的
 *   critical／normal 两档，要加档位就在数值表里加键，这里不用改。
 * - 只在玩家亲手走完这一拍时结算（runtime 的结构化动作完成）；读档补结算（source='load'）一律不补发，旧档不追补历史好感。
 * - 这个人此刻权威不在场（presence.authoritativeAbsentCharacterIds）不加；requirePresent: false 可关掉这一条。
 * - 与自由行动、人物线拍、共历加分共用「同一拍同一人只动一次」。bypassWindow 只跳过阶段区间，保留人物静态上限和全局范围。
 * - 写成与否都记回执（beatConsequenceReceipts，切关带走），不重发；变化进玩家可见的好感变化流（pendingLineAffinityGrants）。
 * - 可叠 when／actionId／outcome 三种过滤（同其他后果）。
 * 挂了 affinityGrant 的拍，这一拍的一刀切共历加分不再另发（见 settleBeatConsequences）：清单里点了谁就给谁，没点的不给。
 * 回执键带数组下标：一拍的 consequences 只能在末尾追加，不能重排或中间插入。
 */
export interface AffinityGrantConsequence extends BeatConsequence {
  kind: 'affinityGrant';
  characterId: string;
  grade: string;
  requirePresent?: boolean;
  bypassWindow?: boolean;
}

const affinityGrades = (): Record<string, unknown> => GAME_NUMBERS.affinity.eventGrant as Record<string, unknown>;
const affinityGradeValue = (grade: unknown): number | undefined => {
  const value = typeof grade === 'string' && Object.hasOwn(affinityGrades(), grade) ? affinityGrades()[grade] : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

/** 读档补关系标签时，只有标签还是这些「没人写过」的值才补，免得盖掉之后剧情里已经变了的关系。 */
const UNSET_RELATION_LABELS = new Set(['', '陌生人']);

// 国家线在内容检查和实际执行时都禁发名分及肯定归属（含主仆）。否定、过去式不算。
function forbiddenRelation(label: unknown) {
  if (claimsIntimateTitle(label)) return 'intimate_title_not_allowed';
  if (claimsCurrentRelation(label, NON_TITLE_JOINED_RE)) return 'joined_relation_not_allowed';
  return undefined;
}

export const BEAT_CONSEQUENCE_HANDLERS: Record<string, Handler> = {
  relationLabel: {
    check: (c, known) => {
      if (typeof c.characterId !== 'string' || !known.characterIds.has(c.characterId)) return `unknown character "${String(c.characterId)}"`;
      if (typeof c.relation !== 'string' || !c.relation.trim()) return 'relation must be a non-empty string';
      // 表明「已归属」的标签会放开好感上限、算作已入伙（affinityCaps／acquaintanceLedger），不能靠这条后果顺带发出去。
      const reason = forbiddenRelation(c.relation);
      if (reason === 'joined_relation_not_allowed') return `relation "${c.relation}" reads as joined/settled; it would lift affinity caps`;
      // 国家线的拍不发亲密名分（规则库 R-033 2026-12-25、R-087）：名分只由独立人物线的确认事件写入（人物线效果 relationLabel）。
      if (reason) return `relation "${c.relation}" claims an intimate title; only character-line confirmation beats may write one`;
      return undefined;
    },
    apply: (c, { save, source }) => {
      // 结算时再拦一次：检查器只管内置内容，存档里烘焙的旧事件、外部模组的数据不一定过过检查。
      if (typeof c.relation !== 'string' || !c.relation.trim()) return 'invalid_relation';
      const reason = forbiddenRelation(c.relation);
      if (reason) return reason;
      const profile = relationshipOf(save as any, String(c.characterId))?.profile as { 与玩家关系?: unknown } | undefined;
      if (!profile) return 'no_relationship_record';
      if (source === 'load' && !UNSET_RELATION_LABELS.has(String(profile.与玩家关系 ?? ''))) return 'label_already_changed';
      profile.与玩家关系 = c.relation;
      return undefined;
    },
  },
  affinityGrant: {
    check: (c, known) => {
      if (typeof c.characterId !== 'string' || !known.characterIds.has(c.characterId)) return `unknown character "${String(c.characterId)}"`;
      if (affinityGradeValue(c.grade) === undefined) return `unknown affinity grade "${String(c.grade)}" (use a key of affinity.eventGrant: ${Object.keys(affinityGrades()).join(', ')})`;
      if (c.requirePresent !== undefined && typeof c.requirePresent !== 'boolean') return 'requirePresent must be a boolean';
      return undefined;
    },
    apply: (c, { save, runtime, event, source }) => {
      if (source === 'load') return 'no_backfill_on_load';
      const delta = affinityGradeValue(c.grade);
      if (delta === undefined) return 'unknown_grade';
      const id = String(c.characterId);
      const npc = relationshipOf(save as any, id)?.profile as { 好感度?: unknown; 与玩家关系?: unknown; 名字?: unknown } | undefined;
      if (!npc) return 'no_relationship_record';
      if (c.requirePresent !== false && authoritativeAbsentCharacterIds(runtime as any).includes(id)) return 'absent';
      const turn = getNarrativeTurn(save);
      if (affinityBeatTaken(save, id, turn)) return 'beat_taken';
      const from = Number(npc.好感度) || 0;
      const name = typeof npc.名字 === 'string' ? npc.名字 : undefined;
      const staticCap = affinityCapFor(id, typeof npc.与玩家关系 === 'string' ? npc.与玩家关系 : undefined, name, runtime)?.cap;
      const { to, bound } = settleAffinityDelta(save, id, from, delta, { staticCap, bypassWindow: c.bypassWindow === true });
      if (to === from) return bound ? `at_${bound}` : 'no_change';
      npc.好感度 = to;
      writableFreeActionState(save).affinityTurn[id] = turn;
      const rt = runtime as { pendingLineAffinityGrants?: unknown[] };
      (rt.pendingLineAffinityGrants ||= []).push({ characterId: id, name: name || id, from, to, ...(bound && { bound }), eventId: event.id, eventName: event.name });
      return undefined;
    },
  },
};

/** 内容检查器用：一拍的后果声明有没有写错。 */
export function checkBeatConsequence(consequence: unknown, known: { characterIds: ReadonlySet<string> }): string | undefined {
  if (!consequence || typeof consequence !== 'object' || Array.isArray(consequence)) return 'consequence must be an object';
  const c = consequence as BeatConsequence;
  if (c.kind === 'publicResult') return checkResultFields(c);
  const handler = typeof c.kind === 'string' ? BEAT_CONSEQUENCE_HANDLERS[c.kind] : undefined;
  if (!handler) return `consequence kind not implemented: ${String(c.kind)}`;
  if (c.bypassWindow !== undefined && (c.kind !== 'affinityGrant' || typeof c.bypassWindow !== 'boolean')) return 'bypassWindow must be boolean on affinityGrant only';
  if (c.actionId !== undefined && typeof c.actionId !== 'string') return 'actionId must be a string';
  if (c.outcome !== undefined && !['success', 'partial', 'failure'].includes(String(c.outcome))) return 'outcome must be success, partial or failure';
  return handler.check(c, known);
}

function receiptsOf(runtime: RuntimeState): Record<string, BeatConsequenceReceipt> {
  const rt = runtime as { beatConsequenceReceipts?: Record<string, BeatConsequenceReceipt> };
  return (rt.beatConsequenceReceipts && typeof rt.beatConsequenceReceipts === 'object') ? rt.beatConsequenceReceipts : (rt.beatConsequenceReceipts = {});
}

/** 一拍完成后结算它声明的后果。conditionMet 由调用方给（runtime 的条件求值，这里不反向引入 runtime）。返回这次写成了几条。 */
export function settleBeatConsequences(
  save: SaveData, runtime: RuntimeState, event: ScenarioModEvent, actionId: string | undefined, outcome: string,
  conditionMet: (condition: ScenarioCondition) => boolean,
  options: BeatConsequenceOptions = {},
): number {
  if (options.source !== 'load') applyPartyLeaveRecord(runtime, event);
  const list = (event as { consequences?: BeatConsequence[] }).consequences;
  const source = options.source || 'action';
  // 公开结果是后续判档依据，按业务键一次结算，不能由下方的通用 catch 吞掉错误。
  let applied = source === 'action' ? settlePublicResult(runtime, event, actionId, outcome) : 0;
  if (!Array.isArray(list) || !list.length) return applied;
  // 这一拍有自己的好感清单：登记成「共历好感已结算」，一刀切的共历加分（runtime 的 settleSharedExperienceAffinity）不再另发。
  // 与人物线拍同一做法（questLineEffects）。数组不存在＝旧档还没首次登记，留给那边按「只登记不补发」处理，不在这里建。
  if (source === 'action' && list.some(consequence => consequence?.kind === 'affinityGrant')) {
    const granted = (runtime as { affinityGrantedEventIds?: unknown }).affinityGrantedEventIds;
    if (Array.isArray(granted) && !granted.includes(event.id)) granted.push(event.id);
  }
  list.forEach((consequence, index) => {
    if (consequence?.kind === 'publicResult') return;
    try {
      const receipts = receiptsOf(runtime), key = `${event.id}#${index}:${consequence.kind}`;
      if (receipts[key]) return;
      if ((consequence.outcome || 'success') !== outcome) return;
      if (consequence.actionId !== undefined && (source === 'load' || consequence.actionId !== actionId)) return;
      const receipt = (status: 'applied' | 'skipped', reason?: string) => {
        receipts[key] = { status, ...(reason ? { reason } : {}), atTurn: Math.max(0, Number(runtime.worldTurn) || 0), source };
      };
      if (!(consequence.when || []).every(conditionMet)) return receipt('skipped', 'when_not_met');
      const handler = BEAT_CONSEQUENCE_HANDLERS[consequence.kind];
      if (!handler) throw Error(`consequence kind not implemented: ${consequence.kind}`);
      const failure = handler.apply(consequence, { save, runtime, event, source });
      receipt(failure ? 'skipped' : 'applied', failure);
      if (!failure) applied++;
      debugLog('story', `拍后果 ${consequence.kind}：${failure ? `没写（${failure}）` : '已写'}`, { eventId: event.id, index, source });
    } catch (error) { // lcq-allow: 后果写坏了不该挡住这一拍完成；已记调试日志
      debugLog('story', `拍后果结算出错（不挡这一拍完成）：${error instanceof Error ? error.message : String(error)}`, { eventId: event.id, index, source });
    }
  });
  return applied;
}
