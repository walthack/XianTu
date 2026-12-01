// 用户 2026-12-01 13:18 定的三项：
// 1. 开局时钟（甲）：点官方行动的回合，模型判「一瞬」按「片刻」算；手打回合不变，数值表不动（REPORT-8092-7092e0cc：开局 4 个官方行动时钟停在 07:08）。
// 2. 传送离阵改落点：事件可写「完成后落点」（runtime.ts 用户批）；太泉余波关开场落在太泉古阵，传送离阵完成后落到汉·首阳山，再去舞都（国内）。
// 4. 在队且在场的人「当前位置」跟着主角；暂离的人、不在队的人不动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const json = p => JSON.parse(readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'));
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const AT = await loadTs('../src/modules/scenarioMods/actionTime.ts');
const C = await loadTs('../src/utils/time.ts');
const T = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const RD = await loadTs('../src/modules/scenarioMods/travel/routeDays.ts');
const P = await loadTs('../src/modules/scenarioMods/presence.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const saveOf = name => structuredClone(json(`tests/fixtures/checkpoints/${name}.json`).saves[0].存档数据);
const XIAO_ZI = 'liuchao.character.xiao_zi', NING_YU = 'liuchao.character.ning_yu';
const PORTAL = 'lyl.event.taiquan_portal_exit', SHOUYANG = 'liuchao.location.shangyang_mountain', TAIQUAN = 'liuchao.location.taiquan';

test('时钟：点官方行动、模型判「一瞬」按「片刻」算；手打匹配上的和没点行动的仍按一瞬 0 分钟', () => {
  const c = GAME_NUMBERS.story.actionTime.minutes;
  assert.equal(c.instant, 0, '数值表没动');
  const eventAction = { source: 'event_engine', eventId: 'x', actionId: 'a', playerLine: '我先稳住自己。' };
  const moved = (options, tier = '一瞬') => {
    const s = saveOf('formal-jin-entry'), before = C.gameTimeMinutes(s.元数据.时间);
    const receipt = AT.settleActionTime(s, { action_time: { tier } }, { timeActionId: 't', ...options }, null, false, false);
    assert.ok(receipt);
    return C.gameTimeMinutes(s.元数据.时间) - before;
  };
  // 结算处拿得到的是 playerIntentText（玩家原话）和 eventAction（含官方行动自带的那句 playerLine）；界面的 selected 标记不经 AIBS 传过来。
  assert.equal(moved({ eventAction, playerIntentText: '我先稳住自己。', userAction: '<行动趋向>我先稳住自己。</行动趋向>' }), c.moment);
  assert.equal(moved({ eventAction, playerIntentText: '我先稳住自己，再看看四周。' }), 0, '手打匹配上的回合不变');
  assert.equal(moved({ playerIntentText: '我先稳住自己。', userAction: '<行动趋向>我先稳住自己。</行动趋向>' }), 0, '自由输入不变');
  assert.equal(moved({ eventAction, playerIntentText: '我先稳住自己。', userAction: '<行动趋向>我先稳住自己。</行动趋向>' }, '一时辰'), c.shichen, '别的档位不变');
});

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, rows: [] };
  for (let n = 0; n < 900 && rt(save).modId !== 'lyl.luoyang_cloud_secret'; n++) {
    if (rt(save).modId === 'lyl.taiquan_afterfall') {
      const done = rt(save).completedEventIds || [];
      out.rows.push({
        focus: R.getScenarioFocusEvent(rt(save))?.id, portalDone: done.includes(PORTAL), at: save.角色.位置.locationId, where: save.角色.位置.描述,
        actions: R.getCurrentStoryEventActions(save).map(a => a.actionId), xiaozi: structuredClone(save.社交?.关系?.[XIAO_ZI]?.当前位置),
        xiaoziPresent: P.partyPresentCharacterIds(rt(save)).includes(XIAO_ZI),
      });
    }
    save = step(save, mods, n).save;
  }
  return out;
});

