// 何漪莲人物线两拍（定稿 2026-12-02 17:36，方案 A＋改命版《车内归顺》）：
// 拍 1 苍澜水果巷（圣果关，酒店乱战之后、圣果争夺之前）：两个入口——「旁观」直接完成；「出手格开菊姐」单次检定（escape／easy 8，用户 2026-12-02 23:51）。
// 可选拍走探索入口，冻结的 runtime.ts 不在探索选择上带 judgement；页面按 eventId／actionId 从存档合同取回（explorationJudgement.ts）再出判定卡。
// 检定过写「救下」，不过（partial／failure）写「被劫走」，两种都完成这一拍；
// 拍 2 车内归顺（太泉余波关，莫氏对质之后、传送离阵之前）：按拍 1 结果换说法，但结果相同——不论救没救下都以「主子／奴婢」名分归顺、写 servant
// （用户 2026-12-02 23:52 覆盖定稿里「救下线＝ally_confidante」的拆分）；下水道救人按拍 1 结果换说法。
// 用户 2026-12-03 22:07：两支各配一个按钮（同名同话，各带各的完成提示，救下支的提示不带「同侍一主」）；旁观动作的否决词补「救下何漪莲」「救何漪莲」。
// 用户 2026-12-03 23:19：#203、#205 给拍 1 加的手打短语和否决词撤掉（这类可选拍的短语没有本地代码读），改走「关键抉择拍锁自由输入」。
// 结果记在玩家知识账（outcomeEffects.playerKnowledge → knows.player.<factId>），切关整段携带。两拍都是可选拍，不点不卡主线。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { loadTs } from './loadTs.mjs';
import { loadMainlineMods, rt, step, withFixedHost } from './mainlineWalker.mjs';

const SF = 'lyl.taiquan_sacred_fruit';
const AF = 'lyl.taiquan_afterfall';
const B1 = 'lyl.event.char_he_yilian_canglan_alley';
const B2 = 'lyl.event.char_he_yilian_submit';
const SEWER = 'lyl.event.taiquan_afterfall_02_beat';
const SAVED = `${B1}.knowledge.he_yilian_saved`;
const CAPTURED = `${B1}.knowledge.he_yilian_captured`;
const SERVANT = `${B2}.knowledge.he_yilian_bond_servant`;
const ALLY = `${B2}.knowledge.he_yilian_bond_ally_confidante`;
const SERVANT_ACT = 'act.hyl.submit.servant', SERVANT_SAVED_ACT = 'act.hyl.submit.servant_saved';
const HE = 'liuchao.character.he_yilian';
const LEAK = /大将军府|何进|娇蛮|刁蛮|千金/;
const LINE_ALLEY = '何漪莲仗着帮主之威与宿怨，在斗笠掩护下当街捉弄羞辱已失神智的尹馥兰，以此立住她落难前骄横得意、浑然不知大祸临头的反差。';
const LINE_CAR = '何漪莲彻底放下洛帮大当家的戒备与心气，当面承认此前「不知是主子」，正式以「主子／奴婢」名分归顺程宗扬，并与宿敌尹馥兰转为同侍一主的关系。';
// 救下支（用户 2026-12-03 拟稿，逐字）
const SAVED_V = {
  name: '车内归顺',
  description: '程宗扬在外围恶战负伤，小紫驾车接他转场；拉开车门，却见何漪莲也安然坐在车内。她凭着苍澜那晚得来的预警，在太泉古阵里识破并避开了庞白鸿借周族设下的杀局，趁乱甩开广源行耳目，半路撞见小紫驾车接人便上车汇合；她衣着齐整、修为犹在，与同车已被小紫制住、神情温顺的尹馥兰形成强烈反差。小紫在驾驶座上促狭一笑：「程头儿救的人，自己找上门来还人情啦。」车内何漪莲熟练替负伤的程宗扬检视伤口、递上随身金疮药，不再端帮主架子，坦言在阵内亲眼证实了庞白鸿与周族吞并洛帮的勾当，若非苍澜那一晚，自己此刻怕是比身旁的尹馥兰更惨。她说洛帮的账归洛帮，欠下的这条命却要自己来还：出阵回洛都后，洛水船运听程宗扬调度，她借程宗扬之势拔除广源行埋在洛帮里的钉子。话到最后，她放下洛帮大当家的心气，头一回柔声唤他「主子」、自称「奴婢」，正式以「主子／奴婢」名分归顺程宗扬。',
  axisBeat: '小紫驾车接负伤的程宗扬转场，苍澜获救的何漪莲已避开庞白鸿的杀局、自行上车汇合；她替程宗扬裹伤，许下洛水船运听他调度、借势拔除广源行的钉子，随后首次唤他「主子」，以「主子／奴婢」名分归顺。',
  objective: '上小紫的车，收下何漪莲的归顺',
  mustReach: '程宗扬负伤上了小紫的车，在苍澜获救的何漪莲已避开庞白鸿的杀局、自行上车汇合；她替他裹伤，许下出阵回洛都后洛水船运听程宗扬调度、借势拔除广源行埋在洛帮里的钉子；她首次柔声唤他「主子」、自称「奴婢」，以此名分归顺程宗扬。',
};
const savedWhen = op => v => v.when.length === 1 && v.when[0].path === `knows.player.${SAVED}` && v.when[0].operator === op && v.when[0].value === true;
// 拍 1 出手动作的短语（#203 加的 4 句已按用户 2026-12-03 23:19 撤掉，回到定稿原有的）
const INTERCEPT_PHRASES = ['格开菊姐', '出手救下何漪莲', '护住何漪莲', '跃下阁楼'];

