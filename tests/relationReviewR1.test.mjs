// PR #293 Codex 第 1 轮复审 P1-1～P1-6 的回归（规则库 R-033 2026-12-25、R-063、R-087）。
// 每组先按复审报告的复现步骤搭出反例，再钉修复后的行为。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { loadTs } from './loadTs.mjs';

if (!globalThis.localStorage || typeof globalThis.localStorage.getItem !== 'function') {
  const values = new Map();
  globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: key => values.delete(key), clear: () => values.clear() };
}

const { confirmedReceipt } = await import('./relationReceiptFixture.mjs');
const A = await loadTs('../src/modules/scenarioMods/acquaintanceLedger.ts');
const BC = await loadTs('../src/modules/scenarioMods/beatConsequences.ts');
const L = await loadTs('../src/modules/scenarioMods/lineRelationLabels.ts');
const LEGACY = await loadTs('../src/modules/scenarioMods/legacyRelationText.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const ID = await loadTs('../src/modules/scenarioMods/ledger/affinityIdentity.ts');
const init = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const opening = await loadTs('../src/modules/scenarioMods/qingyuOpeningPlaytest.ts');
const pack = await loadTs('../src/modules/contentPacks/index.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');
const { resolveScenarioCharacters } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
const { buildScenarioStoryPrompt } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const { readNpcCard } = await loadTs('../src/modules/scenarioMods/npcCardLayer.ts');
const { relationStandingOf } = await loadTs('../src/modules/scenarioMods/relationStanding.ts');
const legacyTable = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/legacyRelationText.json', import.meta.url), 'utf8')).characters;

const SUN_SHOU = 'liuchao.character.sun_shou', XIAO_ZI = 'liuchao.character.xiao_zi';
const NING_YU = 'liuchao.character.ning_yu', WU_ER_LANG = 'liuchao.character.wu_er_lang';
const clone = value => structuredClone(value);
const rtOf = save => save.世界.状态.剧本模组;
const recordOf = (save, id) => Object.entries(save.社交.关系).find(([key, npc]) => npc?.角色ID === id || key === id)?.[1];
const lineReceipt = label => ({ label, textId: 't', lineId: 'l', eventId: 'e', receiptId: 'r', atTurn: 1 });
const quiet = async fn => { const warn = console.warn, log = console.log; console.warn = () => {}; console.log = () => {}; try { return await fn(); } finally { console.warn = warn; console.log = log; } };

const loadFixture = key => JSON.parse(readFileSync(new URL(`./fixtures/lines-replay/${key}.json`, import.meta.url), 'utf8')).saves[0].存档数据;
const loadLikeGame = (key, mutate = () => {}) => {
  const save = loadFixture(key);
  mutate(save);
  LR.applyLoadRepairs(save);
  resolveScenarioCharacters(rtOf(save).canon.characters, rtOf(save).modId);
  return save;
};
/** 旧提示词里这个人的聚焦段。 */
const focusBlock = (save, name) => {
  const prompt = buildScenarioStoryPrompt(save, name), start = prompt.indexOf(`- ${name}（`);
  assert.ok(start >= 0, `${name} 应在旧提示词的聚焦人物里`);
  const next = prompt.indexOf('\n- ', start + 2), end = prompt.indexOf('【人物正典优先级】', start);
  return prompt.slice(start, Math.min(...[next, end].filter(at => at > 0), prompt.length));
};
const cardText = (save, id) => JSON.stringify(readNpcCard(save, id));

const read = id => pack.applyContentPackOverlays(JSON.parse(readFileSync(new URL(`../src/modules/scenarioMods/builtins/data/${id}.json`, import.meta.url), 'utf8')));
const first = read('lcq.stage_01'), fourth = read('lcq.stage_04'), hanEnd = read('lyl.han_palace_endgame');
const prefill = (mod, id) => mod.canon.playerRelationships.find(item => item.characterId === id);
function saveAtFirst(target = fourth) {
  const save = init.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), init.buildStrictScenarioInitialization(first));
  rtOf(save).nextStageId = target.manifest.id; rtOf(save).nextStageReadyId = target.manifest.id;
  return save;
}
function transition(save, target = fourth) {
  const out = init.transitionToNextScenarioStage(save, [target]);
  assert.equal(out.ok, true, out.reason);
  return out.saveData;
}
const directOpen = mod => init.applyStrictScenarioInitializationToSave(opening.createQingyuOpeningPlaytestSave(first), init.buildStrictScenarioInitialization(mod));

// ---------------------------------------------------------------- P1-1
const jiti = createJiti(import.meta.url, { interopDefault: true, alias: {
  '@': fileURLToPath(new URL('../src', import.meta.url)),
  '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
} });
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
if (!globalThis.window.location) globalThis.window.location = { hostname: 'localhost', href: 'http://localhost/' };
const { AIBidirectionalSystem } = await jiti.import(new URL('../src/utils/AIBidirectionalSystem.ts', import.meta.url).pathname);
const { validateModelCommandPipeline } = await jiti.import(new URL('../src/utils/modelCommandPipeline.ts', import.meta.url).pathname);
const JUDGE = await jiti.import(new URL('../src/modules/scenarioMods/affinityJudge.ts', import.meta.url).pathname);

/** 真实模型指令链：预处理 → 校验链 → 执行。返回执行后的存档和进了执行器的指令。 */
async function runModelCommands(save, commands) {
  return quiet(async () => {
    // 按一次主发送行动走：界面先记行动并生效（没有行动号的回包，好感 add 一律不收——PR-B 复核第三轮 M1）。
    JUDGE.noteJudgeBeat(save, undefined, ''); JUDGE.armJudgeBeat(save);
    const pre = AIBidirectionalSystem._preprocessCommands(clone(commands), save);
    const { validCommands } = await validateModelCommandPipeline(pre, save);
    for (const command of validCommands) AIBidirectionalSystem.executeCommand(command, save);
    return validCommands;
  });
}

