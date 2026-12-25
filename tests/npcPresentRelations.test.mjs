// 在场人物之间的已记录关系进 DM 提示词（旧链路 storyContext、模块化链路 presentActors），方向写法不读反。
// 起因：2026-12-25 切片里模型把吕雉、吕冀写成母子；库里记的是「吕雉 --弟弟--> 吕冀」。
import assert from 'node:assert/strict';
import test from 'node:test';
import { createJiti } from 'jiti';
import { fileURLToPath } from 'node:url';
import { readdirSync, readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';

if (!globalThis.localStorage || typeof globalThis.localStorage.getItem !== 'function') {
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)),
    removeItem: key => values.delete(key), clear: () => values.clear(),
  };
}
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;
if (!globalThis.window.location) globalThis.window.location = { hostname: 'localhost', href: 'http://localhost/' };

const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  alias: {
    '@': fileURLToPath(new URL('../src', import.meta.url)),
    '@/stores/characterStore': fileURLToPath(new URL('./stubs/characterStoreForAbortTest.ts', import.meta.url)),
  },
});
const load = rel => jiti.import(new URL(rel, import.meta.url).pathname);
const QUIET = ['log', 'info', 'warn', 'debug'];
const quiet = () => { const saved = {}; for (const k of QUIET) { saved[k] = console[k]; console[k] = () => {}; } return () => Object.assign(console, saved); };

const relations = await load('../src/modules/scenarioMods/npcPresentRelations.ts');
const storyContext = await load('../src/modules/scenarioMods/storyContext.ts');
const packet = await load('../src/modules/scenarioMods/legacyNarratorPacket.ts');
const presenceModule = await load('../src/modules/scenarioMods/presence.ts');

const DATA = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const stageCanon = id => JSON.parse(readFileSync(new URL(`${id}.json`, DATA), 'utf8')).canon;
const findSave = v => (v && typeof v === 'object' ? (v.世界?.状态?.剧本模组 ? v : Object.values(v).map(findSave).find(Boolean)) : null);
const fixture = rel => findSave(JSON.parse(readFileSync(new URL(`./fixtures/${rel}`, import.meta.url), 'utf8')));
const runtimeOf = save => save.世界.状态.剧本模组;
const idOf = (canon, name) => canon.characters.find(c => c.name === name).id;
const present = (canon, ...names) => names.map(name => canon.characters.find(c => c.name === name));
const PROTAGONIST = 'liuchao.character.cheng_zongyang';

test('方向：带性别的单方亲属称谓写成「乙是甲的某某」，不看边的起点终点', () => {
  // 库里两种写法都有：吕雉→吕冀「弟弟」是终点担称谓，云苍峰→云如瑶「兄长」是起点担称谓。
  const han = stageCanon('lyl.han_palace_endgame');
  const block = relations.formatPresentNpcRelations(han.relationships, present(han, '吕雉', '吕冀', '吕不疑'));
  assert.ok(block.includes('- 吕冀是吕雉的弟弟'), block);
  assert.ok(block.includes('- 吕不疑是吕雉的弟弟'), block);
  assert.ok(block.includes('- 吕冀与吕不疑的关系：兄弟'), block);
  assert.ok(!/母子|吕雉是吕冀的弟弟/.test(block), block);

  const withLabel = relation => readdirSync(DATA).map(f => JSON.parse(readFileSync(new URL(f, DATA), 'utf8')).canon)
    .find(canon => canon.relationships?.some(e => e.relation === relation));
  const elder = withLabel('兄长');
  const elderEdge = elder.relationships.find(e => e.relation === '兄长');
  assert.equal(elderEdge.fromCharacterId, idOf(elder, '云苍峰'));
  assert.ok(relations.formatPresentNpcRelations(elder.relationships, present(elder, '云苍峰', '云如瑶')).includes('- 云苍峰是云如瑶的兄长'));

  // 同一对人在别的关记成「妹」，边仍是云苍峰→云如瑶，读出来还是同一个方向。
  const younger = withLabel('妹');
  const cloud = relations.formatPresentNpcRelations(younger.relationships, present(younger, '云苍峰', '云如瑶', '云丹琉'));
  assert.ok(cloud.includes('- 云如瑶是云苍峰的妹'), cloud);
  assert.ok(cloud.includes('- 云丹琉是云苍峰的侄女'), cloud);
});

