#!/usr/bin/env node

// 把 18 个成品 stage mod 打包进 src 作为内置剧情模板(供应用 bundle)。
// 从 mod-kit/generated/.../{book}/stages/*.json(排除 uncertainties)复制到
// src/modules/scenarioMods/builtins/data/<manifest.id>.json，并按内容哈希写 version。
//
// Usage: node scripts/sync-builtin-mods.mjs

import { writeContentPacks, checkContentPacks } from './content-packs.mjs';
import { attitudeMinimum } from './content-pack-core-formats.mjs';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile, rm, copyFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  applyTrackedCanonAuthorityOverlay,
  assertCanonAuthorityOverlaysApplied,
  loadTrackedCanonAuthorityOverlays,
} from './canon-authority-overlay.mjs';
import { validateQingyuStage01AuthorityFile } from './validate-qingyu-stage01-authority.mjs';

const root = resolve(import.meta.dirname, '..');
const gen = join(root, 'mod-kit', 'generated', 'deepseek-v4-flash');
const outDir = join(root, 'src', 'modules', 'scenarioMods', 'builtins', 'data');
const books = ['qingyu', 'yunlong', 'yange'];
const WORLD_MAP_ASSET = join(root, 'src', 'assets', 'world-map', 'liuchao-world-map.jpg');
const SOURCE_STAGE_DIRS = ['qingyu', 'yunlong', 'yange'].map(b => join(gen, b, 'stages'));

const { affinity } = JSON.parse(await readFile(join(root, 'mod-kit/numbers-progress.json'), 'utf8'));

const { phases } = JSON.parse(await readFile(join(root, 'src/modules/contentPacks/packs/characters/character-phases.json'), 'utf8'));

// 只解析作者合同里的数字条件。非法档名、越界下标在写任何关卡之前报错。
export function resolveAffinityTierRefs(mod, characterPhases = phases) {
  for (const event of mod.scenario?.events ?? []) {
    for (const action of event.playerCompletionContract?.actions ?? []) {
      for (const condition of action.visibleWhen ?? []) {
        const ref = condition.value;
        if (typeof ref !== 'string') continue;
        if (ref.startsWith('phase.')) {
          const row = characterPhases.find(p => p.attitudeTiers && condition.path === 'favor.' + p.actorId)
            ?.attitudeTiers.find(t => t.textId === ref);
          const min = row && attitudeMinimum(row, affinity);
          if (!Number.isInteger(min)) throw new Error(event.id + ' invalid attitude reference ' + ref);
          condition.value = min;
          continue;
        }
        if (!ref.startsWith('affinity.tiers.')) continue;
        const match = /^affinity\.tiers\.([a-zA-Z0-9_]+)\.([01])$/.exec(ref);
        const value = match && Object.hasOwn(affinity.tiers, match[1]) && affinity.tiers[match[1]][match[2]];
        if (!Number.isFinite(value)) throw new Error(event.id + ' invalid affinity tier reference ' + ref);
        condition.value = value;
      }
    }
  }
  return mod;
}

export async function syncBuiltinModData({ generatedRoot = gen, outputDir = outDir, selectedBooks = books, authorityCatalog } = {}) {
  authorityCatalog ||= await loadTrackedCanonAuthorityOverlays();
  const prepared = [];
  const hash = createHash('sha256');
  const ids = [];
  const appliedAuthority = new Set();
  for (const book of selectedBooks) {
    const stageDir = join(generatedRoot, book, 'stages');
    for (const f of (await readdir(stageDir)).filter(n => n.endsWith('.json') && !n.endsWith('.uncertainties.json')).sort()) {
      const text = await readFile(join(stageDir, f), 'utf8');
      const mod = JSON.parse(text);
      const id = mod.manifest?.id;
      if (!id) throw new Error(`${book}/${f} 缺 manifest.id`);
      // generated remains the source; tracked overlays close I1-I4 builtins without unignoring generated.
      const authority = await applyTrackedCanonAuthorityOverlay(mod, authorityCatalog);
      resolveAffinityTierRefs(mod);
      if (authority.matched) appliedAuthority.add(id);
      const pretty = `${JSON.stringify(mod, null, 2)}\n`;
      if (ids.includes(id) || !/^[a-z0-9._-]+$/i.test(id)) throw new Error(`重复或非法 manifest.id: ${id}`);
      prepared.push({ id, pretty });
      hash.update(id).update(pretty);
      ids.push(id);
    }
  }
  await assertCanonAuthorityOverlaysApplied(appliedAuthority, authorityCatalog);
  const version = hash.digest('hex').slice(0, 12);
  // 先完成所有JSON、人工overlay、重复ID和全目录覆盖检查；任何漂移均不触碰现有内置关。
  // Preserve files; overwrite only the fully validated prepared stages.
  await mkdir(outputDir, { recursive: true });
  for (const { id, pretty } of prepared) await writeFile(join(outputDir, `${id}.json`), pretty);
  await writeFile(join(outputDir, '..', 'manifest.json'), `${JSON.stringify({ version, ids }, null, 2)}\n`);
  return { ids, version };
}

// 持久化世界地图背景到 dist(devServer 静态目录;webpack output.clean 会清,故每次同步重建)
async function copyWorldMap() {
  if (!existsSync(WORLD_MAP_ASSET)) {
    console.warn('世界地图底图缺失：待总策划从 Mac 拷入 src/assets/world-map/liuchao-world-map.jpg；本次构建无底图');
    return;
  }
  try {
    const distDir = join(root, 'dist');
    await mkdir(distDir, { recursive: true });
    await copyFile(WORLD_MAP_ASSET, join(distDir, 'liuchao-world-map.jpg'));
    console.log('世界地图背景 → dist/liuchao-world-map.jpg');
  } catch (e) {
    console.warn('世界地图背景拷贝失败:', e.message);
  }
}

async function run() {
  const present = SOURCE_STAGE_DIRS.filter(d => existsSync(d));
  if (present.length === 0) {
    // 无源树：不删不写 builtins，确认已提交投影在
    if (!existsSync(join(root, 'src/modules/scenarioMods/builtins/manifest.json'))) throw new Error('无源树且缺已提交 builtins/manifest.json');
    console.log('无源树，沿用已提交 builtins');
    await copyWorldMap();
    return { fallback: true };
  }
  // 半套源树仍 fail closed，不静默
  if (present.length !== SOURCE_STAGE_DIRS.length) {
    const missing = SOURCE_STAGE_DIRS.filter(d => !present.includes(d)).map(d => relative(root, d));
    throw new Error(`源树不完整：缺 ${missing.join('、')}`);
  }
  // fail closed before deleting the tracked builtins: this source tree is gitignored,
  // so a regressed local/NAS copy must never silently overwrite a known-good bundle.
  await validateQingyuStage01AuthorityFile();
  const authorityCatalog = await loadTrackedCanonAuthorityOverlays();
  const { ids, version } = await syncBuiltinModData({ authorityCatalog });
  console.log(`内置 ${ids.length} 个 mod → src/modules/scenarioMods/builtins/data/，version=${version}`);

  await copyWorldMap();
  return { fallback: false };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const { fallback } = await run();
    if (fallback) await checkContentPacks(); else await writeContentPacks();
  } catch (e) { console.error(e); process.exitCode = 1; }
}
