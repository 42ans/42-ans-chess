# 第三方组件、引擎、美术、字体与许可清单

本仓库的名称是 `42-ans-chess`。除非文件自身另有说明，本仓库作者自写或修改的源代码以 **AGPL-3.0-or-later** 提供，全文见根目录 [LICENSE](LICENSE)。第三方组件继续适用其原许可；本清单用于保留归属和许可信息，不构成法律意见。

## 1. 前端依赖与随仓库分发的浏览器引擎

| 组件 | 版本 | 位置与用途 | 上游许可 | 来源与声明 |
| --- | --- | --- | --- | --- |
| Chessground | 10.5.0 | npm 依赖 `@lichess-org/chessground`；交互内核与基础样式打包进 `dist/assets/`，`endgameGlyphs` 生成终局徽标 | **GPL-3.0-or-later** | [lichess-org/chessground](https://github.com/lichess-org/chessground) · `licenses/Chessground-GPL-3.0-or-later.txt` |
| Stockfish.js Lite 单线程 WASM | npm `stockfish@19.0.2` 提供的内置文件 | `public/engine/stockfish-19-lite-single.js`、`public/engine/stockfish-19-lite-single.wasm`；由 `src/stockfish.ts` 的 Web Worker 加载，承担 Lv1–Lv8 | **GPL-3.0**（Stockfish 引擎代码） | [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js) · [official-stockfish/Stockfish](https://github.com/official-stockfish/Stockfish) · `licenses/Stockfish-GPL-3.0.txt` |
| chess.js | 1.4.0 | npm 依赖；棋盘规则、SAN、升变与终局判断，打包进 `dist/assets/` | **BSD-2-Clause** | [jhlywa/chess.js](https://github.com/jhlywa/chess.js) · `licenses/chess.js-BSD-2-Clause.txt` |

两份浏览器引擎文件按上游包原样复制、未修改，其 SHA-256 为：

- `stockfish-19-lite-single.js`：`2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c`
- `stockfish-19-lite-single.wasm`：`ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de`

Lite 引擎使用内置 NNUE 小网络，不依赖 `SharedArrayBuffer` 或跨源隔离。其对应源码、许可与构建方式由上述上游项目提供；如果再分发修改后的引擎或其二进制，应按 GPLv3 履行相应源码提供义务。

开发与构建工具不属于运行时产物：Vite 8.4.4（MIT）、TypeScript 7.1.2（Apache-2.0）。npm 的完整依赖锁定见 `package-lock.json`。

## 2. 可选的原生 Lc0 后端

本仓库**不包含** Lc0 可执行文件、NVIDIA CUDA 动态库或神经网络权重。`server/engine-runtime.mjs`、`server/uci-engine.mjs` 与 `server/index.mjs` 提供可选的本地 Lv999 控制层；使用者可以按 `vendor/` 约定自行放入从上游取得的文件。该目录和 `*.pb.gz` 已被 `.gitignore` 排除。

- **Lc0 v0.32.1**：上游代码与同一官方 Windows CUDA12 发行包按 **GPL-3.0-or-later** 提供，并带有 GPLv3 第 7 节的 NVIDIA CUDA 链接附加许可。见 [Lc0 v0.32.1](https://github.com/LeelaChessZero/lc0/blob/v0.32.1/README.md#license) 和 [发行页](https://github.com/LeelaChessZero/lc0/releases/tag/v0.32.1)。若自行再分发该包，应随附其 `COPYING` 与对应源码。
- **NVIDIA CUDA/cuBLAS 动态库**：属于 NVIDIA 的运行库，仍按 Lc0 发行包内 `CUDA.txt` 和 `README.txt` 的条款处理；只能按上游要求随整包一起再分发，不得单独拆出，也不能被重新标为 AGPL。
- **BT4-it332 权重**：名称与配置见 `server/engine-runtime.mjs`，上游索引见 [Best Networks](https://lczero.org/play/networks/bestnets/)。Lc0 引擎的 GPL 并不自动证明单独发布的权重文件采用同一许可；在把任何权重纳入发行包前，应取得并保存权利人明确的授权证据。本仓库没有分发该权重。

缺少这些可选文件或没有合格的 NVIDIA CUDA 设备时，Lv999 保持不可用，页面不会回退到其他引擎；Lv1–Lv8 的浏览器引擎不受影响。

## 3. lila 美术、字体与样式参考

以下上游内容来自 [lichess-org/lila](https://github.com/lichess-org/lila)，逐项许可见 [COPYING.md](https://github.com/lichess-org/lila/blob/master/COPYING.md) 及随附的 `licenses/LILA-COPYING.md`。

| 仓库内路径 | 上游路径 | 作者 / 版权 | 许可 |
| --- | --- | --- | --- |
| `public/assets/boards/brown.png` | `public/images/board/brown.png` | the lila authors and [pirouetti](https://lichess.org/@/pirouetti) | **AGPLv3+** |
| `public/assets/pieces/cburnett/*.svg` | `public/piece/cburnett/…` | [Colin M.L. Burnett](https://en.wikipedia.org/wiki/User:Cburnett) | **GPLv2+** |
| `public/fonts/noto-sans-latin.woff2` | `public/font/noto-sans-latin.woff2` | Google / Noto Sans 作者 | **Apache-2.0** |
| `public/fonts/roboto-latin.woff2` | `public/font/roboto-latin.woff2` | Christian Robertson / Google | **Apache-2.0** |

棋盘贴图版权归 lila 作者与 pirouetti；Cburnett 棋子版权归 Colin M.L. Burnett；字体版权归各自作者。它们不是 `42-ans-chess` 的原创资产。`licenses/Apache-2.0.txt` 是 Apache License 2.0 全文，`licenses/GPL-2.0.txt` 是 Cburnett 棋子 GPLv2+ 的全文，`licenses/LILA-COPYING.md` 是 lila 的逐项许可说明。

终局徽标不是另行绘制的图标：`src/main.ts` 调用 Chessground 随包的 `endgameGlyphs`，相关形状、颜色和缩放沿用上游实现，按 GPL-3.0-or-later 保留归属。

`src/board.css` 的棋盘主题、坐标、合法落点、选中与将军样式取自或改写自 lila 的 `ui/lib/css/theme/board/_chessground.scss`、`_boards.scss`、`_board-2d.scss`、`_coords-in.scss`、`_coords-colors.scss`（AGPLv3+）。`src/styles.css` 、`index.html`、`src/main.ts`、`src/fog-surface.ts`、`src/board-geometry.ts`、`src/fog-chess.ts` 及其他自写控制层属于本仓库的 AGPL-3.0-or-later 原创实现；浅色配色、字体角色和交互布局为独立编写。本项目不包含 Lichess 官方 logo、图标字体或站点文案，也不代表 Lichess 官方。

`src/stockfish.ts` 的浏览器 Lv1–Lv8 参数参考了 [lichess-org/fishnet](https://github.com/lichess-org/fishnet) 的 `SkillLevel` 与 [lichess-org/lila](https://github.com/lichess-org/lila) 的对应调用语义，只写入参数值，没有复制其服务端代码。fishnet 为 GPL-3.0+，lila 为 AGPL-3.0+。

## 4. 42ans 品牌图标

`assets/brand/logo-horizontal.svg`、`assets/brand/logo-horizontal-white.svg`、`public/assets/42ans-logo-horizontal.svg` 与 `public/assets/42ans-mark.svg` 来自项目方提供的 42ans 品牌 SVG 包，仅用于标识 42ans／42ANS Workshop。它们不是上述上游第三方组件；AGPL-3.0-or-later 授予的版权许可不包含商标权，42ans 名称与标志的使用仍受项目方品牌规则约束。

## 5. 随附的许可原文

| 文件 | 覆盖内容 |
| --- | --- |
| `LICENSE` | 本项目自写或修改部分的 AGPL-3.0-or-later；GNU AGPLv3 全文 |
| `licenses/Chessground-GPL-3.0-or-later.txt` | Chessground 的 GPL-3.0-or-later 许可原文（亦覆盖其终局徽标） |
| `licenses/Stockfish-GPL-3.0.txt` | Stockfish 19 Lite JS/WASM 的 GPLv3 全文 |
| `licenses/chess.js-BSD-2-Clause.txt` | chess.js 的 BSD 2-Clause 版权与免责声明 |
| `licenses/Lila-AGPL-3.0.txt`、`licenses/LILA-COPYING.md` | lila 的 AGPL-3.0 全文、逐项例外与美术/字体归属 |
| `licenses/GPL-2.0.txt` | Cburnett 棋子 GPLv2+ 的 GPLv2 全文 |
| `licenses/Apache-2.0.txt` | Noto Sans、Roboto 字体及 TypeScript 适用的 Apache License 2.0 全文 |

## 6. 网络提供与再分发

1. **本仓库的自写代码以 AGPL-3.0-or-later 发布。** 修改后通过网站或其他计算机网络向用户提供交互时，应依 AGPLv3 第 13 节向这些用户提供对应源码（Corresponding Source），包括所部署版本的修改和生成、安装所需内容，并保留 `LICENSE`、本清单和上游归属。仅仅公开原始仓库而隐藏实际部署的修改版，不足以履行该义务。
2. **AGPL 不改变第三方的许可。** Chessground 继续按 GPL-3.0-or-later，Stockfish Lite 继续按 GPLv3，chess.js 继续按 BSD-2-Clause，棋子、字体和美术继续按各自许可。AGPLv3 与 GPLv3 可以按 AGPLv3 第 13 节组合；各组件仍应按自己的许可提供归属、许可文本及源码。
3. **构建产物不是新的专有层。** `dist/` 中的前端 bundle 含 GPL/AGPL 覆盖的 Chessground、lila 样式参考及原创模块；再分发构建产物或通过网络提供服务时应一并遵守这些义务。`dist/` 本身被忽略，由源码重新生成。
4. **Lv999 需要单独核验后再分发。** 本仓库只提供控制代码，没有 Lc0、NVIDIA 动态库或 BT4 权重。若在服务部署中附带它们，需同时处理 Lc0 的 GPLv3 源码提供、NVIDIA 运行库的整包再分发条款与权重的独立授权。

上述内容为工程清点，不替代法律意见；正式对外发行前应由项目负责人或专业律师确认具体版本的合规材料。
