/**
 * 人物之间已记录的关系（canon.relationships）写成发给模型的句子。旧链路（storyContext）与模块化链路
 * （legacyNarratorPacket 的 presentActors）共用，保证同一条边在两条链路里读法一致。
 *
 * 方向：库里的边不统一——「吕雉 --弟弟--> 吕冀」是终点担这个称谓，「云苍峰 --兄长--> 云如瑶」是起点担。
 * 所以不按起点／终点读方向，只做两件事：
 * 1. 关系词整词是带性别的单方亲属称谓（下表），且两端性别都有记录、只有一端对得上：写成「乙是甲的弟弟」。
 * 2. 其余一律写成「甲与乙的关系：词」，不表示谁担这个称谓。
 * 只陈述记录的关系词，不补否定句。改词只有一处：下面 SUPERSEDED_RELATION_WORDING 里逐条列出的旧档写法。
 */

import { PROTAGONIST_CHARACTER_IDS } from './playerLedgerRules';
import supersededWording from '../../../mod-kit/superseded-relation-wording.json';

export interface NpcRelationEdge {
  fromCharacterId: string;
  toCharacterId: string;
  relation: string;
  score?: number;
}

export interface NpcRelationCharacter {
  id: string;
  name: string;
  gender?: string;
}

/** 整词匹配才判；带「/」、括号或合称（姐弟、师徒、主仆）的词不在表里，走不带方向的写法。 */
const GENDERED_KIN: Record<string, '男' | '女'> = {
  弟弟: '男', 哥哥: '男', 兄长: '男', 父亲: '男', 儿子: '男',
  妹: '女', 妹妹: '女', 姐姐: '女', 母亲: '女', 女儿: '女',
  嫂子: '女', 养母: '女', 乳母: '女', 侄女: '女', 宠妃: '女',
};
/** 记录的是「没有关系」，不占条数。 */
const NO_RELATION = new Set(['无', '无直接关系']);
// 契约／主从／师徒／血亲等强约束边优先，避免被同门、同袍挤出上限。
const STRONG_RELATION = /契约|主仆|主从|师徒|师父|师尊|弟子|血亲|父|母|兄|弟|姐|妹|姊|子女|侄|姑|叔|舅|嫂|婆媳|夫|妻|妾|奴|婢|结拜|结义|君臣/;

export const PRESENT_NPC_RELATIONS_MAX_LINES = 12;
export const PRESENT_NPC_RELATIONS_MAX_PER_ACTOR = 3;
export const PRESENT_NPC_RELATIONS_MAX_RELATION_CHARS = 24;
export const PRESENT_NPC_RELATIONS_HEADING = '【在场人物之间的关系】以下是本关记录的在场人物彼此之间的关系，称谓与辈分以此为准。写成「甲与乙的关系：某词」的，只表示两人之间有这层关系，名字先后不表示谁是词里说的那一方。';

/**
 * 旧存档里留着的关系词 → 现行写法（R-087：预填关系不写死主角的亲密名分），表在 mod-kit/superseded-relation-wording.json。
 * 按「起点|终点|旧词」整条匹配；不按关键词删句，没列在表里的词原样发。
 */
const SUPERSEDED_RELATION_WORDING = new Map(supersededWording.条目.map(item =>
  [`${item.fromCharacterId}|${item.toCharacterId}|${item.旧词}`, item.现行] as const));

