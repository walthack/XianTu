import { confirmedReceipt } from './relationReceiptFixture.mjs';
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

/**
 * 名分确认＝关系标签＋确认回执（PR #293 复审 P1-3，裁定簿 #261）：没有回执的名分标签原文留着，但不算名分确立。
 * 这里的测试管的是「关系到了哪一档，提示词放什么」，所以给存档里现有的关系标签逐个补上回执；回执本身的规矩在 relationReviewR1.test.mjs。
 */
const confirmTitles = save => {
  save.世界.状态.剧本模组.lineRelationLabels = Object.fromEntries(Object.entries(save.社交.关系).filter(([, npc]) => npc?.与玩家关系)
    .map(([key, npc]) => [npc.角色ID || key, confirmedReceipt(save.世界.状态.剧本模组, npc.角色ID || key, npc.与玩家关系)]));
  return save;
};
/** 最小存档：一位人物在某关的静态还原结果＋存档里的关系标签（带确认回执）＋相识账本。两个出提示词的入口都吃得下。 */
const saveFor = (character, stageId, { label, ledgerKind } = {}) => confirmTitles({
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
/** 旧提示词里由总表静态栏位来的两行：正典备注、谈吐。（关系姿态层的「本人姿态形态」过同一道判定，见文末整段提示词的断言。） */
const legacyStaticLines = async options => (await legacyText(options)).split('\n').filter(line => /^  (正典备注|谈吐)：/.test(line)).join('\n');

const DATA_DIR = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const readJson = url => JSON.parse(readFileSync(url, 'utf8'));
/** 人物包里这个人的「本人姿态形态」各行（关系姿态层发的另一份静态文字）。 */
const STANCE_LINES = id => readJson(new URL('../src/modules/contentPacks/packs/characters/profiles.json', import.meta.url)).stance
  .filter(entry => entry.entities.some(entity => entity.id === id))
  .flatMap(entry => [...entry.constant, ...Object.values(entry.bands).flat()]);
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
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  const { getRegistryIdByName } = await modPromise;
  /** 这个人亲密档案的各行（清单里也登记了几句：吕雉的既成从属、阮香凝的称呼）。 */
  const intimacyLines = id => INTIMACY_PROFILES.filter(profile => getRegistryIdByName(profile.names[0]) === id)
    .flatMap(profile => [...profile.hardLimits, ...profile.preferences, ...(profile.tiers || []).flatMap(tier => tier.reveals)]);
  for (const tier of ['joined', 'bonded']) {
    for (const [id, list] of Object.entries(clauses[tier])) {
      const mine = all.filter(({ character }) => character.id === id);
      assert.ok(mine.length, `${id} 不在任何关卡名单里`);
      const have = new Set(mine.flatMap(({ character }) => [
        ...(character.profile?.notes || []).flatMap(note => note.slice(note.indexOf('】') + 1).split('；')),
        ...getRegistrySpeechStyleById(id).split('；'),
        ...STANCE_LINES(id).flatMap(line => line.split('；')),
        ...intimacyLines(id).flatMap(line => [...line.split('；'), ...line.split(/[；，]/)]),
      ]).map(clause => clause.trim()));
      for (const clause of list) assert.ok(have.has(clause), `${id}：总表里已没有这一句，清单要跟着改——${clause}`);
    }
  }
  const { relationTermTier } = await standingPromise;
  const listed = new Set([...Object.keys(clauses.joined), ...Object.keys(clauses.bonded)]);
  for (const { character } of all) {
    const notes = character.profile?.notes || [];
    assert.deepEqual(applyRelationGate(notes, 'bonded', character.id), notes.filter(note => !note.startsWith('【关系身份门禁】') || !/后宫|侍妾|妾室|情人|内宅|阵营|从属|归属|共侍/.test(note)));
    if (listed.has(character.id)) continue;
    // 不在清单里的人：只有按内容判出称呼、名分的备注会变，其余一字不动、顺序不变。
    const plain = notes.filter(note => !relationTermTier(note));
    assert.deepEqual(applyRelationGate(notes, 'unattached', character.id).filter(note => plain.includes(note)), plain, `${character.name} 与名分无关的备注应原样`);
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

// ── PR #286 第 2 轮复审 B2：关系标签改白名单判定 ──────────────────────────────

/** 只是包含关系字样、或带否定／过去／未定说法的标签：一律认不出，保护照旧。 */
const UNCONFIRMED_LABELS = [
  '知情人', '拒绝成为侍妾', '尚未成为侍妾', '旧识', '不是情人', '前未婚妻', '同行伴侣', '梦中情人（已破灭）', '性伴侣',
  '并非侍妾', '曾是情人', '疑似情人', '名义夫妻', '想成为侍妾', '情人？', '没有收为侍婢', '侍妾（拒绝）', '情人/已分手', '已故道侣',
  '不肯做下属', '拒绝归顺', '尚未归顺', '不是下属', '曾经效忠', '假意投靠', '下属（已叛逃）', '心腹大患', '知情人/下属的仇家',
];

test('B2 白名单：认不出的标签不算名分也不算归入，相识账本不记 joined', async () => {
  const { relationStandingFrom } = await standingPromise;
  const { syncAcquaintanceLedger, affirmsRelation, JOINED_RELATION_RE, INTIMATE_TITLE_RE } = await loadTs('../src/modules/scenarioMods/acquaintanceLedger.ts');
  const sync = label => {
    const ledger = {};
    syncAcquaintanceLedger({ ledger, worldTurn: 1, characterNames: new Map([[SUN_SHOU, '孙寿']]), relations: { [SUN_SHOU]: { 名字: '孙寿', 与玩家关系: label } } });
    return ledger[SUN_SHOU]?.kind;
  };
  for (const label of UNCONFIRMED_LABELS) {
    assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'unattached', `${label}：直接读取`);
    assert.equal(sync(label), undefined, `${label}：相识账本不得记 joined`);
    assert.equal(affirmsRelation(label, JOINED_RELATION_RE) || affirmsRelation(label, INTIMATE_TITLE_RE), false, label);
  }
  // 「下属」是明确的归属：账本记 joined，但只到「已归入」——门禁换收窄版，名分照样不许写，永远到不了 bonded。
  for (const label of ['下属', '属下', '主仆', '主从', '主从（下属）', '下属/情报来源', '主仆（命令关系）', '同僚（程宗扬属下）', '投靠为主仆', '阉奴属下', '效忠', '程宗扬的心腹']) {
    assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'joined', label);
    assert.equal(sync(label), 'joined', label);
  }
  // 明确肯定的当前名分：有效关系标签（有确认回执）直接读取 bonded。
  const bondedLabels = ['侍妾', '情人', '未婚妻', '道侣', '伴侣', '程宗扬的侍婢', '内宅侍婢', '后宫侍妾', '主角的情人', '侍妾/下属', '侍妾（内宅）'];
  for (const label of bondedLabels) assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'bonded', label);
  // 两侧同一口径：账本按标签记了 joined 的，直接读取不会还是「未归入」（原先「同行伴侣」账本记 joined、直接读取不算）。
  for (const label of [...UNCONFIRMED_LABELS, ...bondedLabels, '下属', '主仆'])
    if (sync(label) === 'joined') assert.notEqual(relationStandingFrom(label, {}, SUN_SHOU), 'unattached', `${label}：两侧口径须一致`);
  // 账本同步看不到确认回执，不凭名分词记「已归入」（PR #293 复审 P1-3，裁定簿 #261）；标签里另有归属词的照记。
  for (const label of bondedLabels) assert.equal(sync(label), label === '侍妾/下属' ? 'joined' : undefined, `${label}：账本同步`);
  assert.equal(sync('同行伴侣'), undefined);
});

test('B2 白名单：内置关卡预填的玩家关系，含归属字样的逐条有定论', async () => {
  const { relationStandingFrom } = await standingPromise;
  const { JOINED_RELATION_RE, INTIMATE_TITLE_RE } = await loadTs('../src/modules/scenarioMods/acquaintanceLedger.ts');
  const stages = [
    ...readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).map(file => readJson(new URL(file, DATA_DIR))),
    readJson(new URL('../src/modules/contentPacks/packs/qin/stage-qin-xianyang.json', import.meta.url)),
  ];
  const labels = [...new Set(stages.flatMap(stage => (stage.canon?.playerRelationships || []).map(item => String(item.relation || ''))))]
    .filter(label => JOINED_RELATION_RE.test(label) || INTIMATE_TITLE_RE.test(label));
  assert.ok(labels.length >= 10, `预填关系里含归属字样的标签应有十来种，实得 ${labels.length}`);
  // 预填关系不写名分（R-087）：没有一条是 bonded；含字样而不算归入的只有「同行伴侣」。
  const standing = Object.fromEntries(labels.map(label => [label, relationStandingFrom(label, {}, SUN_SHOU)]));
  assert.deepEqual(Object.entries(standing).filter(([, value]) => value === 'bonded'), []);
  assert.deepEqual(Object.keys(standing).filter(label => standing[label] === 'unattached'), ['同行伴侣']);
});

test('B2 白名单：认不出的标签，两个入口 38 关的门禁一条不少、专属分句一句不放', async () => {
  const { readNpcCard } = await cardPromise;
  const clauses = readJson(new URL('../src/modules/scenarioMods/relationGatedClauses.json', import.meta.url));
  const gated = (await allResolved()).filter(({ character }) => (character.profile?.notes || []).some(note => note.startsWith('【关系身份门禁】')));
  /** 两个入口各自的门禁行（人物卡「阶段门：」、旧提示词「  阶段门：」）。 */
  const gateLines = async save => [(readNpcCard(save, character(save).id)?.card || []).join('\n'), await legacyBlock(save, character(save).name)]
    .map(text => text.split('\n').filter(line => /^\s*阶段门：/.test(line)).join('\n'));
  const character = save => save.世界.状态.剧本模组.canon.characters[0];
  const counts = {};
  for (const { stageId, character: who } of gated) {
    const expected = await gateLines(saveFor(who, stageId, { label: '旧识' }));
    const held = [...(clauses.joined[who.id] || []), ...(clauses.bonded[who.id] || [])];
    for (const label of ['知情人', '拒绝成为侍妾', '同行伴侣']) {
      const save = saveFor(who, stageId, { label });
      assert.deepEqual(await gateLines(save), expected, `${who.name}@${stageId}「${label}」：门禁行应与「旧识」逐字相同`);
      const texts = [JSON.stringify(readNpcCard(save, who.id)), await legacyBlock(save, who.name)];
      const base = saveFor(who, stageId, { label: '旧识' });
      const baseTexts = [JSON.stringify(readNpcCard(base, who.id)), await legacyBlock(base, who.name)];
      for (const clause of held) texts.forEach((text, index) => assert.equal(text.split(clause).length, baseTexts[index].split(clause).length, `${who.name}@${stageId}「${label}」放出了专属分句：${clause}`));
      counts[label] = (counts[label] || 0) + 1;
    }
  }
  assert.ok(Object.values(counts).every(count => count === gated.length && count >= 300), JSON.stringify(counts));
  for (const label of ['知情人', '拒绝成为侍妾']) {
    for (const text of [await cardText({ label }), await legacyText({ label })]) {
      assert.match(text, /禁止提前称为后宫、侍妾、情人或程宗扬阵营成员/, label);
      assert.doesNotMatch(text, /老公|夫君/, label);
    }
  }
});

