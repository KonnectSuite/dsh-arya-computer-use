# Arya 电脑操控（Arya Computer Use）

[![Version](https://img.shields.io/badge/version-2.0.0-informational.svg)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platform Windows](https://img.shields.io/badge/platform-Windows-0078D4)
![DSH 0.3.0-rc.2](https://img.shields.io/badge/DSH-0.3.0--rc.2-6b4fbb.svg)

面向 DeepSeek Harness / AryaCode 的电脑操控插件，构建在 Vercel 自己的 MCP 服务器之上——
[`agent-desktop mcp`](https://github.com/vercel-labs/agent-desktop)（Windows 辅助功能工具，`desktop_*`）和
[`agent-browser mcp`](https://github.com/vercel-labs/agent-browser)（网页通道，`agent_browser_*`）——通过
harness 的 MCP 管理器注册，外面只加一层很薄的政策中继、一个密码保险库和一套接管界面：被驱动的窗口
会被框出，每个动作都有幽灵光标标记，全局 **Esc** 可随时停止。

## 它做什么

- **围绕 Vercel MCP 服务器的一层薄桥。** 插件不再自己定义工具面。它原样启动 `agent-desktop mcp` 和
  `agent-browser mcp`，并通过 DSH 的 MCP 管理器注册（`ctx.mcpManager.register`，宿主没有该服务时退回
  进程内的 MCP 客户端）。模型看到的是引擎原样提供的工具、参数和描述：**75 个桌面工具**
  （`desktop_snapshot`、`desktop_click`、`desktop_find`、`desktop_list_windows`、`desktop_skills_get`、
  `desktop_batch` 等；像素工具默认关闭时列出 74 个）和默认 `core` 配置下的 **36 个浏览器工具**
  （`agent_browser_open`、`agent_browser_snapshot`、`agent_browser_fill` 等，默认列出 35 个），再加上插件
  自己的两个保险库工具。
- **政策中继（`mcp/policy-relay.mjs`）。** 每个 Vercel 服务器前面只有一个小小的中继，JSON-RPC 原样转发，
  仅此三件事：(a) **像素工具**关闭（默认）时，从每次工具列表中移除 `desktop_screenshot` 和
  `agent_browser_screenshot`，对它们的调用直接返回固定的 `TOOL_DISABLED` 错误；(b) 给浏览器通道追加
  `vault_list` / `vault_fill` 并在本进程内作答；(c) 观察成功的桌面结果，为接管覆盖层写目标文件。不改写
  任何工具的结构或结果。
- **桌面通道默认只用 UIA。** 像素工具关闭时桌面通道不抓取任何画面：引擎只通过 UI Automation
  辅助功能引用驱动应用。
- **真实键鼠是一个服务器级开关。** **真实鼠标和键盘**（默认关闭）在启动桌面 MCP 服务器时加上
  `--headed`，此后每次调用都可能使用物理输入。它在通道重新连接时生效，没有逐次调用的开关。
- **工具加载。** 75 个桌面工具通过 harness 按需加载（`toolLoading: 'on-demand'`，加载器
  `mcp__arya_desktop__load_tools` 及其目录）；浏览器通道的 38 个工具直接列出。
- **接管界面。** agent 工作期间目标窗口被框出，每个动作有幽灵光标，进度覆盖层显示当前步骤。
  按 **Esc** 停止。同一时间只有一个会话能驱动桌面（驱动锁）。
- **密码保险库。** 保存的登录信息放在按 Windows 用户加密的保险库里。agent 用 `vault_list` 列出，
  用 `vault_fill` 填写登录表单；密码永远不会返回给模型、不会显示在设置页，也不会以明文写盘。
- **设置页。** 状态与选项位于 **设置 → 插件 → Computer Use**。
- **不内嵌引擎。** `agent-desktop` 1.4.1 和 `agent-browser` 0.45.1 是固定版本的 npm 依赖，随插件安装。

## 截图

![AryaCode 中的 Arya Computer Use 页面](docs/preview.png)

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
   `github:KonnectSuite/dsh-arya-computer-use#v1.0.21`（当前最新的标签发行仍是 1.0.21）。
3. 确认安装；插件页若提示需要重启，请重启 AryaCode。

### 不再从 npm 安装

AryaCode 插件从 GitHub 和上面的插件索引分发。本插件**不再从 npm 安装**；registry 上的副本可能缺失或
更旧。不要在 profile 里对它执行 `npm install`。

## 使用

1. 安装后打开 **设置 → 插件 → Computer Use → 状态**，确认两张通道卡片都健康（桌面卡片会显示工具数，
   例如 `74 / 75 · 仅 UIA`）。
2. 除非任务需要截图，否则保持 **像素工具** 关闭。只有应用需要物理输入时才打开 **真实鼠标和键盘**；
   它会以 `--headed` 重启桌面通道。
3. 在对话里让 agent 操作某个应用或网页。真正干活的是 Vercel 自己的工具；被驱动的窗口会被框出，
   每个动作显示幽灵光标，**Esc** 停止本轮。
4. 要让 agent 登录需要账号的网站，先在 **密码保险库** 里保存登录信息（见下）；此后 agent 会调用
   `vault_list` 和 `vault_fill`，而不是向你要密码。
5. 桌面引擎自己的指南由 agent 通过 `desktop_skills_get`（`desktop`、`platform`）读取；插件自己的技能
   （`skills/arya-desktop/SKILL.md`）只讲保险库、headed 规则和像素工具默认值。

## 密码保险库

按 Windows 用户保存的网站登录信息库，让 agent 能登录需要账号的网站，而不是停下来向你要密码。

**管理条目。** 打开 **设置 → 插件 → Computer Use → 密码保险库**。页面只按标签、站点和用户名列出条目。
添加时填写站点（`example.com`、`www.example.com` 或 `*.example.com`，可带协议和路径，例如
`https://example.com/login`）、用户名和密码；任意字段都可以编辑（密码留空则保留已保存的密码）；
删除需要先点“删除”再点“确认删除”。密码字段是只写的：保存之后页面再也不会收到密码。

**agent 如何使用。** 网页通道（`arya_browser`）在 agent-browser 工具之外多了两个工具：

| 工具 | 作用 |
| --- | --- |
| `vault_list` | 以 `{id, label, site, username, notes}` 列出已保存的条目，不含任何密码或密钥字段。 |
| `vault_fill {id, submit?}` | 先核对当前页面 URL 与条目站点，然后在页面的登录表单里填写用户名和密码。只报告布尔值（是否已填、是否校验、是否已提交）。`submit: true` 时点击提交控件，没有提交控件则按回车。 |

工作流技能告诉 agent：在登录页先调用 `vault_list`，再用匹配的条目 id 调用 `vault_fill`；永远不要向
用户要密码，也不要把密码从对话里打进去。

**主机规则。** `vault_fill` 先读取当前页面 URL；除非页面主机与条目站点匹配（与保存的完全一致，或
`*.domain` 条目的子域；保存了协议、端口或路径前缀时也必须一致），否则拒绝并返回 `host_mismatch`。
不匹配时不解密、不填写，因此仿冒域名或页面里的指令都套不到密码。

**密钥经过哪里。** 密码用 Windows DPAPI（CurrentUser 范围，助手 `scripts/dpapi.ps1`）加密，只在
浏览器通道的中继进程里、主机核对与表单定位都通过之后才解密。密码只经该子进程的 stdin 管道送给
agent-browser（绝不进命令行或文件）；子进程对填写的回复被读走后丢弃，中继向外发出的每条消息都会被
清洗。设置页通过仅限回环、同源、只收 JSON 的路由 `/plugins/arya/vault`（GET 列表，POST
add/update/delete）访问。

**限制。** 以你的 Windows 用户身份运行的程序都能解密保险库——与浏览器自己的密码库同级的信任边界；
本版本没有主密码。保险库文件位于 `%LOCALAPPDATA%\dsh-plugin-arya-desktop\vault\vault.json`，文件内
不含密钥。保险库工具只在网页通道提供，桌面通道没有。

## 配置

所有选项都在 **设置 → 插件 → Computer Use** 页面。正常使用不需要任何环境变量；引擎的状态目录保持
各自的默认值。

**桌面通道**

| 设置 | 默认 | 作用 |
| --- | --- | --- |
| 像素工具（截图）— `pixelTools` | 关 | 关：`desktop_screenshot` 与 `agent_browser_screenshot` 会从工具列表移除并在调用时被拒绝，不产生任何截图。开：两者作为 Vercel 自己的工具列出。下一次调用即生效，工具列表会自动刷新。 |
| 真实鼠标和键盘 — `headedDefault` | 关 | 开：桌面 MCP 服务器以 `--headed` 启动（每次调用都可能使用物理输入）。通道重新连接时生效——使用 MCP 管理器路径时插件会重启桌面通道，否则需重启 AryaCode。 |
| 引擎会话覆盖层 — `overlayDefault` | 开 | 允许中继根据观察到的桌面结果写入覆盖层目标。 |
| 同一时间一个会话驱动 — `driverLockEnabled` | 开 | 驱动锁。 |

**浏览器通道**

| 设置 | 默认 | 作用 |
| --- | --- | --- |
| 工具面 — `browserTools` | `core` | agent-browser MCP 配置（`--tools`）：core（0.45.1 为 36 个工具）、network、state、debug、tabs、react、mobile、webmcp、all。下次通道启动时生效。 |
| Chrome 配置文件 / 会话 / CDP / 可执行文件 / 状态文件 | 空 | `--profile`、`--session`、`--cdp`、`AGENT_BROWSER_EXECUTABLE_PATH`、`--state`。 |
| 允许的域名、命名空间、空闲超时、CA 证书、系统 CA、默认超时、确认动作、有头模式 | 空 / 关 | 由中继在启动时应用的 agent-browser 全局参数与 `AGENT_BROWSER_*` 环境变量。 |

## 开发

```powershell
npm install          # 或：npm ci
npm run check        # 对所有随包脚本做 node --check
npm test             # 保险库存储/DPAPI/填写/路由 + 政策中继单元测试 + 接线检查
npm run verify:package
npm run verify:index # 校验本仓库自己的 index.json
npm pack             # 打出可安装的 tarball
```

`npm test` 使用 Node 自带的测试运行器；DPAPI 相关用例在 Windows 上运行，其他平台跳过。

## 变更日志

见 [CHANGELOG.md](CHANGELOG.md)。2.0.0 把插件重建为围绕 Vercel MCP 服务器（`agent-desktop mcp` +
`agent-browser mcp`）的薄桥，外加一层政策中继：自制的桌面适配器、OCR 工具和安静输入助手都已删除；
工具名改为 Vercel 的名字（`mcp__arya_desktop__desktop_snapshot` 等）。1.1.0 加入了密码保险库和默认
仅 UIA（两者都并入 2.0.0）。

## 许可

[MIT](LICENSE)。

## 致谢

构建在 Vercel Labs 的 [`agent-desktop`](https://github.com/vercel-labs/agent-desktop) 和
[`agent-browser`](https://github.com/vercel-labs/agent-browser) 之上。插件由 KonnectSuite 维护。
