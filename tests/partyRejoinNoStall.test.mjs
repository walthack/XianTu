// 入队拍选「不带」之后主线不能卡死（总策划 2026-12-16 认可 #270 后的第二轮）。
// 覆盖范围：遍历 partyJoins，按角色分组（不手列）。每人各走一遍整链，遇到他的每个入队拍都选「不带」；另走一遍「所有人都不带」。
// 起点是正式新档，推进循环沿用 mainlineWalker.step（真实合同动作、推进、切关），一直走到大祭终关 rail 走完，逐关核对 rail 全结算、
// 完成的 rail 拍与不拒绝时一致，并核对此后每个牵涉他的拍都有可执行动作、正文已换成缺席文本。
// 唯一手工构造：入队拍轮到时补一个 departed 状态，让「离过队才出选择」的前提成立；选完就清掉自己补的 departed（剧情写的 dead 不动），只靠选择回执往下走。
// 有 unlessDoneEventIds 的入队规则在默认主链上不生效，改从该拍所在关的新档出发（规则表里目前没有这种）。
// 不覆盖：模型写出来的正文；跨国地图自由行程的任意顺序；场面战斗内部（救萧拍的战斗另由 partyRejoinChoice 测）。
import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './loadTs.mjs';
import { expectedMainline, formalNewSave, loadMainlineMods, rt, step, unsettledRailBeats, withFixedHost } from './mainlineWalker.mjs';

// 新换人规则总开关已打开（用户 2026-12-19 定）：入队拍不再问「带上／不带」。本文件测的是总开关关闭时的旧流程（回退用），这里固定为关闭。
const SWAP_RULES = await loadTs('../src/modules/scenarioMods/partySwapRules.ts');
SWAP_RULES.setPartySwapRulesForTest({ ...SWAP_RULES.partySwapRules(), enabled: false });
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const L = await loadTs('../src/modules/scenarioMods/playerLedgerRules.ts');
const P = await loadTs('../src/modules/scenarioMods/partyLedger.ts');
const A = await loadTs('../src/modules/scenarioMods/partyAbsenceRules.ts');
const I = await loadTs('../src/modules/scenarioMods/identityLedger.ts');
const F = await loadTs('../src/modules/scenarioMods/partyRefusal.ts');
const N = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const S = await loadTs('../src/modules/scenarioMods/fixedEndingNarratives.ts');
const ABS = await loadTs('../src/modules/scenarioMods/absenceVariants.ts');
const CR = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const FEST = await loadTs('../src/modules/scenarioMods/heimohaiFestival.ts');
const V = await loadTs('../src/modules/scenarioMods/ledgerConditions.ts');
const PR = await loadTs('../src/modules/scenarioMods/presence.ts');

const mods = (await loadMainlineMods()).map(mod => ABS.mountAbsenceActionsOnMod(mod));
const FINAL = FEST.FESTIVAL.finalStageId, START = 'lcq.stage_01', MARK = '没有随你同行';
const { partyJoins } = L.playerLedgerRules();
const stageOf = eventId => mods.find(m => m.scenario.events.some(e => e.id === eventId)).manifest.id;
const statusFlag = A.characterStatusFlag;
const offersFor = (save, id) => [...R.getCurrentStoryEventActions(save), ...R.getCurrentStoryExplorationActions(save)].filter(a => a.eventId === id);
const pick = (save, rule, decision) => offersFor(save, rule.eventId).find(a => a.actionId.includes('.party_rejoin.') && a.actionId.includes(`${rule.characterId}.${decision}`)
  && partyJoins.every(o => o.characterId === rule.characterId || o.eventId !== rule.eventId || !a.actionId.includes(`${o.characterId}.take`)));
const key = rule => `${rule.eventId}:${rule.characterId}`;
/** 没有开局预设的关借序幕的预设建新档。 */
const PRESET = mods.find(m => m.manifest.id === START).scenario.opening.creationPreset;
const newSave = startId => {
  const mod = mods.find(m => m.manifest.id === startId), opening = mod.scenario.opening;
  return formalNewSave({ ...mod, scenario: { ...mod.scenario, opening: { ...opening, creationPreset: opening.creationPreset ?? PRESET } } });
};
const view = (save, event) => N.resolveScenarioEventNarrative(event, rt(save).flags, rt(save).divergences, rt(save), save);

