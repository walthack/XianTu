/**
 * 8095 切片 · NPC 现实约束（试验规则，只供切片服务端用，暂不进入正式模块）。
 *
 * 全部是无状态纯函数：规则表与存档快照都由调用方显式传入，这里不读文件、不留模块级状态。
 * - 入库清洗：sanitizeConstraintTable 按字段白名单重建，未知键一律拒收；findForbiddenText 递归拒收本机路径与内部备注哨兵。
 * - 边界计算：blocked > conditional > allowed；条件读不到按「未解除／未满足」处理，activeWhen 读不到按「仍生效」。
 * - 防剧透投影：裁判只拿不透明代号与判别句；执笔只拿当前边界对应的分寸与钩子句。条件原文不出本文件的投影函数。
 */

export type Boundary = 'allowed' | 'conditional' | 'blocked';
export type Attitude = 'willing' | 'guarded' | 'opposed' | 'unknown';
export interface Condition { path: string; operator: string; value?: unknown }
export interface HookLevel { line: string; writer?: string }
export interface BreachText {
  warn: { line: string; tip?: string; writer?: string };
  confirm?: string;
  ending: { title?: string; image?: string; line: string; text: string; writer?: string };
}
export interface NpcConstraint {
  id: string;
  scope: { kind: 'character' | 'faction' | 'scene'; ids?: string[]; members?: string[] };
  category?: string;
  asks: string[];
  judge: string;
  allows?: string;
  lifecycle?: { activeWhen?: Condition[]; requires?: Condition[]; requiresHint?: string; liftedWhen?: Condition[]; onLift?: 'allowed' | 'conditional' };
  attitude: Attitude;
  dc?: number;
  dcLabel?: string;
  surface?: string;
  softRevealHook?: { maxBeforeLift?: number; levels?: HookLevel[] };
  writerNow?: Partial<Record<Boundary, string>>;
  cardHint?: string;
  forceBreachBe?: BreachText;
  status: string;
}
export interface ConstraintTable { version: number; status: string; appliesTo: string; constraints: NpcConstraint[] }
export type Snapshot = Readonly<Record<string, unknown>>;
export interface ActiveConstraint { c: NpcConstraint; boundary: Boundary; lifted: boolean; subjects: string[] }

const SCOPES = ['character', 'faction', 'scene'];
const ATTITUDES = ['willing', 'guarded', 'opposed', 'unknown'];
const OPERATORS = ['eq', 'ne', 'gte', 'lte', 'gt', 'lt', 'in'];
const RANK: Record<Boundary, number> = { allowed: 0, conditional: 1, blocked: 2 };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

// ---------- 入库清洗 ----------

