import { GAME_NUMBERS } from '../numbers';
import { stripSpeakerMarks } from '@/utils/speakerMarks';
import { interrogationProblems } from '../interrogation';
import { interrogationChapter, interrogationMaterial } from './information';
import { readExt } from './ext';
import { sceneContractById } from '../contracts/registry';
import { evalExpr } from '../conditions';
// 描写：模型只把“已结算”的结果写成文字（受守卫），失败 / 不可用时退回按结果拼装的模板。
// 档位、骰点、夹紧、敌方出手与防御、大失败后果都由代码渲染成结果卡，描写改不了它。
import { validateModuleCastNarrative, validateModuleInstructionLeak } from '@/modules/scenarioMods/modularTurn';
import { buildNarrationInput, checkNarration, type BeatResult, type Contract, type SceneState } from '../index';
import { partyName, renderRefs } from './refs';
import type { ModelRequest } from './recognize';
import { lastModelRoute, recordNarrativeSource } from '@/modules/diagnostics/narrativeSource';
import { undisclosedSelfFactTerms } from '@/modules/scenarioMods/undisclosedSelfFacts';
import { sanitizeAITextForDisplay } from '@/utils/textSanitizer';


/** menuLabel：这一手是点选来的（没有原话），提示词里写成「玩家选择」，不当原话。 */
export function buildNarrationPrompt(contract: Contract, state: SceneState, result: BeatResult, playerText: string, runtime: unknown, menuLabel?: string): ModelRequest {
  const input = buildNarrationInput(contract, state, result);
  const system = [
    '你是游戏的叙事者，只负责把已经结算的结果写成一段场面描写：第二人称“你”，120–260 字，只写这一拍。',
    '硬性规则：',
    '1. “已结算”里写的是事实，不得改写，不得新增结果；失败要写成没做成，大失败要写出后果；',
    '2. 不替玩家做玩家没说过的行动；不写数值、骰点、档位、“判定”“系统”之类的词；',
    '3. “禁写”里的内容一概不得出现；',
    '4. 所有出场人物都是成年人；',
    '5. 只输出描写正文，不要标题、不要解释、不要列表。',
  ].join('\n');
  const user = [
    renderRefs(input.brief.text, runtime),
    '',
    '【已结算】',
    ...((contract.narration?.outputChecks || []).filter(check => evalExpr(check.when,contract,state)).map(check => check.message)),
    renderRefs(input.settled, runtime),
    ...interrogationMaterial(contract,state,result.goal,runtime,['success','great_success'].includes(result.tier)).map(text=>renderRefs(text,runtime)),
    ...(contract.interrogation?.goalIds.includes(result.goal) ? ['本次审问只能复述上列代码提供的信息；不得补充人物供词、幕后原因、未来情报，玩家问题不能当作事实。'] : []),
    ...(input.required.length ? ['', '【本场事实】（只给你看，用来写对；正文不照抄原句）', ...input.required.map(fact => renderRefs(fact,runtime))] : []),
    ...(input.events.length ? ['', '【本拍开头发生的固定事件（可顺带带过）】', ...input.events.map(e => renderRefs(e, runtime))] : []),
    ...(input.flourish ? ['', '【基调】这一下是大成功：做得干净漂亮，但不要借此编造新的依据或结果。'] : []),
    ...(input.forbidden.length ? ['', `【禁写】${input.forbidden.join('、')}`] : []),
    '',
    menuLabel ? `【玩家选择】${menuLabel}` : `【玩家原话】${playerText}`,
  ].join('\n');
  return { system, user, generationPrefix: 'scene_beat_narration' };
}

/** 没有模型 / 模型被守卫拒了：按结果拼一段朴素的描写。 */
export function templateNarration(contract: Contract, state: SceneState, result: BeatResult, playerText: string, runtime: unknown): string {
  const lines: string[] = [];
  const input = buildNarrationInput(contract,state,result);
  // Player wording is an attempted intention, never a factual fallback result.
  lines.push(renderRefs(input.settled,runtime));
  for(const party of contract.parties)for(const track of party.tracks||[]){
    if (state.outcome?.kind === 'lose' && party.side === 'opposed') continue;
    const key=String(track.track??track.id??''),step=state.tracks[party.id]?.[key];
    if(step!==undefined)lines.push(`${partyName(contract,runtime,party.id)}：${(track.scale||[])[step]}。`);
  }
  if (result.fumble?.text) lines.push(renderRefs(result.fumble.text, runtime) + '。');
  for (const roll of result.enemy) {
    const target = partyName(contract, runtime, roll.target);
    const done = roll.text ? renderRefs(roll.text, runtime) : `${roll.label}${roll.outcome === 'hit' ? `打中了${target}` : `被${target}挡住了`}`;
    lines.push(done.endsWith('。') ? done : `${done}。`);
  }
  lines.push(...interrogationMaterial(contract,state,result.goal,runtime,['success','great_success'].includes(result.tier)).map(text=>renderRefs(text,runtime)));
  return lines.join('');
}

function acceptable(contract: Contract, state: SceneState, result: BeatResult, text: string, runtime?:unknown): string[] {
  const problems = [...checkNarration(contract, state, result, text, id => [partyName(contract,runtime,id)]).problems, ...interrogationProblems(contract,interrogationChapter(contract,runtime),text)];
  for(const word of contract.narration?.forbidden||[])if(text.includes(renderRefs(word,runtime)))problems.push('描写与已结算物品状态冲突');
  if (text.length > GAME_NUMBERS.sceneDefaults.brief.narrateMaxChars) problems.push('描写过长');
  try { validateModuleInstructionLeak(text); } catch (error) { problems.push(String((error as Error).message)); }
  try { validateModuleCastNarrative(text, [], [], []); } catch (error) { problems.push(String((error as Error).message)); }
  return problems;
}

