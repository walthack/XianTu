# 内容包合同 v1 · P1-CONTENT-PACK-20261011

用户授权：六项P1“做掉”。目标：新增战斗合同或试玩段落只增改JSON，不写TypeScript import、不增加runtime/AI分支。内容编辑入口是`src/modules/contentPacks/packs/<目录>/manifest.json`；派生`generated/catalog.json`不可手工编辑。打包时自动生成，canon门禁重新校验。

## 作者交付

manifest字段：`schemaVersion:1`、全局唯一`id`；以下都是JSON文件路径：

| 字段 | 文件内容 | 消费点 |
|---|---|---|
| contracts / drafts | 合同对象；draft只校验，不可进入游戏 | sceneModule注册表 |
| statuses | 状态增量数组，不允许覆盖目录id | 状态目录 |
| stages | 完整ScenarioMod；不允许覆盖内置stage id | 内置模组库 |
| overlays | `{stageId,events:[完整事件],chapterBindings?:{章id:[本overlay事件id]}}`数组；挂章只追加去重，不加入必经rail；只允许事件，不写canon角色/年龄/归属 | 加载stage时合并 |
| questLines | 现有quest-line v1的line增量数组 | 人物/支线引擎 |
| entities | `{kind:item/skill/technique,entry:现有CatalogEntry}`数组 | 实体目录 |
| texts | `{全局textId:正文}`对象；开场/固定结局逐字移入 | 正文、人物线文本引用 |
| playtests | 试玩声明数组，含起始/结束stage、结束事件、事件范围、隔离档标记与开场textId | 试玩建档/范围 |
| entries | 首页入口数组；label/route/group/icon/testId，试玩可指定playtestId | 首页Vue数据渲染 |

文件默认相对于pack目录；迁移既有权威允许`src/...`或`mod-kit/...`仓库相对路径。拒绝绝对路径、`..`、符号链接越界与非JSON。不加载任意脚本。各pack按目录排序，id冲突拒绝，不靠后加载覆盖。

playtests支持`extends`，有环或缺父定义拒绝。派生定义保留原存档kind/extensionKey，已有清羽、南荒两期和星月湖标记不改。新入口使用已有通用`/qingyu-opening-playtest`路由并填playtestId：首页自动附pack查询，建档使用声明的characterId/slot/startModId/openingTextId，禁止用正式角色id。当前通用建档仍沿六朝主角的既有创建预设；跨题材角色不在本轮范围。

新增战斗必须引用真实event/action；默认`advance_declared_objective`也必须由该stage事件提供。合同内容修改应提升meta.version，若允许旧场内状态续用须显式列compatibleStateVersions；不得在版本不变时改变正在进行的战斗规则。旧存档最终动作可在hook.compatibleActionIds显式声明（必须存在且不能是prepare），不把旧动作文本塞进识别词表。正文、剧情边界、奖励来源、人物在场名单由剧情策划负责；数值由模块策划打磨，模型仍从API设置读取，不绑提供商。

## 编译、校验与使用

`node scripts/content-packs.mjs`生成；`--check`校验来源并核对产物逐字段一致，过期则失败，不更新catalog。`sync-builtin-mods`同步完关卡再生成；`canon:build`含内容包引用/合同校验。错误不生成新catalog。检查重复id/歧义hook、草稿或待裁定误启用、事件/action、stage schema、试玩终点所属stage、正文、路由、继承环、实体覆盖、人物线结构/引用、状态与合同lint。

hook.completionSceneByOutcome只接受win/lose的固定事实、fallback/factChecks、cast、dayPart、sceneLocation和ledgerEffects字段，主动作与旧动作均需过schema；运行时只把补丁交给账本局部副本，不改保存合同。ledgerEffects为完整对象替换，不做嵌套合并。

通用能力：目标可声明when与targetIds，前置不成立或对象不对只返回可恢复澄清；预览也执行同一前置。settings.judgement可选现有判定种类，缺省仍combat/escape。收束事件可用atClose+when，以真实场内状态决定后果；辅助轨道应声明preserveOnWin，防止赢主目标时被自动补成完成。

F06–F09引用桌面31号作者原件的已定W18–32及裁定#209：F06/F08/F09在04b；05旧id不删除、不复活。F07挂04b既有biling_bay_stance，逃兵旗标使第87章blank_letter_and_dagu的第二动作进入条件盘问合同，未逃兵不插入。F14现有作者草稿无待裁定项，按数据注册为ready；数值初值经必经胜率门禁，超上限warning保留供模块策划调参，不改旧场数值。

## 核心文件冻结

`src/modules/scenarioMods/runtime.ts`与`src/utils/AIBidirectionalSystem.ts`只接受有失败证据的bugfix，不新增事件id/角色id/入口id分支。新内容走pack；新通用结算规则走sceneModule/host或合同字段，并有独立验证。此规则是开发/审查约束，不能由词法检查自动证明一个改动确属bugfix。本轮AI文件无diff；runtime只有已证明的旧动作绕过场面门禁bugfix，共用兼容判定用于入口/结算/地点动作查找，未新增任何剧情ID分支。

## 证据边界

新增JSON合同F14由清单加载，F06–F09与第87章条件合同均经同一加载；控骰回放仅用于合法生成检查点和确定性机制验证。隔离浏览器真实模型/自然骰与回放分开记录。真实玩家体验、长期数值平衡不能由门禁或执行观察替代。正式存档/API不改，不推送。

## 作者来源追溯

F06–F09采用[31号合同原样归档](../../../mod-kit/source-documents/31-南荒全部固定战斗合同草案.md)，[来源记录](../../../mod-kit/source-documents/README.md)包含原路径、保存时间、SHA-256与章节定位。此归档不修改已接入合同或试玩包。

## 2026-10-28 stage 资源引用

`stages` JSON 的值可用单键对象 `{"$text":"正文键"}` 引用该次编译合并的 pack texts，也可用 `{"$num":"story.qin.actionTimeCost"}` 引用数值权威。编译时递归替换后再做完整 stage schema 校验；缺键、混合字段对象立即失败，不生成半份 catalog。runtime 接收的仍是普通 ScenarioMod，不增加 TS 关卡注册或条件分支。

## 2026-11-11 正典 rail 与界面展示字段（秦线 PR B）

三个字段，下一条线照填即可；都只从编译后的 catalog 读，不读存档里烘焙的事件/章对象，旧档不用迁移。

**manifest `rails`**：JSON 文件路径数组（与 `mapEntries` 同做法）。每个文件是 rail 档数组，一关一条：

```json
[{
  "note": "可选，只给作者看，不进 catalog",
  "id": "<rail id>", "modId": "<已有 stage id>", "chapterId": "<该关的 rail 章 id>",
  "orderedEventIds": ["<该关事件 id>", "…"],
  "contracts": [{
    "eventId": "<与 orderedEventIds 同位的事件 id>",
    "mustReach": {"$text": "<正文键>"}, "completionEvidence": [],
    "forbiddenInCanon": [{"$text": "<正文键>"}], "allowedElaboration": {"$text": "<正文键>"}
  }]
}]
```

字段与 `CanonRailProfile` / `CanonRailContract` 相同；文案可写普通字符串或 `{"$text":…}`（引用 pack texts，编译时替换）。编译期校验：只认上列字段；`modId` 是已有 stage（内置或包内），同一 `modId`、同一 `id` 只登记一次；`chapterId` 是该关的章；`orderedEventIds` 不重复且都属于该关；`contracts` 与 `orderedEventIds` 逐位对齐，文案非空。运行时 `CANON_RAIL_PROFILES` = TS 手审档 + catalog `rails` + 生成档，再统一套 `DEFAULT_LINE_EXTRA_RAIL_BEATS`；同一 `modId` 不得同时留在 TS 里（测试钉数组长度等于 modId 去重数）。

**事件 `presentation.uiChapterId`**（包内 stage）：界面章名改标同一关里这一章的标题，不改挂章、activation 与 rail 归属。用于整关停在 rail 章上、后几幕的拍仍要照幕标的情形。未写时 `storyChapterTitle` 用调用方给的回退（通常是当前所在章）。编译期校验指向同一关已有章 id。不进合同哈希（哈希只算 `playerCompletionContract`）。

**章 `presentation.mood`**（包内 stage）：本章配乐，取值必须是 `src/utils/musicLibrary.ts` 的 `MusicMood`（编译期按源码里的类型声明校验）；章 `presentation` 目前只收 `mood`。`resolveMusicMoodForChapter` 先查 catalog，再回退 TS 里的 `CHAPTER_MOOD_MAP` 与模式规则。

秦线示例：`packs/qingyu/rails.json`；`stage-qin-xianyang.json` 后三幕与三个条件拍的 `uiChapterId`、序幕章 `mood: "court"`。

## 2026-11-11 多包与包间依赖（阶段 3a）

**manifest `dependsOn`**（可选，缺省 `[]`）：字符串数组，列出本包要引用的其他包 id。必须是已存在的包、不能是自己、不能重复、不能成环（报错给出环路 `a → b → a`）。可见性按传递闭包算：A 依赖 B、B 依赖 C，则 A 可引用 C 的 id。

**编译顺序**：按 `dependsOn` 拓扑排序，同时就绪的按目录名取；各类条目按这个顺序拼接。下一步表 `lineCompass.lines` 合并后再按 `NATION_LINE_IDS` 稳定排序，右栏线顺序与包顺序无关。

**归属规则**（只在编译期做，catalog 不记归属）：
- 包定义的 id：正文键；包内关的 stage id、事件 id、章 id；任务线 id、beat id；合同 `meta.id`；实体 `entry.id`；lineCompass 的 `lineId`；timeline 插入项、试玩、入口、状态、地图路线、地图入口、暂扣动作、rail 的 `id`；questLineResources 各表的键；overlay 新增的事件（既非内置事件、也非某包关内事件）。内置关（builtins/data）和 mod-kit 的 id 不登记，任何包可引用（到阶段 4 为止）。
- 同一种类的同一 id 由两个包定义 → `<种类> id X defined by both A and B`。不同种类同名不算冲突（如地图入口 `qin` 与线 `qin`）。
- 引用：扫描每个包的原始资产（`$text`／数值解析之前；正文文件的值不扫），对每个字符串（含对象键）取候选：整串；去掉账本前缀 `done|flags|line|acq|identity|knows.player|item|party|deadline|unlock|compass.` 后的部分，及其再去 `.outcome|.from|.status|.state` 后缀；按 `::`、`:` 拆开的各段。候选整串等于某包定义的 id，而定义它的包都不在本包及其依赖闭包内 → `P references X owned by Q; add dependsOn`。只做整串相等，不做子串匹配。
- 地图入口的 `previewTextId`／`returnLabelTextId`／`returnTextId`／`returnChronicleTextId` 写了就必须是已有正文键。

**重建与回滚**：`node scripts/content-packs.mjs` 先纯数据编译（不加载会读 `generated/catalog.json` 的 TS 模块），把新 catalog 写到位（旧文件先备份），再起子进程用 TS 校验器（validator／lint／questLines，它们加载时读磁盘上的 catalog）校验；失败则恢复旧文件（原来没有就删掉新文件）并报错。所以删掉 `catalog.json` 后单次重建即可。`--check` 不写文件：编译结果与磁盘不一致即报过期，一致再做 TS 校验。`compileContentPacks()` 只编译不写，其 TS 校验看到的是磁盘上的 catalog。

## 2026-11-11 秦线独立包（阶段 3b）

秦线是第一个独立的线包：`packs/qin/`，manifest `id: "qingyu.qin"`，`dependsOn: ["qingyu.core"]`。目录里有 `manifest.json`、`stage-qin-xianyang.json`（关）、`qin-texts.json`（关内正文）、`texts.json`（下一步表、地图入口预览与返回的 14 个正文键）、`line-compass.json`（只有 `lineId: "qin"` 一条）、`map-entries.json`（地图入口 `qin`）、`rails.json`。其中 `stage-qin-xianyang.json`、`qin-texts.json`、`map-entries.json`、`rails.json` 从 `packs/qingyu/` 整文件原样移来，`texts.json` 与 `line-compass.json` 是从核心包同名文件里拆出来的；上文「秦线示例」里的 `packs/qingyu/rails.json` 现在在 `packs/qin/rails.json`。
核心包 `packs/qingyu/` 里不再有秦专属 id，`tests/contentPackSplit.test.mjs` 会检查这一点，并把秦包并回核心包后编译，结果必须与拆开时一致（texts 键序与 `version` 除外）。新增线包照这个结构来：一条线一个目录，依赖核心包，只放本线的关、正文、下一步表条目与入口。

## 2026-11-11 线路格式 stageMeta／railExtraBeats／secondaryLines（宋线 S2）

三个 manifest 字段，都是 JSON 文件路径数组，每个文件是数组；三者只建机制，现有线的数据仍在 TS 里，迁哪条线就把那条线的条目从 TS 删掉、写进包里（同一条目两边都有 → 编译报错）。都只按 id 查编译后的 catalog，不读存档里烘焙的事件/章对象。条目里的 `note` 只给作者看，编译时剥掉。

**manifest `stageMeta`**：一关一条，`stageId` 可以是包内关，也可以是内置关（builtins/data，全局 id）：

```json
[{
  "note": "可选",
  "stageId": "<关 id>",
  "defaultLineQuarantined": true,
  "milestoneReward": {"titles": ["<称号>"], "revokeTitles": ["<可选，剥夺的称号>"], "note": "<授予说明>"},
  "presentation": {
    "defaultUiChapterId": "<该关的章 id：本关事件没单写 uiChapterId 时界面标这一章>",
    "chapters": {"<该关的章 id>": {"mood": "<MusicMood>"}},
    "events": {"<该关的事件 id>": {"uiChapterId": "<该关的章 id>", "mood": "<MusicMood>", "objective": "<玩家目标>"}}
  }
}]
```

各键都可选（`stageId` 除外）。编译期校验：只认上列字段；`stageId` 是已有关、全部 stageMeta 里不重复；章、事件属于这一关（事件含 overlay 并入的）；`uiChapterId`／`defaultUiChapterId` 是这一关有标题的章；`mood` 属于 `MusicMood`；`objective` 非空；事件 id、章 id 在全部 stageMeta 里只出现一次；包内关已写 `presentation.uiChapterId` 的事件、已写 `presentation.mood` 的章不得再写。编译器给条目补 `chapterTitles`（章 id → 标题），运行时据此出章名。与 TS 表重复即报错：隔离关在 `canonRail.ts` 的 `TS_DEFAULT_LINE_QUARANTINED_STAGE_IDS`、称号在 `MILESTONE_REWARDS`、目标在 `fixedQuestObjectives.ts`（表与三条特判）、配乐在 `musicLibrary.ts` 的 `CHAPTER_MOOD_MAP`／`EVENT_MOOD_MAP`、章名已由 `storyChapterTitle` 的特判或包内关 presentation 决定（`defaultUiChapterId` 用探针事件查整关特判，内置关另逐个查本关事件）。

读取顺序（新段为空时与原来逐项相同）：
- 启程按钮文字（2026-12-30）：`presentation.departureLabel`（非空字符串，可选）＝这一关走完后跨关启程按钮显示的文字；缺省用 `runtime.ts` 的通用文案。只换显示，读取点 `scenarioMods/stageDeparture.ts`（按钮、任务目标兜底、打字匹配同一来源）。现只有 `lcq.stage_04b_lingfei_baiyi_crisis` 写了。
- 隔离：`DEFAULT_LINE_QUARANTINED_STAGE_IDS`／`isDefaultLineQuarantinedStageId` = TS 表，stageMeta 写了 `true` 的加入、写了 `false` 的去掉。
- 称号：`milestoneRewardFor(stageId)` 先 stageMeta，再 `MILESTONE_REWARDS`。
- 章名 `storyChapterTitle`：地图入口口信拍 → 各关特判（stage_04、04b、临安、汉宫、洛都、长安初定、长安插曲）→ 包内关事件 `presentation.uiChapterId` → **stageMeta 事件 `uiChapterId` → stageMeta `defaultUiChapterId`** → stage_02 地点分段 → 回退。所以迁临安时要在同一 PR 删掉临安特判，否则编译报「shadowed」。
- 配乐：章 = 包内关章 `presentation.mood` → stageMeta 章 mood → `CHAPTER_MOOD_MAP` → 章 id 正则；事件锚点 = stageMeta 事件 mood → `EVENT_MOOD_MAP`。
- 目标：三条特判 → stageMeta 事件 `objective` → `FIXED_QUEST_OBJECTIVE_OVERRIDES` → `event.objective`。

**manifest `railExtraBeats`**：形状同 `canonRail.ts` 的 `DEFAULT_LINE_EXTRA_RAIL_BEATS` 条目，`afterEventId` 与 `beforeEventId` 二选一，文案可用 `{"$text":…}`：

```json
[{"note": "可选", "modId": "<有包 rail 的关>", "afterEventId": "<rail 里已有的事件>",
  "eventIds": ["<该关事件>"],
  "contracts": [{"eventId": "<同位事件>", "mustReach": "…", "completionEvidence": [], "forbiddenInCanon": ["…"], "allowedElaboration": "…"}]}]
```

编译器用 `canonRailMerge.ts` 的 `mergeExtraRailBeats`（运行时 TS 加拍表用的同一个函数，报错文案相同）并进同一次编译里同 `modId` 的包 rail，再过上面 rail 的全部校验；catalog 只存合并后的 rail，没有 `railExtraBeats` 段。`modId` 没有包 rail → 报错。同一 `modId` 的包 rail 不能同时出现在 TS 的 `DEFAULT_LINE_EXTRA_RAIL_BEATS` 里（运行时会再插一次）。

**包 rail 的动态名字**：rail（含加拍）文案里可写 `{{entity:<kind>:<id>}}`（显示名，同 `namedEntities.ts` 的 `entityText`）和 `{{entityLabel:<kind>:<id>:<labelId>}}`（`entityRecognitionLabel`，标签在 `mod-kit/entity-ledger/overrides.json` 的 `recognitionLabels`）。kind 取 character／location／faction／enemy／ending。catalog 里保留模板原样，`canonRail.ts` 合并包 rail 时用 `entityTemplateText` 解析，名字跟着实体总表走。编译期校验写法、实体存在、标签存在；其它 `{{…}}` 一律报错。

**manifest `secondaryLines`**：每条是 `SecondaryLine`（见 `secondaryLines.ts`）加 `after`（插在哪条线后面）和可选 `note`；节点也可带 `note`（TS 里夹在节点之间的 `//` 注释搬到下一个节点的 `note`）：

