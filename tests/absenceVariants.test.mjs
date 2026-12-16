// PR-02：缺席版 / 措辞版挂载（mod-kit/absence-variants.json）。
// 条件不成立时正文与动作照旧；成立时正文换成该条正式文本（没写正文的条目用占位）、原动作隐藏、缺席版动作出现。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const ABS = await loadTs('../src/modules/scenarioMods/absenceVariants.ts');
const LEDGER = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const VIEW = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
import { readdir, readFile } from 'node:fs/promises';
const PACKS = await loadTs('../src/modules/contentPacks/index.ts');
const dataDir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
const MODS = [];
for (const f of (await readdir(dataDir)).filter(f => f.endsWith('.json'))) MODS.push(ABS.mountAbsenceActionsOnMod(PACKS.applyContentPackOverlays(JSON.parse(await readFile(new URL(f, dataDir), 'utf8')))));
for (const s of PACKS.CONTENT_PACKS.stages || []) MODS.push(ABS.mountAbsenceActionsOnMod(PACKS.applyContentPackOverlays(structuredClone(s))));
const REPAIRS = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const CFG = (await import('../mod-kit/absence-variants.json', { with: { type: 'json' } })).default;

const stageOf = id => id.startsWith('lyl.') ? 'lyl.stage' : id.startsWith('lyg.') ? 'lyg.stage' : 'lcq.stage';
const mk = (done = [], flags = {}) => ({
  modId: 'lcq.stage_01', events: [],
  chronicle: done.map((id, i) => ({ id: 'chronicle.' + stageOf(id) + '.' + id, type: 'event', stageId: stageOf(id), title: '', sequence: i + 1 })),
  completedEventIds: [], flags,
});
const KIDNAP = 'lyg.event.buddhist_conspiracy_02_beat';
const allEvents = () => MODS.flatMap(m => (m.scenario?.events || []).map(e => ({ stage: m.manifest.id, e })));
const findEvent = id => allEvents().find(x => x.e.id === id)?.e;
const isLinear = actions => actions.length >= 2 && actions[0]?.kind === 'prepare' && Boolean(actions[0]?.grantsPreparation);
const view = (ev, rt) => VIEW.resolveScenarioEventNarrative(ev, rt.flags, rt.divergences, rt);
const MARK = '【临时文本·待剧情核】';
const holds = (groups, rt) => (groups ?? []).some(g => g.length && g.every(c => LEDGER.resolveLedgerPath(c.path, rt).value === (c.operator === 'eq' ? c.value : undefined) || (c.operator === 'neq' && LEDGER.resolveLedgerPath(c.path, rt).value !== c.value)));

const T = {
  xiaozi: [mk([KIDNAP]), mk([])],
  xiaoziFlag: [mk([], { 'character.xiao_zi.status': 'missing' }), mk([], { 'character.xiao_zi.status': 'alive' })],
  qiyuan: [mk(['lcq.event.s04b_lingfei_baiyi_crisis_19', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu']), mk(['lcq.event.s04b_lingfei_baiyi_crisis_19', 'lcq.event.biling_bay_stance', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu'])],
  yihu: [mk(['lcq.event.s04_05']), mk([])],
  wuer: [mk(['lcq.event.s05b_wuer_suli_depart']), mk([])],
  notZhaonan: [mk([]), mk(['lcq.event.s03b_yinzhu_xiongerpu'])],
  noEntrust: [mk([]), mk(['lcq.event.xieyi_entrustment'])],
  premise2: [mk([]), mk(['lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu'])],
};
const kindOf = no => no <= 32 ? 'xiaozi' : no === 34 || no === 35 ? 'qiyuan' : no === 37 ? 'yihu'
  : no === 39 || no >= 40 && no <= 42 ? 'wuer' : no >= 43 && no <= 45 ? 'notZhaonan' : no === 46 ? 'noEntrust' : 'premise2';
const idsOf = e => [e.eventId, ...(e.extraEventIds ?? [])];

