import { confirmedReceipt } from './relationReceiptFixture.mjs';
// 人物关系与好感跨关方案第 4 步：切关（strictInitializer.transitionScenarioStage）时关系怎么带。
// 四个漏点各一组：①新关预填记忆不并进已登记的人；②连续游玩晚登场的人不拿新关的正向预填；③自由行动账（重复递减、
// 已结算回执等）跟着走；④带过去的关系标签有来路（旧静态名分投影、预填名分不直接生效、人物线回执跟着走）。
// 外加旧提示词「共同记忆」按存档写。直接从某一关开档的预填行为不变（对照测试钉着）。
// 夹具做法同 bingGuStageEntry1020：第一关开档，直接把下一关指到第四关再切。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const opening = await loadTs('../src/modules/scenarioMods/qingyuOpeningPlaytest.ts');
const pack = await loadTs('../src/modules/contentPacks/index.ts');
const { buildScenarioStoryPrompt } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const { noteLineRelationLabel, relationLabelConfirmed } = await loadTs('../src/modules/scenarioMods/lineRelationLabels.ts');
const legacy = JSON.parse(await readFile(new URL('../src/modules/scenarioMods/legacyRelationText.json', import.meta.url)));

const read = async id => pack.applyContentPackOverlays(JSON.parse(await readFile(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`, import.meta.url))));
const first = await read('lcq.stage_01'), fourth = await read('lcq.stage_04');
const NING_YU = 'liuchao.character.ning_yu', WU_ER_LANG = 'liuchao.character.wu_er_lang';
const clone = value => structuredClone(value);
const rt = save => save.世界.状态.剧本模组;
const rec = (save, id) => Object.entries(save.社交.关系).find(([key, npc]) => npc?.角色ID === id || key === id)?.[1];
const prefill = (mod, id) => mod.canon.playerRelationships.find(item => item.characterId === id);

/** 第一关开档，下一关指到 target。 */
function saveAtFirst(target = fourth) {
  const save = init.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), init.buildStrictScenarioInitialization(first));
  rt(save).nextStageId = target.manifest.id; rt(save).nextStageReadyId = target.manifest.id;
  return save;
}
function transition(save, target = fourth) {
  const out = init.transitionToNextScenarioStage(save, [target]);
  assert.equal(out.ok, true, out.reason);
  return out.saveData;
}
/** 直接从第四关开档（对照）。 */
const directFourth = () => init.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), init.buildStrictScenarioInitialization(fourth));

test('夹具前提：第四关给凝羽（第一关已登记）和武二郎（第一关没有）都预填了正向好感和共同记忆', () => {
  for (const id of [NING_YU, WU_ER_LANG]) {
    assert.ok(prefill(fourth, id).favorability > 0, id);
    assert.ok(prefill(fourth, id).memories.length > 0, id);
  }
  const start = saveAtFirst();
  assert.ok(rec(start, NING_YU), '凝羽在第一关已有记录');
  assert.equal(rec(start, WU_ER_LANG), undefined, '武二郎第一关还没登记');
});

test('对照：直接从第四关开档，预填的好感、关系名、共同记忆照旧写进存档', () => {
  const save = directFourth();
  for (const id of [NING_YU, WU_ER_LANG]) {
    const declared = prefill(fourth, id), npc = rec(save, id);
    assert.equal(npc.好感度, declared.favorability, id);
    assert.equal(npc.与玩家关系, declared.relation, id);
    for (const memory of declared.memories) assert.ok(npc.记忆.includes(memory), `${id} 应带预填记忆`);
  }
});

test('漏点①：已登记的人切关后只留本局记忆，好感和关系名用旧档的，新关预填记忆不并进来', () => {
  const start = saveAtFirst();
  const old = rec(start, NING_YU);
  old.好感度 = 12; old.与玩家关系 = '点头之交'; old.记忆 = ['本局里真的发生过的一件事'];
  const npc = rec(transition(start), NING_YU);
  assert.equal(npc.好感度, 12);
  assert.equal(npc.与玩家关系, '点头之交');
  assert.deepEqual(npc.记忆, ['本局里真的发生过的一件事']);
});

test('漏点②：连续玩到第四关才登记的人，正向预填好感归 0、预填记忆不写，普通关系名保留', () => {
  const declared = prefill(fourth, WU_ER_LANG);
  const npc = rec(transition(saveAtFirst()), WU_ER_LANG);
  assert.ok(npc, '武二郎切关后有记录');
  assert.equal(npc.好感度, 0);
  for (const memory of declared.memories) assert.ok(!npc.记忆.includes(memory), '不带没经历过的共同记忆');
  assert.equal(npc.与玩家关系, declared.relation, '普通关系名不动');
});

test('漏点②：负向预填好感保留', () => {
  const target = clone(fourth);
  prefill(target, WU_ER_LANG).favorability = -30;
  assert.equal(rec(transition(saveAtFirst(target), target), WU_ER_LANG).好感度, -30);
});

test('漏点③：自由行动账跟着切关走（重复递减窗口、已结算幂等键、同拍记录），本回合焦点不带', () => {
  const start = saveAtFirst();
  const ledger = { settled: ['turn-3:talk:x'], affinityTurn: { [NING_YU]: 3 }, repeatLedger: { 'gift|x': [{ at: 100 }] }, transfer: { budget: 2 } };
  rt(start).freeAction = { ...clone(ledger), focus: { characterId: NING_YU } };
  const after = transition(start);
  assert.deepEqual(rt(after).freeAction, ledger);
  assert.notEqual(rt(after).freeAction, rt(start).freeAction, '是拷贝，不与旧档共用对象');
});

test('漏点③：旧档没有自由行动账时，切关后也不凭空造一个', () => {
  const start = saveAtFirst();
  delete rt(start).freeAction;
  assert.equal(rt(transition(start)).freeAction, undefined);
});

test('漏点④：新关预填的关系名声称亲密名分时，晚登场的人只记「相识」（名分只由人物线确认事件写入）', () => {
  const target = clone(fourth);
  prefill(target, WU_ER_LANG).relation = '侍妾';
  assert.equal(rec(transition(saveAtFirst(target), target), WU_ER_LANG).与玩家关系, '相识');
  // 直接从这一关开档不走这条（R-087 的静态内容另有校验管）。
  const direct = init.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), init.buildStrictScenarioInitialization(target));
  assert.equal(rec(direct, WU_ER_LANG).与玩家关系, '侍妾');
});

test('漏点④：人物线写下的名分回执跟着切关走，确认过的名分不丢', () => {
  const start = saveAtFirst();
  rec(start, NING_YU).与玩家关系 = '侍妾';
  noteLineRelationLabel(rt(start), NING_YU, confirmedReceipt(rt(start), NING_YU, '侍妾'));
  assert.equal(relationLabelConfirmed(start, NING_YU), true, '前提：回执已记');
  const after = transition(start);
  assert.equal(rec(after, NING_YU).与玩家关系, '侍妾');
  assert.equal(relationLabelConfirmed(after, NING_YU), true);
});

test('漏点④：R-087 之前的旧静态名分在切关时按已知旧文投影掉；玩家自己改的、好感都不动', () => {
  const [legacyId, entry] = Object.entries(legacy.characters).find(([, value]) => value.relation && Object.values(value.relation)[0]);
  const [oldLabel, newLabel] = Object.entries(entry.relation)[0];
  const start = saveAtFirst();
  const withLegacy = (evidence) => {
    const start = saveAtFirst();
    start.社交.关系[legacyId] = { ...clone(rec(start, NING_YU)), 名字: '旧档人物', 角色ID: legacyId, 与玩家关系: oldLabel, 好感度: 66, 记忆: [] };
    // 来源证据：这份存档自己烘焙的静态预填里，这个人的关系名还是那句旧文（PR #293 复审 P1-4）。
    if (evidence) rt(start).canon.playerRelationships.push({ characterId: legacyId, relation: oldLabel, favorability: 66, memories: [] });
    rec(start, NING_YU).与玩家关系 = '玩家自己写的关系';
    return transition(start);
  };
  const after = withLegacy(true);
  assert.equal(rec(after, legacyId).与玩家关系, newLabel);
  assert.equal(rec(after, legacyId).好感度, 66);
  assert.equal(rec(after, NING_YU).与玩家关系, '玩家自己写的关系');
  // 没有来源证据的同文标签（可能是玩家后来自己写的）：原文带过去，不改；算不算名分由确认回执管。
  const kept = withLegacy(false);
  assert.equal(rec(kept, legacyId).与玩家关系, oldLabel);
  assert.equal(rec(kept, legacyId).好感度, 66);
});

test('旧提示词「共同记忆」按存档写：连续玩到第四关不出现没经历过的预填记忆，直接开档照旧出现', () => {
  const name = fourth.canon.characters.find(c => c.id === WU_ER_LANG).name;
  const memory = prefill(fourth, WU_ER_LANG).memories[0];
  const block = save => { const p = buildScenarioStoryPrompt(save, name), at = p.indexOf(`- ${name}（`); assert.ok(at >= 0, `${name} 应在聚焦人物里`); return p.slice(at, p.indexOf('\n- ', at + 2) > 0 ? p.indexOf('\n- ', at + 2) : undefined); };
  const head = memory.slice(0, 12);
  assert.ok(block(directFourth()).includes(`共同记忆：${head}`), '直接开档：预填记忆照旧');
  const carried = block(transition(saveAtFirst()));
  assert.ok(!carried.includes('共同记忆：'), '连续游玩：不写预填记忆');
  assert.match(carried, /与玩家：.*（好感 0）/);
});
