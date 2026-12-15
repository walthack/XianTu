// 太泉线 S4：太泉线数据从框架 TS 搬进 packs/taiquan 之后的结构断言（逐项内容相等由 songPackSnapshot／linesPackSnapshot／各回放夹具兜住）。
// - CANON_RAIL_PROFILES 的数组顺序与搬迁前相同（期望是搬迁前在 dc947d94 上导出的 modId 顺序）、modId 不重复；
// - 太泉 3 关的关／事件／章 id 不再写在 canonRail.ts、musicLibrary.ts、milestoneRewards.ts 里；
// - fixedQuestObjectives.ts、eventNarrativeView.ts 里原各残留 1 处 lyl.event.han_shouyang_gaoyanei（packText 目标特判、到舞都的动作展示），
//   B6 已搬进太泉包 stageMeta（objective {"$text"}、actionPresentation），残留为 0；
// - secondaryLines.ts 不再有 id 为 taiquan 的那条线；残留的太泉 id 只在别的线挂在太泉事件上的节点里（按任务范围不动）。
// musicLibrary.ts 的章 id 正则兜底（PATTERN_MOOD_RULES）里只有不带 lyl. 前缀的关名片段，本测试按完整 id 查，不受影响。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTs } from './loadTs.mjs';

const { CANON_RAIL_PROFILES } = await loadTs('../src/modules/scenarioMods/canonRail.ts');
const { TS_SECONDARY_LINES } = await loadTs('../src/modules/scenarioMods/secondaryLines.ts');
const src = rel => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const TAIQUAN = ['lyl.taiquan_sacred_fruit', 'lyl.taiquan_core_conflict', 'lyl.taiquan_afterfall'];

const BEFORE_ORDER = ['lcq.stage_01', 'lcq.stage_02', 'lyg.qin_xianyang', 'lcq.stage_03b_snake_flower_bridge', 'lcq.stage_04',
  'lcq.stage_04b_lingfei_baiyi_crisis', 'lcq.stage_05b', 'lcq.stage_07_qingyuan_jiankang', 'lcq.stage_08_jiankang_coup',
  'lcq.stage_09_trade_and_escape', 'lcq.stage_10_jiangzhou_shadow_war', 'lcq.stage_11_lieshan_battle', 'lcq.stage_12_jiangzhou_counterwar',
  'lyg.buddhist_conspiracy', 'lyg.changgan_begins', 'lyg.changgan_interlude', 'lyg.dingtao_beijing', 'lyg.ganlu_aftershock',
  'lyg.han_succession', 'lyg.liangzhou_league', 'lyg.mijing_rumen', 'lyg.shituolin_endgame', 'lyl.han_palace_endgame',
  'lyl.jiangzhou_retreat', 'lyl.lin_an_bridge', 'lyl.luoyang_cloud_secret', 'lyl.taiquan_afterfall', 'lyl.taiquan_core_conflict',
  'lyl.taiquan_sacred_fruit', 'lyl.xiaoyingzhou_blacksea_trap'];

test('CANON_RAIL_PROFILES：数组顺序与搬迁前相同，modId 不重复', () => {
  assert.deepEqual(CANON_RAIL_PROFILES.map(p => p.modId), BEFORE_ORDER);
  assert.equal(CANON_RAIL_PROFILES.length, new Set(CANON_RAIL_PROFILES.map(p => p.modId)).size);
});

test('太泉 3 关的关／事件／章 id 不再写在框架 TS 文件里（允许的残留见文件头）；secondaryLines.ts 没有 taiquan 线', () => {
  const ids = new Set(TAIQUAN);
  for (const id of TAIQUAN) {
    const mod = JSON.parse(src(`src/modules/scenarioMods/builtins/data/${id}.json`));
    for (const e of mod.scenario.events) ids.add(e.id);
    for (const c of mod.scenario.chapters) ids.add(c.id);
  }
  assert.equal(ids.size, 3 + 39 + 5); // 2026-12-01 用户定：删核心关 5 拍废稿和 3 个空章；2026-12-02 何漪莲苍澜水果巷、车内归顺两拍 +2；2026-12-15 汉线上汤脚店案一拍 +1
  const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const token = new RegExp(`(?<![\\w.])(?:${[...ids].map(escape).join('|')})(?![\\w])`, 'g');
  for (const file of ['src/modules/scenarioMods/canonRail.ts', 'src/utils/musicLibrary.ts', 'src/modules/scenarioMods/milestoneRewards.ts']) {
    assert.deepEqual(src(file).match(token) || [], [], file);
  }
  // B6：目标与到舞都的动作展示进了太泉包 stageMeta，残留为 0
  assert.deepEqual(src('src/modules/scenarioMods/fixedQuestObjectives.ts').match(token) || [], []);
  assert.deepEqual(src('src/modules/scenarioMods/eventNarrativeView.ts').match(token) || [], []);
  assert.equal(TS_SECONDARY_LINES.some(line => line.id === 'taiquan'), false);
  assert.doesNotMatch(src('src/modules/scenarioMods/secondaryLines.ts'), /id: 'taiquan'|unlock: 'taiquan'/);
  // 残留只在别的线的节点行（`{ reviewSummary: …, stageId, eventId }`）里
  const hits = src('src/modules/scenarioMods/secondaryLines.ts').split('\n').filter(line => line.match(token));
  // B1：四条非国家线进核心包后 secondaryLines.ts 已没有任何线与节点，本线 id 残留为 0
  assert.deepEqual(hits, []);
});
