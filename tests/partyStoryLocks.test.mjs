// 新队伍换人规则 PR-4：剧情锁定段表（正式数据）、锁定段里不能切地图回待命地点、战斗状态读取。总开关关闭时都不生效。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const M = await loadTs('../src/modules/scenarioMods/travel/mapTravel.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const X = await loadTs('../src/modules/sceneModule/host/ext.ts');
const rules = S.partySwapRules();
const NOTE = '眼下情势紧迫，脱身后方可调换同伴';
const NING = 'liuchao.character.ning_yu';
const JIANKANG = 'liuchao.location.jiankang', JIANGZHOU = 'liuchao.location.jiangzhou', HUAMIAO = 'lcq.location.huamiao_village';
const LINAN = 'liuchao.location.linan', LUOYANG = 'liuchao.location.luoyang';
const JOIN = 'lcq.event.s02_06', EAGLE = 'lcq.event.s08_01_eagle_valley', BEIFU = 'lcq.event.s08_03_beifu_rescue';
const runtime = (...ids) => ({
  modId: 'lcq.stage_01', pathReceipts: {},
  chronicle: ids.map((id, sequence) => ({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence })),
});
const saveAt = (locationId, ...done) => ({ 角色: { 位置: { locationId } }, 世界: { 状态: { 剧本模组: runtime(...done) } } });
const enable = (t, enabled = true) => { t.after(() => S.setPartySwapRulesForTest()); S.setPartySwapRulesForTest({ ...rules, enabled }); };
const inScene = save => { X.writeExt(save, { ...X.emptyExt(), active: { contractId: 'c', eventId: 'e', actionId: 'a' } }); return save; };

async function allEvents() {
  const dir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url), events = new Map();
  const files = (await readdir(dir)).filter(f => f.endsWith('.json')).map(f => new URL(f, dir));
  files.push(new URL('../src/modules/contentPacks/packs/qin/stage-qin-xianyang.json', import.meta.url));
  const offscreen = new Set();
  for (const file of files) for (const event of JSON.parse(await readFile(file, 'utf8')).scenario.events) {
    if (!events.has(event.id)) events.set(event.id, event);
    for (const id of event.offscreenResolution?.resolvedEventIds ?? []) offscreen.add(id);
  }
  return { events, offscreen };
}