test('方向：性别分不出谁担称谓、合称、多义词一律写成不带方向的「甲与乙的关系」', () => {
  const coup = stageCanon('lyl.luoyang_coup');
  assert.ok(relations.formatPresentNpcRelations(coup.relationships, present(coup, '吕雉', '吕冀')).includes('- 吕雉与吕冀的关系：姐弟'));
  const all = readdirSync(DATA).map(f => JSON.parse(readFileSync(new URL(f, DATA), 'utf8')).canon);
  const lineFor = (a, b, relation) => {
    const canon = all.find(c => c.relationships?.some(e => e.relation === relation
      && [c.characters.find(x => x.id === e.fromCharacterId)?.name, c.characters.find(x => x.id === e.toCharacterId)?.name].sort().join() === [a, b].sort().join()));
    assert.ok(canon, `${a}/${b}/${relation}`);
    const edge = canon.relationships.find(e => e.relation === relation && [e.fromCharacterId, e.toCharacterId].includes(idOf(canon, a)) && [e.fromCharacterId, e.toCharacterId].includes(idOf(canon, b)));
    return relations.formatNpcRelationEdge(edge, new Map(canon.characters.map(c => [c.id, c])));
  };
  // 两人都是女性：「妹妹」「侄女」分不出是谁，不写成定向句。
  assert.equal(lineFor('赵飞燕', '赵合德', '妹妹'), '赵飞燕与赵合德的关系：妹妹');
  assert.equal(lineFor('赵飞燕', '赵合德', '团聚的姐妹'), '赵飞燕与赵合德的关系：团聚的姐妹');
  assert.equal(lineFor('云丹琉', '云如瑶', '侄女'), '云丹琉与云如瑶的关系：侄女');
  assert.equal(lineFor('朱老头', '小紫', '师徒'), '朱老头与小紫的关系：师徒');
  assert.equal(lineFor('吕冀', '刘骜', '名义舅父/政敌'), '吕冀与刘骜的关系：名义舅父/政敌');
  assert.equal(lineFor('武二郎', '潘金莲', '嫂子'), '潘金莲是武二郎的嫂子');
});

test('全库 37 关的边：定向句只有核对过的这几句，其余不带方向；记成「无」的不写', () => {
  const directed = new Set();
  const labels = new Set();
  let total = 0;
  for (const file of readdirSync(DATA).filter(f => f.endsWith('.json'))) {
    const canon = JSON.parse(readFileSync(new URL(file, DATA), 'utf8')).canon;
    const characters = new Map(canon.characters.map(c => [c.id, c]));
    for (const edge of canon.relationships || []) {
      total += 1;
      labels.add(edge.relation);
      const line = relations.formatNpcRelationEdge(edge, characters);
      const from = characters.get(edge.fromCharacterId).name;
      const to = characters.get(edge.toCharacterId).name;
      if (['无', '无直接关系'].includes(edge.relation)) { assert.equal(line, '', file); continue; }
      if (line === `${from}与${to}的关系：${relations.currentRelationWording(edge)}`) continue;
      // 定向句：担称谓的一方性别必须与称谓相符，另一方相反。
      const match = line.match(/^(.+)是(.+)的(.+)$/);
      assert.ok(match && match[3] === edge.relation && new Set([match[1], match[2]]).size === 2 && [from, to].includes(match[1]) && [from, to].includes(match[2]), `${file}: ${line}`);
      directed.add(line);
    }
  }
  assert.ok(total > 1000 && labels.size > 100, `${total}/${labels.size}`);
  // 这张表按原著逐句核对过；库里新增带性别的单方称谓时这里会红，核对后再加。
  assert.deepEqual([...directed].sort(), [
    '云丹琉是云苍峰的侄女', '云如瑶是云苍峰的妹', '云苍峰是云如瑶的兄长', '友通期是刘骜的宠妃', '吕不疑是吕雉的弟弟',
    '吕冀是吕雉的弟弟', '潘金莲是武二郎的嫂子', '赵飞燕是定陶王的养母', '阮香凝是定陶王的乳母',
  ].sort());
});

