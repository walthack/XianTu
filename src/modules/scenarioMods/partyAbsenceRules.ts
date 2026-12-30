/**
 * 离队/死亡/失踪不被入队覆盖（多线并行 PR-01，总策划 2026-12-16 16:15 定的角色生死通用解法）。
 * 规则只读 mod-kit/party-absence-rules.json：事件写 status、哪些状态挡住后续入队、老档无选择回执时默认带上的白名单。代码里不写角色名与状态值。
 * 状态来源（任一处明确写出即算）：flags['character.<slug>.status']、sceneLedger.actors 里同 characterId 的记录、分歧账 characterStates。
 * 缺值不算：没写状态就按存活/在场处理。
 */
import { assertOrdinaryFlag } from '../contentPacks/publicResults';
import rulesJson from '../../../mod-kit/party-absence-rules.json';
import { orderedDoneEventIds, playerLedgerRules } from './playerLedgerRules';

export interface CharacterStatusWrite { eventId: string; characterId: string; status: string; note?: string }
/** 某拍完成后此人只剩两种状态：branchFlag 为真取 whenBranch，否则取 otherwise。 */
export interface FateStatusRule { eventId: string; characterId: string; branchFlag: string; whenBranch: string; otherwise: string; clearFlags?: string[]; note?: string }
export interface PartyRejoinRule { eventId: string; characterId: string }
/** 选「不带」时，这一拍单独改写的部分；没写的字段用 partyRejoinChoice 的通用句式。 */
export interface PartyLeaveVariant {
  eventId: string; characterId: string;
  /** 选「不带」时不写的旗标（人物线 byAction / onComplete 的 setState）。 */
  skipStateIds?: string[];
  /** 整段替换结算正文与固定正文；原场面的出场名单、地点一并去掉。 */
  outcome?: string;
  chronicleTitle?: string; chronicleDetail?: string;
}
export interface PartyReunionBeat extends Omit<PartyLeaveVariant, 'skipStateIds'> {
  /** 受阻时的按钮文字、人物日志里的任务提示；没写就用原文。 */
  label?: string; objective?: string;
}
export interface PartyAbsenceRules {
  version: 1;
  characterStatusWrites?: CharacterStatusWrite[];
  /** 此人不存在的状态：读到也当没写。 */
  ignoredStatuses?: Array<{ characterId: string; status: string; note?: string }>;
  fateStatuses?: FateStatusRule[];
  partyStateBlocksJoin?: string[];
  partyRejoinChoice?: {
    states: string[]; take: string; leave: string; blocked: string;
    named: string; separator: string; prepareTimeCost: 1;
    /** 没有单独改写的拍，选「不带」后接在原结算正文与编年史后面的一句；{name}＝角色名。 */
    leaveNote: string;
  };
  partyLeaveVariants?: PartyLeaveVariant[];
  /** 会合拍（不是入队拍，不改在队账，也不问带不带）：此人死亡时照常可点，按「未能同行」结算。文案随条目写。 */
  partyReunionBeats?: PartyReunionBeat[];
  /** 选「不带」时这一拍不结算此人的人物线进度与好感（配置驱动）。 */
  partyLeaveSettlement?: { skipOwnerLineProgress?: boolean; skipEffectKinds?: string[]; skipSharedExperienceAffinity?: boolean };
  /** 只给已完成且无选择回执的老档默认带上，不是新拍免选入口；只豁免离队，死亡、失踪不豁免。 */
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
  return out.filter(status => !isIgnoredStatus(characterId, status));
}

/** 此人不存在的状态（配置 ignoredStatuses），读到当没写。 */
export const isIgnoredStatus = (characterId: string, status: unknown): boolean =>
  (partyAbsenceRules().ignoredStatuses ?? []).some(item => item.characterId === characterId && item.status === norm(status));

/** 多个来源冲突时，任何不可选择的阻挡状态都优先。 */
export function partyAbsence(runtime: unknown, characterId: string, rules = partyAbsenceRules()): 'hard' | 'choice' | undefined {
  const blocks = new Set((rules.partyStateBlocksJoin ?? []).map(s => s.toLowerCase()));
  const optional = new Set(rules.partyRejoinChoice?.states.map(s => s.toLowerCase()));
  const statuses = recordedCharacterStatuses(runtime, characterId).filter(s => blocks.has(s));
  return statuses.some(s => !optional.has(s)) ? 'hard' : statuses.length ? 'choice' : undefined;
}

export const characterBlockedByStatus = (runtime: unknown, characterId: string, rules = partyAbsenceRules()): boolean =>
  partyAbsence(runtime, characterId, rules) !== undefined;

