/**
 * 队伍换人规则（用户 2026-12-18 19:49 定稿，规则库 R-025、R-026）：随时可解散、到待命地点接回或现场替换、两层锁。
 * 这里只回答规则问题，后续接入动作时由调用方先检查 partySwapEnabled。
 */
import rulesJson from '../../../mod-kit/party-swap-rules.json';
import runtimeNumbers from '../../../mod-kit/numbers-runtime.json';
import { logEventOnce } from '../diagnostics/log';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { activeScene } from '../sceneModule/host/ext';
import { characterBlockedByStatus, partyAbsenceRules } from './partyAbsenceRules';
import { CANON_RAIL_PROFILES } from './canonRail';
import { appendStandbyRecord, partyRosterWithForced } from './partyLedger';
import { indexIds, orderedDoneEventIds, playerLedgerRules } from './playerLedgerRules';

export { partyForcedMembers, partyStandbyMembers } from './partyLedger';

const textKeys = ['swap', 'decline', 'recall', 'dismiss', 'standbyNote', 'forceSwapNote', 'forceSwapEmptyNote', 'lockedNote'] as const;
export interface StandbyLocation { characterId: string; locationId: string; label: string }
/** 剧情锁定段：startEventId 完成后锁定，endEventIds 任一完成后解除。 */
export interface StoryLock { id: string; startEventId: string; endEventIds: string[]; note?: string }
export interface PartySwapRules {
  version: 2;
  note: string;
  enabled: boolean;
  inLineFullPolicy: 'swapAtJoin' | 'waitlist';
  recall: { anytimeWhenNotFull: boolean; swapOnSiteWhenFull: boolean; blockedStatuses: string[] };
  storyLocks: StoryLock[];
  standby: { absenceText: boolean; skipAffinity: boolean };
  standbyLocations: StandbyLocation[];
  legacy: { waitlistAsStandby: boolean; overCapacityForceSwap: boolean };
  texts: Record<typeof textKeys[number], string>;
}

let override: PartySwapRules | undefined;
export const partySwapRules = (): PartySwapRules => override ?? (rulesJson as PartySwapRules);
export function setPartySwapRulesForTest(rules?: PartySwapRules): void {
  override = rules;
  checked = undefined;
}

/** 事件在主线顺序表（Canon Rail）里的位置；不在任何一关的主线顺序上（可选拍、旧关）为 undefined。 */
let railSpots: Map<string, { rail: string; index: number }> | undefined;
function railSpot(eventId: string): { rail: string; index: number } | undefined {
  if (!railSpots) {
    railSpots = new Map();
    for (const profile of CANON_RAIL_PROFILES) profile.orderedEventIds.forEach((id, index) => { if (!railSpots!.has(id)) railSpots!.set(id, { rail: profile.modId, index }); });
  }
  return railSpots.get(eventId);
}

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export function validatePartySwapRules(rules: PartySwapRules): string[] {
  const errors: string[] = [];
  if (rules?.version !== 2) errors.push('version 必须为 2');
  if (!nonempty(rules?.note)) errors.push('缺少 note');
  for (const key of ['storyLocks', 'standbyLocations'] as const) {
    if (!Array.isArray(rules?.[key])) errors.push(key + ' 必须是数组');
  }
  if (errors.length) return errors;
  if (rules.inLineFullPolicy !== 'swapAtJoin' && rules.inLineFullPolicy !== 'waitlist') errors.push('inLineFullPolicy 只允许 swapAtJoin 或 waitlist');
  for (const [key, value] of Object.entries({
    enabled: rules.enabled,
    'recall.anytimeWhenNotFull': rules.recall?.anytimeWhenNotFull, 'recall.swapOnSiteWhenFull': rules.recall?.swapOnSiteWhenFull,
    'standby.absenceText': rules.standby?.absenceText, 'standby.skipAffinity': rules.standby?.skipAffinity,
    'legacy.waitlistAsStandby': rules.legacy?.waitlistAsStandby, 'legacy.overCapacityForceSwap': rules.legacy?.overCapacityForceSwap,
  })) if (typeof value !== 'boolean') errors.push(key + ' 必须是布尔值');
  for (const key of textKeys) if (!nonempty(rules.texts?.[key])) errors.push('缺少 texts.' + key);
  if (!Array.isArray(rules.recall?.blockedStatuses) || !rules.recall.blockedStatuses.every(nonempty)) errors.push('recall.blockedStatuses 必须是非空字符串数组');

  const events = indexIds('event'), lockIds = new Set<string>();
  for (const lock of rules.storyLocks) {
    if (!nonempty(lock?.id) || lockIds.has(lock.id)) errors.push('storyLocks.id 缺失或重复 ' + lock?.id);
    else lockIds.add(lock.id);
    if (!events.has(lock?.startEventId)) errors.push('storyLocks 起点 eventId 未知 ' + lock?.startEventId);
    if (!Array.isArray(lock?.endEventIds) || !lock.endEventIds.length) errors.push('storyLocks 缺少 endEventIds ' + lock?.id);
    else {
      for (const id of lock.endEventIds) {
        if (!events.has(id) || id === lock.startEventId) errors.push('storyLocks 终点 eventId 未知或与起点相同 ' + id);
      }
      // 防解不开：终点里至少要有一个主线顺序上的拍（可选拍玩家可以不做）；它和起点在同一关时还得排在起点后面。
      const start = railSpot(lock.startEventId), ends = lock.endEventIds.map(railSpot).filter(spot => spot !== undefined);
      if (!ends.length) errors.push('storyLocks 终点没有主线顺序上的拍 ' + lock.id);
      else if (start && ends.every(end => end.rail === start.rail && end.index <= start.index)) errors.push('storyLocks 终点都排在起点之前 ' + lock.id);
    }
  }

  const characters = indexIds('character'), locations = indexIds('location'), seen = new Set<string>();
  const reachable = new Set(Object.values(runtimeNumbers.crossCountryTravel.destinations as Record<string, string[]>).flat());
  for (const item of rules.standbyLocations) {
    if (!characters.has(item?.characterId) || seen.has(item.characterId)) errors.push('standbyLocations.characterId 未知或重复 ' + item?.characterId);
    else seen.add(item.characterId);
    if (!nonempty(item?.locationId) || !locations.has(item.locationId)) errors.push('未知 locationId ' + item?.locationId);
    // 待命地点要能从别国直接走到：只认跨国可点落点（numbers-runtime crossCountryTravel.destinations），否则人接不回来。
    else if (!reachable.has(item.locationId)) errors.push('待命地点不是跨国可点落点 ' + item.locationId);
    if (!nonempty(item?.label)) errors.push('待命地点缺少 label ' + item?.characterId);
  }
  for (const id of new Set(playerLedgerRules().partyJoins?.map(rule => rule.characterId))) {
    if (!seen.has(id)) errors.push('standbyLocations 缺少入队角色 ' + id);
  }
  return errors;
}

