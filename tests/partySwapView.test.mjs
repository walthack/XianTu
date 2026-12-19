// 新队伍换人规则 PR-5：界面入口用的显示数据和两个动作（partySwapView.ts）。总开关在仓库配置里是关的，测试里用 setPartySwapRulesForTest 打开。
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';

const S = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
const V = await loadTs('../src/modules/scenarioMods/partySwapView.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const X = await loadTs('../src/modules/sceneModule/host/ext.ts');
const rules = S.partySwapRules(), ledger = L.playerLedgerRules();
const NOTE = '眼下情势紧迫，脱身后方可调换同伴';
const NING = 'liuchao.character.ning_yu', ZI = 'liuchao.character.xiao_zi', XIAO = 'liuchao.character.xiao_yao_yi', WU = 'liuchao.character.wu_er_lang';
const JIANKANG = 'liuchao.location.jiankang', JIANGZHOU = 'liuchao.location.jiangzhou', LINAN = 'liuchao.location.linan';
const JOIN = 'lcq.event.s02_06', SHOAL = 'lcq.event.rainforest_black_shoal', TRUST = 'lcq.event.xieyi_entrustment';
const LATER = 'lcq.event.s05b_wuer_suli_depart';
const RESCUE = 'lcq.event.s12_10_rescue_xiao', EAGLE = 'lcq.event.s08_01_eagle_valley';
const runtime = (...ids) => ({
  modId: 'lcq.stage_01', pathReceipts: {},
  chronicle: ids.map((id, sequence) => ({ id: 'chronicle.prev.' + id, type: 'event', stageId: 'prev', sequence })),
});
const saveAt = (locationId, ...done) => ({ 角色: { 位置: { locationId } }, 世界: { 状态: { 剧本模组: runtime(...done) } } });
const rt = save => save.世界.状态.剧本模组;
const clone = value => JSON.parse(JSON.stringify(value));
const enable = (t, extra = {}) => {
  t.after(() => { S.setPartySwapRulesForTest(); L.setPlayerLedgerRulesForTest(); });
  S.setPartySwapRulesForTest({ ...rules, enabled: true, ...extra });
};
const inScene = save => { X.writeExt(save, { ...X.emptyExt(), active: { contractId: 'c', eventId: 'e', actionId: 'a' } }); return save; };
// 三个普通同伴依次入队（凝羽、小紫、萧遥逸）加一个剧情强制同行（武二郎）：造满员用。
const fullJoins = { ...ledger, partyLeaves: [], partyJoins: [
  { eventId: JOIN, characterId: NING }, { eventId: SHOAL, characterId: ZI }, { eventId: TRUST, characterId: XIAO },
  { eventId: RESCUE, characterId: WU, plotForced: true },
] };
const text = (key, values) => rules.texts[key].replace(/\{(\w+)\}/g, (all, k) => values[k] ?? all);

test('总开关关闭：没有显示数据，解散、接回都不做，存档不变', t => {
  t.after(() => S.setPartySwapRulesForTest());
  S.setPartySwapRulesForTest({ ...rules, enabled: false });
  assert.equal(S.partySwapEnabled(), false);
  const save = saveAt(JIANKANG, JOIN), before = clone(save);
  assert.equal(V.partySwapView(save), undefined);
  assert.deepEqual(V.partySwapDismiss(save, NING), { ok: false, reason: 'disabled' });
  assert.deepEqual(V.partySwapRecall(save, NING), { ok: false, reason: 'disabled' });
  assert.deepEqual(save, before);
  assert.equal(V.partySwapView(undefined), undefined);
});

test('在队的人：普通同伴带解散按钮（规则表原句），剧情强制同行没有按钮、点了也拒', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest(fullJoins);
  const save = saveAt(LINAN, JOIN, RESCUE);
  const view = V.partySwapView(save);
  assert.equal(view.lockNote, undefined);
  assert.equal(view.over, undefined);
  assert.deepEqual(view.standby, []);
  assert.deepEqual(view.members, [
    { id: NING, name: '凝羽', forced: false, dismissLabel: text('dismiss', { name: '凝羽', place: '建康·玉鸡巷程宅' }) },
    { id: WU, name: '武二郎', forced: true },
  ]);
  assert.deepEqual(V.partySwapDismiss(save, WU), { ok: false, reason: 'forced_member' });
  assert.equal(rt(save).partyStandby, undefined);
});

