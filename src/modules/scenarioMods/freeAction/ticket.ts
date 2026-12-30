/**
 * 自由行动票：模型只报“玩家这一句做了什么”（类、变体、对谁、轻重、是否真做了、原话证据、手段物品），
 * 全部是固定枚举或代码生成名单里的 id；本文件只做名单生成与票的校验，不读数值、不结算。
 * 不对玩家原话做任何关键词/正则匹配：是否真做了由模型填 performed，原话只用于“确有此话”的连续子串核对。
 * 唯一例外：自服句（目录外 selfConsumableIntent 判定）里没对象的给予票直接丢，自服由 selfConsumable 本地结算。
 */
import type { SaveData } from '@/types/game';
import { contentDefinition, contentName } from '../entityCatalog';
import { isKeyItem } from '../keyItems';
import { relationshipOf } from '../ledger/affinityIdentity';
import { readLocalMemoryCapsule } from '../legacyNarratorPacket';
import { itemEffectOf } from './itemUse';
import { freeActionConfig, variantSpecOf, enabledVariants, type ActionClass, type Degree } from './config';
import { gateText } from './facts';
import { logGateRefusal } from './refusalLog';
import { scenarioPlayerId } from '../playerIdentity';
import { selfConsumableTarget } from '../selfConsumableIntent';
import { getRegistryCanonicalId, isRegistryPerson } from '../characterResolver';
import { tierOf } from '../affinityLadder';
import { attitudeLabelOf, affinityBandLabel, affinityBandOf, resolveCharacterPhases } from '../characterPhases';
import { packText } from '@/modules/contentPacks';
import { GAME_NUMBERS } from '../../sceneModule/numbers';

export interface FreeActionTicket {
  actionClass: ActionClass;
  variant: string;
  targetId: string | null;
  degree: Degree;
  performed: 'yes';
  evidence: string;
  itemId: string | null;
  /** 模型对这次举动好感变化的评估（可选）；只在代码基础值 ± affinity.floatBand 内生效，基础值为 0 时不采用。 */
  affinityDelta?: number;
}
/** 一张票的结构化事实：做的什么（类、变体）、对谁、用什么、原话证据。成没成由执行的地方另记（affinityJudge 的逐票执行事实）。 */
export type TicketFact = Pick<FreeActionTicket, 'variant' | 'targetId' | 'itemId' | 'evidence'> & { actionClass: string };
export interface RosterEntry { id: string; name: string }
export interface ItemEntry { id: string; name: string }
export interface TicketDiscard { reason: string; key?: string }
/** refusals：证据已核对通过、但目标或手段物品无效的票——不结算，只留一行“未发生”事实给叙事与界面回执。 */
export interface TicketValidation {
  tickets: FreeActionTicket[]; discards: TicketDiscard[]; refusals: string[];
  /**
   * 票已核对是玩家原话里的事，但没成事（对象不在场、手段物品不在背包、被同一对象的另一张票挤掉）：逐张留着做的什么、对谁、用什么和原话证据。
   * 好感判定据此不给依据落在它上面的正向分。被挤掉的票只有确认与留下的那张是同一个动作的重复识别（sameTicketAction）才不单记。证据是已核对的完整片段，不按提示的字数上限截短。
   */
  unexecuted: TicketFact[];
  /** 模型明确报了“其他”（performed=yes）的票数：没有结算规则，只作叙述；界面据此给一条持久回执。 */
  others: number;
}

const TICKET_KEYS = ['actionClass', 'variant', 'targetId', 'degree', 'performed', 'evidence', 'itemId', 'affinityDelta'];
const OPTIONAL_KEYS = ['targetId', 'itemId', 'affinityDelta'];

const runtimeOf = (save: unknown): any => (save as any)?.世界?.状态?.剧本模组;
export const playerIdOf = (save: unknown): string | undefined => scenarioPlayerId(save);
/** 本存档剧本正典里的人物条目（只读）。 */
export const canonCharacterOf = (save: unknown, id: string): { id: string } | undefined =>
  (runtimeOf(save)?.canon?.characters as Array<{ id: string }> | undefined)?.find(item => item?.id === id);

/**
 * 在场名单：叙事真正用的 readLocalMemoryCapsule().presentNames 对应的人物（带 id）；排除玩家自己。
 * 要有关系档案或正典记录（后者的档案由 prepare/settle 在结算时懒登记，这里只读不写）。
 */
