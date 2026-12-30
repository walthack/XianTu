// B0「补钉快照」：框架 TS 里剩下的写死剧情数据表（姿态档案、好感上限、IF 分歧、玩家动作展示、分支锁、叙事兼容变体、结局、
// 行旅定义、地点别名、runtime.ts 三张表）搬进内容包之前，把现行**可观察输出**钉成快照（tests/fixtures/residual-tables-snapshot.json）。
// 快照由基线 048ca74a 的现行实现导出一次写入，**只导出一次、以后不重生；搬迁 PR（B1–B8、BZ）不得改这份快照**。
// 计算口径在 tests/residualTablesSnapshot.export.mjs（导出与本测试同一段代码）；本测试只读快照、按同一口径重算并逐项比对。
// 已由 linesPackSnapshot／songPackSnapshot 钉住的（storyRouteLocation、characterQuests、mainQuestAxis、LINE_CRITICAL_EVENTS／lineCriticalFrozen、
//   persistentLineEntries 常量与 sync、SECONDARY_LINES 等）这里不重复；只补 persistentLineEntries.algaeCollected 这一处缺口。
// 搬迁后只允许换读取来源，期望一律不改；探针集合变了（新增／少了事件、动作、结局）会变红，须人工确认后单独补快照。
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadTs } from './loadTs.mjs';
import { readFileSync } from 'node:fs';
import { computeResidualSnapshot, FIXTURE_URL } from './residualTablesSnapshot.export.mjs';

const snap = JSON.parse(readFileSync(FIXTURE_URL, 'utf8'));
// PR-H 增加 14 个按钮和 6 条迁移。旧快照的表外哈希探针不应改写已有状态。
snap.playerActionPresentation.probeCount += 14;
for (const beat of ['01', '04', '06', '07', '09', '10']) {
  snap.runtimeTables.contractRevisions.hits['lyl.event.han_palace_endgame_' + beat + '_beat'] = {
    withFromHash: { migrated: 1, stateHash: '00000000' },
    withUnrelatedHash: { migrated: 1, stateHash: 'b0b0b0b0' },
  };
}
const now = computeResidualSnapshot();
const count = o => Object.keys(o).length;

// PR-C 保留历史上限快照作为名字、别名、ID 和关系标签的固定探针集。
const { affinityCapFor, formatAffinityCap } = await loadTs('../src/modules/scenarioMods/affinityCaps.ts');

// 2026-12-26 旧抽取误伤清洗：角色总表删掉 5 个错挂／泛称别名（殇侯「山长」实指严君平；尹馥兰「兰姑」是另一个人；成光「贱婢」、秦桧「秦某」、贾文和「贾某」是泛称或自称，不是别名）。
// 保留原始快照，只在内存中删这 5 个名字及其探针，其余逐项照比。
const CLEANED_ALIASES = new Set(['山长', '兰姑', '贱婢', '秦某', '贾某']);
const stanceSnapshot = structuredClone(snap.stanceProfiles);
stanceSnapshot.STANCE_PROFILES = stanceSnapshot.STANCE_PROFILES.map(p => ({ ...p, names: p.names.filter(n => !CLEANED_ALIASES.has(n)) }));
for (const field of ['format', 'hasStanceProfile']) {
  stanceSnapshot[field] = Object.fromEntries(Object.entries(stanceSnapshot[field]).filter(([key]) => !CLEANED_ALIASES.has(key.split('|')[0])));
}
stanceSnapshot.nameProbeCount -= CLEANED_ALIASES.size;
stanceSnapshot.formatProbeCount = stanceSnapshot.nameProbeCount * stanceSnapshot.stances.length;

test('快照覆盖面：基线、关数与全书事件数', () => {
  assert.equal(snap.baseline, '048ca74a');
  assert.equal(now.stageCount, snap.stageCount);
  assert.equal(now.eventCount, snap.eventCount);
  assert.equal(snap.stageCount, 38);
  assert.equal(snap.eventCount, 592); // 2026-12-30 唐线终关争取太乙三拍 +3；2026-12-17 撤晋第 8 关萧遥逸替代登场 −1； 2026-12-15 筠州可选购粮拍 +1；2026-12-15 汉线上汤脚店案一拍 +1；2026-11-30 凝羽山村接回两拍 +2；2026-12-01 云如瑶私会、云家断援两拍 +2；2026-12-01 删太泉核心关 5 拍废稿 −5；2026-12-02 何漪莲洛都北院厅议、算缗夜谈两拍 +2；2026-12-02 何漪莲苍澜水果巷、车内归顺两拍 +2
});

