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
      if (line === `${from}与${to}的关系：${edge.relation}`) continue;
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
  const byActor = relations.presentNpcRelationsByActor(han.relationships, han.characters);
  assert.ok(!byActor.has(PROTAGONIST));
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
