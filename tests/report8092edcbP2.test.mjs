// REPORT-8092-edcb68bb 的三项 P2（总策划 2026-12-08 23:05 代定）：
//   1. 「铁索桥伏击」任务栏地点写「五原城」、顶栏是铁索桥 → 路上的拍日志地点取 routeLocation 末段；
//   2. 「跨国出行请先开地图…」只在玩家手打时出，原样点按钮发出去的话不出；
//   3. 从地图入口关（秦）回出发关时，快照里的旧路途卡同行名单按现在的在队账对一次（不带回已离队的凝羽）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { withFixedHost, loadMainlineMods, formalNewSave, step, rt } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLog.ts');
const NV = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const TL = await loadTs('../src/modules/scenarioMods/travel/travelLedger.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const quiet = fn => { const k = ['log', 'info', 'warn'], o = k.map(x => console[x]); k.forEach(x => { console[x] = () => {}; }); try { return fn(); } finally { k.forEach((x, i) => { console[x] = o[i]; }); } };

test('路上的拍：任务日志地点取 routeLocation 末段（铁索桥伏击不再写五原城）', { timeout: 120000 }, async () => {
  await withFixedHost(async () => {
    const mods = await loadMainlineMods();
    const stage = mods.find(m => m.manifest.id === 'lcq.stage_02');
    const routeBeats = stage.scenario.events.filter(e => NV.storyRouteLocation(e.id));
    assert.ok(routeBeats.length >= 5);
    let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
    const quest = GAME_NUMBERS.story.quest, prev = quest.enabled;
    quest.enabled = true;
    try {
      const seen = new Map(), markers = new Map();
      for (let n = 0; n < 400 && rt(save).modId !== 'lcq.stage_03' && seen.size < routeBeats.length; n++) {
        const focus = R.getScenarioFocusEvent(rt(save));
        if (focus && NV.storyRouteLocation(focus.id) && !seen.has(focus.id)) {
          const entry = quiet(() => Q.questLogView(save, mods)).current.find(e => e.key === focus.id);
          if (entry) seen.set(focus.id, entry.place);
          const marker = quiet(() => Q.questMarkers(save, mods)).find(m => m.key === focus.id);
          if (marker) markers.set(focus.id, marker);
        }
        save = quiet(() => step(save, mods, n)).save;
      }
      const bridge = routeBeats.find(e => NV.storyRouteLocation(e.id).endsWith('铁索桥'));
      assert.ok(bridge, '塞外包里有一拍 routeLocation 以铁索桥结尾');
      assert.equal(seen.get(bridge.id), '铁索桥');
      assert.notEqual(seen.get(bridge.id), Q.locationName(bridge.locationId), '对照：不再显示拍登记的城');
      // 地图任务标记（总策划 2026-12-09 09:20 代定）：名字跟任务栏一致；世界地图上没有铁索桥这一点，标记仍画在拍登记的地点。
      assert.equal(markers.get(bridge.id)?.name, '铁索桥');
      assert.equal(markers.get(bridge.id)?.locationId, bridge.locationId);
      for (const [id, place] of seen) assert.equal(place, NV.storyRouteLocation(id).split('·').at(-1), id);
      assert.ok(seen.size >= 3, `默认路线上至少看到 3 个路上的拍（实际 ${seen.size}）`);
    } finally { quest.enabled = prev; }
  });
});

test('跨国出行提示：原样点按钮发出去的话不出，手打和改过的照出', () => {
  const vue = readFileSync(new URL('../src/components/dashboard/MainGamePanel.vue', import.meta.url), 'utf8');
  const body = vue.match(/const crossCountryNotice = computed\(\(\) => \{([\s\S]*?)\n\}\);/)?.[1] || '';
  assert.match(body, /if \(uiStore\.lastSentUserIntentSource === 'action_option'\) return undefined;\s*\n\s*return save \? mapPreparationNotice\(save, uiStore\.lastSentUserIntentText \|\| ''\) : undefined;/);
  // 来源只在整句和按钮文字逐字相同时记成 action_option；多打了字记 mixed，照出提示。
  assert.match(vue, /if \(lastSelectedActionOption\.value && userMessage === lastSelectedActionOption\.value\) \{\s*uiStore\.lastSentUserIntentSource = 'action_option';/);
});

test('回出发关：快照路途卡的同行名单去掉已离队的人，文字跟着改', () => {
  const S = readFileSync(new URL('../src/modules/scenarioMods/strictInitializer.ts', import.meta.url), 'utf8');
  const fn = S.slice(S.indexOf('export function transitionFromMapEntryStage'));
  const merge = fn.indexOf("base[field] = structuredClone(cur[field])"), fix = fn.indexOf('reconcileLastCardCompanions(base)'), put = fn.indexOf('next.世界.状态.剧本模组 = base');
  assert.ok(merge > 0 && fix > merge && put > fix, '对名单要排在并入入口关账之后、写回存档之前');
  assert.equal(typeof TL.reconcileLastCardCompanions, 'function');
});
