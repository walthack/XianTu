import { WorkingSlotError } from './preBattleSlot';
import { PROVOKED_PREFIX } from '../contracts/provokedContract';
import { settleFreeTurn, type CombatInput, type TurnReceipt } from '../freeTurn';
import { askJudge, escalationRequest, turnRequest, validateEscalation, validateTurn, type CombatJudge, type EscalationVerdict, type JudgeFailure } from './combatJudge';
import { closeProvoked } from './provokedClose';
import { bindRareBuffSource, expireRareEncounters } from '@/modules/scenarioMods/rareEncounters';
import { playerParty } from '../queries';
import { recordShiweimoEnding, F02_CONTRACT_ID } from '@/modules/scenarioMods/shiweimoRescue';
import { GAME_NUMBERS } from '../numbers';
import { logError } from '@/modules/diagnostics/log';
import { applyCombatHeal, healItemById } from './combatHeal';
import {statusNamePattern} from '../statuses';
import {acknowledgeStageEntryPresentation} from '@/modules/scenarioMods/runtime';
import { evalExpr } from '../conditions';
import type { SaveData } from '@/types/game';
import { advanceScenarioRuntime, getCurrentStoryEventActions, recordStoryEventStructuredAction, type ScenarioEventActionSelection } from '@/modules/scenarioMods/runtime';
import { interrogationMaterial, interrogationChapter, wantsInterrogation } from './information';
import { goalOf, validateMove, validateProposal, type ChoiceSlip, type MoveRejectCode, type MoveSlip } from '../plan';
import { receiptText } from '../brief';
import { restoreSceneInjuries } from './injuries';
import { fixedEndingNarrative, endingBridge, BATTLE_LOSS_ENDINGS, applyStepSceneLedger } from '@/modules/scenarioMods/fixedEndingNarratives';
import { endingPresentation } from '@/modules/scenarioMods/endingPresentation';
import { settleTime, actionTimeConfig } from '@/modules/scenarioMods/actionTime';
import { applyPlayerChoice, beginScene, buildSceneBrief, closeScene, confirmAction, matchPlayerChoice, playerChoicesOf, previewAction, renderResultLines, classifyByRules, resolveInputPolicy, route, appendInput, trackInfo, type Contract } from '../index';
import { loseEndingId, settleDownedAfterHostSync } from '../scene';
import { originalPartyActionId } from '../../scenarioMods/partyRejoinId';
import { sceneContractById, sceneContractForEvent, sceneContractSupportsAction } from '../contracts/registry';
import { instantiateRandomContract, isRandomContract, randomContractId } from '../contracts/randomContract';
import { pendingRandomBattle, settleRandomEncounterClose } from '@/modules/scenarioMods/randomEncounter';
import { grantLootSpoils } from '@/modules/scenarioMods/locationLoot';
import { SCENE_HOST_KEY, activeScene, cloneSave, newActive, readExt, sceneModuleEnabled, writeExt, type ActiveScene, type PendingAction, type PendingChoice } from './ext';
import { sceneContext, snapshotLevels } from './factors';
import { turnMenuView, type TurnMenuView } from '../turnMenu';
import { applyQiCost, moveLoadoutOf, openSceneMoves, syncSceneMoves } from './moveLoadout';
import { partyName, renderRefs, runtimeOf } from './refs';
import { checkBeatLimit } from '../beatLimit';
import { negotiationConfig, negotiationUnsupported, parseRecognition, recognizeAction, type ModelRequest } from './recognize';

/** 本场合同没有交涉目标时给玩家的提示（不改判成攻击或防守）；文字在 numbers 配置 combat.negotiation.notice。 */
/** fee4 F04：通用战败结局原来标题只有「游戏结束」。按本场目标给出可辨认的标题。 */
export function combatLossTitle(c:{objective?:{text?:string}}):string{const goal=String(c.objective?.text||'').trim();return goal?`战败 · 未能${goal}`:'游戏结束';}

export const NO_NEGOTIATION_NOTICE=negotiationConfig().notice;
import { narrateBeat, noteSceneNarrative } from './narrate';
import { applyWriteBack, syncSceneStatuses } from './writeback';
import { combatLoseHeadline, combatResult, withCombatHeadline, writeCombatResult } from './combatWriteback';
import { logEvent } from '@/modules/diagnostics/log';

interface JudgeBinding {
  judge: CombatJudge;
  /**
   * PR3b 必接。用宿主当前角色、槽位、重置令牌和存档版本核对 expected。
   * 首次为入口 source，写入后为本请求发布的断点。切档、重载同内容或其他写入均须失效。
   * toSaveData 每次返回副本时须沿用宿主单回合互斥，或用请求序号让旧请求失效。
   * persist 必须在发布时同步验版并登记新版本，不能在 await 后认领当时的任意新档。
   */
  isCurrentSave: (expected: SaveData) => boolean;
}
export interface HostDeps {
  /** 旧布尔入口接收回合制原话时也必须明确指定模式和裁判。需要完整回执时直接调 submitJudgedTurn。 */
  turnJudge?: JudgeBinding & { mode: CombatInput['mode'] };
  persist: (save: SaveData) => Promise<void>;
  askIntent?: (request: ModelRequest) => Promise<string>;
  /** signal：场面描写超出 combat.narrationBudget 时掐断请求。 */
  askNarrative?: (request: ModelRequest, signal?: AbortSignal) => Promise<string>;
  aborted?: () => boolean;
  /** 开战前存一份战外档（combat.preBattleSave）；普通备份失败只记日志，工作槽迁移失败中止开战。 */
  beforeCombat?: (save: SaveData) => Promise<void>;
}

async function prepareBattleSlot(save: SaveData, beforeCombat: NonNullable<HostDeps['beforeCombat']>, contractId: string) {
  try { await beforeCombat(save); }
  catch (error) {
    if (error instanceof WorkingSlotError) throw error;
    logError('LCQ-SAV-021', error, { detail: { contractId } });
  }
}

