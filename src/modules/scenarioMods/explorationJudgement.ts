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
