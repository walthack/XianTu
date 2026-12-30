/**
 * 共享数值权威。
 * 权威源：mod-kit/numbers-{combat,progress,runtime,assist}.json（分包，加载时合并为同一 GAME_NUMBERS 形状；assist＝同伴助战）。
 * 兼容生成物：mod-kit/game-numbers.qingyu.json（scripts/merge-game-numbers.mjs；调用方勿散落读多路径，一律经本模块）。
 * 热改：applyTuning → applyGameNumbers；失败整份退回。
 */
import combatPack from '../../../mod-kit/numbers-combat.json';
import progressPack from '../../../mod-kit/numbers-progress.json';
import runtimePack from '../../../mod-kit/numbers-runtime.json';
import assistPack from '../../../mod-kit/numbers-assist.json';
import { mergeNumberPacks, validateAgainstRegistry, type DYNAMIC_LOSE_OUTCOMES } from './numbersRegistry';

const numError = (code: string, message: string): Error => Object.assign(Error(`[${code}] ${message}`), { code });

export const AFFINITY_BAND_IDS = ['veryLow', 'low', 'neutral', 'high', 'veryHigh'] as const;
export const AFFINITY_TIER_IDS = ['nemesis', 'grudge', 'hostile', 'wary', 'stranger', 'acquainted', 'trusted', 'close', 'sworn'] as const;

const sameIds = (actual: unknown, expected: readonly string[]) =>
  Array.isArray(actual) && actual.length === expected.length && expected.every((id, i) => actual[i] === id);
const sameKeys = (table: unknown, ids: readonly string[]) =>
  !!table && typeof table === 'object' && !Array.isArray(table)
  && Object.keys(table).length === ids.length && ids.every(id => Object.hasOwn(table, id));

/**
 * 五档好感（affinity.bands）体检：九档每档恰好出现一次、每组在九档顺序上连续、五组先后与 order 一致，checkModifier 的键与 order 齐全且为整数。
 * 档界不在配置里写数字，由分组推出（见 scenarioMods/characterPhases.ts 的 affinityBandOf）。返回错误列表，空 = 通过。
 */
export function validateAffinityBands(affinity: unknown): string[] {
  const { tiers, bands } = (affinity || {}) as {
    tiers?: Record<string, number[]>;
    bands?: { order?: unknown; tiers?: Record<string, unknown>; checkModifier?: Record<string, unknown> };
  };
  const order = AFFINITY_BAND_IDS;
  if (!bands || !sameIds(bands.order, order)) return ['affinity.bands.order 须按顺序包含完整五档'];
  if (!tiers || !sameKeys(tiers, AFFINITY_TIER_IDS)) return ['affinity.tiers 须且仅须包含完整九档'];
  const errors: string[] = [];
  let previousMax: number | undefined;
  for (const id of AFFINITY_TIER_IDS) {
    const pair = tiers[id];
    if (!Array.isArray(pair) || pair.length !== 2 || !Number.isSafeInteger(pair[0]) || !Number.isSafeInteger(pair[1])
      || pair[0] > pair[1] || (previousMax !== undefined && pair[0] !== previousMax + 1)) {
      return [`affinity.tiers.${id} 须为有效整数区间，且与上一档连续不重叠`];
    }
    previousMax = pair[1];
  }
  const groups = bands.tiers, modifiers = bands.checkModifier;
  if (!groups || !sameKeys(groups, order) || order.some(id => !Array.isArray(groups[id]) || !groups[id].length)) {
    errors.push('affinity.bands.tiers 须给每一档一个非空的九档 id 数组，不多不少');
  } else if (!sameIds(order.flatMap(id => groups[id]), AFFINITY_TIER_IDS)) {
    errors.push('affinity.bands.tiers 须按 order 把九档连续分组，每档恰好出现一次');
  }
  if (!modifiers || !sameKeys(modifiers, order) || order.some(id => !Number.isInteger(modifiers[id]))) {
    errors.push('affinity.bands.checkModifier 须给每一档一个整数，不多不少');
  }
  return errors;
}

function loadDefaults(): Record<string, unknown> {
  const merged = mergeNumberPacks(
    runtimePack as Record<string, unknown>,
    combatPack as Record<string, unknown>,
    progressPack as Record<string, unknown>,
    assistPack as Record<string, unknown>,
  );
  const cold = [...validateAgainstRegistry(merged, 'cold'), ...validateAffinityBands(merged.affinity)];
  if (cold.length) throw numError('LCQ-NUM-007', `默认数值包未通过 registry：${cold.join('；')}`);
  return merged;
}

/** Shared numeric authority. H1 may call applyGameNumbers after validating tuning.json. */
export const GAME_NUMBERS = structuredClone(loadDefaults()) as typeof import('../../../mod-kit/game-numbers.qingyu.json');

