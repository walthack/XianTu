import { BEAT_JUDGE_TIMEOUT_SOURCE, inheritDiagnosticCancellation, noteDiagnosticCancellation, noteTicketDiscard } from '@/services/requestLifecycleDiagnostics';

import {entityName, entityNamePattern} from './namedEntities';
import { CONTENT_PACKS } from '../contentPacks';
import { GAME_MODEL_MODULES } from '@/services/moduleModelRuntime';
import {QUEST_LINES} from './questLines';
import { heldActions, heldPrerequisiteObjective } from './stayRejoin';
import { freeTextStatusSemanticRequest, validateFreeTextStatusProposals, type FreeTextStatusResolution } from '../sceneModule/host/freeTextStatusSemantic';
import type { ScenarioMod } from './schema';
import type { SaveData } from '@/types/game';
import {
  getCurrentStoryEventActions, getCurrentStoryExplorationActions, previewWangZheStayEnding,
  type ScenarioStageDepartureOffer,
  getTrackedStoryOpportunityActions,
  reconcileNaturalIntentMetadata,
  type ScenarioEventActionSelection,
  type ScenarioOpportunityActionSelection,
} from './runtime';
import {
  getBaihuGambleRefusalSelections,
  resolveBaihuGambleRefusalFromText,
  type BaihuGambleRefusalSelection,
} from './baihuGambleRefusal';
import {
  getWuyuanOpenWorldSelections,
  type WuyuanOpenWorldSelection,
} from './wuyuanOpenWorldSlice';
import { isScopedNaturalIntentSave } from './playtestNarrativeScope';
import { beatActionRejectIf, beatKeyTurn, intentSettleConfig, resolveBeatText, type BeatKeyPlan } from './beatProgress';
import { getStageDepartureOffer } from './stageDeparture';
import { locationName, nextStageModOf, fallbackDepartureObjective, questActionGate, questGuideEnabled } from './questLog';
import { logEvent } from '../diagnostics/log';
import { freeActionConfig } from './freeAction/config';
import { JUDGEMENT_KINDS } from '@/utils/judgementEngine';
import { impactsPromptSection, localTargetlessTickets, ticketPromptSection, validateAffinityImpacts, validateFreeActionTickets, type FreeActionTicket, type TicketFact } from './freeAction/ticket';
import { affinityJudgeEnabled, judgeTicketFact, type JudgedImpacts } from './affinityJudge';
import { freeActionOwnerOf } from './freeAction/legacyGuard';
import { notePlayerText, reportedTicketLabels } from './freeAction/playerTextDebug';

export const NATURAL_INTENT_MAX_TOKENS = GAME_MODEL_MODULES.find(m=>m.id==='intent')!.policy.maxTokens;
export const NATURAL_INTENT_TIMEOUT_MS = 10000;
export const NATURAL_INTENT_CLARIFY_DEFAULT = '这一步我还没听清你要做什么。请直接说眼前这一动，或点按钮。';
/** 「没听清」提示：任务模式（story.quest 开）不再叫玩家点按钮，改指任务日志（intentSettle.clarifyNotice）；关时原文。 */
export function naturalIntentClarify(saveData: SaveData | null | undefined): string {
  return (questGuideEnabled(saveData) && intentSettleConfig()?.clarifyNotice) || NATURAL_INTENT_CLARIFY_DEFAULT;
}

export type NaturalIntentKind =
  | 'button'
  | 'alias'
  | 'matched'
  | 'free'
  | 'unclear'
  | 'failed';

export interface NaturalIntentCandidate {
  source: string;
  actionId: string;
  eventId?: string;
  opportunityId?: string;
  identityId?: string;
  label: string;
  playerLine: string;
  contractHash: string;
  intentMatch?: unknown;
  affinityAssessment?: {characterIds:string[];loadBearing:boolean};
  /** 暂扣的合同动作（stayRejoin.heldActions）：不可执行，只供语义判定命中后停下提示先做前置拍。 */
  held?: boolean;
}

export type NaturalIntentSelection =
  | ScenarioEventActionSelection
  | BaihuGambleRefusalSelection
  | ScenarioOpportunityActionSelection
  | WuyuanOpenWorldSelection;

export interface NaturalIntentResult {
  /** Same request/snapshot validated catalog proposal; absent on legacy/fast paths. */
  freeTextStatusResolution?: FreeTextStatusResolution;
  /** 自由行动票：仅 kind==='free' 且校验通过的票；命中作者动作时不收（避免同拍双结算）。 */
  freeActionTickets?: FreeActionTicket[];
  /** 自由行动票：证据通过但目标/物品无效的“未发生”事实行（没有可结算的票时也会带）。 */
  freeActionRefusals?: string[];
  /** 自由行动票：票在校验时就确定没成事的，逐张带做的什么、对谁、用什么和原话证据（好感判定据此不给依据落在它上面的正向分）。 */
  freeActionUnexecuted?: TicketFact[];
  /** 命中作者动作、或模型报了动作风险时，体现那个动作的原话证据（已核对逐字出自原话）；那个动作掷骰没成时，好感判定据此只扣依据落在它上面的正向分。 */
  actionEvidence?: string[];
  /** 自由行动票：模型明确报了“其他”（有此动作但无结算规则）的张数；界面给持久回执。 */
  freeActionOthers?: number;
  /** 识别降级（模型超时/坏 JSON）：本回合没有任何本地结算，界面须告诉叙事“未发生”。 */
  unsettled?: boolean;
  stageDeparture?: ScenarioStageDepartureOffer;
  kind: NaturalIntentKind;
  selection?: NaturalIntentSelection;
  reason?: string;
  clarification?: string;
  /** 非阻断提示：本回合照常进行，只告诉玩家发生了什么（如识别超时已按自由行动处理）。 */
  notice?: string;
  /** 正在固定事件链上、识别失败而停下：界面需常驻显示 clarification，直到玩家改输入或重发。 */
  hold?: boolean;
  /** 任务模式拍子判定小请求结算（via intent）：模型确定度与原话证据长度（不记原话）。 */
  beatIntent?: { certainty: string; evidenceLength: number };
  /**
   * 模型报的动作风险（掷骰来源第二档，freeAction.riskFromModel）：只在没落到作者动作的自由回合带；类别已限定在配置 kinds 内，
   * 证据已复核逐字出自原话且为肯定句。skipKeywordPreflight 只跳过旧词表，不跳过它。
   */
  modelRisk?: { kind: string; source: 'intent' | 'beat_judge' };
  /**
   * 好感判定（裁判路径）：这一趟发过行动识别请求就带，不论请求成败、有没有拿到有效档位；界面据此记下本拍的裁判结果（affinityJudge.noteJudgeBeat），
   * 旧的模型 add 这一拍随之关闭。没发识别请求的快路径、试玩范围外的存档不带＝仍走旧通道。
   */
  affinityJudge?: JudgedImpacts;
  skipKeywordPreflight: boolean;
  usedModel: boolean;
}

/**
 * 行动解释模块的失败策略（模块卡 onFail=hold_on_contract，用户裁定 2026-10-01）：
 * 识别模型超时/报错/格式坏时——
 * - 候选里有合同动作（主线事件、拒赌应对、机会卡）＝正在固定事件链上：停下，保留输入，
 *   常驻提示请玩家点选项或换说法。自由叙事不能推进事件链，也不能被当作已推进
 *   （真机 fx-pact2：降级后正文写"三个月，我准了"，进度却停在第 2/2 步）。
 * - 只剩地方行动可选：按"拿不准"降级——照常演出、不结算、不回落关键词判定，并提示。
 * 取消、过期、存档已变仍按原样中止。
 */
export const NATURAL_INTENT_DEGRADED_NOTICE = '行动识别没有及时完成，本回合按自由行动处理，不结算剧情动作。';
export const NATURAL_INTENT_CONTRACT_HOLD = '这一步关系到当前剧情进度，行动没能识别，本回合没有推进。输入已保留，请点选上方选项，或换个说法再发送。';
export function onClassifierFailure(reason: string, candidates: readonly NaturalIntentCandidate[], ownedByFreeAction = false): NaturalIntentResult {
  noteTicketDiscard('intent', reason);
  if (candidates.some(candidate => candidate.source !== 'open_world_engine')) {
    return { kind: 'failed', reason, clarification: NATURAL_INTENT_CONTRACT_HOLD, hold: true, skipKeywordPreflight: true, usedModel: true };
  }
  // 识别失败（超时 / 坏 JSON）才回落旧关键词预检；原话归某个自由行动变体（legacyGuardWords）的除外，旧预检会把它判成别的。界面在没有任何判定卡时照旧告诉叙事“未发生”。
  return { kind: 'free', reason, notice: NATURAL_INTENT_DEGRADED_NOTICE, skipKeywordPreflight: ownedByFreeAction, usedModel: true, unsettled: true };
}

