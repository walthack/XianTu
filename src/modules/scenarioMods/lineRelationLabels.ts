/**
 * 关系名分的确认回执与有效关系标签（规则库 R-033 2026-12-25「好感与名分独立双轴」、R-087）。
 *
 * 亲密名分只有两个合法来源，写入时都在 runtime.lineRelationLabels 留一条回执：
 *   - 独立人物线的确认事件（人物线效果 relationLabel，见 questLineEffects.ts）：谁、写成了什么、哪条线哪一拍；
 *   - R-087 唯一例外——开局前就已成立、不依赖玩家选择的既定初始关系：关卡预填关系标了 establishedBeforeStart 的，
 *     建档（或连续游玩中此人第一次登记）时留一条初始回执（见 strictInitializer.ts）。
 * 回执是玩家历史，切关、地图入口往返都带着走。
 *
 * 「原文存在」和「已确认可解锁」是两件事：
 *   - 存档里 `与玩家关系` 的原文、好感、记忆一律不动，不删不改；
 *   - 这条原文算不算名分确立，只看回执：标签与回执**逐字相同**才算确认。之后玩家或剧情把标签改成别的，回执还在，但对不上，就不再算数；
 *   - 没确认的名分不授予任何身份：不算名分确立、不放亲密称呼、不当作当前关系写进提示词。
 * 两路提示词（storyContext、npcCardLayer）、关系门禁（relationStanding）、切关（strictInitializer）、旧档投影（legacyRelationText）
 * 都用这里的 relationLabelConfirmed／effectiveRelationLabel 判，不各写一份。
 */
import type { SaveData } from '@/types/game';
import { QUEST_LINES, LINE_RESOURCES, completionReceipts, type LineState } from './questLines';
import { relationshipOf } from './ledger/affinityIdentity';
import { JOINED_RELATION_RE, affirmsRelation, claimsIntimateTitle, upgradeAcquaintance, withoutTitleClaims, type AcquaintanceLedger } from './acquaintanceLedger';

/** 人物线确认事件留的回执带 textId／lineId／eventId／receiptId；开局前既定的初始关系留的回执带 initialStageId。 */
type LineSource = { textId: string; lineId: string; eventId: string; receiptId: string; initialStageId?: never };
type InitialSource = { initialStageId: string; characterId: string; establishedBeforeStart: true; eventId?: never };
export type LineRelationLabelReceipt = { label: string; atTurn: number } & (LineSource | InitialSource);
type Evidence = {
  modId?: string;
  canon?: { playerRelationships?: { characterId: string; relation: string; establishedBeforeStart?: boolean }[] };
  questLineState?: LineState;
  chronicle?: { type: string; stageId?: string }[];
};
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

/** 账本由旧存档反序列化，不能仅凭 TS 类型或相同标签授予权限。 */
function validReceipt(rt: Evidence, id: string, receipt: LineRelationLabelReceipt): boolean {
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) || !nonempty(id) || !nonempty(receipt.label)
    || !Number.isSafeInteger(receipt.atTurn) || receipt.atTurn < 0) return false;
  if ('initialStageId' in receipt) {
    if (!nonempty(receipt.initialStageId) || !('characterId' in receipt) || receipt.characterId !== id
      || receipt.establishedBeforeStart !== true || ['lineId', 'textId', 'eventId', 'receiptId'].some(key => key in receipt)) return false;
    // 在签发关核对声明。跨关后新模板不再代表当时的预填，沿用签发时留存的本人证据。
    const declared = rt.canon?.playerRelationships;
    if (rt.modId !== receipt.initialStageId) {
      return Array.isArray(rt.chronicle) && rt.chronicle.some(item => item?.type === 'stage' && item.stageId === receipt.initialStageId);
    }
    return Array.isArray(declared) && declared.some(item =>
      item?.characterId === id && item.establishedBeforeStart === true && item.relation === receipt.label);
  }
  if ('establishedBeforeStart' in receipt || ('characterId' in receipt && receipt.characterId !== id)
    || ![receipt.textId, receipt.lineId, receipt.eventId, receipt.receiptId].every(nonempty)) return false;
  // 只承认该线主人在这一拍、该动作实际可写的文本，并与已完成拍的回执交叉验证。
  const line = QUEST_LINES.find(item => item.id === receipt.lineId);
  if (line?.kind !== 'character' || !line.ownerCharacterIds.includes(id)) return false;
  const beat = line.beats.find(item => item.eventId === receipt.eventId);
  if (!beat) return false;
  const done = rt.questLineState?.receipts?.[beat.id];
  if (done?.outcome !== 'success' || done.turn !== receipt.atTurn || done.receiptId !== receipt.receiptId) return false;
  const action = completionReceipts(beat).map(item => item.eventActionReceipt)
    .find(item => item.eventId === receipt.eventId && receipt.receiptId === `line.${item.eventId}.${item.actionId}`);
  if (!action || (LINE_RESOURCES.texts as Record<string, string>)[receipt.textId] !== receipt.label) return false;
  return [...beat.onComplete, ...(beat.byAction?.[action.actionId] || [])].some(effect =>
    effect.kind === 'relationLabel' && effect.actorId === id && effect.textId === receipt.textId);
}
export type LineRelationLabelLedger = Record<string, LineRelationLabelReceipt>;

