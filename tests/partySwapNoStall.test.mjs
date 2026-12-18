// S-1 不接动作。开关各走一遍真实主线，只读当拍状态，不注入完成记录或改变选择。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { expectedMainline, formalNewSave, loadMainlineMods, rt, step, unsettledRailBeats, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const { FESTIVAL } = await loadTs('../src/modules/scenarioMods/heimohaiFestival.ts');
const START = 'lcq.stage_01';
const joins = new Set(L.playerLedgerRules().partyJoins.map(rule => rule.eventId));

async function walk(enabled, t) {
  S.setPartySwapRulesForTest({ ...S.partySwapRules(), enabled });
  assert.equal(S.partySwapEnabled(), enabled);
  const mods = await loadMainlineMods();
  const expected = expectedMainline(mods, START).visited;
  return withFixedHost(async () => {
    let save = formalNewSave(mods.find(m => m.manifest.id === START));
    const stages = [], lines = new Set(), rail = new Set(), checked = new Set();
    let stall = 0, last = '';
    for (let n = 0; n < 6000; n++) {
      const state = rt(save);
      assert.ok(!state.gameOver, state.modId);
      const profile = CR.getCanonRailProfile(state);
      const assertEntry = eventId => {
        assert.equal(S.swapAllowed(state, { kind: 'entry', eventId }).allowed, true, eventId);
      };
      if (stages.at(-1) !== state.modId) {
        stages.push(state.modId);
        const line = S.lineOfStage(state.modId);
        assert.ok(line, state.modId);
        if (!lines.has(line)) {
          // 独立取运行时 rail 首拍，防止配置漏行导致断言也被跳过。
          const first = profile.orderedEventIds[0];
          assert.equal(S.lineEntryOf(first), line, first);
          assertEntry(first);
          lines.add(line);
        }
      }
      const visible = new Set([R.getScenarioFocusEvent(state)?.id, ...state.activeEventIds,
        ...R.getCurrentStoryEventActions(save).map(a => a.eventId), ...R.getCurrentStoryExplorationActions(save).map(a => a.eventId)]);
      for (const eventId of visible) {
        if (!eventId) continue;
        if (S.isLineEntry(eventId)) assertEntry(eventId);
        if (joins.has(eventId)) {
          assert.ok(S.occupiedCount(state) <= S.partyCapacity(), eventId);
          assert.doesNotThrow(() => S.swapAllowed(state, { kind: 'join', eventId }), eventId);
          checked.add(eventId);
        }
      }
      const pending = unsettledRailBeats(state);
      const done = state.modId === FESTIVAL.finalStageId && pending?.length === 0;
      if (state.nextStageReadyId || done) {
        assert.deepEqual(pending, [], state.modId + ' 存在未结算拍');
        for (const id of profile.orderedEventIds) if (state.completedEventIds.includes(id)) rail.add(id);
      }
      if (done) {
        assert.deepEqual(stages, expected);
        assert.deepEqual(checked, joins, '所有入队拍（含插入拍和同拍多人）须在出现时查过');
        assert.ok(rail.size > 0);
        t.diagnostic(`enabled=${enabled}，${stages.length} 关，${lines.size} 条线，完成 rail ${rail.size} 拍，检查入队 ${checked.size} 拍`);
        return rail;
      }
      const key = [state.modId, state.completedEventIds.length, state.offscreenResolvedEventIds?.length, pending?.length, state.nextStageReadyId].join('/');
      stall = key === last ? stall + 1 : 0;
      assert.ok(stall < 80, '主线停滞 ' + key);
      last = key;
      save = step(save, mods, n).save;
    }
    assert.fail('步数超限，未走到终关');
  });
}

test('满员换人开关各走正式新档至终关，逐关结清且完成的 rail 拍集合一致', async t => {
  t.after(() => S.setPartySwapRulesForTest());
  const before = await walk(false, t);
  const after = await walk(true, t);
  assert.deepEqual(after, before);
});
