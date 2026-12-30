// 无源树时复用生成器的属性规则，核对成品、权威覆盖范围和开局锚点，全程不写关卡。
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createJiti } from 'jiti';
import { canonStageInputs } from './canon-stage-inputs.mjs';
import { loadTrackedCanonAuthorityOverlays, assertCanonAuthorityOverlaysApplied } from './canon-authority-overlay.mjs';
import { validateQingyuStage01AuthorityFile } from './validate-qingyu-stage01-authority.mjs';

const root = resolve(import.meta.dirname, '..');
const { fallback, stages } = canonStageInputs(root);
if (!fallback) throw new Error('成品校验仅供无源构建使用');
const catalog = await loadTrackedCanonAuthorityOverlays();
const owners = new Map(stages.map(s => [s.id, s.book]));
await assertCanonAuthorityOverlaysApplied(new Set(owners.keys()), catalog);
for (const { stageId, book } of catalog.manifest.overlays) {
  if (owners.get(stageId) !== book) throw new Error('权威覆盖书别不符：' + stageId);
  owners.delete(stageId);
}
if (owners.size) throw new Error('缺少权威覆盖：' + [...owners.keys()].join('、'));
await validateQingyuStage01AuthorityFile(stages.find(s => s.id === 'lcq.stage_01').path);

const jiti = createJiti(import.meta.url, { alias: { '@': resolve(root, 'src') } });
const { validateCharacterStats } = await jiti.import('../src/modules/scenarioMods/characterStatsMerge.ts');
const { statsRules } = await jiti.import('../src/modules/scenarioMods/characterStatsRules.ts');
const { characters } = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/builtins/character-registry.json', import.meta.url)));
const ids = new Set();
for (const { id, mustSurvive, baseStats } of characters) {
  if (!id || ids.has(id)) throw new Error('人物编号缺失或重复：' + id);
  ids.add(id);
  if (mustSurvive !== undefined && typeof mustSurvive !== 'boolean') throw new Error(id + ' 的必须存活标记无效');
  if (baseStats !== undefined) {
    const errors = validateCharacterStats(baseStats, statsRules(), id + '.baseStats');
    if (errors.length) throw new Error(errors.join('、'));
  }
}
console.log(`内置关卡与覆盖清单 ${stages.length} 关，人物总表 ${ids.size} 条`);
