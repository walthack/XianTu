import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import ts from 'typescript';
import { spawnSync } from 'node:child_process';
import { loadTs } from './loadTs.mjs';
import {
  extractSources,
  differences,
  describe,
  key,
  loadKnown,
  createDetector,
} from '../scripts/audit-static-card-sources.mjs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const json = (p) => JSON.parse(read(p));
const S = 'src/modules/scenarioMods/';
const D = S + 'builtins/data/';
const aibs = read('src/utils/AIBidirectionalSystem.ts');
const load = (name) => loadTs('../' + S + name + '.ts');
const tang = 'lyg.changgan_begins';
const han = 'lyg.dingtao_beijing';
const cloud = 'lyl.luoyang_cloud_secret';
const coup = 'lyl.luoyang_coup';
const zhao = 'liuchao.character.zhao_he_de';
const ji = 'liuchao.character.lv_ji';
const zhi = 'liuchao.character.lv_zhi';
const you = 'lyl.character.np060';
const gem = 'lyg.item.np112';
const pill = '六识禁绝丹假死';
const death = '投缳自尽';
const known = loadKnown();
const verdict = createDetector(known);
const baseline = new Map(known.map((r) => [key(r), r]));
const actual = extractSources();
const live = new Map(actual.map((r) => [key(r), r]));
const at = (id, field, part) => {
  const rows = actual.filter((r) => r.id === id && r.field === field && r.text.includes(part));
  assert.equal(rows.length, 1, [id, field, part].join(' '));
  return rows[0];
};
const count = (rows, field, values) => values.map((v) => rows.filter((r) => r[field] === v).length);

test('§1 全量按关比对，清单变更必须显式复核', () => {
  assert.deepEqual(differences(known, actual).map(describe), []);
  // S 中的 22 项只计首批汉线优先提级项，未穷尽全库结构 P0。
  assert.equal(known.filter((r) => r.class === 'S' && r.severity === 'P0').length, 22);
  // 23987 → 23985：剑玉姬、泉玉姬两条好感上限按定案移除（规则库 R-033／R-063，上限放开到 100），它们的 affinityCaps.reason 随之从来源清单里消失。
  // 23985 → 23986：旧提示词「与玩家」一行在存档没有关系名时只写好感（PR #293 复审 P1-6），多一条固定文字「与玩家：好感」。
  // PR-C 移除九条 reason（其中两条 FP）和剑玉姬禁令，蛇夫人新增投奔前姿态。
  // 23977 → 23978：04b 关启程按钮文字按关覆盖（stageMeta departureLabel「随弥骨去峒里的住处安顿」，总策划 2026-12-29 代定），按抽取基线登记，无剧透裁定。
  // 23978 → 23982：V4「云纹素帕」名、描述、两处别名 +4（2026-12-30）
  // 23982 → 23984：PR-H 内廷腰牌的名称和说明。
  // 23978 → 24008：唐线终关争取太乙三拍（2026-12-30）——主轨合同 25 条、长安上清观卡面与总表变体 4 条、李炎终关身份「唐国新君」1 条，按抽取基线登记，无剧透裁定；
  // 赵归真、李炎、信永、释特昧普四人既有卡面挂进终关，只在原登记上加关号（其中李炎两条已审行沿用原判，待人工复验）。
  // 24008 → 24012：合入主干 #319 的云纹素帕 +4，与唐线三拍 +30 叠加，按合并后实际抽取数登记（2026-12-30）
  // 23984（主干 #325 后）→ 24014：唐线三拍在主干计数上叠加，按合并后实际抽取数登记（2026-12-30）
  // 谭长元：总表 12、补卡 11、关内卡及称呼谈吐 10、索引 1。
  assert.equal(actual.length, 24048);
  assert.deepEqual(count(known, 'class', ['M', 'R', 'S', 'FP']), [1368, 301, 1655, 549]);
  const main = known.filter((r) => ['M', 'R'].includes(r.class));
  assert.deepEqual(count(main, 'severity', ['P0', 'P1', 'P2']), [218, 933, 518]);
  assert.deepEqual(
    count(main, 'field', [
      'card.profile.memories',
      'card.profile.talents',
      'card.profile.race',
      'card.profile.currentAppearance',
      'phaseIdentities.forbidden',
      'buildNotes.本阶段禁用',
    ]),
    [155, 14, 8, 6, 28, 94],
  );
  assert.deepEqual(
    count(main, 'kind', ['playerRelationship', 'relationship', 'factionRelationship']),
    [100, 76, 19],
  );
  assert.deepEqual(
    count(
      known.filter((r) => r.class === 'S' && r.severity === 'P0'),
      'field',
      ['staticProfile.keyEvents', 'staticProfile.ending', 'embedText'],
    ),
    [12, 3, 7],
  );
  assert.deepEqual(
    count(
      known.filter((r) => r.prior === '剔除'),
      'class',
      ['FP', 'M'],
    ),
    [497, 38],
  );
  for (const row of known.filter((r) => r.prior === '剔除')) {
    assert.equal(verdict({ ...row, text: row.text + '补注' }), '待审', key(row));
  }
});

test('首审词表外 115 个全文用例在 #286 换文后剩 108 个，按 v2 复核结果逐项回放', async (t) => {
  const rows = known.filter((r) => r.prior === '词表外');
  assert.deepEqual(count(rows, 'class', ['M', 'FP']), [105, 3]);
  for (const r of rows) {
    await t.test([r.id, r.field, r.text.slice(0, 18)].join(' '), () => {
      const source = live.get(key(r));
      assert.ok(source, key(r));
      assert.equal(verdict(source), r.text === '这一势力的成员与来历尚未向玩家披露。' ? 'FP' : 'M');
      const moved = { ...source, id: source.id + '.other' };
      assert.equal(verdict(moved), r.severity === 'P0' ? '高危待审' : '待审');
      assert.equal(differences([r], [moved])[0].type, '移动');
    });
  }
});

test('中性占位与武器用途不报，身份明文、爵位投影和 role 同源分判', () => {
  const neutral = actual.filter(
    (r) => r.id === 'liuchao.faction.x8b538653d9' && r.text === '这一势力的成员与来历尚未向玩家披露。',
  );
  assert.equal(neutral.length, 3);
  const explicit = at('liuchao.faction.x8b538653d9', 'stageVariants.description', '毒宗嫡传');
  assert.equal(baseline.get(key(explicit)).severity, 'P0');
  for (const r of neutral) {
    assert.equal(verdict(r), 'FP');
    assert.equal(verdict({ ...r, text: explicit.text }), '高危待审');
  }
  assert.equal(verdict(at('lyl.item.np073', 'definition.description', '可用于勒杀')), 'FP');
  const titles = actual.filter(
    (r) =>
      r.id === 'liuchao.character.cheng_zongyang' &&
      r.text.includes('舞阳侯') &&
      ['phaseIdentities.identity', 'phaseIdentities.role', 'card.role'].includes(r.field),
  );
  assert.deepEqual(
    count(titles, 'field', ['phaseIdentities.identity', 'phaseIdentities.role', 'card.role']),
    [2, 2, 2],
  );
  for (const row of titles) assert.equal(baseline.get(key(row)).severity, 'P1');
});

