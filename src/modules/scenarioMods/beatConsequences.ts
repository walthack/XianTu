/**
 * 拍后果表（方案 C，用户 2026-12-10 22:01 批）：事件数据里用 `consequences` 声明「这一拍完成后要结算什么」，这里按种类分给处理器。
 * runtime.ts 的动作结算只调一次 settleBeatConsequences；加一种新后果 = 在 BEAT_CONSEQUENCE_HANDLERS 加一个处理器，并在检查器登记，不再动冻结文件。
 *
 * - 这次只实现一种：relationLabel（改人物关系标签，如「陌生人」→「被救」）。
 * - 每条后果可带 when（现成的条件写法）、actionId、outcome 三种过滤；都不写就是「这一拍完成即生效」。
 * - 每条结算一次，回执记在 runtime.beatConsequenceReceipts（切关时带着走）。条件不成立也记回执：以后读档不回头补。
 * - 处理器出错只记日志，不挡这一拍完成。
 */
import type { SaveData } from '@/types/game';
import type { ScenarioCondition, ScenarioModEvent } from './schema';
import type { RuntimeState } from './runtime';
import { relationshipOf } from './ledger/affinityIdentity';
import { JOINED_RELATION_RE, claimsIntimateTitle } from './acquaintanceLedger';
import { applyPartyLeaveRecord } from './partyRejoinActions';
import { debugLog } from '../diagnostics/debugLog';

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

/** 读档补关系标签时，只有标签还是这些「没人写过」的值才补，免得盖掉之后剧情里已经变了的关系。 */
const UNSET_RELATION_LABELS = new Set(['', '陌生人']);

export const BEAT_CONSEQUENCE_HANDLERS: Record<string, Handler> = {
  relationLabel: {
    check: (c, known) => {
      if (typeof c.characterId !== 'string' || !known.characterIds.has(c.characterId)) return `unknown character "${String(c.characterId)}"`;
      if (typeof c.relation !== 'string' || !c.relation.trim()) return 'relation must be a non-empty string';
      // 表明「已归属」的标签会放开好感上限、算作已入伙（affinityCaps／acquaintanceLedger），不能靠这条后果顺带发出去。
      if (JOINED_RELATION_RE.test(c.relation)) return `relation "${c.relation}" reads as joined/settled; it would lift affinity caps`;
      // 国家线的拍不发亲密名分（规则库 R-033 2026-12-25、R-087）：名分只由独立人物线的确认事件写入（人物线效果 relationLabel）。
      if (claimsIntimateTitle(c.relation)) return `relation "${c.relation}" claims an intimate title; only character-line confirmation beats may write one`;
      return undefined;
    },
    apply: (c, { save, source }) => {
      // 结算时再拦一次：检查器只管内置内容，存档里烘焙的旧事件、外部模组的数据不一定过过检查。
      if (claimsIntimateTitle(c.relation)) return 'intimate_title_not_allowed';
      const profile = relationshipOf(save as any, String(c.characterId))?.profile as { 与玩家关系?: unknown } | undefined;
      if (!profile) return 'no_relationship_record';
      if (source === 'load' && !UNSET_RELATION_LABELS.has(String(profile.与玩家关系 ?? ''))) return 'label_already_changed';
      profile.与玩家关系 = c.relation;
      return undefined;
    },
  },
};

/** 内容检查器用：一拍的后果声明有没有写错。 */
export function checkBeatConsequence(consequence: unknown, known: { characterIds: ReadonlySet<string> }): string | undefined {
  if (!consequence || typeof consequence !== 'object' || Array.isArray(consequence)) return 'consequence must be an object';
  const c = consequence as BeatConsequence;
  const handler = typeof c.kind === 'string' ? BEAT_CONSEQUENCE_HANDLERS[c.kind] : undefined;
  if (!handler) return `consequence kind not implemented: ${String(c.kind)}`;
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
  if (!Array.isArray(list) || !list.length) return 0;
  const source = options.source || 'action';
  let applied = 0;
  list.forEach((consequence, index) => {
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
