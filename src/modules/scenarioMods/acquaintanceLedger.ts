import { characterRefs, entityName } from './namedEntities';
import { resolveRelationshipId } from './ledger/affinityIdentity';

/**
 * 相识账本（R3-12）——"玩家有没有在某个节点认识这个人"的持久事实。
 *
 * 规格：docs/R3-12-ACQUAINTANCE-LEDGER-DRAFT-2026-08-15.md
 *
 * 立项理由：`stage-projection` 是**原著轨迹的静态快照**，它假定玩家走了原著线。
 * 于是孙寿在燕歌的 role 写死为「程宗扬内宅侍婢」——哪怕玩家整条云龙线从未见过她。
 * 而 R2-0 分歧账本整套就是为"玩家可以不走原著"建的，两者在设计上互相冲突。
 *
 * 既有的 `collectIntroducedCharacterIds` 不能替代本账本，三个限制：
 *   ① 不持久化——只写进 `createScenarioPromptState` 产出的 structuredClone 副本；
 *   ② 不跨关——runtime 与两个 initializer 都不带它，切关后从零重推；
 *   ③ 不是相遇记录——推导自"事件是否激活/完成"，记的是剧情走到哪、不是玩家见过谁。
 *
 * 本账本**持久化进存档、跨关继承**（照 divergences 的快照模式）。
 */

/**
 * 相识程度。**刻意分级而非布尔**：传闻找人那套闭环需要"听说过"也能记账，
 * 否则玩家循线索去找一个素未谋面的人时，账本无从表达他"知道有这么个人"。
 */
export type AcquaintanceKind = 'rumored' | 'introduced' | 'encountered' | 'joined';

const KIND_RANK: Record<AcquaintanceKind, number> = {
  rumored: 1,
  introduced: 2,
  encountered: 3,
  joined: 4,
};

export interface AcquaintanceRecord {
  characterId: string;
  name: string;
  kind: AcquaintanceKind;
  /** 首次达到当前程度的时点。升级时更新，降级不发生。 */
  atStageId?: string;
  atEventId?: string;
  atWorldTurn?: number;
  /**
   * 相遇当时她是谁——**不是她后来是谁**。
   *
   * 同一个人在外戚当权时是封君、权臣之妻，倒台后是死囚。处境不需要另建枚举去推导：
   * **它本来就写在剧情里**——玩家在哪个事件遇到她，那个事件的语境就是她当时的处境。
   * 所以只记「在哪个事件」+「当时的身份」，处境由二者自然带出。
   */
  identityAtMeeting?: string;
  /** 旧档回填的近似记录，证据强度低于实时写入。 */
  backfilled?: boolean;
}

export type AcquaintanceLedger = Record<string, AcquaintanceRecord>;

/**
 * 关系标签表明**已归入阵营/后宫** → 视为 `joined`。
 *
 * 这是全项目该判据的**唯一定义**，`affinityCaps` 的 cap 解除也引用它——此前两处各写一份，
 * 且都漏了「主仆」（存档里 xiao_zi 的实际标签正是它）。
 *
 * 刻意**不含**「朋友／战友／兄弟／合作／伙伴」：那些是友好但独立的关系，
 * 兄弟不是部下，战友不是家臣。他们算 `encountered`，不算归属。
 */
export const JOINED_RELATION_RE = /后宫|侍妾|妾室|侍婢|侍奴|女奴|内宅|主仆|主从|心腹|部属|下属|属下|奴婢|道侣|伴侣|夫妻|夫君|情人|效忠|臣服|投靠|归顺/;

/** 亲密名分词。关系标签明确肯定其中任何一个，即视为名分已确立（判定在 relationStanding.ts）。 */
export const INTIMATE_TITLE_RE = /后宫|侍妾|妾室|侍婢|侍奴|侍姬|姬妾|女奴|性奴|奴婢|禁脔|道侣|伴侣|夫妻|夫君|情人|情妇|恋人|未婚妻|未婚夫|正妻|妻室|内眷/;

