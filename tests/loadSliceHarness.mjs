// tests/slice*.test.mjs 的辅助模块（非 *.test.mjs，npm test 不单独跑它）。
//
// 切片测试一律直读 TS 源码：不依赖 dist-slice、不依赖旧 demo 目录、不依赖外置部署输入，也不启动真实模型。
// 做法同 loadReconcileChainHarness.mjs：自建一个关掉 fsCache 的 jiti 实例，transform 钩子只在编译
// src/modules/scenarioMods/builtins/index.ts 时给该模块自己的 require 补一个 context（限定 ./data、非递归、JSON、排序、带 keys()）。
// 与它的区别：这里不加载 runtime.ts，不装 localStorage 垫片，不注册 .mp3 loader——切片后端的依赖闭包里没有这些。
// 本进程里不要再用 tests/loadTs.mjs 或 loadReconcileChainHarness.mjs 加载 src（moduleCache 共用，会混进两套实例）。
import { createJiti } from 'jiti';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const req = createRequire(import.meta.url);
const babelTransform = req(join(dirname(req.resolve('jiti')), '../dist/babel.cjs'));
export const ROOT = fileURLToPath(new URL('..', import.meta.url));
const src = p => join(ROOT, 'src', p);
export const BUILTINS_INDEX = src('modules/scenarioMods/builtins/index.ts');

const CONTEXT_SHIM = [
  'require.context = function sliceHarnessContext(dir, deep, re) {',
  "  if (dir !== './data' || deep !== false) throw new Error('loadSliceHarness shim 只服务 builtins/data（非递归）');",
  "  const fs = require('node:fs'), path = require('node:path'), abs = path.join(__dirname, 'data');",
  "  const keys = fs.readdirSync(abs).filter(f => f.endsWith('.json') && re.test(f)).sort().map(f => './' + f);",
  '  const ctx = key => require(path.join(abs, key.slice(2)));',
  '  ctx.keys = () => keys.slice();',
  '  return ctx;',
  '};',
].join('\n');

/** 本进程里 builtins/index.ts 被编译（并补上 require.context）的次数；自检用。 */
export const shimStats = { builtinsCompiled: 0 };

const jiti = createJiti(import.meta.url, {
  interopDefault: true,
  fsCache: false,
  alias: { '@': join(ROOT, 'src') },
  transform(opts) {
    const result = babelTransform(opts);
    if (opts.filename === BUILTINS_INDEX) {
      shimStats.builtinsCompiled += 1;
      result.code = result.code.replace(/^("use strict";)?/, head => `${head}\n${CONTEXT_SHIM}\n`);
    }
    return result;
  },
});
/** 加载 src 下的 TS 模块（相对 src/）。 */
export const load = rel => jiti.import(src(rel));

/** 切片后端入口（单实例）。 */
export const sourceModule = await load('slice/backend/source.ts');

/** 合成的服务端角色提示：带哨兵，测试据此查泄漏。真实提示不入库。 */
export const PERSONA_SENTINEL = { judge: '合成哨兵·裁判依据·ZXQ-JUDGE-7731', writer: '合成哨兵·执笔语气·ZXQ-WRITER-4402', secret: '合成哨兵·秘密原因·ZXQ-SECRET-9915' };
export const syntheticPersonas = () => ({
  lv_zhi: { version: 'synthetic-1', judge: `${PERSONA_SENTINEL.judge}；${PERSONA_SENTINEL.secret}`, writer: PERSONA_SENTINEL.writer },
});

/** 用合成角色提示建一份切片数据源（每次都是新的只读索引）。 */
export const createSource = (opts = {}) => sourceModule.createSliceSource({ personas: syntheticPersonas(), ...opts });

/** 临时档目录（每个测试自己一份，不碰玩家档）。 */
export function tempDirs(tag = 'slice') {
  const base = mkdtempSync(join(tmpdir(), `xiantu-${tag}-`));
  const saves = join(base, 'saves'), logs = join(base, 'logs'), pub = join(base, 'public');
  for (const d of [saves, logs, pub]) mkdirSync(d, { recursive: true });
  return { base, saves, logs, pub, write: (rel, text) => { const f = join(base, rel); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); return f; } };
}

/**
 * 把测试里只写了要紧几项的假裁判票补成合乎协议的整票（必填项与闭集都齐）；已写的字段原样保留，键名去掉字母前缀。
 * 专测「缺项／坏票」的用例不要经过它。
 */
import { bindActs, readInput } from '../scripts/slice/actionPlan.mjs';
export function fullJudge(t, input = '') {
  const un = v => (Array.isArray(v) ? v.map(un) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/^[a-z]_/, ''), un(x)])) : v);
  const o = un(t), fx = l => (l || []).map(e => ({ op: '', target: '', value: '', ...e }));
  return {
    dc: 13, result: { success: '本手结果', great: '大成功结果', fail: '失败结果', crit_fail: '大失败结果' }, fail: [], critical: [], understanding: 'readable', read: '', hidden: '', public: '', ask: 'none', route: 'talk', block: 'none', breach: false, tracks: [], touch: [], force: 'na', impacts: [], ...o,
    acts: bindActs(readInput(input), o.acts || []).map(({ at, ...a }) => ({
      outcome: 'done', ref: '', class: a.type !== 'deed' ? 'verbal' : ({ force: 'forced', unsure: 'unclear', ask: 'probe' })[o.force] || 'self',
      segment: at?.seg ?? 0, variant: '', context: null, ...a,
    })),
    stake: { kind: 'none', tier: 'concede', stat: '智谋', leverage: 'none', risk: 'low', share: 0, ...(o.stake || {}) },
    effects: fx(o.effects), great: fx(o.great),
  };
}

// 明确给逐项分类，不从 o_force 推断。协议 9 的免骰未遂只填失败档。
export function failedContact(j, costs = []) {
  return {
    ...j, b_acts: j.b_acts.map(a => ({ ...a, i_outcome: a.d_class === 'forced' ? 'failed' : 'done' })),
    f_route: 'fail', q_dc: 0, r_result: { success: '', great: '', fail: '她侧身闪开，冷冷盯住他。', crit_fail: '' },
    j_effects: [], k_great: [], s_fail: costs, t_critical: [],
  };
}
