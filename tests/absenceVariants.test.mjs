// PR-02 机制：缺席版 / 措辞版挂载（mod-kit/absence-variants.json）。每条清单条目一个用例：
// 条件不成立时正文与动作照旧；成立时正文换成占位、原动作隐藏、缺席版动作出现。文本为占位 key。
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

// 每条：触发状态 / 不触发状态
const T = {
  xiaozi: [mk([KIDNAP]), mk([])],
  xiaoziFlag: [mk([], { 'character.xiao_zi.status': 'missing' }), mk([], { 'character.xiao_zi.status': 'alive' })],
  qiyuan: [mk(['lcq.event.s04b_lingfei_baiyi_crisis_19', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu']), mk(['lcq.event.s04b_lingfei_baiyi_crisis_19', 'lcq.event.biling_bay_stance', 'lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu'])],
  yihu: [mk(['lcq.event.s04_05']), mk([])],
  wuer: [mk(['lcq.event.s05b_wuer_suli_depart']), mk([])],
  notZhaonan: [mk([]), mk(['lcq.event.s03b_yinzhu_xiongerpu'])],
  noEntrust: [mk([]), mk(['lcq.event.xieyi_entrustment'])],
  premise2: [mk([]), mk(['lcq.event.xieyi_entrustment', 'lcq.event.shanghou_cures_ice_gu'])],
  never: [null, mk([])],
};
const kindOf = no => no <= 32 ? 'xiaozi' : no === 33 || no === 38 ? 'never' : no === 34 || no === 35 ? 'qiyuan' : no === 37 ? 'yihu'
  : no === 39 || no >= 40 && no <= 42 ? 'wuer' : no >= 43 && no <= 45 ? 'notZhaonan' : no === 46 ? 'noEntrust' : 'premise2';

test('配置：47 条挂载（清单 48 条去掉只备查的第 36 条石刚），编号、key 唯一，事件都存在', () => {
  const nos = CFG.entries.map(e => e.no);
  assert.equal(CFG.entries.length, 47);
  assert.equal(new Set(nos).size, 47);
  assert.equal(nos.includes(36), false);
  assert.equal(new Set(CFG.entries.map(e => e.id)).size, 47);
  assert.equal(new Set(CFG.entries.map(e => e.textKey)).size, 47);
  for (const e of CFG.entries) {
    assert.ok(findEvent(e.eventId), e.eventId + ' 不存在');
    assert.ok(e.placeholder.includes(e.textKey), e.id + ' 占位文字应带 key');
    assert.ok(e.placeholder.includes('【临时文本·待剧情核】'));
  }
});

for (const entry of CFG.entries) {
  test('第 ' + entry.no + ' 条 ' + entry.character + ' @ ' + entry.eventId + '：' + entry.textKey, () => {
    const [on, off] = T[kindOf(entry.no)];
    const path = 'absence.' + entry.id;
    // 账本路径
    assert.equal(LEDGER.resolveLedgerPath(path, off).value, false, '不触发');
    if (on) assert.equal(LEDGER.resolveLedgerPath(path, on).value, true, '触发');
    else assert.equal(LEDGER.resolveLedgerPath(path, off).value, false, '暂不触发（条件占位）');
    // 正文挂载位
    const ev = findEvent(entry.eventId);
    const base = VIEW.resolveScenarioEventNarrative(ev, off.flags, off.divergences, off);
    if (on) {
      const view = VIEW.resolveScenarioEventNarrative(ev, on.flags, on.divergences, on);
      const sameEventEntries = CFG.entries.filter(e => e.eventId === entry.eventId);
      if (sameEventEntries.length === 1 || sameEventEntries[0].id === entry.id) {
        if (entry.replaceNarrative === false) assert.notEqual(view.description, entry.placeholder, '沿用已有分版，不换正文');
        else assert.equal(view.description, entry.placeholder, '触发时正文为占位');
        assert.equal(view.absenceVariantTextKey, entry.textKey);
      } else if (entry.replaceNarrative === false) {
        assert.notEqual(view.description, entry.placeholder, '沿用已有分版，不换正文');
      } else {
        assert.ok(String(view.description).includes('【临时文本·待剧情核】'), '同拍多条时显示其中一条占位');
      }
    }
    assert.equal(base.absenceVariantId, undefined, '不触发时正文照旧');
    // 动作挂载位
    const actions = ev.playerCompletionContract?.actions || [];
    if (actions.length && !isLinear(actions) && entry.mountActions !== false) {
      const absence = actions.find(a => a.id === 'absence_' + entry.id);
      assert.ok(absence, '有缺席版动作');
      assert.deepEqual(absence.visibleWhen, [{ path, operator: 'eq', value: true }]);
      assert.equal(absence.outcomeText.success, entry.placeholder);
      for (const a of actions.filter(a => !String(a.id).startsWith('absence_'))) {
        assert.ok((a.visibleWhen || []).some(c => c.path === path && c.operator === 'neq'), a.id + ' 原动作在触发时隐藏');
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
  assert.equal(REPAIRS.backfillAbsenceActionMounts ? REPAIRS.backfillAbsenceActionMounts(rt) : ABS.backfillAbsenceActionMounts(rt), 1);
  assert.ok(baked.playerCompletionContract.actions.some(a => a.id === 'absence_pr02_01'));
  assert.equal(ABS.backfillAbsenceActionMounts(rt), 0, '幂等');
});

test('反向验证开关：关掉机制后不触发、不换正文', () => {
  ABS.setAbsenceVariantsDisabledForTest(true);
  try {
    assert.equal(ABS.absenceVariantActive('pr02_01', mk([KIDNAP])), false);
    const ev = findEvent('lyg.event.han_succession_04_beat');
    const on = mk([KIDNAP]);
    assert.equal(VIEW.resolveScenarioEventNarrative(ev, on.flags, on.divergences, on).absenceVariantId, undefined);
  } finally { ABS.setAbsenceVariantsDisabledForTest(false); }
});