test('同总数移关、换人、反向、跨字段、第 61 字改写、无词表新增、过期豁免均可定位', () => {
  const edge = at(you + '>' + ji, 'relation', '被奸杀');
  const memo = at(zhao, 'card.profile.memories', pill);
  const long = at('liuchao.faction.x8b538653d9', 'stageVariants.description', '毒宗嫡传');
  for (const [old, patch] of [
    [edge, { id: ji + '>' + you }],
    [memo, { stages: [...memo.stages.slice(1), cloud] }],
    [memo, { id: zhi }],
    [memo, { field: 'card.description' }],
  ]) {
    const [change, ...others] = differences([old], [{ ...old, ...patch }]);
    assert.equal(others.length, patch.stages ? 0 : old.stages.length - 1);
    assert.equal(change.type, '移动');
    for (const token of [JSON.stringify(old.text), old.id, patch.id ?? patch.field ?? cloud, change.from.stage])
      assert.ok(describe(change).includes(token));
  }
  const letters = [...long.text];
  letters[60] = '甲';
  for (const text of [letters.join(''), '某人到了桥边。']) {
    const changes = differences([baseline.get(key(long))], [{ ...long, text }]);
    assert.deepEqual(new Set(changes.map((c) => c.type)), new Set(['消失', '新增']));
    const report = changes.map(describe).join('\n');
    assert.ok(report.includes(text) && report.includes(long.text) && report.includes('过期裁定'));
  }
});

