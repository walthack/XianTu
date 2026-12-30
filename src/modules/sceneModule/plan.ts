import {evalExpr} from './conditions';
import {assistModifier} from './assist';
import {GAME_NUMBERS,turnMenuConfig} from './numbers';
import {goalModifierRule,levelModifier} from './levels';
// 玩家行动：识别层提议的校验（只许白名单），以及落地、定价、预览（只读，不改状态）。

import { isPresent, partyOf, playerParty, trackInfo, trackStep } from './queries';
import { isDowned, lockedBy, statusMode, statusRollModifier } from './statuses';
import { oddsFor, resolveSettings, rollMode, type ResolvedSettings, type RollMode } from './tiers';
import { MAGNITUDES } from './types';
import type { ActionPlan, CombatMove, Contract, ElementDef, GoalDef, MoveGoalType, PlanLever, SceneContext, SceneState, TierId, VerbDef } from './types';

const BANNED_KEYS = /^(difficulty|dc|result|outcome|tier|roll|modifier|damage|success|total)$/i;

/** 战斗场面没写 goals[] 时的默认目标集（只有定价基准，没有任何胜负、拍数门槛）。 */
export const DEFAULT_COMBAT_GOALS: GoalDef[] = [
  { id: 'attack', label: '进攻', type: 'push', get baseDifficulty(){return GAME_NUMBERS.combat.baselineDc;} },
  {
    id: 'guard', label: '掩护', type: 'support', get baseDifficulty(){return GAME_NUMBERS.combat.baselineDc;},
    onSuccess: { tagOn: 'allies', tag: { id: 'guarded', label: '受掩护', on: 'player_side', get durationBeats(){return GAME_NUMBERS.combat.guard.durationBeats;}, effect: { get defenseBonus(){return GAME_NUMBERS.combat.guard.defenseBonus;} } } },
  },
];

/** 战中疗伤目标：所有战斗场面都有，参数读 combat.heal。 */
export function healGoal(): GoalDef | undefined {
  const h = (GAME_NUMBERS.combat as any).heal;
  return h ? { id: h.goalId, label: h.label, aliases: h.aliases, type: 'support', baseDifficulty: h.baseDifficulty, heal: true } : undefined;
}

export function goalsOf(contract: Contract): GoalDef[] {
  const base = contract.goals?.length ? contract.goals : contract.meta.scene.kind === 'combat' ? DEFAULT_COMBAT_GOALS : [];
  // 点招的通用防御复用内核的掩护效果，避免把任意剧情 support 当作防御。
  const guard = DEFAULT_COMBAT_GOALS.find(goal => goal.id === 'guard');
  const available = contract.meta.playMode === 'turn_menu' && guard && !base.some(g => g.id === guard.id) ? [...base, guard] : base;
  const heal = contract.meta.scene.kind === 'combat' ? healGoal() : undefined;
  return heal && !available.some(g => g.id === heal.id) ? [...available, heal] : available;
}

