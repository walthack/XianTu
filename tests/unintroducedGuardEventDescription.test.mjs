import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { loadTs } from './loadTs.mjs';

// 2026-12-08 真机（8092 edcb68bb）：太泉出阵后「下首阳山，去舞都」一拍事件记完成、人到舞都，正文却是空的。
// 事件说明里点了哈迷蚩的名，关联人物里没有他；模型照说明写了他，「未登场人物」过滤把带对白的整段删掉。
const stage = JSON.parse(fs.readFileSync(new URL('../src/modules/scenarioMods/builtins/data/lyl.taiquan_afterfall.json', import.meta.url), 'utf8'));
const EVENT = 'lyl.event.han_shouyang_gaoyanei';
const TEXT = '你带着小紫和朱老头翻下首阳山。山脚的山棚里，冯源迎上来，哈迷蚩和青面兽站在一旁，高智商瘦了一大圈。“程头儿，这里是汉国首阳山。”冯源说。你讨了马匹，赶往舞都。';
const INTRODUCED = ['小紫', '朱老头', '冯源', '青面兽', '高智商'];

test('事件说明里点了名的人，正文写到他不会被当成未登场删掉', async () => {
  const { stripNarrativeUnintroducedCharacters } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
  const events = stage.scenario.events;
  assert.match(events.find(event => event.id === EVENT).description, /哈迷蚩/, '前提：这一拍的说明里有哈迷蚩');
  const done = stripNarrativeUnintroducedCharacters(TEXT, INTRODUCED, '', { events, activeEventIds: [], completedEventIds: [EVENT] });
  assert.equal(done.text, TEXT);
  assert.deepEqual(done.conflicts, []);
  const active = stripNarrativeUnintroducedCharacters(TEXT, INTRODUCED, '', { events, activeEventIds: [EVENT], completedEventIds: [] });
  assert.equal(active.text, TEXT);
});

test('事件没活跃也没完成时，说明里的人照旧算未登场', async () => {
  const { stripNarrativeUnintroducedCharacters } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
  const events = stage.scenario.events;
  const out = stripNarrativeUnintroducedCharacters(TEXT, INTRODUCED, '', { events, activeEventIds: [], completedEventIds: [] });
  assert.equal(out.text, '');
  assert.match(out.conflicts.join(''), /哈迷蚩/);
  assert.ok(stripNarrativeUnintroducedCharacters(TEXT, INTRODUCED).conflicts.length, '不传关卡状态时行为不变');
});

// 2026-12-09 用户批准改冻结文件一处：这道过滤把正文整篇删空时，回合用过滤前的正文（空正文不进叙事记录，事件却照常结算）。
test('回合落账：未登场过滤删空整篇时退回过滤前正文，没删空时照用过滤后的', () => {
  const ai = fs.readFileSync(new URL('../src/utils/AIBidirectionalSystem.ts', import.meta.url), 'utf8');
  const at = ai.indexOf('const guardText = stripNarrativeUnintroducedCharacters(textContent,');
  const block = ai.slice(at, ai.indexOf('midTermContent = guardMemory.text;', at));
  assert.match(block, /const emptiedByGuard = Boolean\(textContent\.trim\(\)\) && !guardText\.text\.trim\(\);/);
  assert.match(block, /if \(!emptiedByGuard\) textContent = guardText\.text;/);
  assert.equal((block.match(/textContent = guardText\.text/g) || []).length, 1, '没有第二处无条件覆盖');
});