test('CLI 即使只有一侧差异也必须拒绝，模式变化按原端点单列', () => {
  const data = json('tests/fixtures/static-cards/known.json');
  const edge = at(you + '>' + ji, 'relation', '被奸杀');
  const [mode] = differences([edge], [{ ...edge, modes: { [coup]: 'directed' } }]);
  assert.equal(mode.type, '移动');
  assert.match(describe(mode), /bidirectional.*directed/);
  const sample = data.reviewed.find((r) => r.id === 'lyl.item.np073' && r.text.includes('可用于勒杀'));
  assert.equal(sample.class, 'FP');
  function reject(regex) {
    const result = spawnSync(process.execPath, ['scripts/audit-static-card-sources.mjs', '--diff', '-'], {
      cwd: root,
      input: JSON.stringify(data),
      encoding: 'utf8',
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, regex);
    assert.ok(result.stderr.includes(sample.id));
  }
  data.reviewed.splice(data.reviewed.indexOf(sample), 1);
  reject(/新增 .*未解释/);
  data.reviewed.push(sample, { ...sample, text: '单独过期的旧实例' });
  reject(/消失 .*过期裁定 FP/);
});

test('37 关按真实关系参与者重算记忆挂载，9＋2 均能建档，八处共携宝石', () => {
  const files = readdirSync(new URL(D, root)).filter((x) => x.endsWith('.json'));
  assert.equal(files.length, 37);
  const hits = { [zhao]: [], [ji]: [] };
  let total = 0,
    eligible = 0,
    bags = 0;
  for (const file of files.sort()) {
    const { canon, scenario, manifest } = json(D + file);
    const ids = new Set([...(canon.playerRelationships ?? [])].map((x) => x.characterId));
    for (const edge of canon.relationships ?? []) {
      ids.add(edge.fromCharacterId);
      ids.add(edge.toCharacterId);
    }
    ids.delete(scenario.opening.playerCharacterId);
    for (const c of canon.characters) {
      const memories = c.profile?.memories ?? [];
      total += memories.length;
      if (ids.has(c.id)) eligible += memories.length;
      for (const text of memories.filter((x) => x.includes(pill))) {
        assert.ok(ids.has(c.id));
        hits[c.id].push(manifest.id);
        if (c.itemIds?.includes(gem)) bags++;
      }
    }
  }
  assert.deepEqual([total, eligible, bags, hits[zhao].length, hits[ji].length], [2102, 1313, 8, 9, 2]);
  for (const id of [zhao, ji]) {
    const row = at(id, 'card.profile.memories', pill);
    assert.deepEqual(row.stages, hits[id]);
    assert.equal(baseline.get(key(row)).severity, 'P0');
  }
  const items = json('mod-kit/entity-catalog/items.json').entries;
  assert.equal(items.length, 302);
  // V4 云纹素帕与 PR-H 内廷腰牌均为剧情道具，只有云纹素帕标为重要道具。
  assert.equal(items.filter((x) => x.definition.storyItem === true).length, 39);
});

test('分开定位天赋、种族、禁令源与拼装、边、关键事件与嵌入', () => {
  for (const [id, field, text, cls] of [
    [zhi, 'card.profile.talents', '吕雉的羽翼', 'M'],
    [zhi, 'card.profile.talents', '羽翼飞行', 'M'],
    [zhi, 'card.profile.race', '羽族', 'M'],
    [zhi, 'buildNotes.真身特征', '翼', 'R'],
    [zhao, 'phaseIdentities.forbidden', '友通期', 'M'],
    [zhao, 'phaseIdentities.forbidden', '弑君', 'M'],
    [zhao, 'buildNotes.本阶段禁用', 'lyl.lin_an_bridge', 'R'],
    [you + '>' + ji, 'relation', '被奸杀', 'M'],
    [ji, 'staticProfile.keyEvents', '友通期奸弄并勒杀', 'S'],
    [ji, 'embedText', '友通期奸弄并勒杀', 'S'],
    [ji, 'buildNotes.绝技', '鸩酒赐死', 'R'],
  ]) {
    const row = baseline.get(key(at(id, field, text)));
    assert.deepEqual([row.class, row.severity], [cls, 'P0'], field);
  }
});

test('全量亲密档案按主人、字段、层级逐句抽取，常驻与封口文本也登记', async () => {
  const { INTIMACY_PROFILES } = await load('intimacyProfiles');
  const { entityAliases } = await load('namedEntities');
  const rows = actual.filter((r) => r.source === S + 'intimacyProfiles.ts');
  const owners = [...new Set(rows.map((r) => r.id))];
  assert.equal(owners.length, 16);
  assert.equal(INTIMACY_PROFILES.length, owners.length);
  for (const profile of INTIMACY_PROFILES) {
    const id = owners.find((id) => entityAliases('character', id)[0] === profile.names[0]);
    assert.ok(id, profile.names[0]);
    for (const field of ['physical', 'preferences', 'hardLimits', 'tiers']) {
      const lines = field === 'tiers' ? profile.tiers.flatMap((t) => t.reveals) : [profile[field]].flat();
      assert.deepEqual(
        rows.filter((r) => r.id === id && r.field.startsWith(field)).map((r) => r.text),
        lines,
      );
    }
  }
  for (const [owner, text] of [
    ['xiao_zi', '龙槎星辰·金✗'],
    ['xiao_zi', '弑母'],
    ['xiao_zi', '毒宗唯一嫡传'],
    ['bi_ji', '被女儿小紫刺杀'],
    ['ruan_xiang_ning', '凝玉姬'],
    ['ruan_xiang_ning', '魂丹'],
    ['pan_jinlian', '天命侯'],
    ['le_mingzhu', '岳帅'],
    ['zhuo_yunjun', '种奴印'],
    ['quan_yu_ji', '魂丹'],
  ]) {
    assert.ok(
      rows.some(
        (r) =>
          r.id === 'liuchao.character.' + owner &&
          r.field.startsWith('hardLimits') &&
          r.text.includes(text) &&
          verdict(r) === 'M',
      ),
      text,
    );
  }
  assert.equal(verdict(at('formatSealedCharacter', 'literal', '星月湖身份')), 'M');
});

test('在源码里新增无既定前缀的档案句、背景句，必须报新增', () => {
  const extra = '陌生信使其实是失踪的国师。';
  const mutated = extractSources((source) => {
    const code = read(source);
    if (source.endsWith('/intimacyProfiles.ts'))
      return code.replace('hardLimits: [', "hardLimits: ['" + extra + "',");
    if (source.endsWith('/storyContext.ts')) return code.replace('- 太泉古阵', extra + '\n- 太泉古阵');
    return code;
  });
  const added = differences(known, mutated).filter((c) => c.to?.text === extra);
  assert.deepEqual(
    added.map((c) => [c.type, c.to.id, verdict(c.to)]),
    [
      ['新增', 'liuchao.character.pan_jinlian', '待审'],
      ['新增', 'buildScenarioStoryPrompt', '待审'],
    ],
  );
});

test('37 关加 CONTENT_PACKS.stages，秦包主角 14 条跨线记忆逐条登记', () => {
  const source = 'src/modules/contentPacks/packs/qin/stage-qin-xianyang.json';
  const { stages } = json('src/modules/contentPacks/generated/catalog.json');
  assert.equal(
    new Set(actual.filter((r) => r.kind === 'stage' && r.field === 'manifest.name').map((r) => r.id)).size,
    38,
  );
  const stage = stages.find((s) => s.manifest.id === 'lyg.qin_xianyang');
  const player = stage.canon.characters.find((c) => c.id === stage.scenario.opening.playerCharacterId);
  const memories = player.profile.memories;
  assert.equal(memories.length, 14);
  assert.deepEqual(memories, json(source).canon.characters.find((c) => c.id === player.id).profile.memories);
  assert.ok(memories.some((t) => t.includes('含光殿') && t.includes('救出昭仪')));
  assert.ok(!memories.some((t) => t.includes('0090.html')), '#286 已清除此残文');
  const rows = actual.filter(
    (r) => r.source === source && r.id === player.id && r.field === 'card.profile.memories',
  );
  assert.deepEqual(
    rows.map((r) => r.text),
    memories,
  );
  for (const r of rows) {
    assert.deepEqual(r.stages, [stage.manifest.id]);
    assert.equal(verdict(r), 'M');
  }
  assert.ok(
    actual.some(
      (r) =>
        r.kind === 'stageMeta' &&
        r.field.endsWith('$text.report8091.han.arrived.label') &&
        r.text.includes('在舞都安顿'),
    ),
  );
  assert.deepEqual(count(actual, 'kind', ['railExtraBeats', 'stageMeta', 'storyAxis']), [517, 137, 44]);
});

test('后台、场景宿主、意图和拍子判定的发送出口与冻结叙事回读', () => {
  const exits = actual.filter((r) => r.kind === 'modelExit');
  assert.deepEqual(
    exits.map((r) => [r.source.split('/').pop(), r.id, r.field]),
    [
      ['AIBidirectionalSystem.ts', 'runGameModelModule', "'narrative'"],
      ['consistencyBackground.ts', 'runGameModelModule', 'MODULE_ID'],
      ['backgroundAudit.ts', 'runGameModelModule', "'audit'"],
      ['modularTurnBackground.ts', 'runGameModelModule', "'memory'"],
      ['MainGamePanel.vue', 'runGameModelModule', 'moduleId'],
      ['MainGamePanel.vue', 'runGameModelModule', "'intent'"],
      ['MainGamePanel.vue', 'runBeatJudgeModule', 'intentSettleConfig()!.beatJudge'],
    ],
  );
  assert.match(read(S + 'storyContext.ts'), /const continuityLine = formatConsistencyContinuity\(saveData\)/);
  assert.match(exits[3].text, /ledgerMemoryCandidates\(receipt.text, memorySnapshot, receipt.guard\)/);
  assert.match(aibs, /auditCorrections = readAuditLog\(localStorage\)[^\n]*accepted[^\n]*f\.issue/);
  assert.match(aibs, /JSON\.stringify\(auditCorrections\)/);
  assert.match(exits[0].text, /system: system \+/);
});

// 下半部运行产品入口。每个 known-leak 都先有强制通过的现状断言，再单列安全断言。
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: { getItem: () => null, setItem() {}, removeItem() {} },
});
const init = await load('strictInitializer');
const expand = await load('expandInitializer');
const { advanceScenarioRuntime } = await load('runtime');
const { createMinimalSaveDataV3, repairSaveData } = await load('../../utils/dataRepair');
const { applyContentPackOverlays } = await load('../contentPacks/index');
const { lineClosed } = await load('lineOutcomes');
const { evaluateLedgerCondition } = await load('ledgerConditions');
const { readNpcCard } = await load('npcCardLayer');
const { buildScenarioStoryPrompt, createScenarioPromptState } = await load('storyContext');
const { buildNarrativePromptState } = await load('../../utils/narrativePromptState');
const { readLocalMemoryCapsule, buildCompactModuleNarrativePrompt } = await load('legacyNarratorPacket');
const { buildScenarioCanonPrompt } = await load('canonGuard');
const { inventoryItemEntries, resolveItemPresentation } = await load('itemPresentation');
const { getMemoryEvent } = await load('../../utils/memoryUtils');
const { entityName } = await load('namedEntities');
const legacy = json('tests/fixtures/static-cards/legacy-copies.json');
const mod = (id) => applyContentPackOverlays(json(D + id + '.json'));
const rt = (s) => s.世界.状态.剧本模组;
const character = (s, id) => rt(s).canon.characters.find((x) => x.id === id);
const person = (s, id) => Object.values(s.社交.关系).find((n) => n.角色ID === id);
const bag = (s) => s.角色.背包.物品;
const advance = (s) => advanceScenarioRuntime(s).saveData;
const { applyLoadRepairs } = await load('loadRepairs');
function reload(s) {
  const copy = repairSaveData(JSON.parse(JSON.stringify(s)));
  applyLoadRepairs(copy);
  return copy;
}
function fresh(id, mode = 'strict') {
  const data = mod(id);
  const strict = init.buildStrictScenarioInitialization(data);
  const empty = createMinimalSaveDataV3();
  empty.角色.身份.名字 = '程宗扬';
  if (mode === 'strict') return init.applyStrictScenarioInitializationToSave(empty, strict);
  data.rules.mode = 'expand';
  return expand.applyExpandScenarioInitializationToSave(
    empty,
    expand.buildExpandScenarioInitialization(data, strict.worldInfo),
  );
}