test('解散：写待命记录，给出规则表的待命提示；此人转到待命一栏，不在他的待命地点时没有接回按钮', t => {
  enable(t);
  const save = saveAt(LINAN, JOIN);
  assert.deepEqual(V.partySwapDismiss(save, NING), { ok: true, reason: 'dismiss_to_standby', note: text('standbyNote', { name: '凝羽', place: '建康·玉鸡巷程宅' }) });
  assert.deepEqual(rt(save).partyStandby.records, [{ characterId: NING, afterEventId: JOIN, source: 'dismiss' }]);
  const view = V.partySwapView(save);
  assert.deepEqual(view.members, []);
  assert.deepEqual(view.standby, [{ id: NING, name: '凝羽', place: '建康·玉鸡巷程宅', here: false, recallLabel: text('recall', { name: '凝羽' }), replace: [] }]);
  // 不在待命地点：接回被拒，不写记录。
  assert.deepEqual(V.partySwapRecall(save, NING), { ok: false, reason: 'not_at_standby_location' });
  assert.equal(rt(save).partyStandby.records.length, 1);
});

test('接回：人到了待命地点才有按钮；未满直接入队', t => {
  enable(t);
  const save = saveAt(LINAN, JOIN);
  V.partySwapDismiss(save, NING);
  save.角色.位置.locationId = JIANGZHOU;
  assert.equal(V.partySwapView(save).standby[0].here, false);
  save.角色.位置.locationId = JIANKANG;
  assert.deepEqual(V.partySwapView(save).standby.map(p => [p.id, p.here, p.replace]), [[NING, true, []]]);
  assert.deepEqual(V.partySwapRecall(save, NING), { ok: true, reason: 'not_full_direct' });
  const view = V.partySwapView(save);
  assert.deepEqual(view.members.map(m => m.id), [NING]);
  assert.deepEqual(view.standby, []);
});

test('满员接回：按钮换成「换下谁」每人一项（不含剧情强制同行）；不选人被拒，选了那人回去待命', t => {
  enable(t, { standbyLocations: rules.standbyLocations.map(item => item.characterId === ZI ? { ...item, locationId: JIANKANG, label: '建康·测试' } : item) });
  L.setPlayerLedgerRulesForTest({ ...fullJoins, partyJoins: [...fullJoins.partyJoins, { eventId: LATER, characterId: 'liuchao.character.yun_cang_feng' }] });
  // 凝羽、小紫、萧遥逸入队后解散小紫，云苍峰补进来，队伍又满；人在建康（小紫的测试待命地点）。
  const save = saveAt(JIANKANG, JOIN, SHOAL, TRUST, RESCUE);
  assert.equal(V.partySwapDismiss(save, ZI).ok, true);
  rt(save).chronicle.push({ id: 'chronicle.prev.' + LATER, type: 'event', stageId: 'prev', sequence: 9 });
  const YUN = 'liuchao.character.yun_cang_feng';
  const person = V.partySwapView(save).standby.find(p => p.id === ZI);
  assert.equal(person.here, true);
  assert.deepEqual(person.replace, [NING, XIAO, YUN].map(id => {
    const name = { [NING]: '凝羽', [XIAO]: '萧遥逸', [YUN]: '云苍峰' }[id];
    return { id, name, label: text('swap', { name, new: '小紫' }) };
  }));
  const records = rt(save).partyStandby.records.length;
  assert.deepEqual(V.partySwapRecall(save, ZI), { ok: false, reason: 'need_replace' });
  assert.deepEqual(V.partySwapRecall(save, ZI, WU), { ok: false, reason: 'forced_member' });
  assert.equal(rt(save).partyStandby.records.length, records);
  assert.deepEqual(V.partySwapRecall(save, ZI, XIAO), { ok: true, reason: 'swap_on_site', note: text('standbyNote', { name: '萧遥逸', place: '江州·刺史府' }) });
  const view = V.partySwapView(save);
  assert.deepEqual(view.members.map(m => m.id).sort(), [NING, WU, YUN, ZI].sort());
  assert.deepEqual(view.standby.map(p => [p.id, p.here]), [[XIAO, false]]);
});