export type RejoinDecision = 'take' | 'leave' | 'blocked';
export const rejoinGroup = (eventId: string, characterId: string): string => `${eventId}.mutex.rejoin.${characterId}`;
export const REJOIN_RECEIPT_MARK = '.path.rejoin.';
export const rejoinReceipt = (eventId: string, characterId: string, decision: RejoinDecision): string =>
  `${eventId}${REJOIN_RECEIPT_MARK}${characterId}.${decision}`;
export function rejoinDecision(receipts: Record<string, unknown>, eventId: string, characterId: string): RejoinDecision | undefined {
  const group = rejoinGroup(eventId, characterId);
  for (const decision of ['blocked', 'leave', 'take'] as const) {
    const id = rejoinReceipt(eventId, characterId, decision);
    const key = receipts[id] ? id : Object.keys(receipts).find(k => k.startsWith(id + '.via.'));
    if (!key) continue;
    const receipt = receipts[key] as { sourceEventId?: string; receiptId?: string; mutexGroupId?: string; choiceId?: string } | undefined;
    if (receipt?.sourceEventId === eventId && receipt.receiptId === key && receipt.mutexGroupId === group
      && (key === id || key === id + '.via.' + receipt.choiceId)) return decision;
  }
  return undefined;
}

/** 满员入队拍上「换下谁」的回执（新换人规则，和「带上」回执同一个按钮一起写）。读法：这一拍给 characterId 让位的人。 */
export const swapOutGroup = (eventId: string, characterId: string): string => `${eventId}.mutex.swapout.${characterId}`;
export const swapOutReceipt = (eventId: string, characterId: string, outId: string): string => `${eventId}.path.swapout.${characterId}.out.${outId}`;
export function swapOutChoice(receipts: Record<string, unknown>, eventId: string, characterId: string): string | undefined {
  const prefix = swapOutReceipt(eventId, characterId, ''), group = swapOutGroup(eventId, characterId);
  for (const key of Object.keys(receipts)) {
    if (!key.startsWith(prefix)) continue;
    const receipt = receipts[key] as { sourceEventId?: string; receiptId?: string; mutexGroupId?: string } | undefined;
    if (receipt?.sourceEventId === eventId && receipt.receiptId === key && receipt.mutexGroupId === group) return key.slice(prefix.length).split('.via.')[0];
  }
  return undefined;
}

export const isRejoinAllowed = (eventId: string, characterId: string, rules: PartyAbsenceRules = partyAbsenceRules()): boolean =>
  (rules.partyRejoinAllowlist ?? []).some(rule => rule.eventId === eventId && rule.characterId === characterId);

export const partyLeaveVariant = (eventId: string, characterId: string): PartyLeaveVariant | undefined =>
  partyAbsenceRules().partyLeaveVariants?.find(item => item.eventId === eventId && item.characterId === characterId);
export const partyBlockedVariant = (eventId: string, characterId: string): PartyReunionBeat | undefined =>
  partyAbsenceRules().partyReunionBeats?.find(item => item.eventId === eventId && item.characterId === characterId);
/** 此人死亡时，这一拍在人物日志里的任务提示；没写或没受阻就返回 undefined，用原文。 */
export const blockedObjective = (runtime: unknown, eventId: string, characterIds: readonly string[]): string | undefined =>
  characterIds.filter(id => partyAbsence(runtime, id) === 'hard').map(id => partyBlockedVariant(eventId, id)?.objective).find(Boolean);
/** 可能没接回人的拍：入队拍，加上会合拍。 */
export const absenceBeats = (joins: readonly PartyRejoinRule[] = playerLedgerRules().partyJoins ?? []): PartyRejoinRule[] =>
  [...joins, ...partyAbsenceRules().partyReunionBeats ?? []];
/** 受阻时要出「未能同行」动作的拍。 */
export const blockedActionAllowed = (eventId: string, characterId: string): boolean => isRejoinAllowed(eventId, characterId)
  || Boolean(partyAbsenceRules().partyReunionBeats?.some(item => item.eventId === eventId && item.characterId === characterId));
/** 会合拍要等的人受阻（死亡等）：等不到，不再拿这一拍挡别的动作。 */
export const reunionImpossible = (runtime: unknown, eventId: string): boolean =>
  Boolean(partyAbsenceRules().partyReunionBeats?.some(item => item.eventId === eventId && partyAbsence(runtime, item.characterId) === 'hard'));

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

/**
 * 读档改正生死状态（配置 fateStatuses）：那一拍已完成、状态旗标和分支旗标定下的不一样（旧档的失踪、被模型改回的活着、和分支对不上的已死／养伤）时改回来。
 * 状态缺值时，只有带着 clearFlags 旧标记的档按分支补上；两样都没有的不动。幂等，返回改了几人。
 */
