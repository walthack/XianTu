/**
 * 关系姿态渲染合同（R3-9 G1）——`voiceCards` / `intimacyProfiles` 的姊妹模块。
 *
 * 规格：docs/R3-9-AFFINITY-LADDER-SPEC-2026-08-14.md §5
 * 数值来源：`affinityLadder`（本模块不自带任何阈值）。
 *
 * 核心公式（路线图 R3-9）：
 *   角色反应 = 既有角色画像／阶段人格（稳定底色） × 对玩家的关系姿态（动态修饰） × 当前情境
 *
 * **关系只改变人物如何对待玩家，不改变人物是谁。** 因此本模块：
 *   · 只输出五个受限维度的调整方向，维度集合与路线图声明逐字一致，不自行增列；
 *   · 不碰人格底色、动机锚、权力位、正典边界与知识门禁——那些由角色档案与各自门禁负责；
 *   · 不是第二套事实引擎：事件成败、关系值增减、知识权限仍由既有引擎与结构化命令裁定。
 *
 * 反面约束同等重要：高好感 ≠ 无条件服从或泛用温柔化，低好感 ≠ 失去智性或泛用恶女化。
 * 三档去掉显式亲疏措辞后，仍须能认出是同一个人——这是 G2 的验收判据之一。
 */

import { stanceOf, tierOf, type AffinityStance } from './affinityLadder';
import { attitudeLabelOf } from './characterPhases';
import { formatStanceProfile } from './stanceProfiles';
import { gateRelationClauses, weakestStanding, type RelationStanding } from './relationStanding';

/** 五维度指引。顺序与路线图声明一致，渲染时逐条给出。 */
const STANCE_GUIDANCE: Record<AffinityStance, readonly string[]> = {
  low: [
    '语气与称谓：拉开距离，用官称、全名或身份称谓；不假辞色，但**不等于失去智性或机械敌对**。',
    '善恶意解释倾向：默认玩家另有所图，先追问动机与来源，把对方的话当作需要验证的东西。',
    '主动披露深度：不主动给信息；可反向探询玩家的来路，或只抛出已经公开的部分。',
    '协助／冒险意愿：不协助，或只做对自身明确有利的部分；不为玩家承担任何风险。',
    '拒绝与设限方式：直接、可点破对方的算计；不必留情面，但理由须站得住。',
  ],
  mid: [
    '语气与称谓：公事公办的常态称谓；既不亲昵也不刻意疏远。',
    '善恶意解释倾向：就事论事，不预设善意也不预设恶意；倾向另找渠道验证。',
    '主动披露深度：只给对价范围内的信息，或本就要公开的那一份。',
    '协助／冒险意愿：有限协助，出人不出名，保留随时切割的余地。',
    '拒绝与设限方式：程式化推脱，留门不封死。',
  ],
  high: [
    '语气与称谓：投入程度提高，但**声线一律以该角色的表演卡为准**——冷硬的人保持冷硬，高好感不等于变热、变软或改口换称谓。',
    '善恶意解释倾向：默认玩家出于善意或已替自己考虑过，愿意先信一步。',
    '主动披露深度：主动交代自己在此局中的位置、顾虑与判断依据。',
    '协助／冒险意愿：愿意押上自己的资源或退路，为玩家担实质风险。',
    '拒绝与设限方式：**仍然可以拒绝**——但会说明利害，并尽量给出替代方案或自己愿意承担的那部分。',
  ],
};

const INVARIANTS = '不变量（任何姿态都不得越过）：人格底色、当前目标与判断方式、权力意识与身份仪态、正典边界、知识门禁与私有知情边界。**若本角色另有表演卡或本人姿态形态，其声线、称谓、禁忌与形态一律优先于上面的通用条款**——本合同只调整投入程度与表达取向，不改变此人是谁，也不直接改写事件成败或关系数值。**严禁把高好感写成通用的温柔化／恋爱脑／有求必应**：深情在不同人身上的形态天差地别（有人是占有与掌控，有人是口是心非的破绽，有人是交易性的臣服，有人根本不会缓和）；同理低好感也不得写成通用的恶毒或失智。';

export interface RelationStanceContext {
  favorability: number;
  /** `与玩家关系` 标签，仅用于让 LLM 对齐既有称谓，不参与姿态判定。 */
  relationLabel?: string;
  /** 可选：外部已算好的姿态（例如带滞回的持久化投影）。缺省则按当前好感瞬时投影。 */
  stance?: AffinityStance;
  /**
   * 关系门禁（R-087）：本人姿态形态里要等关系确立才成立的分句（亲密称呼等），没到那一档不发。两个出提示词的入口都要传。
   * 姿态档案按显示名取，可能是别人的（襄城君→孙寿）：本人和档案主人都按 standingOf 判，取最弱的一档。
   */
  gate?: { standingOf: (characterId: string) => RelationStanding; characterId: string };
}

/**
 * 生成受限渲染合同。返回空串表示不注入（当前不会发生，保留给后续门控）。
 *
 * 注意：本函数只描述**方向**，不写台词。具体怎么说由 LLM 结合角色档案与表演卡决定——
 * 姿态层若直接给台词，就会盖掉表演卡的声线，反而让所有角色在同一档位上趋同。
 */
export function formatRelationStance(name: string, context: RelationStanceContext): string {
  const fav = Number(context.favorability) || 0;
  const attitude = attitudeLabelOf(context.gate?.characterId, fav) ?? tierOf(fav).name;
  const stance = context.stance ?? stanceOf(fav);
  const label = context.relationLabel ? `，关系标签「${context.relationLabel}」` : '';
  // 刻意不把 tier.gist（「已认定必须除掉你」这类）写进 LLM 合同：它不属于五个受限维度，
  // 措辞又比五条指引更强，实测会被当成第六条、更硬的指令使用。gist 只服务 UI 与文档。
  const head = `【${name}·关系姿态·受限渲染合同】当前对玩家：${attitude}（好感 ${fav}${label}）。只按以下五项调整表达：`;
  // 角色专属形态（若有）：通用五维只说"哪些方面可以变"，专属条款说"这个人变成什么样"。
  // 没有它，高档会把所有角色拉向同一种温柔化——小紫会退化成恋爱脑，凝羽会开口示爱。
  const gate = context.gate;
  const own = formatStanceProfile(name, stance, gate && ((line, ownerIds) => {
    const ids = [gate.characterId, ...ownerIds];
    return gateRelationClauses(line, weakestStanding(ids, gate.standingOf), ids, true);
  }));
  return [
    head,
    ...STANCE_GUIDANCE[stance].map(line => `  · ${line}`),
    ...(own ? [own] : []),
    `  ${INVARIANTS}`,
  ].join('\n');
}
