/**
 * 关系时机门禁的运行时判定（规则库 R-087）。
 *
 * 总表与各关静态人物卡不再写亲密名分，characterResolver 还原出的【关系身份门禁】因此永远在。
 * 出提示词时按存档里的关系状态决定这条禁令留、收窄还是撤：
 *   - 未归入（unattached）：原样保留；
 *   - 已归入、未确立名分（joined）：换成收窄版——可以当作主角一方的人，名分仍不许写；
 *   - 关系标签已含名分（bonded）：撤掉，否则禁令与存档自相矛盾。
 * 只读 `社交.关系[id].与玩家关系` 和相识账本，不读总表文字，也不按章节或好感推断。
 * 标签先过「有效关系标签」（lineRelationLabels.effectiveRelationLabel）：声称名分而没有确认回执的那几段不算数——
 * 原文留在存档里，但不凭它授予名分（规则库 R-033 2026-12-25：名分唯一来源是人物线确认事件；R-087 唯一例外是开局前既定的初始关系）。
 * 标签只认明确肯定的当前名分（白名单，见 acquaintanceLedger.affirmsRelation）：只是包含名分字样的（「知情人」「同行伴侣」）、
 * 带否定、过去、未定说法的（「不是情人」「拒绝成为侍妾」「尚未成为侍妾」「前未婚妻」）都不算，保护照旧。
 *
 * 同一判定还管所有进提示词的静态分句（各标签备注、谈吐、本人姿态形态、亲密档案）：这些是全书终态快照，里面「称程宗扬老公」
 * 「取悦主人」这类分句要等关系确立才成立。按内容判（见 relationTermTier），relationGatedClauses.json 补字面看不出的句子和例外，没到那一档就不发。
 */
import type { SaveData } from '@/types/game';
import { INTIMATE_TITLE_RE, JOINED_RELATION_RE, acquaintanceOf, affirmsRelation, type AcquaintanceLedger } from './acquaintanceLedger';
import { effectiveRelationLabel } from './lineRelationLabels';
import gatedClauses from './relationGatedClauses.json';

export type RelationStanding = 'unattached' | 'joined' | 'bonded';

export { INTIMATE_TITLE_RE };

export const RELATION_GATE_TAG = '【关系身份门禁】';
/** 两个出提示词的入口都单独给这两类禁令留位置，不和其他备注抢条数。 */
export const GATE_NOTE_TAGS = ['【本阶段禁用】', RELATION_GATE_TAG] as const;
export const JOINED_RELATION_GATE_NOTE = `${RELATION_GATE_TAG}已归入主角一方；亲密名分以当前关系标签为准，标签没有写明的，不得称为后宫、侍妾、情人`;
/** 管名分或归属的门禁才随关系状态收窄、撤销；别的身份限制（如萧氏「禁止写作程宗扬义母」）一直留着。 */
const STANDING_GATE_RE = /后宫|侍妾|妾室|情人|内宅|阵营|从属|归属|共侍/;

/**
 * 仆从、随从一类的预填关系（黛绮丝「主人/忠诚仆从」、曹季兴「为主子效命」）：是归属，不是亲密名分
 * （用户 2026-12-25 定「仆从不是啥亲密关系」，裁定簿 #259）。整条标签逐字相等才算，只到已归入（joined），到不了名分确立（bonded）。
 * 只管关系门禁怎么读；相识账本怎么记不动（acquaintanceLedger.ts）。
 */
const SERVANT_LABELS = new Set(['主人/忠诚仆从', '为主子效命']);

/** 有效关系标签＋相识账本 → 这个人对玩家现在算什么。label 要传有效关系标签（effectiveRelationLabel），不是存档原文。 */
export function relationStandingFrom(label: unknown, ledger: AcquaintanceLedger | undefined, characterId: string | undefined): RelationStanding {
  if (affirmsRelation(label, INTIMATE_TITLE_RE)) return 'bonded';
  if (affirmsRelation(label, JOINED_RELATION_RE) || SERVANT_LABELS.has(String(label ?? '').trim()) || (characterId && acquaintanceOf(ledger, characterId)?.kind === 'joined')) return 'joined';
  return 'unattached';
}

export function relationStandingOf(saveData: SaveData, characterId: string): RelationStanding {
  return relationStandingFrom(effectiveRelationLabel(saveData, characterId), (saveData as any)?.世界?.状态?.剧本模组?.acquaintances, characterId);
}

const CLAUSES = gatedClauses as {
  joined: Record<string, string[]>;
  bonded: Record<string, string[]>;
  exemptCharacters: Record<string, string>;
  exemptClauses: Array<{ id: string; clause: string; why: string }>;
};

/**
 * 按内容判定（PR #286 第 4 步，裁定簿 #258）：静态分句只要肯定地写了下面的称呼或名分，就要等关系到那一档才发，
 * 不靠逐人登记——登记清单只补「字面上看不出、但同样要等关系确立」的句子（如「忠于主角」）。
 * 名分词要名分确立（bonded）；「主人」一类的归属称呼要已归入（joined）。
 * 词前带否定的（「尚未成为…后宫」「不得写成侍妾」）是保护句，不算；指的不是主角的（旧主、NPC 的丈夫、店主）逐句登记在 exemptClauses。
 */
