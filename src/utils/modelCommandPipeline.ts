import { localTimeCommandViolation } from './timeCommandGuard';
import { guardScenarioModCommands } from '@/modules/scenarioMods/canonGuard';
import { keyItemCommandViolation } from '@/modules/scenarioMods/keyItems';
import { guardRelationTitleWrite } from '@/modules/scenarioMods/affinityLadder';
import { relationshipOf, resolveRelationshipId } from '@/modules/scenarioMods/ledger/affinityIdentity';
import { commitModelAffinityAdds, screenModelAffinityAdds, settleJudgedAffinity } from '@/modules/scenarioMods/affinityJudge';
import type { TavernCommand } from '@/types/AIGameMaster';
import type { SaveData } from '@/types/game';
import { debugLog } from '@/modules/diagnostics/debugLog';

/** 读取设置里的指令保护模式；读不到（无 pinia、无 localStorage 等）按 strict。 */
async function readCommandProtectionMode(): Promise<'strict' | 'skeleton'> {
  try {
    const { useUIStore } = await import('@/stores/uiStore');
    return (useUIStore() as { commandProtectionMode?: unknown }).commandProtectionMode === 'skeleton' ? 'skeleton' : 'strict';
  } catch { // lcq-allow: 读不到保护设置（无 pinia、无 localStorage 等）按 strict，不得阻断命令校验链，也不记码
    return 'strict';
  }
}

/**
 * 模型命令进入执行器前的唯一校验链。保护模式不得用来放松此函数：skeleton 也不能
 * 跳过 runtime/canon 护栏、值校验或字段清洗。保护模式在这里只做加严：skeleton 下
 * 执行器对对象 set 整体替换，整体覆盖年龄父对象而未保留存档已有年龄字段的指令拒绝
 * （2026-11-11 01:40 总策划定，见 commandValidator `skeletonAgeDropViolation`）。
 */
