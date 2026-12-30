import { assistModifier } from './assist';
import { peekActionDice } from './dice';
import { levelModifier } from './levels';
import { GAME_NUMBERS } from './numbers';
import { playerParty } from './queries';
import { finishActionPhase, type ActionPhase } from './scene';
import { applyStatus, statusMode, statusRollModifier } from './statuses';
import { pickFace, resolveCheck, resolveSettings, rollMode } from './tiers';
import type { Contract, SceneContext, SceneState } from './types';

export interface CombatInput { mode: 'action' | 'dialogue'; text: string }
// 模型给各分支的叙事、目标轨道落点、敌方响应动作和主角代价。免骰只给 resolution，不捏造骰面或档位。
export interface TurnEffect {
  text: string;
  progress?: { track: string; step: number };
  enemyReaction: string[];
  cost: { text: string; status?: string };
}
export type TurnVerdict = { feasible: boolean; consumeBeat: boolean; target: string | null } & (
  | { roll: false; difficulty: null; resolution: TurnEffect }
  | { roll: true; difficulty: number; grounded: boolean; success: TurnEffect; failure: TurnEffect }
);

function rollTurn(c: Contract, state: SceneState, ctx: SceneContext, pc: string, v: Extract<TurnVerdict, { roll: true }>) {
  const index = state.cursors.action;
  const faces = peekActionDice(state);
  state.cursors.action++;
  state.counters.checks++;
  const { advantage, disadvantage } = statusMode(state, c, ctx, pc, 'action');
  const mode = rollMode(advantage, disadvantage);
  const modifier = ctx.factors + assistModifier(c, state, ctx, 'action') + statusRollModifier(state, c, ctx, pc, 'action')
    + levelModifier(state.levels?.[pc], v.target ? state.levels?.[v.target] : undefined);
  const check = resolveCheck({ face: pickFace(faces, mode), modifier, difficulty: v.difficulty, grounded: v.grounded }, resolveSettings(c.settings));
  return { ...check, index, faces, mode, modifier };
}

export interface TurnReceipt extends ActionPhase {
  beat: number;
  input: CombatInput;
  verdict: TurnVerdict;
  check?: ReturnType<typeof rollTurn>;
  effect: TurnEffect;
}

// 宿主已克隆存档并校验整份裁决。骰面只选分支，免骰分支由模型直接给出，均不经过招式计划。
export function settleFreeTurn(c: Contract, state: SceneState, ctx: SceneContext, input: CombatInput, verdict: TurnVerdict): TurnReceipt {
  const pc = playerParty(c)!.id;
  const check = verdict.roll ? rollTurn(c, state, ctx, pc, verdict) : undefined;
  const effect = !verdict.roll ? verdict.resolution :
    check?.tier === 'success' || check?.tier === 'great_success' ? verdict.success : verdict.failure;
  const result: TurnReceipt = {
    beat: state.beat, input, verdict, check, effect, events: [], statusEvents: [], assist: [], enemy: [], enemyTruncated: false,
  };
  if (verdict.consumeBeat) state.counters.actions++;
  if (effect.progress && verdict.target) state.tracks[verdict.target][effect.progress.track] = effect.progress.step;
  if (effect.cost.status) {
    result.statusEvents.push(...applyStatus(state, c, ctx, pc, { status: effect.cost.status }, { cause: 'combat', sourceId: `action:${state.beat}` }));
  }
  finishActionPhase(c, state, ctx, result, { consumeBeat: verdict.consumeBeat, reactions: effect.enemyReaction });
  (state.freeTurns ??= []).push(result);
  if (state.freeTurns.length > GAME_NUMBERS.sceneDefaults.auditKeep) state.freeTurns.shift();
  return result;
}