// ── PR #286 第 2 轮复审 B1：整段最终提示词不得出现未确认的亲密称呼 ──────────────────

const ZHAO_FEIYAN = 'liuchao.character.zhao_feiyan';
const ZHAO_HE_DE = 'liuchao.character.zhao_he_de';
const INTIMATE_ADDRESS_RE = /夫君|老公|好哥哥/;
let enginePromise;
const QIN_STAGE_URL = new URL('../src/modules/contentPacks/packs/qin/stage-qin-xianyang.json', import.meta.url);
const QIN_STAGE_ID = 'lyg.qin_xianyang';
/** 真实开档：关卡文件按内置装载顺序处理（内容包覆盖 → 实体解析 → 总表还原人物卡，同 builtins/index.ts）→ 严格初始化 → 存档（完整当关名单和预填关系）。 */
const openStage = async stageId => {
  enginePromise ||= Promise.all([
    loadTs('../src/utils/dataRepair.ts'),
    loadTs('../src/modules/scenarioMods/strictInitializer.ts'),
    loadTs('../src/modules/scenarioMods/legacyNarratorPacket.ts'),
    loadTs('../src/modules/scenarioMods/absenceVariants.ts'),
    loadTs('../src/modules/contentPacks/index.ts'),
    loadTs('../src/modules/scenarioMods/entityCatalog.ts'),
    modPromise,
  ]);
  const [{ createMinimalSaveDataV3 }, { buildStrictScenarioInitialization, applyStrictScenarioInitializationToSave }, packet, { mountAbsenceActionsOnMod }, { applyContentPackOverlays }, { resolveScenarioContent }, { resolveScenarioCharacters }] = await enginePromise;
  const mod = mountAbsenceActionsOnMod(resolveScenarioContent(applyContentPackOverlays(readJson(stageId === QIN_STAGE_ID ? QIN_STAGE_URL : new URL(`${stageId}.json`, DATA_DIR)))));
  resolveScenarioCharacters(mod.canon.characters, mod.manifest.id);
  const save = applyStrictScenarioInitializationToSave(createMinimalSaveDataV3(), buildStrictScenarioInitialization(mod));
  save.角色.身份.名字 = '程宗扬';
  return { save, packet };
};
const relationOf = (save, id) => Object.values(save.社交.关系).find(item => item.角色ID === id);
/** 模块演出路径的最终提示词：场景取人 → 称谓投影 → 人物卡 → 组装；返回 [普通, 压缩]。 */
const modulePrompts = (packet, save, eventId) => {
  const event = save.世界.状态.剧本模组.events.find(item => item.id === eventId);
  const action = event.playerCompletionContract.actions[0];
  const capsule = packet.readLocalMemoryCapsule(save, { source: 'event_engine', eventId, actionId: action.id, actionText: action.actionText, playerLine: action.actionText, outcomeText: action.outcomeText.success, timeCost: 1 });
  const scene = { location: capsule.location, present: capsule.presentNames, presentActors: capsule.presentActors, 固定事实: capsule.facts, recentNarrative: capsule.recentNarrative };
  const normal = packet.buildCompactModuleNarrativePrompt('指令', scene, ['上一轮摘录']);
  const compact = packet.buildCompactModuleNarrativePrompt('指令', scene, ['上一轮摘录'], 200);
  assert.equal(normal.compacted, false);
  assert.equal(compact.compacted, true);
  // 编译后的 legacy packet（同一拍、同一份在场人物数据）：系统提示词＋数据包
  const compiled = packet.compileLegacyNarratorPacket(save, { selection: { source: 'event_engine', eventId, actionId: action.id, actionText: action.actionText }, playerLine: action.actionText, outcomeText: action.outcomeText.success, compactState: {} }, '', '', '');
  return { capsule, texts: [normal.system, compact.system], packetText: `${compiled.systemPrompt}\n${JSON.stringify(compiled.packet)}` };
};

test('B1 汉宫事件 emperor_death_spreads：赵飞燕、赵合德名分未确认时，普通和压缩提示词都不发「夫君」', async () => {
  const stageId = 'lyl.han_palace_endgame';
  const eventId = 'lyl.event.emperor_death_spreads';
  const { save, packet } = await openStage(stageId);
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  assert.equal(relationOf(save, ZHAO_FEIYAN).与玩家关系, '坚定盟友', '预填关系');
  assert.equal(relationOf(save, ZHAO_HE_DE).与玩家关系, '保护者/同盟', '预填关系');

  const { capsule, texts } = modulePrompts(packet, save, eventId);
  for (const [id, name] of [[ZHAO_FEIYAN, '赵飞燕'], [ZHAO_HE_DE, '赵合德']]) {
    const actor = capsule.presentActors.find(item => item.characterId === id);
    assert.ok(actor, `${name} 应在场`);
    assert.doesNotMatch(actor.称呼.对主角, INTIMATE_ADDRESS_RE, `${name} 的场景称呼`);
    assert.doesNotMatch(JSON.stringify(readNpcCard(save, id)), INTIMATE_ADDRESS_RE, `${name} 的人物卡`);
    assert.doesNotMatch(buildScenarioStoryPrompt(save, name), INTIMATE_ADDRESS_RE, `${name} 的旧提示词整段`);
  }
  for (const [kind, text] of [['普通', texts[0]], ['压缩', texts[1]]]) {
    assert.match(text, /赵飞燕/, kind);
    assert.match(text, /赵合德/, kind);
    assert.doesNotMatch(text, INTIMATE_ADDRESS_RE, `${kind}提示词：${text.match(/.{0,40}(?:夫君|老公|好哥哥).{0,20}/)?.[0]}`);
  }
  // 认不出的标签同样不放
  for (const label of ['知情人', '拒绝成为侍妾']) {
    const other = structuredClone(save);
    for (const id of [ZHAO_FEIYAN, ZHAO_HE_DE]) relationOf(other, id).与玩家关系 = label;
    for (const text of modulePrompts(packet, other, eventId).texts) assert.doesNotMatch(text, INTIMATE_ADDRESS_RE, label);
  }

  // 名分确认后（存档关系标签写明），称呼照常出现
  const bonded = structuredClone(save);
  for (const id of [ZHAO_FEIYAN, ZHAO_HE_DE]) relationOf(bonded, id).与玩家关系 = '侍妾'; confirmTitles(bonded);
  const after = modulePrompts(packet, bonded, eventId);
  assert.match(after.capsule.presentActors.find(item => item.characterId === ZHAO_FEIYAN).称呼.对主角, /对程宗扬称‘夫君’/);
  assert.match(after.capsule.presentActors.find(item => item.characterId === ZHAO_HE_DE).称呼.对主角, /对程宗扬称‘好哥哥’、‘夫君’/);
  for (const [kind, text] of [['普通', after.texts[0]], ['压缩', after.texts[1]]]) {
    assert.match(text, /对程宗扬称‘夫君’/, `${kind}提示词：名分确立后赵飞燕的称呼照发`);
    assert.match(text, /对程宗扬称‘好哥哥’、‘夫君’/, `${kind}提示词：名分确立后赵合德的称呼照发`);
  }
});

test('B1 孙寿：她所在各关按预填关系开档，两个入口整段提示词都不发「老公」；名分确认后才发', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const stageIds = readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).map(file => readJson(new URL(file, DATA_DIR)))
    .filter(stage => (stage.canon?.characters || []).some(character => character.id === SUN_SHOU)).map(stage => stage.manifest.id);
  assert.equal(stageIds.length, 9, `孙寿所在关卡：${stageIds.join('、')}`);
  const labels = new Set();
  for (const stageId of stageIds) {
    const { save } = await openStage(stageId);
    const record = relationOf(save, SUN_SHOU);
    assert.ok(record, `${stageId}：孙寿应有预填关系`);
    labels.add(record.与玩家关系);
    const entries = target => [['人物卡', JSON.stringify(readNpcCard(target, SUN_SHOU))], ['旧提示词', buildScenarioStoryPrompt(target, '孙寿')]];
    for (const [entry, text] of entries(save)) {
      assert.match(text, /孙寿·本人姿态形态/, `${stageId} ${entry}：姿态层在`);
      assert.match(text, /毫无风骨、无自主意志/, `${stageId} ${entry}：与关系无关的本色还在`);
      assert.doesNotMatch(text, /老公|夫君/, `${stageId} ${entry}「${record.与玩家关系}」：${text.match(/.{0,40}(?:老公|夫君).{0,20}/)?.[0]}`);
    }
    for (const label of ['知情人', '拒绝成为侍妾', '下属']) {
      const other = structuredClone(save);
      relationOf(other, SUN_SHOU).与玩家关系 = label;
      for (const [entry, text] of entries(other)) assert.doesNotMatch(text, /老公|夫君/, `${stageId} ${entry}「${label}」`);
    }
    const bonded = structuredClone(save);
    relationOf(bonded, SUN_SHOU).与玩家关系 = '侍妾'; confirmTitles(bonded);
    for (const [entry, text] of entries(bonded)) assert.match(text, /对主角撒娇用「寿儿」「老公」等淫昵称呼/, `${stageId} ${entry}：名分确立后姿态层原样发`);
  }
  assert.deepEqual([...labels].sort(), ['主仆', '救命恩人与被救者', '虚与委蛇'].sort(), '九关的预填关系');

  // 模块演出路径：孙寿在场的拍（定陶 s01_09；在场名额只有 3 个，这里把同场的人收到只剩她），普通和压缩提示词
  const { save, packet } = await openStage('lyg.dingtao_beijing');
  const eventId = 'lyg.event.s01_09';
  const event = save.世界.状态.剧本模组.events.find(item => item.id === eventId);
  assert.ok(event.relatedCharacterIds.includes(SUN_SHOU), '这一拍本来就有孙寿');
  event.relatedCharacterIds = ['liuchao.character.cheng_zongyang', SUN_SHOU];
  assert.equal(relationOf(save, SUN_SHOU).与玩家关系, '主仆', '定陶预填关系：已归入，名分未确认');
  for (const label of ['主仆', '虚与委蛇', '知情人', '拒绝成为侍妾']) {
    const other = structuredClone(save);
    relationOf(other, SUN_SHOU).与玩家关系 = label;
    const { capsule, texts } = modulePrompts(packet, other, eventId);
    assert.ok(capsule.presentActors.find(item => item.characterId === SUN_SHOU)?.card?.length, '孙寿应在场并带人物卡');
    for (const text of texts) {
      assert.match(text, /孙寿·本人姿态形态/, label);
      assert.doesNotMatch(text, /老公|夫君/, `${label}：${text.match(/.{0,40}(?:老公|夫君).{0,20}/)?.[0]}`);
    }
  }
  const bonded = structuredClone(save);
  relationOf(bonded, SUN_SHOU).与玩家关系 = '侍妾'; confirmTitles(bonded);
  for (const text of modulePrompts(packet, bonded, eventId).texts) {
    assert.match(text, /对主角撒娇用「寿儿」「老公」等淫昵称呼/, '名分确立后姿态层原样发');
    assert.match(text, /对程宗扬称‘老公’、‘夫君大人’/, '名分确立后场景称呼原样发');
  }
});