/** 本机路径、文件 URL、盘符路径、私有文件名、草案备注哨兵：出现在任何键或值里都拒收。 */
const FORBIDDEN_TEXT: Array<[string, RegExp]> = [
  ['本机路径', /(?:^|[^\w.])\/(?:Users|home|Volumes|private|var\/folders)\//],
  ['盘符路径', /(?:^|[^A-Za-z])[A-Za-z]:[\\/]/],
  ['文件 URL', /file:\/\//i],
  ['私有文件名', /v7-private|scenes\.mjs|main-repo-adapter|intimacyProfiles|fable-out|constraints-review/i],
  ['草案备注', /draft[：:／/]|待审定|占位 ?id|未经用户审定|口述|TODO|FIXME/i],
];
/** 运行字段之外、只在原稿里出现的键：键名本身就拒收。 */
const FORBIDDEN_KEYS = new Set(['note', 'notes', 'source', 'sources', 'reason', 'liftNote', 'review', 'comment', 'todo', 'draftNote', 'raw', 'original']);

/** 递归扫一份 JSON：返回所有命中的位置与原因（空数组＝干净）。数组、嵌套对象、键名都查。 */
export function findForbiddenText(value: unknown, path = '$'): string[] {
  const out: string[] = [];
  const check = (text: string, at: string) => { for (const [why, re] of FORBIDDEN_TEXT) if (re.test(text)) out.push(`${at}：${why}`); };
  if (typeof value === 'string') check(value, path);
  else if (Array.isArray(value)) value.forEach((v, i) => out.push(...findForbiddenText(v, `${path}[${i}]`)));
  else if (isObj(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) out.push(`${path}.${k}：未审定的内部备注键`);
      check(k, `${path}.${k}（键名）`);
      out.push(...findForbiddenText(v, `${path}.${k}`));
    }
  }
  return out;
}

const TOP_KEYS = ['version', 'status', 'appliesTo', 'constraints'];
const RULE_KEYS = ['id', 'scope', 'category', 'asks', 'judge', 'allows', 'lifecycle', 'attitude', 'dc', 'dcLabel', 'surface', 'softRevealHook', 'writerNow', 'cardHint', 'forceBreachBe', 'status'];
const NESTED_KEYS: Record<string, string[]> = {
  scope: ['kind', 'ids', 'members'],
  lifecycle: ['activeWhen', 'requires', 'requiresHint', 'liftedWhen', 'onLift'],
  condition: ['path', 'operator', 'value'],
  softRevealHook: ['maxBeforeLift', 'levels'],
  level: ['line', 'writer'],
  writerNow: ['blocked', 'conditional', 'allowed'],
  forceBreachBe: ['warn', 'confirm', 'ending'],
  warn: ['line', 'tip', 'writer'],
  ending: ['title', 'image', 'line', 'text', 'writer'],
};

function unknownKeys(value: unknown, allowed: string[], at: string, bad: string[]): void {
  if (!isObj(value)) return;
  for (const k of Object.keys(value)) if (!allowed.includes(k)) bad.push(`${at}.${k}：未知键`);
}

/** 嵌套 schema 的未知键检查（每一层只认白名单里的键）。 */
function schemaIssues(c: unknown, at: string): string[] {
  const bad: string[] = [];
  if (!isObj(c)) return [`${at}：不是对象`];
  unknownKeys(c, RULE_KEYS, at, bad);
  unknownKeys(c.scope, NESTED_KEYS.scope, `${at}.scope`, bad);
  const lc = c.lifecycle;
  unknownKeys(lc, NESTED_KEYS.lifecycle, `${at}.lifecycle`, bad);
  if (isObj(lc)) for (const k of ['activeWhen', 'requires', 'liftedWhen']) {
    const list = lc[k];
    if (Array.isArray(list)) list.forEach((x, i) => unknownKeys(x, NESTED_KEYS.condition, `${at}.lifecycle.${k}[${i}]`, bad));
  }
  const hk = c.softRevealHook;
  unknownKeys(hk, NESTED_KEYS.softRevealHook, `${at}.softRevealHook`, bad);
  if (isObj(hk) && Array.isArray(hk.levels)) hk.levels.forEach((x, i) => unknownKeys(x, NESTED_KEYS.level, `${at}.softRevealHook.levels[${i}]`, bad));
  unknownKeys(c.writerNow, NESTED_KEYS.writerNow, `${at}.writerNow`, bad);
  const fb = c.forceBreachBe;
  unknownKeys(fb, NESTED_KEYS.forceBreachBe, `${at}.forceBreachBe`, bad);
  if (isObj(fb)) { unknownKeys(fb.warn, NESTED_KEYS.warn, `${at}.forceBreachBe.warn`, bad); unknownKeys(fb.ending, NESTED_KEYS.ending, `${at}.forceBreachBe.ending`, bad); }
  return bad;
}

/** 一条约束里所有会进提示词或玩家视野的文案（字段路径 → 文本）。 */
export function constraintTexts(c: NpcConstraint): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const put = (k: string, v: unknown) => { if (typeof v === 'string' && v) out.push([k, v]); };
  const lc = c.lifecycle || {}, hk = c.softRevealHook || {}, fb = c.forceBreachBe;
  put('judge', c.judge); put('allows', c.allows); put('surface', c.surface); put('cardHint', c.cardHint); put('dcLabel', c.dcLabel); put('requiresHint', lc.requiresHint);
  (hk.levels || []).forEach((l, i) => { put(`softRevealHook.levels[${i}].line`, l?.line); put(`softRevealHook.levels[${i}].writer`, l?.writer); });
  for (const [k, v] of Object.entries(c.writerNow || {})) put(`writerNow.${k}`, v);
  if (fb) {
    put('forceBreachBe.warn.line', fb.warn?.line); put('forceBreachBe.warn.tip', fb.warn?.tip); put('forceBreachBe.warn.writer', fb.warn?.writer); put('forceBreachBe.confirm', fb.confirm);
    put('forceBreachBe.ending.title', fb.ending?.title); put('forceBreachBe.ending.line', fb.ending?.line); put('forceBreachBe.ending.text', fb.ending?.text); put('forceBreachBe.ending.writer', fb.ending?.writer);
  }
  return out;
}

