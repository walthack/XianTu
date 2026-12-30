/**
 * 8095 切片 · 服务端数据入口（Node 专用；独立 Webpack 构建的入口，测试经 jiti 直读）。
 *
 * 单向只读主仓：内置关（BUILTIN_SCENARIO_MODS，沿用 builtins/index.ts 的物化顺序，不二次拼包）、轨道与合同（canonRail）、
 * 内容包目录（CONTENT_PACKS／NATION_LINES／packText）、角色总表版本、地点表、四档判定（sceneModule/tiers）。
 * 切片自己的范围、场面增量、展示、热区、参数与试验约束全部在 mod-kit 的 JSON 里，这里不写任何事件或地点 id。
 *
 * createSliceSource 建一份只读索引并做接管前校验：缺关、缺必需角色、真实事件不是恰好命中一次、声明为轨道拍却不在轨道或没有合同、
 * 约束表不合格、角色提示缺失，任何一项都抛错（拒绝接管）。不注册内容包、不写 catalog、不触碰主游戏运行时。
 */
import { createHash } from 'node:crypto';
import { BUILTIN_SCENARIO_MODS, BUILTIN_VERSION } from '@/modules/scenarioMods/builtins';
import { CONTENT_PACKS, NATION_LINES, packText } from '@/modules/contentPacks';
import { CANON_RAIL_PROFILES, getCanonRailContract, getCanonRailProfile } from '@/modules/scenarioMods/canonRail';
import { REGISTRY_VERSION, getRegistryCanonicalId, getRegistryNamesById } from '@/modules/scenarioMods/characterResolver';
import { BONDED_TERM_RE } from '@/modules/scenarioMods/relationStanding';
import { canonicalLocationId } from '@/modules/scenarioMods/travel/locationIds';
import { GAME_NUMBERS } from '@/modules/sceneModule/numbers';
import { variantSpecOf, type FreeActionConfig } from '@/modules/scenarioMods/freeAction/config';
import { tierAffinityDelta } from '@/modules/scenarioMods/affinityTier';
import { affinityBandLabel, affinityBandOf, applyDirectionalBounds, bandCheckModifier, type AffinityBandId } from '@/modules/scenarioMods/characterPhases';
import { AFFINITY_MAX, AFFINITY_MIN, AFFINITY_TIERS } from '@/modules/scenarioMods/affinityLadder';
import { resolveCheck, resolveSettings } from '@/modules/sceneModule/tiers';
import type { ScenarioMod } from '@/modules/scenarioMods/schema';
import locationsJson from '../../../mod-kit/entity-catalog/locations.json';
import constraintsJson from '../../../mod-kit/npc-constraints.json';
import inspectJson from '../../../mod-kit/slice8095/inspect.json';
import presentationJson from '../../../mod-kit/slice8095/presentation.json';
import scenesJson from '../../../mod-kit/slice8095/scenes.json';
import scopeJson from '../../../mod-kit/slice8095/scope.json';
import tuningJson from '../../../mod-kit/slice8095/tuning.json';
import { buildSliceMap, type LocationEntry, type LocationException, type MapConfig, type NationDef, type SliceMap } from './map';
import {
  activeConstraints, findForbiddenText, projectForJudge, projectForWriter, sanitizeConstraintTable, strictestBoundary,
  type ActiveConstraint, type ConstraintTable, type Names, type Snapshot,
} from './npcConstraints';
import { buildSaveView, cardLine, personaLine, projectAct, type ActProjection, type CastMember, type PersonaInput, type SaveViewInput } from './projection';

export * as npcConstraints from './npcConstraints';
export * as sliceMap from './map';
export * as projection from './projection';

type SourceKind = 'rail' | 'event' | 'affair' | 'continuation' | 'fixture';
interface ScopeAct {
  id: string; sourceKind: SourceKind; modId: string; eventId: string | null; affairId?: string; contextFrom: string | null;
  presentIds: string[]; private: boolean | null; nodeId: string | null;
  sceneRef: { scene: string; stage: number }; presentationRef: string; inspectRef: string; assetRefs: string[]; tuningRef: string;
}
interface ScopeScene { id: string; kind: string; lineId: string; locationId: string; entry: 'city' | 'more'; cast: CastMember[]; acts: ScopeAct[] }
type Json = Record<string, unknown>;

