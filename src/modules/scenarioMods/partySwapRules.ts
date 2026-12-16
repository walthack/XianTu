/** 满员换人 S-1。这里只回答规则问题，后续接入动作时由调用方先检查 partySwapEnabled。 */
import rulesJson from '../../../mod-kit/party-swap-rules.json';
import ledgerOverrides from '../../../mod-kit/entity-ledger/overrides.json';
import { NATION_LINES } from '../contentPacks/nationLines';
import { logEventOnce } from '../diagnostics/log';
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { partyRosterWithForced } from './partyLedger';
import { indexIds, playerLedgerRules } from './playerLedgerRules';
import { STAGE_REGION } from './reputationLedger';

export { partyForcedMembers } from './partyLedger';

const textKeys = ['swap', 'decline', 'recall', 'entrySwap', 'standbyNote', 'forceSwapNote'] as const;
export interface StandbyLocation { characterId: string; locationId: string; label: string }
export interface PartySwapRules {
  version: 1;
  note: string;
  enabled: boolean;
  extraLines: Array<{ lineId: string; regions: string[] }>;
  lineEntries: Array<{ lineId: string; eventIds: string[]; note?: string }>;
  inLineFullPolicy: 'swapAtJoin' | 'waitlist';
  entrySwapWithoutJoin: boolean;
  recall: { anytimeWhenNotFull: boolean; swapOnlyAtLineEntry: boolean };
  standby: { absenceText: boolean; skipAffinity: boolean };
  standbyLocations: StandbyLocation[];
  legacy: { waitlistAsStandby: boolean; overCapacityForceSwapAtNextEntry: boolean };
  texts: Record<typeof textKeys[number], string>;
}

let override: PartySwapRules | undefined;
export const partySwapRules = (): PartySwapRules => override ?? (rulesJson as PartySwapRules);
export function setPartySwapRulesForTest(rules?: PartySwapRules): void {
  override = rules;
  checked = undefined;
}