const TITLE_PATHS = [
  "社交['关系'].孙寿.与玩家关系",
  "社交.关系['孙寿'].与玩家关系",
  "社交.关系.孙寿['与玩家关系']",
  "['社交']['关系']['孙寿']['与玩家关系']",
  `社交['关系']['${SUN_SHOU}']['与玩家关系']`,
  '社交["关系"].孙寿.与玩家关系',
  '社交[关系].孙寿.与玩家关系',
];

test('P1-1 模型用单引号括号、混写括号路径写名分：走完预处理、校验、执行，标签不变、没有名分确立，两路提示词都不出现', async () => {
  for (const key of TITLE_PATHS) {
    const save = loadLikeGame('han-mid');
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '虚与委蛇', '前提');
    await runModelCommands(save, [{ action: 'set', key, value: '正妻' }]);
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '虚与委蛇', key);
    assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached', key);
    assert.doesNotMatch(focusBlock(save, '孙寿'), /正妻|老公/, key);
    assert.doesNotMatch(cardText(save, SUN_SHOU), /正妻|老公/, key);
  }
});

test('P1-1 整人、父容器用单引号括号路径写名分：名分不落档；整人写法其余字段照写', async () => {
  for (const [key, value, restWritten] of [
    ["社交['关系'].孙寿", { 与玩家关系: '正妻', 当前内心想法: '有些动摇' }, true],
    [`社交['关系']['${SUN_SHOU}']`, { 与玩家关系: '正妻', 当前内心想法: '有些动摇' }, true],
    // 父容器的单引号写法预处理不拆，整条由既有的正典字段保护拒掉；名分一样写不进去。
    ["社交['关系']", { 孙寿: { 与玩家关系: '正妻', 当前内心想法: '有些动摇' } }, false],
    ["['社交']", { 关系: { 孙寿: { 与玩家关系: '正妻' } } }, false],
  ]) {
    const save = loadLikeGame('han-mid');
    await runModelCommands(save, [{ action: 'set', key, value }]);
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '虚与委蛇', key);
    assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached', key);
    if (restWritten) assert.equal(recordOf(save, SUN_SHOU).当前内心想法, '有些动摇', key);
  }
});

test('P1-1 校验链自己再核一次（不靠预处理）：归一化后的单字段、整人、父容器写名分都拦；普通关系名、删除、同文照过', async () => {
  const run = async (commands, mutate = () => {}) => {
    const save = loadLikeGame('han-mid', mutate);
    return { save, ...(await quiet(() => validateModelCommandPipeline(clone(commands), save))) };
  };
  const single = await run([{ action: 'set', key: "社交['关系'].孙寿.与玩家关系", value: '正妻' }]);
  assert.equal(single.validCommands.length, 0);
  assert.match(single.rejectedCommands[0].errors.join(), /名分/);
  const byId = await run([{ action: 'set', key: `社交.关系.["${SUN_SHOU}"].与玩家关系`, value: '已是情人' }]);
  assert.equal(byId.validCommands.length, 0);
  // 整人、父容器（正常由预处理拆成逐字段，这里直接送进校验链）：名分那一项先被去掉并留告警；其余部分照常过后面的护栏。
  for (const [key, value] of [
    [`社交.关系.["${SUN_SHOU}"]`, { 与玩家关系: '侍妾', 当前内心想法: '动摇' }],
    ['社交.关系', { 孙寿: { 与玩家关系: '正妻', 当前内心想法: '动摇' } }],
    ['社交', { 关系: { 孙寿: { 与玩家关系: '正妻' } } }],
  ]) {
    const out = await run([{ action: 'set', key, value }]);
    assert.ok(!/侍妾|正妻/.test(JSON.stringify(out.validCommands)), key);
    assert.ok(out.warnings.some(text => /名分/.test(text)), key);
  }
  // 放行：普通关系名、删除、与现值逐字相同。
  assert.equal((await run([{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: '亦敌亦友' }])).validCommands.length, 1);
  assert.equal((await run([{ action: 'delete', key: '社交.关系.孙寿.与玩家关系' }])).validCommands.length, 1);
  const same = await run([{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: '情人' }], save => {
    recordOf(save, SUN_SHOU).与玩家关系 = '情人'; rtOf(save).lineRelationLabels = { [SUN_SHOU]: confirmedReceipt(rtOf(save), SUN_SHOU, '情人') };
  });
  assert.equal(same.validCommands.length, 1);
  // 多一个空格就不是同文。
  const padded = await run([{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: '情人 ' }], save => {
    recordOf(save, SUN_SHOU).与玩家关系 = '情人'; rtOf(save).lineRelationLabels = { [SUN_SHOU]: confirmedReceipt(rtOf(save), SUN_SHOU, '情人') };
  });
  assert.equal(padded.validCommands.length, 0);
});

test('P1-1 同一条路径写法也绕不过好感门：单引号括号路径 set／delete 好感度被拒，路径解析与执行器一致', async () => {
  assert.deepEqual(ID.splitRecordPath("社交['关系'].孙寿.与玩家关系"), ['社交', '关系', '孙寿', '与玩家关系']);
  assert.deepEqual(ID.splitRecordPath(`社交.关系.["${SUN_SHOU}"].好感度`), ['社交', '关系', SUN_SHOU, '好感度']);
  assert.deepEqual(ID.splitRecordPath(`社交['关系']['${SUN_SHOU}']`), ['社交', '关系', SUN_SHOU]);
  for (const action of ['set', 'delete']) {
    const save = loadLikeGame('han-mid');
    const before = recordOf(save, SUN_SHOU).好感度;
    await runModelCommands(save, [{ action, key: "社交['关系'].孙寿.好感度", value: 100 }]);
    assert.equal(recordOf(save, SUN_SHOU).好感度, before, action);
  }
});