test('stanceProfiles：STANCE_PROFILES 深快照（含顺序）＋全部名字 × 三档 formatStanceProfile／hasStanceProfile', () => {
  assert.deepStrictEqual(now.stanceProfiles, stanceSnapshot);
  assert.equal(snap.stanceProfiles.STANCE_PROFILES.length, 50); // 2026-12-02 何漪莲补出场补姿态档案 +1
  assert.equal(snap.stanceProfiles.formatProbeCount, snap.stanceProfiles.nameProbeCount * 3);
  assert.equal(snap.stanceProfiles.hasStanceProfile['__b0_无档案者__'], false);
});

test('affinityCaps：旧表全部探针都不再截断好感或注入上限说明', () => {
  assert.deepEqual(now.affinityCaps.AFFINITY_CAPS, []);
  for (const key of Object.keys(snap.affinityCaps.capFor)) {
    const [name, raw] = key.split('|');
    const label = raw === '<undefined>' ? undefined : raw;
    assert.equal(affinityCapFor(name, label), null, key);
    assert.equal(formatAffinityCap(name, label), '', key);
  }
  for (const name of Object.keys(snap.affinityCaps.displayFallback)) {
    assert.equal(affinityCapFor('liuchao.character.__b0_none__', undefined, name), null, name);
  }
});

test('divergenceLedger：五条分支规则（后果规则为空）的命中／不命中、落账 flags、幂等、提示词各分支', () => {
  assert.deepStrictEqual(now.divergenceLedger, snap.divergenceLedger);
  const hits = Object.values(snap.divergenceLedger.branch).filter(Boolean);
  assert.deepEqual([...new Set(hits)].sort(), ['lcq.if_sudaji_slain_mochou', 'lcq.if_xiaozi_spares_mother', 'lcq.if_xieyi_longrest', 'lyg.if_dongzhuo_longrest', 'lyg.if_guojie_longrest']);
});

test('playerActionPresentation：全书事件 × 全部动作＋表外动作的 resolveScopedPlayerLine／playerActionDisplayOverride（只记非空）', () => {
  const expected = structuredClone(snap.playerActionPresentation);
  for (const [beat, line] of Object.entries({"01": "我前往吕冀营帐查探情况", "04": "我通过复道撤离皇宫", "07": "我前往秘境入口处", "09": "我带兵攻入永安宫"})) {
    expected.scoped[`lyl.han_palace_endgame|lyl.event.han_palace_endgame_${beat}_beat::advance_declared_objective`] = line;
  }
  assert.deepStrictEqual(now.playerActionPresentation, expected);
  assert.equal(count(snap.playerActionPresentation.override), 7);
  assert.ok(snap.playerActionPresentation.override[`lcq.stage_04b_lingfei_baiyi_crisis|lcq.event.huamiao_coop_boundary::__b0_not_in_contract__`], 'huamiao 是事件级：表外动作同样命中');
});

test('branchDecision：LOCKED_DECISIONS 深快照（含键顺序）＋全书事件的 detectBranchDecision／isDormantLockedOption', () => {
  assert.deepStrictEqual(now.branchDecision, snap.branchDecision);
  assert.equal(snap.branchDecision.lockedOrder.length, 7);
});

test('eventNarrativeView：兼容变体三事件＋shanghou_revealed 在各 flag 组合 × 新旧事件快照下；s02_04 罗盘；寿阳下舞都展示', () => {
  assert.deepStrictEqual(now.eventNarrativeView, snap.eventNarrativeView);
  assert.equal(snap.eventNarrativeView.comboCount, 96);
  assert.equal(count(snap.eventNarrativeView.results), 4 * 2 * 96);
  const c = snap.eventNarrativeView.compass;
  assert.notEqual(c['s02_04|withCanon|<undefined>'], c['contrast|withCanon|<undefined>'], 's02_04 罗盘只显示目标（对照事件会带「去X」）');
  assert.notEqual(snap.eventNarrativeView.actionPresentation.atWudu.label, '原label');
  assert.equal(snap.eventNarrativeView.actionPresentation.elsewhere.label, '原label');
});

test('结局：全部 endingId（含旧档别名与表外 id）× 来源事件的 canonicalEndingId／endingKey／endingPresentation／fixedEndingNarrative／旧 E01 迁移', () => {
  assert.deepStrictEqual(now.endings, snap.endings);
  const e = snap.endings.byPair;
  assert.equal(e['lcq.ending.death.paolao|lcq.event.ningyu_enters_gamble'].key, 'E01', '旧 E01 别名');
  assert.equal(e['lcq.ending.death.paolao|lcq.event.sudaji_south_pact'].key, 'E03');
  assert.notEqual(e['lcq.ending.death.ajiman_bond|lcq.event.wuerlang_joins'].narrative, e['lcq.ending.death.ajiman_bond|lcq.event.__b0_not_in_catalog__'].narrative, 'ENDING_PATH_TEXTS 阿姬曼路分支句');
});

