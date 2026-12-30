import { resolveAffinityTierRefs } from '../scripts/sync-builtin-mods.mjs';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import {
  applyCanonAuthorityOverlay,
  applyTrackedCanonAuthorityOverlay,
  assertCanonAuthorityOverlaysApplied,
  buildCanonAuthorityOps,
  deepEqual,
  loadTrackedCanonAuthorityOverlays,
} from '../scripts/canon-authority-overlay.mjs';
import { loadTs } from './loadTs.mjs';
import { GENERATED_ROOT, HAS_GENERATED_STAGES, skipUnless } from './sourceTree.mjs';

const generatedRoot = GENERATED_ROOT;
const builtinDir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const gitignoreUrl = new URL('../.gitignore', import.meta.url);

const STAGES = [
  { stageId: 'lcq.stage_04b_lingfei_baiyi_crisis', book: 'qingyu' },
  { stageId: 'lcq.stage_05b', book: 'qingyu' },
  { stageId: 'lcq.stage_07_qingyuan_jiankang', book: 'qingyu' },
  { stageId: 'lcq.stage_08_jiankang_coup', book: 'qingyu' },
  { stageId: 'lyl.lin_an_bridge', book: 'yunlong' },
  { stageId: 'lcq.stage_03b_snake_flower_bridge', book: 'qingyu' },
  { stageId: 'lcq.stage_04', book: 'qingyu' },
  { stageId: 'lcq.stage_02', book: 'qingyu' },
  { stageId: 'lcq.stage_05', book: 'qingyu' },
  { stageId: 'lyg.mijing_rumen', book: 'yange' },
  { stageId: 'lcq.stage_01', book: 'qingyu' },
  { stageId: 'lcq.stage_09_trade_and_escape', book: 'qingyu' },
  { stageId: 'lcq.stage_03', book: 'qingyu' },
  // 宋线补全（五线补全·宋，2026-10-28）：挂章／新事件的权威增量
  { stageId: 'lcq.stage_10_jiangzhou_shadow_war', book: 'qingyu' },
  { stageId: 'lcq.stage_12_jiangzhou_counterwar', book: 'qingyu' },
  { stageId: 'lyl.xiaoyingzhou_blacksea_trap', book: 'yunlong' },
  { stageId: 'lyl.taiquan_sacred_fruit', book: 'yunlong' },
  // 汉线补全（五线补全·汉，2026-10-28）：挂章／新事件／新章的权威增量（mijing_rumen 并入原 overlay）
  { stageId: 'lyl.taiquan_afterfall', book: 'yunlong' },
  { stageId: 'lyl.luoyang_cloud_secret', book: 'yunlong' },
  { stageId: 'lyl.han_palace_endgame', book: 'yunlong' },
  { stageId: 'lyg.dingtao_beijing', book: 'yange' },
  // 唐线补全（五线补全·唐，2026-10-28）：长安初定／长安插曲／尸陀林三关的挂章／新事件／新章增量
  { stageId: 'lyg.changgan_begins', book: 'yange' },
  { stageId: 'lyg.changgan_interlude', book: 'yange' },
  { stageId: 'lyg.shituolin_endgame', book: 'yange' },
  { stageId: 'lyl.jiangzhou_retreat', book: 'yunlong' },
  { stageId: 'lyl.lin_an_black_sea', book: 'yunlong' },
  // 长安介绍错字「热闘」→「热闹」（REPORT-8091-c385f351 P2-7，2026-11-02）：此前无 overlay 的七关只带这一条 set
  { stageId: 'lcq.stage_11_lieshan_battle', book: 'qingyu' },
  { stageId: 'lyg.buddhist_conspiracy', book: 'yange' },
  { stageId: 'lyg.ganlu_aftershock', book: 'yange' },
  { stageId: 'lyg.han_succession', book: 'yange' },
  { stageId: 'lyg.liangzhou_league', book: 'yange' },
  { stageId: 'lyl.luoyang_coup', book: 'yunlong' },
  { stageId: 'lyl.taiquan_core_conflict', book: 'yunlong' },
  { stageId: 'lcq.stage_06', book: 'qingyu' },
  { stageId: 'lyg.ganlu_bian', book: 'yange' },
  { stageId: 'lyg.shixiang_ambush', book: 'yange' },
  { stageId: 'lyl.taiquan_expedition', book: 'yunlong' },
];

