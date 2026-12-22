<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/logo-horizontal-white.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/brand/logo-horizontal.svg">
    <img src="assets/brand/logo-horizontal.svg" alt="42ANS Workshop" width="320">
  </picture>
</p>

# 42-ans-chess

一个可独立嵌入或自行部署的国际象棋 Web 模块：使用 **Chessground** 处理棋盘交互、**chess.js** 判定规则，支持双方独立的战争迷雾、人类与 AI 对弈、本地浏览器 AI，以及直接在线加载的完整版 Stockfish 19 网页引擎（Lv999）。如果部署了本机原生 Stockfish 19 后端，网页会优先使用该原生进程。

本仓库的原创代码与经权利人确认的原创美术以 **AGPL-3.0-or-later** 发布。第三方组件、美术、字体及可选引擎的归属和许可，以及列步兵棋子的美术署名与分层许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 功能

- **完整棋规与终局判断**：合法着法、将军、将杀、逼和、重复局面、认输、升变与终局揭示由 `chess.js` 和自写状态机处理。
- **按方战争迷雾**：战争迷雾默认关闭，可在对局设置中为每一方单独开启。开启后双方拥有独立视野；整格纯黑表示未探索，整格灰幕表示当前可见的对手棋子，开局己方区域可见。战争迷雾只控制可见性与 AI 输入，真实棋规和局面保持完整；将军与终局按真实棋盘判定，但不会通过迷雾界面泄露不可见棋子。
- **迷雾中的 AI**：AI 只拿到该方观察到的局面及必要的候选处理；真实局面上的非法意图会被裁判拒绝，不会改棋盘或泄露隐藏单位。
- **多档本地 AI 与在线 Lv999**：Lv1–Lv8 在浏览器内通过 Stockfish Lite 单线程 WASM 运行，无需后端。在线静态页面选择 Lv999 后，浏览器自动下载约 **95 MB** 的 Stockfish.js 完整多线程 WASM（完整 NNUE，不是 Lite），在访客自己的 CPU 上运行，固定请求 **20 线程、4096 MiB 哈希、Skill 20、MultiPV 1、每步 4.95 秒**。不用下载或运行 `.exe`，但它是 WebAssembly 版本，不等同于原生进程。若检测到已部署的玩家本机原生 Stockfish 19 后端，则优先使用原生运行，见下文。
- **棋盘几何一致**：画布、棋盘、棋子、落点与迷雾网格共用按设备像素对齐的尺寸；落点悬停用真实指针坐标和棋盘实时矩形命中，不依赖多层的 CSS `:hover` 对齐。
- **视角与迷雾动画**：只有一名人类玩家时始终显示该玩家一方的视角（白方为人类就显示白方视角，黑方为人类就显示黑方视角）；双 AI 时固定显示白方视角，不在黑方回合切入黑方迷雾。双方都是人类玩家时，轮到哪一方就显示哪一方的视角；走子后先让走子方继续看到自己的视角 0.8 秒，再切换到下一位玩家的视角，交接期间暂时锁定棋盘和会改变对局的操作。迷雾颜色在换边时平滑渐变，不会瞬间跳变；系统启用“减少动态效果”时颜色直接切换，但 0.8 秒的视角停留仍保留。
- **迷雾下的走子动画**：玩家自己的走子保留动画，AI 走子若被玩家完整观察也按真实起点和终点播放动画。只有被迷雾遮蔽的 AI 走子、纯显隐变化和对局揭示才直接刷新棋子快照，不让差异动画把“一个棋子被遮住、另一个棋子显露”误连成一次不存在的滑动。迷雾明暗本身仍按上一条平滑过渡，减少动态效果时仍直接切换。
- **Lichess 风格升变选择器**：兵抵达底线时，不再弹出居中的模态窗口，而是在棋盘原位覆盖一层半透明遮罩，并在升变所在列纵向排列“后、马、车、象”四枚圆形棋子选项；悬停或键盘聚焦时背景变绿并放大棋子，点击棋盘空白处或按 Esc 取消。支持白方、黑方与翻转棋盘方向。
- **响应式轻量界面**：包含对局设置、视角切换、棋谱、撤销、重置、升变与终局提示；没有外部监控或遥测 SDK。
- **必须先完成首次对局设置**：尚未开始过对局时，对局设置不能通过关闭按钮、Esc 或点击遮罩关闭，必须先选择双方并点击“开始对局”；已经开局后再次打开“新对局”，才可以关闭设置并返回当前对局。

