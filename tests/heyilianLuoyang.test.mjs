// 何漪莲补出场第二步（用户 2026-12-02 00:45「直接 C 一起上」）：洛都「洛都风云」章新增两拍——
// 北院厅议与洛水控运（霍府别院之后、星月湖被诬之前）、算缗夜谈与帮会底线（星月湖被诬之后、纸钞买田之前）。
// 旧档把事件烘焙在存档里、没有这两拍：不补拍，主线顺序只认存档里有的拍（canonRail.getCanonRailProfile），读档不卡。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const STAGE = 'lyl.luoyang_cloud_secret';
const CHAPTER = 'lyl.chapter.luoyang_cloud_secret_court';
const B1 = 'lyl.event.han_beiyuan_council';
const B2 = 'lyl.event.han_suanmin_talk';
const ORDER = ['lyl.event.han_huo_villa', B1, 'lyl.event.han_xingyue_framed', B2, 'lyl.event.han_limit_field'];
const CZY = 'liuchao.character.cheng_zongyang';
const HE = 'liuchao.character.he_yilian';
const LUOBANG = 'liuchao.faction.x3521715ccf';
const WU_SAN_GUI = 'liuchao.character.wu_san_gui';
const CHENG_ZHENG = 'lyl.character.np067';
const LEAK = /大将军府|何进|娇蛮|刁蛮|千金/;

const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const stage = () => json(`src/modules/scenarioMods/builtins/data/${STAGE}.json`);
const event = id => stage().scenario.events.find(e => e.id === id);
const railExtra = () => json('src/modules/contentPacks/packs/han/rail-extra-beats.json').find(p => p.modId === STAGE);
const contract = id => railExtra().contracts.find(c => c.eventId === id);
const subsequence = (list, wanted) => list.filter(id => wanted.includes(id));

test('两拍存在：在场人物、势力、地点与章内顺序', () => {
  const d = stage();
  const e1 = event(B1), e2 = event(B2);
  assert.ok(e1 && e2);
  assert.deepEqual(e1.relatedCharacterIds, [CZY, HE, 'liuchao.character.yun_cang_feng', 'liuchao.character.np069', 'liuchao.character.gao_zhishang']);
  assert.deepEqual(e2.relatedCharacterIds, [CZY, HE]);
  assert.deepEqual(e1.relatedFactionIds, [LUOBANG]);
  assert.deepEqual(e2.relatedFactionIds, [LUOBANG]);
  // 地点照相邻拍：厅议接霍府别院（写了洛都），夜谈夹在两拍不写地点的之间
  assert.equal(e1.locationId, event('lyl.event.han_huo_villa').locationId);
  assert.equal('locationId' in e2, false);
  const roster = new Set(d.canon.characters.map(c => c.id));
  for (const id of [...e1.relatedCharacterIds, ...e2.relatedCharacterIds]) assert.ok(roster.has(id), `${id} 在本关名册`);
  const chapter = d.scenario.chapters.find(c => c.id === CHAPTER);
  assert.deepEqual(subsequence(chapter.eventIds, ORDER), ORDER);
  const eventOrder = d.scenario.events.map(e => e.id);
  assert.deepEqual(subsequence(eventOrder, ORDER), ORDER, '事件表里的顺序同章内顺序');
  // 每拍一个入口
  for (const e of [e1, e2]) assert.equal(e.playerCompletionContract.actions.length, 1, e.id);
});

test('吴三桂、程郑只在文案里提名字：不进名册、不挂在场', () => {
  const d = stage();
  const roster = new Set(d.canon.characters.map(c => c.id));
  for (const id of [WU_SAN_GUI, CHENG_ZHENG]) {
    assert.ok(!roster.has(id), `${id} 不在本关名册`);
    for (const e of [event(B1), event(B2)]) assert.ok(!e.relatedCharacterIds.includes(id), `${e.id} 不挂 ${id}`);
  }
  assert.match(event(B1).description, /吴三桂/);
});

