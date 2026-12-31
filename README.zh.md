> **3.3.0 — 保险库只保存登录凭据。** 密码保险库只保存已保存的登录（标签、站点、用户名、DPAPI 加密的密码、可选的“记住我”选择和浏览器通道），不再保存“何时使用此登录”“如何登录——给 agent”等给 agent 的说明；`vault_learn`、指南审批界面和对话框里的“给 agent”一栏已停用（登录步骤归登录技能）。旧版本已写入的备注原样保留在磁盘上，仅以只读的“旧保险库备注”供本人查看、复制或导出，绝不返回给模型。登录指南和整份备份升级为第 2 版（只含已保存的登录），第 1 版文件仍可导入。下文提及 `vault_learn` 或给 agent 备注的段落描述的是旧版本，请以 `docs/3.3.0.md` 为准。

# Arya 电脑操控（Arya Computer Use）

[![Version](https://img.shields.io/badge/version-3.2.1-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

面向 DeepSeek Harness / AryaCode 的电脑操控插件，构建在 Vercel 自己的 MCP 服务器之上——
[`agent-desktop mcp`](https://github.com/vercel-labs/agent-desktop)（Windows 辅助功能工具，`desktop_*`）和
[`agent-browser mcp`](https://github.com/vercel-labs/agent-browser)（网页通道，`agent_browser_*`）——通过
harness 的 MCP 管理器注册，外面只加一层很薄的政策中继、一个密码保险库和一套接管界面：被驱动的窗口会被
框出，进度面板显示每个动作，全局 **Esc** 可随时停止。

**3.0.0 解开了两条通道：** 浏览器通道默认就提供日常工具面（80 个引擎浏览器工具 + 2 个请求工具 + 4 个保险库工具 = 86 个，全部 161 个一个预设即可切换）；
下载由插件自己管理并在磁盘上核实；浏览器调用和桌面调用一样可见、可停止；保存通道设置时自动重启该通道；
所有时限都在宿主上限之内；设置页围绕旋钮重新设计。全部设置、档位与限制见 [docs/3.0.0.md](docs/3.0.0.md)
（英文）。

**3.0.1 让浮层只在可见工作时出现：** 屏幕上的提示框、被框窗口和操作浮窗现在只在你可见的工作时出现——每次桌面调用，以及显示了浏览器窗口（或连接到你自己浏览器）时的浏览器调用。无头浏览器调用走静默租约：驱动锁和 Esc 停止仍然有效，屏幕上什么都不画。

**3.1.0 新增实时观看、接管和带画面的批准（仅浏览器通道；本地版本，尚未发布）：** 浏览器通道工作时，聊天里会显示页面实时画面和状态标签（Arya 工作中 / 需要你 / 你在控制 / 已停止）、快照按钮和 **Take control**；agent 通过 `agent_browser_request_user_help`（登录、验证码、人机检查、选择）和 `agent_browser_request_approval`（单个动作：目标高亮、将改变什么、**Yes — do it** 后 **No — cancel**、90 秒画面新鲜度、超时永远不算同意）向你提问；你接管期间的点击、按键和滚轮会发送到真实页面，按 **Hand back to Arya** 交还后 agent 会用新快照继续。所有实时路由只监听回环地址，带 Host/Origin 校验和每次应用会话的能力令牌；接管期间的拦截只针对浏览器通道的调用。默认档位列出的工具：**82 个浏览器 + 4 个保险库 = 86 个**（80 个引擎浏览器工具 + 2 个宿主应答工具 + 4 个保险库）。详见 [docs/3.1.0.md](docs/3.1.0.md)。

直播卡片更安静（3.1.0 rework #6）：一张画面、一个状态标签、一个主操作——去掉了多余的 Live 标记、重复按钮和实时画面流动时的时钟；点击 **Expand to full screen** 会把同一个实时画面放大为整个窗口的浮层（48 像素顶栏：主机 · 标题 · 状态 · 退出，底部同样的控制栏），按 Esc 只会退出放大视图，**绝不会**把控制权交还给 Arya。

## 它做什么

- **围绕 Vercel MCP 服务器的一层薄桥。** 插件原样启动 `agent-desktop mcp` 和 `agent-browser mcp`，通过
  DSH 的 MCP 管理器注册。模型看到的是引擎原样提供的工具、参数和描述：**75 个桌面工具**
  （`desktop_snapshot`、`desktop_click`、`desktop_find`、`desktop_batch` 等，按需加载）和默认
  `core,debug,tabs` 档位下的 **80 个浏览器工具**（`agent_browser_open`、`agent_browser_download`、
  `agent_browser_batch`、`agent_browser_console` 等），再加上插件自己的四个保险库工具
  （`vault_list`、`vault_get`、`vault_fill`、`vault_request_login`）。
- **工具面默认全部解锁（3.0.0）。** 2.4.3 之前浏览器通道只列出 `core`（36 个工具），上传、下载、
  wait_for_download、pdf、控制台、错误、剪贴板、批量、diff、确认/拒绝、框架切换、悬停、拖动、查找、
  get_html 等都得翻设置才能用到。现在默认 **`core,debug,tabs` — 80 个**（实测：core 36、debug 40、
  tabs 14；`core,debug` 为 76），**`all` — 161 个** 和各单档（network 9、state 27、debug 40、tabs 14、
  react 8、mobile 15、webmcp 4）以及任意组合都能一键选择。菜单里每个档位都标出实测工具数和 token
  说明（日常约 1.6 万 token 的工具说明，全部约 2.7 万）。
- **托管下载（3.0.0）。** 浏览器通道把每个下载存进自己的文件夹——**下载文件夹** `browserDownloadPath`，
  默认 `<主目录>\Downloads\Arya Computer Use`，以原生 Windows 路径作为 `AGENT_BROWSER_DOWNLOAD_PATH`
  交给引擎。围绕 `agent_browser_download` 和 `agent_browser_wait_for_download`，中继（`mcp/downloads.mjs`）
  会等新文件写完、`.crdownload` 消失，把它移到 `<文件夹>\<会话>\<文件名>`（绝不覆盖，重名落为
  `name (2).ext`），按文件头几个字节补全缺失的扩展名，在磁盘上核实，然后把真实路径以 `arya.path` 放回
  工具结果——因为本机上引擎的 JSON 信封可能在文件已经写对时仍报 `"Download was canceled"`（实测）。
  引擎自己的结论保留在 `vendor` 下，不一致时附 `note`。技能教 agent 用这两个工具和返回的路径，绝不用
  手写 curl 或 `Invoke-WebRequest`。把设置留空即关闭托管下载；通过 CDP 附加到自己的浏览器时不使用。2026-12-19 已用真实中继和 agent-browser 0.45.1（Chrome 158）实测：点击 + 等待把 `quarterly-report.pdf`（148 字节）落到会话文件夹，无扩展名的链接补全为 `statement.pdf`，再下一次落为 `quarterly-report (2).pdf`，结果都带 `arya.verified: true`，引擎自己的结论保留在 `vendor` 下。
- **政策中继（`mcp/policy-relay.mjs`）。** 每个 Vercel 服务器前面一个很小的中继，JSON-RPC 原样转发，只做
  几件事：(a) **像素工具**关闭时，从工具列表移除所有捕获类工具并以固定的 `TOOL_DISABLED` 拒绝调用——桌面
  `desktop_screenshot`；浏览器 `agent_browser_screenshot`、`agent_browser_record_start`、
  `agent_browser_diff_screenshot`、`agent_browser_pdf`、`agent_browser_inspect`；(b) 给浏览器通道追加
  `vault_list` / `vault_get` / `vault_fill` / `vault_request_login` 并在本进程内作答，`vault_list` 的描述带一行
  实时的“已保存的登录：<标签>”；(c) 观察成功的结果，为接管覆盖层写目标文件；(d) 3.0.0 起包装两个
  下载工具、把单次等待钳制到宿主能承受的上限，并在「记住浏览器会话」生效时对 `agent_browser_open` /
  `agent_browser_tab_new` 注入 `restore: true`。不改写任何工具的结构或结果。
- **浏览器调用可见、可停止（3.0.0；3.0.1 起浮层按可见性显示）。** `agent_browser_*` 和 `vault_fill` 走浏览器
  通道的接管租约：活动文件写明 `lane: "browser"`，驱动锁同时覆盖两条通道
  （`COMPUTER_USE_BUSY: Another conversation is driving the computer (desktop or browser)…`），按 **Esc**
  （或自定义快捷键）立即结束正在运行的浏览器调用并返回写明停止的结果。屏幕上的提示框、被框窗口和操作浮窗
  **只在可见的工作时出现**：每次桌面调用，以及只有浏览器通道显示了窗口时的浏览器调用（打开**显示浏览器窗口**、
  `browserCdp` 连接到自己的浏览器，或为宿主设置了 `AGENT_BROWSER_HEADED`）。无头浏览器调用（默认）走静默租约：
  锁和 Esc 停止照旧，屏幕上什么都不画。`vault_list`、`vault_get` 是本地的，不占租约。
- **保存即生效（3.0.0）。** 保存一个通道启动时读取的设置会自动重启该通道（`ctx.mcpManager.restart`）：
  25 个浏览器键和 4 个桌面键由 `laneSettingsChanged` 分类。设置页有 **重启浏览器通道** / **重启桌面通道**
  按钮，状态页也有同样的按钮；事实来自回环路由 `/plugins/arya/lanes`（GET，以及 POST
  `{action:"restart", lane}`）。宿主不能就地重启时会明白写着“请重启 AryaCode 以使通道设置生效”，不会假装
  重启过。`pixelTools` 下一次调用即生效，无需重启。
- **诚实的限制（3.0.0）。** 宿主在 **315 000 ms** 处掐断 MCP 工具调用，所以单次 `waitTimeoutMs` /
  `timeoutMs` 钳制到 **300 000 ms**，原来 600 秒的提示已删除。浏览器默认调用超时上限 **30 000 ms**
  （0 = 引擎默认的 25 000）；更长的单次等待写在调用参数上。中继记录在途调用的表上限 1 024 条。
  「需要确认的动作」不再让 agent 卡死：设置后自动把 `debug` 加进工具档位，使 `agent_browser_confirm` 和
  `agent_browser_deny` 存在，用来放行或拒绝被引擎扣住的动作（无人应答的扣留在 60 秒后自动拒绝）。
- **像素工具默认开启（2.4.0，3.0.0 补全）。** `desktop_screenshot` 和浏览器捕获类工具和 Vercel 其它工具
  一样列出并可用。关闭 **像素工具** 后不做任何捕获：没有屏幕、页面或视频截图。
- **Windows 上浏览器通道正常启动（2.4.1）。** 中继把 `--do-not-de-elevate` 合并进 `AGENT_BROWSER_ARGS`
  （不重复添加），让 Chrome 保留自己启动的浏览器进程，不再出现“Chrome exited early … without a DevTools
  endpoint”。
- **设置允许列表不再弄坏浏览器通道（2.4.3）。** 引擎不允许允许列表与恢复会话同时使用；设置了 **允许的
  网站** 时「记住浏览器会话」暂停（页面上显示暂停原因），通道正常打开。
- **浏览器通道设置真正到达引擎（2.4.3）。** `agent-browser mcp` 每次工具调用另起一个 CLI 子进程，只继承
  服务器环境，忽略自身的 `--profile`、`--state`、`--headed`、`--idle-timeout`、`--confirm-actions`、
  `--namespace`、`--ca-cert`、`--use-system-ca`、`--cdp`、`--executable-path` 参数（实测）。中继只在命令行
  传 `--tools` 和 `--session`，其余浏览器设置全部以对应的 `AGENT_BROWSER_*` 变量传递（确认动作是一个逗号
  连接的列表，不再每个动作一个参数）。
- **真实键鼠是服务器级开关。** **真实鼠标和键盘**（默认关闭）以 `--headed` 启动桌面 MCP 服务器，此后每次
  调用都可能使用物理输入；保存该更改会重启桌面通道。
- **接管界面。** 调用进行期间目标窗口被框出，进度面板显示当前步骤。调用返回、失败或被停止、
  `desktop_session_end`、被框窗口关闭或最小化、按 **Esc**、会话销毁以及 `indicatorIdleMs` 停留之后都会结束。
  支持多显示器：框选落在目标窗口所在的显示器（包括负坐标），进度面板跟随该显示器并按其 DPI 显示。
- **密码保险库（3.3.0 起只保存登录凭据）。** 保存的登录信息放在按 Windows 用户加密的保险库里：标签、站点、
  用户名、加密密码、可选的**记住我**和自己独立的浏览器通道；不再保存给 agent 的说明（登录步骤归登录技能）。
  `vault_list`、`vault_get`、`vault_fill`、`vault_request_login` 让 agent 使用已保存的登录而永远看不到密码。
- **设置页。** 状态与选项位于 **设置 → 插件 → Computer Use**。
- **不内嵌引擎。** `agent-desktop` 1.4.1 和 `agent-browser` 0.45.1 是固定版本的 npm 依赖，随插件安装。
- **为内置 Computer Use 让路（3.4.0）。** DSH 0.4+ 内置的 Computer Use（`cua` 工具）只覆盖桌面应用。
  它启用时，本插件自动停用桌面通道，两套桌面控制不会同时运行；内置 Computer Use 关闭后桌面通道自动
  恢复，无需重启。浏览器通道、密码保险库和接管控制从不让路——内置版本没有浏览器控制。

## 环境要求

| 组件 | 要求 |
| --- | --- |
| 宿主 | DSH / AryaCode `>=0.2.1-rc.3 <0.4.0 \|\| ^0.3.0-rc.2`（已在 AryaCode 0.3.0-rc.2 上验证） |
| Node.js | `>=22` |
| 系统 | Windows；桌面通道使用 Windows UI Automation |
| 权限 | 需要辅助功能权限（`desktop_status` 会报告 `accessibility: granted`） |
| 提权窗口 | 要驱动以管理员身份运行的窗口，请同样以管理员身份运行 AryaCode |

## 安装到 DSH / AryaCode

### 从 Arya 插件索引（Discover）

1. 打开 **插件 → Discover**。
2. 选择 **添加索引源**（或索引菜单 → **管理索引源…**），填入共享的 Arya 插件索引：

   ```text
   https://cdn.jsdelivr.net/gh/KonnectSuite/arya-plugin-index@main/index.json
   ```

3. 找到 **Arya Computer Use**，打开详情页并按 **安装**。

### 从插件管理器（Git）

1. 打开 **插件 → 已安装**，用 Git 规格安装插件。
2. 输入 `github:KonnectSuite/dsh-arya-computer-use`（默认分支），或固定到发行标签
   `github:KonnectSuite/dsh-arya-computer-use#v3.4.0`（当前最新的标签发行）。
3. 确认安装；插件页若提示需要重启，请重启 AryaCode。

### 不再从 npm 安装

AryaCode 插件从 GitHub 和上面的插件索引分发。本插件**不再从 npm 安装**；registry 上的副本可能缺失或
更旧。不要在 profile 里对它执行 `npm install`。

## 使用

1. 安装后打开 **设置 → 插件 → Computer Use**。顶部两个通道状态条一眼可见——健康的安装显示
   **桌面应用 — 就绪 · 75 个工具**（未以管理员身份运行 AryaCode 时显示 **就绪（未提权）· 75 个工具**）和 **浏览器 — 就绪 · 82 个浏览器 + 4 个保险库 = 86 个工具**；**状态** 页有完整事实（引擎版本、工具数、实际生效的环境）。
2. **像素工具** 默认开启：agent 需要看页面或窗口时可以用 `agent_browser_screenshot` 或 `desktop_screenshot`。
   只有应用需要物理输入时才打开 **真实鼠标和键盘**；保存后桌面通道以 `--headed` 重启。**Arya 可用的工具**
   保持 **日常（推荐）— 80 个工具 · core,debug,tabs**（另加 4 个保险库工具）；任务需要悬停、拖动、查找、get_html 或网络/状态/手机档位时
   切到 **全部 — 161 个工具 · all**。菜单里每个档位都标有实测工具数和 token 说明。
3. 在对话里让 agent 操作某个应用或网页。干活的是 Vercel 自己的工具；被驱动的窗口被框出，进度面板显示每个
   步骤，**Esc** 停止本轮——桌面和浏览器都一样。
4. 下载进入 **下载文件夹**（默认 `下载\Arya Computer Use`，每个浏览器会话一个子文件夹）。工具结果里带着
   核实过的真实路径，不需要别的操作。
5. 要让 agent 登录需要账号的网站，先在 **密码保险库** 里保存登录信息（见下）；此后 agent 调用
   `vault_list`、`vault_get` 和 `vault_fill`，而不是向你要密码。
6. 桌面引擎自己的指南由 agent 通过 `desktop_skills_get`（`desktop`、`platform`）读取；插件自己的技能
   （`skills/arya-desktop/SKILL.md`）完整讲解两条通道：保险库、浏览器通道、下载、全部浏览器工具、桌面
   像素/UIA/窗口/剪贴板工具以及各项限制。

## 设置页显示什么

- **顶部：** 插件名、版本、包名；每个通道一个实时状态条（就绪 / 未连接，工具数）；停止生效时显示
  **已停止——恢复后 Arya 才能继续操作** 和 **恢复控制** 按钮；宿主无法重启通道时显示提示。
- **安全设置一览：** 截图开/关、真实键鼠开/关、单驱动开/关、网站限定的有/无、动作扣留的有/无、工具档位及其数量。
- **桌面应用：** 真实鼠标和键盘 · 跟随被驱动窗口 · 同一时间一个会话驱动（各带一行后果说明）；屏幕捕获
  （像素工具）；停止与恢复（Esc——始终可用——以及自定义停止快捷键）；桌面高级选项（桌面会话名、Agent id、
  写跟踪文件、重启桌面通道）。
- **浏览器：** 最上面是 **安全与限制**（允许的网站、记住浏览器会话——允许列表或 CDP 生效时显示为暂停并说明
  原因、需要确认的动作）；浏览器行为（显示浏览器窗口、下载文件夹及“浏览…”、清除浏览器数据）；Arya 可用的
  工具（带实测数量的预设菜单和 token 说明）；浏览器高级选项（浏览器可执行文件、Chrome 配置文件、默认会话、
  连接到我的浏览器、保存的登录状态、命名空间、空闲超时、自定义 CA 证书、信任系统证书、默认调用超时、最大
  输出、不可信内容边界、允许本地文件访问、截图文件夹/格式/JPEG 质量、代理及绕过、User-Agent、动作策略文件、
  重启浏览器通道）。
- **屏幕指示器与面板：** 指示条、远程可见、位置、停留、文字、agent 名称、预览；进度面板开关、锁定、模式、
  锁定快捷键、位置与尺寸、打开面板。
- **密码保险库** 和 **状态** 同前。
- 底部 **粘性保存栏** 实时显示“有未保存的更改”或“更改后点击保存”，**放弃更改** 和 **保存更改** 始终一键可达。

## 密码保险库

按 Windows 用户保存的网站登录信息库，让 agent 能登录需要账号的网站，而不是停下来向你要密码。
带截图的完整说明见 [docs/vault.md](docs/vault.md)，分享/导出/导入/建议笔记/记住我 见
[docs/share-login.md](docs/share-login.md)。

- 每个条目有标签、站点、用户名、密码（只写），以及两条给 agent 的说明：**何时使用此登录**（一行关键词）和
  **如何登录——给 agent**（两步登录、MFA 等额外步骤）。
- **一个登录一条通道：** 条目的 `browserSession` 留空时自动获得独立通道 `login-v-<id>`，也可自定义名称或
  勾选共用默认会话。`vault_fill` 只在条目自己的通道里填写，别的 `session` 被拒绝为 `wrong_lane`。
- **主机规则：** `vault_fill` 先核对当前页面 URL，只有页面主机与条目站点匹配才填写；不匹配返回
  `host_mismatch`，不解密、不填写。
- **密钥经过哪里：** 密码用 Windows DPAPI（CurrentUser）加密，只在浏览器通道的中继进程里、主机核对与表单
  定位通过后才解密，只经子进程 stdin 管道交给 agent-browser，绝不进命令行、文件、模型回复或设置页。
- **限制：** 以你的 Windows 用户身份运行的程序都能解密保险库（与浏览器自己的密码库同级）；本版本没有主密码。
  保险库文件位于 `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json`，不含密钥。保险库工具只在网页
  通道提供。

## 配置

所有选项都在 **设置 → 插件 → Computer Use** 页面。正常使用不需要任何环境变量；下表“变量”一列是中继在启动
通道时为该设置写入的环境变量——你不需要手动设置。逐项完整参考（英文）见 [docs/3.0.0.md](docs/3.0.0.md)。

**桌面通道**

| 设置 | 默认 | 作用 | 变量 / 参数 |
| --- | --- | --- | --- |
| 像素工具（截图）— `pixelTools` | 开 | 开：`desktop_screenshot` 和浏览器捕获类工具可用。关：所有捕获类工具从列表移除并拒绝调用（`TOOL_DISABLED`）——桌面 `desktop_screenshot`；浏览器 `agent_browser_screenshot`、`agent_browser_record_start`、`agent_browser_diff_screenshot`、`agent_browser_pdf`、`agent_browser_inspect`。下一次调用即生效。 | 中继侧 |
| 真实鼠标和键盘 — `headedDefault` | 关 | 开：桌面 MCP 服务器以 `--headed` 启动（每次调用都可能使用物理输入）。保存即重启桌面通道。 | `--headed` |
| 跟随被驱动窗口 — `overlayDefault` | 开 | 让接管覆盖层框出并显示被驱动的窗口。 | 中继侧 |
| 同一时间一个会话驱动 — `driverLockEnabled` | 开 | 驱动锁，同时覆盖桌面和浏览器两条通道。 | 中继侧 |
| 自定义停止快捷键 — `stopShortcut` | 空 | 像 Esc 一样停止本轮；Esc 始终以 Esc 显示。 | 接管助手 |
| 桌面会话名 — `desktopSession` | 空 | 传给 agent-desktop 的桌面会话名。 | `AGENT_DESKTOP_SESSION` |
| 桌面代理 ID — `desktopAgentId` | 空 | 传给 agent-desktop 的 agent id。 | `AGENT_DESKTOP_AGENT_ID` |
| 写入桌面跟踪文件 — `desktopTrace` | 关 | 在插件控制文件夹写入 agent-desktop `--trace` 文件。 | `--trace <control>\desktop-trace.jsonl` |

**浏览器通道**

| 设置 | 默认 | 作用 | 变量 |
| --- | --- | --- | --- |
| 工具集 — `browserTools`（卡片标题：Arya 可用的工具） | `core,debug,tabs`（82 个浏览器 + 4 个保险库 = 86） | agent-browser 档位（`--tools`）：日常 80、全部 `all` 161、仅核心 36、`core,debug` 76、debug 40、tabs 14、network 9、state 27、react 8、mobile 15、webmcp 4，或任意组合。设置了需要确认的动作时自动加入 `debug`。保存即重启浏览器通道。 | `--tools` |
| 允许的网站 — `browserAllowedDomains` | 空 | 通道允许打开的域名模式，逗号分隔。设置后「记住浏览器会话」暂停。保存即重启浏览器通道。 | `AGENT_BROWSER_ALLOWED_DOMAINS` |
| 记住浏览器会话 — `browserRememberSessions` | 开 | 每条通道按会话名保存并恢复自己的 cookie 和本地存储（打开 / 新标签时 `restore: true`）。允许列表或 CDP 生效时显示为暂停。 | 中继侧 |
| 需要确认的动作 — `browserConfirmActions` | 空 | 被引擎扣留等待确认的策略动作；用 `agent_browser_confirm` 放行或 `agent_browser_deny` 拒绝；60 秒无人应答自动拒绝。自动加入 `debug`。 | `AGENT_BROWSER_CONFIRM_ACTIONS` |
| 显示浏览器窗口 — `browserHeaded` | 关 | 显示浏览器窗口而不是无头运行。同时决定浏览器调用是否显示屏幕提示框与操作浮窗（3.0.1）：关闭时无头浏览器操作走静默租约，不显示任何浮层。 | `AGENT_BROWSER_HEADED=1` |
| 下载文件夹 — `browserDownloadPath` | `<主目录>\Downloads\Arya Computer Use` | 托管下载：每个完成的文件移到 `<文件夹>\<会话>\<文件名>`，磁盘核实后返回真实路径 `arya.path`。留空 = 关闭；CDP 时不使用。 | `AGENT_BROWSER_DOWNLOAD_PATH` |
| 浏览器可执行文件、Chrome 配置文件、默认会话、保存的登录状态、连接到我的浏览器 | 空 | 启动哪个浏览器、复用哪个配置文件、默认会话（`--session`）、状态文件、要附加的 CDP 端点。 | `AGENT_BROWSER_EXECUTABLE_PATH`、`_PROFILE`、`_STATE`、`_CDP` |
| 命名空间、空闲超时、CA 证书、信任系统证书 | 空 / 关 | 隔离、守护进程空闲关闭（`45s`、`30m`、`1h`）、PEM CA 证书、Windows 证书存储。 | `AGENT_BROWSER_NAMESPACE`、`_IDLE_TIMEOUT_MS`、`_CA_CERT`、`_USE_SYSTEM_CA=1` |
| 默认调用超时（毫秒）— `browserDefaultTimeoutMs` | 0（引擎 25 000） | 1 000–30 000；更长的单次等待写在调用参数 `waitTimeoutMs` 上，最多 300 000。 | `AGENT_BROWSER_DEFAULT_TIMEOUT` |
| 最大输出（字符）— `browserMaxOutput` | 0 | 限制浏览器工具返回的字符数；0 = 引擎默认。 | `AGENT_BROWSER_MAX_OUTPUT` |
| 不可信内容边界 — `browserContentBoundaries` | 开 | 用边界标记包住页面内容，让模型分得清页面文字和自己的指令。 | `AGENT_BROWSER_CONTENT_BOUNDARIES=1` |
| 允许本地文件访问 — `browserAllowFileAccess` | 关 | 允许页面加载 `file://` 地址（仅 Chromium）。 | `AGENT_BROWSER_ALLOW_FILE_ACCESS=1` |
| 截图文件夹 / 格式 / JPEG 质量 — `browserScreenshotDir`、`browserScreenshotFormat`、`browserScreenshotQuality` | 空 / 默认 / 0 | 截图保存位置、png 或 jpeg、JPEG 质量 1–100（0 = 引擎默认）。 | `AGENT_BROWSER_SCREENSHOT_DIR`、`_FORMAT`、`_QUALITY` |
| 代理服务器、跳过代理的主机、User-Agent — `browserProxy`、`browserProxyBypass`、`browserUserAgent` | 空 | 代理及绕过列表、通道发送的 User-Agent。 | `AGENT_BROWSER_PROXY`、`_PROXY_BYPASS`、`_USER_AGENT` |
| 动作策略文件 — `browserActionPolicy` | 空 | agent-browser JSON 动作策略文件的绝对路径。 | `AGENT_BROWSER_ACTION_POLICY` |

在 Windows 上中继始终把 `--do-not-de-elevate` 合并进 `AGENT_BROWSER_ARGS`，且从不设置服务器级的
`AGENT_BROWSER_RESTORE`；`agent-browser mcp` 命令行上只收到 `--tools` 和 `--session`。

## 开发

```powershell
npm install          # 或：npm ci
npm run check        # 对所有随包脚本做 node --check
npm test             # 保险库 + 中继 + 活动/接管 + 设置 + 接线测试
npm run verify:package
npm run verify:index # 校验本仓库自己的 index.json
npm pack             # 打出可安装的 tarball
```

`npm test` 使用 Node 自带的测试运行器；DPAPI 相关用例在 Windows 上运行，其他平台跳过。3.0.1 测试套件共
3.0.1 有 **160 个用例**（3.0.0 的 153 个 + 3.0.1 浮层显示控制新增的 7 个）；**3.1.0 有 247 个**（另加 `test/live-hub.test.mjs` 31、`test/approval-prompt-310.test.mjs` 8、`test/rework-310.test.mjs` 11、`test/rework2-310.test.mjs` 13、`test/rework3-310.test.mjs` 10、`test/rework4-310.test.mjs` 14，共 87 个）：新增 `test/downloads.test.mjs`（13：托管工具、扩展名嗅探、安全文件名与重名后缀、信封读取、
三个实测下载场景、同名与文件夹外文件、无新文件时不改动引擎回答、中继端到端、等待钳制、原生下载路径）、
`test/browser-lane-control.test.mjs`（15：工具分类、全部浏览器短名的面板措辞、有头浏览器的可见租约与 `lane: "browser"`、
无头默认（pending 0、indicator false、静默租约）、桌面调用始终可见、调用间切换 `browserHeaded`、`browserCdp` /
`AGENT_BROWSER_HEADED` 视为可见、真实 `TakeoverControl` 静默租约与静默启用、`overlayState`、中英文页面措辞、
Esc 结束浏览器调用、跨通道驱动锁、关闭驱动锁时接管、被拒租约不计数、真实 `TakeoverControl.onStopped` 接线）、
`test/settings-3.0.test.mjs`（7：新默认值、保存时校验、超时上限、确认动作→debug 规则、`laneSettingsChanged`、
环境映射、宿主 schema 与中英文字典且无残留术语）、`test/tool-profiles.test.mjs`（2：实测数量与可选档位、预设
菜单），另有 `test/downloads-live-shapes.test.mjs`（6：来自真实引擎实测的包装信封及改写、忽略引擎自带的 CRX 下载、点击即保存并由之后的等待立即认领、缺 `path` 时中继补全目标、MCP 参数错误立即返回、无扩展名文件补全为 `.pdf`），加上 2.4.x、2.3.x、2.2.x、2.1.0 和 2.0.0 的原有测试。

## 变更日志

见 [CHANGELOG.md](CHANGELOG.md)。**3.0.0** 解锁浏览器和桌面通道：托管下载并在磁盘上核实后返回真实路径；
浏览器默认工具面 `core,debug,tabs`（82 个浏览器工具 + 4 个保险库工具 = 86 个），`all`（161 个）和每个档位都可选并标出实测数量；浏览器调用
纳入接管租约、驱动锁和 Esc 停止；保存通道设置自动重启该通道，另有重启按钮和诚实的回退提示；超时钳制在宿主
上限内（315 000 ms 掐断之内等待最多 300 000 ms，默认超时上限 30 000 ms），在途调用表加上限，桌面通道新增
会话 / agent id / 跟踪，关闭像素工具即拒绝所有捕获类工具，确认动作永远有 confirm/deny 可用；新增十四个旋钮；
设置页重建（五个分页、实时通道状态条、安全设置一览、分组卡片、粘性保存栏、中英文措辞）。

2.0.0 把插件重建为围绕 Vercel MCP 服务器（`agent-desktop mcp` + `agent-browser mcp`）的薄桥。2.1.0 重做
密码保险库界面并把覆盖层绑定到在途的桌面调用。2.2.0 让每个条目自我介绍并在 `vault_list` 描述里列出已保存的
登录。2.3.0 加入可分享的登录指南与备份、agent 提议笔记及审批、每条登录的「记住我」、会话持久化与清除浏览器
数据，并移除幽灵光标。2.3.1 修复设置页空白。2.4.0 给每个已保存的登录独立浏览器通道，并让像素工具默认开启。
2.4.1 修复 Windows 浏览器通道启动。2.4.2 修复保险库对话框的保存按钮。2.4.3 在设置允许的网站时暂停记住
浏览器会话，并把所有浏览器通道设置移到引擎的环境变量。

## 许可

[MIT](LICENSE)。

## 致谢

构建在 Vercel Labs 的 [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) 和
[`agent-browser`](https://github.com/vercel-labs/agent-browser) 之上。插件由 KonnectSuite 维护。