```json
[{"after": "<已有线 id>", "id": "<新线 id>", "name": "…", "kind": "nation",
  "anchorEventIds": ["<事件>"], "anchorLocationIds": ["<地点>"], "entryHint": "…", "basis": "…",
  "nodes": [{"note": "可选", "reviewSummary": "…", "status": "ready", "stageId": "<关>", "eventId": "<该关事件>"},
            {"reviewSummary": "…", "status": "pending"}]}]
```

编译期校验：只认 `SecondaryLine` 字段加 `after`／`note`；`kind` ∈ sect／nation／commerce／expedition，`status` ∈ ready／new／pending；`ready` 节点的关存在、事件属于该关；锚事件存在（`anchorEventPending: true` 的除外）；`anchorLocationIds` 在 `locations.json`（含别名）；包线之间 id 不重复、不能有两条 `after` 同一条线；`after` 能找到（TS 线或另一条包线，不能成环）、id 不与 TS 线重复（validateWithTs）。运行时 `SECONDARY_LINES` = `mergeSecondaryLines(TS_SECONDARY_LINES, catalog.secondaryLines)`：每条包线紧跟在 `after` 那条后面，输出不带 `after`。

**归属**：`secondaryLines` 的线 id 登记为包定义（种类 `secondaryLine`）；三段里写到的关、章、事件、rail 的 `modId` 走通用字符串扫描，引用别的包定义的 id 要 `dependsOn`（`tests/contentPackLineFormats.test.mjs` 钉住）。注意 `after` 也是普通字符串：核心包下一步表登记了 `lineId` `jin`／`han` 等，包线 `after: "jin"` 会被算成引用核心包。

catalog 新增两个顶层段 `stageMeta: []`、`secondaryLines: []`（为空时 version 也随之变化，内置模组重新播种一次）。

## 2026-11-11 宋线数据进包（宋线 S4）

宋包 `packs/song/`（`id: "qingyu.song"`，`dependsOn: ["qingyu.core"]`）：`rails.generated.json`（宋 6 个生成档）、`rail-extra-beats.json`（宋 13 条加拍，编译时并进上面的档）、`stage-meta.json`（宋 8 关：隔离、称号、章名、配乐、目标）、`secondary-lines.json`（`song` 线，`after: "jin"`）、`line-compass.json`（`lineId: "song"`）、`texts.json`（11 个 `lineCompass.song.*`）。宋 8 关的 stage JSON 仍在 `builtins/data`（全局 id）。

本批对前文的改动：
- `CANON_RAIL_PROFILES` = TS 手审档 → 挂包内关的包 rail（秦）→ 挂内置关的包 rail 与生成档合在一起按 `modId` 排（等于生成器按关文件名写出的顺序），再统一套 TS `DEFAULT_LINE_EXTRA_RAIL_BEATS`。宋 6 档搬进包后数组顺序与搬前相同（`tests/songPackMigration.test.mjs` 钉住）。
- rail 生成器 `build-canon-rail-profiles.mjs`：包 manifest `rails` 里文件名以 `.generated.json` 结尾的文件「认领」其中各档的 `modId`，生成的档写回那个包文件，不进 `canonRailProfiles.generated.json`；手写 rails 文件认领、两个文件认领同一关、认领了却没生成，一律报错（`scripts/canon-rail-routing.mjs`，`tests/canonRailRouting.test.mjs`）。
- 称号：TS 表改名 `TS_MILESTONE_REWARDS`；`MILESTONE_REWARDS` 改为合并值（stageMeta 的 `milestoneReward` 按 catalog 顺序在前，TS 表在后），编译期重复检查查 `TS_MILESTONE_REWARDS`。
- 章名特判里的临安分支已删，改由宋包 stageMeta 的 `defaultUiChapterId` 与首章 10 拍的 `uiChapterId` 供数。

## 2026-11-11 晋线数据进包（晋线 S4）

晋包 `packs/jin/`（`id: "qingyu.jin"`，`dependsOn: ["qingyu.core"]`）：`rails.generated.json`（晋 3 个生成档：stage_07／08／09）、`rail-extra-beats.json`（晋 6 条加拍）、`stage-meta.json`（晋 3 关：10 条目标、1 条事件配乐；晋没有隔离关、称号、章名特判、章配乐、手审 rail 档）、`secondary-lines.json`（`jin` 线，`after: "zhaonan"`）、`line-compass.json`（`lineId: "jin"`）、`texts.json`（9 个 `lineCompass.jin.*`）。晋 3 关的 stage JSON 仍在 `builtins/data`。

与宋不同之处：
- **宋包 `dependsOn` 加了 `qingyu.jin`**：宋线 `after: "jin"` 是对晋包线 id 的引用，归属检查要求宋包能看见晋包（`qingyu.song references jin owned by qingyu.jin`）。晋包不引用宋包定义的任何 id，不成环。包顺序随之为 core → jin → qin → song。
- `CANON_RAIL_PROFILES` 拼装没改：晋没有手审档，3 个生成档进包后照宋 S4 的规则按 `modId` 归位，全表顺序与搬前相同（`tests/jinPackMigration.test.mjs`）。catalog 的 `rails` 段按包顺序拼接，晋档排在秦档之前；运行时只认按关分组后的顺序，不受影响。`tests/contentPackSplit.test.mjs` 的比较口径相应把 `rails` 按 `modId` 排后再比。
- 二级线：`jin` 是包线、`song` 接在它后面（链式 `after`）。`tests/contentPackLineFormats.test.mjs` 的二级线与事件配乐夹具改为从 TS 表动态取第一条现存条目（`TS_SECONDARY_LINES[0]`、`EVENT_MOOD_MAP` 首条），表搬空时须改用合成的临时 TS 条目。
- 未搬（留在 TS）：`eventNarrativeView.ts` `legacyNarrativeVariants` 里 `s07_05_eight_steeds_informed` 的谢艺生还改写（stageMeta 无此字段）；`divergenceLedger.ts` 挂 `s08_06_pursuit_repelled` 的分歧项；别的线挂在晋事件上的节点与锚。

## 2026-11-11 太泉线数据进包（太泉线 S4）

太泉包 `packs/taiquan/`（`id: "qingyu.taiquan"`，`dependsOn: ["qingyu.core", "qingyu.song"]`）：`rails.generated.json`（太泉 3 个生成档：圣果／核心冲突／余波）、`rail-extra-beats.json`（4 条加拍）、`stage-meta.json`（3 关：5 条事件配乐、2 条目标；太泉没有隔离关、称号、章名特判、章配乐、手审 rail 档）、`secondary-lines.json`（`taiquan` 线，`after: "commerce"`）、`line-compass.json`（`lineId: "taiquan"`）、`texts.json`（7 个 `lineCompass.taiquan.*`）。3 关的 stage JSON 仍在 `builtins/data`。

与宋、晋不同之处：
- **太泉包 `dependsOn` 加了 `qingyu.song`**：二级线 `entryHintKeys.variants.song`（进太泉的原著版说法）这个对象键整串等于宋包定义的线 id `song`，归属检查扫对象键，报 `qingyu.taiquan references song owned by qingyu.song`。宋包不引用太泉包定义的任何 id（宋下一步表引用的太泉圣果关是内置关，不归包），不成环；包顺序 core → jin → qin → song → taiquan。键名由 `lineUnlock.ts` 读取，不改名。
- 二级线 `taiquan` 带 `unlock`、`entryHintKeys`（S2 白名单已认，节点 `beforeUnlock` 也已认），原样进包；`entryHintKeys` 里引用的 `line.taiquan.*` 正文键仍在核心包 `texts.json`（不属 `lineCompass.*`，本批不搬），太泉包依赖核心包可见。
- 核心包 `line-compass.json` 里 `taiquan` 原是最后一条，切掉后前一条（`tang`）的 `},` 改成 `}`，其余字节不动；catalog 的 `lineCompass` 段逐字节同搬前。
- 加拍表里领起「汉线补全」的三行注释夹在太泉圣果与太泉余波条目之间、同时领起其后洛都（汉关）条目：TS 里保留，复制进包里第一条余波加拍的 `note`。
- 未搬（留在 TS）：`fixedQuestObjectives.ts` 里 `han_shouyang_gaoyanei` 的 packText 目标特判、`eventNarrativeView.ts` 的 `storyActionPresentation`（同一事件到舞都改写）；`lineUnlock.ts`、`loadRepairs.ts` 的太泉逻辑；别的线挂在太泉事件上的节点。

## 2026-11-11 汉线数据进包（汉线 S4）

汉包 `packs/han/`（`id: "qingyu.han"`，`dependsOn: ["qingyu.core", "qingyu.song"]`）：`rails.generated.json`（汉 5 个生成档；隔离关 `lyl.luoyang_coup` 没有档）、`rail-extra-beats.json`（汉 4 条加拍）、`stage-meta.json`（汉 6 关：隔离 1、称号 2、章名、章配乐 5、事件配乐 7、目标 15）、`secondary-lines.json`（`han` 线，`after: "song"`）、`line-compass.json`（`lineId: "han"`）、`texts.json`（10 个 `lineCompass.han.*`）。汉 6 关的 stage JSON 仍在 `builtins/data`。

与宋、晋不同之处：
- **汉包 `dependsOn` 加了 `qingyu.song`**（`after: "song"`）。包顺序按依赖排为 core → jin → qin → song → han，不再是目录名序：catalog 的 `stageMeta`／`rails`／`secondaryLines` 里汉条目排在最后。
- **`MILESTONE_REWARDS` 合并值改按故事序排**：stageMeta 与 TS 表合并后按 `mainQuestAxis.ts` 的 `STAGE_ORDER` 稳定排序（不在其中的包内关排最后、保持合并前相对顺序）。故事序就是搬迁前 TS 表的原顺序（宋→汉→唐），所以快照钉的数组顺序不变；唐线搬称号时不用再改。
- **章名特判删了汉宫、洛都两处**，改由汉包 stageMeta 供数：汉宫 `defaultUiChapterId`＝「汉宫突入」章、「宫变之夜」8 拍逐事件 `uiChapterId`；洛都只给「洛都风云」4 拍写 `uiChapterId`、不设默认章。导出名 `HAN_PALACE_NIGHT_EVENT_IDS`、`LUOYANG_COURT_EVENT_IDS` 保留（快照钉住），改为从 stageMeta 派生（`stageMeta.ts` 新增 `stageMetaUiChapterEventIds`，按文件顺序）。
- 隔离集合 `DEFAULT_LINE_QUARANTINED_STAGE_IDS` 的成员不变，迭代顺序随包序变了（`lyl.luoyang_coup` 从 TS 段移到末尾）；所有读取方只用 `.has`。
- `dingtao_beijing.json` 里的 3 处 `presentation` 是 `timeline.reveal.presentation`（急报标题与正文），不是界面章名字段，与 stageMeta 不重叠。
- `tests/contentPackLineFormats.test.mjs` 宋 S4 留下的汉夹具（汉宫整关章名特判、洛都封侯称号、`liujian_takes_nangong` 目标、`luoyang_cloud_secret` 章配乐、`luoyang_coup` 隔离、`han` 二级线同 id）改为动态挑：章配乐取 `CHAPTER_MOOD_MAP` 首条、称号取 `TS_MILESTONE_REWARDS[0]`、目标取 `FIXED_QUEST_OBJECTIVE_OVERRIDES` 首键、隔离取 TS 表里非 `lcq.stage_03` 的一条、整关章名特判用表外探针事件按行为挑、二级线同 id 用 `TS_LINE_ID`；表或特判搬空时顶层断言报错，须改用合成的临时条目。
- 未搬（留在 TS）：`LINE_CRITICAL_EVENTS`；别的线挂在汉事件上的节点；`lyl.event.han_shouyang_gaoyanei` 的目标 packText 特判与动作特判（事件属太泉余波关）。

## 2026-11-11 塞外线数据进包（塞外线 S4）

塞外包 `packs/saiwai/`（`id: "qingyu.saiwai"`，`dependsOn: ["qingyu.core"]`）：`rails.json`（塞外 2 个**手审**档：stage_01／02，带 `handReviewed: true`）、`stage-meta.json`（3 关：stage_03 隔离、3 条章配乐、15 条事件配乐、2 条目标）。塞外不是国家线：没有二级线、下一步表、`lineCompass.*` 正文；没有生成档、加拍、称号。3 关的 stage JSON 仍在 `builtins/data`。

与宋、晋、太泉不同之处：
- **手审 rail 档进包**：TS `HAND_REVIEWED_CANON_RAIL_PROFILES` 原样搬进手写 `rails.json`，`entityName(kind,id)`／`entityRecognitionLabel(kind,id,label)` 改写为 `{{entity:kind:id}}`／`{{entityLabel:kind:id:label}}`（运行时解析，结果与搬前逐字相同）。TS 常量保留为空数组。
- **保序靠 `handReviewed: true`**：包 rail 条目可选字段，只收 `true`，只许挂内置关（挂包内关编译报错）。`CANON_RAIL_PROFILES` = TS 手审档 → **包 rail 里 `handReviewed: true` 的档（按包顺序、文件内顺序，运行时去掉该标记）** → 挂包内关的包 rail（秦）→ 其余挂内置关的包 rail 与生成档按 `modId` 排。没写这个字段的手写 rails 文件仍按 `modId` 归位（与原规则相同）。全表顺序与搬前相同（`tests/saiwaiPackMigration.test.mjs`）。
- rail 生成器仍用 `manualStageIds` 排除 stage_01／02；万一生成出来，路由会因手写 `rails.json` 认领而报错（fail closed），不会覆盖。
- 隔离：`lcq.stage_03` 从 TS 隔离表移到 stageMeta `defaultLineQuarantined: true`。成员不变，`DEFAULT_LINE_QUARANTINED_STAGE_IDS` 的迭代顺序变了（stage_03 排到 TS 剩余各关之后）；现有读取方只用 `.has()`。`tests/contentPackLineFormats.test.mjs` 的 TS 隔离夹具改为从 `TS_DEFAULT_LINE_QUARANTINED_STAGE_IDS` 动态取（避开注入成 false 的 `lyl.luoyang_coup`）。
- 未搬（留在 TS）：`fixedQuestObjectives.ts` 与 `formatQuestCompass` 的 `s02_04` 特判；`eventNarrativeView.ts` 里 stage_02 按地点分段的章名算法（含 `storyRouteLocation` 表）与 `legacyNarrativeVariants` 的 `gamble_bond_signed`／`ningyu_enters_gamble` 条件改写；开局/试玩代码、`loadRepairs.ts` 的 stage_01 旧短语快照；别的线挂在塞外事件上的节点。

## 2026-11-11 唐线数据进包（唐线 S4）

唐包 `packs/tang/`（`id: "qingyu.tang"`，`dependsOn: ["qingyu.core", "qingyu.han"]`）：`rails.generated.json`（唐 6 个生成档；隔离关 `lyg.ganlu_bian`、`lyg.shixiang_ambush` 没有档）、`rail-extra-beats.json`（唐 8 条加拍）、`stage-meta.json`（唐 6 关有条目：隔离 2、称号 1、章名 2 关、章配乐 3、事件配乐 5、目标 2）、`secondary-lines.json`（`tang` 线，`after: "han"`）、`line-compass.json`（`lineId: "tang"`）、`texts.json`（8 个 `lineCompass.tang.*`）。唐 8 关的 stage JSON 仍在 `builtins/data`。

与宋、晋、汉不同之处：
- **长安初定、长安插曲两处章名特判删掉**，改由唐包 stageMeta 供数：长安初定 `defaultUiChapterId`＝「抵达长安灞桥」、留仙坪 3 拍逐事件 `uiChapterId`＝「留仙坪」；长安插曲三章（年节与朝局／失踪与伏击／甘露前夜）的拍逐事件写 `uiChapterId`，**不设默认章**（原特判 `?? fallback`）。至此 `eventNarrativeView.ts` 已没有整关章名特判。
- 导出名 `LIUXIANPING_EVENT_IDS` 保留，照汉线用 `stageMetaUiChapterEventIds` 派生；`CHANGGAN_INTERLUDE_CHAPTER_EVENT_IDS`（`[章名, 事件集合][]`）用新增的 `stageMetaUiChapterGroups(meta, stageId)` 派生：按 `uiChapterId` 分组，章按 events 里首次出现的顺序、事件按文件顺序，章名取编译器写入的 `chapterTitles`。
- **`TS_MILESTONE_REWARDS` 搬空**（`[]`），全部称号都在 stageMeta；`MILESTONE_REWARDS` 照汉线按 `STAGE_ORDER` 排，顺序不变。
- `tang` 是 `TS_SECONDARY_LINES` 与核心包 `line-compass.json` 的最后一条：TS 侧删块后 zhaonan 收尾 `},` 原样；JSON 侧前一项的 `},` 改 `}`。
- `tests/contentPackLineFormats.test.mjs`：称号与整关章名特判两类 TS 侧都已搬空，改用**合成的临时 TS 条目**——用例内往 `TS_MILESTONE_REWARDS` 临时推一条、临时替换 `eventNarrativeView` 模块导出的 `storyChapterTitleIn`（编译器与测试经 jiti 共用模块缓存，拿到同一模块对象），用完还原；「既有特判先于 stageMeta」改用 `lcq.stage_04` 逐拍特判。

## 2026-11-11 昭南（南荒）线数据进包（昭南线 S4）

昭南包 `packs/zhaonan/`（`id: "qingyu.zhaonan"`，`dependsOn: ["qingyu.core"]`）：`rails.generated.json`（4 个生成档：03b／04／04b／05b）、`rail-extra-beats.json`（7 条加拍）、`stage-meta.json`（6 关：05／06 隔离、3 条章配乐、14 条事件配乐、13 条目标）、`secondary-lines.json`（`zhaonan` 线，`after: "heimohai"`）、`line-compass.json`（`lineId: "nanhuang"`）、`texts.json`（12 个 `lineCompass.nanhuang.*`）。6 关的 stage JSON 仍在 `builtins/data`。