test('文案：必达事实在、不串档、按钮填入的话不写「去＋地名」', () => {
  const e1 = event(B1), e2 = event(B2);
  const c1 = contract(B1), c2 = contract(B2);
  for (const text of [e1.description, e1.axisBeat, c1.mustReach]) {
    assert.match(text, /冬至/); assert.match(text, /出云台/); assert.match(text, /千料/); assert.match(text, /竹筏/); assert.match(text, /吴三桂/);
  }
  for (const text of [e2.description, e2.axisBeat, c2.mustReach]) {
    assert.match(text, /算缗/); assert.match(text, /船工/); assert.match(text, /洛帮大量调人/); assert.match(text, /能干事的人/); assert.match(text, /公私分明/);
  }
  for (const e of [e1, e2]) {
    const action = e.playerCompletionContract.actions[0];
    const c = contract(e.id);
    const texts = [e.name, e.description, e.axisBeat, e.objective, action.label, action.actionText, action.outcomeText.success, c.mustReach, c.allowedElaboration, ...c.forbiddenInCanon];
    for (const text of texts) assert.doesNotMatch(text, LEAK, `${e.id}：${text}`);
    assert.match(e.description, /洛帮帮主何漪莲/, '用「洛帮帮主何漪莲」带出身份，已相识／未相识都说得通');
    assert.doesNotMatch(action.actionText, /去[^\s，。]{0,2}(洛都|长安|临安|晴州|江州)/);
    assert.equal(e.narrativeVariants, undefined, '不做条件变体');
  }
});

test('主线 rail：霍府别院 → 厅议 → 星月湖被诬 → 夜谈 → 纸钞买田，两拍都有合同', async () => {
  const { getCanonRailProfile } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
  const profile = getCanonRailProfile({ modId: STAGE });
  assert.deepEqual(subsequence(profile.orderedEventIds, ORDER), ORDER);
  for (const id of [B1, B2]) assert.ok(profile.contracts.some(c => c.eventId === id && c.mustReach), id);
  const meta = json('src/modules/contentPacks/packs/han/stage-meta.json').find(s => s.stageId === STAGE);
  for (const id of [B1, B2]) assert.equal(meta.presentation.events[id]?.uiChapterId, CHAPTER, `${id} 标在「洛都风云」章`);
});

test('人物高光：何漪莲那条挂上两拍', () => {
  const h = json('src/modules/contentPacks/packs/characters/character-beats.json').highlights.find(x => x.name === '何漪莲');
  assert.ok(h.eventIds.includes(B1) && h.eventIds.includes(B2));
});

/** 从汉线进线夹具（太泉余波关）沿默认路线走，直到离开洛都关；返回激活顺序与完成的拍。 */
async function walkLuoyang(mutateAtStage) {
  const mods = await loadMainlineMods();
  const fixture = JSON.parse(readFileSync(new URL('./fixtures/checkpoints/current-han-entry.json', import.meta.url), 'utf8'));
  let s = fixture.saves[0].存档数据;
  const activated = [];
  let entered = false, left = false;
  await withFixedHost(async () => {
    for (let n = 0; n < 400; n++) {
      const r = rt(s);
      if (r.modId === STAGE && !entered) { entered = true; mutateAtStage?.(r); }
      if (entered && r.modId !== STAGE) { left = true; break; }
      for (const id of r.activeEventIds || []) if (!activated.includes(id)) activated.push(id);
      s = step(s, mods, n).save;
    }
  });
  return { activated, left, completed: rt(s).completedEventIds || [] };
}

test('默认路线：两拍按顺序激活并完成，之后轮到纸钞买田，再离开本关', async () => {
  const { activated, left } = await walkLuoyang();
  assert.ok(left, '走得出洛都关');
  assert.deepEqual(subsequence(activated, ORDER), ORDER);
});

test('反例：旧档事件表没有这两拍（烘焙在存档里）——不补拍，主线跳过它们，纸钞买田照样轮到、读档不卡', async () => {
  const { getCanonRailProfile } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
  const full = getCanonRailProfile({ modId: STAGE });
  const old = { modId: STAGE, events: stage().scenario.events.filter(e => e.id !== B1 && e.id !== B2) };
  assert.deepEqual(getCanonRailProfile(old).orderedEventIds, full.orderedEventIds.filter(id => id !== B1 && id !== B2));
  // 存档里拍都在、或事件表为空时，主线顺序原样不动
  assert.equal(getCanonRailProfile({ modId: STAGE, events: stage().scenario.events }), full);
  assert.equal(getCanonRailProfile({ modId: STAGE, events: [] }), full);

  const { activated, left } = await walkLuoyang(r => {
    r.events = r.events.filter(e => e.id !== B1 && e.id !== B2);
    for (const c of r.chapters || []) if (c.eventIds) c.eventIds = c.eventIds.filter(id => id !== B1 && id !== B2);
  });
  assert.ok(left, '旧档走得出洛都关');
  assert.ok(!activated.includes(B1) && !activated.includes(B2), '旧档看不到这两拍');
  assert.deepEqual(subsequence(activated, ORDER), ORDER.filter(id => id !== B1 && id !== B2));
});