test('只写两端都在场的边，主角的边不算，条数有上限', () => {
  const han = stageCanon('lyl.han_palace_endgame');
  assert.equal(relations.formatPresentNpcRelations(han.relationships, present(han, '吕冀')), '');
  const everyone = relations.formatPresentNpcRelations(han.relationships, han.characters);
  const lines = everyone.split('\n').slice(1);
  assert.ok(lines.length === relations.PRESENT_NPC_RELATIONS_MAX_LINES, String(lines.length));
  const protagonistName = han.characters.find(c => c.id === PROTAGONIST).name;
  assert.ok(han.relationships.some(e => [e.fromCharacterId, e.toCharacterId].includes(PROTAGONIST)), 'fixture: 本关有主角的边');
  assert.ok(lines.every(line => !line.includes(protagonistName)), everyone);
  // 亲属边排在同门、同袍前面，不被挤出上限。
  assert.ok(lines.includes('- 吕冀是吕雉的弟弟'), everyone);
  const { byActor, others } = relations.presentNpcRelationsForCards(han.relationships, han.characters, han.characters.map(c => c.id));
  assert.ok(!byActor.has(PROTAGONIST));
  assert.ok(new Set([...byActor.values()].flat().concat(others)).size <= relations.PRESENT_NPC_RELATIONS_MAX_LINES);
  for (const list of byActor.values()) assert.ok(list.length <= relations.PRESENT_NPC_RELATIONS_MAX_PER_ACTOR);
  assert.ok(byActor.get(idOf(han, '吕冀')).includes('吕冀是吕雉的弟弟'));
  assert.ok(byActor.get(idOf(han, '吕雉')).includes('吕冀是吕雉的弟弟'));
});

test('旧链路·正式存档 han-mid（汉宫收束关）：吕冀、吕不疑在场时提示词里吕雉的关系方向可读', () => {
  const save = fixture('lines-replay/han-mid.json');
  const runtime = runtimeOf(save);
  assert.equal(runtime.modId, 'lyl.han_palace_endgame');
  const restore = quiet();
  let prompt, presence;
  try {
    presence = storyContext.computeScenarioPresence(save, '');
    prompt = storyContext.buildScenarioStoryPrompt(save, '');
  } finally { restore(); }
  assert.ok(presence.presentNames.has('吕冀') && presence.presentNames.has('吕不疑') && !presence.presentNames.has('吕雉'), [...presence.presentNames].join());
  // 吕雉不在场：聚焦人物档案里的「人物关系」行改成同一套写法，不再是「吕雉:弟弟」。
  assert.ok(prompt.includes('吕冀是吕雉的弟弟'), 'lv_ji');
  assert.ok(prompt.includes('吕不疑是吕雉的弟弟'), 'lyu_buyi');
  assert.ok(!prompt.includes('吕雉:弟弟'));
  // 在场的两人之间的边进「在场人物之间的关系」块。
  const block = prompt.slice(prompt.indexOf('【在场人物之间的关系】')).split('\n\n')[0];
  assert.ok(block.startsWith(relations.PRESENT_NPC_RELATIONS_HEADING), block.slice(0, 80));
  assert.ok(block.includes('- 吕冀与吕不疑的关系：兄弟'), block);
  assert.ok(!block.includes('吕雉') && !block.includes(save.角色.身份.名字), block);
  assert.ok(block.split('\n').length - 1 <= relations.PRESENT_NPC_RELATIONS_MAX_LINES);
});

test('旧链路·han-mid：吕雉也在场（当前拍带上她）时，块里写明吕冀、吕不疑是她的弟弟', () => {
  const save = fixture('lines-replay/han-mid.json');
  const runtime = runtimeOf(save);
  const lvZhi = idOf(runtime.canon, '吕雉');
  const restore = quiet();
  let prompt;
  try {
    const focus = storyContext.computeScenarioPresence(save, '').activeEvents[0];
    runtime.events.find(event => event.id === focus.id).relatedCharacterIds.push(lvZhi);
    assert.ok(storyContext.computeScenarioPresence(save, '').presentNames.has('吕雉'));
    prompt = storyContext.buildScenarioStoryPrompt(save, '');
  } finally { restore(); }
  const block = prompt.slice(prompt.indexOf('【在场人物之间的关系】')).split('\n\n')[0];
  assert.ok(block.includes('- 吕冀是吕雉的弟弟'), block);
  assert.ok(block.includes('- 吕不疑是吕雉的弟弟'), block);
  assert.ok(!/母子/.test(block), block);
});

