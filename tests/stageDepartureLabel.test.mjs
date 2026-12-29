// 启程按钮文字按关覆盖（总策划 2026-12-29 代定）：南荒第 04b 关走完（随弥骨进峒）后，启程按钮不再是通用的「收拾行装，继续旅程」，
// 改为「随弥骨去峒里的住处安顿」。只换显示层文字：runtime.ts（冻结）的 getStageDepartureOffer 不动，去哪一关不变。
// 文字来自 stageMeta presentation.departureLabel；按钮、打字匹配走同一个读取点 scenarioMods/stageDeparture.ts。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const D = await loadTs('../src/modules/scenarioMods/stageDeparture.ts');
const B = await loadTs('../src/modules/scenarioMods/beatProgress.ts');
const P = await loadTs('../src/modules/contentPacks/index.ts');

const STAGE = 'lcq.stage_04b_lingfei_baiyi_crisis';
const LABEL = '随弥骨去峒里的住处安顿';
const GENERIC = '收拾行装，继续旅程';

/** 正式新档真实推进，收集每一关「下一关就绪」那一刻的存档。 */
const READY = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const ready = {};
  for (let n = 0; n < 400 && !ready[STAGE]; n++) {
    save = step(save, mods, n).save;
    const s = rt(save);
    if (s.nextStageReadyId && !ready[s.modId]) ready[s.modId] = structuredClone(save);
  }
  return { mods, ready };
});

test('配置：只有 04b 关写了 departureLabel', () => {
  const withLabel = P.CONTENT_PACKS.stageMeta.filter(m => m.presentation?.departureLabel);
  assert.deepEqual(withLabel.map(m => [m.stageId, m.presentation.departureLabel]), [[STAGE, LABEL]]);
});

test('04b 关走完：按钮文字换成「随弥骨去峒里的住处安顿」，去向与 runtime 给的一致', () => {
  const save = READY.ready[STAGE];
  assert.ok(save, '默认路线走得到 04b 关启程');
  assert.ok(rt(save).completedEventIds.includes('lcq.event.enter_dong_with_migu'));
  const base = R.getStageDepartureOffer(save), shown = D.getStageDepartureOffer(save);
  assert.equal(base.label, GENERIC, 'runtime.ts 的通用文案没动');
  assert.deepEqual(shown, { ...base, label: LABEL });
});

test('照新文字打字＝启程；按钮表里的启程项也是新文字', () => {
  const save = READY.ready[STAGE];
  const departure = B.beatActionTable(save).actions.find(a => a.kind === 'departure');
  assert.equal(departure?.offer.label, LABEL);
  assert.equal(B.resolveBeatText(save, LABEL, READY.mods)?.action.kind, 'departure');
});

test('照换字之前的通用文案打字仍＝启程（本地精确匹配不因换字失效）；别的关不多认', () => {
  const save = READY.ready[STAGE];
  const hit = B.resolveBeatText(save, GENERIC, READY.mods);
  assert.equal(hit?.via, 'exact');
  assert.equal(hit?.action.kind, 'departure');
  assert.deepEqual(D.replacedDepartureLabels(save), [GENERIC]);
  const [, other] = Object.entries(READY.ready).find(([id]) => id !== STAGE);
  assert.deepEqual(D.replacedDepartureLabels(other), []);
});

test('负例：别的关照旧是通用文案；没到启程时不出按钮', () => {
  const others = Object.entries(READY.ready).filter(([id]) => id !== STAGE);
  assert.ok(others.length >= 3);
  for (const [id, save] of others) assert.equal(D.getStageDepartureOffer(save)?.label, GENERIC, id);
  const early = structuredClone(READY.ready[STAGE]);
  rt(early).nextStageReadyId = undefined;
  assert.equal(D.getStageDepartureOffer(early), null);
});

test('调用方都从展示层读取点拿启程按钮（不直接读 runtime.ts 的通用文案）', () => {
  for (const file of ['src/components/dashboard/MainGamePanel.vue', 'src/components/dashboard/RightSidebar.vue', 'src/modules/scenarioMods/questLog.ts', 'src/modules/scenarioMods/beatProgress.ts', 'src/modules/scenarioMods/naturalIntentRouter.ts']) {
    const src = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.match(src, /import \{ (?:\w+, )*getStageDepartureOffer \} from '(@\/modules\/scenarioMods|\.)\/stageDeparture';/, file);
    assert.equal((src.match(/getStageDepartureOffer,/g) || []).length, 0, file + ' 不再从 runtime 导入');
  }
});
