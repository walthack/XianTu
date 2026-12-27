// 并步第八批（唐线隔离关 lyg.shixiang_ambush、lyg.ganlu_bian），照第七批（mergedStepBatch7.test.mjs）的做法：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）。
// shixiang_ambush 的 shixiang_s11（鸿胪寺）、shixiang_s13（元正朝会）不并：清单入口名写「朝会资格」「在元正朝会上」，
// 与 tangEntryTiers.test.mjs 守的总策划代定（按钮不写汉使、致歉、恢复、资格、在元正朝会）冲突，有疑问不并，原样保留。
// 两关是隔离关（stage-meta defaultLineQuarantined），默认路线走不到：从这一关自己开档，逐拍走到出关。
// shixiang_ambush 是 changgan_interlude 的旧版孪生关、ganlu_bian 与 ganlu_aftershock 同情节，只改本批两关；现行版一个字不动。旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { sansDecoupledText, sansDecoupling, sansPrefill } from './nationDecoupleExempt.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = '616df8e1';
const SA = 'lyg.shixiang_ambush', SG = 'lyg.ganlu_bian';
const STAGES = [SA, SG];
const Y = id => `lyg.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [Y('shixiang_s10')]: { stage: SA, label: '到紫云楼听杨玉环讲两路动向', must: ['潘金莲在旁观察', '不把两路势力预先视为同一主使', '只做防备与查证', '不提前触发'] },
  [Y('investigate_te_master')]: { stage: SA, label: '与小紫潜入青龙寺查探', must: ['黑魔海女忍也在场', '停止深入', '撤出青龙寺'] },
  [Y('shixiang_s12')]: { stage: SA, label: '观慈恩寺红莲演法', must: ['唐皇亲临', '约束僧众', '并非铁板一块'] },
  [Y('track_dagger_attacker')]: { stage: SA, label: '勘查宣平坊宦官命案', must: ['三种可能分别立档', '不因口号直接锁定主使'] },
  [Y('shixiang_s14')]: { stage: SA, label: '勘查废弃兴庆宫', must: ['悬空入口', '记录方位与进入风险', '暂不越过本段证据'] },
  [Y('escape_or_counter')]: { stage: SA, label: '稳住太子伤势，压下误伤消息', must: ['义姁', '虚构刺客'] },
  [Y('lure_pan_jinlian')]: { stage: SA, label: '在水香楼布下警戒与诱捕', must: ['只针对潘金莲', '避免把其他来客预判为敌人'] },
  [Y('ambush_at_shuixiang')]: { stage: SA, label: '识破毒药方，封住刺客退路', must: ['成光的中毒程度', '封住楼内通道'] },
  [Y('final_showdown')]: { stage: SA, label: '池畔擒住飞鸟萤子', must: ['佯装无力', '保持戒备', '制伏'] },
  [Y('raid_qinglongsi')]: { stage: SA, label: '引爆僧舍，抢救摩尼女师', must: ['引爆僧舍', '女师未能脱险', '如实记录'] },
  [Y('forewarned_from_xinyong')]: { stage: SA, label: '听信永讲清蕃密内幕，定下应对', must: ['拒绝无准备地硬闯', '不会因威胁放弃查证与抵抗'] },
  [Y('capture_feiniao')]: { stage: SA, label: '当面审讯飞鸟萤子', must: ['三个问题', '拒绝合作', '不伪造情报收获', '不以虚假承诺换取口供'] },
  [Y('li_jinxiang_meeting')]: { stage: SG, label: '从杨玉环处接下闭门密令', must: ['闭门不涉', '不把杨玉环的质疑误写成计划取消'] },
  [Y('yang_yuhuan_report')]: { stage: SG, label: '赴废客栈会见黎锦香', must: ['王守澄案中暗中相助', '人质、婚姻', '控制周飞'] },
  [Y('jia_wenhe_plan')]: { stage: SG, label: '听黎锦香讲清广源行的控制', must: ['周飞主动逐权', '不替他免除责任'] },
  [Y('soul_summoning')]: { stage: SG, label: '听黎锦香说清合谋，布下反监视', must: ['孙寿与小紫被列为优先目标', '不把威胁写成既成伤害'] },
  [Y('bai_nichang_defeat')]: { stage: SG, label: '让黎锦香交代潜入与劫俘经过', must: ['潜入程宅', '飞鸟萤子被带到何处'] },
  [Y('liangzhou_victory')]: { stage: SG, label: '问出飞鸟家族与剑柄线索', must: ['藤原秀子后裔', '布都御魂剑柄'] },
  [Y('release_jingnian')]: { stage: SG, label: '打听博陆王府追凶的分工', must: ['不预判哪一方已经动手'] },
  [Y('su_sha_identified')]: { stage: SG, label: '与杨玉环、贾文和议定搅局计', must: ['释放净念与纳觉容部', '不替番僧承诺立场'] },
  [Y('xiao_zi_departure')]: { stage: SG, label: '陪小紫问白霓裳气海提升法', must: ['朱殷潜力受限', '不把询问写成小紫已经闭关'] },
  [Y('ganlu_crisis_final')]: { stage: SG, label: '看程宅战榜张贴', must: ['程宅战榜', '不提前宣告', '凉州盟下一场对阵'] },
};
// 清单判「该并」但这次不并的两拍（入口名与总策划代定冲突），整拍原样
// 并步第九批（用户 2026-12-02 21:19）这两拍也并了（入口名用现行版孪生拍的通用说法），由 mergedStepBatch9.test.mjs 钉；本文件只对这两拍开例外
const BATCH9 = [Y('shixiang_s11'), Y('shixiang_s13')];
const KEPT = {
  [SA]: [],
  [SG]: [],
};
const EXIT = { [SA]: 'lyg.changgan_interlude', [SG]: 'lyg.liangzhou_league' };
// 自己开档逐拍走时，按钮上人名投影改写的拍：[原名, 显示称呼]
const MASKED = { [Y('xiao_zi_departure')]: ['小紫', '紫衣少女'] };

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
// 「飞羽族」统一改成「羽族」（裁定 #252，2026-12-17）：比对前把旧版里的这个词换掉，别的仍逐字比。
const RENAMED = text => text.replaceAll('飞羽族', '羽族');
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(RENAMED(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString()))]));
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
const liveEvent = id => W.mods.find(m => m.manifest.id === MERGED[id].stage).scenario.events.find(e => e.id === id);

test('第八批数据：该并的 22 拍各一个入口、入口名照清单、必达与禁写都在入口的话里；三关别的拍没有 settleBy', () => {
  const merged = STAGES.flatMap(s => NOW[s].scenario.events.filter(e => e.playerCompletionContract?.settleBy && !BATCH9.includes(e.id)).map(e => e.id)).sort();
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
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|洛都|江州|建康|五原|晴州)/, `${id} 入口的话不写去别国`);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样（含前置条件、完成标记、场外结算）`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
});