/** 标签里分隔并列说法的符号；括号里的补充说明也按一段算。 */
const LABEL_SEPARATOR_RE = /[\s/／、，,；;|｜·・（）()]+/;
const playerName = entityName('character', characterRefs.chengZongyang);
const playerPattern = playerName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 关系词前只接受这两种定语：指明是主角的人（「程宗扬的侍婢」），或内宅／后宫（「内宅侍婢」）。 */
const AFFIRMED_PREFIX = '(?:(?:程宗扬|主角|玩家)的?)?(?:内宅|后宫)?';
/** 内置关卡预填关系里另外几种明确表示已归入的固定写法，整条标签逐字相等才算。 */
const AFFIRMED_JOINED_LABELS = new Set(['下属/情报来源', '主仆（命令关系）', `同僚（${playerName}属下）`, '投靠为主仆', '阉奴属下']);

/**
 * 标签是否明确肯定了 `re` 里的某个当前关系。白名单判定，宁可漏认，不可错认：
 * 标签按分隔符拆段，**每一段**都必须正好是「可选定语＋一个关系词」，其中至少一段的关系词属于 `re`。
 * 只是包含关系词的字样（「知情人」「同行伴侣」「梦中情人」）、带否定或过去说法的（「拒绝成为侍妾」
 * 「尚未成为侍妾」「不是情人」「前未婚妻」）、夹着认不出的段落的（「下属，不是情人」），一律不算。
 */
export function affirmsRelation(label: unknown, re: RegExp): boolean {
  const text = String(label ?? '').trim();
  if ((re === JOINED_RELATION_RE || re === NON_TITLE_JOINED_RE) && AFFIRMED_JOINED_LABELS.has(text)) return true;
  const segments = text.split(LABEL_SEPARATOR_RE).filter(Boolean);
  const any = new RegExp(`^${AFFIRMED_PREFIX}(?:${JOINED_RELATION_RE.source}|${INTIMATE_TITLE_RE.source})$`);
  const wanted = new RegExp(`^${AFFIRMED_PREFIX}(?:${re.source})$`);
  return segments.length > 0 && segments.every(segment => any.test(segment)) && segments.some(segment => wanted.test(segment));
}

/**
 * 只是字面带名分词、说的不是名分的写法：「知情人」里的「情人」、「老公公」里的「老公」、「大丈夫」里的「丈夫」；
 * 「同行伴侣」只是同路而行（内置关预填里凝羽、乐明珠的写法，白名单 affirmsRelation 同样不认它是名分）。
 */
const TITLE_LOOKALIKE_RE = /知情人|老公公|大丈夫|同行伴侣/g;
/**
 * 写入口认的名分写法：白名单词表（INTIMATE_TITLE_RE）之外，同样是在声称名分的称谓（「夫妾」「妻子」「小妾」……，
 * 旧档对照表 legacyRelationText.json 里出现过的写法都在内）。**只用来拦写，不用来授予**：名分算不算数看确认回执，不看这张词表。
 */
const TITLE_CLAIM_RE = new RegExp(`${INTIMATE_TITLE_RE.source}|妻|妾|宠姬|爱姬|老婆|老公|丈夫|夫婿|夫妇|情侣|爱侣|眷侣|爱人|情郎|姘头|外室|侧室|正室|通房|房中人|枕边人|内宅|(?:程宗扬|主角|玩家|你|我)的(?:女人|男人)`, 'g');

/**
 * 归属词里不是亲密名分的那一部分（主仆、部属、效忠……；「内宅」算名分一侧）。没有确认回执的名分标签不算数（见 lineRelationLabels.ts），
 * 「已归入」只能凭这一部分认：仆从、主从是归属，不是亲密名分（用户 2026-12-25 定，裁定簿 #259）。
 */