与宋、晋、汉、塞外不同之处：
- **两个 id**：下一步表 lineId 是 `nanhuang`、正文键 `lineCompass.nanhuang.*`；二级线 id 是 `zhaonan`。包目录与包 id 用 `zhaonan`。
- **包二级线可写 `{{entity:…}}`／`{{entityLabel:…}}`**（本线是第一条带动态名字的包线：3 个节点的 `reviewSummary` 与 `pendingExpansion` 原用 `entityText(...)`）。运行时 `secondaryLines.ts` 在并入 TS 表之前解析（同包 rail，名字不冻进 catalog）；编译器把 `secondaryLines` 并进原有的 rail 模板校验（实体、标签须存在，报错前缀仍为 `rail entity`）。`mergeSecondaryLines` 本身不解析，编译期的 `validateWithTs` 拿到的是模板原文。
- **加拍里的 `entityText(...)`** 直接写成模板串：加拍编译时并进包 rail，由 rail 原有的解析处理。
- **晋包 `dependsOn` 加 `qingyu.zhaonan`**（晋线 `after: "zhaonan"`）。包拓扑序因此变为 … → saiwai → zhaonan → jin → song → …，catalog 里 `rails`／`stageMeta` 的拼接顺序跟着变；运行时 `CANON_RAIL_PROFILES` 按关分组排序，不受影响。
- 保序：本线没有手审档，4 个生成档进包后照宋 S4 的拼装按 `modId` 归位，没改拼装代码。
- 隔离：05／06 移到 stageMeta，成员不变，`DEFAULT_LINE_QUARANTINED_STAGE_IDS` 迭代顺序变了（同汉、塞外）。
- 未搬（留在 TS）：`eventNarrativeView.ts` 里 stage_04 的逐事件章名表与 04b 的多分支——返回的是写死的「第46章·袭击」「海神殿」「商队与峒使」等，不是该关已有章的标题，stageMeta 的 `uiChapterId` 表达不了；`legacyNarrativeVariants` 的 `shanghou_revealed` 条件改写；`fixedQuestObjectives.ts` 里用 `entityText` 的两条目标（`wuerlang_slays_dagu`、`s05b_02_xiaozi_exposed`，stageMeta 的 objective 不解析模板）与 `huamiao_coop_boundary` 特判；别的线挂在昭南事件上的节点与锚。`tests/contentPackLineFormats.test.mjs` 的「逐事件特判与默认章重叠」反例用的就是留在 TS 的 stage_04 特判。

## 2026-11-11 核心与人物数据的新包格式（F0a）

六个 manifest 新字段加 `secondaryLines` 的一条新规则，只建机制，现有数据仍在 TS 里；迁哪张表就把那张表的条目从 TS 删掉、写进包里（同一条目两边都有 → 编译报错，`storyAxis` 例外，见下）。都是 JSON 文件路径数组；`lineCriticalEvents` 的文件是数组，其余五种的文件是对象。条目（以及文件顶层）的 `note` 只给作者看，编译时剥掉——TS 里夹在条目之间的 `//` 注释搬到下一条的 `note`，表尾没有下一条的注释搬到文件顶层 `note`。编译逻辑在 `scripts/content-pack-core-formats.mjs`，catalog 形状的类型在 `src/modules/contentPacks/coreFormats.ts`。读取函数仍同步、无副作用，导出名与类型不变；新段为空时合并值与原 TS 表逐项相同（`tests/contentPackCoreCharacterFormats.test.mjs` 钉住）。

**`secondaryLines` 首条**：全部包线里至多一条不写 `after`，它排最前；只在 `TS_SECONDARY_LINES` 为空时允许（`omits after, but TS_SECONDARY_LINES is not empty`）。catalog 里这一条没有 `after` 键。包线文案里可写 `{{entity:<kind>:<id>}}`／`{{entityLabel:<kind>:<id>:<labelId>}}`，写法与实体在编译期校验，catalog 留模板，`SECONDARY_LINES` 合并时解析（同包 rail）。

**`lineCriticalEvents`**：`[{"note":"可选","eventId":"<事件>","lineId":"<二级线>"}]`。事件存在（隔离关事件也算）；`eventId` 全部包里不重复；`lineId` 是 TS 线或同一次编译里的包线；不能同时在 TS 表里。运行时 `LINE_CRITICAL_EVENTS` 仍是原来那个对象：TS 条目在前，包条目按 catalog 顺序就地并入；`TS_LINE_CRITICAL_EVENTS` 是并入前的拷贝。`lineCriticalFrozen` 不变。

**`characterBeats`**：`{"quests":[{"id","name","beats":[{"reviewSummary","status","eventIds":[],"note?"}],"note?"}],"highlights":[{"name","eventIds":[],"reviewSummary","note?"}]}`，字段同 `CharacterQuest`／`CharacterHighlight`。`status` ∈ ready／new／insert；ready／insert 的 `eventIds` 都存在，**new 的（建议 id）都必须不存在**；quest id 全部包与 TS 表里唯一（不进通用归属扫描，见下文「归属」）；同名且 `eventIds` 相同的高光不得重复（含与 TS 表）。`CHARACTER_QUESTS`／`CHARACTER_HIGHLIGHTS` = TS 表在前、包按 catalog 顺序在后（`mergeCharacterBeats`）。

**`storyAxis`**：`{"note?","stageOrder":[],"layers":[],"stages":[],"nodes":[],"requirements":[]}`，各段条目字段同 `mainQuestAxis.ts` 的类型，可带 `note`。全局至多一份；**有包声明时 `TS_STAGE_ORDER`／`TS_MAIN_QUEST_LAYERS／STAGES／NODES／REQUIREMENTS` 必须全空**（二选一，不逐条合并，`resolveStoryAxis`）。编译期：`stageOrder` 等于从首项沿 `manifest.nextStageId` 走出的链（不分叉、无环、走到没有 `nextStageId` 为止）并覆盖全部内置关（包内关可以不在链上，现状如此：秦关没有 `nextStageId`）；`layer` 是 1–6 的整数、不重复，`restricted` 只收 `true`；`unlockStageIds`、`stages[].stageId`、`nodes[].stageId` 是已有关；`pillars` ⊆ bloodline／taiquan；ready 节点的 `eventId` 属于该关、pending 节点不写 `eventId`；`locationId` 在 `locations.json`（含别名）；`bloodlineBranch`、`requirements[].id` 取类型里的枚举值。

**`locationAliases`**：`{"note?","canonical":{"<旧 id>":"<规范 id>"},"parents":{"<子>":"<父>"},"display":{"<id>":{"name","displayAliases?":[]}}}`。比方案多了 `parents`（`LOCATION_PARENTS` 也是地点数据表）。`canonical` 的值是 `locations.json` 的规范 id、不是另一条别名的键（不成链，含 TS 表），键不是 `locations.json` 已有的别名（否则会覆盖实体总表派生的那条）；`parents` 两端在 `locations.json`（含别名），合 TS 表后不成环；`display` 的键在 `locations.json`（含别名）。三张表的键全部包里唯一、不得与 `TS_LOCATION_ID_ALIASES`／`TS_LOCATION_PARENTS`／`TS_LOCATION_NAMES` 重复。运行时 `LOCATION_ID_ALIASES` = 实体总表派生 → TS 手写 → 包（仍 `Object.freeze`）；`LOCATION_PARENTS`／`LOCATION_NAMES` = TS → 包（`mergeLocationTable`）。

**`characterProfiles`**：`{"stance":[{"entities":[{"kind":"character|enemy","id"}],"extraNames?":[],"constant":[],"bands":{"low|mid|high":[]},"note?"}],"affinityCaps":[{"entities":[…],"extraNames?":[],"capTier":"<AFFINITY_TIERS id>","reason","liftedBy","note?"}]}`。`names` 运行时算：`entities` 逐个 `entityAliases` 展开（**可重复**，原表就有同一角色写两三遍的条目，展开后的重复名字原样保留）再接 `extraNames`；原表 names 都是「实体在前、字面名字在后」，逐条还原核过。`cap` = `capTier` 那档的 `max`。实体存在；展开后的名字在同一张表的两条里不能重复（`find` 取第一条，重复即后一条失效），也不能与 TS 表重名；姿态与上限是两张表，同一人可两边都有。`STANCE_PROFILES`／`AFFINITY_CAPS` = TS 表在前、包按 catalog 顺序在后，顺序即优先级。

**`ifBranches`**：`{"branches":[{"eventId","branchId","requiredCharacterId","acceptedStatuses":["alive",…],"flagCharacterSlug","normalizedStatus","prompt?","note?"}],"consequences":[{"eventId","requiredCharacterId","acceptedStatuses":[…],"flagKey","flagValue","prompt?","note?"}],"prompts":{"<分歧记录 id>":"…"}}`。`acceptedStatuses` 是不重复的小写字母串，运行时编译成与原表同形的正则（一个 `^x$`、多个 `^(a|b)$`，`i` 标志；原表三种写法都能这样表达，测试逐条核对）。事件存在、`requiredCharacterId` 是角色；`branchId` 归属种类 `ifBranch`，全部包与 TS 表里唯一；同事件同人物的后果、`prompts` 的键不重复（含 TS）；`flagValue` 是字符串／数字／布尔。本批把 `formatDivergencePrompt` 的三元式改成查表：TS 规则表加 `prompt` 字段、按 id 的那条进 `TS_DIVERGENCE_PROMPTS`；查找顺序同原式——分支（按 `branchId`，没有 prompt 的分支继续往下）→ 分歧记录 id → 后果（同事件、人物状态命中；**状态不 trim**，同原式；落旗标的匹配仍 trim）。

**归属**：`ifBranch` 登记为包定义；六段的原始值都进通用字符串扫描，引用别的包定义的关、事件等要 `dependsOn`。**人物任务 id（`characterBeats.quests[].id`）不进通用归属扫描**（B2 起，原因见 B2 一节）：它是 characterBeats 段内的单独命名空间，别的包里恰好同名的字符串不算对人物包的引用；唯一性另行保证——全部包之间由编译期校验（两个包定义同一 id 报 `characterQuest id … defined by both A and B`，同包内重复报 `duplicate id`），与 TS 表之间由 `validateCoreFormatsWithTs`。人物拍点与高光里的事件 id 照常进通用扫描。

catalog 在 `secondaryLines` 之后新增六个顶层空段：`lineCriticalEvents: []`、`characterBeats: {quests:[],highlights:[]}`、`storyAxis: null`、`locationAliases: {canonical:{},parents:{},display:{}}`、`characterProfiles: {stance:[],affinityCaps:[]}`、`ifBranches: {branches:[],consequences:[],prompts:{}}`；其余字节不变，version 随之变化（内置模组重新播种一次，同宋 S2）。棘轮：`divergenceLedger.ts` 三元式里 7 行带 id 的判断改为规则表的 `prompt` 字段与 `TS_DIVERGENCE_PROMPTS`（新增 1 行键），实扫 23 → 17，基线同批重写（总数 1313 → 1307）。

## 2026-11-11 展示类数据的新包格式（F0b）

stageMeta 事件加六个字段、关级加一个字段，texts 加两种键名约定，manifest 加三个新段 `endings`／`openWorldSlices`／`persistentEntries`（都是 JSON 文件路径数组，每个文件是数组）。只建机制，现有数据仍在 TS 里；搬哪张表就把那张表的条目从 TS 删掉、写进包里（同一条目两边都有 → 编译报错；行旅切片、常驻入口按整份／整种二选一，见下）。条目 `note` 只给作者看，编译时剥掉。编译逻辑在 `scripts/content-pack-presentation-formats.mjs`，三个新段的类型在 `src/modules/contentPacks/presentationFormats.ts`，stageMeta 新字段的类型在 `src/modules/contentPacks/stageMeta.ts`。读取函数仍同步、无副作用，导出名与类型不变；新段、新字段为空时读取结果与原 TS 表逐项相同（`tests/contentPackPresentationFormats.test.mjs` 钉住，含一项把现有 TS 表整张写进包、临时搬空 TS 后编译并逐项对照的搬迁演练）。

**stageMeta 事件新字段**（`presentation.events[<事件>]`，与 `uiChapterId`／`mood`／`objective` 同级；整条 stageMeta 先做 `$text` 解析）：
- `uiChapterTitle`：直接给章名串（可 `{"$text"}`），与 `uiChapterId` 互斥；事件自带 `presentation.uiChapterId` 时不许写。优先级同 `uiChapterId`（地图入口口信拍 → TS 逐关特判 → 包内关 presentation → stageMeta），被 TS 特判遮住即报错（探针同宋 S2）。
- `routeLocation`：`storyRouteLocation` 的地点串；`_ins_` 事件不许写（读取时剥掉 `_ins_` 取主线事件）。查找：TS 表 `TS_STORY_ROUTE_LOCATIONS` → stageMeta。
- `compassObjectiveOnly: true`：任务栏罗盘只显示目标。
- `lockedDecision: [["<动作>","<文案>"],…]`：分支锁；首项是决定动作、必须是合同动作，其余可以是致命选项（`fatalOutcomes.choices`）；动作不重复。`LOCKED_DECISIONS` = TS 表在前、包按 catalog 顺序在后。
- `actionPresentation: [{"actionId","whenLocationId","label","playerLine"}]`：玩家在该地点时换动作展示（label、playerLine 可 `{"$text"}`）；动作是合同动作、地点在 `locations.json`，(动作, 地点) 不重复。查找：TS 表 → stageMeta。
- `compatNarrativeVariants: [{"when":[{path,operator:eq|neq,value}],"priority?":"before-event-variants","replacesCanonRail?":true,"name?","description?","axisBeat?","objective?","relatedFactionIds?":[],"note"}]`：声明化的旧档兼容变体，**`note` 必填（写来源）**。不带 `priority` 的条目只在事件没有自带 `narrativeVariants` 时生效（同原 `legacyNarrativeVariants`，按数组顺序取第一条命中，参与 `narrativeVariantReplacesCanonRail`）；带 `priority: "before-event-variants"` 的先于一切变体、只改写文案字段（`relatedFactionIds` 可覆写为空数组），不参与 `replacesCanonRail`（两者同写报错）。按事件 id 二选一：TS 表 `TS_COMPAT_NARRATIVE_VARIANTS` 有这个事件就不看包，编译期禁止两边都有。
- `objective`：除纯文本、`{"$text"}` 外，可写 `{{entity:<kind>:<id>}}`／`{{entityLabel:…}}`，编译期校验，catalog 留模板，`resolveFixedQuestObjective` 读时解析。

**stageMeta 关级 `presentation.uiChapterByRouteLocation`**：`{"keepFallbackEventIds?":[…],"rules":[{"routeLocationIncludes","title"}],"defaultTitle?"}`。该关事件（含 `_ins_`）的章名：在 `keepFallbackEventIds` 里 → 调用方的 fallback；否则取第一条 `storyRouteLocation` 包含 `routeLocationIncludes` 的规则的 `title`，都不中取 `defaultTitle`，没有 `defaultTitle` 取 fallback。排在事件级 `uiChapterTitle`／`uiChapterId` 与 `defaultUiChapterId` 之后，与 `defaultUiChapterId` 互斥；被 TS 章名算法遮住（探针事件或该关任一事件已有结果）即报错。

**texts 键名约定**：
- `actionDisplay.<事件>.<动作|*>.line` + `.label`（成对）：动作显示覆写；`*` 是事件级通配（任何动作都返回）。查找：包逐动作键 → 包通配键 → TS 表 `TS_ACTION_DISPLAY_OVERRIDES`（键 `<事件>::<动作>`，`<事件>::*` 为事件级）逐动作 → TS 事件级。同一事件包与 TS 重叠即报错。
- `scopedPlayerLine.<事件>::<动作>`：试玩事件窗的玩家句；查找：TS 表 `TS_PLAYER_LINES` → texts。两边都有即报错。
- 两种键都要求事件存在、非通配动作是该事件的动作或致命选项；键里的事件 id 进归属扫描。

**`endings`**：`[{"endingId","key?":"E01","battleLoss?":{"title","kind":"death|failure","sourceEventId","tierFlag":"….tier","tier","facts":[…]},"pathText?":{"sourceEventId","textKey"},"note?"}]`，三项可分可合，至少写一项。结局实体存在、`endingId` 不重复、`key` 全部包里唯一；`battleLoss` 的来源事件存在且有场面合同挂在它上面（否则 tierFlag 永远不会落）；`pathText` 的来源事件存在、`textKey` 是已有正文键。`endingKey`／`BATTLE_LOSS_ENDINGS`／来路分支句 = TS 表（`TS_ENDING_KEYS`／`TS_BATTLE_LOSS_ENDINGS`／`TS_ENDING_PATH_TEXTS`）在前、包按 catalog 顺序在后；同一结局（或同一编号）两边都有即报错。`canonicalEndingId`、`migrateLegacyE01Ending` 留在框架。

**`openWorldSlices`**：`[{"key","definition":<OpenWorldSliceDefinition 原样>,"stageIds?":[…],"stepSceneStagePrefixes?":[…],"positionNodes?":{"segment","placeLocationId","nodes?":[{"zoneId","names"}]},"constants?":{"<大写名>":"<id>"},"zoneRanks?":{"<zone>":<整数>},"actionJudgement?":{"<动作>":{"kind"}},"actionDescribe?":{"<动作>":"…"},"note?"}]`。`key` 是 TS 导出取用它的绑定名（`nanhuang`、`wuyuan`），归属种类 `openWorldSlice`；`definition.id` 全局唯一但**不登记归属**（核心包 `timeline.json` 的 `sliceEntered` 已引用五原切片 id，登记了就要核心包依赖塞外包，成环）。校验：区／路线／区域／告示／角色／问题／动作 id 各自唯一；路线起止、父区、告示所在、问题所在、后果改写的区存在，父区不成环；`worldLocationId`、`placeLocationId` 在 `locations.json`；`freeRoamWhen`、`heardWhen`、`unlockWhen`、`background.when`、`forcedBy.afterEventDone` 引用的事件（可带 `::动作`）存在；`forcedBy.stageTransition` 是 `<关>→<关>`；`requirementKey` 必须有告示或后果解锁；`stepSceneStagePrefixes` 至少匹配一个关、全局不重复；`actionJudgement.kind` 是 `JUDGEMENT_KINDS`。读取：按 `key` 与 TS 那份二选一（`resolveOpenWorldSlice`），包里有就用包的、TS 那份须只剩 `key`（五原分在 `qingyuWuyuanZones.ts` 与 `wuyuanOpenWorldSlice.ts` 两份，都要清空）。逐拍演出前缀 = `TS_STEP_SCENE_STAGE_PREFIXES` 在前、各包 `stepSceneStagePrefixes` 在后，编译器（questLines 投影的 `guardCovers`）与运行时 `isStepSceneStage` 同口径。

**`persistentEntries`**：`[{"kind":"algae","beatId","eventId","stageId","locationId","characterId","itemId","receiptId","notBeforeStageIds":[…],"note?"} | {"kind":"rejoin","beatId","eventId","stageId","note?"}]`。每种全局至多一条；关存在、事件属于该关、拍子在包线或 `mod-kit` 基础线里；algae 的地点、角色、物品、`notBeforeStageIds` 都存在。编译器给 algae 条目带上 `templateEvent`（从它的关抄出的事件，内置关取原始事件，同原静态 import）。读取：`TS_PERSISTENT_ENTRIES` 在前、包在后，按种类取唯一一条（`persistentEntryIn`，两条或零条都抛错）；`QINGYU_STAGE_PREFIX` 留在框架。