test('第八批包开（默认游戏）：并步拍的合同同内置关', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第八批保留的拍（shixiang_s11、s13）与两关其余部分：和并步前完全一样；作者短语原样；现行版孪生关与补丁表没动', async () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    assert.deepEqual(now, OLD_EVENT[id], `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.ok(now.playerCompletionContract.actions.length >= 2, id);
  }
  for (const s of STAGES) {
    const others = st => st.scenario.events.filter(e => !MERGED[e.id] && !BATCH9.includes(e.id));
    assert.deepEqual(others(NOW[s]), others(BEFORE[s]), s);
    const { scenario: { events: _x, ...restNow }, ...topNow } = NOW[s];
    const { scenario: { events: _y, ...restOld }, ...topOld } = BEFORE[s];
    assert.deepEqual([sansPrefill(topNow), restNow], [sansPrefill(topOld), restOld], `${s} 事件以外原样`);
  }
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
  const twins = ['lyg.changgan_interlude', 'lyg.ganlu_aftershock'].map(file);
  // 只钉现行版孪生关的数据没动。原先连整个补丁表目录、内容包目录一起比，此后任何内容改动都会让它红（2026-12-02 两次），收窄到孪生关。
  // 2026-12-02 14 关补开场地点（tests/stageOpeningLocations.test.mjs）：孪生关只多了 scenario.opening.locationId 一项，抹掉这一项后整份和并步前逐字比
  const sansOpeningLocation = text => { const doc = sansDecoupling(parseSansSuppress(text)); delete doc.scenario.opening.locationId; return doc; };
  for (const f of twins) assert.deepEqual(sansOpeningLocation(await readFile(new URL(`../${f}`, import.meta.url), 'utf8')), sansOpeningLocation(RENAMED(execSync(`git show ${BASE}:${f}`, { maxBuffer: 1e8 }).toString())), `${f} 除开场地点外一个字不动`);
});

test('第八批账本效果：22 拍原来两步都没有效果／作者短语／场面字段，并后也没有；完成提示与其余字段同原收尾步', () => {
  for (const id of Object.keys(MERGED)) {
    for (const a of OLD[id].actions) assert.ok(!a.ledgerEffects && !a.outcomeEffects && !a.intentMatch && !a.cast && !a.fixedFacts && !a.forceFixed, `${id}:${a.id} 原来没有效果`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch, id);
    const { label: _l, actionText: _t, ...restNow } = now;
    const { label: _m, actionText: _u, requiresPreparation: _r, ...restOld } = OLD[id].actions[1];
    assert.deepEqual(restNow, restOld, `${id} 完成提示与其余字段同原收尾步`);
  }
  for (const id of Object.keys(MERGED)) assert.equal(OLD_EVENT[id].narrativeVariants, undefined, `${id} 没有输档变体`);
});

