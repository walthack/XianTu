import { CONTENT_PACKS, packText } from '../contentPacks';
import { debugLog } from '../diagnostics/debugLog';
import { type AFFINITY_BAND_IDS, GAME_NUMBERS } from '../sceneModule/numbers';
import { AFFINITY_MIN, AFFINITY_MAX, AFFINITY_TIERS, clampAffinity, tierOf } from './affinityLadder';
import { characterSlug, recordedDead } from './partyAbsenceRules';
import { authoritativeAbsentCharacterIds } from './presence';
import { relationshipOf } from './ledger/affinityIdentity';
import { completedEventSet, evaluateLedgerCondition, phaseWindowStatus } from './ledgerConditions';

export type AffinityBound = 'ceiling' | 'floor';
export type AffinityBandId = typeof AFFINITY_BAND_IDS[number];

/** 五档好感：九档按 affinity.bands.tiers 分组，档界由分组推出（加载时已校验每档恰好归一组）。 */
export function affinityBandOf(value: number): AffinityBandId {
  const tier = tierOf(value).id,
    groups = GAME_NUMBERS.affinity.bands.tiers as Record<AffinityBandId, string[]>;
  return (GAME_NUMBERS.affinity.bands.order as AffinityBandId[]).find((id) => groups[id].includes(tier))!;
}
/** 对此人行动的检定难度修正（正数更难）。哪些行动类吃它由 freeAction.classes.<类>.relationCheck 定。 */
export const bandCheckModifier = (value: number): number =>
  (GAME_NUMBERS.affinity.bands.checkModifier as Record<AffinityBandId, number>)[affinityBandOf(value)];
/** 档名正文（内容包文本 affinity.band.<id>）。 */
export const affinityBandLabel = (band: AffinityBandId): string => packText(`affinity.band.${band}`);
/** 角色专属态度只按即时好感查下限，不读取筹码、准备、名分或滞回状态。 */
export function attitudeLabelOf(actorId: string | undefined, favor: number): string | undefined {
  const tiers = CONTENT_PACKS.characterPhases?.phases.find(p => p.actorId === actorId && p.attitudeTiers)?.attitudeTiers;
  const value = clampAffinity(favor);
  const tier = tiers?.findLast(row => value >= row.min);
  return tier && packText(tier.textId);
}

interface Bounds {
  floor: number;
  ceiling: number;
}
interface PhaseRuntime {
  modId?: string;
  events?: Array<{ id: string }>;
  chronicle?: Array<{ stageId: string }>;
  characterPhases?: { v: 1; seen: Record<string, number> };
  affinityJudge?: { stats?: Record<string, number>; bounds?: BoundLedger };
}
/** 触顶／触底通知，每人只留最近一条；seq 单调递增，界面按它取「这一拍新出的」。 */
export interface AffinityBoundNotice {
  seq: number;
  bound: AffinityBound;
  from: number;
  to: number;
  hintTextIds: string[];
}
interface BoundLedger {
  seq: number;
  by: Record<string, AffinityBoundNotice>;
}
type PhaseSave = { 世界?: { 状态?: { 剧本模组?: PhaseRuntime } } };
const runtimeOf = (save: unknown) => (save as PhaseSave | undefined)?.世界?.状态?.剧本模组;

