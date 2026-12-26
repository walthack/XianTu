/**
 * 8095 切片 · 地图展示投影（纯函数）。
 *
 * 权威地点只读自主仓地点表；这里只做展示层的三件事：
 * 1. 六处地点例外（登记在切片展示配置里，逐 id 带预期原国别与原坐标）：源值与登记一致才套展示动作，
 *    不一致就标出 drift、不盲套旧规则。展示分组不回写正式国别，不参与剧情判定。
 * 2. 先按有效坐标与隐藏标记过滤，再同坐标归组；每组按「有入口的点 → 首选名单 → 首项」选代表点，保留组员 id。
 * 3. 逐国计数按代表点算。
 */

export interface LocationEntry { id?: string; definition?: { id?: string; name?: string; type?: string; description?: string; country?: string; region?: string; coordinates?: { x?: unknown; y?: unknown } } }
export interface LocationException { id: string; expect: { country: string; x: number; y: number }; action: 'hideWorldMark' | 'displayNation'; displayNation?: string }
export interface NationDef { id: string; country: string[]; [key: string]: unknown }
export interface MapConfig { width: number; height: number; coordScale: number; maxScale?: number; prefer: string[]; typeClass?: Record<string, string>; typeName?: Record<string, string> }

export interface MapPoint {
  id: string; name: string; type: string; country: string; desc: string; x: number; y: number;
  /** 展示用国别分组（切片诸国索引的 id）；与正式国别不同的只有登记过的例外。 */
  nation: string;
  /** 同坐标组的全部成员 id（含代表点自己）。 */
  members: string[];
  /** 这个点（或组员）有没有可进入的场。 */
  playable: boolean;
  /** 登记过的例外：保留源值供诊断。 */
  coordAnomaly?: { action: string; displayNation?: string; sourceCountry: string; sourceX: number; sourceY: number };
}
export interface SliceMap {
  width: number; height: number; coordScale: number;
  points: MapPoint[];
  /** 不在世界层画点的 id（例外里登记为隐藏的；城内节点不受影响）。 */
  hideWorldMark: string[];
  /** 例外 id → 展示国别（前端只消费这一份，不得再叠第二套修补）。 */
  displayNation: Record<string, string>;
  /** 逐国代表点计数。 */
  nationCounts: Record<string, number>;
  /** 源值与登记不一致、或登记的 id 在地点表里找不到：不套展示动作，等人工复核。 */
  drift: Array<{ id: string; why: string }>;
  groups: number;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** 例外是否仍与源值一致。 */
export function exceptionDrift(entry: LocationEntry | undefined, ex: LocationException): string {
  const d = entry?.definition;
  if (!d) return '地点表里没有这个 id';
  const x = num(d.coordinates?.x), y = num(d.coordinates?.y);
  const diffs: string[] = [];
  if ((d.country || '') !== ex.expect.country) diffs.push(`国别 ${d.country || '空'}≠登记 ${ex.expect.country}`);
  if (x !== ex.expect.x || y !== ex.expect.y) diffs.push(`坐标 ${x},${y}≠登记 ${ex.expect.x},${ex.expect.y}`);
  return diffs.join('；');
}

export function buildSliceMap(input: {
  entries: readonly LocationEntry[];
  config: MapConfig;
  nations: readonly NationDef[];
  exceptions: readonly LocationException[];
  /** 有入口的地点 id（来自范围表）。 */
  playableIds: readonly string[];
}): SliceMap {
  const { entries, config, nations, exceptions, playableIds } = input;
  const byId = new Map<string, LocationEntry>();
  for (const e of entries) { const id = e.definition?.id || e.id; if (id) byId.set(id, e); }

  const drift: SliceMap['drift'] = [];
  const hide = new Set<string>();
  const displayNation: Record<string, string> = {};
  const anomaly = new Map<string, LocationException>();
  for (const ex of exceptions) {
    const why = exceptionDrift(byId.get(ex.id), ex);
    if (why) { drift.push({ id: ex.id, why }); continue; }
    anomaly.set(ex.id, ex);
    if (ex.action === 'hideWorldMark') hide.add(ex.id);
    else if (ex.action === 'displayNation' && ex.displayNation) displayNation[ex.id] = ex.displayNation;
  }

  const nationOf = (id: string, country: string): string =>
    displayNation[id] || nations.find(n => n.country.includes(country))?.id || '';

  type Raw = Omit<MapPoint, 'members' | 'playable'>;
  const groups = new Map<string, Raw[]>();
  for (const e of entries) {
    const d = e.definition;
    const id = d?.id || '';
    const x = num(d?.coordinates?.x), y = num(d?.coordinates?.y);
    if (!d || !id || x === null || y === null || hide.has(id)) continue;
    const ex = anomaly.get(id);
    const point: Raw = {
      id, name: d.name || '', type: d.type || '', country: d.country || '', desc: d.description || '', x, y,
      nation: nationOf(id, d.country || ''),
      ...(ex ? { coordAnomaly: { action: ex.action, displayNation: ex.displayNation, sourceCountry: d.country || '', sourceX: x, sourceY: y } } : {}),
    };
    const key = `${x},${y}`;
    const list = groups.get(key);
    if (list) list.push(point); else groups.set(key, [point]);
  }

  const playable = new Set(playableIds);
  const points: MapPoint[] = [...groups.values()].map(group => {
    const main = group.find(p => playable.has(p.id)) || group.find(p => config.prefer.includes(p.name)) || group[0];
    return { ...main, members: group.map(p => p.id), playable: group.some(p => playable.has(p.id)) };
  });
  const nationCounts: Record<string, number> = {};
  for (const p of points) if (p.nation) nationCounts[p.nation] = (nationCounts[p.nation] || 0) + 1;

  return { width: config.width, height: config.height, coordScale: config.coordScale, points, hideWorldMark: [...hide], displayNation, nationCounts, drift, groups: points.length };
}
