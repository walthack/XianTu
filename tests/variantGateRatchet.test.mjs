// 主线拍说法（narrativeVariants）不许读别的国家线的 done.*，读背包信物的要带玩家看得懂的提示句（跨国人物线设计稿 v2 §4.2 第 4、6 条）。
// 总策划 2026-12-09 20:10：检查器的主线变体那一半接着做；口径同人物线那一半——先记现状名单、只拦新增。
// 名单 tests/variant-gate-baseline.json：2026-12-09 记下 11 条（读别的线 10 条，分在 5 个事件上；读信物没写提示句 1 条）。
// 总策划 2026-12-09 21:06 第 5 条：事件激活条件（conditions）读别的国家线 done.* 的一起拦，名单加 3 条（晋 秦桧两拍、秦 虞氏姐妹求庇护）。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods } from './mainlineWalker.mjs';

const G = await loadTs('../src/modules/scenarioMods/lineGateCheck.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const mods = await loadMainlineMods();
const baseline = JSON.parse(readFileSync(new URL('./variant-gate-baseline.json', import.meta.url), 'utf8')).violations;
const key = v => `${v.eventId}｜${v.kind}｜${v.ref}`;
const when = (...paths) => paths.map(path => ({ path, operator: 'eq', value: true }));
const lineOf = stageId => ({ 'stage.a': 'a', 'stage.b': 'b' })[stageId];

test('已入库的关：违规不多于名单，名单里也没有已经改掉的旧条目', () => {
  const stages = [...mods, ...CONTENT_PACKS.stages].map(mod => ({ id: mod.manifest.id, events: mod.scenario.events }));
  assert.ok(stages.length >= 38);
  const now = G.variantGateViolations(stages, LC.lineOfStage).map(key);
  assert.deepEqual(now.filter(item => !baseline.includes(item)), [], '名单之外新增的违规');
  assert.deepEqual(baseline.filter(item => !now.includes(item)), [], '名单里已经改掉的条目，请删掉');
  assert.equal(new Set(baseline).size, baseline.length);
});

test('读别的国家线的 done.* 算违规；本线的拍、不属任何国家线的关里的拍、查不到的拍不算', () => {
  const stages = [
    { id: 'stage.a', events: [{ id: 'a.1' }, { id: 'a.2', narrativeVariants: [{ when: when('done.a.1', 'done.b.1', 'done.free.1', 'done.nowhere') }, { when: when('done.b.1', 'flags.event.b_1.done') }, { when: [] }] }] },
    { id: 'stage.b', events: [{ id: 'b.1' }] },
    { id: 'stage.free', events: [{ id: 'free.1', narrativeVariants: [{ when: when('done.a.1') }] }] },
  ];
  assert.deepEqual(G.variantGateViolations(stages, lineOf).map(key), ['a.2｜otherLineDone｜b.1', 'free.1｜otherLineDone｜a.1']);
});

test('事件激活条件读别的国家线的 done.* 算违规；读本线的拍、读内部状态的不算；和说法那一半分开记', () => {
  const stages = [
    { id: 'stage.a', events: [{ id: 'a.1' }, { id: 'a.2', conditions: when('done.a.1', 'done.b.1', 'flags.event.b_1.done', 'done.nowhere'), narrativeVariants: [{ when: when('done.b.1') }] }] },
    { id: 'stage.b', events: [{ id: 'b.1', conditions: when('done.a.1', 'done.a.1') }] },
  ];
  assert.deepEqual(G.variantGateViolations(stages, lineOf).map(key),
    ['a.2｜activationOtherLineDone｜b.1', 'a.2｜otherLineDone｜b.1', 'b.1｜activationOtherLineDone｜a.1']);
});

test('读背包信物的说法要写 playerVisibleHint：没写、写了空白都算；写了就过；不读信物的说法不要求', () => {
  const stages = [{ id: 'stage.a', events: [{ id: 'a.1', narrativeVariants: [
    { when: when('item.token.held') },
    { when: when('item.blank.held'), playerVisibleHint: '  ' },
    { when: when('item.ok.held'), playerVisibleHint: '身上有某人的信物' },
    { when: when('acq.someone', 'party.someone') },
  ] }] }];
  assert.deepEqual(G.variantGateViolations(stages, lineOf).map(key), ['a.1｜missingHint｜item.token.held', 'a.1｜missingHint｜item.blank.held']);
});

test('关数据校验认得 playerVisibleHint：非空字符串通过，别的类型报错', () => {
  const issuesOf = hint => {
    const mod = structuredClone(mods.find(m => m.scenario.events.some(event => event.narrativeVariants?.length)));
    mod.scenario.events.find(event => event.narrativeVariants?.length).narrativeVariants[0].playerVisibleHint = hint;
    return validateScenarioMod(mod).issues.filter(issue => /playerVisibleHint/.test(issue.path));
  };
  assert.deepEqual(issuesOf('身上有某人的信物'), []);
  assert.equal(issuesOf(3).length, 1);
  assert.equal(issuesOf('').length, 1);
});