const SCOPE = scopeJson as unknown as { version: number; scenes: ScopeScene[] };
const SCENES = scenesJson as unknown as Record<string, Json & { npc: string; stages: Json[]; others?: Array<Json & { id: string }>; personaKey?: string }>;
const PRESENT = presentationJson as unknown as {
  map: MapConfig; locationExceptions: LocationException[]; nations: NationDef[]; decorRoutes: unknown[]; city: Record<string, Json>; locationBrief: Record<string, string>;
  art: Record<string, Json & { bg?: unknown[]; node?: unknown[]; next?: unknown[]; threat?: Record<string, Json> }>; factions: Json; exprs: string[]; people: Record<string, Json>; cast: Record<string, { who: Array<{ id: string; main: boolean }> }>; threat?: Json; timeOfDay?: Json;
  stageText: { goal: Record<string, { arc: string; step: string[] }>; intro: Record<string, unknown[]>; topics: Record<string, unknown[]>; cast: Record<string, { env?: Json; who?: Array<Json & { id: string }> }>; people: Record<string, Json> };
};
const INSPECT = inspectJson as unknown as { alphaMin: number; canvas: Json; tiers: string[]; humanoid: Json; chars: Record<string, Json>; scenes: Record<string, { stages?: unknown[]; hotspots?: Array<Json & { when?: { stages?: number[] } }> }> };
/** 切片调参表的一份：纯数值与策略值都在 mod-kit/slice8095/tuning.json，预告与结算读同一份。 */
export interface SliceTuning {
  tiers: Json; heroMods: Record<string, number>; inputMax: number; presentation?: Json;
  judge: { protocol: number; retryBudget: number; sameRouteAttempts: number; numPredict: number; maxReadings: number; actsMax: number; effectsMax: number };
  communication: { spellCost: number; spellTurns: number };
  /** stepZones：交手时预告的补步最多跨几区；moveZones：自己一手挪步最多走几区。 */
  reach: { voiceZones: number; privateZones: number; stepZones: number; moveZones: number };
  /** 战场数值：交手与腾挪的基础难度、伤害倍率（失衡增伤、大成功）、状态时长上限、险情每拍的伤害、
   *  死气倒冲（qiBacklash：超出稳妥分量的每点折多少气血 hpRatio、没做成时的倍数 failMult、超出多少算重 heavyOver、轻重两档各损几层经脉）。 */
  battle: {
    qi: { safeFloor: number; capLoss: number; overFraction: number; meridianMax: number; hpFloor: number; release: Record<string, number>; power: number };
    alliesHpRatio: number; damage: Record<string, number>; hitMaxRatio: number; dc: { combat: number; maneuver: number }; damageUp: { offBalance: number; great: number }; ttlMax: number; statusTtlMax: number; hazardDamage: number; qiBacklash: { hpRatio: number; failMult: number; heavyOver: number; meridianLight: number; meridianHeavy: number } };
  pursuit: { counter: number; expose: number; hpFloor: number };
  window: {
    ambush: { hpLoss: { none: number; warn: number; pre_fortify: number } };
    assault: { hpLoss: { none: number; pass_neutral: number; guards_intact: number }; dc: number; standdownDc: number; failHalf: number };
  };
  social: { verifyDelaySlots: number; critFailAffinity: number; exposedLieAffinity: number };
  /** 按人物的态度档：只看当前好感值。tiers 由低到高，首档没有下限，其余取「≥ min」；cap＝这一窗口内的好感上限（超出作废）。 */
  attitude?: Record<string, { cap: number; tiers: { key: string; label: string; min?: number }[] }>;
  /** 主库自由行动的只读投影（第三批甲）：variants＝切片的 e_variant → 主库「类.变体」；damageFacts＝许伤害落账的事实档；captureFacts＝算「擒住」的事实档。整段撤掉＝不用投影。 */
  freeAction?: { variants: Record<string, string>; damageFacts: string[]; captureFacts: string[] };
}
const TUNING = tuningJson as unknown as Record<string, SliceTuning>;
/** 调参表校验：缺项、不是正整数、策略值不在闭集内，一律拒绝接管（不拿代码里的默认值顶上）。 */
export function validateTuning(t: SliceTuning | undefined, ref = 'default'): string[] {
  const bad: string[] = [], int = (v: unknown, min: number) => Number.isInteger(v) && (v as number) >= min;
  const need = (ok: boolean, what: string) => { if (!ok) bad.push(`调参表 ${ref}：${what}`); };
  if (!t) return [`调参表 ${ref}：缺失`];
  for (const k of ['protocol', 'numPredict', 'maxReadings', 'actsMax', 'effectsMax'] as const) need(int(t.judge?.[k], 1), `judge.${k} 须是正整数`);
  need(int(t.judge?.sameRouteAttempts, 2) && t.judge.sameRouteAttempts <= t.judge.retryBudget, '同路次数须在重试预算内');
  need(int(t.reach?.voiceZones, 0) && int(t.reach?.privateZones, 0), '声音和传音距离须是非负整数');
  need(int(t.communication?.spellCost, 1) && int(t.communication?.spellTurns, 1), '施术消耗和时长须是正整数');
  need(int(t.inputMax, 1), 'inputMax 须是正整数');
  need(int(t.judge?.retryBudget, 2), 'judge.retryBudget 须是不小于 2 的整数（至少自动重试一次）');
  need(int(t.reach?.stepZones, 0), 'reach.stepZones 须是非负整数');
  need(int(t.reach?.moveZones, 1), 'reach.moveZones 须是正整数');
  need(['light','mid','heavy'].every(k => int(t.battle?.damage?.[k], 0)) && t.battle.hitMaxRatio > 0 && t.battle.hitMaxRatio <= 1, '伤害数值或上限不合法');
  need(int(t.battle?.dc?.combat, 1) && int(t.battle?.dc?.maneuver, 1), 'battle.dc 的 combat、maneuver 须是正整数');
  const mul = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 1;
  need(mul(t.battle?.damageUp?.offBalance) && mul(t.battle?.damageUp?.great), 'battle.damageUp 的 offBalance、great 须是不小于 1 的数');
  need(int(t.social?.verifyDelaySlots, 1), 'social.verifyDelaySlots 须是正整数');
  for (const [who, a] of Object.entries(t.attitude || {}))
    need(Number.isInteger(a.cap) && a.tiers?.length > 0 && a.tiers.every((x, i) => x.key && x.label && (i ? Number.isInteger(x.min) && (i < 2 || x.min! > a.tiers[i - 1].min!) : x.min === undefined)) && a.cap >= a.tiers.at(-1)!.min!,
      `attitude.${who} 的档位下限须由低到高、首档不设下限，上限不低于最高档下限`);
  need(Number.isFinite(t.battle?.alliesHpRatio) && t.battle.alliesHpRatio > 0 && t.battle.alliesHpRatio <= 1, 'battle.alliesHpRatio 须在 (0, 1] 内');
  need(int(t.battle?.ttlMax, 1), 'battle.ttlMax 须是正整数');
  need(int(t.battle?.statusTtlMax, 1), 'battle.statusTtlMax 须是正整数');
  need(int(t.battle?.hazardDamage, 0), 'battle.hazardDamage 须是非负整数');
  const qi = t.battle?.qi;
  const fraction = (v: number) => Number.isFinite(v) && v > 0 && v <= 1;
  need(int(qi?.safeFloor, 0) && int(qi?.capLoss, 0) && int(qi?.meridianMax, 1) && int(qi?.hpFloor, 1), 'battle.qi 的稳妥下限、损失和经脉、气血界值须为有效整数');
  need(fraction(qi?.overFraction) && ['quarter','half','all'].every(k => fraction(qi?.release?.[k])) && Number.isFinite(qi?.power) && qi.power >= 0, 'battle.qi 的吸纳、释放比例或威力倍率非法');
  const qb = t.battle?.qiBacklash;
  need(typeof qb?.hpRatio === 'number' && Number.isFinite(qb.hpRatio) && qb.hpRatio >= 0 && mul(qb?.failMult) && int(qb?.heavyOver, 0) && int(qb?.meridianLight, 0) && int(qb?.meridianHeavy, 0), 'battle.qiBacklash 的 hpRatio 须是非负数、failMult 须是不小于 1 的数、heavyOver、meridianLight、meridianHeavy 须是非负整数');
  need(int(t.pursuit?.counter, 0) && int(t.pursuit?.expose, 0) && int(t.pursuit?.hpFloor, 1), 'pursuit 的 counter、expose、hpFloor 须是整数');
  need(int(t.social?.exposedLieAffinity, 0), 'social.exposedLieAffinity 须是非负整数');
  need(int(t.social?.critFailAffinity, 0), 'social.critFailAffinity 须是非负整数');
  const amb = t.window?.ambush?.hpLoss, assault = t.window?.assault, loss = assault?.hpLoss;
  need(int(amb?.none, 1) && int(amb?.warn, 1) && amb.none > amb.warn && amb.pre_fortify === 0, 'window.ambush.hpLoss 须递减至免伤');
  need(int(loss?.none, 1) && int(loss?.pass_neutral, 1) && int(loss?.guards_intact, 0) &&
    loss.none > loss.pass_neutral && loss.pass_neutral > loss.guards_intact, 'window.assault.hpLoss 须为递减的非负整数');
  need(int(assault?.dc, 1) && int(assault?.standdownDc, 1) && assault.dc > assault.standdownDc, 'window.assault 按兵难度须低于通常难度，均为正整数');
  need(typeof assault?.failHalf === 'number' && assault.failHalf > 0 && assault.failHalf < 1, 'window.assault.failHalf 须在 0 与 1 之间');
  if (t.freeAction !== undefined) {
    const f = t.freeAction, words = (v: unknown) => Array.isArray(v) && v.every(x => typeof x === 'string' && !!x);
    need(!!f && typeof f.variants === 'object' && !Array.isArray(f.variants) && Object.values(f.variants || {}).every(v => typeof v === 'string' && /^\w+\.\w+$/.test(v)), 'freeAction.variants 须是「切片变体 → 主库 类.变体」的表');
    need(words(f?.damageFacts) && words(f?.captureFacts), 'freeAction 的 damageFacts、captureFacts 须是事实档名的数组');
  }
  return bad;
}
const LOCATIONS = (locationsJson as unknown as { entries: LocationEntry[] }).entries;

