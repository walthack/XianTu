/**
 * 重要道具（规则库 R-091 重要道具通用规则，用户 2026-12-29 定）：物品表 keyItem: true 的物品不能交易、出售、赠送、丢弃，
 * 剧情里的搜身／抢夺／没收也拿不走。所有会让背包里物品减少的结算处都调 isKeyItem，不各自读定义。
 * 变量调试面板（GameVariableSaveDataSection）是调试工具，不拦。
 */
import { catalogItem } from './entityCatalog';
import { toPath } from 'lodash';
import type { SaveData } from '@/types/game';
import { inventoryItemEntries } from './itemPresentation';

/** 背包里重要道具的说明（与 STORY_ITEM_NOTE 并列）。 */
export const KEY_ITEM_NOTE = '重要道具：不能交易、赠送或丢弃，也不会被人拿走。';

export function isKeyItem(itemId: unknown): boolean {
  return typeof itemId === 'string' && !!itemId && catalogItem(itemId)?.keyItem === true;
}

const INVENTORY_ROOT = ['角色', '背包', '物品'];

/** 背包里所有重要道具：键、物品 id、现有数量。 */
export function heldKeyItems(save: unknown): Array<{ key: string; itemId: string; quantity: number }> {
  const items = (save as { 角色?: { 背包?: { 物品?: unknown } } } | null | undefined)?.角色?.背包?.物品;
  return inventoryItemEntries(items)
    .map(([key, item]) => ({ key, itemId: item.物品ID || key, quantity: Number(item.数量) || 0 }))
    .filter(row => row.quantity > 0 && isKeyItem(row.itemId));
}

/** 载荷沿路径取到 背包.物品 这一层（command 落在祖先容器上时）。 */
function inventoryInPayload(value: unknown, rest: string[]): unknown {
  let node = value;
  for (const token of rest) {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return undefined;
    node = (node as Record<string, unknown>)[token];
  }
  return node;
}

/** 容器里重要道具各自的总数（键为 物品ID，没有就用键；只计数量 > 0）。 */
function keyItemTotals(items: unknown): Map<string, number> {
  const totals = new Map<string, number>();
  for (const [key, item] of inventoryItemEntries(items)) {
    const itemId = item.物品ID || key, quantity = Number(item.数量) || 0;
    if (quantity > 0 && isKeyItem(itemId)) totals.set(itemId, (totals.get(itemId) || 0) + quantity);
  }
  return totals;
}

