// 用户 2026-12-01 18:22 批（ASK-USER 17:56 第二题选甲）：事件加「满足条件就跳过」字段 skipWhen。
// 主线顺序轮到这一拍、条件成立时，记作废（完成标记的 .void，和谢艺辞世拍同一机制）：不激活、不上任务栏、不进已完成事件账、不写编年史，直接轮到下一拍。
// 现在只有唐线鸿胪寺一拍用：汉使、舞阳侯、宋员外郎、宋宝钞局主事四样身份都没有时跳过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const Q = await loadTs('../src/modules/scenarioMods/questLog.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const LC = await loadTs('../src/modules/scenarioMods/lineCompass.ts');
const { getCanonRailProfile } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const NB = 'lyg.event.north_bureau_buddhist_moves', T6 = 'lyg.event.honglusi_amends', CIEN = 'lyg.event.cien_red_lotus', T8 = 'lyg.event.yuanzheng_globe';
const VOID = 'event.honglusi_amends.void';
const P = 'liuchao.identity.';
const held = id => ({ [P + id]: { identityId: P + id, status: 'active', acquiredAtEventId: 'test.event', history: [] } });
const withIds = (save, ids) => { const s = structuredClone(save); if (ids) rt(s).playerIdentities = ids; return s; };
// 「两样都没有」的档：身份账清空，并把发汉使、舞阳侯与两宋职身份的四拍从编年史里摘掉（身份账每回合按已完成事件补，不摘会被补回身份）。
const GRANTS = ['lyg.event.han_succession_10_beat', 'lyg.event.han_marquis_wuyang_enfeoff', 'lcq.event.tuntian_post', 'lyl.event.song_baochao_appointed'];
const asNone = save => { const s = withIds(save, {}); rt(s).chronicle = (rt(s).chronicle || []).filter(entry => !GRANTS.some(id => String(entry.id).endsWith('.' + id))); return s; };
const advance = save => R.advanceScenarioRuntime(save).saveData;
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { mods };
  let n = 0;
  for (; n < 6000 && !out[T6]; n++) {
    const focus = focusOf(save);
    if ((focus === NB || focus === T6) && !out[focus]) out[focus] = structuredClone(save);
    save = step(save, mods, n).save;
  }
  // 两样都没有：从鸿胪寺前一拍起一路点到离开本关
  let none = asNone(out[NB]);
  out.noneFocus = [];
  for (let k = 0; k < 400 && rt(none).modId === 'lyg.changgan_interlude'; k++, n++) {
    const focus = focusOf(none);
    if (focus && out.noneFocus.at(-1) !== focus) { out.noneFocus.push(focus); if (focus === CIEN || focus === T8) out['none:' + focus] = structuredClone(none); }
    const next = step(none, mods, n);
    if (!next || next.save === none) break;
    none = next.save;
  }
  out.noneEnd = none;
  return out;
});

test('数据：只有鸿胪寺一拍写了 skipWhen；写了的拍都在主线顺序里、完成条件是单条 flags.*.done', () => {
  const withSkip = W.mods.flatMap(m => m.scenario.events.filter(e => e.skipWhen).map(e => [m, e]));
  assert.deepEqual(withSkip.map(([, e]) => e.id), [T6]);
  for (const [mod, event] of withSkip) {
    assert.ok(event.skipWhen.length > 0);
    assert.equal(event.completion.length, 1);
    assert.match(event.completion[0].path, /^flags\..+\.done$/);
    assert.ok(getCanonRailProfile({ modId: mod.manifest.id }).orderedEventIds.includes(event.id), `${event.id} 在主线顺序里`);
  }
  const t6 = withSkip[0][1];
  assert.deepEqual(t6.skipWhen.map(c => [c.path, c.operator, c.value]), ['han.tang_envoy', 'han.marquis_wuyang', 'song.yuanwailang', 'song.baochao_zhushi'].map(id => ['identity.' + P + id, 'neq', true]));
});

test('两样都没有：前一拍做完直接轮到慈恩寺，鸿胪寺不激活、不进已完成、不上任务日志、不写编年史；一路走得出本关', () => {
  assert.ok(W[NB] && W[T6], '默认路线走得到鸿胪寺前一拍和鸿胪寺');
  assert.equal(W.noneFocus[0], NB);
  assert.equal(W.noneFocus[1], CIEN, '前一拍之后是慈恩寺');
  assert.ok(!W.noneFocus.includes(T6), '鸿胪寺没轮到过');
  assert.ok(W.noneFocus.includes(T8), '元正朝会照常轮到');
  assert.notEqual(rt(W.noneEnd).modId, 'lyg.changgan_interlude', '走出了本关');
  assert.ok(!rt(W['none:' + T8]).playerIdentities?.[P + 'han.tang_envoy'], '走到元正朝会仍没有汉使身份');
  const save = W['none:' + CIEN], r = rt(save);
  assert.equal(r.flags[VOID], true);
  assert.ok(!r.activeEventIds.includes(T6) && !r.completedEventIds.includes(T6));
  assert.ok(!(r.chronicle || []).some(entry => String(entry.id).includes('honglusi_amends')));
  assert.ok(!rt(W.noneEnd).completedEventIds.includes(T6), '到关末也没进已完成事件账');
  const saved = GAME_NUMBERS.story.quest.enabled;
  GAME_NUMBERS.story.quest.enabled = true;
  try {
    const log = Q.questLogView(save, W.mods);
    assert.ok(log.current.length > 0 && !log.current.some(e => e.eventId === T6) && !log.done.some(e => e.eventId === T6));
  } finally { GAME_NUMBERS.story.quest.enabled = saved; }
});

