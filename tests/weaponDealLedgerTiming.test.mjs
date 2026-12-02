// 南荒 04b「兵器生意」一拍：账本在按钮结算时落「祁远归队」「小紫母系已演出」，正式档走的原链路提示词原先不含这两件事（总策划 2026-12-02 代定第 4 条）。
// 采用做法：把这两件事（取自本拍 fixedFacts 原句）加进本拍 Canon Rail 必达句，原链路「本拍必须达成」带上它们。
// 这不是硬保证：原链路不跑 factChecks，账本仍在结算时落（改成「正文写到再记账」要动冻结文件，见 ufix2 小结）。
// 模块化路径（隔离试玩）本来就有硬门：factChecks 不过就重写，三稿不过换本拍 fallbackText——这里一并钉住。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { rt } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const SC = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const { validateStepSceneNarrative, ModuleNarrativeGuardError } = await loadTs('../src/modules/scenarioMods/modularTurn.ts');
const { createMinimalSaveDataV3 } = await loadTs('../src/utils/dataRepair.ts');
const { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');

const STAGE = 'lcq.stage_04b_lingfei_baiyi_crisis';
const E = 'lcq.event.weapon_deal_with_geluo';
const PREV = 'lcq.event.regroup_caravan_envoy';
const stage = JSON.parse(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${STAGE}.json`, import.meta.url), 'utf8'));
const action = stage.scenario.events.find(e => e.id === E).playerCompletionContract.actions[0];
const extra = JSON.parse(await readFile(new URL('../src/modules/contentPacks/packs/zhaonan/rail-extra-beats.json', import.meta.url), 'utf8'));
const railOf = id => JSON.stringify(extra).includes(id) && (function find(node) { if (Array.isArray(node)) { for (const x of node) { const hit = find(x); if (hit) return hit; } } else if (node && typeof node === 'object') { if (node.eventId === id && node.mustReach) return node; for (const v of Object.values(node)) { const hit = find(v); if (hit) return hit; } } })(extra);

const story = save => R.getCurrentStoryEventActions(save).filter(a => !a.actionId.startsWith('travel:'));
async function walkTo(eventId) {
  let save = R.advanceScenarioRuntime(applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(stage))).saveData;
  for (let guard = 0; guard < 120 && !story(save).some(a => a.eventId === eventId); guard++) {
    const travel = R.getCurrentStoryEventActions(save).find(a => a.actionId.startsWith('travel:'));
    const pick = story(save).find(a => !/本局结束/.test(a.label));
    if (travel) { R.recordStoryEventStructuredAction(save, travel); if (!pick) { save = R.advanceScenarioRuntime(save).saveData; continue; } }
    assert.ok(pick, `走不到 ${eventId}`);
    const sel = R.getCurrentStoryEventActions(save).find(a => a.eventId === pick.eventId && a.actionId === pick.actionId);
    rt(save).worldTurn++;
    R.recordStoryEventStructuredAction(save, sel);
    save = R.advanceScenarioRuntime(save).saveData;
  }
  assert.ok(story(save).some(a => a.eventId === eventId), `走不到 ${eventId}`);
  return save;
}
const beatLines = (save, eventId) => SC.buildScenarioStoryPrompt(save, '').split('\n- ').find(block => block.includes(`事件ID：${eventId}`)) || '';

test('本拍记的两件账（祁远归队、小紫母系）都在必达句里，且只用本拍 fixedFacts 原有的话', () => {
  assert.deepEqual(action.ledgerEffects.returnActors, ['祁远']);
  assert.deepEqual(action.ledgerEffects.worldFacts, ['小紫母系已演出：碧姬的女儿']);
  const { mustReach } = railOf(E);
  assert.ok(mustReach.startsWith('程宗扬以兵器生意与鬼王峒使者阁罗敲定交易，化解眼前危机；'), '原句保留在前');
  const facts = action.fixedFacts.join('');
  for (const clause of ['祁远被碧鲮女子带来缴贡', '平安归队', '阁罗当面称小紫为“碧奴的女儿”，小紫提起自己的阿娘']) {
    assert.ok(mustReach.includes(clause), clause);
    assert.ok(facts.includes(clause), `必达句「${clause}」须出自本拍 fixedFacts`);
  }
});

test('正式档原链路：兵器生意一拍「本拍必须达成」带上祁远归队与碧奴的女儿', async () => {
  const block = beatLines(await walkTo(E), E);
  const must = block.split('\n').find(line => line.includes('本拍必须达成'));
  assert.ok(must, block);
  for (const word of ['兵器生意', '阁罗', '祁远', '归队', '碧奴的女儿']) assert.ok(must.includes(word), `${word}：${must}`);
});

test('负例：上一拍（收拢商队）的必达句不提前带出祁远归队、碧奴的女儿', async () => {
  const save = await walkTo(PREV);
  // 只看必达句：上一拍「相关正典」人名表里本来就有祁远（未改动）。
  const must = beatLines(save, PREV).split('\n').find(line => line.includes('本拍必须达成'));
  assert.ok(must);
  for (const word of ['祁远', '归队', '碧奴的女儿']) assert.ok(!must.includes(word), `${word} 不得出现在上一拍必达句：${must}`);
});

test('模块化路径硬门不变：真模型那一稿（缺祁远、碧奴）被 factChecks 退回；本拍 fallbackText 能过', async () => {
  const real = '那武将听完，忽然把刀横放石台。“记住了。鬼巫王面前，我是阁罗。回扣照你说的算，首批兵器依约交到指定地方。”你点头。';
  assert.throws(() => validateStepSceneNarrative(real, action, {}), error => error instanceof ModuleNarrativeGuardError && /步骤固定要点缺失：祁远/.test(error.message));
  assert.doesNotThrow(() => validateStepSceneNarrative(action.fallbackText, action, {}));
});