test('配置：45 条挂载（清单 48 条去掉只备查的第 36 条，以及改为原文替换的第 33、38 条），编号、key 唯一，事件都存在', () => {
  const nos = CFG.entries.map(e => e.no);
  assert.equal(CFG.entries.length, 45);
  assert.equal(new Set(nos).size, 45);
  for (const n of [33, 36, 38]) assert.equal(nos.includes(n), false, n + ' 不在挂载条目里');
  assert.equal(new Set(CFG.entries.map(e => e.id)).size, 45);
  for (const e of CFG.entries) {
    for (const id of idsOf(e)) assert.ok(findEvent(id), id + ' 不存在');
    assert.ok(e.placeholder.includes(e.textKey), e.id + ' 占位文字应带 key');
    assert.ok(e.placeholder.includes(MARK));
  }
  assert.deepEqual(CFG.sourceReplacements.map(s => s.no), [33, 38]);
});

for (const entry of CFG.entries) {
  test('第 ' + entry.no + ' 条 ' + entry.character + ' @ ' + entry.eventId + '：' + entry.textKey, () => {
    const [on, off] = T[kindOf(entry.no)];
    const path = 'absence.' + entry.id;
    assert.equal(LEDGER.resolveLedgerPath(path, off).value, false, '不触发');
    assert.equal(LEDGER.resolveLedgerPath(path, on).value, true, '触发');
    for (const eventId of idsOf(entry)) {
      const ev = findEvent(eventId);
      const base = view(ev, off);
      assert.equal(base.absenceVariantId, undefined, eventId + ' 不触发时正文照旧');
      const v = view(ev, on);
      const noReplace = entry.replaceNarrative === false || entry.suppressNarrativeVariants?.length;
      if (noReplace) {
        if (!entry.suppressNarrativeVariants?.length) assert.equal(v.description, base.description, eventId + ' 不换正文');
        else assert.equal(v.description, ev.description, eventId + ' 屏蔽分版后显示主正文');
        continue;
      }
      // 同拍多条时，取配置顺序里第一条触发的
      const winner = CFG.entries.filter(e => idsOf(e).includes(eventId)).find(e => LEDGER.resolveLedgerPath('absence.' + e.id, on).value === true);
      assert.equal(v.absenceVariantId, winner.id, eventId + ' 命中的条目');
      if (winner.replaceNarrative === false || winner.suppressNarrativeVariants?.length) continue;
      const texts = (winner.textsWhen ?? []).find(a => holds(a.whenAny, on))?.texts ?? winner.textsByEvent?.[eventId] ?? winner.texts;
      if (!texts) {
        assert.equal(v.description, winner.placeholder, eventId + ' 没写正文时显示占位');
      } else {
        if (typeof texts.description === 'string') assert.equal(v.description, texts.description, eventId + ' 正文为正式文本');
        if (typeof texts.axisBeat === 'string') assert.equal(v.axisBeat, texts.axisBeat, eventId + ' axisBeat 为正式文本');
        assert.ok(!String(v.description).includes(MARK), eventId + ' 正式文本不含占位标记');
      }
    }
    const ev = findEvent(entry.eventId);
    const actions = ev.playerCompletionContract?.actions || [];
    if (actions.length && !isLinear(actions) && entry.mountActions !== false && !entry.suppressNarrativeVariants?.length) {
      const originals = actions.filter(a => !String(a.id).startsWith('absence_'));
      for (const a of originals) {
        const id = originals.length === 1 ? 'absence_' + entry.id : 'absence_' + entry.id + '__' + a.id;
        const absence = actions.find(x => x.id === id);
        assert.ok(absence, '有缺席版动作 ' + id);
        const absConds = absence.visibleWhen.filter(c => String(c.path).startsWith('absence.'));
        assert.ok(absConds.some(c => c.path === path && c.operator === 'eq'), '缺席版动作只在触发时可见');
        assert.equal(absConds.some(c => c.path === path && c.operator === 'neq'), false, '缺席版动作不带本条的 neq');
        assert.deepEqual((absence.visibleWhen || []).filter(c => !String(c.path).startsWith('absence.')), (a.visibleWhen || []).filter(c => !String(c.path).startsWith('absence.')), '保留原动作自己的 visibleWhen');
        assert.deepEqual(absence.outcomeEffects, a.outcomeEffects, '保留原动作的结算效果');
        assert.ok((a.visibleWhen || []).some(c => c.path === path && c.operator === 'neq'), a.id + ' 原动作在触发时隐藏');
        const own = entry.texts?.actions?.[a.id];
        if (!entry.texts) assert.equal(absence.outcomeText.success, entry.placeholder);
        else if (own?.outcomeText?.success) assert.equal(absence.outcomeText.success, own.outcomeText.success);
      }
    }
  });
}