/**
 * 合同升了兼容版本（旧档读进来接着打）：战斗状态原样留着——拍数、骰位、轨道、状态、开打时记下的打法 playMode 都不动；
 * 玩家还没确认的一手（pending）和收场选项（choice）也留着，只把这一手的预览按新合同重出、把收场选项确认卡上的字样和去向按新合同同一个选项重填。
 * 返回 true＝这次对齐过：调用方本次不结算，等玩家看过新预览再确认一次。
 * 技术兜底：留下的一手在新合同里出不了预览、或那个收场选项新合同里已经没有，才清掉请玩家重输。
 */
function alignContract(save: SaveData, a: ActiveScene, c: Contract): boolean {
  if (a.state.contractVersion === c.meta.version) return false;
  if (!c.meta.compatibleStateVersions?.includes(a.state.contractVersion)) throw new Error('场面合同版本不兼容，请保留存档并报告');
  a.state.contractVersion = c.meta.version;
  const p = a.pending;
  if (p) { try { p.preview = previewAction(c, a.state, p.plan, actionContext(save, c, p.text, p.plan.goal)); } catch { /* lcq-allow: 这一手在新合同里出不了预览，清掉并用下面的 notice 请玩家重输 */ a.pending = null; } }
  if (a.choice) { const row = playerChoicesOf(c).find(row => row.id === a.choice!.choiceId); a.choice = row ? choiceCard(c, a, row) : null; }
  a.notice = a.pending || a.choice ? '本场合同已更新，请核对后再确认一次。' : '本场合同已更新，请重新输入打法并确认预览。';
  return true;
}
/** 收场选项确认卡。卡上的去向按收场时实际会落的结局算（合同统一战败结局、战败策略都算进去），和确认后写进历史的是同一个。 */
function choiceCard(c: Contract, a: ActiveScene, row: { id: string; label: string; confirmText: string; endingId: string }): PendingChoice {
  const outcome = { kind: 'lose', endingId: loseEndingId(c, row.endingId) };
  applyCombatDefeatPolicy(c, outcome, a.eventId, a.actionId);
  return { choiceId: row.id, label: row.label, confirmText: row.confirmText, endingId: outcome.endingId };
}
function checkAbort(deps: HostDeps): void { if (deps.aborted?.()) throw new Error('scene_host_aborted'); }
function history(save: SaveData): any[] { return ((save as any).系统.历史 ||= {}).叙事 ||= []; }
/** 通用战败结局（作者没写败局分支的战斗拍打输也落这里，用户 2026-11-02 拍板⑤）。 */
const FAIL_COMBAT_ENDING='lcq.ending.fail.combat';
/** 剧情战斗拍作者没写败局分支（合同 defeat.outcome 缺省：既不是 ending 也不是 continue）却打输了。随机战不算剧情拍。 */
export function missingLoseBranch(c:Contract,outcome:{kind:string;endingId?:string}):boolean{
  return !isRandomContract(c) && outcome.kind==='lose' && !outcome.endingId && !c.defeat?.outcome && !c.closing?.lose && !c.meta.hook.completionSceneByOutcome?.lose;
}
/** 秦 Q-20/Q-21 的已定死亡策略不启用待裁定剧情；国家线收束档规则保持原样。 */
export function applyCombatDefeatPolicy(c:Contract,outcome:{kind:string;endingId?:string},eventId:string,actionId:string):void {
  const missing=missingLoseBranch(c,outcome);
  if(missing)logEvent({code:'LCQ-SAV-055',echo:false,detail:{contractId:c.meta.id,eventId,actionId}});
  if(outcome.kind==='lose' && (missing || GAME_NUMBERS.combat.sceneClose.fatalEventIds.includes(eventId)))outcome.endingId=FAIL_COMBAT_ENDING;
}
function appendHistory(save: SaveData, text: string, playerText = '', image?: string | null): number {
  acknowledgeStageEntryPresentation(save,runtimeOf(save)?.modId);
  const rows = history(save); rows.push({ type: 'gm', role: 'assistant', content: text, time: '', userIntent: playerText, actionOptions: [], ...(image ? { image } : {}) }); return rows.length - 1;
}
export type JudgeDeps = HostDeps & JudgeBinding;
export type OpenReceipt = JudgeFailure | { ok: true; opened: boolean; verdict: EscalationVerdict };

// 沿用确认卡的对象身份防重放。同档不同原话不能共用裁决，后发请求使前一份失效。
// 宿主可整档替换或返回副本，故还须独立核对当前存档版本。
const latestJudges = new WeakMap<SaveData, symbol>();
function beginJudge(source: SaveData, deps: JudgeDeps) {
  if (!deps.isCurrentSave?.(source)) return;
  const token = Symbol();
  latestJudges.set(source, token);
  return (expected = source) => latestJudges.get(source) === token && deps.isCurrentSave(expected);
}

/** 非战斗态独立入口。opened 为真时，调用方不再结算原自由行动票（主面板接线属 PR3b）。 */
export async function openProvokedScene(source: SaveData, input: CombatInput, deps: JudgeDeps): Promise<OpenReceipt> {
  input = { ...input };
  const initial = cloneSave(source);
  if (activeScene(initial)) return { ok: false, code: 'scene_changed', input };
  const current = beginJudge(source, deps);
  if (!current) return { ok: false, code: 'scene_changed', input };
  const request = escalationRequest(initial, input);
  const sameScene = (save: SaveData) => !activeScene(save) && runtimeOf(save).worldTurn === runtimeOf(initial).worldTurn &&
    JSON.stringify(escalationRequest(save, input)) === JSON.stringify(request);
  const answer = await askJudge(request, deps.judge, validateEscalation);
  checkAbort(deps);
  if (!current()) return { ok: false, code: 'scene_changed', input };
  if (!answer.ok) return answer;
  let save = cloneSave(source);
  if (!sameScene(save)) return { ok: false, code: 'scene_changed', input };
  const { verdict, contract: c } = answer.value;
  if (!c) return { ok: true, opened: false, verdict };
  if (deps.beforeCombat && GAME_NUMBERS.combat.preBattleSave.enabled) {
    await prepareBattleSlot(source, deps.beforeCombat, c.meta.id);
    checkAbort(deps);
    if (!current()) return { ok: false, code: 'scene_changed', input };
    save = cloneSave(source);
    if (!sameScene(save)) return { ok: false, code: 'scene_changed', input };
  }
  const ext = readExt(save);
  const { state } = beginScene(c, { loadout: moveLoadoutOf(save) });
  snapshotLevels(save, c, state, { preservePresence: true });
  restoreSceneInjuries(save, c, state);
  ext.active = newActive({
    contractId: c.meta.id, eventId: '', actionId: c.meta.hook.actionId!, origin: 'player_initiated',
    playerLine: input.text, provoked: { ...verdict, input }, state,
    narrativeIndex: appendHistory(save, [verdict.context, `战斗情境：${verdict.winCondition}`, c.objective.text].filter(Boolean).join('\n'), input.text),
  });
  writeExt(save, ext);
  await deps.persist(save);
  return { ok: true, opened: true, verdict };
}

