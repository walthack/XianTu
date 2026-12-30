// 回合制点招（合同 meta.playMode = turn_menu）：四招的装配、每招现在能不能出、点一招填成的单子，
// 以及给界面用的两样只读数据——敌方下回合意图倾向、同伴的被动 buff。
// 这里只装配和列菜单，不结算：点出来的一招填成 MoveSlip，走 submitSceneMove → confirmSceneAction，和说一句话之后是同一条结算路。
// 数值（格数、档位、补位招、倾向字样）全在 combat.turnMenu，本文件不写任何数值；也不看玩家写了什么话。

import { activeAssists, type AssistScope } from './assist';
import { defeatedParty, dueEnemyActions } from './enemy';
import { turnMenuConfig } from './numbers';
import { goalOf, goalsOf, moveTargets, goalTypeOf, moveUseCount, turnMoveOf, validateMove, type MoveRejectCode, type MoveSlip } from './plan';
import { isPresent } from './queries';
import { isDowned } from './statuses';
import type { CombatMove, Contract, GoalDef, MoveGoalType, MoveTarget, SceneContext, SceneState } from './types';

/** 主角带进战斗的招式来源。内核不碰存档：宿主从存档读出来交进来（host/moveLoadout.ts）。 */
export interface MoveLoadout {
  /** 装备栏里的技能，按栏位先后。 */
  equipped: Array<{ skillRef: string; label: string; proficiency?: number } | null>;
  /** 当前功法；skillRef 是它已解锁的招式（有的话按钮上写招式名）。 */
  technique?: { techniqueRef: string; label: string; skillRef?: string; proficiency?: number };
}

export const EMPTY_LOADOUT: MoveLoadout = { equipped: [] };

/** 某一类招式落到本场哪个目标：合同 turnMenu.goals 点了名就用它，否则按本场目标的先后取同类的第一个（盘问目标不算）。 */
export function moveGoalOf(contract: Contract, type: MoveGoalType): GoalDef | undefined {
  const named = contract.turnMenu?.goals?.[type];
  if (named !== undefined) return goalOf(contract, named);
  // 通用防御只对应掩护，不能按顺序误选交涉、撤退等剧情目标。
  if (type === 'support') return goalOf(contract, 'guard');
  const interrogation = contract.interrogation?.goalIds || [];
  return goalsOf(contract).find(goal => !interrogation.includes(goal.id) && goal.id !== contract.turnMenu?.sceneSpecial?.goal && goalTypeOf(goal) === type);
}

/**
 * 装四招。
 * 定格的一招：合同声明了特殊剧情目标就是场合招（占 sceneSpecial.slot），否则是当前功法的招式（占 techniqueMove.slot）；都没有就不定格。
 * 其余的格：先放装备栏里的技能（至多 equipSlots 个），不够的按 fallbackMoves 的先后补位，补到 slots 格满。
 * 落不到本场任何目标的招不进菜单（本场没有那一类目标）。
 */
export function assembleMoves(contract: Contract, loadout: MoveLoadout = EMPTY_LOADOUT): CombatMove[] {
  const cfg = turnMenuConfig();
  const typed = (spec: { profile: string; target: string; goalType: string }, base: Pick<CombatMove, 'id' | 'label' | 'skillRef' | 'techniqueRef' | 'proficiency'>): CombatMove | undefined => {
    const goal = moveGoalOf(contract, spec.goalType as MoveGoalType);
    return goal && { ...base, goal: goal.id, profile: spec.profile, target: spec.target as MoveTarget };
  };
  const special = contract.turnMenu?.sceneSpecial, specialGoal = special && goalOf(contract, special.goal);
  const fixed: CombatMove | undefined = specialGoal
    ? {
      id: `special:${specialGoal.id}`, label: special.label || specialGoal.label || specialGoal.text || specialGoal.id, goal: specialGoal.id,
      profile: cfg.sceneSpecial.profile, target: goalTypeOf(specialGoal) === 'push' ? 'single' : 'self', isSceneSpecial: true,
    }
    : loadout.technique && typed(cfg.techniqueMove, {
      id: `technique:${loadout.technique.techniqueRef}`, ...loadout.technique,
    });
  const fixedSlot = specialGoal ? cfg.sceneSpecial.slot : cfg.techniqueMove.slot;
  const fallback = cfg.fallbackMoves.map(move => typed(move, { id: move.id, label: move.label })).filter(move => !!move);
  const moves: CombatMove[] = [];
  let slot = moves.length;
  while (slot < cfg.slots) {
    const skill = slot < cfg.equipSlots ? loadout.equipped[slot] : undefined;
    slot++; // 配置格号从一数
    if (fixed && slot === fixedSlot) {
      moves.push(fixed);
      continue;
    }
    const selected = skill && skill.skillRef !== fixed?.skillRef && !moves.some(m => m.skillRef === skill.skillRef)
      ? typed(cfg.equipMove, { id: `skill:${skill.skillRef}`, ...skill }) : undefined;
    const move = selected ?? fallback.shift();
    if (!move) break;
    moves.push(move);
  }
  return moves;
}

/**
 * 开战时装好四招记进战斗状态（只有回合制的场面记）。之后这场一直用状态里记的这四招：读档、重放都不再看存档里的装备栏。
 * 已经装过的不重装；combat.turnMenu.lockMovesInCombat 关掉时才允许战中换招（refreshTurnMenu）。
 */
export function openTurnMenu(contract: Contract, state: SceneState, loadout: MoveLoadout = EMPTY_LOADOUT): void {
  if (state.playMode !== 'turn_menu' || state.turn) return;
  state.turn = { moves: assembleMoves(contract, loadout), used: [], qiDue: [] };
}

