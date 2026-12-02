// 何漪莲人设卡口径（总策划 2026-12-02 15:26 代定，剧情策划按原著核对）：
// 原著里她太泉归顺后只在私下称「主子」、自称「奴婢」，对外议事一律是洛帮大当家／合作伙伴（yly.txt:45566）。
// 总表原先把「谦卑自称奴婢」写死在谈吐里，两关投影又写「甘为程宗扬奴婢」，模型在洛都公开议事也照着写。
// 私下什么时候可以称「主子／奴婢」不写在这张卡上，由人物线的拍子按存档状态给。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const HE = 'liuchao.character.he_yilian';
const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const entry = () => json('src/modules/scenarioMods/builtins/character-registry.json').characters.find(c => c.id === HE);
const OPEN_STAGES = ['lyl.taiquan_core_conflict', 'lyl.taiquan_afterfall', 'lyl.luoyang_cloud_secret', 'lyl.luoyang_coup', 'lyl.han_palace_endgame'];
const WITHHELD_STAGES = ['lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap', 'lyl.taiquan_sacred_fruit'];

test('总表：谈吐是对外口径，不再写死自称奴婢；关系按原著四步', () => {
  const p = entry().staticProfile;
  assert.match(p.speechStyle, /洛帮大当家/);
  assert.match(p.speechStyle, /合作伙伴/);
  assert.doesNotMatch(p.speechStyle, /奴婢|谦卑|发颤/);
  const relation = p.relationToProtagonist.join('；');
  for (const word of ['太泉', '对外', '洛帮大当家', '汉宫', '程郑', '燕歌行']) assert.match(relation, new RegExp(word));
  assert.doesNotMatch(relation, /后收入程宗扬内宅/);
});

test('各关投影：说明里不再有「甘为程宗扬奴婢」；露身份的五关都禁对外自称奴婢', () => {
  const projections = entry().phaseIdentities.filter(x => x.scope === 'stage-projection');
  for (const x of projections) assert.doesNotMatch(x.description, /奴婢/, x.stageId);
  for (const stageId of OPEN_STAGES) {
    const x = projections.find(y => y.stageId === stageId);
    assert.ok(x.forbidden.some(line => /对外议事或有外人在场时不得自称奴婢/.test(line)), stageId);
    assert.ok(x.forbidden.includes('不得提前写成程宗扬内宅成员'), `${stageId} 原有禁用项还在`);
  }
  assert.match(projections.find(x => x.stageId === 'lyl.luoyang_coup').description, /洛帮大当家、洛水船运合作伙伴/);
});

test('两关名册里抄的那句说明跟总表一致', () => {
  for (const stageId of ['lyl.luoyang_coup', 'lyl.taiquan_core_conflict']) {
    const inStage = json(`src/modules/scenarioMods/builtins/data/${stageId}.json`).canon.characters.find(c => c.id === HE);
    const projected = entry().phaseIdentities.find(x => x.stageId === stageId);
    assert.equal(inStage.description, projected.description, stageId);
  }
});

test('发给模型的人物卡：每一关「奴婢」「主子」只出现在禁用项里', async () => {
  const { resolveScenarioCharacters, getRegistrySpeechStyleById } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
  assert.doesNotMatch(getRegistrySpeechStyleById(HE), /奴婢/);
  for (const stageId of [...OPEN_STAGES, ...WITHHELD_STAGES]) {
    const cards = [{ id: HE, name: '何漪莲' }];
    assert.equal(resolveScenarioCharacters(cards, stageId), 1, stageId);
    const card = cards[0];
    const notes = card.profile.notes;
    const speech = notes.find(line => line.startsWith('【谈吐】'));
    assert.ok(speech, `${stageId} 有谈吐`);
    const rest = [card.description, card.role, ...notes.filter(line => !line.startsWith('【本阶段禁用】'))].join('\n');
    assert.doesNotMatch(rest, /奴婢|主子/, stageId);
    const forbidden = notes.find(line => line.startsWith('【本阶段禁用】')) || '';
    assert.equal(/不得自称奴婢/.test(forbidden), OPEN_STAGES.includes(stageId), `${stageId} 禁用项`);
  }
});