// 【已定案】代价由模型选。刷新归属由 applyStatus 处理，宿主只绑定稀有增益的回合时钟。
function bindCostSource(save: SaveData, c: Contract, current: ActiveScene, statusId?: string): void {
  if (!statusId) return;
  const pc = playerParty(c)!.id;
  const row = current.state.statuses[pc].find(item => item.id === statusId);
  if (!row) return;
  const source = bindRareBuffSource(save, statusId);
  if (source !== undefined) row.originScene = source;
}

// 先挂回本拍的场面，确保到期处理摘掉的正是将要持久化、收束的那份状态。
function checkpointTurn(save: SaveData, ext: ReturnType<typeof readExt>, consumeBeat: boolean): void {
  writeExt(save, ext);
  if (!consumeBeat) return;
  runtimeOf(save).worldTurn++;
  expireRareEncounters(save);
}

/** 回合制自由输入直接交裁判。当前已有待确认单时由调用方先确认或撤回，避免覆盖读档续打的单子。 */
export async function submitJudgedTurn(source: SaveData, input: CombatInput, deps: JudgeDeps):
  Promise<JudgeFailure | { ok: true; receipt: TurnReceipt }> {
  input = { ...input };
  const initial = cloneSave(source);
  expireRareEncounters(initial);
  const prior = activeScene(initial);
  const c = prior && sceneContractById(prior.contractId);
  if (!prior || !c || prior.phase !== 'fighting' || prior.state.status !== 'engaged' || prior.state.playMode !== 'turn_menu' || prior.pending || prior.choice)
    return { ok: false, code: 'scene_changed', input };
  const current = beginJudge(source, deps);
  if (!current) return { ok: false, code: 'scene_changed', input };
  const answer = await askJudge(turnRequest(c, prior, input), deps.judge, validateTurn);
  checkAbort(deps);
  if (!current()) return { ok: false, code: 'scene_changed', input };
  if (!answer.ok) return answer;
  const save = cloneSave(source);
  expireRareEncounters(save);
  const ext = readExt(save), a = ext.active;
  if (!a || runtimeOf(save).worldTurn !== runtimeOf(initial).worldTurn || JSON.stringify(a) !== JSON.stringify(prior))
    return { ok: false, code: 'scene_changed', input };
  alignContract(save, a, c);
  // 因子只从存档与合同取，原话不传给旧识别、因子选取、固定回复或日志分类器。
  const receipt = settleFreeTurn(c, a.state, sceneContext(save, c), input, answer.value);
  bindCostSource(save, c, a, receipt.effect.cost.status);
  syncSceneStatuses(save, c, a.state);
  if (settleDownedAfterHostSync(c, a.state)) receipt.outcome = a.state.outcome;
  if (receipt.verdict.consumeBeat) checkBeatLimit(c, a.state);
  a.last = null;
  a.notice = '';
  const text = [receipt.effect.text, receipt.effect.cost.text].filter(Boolean).join('\n');
  // actionGate 也以叙事条数计回合。免拍回应保存在 freeTurns，直接由回执展示。
  if (receipt.verdict.consumeBeat) a.narrativeIndex = appendHistory(save, text, input.text);
  checkpointTurn(save, ext, receipt.verdict.consumeBeat);
  await deps.persist(save);
  checkAbort(deps);
  if (!current(save)) return { ok: false, code: 'scene_changed', input };
  if (a.state.outcome) await closeHost(save, ext, c, deps);
  return { ok: true, receipt };
}

