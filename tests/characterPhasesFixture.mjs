import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { compileCharacterPhases } from '../scripts/content-pack-core-formats.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
export const scenario = (file) => loadTs('../src/modules/scenarioMods/' + file + '.ts');
export const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
export const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
export const { tiers, range } = GAME_NUMBERS.affinity;
export const id = 'liuchao.character.lv_zhi',
  han = 'lyl.han_palace_endgame',
  ding = 'lyg.dingtao_beijing';
export const end = 'lyl.event.han_palace_endgame_10_beat',
  bounty = 'lyl.event.bounty_and_hu_cavalry',
  sponsor = 'lyl.event.han_sponsor_dingtao';
const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
export const raw = json('./fixtures/character-phases.han.json');
export const stages = new Map(
  [han, ding].map((key) => [key, json('../src/modules/scenarioMods/builtins/data/' + key + '.json')]),
);
export const textTable = {
  'phase.lv_zhi.hint': '此刻已至上限。',
  'phase.han_coup.closed': '这件事已经过去。',
  'phase.leverage.court_intel': '宫中消息',
  'phase.leverage.north_palace_standdown': '北宫按兵',
};
export const compile = (value = raw, source = stages) =>
  compileCharacterPhases([{ packId: 'qingyu.characters', value }], {
    stages: source,
    builtinStageIds: [...source.keys()],
    textTable,
  });
export const phases = await compile();
export const rt = (save) => save.世界.状态.剧本模组;
export const npc = (save) => Object.values(save.社交.关系).find((p) => p.角色ID === id);
const init = await scenario('strictInitializer');
const repair = await loadTs('../src/utils/dataRepair.ts');
export function start(from = 0) {
  const save = init.applyStrictScenarioInitializationToSave(
    repair.createMinimalSaveDataV3(),
    init.buildStrictScenarioInitialization(structuredClone(stages.get(han))),
  );
  if (!npc(save)) save.社交.关系[id] = { 角色ID: id, 名字: '吕雉' };
  npc(save).好感度 = from;
  return save;
}