// ---------------------------------------------------------------- P1-2
test('P1-2 名分写入判定：肯定句都拦（含旧表里的全部旧名分写法）；否定、过去、假扮按分句和转折限定；仆从、主仆不是亲密名分', () => {
  for (const label of ['夫妾', '妻子', '小妾', '不是朋友而是正妻', '不是下属，而是侍妾', '名为主仆，实为情人', '不只是朋友，更是恋人', '虽不是正妻，却是侍妾',
    '爱妾', '妻妾', '未婚夫妻', '老婆', '丈夫', '情侣', '程宗扬的女人', '房中人', '通房丫头', '外室', '侧室', '情人', '正妻', '已是情人', '同行搭档/情人', '程宗扬之妻']) {
    assert.equal(A.claimsIntimateTitle(label), true, label);
  }
  for (const label of ['不再是情人', '前任未婚妻', '已不是夫妻', '早已不是情人', '曾经的恋人', '前妻', '旧情人', '前未婚妻', '不是情人', '并非夫妻', '不是正妻而是朋友',
    '下属，不是情人', '假扮夫妻', '名义上的夫妻', '拒绝成为侍妾', '尚未成为侍妾', '仆从', '主仆', '主从', '主人/忠诚仆从', '为主子效命', '投靠为主仆', '知情人', '朋友', '同伴', '相识', '陌生人',
    '镖头夫人', '吕冀之妻', '有夫之妇', '大夫', '曹老公公', '同行伴侣', '']) {
    assert.equal(A.claimsIntimateTitle(label), false, label);
  }
  // 旧表里每一条「旧关系名 → 现文」：旧文是白名单认作名分的，写入判定一定也拦得住（两套词表不许各漏各的）。
  for (const [id, entry] of Object.entries(legacyTable)) for (const from of Object.keys(entry.relation || {})) {
    if (A.affirmsRelation(from, A.INTIMATE_TITLE_RE)) assert.equal(A.claimsIntimateTitle(from), true, `${id} ${from}`);
  }
  // 复审点名的旧表原文。
  assert.ok(Object.values(legacyTable).some(entry => Object.keys(entry.relation || {}).concat(...Object.values(entry.affiliationRole || {}).map(Object.keys)).some(text => text.includes('夫妾'))), '旧表确有「夫妾」');
});

test('P1-2 内置关预填的关系名没有一条被写入判定当成名分（判定放宽后不误伤现有内容）', () => {
  const dir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
  const stages = readdirSync(dir).filter(file => file.endsWith('.json')).map(file => JSON.parse(readFileSync(new URL(file, dir), 'utf8')));
  stages.push(JSON.parse(readFileSync(new URL('../src/modules/contentPacks/packs/qin/stage-qin-xianyang.json', import.meta.url), 'utf8')));
  const labels = stages.flatMap(stage => (stage.canon?.playerRelationships || []).map(item => item.relation));
  assert.ok(labels.length > 400, '前提：扫到了各关预填');
  assert.deepEqual([...new Set(labels.filter(label => A.claimsIntimateTitle(label)))], []);
});

test('P1-2 两个写入口同一套判定：模型指令链、国家线拍后果（检查与结算）都拦肯定句、放否定句；主仆、仆从两个入口都不许写', async () => {
  for (const [label, written] of [['夫妾', false], ['妻子', false], ['小妾', false], ['不是朋友而是正妻', false], ['不再是情人', true], ['前任未婚妻', true], ['仆从', false], ['主仆', false], ['不是主仆', true]]) {
    const save = loadLikeGame('han-mid');
    await runModelCommands(save, [{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: label }]);
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, written ? label : '虚与委蛇', `模型写「${label}」`);
  }
  const known = { characterIds: new Set([SUN_SHOU]) };
  const consequence = relation => ({ kind: 'relationLabel', characterId: SUN_SHOU, relation });
  for (const label of ['夫妾', '妻子', '小妾', '不是朋友而是正妻']) {
    assert.match(String(BC.checkBeatConsequence(consequence(label), known)), /intimate title|joined\/settled/, label);
    const save = { 社交: { 关系: { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 90, 与玩家关系: '虚与委蛇' } } } };
    assert.equal(BC.settleBeatConsequences(save, { worldTurn: 1 }, { id: 'test.event', consequences: [consequence(label)] }, 'act', 'success', () => true), 0, label);
    assert.equal(save.社交.关系[SUN_SHOU].与玩家关系, '虚与委蛇', label);
  }
  // 主仆涉及归属解锁：国家线校验原有的 JOINED_RELATION_RE 保护不因这次修名分取消；模型一侧 PR-B 起同样拒写（上面的「仆从」「主仆」）。
  assert.match(String(BC.checkBeatConsequence(consequence('主仆'), known)), /joined\/settled/);
  assert.match(String(BC.checkBeatConsequence(consequence('投靠'), known)), /joined\/settled/);
  assert.equal(BC.checkBeatConsequence(consequence('被救'), known), undefined);
});

// ---------------------------------------------------------------- P1-3
test('P1-3 跨关：没有回执的名分标签原文留着，但不算名分确立、不放亲密称呼、不当作当前关系写进两路提示词', () => {
  const start = saveAtFirst();
  const old = recordOf(start, NING_YU);
  old.与玩家关系 = '正妻'; old.好感度 = 88; old.记忆 = ['本局里真的发生过的一件事'];
  const after = transition(start);
  const npc = recordOf(after, NING_YU);
  assert.equal(npc.与玩家关系, '正妻', '原文保留');
  assert.equal(npc.好感度, 88, '好感保留');
  assert.deepEqual(npc.记忆, ['本局里真的发生过的一件事'], '历史保留');
  assert.equal(L.relationLabelConfirmed(after, NING_YU), false);
  assert.equal(L.effectiveRelationLabel(after, NING_YU), '');
  assert.equal(relationStandingOf(after, NING_YU), 'unattached');
  const name = fourth.canon.characters.find(c => c.id === NING_YU).name;
  const block = focusBlock(after, name);
  assert.doesNotMatch(block, /正妻/);
  assert.match(block, /与玩家：好感 88/);
  assert.doesNotMatch(cardText(after, NING_YU), /正妻/);
});