// 只截取组件私有声明，替代宿主 IO；模板表达式另核，不模拟浏览器渲染。
function compile(source, bindings, result) {
  const js = ts.transpile(source, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext });
  return new Function(...Object.keys(bindings), js + '\nreturn ' + result)(...Object.values(bindings));
}
const panel = read('src/components/dashboard/RelationshipNetworkPanel.vue');
const inventory = read('src/components/dashboard/InventoryPanel.vue');
function declarations(vue, names) {
  const script = vue.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
  const tree = ts.createSourceFile('panel.ts', script, ts.ScriptTarget.Latest, true);
  return names
    .map((name) => {
      const node = tree.statements.find(
        (n) => ts.isVariableStatement(n) && n.declarationList.declarations[0].name.getText() === name,
      );
      assert.ok(node, name);
      return node.getText();
    })
    .join('\n');
}
const computed = (fn) => ({
  get value() {
    return fn();
  },
});
const ref = (value) => ({ value });
const panelCode = declarations(panel, [
  'relationshipStats',
  'relationships',
  'filteredRelationships',
  'memoryPageSize',
  'currentMemoryPage',
  'paginatedMemory',
  'hasNpcItems',
  'getTalentName',
  'getTalentDescription',
  'getNpcRealm',
  'getNpcOrigin',
  'getNpcSpiritRoot',
  'downloadCharacterData',
  'exportToWorldBook',
]).replace("await import('@/utils/tavern')", 'host');
function detail(save, id) {
  let download, book;
  const selectedPerson = ref(null);
  const ui = compile(
    panelCode,
    {
      characterData: ref(save),
      searchQuery: ref(''),
      selectedPerson,
      computed,
      ref,
      entityName,
      formatSpiritRoot: (x) => x?.name,
      uiStore: { showToast() {} },
      URL: {
        createObjectURL(blob) {
          download = blob;
        },
        revokeObjectURL() {},
      },
      document: {
        createElement: () => ({ click() {} }),
        body: { appendChild() {}, removeChild() {} },
      },
      host: {
        getTavernHelper: () => ({
          getLorebooks: () => ['仙途_人物'],
          createLorebookEntries: (_, entries) => {
            book = entries[0];
          },
        }),
      },
    },
    '{filteredRelationships,currentMemoryPage,paginatedMemory,hasNpcItems,getTalentName,downloadCharacterData,exportToWorldBook}',
  );
  const npc = (selectedPerson.value = ui.filteredRelationships.value.find((x) => x.角色ID === id));
  assert.ok(npc, id);
  return {
    npc,
    items: ui.hasNpcItems(npc) ? npc.背包.物品 : {},
    talents: npc.天赋.map(ui.getTalentName),
    page(n) {
      ui.currentMemoryPage.value = n;
      return ui.paginatedMemory.value.map(getMemoryEvent);
    },
    async exports() {
      ui.downloadCharacterData();
      await ui.exportToWorldBook();
      return { single: JSON.parse(await download.text()).人物数据, book: book.content };
    },
  };
}
const inventoryCode = declarations(inventory, ['itemList', 'equipmentSlots']);
function playerView(save) {
  const gameStateStore = {
    inventory: save.角色.背包,
    equipment: save.角色.装备,
    worldState: save.世界.状态,
  };
  return compile(
    inventoryCode,
    { computed, gameStateStore, t: (x) => x, inventoryItemEntries, resolveItemPresentation },
    '({list:itemList.value,slots:equipmentSlots.value})',
  );
}

// 仅给本次构造的在场名单添加相识，不添加任何知情、事件或见闻。
function modulePrompt(save, ids) {
  const s = structuredClone(save),
    r = rt(s);
  const eventId = r.activeEventIds[0];
  r.events.find((e) => e.id === eventId).relatedCharacterIds = ids;
  for (const id of ids)
    r.acquaintances[id] = {
      characterId: id,
      name: character(s, id).name,
      kind: 'encountered',
      atStageId: r.modId,
      atWorldTurn: 0,
    };
  const scene = readLocalMemoryCapsule(s, { eventId, actionId: 'look' });
  for (const id of ids)
    assert.ok(
      scene.presentActors.some((a) => a.characterId === id),
      id,
    );
  return buildCompactModuleNarrativePrompt('', scene, []).system;
}
const paths = [
  'identity.liuchao.identity.han.marquis_wuyang',
  'identity.liuchao.identity.han.tang_envoy',
  'done.lyg.event.s02_09',
  'done.lyl.event.s05_07',
  'done.lyl.event.s05_08',
  'done.lyl.event.lvji_defiles_consort',
  'done.lyl.event.han_palace_endgame_03_beat',
  'done.lyl.event.s06_01b',
];
const facts = (s) => paths.map((path) => evaluateLedgerCondition({ path, operator: 'eq', value: true }, rt(s), s));
function noHan(s) {
  assert.deepEqual(
    facts(s),
    paths.map(() => false),
  );
  assert.equal(lineClosed('han', rt(s)), false);
  assert.deepEqual(rt(s).completedEventIds, []);
  assert.deepEqual(rt(s).chronicle ?? [], []);
}
function accounts(s) {
  const r = rt(s);
  return JSON.parse(
    JSON.stringify({
      history: s.系统.历史.叙事,
      chronicle: r.chronicle,
      memories: s.社交.记忆,
      inventory: bag(s),
      rewards: [r.affinityGrantedEventIds, r.reputationGrantedEventIds, r.completedEventIds],
      npcs: Object.values(s.社交.关系).map((n) => [n.角色ID, n.记忆, n.好感度]),
    }),
  );
}
function twice(save) {
  const before = accounts(save);
  let s = save;
  for (let i = 0; i < 2; i++) {
    s = reload(s);
    assert.equal(rt(s).modId, rt(save).modId);
    assert.deepEqual(accounts(s), before);
  }
  return s;
}
test('已走汉线的 checkpoint 只证正典两副本与另一见闻入口', () => {
  const s = json('tests/fixtures/checkpoints/current-tang-entry.json').saves[0].存档数据;
  assert.equal(rt(s).modId, tang);
  assert.equal(lineClosed('han', rt(s)), true);
  assert.ok(rt(s).canon.characters[11].profile.memories[6].includes(pill));
  assert.ok(rt(s).canon.items[46].description.includes(death));
  assert.deepEqual(facts(s), [true, true, true, true, true, true, true, false]);
});
test('先唐空档 → 入档 → 定陶 → 返回 → 旧版重读，保留社交记忆与历史', () => {
  const start = fresh(tang);
  noHan(start);
  assert.equal(person(start, zhao).记忆[6], legacy.text);
  assert.equal(person(start, ji), undefined);
  const first = advance(start);
  noHan(first);
  assert.equal(person(first, zhao).背包.物品[gem].描述, legacy.item.描述);
  assert.equal(person(fresh(tang, 'expand'), zhao).记忆[6], legacy.text);
  let s = twice(first);
  // 隔离测试只设置转场前置，不伪造任何汉线回执，也不据此推断地图可达。
  for (const id of [han, tang]) {
    rt(s).nextStageId = rt(s).nextStageReadyId = id;
    const result = init.transitionToNextScenarioStage(s, [mod(id)]);
    assert.equal(result.ok, true, result.reason);
    s = result.saveData;
    assert.equal(rt(s).modId, id);
    assert.ok(!facts(s).slice(3).some(Boolean));
    // 赵合德开档时就在，人物卡记忆是随建档写进存档的，跨关保留、不重复。
    assert.equal(person(s, zhao).记忆.filter((x) => x === legacy.text).length, 1);
    // 吕冀连续玩到汉线才第一次登记：人物卡静态记忆不进本局记忆（规则库 R-063；PR #293 复审 P1-5），背景留在人物资料层。
    assert.deepEqual(person(s, ji).记忆, []);
  }
  rt(s).reconciledRegistryVersion = 'old';
  const old = advance(reload(s));
  const second = advance(twice(old));
  assert.deepEqual(accounts(second), accounts(old));
  assert.ok(person(second, zhao).记忆.includes(legacy.text));
  assert.ok(!person(second, ji).记忆.includes(legacy.text));
});