const json = rel => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8'));
const stage = id => json(`src/modules/scenarioMods/builtins/data/${id}.json`);
const ev = (id, sid) => stage(sid).scenario.events.find(e => e.id === id);
const count = (text, part) => text.split(part).length - 1;
const done = (r, id) => (r.completedEventIds || []).includes(id);

const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const V = await loadTs('../src/modules/scenarioMods/eventNarrativeView.ts');
const P = await loadTs('../src/utils/judgementPreflight.ts');
const J = await loadTs('../src/utils/judgementEngine.ts');
const X = await loadTs('../src/modules/scenarioMods/explorationJudgement.ts');
const STAND = 'act.hyl.canglan.stand_by';
const INTERCEPT = 'act.hyl.canglan.intercept';
const CZY = 'liuchao.character.cheng_zongyang';

const actionsOf = (save, eventId) => R.getCurrentStoryExplorationActions(save).concat(R.getCurrentStoryEventActions(save)).filter(a => a.eventId === eventId);
const narrative = (save, eventId) => {
  const r = rt(save);
  return V.resolveScenarioEventNarrative(r.events.find(e => e.id === eventId), r.flags || {}, r.divergences, r, save);
};
const knows = (save, factId) => rt(save).playerKnowledge?.[factId]?.status === 'confirmed';

/** 从圣果关进线夹具出发走默认路线；until(r) 为真时停下返回存档；onStage(modId, r) 在每关第一次见到时调用（模拟旧档用）。 */
async function walk(save, until, { onStage, log } = {}) {
  const mods = await loadMainlineMods();
  let s = save; const seen = new Set();
  await withFixedHost(async () => {
    for (let n = 0; n < 400; n++) {
      const r = rt(s);
      if (!seen.has(r.modId)) { seen.add(r.modId); onStage?.(r.modId, r); }
      log?.(r);
      if (until(r)) return;
      s = step(s, mods, n).save;
    }
    throw new Error(`walk did not reach target, stuck at ${rt(s).modId}`);
  });
  return s;
}
const entry = () => structuredClone(json('tests/fixtures/checkpoints/current-taiquan-entry.json').saves[0].存档数据);
const afterSf09 = () => walk(entry(), r => r.modId === SF && done(r, 'lyl.event.taiquan_sacred_fruit_09'));
const toAfterfall = (save, pred) => walk(save, r => r.modId === AF && pred(r));

