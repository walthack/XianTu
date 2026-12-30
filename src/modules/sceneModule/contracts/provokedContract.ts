// 合同只依赖结构 ID 与静态目录。等级、关系、裁判原文均不参与 ID，也不注册剧情钩子。
import { getRegistryCanonicalId, getRegistryMustSurvive, isRegistryPerson } from '@/modules/scenarioMods/characterResolver';
import { isEnemyKindId } from '@/modules/scenarioMods/actorInstances';
import { namedEntityEntries } from '@/modules/scenarioMods/namedEntities';
import { turnMenuConfig } from '../numbers';
import { registerSceneContracts } from './registry';
import type { Contract, PartyDef } from '../types';
import duel from './provoked/duel.template.json';

export const PROVOKED_OBJECTIVE = '胜利条件：所有对手退出战斗';
export const PROVOKED_PREFIX = 'combat.provoked~';
export const protectedInDuel = (id: string): boolean => getRegistryMustSurvive(id);
export const unnamedOpponents = (): string[] => namedEntityEntries('enemy')
  .filter(row => row.definition.unnamed === true && isEnemyKindId(row.id)).map(row => row.id);

export interface ProvokedParties {
  opponents: string[];
  allies: string[];
  allowEscape: boolean;
}

export function provokedContractId({ opponents, allies, allowEscape }: ProvokedParties): string {
  const { template } = turnMenuConfig().dynamicBattle;
  return PROVOKED_PREFIX + [template, opponents.join(','), allies.join(','), allowEscape ? 'escape' : 'locked'].join('~');
}

export function instantiateProvokedContract(id: string): Contract | undefined {
  if (!id.startsWith(PROVOKED_PREFIX)) return;
  const [template, enemies, friends, escape, extra] = id.slice(PROVOKED_PREFIX.length).split('~');
  const cfg = turnMenuConfig().dynamicBattle;
  if (template !== 'duel' || template !== cfg.template || !enemies || friends === undefined || extra !== undefined ||
      (escape !== 'escape' && escape !== 'locked') || cfg.playMode !== 'turn_menu') return;
  const opponents = enemies.split(','), allies = friends ? friends.split(',') : [];
  const [raw] = registerSceneContracts([duel]);
  const pc = raw.parties.find(p => p.player)!;
  const named = [...allies, ...opponents.filter(ref => !isEnemyKindId(ref))];
  if (!named.every(isRegistryPerson) || opponents.some(ref => isEnemyKindId(ref) && !unnamedOpponents().includes(ref))) return;
  const identities = [pc.ref, ...named].map(getRegistryCanonicalId);
  if (new Set(identities).size !== identities.length) return;

  raw.meta.id = id;
  raw.meta.playMode = cfg.playMode;
  raw.allowEscape = escape === 'escape';
  raw.defeat!.outcome = { type: cfg.loseOutcome };
  pc.recoveryStatus = cfg.recoveryStatus;
  const base = raw.parties.find(p => p.side === 'opposed')!;
  const attack = raw.enemyActions!.find(row => row.party === base.id)!;
  const foes = opponents.map((ref, index) => {
    const foe = structuredClone(base);
    foe.id = `${base.id}_${index}`;
    foe.ref = ref;
    if (isEnemyKindId(ref)) foe.enemyId = ref;
    const track = foe.tracks!.find(row => row.id === cfg.trackId)!;
    const final = protectedInDuel(ref) ? cfg.finalStates.protected : cfg.finalStates.default;
    track.scale = track.scale!.map(label => label === track.ending!.finalState ? final : label);
    track.ending!.finalState = final;
    return foe;
  });
  const assists = allies.map((ref, index): PartyDef => ({ id: `ally_${index}`, side: 'player_side', ref, role: 'assist' }));
  raw.parties = [pc, ...assists, ...foes];
  raw.enemyActions = foes.map(foe => ({ ...structuredClone(attack), id: `${foe.id}_attack`, party: foe.id }));
  raw.objective.text = PROVOKED_OBJECTIVE;
  raw.objective.win = { all: foes.map(p => ({ kind: 'trackReaches' as const, party: p.id, track: cfg.trackId, reach: 'final' as const })) };
  return raw;
}