const SOURCE_LABEL: Record<SourceKind, string> = { rail: '真实拍', event: '真实拍', affair: '真实城务', continuation: '续幕', fixture: '连续因果补测桩' };
const REAL_KINDS: SourceKind[] = ['rail', 'event'];
const TIER_OUT = { great_success: 'great', success: 'success', failure: 'fail', critical_failure: 'crit_fail' } as const;
export type SliceTier = typeof TIER_OUT[keyof typeof TIER_OUT];

/** 投影里的一个变体：只有定义（类别、变体、目标及物品要求、判定类别、四档事实表、该变体自己的保护降档），没有难度、好感点与结果系数。 */
export interface FreeActionVariant {
  key: string; actionClass: string; variant: string; label: string; kind: string;
  target: 'person' | 'none'; needsItem: boolean; itemTags: string[];
  facts: Record<SliceTier, string>; protectedCap: Record<string, string>;
}
/**
 * 主库自由行动定义的只读投影：主库已启用 ∩ 切片支持（support＝调参表的 freeAction.variants）。本幕许可由引擎按幕再筛。
 * · 只收主库走判定、有四档事实表、且不带主库专属落账（effect 为 none）的变体：停用的（捆绑）与切片没有接入其落账的（夺元）即使写进支持表也不收。
 * · 四档按 TIER_OUT 的键反查主库事实表，所以不会出现 partial／perfect；难度、好感基础点、结果系数都不取——切片保留自己的结算。
 * · 亲近类只取分类与边界（类名、变体名与称呼），不带主库的关系表、门槛与反应效果，也不能成为可执行的变体。
 */
