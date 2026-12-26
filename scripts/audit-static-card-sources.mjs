// 方案 B §1。审计的是源码挂载和 buildNotes 拼装，不推断玩家何时知情。
// node scripts/audit-static-card-sources.mjs [--diff [另一份 known.json 或 - 从标准输入读]]
// --dump 只输出候选，不更新裁定。人工核实后逐键增删 known.json。
import { readFileSync, readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const json = (path) => JSON.parse(read(path));
const S = 'src/modules/scenarioMods/';
const D = S + 'builtins/data/';
const packs = 'src/modules/contentPacks/packs/';
const catalog = 'mod-kit/entity-catalog/';
const registry = S + 'builtins/character-registry.json';
const supplement = 'mod-kit/character-registry-supplements.json';
const resolver = S + 'characterResolver.ts';
const han = /[\u4e00-\u9fff]{4}/u;

// 保留审计的 JSON 分隔空格，不替换字符串内的标点。
function literal(value) {
  if (Array.isArray(value)) return '[' + value.map(literal).join(', ') + ']';
  if (value && typeof value === 'object') {
    return (
      '{' +
      Object.entries(value)
        .map(([k, v]) => JSON.stringify(k) + ': ' + literal(v))
        .join(', ') +
      '}'
    );
  }
  return JSON.stringify(value);
}

function visual([key, value]) {
  const list = (xs) => '[' + xs.map((x) => "'" + x.replaceAll("'", "\\'") + "'").join(', ') + ']';
  return key + '=' + (Array.isArray(value) ? list(value) : value);
}

function scanRegistry(source, data, emit) {
  const main = source === registry;
  for (const c of data.characters) {
    const add = emit(source, 'character', c.id);
    if (main) {
      add('canonicalName', c.canonicalName, true);
      add('naming', c.naming);
      for (const key of ['presenceWindow', 'entityType', 'storyChild', 'mustSurvive', 'region']) {
        if (c[key] && typeof c[key] === 'object') add(key, literal(c[key]));
      }
    }
    add('aliases', c.aliases, main);
    add('embedText', c.embedText);
    for (let [key, value] of Object.entries(c.staticProfile)) {
      if (key === 'birthYear') continue;
      if (main) {
        if (key === 'affiliations') value = value.map((a) => (a.faction ?? 'None') + '：' + (a.role ?? 'None'));
        if (key === 'debutLocation') value = value?.scene ?? value;
        if (key === 'crossStageMemories') value = value.map((m) => m.text);
        if (key === 'visualIdentity') value = Object.entries(value).map(visual);
        if (key === 'visualOutfits')
          value = value.map((o) =>
            Object.entries(o)
              .filter(([k]) => ['scope', 'outfit', 'accessories', 'props'].includes(k))
              .map(visual)
              .join(' / '),
          );
      }
      add('staticProfile.' + key, value);
    }
    for (const phase of c.phaseIdentities ?? []) {
      for (const [key, value] of Object.entries(phase)) {
        if (['stageId', 'book', 'seqLo', 'seqHi', 'seq', 'scope', 'source'].includes(key)) continue;
        if (main && ['hideCanonicalAlias', 'identityWithheld', 'blockedStageNotePrefixes'].includes(key)) continue;
        emit(source, 'character', c.id, phase.stageId)('phaseIdentities.' + key, value);
      }
    }
  }
  for (const { id, source: _, staticProfile, ...rest } of data.overrides ?? []) {
    const add = emit(source, 'character', id);
    for (const [k, v] of Object.entries(staticProfile ?? rest)) add('override.staticProfile.' + k, v);
    for (const [k, v] of Object.entries(rest)) add('override.' + k, v);
  }
}

// 与公开 resolveScenarioCharacters 的南荒后处理分开，单独重放原函数和查表顺序。
// 用声明边界取私有函数，不依赖文件行号。边界变动时须复核。
function noteBuilder(registryJson) {
  function declarations(path) {
    return ts.createSourceFile(path, read(path), ts.ScriptTarget.Latest, true).statements;
  }
  const names = new Set([
    'asArray',
    'unique',
    'compact',
    'stagePhase',
    'relationshipPhases',
    'AFTER_TURNING_POINT_RE',
    'phaseProfileValue',
    'stageBookRank',
    'pickOutfitForStage',
    'buildNotes',
    'byId',
    'byName',
    'CARD_TIME_GATE_EXCLUSIONS',
  ]);
  const naming = declarations(S + 'ledger/naming.ts').find((n) => n.name?.getText() === 'isSouthernStage');
  const parts = declarations(resolver).filter((n) => {
    if (ts.isForOfStatement(n)) return n.expression.getText().includes('registryJson');
    const name = ts.isVariableStatement(n) ? n.declarationList.declarations[0].name : n.name;
    return name && names.has(name.getText());
  });
  if (!naming || parts.length !== names.size + 1)
    throw Error('无法重放 buildNotes，请核对私有声明及注册表查找逻辑');
  const body = [naming, ...parts]
    .map((n) => n.getText())
    .join('\n')
    .replaceAll('export function', 'function');
  const js = ts.transpile(body, { target: ts.ScriptTarget.ES2022 });
  return new Function(
    'registryJson',
    'overrides',
    'cardTimeGates',
    'ENEMY_KIND_TYPE',
    js + 'return {byId,byName,stagePhase,buildNotes,gate:CARD_TIME_GATE_EXCLUSIONS}',
  )(
    registryJson,
    json('mod-kit/entity-ledger/overrides.json'),
    json('mod-kit/entity-ledger/card-time-gates.json'),
    'enemy_kind',
  );
}

function scanStage({ manifest, world, scenario, canon, content }, emit, notes) {
  const sid = manifest.id;
  const card = (kind, id, direction) => emit(D + '*', kind, id, sid, direction);
  const add = card('stage', sid);
  for (const [k, v] of Object.entries(manifest)) {
    if (['name', 'description'].includes(k) || (k !== 'id' && typeof v === 'string' && han.test(v)))
      add('manifest.' + k, v);
  }
  for (const k of ['name', 'background', 'era', 'specialRules']) add('world.' + k, world[k]);
  for (const k of ['initialNpcPrivateKnowledge', 'initialPlayerKnowledge', 'undisclosedSelfFacts'])
    add('scenario.' + k, scenario[k]);
  for (const [k, v] of Object.entries(scenario.opening ?? {})) {
    if (k === 'creationPreset') {
      for (const [key, val] of Object.entries(v ?? {})) {
        add(
          'opening.creationPreset.' + key,
          typeof val === 'number' || typeof val === 'boolean' ? literal(val) : val,
        );
      }
    } else add('opening.' + k, v);
  }
  for (const ch of scenario.chapters ?? []) {
    add('chapters.title', ch.title || ch.name);
    add('chapters.description', ch.description || ch.summary);
  }
  for (const c of canon.characters) {
    const put = card('character', c.id);
    put('card.name', c.name, true);
    for (const [k, v] of Object.entries(c)) {
      if (
        ![
          'id',
          'name',
          'gender',
          'affiliations',
          'locationId',
          'skillIds',
          'techniqueIds',
          'itemIds',
          'profile',
          'level',
          'levelSource',
        ].includes(k)
      )
        put('card.' + k, v);
    }
    for (const a of c.affiliations ?? []) {
      put('card.affiliations.role', a.role);
      put('card.affiliations.faction', a.factionName || a.name);
    }
    for (const k of [
      'appearance',
      'personality',
      'origin',
      'notes',
      'memories',
      'talents',
      'race',
      'currentAppearance',
      'speechStyle',
      'spiritRoot',
    ]) {
      put('card.profile.' + k, c.profile?.[k]);
    }
    const entry = notes.byId.get(c.id) || notes.byName.get(c.name);
    if (!entry || notes.gate[sid]?.has(c.id)) continue;
    for (const note of notes.buildNotes(entry, notes.stagePhase(entry, sid), sid)) {
      emit(resolver, 'character', c.id, sid)('buildNotes.' + note.slice(1, note.indexOf('】')), note);
    }
  }
  for (const kind of ['faction', 'location']) {
    for (const x of canon[kind + 's']) {
      for (const k of ['name', 'aliases', 'description', 'features']) card(kind, x.id)('card.' + k, x[k]);
    }
  }
  for (const x of canon.playerRelationships ?? []) {
    for (const k of ['relation', 'memories', 'memeries', 'tags', 'events'])
      card('playerRelationship', x.characterId)(k, x[k], true);
  }
  for (const x of canon.relationships ?? []) {
    const put = card('relationship', x.fromCharacterId + '>' + x.toCharacterId, x.direction ?? 'unspecified');
    for (const k of ['relation', 'tags', 'events', 'memories']) put(k, x[k], true);
  }
  for (const x of canon.factionRelationships ?? []) {
    const put = card(
      'factionRelationship',
      literal([x.fromFactionId, x.toFactionId]),
      x.direction ?? 'unspecified',
    );
    put('relation', [x.relation, x.description], true);
    put('tags', x.tags, true);
  }
  for (const kind of ['item', 'skill', 'technique']) {
    for (const x of content[kind + 's'] ?? []) {
      for (const k of ['description', 'effects', 'name']) card(kind, x.id)('content.' + k, x[k]);
    }
  }
}

function scanCatalog(emit) {
  const skip =
    'id name type grade continentId coordinates country storyItem level bonus skillIds activation factionId unnamed kind lineId title levelSource instances territory headquartersLocationId'.split(
      ' ',
    );
  const variantSkip = 'id type grade continentId coordinates country level storyItem'.split(' ');
  for (const group of [
    'items',
    'locations',
    'factions',
    'skills',
    'techniques',
    'identities',
    'endings',
    'enemies',
  ]) {
    const source = catalog + group + '.json';
    // 保持 §1 的原始 kind（含按文件名去 s 得到的 identitie / enemie）。
    const kind = group.slice(0, -1);
    for (const { id, definition, aliases, stageVariants } of json(source).entries) {
      const put = emit(source, kind, id);
      put('aliases', aliases, true);
      put('definition.name', definition.name || definition.title);
      for (const [k, v] of Object.entries(definition)) {
        if (!skip.includes(k)) emit(source, group === 'enemies' ? 'enemy' : kind, id)('definition.' + k, v);
      }
      for (const [stage, fields] of Object.entries(stageVariants ?? {})) {
        for (const [k, v] of Object.entries(fields)) {
          if (!variantSkip.includes(k) && (Array.isArray(v) || typeof v === 'string'))
            emit(source, kind, id, stage)('stageVariants.' + k, v);
        }
      }
    }
  }
  const index = catalog + 'index.json';
  for (const { id, kind, aliases } of json(index).entries) emit(index, kind, id)('aliases', aliases, true);
}

function scanExtras(emit) {
  const profiles = packs + 'characters/profiles.json';
  const { stance, affinityCaps } = json(profiles);
  const put = (x) => emit(profiles, 'stance', x.entities.map((e) => e.id).join(','));
  for (const row of stance) {
    put(row)('stance.constant', row.constant);
    for (const [k, v] of Object.entries(row.bands ?? {})) put(row)('stance.bands.' + k, v);
  }
  for (const row of affinityCaps) put(row)('affinityCaps.reason', row.reason);

  for (const [source, kind] of [
    ['mod-kit/entity-ledger/overrides.json', 'ledgerOverride'],
    ['mod-kit/quest-log/quests.json', 'quest'],
    ['mod-kit/quest-lines/lines.json', 'questLine'],
    ['mod-kit/quest-lines/resources.json', 'questLine'],
    [packs + 'characters/character-beats.json', 'characterBeat'],
    [packs + 'characters/if-branches.json', 'characterBeat'],
    [packs + 'qingyu/statuses.json', 'status'],
    [packs + 'saiwai/endings.json', 'ending'],
    ['mod-kit/absence-variants.json', 'absence'],
  ]) {
    function walk(value, path) {
      if (Array.isArray(value)) value.forEach((v) => walk(v, path));
      else if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) walk(v, path ? path + '.' + k : k);
      } else if (typeof value === 'string' && han.test(value) && !/(^|\.)_?note$/.test(path)) {
        emit(source, kind, path)(path, value);
      }
    }
    walk(json(source), '');
  }
  for (const [file, anchors] of [
    [
      'storyContext',
      [
        ['阮香凝', '阮香凝:'],
        ['太泉古阵', '- 太泉古阵＝'],
        ['吕雉', '- 羽族：'],
      ],
    ],
    [
      'intimacyProfiles',
      [
        ['吕雉', "'动机纯粹："],
        ['吕雉', "'**唯一可能的达成方式"],
        ['吕雉', "'不得写成情欲驱动"],
      ],
    ],
  ]) {
    const source = S + file + '.ts';
    // §1 的六条指令用实际行号作字段。前缀只用于选行，不参与截断或判级。
    for (const [index, raw] of read(source).split('\n').entries()) {
      const line = raw.trim();
      for (const [id, prefix] of anchors)
        if (line.startsWith(prefix)) emit(source, 'prompt', id)('line.' + (index + 1), line);
    }
  }
}

