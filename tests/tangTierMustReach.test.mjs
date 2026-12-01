// 总策划 2026-12-01 17:35 交办：鸿胪寺、元正朝会两拍非汉使档的说法另写「本拍必须达成」。
// 这几条说法带 replacesCanonRail（不注入按汉使写的 Canon Rail 合同），必达句单独一行发给模型，原合同的允许补足／禁止改写不跟。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const { buildScenarioStoryPrompt } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const [T6, T8] = ['lyg.event.honglusi_amends', 'lyg.event.yuanzheng_globe'];
const held = id => ({ [id]: { identityId: id, status: 'active', acquiredAtEventId: 'test.event', history: [] } });
const withIds = (save, ids) => { const s = structuredClone(save); rt(s).playerIdentities = ids; return s; };

const AT = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = {};
  for (let n = 0; n < 6000 && !(out[T6] && out[T8]); n++) {
    const focus = R.getScenarioFocusEvent(rt(save))?.id;
    if ((focus === T6 || focus === T8) && !out[focus]) out[focus] = structuredClone(save);
    save = step(save, mods, n).save;
  }
  return out;
});

test('默认路线（汉使）两拍仍发按汉使写的 Canon Rail 合同', () => {
  assert.ok(rt(AT[T6]).playerIdentities['liuchao.identity.han.tang_envoy'], '默认路线走到这里有汉使身份');
  assert.match(buildScenarioStoryPrompt(AT[T6]), /【Canon Rail·默认正典】[^\n]*恢复汉使礼遇/);
  assert.match(buildScenarioStoryPrompt(AT[T8]), /【Canon Rail·默认正典】[^\n]*程宗扬以汉使身份赴大明宫元正朝会/);
  for (const id of [T6, T8]) assert.doesNotMatch(buildScenarioStoryPrompt(AT[id]), /【本档必须达成】/);
});

test('非汉使档：发的是本档的必达句，不带汉使合同的句子，也没有占位句', () => {
  const CASES = [
    [T6, held('liuchao.identity.han.marquis_wuyang'), /【本档必须达成】[^\n]*段文楚按汉国舞阳侯身份登门接待[^\n]*不按汉使礼遇致歉。/],
    [T6, held('liuchao.identity.song.yuanwailang'), /【本档必须达成】[^\n]*鸿胪寺按宋使团接待程宗扬/],
    [T8, held('liuchao.identity.han.marquis_wuyang'), /【本档必须达成】[^\n]*不自称汉使、不占汉使席。/],
    [T8, held('liuchao.identity.song.baochao_zhushi'), /【本档必须达成】[^\n]*随童贯的宋使团入大明宫/],
    [T8, {}, /【本档必须达成】[^\n]*在大明宫外旁观元正朝会[^\n]*不在本拍核验殿内地球仪。/],
  ];
  for (const [id, ids, expected] of CASES) {
    const prompt = buildScenarioStoryPrompt(withIds(AT[id], ids));
    assert.match(prompt, expected, id);
    assert.doesNotMatch(prompt, /【Canon Rail·默认正典】|恢复汉使礼遇|以汉使身份赴大明宫|【占位/, id);
  }
  // 鸿胪寺「两样都没有」档没写必达句（跳过方式待定）：不发必达行
  assert.doesNotMatch(buildScenarioStoryPrompt(withIds(AT[T6], {})), /【本档必须达成】|【Canon Rail·默认正典】/);
});