/** 「出手格开菊姐」照页面流程走：探索选择 → 从存档合同取回 judgement → 签发判定 → 给定档位掷骰 → 结果交给事件引擎。 */
function intercept(save, outcome) {
  const action = actionsOf(save, B1).find(a => a.actionId === INTERCEPT);
  assert.ok(action, '出手按钮在');
  assert.equal(action.source, 'exploration_engine');
  assert.equal(action.judgement, undefined, '探索选择本身不带 judgement');
  const judgement = X.explorationContractJudgement(save, action);
  assert.equal(judgement?.kind, 'escape');
  const prepared = P.prepareEventActionJudgement(save, { ...action, judgement }, 0);
  assert.equal(prepared.kind, 'issued');
  assert.deepEqual(prepared.proposal.difficulty, { band: 'easy', value: 8 });
  const resolution = J.resolvePendingJudgement(save, prepared.proposal.id, { currentTurn: 0, testOutcome: outcome });
  assert.equal(resolution.outcome, outcome);
  const result = R.recordStoryEventStructuredAction(save, action, { judgementResolution: resolution });
  return { result, save: R.advanceScenarioRuntime(save).saveData };
}
const obligation = save => rt(save).actorEngine?.actorMemory?.[HE]?.relationships?.[CZY]?.obligation;
const nextMainline = save => R.getCurrentStoryEventActions(save).map(a => a.eventId);
function click(save, eventId, actionId) {
  const action = actionsOf(save, eventId).find(a => a.actionId === actionId);
  assert.ok(action, `${actionId} 按钮在`);
  const result = R.recordStoryEventStructuredAction(save, action);
  return { result, save: R.advanceScenarioRuntime(save).saveData };
}

test('两拍挂各关首章、可选、窗口条件；在场人物在名册；拍 1 两个入口：旁观不带检定，出手带单次检定、三档都结算', () => {
  for (const [sid, id, open, close] of [[SF, B1, 'taiquan_sacred_fruit_09', 'taiquan_sacred_fruit_10'], [AF, B2, 'taiquan_afterfall_04', 'taiquan_portal_exit']]) {
    const d = stage(sid), e = ev(id, sid);
    assert.ok(e, id);
    assert.ok(d.scenario.chapters[0].eventIds.includes(id), `${id} 挂首章`);
    assert.equal(e.critical, false);
    assert.deepEqual(e.exploration, { role: 'seed' });
    assert.equal(e.questLineBeatId, undefined, '不是人物线投影拍（投影拍带不了检定和说法）');
    assert.deepEqual(e.conditions, [
      { path: `flags.event.${open}.done`, operator: 'eq', value: true },
      { path: `flags.event.${close}.done`, operator: 'neq', value: true },
    ]);
    const roster = new Set(d.canon.characters.map(c => c.id));
    for (const c of e.relatedCharacterIds) assert.ok(roster.has(c), c);
    assert.ok(e.relatedCharacterIds.includes(HE) && e.relatedCharacterIds.includes('liuchao.character.yin_fulan'));
  }
  const b = ev(B1, SF).playerCompletionContract;
  assert.deepEqual(b.actions.map(a => a.id), [STAND, INTERCEPT]);
  assert.deepEqual(b.settleOn, ['success', 'partial', 'failure'], '检定不过也完成这一拍');
  assert.equal(b.actions[0].judgement, undefined);
  const j = b.actions[1].judgement;
  assert.deepEqual([j.kind, j.difficulty, j.difficultyValue], ['escape', 'easy', 8]);
  assert.deepEqual(b.actions[1].outcomeEffects.success.playerKnowledge.map(k => k.factId), [SAVED]);
  for (const o of ['partial', 'failure']) assert.deepEqual(b.actions[1].outcomeEffects[o].playerKnowledge.map(k => k.factId), [CAPTURED]);
});

