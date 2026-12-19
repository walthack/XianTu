/**
 * 玩家在入队拍选了「不带」之后，此后牵涉这个人的拍怎么写（总策划 2026-12-16 认可 #270 后的第二轮）。
 * - 谁被拒绝、拒绝到哪一拍为止：在队账按回执推导（partyLedger.refusedCompanions），不加存档字段。
 * - 只换正文与在场名单，不碰动作 id、合同哈希、判定和结算：拍原来怎么完成现在就怎么完成，所以不会卡主线。
 * - 两种写法，按内容数据自动分：
 *   separate＝这一拍就是找他／由他来办（事件名、目标或按钮里有他，或他在这拍可以入队）：原文照用，前面注明他没随行、是自行到场；
 *   absent＝他只是顺带在场：注明他不在，删掉写到他的分句，步骤卡里去掉他的在场、固定要点与核对词。
 * - 剧情组要给某一拍写正式缺席稿：在 absence-variants.json 加一条 entries，whenAny 写 partyRejoin.<入队拍>:<角色> eq leave，命中后这里不再处理。
 * 文案在 mod-kit/absence-variants.json 的 companionRefusals。代码不写角色名与事件 id。
 */
import { absenceEntryById, absenceEntryIds, absenceVariantActive, absenceVariantsConfig, absenceVariantsActive } from './absenceVariants';
import { entityAliases, entityName } from './namedEntities';
import { refusedCompanions } from './partyLedger';
import { standbyTreatedAs } from './partySwapRules';
import { playerLedgerRules } from './playerLedgerRules';

type AnyAction = { label?: string; actionText?: string };
type AnyEvent = {
  id?: string; name?: string; description?: string; objective?: string; axisBeat?: string; relatedCharacterIds?: string[];
  narrativeVariants?: unknown; playerCompletionContract?: { actions?: AnyAction[] };
};
type AnyScene = { cast?: { present?: unknown[]; enter?: unknown[] }; fixedFacts?: string[]; factChecks?: string[][]; fallbackText?: string; previousBeat?: string };
export type RefusalMode = 'separate' | 'absent' | 'authored';

const aliasesOf = (characterId: string): string[] => entityAliases('character', characterId).filter(name => name.length > 1).sort((a, b) => b.length - a.length);
const names = (text: unknown, aliases: string[]): boolean => typeof text === 'string' && aliases.some(name => text.includes(name));

/** 按缺席文本处理的人：选了「不带」的，加上正在待命的（新换人规则，配置 party-swap-rules.json 的 standby.absenceText）。 */
const absentCompanionIds = (runtime: unknown): string[] => [...new Set([...refusedCompanions(runtime).keys(), ...standbyTreatedAs(runtime, 'absenceText')])];

/** 这一拍有没有剧情组写好的、按「拒绝此人」触发的缺席稿。 */
function authored(runtime: unknown, eventId: string, characterId: string): boolean {
  return absenceEntryIds().some(id => {
    const entry = absenceEntryById(id)!;
    return (entry.eventId === eventId || entry.extraEventIds?.includes(eventId))
      && entry.whenAny.flat().some(c => c.path.startsWith('partyRejoin.') && c.path.endsWith(':' + characterId))
      && absenceVariantActive(id, runtime);
  });
}

/** 被拒绝的人与这一拍的关系；不牵涉返回 undefined。event 用存档里的事件原件，不用投影过的副本。 */
export function refusalMode(runtime: unknown, event: AnyEvent | undefined, characterId: string): RefusalMode | undefined {
  if (!event?.id) return undefined;
  const aliases = aliasesOf(characterId), actions = event.playerCompletionContract?.actions ?? [];
  const joinsHere = playerLedgerRules().partyJoins?.some(rule => rule.eventId === event.id && rule.characterId === characterId);
  const content = JSON.stringify([event.relatedCharacterIds, event.name, event.description, event.axisBeat, event.objective, event.narrativeVariants, actions]);
  if (!joinsHere && !content.includes(`"${characterId}"`) && !names(content, aliases)) return undefined;
  if (authored(runtime, event.id, characterId)) return 'authored';
  return joinsHere || [event.name, event.objective, ...actions.flatMap(a => [a.label, a.actionText])].some(text => names(text, aliases)) ? 'separate' : 'absent';
}