function clean(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** 这条边发给模型时用的关系词：旧档写法换成现行写法，其余原样。 */
export function currentRelationWording(edge: NpcRelationEdge): string {
  const relation = clean(edge.relation);
  return SUPERSEDED_RELATION_WORDING.get(`${edge.fromCharacterId}|${edge.toCharacterId}|${relation}`) ?? relation;
}

/** 一条边写成一句；人名取 characters 里的 name（调用方可传显示名），缺名字的边不写。 */
export function formatNpcRelationEdge(
  edge: NpcRelationEdge,
  characters: Map<string, NpcRelationCharacter>,
): string {
  const from = characters.get(edge.fromCharacterId);
  const to = characters.get(edge.toCharacterId);
  const relation = currentRelationWording(edge).slice(0, PRESENT_NPC_RELATIONS_MAX_RELATION_CHARS);
  if (!from?.name || !to?.name || !relation || NO_RELATION.has(relation)) return '';
  const wanted = GENDERED_KIN[relation];
  const known = (gender?: string) => gender === '男' || gender === '女';
  if (wanted && known(from.gender) && known(to.gender) && from.gender !== to.gender) {
    const [holder, other] = from.gender === wanted ? [from, to] : [to, from];
    return `${holder.name}是${other.name}的${relation}`;
  }
  return `${from.name}与${to.name}的关系：${relation}`;
}

function rank(edge: NpcRelationEdge): number {
  return (STRONG_RELATION.test(currentRelationWording(edge)) ? 1000 : 0) + Math.abs(edge.score ?? 0);
}

/**
 * 两端都在 people 里的边写成句子，强约束与高分在前。主角的边不算（另有「与玩家」一行），记成「无」的不写；
 * 同一对人记了两条不同的关系两条都留，关系词相同的只留一条。people 由调用方先去掉封口人物。
 */
function relationLines(edges: NpcRelationEdge[] | undefined, people: NpcRelationCharacter[]): Array<{ edge: NpcRelationEdge; line: string }> {
  const characters = new Map(people
    .filter(item => item?.id && !PROTAGONIST_CHARACTER_IDS.includes(item.id))
    .map(item => [item.id, item] as const));
  const seen = new Set<string>();
  return (edges || [])
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => edge.fromCharacterId !== edge.toCharacterId)
    .sort((a, b) => rank(b.edge) - rank(a.edge) || a.index - b.index)
    .map(({ edge }) => ({ edge, line: formatNpcRelationEdge(edge, characters) }))
    .filter(({ edge, line }) => {
      const key = [...[edge.fromCharacterId, edge.toCharacterId].sort(), currentRelationWording(edge)].join('|');
      if (!line || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * 模块化链路用：在场人物之间的关系，按完整的在场名单算，再分到带人物卡的人身上。
 * present 是全部在场人物（封口人物由调用方先去掉），cardIds 是进了 presentActors 的人（有人数预算，可能比在场的人少）。
 * - byActor：一条边的两端里谁有人物卡就记在谁身上，每人最多 maxPerActor 条。
 * - others：两端都没有人物卡、或两端的卡都记满了的边。句子自带两个人名，由调用方挂在任意一张卡上，不随被截掉的人丢。
 * 总数不超过 maxLines。
 */
export function presentNpcRelationsForCards(
  edges: NpcRelationEdge[] | undefined,
  present: NpcRelationCharacter[],
  cardIds: string[],
  maxPerActor = PRESENT_NPC_RELATIONS_MAX_PER_ACTOR,
  maxLines = PRESENT_NPC_RELATIONS_MAX_LINES,
): { byActor: Map<string, string[]>; others: string[] } {
  const cards = new Set(cardIds);
  const byActor = new Map<string, string[]>();
  const others: string[] = [];
  for (const { edge, line } of relationLines(edges, present).slice(0, maxLines)) {
    const holders = [edge.fromCharacterId, edge.toCharacterId]
      .filter(id => cards.has(id) && (byActor.get(id)?.length ?? 0) < maxPerActor);
    for (const id of holders) byActor.set(id, [...(byActor.get(id) || []), line]);
    if (!holders.length) others.push(line);
  }
  return { byActor, others };
}

/** 在场人物之间的关系文字块（旧链路用）；没有可写的边时返回空串。 */
export function formatPresentNpcRelations(
  edges: NpcRelationEdge[] | undefined,
  present: NpcRelationCharacter[],
  maxLines = PRESENT_NPC_RELATIONS_MAX_LINES,
): string {
  const lines = relationLines(edges, present).slice(0, maxLines).map(item => item.line);
  return lines.length ? `${PRESENT_NPC_RELATIONS_HEADING}\n${lines.map(line => `- ${line}`).join('\n')}` : '';
}

/**
 * 聚焦人物档案的「人物关系」行：这个人与其他人物的关系，另一端不要求在场。
 * 筛选与在场块同一套（主角的边、记成「无」的边、另一端是封口人物的边不写），筛完再取前 max 条。
 * characters 由调用方先去掉封口人物。
 */
export function formatCharacterNpcRelations(
  edges: NpcRelationEdge[] | undefined,
  characterId: string,
  characters: NpcRelationCharacter[],
  max = PRESENT_NPC_RELATIONS_MAX_PER_ACTOR,
): string[] {
  return relationLines((edges || []).filter(edge => edge.fromCharacterId === characterId || edge.toCharacterId === characterId), characters)
    .slice(0, max)
    .map(item => item.line);
}