test('小紫：flags 写 missing 也触发（与完成被掳拍等价）', () => {
  const [on, off] = T.xiaoziFlag;
  assert.equal(ABS.absenceVariantActive('pr02_01', on), true);
  assert.equal(ABS.absenceVariantActive('pr02_01', off), false);
  assert.equal(ABS.absenceVariantActive('pr02_01', mk([])), false, '缺值不触发');
});

test('线性步骤合同不改动作，只换正文', () => {
  const ev = findEvent('lyl.event.xingyin_beast_traps');
  const actions = ev.playerCompletionContract.actions;
  assert.equal(isLinear(actions), true);
  assert.equal(actions.some(a => String(a.id).startsWith('absence_')), false);
});

test('读档补挂：老档烘焙的拍补上缺席版动作，幂等，不动已完成结果', () => {
  const src = findEvent('lyg.event.han_succession_04_beat');
  const baked = JSON.parse(JSON.stringify(src));
  baked.playerCompletionContract.actions = baked.playerCompletionContract.actions.filter(a => !String(a.id).startsWith('absence_'));
  for (const a of baked.playerCompletionContract.actions) if (a.visibleWhen) a.visibleWhen = a.visibleWhen.filter(c => !String(c.path).startsWith('absence.'));
  const rt = { modId: 'lyg.han_succession', events: [baked], completedEventIds: [], flags: {} };
  assert.equal(ABS.backfillAbsenceActionMounts(rt), 1);
  assert.ok(baked.playerCompletionContract.actions.some(a => a.id === 'absence_pr02_01'));
  assert.equal(ABS.backfillAbsenceActionMounts(rt), 0, '幂等');
});

const strip = ev => {
  const b = JSON.parse(JSON.stringify(ev));
  if (b.playerCompletionContract?.actions) {
    b.playerCompletionContract.actions = b.playerCompletionContract.actions.filter(a => !String(a.id).startsWith('absence_'));
    for (const a of b.playerCompletionContract.actions) if (a.visibleWhen) { a.visibleWhen = a.visibleWhen.filter(c => !String(c.path).startsWith('absence.')); if (!a.visibleWhen.length) delete a.visibleWhen; }
  }
  return b;
};
const mounted = ev => (ev.playerCompletionContract?.actions || []).some(a => String(a.id).startsWith('absence_'));

test('老档补挂：未结算、没进度的拍补上；已结算的拍不改；有进度的拍不改', () => {
  const src = findEvent('lyg.event.han_succession_04_beat');
  const pending = strip(src), settled = strip(src), progressed = strip(src);
  const before = JSON.stringify(settled);
  const rt1 = { modId: 'lyg.han_succession', events: [pending], completedEventIds: [], flags: {} };
  ABS.backfillAbsenceActionMounts(rt1);
  assert.equal(mounted(pending), true, '未结算的拍补上');
  const rt2 = { modId: 'lyg.han_succession', events: [settled], completedEventIds: [settled.id], flags: {} };
  ABS.backfillAbsenceActionMounts(rt2);
  assert.equal(JSON.stringify(settled), before, '已结算的拍不改');
  const rt3 = { modId: 'lyg.han_succession', events: [settled2 = strip(src)], completedEventIds: [], chronicle: [{ id: 'chronicle.lyg.stage.' + src.id }], flags: {} };
  const b3 = JSON.stringify(rt3.events[0]);
  ABS.backfillAbsenceActionMounts(rt3);
  assert.equal(JSON.stringify(rt3.events[0]), b3, '编年史里已完成的拍不改');
  const b4 = JSON.stringify(progressed);
  const rt4 = { modId: 'lyg.han_succession', events: [progressed], completedEventIds: [], flags: {}, eventActionStates: { [progressed.id]: { attemptCount: 1, preparations: [], attempts: [{}] } } };
  ABS.backfillAbsenceActionMounts(rt4);
  assert.equal(JSON.stringify(progressed), b4, '有进度的拍不改');
});
let settled2;