export function applyGameNumbers(patch: unknown): void {
  const next = structuredClone(GAME_NUMBERS);
  const merge = (target: any, value: any, path: string): void => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw numError('LCQ-NUM-001', `数值配置对象无效：${path}`);
    for (const [key, v] of Object.entries(value)) {
      if (!(key in target)) throw numError('LCQ-NUM-002', `未知数值配置：${path}.${key}`);
      if (v && typeof v === 'object' && !Array.isArray(v)) merge(target[key], v, `${path}.${key}`);
      else if (typeof v !== typeof target[key] || (typeof v === 'number' && !Number.isFinite(v))) throw numError('LCQ-NUM-003', `数值配置类型无效：${path}.${key}`);
      else target[key] = v;
    }
  };
  merge(next, patch, 'numbers');
  if (
    next.levels.gapOne < 0 || next.levels.gapMany < next.levels.gapOne
    || next.combat.simulation.minWinRate < 0 || next.combat.simulation.maxWinRate > 1
    || next.combat.simulation.minWinRate > next.combat.simulation.maxWinRate
    || next.training.progressPerLevel <= 0
    || Object.values(next.currency).some((v: number) => v <= 0)
  ) throw numError('LCQ-NUM-004', '数值配置范围无效');
  const goalProfiles = next.goalModifiers as Record<string, { factorProfile: string; levelGap: boolean }>;
  if (
    !goalProfiles.default
    || Object.values(goalProfiles).some(profile => !profile || typeof profile.factorProfile !== 'string'
      || (profile.factorProfile !== 'scene' && !(profile.factorProfile in next.weights))
      || typeof profile.levelGap !== 'boolean')
  ) throw numError('LCQ-NUM-005', '目标修正配置无效');

  const registryProblems = [...validateAgainstRegistry(next, 'patch'), ...validateAffinityBands(next.affinity)];
  // 全局上下限由多个模块在启动时读取，九档内部边界则支持热改。
  if (next.affinity.range.min !== GAME_NUMBERS.affinity.range.min || next.affinity.range.max !== GAME_NUMBERS.affinity.range.max) {
    registryProblems.push('affinity.range 全局上下限变更须重启');
  }
  if (registryProblems.length) throw numError('LCQ-NUM-008', `数值 registry 范围／类型无效：${registryProblems.join('；')}`);

  // Keep nested references alive for H1 readers and already-imported defaults.
  const before = structuredClone(GAME_NUMBERS);
  merge(GAME_NUMBERS, next, 'numbers');
  // 模块自带的体检（自由行动、判定线等）：不过就退回合并前的数值并报错，热改整份拒绝。
  const problems = numbersValidators.flatMap(check => check());
  if (problems.length) {
    merge(GAME_NUMBERS, before, 'numbers');
    throw numError('LCQ-NUM-006', `数值体检未通过：${problems.join('；')}`);
  }
}

/** 回合制点招（合同 meta.playMode=turn_menu）的配置：招式档位、补位招、场合招、装配锁定与敌方意图显示开关等。回合制各处一律经这里读，不直接摸 JSON。 */
// JSON 的字符串类型按冷启动和热改均已校验的枚举收窄。
export type TurnMenuConfig = typeof GAME_NUMBERS.combat.turnMenu & {
  dynamicBattle: { loseOutcome: typeof DYNAMIC_LOSE_OUTCOMES[number] };
};
export const turnMenuConfig = (): TurnMenuConfig => GAME_NUMBERS.combat.turnMenu as TurnMenuConfig;

const numbersValidators: Array<() => string[]> = [];
/** 模块在加载时登记自己的数值体检（读 GAME_NUMBERS，返回错误列表，空 = 通过）；applyGameNumbers 合并后逐个跑。 */
export function registerNumbersValidator(check: () => string[]): void {
  if (!numbersValidators.includes(check)) numbersValidators.push(check);
}
/** "training.successProgress" 这类对已有数值键的引用；数字原样返回，查不到是 NaN。 */
export function resolveNumberRef(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  let node: unknown = GAME_NUMBERS;
  for (const part of value.split('.')) node = (node as Record<string, unknown> | undefined)?.[part];
  return typeof node === 'number' ? node : NaN;
}
export const boundedStat = (n: number): number => Math.max(-GAME_NUMBERS.factors.statCap, Math.min(GAME_NUMBERS.factors.statCap, Math.round((n - GAME_NUMBERS.factors.center) / GAME_NUMBERS.factors.statDivisor)));
export const boundedLuck = (n: number): number => Math.max(-GAME_NUMBERS.factors.luckCap, Math.min(GAME_NUMBERS.factors.luckCap, Math.round((n - GAME_NUMBERS.factors.center) / GAME_NUMBERS.factors.luckDivisor)));