export const NON_TITLE_JOINED_RE = new RegExp(JOINED_RELATION_RE.source.split('|').filter(word => !new RegExp(TITLE_CLAIM_RE.source).test(word)).join('|'));
/** 名分词前面带这些说法的不算声称：否定、未成、过去、假扮、名义。只看同一小段内、名分词之前的文字。 */
const TITLE_DISCLAIMER_RE = /不是|并非|而非|绝非|不再|不算|尚未|未曾|还没|没有成为|拒绝|不愿|不肯|不得|禁止|曾是|曾为|曾经|昔日|从前|已故|假扮|假称|假冒|冒充|伪装|名义上|名为|表面上|(?:前任|[前旧])$/;
/** 分句符号。括号里的补充说明也按一句算。 */
const TITLE_CLAUSE_RE = /[\/／、，,；;：:|｜·・（）()。！!？?\n]+/;
/** 转折：否定只管到转折之前（「不是朋友而是正妻」后半句照样是在声称名分）。 */
const TITLE_TURN_RE = /而是|乃是|却是|但是|可是|实为|实则|实是|其实|更是|而(?!非)|却|但/;

/** 把关系文字拆成一小段一小段：先按分句符号，再按转折。否定、过去这类说法只在同一小段里有效。 */
function titleSegments(text: string): string[] {
  return text.split(TITLE_CLAUSE_RE).flatMap(clause => clause.split(TITLE_TURN_RE)).filter(Boolean);
}
/** 第三方须能唯一指向其他人物。「结发之」等修饰语没有这样的主体。 */
function othersSpouse(before: string): boolean {
  const subject = /^(?:是|为|乃)?(.+?)(?:之|的)(?:结发)?(?:之)?$/.exec(before)?.[1];
  if (!subject || /^(?:程宗扬|主角|玩家|你|我|自己)$/.test(subject)) return false;
  const id = resolveRelationshipId({}, subject);
  return !!id && id !== resolveRelationshipId({}, '程宗扬');
}
function segmentClaims(segment: string, terms: RegExp): boolean {
  const text = segment.replace(TITLE_LOOKALIKE_RE, match => '\u0000'.repeat(match.length));
  return [...text.matchAll(terms)].some(match => {
    const before = text.slice(0, match.index);
    return !TITLE_DISCLAIMER_RE.test(before) && !othersSpouse(before);
  });
}

/** 归属保护、底线揭示和关系失配检测都只看同一分句内肯定的当前关系。 */
export function claimsCurrentRelation(label: unknown, terms: RegExp): boolean {
  const pattern = terms.global ? terms : new RegExp(terms.source, 'g');
  return titleSegments(String(label ?? '')).some(segment => segmentClaims(segment, pattern));
}

/**
 * 这段关系文字有没有**声称**一个亲密名分（规则库 R-033 2026-12-25、R-087）。写入口用的严判定：
 * 模型指令、国家线拍后果想往 `与玩家关系` 里写东西时拿它拦——亲密名分只由独立人物线的确认事件写入。
 * 比 affirmsRelation 宽：那个是白名单，认「标签现在算不算名分已确立」，宁可漏认；这个是拦写，
 * 「已是情人」「程宗扬的爱妾·正妻」「夫妾」这类白名单认不出的写法也要拦住。
 * 否定、过去、假扮的说法不拦，但只管到本小段：「不再是情人」「前任未婚妻」不拦，「不是朋友而是正妻」拦。
 * 仆从、主仆、主从是归属，不是亲密名分，不在这里拦。
 */
export function claimsIntimateTitle(label: unknown): boolean {
  return claimsCurrentRelation(label, TITLE_CLAIM_RE);
}

/** 「与玩家关系」里指玩家一方的写法。 */
const PLAYER_REF = `(?:${playerPattern}|主角|玩家|你|我)`;
/**
 * 主仆一类的归属说法里，NON_TITLE_JOINED_RE 之外模型也不许写的词（仆从是归属，裁定簿 #259）。
 * 主人、主子、主银与 relationStanding.JOINED_TERM_RE 同一批称呼（要已归入才成立）；忠仆、奴才、家臣、随从、归属、归附、麾下、「认／奉／拜……为主」是同一件事的别的写法。
 * 「主人」前面是店、房、屋、船的（店主人、房主人……）是营生或物主，不算。
 * 明确指着玩家表忠或投入其门下的写法同样算：「忠于主角」「追随主角」「加入主角势力」「主角门下」「主角的追随者／手下／亲信……」。
 * 单独的「追随者」不指明跟的是谁，这里不拦（现状如此，不是豁免）。
 */