/** 从 startId 的正式新档走到终关；rules 里的入队拍一律选「不带」。 */
function walk(startId, rules) {
  return withFixedHost(async () => {
    let save = newSave(startId);
    const refused = new Set(), touched = new Map(), stages = [], rail = new Set(), completed = new Set(), injected = new Set();
    let stall = 0, progress = '';
    for (let n = 0; n < 6000; n++) {
      const r = rt(save);
      assert.ok(!r.gameOver, `${r.modId} 不该结束`);
      if (stages.at(-1) !== r.modId) stages.push(r.modId);
      for (const id of r.completedEventIds) completed.add(id);
      for (const id of CR.getCanonRailProfile(r)?.orderedEventIds ?? []) if (r.completedEventIds.includes(id)) rail.add(id);
      if (r.modId === FINAL && !unsettledRailBeats(r).length) return { refused, touched, stages, rail, completed };
      if (r.nextStageReadyId) assert.deepEqual(unsettledRailBeats(r), [], `${r.modId} 切关前 rail 未结算`);

      const focus = R.getScenarioFocusEvent(r);
      const rule = rules.find(item => !refused.has(key(item)) && offersFor(save, item.eventId).length);
      if (rule) {
        if (!pick(save, rule, 'leave') && !injected.has(key(rule))) {
          for (const item of rules) if (item.eventId === rule.eventId) { r.flags[statusFlag(item.characterId)] = 'departed'; injected.add(key(item)); }
          I.syncPlayerLedgers(r);
        }
        const leave = pick(save, rule, 'leave');
        if (leave) {
          r.worldTurn += 1;
          const receipt = R.recordStoryEventStructuredAction(save, leave);
          assert.ok(receipt.attempted, JSON.stringify([leave.label, receipt]));
          save = R.advanceScenarioRuntime(save).saveData;
          for (const item of rules) if (A.rejoinDecision(rt(save).pathReceipts, item.eventId, item.characterId) === 'leave') { refused.add(key(item)); if (rt(save).flags[statusFlag(item.characterId)] === 'departed') delete rt(save).flags[statusFlag(item.characterId)]; }
          assert.ok(refused.has(key(rule)));
          continue;
        }
      }
      // 记下拒绝之后牵涉此人的当前拍：有动作可做，正文是缺席版。
      for (const characterId of P.refusedCompanions(r).keys()) {
        const mode = focus && F.refusalMode(r, focus, characterId);
        if (!mode || touched.has(focus.id + ':' + characterId)) continue;
        assert.equal(P.isInParty(r, characterId), false);
        const text = view(save, focus);
        if (mode === 'authored') assert.ok(text.absenceVariantId, focus.id);
        else assert.ok(text.description.includes(MARK), `${focus.id} 应挂缺席文本`);
        assert.ok(R.getCurrentStoryEventActions(save).length || focus.worldActor?.opportunities?.length, `${focus.id} 没有可执行动作`);
        touched.set(focus.id + ':' + characterId, mode);
      }
      save = step(save, mods, n).save;
      const s = rt(save), next = `${s.modId}/${s.completedEventIds.length}/${(s.offscreenResolvedEventIds || []).length}/${unsettledRailBeats(s)?.length}/${s.nextStageReadyId || ''}`;
      if (next === progress) assert.ok(++stall < 80, `卡在 ${s.modId} ${R.getScenarioFocusEvent(s)?.id}`); else { stall = 0; progress = next; }
    }
    assert.fail('步数超限');
  });
}

const groups = new Map();
for (const rule of partyJoins) {
  const startId = rule.unlessDoneEventIds?.length ? stageOf(rule.eventId) : START;
  const id = startId + '|' + rule.characterId;
  if (!groups.has(id)) groups.set(id, { startId, rules: [] });
  groups.get(id).rules.push(rule);
}
const baselines = new Map(), covered = new Set();
const baseline = async startId => { if (!baselines.has(startId)) baselines.set(startId, await walk(startId, [])); return baselines.get(startId); };

function checkWalk(result, base, startId, rules) {
  assert.deepEqual(result.refused, new Set(rules.map(key)), '每个入队拍都选到了「不带」');
  assert.deepEqual(result.stages, expectedMainline(mods, startId).visited, '走到原终点，途经关一致');
  assert.deepEqual([...base.rail].filter(id => !result.rail.has(id)), [], '不拒绝时做完的主线拍，拒绝后同样做完');
  for (const id of result.touched.keys()) assert.ok(result.completed.has(id.split(':')[0]), id + ' 应完成');
  for (const rule of rules) covered.add(key(rule));
}