test('待命期间已死或养伤的人接不回来，待命一栏不列', t => {
  enable(t);
  for (const status of ['dead', 'longrest']) {
    const save = saveAt(JIANKANG, JOIN);
    assert.equal(V.partySwapDismiss(save, NING).ok, true);
    assert.deepEqual(V.partySwapView(save).standby.map(p => [p.id, p.here]), [[NING, true]]);
    rt(save).flags = { 'character.ning_yu.status': status };
    assert.deepEqual(V.partySwapView(save).standby, [], status);
    assert.deepEqual(V.partySwapRecall(save, NING), { ok: false, reason: 'dead_or_recovering' }, status);
  }
});

test('战斗中：显示锁定提示，解散、接回都拒——战斗状态由这一层从存档读出，调用处不用传', t => {
  enable(t);
  const save = inScene(saveAt(JIANKANG, JOIN));
  assert.equal(V.partySwapView(save).lockNote, NOTE);
  assert.deepEqual(V.partySwapDismiss(save, NING), { ok: false, reason: 'in_combat' });
  assert.equal(rt(save).partyStandby, undefined);
  X.writeExt(save, X.emptyExt());
  assert.equal(V.partySwapView(save).lockNote, undefined);
  assert.equal(V.partySwapDismiss(save, NING).ok, true);
  inScene(save);
  // 战斗中人在待命地点也没有接回按钮。
  assert.deepEqual(V.partySwapView(save).standby.map(p => p.here), [false]);
  assert.deepEqual(V.partySwapRecall(save, NING), { ok: false, reason: 'in_combat' });
  X.writeExt(save, X.emptyExt());
  assert.equal(V.partySwapRecall(save, NING).ok, true);
});

test('剧情锁定段：显示规则表提示语，解散被拒', t => {
  enable(t);
  const save = saveAt(LINAN, JOIN, EAGLE);
  assert.equal(V.partySwapView(save).lockNote, NOTE);
  assert.deepEqual(V.partySwapDismiss(save, NING), { ok: false, reason: 'story_locked' });
  assert.equal(rt(save).partyStandby, undefined);
});

test('老档超员：要先选人（mustChoose），候选是占名额的人，解散到不超员就放行；在战斗或剧情锁定段里只提示', t => {
  enable(t);
  L.setPlayerLedgerRulesForTest({ ...ledger, partyOpenings: [{ stageId: 'lcq.stage_01', characterIds: [NING, ZI, XIAO, WU] }] });
  const save = saveAt(LINAN);
  const over = { excess: 1, note: rules.texts.forceSwapNote, mustChoose: true, candidates: [NING, ZI, XIAO, WU] };
  assert.deepEqual(V.partySwapView(save).over, over);
  assert.equal(V.partySwapView(save).members.every(m => m.dismissLabel), true);
  // 战斗中：照报超员，但不强制选（出了战斗再选），同时显示锁定提示；点了也拒。
  inScene(save);
  assert.deepEqual(V.partySwapView(save).over, { ...over, mustChoose: false });
  assert.equal(V.partySwapView(save).lockNote, NOTE);
  assert.deepEqual(V.partySwapDismiss(save, ZI), { ok: false, reason: 'in_combat' });
  X.writeExt(save, X.emptyExt());
  // 剧情锁定段里同样只提示。
  S.setPartySwapRulesForTest({ ...rules, enabled: true, storyLocks: [{ id: 'lock.a', startEventId: JOIN, endEventIds: [TRUST] }] });
  const locked = saveAt(LINAN);
  rt(locked).chronicle = [{ id: 'chronicle.lcq.stage_01.' + JOIN, type: 'event', stageId: 'lcq.stage_01', sequence: 0 }];
  assert.deepEqual([V.partySwapView(locked).over.mustChoose, V.partySwapView(locked).lockNote], [false, NOTE]);
  S.setPartySwapRulesForTest({ ...rules, enabled: true });
  assert.equal(V.partySwapDismiss(save, ZI).ok, true);
  assert.equal(V.partySwapView(save).over, undefined);
  assert.deepEqual(V.partySwapView(save).standby.map(p => p.id), [ZI]);
});

