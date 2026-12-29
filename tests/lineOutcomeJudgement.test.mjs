// 国家线综合判定（2026-12-29）：各线包 nation-lines.json 的 outcomeJudgement。判定拍完成时按分项算分，每组都够 passScore 才写 resolved，否则 unresolved。
// 汉线的分项是「总策划／开发细化」（用户 2026-12-29 22:59 只定了时机和既定局势：压住黑魔海、守住吕雉的身份）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { compileContentPacks } from '../scripts/content-packs.mjs';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const O = await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
const HAN = P.LINE_OUTCOME_JUDGEMENTS.han;
const FESTIVAL = P.CONTENT_PACKS.worldEvents.find(x => x.id === 'heimohaiFestival');
const itemEvents = HAN.groups.flatMap(g => g.items.flatMap(i => i.when)).filter(c => c.path.startsWith('done.')).map(c => c.path.slice(5));
const CLEAN = 'knowledge.player.lyg.s01_09.procedure_witnessed';
const CLOSED_WHEN = 'lyg.event.s02_09'; // 汉线 line-compass.json 的 closedWhen（下面第一项测试核对）
const knows = id => ({ [id]: { factId: id, status: 'confirmed' } });
const han = rt => rt.flags['line.han.outcome'];
/** 亲历了 done 里的拍；offscreen 里的拍是场外自行了结（不进 done.*）。 */
const runtime = ({ done = itemEvents, offscreen = [], clean = true, final = true } = {}) => ({
  flags: {}, completedEventIds: [...done.filter(id => !offscreen.includes(id)), ...offscreen, ...(final ? [HAN.eventId] : [])],
  offscreenResolvedEventIds: offscreen, playerKnowledge: clean ? knows(CLEAN) : {},
});

test('汉线判定拍是汉国最后一关 rail 的最后一拍，分项读的事件都在汉线关里', () => {
  const rails = P.CONTENT_PACKS.rails.filter(r => r.modId === 'lyg.han_succession');
  assert.equal(rails.at(-1).orderedEventIds.at(-1), HAN.eventId);
  const hanStages = new Set(['lyl.luoyang_cloud_secret', 'lyl.han_palace_endgame', 'lyg.dingtao_beijing', 'lyg.mijing_rumen', 'lyg.han_succession']);
  const railEvents = new Set(P.CONTENT_PACKS.rails.filter(r => hanStages.has(r.modId)).flatMap(r => r.orderedEventIds));
  for (const id of itemEvents) assert.ok(railEvents.has(id), `${id} 不在汉线默认路线的 rail 上`);
  assert.deepEqual(HAN.groups.map(g => g.id), ['heimohai', 'lvzhi_identity']);
  const compass = JSON.parse(readFileSync(resolve(import.meta.dirname, '../src/modules/contentPacks/packs/han/line-compass.json'), 'utf8'));
  assert.ok(JSON.stringify(compass).includes(`"closedWhen":[{"path":"done.${CLOSED_WHEN}"`), '汉线 closedWhen 仍是 s02_09');
});

test('各分项都亲历：两组都过，写 resolved；重复同步不改', () => {
  const rt = runtime();
  assert.equal(O.syncLineOutcomes(rt), 1);
  assert.equal(han(rt), 'resolved');
  assert.equal(O.syncLineOutcomes(rt), 0);
});

test('没走到判定拍：不写档', () => {
  const rt = runtime({ final: false });
  assert.equal(O.syncLineOutcomes(rt), 0);
  assert.equal(han(rt), undefined);
});

test('分项读的拍都不是进关就算完成的（否则白送分）：各关 initialFlags 里对应的完成旗标不是 true', async () => {
  for (const stage of ['lyl.luoyang_cloud_secret', 'lyl.han_palace_endgame', 'lyg.dingtao_beijing', 'lyg.mijing_rumen', 'lyg.han_succession']) {
    const raw = await readFile(resolve(import.meta.dirname, `../src/modules/scenarioMods/builtins/data/${stage}.json`), 'utf8');
    const mod = JSON.parse(raw), flags = mod.scenario.initialFlags || {};
    for (const event of mod.scenario.events) {
      if (!itemEvents.includes(event.id)) continue;
      for (const c of event.completion || []) if (String(c.path).startsWith('flags.')) assert.notEqual(flags[c.path.slice(6)], true, `${event.id} 进关即完成`);
    }
  }
  // 定陶关 s01_01–s01_04 进关即完成，不许当分项
  for (const id of ['lyg.event.s01_01', 'lyg.event.s01_02', 'lyg.event.s01_03', 'lyg.event.s01_04']) assert.ok(!itemEvents.includes(id), id);
});

