import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
  scenario,
  id,
  end,
  rt,
  start,
  tiers,
  npc,
  phases,
  CONTENT_PACKS,
  GAME_NUMBERS,
  textTable,
} from './characterPhasesFixture.mjs';

const judge = await scenario('affinityJudge'),
  free = await scenario('freeAction/settle');
const beat = await scenario('beatConsequences'),
  line = await scenario('questLineEffects'),
  q = await scenario('questLines');
const { npcRecordPath } = await scenario('ledger/affinityIdentity');
const floor = tiers.wary[0],
  ceiling = tiers.close[1],
  eventId = 'lyl.event.han_palace_endgame_03_beat';
CONTENT_PACKS.characterPhases = phases;
// 生产表里阶段提示的正文由编译器保证存在；这里挂的是测试配置，正文一并挂上。
Object.assign(CONTENT_PACKS.texts, textTable);
function ready(from) {
  const save = start(from),
    r = rt(save);
  r.completedEventIds = [end];
  r.activeEventIds = [eventId];
  const event = r.events.find((e) => e.id === eventId);
  event.relatedCharacterIds = [id];
  return { save, r, event };
}
const cases = [
  [ceiling - 1, 1, ceiling, 'ceiling'],
  [floor + 1, -1, floor, 'floor'],
  [ceiling, 1, ceiling, 'ceiling'],
  [floor, -1, floor, 'floor'],
];
for (const [from, sign, to, bound] of cases) {
  const title = bound + (from === to ? ' 截成零' : ' 部分截断');
  test('裁判档位 ' + title + '，忽略伪造例外，重放不重结', () => {
    const { save, r } = ready(from);
    judge.noteJudgeBeat(
      save,
      { status: 'ok', impacts: [{ id, tier: sign * 2, ev: '…', bypassWindow: true }], discards: [] },
      '…',
    );
    judge.armJudgeBeat(save);
    const row = judge.settleJudgedAffinity(save).rows[0];
    if (from === to) assert.equal(row.reason, sign > 0 ? 'capped' : 'floored');
    else assert.equal(r.pendingLineAffinityGrants[0].bound, bound);
    assert.equal(r.affinityJudge.beat.done, true);
    assert.deepEqual(judge.settleJudgedAffinity(save).rows, []);
    assert.equal(npc(save).好感度, to);
  });
  test('自由行动票 ' + title + '，带提示、保留回执并忽略伪造例外', () => {
    const { save, r } = ready(from),
      itemId = 'liuchao.item.short_knife';
    save.角色.背包.物品[itemId] = { 物品ID: itemId, 名称: itemId, 数量: 1, 类型: '其他' };
    const ticket = {
      targetId: id,
      degree: 'normal',
      performed: 'yes',
      evidence: '…',
      bypassWindow: true,
      ...(sign > 0
        ? { actionClass: 'give', variant: 'gift', itemId }
        : { actionClass: 'verbal', variant: 'taunt', itemId: null }),
    };
    const run = () =>
      free.settleFreeAction(
        save,
        ticket,
        sign < 0 ? { id: eventId, status: 'resolved', outcome: 'success' } : undefined,
      );
    const result = run();
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.affinity.bound, bound);
    // 界面回执（PR-F）：上限由写了提示的阶段卡住，用阶段提示；下限那条阶段没写提示，用通用句。
    if (bound === 'ceiling') assert.deepEqual(result.affinityNotes, [textTable['phase.lv_zhi.hint']]);
    else assert.deepEqual(result.affinityNotes, [`吕雉的好感已到眼下的下限，这回实得 ${to - from}。`]);
    assert.ok(result.facts.some((fact) => /到此刻所能到的顶|当前下限/.test(fact)), '交给叙事的仍是通用句');
    assert.ok(r.freeAction.settled[result.key]);
    if (from !== to) assert.equal(r.pendingLineAffinityGrants[0].bound, bound);
    assert.equal(run().replay, true);
    assert.equal(npc(save).好感度, to);
  });
  test('拍后果 ' + title + '，只认作者例外，回执防重', (t) => {
    const grades = GAME_NUMBERS.affinity.eventGrant;
    grades.testNegative = -grades.normal;
    t.after(() => delete grades.testNegative);
    for (const bypassWindow of [false, true]) {
      const { save, r, event } = ready(from);
      event.consequences = [
        { kind: 'affinityGrant', characterId: id, grade: sign > 0 ? 'normal' : 'testNegative', bypassWindow },
      ];
      const run = () =>
        beat.settleBeatConsequences(
          save,
          r,
          event,
          event.playerCompletionContract.actions[0].id,
          'success',
          () => true,
        );
      run();
      const receipt = r.beatConsequenceReceipts[eventId + '#0:affinityGrant'];
      if (!bypassWindow) {
        if (from === to) assert.equal(receipt.reason, 'at_' + bound);
        else assert.equal(r.pendingLineAffinityGrants[0].bound, bound);
      }
      assert.equal(run(), 0);
      assert.equal(npc(save).好感度, bypassWindow ? from + sign * grades.normal : to);
    }
  });
  test('人物线 ' + title + '，作者例外不传给主持增量，重放不重结', () => {
    const weightId = sign > 0 ? 'aff.w.small_pos' : 'aff.w.small_neg';
    const delta = q.LINE_RESOURCES.affinityWeights[weightId];
    for (const [bypassWindow, hostDelta] of [
      [false, undefined],
      [true, undefined],
      [true, delta],
    ]) {
      const { save, r, event } = ready(from),
        actionId = event.playerCompletionContract.actions[0].id;
      const b = {
        id: eventId,
        eventId,
        mode: 'standalone',
        objective: event.name,
        completedBy: { eventActionReceipt: { eventId, actionId } },
        onComplete: [{ kind: 'affinityGrant', actorId: id, weightId, bypassWindow }],
      };
      const source = {
        id: 'lv_zhi',
        kind: 'character',
        name: npc(save).名字,
        entryHint: event.name,
        entry: { eventDone: end },
        ownerCharacterIds: [id],
        beats: [b],
      };
      const parse = (l) => q.parseQuestLines({ version: 1, lines: [l] }).lines[0];
      const parsed = parse(source);
      if (bypassWindow) assert.throws(() => parse({ ...source, kind: 'side' }), /bypassWindow/);
      q.QUEST_LINES.unshift(parsed);
      try {
        const run = () => line.settleQuestLineEffects(save, r, event, actionId, 'success', hostDelta, () => []);
        run();
        run();
        assert.ok(r.questLineState.receipts[b.id]);
        assert.equal(r.pendingLineAffinityGrants.length, 1);
        const bypass = bypassWindow && hostDelta === undefined;
        if (!bypass) assert.equal(r.pendingLineAffinityGrants[0].bound, bound);
        assert.equal(npc(save).好感度, bypass ? from + delta : to);
      } finally {
        q.QUEST_LINES.shift();
      }
    }
  });
}
test('模型 add 双向裁剪，整批 phase_bound 拒收不占位，同一行动只可补发一次', () => {
  for (const [from, sign, to] of cases) {
    const { save } = ready(from);
    judge.noteJudgeBeat(save, undefined, '…');
    judge.armJudgeBeat(save);
    const submit = (value) => {
      const settlement = judge.settleJudgedAffinity(save);
      const pool = judge.screenModelAffinityAdds(
        save,
        [{ action: 'add', key: npcRecordPath(id, '好感度'), value, bypassWindow: true }],
        settlement,
      );
      const out = judge.commitModelAffinityAdds(save, pool.commands, settlement);
      return out.commands[0]?.value ?? pool.rejected[0]?.reason ?? out.rejected[0]?.reason;
    };
    assert.equal(submit(sign * 5), from === to ? 'phase_bound' : sign);
    if (from === to) assert.equal(submit(-sign), -sign);
    assert.equal(submit(-sign), 'replayed');
  }
});
test('作者 bypassWindow 布尔字段校验', () => {
  const grant = { kind: 'affinityGrant', characterId: id, grade: 'normal', bypassWindow: true };
  const known = { characterIds: new Set([id]) };
  assert.equal(beat.checkBeatConsequence(grant, known), undefined);
  assert.match(beat.checkBeatConsequence({ ...grant, bypassWindow: 'true' }, known), /bypassWindow/);
});
test('直接好感写入清单按文件和次数锁定，含冻结共历、绝对值、初始化和修补', () => {
  const files = [];
  for (const file of readdirSync('src', { recursive: true })) {
    if (!/\.(ts|vue|js|mjs)$/.test(file)) continue;
    const source = readFileSync('src/' + file, 'utf8');
    for (const line of source.split('\n')) {
      if (line.trimStart().startsWith('//')) continue;
      const writes = line.match(/好感度\s*(?:=(?!=)|[+-]=)/g) ?? [];
      files.push(...writes.map(() => 'src/' + file));
    }
  }
  const expected = [
    'strictInitializer',
    'relationships',
    'questLineEffects',
    'affinityJudge',
    'shiweimoRescue',
    'shiweimoRescue',
    'beatConsequences',
    'freeAction/settle',
    'runtime',
  ].map((name) => 'src/modules/scenarioMods/' + name + '.ts');
  expected.push(
    ...['dataValidation', 'dataValidation', 'dataRepair', 'commandValueValidator'].map(
      (name) => 'src/utils/' + name + '.ts',
    ),
  );
  assert.deepEqual(files.sort(), expected.sort());
});
test('完整命令链按稳定人物 id 结算，并把裁剪后的值交给执行器', async () => {
  const { loadTs } = await import('./loadTs.mjs');
  const { validateModelCommandPipeline } = await loadTs('../src/utils/modelCommandPipeline.ts');
  const { save } = ready(ceiling - 1);
  judge.noteJudgeBeat(save, undefined, '…');
  judge.armJudgeBeat(save);
  const out = await validateModelCommandPipeline(
    [{ action: 'add', key: npcRecordPath(npc(save).名字, '好感度'), value: GAME_NUMBERS.affinity.eventGrant.normal }],
    save,
  );
  assert.deepEqual(
    out.validCommands.map((c) => c.value),
    [1],
    JSON.stringify(out.rejectedCommands),
  );
});
