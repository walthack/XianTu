/**
 * 关系时机门禁的运行时判定（规则库 R-087）。
 *
 * 总表与各关静态人物卡不再写亲密名分，characterResolver 还原出的【关系身份门禁】因此永远在。
 * 出提示词时按存档里的关系状态决定这条禁令留、收窄还是撤：
 *   - 未归入（unattached）：原样保留；
 *   - 已归入、未确立名分（joined）：换成收窄版——可以当作主角一方的人，名分仍不许写；
 *   - 关系标签已含名分（bonded）：撤掉，否则禁令与存档自相矛盾。
 * 只读 `社交.关系[id].与玩家关系` 和相识账本，不读总表文字，也不按章节或好感推断。
 * 标签只认明确肯定的当前名分：带否定、过去、未定说法的（「不是情人」「尚未成为侍妾」「前未婚妻」）不算，保护照旧。
 *
 * 同一判定还管【称呼】【目标】等静态备注：总表这几栏是全书终态快照，里面「称程宗扬老公」
 * 「取悦主人」这类分句要等关系确立才成立。逐句清单在 relationGatedClauses.json，没到那一档就不发。
 */
import type { SaveData } from '@/types/game';
import { JOINED_RELATION_RE, acquaintanceOf, affirmsRelation, type AcquaintanceLedger } from './acquaintanceLedger';
import { relationshipOf } from './ledger/affinityIdentity';
import gatedClauses from './relationGatedClauses.json';

export type RelationStanding = 'unattached' | 'joined' | 'bonded';

/** 亲密名分词。关系标签明确肯定其中任何一个，即视为名分已确立。 */
export const INTIMATE_TITLE_RE = /后宫|侍妾|妾室|侍婢|侍奴|侍姬|姬妾|女奴|性奴|奴婢|禁脔|道侣|伴侣|夫妻|夫君|情人|情妇|恋人|未婚妻|未婚夫|正妻|妻室|内眷/;
/** 只表同行、不是名分的说法（lcq.stage_06 凝羽、乐明珠的预填关系）。 */
const NOT_A_TITLE_RE = /同行伴侣/g;

export const RELATION_GATE_TAG = '【关系身份门禁】';
/** 两个出提示词的入口都单独给这两类禁令留位置，不和其他备注抢条数。 */
export const GATE_NOTE_TAGS = ['【本阶段禁用】', RELATION_GATE_TAG] as const;
export const JOINED_RELATION_GATE_NOTE = `${RELATION_GATE_TAG}已归入主角一方；亲密名分以当前关系标签为准，标签没有写明的，不得称为后宫、侍妾、情人`;
/** 管名分或归属的门禁才随关系状态收窄、撤销；别的身份限制（如萧氏「禁止写作程宗扬义母」）一直留着。 */
const STANDING_GATE_RE = /后宫|侍妾|妾室|情人|内宅|阵营|从属|归属|共侍/;

/** 关系标签＋相识账本 → 这个人对玩家现在算什么。 */
export function relationStandingFrom(label: unknown, ledger: AcquaintanceLedger | undefined, characterId: string | undefined): RelationStanding {
  const text = String(label ?? '').replace(NOT_A_TITLE_RE, '');
  if (affirmsRelation(text, INTIMATE_TITLE_RE)) return 'bonded';
  if (affirmsRelation(text, JOINED_RELATION_RE) || (characterId && acquaintanceOf(ledger, characterId)?.kind === 'joined')) return 'joined';
  return 'unattached';
}

export function relationStandingOf(saveData: SaveData, characterId: string): RelationStanding {
  const label = (relationshipOf(saveData as any, characterId)?.profile as any)?.与玩家关系;
  return relationStandingFrom(label, (saveData as any)?.世界?.状态?.剧本模组?.acquaintances, characterId);
}

const CLAUSES = gatedClauses as { tags: string[]; joined: Record<string, string[]>; bonded: Record<string, string[]> };

/** 以「；」分句的静态文字（备注正文、谈吐）：去掉这个人当前关系状态下还不成立的分句。 */
export function gateRelationClauses(text: string, standing: RelationStanding, characterId: string | undefined): string {
  if (standing === 'bonded' || !characterId) return text;
  const held = [...(CLAUSES.bonded[characterId] || []), ...(standing === 'unattached' ? CLAUSES.joined[characterId] || [] : [])];
  return held.length ? text.split('；').filter(clause => !held.includes(clause.trim())).join('；') : text;
}

/** 按关系状态处理人物备注：【关系身份门禁】留、收窄或撤；【称呼】【目标】等去掉尚不成立的分句。其余备注原样、原顺序返回。 */
export function applyRelationGate(notes: string[], standing: RelationStanding, characterId?: string): string[] {
  let narrowed = false;
  return notes.flatMap(note => {
    if (note.startsWith(RELATION_GATE_TAG)) {
      if (standing === 'unattached' || !STANDING_GATE_RE.test(note)) return [note];
      if (standing === 'bonded' || narrowed) return [];
      narrowed = true;
      return [JOINED_RELATION_GATE_NOTE];
    }
    const tag = CLAUSES.tags.find(item => note.startsWith(item));
    if (!tag) return [note];
    const kept = gateRelationClauses(note.slice(tag.length), standing, characterId);
    return kept ? [tag + kept] : [];
  });
}