test('合规两行原文在、只出现一次，没有多余展开；不写串档词；按钮填入的话不写「去＋地名」', () => {
  const e1 = ev(B1, SF), e2 = ev(B2, AF);
  const texts = e => [e.name, e.description, e.axisBeat, e.objective, ...(e.narrativeVariants || []).flatMap(v => [v.name, v.description, v.axisBeat, v.objective, v.mustReach]),
    ...e.playerCompletionContract.actions.flatMap(a => [a.label, a.actionText, ...Object.values(a.outcomeText), ...Object.values(a.judgement?.stakes || {}), a.judgement?.whyNow])].filter(Boolean);
  // 斗笠段：只在说明里各一行（基础说明＋武二郎不在队那版说明），必达句、按钮、结果里都没有
  assert.equal(count(e1.description, LINE_ALLEY), 1);
  assert.equal(count(e1.narrativeVariants[0].description, LINE_ALLEY), 1);
  assert.equal(texts(e1).filter(t => t.includes('斗笠')).length, 2);
  // 车内侍奉段：只在没救下那一支（及同文的基础说明）里一行；救下那一支没有
  assert.equal(count(e2.description, LINE_CAR), 1);
  const servantV = e2.narrativeVariants.find(savedWhen('neq')), savedV = e2.narrativeVariants.find(savedWhen('eq'));
  assert.equal(count(servantV.description, LINE_CAR), 1);
  assert.equal(savedV.description.includes(LINE_CAR), false);
  assert.equal(texts(e2).filter(t => t.includes(LINE_CAR)).length, 2);
  assert.equal(texts(e2).filter(t => /侍奉/.test(t)).length, 0);
  for (const e of [e1, e2, ev(SEWER, AF)]) for (const t of [...texts(e), ...(ev(SEWER, AF).narrativeVariants || []).map(v => v.mustReach || '')]) assert.doesNotMatch(t, LEAK, t);
  for (const e of [e1, e2]) for (const a of e.playerCompletionContract.actions) assert.doesNotMatch(a.actionText, /去(?:往|到)?[^，。]{0,6}(?:镇|城|州|都|国|阵)/, a.actionText);
});

test('拍 2 两支都是「车内归顺」、都以「主子／奴婢」归顺：救下支文案逐字；救下支不写侍奉那一行、不写同侍一主；没有定盟动作', () => {
  const e2 = ev(B2, AF);
  assert.equal(e2.narrativeVariants.length, 2);
  const servantV = e2.narrativeVariants.find(savedWhen('neq')), savedV = e2.narrativeVariants.find(savedWhen('eq'));
  assert.equal(servantV.name, '车内归顺');
  assert.match(servantV.mustReach, /唤他「主子」、自称「奴婢」/);
  // 救下支逐字
  assert.deepEqual(Object.fromEntries(Object.entries(savedV).filter(([k]) => k !== 'when')), SAVED_V);
  assert.match(savedV.mustReach, /唤他「主子」、自称「奴婢」/);
  for (const t of Object.values(SAVED_V)) {
    assert.equal(t.includes(LINE_CAR), false, t);
    assert.doesNotMatch(t, /同侍一主|侍奉|程公子|程爷|定盟|平辈|盟友|不称主子|不自称奴婢/, t);
  }
  // 两支各一个归顺动作（用户 2026-12-03 22:07 选丙）：同名同话、都写 servant，只有出现条件和完成提示不同；没有定盟动作、没有否定词
  const acts = e2.playerCompletionContract.actions;
  assert.deepEqual(acts.map(a => a.id), [SERVANT_ACT, SERVANT_SAVED_ACT]);
  const SAVED_PATH = 'knows.player.lyl.event.char_he_yilian_canglan_alley.knowledge.he_yilian_saved';
  for (const [a, op] of [[acts[0], 'neq'], [acts[1], 'eq']]) {
    assert.equal(a.label, '上车，收下何漪莲的归顺');
    assert.equal(a.actionText, '我上了小紫的车，收下何漪莲的归顺。');
    assert.deepEqual(a.visibleWhen, [{ path: 'flags.event.taiquan_afterfall_02.done', operator: 'eq', value: true }, { path: SAVED_PATH, operator: op, value: true }]);
    assert.deepEqual(a.intentMatch, { matchAny: ['收下何漪莲的归顺', '收下她的归顺'] });
    assert.deepEqual(a.outcomeEffects.success.playerKnowledge.map(k => k.factId), [SERVANT]);
  }
  // 除 id、出现条件、完成提示外两个动作一样
  const rest = ({ id, visibleWhen, outcomeText: { success, ...ot }, ...r }) => ({ ...r, ot });
  assert.deepEqual(rest(acts[0]), rest(acts[1]));
  assert.equal(acts[0].outcomeText.success, '何漪莲唤你「主子」、自称「奴婢」，以此名分归顺于你；尹馥兰与她从此同侍一主。', '没救下支的提示一个字不动');
  assert.equal(acts[1].outcomeText.success, '何漪莲替你裹了伤，许下洛水船运听你调度；她唤你「主子」、自称「奴婢」，以此名分归顺于你。');
  assert.doesNotMatch(acts[1].outcomeText.success, /同侍一主|侍奉|程公子|定盟/);
  assert.doesNotMatch(JSON.stringify(e2), /ally_confidante|act\.hyl\.submit\.ally|定盟|平辈盟友|程公子/);
});