catalog 在 `ifBranches` 之后新增三个顶层空段：`endings: []`、`openWorldSlices: []`、`persistentEntries: []`；其余字节不变，version 随之变化（内置模组重新播种一次，同宋 S2）。为让编译器在没有 catalog 时也能取逐拍演出前缀，`NANHUANG_STEP_SCENE_STAGE_IDS` 的 TS 数据原样拆到 `travel/defs/qingyuNanhuangStepScenes.ts`（导出名不变）。棘轮：`shanghou_revealed` 的特判改为 `TS_COMPAT_NARRATIVE_VARIANTS` 条目（`eventNarrativeView.ts` 34 → 33），南荒逐拍前缀 2 行移入新文件（29 → 27 + 2），总数 1135 → 1134、文件数 69 → 70，基线同批重写。

## 2026-11-11 非国家线四条二级线与线承重事件进包（B1）

核心包 `packs/qingyu/secondary-lines.json`（manifest 新增 `secondaryLines`）：商道 `commerce`（首条，**不写 `after`**）、太乙 `taiyi`（`after: "taiquan"`）、星月湖 `xingyuehu`（`after: "taiyi"`）、黑魔海 `heimohai`（`after: "xingyuehu"`）。汉包 `packs/han/line-critical-events.json`（manifest 新增 `lineCriticalEvents`）：原 `LINE_CRITICAL_EVENTS` 10 条（`dingtao_beijing` 6 条、隔离关 `luoyang_coup` 4 条，全部是汉关事件、`lineId: "han"`），原顺序。至此 `TS_SECONDARY_LINES` 为空数组；`LINE_CRITICAL_EVENTS` 只剩声明行与 `};`（对象就地并入汉包条目，导出名与对象不变），`TS_LINE_CRITICAL_EVENTS` 为 `{}`。

- **二级线的 `after` 不算跨包引用（新规则）**：`after` 只是全局排序提示——`mergeSecondaryLines` 在全部包线（catalog 拼接）加 TS 线上统一解析，与包顺序无关，所以归属扫描跳过包线顶层的 `after` 字段，不要求 `dependsOn`。原因：核心包 `taiyi` 要接在太泉包的 `taiquan` 后面，而太泉包依赖核心包，按旧规则会成环。线里 `after` 以外的字符串（节点、锚、`entryHintKeys` 的键等）照旧扫描。保留的报错：`after` 找不到（含成环）、两条线 `after` 同一条线（跨包也查）、id 重复、多于一条不写 `after`。已有各国家线包为 `after` 加的 `dependsOn`（宋→晋、晋→昭南、汉→宋、唐→汉）多余但无害，不动。`tests/contentPackLineFormats.test.mjs` 钉住「跨包 after 不需要 dependsOn；跨包成环、跨包同 after 仍报错；after 以外的字段仍要 dependsOn」。
- 写法：线与节点之间的 `//` 注释进相邻线或节点的 `note`（同昭南：`字段：注释`，多行用空格拼）；原表尾的「国家／地区线：锚地」分节注释后面没有 TS 线了，放进 `heimohai` 的 `note`。星月湖一个节点的 `entityText(...)` 写成 `{{entity:character:liuchao.character.shang_zhen_yu}}`；`basis`／`pendingExpansion`／`entryHint` 的 `+` 拼接合成一个字符串（值逐字相同，含 `\n\n`）。承重事件每行行尾的注释、两段分组注释进各条的 `note`。
- catalog：`secondaryLines` 6 → 10 条（新 4 条在前，原 6 条字节不变）、`lineCriticalEvents` 0 → 10 条，其余段不变；version `5dc9243674e0ce22` → `5020c25957e94d02`。
- 合并后的整表顺序不变：commerce → taiquan → taiyi → xingyuehu → heimohai → zhaonan → jin → song → han → tang（songPackSnapshot 钉住）。
- 留在 TS：`secondaryLineDisplayName` 的黑魔海显示名特判（代码）；`TS_SECONDARY_LINES` 上方文档注释里的孪生地点 id 举例（棘轮剩 5 行）。
- `scripts/quest-report.mjs` 原来按正则读 `secondaryLines.ts` 源码，表搬空后一条二级线都读不到，改为经 jiti 读合并后的 `SECONDARY_LINES`（同 `build-entity-index.mjs`）。
- 测试：`contentPackLineFormats` 的 `TS_LINE_ID` 改为合成的临时 TS 线（`withTsLine`，用例内推进 `TS_SECONDARY_LINES`、用完删掉，同 `withTsMilestone`）；汉／晋／塞外／太泉／唐／昭南六个迁移测试里「secondaryLines.ts 残留只在别的线的节点里」改为「残留为 0」（汉、唐另断言承重表在 TS 里只剩声明行与 `};`）；`contentPackCoreCharacterFormats` 搬迁演练的承重表改读合并值（同演练里的二级线）。棘轮 `secondaryLines.ts` 127 → 5，总数 1135 → 1013。

## 2026-11-11 人物任务与高光进人物包（B2）

人物包 `packs/characters/`（`id: "qingyu.characters"`，`dependsOn: ["qingyu.core"]`）：`character-beats.json`（`{quests, highlights}`）。`characterQuests.ts` 的 `TS_CHARACTER_QUESTS`（8 条人物任务、53 拍）与 `TS_CHARACTER_HIGHLIGHTS`（63 条）原样搬入、顺序不变，两张 TS 表为空数组；`CHARACTER_QUESTS`／`CHARACTER_HIGHLIGHTS`／`characterBeatsAt`／`characterQuestProgress`／`mergeCharacterBeats` 导出名与行为不变。权威来源现为这份 JSON（改了再跑 `node scripts/content-packs.mjs`），不再改文档重抽。
- 合规 C02 那行注释（`s12_zhuo_forced` 暂停）原样放进卓云君下一拍（翠微园）的 `note`；被暂停的那一拍不搬也不恢复。
- **归属规则改动**（主驱动裁定，解法 1）：F0a 原把人物任务 id 登记为包定义（种类 `characterQuest`），而归属扫描不分种类。核心包 `packs/qingyu/f07.json`（场面合同）里有 3 处合同内部 id 与人物任务 id 同名——`parties[6].id = "ningyu"`、`elements[1].id = "xieyi"`、`closing.lose.fixedCosts[2].target = "ningyu"`——与人物任务无关，却被当成核心包引用人物包，要求核心包 `dependsOn` 人物包，与人物包 `dependsOn` 核心包成环。现改为人物任务 id 不进通用扫描（改动只在 `scripts/content-pack-core-formats.mjs`：`coreDefinedIds` 不再返回 `characterQuest`，跨包唯一性由 `compileCoreFormats` 报 `defined by both`；`scripts/content-packs.mjs` 未改）。其余格式的归属规则不变。
- 人物包本身不引用别的包定义的 id（拍点与高光的事件都在内置关），`dependsOn: ["qingyu.core"]` 按任务规定写；核心包不反向依赖人物包。
- 读源码的两处改读合并值：`tests/criticalEventCoverage.test.mjs` 的人物层认领改读 `CHARACTER_QUESTS`／`CHARACTER_HIGHLIGHTS`（认领集合前后都是 120 个 id，欠账不变）；`scripts/quest-report.mjs` 的人物任务与二级线改用 jiti 读 `CHARACTER_QUESTS`／`CHARACTER_HIGHLIGHTS`／`SECONDARY_LINES`（主轴仍正则读源码）。
- catalog 只变 `characterBeats` 段与 version；棘轮 `characterQuests.ts` 116 → 0（总数 1135 → 1019，文件 69 → 68）。

## 2026-11-11 国家线注册与地区映射进包（秦线 PR C）

**manifest `nationLines`**：JSON 文件路径数组（同 `mapEntries`／`stageMeta`），每个文件是数组：

```json
[{"lineId": "<国家线 id>", "order": <正整数>, "regions": ["<地区名，mod-kit/entity-ledger/overrides.json stageRegions 的值>"]}]
```

只认这三个字段（段名按复核 M7 不叫 `lines`，那是人物线文件与下一步表）。七条国家线各登记在自己的线包里：`nanhuang`→`packs/zhaonan`、`jin`→`jin`、`song`→`song`、`han`→`han`、`tang`→`tang`、`qin`→`qin`、`taiquan`→`taiquan`，文件都叫 `nation-lines.json`。塞外不是国家线，`packs/saiwai` 不登记。（2026-11-12 更正：「只认这三个字段」已被后文「参数化派生条件与计入线、失败收束进包（阶段 2a）」节与「判档线与「失败是否结束游戏」进各线包（G4）」节取代：现在 `countsTowardClosedLines` 必填（布尔），另可写 `failureClosureEvents`、`judged`、`failEndsGame`；只写 lineId／order／regions 会报 `countsTowardClosedLines must be true or false`。）

- **综合判定 `outcomeJudgement`（2026-12-29 加，可选，只许写在 `judged: true` 的线上）**：`{note?, eventId, groups:[{id, label, passScore, items:[{id, label, weight, when:[{path, operator, value}]}]}]}`。`eventId`（判定拍）完成时，`syncLineOutcomes` 逐组算分：分项的 `when` 全成立得它的 `weight`；每组得分都 ≥ `passScore` 写 `resolved`，否则 `unresolved`；该线已有档位时不再写。编译期校验：`eventId` 与 `done.<事件>` 须是已知事件；组、分项 id 各自不重复；`weight`、`passScore` 为正数，`passScore` 不得超过本组权重之和；`when` 条目只许 `path／operator／value` 三个键；`path` 只收 `done.`、`flags.`、`knows.player.`、`identity.`、`party.`、`acq.`、`line.` 开头（收束档同步不带存档本体，`item.*.held`、`attr.*`、`favor.*`、`unlock.*` 读不到）；`operator` 按前缀收运行时真支持的：`done.／flags.／knows.player.／party.` 只有 `eq／neq`，`identity.／acq.／line.` 另可 `exists`；`eq／neq` 必须带 `value`（`done.／knows.player.／party.` 须是布尔），`exists` 不带 `value`。判定拍是否在默认路线上走得到由 `tests/lineOutcomeJudgement.test.mjs` 对实际配置核对（须是该线最后一关 rail 末拍、分项不读进关即完成的拍）。**与世界事件 `settlesOpenLinesAs`（R-019）的关系**：带 `outcomeJudgement` 的线「判没判」看有没有档位，不看 `closedWhen`——开祭时没有档位就写成 `settlesOpenLinesAs` 那一档，之后走到判定拍不再改；没写 `outcomeJudgement` 的线照旧按 `lineClosed`。开祭前先核对本关已完成的判定拍。汉线分项见 `docs/narrative/2026-10-22-国家线/04-汉.md` §6b，唐线见 `docs/narrative/2026-12-30-唐线结局三拍.md`。包内 `texts.json` 可用 `<lineId>.outcome.<档位>` 提供末拍尾声，右栏只显示本关已完成判定拍的对应正文。

- **编译期校验**：`lineId` 非空、全部包里不重复（归属种类 `nationLine`，跨包报 `nationLine id X defined by both A and B`，同包报 `nation line missing/duplicate id`）；`order` 是正整数、全部包里不重复；`regions` 非空、元素非空且不重复，同一地区只能登记到一条线（`region R also registered to …`）。等价于原 numbers 里 `story.lineCompass.regionLines` 的校验（值须为国家线 id——现在结构上必然成立），并补上 lineId／地区不重复。
- **catalog**：新顶层段 `nationLines`（按 `order` 排好，条目原样），放在末尾；其余字节不变，version 随之变化（内置模组重新播种一次，同宋 S2）。
- **顺序**：显式由 `order` 决定，与包的拓扑序、目录名无关。下一步表 `lineCompass.lines` 合并后按这次编译出的 `nationLines` 顺序稳定排序（原按 `numbersRegistry.ts` 的常量排）。现值 1–7 = 南荒、晋、宋、汉、唐、秦、太泉，与原常量逐项相同。
- **运行时**：`src/modules/contentPacks/nationLines.ts` 只 import `generated/catalog.json`，导出 `NATION_LINES`、`PACK_NATION_LINE_IDS`、`NATION_LINE_OF_REGION`。`contentPacks/index.ts` 转导出这三个名字；`numbersRegistry.ts` 的 `NATION_LINE_IDS` 导出名不变，改为从 `../contentPacks` 取 `PACK_NATION_LINE_IDS`（场面模块只许引用 `../contentPacks`，`tests/sceneModuleIsolation.test.mjs`）；`lineCompass.ts` 的 `lineOfStage` 改查 `NATION_LINE_OF_REGION`。numbers 里删掉 `story.lineCompass.regionLines` 字段与它的必填项／校验。
- **构建顺序（M2）**：编译器不再 import `numbersRegistry.ts` 排序；`validateLineCompassTable` 加第 4 个参数 `nationLineIds`（缺省 `NATION_LINE_IDS`），`validateWithTs` 传这次编译出的 `catalog.nationLines` 的 id，不用磁盘上的旧 catalog。因为 `numbers.ts` → `numbersRegistry.ts` 现在会读 catalog.json，`buildCatalog` 的逐拍演出关判定不再经 `stepScene.ts`（它 import `numbers.ts`），改读 `travel/defs/qingyuNanhuang.ts` 的 `NANHUANG_STEP_SCENE_STAGE_IDS`，按关 id 前缀判定（同 `isStepSceneStage`）。删掉 catalog.json 后单次重建仍可用，产物逐字节相同。
- **加一条国家线**只改包数据（`tests/nationLinesPack.test.mjs` 用合成线 `test.nation` 在仓库副本里单次重建验证）。但 `numbersRegistry.ts` 的秦入口规则（阶段 2 才搬）要求「国家线去掉秦、太泉」恰为 numbers 的 `story.lineCompass.anyLineClosed.lineIds`，且每条在 `story.lineOutcome.failureClosureEvents` 有键：新线若不是秦／太泉，须同时补这两项 numbers 配置，否则数值冷启动校验（LCQ-NUM-007）失败。（2026-11-12 更正：这条限制已被后文「参数化派生条件与计入线、失败收束进包（阶段 2a）」节取代：计入收束计数与失败收束事件搬进了各线 `nation-lines.json`，加国家线不再要改 numbers；判档线与「失败是否结束游戏」同样已进包，见后文 G4 节。）
- 测试：`tests/lineCompass.test.mjs` 的地区映射断言改读合并结果，「塞外登记成国家线」的负例移到 `tests/nationLinesPack.test.mjs`（下一步表用未登记的 `saiwai` 报 `lineId must be one of …`；`塞外` 登记到两条线报错）。

## 2026-11-11 角色姿态档案与好感上限进人物包（B4）

人物包 `packs/characters/`（`qingyu.characters`，`dependsOn` 仍只有 `qingyu.core`）manifest 加 `characterProfiles: ["profiles.json"]`。`stanceProfiles.ts` 的 `TS_STANCE_PROFILES`（49 条）与 `affinityCaps.ts` 的 `TS_AFFINITY_CAPS`（13 条）原样搬入 `profiles.json` 的 `stance`／`affinityCaps`，两张 TS 表为空数组；`STANCE_PROFILES`／`AFFINITY_CAPS`／`formatStanceProfile`／`hasStanceProfile`／`affinityCapFor`／`formatAffinityCap`／`packEntityNames`／`mergeStanceProfiles`／`mergeAffinityCaps` 导出名与行为不变。权威来源现为这份 JSON（改了再跑 `node scripts/content-packs.mjs`）。
- 写法照 F0a：每条 `names` 写成 `entities`（`entityAliases` 展开，原表重复展开的实体照写几遍；含 enemy 两条姿态、一条上限）＋ `extraNames`（字面名字，如「贾诩」「秦伴当」「小环」）；`cap` 写成 `capTier`（原 `tierMax('…')` 的档位 id）。文案（含成人内容）逐字照搬，用合并函数还原后与原表 deepStrictEqual。
- 顺序：JSON 顺序即原表顺序；TS 表为空，合并值就是包的顺序，`find` 取第一条命中的优先级不变。
- 注释：表内 10 处 `//` 注释（姿态 8、上限 2）进 `note`：夹在条目之间的分节注释进下一条，条目内部的注释进本条；编译时剥掉。
- 裁定簿核过：两张表没有 AFF_PROTECTED／AGE_PROTECTED／DEBUT_PROTECTED／USER_CANON 标记（裁定簿的 AFF_PROTECTED 指角色归属字段）。凝羽姿态 constant 的四条声音约束（#242，执法 `tests/ningyuVoice`）原样搬入，该测试读合并值，未改。
- 不需要 `dependsOn` 别的包：`dependsOn` 只有 `qingyu.core` 时编译通过，归属扫描没有报引用其它包定义的 id，没有成环。
- `tests/contentPackCoreCharacterFormats.test.mjs` 搬迁演练的姿态／上限两段改为取人物包 `profiles.json` 原样转写（TS 表搬空后原来的源码解析取到 0 条）；源码解析辅助函数 `sourceEntries` 因此无人使用，已删。
- catalog 只变 `characterProfiles` 段与 version；棘轮 `stanceProfiles.ts` 48 → 0、`affinityCaps.ts` 13 → 0（总数 1019 → 958，文件 68 → 66）。

## 2026-11-11 地点别名与主轴进核心包（B3）