/** 只对完整配置做判定。首次读取校验，失败时关闭入口并按原因记一次。 */
let checked: PartySwapRules | null | undefined;
function checkedRules(): PartySwapRules | null {
  if (checked !== undefined) return checked;
  try {
    const rules = partySwapRules();
    const errors = validatePartySwapRules(rules);
    if (errors.length) throw new Error(errors.join('；'));
    checked = rules;
  } catch (error) {
    logEventOnce('LCQ-SAV-026:swap_rules_invalid', { code: 'LCQ-SAV-026', cause: error, detail: { reason: 'swap_rules_invalid' } });
    checked = null;
  }
  return checked;
}

export const partySwapEnabled = (): boolean => checkedRules()?.enabled === true;
export function standbyLocationOf(characterId: string): StandbyLocation | undefined {
  return checkedRules()?.standbyLocations.find(item => item.characterId === characterId);
}

function readOccupants(runtime: unknown): Set<string> | undefined {
  const party = partyRosterWithForced(runtime);
  if (!party) return undefined;
  for (const id of party.forced) party.roster.delete(id);
  return party.roster;
}

export const occupyingMembers = (runtime: unknown): Set<string> => readOccupants(runtime) ?? new Set();
export const occupiedCount = (runtime: unknown): number => occupyingMembers(runtime).size;
export const partyCapacity = (): number => GAME_NUMBERS.story.party.maxSize;
export const isPartyFull = (runtime: unknown): boolean => occupiedCount(runtime) >= partyCapacity();

/** 当前所处的剧情锁定段。起点已完成且终点一个都没完成才算锁定。配置无效时不锁，此时 swapAllowed 一律拒绝。 */
export function storyLockOf(runtime: unknown): StoryLock | undefined {
  const locks = checkedRules()?.storyLocks;
  if (!locks?.length) return undefined;
  const done = new Set(orderedDoneEventIds(runtime));
  return locks.find(lock => done.has(lock.startEventId) && !lock.endEventIds.some(id => done.has(id)));
}

/** 战斗中＝场面模块有一场还没收完的场面（存档 系统.扩展.场面模块.active）。给 swapAllowed 等函数的 inCombat 用。 */
export const partyInCombat = (save: unknown): boolean => activeScene(save as Parameters<typeof activeScene>[0]) !== null;