test('默认路线不点这两拍：窗口对（酒店乱战前不出、圣果争夺后不出；莫氏对质前不出、离阵后不出），照样走出两关；旧档（两拍和下水道说法拿掉）同样走得出，激活顺序除这两拍外一致', async () => {
  const trace = mode => {
    const order = [], seen = { [B1]: [], [B2]: [] };
    const log = r => {
      for (const id of r.activeEventIds || []) if (!order.includes(id)) order.push(id);
      for (const id of [B1, B2]) if ((r.activeEventIds || []).includes(id)) seen[id].push([r.modId,
        done(r, 'lyl.event.taiquan_sacred_fruit_09'), done(r, 'lyl.event.taiquan_sacred_fruit_10'),
        done(r, 'lyl.event.taiquan_afterfall_04_beat'), done(r, 'lyl.event.taiquan_portal_exit')]);
    };
    const onStage = mode === 'old' ? (_m, r) => {
      r.events = r.events.filter(e => e.id !== B1 && e.id !== B2).map(e => (e.id === SEWER ? (({ narrativeVariants, ...rest }) => rest)(e) : e));
      for (const c of r.chapters || []) if (c.eventIds) c.eventIds = c.eventIds.filter(id => id !== B1 && id !== B2);
    } : undefined;
    return { order, seen, log, onStage };
  };
  const fresh = trace('new'), old = trace('old');
  // 圣果关之后是太泉核心关，再到太泉余波关；走到离开余波关为止
  const leftAfterfall = () => { let inAf = false; return r => (inAf ||= r.modId === AF) && r.modId !== AF; };
  const endNew = await walk(entry(), leftAfterfall(), fresh);
  const endOld = await walk(entry(), leftAfterfall(), old);
  assert.equal(rt(endNew).modId, rt(endOld).modId, '两种存档都离开太泉余波关进下一关');
  // 窗口：拍 1 只在 09 完成后、10 完成前激活；拍 2 只在 04 完成后、离阵完成前激活
  assert.ok(fresh.seen[B1].length && fresh.seen[B1].every(([m, a, b]) => m === SF && a && !b), JSON.stringify(fresh.seen[B1]));
  assert.ok(fresh.seen[B2].length && fresh.seen[B2].every(([m, , , c, d]) => m === AF && c && !d), JSON.stringify(fresh.seen[B2].slice(0, 3)));
  assert.equal(old.seen[B1].length + old.seen[B2].length, 0, '旧档看不到新拍');
  assert.deepEqual(fresh.order.filter(id => id !== B1 && id !== B2), old.order, '激活顺序除两拍外不变');
    const flags = rt(endNew).flags || {};
  assert.notEqual(flags['event.char_he_yilian_canglan_alley.done'], true, '默认路线不代点拍 1');
  assert.notEqual(flags['event.char_he_yilian_submit.done'], true, '默认路线不代点拍 2');
  for (const id of [SAVED, CAPTURED, SERVANT, ALLY]) assert.equal(knows(endNew, id), false, `默认路线不写 ${id}`);
});

test('拍 1 旁观（A）：直接完成，记「被劫走」；下水道照原写法补苍澜前情；拍 2 走归顺支，记 servant', async () => {
  let s = await afterSf09();
  assert.deepEqual(actionsOf(s, B1).map(a => a.actionId), [STAND, INTERCEPT]);
  const a = click(s, B1, STAND); s = a.save;
  assert.equal(a.result.completed, true);
  assert.equal(knows(s, CAPTURED), true);
  assert.equal(knows(s, SAVED), false);
  s = await toAfterfall(s, r => (r.activeEventIds || []).includes(SEWER));
  const sewer = narrative(s, SEWER);
  assert.ok(sewer.description.startsWith('何漪莲先前在苍澜背巷被菊姐切晕'), '进过拍 1 才补苍澜前情');
  assert.match(sewer.description, /救下二人/);
  s = await toAfterfall(s, r => done(r, 'lyl.event.taiquan_afterfall_04_beat'));
  const view = narrative(s, B2);
  assert.equal(view.name, '车内归顺');
  assert.deepEqual(actionsOf(s, B2).map(x => x.actionId), [SERVANT_ACT]);
  const b = click(s, B2, SERVANT_ACT); s = b.save;
  assert.equal(b.result.completed, true);
  assert.equal(knows(s, SERVANT), true);
  assert.equal(knows(s, ALLY), false);
});

