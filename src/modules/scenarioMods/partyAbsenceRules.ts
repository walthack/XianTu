/**
 * 离队/死亡/失踪不被入队覆盖（多线并行 PR-01，总策划 2026-12-16 16:15 定的角色生死通用解法）。
 * 规则只读 mod-kit/party-absence-rules.json：事件写 status、哪些状态挡住后续入队、允许归队的白名单。代码里不写角色名与状态值。
 * 状态来源（任一处明确写出即算）：flags['character.<slug>.status']、sceneLedger.actors 里同 characterId 的记录、分歧账 characterStates。
 * 缺值不算：没写状态就按存活/在场处理。
 */
import rulesJson from '../../../mod-kit/party-absence-rules.json';
import { orderedDoneEventIds } from './playerLedgerRules';

export interface CharacterStatusWrite { eventId: string; characterId: string; status: string; note?: string }
export interface PartyRejoinRule { eventId: string; characterId: string }
export interface PartyAbsenceRules {
  version: 1;
  characterStatusWrites?: CharacterStatusWrite[];
  partyStateBlocksJoin?: string[];
  partyRejoinAllowlist?: PartyRejoinRule[];
}

let override: PartyAbsenceRules | undefined;
export const partyAbsenceRules = (): PartyAbsenceRules => override ?? (rulesJson as PartyAbsenceRules);
/** 测试夹具替换规则；传 undefined 恢复仓库规则。 */
export function setPartyAbsenceRulesForTest(rules?: PartyAbsenceRules): void { override = rules; }

export const characterSlug = (characterId: string): string => characterId.slice(characterId.lastIndexOf('.') + 1);
export const characterStatusFlag = (characterId: string): string => 'character.' + characterSlug(characterId) + '.status';

type State = { characterId?: unknown; status?: unknown };
interface StatusRuntime {
  flags?: Record<string, unknown>;
  sceneLedger?: { actors?: Record<string, (State & { name?: unknown }) | undefined> };
  divergences?: Array<{ characterStates?: State[] }>;
  divergenceLedger?: Array<{ characterStates?: State[] }>;
}

const norm = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : undefined);

/** 该角色当前明确写出的全部状态（小写）。缺值返回空数组。 */
export function recordedCharacterStatuses(runtime: unknown, characterId: string, includeWrites = true): string[] {
  const rt = (runtime || {}) as StatusRuntime;
  const out: string[] = [];
  const push = (v: unknown): void => { const s = norm(v); if (s) out.push(s); };
  if (rt.flags && typeof rt.flags === 'object') push(rt.flags[characterStatusFlag(characterId)]);
  const actors = rt.sceneLedger?.actors;
  if (actors && typeof actors === 'object') {
    for (const [key, actor] of Object.entries(actors)) {
      if (!actor || typeof actor !== 'object') continue;
      if (key === characterId || actor.characterId === characterId) push(actor.status);
    }
  }
  for (const ledger of [rt.divergences, rt.divergenceLedger]) {
    if (!Array.isArray(ledger)) continue;
    for (const item of ledger) for (const st of item?.characterStates ?? []) if (st?.characterId === characterId) push(st.status);
  }
  // 配置里的「事件写入 status」：事件已完成即视为已写出，不依赖 flags 是否已经落盘（读档后、下一次推进前也成立）。
  for (const write of includeWrites ? partyAbsenceRules().characterStatusWrites ?? [] : []) {
    if (write.characterId === characterId && new Set(orderedDoneEventIds(runtime)).has(write.eventId)) push(write.status);
  }
  return out;
}

/** 该角色是否有明确写出的「挡住入队」状态。 */
export function characterBlockedByStatus(runtime: unknown, characterId: string, rules: PartyAbsenceRules = partyAbsenceRules()): boolean {
  const blocks = new Set((rules.partyStateBlocksJoin ?? []).map(s => s.toLowerCase()));
  return recordedCharacterStatuses(runtime, characterId).some(s => blocks.has(s));
}

export const isRejoinAllowed = (eventId: string, characterId: string, rules: PartyAbsenceRules = partyAbsenceRules()): boolean =>
  (rules.partyRejoinAllowlist ?? []).some(rule => rule.eventId === eventId && rule.characterId === characterId);

/**
 * 通用「事件写入 status」：按编年史完成顺序套用 characterStatusWrites，只在目标键尚无值时写（不覆盖已写结果，#261 口径）。
 * 返回写入条数。幂等。
 */
export function syncCharacterStatusWrites(runtime: unknown, rules: PartyAbsenceRules = partyAbsenceRules()): number {
  const writes = rules.characterStatusWrites ?? [];
  if (!writes.length || !runtime || typeof runtime !== 'object') return 0;
  const rt = runtime as StatusRuntime;
  const done = new Set(orderedDoneEventIds(runtime));
  // 该角色的状态若已在场景账或分歧账里明确写出，不再另写 flags。
  const recordedElsewhere = (characterId: string): boolean =>
    recordedCharacterStatuses({ ...(runtime as object), flags: undefined }, characterId, false).length > 0;
  let changed = 0;
  for (const write of writes) {
    if (!done.has(write.eventId) || recordedElsewhere(write.characterId)) continue;
    const flags = rt.flags && typeof rt.flags === 'object' ? rt.flags : (rt.flags = {});
    const key = characterStatusFlag(write.characterId);
    if (norm(flags[key]) !== undefined) continue;
    flags[key] = write.status;
    changed += 1;
  }
  return changed;
}