export function freeActionRosterOf(save: SaveData): RosterEntry[] {
  const capsule = readLocalMemoryCapsule(save, undefined, []);
  if (!capsule.presentNames.length) return [];
  const player = playerIdOf(save), seen = new Set<string>(), roster: RosterEntry[] = [];
  for (const actor of capsule.presentActors) {
    const id = actor.characterId;
    if (!id || id === player || seen.has(id) || !(relationshipOf(save as any, id) || canonCharacterOf(save, id))) continue;
    seen.add(id);
    roster.push({ id, name: actor.panelName || actor.name });
    if (roster.length >= freeActionConfig().ticket.rosterMax) break;
  }
  return roster;
}

/** 此刻在场的人物 id（不受名单人数上限限制）；场景没有登记在场人物时为空集。 */
export function presentCharacterIdsOf(save: SaveData): Set<string> {
  return new Set(readLocalMemoryCapsule(save, undefined, []).presentActors.flatMap(actor => actor.characterId ? [actor.characterId] : []));
}

/** 背包里数量>0 的物品（物品 id → 名称、是否已装备）。 */
function backpackEntries(save: SaveData): Array<{ id: string; name: string; equipped: boolean }> {
  const items = (save as any)?.角色?.背包?.物品 || {};
  return Object.entries(items).flatMap(([key, raw]) => {
    const item = raw as { 物品ID?: string; 名称?: string; 类型?: string; 数量?: number; 已装备?: boolean };
    const id = item?.物品ID || key;
    if (!(Number(item?.数量) > 0) || item?.类型 === '功法') return [];
    return [{ id, name: item.名称 || contentName('item', id), equipped: item.已装备 === true }];
  });
}

/** 校验用的完整名单：重要道具（R-091）不进可用物品清单。 */
export function freeActionItemIds(save: SaveData): Set<string> {
  return new Set(backpackEntries(save).map(entry => entry.id).filter(id => !isKeyItem(id)));
}

/** 提示用名单（≤ itemListMax）：先放有效果标签的，再放可赠的其余物品；已装备与剧情物品不列。 */
export function freeActionItemListOf(save: SaveData): ItemEntry[] {
  const rows = backpackEntries(save).filter(entry => !entry.equipped && contentDefinition('item', entry.id)?.storyItem !== true);
  const tagged = rows.filter(entry => itemEffectOf(entry.id).tags.length > 0);
  const rest = rows.filter(entry => itemEffectOf(entry.id).tags.length === 0);
  return [...tagged, ...rest].slice(0, freeActionConfig().ticket.itemListMax).map(({ id, name }) => ({ id, name }));
}

/** 去掉空白后的文本（不用正则）。 */
export function squash(text: string): string {
  return [...String(text ?? '').normalize('NFKC')].filter(ch => ch.trim() !== '').join('');
}

export function evidenceBelongs(playerText: string, evidence: string): boolean {
  const needle = squash(evidence);
  return needle.length >= 2 && squash(playerText).includes(needle);
}

/**
 * 标点、符号所在的码点区间（去空白、NFKC 归一之后的文本）：ASCII 与 Latin-1 的标点符号、通用标点、各类符号块、中日韩标点、竖排与小写变体标点、全角半角符号。
 * 它们只是两段话之间的边界，不算话的内容。按码点判断，不用正则。
 */
const BOUNDARY_MARK_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x21, 0x2f], [0x3a, 0x40], [0x5b, 0x60], [0x7b, 0x7e], [0xa1, 0xbf], [0xd7, 0xd7], [0xf7, 0xf7],
  [0x2000, 0x2bff], [0x2e00, 0x2e7f], [0x3000, 0x3004], [0x3008, 0x3020], [0x3030, 0x3030], [0x303d, 0x303f], [0x30fb, 0x30fb],
  [0xfe10, 0xfe1f], [0xfe30, 0xfe6f], [0xff00, 0xff0f], [0xff1a, 0xff20], [0xff3b, 0xff40], [0xff5b, 0xff65], [0xffe0, 0xffee],
];
/** 低位代理项：一个字占两个位置时的后一半，不重复算。 */
const isBoundaryCode = (code: number): boolean => (code >= 0xdc00 && code <= 0xdfff) || BOUNDARY_MARK_RANGES.some(([from, to]) => code >= from && code <= to);

/** 一段原话片段在玩家原话里占的实字位置（每一处出现都算；边界标点不算）。只比位置，不看字面意思。 */
export function evidencePositions(playerText: string, evidence: string): Set<number> {
  const hay = squash(playerText), needle = squash(evidence), out = new Set<number>();
  if (!needle) return out;
  for (let at = hay.indexOf(needle); at >= 0; at = hay.indexOf(needle, at + 1)) {
    for (let i = at; i < at + needle.length; i++) if (!isBoundaryCode(hay.codePointAt(i)!)) out.add(i);
  }
  return out;
}

