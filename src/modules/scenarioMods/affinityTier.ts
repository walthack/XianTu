/**
 * AI 好感判定的档位换算（纯函数；主仓结算 affinityJudge.ts 与 8095 切片共用同一份）。数值全部在 game-numbers 的 affinity.judge。
 */
import { GAME_NUMBERS } from '../sceneModule/numbers';
import { clampAffinity, stanceOf } from './affinityLadder';

const judgeConfig = () => GAME_NUMBERS.affinity.judge;

export interface TierDelta {
  /** 实际要加的整数分值（带符号）。 */
  delta: number;
  base: number; resistance: number; repeat: number;
  /** 档位非零、只因窗口内重复次数用尽而得 0。 */
  worn: boolean;
}

/**
 * 档位 → 分值（纯函数）：tierBase[|档位|] × 正向阻力 × 重复递减。
 * - 正向阻力只看当前好感：≤ deepHostileAtOrBelow 乘 deepHostile，否则姿态为 low 乘 lowStance，其余 1；负向一律 1。
 * - 重复递减只管正向：repeat.factors[窗口内此人已得正向的次数]，超出取末项；负向不递减。
 * - 取整：对绝对值四舍五入（.5 进位）；档位非零且重复系数不为 0 时，结果绝对值至少 minAppliedAbs——
 *   阻力再大也不会把一次真实的善意取整成 0，深度敌对阶段不至于永久零增长。重复系数为 0 时结果才是 0（窗口过后恢复）。
 * 档位不是 -maxAbsTier..maxAbsTier 的整数按 0 算。
 */
export function tierAffinityDelta(tier: number, currentAffinity: number, repeatUsed = 0): TierDelta {
  const cfg = judgeConfig(), abs = Math.abs(tier);
  const base = Number.isInteger(tier) && abs >= 1 && abs <= cfg.maxAbsTier ? Number((cfg.tierBase as Record<string, number>)[String(abs)]) || 0 : 0;
  if (!base) return { delta: 0, base: 0, resistance: 1, repeat: 1, worn: false };
  const positive = tier > 0, current = clampAffinity(Number(currentAffinity) || 0);
  const resistance = !positive ? 1 : current <= cfg.resistance.deepHostileAtOrBelow ? cfg.resistance.deepHostile : stanceOf(current) === 'low' ? cfg.resistance.lowStance : 1;
  const factors = cfg.repeat.factors, repeat = positive ? Number(factors[Math.min(Math.max(0, Math.floor(repeatUsed)), factors.length - 1)]) : 1;
  if (!(repeat > 0)) return { delta: 0, base, resistance, repeat, worn: true };
  const magnitude = Math.max(cfg.minAppliedAbs, Math.round(base * resistance * repeat));
  return { delta: positive ? magnitude : -magnitude, base, resistance, repeat, worn: false };
}