export function sceneCandidate(save: SaveData, selected?: { eventId?: string; actionId?: string }): { contract: Contract; selection: ScenarioEventActionSelection } | undefined {
  if (!sceneModuleEnabled()) return undefined;
  const actions = getCurrentStoryEventActions(save);
  const selection = actions.find(action => {
    const c = sceneContractForEvent(action.eventId,runtimeOf(save)?.flags);
    // 同一场战斗的归队选项必须精确匹配，不能让无选择的输入默认选第一项。
    if (originalPartyActionId(action.actionId) !== action.actionId && selected?.actionId !== action.actionId) return false;
    return c && sceneContractSupportsAction(c,action.actionId) && (!selected?.eventId || selected.eventId === action.eventId);
  });
  const contract = selection && sceneContractForEvent(selection.eventId,runtimeOf(save)?.flags);
  if (contract && selection) return { contract, selection };
  return randomSceneCandidate(save, selected);
}
/** 剧情必经战优先；没有剧情候选时，接第1张单的待开战随机遇敌（不挂剧情事件，eventId 用 encounter:<遇敌 id>）。 */
const RANDOM_EVENT_PREFIX = 'encounter:';
function randomSceneCandidate(save: SaveData, selected?: { eventId?: string; actionId?: string }): { contract: Contract; selection: ScenarioEventActionSelection } | undefined {
  const p = pendingRandomBattle(save);
  const eventId = p && RANDOM_EVENT_PREFIX + p.id;
  if (!p || !eventId || (selected?.eventId && selected.eventId !== eventId)) return undefined;
  const contract = instantiateRandomContract(randomContractId(p));
  // 实例化失败（LCQ-SAV-034 已记）：作废这次遇敌，免得卡在 battle 阶段。
  if (!contract) { settleRandomEncounterClose(save, { id: p.id, outcome: 'void' }); return undefined; }
  return { contract, selection: { source: 'event_engine', eventId, actionId: 'random_encounter', label: '迎敌', actionText: '迎敌', playerLine: '', timeCost: 1, contractHash: contract.meta.id, expectedOutcome: 'success', outcomeText: '', interaction: { verb: 'attack' } } };
}
export function hostNeeded(save: SaveData, selected?: { eventId?: string; actionId?: string }): boolean {
  return Boolean(activeScene(save) || sceneCandidate(save, selected));
}
/** Player-facing brief excludes model instructions, identifiers and implementation verbs. */
export function sceneBrief(save: SaveData): string {
  const a=activeScene(save), c=a && sceneContractById(a.contractId);
  if(!a || !c)return '';
  const lines=[c.objective.phases?.find(phase => evalExpr(phase.when,c,a.state))?.text || c.objective.text];
  for(const party of c.parties.filter(p=>a.state.present[p.id]!==false && !p.absent || a.state.present[p.id]===true)) {
    if(a.state.departed.includes(party.id))continue;
    const tracks=(party.tracks||[]).map(track=>{
      const id=track.track || track.id || '';
      return track.scale?.[a.state.tracks[party.id]?.[id] || 0] || '';
    }).filter(Boolean);
    lines.push(`${partyName(c,runtimeOf(save),party.id)}${tracks.length ? '：'+tracks.join('、') : ''}`);
  }
  for(const [party,statuses] of Object.entries(a.state.statuses)){if(statuses.length)lines.push(partyName(c,runtimeOf(save),party)+'：'+statuses.map(status=>c.statuses?.find(def=>def.id===status.id)?.label || '状态变化').join('、'));}
  const tags=a.state.tags.map(tag=>tag.label);
  if(tags.length)lines.push('当前局势：'+tags.join('、'));
  const elements=(c.elements||[]).filter(element=>(!element.availability?.fromBeat || a.state.beat>=element.availability.fromBeat) && (!element.availability?.untilBeat || a.state.beat<=element.availability.untilBeat));
  if(elements.length)lines.push('可用：'+elements.map(element=>element.label).join('、'));
  const beat=c.beats?.[Math.min(a.state.beat-1,c.beats.length-1)];
  if(beat?.prompt)lines.push(renderRefs(beat.prompt,runtimeOf(save)));
  return lines.join('\n');
}

