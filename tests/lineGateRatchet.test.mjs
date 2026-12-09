// 人物线／支线门槛只许用玩家看得见的条件（跨国人物线设计稿 v2 §4.2 第 6 条）。总策划 2026-12-09 15:46：先记现状名单、只拦新增。
// 名单 tests/line-gate-baseline.json：2026-12-09 记下 23 条，全是「读了别的线的事件」（凝羽 12、乐明珠两条线 8、白湖 3）。
// 改掉一条就从名单里删一条（名单里多出已经不存在的条目也算红，免得名单只增不减）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const G = await loadTs('../src/modules/scenarioMods/lineGateCheck.ts');
const baseline = JSON.parse(readFileSync(new URL('./line-gate-baseline.json', import.meta.url), 'utf8')).violations;
const key = v => `${v.lineId}｜${v.where}｜${v.kind}｜${v.ref}`;
const beat = (id, extra = {}) => ({ id, mode: 'standalone', hostEventId: null, eventId: `${id}.event`, objective: '占位', onComplete: [], completedBy: { eventActionReceipt: { eventId: `${id}.event`, actionId: 'act' } }, ...extra });
const line = (entry, beats) => Q.parseQuestLines({ version: 1, lines: [{ id: 'test.line', kind: 'character', name: '占位', entryHint: '占位', ownerCharacterIds: ['test.actor'], entry, beats }] }).lines;

test('已入库的线：违规不多于名单（新增的要先改写成看得见的条件），名单里也没有已经改掉的旧条目', () => {
  const now = G.lineGateViolations(Q.QUEST_LINES).map(key);
  assert.deepEqual(now.filter(item => !baseline.includes(item)), [], '名单之外新增的违规');
  assert.deepEqual(baseline.filter(item => !now.includes(item)), [], '名单里已经改掉的条目，请删掉');
  assert.equal(new Set(baseline).size, baseline.length);
});

test('三种违规各认得出：别的线的事件、玩家知识账、不是本线写下的状态；套在 all／any／not 里也认', () => {
  const lines = line({ any: [{ eventDone: 'other.event' }, { not: { knownFact: 'secret.fact' } }] }, [
    beat('test.b1', { requires: { all: [{ eventActive: 'other.active' }, { preparationDone: { eventId: 'other.prep', step: 'x' } }, { flag: { id: 'foreign.flag', value: true } }, { stateScoreAtLeast: { terms: [{ stateId: 'foreign.score', scores: { a: 1 } }], value: 1 } }] } }),
  ]);
  assert.deepEqual(G.lineGateViolations(lines).map(key), [
    'test.line｜entry｜otherEvent｜other.event', 'test.line｜entry｜hiddenFact｜secret.fact',
    'test.line｜test.b1｜otherEvent｜other.active', 'test.line｜test.b1｜otherEvent｜other.prep',
    'test.line｜test.b1｜foreignFlag｜foreign.flag', 'test.line｜test.b1｜foreignFlag｜foreign.score',
  ]);
});

test('不算违规的：本线自己拍的事件、本线 setState 写下的状态、看得见的条件、关窗条件', () => {
  const lines = line({ presentActor: 'test.actor' }, [
    beat('test.b1', { onComplete: [{ kind: 'setState', stateId: 'own.state', value: 'yes' }] }),
    beat('test.b2', {
      requires: { all: [{ eventDone: 'test.b1.event' }, { beatDone: 'test.b1' }, { flag: { id: 'own.state', value: 'yes' } }, { stateScoreAtLeast: { terms: [{ stateId: 'own.state', scores: { yes: 1 } }], value: 1 } },
        { partyMember: 'test.actor' }, { acquaintedAtLeast: { actorId: 'test.actor', kind: 'encountered' } }, { affinityTierAtLeast: { actorId: 'test.actor', tier: 'trusted' } }, { affinityAtLeast: { actorId: 'test.actor', value: 50 } },
        { itemHeld: 'test.item' }, { hasIdentity: 'test.identity' }, { atLocation: 'test.place' }, { canonChapterAtLeast: 3 }] },
      closeWhen: { eventDone: 'other.event' },
    }),
  ]);
  assert.deepEqual(G.lineGateViolations(lines), []);
});
