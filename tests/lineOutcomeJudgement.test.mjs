// 国家线综合判定（2026-12-29）：各线包 nation-lines.json 的 outcomeJudgement。判定拍完成时按分项算分，每组都够 passScore 才写 resolved，否则 unresolved。
// 汉线的分项是「总策划／开发细化」（用户 2026-12-29 22:59 只定了时机和既定局势：压住黑魔海、守住吕雉的身份）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { compileContentPacks } from '../scripts/content-packs.mjs';
import { loadTs } from './loadTs.mjs';

const P = await loadTs('../src/modules/contentPacks/index.ts');
const O = await loadTs('../src/modules/scenarioMods/lineOutcomes.ts');
const HAN = P.LINE_OUTCOME_JUDGEMENTS.han;
const FESTIVAL = P.CONTENT_PACKS.worldEvents.find(x => x.id === 'heimohaiFestival');
const itemEvents = HAN.groups.flatMap(g => g.items.flatMap(i => i.when)).filter(c => c.path.startsWith('done.')).map(c => c.path.slice(5));
const CLEAN = 'knowledge.player.lyg.s01_09.procedure_witnessed';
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

test('压住黑魔海一组：四项里场外了结两项就不够 3 分，写 unresolved；只场外一项仍过', () => {
  const one = runtime({ offscreen: ['lyl.event.changqiu_palace_defense'] });
  O.syncLineOutcomes(one);
  assert.equal(han(one), 'resolved');
  const two = runtime({ offscreen: ['lyl.event.changqiu_palace_defense', 'lyg.event.s01_01'] });
  O.syncLineOutcomes(two);
  assert.equal(han(two), 'unresolved');
  const judged = O.judgeLineOutcome(HAN, two);
  assert.deepEqual(judged.groups.map(g => [g.id, g.score, g.passed]), [['heimohai', 2, false], ['lvzhi_identity', 3, true]]);
});

test('守住吕雉身份一组：永巷处置场外了结且没有「程序完整」回执，只剩 1 分，写 unresolved；程序留争议但人在场仍过', () => {
  const absent = runtime({ offscreen: ['lyg.event.s01_09'], clean: false });
  O.syncLineOutcomes(absent);
  assert.equal(han(absent), 'unresolved');
  const controversy = runtime({ clean: false });
  O.syncLineOutcomes(controversy);
  assert.equal(han(controversy), 'resolved');
});

test('写过的档不被综合判定覆盖；开祭在判定拍之后不改汉线结果', () => {
  const rt = runtime({ offscreen: ['lyl.event.changqiu_palace_defense', 'lyg.event.s01_01'] });
  O.syncLineOutcomes(rt);
  rt.offscreenResolvedEventIds = [];
  rt.completedEventIds.push(FESTIVAL.eventId);
  O.syncLineOutcomes(rt);
  assert.equal(han(rt), 'unresolved');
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
test('编译期校验：未知事件、及格分超过权重之和、读不到的条件前缀、非判档线、多余字段', async () => {
  await compileWith(j => { j.eventId = 'lyg.event.no_such'; }, /outcomeJudgement: unknown event lyg\.event\.no_such/);
  await compileWith(j => { j.groups[0].passScore = 5; }, /group heimohai: passScore 5 exceeds total weight/);
  await compileWith(j => { j.groups[0].items[0].when = [{ path: 'favor.liuchao.character.lv_zhi', operator: 'eq', value: 1 }]; }, /when path favor\..* must start with/);
  await compileWith(j => { j.groups[0].items[0].when = [{ path: 'done.lyg.event.no_such', operator: 'eq', value: true }]; }, /when reads unknown event lyg\.event\.no_such/);
  await compileWith(j => { j.groups[1].items[1].id = j.groups[1].items[0].id; }, /missing\/duplicate id/);
  await compileWith(j => { j.extra = 1; }, /outcomeJudgement: invalid fields/);
  await compileWith((_j, line) => { line.judged = false; delete line.failEndsGame; }, /outcomeJudgement is only for lines with judged: true/);
});
