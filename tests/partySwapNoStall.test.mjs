// 开关各走一遍真实主线，只读当拍状态，不注入完成记录或改变选择。锁定段表（PR-4）填了以后，沿途每一段都要进得去、出得来。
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
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const START = 'lcq.stage_01';
const NOTE = '眼下情势紧迫，脱身后方可调换同伴';
// 默认主线读得到的锁定段：秦 3 段不在默认主线上；伊阙（清单 14）起点到终点在同一步里做完（进定陶关第一步时 s01_01–s01_04 已一起完成），沿途读不到锁着的时刻。
// 表里的顺序和主线顺序只差一处：太泉首访（清单 20）在主线上排在小瀛洲（清单 10）之后、襄城君府（清单 11）之前。
const DEFAULT_LOCKS = (ids => [...ids.slice(0, 10), 'taiquan_first_visit', ...ids.slice(10).filter(id => id !== 'taiquan_first_visit')])(
  S.partySwapRules().storyLocks.map(lock => lock.id).filter(id => !id.startsWith('qin_') && id !== 'han_yique_dingtao'));
const joins = new Set(L.playerLedgerRules().partyJoins.map(rule => rule.eventId));

// 四遍使用同一份正式关卡输入。每遍独立克隆，避免在长同步推演之间再次并发读取整套文件。
const mainlineMods = await loadMainlineMods();

async function walk(enabled, t, dismissAll = false) {
  S.setPartySwapRulesForTest({ ...S.partySwapRules(), enabled });
  assert.equal(S.partySwapEnabled(), enabled);
  const mods = structuredClone(mainlineMods);
  const expected = expectedMainline(mods, START).visited;
  // 每遍有数千行 NPC 调试输出，测试子进程只汇报每遍进度，保留警告和断言。
  const debug = console.debug;
  console.debug = (...args) => { if (args[0] !== '[NPC Decision Core]') debug(...args); };
  try {
    return await walkRoute(enabled, t, dismissAll, mods, expected);
  } finally {
    console.debug = debug;
  }
}

function walkRoute(enabled, t, dismissAll, mods, expected) {
  return withFixedHost(async () => {
    let save = formalNewSave(mods.find(m => m.manifest.id === START));
    const stages = [], rail = new Set(), checked = new Set(), reasons = new Set();
    let stall = 0, last = '', standbySeen = 0;
    const dismissed = new Set(), recalled = new Set(), locks = [], mapBlocked = new Set();
    let current;
    for (let n = 0; n < 6000; n++) {
      const state = rt(save);
      assert.ok(!state.gameOver, state.modId);
      const profile = CR.getCanonRailProfile(state);
      if (stages.at(-1) !== state.modId) stages.push(state.modId);
      // 每一步都问一遍解散：占名额的可解散，剧情强制的不可；在剧情锁定段里一律答锁定，地图上回不了待命地点。
      const lock = S.storyLockOf(state);
      if (lock?.id !== current) { if (lock) locks.push(lock.id); current = lock?.id; }
      const here = T.currentLocation(save).canonicalLocationId;
      for (const { locationId } of S.partySwapRules().standbyLocations) {
        const note = M.mapTravelRestriction(save, locationId);
        if (lock && enabled && locationId !== here) { assert.equal(note, NOTE, lock.id + ' ' + locationId); mapBlocked.add(lock.id); }
        else assert.notEqual(note, NOTE, locationId);
      }
      assert.deepEqual(S.partyLockOf(save), lock && enabled ? { reason: 'story_locked', lockId: lock.id, text: NOTE } : undefined);
      for (const id of S.occupyingMembers(state)) {
        if (lock) {
          assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: id }), { allowed: false, reason: 'story_locked' }, id);
          if (enabled) assert.deepEqual(S.dismissToStandby(state, id), { ok: false, reason: 'story_locked' }, id);
          reasons.add('story_locked');
          continue;
        }
        assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: id }), { allowed: true, reason: 'dismiss_to_standby' }, id);
        reasons.add('dismiss_to_standby');
        // 见一个解散一个：待命记录要随推进和切关留在存档里，主线不能因此停住。
        if (dismissAll) {
          assert.deepEqual(S.dismissToStandby(state, id), { ok: true, reason: 'dismiss_to_standby' }, id);
          dismissed.add(id);
        }
      }
      if (dismissAll) {
        // 走到谁的待命地点就接回一次（每人每地一次），再解散：接回记录同样要随推进和切关留着，主线不能因此停住。锁定段里接不回。
        const locationId = here;
        if (lock) assert.deepEqual(S.recallOptions(state, { locationId }), []);
        for (const { characterId, replaceable } of S.recallOptions(state, { locationId })) {
          if (recalled.has(characterId + '@' + locationId)) continue;
          recalled.add(characterId + '@' + locationId);
          assert.deepEqual(replaceable, []);
          assert.deepEqual(S.recallFromStandby(state, characterId, { locationId }), { ok: true, reason: 'not_full_direct' }, characterId);
          assert.ok(S.occupyingMembers(state).has(characterId), characterId);
          assert.equal(S.dismissToStandby(state, characterId).ok, true);
        }
        // 锁定段里入队的人要等出锁才解散得了。
        if (!lock) assert.equal(S.occupiedCount(state), 0);
        for (const id of S.partyStandbyMembers(state)) assert.ok(dismissed.has(id), id);
        standbySeen = Math.max(standbySeen, S.partyStandbyMembers(state).size);
      }
      for (const id of S.partyForcedMembers(state)) {
        assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: id }), { allowed: false, reason: lock ? 'story_locked' : 'forced_member' }, id);
        reasons.add(lock ? 'story_locked' : 'forced_member');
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
        assert.deepEqual([...reasons].sort(), ['dismiss_to_standby', 'forced_member', 'story_locked']);
        // 默认主线上读得到的 19 段各进一次、各出一次，走到终关时不在锁里。
        assert.deepEqual(locks, DEFAULT_LOCKS);
        assert.equal(S.storyLockOf(state), undefined);
        if (enabled) assert.deepEqual([...mapBlocked], DEFAULT_LOCKS, '每一段里地图回待命地点都被拦过');
        else assert.equal(mapBlocked.size, 0);
        if (dismissAll) assert.ok(dismissed.size > 0 && standbySeen > 0, '应解散过人，且待命记录在后续步里读得到');
        if (dismissAll) assert.ok(recalled.size > 0, '默认路线应经过待命地点、接回过人');
        console.info(`[partySwapNoStall] enabled=${enabled} dismissAll=${dismissAll} 已走完 ${stages.length} 关`);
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
