// 人物线关系阶段（跨国人物线设计稿 v2 §4.2 第 2 条）：升阶段＝该阶段及之前的关键拍全完成＋对线主人的好感达门槛。
// 门槛用户 2026-12-09 20:38 定：四阶段 R1–R4＝20/50/80/100，两阶段 S1/S2＝30/70，不设按线覆盖。阶段现算，不落存档。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const OWNER = 'test.actor';
const beat = (id, extra = {}) => ({ id, mode: 'standalone', hostEventId: null, eventId: `${id}.event`, objective: '占位', onComplete: [], completedBy: { eventActionReceipt: { eventId: `${id}.event`, actionId: 'act' } }, ...extra });
const line = (beats, extra = {}) => ({ id: 'test.line', kind: 'character', name: '占位', entryHint: '占位', ownerCharacterIds: [OWNER], entry: { presentActor: OWNER }, beats, ...extra });
const parse = l => Q.parseQuestLines({ version: 1, lines: [l] }).lines[0];
const ctx = (affinity, doneBeatIds = []) => ({ completedEventIds: [], presentActorIds: [], knownFactIds: [], chapterOrder: {}, currentChapterOrder: 0, affinity: { [OWNER]: affinity }, flags: {}, doneBeatIds });
const FOUR = () => line([beat('k1', { keyStage: 'R1' }), beat('k2a', { keyStage: 'R2' }), beat('k2b', { keyStage: 'R2' }), beat('k3', { keyStage: 'R3' }), beat('free')]);

test('配置：四阶段 20/50/80/100，两阶段 30/70，没有按线覆盖', () => {
  const config = GAME_NUMBERS.story.relationStages;
  assert.deepEqual(config.default.thresholds, { R1: 20, R2: 50, R3: 80, R4: 100 });
  assert.deepEqual(config.twoStage.thresholds, { S1: 30, S2: 70 });
  assert.deepEqual(config.byLine, {});
});

test('四阶段：好感够、关键拍没做完不升；关键拍做完、好感不够也不升；两样都够才升；阶段不能跳', () => {
  const l = parse(FOUR());
  assert.equal(Q.relationStageOf(l, ctx(100)), undefined, '好感满了，R1 的关键拍没做');
  assert.equal(Q.relationStageOf(l, ctx(19, ['k1'])), undefined, '关键拍做了，好感差 1');
  assert.equal(Q.relationStageOf(l, ctx(20, ['k1'])), 'R1');
  assert.equal(Q.relationStageOf(l, ctx(100, ['k1', 'k2a'])), 'R1', 'R2 有两拍关键拍，只做了一拍');
  assert.equal(Q.relationStageOf(l, ctx(50, ['k1', 'k2a', 'k2b'])), 'R2');
  assert.equal(Q.relationStageOf(l, ctx(100, ['k2a', 'k2b', 'k3'])), undefined, 'R1 的关键拍没做，后面的做了也不算');
  assert.equal(Q.relationStageOf(l, ctx(79, ['k1', 'k2a', 'k2b', 'k3'])), 'R2');
  assert.equal(Q.relationStageOf(l, ctx(80, ['k1', 'k2a', 'k2b', 'k3'])), 'R3');
  assert.equal(Q.relationStageOf(l, ctx(99, ['k1', 'k2a', 'k2b', 'k3'])), 'R3');
  assert.equal(Q.relationStageOf(l, ctx(100, ['k1', 'k2a', 'k2b', 'k3'])), 'R3', 'R4 在本线没有关键拍：好感满了也停在 R3');
  const full = parse(line([...FOUR().beats, beat('k4', { keyStage: 'R4' })]));
  assert.equal(Q.relationStageOf(full, ctx(100, ['k1', 'k2a', 'k2b', 'k3'])), 'R3', 'R4 的关键拍没做');
  assert.equal(Q.relationStageOf(full, ctx(99, ['k1', 'k2a', 'k2b', 'k3', 'k4'])), 'R3', 'R4 的关键拍做了，好感差 1');
  assert.equal(Q.relationStageOf(full, ctx(100, ['k1', 'k2a', 'k2b', 'k3', 'k4'])), 'R4');
});