test('拍 1 出手、检定过：完成这一拍，记「救下」＋何漪莲人情；主线下一手是圣果争夺；「救下」切关仍在；下水道只剩尹馥兰；拍 2 读救下说法，同样归顺、记 servant', async () => {
  const x = intercept(await afterSf09(), 'success');
  let s = x.save;
  assert.equal(x.result.completed, true);
  assert.equal(x.result.outcome, 'success');
  assert.equal(done(rt(s), B1), true);
  assert.equal(knows(s, SAVED), true);
  assert.equal(knows(s, CAPTURED), false);
  assert.equal(obligation(s), 4);
  assert.deepEqual(nextMainline(s), ['lyl.event.taiquan_sacred_fruit_10']);
  s = await toAfterfall(s, r => (r.activeEventIds || []).includes(SEWER));
  const sewer = narrative(s, SEWER);
  assert.match(sewer.description, /救下尹馥兰/);
  assert.match(sewer.description, /何漪莲在苍澜已被程宗扬救下脱身/);
  assert.match(sewer.mustReach, /下水道里只有尹馥兰一人/);
  assert.equal(V.narrativeVariantReplacesCanonRail(rt(s).events.find(e => e.id === SEWER), rt(s).flags, rt(s).divergences, rt(s), s), true);
  s = await toAfterfall(s, r => done(r, 'lyl.event.taiquan_afterfall_04_beat'));
  assert.equal(rt(s).flags['event.taiquan_afterfall_02.done'], true, '救下线到这一拍时下水道救人也已完成（按钮只看这一条）');
  const view = narrative(s, B2);
  assert.equal(view.name, '车内归顺');
  assert.equal(view.description, SAVED_V.description);
  assert.equal(view.mustReach, SAVED_V.mustReach);
  assert.deepEqual(actionsOf(s, B2).map(x => x.actionId), [SERVANT_SAVED_ACT], '救下线只出带救下提示的那个按钮');
  const b = click(s, B2, SERVANT_SAVED_ACT); s = b.save;
  assert.equal(b.result.completed, true);
  assert.equal(knows(s, SERVANT), true);
  assert.equal(knows(s, ALLY), false);
});

for (const outcome of ['partial', 'failure', 'critical_failure']) {
  test(`拍 1 出手、检定不过（${outcome}）：这一拍照样完成，记「被劫走」、不记救下和人情；主线下一手是圣果争夺；下水道照「被劫走」补苍澜前情`, async () => {
    const x = intercept(await afterSf09(), outcome);
    let s = x.save;
    assert.equal(x.result.completed, true);
    assert.equal(x.result.outcome, outcome === 'critical_failure' ? 'failure' : outcome);
    assert.equal(done(rt(s), B1), true);
    assert.equal(knows(s, CAPTURED), true);
    assert.equal(knows(s, SAVED), false);
    assert.equal(obligation(s), undefined);
    assert.equal(actionsOf(s, B1).length, 0, '完成后两个入口都收起');
    assert.deepEqual(nextMainline(s), ['lyl.event.taiquan_sacred_fruit_10']);
    s = await toAfterfall(s, r => (r.activeEventIds || []).includes(SEWER));
    assert.ok(narrative(s, SEWER).description.startsWith('何漪莲先前在苍澜背巷被菊姐切晕'));
  });
}