export function projectFreeAction(support: Record<string, string>, cfg: FreeActionConfig = GAME_NUMBERS.freeAction as unknown as FreeActionConfig) {
  const variants: Record<string, FreeActionVariant> = {};
  const BOUNDARY = 'intimate';
  for (const key of Object.keys(support).sort()) {
    const [actionClass, variant] = support[key].split('.');
    const spec = cfg.enabled && actionClass !== BOUNDARY ? variantSpecOf(actionClass, variant, cfg) : undefined;
    if (!spec || !spec.enabled || spec.route !== 'judge' || spec.effect !== 'none' || !spec.npcOutcomes) continue;
    const table = spec.npcOutcomes;
    variants[key] = {
      key, actionClass, variant, label: spec.label, kind: String(spec.kind || ''),
      target: spec.target === 'none' ? 'none' : 'person', needsItem: spec.needsItem === true, itemTags: [...(spec.itemTags || [])],
      facts: Object.fromEntries(Object.entries(TIER_OUT).map(([main, tier]) => [tier, table[main as keyof typeof TIER_OUT]])) as Record<SliceTier, string>,
      protectedCap: { ...(spec.protectedCap || {}) },
    };
  }
  const cls = cfg.classes[BOUNDARY];
  const intimate = {
    actionClass: BOUNDARY, label: cls?.label || '', license: false as const,
    variants: Object.keys(cls?.variants || {}).map(v => variantSpecOf(BOUNDARY, v, cfg)!).filter(x => cfg.enabled && x.enabled).map(x => ({ variant: x.variant, label: x.label })),
  };
  return { support: Object.keys(support).sort(), variants, intimate, digest: short(JSON.stringify([variants, intimate])) };
}
export type FreeActionProjection = ReturnType<typeof projectFreeAction>;

const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
const short = (text: string): string => sha(text).slice(0, 16);
const atStage = (value: unknown, stage: number): unknown => (Array.isArray(value) ? value[Math.min(stage, value.length - 1)] ?? null : value ?? null);

export interface SliceSourceOptions {
  /** 服务端角色提示（部署区只读输入；按场景的 personaKey 取）。测试传合成哨兵。 */
  personas?: Record<string, PersonaInput>;
  /** 构建信息：只进 version 投影。 */
  build?: { sha?: string; builtAt?: string };
  /** 主库自由行动定义（缺省读 GAME_NUMBERS.freeAction）。测试传改过的副本，核对投影摘要进发布摘要。 */
  freeActionConfig?: FreeActionConfig;
}