/**
 * 两层锁此刻锁没锁（给界面和动作入口用）：战斗中优先，其次剧情锁定段；text 只有剧情锁定段有（规则表 lockedNote）。
 * 总开关关闭时不算锁。
 */
export function partyLockOf(save: unknown): { reason: 'in_combat' | 'story_locked'; lockId?: string; text?: string } | undefined {
  if (!partySwapEnabled()) return undefined;
  if (partyInCombat(save)) return { reason: 'in_combat' };
  const lock = storyLockOf((save as any)?.世界?.状态?.剧本模组);
  return lock && { reason: 'story_locked', lockId: lock.id, text: checkedRules()!.texts.lockedNote };
}

/**
 * 剧情锁定段里不能切地图回据点：locationId 是某位同伴的待命地点时返回提示语（规则表 lockedNote），地图界面和结算共用。
 * 不在锁定段、目的地不是待命地点、总开关关闭时为 undefined。locationId 传规范 id。
 */
export function standbyTravelLockNote(save: unknown, locationId: string | undefined): string | undefined {
  const rules = checkedRules();
  if (!rules?.enabled || !rules.standbyLocations.some(item => item.locationId === locationId)) return undefined;
  return storyLockOf((save as any)?.世界?.状态?.剧本模组) ? rules.texts.lockedNote : undefined;
}

/**
 * join＝入队拍上新人入队；dismiss＝解散 characterId；recall＝在 locationId 接回 characterId。
 * 战斗状态由调用方传入。recall 不判此人是否真在待命，recallFromStandby 另查。
 */
export interface SwapContext { kind: 'join' | 'dismiss' | 'recall'; characterId?: string; locationId?: string; inCombat?: boolean }
export function swapAllowed(runtime: unknown, ctx: SwapContext): { allowed: boolean; reason: string } {
  const rules = checkedRules();
  if (!rules) return { allowed: false, reason: 'invalid_rules' };
  const party = partyRosterWithForced(runtime);
  if (!party) return { allowed: false, reason: 'roster_unavailable' };
  const occupants = [...party.roster].filter(id => !party.forced.has(id));
  const full = occupants.length >= partyCapacity();
  if (ctx.kind === 'join') {
    if (!full) return { allowed: false, reason: 'not_full' };
    if (ctx.inCombat) return { allowed: false, reason: 'in_combat' };
    return rules.inLineFullPolicy === 'swapAtJoin'
      ? { allowed: true, reason: 'swap_at_join' }
      : { allowed: false, reason: 'waitlist' };
  }
  if (ctx.inCombat) return { allowed: false, reason: 'in_combat' };
  if (storyLockOf(runtime)) return { allowed: false, reason: 'story_locked' };
  const id = ctx.characterId ?? '';
  if (ctx.kind === 'dismiss') {
    if (party.forced.has(id)) return { allowed: false, reason: 'forced_member' };
    if (!party.roster.has(id)) return { allowed: false, reason: 'not_in_party' };
    return { allowed: true, reason: 'dismiss_to_standby' };
  }
  const absence = partyAbsenceRules();
  const blocks = [...absence.partyStateBlocksJoin ?? [], ...rules.recall.blockedStatuses];
  if (characterBlockedByStatus(runtime, id, { ...absence, partyStateBlocksJoin: blocks })) return { allowed: false, reason: 'dead_or_recovering' };
  if (party.roster.has(id)) return { allowed: false, reason: 'already_in_party' };
  const standby = standbyLocationOf(id);
  if (!standby || standby.locationId !== ctx.locationId) return { allowed: false, reason: 'not_at_standby_location' };
  if (!full && rules.recall.anytimeWhenNotFull) return { allowed: true, reason: 'not_full_direct' };
  if (full && rules.recall.swapOnSiteWhenFull) return { allowed: true, reason: 'swap_on_site' };
  return { allowed: false, reason: 'recall_unavailable' };
}

/**
 * 解散：让在队的普通同伴回据点或商号待命，写一条待命记录（存档字段 partyStandby）。总开关关闭时不做。
 * 判定同 swapAllowed 的 dismiss：战斗中、剧情锁定段、剧情强制同行、不在队都不行。
 */
export function dismissToStandby(runtime: unknown, characterId: string, ctx: { inCombat?: boolean } = {}): { ok: boolean; reason: string } {
  if (!partySwapEnabled()) return { ok: false, reason: 'disabled' };
  const { allowed, reason } = swapAllowed(runtime, { kind: 'dismiss', characterId, inCombat: ctx.inCombat });
  if (!allowed) return { ok: false, reason };
  appendStandbyRecord(runtime, characterId, 'dismiss');
  return { ok: true, reason };
}

