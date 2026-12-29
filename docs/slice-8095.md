# 8095 切片部署前的素材准备

切片页面由仓内 `src/slice/` 构建。图片单独部署，Git 只记录[核准清单与 SHA-256](../scripts/slice/assets.lock.json)。**未设置 `SLICE_ASSET_ROOT` 时，服务会告警并继续运行。世界底图仍在，立绘、头像、表情、场景图、事件图、结局图和界面皮肤均不可用。**

## 取得并校验素材

向美术或部署负责人取得本版清单对应的素材包，解压后以直接包含 `art/` 和 `ui-skin/` 的目录为源。Mac 也可只读使用现有 demo 的同层目录。用新目录准备每一版，保留相对路径，勿复制整份 demo、存档或私有提示。

在已执行 `npm ci` 的候选工作树根目录中运行以下命令。其他机器将 `ASSET_SOURCE` 改为解压目录。

```bash
set -eo pipefail
export ASSET_SOURCE="$HOME/Documents/liuchao-map-slice-demo-20261222"
assets="$HOME/Library/Application Support/XianTu8095/assets"
mkdir -p "$assets"
SLICE_ASSET_ROOT=$(mktemp -d "$assets/release.XXXXXXXX")
export SLICE_ASSET_ROOT
node -e 'for (const file of Object.keys(require("./scripts/slice/assets.lock.json").files)) console.log(file)' |
  rsync -a --files-from=- "$ASSET_SOURCE/" "$SLICE_ASSET_ROOT/"
cp scripts/slice/assets.lock.json "$SLICE_ASSET_ROOT/"
npm run build:slice
node scripts/slice/smoke.mjs
```

当前版本应打印「外置素材校验通过：59」。构建逐项读取文件并对比摘要，缺图或摘要不符时先检查素材包版本和路径，不要重新生成锁来绕过校验。冒烟使用临时端口、独立存档和模拟模型。安装 Chrome 后还会运行页面检查。

### 2026-12-29 新增：暮色内院背景

清单新增 `art/scenes/courtyard__dusk.png`（2560×1440，v7:sudaji 第 0 幕「内院追杀」的背景）。旧素材包和 demo 目录里没有这张图，准备素材时先把它放进素材源的 `art/scenes/`，再按上面的命令同步：

```bash
cp "$HOME/agy-jobs/sudaji-chase-20261229/art/courtyard__dusk.png" "$ASSET_SOURCE/art/scenes/"
```

若沿用已有的素材根，把图直接拷进 `$SLICE_ASSET_ROOT/art/scenes/`，并用仓内的 `scripts/slice/assets.lock.json` 覆盖 `$SLICE_ASSET_ROOT/assets.lock.json`；部署锁还是旧的会因「部署区素材清单与构建不一致」拒绝启动。

场景图的文件名约定是 `<类型>__<时段变体>.png`（`__dusk`、`__night`）。背景的变体对不上当幕时钟的时段时，界面按 `mod-kit/slice8095/presentation.json` 的 `timeOfDay` 回落到调色，不会报错；追击、交战等危机态的规则在同一文件的 `threat`，数值在 `tuning.json` 的 `presentation`。

### 2026-12-29 新增苏妲己追杀立绘 v2

旧素材包还需补齐 `art/lead/su_daji_chase_v2.webp`（987×1400，透明无损 WebP）。可在同步前将核准的 WebP 放入素材源，保留原来的 `su_daji.webp`：

```bash
cp "$HOME/agy-jobs/sudaji-chase-20261229/integrate-v2/asset-root/art/lead/su_daji_chase_v2.webp" "$ASSET_SOURCE/art/lead/"
```

### 2026-12-30 新增苏妲己交战立绘

交战 v2 采用稳定文件名 `art/lead/su_daji_fight.webp`（987×1400，透明无损 WebP）。若从已有的 58 项版本升级，按上文新建空的 `SLICE_ASSET_ROOT` 后，在候选工作树根执行以下命令，保留旧版素材与锁供回退。其他机器将 `fight` 指向收到的核准 WebP。

```bash
old="$HOME/Library/Application Support/XianTu8095/assets/release.uvbtr4v7"
fight="$HOME/Documents/Codex/2026-06-21/xiantu/work/sudaji-fight-20261230/assets/su_daji_fight.webp"
node -e 'for (const f of Object.keys(require("./scripts/slice/assets.lock.json").files)) if (f !== "art/lead/su_daji_fight.webp") console.log(f)' |
  rsync -a --files-from=- "$old/" "$SLICE_ASSET_ROOT/"
cp "$fight" "$SLICE_ASSET_ROOT/art/lead/su_daji_fight.webp"
cp scripts/slice/assets.lock.json "$SLICE_ASSET_ROOT/"
npm run build:slice
npm run smoke:slice
```

`v7:sudaji` 第 0 幕程宅内院、第 1 幕莫愁湖畔和 `v7:mill` 第 0 幕长街夜战均在 `scope.json` 的 `assetRefs` 登记两张动作图。交战（`fight`）用 `su_daji_fight`，追击（`chase`）和暂被牵制（`held`）仍用 `su_daji_chase_v2`。`v7:sudaji` 三态的 `lead` 数组末项均为空，隔帘对话保持原图。暂时甩开（`lull`）、脱险（`clear`）、无战场、收幕和结局也用原图。头像和表情仍按原角色键读取。