const SERVANT_CLAIM_RE = new RegExp([
  '仆从|奴仆|仆人|家仆|家奴|忠仆|奴才|家臣|随从|认主|效命|收服|(?<![店房屋船])主人|主子|主银|归属|归附|麾下|[认奉拜][^，。；]{0,8}为主(?!要)',
  `忠于(?:${PLAYER_REF}|主)`, `(?:追随|加入|投身|投奔|归入)(?:于|了)?${PLAYER_REF}`, `${PLAYER_REF}(?:的)?门下`,
  `${PLAYER_REF}的(?:追随者|跟班|手下|部下|亲信|门人|门客|侍从|人马|班底)`,
].join('|'));
const JOINED_CLAIM_RE = new RegExp(`${NON_TITLE_JOINED_RE.source}|${SERVANT_CLAIM_RE.source}`, 'g');
/** 归属写法前面的否定，TITLE_DISCLAIMER_RE 之外再认这几种（只用在归属拦写上，不动名分与历史归属的判断）。只对归属词之前的文字判，「未」须紧贴归属词。 */
const JOINED_NEGATION_RE = /并未|从未|未曾|并不|并没有?|没有|未$/;

/**
 * 归属写法按句子成分读（只用在归属拦写上）：〔主语〕〔状语〕谓语〔归属对象〕。
 * - 谓语是动词的（效忠、臣服、投靠、归顺、归附、归属、效命、认主、收服）：归属对象在谓语**后面**（「效忠乙」），或由介词引到谓语前面（「向乙效忠」「被乙收服」）；
 *   谓语前面其余的文字是主语和状语，不是归属对象——「甲效忠主角」里的甲是表忠的人。
 * - 谓语是名词的（忠仆、随从、麾下、下属、主仆……）：归属对象是紧贴在它**前面**的定语（「乙的忠仆」「乙麾下」），定语之前是主语、状语和系词（「甲是乙的忠仆」）。
 * - 「认／奉／拜……为主」：归属对象夹在中间。词里自带玩家的写法（忠于主角、加入主角势力、主角门下……）对象就是玩家。
 * - 「收服」方向相反：归属对象是施事——被动句里由「被／受／由」引出（「被乙收服」），主动句里是谓语前面的主语（「乙收服甲」是乙收了人，「主角收服甲」才是归到玩家一方）。
 * - 「加入＋玩家＋的＋宾语」看宾语：宾语是一场当下的活动（「加入主角的谈话」）才是参与那件事，不是归属；
 *   宾语是玩家一方的组织或别的东西（宗门、帮派、势力、队伍……写法不限）都是加入玩家一方，照拦——拿不准的按归属算，不按参与放行。
 * 否定与过去按谓语各管各的：一小段里有几个归属谓语时，每个谓语只看上一个谓语之后到它自己为止的那一截（「曾为乙的随从现已效忠主角」里「曾为」管不到「效忠」）；
 * 与上一个谓语直接并列的（中间只有「和、与、及、兼」或什么都没有）跟着上一个算。
 * 状语里紧贴谓语（或紧贴系词）的否定与过去（不、未、没、非、曾、原、昔，后面可以跟「再、肯、愿、是」这类助词）管着这个谓语；
 * 「不得不、无不」这类双重否定是肯定。
 */