export function key({ source, kind, id, field, text }) {
  return JSON.stringify([source, kind, id, field, text]);
}

export function extractSources() {
  const rows = new Map();
  const emit = (source, kind, id, stage, mode) =>
    function add(field, value, short = false) {
      if (Array.isArray(value)) return value.forEach((v) => add(field, v, short));
      if (value && typeof value === 'object') value = literal(value);
      if (typeof value !== 'string') return;
      const text = value.trim();
      if (!text || (!short && [...text].length < 2)) return;
      const row = { source, kind, id, field, text, stages: [] };
      const k = key(row);
      if (!rows.has(k)) rows.set(k, row);
      const unit = rows.get(k);
      const stages = unit.stages;
      // 端点先后与数据的双向标志是两个独立维度。仅额外记录偏离默认双向的关。
      if (mode && mode !== 'bidirectional') (unit.modes ??= {})[stage] = mode;
      if (stage && !stages.includes(stage)) stages.push(stage);
    };
  const data = json(registry);
  scanRegistry(registry, data, emit);
  scanRegistry(supplement, json(supplement), emit);
  const notes = noteBuilder(data);
  for (const file of readdirSync(new URL(D, root))
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const stage = json(D + file);
    if (file !== stage.manifest.id + '.json') throw Error('关卡 ID 与文件不符 ' + file);
    scanStage(stage, emit, notes);
  }
  scanCatalog(emit);
  scanExtras(emit);
  return [...rows.values()];
}

