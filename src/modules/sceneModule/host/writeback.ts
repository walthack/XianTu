import { assertOrdinaryFlag } from '../../contentPacks/publicResults';
import { combatResult, writeCombatResult, type CombatResult } from './combatWriteback';
import { GAME_NUMBERS } from '../numbers';
import {statusNamePattern} from '../statuses';
// 收束时把场面结果写回游戏现有载体：主角状态 → 角色.效果；同伴 / NPC / 群体状态 → sceneLedger.statusRecords（结构化，兼容 injury 文本）；
// 承重代价、旗标 → sceneLedger.worldFacts / runtime.flags。状态定义由统一目录解析。
import { settleScenarioInventoryTransfers } from '@/modules/scenarioMods/inventoryTransactions';
import type { SaveData } from '@/types/game';
import { runtimeEntityId, runtimeEntityName } from '@/modules/scenarioMods/ledger/affinityIdentity';
import { afterWinClears, persistentStatuses, resolveStatusDef, toPlayerStatusEffect, woundRulesConfig, type Contract, type SceneState, type WriteBack } from '../index';
import { sceneTime, recordSceneInjuries } from './injuries';
import { partyName, renderRefs, runtimeOf } from './refs';
import { isRandomContract } from '../contracts/randomContract';

function ledgerOf(runtime: any) {
  return (runtime.sceneLedger ||= { receipts: [], actors: {}, injuries: {}, names: {}, worldFacts: [] });
}

/** Core records keep control states for audit; the game adapter persists finite recovery injuries. */
export function recoverDownedAfterScene(contract: Contract, state: SceneState, writeBack: WriteBack): void {
  if(!state.closed || writeBack.outcome.endingId==='lcq.ending.fail.combat')return;
  for(const item of writeBack.persistent){
    if(item.status!=='incapacitated')continue;
    const recovery=contract.parties.find(p=>p.id===item.party)?.recoveryStatus || 'wound.external.heavy';
    const def=resolveStatusDef(recovery,contract)!;
    item.status=def.id;item.label=def.label;item.minutes=def.afterScene?.minutes || GAME_NUMBERS.status.afterSceneDefaultMinutes;item.source=def.source;
    state.statuses[item.party]=(state.statuses[item.party] || []).filter(s=>s.id!=='incapacitated' && s.id!==def.id);
    state.statuses[item.party].push({id:def.id,appliedBeat:state.beat,expiresBeat:null,cause:'combat',sourceId:'scene:recovery'});
  }
  // 随机战输了就地重伤（用户 2026-10-28 13:48 第3条）：气血打到倒下（hpDowned，没有倒地状态行）也照上面换成 recoveryStatus；
  // 已有同 id 的（含前一场带进来的）先移除再加，不叠加。剧情合同不走这段，保持现状。
  if(!isRandomContract(contract) || writeBack.outcome.kind!=='lose')return;
  for(const party of contract.parties){
    if(!state.hpDowned?.[party.id])continue;
    const def=resolveStatusDef(party.recoveryStatus || 'wound.external.heavy',contract)!;
    if(writeBack.persistent.some(row=>row.party===party.id && row.status===def.id && !row.originScene))continue;
    writeBack.persistent=writeBack.persistent.filter(row=>!(row.party===party.id && row.status===def.id));
    writeBack.persistent.push({party:party.id,ref:party.ref,status:def.id,label:def.label,minutes:def.afterScene?.minutes || GAME_NUMBERS.status.afterSceneDefaultMinutes,cause:'combat',source:def.source});
    state.statuses[party.id]=(state.statuses[party.id] || []).filter(s=>s.id!==def.id);
    state.statuses[party.id].push({id:def.id,appliedBeat:state.beat,expiresBeat:null,cause:'combat',sourceId:'scene:recovery'});
  }
}

/** 赢下之后的战后休整：按 numbers 配置 combat.woundRules.afterWin 清掉我方的轻伤，返回被清掉的行。 */
export function clearLightWoundsAfterWin(contract: Contract, state: SceneState, writeBack: WriteBack): WriteBack['persistent'] {
  if(writeBack.outcome.kind!=='win')return [];
  const cleared=writeBack.persistent.filter(row=>afterWinClears(contract,row.party,row.status));
  if(!cleared.length)return [];
  writeBack.persistent=writeBack.persistent.filter(row=>!cleared.includes(row));
  for(const row of cleared)state.statuses[row.party]=(state.statuses[row.party] || []).filter(s=>s.id!==row.status);
  return cleared;
}