// ── PR #286 第 4 步（第 3 轮复审 B1-1～B1-4）：门禁按内容判，全员、全别名过整段最终提示词 ──────────

const CLAUSE_FILE = readJson(new URL('../src/modules/scenarioMods/relationGatedClauses.json', import.meta.url));
/** 要等关系确立才成立的称呼和名分（与 relationStanding.ts 的 BONDED_TERM_RE／JOINED_TERM_RE 同表；测试里另写一份，改一边不改另一边会被下面的断言抓到）。 */
const TITLE_RE = /老公|夫君|性奴|侍妾|正妻|小妾|妻妾|妾室|姬妾|内眷|后宫|情人|禁脔|主人|主子|主银|认主/g;
const NEGATION_RE = /尚未|未曾|不是|并非|而非|不得|不当|禁止/;
/**
 * 白名单：整段提示词里允许出现上述字样的原文，逐项写明依据。字样带否定的保护句、【关系身份门禁】【本阶段禁用】禁令本身不在此列（下面按结构跳过）。
 * 门禁清单里登记的例外（relationGatedClauses.json 的 exemptClauses，每句自带依据）并入同一张表。
 */
const REGISTRY = readJson(new URL('../src/modules/scenarioMods/builtins/character-registry.json', import.meta.url)).characters;
const idOf = name => {
  const hit = REGISTRY.filter(entry => entry.canonicalName === name);
  assert.equal(hit.length, 1, `总表里叫「${name}」的应恰有一人`);
  return hit[0].id;
};
/**
 * 白名单逐项限定是谁的文字（who：这句话写在谁的卡、谁的关系上），只在这个人在当关名单里时才放；
 * prefilled 的只在按预填关系开档时才放（存档关系改掉以后，预填的那句不该再出现）。不做全文无差别替换。
 * 黛绮丝「主人/忠诚仆从」、曹季兴「为主子效命」不在白名单里：用户 2026-12-25 定「仆从不是啥亲密关系」，
 * 这两条预填关系按已归入（joined）算，归属称呼本来就该发，不需要豁免；同屏不矛盾由下面 B4-3 的测试直接断言。
 */
const ALLOWED = [
  // 规则库 R-087 第 4 条例外：小紫是开局前既定、不依赖玩家选择的关系（用户 2026-12-25 交办点名保留），她的备注和亲密档案硬约束不过门禁。
  { text: '喜欢观察并调教其他后宫成员，尤其是卓云君。', who: ['小紫'], why: 'R-087 例外·小紫【备注】' },
  { text: '以及主动观察、引荐并调教其他后宫成员（尤以卓云君为最）。', who: ['小紫'], why: 'R-087 例外·小紫亲密档案硬约束' },
  // 「主人」是东家、物主，不是称呼
  { text: '白湖商馆主人', who: ['苏妲己'], why: '苏妲己的客观身份：商馆东家' },
  { text: '白湖商馆女主人', who: ['苏妲己'], why: '苏妲己的客观身份：商馆东家' },
  { text: '村落主人', who: ['殇侯'], why: '殇侯的客观身份：村落之主' },
  { text: '隐秘村落的年长主人', who: ['殇侯'], why: '殇侯的客观身份：村落之主' },
  // NPC 之间的关系、别人的名分，与主角无关（裁定 #256 ①保留）
  { text: '主人与侍卫长', who: ['苏妲己', '凝羽'], why: '苏妲己与凝羽：开局前既定的 NPC 主从' },
  { text: '小紫与尹馥兰的关系：主人', who: ['尹馥兰'], why: '尹馥兰与小紫：NPC 之间的主从（#287 起关系行的写法；整句匹配，不放宽「主人」一词）' },
  { text: '梦中情人（已破灭）', who: ['袁天罡'], why: '袁天罡对杨玉环：NPC 之间的关系' },
  { text: '武穆王姬妾', who: ['碧姬'], why: '碧姬在星月湖的旧身份：岳帅的姬妾' },
  { text: '岳帅（岳鸟人）妻妾', who: ['碧姬'], why: '碧姬的身份概括：岳帅的妻妾，开局前既定' },
  { text: '襄邑侯正妻', who: ['孙寿'], why: '孙寿在吕氏的身份：吕冀之妻' },
  { text: '岳帅姬妾', who: ['云苍峰'], why: '云苍峰的共同记忆：谢艺找的是岳帅的姬妾' },
  { text: '韦太后宫女', who: [], why: '不是名分：「韦太后」＋「宫女」连读出的「后宫」' },
  // 关卡预填的玩家关系：只写客观归属，不是亲密名分（R-087 核心规则；逐条定论见上面「B2 白名单：内置关卡预填的玩家关系」）
  { text: '契约主人（程宗扬受其契约约束）', who: ['苏妲己'], prefilled: true, why: '苏妲己是主角的契约主人，开局既定，方向是她对主角' },
  // 关卡静态卡 description 写的当关客观身份：主角的直属军士、护卫，非亲密名分（R-087 核心规则准许；静态卡由 staticCardsNoIntimateTitles 管）
  { text: '却是主子最锋利的爪牙', who: ['吴三桂'], why: '吴三桂：星月湖大营程宗扬直属军士' },
  { text: '偏又对主人言听计从', who: ['青面兽'], why: '青面兽：兽蛮护卫' },
  { text: '随时准备为主人撕碎所有敌', who: ['金兀术'], why: '金兀术：兽蛮武士' },
].map(item => ({ ...item, ids: item.who.map(idOf) }))
  .concat(CLAUSE_FILE.exemptClauses.map(item => ({ text: item.clause, ids: [item.id], why: `门禁清单例外（${item.id}）：${item.why}` })));
/**
 * 整段文字里未确认名分时不该出现的句子：去掉白名单原文和禁令行后，仍肯定地写了称呼或名分的分句。
 * cast：这段文字涉及的人物 id（当关名单，或单人存档里的那一个人）；白名单只放其中人物名下的条目。prefilled：是否按预填关系开档。
 */
const titleLeaks = (text, { cast = [], prefilled = false, terms = TITLE_RE } = {}) => {
  // 「关系标签「…」」是存档自己的标签回显，不是静态文字
  let rest = String(text).replace(/\\n/g, '\n').replace(/关系标签「[^」]*」/g, '');
  for (const item of ALLOWED) {
    if (item.prefilled && !prefilled) continue;
    if (item.ids.length && !item.ids.some(id => cast.includes(id))) continue;
    rest = rest.split(item.text).join('');
  }
  return rest.split(/[；\n]/)
    .filter(clause => !/【关系身份门禁】|【本阶段禁用】/.test(clause))
    .filter(clause => [...clause.matchAll(new RegExp(terms.source, 'g'))].some(match => !NEGATION_RE.test(clause.slice(0, match.index))))
    .map(clause => clause.trim().slice(0, 160));
};
const castOf = save => save.世界.状态.剧本模组.canon.characters.map(character => character.id);
const PLAYER_ID = 'liuchao.character.cheng_zongyang';
const stageIdsAll = () => readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).map(file => file.replace(/\.json$/, ''));
/** 38 关：37 个内置关卡加秦国内容包。 */
const stageIdsWithPacks = () => [...stageIdsAll(), QIN_STAGE_ID];
/** 把这一关所有人的关系改成同一个标签（没有关系记录的补一条），相识账本清空。 */
const relabelAll = (save, label) => {
  const runtime = save.世界.状态.剧本模组;
  runtime.acquaintances = {};
  const cast = runtime.canon.characters.filter(character => character.id !== PLAYER_ID);
  for (const character of cast) {
    let record = relationOf(save, character.id);
    if (!record) save.社交.关系[character.name] = record = { 角色ID: character.id, 名字: character.name, 好感度: 0 };
    record.与玩家关系 = label;
  }
  confirmTitles(save);
  return cast;
};
/**
 * 模块演出路径：把一拍的同场人物收到只剩主角和这个人（在场名额有限），返回 [普通, 压缩] 提示词，另带 packetText（编译后的 legacy packet）、
 * carded（人物卡是否进了提示词）。逐拍试，优先取带上人物卡的那一拍；哪一拍都进不了场的返回 undefined（生产取人逻辑本来就不让进：未登场、已离场、身份未揭示）。
 */
const modulePromptsFor = (packet, save, characterId) => {
  let present;
  for (const { id } of save.世界.状态.剧本模组.events.filter(item => item.playerCompletionContract?.actions?.length)) {
    const copy = structuredClone(save);
    copy.世界.状态.剧本模组.events.find(item => item.id === id).relatedCharacterIds = [PLAYER_ID, characterId];
    const { capsule, texts, packetText } = modulePrompts(packet, copy, id);
    const actor = capsule.presentActors.find(item => item.characterId === characterId);
    if (!actor) continue;
    const found = Object.assign(texts, { packetText, carded: Boolean(actor.card?.length) });
    if (found.carded) return found;
    present ||= found;
  }
  return present;
};
/** 旧提示词里这个人自己的那一段（到下一个人物或段落为止）；封口人物是「- 名字：」一行。 */
const ownBlock = (prompt, name) => {
  const start = [`\n- ${name}（`, `\n- ${name}：`].map(head => prompt.indexOf(head)).find(index => index >= 0);
  if (start === undefined) return undefined;
  const end = prompt.indexOf('\n- ', start + 1);
  return prompt.slice(start, end < 0 ? undefined : end);
};