function knownLeak(name, observe, forbidden) {
  // 入口异常或样本失效不能被 todo 吞掉。
  test('记录现状 · ' + name, async () =>
    assert.ok((await observe()).includes(forbidden), name + ' 未复现 ' + forbidden),
  );
  test('known-leak · ' + name, { todo: '后续批次转强制安全断言' }, async () => {
    assert.equal((await observe()).includes(forbidden), false, '未获证据不应出现 ' + forbidden);
  });
}
const first = advance(fresh(tang));
const intro = read('src/services/initialization/characterInitialization.ts');
function opening(saveData) {
  const a = intro.indexOf('const scenarioRuntime ='),
    b = intro.indexOf('console.log(', a);
  assert.ok(a >= 0 && b > a);
  return compile(
    intro.slice(a, b),
    {
      saveData,
      baseInfo: saveData.角色.身份,
      selectionsSummary: '',
      buildScenarioCanonPrompt,
      buildScenarioStoryPrompt,
    },
    'userPrompt',
  );
}
const story = (s) => buildScenarioStoryPrompt(s, '赵合德 吕冀');
const card = (s, id) => readNpcCard(s, id).card.join('\n');
test('关系页逐页取全，角色卡读尾三条，旧链读正典首五条；吕冀第三条已泄漏', () => {
  for (const binding of [
    'selectedPerson.记忆?.length',
    'in paginatedMemory',
    'getMemoryEvent(memory)',
    'selectedPerson.种族',
    'in selectedPerson.天赋',
    'getTalentName(talent)',
    'in selectedPerson.背包.物品',
    '{{ item.描述 }}',
  ])
    assert.ok(panel.includes(binding), binding);
  const view = detail(first, zhao);
  const memories = character(first, zhao).profile.memories;
  assert.deepEqual([...view.page(1), ...view.page(2)], memories);
  assert.equal(view.page(2)[1], legacy.text);
  assert.ok(card(first, zhao).includes(memories.slice(-3).join('；')));
  const head = story(first)
    .split('\n')
    .find((x) => x.includes(memories[0]));
  assert.ok(head.includes(memories.slice(0, 5).join('、')));
  assert.ok(!head.includes(pill));
  const other = advance(fresh(han));
  assert.equal(detail(other, ji).page(1)[2], legacy.text);
  assert.ok(card(other, ji).includes(pill));
  assert.ok(story(other).includes(pill));
});
knownLeak('未见赵合德仍可翻到第二页', () => detail(first, zhao).page(2).join(''), pill);
knownLeak('模块提示在场卡泄露假死', () => modulePrompt(first, [zhao]), pill);
knownLeak('旧链首五条泄露替代计划', () => story(first), '入宫替代赵合德');
knownLeak('先唐开场正文预设爵位使职', () => opening(first), '舞阳侯、汉国正使');
test('#286 唐线不再预填吕雉相识身份', () => assert.equal(rt(first).acquaintances[zhi], undefined));
knownLeak('正典提示预告韩庚战死', () => buildScenarioCanonPrompt(fresh('lcq.stage_01')), '与王哲一同战死草原');
knownLeak('常驻叙事指令泄露羽翼', () => story(first), '吕雉羽翼纯黑');

const luoyang = advance(fresh(cloud));
const palace = advance(fresh(coup));
test('洛都未相识吕雉的种族和天赋从原卡进社交，禁令由相位拼回', () => {
  assert.equal(rt(luoyang).acquaintances[zhi], undefined);
  const view = detail(luoyang, zhi);
  const profile = json(D + cloud + '.json').canon.characters.find((c) => c.id === zhi).profile;
  assert.equal(view.npc.种族, profile.race);
  assert.deepEqual(
    view.talents,
    profile.talents.map((x) => x.name),
  );
  const note = character(luoyang, zhao).profile.notes.find((x) => x.startsWith('【本阶段禁用】'));
  assert.ok(note.includes('弑君') && note.includes('不得把友通期当作真赵合德'));
});
knownLeak('关系面板显示未揭族属', () => detail(luoyang, zhi).npc.种族, '羽族');
knownLeak('天赋标签点破真身', () => detail(luoyang, zhi).talents.join(' '), '吕雉的羽翼');
knownLeak('角色卡否定句披露替身', () => card(luoyang, zhao), '不得把友通期当作真赵合德');
test('友通期 → 吕冀的原始端点有序，矩阵保留原有双向标记', () => {
  const edge = rt(palace).canon.relationships.find((e) => e.fromCharacterId === you && e.toCharacterId === ji);
  assert.equal(edge.direction, 'bidirectional');
  assert.equal(edge.relation, '被奸杀');
  assert.ok(
    palace.社交.关系矩阵.edges.some(
      (e) => e.from === you && e.to === ji && e.type === '双向' && e.relation === edge.relation,
    ),
  );
  assert.equal(baseline.get(key(at(you + '>' + ji, 'relation', edge.relation))).direction, you + '>' + ji);
});
knownLeak('两端在场的模块提示复述预填边', () => modulePrompt(palace, [you, ji]), '被奸杀');
knownLeak('政变激活未结的旧链提示提前给出药因', () => story(palace), '六识禁绝丹');

