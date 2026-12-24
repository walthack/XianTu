import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import { loadTs } from './loadTs.mjs';

const modPromise = loadTs('../src/modules/scenarioMods/characterResolver.ts');
const standingPromise = loadTs('../src/modules/scenarioMods/relationStanding.ts');
const cardPromise = loadTs('../src/modules/scenarioMods/npcCardLayer.ts');

/**
 * 「转折前禁止提前写成后宫／侍妾／情人」此前在角色**真正登场的关卡里**整条失效：
 * 它与「转折后才可写入」同属 relationship-chain，被同一个 `if (!currentPhase)` 一起丢弃，
 * 理由是完整关系链含未来分支不能进 prompt。但前半条是纯约束、不含未来信息。
 * 实测 33 名角色、302 个「角色×关卡」组合无一注入（小紫 33 关、吕雉 18 关全丢）。
 *
 * 2026-12-25（规则库 R-087）：总表不再写名分，「是否已归属」改读存档——
 * 静态还原永远带禁令；出提示词时按 `社交.关系[id].与玩家关系` 和相识账本留、收窄或撤。
 */
const SUN_SHOU = 'liuchao.character.sun_shou';
const resolveCharacter = async (name, stageId) => {
  const { resolveScenarioCharacters } = await modPromise;
  const character = { name };
  const resolved = resolveScenarioCharacters([character], stageId);
  assert.equal(resolved, 1, `${name} 应能在 registry 中解析到`);
  return character;
};
const resolve = async (name, stageId) => ((await resolveCharacter(name, stageId)).profile?.notes || []).join('\n');

/** 最小存档：一位人物在某关的静态还原结果＋存档里的关系标签＋相识账本。 */
const saveWith = async ({ name = '孙寿', id = SUN_SHOU, stageId = 'lyg.changgan_begins', label, ledgerKind } = {}) => {
  const character = { ...(await resolveCharacter(name, stageId)), id, name };
  return {
    社交: { 关系: label === undefined ? {} : { [id]: { 角色ID: id, 名字: name, 好感度: 30, 与玩家关系: label } } },
    世界: { 状态: { 剧本模组: {
      modId: stageId, events: [], chronicle: [],
      canon: { characters: [character], playerRelationships: [] },
      acquaintances: ledgerKind ? { [id]: { characterId: id, name, kind: ledgerKind } } : {},
    } } },
  };
};
const cardText = async options => {
  const { readNpcCard } = await cardPromise;
  return (readNpcCard(await saveWith(options), options?.id || SUN_SHOU)?.card || []).join('\n');
};

test('静态还原永远带关系身份门禁：不再按总表 role 判「已归属」', async () => {
  for (const name of ['孙寿', '吕雉']) {
    for (const stageId of ['lyl.taiquan_sacred_fruit', 'lyg.changgan_begins']) {
      const notes = await resolve(name, stageId);
      assert.match(notes, /关系身份门禁/, `${name}@${stageId} 静态侧必须带禁令`);
      assert.match(notes, /禁止提前称为后宫/, '禁令原文须在案');
    }
  }
});

test('总表还原结果不带写死的名分：role、身份、【关系】都不回落全书终态', async () => {
  const titles = /侍婢|侍奴|性奴|妾室|侍妾/;
  for (const name of ['孙寿', '吕雉']) {
    const character = await resolveCharacter(name, 'lyg.changgan_begins');
    assert.doesNotMatch(`${character.role} ${character.description} ${character.profile.origin}`, titles, `${name} 人物卡`);
    const relation = character.profile.notes.filter(note => note.startsWith('【关系】')).join('\n');
    assert.doesNotMatch(relation, titles, `${name} 的【关系】备注`);
  }
});

test('禁令不泄漏未来分支（不得带出"转折后才可写入"那条）', async () => {
  for (const stageId of ['lyl.taiquan_sacred_fruit', 'lyg.changgan_begins']) {
    const notes = await resolve('孙寿', stageId);
    assert.ok(!notes.includes('才可写入'), '"转折后才可写入"含未来信息，不得进 prompt');
    assert.ok(!notes.includes('allowed-after-turning-point'), '状态标记同样不得泄漏');
  }
});

test('无关系链的角色不受影响', async () => {
  const notes = await resolve('贾文和', 'lyg.changgan_begins');
  assert.ok(!notes.includes('关系身份门禁'));
  assert.ok(notes.length > 0, '其余档案照常注入');
  const { applyRelationGate } = await standingPromise;
  const plain = notes.split('\n');
  for (const standing of ['unattached', 'joined', 'bonded']) assert.deepEqual(applyRelationGate(plain, standing), plain);
});

