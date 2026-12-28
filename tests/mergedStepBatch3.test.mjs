// 并步第三批（南荒前段、晋、宋·江州 8 关），照 04b／05b（mergedStep04b／mergedStep05b.test.mjs）的做法：
// 清单判「该并」的拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①②」的拍原样。
// 清单「该并」里这次没并的：s02_02（冻结 runtime.ts 按 witness_wang_zhe_nine_suns 开「留下看王哲」绝路）、
// ningyu_enters_gamble（baihuGambleRefusal.ts 按准备标记 ningyu_gamble_debut_seen 开拒赌窗口）、
// sudaji_south_pact（naturalIntentRouter.ts 按 offer_nylon_clue_for_term 分流说法）、
// wuerlang_joins、s04_05（内容包 fixed.beat 固定旁白挂在第一步的动作 id 上，由冻结的 AIBidirectionalSystem.ts 按动作 id 读）、
// charge_sudaji_fee（【合规项·待用户裁定】，一个字不动）。
// 旧档读档换新合同，已点过第一步的直接算过。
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

const BASE = '5946c191';
const STAGES = ['lcq.stage_02', 'lcq.stage_03b_snake_flower_bridge', 'lcq.stage_04', 'lcq.stage_08_jiankang_coup',
  'lcq.stage_09_trade_and_escape', 'lcq.stage_10_jiangzhou_shadow_war', 'lcq.stage_11_lieshan_battle', 'lcq.stage_12_jiangzhou_counterwar'];