function miniMod(name = 'old') {
  return {
    manifest: { id: 'test.stage' },
    scenario: {
      initialFlags: { 'event.a.done': false, 'event.b.done': false },
      events: [{ id: 'test.event.a', name }],
    },
  };
}

async function loadGenerated(stage) {
  const url = new URL(`${stage.book}/stages/${stage.stageId}.json`, generatedRoot);
  return JSON.parse(await readFile(url, 'utf8'));
}

async function loadBuiltin(stageId) {
  return JSON.parse(await readFile(new URL(`${stageId}.json`, builtinDir), 'utf8'));
}

test('set/insert ops are deterministic, idempotent, and fail closed on source drift', () => {
  const overlay = {
    stageId: 'test.stage',
    ops: [
      {
        op: 'insertKeys',
        path: 'scenario.initialFlags',
        afterKey: 'event.a.done',
        beforeKey: 'event.b.done',
        entries: { 'event.x.done': false },
      },
      {
        op: 'set',
        path: 'scenario.events[id=test.event.a].name',
        from: 'old',
        to: 'new',
      },
      {
        op: 'insertAfter',
        path: 'scenario.events',
        afterId: 'test.event.a',
        value: { id: 'test.event.x', name: 'extra' },
      },
    ],
  };

  const first = miniMod();
  assert.equal(applyCanonAuthorityOverlay(first, overlay), 3);
  assert.equal(first.scenario.events[0].name, 'new');
  assert.deepEqual(Object.keys(first.scenario.initialFlags), ['event.a.done', 'event.x.done', 'event.b.done']);
  assert.deepEqual(first.scenario.events.map(event => event.id), ['test.event.a', 'test.event.x']);

  const second = structuredClone(first);
  assert.equal(applyCanonAuthorityOverlay(second, overlay), 0);
  assert.deepEqual(second, first);

  const drifted = miniMod('other');
  assert.throws(() => applyCanonAuthorityOverlay(drifted, overlay), /source drift/);
});

test('buildCanonAuthorityOps refuses deletions and reconstructs by applying the ops', () => {
  const from = miniMod();
  const to = miniMod('new');
  to.scenario.events.push({ id: 'test.event.x', name: 'extra' });
  to.scenario.initialFlags = { 'event.a.done': false, 'event.x.done': false, 'event.b.done': false };
  const ops = buildCanonAuthorityOps(from, to);
  const applied = miniMod();
  applyCanonAuthorityOverlay(applied, { stageId: 'test.stage', ops });
  assert.equal(deepEqual(applied, to), true);

  const wouldDelete = miniMod();
  delete wouldDelete.scenario.events;
  assert.throws(() => buildCanonAuthorityOps(miniMod(), wouldDelete), /would delete/);
});

test('clearing a non-empty id-array fail-closes; empty→filled and non-id arrays still set', () => {
  assert.throws(
    () => buildCanonAuthorityOps(
      { scenario: { events: [{ id: 'a' }, { id: 'b' }] } },
      { scenario: { events: [] } },
    ),
    /would delete ids a, b at scenario.events/,
  );

  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { events: [] } },
      { scenario: { events: [{ id: 'a' }] } },
    ),
    [{ op: 'set', path: 'scenario.events', from: [], to: [{ id: 'a' }] }],
  );

  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { tags: ['old', 'also'] } },
      { scenario: { tags: ['new'] } },
    ),
    [{ op: 'set', path: 'scenario.tags', from: ['old', 'also'], to: ['new'] }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { tags: ['old'] } },
      { scenario: { tags: [] } },
    ),
    [{ op: 'set', path: 'scenario.tags', from: ['old'], to: [] }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { notes: [{ name: 'x' }] } },
      { scenario: { notes: [] } },
    ),
    [{ op: 'set', path: 'scenario.notes', from: [{ name: 'x' }], to: [] }],
  );
});

