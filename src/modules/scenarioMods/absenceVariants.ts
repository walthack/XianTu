/**
 * 缺席版 / 措辞版挂载（多线并行 PR-02 机制部分，总策划 2026-12-16 16:29 定：48 条全部纳入，文本先用 key 占位）。
 * 配置只读 mod-kit/absence-variants.json：每条写事件、角色、解法、触发条件（whenAny：任一组内全部成立即触发，组间是 OR）、占位 key 与占位文字。
 * - 账本路径 absence.<id>：该条是否触发（恒为 boolean）。动作 visibleWhen 只支持 AND，需要 OR 时由这里合成一个路径。
 * - 正文：resolveScenarioEventNarrative 之后套用触发条目的占位文字（narrativeVariants 挂载位），不写存档，新档老档同样生效。
 * - 动作：内置关加载时（builtins/index）与读档时（loadRepairs）给对应拍挂上：原动作追加 absence.<id> neq true；
 *   另加一个缺席版动作 absence_<id>（absence.<id> eq true），文字为占位。线性步骤合同（prepare 串）不改动作，只换正文。
 * 代码里不写角色名、事件 id 与文字。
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
  note?: string;
}
export interface AbsenceVariantsConfig { version: 1; enabled?: boolean; entries: AbsenceVariantEntry[] }

let override: AbsenceVariantsConfig | undefined;
let disabledForTest = false;
export const absenceVariantsConfig = (): AbsenceVariantsConfig => override ?? (configJson as unknown as AbsenceVariantsConfig);
export function setAbsenceVariantsConfigForTest(config?: AbsenceVariantsConfig): void { override = config; }
/** 反向验证用：关掉机制后行为回到改动前。 */
export function setAbsenceVariantsDisabledForTest(disabled: boolean): void { disabledForTest = disabled; }
const active = (): boolean => !disabledForTest && absenceVariantsConfig().enabled !== false;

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

const entriesForEvent = (eventId: string): AbsenceVariantEntry[] => active() ? absenceVariantsConfig().entries.filter(entry => entry.eventId === eventId) : [];

type AnyEvent = { id?: string; description?: string; objective?: string; axisBeat?: string; narrativeVariants?: unknown[]; playerCompletionContract?: { actions?: AnyAction[] } } & Record<string, unknown>;
type AnyAction = { id?: string; kind?: string; label?: string; actionText?: string; visibleWhen?: ScenarioCondition[]; outcomeText?: Record<string, string>; requiresPreparation?: string[]; grantsPreparation?: string } & Record<string, unknown>;

/** 正文挂载：按配置顺序取第一条触发的条目，替换 description / objective / axisBeat 为占位文字。 */
export function applyAbsenceVariantNarrative<T>(view: T, runtime: unknown, save?: unknown): T {
  const event = view as unknown as AnyEvent;
  if (!event || typeof event.id !== 'string') return view;
  const hit = entriesForEvent(event.id).find(entry => absenceVariantActive(entry.id, runtime, save));
  if (!hit) return view;
  if (hit.replaceNarrative === false) return { ...(view as object), absenceVariantId: hit.id, absenceVariantTextKey: hit.textKey } as T;
  return { ...(view as object), description: hit.placeholder, objective: hit.placeholder, axisBeat: hit.placeholder, absenceVariantId: hit.id, absenceVariantTextKey: hit.textKey } as T;
}

const isLinearStep = (actions: AnyAction[]): boolean => actions.length >= 2 && actions[0]?.kind === 'prepare' && Boolean(actions[0]?.grantsPreparation);
const absenceActionId = (entry: AbsenceVariantEntry): string => 'absence_' + entry.id;
const cond = (id: string, value: boolean): ScenarioCondition => ({ path: ABSENCE_PATH_PREFIX + id, operator: value ? 'eq' : 'neq', value: true } as ScenarioCondition);

/** 给一拍挂上缺席版动作与 visibleWhen（幂等）。返回是否改动。 */
export function mountAbsenceActionsOnEvent(event: AnyEvent): boolean {
  const entries = entriesForEvent(String(event?.id ?? '')).filter(entry => entry.mountActions !== false);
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
    if (!contract.actions.some(action => action?.id === absenceActionId(entry))) {
      const base = originals[originals.length - 1] ?? {};
      const clone: AnyAction = JSON.parse(JSON.stringify(base));
      delete clone.requiresPreparation;
      delete clone.outcomeEffects;
      contract.actions.push({
        ...clone,
        id: absenceActionId(entry),
        label: base.label,
        actionText: entry.placeholder,
        visibleWhen: [cond(entry.id, true)],
        outcomeText: { success: entry.placeholder, partial: entry.placeholder, failure: entry.placeholder },
        absenceVariantTextKey: entry.textKey,
      });
      changed = true;
    }
  }
  return changed;
}

/** 内置关加载时挂载。 */
export function mountAbsenceActionsOnMod<T>(mod: T): T {
  const events = (mod as { scenario?: { events?: AnyEvent[] } } | null)?.scenario?.events;
  if (Array.isArray(events)) for (const event of events) mountAbsenceActionsOnEvent(event);
  return mod;
}

/** 读档补挂：老档把事件烘焙进了存档，读档时给本关的拍补上挂载（只加字段与动作，不改已完成结果、不发奖励）。返回补了几拍。 */
export function backfillAbsenceActionMounts(rt: unknown): number {
  const events = (rt as { events?: AnyEvent[] } | null)?.events;
  if (!Array.isArray(events)) return 0;
  let fixed = 0;
  for (const event of events) if (mountAbsenceActionsOnEvent(event)) fixed += 1;
  return fixed;
}