/**
 * 接回：人在 characterId 的待命地点（locationId）时把他接回队。未满直接入队；满员须带 replaceId，现场换下那个人（回他自己的据点或商号待命）。
 * 判定同 swapAllowed 的 recall，另要求此人确实在待命、被换下的人可解散。写待命记录，不做别的；总开关关闭时不做。
 */
export function recallFromStandby(runtime: unknown, characterId: string, ctx: { locationId?: string; inCombat?: boolean; replaceId?: string } = {}): { ok: boolean; reason: string } {
  if (!partySwapEnabled()) return { ok: false, reason: 'disabled' };
  const { allowed, reason } = swapAllowed(runtime, { kind: 'recall', characterId, locationId: ctx.locationId, inCombat: ctx.inCombat });
  if (!allowed) return { ok: false, reason };
  if (!partyRosterWithForced(runtime)?.standby.has(characterId)) return { ok: false, reason: 'not_on_standby' };
  if (reason === 'swap_on_site') {
    const out = swapAllowed(runtime, { kind: 'dismiss', characterId: ctx.replaceId, inCombat: ctx.inCombat });
    if (!out.allowed) return { ok: false, reason: ctx.replaceId ? out.reason : 'need_replace' };
    appendStandbyRecord(runtime, ctx.replaceId!, 'dismiss');
  }
  appendStandbyRecord(runtime, characterId, 'recall');
  return { ok: true, reason };
}

/**
 * 人在 locationId 时可以接回的待命同伴（给界面入口用）。replaceable 非空＝队伍已满，要从中选一人换下。
 * 战斗中、剧情锁定段为空；总开关关闭时没有人算待命，也为空。
 */
export function recallOptions(runtime: unknown, ctx: { locationId?: string; inCombat?: boolean }): Array<{ characterId: string; label: string; replaceable: string[] }> {
  const party = partyRosterWithForced(runtime);
  return [...party?.standby ?? []].flatMap(characterId => {
    const { allowed, reason } = swapAllowed(runtime, { kind: 'recall', characterId, ...ctx });
    if (!allowed) return [];
    const replaceable = reason === 'swap_on_site' ? [...party!.roster].filter(id => !party!.forced.has(id)) : [];
    return [{ characterId, label: standbyLocationOf(characterId)!.label, replaceable }];
  });
}

/** 待命的人按缺席处理的两项（配置 standby.absenceText、standby.skipAffinity）：开着就返回此刻待命的人，关着为空（总开关关闭时没有人算待命）。 */
export function standbyTreatedAs(runtime: unknown, key: 'absenceText' | 'skipAffinity'): string[] {
  const rules = checkedRules();
  return rules?.standby[key] ? [...partyRosterWithForced(runtime)?.standby ?? []] : [];
}

/**
 * 超员（占名额的人多于上限，只会出在老档）：须由玩家选出谁回去待命，直到不超员。返回多出的人数和可选的人；不超员或没开这一项时为 undefined。
 * 选人走 dismissToStandby。locked＝此刻在战斗中或剧情锁定段：只提示、不拦别的动作，出锁后再让玩家选（总策划 2026-12-19 15:00 定）。
 */
export function overCapacity(runtime: unknown, ctx: { inCombat?: boolean } = {}): { excess: number; candidates: string[]; locked: boolean } | undefined {
  if (!partySwapEnabled() || !checkedRules()?.legacy.overCapacityForceSwap) return undefined;
  const candidates = [...occupyingMembers(runtime)];
  const excess = candidates.length - partyCapacity();
  return excess > 0 ? { excess, candidates, locked: Boolean(ctx.inCombat) || storyLockOf(runtime) !== undefined } : undefined;
}

/**
 * 读档修补：老档里排在候补的人一律算待命（各补一条待命记录，此后不再自动补位）。幂等；总开关关闭时不动存档。
 * 返回转成待命的人和超员人数（超员不在这里处理，由玩家选）。
 */
export function repairPartyStandby(runtime: unknown): { converted: string[]; excess: number } {
  const converted: string[] = [];
  if (!runtime || typeof runtime !== 'object' || !partySwapEnabled()) return { converted, excess: 0 };
  if (checkedRules()?.legacy.waitlistAsStandby) {
    for (const id of partyRosterWithForced(runtime)?.waiting ?? []) { appendStandbyRecord(runtime, id, 'legacyWaitlist'); converted.push(id); }
  }
  return { converted, excess: overCapacity(runtime)?.excess ?? 0 };
}
