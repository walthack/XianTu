import type { SaveData } from '@/types/game';
import { actionTimeConfig, settleTime } from '@/modules/scenarioMods/actionTime';
import { playerParty } from '../queries';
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
  recoverDownedAfterScene(c, state, wb);
  clearLightWoundsAfterWin(c, state, wb);
  if (lost) {
    // 气血耗尽时可能没有倒地状态。替换而非叠加，避免旧重伤再次升级为倒地。
    const id = pc.recoveryStatus!;
    state.statuses[pc.id] = state.statuses[pc.id].filter(row => row.id !== id && row.id !== 'incapacitated');
    state.statuses[pc.id].push({ id, appliedBeat: state.beat, expiresBeat: null, cause: 'combat', sourceId: 'scene:recovery' });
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