/**
 * 两段原话片段在玩家原话里有没有重叠（任何一处出现位置相交、且相交的那一截里有实字就算）。只比位置，不看字面意思。
 * 只共用一个边界标点的不算（「金钗送给凝羽，」与「，再把玉佩送给凝羽」是相邻的两件事，不是同一件事）。
 */
export function evidenceOverlaps(playerText: string, a: string, b: string): boolean {
  const right = evidencePositions(playerText, b);
  return [...evidencePositions(playerText, a)].some(at => right.has(at));
}

/**
 * 两张票是不是同一个动作被识别了两遍：做的什么（类、变体）、对谁、用什么都一样，而且一张的原话证据整个落在另一张里面（「金钗送给凝羽」与「把金钗送给凝羽」）。
 * 证据只是部分相交的（「金钗送给凝羽，再」与「，再把玉佩送给凝羽」共用一个「再」）不能确认是同一个动作，按两件事算。
 * 要用物品的动作两张票都没报出物品号（缺物）时，只知道没有可用的物品，认不出说的是不是同一件：不合并
 * （「金钗送给凝羽，再」与「把金钗送给凝羽，再把玉佩送给凝羽」——后一张里还有一件没送出的玉佩）。
 */
export function sameTicketAction(playerText: string, a: TicketFact, b: TicketFact): boolean {
  if (a.actionClass !== b.actionClass || a.variant !== b.variant || a.targetId !== b.targetId || a.itemId !== b.itemId) return false;
  if (a.itemId === null && variantSpecOf(a.actionClass, a.variant)?.needsItem) return false;
  const left = evidencePositions(playerText, a.evidence), right = evidencePositions(playerText, b.evidence);
  const [inner, outer] = left.size <= right.size ? [left, right] : [right, left];
  return inner.size > 0 && [...inner].every(at => outer.has(at));
}

/** 追加到 intent 提示里的票说明（由 config 生成：只列启用的变体）。freeAction 关闭时不调用。 */
export function ticketPromptSection(save: SaveData): { system: string; payload: Record<string, unknown> } {
  const cfg = freeActionConfig();
  const byClass = new Map<string, Array<{ variant: string; label: string; needsItem: boolean; hint?: string }>>();
  for (const row of enabledVariants()) {
    if (!byClass.has(row.actionClass)) byClass.set(row.actionClass, []);
    byClass.get(row.actionClass)!.push({ variant: row.variant, label: row.label, needsItem: row.needsItem, ...(row.hint ? { hint: row.hint } : {}) });
  }
  const system = [
    `自由行动票：玩家这句若确实对在场某人或自身做了动作，就在tickets数组出票（最多${cfg.ticket.maxPerTurn}张，每个目标最多1张）；没有就返回空数组。`,
    '每张票字段为actionClass、variant、targetId、degree、performed、evidence、itemId，外加可选的affinityDelta，不许有别的字段；除affinityDelta外不要输出任何数值。',
    `affinityDelta（可选）：你作为主持评估这次举动让对方对玩家的好感变化，整数，范围-${cfg.affinity.perBeatCap}..+${cfg.affinity.perBeatCap}，口径同候选的好感评估；代码以自己算的基础值为准，只在其上下小幅采纳你的值，对方拒绝或没做成时一律不采纳。拿不准就省略。`,
    'actionClass与variant只能取freeAction.classes里的；找不到合适变体就不出票，不要就近硬套。targetId只能取freeAction.roster里的id；itemId只能取freeAction.items里的id，用不到手段物品填null。needsItem为true的变体，玩家没有合用的物品也照样出票，itemId填null，本地会判定没成事并告知，不要因为没物品就不出票。',
    `degree取${cfg.degrees.join('|')}（轻描淡写/常规/全力或当众）。performed：玩家这一句里确实做了该动作填yes；问句、假设、转述、否定、只是想想填no；拿不准填unclear。`,
    `evidence必须逐字摘自玩家原话的连续片段（不超过${cfg.ticket.evidenceChars}字），不得改写或把两处拼起来；同一句里对几个人动手，每张票各摘一段原话里的连续片段（可以重叠）。观察、闲聊、吃饭、不可能的事不出票。`,
  ].join('');
  return {
    system,
    payload: {
      classes: [...byClass].map(([actionClass, variants]) => ({ actionClass, variants })),
      roster: freeActionRosterOf(save),
      items: freeActionItemListOf(save),
    },
  };
}