async function capture(save, userMessage, eventAction) {
  setActivePinia(createPinia());
  const { useAPIManagementStore } = await load('../src/stores/apiManagementStore.ts');
  useAPIManagementStore().apiConfigs = [{ id: 'default', name: 'fixture', provider: 'custom', url: 'https://example.invalid/v1', apiKey: 'fixture-not-a-real-key', model: 'fixture', enabled: true }];
  const { AIBidirectionalSystem } = await load('../src/utils/AIBidirectionalSystem.ts');
  const { aiService } = await load('../src/services/aiService.ts');
  const calls = [];
  const original = { generate: aiService.generate, generateRaw: aiService.generateRaw };
  aiService.generate = async options => { calls.push(options); return '你看了看身边的人，没有再往前走。朱老头咳了一声，小紫笑着看向你。'; };
  aiService.generateRaw = async () => { throw new Error('unexpected generateRaw'); };
  const restore = quiet();
  try {
    await AIBidirectionalSystem.tryModularTurn(structuredClone(save),
      { ...(eventAction ? { eventAction, eventActionProvenance: 'selected' } : {}), playerIntentText: userMessage }, 'npc-present-relations-test', () => false, userMessage);
  } finally { restore(); Object.assign(aiService, original); }
  assert.ok(calls.length >= 1, 'a model request was captured');
  const system = calls[0].injects[0].content;
  const from = system.indexOf('\n场景材料：') + '\n场景材料：'.length;
  return { system, scene: JSON.parse(system.slice(from, system.indexOf('\n历史摘录（'))) };
}

test('模块化链路·试玩存档 current-han-entry（太泉余波关）：在场的朱老头、小紫带上彼此的关系', async () => {
  const save = fixture('checkpoints/current-han-entry.json');
  const runtime = runtimeOf(save);
  assert.equal(runtime.modId, 'lyl.taiquan_afterfall');
  const capsule = packet.readLocalMemoryCapsule(save);
  const byName = name => capsule.presentActors.find(actor => actor.name === name);
  assert.deepEqual(byName('朱老头').在场关系, ['朱老头与小紫的关系：师徒']);
  assert.deepEqual(byName('小紫').在场关系, ['朱老头与小紫的关系：师徒']);
  assert.equal(byName('冯源').在场关系, undefined);
  for (const actor of capsule.presentActors) assert.ok((actor.在场关系 || []).length <= relations.PRESENT_NPC_RELATIONS_MAX_PER_ACTOR);

  // 真实 tryModularTurn 管线（模型调用被截获）：自由输入这一路的场景材料只带 presentActors，关系随人物进去。
  const { system, scene } = await capture(save, '我先看看身边的人，再决定下一步。');
  const zhu = scene.presentActors.find(actor => actor.characterId === 'liuchao.character.shang_zhen_yu');
  const zi = scene.presentActors.find(actor => actor.characterId === 'liuchao.character.xiao_zi');
  assert.ok(zhu && zi, JSON.stringify(scene.presentActors.map(actor => actor.name)));
  assert.equal(zhu.在场关系.length, 1);
  assert.match(zhu.在场关系[0], /的关系：师徒$/);
  assert.deepEqual(zi.在场关系, zhu.在场关系);
  assert.ok(system.includes('"在场关系"'));
});

test('模块化链路：材料超预算精简时不丢在场关系', () => {
  const save = fixture('checkpoints/current-han-entry.json');
  const capsule = packet.readLocalMemoryCapsule(save);
  const scene = { present: capsule.presentNames, presentActors: capsule.presentActors, recentNarrative: '旧正文'.repeat(400) };
  const prompt = packet.buildCompactModuleNarrativePrompt('指令', scene, ['记忆'.repeat(300)], 200);
  assert.equal(prompt.compacted, true);
  assert.ok(prompt.system.includes('朱老头与小紫的关系：师徒'));
});

// ───────── Codex 第 1 轮复审（2026-12-25）回归 ─────────

const stageFile = id => JSON.parse(readFileSync(new URL(`${id}.json`, DATA), 'utf8'));
const ZI_BAI_OLD = '主从（小紫为程宗扬正妻，白霓裳为侍姬）';
const ZI_BAI_NOW = '同住程宅·以小紫为首';