export const BONDED_TERM_RE = /老公|夫君|性奴|侍妾|正妻|小妾|妻妾|妾室|姬妾|内眷|后宫|情人|禁脔/;
export const JOINED_TERM_RE = /主人|主子|主银|认主/;
const NEGATION_RE = /尚未|未曾|不是|并非|而非|不得|不当|禁止/;
const RANK: Record<RelationStanding, number> = { unattached: 0, joined: 1, bonded: 2 };

function asserts(text: string, re: RegExp): boolean {
  return [...text.matchAll(new RegExp(re.source, 'g'))].some(match => !NEGATION_RE.test(text.slice(0, match.index)));
}

/** 这一句按内容要到哪一档才成立；与名分、归属无关的返回 undefined。 */
export function relationTermTier(text: string): 'joined' | 'bonded' | undefined {
  return asserts(text, BONDED_TERM_RE) ? 'bonded' : asserts(text, JOINED_TERM_RE) ? 'joined' : undefined;
}

/** 几个人物 id 里最弱的关系状态。按显示名取到别人档案时（封号指向另一档案），本人和档案主人都得到那一档才算。 */
export function weakestStanding(ids: Array<string | undefined>, standingOf: (id: string) => RelationStanding): RelationStanding {
  const known = [...new Set(ids.filter((id): id is string => Boolean(id)))];
  return known.map(standingOf).reduce((low, next) => (RANK[next] < RANK[low] ? next : low), known.length ? 'bonded' : 'unattached');
}

const balanced = (text: string) => [['「', '」'], ['“', '”'], ['‘', '’'], ['（', '）']].every(([open, close]) => text.split(open).length === text.split(close).length)
  && text.split('**').length % 2 === 1;

/**
 * 以「；」分句的静态文字（备注正文、谈吐、姿态、亲密档案）：去掉这个人当前关系状态下还不成立的分句。
 * ids：本人 id，加上这段文字所属档案的人物 id（按显示名取档案时两者可能不同）。
 * fine：称呼、谈吐、姿态这类并列写法，只去掉带称呼的那一小段（「平时“大笨瓜”，亲热时“老公”」留前半）；截出来括号引号不成对的整句去掉。
 * 清单里登记的句子可以是整句，也可以是并列写法里的一小段（阮香凝亲密档案「称官人、主人。」）。
 */
export function gateRelationClauses(text: string, standing: RelationStanding, ids?: string | Array<string | undefined>, fine = false): string {
  const own = (Array.isArray(ids) ? ids : [ids]).filter((id): id is string => Boolean(id));
  if (standing === 'bonded' || own.some(id => Object.hasOwn(CLAUSES.exemptCharacters, id))) return text;
  const listed = (tier: 'joined' | 'bonded') => own.flatMap(id => CLAUSES[tier][id] || []);
  const held = [...listed('bonded'), ...(standing === 'unattached' ? listed('joined') : [])];
  const exempt = CLAUSES.exemptClauses.filter(item => own.includes(item.id)).map(item => item.clause);
  const blocked = (part: string) => {
    if (held.includes(part.trim())) return true;
    const tier = relationTermTier(part);
    return tier === 'bonded' || (tier === 'joined' && standing === 'unattached');
  };
  return text.split('；').flatMap(clause => {
    const key = clause.trim();
    if (held.includes(key)) return [];
    if (exempt.includes(key) || !(blocked(clause) || (fine && clause.split('，').some(blocked)))) return [clause];
    if (!fine) return [];
    // 开头那一小段就带称呼的是前提（「既已认主，臣服是彻底的」），后半句跟着它成立，整句去掉。
    const parts = clause.split('，');
    const kept = parts.filter(part => !blocked(part)).join('，').replace(/[，、：:]+$/, '');
    if (blocked(parts[0]) || !kept.trim() || !balanced(kept)) return [];
    return [/。\s*$/.test(clause) && !/。\s*$/.test(kept) ? `${kept}。` : kept];
  }).join('；');
}

/** 并列写法的备注：只去掉带称呼的那一小段。 */
const FINE_TAGS = ['【称呼】', '【谈吐】'];

/**
 * 按关系状态处理人物备注：【关系身份门禁】留、收窄或撤；其余备注不分标签，去掉尚不成立的分句（【本阶段禁用】本身是禁令，不动）。
 * 没有可去的备注原样、原顺序返回。
 */
export function applyRelationGate(notes: string[], standing: RelationStanding, ids?: string | Array<string | undefined>): string[] {
  let narrowed = false;
  return notes.flatMap(note => {
    if (note.startsWith(RELATION_GATE_TAG)) {
      if (standing === 'unattached' || !STANDING_GATE_RE.test(note)) return [note];
      if (standing === 'bonded' || narrowed) return [];
      narrowed = true;
      return [JOINED_RELATION_GATE_NOTE];
    }
    if (GATE_NOTE_TAGS.some(item => note.startsWith(item))) return [note];
    const tag = note.match(/^【[^】]+】/)?.[0] || '';
    const kept = gateRelationClauses(note.slice(tag.length), standing, ids, FINE_TAGS.includes(tag));
    return kept ? [tag + kept] : [];
  });
}