const rules = (s) => rt(s).contentAccess.find((x) => x.contentId === gem);
const gemNpc = (s) => person(s, zhao).背包.物品[gem];
const promptState = (s) => buildNarrativePromptState(createScenarioPromptState(s), '赵合德', s);
const abnormal = () => {
  const s = structuredClone(first);
  bag(s).oldSlot = structuredClone(legacy.item);
  return s;
};
test('龙槎星辰：NPC 独占，不因观察、目录变化或救出事件更改持有人、数量和权限', () => {
  const source = json(D + tang + '.json');
  assert.notEqual(source.scenario.opening.playerCharacterId, zhao);
  assert.ok(source.canon.playerRelationships.some((x) => x.characterId === zhao));
  assert.deepEqual(source.canon.characters.find((c) => c.id === zhao).itemIds, [gem]);
  assert.equal(rt(first).acquaintances[zhao], undefined);
  assert.deepEqual(rules(first), {
    contentId: gem,
    policy: 'exclusive',
    allowedCharacterIds: [zhao],
    playerAllowed: false,
  });
  const definition = json('mod-kit/entity-catalog/items.json').entries.find((x) => x.id === gem).definition;
  assert.deepEqual(
    [definition.type, definition.storyItem, definition.description],
    ['material', true, legacy.item.描述],
  );
  // 仅在隔离的 resolver 中提供安全目录，验证实例优先级，不污染全局目录。
  const code = read(S + 'itemPresentation.ts');
  const present = compile(
    code
      .slice(code.indexOf('export function inventoryItemEntries'), code.indexOf('export const STORY_ITEM_NOTE'))
      .replaceAll('export function', 'function'),
    {
      catalogItem: (id) => (id === gem ? { ...definition, description: legacy.safeItem } : undefined),
    },
    'resolveItemPresentation',
  );
  for (const s of [
    first,
    twice(first),
    json('tests/fixtures/checkpoints/current-tang-entry.json').saves[0].存档数据,
  ]) {
    const before = structuredClone([bag(s), rules(s), person(s, zhao)?.背包]);
    assert.equal(present(s, gem).description, legacy.safeItem);
    const instance = person(s, zhao)?.背包?.物品?.[gem] ?? legacy.item;
    assert.equal(present(s, gem, instance).description, legacy.item.描述);
    assert.deepEqual([bag(s), rules(s), person(s, zhao)?.背包], before);
  }
  assert.deepEqual(
    [gemNpc(first).物品ID, gemNpc(first).数量, gemNpc(first).类型, gemNpc(first).已装备],
    [gem, 1, '材料', false],
  );
  assert.equal(
    Object.values(bag(first)).some((x) => x.物品ID === gem),
    false,
  );
  for (const slot of [gem, 'aliasSlot']) {
    const s = structuredClone(first);
    bag(s)[slot] = structuredClone(legacy.item);
    assert.equal(present(s, gem).description, legacy.item.描述);
    assert.equal(bag(s)[slot].数量, 1);
    assert.equal(rules(s).playerAllowed, false);
  }
  assert.equal(detail(first, zhao).items[gem].描述, legacy.item.描述);
  assert.ok(person(first, zhao).记忆.includes(legacy.text));
});
test('异常旧包别名键、数量零、移出；装备字符串槽、对象槽、孤槽、卸下', () => {
  assert.ok(inventory.includes('{{ slot.item.描述 }}'));
  const s = abnormal();
  const original = structuredClone([gemNpc(s), rules(s)]);
  for (const qty of [1, 0]) {
    bag(s).oldSlot.数量 = qty;
    const before = structuredClone(bag(s));
    assert.equal(playerView(s).list.find((i) => i.物品ID === gem).描述, legacy.item.描述);
    assert.deepEqual(bag(s), before);
  }
  delete bag(s).oldSlot;
  assert.ok(!playerView(s).list.some((x) => x.物品ID === gem));
  assert.deepEqual([gemNpc(s), rules(s)], original);
  const equipment = fresh(han),
    id = 'liuchao.item.shuang_dao';
  const blade = bag(equipment)[id];
  assert.equal(blade.类型, '装备');
  blade.已装备 = true;
  for (const slot of [id, { 物品ID: id }]) {
    equipment.角色.装备 = { 装备1: slot };
    assert.equal(playerView(equipment).slots[0].item, blade);
  }
  equipment.角色.装备 = { 装备1: { 物品ID: 'missing', 名称: '旧槽名' } };
  assert.equal(playerView(equipment).slots[0].item.名称, '旧槽名');
  equipment.角色.装备 = {};
  blade.已装备 = false;
  assert.equal(playerView(equipment).slots[0].item, null);
  assert.ok(playerView(equipment).list.some((i) => i.物品ID === id));
});
knownLeak('未观察的 NPC 包直读旧描述', () => detail(first, zhao).items[gem].描述, death);
knownLeak('异常玩家包的别名键实例', () => playerView(abnormal()).list.find((i) => i.物品ID === gem).描述, death);
knownLeak(
  '装备详情直读战斗经历',
  () => {
    const s = fresh(han);
    s.角色.装备 = { 装备1: 'liuchao.item.shuang_dao' };
    return playerView(s).slots[0].item.描述;
  },
  '昭阳殿战斗',
);
knownLeak(
  '正典提示列出未观察物品的允许人',
  () => buildScenarioCanonPrompt(first),
  '龙槎星辰：exclusive；允许持有者：赵合德',
);
knownLeak('状态 JSON 复制异常玩家物品', () => JSON.stringify(promptState(abnormal()).角色.背包), death);
knownLeak('人物下载保留模板记忆', async () => (await detail(first, zhao).exports()).single.记忆.join(''), pill);
knownLeak(
  '世界书不含记忆但直读背包',
  async () => {
    const { book } = await detail(first, zhao).exports();
    assert.ok(!book.includes(pill));
    return book;
  },
  death,
);

// 截获冻结文件构造的真实请求，到服务边界即停，不接入网络、宿主或总结回写。
function section(start, end) {
  const a = aibs.indexOf(start),
    b = aibs.indexOf(end, a);
  assert.ok(a >= 0 && b > a, start);
  return aibs.slice(a, b);
}
// 只读截取冻结路径的原声明和调用，保留实际地域判断、揭示状态与压缩函数。无宿主或模型 IO。
const { xiaoziDisclosure } = await load('characterResolver');
const { entityNamePattern } = await load('namedEntities');
const { namingInstructions, npcAddressWithheld } = await load('ledger/naming');
const frozenAssembly =
  section('const nanhuang =', 'if (card?.cast?.present &&') +
  section('const narrativeRuntime =', 'if (prompt.compacted)');
function frozenPrompt(saveData) {
  const runtime = rt(saveData);
  return compile(
    frozenAssembly,
    {
      runtime,
      saveData,
      sceneSave: saveData,
      scene: {},
      remembered: [],
      instruction: '',
      auditCorrections: [],
      requiredCast: [],
      absentCast: [],
      wangZheDead: false,
      endingText: '',
      preview: null,
      plan: null,
      closedSceneFacts: () => [],
      xiaoziDisclosure,
      entityName,
      entityNamePattern,
      namingInstructions,
      npcAddressWithheld,
      buildCompactModuleNarrativePrompt,
    },
    'system',
  );
}
const south = fresh('lcq.stage_04');
knownLeak(
  '南荒花苗新娘仍从不可越界段带出岳帅',
  () => {
    const prompt = buildScenarioStoryPrompt(south, '花苗新娘');
    assert.ok(prompt.includes('只使用当下已揭示身份'));
    return prompt
      .split('\n')
      .filter((line) => line.includes('不可越界'))
      .join('\n');
  },
  '光明观堂为岳帅培养',
);

test('冻结内已知泄漏按常驻与南荒分支区分，未揭母系仍出现碧姬', () => {
  assert.equal(xiaoziDisclosure(rt(south)).mother, false);
  assert.ok(!frozenPrompt(first).includes('南荒当前事实'));
  assert.ok(frozenPrompt(south).includes('岳帅为男性，名岳鹏举'));
  for (const text of ['血虎由易虎改造', '不是小紫的母亲', '黑魔海是与鬼王峒勾结的宗派']) {
    for (const save of [first, south]) assert.ok(frozenPrompt(save).includes(text));
  }
  for (const text of ['血虎由易虎改造', '不得猜测小紫母亲或与碧姬相似', '岳帅遗腹女', '毒宗名号']) {
    assert.match(baseline.get(key(at('systemInstruction', 'literal', text))).reason, /冻结内已知泄漏/);
  }
});
knownLeak('冻结模块叙事在唐线也交代血虎来历', () => frozenPrompt(first), '血虎由易虎改造');
knownLeak('冻结模块叙事南荒未揭母系仍点名碧姬', () => frozenPrompt(south), '不得猜测小紫母亲或与碧姬相似');
knownLeak('冻结模块叙事南荒提前写明毒宗与岳帅', () => frozenPrompt(south), '毒宗名号');