test('老档补挂：补挂不改奖励、完成记录与进度', () => {
  const src = findEvent('lyg.event.han_succession_04_beat');
  const pending = strip(src);
  const rt = { modId: 'lyg.han_succession', events: [pending], completedEventIds: ['x'], chronicle: [{ id: 'chronicle.lyg.stage.x' }], flags: { 'reward.given': true }, eventActionStates: {} };
  const snap = JSON.stringify({ c: rt.completedEventIds, ch: rt.chronicle, f: rt.flags, s: rt.eventActionStates });
  ABS.backfillAbsenceActionMounts(rt);
  assert.equal(JSON.stringify({ c: rt.completedEventIds, ch: rt.chronicle, f: rt.flags, s: rt.eventActionStates }), snap);
});

test('#31 同义拍 liuchao.event.black_sea_approach 与 #44 的 lcq.event.s07_qinhui_join 都挂上', () => {
  const on = mk([KIDNAP]);
  const a = findEvent('liuchao.event.black_sea_approach');
  assert.ok(a, 'black_sea_approach 存在');
  assert.equal(view(a, on).absenceVariantId, 'pr02_31');
  assert.equal(view(a, on).description, CFG.entries.find(e => e.no === 31).textsByEvent['liuchao.event.black_sea_approach'].description);
  assert.equal(view(a, mk([])).absenceVariantId, undefined);
  const q = findEvent('lcq.event.s07_qinhui_join');
  const acts = q.playerCompletionContract?.actions || [];
  if (acts.length && !isLinear(acts)) assert.ok(acts.some(x => String(x.id).startsWith('absence_pr02_4')), 'qinhui_join 有缺席版动作');
  const noZ = mk([]);
  const vq = view(q, noZ);
  assert.ok(['pr02_43', 'pr02_44'].includes(vq.absenceVariantId), '没走过昭南时 qinhui_join 走初次结识版');
  assert.ok(String(vq.description).includes('初次结识'));
});

test('#33、#38 原文替换：任何状态下显示通用措辞，不挂动作', () => {
  for (const s of CFG.sourceReplacements) {
    const ev = findEvent(s.eventId);
    for (const rt of [mk([]), mk([KIDNAP])]) {
      const v = view(ev, rt);
      if (s.no === 33 && LEDGER.resolveLedgerPath('absence.pr02_09', rt).value === true) {
        assert.equal(v.absenceVariantId, 'pr02_09', '小紫失踪时第 9 条缺席版优先');
        continue;
      }
      assert.equal(v.description, s.texts.description, s.id);
      assert.equal(v.axisBeat, s.texts.axisBeat, s.id);
    }
    assert.equal((ev.playerCompletionContract?.actions || []).some(a => /pr02_(33|38|src)/.test(String(a.id))), false);
  }
  assert.ok(CFG.sourceReplacements[1].texts.description.includes('在教中久无音讯'));
});

test('#32 夜影关：小紫失踪时 narrativeVariants[0] 不出现，主正文不改', () => {
  const ev = findEvent('lcq.event.s10_02_yeying_pass');
  const kept = ABS.withoutSuppressedNarrativeVariants(ev, mk([]));
  assert.equal(kept.narrativeVariants.length, ev.narrativeVariants.length);
  const cut = ABS.withoutSuppressedNarrativeVariants(ev, mk([KIDNAP]));
  assert.equal(cut.narrativeVariants.length, ev.narrativeVariants.length - 1);
  assert.deepEqual(cut.narrativeVariants, ev.narrativeVariants.slice(1));
  assert.equal(view(ev, mk([KIDNAP])).description === ev.narrativeVariants[0].description, false);
});