/** 通用挂伤记下的气血损失（按上限比例）写进主角 角色.属性.气血，写完清零。战斗伤害不保底（keepHp 只给状态掉血）：打到 combatDownedAt 即倒下。NPC 不记气血。 */
export function applySceneHpLoss(save: SaveData, contract: Contract, state: SceneState): number {
  const player=contract.parties.find(p=>p.player),ratio=player ? state.hpLoss?.[player.id] || 0 : 0;
  if(state.hpLoss)for(const party of contract.parties)if(!party.player)delete state.hpLoss[party.id];
  if(!player || !(ratio>0))return 0;
  delete state.hpLoss![player.id];
  const hp=(save as any).角色?.属性?.气血,current=Number(hp?.当前),max=Number(hp?.上限),downAt=woundRulesConfig().hp.combatDownedAt;
  if(!Number.isFinite(current) || !Number.isFinite(max) || max<=0)return 0;
  const next=Math.max(0,current-Math.round(max*ratio));
  if(next<=downAt)(state.hpDowned ||= {})[player.id]=true;
  if(current<=0)return 0;
  writeCombatResult(save,combatResult({source:'scene',outcome:next<=downAt?'lose':'win',hpFrom:current,hpTo:next,downed:next<=downAt,memoryLine:'',sourceId:contract.meta.id}),{record:false});
  return current-next;
}

export function applyWriteBack(save: SaveData, contract: Contract, state: SceneState, writeBack: WriteBack): { notes: string[]; injuries: CombatResult['injuries'] } {
  // 随机战（总策划定）：不写剧情状态——不进 worldFacts、不转奖励、不写 flags；气血、伤势、倒下恢复照常。
  const random = isRandomContract(contract);
  if (!random) {
    Object.keys(writeBack.flags).forEach(assertOrdinaryFlag);
    if (contract.meta.hook.escapeFlag) assertOrdinaryFlag(contract.meta.hook.escapeFlag);
  }
  if(contract.rewardPolicy && writeBack.rewards.some(reward=>typeof reward.itemId==='string' && !contract.rewardPolicy!.itemIds.includes(reward.itemId)))throw new Error('场面奖励未获合同授权，未写回');
  recoverDownedAfterScene(contract,state,writeBack);
  const cleared=clearLightWoundsAfterWin(contract,state,writeBack);
  const runtime = runtimeOf(save);
  const notes: string[] = [];
  if (!runtime) return { notes: ['存档里没有剧本运行时，状态与旗标没有写回'], injuries: [] };
  applySceneHpLoss(save,contract,state);
  // 输了但剧情继续（不进结局）：气血从 0 拉回 afterLossContinueHp，免得界面按“气血耗尽”判死。
  {const hp=(save as any).角色?.属性?.气血,back=woundRulesConfig().hp.afterLossContinueHp;
   if(writeBack.outcome?.kind==='lose'&&!writeBack.outcome?.endingId&&hp&&Number(hp.当前)<back)writeCombatResult(save,combatResult({source:'scene',outcome:'lose',hpFrom:Number(hp.当前),hpTo:back,downed:true,memoryLine:'',sourceId:contract.meta.id}),{record:false});}
  for(const row of cleared)notes.push(`战后休整：${partyName(contract,runtime,row.party)}的${row.label}已处理好。`);
  const ledger = ledgerOf(runtime);
  const sceneSource = contract.meta.id;
  const effects=(save as any).角色?.效果;
  if (Array.isArray(effects)) (save as any).角色.效果=effects.filter((e:any)=>!(e.来源===sceneSource && new RegExp(`^(?:${statusNamePattern('incapacitated')})$`).test(e.状态名称 || '')));
  if (!random && writeBack.closingText) ledger.worldFacts = [...new Set([...ledger.worldFacts, renderRefs(writeBack.closingText,runtime)])];

  const injuries=persistSceneInjuries(save,contract,writeBack.persistent,state);
  if (random) return { notes, injuries };

  // 承重代价（文字）
  for (const cost of writeBack.costs) {
    if (!cost.effect) continue;
    const target = cost.target === 'scene' ? '' : (() => {
      return `${partyName(contract,runtime,cost.target)}：`;
    })();
    ledger.worldFacts = [...new Set([...ledger.worldFacts, `${target}${renderRefs(cost.effect,runtime)}`])];
  }

  const transfers=writeBack.rewards.filter(reward=>typeof reward.itemId==='string' && Number(reward.quantity)>0).map(reward=>({transferId:`scene:${contract.meta.id}:reward:${reward.itemId}`,itemId:String(reward.itemId),quantity:Number(reward.quantity)}));
  const granted=settleScenarioInventoryTransfers(save,runtime,{inventoryTransfers:transfers},{eventId:contract.meta.hook.eventId || contract.meta.id,actionId:contract.meta.hook.actionId || 'scene_close',outcome:'success'});
  if(granted.length)notes.push(`获得：${granted.map(row=>`${row.receipt.itemName}×${row.receipt.quantity}`).join('、')}。`);

  // Escape is derived from the settled terminal states, not inferred from win/lose.
  const escapeFlag = contract.meta.hook.escapeFlag;
  if (escapeFlag) {
    const escaped = writeBack.finalStates.some(row => contract.parties.find(p => p.id === row.party)?.side === 'opposed' && row.label === contract.meta.hook.escapeState);
    writeBack.flags[escapeFlag] = escaped;
    state.flags[escapeFlag] = escaped;
  }
  // 旗标、完成记录
  for (const [key, value] of Object.entries(writeBack.flags)) runtime.flags[key] = value;
  runtime.flags[`scene.${contract.meta.id}.done`] = true;
  runtime.flags[`scene.${contract.meta.id}.outcome`] = writeBack.outcome.kind;
  void state;
  void runtimeEntityName;
  return { notes, injuries };
}