test('太泉余波关：传送离阵完成前人在太泉古阵、不出「前往」；完成后落在汉·首阳山，下一步是国内的「去舞都」', () => {
  const before = W.rows.filter(r => !r.portalDone), after = W.rows.filter(r => r.portalDone);
  assert.ok(before.length >= 13, `太泉里的拍 ${before.length} 步`);
  for (const r of before) {
    assert.equal(r.at, TAIQUAN, `${r.focus} 人在太泉古阵`);
    assert.equal(r.where, '太泉·太泉古阵');
    assert.ok(!r.actions.some(id => id.startsWith('travel:')), `${r.focus} 不该先出前往`);
  }
  assert.equal(after[0].at, SHOUYANG);
  assert.equal(after[0].where, '汉·首阳山');
  assert.deepEqual(after[0].actions, ['travel:liuchao.location.wudu']);
  assert.ok(RD.isDomesticTravel(SHOUYANG, 'liuchao.location.wudu'), '首阳山到舞都是国内');
  assert.equal(after[1].at, 'liuchao.location.wudu');
});

test('完成后落点只在本拍完成时生效：没写这个字段的拍不受影响', () => {
  const stage = W.mods.find(m => m.manifest.id === 'lyl.taiquan_afterfall');
  assert.equal(stage.scenario.opening.locationId, TAIQUAN);
  assert.deepEqual(stage.scenario.events.filter(e => e.arrivalLocationId).map(e => [e.id, e.arrivalLocationId]), [[PORTAL, SHOUYANG]]);
  assert.ok(stage.canon.locations.some(l => l.id === SHOUYANG && l.country === '汉'));
  for (const mod of W.mods) if (mod !== stage) assert.ok(!mod.scenario.events.some(e => e.arrivalLocationId), mod.manifest.id);
});

test('在队且在场的人位置跟着主角：默认路线太泉余波关里小紫每一步都和主角同处', () => {
  const rows = W.rows.filter(r => r.xiaoziPresent && r.xiaozi);
  assert.ok(rows.length >= 20);
  for (const r of rows) { assert.equal(r.xiaozi.描述, r.where, r.focus); assert.equal(r.xiaozi.locationId, r.at, r.focus); }
});

test('读档：晋、宋、秦进线档里小紫从碧鲮族跟到主角所在；不在队的凝羽、朱老头不动', () => {
  for (const line of ['jin', 'song', 'qin']) {
    const save = saveOf(`formal-${line}-entry`), rel = save.社交.关系;
    rel[XIAO_ZI].当前位置 = { locationId: 'liuchao.location.biyu_village', 描述: '碧鲮族', x: 1824, y: 8592 };
    const others = structuredClone([rel[NING_YU].当前位置, rel['liuchao.character.shang_zhen_yu'].当前位置]);
    assert.equal(LR.repairPartyPresence(save), true, line);
    assert.equal(rel[XIAO_ZI].当前位置.描述, save.角色.位置.描述, line);
    assert.equal(rel[XIAO_ZI].当前位置.locationId, save.角色.位置.locationId, line);
    assert.deepEqual([rel[NING_YU].当前位置, rel['liuchao.character.shang_zhen_yu'].当前位置], others, `${line}：不在队的人不动`);
    assert.equal(T.syncPartyLocations(save), false, '再对一次不变');
  }
});

test('暂离的人不跟：进鬼王峒时凝羽留在峒外，位置不动', () => {
  const save = saveOf('nanhuang-05b-inn-stay-before-rejoin'), rel = save.社交.关系;
  assert.ok(P.authoritativeAbsentCharacterIds(rt(save)).includes(NING_YU));
  const before = structuredClone(rel[NING_YU]?.当前位置);
  T.syncPartyLocations(save);
  assert.deepEqual(rel[NING_YU]?.当前位置, before);
});
