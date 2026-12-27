// 内置线暂时没有名分效果。给正例装入可核验的测试人物线、文本和完成拍，测试结束还原。
import { afterEach } from 'node:test';
import { loadTs } from './loadTs.mjs';
const { QUEST_LINES, LINE_RESOURCES } = await loadTs('../src/modules/scenarioMods/questLines.ts');
const added = new Map();
afterEach(() => {
  for (const [line, textId] of added) {
    QUEST_LINES.splice(QUEST_LINES.indexOf(line), 1);
    delete LINE_RESOURCES.texts[textId];
  }
  added.clear();
});

export function confirmedReceipt(rt, actorId, label) {
  const id = 'r2.fixture.' + added.size;
  const eventId = id + '.event', textId = id + '.label', receiptId = 'line.' + eventId + '.act';
  const line = {
    id, kind: 'character', ownerCharacterIds: [actorId], entry: { eventDone: id + '.prerequisite' },
    beats: [{ id, eventId, completedBy: { eventActionReceipt: { eventId, actionId: 'act' } },
      onComplete: [{ kind: 'relationLabel', actorId, textId }] }],
  };
  added.set(line, textId);
  QUEST_LINES.push(line);
  LINE_RESOURCES.texts[textId] = label;
  (rt.questLineState ||= { version: 1, receipts: {} }).receipts[id] = { receiptId, turn: 1, outcome: 'success' };
  return { label, textId, lineId: id, eventId, receiptId, atTurn: 1 };
}