const JOINED_VERB_RE = /^(?:效忠|臣服|投靠|归顺|归附|归属|效命|认主|收服)$/;
/** 归属对象是施事（主语或「被」字引出的人）的动词。 */
const OWNER_AGENT_VERB_RE = /^收服$/;
/** 「加入＋玩家＋的」后面接这些是参与一场当下的活动（谈话、酒局、战局），不是归属；接别的一律按加入玩家一方算。 */
const JOINED_ACTIVITY_HEAD_RE = /^(?:谈话|对话|交谈|闲谈|讨论|商议|酒局|宴席|战局)/;
/** 与上一个归属谓语直接并列。 */
const COORDINATED_RE = /^[和与及兼]?$/;
const JOINED_INNER_RE = /^[认奉拜](.+)为主$/;
const PREPOSED_OBJECT_RE = /^(.*)(?:向|对|为|给|替|被|受|由)([^向对为给替被受由]+)$/s;
const COPULA_TAIL_RE = /^(.*(?:是|为|乃|成|作|做|当))([^是为乃成作做当]*)$/s;
const DOUBLE_NEGATION_RE = /不得不|不能不|不可不|不会不|无不|莫不/g;
const GOVERNING_DISCLAIMER_RE = /(?:不|未|没|非|曾|原|昔)(?:愿意|打算|可能|真心|真正|[曾再肯愿会想能得该应算是有为经本先日]){0,3}$/;

/** unrelated＝这一处说的不是归属（加入的是一场谈话这样的活动）。 */
type AffiliationParty = 'player' | 'self' | 'other' | 'none' | 'unrelated';
/** 去掉人名前后的虚字，看这一段指的是谁：玩家、这条关系的当事人自己、唯一指向的另一个人物，或者谁也不是。 */
function partyOf(fragment: string, selfId?: string): AffiliationParty {
  const subject = fragment.replace(/^(?:已经|已|仍|只|是|为|乃|向|对|于|了|给)+/, '').replace(/(?:之|的|了)+$/, '');
  if (!subject || subject === '自己') return 'none';
  if (new RegExp(`^(?:${PLAYER_REF}|主)$`).test(subject)) return 'player';
  const id = resolveRelationshipId({}, subject);
  if (!id) return 'none';
  return id === resolveRelationshipId({}, playerName) ? 'player' : selfId && id === selfId ? 'self' : 'other';
}

/** 这一处归属写法的句子成分：归属对象是谁，管着谓语的状语是什么。 */
function readAffiliation(segment: string, match: RegExpMatchArray, selfId?: string): { target: AffiliationParty; adverbial: string } {
  const at = match.index ?? 0, word = match[0], before = segment.slice(0, at), after = segment.slice(at + word.length);
  const inner = JOINED_INNER_RE.exec(word)?.[1];
  if (inner !== undefined) return { target: partyOf(inner, selfId), adverbial: before };
  if (word.startsWith('加入') && after.startsWith('的') && JOINED_ACTIVITY_HEAD_RE.test(after.slice(1))) return { target: 'unrelated', adverbial: before };
  if (new RegExp(PLAYER_REF).test(word) || word === '忠于主') return { target: 'player', adverbial: before };
  if (JOINED_VERB_RE.test(word)) {
    const agentOwned = OWNER_AGENT_VERB_RE.test(word);
    const behind = agentOwned ? 'none' : partyOf(after, selfId);
    if (behind !== 'none') return { target: behind, adverbial: before };
    const preposed = PREPOSED_OBJECT_RE.exec(before);
    const led = preposed ? partyOf(preposed[2], selfId) : 'none';
    if (led !== 'none') return { target: led, adverbial: preposed![1] };
    // 主动的「收服」：谓语前面能认出的人是主语，也就是归属对象；主语之后到谓语之间是状语。
    if (agentOwned) for (let cut = before.length; cut > 0; cut--) {
      const subject = partyOf(before.slice(0, cut), selfId);
      if (subject !== 'none') return { target: subject, adverbial: before.slice(cut) };
    }
    return { target: 'none', adverbial: before };
  }
  // 名词谓语：紧贴在前的定语是归属对象；系词之前是主语和状语。
  const copula = COPULA_TAIL_RE.exec(before), owner = partyOf(copula ? copula[2] : before, selfId);
  if (owner !== 'none') return { target: owner, adverbial: copula ? copula[1] : '' };
  return { target: 'none', adverbial: before };
}