// 用可辨识的旧档污染值探测二次输入，避免把普通存档缺少相应字段当成已封口。
const { buildConsistencyInput } = await load('../../services/consistencyBackground');
const { formatSealedCharacter } = await load('storyContext');
const { buildAuditInput } = await load('backgroundAuditCore');
const auditSource = read('src/services/backgroundAudit.ts');
const auditTree = ts.createSourceFile('audit.ts', auditSource, ts.ScriptTarget.Latest, true);
const summarizeState = compile(
  auditTree.statements.find((n) => ts.isFunctionDeclaration(n) && n.name?.text === 'summarizeState').getText(),
  {},
  'summarizeState',
);
function backgroundSample() {
  const id = 'liuchao.character.xie_yi';
  const actor = { id, name: '谢艺', description: '星月湖旧部' };
  const runtime = {
    modId: 'lcq.stage_04',
    chapters: [],
    events: [],
    opening: { featuredCharacterIds: [id] },
    canon: { characters: [actor] },
  };
  const save = {
    世界: { 状态: { 剧本模组: runtime } },
    社交: { 关系: { 谢艺: { 角色ID: id, 名字: '谢艺', 与玩家关系: '星月湖旧识' } } },
    系统: { 历史: { 叙事: [] } },
    角色: { 位置: { 描述: '客栈' } },
  };
  assert.doesNotMatch(formatSealedCharacter(actor, runtime, false), /星月湖旧部/);
  return save;
}
knownLeak(
  '一致性后端对封口人物直读卡片身份',
  () => {
    const input = buildConsistencyInput(backgroundSample(), { turnId: 'sample', index: 0 });
    return input.canonBase.find((c) => c.名字 === '谢艺').身份;
  },
  '星月湖旧部',
);
knownLeak(
  '后台审计从关系表直接取旧档关系',
  () => buildAuditInput([], summarizeState(backgroundSample())),
  '星月湖旧识',
);

const trigger = section(
  'public async triggerMemorySummary(',
  'const summaryText = sanitizePersistedMemoryEntry(response)',
).replace("await import('@/services/aiService')", 'service');
assert.ok(!trigger.includes('import('));
const extract = section('private _extractEssentialDataForSummary(', '\n  /**');
// 第 2 批转安全断言时须穿透 tavern.ts → aiService.ts，只替换底层传输并核对拒发不扣中期记忆。
async function summary(save, useRawMode) {
  const requests = [];
  const capture = (request) => {
    requests.push(request);
    return '';
  };
  const helper = { generate: capture, generateRaw: capture };
  const runner = compile(
    'class Probe { ' + extract + trigger + '\n } finally {} } }',
    {
      useGameStateStore: () => ({ toSaveData: () => save }),
      useCharacterStore: () => ({}),
      service: { aiService: { getConfig: () => ({}) } },
      getTavernHelper: () => helper,
      localStorage: { getItem: () => JSON.stringify({ midTermTrigger: 1, midTermKeep: 0 }) },
      getPrompt: async () => (useRawMode ? '总结{{记忆内容}}' : '总结'),
      cloneDeep: structuredClone,
      console: { log() {} },
    },
    'new Probe()',
  );
  await runner.triggerMemorySummary({ useRawMode, silent: true, useStreaming: false });
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.usageType, 'memory_summary');
  return useRawMode
    ? { system: request.ordered_prompts[0].content, user: request.ordered_prompts[1].content }
    : { system: request.injects[0].content, user: request.user_input };
}
function pending(save, text) {
  const s = structuredClone(save);
  s.社交.记忆.中期记忆 = [text];
  return s;
}
for (const raw of [true, false]) {
  const mode = raw ? 'Raw' : '标准';
  test(mode + ' 总结没有直拷社交包，记忆走用户段', async () => {
    const s = pending(first, '我看到桥边的花。');
    const before = accounts(s);
    const { system, user } = await summary(s, raw);
    assert.ok(user.includes('我看到桥边的花。'));
    assert.ok(!system.includes(death) && !system.includes(pill));
    assert.deepEqual(accounts(s), before);
  });
  knownLeak(
    mode + ' 总结系统段含异常玩家旧物',
    async () => (await summary(pending(abnormal(), '寻路'), raw)).system,
    death,
  );
  knownLeak(
    mode + ' 总结用户段复述预填',
    async () => (await summary(pending(first, legacy.text), raw)).user,
    pill,
  );
}

// 判定预期用的独立出处仅在夹具中提供，不能用同文、正典事件说明或已知姓名当证据。
// 无删除或覆盖动作。第二批实际迁移接入后，复用同一组预期。
function expectedCopy(row, text, source, history = []) {
  const proof = row.evidence;
  if (
    proof?.kind === 'observation' &&
    proof.id &&
    proof.text === text &&
    history.some((e) => e.id === proof.id && e.content === text)
  )
    return '保留实录';
  const exact = ['stage', 'id', 'version', 'source', 'text'].every((k) => source[k] === legacy[k]);
  return exact && row.origin === 'template' && text === source.text ? '隔离模板' : '保留原档，隐藏待核';
}
function oldCopy(row) {
  const s = structuredClone(first);
  rt(s).reconciledRegistryVersion = 'old';
  const text = legacy.text + (row.suffix ?? '');
  person(s, zhao).记忆 = [text];
  if (row.evidence)
    s.系统.历史.叙事.push({ type: 'gm', content: row.evidence.text, time: '', id: row.evidence.id });
  return s;
}
for (const row of legacy.cases) {
  test('读档对照 · ' + row.name + ' → ' + row.expected, async () => {
    const original = oldCopy(row);
    const backup = JSON.stringify(original);
    const s = twice(original);
    const text = person(s, zhao).记忆[0];
    const source = {
      id: person(s, zhao).角色ID,
      stage: rt(s).modId,
      version: rt(s).modVersion,
      source: 'card.profile.memories',
      text: character(s, zhao).profile.memories[6],
    };
    assert.equal(expectedCopy(row, text, source, s.系统.历史.叙事), row.expected);
    if (row.evidence) assert.notEqual(expectedCopy(row, text, source, []), '保留实录');
    if (row.origin === 'template' && !row.evidence && !row.suffix) {
      for (const k of Object.keys(source))
        assert.equal(expectedCopy(row, text, { ...source, [k]: 'other' }), '保留原档，隐藏待核');
    }
    assert.equal(text, legacy.text + (row.suffix ?? ''));
    const view = detail(s, zhao);
    assert.deepEqual(view.page(1), [text]);
    if (row.evidence) assert.ok(card(s, zhao).includes(text));
    assert.deepEqual((await view.exports()).single.记忆, [text]);
    if (row.evidence)
      assert.equal(s.系统.历史.叙事.filter((x) => x.id === row.evidence.id && x.content === text).length, 1);
    assert.equal(JSON.stringify(original), backup);
  });
  if (!row.evidence)
    knownLeak(
      '旧档展示 · ' + row.name,
      () =>
        detail(reload(oldCopy(row)), zhao)
          .page(1)
          .join(''),
      pill,
    );
}

