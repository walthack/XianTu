// PR-04 太泉门要求冰蛊已解的明确证据。
// 冰蛊一项只看配置 story.lineUnlock.taiquan.deadlineEvidenceEventIds 里的证据事件，任一完成即算已解；
// 不再「缺值即通过」，也不看期限 cleared。境界 ≥5、至少 1 条线收束两项保留。已走进太泉的存档照旧追认解锁。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';

register('data:text/javascript,' + encodeURIComponent(
  "export async function load(url, context, next) { if (url.endsWith('.mp3')) return { format: 'module', source: 'export default ' + JSON.stringify(url), shortCircuit: true }; return next(url, context); }"));
globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const { loadTs } = await import('./loadTs.mjs');

const quiet = async fn => { const k = ['log', 'info', 'warn', 'error', 'debug'], o = k.map(x => console[x]); k.forEach(x => { console[x] = () => {}; }); try { return await fn(); } finally { k.forEach((x, i) => { console[x] = o[i]; }); } };

const loaded = (async () => ({
  numbers: await loadTs('../src/modules/sceneModule/numbers.ts'),
  unlock: await loadTs('../src/modules/scenarioMods/lineUnlock.ts'),
  secondary: await loadTs('../src/modules/scenarioMods/secondaryLines.ts'),
  entry: await loadTs('../src/modules/scenarioMods/secondaryLineEntry.ts'),
  packs: await loadTs('../src/modules/contentPacks/index.ts'),
  ledger: await loadTs('../src/modules/scenarioMods/ledgerConditions.ts'),
  fallback: await loadTs('../src/utils/saveLoadFallback.ts'),
  repairs: await loadTs('../src/modules/scenarioMods/loadRepairs.ts'),
  entity: await loadTs('../src/modules/scenarioMods/entitySaveFormat.ts'),
  calendar: await loadTs('../src/utils/calendarMigration.ts'),
  dad: await loadTs('../src/utils/dadBundle.ts'),
  migration: await loadTs('../src/utils/saveMigration.ts'),
}))();

const CURE = 'lcq.event.shanghou_cures_ice_gu';
const READS_LETTER = 'lcq.event.s05b_shanghou_reads_letter';
const ICE_ID = 'liuchao.deadline.ice_gu';
const entry = (stageId, eventId, sequence) => ({ id: 'chronicle.' + stageId + '.' + eventId, type: 'event', stageId, title: '', sequence });
/** 存档夹具：境界、flags、跨关编年史里已完成的事件（[stageId, eventId]）。 */
const saveOf = ({ realm = { 名称: '坐照', 阶段: '初期' }, flags = { 'line.song.outcome': 'resolved' }, done = [] } = {}) => ({
  角色: { 属性: { 境界: realm } },
  世界: { 状态: { 剧本模组: {
    modId: 'lcq.stage_07_qingyuan_jiankang', events: [], completedEventIds: [], flags: structuredClone(flags),
    chronicle: done.map(([stageId, eventId], i) => entry(stageId, eventId, i + 1)),
  } } },
});
const taiquan = async () => (await loaded).secondary.SECONDARY_LINES.find(l => l.id === 'taiquan');
const status = async (save) => {
  const { unlock, secondary } = await loaded;
  const line = await taiquan();
  return unlock.lineUnlockStatus(save, 'taiquan', secondary.secondaryLineUnlockOptions(line));
};
const view = async (save) => (await loaded).entry.secondaryLineEntryView(await taiquan(), save);

test('配置：证据列表在 story.lineUnlock.taiquan.deadlineEvidenceEventIds，含两条现有解蛊证据；代码不写死事件 id', async () => {
  const { numbers } = await loaded;
  const list = numbers.GAME_NUMBERS.story.lineUnlock.taiquan.deadlineEvidenceEventIds[ICE_ID];
  assert.deepEqual([...list], [CURE, READS_LETTER]);
  const src = readFileSync(new URL('../src/modules/scenarioMods/lineUnlock.ts', import.meta.url), 'utf8');
  assert.equal(src.includes(CURE), false);
  assert.equal(src.includes(READS_LETTER), false);
});

test('验收 1：境界 5、宋已收束、冰蛊未解 → 门不开，提示缺冰蛊这一项', async () => {
  const { packs } = await loaded;
  const s = await status(saveOf());
  assert.deepEqual([s.unlocked, s.entered, s.missing], [false, false, ['deadline']]);
  assert.deepEqual(s.deadlines, [{ id: ICE_ID, state: undefined, pass: false }], '期限读不到不再算通过');
  const v = await view(saveOf());
  assert.equal(v.locked, true);
  assert.deepEqual(v.hintLines, [packs.CONTENT_PACKS.texts['line.taiquan.locked.deadline.' + ICE_ID]]);
  // 期限锁存为 cleared 也一样不开
  const latched = saveOf({ flags: { 'line.song.outcome': 'resolved', ['deadline.' + ICE_ID + '.state']: 'cleared' } });
  assert.equal((await status(latched)).unlocked, false, '期限 cleared 不算解蛊证据');
  // 账本门 unlock.taiquan 同口径
  const { ledger } = await loaded;
  const save = saveOf();
  assert.equal(ledger.resolveLedgerPath('unlock.taiquan', save.世界.状态.剧本模组, save).value, false);
});

test('验收 2：有 shanghou_cures_ice_gu → 门开', async () => {
  const s = await status(saveOf({ done: [['lcq.stage_05b', CURE]] }));
  assert.deepEqual([s.unlocked, s.missing], [true, []]);
  assert.equal((await view(saveOf({ done: [['lcq.stage_05b', CURE]] }))).locked, false);
});

