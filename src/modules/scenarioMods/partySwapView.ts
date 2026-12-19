/**
 * 队伍换人的界面入口（规则库 R-025、R-026）：给同伴面板和超员弹层用的显示数据，以及解散、接回两个动作。
 * 界面只经这里调 partySwapRules.ts：战斗状态（partyInCombat）和所在地点都在这里从存档读出再传下去，调用处不用也不能自己传。
 * 总开关关闭时 partySwapView 为 undefined，两个动作不做，界面上什么都不出。
 */
import { entityName } from './namedEntities';
import { repairPartyPresence } from './loadRepairs';
import { syncPartyRejoinActions } from './partyRejoinActions';
import { partyRosterWithForced } from './partyLedger';
import {
  dismissToStandby, overCapacity, partyInCombat, partyLockOf, partySwapEnabled, partySwapRules,
  recallFromStandby, recallOptions, standbyLocationOf, swapAllowed,
} from './partySwapRules';
import { currentLocation } from './travel/travelLedger';

export interface PartySwapMember { id: string; name: string; forced: boolean; dismissLabel?: string }
export interface PartySwapStandby {
  id: string; name: string; place: string;
  /** 人在他的待命地点、此刻可以接回。 */
  here: boolean;
  recallLabel: string;
  /** 非空＝队伍已满，接回要从中选一人换下。 */
  replace: Array<{ id: string; name: string; label: string }>;
}
export interface PartySwapView {
  /** 战斗中或剧情锁定段：解散、接回都点不了，显示这句（规则表 lockedNote）。 */
  lockNote?: string;
  members: PartySwapMember[];
  standby: PartySwapStandby[];
  /** 老档超员：mustChoose 为真时须先选出回去待命的人，别的动作先拦住；在锁里、或没有一个人可选（都没有待命地点）时只提示。 */
  over?: { excess: number; note: string; mustChoose: boolean; candidates: string[] };
}

const runtimeOf = (save: unknown): unknown => (save as any)?.世界?.状态?.剧本模组;
const fill = (text: string, values: Record<string, string>): string => text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all);
const nameOf = (id: string): string => entityName('character', id);

export function partySwapView(save: unknown): PartySwapView | undefined {
  const runtime = runtimeOf(save);
  if (!runtime || !partySwapEnabled()) return undefined;
  const party = partyRosterWithForced(runtime);
  if (!party) return undefined;
  const texts = partySwapRules().texts;
  const inCombat = partyInCombat(save);
  const locked = partyLockOf(save) !== undefined;
  const members = [...party.roster].map(id => {
    const forced = party.forced.has(id), place = standbyLocationOf(id)?.label;
    return { id, name: nameOf(id), forced, ...(!forced && place ? { dismissLabel: fill(texts.dismiss, { name: nameOf(id), place }) } : {}) };
  });
  const recallable = new Map(recallOptions(runtime, { locationId: currentLocation(save as any).canonicalLocationId, inCombat }).map(option => [option.characterId, option]));
  const standby = [...party.standby].flatMap(id => {
    const place = standbyLocationOf(id);
    // 已死或养伤的人接不回来，不列。
    if (!place || swapAllowed(runtime, { kind: 'recall', characterId: id, locationId: place.locationId }).reason === 'dead_or_recovering') return [];
    const option = recallable.get(id);
    return [{
      id, name: nameOf(id), place: place.label, here: option !== undefined, recallLabel: fill(texts.recall, { name: nameOf(id) }),
      replace: (option?.replaceable ?? []).map(out => ({ id: out, name: nameOf(out), label: fill(texts.swap, { name: nameOf(out), new: nameOf(id) }) })),
    }];
  });
  const excess = overCapacity(runtime, { inCombat });
  // 弹层里的按钮只出给有解散按钮的候选人；一个都没有时不能强制选，否则弹层没有按钮、关不掉。
  const choosable = members.some(member => member.dismissLabel !== undefined && excess?.candidates.includes(member.id));
  return {
    ...(locked ? { lockNote: texts.lockedNote } : {}),
    members, standby,
    ...(excess ? { over: { excess: excess.excess, note: choosable ? texts.forceSwapNote : texts.forceSwapEmptyNote, mustChoose: !excess.locked && choosable, candidates: excess.candidates } } : {}),
  };
}

/** 动作做成后对一次：入队拍的换人按钮跟着此刻在队的人重组，离场名单、同行名单按改后的在队账对。 */
function afterChange(save: unknown): void {
  syncPartyRejoinActions(runtimeOf(save));
  repairPartyPresence(save);
}

/** 解散 characterId（回他的据点或商号待命）。note＝做成后给玩家看的一句（规则表 standbyNote）。 */
export function partySwapDismiss(save: unknown, characterId: string): { ok: boolean; reason: string; note?: string } {
  const result = dismissToStandby(runtimeOf(save), characterId, { inCombat: partyInCombat(save) });
  if (!result.ok) return result;
  afterChange(save);
  return { ...result, note: fill(partySwapRules().texts.standbyNote, { name: nameOf(characterId), place: standbyLocationOf(characterId)?.label ?? '' }) };
}

/** 在此地接回 characterId；队伍已满时带 replaceId（换下谁）。 */
export function partySwapRecall(save: unknown, characterId: string, replaceId?: string): { ok: boolean; reason: string; note?: string } {
  const result = recallFromStandby(runtimeOf(save), characterId, {
    locationId: currentLocation(save as any).canonicalLocationId, inCombat: partyInCombat(save), replaceId,
  });
  if (!result.ok) return result;
  afterChange(save);
  return replaceId
    ? { ...result, note: fill(partySwapRules().texts.standbyNote, { name: nameOf(replaceId), place: standbyLocationOf(replaceId)?.label ?? '' }) }
    : result;
}