/** 删掉写到这些人的分句；「甲、乙」这样的并列只去掉本人。 */
function withoutNames(text: string, aliases: string[]): string {
  let out = text;
  for (const name of aliases) out = out.split(name + '、').join('').split('、' + name).join('');
  const clauses = out.match(/[^，。；！？\n]+[，。；！？\n]*/g) ?? [];
  const kept = clauses.filter(clause => !names(clause, aliases)).join('');
  return kept.replace(/[，；]$/, '。');
}

/** 固定要点与固定正文按整句去掉，不留半句。 */
const withoutSentences = (text: string, aliases: string[]): string =>
  (text.match(/[^。！？\n]+[。！？\n]*/g) ?? []).filter(sentence => !names(sentence, aliases)).join('');

const eventOf = (runtime: unknown, eventId: string | undefined): AnyEvent | undefined =>
  (runtime as { events?: AnyEvent[] } | undefined)?.events?.find(event => event?.id === eventId);

/** 正文出口：在缺席版之后套一层。没有拒绝过人时原样返回。 */
export function applyRefusalNarrative<T>(view: T, runtime: unknown): T {
  const config = absenceVariantsConfig().companionRefusals, shown = view as unknown as AnyEvent;
  if (!config || !absenceVariantsActive() || !shown?.id) return view;
  let next: (AnyEvent & { mustReach?: string }) | undefined;
  for (const characterId of absentCompanionIds(runtime)) {
    const mode = refusalMode(runtime, eventOf(runtime, shown.id) ?? shown, characterId);
    if (mode !== 'separate' && mode !== 'absent') continue;
    next ??= { ...shown };
    const aliases = aliasesOf(characterId);
    if (mode === 'absent') {
      if (names(next.axisBeat, aliases) || names(next.description, aliases) || names(next.mustReach, aliases)) {
        // 「本拍必须达成」若仍点名要他到场，模型会被两头拉扯；换成去掉他之后的拍点。
        next.mustReach = withoutNames(next.mustReach || next.axisBeat || next.description || '', aliases) || next.objective || '';
      }
      for (const key of ['description', 'axisBeat'] as const) if (typeof next[key] === 'string') next[key] = withoutNames(next[key]!, aliases);
    }
    next.description = config[mode].replaceAll('{name}', entityName('character', characterId)) + (next.description || '');
  }
  return (next ?? view) as T;
}

/** 此刻算不在场的被拒绝者：当前进行的拍里有一拍是找他／由他来办的，就不算。 */
export function refusedAbsentIds(runtime: unknown): string[] {
  if (!absenceVariantsActive()) return [];
  const active = ((runtime as { activeEventIds?: string[] } | undefined)?.activeEventIds ?? []);
  return absentCompanionIds(runtime)
    .filter(id => !active.some(eventId => refusalMode(runtime, eventOf(runtime, eventId), id) === 'separate'));
}

/** 步骤卡：他顺带在场的拍去掉他的在场、固定要点与核对词；找他的拍把他留在场上。退场（cast.exit）与账目不动。 */
export function refusedSceneCast(runtime: unknown, eventId: string | undefined): { gone: string[]; stays: string[] } {
  const gone: string[] = [], stays: string[] = [];
  if (!absenceVariantsActive()) return { gone, stays };
  for (const id of absentCompanionIds(runtime)) {
    (refusalMode(runtime, eventOf(runtime, eventId), id) === 'separate' ? stays : gone).push(id);
  }
  return { gone, stays };
}
export function withoutRefusedFacts<T>(scene: T, characterIds: string[]): T {
  const s = scene as unknown as AnyScene;
  if (!s || !characterIds.length) return scene;
  const aliases = characterIds.flatMap(aliasesOf), next: AnyScene = { ...s };
  if (s.fixedFacts) next.fixedFacts = s.fixedFacts.filter(fact => !names(fact, aliases));
  if (s.factChecks) next.factChecks = s.factChecks.filter(group => !names(group.join('\n'), aliases));
  if (s.fallbackText) next.fallbackText = withoutSentences(s.fallbackText, aliases) || undefined;
  if (s.previousBeat) next.previousBeat = withoutNames(s.previousBeat, aliases);
  return next as unknown as T;
}
