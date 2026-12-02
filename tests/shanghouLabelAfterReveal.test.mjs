// 殇侯身份揭开以后，按钮／拍名里的「殇侯」不再被遮成面板名「朱老头」（总策划 2026-12-02 代定第 3 条）。
// 用户 2026-12-02 21:19 选甲，裁定 #249。揭开之前照旧遮名；人物面板名仍是「朱老头」（裁定 #199）；旧档读档后照样显示「殇侯」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { rt } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const { applyLoadRepairs } = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { projectNamingText } = await loadTs('../src/modules/scenarioMods/ledger/naming.ts');
const { createMinimalSaveDataV3 } = await loadTs('../src/utils/dataRepair.ts');
const { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave } = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');

const SHANG = 'liuchao.character.shang_zhen_yu';
const opened = async id => {
  const mod = JSON.parse(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`, import.meta.url), 'utf8'));
  return R.advanceScenarioRuntime(applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(mod))).saveData;
};
const story = save => R.getCurrentStoryEventActions(save).filter(a => !a.actionId.startsWith('travel:'));
const ofEvent = (save, eventId) => story(save).filter(a => a.eventId === eventId);
function act(save, selection) {
  const travel = R.getCurrentStoryEventActions(save).find(a => a.actionId.startsWith('travel:'));
  if (travel) R.recordStoryEventStructuredAction(save, travel);
  const fresh = R.getCurrentStoryEventActions(save).find(a => a.eventId === selection.eventId && a.actionId === selection.actionId);
  rt(save).worldTurn++;
  assert.equal(R.recordStoryEventStructuredAction(save, fresh).attempted, true);
  return R.advanceScenarioRuntime(save).saveData;
}
// 按出现顺序点第一个非致命按钮，直到目标拍可点。
async function walkTo(stage, eventId) {
  let save = await opened(stage);
  for (let guard = 0; guard < 80; guard++) {
    if (ofEvent(save, eventId).length) return save;
    const travel = R.getCurrentStoryEventActions(save).find(a => a.actionId.startsWith('travel:'));
    const pick = story(save).find(a => !/本局结束/.test(a.label));
    if (!pick && travel) { R.recordStoryEventStructuredAction(save, travel); save = R.advanceScenarioRuntime(save).saveData; continue; }
    assert.ok(pick, `走不到 ${eventId}`);
    save = act(save, pick);
  }
  assert.fail(`走不到 ${eventId}`);
}
const shangName = save => rt(save).canon.characters.find(c => c.id === SHANG)?.name;

test('stage_06：s06_05 揭开前按钮遮名；完成后 s06_06 按钮与拍名显示「殇侯」，人物面板名仍是「朱老头」', async () => {
  const before = await walkTo('lcq.stage_06', 'lcq.event.s06_05');
  const pre = ofEvent(before, 'lcq.event.s06_05');
  assert.ok(pre.length);
  for (const a of pre) assert.ok(!a.label.includes('殇侯') && !a.playerLine.includes('殇侯'), `揭开前不得亮出殇侯：${a.label}`);
  const after = await walkTo('lcq.stage_06', 'lcq.event.s06_06');
  assert.ok(rt(after).completedEventIds.includes('lcq.event.s06_05'));
  const [cure] = ofEvent(after, 'lcq.event.s06_06');
  assert.match(cure.label, /请殇侯处置冰蛊/);
  assert.ok(!cure.label.includes('朱老头'));
  assert.equal(projectNamingText('殇侯解除程宗扬冰蛊', rt(after)), '殇侯解除程宗扬冰蛊', '拍名不再遮');
  assert.equal(shangName(after), '朱老头', '裁定 #199：人物面板名不随揭示改名');
});

test('stage_05b：shanghou_revealed 揭开前遮名；揭开后解蛊白纸信、授艺两拍按钮显示「殇侯」', async () => {
  const at = await walkTo('lcq.stage_05b', 'lcq.event.shanghou_revealed');
  for (const a of ofEvent(at, 'lcq.event.shanghou_revealed')) assert.ok(!a.label.includes('殇侯'), `揭开前不得亮出殇侯：${a.label}`);
  // 用户 2026-12-02 21:19：揭开那一拍的收尾按钮改字，遮名后不再读成「确认朱老头就是朱老头…」
  const reveal = JSON.parse(await readFile(new URL('../src/modules/scenarioMods/builtins/data/lcq.stage_05b.json', import.meta.url), 'utf8'))
    .scenario.events.find(e => e.id === 'lcq.event.shanghou_revealed').playerCompletionContract.actions.find(x => x.id === 'confirm_zhu_is_shanghou');
  assert.equal(reveal.label, '确认朱老头的真实身份并听天命之说');
  assert.equal(reveal.actionText, '我确认朱老头的真实身份并听天命之说。');
  assert.equal(projectNamingText(reveal.label, rt(at)), reveal.label, '遮名前后一个样');
  assert.doesNotMatch(projectNamingText(reveal.actionText, rt(at)), /朱老头就是朱老头/);
  const letter = await walkTo('lcq.stage_05b', 'lcq.event.s05b_shanghou_reads_letter');
  const labels = ofEvent(letter, 'lcq.event.s05b_shanghou_reads_letter').map(a => a.label);
  assert.ok(labels.some(l => l.includes('把白纸信交给殇侯')), labels.join(' / '));
  assert.ok(labels.every(l => !l.includes('朱老头')), labels.join(' / '));
  const cure = await walkTo('lcq.stage_05b', 'lcq.event.shanghou_cures_ice_gu');
  assert.ok(ofEvent(cure, 'lcq.event.shanghou_cures_ice_gu').some(a => a.label.includes('听殇侯授艺')));
});

test('旧档：过了揭开那一拍的存档读档（序列化＋读档修补）后按钮仍显示「殇侯」', async () => {
  const save = JSON.parse(JSON.stringify(await walkTo('lcq.stage_06', 'lcq.event.s06_06')));
  applyLoadRepairs(save);
  const [cure] = ofEvent(R.advanceScenarioRuntime(save).saveData, 'lcq.event.s06_06');
  assert.match(cure.label, /请殇侯处置冰蛊/);
});

test('负例：章节未到揭开（第120章以前）时文字里的「殇侯」照旧遮成「朱老头」；揭开后「朱八八」仍按面板名显示', async () => {
  const save = await walkTo('lcq.stage_06', 'lcq.event.s06_05');
  assert.equal(projectNamingText('请殇侯处置冰蛊', rt(save)), '请朱老头处置冰蛊');
  const after = await walkTo('lcq.stage_06', 'lcq.event.s06_06');
  assert.equal(projectNamingText('朱八八', rt(after)), '朱老头');
});