test('id-addressed source keeps a valid id-array; malformed target or source fail-closes', () => {
  const fromAB = { scenario: { events: [{ id: 'a' }, { id: 'b' }] } };

  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ note: 'no-id-field' }] } }),
    /target id-array item missing string id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 'a' }, { note: 'x' }] } }),
    /target id-array item missing string id at scenario.events\[1\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{}] } }),
    /target id-array item missing string id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [null] } }),
    /target id-array item missing string id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 1 }] } }),
    /target id-array item missing string id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: null }] } }),
    /target id-array item missing string id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: '' }] } }),
    /target id-array has empty id at scenario.events\[0\]/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 'c' }, { id: 'c' }] } }),
    /target id-array has duplicate id c at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 'a' }, { id: 'a' }] } }),
    /target id-array has duplicate id a at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: null } }),
    /must keep id-addressed array at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: 'oops' } }),
    /must keep id-addressed array at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(fromAB, { scenario: { events: { id: 'a' } } }),
    /must keep id-addressed array at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(
      { scenario: { events: [{ id: 'a' }, { id: 'a' }] } },
      { scenario: { events: [{ id: 'a' }, { id: 'a' }, { id: 'b' }] } },
    ),
    /source id-array has duplicate id a at scenario.events/,
  );
  assert.throws(
    () => buildCanonAuthorityOps(
      { scenario: { events: [{ id: '' }] } },
      { scenario: { events: [{ id: 'a' }] } },
    ),
    /source id-array has empty id at scenario.events\[0\]/,
  );

  assert.deepEqual(
    buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 'c' }] } }),
    [{
      op: 'set',
      path: 'scenario.events',
      from: [{ id: 'a' }, { id: 'b' }],
      to: [{ id: 'c' }],
    }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(fromAB, { scenario: { events: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] } }),
    [{ op: 'insertAfter', path: 'scenario.events', afterId: 'b', value: { id: 'c' } }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { events: [{ id: 'a' }] } },
      { scenario: { events: [{ id: 'a', name: 'x' }] } },
    ),
    [{
      op: 'insertKeys',
      path: 'scenario.events[id=a]',
      afterKey: 'id',
      beforeKey: null,
      entries: { name: 'x' },
    }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { events: [{ id: 'a' }, { name: 'x' }] } },
      { scenario: { events: [{ id: 'b' }] } },
    ),
    [{
      op: 'set',
      path: 'scenario.events',
      from: [{ id: 'a' }, { name: 'x' }],
      to: [{ id: 'b' }],
    }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { events: [{ id: 1 }] } },
      { scenario: { events: [{ id: 'a' }] } },
    ),
    [{ op: 'set', path: 'scenario.events', from: [{ id: 1 }], to: [{ id: 'a' }] }],
  );
  assert.deepEqual(
    buildCanonAuthorityOps(
      { scenario: { events: [] } },
      { scenario: { events: [{ id: 'a' }, { id: 'a' }] } },
    ),
    [{ op: 'set', path: 'scenario.events', from: [], to: [{ id: 'a' }, { id: 'a' }] }],
  );
});

test('tracked overlays are exactly the thirty-seven generated→builtin closures', async () => {
  const catalog = await loadTrackedCanonAuthorityOverlays();
  assert.deepEqual(catalog.stageIds, STAGES.map(stage => stage.stageId));
  // 13 → 17：宋线补全（2026-10-28）新增 stage_10／stage_12／小瀛洲／临安收束四关的挂章增量
  // 17 → 21：汉线补全（2026-10-28）新增太泉余波／洛都／汉宫／定陶四关的挂章增量
  // 21 → 24：唐线补全（2026-10-28）新增长安初定／长安插曲／尸陀林三关的挂章增量
  // 26 → 33：长安错字修正（2026-11-02）给七个原无 overlay 的关补单条 set
  // 33 → 37：PR-B（2026-12-28）给全部内置关的事件标 sharedExperience: suppress，四个原无 overlay 的关各补一份只含标记的补丁表
  assert.equal(catalog.manifest.overlays.length, 37);
});