test('按内容判定：肯定写了称呼或名分的分句才过门禁，否定句、例外句、与名分无关的不动', async () => {
  const { relationTermTier, gateRelationClauses, weakestStanding, BONDED_TERM_RE, JOINED_TERM_RE } = await standingPromise;
  assert.equal(`${BONDED_TERM_RE.source}|${JOINED_TERM_RE.source}`, TITLE_RE.source, '测试词表与门禁词表一致');
  for (const text of ['亲热时“老公”', '作为程宗扬的性奴', '程宅内眷需无条件顺从', '正式加入程宗扬后宫', '成为其情人及得力助手']) assert.equal(relationTermTier(text), 'bonded', text);
  for (const text of ['常叫「主人」', '和主角委身后称主子', '对程宗扬：主银', '一旦认主便彻底臣服']) assert.equal(relationTermTier(text), 'joined', text);
  for (const text of ['本关开场尚未成为程宗扬内宅成员或女奴', '她是医者而非后宫成员', '吕氏倒台前不得写成后宫或侍婢', '宁做欢场自由人，不当寻常妾室受拘束', '禁止提前称为后宫、侍妾、情人', '忠于主上，不容叛奴', '自称妾身'])
    assert.equal(relationTermTier(text), undefined, text);
  assert.equal(relationTermTier('称主人，但不是情人'), 'joined', '否定只管它后面的词');
  // 整句去掉；称呼、谈吐、姿态只去掉带称呼的那一小段
  const ID = 'test.character.nobody';
  assert.equal(gateRelationClauses('甲；作为程宗扬的性奴，被命令自伤；乙', 'unattached', ID), '甲；乙');
  assert.equal(gateRelationClauses('甲；作为程宗扬的性奴，被命令自伤；乙', 'joined', ID), '甲；乙', '归入不等于名分');
  assert.equal(gateRelationClauses('甲；作为程宗扬的性奴，被命令自伤；乙', 'bonded', ID), '甲；作为程宗扬的性奴，被命令自伤；乙');
  assert.equal(gateRelationClauses('对程宗扬称呼：平时“大笨瓜”，亲热时“老公”', 'joined', ID, true), '对程宗扬称呼：平时“大笨瓜”');
  assert.equal(gateRelationClauses('恭敬中带哀伤，称主角「主人」或「程商人」。', 'unattached', ID, true), '恭敬中带哀伤。');
  assert.equal(gateRelationClauses('恭敬中带哀伤，称主角「主人」或「程商人」。', 'joined', ID, true), '恭敬中带哀伤，称主角「主人」或「程商人」。');
  assert.equal(gateRelationClauses('对程宗扬称呼：主人', 'unattached', ID, true), '', '只剩引子的整句去掉');
  assert.equal(gateRelationClauses('既已认主，臣服是彻底的、无保留的', 'unattached', ID, true), '', '带称呼的开头是前提，后半句不单留');
  assert.equal(gateRelationClauses('原则是「服从绝对强者，一旦认主便彻底臣服」——不是感情。', 'unattached', ID, true), '', '截出来引号不成对的整句去掉');
  // 例外：整个人不过门禁的、逐句登记的
  for (const id of Object.keys(CLAUSE_FILE.exemptCharacters)) assert.equal(gateRelationClauses('掌控后宫；称主人', 'unattached', id), '掌控后宫；称主人', id);
  assert.deepEqual(Object.keys(CLAUSE_FILE.exemptCharacters).sort(), [PLAYER_ID, 'liuchao.character.xiao_zi'], '整个人不过门禁的只有主角本人和 R-087 例外的小紫');
  // 只认例外表自身的键：人物 id 碰上 constructor、__proto__、toString 这类原型键时不得白拿豁免
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) assert.equal(gateRelationClauses('掌控后宫；称主人', 'unattached', id), '', id);
  for (const item of [...Object.values(CLAUSE_FILE.exemptCharacters), ...CLAUSE_FILE.exemptClauses.map(entry => entry.why)]) assert.ok(String(item).length >= 6, '例外必须写明依据');
  for (const { id, clause } of CLAUSE_FILE.exemptClauses) {
    assert.ok(relationTermTier(clause), `${id}：这句已不带称呼字样，例外可以删——${clause}`);
    assert.equal(gateRelationClauses(`甲；${clause}`, 'unattached', id), `甲；${clause}`);
    assert.equal(gateRelationClauses(`甲；${clause}`, 'unattached', ID), '甲', '例外只对登记的那个人有效');
  }
  // 借用别人档案：本人和档案主人里最弱的一档说了算
  const standings = { a: 'bonded', b: 'joined' };
  assert.equal(weakestStanding(['a'], id => standings[id] || 'unattached'), 'bonded');
  assert.equal(weakestStanding(['a', 'b'], id => standings[id] || 'unattached'), 'joined');
  assert.equal(weakestStanding(['a', 'c', undefined], id => standings[id] || 'unattached'), 'unattached');
  assert.equal(weakestStanding([undefined], () => 'bonded'), 'unattached', '没有人物 id 时按未归入');
});

test('B1-1 乐明珠：名分未确认不发「老公」，「大笨瓜」照发；确认后原样发（旧提示词、人物卡、普通与压缩模块提示词）', async () => {
  const LE = 'liuchao.character.le_mingzhu';
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const stageIds = stageIdsAll().filter(stageId => readJson(new URL(`${stageId}.json`, DATA_DIR)).canon.characters.some(character => character.id === LE));
  assert.equal(stageIds.length, 30, '乐明珠所在关卡');
  let named = 0;
  for (const stageId of stageIds) {
    const { save, packet } = await openStage(stageId);
    const name = save.世界.状态.剧本模组.canon.characters.find(character => character.id === LE).name;
    const texts = target => [buildScenarioStoryPrompt(target, name), JSON.stringify(readNpcCard(target, LE)), ...(modulePromptsFor(packet, target, LE) || [])];
    for (const text of texts(save)) assert.doesNotMatch(text, /老公/, `${stageId} 预填关系：${text.match(/.{0,40}老公.{0,10}/)?.[0]}`);
    for (const label of ['陌生人', '旧识', '下属']) {
      const other = structuredClone(save);
      relabelAll(other, label);
      for (const text of texts(other)) assert.doesNotMatch(text, /老公/, `${stageId}「${label}」`);
    }
    const bonded = structuredClone(save);
    relabelAll(bonded, '情人');
    const legacy = buildScenarioStoryPrompt(bonded, name);
    if (!legacy.includes('【称呼】对程宗扬称呼')) continue; // 身份未揭示的关卡（南荒小香瓜）不发总表称呼
    named += 1;
    assert.match(legacy, /【称呼】对程宗扬称呼：平时“大笨瓜”，亲热时“老公”/, `${stageId}：名分确立后原样发`);
    const stranger = structuredClone(save);
    relabelAll(stranger, '陌生人');
    assert.match(buildScenarioStoryPrompt(stranger, name), /【称呼】对程宗扬称呼：平时“大笨瓜”(?!，亲热时)/, `${stageId}：与名分无关的「大笨瓜」还在`);
  }
  assert.ok(named >= 24, `发总表称呼的关卡数：${named}`);
  // 复审点名的模块演出事件：太泉善后
  const { save, packet } = await openStage('lyl.taiquan_afterfall');
  for (const eventId of ['lyl.event.pan_settlement_clash', 'lyl.event.pan_hetu_exit']) {
    for (const text of modulePrompts(packet, save, eventId).texts) assert.doesNotMatch(text, /老公/, eventId);
  }
  const bonded = structuredClone(save);
  relabelAll(bonded, '情人');
  for (const text of modulePromptsFor(packet, bonded, LE)) assert.match(text, /亲热时“老公”/, '名分确立后模块提示词的称呼原样发');
});

test('B1-2 别名取到别人的档案：襄城君（独立 id）拿孙寿的姿态档案，本人和孙寿都确认名分才发「老公」', async () => {
  const XIANG = 'liuchao.character.xiang_cheng_jun';
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { save } = await openStage('lyl.taiquan_core_conflict');
  const runtime = save.世界.状态.剧本模组;
  assert.ok(runtime.canon.characters.some(character => character.id === XIANG && character.name === '襄城君'));
  assert.ok(!runtime.canon.characters.some(character => character.id === SUN_SHOU), '这一关没有孙寿本人');
  const withLabels = labels => {
    const other = structuredClone(save);
    for (const [id, name] of [[XIANG, '襄城君'], [SUN_SHOU, '孙寿']]) if (labels[id]) other.社交.关系[id] = { 角色ID: id, 名字: name, 好感度: 30, 与玩家关系: labels[id] }; // 存档按人物 id 记关系
    confirmTitles(other);
    return [['人物卡', JSON.stringify(readNpcCard(other, XIANG))], ['旧提示词', buildScenarioStoryPrompt(other, '襄城君')]];
  };
  for (const label of ['旧识', '下属', '侍妾']) {
    for (const [entry, text] of withLabels({ [XIANG]: label })) {
      assert.match(text, /襄城君·本人姿态形态/, `${entry}：仍按别名取到孙寿的姿态档案`);
      assert.doesNotMatch(text, /老公|夫君/, `${entry}「${label}」：${text.match(/.{0,40}(?:老公|夫君).{0,10}/)?.[0]}`);
    }
  }
  for (const [entry, text] of withLabels({ [SUN_SHOU]: '侍妾' })) assert.doesNotMatch(text, /老公|夫君/, `${entry}：只有孙寿确认，襄城君这个 id 没确认`);
  for (const [entry, text] of withLabels({ [XIANG]: '侍妾', [SUN_SHOU]: '下属' })) assert.doesNotMatch(text, /老公|夫君/, `${entry}：孙寿只是归入`);
  for (const [entry, text] of withLabels({ [XIANG]: '侍妾', [SUN_SHOU]: '侍妾' })) assert.match(text, /对主角撒娇用「寿儿」「老公」等淫昵称呼/, `${entry}：两边都确认后原样发`);
});

