// 人物关系与好感跨关方案第 3 步：拍后果 affinityGrant（国家线关键大事按清单加好感）。
// 这里只验证机制，用真实运行时走清羽记第一关末拍 lcq.event.s01_05（王哲），清单只在内存里临时挂——
// 哪些拍、给谁、给哪一档用户还没定，内置关的数据一条都没加（最后一条测试钉着）。
// PR-B 起，没进清单的事件在数据上逐条标了 sharedExperience: suppress，一刀切共历不再自动发（规则库 R-063）。
// 冻结文件 runtime.ts 不改：结算入口是它现成的 settleBeatConsequences 调用；一刀切共历加分靠「登记成已结算」让开。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const I = await loadTs('../src/modules/scenarioMods/strictInitializer.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const BC = await loadTs('../src/modules/scenarioMods/beatConsequences.ts');
const FA = await loadTs('../src/modules/scenarioMods/freeAction/state.ts');
const { GAME_NUMBERS } = await loadTs('../src/modules/sceneModule/numbers.ts');
const { getNarrativeTurn } = await loadTs('../src/utils/actionGate.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const STAGE = 'lcq.stage_01', BEAT = 'lcq.event.s01_05', WZ = 'lcq.character.wang_zhe';
const GRANT = { kind: 'affinityGrant', characterId: WZ, grade: 'critical' };
const KEY = `${BEAT}#0:affinityGrant`;
const CRITICAL = GAME_NUMBERS.affinity.eventGrant.critical, NORMAL = GAME_NUMBERS.affinity.eventGrant.normal;
const clone = value => structuredClone(value);
const wz = save => Object.values(save.社交.关系).find(npc => npc?.角色ID === WZ);
const fav = save => wz(save).好感度;
const beatOf = save => rt(save).events.find(event => event.id === BEAT);
const receipts = save => rt(save).beatConsequenceReceipts || {};
/** 在存档里的这一拍上临时挂清单（只改内存里的存档，不动关卡文件）。 */
const withGrants = (save, consequences, extra = {}) => { const s = clone(save); Object.assign(beatOf(s), { consequences }, extra); return s; };

function completionAction(save) {
  const focus = R.getScenarioFocusEvent(rt(save));
  return R.getCurrentStoryEventActions(save).find(a => focus?.playerCompletionContract?.actions.some(c => c.id === a.actionId));
}

const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === STAGE));
  // 走到末拍、并且已经到场（先有一步赶路），完成动作可点。
  const ready = s => R.getScenarioFocusEvent(rt(s))?.id === BEAT && Boolean(completionAction(s));
  for (let n = 0; n < 40 && !ready(save); n++) save = step(save, mods, n).save;
  assert.ok(ready(save), '应走到第一关末拍的完成动作前');
  return { mods, before: save };
});
const START = fav(W.before);

/** 玩家点这一拍的完成动作（只记动作，不推进）。 */
function act(save) {
  assert.ok(R.recordStoryEventStructuredAction(save, completionAction(save)).attempted);
  return save;
}
/** 点完再推进一轮；返回推进结果（含玩家可见的好感变化流）。 */
const finish = start => withFixedHost(async () => { const save = act(clone(start)); const out = R.advanceScenarioRuntime(save); return { save: out.saveData, grants: out.affinityGrants || [] }; });
const advance = save => withFixedHost(async () => R.advanceScenarioRuntime(clone(save)));
const toNextStage = save => withFixedHost(async () => {
  let s = clone(save);
  for (let n = 0; n < 6 && !rt(s).nextStageReadyId; n++) s = R.advanceScenarioRuntime(s).saveData;
  const result = I.transitionToNextScenarioStage(s, W.mods);
  assert.ok(result.ok, result.reason);
  return result.saveData;
});

