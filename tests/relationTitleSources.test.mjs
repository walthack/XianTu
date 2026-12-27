// 名分写入收口（规则库 R-033 2026-12-25「好感与名分独立双轴」、R-087）：
// 亲密名分只由独立人物线的确认事件写入（人物线效果 relationLabel，留回执）；模型指令、国家线拍后果都写不进去。
// 旧档里 R-087 之前随建档写进去的静态名分（归属职分、预填关系名、共同记忆）读档时定向投影成现在的文字（PR #286 合并复核 P1-1、P1-2）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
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
const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const E = await loadTs('../src/modules/scenarioMods/questLineEffects.ts');
const L = await loadTs('../src/modules/scenarioMods/lineRelationLabels.ts');
const LEGACY = await loadTs('../src/modules/scenarioMods/legacyRelationText.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { resolveScenarioCharacters } = await loadTs('../src/modules/scenarioMods/characterResolver.ts');
const { buildScenarioStoryPrompt } = await loadTs('../src/modules/scenarioMods/storyContext.ts');
const { readNpcCard } = await loadTs('../src/modules/scenarioMods/npcCardLayer.ts');
const { relationStandingOf } = await loadTs('../src/modules/scenarioMods/relationStanding.ts');
const legacyTable = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/legacyRelationText.json', import.meta.url), 'utf8')).characters;

const XIAO_ZI = 'liuchao.character.xiao_zi', SUN_SHOU = 'liuchao.character.sun_shou', BAI = 'liuchao.character.bai_nichang', RUAN = 'liuchao.character.ruan_xiang_lin';
const recordOf = (save, id) => Object.values(save.社交.关系).find(npc => npc?.角色ID === id);
const rtOf = save => save.世界.状态.剧本模组;

test('claimsIntimateTitle：声称名分的写法都认；只是带字样、否定、过去、假扮的不认；仆从、主从不是亲密名分', () => {
  for (const label of ['情人', '侍妾', '正妻', '夫妻', '未婚妻', '未婚夫妻', '道侣', '恋人', '后宫', '内宅侍婢', '程宗扬的侍妾', '已是情人', '秘密情人', '程宗扬的爱妾·正妻', '同行搭档/情人', '未婚妻与行动搭档', '夫君与侍姬', '真正臣服的母狗侍奴']) {
    assert.equal(A.claimsIntimateTitle(label), true, label);
  }
  for (const label of ['', '陌生人', '相识', '朋友', '同伴', '同行搭档', '盟友/姻亲', '敌对', '主从', '下属', '主人/忠诚仆从', '为主子效命', '投靠为主仆', '知情人', '不是情人', '并非夫妻', '拒绝成为侍妾', '尚未成为侍妾', '下属，不是情人', '前未婚妻', '旧情人', '名义上的夫妻', '假扮夫妻', '受制随行·仍摇摆不甘', '虚与委蛇', undefined, null, 42]) {
    assert.equal(A.claimsIntimateTitle(label), false, String(label));
  }
});

test('国家线拍后果 relationLabel 发不出亲密名分：内容检查报错，结算时再拦一次并记回执；普通标签照写', () => {
  const known = { characterIds: new Set([SUN_SHOU]) };
  const consequence = relation => ({ kind: 'relationLabel', characterId: SUN_SHOU, relation });
  for (const title of ['情人', '侍姬', '正妻', '未婚妻', '恋人', '内眷', '已是情妇']) {
    assert.match(String(BC.checkBeatConsequence(consequence(title), known)), /intimate title|joined\/settled/, title);
  }
  assert.equal(BC.checkBeatConsequence(consequence('被救'), known), undefined);
  // 存档里烘焙的旧事件不经检查器：结算时同样不写。
  const save = { 社交: { 关系: { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 90, 与玩家关系: '虚与委蛇' } } } };
  const runtime = { worldTurn: 3 };
  const event = { id: 'test.event', consequences: [consequence('正妻'), consequence('被救')] };
  assert.equal(BC.settleBeatConsequences(save, runtime, event, 'act', 'success', () => true), 1);
  assert.equal(save.社交.关系[SUN_SHOU].与玩家关系, '被救');
  assert.deepEqual(runtime.beatConsequenceReceipts['test.event#0:relationLabel'], { status: 'skipped', reason: 'intimate_title_not_allowed', atTurn: 3, source: 'action' });
  assert.equal(runtime.beatConsequenceReceipts['test.event#1:relationLabel'].status, 'applied');
});