test('关系状态只读存档关系标签和相识账本', async () => {
  const { relationStandingFrom, relationStandingOf } = await standingPromise;
  assert.equal(relationStandingFrom('', undefined, SUN_SHOU), 'unattached');
  assert.equal(relationStandingFrom('陌生人', {}, SUN_SHOU), 'unattached');
  assert.equal(relationStandingFrom('旧识', {}, SUN_SHOU), 'unattached');
  assert.equal(relationStandingFrom('同伴', { [SUN_SHOU]: { characterId: SUN_SHOU, name: '孙寿', kind: 'encountered' } }, SUN_SHOU), 'unattached', '见过不算归入');
  assert.equal(relationStandingFrom('下属', {}, SUN_SHOU), 'joined');
  assert.equal(relationStandingFrom('主从', {}, SUN_SHOU), 'joined');
  assert.equal(relationStandingFrom('旧识', { [SUN_SHOU]: { characterId: SUN_SHOU, name: '孙寿', kind: 'joined' } }, SUN_SHOU), 'joined', '账本记过归入，标签改回中性词仍算归入');
  for (const label of ['侍妾', '情人', '未婚妻', '道侣', '程宗扬的侍婢']) assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'bonded', label);
  assert.equal(relationStandingFrom('同行伴侣', {}, SUN_SHOU), 'unattached', '「同行伴侣」只是同行，不算名分');
  assert.equal(relationStandingOf(await saveWith({ label: '侍妾' }), SUN_SHOU), 'bonded');
  assert.equal(relationStandingOf(await saveWith({}), SUN_SHOU), 'unattached', '存档里没有关系记录按未归入');
});

test('未归入：角色卡带原禁令（哪怕主线已走到燕歌）', async () => {
  for (const options of [{ label: '陌生人' }, { label: '旧识' }, {}]) {
    const card = await cardText(options);
    assert.match(card, /关系身份门禁/, JSON.stringify(options));
    assert.match(card, /禁止提前称为后宫、侍妾、情人或程宗扬阵营成员/);
  }
});

test('已归入、未确立名分：禁令收窄——可算主角一方，名分仍不许写', async () => {
  const { JOINED_RELATION_GATE_NOTE } = await standingPromise;
  for (const options of [{ label: '下属' }, { label: '旧识', ledgerKind: 'joined' }]) {
    const card = await cardText(options);
    assert.ok(card.includes(JOINED_RELATION_GATE_NOTE), JSON.stringify(options));
    assert.match(card, /不得称为后宫、侍妾、情人/);
    assert.ok(!card.includes('程宗扬阵营成员'), '已归入后不再禁止称为阵营成员');
    assert.equal(card.split('关系身份门禁').length - 1, 1, '只留一条');
  }
});

test('存档关系标签已含名分：不带禁令', async () => {
  for (const label of ['侍妾', '情人']) {
    const card = await cardText({ label });
    assert.ok(!card.includes('关系身份门禁'), `${label}：禁令与存档矛盾，应撤`);
  }
});

test('收窄与撤销只动关系身份门禁，其他备注原样', async () => {
  const { applyRelationGate, RELATION_GATE_TAG } = await standingPromise;
  const notes = ['【底线】甲', `${RELATION_GATE_TAG}转折前：乙`, '【本阶段禁用】丙', `${RELATION_GATE_TAG}转折前：丁`];
  assert.deepEqual(applyRelationGate(notes, 'unattached'), notes);
  assert.deepEqual(applyRelationGate(notes, 'bonded'), ['【底线】甲', '【本阶段禁用】丙']);
  const joined = applyRelationGate(notes, 'joined');
  assert.equal(joined.length, 3);
  assert.equal(joined[0], '【底线】甲');
  assert.equal(joined[2], '【本阶段禁用】丙');
});

test('两个出提示词的入口都过这道判定', () => {
  for (const file of ['npcCardLayer.ts', 'storyContext.ts']) {
    const source = readFileSync(new URL(`../src/modules/scenarioMods/${file}`, import.meta.url), 'utf8');
    assert.match(source, /applyRelationGate\([\s\S]{0,200}relationStandingFrom\(label, runtime\.acquaintances, character(?:Id|\.id)\)/, file);
  }
  const resolver = readFileSync(new URL('../src/modules/scenarioMods/characterResolver.ts', import.meta.url), 'utf8');
  assert.ok(!resolver.includes('AFTER_TURNING_POINT_RE'), '静态侧不再按总表文字判已归属');
});