test('没挂清单的拍（数据上标了 sharedExperience: suppress）：完成当轮、之后再推进都不加；拿掉标记，一刀切共历照旧给一档（机制和数值没动）', async () => {
  assert.equal(beatOf(W.before).sharedExperience, 'suppress', '内置关的这一拍已标 suppress');
  const walk = async start => {
    const done = await finish(start);
    assert.ok(rt(done.save).completedEventIds.includes(BEAT) || rt(done.save).eventActionStates?.[BEAT]);
    assert.equal(fav(done.save), START, '完成当轮没有加');
    assert.deepEqual(done.grants.filter(g => g.characterId === WZ), []);
    let save = done.save; const total = [];
    for (let n = 0; n < 3; n++) { const out = await advance(save); save = out.saveData; total.push(...(out.affinityGrants || [])); }
    return { save, total };
  };
  const marked = await walk(W.before);
  assert.equal(fav(marked.save), START, '标了 suppress：多推进几轮也不加');
  assert.deepEqual(marked.total.filter(g => g.characterId === WZ), []);
  const bare = clone(W.before); delete beatOf(bare).sharedExperience;
  const unmarked = await walk(bare);
  assert.equal(fav(unmarked.save), START + CRITICAL, '没标的拍：一刀切共历仍给关键拍那一档');
  assert.equal(unmarked.total.filter(g => g.characterId === WZ && g.eventId === BEAT).length, 1);
});

test('挂了清单：这一拍完成的当下就结算，档位值取数值表，变化进玩家可见的好感流，回执记下', async () => {
  const done = await finish(withGrants(W.before, [GRANT]));
  assert.equal(fav(done.save), START + CRITICAL);
  assert.deepEqual(done.grants.filter(g => g.characterId === WZ), [{ characterId: WZ, name: '王哲', from: START, to: START + CRITICAL, eventId: BEAT, eventName: beatOf(W.before).name }]);
  assert.equal(receipts(done.save)[KEY].status, 'applied');
  assert.equal(receipts(done.save)[KEY].source, 'action');
  assert.equal(rt(done.save).pendingLineAffinityGrants, undefined, '待展示的变化已被这一轮取走');
  // 另一档。
  const normal = await finish(withGrants(W.before, [{ ...GRANT, grade: 'normal' }]));
  assert.equal(fav(normal.save), START + NORMAL);
});

test('不与一刀切共历叠加：之后再怎么推进都不再给这一拍加；没在清单里的关联人物这一拍不给', async () => {
  const done = await finish(withGrants(W.before, [GRANT]));
  assert.ok(rt(done.save).affinityGrantedEventIds.includes(BEAT), '这一拍已登记成共历好感已结算');
  let save = done.save;
  const later = [];
  for (let n = 0; n < 4; n++) { const out = await advance(save); save = out.saveData; later.push(...(out.affinityGrants || [])); }
  assert.equal(fav(save), START + CRITICAL, '没有再叠一刀切的那一档');
  assert.deepEqual(later.filter(g => g.eventId === BEAT), []);
  // 清单给的是别人（这里借月霜当「别人」）：王哲这一拍就不给了——以清单为准。
  const YUE = 'lcq.character.yue_shuang';
  const other = await finish(withGrants(W.before, [{ ...GRANT, characterId: YUE, requirePresent: false }]));
  let s = other.save;
  for (let n = 0; n < 4; n++) s = (await advance(s)).saveData;
  assert.equal(fav(s), START, '王哲不在清单里，这一拍不加');
  // 没写 sharedExperience: suppress 也一样让开；写了更不会叠。
  const suppressed = await finish(withGrants(W.before, [GRANT], { sharedExperience: 'suppress' }));
  let t = suppressed.save;
  for (let n = 0; n < 4; n++) t = (await advance(t)).saveData;
  assert.equal(fav(t), START + CRITICAL);
});

test('末拍不漏发：完成后直接切关，好感和回执都带到下一关；到了下一关不重发', async () => {
  const done = await finish(withGrants(W.before, [GRANT]));
  const next = await toNextStage(done.save);
  assert.notEqual(rt(next).modId, STAGE);
  assert.equal(fav(next), START + CRITICAL);
  assert.deepEqual(receipts(next)[KEY], receipts(done.save)[KEY]);
  let save = next;
  for (let n = 0; n < 3; n++) save = (await advance(save)).saveData;
  assert.equal(fav(save), START + CRITICAL);
  // 对照：没挂清单时直接切关，这一拍的共历加分就丢了（末拍漏发）。
  const plain = await toNextStage((await finish(W.before)).save);
  assert.equal(fav(plain), START);
});