function persistSceneInjuries(save: SaveData, contract: Contract, rows: WriteBack['persistent'], state?:SceneState): CombatResult['injuries'] {
  const runtime=runtimeOf(save),ledger=ledgerOf(runtime),sceneSource=contract.meta.id,player=contract.parties.find(p=>p.player);
  const prior=ledger.statusRecords?.actors[player?.ref || ''] || [];
  if(Array.isArray(save.角色?.效果))save.角色.效果=save.角色.效果.filter((effect:any)=>!prior.some((row:any)=>resolveStatusDef(row.statusId,contract) && effect.来源===row.sourceScene && effect.状态名称===row.label));
  recordSceneInjuries(save,contract,rows,state);
  const now=structuredClone((save as any).元数据?.时间 || {年:1,月:1,日:1,小时:0,分钟:0});
  if(Array.isArray((save as any).角色?.效果)) (save as any).角色.效果=(save as any).角色.效果.filter((effect:any)=>effect.来源!==sceneSource);
  const injuries: CombatResult['injuries'] = [];
  // 状态
  for (const item of rows) {
    const def = resolveStatusDef(item.status, contract);
    if (item.party === player?.id) {
      const source=item.originScene || sceneSource;
      const record=ledger.statusRecords?.actors[item.ref]?.find((row:any)=>row.sourceScene===source && row.statusId===item.status);
      const remaining=record?.expiresAt===null ? null : record ? Math.max(0,record.expiresAt-sceneTime(save)) : item.minutes;
      const effect = toPlayerStatusEffect({...item,minutes:remaining}, now, def);
      effect.来源 = source;
      injuries.push(effect as unknown as Record<string,unknown>);
    }

  }

  const hp=Number((save as any).角色?.属性?.气血?.当前);
  writeCombatResult(save,combatResult({source:'scene',outcome:'win',hpFrom:hp,hpTo:hp,downed:false,injuries,memoryLine:'',sourceId:contract.meta.id}),{record:false});
  return injuries;
}

/** Publish only already-settled injuries during a beat, never rewards, flags or event completion. */
export function syncSceneStatuses(save: SaveData, contract: Contract, state: SceneState): void {
  const rows=persistentStatuses(state,contract,undefined).map(({party,ref,def,active})=>({party,ref,originScene:active.originScene,status:def.id,label:def.label,minutes:def.afterScene?.minutes ?? null,cause:active.cause,source:def.source,...(active.params?{params:structuredClone(active.params)}:{})}));
  applySceneHpLoss(save,contract,state);
  persistSceneInjuries(save,contract,rows,state);
}
