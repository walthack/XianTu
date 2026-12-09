// 右栏任务「已完成」里每一拍下面那行，取的是按钮合同里第一句没被作者话过滤挡掉的完成提示（questLog.ts 的 doneEntryOf）。
// 「你已……；最终完成真值由本地引擎落账。」这种句子过滤挡不住（挡的是「事件完成真值」），玩家会看到后半句开发用语。
// 总策划 2026-12-09 21:13 第 3 条：显示时去掉带开发用语的半句（关数据不动——逐句改会红 10 项钉着并步前原样的测试）。
// 整句要重写的 6 拍（「本场结果由战斗合同落账。」4 拍、晋国 2 拍）等定稿，不在这里处理。
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods } from './mainlineWalker.mjs';

const Q = await loadTs('../src/modules/scenarioMods/questLog.ts');
const PA = await loadTs('../src/modules/scenarioMods/playerActionPresentation.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const stages = [...await loadMainlineMods(), ...CONTENT_PACKS.stages];

test('去掉带开发用语的半句：前半句原样留下；整句都是就不显示；不带的一个字不动', () => {
  assert.equal(Q.playerFacingDoneResult('你已确认白纸信笺仍是白纸；最终完成真值由本地引擎落账。'), '你已确认白纸信笺仍是白纸。');
  assert.equal(Q.playerFacingDoneResult('最终完成真值由本地引擎落账。'), '');
  const clean = '你已与孟非卿复盘左武军覆灭的原因：有人故意断了左武军的粮道，又把行军机密泄了出去；矛头隐隐指向金蜜镝，但你判断他多半是被人推出来顶罪的。';
  assert.equal(Q.playerFacingDoneResult(clean), clean);
  assert.equal(Q.playerFacingDoneResult('王哲把话交代完了！'), '王哲把话交代完了！');
});

test('全书会显示在「已完成」栏的完成提示，处理后都不带「完成真值」「本地引擎」；现在有 15 拍靠这一步', () => {
  const shown = stages.flatMap(mod => mod.scenario.events.map(event =>
    (event.playerCompletionContract?.actions || []).map(action => action?.outcomeText?.success).find(text => typeof text === 'string' && text && !PA.playerLineLeaksAuthorNotes(text))))
    .filter(Boolean);
  assert.ok(shown.length >= 50);
  assert.equal(shown.filter(text => /完成真值|本地引擎/.test(text)).length, 15);
  assert.deepEqual(shown.map(Q.playerFacingDoneResult).filter(text => /完成真值|本地引擎/.test(text)), []);
  assert.ok(shown.map(Q.playerFacingDoneResult).every(Boolean), '没有哪一拍因此变成不显示');
});

test('任务日志的已完成栏：存档里已经存着带开发用语的旧条目，读出来也是干净的；没有结果行的条目不动', () => {
  const saved = GAME_NUMBERS.story.quest.enabled;
  GAME_NUMBERS.story.quest.enabled = true;
  try {
    const base = { lineId: 'lcq.main', line: 'main', title: '主线', objective: '目标' };
    const save = { 世界: { 状态: { 剧本模组: { modId: 'lcq.stage_05b', events: [], activeEventIds: [], completedEventIds: [], flags: {} } } },
      系统: { 扩展: { questLog: { stageId: 'lcq.stage_05b', beatKey: '', idleTurns: 0, hintLevel: 0, done: [
        { ...base, key: 'a', result: '你已确认白纸信笺仍是白纸；最终完成真值由本地引擎落账。' },
        { ...base, key: 'b', result: '最终完成真值由本地引擎落账。' },
        { ...base, key: 'c' },
      ] } } } };
    const done = Q.questLogView(save, []).done;
    assert.deepEqual(done.map(entry => [entry.key, entry.result]), [['c', undefined], ['b', undefined], ['a', '你已确认白纸信笺仍是白纸。']]);
    assert.ok(!('result' in done[1]));
  } finally { GAME_NUMBERS.story.quest.enabled = saved; }
});
