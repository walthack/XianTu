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

当前版本应打印「外置素材校验通过：57」。构建逐项读取文件并对比摘要，缺图或摘要不符时先检查素材包版本和路径，不要重新生成锁来绕过校验。冒烟使用临时端口、独立存档和模拟模型。安装 Chrome 后还会运行页面检查。

### 2026-12-29 新增：暮色内院背景

清单新增 `art/scenes/courtyard__dusk.png`（2560×1440，v7:sudaji 第 0 幕「内院追杀」的背景）。旧素材包和 demo 目录里没有这张图，准备素材时先把它放进素材源的 `art/scenes/`，再按上面的命令同步：

```bash
cp "$HOME/agy-jobs/sudaji-chase-20261229/art/courtyard__dusk.png" "$ASSET_SOURCE/art/scenes/"
```

若沿用已有的素材根，把图直接拷进 `$SLICE_ASSET_ROOT/art/scenes/`，并用仓内的 `scripts/slice/assets.lock.json` 覆盖 `$SLICE_ASSET_ROOT/assets.lock.json`；部署锁还是旧的会因「部署区素材清单与构建不一致」拒绝启动。

场景图的文件名约定是 `<类型>__<时段变体>.png`（`__dusk`、`__night`）。背景的变体对不上当幕时钟的时段时，界面按 `mod-kit/slice8095/presentation.json` 的 `timeOfDay` 回落到调色，不会报错；追击、交战等危机态的规则在同一文件的 `threat`，数值在 `tuning.json` 的 `presentation`。

## 启动时的锁

启动 `node scripts/slice/server.mjs` 时沿用构建时的 `SLICE_ASSET_ROOT` 绝对路径。服务还需单独配置私有角色提示目录 `SLICE_PERSONA_ROOT`、存档目录 `V7_SAVE_DIR` 和日志目录 `V7_LOG_DIR`。这些目录都应放在公开目录之外。

- 部署锁默认放在 `$SLICE_ASSET_ROOT/assets.lock.json`，与 `art/`、`ui-skin/` 同级。缺省路径找不到锁时，服务会告警并使用构建内置锁。
- 可用 `SLICE_ASSET_LOCK` 显式指定另一份部署锁。显式锁无法读取、部署锁与构建清单不一致、配置的素材目录无效或带图启动时缺少构建内置锁，都会阻止启动。部署锁多列的文件不会对外提供。
