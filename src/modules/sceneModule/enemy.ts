import {levelModifier} from './levels';
// 敌方出手：敌人按合同出手，被打的人用防御 / 豁免对抗；没挡住，就给那个人挂合同写的具体状态。
// 防御检定用独立的骰流，增减敌方出手不会挪动玩家检定的骰面。

import { assistModifier, partyRole } from './assist';
import { evalExpr } from './conditions';
import { isPresent, partyOf, playerParty, trackInfo, trackStep } from './queries';
import { applyStatus, isDowned, statusMode, statusRollModifier, statusRollModifierParts, type StatusEvent } from './statuses';
import { peekDefenseDie } from './dice';
import { pickFace, resolveSettings, rollMode } from './tiers';
import { applyWoundRule, resolveWoundProfile, woundTierOf, type WoundTier } from './woundRules';
import type { Contract, DefensePart, EnemyActionDef, SceneContext, SceneState } from './types';

export interface EnemyRoll {
  actionId: string;
  label: string;
  party: string;
  partyRef: string;
  target: string;
  targetRef: string;
  /** 只推威胁轨的拦截判定（不算打在主角身上）。 */
  threatOnly?: boolean;
  dc: number;
  edgeBonus: number;
  defenseBonus: number;
  /** defenseBonus 的来源明细（只列非 0 项，合计等于 defenseBonus），回执据此写明来源。 */
  defenseParts?: DefensePart[];
  face: number;
  total: number;
  outcome: 'blocked' | 'hit';
  margin: number;
  crushed: boolean;
  /** 走通用挂伤规则时，敌方这一下的结果档。 */
  woundTier?: WoundTier;
  statuses: StatusEvent[];
  text?: string;
}

export interface EnemyPhaseResult {
  rolls: EnemyRoll[];
  statusEvents: StatusEvent[];
  truncated: boolean;
}

function scheduled(action: EnemyActionDef, beat: number): boolean {
  const s = action.schedule;
  if (!s) return true;
  if (s.fromBeat !== undefined && beat < s.fromBeat) return false;
  if (s.untilBeat !== undefined && beat > s.untilBeat) return false;
  if (s.onBeats && !s.onBeats.includes(beat)) return false;
  if (s.every && s.every > 1 && (beat - (s.fromBeat ?? 1)) % s.every !== 0) return false;
  return true;
}

/** 一个参与方的任一轨道已被推到头，就不再出手。 */
export function defeatedParty(contract: Contract, state: SceneState, party: string): boolean {
  const def = partyOf(contract, party);
  return !!def?.tracks?.some(entry => {
    const info = trackInfo(contract, party, String(entry.track ?? entry.id ?? ''));
    return !!info && info.limit > info.initial && trackStep(state, party, info.id) >= info.limit;
  });
}

export function dueEnemyActions(contract: Contract, state: SceneState, ctx: Pick<SceneContext, 'catalog'> | undefined): EnemyActionDef[] {
  return (contract.enemyActions || []).filter(action => {
    if (!isPresent(state, action.party)) return false;
    if (isDowned(state, contract, ctx, action.party) || defeatedParty(contract, state, action.party)) return false;
    if (!scheduled(action, state.beat)) return false;
    return !action.when || evalExpr(action.when, contract, state, ctx);
  });
}

function targetsOf(contract: Contract, state: SceneState, ctx: Pick<SceneContext, 'catalog'> | undefined, action: EnemyActionDef): string[] {
  const player = playerParty(contract)?.id;
  const eligible = (id: string): boolean => {
    const party = partyOf(contract, id);
    if (!party || !isPresent(state, id) || isDowned(state, contract, ctx, id)) return false;
    // 受保护 / 不参战的同行者、助战者（role assist，同伴缺省）一律不被点名、不出防御行（规则对所有合同一致）。
    // 敌人的火力因此全部压在主角身上；同伴的安危改由合同的威胁轨与剧情脚本表达。
    return !party.protected && partyRole(party, state.playMode) !== 'assist';
  };
  const t = action.target;
  if (t === 'player') return player && eligible(player) ? [player] : [];
  if ('party' in t) return eligible(t.party) ? [t.party] : [];
  if ('rotate' in t) {
    const pool = t.rotate.filter(eligible);
    return pool.length ? [pool[(state.beat - 1) % pool.length]] : [];
  }
  return contract.parties.filter(p => p.side === t.each && eligible(p.id)).map(p => p.id);
}

