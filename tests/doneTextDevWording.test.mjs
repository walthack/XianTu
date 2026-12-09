// 右栏任务「已完成」里每一拍下面那行，取的是按钮合同里第一句没被作者话过滤挡掉的完成提示（questLog.ts 的 doneEntryOf）。
// 「你已……；最终完成真值由本地引擎落账。」这种句子过滤挡不住（挡的是「事件完成真值」），玩家会看到后半句开发用语。
// 总策划 2026-12-09 21:13 第 3 条：显示时去掉带开发用语的半句（关数据不动——逐句改会红 10 项钉着并步前原样的测试）。
// 总策划 2026-12-09 22:05 第 1 条：其余 6 拍也只在显示处处理，不新写句子——「本场结果由战斗合同落账。」4 拍和晋国星月开库整句不显示；
// 晋国八骏得讯只去掉「这项安排已经落账」半句。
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
  assert.equal(Q.playerFacingDoneResult('本场结果由战斗合同落账。'), '');
  assert.equal(Q.playerFacingDoneResult('星月湖组织支持已经落账。谢艺名下遗留事务按遗产路径处理。'), '');
  assert.equal(Q.playerFacingDoneResult('孟非卿受死讯，安排葬事，并令查生药铺。只听完不算完成；这项安排已经落账。'), '孟非卿受死讯，安排葬事，并令查生药铺。');
  // 总策划 2026-12-09 22:42 第 2 条：「只听完不算完成」也去掉；不带别的开发用语时同样去掉
  assert.equal(Q.playerFacingDoneResult('孟非卿受死讯。只听完不算完成。'), '孟非卿受死讯。');
  // 总策划 2026-12-09 22:57 第 1 条：萧遥逸上门那句的后半句是写给作者看的，去掉
  assert.equal(Q.playerFacingDoneResult('萧遥逸登门玉鸡巷，接过谢艺的骨灰，失声痛哭。这是他的首次登场，左武旧案还没开口。'), '萧遥逸登门玉鸡巷，接过谢艺的骨灰，失声痛哭。');
});

test('全书会显示在「已完成」栏的完成提示，处理后都不带「完成真值」「本地引擎」「落账」；现在有 21 拍靠这一步，其中 5 拍整句不显示', () => {
  const shown = stages.flatMap(mod => mod.scenario.events.map(event =>
    (event.playerCompletionContract?.actions || []).map(action => action?.outcomeText?.success).find(text => typeof text === 'string' && text && !PA.playerLineLeaksAuthorNotes(text))))
    .filter(Boolean);
  const dev = /完成真值|本地引擎|落账/;
  assert.ok(shown.length >= 50);
  assert.equal(shown.filter(text => dev.test(text)).length, 21);
  assert.deepEqual(shown.map(Q.playerFacingDoneResult).filter(text => dev.test(text)), []);
  const hidden = shown.filter(text => !Q.playerFacingDoneResult(text));
  assert.deepEqual([...new Set(hidden)].sort(), ['星月湖组织支持已经落账。谢艺名下遗留事务按遗产路径处理。', '本场结果由战斗合同落账。'].sort());
  assert.equal(hidden.length, 5);
  assert.deepEqual(shown.map(Q.playerFacingDoneResult).filter(text => /首次登场/.test(text)), []);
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