/** 结局图只认 art/ 下的站内相对图片路径。 */
const ENDING_IMAGE_RE = /^art\/[\w\-./]+\.(?:png|jpe?g|webp)$/i;
const endingImage = (v: unknown): string => (typeof v === 'string' && ENDING_IMAGE_RE.test(v) && !v.includes('..') ? v : '');

/** 结构体检：返回不合格的原因（空数组＝可加载）。lateWords：调用方给的防剧透词表，命中文案的整条不加载。 */
export function validateConstraint(c: unknown, lateWords?: RegExp): string[] {
  const bad = schemaIssues(c, '$');
  if (!isObj(c)) return bad;
  const rule = c as unknown as NpcConstraint;
  if (!str(rule.id)) bad.push('缺 id');
  const sp = isObj(c.scope) ? c.scope : {};
  if (!SCOPES.includes(String(sp.kind))) bad.push(`scope.kind 不在闭集内（${String(sp.kind)}）`);
  if (sp.kind === 'faction' ? !strs(sp.members).length : !strs(sp.ids).length) bad.push(sp.kind === 'faction' ? '门派约束须显式列出成员（scope.members）' : 'scope.ids 为空');
  if (!strs(c.asks).length) bad.push('asks 为空');
  if (!str(c.judge)) bad.push('缺 judge 判别说明');
  if (!ATTITUDES.includes(String(c.attitude))) bad.push(`attitude 不在闭集内（${String(c.attitude)}）`);
  if (str(c.status) !== 'draft' && str(c.status) !== 'approved') bad.push(`status 须为 draft 或 approved（${String(c.status)}）`);
  const lc = isObj(c.lifecycle) ? c.lifecycle : {};
  for (const k of ['activeWhen', 'requires', 'liftedWhen']) {
    const list = lc[k];
    if (list == null) continue;
    if (!Array.isArray(list) || !list.every(x => isObj(x) && typeof x.path === 'string' && OPERATORS.includes(String(x.operator)))) bad.push(`lifecycle.${k} 不是合法的条件数组`);
  }
  if (lc.onLift != null && lc.onLift !== 'allowed' && lc.onLift !== 'conditional') bad.push(`lifecycle.onLift 不合法（${String(lc.onLift)}）`);
  const fb = rule.forceBreachBe;
  if (fb && !(str(fb.warn?.line) && str(fb.ending?.text) && str(fb.ending?.line))) bad.push('forceBreachBe 须有 warn.line、ending.line 与 ending.text');
  if (fb?.ending?.image != null && !endingImage(fb.ending.image)) bad.push('forceBreachBe.ending.image 不是 art/ 下的站内图片路径');
  if (lateWords) for (const [k, t] of constraintTexts(rule)) { const m = lateWords.exec(t); if (m) bad.push(`${k} 命中后期词「${m[0]}」`); }
  bad.push(...findForbiddenText(c));
  return bad;
}