test('同一拍只结算一次：重复结算、读档都不再加；读档补结算（旧档）不补发', async () => {
  const done = await finish(withGrants(W.before, [GRANT]));
  const again = clone(done.save);
  assert.equal(BC.settleBeatConsequences(again, rt(again), beatOf(again), 'any', 'success', () => true), 0);
  assert.equal(fav(again), START + CRITICAL);
  const loaded = clone(done.save);
  LR.applyLoadRepairs(loaded);
  assert.equal(fav(loaded), START + CRITICAL);
  // 没有回执的旧档按「读档补」来结算：不补发，只记一条跳过的回执，之后也不再发。
  const old = withGrants((await finish(W.before)).save, [GRANT]);
  assert.equal(BC.settleBeatConsequences(old, rt(old), beatOf(old), undefined, 'success', () => true, { source: 'load' }), 0);
  assert.equal(fav(old), START);
  assert.deepEqual({ status: receipts(old)[KEY].status, reason: receipts(old)[KEY].reason, source: receipts(old)[KEY].source }, { status: 'skipped', reason: 'no_backfill_on_load', source: 'load' });
  assert.equal(BC.settleBeatConsequences(old, rt(old), beatOf(old), 'any', 'success', () => true), 0);
  assert.equal(fav(old), START);
});

test('各种不写的情况都记回执、不回头补：权威不在场、已到上限、同一拍已动过此人、没有关系记录、条件不成立', () => {
  const base = () => { const s = clone(W.before); beatOf(s).consequences = [GRANT]; return s; };
  const settle = (save, consequences = [GRANT], event = beatOf(save)) => BC.settleBeatConsequences(save, rt(save), { ...event, consequences }, 'act', 'success', () => true);
  const reason = save => receipts(save)[KEY]?.reason;
  // 同一拍已被自由行动动过好感。
  const taken = base();
  FA.writableFreeActionState(taken).affinityTurn[WZ] = getNarrativeTurn(taken);
  assert.equal(settle(taken), 0);
  assert.equal(reason(taken), 'beat_taken');
  assert.equal(fav(taken), START);
  // 同一拍已有待展示的人物线好感变化。
  const pending = base();
  rt(pending).pendingLineAffinityGrants = [{ characterId: WZ }];
  assert.equal(settle(pending), 0);
  assert.equal(reason(pending), 'beat_taken');
  // 已到这个人自己的上限（没有上限的人是 100）。
  const full = base();
  wz(full).好感度 = 100;
  assert.equal(settle(full), 0);
  assert.equal(reason(full), 'at_ceiling');
  // 差一点到顶：只加到顶。
  const near = base();
  wz(near).好感度 = 97;
  assert.equal(settle(near), 1);
  assert.equal(fav(near), 100);
  // 好感 75、没有任何名分：照样越过 80——没有「未确立名分前最多 79」这种上限。
  const high = base();
  wz(high).好感度 = 75;
  assert.equal(settle(high), 1);
  assert.equal(fav(high), 75 + CRITICAL);
  // 没有关系记录：不凭空建档。
  const stranger = base();
  assert.equal(settle(stranger, [{ ...GRANT, characterId: 'test.nobody' }]), 0);
  assert.equal(receipts(stranger)[KEY].reason, 'no_relationship_record');
  // when 不成立。
  const unmet = base();
  assert.equal(BC.settleBeatConsequences(unmet, rt(unmet), { ...beatOf(unmet), consequences: [{ ...GRANT, when: [{ path: 'flags.x', operator: 'eq', value: true }] }] }, 'act', 'success', () => false), 0);
  assert.equal(reason(unmet), 'when_not_met');
  // 只在指定动作、指定结果下给：不匹配时不结算、也不留回执（换个动作完成还能给）。
  const filtered = base();
  assert.equal(settle(filtered, [{ ...GRANT, actionId: 'other_action' }]), 0);
  assert.equal(receipts(filtered)[KEY], undefined);
  assert.equal(settle(filtered, [{ ...GRANT, actionId: 'act' }]), 1);
  // 旧档还没有「共历好感已结算」数组：这里不替它建（建了会让那边把历史事件当成待补发）。
  const legacy = base();
  delete rt(legacy).affinityGrantedEventIds;
  settle(legacy);
  assert.equal(rt(legacy).affinityGrantedEventIds, undefined);
});