test('超员但没有一个候选人可解散（都没有待命地点）：不强制选人，只在面板上提示；有一个可选就照常强制', t => {
  const HOMELESS = [NING, ZI, XIAO, WU];
  const without = ids => ({ ...rules, enabled: true, standbyLocations: rules.standbyLocations.filter(item => !ids.includes(item.characterId)) });
  t.after(() => { S.setPartySwapRulesForTest(); L.setPlayerLedgerRulesForTest(); });
  // 开局就在队、不走入队拍的人，配置校验不要求有待命地点（只查入队拍名单）：正式校验下也造得出这种档。
  L.setPlayerLedgerRulesForTest({ ...ledger, partyLeaves: [], partyJoins: [], partyOpenings: [{ stageId: 'lcq.stage_01', characterIds: HOMELESS }] });
  const save = saveAt(LINAN);
  S.setPartySwapRulesForTest(without(HOMELESS));
  assert.equal(S.partySwapEnabled(), true);
  const view = V.partySwapView(save);
  assert.deepEqual(view.over, { excess: 1, note: rules.texts.forceSwapEmptyNote, mustChoose: false, candidates: HOMELESS });
  assert.equal(view.members.some(m => m.dismissLabel), false);
  // 只剩一人有待命地点：照常强制，弹层里有他这一个按钮；选了以后不超员。
  S.setPartySwapRulesForTest(without([NING, ZI, XIAO]));
  assert.equal(V.partySwapView(save).over.mustChoose, true);
  assert.deepEqual(V.partySwapView(save).members.filter(m => m.dismissLabel).map(m => m.id), [WU]);
  assert.equal(V.partySwapDismiss(save, WU).ok, true);
  assert.equal(V.partySwapView(save).over, undefined);
});

test('界面文件不直接调判定层的解散、接回、判定函数，一律经 partySwapView.ts（战斗状态在那里统一传）', async () => {
  const roots = ['../src/components/', '../src/views/', '../src/composables/'];
  const hits = [];
  async function scan(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dir);
      if (entry.isDirectory()) await scan(url);
      else if (/\.(vue|ts)$/.test(entry.name)) {
        const source = await readFile(url, 'utf8');
        if (/\b(dismissToStandby|recallFromStandby|recallOptions|swapAllowed|overCapacity)\b/.test(source)) hits.push(entry.name);
      }
    }
  }
  for (const root of roots) await scan(new URL(root, import.meta.url));
  assert.deepEqual(hits, []);
  const panel = await readFile(new URL('../src/components/dashboard/components/PartySwapPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /if \(!partySwapEnabled\(\)\) return undefined;/);
  const view = await readFile(new URL('../src/modules/scenarioMods/partySwapView.ts', import.meta.url), 'utf8');
  // 三处调判定层的地方都带 inCombat。
  assert.equal(view.match(/inCombat: partyInCombat\(save\)/g).length, 2);
  assert.match(view, /recallOptions\(runtime, \{ locationId: [^}]+, inCombat \}\)/);
  assert.match(view, /overCapacity\(runtime, \{ inCombat \}\)/);
});
