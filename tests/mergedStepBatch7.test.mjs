// 并步第七批（隔离关 lyl.lin_an_black_sea、lyl.taiquan_expedition、lyl.luoyang_coup），照第六批（mergedStepBatch6.test.mjs）的做法：
// 清单判「该并」的 11 拍并成一个入口（合同写 settleBy=outcome，保留收尾动作 id）；判「该留①」的拍原样；
// luoyang_coup 的 s06_01b、s06_05 标【合规项·待用户裁定】，一个字不动。
// 三关是隔离关（stage-meta defaultLineQuarantined），默认路线走不到：从这一关自己开档，逐拍走到出关。
// 前两关是 lin_an_bridge／xiaoyingzhou_blacksea_trap 的旧版孪生关，只改本批三关；现行版一个字不动。旧档读档换新合同，已点过第一步的直接算过。
import test from 'node:test';
import { beforeCoupWindow } from './hanCoupSnapshot.mjs';
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { loadTs } from './loadTs.mjs';
import { step, rt, formalNewSave, withFixedHost, loadMainlineMods } from './mainlineWalker.mjs';
import { sansDecoupledText, sansDecoupling, sansPrefill, sansStaticCardOps } from './nationDecoupleExempt.mjs';
import { parseSansSuppress } from './sansSharedSuppress.mjs';

globalThis.localStorage ||= { getItem: () => null, setItem() {}, removeItem() {} };
const R = await loadTs('../src/modules/scenarioMods/runtime.ts');
const LR = await loadTs('../src/modules/scenarioMods/loadRepairs.ts');
const { validateScenarioMod } = await loadTs('../src/modules/scenarioMods/validator.ts');

const BASE = '2728b2b2';
const SB = 'lyl.lin_an_black_sea', SE = 'lyl.taiquan_expedition', SL = 'lyl.luoyang_coup';
const STAGES = [SB, SE, SL];
const L = id => `liuchao.event.${id}`, Y = id => `lyl.event.${id}`;
// 入口名＝剧情策划清单「建议单入口」原文；must＝清单「必达」与原两步禁写／必达约束在入口的话里的落点
const MERGED = {
  [Y('mingqingsi_encounter')]: { stage: SB, label: '在明庆寺菜园外旁观林鲁初会', must: ['按住准备上前的秦桧', '不到时候', '取下接头字条'] },
  [L('xue_sun_meeting')]: { stage: SB, label: '去西湖农居见薛延山', must: ['水鬼凿沉', '雪隼团留下的人我会照管'] },
  [L('cold_poison_mystery')]: { stage: SB, label: '替薛延山诊脉，问袭击者', must: ['云如瑶、月霜', '同源', '仍无法确认袭击者身份'] },
  [L('gao_yanei_showdown')]: { stage: SB, label: '在雷峰塔喝退高衙内', must: ['惊魔指', '先把人解开', '迫使陆谦判断不能硬来'] },
  [L('final_preparations')]: { stage: SB, label: '经朝天门，赴便门瓦接头', must: ['王哲', '巨剑', '一步一步经营', '便门瓦'] },
  [L('reconnoiter')]: { stage: SE, label: '以押运象牙为名拜访李寅臣', must: ['猛玛牙', '阮香琳主张以李师师的婚事'] },
  [L('du_zong_raid')]: { stage: SE, label: '在司营巷旁观林冲买刀', must: ['高衙内设下的局', '没有抢先改写局面'] },
  [L('fruit_conflict')]: { stage: SE, label: '在林家作客时留意凝姨', must: ['阮香凝', '先不当面揭破', '待查疑点', '不向在场众人下定论'] },
  [L('escape_taiquan')]: { stage: SE, label: '循车辙潜入西湖别业窃听', must: ['循着威远镖局马车的车辙', '陆谦亲口', '对付林冲'] },
  [L('enter_taiquan')]: { stage: SE, label: '核对江州军情，派快马示警', must: ['秦翰请命刺杀孟非卿', '水镜被围城法阵阻断', '示警'] },
  [Y('s06_01')]: { stage: SL, label: '扮作内侍，护送赵氏姐妹回长秋宫', must: ['内侍衣物', '护送进长秋宫'] },
};
// 清单判「该留①两件实事」的拍，以及【合规项·待用户裁定】的 s06_01b、s06_05：整拍原样
const COMPLIANCE = [Y('s06_01b'), Y('s06_05')];
const KEPT = {
  [SB]: [L('gather_intel'), L('factory_registration')],
  [SE]: [],
  [SL]: [...COMPLIANCE, ...['s06_02', 's06_03', 's06_04', 's06_06', 's06_04b'].map(Y)],
};
const EXIT = { [SB]: 'lyl.lin_an_bridge', [SE]: 'lyl.xiaoyingzhou_blacksea_trap', [SL]: 'lyl.han_palace_endgame' };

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