/**
 * 这段关系文字有没有**声称**主仆或归属（主仆、主从、仆从、部属、效忠、投靠、归顺……）。写入口用的严判定，口径同 claimsIntimateTitle：
 * 只看同一小段内肯定的、当前的、归到玩家一方的说法——否定、过去不算；归属对象明确是别人的（认乙为主、效忠乙、乙的忠仆）不算。
 * 归属对象按谓语方向认（见 readAffiliation），句首的当事人是主语，不是归属对象：「甲效忠主角」「甲认主角为主」照样是在声称归到玩家一方。
 * selfRef：这条关系记在谁名下（id 或名字）；文字里提到他自己不算「别人」。没写归属对象的（「效忠」「忠仆」）按归到玩家算——这一栏写的就是与玩家的关系。
 * 归属会放开好感上限、算作已入伙，只由事件落地，模型指令不许写（人物关系方案 PR-B）。
 */
export function claimsJoinedRelation(label: unknown, selfRef?: string): boolean {
  if (AFFIRMED_JOINED_LABELS.has(String(label ?? '').trim())) return true;
  const selfId = selfRef ? resolveRelationshipId({}, selfRef) || selfRef : undefined;
  return titleSegments(String(label ?? '')).some(segment => {
    // 否定、过去按谓语各管各的：只看上一个归属谓语之后到这个谓语为止的那一截；直接并列的跟着上一个算。
    let scopeStart = 0, priorDisclaimed = false;
    return [...segment.matchAll(JOINED_CLAIM_RE)].some(match => {
      const at = match.index ?? 0, scope = segment.slice(scopeStart, at).replace(DOUBLE_NEGATION_RE, '');
      const disclaimed = scopeStart > 0 && COORDINATED_RE.test(scope) ? priorDisclaimed : TITLE_DISCLAIMER_RE.test(scope) || JOINED_NEGATION_RE.test(scope);
      scopeStart = at + match[0].length;
      priorDisclaimed = disclaimed;
      if (disclaimed) return false;
      const read = readAffiliation(segment, match, selfId);
      return read.target !== 'other' && read.target !== 'unrelated' && !GOVERNING_DISCLAIMER_RE.test(read.adverbial.replace(DOUBLE_NEGATION_RE, ''));
    });
  });
}

/** 去掉关系文字里声称名分的那几段，别的原样留下（「下属/情人」→「下属」）。没有声称名分的原文返回。 */
export function withoutTitleClaims(label: unknown): string {
  const text = String(label ?? '');
  if (!claimsIntimateTitle(text)) return text;
  return text.split(TITLE_CLAUSE_RE).filter(clause => clause && !claimsIntimateTitle(clause)).join('/');
}

/**
 * 关系类身份——**依赖玩家轨迹**，未相识时不成立。
 * 与 JOINED_RELATION_RE 区分：那个判"标签是否表明已归属"，这个判"投影身份是否属于关系类"。
 * 外貌、性格、宗派、族裔等不依赖轨迹的字段不在此列，仍以投影为准（草案 §5 第 3 条）。
 */
const RELATIONAL_IDENTITY_RE = /后宫|侍妾|妾室|侍婢|侍奴|女奴|内宅|主仆|主从|心腹|部属|下属|属下|奴婢|道侣|伴侣|夫妻|夫君|情人|姬妾|禁脔/;

export function rankOf(kind: AcquaintanceKind): number {
  return KIND_RANK[kind] || 0;
}

/** 是否合法相识程度（等级表只此一份，供 acq.* 条件校验复用）。 */
export function isAcquaintanceKind(value: unknown): value is AcquaintanceKind {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(KIND_RANK, value);
}

/**
 * 只升不降地写入一条记录。
 *
 * 相识是**单调**的：见过就是见过，后来疏远也不会变回没见过。降级只可能来自数据错误，
 * 所以这里直接忽略更低的程度，而不是覆盖。
 */
export function upgradeAcquaintance(ledger: AcquaintanceLedger, record: AcquaintanceRecord): boolean {
  const existing = ledger[record.characterId];
  if (!existing) {
    ledger[record.characterId] = { ...record };
    return true;
  }
  // 同级：不改 kind 与时点，但**补上缺失的字段**。
  // 否则先入账的来源（开场声明不带事件 id）会把后到的、信息更全的同级记录整条挡掉——
  // 真机实测：22 条里只有 1 条拿到 atEventId，其余都被开场声明先占位了。
  if (rankOf(existing.kind) >= rankOf(record.kind)) {
    let filled = false;
    if (!existing.atEventId && record.atEventId) { existing.atEventId = record.atEventId; filled = true; }
    if (!existing.identityAtMeeting && record.identityAtMeeting) {
      existing.identityAtMeeting = record.identityAtMeeting;
      filled = true;
    }
    return filled;
  }
  ledger[record.characterId] = { ...existing, ...record, backfilled: existing.backfilled && record.backfilled };
  return true;
}

