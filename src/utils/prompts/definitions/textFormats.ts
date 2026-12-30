/**
 * @fileoverview 文本格式规范（AI友好格式）
 */

import { characterRefs, entityName } from '@/modules/scenarioMods/namedEntities';
const speakerExampleName = entityName('character', characterRefs.ningYu);
export const TEXT_FORMAT_MARKERS = `
[文本格式]
允许:环境【...】|内心\`...\`|对话"..."|非判定系统提示〔...〕|纯文本
说话人记号:每句对白的开引号前紧贴写〈说话人〉,如 ${speakerExampleName}收起银针。〈${speakerExampleName}〉"毒清了。";主角写〈你〉,无名角色按正文叫法写(〈掌柜〉);写名字不写编号;每句对白都标
记号只写在text正文里;mid_term_memory与action_options禁止出现〈〉记号
禁止:模型生成骰点/判定值/难度/〔判定〕结果卡
严禁:Markdown|*_#|\`\`\`
`.trim()

export const DICE_ROLLING_RULES = `
[本地判定单一权威]
有【本地判定已结算】:只演出同一判定ID的既定结果和已写入效果;禁止重掷/改数/追加效果/输出〔判定〕
无【本地判定已结算】:禁止计算或输出骰点、判定值、难度、成败与伤害;战斗/炼制/突破/探索/交涉/逃跑/潜行/偷窃/欺骗等风险停在行动门前
叙事中新生风险:说明可见风险并交还玩家选择;下一轮由本地预检、确认与掷骰接管
`.trim()

export const COMBAT_DAMAGE_RULES = `
[战斗伤害]
伤害与状态效果由本地判定回执独占;模型只叙述回执中已经写入的效果,不得另算伤害或重复输出状态指令
`.trim()

export const NAMING_CONVENTIONS = `
[命名]
物品ID:类型_时间戳_随机数;位置:大陆·地点·建筑;品质:道具{quality:凡|珍|仙|神,grade:数字}/功法{quality:凡|珍|仙|神,grade:0-10}
`.trim()
