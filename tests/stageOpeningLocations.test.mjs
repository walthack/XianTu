// 14 关补开场地点（用户 2026-12-02 21:19「让 agy 出表把乙补上」；表 work/2026-12-02-14关开场地点表.md，总策划 21:40 交办）。
// 原先这 14 关没写 scenario.opening.locationId，切关时退回本关地点表第一项：晋、宋六关落在「南荒·碧鲮族」，临安两关落在「汉·洛都」。
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const DIR = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const stage = id => JSON.parse(readFileSync(new URL(`${id}.json`, DIR), 'utf8'));
const TABLE = {
  'lcq.stage_07_qingyuan_jiankang': ['liuchao.location.south_wild_valley', '南荒'],
  'lcq.stage_08_jiankang_coup': ['liuchao.location.jiankang', '晋'],
  'lcq.stage_09_trade_and_escape': ['liuchao.location.jiankang', '晋'],
  'lcq.stage_10_jiangzhou_shadow_war': ['liuchao.location.qingzhou', '宋'],
  'lcq.stage_11_lieshan_battle': ['liuchao.location.lie', '宋'],
  'lcq.stage_12_jiangzhou_counterwar': ['liuchao.location.junzhou', '宋'],
  'lyl.han_palace_endgame': ['lyl.location.nangong', '汉'],
  'lyl.lin_an_bridge': ['liuchao.location.linan', '宋'],
  'lyl.xiaoyingzhou_blacksea_trap': ['liuchao.location.linan', '宋'],
  'lyg.buddhist_conspiracy': ['lyg.location.wuyang_mansion', '唐'],
  'lyg.changgan_interlude': ['lyg.location.changan', '唐'],
  'lyg.ganlu_aftershock': ['lyg.location.wuyang_mansion', '唐'],
  'lyg.han_succession': ['liuchao.location.luoyang', '汉'],
  'lyg.shituolin_endgame': ['lyg.location.wuyang_mansion', '唐'],
};

test('每一关都写了开场地点，且是本关地点表里的地点', () => {
  const files = readdirSync(DIR).filter(f => f.endsWith('.json'));
  assert.ok(files.length >= 37);
  for (const f of files) {
    const d = JSON.parse(readFileSync(new URL(f, DIR), 'utf8'));
    const id = d.scenario.opening?.locationId;
    assert.ok(id, `${f} 有开场地点`);
    assert.ok(d.canon.locations.some(l => l.id === id), `${f} 的开场地点 ${id} 在本关地点表里`);
  }
});

test('14 关照表填；新开这一关时人落在表里的地点和国别', async () => {
  const { createMinimalSaveDataV3 } = await loadTs('../src/utils/dataRepair.ts');
  const { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
  for (const [stageId, [locationId, country]] of Object.entries(TABLE)) {
    const mod = stage(stageId);
    assert.equal(mod.scenario.opening.locationId, locationId, stageId);
    const save = applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(mod));
    const name = mod.canon.locations.find(l => l.id === locationId).name;
    assert.equal(save.角色.位置.描述, `${country}·${name}`, stageId);
  }
});

test('负例：晋、宋六关不再落在碧鲮族；临安两关不再落在洛都', async () => {
  const { createMinimalSaveDataV3 } = await loadTs('../src/utils/dataRepair.ts');
  const { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
  const landed = id => applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(stage(id))).角色.位置.描述;
  for (const id of Object.keys(TABLE).filter(x => x.startsWith('lcq.'))) assert.doesNotMatch(landed(id), /碧鲮/, id);
  for (const id of ['lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap']) assert.doesNotMatch(landed(id), /洛都|汉·/, id);
});
