// 太泉出阵 4 拍排上主线（总策划 2026-12-01 11:05 代定）与晋第 9 关「泉玉姬献魂丹」可选拍改挂。
// 出阵 4 拍：居住区再遇潘金莲／河图带人离阵／焚无尘自爆／传送离阵（2026-08-19 补进事件表，当时没排上 rail）。
//   rail 关整关停在首章，挂在后面章里又不在 rail 上的拍不会激活；这 4 拍挂在「洛都入局」章，默认路线一直走不到。
//   这 4 拍原先挂着地点「太泉古阵」；本关开场位置是洛都，挂着地点就会先出一条「去太泉古阵」，页面上走跨国地图（约 60 日）。
//   传送后直接落在首阳山需要引擎支持，另行请示；在那之前去掉这 4 拍的地点，和本关前 5 拍一致。
// 献魂丹：同一个原因（挂在「广阳潜伏」章）。改挂首章，窗口＝飞鸟潜伏（s09_07）之后、六扇门供认（s09_08）之前。
// 全部走引擎真实入口：正式新档 + mainlineWalker 的 step 推进；不手写完成标记。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');

const PILL = 'lcq.event.quanyuji_soul_pill';
const S07 = 'lcq.event.s09_07_feiniao_infiltration';
const S08 = 'lcq.event.s09_08_six_doors_confession';
const EXIT = ['pan_settlement_clash', 'pan_hetu_exit', 'fen_wuchen_destroys_gate', 'taiquan_portal_exit'].map(id => `lyl.event.${id}`);
const BEAT05 = 'lyl.event.taiquan_afterfall_05_beat';
const SHOUYANG = 'lyl.event.han_shouyang_gaoyanei';

const done = save => L.orderedDoneEventIds(rt(save));
const clone = save => structuredClone(save);
const focusId = save => R.getScenarioFocusEvent(rt(save))?.id;
const pillOffers = save => R.getCurrentStoryExplorationActions(save).filter(a => a.eventId === PILL);

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods, exitFocus: [], inTaiquan: [] };
  for (let n = 0; n < 900 && rt(save).modId !== 'lyl.luoyang_cloud_secret'; n++) {
    const d = done(save);
    if (!out.beforeS07 && focusId(save) === S07) out.beforeS07 = clone(save);
    if (!out.pillWindow && d.includes(S07) && !d.includes(S08)) out.pillWindow = clone(save);
    if (!out.afterS08 && d.includes(S08)) out.afterS08 = clone(save);
    const f = focusId(save);
    if (EXIT.includes(f) && out.exitFocus.at(-1) !== f) out.exitFocus.push(f);
    if (rt(save).modId === 'lyl.taiquan_afterfall' && (EXIT.includes(f) || /taiquan_afterfall_0[1-5]_beat$/.test(f || ''))) {
      out.inTaiquan.push({ f, loc: save.角色?.位置?.locationId, travel: R.getCurrentStoryEventActions(save).some(a => a.actionId.startsWith('travel:')) });
    }
    save = step(save, mods, n).save;
  }
  out.end = save;
  // 另一局：窗口里点献魂丹
  let alt = clone(out.pillWindow);
  const receipt = R.recordStoryEventStructuredAction(alt, pillOffers(alt)[0]);
  alt = R.advanceScenarioRuntime(alt).saveData;
  out.receipt = receipt; out.pillTaken = alt;
  return out;
});

test('太泉出阵 4 拍：默认路线按原著序走过，接在「太泉古阵」之后、「下首阳，赴舞都」之前', () => {
  assert.equal(rt(W.end).modId, 'lyl.luoyang_cloud_secret');
  const d = done(W.end);
  const at = id => d.indexOf(id);
  assert.deepEqual(d.slice(at(BEAT05), at(SHOUYANG) + 1), [BEAT05, ...EXIT, SHOUYANG]);
  assert.deepEqual(W.exitFocus, EXIT, '4 拍依次当过主线焦点');
});

test('出阵 4 拍不先出「前往」：本关开场落在洛都（前 5 拍同样如此），从洛都去太泉会被判成跨国赶路；这 4 拍和前 5 拍一样不挂地点', () => {
  assert.ok(W.inTaiquan.length >= 9);
  for (const x of W.inTaiquan) assert.equal(x.travel, false, `${x.f} 不该先出前往`);
  const stage = W.mods.find(m => m.manifest.id === 'lyl.taiquan_afterfall');
  for (const id of EXIT) assert.equal(stage.scenario.events.find(e => e.id === id).locationId, undefined, id);
});

test('献魂丹：飞鸟潜伏之前不出，之后出一次，六扇门供认完成后收；没点不挡晋线', () => withFixedHost(async () => {
  assert.equal(pillOffers(clone(W.beforeS07)).length, 0, '飞鸟潜伏完成前不出');
  assert.equal(pillOffers(clone(W.pillWindow)).length, 1);
  assert.equal(focusId(W.pillWindow), S08, '窗口里主线焦点是六扇门供认');
  assert.equal(pillOffers(clone(W.afterS08)).length, 0, '供认完成后窗口关闭');
  assert.ok(!rt(W.afterS08).activeEventIds.includes(PILL), '窗口关闭后不占活跃列表');
  assert.ok(!done(W.end).includes(PILL), '默认路线没点献魂丹，照样走到洛都');
}));

test('献魂丹：窗口里点了就落账，主线焦点不变', () => withFixedHost(async () => {
  assert.ok(W.receipt.attempted);
  assert.ok(done(W.pillTaken).includes(PILL));
  assert.equal(focusId(W.pillTaken), S08);
  assert.ok(!done(W.pillTaken).includes(S08));
}));