test('验收 3：有 s05b_shanghou_reads_letter → 门开', async () => {
  const s = await status(saveOf({ done: [['lcq.stage_05b', READS_LETTER]] }));
  assert.deepEqual([s.unlocked, s.missing], [true, []]);
  assert.equal((await view(saveOf({ done: [['lcq.stage_05b', READS_LETTER]] }))).locked, false);
});

test('验收 4：境界 4 → 门不开（有解蛊证据也一样）', async () => {
  const low = { 名称: '入微', 阶段: '后期' };
  const s = await status(saveOf({ realm: low, done: [['lcq.stage_05b', CURE]] }));
  assert.deepEqual([s.unlocked, s.missing], [false, ['realm']]);
  const s2 = await status(saveOf({ realm: low }));
  assert.deepEqual([s2.unlocked, s2.missing], [false, ['realm', 'deadline']]);
});

test('证据列表可扩充：往配置里加一个事件，完成它也算已解，代码不用改', async () => {
  const { numbers } = await loaded;
  const conf = numbers.GAME_NUMBERS.story.lineUnlock.taiquan;
  const before = structuredClone(conf.deadlineEvidenceEventIds);
  const extra = 'lcq.event.s12_10_rescue_xiao';
  conf.deadlineEvidenceEventIds[ICE_ID] = [...before[ICE_ID], extra];
  try {
    assert.equal((await status(saveOf({ done: [['lcq.stage_12_jiangzhou_counterwar', extra]] }))).unlocked, true);
  } finally { conf.deadlineEvidenceEventIds = before; }
  assert.equal((await status(saveOf({ done: [['lcq.stage_12_jiangzhou_counterwar', extra]] }))).unlocked, false, '复原后不在列表里的事件不算证据');
});

async function loadLikeGame(bundle, label) {
  const L = await loaded;
  const raw = L.dad.unwrapDadBundle(bundle).payload.saves[0].存档数据;
  const save = L.migration.isSaveDataV3(raw) ? raw : L.migration.migrateSaveDataToLatest(raw).migrated;
  const disk = JSON.parse(JSON.stringify(save));
  return quiet(async () => {
    const outcome = await L.fallback.validateLoadedSave('pr04', label, disk, { keep: 0, readBackup: async () => null });
    assert.equal(outcome.status, 'ok', label + ' 读档校验未通过');
    L.repairs.applyLoadRepairs(outcome.data);
    L.entity.assertEntitySaveFormat(outcome.data);
    L.calendar.migrateCalendar(outcome.data);
    return outcome.data;
  });
}
const fixture = (dir, key) => JSON.parse(readFileSync(new URL('./fixtures/' + dir + '/' + key + '.json', import.meta.url), 'utf8'));
const progressOf = (save) => {
  const s = save.世界.状态.剧本模组;
  return JSON.parse(JSON.stringify({ modId: s.modId, completedEventIds: s.completedEventIds ?? [], chronicle: (s.chronicle ?? []).map(e => e.id), flags: s.flags ?? {}, currentChapterId: s.currentChapterId ?? null, activeEventIds: s.activeEventIds ?? [] }));
};

const ENTERED_NODE = 'lyl.event.taiquan_sacred_fruit_10';
const isEvidenceId = (id) => typeof id === 'string' && (id.endsWith('.' + CURE) || id.endsWith('.' + READS_LETTER) || id === CURE || id === READS_LETTER);
const CURE_FLAGS = ['event.shanghou_cures_ice_gu.done', 'event.s05b_shanghou_reads_letter.done', 'event.s05b_shanghou_reads_letter.ice_gu_cured'];
const stripEvidence = (save) => {
  const r = save.世界.状态.剧本模组;
  r.chronicle = (r.chronicle ?? []).filter(e => !isEvidenceId(e.id));
  r.completedEventIds = (r.completedEventIds ?? []).filter(id => !isEvidenceId(id));
  for (const f of CURE_FLAGS) delete r.flags?.[f];
  return save;
};

test('验收 5：已在太泉里的老档（没有解蛊证据），读档后进度不变，仍算已解锁，不踢出', async () => {
  const { secondary, unlock, entry, fallback, repairs, entity, calendar } = await loaded;
  const line = await taiquan();
  const opts = secondary.secondaryLineUnlockOptions(line);
  assert.ok(opts.enteredEventIds.includes(ENTERED_NODE));
  // 先按原样走一遍真实读档链，再把这份已在太泉里的老档改成「没有解蛊证据」
  const inside = stripEvidence(await loadLikeGame(fixture('lines-replay', 'taiquan-end'), 'taiquan-end'));
  const before = progressOf(inside);
  const st0 = unlock.lineUnlockStatus(inside, 'taiquan', opts);
  assert.deepEqual([st0.entered, st0.unlocked], [true, true], '夹具已走进太泉');
  assert.equal(unlock.lineUnlockStatus(inside, 'taiquan', { required: true }).unlocked, false, '去掉证据后，若不看「已走进」，只按三项门槛判是锁住的');

  const disk = JSON.parse(JSON.stringify(inside));
  const after = await quiet(async () => {
    const outcome = await fallback.validateLoadedSave('pr04', 'taiquan-end-no-evidence', disk, { keep: 0, readBackup: async () => null });
    assert.equal(outcome.status, 'ok', '读档校验未通过');
    repairs.applyLoadRepairs(outcome.data);
    entity.assertEntitySaveFormat(outcome.data);
    calendar.migrateCalendar(outcome.data);
    return outcome.data;
  });
  assert.deepEqual(progressOf(after), before, '读档后进度不变');
  const st1 = unlock.lineUnlockStatus(after, 'taiquan', opts);
  assert.deepEqual([st1.entered, st1.unlocked], [true, true], '已在太泉里的老档不踢出');
  assert.notEqual(entry.secondaryLineEntryView(line, after).locked, true);
});
