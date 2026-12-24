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
  for (const tier of ['joined', 'bonded']) {
    for (const [id, list] of Object.entries(clauses[tier])) {
      const mine = all.filter(({ character }) => character.id === id);
      assert.ok(mine.length, `${id} 不在任何关卡名单里`);
      const have = new Set(mine.flatMap(({ character }) => [
        ...(character.profile?.notes || []).flatMap(note => note.slice(note.indexOf('】') + 1).split('；')),
        ...getRegistrySpeechStyleById(id).split('；'),
        ...STANCE_LINES(id).flatMap(line => line.split('；')),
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
  // 明确肯定的当前名分：直接读取 bonded。
  const bondedLabels = ['侍妾', '情人', '未婚妻', '道侣', '伴侣', '程宗扬的侍婢', '内宅侍婢', '后宫侍妾', '主角的情人', '侍妾/下属', '侍妾（内宅）'];
  for (const label of bondedLabels) assert.equal(relationStandingFrom(label, {}, SUN_SHOU), 'bonded', label);
  // 两侧同一口径：账本按标签记了 joined 的，直接读取不会还是「未归入」（原先「同行伴侣」账本记 joined、直接读取不算）。
  for (const label of [...UNCONFIRMED_LABELS, ...bondedLabels, '下属', '主仆'])
    if (sync(label) === 'joined') assert.notEqual(relationStandingFrom(label, {}, SUN_SHOU), 'unattached', `${label}：两侧口径须一致`);
  assert.equal(sync('伴侣'), 'joined');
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
  const mod = mountAbsenceActionsOnMod(resolveScenarioContent(applyContentPackOverlays(readJson(new URL(`${stageId}.json`, DATA_DIR)))));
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
  return { capsule, texts: [normal.system, compact.system] };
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
  for (const id of [ZHAO_FEIYAN, ZHAO_HE_DE]) relationOf(bonded, id).与玩家关系 = '侍妾';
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
    relationOf(bonded, SUN_SHOU).与玩家关系 = '侍妾';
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
  relationOf(bonded, SUN_SHOU).与玩家关系 = '侍妾';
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
const ALLOWED = [
  // 规则库 R-087 第 4 条例外：小紫是开局前既定、不依赖玩家选择的关系（用户 2026-12-25 交办点名保留），她的备注和亲密档案硬约束不过门禁。
  { text: '喜欢观察并调教其他后宫成员，尤其是卓云君。', why: 'R-087 例外·小紫【备注】' },
  { text: '以及主动观察、引荐并调教其他后宫成员（尤以卓云君为最）。', why: 'R-087 例外·小紫亲密档案硬约束' },
  // 「主人」是东家、物主，不是称呼
  { text: '白湖商馆主人', why: '苏妲己的客观身份：商馆东家' },
  { text: '白湖商馆女主人', why: '苏妲己的客观身份：商馆东家' },
  { text: '村落主人', why: '殇侯的客观身份：村落之主' },
  { text: '隐秘村落的年长主人', why: '殇侯的客观身份：村落之主' },
  // NPC 之间的关系、别人的名分，与主角无关（裁定 #255 ①保留）
  { text: '主人与侍卫长', why: '苏妲己与凝羽：开局前既定的 NPC 主从' },
  { text: '小紫:主人', why: '尹馥兰与小紫：NPC 之间的主从' },
  { text: '梦中情人（已破灭）', why: '袁天罡对杨玉环：NPC 之间的关系' },
  { text: '武穆王姬妾', why: '碧姬在星月湖的旧身份：岳帅的姬妾' },
  { text: '岳帅（岳鸟人）妻妾', why: '碧姬的身份概括：岳帅的妻妾，开局前既定' },
  { text: '襄邑侯正妻', why: '孙寿在吕氏的身份：吕冀之妻' },
  { text: '岳帅姬妾', why: '云苍峰的共同记忆：谢艺找的是岳帅的姬妾' },
  { text: '韦太后宫女', why: '不是名分：「韦太后」＋「宫女」连读出的「后宫」' },
  // 关卡预填的玩家关系：只写客观归属，不是亲密名分（R-087 核心规则；逐条定论见上面「B2 白名单：内置关卡预填的玩家关系」）
  { text: '契约主人（程宗扬受其契约约束）', why: '苏妲己是主角的契约主人，开局既定，方向是她对主角' },
  { text: '主人/忠诚仆从', why: '黛绮丝的预填关系：仆从，非亲密名分' },
  { text: '为主子效命', why: '曹季兴的预填关系：随从，非亲密名分' },
  // 关卡静态卡 description 写的当关客观身份：主角的直属军士、护卫，非亲密名分（R-087 核心规则准许；静态卡由 staticCardsNoIntimateTitles 管）
  { text: '却是主子最锋利的爪牙', why: '吴三桂：星月湖大营程宗扬直属军士' },
  { text: '偏又对主人言听计从', why: '青面兽：兽蛮护卫' },
  { text: '随时准备为主人撕碎所有敌', why: '金兀术：兽蛮武士' },
  ...CLAUSE_FILE.exemptClauses.map(item => ({ text: item.clause, why: `门禁清单例外（${item.id}）：${item.why}` })),
];
/** 整段文字里未确认名分时不该出现的句子：去掉白名单原文和禁令行后，仍肯定地写了称呼或名分的分句。 */
const titleLeaks = text => {
  // 「关系标签「…」」是存档自己的标签回显，不是静态文字
  let rest = String(text).replace(/\\n/g, '\n').replace(/关系标签「[^」]*」/g, '');
  for (const { text: allowed } of ALLOWED) rest = rest.split(allowed).join('');
  return rest.split(/[；\n]/)
    .filter(clause => !/【关系身份门禁】|【本阶段禁用】/.test(clause))
    .filter(clause => [...clause.matchAll(TITLE_RE)].some(match => !NEGATION_RE.test(clause.slice(0, match.index))))
    .map(clause => clause.trim().slice(0, 160));
};
const PLAYER_ID = 'liuchao.character.cheng_zongyang';
const stageIdsAll = () => readdirSync(DATA_DIR).filter(file => file.endsWith('.json')).map(file => file.replace(/\.json$/, ''));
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
  return cast;
};
/** 模块演出路径：把一拍的同场人物收到只剩主角和这个人（在场名额有限），返回 [普通, 压缩] 提示词；这个人进不了场返回 undefined。 */
const modulePromptsFor = (packet, save, characterId) => {
  const copy = structuredClone(save);
  const event = copy.世界.状态.剧本模组.events.find(item => item.playerCompletionContract?.actions?.length);
  event.relatedCharacterIds = [PLAYER_ID, characterId];
  const { capsule, texts } = modulePrompts(packet, copy, event.id);
  return capsule.presentActors.some(actor => actor.characterId === characterId) ? texts : undefined;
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
    for (const text of original.texts) assert.deepEqual(titleLeaks(text).filter(line => /主人/.test(line)), [], `${name} ${eventId}`);
    // 同场只留她一人，保证人物卡（姿态层）进得了模块提示词
    const texts = modulePromptsFor(packet, save, id);
    for (const [entry, text] of [['人物卡', JSON.stringify(readNpcCard(save, id))], ['旧提示词', buildScenarioStoryPrompt(save, name)], ['普通', texts[0]], ['压缩', texts[1]]]) {
      assert.match(text, new RegExp(`${name}·本人姿态形态`), `${name} ${entry}：姿态层在`);
      assert.deepEqual(titleLeaks(text).filter(line => /主人/.test(line)), [], `${name} ${entry}`);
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

test('全员陌生人态：37 关每个人物过人物卡、旧提示词、普通与压缩模块提示词，称呼和名分零泄漏', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const stageIds = stageIdsAll();
  assert.equal(stageIds.length, 37);
  const ids = new Set();
  const found = new Set();
  let cards = 0;
  let staged = 0;
  for (const stageId of stageIds) {
    const { save, packet } = await openStage(stageId);
    for (const character of relabelAll(save, '陌生人')) {
      cards += 1;
      ids.add(character.id);
      const modules = modulePromptsFor(packet, save, character.id);
      if (modules) staged += 1;
      const entries = [['人物卡', JSON.stringify(readNpcCard(save, character.id))], ['旧提示词', buildScenarioStoryPrompt(save, character.name)], ['普通模块提示词', modules?.[0] || ''], ['压缩模块提示词', modules?.[1] || '']];
      for (const [entry, text] of entries) for (const leak of titleLeaks(text)) found.add(`${character.name}（${character.id}）${entry}：${leak}`);
    }
  }
  assert.deepEqual([...found].sort(), [], `未确认名分时泄漏：\n${[...found].sort().slice(0, 40).join('\n')}`);
  assert.equal(cards, 1359, '37 关人物卡（不含主角）');
  assert.equal(ids.size, 240, '不同人物 id');
  assert.ok(staged >= 1300, `进得了模块演出在场名单的：${staged}`);
});

test('全员、全别名：总表每个人物的本名和别名，加姿态／亲密档案的每个名字，本人 id 和借名的陌生 id 各跑一遍，零泄漏', async () => {
  const { readNpcCard } = await cardPromise;
  const { buildScenarioStoryPrompt } = await storyPromise;
  const { resolveScenarioCharacters, getRegistryIdByName } = await modPromise;
  const { STANCE_PROFILES } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  const registry = readJson(new URL('../src/modules/scenarioMods/builtins/character-registry.json', import.meta.url)).characters;
  const names = new Set([
    ...registry.flatMap(entry => [entry.canonicalName, ...(entry.aliases || [])]),
    ...STANCE_PROFILES.flatMap(profile => profile.names),
    ...INTIMACY_PROFILES.flatMap(profile => profile.names),
  ]);
  const stageId = 'lyg.changgan_begins';
  const found = new Set();
  let resolved = 0;
  const check = (character, label, tag) => {
    const save = saveFor(character, stageId, { label });
    for (const [entry, text] of [['人物卡', JSON.stringify(readNpcCard(save, character.id))], ['旧提示词', buildScenarioStoryPrompt(save, character.name)]])
      for (const leak of titleLeaks(text)) found.add(`${character.name}（${character.id}，${tag}「${label}」）${entry}：${leak}`);
  };
  for (const name of names) {
    // 本人：按这个名字从总表还原出人物卡（还原不了的是敌人种类等，没有按名的人物卡）
    const own = { name, id: getRegistryIdByName(name) };
    if (own.id && own.id !== PLAYER_ID && resolveScenarioCharacters([own], stageId) === 1) {
      resolved += 1;
      for (const label of ['陌生人', '旧识']) check(own, label, '本人');
    }
    // 借名：另一个人物 id 顶着这个名字（襄城君那种），即便这个 id 自己确认了名分，档案主人没确认也不放
    for (const label of ['陌生人', '侍妾']) check({ id: 'test.character.alias_probe', name, profile: { notes: [] } }, label, '借名');
  }
  assert.deepEqual([...found].sort(), [], `未确认名分时泄漏：\n${[...found].sort().slice(0, 40).join('\n')}`);
  assert.equal(registry.length, 336, '总表人物数');
  assert.equal(names.size, 467, '本名＋别名＋档案名');
  assert.ok(resolved >= 440, `按名还原出人物卡的名字数：${resolved}`);
});

test('确认名分后全员恢复：关系标签写明名分时，各入口的输出与不过门禁时逐字相同', async () => {
  const { applyRelationGate, gateRelationClauses } = await standingPromise;
  const { getRegistrySpeechStyleById } = await modPromise;
  const { STANCE_PROFILES } = await loadTs('../src/modules/scenarioMods/stanceProfiles.ts');
  const { INTIMACY_PROFILES } = await loadTs('../src/modules/scenarioMods/intimacyProfiles.ts');
  let gated = 0;
  for (const { character } of await allResolved()) {
    const notes = (character.profile?.notes || []).filter(note => !note.startsWith('【关系身份门禁】'));
    assert.deepEqual(applyRelationGate(notes, 'bonded', character.id), notes, `${character.name}：名分确立后备注原样`);
    if (applyRelationGate(notes, 'unattached', character.id).join('\n') !== notes.join('\n')) gated += 1;
    const speech = getRegistrySpeechStyleById(character.id);
    assert.equal(gateRelationClauses(speech, 'bonded', character.id, true), speech);
  }
  assert.ok(gated > 200, `未归入时有备注被门禁收走的人物卡数：${gated}`);
  for (const line of [...STANCE_PROFILES.flatMap(profile => [...profile.constant, ...Object.values(profile.bands).flat()]), ...INTIMACY_PROFILES.flatMap(profile => [...profile.hardLimits, ...profile.preferences, ...(profile.tiers || []).flatMap(tier => tier.reveals)])])
    assert.equal(gateRelationClauses(line, 'bonded', 'test.character.nobody', true), line);
  // 亲密档案（硬约束常驻，私密行要入口、在场、好感、年龄四道门都过才发）：未确认名分时同样不带称呼和名分
  const { getRegistryIdByName } = await modPromise;
  let cut = 0;
  for (const profile of INTIMACY_PROFILES) {
    const owner = getRegistryIdByName(profile.names[0]);
    if (owner in CLAUSE_FILE.exemptCharacters) continue;
    for (const [fine, lines] of [[false, profile.hardLimits], [true, [profile.physical || '', ...profile.preferences, ...(profile.tiers || []).flatMap(tier => tier.reveals)]]]) {
      for (const line of lines) {
        const kept = gateRelationClauses(line, 'unattached', owner, fine);
        if (kept !== line) cut += 1;
        assert.deepEqual(titleLeaks(kept), [], `${profile.names[0]}：${line}`);
      }
    }
  }
  assert.equal(cut, 7, '亲密档案里被门禁收走或截短的行数');
});