function logInput(a: ActiveScene, c: Contract, text: string, model: { used: boolean; class?: 'chat'|'action'|'unclear' }, decision?: 'intercept'|'redirectAction'|'clarify'|'passThrough', judgement?: {rollIndex:number;tier:string}): void {
  const {policy,winningLayer}=resolveInputPolicy([c.meta.hook.inputPolicy as any, a.trial ? {mode:'interceptAll'} : undefined],a.inputLog.fallbackActive);
  const rule=classifyByRules(c,text); const routed=route(policy,'engaged',rule,model);
  a.inputLog=appendInput(a.inputLog,{contractId:c.meta.id,beat:a.state.beat,phase:'engaged',text,rule,model,decision:decision||routed.decision,reason:routed.reason,policy:{mode:policy.mode,fallbackActive:a.inputLog.fallbackActive,layer:winningLayer},disagreement:routed.disagreement,suspect:false,judgement},policy);
}
/** 「停止抵抗」「卖破绽」把主角的防守直接算成最低：说话、点选、确认三处共用这一份。 */
function actionContext(save: SaveData, c: Contract, text: string, goal: string): ReturnType<typeof sceneContext> {
  const context=sceneContext(save,c,text);
  if(goal==='yield_guard'||goal==='expose_self'){context.playerDefense=-100;context.playerDefenseParts=[{key:'yield',value:-100}];}
  return context;
}
/** 战报、回看、日志里记的「玩家这一手」：点选的写「玩家选择：某某」，不当原话。 */
const saidOf=(p:PendingAction):string=>p.by==='menu'?`玩家选择：${p.label}`:p.text;
/** 出手 → 预览：说话和点选两条路共用，只差这一手是怎么来的（模型/规则从话里认，还是单子上写着）。结算两条路都走 confirmSceneAction。 */
function stagePending(a: ActiveScene, c: Contract, context: ReturnType<typeof sceneContext>, action: Omit<PendingAction,'preview'|'cursor'>): void {
  a.choice=null;a.pending={...action,preview:previewAction(c,a.state,action.plan,context),cursor:a.state.cursors.action};a.notice='请确认预览后掷骰。';
}
/** Single input gate. It returns true even for clarification; never leaks an unresolved scene to the story engine. */
export async function submitSceneInput(source: SaveData, text: string, deps: HostDeps, selected?: {eventId?:string;actionId?:string}): Promise<boolean> {
  const save=cloneSave(source), ext=cloneSave(readExt(save)); let a=ext.active;
  if (a?.state.playMode === 'turn_menu' && a.state.status === 'engaged') {
    // 不让缺失适配器或坏回包的原话掉回旧识别，也不返回 false 让外层拿同一句推进剧情。
    if (!deps.turnJudge) throw Object.assign(new Error('scene_judge_required'), { text });
    const { mode, judge, isCurrentSave } = deps.turnJudge;
    const result = await submitJudgedTurn(source, { mode, text }, { ...deps, judge, isCurrentSave });
    if (!result.ok) throw Object.assign(new Error(result.code), result);
    return true;
  }
  expireRareEncounters(save);
  if (!a) {
    const candidate=sceneCandidate(save,selected); if(!candidate)return false;
    const {contract:c,selection}=candidate;
    const rule=classifyByRules(c,text);
    ext.stall[c.meta.id]=(ext.stall[c.meta.id]||0)+1;
    // Observe/chat cannot complete the old objective. The counter is persisted, and the contract owns the ambush threshold.
    if(negotiationUnsupported(c,text) && ext.stall[c.meta.id] < (c.meta.hook.ambushAfterStall||Infinity)) {
      writeExt(save,ext);appendHistory(save,NO_NEGOTIATION_NOTICE,text);await deps.persist(save);return true;
    }
    if(rule.class==='chat' && !wantsInterrogation(c,text) && ext.stall[c.meta.id] < (c.meta.hook.ambushAfterStall||Infinity)) {
      writeExt(save,ext);appendHistory(save,'眼前的交锋尚未解决，请说出你准备采取的行动。',text);await deps.persist(save);return true;
    }
    if (deps.beforeCombat && GAME_NUMBERS.combat.preBattleSave.enabled) {
      await prepareBattleSlot(source, deps.beforeCombat, c.meta.id);
      checkAbort(deps);
    }
    const opened=beginScene(c, c.meta.playMode === 'turn_menu' ? { loadout: moveLoadoutOf(save) } : {});
    snapshotLevels(save,c,opened.state);
    restoreSceneInjuries(save,c,opened.state);
    a=newActive({contractId:c.meta.id,eventId:selection.eventId,actionId:selection.actionId,playerLine:selection.playerLine||selection.actionText,state:opened.state,narrativeIndex:appendHistory(save,renderRefs((!Array.isArray(c.narration?.fixedTexts) ? c.narration?.fixedTexts?.engage : undefined) || c.objective.text,runtimeOf(save))),});
    ext.active=a;writeExt(save,ext);await deps.persist(save);checkAbort(deps);
    // 点招场面进场后等待玩家选招，开战动作不再当作首拍指令。
    if (a.state.turn) return true;
  }
  const c=sceneContractById(a.contractId);if(!c)throw new Error('场面合同缺失，未回退旧路径');
  alignContract(save,a,c);
  if(c.levelContext)snapshotLevels(save,c,a.state);
  if(a.state.status==='decided'){await closeHost(save,ext,c,deps);return true;}
  const choice=matchPlayerChoice(c,text);
  if(choice){logInput(a,c,text,{used:false},'intercept');a.choice=choiceCard(c,a,choice);a.pending=null;writeExt(save,ext);await deps.persist(save);return true;}
  if(negotiationUnsupported(c,text)&&!wantsInterrogation(c,text)){a.pending=null;a.notice=NO_NEGOTIATION_NOTICE;logInput(a,c,text,{used:false},'clarify');writeExt(save,ext);await deps.persist(save);return true;}
  let modelClass: 'chat'|'action'|'unclear'|undefined;
  const ask=deps.askIntent ? async(req:ModelRequest)=>{const raw=await deps.askIntent!({...req,system:req.system+'\n另加 inputClass 字段：chat/action/unclear。闲聊必须没有任何行动。'});const obj=parseRecognition(raw);modelClass=['chat','action','unclear'].includes(String(obj?.inputClass))?obj!.inputClass as any:undefined;return raw;} : undefined;
  const recognitionKey = JSON.stringify([c.meta.version,text,a.state.beat,a.state.cursors,a.state.tracks,a.state.statuses,a.state.tags,a.state.departed,a.state.leverUses]);
  // Only reusable model action receipts enter the cache. Transport/rule fallback
  // and unresolved replies must remain retryable, including old persisted entries.
  const cached = a.recognitionCache?.find(entry => entry.key === recognitionKey
    && entry.recognized.by === 'model' && entry.recognized.plan && entry.modelClass === 'action');
  let recognized = cached ? structuredClone(cached.recognized) : await recognizeAction(c,a.state,text,runtimeOf(save),ask);
  if(cached)modelClass=cached.modelClass;
  else if (recognized.by === 'model' && recognized.plan && modelClass === 'action') {
    a.recognitionCache=[...(a.recognitionCache || []).filter(entry => entry.key !== recognitionKey).slice(-7),{key:recognitionKey,recognized:structuredClone(recognized),modelClass}];
  }
  checkAbort(deps);
  const interrogating=wantsInterrogation(c,text);
  if(interrogating) {
    if(c.interrogation?.requires && !evalExpr(c.interrogation.requires,c,a.state)) {
      a.pending=null;a.notice='尚未制住可供审问的活口。';writeExt(save,ext);await deps.persist(save);return true;
    }
    const goal=c.interrogation!.goalIds[0],checked=validateProposal(c,a.state,{goal,claim:{magnitude:1,scope:'single',targets:[]}},text);
    recognized={plan:checked.plan,dropped:checked.dropped,by:'rules'};
  }
  const {policy}=resolveInputPolicy([c.meta.hook.inputPolicy as any, a.trial ? {mode:'interceptAll'} : undefined],a.inputLog.fallbackActive);
  const routed=route(policy,'engaged',interrogating ? {class:'action',evidence:['审问合同动作']} : classifyByRules(c,text),interrogating ? {used:false} : {used:!!modelClass,class:modelClass});
  if(routed.decision==='passThrough') {
    // Chat has a dedicated no-commands path. Neither story progression nor object registration can run here.
    let reply='你们简短交换了几句话，交锋的局面没有改变。',byModel=false;
    try { if(deps.askNarrative){reply=await deps.askNarrative({system:'只回答场内闲聊，第二人称。不得改变局势、人物状态、位置或物品，不替玩家采取行动，只输出正文。'+(c.interrogation ? '不生成供词、来历或幕后情报；这些请求只能进入代码审问合同。' : ''),user:sceneBrief(save)+'\n玩家：'+text});byModel=true;} } catch { /* conversational fallback */ }
    checkAbort(deps);
    if(new RegExp(`战斗结束|战斗胜利|敌人(?:${statusNamePattern('incapacitated')})|获得|收入背包|已经逃离|<[^>]+>`).test(reply)){reply='对方没有回应，眼前的交锋仍未解决。';logInput(a,c,text,{used:!!modelClass,class:modelClass},'clarify');}
    else {logInput(a,c,text,{used:!!modelClass,class:modelClass},'passThrough');if(byModel)noteSceneNarrative('scene_chat',reply,c,a.state.beat,a.eventId,runtimeOf(save));}
    appendHistory(save,reply,text);a.notice='';writeExt(save,ext);await deps.persist(save);return true;
  }
  if(!recognized.plan||routed.decision==='clarify') {a.pending=null;a.notice='请用陈述句说明本拍目标和打法；可用要素见场面简报。';logInput(a,c,text,{used:!!modelClass,class:modelClass},'clarify');}
  else {stagePending(a,c,actionContext(save,c,text,recognized.plan.goal),{plan:recognized.plan,text,by:recognized.by,dropped:recognized.dropped});logInput(a,c,text,{used:!!modelClass,class:modelClass},'redirectAction');}
  writeExt(save,ext);await deps.persist(save);return true;
}
/** 读档后或战中换装后取菜单。预览和提交按同一个锁定开关取招，不写档。 */
export function sceneTurnMenu(source: SaveData): TurnMenuView | undefined {
  const save = cloneSave(source), a = activeScene(save);
  if (a?.phase !== 'fighting' || a.state.playMode !== 'turn_menu') return undefined;
  const c = sceneContractById(a.contractId);
  if (!c) return undefined;
  openSceneMoves(save,c,a.state);
  syncSceneMoves(save,c,a.state);
  return turnMenuView(c,a.state,sceneContext(save,c));
}