const OWNER = 'test.actor', TEXT = 'test.title.r3';
const lineWith = (effects, extra = {}) => ({ version: 1, lines: [{
  id: 'line.test.title', kind: 'character', name: '测试线', entryHint: '测试', ownerCharacterIds: [OWNER], entry: { presentActor: OWNER },
  beats: [{ id: 'beat.test.title', mode: 'standalone', hostEventId: null, eventId: 'test.event', objective: '说定', completedBy: { eventActionReceipt: { eventId: 'test.event', actionId: 'act' } }, onComplete: effects }],
  ...extra,
}] });
const texts = id => ({ [TEXT]: '测试名分' })[id] ?? (() => { throw Error(`unknown text ${id}`); })();
const parseLine = (effects, extra) => Q.parseQuestLines(lineWith(effects, extra), id => (id === TEXT ? '测试名分' : id), {});

test('人物线效果 relationLabel：只许人物线写给自己的线主人，文字走文本表；别的线、别的人、未知文字解析时报错', () => {
  const parsed = parseLine([{ kind: 'relationLabel', actorId: OWNER, textId: TEXT }]);
  assert.deepEqual(parsed.lines[0].beats[0].onComplete, [{ kind: 'relationLabel', actorId: OWNER, textId: TEXT }]);
  assert.throws(() => parseLine([{ kind: 'relationLabel', actorId: 'test.other', textId: TEXT }]), /only for a character line's own owner/);
  assert.throws(() => parseLine([{ kind: 'relationLabel', actorId: OWNER, textId: TEXT }], { kind: 'side' }), /only for a character line's own owner/);
  assert.throws(() => parseLine([{ kind: 'relationLabel', actorId: OWNER, textId: TEXT }], { kind: 'secondary' }), /only for a character line's own owner/);
  assert.throws(() => parseLine([{ kind: 'relationLabel', actorId: OWNER, relation: '情人' }]), /unknown field relation/);
  assert.throws(() => Q.parseQuestLines(lineWith([{ kind: 'relationLabel', actorId: OWNER, textId: 'test.missing' }]), texts, {}), /unknown text test\.missing/);
  // 过期效果只许 setState，名分不会因为错过一拍被写上。
  const expiring = lineWith([]);
  expiring.lines[0].beats[0].onExpire = [{ kind: 'relationLabel', actorId: OWNER, textId: TEXT }];
  assert.throws(() => Q.parseQuestLines(expiring, texts, {}), /onExpire only allows unconditional setState/);
  // 引用校验登记文字 id。
  const seen = [];
  Q.validateQuestLineReferences(parsed, (kind, id) => { seen.push(`${kind}:${id}`); return true; });
  assert.ok(seen.includes(`text:${TEXT}`));
  // 现在的线数据里一条都没用：写什么名分是剧情内容，这里不代拟。
  assert.equal(Q.QUEST_LINES.flatMap(l => l.beats).flatMap(b => [...b.onComplete, ...Object.values(b.byAction || {}).flat()]).filter(e => e.kind === 'relationLabel').length, 0);
});

test('人物线效果 relationLabel：写标签并留回执；回执只认与现标签逐字相同', t => {
  const textId = Object.keys(Q.LINE_RESOURCES.texts)[0], label = Q.lineText(textId);
  const save = { 社交: { 关系: { [OWNER]: { 角色ID: OWNER, 名字: '某人', 好感度: 85, 与玩家关系: '同伴' } } }, 世界: { 状态: { 剧本模组: { worldTurn: 7 } } } };
  const r = rtOf(save);
  const ctx = line => ({ save, r, event: { id: 'test.event', name: '说定' }, receiptId: 'line.test.event.act', line });
  const own = { id: 'line.test.title', kind: 'character', ownerCharacterIds: [OWNER] };
  const effect = { kind: 'relationLabel', actorId: OWNER, textId };
  const handler = E.LINE_EFFECT_HANDLERS.relationLabel;
  // 结算前校验同样拦：不是人物线、不是线主人、没有关系记录，整次不写。
  assert.throws(() => handler.validate(effect, ctx({ ...own, kind: 'side' })), /only for a character line's own owner/);
  assert.throws(() => handler.validate(effect, ctx({ ...own, ownerCharacterIds: ['test.other'] })), /only for a character line's own owner/);
  assert.throws(() => handler.validate({ ...effect, actorId: 'test.absent' }, ctx({ ...own, ownerCharacterIds: ['test.absent'] })), /line owner missing/);
  assert.equal(L.relationLabelConfirmed(save, OWNER), false);
  handler.validate(effect, ctx(own));
  const fixture = lineWith([effect]).lines[0];
  Q.QUEST_LINES.push(fixture);
  t.after(() => Q.QUEST_LINES.splice(Q.QUEST_LINES.indexOf(fixture), 1));
  r.questLineState = { version: 1, receipts: { 'beat.test.title': { receiptId: ctx(own).receiptId, turn: 7, outcome: 'success' } } };
  handler.apply(effect, ctx(own));
  assert.equal(save.社交.关系[OWNER].与玩家关系, label);
  assert.equal(save.社交.关系[OWNER].好感度, 85, '写名分不动好感');
  assert.deepEqual(r.lineRelationLabels[OWNER], { label, textId, lineId: 'line.test.title', eventId: 'test.event', receiptId: 'line.test.event.act', atTurn: 7 });
  assert.equal(L.relationLabelConfirmed(save, OWNER), true);
  // 之后标签被改成别的：回执还在，但不再算「人物线确认过的就是现在这条」。
  save.社交.关系[OWNER].与玩家关系 = '仇人';
  assert.equal(L.relationLabelConfirmed(save, OWNER), false);
});

// ---- 旧档定向投影（PR #286 合并复核 P1-1、P1-2）----
const loadFixture = key => {
  const save = JSON.parse(readFileSync(new URL(`./fixtures/lines-replay/${key}.json`, import.meta.url), 'utf8')).saves[0].存档数据;
  return save;
};
const loadLikeGame = key => {
  const save = loadFixture(key);
  LR.applyLoadRepairs(save);
  // Node 下读档对账依赖 webpack 的那一步不跑，直接调总表还原（与复核时的复现步骤相同）。
  resolveScenarioCharacters(rtOf(save).canon.characters, rtOf(save).modId);
  return save;
};
const focusBlock = (save, name) => {
  const prompt = buildScenarioStoryPrompt(save, name), start = prompt.indexOf(`- ${name}（`);
  assert.ok(start >= 0, `${name} 应在旧提示词的聚焦人物里`);
  return prompt.slice(start, prompt.indexOf('【人物正典优先级】', start));
};

/** 这段里由存档归属和存档关系来的两行（「归属：」「关系：」）。禁令行、总表静态备注不在这次投影范围内。 */
const own = block => block.split('\n').filter(line => /^  (归属|关系)：/.test(line)).join('\n');

for (const key of ['han-end', 'tang-mid']) {
  test(`P1-1 ${key}：旧档归属职分和共同记忆里的静态名分读档后不再进提示词；客观事实、别的势力身份、NPC 之间的关系都在`, () => {
    const raw = loadFixture(key);
    const rawZi = rtOf(raw).canon.characters.find(c => c.id === XIAO_ZI);
    assert.ok(rawZi.affiliations.some(a => a.role === '正妻'), '夹具确实是旧档：小紫归属还写着正妻');
    const save = loadLikeGame(key);
    const zi = focusBlock(save, '小紫');
    assert.match(zi, /\n  归属：舞阳侯府、黑魔海\(毒宗唯一嫡传\)、星月湖\(岳帅遗孤\)\n/, '正妻职分去掉，势力归属和别的势力身份原样');
    assert.match(zi, /共同记忆：小紫此时正在渭水闭关/, '客观事实「渭水闭关」还在');
    assert.match(zi, /小紫与白霓裳的关系：同住程宅·以小紫为首/, 'NPC 之间的关系不动');
    assert.doesNotMatch(own(zi), /正妻|夫妻|伴侣/);
    assert.equal(relationStandingOf(save, XIAO_ZI), 'unattached');
    const bai = focusBlock(save, '白霓裳');
    assert.match(bai, /\n  归属：瑶池宗\(弟子\)、舞阳侯府\(客居\)\n/);
    assert.match(bai, /与玩家：相识（好感 60）/, '关系名投影成相识，好感不动');
    assert.doesNotMatch(own(bai), /侍姬|夫君|双修/);
    const ruan = focusBlock(save, '阮香琳');
    assert.match(ruan, /\n  归属：舞阳侯府、威远镖局\(镖头夫人\)、林州小碧潭\(弟子\)\n/);
    assert.doesNotMatch(own(ruan), /侍妾|夫妾/);
    // 好感一分不动。
    for (const id of [XIAO_ZI, BAI, RUAN]) assert.equal(recordOf(save, id).好感度, recordOf(raw, id).好感度, id);
    // 幂等：再读一次不再改。
    assert.equal(LEGACY.projectLegacyStaticRelations(save), 0);
  });
}

test('P1-2 han-mid：孙寿的旧预填「情人」零确认事件，读档后不再算名分确立，两条提示词都不放「老公」', () => {
  const raw = loadFixture('han-mid');
  assert.equal(recordOf(raw, SUN_SHOU).与玩家关系, '情人', '夹具确实是旧档');
  assert.equal(rtOf(raw).acquaintances[SUN_SHOU].kind, 'joined', '旧标签当初让相识账本记了「已归入」');
  const fav = recordOf(raw, SUN_SHOU).好感度;
  const save = loadLikeGame('han-mid');
  assert.equal(recordOf(save, SUN_SHOU).与玩家关系, '虚与委蛇');
  assert.equal(recordOf(save, SUN_SHOU).好感度, fav, '好感不动');
  assert.equal(rtOf(save).acquaintances[SUN_SHOU].kind, 'encountered', '由那句旧预填记下的「已归入」跟着降回见过');
  assert.equal(relationStandingOf(save, SUN_SHOU), 'unattached');
  assert.doesNotMatch(buildScenarioStoryPrompt(save, '孙寿'), /老公/);
  assert.doesNotMatch(JSON.stringify(readNpcCard(save, SUN_SHOU)), /老公/);
});

test('旧预填未确认／人物线真实确认／玩家改写 三种状态：只有第一种被投影', () => {
  const state = mutate => { const save = loadFixture('han-mid'); mutate(save); LR.applyLoadRepairs(save); resolveScenarioCharacters(rtOf(save).canon.characters, rtOf(save).modId); return save; };
  // ① 旧预填未确认：投影。
  const stale = state(() => {});
  assert.equal(recordOf(stale, SUN_SHOU).与玩家关系, '虚与委蛇');
  assert.equal(relationStandingOf(stale, SUN_SHOU), 'unattached');
  // ② 人物线确认事件写下的同文名分（有回执，标签与回执逐字相同）：保留，照旧算名分确立。
  const confirmed = state(save => { rtOf(save).lineRelationLabels = { [SUN_SHOU]: confirmedReceipt(rtOf(save), SUN_SHOU, '情人') }; });
  assert.equal(recordOf(confirmed, SUN_SHOU).与玩家关系, '情人');
  assert.equal(relationStandingOf(confirmed, SUN_SHOU), 'bonded');
  assert.equal(rtOf(confirmed).acquaintances[SUN_SHOU].kind, 'joined');
  assert.match(buildScenarioStoryPrompt(confirmed, '孙寿'), /老公/, '确认过的名分照旧放开亲密称呼');
  // ③ 玩家（或之后的剧情）改写过的标签：对不上旧文，原样保留——不按关键词重置。
  for (const label of ['挚爱情人', '情人（长安定情）', '侍妾']) {
    const rewritten = state(save => { recordOf(save, SUN_SHOU).与玩家关系 = label; });
    assert.equal(recordOf(rewritten, SUN_SHOU).与玩家关系, label, label);
  }
  // 回执写的是别的标签：标签对不上回执，仍按旧预填投影。
  const mismatch = state(save => { rtOf(save).lineRelationLabels = { [SUN_SHOU]: { label: '侍妾', textId: 't', lineId: 'l', eventId: 'e', receiptId: 'r', atTurn: 1 } }; });
  assert.equal(recordOf(mismatch, SUN_SHOU).与玩家关系, '虚与委蛇');
});

test('投影只动逐字对上的已知旧文：别人身上的同一句话、多一个字的、别的势力下的同一职分、不在表里的人都不动', () => {
  const zi = legacyTable[XIAO_ZI];
  assert.equal(zi.relation['夫妻'], '同行搭档');
  assert.equal(zi.memory['小紫是程宗扬的正妻，此时正在渭水闭关'], '小紫此时正在渭水闭关');
  const save = {
    社交: { 关系: {
      [XIAO_ZI]: { 角色ID: XIAO_ZI, 名字: '小紫', 好感度: 96, 与玩家关系: '夫妻', 记忆: ['小紫是程宗扬的正妻，此时正在渭水闭关', '玩家自己记下的一句：她是我的正妻', '小紫此时正在渭水闭关'] },
      'test.someone': { 角色ID: 'test.someone', 名字: '路人', 好感度: 50, 与玩家关系: '夫妻', 记忆: ['小紫是程宗扬的正妻，此时正在渭水闭关'] },
      [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 30, 与玩家关系: '情人 ', 记忆: [] },
    } },
    世界: { 状态: { 剧本模组: { modId: 'lyg.changgan_begins', canon: {
      characters: [
        { id: XIAO_ZI, name: '小紫', affiliations: [{ factionId: 'lyg.faction.wuyang_houfu', role: '正妻' }, { factionId: 'test.faction', role: '正妻' }, { factionId: 'liuchao.faction.hei_mo_hai', role: '毒宗唯一嫡传' }] },
        { id: 'test.someone', name: '路人', affiliations: [{ factionId: 'lyg.faction.wuyang_houfu', role: '正妻' }] },
      ],
      playerRelationships: [
        { characterId: XIAO_ZI, relation: '夫妻', favorability: 90, memories: ['小紫是程宗扬的正妻，此时正在渭水闭关'] },
        { characterId: 'test.someone', relation: '夫妻', favorability: 50, memories: [] },
      ],
      relationships: [{ fromCharacterId: XIAO_ZI, toCharacterId: 'test.someone', relation: '夫妻' }],
    } } } },
  };
  const before = structuredClone(save);
  assert.ok(LEGACY.projectLegacyStaticRelations(save) > 0);
  const rt = rtOf(save);
  assert.deepEqual(rt.canon.characters[0].affiliations, [{ factionId: 'lyg.faction.wuyang_houfu' }, { factionId: 'test.faction', role: '正妻' }, { factionId: 'liuchao.faction.hei_mo_hai', role: '毒宗唯一嫡传' }]);
  assert.deepEqual(rt.canon.playerRelationships[0], { characterId: XIAO_ZI, relation: '同行搭档', favorability: 90, memories: ['小紫此时正在渭水闭关'] });
  assert.equal(save.社交.关系[XIAO_ZI].与玩家关系, '同行搭档');
  assert.equal(save.社交.关系[XIAO_ZI].好感度, 96);
  // 现文档里已经有一条：命中的旧文直接去掉，别的记录顺序不动（PR #293 复审 P1-4）。
  assert.deepEqual(save.社交.关系[XIAO_ZI].记忆, ['玩家自己记下的一句：她是我的正妻', '小紫此时正在渭水闭关']);
  // 不在表里的人、NPC 之间的关系、多一个空格的标签：一个字不动。
  assert.deepEqual(rt.canon.characters[1], before.世界.状态.剧本模组.canon.characters[1]);
  assert.deepEqual(rt.canon.playerRelationships[1], before.世界.状态.剧本模组.canon.playerRelationships[1]);
  assert.deepEqual(rt.canon.relationships, before.世界.状态.剧本模组.canon.relationships);
  assert.deepEqual(save.社交.关系['test.someone'], before.社交.关系['test.someone']);
  assert.deepEqual(save.社交.关系[SUN_SHOU], before.社交.关系[SUN_SHOU]);
  // 原型键不会被当成表里的键。
  const odd = { 社交: { 关系: { constructor: { 角色ID: 'constructor', 名字: 'x', 与玩家关系: 'constructor', 记忆: ['toString'] } } }, 世界: { 状态: { 剧本模组: { canon: { characters: [{ id: '__proto__', affiliations: [{ factionId: 'constructor', role: 'toString' }] }], playerRelationships: [{ characterId: 'constructor', relation: 'toString', memories: ['valueOf'] }] } } } } };
  assert.equal(LEGACY.projectLegacyStaticRelations(structuredClone(odd)), 0);
});

test('对照表本身：现在的文字里不再有亲密名分；新旧同文的条目不存在', () => {
  for (const [id, entry] of Object.entries(legacyTable)) {
    for (const [from, to] of Object.entries(entry.relation || {})) {
      assert.notEqual(from, to, id);
      assert.equal(A.claimsIntimateTitle(to), false, `${id} 关系名 ${from} → ${to}`);
    }
    for (const [from, to] of Object.entries(entry.memory || {})) assert.notEqual(from, to, id);
    for (const roles of Object.values(entry.affiliationRole || {})) for (const [from, to] of Object.entries(roles)) {
      assert.notEqual(from, to, id);
      if (to !== null) assert.equal(A.claimsIntimateTitle(to), false, `${id} 职分 ${from} → ${to}`);
    }
  }
});

// ---- 模型指令的真实预处理链（冻结文件 AIBidirectionalSystem.ts 不改，只验证它把各种写法都送进了命令门）----
test('真实指令预处理：整条 set 人物记录、整体 set 社交.关系、按 id 或名字写，名分字段都被拦下，其余字段照常', async () => {
  const jiti = createJiti(import.meta.url, { interopDefault: true, alias: {
    '@': fileURLToPath(new URL('../src', import.meta.url)),
    '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
  } });
  if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
  if (!globalThis.window.location) globalThis.window.location = { hostname: 'localhost', href: 'http://localhost/' };
  const { AIBidirectionalSystem } = await jiti.import(new URL('../src/utils/AIBidirectionalSystem.ts', import.meta.url).pathname);
  const save = () => ({
    社交: { 关系: { [SUN_SHOU]: { 角色ID: SUN_SHOU, 名字: '孙寿', 好感度: 90, 与玩家关系: '虚与委蛇', 记忆: [] } } },
    世界: { 状态: { 剧本模组: { canon: { characters: [{ id: SUN_SHOU, name: '孙寿' }] } } } },
  });
  const run = commands => AIBidirectionalSystem._preprocessCommands(commands, save());
  const labelWrites = out => out.filter(cmd => String(cmd?.key || '').endsWith('与玩家关系'));
  const quiet = async fn => { const warn = console.warn; console.warn = () => {}; try { return await fn(); } finally { console.warn = warn; } };
  await quiet(() => {
    // 字段级 set：按名字、按 id。
    assert.deepEqual(labelWrites(run([{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: '情人' }])), []);
    assert.deepEqual(labelWrites(run([{ action: 'set', key: `社交.关系.["${SUN_SHOU}"].与玩家关系`, value: '侍妾' }])), []);
    // 整条人物记录 set：被拆成逐字段 set，名分那一条丢掉，记忆等其余字段保留。
    const whole = run([{ action: 'set', key: '社交.关系.孙寿', value: { 与玩家关系: '情人', 当前内心想法: '有些动摇' } }]);
    assert.deepEqual(labelWrites(whole), []);
    assert.ok(whole.some(cmd => String(cmd.key).endsWith('当前内心想法') && cmd.value === '有些动摇'), JSON.stringify(whole));
    // 整体 set 社交.关系。
    assert.deepEqual(labelWrites(run([{ action: 'set', key: '社交.关系', value: { 孙寿: { 与玩家关系: '正妻' } } }])), []);
    // 新建人物时顺手写名分：人物照建，名分不写。
    const created = run([{ action: 'set', key: '社交.关系.柳某', value: { 名字: '柳某', 性别: '女', 与玩家关系: '情人' } }]);
    assert.deepEqual(labelWrites(created), []);
    assert.ok(created.some(cmd => String(cmd.key).endsWith('名字') && cmd.value === '柳某'));
    // 普通关系名照常通过。
    const plain = labelWrites(run([{ action: 'set', key: '社交.关系.孙寿.与玩家关系', value: '亦敌亦友' }]));
    assert.equal(plain.length, 1);
    assert.equal(plain[0].value, '亦敌亦友');
  });
});
