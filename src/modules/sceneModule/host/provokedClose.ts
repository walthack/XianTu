import type { SaveData } from '@/types/game';
import { actionTimeConfig, settleTime } from '@/modules/scenarioMods/actionTime';
import { playerParty } from '../queries';
import { resolveStatusDef } from '../statuses';
import { woundRulesConfig } from '../woundRules';
import type { closeScene } from '../scene';
import type { Contract } from '../types';
import { combatResult, withCombatHeadline, writeCombatResult } from './combatWriteback';
import { clearLightWoundsAfterWin, recoverDownedAfterScene, syncSceneStatuses } from './writeback';
import { writeExt, type SceneHostExt } from './ext';

// 不调用剧情 applyWriteBack（它会写完成旗标、结转奖励），也不伪装成随机遇敌。
export function closeProvoked(save: SaveData, ext: SceneHostExt, c: Contract, closed: ReturnType<typeof closeScene>,
  terminal: string[], record: (text: string) => void): void {
  const a = ext.active!, { state, writeBack: wb } = closed;
  const pc = playerParty(c)!;
  const lost = wb.outcome.kind === 'lose';
  // 主动战败时主角单独恢复，避免通用恢复把战前带入的状态也替换掉。
  recoverDownedAfterScene(c, state, lost ? { ...wb, persistent: wb.persistent.filter(row => row.party !== pc.id) } : wb);
  clearLightWoundsAfterWin(c, state, wb);
  if (lost) {
    // 【暂拟】重伤继续。读档带入的状态有 originScene，本场新增的倒地按效果识别。
    const remaining = state.statuses[pc.id].filter(row => row.originScene !== undefined ||
      !resolveStatusDef(row.id, c)?.effects.some(effect => effect.kind === 'downed'));
    state.statuses[pc.id] = remaining;
    // 气血耗尽也要恢复，已有重伤保留来源和到期时间，不重复叠加。
    const id = pc.recoveryStatus!;
    if (!remaining.some(row => row.id === id))
      remaining.push({ id, appliedBeat: state.beat, expiresBeat: null, cause: 'combat', sourceId: 'scene:recovery' });
  }
  syncSceneStatuses(save, c, state);
  const hpFrom = Number(save.角色.属性.气血.当前);
  const result = combatResult({
    source: 'scene', sourceId: a.contractId, outcome: lost ? 'lose' : 'win', downed: lost, hpFrom,
    hpTo: lost ? Math.max(hpFrom, woundRulesConfig().hp.afterLossContinueHp) : hpFrom, memoryLine: '',
  });
  const body = withCombatHeadline(result, [
    a.provoked?.context ?? '', lost ? a.provoked?.lossText ?? wb.closingText ?? '' : wb.closingText ?? '',
    ...terminal, a.provoked?.stakes ?? '',
  ]).join('\n');
  record(body);
  writeCombatResult(save, { ...result, memoryLine: body });
  settleTime(save, `combat:${a.contractId}:${state.seed}`, actionTimeConfig().minutes.moment, 'combat');
  ext.history.push({ contractId: a.contractId, eventId: a.eventId, state, beats: wb.beats, inputLog: a.inputLog,
    outcome: wb.outcome.kind, memoryNote: body });
  ext.active = null;
  writeExt(save, ext);
}