test('性别缺失或不是男／女：带性别的称谓不写成定向句', () => {
  const edge = { fromCharacterId: 'a', toCharacterId: 'b', relation: '弟弟' };
  const line = (ga, gb) => relations.formatNpcRelationEdge(edge, new Map([['a', { id: 'a', name: '甲', gender: ga }], ['b', { id: 'b', name: '乙', gender: gb }]]));
  assert.equal(line('女', '男'), '乙是甲的弟弟');
  assert.equal(line('男', '女'), '甲是乙的弟弟');
  for (const [ga, gb] of [[undefined, '男'], ['女', undefined], ['', ''], ['未知', '男'], ['女', '其他'], ['男', '男'], ['female', 'male']]) {
    assert.equal(line(ga, gb), '甲与乙的关系：弟弟', `${ga}/${gb}`);
  }
  // 名字缺失的一端：整条不写。
  assert.equal(relations.formatNpcRelationEdge(edge, new Map([['a', { id: 'a', name: '甲', gender: '女' }]])), '');
});

test('同一对人记了两条不同的关系：两条都写（密境入门关 小紫／朱老头：忘年交、养女/恩人）', () => {
  const canon = stageCanon('lyg.mijing_rumen');
  const pair = [idOf(canon, '小紫'), idOf(canon, '朱老头')];
  const recorded = canon.relationships.filter(e => pair.includes(e.fromCharacterId) && pair.includes(e.toCharacterId)).map(e => e.relation).sort();
  assert.deepEqual(recorded, ['养女/恩人', '忘年交'], 'fixture: 这一对有两条不同的关系');
  const block = relations.formatPresentNpcRelations(canon.relationships, present(canon, '小紫', '朱老头'));
  assert.ok(block.includes('- 小紫与朱老头的关系：忘年交'), block);
  assert.ok(block.includes('- 朱老头与小紫的关系：养女/恩人'), block);
  // 关系词相同的两条边（两个方向各记一次）只写一句。
  const twice = [{ fromCharacterId: pair[0], toCharacterId: pair[1], relation: '师徒' }, { fromCharacterId: pair[1], toCharacterId: pair[0], relation: '师徒' }];
  assert.equal(relations.formatPresentNpcRelations(twice, present(canon, '小紫', '朱老头')).split('\n').length - 1, 1);
});

test('旧档名分：旧词按「起点|终点|旧词」整条换成现行写法，别的边、别的词不动', () => {
  const canon = stageCanon('lyg.han_succession');
  const zi = idOf(canon, '小紫'), bai = idOf(canon, '白霓裳');
  const people = new Map(canon.characters.map(c => [c.id, c]));
  const old = { fromCharacterId: zi, toCharacterId: bai, relation: ZI_BAI_OLD };
  assert.equal(relations.formatNpcRelationEdge(old, people), `小紫与白霓裳的关系：${ZI_BAI_NOW}`);
  // 已经是现行写法（#286 合入后的关卡数据、新开的档）：原样。
  assert.equal(relations.formatNpcRelationEdge({ ...old, relation: ZI_BAI_NOW }, people), `小紫与白霓裳的关系：${ZI_BAI_NOW}`);
  // 不按关键词删句：同样的词记在别的边上、或带「正妻」「主从」的别的词，原样发。
  const other = canon.characters.find(c => ![zi, bai, PROTAGONIST].includes(c.id));
  assert.equal(relations.formatNpcRelationEdge({ fromCharacterId: bai, toCharacterId: zi, relation: ZI_BAI_OLD.slice(0, 20) }, people), `白霓裳与小紫的关系：${ZI_BAI_OLD.slice(0, 20)}`);
  assert.equal(relations.formatNpcRelationEdge({ fromCharacterId: zi, toCharacterId: other.id, relation: '主从' }, people), `小紫与${other.name}的关系：主从`);
  assert.equal(relations.currentRelationWording({ fromCharacterId: other.id, toCharacterId: bai, relation: ZI_BAI_OLD }), ZI_BAI_OLD);
  const mijing = stageCanon('lyg.mijing_rumen');
  assert.equal(relations.currentRelationWording({ fromCharacterId: idOf(mijing, '蔡敬仲'), toCharacterId: idOf(mijing, '云如瑶'), relation: '女主人的合作者' }), '合作者');
});