核心包 `packs/qingyu/location-aliases.json`（manifest 新增 `locationAliases`）：原 `travel/locationIds.ts` 的 `TS_LOCATION_ID_ALIASES`（3 条）→ `canonical`、`TS_LOCATION_PARENTS`（4 条）→ `parents`、`TS_LOCATION_NAMES`（3 条）→ `display`，键序不变；原文件头的主策划／剧情裁定注释进文件顶层 `note`。三张 TS 表为 `{}`；`LOCATION_ID_ALIASES`（仍 `Object.freeze`，实体总表派生在前）／`LOCATION_PARENTS`／`LOCATION_NAMES` 与全部查询函数导出名、行为不变。权威来源现为这份 JSON（改了再跑 `node scripts/content-packs.mjs`）。
- 核心包不需要新的 `dependsOn`：引用的都是 `locations.json` 里的地点 id，归属扫描通过。
- 留在 TS：`NANHUANG_CONTINENT_IDS`（`auditLocationIds` 的南荒多边形判断用的代码常量；`liuchao.continent.` 不在棘轮前缀表里，不计数）。
- `tests/contentPackCoreCharacterFormats.test.mjs`：locationAliases 正例的合成三张表改为接在真实 catalog 段之后（原来整段换掉，真实数据搬进包后会被丢掉），合成地点另避开包里已用的 id；搬迁演练的地点一段改取 `location-aliases.json` 原样转写（同 B4 的姿态一段）。
- catalog 只变 `locationAliases` 段与 version（`ed494b3d542c4086` → `db269708a589beff`）；棘轮 `travel/locationIds.ts` 10 → 0（总数 835 → 825，文件 67 → 66）。
- 主轴（后半，裁定后续做）：核心包 `packs/qingyu/story-axis.json`（manifest 新增 `storyAxis`）：原 `mainQuestAxis.ts` 的 `TS_STAGE_ORDER`（37）→ `stageOrder`、`TS_MAIN_QUEST_LAYERS`（6）→ `layers`、`TS_MAIN_QUEST_STAGES`（18）→ `stages`、`TS_MAIN_QUEST_NODES`（16）→ `nodes`、`TS_MAIN_QUEST_REQUIREMENTS`（2）→ `requirements`，由脚本从 TS 模块求值结果直接转写，各段顺序与条目键序不变；`stageOrder` 原样照抄（编译期核对等于 `nextStageId` 链）。五张 TS 表同批清空为 `[]`；`STAGE_ORDER`／`MAIN_QUEST_*` 导出名、类型与 `resolveMainQuestNodes`／`resolveCurrentMainQuestNode`／`resolveMainQuestLayer`（及 `resolveStoryAxis`）不变。权威来源现为这份 JSON（改了再跑 `node scripts/content-packs.mjs`）。
  - 注释：条目内或条目之间的注释进紧随的那一条的 `note`（层 3 条、关 5 条、节点 5 条；节点表 baihu 之后、pending 之前的整段注释进下一条 pending 节点），表尾 `#20` 注释与来源说明进文件顶层 `note`；编译时剥掉。删掉的 63 行非空注释逐行核对过都在 JSON 里。
  - **归属规则（B3 裁定）**：通用归属扫描跳过 `storyAxis.stages[].pillars`。它是编译期按枚举（`bloodline｜taiquan`）校验的闭集，不是 id 引用；`"taiquan"` 与太泉包的二级线 id 同名，而太泉包依赖核心包，不跳就成环。做法同 B1 跳过二级线 `after`（`scripts/content-packs.mjs` 的 `unscanned`），只跳这一个字段：storyAxis 里其余字段（`stages[].stageId`、节点的 `stageId`／`eventId`／`locationId`、`layers[].unlockStageIds` 等）照扫，跨包引用仍要 `dependsOn`；`pillars` 写枚举外的值仍编译报错。机制测试：`contentPackCoreCharacterFormats` 的「归属：storyAxis 的 pillars 不进通用扫描」正反例。
  - 留在 TS：`mainQuestAxis.ts` 类型与文件头的设计说明注释里用反引号写的 4 处关 id（文件头「正典原文 `lcq.stage_02`」、`MainQuestRequirement` 的 JSDoc 两处、`MainQuestNode.locationId` 的字段说明），不是表条目，按裁定不改写。
  - catalog 只变 `storyAxis` 段（`null` → 五段）与 version（`c1836130a7d5935c` → `f19d311861823a0d`）；棘轮 `mainQuestAxis.ts` 59 → 4（总数 808 → 753，文件数 65 不变）。

## 2026-11-11 塞外／昭南／晋／太泉的展示残留进各线包（B6）

用 F0b 的格式把四条线 S4 之后留在框架 TS 的展示数据搬进各线包；包 JSON 由脚本从当前 TS 的求值结果转写（转写逻辑同 `contentPackPresentationFormats` 的搬迁演练），没有手抄。没有新增格式、没有改编译器。

- **塞外包**（`packs/saiwai`）：manifest 新增 `texts: ["texts.json"]`（新文件）。stageMeta `lcq.stage_02`：`lockedDecision` 3 条（ningyu_enters_gamble、sudaji_south_pact、free_ajiman）、`routeLocation` 5 条、`compassObjectiveOnly`（s02_04）、`objective`（s02_04，原代码特判）、`compatNarrativeVariants`（gamble_bond_signed 3 条、ningyu_enters_gamble 1 条，整组搬）、关级 `uiChapterByRouteLocation`（原 stage_02 按地点分段算法，该关没有 `defaultUiChapterId`）。texts：`scopedPlayerLine.*` 26 条（stage_01 6、stage_02 20）、`actionDisplay.lcq.event.ningyu_regicide_offer.hear_ningyu_regicide_price.line/label`。
- **昭南包**：stageMeta `lcq.stage_04` 7 条、`lcq.stage_04b_lingfei_baiyi_crisis` 12 条 `uiChapterTitle`（原两处章名特判；方案写 18，实际 7 + 12 = 19）；04b 的 `objective` 2 条（huamiao 特判、武二郎 `{{entity:…}}` 模板）；`lcq.stage_05b`：`lockedDecision` 2 条（s05b_09、xieyi_entrustment）、shanghou 的 `compatNarrativeVariants`（`priority: "before-event-variants"`、`relatedFactionIds: []`）、小紫 `objective`（模板）。texts：huamiao 的事件级 `actionDisplay.<e>.*.line/label`，geluo 1 对、yinzhu 2 对逐动作键。
- **晋包** `lcq.stage_07_qingyuan_jiankang`：s07_05 的 `compatNarrativeVariants`。**太泉包** `lyl.taiquan_afterfall`：han_shouyang_gaoyanei 的 `objective: {"$text":"report8091.han.arrived.objective"}` 与 `actionPresentation`（到舞都）。
- TS 侧：`TS_PLAYER_LINES`、`TS_ACTION_DISPLAY_OVERRIDES`、`TS_COMPAT_NARRATIVE_VARIANTS`、`TS_STORY_ROUTE_LOCATIONS`、`TS_STORY_ACTION_PRESENTATIONS` 为空，`TS_COMPASS_OBJECTIVE_ONLY_EVENT_IDS` 为空集合，`FIXED_QUEST_OBJECTIVE_OVERRIDES` 为 `Object.freeze({})`；`resolveFixedQuestObjectiveIn` 的三条特判、`storyChapterTitleIn` 的 stage_04／04b 特判与 stage_02 算法删掉（函数末尾 `return fallback;`；演练用的两个锚点行保留）。
- **留在 TS：`TS_LOCKED_DECISIONS` 的 shanghou_revealed 一条。** `residualTablesSnapshot` 钉了 `LOCKED_DECISIONS` 的键顺序（shanghou → 塞外 3 把 → 昭南 2 把），合并规则是「TS 在前、包按 catalog 顺序在后」，shanghou 与另两把昭南锁同在 05b，进包就排不回第一位。运行时只按事件 id 取锁（`branchDecision.ts` 唯一读取处），键顺序没有行为影响；若要清零，需用户同意改这项快照的键顺序，或给 `lockedDecision` 加排序字段（本批没做）。合并顺序依赖塞外包排在昭南包之前（目录名字母序、两包都只依赖核心包）；以后谁改这两个包的 `dependsOn`，要复核这项快照。
- 注释：分支锁的分组注释进塞外 stage_02、昭南 05b 的顶层 `note`；兼容变体的来源写进各条必填的 `note`；塞外 stage_02 原 note 里「目标特判、按地点分段的章名是算法，留在 TS」改为记录本批搬入的内容。
- catalog：`stageMeta` 新增 41 个事件／关级字段（原有字段字节不变、关顺序不变），`texts` 新增 36 键（原键不变），其余段不变；version `ed494b3d542c4086` → `ec3948d6059d3eb5`。
- 棘轮：`playerActionPresentation.ts` 31 → 0、`fixedQuestObjectives.ts` 5 → 0、`branchDecision.ts` 6 → 1、`eventNarrativeView.ts` 33 → 6（剩主角 id 回退 2 行、汉／唐从 stageMeta 派生的 4 个导出），总数 835 → 767、文件数 67 → 65，前缀模板行不变（1）。
- 测试：四个 `*PackMigration` 的「未搬残留」改为残留 0（塞外、昭南另把 `playerActionPresentation.ts`／`branchDecision.ts` 纳入检查，昭南断言 `branchDecision.ts` 只剩 shanghou）；`contentPackLineFormats` 的目标「与 TS 重复」反例改用合成的临时 TS 目标（`withTsObjective`，临时替换模块导出 `resolveFixedQuestObjectiveIn`，覆盖表是冻结对象加不进条目），「只对部分拍特判」反例改用 `WHOLE_STAGE` 第一拍的合成临时特判，读取方优先级一项里依赖已删特判的两半退化为空；`report75ea` 改读合并后的 `LOCKED_DECISIONS`（原按源码正则读 TS 表）；`fixedQuestObjectives` 的覆盖事件计数 61 → 64（三条原代码特判原先不在计数集合里）。护栏测试与 `tests/fixtures/` 一字未改、原样通过。

## 2026-11-11 IF 分歧表进人物包（B5）

人物包 `packs/characters/`（`qingyu.characters`，`dependsOn` 仍只有 `qingyu.core`）manifest 加 `ifBranches: ["if-branches.json"]`。`divergenceLedger.ts` 的 `TS_AUTO_BRANCH_RULES`（5 条，其中 4 条带 `prompt`，`lcq.if_xieyi_longrest` 没有）、`TS_AUTO_CONSEQUENCE_RULES`（1 条，带 `prompt`）与 `TS_DIVERGENCE_PROMPTS`（1 条：`offscreen.lcq.xingyuehu_war`）原样搬入 `if-branches.json` 的 `branches`／`consequences`／`prompts`，三张 TS 表为空；`resolveReconcileBranchId`／`recordReconcileDivergences`／`recordOffscreenDivergence`／`formatDivergencePrompt`／`acceptedStatusPattern`／`mergeIfBranches` 导出名与行为不变。权威来源现为这份 JSON（改了再跑 `node scripts/content-packs.mjs`）。
- 写法照 F0a：`acceptedStatuses` 写字符串数组（`["alive","longrest","incapacitated"]`、`["dead"]`、`["missing"]`），运行时编译出的正则与原表逐字相同；条目键序与原表相同。文案（含人物裁定 #92／#93／#97／#114 的约束句）由脚本从原 TS 模块直接转写，逐字相同。
- 注释：分支表头注释（R2-0V registry 说明 + 来源 `character-canon/qingyu.if-branches.json` + CANON-DECISIONS #90）进第一条分支的 `note`；后果表上方注释进那条后果的 `note`；`prompts` 是「id → 文案」的对象，条目不能带 `note`，它上方那句注释进文件顶层 `note`。编译时剥掉。
- 顺序：TS 表为空，合并后的分支／后果顺序就是 JSON 顺序（`find` 取第一条命中，s06_03 的分支与失踪后果互斥，顺序不影响结果）；`formatDivergencePrompt` 的查找顺序（分支 → 分歧记录 id → 后果；后果匹配状态不 trim、落旗标的匹配 trim）是代码，没动。
- 留在 TS 的只有代码：`characterFlagSlug`、落旗标逻辑、查找函数本身；`offscreen.lcq.xingyuehu_war` 这个 id 仍由冻结文件 `runtime.ts` 生成，只有它的提示在包里。
- `tests/contentPackCoreCharacterFormats.test.mjs` 搬迁演练的分歧一段改为取人物包 `if-branches.json` 原样转写、对照值改为真实 catalog 段的合并（TS 表搬空后原来的转写取到 0 条）。
- catalog 只变 `ifBranches` 段与 version（`a10abf5c8c597660` → `e3952d7c9800d358`）；棘轮 `divergenceLedger.ts` 17 → 0（总数 958 → 941，文件 66 → 65）。

## 2026-11-11 参数化派生条件与计入线、失败收束进包（阶段 2a）

`compass.qinEntryReady` 改由秦包声明；「哪些国家线计入收束计数」「失败收束事件」从 numbers 搬进各线自己的 `nation-lines.json`。加一条国家线只改包，不再要改 numbers（PR C 留下的限制消掉）。
- **`nation-lines.json` 新字段**：`countsTowardClosedLines`（必填，布尔，新线作者必须明说要不要计入）；`failureClosureEvents`（可选，缺省等于 `[]`，只许 `countsTowardClosedLines: true` 的线写）。现值：南荒、晋、宋、汉、唐为 `true` 且写 `failureClosureEvents: []`（与原 numbers 逐项相同）；秦、太泉为 `false`、不写 `failureClosureEvents`。
- **新 manifest 段 `compassConditions`**（文件列表，每个文件是数组），归属种类 `compassCondition`。每条只认 `id`、`kind`、`min`、`unlessLineClosedByWorldEvent`：`kind` 只收 `closedLinesAtLeast`（已收束的计入线条数 ≥ `min`）；`min` 是整数，或数值权威路径字符串（运行时用 `resolveNumberRef` 现读，tuning.json 热改照样生效）；`unlessLineClosedByWorldEvent` 可选，值是国家线 id，该线已被世界事件关闭时条件恒为 false。秦包新建 `packs/qin/compass-conditions.json`：`{"id":"qinEntryReady","kind":"closedLinesAtLeast","min":"story.lineCompass.qinEntry.minClosedLines","unlessLineClosedByWorldEvent":"qin"}`。阈值 `story.lineCompass.qinEntry.minClosedLines`（3）留在 numbers。
- **编译期校验**：`countsTowardClosedLines` 必须是布尔；`failureClosureEvents` 元素是非空串、不重复，只出现在计入线上，**且每个事件必须存在（内置关或包内关事件，新增检查）**。`compassConditions` 的 `id` 全局唯一、不能是保留 id `anyLineClosed`；`kind` 只能是 `closedLinesAtLeast`；`min` 是整数时、或按编译期 numbers 解析路径后，必须是 1 到计入线条数之间的整数；`unlessLineClosedByWorldEvent` 必须是本次编译登记的国家线。地图入口 `readyPath` 不再写死为 `compass.qinEntryReady`，改为必须是 `compass.<本次编译声明过的 id>` 或 `compass.anyLineClosed`。这些替代原 `numbersRegistry.ts` 的「anyLineClosed.lineIds 须恰为南荒、晋、宋、汉、唐」「failureClosureEvents 的键须恰为计入线」「阈值不超过计入线数」，不再要求恰好是哪几条。一律用这次编译出的 nationLines 与 compassConditions，不读磁盘上的旧 catalog（M2）；删掉 catalog.json 后单次重建可用、产物逐字节相同。
- **catalog**：`nationLines` 每条多出新字段；新顶层段 `compassConditions`（紧跟 `nationLines`，放在末尾）；其余字节不变，version 随之变化（`ca385e4a806b1d9a` → `bc06a3b4ba7a9e18`，内置模组重新播种一次）。
- **运行时**：`nationLines.ts` 新导出 `CLOSURE_TALLY_LINE_IDS`（按 order 过滤出的计入线）、`FAILURE_CLOSURE_EVENTS`（计入线 → 失败收束事件）、`COMPASS_CONDITIONS`，`contentPacks/index.ts` 转导出。`lineOutcomes.ts` 的 `lineClosed` 失败终点改读 `FAILURE_CLOSURE_EVENTS`，`nationClosedLineCount` 改数 `CLOSURE_TALLY_LINE_IDS`。`ledgerConditions.ts`：`COMPASS_DERIVED_IDS` 导出名不变，值改为 `['anyLineClosed', ...包声明的 id]`（现值仍是 `['anyLineClosed','qinEntryReady']`）；`compass.anyLineClosed` 改读 `CLOSURE_TALLY_LINE_IDS`；不再有 `qinEntryReady` 分支，包声明的 id 走通用求值：**先判 `unlessLineClosedByWorldEvent`、后计数**，与原来的求值顺序相同（`lineClosed` 结果变化时写 identity 调试日志，短路顺序不变）。2b 之前「被世界事件关闭」由 `heimohaiFestival.ts` 新增的通用名函数 `lineClosedByWorldEvent(save, rt, lineId)` 提供（就是 `lineId === FESTIVAL.qinLineId && qinClosedByFestival(save, rt)`），2b 换到 worldEvents。
- **numbers**：删 `story.lineCompass.anyLineClosed`（整段，含 `note`）与 `story.lineOutcome.failureClosureEvents`，重生 `game-numbers.qingyu.json`。`numbersRegistry.ts` 删这两项 FIELD_SPECS 与原交叉校验（`'qin'`／`'taiquan'` 字面量随之消失），只留一条通用检查：包声明的条件 `min` 引用数值路径时，该值不得超过计入线条数（报错文案同原来：`story.lineCompass.qinEntry.minClosedLines 不得超过计入线数`）。注意：tuning.json 若含已删的键会被 LCQ-NUM-002 整份拒绝，上线前确认部署那份。
- **必须永久保留**：条件路径 `compass.qinEntryReady`（旧档事件 conditions 里烘焙了它）与 `compass.anyLineClosed`；导出名 `COMPASS_DERIVED_IDS`、`nationClosedLineCount`、`lineClosed`、`NATION_LINE_IDS`。`tests/nationLinesPack.test.mjs` 钉住秦包声明了 `qinEntryReady`、秦地图入口 readyPath 仍是它。
- 测试：`tests/stage2CompassGolden.test.mjs`（新）在旧代码上记下 qin-replay 4 份、lines-replay 12 份旧档走真实读档链后的派生读取点与右栏线卡，加两种开大祭的合成档，重构后逐字节不变。`tests/nationLinesPack.test.mjs` 的合成线单次重建删掉了给 numbers 打的补丁，`countsTowardClosedLines` 为 true／false 各跑一次。

## 2026-11-11 行旅定义与常驻入口进塞外／昭南包（B8）

