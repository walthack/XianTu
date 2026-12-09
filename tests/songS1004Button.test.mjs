// 宋国江州前夜关「左武军复盘」加一个主线按钮（总策划 2026-12-09 20:10 代定第 2 条）。
// 之前这一拍没有玩家按钮，孟非卿自己花两回合办完，其间页面上没有任何主线按钮（待修-测试批次-20261209）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const PA = await loadTs('../src/modules/scenarioMods/playerActionPresentation.ts');
const mods = await loadMainlineMods();
const REVIEW = 'lcq.event.s10_04_left_army_review', BEFORE = 'lcq.event.s10_03_ninja_trace';
const entry = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/formal-song-entry.json', import.meta.url), 'utf8')).saves[0].存档数据);
const done = (save, id) => (rt(save).completedEventIds || []).includes(id);

test('左武军复盘：轮到这一拍时有一个主线按钮，点一次就完成', async () => {
  const source = mods.find(mod => mod.manifest.id === 'lcq.stage_10_jiangzhou_shadow_war').scenario.events.find(event => event.id === REVIEW);
  assert.deepEqual(source.playerCompletionContract.actions.map(action => action.label), ['与孟非卿复盘左武军覆灭的原因']);
  // 完成提示照剧情策划复核改（总策划 2026-12-09 21:13 第 2 条）：金蜜镝是被推出来顶罪，不是嫌疑排除；不带开发用语，「已完成」栏会显示这一句。
  assert.match(source.playerCompletionContract.actions[0].outcomeText.success, /断了左武军的粮道.*矛头隐隐指向金蜜镝.*顶罪/);
  assert.equal(PA.playerLineLeaksAuthorNotes(source.playerCompletionContract.actions[0].outcomeText.success), false);
  let save = entry();
  await withFixedHost(async () => {
    let n = 0;
    for (; n < 120 && !done(save, BEFORE); n++) save = step(save, mods, n).save;
    assert.ok(done(save, BEFORE) && !done(save, REVIEW));
    assert.equal(R.getScenarioFocusEvent(rt(save)).id, REVIEW);
    assert.deepEqual(R.getCurrentStoryEventActions(save).filter(action => action.eventId === REVIEW).map(action => action.label), ['行动 · 孟非卿 · 与孟非卿复盘左武军覆灭的原因']);
    save = step(save, mods, n).save;
    assert.ok(done(save, REVIEW), '一手完成');
  });
});

test('存档里这一拍没有按钮合同的旧档：照旧不出按钮、过两回合自己完成，不卡', async () => {
  let save = entry();
  await withFixedHost(async () => {
    let n = 0;
    for (; n < 120 && !done(save, BEFORE); n++) save = step(save, mods, n).save;
    delete rt(save).events.find(event => event.id === REVIEW).playerCompletionContract;
    assert.deepEqual(R.getCurrentStoryEventActions(save).filter(action => action.eventId === REVIEW), []);
    for (let k = 0; k < 4 && !done(save, REVIEW); k++, n++) save = step(save, mods, n).save;
    assert.ok(done(save, REVIEW));
  });
});