test('第七批数据：该并的 11 拍各一个入口、入口名照清单、必达与禁写都在入口的话里；三关别的拍没有 settleBy', () => {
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
    assert.doesNotMatch(actions[0].actionText, /去(?:秦|晋|宋|汉|唐|太泉|临安|长安|洛阳|洛都|江州|建康|五原|晴州)/, `${id} 入口的话不写去别国`);
    const { playerCompletionContract: _a, ...rest } = eventOf(id);
    const { playerCompletionContract: _b, ...oldRest } = OLD_EVENT[id];
    assert.deepEqual(rest, oldRest, `${id} 合同外字段原样（含前置条件、完成标记、场外结算）`);
    const { actions: _c, settleBy: _d, ...cRest } = eventOf(id).playerCompletionContract;
    const { actions: _e, ...oldCRest } = OLD[id];
    assert.deepEqual(cRest, oldCRest, id);
  }
});

test('第七批包开（默认游戏）：并步拍的合同同内置关', () => {
  for (const id of Object.keys(MERGED)) assert.deepEqual(liveEvent(id).playerCompletionContract, eventOf(id).playerCompletionContract, id);
});

test('第七批保留的拍（该留①、合规项）与三关其余部分：和并步前完全一样；作者短语原样；现行版孪生关与补丁表没动', async () => {
  for (const [stage, ids] of Object.entries(KEPT)) for (const id of ids) {
    const now = NOW[stage].scenario.events.find(e => e.id === id);
    assert.deepEqual(now, OLD_EVENT[id], `${id} 原样`);
    assert.equal(now.playerCompletionContract.settleBy, undefined, id);
    assert.ok(now.playerCompletionContract.actions.length >= 2, id);
  }
  for (const s of STAGES) {
    const others = st => st.scenario.events.filter(e => !MERGED[e.id]);
    assert.deepEqual(others(NOW[s]), others(BEFORE[s]), s);
    const { scenario: { events: _x, ...restNow }, ...topNow } = NOW[s];
    const { scenario: { events: _y, ...restOld }, ...topOld } = BEFORE[s];
    // 2026-12-02 15:26 代定：何漪莲人设卡里「甘为程宗扬奴婢」那句说明改了（tests/heyilianVoice.test.mjs 钉着新句），只对名册里她这一句开例外
    const sansHeYilianLine = top => ({ ...top, canon: { ...top.canon, characters: top.canon.characters.map(c => c.id === 'liuchao.character.he_yilian' ? { ...c, description: '' } : c) } });
    assert.deepEqual([sansPrefill(sansHeYilianLine(topNow)), restNow], [sansPrefill(sansHeYilianLine(topOld)), restOld], `${s} 事件以外原样`);
  }
  const phrases = s => s.scenario.events.flatMap(e => (e.playerCompletionContract?.actions || []).filter(a => a.intentMatch).map(a => `${e.id}:${a.id}:${JSON.stringify(a.intentMatch)}`));
  for (const s of STAGES) assert.deepEqual(phrases(NOW[s]), phrases(BEFORE[s]), s);
  assert.ok(phrases(NOW[SB]).length > 0, '黑魔海插叙拍的作者短语还在');
  const twins = ['lyl.lin_an_bridge', 'lyl.xiaoyingzhou_blacksea_trap', 'lyl.han_palace_endgame'].map(file);
  const overlays = STAGES.map(s => `mod-kit/canon-authority-overlays/${s}.json`);
  // 2026-12-02 15:26 代定：封侯关补丁表多了一条改何漪莲说明的 op（同上），这份表去掉那一条后逐字比，其余文件照旧整份比
  const HE_OP = 'canon.characters[id=liuchao.character.he_yilian].description';
  const heOverlay = `mod-kit/canon-authority-overlays/${SL}.json`;
  const overlayNow = parseSansSuppress(readFileSync(new URL(`../${heOverlay}`, import.meta.url), 'utf8'));
  const overlayOld = parseSansSuppress(execSync(`git show ${BASE}:${heOverlay}`, { maxBuffer: 1e8 }).toString());
  assert.deepEqual(sansStaticCardOps({ ...overlayNow, ops: overlayNow.ops.filter(op => op.path !== HE_OP) }), sansStaticCardOps(overlayOld), '封侯关补丁表除何漪莲那条外原样');
  // 2026-12-02 14 关补开场地点（tests/stageOpeningLocations.test.mjs）：孪生关只多了 scenario.opening.locationId 一项，抹掉这一项后整份和并步前逐字比
  const sansOpeningLocation = text => { const doc = sansDecoupling(parseSansSuppress(text)); delete doc.scenario.opening.locationId;
    // 2026-12-17 南荒必须走完：孪生临安关撤掉「未识谢艺」分版，只剩长养那一版。
    const fengbo = doc.scenario.events.find(e => e.id === 'lyl.event.linan_arrive_fengbo');
    if (fengbo) fengbo.narrativeVariants = fengbo.narrativeVariants.slice(0, 1);
    if (doc.manifest.id === 'lyl.han_palace_endgame') {
      doc.scenario.events = doc.scenario.events.map(beforeCoupWindow);
      doc.content.items = doc.content.items.filter(item => item.id !== 'lyl.item.changqiu_pass');
    }
    return doc; };
  for (const f of twins) assert.deepEqual(sansOpeningLocation(await readFile(new URL(`../${f}`, import.meta.url), 'utf8')), sansOpeningLocation(RENAMED(execSync(`git show ${BASE}:${f}`, { maxBuffer: 1e8 }).toString())), `${f} 除开场地点外一个字不动`);
  // 2026-12-24 静态人物卡名分清理：补丁表里多了那一批清理的 op（nationDecoupleExempt.mjs 的 sansStaticCardOps），摘掉后逐字比
  // 并步时还没有补丁表、PR-B 才为 suppress 标记新建的（taiquan_expedition）：摘掉标记后应当一条 op 不剩。
  const atBase = f => { try { execSync(`git cat-file -e ${BASE}:${f}`, { stdio: 'ignore' }); return true; } catch { return false; } };
  for (const f of overlays.filter(f => f !== heOverlay && existsSync(new URL(`../${f}`, import.meta.url)) && !atBase(f))) assert.deepEqual(parseSansSuppress(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')).ops, [], `${f} 只有 suppress 标记`);
  for (const f of overlays.filter(f => f !== heOverlay && existsSync(new URL(`../${f}`, import.meta.url)) && atBase(f))) assert.deepEqual(sansStaticCardOps(parseSansSuppress(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'))), sansStaticCardOps(parseSansSuppress(execSync(`git show ${BASE}:${f}`, { maxBuffer: 1e8 }).toString())), `${f} 补丁表除名分清理外一个字不动`);
});

test('第七批账本效果：11 拍原来两步都没有效果／作者短语／场面字段，并后也没有；完成提示与其余字段同原收尾步', () => {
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

test('第七批战斗拍：三关没有挂战斗合同的拍（按 meta.hook.eventId 全查），各线战斗合同钩子动作都还在', async () => {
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

test('第七批隔离关自己开档逐拍走到底：并步的拍一回合过，保留的拍回合数不变，整关完成并出关', () => {
  for (const s of STAGES) {
    assert.equal(W.exitTo[s], EXIT[s], s);
    assert.deepEqual([...W.done[s]].sort(), NOW[s].scenario.events.map(e => e.id).sort(), `${s} 整关完成`);
  }
  for (const id of Object.keys(MERGED)) {
    assert.equal(W.turns[id], 1, `${id} 一回合`);
    assert.deepEqual(W.labels[id], [W.labels[id][0]], `${id} 只出一个入口`);
    assert.ok(W.labels[id][0].endsWith(MERGED[id].label), `${id} 按钮：${W.labels[id][0]}`);
  }
  for (const [s, ids] of Object.entries(KEPT)) for (const id of ids) {
    const old = OLD[id].actions;
    // 线性准备链：一步一回合；互斥收尾（s06_05 两个收尾）只走其一
    const finals = old.filter(a => !a.kind).length;
    assert.equal(W.turns[id], old.length - finals + 1, `${s} ${id}`);
  }
});

test('第七批校验器：三关现数据过；保留两步的拍写 settleBy 被拒（负例）', () => {
  const codes = m => validateScenarioMod(m).issues.filter(e => /settleBy/.test(e.path)).map(e => e.code);
  for (const s of STAGES) assert.deepEqual(codes(structuredClone(NOW[s])), [], s);
  const mod = structuredClone(NOW[SB]);
  mod.scenario.events.find(e => e.id === L('gather_intel')).playerCompletionContract.settleBy = 'outcome';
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
const OLD_AT = [Y('mingqingsi_encounter'), L('gao_yanei_showdown'), L('enter_taiquan'), L('escape_taiquan'), Y('s06_01')];

test('第七批旧档没点过第一步：读档换成一个入口，不补记完成；再读一次不变', () => {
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

test('第七批旧档已点过第一步：读档直接算过，轮到下一拍', () => {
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

test('第七批负例：没并的拍旧档点到一半读档不换合同；收尾 id 对不上的旧合同不换', () => {
  const kept = L('gather_intel');
  assert.ok(W.at[kept], '走得到便门瓦字条拍');
  const s = structuredClone(W.at[kept]);
  const [firstOld] = OLD[kept].actions;
  const first = R.getCurrentStoryEventActions(s).find(a => a.eventId === kept && a.actionId === firstOld.id);
  assert.ok(first, '便门瓦字条拍第一步可点');
  R.recordStoryEventStructuredAction(s, first);
  const before = JSON.stringify(rt(s).events.find(e => e.id === kept));
  LR.applyLoadRepairs(s);
  assert.equal(JSON.stringify(rt(s).events.find(e => e.id === kept)), before);
  assert.deepEqual(rt(s).eventActionStates[kept].preparations, [firstOld.grantsPreparation]);
  assert.equal(focusOf(s), kept);

  const id = L('reconnoiter');
  const odd = oldSave(W.at[id], id, false);
  for (const event of rt(odd).events) if (MERGED[event.id]) event.playerCompletionContract.actions.at(-1).id += '_renamed';
  assert.equal(LR.repairMergedStepContracts(odd), 0);
  assert.equal(rt(odd).events.find(e => e.id === id).playerCompletionContract.actions.length, 2);
});