塞外包 `packs/saiwai/` manifest 加 `openWorldSlices: ["open-world-slices.json"]`；昭南包 `packs/zhaonan/` manifest 加 `openWorldSlices: ["open-world-slices.json"]`、`persistentEntries: ["persistent-entries.json"]`。两包的 `dependsOn` 仍只有 `qingyu.core`：编译通过，归属扫描没有报引用别包定义的 id，没有成环；核心包 `timeline.json` 的 `sliceEntered` 引用五原切片 id，不需要改依赖（`definition.id` 不登记归属，F0b）。
- **昭南 `open-world-slices.json`**：一条，key `nanhuang`。原 `travel/defs/qingyuNanhuang.ts` 的 definition（areas 12、zones 20、routes 29，notices／actors／problems／actions 为空）、`stageIds`（5 关）、`stepSceneStagePrefixes`（`lcq.stage_03b`、`lcq.stage_04`，原 `qingyuNanhuangStepScenes.ts`）、`positionNodes`（碧鲮：segment、placeLocationId、海神殿一节点）。
- **塞外 `open-world-slices.json`**：一条，key `wuyuan`，整份五原切片：definition 的 zones（8）来自原 `qingyuWuyuanZones.ts`，routes 8／notices 2／actors 2／problems 1／actions 2 来自原 `wuyuanOpenWorldSlice.ts`；`constants` 两份合并（节点 id 8 个在前，切片与路线 id 7 个在后）；`zoneRanks`（6 个节点）、`actionJudgement`、`actionDescribe`；`positionNodes` 只有 segment／placeLocationId（无节点表）。
- **昭南 `persistent-entries.json`**：algae、rejoin 两条，按原顺序。编译器给 algae 带上 `templateEvent`（04b 内置关原始事件，与原静态 import 深相等），catalog 因此多出一份事件，属预期。
- **生成方式**：JSON 由脚本从当前 TS 模块的求值结果转写（转写同 `contentPackPresentationFormats` 搬迁演练第 1 步），id 都是求值后的值；`E()`／`B03()`／`B04B()`／`journey()`／`local()`／`after()` 随表删掉，前缀模板行归零。原文件头注释与行内注释进条目 `note`（编译时剥掉）。
- **TS 侧**：`TS_NANHUANG_OPEN_WORLD_SLICE`、`TS_WUYUAN_ZONE_PART`、`TS_WUYUAN_OPEN_WORLD_SLICE` 只剩 `{key}`；`TS_NANHUANG_STEP_SCENE_STAGE_IDS` 为 `[]`；`TS_PERSISTENT_ENTRIES` 为 `[]`，`persistentLineEntries.ts` 对 04b 关 JSON 的静态 import（只给 TS 条目兜底取模板）随之删掉。全部原导出名、类型与取值不变（两棵树逐项对比）。留在 TS 的：`wuyuanOpenWorldSlice.ts` 的逻辑代码（强制路线、王哲殉军、`hasDepartedWuyuan` 事件列表等），`persistentLineEntries.ts` 的 `QINGYU_STAGE_PREFIX`。
- **编译器（M2，纯机制）**：`openWorldSlices` 非空时编译器要读 `JUDGEMENT_KINDS`，原来经 `src/utils/judgementEngine.ts`，其 import 链会读 `generated/catalog.json`，删掉 catalog 后单次重建失败（`contentPackRebuild`、`nationLinesPack` 报红）。改为：`JudgementKind`／`JUDGEMENT_KINDS` 原样拆到纯模块 `src/utils/judgementKinds.ts`，`judgementEngine.ts` 原名转导出，编译器读纯模块。
- catalog 只变 `openWorldSlices`、`persistentEntries` 两段与 version（`ca385e4a806b1d9a` → `95f05996173bed2e`）；棘轮总数 818 → 739（文件 66 → 63），前缀模板行 1 → 0。

## 2026-11-11 结局表进塞外／昭南包（B7）

塞外包 `packs/saiwai/` 与昭南包 `packs/zhaonan/` 的 manifest 各加 `endings: ["endings.json"]`（只加这一段，其它行不动）。条目用 F0b 的 `endings` 格式，由脚本从 TS 求值结果转写（同 `contentPackPresentationFormats` 搬迁演练的转写），不手抄：

- 塞外 `endings.json`（4 条）：E01 `baihu_beheading`、E02 `ajiman_bond`（带 `pathText`：来源 `lcq.event.wuerlang_joins`，正文键 `lcq.ending.death.ajiman_bond.ajiman_path`）、E03 `paolao`、E04 `wangzhe_blast`。
- 昭南 `endings.json`（4 条）：E05 `shanghou_relic`；E06 `ghost_king_skull`、E07 `dragon_well`、E08 `fail.dragon_essence` 三条 `key` 与 `battleLoss` 写在同一条里（`endingId` 全部包里只能出现一次）。三条战败结局的来源事件都在 05b，各自挂着场面合同，编译通过。
- 归属：`endingId` 与结局里的事件都不是别的包定义的 id，两包 `dependsOn` 仍只有 `qingyu.core`，无成环。
- 顺序：包按目录名编译，`saiwai` 在 `zhaonan` 前，合并后的结局编号表仍是 E01→E08；TS 表为空，`BATTLE_LOSS_ENDINGS` 就是昭南包的顺序 E06→E07→E08，与原表相同（B0 深快照 `residual-tables-snapshot.json` 原样通过）。
- 注释：`ENDING_PATH_TEXTS` 的裁定簿 #240 说明、战败表「战斗正式接入时消费」说明进对应条目的 `note`（编译时剥掉）；TS 侧原注释保留并注明已搬。
- TS 侧：`TS_ENDING_KEYS`、`TS_BATTLE_LOSS_ENDINGS`、`TS_ENDING_PATH_TEXTS` 清空，导出名、合并函数、`BATTLE_LOSS_ENDINGS` 导出不变（冻结的 `runtime.ts:3799` 和 `sceneModule/host/controller.ts` 照旧读合并值）。`TS_BATTLE_LOSS_ENDINGS` 原来靠 `as const` 推类型，清空后显式标成 `readonly (PackBattleLossEnding & { endingId })[]`。留在 TS：`canonicalEndingId` 的旧 E01 别名（2 行，旧档补丁）、`migrateLegacyE01Ending`，以及 `fixedEndingNarratives.ts` 里的 `applyStepSceneLedger` 九阳一行和 `sceneLedgerSummary` 4 行（都是代码）。
- 测试：`tests/contentPackPresentationFormats.test.mjs` 两处——endings 反例「包 key 与 TS 编号同值」改为先往 TS 表临时加一个编号再撞（原写法在 TS 表为空时退化成撞合成包外的 E01，合成包编译不含真实包，测不到）；搬迁演练的 `before.endingKeys／battle／paths` 改取当前合并值（同一测试的 `locks` 早就这样写）。
- catalog 只变 `endings` 段（0 → 8 条）与 version（`ca385e4a806b1d9a` → `4e5ec9ab27c9e9da`）；棘轮 `endingPresentation.ts` 10 → 2、`fixedEndingNarratives.ts` 15 → 5（总数 818 → 800，文件数 66 不变）。

## 2026-11-12 合同哈希迁移表进核心包（BZ1）

冻结的 `runtime.ts` 里 `BATCH6_TEXT_CONTRACT_REVISIONS`（存档合同哈希为 `from`、当前合同为 `to` 时承接旧档动作进度，不清零）12 条原样搬进核心包；以后改合同文案要加迁移，只改包，不再解冻 runtime.ts。纯搬迁，行为逐项等价。
- **格式**：核心包 `packs/qingyu/` manifest 加 `contractRevisions: ["contract-revisions.json"]`（文件列表，每个文件是数组）。条目 `{"eventId","from","to","note?"}`，顺序同原对象字面量。原表里夹在条目之间的 3 行 `//` 注释进下一条的 `note`（编译时剥掉）；失效的三条另在 `note` 里注明（见下）。文件由脚本从基线 runtime.ts 的字面量转写，不手抄。
- **编译**（`scripts/content-pack-core-formats.mjs` 的 `compileContractRevisions`，纯数据）：只认这四个字段；`eventId` 非空且在本次编译的事件表里（内置关套 overlay、含人物线投影出的 `_ins_` 事件，加包内关）；`from`／`to` 是 8 位小写十六进制且不相等；`eventId` 全部包里只出现一次（同包报 `duplicate eventId`，跨包报 `contractRevision X defined by both A and B`）。`definedIds` 对本段不登记归属，原始值照常进引用扫描。不进 `coreFormatKinds`，单独一段，放在 catalog 末尾 `compassConditions` 之后。
- **不校验 `to` 等于当前合同哈希**：哈希函数 `stableContractHash` 在冻结的 runtime.ts 里且未导出；已失效的条目会让编译立刻失败（不再是等价搬迁）；在编译器里另抄一份算法会慢慢走样。这一层由 `tests/contractRevisionsPack.test.mjs` 的失效守卫做：只经导出入口 `migrateBatch6TextContracts` 判定，钉住「to ≠ 当前合同哈希」的集合恰好是 `s02_04`、`ningyu_regicide_offer`、`silent_sheyi_village`，新增条目哈希写错会变红。
- **已失效但原样保留的三条**：`s02_04`（time-overlay 加了 `timeAdvance`；`to` 是不套 overlay 的原始 JSON 哈希，`batch10Compliance` 用原始 JSON 断言，改不得）；`silent_sheyi_village`（`to` d33e6b9d 既不等于当前哈希 09d75ce8，也不等于去掉 `intentMatch` 后的 e36a4614）；`ningyu_regicide_offer`（`to` 19003cbb 是去掉 `intentMatch` 后的哈希，当前为 9e66a2a6；它在 `sameDeliveryContract` 名单里，旧档迁移由那条路径与 `migrateV03NaturalIntentMetadata` 承接，B0 快照看不出差别）。
- **运行时**：`runtime.ts` 只改两处——import `CONTENT_PACKS`；表定义改为 `Object.fromEntries((CONTENT_PACKS.contractRevisions || []).map(r => [r.eventId, { from: r.from, to: r.to }]))`。读取处 `reconcileEventActionContract`、`migrateBatch6TextContracts` 未改；两者都只按 `[event.id]` 查，原型链行为相同、与键序无关，编译期禁止重复键。`CONTENT_PACKS` 类型加 `contractRevisions?: PackContractRevision[]`（`coreFormats.ts`）。
- catalog 只多末段 `contractRevisions`（12 条）与 version（`a8bc6072e692db28` → `52057a935265d870`，内置模组重新播种一次）；删 catalog 后单次重建逐字节相同。棘轮 runtime.ts 74 → 62，总数 588 → 576（文件数 60 不变）。

## 2026-11-11 大祭改成包声明的世界事件 worldEvents，右栏通用卡片（阶段 2b）

新包 `packs/festival/`：manifest `id:"qingyu.festival"`、`dependsOn:["qingyu.core","qingyu.qin"]`、`texts:["texts.json"]`、`worldEvents:["world-events.json"]`。要依赖秦包，是因为声明里引用秦关 `lyg.qin_xianyang`、秦口信事件 `liuchao.event.qin_hook_fangshi_rumor`、`qin` 线，三者都归秦包；归属扫描靠 `dependsOn` 满足，没有成环。终关 `lyg.shituolin_endgame` 是内置关，不归任何包。
- **`world-events.json`**：数组，每条 `{id, eventId, actionId, startedExtensionKey, stageId, availableWhen, blockedInStageIds, closes:[{lineId, stageId, messageEventId}], textKeys:{label, warning, transition, blocked}}`。大祭一条：`id:"heimohaiFestival"`，`eventId`／`actionId` 与原 numbers 同值，`startedExtensionKey:"festivalStarted"`，`stageId` 即原 `finalStageId`，`availableWhen:"stageRailSettled"`（只收这一个值，即原 `finalStageComplete` 的口径：rail 每拍完成／场外结算／`flags.….done` 对应的 `.void`），`blockedInStageIds:["lyg.qin_xianyang"]`，`closes` 一条（qin 线、秦关、秦口信事件）。可选 `settlesOpenLinesAs`（2026-12-29 加，R-019）：值须是 `story.lineOutcome.tiers` 之一；事件开始当下，`startWorldEvent` 把还没收束的判档线（`lineClosed` 为假）一律写成这一档（此前已开始的旧档由 `syncLineOutcomes` 在当前关内补写），已收束的（写过档的、只靠 `closedWhen` 回读的）不动，非判档线不写。大祭填 `"unresolved"`。
- **`texts.json`**：`worldEvent.heimohaiFestival.{label,warning,transition,blocked}` 四条，与原 numbers（b4a98ee1 的 `story.lineCompass.festival`）逐字节相同（含【扩写】【扩写·待剧情策划】标记；`tests/worldEventsPack.test.mjs` 钉住）。
- **编译期校验**（`scripts/content-packs.mjs`，放在地图入口校验之后）：字段只认上面九个加可选的 `settlesOpenLinesAs`（值不在 `story.lineOutcome.tiers` 里即报错）；`id` 全局唯一（归属种类 `worldEvent`）；`eventId`、`actionId`、`startedExtensionKey` 在全部世界事件里唯一；`eventId` 不能与任何关里的事件 id 重名；`startedExtensionKey` 须匹配 `^[A-Za-z][A-Za-z0-9]*$`，且不是已知保留键（`mapEntryResume`、`mapEntryMessages`、`读档迁移`、`actionTime`、`questLog`、`stageDepartureMap`、`stageDepartureIdle`、`specialNpcId`、`linePrompted`、`combatHeadline`、`c01ProtagonistBirth`、`c01LifespanCacheVersion`，以及各试玩的 `extensionKey`）；`stageId` 是已有关，且在 TS 校验阶段确认有 canon rail（`CANON_RAIL_PROFILES`）；`blockedInStageIds` 不重复，每一关都必须是某个 mapEntries 的 `stageId`（blocked 时可用性按 `mapEntryResume.runtime` 算，只对地图入口关成立）；`closes[].lineId` 是本次编译登记的国家线，`stageId` 是已有关，`messageEventId` 属于这一关，同一条线最多被一个世界事件关闭；`textKeys` 恰好四个键，都指向存在的正文，label 非空。一律用这次编译出的 stages／events／nationLines／mapEntries／texts，不读磁盘上的旧 catalog（M2）；删掉 catalog.json 后单次重建可用、产物逐字节相同。
- **catalog**：新顶层段 `worldEvents`（紧跟 `compassConditions`，放在末尾；没有包声明时为 `[]`）；`texts` 多四条；其余字节不变，version `a8bc6072e692db28` → `20d6aaf285a59294`（内置模组重新播种一次）。
- **运行时**：新通用模块 `src/modules/scenarioMods/worldEvents.ts`：`WORLD_EVENTS`、`worldEventView(save, def)`、`worldEventViews(save)`（右栏卡片，按声明顺序）、`startWorldEvent(save, id, choice)`、`lineClosedByWorldEvent(save, rt, lineId)`、`stageClosedByWorldEvent(save, rt, stageId)`、`worldEventCloseHolds`、`worldEventText`。语义逐行照原 `heimohaiFestival.ts`：blocked 关里可用性取 `mapEntryResume.runtime`；available 要求没有 gameOver、不在场面中；写入顺序是扩展键 → completedEventIds（去重）→ 编年史条目（`chronicle.<modId>.<eventId>`，字段与 sequence 算法照旧）→ 按 `closes` 删口信拍。`lineCompass.ts`、`mapEntries.ts`、`ledgerConditions.ts`、`RightSidebar.vue` 只 import worldEvents。`heimohaiFestival.ts` 降为兼容薄壳：`FESTIVAL`（10 个键同名同值，由声明和 texts 拼出）、`qinClosedByFestival`、`festivalView`、`startHeimohaiFestival`、`lineClosedByWorldEvent` 导出名永久保留，全部委托给 worldEvents。`debugCategories.ts` 与 `docs/DEBUG-LOG.md` 的 world 大类补登 `worldEvents.ts`。
- **右栏**：大祭块改为 `<template v-for="card in worldEventCards">` 卡片，saving／error 按卡片 id 分开记；class、disabled 条件、`playerFacingText`、`LCQ-UI-007`、按钮文案「开启大祭」照旧。只有一个世界事件时渲染出的元素、class、属性、文案与原来一致（Vue 的 v-for 片段多两个空锚点）。
- **numbers**：删 `story.lineCompass.festival` 整段（`mod-kit/numbers-progress.json`）与 `numbersRegistry.ts` 的对应 FIELD_SPEC，重生 `game-numbers.qingyu.json`。tuning.json 若含 `story.lineCompass.festival` 会被 LCQ-NUM-002 整份拒绝，上线前确认部署那份。
- **必须永久保留**：`系统.扩展.festivalStarted`、`lyg.event.heimohai_festival_start`、`start_heimohai_festival`、编年史 id 格式 `chronicle.<modId>.<eventId>`、`heimohaiFestival.ts` 的导出名、按钮文案「开启大祭」。
- 测试：`tests/festivalReplay.test.mjs`（新）在旧代码上冻结 8 种情形的 `festivalView`、`startHeimohaiFestival` 返回与存档 diff（期望在 `tests/fixtures/festival-replay/expected.json`），重构后逐字节不变；`tests/worldEventsPack.test.mjs`（新）是编译期负例、搬迁逐字与「通用模块不 import heimohaiFestival」的钉子。

## 2026-11-12 新国家线即插即用：已知事件含包关事件、关→地区进包（G1、G2）

结构验收（`tests/syntheticLineAcceptance.test.mjs`）发现的两个硬缺口。修完后加一条新国家线只放线包目录、**单次编译**即可，不再重建 mod-kit 实体索引，也不再改 `overrides.json`。现有八条线、全部旧档行为逐项不变；catalog 逐字节不变（`8d9aa2e611643877`）。

- **G1 已知事件**：
  - 运行时 `playerLedgerRules.ts` 的 `knownEventIds()` 由「实体索引 kind=event」改为「实体索引 ∪ `CONTENT_PACKS.stages` 的事件 ∪ `CONTENT_PACKS.overlays` 的事件（含人物线投影出的 `_ins_` 事件）」。口径与编译器的 `events` 表一致（内置关套 overlay 加包内关；内置关原始事件都在索引里）。读它的有 `orderedDoneEventIds`（跨关 `done.*`、`closedWhen`、右栏线卡、`lineOfEvent`）和 validator 的缺省值。`playerLedgerRules.ts` 新 import `../contentPacks`；它本来就经 numbers 间接读 catalog，依赖方向没变。
  - validator：`validateLineCompassTable` 加第 5 个参数 `knownEvents`，`validateScenarioMod` 加第 2 个参数 `{ knownEventIds }`，内部 `checkLedgerRefs` 也加了同名参数，缺省都是 `knownEventIds()`。下一步表 `step.eventId`、正式步与 pending 步的 `done.*`、关内账本条件的 `done.*` 都查这张表。
  - 编译器（`validateWithTs`）给这三处传 `new Set(events.keys())`，也就是这次编译出的事件表。不经运行时 `knownEventIds()`，所以不读磁盘上的 catalog 或实体索引（M2）。不存在的事件照样报 `Unknown event id`。
  - 等价性：现有数据里，包关与 overlay 的 40 个事件全在索引里；索引 585 个事件恰好等于编译器事件表，两个方向的差集都为空。所以编译期和运行时的集合都没变。
