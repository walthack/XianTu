// 人物线／支线条件的六种「玩家看得见」的写法（跨国人物线设计稿 v2 §4.2-1；总策划 2026-12-09 15:46：第一个 PR 只加条件写法和测试，不改已入库的线）：
// 在队、相识到哪一档、好感档、背包里有、有某身份——和账本条件 party.*／acq.*／favor.*.tier／item.*.held／identity.* 同义；beatDone 只读本线拍的完成回执。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';

const Q = await loadTs('../src/modules/scenarioMods/questLines.ts');
const C = await loadTs('../src/modules/scenarioMods/questLineContext.ts');
const L = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const fixture = () => structuredClone(JSON.parse(readFileSync(new URL('./fixtures/checkpoints/current-taiquan-entry.json', import.meta.url), 'utf8')).saves[0].存档数据);
const rt = save => save.世界.状态.剧本模组;
const XIAO_ZI = 'liuchao.character.xiao_zi', YUN = 'liuchao.character.yun_cang_feng', CZY = 'liuchao.character.cheng_zongyang';
const beat = (id, extra = {}) => ({ id, mode: 'standalone', hostEventId: null, eventId: `${id}.event`, objective: '占位', onComplete: [], completedBy: { eventActionReceipt: { eventId: `${id}.event`, actionId: 'act' } }, ...extra });
const line = (extra = {}, beats = [beat('test.b1'), beat('test.b2')]) => ({ id: 'test.line', kind: 'character', name: '测试占位', entryHint: '占位', ownerCharacterIds: [XIAO_ZI], entry: { eventDone: 'test.host' }, beats, ...extra });
const parse = l => Q.parseQuestLines({ version: 1, lines: [l] });

test('太泉进线档上逐种求值，和同义的账本条件结果一致（成立、不成立各一例）', () => {
  const save = fixture(), r = rt(save);
  // 进线档是连续走出来的：小紫晚登场，不再拿新关的正向预填好感（跨关方案第 4 步）。这条只验两套求值口径一致，好感在这里直接给。
  Object.values(save.社交.关系).find(npc => npc?.角色ID === XIAO_ZI).好感度 = 80;
  const ctx = C.questLineContext(save);
  const ledger = (path, operator, value) => L.evaluateLedgerCondition({ path, operator, value }, r, save) === true;
  const cases = [
    [{ partyMember: XIAO_ZI }, `party.${XIAO_ZI}`, 'eq', true, true],
    [{ partyMember: YUN }, `party.${YUN}`, 'eq', true, false],
    [{ acquaintedAtLeast: { actorId: YUN, kind: 'encountered' } }, `acq.${YUN}`, 'gte', 'encountered', true],
    [{ acquaintedAtLeast: { actorId: YUN, kind: 'joined' } }, `acq.${YUN}`, 'gte', 'joined', false],
    [{ acquaintedAtLeast: { actorId: CZY, kind: 'introduced' } }, `acq.${CZY}`, 'gte', 'introduced', false],
    [{ affinityTierAtLeast: { actorId: XIAO_ZI, tier: 'trusted' } }, `favor.${XIAO_ZI}.tier`, 'gte', 'trusted', true],
    [{ affinityTierAtLeast: { actorId: 'liuchao.character.sun_shou', tier: 'sworn' } }, 'favor.liuchao.character.sun_shou.tier', 'gte', 'sworn', false],
    [{ itemHeld: 'lcq.item.jin_nang' }, 'item.lcq.item.jin_nang.held', 'eq', true, true],
    [{ itemHeld: 'lcq.item.not_in_bag' }, 'item.lcq.item.not_in_bag.held', 'eq', true, false],
  ];
  for (const [cond, path, operator, value, expected] of cases) {
    assert.equal(ledger(path, operator, value), expected, `账本 ${path} ${operator} ${value}`);
    assert.equal(Q.lineConditionMet(cond, ctx), expected, JSON.stringify(cond));
  }
  assert.equal(Q.lineConditionMet({ all: [{ partyMember: XIAO_ZI }, { not: { partyMember: YUN } }, { itemHeld: 'lcq.item.jin_nang' }] }, ctx), true, '能和 all／not 组合');
});