test('B1-2 全库：按显示名取到的姿态、亲密档案、总表谈吐属于别的人物 id 时，逐个在案', async () => {
  const { stanceProfileOwnerIds } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  const { getRegistryIdByName } = await modPromise;
  const borrowed = new Set();
  for (const { character } of await allResolved()) {
    const owners = [
      ...stanceProfileOwnerIds(character.name),
      getRegistryIdByName(INTIMACY_PROFILES.find(profile => profile.names.includes(character.name))?.names[0] || ''),
      getRegistryIdByName(character.name),
    ];
    for (const owner of owners) if (owner && owner !== character.id) borrowed.add(`${character.name}（${character.id}）→${owner}`);
  }
  assert.deepEqual([...borrowed].sort(), [
    '丹宸（liuchao.character.dan_chen）→lcq.enemy.dan_chen', // 同一个人的人物 id 与敌人 id
    '襄城君（liuchao.character.xiang_cheng_jun）→liuchao.character.sun_shou', // 襄城君是孙寿的封号，总表另有独立 id
    '鬼巫王（liuchao.character.gui_wu_wang）→lcq.enemy.gui_wu_wang', // 同一个人的人物 id 与敌人 id
  ], '新增的借用要先确认门禁按两边判');
  for (const profile of INTIMACY_PROFILES) assert.ok(getRegistryIdByName(profile.names[0]), `亲密档案 ${profile.names[0]} 的首名须是档案主人的本名`);
});

test('B1-3 阿夕、相雅：未归入不发「主人」；归入后原样发', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  for (const { id, name, stageId, eventId, prefilled, restored } of [
    { id: 'liuchao.character.a_xi', name: '阿夕', stageId: 'lcq.stage_05', eventId: 'lcq.event.s05_07', prefilled: '陌生人', restored: /娇声娇气，常叫「主人」。/ },
    { id: 'liuchao.character.xiang_ya', name: '相雅', stageId: 'lyl.jiangzhou_retreat', eventId: 'lyl.event.s01_03', prefilled: '庇护者', restored: /恭敬中带哀伤，称主角「主人」或「程商人」。/ },
  ]) {
    const { save, packet } = await openStage(stageId);
    assert.equal(relationOf(save, id).与玩家关系, prefilled, `${name} 预填关系`);
    // 复审点名的原始事件（原名单）
    const original = modulePrompts(packet, save, eventId);
    assert.ok(original.capsule.presentActors.some(actor => actor.characterId === id), `${name} 在 ${eventId} 在场`);
    for (const text of original.texts) assert.deepEqual(titleLeaks(text, { cast: castOf(save), prefilled: true }).filter(line => /主人/.test(line)), [], `${name} ${eventId}`);
    // 同场只留她一人，保证人物卡（姿态层）进得了模块提示词
    const texts = modulePromptsFor(packet, save, id);
    for (const [entry, text] of [['人物卡', JSON.stringify(readNpcCard(save, id))], ['旧提示词', buildScenarioStoryPrompt(save, name)], ['普通', texts[0]], ['压缩', texts[1]]]) {
      assert.match(text, new RegExp(`${name}·本人姿态形态`), `${name} ${entry}：姿态层在`);
      assert.deepEqual(titleLeaks(text, { cast: castOf(save), prefilled: true }).filter(line => /主人/.test(line)), [], `${name} ${entry}`);
    }
    assert.match(buildScenarioStoryPrompt(save, name), name === '阿夕' ? /娇声娇气。/ : /恭敬中带哀伤。/, `${name}：与称呼无关的本色还在`);
    const joined = structuredClone(save);
    relationOf(joined, id).与玩家关系 = '主仆';
    for (const text of [JSON.stringify(readNpcCard(joined, id)), buildScenarioStoryPrompt(joined, name), ...modulePromptsFor(packet, joined, id)]) assert.match(text.replace(/\\n/g, '\n'), restored, `${name}：归入后姿态层原样发`);
    if (name === '相雅') assert.match(buildScenarioStoryPrompt(joined, name), /谈吐：恭敬温柔，带哀伤，称主人或程商人。/);
  }
});

test('B1-4 潘金莲【誓约约束】、白霓裳【门规约束】：名分未确认不发，确认后原样发', async () => {
  const { buildScenarioStoryPrompt } = await storyPromise;
  for (const { id, name, clause, stages } of [
    { id: 'liuchao.character.pan_jinlian', name: '潘金莲', clause: '【誓约约束】作为程宗扬的性奴', stages: 7 },
    { id: 'liuchao.character.bai_nichang', name: '白霓裳', clause: '【门规约束】程宅内眷需无条件顺从程宗扬的任何性要求', stages: 6 },
  ]) {
    const stageIds = (await allResolved()).filter(({ character }) => character.id === id && character.profile.notes.some(note => note.startsWith(clause))).map(({ stageId }) => stageId);
    assert.equal(stageIds.length, stages, `${name} 带这条约束的关卡：${stageIds.join('、')}`);
    for (const stageId of stageIds) {
      const { save } = await openStage(stageId);
      assert.ok(!buildScenarioStoryPrompt(save, name).includes(clause), `${stageId} ${name} 预填关系「${relationOf(save, id)?.与玩家关系}」`);
      for (const label of ['陌生人', '下属']) {
        const other = structuredClone(save);
        relabelAll(other, label);
        assert.ok(!buildScenarioStoryPrompt(other, name).includes(clause), `${stageId} ${name}「${label}」`);
      }
      const bonded = structuredClone(save);
      relabelAll(bonded, '侍妾');
      assert.ok(buildScenarioStoryPrompt(bonded, name).includes(clause), `${stageId} ${name}：名分确立后原样发`);
    }
  }
});

/** 各入口的最终输出：人物卡、旧提示词、普通与压缩模块提示词、编译后的 legacy packet（后三个要这个人进得了场）。 */
const ENTRY_NAMES = ['人物卡', '旧提示词', '普通模块提示词', '压缩模块提示词', 'legacy packet'];
const finalOutputs = async (packet, save, character) => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const modules = modulePromptsFor(packet, save, character.id);
  return { modules, texts: [JSON.stringify(readNpcCard(save, character.id)), buildScenarioStoryPrompt(save, character.name), modules?.[0], modules?.[1], modules?.packetText] };
};
/**
 * 模块演出路径进不了场的人物（「关卡 人物名」）：生产取人逻辑按当关登场、离场、身份揭示来定，逐拍都试过仍不进场——
 * 模块提示词和 legacy packet 里本来就没有他们，这三个入口对他们没有输出可查（人物卡、旧提示词两个入口照查）。逐个在案，多一个少一个都要重新确认。
 */
const NEVER_ON_STAGE = [
  'lcq.stage_03b_snake_flower_bridge 朱老头', 'lcq.stage_03b_snake_flower_bridge 秦桧', 'lcq.stage_03b_snake_flower_bridge 吴三桂',
  'lcq.stage_04b_lingfei_baiyi_crisis 蛇傀', 'lcq.stage_04b_lingfei_baiyi_crisis 黑舌', 'lcq.stage_04b_lingfei_baiyi_crisis 弥骨', 'lcq.stage_04b_lingfei_baiyi_crisis 六朝石匠',
  'lcq.stage_05b 碧奴', 'lcq.stage_05b 萨安', 'lcq.stage_05b 朱诺', 'lcq.stage_05b 龙神', 'lcq.stage_05b 鬼巫王', 'lcq.stage_05b 黑衣丽人', 'lcq.stage_05b 秦桧', 'lcq.stage_05b 吴三桂',
  'lcq.stage_07_qingyuan_jiankang 凝羽', 'lcq.stage_07_qingyuan_jiankang 武二郎', 'lcq.stage_07_qingyuan_jiankang 苏荔',
];

test('全员陌生人态：38 关每个人物过人物卡、旧提示词、普通与压缩模块提示词、legacy packet，称呼和名分零泄漏；进不了场的逐个在案', async () => {
  const stageIds = stageIdsWithPacks();
  assert.equal(stageIds.length, 38);
  const ids = new Set();
  const found = new Set();
  const offStage = [];
  let cards = 0;
  let staged = 0;
  let carded = 0;
  for (const stageId of stageIds) {
    const { save, packet } = await openStage(stageId);
    const cast = castOf(save);
    for (const character of relabelAll(save, '陌生人')) {
      cards += 1;
      ids.add(character.id);
      const { modules, texts } = await finalOutputs(packet, save, character);
      if (modules) {
        staged += 1;
        if (modules.carded) carded += 1;
        // 进了场的：这个人确实在模块提示词和 legacy packet 里（不是拿空字符串算通过）
        for (const text of texts.slice(2)) assert.ok(text.includes(character.name) || text.includes(character.id), `${stageId} ${character.name}：进了场却不在提示词里`);
      } else offStage.push(`${stageId} ${character.name}`);
      // 人物卡、旧提示词两个入口人人都有输出
      assert.ok(texts[0] !== 'undefined' && texts[1].includes(character.name), `${stageId} ${character.name}：人物卡或旧提示词没有这个人`);
      texts.forEach((text, index) => {
        if (text === undefined) return;
        for (const leak of titleLeaks(text, { cast })) found.add(`${character.name}（${character.id}）${ENTRY_NAMES[index]}：${leak}`);
      });
    }
  }
  assert.deepEqual([...found].sort(), [], `未确认名分时泄漏：\n${[...found].sort().slice(0, 40).join('\n')}`);
  assert.equal(cards, 1368, '38 关人物卡（不含主角）'); // 2026-12-30 唐线终关补赵归真、李炎、信永、释特昧普 +4，谭长元 +1
  assert.equal(ids.size, 241, '不同人物 id');
  assert.deepEqual(offStage.sort(), [...NEVER_ON_STAGE].sort(), '进不了模块演出在场名单的人物');
  assert.equal(staged, 1350, '进了模块演出在场名单、三个入口实际查到本人的');
  assert.equal(carded, 1328, '其中人物卡进了提示词的（其余 22 张是南荒几关里卡本身没有可发内容的人物，名字和称谓照样在提示词里）');
});

