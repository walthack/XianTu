import type { CombatInput, TurnEffect, TurnVerdict } from '../freeTurn';
import type { SaveData } from '@/types/game';
import { freeActionRosterOf, playerIdOf, presentCharacterIdsOf } from '@/modules/scenarioMods/freeAction/ticket';
import { getRegistryNamesById, isRegistryPerson } from '@/modules/scenarioMods/characterResolver';
import { currentActorLevel } from '@/modules/scenarioMods/actorLevels';
import { namingChapter } from '@/modules/scenarioMods/ledger/naming';
import { runtimeOf } from './refs';
import { relationshipOf } from '@/modules/scenarioMods/ledger/affinityIdentity';
import { instantiateProvokedContract, protectedInDuel, provokedContractId, unnamedOpponents } from '../contracts/provokedContract';
import { turnMenuConfig } from '../numbers';
import { BUILTIN_STATUSES } from '../statuses';
import { allTrackInfos, isPresent } from '../queries';
import { partyRole } from '../assist';
import type { Contract } from '../types';
import type { ActiveScene } from './ext';

export interface EscalationVerdict {
  escalate: boolean;
  opponents: Array<string | { id: string; unnamed: true }>;
  allies?: string[];
  winCondition: string;
  loseOutcome: 'continue';
  allowEscape: boolean;
  stakes: string;
  evidence: string;
  context?: string;
  lossText?: string;
}

export function escalationRequest(save: SaveData, input: CombatInput) {
  const roster = new Map(freeActionRosterOf(save).map(row => [row.id, row.name]));
  const player = playerIdOf(save), runtime = runtimeOf(save), chapter = namingChapter(runtime);
  const present = [...presentCharacterIdsOf(save)].filter(id => id !== player && isRegistryPerson(id));
  return {
    kind: 'escalation' as const, input, unnamed: unnamedOpponents(), loseOutcome: turnMenuConfig().dynamicBattle.loseOutcome,
    roster: present.map(id => {
      const profile = relationshipOf(save, id)?.profile;
      const [name] = getRegistryNamesById(id);
      const strength = currentActorLevel(id, { chapter, save, runtime });
      return { id, name: roster.get(id) ?? name, level: strength.level, available: strength.present,
        affinity: profile?.好感度, relation: profile?.与玩家关系, protected: protectedInDuel(id) };
    }),
  };
}

export function turnRequest(c: Contract, a: ActiveScene, input: CombatInput) {
  const { beat, levels, statuses, tracks, tags } = a.state;
  return {
    kind: 'turn' as const, input, beat, levels, statuses, tracks, tags, objective: c.objective, allowEscape: c.allowEscape,
    context: a.provoked?.context, winCondition: a.provoked?.winCondition, scales: allTrackInfos(c),
    parties: c.parties.filter(p => isPresent(a.state, p.id) && !a.state.departed.includes(p.id))
      .map(p => ({ id: p.id, ref: p.ref, side: p.side, role: partyRole(p, a.state.playMode), protected: protectedInDuel(p.ref) })),
    reactions: c.enemyActions?.map(row => ({ id: row.id, party: row.party, label: row.label })) ?? [],
    statusIds: [...new Set([...(c.statuses ?? []), ...BUILTIN_STATUSES].map(row => row.id))],
  };
}

type EscalationRequest = ReturnType<typeof escalationRequest>;
type TurnRequest = ReturnType<typeof turnRequest>;
export type CombatJudge = (request: EscalationRequest | TurnRequest) => Promise<unknown>;

function shape(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).every(key => keys.includes(key));
}
const nonempty = (v: unknown): v is string => typeof v === 'string' && !!v.trim();