const E = id => `lcq.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [E('zixi_taiyi_intercept')]: { stage: 'lcq.stage_02', label: '现身船头，应对太乙拦船', must: ['现身船头', '拒绝让他们直接接管商队', '祁远被推落水', '救回船队', '不把他丢在紫溪里'] },
  [E('rainforest_black_shoal')]: { stage: 'lcq.stage_02', label: '冒雨渡过黑石滩', must: ['青蛇缠死', '认出火边站着的是凝羽', '涉水过滩'] },
  [E('zixi_intercept')]: { stage: 'lcq.stage_03b_snake_flower_bridge', label: '现身船头，应对元行健拦船', must: ['点名要我去龙池', '祁远被推落水', '捞回来'] },
  [E('s03b_wanwu_night')]: { stage: 'lcq.stage_03b_snake_flower_bridge', label: '子时去西南林中查看', must: ['子时往西南林中查看', '蛇彝遇害者', '鬼王峒的笑脸血符', '把吓坏了的阿葭带回营地'] },
  [E('palm_oath_shanghou')]: { stage: 'lcq.stage_08_jiankang_coup', label: '与萧遥逸击掌立约', must: ['黑魔海毒宗', '击掌', '不与殇侯为敌'] },
  [E('spoils_split')]: { stage: 'lcq.stage_09_trade_and_escape', label: '向秦桧问清分赃', must: ['萧家获江、宁二州', '云家得盐业', '一无所得'] },
  [E('xiangfu_stance')]: { stage: 'lcq.stage_09_trade_and_escape', label: '当面问王茂弘相府立场', must: ['相府此刻站在哪一边', '无为而治', '让权于萧侯', '保晋国二十年太平'] },
  [E('yeying_seat_struggle')]: { stage: 'lcq.stage_10_jiangzhou_shadow_war', label: '在夜影关听全二人密议', must: ['夜影关', '追查卓云君叛教', '争太乙掌教之位'] },
  [E('yuanxingjian_disposed')]: { stage: 'lcq.stage_10_jiangzhou_shadow_war', label: '亲手了结元行健', must: ['林之澜指使', '亲手了结元行健', '不是别人代劳'] },
  [E('sanchuankou_result_rumor')]: { stage: 'lcq.stage_11_lieshan_battle', label: '在江州城打听三川口战果', must: ['伤亡传言', '刘平、卢政、郭遵战死', '不是捷报'] },
  [E('jin_vacate_jiangzhou')]: { stage: 'lcq.stage_12_jiangzhou_counterwar', label: '听清晋相腾出江州的定计', must: ['腾出江州', '宋军可以入境来剿星月湖'] },
  [E('tuntian_post')]: { stage: 'lcq.stage_12_jiangzhou_counterwar', label: '接下屯田司员外郎', must: ['接下屯田司员外郎的职帖', '籍贯填进', '盖印入档'] },
  [E('pengyi_takeover')]: { stage: 'lcq.stage_12_jiangzhou_counterwar', label: '向孟非卿请准，接管鹏翼社', must: ['请她准我全盘接手', '鹏翼社印信', '暗产账册'] },
};
// 清单该并但这次没并（理由见文件头）＋该留①②＋合规项：整拍原样
const KEPT = {
  'lcq.stage_02': ['s02_02', 'ningyu_enters_gamble', 'sudaji_south_pact', 'charge_sudaji_fee', 'wuerlang_joins', 'free_ajiman', 'iron_bridge_ambush', 'ningyu_regicide_offer'].map(E),
  'lcq.stage_03b_snake_flower_bridge': [E('s03b_yinzhu_xiongerpu')],
  'lcq.stage_04': [E('s04_05')],
};
// 默认路线上会轮到的并步拍。zixi_intercept 不在默认路线上；yuanxingjian_disposed、sanchuankou_result_rumor 是轨外可选拍，
// 默认路线只激活不去点，一个入口点完落账由 offRailOptionalBeats.test.mjs 断言
const ON_ROUTE = ['zixi_taiyi_intercept', 'rainforest_black_shoal', 's03b_wanwu_night', 'palm_oath_shanghou', 'spoils_split', 'xiangfu_stance',
  'yeying_seat_struggle', 'jin_vacate_jiangzhou', 'tuntian_post', 'pengyi_takeover'].map(E);

const file = s => `src/modules/scenarioMods/builtins/data/${s}.json`;
const BEFORE = Object.fromEntries(STAGES.map(s => [s, parseSansSuppress(execSync(`git show ${BASE}:${file(s)}`, { maxBuffer: 1e8 }).toString())]));
const NOW = Object.fromEntries(await Promise.all(STAGES.map(async s => [s, parseSansSuppress(await readFile(new URL(`../${file(s)}`, import.meta.url), 'utf8'))])));
const OLD_EVENT = Object.fromEntries(STAGES.flatMap(s => BEFORE[s].scenario.events.map(e => [e.id, e])));
const OLD = Object.fromEntries(Object.entries(OLD_EVENT).map(([id, e]) => [id, e.playerCompletionContract]));
const eventOf = id => NOW[MERGED[id]?.stage || Object.keys(KEPT).find(s => KEPT[s].includes(id))].scenario.events.find(e => e.id === id);
const focusOf = save => R.getScenarioFocusEvent(rt(save))?.id;

// 从第一关沿默认路线走到宋·江州第 12 关之后；记每拍回合、每拍第一次轮到时的存档
const W = await withFixedHost(async () => {
  const mods = await loadMainlineMods();
  let save = formalNewSave(mods.find(m => m.manifest.id === 'lcq.stage_01'));
  const out = { turns: {}, at: {}, labels: {}, stages: [], done: new Set() };
  for (let n = 0; n < 1500; n++) {
    const state = rt(save);
    if (out.stages.at(-1) !== state.modId) out.stages.push(state.modId);
    if (out.stages.includes('lcq.stage_12_jiangzhou_counterwar') && state.modId !== 'lcq.stage_12_jiangzhou_counterwar') break;
    for (const id of state.completedEventIds || []) out.done.add(id);
    const focus = focusOf(save);
    // 只数本拍合同动作的回合（先赶路到拍所在地点的 travel: 回合不算）
    const own = focus ? R.getCurrentStoryEventActions(save).filter(a => a.eventId === focus && !String(a.actionId).startsWith('travel:')) : [];
    if (own.length && (MERGED[focus] || Object.values(KEPT).flat().includes(focus))) {
      out.turns[focus] = (out.turns[focus] || 0) + 1;
      if (!out.at[focus]) {
        out.at[focus] = structuredClone(save);
        out.labels[focus] = own.map(a => a.label);
      }
    }
    out.end = save;
    save = step(save, mods, n).save;
  }
  for (const id of rt(save).completedEventIds || []) out.done.add(id);
  return { mods, ...out };
});
const liveEvent = id => W.mods.find(m => m.manifest.id === MERGED[id].stage).scenario.events.find(e => e.id === id);

test('第三批数据：该并的拍各一个入口、入口名照清单、必达与禁写都在入口的话里；8 关别的拍没有 settleBy', () => {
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
    assert.equal(actions[0].id, old.at(-1).id, `${id} 收尾动作 id 不换`);
    for (const word of must) assert.ok(actions[0].actionText.includes(word), `${id} 缺「${word}」`);
    for (const s of old) assert.ok(actions[0].actionText.length > s.actionText.length, id);
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|江州|建康|五原)/, `${id} 入口的话不写去别国`);
    // 合同以外的字段（条件、完成标记、场外结算、探索等）一个不动
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样`);
    // 合同其余键（kind、settleOn）不动，只多 settleBy
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
});