test('权威不在场的人不加；requirePresent: false 时照加', async () => {
  const P = await loadTs('../src/modules/scenarioMods/presence.ts');
  // 真实的权威暂留规则（cast-gates）：南荒第五关，凝羽选了留下、还没归队，s05_11 之后她不在场。
  const NING = 'liuchao.character.ning_yu';
  const make = () => ({
    元数据: { 时间: { 年: 220, 月: 1, 日: 8 } },
    社交: { 关系: { [NING]: { 角色ID: NING, 名字: '凝羽', 好感度: 30, 与玩家关系: '同行护卫' } } },
    世界: { 状态: { 剧本模组: { modId: 'lcq.stage_05', worldTurn: 9, flags: { 'branch.ningyu.enter_dong': 'stay' }, events: [], activeEventIds: [], completedEventIds: ['lcq.event.s05_11'], affinityGrantedEventIds: [], canon: { characters: [{ id: NING, name: '凝羽' }] } } } },
  });
  const event = { id: 'test.event', name: '占位', consequences: [{ kind: 'affinityGrant', characterId: NING, grade: 'critical' }] };
  const absent = make();
  assert.ok(P.authoritativeAbsentCharacterIds(rt(absent)).includes(NING), '夹具：凝羽此刻权威不在场');
  assert.equal(BC.settleBeatConsequences(absent, rt(absent), event, 'act', 'success', () => true), 0);
  assert.equal(absent.社交.关系[NING].好感度, 30);
  assert.equal(rt(absent).beatConsequenceReceipts['test.event#0:affinityGrant'].reason, 'absent');
  assert.ok(rt(absent).affinityGrantedEventIds.includes('test.event'), '这一拍照样登记，一刀切共历不另发');
  const loose = make();
  assert.equal(BC.settleBeatConsequences(loose, rt(loose), { ...event, consequences: [{ ...event.consequences[0], requirePresent: false }] }, 'act', 'success', () => true), 1);
  assert.equal(loose.社交.关系[NING].好感度, 30 + CRITICAL);
  // 归队之后（不再权威缺席）照常给。
  const back = make();
  rt(back).flags['branch.ningyu.y5_rejoined'] = true;
  assert.ok(!P.authoritativeAbsentCharacterIds(rt(back)).includes(NING));
  assert.equal(BC.settleBeatConsequences(back, rt(back), event, 'act', 'success', () => true), 1);
});

test('内容检查：不存在的人物、数值表里没有的档位、写错的字段、挂在没有完成合同的拍上，都报错', () => {
  const known = { characterIds: new Set([WZ]) };
  assert.equal(BC.checkBeatConsequence(GRANT, known), undefined);
  assert.equal(BC.checkBeatConsequence({ ...GRANT, grade: 'normal' }, known), undefined);
  assert.match(BC.checkBeatConsequence({ ...GRANT, characterId: 'test.nobody' }, known), /unknown character/);
  for (const grade of ['major', 'milestone', '', 8, undefined, 'constructor', '__proto__', 'toString']) {
    assert.match(String(BC.checkBeatConsequence({ ...GRANT, grade }, known)), /unknown affinity grade/, String(grade));
  }
  assert.match(BC.checkBeatConsequence({ ...GRANT, requirePresent: 'no' }, known), /requirePresent/);
  assert.match(BC.checkBeatConsequence({ ...GRANT, outcome: 'maybe' }, known), /outcome/);
  // 档位名就是数值表 affinity.eventGrant 的键：现在只有共历加分沿用的两档，这里没有新造数值。
  assert.deepEqual(Object.keys(GAME_NUMBERS.affinity.eventGrant).sort(), ['critical', 'normal']);
  // 走完整的关卡检查器：正常挂法不报错；挂在没有完成合同的拍上报错。
  const mod = W.mods.find(m => m.manifest.id === STAGE);
  const issues = mutate => { const m = clone(mod); mutate(m.scenario.events.find(e => e.id === BEAT)); return validateScenarioMod(m).issues.filter(i => i.path.includes('.consequences')).map(i => i.message); };
  assert.deepEqual(issues(event => { event.consequences = [GRANT]; }), []);
  const bare = issues(event => { event.consequences = [GRANT]; delete event.playerCompletionContract; });
  assert.ok(bare.some(message => /only settles when the beat is completed through playerCompletionContract/.test(message)), JSON.stringify(bare));
});

