// 右栏任务「已完成」里每一拍下面那行，取的是按钮合同里第一句没被作者话过滤挡掉的完成提示（questLog.ts 的 doneEntryOf）。
// 「你已……；最终完成真值由本地引擎落账。」这种句子过滤挡不住（挡的是「事件完成真值」），玩家会看到后半句开发用语。
// 总策划 2026-12-09 21:13 第 3 条：查出来再改。15 拍删掉后半句；整句要重写的 6 拍（战斗 4 拍、晋国 2 拍）等定稿，不在这里拦。
import assert from 'node:assert/strict';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods } from './mainlineWalker.mjs';

const PA = await loadTs('../src/modules/scenarioMods/playerActionPresentation.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const stages = [...await loadMainlineMods(), ...CONTENT_PACKS.stages];

test('会显示在「已完成」栏的完成提示不带「完成真值」「本地引擎」', () => {
  const shown = stages.flatMap(mod => mod.scenario.events.map(event => [event.id,
    (event.playerCompletionContract?.actions || []).map(action => action?.outcomeText?.success).find(text => typeof text === 'string' && text && !PA.playerLineLeaksAuthorNotes(text))]))
    .filter(([, text]) => text);
  assert.ok(shown.length >= 100);
  assert.deepEqual(shown.filter(([, text]) => /完成真值|本地引擎/.test(text)), []);
  assert.equal(Object.fromEntries(shown)['lcq.event.blank_letter_and_dagu'], '你已确认白纸信笺仍是白纸。');
});