for (const [id, { startId, rules }] of groups) {
  test(`只不带 ${id}：整条主线照常走完，牵涉他的拍都能做`, async t => {
    const result = await walk(startId, rules);
    checkWalk(result, await baseline(startId), startId, rules);
    t.diagnostic(`${rules.length} 个入队拍，牵涉 ${result.touched.size} 拍：` + [...result.touched].map(([k, v]) => `${k.split(':')[0]}=${v}`).join(' '));
  });
}

test('所有人都不带：整条主线照常走完', async t => {
  const rules = partyJoins.filter(rule => !rule.unlessDoneEventIds?.length);
  const result = await walk(START, rules);
  checkWalk(result, await baseline(START), START, rules);
  t.diagnostic(`牵涉 ${result.touched.size} 拍`);
});

test('覆盖核对：partyJoins 每一条都真的走过「不带」', () => {
  assert.deepEqual(covered, new Set(partyJoins.map(key)));
});

const XIAO = 'liuchao.character.xiao_yao_yi', NING = 'liuchao.character.ning_yu', XIE = 'liuchao.character.xie_yi';
const choose = (save, rule, decision) => {
  const action = pick(save, rule, decision);
  assert.ok(action, `${rule.eventId} 应出 ${decision}`);
  rt(save).worldTurn += 1;
  const receipt = R.recordStoryEventStructuredAction(save, action);
  assert.ok(receipt.completed, JSON.stringify(receipt));
  return { action, save: R.advanceScenarioRuntime(save).saveData };
};
const walkUntil = (save, stop) => { for (let n = 0; !stop(save); n++) { assert.ok(n < 3000, '步数超限'); save = step(save, mods, n).save; } return save; };
const past = (r, id) => (r.chronicle ||= []).push({ id: 'chronicle.prev.' + id, stageId: 'prev', type: 'event', title: '', sequence: r.chronicle.length + 1 });

test('萧遥逸没带：只是不在队，不写生死或离队状态；走到下一个入队拍仍出选择并能带上', () => withFixedHost(async () => {
  const [rescue, meet] = partyJoins.filter(rule => rule.characterId === XIAO);
  let save = newSave(stageOf(rescue.eventId));
  rt(save).flags[statusFlag(XIE)] = 'dead'; // 中途关开局没走南荒，补上南荒必写的谢艺状态
  past(rt(save), L.playerLedgerRules().partyLeaves.find(rule => rule.characterId === XIAO).eventId);
  I.syncPlayerLedgers(rt(save));
  save = walkUntil(save, s => offersFor(s, rescue.eventId).length);
  ({ save } = choose(save, rescue, 'leave'));
  const alive = s => {
    assert.deepEqual(A.recordedCharacterStatuses(rt(s), XIAO), []);
    assert.ok(!(rt(s).departedCast || []).includes(XIAO));
  };
  alive(save);
  assert.equal(P.isInParty(rt(save), XIAO), false);
  save = walkUntil(save, s => offersFor(s, meet.eventId).length);
  alive(save);
  assert.ok(pick(save, meet, 'take') && pick(save, meet, 'leave'));
  ({ save } = choose(save, meet, 'take'));
  alive(save);
  assert.equal(P.isInParty(rt(save), XIAO), true);
  assert.deepEqual(P.refusedCompanions(rt(save)), new Map());
}));