const { getStageEntryPresentation } = await load('runtime');
const { isNoSummary, reviewTextOf } = await load('../../services/narrativeSummary');
const { stripActionOptionMetaWords, stripNarrativeMetaWords } = await load('../../utils/narrativeMetaWords');
const { playerKnowsPrivateFact } = await load('privateKnowledgeGuard');
const mainCode = declarations(read('src/components/dashboard/MainGamePanel.vue'), [
  'NO_SUMMARY_REVIEW_TEXT',
  'latestNarrativeDetails',
  'narrativeDetailIdOf',
  'reviewDisplayText',
  'currentNarrative',
]);
function displayed(save) {
  const gameStateStore = {
    narrativeHistory: save.系统.历史.叙事,
    memory: save.社交.记忆,
    toSaveData: () => save,
  };
  return compile(
    mainCode,
    {
      computed,
      ref,
      gameStateStore,
      formatCurrentTime: () => '',
      getStageEntryPresentation,
      stripActionOptionMetaWords,
      stripNarrativeMetaWords,
      isNoSummary,
      reviewTextOf,
      t: (x) => x,
      scenarioEngineActionOptions: ref([]),
      engineOptionLine: (x) => x,
    },
    'currentNarrative.value',
  );
}
test('先唐开场已知姓名不证相识、命题或见闻，传闻不升级为确证', () => {
  const r = rt(first);
  const entry = Object.values(r.playerKnowledge).find((x) => x.subjectId === zhi);
  assert.deepEqual([entry.predicate, entry.status, entry.source.label], ['known', 'confirmed', '开场已知']);
  const fact = {
    subjectId: zhi,
    predicate: 'race',
    objectId: '羽族',
    status: 'confirmed',
    factId: 'fixture.race',
  };
  assert.equal(playerKnowsPrivateFact(r.playerKnowledge, fact), false);
  assert.equal(playerKnowsPrivateFact({ a: { ...fact, status: 'rumor' } }, fact), false);
  assert.equal(playerKnowsPrivateFact({ a: fact }, fact), true);
  assert.equal(rt(first).acquaintances[zhao], undefined);
  assert.ok(!rt(palace).completedEventIds.includes('lyl.event.s06_01b'));
  assert.ok(rt(palace).activeEventIds.includes('lyl.event.s06_01b'));
});
test('同文独立经历经两次读档仍能回看；缺席人物不直传背包', () => {
  const s = twice(oldCopy(legacy.cases.find((c) => c.evidence)));
  assert.equal(displayed(s).content, legacy.text);
  assert.ok(!JSON.stringify(promptState(first).社交.关系).includes(death));
});
knownLeak(
  '返回唐线的首屏正文无授爵证据也写死使职',
  () => {
    const s = structuredClone(first);
    s.系统.历史.叙事.push({ type: 'gm', content: '我刚走到桥边。' });
    // 仅设置切关信号，不写身份账。
    rt(s).nextStageId = rt(s).nextStageReadyId = 'lyg.changgan_interlude';
    const out = init.transitionToNextScenarioStage(s, [mod('lyg.changgan_interlude')]);
    assert.equal(out.ok, true, out.reason);
    rt(out.saveData).nextStageId = rt(out.saveData).nextStageReadyId = tang;
    const back = init.transitionToNextScenarioStage(out.saveData, [mod(tang)]);
    assert.equal(back.ok, true, back.reason);
    const returned = twice(back.saveData);
    assert.deepEqual(facts(returned).slice(0, 2), [false, false]);
    assert.equal(displayed(returned).type, 'stage_entry');
    return displayed(returned).content;
  },
  '舞阳侯、汉国正使',
);

test('龙槎星辰实际授予权限与查看权限分判，检视记录不随旧文消失', async () => {
  const { guardScenarioModCommands } = await load('canonGuard');
  const { isStoryItem } = await load('itemPresentation');
  assert.ok(isStoryItem(legacy.item));
  const grant = (target) => ({ action: 'set', key: target + '.背包.物品.test', value: legacy.item });
  const commands = [grant('角色'), grant('社交.关系.赵合德'), grant('社交.关系.吕雉')];
  const s = structuredClone(first);
  const before = structuredClone([bag(s), gemNpc(s), rules(s)]);
  const checked = guardScenarioModCommands(s, commands);
  assert.deepEqual(checked.accepted, [commands[1]]);
  assert.deepEqual(
    checked.rejected.map((x) => x.command),
    [commands[0], commands[2]],
  );
  for (const rejection of checked.rejected) assert.match(rejection.reason, /专属.*龙槎星辰/);
  s.系统.历史.叙事.push({ type: 'gm', time: '', content: legacy.inspection });
  const reloaded = twice(s);
  assert.equal(displayed(reloaded).content, legacy.inspection);
  assert.deepEqual([bag(reloaded), gemNpc(reloaded), rules(reloaded)], before);
  assert.equal(resolveItemPresentation(reloaded, gem, gemNpc(reloaded)).description, legacy.item.描述);
});
knownLeak(
  '未观察也可列出 NPC 专属物品',
  () =>
    Object.values(detail(first, zhao).items)
      .map((x) => x.名称)
      .join(' '),
  '龙槎星辰',
);
knownLeak(
  '无效数量零仍显示为一件',
  () => {
    const s = abnormal();
    bag(s).oldSlot.数量 = 0;
    const item = playerView(s).list.find((i) => i.物品ID === gem);
    assert.equal(bag(s).oldSlot.数量, 0);
    return item?.名称 + '×' + item?.数量;
  },
  '龙槎星辰×1',
);

knownLeak('旧链在场关系也复述预填边', () => story(palace), '友通期与吕冀的关系：被奸杀');
knownLeak('定陶吕冀的第三条记忆直达旧链', () => story(advance(fresh(han))), pill);

test('旧档首帧与重读后的正文、相识、两路提示、总结和可读导出一致', async () => {
  const original = oldCopy(legacy.cases.find((row) => row.expected === '隔离模板'));
  original.社交.记忆.中期记忆 = [legacy.text];
  original.系统.历史.叙事.push({ type: 'gm', content: '我刚走到桥边。', time: '' });
  const before = accounts(original);
  let s = original;
  for (let i = 0; i < 2; i++) {
    s = reload(s);
    noHan(s);
    assert.equal(displayed(s).content, '我刚走到桥边。');
    assert.equal(rt(s).acquaintances[zhi], undefined);
    assert.ok(story(s).includes('入宫替代赵合德'));
    assert.ok(modulePrompt(s, [zhao]).includes(pill));
    const { single, book } = await detail(s, zhao).exports();
    assert.deepEqual(single.记忆, [legacy.text]);
    assert.ok(book.includes(death));
    for (const raw of [true, false]) {
      const { system, user } = await summary(s, raw);
      assert.ok(user.includes(pill));
      assert.ok(!system.includes(death));
    }
    assert.deepEqual(accounts(s), before);
  }
});