test('正式锁定段表：22 段 23 条，校验通过；终点在主线顺序上排在起点之后，且至少有一个不会被场外结算', async () => {
  assert.deepEqual(S.validatePartySwapRules(rules), []);
  assert.equal(rules.enabled, true);
  assert.equal(rules.storyLocks.length, 23);
  // note 里的清单段号：25 段里缺 12、21、25（仓库还没有对应事件），16 拆成 16a、16b。
  assert.deepEqual(rules.storyLocks.map(lock => /^清单 (\d+[ab]?)：/.exec(lock.note)?.[1]),
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '13', '14', '15', '16a', '16b', '17', '18', '19', '20', '22', '23', '24']);
  // 逐行钉住：段 id、起点、终点（前缀 lcq:／lyl:／lyg:／liuchao: 即 <前缀>.event.）。改表要连这里一起改。
  const short = id => id.replace(/^(\w+)\.event\./, '$1:');
  assert.deepEqual(rules.storyLocks.map(lock => [lock.id, short(lock.startEventId), ...lock.endEventIds.map(short)]), [
    ['wuyuan_slave', 'lcq:s02_04', 'lcq:s02_06'],
    ['baiyi_underground_trap', 'lcq:s04b_lingfei_baiyi_crisis_10', 'lcq:s04b_lingfei_baiyi_crisis_13'],
    ['guiwangdong_infiltration', 'lcq:enter_dong_with_migu', 'lcq:s05b_08b_altar_corpse_fight_and_danchen'],
    ['nanhuang_final_battle', 'lcq:s05b_10_slave_revolt_and_phoenix_change', 'lcq:xiaozi_kills_mother'],
    ['jin_eagle_valley_siege', 'lcq:s08_01_eagle_valley', 'lcq:s08_03_beifu_rescue'],
    ['jin_sudaji_chase', 'lcq:s08_04_sudaji_enters', 'lcq:s08_06_pursuit_repelled'],
    ['jin_river_ambush', 'lcq:s09_03_xiaozi_wounded', 'lcq:s09_05_drain_escape'],
    ['song_lieshan_to_sanchuankou', 'lcq:s11_03_protect_yueshuang', 'lcq:s11_10_sanchuankou_defeat', 'lcq:s12_01_grain_route_blocked'],
    ['song_rescue_xiao', 'lcq:s12_09_ge_huaimin_killed', 'lcq:s12_10_rescue_xiao'],
    ['song_xiaoyingzhou_trap', 'lyl:xiaoyingzhou_blacksea_trap_07_beat', 'lyl:xiaoyingzhou_blacksea_trap_10_beat'],
    ['han_xiangcheng_mansion', 'lyl:han_court_grain_blame', 'lyl:taiquan_afterfall_10_beat'],
    ['han_palace_coup_night', 'lyl:emperor_death_spreads', 'lyl:han_palace_endgame_10_beat'],
    ['han_yique_dingtao', 'lyg:s01_02', 'lyg:s01_04', 'lyg:s02_01'],
    ['han_wudi_secret_realm', 'lyg:s02_08', 'lyg:mijing_superuser_roster'],
    ['tang_weishui_ambush', 'lyg:buddhist_conspiracy_01_beat', 'lyg:buddhist_conspiracy_02_beat'],
    ['tang_yanjiaoran_carry', 'lyg:buddhist_conspiracy_04_beat', 'lyg:buddhist_conspiracy_05_beat'],
    ['tang_ganlu_incident', 'lyg:buddhist_conspiracy_11_beat', 'lyg:ganlu_aftershock_02_beat'],
    ['tang_penglai_to_regicide', 'lyg:ganlu_aftershock_04_beat', 'lyg:ganlu_aftershock_07_beat'],
    ['tang_futu_tower', 'lyg:shituolin_endgame_09_beat', 'lyg:shituolin_endgame_13_beat'],
    ['taiquan_first_visit', 'lyl:taiquan_sacred_fruit_10', 'lyl:taiquan_portal_exit', 'lyl:han_shouyang_gaoyanei'],
    ['qin_new_year_sealed_palace', 'liuchao:qin_new_year_banquet', 'liuchao:qin_succession_fight'],
    ['qin_purge_hunted', 'liuchao:qin_succession_fight', 'liuchao:qin_purge_hunted'],
    ['qin_xiaoling_villa', 'liuchao:qin_heimohai_message', 'liuchao:qin_xiaoling_villa'],
  ]);
  const { events, offscreen } = await allEvents();
  const order = new Map();
  for (const profile of CR.CANON_RAIL_PROFILES) profile.orderedEventIds.forEach((id, index) => { if (!order.has(id)) order.set(id, [profile.modId, index]); });
  const fallbacks = [];
  for (const lock of rules.storyLocks) {
    for (const id of [lock.startEventId, ...lock.endEventIds]) {
      const event = events.get(id);
      assert.ok(event, id);
      // 带时间线的拍和会被跳过（skipWhen）的拍不一定落完成账，不拿来当起止。
      assert.equal(event.timeline, undefined, id);
      assert.equal(event.skipWhen, undefined, id);
      assert.ok(order.has(id), '须在主线顺序上 ' + id);
    }
    const [startRail, startIndex] = order.get(lock.startEventId);
    for (const id of lock.endEventIds) {
      const [rail, index] = order.get(id);
      if (rail === startRail) assert.ok(index > startIndex, lock.id);
    }
    // 玩家拖着不做时会被场外结算的拍不落完成账：终点里至少要有一个不会被场外结算的拍，否则锁解不开。
    assert.ok(lock.endEventIds.some(id => !offscreen.has(id)), '终点都可能被场外结算 ' + lock.id);
    if (lock.endEventIds.some(id => offscreen.has(id))) fallbacks.push(lock.id);
  }
  assert.deepEqual(fallbacks, ['song_lieshan_to_sanchuankou', 'han_yique_dingtao']);
  // 同一关里相邻两段不重叠：前一段的终点不晚于后一段的起点。
  const spans = rules.storyLocks.map(lock => ({ id: lock.id, start: order.get(lock.startEventId), end: order.get(lock.endEventIds[0]) }));
  for (const a of spans) for (const b of spans) {
    if (a !== b && a.start[0] === b.start[0] && a.end[0] === a.start[0] && a.start[1] < b.start[1]) assert.ok(a.end[1] <= b.start[1], a.id + ' 与 ' + b.id + ' 重叠');
  }
});