/** 校验范围表并返回问题清单（空＝可接管）。 */
export function validateScope(mods: readonly ScenarioMod[], scenes = SCENES): string[] {
  const bad: string[] = [];
  const modById = new Map(mods.map(m => [m.manifest.id, m]));
  const sceneIds = new Set<string>(), actIds = new Set<string>();
  for (const sc of SCOPE.scenes) {
    if (sceneIds.has(sc.id)) bad.push(`场 id 重复：${sc.id}`);
    sceneIds.add(sc.id);
    if (!NATION_LINES.some(l => l.lineId === sc.lineId)) bad.push(`${sc.id}：国家线 ${sc.lineId} 不在主仓注册表里`);
    if (!LOCATIONS.some(e => e.definition?.id === canonicalLocationId(sc.locationId))) bad.push(`${sc.id}：入口地点不在主仓地点表里`);
    if (!PRESENT.city[sc.locationId]) bad.push(`${sc.id}：入口地点没有城内图`);
    const data = scenes[sc.id];
    if (!data) { bad.push(`${sc.id}：缺场面数据`); continue; }
    if (data.aidChoice) {
      const choice = data.aidChoice as { stage: number; minTier: string; options: { id: string }[] };
      const presets = data.presets as { band: string }[];
      const tracks = (data.tracks as { list: { key: string; requires?: string[]; stages?: number[] }[] })?.list || [];
      const next = (data.tracks as { next?: Record<string, { line?: string; dm?: string; night?: string }> })?.next || {};
      const tierKeys = (TUNING.default.attitude?.[data.npc as string]?.tiers || []).map(t => t.key);
      const stages = data.stages as { arrival?: { benefitTier?: string }; windowClose?: Json; attitudes?: Json; attitudeByTier?: Record<string, string> }[];
      if (!tierKeys.length || !tierKeys.includes(choice.minTier) || !tierKeys.every(k => next[k]?.line && next[k]?.dm && next[k]?.night) ||
          stages.some(st => (st.arrival?.benefitTier && !tierKeys.includes(st.arrival.benefitTier)) ||
            (st.windowClose && (!st.attitudes || !st.attitudeByTier)) ||
            (st.attitudes && !tierKeys.every(k => Object.hasOwn(st.attitudes as object, st.attitudeByTier?.[k] ?? '')))))
        bad.push(`${sc.id}：态度档配置错误`);
      const hasTrack = (key: string) => tracks.some(t => t.key === key);
      const picks = new Set(choice.options?.map(o => o.id));
      if (!sc.acts[choice.stage]?.private || choice.options?.length !== 3 ||
          !['pre_fortify', 'palace_pass', 'north_standdown'].every(k => picks.has(k)) ||
          tracks.some(t => t.requires?.some(k => !hasTrack(k)) || t.stages?.some(i => !data.stages[i])))
        bad.push(`${sc.id}：暗助选择或暗轨前置配置错误`);
      if (presets?.map(p => p.band).join(',') !== 'low,neutral,high,veryHigh') bad.push(`${sc.id}：起始情分预设错误`);
    }
    const keys = new Set(sc.cast.map(c => c.key));
    if (sc.cast.filter(c => c.role === 'hero').length !== 1 || sc.cast.filter(c => c.role === 'main').length !== 1) bad.push(`${sc.id}：名单须恰有一位主角与一位主对象`);
    for (const c of sc.cast) if (!getRegistryNamesById(getRegistryCanonicalId(c.characterId) || c.characterId).length) bad.push(`${sc.id}：必需角色 ${c.key} 不在角色总表里`);
    if (sc.cast.find(c => c.role === 'main')?.key !== data.npc) bad.push(`${sc.id}：主对象与场面数据不一致`);
    if (sc.acts.length !== data.stages.length) bad.push(`${sc.id}：幕数与场面数据不一致`);
    if (data.personaKey && !keys.has(data.personaKey)) bad.push(`${sc.id}：personaKey 不在名单里`);
    const nodes = new Set(((PRESENT.city[sc.locationId]?.nodes || []) as Array<{ id: string }>).map(n => n.id));
    sc.acts.forEach((act, i) => {
      if (actIds.has(act.id)) bad.push(`幕 id 重复：${act.id}`);
      if (act.sceneRef.scene !== sc.id || act.sceneRef.stage !== i) bad.push(`${act.id}：sceneRef 与位置不符`);
      for (const k of act.presentIds) if (!keys.has(k)) bad.push(`${act.id}：在场的 ${k} 不在本场名单里`);
      if (!act.presentIds.includes(data.npc)) bad.push(`${act.id}：主对象不在场`);
      // 只向前文引用、无环：contextFrom 必须是同场更早的一幕
      if (act.contextFrom !== null && !sc.acts.slice(0, i).some(a => a.id === act.contextFrom)) bad.push(`${act.id}：contextFrom 没有指向同场更早的一幕`);
      if (act.sourceKind === 'continuation' && act.contextFrom === null) bad.push(`${act.id}：续幕须写 contextFrom`);
      if (sc.entry === 'city' && act.nodeId !== null && !nodes.has(act.nodeId)) bad.push(`${act.id}：城内节点 ${act.nodeId} 不在城内图里`);
      if (!PRESENT.art[act.presentationRef] || !INSPECT.scenes[act.inspectRef] || !TUNING[act.tuningRef]) bad.push(`${act.id}：展示、热区或参数引用解析不了`);
      for (const ref of act.assetRefs) if (!/^(?:scene|lead):[\w-]+$/.test(ref)) bad.push(`${act.id}：资源键 ${ref} 不合法`);
      const mod = modById.get(act.modId);
      if (!mod) { bad.push(`${act.id}：缺关 ${act.modId}`); actIds.add(act.id); return; }
      const stage = data.stages[i];
      const arrival = stage?.arrival as { modId: string; eventIds: string[]; mustReachFacts: string[]; kind: string; stat?: string } | undefined;
      if (stage?.windowClose && !arrival) bad.push(`${act.id}：关窗缺少落地拍`);
      if (arrival) {
        // 同关在两幕之间；跨关时结清直接前幕所在关的余拍，再进新关的真实事件。
        if (arrival.kind !== 'ambush' && arrival.kind !== 'assault') bad.push(`${act.id}：未知落地结算`);
        if (arrival.kind === 'assault' && (!arrival.stat || !Object.hasOwn(TUNING.default.heroMods, arrival.stat)))
          bad.push(`${act.id}：缺少外围检定属性`);
        const prev = sc.acts.slice(0, i).reverse().find(a => a.sourceKind === 'rail');
        const profile = CANON_RAIL_PROFILES.find(p => p.modId === arrival.modId);
        const rail = profile?.orderedEventIds || [];
        const same = act.modId === arrival.modId;
        const end = same ? rail.indexOf(act.eventId || '') : rail.length;
        let last = rail.indexOf(prev?.eventId || '');
        if (!profile || prev?.modId !== arrival.modId || last < 0 ||
            (same ? act.sourceKind !== 'rail' : act.sourceKind !== 'event' || act.contextFrom !== prev.id) ||
            !Array.isArray(arrival.eventIds) || !arrival.eventIds.length || !Array.isArray(arrival.mustReachFacts) ||
            arrival.mustReachFacts.some(f => typeof f !== 'string' || !f.trim()) || arrival.eventIds.length !== arrival.mustReachFacts.length) {
          bad.push(`${act.id}：落地拍缺失或关卡衔接错误`);
        } else {
          const events = modById.get(arrival.modId)?.scenario.events || [];
          for (const id of arrival.eventIds) {
            const pos = rail.indexOf(id);
            if (pos <= last || pos >= end || !getCanonRailContract(profile, id) || events.filter(e => e.id === id).length !== 1)
              bad.push(`${act.id}：落地拍 ${id} 不在前幕之后、本幕之前的真实轨道上`);
            last = pos;
          }
          const close = data.stages[i].windowClose as { by: string } | undefined;
          if (close && close.by !== arrival.eventIds.at(-1)) bad.push(`${act.id}：关窗须绑定末个落地拍`);
        }
      }
      if (REAL_KINDS.includes(act.sourceKind)) {
        const hits = (mod.scenario.events || []).filter(e => e.id === act.eventId).length;
        if (!act.eventId || hits !== 1) bad.push(`${act.id}：真实事件须在指定关里恰好命中一次（实际 ${hits} 次）`);
        if (act.sourceKind === 'rail' && act.eventId) {
          const profile = CANON_RAIL_PROFILES.find(p => p.modId === act.modId) || null;
          if (!profile || !profile.orderedEventIds.includes(act.eventId)) bad.push(`${act.id}：声明为轨道拍，却不在同一关的轨道里`);
          else if (!getCanonRailContract(profile, act.eventId)) bad.push(`${act.id}：轨道拍没有合同`);
        }
      } else if (act.eventId !== null) bad.push(`${act.id}：续幕、城务与练习的 eventId 必须显式为 null`);
      actIds.add(act.id);
    });
  }
  return bad;
}