- **G2 关→地区**：
  - 格式：`stageMeta` 条目加可选字段 `region`（地区名），例如 `{"stageId":"<包内关>","region":"<地区>"}`，可以和 `presentation` 等字段写在同一条里。
  - 运行时 `reputationLedger.ts`：`STAGE_REGION = { ...overrides.stageRegions, ...包 stageMeta 的 region }`，包声明按 stageMeta 顺序接在后面。`lineOfStage`、`lineOfEvent` 的回退、`regionStanding` 都随之认得新关。
  - 编译期校验：
    - 值必须是非空串；
    - 只许给**包内关**写（内置关的地区在 overrides）。关属于别的包时，要由通用归属扫描要求 `dependsOn`；
    - 地区必须是 overrides `stageRegions` 已有的值，或这次编译登记的某条国家线的 `regions`（所以「塞外」也收）；
    - overrides 已有的关不得再写，同值也报错，保持单一真值。overrides 由编译器从 `mod-kit/entity-ledger/overrides.json` 只读。
  - 报错文案：`stageMeta X: region must be a non-empty string`、`region is only for stages defined in a pack …`、`region also set in mod-kit/entity-ledger/overrides.json stageRegions`、`unknown region R …`。
  - 取舍：没选 `nation-lines.json` 加 `stageIds`，因为那样映射的是关→线，地区还得另外推，而一条线可以有多个地区。也没选给包内关 manifest 加字段，因为那会改 ScenarioMod 的 schema，内置关也共用这个 schema。`stageMeta` 本来就是「包对某一关的元数据」，按 stageId 全局唯一、已经进归属扫描，加一个字段改动最小。
  - 现有八条线不搬：`stageRegions` 留在 overrides 原地（含秦包关 `lyg.qin_xianyang`）。
- **测试**：`syntheticLineAcceptance` 用例 1、2、7 的 G1、G2 现状钉子改成正向断言：单次编译与 `--check` 通过；副本里改动的非包文件只有 catalog.json，实体索引逐字节不变；离开本关后跨关读到本线事件、`closedWhen` 收束生效；`STAGE_REGION`、`lineOfStage` 认得新关，下一步表没写的拍也归本线，地区立足度计入本关。用例 8 加了负例：下一步表 eventId 与 closedWhen 指向不存在的事件、地区不存在、空串、内置关、别包的关缺 dependsOn、与 overrides 重复（同值）。G4–G7 的钉子不变。

## 2026-11-12 判档线与「失败是否结束游戏」进各线包（G4）

结构验收的缺口 G4：判档线集合（太泉解锁数的「已收束判档线」、收束档写入口、规则表 lineId 校验都读它）与逐线「失败是否结束游戏」原在 numbers 的 `story.lineOutcome.judgedLines`／`failEndsGame`，加线要改 numbers。现搬进各线包 `nation-lines.json`（用户 2026-11-11 15:06 批准「把 numbers 里的剧情映射搬进内容包」）。取值逐项不变：判档线仍是 nanhuang、jin、song、han、tang、qin，顺序相同，六条 `failEndsGame` 全 false；太泉不判档。

- **格式**：`nation-lines.json` 条目加两个可选字段 `judged`、`failEndsGame`，例如 `{"lineId":"qin","order":6,"regions":["秦国"],"countsTowardClosedLines":false,"judged":true,"failEndsGame":false}`。
  - `judged`：布尔，缺省＝不判档。六条判档线写 `true`，太泉不写。
  - `failEndsGame`：布尔，**只许、且必须**写在 `judged: true` 的线上（即原「键须正好是 judgedLines」）。
- **编译期校验**（`scripts/content-packs.mjs`，接在阶段 2a 的 nationLines 新字段校验之后）：`judged must be true or false`；`failEndsGame is only for lines with judged: true`（不写 judged 或 `judged:false` 时写了 failEndsGame）；`judged line must set failEndsGame to true or false`（判档线缺写或类型不对）。键白名单加这两个字段。原 registry 的「元素须为国家线 id、不重复」由 lineId 唯一性天然保证；**不再要求判档线至少一条**（局部编译合法），实际约束由 registry 的 `minClosedLines ≤ 判档线条数` 兜底。
- **顺序**：判档线顺序＝`catalog.nationLines` 的 order 顺序（编译器已排好），与原 numbers 数组逐项相同。读顺序的只有 `closedLineIds`（`judgedLineIds().filter(...)`，太泉解锁的 `lines.closedIds` 随之）。
- **运行时**：`nationLines.ts` 新导出 `JUDGED_LINE_IDS`（按 order）、`FAIL_ENDS_GAME`（判档线 → 布尔，非判档线没有键），经 `contentPacks/index.ts` 转导出。`lineOutcomes.ts` 的 `judgedLineIds()`、`lineFailEndsGame()` 名字与签名不变，改读这两个常量（`lineFailEndsGame` 加了 own-property 判断，原型链键恒 false）；`playerLedgerRules.ts` 校验的缺省判档集合改为 `JUDGED_LINE_IDS`（`refs.judgedLines` 参数保留）；`numbersRegistry.ts` 删两条 FIELD_SPEC 与原交叉校验段，`minClosedLines` 上限改读 `JUDGED_LINE_IDS.length`。报错／日志文案（`LCQ-SAV-024`、规则表「lineId 不在 story.lineOutcome.judgedLines」、`minClosedLines > story.lineOutcome.judgedLines 条数`）为保持逐字节等价**原样未改**，文案里的旧键名已不存在，留待以后统一改。
- **numbers**：删 `story.lineOutcome.judgedLines`、`story.lineOutcome.failEndsGame`，改写 `lineOutcome.note` 相应半句；`tiers`、`writeOnce`、`story.lineUnlock`（含其 note 里提到 judgedLines 的半句）不动；重生 `game-numbers.qingyu.json`。tuning.json 若含这两个键会被 LCQ-NUM-002 整份拒绝（同 2a/2b），上线前确认部署那份。热改不再能改判档线或 failEndsGame（原来可以），改它们要改包并重编译。
- **catalog**：只有 `nationLines` 六条各多两个字段与 version（`8d9aa2e611643877` → `518235dc6c3271a1`，内置模组重新播种一次）；删 catalog 后单次重建逐字节相同。
- **测试**：`tests/g4JudgedLinesGolden.test.mjs`（新，22 项）在旧代码上冻结判档线集合与顺序、逐线 failEndsGame、逐线写档与规则表判档校验、16 份旧档与 5 种合成档的 `closedLineIds`（三种档位口径）、`nationClosedLineCount`、太泉 `lineUnlockStatus` 与 `unlock.taiquan` 读数，搬迁后逐字节不变。`syntheticLineAcceptance` 用例 4 的 G4 钉子改成正向断言（合成线写 `judged:true, failEndsGame:true` 后进判档线、`closedLineIds` 与太泉解锁数到它、`lineFailEndsGame` 读到 true），用例 8 加形状负例。G5–G7 的钉子不变（G3 在该测试里本来就没有钉子）。

## 2026-11-12 编译期校验补充

阶段末只读复核指出：几类包数据写错了也能通过编译与 `--check`，到运行时才静默失效。本节给「照文档新写一个线包」补护栏。现有七条线的数据原样通过，catalog 逐字节不变（version 仍是 `518235dc6c3271a1`）；删掉 catalog.json 后单次重建，产物逐字节相同。实现都在 `scripts/content-packs.mjs`，负例在 `tests/syntheticLineAcceptance.test.mjs` 用例 8，键名单对账在 `tests/extensionKeyRegistry.test.mjs`（新）。

### 新增校验

| 段 | 规则 | 报错原文 |
|---|---|---|
| `mapEntries` | 字段白名单＝运行时读取的字段：`id`、`stageId`、`eventId`、`locationId`、`readyPath`、`previewTextId`、`returnLabelTextId`、`returnTextId`、`returnChronicleTextId` | `map entry <id>: unknown field <字段>` |
| `mapEntries` | `locationId` 须是规范地点 id：`mod-kit/entity-catalog/locations.json` 的条目 id，且不是包 `locationAliases.canonical` 的键。运行时按 `canonicalLocationId(点击的地点) === entry.locationId` 比对，写别名永远对不上 | `map entry <id>: locationId <L> is not a canonical location id (mod-kit/entity-catalog/locations.json entry id; aliases do not match at runtime)` |
| `mapEntries` | 全部包里两条入口不得共用同一个 `locationId`，否则运行时 `find` 只取第一条 | `map entry <id>: locationId <L> also used by map entry <另一条 id>` |
| `mapEntries` | 四个文案键写了就须在 texts。这条原来就有，现在由负例钉住 | `invalid map entry <id>`（与关、入口拍、readyPath 不合法同一句） |
| `worldEvents` | `startedExtensionKey` 的保留键补齐：编译器的 `RESERVED_EXTENSION_KEYS` 补上了 `beatActionIdle` 等 src 实际在用的键，另并入试玩的 `extensionKey`（catalog.playtests），以及 `mod-kit/dual-model.json` 的 `dualModel.backend.extensionKey`（现值 `dualModelConsistency`）。`tests/extensionKeyRegistry.test.mjs` 扫描 src，扫出的键必须都已登记；以后新加扩展键却没登记，测试会红 | `world event <id>: startedExtensionKey <键> must match ^[A-Za-z][A-Za-z0-9]*$ and not be a reserved key`（原句不变） |
| `worldEvents` | `closes[].stageId` 须满足二者之一：(1) 是 `lineId` 那条线的关，即关 → 地区（overrides `stageRegions` ∪ 包 `stageMeta.region`，同运行时 `STAGE_REGION`）→ 国家线（`nationLines.regions`）；(2) 是某条地图入口的关 | `world event <id>: closes: stage <S> is neither a stage of line <L> (stageRegions/stageMeta region) nor a map entry stage` |
| `secondaryLines` | `entryHintKeys` 只在线写了 `unlock` 时才读（`secondaryLineEntry.ts`） | `secondary line <id>: entryHintKeys: only read for lines with unlock` |
| `secondaryLines` | 外形：`{locked:{title,realm,lines,deadlinePrefix},variants:{<说法>:[…]}}`；`variants` 非空 | `… entryHintKeys: expected {locked:{title,realm,lines,deadlinePrefix},variants:{<variant>:[...]}}` |
| `secondaryLines` | `locked` 只认这四个键；`deadlinePrefix` 非空 | `… entryHintKeys: locked must be {title,realm,lines,deadlinePrefix}` |
| `secondaryLines` | `locked.title／realm／lines` 须是非空的正文键串（**是否存在于 texts 暂不查**，见下文「留待裁定」） | `… entryHintKeys: locked.title must be a non-empty text key, got "<值>"` |
| `secondaryLines` | 每个说法是非空数组；每句是正文键串，或附句 `{key, when:[{path,operator,value}]}`（`when` 非空；条件只查形状：键白名单，`path`、`operator` 非空串）；附句的 `key` 非空 | `… variants.<说法> must be a non-empty array`；`… variants.<说法>[i] must be a non-empty text key`；`… variants.<说法>[i] must be a text key or {key,when:[{path,operator,value}]}`；`… variants.<说法>[i].key must be a non-empty text key` |
| 内置关 | `src/modules/scenarioMods/builtins/data` 按文件名排序后再读（原来依赖文件系统的枚举顺序）。catalog 不变 | （无报错） |

不查的：
- `variants` 的说法名。闭集只在 TS 里：`secondaryLineEntry.ts` 的 `VARIANT_OF`，未导出。`unlock: taiquan` 取 `taiquanEntryVariant`，结果是 `song` 或 `wangzhe`；其余线一律取 `default`。说法名写错仍会静默退回 `entryHint`。
- `when` 条件不过账本路径校验。`validator.ts` 里那套条件校验（`validateConditions`）没有导出，所以只查形状。

### 本次没加、留待裁定的三条

三条现有七条线的数据都满足，但实测会让既有测试的正例变红，所以没有落地。要么改测试夹具，要么换校验口径，须另行决定：
- `nationLines.regions` 的每个地区须至少被一个关用到（overrides `stageRegions` 的值，或某个包的 `stageMeta[].region`）。七条线的地区都在 overrides 里，秦国来自 `lyg.qin_xianyang`。但 `tests/nationLinesPack.test.mjs` 的合成包用 `test.甲`、`test.地区` 这类没有关在用的地区，有 6 个用例会红；`syntheticLineAcceptance` 用例 8 的「stageMeta region 改成 塞外 也收」正例也会红。前文本页「国家线注册」节的格式示例写的是「地区名须为 stageRegions 的值」，这一点编译器现在仍不强制。
- `secondaryLines[].entryHintKeys` 里的正文键须存在于 texts；期限句键＝`deadlinePrefix` ＋ `.` ＋ 期限 id（numbers `story.lineUnlock.<unlock>.requireDeadlinesCleared`）也须存在。太泉线的 7 个键都在，满足。但 `tests/contentPackCoreCharacterFormats.test.mjs` 的「搬迁演练：七张 TS 表…」把全部二级线（含太泉）放进一个没有 texts 的临时包里编译，会报 `secondary line taiquan: entryHintKeys: locked.title must name an existing text`。正文键写错，运行时仍只记一次 LCQ-PCK-005 并用兜底。
- `compassConditions[].unlessLineClosedByWorldEvent` 须有某个世界事件的 `closes` 指向这条线。秦的 `qinEntryReady → qin` 由大祭关掉，满足。但 `tests/nationLinesPack.test.mjs` 的 compassConditions 用例，其正例写的是 `unlessLineClosedByWorldEvent: 'test.l0'`，同一次编译里没有世界事件，会红。

### mapEntries 格式与语义

manifest `mapEntries` 是 JSON 文件路径数组，每个文件是对象或对象数组（秦包 `packs/qin/map-entries.json`）：

```json
[{"id": "qin", "stageId": "lyg.qin_xianyang", "eventId": "liuchao.event.qin_hook_fangshi_rumor", "locationId": "liuchao.location.xianyang",
  "readyPath": "compass.qinEntryReady", "previewTextId": "…", "returnLabelTextId": "…", "returnTextId": "…", "returnChronicleTextId": "…"}]
```

- `id`：入口 id，全部包里唯一。它也是 `系统.扩展.mapEntryMessages` 的键，以及 `系统.扩展.mapEntryResume.entryId` 的值。
- `stageId`：目标关，须是包内关（`catalog.stages`）。
- `eventId`：入口拍，即口信拍，须是目标关里的事件。
  - 投递：`readyPath` 成立后，入口拍作为非关键的探索事件（`critical:false, exploration:true`）注入**当前关**，并激活一次（`mapEntryMessages.<id>.delivered`）。`done.<入口拍>` 成立以后不再投递。
  - 从地图入关：`transitionToMapEntryStage` 会把入口拍直接记为已完成（写进 `completedEventIds`、从 `activeEventIds` 移除、`mapEntryMessages.<id>.done = true`），然后立即推进一轮，激活新关首批事件。不论玩家之前有没有处理口信，都这样记。
  - 入口拍的下一拍用 `done.<入口拍>` 或 `flags.event.<入口拍>.done` 作条件都能正常激活（实测）。
- `locationId`：地图上的规范地点 id，见上表。玩家在地图上选中这个地点（先过 `canonicalLocationId`），入口已开放就走「剧情入口转场」（不另计路程天数）切进目标关；入口没开放就不出这条行程。
- `readyPath`：`compass.anyLineClosed`，或 `compass.<某条 compassConditions 的 id>`。入口开放还要同时满足：不在目标关里、没有 game over、不在场面中、没有挂起的 `mapEntryResume`、编年史里没进过目标关（去过一次就不再开放）、不是试玩档。
- `previewTextId`（可选）：地图出行预览里这条行程的说明。
- `returnLabelTextId`（可选）：写了才在目标关走完后提供「返回出发关」入口，这是按钮文字。不写就不提供返回，入口关自带下一关的走正常启程链。
- `returnTextId`（可选）：返回时的叙事；缺省为空。
- `returnChronicleTextId`（可选）：返回时编年史条目的标题；缺省为「完成「<目标关名>」」。
- 三个 return 文案里的 `{stage}` 换成出发关名（`modName`，退回 `modId`）。

### 现状提醒：编译期校验依赖磁盘上的实体索引

编译期有几处查实体存在：`{{entity:…}}` 模板、`characterProfiles`／`ifBranches`、`persistentEntries` 的角色引用，以及任务线引用集合。它们经 `namedEntities.ts` 读 `mod-kit/entity-catalog/index.json`，而这份索引是用**上一版** catalog 生成的，`--check` 不检查它。所以：
- 包内新建的角色，第一次编译时就被引用，会报 unknown character，要先重建索引；
- 从包里删掉的实体，旧索引里还在，校验照样通过。

这一条牵涉 canon:build 流水线，本次没有改。

## 2026-11-16 图片挂位 assets（立绘、场景图、CG）

给将来的立绘、场景图、CG 留位置，并定好缺图时怎么退回文字。现在一张图都没有，没有包声明这一段，游戏行为不变。**素材根目录是 `src/assets/`**（用户 2026-11-16 定：立绘放 `src/assets/characters/`、场景图放 `src/assets/scenes/`、CG 放 `src/assets/cg/`，与现有的 `src/assets/endings/` 并列；代码里是 `assets.ts` 的 `ASSET_ROOT`／`ASSET_DIRS`）。**2026-11-21 起**：打包规则已加（用户同意，只管这三个目录），`src/assets/packImages.ts` 的 `packImageUrl(file)` 把 `file` 换成网址；新界面立绘区已接立绘。**2026-11-25 起**：新界面场景框已接场景图（按地点，见下面 `locationScenes`），CG 界面还没接。