type IntentGenerate = (input: {
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  signal?: AbortSignal;
  requestId: string;
}) => Promise<string>;

let inFlight: AbortController | null = null;
let latestRequestId = '';

/** 界面取消／重置：intent 与拍子判定小请求一起中止。 */
export function abortInFlightNaturalIntent(): void {
  abortIntentSlot();
  abortInFlightBeatJudge();
}

function abortIntentSlot(): void {
  if (inFlight) noteDiagnosticCancellation(inFlight.signal, 'natural_intent_cancel');
  inFlight?.abort();
  inFlight = null;
}

export function hasUnclearIntentFrame(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return true;
  if (/[？?]/.test(raw)) return true;
  if (/(吗|呢)\s*[。.!！]*\s*$/.test(raw)) return true;
  if (/(如果|要是|假如|倘若|若是|怎样|会怎样)/.test(raw)) return true;
  if (/(还没决定|要不要|是不是|有没有|没有说|并不是|并没有|不是要|才怪|才不是|并非|并未)/.test(raw)) return true;
  // 转述标记前面紧跟“对/跟/向…”是玩家自己在说话（我对她说…），“她说完/他说话”也不是转述；与 inputPolicy.stripReportedSpeech 同口径。
  if (new RegExp("(?<![对跟向朝和同给替诉])(?:她说|他说|"+"(?:"+entityNamePattern("character","liuchao.character.ning_yu")+")"+"说|"+"(?:"+entityNamePattern("character","liuchao.character.su_daji")+")"+"说|别人说|有人说|他们说|他问|她问)(?![完话])","").test(raw)) return true;
  if (new RegExp("(我说.{0,12}(?:她|他|"+"(?:"+entityNamePattern("character","liuchao.character.ning_yu")+")"+"|"+"(?:"+entityNamePattern("character","liuchao.character.su_daji")+")"+"|别人|他们).{0,12}(?:不赌|拒绝赌))","").test(raw)) return true;
  if (/(不是不|并不是要|并没有|并非|并未|才怪|才不是)/.test(raw)) return true;
  return false;
}

/**
 * 这句话是否归自由行动自己的票据与结算（变体 legacyGuardWords，如传功）：自由行动开启、试玩范围存档、原话含该词。
 * 为真时不回落旧关键词预检（旧 cultivate 会把传功写进玩家自己的境界）。
 */
export function freeActionOwnsText(saveData: SaveData | null | undefined, text: string): boolean {
  return Boolean(saveData) && freeActionConfig().enabled && isScopedNaturalIntentSave(saveData as SaveData) && freeActionOwnerOf(text) !== undefined;
}

function compact(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, '');
}

export function intentSaveFingerprint(saveData: SaveData | null | undefined): string {
  const runtime = (saveData as { 世界?: { 状态?: { 剧本模组?: {
    worldTurn?: number;
    activeEventIds?: string[];
    completedEventIds?: string[];
  } } } } | null | undefined)?.世界?.状态?.剧本模组;
  return JSON.stringify({
    turn: runtime?.worldTurn ?? 0,
    active: runtime?.activeEventIds || [],
    completed: runtime?.completedEventIds || [],
    candidates: listNaturalIntentCandidates(saveData as SaveData).map(item => ({
      source: item.source,
      actionId: item.actionId,
      eventId: item.eventId || '',
      hash: item.contractHash,
    })),
  });
}

const characterLineOf = (eventId: string | undefined) => eventId ? QUEST_LINES.find(l => l.kind === 'character' && l.beats.some(b => b.eventId === eventId)) : undefined;
/** 同场人物正等回应的候选（人物线拍的动作，含明确略过）。 */
const awaitingResponses = (candidates: readonly NaturalIntentCandidate[]) => candidates.filter(c => characterLineOf(c.eventId));
/** 一句话同时像在回应人物、又像在做别的动作：先澄清，不替玩家挑一笔结算（交接 2026-11-09 需求二）。 */
function lineResponseClarify(awaiting: readonly NaturalIntentCandidate[], reason: string, usedModel: boolean): NaturalIntentResult {
  const names = [...new Set(awaiting.flatMap(c => characterLineOf(c.eventId)!.ownerCharacterIds).map(id => entityName('character', id)))].join('、');
  const text = String(CONTENT_PACKS.texts['text.prompt.line_response.clarify'] || '').replace('{names}', names);
  noteTicketDiscard('intent', reason);
  return { kind: 'unclear', reason, clarification: text, hold: true, skipKeywordPreflight: true, usedModel };
}
const pickedAwaiting = (result: NaturalIntentResult, awaiting: readonly NaturalIntentCandidate[]) =>
  result.kind === 'matched' && !!result.selection && 'eventId' in result.selection && awaiting.some(c => c.eventId === (result.selection as ScenarioEventActionSelection).eventId);

function builtinMods(): ScenarioMod[] {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports -- Node harness injects mods; browser uses the same builtin table as departure.
    return (require('./builtins') as { BUILTIN_SCENARIO_MODS: ScenarioMod[] }).BUILTIN_SCENARIO_MODS || [];
  } catch { // lcq-allow: Node harness has no require.context; tests inject the builtin table.
    return [];
  }
}

export function listNaturalIntentCandidates(saveData: SaveData, mods: readonly ScenarioMod[] = builtinMods()): NaturalIntentCandidate[] {
  reconcileNaturalIntentMetadata(saveData);
  const refusal = getBaihuGambleRefusalSelections(saveData).map(item => ({
    source: item.source,
    actionId: item.actionId,
    eventId: item.eventId,
    label: item.label,
    playerLine: item.playerLine,
    contractHash: item.contractHash,
  }));
  const events = [...getCurrentStoryEventActions(saveData), ...getCurrentStoryExplorationActions(saveData)].map(item => ({
    source: item.source,
    actionId: item.actionId,
    eventId: item.eventId,
    label: item.label,
    playerLine: item.playerLine,
    contractHash: item.contractHash,
    intentMatch: (saveData as any).世界?.状态?.剧本模组?.events?.find((e:any)=>e.id===item.eventId)?.playerCompletionContract?.actions?.find((a:any)=>a.id===item.actionId)?.intentMatch,
    affinityAssessment: (()=>{const l=characterLineOf(item.eventId);const b=l?.beats.find(b=>b.eventId===item.eventId);return l&&b&&[...(b.byAction?.[item.actionId]||[]),...b.onComplete].some(e=>e.kind==='affinityGrant')?{characterIds:l.ownerCharacterIds,loadBearing:!!l.loadBearing}:undefined;})(),
  }));
  const opportunities = getTrackedStoryOpportunityActions(saveData).map(item => ({
    source: item.source,
    actionId: item.actionId,
    eventId: item.opportunityId,
    opportunityId: item.opportunityId,
    label: item.label,
    playerLine: item.actionText,
    contractHash: item.contractHash,
  }));
  const openWorld = getWuyuanOpenWorldSelections(saveData).map(item => ({
    source: item.source,
    actionId: item.identityId,
    identityId: item.identityId,
    label: item.label,
    playerLine: item.actionText,
    contractHash: item.receiptId,
  }));
  const held = heldActions(saveData).map(item => ({
    source: 'event_engine', actionId: item.actionId, eventId: item.eventId, label: item.label, playerLine: item.label, contractHash: '', held: true,
  }));
  const offer = getStageDepartureOffer(saveData);
  const place = offer ? locationName(nextStageModOf(saveData, mods)?.scenario.opening?.locationId) : '';
  const departure = offer ? [{ source: 'stage_departure', actionId: 'stage_departure',
    label: place ? `${offer.label} · ${fallbackDepartureObjective(place, offer.label)}` : offer.label,
    playerLine: offer.label, contractHash: offer.nextStageId }] : [];
  return [...events, ...refusal, ...opportunities, ...openWorld, ...held, ...departure];
}

