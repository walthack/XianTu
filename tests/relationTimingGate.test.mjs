import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';

import { loadTs } from './loadTs.mjs';

const modPromise = loadTs('../src/modules/scenarioMods/characterResolver.ts');
const standingPromise = loadTs('../src/modules/scenarioMods/relationStanding.ts');
const cardPromise = loadTs('../src/modules/scenarioMods/npcCardLayer.ts');
const storyPromise = loadTs('../src/modules/scenarioMods/storyContext.ts');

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

/** 最小存档：一位人物在某关的静态还原结果＋存档里的关系标签＋相识账本。两个出提示词的入口都吃得下。 */
const saveFor = (character, stageId, { label, ledgerKind } = {}) => ({
  社交: { 关系: label === undefined ? {} : { [character.id]: { 角色ID: character.id, 名字: character.name, 好感度: 30, 与玩家关系: label } } },
  世界: { 状态: { 剧本模组: {
    modId: stageId, events: [], activeEventIds: [], completedEventIds: [], failedEventIds: [], availableEventIds: [], lockedEventIds: [],
    turn: 1, chapters: [], chronicle: [], flags: {},
    canon: { characters: [character], playerRelationships: [] },
    opening: { featuredCharacterIds: [character.id] },
    acquaintances: ledgerKind ? { [character.id]: { characterId: character.id, name: character.name, kind: ledgerKind } } : {},
  } } },
});
const saveWith = async ({ name = '孙寿', id = SUN_SHOU, stageId = 'lyg.changgan_begins', label, ledgerKind } = {}) =>
  saveFor({ ...(await resolveCharacter(name, stageId)), id, name }, stageId, { label, ledgerKind });
const cardText = async options => {
  const { readNpcCard } = await cardPromise;
  return (readNpcCard(await saveWith(options), options?.id || SUN_SHOU)?.card || []).join('\n');
};
/** 旧提示词路径里这个人的那一段（从「- 名字（」到人物正典优先级说明之前）。 */
const legacyBlock = async (save, name) => {
  const { buildScenarioStoryPrompt } = await storyPromise;
  const prompt = buildScenarioStoryPrompt(save, name);
  const start = prompt.indexOf(`- ${name}（`);
  assert.ok(start >= 0, `${name} 应在旧提示词的聚焦人物里`);
  return prompt.slice(start, prompt.indexOf('【人物正典优先级】', start));
};
const legacyText = async options => legacyBlock(await saveWith(options), options?.name || '孙寿');
/** 旧提示词里由总表静态栏位来的两行：正典备注、谈吐。（关系姿态层的「本人姿态形态」是另一份数据，不归这里管。） */
const legacyStaticLines = async options => (await legacyText(options)).split('\n').filter(line => /^  (正典备注|谈吐)：/.test(line)).join('\n');

const DATA_DIR = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));
/** 38 关按总表还原后的全部人物卡：[{ stageId, character }]。 */
const allResolved = async () => {
  const { resolveScenarioCharacters } = await modPromise;
  const stages = [
    ...readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).map(file => readJson(new URL(file, DATA_DIR))),
    readJson(new URL('../src/modules/contentPacks/packs/qin/stage-qin-xianyang.json', import.meta.url)),
  ];
  return stages.flatMap(stage => {
    const characters = structuredClone(stage.canon?.characters || []);
    resolveScenarioCharacters(characters, stage.manifest.id);
    return characters.map(character => ({ stageId: stage.manifest.id, character }));
  });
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
  // 只认明确肯定的当前名分：否定、过去、未定的说法都不算，保护照旧。
  for (const label of ['不是情人', '尚未成为侍妾', '并非侍妾', '曾是情人', '前未婚妻', '疑似情人', '名义夫妻', '想成为侍妾', '情人？', '没有收为侍婢'])
    assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'unattached', `${label}：没有肯定当前名分`);
  for (const label of ['尚未归顺', '不是下属', '曾经效忠', '假意投靠']) assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'unattached', `${label}：没有肯定已归入`);
  assert.equal(relationStandingFrom('下属，不是情人', {}, SUN_SHOU), 'unattached', '含糊时保留保护');
  assert.equal(relationStandingFrom('未婚妻', {}, SUN_SHOU), 'bonded', '「未婚妻」里的「未」不是否定');
  assert.equal(relationStandingFrom('不是情人', { [SUN_SHOU]: { characterId: SUN_SHOU, name: '孙寿', kind: 'joined' } }, SUN_SHOU), 'joined', '账本记过归入的仍算归入，但不算名分');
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
  const notes = ['【底线】甲', `${RELATION_GATE_TAG}转折前：乙，禁止提前称为后宫`, '【本阶段禁用】丙', `${RELATION_GATE_TAG}转折前：丁，禁止提前写作内宅成员`];
  assert.deepEqual(applyRelationGate(notes, 'unattached'), notes);
  assert.deepEqual(applyRelationGate(notes, 'bonded'), ['【底线】甲', '【本阶段禁用】丙']);
  const joined = applyRelationGate(notes, 'joined');
  assert.equal(joined.length, 3);
  assert.equal(joined[0], '【底线】甲');
  assert.equal(joined[2], '【本阶段禁用】丙');
});