export function acquaintanceOf(ledger: AcquaintanceLedger | undefined, characterId: string): AcquaintanceRecord | undefined {
  return ledger?.[characterId];
}

/** 按名字查（存档关系表以名字为键，故两种查法都要）。 */
export function acquaintanceByName(ledger: AcquaintanceLedger | undefined, name: string): AcquaintanceRecord | undefined {
  if (!ledger || !name) return undefined;
  return Object.values(ledger).find(record => record.name === name);
}

/** 是否已实际见过（`encountered` 及以上）。仅"听说过"不算。 */
export function hasMet(ledger: AcquaintanceLedger | undefined, name: string): boolean {
  const record = acquaintanceByName(ledger, name);
  return !!record && rankOf(record.kind) >= KIND_RANK.encountered;
}

/** 是否已归入阵营（`joined`）。这是 affinityCaps 解除上限的判据。 */
export function hasJoined(ledger: AcquaintanceLedger | undefined, name: string): boolean {
  const record = acquaintanceByName(ledger, name);
  return record?.kind === 'joined';
}

export interface LedgerSyncInput {
  ledger: AcquaintanceLedger;
  stageId?: string;
  worldTurn?: number;
  /** 角色 id → 名字（来自 canon.characters）。 */
  characterNames: Map<string, string>;
  /** 角色 id → 本关投影身份（`role`／`identity`）。用于记录"相遇当时她是谁"。 */
  characterIdentities?: Map<string, string>;
  /** 已激活/已完成事件带来的相识：角色 id → 首次出现的事件 id。 */
  metCharacterIds?: Iterable<string> | Map<string, string>;
  /** 开场声明的角色。 */
  featuredCharacterIds?: Iterable<string>;
  /** 存档 社交.关系：名字 → { 与玩家关系 }。用于判定 joined。 */
  relations?: Record<string, unknown>;
  /** 标记为回填（旧档首次载入时用）。 */
  backfilled?: boolean;
  /**
   * 玩家自己的名字，用于排除主角。
   * 主角不该出现在"我认识谁"的账本里——他就是那个"我"。
   * （真机实测漏过一次：主角以 encountered 入账。）
   */
  playerName?: string;
}

/**
 * 从运行时状态同步账本。**只增不减**，且只补更高的程度。
 *
 * 注意事件推导的局限：它记的是"剧情走到哪"。事件被 void（玩家用别的方式绕过）时，
 * 相关角色未必真的见过——这是回填与事件推导共有的近似性，故 `backfilled` 会标出来。
 */
