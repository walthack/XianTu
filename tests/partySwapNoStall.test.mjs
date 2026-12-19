// 判定层不接动作。开关各走一遍真实主线，只读当拍状态，不注入完成记录或改变选择。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { expectedMainline, formalNewSave, loadMainlineMods, rt, step, unsettledRailBeats, withFixedHost } from './mainlineWalker.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const { FESTIVAL } = await loadTs('../src/modules/scenarioMods/heimohaiFestival.ts');
const START = 'lcq.stage_01';
const joins = new Set(L.playerLedgerRules().partyJoins.map(rule => rule.eventId));

async function walk(enabled, t, dismissAll = false) {
  S.setPartySwapRulesForTest({ ...S.partySwapRules(), enabled });
  assert.equal(S.partySwapEnabled(), enabled);
  const mods = await loadMainlineMods();
  const expected = expectedMainline(mods, START).visited;
  return withFixedHost(async () => {
    let save = formalNewSave(mods.find(m => m.manifest.id === START));
    const stages = [], rail = new Set(), checked = new Set(), reasons = new Set();
    let stall = 0, last = '', standbySeen = 0;
    const dismissed = new Set(), recalled = new Set();
    for (let n = 0; n < 6000; n++) {
      const state = rt(save);
      assert.ok(!state.gameOver, state.modId);
      const profile = CR.getCanonRailProfile(state);
      if (stages.at(-1) !== state.modId) stages.push(state.modId);
      // 每一步都问一遍解散：占名额的可解散，剧情强制的不可；锁定段表为空，不应读出锁定。
      assert.equal(S.storyLockOf(state), undefined);
      for (const id of S.occupyingMembers(state)) {
        assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: id }), { allowed: true, reason: 'dismiss_to_standby' }, id);
        reasons.add('dismiss_to_standby');
        // 见一个解散一个：待命记录要随推进和切关留在存档里，主线不能因此停住。
        if (dismissAll) {
          assert.deepEqual(S.dismissToStandby(state, id), { ok: true, reason: 'dismiss_to_standby' }, id);
          dismissed.add(id);
        }
      }
      if (dismissAll) {
        // 走到谁的待命地点就接回一次（每人每地一次），再解散：接回记录同样要随推进和切关留着，主线不能因此停住。
        const locationId = T.currentLocation(save).canonicalLocationId;
        for (const { characterId, replaceable } of S.recallOptions(state, { locationId })) {
          if (recalled.has(characterId + '@' + locationId)) continue;
          recalled.add(characterId + '@' + locationId);
          assert.deepEqual(replaceable, []);
          assert.deepEqual(S.recallFromStandby(state, characterId, { locationId }), { ok: true, reason: 'not_full_direct' }, characterId);
          assert.ok(S.occupyingMembers(state).has(characterId), characterId);
          assert.equal(S.dismissToStandby(state, characterId).ok, true);
        }
        assert.equal(S.occupiedCount(state), 0);
        for (const id of S.partyStandbyMembers(state)) assert.ok(dismissed.has(id), id);
        standbySeen = Math.max(standbySeen, S.partyStandbyMembers(state).size);
      }
      for (const id of S.partyForcedMembers(state)) {
        assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: id }), { allowed: false, reason: 'forced_member' }, id);
        reasons.add('forced_member');
      }
      const visible = new Set([R.getScenarioFocusEvent(state)?.id, ...state.activeEventIds,
        ...R.getCurrentStoryEventActions(save).map(a => a.eventId), ...R.getCurrentStoryExplorationActions(save).map(a => a.eventId)]);
      for (const eventId of visible) {
        if (!eventId) continue;
        if (joins.has(eventId)) {
          assert.ok(S.occupiedCount(state) <= S.partyCapacity(), eventId);
          const full = S.isPartyFull(state);
          assert.deepEqual(S.swapAllowed(state, { kind: 'join' }), full ? { allowed: true, reason: 'swap_at_join' } : { allowed: false, reason: 'not_full' }, eventId);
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
        assert.deepEqual([...reasons].sort(), ['dismiss_to_standby', 'forced_member']);
        if (dismissAll) assert.ok(dismissed.size > 0 && standbySeen > 0, '应解散过人，且待命记录在后续步里读得到');
        if (dismissAll) assert.ok(recalled.size > 0, '默认路线应经过待命地点、接回过人');
        t.diagnostic(`enabled=${enabled}，解散 ${dismissed.size} 人（同时待命最多 ${standbySeen} 人），接回 ${[...recalled].join('、') || '无'}，${stages.length} 关，完成 rail ${rail.size} 拍，检查入队 ${checked.size} 拍`);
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

test('开关打开、同伴一入队就解散：正式新档照样走到终关，完成的 rail 拍集合不变', async t => {
  t.after(() => S.setPartySwapRulesForTest());
  assert.deepEqual(await walk(true, t, true), await walk(true, t));
});