/**
 * 校验模型报来的票，失败即丢弃（不追问、不降级结算）。
 * 名单一律从存档重新算，不信提示里发过的那份。
 */
export function validateFreeActionTickets(raw: unknown, playerText: string, save: SaveData): TicketValidation {
  const cfg = freeActionConfig(), result: TicketValidation = { tickets: [], discards: [], refusals: [], unexecuted: [], others: 0 };
  const drop = (reason: string, key?: string) => { result.discards.push({ reason, ...(key ? { key } : {}) }); };
  /** 被同一对象的另一张票挤掉的票：那个动作同样没有执行，留到最后与留下的票对一遍再记（见函数末尾）。 */
  const crowded: TicketFact[] = [];
  const slots = { player: String((save as any)?.角色?.身份?.名字 || '你'), target: '' };
  const idOrNull = (value: unknown): string | null => typeof value === 'string' && value !== '' && value !== 'null' ? value : null;
  const clipped = (evidence: string): string => [...evidence].slice(0, cfg.ticket.evidenceChars).join('');
  const refuse = (reason: 'target_unavailable' | 'item_unavailable' | 'key_item' | 'dropped', discard: string, key: string | undefined, fact: TicketFact) => {
    drop(discard, key);
    (reason === 'dropped' ? crowded : result.unexecuted).push(fact);
    logGateRefusal(reason, 'ticket', undefined, { discard, ...(key ? { ticketKey: key } : {}) });
    const text = gateText(reason, slots);
    if (!result.refusals.includes(text)) result.refusals.push(text);
  };
  if (raw === undefined) return result;
  if (!Array.isArray(raw)) { drop('not_array'); return result; }
  if (raw.length > cfg.ticket.maxPerTurn) drop('too_many');
  const roster = new Map(freeActionRosterOf(save).map(entry => [entry.id, entry]));
  const itemIds = freeActionItemIds(save), picked = new Map<string, { ticket: FreeActionTicket; weight: number }>();
  for (const item of raw.slice(0, cfg.ticket.maxPerTurn)) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { drop('bad_item'); continue; }
    const t = item as Record<string, unknown>, keys = Object.keys(t);
    const label = typeof t.variant === 'string' && typeof t.actionClass === 'string' ? `${t.actionClass}.${t.variant}` : undefined;
    if (keys.some(key => !TICKET_KEYS.includes(key))) { drop('extra_fields', label); continue; }
    if (TICKET_KEYS.some(key => !OPTIONAL_KEYS.includes(key) && !(key in t))) { drop('missing_fields', label); continue; }
    if (!cfg.actionClasses.includes(t.actionClass as ActionClass)) { drop('bad_class'); continue; }
    if (t.actionClass === 'other') { if (t.performed === 'yes') result.others += 1; continue; } // 观察、闲聊等：不结算，也不算丢弃
    const spec = typeof t.variant === 'string' ? variantSpecOf(t.actionClass as string, t.variant) : undefined;
    if (!spec) { drop('bad_variant', label); continue; }
    /** 这张票报的事实（对象、物品按当时已核对到的填；没成事的票也照样留着）。证据留已核对的完整片段、不截短：截掉的那一截会变成没人管的原话，能被拿去领分。 */
    const factOf = (targetId: string | null, itemId: string | null): TicketFact =>
      ({ actionClass: spec.actionClass, variant: spec.variant, targetId, itemId, evidence: t.evidence as string });
    if (!spec.enabled || spec.route === 'none') { drop('variant_disabled', label); continue; }
    if (!cfg.degrees.includes(t.degree as Degree)) { drop('bad_degree', label); continue; }
    if (t.performed !== 'yes') { drop(cfg.performed.includes(String(t.performed)) ? 'not_performed' : 'bad_performed', label); continue; }
    // 证据先核对：证据不过的票连“未发生”事实也不发（防止凭空杜撰的票误伤）。
    if (typeof t.evidence !== 'string' || !evidenceBelongs(playerText, t.evidence)) { drop('bad_evidence', label); continue; }
    // 模型常把“空”写成字符串 "null" / ""，按空处理。无对象的变体（自修、场面）不看模型报的 targetId，一律置空，也不查名单与关系。
    const targetless = spec.target === 'none';
    let reported = t.targetId === 'null' || t.targetId === '' ? null : t.targetId;
    // 无名来敌（REPORT-8091-98199e80 P1）：对不是任何已知人物（关系档、本存档正典、角色总表里的个人）的目标出手，置空后按「对来敌出手」判定，只结算玩家一方；
    // 点名的已知人物不在场照旧拒。敌人种类 id（lcq.enemy.*）与模型编的 id 都算无名来敌。
    const foe = !targetless && cfg.ticket.unlistedFoe.variants.includes(`${spec.actionClass}.${spec.variant}`)
      && !(typeof reported === 'string' && roster.has(reported))
      && !(typeof reported === 'string' && (relationshipOf(save as any, reported) || canonCharacterOf(save, reported) || isRegistryPerson(reported)));
    if (foe) reported = null;
    if (!targetless && !foe) {
      // 自服（「服下朱箓蛇丹」）不是给人：交 selfConsumable 本地结算，这张没对象的给予票直接丢，不出「未发生」（05e63d31 真机 MED1）。
      if (spec.actionClass === 'give' && (typeof reported !== 'string' || !roster.has(reported)) && selfConsumableTarget(save, playerText)) { drop('self_use', label); continue; }
      if (typeof reported !== 'string' || !roster.has(reported)) { refuse('target_unavailable', 'target_not_present', label, factOf(idOrNull(reported), idOrNull(t.itemId))); continue; }
      if (!relationshipOf(save as any, reported) && !canonCharacterOf(save, reported)) { refuse('target_unavailable', 'target_no_record', label, factOf(reported, idOrNull(t.itemId))); continue; }
    }
    const targetId = targetless || foe ? null : reported as string;
    // 不需要物品的变体：模型顺手带的 itemId 直接置空，不让整张票作废。
    let itemId = t.itemId === 'null' || t.itemId === '' ? null : t.itemId ?? null;
    if (!spec.needsItem) itemId = null;
    else if (itemId !== null && (typeof itemId !== 'string' || !itemIds.has(itemId))) {
      // 只给确实持有的重要道具换台词，误报未持有的物品仍按缺物退回。
      const heldKeyItem = isKeyItem(itemId) && backpackEntries(save).some(entry => entry.id === itemId);
      refuse(heldKeyItem ? 'key_item' : 'item_unavailable', 'bad_item_id', label, factOf(targetId, idOrNull(itemId)));
      continue;
    }
    // 每个目标最多一张：同一人被报了几张，留分量最重的（变体行的好感基础点绝对值最大者；并列取先报的），其余丢弃。无对象的票按类去重。
    const pickKey = targetId ?? `class:${spec.actionClass}`, weight = Math.abs(spec.base ?? 0), prior = picked.get(pickKey);
    // 被挤掉的那张证据已核对、确是玩家做的事：不结算，但要留一行“未发生”，否则叙事会把它写成已成。
    if (prior && prior.weight >= weight) { refuse('dropped', 'duplicate_target', label, factOf(targetId, itemId as string | null)); continue; }
    if (prior) refuse('dropped', 'duplicate_target', `${prior.ticket.actionClass}.${prior.ticket.variant}`, prior.ticket);
    // 好感浮动位：不是有限数字就当没报（不作废整张票）；先钳到单拍上限。
    const floated = !targetless && !foe && typeof t.affinityDelta === 'number' && Number.isFinite(t.affinityDelta)
      ? Math.max(-cfg.affinity.perBeatCap, Math.min(cfg.affinity.perBeatCap, Math.round(t.affinityDelta))) : undefined;
    picked.set(pickKey, {
      weight,
      ticket: {
        actionClass: t.actionClass as ActionClass, variant: spec.variant, targetId, degree: t.degree as Degree,
        performed: 'yes', evidence: clipped(t.evidence), itemId: itemId as string | null,
        ...(floated !== undefined ? { affinityDelta: floated } : {}),
      },
    });
  }
  result.tickets = [...picked.values()].map(entry => entry.ticket);
  // 被挤掉的票：只有确认与留下的某张票是同一个动作的重复识别（做的什么、对谁、用什么都一样，证据一张整个落在另一张里），成没成才跟着留下的那张走、不单记；
  // 其余的都是另一件没有执行的事（「把金钗送给她，再把玉佩送给她」的玉佩——哪怕两段证据共用了一个「再」字），逐张记进没成事的票。
  for (const fact of crowded) if (!result.tickets.some(kept => sameTicketAction(playerText, kept, fact))) result.unexecuted.push(fact);
  return result;
}