test('旧档名分·真实旧档 han-end／tang-mid／tang-end：两条链路发给模型的关系句都不带正妻、侍姬', () => {
  let away = 0;
  for (const rel of ['lines-replay/han-end.json', 'lines-replay/tang-mid.json', 'lines-replay/tang-end.json']) {
    const save = fixture(rel);
    const runtime = runtimeOf(save);
    const zi = idOf(runtime.canon, '小紫'), bai = idOf(runtime.canon, '白霓裳');
    assert.ok(runtime.canon.relationships.some(e => e.fromCharacterId === zi && e.toCharacterId === bai && e.relation === ZI_BAI_OLD), `fixture ${rel}: 旧档里是旧词`);
    // 让两人都在当前拍里，两条链路都会写这条边。
    // 线末存档没有进行中的拍：旧链路用开场声明的在场人物，模块化链路指定一拍，把两人放进去。
    const restore = quiet();
    let prompt, capsule;
    try {
      runtime.opening = { ...(runtime.opening || {}), featuredCharacterIds: [...new Set([...(runtime.opening?.featuredCharacterIds || []), zi, bai])] };
      const event = runtime.events[0];
      event.relatedCharacterIds = [...new Set([...(event.relatedCharacterIds || []), zi, bai])];
      prompt = storyContext.buildScenarioStoryPrompt(save, '');
      capsule = packet.readLocalMemoryCapsule(save, { eventId: event.id });
    } finally { restore(); }
    // 整份提示词里凡是关系句（在场块、聚焦人物「人物关系」行）都不带旧词。
    assert.ok(!prompt.includes(ZI_BAI_OLD), rel);
    assert.ok(!/正妻|侍姬/.test(JSON.stringify(capsule.presentActors.map(actor => [actor.在场关系, actor.其他在场者关系]))), rel);
    const block = prompt.slice(prompt.indexOf('【在场人物之间的关系】')).split('\n\n')[0];
    const packed = JSON.stringify(capsule.presentActors);
    if (presenceModule.departedPresentNames(runtime).includes('小紫')) {
      // tang-end：小紫此时已离场，两条链路都不把她当在场，这条边不写。
      assert.ok(!block.includes('小紫') && !capsule.presentNames.includes('小紫'), `${rel}: ${block}`);
      away += 1;
      continue;
    }
    assert.ok(block.includes(`- 小紫与白霓裳的关系：${ZI_BAI_NOW}`), `${rel}: ${block}`);
    assert.ok(capsule.presentNames.includes('小紫') && capsule.presentNames.includes('白霓裳'), `${rel}: ${capsule.presentNames.join()}`);
    assert.ok(packed.includes(`小紫与白霓裳的关系：${ZI_BAI_NOW}`), `${rel}: ${packed}`);
  }
  assert.equal(away, 1, '三份旧档里只有 tang-end 小紫不在场');
});

// 洛都之变关没有现成存档：拿真实试玩存档 current-han-entry，把关卡数据（人物、关系、事件）整份换成洛都之变关的。
function luoyangCoupSave() {
  const save = fixture('checkpoints/current-han-entry.json');
  const runtime = runtimeOf(save);
  const stage = stageFile('lyl.luoyang_coup');
  const events = [stage.content?.events, stage.scenario?.events, stage.events].find(Array.isArray);
  assert.ok(events?.some(event => event.id === 'lyl.event.s06_01'), 'fixture: 洛都之变关有 s06_01');
  Object.assign(runtime, { modId: 'lyl.luoyang_coup', canon: stage.canon, events: structuredClone(events), activeEventIds: ['lyl.event.s06_01'], completedEventIds: [] });
  return save;
}

