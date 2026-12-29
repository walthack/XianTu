import test from 'node:test';
import assert from 'node:assert/strict';
import {
  scenario,
  stages,
  id,
  han,
  ding,
  bounty,
  sponsor,
  end,
  start,
  rt,
  npc,
  tiers,
  phases,
  CONTENT_PACKS,
} from './characterPhasesFixture.mjs';
const R = await scenario('runtime'),
  I = await scenario('strictInitializer');
const { validateScenarioMod } = await scenario('validator');
const { phaseReceiptStatus } = await scenario('ledgerConditions');
CONTENT_PACKS.characterPhases = phases;
const threshold = tiers.trusted[0],
  favor = { path: 'favor.' + id, operator: 'gte', value: threshold };
const actions = (events, key) => events.find((e) => e.id === key).playerCompletionContract.actions;
const current = (s) => R.getCurrentStoryEventActions(s);
const click = (s, a) => R.recordStoryEventStructuredAction(s, a);
const visible = (s, a) => current(s).some((row) => row.actionId === a.id);
const gate = (s, c) => {
  rt(s).activeEventIds = [bounty];
  const [prep] = actions(rt(s).events, bounty);
  prep.visibleWhen = [c];
  return prep;
};
test('悬赏拍：低于信重隐藏，达到可执行、准备落账；默认动作无存档不选，档名不参与大小比较', () => {
  const s = start(threshold - 1),
    prep = gate(s, favor);
  assert.equal(visible(s, prep), false);
  npc(s).好感度 = threshold;
  assert.equal(visible(s, prep), true);
  assert.equal(R.getCurrentContractStep(s), undefined);
  const selection = current(s).find((a) => a.actionId === prep.id);
  assert.equal(click(s, selection).attempted, true);
  assert.deepEqual(rt(s).eventActionStates[bounty].preparations, [prep.grantsPreparation]);
  const other = start(threshold);
  assert.equal(visible(other, gate(other, { ...favor, path: favor.path + '.tier', value: 'trusted' })), false);
});
function choices(events) {
  const [prep, ...attempts] = actions(events, sponsor);
  for (const action of attempts)
    action.outcomeEffects = {
      success: {
        pathReceipts: [
          {
            receiptId: sponsor + '.path.' + action.id,
            choiceId: action.id,
            sourceEventId: sponsor,
            mutexGroupId: sponsor + '.mutex.aid',
            dimension: 'method',
            label: action.label,
            consumeAtEventIds: [bounty],
            windowId: 'han_coup',
          },
        ],
      },
    };
  return { prep, attempts, receipt: attempts[0].outcomeEffects.success.pathReceipts[0] };
}
test('定陶举荐两选一：同事件互斥、重复点击、读档、跨拍读取、过期与兑现、切关保留登记位置', () => {
  const s = start(),
    r = rt(s);
  r.activeEventIds = [sponsor];
  const { prep, attempts, receipt } = choices(r.events);
  assert.ok(
    click(
      s,
      current(s).find((a) => a.actionId === prep.id),
    ).attempted,
  );
  r.worldTurn = (r.worldTurn || 0) + 1;
  const [first, other] = attempts.map((action) => current(s).find((a) => a.actionId === action.id));
  const prior = structuredClone(s);
  const result = click(s, first);
  assert.ok(result.completed, JSON.stringify(result));
  assert.equal(click(s, first).attempted, false);
  assert.equal(click(s, other).attempted, false);
  // 即使回执已经存在而动作进度尚未就绪，仍由路径互斥门拒绝第二个选择。
  rt(prior).pathReceipts = structuredClone(r.pathReceipts);
  assert.equal(click(prior, other).reason, 'path_conflict');
  const loaded = JSON.parse(JSON.stringify(s)),
    ledger = rt(loaded);
  assert.deepEqual(ledger.pathReceipts, r.pathReceipts);
  const gated = gate(loaded, { path: 'pathReceipts.' + receipt.receiptId, operator: 'eq', value: true });
  assert.equal(visible(loaded, gated), true);
  ledger.offscreenResolvedEventIds = [end];
  assert.equal(visible(loaded, gated), false);
  assert.equal(phaseReceiptStatus(ledger, receipt.receiptId), 'expired');
  ledger.completedEventIds = [bounty];
  assert.equal(phaseReceiptStatus(ledger, receipt.receiptId), 'consumed');
  assert.deepEqual(ledger.pathReceipts, r.pathReceipts);
  // 非零位置能检出换关时误用空编年史重新登记的回归。
  r.chronicle = [{ id: 'chronicle.stage.' + han, type: 'stage', stageId: han, sequence: 1 }];
  r.characterPhases.seen['lv_zhi.after'] = r.chronicle.length;
  r.nextStageReadyId = ding;
  const next = I.transitionToNextScenarioStage(s, [...stages.values()]);
  assert.ok(next.ok, next.reason);
  assert.equal(rt(next.saveData).modId, ding);
  assert.deepEqual(rt(next.saveData).characterPhases, r.characterPhases);
  assert.deepEqual(rt(next.saveData).pathReceipts, r.pathReceipts);
});
const check = (mutate) => {
  const mod = structuredClone(stages.get(han));
  mutate?.(actions(mod.scenario.events, bounty), mod.scenario.events);
  return validateScenarioMod(mod).issues.map((i) => i.code);
};
test('长秋宫两步原合同通过；去掉筹码仍须存在从空准备可达的完整路径', () => {
  assert.deepEqual(check(), []);
  for (const index of [0, 1])
    assert.ok(
      check((a) => {
        a[index].visibleWhen = [favor];
      }).includes('relation_path'),
    );
  assert.deepEqual(
    check((a) => a.push({ ...a[1], id: 'aid', visibleWhen: [favor] })),
    [],
  );
  assert.ok(
    check((a) => {
      a[1].visibleWhen = [favor];
      a[0].requiresPreparation = [a[0].grantsPreparation];
      a.push({ ...a[1], id: 'ordinary', visibleWhen: [] });
    }).includes('relation_path'),
  );
  assert.ok(
    check((a, events) => {
      const { receipt } = choices(events);
      a[0].visibleWhen = [{ path: 'pathReceipts.' + receipt.receiptId, operator: 'eq', value: true }];
    }).includes('relation_path'),
  );
});
test('筹码动作及依赖它的后续动作遵守条件和效果白名单', () => {
  for (const path of ['done.' + end, 'knows.player.' + sponsor, 'item.lcq.item.np012', favor.path + '.tier']) {
    assert.ok(
      check((a) => {
        a[0].visibleWhen = [favor];
        a[1].visibleWhen = [{ path, operator: 'eq', value: true }];
      }).includes('relation_visibility'),
    );
  }
  for (const key of [
    'relationships',
    'npcKnowledge',
    'flags',
    'identityGrant',
    'jump',
    'statuses',
    'relationLabel',
    'completeEvent',
  ]) {
    assert.ok(
      check((a) =>
        a.push({ ...a[1], id: 'aid', visibleWhen: [favor], outcomeEffects: { failure: { [key]: [] } } }),
      ).includes('relation_effect'),
      key,
    );
  }
  assert.deepEqual(
    check((a) =>
      a.push({
        ...a[1],
        id: 'aid',
        visibleWhen: [favor],
        outcomeEffects: { success: { playerKnowledge: [], inventoryTransfers: [], memories: [] } },
      }),
    ),
    [],
  );
});