export async function validateModelCommandPipeline(commands: unknown[], saveData: SaveData): Promise<{
  validCommands: TavernCommand[];
  rejectedCommands: Array<{ command: unknown; errors: string[] }>;
  warnings: string[];
}> {
  const { validateCommand, cleanCommands, normalizeCommandPaths } = await import('./commandValidator');
  const protectionMode = await readCommandProtectionMode();
  // 路径规范化先于时间／剧情／权限护栏，点与括号写法受同一套检查。
  normalizeCommandPaths(commands);
  const warnings: string[] = [];
  // 亲密名分复核（规则库 R-033 2026-12-25、R-087）：预处理阶段的命令门按原始路径认字段，认不出的写法（如 社交['关系'].<人>.与玩家关系）
  // 归一化之后在这里按最终路径和载荷再判一次，单字段、整人、父容器都管。判定与命令门同一个函数。
  const titleRejected: Array<{ command: unknown; errors: string[] }> = [];
  const canonCharacters = (saveData as any)?.世界?.状态?.剧本模组?.canon?.characters || [];
  const currentLabelOf = (npcRef: string): string | undefined => {
    const id = resolveRelationshipId(saveData as any, npcRef, canonCharacters) || npcRef;
    const label = (relationshipOf(saveData as any, id)?.profile as { 与玩家关系?: unknown } | undefined)?.与玩家关系;
    return typeof label === 'string' ? label : undefined;
  };
  commands = commands.flatMap(cmd => {
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) return [cmd];
    const decision = guardRelationTitleWrite(cmd as Record<string, unknown>, currentLabelOf);
    if (decision.command === null) { titleRejected.push({ command: cmd, errors: [decision.warning || '模型不得写入亲密名分'] }); return []; }
    if (decision.warning) warnings.push(decision.warning);
    return [decision.command];
  });
  // 好感统一结算（人物关系方案 PR-B）：走到这里时作者事件本拍的结算已写完、模型指令还没执行。先结这一拍收集到的裁判档位，
  // 再让模型的好感 add 过同一本账。这里只过资格：进了裁判路径的拍一律不收；旧通道上已死、缺席、待命、作者本拍已动过、同一行动已放行过的人不收。
  // 每人选定哪一条、记回执，要等下面整条校验链走完（见函数末尾）：坏指令不占位。
  const judged = settleJudgedAffinity(saveData);
  const pooled = screenModelAffinityAdds(saveData, commands, judged);
  commands = pooled.commands;
  for (const item of pooled.rejected) titleRejected.push({ command: item.command, errors: [`好感统一结算：本拍不收模型的好感 add（${item.reason}）`] });
  const timeRejected = commands.filter(cmd => localTimeCommandViolation(cmd));
  const scenarioGuardResult = guardScenarioModCommands(saveData, commands.filter(cmd => !timeRejected.includes(cmd)) as any[]);
  const validCommands: TavernCommand[] = [];
  const rejectedCommands = titleRejected.concat(timeRejected.map(command => ({ command, errors: ['LCQ-SAV-037：模型不得写入日历或时间回执'] }))).concat(scenarioGuardResult.rejected.map(item => ({ command: item.command, errors: [item.reason] })));
  const { validateAndRepairCommandValue } = await import('./commandValueValidator');

  scenarioGuardResult.accepted.forEach((cmd, index) => {
    // 重要道具（R-091）：不分剧本前缀，写重要道具条目（拿走、减少、改写、凭空写入）或覆盖祖先容器改变其数量的指令一律拒绝。放在剧本护栏之后，lcq.* 的整体拒绝原因不变。
    const keyItemViolation = keyItemCommandViolation(saveData, cmd);
    if (keyItemViolation) {
      rejectedCommands.push({ command: cmd, errors: [keyItemViolation] });
      return;
    }
    const formatResult = validateCommand(cmd, index, saveData, false, protectionMode);
    warnings.push(...formatResult.warnings);
    if (!formatResult.valid) {
      rejectedCommands.push({ command: cmd, errors: formatResult.errors });
      return;
    }
    try {
      const valueResult = validateAndRepairCommandValue(cmd as TavernCommand);
      if (!valueResult.valid) {
        rejectedCommands.push({ command: cmd, errors: valueResult.errors.map(e => `指令${index}: ${e}`) });
        return;
      }
    } catch (e) {
      rejectedCommands.push({ command: cmd, errors: [`指令${index}: value 校验异常: ${e instanceof Error ? e.message : String(e)}`] });
      return;
    }
    validCommands.push(cmd as TavernCommand);
  });

  // 好感 add 的选定与回执：只对走完校验仍然有效的指令做，每人放行第一条有效的。
  const committed = commitModelAffinityAdds(saveData, cleanCommands(validCommands), judged);
  for (const item of committed.rejected) rejectedCommands.push({ command: item.command, errors: [`好感统一结算：本拍不收模型的好感 add（${item.reason}）`] });
  return { validCommands: committed.commands, rejectedCommands, warnings };
}

/**
 * 模型没有治疗授权；本地治疗（场面疗伤、白尾豹等）在命令链之外独立结算，不受此检查影响。
 * 只回滚该条命令对玩家气血的抬升，不抛错：抛错会记为执行失败，连带跳过本拍进度审计/事件对账。
 */
export function rejectModelHealthIncrease(save: SaveData, before: unknown): boolean {
  const previous = before as { 当前?: unknown; 上限?: unknown } | undefined;
  if (typeof previous?.当前 !== 'number' || !Number.isFinite(previous.当前)) return false;
  const s = save as any;
  const current = s.角色?.属性?.气血?.当前;
  if (typeof current === 'number' && Number.isFinite(current) && current <= previous.当前) return false;
  // 删除后重建、整对象替换也不能绕过；恢复该命令前的完整气血对象。
  s.角色 ||= {}; s.角色.属性 ||= {}; s.角色.属性.气血 = structuredClone(previous);
  debugLog('ai', '[模型命令] 气血恢复只能由本地治疗规则结算，已拒绝模型回血或删除气血', { before: previous.当前, attempted: current });
  return true;
}