test('第三批包开（默认游戏）：并步拍的合同同内置关（没有内容包整份换合同的拍）', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第三批保留的拍（该留①②、合规项、按代码写死步骤 id 的拍）：整拍与并步前完全一样；作者短语原样', () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    assert.deepEqual(now, OLD_EVENT[id], `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.ok(now.playerCompletionContract.actions.length >= 2, id);
  }
  // 清单头部点名的 s02_02 作者短语还挂在收尾步上（本拍没并）
  const s0202 = NOW['lcq.stage_02'].scenario.events.find(e => e.id === E('s02_02'));
  assert.ok(s0202.playerCompletionContract.actions.at(-1).intentMatch.matchAny.includes('东南'));
  // 8 关里所有带 intentMatch 的动作，并后都还在
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
});

test('第三批账本效果：并步拍原来两步都没有 ledgerEffects／outcomeEffects／intentMatch，并后也没有；场面字段同原收尾步', () => {
  for (const id of Object.keys(MERGED)) {
    assert.ok(!OLD[id].actions.some(a => a.ledgerEffects || a.outcomeEffects || a.intentMatch), `${id} 原来没有`);
    const now = eventOf(id).playerCompletionContract.actions[0];
    assert.ok(!now.ledgerEffects && !now.outcomeEffects && !now.intentMatch, id);
    for (const key of ['fixedFacts', 'factChecks', 'cast', 'forbidden', 'sceneLocation', 'dayPart', 'previousBeat', 'forceFixed', 'fallbackText', 'timeCost']) {
      assert.deepEqual(now[key], OLD[id].actions.at(-1)[key], `${id} ${key}`);
    }
  }
  // 子时林中拍：第一步原有的场面字段，地点／时段／前情与第二步相同；在场名单取第二步（林中只有阿葭）
  const [p, f] = OLD[E('s03b_wanwu_night')].actions;
  for (const key of ['sceneLocation', 'dayPart', 'previousBeat']) assert.deepEqual(p[key], f[key]);
  assert.deepEqual(eventOf(E('s03b_wanwu_night')).playerCompletionContract.actions[0].cast, { present: ['阿葭'] });
  // 默认路线走到宋·江州之后：林中拍照旧完成
  assert.ok(W.done.has(E('s03b_wanwu_night')));
});