const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
export function validatePartySwapRules(rules: PartySwapRules): string[] {
  const errors: string[] = [];
  if (rules?.version !== 1) errors.push('version 必须为 1');
  if (!nonempty(rules?.note)) errors.push('缺少 note');
  for (const key of ['extraLines', 'lineEntries', 'standbyLocations'] as const) {
    if (!Array.isArray(rules?.[key])) errors.push(key + ' 必须是数组');
  }
  if (errors.length) return errors;
  if (rules.inLineFullPolicy !== 'swapAtJoin' && rules.inLineFullPolicy !== 'waitlist') errors.push('inLineFullPolicy 只允许 swapAtJoin 或 waitlist');
  for (const [key, value] of Object.entries({
    enabled: rules.enabled, entrySwapWithoutJoin: rules.entrySwapWithoutJoin,
    'recall.anytimeWhenNotFull': rules.recall?.anytimeWhenNotFull, 'recall.swapOnlyAtLineEntry': rules.recall?.swapOnlyAtLineEntry,
    'standby.absenceText': rules.standby?.absenceText, 'standby.skipAffinity': rules.standby?.skipAffinity,
    'legacy.waitlistAsStandby': rules.legacy?.waitlistAsStandby, 'legacy.overCapacityForceSwapAtNextEntry': rules.legacy?.overCapacityForceSwapAtNextEntry,
  })) if (typeof value !== 'boolean') errors.push(key + ' 必须是布尔值');
  for (const key of textKeys) if (!nonempty(rules.texts?.[key])) errors.push('缺少 texts.' + key);

  const lineIds = new Set(NATION_LINES.map(line => line.lineId));
  const regions = new Set(NATION_LINES.flatMap(line => line.regions));
  const stageRegions = new Set<string>(Object.values(ledgerOverrides.stageRegions));
  for (const line of rules.extraLines) {
    if (!nonempty(line?.lineId) || lineIds.has(line.lineId)) errors.push('extraLines.lineId 缺失或重复 ' + line?.lineId);
    else lineIds.add(line.lineId);
    if (!Array.isArray(line?.regions) || !line.regions.length) errors.push('extraLines 缺少 regions');
    else for (const region of line.regions) {
      if (!stageRegions.has(region) || regions.has(region)) errors.push('extraLines.regions 未知或重复 ' + region);
      regions.add(region);
    }
  }
  for (const region of stageRegions) if (!regions.has(region)) errors.push('缺少地区对应的 lineId ' + region);

  const events = indexIds('event'), seenLines = new Set<string>(), seenEvents = new Set<string>();
  for (const entry of rules.lineEntries) {
    if (!lineIds.has(entry?.lineId) || seenLines.has(entry.lineId)) errors.push('lineEntries.lineId 未知或重复 ' + entry?.lineId);
    else seenLines.add(entry.lineId);
    if (!Array.isArray(entry?.eventIds) || !entry.eventIds.length) errors.push('缺少 eventIds ' + entry?.lineId);
    else for (const id of entry.eventIds) {
      if (!events.has(id) || seenEvents.has(id)) errors.push('入口 eventId 未知或重复 ' + id);
      seenEvents.add(id);
    }
  }
  // 必填范围取在册的 stageRegions。新包可先注册线或交付尚未进入实体索引的关卡。
  for (const line of [...NATION_LINES, ...rules.extraLines]) {
    if (Array.isArray(line?.regions) && line.regions.some(region => stageRegions.has(region)) && !seenLines.has(line.lineId)) {
      errors.push('lineEntries 缺少入口 ' + line.lineId);
    }
  }

  const characters = indexIds('character'), locations = indexIds('location'), seen = new Set<string>();
  for (const item of rules.standbyLocations) {
    if (!characters.has(item?.characterId) || seen.has(item.characterId)) errors.push('standbyLocations.characterId 未知或重复 ' + item?.characterId);
    else seen.add(item.characterId);
    if (!nonempty(item?.locationId) || (!locations.has(item.locationId) && !item.locationId.startsWith('placeholder.'))) errors.push('未知 locationId ' + item?.locationId);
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
export const hostEventId = (eventId: string): string => eventId.split('_ins_')[0];

export function lineEntryOf(eventId: string): string | undefined {
  if (!eventId) return undefined;
  const host = hostEventId(eventId);
  return checkedRules()?.lineEntries.find(entry => entry.eventIds.includes(host))?.lineId;
}
export const isLineEntry = (eventId: string): boolean => lineEntryOf(eventId) !== undefined;

export function lineOfStage(stageId: string): string | undefined {
  const rules = checkedRules(), region = STAGE_REGION[stageId];
  if (!rules || !region) return undefined;
  return [...NATION_LINES, ...rules.extraLines].find(line => line.regions.includes(region))?.lineId;
}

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

export interface SwapContext { kind: 'join' | 'entry' | 'recall'; eventId?: string }
export function swapAllowed(runtime: unknown, ctx: SwapContext): { allowed: boolean; reason: string } {
  const rules = checkedRules();
  if (!rules) return { allowed: false, reason: 'invalid_rules' };
  const entry = isLineEntry(ctx.eventId ?? '');
  if (ctx.kind === 'entry') {
    if (!entry) return { allowed: false, reason: 'not_entry' };
    return rules.entrySwapWithoutJoin ? { allowed: true, reason: 'swap_at_entry' } : { allowed: false, reason: 'entry_disabled' };
  }
  const members = readOccupants(runtime);
  if (!members) return { allowed: false, reason: 'roster_unavailable' };
  const full = members.size >= partyCapacity();
  if (ctx.kind === 'join') {
    if (!full) return { allowed: false, reason: 'not_full' };
    if (entry) return { allowed: true, reason: 'swap_at_entry' };
    return rules.inLineFullPolicy === 'swapAtJoin'
      ? { allowed: true, reason: 'in_line_exception' }
      : { allowed: false, reason: 'waitlist' };
  }
  if (ctx.kind === 'recall') {
    if (!full && rules.recall.anytimeWhenNotFull) return { allowed: true, reason: 'not_full_direct' };
    if (full && entry && rules.recall.swapOnlyAtLineEntry) return { allowed: true, reason: 'swap_at_entry' };
  }
  return { allowed: false, reason: 'recall_unavailable' };
}