test('内置关和内容包里一条 affinityGrant 都没挂；没进作者奖励清单、还会自动发共历加分的事件都标了 sharedExperience: suppress（PR-B），只剩人物线的拍', () => {
  const dir = new URL('../src/modules/scenarioMods/builtins/data/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.json'))) {
    const events = JSON.parse(readFileSync(new URL(file, dir), 'utf8')).scenario?.events || [];
    for (const event of events) assert.ok(!(event.consequences || []).some(c => c.kind === 'affinityGrant'), `${file} ${event.id}`);
  }
  // 按游戏实际装载的关卡（内置关＋内容包整拍替换）核对：有关联人物、没标 suppress 的事件。
  const open = [];
  for (const mod of W.mods) for (const event of mod.scenario.events) {
    assert.ok(!(event.consequences || []).some(c => c.kind === 'affinityGrant'), `${mod.manifest.id} ${event.id}`);
    // 人物线的拍不用标：好感只由线自己的回执写，完成时已登记成「共历已发」（questLineEffects）。
    if (event.sharedExperience !== 'suppress' && (event.relatedCharacterIds || []).length && !event.questLineBeatId) open.push(`${mod.manifest.id}:${event.id}`);
  }
  // 原先留着没标的七拍（标【合规项·待用户裁定】）：复核第 1 轮 B8 起也标了——只加这一个结算标记，文案、合同一个字不动（下一条测试钉着）。
  assert.deepEqual(open, []);
  // 数值表没有调成 0：机制还在，作者清单挂上去照发。
  assert.ok(GAME_NUMBERS.affinity.eventGrant.normal > 0 && GAME_NUMBERS.affinity.eventGrant.critical > 0);
});

// PR-B 复核第 1 轮 B8：标【合规项·待用户裁定】的七拍。旧测试只要求它们的文案、合同一个字不动，不等于批准它们继续一刀切发共历加分。
const SEVEN = {
  'lcq.stage_02': ['lcq.event.charge_sudaji_fee'],
  'lyl.han_palace_endgame': ['lyl.event.lvji_defiles_consort'],
  'lyl.luoyang_coup': ['lyl.event.s06_01b', 'lyl.event.s06_05'],
  'lyl.taiquan_afterfall': ['lyl.event.xingyin_beast_traps', 'lyl.event.pan_yu_tentacle_clash', 'lyl.event.xiaozi_binds_yu_sisters'],
};

test('B8 七拍只加了结算标记：与 PR-B 基线逐字段比，除 sharedExperience 外完全相同（文案、合同、关联人物都没动）；补丁表只多一条只写这个字段的 op', async () => {
  const { execSync } = await import('node:child_process');
  const BASE = '1ebfea05';
  for (const [stage, ids] of Object.entries(SEVEN)) {
    const file = `src/modules/scenarioMods/builtins/data/${stage}.json`;
    const before = JSON.parse(execSync(`git show ${BASE}:${file}`, { maxBuffer: 1e8 }).toString()).scenario.events;
    const now = JSON.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8')).scenario.events;
    const overlay = JSON.parse(readFileSync(new URL(`../mod-kit/canon-authority-overlays/${stage}.json`, import.meta.url), 'utf8'));
    for (const id of ids) {
      const old = before.find(e => e.id === id), cur = clone(now.find(e => e.id === id));
      assert.equal(old.sharedExperience, undefined, `${id} 基线没有标记`);
      assert.equal(cur.sharedExperience, 'suppress', id);
      assert.equal(Object.keys(cur).at(-1), 'sharedExperience', `${id} 标记加在末尾，原有键的顺序不变`);
      delete cur.sharedExperience;
      assert.equal(JSON.stringify(cur), JSON.stringify(old), `${id} 其余内容逐字相同`);
      const ops = overlay.ops.filter(op => op.path === `scenario.events[id=${id}]` && op.op === 'insertKeys');
      assert.deepEqual(ops.map(op => op.entries), [{ sharedExperience: 'suppress' }], `${id} 补丁表`);
    }
  }
});