test('P1-3 跨关：人物线回执确认过的同一条标签照旧算名分确立，两路提示词按它写', () => {
  const start = saveAtFirst();
  recordOf(start, NING_YU).与玩家关系 = '正妻';
  L.noteLineRelationLabel(rtOf(start), NING_YU, confirmedReceipt(rtOf(start), NING_YU, '正妻'));
  const after = transition(start);
  assert.equal(L.relationLabelConfirmed(after, NING_YU), true);
  assert.equal(L.effectiveRelationLabel(after, NING_YU), '正妻');
  assert.equal(relationStandingOf(after, NING_YU), 'bonded');
  const name = fourth.canon.characters.find(c => c.id === NING_YU).name;
  assert.match(focusBlock(after, name), /与玩家：正妻（好感/);
  assert.match(cardText(after, NING_YU), /正妻/);
});

test('P1-3 读档：han-mid 孙寿标签改成没有回执的名分，两路提示词都不放「老公」；有回执才放', () => {
  for (const label of ['正妻', '情人', '侍妾', '夫妻']) {
    const save = loadLikeGame('han-mid');
    recordOf(save, SUN_SHOU).与玩家关系 = label;
    LR.applyLoadRepairs(save);
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, label, '原文不删');
    assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached', label);
    assert.doesNotMatch(buildScenarioStoryPrompt(save, '孙寿'), /老公/, label);
    assert.doesNotMatch(cardText(save, SUN_SHOU), /老公/, label);
    rtOf(save).lineRelationLabels = { [SUN_SHOU]: confirmedReceipt(rtOf(save), SUN_SHOU, label) };
    assert.equal(relationStandingOf(save, SUN_SHOU), 'bonded', `${label}（有回执）`);
    assert.match(buildScenarioStoryPrompt(save, '孙寿'), /老公/, `${label}（有回执）`);
  }
});

test('P1-3 有效关系标签：只去掉没确认的名分那一段，别的原样；回执比较逐字，不 trim', () => {
  const save = label => ({ 社交: { 关系: { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 10, 与玩家关系: label } } }, 世界: { 状态: { 剧本模组: {} } } });
  for (const [label, effective] of [['朋友', '朋友'], ['', ''], ['正妻', ''], ['下属/情人', '下属'], ['同行搭档／已是情人', '同行搭档'], ['不再是情人', '不再是情人'], ['主仆', '主仆'], ['主人/忠诚仆从', '主人/忠诚仆从']]) {
    assert.equal(L.effectiveRelationLabel(save(label), SUN_SHOU), effective, label);
  }
  // 归属（joined）不走名分词：没确认的「下属/情人」算已归入、不算名分确立。
  assert.equal(relationStandingOf(save('下属/情人'), SUN_SHOU), 'joined');
  assert.equal(relationStandingOf(save('主仆'), SUN_SHOU), 'joined');
  assert.equal(relationStandingOf(save('情人'), SUN_SHOU), 'unattached');
  const confirmed = save('情人');
  rtOf(confirmed).lineRelationLabels = { [SUN_SHOU]: confirmedReceipt(rtOf(confirmed), SUN_SHOU, '情人') };
  assert.equal(L.relationLabelConfirmed(confirmed, SUN_SHOU), true);
  for (const drift of ['情人 ', ' 情人', '情人\n']) {
    recordOf(confirmed, SUN_SHOU).与玩家关系 = drift;
    assert.equal(L.relationLabelConfirmed(confirmed, SUN_SHOU), false, JSON.stringify(drift));
  }
});

test('P1-3 相识账本：没确认的名分标签不记「已归入」；主仆、下属这类归属照记', () => {
  const sync = label => {
    const ledger = {};
    A.syncAcquaintanceLedger({ ledger, characterNames: new Map([[SUN_SHOU, '孙寿']]), relations: { [SUN_SHOU]: { 名字: '孙寿', 与玩家关系: label } } });
    return ledger[SUN_SHOU]?.kind;
  };
  for (const label of ['情人', '正妻', '侍妾', '夫妻', '内宅侍婢']) assert.equal(sync(label), undefined, label);
  for (const label of ['主仆', '下属', '下属/情人', '投靠为主仆']) assert.equal(sync(label), 'joined', label);
});

test('P1-3 R-087 唯一例外：预填关系标了「开局前既定」的，开档时留初始回执，算确认；没标的同文预填不算；内置关一条没标', () => {
  const target = clone(fourth);
  Object.assign(prefill(target, WU_ER_LANG), { relation: '未婚妻', establishedBeforeStart: true });
  assert.equal(validateScenarioMod(target).issues.filter(issue => /establishedBeforeStart/.test(issue.message)).length, 0);
  const direct = directOpen(target);
  assert.equal(recordOf(direct, WU_ER_LANG).与玩家关系, '未婚妻');
  assert.equal(L.relationLabelConfirmed(direct, WU_ER_LANG), true);
  assert.equal(relationStandingOf(direct, WU_ER_LANG), 'bonded');
  // 连续玩到这一关才登场：开局前既定的关系同样成立。
  const carried = transition(saveAtFirst(target), target);
  assert.equal(recordOf(carried, WU_ER_LANG).与玩家关系, '未婚妻');
  assert.equal(relationStandingOf(carried, WU_ER_LANG), 'bonded');
  // 没标的：直接开档原文照写（预填行为不变），但不算确认；连续游玩晚登场记「相识」。
  const plain = clone(fourth);
  prefill(plain, WU_ER_LANG).relation = '未婚妻';
  const plainDirect = directOpen(plain);
  assert.equal(recordOf(plainDirect, WU_ER_LANG).与玩家关系, '未婚妻');
  assert.equal(relationStandingOf(plainDirect, WU_ER_LANG), 'unattached');
  assert.equal(recordOf(transition(saveAtFirst(plain), plain), WU_ER_LANG).与玩家关系, '相识');
  // 类型不对的校验报错。
  const bad = clone(fourth);
  prefill(bad, WU_ER_LANG).establishedBeforeStart = 'yes';
  assert.ok(validateScenarioMod(bad).issues.some(issue => /establishedBeforeStart/.test(issue.path || issue.message)));
  // 哪些关系算开局前既定是剧情内容，这里不代拟：内置关一条没标。
  for (const file of ['lcq.stage_01', 'lcq.stage_04', 'lyl.han_palace_endgame', 'lyg.changgan_begins']) {
    assert.equal(read(file).canon.playerRelationships.filter(item => item.establishedBeforeStart !== undefined).length, 0, file);
  }
});