export function repairFateStatuses(runtime: unknown): number {
  const flags = (runtime as StatusRuntime | null)?.flags;
  if (!flags || typeof flags !== 'object') return 0;
  const done = new Set(orderedDoneEventIds(runtime));
  let fixed = 0;
  for (const rule of partyAbsenceRules().fateStatuses ?? []) {
    if (!done.has(rule.eventId)) continue;
    // 只有旧标记、没有状态的旧档（原来靠标记出按钮）：清标记前记下，按分支补状态。两样都没有的档不动。
    assertOrdinaryFlag(rule.branchFlag);
    rule.clearFlags?.forEach(assertOrdinaryFlag);
    const marked = (rule.clearFlags ?? []).some(key => flags[key] === true);
    for (const key of rule.clearFlags ?? []) delete flags[key];
    const key = characterStatusFlag(rule.characterId);
    const current = norm(flags[key]);
    if (!current && !marked) continue;
    // 和 lockedFate 同一个依据：只看分支旗标。状态写着两种之一、却和旗标对不上的旧档（longrest 配缺旗标、dead 配 true）也按旗标改，
    // 否则读档后状态和生死锁各说各的。写法不标准（' Dead '）的一并改成标准写法：剧情条件按 eq 逐字比。
    const fixedStatus = fateByBranchFlag(rule, flags);
    // 旧档里落成字符串 'true' 的分支旗标改成布尔值：之后守卫只认布尔值的原样重写。
    const flagFixed = branchFlagOn(rule, flags) && flags[rule.branchFlag] !== true;
    if (flagFixed) flags[rule.branchFlag] = true;
    if (flags[key] === fixedStatus && !flagFixed) continue;
    flags[key] = fixedStatus;
    fixed += 1;
  }
  return fixed;
}

/** 生死已定的人（配置 fateStatuses 那一拍已完成）：返回定下的状态和分支旗标；没定返回 undefined。 */
export function lockedFate(runtime: unknown, slug: string): { status: string; branchFlag: string; branchOn: boolean } | undefined {
  const rule = (partyAbsenceRules().fateStatuses ?? []).find(item => characterSlug(item.characterId) === slug);
  if (!rule || !new Set(orderedDoneEventIds(runtime)).has(rule.eventId)) return undefined;
  const flags = (runtime as StatusRuntime | null)?.flags;
  return { status: fateByBranchFlag(rule, flags), branchFlag: rule.branchFlag, branchOn: branchFlagOn(rule, flags) };
}

/**
 * 分支旗标算不算开：和剧情条件的读法一致（runtime.ts 的 coerceScalar 把字符串 'true' 当 true），
 * 所以旧档里落成 'true' 的一直走的是 whenBranch 那条线。读档改正和生死锁都只用这一个判断。
 */
function branchFlagOn(rule: FateStatusRule, flags: Record<string, unknown> | null | undefined): boolean {
  return flags?.[rule.branchFlag] === true || flags?.[rule.branchFlag] === 'true';
}

function fateByBranchFlag(rule: FateStatusRule, flags: Record<string, unknown> | null | undefined): string {
  return branchFlagOn(rule, flags) ? rule.whenBranch : rule.otherwise;
}

/** 已记为死亡的人（旗标、场景账、分歧账、配置写入任一处），按 id 末段对人：旗标键里只有末段。 */
export function recordedDead(runtime: unknown, slug: string): boolean {
  const rt = (runtime || {}) as StatusRuntime;
  const ids = [
    slug,
    ...Object.entries(rt.sceneLedger?.actors ?? {}).flatMap(([key, actor]) => [key, actor?.characterId]),
    ...[rt.divergences, rt.divergenceLedger].flatMap(ledger => (Array.isArray(ledger) ? ledger : []).flatMap(item => (item?.characterStates ?? []).map(st => st?.characterId))),
    ...(partyAbsenceRules().characterStatusWrites ?? []).map(write => write.characterId),
  ].filter((id): id is string => typeof id === 'string' && characterSlug(id) === slug);
  return [...new Set(ids)].some(id => recordedCharacterStatuses(runtime, id).includes('dead'));
}

/**
 * 这一拍没有接回的人：选了「不带」，或死亡、失踪等硬拦截（回执「未能同行」）。
 * 按本拍的入队、会合规则与本拍的选择回执。只看本拍：老档没有选择回执时为空，读档不回算。
 */
export function partyLeftHere(runtime: unknown, eventId: string): string[] {
  const receipts = (runtime as { pathReceipts?: Record<string, unknown> } | undefined)?.pathReceipts ?? {};
  const ids = absenceBeats().filter(rule => rule.eventId === eventId).map(rule => rule.characterId);
  return [...new Set(ids)].filter(id => ['leave', 'blocked'].includes(rejoinDecision(receipts, eventId, id) ?? ''));
}