/**
 * 整表清洗：结构不符、未知键、路径或备注哨兵、id 重复，任何一条不合格都整表拒收（抛错，由调用方阻断接管）。
 * knownSubject：可选，核对 character／faction 约束引用的人物 id 是否存在。
 */
export function sanitizeConstraintTable(raw: unknown, opts: { lateWords?: RegExp; knownSubject?: (id: string) => boolean } = {}): ConstraintTable {
  const bad: string[] = [];
  if (!isObj(raw)) throw new Error('约束表不是对象');
  unknownKeys(raw, TOP_KEYS, '$', bad);
  if (!Array.isArray(raw.constraints)) throw new Error('约束表缺 constraints 数组');
  const seen = new Set<string>();
  raw.constraints.forEach((c, i) => {
    for (const why of validateConstraint(c, opts.lateWords)) bad.push(`constraints[${i}] ${why}`);
    const id = isObj(c) ? str(c.id) : '';
    if (id && seen.has(id)) bad.push(`constraints[${i}] id 重复（${id}）`);
    seen.add(id);
    if (opts.knownSubject && isObj(c) && isObj(c.scope) && c.scope.kind !== 'scene') {
      const miss = strs(c.scope.kind === 'faction' ? c.scope.members : c.scope.ids).filter(x => !opts.knownSubject!(x));
      if (miss.length) bad.push(`constraints[${i}] 引用的人物不在角色总表里：${miss.join('、')}`);
    }
  });
  bad.push(...findForbiddenText({ version: raw.version, status: raw.status, appliesTo: raw.appliesTo }));
  if (bad.length) throw new Error(`约束表不合格：${[...new Set(bad)].join('；')}`);
  return { version: Number(raw.version) || 1, status: str(raw.status), appliesTo: str(raw.appliesTo), constraints: structuredClone(raw.constraints) as NpcConstraint[] };
}

// ---------- 边界计算 ----------

/** 一条条件在快照上的取值：true／false／null（读不到）。快照是 { 路径: 值 } 的扁平表。 */
export function evalCondition(cond: Condition, snap: Snapshot): boolean | null {
  const v = Object.hasOwn(snap || {}, cond.path) ? snap[cond.path] : undefined;
  if (v === undefined || v === null) return null;
  const x = cond.value;
  const num = (fn: (a: number, b: number) => boolean) => (typeof v === 'number' && typeof x === 'number' ? fn(v, x) : null);
  switch (cond.operator) {
    case 'eq': return v === x;
    case 'ne': return v !== x;
    case 'gte': return num((a, b) => a >= b);
    case 'lte': return num((a, b) => a <= b);
    case 'gt': return num((a, b) => a > b);
    case 'lt': return num((a, b) => a < b);
    case 'in': return Array.isArray(x) ? x.includes(v) : null;
    default: return null;
  }
}

/** 实时算一条约束的边界；不生效时 boundary 为 null。缺值与否定比较都不会误解锁（读不到一律不算满足）。 */
export function boundaryOf(c: NpcConstraint, snap: Snapshot): { active: boolean; boundary: Boundary | null; lifted: boolean } {
  const lc = c.lifecycle || {};
  const all = (list?: Condition[]) => (list || []).every(x => evalCondition(x, snap) === true);
  if ((lc.activeWhen || []).some(x => evalCondition(x, snap) === false)) return { active: false, boundary: null, lifted: false };
  if ((lc.liftedWhen || []).length && all(lc.liftedWhen)) return { active: true, boundary: lc.onLift || 'allowed', lifted: true };
  if ((lc.requires || []).length) return { active: true, boundary: all(lc.requires) ? 'allowed' : 'conditional', lifted: false };
  return { active: true, boundary: 'blocked', lifted: false };
}

/** 同一手触及多条：取最严（blocked > conditional > allowed）。 */
export function strictestBoundary(list: Array<Boundary | null | undefined>): Boundary | null {
  return (list || []).reduce<Boundary | null>((m, b) => (b && (m == null || RANK[b] > RANK[m]) ? b : m), null);
}

