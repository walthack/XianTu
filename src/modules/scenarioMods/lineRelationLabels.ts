/**
 * 人物线写下的关系名分回执（规则库 R-033 2026-12-25「好感与名分独立双轴」、R-087）。
 *
 * 亲密名分只由独立人物线的确认事件写入（人物线效果 relationLabel，见 questLineEffects.ts）。写入时在
 * runtime.lineRelationLabels 留一条回执：谁、写成了什么、哪条线哪一拍。回执是玩家历史，切关、地图入口往返都带着走。
 *
 * 回执只回答一件事：「存档里这个人现在的关系标签，是不是人物线确认过的」。
 * 它不回头改标签——之后玩家或剧情把标签改成别的，回执还在，但标签对不上，就不再算数。
 */
import type { SaveData } from '@/types/game';
import { relationshipOf } from './ledger/affinityIdentity';

export interface LineRelationLabelReceipt { label: string; textId: string; lineId: string; eventId: string; receiptId: string; atTurn: number }
export type LineRelationLabelLedger = Record<string, LineRelationLabelReceipt>;

const ledgerOf = (runtime: unknown): LineRelationLabelLedger | undefined => {
  const ledger = (runtime as { lineRelationLabels?: unknown } | undefined)?.lineRelationLabels;
  return ledger && typeof ledger === 'object' && !Array.isArray(ledger) ? ledger as LineRelationLabelLedger : undefined;
};

/** 每人只留最近一条：人物线后一阶段的确认事件改写名分时，以后写的为准。 */
export function noteLineRelationLabel(runtime: unknown, characterId: string, receipt: LineRelationLabelReceipt): void {
  const rt = runtime as { lineRelationLabels?: LineRelationLabelLedger };
  (ledgerOf(rt) || (rt.lineRelationLabels = {}))[characterId] = receipt;
}

/** 这个人现在的关系标签是否就是人物线确认事件写下的那一条（逐字相同才算）。 */
export function relationLabelConfirmedByLine(save: SaveData, characterId: string): boolean {
  const receipt = ledgerOf((save as any)?.世界?.状态?.剧本模组)?.[characterId];
  if (!receipt) return false;
  const label = (relationshipOf(save as any, characterId)?.profile as { 与玩家关系?: unknown } | undefined)?.与玩家关系;
  return typeof label === 'string' && label.trim() === receipt.label.trim();
}