export const goalOf = (contract: Contract, id: string): GoalDef | undefined => goalsOf(contract).find(g => g.id === id);
const compact = (value: string): string => String(value || '').normalize('NFKC').replace(/\s+/g, '');
const CLAUSE_BREAK = /[，,。.！!？?；;：:“”"「」『』\n]/;
const UNCLEAR = /[？?]|(?:吗|呢)\s*$|如果|要是|假如|倘若|若是|要不要|是不是|并不是|并没有|才怪|不(?:要|用|会|能|想|肯|愿)|别|没(?:有|打算)/;

/** 依据所在分句本身要是肯定句（不是问句、假设、转述或否定）。 */
function clauseIsAffirmative(playerText: string, evidence: string, isUnclear: (text: string) => boolean): boolean {
  const hay = compact(playerText);
  const needle = compact(evidence);
  const start = hay.indexOf(needle);
  if (start < 0) return false;
  let from = start;
  while (from > 0 && !CLAUSE_BREAK.test(hay[from - 1])) from -= 1;
  let to = start + needle.length;
  while (to < hay.length && !CLAUSE_BREAK.test(hay[to])) to += 1;
  while (to < hay.length && /[？?！!。.]/.test(hay[to])) to += 1;
  return !isUnclear(hay.slice(from, to));
}

export interface ProposalResult {
  plan: ActionPlan | null;
  dropped: string[];
}

/**
 * 识别层（模型或规则）的提议 → 合法的行动计划。
 * 出现数字、难度、结果之类的字段整份丢弃；目标、要素、动词必须在白名单内；证据必须是玩家原话的子串且所在分句为肯定句。
 */
export function validateProposal(
  contract: Contract,
  state: SceneState,
  raw: any,
  playerText: string,
  settings: ResolvedSettings = resolveSettings(contract.settings),
  isUnclear: (text: string) => boolean = text => UNCLEAR.test(text),
): ProposalResult {
  const dropped: string[] = [];
  if (!raw || typeof raw !== 'object') return { plan: null, dropped: ['提议为空'] };
  const banned = Object.keys(raw).concat(Object.keys(raw.claim || {})).find(key => BANNED_KEYS.test(key));
  if (banned) return { plan: null, dropped: [`提议里出现了结算字段“${banned}”，整份丢弃`] };
  const goal = goalOf(contract, String(raw.goal || ''));
  if (goal && ((goal.availability?.fromBeat || 1) > state.beat || (goal.availability?.untilBeat ?? Infinity) < state.beat)) return { plan:null, dropped:['该目标不在当前阶段'] };
  if (!goal) return { plan: null, dropped: [`目标“${raw.goal}”不在本场目标里`] };
  if(goal.when&&!evalExpr(goal.when,contract,state))return {plan:null,dropped:['该目标的前置条件尚未成立']};
  const claim = raw.claim || raw;
  const magnitude = Math.min(3, Math.max(1, Math.round(Number(claim.magnitude) || 1))) as 1 | 2 | 3;
  const scope = ['single', 'group', 'all'].includes(claim.scope) ? claim.scope : 'single';
  const targets: string[] = [];
  for (const id of Array.isArray(claim.targets) ? claim.targets : []) {
    const party = partyOf(contract, String(id));
    if (!party) dropped.push(`目标“${id}”不在本场参与方里`);
    else if (goal.targetIds&&!goal.targetIds.includes(party.id)) dropped.push(`目标${party.id}不属于本目标的作用对象`);
    else if (!targets.includes(party.id)) targets.push(party.id);
  }
  if(goal.targetIds && (goal.type||'push')==='push' && !targets.length)return {plan:null,dropped:[...dropped,'没有属于该目标的合法作用对象']};
  const levers: PlanLever[] = [];
  for (const item of Array.isArray(raw.levers) ? raw.levers : []) {
    const element = contract.elements?.find(e => e.id === item?.element);
    const verb = element?.verbs?.find(v => v.id === item?.verb);
    if (!element || !verb) {
      dropped.push(`杠杆“${item?.element}/${item?.verb}”不在要素白名单里`);
      continue;
    }
    if (!item.evidence || compact(item.evidence).length < 2 || !compact(playerText).includes(compact(item.evidence))) {
      dropped.push(`杠杆“${element.label}”的依据不是玩家原话`);
      continue;
    }
    if (!clauseIsAffirmative(playerText, item.evidence, isUnclear)) {
      dropped.push(`杠杆“${element.label}”所在分句是问句、假设或否定`);
      continue;
    }
    if (element.actionPattern && !new RegExp(element.actionPattern).test(playerText)) { dropped.push(`杠杆“${element.label}”没有对应主动行为`); continue; }
    if (levers.some(l => l.element === element.id)) continue;
    if (levers.length >= settings.pricing.leverMax) {
      dropped.push(`杠杆“${element.label}”超出每拍 ${settings.pricing.leverMax} 个的上限`);
      continue;
    }
    levers.push({ element: element.id, verb: verb.id, evidence: String(item.evidence) });
  }
  const cash = (Array.isArray(raw.cash) ? raw.cash : []).map(String).filter((id: string) => state.tags.some(tag => tag.id === id));
  return { plan: { goal: goal.id, magnitude, scope, targets, levers, cash, text: playerText }, dropped };
}

// ---------- 直接交一手（点选，不经识别层） ----------

/** 「直接交一手」的单子：界面点出来的一手，字段就是 ActionPlan 加防连点的 beat、疗伤用的 itemId、显示用的 label。 */
export interface MoveSlip {
  formatVersion: 1;
  /** 这一手交给第几拍；对不上当前拍就拒收。 */
  beat: number;
  goal: string;
  targets?: string[];
  magnitude?: 1 | 2 | 3;
  scope?: 'single' | 'group' | 'all';
  levers?: Array<{ element: string; verb: string }>;
  cash?: string[];
  /** 战中疗伤用哪样药（背包物品 id）。 */
  itemId?: string;
  /** 只用来显示（战报、回看），不当玩家原话。 */
  label?: string;
  /** 回合制点招：出的是四招里的哪一招（state.turn.moves 的 id）。写了它，目标要和那一招对得上，出几分力按那一招的档位。 */
  move?: string;
}
/** 收场选项也走点选。 */
export interface ChoiceSlip { formatVersion: 1; choiceId: string }
export type MoveRejectCode = 'no_active_battle' | 'bad_format' | 'stale_beat' | 'unknown_goal' | 'goal_unavailable' | 'bad_target' | 'bad_lever' | 'bad_item' | 'bad_choice' | 'mode_mismatch' | 'bad_move';

// ---------- 回合制点招：一招的档位、次数、熟练修正（数值全在 combat.turnMenu） ----------

export type MoveProfile = { magnitude: number; difficultyShift: number; qiCostRatio: number; usesPerBattle: number };

/** 这一手出的是四招里的哪一招、用哪一档；不是回合制的场面、或这一手不是点招，都是 undefined。 */
export function turnMoveOf(state: SceneState, id: string | undefined): { move: CombatMove; profile: MoveProfile } | undefined {
  const move = id === undefined ? undefined : state.turn?.moves.find(row => row.id === id);
  const profile = move && (turnMenuConfig().profiles as Record<string, MoveProfile | undefined>)[move.profile];
  return move && profile ? { move, profile } : undefined;
}

/** 这一招本场已经出过几次。 */
export const moveUseCount = (state: SceneState, id: string): number => (state.turn?.used || []).filter(used => used === id).length;

/** 这一招本场的次数用完了没有（档位的 usesPerBattle 不设＝不限）。 */
export function moveSpent(state: SceneState, id: string): boolean {
  const limit = turnMoveOf(state, id)?.profile.usesPerBattle;
  return !!limit && moveUseCount(state, id) >= limit;
}

/** 熟练修正：熟练度每满 step 加 perStep，至多 cap（combat.turnMenu.proficiency）。没有熟练度的招（补位招、场合招）不出这一项。 */
export function proficiencyBonus(proficiency: number | undefined): number | undefined {
  if (proficiency === undefined || !Number.isFinite(proficiency)) return undefined;
  const { step, perStep, cap } = turnMenuConfig().proficiency;
  return Math.min(cap, Math.floor(proficiency / step) * perStep);
}

export const goalTypeOf = (goal: GoalDef): MoveGoalType => goal.heal ? 'heal' : goal.type === 'support' ? 'support' : 'push';

/** 列菜单和验单共用同一个可选对象集合。 */
export function moveTargets(contract: Contract, state: SceneState, move: CombatMove, ctx?: Pick<SceneContext, 'catalog'>): string[] {
  const goal = goalOf(contract, move.goal);
  if (!goal || move.target === 'self' || goalTypeOf(goal) !== 'push') return [];
  return contract.parties.filter(party => {
    if (goal.targetIds ? !goal.targetIds.includes(party.id) : party.side !== 'opposed') return false;
    if (party.side === 'player_side' || !isPresent(state, party.id) || isDowned(state, contract, ctx, party.id)) return false;
    const [first] = party.tracks ?? [];
    const track = goal.track ?? first?.track ?? first?.id;
    const info = track && trackInfo(contract, party.id, track);
    return info && trackStep(state, party.id, info.id) < info.limit;
  }).map(party => party.id);
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every(item => typeof item === 'string');

/**
 * 单子 → 行动计划。不合规矩整张拒收（只回代号），不像 validateProposal 那样丢掉不合规矩的部分照打：
 * 菜单是代码列的，点出来的不合规矩是程序错了，改成别的打法会让玩家点的是甲、打出来是乙。
 * 不查原话（没有原话）；借的东西按「在不在、用没用完、对这个目标起不起作用」查。itemId 要查背包，由 host 查。
 */
export function validateMove(contract: Contract, state: SceneState, slip: MoveSlip, ctx: SceneContext): { plan: ActionPlan } | { code: MoveRejectCode } {
  const s = slip as Partial<MoveSlip> | null;
  if (!s || typeof s !== 'object' || s.formatVersion !== 1 || !Number.isInteger(s.beat) || typeof s.goal !== 'string' || !s.goal
    || (s.magnitude !== undefined && !(MAGNITUDES as readonly number[]).includes(s.magnitude))
    || (s.scope !== undefined && !['single', 'group', 'all'].includes(s.scope))
    || (s.targets !== undefined && !isStringList(s.targets))
    || (s.cash !== undefined && !isStringList(s.cash))
    || (s.levers !== undefined && !(Array.isArray(s.levers) && s.levers.every(l => l && typeof l.element === 'string' && typeof l.verb === 'string')))
    || (s.itemId !== undefined && typeof s.itemId !== 'string')
    || (s.label !== undefined && typeof s.label !== 'string')
    || (s.move !== undefined && typeof s.move !== 'string')) return { code: 'bad_format' };
  if (s.beat !== state.beat) return { code: 'stale_beat' };
  const goal = goalOf(contract, s.goal);
  if (!goal) return { code: 'unknown_goal' };
  if ((goal.availability?.fromBeat || 1) > state.beat || (goal.availability?.untilBeat ?? Infinity) < state.beat || (goal.when && !evalExpr(goal.when, contract, state, ctx))) return { code: 'goal_unavailable' };
  // 点招：那一招得在本场装好的四招里、目标对得上、出力档不许另写、每场次数没用完。
  const turn = s.move === undefined ? undefined : turnMoveOf(state, s.move);
  if (s.move !== undefined && (!turn || turn.move.goal !== goal.id || (s.magnitude !== undefined && s.magnitude !== turn.profile.magnitude) || moveSpent(state, s.move))) return { code: 'bad_move' };
  if (state.turn && !turn) return { code: 'bad_move' };
  const targets = [...new Set(s.targets || [])];
  if (turn) {
    const pool = moveTargets(contract, state, turn.move, ctx);
    const [first, ...more] = targets;
    const group = turn.move.target === 'group';
    if ((s.scope ?? 'single') !== (group ? 'group' : 'single')) return { code: 'bad_target' };
    if (turn.move.target === 'self') {
      if (targets.length) return { code: 'bad_target' };
    } else if (!first || (!group && more.length) || targets.some(id => !pool.includes(id))) {
      return { code: 'bad_target' };
    }
  }
  if (targets.some(id => !partyOf(contract, id) || !isPresent(state, id) || (goal.targetIds && !goal.targetIds.includes(id)))) return { code: 'bad_target' };
  if (goal.targetIds && (goal.type || 'push') === 'push' && !targets.length) return { code: 'bad_target' };
  const levers = s.levers || [], elementIds = levers.map(l => l.element), cash = s.cash || [];
  // 态势不在了的单子多半是过期的，规格没有单列代号，按格式不对拒收（只记日志）。
  if (cash.some(id => !state.tags.some(tag => tag.id === id))) return { code: 'bad_format' };
  if (levers.length > resolveSettings(contract.settings).pricing.leverMax || new Set(elementIds).size !== elementIds.length) return { code: 'bad_lever' };
  for (const [index, item] of levers.entries()) {
    const element = contract.elements?.find(e => e.id === item.element), verb = element?.verbs?.find(v => v.id === item.verb);
    if (!element || !verb || whyNotLanded(contract, state, ctx, element, verb, goal, elementIds, cash, elementIds.slice(0, index))) return { code: 'bad_lever' };
  }
  const [defaultMagnitude] = MAGNITUDES;
  const magnitude = turn ? turn.profile.magnitude as ActionPlan['magnitude'] : s.magnitude ?? defaultMagnitude;
  return { plan: { goal: goal.id, magnitude, scope: s.scope ?? 'single', targets, levers: levers.map(l => ({ element: l.element, verb: l.verb })), cash, text: '', ...(turn ? { move: turn.move.id } : {}) } };
}

// ---------- 原著锁 ----------

export function applyLocks(contract: Contract, plan: ActionPlan): { plan: ActionPlan; lock?: { id: string; reply: string; redirectTo?: string } } {
  const text = compact(plan.text || '');
  const hit = (contract.locks || []).find(lock => lock.matchHints.some(hint => text.includes(compact(hint))));
  if (!hit) return { plan };
  const redirected: ActionPlan = { ...plan };
  if (hit.redirectTo && goalOf(contract, hit.redirectTo)) redirected.goal = hit.redirectTo;
  return { plan: redirected, lock: { id: hit.id, reply: hit.reply, redirectTo: hit.redirectTo } };
}

// ---------- 落地与定价 ----------

export interface LeverEval {
  element: string;
  verb: string;
  label: string;
  elementKind: string;
  owner: string;
  power: number;
  ok: boolean;
  why?: string;
  creates?: string;
  related: boolean;
  oneShot: boolean;
}

export interface TargetEval {
  party: string;
  ref: string;
  track?: string;
  from: number;
  limit: number;
  claimed: number;
  realizable: number;
  blocked?: string;
  previewText?: string;
  clampText?: string;
}

export interface PlanEvaluation {
  plan: ActionPlan;
  goal: GoalDef;
  targets: TargetEval[];
  ignoredTargets: string[];
  levers: LeverEval[];
  cash: Array<{ tag: string; ok: boolean; bonus: number; why?: string }>;
  primary: string | null;
  difficulty: number;
  /** move＝点招那一档的难度增减（只有回合制点招的一手有）。 */
  difficultyParts: { base: number; premium: number; pressure: number; resistance: number; move?: number };
  modifier: number;
  /** proficiency＝点招那一招的熟练修正（只有带熟练度的招有）。 */
  modifierParts: { factors: number; levers: number; novelty: number; cash: number; status: number; assist: number; proficiency?: number };
  mode: RollMode;
  grounded: boolean;
  odds: Record<TierId, number>;
  noveltyKey: string | null;
}

export function evaluatePlan(contract: Contract, state: SceneState, planIn: ActionPlan, ctx: SceneContext): PlanEvaluation {
  const settings = resolveSettings(contract.settings);
  const goal = goalOf(contract, planIn.goal);
  if (!goal) throw new Error(`场面合同 ${contract.meta.id} 没有目标 ${planIn.goal}`);
  if(goal.when&&!evalExpr(goal.when,contract,state,ctx))throw Error('该目标的前置条件尚未成立');
  const player = playerParty(contract);
  const playerId = player?.id || '';
  const plan: ActionPlan = { ...planIn, levers: planIn.levers.slice(), targets: planIn.targets.slice() };
  const pushGoal = (goal.type || 'push') === 'push';
  const kind = contract.meta.scene.kind;
  const cap = settings.attentionCap[kind] || settings.attentionCap.custom;

  // ---- 目标 ----
  const ignoredTargets: string[] = [];
  let candidates: string[] = plan.targets.slice();
  if (plan.scope === 'all' && pushGoal) {
    candidates = contract.parties.filter(p => p.side === 'opposed' && isPresent(state, p.id)).map(p => p.id);
  }
  if(goal.targetIds)candidates=candidates.filter(id=>goal.targetIds!.includes(id));
  const range = !!cap.rangeClaim && (plan.scope === 'group' || plan.scope === 'all');
  if (!range && candidates.length > cap.primaryTargets) {
    for (const extra of candidates.slice(cap.primaryTargets)) ignoredTargets.push(`${partyOf(contract, extra)?.ref || extra}：超出一次行动 ${cap.primaryTargets} 个主目标的上限`);
    candidates = candidates.slice(0, cap.primaryTargets);
  }
  const targets: TargetEval[] = [];
  for (const id of candidates) {
    const party = partyOf(contract, id);
    if (!party || !isPresent(state, id)) {
      ignoredTargets.push(`${party?.ref || id}：不在场`);
      continue;
    }
    if (!pushGoal) {
      targets.push({ party: id, ref: party.ref, from: 0, limit: 0, claimed: 0, realizable: 0 });
      continue;
    }
    const protectedSide = party.protected || party.side === 'player_side';
    const trackId = goal.track || party.tracks?.[0]?.track || party.tracks?.[0]?.id;
    const info = trackId ? trackInfo(contract, id, trackId) : undefined;
    if (protectedSide && !settings.allowPlayerHarmAllies) {
      targets.push({ party: id, ref: party.ref, track: trackId, from: 0, limit: 0, claimed: plan.magnitude, realizable: 0, blocked: '受保护的同伴，主张被拦下' });
      continue;
    }
    if (!info) {
      ignoredTargets.push(`${party.ref}：没有可推进的轨道`);
      continue;
    }
    const from = trackStep(state, id, info.id);
    if (goal.maxTargetGroups && from >= info.limit) continue;
    if (goal.maxTargetGroups) {
      const group = party.actionGroup || party.id;
      const groups = new Set(targets.map(t => { const p = partyOf(contract,t.party); return p?.actionGroup || t.party; }));
      if (!groups.has(group) && groups.size >= goal.maxTargetGroups) {
        ignoredTargets.push(`${party.ref}：一次行动最多解决 ${goal.maxTargetGroups} 组`);continue;
      }
    }
    targets.push({
      party: id, ref: party.ref, track: info.id, from, limit: info.limit, claimed: plan.magnitude,
      realizable: Math.max(0, Math.min(plan.magnitude, info.limit - from)),
      previewText: info.ending?.previewText, clampText: info.ending?.clampText,
    });
  }
  const primary = targets.find(t => !t.blocked)?.party ?? targets[0]?.party ?? null;

  // ---- 杠杆 ----
  const levers: LeverEval[] = [];
  const planElementIds = plan.levers.map(l => l.element);
  for (const item of plan.levers) {
    const element = contract.elements?.find(e => e.id === item.element);
    const verb = element?.verbs?.find(v => v.id === item.verb);
    const owner = element?.owner || playerId;
    const base = {
      element: item.element, verb: item.verb, label: element?.label || item.element, elementKind: element?.kind || '',
      owner, power: verb?.power ?? 0, creates: verb?.creates, related: false,
      oneShot: element?.uses === 1,
    };
    const fail = (why: string): void => { levers.push({ ...base, ok: false, why }); };
    if (!element || !verb) { fail('要素或动词不存在'); continue; }
    base.related = !verb.goalTags?.length || verb.goalTags.includes(goal.id) || goal.type === 'support';
    if (levers.filter(l => l.ok).length >= settings.pricing.leverMax) { fail(`超出每拍 ${settings.pricing.leverMax} 个杠杆的上限`); continue; }
    const why = whyNotLanded(contract, state, ctx, element, verb, goal, planElementIds, plan.cash || [], levers.filter(l => l.ok).map(l => l.element));
    if (why) { fail(why); continue; }
    levers.push({ ...base, ok: true });
  }
  const okLevers = levers.filter(l => l.ok);
  const grounded = okLevers.length > 0;
  for (const target of targets) {
    const entry = partyOf(contract, target.party)?.tracks?.find(t => (t.track || t.id) === target.track);
    if (entry?.requiresLever?.length && !okLevers.some(l => entry.requiresLever!.includes(l.element))) {
      target.blocked = '这条轨道需要指定的有效要素'; target.realizable = 0;
    }
    if (!target.blocked && goal.completeOnSuccess) target.realizable = Math.max(0, target.limit - target.from);
  }


  // ---- 态势兑现 ----
  const cash = (plan.cash || []).map(tagId => {
    const tag = state.tags.find(t => t.id === tagId);
    if (!tag) return { tag: tagId, ok: false, bonus: 0, why: '这个态势已经不在了' };
    return { tag: tagId, ok: true, bonus: tag.effect.cash ?? settings.pricing.tagCash };
  });

  // ---- 难度与加值 ----
  // 幅度加价只按“这一下真能推进的步数”收：主张 3 步但轨道只剩 1 步，就按 1 步收；支援/防守类目标不收幅度加价。
  const primaryParty = primary ? partyOf(contract, primary) : undefined;
  const modifierRule=goalModifierRule(goal.modifierProfile);
  const pressure = contract.beats?.[state.beat - 1]?.pressure ?? 0;
  // 回合制点招的一手：那一档的难度增减、那一招的熟练修正各算一项；说话交上来的一手没有这两项。
  const turn = turnMoveOf(state, plan.move), proficiency = turn ? proficiencyBonus(turn.move.proficiency) : undefined;
  const difficultyParts: PlanEvaluation['difficultyParts'] = {
    base: goal.baseDifficulty,
    // 一举到底的目标（completeOnSuccess：成功就把目标推到头，与主张幅度无关）按配置的固定幅度收价，不因玩家说了“制服 / 拿下”多收。
    premium: pushGoal ? settings.pricing.premium[String(premiumMagnitude(goal.completeOnSuccess ? Math.min(plan.magnitude, settings.pricing.completeOnSuccessMagnitude) : plan.magnitude, targets))] ?? 0 : 0,
    pressure,
    resistance: pushGoal ? primaryParty?.resistance ?? 0 : 0,
    ...(turn ? { move: turn.profile.difficultyShift } : {}),
  };
  const plainDifficulty = difficultyParts.base + difficultyParts.premium + difficultyParts.pressure + difficultyParts.resistance;
  const difficulty = turn ? plainDifficulty + turn.profile.difficultyShift : plainDifficulty;
  const noveltyKey = grounded ? okLevers.map(l => `${l.element}:${l.verb}`).sort().join('+') : null;
  const leverSum = Math.min(settings.pricing.leverCap, okLevers.reduce((sum, l) => sum + l.power, 0));
  const levelOpponent = modifierRule.levelGap ? (pushGoal ? primary : contract.parties.find(p=>p.side==='opposed'&&isPresent(state,p.id)&&state.levels?.[p.id]!==undefined)?.id) : undefined;
  const profileFactors=modifierRule.factorProfile === 'scene' ? ctx.factors : ctx.factorProfiles?.[modifierRule.factorProfile];
  if (profileFactors === undefined || !Number.isFinite(profileFactors)) throw new Error(`缺少目标属性配置：${modifierRule.factorProfile}`);
  const modifierParts: PlanEvaluation['modifierParts'] = {
    factors: profileFactors + (state.levels && playerId && levelOpponent ? levelModifier(state.levels[playerId],state.levels[levelOpponent]) : 0),
    levers: leverSum,
    novelty: noveltyKey && !state.noveltySeen.includes(noveltyKey) ? settings.pricing.novelty : 0,
    cash: cash.reduce((sum, c) => sum + (c.ok ? c.bonus : 0), 0),
    status: playerId ? statusRollModifier(state, contract, ctx, playerId, 'action') : 0,
    assist: assistModifier(contract, state, ctx, 'action'),
    ...(proficiency === undefined ? {} : { proficiency }),
  };
  const plainModifier = modifierParts.factors + modifierParts.levers + modifierParts.novelty + modifierParts.cash + modifierParts.status + modifierParts.assist;
  const modifier = proficiency === undefined ? plainModifier : plainModifier + proficiency;

  // ---- 优势 / 劣势 ----
  const own = playerId ? statusMode(state, contract, ctx, playerId, 'action') : { advantage: false, disadvantage: false };
  const cashAdvantage = (plan.cash || []).some(id => state.tags.find(t => t.id === id)?.effect.advantage);
  const leverAdvantage = okLevers.length >= 2 && okLevers.some(l => l.related);
  const mode = rollMode(own.advantage || cashAdvantage || leverAdvantage, own.disadvantage);
  const odds = oddsFor({ modifier, difficulty, grounded, mode }, settings);

  return {
    plan, goal, targets, ignoredTargets, levers, cash, primary, difficulty, difficultyParts, modifier, modifierParts,
    mode, grounded, odds, noveltyKey,
  };
}

function whyNotLanded(
  contract: Contract, state: SceneState, ctx: SceneContext, element: ElementDef, verb: VerbDef, goal: GoalDef,
  planElementIds: string[], cashTags: string[], landedElements: string[],
): string | null {
  const av = element.availability;
  if (av?.fromBeat !== undefined && state.beat < av.fromBeat) return `第 ${av.fromBeat} 拍起才可用`;
  if (av?.untilBeat !== undefined && state.beat > av.untilBeat) return '已过了可用的拍';
  if (element.uses !== undefined && element.uses !== null && (state.leverUses[element.id] || 0) >= element.uses) return '已经用掉了';
  const owner = element.owner || playerParty(contract)?.id || '';
  if (owner) {
    if (!isPresent(state, owner)) return '使用者不在场';
    if (isDowned(state, contract, ctx, owner)) return '使用者已倒下';
    if (lockedBy(state, contract, ctx, owner, element)) return '被当前状态锁住（如兵器脱手）';
  }
  for (const other of Array.isArray(element.excludes) ? element.excludes : []) {
    if (landedElements.includes(other) || (state.leverUses[other] || 0) > 0) return `与“${contract.elements?.find(e => e.id === other)?.label || other}”互斥`;
  }
  if (verb.goalTags?.length && !verb.goalTags.includes(goal.id) && goal.type !== 'support') {
    return '这个动词对本次目标不起作用';
  }
  for (const need of Array.isArray(verb.requires) ? verb.requires : []) {
    const [kind, ref] = need.split(':');
    if (kind === 'tag') {
      if (!state.tags.some(tag => tag.id === ref) && !cashTags.includes(ref)) return `需要先铺好“${contract.tags?.find(t => t.id === ref)?.label || ref}”`;
    } else if (kind === 'lever') {
      if (!planElementIds.includes(ref)) return `需要同时用到“${contract.elements?.find(e => e.id === ref)?.label || ref}”`;
    } else if (kind === 'present') {
      if (!isPresent(state, ref)) return `需要“${partyOf(contract, ref)?.ref || ref}”在场`;
    } else return `前置条件“${need}”无法识别`;
  }
  return null;
}

/** 幅度加价用的步数：主张幅度与未被拦下的目标里最多能兑现的步数取小（没有可兑现的目标就是 0）。 */
export function premiumMagnitude(magnitude: number, targets: Array<{ realizable: number; blocked?: string }>): number {
  const realizable = targets.filter(t => !t.blocked).reduce((max, t) => Math.max(max, t.realizable), 0);
  return Math.max(0, Math.min(magnitude, realizable));
}