/** 取在场生效约束：cast＝在场人物的稳定 id；sceneId＝当前场；snap＝存档状态快照。顺序同规则表。 */
export function activeConstraints(rules: readonly NpcConstraint[], input: { cast?: string[]; sceneId?: string; snap?: Snapshot }): ActiveConstraint[] {
  const cast = input.cast || [], sceneId = input.sceneId || '', snap = input.snap || {};
  const out: ActiveConstraint[] = [];
  for (const c of rules) {
    const sp = c.scope;
    const subjects = sp.kind === 'character' ? strs(sp.ids).filter(id => cast.includes(id))
      : sp.kind === 'faction' ? strs(sp.members).filter(id => cast.includes(id))
        : strs(sp.ids).includes(sceneId) ? [sceneId] : [];
    if (!subjects.length) continue;
    const b = boundaryOf(c, snap);
    if (!b.active || !b.boundary) continue;
    out.push({ c, boundary: b.boundary, lifted: b.lifted, subjects });
  }
  return out;
}

// ---------- 防剧透投影 ----------

export interface Names { npc?: string; pron?: string; hero?: string }
const fill = (t: unknown, n: Names): string => str(t).replace(/\{npc\}/g, n.npc || '对方').replace(/\{pron\}/g, n.pron || '她').replace(/\{hero\}/g, n.hero || '主角');

/** 给裁判：不透明代号＋判别句。codes 只留在程序里，lines 才进提示词。 */
export function projectForJudge(entries: readonly ActiveConstraint[]): { codes: Record<string, string>; lines: string[]; force: boolean } {
  const codes: Record<string, string> = {}, lines: string[] = [];
  (entries || []).forEach((e, i) => { const k = `k${i + 1}`; codes[k] = e.c.id; lines.push(`${k}＝${e.c.judge}`); });
  return { codes, lines, force: (entries || []).some(e => !!e.c.forceBreachBe && e.boundary !== 'allowed') };
}

export interface WriterProjection {
  id: string; boundary: Boundary; attitude: Attitude; dc: number; dcLabel: string;
  now: string; allows: string; surface: string; requiresHint: string;
  hooks: Array<{ line: string; writer: string }>; cardHint: string;
  breach: null | { warn: { line: string; tip: string; writer: string }; confirm: string; ending: { title: string; line: string; text: string; writer: string; image: string } };
}

/** 给执笔与结果条：只含当前边界对应的分寸、表层推拒、钩子句、人物表短句；没有任何 lifecycle 条件。 */
export function projectForWriter(entry: ActiveConstraint, names: Names = {}): WriterProjection {
  const c = entry.c, b = entry.boundary, wn = c.writerNow || {}, hk = c.softRevealHook || {}, lv = hk.levels || [], fb = c.forceBreachBe;
  const f = (t: unknown) => fill(t, names);
  return {
    id: c.id, boundary: b, attitude: c.attitude, dc: Number(c.dc) || 0, dcLabel: f(c.dcLabel || '这一步触到{pron}的大忌'),
    now: f(wn[b] || (b === 'conditional' ? wn.blocked : '') || ''), allows: f(c.allows), surface: f(c.surface),
    requiresHint: b === 'conditional' ? f(c.lifecycle?.requiresHint) : '',
    hooks: lv.slice(0, Math.max(0, Math.min(2, Number(hk.maxBeforeLift) || lv.length))).map(l => ({ line: f(l.line), writer: f(l.writer) })),
    cardHint: f(c.cardHint),
    breach: fb && b !== 'allowed' ? {
      warn: { line: f(fb.warn.line), tip: f(fb.warn.tip || '危险：再执意强行，性命难保'), writer: f(fb.warn.writer) },
      confirm: f(fb.confirm || '再强行下去，这一局会就此终了。仍要强行？'),
      ending: { title: f(fb.ending.title || '越界'), line: f(fb.ending.line), text: f(fb.ending.text), writer: f(fb.ending.writer), image: endingImage(fb.ending.image) },
    } : null,
  };
}