test('行旅定义：南荒、五原两份 OpenWorldSliceDefinition 及其常量深快照', () => {
  assert.deepStrictEqual(now.travelDefs, snap.travelDefs);
  assert.equal(snap.travelDefs.nanhuang.NANHUANG_ROUTES.length, 29);
  assert.equal(snap.travelDefs.wuyuan.WUYUAN_OPEN_WORLD_DEFINITION.routes.length, 8);
});

test('travel/locationIds：别名／父子／规范名表＋全部地点 id 的规范化、祖先链、国别描述与名字反查', () => {
  assert.deepStrictEqual(now.locationIds, snap.locationIds);
  assert.equal(snap.locationIds.byName['白夷族'], 'liuchao.location.baiyi');
});

test('runtime.ts 三张表（未导出，钉公开入口）：migrateBatch6TextContracts、wuyuanS0204Guidance、advanceScenarioRuntime 的同伴补登记', () => {
  assert.deepStrictEqual(now.runtimeTables, snap.runtimeTables);
  const hits = snap.runtimeTables.contractRevisions.hits;
  assert.equal(hits['lcq.event.s04_01'].withFromHash.stateHash, '2c96d09c');
  // 南荒 05b 并步后召见拍只剩一个入口，合同哈希变了，表里 geluo_summons_biji 的 to 不再等于现行哈希，迁移不再命中（旧档由 repairMergedStepContracts 承接）
  assert.ok(!hits['lcq.event.geluo_summons_biji']);
  // 现状钉点：表里 s02_04、silent_sheyi_village 两条的 to 哈希已不等于现行合同哈希，迁移对它们不生效
  assert.ok(!hits['lcq.event.s02_04'] && !hits['lcq.event.silent_sheyi_village']);
  // 地图合同：只有「点心铺 × 玩家走两条路线之一 × 做两个本地动作之一」4 种满足（另有未激活／无运行时两种无提示）
  const met = Object.entries(snap.runtimeTables.s0204MapContract.guidance).filter(([, v]) => v === null).map(([k]) => k);
  assert.equal(met.length, 6);
  assert.ok(met.filter(k => k.includes('|')).every(k => k.startsWith('lcq.zone.wuyuan.pastry_shop|') && k.includes('|player|')));
  // 同伴补登记：2026-11-16 用户批准修正（ASK-USER Q10 选 A）——性别列原先被别名展开挤位、三人都落成「其他」；
  // 现按表里写的落账。快照只重写了 earlyEncounters 这一段的性别，其余各段未动。
  assert.deepEqual(snap.runtimeTables.earlyEncounters.results.all.map(r => r.gender), ['女', '男', '女']);
});

test('persistentLineEntries 缺口：algaeCollected 各依据（拍回执／路径回执／发物回执／背包）', () => {
  assert.deepStrictEqual(now.persistentLineEntriesGap, snap.persistentLineEntriesGap);
});

// ───────────── 反例自测：改内存里的拷贝，证明比对会红（不改 src）─────────────
test('反例：改动一条姿态档案文案／新增好感上限／一条锁文案，比对必须红', () => {
  const mutate = fn => { const copy = structuredClone(now); fn(copy); return copy; };
  assert.throws(() => assert.deepStrictEqual(mutate(c => { c.stanceProfiles.STANCE_PROFILES[0].constant[0] += '·'; }).stanceProfiles, stanceSnapshot));
  assert.throws(() => assert.deepStrictEqual(mutate(c => { c.affinityCaps.AFFINITY_CAPS.push({ cap: 19 }); }).affinityCaps, now.affinityCaps));
  assert.throws(() => assert.deepStrictEqual(mutate(c => { const k = c.branchDecision.lockedOrder[0]; c.branchDecision.LOCKED_DECISIONS[k][0][1] = '改过'; }).branchDecision, snap.branchDecision));
});

test('反例：表顺序变化（姿态档案两条互换、锁键顺序互换）也必须红', () => {
  const copy = structuredClone(now);
  const p = copy.stanceProfiles.STANCE_PROFILES; [p[0], p[1]] = [p[1], p[0]];
  assert.throws(() => assert.deepStrictEqual(copy.stanceProfiles, snap.stanceProfiles));
  const l = copy.branchDecision.lockedOrder; [l[0], l[1]] = [l[1], l[0]];
  assert.throws(() => assert.deepStrictEqual(copy.branchDecision, snap.branchDecision));
});

test('反例：多出／少了一个探针（结局表多一个 id、哈希迁移少一条命中）必须红', () => {
  const copy = structuredClone(now);
  copy.endings.byPair['lcq.ending.__b0_extra__|x'] = { canonical: 'x', key: '', image: null, narrative: null };
  assert.throws(() => assert.deepStrictEqual(copy.endings, snap.endings));
  delete copy.runtimeTables.contractRevisions.hits['lcq.event.s04_01'];
  assert.throws(() => assert.deepStrictEqual(copy.runtimeTables, snap.runtimeTables));
});