test('generated plus tracked overlay reconstructs the Git-tracked builtins', { skip: skipUnless(HAS_GENERATED_STAGES, 'qingyu/stages/') }, async () => {
  const catalog = await loadTrackedCanonAuthorityOverlays();
  for (const stage of STAGES) {
    const generated = await loadGenerated(stage);
    const builtin = await loadBuiltin(stage.stageId);
    assert.equal(deepEqual(generated, builtin), false, `${stage.stageId} generated already equals builtin`);
    const result = await applyTrackedCanonAuthorityOverlay(generated, catalog);
    assert.equal(result.matched, true, stage.stageId);
    assert.equal(result.applied > 0, true, stage.stageId);
    const projected = resolveAffinityTierRefs(structuredClone(generated));
    assert.equal(deepEqual(projected, builtin), true, `${stage.stageId} overlay did not reconstruct builtin`);
    assert.equal(
      `${JSON.stringify(projected, null, 2)}\n`,
      `${JSON.stringify(builtin, null, 2)}\n`,
      `${stage.stageId} stringify drifted`,
    );
    const again = await applyTrackedCanonAuthorityOverlay(generated, catalog);
    assert.equal(again.applied, 0, `${stage.stageId} second apply is not idempotent`);
  }
});

test('source drift in a load-bearing generated field fails closed', { skip: skipUnless(HAS_GENERATED_STAGES, 'qingyu/stages/') }, async () => {
  const catalog = await loadTrackedCanonAuthorityOverlays();
  const generated = await loadGenerated(STAGES.find(stage => stage.stageId === 'lcq.stage_05b'));
  const slay = generated.scenario.events.find(event => event.id === 'lcq.event.slay_dragon');
  slay.description = 'drifted source';
  assert.throws(
    () => applyCanonAuthorityOverlay(generated, catalog.byStageId.get('lcq.stage_05b')),
    /source drift/,
  );
});