/** 战中换招：只在 lockMovesInCombat 关掉时生效（默认锁定，什么也不做）。已用次数、待扣真气照留。返回这次换没换。 */
export function refreshTurnMenu(contract: Contract, state: SceneState, loadout: MoveLoadout = EMPTY_LOADOUT): boolean {
  if (!state.turn || turnMenuConfig().lockMovesInCombat) return false;
  const moves = assembleMoves(contract, loadout);
  if (JSON.stringify(moves) === JSON.stringify(state.turn.moves)) return false;
  state.turn.moves = moves;
  return true;
}

/**
 * 点一招 → 单子。targets 不给时：打一个的招取第一个能打的对手，打一组的招取全部能打的对手。
 * 出几分力不写进单子：结算按那一招的档位取（validateMove）。这一招不在本场四招里返回 undefined。
 */
export function moveSlip(contract: Contract, state: SceneState, moveId: string, targets?: string[]): MoveSlip | undefined {
  const move = state.turn?.moves.find(row => row.id === moveId);
  if (!move) return undefined;
  return slipFor(state, move, targets ?? moveTargets(contract, state, move), targets);
}

function slipFor(state: SceneState, move: CombatMove, pool: string[], targets?: string[]): MoveSlip {
  const [first] = pool;
  const chosen = targets ?? (move.target === 'group' ? pool : first === undefined ? [] : [first]);
  return { formatVersion: state.version, beat: state.beat, goal: move.goal, move: move.id, targets: chosen, scope: move.target === 'group' ? 'group' : 'single', label: move.label };
}

export interface TurnMenuMove extends CombatMove {
  /** 不另选对象时，直接提交这一张单子。 */
  slip: MoveSlip;
  /** 现在点它交得上去吗（和 submitSceneMove 用同一套检查）。 */
  usable: boolean;
  /** 交不上去的代号（同 submitSceneMove 的拒收代号）。 */
  why?: MoveRejectCode;
  /** 本场还能出几次；不限次数的招没有这一项。 */
  usesLeft?: number;
  /** 这一招可选的对象。 */
  targets: string[];
}

/** 敌方下回合意图倾向：只说倾向（配置里的倾向名和字样），不给具体动作、数值。 */
export interface EnemyIntent { party: string; tendency: string; label: string }

/** 同伴的被动 buff（给界面画徽章）：同伴不上场，这里没有立绘、位置、受击之类的字段。 */
export interface CompanionBuff { party: string; ref: string; buffs: Array<{ id: string; label: string; scope: AssistScope; value: number }> }

export interface TurnMenuView {
  /** 四招是不是开战后锁定（combat.turnMenu.lockMovesInCombat）。 */
  locked: boolean;
  moves: TurnMenuMove[];
  /** combat.turnMenu.showEnemyIntent 关掉时是空的。 */
  intents: EnemyIntent[];
  companions: CompanionBuff[];
}

/**
 * 敌方下回合意图倾向。玩家选招时敌方还没出手，「下回合」就是当前这一拍敌方的回应：
 * 这一拍有动作要出的对手，倾向取那个动作自己写的 intent，没写按 enemyIntent.acting；没有动作要出的按 enemyIntent.idle。
 * 只读、不掷骰、不动状态；玩家这一手之后条件可能变，所以只是倾向。showEnemyIntent 关掉、或场面已分胜负，返回空。
 */
export function enemyIntents(contract: Contract, state: SceneState, ctx?: Pick<SceneContext, 'catalog'>): EnemyIntent[] {
  const cfg = turnMenuConfig();
  if (!state.turn || !cfg.showEnemyIntent || state.status !== 'engaged') return [];
  const due = dueEnemyActions(contract, state, ctx), tendencies = cfg.enemyIntent.tendencies as Record<string, { label: string } | undefined>;
  return contract.parties
    .filter(party => party.side === 'opposed' && isPresent(state, party.id) && !isDowned(state, contract, ctx, party.id) && !defeatedParty(contract, state, party.id))
    .flatMap(party => {
      const action = due.find(row => row.party === party.id);
      const tendency = action ? action.intent ?? cfg.enemyIntent.acting : cfg.enemyIntent.idle, def = tendencies[tendency];
      return def ? [{ party: party.id, tendency, label: def.label }] : [];
    });
}

/** 生效中的同伴各自给主角加的被动 buff（本档有值的才列）。 */
export function companionBuffs(contract: Contract, state: SceneState, ctx?: Pick<SceneContext, 'catalog' | 'assistAffinity'>): CompanionBuff[] {
  return activeAssists(contract, state, ctx).map(assist => ({
    party: assist.party, ref: assist.ref,
    buffs: assist.def.passive.map(passive => ({ id: passive.id, label: passive.label, scope: passive.scope, value: passive.values[assist.level] })).filter(buff => !!buff.value),
  }));
}

/** 给界面的回合制菜单（只读）。不是回合制的场面返回 undefined。 */
export function turnMenuView(contract: Contract, state: SceneState, ctx: SceneContext): TurnMenuView | undefined {
  if (!state.turn || state.status !== 'engaged') return undefined;
  const moves = state.turn.moves.map((move): TurnMenuMove => {
    const targets = moveTargets(contract, state, move, ctx);
    const slip = slipFor(state, move, targets);
    const checked = validateMove(contract, state, slip, ctx), limit = turnMoveOf(state, move.id)?.profile.usesPerBattle;
    return {
      ...move, targets, slip, usable: !('code' in checked), ...('code' in checked ? { why: checked.code } : {}),
      ...(limit ? { usesLeft: limit - moveUseCount(state, move.id) } : {}),
    };
  });
  return { locked: turnMenuConfig().lockMovesInCombat, moves, intents: enemyIntents(contract, state, ctx), companions: companionBuffs(contract, state, ctx) };
}