test('否定标签不撤禁令：两个入口的最终文本都还带原禁令', async () => {
  for (const label of ['不是情人', '尚未成为侍妾']) {
    for (const text of [await cardText({ label }), await legacyText({ label })]) {
      assert.match(text, /关系身份门禁/, label);
      assert.match(text, /禁止提前称为后宫、侍妾、情人或程宗扬阵营成员/, label);
    }
  }
});

test('相识账本也只认明确肯定的归属标签', async () => {
  const { syncAcquaintanceLedger } = await loadTs('../src/modules/scenarioMods/acquaintanceLedger.ts');
  const sync = label => {
    const ledger = {};
    syncAcquaintanceLedger({ ledger, worldTurn: 1, characterNames: new Map([[SUN_SHOU, '孙寿']]), relations: { [SUN_SHOU]: { 名字: '孙寿', 与玩家关系: label } } });
    return ledger[SUN_SHOU]?.kind;
  };
  assert.equal(sync('下属'), 'joined');
  assert.equal(sync('尚未成为侍妾'), undefined);
  assert.equal(sync('不是下属'), undefined);
});

test('两个入口的最终文本：38 关每个带门禁的人物，禁令留、收窄、撤都一致，不被条数上限截掉', async () => {
  const { readNpcCard } = await cardPromise;
  const { JOINED_RELATION_GATE_NOTE } = await standingPromise;
  const gated = (await allResolved()).filter(({ character }) => (character.profile?.notes || []).some(note => note.startsWith('【关系身份门禁】')));
  assert.ok(gated.length >= 300, `带门禁的人物×关卡应有三百多个，实得 ${gated.length}`);
  const sealed = [];
  for (const { stageId, character } of gated) {
    const texts = async label => {
      const save = saveFor(character, stageId, { label });
      return [(readNpcCard(save, character.id)?.card || []).join('\n'), await legacyBlock(save, character.name)];
    };
    const at = `${character.name}@${stageId}`;
    const [card, legacy] = await texts('旧识');
    // 封口人物（身份未揭露）两个入口都只给一行表面身份，不发任何备注。
    if (!card.includes('阶段门：') && !legacy.includes('正典备注：')) { sealed.push(at); continue; }
    const original = character.profile.notes.find(note => note.startsWith('【关系身份门禁】')).slice(0, 60);
    for (const [entry, text] of [['人物卡', card], ['旧提示词', legacy]]) assert.ok(text.includes(original), `${at} ${entry}：未归入应带原禁令`);
    const namesStanding = /后宫|侍妾|妾室|情人|内宅|阵营|从属|归属|共侍/.test(character.profile.notes.filter(note => note.startsWith('【关系身份门禁】')).join(''));
    for (const [entry, text] of [['人物卡', ...(await texts('下属')).slice(0, 1)], ['旧提示词', ...(await texts('下属')).slice(1)]]) {
      assert.match(text, /关系身份门禁/, `${at} ${entry}：已归入仍有门禁`);
      if (namesStanding) assert.ok(text.includes(JOINED_RELATION_GATE_NOTE), `${at} ${entry}：已归入应换收窄版`);
    }
    for (const [entry, text] of [['人物卡', ...(await texts('侍妾')).slice(0, 1)], ['旧提示词', ...(await texts('侍妾')).slice(1)]]) {
      if (namesStanding) assert.ok(!text.includes('后宫、侍妾、情人'), `${at} ${entry}：名分已确立应撤掉名分禁令`);
    }
  }
  assert.ok(sealed.length < gated.length / 4, `封口人物不该占多数：${sealed.length}/${gated.length}`);
});

test('本关没有相位投影的人物：两个入口都带门禁，不泄漏「转折后才可写入」', async () => {
  // 云如瑶在灞桥没有相位，原先整条关系链被写成【阶段身份】，人物卡无门禁、旧提示词带出 allowed-after-turning-point。
  const stageId = 'lyg.changgan_begins';
  const character = { ...(await resolveCharacter('云如瑶', stageId)), id: 'liuchao.character.yun_ru_yao', name: '云如瑶' };
  const notes = character.profile.notes.join('\n');
  assert.match(notes, /【关系身份门禁】/);
  assert.ok(!notes.includes('allowed-after-turning-point') && !notes.includes('才可写入') && !notes.includes('forbid-final-state'), '关系转折两条不当阶段身份发');
  const { readNpcCard } = await cardPromise;
  for (const label of ['旧识', undefined]) {
    const save = saveFor(character, stageId, { label });
    const card = (readNpcCard(save, character.id)?.card || []).join('\n');
    const legacy = await legacyBlock(save, '云如瑶');
    for (const text of [card, legacy]) {
      assert.match(text, /关系身份门禁/);
      assert.ok(!text.includes('allowed-after-turning-point') && !text.includes('才可写入'), '未来分支不得进提示词');
    }
  }
  const all = await allResolved();
  const leaked = all.filter(({ character: c }) => (c.profile?.notes || []).some(note => /allowed-after-turning-point|才可写入/.test(note)));
  assert.deepEqual(leaked.map(({ stageId: at, character: c }) => `${c.name}@${at}`), []);
});