test('B8 七拍实际发奖路径：完成后走运行时的共历结算，关联人物一分不加、事件照样登记成已结算；拿掉标记就是原来的一人一档（对照）', async () => {
  // 拿第二关的真实存档当载体，把七拍的事件原样（关卡数据里的对象）放进运行时，补上关联人物的档案，标成已完成，交给冻结 runtime 的共历结算。
  const hero = 'liuchao.character.cheng_zongyang';
  const run = (stage, id, strip) => withFixedHost(async () => {
    const mod = W.mods.find(m => m.manifest.id === stage), event = clone(mod.scenario.events.find(e => e.id === id));
    let save = R.advanceScenarioRuntime(formalNewSave(W.mods.find(m => m.manifest.id === 'lcq.stage_02'))).saveData;
    const r = rt(save);
    if (strip) delete event.sharedExperience;
    r.events = [...r.events.filter(e => e.id !== id), event];
    const people = (event.relatedCharacterIds || []).filter(cid => cid !== hero);
    for (const cid of people) {
      const name = mod.canon.characters.find(c => c.id === cid)?.name;
      assert.ok(name, `${id} 关联人物 ${cid} 在本关正典里`);
      if (!r.canon.characters.some(c => c.id === cid)) r.canon.characters.push({ id: cid, name });
      for (const [key, npc] of Object.entries(save.社交.关系)) if (npc?.角色ID === cid || key === name) delete save.社交.关系[key];
      save.社交.关系[name] = { 角色ID: cid, 名字: name, 好感度: 0, 与玩家关系: '相识' };
    }
    r.affinityGrantedEventIds = [...(r.completedEventIds || [])];
    r.completedEventIds = [...(r.completedEventIds || []), id];
    const out = R.advanceScenarioRuntime(save);
    return { people, grants: (out.affinityGrants || []).filter(g => g.eventId === id), registered: rt(out.saveData).affinityGrantedEventIds.includes(id) };
  });
  for (const [stage, ids] of Object.entries(SEVEN)) for (const id of ids) {
    const marked = await run(stage, id, false);
    assert.ok(marked.people.length > 0, `${id} 有关联人物`);
    assert.deepEqual(marked.grants, [], `${id} 标了 suppress：不发共历加分`);
    assert.equal(marked.registered, true, `${id} 仍登记成已结算，不会留到以后补发`);
    const bare = await run(stage, id, true);
    assert.ok(bare.grants.length > 0 && bare.grants.every(g => g.to - g.from === CRITICAL || g.to - g.from === NORMAL), `${id} 对照：没有标记时按人发 ${JSON.stringify(bare.grants.map(g => [g.name, g.to - g.from]))}`);
  }
});

// ───────────── Codex 第 2 轮必改 2：旧档里烘焙的内置事件没有 suppress 标记，同一行动结过分之后第二次推进又发一笔共历 ─────────────
const AJ = await loadTs('../src/modules/scenarioMods/affinityJudge.ts');
const SB = await loadTs('../src/modules/scenarioMods/sharedExperienceBackfill.ts');
const { validateModelCommandPipeline } = await loadTs('../src/utils/modelCommandPipeline.ts');
const { npcRecordPath } = await loadTs('../src/modules/scenarioMods/ledger/affinityIdentity.ts');
const { buildSuppressTable } = await import('../scripts/gen-shared-experience-suppress.mjs');
const SUPPRESS_TABLE = JSON.parse(readFileSync(new URL('../src/modules/scenarioMods/sharedExperienceSuppress.json', import.meta.url), 'utf8'));
/** 旧档：这一拍是标记加上之前烘焙进存档的（基线里 s01_05 没有这个字段，其余相同——B8 之外的拍同样只加了标记）。 */
const legacySave = () => { const save = clone(W.before); delete beatOf(save).sharedExperience; return save; };
const hush = async fn => { const saved = {}; for (const k of ['log', 'info', 'warn', 'debug']) { saved[k] = console[k]; console[k] = () => {}; } try { return await fn(); } finally { Object.assign(console, saved); } };
/**
 * 一次完整行动，按生产调用顺序：界面记行动并生效 → 记完成动作 → 叙事入史 → 真实校验链（放行的 +3 按值执行）→ 连续两次真实推进（中间不再入史）。
 * 返回三个时点的好感：校验及执行后、第一次推进后、第二次推进后。
 */