test('#21 萧遥逸：谢艺已死才写告知死讯；未死按 #262 措辞；「谢艺之弟」改为「八骏兄弟」', () => {
  const ev = findEvent('lcq.event.s08_debut_xiaoyaoyi');
  const dead = '程宗扬告知谢艺死讯并交出骨灰与佩刀';
  for (const missing of [false, true]) {
    const f = missing ? { 'character.xiao_zi.status': 'missing' } : {};
    const d = view(ev, mk([], { ...f, 'character.xie_yi.status': 'dead' }));
    assert.ok(d.description.includes(dead), 'dead 时保留死讯句 missing=' + missing);
    assert.ok(!d.description.includes('谢艺之弟'));
    assert.ok(d.description.includes('谢艺的八骏兄弟'));
    for (const st of ['alive', 'missing', undefined]) {
      const v = view(ev, mk([], { ...f, ...(st ? { 'character.xie_yi.status': st } : {}) }));
      assert.ok(!v.description.includes(dead), '非 dead 不出现死讯句 ' + st + ' missing=' + missing);
      assert.ok(!v.description.includes('谢艺之弟'));
    }
  }
});

test('#43、#46 开放条件：没走过昭南 / 未托付时也能开', () => {
  assert.equal(LEDGER.resolveLedgerPath('absenceOpen.pr02_43', mk([])).value, true);
  assert.equal(LEDGER.resolveLedgerPath('absenceOpen.pr02_46', mk([])).value, true);
  assert.equal(findEvent('lcq.event.s07_qinhui_join').conditions[0].path, 'absenceOpen.pr02_43');
  assert.equal(findEvent('lcq.event.xiaoyaoyi_arrives').conditions[0].path, 'absenceOpen.pr02_46');
  const orig = mk(['lcq.event.s03b_yinzhu_xiongerpu']);
  assert.equal(LEDGER.resolveLedgerPath('absenceOpen.pr02_43', orig).value, false, '走过昭南且原条件不成立时不开');
});

test('#34、#35 祁远：只在大潮失散且还没归来时挂逃脱句', () => {
  const gone = mk(['lcq.event.s04b_lingfei_baiyi_crisis_19']);
  const back = mk(['lcq.event.s04b_lingfei_baiyi_crisis_19', 'lcq.event.biling_bay_stance']);
  for (const id of ['pr02_34', 'pr02_35']) {
    assert.equal(ABS.absenceVariantActive(id, gone), true);
    assert.equal(ABS.absenceVariantActive(id, back), false, '归来后不再挂');
    assert.equal(ABS.absenceVariantActive(id, mk([])), false);
  }
  const v = view(findEvent('lyg.event.s03_02'), gone);
  assert.ok(!v.description.includes('北上'));
  assert.ok(v.description.includes('幸得返程的碧鲮人救起的旧事'));
});

test('反向验证开关：关掉机制后不触发、不换正文、不补挂', () => {
  ABS.setAbsenceVariantsDisabledForTest(true);
  try {
    assert.equal(ABS.absenceVariantActive('pr02_01', mk([KIDNAP])), false);
    const ev = findEvent('lyg.event.han_succession_04_beat');
    const on = mk([KIDNAP]);
    assert.equal(view(ev, on).absenceVariantId, undefined);
    const s33 = CFG.sourceReplacements[0];
    assert.notEqual(view(findEvent(s33.eventId), mk([])).description, s33.texts.description);
    const baked = strip(ev);
    assert.equal(ABS.backfillAbsenceActionMounts({ events: [baked], completedEventIds: [], flags: {} }), 0);
  } finally { ABS.setAbsenceVariantsDisabledForTest(false); }
});
