import { CONTENT_PACKS } from '../contentPacks';
import { debugLog } from '../diagnostics/debugLog';
import { AFFINITY_MIN, AFFINITY_MAX, AFFINITY_TIERS, clampAffinity } from './affinityLadder';
import { completedEventSet, evaluateLedgerCondition, phaseWindowStatus } from './ledgerConditions';

export type AffinityBound = 'ceiling' | 'floor';
interface Bounds {
  floor: number;
  ceiling: number;
}
interface PhaseRuntime {
  modId?: string;
  events?: Array<{ id: string }>;
  chronicle?: Array<{ stageId: string }>;
  characterPhases?: { v: 1; seen: Record<string, number> };
  affinityJudge?: { stats?: Record<string, number> };
}
type PhaseSave = { 世界?: { 状态?: { 剧本模组?: PhaseRuntime } } };
const runtimeOf = (save: unknown) => (save as PhaseSave | undefined)?.世界?.状态?.剧本模组;

/** 登记的是数组位置，不用 sequence、回合数，也不把换关后的长度当首次登记。 */
export function stampCharacterPhases(save: unknown): number {
  const rt = runtimeOf(save),
    phases = CONTENT_PACKS.characterPhases?.phases;
  if (!rt || typeof rt !== 'object' || !phases?.length) return 0;
  if (
    !rt.characterPhases?.seen ||
    typeof rt.characterPhases.seen !== 'object' ||
    Array.isArray(rt.characterPhases.seen)
  ) {
    rt.characterPhases = { v: 1, seen: {} };
  }
  const seen = rt.characterPhases.seen;
  let added = 0;
  for (const { id } of phases) {
    if (Object.hasOwn(seen, id)) continue;
    seen[id] = rt.chronicle?.length ?? 0;
    added++;
  }
  return added;
}

export function resolveCharacterPhases(save: unknown, actorId: string, staticCap = AFFINITY_MAX) {
  const rt = runtimeOf(save);
  const phaseIds: string[] = [],
    uncertain: string[] = [],
    leverage = new Set<string>(),
    hintTextIds = new Set<string>();
  let floor = AFFINITY_MIN,
    ceiling = Math.min(staticCap, AFFINITY_MAX);
  let completed: Set<string> | undefined;
  for (const phase of CONTENT_PACKS.characterPhases?.phases ?? []) {
    if (!rt || phase.actorId !== actorId) continue;
    const seen = rt.characterPhases?.seen?.[phase.id] ?? rt.chronicle?.length ?? 0;
    let unknown = false;
    // 不可靠不能短路：另一个条件明确不成立时，整条阶段就是不成立。
    const matches = phase.when.every((c) => {
      if (!c.path.startsWith('done.')) return evaluateLedgerCondition(c, rt, save) === true;
      const id = c.path.slice('done.'.length);
      const done = (completed ??= completedEventSet(rt)).has(id);
      if (
        !done &&
        (rt.modId === c.stageId
          ? !rt.events?.some((event) => event.id === id)
          : rt.chronicle?.some((entry, i) => i < seen && entry.stageId === c.stageId))
      ) {
        unknown = true;
        return true;
      }
      return c.operator === 'eq' ? done === c.value : done !== c.value;
    });
    if (!matches) continue;
    if (unknown) {
      uncertain.push(phase.id);
      continue;
    }
    phaseIds.push(phase.id);
    for (const tag of phase.leverage ?? []) leverage.add(tag);
    if (phase.hintTextId) hintTextIds.add(phase.hintTextId);
    if (phase.floorTier) floor = Math.max(floor, AFFINITY_TIERS.find((t) => t.id === phase.floorTier)!.min);
    if (phase.ceilingTier) ceiling = Math.min(ceiling, AFFINITY_TIERS.find((t) => t.id === phase.ceilingTier)!.max);
  }
  const conflict = floor > ceiling;
  return {
    floor: conflict ? AFFINITY_MIN : floor,
    ceiling: conflict ? AFFINITY_MAX : ceiling,
    phaseIds,
    uncertain,
    leverage: [...leverage],
    hintTextIds: [...hintTextIds],
    conflict,
  };
}

/** 只限制继续向外走的增量，阶段变化不重写原值。 */
export function applyDirectionalBounds(
  from: number,
  delta: number,
  bounds: Bounds,
  opts: { bypassWindow?: boolean } = {},
): { to: number; bound?: AffinityBound } {
  const { floor, ceiling } =
    opts.bypassWindow === true || bounds.floor > bounds.ceiling
      ? { floor: AFFINITY_MIN, ceiling: AFFINITY_MAX }
      : bounds;
  const target = from + delta;
  const limited = delta > 0 ? Math.max(from, Math.min(ceiling, target)) : Math.min(from, Math.max(floor, target));
  const to = clampAffinity(limited);
  return limited === target ? { to } : { to, bound: delta > 0 ? 'ceiling' : 'floor' };
}

export function settleAffinityDelta(
  save: unknown,
  actorId: string,
  from: number,
  delta: number,
  opts: { staticCap?: number; bypassWindow?: boolean } = {},
) {
  const bounds = resolveCharacterPhases(save, actorId, opts.staticCap);
  const rt = runtimeOf(save);
  if (bounds.conflict && rt) {
    const stats = ((rt.affinityJudge ??= {}).stats ??= {});
    stats.phase_conflict = (stats.phase_conflict || 0) + 1;
    debugLog('story', '人物阶段好感区间冲突，本次只用全局范围', { actorId, phaseIds: bounds.phaseIds });
  }
  // 作者只能越过阶段，保留旧接口上限。
  return applyDirectionalBounds(
    from,
    delta,
    opts.bypassWindow === true && !bounds.conflict
      ? { floor: AFFINITY_MIN, ceiling: Math.min(opts.staticCap ?? AFFINITY_MAX, AFFINITY_MAX) }
      : bounds,
  );
}

export function windowClosed(save: unknown, windowId: string) {
  return phaseWindowStatus(runtimeOf(save), windowId);
}