export function loadKnown(path = new URL('tests/fixtures/static-cards/known.json', root)) {
  const { reviewed, inventory } = JSON.parse(readFileSync(path === '-' ? 0 : path, 'utf8'));
  const rows = [...reviewed];
  for (const r of reviewed) {
    const ungraded = r.class === 'FP' || (r.class === 'S' && r.field === 'embedText' && r.severity === null);
    const direction =
      r.kind === 'relationship'
        ? r.id
        : r.kind === 'factionRelationship'
          ? JSON.parse(r.id).join('>')
          : r.kind === 'playerRelationship'
            ? 'player>' + r.id
            : undefined;
    if (
      direction !== r.direction ||
      !['M', 'R', 'S', 'FP'].includes(r.class) ||
      ![2, 3, 4].includes(r.batch) ||
      !r.reason?.trim() ||
      (ungraded
        ? r.severity !== null || r.dimension !== null
        : !/^P[012]$/.test(r.severity) || !/^D[1-5]$/.test(r.dimension))
    ) {
      throw Error('缺少有效裁定、理由或跟进批次 ' + key(r));
    }
  }
  // 其余仅是抽取基线，不视为安全裁定。按文件分组，避免重复存储路径。
  for (const [source, units] of Object.entries(inventory)) {
    for (const [kind, id, field, stages, text, modes] of units)
      rows.push({ source, kind, id, field, stages, text, modes });
  }
  const seen = new Set();
  for (const r of rows) {
    if (
      Object.keys(r.modes ?? {}).some((s) => !r.stages.includes(s)) ||
      seen.has(key(r)) ||
      !Array.isArray(r.stages) ||
      new Set(r.stages).size !== r.stages.length ||
      typeof r.id !== 'string' ||
      (!r.id && r.kind !== 'stance') ||
      ![r.source, r.kind, r.field, r.text, ...r.stages].every((x) => typeof x === 'string' && x.trim())
    ) {
      throw Error('重复或无效登记 ' + key(r));
    }
    seen.add(key(r));
  }
  return rows;
}