test('模块化链路·四人以上在场（洛都之变 s06_01）：人物卡只有 3 张，没进卡的赵飞燕、赵合德的姐妹关系不丢', () => {
  const save = luoyangCoupSave();
  const restore = quiet();
  let capsule;
  try { capsule = packet.readLocalMemoryCapsule(save, { eventId: 'lyl.event.s06_01' }); } finally { restore(); }
  assert.ok(capsule.presentNames.length >= 4 && capsule.presentNames.includes('赵飞燕') && capsule.presentNames.includes('赵合德'), capsule.presentNames.join());
  // 人物卡的人数预算不变。
  assert.equal(capsule.presentActors.length, 3);
  const carded = capsule.presentActors.map(actor => actor.name);
  assert.ok(!carded.includes('赵飞燕') && !carded.includes('赵合德'), carded.join());
  const all = capsule.presentActors.flatMap(actor => [...(actor.在场关系 || []), ...(actor.其他在场者关系 || [])]);
  assert.ok(all.includes('赵飞燕与赵合德的关系：团聚的姐妹'), JSON.stringify(all));
  // 两端都没有人物卡的边只挂在第一张卡上；有卡的人自己的边仍记在自己身上，每人不超过上限。
  assert.ok(capsule.presentActors[0].其他在场者关系.includes('赵飞燕与赵合德的关系：团聚的姐妹'));
  assert.ok(capsule.presentActors.slice(1).every(actor => actor.其他在场者关系 === undefined));
  for (const actor of capsule.presentActors) {
    assert.ok((actor.在场关系 || []).length <= relations.PRESENT_NPC_RELATIONS_MAX_PER_ACTOR);
    for (const line of actor.在场关系 || []) assert.ok(line.includes(actor.name), `${actor.name}: ${line}`);
  }
  assert.ok(new Set(all).size <= relations.PRESENT_NPC_RELATIONS_MAX_LINES);
  // 写出来的每一句，两端都在场名单里。
  const names = capsule.presentNames;
  for (const line of all) assert.ok(names.filter(name => line.includes(name)).length >= 2, line);
  // 材料超预算精简后仍在。
  const compact = packet.buildCompactModuleNarrativePrompt('指令', { present: capsule.presentNames, presentActors: capsule.presentActors, recentNarrative: '旧正文'.repeat(400) }, ['记忆'.repeat(300)], 200);
  assert.ok(compact.compacted && compact.system.includes('赵飞燕与赵合德的关系：团聚的姐妹'));
});

test('模块化链路·四人以上在场：自由输入的真实请求里，没进人物卡的人之间的关系也发给了模型', async () => {
  const { system, scene } = await capture(luoyangCoupSave(), '我先看看身边的人，再决定下一步。');
  assert.ok(scene.present.includes('赵飞燕') && scene.present.includes('赵合德'), scene.present.join());
  assert.ok(scene.presentActors.length <= 3);
  assert.ok(system.includes('赵飞燕与赵合德的关系：团聚的姐妹'), JSON.stringify(scene.presentActors.map(actor => [actor.name, actor.在场关系, actor.其他在场者关系])));
});

test('模块化链路·按钮拍（current-han-entry 的真实按钮）：发给模型的场景材料带在场关系', async () => {
  const save = fixture('checkpoints/current-han-entry.json');
  const runtimeModule = await load('../src/modules/scenarioMods/runtime.ts');
  const restore = quiet();
  let actions;
  try { actions = runtimeModule.getCurrentStoryEventActions(structuredClone(save)); } finally { restore(); }
  assert.ok(actions.length >= 1, 'fixture: 当前有可点的按钮');
  const action = actions[0];
  const { scene } = await capture(save, action.playerLine, action);
  // 按钮拍的材料带本轮结算与 eventId，自由输入那一路没有「行动」字段。
  assert.equal(scene.eventId, action.eventId);
  assert.equal(scene.本轮结算.行动, action.actionId);
  const zhu = scene.presentActors.find(actor => actor.characterId === 'liuchao.character.shang_zhen_yu');
  const zi = scene.presentActors.find(actor => actor.characterId === 'liuchao.character.xiao_zi');
  assert.ok(zhu && zi, JSON.stringify(scene.presentActors.map(actor => actor.name)));
  assert.equal(zhu.在场关系.length, 1);
  assert.match(zhu.在场关系[0], /的关系：师徒$/);
  assert.deepEqual(zi.在场关系, zhu.在场关系);
});