test('身份：持有中才成立，撤销后不成立；本线拍的完成回执：有回执才成立', () => {
  const save = fixture(), r = rt(save);
  r.playerIdentities = { ...(r.playerIdentities || {}), 'test.identity.held': { status: 'active' }, 'test.identity.revoked': { status: 'revoked' } };
  r.questLineState = { ...(r.questLineState || { version: 1 }), receipts: { 'test.b1': { receiptId: 'x', turn: 1, outcome: 'success' } } };
  const ctx = C.questLineContext(save);
  assert.equal(Q.lineConditionMet({ hasIdentity: 'test.identity.held' }, ctx), true);
  assert.equal(Q.lineConditionMet({ hasIdentity: 'test.identity.revoked' }, ctx), false);
  assert.equal(Q.lineConditionMet({ hasIdentity: 'test.identity.never' }, ctx), false);
  assert.equal(Q.lineConditionMet({ beatDone: 'test.b1' }, ctx), true);
  assert.equal(Q.lineConditionMet({ beatDone: 'test.b2' }, ctx), false);
});

test('手拼的上下文没接账本时，这几种一律不成立（不报错，也不会被当成成立）', () => {
  const bare = { completedEventIds: [], presentActorIds: [], knownFactIds: [], chapterOrder: {}, currentChapterOrder: 0, affinity: {}, flags: {} };
  for (const cond of [{ partyMember: XIAO_ZI }, { acquaintedAtLeast: { actorId: YUN, kind: 'introduced' } }, { affinityTierAtLeast: { actorId: XIAO_ZI, tier: 'stranger' } }, { itemHeld: 'lcq.item.jin_nang' }, { hasIdentity: 'x' }, { beatDone: 'test.b1' }]) {
    assert.equal(Q.lineConditionMet(cond, bare), false, JSON.stringify(cond));
  }
});

test('解析：六种写法都收；写错的拒收（相识档只许三档、好感档须在数值表里、不许多余字段）；beatDone 指到别的线的拍拒收', () => {
  const ok = { all: [{ partyMember: XIAO_ZI }, { acquaintedAtLeast: { actorId: XIAO_ZI, kind: 'encountered' } }, { affinityTierAtLeast: { actorId: XIAO_ZI, tier: 'trusted' } }, { itemHeld: 'lcq.item.jin_nang' }, { hasIdentity: 'test.identity' }, { beatDone: 'test.b1' }] };
  assert.deepEqual(parse(line({}, [beat('test.b1'), beat('test.b2', { requires: ok })])).lines[0].beats[1].requires, ok);
  for (const bad of [
    { acquaintedAtLeast: { actorId: XIAO_ZI, kind: 'rumored' } },
    { acquaintedAtLeast: { actorId: XIAO_ZI, kind: 'encountered', extra: 1 } },
    { acquaintedAtLeast: { actorId: XIAO_ZI } },
    { affinityTierAtLeast: { actorId: XIAO_ZI, tier: 'R2' } },
    { affinityTierAtLeast: { actorId: XIAO_ZI, tier: 'toString' } },
    { partyMember: 5 }, { itemHeld: '带 空格' }, { hasIdentity: {} }, { beatDone: '' },
    { stageAtLeast: 'R2' },
  ]) assert.throws(() => parse(line({}, [beat('test.b1', { requires: bad })])), JSON.stringify(bad));
  assert.throws(() => parse(line({}, [beat('test.b1', { requires: { beatDone: 'other.line.beat' } })])), /beatDone names a beat outside this line/);
  assert.throws(() => parse(line({ entry: { any: [{ not: { beatDone: 'other.line.beat' } }] } })), /beatDone names a beat outside this line/);
  const two = { version: 1, lines: [line(), { ...line({}, [beat('other.b1', { requires: { beatDone: 'test.b1' } })]), id: 'test.line2' }] };
  assert.throws(() => Q.parseQuestLines(two), /beatDone names a beat outside this line/, '另一条线的拍读不到');
});