/**
 * 本地兜底票：意图模型没给无对象自身行动（调息疗伤、休整……）出票时，按变体的 localTicketWords 在原话里找明说的词。
 * 词所在小句里有否定字（ticket.local.negators）、或原话含 excludeWords（为他人疗伤、双修这类）就不出；同一类已经有票、或票数到顶也不出。
 * 出的票和模型的票一样过闸门与判定，证据就是命中的那个词（原话子串）。
 */
export function localTargetlessTickets(playerText: string, existing: readonly FreeActionTicket[] = []): FreeActionTicket[] {
  const cfg = freeActionConfig(), local = cfg.ticket.local, hay = squash(playerText), out: FreeActionTicket[] = [];
  // 只在模型一张票都没给时补票：模型已报的票（含对人的票）原样保留，不再叠一张自身恢复。
  if (!hay || existing.length || local.excludeWords.some(word => hay.includes(squash(word)))) return out;
  const clauseStart = (at: number): number => Math.max(...[...'，。；！,.;!、'].map(mark => hay.lastIndexOf(mark, at - 1))) + 1;
  // 同一分句里、词前出现否定字或“替/帮/给…”这类为他人做的字，就不算自己在做。
  const negated = (at: number): boolean => [...hay.slice(clauseStart(at), at)].some(ch => local.negators.includes(ch) || local.helperMarks.includes(ch));
  for (const row of enabledVariants()) {
    if (existing.length + out.length >= cfg.ticket.maxPerTurn) break;
    const spec = variantSpecOf(row.actionClass, row.variant);
    if (!spec || spec.target !== 'none' || spec.route === 'none' || !spec.localTicketWords?.length) continue;
    if ([...existing, ...out].some(ticket => ticket.actionClass === spec.actionClass)) continue;
    const word = spec.localTicketWords.map(squash).find(needle => { const at = hay.indexOf(needle); return needle.length >= 2 && at >= 0 && !negated(at); });
    if (!word) continue;
    out.push({ actionClass: spec.actionClass as ActionClass, variant: spec.variant, targetId: null, degree: local.degree, performed: 'yes', evidence: [...word].slice(0, cfg.ticket.evidenceChars).join(''), itemId: null });
  }
  return out;
}