// ---------------------------------------------------------------- P1-4
test('P1-4 漏修：关系记录是姓名键、没有角色 ID 的旧档，读档后旧预填名分同样投影掉', () => {
  const strip = save => {
    const [key, npc] = Object.entries(save.社交.关系).find(([, value]) => value?.角色ID === SUN_SHOU);
    delete save.社交.关系[key]; delete npc.角色ID; delete npc.原关系键;
    save.社交.关系.孙寿 = npc;
  };
  const save = loadLikeGame('han-mid', strip);
  ID.backfillRelationshipIds(save, rtOf(save).canon.characters);
  assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '虚与委蛇');
  assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached');
  assert.doesNotMatch(cardText(save, SUN_SHOU), /老公/);
});

test('P1-4 漏修：「上次对话」回滚不经读档修补，共用的载入入口补做同一次投影；就算没投影，读端也不放亲密称呼', () => {
  // 回滚路径：校验后直接进 gameStateStore.loadFromSaveData（补人物 ID），不调 applyLoadRepairs。
  const source = readFileSync(new URL('../src/stores/gameStateStore.ts', import.meta.url), 'utf8');
  const body = source.slice(source.indexOf('loadFromSaveData(saveData: SaveData) {'));
  const backfill = body.indexOf('backfillRelationshipIds(saveData'), project = body.indexOf('projectLegacyStaticRelations(saveData)');
  assert.ok(backfill > 0 && project > backfill && project < body.indexOf('migrateCalendar(saveData)'), '投影在补 ID 之后、同一个入口里');
  // 同一顺序跑一遍：原始 han-mid 只补 ID 再投影。
  const raw = loadFixture('han-mid');
  ID.backfillRelationshipIds(raw, rtOf(raw).canon.characters);
  // 投影之前读端已经不放（P1-3）：
  resolveScenarioCharacters(rtOf(raw).canon.characters, rtOf(raw).modId);
  assert.equal(recordOf(raw, SUN_SHOU).与玩家关系, '情人', '前提：还没投影');
  assert.doesNotMatch(cardText(raw, SUN_SHOU), /老公/);
  LEGACY.projectLegacyStaticRelations(raw);
  assert.equal(recordOf(raw, SUN_SHOU).与玩家关系, '虚与委蛇');
  assert.equal(LEGACY.projectLegacyStaticRelations(raw), 0, '幂等');
});

test('P1-4 误改：存档里的静态预填已经是现文时，玩家层同文的「情人」不是旧预填，不覆盖（按 P1-3 不生效）', () => {
  const save = loadLikeGame('han-mid');
  assert.equal(prefill({ canon: rtOf(save).canon }, SUN_SHOU).relation, '虚与委蛇', '前提：已修复档，静态预填是现文');
  recordOf(save, SUN_SHOU).与玩家关系 = '情人';
  LR.applyLoadRepairs(save);
  assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '情人', '玩家层原文保留');
  assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached');
});

test('P1-4 误改：记忆只换命中的那几条，无关记录的顺序和次数不动（玩家重复记下的同一句不被去重）', () => {
  const save = loadLikeGame('han-end');
  const zi = recordOf(save, XIAO_ZI);
  const before = [...zi.记忆];
  zi.记忆.push('自记', '自记');
  assert.equal(LEGACY.projectLegacyStaticRelations(save), 0, '没有旧文可换');
  assert.deepEqual(zi.记忆, [...before, '自记', '自记']);
  // 命中旧文时也一样：只动命中的元素。
  const [oldText, newText] = Object.entries(legacyTable[XIAO_ZI].memory).find(([, to]) => to !== null);
  zi.记忆 = ['自记', oldText, '自记', '另一条', '另一条'];
  assert.ok(LEGACY.projectLegacyStaticRelations(save) > 0);
  assert.deepEqual(zi.记忆, ['自记', newText, '自记', '另一条', '另一条']);
  // 现文已经在档里：命中的旧文直接去掉，不留两条一样的预填；别的照旧。
  zi.记忆 = ['自记', oldText, '自记', newText];
  LEGACY.projectLegacyStaticRelations(save);
  assert.deepEqual(zi.记忆, ['自记', '自记', newText]);
});

// ---------------------------------------------------------------- P1-5
test('P1-5 连续游玩晚登场的人不带人物卡静态记忆：有预填关系的、只在 NPC 关系边里的都一样；人物卡「最近记忆」为空', () => {
  const after = transition(saveAtFirst(hanEnd), hanEnd);
  const known = new Set(Object.values(saveAtFirst(hanEnd).社交.关系).map(npc => npc.角色ID));
  const late = Object.values(after.社交.关系).filter(npc => !known.has(npc.角色ID));
  assert.ok(late.length > 10, '前提：汉线终局关有一批第一关没登记的人');
  const staticMemories = new Map(hanEnd.canon.characters.map(c => [c.id, c.profile?.memories || []]));
  assert.ok(late.some(npc => (staticMemories.get(npc.角色ID) || []).length > 0), '前提：其中有人物卡自带记忆的');
  assert.ok(late.some(npc => !prefill(hanEnd, npc.角色ID)), '前提：其中有只在 NPC 关系边里的');
  for (const npc of late) assert.deepEqual(npc.记忆, [], npc.名字);
  for (const name of ['小紫', '云苍峰', '秦桧', '萧遥逸']) {
    const character = hanEnd.canon.characters.find(c => c.name === name);
    assert.ok(character, name);
    assert.ok(late.some(npc => npc.角色ID === character.id), `${name} 是晚登场`);
    assert.doesNotMatch(cardText(after, character.id), /最近记忆/, name);
    // 背景留在人物资料层。
    assert.deepEqual(rtOf(after).canon.characters.find(c => c.id === character.id).profile?.memories || [], character.profile?.memories || [], name);
  }
});

