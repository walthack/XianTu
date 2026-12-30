// 回合制点招：从存档（V3）读主角带进战斗的招式来源，交给内核装四招（sceneModule/turnMenu.ts）。
// 只读这几处，读不到就当没有（内核会用补位招补齐）：
//   角色.技能.装备栏      —— 战前配好的技能，按栏位先后；每一项是 角色.技能.掌握技能 里的技能名称（也认技能目录 id）。
//   角色.技能.功法招      —— 从当前功法已解锁技能中选取，缺省用末式。
//   角色.技能.掌握技能    —— 技能名称、熟练度。装备栏里写了、掌握技能里没有的，不算。
//   角色.功法.当前功法ID  —— 当前功法（背包物品 id／功法目录 id）。
//   角色.功法.功法进度[当前功法ID] —— 熟练度、已解锁技能（权威）；背包功法物品上的同名字段是镜像，进度表里没有才看它。
// 境界（角色.属性.境界）不在这里读：小阶段加值和级差已经由 host/factors.ts 的 sceneContext、snapshotLevels 算进检定，不再算第二次。
import type { SaveDataV3 } from '@/types/saveSchemaV3';
import type { SaveData, TechniqueItem } from '@/types/game';
import { contentName } from '@/modules/scenarioMods/entityCatalog';
import { turnMenuConfig } from '../numbers';
import { openTurnMenu, refreshTurnMenu, type MoveLoadout } from '../turnMenu';
import type { Contract, SceneState } from '../types';

const text = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
const amount = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? value : undefined);

function techniqueOf(role: Partial<SaveDataV3['角色']>) {
  const techniqueRef = text(role.功法?.当前功法ID);
  if (!techniqueRef) return;
  const progress = role.功法?.功法进度?.[techniqueRef];
  const items = role.背包?.物品 ?? {};
  const item = (items[techniqueRef] ?? Object.values(items).find(row => row?.物品ID === techniqueRef)) as TechniqueItem | undefined;
  const unlocked: unknown[] = Array.isArray(progress?.已解锁技能) ? progress.已解锁技能 : Array.isArray(item?.已解锁技能) ? item.已解锁技能 : [];
  return { techniqueRef, progress, item, choices: unlocked.filter((name): name is string => !!text(name)) };
}

export function techniqueChoices(save: SaveData): string[] {
  return techniqueOf(save.角色 ?? {})?.choices ?? [];
}

export function moveLoadoutOf(save: SaveData): MoveLoadout {
  const role: Partial<SaveDataV3['角色']> = save?.角色 ?? {};
  const mastered = Array.isArray(role.技能?.掌握技能) ? role.技能.掌握技能 : [];
  const bar = Array.isArray(role.技能?.装备栏) ? role.技能.装备栏 : [];
  // 保留空格的位置，栏位缺失、未掌握或重复时只补当前格。
  const seen = new Set<string>();
  const equipped = bar.map(entry => {
    const key = text(entry);
    if (!key) return null;
    const name = contentName('skill', key);
    const skill = mastered.find(row => row?.技能名称 === key) ?? mastered.find(row => row?.技能名称 === name);
    const skillRef = text(skill?.技能名称);
    if (!skillRef || seen.has(skillRef)) return null;
    seen.add(skillRef);
    const proficiency = amount(skill?.熟练度);
    return { skillRef, label: skillRef, ...(proficiency === undefined ? {} : { proficiency }) };
  });
  const technique = techniqueOf(role);
  if (!technique) return { equipped };
  const { techniqueRef, progress, item, choices } = technique;
  // 战前可指定当前功法已解锁的一招；未指定或当前功法未解锁该招时保留默认末式。
  const picked = role.技能?.功法招;
  const skillRef = choices.find(name => name === picked) ?? choices.pop();
  const proficiency = amount(progress?.熟练度) ?? amount(item?.修炼进度);
  return {
    equipped,
    technique: {
      techniqueRef, label: skillRef ?? text(item?.名称) ?? contentName('technique', techniqueRef),
      ...(skillRef === undefined ? {} : { skillRef }), ...(proficiency === undefined ? {} : { proficiency }),
    },
  };
}

/** 开战：回合制的场面按存档装好四招记进战斗状态（不是回合制的场面什么也不做）。 */
export function openSceneMoves(save: SaveData, contract: Contract, state: SceneState): void {
  if (state.playMode === 'turn_menu' && !state.turn) openTurnMenu(contract, state, moveLoadoutOf(save));
}

/** 战中：四招锁定（默认）时什么也不做；combat.turnMenu.lockMovesInCombat 关掉时按存档现在的装备栏重装。返回这次换没换。 */
export function syncSceneMoves(save: SaveData, contract: Contract, state: SceneState): boolean {
  if (!state.turn || turnMenuConfig().lockMovesInCombat) return false;
  return refreshTurnMenu(contract, state, moveLoadoutOf(save));
}

/**
 * 把内核记下的真气消耗（按真气上限的比例，state.turn.qiDue）写回存档 角色.属性.灵气，写完清空。
 * 不够扣时扣到见底为止；真气不够还能不能出招这里不管（没有这条规则，要加须用户拍板）。
 */
export function applyQiCost(save: SaveData, state: SceneState): void {
  const due = state.turn?.qiDue;
  if (!state.turn || !due?.length) return;
  state.turn.qiDue = [];
  const qi = save?.角色?.属性?.灵气, current = Number(qi?.当前), max = Number(qi?.上限);
  if (!qi || !Number.isFinite(current) || !Number.isFinite(max)) return;
  qi.当前 = current - Math.min(current, Math.round(max * due.reduce((sum, part) => sum + part)));
}
