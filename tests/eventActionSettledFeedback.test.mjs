// 带判定的事件动作掷骰后，给叙事的「既定反馈」按判定结果取合同里该档的那句（真机 19279332：苍澜水果巷出手部分成功，
// 账记被劫走，请求里的既定反馈却是掷骰前按「成功」取的整段救下，正文照着写成了救下）。
// 档位对应要和 runtime.ts 结算时用的一致：这里逐档拿同一份判定结果交给事件引擎，比结算出的档。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const SF = 'lyl.taiquan_sacred_fruit';
const B1 = 'lyl.event.char_he_yilian_canglan_alley';
const INTERCEPT = 'act.hyl.canglan.intercept', STAND = 'act.hyl.canglan.stand_by';
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const P = await loadTs('../src/utils/judgementPreflight.ts');
const J = await loadTs('../src/utils/judgementEngine.ts');
const X = await loadTs('../src/modules/scenarioMods/explorationJudgement.ts');
const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const contract = json(`src/modules/scenarioMods/builtins/data/${SF}.json`).scenario.events.find(e => e.id === B1).playerCompletionContract.actions.find(a => a.id === INTERCEPT);

async function alleySave() {
  const mods = await loadMainlineMods();
  let s = structuredClone(json('tests/fixtures/checkpoints/current-taiquan-entry.json').saves[0].存档数据);
  await withFixedHost(async () => {
    for (let n = 0; n < 400 && !(rt(s).modId === SF && (rt(s).completedEventIds || []).includes('lyl.event.taiquan_sacred_fruit_09')); n++) s = step(s, mods, n).save;
  });
  return s;
}
const base = await alleySave();
const pick = (save, actionId) => R.getCurrentStoryExplorationActions(save).find(a => a.eventId === B1 && a.actionId === actionId);
function roll(save, outcome) {
  const action = pick(save, INTERCEPT);
  const prepared = P.prepareEventActionJudgement(save, { ...action, judgement: X.explorationContractJudgement(save, action) }, 0);
  return { action, resolution: J.resolvePendingJudgement(save, prepared.proposal.id, { currentTurn: 0, testOutcome: outcome }) };
}

test('选择上的反馈是掷骰前按成功取的；掷骰后按判定结果换成合同里该档的那句，档位和事件引擎结算的一致', () => {
  for (const [judged, tier] of [['perfect', 'success'], ['great_success', 'success'], ['success', 'success'], ['partial', 'partial'], ['failure', 'failure'], ['critical_failure', 'failure']]) {
    const save = structuredClone(base);
    const { action, resolution } = roll(save, judged);
    assert.equal(action.expectedOutcome, 'success');
    assert.equal(action.outcomeText, contract.outcomeText.success);
    const settled = X.eventActionSettledFeedback(save, action, resolution);
    assert.deepEqual(settled, { outcome: tier, outcomeText: contract.outcomeText[tier] }, judged);
    const result = R.recordStoryEventStructuredAction(save, action, { judgementResolution: resolution });
    assert.equal(result.outcome, settled.outcome, `${judged}：和事件引擎结算的档一致`);
    if (tier !== 'success') assert.doesNotMatch(settled.outcomeText, /救命|格开菊姐这一记|杀出乱局/, '没过的反馈里没有救下的情节');
  }
});

test('不是这个动作的判定、没有判定、不带判定的动作：返回 undefined，调用方照旧用选择上的值', () => {
  const save = structuredClone(base);
  const { action, resolution } = roll(save, 'partial');
  assert.equal(X.eventActionSettledFeedback(save, action, undefined), undefined);
  assert.equal(X.eventActionSettledFeedback(save, pick(save, STAND), resolution), undefined, '判定回执是出手的，旁观不认');
  assert.equal(X.eventActionSettledFeedback(save, action, { ...resolution, status: 'pending' }), undefined);
  assert.equal(X.eventActionSettledFeedback(save, action, { ...resolution, authorityReceipt: { ...resolution.authorityReceipt, kind: 'free_action' } }), undefined);
  assert.equal(X.eventActionSettledFeedback(save, { ...action, eventId: 'lyl.event.none' }, { ...resolution, authorityReceipt: { ...resolution.authorityReceipt, eventId: 'lyl.event.none' } }), undefined);
});

test('页面拼「本地事件判定已预结算」时用的是掷骰后的档和反馈', () => {
  const vue = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const line = vue.split('\n').find(l => l.includes('【本地事件判定已预结算】'));
  assert.match(vue, /const settled = eventActionSettledFeedback\(scenarioSaveAtSend, result, contractedJudgementResolution\);/);
  assert.match(line, /JUDGEMENT_OUTCOME_LABELS\[settledOutcome\]/);
  assert.match(line, /既定反馈=\$\{settled\?\.outcomeText \?\? result\.outcomeText\}/);
});