test('P1-5 已有真实记忆的人不清；晚登场之后发生的事照写；直接开档照旧带人物卡记忆和预填记忆', () => {
  const start = saveAtFirst(hanEnd);
  recordOf(start, NING_YU).记忆 = ['本局里真的发生过的一件事'];
  const after = transition(start, hanEnd);
  assert.deepEqual(recordOf(after, NING_YU).记忆, ['本局里真的发生过的一件事']);
  const zi = recordOf(after, XIAO_ZI);
  zi.记忆.push('进关之后真的发生的事');
  assert.match(cardText(after, XIAO_ZI), /最近记忆：进关之后真的发生的事/);
  const direct = directOpen(hanEnd);
  const ziCard = hanEnd.canon.characters.find(c => c.id === XIAO_ZI);
  for (const memory of [...(ziCard.profile?.memories || []), ...(prefill(hanEnd, XIAO_ZI)?.memories || [])]) assert.ok(recordOf(direct, XIAO_ZI).记忆.includes(memory), memory);
  assert.ok(recordOf(direct, XIAO_ZI).记忆.length > 0, '前提：直接开档确有静态记忆');
});

// ---------------------------------------------------------------- P1-6
test('P1-6 旧提示词：标签被删只是没有标签，不回退到本关预填的关系名和好感', () => {
  const name = fourth.canon.characters.find(c => c.id === WU_ER_LANG).name, declared = prefill(fourth, WU_ER_LANG);
  assert.ok(declared.favorability > 0 && declared.relation, '前提：第四关给武二郎预填了关系名和正向好感');
  const after = transition(saveAtFirst());
  assert.equal(recordOf(after, WU_ER_LANG).好感度, 0);
  delete recordOf(after, WU_ER_LANG).与玩家关系;
  const block = focusBlock(after, name);
  assert.ok(!block.includes(`${declared.relation}（好感 ${declared.favorability}）`), block);
  assert.ok(!block.includes(declared.relation), '预填关系名不出现');
  assert.match(block, /与玩家：好感 0/);
  assert.match(block, /（好感 0）/, '姿态层同一个数');
  assert.doesNotMatch(block, new RegExp(`好感 ${declared.favorability}`));
});

test('P1-6 两路提示词：整条关系记录没有时，不从本关预填补关系名、好感、共同记忆', () => {
  const name = fourth.canon.characters.find(c => c.id === WU_ER_LANG).name, declared = prefill(fourth, WU_ER_LANG);
  const after = transition(saveAtFirst());
  const key = Object.entries(after.社交.关系).find(([, npc]) => npc?.角色ID === WU_ER_LANG)[0];
  delete after.社交.关系[key];
  const block = focusBlock(after, name);
  assert.doesNotMatch(block, /共同记忆：/);
  assert.doesNotMatch(block, /与玩家：/);
  assert.ok(!block.includes(declared.memories[0].slice(0, 8)), '预填记忆不出现');
  assert.doesNotMatch(block, new RegExp(`好感 ${declared.favorability}`));
  const card = cardText(after, WU_ER_LANG);
  assert.doesNotMatch(card, new RegExp(`好感 ${declared.favorability}`));
});

test('P1-6 对照：直接开档预填已经写进存档，两路提示词照旧按它写', () => {
  const name = fourth.canon.characters.find(c => c.id === WU_ER_LANG).name, declared = prefill(fourth, WU_ER_LANG);
  const direct = directOpen(fourth);
  const block = focusBlock(direct, name);
  assert.ok(block.includes(`与玩家：${declared.relation}（好感 ${declared.favorability}）`), block);
  assert.ok(block.includes(`共同记忆：${declared.memories[0].slice(0, 12)}`));
  assert.match(cardText(direct, WU_ER_LANG), new RegExp(`好感 ${declared.favorability}`));
});

// PR #293 第二轮，复用第一轮的真实命令链、关卡和两路提示词。
const { validateLoadedSave } = await loadTs('../src/utils/saveLoadFallback.ts');
const JING_LI = 'liuchao.character.jing_li';
async function reload(save) {
  const result = await validateLoadedSave('r2', 'slot', JSON.parse(JSON.stringify(save)), { keep: 0, readBackup: async () => null });
  assert.equal(result.status, 'ok');
  const data = result.data;
  LR.applyLoadRepairs(data);
  ID.backfillRelationshipIds(data, rtOf(data).canon.characters, () => {});
  LEGACY.projectLegacyStaticRelations(data);
  resolveScenarioCharacters(rtOf(data).canon.characters, rtOf(data).modId);
  return data;
}
const settle = (save, effect) => BC.settleBeatConsequences(save, rtOf(save), { id: 'r2.event', consequences: [effect] }, 'act', 'success', () => true);

test('R2 A 模型和国家线检查、结算同判名分，归属两边都禁', async () => {
  for (const [label, allowed] of [['结发之妻', false], ['程宗扬的结发之妻', false], ['不是朋友乃是正妻', false],
    ['朋友而非情人', true], ['不再是情人', true], ['吕冀之妻', true], ['秦桧之妻', true], ['主仆', false], ['投靠为主仆', false]]) {
    const save = loadLikeGame('han-mid');
    const npc = recordOf(save, SUN_SHOU);
    const before = npc.与玩家关系;
    const commands = await runModelCommands(save, [{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: label }]);
    assert.equal(commands.length, Number(allowed), label);
    assert.equal(npc.与玩家关系, allowed ? label : before, label);
    // 「主仆」两个字提示词的写入规则里本来就有，原文泄露只查名分那几条。
    if (!allowed && !label.includes('主仆')) {
      assert.ok(!buildScenarioStoryPrompt(save, '孙寿').includes(label), label);
      assert.ok(!cardText(save, SUN_SHOU).includes(label), label);
    }
    npc.与玩家关系 = before;
    const effect = { kind: 'relationLabel', characterId: SUN_SHOU, relation: label };
    const country = allowed;
    assert.equal(BC.checkBeatConsequence(effect, { characterIds: new Set([SUN_SHOU]) }) === undefined, country, label);
    assert.equal(settle(save, effect), Number(country), label);
    assert.equal(npc.与玩家关系, country ? label : before, label);
  }
});