// ───────────── 好感影响 impacts（AI 好感判定协议，人物关系方案 PR-B） ─────────────
/**
 * 裁判请求（行动识别）顺带报的好感影响：恒为数组，空数组＝这一句对谁都没有影响；每人每轮最多一条。
 * 模型只报闭集档位（-maxAbsTier..+maxAbsTier 的整数）和玩家原话依据，不报分值；分值由代码换算（affinityJudge.tierAffinityDelta）。
 * 这里只做名单与校验：依据只核对「确是玩家原话里的连续片段」，不按关键词判善恶；问句、假设、转述由模型按提示不列。
 */
export interface AffinityImpact { id: string; tier: number; ev: string }
export interface ImpactDiscard { reason: string; id?: string }
/** ok＝拿到数组（可以是空的）；missing_field＝回包没有 impacts 字段；bad_shape＝不是数组。后两种一律按没有影响算，不回退旧通道。 */
export type ImpactStatus = 'ok' | 'missing_field' | 'bad_shape';
export interface ImpactValidation { status: ImpactStatus; impacts: AffinityImpact[]; discards: ImpactDiscard[] }

const IMPACT_KEYS = ['id', 'tier', 'ev'];
export const affinityJudgeConfig = () => GAME_NUMBERS.affinity.judge;
const clip = (text: unknown, chars: number): string => [...String(text ?? '')].slice(0, chars).join('');

export interface AffinityPerson {
  id: string; name: string; stance: string; relation?: string;
  /** 五档好感的档名正文（affinity.band.<id>）：对此人的检定难度按这一档修正。 */
  band: string;
  /** 此人眼下握有、可以谈的筹码（当前命中的人物阶段的筹码标签正文）；判不准的阶段不带。 */
  leverage?: string[];
  phase?: string;
  /** 此人眼下在图谋的事（本拍世界行动合同里登记在他名下的目标）；没有登记就不带，不拿身份顶替。 */
  motive?: string;
  /** 本关身份。只说明他是谁，不是动机。 */
  identity?: string;
  /** 与玩家之间的大事（大事记忆，最近的在后）：不被近期闲事挤掉。 */
  keyMemories?: string[];
  /** 最近几条个人记忆。 */
  memories?: string[];
}

