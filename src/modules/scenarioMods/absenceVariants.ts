/**
 * 缺席版 / 措辞版挂载（多线并行 PR-02 机制部分，总策划 2026-12-16 16:29 定：48 条全部纳入，文本先用 key 占位）。
 * 配置只读 mod-kit/absence-variants.json：每条写事件、角色、解法、触发条件（whenAny：任一组内全部成立即触发，组间是 OR）、占位 key 与占位文字。
 * - 账本路径 absence.<id>：该条是否触发（恒为 boolean）。动作 visibleWhen 只支持 AND，需要 OR 时由这里合成一个路径。
 * - 正文：resolveScenarioEventNarrative 之后套用触发条目的占位文字（narrativeVariants 挂载位），不写存档，新档老档同样生效。
 * - 动作：内置关加载时（builtins/index）与读档时（loadRepairs）给对应拍挂上：原动作追加 absence.<id> neq true；
 *   另加一个缺席版动作 absence_<id>（absence.<id> eq true），文字为占位。线性步骤合同（prepare 串）不改动作，只换正文。
 * 代码里不写角色名、事件 id 与文字。正式文本也放在配置里（texts），没填的条目显示占位。
 */
import configJson from '../../../mod-kit/absence-variants.json';
import type { ScenarioCondition } from './schema';
import { evaluateLedgerCondition } from './ledgerConditions';

export interface AbsenceVariantEntry {
  no: number;
  id: string;
  eventId: string;
  character: string;
  solution: string;
  whenAny: ScenarioCondition[][];
  textKey: string;
  placeholder: string;
  mountActions?: boolean;
  /** false：该拍已有分版，只核对措辞；不换正文，只在触发时标出占位 key。 */
  replaceNarrative?: boolean;
  /** 同一条挂到多个同义拍时，其余拍写在这里。 */
  extraEventIds?: string[];
  /** 按拍分别给正文（同义拍文字不同时用）；没有就用 texts。 */
  textsByEvent?: Record<string, AbsenceVariantTexts>;
  /** 正式文本（剧情策划复核稿）。没有时用 placeholder。 */
  texts?: AbsenceVariantTexts;
  /** 同一条在不同状态下用不同正文：按顺序取第一条成立的。 */
  textsWhen?: Array<{ whenAny: ScenarioCondition[][]; texts: AbsenceVariantTexts }>;
  /** 触发时屏蔽该拍 narrativeVariants 里的这几条（下标），主正文不改。 */
  suppressNarrativeVariants?: number[];
  /** 原拍 conditions 在某些路线上不成立、拍被跳过时：改成 absenceOpen.<id>，原条件成立或本组任一组成立即开放。 */
  openWhenAny?: ScenarioCondition[][];
  /** 原拍 conditions（openWhenAny 用）。 */
  originalConditions?: ScenarioCondition[];
  note?: string;
}
export interface AbsenceActionTexts { label?: string; actionText?: string; outcomeText?: Record<string, string> }
export interface AbsenceVariantTexts { description?: string; axisBeat?: string; objective?: string; actions?: Record<string, AbsenceActionTexts> }
/** 原文替换类（解法 2，#33 碧姬、#38 卓云君）：不设触发条件、不挂动作，任何状态下都把原正文换成死活通用的措辞。 */
export interface SourceReplacement { no: number; id: string; eventId: string; character: string; textKey: string; texts: AbsenceVariantTexts; canonAnchor?: string; note?: string }
/** 显示时的字句替换（#21）：whenAny 成立且 whenNone 都不成立时，按 replaceWhen 第一条成立的替换表（否则 replace）替换 description / axisBeat 里的字句。 */
export interface DisplayRewrite { id: string; eventId: string; whenAny?: ScenarioCondition[][]; whenNone?: ScenarioCondition[][]; replace: Record<string, string>; replaceWhen?: Array<{ whenAny: ScenarioCondition[][]; replace: Record<string, string> }>; note?: string }
/** 玩家选「不带」后，牵涉此人的拍前面加的一句（partyRefusal.ts）；{name}＝角色名。 */
export interface CompanionRefusalTexts { note?: string; separate: string; absent: string }
export interface AbsenceVariantsConfig { version: 1; enabled?: boolean; entries: AbsenceVariantEntry[]; sourceReplacements?: SourceReplacement[]; displayRewrites?: DisplayRewrite[]; companionRefusals?: CompanionRefusalTexts }

