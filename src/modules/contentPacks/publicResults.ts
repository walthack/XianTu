// 纯合同，供编译器和运行时共用。不可依赖上一次编译的 catalog。
import namespaces from './publicResultNamespaces.json';
import type { ScenarioModEvent, ScenarioPlayerCompletionOutcome } from '../scenarioMods/schema';

export interface PublicResultConsequence {
  kind: 'publicResult';
  key: string;
  actionId: string;
  outcome: ScenarioPlayerCompletionOutcome;
  value: boolean;
  textKey: string;
}

export interface PublicResultDefinition {
  lineId: string;
  labels: { done: string; undone: string };
  flag: string;
  stageId: string;
  eventId: string;
  bindings: PublicResultConsequence[];
}

export function isReservedResultFlag(key: string): boolean {
  return namespaces.some(({ prefix }) => key === prefix || key.startsWith(prefix + '.') || prefix.startsWith(key + '.'));
}

export function assertOrdinaryFlag(key: string): void {
  if (isReservedResultFlag(key)) throw Error(`publicResult: reserved flag ${key}`);
}

export function publicResultNamespace(packId: string, key: string) {
  return namespaces.find(ns => ns.packId === packId && ns.keys.includes(key));
}

export function checkResultFields(c: Record<string, unknown>): string | undefined {
  if (Object.keys(c).some(field => !['kind', 'key', 'actionId', 'outcome', 'value', 'textKey'].includes(field))
    || typeof c.key !== 'string' || !namespaces.some(ns => ns.keys.includes(String(c.key)))
    || typeof c.actionId !== 'string' || !c.actionId.trim()
    || typeof c.outcome !== 'string' || !['success', 'partial', 'failure'].includes(c.outcome)
    || typeof c.value !== 'boolean' || typeof c.textKey !== 'string' || !c.textKey.trim()) return 'invalid publicResult fields';
}

export function resultBindings(event: ScenarioModEvent): PublicResultConsequence[] {
  return Array.isArray(event.consequences)
    ? event.consequences.filter((c): c is PublicResultConsequence => c?.kind === 'publicResult') : [];
}

/** 每个可结拍出口有且只有一条绑定。准备、未结拍的尝试都不能算。 */
export function checkResultBindings(event: ScenarioModEvent, key: string, texts?: Record<string, string>): string | undefined {
  const contract = event.playerCompletionContract;
  if (!Array.isArray(contract?.actions) || !Array.isArray(contract.settleOn)) return 'missing completion contract';
  const exits = new Set<string>();
  for (const action of contract.actions) {
    if (!action || typeof action.id !== 'string') return 'invalid action';
    if (action.kind === 'prepare') continue;
    const possible = new Set(['success']);
    if (action.judgement || contract.kind === 'local_condition') possible.add(action.unmetOutcome || 'failure');
    if (action.judgement) possible.add('partial');
    for (const outcome of contract.settleOn) if (possible.has(outcome)) exits.add(`${action.id}:${outcome}`);
  }
  if (!exits.size) return 'no settling action';
  const seen = new Set<string>();
  for (const row of resultBindings(event)) {
    const problem = checkResultFields({ ...row });
    if (problem) return problem;
    if (row.key !== key) return 'unauthorized publicResult key';
    if (texts && (!Object.hasOwn(texts, row.textKey) || !texts[row.textKey].trim())) return `missing text ${row.textKey}`;
    const id = `${row.actionId}:${row.outcome}`;
    if (seen.has(id)) return `duplicate binding ${id}`;
    if (!exits.delete(id)) return `unknown action or non-settling outcome ${id}`;
    seen.add(id);
  }
  if (exits.size) return `missing binding ${[...exits].join(', ')}`;
}

export function sameBinding(a: PublicResultConsequence, b: PublicResultConsequence): boolean {
  return a.key === b.key && a.actionId === b.actionId && a.outcome === b.outcome && a.value === b.value && a.textKey === b.textKey;
}

/** 这些字段会被引擎当成写入目标。activation / visibleWhen 等只读条件不受限。 */
export function reservedStageWrites(scenario: {
  initialFlags?: Record<string, unknown>;
  events?: ScenarioModEvent[];
  chapters?: Array<{ completion?: Array<{ path: string }> }>;
}): string[] {
  const keys = Object.keys(scenario.initialFlags ?? {});
  for (const event of Array.isArray(scenario.events) ? scenario.events : []) {
    if (typeof event?.offscreenResolution?.flagKey === 'string') keys.push(event.offscreenResolution.flagKey);
  }
  for (const rows of [scenario.chapters, scenario.events]) {
    for (const row of Array.isArray(rows) ? rows : []) {
      for (const c of Array.isArray(row?.completion) ? row.completion : []) {
        if (typeof c?.path === 'string' && c.path.startsWith('flags.')) keys.push(c.path.slice(6));
      }
    }
  }
  return keys.filter(isReservedResultFlag);
}