// 2026-12-27 修：某阶段在本线没有关键拍时，原先只剩好感门槛一道关，好感够了就升上去（实测凝羽线只有 R1、R2 关键拍，
// 好感 100、两拍做完时算成 R4）。规则库 R-033：升阶段要关键剧情和好感两样都够。
test('缺关键拍的阶段到不了：只凭好感升不上去，显示和条件求值同一口径；错过的关键拍补做后照常补阶段', () => {
  const upToR2 = parse(line([beat('k1', { keyStage: 'R1' }), beat('k2', { keyStage: 'R2' })]));
  assert.equal(Q.relationStageOf(upToR2, ctx(100, ['k1', 'k2'])), 'R2', '只写到 R2 的线，好感 100 也是 R2');
  assert.equal(Q.relationStageKeyed(upToR2, 'R2'), true);
  assert.equal(Q.relationStageKeyed(upToR2, 'R3'), false);
  assert.throws(() => Q.relationStageCondition(upToR2, 'R3'), /unreachable until R3 has a key beat/);
  assert.throws(() => Q.relationStageCondition(upToR2, 'R4'), /unreachable until R3 has a key beat/);
  // 中间缺一段：R1、R3 有关键拍，R2 没有 → 停在 R1，R3 的条件写不出来。
  const gap = parse(line([beat('k1', { keyStage: 'R1' }), beat('k3', { keyStage: 'R3' })]));
  assert.equal(Q.relationStageOf(gap, ctx(100, ['k1', 'k3'])), 'R1');
  assert.throws(() => Q.relationStageCondition(gap, 'R3'), /unreachable until R2 has a key beat/);
  // 线数据里拿到不了的阶段当门槛，解析时就报错。
  const raw = line([beat('k1', { keyStage: 'R1' }), beat('k2', { keyStage: 'R2' }), beat('free')]);
  raw.beats[2].requires = { stageAtLeast: 'R3' };
  assert.throws(() => parse(raw), /unreachable until R3 has a key beat/);
  // 两阶段同理。
  const s1 = parse(line([beat('s1', { keyStage: 'S1' })]));
  assert.equal(Q.relationStageOf(s1, ctx(100, ['s1'])), 'S1');
  // 真实线数据：凝羽线目前只有 R1、R2 的关键拍。
  const ningyu = Q.QUEST_LINES.find(l => l.id === 'line.char.ning_yu');
  const keyed = ningyu.beats.filter(b => b.keyStage);
  assert.deepEqual([...new Set(keyed.map(b => b.keyStage))].sort(), ['R1', 'R2']);
  const owner = ningyu.ownerCharacterIds[0];
  const real = (affinity, done) => ({ ...ctx(0, done), affinity: { [owner]: affinity } });
  assert.equal(Q.relationStageOf(ningyu, real(100, keyed.map(b => b.id))), 'R2', '凝羽好感 100、两拍做完：R2，不是 R4');
  // 错过的关键拍补做（R-063）：回执补上就补阶段，这里只看回执，不看是不是补做的。
  const r1 = keyed.filter(b => b.keyStage === 'R1').map(b => b.id);
  assert.equal(Q.relationStageOf(ningyu, real(100, r1)), 'R1', 'R2 的关键拍错过未补');
  assert.equal(Q.relationStageOf(ningyu, real(100, keyed.map(b => b.id))), 'R2', '补做之后升到 R2');
});

test('两阶段：关键拍标 S1／S2 的线按 30/70 算；一拍都没标的线没有阶段', () => {
  const l = parse(line([beat('s1', { keyStage: 'S1' }), beat('s2', { keyStage: 'S2' })]));
  assert.equal(Q.relationStageOf(l, ctx(29, ['s1'])), undefined);
  assert.equal(Q.relationStageOf(l, ctx(30, ['s1'])), 'S1');
  assert.equal(Q.relationStageOf(l, ctx(70, ['s1'])), 'S1');
  assert.equal(Q.relationStageOf(l, ctx(70, ['s1', 's2'])), 'S2');
  assert.equal(Q.relationStageOf(parse(line([beat('plain')])), ctx(100, ['plain'])), undefined);
});