export type MoveReceipt = { ok: true } | { ok: false; code: MoveRejectCode; message: string };
/**
 * 「直接交一手」：收一张填好的单子（出手，或收场选项），不经识别层。只在已经开打的场面里收。
 * 合规矩就出预览（和说完一句话之后一样，确认仍走 confirmSceneAction／confirmSceneChoice）；
 * 不合规矩整张拒收：不存档、不掷骰、不算拍，只回代号和给玩家看的话（内容包 texts 的 scene.move.reject.<代号>，没有就不显示），并记 LCQ-SAV-066。
 * 不接原著锁（锁只认原话，留在说话那条路）。mode_mismatch 现在没有地方回：dialogue_dice、turn_menu 两种打法都收这种单子。
 */
export async function submitSceneMove(source: SaveData, slip: MoveSlip | ChoiceSlip, deps: HostDeps): Promise<MoveReceipt> {
  const save=cloneSave(source); expireRareEncounters(save); const ext=cloneSave(readExt(save)),a=ext.active;
  const reject=(code:MoveRejectCode):MoveReceipt=>{logEvent({code:'LCQ-SAV-066',echo:false,detail:{reason:code,contractId:a?.contractId??null,beat:a?.state.beat??null,goal:(slip as MoveSlip)?.goal??null,choiceId:(slip as ChoiceSlip)?.choiceId??null}});return {ok:false,code,message:receiptText(`scene.move.reject.${code}`)};};
  if(!a||a.phase!=='fighting'||a.state.status!=='engaged')return reject('no_active_battle');
  const c=sceneContractById(a.contractId);if(!c)throw new Error('场面合同缺失，未回退旧路径');
  const aligned = alignContract(save,a,c);
  if(c.levelContext)snapshotLevels(save,c,a.state);
  if(!slip||typeof slip!=='object'||slip.formatVersion!==1)return reject('bad_format');
  // 四招默认开战后锁定；开关关掉时才按存档现在的装备栏重装（换了招，留着的旧预览作废）。
  openSceneMoves(save,c,a.state); // 技术兜底：回合制的场面状态里还没有四招（开战时没装上）就在这里补装，已装过的不动
  if(syncSceneMoves(save,c,a.state))a.pending=null;
  if('choiceId' in slip) {
    const choice=playerChoicesOf(c).find(row=>row.id===slip.choiceId);
    if(!choice)return reject('bad_choice');
    logInput(a,c,`玩家选择：${choice.label}`,{used:false},'intercept');
    a.choice=choiceCard(c,a,choice);a.pending=null;writeExt(save,ext);await deps.persist(save);return {ok:true};
  }
  const context=actionContext(save,c,'',String(slip.goal));
  const checked=validateMove(c,a.state,slip,context);
  if('code' in checked)return reject(checked.code);
  if(slip.itemId!==undefined&&(checked.plan.goal!==(GAME_NUMBERS.combat as any).heal?.goalId||!healItemById(save,slip.itemId)))return reject('bad_item');
  const selected = a.state.turn?.moves.find(move => move.id === slip.move);
  const samePending = selected && a.pending?.plan.move === selected.id && a.pending.cursor === a.state.cursors.action
    && a.pending.itemId === slip.itemId && JSON.stringify(a.pending.plan) === JSON.stringify(checked.plan);
  if (samePending) {
    // 升版时仍需写回重算的预览和确认提示，不重复记入操作日志。
    if (!aligned) return {ok:true};
  } else {
    const label=selected?.label||slip.label||[goalOf(c,checked.plan.goal)!.label,checked.plan.targets.map(id=>partyName(c,runtimeOf(save),id)).join('、')].filter(Boolean).join(' → ');
    stagePending(a,c,context,{plan:checked.plan,text:'',by:'menu',label,itemId:slip.itemId,dropped:[]});
    logInput(a,c,saidOf(a.pending!),{used:false},'redirectAction');
  }
  writeExt(save,ext);await deps.persist(save);return {ok:true};
}
export async function confirmSceneAction(source: SaveData,deps:HostDeps): Promise<void> {
  // 同一个确认卡对象被连点时共用一次结算。读档得到独立对象，仍可按原种子复现。
  const pending: PendingAction | undefined = source.系统?.扩展?.[SCENE_HOST_KEY]?.active?.pending;
  if (!pending?.plan.move) return settleSceneAction(source, deps);
  const existing = confirmations.get(pending);
  if (existing) return existing;
  // 首次持久化前失败可重试。骰位已经写入后，即使后续叙事中断也不能再用旧卡结算。
  let persisted = false;
  const task = Promise.resolve().then(() => {
    if (source.系统?.扩展?.[SCENE_HOST_KEY]?.active?.pending !== pending) throw new Error('stale_scene_preview');
    return settleSceneAction(source, {
      ...deps, persist: async save => { await deps.persist(save); persisted = true; },
    });
  });
  confirmations.set(pending, task);
  try { await task; }
  catch (error) {
    // lcq-allow: 这里只在首次持久化前失败时解除防重放限制，错误原样抛给调用方。
    if (!persisted) confirmations.delete(pending);
    throw error;
  }
}
const confirmations = new WeakMap<PendingAction, Promise<void>>();

