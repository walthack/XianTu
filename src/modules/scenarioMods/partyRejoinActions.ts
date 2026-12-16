/** 只扩展存档里的未完成合同，不改关卡、内容包或人物线定义。 */
import type { ScenarioPlayerCompletionContract } from './schema';
import type { RuntimeState } from './runtime';
import { orderedDoneEventIds, playerLedgerRules, type PlayerLedgerRules } from './playerLedgerRules';
import { isRejoinAllowed, partyAbsence, partyAbsenceRules, rejoinGroup, rejoinReceipt, type RejoinDecision } from './partyAbsenceRules';
import { pendingPartyRejoins } from './partyLedger';
import { partyActionId, originalPartyActionId } from './partyRejoinId';
import { entityName } from './namedEntities';
import { seedHash } from './seededRng';

type Action = ScenarioPlayerCompletionContract['actions'][number];
type Text = NonNullable<ReturnType<typeof partyAbsenceRules>['partyRejoinChoice']>;
type Decision = { characterId: string; decision: RejoinDecision };

function withDecision(action: Action, eventId: string, decisions: Decision[], text: Text, outcomes: ScenarioPlayerCompletionContract['settleOn']): Action {
  const id = partyActionId(action.id, decisions.map(d => d.characterId + '.' + d.decision).join('.'));
  const labels = decisions.filter(d => d.decision !== 'blocked').map(d =>
    text.named.replace('{name}', entityName('character', d.characterId)).replace('{choice}', text[d.decision]));
  const label = labels.join(text.separator);
  const next: Action = { ...action, id, outcomeEffects: { ...action.outcomeEffects } };
  if (label) {
    next.label = label;
    next.actionText = label;
    next.intentMatch = { matchAny: [label] };
  }
  for (const outcome of outcomes) {
    const effects = action.outcomeEffects?.[outcome];
    next.outcomeEffects![outcome] = { ...effects, pathReceipts: [
      ...(effects?.pathReceipts ?? []),
      ...decisions.map(({ characterId, decision }) => ({
        // 多人组合按钮共享同一人的互斥组，但每个按钮写不同的回执 id。
        receiptId: rejoinReceipt(eventId, characterId, decision) + (decisions.length > 1 ? '.via.' + id : ''),
        mutexGroupId: rejoinGroup(eventId, characterId),
        sourceEventId: eventId, choiceId: id, dimension: 'participation' as const, label: text[decision], consumeAtEventIds: [eventId],
      })),
    ] };
  }
  return next;
}

function expand(contract: ScenarioPlayerCompletionContract, eventId: string, ids: string[], text: Text): Action[] {
  const result: Action[] = [];
  const independent = contract.actions.some(a => a.judgement);
  for (const action of contract.actions) {
    if (action.kind === 'prepare') { result.push(action); continue; }
    // 独立判定按原动作 id 映射命运，不能克隆判定动作。先记归队选择，再开放原来的剧情分支。
    if (independent) {
      result.push({ ...action, visibleWhen: [...(action.visibleWhen ?? []),
        ...ids.map(id => ({ path: `partyRejoin.${eventId}:${id}`, operator: 'neq' as const, value: 'choice' }))] });
      continue;
    }
    const gate = (id: string, value: string, operator: 'eq' | 'neq' = 'eq') =>
      ({ path: `partyRejoin.${eventId}:${id}`, operator, value });
    const when = (conditions: NonNullable<Action['visibleWhen']>): Action =>
      ({ ...action, visibleWhen: [...(action.visibleWhen ?? []), ...conditions] });
    result.push(when(ids.map(id => isRejoinAllowed(eventId, id) ? gate(id, 'normal') : gate(id, 'choice', 'neq'))));
    // 同拍多人只展开本轮需决定的组合，不把未离队的人也排列一遍。
    let combinations: Decision[][] = [[]];
    for (const characterId of ids) {
      const options: RejoinDecision[] = ['take', 'leave'];
      // 新拍硬拦截也要留下依据，以免重放时误走老档白名单。
      if (isRejoinAllowed(eventId, characterId)) options.push('blocked');
      combinations = combinations.flatMap(list => options.map(decision => [...list, { characterId, decision }]));
    }
    for (const decisions of combinations) {
      const base = when(decisions.map(d => gate(d.characterId, d.decision === 'blocked' ? 'blocked' : 'choice')));
      result.push(withDecision(base, eventId, decisions, text, contract.settleOn));
    }
  }
  if (independent) for (const characterId of ids) {
    for (const decision of ['take', 'leave'] as const) {
      const label = text[decision];
      const prepare: Action = {
        id: 'prepare', kind: 'prepare', grantsPreparation: rejoinReceipt(eventId, characterId, decision), timeCost: text.prepareTimeCost,
        label, actionText: label, outcomeText: { success: label, partial: label, failure: label },
        visibleWhen: [{ path: `partyRejoin.${eventId}:${characterId}`, operator: 'eq', value: 'choice' }],
      };
      result.push(withDecision(prepare, eventId, [{ characterId, decision }], text, ['success']));
    }
  }
  return result;
}