/**
 * 此人眼下的图谋：当前锚点事件（没有锚点时看活跃事件）的世界行动合同里登记在他名下的目标摘要。只读。
 * 现行合同在 worldActor.decisionCore.actors[]（按人物稳定 ID 认人）的 agendas[].goal；旧结构 worldActor.agendas[]（条目自带 characterId）兼容。
 * 只取 goal 这一句：合同里的私有知情（knowledge、knowledgeFacts）、约束与解除条件、资源、性格、关系、叙事护栏等内部决策依据一概不带。合同里没有他就返回空。
 */
function agendaGoalOf(save: SaveData, id: string): string | undefined {
  const runtime = runtimeOf(save);
  type Agenda = { id?: string; characterId?: string; goal?: unknown };
  const events = (runtime?.events || []) as Array<{ id: string; worldActor?: { agendas?: Agenda[]; decisionCore?: { actors?: Array<{ characterId?: string; agendas?: Agenda[] }> } } }>;
  const anchorId = runtime?.actorEngine?.anchorEventId, activeId = runtime?.actorEngine?.activeAgendaId;
  const stable = (ref: unknown): string | undefined => typeof ref === 'string' && ref ? getRegistryCanonicalId(ref) || ref : undefined;
  const me = stable(id);
  const mineIn = (event: (typeof events)[number]): Agenda[] => [
    ...(event.worldActor?.decisionCore?.actors || []).filter(actor => stable(actor?.characterId) === me).flatMap(actor => actor.agendas || []),
    ...(event.worldActor?.agendas || []).filter(agenda => stable(agenda?.characterId) === me),
  ].filter(agenda => typeof agenda?.goal === 'string' && agenda.goal.trim() !== '');
  // 锚点事件优先；它的合同里没有此人，再看其余活跃事件。
  const anchored = events.filter(event => event.id === anchorId), active = events.filter(event => event.id !== anchorId && (runtime?.activeEventIds || []).includes(event.id));
  const mine = [...anchored, ...active].map(mineIn).find(list => list.length) || [];
  const picked = mine.find(agenda => agenda.id === activeId) || mine[0];
  return picked ? String(picked.goal).trim() : undefined;
}

/** 此人身上的大事记忆（actorMemory 里带 major_episode 标签的：自由行动的大幅好感变化、人物线回应里的大事），按发生先后。 */
function majorEpisodeSummariesOf(save: SaveData, id: string): string[] {
  const episodes = (runtimeOf(save)?.actorEngine?.actorMemory?.[id]?.episodes || []) as Array<{ id?: string; summary?: unknown; tags?: unknown; occurredAtTurn?: number }>;
  return episodes.filter(item => Array.isArray(item?.tags) && item.tags.includes('major_episode') && typeof item.summary === 'string' && item.summary.trim() !== '')
    .sort((x, y) => (Number(x.occurredAtTurn) || 0) - (Number(y.occurredAtTurn) || 0) || (String(x.id) < String(y.id) ? -1 : 1))
    .map(item => String(item.summary));
}

/**
 * 裁判请求用的精简人物上下文：立场（好感档与当前关系名）、动机（眼下的图谋）、身份、关键记忆与近期记忆。只读存档。
 * 不带内部备注、底线、现实约束的原因与解除条件；人物阶段只带档名、当前说明和筹码标签，不带好感上下限数字、未来事件、窗口关闭条件。
 */
export function affinityPeopleOf(save: SaveData): AffinityPerson[] {
  const cfg = affinityJudgeConfig().context;
  return freeActionRosterOf(save).map(entry => {
    const profile = relationshipOf(save as any, entry.id)?.profile as { 好感度?: unknown; 与玩家关系?: unknown; 记忆?: unknown } | undefined;
    const favor = Number(profile?.好感度) || 0, tier = tierOf(favor);
    const phase = resolveCharacterPhases(save, entry.id);
    const leverage = phase.leverage.map(tag => packText(`phase.leverage.${tag}`));
    const canon = canonCharacterOf(save, entry.id) as { role?: unknown } | undefined;
    const motive = agendaGoalOf(save, entry.id);
    const keyMemories = majorEpisodeSummariesOf(save, entry.id).slice(-cfg.keyMemories).map(item => clip(item, cfg.memoryChars));
    const memories = (Array.isArray(profile?.记忆) ? profile.记忆 : []).filter((item): item is string => typeof item === 'string' && item.trim() !== '')
      .map(item => clip(item, cfg.memoryChars)).filter(item => !keyMemories.includes(item)).slice(-cfg.memories);
    return {
      id: entry.id, name: entry.name, stance: attitudeLabelOf(entry.id, favor) ?? `${tier.name}：${tier.gist}`, band: affinityBandLabel(affinityBandOf(favor)),
      ...(phase.descriptions.length ? { phase: phase.descriptions.join('') } : {}),
      ...(leverage.length ? { leverage } : {}),
      ...(typeof profile?.与玩家关系 === 'string' && profile.与玩家关系 ? { relation: profile.与玩家关系 } : {}),
      ...(motive ? { motive: clip(motive, cfg.motiveChars) } : {}),
      ...(typeof canon?.role === 'string' && canon.role ? { identity: clip(canon.role, cfg.motiveChars) } : {}),
      ...(keyMemories.length ? { keyMemories } : {}),
      ...(memories.length ? { memories } : {}),
    };
  });
}