/** 命中暂扣动作：保留输入、不进叙事回合、不结算；提示复用前置拍既有目标文本。 */
function heldActionClarify(saveData: SaveData, candidate: NaturalIntentCandidate): NaturalIntentResult | undefined {
  const held = heldActions(saveData).find(item => item.eventId === candidate.eventId && item.actionId === candidate.actionId);
  const clarification = held ? heldPrerequisiteObjective(held, saveData) : '';
  if (!clarification) return undefined;
  noteTicketDiscard('intent', 'held_action', candidate.actionId);
  return { kind: 'unclear', reason: 'held_action', clarification, hold: true, skipKeywordPreflight: true, usedModel: true };
}

export function verifyFreshSelection(
  saveData: SaveData,
  parsed: { actionId?: string; source?: string; eventId?: string; contractHash?: string },
): NaturalIntentSelection | undefined {
  const actionId = String(parsed.actionId || '').trim();
  if (!actionId) return undefined;
  const matches = listNaturalIntentCandidates(saveData).filter(item => {
    if (item.held || item.actionId !== actionId) return false;
    if (parsed.source && item.source !== parsed.source) return false;
    if (parsed.eventId && (item.eventId || '') !== parsed.eventId) return false;
    if (parsed.contractHash && item.contractHash !== parsed.contractHash) return false;
    return true;
  });
  if (matches.length !== 1) return undefined;
  const chosen = matches[0];
  if (chosen.source === 'baihu_gamble_refusal_engine') {
    return getBaihuGambleRefusalSelections(saveData).find(item =>
      item.actionId === chosen.actionId && item.contractHash === chosen.contractHash,
    );
  }
  if (chosen.source === 'opportunity_engine') {
    return getTrackedStoryOpportunityActions(saveData).find(item =>
      item.actionId === chosen.actionId && item.contractHash === chosen.contractHash,
    );
  }
  if (chosen.source === 'open_world_engine') {
    return getWuyuanOpenWorldSelections(saveData).find(item =>
      item.identityId === chosen.actionId && item.receiptId === chosen.contractHash,
    );
  }
  return [...getCurrentStoryEventActions(saveData), ...getCurrentStoryExplorationActions(saveData)].find(item =>
    item.actionId === chosen.actionId
    && item.eventId === chosen.eventId
    && item.contractHash === chosen.contractHash,
  );
}

export function parseIntentJson(raw: string): {
  actionId?: string;
  source?: string;
  eventId?: string;
  contractHash?: string;
  evidence?: string;
  certainty?: string;
  affinityDelta?: number;
  statusProposals?: unknown;
  tickets?: unknown;
  impacts?: unknown;
  risk?: string;
  riskEv?: string;
} | null {
  const text = String(raw || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  if (!text) return null;
  const fenced = text.match(/\{[\s\S]*\}/);
  if (!fenced) return null;
  try {
    const parsed = JSON.parse(fenced[0]) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      actionId: typeof parsed.actionId === 'string' ? parsed.actionId : undefined,
      source: typeof parsed.source === 'string' ? parsed.source : undefined,
      eventId: typeof parsed.eventId === 'string' ? parsed.eventId : undefined,
      contractHash: typeof parsed.contractHash === 'string' ? parsed.contractHash : undefined,
      evidence: typeof parsed.evidence === 'string' ? parsed.evidence : undefined,
      certainty: typeof parsed.certainty === 'string' ? parsed.certainty : undefined,
      statusProposals: parsed.statusProposals,
      tickets: parsed.tickets,
      impacts: parsed.impacts,
      risk: typeof parsed.risk === 'string' ? parsed.risk : undefined,
      riskEv: typeof parsed.riskEv === 'string' ? parsed.riskEv : undefined,
      affinityDelta: typeof parsed.affinityDelta === 'number' && Number.isFinite(parsed.affinityDelta) ? parsed.affinityDelta : undefined,
    };
  } catch {
    return null;
  }
}

function evidenceBelongsToPlayer(playerText: string, evidence: string): boolean {
  const hay = compact(playerText);
  const needle = compact(evidence);
  if (!needle || needle.length < 2) return false;
  return hay.includes(needle);
}