test('锁定段校验：终点只有可选拍、终点排在起点之前都报错', () => {
  const lock = { id: 'lock.a', startEventId: 'lyg.event.shituolin_endgame_09_beat', endEventIds: ['lyg.event.shituolin_endgame_13_beat'] };
  const check = locks => S.validatePartySwapRules({ ...rules, storyLocks: locks }).join('；');
  assert.equal(check([lock]), '');
  assert.match(check([{ ...lock, endEventIds: ['lyg.event.claim_slew_demon'] }]), /终点没有主线顺序上的拍 lock\.a/);
  assert.match(check([{ ...lock, endEventIds: ['liuchao.event.qin_yu_sisters_act2'] }]), /终点没有主线顺序上的拍 lock\.a/);
  assert.equal(check([{ ...lock, endEventIds: ['lyg.event.claim_slew_demon', 'lyg.event.shituolin_endgame_13_beat'] }]), '', '可选拍可以和必经拍并列');
  assert.match(check([{ ...lock, startEventId: 'lyg.event.shituolin_endgame_13_beat', endEventIds: ['lyg.event.shituolin_endgame_09_beat'] }]), /终点都排在起点之前 lock\.a/);
});

test('锁定段里切地图回待命地点被拦，提示用规则表原句；别的地点、出锁后、总开关关闭都不拦', t => {
  enable(t);
  const locked = saveAt(LINAN, JOIN, EAGLE), free = saveAt(LINAN, JOIN, EAGLE, BEIFU), before = saveAt(LINAN, JOIN);
  assert.equal(S.storyLockOf(locked.世界.状态.剧本模组).id, 'jin_eagle_valley_siege');
  for (const to of [JIANKANG, JIANGZHOU, HUAMIAO]) {
    assert.equal(M.mapTravelRestriction(locked, to), NOTE, to);
    assert.equal(S.standbyTravelLockNote(locked, to), NOTE, to);
    assert.equal(M.selectMapTravel(locked, to), undefined, to);
    assert.deepEqual(M.mapRoutes(locked, to), [], to);
    assert.equal(M.mapTravelPreview(locked, to), undefined, to);
    for (const save of [free, before]) {
      assert.equal(M.mapTravelRestriction(save, to), undefined, to);
      assert.ok(M.selectMapTravel(save, to), to);
    }
  }
  // 待命地点以外照旧能走。
  assert.equal(M.mapTravelRestriction(locked, LUOYANG), undefined);
  assert.ok(M.selectMapTravel(locked, LUOYANG));
  // 人已经在待命地点：照旧提示已在此地。
  assert.equal(M.mapTravelRestriction(saveAt(JIANKANG, JOIN, EAGLE), JIANKANG), '你已在此地。');
  // 结算入口同样拦：出锁时选好的路线，进锁后不能照走。
  const selection = M.selectMapTravel(free, JIANKANG);
  assert.equal(M.settleMapTravel(saveAt(LINAN, JOIN, EAGLE), selection), false);
  // 总开关关闭：一律不拦。
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.equal(S.standbyTravelLockNote(locked, JIANKANG), undefined);
  assert.equal(M.mapTravelRestriction(locked, JIANKANG), undefined);
  assert.ok(M.selectMapTravel(locked, JIANKANG));
});

test('总开关关闭：锁定段里地图照旧能回待命地点', t => {
  enable(t, false);
  assert.equal(S.partySwapEnabled(), false);
  assert.equal(M.mapTravelRestriction(saveAt(LINAN, JOIN, EAGLE), JIANKANG), undefined);
  assert.equal(S.partyLockOf(inScene(saveAt(LINAN, JOIN, EAGLE))), undefined);
});