- **格式**：manifest 加 `assets: ["assets.json", …]`（文件列表）。每个文件是对象，四个键都可省略：
  ```json
  {"note": "只给作者看",
   "portraits": [{"characterId": "liuchao.character.xiao_zi", "kind": "bust", "outfitId": "default", "expression": "neutral", "file": "characters/liuchao.character.xiao_zi/bust__default__neutral.webp"}],
   "scenes": [{"sceneType": "city", "variant": "night", "file": "scenes/city__night.webp"}],
   "cg": [{"eventId": "<事件 id>", "seq": 1, "file": "cg/<包 id>/<事件 id>__1.webp"}]}
  ```
  - 立绘 `portraits`：`characterId` 须是人物总表里的角色 id（整串比对，名字和别名不算）。`kind` 是 `bust`（半身）、`full`（全身）或 `avatar`（头像）。`outfitId` 省略即 `default`，头像不许写。`expression` 只有半身能写，取 `neutral`／`joy`／`anger`／`sorrow`／`surprise`／`shy`，省略即 `neutral`。同一个角色＋种类＋服装＋表情全部包里只能有一条。
  - 场景图 `scenes`：`sceneType` 必填；`variant` 省略表示这一类的默认图。同一个类型＋变体全部包里只能有一条。
  - CG `cg`：`eventId` 须是存在的事件；`seq` 是正整数。引用别的包里的事件要写 `dependsOn`（和其它段一样）。
    - **2026-12-09 起**（`docs/2026-12-08-战斗接口规格.md` 第五节）加三项可省的字段，并可改挂在战斗上：
      - `combatId`：和 `eventId` 二选一，须是有战斗文件的战斗（随机遇敌没有文件，挂不了，用通用场面图）。
      - `at`：什么时候出。挂在事件上取 `enter`（进这一拍，省略即此）或 `exit`（这一拍完成）；挂在战斗上**必须写**，取 `intro`（登场）、`special`（大招，现在没有触发的地方，只占名字）、`win`、`lose`。
      - `kind`：`image`（省略即此）或 `animation`。**登记 `animation` 现在会报错**：动画文件的格式没定，扩展名和打包规则都没放开。`poster`（动画放不了时顶上的静态图，须是另一个文件）只给动画用，现在写了也报错。
      - 判重复按「挂在哪＋时刻＋序号」：同一个事件在开头和结尾可以各挂一张第 1 张。
      - 取图：`resolveCg(eventId, assets, at?)`、`resolveCombatCg(combatId, at)`。界面都还没接。
  - 地点用哪类场景图 `locationScenes`（2026-11-25）：`{"locationId": "liuchao.location.wuyuan", "sceneTypes": ["loc_wuyuan", "street"]}`。`locationId` 须是地点总表里的主 id（别名不算；五原、南荒的区内节点也在总表里，可以单独登记）。`sceneTypes` 是按先后试的类型列表，不许空、不许重复，每个类型都必须有登记的默认图。同一个地点全部包里只能有一条。
  - `sceneType`、`variant`、`outfitId` 只许小写字母、数字、下划线、连字符。
  - `file` 是相对素材根目录的路径：不许以 `/` 开头，不许含 `..`、`\`、空段；扩展名只许 `.png`、`.webp`、`.jpg`、`.jpeg`（小写）。同一个文件全部包里只能声明一次。**编译时不检查文件是否存在。**
  - 每条都可写 `note`，编译时剥掉；别的键报错。
- **编译结果**：catalog 末尾多一段 `assets: {portraits, scenes, cg}`，省略的值补成显式值（半身补齐服装和表情，全身补齐服装，场景没写变体时 `variant` 为 `null`，CG 补齐 `at` 和 `kind`）。没有包声明时是空数组（`locationScenes` 也是）。编译代码在 `scripts/content-pack-assets.mjs`。
- **文件名约定**（建议，编译不强制；路径从 `src/assets/` 起算）：
  - 半身 `characters/<角色id>/bust__<服装>__<表情>.<扩展名>`
  - 全身 `characters/<角色id>/full__<服装>.<扩展名>`
  - 头像 `characters/<角色id>/avatar.<扩展名>`
  - 场景 `scenes/<类型>__<变体>.<扩展名>`（默认图 `scenes/<类型>.<扩展名>`）
  - CG `cg/<包id>/<事件id>__<序号>.<扩展名>`
- **缺图回落**（`src/modules/contentPacks/assets.ts`，纯函数）：
  - 半身 `resolvePortrait`：指定服装＋指定表情 → 指定服装＋`neutral` → `default`＋`neutral` → 头像 → 没有（界面只显示名牌和文字）。返回值的 `fallback` 写明落在哪一级。
  - 全身 `resolveFullBody`：指定服装 → `default` → 没有。
  - 头像 `resolveAvatar`：只找头像，不拿半身图顶替。
  - 场景 `resolveScene`：指定变体 → 这一类的默认图 → 没有。
  - 地点的场景图 `locationSceneCandidates`：传「区内节点 id、地点 id」，用第一个登记过的。白天按 `sceneTypes` 的先后取各类型的默认图；夜里（游戏钟点 20 点到 5 点）先取各类型的 `night` 图（有才算），再取默认图。没登记的地点返回空，场景框只写地点名。界面入口是 `src/composables/uiNewScene.ts`；这一手叙事自带插图时仍先放插图。
  - CG `resolveCg`：这个事件的全部 CG，按序号排好；没有就是空列表，照常走文字，不挡剧情。
  - 图片加载失败（比如文件不存在）时，`nextPortraitFallback`／`nextSceneFallback` 给出回落链上的下一张，没有就返回空。
- 测试：`tests/packAssets.test.mjs`。

## 2026-12-15 N5 · 地图入口章拍起点

`mapEntries` 仍用一条线一个包的 JSON 资产。旧的秦口信入口（`eventId`）不变；新入口可指向内置关，用 `start: { chapterId, eventId }` 代替口信 `eventId`。章须属于目标关，首拍须同时属于该章及目标关的 canon rail；两种入口不可混写。新增 `notAfterEventIds` 为已有事件 ID 数组：完成过其中任一拍就退出跳线入口，继续使用原地图路线，不写历史完成记录。

`readyPath` 支持旧 `compass.*`、玩家可见的布尔账本路径 `unlock.*`／`party.*`／`identity.*`／`item.*.held`，以及 `step.<lineId>.<stepId>.active`。后者与线卡共用知情、收束、解锁和下一步顺序，指该线可见且指定步正待进行，不要求该线当前获得焦点；不新增 `knows.*` 或别线 `done.*` 条件。宋配置引用现有跳晋入口步，太泉配置引用 `unlock.taiquan`，排除事件仅用于本次已批的历史路线限制。

章拍入口只初始化可达后缀：前章及起点前事件不投影到新 runtime（挂在前章的可选拍例外：`conditions` 里要求完成的拍都在起点之后的，改挂起始章保留；要求被跳过的拍的照旧略去），不填 done、章完成 flag 或场外结算；`runtime.mapEntryStart` 只选择对应 rail 的章与后缀，省略时完全沿用旧 rail。已有 _07 四组合变体原样保留。离开源关记一条「暂离」编年史（`chronicle.mapEntry.<entryId>`），不占用源关正常完成的条目。

章拍入口只在就绪时接管该地点；未就绪（未解锁、已越过、已用过、另一入口进行中）一律照走该地点原有的地图路线，不拦也不提示。秦口信入口沿用旧规则：未就绪时也占住咸阳。章拍入口的地点只在入口就绪时加入地图标记（本就是跨国代表点的照常显示），就绪的章拍入口可作为跨国落点；坐标取地点总表，不另计路程天数（同秦）。

成功进入后，`系统.扩展.mapEntryVisits[entryId]` 防重复，`mapEntryResume` 保存源 runtime 与位置；它未清掉前不能再进别的地图入口（含秦）。有 `returnLabelTextId` 时，章拍入口可在目标关或继续启程后的任一关尾返回源续点，按钮与「继续启程」并列，不提供中途返回。队伍、身份和背包沿用现有跨关／返回继承。新字段均可选，10-30 以后存档无需格式迁移；秦旧档的口信修复跳过章拍入口，避免自动完成真实首拍。

验证：`tests/lineEntryDispatch.test.mjs`（入口、拒绝、无伪造历史、生产首拍行动、续关/返回、读档、四组合与继承）、`tests/lineEntryContract.test.mjs`（合同正反例）；秦与地图既有回归继续运行。未做浏览器/真人/真实模型验证。

## 2026-12-29 人物阶段与关系筹码（PR-E）

人物包的 `characterPhases` 指向 `character-phases.json`。首版只发布 `{"version":1,"phases":[],"windows":[]}`。测试用的[汉宫配置](../../../tests/fixtures/character-phases.han.json)不代表人物定案。

- `phases[]` 以 `id` 标识阶段，`actorId` 引用人物总表。所有 `when` 都成立才命中。可读 `done.*`、`line.*.outcome`、`identity.*`、`item.*`、`party.*`，禁止读好感。编译器给完成条件补所属关。旧档在登记前已离开的关、当前关烘焙缺拍，缺少完成证据时不给限制或筹码。
- `floorTier` 取档位下界，`ceilingTier` 取档位上界。精确上限用全局范围内的整数 `ceiling`，与 `ceilingTier` 互斥。多条取交集，只限制后续增减。上限必须写 `onAlreadyAbove`，选 `keep` 保留原值，选 `paired_consequence` 还要给出含同一人物负向好感后果的 `consequenceEventId`。内置事件涉及设上限的人物时须停发共历或显式声明好感清单。只有拍后果和人物线的作者好感奖励可加 `bypassWindow: true`，主持临时增量仍受限制。
- `leverage` 是标签列表，`hintTextId` 指向包内正文。窗口 `windows[]` 含 `id`、`actorId`、`closedTextId` 和 `closedWhen`。任一完成事实、线收束、死亡或权威缺席即可关闭，文案只说明事情已过去。路径回执或人物线 `setReceipt` 可用 `windowId` 关联。已完成消费事件的算已兑现，其他回执在关窗后过期，原始记录留存。
- 关系筹码动作的 `visibleWhen` 只读数字 `favor.<id>`、身份、持有物、在队和路径回执。内置源数据门槛写数值引用，如 `"value": "affinity.tiers.trusted.0"`。PR-H 首次加入真实门槛时须同步扩展 `sync-builtin-mods.mjs`，生成数字并测试与配置一致。当前动作校验只接受解析后的数值，不能用档名做大小比较。
- 关系筹码只能提供准备、路径回执、记忆、玩家情报或物品转移。必经拍去掉这些动作和依赖它们的准备后，必须还能从空准备走到完成。跨拍承诺用回执，同组互斥选项放在同一事件。

## 2026-12-30 拍后果 publicResult

`manifest.publicResults` 是可选的 JSON 文件列表。每份文件存登记行数组，每行只有 `eventId` 和 `key`。事件须属于该国家线。短名、所属包、状态文案和命名空间在 `src/modules/contentPacks/publicResultNamespaces.json` 统一授权。唐包只可用 `pledge`、`rebuff`、`petition`。PR 1 只保留权限，不登记实际事件，空表不改变 catalog。

在该事件的 `consequences` 中，给每个能结拍的动作和结果组合各写一项。各项共用本事件登记的短名。下面仅示意字段。

```json
{"kind":"publicResult","key":"pledge","actionId":"submit","outcome":"success","value":true,"textKey":"example.filed"}
```

- `outcome` 按引擎的 `success`、`partial`、`failure` 填写。主动辞让是独立的动作，可以执行成功并写 `false`。准备动作和不结拍的尝试不登记。不得附加 `when` 或任意写入路径。
- `value` 必须是布尔值。`textKey` 指向包内正文表的非空原因。编译器核对事件、动作、出口覆盖、文案和授权，生成 `catalog.publicResults`。同一短名不能授权给多个事件。
- 玩家记录调用 `publicResultViews(runtime, 'tang')` 取已结拍的动作、结果、已办／未办和原因。未发生时不显示。条件只读 `flags.branch.tangPublic.<短名>`，实际存储为扁平布尔键，不能从自由输入、任务线或普通效果写入。
- 判档和开祭前按事件与业务键核账。缺键只从跨关回执或同事件已结拍的最后一次动作恢复。缺少证据或回执矛盾时报 `PublicResultError`，不推断玩家拒绝。发布后不要改用已有短名表达另一件事。

### 2026-12-30 PR 2：唐包登记三拍、进行中旧档补拍

- 唐包 `public-results.json` 已登记三项：`pledge`＝`lyg.event.tang_taiyi_shangqing_visit`、`rebuff`＝`lyg.event.tang_fanmi_daciensi_confront`、`petition`＝`lyg.event.tang_daming_state_religion`。三拍事件正文在 `outcome-beats.json`（overlay，挂 `lyg.chapter.shituolin_endgame_old_grudge`），主轨位置在 `rail-extra-beats.json`（`beforeEventId` 指向 `_15_beat`）。属性门槛写 `{"$num":"story.tangOutcome.<键>"}`，数值在 `mod-kit/numbers-progress.json`。剧情说明见 [唐线结局三拍](../../narrative/2026-12-30-唐线结局三拍.md)。
- `local_condition` 合同的恒真出口（主动放弃、凭准备收束）写 `flags.event.<拍>.done neq true`，`unmetOutcome` 写不在 `settleOn` 里的 `partial`，这样该动作只有 success 一个结拍出口，只需登记一条后果。
- 已登记公开结果的事件最多允许 9 个动作，普通事件仍为 8 个（`story.completionActionLimits`）。大明宫一拍需要 9 个动作（两条快路、两条准备及其收束、两旗俱全、无凭据、放弃）。
- 包内 overlay 给已发布的关加主轨拍或改绑定行时，旧档由读档修复 `syncPackRailBeats`（`loadRepairs.ts`，排在公开结果核账之前）接上：存档里该拍未结算而合同或后果与现值不同，换成现值；存档里没有该拍而其后还有未结算的主轨拍，补事件、地点、角色并挂章，活跃拍退回到最靠前的未结算拍；其后的主轨拍都已结算则不补。当前关与地图返回快照（`系统.扩展.mapEntryResume.runtime`）同样处理。新关要用这条修复，把关加进 `PACK_RAIL_BEAT_STAGES`。
- 读档时 `PublicResultError` 由 `characterStore` 读档入口接住：提示「存档未加载」并中止，不写不删存档；其他错误原样抛出。`publicResultViews` 仍无界面调用方。


## 2026-12-30 PR-H · 吕雉与汉宫宫变窗口

本节更新 PR-E 的空表约定。01、04、07、09 从单动作变为多动作，使用包内 `scopedPlayerLine` 明示原推进句，窗口动作不拓展试玩范围。生产表在 `packs/characters/character-phases.json`，说明正文在 `packs/han/texts.json`。阶段可用 `stageId` 限定关卡，用 `descriptionTextId` 引用人物说明。两段只描述宫变局势，不加阻力，不写名分。只有读取 `done.*` 的阶段需要在存档登记首次位置。

按 2026-12-30 10:07 定案，另有两条独立配置。

- `lv_zhi.attitude` 的 `attitudeTiers` 每人只配一表，`when` 为空且不限关。第一项从全局下界起，逐项按整数 `min` 或 `minTier` 所指档位下界递增。裁判、叙事姿态标题与关系详情按当前好感实时取已达的最高档。负值为提防，0 起初识（冷淡），20 起友善，50 起私谊。检定修正仍用全局五档。裁判给出增减档，主库按原配置换算、递减，再按 `affinity.limits.perTurn` 限至单次 ±15。
- `lv_zhi.han_unsettled` 用 `line.han.outcome` 的 `exists` 配 `negate: true` 表示尚未结算（只允许人物阶段对国家线结果存在性取反）。上限为 80，超额作废，关窗不解限。结果一旦写入，成功、失败均恢复通常上限。沿用 `keep`，旧档已有超额不倒扣，不允许继续增加。

`windowOpen.han_coup` 供阶段与动作读取，同一窗口也供路径回执、裁判筹码和叙事读取。汉宫 10 完成、定陶 s01_01 完成、刘建死亡、汉线已有结局、吕雉死亡或权威缺席，任一成立就关闭。完成含场外结算。关窗后不再领用，过期回执保留原件，已兑现的情报、物品和好感保留。关闭提示只说往事。吕雉死亡或缺席时不据此宣称她仍在掌权。

| 拍 | 可选接触与兑现 |
| --- | --- |
| 01 吕雉在场 | 按 2026-12-30 13:28 定案，探听异动、稳住北宫和长秋密约都在友善及以上开放，互不要求事先取得情报。撬动再谈和夜谈交易只留情报与剧情事实。三项同拍、同一互斥组，选定后不能改选。夜谈用现有场面字段 `dayPart` 表达，不增时钟门槛。 |
| 04 | 核对预警可取得伏兵情报。选择提前布防后在此留下护卫，产生独立回执 `guard_ready`。 |
| 07 吕雉在场 | 选择内廷接应后在此领取内廷腰牌和 `pass_issued`。 |
| 09 | 可凭北宫信号放行、趁按兵探侧门、持牌验牌或召回护卫。验牌需要有效回执和实物。护卫只认 04 的兑现结果。各路分别写入玩家情报。 |

可选兑换回执增加 `redeemedFactId`，由对应动作写入玩家情报。已写入算兑现，错过指定拍或关窗仍未兑现算过期。没有该字段的原回执保留原语义。领取和消费动作都须引用同一窗口，普通推进始终可选。自由输入仍由裁判判定，按钮不解析玩家措辞。

- A　不因好感或私约退位、交兵权、公开结盟只说明窗口内的索取边界。定陶 s01_04 退位结果和裁定簿不变。
- B　宫变后以阶段说明投影政治对手，展示在裁判、叙事及关系详情。是否结盟另看后续事件与私谊。保留既有关系、预填、隔离关和 `needsGoodwill`，不引入起始情分预设。
- C　04、09 普通路径不加伤害、检定或代价，不引入免骰、自动成功或保底。是否加代价待用户决定。
- D　只接政治交易。私谊只表示态度，不确立名分。不接入 `bond_private`、自动暗盟或额外好感，低好感赠物疗伤维持原状。
- E　人物线前两段缺稿延期。国家线独立走完，按 #310 在继统末拍综合判定。
- F　06 接应云丹琉、10 见证秦桧斩杀刘建只校正显示。01、04、06、07、09、10 在青玉包 `contract-revisions.json` 登记原合同和目标哈希，01 的 `priorFrom` 兼容单个哈希或数组，保留 #325 两版旧门槛合同，07 另以 `absenceMount` 登记挂载缺席动作后的哈希对。读档和地图返回快照命中才补在场与物品定义，保留进度，不追发。

汉宫五处好感条件均写 `phase.lv_zhi.friendly`。同步脚本按条件中的角色 ID 从 `characters/character-phases.json` 取专属态度下限，支持直接配置 `min` 或以 `minTier` 引用全局下限。腰牌由实体总表和关卡访问表投影。有源树时在独立检出运行 `node scripts/sync-builtin-mods.mjs`，逐字比对汉宫内置关并执行 `node --test tests/canonAuthorityOverlay.test.mjs`。无源树时用同一测试从汉宫旧档还原六拍再套补丁，另对基线内置关执行 `applyTrackedCanonAuthorityOverlay` 和 `resolveAffinityTierRefs` 后逐字比对。此验证不覆盖原始源树重建。

`tests/hanCoup.test.mjs` 从正式汉线检查点离线走主轨，另读汉宫中途与汉线末档。单夜短行动对照只得 18，跨日最高正档模拟第 5 次达 28，第 17 次由 72 到 80。此对照未验证真人单夜能否达到 20。