test('旧链路·封口人物在关系另一端：聚焦人物「人物关系」行不写他；主角的边也不写；先筛再取 3 条', () => {
  // 南荒 04 关：谢艺身手未揭露时是封口人物，云苍峰的档案不该通过关系行带出他。
  const canon = stageCanon('lcq.stage_04');
  const xie = 'liuchao.character.xie_yi', yun = 'liuchao.character.yun_cang_feng';
  assert.ok(canon.relationships.some(e => [e.fromCharacterId, e.toCharacterId].includes(xie) && [e.fromCharacterId, e.toCharacterId].includes(yun)), 'fixture: 本关记了谢艺与云苍峰的关系');
  const open = relations.formatCharacterNpcRelations(canon.relationships, yun, canon.characters);
  assert.ok(open.some(line => line.includes('谢艺')), open.join());
  const sealed = relations.formatCharacterNpcRelations(canon.relationships, yun, canon.characters.filter(c => c.id !== xie));
  assert.ok(sealed.every(line => !line.includes('谢艺')), sealed.join());

  // 主角的边、记成「无」的边排在前面也不占名额：筛完再取前 3 条。
  const han = stageCanon('lyl.han_palace_endgame');
  const lvZhi = idOf(han, '吕雉');
  const protagonistName = han.characters.find(c => c.id === PROTAGONIST).name;
  const edges = [
    { fromCharacterId: PROTAGONIST, toCharacterId: lvZhi, relation: '主仆', score: 100 },
    { fromCharacterId: lvZhi, toCharacterId: idOf(han, '吕冀'), relation: '无', score: 100 },
    ...han.relationships,
  ];
  const lines = relations.formatCharacterNpcRelations(edges, lvZhi, han.characters);
  assert.equal(lines.length, 3, lines.join());
  assert.ok(lines.every(line => !line.includes(protagonistName) && !/：无$/.test(line)), lines.join());
  assert.ok(lines.includes('吕冀是吕雉的弟弟') && lines.includes('吕不疑是吕雉的弟弟'), lines.join());
});

test('旧链路·真实存档 f03-before（南荒 04 关，谢艺封口）：整份提示词的关系句里没有谢艺', () => {
  const save = fixture('playtest-08e0/f03-before.json');
  const runtime = runtimeOf(save);
  assert.equal(runtime.modId, 'lcq.stage_04');
  const xie = runtime.canon.characters.find(c => c.id === 'liuchao.character.xie_yi');
  const yun = runtime.canon.characters.find(c => c.id === 'liuchao.character.yun_cang_feng');
  assert.ok(storyContext.formatSealedCharacter(xie, runtime, false), 'fixture: 谢艺此时是封口人物');
  assert.ok(runtime.canon.relationships.some(e => [e.fromCharacterId, e.toCharacterId].includes(xie.id) && [e.fromCharacterId, e.toCharacterId].includes(yun.id)), 'fixture: 存档里记了谢艺与云苍峰的关系');
  const restore = quiet();
  let prompt;
  try { prompt = storyContext.buildScenarioStoryPrompt(save, '云苍峰 谢艺'); } finally { restore(); }
  assert.ok(prompt.includes(`- ${yun.name}（`), 'fixture: 云苍峰的档案进了提示词');
  const relationSentences = prompt.split('\n').filter(line => /人物关系：|的关系：/.test(line));
  assert.ok(relationSentences.every(line => !/谢艺[^；]*的关系：|与谢艺的关系：/.test(line)), relationSentences.join('\n'));
});

test('旧链路·han-mid：近期正文只是提到吕雉（人不在场），在场关系块不把她当在场；别处的在场口径不变', () => {
  const save = fixture('lines-replay/han-mid.json');
  save.系统 = save.系统 || {};
  save.系统.历史 = save.系统.历史 || {};
  save.系统.历史.叙事 = [...(save.系统.历史.叙事 || []), { role: 'assistant', content: '吕雉远在宫中，并不在场。' }];
  const restore = quiet();
  let prompt, presence;
  try {
    presence = storyContext.computeScenarioPresence(save, '');
    prompt = storyContext.buildScenarioStoryPrompt(save, '');
  } finally { restore(); }
  // 既有口径没动：近期正文出现名字仍算在场。
  assert.ok(presence.presentNames.has('吕雉'), [...presence.presentNames].join());
  const block = prompt.slice(prompt.indexOf('【在场人物之间的关系】')).split('\n\n')[0];
  assert.ok(block.includes('- 吕冀与吕不疑的关系：兄弟'), block);
  assert.ok(!block.includes('吕雉'), block);
});
