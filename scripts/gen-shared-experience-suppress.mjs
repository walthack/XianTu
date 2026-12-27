// 生成「共历加分已停发」对照表（src/modules/scenarioMods/sharedExperienceSuppress.json）：
// 现行内置关（builtins/data）、内容包里的关（catalog.stages）和已挂载的覆盖（catalog.overlays）合成后，
// 逐关列出标了 sharedExperience: "suppress" 的事件 ID。读档时据此给旧档里烘焙的同一事件补标记（sharedExperienceBackfill.ts）。
// 用法：node scripts/gen-shared-experience-suppress.mjs（--check 只比对，不一致时退出码 1）。
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../src/modules/', import.meta.url);
const read = path => JSON.parse(readFileSync(new URL(path, root), 'utf8'));
const out = new URL('scenarioMods/sharedExperienceSuppress.json', root);

export function buildSuppressTable() {
  const catalog = read('contentPacks/generated/catalog.json');
  const dataDir = new URL('scenarioMods/builtins/data/', root);
  const stages = [...readdirSync(dataDir).filter(name => name.endsWith('.json')).sort().map(name => read(`scenarioMods/builtins/data/${name}`)), ...(catalog.stages || [])];
  const table = {};
  for (const stage of stages) {
    const events = new Map((stage.scenario?.events || []).map(event => [event.id, event]));
    for (const overlay of (catalog.overlays || []).filter(item => item.stageId === stage.manifest.id)) for (const event of overlay.events || []) events.set(event.id, event);
    const ids = [...events.values()].filter(event => event.sharedExperience === 'suppress').map(event => event.id).sort();
    if (ids.length) table[stage.manifest.id] = ids;
  }
  return Object.fromEntries(Object.entries(table).sort(([a], [b]) => a.localeCompare(b)));
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const text = `${JSON.stringify(buildSuppressTable(), null, 1)}\n`;
  if (process.argv.includes('--check')) {
    if (readFileSync(out, 'utf8') !== text) { console.error('sharedExperienceSuppress.json 与现行关卡数据不一致：请运行 node scripts/gen-shared-experience-suppress.mjs'); process.exit(1); }
  } else writeFileSync(out, text);
}