/** 值（或值里任一层对象）带着的重要道具 物品ID；没有返回 undefined。 */
function carriedKeyItem(value: unknown, depth = 0): string | undefined {
  if (!value || typeof value !== 'object' || depth > 4) return undefined;
  const itemId = (value as { 物品ID?: unknown }).物品ID;
  if (isKeyItem(itemId)) return itemId as string;
  for (const child of Object.values(value as Record<string, unknown>)) {
    const found = carriedKeyItem(child, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** 路径各段：执行器（lodash set/unset）用 _.toPath；AI 修档链按 . 切。两种切法连成点串后都要认。 */
function dottedPaths(key: string): string[] {
  return [...new Set([toPath(key).join('.'), key])];
}

/**
 * 模型指令（及 AI 修档指令）碰重要道具时返回拒绝原因，否则 null。不分剧本前缀（规则库 R-091；发放只走本地合同）：
 * - 目标条目的键是重要道具 id、该条目现有实例的 物品ID 是重要道具、或写入的值带重要道具 物品ID → set/add/delete/pull/push 一律拒，
 *   不论现在背包里有没有（既防拿走，也防凭空造出持有条件）；
 * - 祖先容器（角色、角色.背包、角色.背包.物品）被 set：覆盖后每件重要道具的数量必须与现在完全相同；持有重要道具时 delete/pull 祖先容器拒。
 */
export function keyItemCommandViolation(save: unknown, command: unknown, options: { dotSplitExecutor?: boolean } = {}): string | null {
  if (!command || typeof command !== 'object' || Array.isArray(command)) return null;
  const { action, key, value } = command as { action?: unknown; key?: unknown; value?: unknown };
  if (typeof key !== 'string' || !key) return null;
  const inventory = (save as { 角色?: { 背包?: { 物品?: unknown } } } | null | undefined)?.角色?.背包?.物品;
  const reason = (itemId: string) => `重要道具「${catalogItem(itemId)?.name || itemId}」只由本地合同发放，不能被拿走、减少、改写或凭空写入（${KEY_ITEM_NOTE}）`;
  const root = INVENTORY_ROOT.join('.');
  for (const path of dottedPaths(key)) {
    if (root === path || root.startsWith(`${path}.`)) {
      const held = keyItemTotals(inventory);
      if (action === 'delete' || action === 'pull') {
        if (held.size) return reason([...held.keys()][0]);
        continue;
      }
      if (action === 'set') {
        const next = keyItemTotals(inventoryInPayload(value, INVENTORY_ROOT.slice(path.split('.').length)));
        const changed = [...new Set([...held.keys(), ...next.keys()])].find(itemId => held.get(itemId) !== next.get(itemId));
        if (changed) return reason(changed);
        continue;
      }
      const carried = carriedKeyItem(value);
      if (carried) return reason(carried);
      continue;
    }
    if (!path.startsWith(`${root}.`)) continue;
    const rest = path.slice(root.length + 1);
    const parts = rest.split('.');
    // 数组形背包：改 length 会把后面的条目截掉
    if (parts[0] === 'length' && Array.isArray(inventory)) {
      const held = keyItemTotals(inventory);
      if (held.size) return reason([...held.keys()][0]);
      continue;
    }
    // 执行器分词后的第一段就是背包里现成的键（含自带点号、加引号写的键）：目标就是这一条，不再按前缀猜
    // （AI 修档链的执行器按 . 切，认不出加引号的键，不走这条捷径）
    const entryKey = path === key || options.dotSplitExecutor ? undefined : toPath(key)[INVENTORY_ROOT.length];
    if (entryKey !== undefined && inventory && typeof inventory === 'object' && Object.hasOwn(inventory, entryKey)) {
      const entry = (inventory as Record<string, { 物品ID?: unknown } | undefined>)[entryKey];
      const itemId = (entry && typeof entry === 'object' && entry.物品ID) || entryKey;
      if (isKeyItem(itemId)) return reason(String(itemId));
      if (isKeyItem(entryKey)) return reason(entryKey);
      const carriedHere = carriedKeyItem(value);
      if (carriedHere) return reason(carriedHere);
      if (parts.at(-1) === '物品ID' && isKeyItem(value)) return reason(String(value));
      continue;
    }
    // 键本身是重要道具 id（物品 id 自带点号，逐个前缀试）
    for (let i = 1; i <= parts.length; i++) {
      const candidate = parts.slice(0, i).join('.');
      if (isKeyItem(candidate)) return reason(candidate);
    }
    // 现有条目（别名键、数组下标）的实例是重要道具
    for (const [entryKey, item] of inventoryItemEntries(inventory)) {
      if ((rest === entryKey || rest.startsWith(`${entryKey}.`)) && isKeyItem(item.物品ID)) return reason(String(item.物品ID));
    }
    // 写入的值带重要道具 物品ID（整条写入，或单写 物品ID 字段）
    const carried = carriedKeyItem(value);
    if (carried) return reason(carried);
    if (parts.at(-1) === '物品ID' && isKeyItem(value)) return reason(String(value));
  }
  return null;
}

/**
 * 读档规整（P1-4，幂等）：背包里实例 物品ID 是重要道具、键却不是这个 id 的条目（别名键、数组转换后的键）挪到规范键 角色.背包.物品[<id>]；
 * 规范键上已有同一物品时数量取较大值、不相加。只动重要道具，别的条目不动。数组形背包里有重要道具时先无损转成对象。返回挪了几条。
 */
export function canonicalizeKeyItemEntries(save: unknown, toObject: (save: SaveData) => Record<string, Record<string, unknown>>): number {
  const items = (save as { 角色?: { 背包?: { 物品?: unknown } } } | null | undefined)?.角色?.背包?.物品;
  const strays = inventoryItemEntries(items).filter(([key, item]) => (isKeyItem(item.物品ID) && key !== item.物品ID) || (isKeyItem(key) && item.物品ID !== undefined && item.物品ID !== key));
  if (!strays.length) return 0;
  const inventory = toObject(save as SaveData);
  let moved = 0;
  // 装备槽存的是背包键：条目换键时跟着改
  const slots = (save as { 角色?: { 装备?: Record<string, unknown> } }).角色?.装备;
  const repoint = (from: string, to: string) => {
    if (!slots || typeof slots !== 'object') return;
    for (const [slot, ref] of Object.entries(slots)) if (ref === from) slots[slot] = to;
  };
  // 规范键被别的物品占着（实例 物品ID 不是这个重要道具，含不是字符串的 id）：先把它无损挪回自己的键，没有可用的键或撞键就用备用键
  for (const [key, item] of Object.entries(inventory)) {
    const itemId = item?.物品ID;
    if (!isKeyItem(key) || itemId === undefined || itemId === key) continue;
    const own = typeof itemId === 'string' && itemId ? itemId : key;
    let spare = own === key || Object.hasOwn(inventory, own) ? `legacy_${own}` : own;
    for (let n = 1; Object.hasOwn(inventory, spare); n++) spare = `legacy_${own}_${n}`;
    inventory[spare] = item;
    delete inventory[key];
    repoint(key, spare);
    moved++;
  }
  for (const [key, item] of Object.entries(inventory)) {
    const itemId = item?.物品ID;
    if (typeof itemId !== 'string' || key === itemId || !isKeyItem(itemId)) continue;
    const existing = inventory[itemId];
    const quantity = Math.max(Number(existing?.数量) || 0, Number(item.数量) || 0);
    inventory[itemId] = { ...(existing || item), 数量: quantity };
    delete inventory[key];
    repoint(key, itemId);
    moved++;
  }
  return moved;
}

type StageLike = { manifest?: { id?: string }; scenario?: { events?: Array<Record<string, any>> } };
export interface KeyItemGrantSource { stageId: string; eventId: string; actionId: string; transferId: string; itemId: string; quantity: number }

/**
 * 按内置关现值找「完成即发放重要道具」的拍：objective_action 合同只有一个动作、只在 success 结算，
 * 该动作 outcomeEffects.success.inventoryTransfers 里有 keyItem。这样「事件已完成」就等于「这一发放已发生过」。
 */
export function keyItemGrantSources(stages: readonly StageLike[]): KeyItemGrantSource[] {
  const out: KeyItemGrantSource[] = [];
  for (const stage of stages) {
    for (const event of stage?.scenario?.events || []) {
      const contract = event?.playerCompletionContract;
      if (contract?.kind !== 'objective_action' || contract.actions?.length !== 1) continue;
      // 带 skipWhen（可能被跳过）或场外结算（到点按场外口吻落定、不经动作）的拍，「已完成」不等于「发放已发生」，不当来源
      if (event.skipWhen?.length || event.offscreenResolution) continue;
      if (JSON.stringify(contract.settleOn || ['success']) !== JSON.stringify(['success'])) continue;
      const action = contract.actions[0];
      for (const transfer of action?.outcomeEffects?.success?.inventoryTransfers || []) {
        if (isKeyItem(transfer?.itemId)) out.push({ stageId: String(stage.manifest?.id || ''), eventId: event.id, actionId: action.id, transferId: transfer.transferId, itemId: transfer.itemId, quantity: Number(transfer.quantity) || 1 });
      }
    }
  }
  return out;
}
