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
import { relationshipOf } from './ledger/affinityIdentity';
import { JOINED_RELATION_RE, affirmsRelation, claimsIntimateTitle, upgradeAcquaintance, withoutTitleClaims, type AcquaintanceLedger } from './acquaintanceLedger';

/** 人物线确认事件留的回执带 textId／lineId／eventId／receiptId；开局前既定的初始关系留的回执带 initialStageId。 */
export interface LineRelationLabelReceipt { label: string; atTurn: number; textId?: string; lineId?: string; eventId?: string; receiptId?: string; initialStageId?: string }
export type LineRelationLabelLedger = Record<string, LineRelationLabelReceipt>;

const ledgerOf = (runtime: unknown): LineRelationLabelLedger | undefined => {
  const ledger = (runtime as { lineRelationLabels?: unknown } | undefined)?.lineRelationLabels;
  return ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger as LineRelationLabelLedger : undefined;
};

/**
 * 每人只留最近一条：人物线后一阶段的确认事件改写名分时，以后写的为准。
 * 确认过的标签表明已归入时，相识账本同时记「已归入」（账本自己的同步不凭名分词记，见 acquaintanceLedger.syncAcquaintanceLedger）。
 */
export function noteLineRelationLabel(runtime: unknown, characterId: string, receipt: LineRelationLabelReceipt, name?: string): void {
  const rt = runtime as { lineRelationLabels?: LineRelationLabelLedger; acquaintances?: AcquaintanceLedger; modId?: string };
  (ledgerOf(rt) || (rt.lineRelationLabels = {}))[characterId] = receipt;
  if (name && affirmsRelation(receipt.label, JOINED_RELATION_RE)) {
    upgradeAcquaintance(rt.acquaintances ||= {}, { characterId, name, kind: 'joined', atStageId: rt.modId, atEventId: receipt.eventId, atWorldTurn: receipt.atTurn });
  }
}

const rawLabelOf = (save: SaveData, characterId: string): unknown =>
  (relationshipOf(save as any, characterId)?.profile as { 与玩家关系?: unknown } | undefined)?.与玩家关系;

/** 这条标签是否就是这个人的确认回执写下的那一条（逐字相同才算，不去空白）。 */
export function relationLabelMatchesReceipt(runtime: unknown, characterId: string, label: unknown): boolean {
  const receipt = ledgerOf(runtime)?.[characterId];
  return Boolean(receipt) && typeof label === 'string' && label === receipt!.label;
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