test('全员预填态：38 关按预填关系开档，各入口零亲密名分；归属称呼只出现在预填关系已归入的人身上', async () => {
  const { relationStandingOf } = await standingPromise;
  const { BONDED_TERM_RE, JOINED_TERM_RE } = await standingPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { readNpcCard } = await cardPromise;
  const found = new Set();
  const counts = { unattached: 0, joined: 0, bonded: 0 };
  let blocks = 0;
  for (const stageId of stageIdsWithPacks()) {
    const { save, packet } = await openStage(stageId);
    const cast = castOf(save);
    for (const character of save.世界.状态.剧本模组.canon.characters.filter(item => item.id !== PLAYER_ID)) {
      const standing = relationStandingOf(save, character.id);
      counts[standing] += 1;
      const modules = modulePromptsFor(packet, save, character.id);
      const block = ownBlock(buildScenarioStoryPrompt(save, character.name), character.name);
      if (block) blocks += 1;
      const texts = [JSON.stringify(readNpcCard(save, character.id)), block, modules?.[0], modules?.[1], modules?.packetText];
      texts.forEach((text, index) => {
        if (text === undefined) return;
        const where = `${stageId} ${character.name}（${character.id}，预填「${relationOf(save, character.id)?.与玩家关系 ?? ''}」）${ENTRY_NAMES[index]}`;
        for (const leak of titleLeaks(text, { cast, prefilled: true, terms: BONDED_TERM_RE })) found.add(`${where}·名分：${leak}`);
        // 归属称呼（主人、主子）：这个入口只有主角和这个人的文字，未归入的人身上不该有
        if (standing === 'unattached') for (const leak of titleLeaks(text, { cast, prefilled: true, terms: JOINED_TERM_RE })) found.add(`${where}·归属称呼：${leak}`);
      });
    }
  }
  assert.deepEqual([...found].sort(), [], `预填态泄漏：\n${[...found].sort().slice(0, 40).join('\n')}`);
  assert.equal(counts.bonded, 0, '预填关系不写名分（R-087）');
  assert.deepEqual(counts, { unattached: 1286, joined: 82, bonded: 0 }, '38 关预填关系的状态分布');
  assert.ok(blocks >= 1300, `旧提示词里取到本人那一段的：${blocks}`);
});

/** 借名探针：另一个人物 id 顶着总表里某个人的名字，按生产路径（resolveScenarioCharacters）还原出那个人的档案。 */
const PROBE_ID = 'test.character.alias_probe';
const borrowedSave = async (base, name, labels) => {
  const { resolveScenarioCharacters, getRegistryIdByName } = await modPromise;
  const save = structuredClone(base);
  const runtime = save.世界.状态.剧本模组;
  const ownerId = getRegistryIdByName(name);
  const probe = { id: PROBE_ID, name };
  const resolved = resolveScenarioCharacters([probe], runtime.modId) === 1;
  // 名单里同名的、或档案主人本人先拿掉，免得按名取人时取错
  runtime.canon.characters = [...runtime.canon.characters.filter(character => character.name !== name && character.id !== ownerId), probe];
  for (const key of Object.keys(save.社交.关系)) if (save.社交.关系[key].角色ID === ownerId || save.社交.关系[key].名字 === name) delete save.社交.关系[key];
  runtime.acquaintances = {};
  if (labels.probe) save.社交.关系[PROBE_ID] = { 角色ID: PROBE_ID, 名字: name, 好感度: 30, 与玩家关系: labels.probe };
  if (labels.owner && ownerId) save.社交.关系[ownerId] = { 角色ID: ownerId, 名字: `${name}本人`, 好感度: 30, 与玩家关系: labels.owner };
  confirmTitles(save);
  return { save, probe, ownerId, resolved };
};

test('全员、全别名：总表每个人物的本名和别名，加姿态／亲密档案的每个名字，本人 id 和借名的陌生 id 各跑一遍（借名走真实还原），零泄漏', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { resolveScenarioCharacters, getRegistryIdByName } = await modPromise;
  const { relationTermTier } = await standingPromise;
  const { STANCE_PROFILES } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  const names = new Set([
    ...REGISTRY.flatMap(entry => [entry.canonicalName, ...(entry.aliases || [])]),
    ...STANCE_PROFILES.flatMap(profile => profile.names),
    ...INTIMACY_PROFILES.flatMap(profile => profile.names),
  ]);
  const stageId = 'lyg.changgan_begins';
  const { save: base, packet } = await openStage(stageId);
  const found = new Set();
  let resolved = 0;
  const borrowed = { resolved: 0, withTitles: 0, staged: 0 };
  for (const name of names) {
    // 本人：按这个名字从总表还原出人物卡（还原不了的是敌人种类等，没有按名的人物卡）
    const own = { name, id: getRegistryIdByName(name) };
    if (own.id && own.id !== PLAYER_ID && resolveScenarioCharacters([own], stageId) === 1) {
      resolved += 1;
      for (const label of ['陌生人', '旧识']) {
        const save = saveFor(own, stageId, { label });
        for (const [entry, text] of [['人物卡', JSON.stringify(readNpcCard(save, own.id))], ['旧提示词', buildScenarioStoryPrompt(save, name)]])
          for (const leak of titleLeaks(text, { cast: [own.id] })) found.add(`${name}（${own.id}，本人「${label}」）${entry}：${leak}`);
      }
    }
    // 借名：另一个人物 id 顶着这个名字（襄城君那种），按生产路径还原出档案主人的备注；即便这个 id 自己确认了名分，档案主人没确认也不放
    if (own.id === PLAYER_ID) continue;
    for (const label of ['陌生人', '侍妾']) {
      const { save, probe, ownerId, resolved: borrowedOk } = await borrowedSave(base, name, { probe: label });
      const { modules, texts } = await finalOutputs(packet, save, probe);
      if (label === '侍妾') {
        if (borrowedOk) borrowed.resolved += 1;
        if ((probe.profile?.notes || []).some(note => !/^【(关系身份门禁|本阶段禁用)】/.test(note) && relationTermTier(note))) borrowed.withTitles += 1;
        if (modules) borrowed.staged += 1;
      }
      texts.forEach((text, index) => {
        if (text === undefined) return;
        for (const leak of titleLeaks(text, { cast: [...castOf(save), ownerId] })) found.add(`${name}（借名→${ownerId}，「${label}」）${ENTRY_NAMES[index]}：${leak}`);
      });
    }
  }
  assert.deepEqual([...found].sort(), [], `未确认名分时泄漏：\n${[...found].sort().slice(0, 40).join('\n')}`);
  assert.equal(REGISTRY.length, 337, '总表人物数');
  // #288 清掉 6 个错挂别名，总表、姿态和亲密档案合并去重后从 467 名减至 461 名。
  // 唐线补谭长元本名，无新增别名。
  assert.equal(names.size, 462, '本名＋别名＋档案名');
  for (const alias of ['山长', '兰姑', '贱婢', '秦某', '贾某', '洒家']) {
    assert.ok(!names.has(alias), `错挂别名不应回到名单：${alias}`);
  }
  assert.ok(resolved >= 440, `按名还原出人物卡的名字数：${resolved}`);
  // 借名不是空探针：还原出了档案主人的备注，其中带称呼或名分字样的、进了模块演出在场名单的都有数
  assert.ok(borrowed.resolved >= 440, `借名还原出总表档案的名字数：${borrowed.resolved}`);
  assert.ok(borrowed.withTitles >= 60, `借名还原出的备注里带称呼或名分字样的名字数：${borrowed.withTitles}`);
  assert.ok(borrowed.staged >= 400, `借名人物进了模块演出在场名单的名字数：${borrowed.staged}`);
});

test('确认名分后全员恢复：38 关每个人物各入口的最终输出，与整个人不过门禁时逐字相同', async () => {
  const { stanceProfileOwnerIds } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { gateRelationClauses } = await standingPromise;
  // 生产代码读的就是这同一个对象：把人临时登记成「整个人不过门禁」，同一份存档再出一遍，就是不过门禁的输出。
  const clauseModule = await loadTs('../src/modules/scenarioMods/relationGatedClauses.json');
  const exempt = (clauseModule.default || clauseModule).exemptCharacters;
  const original = { ...exempt };
  const ungated = async (ids, run) => {
    for (const id of ids) exempt[id] = '测试：临时登记，取不过门禁的输出';
    try { return await run(); } finally {
      for (const id of Object.keys(exempt)) if (!Object.hasOwn(original, id)) delete exempt[id];
    }
  };
  assert.equal(gateRelationClauses('称主人', 'unattached', PROBE_ID), '');
  assert.equal(await ungated([PROBE_ID], () => gateRelationClauses('称主人', 'unattached', PROBE_ID)), '称主人', '临时登记对生产代码生效');
  assert.equal(gateRelationClauses('称主人', 'unattached', PROBE_ID), '', '用完即撤');
  let compared = 0;
  let restored = 0;
  let gateMatters = 0;
  for (const stageId of stageIdsWithPacks()) {
    const { save, packet } = await openStage(stageId);
    const stranger = structuredClone(save);
    relabelAll(stranger, '陌生人');
    const cast = relabelAll(save, '侍妾');
    // 按显示名取到别人档案的（襄城君→孙寿等，见上面「B1-2 全库」），档案主人也要确认才算
    const owners = [...new Set(cast.flatMap(character => stanceProfileOwnerIds(character.name)).filter(id => !cast.some(character => character.id === id)))];
    for (const id of owners) save.社交.关系[id] = { 角色ID: id, 名字: id, 好感度: 0, 与玩家关系: '侍妾' };
    confirmTitles(save);
    const everyone = [...cast.map(character => character.id), ...owners];
    for (const character of cast) {
      const bonded = (await finalOutputs(packet, save, character)).texts;
      const reference = await ungated(everyone, async () => (await finalOutputs(packet, save, character)).texts);
      const strangerTexts = (await finalOutputs(packet, stranger, character)).texts;
      const strangerReference = await ungated(everyone, async () => (await finalOutputs(packet, stranger, character)).texts);
      bonded.forEach((text, index) => {
        assert.equal(text, reference[index], `${stageId} ${character.name} ${ENTRY_NAMES[index]}：名分确立后应与不过门禁的输出逐字相同`);
        if (text !== undefined) compared += 1;
      });
      // 对照：同一个人在陌生人态确实被门禁收走过东西，说明上面的相同不是因为这个人本来就没有可收的
      if (strangerTexts.some((text, index) => text !== strangerReference[index])) {
        gateMatters += 1;
        if (bonded.some((text, index) => text !== strangerTexts[index])) restored += 1;
      }
    }
  }
  assert.ok(compared >= 6500, `逐字比对的最终输出份数：${compared}`);
  assert.ok(gateMatters >= 250, `陌生人态有内容被门禁收走的人物卡数：${gateMatters}`);
  assert.equal(restored, gateMatters, '这些人确认名分后输出都变回来了');
});

