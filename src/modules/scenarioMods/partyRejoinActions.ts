/** 只扩展存档里的未完成合同，不改关卡、内容包或人物线定义。 */
import type { ScenarioPlayerCompletionContract } from './schema';
import type { RuntimeState } from './runtime';
import { orderedDoneEventIds, playerLedgerRules, type PlayerLedgerRules } from './playerLedgerRules';
import { absenceBeats, blockedActionAllowed, partyAbsence, partyAbsenceRules, partyBlockedVariant, partyLeaveVariant, rejoinDecision, rejoinGroup, rejoinReceipt, type RejoinDecision } from './partyAbsenceRules';
import { pendingPartyRejoins } from './partyLedger';
import { partyActionId, originalPartyActionId } from './partyRejoinId';
import { entityName } from './namedEntities';
import { seedHash } from './seededRng';

type Action = ScenarioPlayerCompletionContract['actions'][number];
type Text = NonNullable<ReturnType<typeof partyAbsenceRules>['partyRejoinChoice']>;
type Decision = { characterId: string; decision: RejoinDecision };

const leaveNote = (text: Text, characterId: string): string => text.leaveNote.replaceAll('{name}', entityName('character', characterId));

/** 选「不带」或被硬拦截的正文：配置里单独写了就整段换（不演原场面），否则原文后面接一句。只改文字，动作效果不变。 */
function applyAbsentText(action: Action, eventId: string, characterId: string, decision: 'leave' | 'blocked', text: Text): void {
  const own = (decision === 'leave' ? partyLeaveVariant : partyBlockedVariant)(eventId, characterId)?.outcome;
  const note = leaveNote(text, characterId);
  const rewrite = (value: string): string => own ?? value + note;
  action.outcomeText = { success: rewrite(action.outcomeText.success), partial: rewrite(action.outcomeText.partial), failure: rewrite(action.outcomeText.failure) };
  if (action.fallbackText) action.fallbackText = rewrite(action.fallbackText);
  if (own) {
    action.sceneObjective = own;
    delete action.cast;
    delete action.sceneLocation;
  } else if (action.fixedFacts?.length) action.fixedFacts = [...action.fixedFacts, note];
}

/** 一拍完成时把拒绝、硬拦截写进编年史用的事件名与概要（runtime 按事件副本落编年史）。幂等。 */
export function applyPartyLeaveRecord(runtime: unknown, event: { id: string; name?: string; objective?: string; axisBeat?: string; description?: string }): void {
  const text = partyAbsenceRules().partyRejoinChoice;
  const receipts = (runtime as { pathReceipts?: Record<string, unknown> } | undefined)?.pathReceipts;
  if (!text || !receipts) return;
  for (const { eventId, characterId } of absenceBeats()) {
    if (eventId !== event.id) continue;
    const decision = rejoinDecision(receipts, eventId, characterId);
    if (decision !== 'leave' && decision !== 'blocked') continue;
    const own = (decision === 'leave' ? partyLeaveVariant : partyBlockedVariant)(eventId, characterId), note = leaveNote(text, characterId);
    if (own?.chronicleTitle) event.name = own.chronicleTitle;
    const detail = event.objective || event.axisBeat || event.description || '';
    if (own?.chronicleDetail) event.objective = own.chronicleDetail;
    else if (!detail.includes(note)) event.objective = detail + (/[。！？]$/.test(detail) ? '' : '。') + note;
  }
}

/** 这次结算里因没接回（「不带」或「未能同行」）而不写的旗标。 */
export function partyLeaveSkippedStates(runtime: unknown, eventId: string): Set<string> {
  const receipts = (runtime as { pathReceipts?: Record<string, unknown> } | undefined)?.pathReceipts ?? {};
  return new Set((partyAbsenceRules().partyLeaveVariants ?? [])
    .filter(item => item.eventId === eventId && ['leave', 'blocked'].includes(rejoinDecision(receipts, eventId, item.characterId) ?? ''))
    .flatMap(item => item.skipStateIds ?? []));
}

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
  // 受阻动作自己的按钮文字；原来的说法照样认，手打会合的话仍走这一拍。
  const blockedLabel = decisions.length === 1 && decisions[0].decision === 'blocked' ? partyBlockedVariant(eventId, decisions[0].characterId)?.label : undefined;
  if (blockedLabel) {
    next.label = blockedLabel;
    next.actionText = blockedLabel;
    next.intentMatch = { ...action.intentMatch, matchAny: [blockedLabel, ...(action.intentMatch?.matchAny ?? [])] };
  }
  // 准备步（独立判定拍）只记选择，正文仍由后面的原动作给。
  if (action.kind !== 'prepare') for (const d of decisions) if (d.decision !== 'take') applyAbsentText(next, eventId, d.characterId, d.decision, text);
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
    result.push(when(ids.map(id => blockedActionAllowed(eventId, id) ? gate(id, 'normal') : gate(id, 'choice', 'neq'))));
    // 同拍多人只展开本轮需决定的组合，不把未离队的人也排列一遍。
    let combinations: Decision[][] = [[]];
    for (const characterId of ids) {
      const options: RejoinDecision[] = ['take', 'leave'];
      // 新拍硬拦截也要留下依据，以免重放时误走老档白名单。
      if (blockedActionAllowed(eventId, characterId)) options.push('blocked');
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

/** 已存进存档的「未能同行」动作仍是旧的接回正文时，换成受阻正文。动作 id、效果不变；幂等。 */
function refreshBlockedText(rt: Partial<RuntimeState>, eventId: string, contract: ScenarioPlayerCompletionContract, characterIds: string[], text: Text): void {
  for (const characterId of characterIds) {
    const own = partyBlockedVariant(eventId, characterId)?.outcome;
    const stale = own ? contract.actions.filter(a => a.id.endsWith('.party_rejoin.' + characterId + '.blocked') && a.outcomeText.success !== own) : [];
    if (!stale.length) continue;
    const state = rt.eventActionStates?.[eventId];
    const migrate = state && state.contractHash === contractHash(contract);
    for (const action of stale) applyAbsentText(action, eventId, characterId, 'blocked', text);
    if (migrate) state.contractHash = contractHash(contract);
  }
}

/** 建档、切关、回合推进和读档共用。无离队的普通拍不改合同（保留线性步骤、单动作输入等行为）。 */
export function syncPartyRejoinActions(runtime: unknown, rules: PlayerLedgerRules = playerLedgerRules()): void {
  const rt = runtime as Partial<RuntimeState>;
  const text = partyAbsenceRules().partyRejoinChoice;
  if (!text || !Array.isArray(rt?.events) || !rules.partyJoins?.length) return;
  const joins = absenceBeats(rules.partyJoins);
  const ids = new Set(joins.map(r => r.eventId));
  for (const e of rt.events) if (ids.has(e.id) && e.playerCompletionContract) {
    refreshBlockedText(rt, e.id, e.playerCompletionContract, joins.filter(r => r.eventId === e.id).map(r => r.characterId), text);
  }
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
      if (rule.eventId === event.id && blockedActionAllowed(event.id, rule.characterId) && partyAbsence(rt, rule.characterId) === 'hard') {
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