/** 追加到 intent 提示里的 impacts 说明与人物上下文。affinity.judge.enabled 关闭时不调用。 */
export function impactsPromptSection(save: SaveData): { system: string; payload: { affinityPeople: ReturnType<typeof affinityPeopleOf> } } {
  const cfg = affinityJudgeConfig(), max = cfg.maxAbsTier;
  const system = [
    '好感影响impacts（必填，恒为数组）：玩家这一句里确实对affinityPeople里某人做了或说了什么、足以改变对方对玩家看法的，才列一条{"id","tier","ev"}，不许有别的字段；没有就返回空数组。寒暄、问路、打听、观察、例行公事一律不列。',
    `id只能取affinityPeople里的id，每人最多一条。tier只填整数档位-${max}..${max}，不要输出分值：-3重大伤害或背叛，-2明显冒犯或损害，-1轻微冒犯，1小的善意或体贴，2明显帮助或投其所好，3重大恩情（救命、履行重诺、为对方担大风险）。`,
    '按affinityPeople里此人的motive（他眼下在图谋的事，没有这一项就是没有登记，不要拿identity当动机）、identity（身份）、stance、keyMemories（与玩家之间的大事）和memories（近期记忆）判断这件事对他意味着什么，同一件事对不同的人档位可以不同。',
    'band是此人与玩家情分的粗档（只影响求他办事的难易，不要据此加减档位），leverage是此人眼下握有、可以拿来谈的筹码（没有这一项就是没有，也不算已经给了玩家），玩家这句话帮到或损到其中一项时按它对此人的分量定档。',
    `ev必须逐字摘自玩家原话的连续片段（不超过${cfg.evidenceChars}字）。问句、假设、转述别人的话、否定、只是想想的不列；只许诺将来要做的不按已经做到算。`,
  ].join('');
  return { system, payload: { affinityPeople: affinityPeopleOf(save) } };
}

/** 校验模型报来的 impacts；不合格的条目归零并留原因（调用方记统计），不追问、不回退。名单从存档重新算。 */
export function validateAffinityImpacts(raw: unknown, playerText: string, save: SaveData): ImpactValidation {
  if (raw === undefined) return { status: 'missing_field', impacts: [], discards: [{ reason: 'missing_field' }] };
  if (!Array.isArray(raw)) return { status: 'bad_shape', impacts: [], discards: [{ reason: 'not_array' }] };
  const cfg = affinityJudgeConfig(), roster = new Set(freeActionRosterOf(save).map(entry => entry.id));
  const impacts = new Map<string, AffinityImpact>(), discards: ImpactDiscard[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { discards.push({ reason: 'bad_item' }); continue; }
    const row = item as Record<string, unknown>, id = typeof row.id === 'string' ? row.id : undefined;
    const drop = (reason: string) => { discards.push({ reason, ...(id ? { id } : {}) }); };
    if (Object.keys(row).some(key => !IMPACT_KEYS.includes(key))) { drop('extra_fields'); continue; }
    if (IMPACT_KEYS.some(key => !(key in row))) { drop('missing_fields'); continue; }
    if (!id || !roster.has(id)) { drop('unknown_target'); continue; }
    if (typeof row.tier !== 'number' || !Number.isInteger(row.tier) || Math.abs(row.tier) > cfg.maxAbsTier) { drop('bad_tier'); continue; }
    if (row.tier === 0) continue; // 模型明说「无影响」：不算丢弃
    if (typeof row.ev !== 'string' || !evidenceBelongs(playerText, row.ev)) { drop('bad_evidence'); continue; }
    if (impacts.has(id)) { drop('duplicate_target'); continue; }
    impacts.set(id, { id, tier: row.tier, ev: clip(row.ev, cfg.evidenceChars) });
  }
  return { status: 'ok', impacts: [...impacts.values()], discards };
}
