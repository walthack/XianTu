// 存档 id 冻结清单（SAVE-CONTRACT.json，规则：只增不删）里太泉核心关的 3 章 5 拍，
// 2026-12-01 随废稿删除（PR #180）后游戏里已经用不到；用户 2026-12-02 15:24 同意从清单里拿掉，理由是「已经用不到了」。
// 这里只管这一关：拿掉的 8 个不在清单、也不在内置关；清单里这一关剩下的 id 内置关里都还有。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const STAGE = 'lyl.taiquan_core_conflict';
const DROPPED_CHAPTERS = ['lyl.chapter.aftermath', 'lyl.chapter.confront_pan_jinlian', 'lyl.chapter.meet_yin_fulan'];
const DROPPED_EVENTS = ['lyl.event.decide_yin_fulan_fate', 'lyl.event.pan_jinlian_ambush', 'lyl.event.plan_counterattack', 'lyl.event.yin_fulan_aid', 'lyl.event.yin_yang_counter'];

test('太泉核心关：已删的 3 章 5 拍不在冻结清单里，剩下的都对得上内置关', () => {
  const contract = json('mod-kit/generated/deepseek-v4-flash/character-canon/SAVE-CONTRACT.json').stages[STAGE];
  const { chapters, events } = json(`src/modules/scenarioMods/builtins/data/${STAGE}.json`).scenario;
  const chapterIds = chapters.map(c => c.id), eventIds = events.map(e => e.id);
  for (const id of DROPPED_CHAPTERS) {
    assert.ok(!contract.chapterIds.includes(id) && !(id in contract.chapterFlagPaths), `${id} 不在清单`);
    assert.ok(!chapterIds.includes(id), `${id} 不在内置关`);
  }
  for (const id of DROPPED_EVENTS) {
    assert.ok(!contract.eventIds.includes(id) && !(id in contract.eventFlagPaths), `${id} 不在清单`);
    assert.ok(!eventIds.includes(id), `${id} 不在内置关`);
  }
  assert.ok(contract.chapterIds.length > 0 && contract.eventIds.length > 0, '这一关在清单里还有冻结项');
  for (const id of contract.chapterIds) assert.ok(chapterIds.includes(id), `清单里的章 ${id} 内置关里还有`);
  for (const id of contract.eventIds) assert.ok(eventIds.includes(id), `清单里的拍 ${id} 内置关里还有`);
  assert.deepEqual(Object.keys(contract.chapterFlagPaths).sort(), [...contract.chapterIds].sort());
  assert.deepEqual(Object.keys(contract.eventFlagPaths).sort(), [...contract.eventIds].sort());
});
