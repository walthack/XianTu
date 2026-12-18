// 任务页的数据（questBoard.ts；用户 2026-12-09 15:44／15:46）：进行中、已完成两棵树，依附关系＝线 → 关 → 拍，人物事和可选事挂在眼下这一拍下面。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const B = await loadTs('../src/modules/scenarioMods/questBoard.ts');
const fixture = name => structuredClone(JSON.parse(readFileSync(new URL(`./fixtures/checkpoints/${name}.json`, import.meta.url), 'utf8')).saves[0].存档数据);
const flat = (nodes, depth = 0) => nodes.flatMap(n => [{ ...n, depth }, ...flat(n.children, depth + 1)]);
const lines = nodes => nodes.map(n => `${n.title}:${n.status ?? '-'}`);

test('唐进线档：进行中是唐国一条加还没知道的秦国一行，线 → 章节 → 眼下一层套一层；已完成按线归拢、顺序同编年史、收束的线标已收束', () => {
  const save = fixture('current-tang-entry');
  const view = B.questBoardView(save);
  assert.deepEqual(lines(view.active), ['唐国:active', '秦国:known']);
  const chain = flat(view.active.slice(0, 1));
  assert.deepEqual(chain.map(n => [n.depth, n.kind]), [[0, 'line'], [1, 'stage'], [2, 'beat']]);
  assert.equal(chain[2].title, '眼下');
  assert.ok(chain[2].text.length > 4, '眼下这一拍带目标');
  assert.deepEqual(lines(view.done), ['塞外:-', '南荒:closed', '晋国:closed', '宋国:closed', '太泉古阵:closed', '汉国:closed']);
  const events = rt(save).chronicle.filter(entry => entry.type === 'event');
  assert.equal(view.doneCount, new Set(events.map(entry => entry.id)).size, '编年史里每一拍都在，不截断');
  assert.equal(flat(view.done).filter(n => n.kind === 'beat').length, view.doneCount);
  for (const group of view.done) for (const stage of group.children) {
    assert.equal(stage.kind, 'stage');
    assert.ok(stage.children.length > 0 && stage.children.every(n => n.kind === 'beat'), `${group.title}／${stage.title} 下面是拍`);
    assert.doesNotMatch(stage.title, /^(lcq|lyl|lyg)\./, '关名不露内部 id');
  }
  assert.equal(view.done[5].children.at(-1).children.at(-1).title, events.at(-1).title, '最后一拍排在最后');
});

test('太泉进线档：别处已知、还没动身的线列在进行中并标明；没知道的线（秦）也列一行「尚未动身」、下面不挂任何提示；七条国家线都在；关名是给玩家看的章名', () => {
  const view = B.questBoardView(fixture('current-taiquan-entry'));
  assert.deepEqual(lines(view.active), ['太泉古阵:active', '汉国:known', '唐国:known', '秦国:known']);
  assert.deepEqual(view.active.at(-1).children, [], '没知道的线不带提示（不剧透）');
  assert.deepEqual([...new Set([...view.active, ...view.done].filter(n => n.key.startsWith('line:')).map(n => n.title))].sort(), ['南荒', '唐国', '太泉古阵', '宋国', '晋国', '汉国', '秦国'].sort());
  const taiquan = view.done.find(n => n.key === 'line:taiquan');
  assert.equal(taiquan.status, 'active', '已完成一栏里，没收束的线标进行中');
  assert.equal(taiquan.children[0].title, '临安收束与赤阳圣果');
  for (const group of view.done) for (const stage of group.children) if (stage.kind === 'stage') assert.doesNotMatch(stage.title, /六朝|第\d+/, `${stage.title} 不带书名、章号`);
});

test('每一关都有给玩家看的章名（questBoard.stageTitle.<关 id>），不带书名和章号', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const ids = [...(await loadMainlineMods()).map(mod => mod.manifest.id), ...CONTENT_PACKS.stages.map(stage => stage.manifest.id)];
  assert.ok(ids.length >= 38);
  for (const id of ids) {
    const title = CONTENT_PACKS.texts[`questBoard.stageTitle.${id}`];
    assert.ok(title, `${id} 缺章名`);
    assert.doesNotMatch(title, /六朝|第\d+|[章集]$/, `${id}：${title}`);
  }
});

test('南荒进线档：没解锁的线标时机未到，缺什么挂在它下面；线名不重复带「时机未到」', () => {
  const view = B.questBoardView(fixture('formal-nanhuang-entry'));
  const locked = view.active.find(n => n.status === 'locked');
  assert.equal(locked.title, '太泉古阵');
  assert.ok(locked.children.length > 0 && locked.children.every(n => n.kind === 'note' && n.title));
  assert.equal(view.active[0].status, 'active');
});

test('此刻可做的可选事挂在眼下这一拍下面（苍澜水果巷）；text 选项用来换掉内部用词；没有剧本时三栏都空', async () => {
  const mods = await loadMainlineMods();
  let save = fixture('current-taiquan-entry');
  await withFixedHost(async () => {
    for (let n = 0; n < 400 && !(rt(save).completedEventIds || []).includes('lyl.event.taiquan_sacred_fruit_09'); n++) save = step(save, mods, n).save;
  });
  const beat = flat(B.questBoardView(save).active).find(n => n.kind === 'beat');
  // PR-05：太泉进线档里接回拍原被太泉大会标 expired，现在窗口不再关闭，任务板多出凝羽人物线的「去接凝羽」。
  assert.deepEqual(beat.children.map(n => [n.kind, n.title]), [['person', '凝羽'], ['optional', '苍澜水果巷']]);
  assert.match(beat.children.find(n => n.kind === 'optional').text, /旁观，还是出手/);
  const shouted = B.questBoardView(save, { text: raw => `〔${raw}〕` });
  assert.ok(flat(shouted.done).filter(n => n.kind === 'beat').every(n => n.title.startsWith('〔')));
  assert.deepEqual(B.questBoardView(null), { active: [], done: [], doneCount: 0 });
  assert.deepEqual(B.questBoardView({}), { active: [], done: [], doneCount: 0 });
});

test('两套界面的入口：经典界面左栏「任务」走 /game/quests；新界面「任务」页里是同一个组件，老右栏那几块放在「当前」一栏', () => {
  const read = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
  assert.match(read('src/router/index.ts'), /path: 'quests',\s+name: 'Quests',\s+component: QuestBoard,/);
  assert.match(read('src/components/dashboard/LeftSidebar.vue'), /data-testid="left-quests" @click="router\.push\('\/game\/quests'\)"/);
  assert.match(read('src/views/GameView.vue'), /'Inventory', 'Quests',/);
  assert.match(read('src/components/uiNew/UiNewShell.vue'), /<QuestBoard><p class="un-quest-empty"[^\n]*<RightSidebar \/><\/QuestBoard>/);
  const board = read('src/components/dashboard/QuestBoard.vue');
  for (const label of ['当前', '进行中', '已完成']) assert.ok(board.includes(`label: '${label}'`), label);
});
