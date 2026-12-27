/**
 * 旧档里的旧静态关系文字 → 现在的文字（规则库 R-087；PR #286 合并复核 P1-1、P1-2）。
 *
 * R-087 清掉各关静态人物卡和预填关系里写死的亲密名分之前，这些文字已经随建档抄进了存档：
 *   - 人物卡的归属职分（canon.characters[].affiliations[].role，如「舞阳侯府(正妻)」）；
 *   - 预填关系名（canon.playerRelationships[].relation，建档时又抄进 社交.关系[id].与玩家关系，如孙寿「情人」）；
 *   - 预填共同记忆（canon.playerRelationships[].memories，建档时又抄进 社交.关系[id].记忆）。
 * 旧档里它们照旧进提示词，旧预填标签还会被当成名分已确立、放开亲密称呼。
 *
 * 做法是定向投影：按人物 id（归属再加势力 id）**逐字**对上已知旧文才换成现在的文字（或删掉）。
 * 对不上的一律不动——玩家改写过的、模型后来写的、别的势力身份、NPC 之间的关系都不碰；不按关键词批量重置。
 * 有确认回执的名分（lineRelationLabels 回执，标签与回执逐字相同）即使与旧预填同文也保留。
 * 好感数值不动。
 *
 * 关系标签是很短的词（「情人」），光凭同文不能断定它就是那句旧预填——玩家后来自己写成同一个词的不该被改掉。
 * 所以社交层的标签要有来源证据才换：这份存档自己烘焙的静态预填（当前关的 canon.playerRelationships，或地图入口关存下的出发关快照）
 * 里，这个人的预填关系名还是同一句旧文。证据不在的（静态预填已经是现文）原文留着不动，它算不算数由确认回执管（lineRelationLabels.ts）。
 * 记忆只换逐字命中的那几条，别的记录的顺序和次数不动。
 *
 * 关系记录按人物 id 找；姓名键、没写角色 ID 的旧记录按键或名字唯一对上这个人也认，不会漏。
 *
 * 相识账本：旧预填标签里带归属词的（「情人」「夫妻」「侍妾」），当初被账本当成「已归入」记了一笔。标签投影成不再表示归属的文字时，
 * 这一笔跟着降回「见过」（encountered）——账本里「已归入」只可能来自关系标签，而这条标签就是那句旧预填。
 *
 * 对照表 legacyRelationText.json 由国家线解耦（PR #285）之前与现在的关卡文件逐关比对得出，范围见表头 note。
 */
import type { SaveData } from '@/types/game';
import table from './legacyRelationText.json';
import { relationshipOf, resolveRelationshipId } from './ledger/affinityIdentity';
import { relationLabelMatchesReceipt } from './lineRelationLabels';
import { JOINED_RELATION_RE, affirmsRelation } from './acquaintanceLedger';

type TextMap = Record<string, string | null>;
interface LegacyEntry { affiliationRole?: Record<string, TextMap>; relation?: Record<string, string>; memory?: TextMap }
const LEGACY = (table as unknown as { characters: Record<string, LegacyEntry> }).characters;
/** 只认对照表自己的键：id 或文字碰上 constructor、__proto__ 这类原型键时不得取到继承来的东西。 */
const own = <T>(record: Record<string, T> | undefined, key: unknown): T | undefined =>
  record && typeof key === 'string' && Object.hasOwn(record, key) ? record[key] : undefined;

/** 人物卡归属里的旧职分：换成现在的职分；现在已不写职分的只去掉职分，势力归属本身留着。返回改了几处。 */
export function projectLegacyAffiliationRoles(character: any): number {
  const roles = own(LEGACY, character?.id)?.affiliationRole;
  if (!roles || !Array.isArray(character.affiliations)) return 0;
  let changed = 0;
  for (const affiliation of character.affiliations) {
    const known = own(roles, affiliation?.factionId);
    if (!known || !Object.hasOwn(known, String(affiliation.role))) continue;
    const next = known[String(affiliation.role)];
    if (next === null) delete affiliation.role; else affiliation.role = next;
    changed++;
  }
  return changed;
}