test('explorationContractJudgement：只认探索来源，按 eventId／actionId 取合同判定，取出的是副本', async () => {
  const s = await afterSf09();
  const [stand, hit] = [STAND, INTERCEPT].map(id => actionsOf(s, B1).find(a => a.actionId === id));
  const got = X.explorationContractJudgement(s, hit);
  assert.deepEqual(got, rt(s).events.find(e => e.id === B1).playerCompletionContract.actions[1].judgement);
  got.difficultyValue = 99;
  assert.equal(X.explorationContractJudgement(s, hit).difficultyValue, 8, '改副本不动存档');
  assert.equal(X.explorationContractJudgement(s, stand), undefined, '动作没写判定');
  assert.equal(X.explorationContractJudgement(s, { ...hit, source: 'event_engine' }), undefined, '主线来源不走这条');
  assert.equal(X.explorationContractJudgement(s, { ...hit, actionId: 'nope' }), undefined);
  assert.equal(X.explorationContractJudgement(s, { ...hit, eventId: 'nope' }), undefined);
  assert.equal(X.explorationContractJudgement(s, undefined), undefined);
  assert.equal(X.explorationContractJudgement({}, hit), undefined);
  const main = R.getCurrentStoryEventActions(s)[0];
  assert.equal(X.explorationContractJudgement(s, main), undefined);
});

test('负例：出手不掷骰直接交引擎＝要求判定、什么都不写；回执的动作对不上也不认', async () => {
  const s = await afterSf09();
  const action = actionsOf(s, B1).find(a => a.actionId === INTERCEPT);
  const r = R.recordStoryEventStructuredAction(s, action);
  assert.equal(r.completed, false);
  assert.equal(r.reason, 'judgement_required');
  const judgement = X.explorationContractJudgement(s, action);
  const prepared = P.prepareEventActionJudgement(s, { ...action, judgement }, 0);
  const resolution = J.resolvePendingJudgement(s, prepared.proposal.id, { currentTurn: 0, testOutcome: 'success' });
  const forged = { ...resolution, authorityReceipt: { ...resolution.authorityReceipt, actionId: STAND } };
  assert.equal(R.recordStoryEventStructuredAction(s, action, { judgementResolution: forged }).completed, false);
  assert.equal(done(rt(s), B1), false);
  assert.equal(knows(s, SAVED) || knows(s, CAPTURED), false);
});

test('武二郎不在队换说法：默认路线（已离队）读兜底版；在队读原著破墙版', async () => {
  const s = await afterSf09();
  const absent = narrative(s, B1);
  assert.match(absent.description, /外姓人围攻徐君房老屋、宋三带人全城报复/);
  assert.doesNotMatch(absent.description, /工字钢/);
  assert.match(absent.mustReach, /徐君房老屋/);
  const present = structuredClone(s);
  rt(present).chronicle = (rt(present).chronicle || []).filter(c => !String(c.id).endsWith('lcq.event.s05b_wuer_suli_depart'));
  const view = narrative(present, B1);
  assert.match(view.description, /武二郎挥舞工字钢破墙冲出/);
  assert.match(view.mustReach, /武二郎破墙冲出/);
});

test('负例：拍 2 归顺按钮要求下水道救人已完成（救没救下都一样）；两支都没有定盟按钮；09 之前拍 1 不激活', async () => {
  for (const route of [STAND, 'saved']) {
    let s = await afterSf09();
    s = route === STAND ? click(s, B1, STAND).save : intercept(s, 'success').save;
    s = await toAfterfall(s, r => done(r, 'lyl.event.taiquan_afterfall_04_beat'));
    assert.deepEqual(actionsOf(s, B2).map(a => a.actionId), [route === STAND ? SERVANT_ACT : SERVANT_SAVED_ACT], `${route}：只出自己那一支的按钮`);
    const noSewer = structuredClone(s);
    rt(noSewer).flags['event.taiquan_afterfall_02.done'] = false;
    assert.equal(actionsOf(noSewer, B2).length, 0, `${route}：下水道救人没完成不出归顺按钮`);
  }
  const before = await walk(entry(), r => r.modId === SF && (r.activeEventIds || []).includes('lyl.event.taiquan_sacred_fruit_09'));
  assert.equal((rt(before).activeEventIds || []).includes(B1), false);
  assert.equal(actionsOf(before, B1).length, 0);
});