test('missing overlay directory and unlisted overlay files fail closed', async () => {
  await assert.rejects(
    loadTrackedCanonAuthorityOverlays(join(tmpdir(), `xiantu-missing-overlays-${Date.now()}`)),
    /overlay directory missing/,
  );

  const dir = await mkdtemp(join(tmpdir(), 'xiantu-overlay-extra-'));
  try {
    await writeFile(join(dir, 'manifest.json'), `${JSON.stringify({
      version: 1,
      overlays: [{ stageId: 'test.stage', file: 'test.stage.json', book: 'qingyu' }],
    }, null, 2)}\n`);
    await writeFile(join(dir, 'test.stage.json'), `${JSON.stringify({
      version: 1,
      stageId: 'test.stage',
      ops: [{ op: 'set', path: 'manifest.id', from: 'test.stage', to: 'test.stage' }],
    }, null, 2)}\n`);
    await writeFile(join(dir, 'extra.json'), '{}\n');
    await assert.rejects(loadTrackedCanonAuthorityOverlays(dir), /overlay files/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('sync fails closed if a listed overlay stage is not consumed', async () => {
  const catalog = await loadTrackedCanonAuthorityOverlays();
  await assert.rejects(
    assertCanonAuthorityOverlaysApplied(new Set(['lcq.stage_05b']), catalog),
    /did not apply overlays/,
  );
});

test('stage_06 quarantine and frozen s06_03 ids stay in place', async () => {
  const { DEFAULT_LINE_QUARANTINED_STAGE_IDS } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
  assert.equal(DEFAULT_LINE_QUARANTINED_STAGE_IDS.has('lcq.stage_06'), true);

  const stage06 = await loadBuiltin('lcq.stage_06');
  assert.deepEqual(stage06.scenario.events.map(event => [event.id, event.axisId, event.axisSeq]), [
    ['lcq.event.s06_01', 'qingyu.114.2', 205],
    ['lcq.event.s06_02', 'qingyu.117.1', 211],
    ['lcq.event.s06_03', 'qingyu.116.1', 210],
    ['lcq.event.s06_04', 'qingyu.120.1', 217],
    ['lcq.event.s06_05', 'qingyu.122.2', 222],
    ['lcq.event.s06_06', 'qingyu.126.2', 226],
  ]);
  assert.equal(stage06.scenario.events.find(event => event.id === 'lcq.event.s06_03').axisMethod, 'source-rebuilt-frozen-if-anchor');
});

test('generated stage tree stays gitignored; overlay is the tracked authority delta', async () => {
  const gitignore = await readFile(gitignoreUrl, 'utf8');
  assert.match(gitignore, /^mod-kit\/generated\/\*$/m);
  assert.match(gitignore, /^mod-kit\/generated\/deepseek-v4-flash\/\*$/m);
  assert.equal(gitignore.includes('!mod-kit/generated/deepseek-v4-flash/qingyu/'), false);
  assert.equal(gitignore.includes('!mod-kit/generated/deepseek-v4-flash/yunlong/'), false);
});

test('PR-H 无源树时以汉宫旧档回放本批 overlay，数字门槛与数值表一致', async () => {
  const stageId = 'lyl.han_palace_endgame';
  const builtin = await loadBuiltin(stageId);
  const overlay = (await loadTrackedCanonAuthorityOverlays()).byStageId.get(stageId);
  const old = JSON.parse(await readFile(new URL('./fixtures/lines-replay/han-mid.json', import.meta.url))).saves[0].存档数据.世界.状态.剧本模组;
  const numbers = JSON.parse(await readFile(new URL('../mod-kit/numbers-progress.json', import.meta.url)));
  const copy = structuredClone(builtin);
  const ops = overlay.ops.filter(op => /^scenario\.events\[id=lyl\.event\.han_palace_endgame_\d+_beat\]\./.test(op.path)
    && /\.(playerCompletionContract|relatedCharacterIds|objective)\b/.test(op.path));
  for (const event of copy.scenario.events.filter(e => ops.some(op => op.path.includes('[id=' + e.id + ']')))) {
    const legacy = old.events.find(e => e.id === event.id);
    for (const key of ['playerCompletionContract','objective','relatedCharacterIds']) event[key] = structuredClone(legacy[key]);
  }
  assert.ok(applyCanonAuthorityOverlay(copy, { ...overlay, ops }) > 0);
  const conditions = copy.scenario.events.flatMap(e => e.playerCompletionContract?.actions || [])
    .flatMap(a => a.visibleWhen || []).filter(c => c.path === 'favor.liuchao.character.lv_zhi');
  const phases = JSON.parse(await readFile(new URL('../src/modules/contentPacks/packs/characters/character-phases.json', import.meta.url))).phases;
  const friendly = phases.find(p => p.id === 'lv_zhi.attitude').attitudeTiers.find(t => t.textId === 'phase.lv_zhi.friendly');
  assert.deepEqual(conditions.map(c => c.value), Array(5).fill(friendly.textId));
  resolveAffinityTierRefs(copy);
  const min = friendly.min ?? numbers.affinity.tiers[friendly.minTier][0];
  assert.deepEqual(conditions.map(c => c.value), Array(5).fill(min));
  assert.deepEqual(copy, builtin);
  // 仅改吕雉本人的边界，全局阶梯保持原样。
  delete friendly.minTier;
  friendly.min = min + 3;
  for (const c of conditions) c.value = friendly.textId;
  resolveAffinityTierRefs(copy, phases);
  assert.deepEqual(conditions.map(c => c.value), Array(5).fill(min + 3));
  conditions[0].value = 'phase.lv_zhi.unknown';
  assert.throws(() => resolveAffinityTierRefs(copy), /invalid attitude/);
  for (const ref of ['affinity.tiers.sworn.2','affinity.tiers.unknown.0']) {
    conditions[0].value = ref;
    assert.throws(() => resolveAffinityTierRefs(copy), /invalid affinity tier/);
  }
});