test('凝羽第一个接回拍不带：不关另一个入口，正文与编年史是拒绝版；到下一关还能带上她', () => withFixedHost(async () => {
  const FLAG = 'branch.ningyu.song_village_returned';
  const [first, second] = A.partyAbsenceRules().partyRejoinAllowlist;
  let save = walkUntil(newSave(START), s => offersFor(s, first.eventId).length);
  const other = structuredClone(save);
  const left = choose(save, first, 'leave');
  save = left.save;
  const variant = A.partyLeaveVariant(first.eventId, NING);
  assert.equal(left.action.outcomeText, variant.outcome);
  const entry = rt(save).chronicle.find(item => item.id.endsWith('.' + first.eventId));
  assert.deepEqual([entry.title, entry.detail], [variant.chronicleTitle, variant.chronicleDetail]);
  const card = S.stepScene(rt(save), first.eventId, left.action.actionId);
  assert.deepEqual([card.fallbackText, card.forceFixed, card.cast, card.sceneLocation], [variant.outcome, true, undefined, undefined], '固定正文用拒绝版，不演山村场面');
  assert.equal(rt(save).flags[FLAG], undefined, '不写接回旗标');
  assert.ok(rt(save).pathReceipts[A.rejoinReceipt(first.eventId, NING, 'leave')], '拒绝记在选择回执里');
  assert.equal(P.isInParty(rt(save), NING), false);
  assert.deepEqual(offersFor(save, first.eventId), [], '同一拍不重开');

  save = walkUntil(save, s => offersFor(s, second.eventId).length);
  const back = choose(save, second, 'take');
  assert.equal(P.isInParty(rt(back.save), NING), true);
  assert.equal(rt(back.save).flags[FLAG], true);
  assert.equal(rt(back.save).chronicle.find(item => item.id.endsWith('.' + second.eventId)).title, '接回凝羽');

  const taken = choose(other, first, 'take').save;
  assert.equal(rt(taken).flags[FLAG], true, '带上时照旧写旗标');
  assert.equal(rt(taken).chronicle.find(item => item.id.endsWith('.' + first.eventId)).title, '接回凝羽');
}));

test('缺席文本：顺带在场的拍去掉他的分句、在场和核对词；找他的拍保留原文；走到他离队的拍之后恢复原样', () => withFixedHost(async () => {
  const rule = partyJoins.find(item => item.characterId === XIE);
  let save = walkUntil(newSave(START), s => offersFor(s, rule.eventId).length);
  rt(save).flags[statusFlag(XIE)] = 'departed';
  I.syncPlayerLedgers(rt(save));
  ({ save } = choose(save, rule, 'leave'));
  delete rt(save).flags[statusFlag(XIE)];
  const path = `partyRejoin.${rule.eventId}:${XIE}`;
  assert.equal(V.resolveLedgerPath(path, rt(save)).value, 'leave', '剧情组可用这条路径挂正式稿');
  let absent = 0, separate = 0;
  save = walkUntil(save, s => {
    const focus = R.getScenarioFocusEvent(rt(s)), mode = focus && F.refusalMode(rt(s), focus, XIE);
    if (!mode) return false;
    const text = view(s, focus), card = S.stepScene(rt(s), focus.id);
    const name = '谢艺', body = text.description.slice(text.description.indexOf('。') + 1);
    if (mode === 'absent') {
      absent++;
      assert.ok(!body.includes(name) && !text.axisBeat?.includes(name), focus.id + ' ' + text.description);
      assert.ok(!JSON.stringify([card?.cast?.present, card?.fixedFacts, card?.factChecks, card?.fallbackText]).includes(name), focus.id);
      assert.ok(PR.departedPresentNames(rt(s)).includes(name));
    } else {
      separate++;
      const plain = view({ ...s, 世界: { ...s.世界, 状态: { ...s.世界.状态, 剧本模组: { ...rt(s), pathReceipts: {} } } } }, focus);
      assert.equal(text.description, ABS.absenceVariantsConfig().companionRefusals.separate.replaceAll('{name}', name) + plain.description, focus.id);
      assert.ok(!PR.departedPresentNames(rt(s)).includes(name), focus.id + ' 他本人要在场');
    }
    return focus.id === L.playerLedgerRules().partyLeaves.find(item => item.characterId === XIE).eventId;
  });
  assert.ok(absent > 5 && separate > 2, `${absent}/${separate}`);
  save = walkUntil(save, s => !P.refusedCompanions(rt(s)).size);
  assert.notEqual(V.resolveLedgerPath(path, rt(save)).value, 'leave');
  const focus = R.getScenarioFocusEvent(rt(save));
  assert.ok(!view(save, focus).description.includes(MARK), '离队拍之后不再套缺席文本');
}));

test('没拒绝过人时，正文与步骤卡一字不变', () => withFixedHost(async () => {
  const save = newSave(START);
  const focus = R.getScenarioFocusEvent(rt(save)), text = view(save, focus);
  assert.equal(F.applyRefusalNarrative(text, rt(save)), text);
  assert.deepEqual(F.refusedAbsentIds(rt(save)), []);
}));