export function createSliceSource(options: SliceSourceOptions = {}) {
  const mods = BUILTIN_SCENARIO_MODS;
  const modById = new Map(mods.map(m => [m.manifest.id, m]));
  const problems = validateScope(mods);
  for (const [name, data] of Object.entries({ scope: SCOPE, scenes: SCENES, presentation: PRESENT, inspect: INSPECT, tuning: TUNING })) {
    problems.push(...findForbiddenText(data, name));
  }
  problems.push(...validateTuning(TUNING.default));
  if (problems.length) throw new Error(`切片数据源拒绝接管：${[...new Set(problems)].join('；')}`);
  const constraints: ConstraintTable = sanitizeConstraintTable(constraintsJson, {
    lateWords: BONDED_TERM_RE,
    knownSubject: id => getRegistryNamesById(getRegistryCanonicalId(id) || id).length > 0,
  });
  const personas = options.personas || {};
  for (const sc of SCOPE.scenes) {
    const key = SCENES[sc.id].personaKey;
    const p = key ? personas[key] : undefined;
    if (key && !(p && typeof p.judge === 'string' && p.judge && typeof p.writer === 'string' && p.writer)) throw new Error(`切片数据源拒绝接管：${sc.id} 需要的服务端角色提示（${key}）缺失或不完整`);
  }

  const scopeById = new Map(SCOPE.scenes.map(sc => [sc.id, sc]));
  const emptySave = (modId: string) => buildSaveView({ modId });
  const actOf = (sceneId: string, stage: number): { sc: ScopeScene; act: ScopeAct; mod: ScenarioMod } => {
    const sc = scopeById.get(sceneId);
    const act = sc?.acts[stage];
    const mod = act ? modById.get(act.modId) : undefined;
    if (!sc || !act || !mod) throw new Error(`没有这一幕：${sceneId}#${stage}`);
    return { sc, act, mod };
  };

  // 引擎用的场面对象：范围表的绑定 ＋ 场面增量 ＋ 主仓人名与称谓。每份都是新克隆，引擎可以在上面挂运行时字段。
  const engineScenes: Record<string, Json> = {};
  for (const sc of SCOPE.scenes) {
    const data = structuredClone(SCENES[sc.id]) as Json & { stages: Json[]; others?: Array<Json & { id: string }> };
    const first = projectAct(modById.get(sc.acts[0].modId)!, sc.cast, sc.cast.map(c => c.key), emptySave(sc.acts[0].modId));
    const main = sc.cast.find(c => c.role === 'main')!;
    const truth = first.truth.find(t => t.key === main.key)!;
    const dm = first.writer.find(v => v.key === main.key);
    const hero = first.truth.find(t => t.castRole === 'hero')!;
    const real = sc.acts.some(a => REAL_KINDS.includes(a.sourceKind) || a.sourceKind === 'affair');
    data.stages.forEach((st, i) => { st.private = sc.acts[i].private; st.actId = sc.acts[i].id; st.sourceKind = sc.acts[i].sourceKind; });
    for (const o of data.others || []) { o.canonId = sc.cast.find(c => c.key === o.id)?.characterId || ''; o.name = first.truth.find(t => t.key === o.id)?.name || String(o.name || ''); }
    engineScenes[sc.id] = {
      ...data, id: sc.id, kind: sc.kind, tag: real ? 'real' : 'stub', lineId: sc.lineId, source: SOURCE_LABEL[sc.acts[0].sourceKind], note: '',
      canonId: truth.id, npcName: truth.name || main.key, pron: truth.pron, heroName: hero.name,
      voice: dm?.speech || '古风白话', address: dm?.address || '',
    };
  }

  // 主库自由行动的只读投影：调参表没有这一段就不建（回退：引擎仍按第二批的来源与边界校验）
  const freeAction = TUNING.default.freeAction ? projectFreeAction(TUNING.default.freeAction.variants, options.freeActionConfig) : null;
  // 投影摘要并进切片摘要（发布号与裁判缓存键都带着它）：主库的定义一变，旧卡与旧缓存一并作废
  const sliceDigest = short(JSON.stringify([SCOPE, SCENES, PRESENT, INSPECT, TUNING, constraints, ...(freeAction ? [freeAction.digest] : [])]));
  const railDigest = Object.fromEntries([...new Set(SCOPE.scenes.flatMap(sc => sc.acts.map(a => a.modId)))].sort().map(modId => {
    const p = CANON_RAIL_PROFILES.find(x => x.modId === modId);
    return [modId, p ? { beats: p.orderedEventIds.length, digest: short(JSON.stringify([p.orderedEventIds, p.contracts])) } : null];
  }));

  const tierSettings = (ref = 'default') => resolveSettings({ tiers: TUNING[ref].tiers } as Parameters<typeof resolveSettings>[0]);

  return {
    /** 六场的引擎场面对象（场 id → 场面）。 */
    scenes: engineScenes,
    sceneIds: SCOPE.scenes.map(sc => sc.id),
    scope: SCOPE,
    /** 引擎读的调参：预告（判定卡）与结算共用这一份，前端只展示服务端算好的预告。 */
    tuning: (({ tiers: _tiers, ...rest }) => structuredClone(rest))(TUNING.default),
    diceSides: GAME_NUMBERS.judgement.dice.sides,
    /** 主库自由行动的只读投影（没有启用时为 null）。 */
    freeAction: freeAction && structuredClone(freeAction),
    /** AI 好感判定：档位换算与主仓同一个纯函数、同一份数值（game-numbers 的 affinity.judge）。 */
    affinityJudge: {
      enabled: GAME_NUMBERS.affinity.judge.enabled, maxAbsTier: GAME_NUMBERS.affinity.judge.maxAbsTier, evidenceChars: GAME_NUMBERS.affinity.judge.evidenceChars,
      delta: (tier: number, currentAffinity: number, repeatUsed = 0): number => tierAffinityDelta(tier, currentAffinity, repeatUsed).delta,
    },

    /** 五档好感与检定修正：与主仓同一组纯函数、同一份数值（game-numbers 的 affinity.bands），档名正文取内容包文本。 */
    affinityBands: {
      preset: (band: AffinityBandId): number => {
        const tiers = AFFINITY_TIERS.filter(t => affinityBandOf(t.min) === band);
        return band === 'neutral' ? 0 : band === 'low' ? Math.max(...tiers.map(t => t.max)) : Math.min(...tiers.map(t => t.min));
      },
      bandOf: (value: number): AffinityBandId => affinityBandOf(value),
      checkModifier: (value: number): number => bandCheckModifier(value),
      label: (band: AffinityBandId): string => affinityBandLabel(band),
    },
    /** 好感落账的方向性区间：切片首版没有人物阶段，只有全局范围与调参表里按人物的窗口上限（cap）；返回的 bound 标明这一下被上限还是下限截住。 */
    bounds: {
      apply: (from: number, delta: number, cap = AFFINITY_MAX) => applyDirectionalBounds(from, delta, { floor: AFFINITY_MIN, ceiling: Math.min(cap, AFFINITY_MAX) }),
    },

    /** 四档判定：切片阈值覆盖主仓默认，再交主仓的 resolveCheck。grounded 只影响自然 20 的开关。 */
    resolveTier(face: number, modifier: number, difficulty: number, grounded = true, ref = 'default'): SliceTier {
      return TIER_OUT[resolveCheck({ face, modifier, difficulty, grounded }, tierSettings(ref)).tier];
    },
    tierSettings,

    constraints: {
      table: constraints,
      active: (input: { cast?: string[]; sceneId?: string; snap?: Snapshot }): ActiveConstraint[] => activeConstraints(constraints.constraints, input),
      projectForJudge,
      projectForWriter: (entry: ActiveConstraint, names?: Names) => projectForWriter(entry, names),
      strictestBoundary,
    },

    /** 一幕的后台上下文：四套投影、提示词用的各栏。facts 由调用方从切片存档里逐项取出。 */
    actContext(sceneId: string, stage: number, facts: Omit<SaveViewInput, 'modId'> = {}): {
      actId: string; projection: ActProjection; card: { judge: string; writer: string }; rail: string; relations: string; persona: { judge: string; writer: string };
    } {
      const { sc, act, mod } = actOf(sceneId, stage);
      // 完成证据：同场更早、绑了真实事件的幕
      const done = sc.acts.slice(0, stage).map(a => a.eventId).filter((x): x is string => !!x);
      const save = buildSaveView({ ...facts, modId: act.modId, completedEventIds: [...(facts.completedEventIds || []), ...done] });
      const projection = projectAct(mod, sc.cast, act.presentIds, save);
      const mainKey = sc.cast.find(c => c.role === 'main')!.key;
      const name = projection.truth.find(t => t.key === mainKey)?.name || mainKey;
      const persona = personas[SCENES[sc.id].personaKey || ''];
      const line = NATION_LINES.find(l => l.lineId === sc.lineId);
      const lineName = line ? `${packText(`lineCompass.${line.lineId}.name`)}线` : '';
      let rail = '';
      if (lineName) {
        const profile = act.eventId ? getCanonRailProfile({ modId: act.modId }) : null;
        const index = profile && act.eventId ? profile.orderedEventIds.indexOf(act.eventId) : -1;
        const pos = index >= 0 ? `对应主仓这一关的轨道第 ${index + 1} 拍（共 ${profile!.orderedEventIds.length} 拍）。这一拍之后的事都还没有发生：不提前演出、不预告、不暗示后续剧情与人物结局；本幕由裁判自行判断是否掷骰与各项成败。`
          : act.eventId ? '对应主仓这一关的一件事（不在主线轨道上）。此后的事都还没有发生：不提前演出、不预告。'
            : '这一幕不对应主仓的任何一拍（城务、续幕或练习）：不要自行接到后续剧情上。';
        rail = `【国家线位置（只读取自主仓；后台参考，玩家不可见，不要复述）】本场属${lineName}。${pos}`;
      }
      return {
        actId: act.id, projection,
        card: { judge: cardLine(projection.judge, mainKey), writer: cardLine(projection.writer, mainKey) },
        rail, relations: projection.relations,
        persona: { judge: personaLine(persona, name, 'judge'), writer: personaLine(persona, name, 'writer') },
      };
    },

    /** 常驻目录只用公开展示资料，身份和简介可跨幕保留，关系与近况必须按幕下发。 */
    publicCatalog() {
      const names = (key: string, sc: ScopeScene) => getRegistryNamesById(getRegistryCanonicalId(sc.cast.find(c => c.key === key)!.characterId) || '')[0] || key;
      const people: Record<string, Json> = {};
      for (const sc of SCOPE.scenes) for (const c of sc.cast) {
        const card = PRESENT.people[c.key];
        if (!card || people[c.key]) continue;
        people[c.key] = { role: '', brief: '', ...card, name: names(c.key, sc), tie: '', edge: '', state: '' };
      }
      const open: Record<string, string[]> = {};
      for (const sc of SCOPE.scenes) if (sc.entry === 'city') (open[sc.locationId] ||= []).push(sc.id);
      // 场面美术：目录里只有入口要用的所在城、立绘键、场名与第一幕的背景；后幕的背景、城内落点与换幕提示随当幕动态表给
      const art = Object.fromEntries(Object.entries(PRESENT.art).map(([id, a]) => [id, { loc: a.loc, lead: a.lead, name: a.name, bg: (a.bg || []).slice(0, 1), node: (a.node || []).slice(0, 1), next: [] }]));
      const cities = [...new Set(SCOPE.scenes.filter(sc => sc.entry === 'city').map(sc => sc.locationId))];
      return structuredClone({
        cities, nations: PRESENT.nations, decorRoutes: PRESENT.decorRoutes, city: PRESENT.city, locationBrief: PRESENT.locationBrief, art, open,
        extra: SCOPE.scenes.filter(sc => sc.entry === 'more').map(sc => sc.id), people, factions: PRESENT.factions, cast: PRESENT.cast, exprs: PRESENT.exprs,
        map: PRESENT.map,
        // 危机态与时段：规则在 presentation.json，数值在 tuning.json；都是通用展示规则，不含任何一幕的内容
        threat: PRESENT.threat || {}, timeOfDay: PRESENT.timeOfDay || {}, fx: TUNING.default.presentation || {},
        inspect: { alphaMin: INSPECT.alphaMin, canvas: INSPECT.canvas, tiers: INSPECT.tiers, humanoid: INSPECT.humanoid },
        sceneKeys: SCOPE.scenes.map(sc => ({ id: sc.id, stages: sc.acts.length })),
      });
    },

    /** 当幕动态表：只含这一幕的公开开场、话头、目标、可见角色细节与热区；不含任何后幕内容。 */
    dynamicFor(sceneId: string, stage: number, relationLabel = '') {
      const { sc, act } = actOf(sceneId, stage);
      const text = PRESENT.stageText, goal = text.goal[sc.id];
      const castText = text.cast[sc.id] || {};
      const people: Record<string, Json> = {};
      for (const key of act.presentIds) {
        const base = text.people[key] || {};
        const main = key === SCENES[sc.id].npc;
        const other = (SCENES[sc.id].others || []).find(o => o.id === key);
        const card = PRESENT.people[key];
        people[key] = {
          role: base.role || card?.role || '', tie: base.tie || '', edge: main ? relationLabel : '',
          brief: (main && SCENES[sc.id].npcBrief) || card?.brief || '',
          state: other ? String(base.state || other.state || '') : '',
        };
      }
      const scene = INSPECT.scenes[act.inspectRef] || {};
      const art = PRESENT.art[act.presentationRef] || {};
      return structuredClone({
        scene: sc.id, stage, stages: sc.acts.length,
        intro: atStage(text.intro[sc.id], stage), topics: (text.topics[sc.id] || [])[stage] ?? null,
        goal: goal ? { arc: goal.arc, step: atStage(goal.step, stage) } : null,
        art: {
          bg: atStage(art.bg, stage) ?? '', node: atStage(art.node, stage) ?? '', next: (art.next || [])[stage] ?? '',
          // 按危机态换的全身立绘键、背景键与状态牌文字（可逐幕给数组）；留空的项前端回落到原图、原文字
          threat: Object.fromEntries(Object.entries(art.threat || {}).map(([id, o]) => [id, Object.fromEntries(Object.entries(o).map(([k, x]) => [k, atStage(x, stage) ?? '']))])),
        },
        cast: {
          env: castText.env ? { label: atStage(castText.env.label, stage), text: atStage(castText.env.text, stage) } : null,
          who: (castText.who || []).filter(w => act.presentIds.includes(w.id)).map(w => ({ id: w.id, main: !!w.main, look: atStage(w.look, stage) })),
        },
        people,
        inspect: {
          chars: Object.fromEntries(act.presentIds.filter(k => INSPECT.chars[k]).map(k => [k, INSPECT.chars[k]])),
          scene: { stage: atStage(scene.stages, stage), hotspots: (scene.hotspots || []).filter(h => !h.when?.stages || h.when.stages.includes(stage)) },
        },
      });
    },

    /** 公开地图：权威地点 ＋ 六处例外的展示投影。 */
    map(): SliceMap {
      return buildSliceMap({ entries: LOCATIONS, config: PRESENT.map, nations: PRESENT.nations, exceptions: PRESENT.locationExceptions, playableIds: [...new Set(SCOPE.scenes.filter(sc => sc.entry === 'city').map(sc => sc.locationId))] });
    },

    /** 公开版本投影：只有版本、计数与摘要，没有任何正文。 */
    version() {
      return {
        sha: options.build?.sha || '', builtAt: options.build?.builtAt || '',
        builtinVersion: BUILTIN_VERSION, catalogVersion: CONTENT_PACKS.version, registryVersion: REGISTRY_VERSION,
        counts: { mods: mods.length, scenes: SCOPE.scenes.length, acts: SCOPE.scenes.reduce((n, sc) => n + sc.acts.length, 0), locations: LOCATIONS.length, constraints: constraints.constraints.length, nationLines: NATION_LINES.length },
        digest: { protocol: TUNING.default.judge.protocol, slice: sliceDigest, freeAction: freeAction ? freeAction.digest : '', rails: short(JSON.stringify(railDigest)) },
        compat: 'v7-shell-1',
      };
    },

    /** 诊断用（不进公开接口）：各关轨道拍数与合同摘要、已装载的关与事件集。 */
    diagnostics() {
      return { rails: railDigest, mods: Object.fromEntries(mods.map(m => [m.manifest.id, (m.scenario.events || []).map(e => e.id)])) };
    },
  };
}

export type SliceSource = ReturnType<typeof createSliceSource>;