当前交战图两侧衣缘在原画中已截断。补边图获批后，保持同名，更新锁中该文件的 SHA-256。若构图变化，按下文调整 `inspect.json` 中该键的热区与专文，并在 [交战图测试配置](../tests/fixtures/slice-sudaji-fight.json) 按新图独立取样（手部前两点依次为胸前、腰侧），完整轮廓无需渐隐时将 `masked` 改为 `false`。重新校验并实点两手与颈肩。

内院用 `courtyard__dusk`。莫愁湖畔暂借 `loc_jiankang` 水岸图和 `night` 调色，船只热区绑定该幕战场的「系在栈桥的小舟」，换专图时需一起校正位置。长街夜战沿用 `street__night` 和「截杀中」。

### 立绘边缘与查看（2026-12-29）

切片保留一张铺满场景的背景。长立绘等比靠底，窄高窗口在 820px 及以下改用右侧留位，状态牌在左侧折行。[立绘检测](../src/slice/portrait.js)按实际图片地址缓存透明度，沿可见轮廓的左、右、上界寻找连续直边，局部渐隐。透明留白内的直边采用更长的判定阈值。平直下摆贴框，完整轮廓不加遮罩。站立表情层也走同一检测，方形头像和事件图维持原构图。

危机红光和悬停高亮由外层按处理后的轮廓投影。查看按原图透明度、渐隐权重和过渡透明度判定，透明处点到下层。若浏览器禁止读取像素，会保留原图并沿用人物范围兜底。换图时用[回归测试](../tests/slicePortrait.test.mjs)和带图冒烟核对 820／821 边界、两侧点穿与同幕换图，再目检袖口、手指、翼尖及下摆。渐隐无法补回原稿画布外的内容。

### 按危机态换全身立绘、背景与状态牌文字

配置位在 `mod-kit/slice8095/presentation.json` 的 `art[场].threat[态]`，态名见同文件 `threat.states`。每一项可填 `lead`（全身立绘键，对应 `art/lead/<键>.webp`）、`bg`（背景键，对应 `art/scenes/<键>.png`）、`label`／`status`（状态牌文字）。每个字段都可以是单值或从第 0 幕开始的数组。`dynamicFor` 只下发当幕值，超过数组长度沿用末项，空字符串回落到原图或原文字。例如只在第 0 幕换图用 `"lead": ["新图键", ""]`，只写一项会延续到后幕。

其他角色接入步骤

1. 把透明 WebP 放进素材源的 `art/lead/`，在仓内 `scripts/slice/assets.lock.json` 的 `files` 中按字母序登记相对路径及 `shasum -a 256` 的结果。按上文同步新素材根和部署锁。
2. 在 `presentation.json` 配置各态的 `lead`，并在 `scope.json` 每个用到该图的幕次的 `assetRefs` 中追加 `"lead:<新图键>"`。
3. 若姿势变了，在 `inspect.json` 的 `chars.<角色编号>.<部位>.rectsByLead.<立绘键>` 填矩形数组，部位可选 `head`、`hands`、`neck`。每个矩形按该图宽高归一化为 `[左, 上, 右, 下]`，例如 `chars.su_daji.hands.rectsByLead.su_daji_chase_v2`。桌面查看优先用实际显示的 `lead` 对应范围，未配时依次沿用 `threat.<态>.rects`、部位默认 `rects`。动作姿势需要独立文案时，在提供当前正文的部位、`tiers.<档>` 或 `threat.<态>` 下配 `textByLead.<立绘键>`。与 `text` 一样，可写分层数组，或按神情只列要换的数组。以实际命中图为准，未配的图或神情沿用原文。危机态有自己的正文时，不套用其他档的专文。专文另计已看层数，切回原图时接着原来的层数读。核对同一角色在其他幕和其他场的命中，尤其是同态显示不同图时。
4. 更新上文素材数量，运行 `npm run build:slice` 和 `node scripts/slice/smoke.mjs`。实点头面、双手、颈肩、衣着与附近场景热区，确认换图和还原后都能命中。
5. `tests/sliceThreat.test.mjs` 按配置核对各幕各态的图键、素材锁和立绘引用，并用原画上的具体位置检查苏妲己 v2。`scripts/slice/smoke-ui.mjs` 在桌面页面检查三态换图和脱险还原，并在同一交战态分别点击原图、动作图的手部。新增其他角色无需改选图代码。