/** 登记的是数组位置，不用 sequence、回合数，也不把换关后的长度当首次登记。 */
export function stampCharacterPhases(save: unknown): number {
  const rt = runtimeOf(save),
    // 只有 done 条件需要首次登记位置。纯窗口阶段不向无关关卡的存档写入元数据。
    phases = CONTENT_PACKS.characterPhases?.phases.filter(p => p.when.some(c => c.path.startsWith('done.')));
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
    descriptions = new Set<string>(),
    leverage = new Set<string>(),
    hintTextIds = new Set<string>();
  let floor = AFFINITY_MIN,
    ceiling = Math.min(staticCap, AFFINITY_MAX);
  let completed: Set<string> | undefined;
  const matched: import('../contentPacks/coreFormats').PackCharacterPhase[] = [];
  for (const phase of CONTENT_PACKS.characterPhases?.phases ?? []) {
    if (!rt || phase.actorId !== actorId || (phase.stageId && phase.stageId !== rt.modId)) continue;
    const seen = rt.characterPhases?.seen?.[phase.id] ?? rt.chronicle?.length ?? 0;
    let unknown = false;
    // 不可靠不能短路：另一个条件明确不成立时，整条阶段就是不成立。
    const matches = phase.when.every((c) => {
      if (!c.path.startsWith('done.')) {
        const result = evaluateLedgerCondition(c, rt, save);
        return c.negate ? result === false : result === true;
      }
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
    matched.push(phase);
    // 人物死亡或权威缺席本身也会关窗，不能把它当成政治局势已经改变的证据。
    if (phase.descriptionTextId && !recordedDead(rt, characterSlug(actorId))
      && !authoritativeAbsentCharacterIds(rt).includes(actorId)) {
      descriptions.add(packText(phase.descriptionTextId));
    }
    for (const tag of phase.leverage ?? []) leverage.add(tag);
    if (phase.hintTextId) hintTextIds.add(phase.hintTextId);
    if (phase.floorTier) floor = Math.max(floor, AFFINITY_TIERS.find((t) => t.id === phase.floorTier)!.min);
    if (phase.ceiling !== undefined) ceiling = Math.min(ceiling, phase.ceiling);
    if (phase.ceilingTier) ceiling = Math.min(ceiling, AFFINITY_TIERS.find((t) => t.id === phase.ceilingTier)!.max);
  }
  const conflict = floor > ceiling;
  // 触顶／触底时给玩家看的提示：只取真正卡住这一侧的阶段的；全局范围卡住的、区间冲突的没有阶段提示。
  const hintsAt = (side: 'floorTier' | 'ceilingTier', edge: number) => [
    ...new Set(
      matched.flatMap((phase) => {
        const tier = AFFINITY_TIERS.find((t) => t.id === phase[side]);
        const limit = side === 'floorTier' ? tier?.min : phase.ceiling ?? tier?.max;
        return !conflict && phase.hintTextId && limit === edge
          ? [phase.hintTextId]
          : [];
      }),
    ),
  ];
  return {
    boundHintTextIds: { floor: hintsAt('floorTier', floor), ceiling: hintsAt('ceilingTier', ceiling) },
    floor: conflict ? AFFINITY_MIN : floor,
    ceiling: conflict ? AFFINITY_MAX : ceiling,
    phaseIds,
    uncertain,
    descriptions: [...descriptions],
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
): { to: number; bound?: AffinityBound; hintTextIds?: string[] } {
  const bounds = resolveCharacterPhases(save, actorId, opts.staticCap);
  const rt = runtimeOf(save);
  if (bounds.conflict && rt) {
    const stats = ((rt.affinityJudge ??= {}).stats ??= {});
    stats.phase_conflict = (stats.phase_conflict || 0) + 1;
    debugLog('story', '人物阶段好感区间冲突，本次只用全局范围', { actorId, phaseIds: bounds.phaseIds });
  }
  // 作者只能越过阶段，保留旧接口上限。
  const bypass = opts.bypassWindow === true && !bounds.conflict;
  const result = applyDirectionalBounds(
    from,
    delta,
    bypass ? { floor: AFFINITY_MIN, ceiling: Math.min(opts.staticCap ?? AFFINITY_MAX, AFFINITY_MAX) } : bounds,
  );
  if (!result.bound) return result;
  const hintTextIds = bypass ? [] : bounds.boundHintTextIds[result.bound];
  if (rt) {
    // 冻结的好感变化流不带 bound，截成 0 的也不进那条流：四个写入点和模型 add 的触顶／触底都在这里留一条，界面读它。
    const ledger = (((rt.affinityJudge ??= {}).bounds ??= { seq: 0, by: {} }) as BoundLedger);
    ledger.by[actorId] = { seq: ++ledger.seq, bound: result.bound, from, to: result.to, hintTextIds };
  }
  return { ...result, hintTextIds };
}

/** 触顶／触底提示正文：有阶段提示用阶段的，没有用通用句（{target}、{applied}＝这回实得的变化）。 */
export function affinityBoundText(notice: Omit<AffinityBoundNotice, 'seq'>, target: string): string {
  if (notice.hintTextIds.length) return notice.hintTextIds.map(packText).join('');
  const applied = notice.to - notice.from;
  return packText(`affinity.bound.${notice.bound}`)
    .split('{target}')
    .join(target)
    .split('{applied}')
    .join(`${applied > 0 ? '+' : ''}${applied}`);
}
/** 触顶／触底通知的当前序号；界面在发出一拍之前记下它。 */
export const affinityBoundSeq = (save: unknown): number => Number(runtimeOf(save)?.affinityJudge?.bounds?.seq) || 0;
/** 序号在 afterSeq 之后的通知（这一拍新出的）换成给玩家看的句子，按发生先后。 */
export function affinityBoundLines(save: unknown, afterSeq: number): string[] {
  const nameOf = (actorId: string) =>
    String((relationshipOf(save as never, actorId)?.profile as { 名字?: unknown } | undefined)?.名字 || actorId);
  const by = runtimeOf(save)?.affinityJudge?.bounds?.by;
  if (!by || typeof by !== 'object') return [];
  return Object.entries(by)
    .filter(([, notice]) => notice?.seq > afterSeq && (notice.bound === 'ceiling' || notice.bound === 'floor'))
    .sort((a, b) => a[1].seq - b[1].seq)
    .map(([actorId, notice]) =>
      affinityBoundText({ ...notice, hintTextIds: Array.isArray(notice.hintTextIds) ? notice.hintTextIds : [] }, nameOf(actorId)),
    );
}

export function windowClosed(save: unknown, windowId: string) {
  return phaseWindowStatus(runtimeOf(save), windowId);
}
