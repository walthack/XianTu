// 并步第六批（南荒隔离关 lcq.stage_05、lcq.stage_06），照 04b／05b／第三批至第五批（mergedStep04b／mergedStep05b／mergedStepBatch3／4／5.test.mjs）的做法：
// 清单判「该并」的 18 拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①」的 5 拍原样。
// 两关是隔离关（stage-meta defaultLineQuarantined），默认路线走不到：从这一关自己开档，逐拍走到出关。
// 这两关是 04b／05b 的旧版孪生关，只改这两关；04b／05b 一个字不动。旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = 'fbcb6aed';
const S5 = 'lcq.stage_05', S6 = 'lcq.stage_06';
const STAGES = [S5, S6];
const E = id => `lcq.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('s05_01')]: { stage: S5, label: '在海神殿护住乐明珠、击退鲛人', must: ['珊瑚匕首', '海蛇金角'] },
  [E('s05_02')]: { stage: S5, label: '拔出鱼叉，稳住乐明珠伤势', must: ['拔除鲛人留下的鱼叉', '止血包扎', '不把救治过程扩写成后期关系'] },
  [E('s05_03')]: { stage: S5, label: '听谢艺讲碧鲮旧战', must: ['朱狐冠', '不把相似等同于继承', '保留自己的判断'] },
  [E('s05_07')]: { stage: S5, label: '收拢残余商队', must: ['祁远、石刚', '白象与鬼王峒使者出现后', '停止贸然撤离'] },
  [E('s05_04')]: { stage: S5, label: '顺着祁远的说辞谈成兵器生意', must: ['祁远的说法', '回扣', '让阁罗相信'] },
  [E('s05_06')]: { stage: S5, label: '与云苍峰复盘军器图谋，揪出眼线', must: ['与云苍峰', '不只是普通交易', '阻断其传讯'] },
  [E('s05_16')]: { stage: S5, label: '突袭蛇傀，救下碧鲮族', must: ['蛇傀下令纵火', '斩杀蛇傀', '碧鲮族人已摆脱现场控制'] },
  [E('s05_08')]: { stage: S5, label: '识破鬼脸标记，守住古道废墟', must: ['鬼脸标记属于鬼王峒', '配合易彪'] },
  [E('s05_05')]: { stage: S5, label: '撑住达古的围攻', must: ['为武二郎突击争取空间', '武二郎斩杀达古'] },
  [E('s05_09')]: { stage: S5, label: '护住苏荔，逼退阴煞', must: ['阻止苏荔以自己换取片刻安全', '新破的一阳境', '花苗仍付出伤亡'] },
  [E('s05_11')]: { stage: S5, label: '随弥骨进鬼王峒', must: ['把冲突压回交涉', '岔路', '奴隶区', '脚铃联络没有回应'] },
  [E('s05_14')]: { stage: S5, label: '趁机关异动脱身，撬开山洞', must: ['机关惊动', '撬开松动石块'] },
  [E('s06_01')]: { stage: S6, label: '看清龙神反噬，撤向高处', must: ['反将鬼巫王卷住', '向高处撤离'] },
  [E('s06_03')]: { stage: S6, label: '赶到谢艺身边', must: ['赶到谢艺身边', '照看小紫', '带往星月湖'] },
  [E('s06_02')]: { stage: S6, label: '依小紫手势刺向龙脑', must: ['依小紫手势', '乐明珠与那股神秘力量相助'] },
  [E('s06_04')]: { stage: S6, label: '追上小紫', must: ['不把这场对质错写成阻止碧姬逃亡', '完成她的决断', '接住她'] },
  [E('s06_05')]: { stage: S6, label: '循朱老头的路进村', must: ['白骨', '刻意引路', '朱老头就是他的化身', '天命之人'] },
  [E('s06_06')]: { stage: S6, label: '请殇侯处置冰蛊', must: ['不擅自补写原文未载的具体解法', '亲口确认他已替我解去冰蛊'] },
};
// 清单判「该留①两件实事」：整拍原样
const KEPT = { [S5]: ['s05_10', 's05_12', 's05_13', 's05_15', 'debut_xiaozi'].map(E), [S6]: [] };

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString())]));
const NOW = Object.fromEntries(await Promise.all(STAGES.map(async s => [s, parseSansSuppress(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8'))])));
const OLD_EVENT = Object.fromEntries(STAGES.flatMap(s => BEFORE[s].scenario.events.map(e => [e.id, e])));
const OLD = Object.fromEntries(Object.entries(OLD_EVENT).map(([id, e]) => [id, e.playerCompletionContract]));
const eventOf = id => NOW[MERGED[id]?.stage || STAGES.find(s => KEPT[s].includes(id))].scenario.events.find(e => e.id === id);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

// 隔离关：从这一关自己开档，逐拍走到出关；记每拍回合、每拍第一次轮到时的存档
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  const out = { turns: {}, at: {}, labels: {}, done: {}, exitTo: {}, final: {} };
  for (const stageId of STAGES) {
    let save = formalNewSave(mods.find(m => m.manifest.id === stageId));
    for (let n = 0; n < 400; n++) {
      const state = rt(save);
      if (state.modId !== stageId) break;
      out.done[stageId] = [...(state.completedEventIds || [])];
      // 只数拍合同动作的回合（先赶路到拍所在地点的 travel: 回合不算）；按动作所属事件记（小紫登场拍不当焦点也照数）
      const acts = R.getCurrentStoryEventActions(save).filter(a => !String(a.actionId).startsWith('travel:'));
      for (const id of new Set(acts.map(a => a.eventId))) {
        out.turns[id] = (out.turns[id] || 0) + 1;
        if (!out.at[id]) {
          out.at[id] = structuredClone(save);
          out.labels[id] = acts.filter(a => a.eventId === id).map(a => a.label);
        }
      }
      out.final[stageId] = save;
      save = step(save, mods, n).save;
    }
    out.exitTo[stageId] = rt(save).modId;
    out.final[stageId] = save;
  }
  return { mods, ...out };
});
// 原先人名投影把揭开后的「殇侯」也遮成「朱老头」，按钮显示「请朱老头处置冰蛊」；2026-12-02 修正（shanghouLabelAfterReveal.test.mjs）后按原文显示「殇侯」。
const SHOWN = {};
const liveEvent = id => W.mods.find(m => m.manifest.id === MERGED[id].stage).scenario.events.find(e => e.id === id);

test('第六批数据：该并的 18 拍各一个入口、入口名照清单、必达与禁写都在入口的话里；两关别的拍没有 settleBy', () => {
  const merged = STAGES.flatMap(s => NOW[s].scenario.events.filter(e => e.playerCompletionContract?.settleBy).map(e => e.id)).sort();
  assert.deepEqual(merged, Object.keys(MERGED).sort());
  for (const [id, { label, must }] of Object.entries(MERGED)) {
    const { actions, settleBy } = eventOf(id).playerCompletionContract;
    assert.equal(settleBy, 'outcome', id);
    assert.equal(actions.length, 1, id);
    assert.equal(actions[0].label, label, id);
    assert.ok(!actions[0].kind && !actions[0].requiresPreparation && !actions[0].grantsPreparation, `${id} 入口不是准备步`);
    const old = OLD[id].actions;
    assert.equal(old.length, 2, `${id} 原来是两步`);
    assert.equal(old[0].kind, 'prepare', id);
    assert.equal(actions[0].id, old[1].id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|洛都|江州|建康|五原)/, `${id} 入口的话不写去别国`);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样（含 supersededBy、前置条件、完成标记）`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
  // 小紫弑母一拍入口的话不写死「弑母」：碧姬存活 IF（lcq.if_xiaozi_spares_mother）要求不得写成已弑母，原收尾步就只写「决断」
  assert.doesNotMatch(eventOf(E('s06_04')).playerCompletionContract.actions[0].actionText, /弑母|杀死/);
});