// 与 runtime.stableContractHash 同口径。只迁移与原合同精确匹配的进度，防止老档准备步骤重做。
function contractHash(contract: ScenarioPlayerCompletionContract): string {
  const presentation = new Set(['cast', 'sceneLocation', 'sceneObjective', 'dayPart', 'fixedFacts', 'factChecks', 'forbidden', 'fallbackText', 'previousBeat', 'ledgerEffects', 'forceFixed']);
  function stable(x: unknown): string {
    if (Array.isArray(x)) return '[' + x.map(stable).join(',') + ']';
    if (!x || typeof x !== 'object') return JSON.stringify(x);
    const obj = x as Record<string, unknown>;
    return '{' + Object.keys(obj).sort().map(k => k + ':' + stable(obj[k])).join(',') + '}';
  }
  const copy = JSON.parse(JSON.stringify(contract, (k, v) => presentation.has(k) ? undefined : v));
  return seedHash(stable(copy)).toString(16).padStart(8, '0');
}

/** 建档、切关、回合推进和读档共用。无离队的普通拍不改合同（保留线性步骤、单动作输入等行为）。 */
export function syncPartyRejoinActions(runtime: unknown, rules: PlayerLedgerRules = playerLedgerRules()): void {
  const rt = runtime as Partial<RuntimeState>;
  const text = partyAbsenceRules().partyRejoinChoice;
  if (!text || !Array.isArray(rt?.events) || !rules.partyJoins?.length) return;
  const joins = rules.partyJoins;
  const ids = new Set(joins.map(r => r.eventId));
  const events = rt.events.filter(e => ids.has(e.id) && e.playerCompletionContract
    && (joins.filter(r => r.eventId === e.id).length > 1
      || !e.playerCompletionContract.actions.some(a => originalPartyActionId(a.id) !== a.id))
    && rt.eventActionStates?.[e.id]?.readyAtTurn === undefined);
  if (!events.length) return;
  const done = new Set(orderedDoneEventIds(rt));
  const todo = events.filter(e => !done.has(e.id));
  if (!todo.length) return;
  const pending = pendingPartyRejoins(rt, todo.map(e => e.id), rules);
  for (const event of todo) {
    const people = pending.get(event.id)!;
    for (const rule of joins) {
      if (rule.eventId === event.id && isRejoinAllowed(event.id, rule.characterId) && partyAbsence(rt, rule.characterId) === 'hard') {
        people.push(rule.characterId);
      }
    }
    const contract = event.playerCompletionContract!;
    const originals = contract.actions.filter(a => originalPartyActionId(a.id) === a.id);
    const projected = originals.length !== contract.actions.length;
    if (!people.length && !projected) continue;
    // 多人拍中途有人改状态，按原动作重组；原动作只附加了可见性，未改效果。
    if (projected) {
      const previous = originals.find(a => a.kind !== 'prepare')?.visibleWhen?.filter(c => c.path.startsWith('partyRejoin.')) ?? [];
      if (previous.length === people.length && previous.every(c => people.some(id => c.path === `partyRejoin.${event.id}:${id}`))) continue;
    }
    const state = rt.eventActionStates?.[event.id];
    const migrate = state && state.contractHash === contractHash(contract);
    if (projected) for (const a of originals) {
      if (!a.visibleWhen) continue;
      a.visibleWhen = a.visibleWhen.filter(c => !c.path.startsWith('partyRejoin.'));
      if (!a.visibleWhen.length) delete a.visibleWhen;
    }
    contract.actions = people.length ? expand({ ...contract, actions: originals }, event.id, people, text) : originals;
    // deriveInteraction 会从 actionText 推导对象并自动加前缀。只在它确实能显示此人时省去标签中的重名。
    if (people.length === 1) {
      const name = entityName('character', people[0]);
      const target = event.presentation?.targetLabel || rt.canon?.characters?.find(c => c.id === people[0])?.name;
      if (target === name) for (const action of contract.actions) {
        if (action.id.endsWith('.party_rejoin.' + people[0] + '.take')) action.label = text.take;
        if (action.id.endsWith('.party_rejoin.' + people[0] + '.leave')) action.label = text.leave;
      }
    }
    delete contract.settleBy;
    if (migrate) state.contractHash = contractHash(contract);
  }
}