async function settleSceneAction(source: SaveData, deps: HostDeps): Promise<void> {
  const save=cloneSave(source); expireRareEncounters(save);
  const ext=cloneSave(readExt(save)),a=ext.active; if(!a||!a.pending||a.phase!=='fighting')throw new Error('没有待确认的场面行动');
  const c=sceneContractById(a.contractId)!;
  if(alignContract(save,a,c)){writeExt(save,ext);await deps.persist(save);return;}
  const p=a.pending!;if(p.cursor!==a.state.cursors.action)throw new Error('stale_scene_preview');
  if (p.plan.move && syncSceneMoves(save,c,a.state)) {
    a.pending=null;
    writeExt(save,ext);
    await deps.persist(save);
    return;
  }
  const context=actionContext(save,c,p.text,p.plan.goal),said=saidOf(p);
  const confirmed=confirmAction(c,a.state,p.plan,context);a.state=confirmed.state;a.pending=null;
  // 战中疗伤：用掉这一拍（敌方照常出手），回血与药品消耗由 host 落账。
  if(confirmed.result.goal===(GAME_NUMBERS.combat as any).heal?.goalId){const pc=c.parties.find(x=>x.player)?.id;if(pc)(confirmed.result as any).healReceipt=applyCombatHeal(save,a.state,pc,p.text,p.itemId);}
  // 回合制点招：这一招按档位要扣的真气落账。
  applyQiCost(save,a.state);
  // 拍数门禁：combat.beatLimit.max 默认 0＝不限；设了正整数时超过仍未分胜负就记 LCQ-SAV-020（只记录，不改判）。
  checkBeatLimit(c,a.state);
  if(c.levelContext)snapshotLevels(save,c,a.state);
  const lines=renderResultLines(c,confirmed.result).map(line=>renderRefs(line,runtimeOf(save)));
  a.last={playerText:said,result:confirmed.result,lines,text:''};a.narrativeIndex=appendHistory(save,lines.join('\n'),said);
  const entry=a.inputLog.entries.at(-1);
  if(entry && entry.text===said){entry.judgement={rollIndex:confirmed.result.index,tier:confirmed.result.tier};a.inputLog.counters.judgements++;}
  else logInput(a,c,said,{used:p.by==='model',class:'action'},'redirectAction',{rollIndex:confirmed.result.index,tier:confirmed.result.tier});
  if(c.interrogation?.goalIds.includes(confirmed.result.goal)) {
    const runtime=runtimeOf(save),ledger=runtime.sceneLedger ||= {receipts:[],actors:{},injuries:{},names:{},worldFacts:[]};
    const receiptId=`${c.meta.id}:${confirmed.result.index}`;
    const receipts=ledger.interrogationReceipts ||= [];
    if(!receipts.some((r:any)=>r.id===receiptId))receipts.push({id:receiptId,contractId:c.meta.id,chapter:interrogationChapter(c,runtime),success:['success','great_success'].includes(confirmed.result.tier),facts:interrogationMaterial(c,a.state,confirmed.result.goal,runtime,['success','great_success'].includes(confirmed.result.tier))});
  }
  syncSceneStatuses(save,c,a.state);
  // 6ccb 真机 P0：气血本拍落账打到保底即当拍判负（结果行补一句，叙事与收场同拍）。
  if(settleDownedAfterHostSync(c,a.state)){confirmed.result.outcome=a.state.outcome;a.last.lines.push(combatLoseHeadline());}
  // 场面每拍也推进 worldTurn：限时增益（白尾豹「山神庇佑」）按同一回合数到期，不等战后下一个故事回合（05e63d31 真机：战中 14–19 拍仍生效）。
  checkpointTurn(save, ext, true);
  await deps.persist(save);checkAbort(deps); // Dice checkpoint BEFORE any model request.
  const narration=await narrateBeat(c,a.state,confirmed.result,p.text,runtimeOf(save),deps.askNarrative,p.by==='menu'?p.label:undefined);checkAbort(deps);
  a.last.text=narration.text;history(save)[a.narrativeIndex].content=[narration.text,...lines].join('\n\n');
  if(a.state.status==='decided') await closeHost(save,ext,c,deps); else {a.notice='';writeExt(save,ext);await deps.persist(save);}
}
/** 收场正文末尾的敌方终局行（赢了且轨道 preserveOnWin 的不列）。 */
function terminalLines(save:SaveData,c:Contract,writeBack:ReturnType<typeof closeScene>['writeBack']):string[] {
  // 落败已结束战斗；敌方未耗尽的抵抗轨道不是仍在交战的终局事实。
  if (writeBack.outcome.kind === 'lose') return [];
  return writeBack.finalStates.filter(row=>c.parties.find(p=>p.id===row.party)?.side==='opposed'&&!(writeBack.outcome.kind==='win'&&trackInfo(c,row.party,row.track)?.ending?.preserveOnWin===true)).map(row=>`${partyName(c,runtimeOf(save),row.party)}：${row.label}`);
}
async function closeHost(save:SaveData,ext:ReturnType<typeof readExt>,c:Contract,deps:HostDeps):Promise<void> {
  const a=ext.active!;const closed=closeScene(c,a.state,sceneContext(save,c));
  if(closed.writeBack.violations.redLines.length || closed.writeBack.violations.afterState.length)throw new Error('场面红线校验未过，未推进剧情');
  if (c.meta.id.startsWith(PROVOKED_PREFIX)) {
    closeProvoked(save, ext, c, closed, terminalLines(save, c, closed.writeBack), text => appendHistory(save, text));
    await deps.persist(save);
    return;
  }
  // 作者没写败局分支的战斗拍打输＝游戏结束，日志标明这一拍缺败局分支（用户 2026-11-02 拍板⑤）。
  applyCombatDefeatPolicy(c,closed.writeBack.outcome,a.eventId,a.actionId);
  a.state=closed.state;a.phase='closing';a.closing={text:renderRefs(closed.writeBack.closingText||closed.writeBack.memoryNote,runtimeOf(save)),outcome:closed.writeBack.outcome.kind,reason:closed.writeBack.outcome.reason};
  const hpFrom=Number((save as any).角色?.属性?.气血?.当前);
  const written=applyWriteBack(save,c,a.state,closed.writeBack);writeExt(save,ext);
  // 战斗结果统一结构与写回（设计稿 2.4）：判负首行、短期记忆、伤势、combat.writeback 日志都走 writeCombatResult，与自由行动交手同一函数。
  const kind=closed.writeBack.outcome.kind;
  const result=combatResult({source:'scene',outcome:kind,hpFrom,hpTo:Number((save as any).角色?.属性?.气血?.当前),downed:kind==='lose',injuries:written.injuries,memoryLine:'',sourceId:c.meta.id});
  const close=(lines:string[]):void=>{const body=withCombatHeadline(result,lines).join('\n');appendHistory(save,body);writeCombatResult(save,{...result,memoryLine:body});};
  if(closed.writeBack.outcome.endingId) {
    const id=closed.writeBack.outcome.endingId;
    runtimeOf(save).gameOver={endingId:id,title:id==='lcq.ending.fail.combat' ? combatLossTitle(c) : BATTLE_LOSS_ENDINGS.find(ending=>ending.endingId===id)?.title || '本局结束',facts:[a.closing.text],sourceEventId:a.eventId,atTurn:runtimeOf(save).worldTurn,presentation:endingPresentation({endingId:id,sourceEventId:a.eventId})};
    const fixed=fixedEndingNarrative(runtimeOf(save).gameOver);
    const body=withCombatHeadline(result,[fixed || [endingBridge('',id),a.closing.text].join('\n\n')]).join('\n');
    appendHistory(save,body,'',endingPresentation(runtimeOf(save).gameOver).image);
    writeCombatResult(save,{...result,memoryLine:body});
  } else if (isRandomContract(c)) {
    // 随机战（总策划定）：不推进剧情事件、不写 flags／身份账；输了就地重伤继续（气血与伤势由 applyWriteBack 处理）；赢了给当地留一次战后搜尸。
    const settled=settleRandomEncounterClose(save,{id:a.eventId.slice(RANDOM_EVENT_PREFIX.length),outcome:closed.writeBack.outcome.kind==='win'?'win':'lose'});
    if(closed.writeBack.outcome.kind==='win'&&settled)grantLootSpoils(save,{locationId:settled.locKey,sourceId:a.eventId,enemyId:settled.enemyId});
    delete ext.stall[c.meta.id];
    close([a.closing.text,...written.notes,...terminalLines(save,c,closed.writeBack)]);
  } else {
    // The engine checks the persisted CLOSED state, event/action and contract version before honoring this completion.
    const receiptScene=c.meta.hook.completionSceneByOutcome?.[closed.writeBack.outcome.kind as 'win'|'lose'];
    const selection=getCurrentStoryEventActions(save).find(s=>s.eventId===a.eventId&&s.actionId===a.actionId);
    if(!selection)throw new Error('场面收束对应的剧情动作已过期');
    const settled=recordStoryEventStructuredAction(save,selection);if(!settled.attempted || (receiptScene && !settled.completed))throw new Error('场面剧情收束未成立：'+settled.reason);
    if(receiptScene)applyStepSceneLedger(save,runtimeOf(save),a.eventId,a.actionId,receiptScene as Parameters<typeof applyStepSceneLedger>[4]);
    close([a.closing.text,...written.notes,...terminalLines(save,c,closed.writeBack)]);
  }
  if (runtimeOf(save).travelLedger?.timeConsumedAtTurn !== runtimeOf(save).worldTurn) settleTime(save, `combat:${c.meta.id}:${a.state.seed}:${a.eventId}`, actionTimeConfig().minutes.moment, 'combat');
  if(c.meta.id===F02_CONTRACT_ID&&closed.writeBack.outcome.kind==='win'){const row=closed.writeBack.finalStates.find(r=>r.party==='snake_man');if(row)recordShiweimoEnding(save,row.label);}
  ext.history.push({contractId:a.contractId,eventId:a.eventId,outcome:a.closing.outcome,endingId:closed.writeBack.outcome.endingId,beats:closed.writeBack.beats,memoryNote:renderRefs(closed.writeBack.memoryNote,runtimeOf(save)),state:cloneSave(a.state),inputLog:cloneSave(a.inputLog)});
  ext.active=null;writeExt(save,ext);const advanced=advanceScenarioRuntime(save).saveData;expireRareEncounters(advanced);await deps.persist(advanced);
}
export async function confirmSceneChoice(source:SaveData,deps:HostDeps):Promise<void>{
 const save=cloneSave(source),ext=cloneSave(readExt(save)),a=ext.active;if(!a?.choice)throw new Error('没有待确认的终局选择');
 const c=sceneContractById(a.contractId)!;if(alignContract(save,a,c)){writeExt(save,ext);await deps.persist(save);return;}a.state=applyPlayerChoice(c,a.state,a.choice.choiceId);a.choice=null;writeExt(save,ext);await deps.persist(save);checkAbort(deps);await closeHost(save,ext,c,deps);
}
export async function editSceneAction(source:SaveData,deps:HostDeps):Promise<void>{const save=cloneSave(source),ext=cloneSave(readExt(save));if(ext.active){ext.active.pending=null;ext.active.choice=null;ext.active.notice='请重新输入打法。';writeExt(save,ext);await deps.persist(save);}}

/** Reload after a persisted roll resumes closure without rolling again. */
export async function finishScene(source:SaveData,deps:HostDeps):Promise<void>{const save=cloneSave(source),ext=cloneSave(readExt(save)),a=ext.active;if(!a||a.state.status!=='decided')return;const c=sceneContractById(a.contractId)!;alignContract(save,a,c);await closeHost(save,ext,c,deps);}

/** Explicit test-only dice control; no effect until the tester enables it on an active scene. */
export async function setSceneTestDice(source:SaveData,deps:HostDeps,face:1|20|null,enabled:boolean):Promise<void>{
 if(!enabled)throw Error('scene_test_controls_disabled');const save=cloneSave(source),ext=cloneSave(readExt(save));if(!ext.active||ext.active.phase!=='fighting')throw Error('no_active_scene');
 ext.active.state.forced=face===null?undefined:{action:Array.from({length:256},()=>face),defense:Array.from({length:2048},()=>face)};
 ext.active.pending=null;ext.active.notice=face===null?'已恢复随机掷骰。':`测试固定骰：${face}。请重新输入行动。`;writeExt(save,ext);await deps.persist(save);
}