test('战斗状态读场面模块：有没收完的场面就算战斗中，解散、接回都拒；partyLockOf 先报战斗再报剧情锁定段', t => {
  enable(t);
  const calm = saveAt(JIANKANG, JOIN), fight = inScene(saveAt(JIANKANG, JOIN));
  assert.equal(S.partyInCombat(calm), false);
  assert.equal(S.partyInCombat(fight), true);
  assert.equal(S.partyInCombat(undefined), false);
  assert.equal(S.partyInCombat({}), false);
  const state = fight.世界.状态.剧本模组;
  assert.deepEqual(S.swapAllowed(state, { kind: 'dismiss', characterId: NING, inCombat: S.partyInCombat(fight) }), { allowed: false, reason: 'in_combat' });
  assert.deepEqual(S.dismissToStandby(state, NING, { inCombat: S.partyInCombat(fight) }), { ok: false, reason: 'in_combat' });
  assert.equal(state.partyStandby, undefined);
  assert.deepEqual(S.overCapacity(state, { inCombat: S.partyInCombat(fight) }), undefined);
  // 同一份存档收场后（active 清空）就能解散，再到待命地点接回；接回时又打起来则拒。
  X.writeExt(fight, X.emptyExt());
  assert.deepEqual(S.dismissToStandby(state, NING, { inCombat: S.partyInCombat(fight) }), { ok: true, reason: 'dismiss_to_standby' });
  inScene(fight);
  assert.deepEqual(S.recallOptions(state, { locationId: JIANKANG, inCombat: S.partyInCombat(fight) }), []);
  assert.deepEqual(S.recallFromStandby(state, NING, { locationId: JIANKANG, inCombat: S.partyInCombat(fight) }), { ok: false, reason: 'in_combat' });
  X.writeExt(fight, X.emptyExt());
  assert.equal(S.recallFromStandby(state, NING, { locationId: JIANKANG, inCombat: S.partyInCombat(fight) }).ok, true);

  assert.equal(S.partyLockOf(calm), undefined);
  assert.deepEqual(S.partyLockOf(inScene(saveAt(LINAN, JOIN))), { reason: 'in_combat' });
  assert.deepEqual(S.partyLockOf(saveAt(LINAN, JOIN, EAGLE)), { reason: 'story_locked', lockId: 'jin_eagle_valley_siege', text: NOTE });
  assert.deepEqual(S.partyLockOf(inScene(saveAt(LINAN, JOIN, EAGLE))), { reason: 'in_combat' });
  assert.equal(S.partyLockOf(saveAt(LINAN, JOIN, EAGLE, BEIFU)), undefined);
});

test('终点拍被场外结算（不落完成账）时锁不解，要到兜底终点做完才解：清单 8、14', t => {
  enable(t);
  const lockAt = (...done) => S.storyLockOf(runtime(...done))?.id;
  // 三川口那一拍没进完成账（场外结算），下一关头一拍做完才解。
  assert.equal(lockAt('lcq.event.s11_03_protect_yueshuang'), 'song_lieshan_to_sanchuankou');
  assert.equal(lockAt('lcq.event.s11_03_protect_yueshuang', 'lcq.event.s11_10_sanchuankou_defeat'), undefined);
  assert.equal(lockAt('lcq.event.s11_03_protect_yueshuang', 'lcq.event.qiushaojun_breaks_with_linzhilan'), 'song_lieshan_to_sanchuankou');
  assert.equal(lockAt('lcq.event.s11_03_protect_yueshuang', 'lcq.event.s12_01_grain_route_blocked'), undefined);
  assert.equal(lockAt('lyg.event.s01_02'), 'han_yique_dingtao');
  assert.equal(lockAt('lyg.event.s01_02', 'lyg.event.s01_04'), undefined);
  assert.equal(lockAt('lyg.event.s01_02', 'lyg.event.s01_05'), 'han_yique_dingtao');
  assert.equal(lockAt('lyg.event.s01_02', 'lyg.event.s02_01'), undefined);
});