// 全文与挂载一致才沿用原判，包括 FP。新文本即使没有线索也必须复核。
export function createDetector(expected) {
  const baseline = new Map(expected.map((r) => [key(r), r]));
  const urgent = new Set(expected.filter((r) => r.severity === 'P0').map((r) => r.text));
  return function verdict(row) {
    const known = baseline.get(key(row));
    if (
      known &&
      row.stages.every((stage) => known.stages.includes(stage) && known.modes?.[stage] === row.modes?.[stage]) &&
      Boolean(row.stages.length) === Boolean(known.stages.length)
    )
      return known.class ?? '未判';
    // 只将已审 P0 全文复用作为优先级提示，不把原实体的裁定借给新实体。
    return urgent.has(row.text) ? '高危待审' : '待审';
  };
}

function slots(rows) {
  const index = new Map();
  for (const row of rows) {
    for (const stage of row.stages.length ? row.stages : [null]) {
      const mode = ['relationship', 'factionRelationship'].includes(row.kind)
        ? (row.modes?.[stage] ?? 'bidirectional')
        : '';
      index.set(JSON.stringify([key(row), stage, mode]), { ...row, stage, mode });
    }
  }
  return index;
}

export function differences(expected, actual) {
  const before = slots(expected),
    after = slots(actual);
  const gone = new Map(),
    changes = [];
  for (const [k, r] of before) {
    if (after.has(k)) continue;
    if (!gone.has(r.text)) gone.set(r.text, []);
    gone.get(r.text).push(r);
  }
  for (const [k, r] of after) {
    if (before.has(k)) continue;
    const candidates = gone.get(r.text);
    // 同文优先配回同实体同字段。仅提示可能的移动，不抵扣两侧差异。
    const i = candidates?.findIndex((old) => key(old) === key(r));
    const from = candidates?.splice(i >= 0 ? i : 0, 1)[0];
    changes.push({ type: from ? '移动' : '新增', from, to: r });
  }
  for (const group of gone.values()) for (const from of group) changes.push({ type: '消失', from });
  return changes;
}