test('第八批战斗拍：两关没有挂战斗合同的拍（按 meta.hook.eventId 全查），各线战斗合同钩子动作都还在', async () => {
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

test('第八批隔离关自己开档逐拍走到底：并步的拍一回合过，保留的拍回合数不变，整关完成并出关', () => {
  for (const s of STAGES) {
    assert.equal(W.exitTo[s], EXIT[s], s);
    assert.deepEqual([...W.done[s]].sort(), NOW[s].scenario.events.map(e => e.id).sort(), `${s} 整关完成`);
  }
  for (const id of Object.keys(MERGED)) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    // 从隔离关自己开档时还没自报姓名的人，按钮上按人名投影显示外貌称呼（如小紫→紫衣少女），不提前亮名
    const shown = MASKED[id] ? MERGED[id].label.replaceAll(...MASKED[id]) : MERGED[id].label;
    assert.ok(W.labels[id][0].endsWith(shown), `${id} 按钮：${W.labels[id][0]}`);
  }
  for (const [s, ids] of Object.entries(KEPT)) for (const id of ids) {
    const old = OLD[id].actions;
    // 线性准备链：一步一回合
    const finals = old.filter(a => !a.kind).length;
    assert.equal(W.turns[id], old.length - finals + 1, `${s} ${id}`);
  }
});

test('第八批校验器：两关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[SA]);
  // 第九批后两关没有保留两步的拍了：拿鸿胪寺拍并前的两步合同来写 settleBy
  mod.scenario.events.find(e => e.id === Y('shixiang_s11')).playerCompletionContract = { ...structuredClone(OLD[Y('shixiang_s11')]), settleBy: 'outcome' };
  assert.deepEqual(codes(mod), ['invalid_value']);
});

// 旧档：事件烘焙在存档里，仍是两步合同。
const oldSave = (save, eventId, clickedFirst) => {
  const s = structuredClone(save), r = rt(s);
  for (const event of r.events) if (MERGED[event.id] && !r.completedEventIds.includes(event.id)) event.playerCompletionContract = structuredClone(OLD[event.id]);
  delete r.eventActionStates?.[eventId];
  const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === eventId && !String(a.actionId).startsWith('travel:'));
  assert.deepEqual(actions.map(a => a.actionId), [OLD[eventId].actions[0].id], '旧档先出第一步');
  if (clickedFirst) {
    assert.equal(R.recordStoryEventStructuredAction(s, actions[0]).completed, false);
    assert.deepEqual(r.eventActionStates[eventId].preparations, [OLD[eventId].actions[0].grantsPreparation]);
  }
  return s;
};
const OLD_AT = [Y('shixiang_s10'), Y('final_showdown'), Y('capture_feiniao'), Y('li_jinxiang_meeting'), Y('su_sha_identified')];

test('第八批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `走得到 ${id}`);
    const s = oldSave(W.at[id], id, false);
    assert.ok(LR.repairMergedStepContracts(s) >= 1, id);
    assert.equal(focusOf(s), id);
    assert.ok(!rt(s).completedEventIds.includes(id));
    const actions = R.getCurrentStoryEventActions(s).filter(a => a.eventId === id);
    assert.equal(actions.length, 1, id);
    assert.ok(actions[0].label.endsWith(MERGED[id].label), actions[0].label);
    for (const event of rt(s).events) if (MERGED[event.id] && !rt(s).completedEventIds.includes(event.id)) assert.equal(event.playerCompletionContract.settleBy, 'outcome', event.id);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第八批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
  for (const id of OLD_AT) {
    const s = oldSave(W.at[id], id, true);
    const doneBefore = [...rt(s).completedEventIds];
    LR.applyLoadRepairs(s);
    assert.ok(rt(s).completedEventIds.includes(id), `${id} 记完成`);
    assert.deepEqual(rt(s).completedEventIds.filter(x => doneBefore.includes(x)), doneBefore, '原来完成的都在');
    assert.notEqual(focusOf(s), id, `${id} 轮到下一拍`);
    assert.equal(LR.repairMergedStepContracts(s), 0, '幂等');
  }
});

test('第八批负例：收尾 id 对不上的旧合同不换', () => {
  // 原先这里还拿没并的鸿胪寺拍（shixiang_s11）验「点到一半读档不换合同」；第九批把它并了，两关再没有保留两步的拍，这半条去掉（第九批另有负例）。
  const id = Y('release_jingnian');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