test('压住黑魔海一组（三项过两项）：场外了结一项仍过；场外了结两项不过，写 unresolved', () => {
  const one = runtime({ offscreen: ['lyl.event.s05_09'] });
  O.syncLineOutcomes(one);
  assert.equal(han(one), 'resolved');
  const two = runtime({ offscreen: ['lyl.event.changqiu_palace_defense', 'lyl.event.lvfengxian_breaks_line'] });
  O.syncLineOutcomes(two);
  assert.equal(han(two), 'unresolved');
  const judged = O.judgeLineOutcome(HAN, two);
  assert.deepEqual(judged.groups.map(g => [g.id, g.score, g.passScore, g.passed]), [['heimohai', 1, 2, false], ['lvzhi_identity', 2, 2, true]]);
});

test('守住吕雉身份一组（两项都要）：永巷处置留下礼法争议（没有「程序完整」回执）不过；场外了结也不过', () => {
  const controversy = runtime({ clean: false });
  O.syncLineOutcomes(controversy);
  assert.equal(han(controversy), 'unresolved');
  assert.deepEqual(O.judgeLineOutcome(HAN, controversy).groups.map(g => [g.id, g.score, g.passed]), [['heimohai', 3, true], ['lvzhi_identity', 1, false]]);
  const absent = runtime({ offscreen: ['lyg.event.s01_09'], clean: false });
  O.syncLineOutcomes(absent);
  assert.equal(han(absent), 'unresolved');
});

test('写过的档不被综合判定覆盖；开祭在判定拍之后不改汉线结果', () => {
  const rt = runtime({ offscreen: ['lyl.event.changqiu_palace_defense', 'lyl.event.lvfengxian_breaks_line'] });
  O.syncLineOutcomes(rt);
  rt.offscreenResolvedEventIds = [];
  rt.completedEventIds.push(FESTIVAL.eventId);
  O.syncLineOutcomes(rt);
  assert.equal(han(rt), 'unresolved');
  const good = runtime();
  O.syncLineOutcomes(good);
  O.settleOpenLines(good, 'unresolved', FESTIVAL.eventId);
  assert.equal(han(good), 'resolved');
});

// R-019 与综合判定的先后（Codex 复核 P1）：汉线过了计数用的收束点 closedWhen 但还没到判定拍，开祭时算「没判」，记 unresolved。
test('开祭时汉线已过收束点、没到判定拍：当场记 unresolved，之后走到判定拍也不改', () => {
  assert.equal(FESTIVAL.settlesOpenLinesAs, 'unresolved');
  const rt = runtime({ final: false });
  rt.completedEventIds.push(CLOSED_WHEN);
  assert.equal(O.lineClosed('han', rt), true, '计数口径：过了 closedWhen 就算收束');
  assert.equal(han(rt), undefined);
  assert.ok(O.settleOpenLines(rt, FESTIVAL.settlesOpenLinesAs, FESTIVAL.eventId) >= 1);
  assert.equal(han(rt), 'unresolved');
  rt.completedEventIds.push(FESTIVAL.eventId, HAN.eventId);
  O.syncLineOutcomes(rt);
  assert.equal(han(rt), 'unresolved');
});

test('旧档一次性补写按完成顺序：开祭排在判定拍之前 → unresolved；判定拍在前 → 按分项算', () => {
  const festivalFirst = runtime({ final: false });
  festivalFirst.completedEventIds.push(FESTIVAL.eventId, CLOSED_WHEN, HAN.eventId);
  O.syncLineOutcomes(festivalFirst);
  assert.equal(han(festivalFirst), 'unresolved');
  const closedThenFestival = runtime({ final: false });
  closedThenFestival.completedEventIds.push(CLOSED_WHEN, FESTIVAL.eventId, HAN.eventId);
  O.syncLineOutcomes(closedThenFestival);
  assert.equal(han(closedThenFestival), 'unresolved');
  const judgedFirst = runtime({ final: false });
  judgedFirst.completedEventIds.push(CLOSED_WHEN, HAN.eventId, FESTIVAL.eventId);
  O.syncLineOutcomes(judgedFirst);
  assert.equal(han(judgedFirst), 'resolved');
});

// 真实旧档的顺序在编年史里（跨关后 completedEventIds 只剩本关的）；开祭条目的形状同 startWorldEvent 写的 chronicle.<关>.<事件>。
const chronicleOf = ids => ids.map((id, i) => ({ id: `chronicle.lyg.shituolin_endgame.${id}`, type: 'event', stageId: 'lyg.shituolin_endgame', sequence: i + 1 }));
test('旧档补写按编年史顺序（Codex 复核二轮 P1）：编年史里开祭在判定拍之前 → unresolved，即使 completedEventIds 里判定拍排在前', () => {
  const festivalFirst = runtime({ final: false });
  festivalFirst.chronicle = chronicleOf([...itemEvents, FESTIVAL.eventId, HAN.eventId]);
  festivalFirst.completedEventIds = [HAN.eventId, FESTIVAL.eventId];
  O.syncLineOutcomes(festivalFirst);
  assert.equal(han(festivalFirst), 'unresolved');
  const judgedFirst = runtime({ final: false });
  judgedFirst.chronicle = chronicleOf([...itemEvents, HAN.eventId, FESTIVAL.eventId]);
  judgedFirst.completedEventIds = [FESTIVAL.eventId];
  O.syncLineOutcomes(judgedFirst);
  assert.equal(han(judgedFirst), 'resolved');
  // 跨关后本关完成表里没有开祭，只有编年史记着；没走到判定拍 → unresolved
  const chronicleOnly = { flags: {}, completedEventIds: [], chronicle: chronicleOf([...itemEvents, FESTIVAL.eventId]), playerKnowledge: knows(CLEAN) };
  O.syncLineOutcomes(chronicleOnly);
  assert.equal(han(chronicleOnly), 'unresolved');
});