test('两样都没有：已经停在鸿胪寺的旧档，读档推进一次就跳过；再推进不变', () => {
  const parked = asNone(W[T6]);
  assert.equal(focusOf(parked), T6);
  const once = advance(parked);
  assert.equal(focusOf(once), CIEN);
  assert.equal(rt(once).flags[VOID], true);
  assert.ok(!rt(once).activeEventIds.includes(T6) && !rt(once).completedEventIds.includes(T6));
  const twice = advance(once);
  assert.equal(focusOf(twice), CIEN);
  assert.deepEqual(rt(twice).completedEventIds, rt(once).completedEventIds);
  assert.deepEqual(Object.keys(rt(twice).playerIdentities || {}).filter(id => /han\.|song\./.test(id)), [], '身份没被补回来');
});

test('有任一样身份的档不跳过；跳不跳过和「这一拍不演」那条说法同进同出', () => {
  const event = rt(W[T6]).events.find(e => e.id === T6);
  const TIERS = { 汉使: null, 舞阳侯: held('han.marquis_wuyang'), 宋员外郎: held('song.yuanwailang'), 宋宝钞局主事: held('song.baochao_zhushi'), 都没有: {} };
  for (const [name, ids] of Object.entries(TIERS)) {
    const before = withIds(W[T6], ids), after = advance(before);
    const skipped = rt(after).flags[VOID] === true;
    assert.equal(skipped, name === '都没有', name);
    assert.equal(focusOf(after), skipped ? CIEN : T6, name);
    const view = V.resolveScenarioEventNarrative(event, rt(before).flags, rt(before).divergences, rt(before), before);
    assert.equal(/这一拍不演/.test(view.description), skipped, `${name}：说法和跳过一致`);
  }
  assert.ok(rt(W[T6]).playerIdentities[P + 'han.tang_envoy'], '默认路线走到这里有汉使身份');
});

test('两样都没有：鸿胪寺跳过后，右栏线卡仍显示「元日去大明宫外看看」', () => {
  const text = CONTENT_PACKS.texts['lineCompass.tang.step.tang_envoys_reunion_outside'];
  assert.ok(text);
  for (const at of [CIEN, T8]) {
    const save = W['none:' + at];
    const card = LC.lineCompassView(save, { focusEventId: undefined, atLocationId: undefined, compassPointer: () => '' }).current;
    assert.equal(card?.lineId, 'tang', at);
    assert.equal(card.step, text, at);
  }
});

test('校验器：skipWhen 按条件表检查；写了 skipWhen 的事件必须是单条 flags.*.done 完成条件', () => {
  const mod = structuredClone(W.mods.find(m => m.manifest.id === 'lyg.changgan_interlude'));
  const codes = m => validateScenarioMod(m).issues.filter(issue => /skipWhen/.test(issue.path)).map(issue => issue.code);
  assert.deepEqual(codes(mod), []);
  const bad = structuredClone(mod);
  bad.scenario.events.find(e => e.id === T6).skipWhen = [{ path: 'identity.' + P + 'han.tang_envoy', operator: 'bogus', value: true }];
  assert.ok(codes(bad).length > 0, '坏的 operator 报错');
  const noFlag = structuredClone(mod);
  noFlag.scenario.events.find(e => e.id === T6).completion = [{ path: 'done.' + NB, operator: 'eq', value: true }];
  assert.ok(codes(noFlag).includes('unsupported_completion'), '完成条件不是 flags.*.done 时报错');
});

test('读档修补：已在长安插曲关里、事件没有 skipWhen 的旧档补上这个字段；已完成的拍不补；幂等', () => {
  const old = asNone(W[T6]);
  delete rt(old).events.find(e => e.id === T6).skipWhen;
  assert.equal(focusOf(advance(old)), T6, '没有这个字段的旧档不跳过');
  assert.equal(LR.backfillEventSkipWhen(rt(old)), 1);
  assert.equal(LR.backfillEventSkipWhen(rt(old)), 0, '幂等');
  assert.equal(focusOf(advance(old)), CIEN, '补上后跳过');
  const done = structuredClone(W.noneEnd.世界.状态.剧本模组.modId === 'lyg.changgan_interlude' ? W.noneEnd : W['none:' + T8]);
  rt(done).completedEventIds.push(T6);
  delete rt(done).events.find(e => e.id === T6).skipWhen;
  assert.equal(LR.backfillEventSkipWhen(rt(done)), 0, '已完成的拍不补');
  assert.equal(LR.backfillEventSkipWhen(rt(W.noneEnd)), 0, '别的关不动');
});