test('R2 B 读档后残缺、混合、错人回执不解锁，完整提示词不泄露原文', async () => {
  for (const receipt of [{ label: '正妻' }, { ...lineReceipt('正妻'), atTurn: -1 }, { ...lineReceipt('正妻'), textId: '' },
    { ...lineReceipt('正妻'), characterId: NING_YU }, { ...lineReceipt('正妻'), initialStageId: 'lyl.han_palace_endgame' },
    { label: '正妻', initialStageId: 'lyl.han_palace_endgame', atTurn: 0 }, undefined]) {
    const original = loadLikeGame('han-mid');
    const label = receipt ? '正妻' : '情人';
    Object.assign(recordOf(original, SUN_SHOU), { 与玩家关系: label, 好感度: 0 });
    rtOf(original).lineRelationLabels = { [SUN_SHOU]: receipt };
    const save = await reload(original);
    assert.equal(recordOf(save, SUN_SHOU).与玩家关系, label);
    assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached');
    assert.doesNotMatch(buildScenarioStoryPrompt(save, '孙寿'), /老公|孙寿（(?:情人|正妻)，好感|与玩家：(?:情人|正妻)/);
    const control = clone(save);
    delete recordOf(control, SUN_SHOU).与玩家关系;
    assert.equal(cardText(save, SUN_SHOU), cardText(control, SUN_SHOU));
    assert.equal(buildScenarioStoryPrompt(save, '孙寿'), buildScenarioStoryPrompt(control, '孙寿'));
  }
});

test('R2 C 惊理无论名分是否确认，模型和事件都可越过原 19 上限', async () => {
  for (const label of ['相识', '情人', '不再是情人', '朋友而非情人', '不是主仆', '心腹']) {
    const save = loadLikeGame('han-mid');
    const npc = recordOf(save, JING_LI);
    Object.assign(npc, { 好感度: 19, 与玩家关系: '相识' });
    // 心腹是归属标签：模型写不进（PR-B），这里直接摆进存档，只看标签本身对上限的作用。
    if (label === '心腹') assert.equal((await runModelCommands(clone(save), [{ action: 'set', key: '社交.关系.惊理.与玩家关系', value: label }])).length, 0, '模型写「心腹」被拒');
    if (label === '情人' || label === '心腹') npc.与玩家关系 = label;
    else await runModelCommands(save, [{ action: 'set', key: '社交.关系.惊理.与玩家关系', value: label }]);
    assert.equal(npc.与玩家关系, label);
    const other = clone(save);
    await runModelCommands(save, [{ action: 'add', key: '社交.关系.惊理.好感度', value: 3 }]);
    settle(other, { kind: 'affinityGrant', characterId: JING_LI, grade: 'normal', requirePresent: false });
    for (const data of [save, other]) assert.equal(recordOf(data, JING_LI).好感度, 22, label);
  }
});

test('合成上限：模型 add 和事件奖励均截断，无回执名分不解除，肯定归属解除', async () => {
  const { AFFINITY_CAPS } = await loadTs('../src/modules/scenarioMods/affinityCaps.ts');
  AFFINITY_CAPS.push({ names: ['惊理'], cap: 19, reason: '合成上限', liftedBy: '归属' });
  try {
    for (const [label, expected] of [['相识', 19], ['情人', 19], ['不是主仆', 19], ['心腹', 21]]) {
      const save = loadLikeGame('han-mid');
      Object.assign(recordOf(save, JING_LI), { 好感度: 18, 与玩家关系: label });
      assert.equal(L.relationLabelConfirmed(save, JING_LI), false, label);
      const other = clone(save);
      const commands = await runModelCommands(save, [{ action: 'add', key: '社交.关系.惊理.好感度', value: 3 }]);
      assert.deepEqual(commands.map(c => [c.action, c.value]), [['add', expected - 18]], label);
      assert.equal(recordOf(save, JING_LI).好感度, expected, label);
      settle(other, { kind: 'affinityGrant', characterId: JING_LI, grade: 'normal', requirePresent: false });
      assert.equal(recordOf(other, JING_LI).好感度, expected, label);
    }
  } finally {
    AFFINITY_CAPS.pop();
  }
});

test('R2 D 孙寿键与凝羽名字冲突、身份待核，投影和补 ID 均保留原文及历史', async () => {
  for (const conflict of [true, false]) {
    const save = loadFixture('han-mid');
    const npc = recordOf(save, SUN_SHOU);
    delete save.社交.关系[SUN_SHOU];
    delete npc.角色ID;
    delete npc.原关系键;
    if (conflict) npc.名字 = '凝羽';
    else npc.身份待核 = true;
    npc.记忆 = ['本局记忆', '本局记忆'];
    save.社交.关系.孙寿 = npc;
    const ledger = clone(rtOf(save).acquaintances[SUN_SHOU]);
    const after = await reload(save);
    const local = Object.values(after.社交.关系).find(item => item.原关系键 === '孙寿');
    assert.ok(local.身份待核);
    assert.equal(local.与玩家关系, '情人');
    assert.deepEqual(local.记忆, npc.记忆);
    assert.deepEqual(rtOf(after).acquaintances[SUN_SHOU], ledger);
  }
});

