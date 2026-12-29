/**
 * 人物卡可见状态与所持信物（用户 2026-12-29 定，规则库 R-091）。
 * - 可见状态：规则表 player-ledger-rules.json 的 characterCardStates，「该事件完成后这个人物的人物卡上显示这条状态」。
 *   由编年史现算（口径同 done.*：orderedDoneEventIds），不加存档字段，旧档不用迁移。账本条件 cardState.<id> 读这里。
 * - 所持信物：玩家背包里现有、物品表 keepsakeOf 指向此人的物品名。
 * 玩家人物卡（RelationshipNetworkPanel）与发给模型的角色卡（npcCardLayer）共用这里的取数。
 */
import { catalogItem } from './entityCatalog';
import { inventoryItemEntries } from './itemPresentation';
import { orderedDoneEventIds, playerLedgerRules, type CharacterCardStateRule } from './playerLedgerRules';

export function characterCardStateRules(): CharacterCardStateRule[] {
  return playerLedgerRules().characterCardStates ?? [];
}

/** cardState.<id> 的读值：规则里没有这个 id 为 undefined，否则＝对应事件是否已完成。 */
export function cardStateHolds(id: string, runtime: unknown): boolean | undefined {
  const rule = characterCardStateRules().find(state => state.id === id);
  if (!rule) return undefined;
  return !!runtime && orderedDoneEventIds(runtime).includes(rule.eventId);
}

/** 该人物已成立的可见状态 label（规则表顺序）。 */
export function visibleCardStates(characterId: string, runtime: unknown): string[] {
  const rules = characterCardStateRules().filter(state => state.characterId === characterId);
  if (!rules.length || !runtime) return [];
  const done = new Set(orderedDoneEventIds(runtime));
  return rules.filter(state => done.has(state.eventId)).map(state => state.label);
}

/** 玩家背包里现有、keepsakeOf 指向此人的物品名。 */
export function keepsakesHeldFor(characterId: string, save: unknown): string[] {
  const items = (save as { 角色?: { 背包?: { 物品?: unknown } } } | null | undefined)?.角色?.背包?.物品;
  return inventoryItemEntries(items)
    .filter(([key, item]) => Number(item.数量) > 0 && catalogItem(item.物品ID || key)?.keepsakeOf === characterId)
    .map(([key, item]) => item.名称 || catalogItem(item.物品ID || key)?.name || key);
}

/** 人物卡上要加的两行；都没有时两样都是空数组（整行不显示）。 */
export function characterCardExtras(save: unknown, characterId: string | undefined | null): { states: string[]; keepsakes: string[] } {
  if (!characterId) return { states: [], keepsakes: [] };
  const runtime = (save as { 世界?: { 状态?: { 剧本模组?: unknown } } } | null | undefined)?.世界?.状态?.剧本模组;
  return { states: visibleCardStates(characterId, runtime), keepsakes: keepsakesHeldFor(characterId, save) };
}
