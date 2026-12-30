import { CONTENT_PACKS, packText } from '../contentPacks';
import { checkResultFields, resultBindings, sameBinding, type PublicResultDefinition } from '../contentPacks/publicResults';
import { orderedDoneEventIds } from './playerLedgerRules';
import type { ScenarioModEvent } from './schema';
import type { ScenarioEventActionState } from './runtime';

export class PublicResultError extends Error {
  constructor(eventId: string, detail: string) {
    super(`公开结果技术错误（${eventId}）：${detail}。请重试或读取上一存档。`);
  }
}

interface Receipt {
  status: 'applied';
  actionId: string;
  outcome: string;
  value: boolean;
  atTurn: number;
  source: 'action' | 'load';
}

interface Ledger {
  modId?: string;
  flags?: Record<string, unknown>;
  eventActionStates?: Record<string, ScenarioEventActionState>;
  beatConsequenceReceipts?: Record<string, Receipt>;
}

// 与普通后果共用跨关存储，但按业务键去重，不能因后果数组重排而改变。
const receiptKey = (d: PublicResultDefinition) => `${d.eventId}#publicResult:${d.flag}`;

function bindingFor(d: PublicResultDefinition, evidence?: { actionId: string; outcome: string }) {
  const row = d.bindings.find(b => b.actionId === evidence?.actionId && b.outcome === evidence?.outcome);
  if (!row) throw new PublicResultError(d.eventId, '缺少合法的结拍动作记录');
  return row;
}

function checkFlag(rt: Ledger, d: PublicResultDefinition, value: boolean) {
  const flags = rt.flags ?? {};
  const [parent, namespace] = d.flag.split('.');
  const nested = flags[parent] as Record<string, unknown> | undefined;
  if (nested?.[namespace] !== undefined || Object.hasOwn(flags, `${parent}.${namespace}`)
    || (Object.hasOwn(flags, d.flag) && flags[d.flag] !== value)) {
    throw new PublicResultError(d.eventId, '结果旗标与动作回执冲突');
  }
}

function commitResult(rt: Ledger, d: PublicResultDefinition, source: Receipt['source']): number {
  const key = receiptKey(d);
  const receipt = rt.beatConsequenceReceipts?.[key];
  const state = rt.eventActionStates?.[d.eventId];
  const attempt = Array.isArray(state?.attempts) ? state.attempts.at(-1) : undefined;
  // 动作回调在设置 readyAtTurn 前执行。读档只能拿已经完成的最后一次尝试补账。
  if (!receipt && (!attempt || rt.modId !== d.stageId || !Number.isFinite(attempt.attemptedAtTurn)
    || (source === 'load' && state?.readyAtTurn !== attempt.attemptedAtTurn))) {
    throw new PublicResultError(d.eventId, '缺少同一事件的结拍凭据');
  }
  const row = bindingFor(d, receipt ?? attempt);
  if (receipt && (receipt.status !== 'applied' || receipt.value !== row.value
    || (attempt && (attempt.actionId !== row.actionId || attempt.outcome !== row.outcome)))) {
    throw new PublicResultError(d.eventId, '动作回执冲突');
  }
  checkFlag(rt, d, row.value);
  const missing = !Object.hasOwn(rt.flags ?? {}, d.flag);
  if (!receipt) (rt.beatConsequenceReceipts ||= {})[key] = {
    status: 'applied', actionId: row.actionId, outcome: row.outcome, value: row.value, source, atTurn: attempt!.attemptedAtTurn,
  };
  if (missing) (rt.flags ||= {})[d.flag] = row.value;
  return missing || !receipt ? 1 : 0;
}

/** 唯一的动作写入口。回调参数、实际尝试、存档合同和编译表四者必须吻合。 */
export function settlePublicResult(runtime: unknown, event: ScenarioModEvent, actionId: string | undefined, outcome: string): number {
  const rt = runtime as Ledger;
  const d = CONTENT_PACKS.publicResults?.find(x => x.eventId === event.id);
  const rows = resultBindings(event);
  if (!d && !rows.length) return 0;
  const attempts = rt.eventActionStates?.[event.id]?.attempts;
  const attempt = Array.isArray(attempts) ? attempts.at(-1) : undefined;
  if (!d || rt.modId !== d.stageId || !attempt || attempt.actionId !== actionId || attempt.outcome !== outcome) {
    throw new PublicResultError(event.id, '未授权的事件或动作');
  }
  const binding = bindingFor(d, attempt);
  const matches = rows.filter(row => row.actionId === actionId && row.outcome === outcome);
  if (matches.length !== 1 || checkResultFields({ ...matches[0] }) || !sameBinding(matches[0], binding)) {
    throw new PublicResultError(event.id, '拍后果与注册表不符');
  }
  return commitResult(rt, d, 'action');
}

/** 判档前只修复已亲历的事件。缺凭据时中断本次同步，不能把缺键读作 false。 */
export function syncPublicResults(runtime: unknown): number {
  const definitions = CONTENT_PACKS.publicResults;
  if (!definitions?.length) return 0;
  const done = new Set(orderedDoneEventIds(runtime, new Set(definitions.map(d => d.eventId))));
  let changed = 0;
  for (const d of definitions) if (done.has(d.eventId)) changed += commitResult(runtime as Ledger, d, 'load');
  return changed;
}

/** 唐线记录／即时回执共用。未发生的拍不展示，明确未办仍显示作者给出的原因。 */
export function publicResultViews(runtime: unknown, lineId: string) {
  const rt = runtime as Ledger;
  return (CONTENT_PACKS.publicResults ?? []).filter(d => d.lineId === lineId).flatMap(d => {
    const receipt = rt.beatConsequenceReceipts?.[receiptKey(d)];
    if (!receipt) return [];
    const row = bindingFor(d, receipt);
    checkFlag(rt, d, row.value);
    if (receipt.value !== row.value || rt.flags?.[d.flag] !== row.value) throw new PublicResultError(d.eventId, '回执不完整');
    return [{ eventId: d.eventId, key: row.key, actionId: row.actionId, outcome: row.outcome,
      value: row.value, status: row.value ? d.labels.done : d.labels.undone, reason: packText(row.textKey) }];
  });
}
