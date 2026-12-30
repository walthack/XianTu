import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const { characterRefs, entityName, entityRecognitionLabel } = await loadTs('../src/modules/scenarioMods/namedEntities.ts');
test('旧档逐字识别标签独立于现行称呼，界面、诊断、关系与提示词示例显示名保持原值', () => {
  for (const [id, name] of [
    [characterRefs.duanQiang, '段强'], [characterRefs.wangZhe, '王哲'], [characterRefs.yueShuang, '月霜'],
  ]) {
    assert.equal(entityRecognitionLabel('character', id, 'legacySave'), name);
    assert.equal(entityName('character', id), name);
  }
  assert.equal(entityName('character', characterRefs.chengZongyang), '程宗扬');
  assert.equal(entityName('character', characterRefs.ningYu), '凝羽');
  assert.equal(entityName('character', characterRefs.xieYi), '谢艺');
});