test('亲密档案：未确认名分时硬约束和私密行不带称呼和名分，被收走的行数在案', async () => {
  const { gateRelationClauses } = await standingPromise;
  const { getRegistryIdByName } = await modPromise;
  const { STANCE_PROFILES } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  for (const line of [...STANCE_PROFILES.flatMap(profile => [...profile.constant, ...Object.values(profile.bands).flat()]), ...INTIMACY_PROFILES.flatMap(profile => [...profile.hardLimits, ...profile.preferences, ...(profile.tiers || []).flatMap(tier => tier.reveals)])])
    assert.equal(gateRelationClauses(line, 'bonded', 'test.character.nobody', true), line);
  let cut = 0;
  for (const profile of INTIMACY_PROFILES) {
    const owner = getRegistryIdByName(profile.names[0]);
    if (Object.hasOwn(CLAUSE_FILE.exemptCharacters, owner)) continue;
    for (const [fine, lines] of [[false, profile.hardLimits], [true, [profile.physical || '', ...profile.preferences, ...(profile.tiers || []).flatMap(tier => tier.reveals)]]]) {
      for (const line of lines) {
        const kept = gateRelationClauses(line, 'unattached', owner, fine);
        if (kept !== line) cut += 1;
        assert.deepEqual(titleLeaks(kept, { cast: [owner] }), [], `${profile.names[0]}：${line}`);
      }
    }
  }
  // 第 4 轮 B4-4 起多 3 行：吕雉「太后之尊与奴婢之实」「甘愿在主角身下战栗」「绝境求庇后委身」
  assert.equal(cut, 10, '亲密档案里被门禁收走或截短的行数');
});

// ── PR #286 第 5 步（Codex 第 4 轮复审 B4-1～B4-5；用户 2026-12-25 08:07 定「仆从不是啥亲密关系」）──────────

const XIANG_CHENG_JUN = 'liuchao.character.xiang_cheng_jun';

test('B4-1 同名关系回退不串人：孙寿的记录名字写成「襄城君」，不算襄城君这个 id 的确认', async () => {
  const { relationStandingOf } = await standingPromise;
  const { save: base, packet } = await openStage('lyl.taiquan_core_conflict');
  const xiang = base.世界.状态.剧本模组.canon.characters.find(character => character.id === XIANG_CHENG_JUN);
  const withRecords = records => {
    const save = structuredClone(base);
    for (const [key, record] of Object.entries(save.社交.关系)) if ([XIANG_CHENG_JUN, SUN_SHOU].includes(record.角色ID)) delete save.社交.关系[key];
    save.世界.状态.剧本模组.acquaintances = {};
    Object.assign(save.社交.关系, records);
    return confirmTitles(save);
  };
  // 复审给的复现：襄城君没有关系记录，只有孙寿的记录，名字写成「襄城君」（孙寿在总表登记的别名）
  for (const [what, records] of [
    ['记录键是孙寿 id', { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '襄城君', 好感度: 30, 与玩家关系: '侍妾' } }],
    ['记录键就是「襄城君」', { 襄城君: { 角色ID: SUN_SHOU, 名字: '襄城君', 好感度: 30, 与玩家关系: '侍妾' } }],
  ]) {
    const save = withRecords(records);
    assert.equal(relationStandingOf(save, XIANG_CHENG_JUN), 'unattached', what);
    assert.equal(relationStandingOf(save, SUN_SHOU), 'bonded', what);
    const { modules, texts } = await finalOutputs(packet, save, xiang);
    assert.ok(modules, '襄城君进得了模块演出在场名单');
    texts.forEach((text, index) => assert.doesNotMatch(text, /老公|夫君/, `${what} ${ENTRY_NAMES[index]}：${text.match(/.{0,40}(?:老公|夫君).{0,10}/)?.[0]}`));
    const block = ownBlock(texts[1], '襄城君');
    assert.doesNotMatch(block, /关系标签「侍妾」|与玩家：侍妾|关系姿态/, `${what}：孙寿的「侍妾」不得标到襄城君身上，襄城君没有自己的关系记录也就没有姿态层`);
  }
  // 正常情况不受影响：记录按名字存、没有写人物 id 的旧档照样认；两边都确认后原样发
  const { buildScenarioStoryPrompt } = await storyPromise;
  const sunShouBonded = { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 30, 与玩家关系: '侍妾' } };
  for (const [what, record] of [
    ['按名字存、没有人物 id', { 襄城君: { 名字: '襄城君', 好感度: 30, 与玩家关系: '侍妾' } }],
    ['按名字存、人物 id 是本人', { 襄城君: { 角色ID: XIANG_CHENG_JUN, 名字: '襄城君', 好感度: 30, 与玩家关系: '侍妾' } }],
    ['按人物 id 存', { [XIANG_CHENG_JUN]: { 角色ID: XIANG_CHENG_JUN, 名字: '襄城君', 好感度: 30, 与玩家关系: '侍妾' } }],
  ]) {
    const block = ownBlock(buildScenarioStoryPrompt(withRecords({ ...record, ...sunShouBonded }), '襄城君'), '襄城君');
    assert.match(block, /关系标签「侍妾」/, what);
    assert.match(block, /对主角撒娇用「寿儿」「老公」等淫昵称呼/, `${what}：两边都确认后原样发`);
  }
});

test('B4-2 借名还原的人物卡：派生备注按「借用者 id＋档案主人 id」一起判，任一方没确认就不发；都确认后原样发', async () => {
  const { save: base, packet } = await openStage('lyg.changgan_begins');
  for (const { name, owner, address } of [
    { name: '乐明珠', owner: 'liuchao.character.le_mingzhu', address: /老公/ },
    { name: '孙寿', owner: SUN_SHOU, address: /老公|夫君大人/ },
    { name: '赵飞燕', owner: ZHAO_FEIYAN, address: /夫君/ },
    { name: '皇后(汉)', owner: ZHAO_FEIYAN, address: /夫君/ },
    { name: '娘娘', owner: ZHAO_FEIYAN, address: /夫君/ },
    { name: '赵合德', owner: ZHAO_HE_DE, address: /夫君/ },
    { name: '合德', owner: ZHAO_HE_DE, address: /夫君/ },
  ]) {
    for (const [what, labels] of [
      ['只有借用者确认', { probe: '侍妾' }],
      ['只有档案主人确认', { probe: '旧识', owner: '侍妾' }],
      ['借用者确认、档案主人只是归入', { probe: '侍妾', owner: '下属' }],
      ['都没确认', { probe: '陌生人' }],
    ]) {
      const { save, probe, ownerId, resolved } = await borrowedSave(base, name, labels);
      assert.ok(resolved, `${name}：按名还原到总表档案`);
      assert.equal(ownerId, owner, `${name} 的档案主人`);
      // 不是空探针：还原出来的备注里确实有要过门禁的亲密称呼
      assert.match(probe.profile.notes.join('\n'), address, `${name}：借名还原出的备注带亲密称呼`);
      const { modules, texts } = await finalOutputs(packet, save, probe);
      assert.ok(modules?.carded, `${name}：借名人物进了模块演出在场名单并带人物卡`);
      texts.forEach((text, index) => assert.doesNotMatch(text, /老公|夫君/, `${name}（${what}）${ENTRY_NAMES[index]}：${text.match(/.{0,40}(?:老公|夫君).{0,10}/)?.[0]}`));
    }
    const { save, probe } = await borrowedSave(base, name, { probe: '侍妾', owner: '侍妾' });
    const { texts } = await finalOutputs(packet, save, probe);
    // 都确认后：旧提示词的【称呼】备注、模块提示词和 legacy packet 的场景称呼原样发
    for (const index of [1, 2, 3, 4]) assert.match(texts[index], address, `${name}（都确认）${ENTRY_NAMES[index]}：称呼应恢复`);
  }
});