// 探索种子拍的手打短语不走本地确定性匹配（runtime 只认主线当前拍、resolveOptionalLineAlias 只认非人物线停靠点），
// 交意图模型，模型选中后 naturalIntentRouter 再按 rejectIf 否决。没有导出的函数能对探索拍跑短语，
// 这里照 resolveOptionalLineAlias／runtime 同一口径（去空白标点后 rejectIf 优先、matchAny 任一包含）判两个动作互不抢。
const compactText = t => String(t).replace(/[\s，。！？、；：,.!?;:「」『』“”"']/g, '');
const phraseHit = (intent, text) => {
  const raw = compactText(text), list = l => (l || []).map(compactText).filter(Boolean);
  if (list(intent.rejectIf).some(w => raw.includes(w))) return false;
  return list(intent.matchAny).some(w => raw.includes(w));
};
test('拍 1 手打短语：定稿原有的几句都对到出手、不对到旁观；后加的短语和否决词已撤；「旁观」「不插手」只对到旁观；无关的话两个都对不上', () => {
  const acts = ev(B1, SF).playerCompletionContract.actions;
  const [stand, hit] = [STAND, INTERCEPT].map(id => acts.find(a => a.id === id).intentMatch);
  assert.deepEqual(hit.matchAny, INTERCEPT_PHRASES, '出手词表回到定稿原有的 4 句');
  assert.equal(new Set(hit.matchAny).size, hit.matchAny.length, '短语不重复');
  assert.deepEqual(stand, { matchAny: ['旁观', '不插手', '任由小紫收网', '先顾住巷里的乱局', '先接应武二郎'], rejectIf: ['格开菊姐', '出手救'] }, '旁观词表：否决词回到定稿原有的两句（用户 2026-12-03 23:19）');
  const who = text => [STAND, INTERCEPT].filter((id, i) => phraseHit([stand, hit][i], text));
  for (const p of INTERCEPT_PHRASES) assert.deepEqual(who(p), [INTERCEPT], p);
  for (const p of ['我跃下阁楼', '我出手救下何漪莲！']) assert.deepEqual(who(p), [INTERCEPT], p);
  for (const p of ['旁观', '不插手', '我先旁观']) assert.deepEqual(who(p), [STAND], p);
  for (const p of ['我四处看看', '问小紫这巷子什么来头']) assert.deepEqual(who(p), [], p);
  // 两边都说到时谁也不认（否定优先）
  assert.deepEqual(who('我不插手，也不出手救下何漪莲'), []);
});

// 用户 2026-12-04 23:27：苍澜水果巷一拍挂分支锁（锁也认可选拍的动作），只锁这一拍；锁上后须先二选一才接主线，提示文字不换。
test('拍 1 分支锁：这一拍激活时锁成「旁观／出手」并关闭自由输入；激活前、选定后都不锁；其余多动作可选拍不在锁表', async () => {
  const B = await loadTs('../src/modules/scenarioMods/branchDecision.ts');
  const all = save => R.getCurrentStoryExplorationActions(save).concat(R.getCurrentStoryEventActions(save));
  assert.deepEqual(B.LOCKED_DECISIONS[B1], [[STAND, '旁观，任由小紫收网'], [INTERCEPT, '出手格开菊姐']]);
  let s = await afterSf09();
  const decision = B.detectBranchDecision(all(s));
  assert.deepEqual(decision?.options.map(o => [o.source, o.eventId, o.actionId]), [['exploration_engine', B1, STAND], ['exploration_engine', B1, INTERCEPT]]);
  assert.deepEqual(decision.labels, ['旁观，任由小紫收网', '出手格开菊姐']);
  assert.equal(B.branchDecisionLocksInput(decision), true);
  assert.equal(B.branchDecisionAllowsSend(decision, null, '我出手救下何漪莲', o => o.playerLine), false);
  assert.ok(all(s).some(o => o.eventId === 'lyl.event.taiquan_sacred_fruit_10'), '主线下一拍的动作仍在候选里（页面锁住时不显示）');
  assert.equal(decision.options.some(o => o.eventId !== B1), false, '锁里只有这一拍的两个动作');
  s = click(s, B1, STAND).save;
  assert.equal(B.detectBranchDecision(all(s)), null, '选定后锁消失');
  const before = await walk(entry(), r => r.modId === SF && (r.activeEventIds || []).includes('lyl.event.taiquan_sacred_fruit_09'));
  assert.equal(B.detectBranchDecision(all(before)), null, '这一拍没激活时不锁');
  assert.equal(B2 in B.LOCKED_DECISIONS, false, '车内归顺不锁');
  assert.equal(Object.keys(B.LOCKED_DECISIONS).filter(id => id.startsWith('lyl.') || id.startsWith('lyg.')).length, 1, '太泉、唐线只这一把');
});