export async function narrateBeat(
  contract: Contract,
  state: SceneState,
  result: BeatResult,
  playerText: string,
  runtime: unknown,
  ask?: (request: ModelRequest, signal?: AbortSignal) => Promise<string>,
  menuLabel?: string,
): Promise<{ text: string; by: 'model' | 'template'; problems: string[] }> {
  const problems: string[] = [];
  // The informational answer is an authored code receipt. Free prose cannot add a new confession.
  if(contract.interrogation?.goalIds.includes(result.goal)) {
    return {text:interrogationMaterial(contract,state,result.goal,runtime,['success','great_success'].includes(result.tier)).map(text=>renderRefs(text,runtime)).join('\n'),by:'template',problems};
  }
  if (ask) {
    // 总耗时上限（combat.narrationBudget.totalMs，含重试）：骰点已落账，超时掐断请求改用模板，这一拍不停在生成中（REPORT-8091-1892cfb6 P2）。
    const budgetMs = Number(GAME_NUMBERS.combat.narrationBudget?.totalMs) || 0;
    const budget = budgetMs > 0 ? new AbortController() : undefined;
    const timer = budget ? setTimeout(() => budget.abort(), budgetMs) : undefined;
    const overBudget = budget ? new Promise<never>((_, reject) => budget.signal.addEventListener('abort', () => reject(new Error(`描写超过 ${budgetMs / 1000} 秒`)), { once: true })) : undefined;
    overBudget?.catch(() => { /* lcq-allow: 超时只在 race 里生效（下面 catch 记进 problems 改用模板），这里只防未接住的拒绝 */ });
    const askWithin = (request: ModelRequest) => overBudget ? Promise.race([ask(request, budget!.signal), overBudget]) : ask(request);
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          // 场面描写不经 AIBS，直接写进历史：在这里过一遍正文清洗（含夹在中文里的英文字段名，REPORT-8091-da90cb13 P2-1）。
          const raw = sanitizeAITextForDisplay(String(await askWithin(buildNarrationPrompt(contract, state, result, playerText, runtime, menuLabel)))
            .replace(/<think>[\s\S]*?<\/think>/gi, '')).trim();
          const issues = raw ? acceptable(contract, state, result, raw, runtime) : ['描写为空'];
          if (!issues.length) { noteSceneNarrative('scene_beat', raw, contract, state.beat, undefined, runtime); return { text: raw, by: 'model', problems }; }
          problems.push(...issues);
        } catch (error) {
          problems.push(`模型描写不可用：${String((error as Error)?.message || error).slice(0, 80)}`);
          break;
        }
      }
    } finally { clearTimeout(timer); }
  }
  return { text: templateNarration(contract, state, result, playerText, runtime), by: 'template', problems };
}

/**
 * 叙事来源日志：场面里模型写成、守卫放行的描写与闲聊回话（LCQ-NAR-001；夹英文另记 LCQ-NAR-002）。
 * 这两段提示词写在代码里（buildNarrationPrompt / controller 的闲聊指令），不经提示词面板，custom 恒为 false；模型名取 narrative 模块最近一次路由。
 * runtime（剧本模组进度）给了时，写出主角尚不自知的设定／功法词另记 LCQ-NAR-003。
 */
export function noteSceneNarrative(site: 'scene_beat' | 'scene_chat', text: string, contract: Contract, beat?: number, eventId?: string, runtime?: unknown): void {
  const route = lastModelRoute('narrative');
  recordNarrativeSource({
    site, path: 'sceneModule', triggers: [`scene:${contract.meta.id}`], moduleId: 'narrative',
    prompts: [{ id: site === 'scene_beat' ? 'sceneModule.narrateBeat' : 'sceneModule.chat', custom: false }],
    model: route?.model ?? null, provider: route?.provider ?? null, beat: beat ?? null, eventId,
    withheldTerms: undisclosedSelfFactTerms(runtime as Parameters<typeof undisclosedSelfFactTerms>[0]),
  }, text);
}

/** Carry terminal combat facts into subsequent ordinary turns; historical mentions remain allowed. */
export function closedSceneFacts(save: any): string[] {
  return readExt(save).history.slice(-3).flatMap(record => {
    const c = sceneContractById(record.contractId);
    if (!c) return [];
    return [...(c.rewardPolicy?.itemIds || []).map(id=>renderRefs(`战后已登记物品事实：{{itemDescription:${id}}}`,save.世界?.状态?.剧本模组)), ...(c.rewardPolicy?.itemIds?.length ? ["搜尸只能描写代码发放或搜刮回执中的物品；信件内容以物品定义为准，不追加未登记战利品。"] : []), ...(c.continuity?.facts || []), ...(c.narration?.outputChecks || []).filter(check => check.afterScene && evalExpr(check.when,c,record.state)).map(check => check.message)];
  });
}
export function closedSceneNarrativeProblems(save: any, text: string): string[] {
  text = stripSpeakerMarks(text);
  return readExt(save).history.slice(-3).flatMap(record => {
    const c = sceneContractById(record.contractId);
    return c ? [...(c.continuity?.checks || []).flatMap(check=>(check.forbiddenNarration || []).filter(word=>word && text.includes(word)).map(()=>check.requirement)), ...(c.narration?.outputChecks || []).filter(check => check.afterScene && evalExpr(check.when,c,record.state) && new RegExp(check.pattern).test(text)).map(check => check.message)] : [];
  });
}