test('B4-3 黛绮丝「主人/忠诚仆从」：仆从不是亲密名分，预填关系保留、算已归入；同屏不再发「禁止提前认定归属」，亲密名分照旧不放', async () => {
  const DAI_QISI = 'lyg.character.np060';
  const { relationStandingFrom, relationStandingOf, applyRelationGate, JOINED_RELATION_GATE_NOTE, BONDED_TERM_RE } = await standingPromise;
  const { syncAcquaintanceLedger } = await loadTs('../src/modules/scenarioMods/acquaintanceLedger.ts');
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  // 用户 2026-12-25 08:07 定「仆从不是啥亲密关系」：这两条预填关系是归属，只到已归入，到不了名分确立
  for (const label of ['主人/忠诚仆从', '为主子效命']) {
    assert.equal(relationStandingFrom(label, {}, DAI_QISI), 'joined', label);
    const ledger = {};
    syncAcquaintanceLedger({ ledger, worldTurn: 1, characterNames: new Map([[DAI_QISI, '黛绮丝']]), relations: { [DAI_QISI]: { 名字: '黛绮丝', 与玩家关系: label } } });
    assert.equal(ledger[DAI_QISI]?.kind, undefined, `${label}：只改关系门禁的读法，相识账本的记法不动（acquaintanceLedger.ts 零改动）`);
  }
  // 整条逐字相等才算，不放宽成字样匹配；带名分的另算
  for (const label of ['主人', '忠诚仆从', '主人/忠诚仆从（暂定）', '为主子效命？', '不肯为主子效命']) assert.equal(relationStandingFrom(label, {}, DAI_QISI), 'unattached', label);
  const stageIds = ['lyg.buddhist_conspiracy', 'lyg.changgan_interlude', 'lyg.ganlu_aftershock', 'lyg.han_succession', 'lyg.liangzhou_league', 'lyg.shituolin_endgame'];
  assert.deepEqual(stageIdsWithPacks().filter(stageId => readJson(stageId === QIN_STAGE_ID ? QIN_STAGE_URL : new URL(`${stageId}.json`, DATA_DIR)).canon.playerRelationships?.some(item => item.relation === '主人/忠诚仆从')), stageIds, '预填「主人/忠诚仆从」的关卡');
  const BAN = /禁止提前称为[^；\n"]*(?:阵营|归属)/;
  for (const stageId of stageIds) {
    const { save, packet } = await openStage(stageId);
    const character = save.世界.状态.剧本模组.canon.characters.find(item => item.id === DAI_QISI);
    assert.equal(relationOf(save, DAI_QISI).与玩家关系, '主人/忠诚仆从', `${stageId}：预填关系保留原样`);
    assert.equal(relationStandingOf(save, DAI_QISI), 'joined', stageId);
    assert.match(character.profile.notes.join('\n'), BAN, `${stageId}：静态还原出来的门禁原文带归属禁令`);
    const { modules, texts } = await finalOutputs(packet, save, character);
    assert.ok(modules, `${stageId}：黛绮丝进得了模块演出在场名单`);
    const block = ownBlock(texts[1], character.name);
    assert.match(block, /与玩家：主人\/忠诚仆从（好感 90）/, `${stageId}：主仆关系照发`);
    for (const [entry, text] of [['人物卡', texts[0]], ['旧提示词', block]]) {
      assert.doesNotMatch(text, BAN, `${stageId} ${entry}：不再同屏发「禁止提前认定归属」`);
      assert.ok(text.includes(JOINED_RELATION_GATE_NOTE), `${stageId} ${entry}：门禁换成收窄版，名分仍不许写`);
    }
    // 不因此放开任何亲密名分：各入口零名分字样，带名分的备注照样收走
    texts.forEach((text, index) => assert.deepEqual(titleLeaks(index === 1 ? block : text, { cast: castOf(save), prefilled: true, terms: BONDED_TERM_RE }), [], `${stageId} ${ENTRY_NAMES[index]}`));
    assert.deepEqual(applyRelationGate(['【称呼】对程宗扬称‘夫君’', '【誓约约束】作为程宗扬的性奴', '【目标】成为程宗扬的侍妾'], relationStandingOf(save, DAI_QISI), DAI_QISI), []);
    // 存档关系改掉以后：「与玩家」跟着存档写，预填的那句不再出现，门禁回到原禁令——两边仍然说的是一回事
    const stranger = structuredClone(save);
    relationOf(stranger, DAI_QISI).与玩家关系 = '陌生人';
    stranger.世界.状态.剧本模组.acquaintances = {};
    const strangerBlock = ownBlock(buildScenarioStoryPrompt(stranger, character.name), character.name);
    assert.match(strangerBlock, /与玩家：陌生人（好感 90）/, stageId);
    assert.ok(!strangerBlock.includes('主人/忠诚仆从'), `${stageId}：改成陌生人后不再输出预填的主仆关系`);
    assert.match(strangerBlock, BAN, `${stageId}：陌生人态门禁原样`);
    assert.match(JSON.stringify(readNpcCard(stranger, DAI_QISI)), BAN, `${stageId}：人物卡同一口径`);
  }
});

test('B4-4 吕雉高好感、未确认名分：亲密档案不发「太后之尊与奴婢之实」「自称转为"奴婢"」；确认后原样发；阮香凝称呼与总表同档', async () => {
  const LV_ZHI = 'liuchao.character.lv_zhi';
  const { relationStandingOf, gateRelationClauses } = await standingPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { INTIMATE_INPUT_RE } = await loadTs('../src/modules/scenarioMods/promptLayers.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  const { save: base } = await openStage('lyg.buddhist_conspiracy');
  const intimateInput = '吻'.match(INTIMATE_INPUT_RE) ? '吻' : INTIMATE_INPUT_RE.source.split('|')[0];
  assert.match(intimateInput, INTIMATE_INPUT_RE, '命中亲密入口的玩家输入');
  const promptFor = (label, favor) => {
    const save = structuredClone(base);
    const runtime = save.世界.状态.剧本模组;
    runtime.acquaintances = {};
    runtime.opening.featuredCharacterIds = [...new Set([...(runtime.opening.featuredCharacterIds || []), LV_ZHI])];
    Object.assign(relationOf(save, LV_ZHI), { 与玩家关系: label, 好感度: favor });
    confirmTitles(save);
    return { save, block: ownBlock(buildScenarioStoryPrompt(save, `吕雉 ${intimateInput}`), '吕雉') };
  };
  const ESTABLISHED = /太后之尊与奴婢之实|自称转为"奴婢"|绝境求庇后委身|在主角身下战栗/;
  for (const label of ['旧识', '胁迫与合作者', '下属']) {
    const { save, block } = promptFor(label, 95);
    assert.notEqual(relationStandingOf(save, LV_ZHI), 'bonded', label);
    assert.match(block, /内部亲密演出要求（不得写入正文）：吕雉/, `「${label}」好感 95：私密入口确实开了`);
    assert.match(block, /身体：发如乌云、肤如白瓷/, '与名分无关的私密行照发');
    assert.match(block, /当前关系可见：人前是威严的太后，与主角曾是政治死敌。/, '与名分无关的关系进度照发');
    assert.doesNotMatch(block, ESTABLISHED, `「${label}」好感 95：${block.match(/.{0,30}(?:奴婢之实|转为"奴婢"|求庇后委身|身下战栗).{0,20}/)?.[0]}`);
    if (label !== '下属') assert.match(block, /阶段门：[^\n]*禁止提前/, '阶段门仍禁止提前赋予身份');
  }
  for (const label of ['侍妾', '侍奴']) {
    const { save, block } = promptFor(label, 95);
    assert.equal(relationStandingOf(save, LV_ZHI), 'bonded', label);
    assert.match(block, /羞耻感是核心张力：太后之尊与奴婢之实的落差本身就是她的亲密结构。/, `「${label}」：确认后原样发`);
    assert.match(block, /动机纯粹：为羽族存续甘愿在主角身下战栗——/, label);
    assert.match(block, /当前关系可见：人前是威严的太后，与主角曾是政治死敌。 绝境求庇后委身，自称转为"奴婢"。/, label);
  }
  // 阮香凝：亲密档案的「称官人、主人」与总表【称呼】「对程宗扬称‘官人’、‘主人’」同在 bonded 档
  const RUAN = 'liuchao.character.ruan_xiang_ning';
  assert.ok(CLAUSE_FILE.bonded[RUAN].includes('对程宗扬称‘官人’、‘主人’') && CLAUSE_FILE.bonded[RUAN].includes('称官人、主人。'));
  const line = INTIMACY_PROFILES.find(profile => profile.names.includes('阮香凝')).preferences.find(item => item.includes('称官人、主人'));
  for (const standing of ['unattached', 'joined']) assert.equal(gateRelationClauses(line, standing, RUAN, true), '服侍质感：贤惠细致到"剥净核桃仁苦皮"的程度——照料型温顺，自称妾身或奴家。', standing);
  assert.equal(gateRelationClauses(line, 'bonded', RUAN, true), line);
  for (const standing of ['unattached', 'joined']) assert.equal(gateRelationClauses('【称呼】对程宗扬称‘官人’、‘主人’'.slice(4), standing, RUAN, true), '', `总表称呼 ${standing}`);
});

test('B4-5 与主角无关的主从称呼不误删：雪雪、萧五、黛姬雪娜、郭槐、剑玉姬照发；曹季兴按预填「为主子效命」发「小主子爷」', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { getRegistryIdByName } = await modPromise;
  const { gateRelationClauses, relationStandingOf, relationTermTier } = await standingPromise;
  const stageId = 'lyg.changgan_begins';
  // 复审的做法：总表人物放进测试场景，关系「旧识」、好感 90（未归入），看最终输出
  for (const { name, kept } of [
    { name: '雪雪', kept: ['讨好主人小紫，获取食物和关注。'] },
    { name: '萧五', kept: ['忠诚护主：身为萧家奴仆，绝不背叛主人，以主人安危为先', '服从命令：主人交代的事无论大小，必须不折不扣完成'] },
    { name: '黛姬雪娜', kept: ['善用称呼（如“尊敬的主人”）', '不为罗马主子牺牲自身安危'], speech: true },
    { name: '郭槐', kept: ['护主安危，不容外人威胁主子安全'] },
    { name: '剑玉姬', kept: ['献出魂丹后永远不能背叛主人'] },
  ]) {
    const character = await resolveCharacter(name, stageId);
    character.id = getRegistryIdByName(name);
    for (const label of ['旧识', '陌生人']) {
      const save = saveFor(character, stageId, { label });
      relationOf(save, character.id).好感度 = 90;
      assert.equal(relationStandingOf(save, character.id), 'unattached');
      const legacy = buildScenarioStoryPrompt(save, name);
      for (const clause of kept) assert.ok(legacy.includes(clause), `${name}「${label}」旧提示词应保留：${clause}`);
      const card = readNpcCard(save, character.id);
      // 底线要好感够才在人物卡里揭示；谈吐补位随卡走
      if (name === '萧五') assert.ok(JSON.stringify(card).includes('绝不背叛主人'), `${name} 人物卡【底线】`);
      if (name === '黛姬雪娜') assert.match(card.speechStyle, /尊敬的主人/, '黛姬雪娜 人物卡谈吐');
    }
  }
  // 曹季兴：秘境入门预填「为主子效命」——随从是归属，不是亲密名分，按已归入发「小主子爷」
  const CAO = 'lyg.character.np013';
  const { save, packet } = await openStage('lyg.mijing_rumen');
  const cao = save.世界.状态.剧本模组.canon.characters.find(character => character.id === CAO);
  assert.equal(relationOf(save, CAO).与玩家关系, '为主子效命');
  assert.equal(relationStandingOf(save, CAO), 'joined');
  const { modules, texts } = await finalOutputs(packet, save, cao);
  assert.ok(modules, '曹季兴进得了模块演出在场名单');
  assert.match(ownBlock(texts[1], cao.name), /【称呼】对程宗扬称‘小主子爷’/, '旧提示词');
  for (const index of [2, 3, 4]) assert.match(texts[index], /小主子爷/, ENTRY_NAMES[index]);
  const stranger = structuredClone(save);
  relabelAll(stranger, '陌生人');
  assert.doesNotMatch(ownBlock(buildScenarioStoryPrompt(stranger, cao.name), cao.name), /小主子爷/, '改成陌生人后不发（他的主子就是主角）');
  // 全库在案：总表里「主人、主子」一类分句在未归入时被收走的，只能是这些人——他们的主子就是主角。
  // 多出来的人要先确认那句话指的是不是主角：不是的登记进 relationGatedClauses.json 的 exemptClauses，不能误删。
  const { resolveScenarioCharacters } = await modPromise;
  const cut = new Set();
  for (const entry of REGISTRY) {
    for (const probeStage of ['lyg.changgan_begins', 'lcq.stage_01', 'lyl.taiquan_core_conflict']) {
      const character = { id: entry.id, name: entry.canonicalName };
      if (resolveScenarioCharacters([character], probeStage) !== 1) continue;
      const clauses = [...(character.profile.notes || []).filter(note => !/^【(关系身份门禁|本阶段禁用)】/.test(note)).map(note => note.replace(/^【[^】]+】/, '')), ...STANCE_LINES(entry.id)].flatMap(text => text.split('；'));
      if (clauses.some(clause => relationTermTier(clause) === 'joined' && gateRelationClauses(clause, 'unattached', entry.id) !== clause)) cut.add(entry.canonicalName);
    }
  }
  assert.deepEqual([...cut].sort(), [
    '何漪莲', '卓云君', '吕雉', '孙寿', '孙暖', '尹馥兰', '惊理', '成光', '曹季兴', '梦娘', '江映秋', '泉玉姬', '申婉盈', '相雅', '童贯',
    '罂粟女', '罗令', '萧氏', '蛇夫人', '豹子头', '阮香凝', '阿夕', '雁儿', '黄氏',
  ].sort(), '未归入时「主人、主子」分句被收走的人物');
});