export function resolveEnemyPhase(contract: Contract, state: SceneState, ctx: SceneContext, checkpoint?: (phase: 'beforeEnemyAction' | 'afterEnemyAction', actionId:string) => boolean): EnemyPhaseResult {
  const settings = resolveSettings(contract.settings);
  const player = playerParty(contract)?.id;
  const result: EnemyPhaseResult = { rolls: [], statusEvents: [], truncated: false };
  for (const action of dueEnemyActions(contract, state, ctx)) {
    if (checkpoint?.('beforeEnemyAction',action.id)) break;
    if (!dueEnemyActions(contract,state,ctx).includes(action)) continue;
    const attacker = partyOf(contract, action.party)!;
    for (const targetId of targetsOf(contract, state, ctx, action)) {
      // A conditional intervention may remove this attacker midway through a group attack.
      if (!isPresent(state,action.party) || isDowned(state,contract,ctx,action.party)) break;
      if (result.rolls.length >= settings.enemyPhase.maxRollsPerBeat) { result.truncated = true; return result; }
      const target = partyOf(contract, targetId)!;
      const tagsFor = (id: string, side: string) => state.tags.filter(tag => tag.on === id || tag.on === side || tag.on === 'scene');
      const edgeBonus = state.tags
        .filter(tag => tag.effect.enemyDcBonus && (tag.on === 'opposed' || tag.on === attacker.id || tag.on === attacker.side))
        .reduce((sum, tag) => sum + (tag.effect.enemyDcBonus || 0), 0);
      const dc = action.attack.dc + edgeBonus;
      const crystalBonus=targetId===player ? state.itemEffects?.defenseBonus || 0 : 0;
      const assistBonus=targetId===player ? assistModifier(contract, state, ctx, 'defense') : 0;
      const defenseBonus =
        (targetId === player ? ctx.playerDefense ?? 0 : target.defense?.bonus ?? 0)
        + (state.levels ? levelModifier(state.levels[targetId],state.levels[attacker.id]) : 0)
        + crystalBonus + assistBonus + statusRollModifier(state, contract, ctx, targetId, 'defense')
        + tagsFor(targetId, target.side).reduce((sum, tag) => sum + (tag.effect.defenseBonus || 0), 0);
      const levelGap = state.levels ? levelModifier(state.levels[targetId],state.levels[attacker.id]) : 0;
      const ownBase = targetId === player ? ctx.playerDefense ?? 0 : target.defense?.bonus ?? 0;
      const ownParts = targetId === player && ctx.playerDefenseParts && ctx.playerDefenseParts.reduce((sum, part) => sum + part.value, 0) === ownBase
        ? ctx.playerDefenseParts : [{ key: targetId === player ? 'self' : 'contract', value: ownBase }];
      const defenseParts: DefensePart[] = [
        ...ownParts, { key: 'level', value: levelGap }, { key: 'crystal', value: crystalBonus }, { key: 'assist', value: assistBonus },
        ...statusRollModifierParts(state, contract, ctx, targetId, 'defense'),
        ...tagsFor(targetId, target.side).map(tag => ({ label: tag.label, value: tag.effect.defenseBonus || 0 })),
      ].filter(part => part.value !== 0);
      const mode = statusMode(state, contract, ctx, targetId, 'defense');
      const rollKind = rollMode(mode.advantage, mode.disadvantage);
      const first = peekDefenseDie(state);
      state.cursors.defense += 1;
      let second = first;
      if (rollKind !== 'normal') {
        second = peekDefenseDie(state);
        state.cursors.defense += 1;
      }
      if(crystalBonus && state.itemEffects)delete state.itemEffects.defenseBonus;
      const face = pickFace([first, second], rollKind);
      state.counters.defenseRolls += 1;
      const total = face + defenseBonus;
      const hit = total < dc;
      const margin = dc - total;
      const crushed = hit && !!action.onCrush && margin >= action.onCrush.margin;
      const events: StatusEvent[] = [];
      if (hit) {
        const plan = crushed ? action.onCrush! : action.onHit;
        for (const shift of plan.trackShifts || []) {
          const info = trackInfo(contract, shift.party, shift.track);
          if (info) (state.tracks[shift.party] ||= {})[info.id] = Math.max(0, Math.min(info.scale.length - 1, trackStep(state, shift.party, info.id) + shift.steps));
        }
        if (!action.threatOnly) for (const ref of plan.statuses) events.push(...applyStatus(state, contract, ctx, targetId, ref, { cause: 'combat', sourceId: action.id }));
      }
      // 通用挂伤：被挡住也要结算（档内几率可以配成非 0），并重置连续重击计数。
      // 合同写了 onCrush 且这一下够得上，就按合同指定的后果结算，通用挂伤不再叠加。
      const woundTier = action.woundRule && !action.threatOnly && !crushed ? woundTierOf(resolveWoundProfile(action.woundRule), { hit, face, total, dc }, settings) : undefined;
      if (woundTier) events.push(...applyWoundRule(state, contract, ctx, targetId, action, woundTier));
      result.statusEvents.push(...events);
      result.rolls.push({
        actionId: action.id, label: action.label, party: attacker.id, partyRef: attacker.ref, target: targetId, targetRef: target.ref,
        dc, edgeBonus, defenseBonus, defenseParts, face, total, outcome: hit ? 'hit' : 'blocked', margin: hit ? margin : total - dc, crushed,
        ...(action.threatOnly ? { threatOnly: true } : {}),
        ...(woundTier ? { woundTier } : {}),
        statuses: events,
        text: hit ? (crushed ? action.onCrush!.text : action.onHit.text) : action.onBlocked?.text,
      });
      if (checkpoint?.('afterEnemyAction',action.id)) return result;
    }
  }
  return result;
}

/** 最坏情形（只用于危险拍预警）：本拍所有会出手的敌人都打中、且每次都按更重的那组状态算，不掷骰、不动游标。 */
export function applyWorstCaseEnemyPhase(contract: Contract, state: SceneState, ctx: SceneContext): void {
  const settings = resolveSettings(contract.settings);
  let rolls = 0;
  for (const action of dueEnemyActions(contract, state, ctx)) {
    for (const targetId of targetsOf(contract, state, ctx, action)) {
      if (rolls >= settings.enemyPhase.maxRollsPerBeat) return;
      rolls += 1;
      const plan = action.onCrush || action.onHit;
      for (const shift of plan.trackShifts || []) {
        const info = trackInfo(contract,shift.party,shift.track);
        if(info) (state.tracks[shift.party] ||= {})[info.id] = Math.max(0,Math.min(info.scale.length-1,trackStep(state,shift.party,info.id)+shift.steps));
      }
      if (!action.threatOnly) for (const ref of plan.statuses) applyStatus(state, contract, ctx, targetId, ref, { cause: 'combat', sourceId: action.id });
      if (action.woundRule && !action.threatOnly && !action.onCrush) applyWoundRule(state, contract, ctx, targetId, action, 'great_success', true);
    }
  }
}