// 2026-12-02 总策划：s12_06 按钮敌我写反纠正，只换文案（label／actionText／完成提示），合同其余与并步前一样。
const TEXT_FIX_1202 = {
  [E('s12_06_dragon_guard_routs')]: c => ({ ...c, actions: c.actions.map(a => ({ ...a, label: '配合围歼龙卫第一军', actionText: '我率左翼配合星月湖中路，截堵并击溃宋军龙卫第一军。', outcomeText: { ...a.outcomeText, success: '你已亲自执行“配合围歼龙卫第一军”；事件完成真值将由本地引擎落账。' } })) }),
};
test('第三批战斗拍：8 关挂战斗合同的拍（按 meta.hook.eventId 全查，含今天宋线新合同）都不在并步之列，钩子动作都还在', async () => {
  const { CONTENT_PACKS } = await loadTs('../src/modules/contentPacks/index.ts');
  const ids = new Set(STAGES.flatMap(s => NOW[s].scenario.events.map(e => e.id)));
  const hooks = CONTENT_PACKS.contracts.map(c => c.meta?.hook).filter(h => h && ids.has(h.eventId));
  for (const id of ['s10_06_ruined_temple', 's10_08_lair_reversal', 's11_06_snow_battle', 's12_06_dragon_guard_routs', 's12_10_rescue_xiao']) assert.ok(hooks.some(h => h.eventId === E(id)), `宋线战斗合同挂在 ${id}`);
  for (const h of hooks) {
    assert.ok(!MERGED[h.eventId], `${h.eventId} 是战斗拍，没并`);
    const stage = STAGES.find(s => NOW[s].scenario.events.some(e => e.id === h.eventId));
    const live = W.mods.find(m => m.manifest.id === stage).scenario.events.find(e => e.id === h.eventId).playerCompletionContract;
    assert.deepEqual(NOW[stage].scenario.events.find(e => e.id === h.eventId).playerCompletionContract, (TEXT_FIX_1202[h.eventId] || (c => c))(OLD[h.eventId]), `${h.eventId} 内置关合同与并步前一样`);
    assert.ok(live.actions.some(a => a.id === h.actionId || h.compatibleActionIds?.includes(a.id)), `${h.eventId} 钩子动作还在`);
  }
});

test('第三批默认路线：走得到宋·江州之后，并步的拍一回合过，保留两步的拍仍按原步数', () => {
  assert.ok(W.stages.includes('lcq.stage_12_jiangzhou_counterwar') && W.stages.at(-1) !== 'lcq.stage_12_jiangzhou_counterwar', W.stages.join(','));
  for (const id of ON_ROUTE) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
    assert.ok(W.done.has(id), `${id} 完成`);
  }
  for (const id of [E('iron_bridge_ambush'), E('ningyu_regicide_offer'), E('wuerlang_joins')]) assert.equal(W.turns[id], 2, id);
  assert.equal(W.turns[E('s04_05')], 3);
  assert.equal(W.turns[E('s02_02')], 3);
});

test('第三批校验器：8 关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW['lcq.stage_02']);
  mod.scenario.events.find(e => e.id === E('iron_bridge_ambush')).playerCompletionContract.settleBy = 'outcome';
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
const OLD_AT = ['rainforest_black_shoal', 's03b_wanwu_night', 'palm_oath_shanghou', 'xiangfu_stance', 'yeying_seat_struggle', 'tuntian_post'].map(E);

test('第三批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
  for (const id of OLD_AT) {
    assert.ok(W.at[id], `默认路线到得了 ${id}`);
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

test('第三批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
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

test('第三批负例：没并的拍旧档点到一半读档不换合同；收尾 id 对不上的旧合同不换', () => {
  const kept = E('iron_bridge_ambush');
  assert.ok(W.at[kept], '默认路线到得了铁索桥');
  const s = structuredClone(W.at[kept]);
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === 'stabilize_wuerlang_on_route');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, ['wuerlang_wound_held']);
  assert.equal(focusOf(s), kept);

  const id = E('tuntian_post');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
