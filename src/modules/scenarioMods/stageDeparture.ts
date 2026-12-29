/**
 * 跨关启程按钮的展示层。
 * runtime.ts 的 getStageDepartureOffer 给的是通用文案；某一关的启程在剧情里不是「上路」时（如南荒随弥骨进峒后去住处安顿），
 * 由该关 stageMeta 的 presentation.departureLabel 换掉显示的文字。只换文字：能不能启程、去哪一关仍由 runtime.ts 决定。
 * 按钮、任务目标、玩家打字匹配都从这里取，三处文字一致。
 */
import type { SaveData } from '@/types/game';
import { CONTENT_PACKS } from '../contentPacks';
import { stageMetaOf } from '../contentPacks/stageMeta';
import { getStageDepartureOffer as runtimeDepartureOffer, type ScenarioStageDepartureOffer } from './runtime';

export function getStageDepartureOffer(saveData: SaveData): ScenarioStageDepartureOffer | null {
  const offer = runtimeDepartureOffer(saveData);
  if (!offer) return null;
  const stageId = (saveData as any)?.世界?.状态?.剧本模组?.modId;
  const label = stageMetaOf(CONTENT_PACKS.stageMeta || [], stageId)?.presentation?.departureLabel;
  return label ? { ...offer, label } : offer;
}

/** 本关换了启程文字时，runtime.ts 原来的通用文案：玩家照旧文案手打仍算本地精确匹配（换字之前就认，不因换字失效）。没换字返回空。 */
export function replacedDepartureLabels(saveData: SaveData): string[] {
  const generic = runtimeDepartureOffer(saveData)?.label;
  return generic && getStageDepartureOffer(saveData)?.label !== generic ? [generic] : [];
}