const ledgerOf = (runtime: unknown): LineRelationLabelLedger | undefined => {
  const ledger = (runtime as { lineRelationLabels?: unknown } | undefined)?.lineRelationLabels;
  return ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger as LineRelationLabelLedger : undefined;
};

/**
 * 每人只留最近一条：人物线后一阶段的确认事件改写名分时，以后写的为准。
 * 确认过的标签表明已归入时，相识账本同时记「已归入」（账本自己的同步不凭名分词记，见 acquaintanceLedger.syncAcquaintanceLedger）。
 */
export function noteLineRelationLabel(runtime: unknown, characterId: string, receipt: LineRelationLabelReceipt, name?: string, pendingState?: LineState): void {
  const rt = runtime as { lineRelationLabels?: LineRelationLabelLedger; acquaintances?: AcquaintanceLedger; modId?: string };
  (ledgerOf(rt) || (rt.lineRelationLabels = {}))[characterId] = receipt;
  if (name && validReceipt(pendingState ? { questLineState: pendingState } : rt, characterId, receipt) && affirmsRelation(receipt.label, JOINED_RELATION_RE)) {
    upgradeAcquaintance(rt.acquaintances ||= {}, { characterId, name, kind: 'joined', atStageId: rt.modId, atEventId: receipt.eventId, atWorldTurn: receipt.atTurn });
  }
}

const rawLabelOf = (save: SaveData, characterId: string): unknown =>
  (relationshipOf(save as any, characterId)?.profile as { 与玩家关系?: unknown } | undefined)?.与玩家关系;

/** 这条标签是否就是这个人的确认回执写下的那一条（逐字相同才算，不去空白）。 */
export function relationLabelMatchesReceipt(runtime: unknown, characterId: string, label: unknown): boolean {
  const ledger = ledgerOf(runtime);
  if (!ledger || !Object.hasOwn(ledger, characterId)) return false;
  const receipt = ledger[characterId];
  return typeof label === 'string' && label === receipt?.label && validReceipt(runtime as Evidence, characterId, receipt);
}

/** 这个人现在的关系标签是否有确认回执（人物线确认事件，或开局前既定的初始关系）。 */
export function relationLabelConfirmed(save: SaveData, characterId: string): boolean {
  return relationLabelMatchesReceipt((save as any)?.世界?.状态?.剧本模组, characterId, rawLabelOf(save, characterId));
}

/**
 * 有效关系标签：这条标签里**现在算数**的部分。没有声称名分的、确认过的，原文返回；
 * 声称名分而没有确认回执的，去掉声称名分的那几段（「下属/情人」→「下属」，「正妻」→ 空）。存档原文不动。
 */
export function effectiveRelationLabelFrom(runtime: unknown, characterId: string | undefined, label: unknown): string {
  const text = typeof label === 'string' ? label : '';
  if (!claimsIntimateTitle(text) || (characterId && relationLabelMatchesReceipt(runtime, characterId, text))) return text;
  return withoutTitleClaims(text);
}

export function effectiveRelationLabel(save: SaveData, characterId: string): string {
  return effectiveRelationLabelFrom((save as any)?.世界?.状态?.剧本模组, characterId, rawLabelOf(save, characterId));
}
