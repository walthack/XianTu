/**
 * 旧档补「共历加分已停发」标记（人物关系方案 PR-B，规则库 R-063：没进清单的国家线事件不再自动发共历加分）。
 *
 * 现行内置关的事件在数据上逐条标了 sharedExperience: "suppress"；旧档把事件烘焙在存档里，没有这个字段，
 * 完成后引擎会在下一次推进时照旧发一笔共历加分——叠在同一行动已经结过的裁判档位或模型 add 上。
 * 读档（以及「上次对话」回滚等共用载入入口）时按对照表给能认出来的旧内置事件补上这一个字段。幂等。
 *
 * 只补字段，别的都不动：
 * - 只认对照表里「本关 ID＋事件 ID」都对得上的事件（sharedExperienceSuppress.json，由现行内置关与已挂载覆盖合成，
 *   scripts/gen-shared-experience-suppress.mjs 生成，tests 钉着与数据一致）；人物线挂进来的拍、自定义剧本的事件不在表里，不碰。
 * - 存档里这一拍已经写了 sharedExperience（不论什么值）的不盖。
 * - 不换整拍、不动合同、不动拍后果（显式 affinityGrant 照发）、不动已发回执（affinityGrantedEventIds）和已有好感分值。
 * 未完成的、已完成还没发的事件都补：补完之后引擎对它只登记、不加分。
 */
import table from './sharedExperienceSuppress.json';

const SUPPRESSED: Record<string, readonly string[]> = table;

/** 返回补了几拍。 */
export function backfillSharedExperienceSuppress(save: unknown): number {
  const rt = (save as any)?.世界?.状态?.剧本模组;
  const ids = rt && typeof rt === 'object' && typeof rt.modId === 'string' && Object.prototype.hasOwnProperty.call(SUPPRESSED, rt.modId) ? SUPPRESSED[rt.modId] : undefined;
  if (!ids || !Array.isArray(rt.events)) return 0;
  const known = new Set(ids);
  let fixed = 0;
  for (const event of rt.events) {
    if (!event || typeof event !== 'object' || !known.has(event.id) || event.sharedExperience !== undefined) continue;
    event.sharedExperience = 'suppress';
    fixed++;
  }
  return fixed;
}