## 运行

要求 Node.js 24 或更新版本，npm 11 或更新版本。

```sh
npm ci
npm run fetch:web-engine
npm run dev
```

`fetch:web-engine` 从 [Stockfish.js v19.0.1 发行页](https://github.com/nmrugg/stockfish.js/releases/tag/v19.0.1) 下载完整多线程的 `stockfish-19.js` 与 `stockfish-19.wasm` 到 `public/engine/`，逐个校验 SHA-256。两份文件共约 95 MB，按上游原样使用，已被 `.gitignore` 排除；已存在且校验通过时不会重复下载。浏览器打开 Vite 输出的地址即可使用 Lv1–Lv8，也可让双方均由人类操作；第一次选择 Lv999 时网页才会自动下载并初始化完整网页引擎。

默认的 `npm run dev:api` 会尝试启动本地原生 Lv999 API。没有可选的 Stockfish 文件时，本地 `npm run dev` 仍可由浏览器完整版承担 Lv999；如果同源后端明确报告已探测的 CPU/内存不达标或原生文件缺失，则保持后端给出的不可用原因，不偷偷改用较弱的 Lv8。

```sh
npm test
npm run build
npm run preview
```

`npm run preview` 使用 `server/index.mjs` 同时托管 `dist/` 和 `/api/engine/*`，默认监听 `HOST=0.0.0.0`、`PORT=4173`。若原生后端可用，网页优先使用原生 Stockfish 19；否则按上述规则使用完整网页引擎。生产环境可设置 `HOST`、`PORT` 和 `LV999_TIMING_LOG`，不要把真实环境变量或密钥写入仓库。前端开发代理指向 `127.0.0.1:4174`，与 `dev:api` 对应。

需要把纯静态前端部署到子路径时，用 Vite 的 `--base` 生成匹配的资源 URL，例如：

```sh
npx vite build --base=/demo/chess/
```

Worker、棋盘贴图和动态棋子图标都从 Vite 的 `BASE_URL` 派生，因此会跟随该子路径；浏览器 AI 与页面布局不依赖 Node 后端。纯静态托管没有原生 API 时，Lv999 自动使用浏览器完整版，不再要求访客手工放二进制或运行 Node。

## Lv999：自动加载的完整网页引擎

浏览器不能静默下载并执行原生 `.exe`，但可以自动加载并运行 WebAssembly。静态页面被选中 Lv999 时，`src/web-lv999.ts` 创建 Web Worker，加载 [Stockfish.js](https://github.com/nmrugg/stockfish.js) 官方 v19.0.1 的**完整多线程 WASM 构建**（完整 NNUE，区别于 Lv1–Lv8 的 Lite 小网络）。两份文件约 95 MB，首次加载后在浏览器缓存中复用；未选择 Lv999 的访客不会下载它。加载期间提示“加载中：Lv999 正在展开...0%～99%”，百分比由 Stockfish.js 的实际下载字节实时驱动；下载完成后在编译 WASM、分配哈希期间保持 99%，直到引擎初始化就绪才隐藏提示并启用开始按钮。开始加载时口头播报“Lv999 正在展开，请稍候”，就绪后播报“Lv999 已就绪，可以开始对局”；失败或超时也有对应的口头播报。

浏览器版向引擎发送的固定配置与高阶档一致：`UCI_LimitStrength=false`、`Skill Level=20`、`MultiPV=1`、`Threads=20`、`Hash=4096`、`go movetime 4950`。它运行在访客自己的 CPU 上，但经过 WebAssembly，速度不等同于原生进程，也不应被描述为“原生 Stockfish 19 可执行文件”。

完整多线程网页引擎的前置条件：

| 项目 | 要求 | 说明 |
|---|---|---|
| 浏览器环境 | 桌面 Chrome 或 Edge，页面已跨源隔离 | 服务器必须向页面和 Worker 资源发送 `Cross-Origin-Opener-Policy: same-origin` 与 `Cross-Origin-Embedder-Policy: require-corp`，让 `SharedArrayBuffer` 可用；仓库的 Vite 与 `server/index.mjs` 已配置 |
| 逻辑处理器 | 浏览器报告至少 20 个 | 先检查再下载；不足时说明实际报告数量并建议 Lv1–Lv8 |
| 内存 | 浏览器报告至少 16 GiB | 使用 Chromium 的 `navigator.deviceMemory` 粗粒度值；其他浏览器或隐私设置不提供该值时不会冒然下载 |

浏览器出于隐私不会提供系统当前可用内存，所以网页版无法像原生后端那样检查“至少 6 GiB 当前可用”；4096 MiB 的哈希分配是否成功是最终内存门槛，失败、网络失败或初始化超时都会显示对应提示并保持 Lv999 不可用，不会静默降级成其它引擎。

## 可选的 Lv999 原生后端

仓库只包含控制代码，不包含原生 Stockfish 可执行文件。如果希望使用原生 Stockfish 19，请从 [Stockfish 官方发行页](https://github.com/official-stockfish/Stockfish/releases/tag/sf_19) 取得完整的 **Stockfish 19 universal** 原生构建；它带完整 NNUE、支持多线程与 UCI `Hash`。放入以下本地目录（`vendor/` 已被 Git 忽略）：

```text
vendor/
  stockfish/
    stockfish.exe                              # Windows：官方 x86-64 完整构建重命名为此
    stockfish-linux-x86-64-universal           # Linux / WSL：官方 universal 二进制
```

也可以设置 `LV999_STOCKFISH_PATH` 指向其他本地安装位置。运行时是 `npm run preview`（或 `node server/index.mjs`）在本机同时托管页面与 `/api/engine/*`。原生后端就绪时 Lv999 优先走原生进程；纯静态部署没有这个进程，Lv999 走上一节的完整网页引擎。

**固定引擎配置**：`UCI_LimitStrength=false`、`Skill Level=20`、`MultiPV=1`、`Threads=20`、`Hash=4096`、`go movetime 4950`。实测同一台 Core Ultra 7 155H 笔记本上每步墙钟约 4.95 秒，正常局面可达 19–29 层；Lv999 不会偷偷减少线程、哈希或回退到其它引擎。

**硬件门槛**（均为包含边界）：

| 项目 | 最低要求 | 依据 |
|---|---:|---|
| CPU 逻辑处理器 | 20 个可用逻辑处理器 | 固定 `Threads=20`，不能在只有 16 线程的机器上超额塞入 20 个工作线程还宣称满配 |
| 总内存 | 16 GiB（16384 MiB） | 实测该配置引擎 RSS 约 **4987 MiB（约 4.87 GiB）**；还需给浏览器、Node 与系统留余量 |
| 启动时可用内存 | 6 GiB（6144 MiB） | 低于此值时引擎的 4096 MiB 哈希与完整 NNUE 工作集会挤压系统；关闭占内存的程序后重试 |

16 GiB 是总内存的硬门槛，32 GiB 更从容；门槛不检查显卡，也不再要求 NVIDIA CUDA。若 CPU、总内存或当前可用内存任一项不达标，后端返回准确的不可用原因，Lv999 保持不可用，不回退到其他档位。原生 Stockfish 以 GPLv3 发布；再分发二进制时需随附对应源码与许可，见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

## 隐私与仓库边界

本仓库只放源码、锁文件、许可、小型浏览器运行资产和本说明。以下内容被有意排除并列入 `.gitignore`：

- `node_modules/`、`dist/`、`coverage/` 与其他构建缓存；
- `vendor/` 及可选的原生引擎二进制；
- `public/engine/stockfish-19.js`、`public/engine/stockfish-19.wasm`：约 95 MB 的完整浏览器引擎，由 `npm run fetch:web-engine` 按固定 SHA-256 获取，不进入 Git；部署静态站时须随构建产物一起发布；
- 运行时生成的 `lv999-timing.jsonl` 或其他 `*.jsonl`、`*.log`。该日志可能包含实际走子 FEN、着法、耗时与运行标识，只应留在受控的本地环境中；
- 截图目录 `docs/`、编辑器与系统文件、`.env*`、证书、私钥等本地材料。

提交前请用 `git status --short`、`git diff --cached --name-only` 和 `git ls-files` 确认暂存区只含预期源码；不要在提交信息、提交作者邮箱或远程 URL 中写入私人邮箱、内网地址、主机名、本地绝对路径或访问令牌。对外发布前建议在全新克隆中重新运行测试与隐私扫描。

## 目录

```text
src/
  main.ts            页面、状态机、视角与交互
  fog-chess.ts       战争迷雾、观察局面与意图结算
  board-geometry.ts  棋盘设备像素对齐与指针命中纯函数
  fog-surface.ts     棋盘底层画布与蒙层绘制
  perspective.ts     单人类、双方均为人类、双 AI 的视角选择纯函数与双人视角停留
  promotion-ui.ts    Lichess 风格升变浮层的选项顺序与位置纯函数
  ground-animation.ts 战争迷雾下棋盘快照刷新与走子动画的判定
  setup-fog.ts       对局设置中迷雾开关的启用状态与 Lv999 切换规则
  setup-dialog.ts    首次对局设置必须完成的关闭规则与提示
  lv999-notice.ts    Lv999 可用性提示文案
  stockfish.ts       Lv1–Lv8 Lite WASM 引擎队列
  web-lv999-core.ts  在线 Lv999 的固定配置、硬件检查与提示文案纯函数
  web-lv999.ts       在线 Lv999 的完整多线程 Stockfish.js Worker 客户端
  native-engine.ts   Lv999 本机原生 Stockfish 的前端客户端
  ai-move.ts         UCI 评分与候选选择
  ai-ensemble.ts     多候选聚合
  board.css/styles.css
scripts/            获取并校验完整浏览器引擎的脚本
server/             原生 Lv999 本地 API、UCI 控制与引擎运行时
tests/               规则、AI、几何、运行时与在线引擎测试
public/              棋子、棋盘、字体、Stockfish Lite 文件；获取后含完整浏览器引擎
licenses/            上游许可原文
```

## 测试范围

`npm test` 不要求真实原生引擎或联网下载：覆盖 AI 候选解析与选择、迷雾规则、64 格几何与分数 DPR、视角、升变浮层布局、迷雾下的动画刷新条件与设置交互状态、Lv999 提示文案、原生与完整网页引擎的固定配置、跨源隔离及 CPU/内存门槛；缺少可选 `vendor/` 时只跳过原生二进制启动与目录清点检查，缺少已下载的完整浏览器引擎时只跳过其文件校验，核心检查仍执行。`npm run fetch:web-engine` 是唯一需要联网获取运行资产的开发步骤。构建检查为 `npm run build`（`tsc --noEmit && vite build`）。

## 许可与网络提供服务

本仓库自写或修改的代码以 **AGPL-3.0-or-later** 提供，完整许可文本见 [LICENSE](LICENSE)。Chessground（GPL-3.0-or-later）、Stockfish Lite 与完整多线程 WASM（GPL-3.0）、chess.js（BSD-2-Clause）、lila 的美术与样式参考（AGPLv3+／其上游逐项许可）、Cburnett 棋子（GPLv2+）及字体的许可见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，这些第三方部分不被重新授权。

其中，黑线、白线列步兵棋子的**枪图形由图尔原创**，权利人已确认该部分按 **AGPL-3.0-or-later** 授权发布。同资产的兵图形仍来自 Colin M.L. Burnett 的 Cburnett 普通兵，保持 **GPLv2+**。因此两枚列步兵 SVG 是分层许可的合成作品，应逐层署名“枪图形 © 图尔，AGPL-3.0-or-later；兵图形 © Colin M.L. Burnett，GPLv2+”，不能把整个文件标成纯 AGPL 或 CC BY-SA；详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 的“第一方美术署名”。

若修改后把本模块作为网站服务提供给远程用户，请按 AGPLv3 第 13 节向这些用户提供对应版本的完整源码及构建说明，并保留所有上游许可与归属。分发包含第三方组件的构建产物时，还须履行这些组件各自的许可义务。以上为项目工程说明，不构成法律意见。
