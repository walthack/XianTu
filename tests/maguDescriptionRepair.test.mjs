// 麻古物品说明去掉「被程宗扬用于凝羽」（REPORT-8092-7092e0cc P2）：物品表改了，旧档背包里抄下来的旧句读档时换掉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');

test('物品表：麻古的说明不再点名用在谁身上', () => {
  const entry = json('mod-kit/entity-catalog/items.json').entries.find(e => e.id === 'lcq.item.np006');
  assert.equal(entry.definition.description, '段强留下的催情药');
});

test('读档修补：旧档背包里的旧句换成新句；玩家或剧情改写过的说明不动；幂等', () => {
  const save = json('tests/fixtures/playtest-5e8f/cp03-dragon-corpse.json').saves[0].存档数据;
  const item = save.角色.背包.物品['lcq.item.np006'];
  assert.equal(item.描述, '段强留下的催情药，被程宗扬用于凝羽', '夹具是旧档');
  assert.equal(LR.repairMaguDescription(save), true);
  assert.equal(item.描述, '段强留下的催情药');
  assert.equal(LR.repairMaguDescription(save), false);
  item.描述 = '别的说明';
  assert.equal(LR.repairMaguDescription(save), false);
  assert.equal(item.描述, '别的说明');
});