function projectMemories(list: unknown, known: TextMap | undefined): { list: unknown; changed: number } {
  if (!known || !Array.isArray(list)) return { list, changed: 0 };
  let changed = 0;
  // 只动命中的元素。换成的现文档里已经有一条时（新旧预填并存），命中的旧文直接去掉，不留两条一样的预填；无关记录不去重。
  const present = new Set(list.filter(item => typeof item !== 'string' || !Object.hasOwn(known, item)));
  const next = list.flatMap(item => {
    if (typeof item !== 'string' || !Object.hasOwn(known, item)) return [item];
    changed++;
    const replacement = known[item];
    if (replacement === null || present.has(replacement)) return [];
    present.add(replacement);
    return [replacement];
  });
  return { list: changed ? next : list, changed };
}

type RelationRecord = { 角色ID?: unknown; 名字?: unknown; 与玩家关系?: unknown; 记忆?: unknown };
const NO_RECORDS = { 社交: { 关系: {} } };
/**
 * 这个人的关系记录。按角色 ID 找；找不到时再认姓名键、没写角色 ID 的旧记录（读档修补在补人物 ID 之前跑）：
 * 记录键或名字唯一对上这个人、且这样的记录只有一条才算。只读，不在这里补 ID。
 */
function recordOf(save: any, characterId: string, characters: Array<{ id: string; name: string }>): RelationRecord | undefined {
  const byId = relationshipOf(save, characterId)?.profile as RelationRecord | undefined;
  if (byId) return byId;
  const named = (Object.entries(save?.社交?.关系 || {}) as Array<[string, RelationRecord]>).filter(([key, npc]) => npc && typeof npc === 'object' && !npc.角色ID
    && [key, npc.名字].some(name => typeof name === 'string' && resolveRelationshipId(NO_RECORDS, name, characters) === characterId));
  return named.length === 1 ? named[0][1] : undefined;
}

/** 一份运行时的 canon：人物归属职分、预填关系名、预填共同记忆。seen 收下投影前各人的预填关系名（社交层标签的来源证据）。 */
function projectRuntimeCanon(runtime: any, seen: Map<string, Set<string>>): number {
  let changed = 0;
  for (const character of Array.isArray(runtime?.canon?.characters) ? runtime.canon.characters : []) changed += projectLegacyAffiliationRoles(character);
  for (const declared of Array.isArray(runtime?.canon?.playerRelationships) ? runtime.canon.playerRelationships : []) {
    const entry = own(LEGACY, declared?.characterId);
    if (!entry) continue;
    const relation = own(entry.relation, declared.relation);
    if (relation !== undefined) {
      seen.set(declared.characterId, (seen.get(declared.characterId) || new Set<string>()).add(declared.relation));
      declared.relation = relation; changed++;
    }
    const memories = projectMemories(declared.memories, entry.memory);
    if (memories.changed) { declared.memories = memories.list; changed += memories.changed; }
  }
  return changed;
}

/**
 * 读档、切关前调用：把存档里逐字等于已知旧静态文的归属职分、关系标签、共同记忆投影成现在的文字。幂等。返回改了几处。
 */
export function projectLegacyStaticRelations(save: SaveData): number {
  const anySave = save as any;
  const prefilled = new Map<string, Set<string>>();
  let changed = projectRuntimeCanon(anySave?.世界?.状态?.剧本模组, prefilled);
  // 地图入口关里存着出发关的运行时快照，返回时原样恢复：一并投影。
  changed += projectRuntimeCanon(anySave?.系统?.扩展?.mapEntryResume?.runtime, prefilled);
  const characters = anySave?.世界?.状态?.剧本模组?.canon?.characters || [];
  for (const [characterId, entry] of Object.entries(LEGACY)) {
    const profile = recordOf(anySave, characterId, characters);
    if (!profile) continue;
    const relation = own(entry.relation, profile.与玩家关系);
    if (relation !== undefined && prefilled.get(characterId)?.has(String(profile.与玩家关系)) && !relationLabelMatchesReceipt(anySave?.世界?.状态?.剧本模组, characterId, profile.与玩家关系)) {
      const acquaintance = anySave?.世界?.状态?.剧本模组?.acquaintances?.[characterId];
      if (acquaintance?.kind === 'joined' && affirmsRelation(profile.与玩家关系, JOINED_RELATION_RE) && !affirmsRelation(relation, JOINED_RELATION_RE)) acquaintance.kind = 'encountered';
      profile.与玩家关系 = relation;
      changed++;
    }
    const memories = projectMemories(profile.记忆, entry.memory);
    if (memories.changed) { profile.记忆 = memories.list; changed += memories.changed; }
  }
  return changed;
}