test('引用检查：在队／相识／好感档查人物，背包查物品，身份查身份；beatDone 不查外部表', () => {
  const table = parse(line({}, [beat('test.b1'), beat('test.b2', { requires: { all: [{ partyMember: 'c.a' }, { acquaintedAtLeast: { actorId: 'c.b', kind: 'joined' } }, { affinityTierAtLeast: { actorId: 'c.c', tier: 'close' } }, { itemHeld: 'i.a' }, { hasIdentity: 'id.a' }, { beatDone: 'test.b1' }] } })]));
  const errors = Q.validateQuestLineReferences(table, () => false);
  for (const expected of ['character: c.a', 'character: c.b', 'character: c.c', 'item: i.a', 'identity: id.a']) assert.ok(errors.includes(expected), expected);
  assert.ok(!errors.some(e => /: test\.b1$/.test(e)), 'beatDone 的拍 id 不当外部引用查');
});

test('schema 里有这六种；已入库的拍只有凝羽「回山村接回」两拍用了 partyMember、acquaintedAtLeast（2026-12-15 批 5）；整线入口只有三条人物线用 acquaintedAtLeast（人物线底子 PR-A）；其余四种还没人用', () => {
  const schema = JSON.parse(readFileSync(new URL('../mod-kit/schema/xiantu.quest-lines.v1.schema.json', import.meta.url), 'utf8'));
  const leaves = schema.definitions.condition.oneOf.flatMap(item => Object.keys(item.properties || {}));
  const NEW = ['partyMember', 'acquaintedAtLeast', 'affinityTierAtLeast', 'itemHeld', 'hasIdentity', 'beatDone'];
  for (const name of NEW) assert.ok(leaves.includes(name), name);
  assert.deepEqual(schema.definitions.condition.oneOf.find(item => item.properties?.acquaintedAtLeast).properties.acquaintedAtLeast.properties.kind, { enum: ['introduced', 'encountered', 'joined'] });
  const used = JSON.stringify(Q.QUEST_LINES);
  for (const name of NEW.slice(2)) assert.ok(!used.includes(`"${name}"`), `已入库的线没有用 ${name}`);
  const users = name => Q.QUEST_LINES.flatMap(line => line.beats).filter(beat => JSON.stringify(beat.requires || null).includes(`"${name}"`)).map(beat => beat.id);
  for (const name of NEW.slice(0, 2)) assert.deepEqual(users(name), ['beat.ningyu.song_village_return', 'beat.ningyu.song_village_return_taiquan'], name);
  assert.ok(!JSON.stringify(Q.QUEST_LINES.map(line => line.entry)).includes('"partyMember"'), '整线入口没用 partyMember');
  assert.deepEqual(Q.QUEST_LINES.filter(line => JSON.stringify(line.entry || null).includes('"acquaintedAtLeast"')).map(line => line.id).sort(), ['line.char.le_mingzhu', 'line.char.le_mingzhu.bond', 'line.char.ning_yu'], '整线入口只有三条人物线用相识');
});

test('actorStatus：读角色写出的状态（死亡、失踪、离队）；没写出不成立；没接时不成立；写错的拒收', () => {
  const save = fixture(), dead = { actorStatus: { actorId: YUN, status: 'dead' } }, missing = { actorStatus: { actorId: YUN, status: 'missing' } };
  assert.equal(Q.lineConditionMet(dead, C.questLineContext(save)), false);
  rt(save).flags['character.yun_cang_feng.status'] = 'dead';
  const ctx = C.questLineContext(save);
  assert.equal(Q.lineConditionMet(dead, ctx), true);
  assert.equal(Q.lineConditionMet(missing, ctx), false);
  assert.equal(Q.lineConditionMet(dead, { ...ctx, actorStatuses: undefined }), false);
  assert.ok(parse(line({}, [beat('test.b1', { requires: { not: dead } })])));
  for (const bad of [{ actorId: YUN, status: 'asleep' }, { actorId: YUN }, { actorId: YUN, status: 'dead', extra: 1 }])
    assert.throws(() => parse(line({}, [beat('test.b1', { requires: { actorStatus: bad } })])));
});