test('负例：没声明综合判定的线，开祭结算仍按 lineClosed（过了 closedWhen 的不写）', () => {
  const rt = runtime({ final: false });
  rt.completedEventIds.push(CLOSED_WHEN);
  O.settleOpenLines(rt, 'unresolved', FESTIVAL.eventId, {});
  assert.equal(han(rt), undefined, '按旧口径（不传判定表）汉线过了 closedWhen 视为已收束，不写');
});

test('judgeLineOutcome：权重与及格分按声明算（夹具）', () => {
  const j = { eventId: 'e.end', groups: [{ id: 'g', label: 'g', passScore: 3, items: [
    { id: 'a', label: 'a', weight: 2, when: [{ path: 'flags.x', operator: 'eq', value: 1 }] },
    { id: 'b', label: 'b', weight: 1, when: [{ path: 'flags.y', operator: 'eq', value: true }, { path: 'flags.z', operator: 'neq', value: true }] }] }] };
  assert.equal(O.judgeLineOutcome(j, { flags: { x: 1, y: true } }).outcome, 'resolved');
  assert.equal(O.judgeLineOutcome(j, { flags: { x: 1, y: true, z: true } }).outcome, 'unresolved');
  assert.equal(O.judgeLineOutcome(j, { flags: { y: true } }).groups[0].score, 1);
});

// 编译期负例：在整份包副本里改汉线 nation-lines.json
const root = resolve(import.meta.dirname, '..');
const packsDir = join(root, 'src/modules/contentPacks/packs');
async function compileWith(edit, re) {
  const dir = await mkdtemp(join(root, '_newbot_tmp/line-judgement-'));
  try {
    await cp(packsDir, dir, { recursive: true });
    const file = join(dir, 'han/nation-lines.json');
    const lines = JSON.parse(await readFile(file, 'utf8'));
    edit(lines[0].outcomeJudgement, lines[0]);
    await writeFile(file, JSON.stringify(lines));
    await assert.rejects(compileContentPacks({ packsDir: dir, validateContracts: false }), re);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
test('编译期校验：未知事件、及格分超过权重之和、读不到的条件前缀、非判档线、多余字段、运行时不支持的 operator／值', async () => {
  await compileWith(j => { j.eventId = 'lyg.event.no_such'; }, /outcomeJudgement: unknown event lyg\.event\.no_such/);
  await compileWith(j => { j.groups[0].passScore = 5; }, /group heimohai: passScore 5 exceeds total weight/);
  await compileWith(j => { j.groups[0].items[0].when = [{ path: 'favor.liuchao.character.lv_zhi', operator: 'eq', value: 1 }]; }, /when path favor\..* must start with/);
  await compileWith(j => { j.groups[0].items[0].when = [{ path: 'done.lyg.event.no_such', operator: 'eq', value: true }]; }, /when reads unknown event lyg\.event\.no_such/);
  await compileWith(j => { j.groups[1].items[1].id = j.groups[1].items[0].id; }, /missing\/duplicate id/);
  await compileWith(j => { j.extra = 1; }, /outcomeJudgement: invalid fields/);
  // 运行时不支持的写法（Codex 复核 P2）：done.* 不收 exists；eq 要带值且 done.* 的值须是布尔；when 条目不许多余字段
  await compileWith(j => { j.groups[0].items[0].when[0].operator = 'exists'; delete j.groups[0].items[0].when[0].value; }, /only supports operator eq\/neq/);
  await compileWith(j => { delete j.groups[0].items[0].when[0].value; }, /needs a boolean value/);
  await compileWith(j => { j.groups[0].items[0].when[0].value = 'yes'; }, /needs a boolean value/);
  await compileWith(j => { j.groups[0].items[0].when = [{ path: 'line.jin.outcome', operator: 'exists', value: true }]; }, /exists needs no value/);
  await compileWith(j => { j.groups[0].items[0].when[0].note = 'x'; }, /when entries only take path \/ operator \/ value/);
  await compileWith((_j, line) => { line.judged = false; delete line.failEndsGame; }, /outcomeJudgement is only for lines with judged: true/);
});