test('条件里的 stageAtLeast：解析时展开成本线关键拍的 beatDone 加好感门槛，求值和 relationStageOf 一致', () => {
  const raw = FOUR();
  raw.beats[4].requires = { all: [{ stageAtLeast: 'R2' }, { presentActor: OWNER }] };
  const l = parse(raw);
  assert.deepEqual(l.beats[4].requires, { all: [{ all: [{ beatDone: 'k1' }, { beatDone: 'k2a' }, { beatDone: 'k2b' }, { affinityAtLeast: { actorId: OWNER, value: 50 } }] }, { presentActor: OWNER }] });
  assert.ok(!JSON.stringify(l).includes('stageAtLeast'), '解析后的表里不留这个写法（求值器不认它）');
  const requires = l.beats[4].requires.all[0];
  assert.equal(Q.lineConditionMet(requires, ctx(50, ['k1', 'k2a', 'k2b'])), true);
  assert.equal(Q.lineConditionMet(requires, ctx(49, ['k1', 'k2a', 'k2b'])), false);
  assert.equal(Q.lineConditionMet(requires, ctx(100, ['k1', 'k2a'])), false);
});

test('写错的拦在解析时：阶段名不认识、R 和 S 混标、没有线主人、线上没标关键拍却用阶段、关键拍拿自己或更后的阶段当门槛', () => {
  assert.throws(() => parse(line([beat('a', { keyStage: 'R5' })])), /invalid keyStage/);
  assert.throws(() => parse(line([beat('a', { keyStage: 'R1' }), beat('b', { keyStage: 'S1' })])), /mixes R and S/);
  assert.throws(() => parse(line([beat('a', { keyStage: 'R1' })], { kind: 'side', ownerCharacterIds: [] })), /needs an owner/);
  assert.throws(() => parse(line([beat('a', { requires: { stageAtLeast: 'R1' } })])), /not on this line's ladder/);
  assert.throws(() => parse(line([beat('a', { keyStage: 'S1' }), beat('b', { requires: { stageAtLeast: 'R1' } })])), /not on this line's ladder/);
  assert.throws(() => parse(line([beat('a', { requires: { stageAtLeast: 'R9' } })])), /unknown relation stage/);
  assert.throws(() => parse(line([beat('a', { keyStage: 'R1' }), beat('b', { keyStage: 'R2', requires: { stageAtLeast: 'R2' } })])), /cannot require stage R2/);
  assert.doesNotThrow(() => parse(line([beat('a', { keyStage: 'R1' }), beat('b', { keyStage: 'R2', requires: { stageAtLeast: 'R1' } })])));
});

test('schema 里有 keyStage 和 stageAtLeast；入库的关键拍可解析；门槛检查器不把展开后的条件当违规', async () => {
  const schema = JSON.parse(readFileSync(new URL('../mod-kit/schema/xiantu.quest-lines.v1.schema.json', import.meta.url), 'utf8'));
  const stages = ['R1', 'R2', 'R3', 'R4', 'S1', 'S2'];
  assert.deepEqual(schema.definitions.condition.oneOf.find(item => item.properties?.stageAtLeast).properties.stageAtLeast, { enum: stages });
  assert.ok(JSON.stringify(schema).includes('"keyStage":{"enum":["R1","R2","R3","R4","S1","S2"]}'));
  assert.equal(Q.QUEST_LINES.flatMap(l => l.beats).filter(b => b.keyStage).length, 5);
  const G = await loadTs('../src/modules/scenarioMods/lineGateCheck.ts');
  const raw = FOUR();
  raw.beats[4].requires = { stageAtLeast: 'R1' };
  assert.deepEqual(G.lineGateViolations([parse(raw)]), []);
});