const playTwice = (start, channel) => withFixedHost(() => hush(async () => {
  let save = clone(start);
  const text = '我向王哲抱拳，谢过他一路照应';
  AJ.noteJudgeBeat(save, channel === 'judge' ? { status: 'ok', impacts: [{ id: WZ, tier: 2, ev: '谢过他一路照应' }], discards: [] } : undefined, text);
  AJ.armJudgeBeat(save);
  act(save);
  save.系统.历史.叙事.push({ role: 'assistant', content: '…' });
  const piped = await validateModelCommandPipeline(channel === 'judge' ? [] : [{ action: 'add', key: npcRecordPath(WZ, '好感度'), value: 3 }], save);
  for (const cmd of piped.validCommands) if (cmd.action === 'add' && /好感度$/.test(cmd.key)) wz(save).好感度 += cmd.value;
  const seen = [fav(save)];
  for (let n = 0; n < 2; n++) { save = R.advanceScenarioRuntime(save).saveData; seen.push(fav(save)); }
  return seen;
}));

test('R2-2 连续推进两次的运行时回归：旧档事件经读档修补补上 suppress 后，同一行动的模型 +3 或裁判 +2 档之后不再晚到一笔共历；不修补的旧档（对照）第二次推进多出一档', async () => {
  const add = START + 3, judge = START + 5;
  // 对照：没经读档修补的旧事件——第二次推进才发的共历叠在同一行动上（Codex 复现的 58→66、60→68）
  assert.deepEqual(await playTwice(legacySave(), 'add'), [add, add, add + CRITICAL]);
  assert.deepEqual(await playTwice(legacySave(), 'judge'), [judge, judge, judge + CRITICAL]);
  // 读档修补（applyLoadRepairs）之后：三个时点一致
  const repaired = await withFixedHost(() => hush(async () => { const save = legacySave(); LR.applyLoadRepairs(save); return save; }));
  assert.equal(beatOf(repaired).sharedExperience, 'suppress');
  assert.deepEqual(await playTwice(repaired, 'add'), [add, add, add]);
  assert.deepEqual(await playTwice(repaired, 'judge'), [judge, judge, judge]);
  // 现行数据（本来就带标记）同样
  assert.deepEqual(await playTwice(W.before, 'add'), [add, add, add]);
  assert.deepEqual(await playTwice(W.before, 'judge'), [judge, judge, judge]);
  // 另挂显式关键拍奖励：修补不动拍后果，作者奖励照发一次，模型 add 与裁判档位让位，之后两次推进都不再加
  const granted = withGrants(repaired, [GRANT]);
  assert.deepEqual(await playTwice(granted, 'add'), [START + CRITICAL, START + CRITICAL, START + CRITICAL]);
  assert.deepEqual(await playTwice(granted, 'judge'), [START + CRITICAL, START + CRITICAL, START + CRITICAL]);
});