test('第六批包开（默认游戏）：并步拍的合同同内置关', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第六批保留的拍（该留①）与两关其余部分：和并步前完全一样；作者短语原样；孪生关 04b／05b 没动', async () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    assert.deepEqual(now, OLD_EVENT[id], `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.equal(now.playerCompletionContract.actions.length, 2, id);
  }
  for (const s of STAGES) {
    const others = st => st.scenario.events.filter(e => !MERGED[e.id]);
    assert.deepEqual(others(NOW[s]), others(BEFORE[s]), s);
    const { scenario: { events: _x, ...restNow }, ...topNow } = NOW[s];
    const { scenario: { events: _y, ...restOld }, ...topOld } = BEFORE[s];
    assert.deepEqual([topNow, restNow], [topOld, restOld], `${s} 事件以外原样`);
  }
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
  const twins = ['lcq.stage_04b_lingfei_baiyi_crisis', 'lcq.stage_05b'];
  // 用户 2026-12-02 21:19（裁定 #249）：05b 揭开身份一拍的收尾按钮改了三处文字（tests/shanghouLabelAfterReveal.test.mjs 钉着新字），抹掉这三处后整份逐字比
  const sansRevealText = text => {
    const doc = parseSansSuppress(text);
    const confirm = doc.scenario.events.find(e => e.id === 'lcq.event.shanghou_revealed').playerCompletionContract.actions.find(x => x.id === 'confirm_zhu_is_shanghou');
    confirm.label = confirm.actionText = confirm.outcomeText.success = '';
    return doc;
  };
  // 藻丝一拍并步（剧情策划 2026-12-04 选乙，mergedStepAlgaeSilk.test.mjs 钉）：04b 抹掉这一拍的合同后整份逐字比
  const sansAlgae = text => {
    const doc = parseSansSuppress(text);
    doc.scenario.events.find(e => e.id === 'lcq.event.side_biling_algae_silk').playerCompletionContract = null;
    return doc;
  };
  for (const s of twins) {
    if (s === 'lcq.stage_04b_lingfei_baiyi_crisis') {
      const before = execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString();
      assert.deepEqual(sansAlgae(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8')), sansAlgae(before), `${s} 除藻丝一拍合同外一个字不动`);
      continue;
    }
    const before = execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString();
    assert.deepEqual(sansRevealText(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8')), sansRevealText(before), `${s} 除揭开拍按钮三处文字外一个字不动`);
  }
});

test('第六批账本效果：小紫弑母一拍收尾步的 outcomeEffects（母女两条知情）原样随入口保留；其余拍原来各步都没有，并后也没有；其余字段同原收尾步', () => {
  for (const id of Object.keys(MERGED)) {
    const [first, last] = OLD[id].actions;
    assert.ok(!first.ledgerEffects && !first.outcomeEffects && !first.intentMatch && !first.cast && !first.fixedFacts && !first.forceFixed, `${id} 准备步没有效果`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.deepEqual(now.outcomeEffects, last.outcomeEffects, id);
    assert.equal(now.ledgerEffects, undefined, id);
    const { label: _l, actionText: _t, ...restNow } = now;
    const { label: _m, actionText: _u, requiresPreparation: _r, ...restOld } = last;
    assert.deepEqual(restNow, restOld, `${id} 完成提示与其余字段同原收尾步`);
  }
  assert.equal(eventOf(E('s06_04')).playerCompletionContract.actions[0].outcomeEffects.success.playerKnowledge.length, 2);
});

test('第六批战斗拍：两关没有挂战斗合同的拍（按 meta.hook.eventId 全查），各线战斗合同钩子动作都还在', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const ids = new Set(STAGES.flatMap(s => NOW[s].scenario.events.map(e => e.id)));
  const hooks = CONTENT_PACKS.contracts.map(c => c.meta?.hook).filter(Boolean);
  assert.ok(hooks.length > 0);
  assert.deepEqual(hooks.filter(h => ids.has(h.eventId)), []);
  for (const h of hooks) {
    const mod = W.mods.find(m => m.scenario.events.some(e => e.id === h.eventId));
    if (!mod) continue;
    const live = mod.scenario.events.find(e => e.id === h.eventId).playerCompletionContract;
    assert.ok(live.actions.some(a => a.id === h.actionId || h.compatibleActionIds?.includes(a.id)), `${h.eventId} 钩子动作还在`);
  }
});

test('第六批隔离关自己开档逐拍走到底：并步的拍一回合过，保留的拍仍两回合，整关完成并出关', () => {
  assert.equal(W.exitTo[S5], 'lcq.stage_05b');
  assert.equal(W.exitTo[S6], 'lcq.stage_07_qingyuan_jiankang');
  for (const s of STAGES) {
    assert.deepEqual([...W.done[s]].sort(), NOW[s].scenario.events.map(e => e.id).filter(id => W.done[s].includes(id)).sort());
  }
  for (const id of Object.keys(MERGED)) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(SHOWN[id] || MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
  }
  for (const id of KEPT[S5]) assert.equal(W.turns[id], 2, id);
  // stage_05 走完 17 拍全记完成（出关前一刻）
  assert.equal(W.done[S5].length, 17);
  for (const id of Object.keys(MERGED).filter(id => MERGED[id].stage === S5)) assert.ok(W.done[S5].includes(id), id);
  // stage_06：s06_03 落旗标不进 completedEventIds（并步前后走链相同，旗标见下一项）
  assert.deepEqual([...W.done[S6]].sort(), [E('s06_01'), E('s06_02'), E('s06_04'), E('s06_05'), E('s06_06')].sort());
});

test('第六批：谢艺辞世拍并后照常落死亡线（event.s06_03.done）；小紫弑母拍并后一回合落母女两条知情', () => {
  const s = structuredClone(W.at[E('s06_03')]);
  const [entry] = R.getCurrentStoryEventActions(s).filter(a => a.eventId === E('s06_03'));
  assert.equal(entry.actionId, 'accept_xiaozi_entrustment');
  assert.equal(R.recordStoryEventStructuredAction(s, entry).completed, true);
  const adv = R.advanceScenarioRuntime(s).saveData;
  assert.equal(rt(adv).flags['event.s06_03.done'], true);
  assert.notEqual(focusOf(adv), E('s06_03'));

  const k = structuredClone(W.at[E('s06_04')]);
  const [stay] = R.getCurrentStoryEventActions(k).filter(a => a.eventId === E('s06_04'));
  assert.equal(stay.actionId, 'stay_through_xiaozi_decision');
  assert.equal(R.recordStoryEventStructuredAction(k, stay).completed, true);
  assert.equal(rt(k).playerKnowledge['knowledge.player.qingyu.xiaozi_biji_mother'].status, 'confirmed');
  assert.equal(rt(k).playerKnowledge['knowledge.player.qingyu.biji_xiaozi_daughter'].status, 'confirmed');
});

test('第六批校验器：两关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[S5]);
  mod.scenario.events.find(e => e.id === E('s05_10')).playerCompletionContract.settleBy = 'outcome';
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (MERGED[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === eventId);
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};
const OLD_AT = [E('s05_01'), E('s05_04'), E('s06_03'), E('s06_04')];
// 谢艺辞世拍落账写 event.s06_03.done 旗标、不进 completedEventIds（并步前后走链一样，既有行为）
const settledIn = (save, id) => id === E('s06_03') ? rt(save).flags['event.s06_03.done'] === true : rt(save).completedEventIds.includes(id);

test('第六批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `走得到 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1, id);
    assert.equal(focusOf(s), id);
    assert.ok(!settledIn(s, id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1, id);
    assert.ok(actions[0].label.endsWith(MERGED[id].label), actions[0].label);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第六批旧档已点过第一步：读档直接算过，轮到下一拍；谢艺拍落死亡线旗标、弑母拍落知情', () => {
  for (const id of OLD_AT) {
    const s = oldSave(W.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(settledIn(s, id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, `${id} 轮到下一拍`);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
    if (id === E('s06_04')) assert.equal(rt(s).playerKnowledge['knowledge.player.qingyu.xiaozi_biji_mother'].status, 'confirmed');
  }
});

test('第六批负例：没并的拍旧档点到一半读档不换合同；收尾 id 对不上的旧合同不换', () => {
  const kept = E('s05_10');
  assert.ok(W.at[kept], '走得到同行约定拍');
  const s = structuredClone(W.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === 'settle_ningyu_after_relapse');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, ['ningyu_settled']);
  assert.equal(focusOf(s), kept);

  const id = E('s05_04');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