test('称呼、目标等静态备注：关系没到那一步的分句不发，到了才发', async () => {
  const stageId = 'lyg.changgan_begins';
  // 孙寿在灞桥的预填关系是「虚与委蛇」
  const sunShou = await legacyStaticLines({ label: '虚与委蛇' });
  assert.ok(!/老公|夫君大人|取悦主人|完全服从主人/.test(sunShou), sunShou.match(/.{0,30}(老公|夫君大人|取悦主人|完全服从主人).{0,30}/)?.[0]);
  assert.match(sunShou, /被称‘孙寿’、‘寿儿’/, '与关系无关的称呼还在');
  const sunShouJoined = await legacyStaticLines({ label: '下属' });
  assert.match(sunShouJoined, /取悦主人，获得庇护/, '归入后从属类分句恢复');
  assert.ok(!/老公|夫君大人/.test(sunShouJoined), '名分未确立，亲密称呼仍不发');
  assert.match(await legacyStaticLines({ label: '侍妾' }), /对程宗扬称‘老公’、‘夫君大人’/, '名分确立后原样发');
  // 泉玉姬在灞桥的预填关系是「主从」
  const quan = { name: '泉玉姬', id: 'liuchao.character.quan_yu_ji', stageId };
  const quanJoined = await legacyStaticLines({ ...quan, label: '主从' });
  assert.ok(!quanJoined.includes('成为其性奴和探子，忠诚为主人服务'), '主从不等于性奴');
  assert.match(quanJoined, /对程宗扬：主银/);
  const quanStranger = await legacyStaticLines({ ...quan, label: '旧识' });
  assert.ok(!/主银|自称奴婢|魂丹被程宗扬所得/.test(quanStranger), '未归入时从属类分句也不发');
  // 人物卡这一路只带底线和谈吐补位，同样过这道判定
  const { readNpcCard } = await cardPromise;
  const cardOf = async label => readNpcCard(await saveWith({ ...quan, label }), quan.id);
  assert.ok(!(await cardOf('旧识')).speechStyle?.includes('自称奴婢'));
  assert.match((await cardOf('主从')).speechStyle, /自称奴婢/);
});

test('分句清单逐字对得上总表还原结果，清单外的备注一字不动', async () => {
  const clauses = readJson(new URL('../src/modules/scenarioMods/relationGatedClauses.json', import.meta.url));
  const { applyRelationGate, gateRelationClauses } = await standingPromise;
  const { getRegistrySpeechStyleById } = await modPromise;
  const all = await allResolved();
  for (const tier of ['joined', 'bonded']) {
    for (const [id, list] of Object.entries(clauses[tier])) {
      const mine = all.filter(({ character }) => character.id === id);
      assert.ok(mine.length, `${id} 不在任何关卡名单里`);
      const have = new Set(mine.flatMap(({ character }) => [
        ...(character.profile?.notes || []).filter(note => clauses.tags.some(tag => note.startsWith(tag))).flatMap(note => note.slice(note.indexOf('】') + 1).split('；')),
        ...getRegistrySpeechStyleById(id).split('；'),
      ]).map(clause => clause.trim()));
      for (const clause of list) assert.ok(have.has(clause), `${id}：总表里已没有这一句，清单要跟着改——${clause}`);
    }
  }
  const listed = new Set([...Object.keys(clauses.joined), ...Object.keys(clauses.bonded)]);
  for (const { character } of all) {
    const notes = character.profile?.notes || [];
    assert.deepEqual(applyRelationGate(notes, 'bonded', character.id), notes.filter(note => !note.startsWith('【关系身份门禁】') || !/后宫|侍妾|妾室|情人|内宅|阵营|从属|归属|共侍/.test(note)));
    if (listed.has(character.id)) continue;
    assert.deepEqual(applyRelationGate(notes, 'unattached', character.id), notes, `${character.name} 不在清单里，备注应原样`);
  }
  assert.equal(gateRelationClauses('甲；乙', 'unattached', undefined), '甲；乙');
});

test('非名分类的身份限制一直留着（萧氏「禁止写作程宗扬义母」）', async () => {
  const { applyRelationGate, RELATION_GATE_TAG } = await standingPromise;
  const note = `${RELATION_GATE_TAG}某章前：唐国太后；禁止写作程宗扬义母或程宗扬所致前置受害`;
  for (const standing of ['unattached', 'joined', 'bonded']) assert.deepEqual(applyRelationGate([note], standing), [note], standing);
  const resolver = readFileSync(new URL('../src/modules/scenarioMods/characterResolver.ts', import.meta.url), 'utf8');
  assert.ok(!resolver.includes('AFTER_TURNING_POINT_RE'), '静态侧不再按总表文字判已归属');
});