test('R2-2 补标记只补字段、幂等：覆盖未完成与已完成未发的事件；已发回执与分值、显式写了值的事件、人物线挂进来的拍、自定义剧本都不动', async () => {
  // 未完成的事件
  const open = legacySave(), snapshot = JSON.stringify({ ...beatOf(open), sharedExperience: 'suppress' });
  const total = rt(open).events.filter(event => event.sharedExperience === undefined && SUPPRESS_TABLE[STAGE].includes(event.id)).length;
  assert.equal(total, 1, '前提：只有这一拍缺标记');
  assert.equal(SB.backfillSharedExperienceSuppress(open), 1);
  assert.equal(JSON.stringify(beatOf(open)), snapshot, '只多了这一个字段：合同、文案、关联人物、拍后果原样');
  assert.equal(SB.backfillSharedExperienceSuppress(open), 0, '幂等');
  // 已完成、共历还没发的事件：补上之后推进只登记、不加分
  const done = await withFixedHost(async () => act(legacySave()));
  const completedPending = await withFixedHost(() => hush(async () => {
    let save = R.advanceScenarioRuntime(clone(done)).saveData; // 第一次推进：事件进已完成，共历还没发
    assert.ok(rt(save).completedEventIds.includes(BEAT) && !(rt(save).affinityGrantedEventIds || []).includes(BEAT), '前提：已完成未发');
    assert.equal(SB.backfillSharedExperienceSuppress(save), 1);
    for (let n = 0; n < 3; n++) save = R.advanceScenarioRuntime(save).saveData;
    return save;
  }));
  assert.equal(fav(completedPending), START, '补上之后不再发');
  assert.ok(rt(completedPending).affinityGrantedEventIds.includes(BEAT), '事件照样登记成已结算');
  // 已发过的：回执和历史分值保留
  const paid = await withFixedHost(() => hush(async () => { let save = clone(done); for (let n = 0; n < 3; n++) save = R.advanceScenarioRuntime(save).saveData; return save; }));
  assert.equal(fav(paid), START + CRITICAL, '前提：旧档当年已经发过这一档');
  const grantedIds = JSON.stringify(rt(paid).affinityGrantedEventIds);
  SB.backfillSharedExperienceSuppress(paid);
  assert.deepEqual([fav(paid), JSON.stringify(rt(paid).affinityGrantedEventIds)], [START + CRITICAL, grantedIds]);
  // 显式写了值的不盖
  const explicit = legacySave(); beatOf(explicit).sharedExperience = 'default';
  assert.equal(SB.backfillSharedExperienceSuppress(explicit), 0);
  assert.equal(beatOf(explicit).sharedExperience, 'default');
  // 不在对照表里的事件（人物线挂进来的拍、自定义事件）不碰
  const foreign = legacySave();
  rt(foreign).events.push({ id: 'line.custom.beat', name: '人物线拍', relatedCharacterIds: [WZ], questLineBeatId: 'x' }, { id: 'my.custom.event', name: '自定义', relatedCharacterIds: [WZ] });
  assert.equal(SB.backfillSharedExperienceSuppress(foreign), 1);
  assert.deepEqual(rt(foreign).events.slice(-2).map(event => event.sharedExperience), [undefined, undefined]);
  // 自定义剧本（关卡 ID 不在表里）整个不碰，哪怕事件 ID 撞上
  const custom = legacySave(); rt(custom).modId = 'user.custom_mod';
  assert.equal(SB.backfillSharedExperienceSuppress(custom), 0);
  assert.equal(beatOf(custom).sharedExperience, undefined);
  // 没有剧本运行时的存档
  assert.equal(SB.backfillSharedExperienceSuppress({}), 0);
});

test('R2-2 对照表与现行关卡数据一致（内置关＋内容包的关＋已挂载覆盖），两个载入入口都接了', () => {
  assert.deepEqual(SUPPRESS_TABLE, buildSuppressTable(), '不一致时运行 node scripts/gen-shared-experience-suppress.mjs');
  // 与游戏实际装载的关卡逐拍相符
  for (const mod of W.mods) {
    const want = mod.scenario.events.filter(event => event.sharedExperience === 'suppress').map(event => event.id).sort();
    assert.deepEqual(SUPPRESS_TABLE[mod.manifest.id] || [], want, mod.manifest.id);
  }
  const repairs = readFileSync(new URL('../src/modules/scenarioMods/loadRepairs.ts', import.meta.url), 'utf8');
  const store = readFileSync(new URL('../src/stores/gameStateStore.ts', import.meta.url), 'utf8');
  assert.match(repairs, /backfillSharedExperienceSuppress\(save\)/);
  assert.ok(store.indexOf('backfillSharedExperienceSuppress(saveData)') > store.indexOf('loadFromSaveData(saveData: SaveData)'), '共用载入入口（含「上次对话」回滚）');
});
