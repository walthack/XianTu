/**
 * 人物线／支线门槛检查（跨国人物线设计稿 v2 §4.2 第 6 条；总策划 2026-12-09 15:46：先记现状名单、只拦新增）。
 * 门槛＝整线 entry 和每拍 requires。只许玩家看得见的条件；下面三种算违规：
 * - otherEvent：读了不是本线自己拍的事件（eventDone／eventActive／preparationDone）——人物线不该绑在别的线走到哪一拍上；
 * - hiddenFact：读了玩家知识账（knownFact）——隐藏知情不当门槛；
 * - foreignFlag：读了不是本线自己写下的状态（flag／stateScoreAtLeast 里的 stateId 不是本线 setState 写的）。
 * 现状名单在 tests/line-gate-baseline.json，tests/lineGateRatchet.test.mjs 只拦名单之外新增的；改掉一条就从名单里删一条。
 * closeWhen（关窗）不查：稿里只管门槛。
 */
import type { LineCondition, QuestLine } from './questLines';

export type LineGateViolationKind = 'otherEvent' | 'hiddenFact' | 'foreignFlag';
export interface LineGateViolation { lineId: string; where: string; kind: LineGateViolationKind; ref: string }

export function lineGateViolations(lines: readonly QuestLine[]): LineGateViolation[] {
  const out: LineGateViolation[] = [];
  for (const line of lines) {
    const beats = line.beats as any[];
    const ownEvents = new Set<string>(beats.map(beat => beat.eventId));
    const ownStates = new Set<string>(beats.flatMap(beat => [...(beat.onComplete || []), ...(beat.onExpire || []), ...Object.values(beat.byAction || {}).flat()])
      .filter((effect: any) => effect?.kind === 'setState').map((effect: any) => effect.stateId));
    const seen = new Set<string>();
    const add = (where: string, kind: LineGateViolationKind, ref: string) => {
      const key = `${where}|${kind}|${ref}`;
      if (!seen.has(key)) { seen.add(key); out.push({ lineId: line.id, where, kind, ref }); }
    };
    const walk = (c: LineCondition | undefined, where: string): void => {
      if (!c) return;
      if ('all' in c) return c.all.forEach(item => walk(item, where));
      if ('any' in c) return c.any.forEach(item => walk(item, where));
      if ('not' in c) return walk(c.not, where);
      const event = 'eventDone' in c ? c.eventDone : 'eventActive' in c ? c.eventActive : 'preparationDone' in c ? c.preparationDone.eventId : undefined;
      if (event !== undefined && !ownEvents.has(event)) add(where, 'otherEvent', event);
      if ('knownFact' in c) add(where, 'hiddenFact', c.knownFact);
      if ('flag' in c && !ownStates.has(c.flag.id)) add(where, 'foreignFlag', c.flag.id);
      if ('stateScoreAtLeast' in c) for (const term of c.stateScoreAtLeast.terms) if (!ownStates.has(term.stateId)) add(where, 'foreignFlag', term.stateId);
    };
    walk(line.entry, 'entry');
    for (const beat of beats) walk(beat.requires, beat.id);
  }
  return out;
}
