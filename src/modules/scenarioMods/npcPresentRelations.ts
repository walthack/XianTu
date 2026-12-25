/**
 * 人物之间已记录的关系（canon.relationships）写成发给模型的句子。旧链路（storyContext）与模块化链路
 * （legacyNarratorPacket 的 presentActors）共用，保证同一条边在两条链路里读法一致。
 *
 * 方向：库里的边不统一——「吕雉 --弟弟--> 吕冀」是终点担这个称谓，「云苍峰 --兄长--> 云如瑶」是起点担。
 * 所以不按起点／终点读方向，只做两件事：
 * 1. 关系词整词是带性别的单方亲属称谓（下表），且两端性别都有记录、只有一端对得上：写成「乙是甲的弟弟」。
 * 2. 其余一律写成「甲与乙的关系：词」，不表示谁担这个称谓。
 * 只陈述记录的关系词，不改词，不补否定句。
 */

import { PROTAGONIST_CHARACTER_IDS } from './playerLedgerRules';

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

function clean(value: unknown): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

/** 一条边写成一句；人名取 characters 里的 name（调用方可传显示名），缺名字的边不写。 */
export function formatNpcRelationEdge(
  edge: NpcRelationEdge,
  characters: Map<string, NpcRelationCharacter>,
): string {
  const from = characters.get(edge.fromCharacterId);
  const to = characters.get(edge.toCharacterId);
  const relation = clean(edge.relation).slice(0, PRESENT_NPC_RELATIONS_MAX_RELATION_CHARS);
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
  return (STRONG_RELATION.test(edge.relation) ? 1000 : 0) + Math.abs(edge.score ?? 0);
}

/** 两端都在 memberIds 里的边（主角的边不算，另有「与玩家」一行），同一对人只留最靠前的一条，强约束与高分在前。 */
function edgesAmong(edges: NpcRelationEdge[] | undefined, memberIds: Set<string>): NpcRelationEdge[] {
  const seen = new Set<string>();
  const members = new Set([...memberIds].filter(id => !PROTAGONIST_CHARACTER_IDS.includes(id)));
  return (edges || [])
    .map((edge, index) => ({ edge, index }))
    .filter(({ edge }) => edge.fromCharacterId !== edge.toCharacterId
      && members.has(edge.fromCharacterId) && members.has(edge.toCharacterId)
      && !NO_RELATION.has(clean(edge.relation)))
    .sort((a, b) => rank(b.edge) - rank(a.edge) || a.index - b.index)
    .map(({ edge }) => edge)
    .filter(edge => {
      const key = [edge.fromCharacterId, edge.toCharacterId].sort().join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

/**
 * 在场人物之间的关系，每人一组（一条边两端各记一次），每人最多 maxPerActor 条。
 * present 只放要写的在场人物：封口人物由调用方先去掉。
 */
export function presentNpcRelationsByActor(
  edges: NpcRelationEdge[] | undefined,
  present: NpcRelationCharacter[],
  maxPerActor = PRESENT_NPC_RELATIONS_MAX_PER_ACTOR,
): Map<string, string[]> {
  const characters = new Map(present.filter(item => item?.id).map(item => [item.id, item] as const));
  const result = new Map<string, string[]>();
  for (const edge of edgesAmong(edges, new Set(characters.keys()))) {
    const line = formatNpcRelationEdge(edge, characters);
    if (!line) continue;
    for (const id of [edge.fromCharacterId, edge.toCharacterId]) {
      const lines = result.get(id) || [];
      if (lines.length < maxPerActor) result.set(id, [...lines, line]);
    }
  }
  return result;
}

/** 在场人物之间的关系文字块（旧链路用）；没有可写的边时返回空串。 */
export function formatPresentNpcRelations(
  edges: NpcRelationEdge[] | undefined,
  present: NpcRelationCharacter[],
  maxLines = PRESENT_NPC_RELATIONS_MAX_LINES,
): string {
  const characters = new Map(present.filter(item => item?.id).map(item => [item.id, item] as const));
  const lines = edgesAmong(edges, new Set(characters.keys()))
    .map(edge => formatNpcRelationEdge(edge, characters))
    .filter(Boolean)
    .slice(0, maxLines);
  return lines.length ? `${PRESENT_NPC_RELATIONS_HEADING}\n${lines.map(line => `- ${line}`).join('\n')}` : '';
}