let override: AbsenceVariantsConfig | undefined;
let disabledForTest = false;
export const absenceVariantsConfig = (): AbsenceVariantsConfig => override ?? (configJson as unknown as AbsenceVariantsConfig);
export function setAbsenceVariantsConfigForTest(config?: AbsenceVariantsConfig): void { override = config; }
/** 反向验证用：关掉机制后行为回到改动前。 */
export function setAbsenceVariantsDisabledForTest(disabled: boolean): void { disabledForTest = disabled; }
const active = (): boolean => !disabledForTest && absenceVariantsConfig().enabled !== false;
export const absenceVariantsActive = active;

export const ABSENCE_PATH_PREFIX = 'absence.';
export const absenceEntryById = (id: string): AbsenceVariantEntry | undefined => absenceVariantsConfig().entries.find(entry => entry.id === id);
export const absenceEntryIds = (): string[] => absenceVariantsConfig().entries.map(entry => entry.id);

type Flags = Record<string, unknown>;
function flagValue(flags: Flags | undefined, path: string): unknown {
  if (!flags) return undefined;
  const key = path.startsWith('flags.') ? path.slice('flags.'.length) : path;
  if (Object.prototype.hasOwnProperty.call(flags, key)) return flags[key];
  let cur: unknown = flags;
  for (const seg of key.split('.')) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function conditionHolds(condition: ScenarioCondition, runtime: unknown, save: unknown): boolean {
  if (typeof condition?.path === 'string' && condition.path.startsWith(ABSENCE_PATH_PREFIX)) return false;
  const ledger = evaluateLedgerCondition(condition, runtime, save);
  if (ledger !== undefined) return ledger;
  const flags = (runtime as { flags?: Flags } | null)?.flags;
  const actual = flagValue(flags, condition.path);
  if (condition.operator === 'eq') return actual === condition.value;
  if (condition.operator === 'neq') return actual !== condition.value;
  if ((condition.operator as string) === 'exists') return actual !== undefined;
  return false;
}

/** 该条是否触发：whenAny 任一组内全部成立。机制关闭或条目不存在时为 false。 */
export function absenceVariantActive(id: string, runtime: unknown, save?: unknown): boolean {
  if (!active() || !runtime) return false;
  const entry = absenceEntryById(id);
  if (!entry) return false;
  return (entry.whenAny ?? []).some(group => group.length > 0 && group.every(condition => conditionHolds(condition, runtime, save)));
}

const entryEventIds = (entry: AbsenceVariantEntry): string[] => [entry.eventId, ...(entry.extraEventIds ?? [])];
const entriesForEvent = (eventId: string): AbsenceVariantEntry[] => active() ? absenceVariantsConfig().entries.filter(entry => entryEventIds(entry).includes(eventId)) : [];

const holdsAny = (groups: ScenarioCondition[][] | undefined, runtime: unknown, save: unknown): boolean =>
  (groups ?? []).some(group => group.length > 0 && group.every(condition => conditionHolds(condition, runtime, save)));

const PLACEHOLDER_MARK = '【临时文本·待剧情核】';
/** 该条在这一拍、当前状态下用的正文；没填正式文本时返回 undefined（调用方用占位）。 */
function textsFor(entry: AbsenceVariantEntry, eventId: string, runtime: unknown, save: unknown): AbsenceVariantTexts | undefined {
  for (const alt of entry.textsWhen ?? []) if (holdsAny(alt.whenAny, runtime, save)) return alt.texts;
  return entry.textsByEvent?.[eventId] ?? entry.texts;
}

/** 原文替换：在显示用的事件副本上套用。机制关闭时不动。 */
export function applySourceReplacements<T>(event: T): T {
  const e = event as unknown as AnyEvent;
  if (!active() || !e || typeof e.id !== 'string') return event;
  const hit = (absenceVariantsConfig().sourceReplacements ?? []).find(item => item.eventId === e.id);
  if (!hit) return event;
  const next: AnyEvent = { ...(event as object) } as AnyEvent;
  for (const key of ['description', 'axisBeat', 'objective'] as const) if (typeof hit.texts[key] === 'string') next[key] = hit.texts[key];
  return next as unknown as T;
}

/** 显示字句替换。机制关闭时不动。在缺席版正文之后套用。 */
export function applyDisplayRewrites<T>(view: T, runtime: unknown, save?: unknown): T {
  const e = view as unknown as AnyEvent;
  if (!active() || !e || typeof e.id !== 'string') return view;
  const rules = (absenceVariantsConfig().displayRewrites ?? []).filter(rule => rule.eventId === e.id);
  if (!rules.length) return view;
  let next: AnyEvent | undefined;
  for (const rule of rules) {
    if (rule.whenAny?.length && !holdsAny(rule.whenAny, runtime, save)) continue;
    if (holdsAny(rule.whenNone, runtime, save)) continue;
    const table = (rule.replaceWhen ?? []).find(alt => holdsAny(alt.whenAny, runtime, save))?.replace ?? rule.replace;
    for (const key of ['description', 'axisBeat', 'objective'] as const) {
      const value = (next ?? e)[key];
      if (typeof value !== 'string') continue;
      let out = value;
      for (const [from, to] of Object.entries(table ?? {})) out = out.split(from).join(to);
      if (out !== value) { next ??= { ...(view as object) } as AnyEvent; next[key] = out; }
    }
  }
  return (next ?? view) as T;
}

/** #32 等：触发时屏蔽指定的 narrativeVariants，返回事件副本；不触发时原样返回。 */
export function withoutSuppressedNarrativeVariants<T>(event: T, runtime: unknown, save?: unknown): T {
  const e = event as unknown as AnyEvent;
  if (!active() || !e || typeof e.id !== 'string' || !Array.isArray(e.narrativeVariants) || !e.narrativeVariants.length) return event;
  const drop = new Set<number>();
  for (const entry of entriesForEvent(e.id)) if (entry.suppressNarrativeVariants?.length && absenceVariantActive(entry.id, runtime, save)) for (const i of entry.suppressNarrativeVariants) drop.add(i);
  if (!drop.size) return event;
  return { ...(event as object), narrativeVariants: e.narrativeVariants.filter((_, i) => !drop.has(i)) } as T;
}

/** absenceOpen.<id>：原拍 conditions 全部成立，或 openWhenAny 任一组成立。机制关闭时只看原条件。 */
export function absenceOpenActive(id: string, runtime: unknown, save?: unknown): boolean {
  const entry = absenceEntryById(id);
  if (!entry || !runtime) return false;
  const original = entry.originalConditions ?? originalConditions.get(id) ?? [];
  if (original.every(condition => conditionHolds(condition, runtime, save))) return true;
  if (!active()) return false;
  return holdsAny(entry.openWhenAny, runtime, save);
}
const originalConditions = new Map<string, ScenarioCondition[]>();
export const ABSENCE_OPEN_PREFIX = 'absenceOpen.';
export const absenceOpenIds = (): string[] => absenceVariantsConfig().entries.filter(entry => entry.openWhenAny?.length).map(entry => entry.id);

type AnyEvent = { id?: string; description?: string; objective?: string; axisBeat?: string; narrativeVariants?: unknown[]; playerCompletionContract?: { actions?: AnyAction[] } } & Record<string, unknown>;
type AnyAction = { id?: string; kind?: string; label?: string; actionText?: string; visibleWhen?: ScenarioCondition[]; outcomeText?: Record<string, string>; requiresPreparation?: string[]; grantsPreparation?: string } & Record<string, unknown>;

/** 正文挂载：按配置顺序取第一条触发的条目。replaceNarrative=false 或只屏蔽变体的条目只标 key；否则换成该条正文（没填正式文本时用占位）。 */
export function applyAbsenceVariantNarrative<T>(view: T, runtime: unknown, save?: unknown): T {
  const event = view as unknown as AnyEvent;
  if (!event || typeof event.id !== 'string') return view;
  const hit = entriesForEvent(event.id).find(entry => absenceVariantActive(entry.id, runtime, save));
  if (!hit) return view;
  const marked = { ...(view as object), absenceVariantId: hit.id, absenceVariantTextKey: hit.textKey } as T;
  if (hit.replaceNarrative === false || hit.suppressNarrativeVariants?.length) return marked;
  const texts = textsFor(hit, event.id, runtime, save);
  if (!texts) return { ...(marked as object), description: hit.placeholder, objective: hit.placeholder, axisBeat: hit.placeholder } as T;
  const next = { ...(marked as object) } as Record<string, unknown>;
  for (const key of ['description', 'axisBeat', 'objective'] as const) if (typeof texts[key] === 'string') next[key] = texts[key];
  return next as T;
}

const isLinearStep = (actions: AnyAction[]): boolean => actions.length >= 2 && actions[0]?.kind === 'prepare' && Boolean(actions[0]?.grantsPreparation);
const absenceActionId = (entry: AbsenceVariantEntry): string => 'absence_' + entry.id;
const cond = (id: string, value: boolean): ScenarioCondition => ({ path: ABSENCE_PATH_PREFIX + id, operator: value ? 'eq' : 'neq', value: true } as ScenarioCondition);

const absenceActionIdFor = (entry: AbsenceVariantEntry, action: AnyAction, count: number): string =>
  count === 1 ? 'absence_' + entry.id : 'absence_' + entry.id + '__' + String(action.id ?? '');

/**
 * 给一拍挂上缺席版动作与 visibleWhen（幂等）。返回是否改动。
 * 每个原动作追加 absence.<id> neq true；再为每个原动作复制一个缺席版动作（保留原动作的 visibleWhen、outcomeEffects、判定），
 * 追加 absence.<id> eq true，文字换成该条正文（没填时用占位）。这样缺席版的可选项、结算与原拍一致，主线照常推进。
 */
export function mountAbsenceActionsOnEvent(event: AnyEvent): boolean {
  const eventId = String(event?.id ?? '');
  const entries = entriesForEvent(eventId).filter(entry => entry.mountActions !== false && !entry.suppressNarrativeVariants?.length);
  const contract = event?.playerCompletionContract;
  if (!entries.length || !contract || !Array.isArray(contract.actions) || !contract.actions.length) return false;
  if (isLinearStep(contract.actions)) return false;
  let changed = false;
  const originals = contract.actions.filter(action => !String(action?.id ?? '').startsWith('absence_'));
  for (const entry of entries) {
    for (const action of originals) {
      const list = Array.isArray(action.visibleWhen) ? action.visibleWhen : [];
      if (!list.some(c => c?.path === ABSENCE_PATH_PREFIX + entry.id)) { action.visibleWhen = [...list, cond(entry.id, false)]; changed = true; }
    }
    const texts = entry.textsByEvent?.[eventId] ?? entry.texts;
    for (const action of originals) {
      const id = absenceActionIdFor(entry, action, originals.length);
      if (contract.actions.some(item => item?.id === id)) continue;
      const clone: AnyAction = JSON.parse(JSON.stringify(action));
      // 原动作上已追加本条的 absence.<id> neq true；复制时去掉，否则缺席版动作同时带 neq 与 eq，永远不可见。
      if (Array.isArray(action.visibleWhen)) clone.visibleWhen = JSON.parse(JSON.stringify(action.visibleWhen.filter(c => c?.path !== ABSENCE_PATH_PREFIX + entry.id)));
      const own = texts?.actions?.[String(action.id ?? '')];
      const fallback = texts ? undefined : entry.placeholder;
      contract.actions.push({
        ...clone,
        id,
        label: own?.label ?? clone.label,
        actionText: own?.actionText ?? fallback ?? clone.actionText,
        visibleWhen: [...(Array.isArray(clone.visibleWhen) ? clone.visibleWhen : []), cond(entry.id, true)],
        outcomeText: own?.outcomeText ? { ...(clone.outcomeText ?? {}), ...own.outcomeText } : fallback ? { success: fallback, partial: fallback, failure: fallback } : clone.outcomeText,
        absenceVariantTextKey: entry.textKey,
      });
      changed = true;
    }
  }
  return changed;
}

/** 开放条件改写：有 openWhenAny 的条目，把该拍 conditions 换成单条 absenceOpen.<id> eq true（记住原条件）。幂等。 */
export function relaxEventConditions(event: AnyEvent & { conditions?: ScenarioCondition[] }): boolean {
  if (!active()) return false;
  const entry = entriesForEvent(String(event?.id ?? '')).find(item => item.openWhenAny?.length);
  if (!entry) return false;
  const path = ABSENCE_OPEN_PREFIX + entry.id;
  const current = Array.isArray(event.conditions) ? event.conditions : [];
  if (current.length === 1 && current[0]?.path === path) return false;
  if (!originalConditions.has(entry.id)) originalConditions.set(entry.id, JSON.parse(JSON.stringify(current)));
  event.conditions = [{ path, operator: 'eq', value: true } as ScenarioCondition];
  return true;
}

/** 内置关加载时挂载。 */
export function mountAbsenceActionsOnMod<T>(mod: T): T {
  const events = (mod as { scenario?: { events?: AnyEvent[] } } | null)?.scenario?.events;
  if (Array.isArray(events)) for (const event of events) { mountAbsenceActionsOnEvent(event); relaxEventConditions(event); }
  return mod;
}

type LoadRuntime = { events?: AnyEvent[]; completedEventIds?: string[]; chronicle?: Array<{ id?: string; eventId?: string }>; eventActionStates?: Record<string, { attemptCount?: number; preparations?: unknown[]; attempts?: unknown[] } | undefined> };

/** 已结算：在 completedEventIds 里，或编年史里有该拍的完成记录。 */
function eventSettled(rt: LoadRuntime, eventId: string): boolean {
  if ((rt.completedEventIds ?? []).includes(eventId)) return true;
  return (rt.chronicle ?? []).some(item => item && (item.eventId === eventId || (typeof item.id === 'string' && (item.id === eventId || item.id.endsWith('.' + eventId) || item.id.endsWith(eventId)))));
}

/** 已有进度：尝试过或有准备步骤。合同变了会让状态哈希错开，下一拍清空进度，所以不碰。 */
function eventHasProgress(rt: LoadRuntime, eventId: string): boolean {
  const state = rt.eventActionStates?.[eventId];
  return Boolean(state && ((state.attemptCount ?? 0) > 0 || state.preparations?.length || state.attempts?.length));
}

/**
 * 读档补挂（总策划 2026-12-16 定）：老档把事件烘焙进了存档，读档时只给还没结算、也还没有进度的拍补挂缺席版动作。
 * 已结算的拍、已有进度的拍不动；不改已完成结果、不发奖励。返回补了几拍。
 */
export function backfillAbsenceActionMounts(rt: unknown): number {
  if (!active()) return 0;
  const runtime = rt as LoadRuntime | null;
  const events = runtime?.events;
  if (!runtime || !Array.isArray(events)) return 0;
  let fixed = 0;
  for (const event of events) {
    const id = String(event?.id ?? '');
    if (!id || eventSettled(runtime, id) || eventHasProgress(runtime, id)) continue;
    const mounted = mountAbsenceActionsOnEvent(event);
    const relaxed = relaxEventConditions(event as AnyEvent & { conditions?: ScenarioCondition[] });
    if (mounted || relaxed) fixed += 1;
  }
  return fixed;
}
