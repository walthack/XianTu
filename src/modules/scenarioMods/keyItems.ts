/**
 * 重要道具（规则库 R-009，用户 2026-12-29 定）：物品表 keyItem: true 的物品不能交易、出售、赠送、丢弃，
 * 剧情里的搜身／抢夺／没收也拿不走。所有会让背包里物品减少的结算处都调 isKeyItem，不各自读定义。
 * 变量调试面板（GameVariableSaveDataSection）是调试工具，不拦。
 */
import { catalogItem } from './entityCatalog';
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

/**
 * 模型指令会让背包里的重要道具消失或减少时返回拒绝原因，否则 null。不分剧本前缀。
 * 只看已在背包里的重要道具：delete 该条目（含子路径）、数量 set/add 成更小、物品ID 改掉、整条或祖先容器 set 覆盖后缺了它或数量变小。
 */
export function keyItemCommandViolation(save: unknown, command: unknown): string | null {
  if (!command || typeof command !== 'object' || Array.isArray(command)) return null;
  const { action, key, value } = command as { action?: unknown; key?: unknown; value?: unknown };
  if (typeof key !== 'string' || !key) return null;
  const held = heldKeyItems(save);
  if (!held.length) return null;
  const parts = key.split('.');
  const reason = (name: string) => `重要道具「${name}」不能被拿走或减少（${KEY_ITEM_NOTE}）`;
  const nameOf = (itemId: string) => catalogItem(itemId)?.name || itemId;
  // 祖先容器：角色 / 角色.背包 / 角色.背包.物品
  if (parts.length <= INVENTORY_ROOT.length && parts.every((token, i) => INVENTORY_ROOT[i] === token)) {
    if (action === 'delete' || action === 'pull') return reason(nameOf(held[0].itemId));
    if (action !== 'set') return null;
    const payload = inventoryInPayload(value, INVENTORY_ROOT.slice(parts.length));
    const next = new Map(inventoryItemEntries(payload).map(([k, item]) => [item.物品ID || k, Number(item.数量) || 0]));
    const lost = held.find(row => (next.get(row.itemId) ?? 0) < row.quantity);
    return lost ? reason(nameOf(lost.itemId)) : null;
  }
  // 物品 id 自身带点号：按字符串前缀认条目
  const prefix = `${INVENTORY_ROOT.join('.')}.`;
  if (!key.startsWith(prefix)) return null;
  const rest = key.slice(prefix.length);
  const row = held.find(item => rest === item.key || rest.startsWith(`${item.key}.`));
  if (!row) return null;
  const field = rest === row.key ? [] : rest.slice(row.key.length + 1).split('.');
  if (action === 'delete' || action === 'pull') return reason(nameOf(row.itemId));
  if (!field.length) {
    if (action !== 'set') return null;
    const next = value as { 物品ID?: unknown; 数量?: unknown } | null;
    const ok = !!next && typeof next === 'object' && (next.物品ID === undefined || next.物品ID === row.itemId) && (Number(next.数量) || 0) >= row.quantity;
    return ok ? null : reason(nameOf(row.itemId));
  }
  if (field.length === 1 && field[0] === '数量') {
    if (action === 'set' && !((Number(value) || 0) >= row.quantity)) return reason(nameOf(row.itemId));
    if (action === 'add' && Number(value) < 0) return reason(nameOf(row.itemId));
    return null;
  }
  if (field.length === 1 && field[0] === '物品ID' && action === 'set' && value !== row.itemId) return reason(nameOf(row.itemId));
  return null;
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
      if (JSON.stringify(contract.settleOn || ['success']) !== JSON.stringify(['success'])) continue;
      const action = contract.actions[0];
      for (const transfer of action?.outcomeEffects?.success?.inventoryTransfers || []) {
        if (isKeyItem(transfer?.itemId)) out.push({ stageId: String(stage.manifest?.id || ''), eventId: event.id, actionId: action.id, transferId: transfer.transferId, itemId: transfer.itemId, quantity: Number(transfer.quantity) || 1 });
      }
    }
  }
  return out;
}