test('R2 D 旧预填同文仍保留有独立事件的 joined', async () => {
  const save = loadFixture('han-mid');
  const ledger = rtOf(save).acquaintances[SUN_SHOU];
  ledger.atEventId = 'r2.join';
  const after = await reload(save);
  assert.equal(recordOf(after, SUN_SHOU).与玩家关系, '虚与委蛇');
  assert.deepEqual(rtOf(after).acquaintances[SUN_SHOU], ledger);
});

test('R2 E 先删除再切关、再读档，两路提示词都不恢复预填，直接开档保留', async () => {
  for (const target of [read('lcq.stage_02'), fourth]) {
    const start = saveAtFirst(target);
    const declared = prefill(target, NING_YU);
    const commands = await runModelCommands(start, [{ action: 'delete', key: '社交.关系.凝羽.与玩家关系' }]);
    assert.equal(commands.length, 1);
    assert.equal(Object.hasOwn(recordOf(start, NING_YU), '与玩家关系'), false);
    const after = transition(start, target);
    for (const data of [after, await reload(after)]) {
      assert.equal(Object.hasOwn(recordOf(data, NING_YU), '与玩家关系'), false);
      assert.match(focusBlock(data, '凝羽'), /与玩家：好感 5/);
      assert.ok(!cardText(data, NING_YU).includes(declared.relation));
    }
    const direct = directOpen(target);
    assert.equal(recordOf(direct, NING_YU).与玩家关系, declared.relation);
    assert.ok(focusBlock(direct, '凝羽').includes('与玩家：' + declared.relation));
  }
});

test('R2 B/C 同一人物线的完成拍、线主人、动作和文字必须吻合，名分确认与好感增长独立', async () => {
  const original = loadLikeGame('han-mid');
  const rt = rtOf(original);
  Object.assign(recordOf(original, JING_LI), { 好感度: 19, 与玩家关系: '情人' });
  const valid = confirmedReceipt(rt, JING_LI, '情人');
  rt.lineRelationLabels = { [JING_LI]: valid };
  const save = await reload(original);
  assert.equal(relationStandingOf(save, JING_LI), 'bonded');
  const grant = { kind: 'affinityGrant', characterId: JING_LI, grade: 'normal', requirePresent: false };
  assert.equal(settle(save, grant), 1);
  assert.equal(recordOf(save, JING_LI).好感度, 22);
  for (const patch of [{ atTurn: 2 }, { characterId: SUN_SHOU }, { eventId: '' }, { textId: 'other' },
    { lineId: 'other' }, { receiptId: 'bad' }, { label: '情人 ' }, { initialStageId: rt.modId }]) {
    rt.lineRelationLabels[JING_LI] = { ...valid, ...patch };
    assert.equal(L.relationLabelConfirmed(original, JING_LI), false, JSON.stringify(patch));
  }
  rt.lineRelationLabels[SUN_SHOU] = valid;
  recordOf(original, SUN_SHOU).与玩家关系 = valid.label;
  assert.equal(L.relationLabelConfirmed(original, SUN_SHOU), false);
  rt.lineRelationLabels[JING_LI] = valid;
  delete rt.questLineState.receipts[valid.lineId];
  assert.equal(L.relationLabelConfirmed(original, JING_LI), false);
  assert.notEqual(relationStandingOf(original, JING_LI), 'bonded');
  assert.equal(settle(original, grant), 1);
  assert.equal(recordOf(original, JING_LI).好感度, 22);
});

test('R2 B 初始回执核对声明、本人和签发关，携带到下一关仍有效', async () => {
  const stage = clone(first);
  Object.assign(prefill(stage, NING_YU), { relation: '正妻', establishedBeforeStart: true });
  const original = directOpen(stage);
  const rt = rtOf(original);
  const receipt = rt.lineRelationLabels[NING_YU];
  assert.equal(L.relationLabelConfirmed(original, NING_YU), true);
  for (const patch of [{ characterId: SUN_SHOU }, { atTurn: 0.5 }, { initialStageId: 'unknown' }, { eventId: 'mixed' }, { label: '正妻 ' }]) {
    rt.lineRelationLabels[NING_YU] = { ...receipt, ...patch };
    assert.equal(L.relationLabelConfirmed(original, NING_YU), false);
  }
  rt.lineRelationLabels[NING_YU] = receipt;
  rt.nextStageId = rt.nextStageReadyId = fourth.manifest.id;
  const after = await reload(transition(original));
  assert.equal(L.relationLabelConfirmed(after, NING_YU), true);
  assert.equal(relationStandingOf(after, NING_YU), 'bonded');
});

test('R2 A/C 否定归属和第三人称谓不揭示底线，不触发失配；国家线不能绕写主仆', async () => {
  const { shouldRevealBottomLine } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
  for (const label of ['不再是情人', '朋友而非情人', '不是主仆', '吕冀的情人']) {
    assert.equal(shouldRevealBottomLine(0, label), false, label);
    const save = loadLikeGame('han-mid');
    Object.assign(recordOf(save, SUN_SHOU), { 好感度: 0, 与玩家关系: label });
    assert.ok(!buildScenarioStoryPrompt(save, '孙寿').includes('孙寿（' + label + '，好感'));
  }
  assert.equal(shouldRevealBottomLine(0, '主仆'), true);
  const save = loadLikeGame('han-mid');
  const effect = { kind: 'relationLabel', characterId: SUN_SHOU, relation: '已是主仆' };
  assert.match(BC.checkBeatConsequence(effect, { characterIds: new Set([SUN_SHOU]) }), /joined/);
  assert.equal(settle(save, effect), 0);
});

test('R2 E 已登记者好感与记忆字段缺失，关系原文仍独立继承', () => {
  const start = saveAtFirst();
  const npc = recordOf(start, NING_YU);
  delete npc.好感度;
  delete npc.记忆;
  const result = recordOf(transition(start), NING_YU);
  assert.equal(result.与玩家关系, npc.与玩家关系);
  for (const key of ['好感度', '记忆']) assert.equal(Object.hasOwn(result, key), false, key);
});
