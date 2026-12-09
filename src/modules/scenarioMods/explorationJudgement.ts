import type { ScenarioEventActionJudgement } from './schema';

/**
 * 探索来源的动作选择不带 judgement（runtime 冻结，不传）。按 eventId／actionId 从存档里的事件合同取回作者写的判定；
 * 只认 exploration_engine，别的来源、合同里没写判定、找不到事件或动作都返回 undefined。
 */
export function explorationContractJudgement(
  saveData: unknown,
  selection: { source?: string; eventId?: string; actionId?: string } | undefined,
): ScenarioEventActionJudgement | undefined {
  if (selection?.source !== 'exploration_engine' || !selection.eventId || !selection.actionId) return undefined;
  const events = (saveData as any)?.世界?.状态?.剧本模组?.events;
  if (!Array.isArray(events)) return undefined;
  const event = events.find((item: any) => item?.id === selection.eventId);
  const action = event?.playerCompletionContract?.actions?.find((item: any) => item?.id === selection.actionId);
  return action?.judgement ? structuredClone(action.judgement) : undefined;
}

/**
 * 带判定的事件动作：选择上的 expectedOutcome／outcomeText 是掷骰前按「成功」取的。掷骰后给叙事的「既定反馈」要按判定结果换成合同里该档的那句，
 * 否则没过时请求里同时有「成功」的反馈和「失败」的回执（真机 19279332：苍澜水果巷部分成功，账记被劫走，正文写成救下）。
 * 档位对应与 runtime.ts 的 eventOutcomeFromJudgement 相同（该文件冻结且未导出，tests/eventActionSettledFeedback.test.mjs 钉两边一致）。
 * 判定不是这个动作的、合同里没写判定或找不到动作时返回 undefined，调用方照旧用选择上的值。
 */
export function eventActionSettledFeedback(
  saveData: unknown,
  selection: { eventId?: string; actionId?: string } | undefined,
  resolution: { status?: string; outcome?: string; authorityReceipt?: { kind?: string; eventId?: string; actionId?: string } } | undefined,
): { outcome: 'success' | 'partial' | 'failure'; outcomeText: string } | undefined {
  if (!selection?.eventId || !selection.actionId || resolution?.status !== 'resolved' || !resolution.outcome) return undefined;
  const receipt = resolution.authorityReceipt;
  if (receipt?.kind !== 'event_action_judgement' || receipt.eventId !== selection.eventId || receipt.actionId !== selection.actionId) return undefined;
  const events = (saveData as any)?.世界?.状态?.剧本模组?.events;
  const event = Array.isArray(events) ? events.find((item: any) => item?.id === selection.eventId) : undefined;
  const action = event?.playerCompletionContract?.actions?.find((item: any) => item?.id === selection.actionId);
  if (!action?.judgement) return undefined;
  const successOutcomes: string[] = action.judgement.successOutcomes || ['success', 'great_success', 'perfect'];
  const outcome = successOutcomes.includes(resolution.outcome) ? 'success' : resolution.outcome === 'partial' ? 'partial' : action.unmetOutcome || 'failure';
  const outcomeText = action.outcomeText?.[outcome];
  return typeof outcomeText === 'string' && outcomeText ? { outcome, outcomeText } : undefined;
}