export function describe({ type, from, to }) {
  const place = (r) =>
    [
      r.source.endsWith('/*') && r.stage ? r.source.slice(0, -1) + r.stage + '.json' : r.source,
      r.kind,
      r.id,
      r.field,
      r.stage ?? '无关号',
      r.mode,
    ]
      .filter(Boolean)
      .join(' ');
  const parts = [type];
  if (from)
    parts.push(
      '旧键',
      place(from),
      from.class
        ? ['过期裁定', from.class, from.severity, from.reason, '批' + from.batch].filter(Boolean).join(' ')
        : '',
    );
  if (to) parts.push('新键', place(to), '未解释');
  return [...parts, JSON.stringify((to ?? from).text)].filter(Boolean).join(' ');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [mode, path, ...extra] = process.argv.slice(2);
  if (extra.length || (mode && mode !== '--diff' && !(mode === '--dump' && !path)))
    throw Error('参数应为 --dump 或 --diff [known.json]');
  const actual = extractSources();
  if (mode === '--dump') console.log(JSON.stringify(actual));
  else {
    const expected = loadKnown(path);
    const changes = differences(expected, actual);
    const verdict = createDetector(expected);
    for (const change of changes) {
      const tag = change.to ? verdict({ ...change.to, stages: change.to.stage ? [change.to.stage] : [] }) : '';
      console.error(describe(change), tag);
    }
    const count = (cls) => expected.filter((r) => r.class === cls).length;
    console.log(
      '静态卡',
      actual.length,
      '单元',
      actual.reduce((n, row) => n + (row.stages.length || 1), 0),
      '落点',
      ...['M', 'R', 'S', 'FP'].map((c) => c + '=' + count(c)),
      ...['新增', '移动', '消失'].map((t) => t + '=' + changes.filter((c) => c.type === t).length),
    );
    if (changes.length) process.exitCode = 1;
  }
}