export function validateEscalation(value: unknown, request: EscalationRequest) {
  if (!shape(value, ['escalate','opponents','allies','winCondition','loseOutcome','allowEscape','stakes','evidence','context','lossText'])) return;
  const { escalate, opponents, allies = [], winCondition, loseOutcome, allowEscape, stakes, evidence, context, lossText } = value;
  if (typeof escalate !== 'boolean' || !Array.isArray(opponents) || !Array.isArray(allies) ||
      typeof allowEscape !== 'boolean' || loseOutcome !== request.loseOutcome || loseOutcome !== 'continue' ||
      typeof stakes !== 'string' || typeof winCondition !== 'string' || (escalate && !nonempty(winCondition)) ||
      (context !== undefined && !nonempty(context)) || (lossText !== undefined && !nonempty(lossText)) ||
      !nonempty(evidence) || !request.input.text.includes(evidence)) return;
  const present = (id: unknown): id is string => request.roster.some(row => row.id === id);
  if (![...allies].every(present)) return;
  const selected: EscalationVerdict['opponents'] = [];
  for (const row of opponents) {
    if (present(row)) selected.push(row);
    else if (shape(row, ['id','unnamed']) && row.unnamed === true && nonempty(row.id) && request.unnamed.includes(row.id))
      selected.push({ id: row.id, unnamed: true });
    else return;
  }
  const verdict: EscalationVerdict = { escalate, opponents: selected, allies, winCondition, loseOutcome, allowEscape, stakes, evidence, context, lossText };
  if (!escalate) return { verdict, contract: undefined };
  const refs = selected.map(row => typeof row === 'string' ? row : row.id);
  const contract = instantiateProvokedContract(provokedContractId({ opponents: refs, allies, allowEscape }));
  if (contract) return { verdict, contract };
}

export function validateTurn(value: unknown, request: TurnRequest): TurnVerdict | undefined {
  if (!shape(value, ['feasible','consumeBeat','target','roll','difficulty','grounded','success','failure','resolution'])) return;
  const { feasible, consumeBeat, target, roll, difficulty, grounded, success, failure, resolution } = value;
  if (typeof feasible !== 'boolean' || typeof consumeBeat !== 'boolean' ||
      (target !== null && (typeof target !== 'string' || !request.parties.some(p => p.id === target && p.role !== 'assist')))) return;
  function effect(row: unknown): row is TurnEffect {
    if (!shape(row, ['text','progress','enemyReaction','cost']) || !nonempty(row.text)) return false;
    const { progress, enemyReaction, cost } = row;
    if (!shape(cost, ['text','status']) || typeof cost.text !== 'string' ||
        (cost.status !== undefined && !request.statusIds.some(id => id === cost.status))) return false;
    if (!Array.isArray(enemyReaction) || new Set(enemyReaction).size !== enemyReaction.length ||
        ![...enemyReaction].every(id => request.reactions.some(action => action.id === id))) return false;
    if (progress === undefined) return true;
    if (!shape(progress, ['track','step'])) return false;
    const info = request.scales.find(t => t.party === target && t.id === progress.track);
    return !!info && typeof progress.step === 'number' && Number.isInteger(progress.step) &&
      Object.hasOwn(info.scale, progress.step) && progress.step <= info.limit;
  }
  if (roll === true && typeof difficulty === 'number' && Number.isSafeInteger(difficulty) && typeof grounded === 'boolean' && resolution === undefined &&
      effect(success) && effect(failure)) return { feasible, consumeBeat, target, roll, difficulty, grounded, success, failure };
  if (roll === false && difficulty === null && grounded === undefined && success === undefined && failure === undefined &&
      effect(resolution)) return { feasible, consumeBeat, target, roll, difficulty, resolution };
}

export type JudgeFailure = { ok: false; code: 'invalid_input' | 'judge_failed' | 'scene_changed'; input: CombatInput };

// 只给适配器副本。重试不动存档，失败回执保留整句，供调用方原样重交。
export async function askJudge<R extends EscalationRequest | TurnRequest, T>(
  request: R, judge: CombatJudge, validate: (value: unknown, request: R) => T | undefined,
): Promise<JudgeFailure | { ok: true; value: T }> {
  const { input } = request, cfg = turnMenuConfig().judge;
  if (!nonempty(input.text) || input.text.length > cfg.maxInputChars || (input.mode !== 'action' && input.mode !== 'dialogue'))
    return { ok: false, code: 'invalid_input', input };
  let remaining = cfg.attempts;
  while (remaining--) {
    let value: unknown;
    try {
      const raw = await judge(structuredClone(request));
      value = typeof raw === 'string' ? JSON.parse(raw) : structuredClone(raw);
    } catch {
      // lcq-allow: 传输或 JSON 错误按同一预算重试，耗尽向调用方返回 judge_failed。
      continue;
    }
    const checked = validate(value, request);
    if (checked !== undefined) return { ok: true, value: checked };
  }
  return { ok: false, code: 'judge_failed', input };
}