阻住追击的状态（`threat.byStatus`：迟疑、目盲、受制）优先于战术显示为「暂被牵制」；热区可以用 `thing`＋`states` 按战场物件、出口的状态（已用、已毁、封死）换文案；`thing` 写区域名时，状态是 `threat.foeHere`（「对方在此」），用来按对方眼下所在的区域换文案。对方已退走（战术映射到 `threat.done` 那一态）之后，裁判那边仍记着最后的位置，展示层统一不再把对方算在任何一处：在场名单、查看环境时的 `{field}` 汇总、`foeHere` 都读 `src/slice/threat.js` 的 `fieldFor`／`fieldText`，界面不自己拼名单；本幕收束但对方没走的（例如封门脱出），对方仍在原处。危机态可以用 `threat.states[态].tier` 固定查看颈肩时的态度档位（追击、交战、被牵制为 `cold`）。部位正文按神情分（`{ 神情: [层] }`）时，危机态的 `text` 按神情合并：那一态只写要换的神情，没写的沿用原有那一套；写成数组则整套替换。裁判省略神情时结算也可能给出笑脸，所以凡是保留按神情分的态，都要给 `happy` 配一套当下的文案（`bliss` 没有单独的图，读 `happy`），不预设玩家刚说过话。危机查看文案只写当前状态看得出的东西：不断言此前有没有受击、对方有没有受伤、是谁先离开、物件是怎样用掉或毁掉的；被牵制那一态可能是目盲，不写对方看着你；也不由对方所在的区域推断双方距离和对方的视野，不写可挪动物件的固定位置和随数值变的护体、死气余量。`SLICE_INSPECT_MATRIX=<文件> node --test tests/sliceThreat.test.mjs` 会把三个危机幕各状态下玩家最终读到的全部查看文字写出来，改文案后通读这一份。危机效果的数值都在 `tuning.json` 的 `default.presentation.threat`。

## 启动时的锁

启动 `node scripts/slice/server.mjs` 时沿用构建时的 `SLICE_ASSET_ROOT` 绝对路径。服务还需单独配置私有角色提示目录 `SLICE_PERSONA_ROOT`、存档目录 `V7_SAVE_DIR` 和日志目录 `V7_LOG_DIR`。这些目录都应放在公开目录之外。

- 部署锁默认放在 `$SLICE_ASSET_ROOT/assets.lock.json`，与 `art/`、`ui-skin/` 同级。缺省路径找不到锁时，服务会告警并使用构建内置锁。
- 可用 `SLICE_ASSET_LOCK` 显式指定另一份部署锁。显式锁无法读取、部署锁与构建清单不一致、配置的素材目录无效或带图启动时缺少构建内置锁，都会阻止启动。部署锁多列的文件不会对外提供。

## 自由行动裁判（2026-12-30）

裁判读取角色卡、剧情约束和当前局面，决定判定路线、难度、各档结果、反应与代价。协议 8 逐项记录执行结果，各档给出完整效果列表。私传按实际送达名单记账，内部回执保留编号并隔离正文。建案时校验全部效果参数，重复交付或成交按引用冲突重试。有条件言行时，裁判用 `f_act` 指明效果随哪条言行触发，独立效果填空串。玩家撤回出示、交付或坦白后，裁判依据实际选择重新判定，玩家确认新卡才结算。仅当裁判选择检定时才掷骰，卡面与落账使用同一份判词。旧卡需要重新预检。见[逐项审计](slice-judge-model-only-audit-20261230.md)。

## 桌面和触屏互动输入

点「互动」后仍用一个单行框。新稿和成功提交后的空框默认选中「动作」。点框旁的「对话」「动作」即可切换。触屏上两键的点击区至少为 44×44 CSS 像素。桌面也可在框内按 F2 切换。比如先写 `退一步`，按 F2 写 `别追！`，再按 F2 写 `转身`，再按 F2 写 `快走！`，得到 `退一步「别追！」转身「快走！」`。切换不会发送，按回车或点「落笔」才提交原文。

- 切入对话时，选中的字会被包进 `「」`，没有选区时光标落在空引号中间。已有完整引文会复用。跨界选区会提示调整，原文保留。
- 切回动作时，光标移到整段引文之后。只有控件刚插入且仍为空的那对引号会撤掉。手打 `「」`、`『』`、`“”` 同效。高亮跟随光标或选区活动端，书名号不参与切换。
- 唯一未闭合的引文可在光标处切回动作补闭。错配只提示位置，仍可提交并在读法卡选择。当前草稿的读法卡上点「补齐引号」会先撤回旧卡，在句尾补闭，检查后再落笔。修改后的原文须重新判读。
- 中文组字期间点按钮只记最后一次选择，落字后执行。选词回车、按住 F2 连发均不会发送。粘贴保留原文，沿用单行框换行折空格的规则。输入上限沿用服务端下发的 `tuning.json` 中的 `inputMax`，超长不截断。
- 可用 ⌘Z 或 Ctrl+Z 撤销编辑。Chrome 的 `setRangeText` 无法单步撤销配对，控件用独立的浏览器编辑命令，保留切换前后快照以恢复选区及处理命令不可用的情况。
- 当前页面内撤回、判定失败或断线回读未落账时恢复原文和选区。回读已有待确认卡则继续确认，已落账不重发。选区只留在当前页面内存中。

在本工作树运行 `npm run build:slice`、`node scripts/slice/smoke.mjs`。冒烟脚本调用 `smoke-ui.mjs` 的 `checkShell`，用临时端口、模拟裁判与 Chrome 验证。单独回退三乙后，仍可手打引号，三甲投影、引文保护和必要确认继续由服务端执行。
