# 第三方组件、引擎、美术、字体与许可清单

本仓库的名称是 `42-ans-chess`。除非文件自身另有说明，本仓库作者自写或修改的源代码以 **AGPL-3.0-or-later** 提供，全文见根目录 [LICENSE](LICENSE)。第三方组件继续适用其原许可；本清单用于保留归属和许可信息，不构成法律意见。

## 1. 前端依赖与浏览器引擎

| 组件 | 版本 | 位置与用途 | 上游许可 | 来源与声明 |
| --- | --- | --- | --- | --- |
| Chessground | 10.5.0 | npm 依赖 `@lichess-org/chessground`；交互内核与基础样式打包进 `dist/assets/`，`endgameGlyphs` 生成终局徽标 | **GPL-3.0-or-later** | [lichess-org/chessground](https://github.com/lichess-org/chessground) · `licenses/Chessground-GPL-3.0-or-later.txt` |
| Stockfish.js Lite 单线程 WASM | npm `stockfish@19.0.2` 提供的内置文件 | `public/engine/stockfish-19-lite-single.js`、`public/engine/stockfish-19-lite-single.wasm`；由 `src/stockfish.ts` 的 Web Worker 加载，承担 Lv1–Lv8 | **GPL-3.0**（Stockfish 引擎代码） | [nmrugg/stockfish.js](https://github.com/nmrugg/stockfish.js) · [official-stockfish/Stockfish](https://github.com/official-stockfish/Stockfish) · `licenses/Stockfish-GPL-3.0.txt` |
| Stockfish.js 完整多线程 WASM | v19.0.1（npm `stockfish@19.0.1` 同一构建） | `public/engine/stockfish-19.js`、`public/engine/stockfish-19.wasm`；由 `src/web-lv999.ts` 的 Web Worker 加载，在静态网站承担在线 Lv999，使用完整 NNUE | **GPL-3.0**（Stockfish 引擎代码） | [nmrugg/stockfish.js v19.0.1](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.1) · [official-stockfish/Stockfish](https://github.com/official-stockfish/Stockfish) · `licenses/Stockfish-GPL-3.0.txt` |
| chess.js | 1.4.0 | npm 依赖；棋盘规则、SAN、升变与终局判断，打包进 `dist/assets/` | **BSD-2-Clause** | [jhlywa/chess.js](https://github.com/jhlywa/chess.js) · `licenses/chess.js-BSD-2-Clause.txt` |

仓库内随附的两份 Lite 文件按 npm `stockfish@19.0.2` 原样复制、未修改，其 SHA-256 为：

- `stockfish-19-lite-single.js`：`2ecba87750dc4dbd47085c1975610980f0cedba87ebab2e47a91f43ba5c3404c`
- `stockfish-19-lite-single.wasm`：`ee4f115bdb2d32cadf96cada104a05b5ec257d7ad6f57582190b49bc71f096de`

在线 Lv999 使用的两份完整多线程文件不提交到 Git，而由 `scripts/fetch-web-engine.mjs`（`npm run fetch:web-engine`）从 [Stockfish.js v19.0.1](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.1) 发行页原样下载并校验；部署静态站时随产物发布：

- `stockfish-19.js`：`623ee70a10d6dc202375127b49e2e1822635f9ab07693ae7be28e50a787f6218`
- `stockfish-19.wasm`：`a599d78d72e0722d8895be84aca8b492d12e8bba3cdfcbcbc4a64017888c6667`

Lite 引擎使用内置 NNUE 小网络，不依赖 `SharedArrayBuffer` 或跨源隔离。完整多线程引擎带完整 NNUE，运行时需要 `SharedArrayBuffer` 与跨源隔离，许可和义务与 Lite 相同。两类引擎的对应源码、许可与构建方式由上述上游项目提供；如果再分发修改后的引擎或其二进制，应按 GPLv3 履行相应源码提供义务。转载或部署时不要移除引擎文件内的版权头、`licenses/Stockfish-GPL-3.0.txt` 与本清单。

开发与构建工具不属于运行时产物：Vite 8.4.4（MIT）、TypeScript 7.1.2（Apache-2.0）。npm 的完整依赖锁定见 `package-lock.json`。

## 2. 可选的原生 Stockfish 19 后端（Lv999）

本仓库**不包含**原生 Stockfish 可执行文件。`server/engine-runtime.mjs`、`server/uci-engine.mjs` 与 `server/index.mjs` 提供本地 Lv999 控制层；使用者可按 `vendor/stockfish/` 约定自行放入从上游取得的完整 Stockfish 19 universal 构建，或通过 `LV999_STOCKFISH_PATH` 指向本机安装位置。`vendor/` 已被 `.gitignore` 排除。

- **Stockfish 19 原生完整版**：官方 [Stockfish 19 发行页](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) 提供的原生完整 NNUE 构建，许可为 **GPL-3.0**（GPLv3）。它与浏览器 Lv1–Lv8 使用的 Lite WASM、在线 Lv999 使用的完整多线程 WASM 都是不同产物；本项目的运行时将其作为独立进程调用，没有修改引擎代码，也没有把其许可改为 AGPL。
- 若再分发该原生二进制，应同时提供对应源码、构建说明、`Copying.txt` 与 GPLv3 许可文本；本仓库随附的 `licenses/Stockfish-GPL-3.0.txt` 可用于该许可文本。官方发行包内也可能带有上游归属与构建资料，请一并保留。
- 本项目不随仓库或静态网站分发原生引擎文件。线上静态演示的 Lv999 使用第 1 节的完整多线程 WASM，原生后端只在玩家本机显式部署且就绪时优先使用。两种运行方式的配置与门槛见 `README.md`；原生后端明确报告不满足条件或缺少二进制时 Lv999 保持不可用，Lv1–Lv8 的浏览器引擎不受影响。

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

`src/board.css` 的棋盘主题、坐标、合法落点、选中与将军样式取自或改写自 lila 的 `ui/lib/css/theme/board/_chessground.scss`、`_boards.scss`、`_board-2d.scss`、`_coords-in.scss`、`_coords-colors.scss`（AGPLv3+）。`src/styles.css` 的升变浮层与 `src/promotion-ui.ts` 的选项顺序及定位规则改写自 lila 的 `ui/lib/css/chess/_promotion.scss` 与 `ui/lib/src/game/promotion.ts`（AGPLv3+），并补齐了原生按钮语义、键盘取消与焦点样式。`src/styles.css` 、`index.html`、`src/main.ts`、`src/fog-surface.ts`、`src/board-geometry.ts`、`src/fog-chess.ts` 及其他自写控制层属于本仓库的 AGPL-3.0-or-later 原创实现；浅色配色、字体角色和交互布局为独立编写。本项目不包含 Lichess 官方 logo、图标字体或站点文案，也不代表 Lichess 官方。

`src/stockfish.ts` 的浏览器 Lv1–Lv8 参数参考了 [lichess-org/fishnet](https://github.com/lichess-org/fishnet) 的 `SkillLevel` 与 [lichess-org/lila](https://github.com/lichess-org/lila) 的对应调用语义，只写入参数值，没有复制其服务端代码。fishnet 为 GPL-3.0+，lila 为 AGPL-3.0+。

## 4. 第一方美术署名：列步兵枪图形

“黑线列步兵”“白线列步兵”棋子资产中的**枪图形由图尔原创**。权利人于 2026-12-22 确认：枪图形（包括修复版枪稿及最终 SVG 中 `musket-above-pawn` 组内的 9 条前景路径）按 **AGPL-3.0-or-later** 授权发布，许可原文见根目录 [LICENSE](LICENSE)，官方许可页见 [GNU AGPL v3](https://www.gnu.org/licenses/agpl-3.0.html)。署名应保留为“图尔”，不能改写为 42ANS Workshop、42Ans 或 Colin M.L. Burnett。

列步兵的兵图形则逐字符沿用 Colin M.L. Burnett 的 Cburnett 普通兵，继续按 **GPLv2+**；图尔的授权仅覆盖枪图形，不改变兵图形的许可。两枚列步兵 SVG 是分层许可的合成作品，应逐层写为“枪图形 © 图尔，AGPL-3.0-or-later；兵图形 © Colin M.L. Burnett，GPLv2+”，不可将整个文件标为纯 AGPL 或 CC BY-SA。资产目录的 `许可与署名.md`、两枚 SVG 的元数据与图层注释、生成器及数值底稿均记录同一署名与许可。

## 5. 42ans 品牌图标

`assets/brand/logo-horizontal.svg`、`assets/brand/logo-horizontal-white.svg`、`public/assets/42ans-logo-horizontal.svg` 与 `public/assets/42ans-mark.svg` 来自项目方提供的 42ans 品牌 SVG 包，仅用于标识 42ans／42ANS Workshop。它们不是上述上游第三方组件；AGPL-3.0-or-later 授予的版权许可不包含商标权，42ans 名称与标志的使用仍受项目方品牌规则约束。

## 6. 随附的许可原文

| 文件 | 覆盖内容 |
| --- | --- |
| `LICENSE` | 本项目自写或修改部分，以及图尔原创并按 AGPL-3.0-or-later 发布的列步兵枪图形；GNU AGPLv3 全文 |
| `licenses/Chessground-GPL-3.0-or-later.txt` | Chessground 的 GPL-3.0-or-later 许可原文（亦覆盖其终局徽标） |
| `licenses/Stockfish-GPL-3.0.txt` | Stockfish 19 Lite JS/WASM、完整多线程 JS/WASM 及可选原生 Stockfish 19 后端的 GPLv3 全文 |
| `licenses/chess.js-BSD-2-Clause.txt` | chess.js 的 BSD 2-Clause 版权与免责声明 |
| `licenses/Lila-AGPL-3.0.txt`、`licenses/LILA-COPYING.md` | lila 的 AGPL-3.0 全文、逐项例外与美术/字体归属 |
| `licenses/GPL-2.0.txt` | Cburnett 棋子 GPLv2+ 的 GPLv2 全文 |
| `licenses/Apache-2.0.txt` | Noto Sans、Roboto 字体及 TypeScript 适用的 Apache License 2.0 全文 |

## 7. 网络提供与再分发

1. **本仓库的自写代码以 AGPL-3.0-or-later 发布；列步兵枪图形（图尔原创）亦经权利人确认按该许可发布。** 修改后通过网站或其他计算机网络向用户提供交互时，应依 AGPLv3 第 13 节向这些用户提供对应源码（Corresponding Source），包括所部署版本的修改和生成、安装所需内容，并保留 `LICENSE`、本清单和上游归属。仅仅公开原始仓库而隐藏实际部署的修改版，不足以履行该义务。
2. **AGPL 不改变第三方的许可。** Chessground 继续按 GPL-3.0-or-later，Stockfish Lite 与完整多线程 WASM 继续按 GPLv3，chess.js 继续按 BSD-2-Clause，棋子、字体和美术继续按各自许可。AGPLv3 与 GPLv3 可以按 AGPLv3 第 13 节组合；各组件仍应按自己的许可提供归属、许可文本及源码。
3. **构建产物不是新的专有层。** `dist/` 中的前端 bundle 含 GPL/AGPL 覆盖的 Chessground、lila 样式参考及原创模块；再分发构建产物或通过网络提供服务时应一并遵守这些义务。`dist/` 本身被忽略，由源码重新生成。
4. **Lv999 原生二进制需按 GPLv3 分发。** 本仓库只提供控制代码，没有原生 Stockfish 可执行文件。若在玩家本地安装包、企业镜像或其他分发物中附带官方 Stockfish 19 二进制，应同时履行 GPLv3 的源码与许可提供义务，并保留上游归属；本项目的自写控制代码仍按 AGPL-3.0-or-later 提供。在线部署完整多线程 Stockfish.js 时，同样应向上游对应版本提供源码获取途径、保留版权头并随构建发布本清单与许可文本；本项目通过固定的 Stockfish.js 发行版本和可复核 SHA-256 保持对应关系。

上述内容为工程清点，不替代法律意见；正式对外发行前应由项目负责人或专业律师确认具体版本的合规材料。