export function syncAcquaintanceLedger(input: LedgerSyncInput): number {
  const { ledger, characterNames } = input;
  let changed = 0;

  const note = (characterId: string, kind: AcquaintanceKind, eventId?: string) => {
    const name = characterNames.get(characterId);
    if (!name) return;
    if (input.playerName && name === input.playerName) return;
    if (upgradeAcquaintance(ledger, {
      characterId,
      name,
      kind,
      atStageId: input.stageId,
      atEventId: eventId,
      atWorldTurn: input.worldTurn,
      identityAtMeeting: input.characterIdentities?.get(characterId),
      backfilled: input.backfilled,
    })) changed += 1;
  };

  for (const id of input.featuredCharacterIds || []) note(id, 'encountered');
  const met = input.metCharacterIds;
  if (met instanceof Map) for (const [id, eventId] of met) note(id, 'encountered', eventId);
  else for (const id of met || []) note(id, 'encountered');

  // 存档关系表**只承认「归属级」标签**，普通条目不构成"见过"。
  //
  // 2026-08-20 做反例测试时查实：建档时 `社交.关系` 就被塞进全关角色档案，
  // 而且**关系标签与好感度都是按原著预填的**——stage_01 一开局，wang_zhe 那条就写着
  // `与玩家关系="恩人/受托者"、好感度=55`，可玩家连他的面都没见过。
  // 原先"有条目即至少见过"于是让整关的人从第 0 回合起全部解禁；
  // 制作人读到的「那是某某——虽然你还不知道他的名字」正源于此。
  //
  // 讽刺的是这正是本账本立项要挡的东西（见文件头孙寿那个例子），
  // 结果它自己又把同一份投影当成了证据。
  //
  // 现在只保留归属级标签这一条：主仆／麾下这类不会是投影的中性默认值，
  // 玩家真把人收进来了才会出现。其余一律交给「已完成的事件」去记。
  if (input.relations && typeof input.relations === 'object') {
    const idByName = new Map<string, string>();
    for (const [id, name] of characterNames) if (!idByName.has(name)) idByName.set(name, id);
    for (const [key, npc] of Object.entries(input.relations)) {
      if (!npc || typeof npc !== 'object') continue;
      const name = String((npc as { 名字?: unknown }).名字 || key);
      const characterId = idByName.get(name) || idByName.get(key);
      if (!characterId) continue;
      const label = String((npc as { 与玩家关系?: unknown }).与玩家关系 || '');
      // 只凭不是亲密名分的归属词（主仆、部属……）记「已归入」。名分标签算不算数要看确认回执，这里看不到回执：
      // 人物线确认事件、开局前既定的初始关系写下名分时自己记这一笔（lineRelationLabels.noteLineRelationLabel）。
      if (!affirmsRelation(label, NON_TITLE_JOINED_RE)) continue;
      note(characterId, 'joined');
    }
  }
  return changed;
}

/**
 * 供 prompt 注入：说明玩家与此人的相识程度，避免模型按原著快照假定熟识。
 *
 * `projectedIdentity` 传入该角色**本关的投影身份**。这是本账本的立项动机所在：
 * stage-projection 按原著轨迹发身份，孙寿在燕歌的 role 写死为「程宗扬内宅侍婢」，
 * 哪怕玩家整条云龙线都没见过她。账本无记录时，必须显式否定那个身份——
 * **存档事实优先于原著快照**（草案 §5）。
 */
export function formatAcquaintance(
  ledger: AcquaintanceLedger | undefined,
  name: string,
  projectedIdentity?: string,
): string {
  const record = acquaintanceByName(ledger, name);
  if (!record) {
    const projectionDenial = projectedIdentity && RELATIONAL_IDENTITY_RE.test(projectedIdentity)
      ? `**上文档案里「${projectedIdentity}」一类的关系身份是原著轨迹的投影，此局并未发生**——玩家与她之间不存在任何隶属、亲密或旧谊，不得据此称呼、指使或亲近。`
      : '';
    return `  【素未谋面】玩家从未见过${name}，也未听说过。不得以旧识、故人或既有交情的方式相处；对方同样不认识玩家。`
      + `**正文里不得直呼其名**——玩家此刻并不知道他叫什么，请用外观、衣着、位置或所作所为指代（如「那个黑甲武将」）。`
      + `只有当本轮有人当场把名字说出口、或玩家自己问出来时，才可以开始使用这个名字，并且要把「怎么知道的」写在正文里。`
      + `尤其**不得一边写出名字、一边注明「你还不知道他的名字」**——那是自相矛盾。${projectionDenial}`;
  }
  if (record.kind === 'rumored') {
    return `  【仅闻其名】玩家只听过关于${name}的传闻，**尚未见过本人**。不得写成旧识；初次照面应有初次照面的样子。`
      + `玩家知道这个名字，但**不知道眼前这个人就是他**——把名字安到面前这个人身上，必须先有认出的过程。`;
  }
  if (record.kind === 'introduced') {
    return `  【一面之缘】玩家与${name}只是照过面或被引荐过，没有实质交往。交情尚浅，不得写成熟稔。`;
  }
  return '';
}