const CLAUSE_BREAK = /[，,。.！!？?；;：:“”"「」『』\n]/;

/** 依据所在分句（向两侧扩到标点）本身不能是问句、假设、转述或否定。 */
function evidenceClauseIsAffirmative(playerText: string, evidence: string): boolean {
  const hay = compact(playerText);
  const start = hay.indexOf(compact(evidence));
  if (start < 0) return false;
  let from = start;
  while (from > 0 && !CLAUSE_BREAK.test(hay[from - 1])) from -= 1;
  let to = start + compact(evidence).length;
  while (to < hay.length && !CLAUSE_BREAK.test(hay[to])) to += 1;
  // 带上紧随的句末标点，问号/“呢”才能被识别。
  while (to < hay.length && /[？?！!。.]/.test(hay[to])) to += 1;
  const clause=hay.slice(from,to);
  const requestedTalk=/我.{0,20}(?:问|询问|请[^，。！？?]{1,12}(?:说明|解释|为|帮|解毒)|请她|请他|听她|听他)/.test(playerText);
  return !hasUnclearIntentFrame(requestedTalk?clause.replace(/[？?]/g,'').replace(/(?:吗|呢)$/,''):clause);
}

export function resolveNaturalIntentFastPath(
  saveData: SaveData,
  playerText: string,
  selected?: { playerLine?: string; actionText?: string; source?: string } | null,
): NaturalIntentResult | undefined {
  const raw = String(playerText || '').trim();
  if (!raw) {
    return {
      kind: 'unclear',
      clarification: naturalIntentClarify(saveData),
      skipKeywordPreflight: true,
      usedModel: false,
    };
  }
  if (selected && (selected.playerLine === raw || selected.actionText === raw)) {
    return { kind: 'button', skipKeywordPreflight: true, usedModel: false };
  }
  if (!hasUnclearIntentFrame(raw) && previewWangZheStayEnding(saveData, raw)) return {
    kind: 'free', reason: 'stay_on_wangzhe_battlefield', skipKeywordPreflight: true, usedModel: false,
  };
  const refusal = resolveBaihuGambleRefusalFromText(saveData, raw);
  if (refusal) {
    return {
      kind: 'alias',
      selection: refusal,
      skipKeywordPreflight: true,
      usedModel: false,
    };
  }
  // 只匹配当前开放的谈期限动作，不从正文、历史或未来合同推导同意。
  if (isScopedNaturalIntentSave(saveData) && !hasUnclearIntentFrame(raw)
    && /^(?:我|用|以|提供|告诉|同意|答应|认下|订下|立下|签下)/.test(raw)
    && !/[“”"'「」『』]|之前|昨天|曾经|已经|过去|以前|当时/.test(raw)
    && !/(不用|不提供|不告诉|不接受|不接|不认|拒绝|不同意|不答应|不要|不换|不押|不愿|不想|没有认|没认)/.test(raw)
    && /(?:三个月|三月)/.test(raw)) {
    const candidates = getCurrentStoryEventActions(saveData)
      .filter(item => item.eventId === 'lcq.event.sudaji_south_pact');
    const actionId = /(?:同意|答应|认下|订下|立下|签下).{0,12}(?:三个月|三月)/.test(raw)
      ? 'seal_three_month_south_pact'
      : /(?:霓龙丝|尼龙丝).{0,12}(?:产地|线索)|(?:产地|线索).{0,12}(?:霓龙丝|尼龙丝)/.test(raw) && /(?:提供|告诉|用|以|换)/.test(raw) ? 'offer_nylon_clue_for_term' : '';
    const matches = candidates.filter(item => item.actionId === actionId);
    if (matches.length === 1) return {
      kind: 'alias', selection: matches[0], skipKeywordPreflight: true, usedModel: false,
    };
  }
  return undefined;
}

// ───────────── 掷骰来源第二档：模型报的动作风险（设计稿 2026-11-04「拍子判定按意思与风险」问二） ─────────────
/** 配置 freeAction.riskFromModel 开着时可报的类别（只认现有 JudgementKind）；关着返回 undefined＝提示词与解析都不带。 */
export function modelRiskKinds(): string[] | undefined {
  const cfg = freeActionConfig().riskFromModel;
  if (!cfg?.enabled) return undefined;
  const kinds = (cfg.kinds || []).filter(kind => (JUDGEMENT_KINDS as readonly string[]).includes(kind));
  return kinds.length ? kinds : undefined;
}
const riskPromptLine = (field: string, evField: string, kinds: readonly string[]): string =>
  `${field}填玩家这句话里动作本身的风险类别，只能从${kinds.join('、')}里选，没有风险或拿不准填none；${field}不为none时${evField}填体现这个动作的原话逐字短语。问句、假设、转述、否定一律填none。`;
/** 本地复核：类别在配置内、证据逐字出自原话、肯定句、不是问句／假设框。不过就当没有。 */
export function verifyModelRisk(playerText: string, kind: unknown, evidence: unknown): string | undefined {
  const kinds = modelRiskKinds();
  if (!kinds || typeof kind !== 'string' || !kinds.includes(kind)) return undefined;
  const ev = typeof evidence === 'string' ? evidence : '';
  const text = String(playerText || '');
  if (!ev || hasUnclearIntentFrame(text) || !evidenceBelongsToPlayer(text, ev) || !evidenceClauseIsAffirmative(text, ev)) return undefined;
  return kind;
}

/** 主面板合并请求复用原意图协议；未升级时仍由原路由复核候选、证据及票。 */
export function panelIntentPrompt(save: SaveData, text: string) {
  if (!isScopedNaturalIntentSave(save)) return;
  const candidates = listNaturalIntentCandidates(save);
  const plan = beatKeyTurn(save, text.trim());
  return buildIntentPrompt(text.trim(), withoutFocusBeat(candidates, plan), save);
}

function withoutFocusBeat(allCandidates: NaturalIntentCandidate[], beatPlan?: BeatKeyPlan) {
  return beatPlan
    ? allCandidates.filter(item => item.held || !(item.source === 'event_engine' && item.eventId === beatPlan.beatId))
    : allCandidates;
}

function buildIntentPrompt(playerText: string, candidates: NaturalIntentCandidate[], saveData?: SaveData): {
  systemPrompt: string;
  userPrompt: string;
} {
  // 自由行动票：freeAction 关闭时提示词与今天逐字一致。
  const tickets = saveData && freeActionConfig().enabled ? ticketPromptSection(saveData) : undefined;
  const statusRequest = freeTextStatusSemanticRequest(playerText, '');
  const risk = modelRiskKinds();
  // 好感影响 impacts：affinity.judge.enabled 关闭时提示词不带。
  const impacts = saveData && affinityJudgeEnabled() ? impactsPromptSection(saveData) : undefined;
  const statusCatalog = JSON.parse(statusRequest.input).catalog.filter((d: { evidenceFrom: string }) => d.evidenceFrom === 'input');
  const systemPrompt = [
    '你只做意图分类及独立状态提案。动作只能从候选里选一个，或返回 none。',
    '禁止发明新动作，禁止把任务标成完成，禁止改写事实。',
    '候选intentMatch.allowInquiry=true时，直接询问也可匹配；不要求玩家知道答案或人名。若报出错误来源、命中rejectIf，或者只是关心而没探问来源，返回none。',
    '实际交谈动作（我询问、请她说明、我答应保密、我直说不是喊口号）可匹配对应候选；纯问规则、假设、转述他人或互相冲突的复合选择返回none。按候选intentMatch语义归最近一档；无关输入必须none，不靠只提到人物名完成。',
    '候选带affinityAssessment时，由你作为主持评估这次相关回应的affinityDelta数值，普通和承重都为-15..+15；代码会钳制，绝对值达到10的回应会记为大事。只给这次回应的好感，不改世界事实，记忆只影响语气。缺评估或无关则不结算。',
    statusRequest.system.replace(/返回纯JSON.*?。没有状态/, 'statusProposals条目字段为statusId、actor(player/other/unknown)、assertion(current/denied/hypothetical/uncertain)、source(input)、evidence(逐字证据)、confidence(0到1)。没有状态'),
    '本次只有玩家输入，状态仅从statusCatalog的input条目提案，source必须input。statusProposals必须为数组，没有状态用空数组；动作none不等于没有状态。',
    ...(tickets ? [tickets.system] : []),
    ...(impacts ? [impacts.system] : []),
    ...(risk ? [riskPromptLine('risk', 'riskEv', risk)] : []),
    ...(awaitingResponses(candidates).length ? ['人物线候选是同场人物正等玩家回应（含明确略过）。玩家这句话若同时在回应人物又在做另一个候选动作，或同时像在做两个以上候选，actionId填multiple，不要替玩家只挑一个。'] : []),
    ...(candidates.some(item => item.held) ? ['候选held=true是此刻还不能做的动作；玩家这句话若是在做它，照样填它的actionId，由代码拦下。'] : []),
    `只输出 JSON：{"actionId":"候选id或none","source":"候选source或省略","eventId":"候选eventId或省略","evidence":"玩家原文中的短语","certainty":"high或low","affinityDelta":0,"statusProposals":[]${tickets ? ',"tickets":[]' : ''}${impacts ? ',"impacts":[]' : ''}${risk ? ',"risk":"none","riskEv":""' : ''}}`,
  ].join('');
  const userPrompt = JSON.stringify({
    playerText,
    statusCatalog,
    ...(tickets ? { freeAction: tickets.payload } : {}),
    ...(impacts ? impacts.payload : {}),
    candidates: candidates.map(item => ({
      source: item.source,
      actionId: item.actionId,
      eventId: item.eventId || undefined,
      playerLine: item.playerLine,
      label: item.label,
      contractHash: item.contractHash,
      intentMatch:item.intentMatch, affinityAssessment:item.affinityAssessment,
      ...(item.held ? { held: true } : {}),
    })),
  });
  return { systemPrompt, userPrompt };
}

/**
 * 非人物线（白湖商馆等）当前开放的可选停靠点：按内容包 intentMatch 的明文短语确定性匹配，不等模型。
 * 人物线要主持评估好感，仍交给模型；问句、假设、转述、否定框，以及一句话命中多个选项，一律不在这里结算。
 */
export function resolveOptionalLineAlias(saveData: SaveData, playerText: string): ScenarioEventActionSelection | undefined {
  const raw = compact(String(playerText || ''));
  if (!raw || hasUnclearIntentFrame(String(playerText))) return undefined;
  const events = (saveData as any).世界?.状态?.剧本模组?.events as Array<{ id: string; playerCompletionContract?: { actions?: Array<{ id: string; intentMatch?: { matchAny?: string[]; matchAll?: string[]; rejectIf?: string[] } }> } }> | undefined;
  const hits = getCurrentStoryExplorationActions(saveData).filter(item => {
    const line = QUEST_LINES.find(l => l.beats.some(b => b.eventId === item.eventId));
    if (!line || line.kind === 'character') return false;
    const match = events?.find(e => e.id === item.eventId)?.playerCompletionContract?.actions?.find(a => a.id === item.actionId)?.intentMatch;
    if (!match) return false;
    const phrases = (list?: string[]) => (list || []).map(compact).filter(Boolean);
    const any = phrases(match.matchAny), all = phrases(match.matchAll);
    if (phrases(match.rejectIf).some(word => raw.includes(word))) return false;
    if (any.length > 0 && !any.some(word => raw.includes(word))) return false;
    if (all.length > 0 && !all.every(word => raw.includes(word))) return false;
    return any.length > 0 || all.length > 0;
  });
  return hits.length === 1 ? hits[0] : undefined;
}

/** 拿不准：照常让 NPC 回应，但不结算任何候选，也不回落关键词判定。 */
function narrateWithoutSettlement(reason: string, usedModel: boolean): NaturalIntentResult {
  return { kind: 'free', reason, skipKeywordPreflight: true, usedModel };
}

/**
 * 手打或填入的句子 → 本拍动作表里的动作（beatProgress.resolveBeatText：原句／按钮标签相等且唯一，否则作者短语，否定优先）。
 * 这里只认剧情／探索动作；启程文字由调用方另走启程（MainGamePanel）。对不上返回 undefined＝不推进（用户 2026-11-02 拍板①②）。
 * REPORT-8091-f9737e0d P1／1892cfb6 P2 的「原句、按钮标签＝点那条建议」由同一张动作表承接。
 */
export function resolveStoryEventActionFromText(saveData: SaveData, playerText: string): ScenarioEventActionSelection | undefined {
  const hit = resolveBeatText(saveData, playerText);
  return hit?.action.kind === 'event' ? hit.action.selection : undefined;
}

type NaturalIntentInput = {
  mods?: readonly ScenarioMod[];
  saveData: SaveData;
  playerText: string;
  selected?: { playerLine?: string; actionText?: string; source?: string } | null;
  generate?: IntentGenerate;
  signal?: AbortSignal;
  resolveFromText?: (saveData: SaveData, playerText: string) => ScenarioEventActionSelection | undefined;
  /** 任务模式拍子判定小请求（story.quest.intentSettle.beatJudge）；缺省＝不发。 */
  generateBeat?: BeatJudgeGenerate;
};

/**
 * 自由回合的本地兜底票：模型没给“调息疗伤 / 休整”这类无对象自身行动出票（空票、票被丢、或模型没命中候选），原话又明说了，就按配置词表本地补一张，
 * 免得同一句话这回出判定、下回只有叙事（真机：读档后休息 4 次只有 1 次出判定）。票照常过闸门与判定；问句、假设句不补。
 */
function withLocalTickets(input: NaturalIntentInput, result: NaturalIntentResult): NaturalIntentResult {
  if (result.kind !== 'free' || !freeActionConfig().enabled || !isScopedNaturalIntentSave(input.saveData) || hasUnclearIntentFrame(input.playerText)) return result;
  const existing = result.freeActionTickets ?? [], local = localTargetlessTickets(String(input.playerText || ''), existing);
  if (!local.length) return result;
  for (const ticket of local) noteTicketDiscard('free_action', 'local_fallback_issued', `${ticket.actionClass}.${ticket.variant}`);
  return { ...result, freeActionTickets: [...existing, ...local], skipKeywordPreflight: true };
}

export async function resolveNaturalIntent(input: NaturalIntentInput): Promise<NaturalIntentResult> {
  return yieldImpactsToTickets(input, withLocalTickets(input, await resolveNaturalIntentByModel(input)));
}

/**
 * 把这句话里与好感判定有关的动作事实带给结算，放在路由的最后一步、按最终结果带（票可能中途被拍子判定取代，那时档位要留着）。
 * 这里不取舍档位——票成没成此刻还不知道（要过闸门、要掷骰），对账只在最终结算做（affinityJudge.settleJudgedAffinity）：
 * - tickets：这句话里的票逐张带过去（做的什么、对谁、用什么、原话证据）——最终结果里留下要执行的，和识别时就确定没成事的
 *   （对象不在场、手段物品不在背包、被同一对象的另一张票挤掉，带 unmet）。票成了事，对象的好感由票结、裁判档位让位；票没成事，他另外说出口的话照结。
 * - acts：要判定成败的动作的原话证据（最终的票、命中的作者动作、模型报的风险）：那个动作掷骰没成、被闸门拒掉时按重叠对账。
 */
function yieldImpactsToTickets(input: NaturalIntentInput, result: NaturalIntentResult): NaturalIntentResult {
  const judged = result.affinityJudge;
  if (!judged) return result;
  const acts = [...new Set([...(result.freeActionTickets || []).map(ticket => ticket.evidence), ...(result.actionEvidence || [])].filter(Boolean))];
  const tickets = [...(result.freeActionTickets || []).map(ticket => judgeTicketFact(ticket)), ...(result.freeActionUnexecuted || []).map(ticket => judgeTicketFact(ticket, true))];
  if (!acts.length && !tickets.length) return result;
  return { ...result, affinityJudge: { ...judged, ...(acts.length ? { acts } : {}), ...(tickets.length ? { tickets } : {}) } };
}

/** 只有没落到作者动作的自由回合带模型风险。 */
function withModelRisk(result: NaturalIntentResult, kind: string | undefined, source: 'intent' | 'beat_judge', evidence?: unknown): NaturalIntentResult {
  if (!kind || result.kind !== 'free' || result.modelRisk) return result;
  return { ...result, modelRisk: { kind, source }, ...(typeof evidence === 'string' && evidence ? { actionEvidence: [evidence] } : {}) };
}

async function resolveNaturalIntentByModel(input: NaturalIntentInput): Promise<NaturalIntentResult> {
  if (input.signal?.aborted) {
    return { kind: 'failed', reason: 'aborted', clarification: NATURAL_INTENT_CLARIFY_DEFAULT, skipKeywordPreflight: true, usedModel: false };
  }
  const fast = resolveNaturalIntentFastPath(input.saveData, input.playerText, input.selected);
  if (fast) return fast;

  // 自由行动接管的存档（试玩范围、开启、有意图模型）里，修炼词的句子和其他句子一样交给意图模型，各类由 freeAction 自己判定；模型返回结果（含空票）就不再落旧预检。
  // 没接管的存档（非试玩、关闭、没有模型）不出票，旧预检是它们唯一的判定来源：含修炼词的句子照旧交给旧预检（不进作者动作别名匹配）。
  const ownedByFreeAction = freeActionOwnsText(input.saveData, input.playerText);
  if (!(freeActionConfig().enabled && isScopedNaturalIntentSave(input.saveData) && Boolean(input.generate)) && /练功|修炼|闭关|冲关|冲击境界/.test(input.playerText)) {
    return { kind: 'free', skipKeywordPreflight: ownedByFreeAction, usedModel: false };
  }
  const classifierFailure = (reason: string, candidates: readonly NaturalIntentCandidate[]): NaturalIntentResult => onClassifierFailure(reason, candidates, ownedByFreeAction);
  const alias = input.resolveFromText?.(input.saveData, input.playerText);
  if (alias && !characterLineOf(alias.eventId)) {
    const aliased: NaturalIntentResult = { kind: 'alias', selection: alias, skipKeywordPreflight: true, usedModel: false };
    // 同场人物正等回应时，主线短语命中不能静默吞掉人物回应：先让意图模型看一遍，人物回应也命中就澄清。
    const awaiting = input.generate && isScopedNaturalIntentSave(input.saveData) ? awaitingResponses(listNaturalIntentCandidates(input.saveData, input.mods)) : [];
    if (!awaiting.length) return aliased;
    const all = listNaturalIntentCandidates(input.saveData, input.mods);
    const big = await classifyByIntentModel(input, all, intentSaveFingerprint(input.saveData), classifierFailure);
    if (big.reason === 'multiple_targets' || pickedAwaiting(big, awaiting)) return lineResponseClarify(awaiting, 'line_response_and_main_alias', true);
    if (big.kind === 'failed' && ['aborted', 'stale', 'state_changed'].includes(String(big.reason))) return big;
    return { ...aliased, ...(big.affinityJudge ? { affinityJudge: big.affinityJudge } : {}) };
  }

  if (!isScopedNaturalIntentSave(input.saveData)) {
    // 设计稿 2026-11-04 D9：不在试玩范围的存档仍不发 intent；任务模式开、关键拍、按字没对上时只发拍子判定小请求。
    const plan = input.generateBeat ? beatKeyTurn(input.saveData, input.playerText) : undefined;
    if (!plan) return { kind: 'free', skipKeywordPreflight: false, usedModel: false };
    const verdict = await resolveBeatJudge(input, plan, intentSaveFingerprint(input.saveData));
    return mergeBeatVerdict(input, { kind: 'free', skipKeywordPreflight: false, usedModel: true }, verdict, listNaturalIntentCandidates(input.saveData, input.mods));
  }
  const optional = resolveOptionalLineAlias(input.saveData, input.playerText);
  if (optional) return { kind: 'alias', selection: optional, skipKeywordPreflight: true, usedModel: false };

  if (!input.generate) {
    return narrateWithoutSettlement('no_classifier', false);
  }

  const fingerprint = intentSaveFingerprint(input.saveData);
  const allCandidates = listNaturalIntentCandidates(input.saveData, input.mods);
  // 任务模式关键拍（beatKeyTurn，本地判定）：另发拍子判定小请求，与原 intent 请求并行；焦点拍的主线动作只交小请求判，不进大请求候选。
  const beatPlan = input.generateBeat ? beatKeyTurn(input.saveData, input.playerText) : undefined;
  const candidates = withoutFocusBeat(allCandidates, beatPlan);
  // An empty action catalog still permits independent catalog-constrained state recognition.
  if (!beatPlan) return classifyByIntentModel(input, candidates, fingerprint, classifierFailure);
  const beat = resolveBeatJudge(input, beatPlan, fingerprint);
  const [big, verdict] = await Promise.all([classifyByIntentModel(input, candidates, fingerprint, classifierFailure), beat]);
  return mergeBeatVerdict(input, big, verdict, allCandidates);
}

/**
 * 发行动识别请求＝这一拍进了裁判路径：结果一律带上好感判定（affinityJudge）。
 * 请求失败、坏 JSON 记 failed；回包缺 impacts 字段、不是数组、条目不合格都按没有影响算，不回退旧的模型 add。
 * 与自由行动票的对账不在这里做：票可能随后被拍子判定取代，等路由出了最终结果再对（yieldImpactsToTickets）。
 */
async function classifyByIntentModel(
  input: NaturalIntentInput,
  candidates: NaturalIntentCandidate[],
  fingerprint: string,
  classifierFailure: (reason: string, candidates: readonly NaturalIntentCandidate[]) => NaturalIntentResult,
): Promise<NaturalIntentResult> {
  const result = await classifyByIntentModelOnce(input, candidates, fingerprint, classifierFailure);
  if (!affinityJudgeEnabled()) return result;
  return result.affinityJudge ? result : { ...result, affinityJudge: { status: 'failed', impacts: [], discards: [{ reason: 'failed' }] } };
}

async function classifyByIntentModelOnce(
  input: NaturalIntentInput,
  candidates: NaturalIntentCandidate[],
  fingerprint: string,
  classifierFailure: (reason: string, candidates: readonly NaturalIntentCandidate[]) => NaturalIntentResult,
): Promise<NaturalIntentResult> {
  abortIntentSlot();
  const controller = new AbortController();
  inFlight = controller;
  const requestId = `intent_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  latestRequestId = requestId;
  if (input.signal?.aborted) {
    inheritDiagnosticCancellation(input.signal, controller.signal);
    controller.abort();
    return { kind: 'failed', reason: 'aborted', clarification: NATURAL_INTENT_CLARIFY_DEFAULT, skipKeywordPreflight: true, usedModel: false };
  }
  const onAbort = () => { inheritDiagnosticCancellation(input.signal, controller.signal); controller.abort(); };
  input.signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const { systemPrompt, userPrompt } = buildIntentPrompt(String(input.playerText || '').trim(), candidates, input.saveData);
    const output = await input.generate!({
      systemPrompt,
      userPrompt,
      maxTokens: NATURAL_INTENT_MAX_TOKENS,
      signal: controller.signal,
      requestId,
    });
    if (controller.signal.aborted || latestRequestId !== requestId) {
      noteTicketDiscard('intent', 'stale');
      return { kind: 'failed', reason: 'stale', clarification: NATURAL_INTENT_CLARIFY_DEFAULT, skipKeywordPreflight: true, usedModel: true };
    }
    if (intentSaveFingerprint(input.saveData) !== fingerprint) {
      noteTicketDiscard('intent', 'state_changed');
      return { kind: 'failed', reason: 'state_changed', clarification: NATURAL_INTENT_CLARIFY_DEFAULT, skipKeywordPreflight: true, usedModel: true };
    }
    const parsed = parseIntentJson(output);
    if (!parsed) return classifierFailure('malformed', candidates);
    const risk = verifyModelRisk(String(input.playerText || ''), parsed.risk, parsed.riskEv);
    const affinityJudge = affinityJudgeEnabled() ? validateAffinityImpacts(parsed.impacts, String(input.playerText || ''), input.saveData) : undefined;
    return { ...withModelRisk(classifyParsed(parsed), risk, 'intent', parsed.riskEv), ...(affinityJudge ? { affinityJudge } : {}) };
    function classifyParsed(parsed: NonNullable<ReturnType<typeof parseIntentJson>>): NaturalIntentResult {
    // Verified only after cancellation and snapshot checks; old responses may omit the new field.
    const freeTextStatusResolution = parsed.statusProposals === undefined ? undefined
      : validateFreeTextStatusProposals(JSON.stringify({ proposals: parsed.statusProposals }), input.playerText, '', 'input');
    if (freeTextStatusResolution?.state === 'clarify') return {
      kind: 'unclear', reason: 'uncertain_status_proposal', clarification: freeTextStatusResolution.reason,
      hold: true, skipKeywordPreflight: true, usedModel: true, freeTextStatusResolution,
    };
    // 票只在“没有命中任何作者动作”的自由回合收：模型说 none / 缺动作 / 不确定。其余 free 原因（候选被否决）不收。
    const withTickets = (): Pick<NaturalIntentResult, 'freeActionTickets' | 'freeActionRefusals' | 'freeActionUnexecuted' | 'freeActionOthers'> => {
      if (!freeActionConfig().enabled) return {};
      if (parsed.tickets === undefined) {
        notePlayerText(input.saveData, { site: 'ticket_validation', text: input.playerText, reported: null, reasons: ['tickets_field_missing'] });
        return {};
      }
      const checked = validateFreeActionTickets(parsed.tickets, String(input.playerText || ''), input.saveData);
      for (const drop of checked.discards) noteTicketDiscard('free_action', drop.reason, drop.key);
      // 玩家原文调试通道（默认关）：没出票、也没留“未发生”事实的句子——模型报了什么、为何丢。
      if (!checked.tickets.length && !checked.refusals.length) {
        notePlayerText(input.saveData, {
          site: 'ticket_validation', text: input.playerText, reported: reportedTicketLabels(parsed.tickets),
          reasons: [...checked.discards.map(drop => drop.reason), ...(checked.others ? ['other_class'] : [])],
        });
      }
      return {
        ...(checked.tickets.length ? { freeActionTickets: checked.tickets } : {}),
        ...(checked.refusals.length ? { freeActionRefusals: checked.refusals } : {}),
        ...(checked.unexecuted.length ? { freeActionUnexecuted: checked.unexecuted } : {}),
        ...(checked.others ? { freeActionOthers: checked.others } : {}),
      };
    };
    const free = (reason: string, tickets = false): NaturalIntentResult => {
      noteTicketDiscard('intent', reason, parsed.actionId);
      // 候选被否决/不确定时模型报的票按设计不收；这里只留调试日志，看有多少真实自由行动因此没出票。
      if (!tickets && Array.isArray(parsed.tickets) && parsed.tickets.length) {
        notePlayerText(input.saveData, { site: 'tickets_not_collected', text: input.playerText, reported: reportedTicketLabels(parsed.tickets), reasons: [reason] });
      }
      return { ...narrateWithoutSettlement(reason, true), freeTextStatusResolution, ...(tickets ? withTickets() : {}) };
    };
    if (parsed.certainty !== 'high') return free('low_certainty', true);
    if (!parsed.actionId) return free('missing_action', true);
    if (parsed.actionId === 'multiple' && awaitingResponses(candidates).length) return lineResponseClarify(awaitingResponses(candidates), 'multiple_targets', true);
    if (parsed.actionId === 'none') {
      return { kind: 'free', reason: 'explicit_none', skipKeywordPreflight: true, usedModel: true, freeTextStatusResolution, ...withTickets() };
    }
    // 模型常把票的变体名（train / scene_act / cast.transfer_qi）填进 actionId：它不是任何候选的 id，等于没命中作者动作，票照收（票自己仍要过全套校验与闸门）。
    if (!candidates.some(item => item.actionId === parsed.actionId)) {
      noteTicketDiscard('intent', 'unknown_action', parsed.actionId);
      return { kind: 'free', reason: 'unknown_action', skipKeywordPreflight: true, usedModel: true, freeTextStatusResolution, ...withTickets() };
    }
    if (!parsed.evidence || !evidenceBelongsToPlayer(String(input.playerText || ''), parsed.evidence)) {
      return free('bad_evidence');
    }
    const heldCandidate = candidates.find(c => c.held && c.actionId === parsed.actionId && (!parsed.eventId || c.eventId === parsed.eventId));
    if (heldCandidate) return heldActionClarify(input.saveData, heldCandidate) || free('held_action');
    const chosenCandidate=candidates.find(c=>c.actionId===parsed.actionId&&(!parsed.eventId||c.eventId===parsed.eventId));
    const match=chosenCandidate?.intentMatch as {allowInquiry?:boolean;rejectIf?:string[]}|undefined;
    if((match?.rejectIf||[]).some(word=>compact(input.playerText).includes(compact(word))))return free('rejected_intent');
    const inquiry=match?.allowInquiry===true && !/^(如果|要是|假如|倘若|她说|他说|别人说)/.test(input.playerText.trim());
    if (!inquiry && !evidenceClauseIsAffirmative(String(input.playerText || ''), parsed.evidence)) {
      return free('non_affirmative_evidence');
    }
    if (chosenCandidate?.source === 'stage_departure' && (!parsed.source || parsed.source === chosenCandidate.source)) {
      const offer = getStageDepartureOffer(input.saveData);
      if (offer && offer.nextStageId === chosenCandidate.contractHash && (!parsed.contractHash || parsed.contractHash === offer.nextStageId))
        return { kind: 'matched', stageDeparture: offer, skipKeywordPreflight: true, usedModel: true };
      return free('stale_or_ambiguous_candidate');
    }
    const selection = verifyFreshSelection(input.saveData, parsed);
    if (!selection) return free('stale_or_ambiguous_candidate');
    // 主线拍只由本拍动作表结算（按钮／原句／作者短语）；意图模型认出、动作表却没对上的主线动作不结算（用户 2026-11-02 拍板②：手打对不上不推进）。
    // 人物线拍的短语命中仍交模型评估好感（上面 alias 不直接返回），这时模型选的必须就是动作表命中的那一条。
    if (selection.source === 'event_engine') {
      const table = resolveBeatText(input.saveData, input.playerText)?.action;
      if (!(table?.kind === 'event' && table.selection.eventId === selection.eventId && table.selection.actionId === selection.actionId)) return free('beat_requires_action_table', true);
    }
    const affection=candidates.find(c=>c.actionId===parsed.actionId&&c.eventId===('eventId' in selection?selection.eventId:undefined))?.affinityAssessment;
    if(affection){if(parsed.affinityDelta===undefined)return free('missing_affinity_assessment');(selection as ScenarioEventActionSelection).lineAffinityDelta=parsed.affinityDelta;}
    return { kind: 'matched', selection, skipKeywordPreflight: true, usedModel: true, freeTextStatusResolution, actionEvidence: [parsed.evidence] };
    }
  } catch {
    if (input.signal?.aborted) {
      return { kind: 'failed', reason: 'aborted', clarification: NATURAL_INTENT_CLARIFY_DEFAULT, skipKeywordPreflight: true, usedModel: true };
    }
    return classifierFailure('classifier_error', candidates);
  } finally {
    input.signal?.removeEventListener('abort', onAbort);
    if (inFlight === controller) inFlight = null;
  }
}

// ───────────── 任务模式拍子判定小请求（设计稿 2026-11-04「任务模式拍子按意图结算」方案 A＋第 9 节） ─────────────
type BeatJudgeGenerate = (input: {
  systemPrompt: string;
  userPrompt: string;
  maxTokens: number;
  signal?: AbortSignal;
  requestId: string;
}) => Promise<string | { raw: string; inputTokens?: number; outputTokens?: number }>;

/** 小请求的判定结果：settled＝可结算；none＝模型说不是／不确定／被否决（照常走大请求结果）；failed＝超时／坏 JSON／报错（停下）。 */
type BeatVerdict =
  | { kind: 'settled'; selection: ScenarioEventActionSelection | WuyuanOpenWorldSelection; certainty: string; evidenceLength: number; evidence: string }
  | { kind: 'none'; reason: string; risk?: string }
  | { kind: 'failed'; reason: string };

// 小请求自己的在途槽（不与 intent 的 inFlight 互相中止）。
let beatInFlight: AbortController | null = null;
let latestBeatRequestId = '';

export function abortInFlightBeatJudge(): void {
  if (beatInFlight) noteDiagnosticCancellation(beatInFlight.signal, 'beat_judge_cancel');
  beatInFlight?.abort();
  beatInFlight = null;
}

export function buildBeatJudgePrompt(playerText: string, plan: BeatKeyPlan, evidenceMaxChars: number, riskKinds?: readonly string[]): { systemPrompt: string; userPrompt: string } {
  const systemPrompt = [
    ...(plan.outcome ? [
      '你只判断玩家这句话是不是在办成当前这一拍要的结果。actions里只有一个id：是就填它，不是填none。',
      '这一拍要的结果看ctx和label；do只是其中一种办法。玩家换别的办法、托别人去办、一句话把几件事一起办，只要是在办这同一个结果都算；和这个结果无关的事不算。',
    ] : [
      '你只判断玩家这句话是不是在做当前这一拍的某个动作。只能从actions里选一个id，或填none。',
      '判断依据是do描述的动作和ctx的处境；label只是名称。',
    ]),
    '问句、假设、转述别人、否定、拒绝，或命中该动作rejectIf的，id填none并把neg设为true。只提到人名或地名不算做了动作。',
    `ev必须是玩家原话里逐字连续的一段（不超过${evidenceMaxChars}字）。c只填high或low：只有确定是在做这个动作才填high。`,
    ...(riskKinds?.length ? [riskPromptLine('r', 'ev', riskKinds)] : []),
    riskKinds?.length ? '只输出JSON：{"id":"动作id或none","c":"high或low","ev":"原话短语","neg":false,"r":"none"}' : '只输出JSON：{"id":"动作id或none","c":"high或low","ev":"原话短语","neg":false}',
  ].join('');
  const userPrompt = JSON.stringify({
    playerText,
    ...(plan.place ? { place: plan.place } : {}),
    ...(plan.people.length ? { people: plan.people } : {}),
    ...(plan.ctx ? { ctx: plan.ctx } : {}),
    actions: plan.actions.map(item => ({ id: item.id, label: item.label, ...(item.do ? { do: item.do } : {}), ...(item.rejectIf.length ? { rejectIf: item.rejectIf } : {}) })),
  });
  return { systemPrompt, userPrompt };
}

export function parseBeatJudgeJson(raw: string): { id?: string; c?: string; ev?: string; neg?: boolean; r?: string } | null {
  const text = String(raw || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '').trim();
  const found = text.match(/\{[\s\S]*\}/);
  if (!found) return null;
  try {
    const parsed = JSON.parse(found[0]) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return {
      id: typeof parsed.id === 'string' ? parsed.id : undefined,
      c: typeof parsed.c === 'string' ? parsed.c : undefined,
      ev: typeof parsed.ev === 'string' ? parsed.ev : undefined,
      neg: parsed.neg === true,
      r: typeof parsed.r === 'string' ? parsed.r : undefined,
    };
  } catch {
    // lcq-allow: 坏 JSON 由调用方按 malformed 记 LCQ-SAV-062 并停下。
    return null;
  }
}

/** 最近一次拍子判定的结果（只给 LCQ-SAV-065「主线拍没推进」日志读；不参与任何结算）。 */
let lastBeatJudge: { at: number; beatId: string; outcome: string; attempt: number } | null = null;
export const lastBeatJudgeOutcome = (): typeof lastBeatJudge => lastBeatJudge;

const rejectHit = (playerText: string, rejectIf: readonly string[]): boolean =>
  rejectIf.map(compact).filter(Boolean).some(word => compact(playerText).includes(word));

/**
 * 拍子判定小请求：单次超时（beatJudge.timeoutMs）后按 beatJudge.timeoutRetries 重发；只有超时才重发（坏 JSON／报错／被否决照旧一次定）。
 * 每次尝试各记一条 LCQ-SAV-062（detail.attempt 从 1 起）。
 */
async function resolveBeatJudge(input: NaturalIntentInput, plan: BeatKeyPlan, fingerprint: string): Promise<BeatVerdict> {
  const retries = Math.max(0, Math.floor(Number(intentSettleConfig()!.beatJudge.timeoutRetries) || 0));
  let verdict = await resolveBeatJudgeOnce(input, plan, fingerprint, 1);
  for (let attempt = 2; attempt <= retries + 1 && verdict.kind === 'failed' && verdict.reason === 'timeout' && !input.signal?.aborted; attempt++) {
    verdict = await resolveBeatJudgeOnce(input, plan, fingerprint, attempt);
  }
  return verdict;
}

async function resolveBeatJudgeOnce(input: NaturalIntentInput, plan: BeatKeyPlan, fingerprint: string, attempt: number): Promise<BeatVerdict> {
  const config = intentSettleConfig()!;
  const judge = config.beatJudge;
  const playerText = String(input.playerText || '').trim();
  abortInFlightBeatJudge();
  const controller = new AbortController();
  beatInFlight = controller;
  const requestId = `beat_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  latestBeatRequestId = requestId;
  const onAbort = () => { inheritDiagnosticCancellation(input.signal, controller.signal); controller.abort(); };
  input.signal?.addEventListener('abort', onAbort, { once: true });
  let timedOut = false;
  const timer = judge.timeoutMs > 0 ? setTimeout(() => {
    timedOut = true;
    // 先标原因再中止：诊断记成 timeout（LCQ-NET-021），不记成调用方取消。
    noteDiagnosticCancellation(controller.signal, BEAT_JUDGE_TIMEOUT_SOURCE, 'total');
    controller.abort();
  }, judge.timeoutMs) : undefined;
  const started = Date.now();
  let usage: { inputTokens?: number; outputTokens?: number } = {};
  // 只给 LCQ-SAV-062 看（work/ASK-USER.md Q20 用户答复：先补日志）：模型回了什么，不记引用内容本身。
  let judged: ReturnType<typeof parseBeatJudgeJson> = null;
  const judgedDetail = () => {
    if (!judged) return {};
    const ev = typeof judged.ev === 'string' ? judged.ev : '';
    return {
      pickedId: judged.id ?? null, c: judged.c ?? null, neg: judged.neg === true,
      evLength: ev.length, ...(ev.length > judge.evidenceMaxChars ? { evClippedLength: judge.evidenceMaxChars } : {}),
      evMaxChars: judge.evidenceMaxChars, evVerbatim: ev ? evidenceBelongsToPlayer(playerText, ev) : false,
    };
  };
  const finish = (verdict: BeatVerdict): BeatVerdict => {
    lastBeatJudge = { at: Date.now(), beatId: plan.beatId, outcome: verdict.kind === 'settled' ? 'settled' : verdict.reason, attempt };
    logEvent({ code: 'LCQ-SAV-062', echo: false, detail: {
      beatId: plan.beatId, key: plan.key, attempt, outcome: verdict.kind === 'settled' ? 'settled' : verdict.reason,
      ...(verdict.kind === 'none' && verdict.risk ? { risk: verdict.risk } : {}),
      actionId: verdict.kind === 'settled' ? ('identityId' in verdict.selection ? verdict.selection.identityId : verdict.selection.actionId) : null, actions: plan.actions.length,
      inputTokens: usage.inputTokens ?? null, outputTokens: usage.outputTokens ?? null, elapsedMs: Date.now() - started,
      ...judgedDetail(), candidateIds: plan.actions.map(item => item.id),
    } });
    return verdict;
  };
  try {
    const riskKinds = judge.returnRisk ? modelRiskKinds() : undefined;
    const { systemPrompt, userPrompt } = buildBeatJudgePrompt(playerText, plan, judge.evidenceMaxChars, riskKinds);
    const out = await input.generateBeat!({
      systemPrompt, userPrompt, signal: controller.signal, requestId,
      maxTokens: judge.reasoningEffort === 'none' ? judge.maxTokens : judge.maxTokensWithReasoning,
    });
    const raw = typeof out === 'string' ? out : out.raw;
    if (typeof out !== 'string') usage = { inputTokens: out.inputTokens, outputTokens: out.outputTokens };
    if (timedOut) return finish({ kind: 'failed', reason: 'timeout' });
    if (controller.signal.aborted || latestBeatRequestId !== requestId) return finish({ kind: 'none', reason: 'stale' });
    if (intentSaveFingerprint(input.saveData) !== fingerprint) return finish({ kind: 'none', reason: 'state_changed' });
    const parsed = parseBeatJudgeJson(raw);
    judged = parsed;
    if (!parsed) return finish({ kind: 'failed', reason: 'malformed' });
    if (!parsed.id || parsed.id === 'none') {
      const risk = riskKinds ? verifyModelRisk(playerText, parsed.r, parsed.ev) : undefined;
      return finish({ kind: 'none', reason: 'judged_none', ...(risk ? { risk } : {}) });
    }
    const action = plan.actions.find(item => item.id === parsed.id);
    if (!action) return finish({ kind: 'none', reason: 'unknown_action' });
    // 否定只能否决；rejectIf 回来后再判一次（发前已在 beatKeyTurn 判过）。
    if (parsed.neg) return finish({ kind: 'none', reason: 'negated' });
    if (rejectHit(playerText, [...action.rejectIf, ...beatActionRejectIf(input.saveData, action.selection)])) return finish({ kind: 'none', reason: 'rejected_intent' });
    if (parsed.c !== config.minCertainty) return finish({ kind: 'none', reason: 'low_certainty' });
    const rawEv = String(parsed.ev || '');
    if (!rawEv || !evidenceBelongsToPlayer(playerText, rawEv)) return finish({ kind: 'none', reason: 'bad_evidence' });
    // work/ASK-USER.md Q22 方案 B：逐字一致但超长时不作废，取前 evidenceMaxChars 字作证据，继续后面的全部检查。
    const ev = rawEv.length > judge.evidenceMaxChars ? rawEv.slice(0, judge.evidenceMaxChars) : rawEv;
    // 肯定句检查仍按模型引用的整段做：截取只为满足长度上限，不能因此少查后半段分句里的否定／假设。
    if (!evidenceClauseIsAffirmative(playerText, rawEv)) return finish({ kind: 'none', reason: 'non_affirmative_evidence' });
    if (!questActionGate(input.saveData, action.selection).ok) return finish({ kind: 'none', reason: 'gate' });
    const settle = action.settle;
    const fresh = settle
      ? getWuyuanOpenWorldSelections(input.saveData).find(item => item.kind === settle.kind && item.identityId === settle.identityId && item.receiptId === settle.receiptId)
      : getCurrentStoryEventActions(input.saveData).find(item =>
        item.eventId === action.selection.eventId && item.actionId === action.selection.actionId && item.contractHash === action.selection.contractHash);
    if (!fresh) return finish({ kind: 'none', reason: 'stale_or_ambiguous_candidate' });
    return finish({ kind: 'settled', selection: fresh, certainty: parsed.c, evidenceLength: compact(ev).length, evidence: ev });
  } catch {
    // lcq-allow: 每个分支都经 finish 记 LCQ-SAV-062（outcome＝timeout／aborted／classifier_error）。
    if (timedOut) return finish({ kind: 'failed', reason: 'timeout' });
    if (input.signal?.aborted || latestBeatRequestId !== requestId) return finish({ kind: 'none', reason: 'aborted' });
    return finish({ kind: 'failed', reason: 'classifier_error' });
  } finally {
    if (timer) clearTimeout(timer);
    input.signal?.removeEventListener('abort', onAbort);
    if (beatInFlight === controller) beatInFlight = null;
  }
}

/**
 * 合并：小请求过了＝按本拍动作结算（via intent），同回合的自由行动票丢弃；
 * 小请求超时（重发后仍超时）＝当普通自由行动照大请求结果继续，本拍不结算，只给非阻断提示（work/ASK-USER.md 用户 2026-11-20 18:31 定「甲」）；
 * 小请求坏 JSON／报错而大请求也没认出合同动作＝停下保留输入（第 9.4 节第 4 条）；其余照大请求结果。
 */
function mergeBeatVerdict(input: NaturalIntentInput, big: NaturalIntentResult, verdict: BeatVerdict, candidates: readonly NaturalIntentCandidate[]): NaturalIntentResult {
  const awaiting = awaitingResponses(candidates);
  if (verdict.kind === 'settled' && awaiting.length && (big.reason === 'multiple_targets' || pickedAwaiting(big, awaiting))) {
    return lineResponseClarify(awaiting, 'line_response_and_beat_intent', true);
  }
  if (verdict.kind === 'settled') {
    if (big.freeActionTickets?.length) for (const ticket of big.freeActionTickets) noteTicketDiscard('free_action', 'beat_intent_settled', `${ticket.actionClass}.${ticket.variant}`);
    return {
      kind: 'matched', selection: verdict.selection, reason: 'beat_intent', skipKeywordPreflight: true, usedModel: true,
      beatIntent: { certainty: verdict.certainty, evidenceLength: verdict.evidenceLength },
      actionEvidence: [verdict.evidence],
      ...(big.affinityJudge ? { affinityJudge: big.affinityJudge } : {}),
      ...(big.freeTextStatusResolution ? { freeTextStatusResolution: big.freeTextStatusResolution } : {}),
    };
  }
  if (verdict.kind === 'failed' && verdict.reason === 'timeout' && big.kind === 'free') {
    noteTicketDiscard('intent', 'beat_judge_timeout');
    return big.notice ? big : { ...big, notice: NATURAL_INTENT_DEGRADED_NOTICE };
  }
  if (verdict.kind === 'failed' && big.kind !== 'matched' && big.kind !== 'failed' && !big.hold) {
    return { ...onClassifierFailure(`beat_judge_${verdict.reason}`, candidates), freeTextStatusResolution: big.freeTextStatusResolution, ...(big.affinityJudge ? { affinityJudge: big.affinityJudge } : {}) };
  }
  // 小请求判 none 但报了动作风险：大请求也没落到作者动作时，按掷骰第二档带上（大请求自己报的优先）。
  if (verdict.kind === 'none' && verdict.risk) return withModelRisk(big, verdict.risk, 'beat_judge');
  return big;
}
