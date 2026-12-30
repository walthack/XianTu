import type { SaveData } from '@/types/game';
import type { SkillStateV3 } from '@/types/saveSchemaV3';
import { activeScene } from '@/modules/sceneModule/host/ext';
import { sceneTurnMenu, type HostDeps } from '@/modules/sceneModule/host/controller';
import { moveLoadoutOf, techniqueChoices } from '@/modules/sceneModule/host/moveLoadout';
import { partyName, runtimeOf } from '@/modules/sceneModule/host/refs';
import { assembleMoves } from '@/modules/sceneModule/turnMenu';
import { turnMenuConfig } from '@/modules/sceneModule/numbers';
import { registerSceneContracts, sceneContractById } from '@/modules/sceneModule/contracts/registry';
import duel from '@/modules/sceneModule/contracts/provoked/duel.template.json';

const [previewContract] = registerSceneContracts([duel]);
export interface MoveSelection { bar: string[]; technique: string }

export function preparation(save: SaveData) {
  const current = moveLoadoutOf(save);
  const skills: SkillStateV3 | undefined = save.角色?.技能;
  const bar = Array.from({ length: turnMenuConfig().equipSlots }, (_, slot) => current.equipped[slot]?.skillRef ?? '');
  const choices = [...new Set(skills?.掌握技能?.map(row => row.技能名称).filter(Boolean))];
  const techniques = [...new Set(techniqueChoices(save))];
  const technique = skills?.功法招 && techniques.includes(skills.功法招) ? skills.功法招 : '';
  return { choices, techniques, selection: { bar, technique } };
}

function withSelection(save: SaveData, selected: MoveSelection): SaveData {
  const skills: SkillStateV3 = { 掌握技能: [], 冷却: {}, ...save.角色.技能 };
  const rest = skills.装备栏?.slice(turnMenuConfig().equipSlots) ?? [];
  skills.装备栏 = [...selected.bar, ...rest];
  if (selected.technique) skills.功法招 = selected.technique;
  else delete skills.功法招;
  return { ...save, 角色: { ...save.角色, 技能: skills } };
}

export function previewSelection(save: SaveData, selected: MoveSelection) {
  return assembleMoves(previewContract, moveLoadoutOf(withSelection(save, selected)));
}

export async function equipSelection(save: SaveData, selected: MoveSelection, deps: HostDeps) {
  const scene = activeScene(save);
  if (scene && (scene.state.playMode !== 'turn_menu' || turnMenuConfig().lockMovesInCombat || scene.pending || scene.choice)) return;
  await deps.persist(withSelection(save, selected));
}

export function panelTurnMenu(save: SaveData) {
  const active = activeScene(save);
  if (!active || active.pending || active.choice) return;
  const menu = sceneTurnMenu(save);
  const contract = menu && sceneContractById(active.contractId);
  if (!menu || !contract) return;
  const names = Object.fromEntries(contract.parties.map(p => [p.id, partyName(contract, runtimeOf(save), p.id)]));
  return { ...menu, names };
}
