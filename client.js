// Browser module: Arya Computer Use settings UI + chat activity rows.
// Derived from dsh-computer-use-win (MIT, Yu-tao-Li) — browser-policy, tool-preset,
// and community sections removed; behavior switches (headed/overlay/driver lock) added.
// 1.0.14 settings redesign: the page is built from the host's own settings kit
// (@deepseek-ai/dsh-client-ui-primitives — SettingsForm, SettingsFormModel, the control
// catalog), so staged drafts, inline field validation, the Overridden tag and the
// revision-fenced write are the host's own and the page carries no feature stylesheet
// (docs/web-styling.md: the primitives catalog is the only channel). Path fields get
// native pickers through ctx.remote.directoryPicker; Status is three one-line lane rows
// read from the host's loopback status route — the two MCP lanes publish facts files
// the route merges. Hosts without the catalog fall back to a plain form over the same
// save ladder, so the chat rows and the settings stay usable either way.
window.__ModuleLoader__.load({
  id: '@aryacode/dsh-plugin-arya-computer-use',
  factory: (require) => {
    const React = require('react'), h = React.createElement;
    const NS = 'aryaComputerUse.settings';
    // The host's own status route (index.js STATUS_PATH). Same-origin, loopback-only,
    // no token — the panel is read-only and the route already refuses non-loopback.
    const STATUS_PATH = '/plugins/arya/status';
    const LANES_PATH = '/plugins/arya/lanes';
    const BROWSER_DATA_PATH = '/plugins/arya/browser';
    // The host's password vault route (index.js VAULT_PATH). Same-origin, loopback-only:
    // GET lists entries (never a password); POST adds, updates or deletes one.
    const VAULT_PATH = '/plugins/arya/vault';
    // The component catalog, as a seed-table module: require resolves it to the host's
    // own singleton when the host ships one (packages/client/web/src/seed.ts), and
    // throws on hosts that do not. The guarded require keeps everything else alive.
    let P = null;
    try { P = require('@deepseek-ai/dsh-client-ui-primitives'); } catch { P = null; }
    const defaults = {
      progressOverlayEnabled: true, progressOverlayMode: 'summary', progressOverlayOpacity: 60,
      progressOverlayWidth: 360, progressOverlayHeight: 240, progressOverlayPosition: 'top-right',
      progressOverlayX: 80, progressOverlayY: 80, progressOverlayLocked: true, progressLockShortcut: '',
      progressPreviewToken: 0, indicatorEnabled: true, 
      remoteIndicatorVisible: true, indicatorText: 'Arya is controlling your computer', pointerLabel: 'Arya', indicatorPosition: 'top',
      indicatorIdleMs: 800, stopShortcut: '', resumeToken: 0, previewToken: 0,
      headedDefault: false, overlayDefault: true, driverLockEnabled: true,
      pixelTools: true, desktopSession: '', desktopAgentId: '', desktopTrace: false,
      browserTools: 'core,debug,tabs', browserProfile: '', browserSession: '', browserStateFile: '', browserCdp: '', browserExecutablePath: '', browserHeaded: false, browserRememberSessions: true,
      browserAllowedDomains: '', browserIdleTimeout: '', browserNamespace: '', browserCaCert: '', browserUseSystemCa: false, browserDefaultTimeoutMs: 0, browserConfirmActions: '',
      browserDownloadPath: '', browserMaxOutput: 0, browserContentBoundaries: true, browserAllowFileAccess: false,
      browserScreenshotDir: '', browserScreenshotFormat: '', browserScreenshotQuality: 0,
      browserProxy: '', browserProxyBypass: '', browserUserAgent: '', browserActionPolicy: '',
      liveViewEnabled: true, snapshotsEnabled: true, snapshotAfterSteps: true, userHoldTimeoutSec: 300, helpTimeoutSec: 180,
    };
    const equal = (left, right) => JSON.stringify(left) === JSON.stringify(right);
    const dictionaries = {
      zh: {
        nav: '电脑操控',
        title: 'Arya 电脑操控',
        pluginDescription: '通过无障碍控件驱动 Windows 应用，接管时显示提示并可用 Esc 停止。',
        openSettings: '打开设置',
        intro: '查看 Arya 何时在操作你的电脑或浏览器，并用 Esc 或自定义快捷键停止。',
        loadingSettings: '正在加载设置',
        notLoaded: '设置尚未加载',
        reloadSettings: '刷新',
        desktopTitle: '桌面应用',
        desktopHint: 'agent-desktop 引擎驱动 Windows 应用的方式：暴露哪些工具、是否允许真实键鼠、以及调用上限等。',
        indicatorTitle: '接管提示',
        indicator: '为应用窗口描边框',
        indicatorHint: '用边框标出 agent 正在操作的窗口，并显示提示条。不会高亮你自己的鼠标。只在桌面调用或可见的浏览器窗口操作时出现；无头浏览器操作不显示。',
        appearance: '提示的更多选项',
        progressAppearance: '浮窗选项',
        advanced: '高级选项',
        text: '提示文字',
        position: '提示位置',
        top: '顶部',
        bottom: '底部',
        delay: '操作后保留提示',
        delayHint: '连续动作保持显示，减少闪烁。200–3000 毫秒。',
        ms: '毫秒',
        cursorLabel: 'Agent 名称',
        cursorLabelHint: '用于虚拟光标标签和进度面板标题，1–16 个字符。',
        remoteVisible: '远程与录屏可见',
        remoteVisibleHint: '让远程桌面、屏幕共享和录屏看到接管提示与浮窗。关闭后请求 Windows 把它们排除在捕获之外。',
        preview: '预览接管提示',
        previewed: '已请求预览；如果之前按 Esc 暂停，请先恢复控制。',
        previewHint: '请先保存更改，再预览屏幕上的实际效果。',
        progressTitle: '操作浮窗',
        progressOverlay: '显示操作浮窗',
        progressOverlayHint: '在屏幕上显示当前步骤、模型的思考与回复。只在桌面操作或显示浏览器窗口的浏览器操作进行时出现；无头浏览器操作不会显示。',
        progressLocked: '锁定浮窗',
        progressLockedHint: '锁定后浮窗不抢焦点、不可拖动；可用快捷键解锁。',
        progressSync: '浮窗位置与大小与接管浮窗同步。',
        openProgress: '显示浮窗',
        progressMode: '浮窗内容',
        progressModeHint: '摘要只显示每个动作的简短一行；原始模型文本会把助手的未整理文本直接画在桌面上。',
        progressModeSummary: '摘要',
        progressModeSource: '原始模型文本',
        progressOpacity: '背景不透明度（%）',
        progressWidth: '宽度（像素）',
        progressHeight: '高度（像素）',
        progressPosition: '浮窗位置',
        progress_topRight: '右上',
        progress_topLeft: '左上',
        progress_bottomRight: '右下',
        progress_bottomLeft: '左下',
        progress_custom: '自定义',
        progressX: 'X 坐标',
        progressY: 'Y 坐标',
        progressShortcut: '浮窗解锁快捷键',
        progressShortcutHint: '按下后临时解锁浮窗以便拖动。留空表示不设置。',
        toolSurfaceTitle: '工具范围',
        pixelTools: '允许 Arya 截图',
        pixelToolsHint: '默认开启。开启时 desktop_screenshot、agent_browser_screenshot 以及浏览器的其他画面捕获工具（录制、截图对比、打印 PDF、检查页面）都会列出并可用。关闭后这些工具全部从工具列表移除并拒绝调用，不再捕获任何画面。下一次调用生效，工具列表会自动刷新。',
        pixelToolsOffTag: '关闭 · 不截屏',
        pixelToolsFactOff: '仅 UIA',
        behaviorTitle: '操作方式',
        headedDefault: '使用真实鼠标和键盘',
        headedDefaultHint: '默认关闭（推荐）：桌面引擎只通过无障碍控件在后台操作，不移动指针、不抢前台。开启后每次桌面调用都可能使用真实键盘和鼠标输入（会移动指针并聚焦窗口）。这是启动开关：保存后桌面通道会自动重启。',
        overlayDefault: '框出 Arya 正在操作的应用',
        overlayDefaultHint: '在被操作的窗口周围描边并显示提示条，状态面板也锚定到它。关闭后 Arya 仍可操作，只是你看不到位置。',
        driverLock: '同一时间只有一个对话在操作',
        driverLockHint: '当一个对话正在操作（桌面或浏览器）时，其他对话的调用会收到 BUSY 提示。关闭后由最近使用的对话自动接管。',
        browserTitle: '浏览器',
        webToolsGroup: '暴露哪些工具',
        webBrowserGroup: '使用哪个浏览器',
        webNetworkGroup: '网络与信任',
        browserTools: '工具集',
        browserToolsHint: '浏览器通道提供哪些 agent-browser 工具档位（0.45.1 实测）：默认「日常」core,debug,tabs = 80 个（增加上传、下载、等待下载、PDF、控制台、页面错误、剪贴板、批量、对比、确认/拒绝、框架切换）；「全部」all = 161 个（另有悬停、拖动、查找、get_html、网络、状态、手机模拟、React）；「核心」core = 36 个。保存后浏览器通道会重启。',
        browserProfile: 'Chrome 配置',
        browserProfileHint: '配置名称（如 Default）或目录路径，让网页通道复用你的登录状态。',
        browserSession: '默认浏览器会话',
        browserSessionHint: '用于不属于任何已保存登录的浏览。每个已保存的登录都有自己的浏览器通道；设为共享会话的条目使用这个会话。',
        browserCdp: '连接我的浏览器',
        browserCdpHint: 'CDP 地址，例如 http://127.0.0.1:9222。用 --remote-debugging-port=9222 启动 Chrome 即可共享已登录的窗口。',
        browserStateFile: '已保存的登录状态',
        browserStateFileHint: '用 agent-browser state save 保存的 JSON 状态文件路径。',
        browserExecutablePath: '浏览器程序路径',
        browserExecutablePathHint: '网页通道自己启动浏览器时使用的可执行文件绝对路径，例如 Edge 的 msedge.exe 路径；留空则由 agent-browser 自行查找系统 Chrome。',
        browserHeaded: '显示浏览器窗口',
        browserHeadedHint: '打开可见的 Chromium 窗口，而不是无头运行。屏幕提示框与操作浮窗只跟随可见的操作，无头浏览器不会显示它们。',
        browserAllowedDomains: '允许的网站',
        browserAllowedDomainsHint: '逗号分隔的域名，Arya 只能打开这些网站（例如 example.com, *.docs.example.com）。留空表示任何网站。设置此项时「记住浏览器会话」会暂停（引擎不允许允许域名与恢复会话同时使用）。',
        browserIdleTimeout: '空闲超时',
        browserIdleTimeoutHint: '守护进程空闲多久后退出，例如 45s、30m、1h；0 表示永不退出。留空为引擎默认 1h。',
        browserNamespace: '命名空间',
        browserNamespaceHint: '隔离守护进程的 socket 与状态目录；不同命名空间互不干扰。字母、数字、下划线和连字符。',
        browserCaCert: '自定义 CA 证书',
        browserCaCertHint: 'PEM 文件绝对路径，让网页通道信任你的内网证书。',
        browserUseSystemCa: '使用系统证书库',
        browserUseSystemCaHint: '除内置根证书外，同时信任 Windows 系统证书库里的根证书。',
        browserDefaultTimeout: '默认调用超时（毫秒）',
        browserDefaultTimeoutHint: '每个浏览器工具调用的默认上限；0 表示用引擎默认的 25000 毫秒。1000–30000（引擎建议默认低于 30 秒）。需要更长的单次等待时在调用里传 waitTimeoutMs，最长 300000 —— 宿主在 315 秒时终止调用。',
        browserConfirmActions: '引擎要求确认的动作（高级）',
        browserConfirmActionsHint: '逗号分隔的 agent-browser 策略动作（例如 eval, download, flow_write:deploy），引擎会先拦下这些动作，直到被确认。这是引擎执行的规则，不是弹出给你的询问：由代理调用 agent_browser_confirm 放行或 agent_browser_deny 拒绝（debug 工具，会自动加入），60 秒无人处理则自动拒绝。',
        browserRestart: '保存后浏览器通道会自动重启，让更改立即生效。',
        stop: '停止与恢复',
        escTitle: '按 Esc 停止操作',
        escAlways: 'Esc 始终可用',
        stopHint: '停止后保持暂停，准备好再恢复。普通鼠标移动不会停止接管。',
        resume: '恢复控制',
        resumed: '已请求恢复；下一次桌面调用继续。',
        resumeHint: '按 Esc 停止后，用这个按钮恢复桌面操作，无需重启。',
        extraStop: '自定义停止方式',
        shortcutHint: '点击“录制快捷键”，再按下想用的按键或组合键，例如 F8 或 Ctrl + Alt + K。保存后生效；恢复默认后仅保留 Esc。',
        record: '录制快捷键',
        rerecord: '重新录制',
        cancelRecord: '取消录制',
        clearShortcut: '恢复默认（Esc）',
        noShortcut: 'Esc（默认）',
        listening: '请按下快捷键…（Esc 取消）',
        listeningCancel: '按 Esc 取消',
        unsupportedKey: '请使用字母、数字、功能键或常用按键，可搭配 Ctrl、Alt、Shift、Win。',
        recordCancelled: '已取消录制',
        recordTimedOut: '录制已超时，请点击按钮重试。',
        save: '保存更改',
        discard: '放弃更改',
        dirty: '有未保存的更改',
        clean: '更改后点击保存',
        saved: '已保存',
        failed: '保存失败',
        unavailable: '当前宿主未提供可写设置，请在本机 DSH 中打开此页面。',
        invalid: '请填写 1–120 字的单行提示文字，并将隐藏延时设为 200–3000 的整数。',
        invalidJoin: '：',
        invalidText: '需为 1–120 个字符的单行文字',
        invalidLabel: '需为 1–16 个字符的单行文字',
        invalidDelay: '需为 200–3000 的整数',
        invalidName: '只能包含字母、数字、连字符和下划线',
        invalidCdp: '需为端口、http(s):// 或 ws(s):// 地址',
        invalidPath: '需为绝对路径（如 C:\\dir 或 /dir）',
        invalidDuration: '需为时长，例如 45s、30m、1h，或 0 表示禁用',
        invalidDomains: '每项需为域名或 *.域名',
        invalidActions: '每项需为策略动作 ID（字母、数字、_:*.-）',
        invalidTimeout: '需为 0 或 1000–30000',
        invalidCallTimeout: '需为 10000–300000',
        invalidLeaseBase: '需为 0 或 100–10000',
        persistFailed: '宿主未确认设置已保存，请刷新后重试。',
        moreInfo: '更多说明',
        statusTitle: '状态',
        statusUnavailable: '状态不可用。',
        statusRefresh: '刷新',
        vaultTitle: '密码保险库',
        vaultIntro: 'Arya 可以在你指定的网站上使用这些已保存的登录信息。密码在这台电脑上加密保存，不会显示给 Arya，也不会显示在这个页面上。',
        vaultHow: '保险库如何工作',
        vaultIntroDetail: '密码在这台电脑上用你的 Windows 账户（DPAPI）加密。Arya 能调用的保险库工具是 vault_list、vault_get、vault_fill 和 vault_learn：vault_list 从不返回密码，vault_fill 会拒绝与保存站点地址不一致的页面。在“供 Arya 使用”里写的内容——何时使用这条登录、如何登录——就是 Arya 挑选登录信息并按你的步骤操作的依据。',
        vaultAddHint: '点击按钮后才会发送。',
        vaultEmpty: '添加一条登录信息，代理就能在需要登录的网站上使用它，而不必向你索要密码。',
        vaultSite: '站点',
        vaultSiteHint: '主机模式：example.com、www.example.com 或 *.example.com；可带协议和路径，例如 https://example.com/login。',
        vaultUsername: '用户名',
        vaultPassword: '密码',
        vaultLabel: '标签',
        vaultNotes: '备注',
        vaultAdd: '添加登录信息',
        vaultEditTitle: '编辑登录信息',
        vaultSave: '保存修改',
        vaultEdit: '编辑',
        vaultCancel: '取消',
        vaultDelete: '删除',
        vaultConfirmDelete: '确认删除',
        vaultPasswordKeep: '留空则保留已保存的密码。',
        vaultSaved: '已保存。',
        vaultDeleted: '已删除。',
        vaultLoaded: '无法连接到密码保险库。',
        vaultBusy: '处理中…',
        vaultSiteMismatch: '请输入站点，例如 example.com。',
        vaultNeedUsername: '请输入用户名。',
        vaultNeedPassword: '请输入密码。',
        vaultCount: '{n} 条已保存的登录信息',
        vaultSearch: '搜索登录信息',
        vaultSearchPlaceholder: '按名称、站点或关键词搜索',
        vaultUntitled: '未命名登录信息',
        vaultHidden: '已隐藏',
        vaultHiddenAria: '密码已隐藏',
        vaultUpdated: '更新于',
        vaultLoading: '正在加载登录信息…',
        vaultEmptyTitle: '还没有保存的登录信息',
        vaultEmptyCta: '添加第一条登录信息',
        vaultNoMatch: '没有匹配“{q}”的登录信息。',
        vaultClearSearch: '清除搜索',
        vaultRetry: '重试',
        vaultShowPassword: '显示密码',
        vaultHidePassword: '隐藏密码',
        vaultAddSub: '保存后密码会被加密，之后不会再显示。',
        vaultEditSub: '密码留空则保留已保存的密码。',
        vaultPasswordHint: '在这台电脑上用你的 Windows 账户加密保存。',
        vaultSaveAdd: '保存登录信息',
        vaultAgentTitle: '供代理使用',
        vaultAgentSub: '可选。代理会读取这些内容来挑选正确的登录信息并按照你的步骤登录。',
        vaultWhenToUse: '何时使用这条登录',
        vaultWhenToUseHint: '供匹配的关键词：它能进入什么，以及你会怎么提它。',
        vaultWhenToUsePh: 'Rockwell 知识库、TechConnect、KB 文章、e300',
        vaultWhenToUseOver: '超出 {n} 个字符（最多 300）',
        vaultWhenToUseLeft: '还剩 {n} 个字符',
        vaultInstructions: '如何登录——写给代理',
        vaultInstructionsHint: '用户名和密码之外的任何步骤。普通登录请留空。',
        vaultInstructionsPh: '输入用户名，点继续，再输入密码。“保持登录”选“否”。Microsoft 可能要求数字匹配——我会在手机上批准。',
        vaultInstrCount: '{n} / 4,000 字符 · {l} / 40 行',
        vaultInstrCharsOver: '请缩短 {n} 个字符（最多 4,000）',
        vaultInstrLinesOver: '请缩短 {n} 行（最多 40 行）',
        vaultGuideChip: '代理指南',
        vaultGuideChipTitle: '写给代理的登录说明——点击查看',
        vaultGuideHead: '如何登录——写给代理',
        vaultSaveFailed: '无法保存这条登录信息——请重试。',
        vaultGuideHasPassword: '登录说明中不能包含密码。',
        vaultWaitingCount: '{m} 条等待批准',
        vaultPendingStrip: '代理的更新等待你的批准',
        vaultReview: '查看',
        vaultReviewAria: '查看代理更新：',
        vaultAgentWritten: '由代理撰写',
        vaultAgentWrittenLong: '由代理撰写',
        vaultAgentWrittenNote: '这些说明是代理登录后写的。请核对，如有不对请修改。',
        vaultAgentCaption: '由代理撰写——有不对的地方请修改或清空。',
        vaultNeedPasswordPill: '未设置密码',
        vaultSetPassword: '设置密码',
        vaultSetPasswordAria: '设置密码：',
        vaultNeedPasswordHint: '在这台电脑上设置密码后即可使用。',
        vaultPasswordNotSetPh: '尚未设置密码——在这里输入密码',
        vaultPasswordNeedsHint: '这条登录信息来自指南，这台电脑上还没有设置密码。留空则保持现状。',
        vaultSavedReady: '已保存。这条登录信息现在可以用了。',
        vaultSavedStillNeeds: '已保存。这条登录信息仍需设置密码。',
        vaultSavedDiscarded: '已保存。代理等待中的更新已作废。',
        vaultImport: '导入指南…',
        vaultImportEmptyCta: '导入指南…',
        vaultEmptyImportHint: '有人分享了指南？导入它，然后设置你自己的密码。',
        vaultImportTitle: '导入登录指南或备份',
        vaultImportSub: '粘贴团队分享的登录指南或备份，或选择对方发来的文件。它会添加登录信息和给代理的说明。从不包含密码。',
        vaultImportInputLabel: '指南或备份，或文件',
        vaultImportPlaceholder: '在这里粘贴指南或备份…',
        vaultImportChoose: '选择文件…',
        vaultImportChooseAnother: '选择其他文件…',
        vaultImportFile: '文件：{f}',
        vaultImportTooBig: '该文件太大（指南或备份最大 2 MB）。',
        vaultImportReady: '指南可以导入了。',
        vaultImportWillAdd: '这份指南将添加',
        vaultImportNoPassword: '不包含密码。添加后，你需要在这台电脑上设置自己的密码。',
        vaultImportClash: '你已经有一条名为“{l}”的登录信息。这会再添加一条。',
        vaultImportAdd: '添加登录',
        vaultImportAdding: '正在添加…',
        vaultImportDifferent: '换一份指南',
        vaultImportAddFailed: '无法添加这份指南——请重试。',
        vaultImported: '已添加登录指南。在这台电脑上设置密码后即可使用。',
        vaultImportInstrAria: '如何登录——指南预览',
        vaultExport: '导出指南…',
        vaultExportAria: '导出登录指南：',
        vaultExportTitle: '导出这条登录指南',
        vaultExportSub: '对方在自己的电脑上导入这份指南，并输入自己的密码。',
        vaultExportSecure: '不包含密码。你的密码留在本机。',
        vaultExportWhat: '将分享的内容',
        vaultExportInstrAria: '如何登录——给代理的预览',
        vaultExportAgentNote: '由代理撰写——分享前请核对。',
        vaultExportPendingNote: '有一项代理更新等待批准，不包含在这份指南里。',
        vaultExportNoNotes: '这条登录信息还没有代理说明。指南只包含标签、站点和用户名。',
        vaultExportEditLogin: '编辑登录信息',
        vaultExportCopy: '复制指南',
        vaultExportCopiedBtn: '已复制',
        vaultExportSave: '保存为文件…',
        vaultExportCopied: '已复制指南。把它粘贴给对方——其中不含密码。',
        vaultExportCopyFailed: '无法自动复制。请选中预览文字手动复制，或改为保存文件。',
        vaultExportSaved: '已保存 {f}——不含密码。',
        vaultExportSaveFailed: '无法保存文件——请重试。',
        vaultExportFailed: '无法生成这份登录指南——请重试。',
        vaultExportAll: '导出全部指南…',
        vaultExportAllAria: '导出全部登录指南',
        vaultExportAllTitle: '导出全部登录指南',
        vaultExportAllSub: '给代理用的所有登录信息的备份——请妥善保存，或与团队分享。',
        vaultExportAllSecure: '不包含任何密码。密码留在本机。',
        vaultExportAllWhat: '文件里会有哪些登录',
        vaultExportAllCount: '{n} 条登录——不含密码',
        vaultExportAllCountOne: '1 条登录——不含密码',
        vaultExportAllCopy: '复制备份',
        vaultExportAllCopiedBtn: '已复制',
        vaultExportAllSave: '另存为文件…',
        vaultExportAllCopied: '已复制备份。可以发给团队——不含任何密码。',
        vaultExportAllSaved: '已保存 {f}——不含任何密码。',
        vaultExportAllFailed: '无法生成备份——请重试。',
        vaultInventoryHeading: '这个备份里有 {n} 条登录',
        vaultInventoryHeadingOne: '这个备份里有 1 条登录',
        vaultInventoryNew: '{n} 条新登录——将被添加。每条都需要在这台电脑上设置自己的密码。',
        vaultInventoryNewOne: '1 条新登录——将被添加。需要在这台电脑上为它设置密码。',
        vaultInventorySkipped: '{n} 条已在你的保险库中——已跳过。',
        vaultInventoryRefused: '{n} 条无法导入：',
        vaultInventoryItem: '第 {n} 项',
        vaultInventoryAdd: '添加 {n} 条登录',
        vaultInventoryAddOne: '添加 1 条登录',
        vaultInventoryNothingNew: '没有新的可添加',
        vaultInventoryAdded: '已添加 {n} 条，跳过 {m} 条（已在你的保险库中），拒绝 {k} 条。',
        vaultInventoryAddFailed: '无法添加这个备份——请重试。',
        vaultInventoryNoPassword: '不含密码。每添加一条登录，都需要在这台电脑上设置自己的密码。',
        vaultInventoryReady: '备份可以导入了。',
        vaultClose: '关闭',
        vaultCloseSheet: '关闭',
        vaultNotSet: '未设置',
        vaultApproveTitle: '批准登录指南更新？',
        vaultApproveIntro: '代理想更新这条登录信息的说明。在你批准之前不会有任何更改。',
        vaultNoChange: '无更改',
        vaultNow: '现在',
        vaultProposedByAgent: '代理提议',
        vaultWillClear: '未设置——这将清空该字段',
        vaultApprove: '批准更新',
        vaultApproving: '正在批准…',
        vaultReject: '拒绝',
        vaultApproveFoot: '你可以关闭它稍后再决定；更新会留在保险库里等待。',
        vaultApproved: '更新已批准。代理的说明已保存到“{l}”。',
        vaultRejected: '更新已拒绝。“{l}”没有任何更改。',
        vaultProposalExpired: '这项更新已过期，没有任何更改。',
        vaultProposalGone: '那项更新已不再等待批准。',
        vaultDecideFailed: '无法保存该决定——请重试。',
        vaultGuidePendingLine: '代理提议了新的说明，正等待你的批准。',
        vaultRememberMe: '记住我',
        vaultRememberLabel: '记住我',
        vaultRememberHelp: '告诉代理登录时是否勾选网站的“记住我”选项。未设置表示由代理自行决定。',
        vaultRememberUnset: '未设置',
        vaultRememberYes: '是 — 勾选记住我',
        vaultRememberNo: '否 — 不要勾选',
        vaultRememberMarkYes: '记住我：是',
        vaultRememberMarkNo: '记住我：否',
        vaultRememberClears: '未设置 — 将清除该设置',
        vaultLaneLabel: '浏览器通道',
        vaultLaneHint: '每条登录都在自己的浏览器通道里保存 Cookie。留空即自动使用自己的通道（见占位符）；在两条登录上填同一个名字即可共用一个通道。',
        vaultLaneShared: '改用共享的浏览器会话（不单独占用通道）',
        vaultLaneBad: '通道名只能包含字母、数字、连字符和下划线（最多 64 个），且不能以 omb- 或 bot- 开头。',
        vaultLaneSharedName: '共享会话（{name}）',
        browserRememberSessions: '记住浏览器会话',
        browserRememberSessionsHint: '在会话之间保持登录：每个浏览器通道（每个已保存的登录都有自己的通道）在本机保存 Cookie 和本地存储。设置了「允许的网站」或通过 CDP 附加到自己的浏览器时会暂停。清除浏览器数据会让所有记住的通道退出登录。',
        browserRememberSessionsCaption: '在会话之间保持登录——每个浏览器通道在本机保存自己的 Cookie 和本地存储。',
        browserClearData: '清除浏览器数据',
        browserClearTitle: '清除浏览器数据？',
        browserClearText: '代理自己的浏览器中记住的每个浏览器通道都会被退出登录。密码库中的登录信息不受影响。',
        browserClearConfirm: '清除',
        browserClearCancel: '取消',
        browserClearDone: '浏览器数据已清除。',
        browserClearFailed: '无法清除浏览器数据——请重试。',
        browserClearHint: '关闭代理的所有浏览器通道，并删除它们在这台电脑上记住的 Cookie 和本地存储。密码库中保存的登录信息不受影响。',
        browserClearNone: '目前没有可清除的数据。',
        browserClearAttached: '网页通道正在使用你自己的浏览器，它的 Cookie 留在那个浏览器里。',
        browserClearUnavailable: '无法检查浏览器保存的数据。',
        browserClearChecking: '正在检查…',
        browserClearBusy: '正在清除…',
        statusLaneBrowser: '浏览器通道',
        statusLaneDesktop: '桌面通道',
        statusLaneSession: '本次会话',
        statusEngine: '引擎',
        statusNative: '原生程序',
        statusNativeMode: '解析方式',
        statusProfile: '工具集',
        statusStrip: '精简',
        statusTools: '暴露的工具',
        statusPreset: '预设',
        statusMount: 'MCP 挂载',
        statusMounted: '已挂载',
        statusNotMounted: '未挂载',
        statusTakeover: '接管',
        statusTakeoverRunning: '正在接管',
        statusTakeoverPaused: '已暂停',
        statusTakeoverIdle: '空闲',
        statusElevation: '权限',
        elevatedYes: '已管理员提权',
        elevatedNo: '未提权（需以管理员身份重启 AryaCode）',
        elevatedUnknown: '未知',
        statusLease: '驱动锁目录',
        leaseYes: '已安装',
        leaseNo: '缺失（以管理员身份启动 AryaCode 后会自动创建）',
        statusEngines: '引擎自检',
        engineOk: '正常',
        engineMissing: '缺失',
        statusDriver: '当前驱动者',
        statusNone: '无',
        statusMode: { packagebin: '随包二进制', platformpackage: '平台包', shim: 'JS 兜底', downloaded: '已下载' },
        see: '查看了屏幕',
        read: '读取了界面控件',
        windows: '查看了打开的窗口',
        findControl: '查找了界面控件',
        clickAction: '点击了目标',
        valueAction: '填写了控件内容',
        typeAction: '输入了文本',
        keyAction: '发送了按键',
        scrollAction: '滚动了页面',
        waitAction: '等待了界面响应',
        launchAction: '请求启动应用',
        toolsAction: '查看了工具配置',
        working: '正在操作…',
        completed: '已完成',
        failedAction: '未完成',
        stoppedAction: '已停止',
        seriesTitle: '本轮桌面操作',
        sentOnly: '操作已发送，效果待确认',
        showDetails: '查看步骤和截图',
        seriesCount: '步操作',
        stepError: '操作失败',
        and: '，并',
        toggleControl: '切换了控件',
        expandControl: '展开了控件分组',
        scrollTo: '滚动到了目标',
        chooseOption: '选择了选项',
        focusTarget: '聚焦了目标',
        clearField: '清空了控件',
        dialogSurfaces: '查看了对话框与菜单',
        restoreWin: '还原了最小化窗口',
        hoverAction: '悬停在控件上',
        dragAction: '拖动了控件',
        pointerAction: '操作了指针',
        closeApp: '关闭了应用',
        windowAction: '移动或调整了窗口',
        notificationsAction: '查看了通知',
        clipboardAction: '操作了剪贴板',
        statusAction: '查看了引擎状态',
        guideAction: '查看了引擎指南',
        sessionAction: '管理了引擎会话',
        overlayAction: '更改了引擎覆盖层',
        traceAction: '使用了引擎跟踪',
        sandboxAction: '使用了引擎沙箱',
        dialogPage: '处理了浏览器对话框',
        openPage: '打开了网页',
        readPage: '读取了网页',
        lookPage: '查看了网页',
        clickPage: '点击了网页元素',
        typePage: '在网页中输入',
        keyPage: '发送了按键',
        shotPage: '截取了网页',
        evalPage: '执行了页面脚本',
        tabsPage: '管理了标签页',
        closePage: '关闭了浏览器',
        waitPage: '等待网页响应',
        infoPage: '读取了页面信息',
        scrollPage: '滚动了网页',
        navPage: '导航到新地址',
        selectPage: '选择了选项',
        togglePage: '切换了页面控件',
        flowRun: '运行了已保存的流程',
        flowSave: '保存了网页流程',
        flowInspect: '查看了网页流程',
        browse: '选择文件夹…',
        chooseFile: '选择文件…',
        noFiles: '该文件夹中没有匹配的文件',
        detectedBrowsers: '检测到的浏览器',
        noDetectedBrowsers: '未检测到浏览器，请手动选择文件',
        technical: '技术详情',
        copy: '复制',
        copied: '已复制',
        truncatedAt: '内容已截断至',
        readOnly: '只读',
        saveSaving: '正在保存…',
        overridden: '已覆盖',
        reset: '恢复默认',
        invalidValue: '值无效',
        invalidRange: '需为范围内的整数',
        invalidChord: '需为按键或组合键，例如 F8 或 Ctrl+Alt+K',
        toolsUnit: '个工具',
        cardEngineSession: '引擎会话',
        cardCallLimits: '调用限制',
        cardStopResume: '停止与恢复',
        cardIndicator: '指示器',
        cardOverlay: '覆盖层',
        cardGeometry: '位置与尺寸',
        cardLaunch: '启动方式',
        cardNetworkPolicy: '网络与策略',
        cardToolSurface: '工具面板',
        factEngine: '引擎',
        factProfile: '工具档案',
        factNative: '原生二进制',
        factTools: '工具',
        factCeiling: '单次上限',
        factRetry: '重试基数',
        factState: '状态',
        lookTitle: '屏幕提示与面板',
        lookTruth: '提示框和操作浮窗只在你能看到的工作进行时出现：桌面调用，以及显示了浏览器窗口（或连接到你自己浏览器）的浏览器调用。无头浏览器操作不会显示它们。',
        pixelToolsCaption: '默认开启：截图可能包含屏幕上的任何可见内容。关闭：不进行任何屏幕、页面或视频捕获。',
        headedDefaultCaption: '关闭：仅后台控件操作。开启：指针会真实移动，窗口会获得焦点。',
        driverLockCaption: '同时覆盖桌面应用和浏览器。',
        browserToolsSummary: '日常 = 核心 + 调试 + 标签页（80 个浏览器工具），覆盖下载、上传、控制台、剪贴板、标签页和框架。全部（161 个浏览器工具）另有悬停、拖动、查找、get_html/value/attr，以及网络、状态、手机模拟和 React 档位。只要核心 + 调试、不要标签页档位，是 76 个。',
        toolsCostNote: '档位越大，每次请求附带的工具说明越多（日常约 1.6 万 token，全部约 2.7 万）。',
        toolsPresetEveryday: '日常（推荐）',
        toolsPresetAll: '全部',
        toolsPresetCore: '仅核心',
        toolsPresetCoreDebug: '核心 + 调试',
        toolsPresetDebug: '仅调试',
        toolsPresetTabs: '仅标签页',
        toolsPresetNetwork: '仅网络',
        toolsPresetState: '仅保存的状态',
        toolsPresetReact: '仅 React 检查',
        toolsPresetMobile: '仅移动设备',
        toolsPresetWebmcp: '仅 WebMCP',
        toolsSplit: '{b} 个浏览器 + {v} 个保险库 = {t} 个工具',
        toolsNowLine: '现在向 Arya 列出的工具：{p} — {c}。',
        readyNotElevated: '就绪（未提权）',
        browserRememberPausedDomains: '已暂停——设置了「允许的网站」时不可用（引擎不允许恢复会话与网站允许列表同时使用）。',
        browserRememberPausedCdp: '已暂停——通过 CDP 附加的浏览器保留自己的登录状态。',
        browserDownloadPath: '下载文件夹',
        browserDownloadPathHint: '浏览器通道把文件下载到这里。每个完成的下载会移动到其中的按会话分的子文件夹，在磁盘上核实后，把真实路径放进工具结果返回给 Arya。留空表示关闭托管下载。通过 CDP 附加到自己的浏览器时不使用。',
        browserDownloadPathCaption: '默认：下载\\Arya Computer Use。文件放在以浏览器会话命名的子文件夹里。',
        cardAtGlance: '安全设置一览',
        cardDesktopBehavior: 'Arya 如何操作桌面应用',
        cardScreenshots: '屏幕捕获',
        cardDesktopAdvanced: '桌面高级选项',
        cardBrowserSafety: '安全与限制',
        cardBrowserBasics: '浏览器行为',
        cardBrowserTools: 'Arya 可用的工具',
        cardBrowserAdvanced: '浏览器高级选项',
        safetyScreenshots: '截图',
        safetyMouse: '真实键鼠',
        safetyOneDriver: '同一时间一个对话',
        safetySites: '允许的网站',
        safetyHolds: '引擎拦截',
        safetyTools: '浏览器工具',
        safetyOn: '开',
        safetyOff: '关',
        safetyAny: '任意',
        safetyListed: '仅列表内',
        safetyNone: '无',
        safetySome: '有',
        safetyReady: '就绪',
        notConnected: '尚未连接',
        stoppedChip: '已停止——恢复后 Arya 才能继续操作',
        shortcutDefault: '默认',
        restartBrowser: '重启浏览器通道',
        restartDesktop: '重启桌面通道',
        restarting: '正在重启…',
        restarted: '通道已重启。',
        restartFailed: '无法重启通道',
        restartHint: '保存需要通道重启才能生效的设置时，会自动重启该通道。',
        restartFallbackNote: '请重启 AryaCode 以使通道设置生效（当前宿主不支持自动重启）。',
        desktopSession: '桌面会话名称',
        desktopSessionHint: '桌面引擎会话的可选名称（AGENT_DESKTOP_SESSION）。留空用引擎默认值。字母、数字、连字符和下划线。',
        desktopAgentId: '桌面代理 ID',
        desktopAgentIdHint: '桌面引擎写入跟踪记录的可选 ID（AGENT_DESKTOP_AGENT_ID）。',
        desktopTrace: '写入桌面跟踪文件',
        desktopTraceHint: '把桌面引擎的每一步记录到插件控制目录下的 desktop-trace.jsonl，用于排查失败的运行。',
        browserMaxOutput: '单次最大输出（字符）',
        browserMaxOutputHint: '限制浏览器工具返回的文本长度（AGENT_BROWSER_MAX_OUTPUT）。0 表示引擎默认。页面特别大时有用。',
        browserContentBoundaries: '将页面内容标为不可信',
        browserContentBoundariesHint: '用边界标记包住来自网页的内容，让模型能区分页面内容和自己的指令（AGENT_BROWSER_CONTENT_BOUNDARIES）。建议保持开启。',
        browserAllowFileAccess: '允许本地文件地址',
        browserAllowFileAccessHint: '允许页面在浏览器通道中加载 file:// 地址（AGENT_BROWSER_ALLOW_FILE_ACCESS）。默认关闭；仅 Chromium。',
        browserScreenshotDir: '截图文件夹',
        browserScreenshotDirHint: '浏览器截图的默认文件夹（AGENT_BROWSER_SCREENSHOT_DIR）。留空为引擎默认。',
        browserScreenshotFormat: '截图格式',
        browserScreenshotFormatHint: '浏览器截图的默认图片格式（AGENT_BROWSER_SCREENSHOT_FORMAT）。',
        formatDefault: '默认',
        browserScreenshotQuality: '截图 JPEG 质量',
        browserScreenshotQualityHint: '默认 JPEG 质量 1–100（AGENT_BROWSER_SCREENSHOT_QUALITY）。0 表示引擎默认。',
        browserProxy: '代理服务器',
        browserProxyHint: '浏览器通道使用的代理（AGENT_BROWSER_PROXY），例如 http://127.0.0.1:8080。',
        browserProxyBypass: '不走代理的主机',
        browserProxyBypassHint: '逗号分隔的直接连接主机（AGENT_BROWSER_PROXY_BYPASS）。',
        browserUserAgent: '自定义 User-Agent',
        browserUserAgentHint: '浏览器通道发送的 User-Agent（AGENT_BROWSER_USER_AGENT）。留空用浏览器自己的。',
        browserActionPolicy: '动作策略文件',
        browserActionPolicyHint: 'agent-browser JSON 动作策略文件的绝对路径（AGENT_BROWSER_ACTION_POLICY）。',
        liveViewEnabledLabel: '实时视图（聊天内）', liveViewEnabledHint: '在聊天中实时显示浏览器：仅本机的同源画面流，带“Take control”和“Hand back to Arya”。关闭后浏览器步骤不再显示实时卡片，只保留截图。',
        snapshotsEnabledLabel: '页面截图', snapshotsEnabledHint: '在页面变化的步骤之后、请求帮助之前、审批和提问时显示页面截图。关闭后所有截图卡片消失（只留文字），不写任何截图；只要“实时视图”和截图开着，实时画面照常运行。',
        snapshotAfterStepsLabel: '每一步都截图', snapshotAfterStepsHint: '浏览器每一步改变页面后都截一张图（画面没变时不重复，最快每 2 秒一张）。',
        userHoldTimeoutSecLabel: '无操作后交还（秒）', userHoldTimeoutSecHint: '你接管浏览器时，多少秒没有操作就交还给 Arya（15–1800）。',
        cardLiveView: '实时视图、截图与接管',
        helpTimeoutSecLabel: '请求帮助的等待时间（秒）', helpTimeoutSecHint: '请求帮助最多等你多久（30–240）。没有回答绝不算同意。',
        indicatorCaption: '关闭后 Arya 仍可操作，只是你看不到位置。',
        uploadPage: '上传了文件到网页',
        downloadPage: '下载了文件',
        waitDownloadPage: '等待了下载完成',
        pdfPage: '将网页保存为 PDF',
        consolePage: '读取了浏览器控制台',
        errorsPage: '读取了页面错误',
        clipboardPage: '使用了剪贴板',
        batchPage: '批量执行了网页操作',
        diffPage: '比较了页面状态',
        findPage: '查找了网页元素',
        hoverPage: '悬停在网页上',
        dragPage: '在网页中拖动',
        confirmPage: '确认或拒绝了被拦下的动作',
        inspectPage: '检查了网页',
        statePage: '管理了站点数据',
        devicePage: '更改了页面模拟',
        recordPage: '录制了网页',
        tracePage: '使用了页面跟踪',
      },
      en: {
        nav: 'Computer Use',
        title: 'Arya Computer Use',
        pluginDescription: 'Drives Windows apps through accessibility controls, shows a takeover indicator, and stops on Esc.',
        openSettings: 'Open settings',
        intro: 'See when Arya is controlling your computer or browser, and stop it with Esc or your own shortcut.',
        loadingSettings: 'Loading settings',
        notLoaded: 'Settings are not loaded',
        reloadSettings: 'Reload',
        desktopTitle: 'Desktop apps',
        desktopHint: 'How the agent-desktop engine drives Windows apps: which tools are exposed, whether real input is allowed, and the call limits.',
        indicatorTitle: 'Takeover indicator',
        indicator: 'Frame the app window',
        indicatorHint: 'A rim marks the window the agent is driving, with a banner. Your own pointer is never highlighted. Only desktop calls and a visible browser window are framed — headless browser work is invisible and shows no overlay.',
        appearance: 'More indicator options',
        progressAppearance: 'Overlay options',
        advanced: 'Advanced options',
        text: 'Banner text',
        position: 'Banner position',
        top: 'Top',
        bottom: 'Bottom',
        delay: 'Keep visible after an action',
        delayHint: 'Stay visible between consecutive actions. 200–3000 milliseconds.',
        ms: 'ms',
        cursorLabel: 'Agent name',
        cursorLabelHint: 'Shown in the progress panel header. 1–16 characters.',
        remoteVisible: 'Visible in remote sessions and recordings',
        remoteVisibleHint: 'Show the takeover indicator and overlay in remote access, screen sharing and recordings; turning it off asks Windows to exclude them from capture.',
        preview: 'Preview indicator',
        previewed: 'Preview requested; resume first if you previously stopped with Esc.',
        previewHint: 'Save changes before previewing the actual screen indicator.',
        progressTitle: 'Progress overlay',
        progressOverlay: 'Show the progress overlay',
        progressOverlayHint: 'Show the current step, reasoning and replies on screen. Appears only while desktop work or a visible browser window is running; headless browser work stays off screen.',
        progressLocked: 'Lock the overlay',
        progressLockedHint: 'A locked overlay never steals focus and cannot be dragged; a shortcut unlocks it.',
        progressSync: 'Overlay size and position stay in sync with the takeover overlay.',
        openProgress: 'Show overlay',
        progressMode: 'Overlay content',
        progressModeHint: 'Summary shows one short action line per step. Raw model text paints the assistant\'s unprocessed text stream on your desktop.',
        progressModeSummary: 'Summary',
        progressModeSource: 'Raw model text',
        progressOpacity: 'Background opacity (%)',
        progressWidth: 'Width (px)',
        progressHeight: 'Height (px)',
        progressPosition: 'Overlay position',
        progress_topRight: 'Top right',
        progress_topLeft: 'Top left',
        progress_bottomRight: 'Bottom right',
        progress_bottomLeft: 'Bottom left',
        progress_custom: 'Custom',
        progressX: 'X coordinate',
        progressY: 'Y coordinate',
        progressShortcut: 'Overlay unlock shortcut',
        progressShortcutHint: 'Press to temporarily unlock the overlay so you can drag it. Empty means none.',
        toolSurfaceTitle: 'Tool surface',
        pixelTools: 'Let Arya take screenshots',
        pixelToolsHint: 'On by default. On: desktop_screenshot, agent_browser_screenshot and the browser\'s other capture tools (recording, screenshot diff, PDF print, page inspection) are listed and work like Vercel\'s other tools. Off: every one of them is dropped from the tool lists and refused on call, so nothing is captured. Applies to the next call; the tool list refreshes by itself.',
        pixelToolsOffTag: 'Off · no screenshots',
        pixelToolsFactOff: 'UIA only',
        behaviorTitle: 'Control style',
        headedDefault: 'Use the real mouse and keyboard',
        headedDefaultHint: 'Off (recommended): the desktop engine works through accessibility controls in the background, without moving the pointer or taking the foreground. On: it may use real keyboard and mouse input (moves the pointer and focuses the target window) for every desktop call. This is a start-up switch: the desktop lane restarts when you save.',
        overlayDefault: 'Outline the app Arya is working in',
        overlayDefaultHint: 'Draws a rim and banner around the window being driven, and anchors the status panel to it. Off: Arya can still act — you just will not see where.',
        driverLock: 'One conversation drives at a time',
        driverLockHint: 'While one conversation is driving — desktop OR browser — calls from other conversations receive a BUSY notice. Turn off to let the most recent conversation take over automatically.',
        browserTitle: 'Browser',
        webToolsGroup: 'Which tools',
        webBrowserGroup: 'Which browser',
        webNetworkGroup: 'Network and trust',
        browserTools: 'Tool set',
        browserToolsHint: 'Which agent-browser tool profiles the browser lane serves (measured on 0.45.1): Everyday core,debug,tabs = 80 tools (adds upload, download, wait_for_download, pdf, console, errors, clipboard, batch, diff, confirm/deny, frame switching); Everything all = 161 tools (also hover, drag, find, get_html, network, state, mobile, react); Core = 36. Saving restarts the browser lane.',
        browserProfile: 'Chrome profile',
        browserProfileHint: 'A profile name such as Default, or a directory path, so the web lane reuses your sign-ins.',
        browserSession: 'Default browser session',
        browserSessionHint: 'The browser session for browsing that is not a saved sign-in. Every saved sign-in has its own browser lane; an entry set to the shared session uses this one.',
        browserCdp: 'Connect to my browser',
        browserCdpHint: 'A CDP endpoint such as http://127.0.0.1:9222. Start Chrome with --remote-debugging-port=9222 to share a signed-in window.',
        browserStateFile: 'Saved sign-in state',
        browserStateFileHint: 'Path to a JSON state file written by agent-browser state save.',
        browserExecutablePath: 'Browser executable path',
        browserExecutablePathHint: 'Absolute path to the executable the web lane launches when it starts its own browser, for example the Edge msedge.exe path. Leave empty to let agent-browser find system Chrome.',
        browserHeaded: 'Show the browser window',
        browserHeadedHint: 'Open a visible Chromium window instead of running headless. The on-screen indicator and progress panel follow only visible work, so a headless browser never shows them.',
        browserAllowedDomains: 'Allowed websites',
        browserAllowedDomainsHint: 'Comma-separated domains Arya may open (for example example.com, *.docs.example.com). Empty = any website. While this is set, Remember browser sessions is paused (the engine cannot restore a saved session together with an allowlist).',
        browserIdleTimeout: 'Idle timeout',
        browserIdleTimeoutHint: 'How long the daemon may sit idle before exiting, for example 45s, 30m, 1h; 0 never exits. Empty is the engine default of 1h.',
        browserNamespace: 'Namespace',
        browserNamespaceHint: 'Isolates the daemon sockets and state directories; namespaces never touch each other. Letters, numbers, hyphens and underscores.',
        browserCaCert: 'Custom CA certificate',
        browserCaCertHint: 'Absolute path to a PEM file, so the web lane trusts your internal certificates.',
        browserUseSystemCa: 'Trust the system certificate store',
        browserUseSystemCaHint: 'Also trust the roots in the Windows system certificate store, not only the built-in ones.',
        browserDefaultTimeout: 'Default call timeout (ms)',
        browserDefaultTimeoutHint: 'Default limit for each browser tool call; 0 = the engine\'s own default of 25000 ms. 1000–30000 (the engine recommends a default under 30 s). A single longer wait goes on the call as waitTimeoutMs, up to 300000 — the host stops any call at 315 s.',
        browserConfirmActions: 'Engine holds for confirmation (advanced)',
        browserConfirmActionsHint: 'Comma-separated agent-browser policy actions (for example eval, download, flow_write:deploy) that the browser engine refuses until they are confirmed. This is enforced by the engine, not a prompt to you: the agent answers with agent_browser_confirm or agent_browser_deny (debug tools, added automatically), and an unanswered hold is auto-denied after 60 s.',
        browserRestart: 'Saving restarts the browser lane so the changes apply now.',
        stop: 'Stop and resume',
        escTitle: 'Press Esc to stop',
        escAlways: 'Esc always works',
        stopHint: 'Control stays paused until you resume. Ordinary mouse movement does not stop it.',
        resume: 'Resume control',
        resumed: 'Resume requested; the next desktop call continues.',
        resumeHint: 'After a stop with Esc, resume desktop control without restarting anything.',
        extraStop: 'Custom stop shortcut',
        shortcutHint: 'Click Record shortcut, then press a key or combination, such as F8 or Ctrl + Alt + K. Save to apply. Restoring the default keeps only Esc.',
        record: 'Record shortcut',
        rerecord: 'Record again',
        cancelRecord: 'Cancel recording',
        clearShortcut: 'Restore default (Esc)',
        noShortcut: 'Esc (default)',
        listening: 'Press your shortcut… (Esc to cancel)',
        listeningCancel: 'Press Esc to cancel',
        unsupportedKey: 'Use a letter, number, function key or common key, optionally with Ctrl, Alt, Shift or Win.',
        recordCancelled: 'Recording cancelled',
        recordTimedOut: 'Recording timed out. Click the button to try again.',
        save: 'Save changes',
        discard: 'Discard changes',
        dirty: 'Unsaved changes',
        clean: 'Save after making changes',
        saved: 'Saved',
        failed: 'Save failed',
        unavailable: 'Writable settings are unavailable. Open this page in your local DSH host.',
        invalid: 'Use 1–120 characters on one line and an integer hide delay between 200 and 3000.',
        invalidJoin: ': ',
        invalidText: 'needs 1–120 characters on one line',
        invalidLabel: 'needs 1–16 characters on one line',
        invalidDelay: 'needs an integer between 200 and 3000',
        invalidName: 'may only contain letters, numbers, hyphens and underscores',
        invalidCdp: 'must be a port, an http(s):// URL or a ws(s):// URL',
        invalidPath: 'must be an absolute path (like C:\\dir or /dir)',
        invalidDuration: 'must be a duration such as 45s, 30m or 1h, or 0 to disable',
        invalidDomains: 'each entry must be a domain or *.domain',
        invalidActions: 'each entry must be a policy action id (letters, digits, _:*.-)',
        invalidTimeout: 'must be 0 or between 1000 and 30000',
        invalidCallTimeout: 'must be between 10000 and 300000',
        invalidLeaseBase: 'must be 0 or between 100 and 10000',
        persistFailed: 'The host did not confirm the saved settings. Refresh and retry.',
        moreInfo: 'More information',
        statusTitle: 'Status',
        statusUnavailable: 'Status unavailable.',
        statusRefresh: 'Refresh',
        vaultTitle: 'Password vault',
        vaultIntro: 'Saved sign-ins Arya may use on the sites you name. Passwords are scrambled on this PC and never shown to Arya or to this page.',
        vaultHow: 'How the vault works',
        vaultIntroDetail: 'Passwords are encrypted on this PC with your Windows account (DPAPI). The vault tools Arya can call are vault_list, vault_get, vault_fill and vault_learn: vault_list never returns a password, and vault_fill refuses any page whose address does not match the site the sign-in is for. What you write under \"For your agent\" - when to use the login and how to sign in - is what Arya reads to pick the right login and follow your steps.',
        vaultAddHint: 'Nothing is sent until you press the button.',
        vaultEmpty: 'Add a sign-in to let the agent log in to a site instead of asking you for a password.',
        vaultSite: 'Site',
        vaultSiteHint: 'Host pattern: example.com, www.example.com or *.example.com; optionally with a scheme and path such as https://example.com/login.',
        vaultUsername: 'Username',
        vaultPassword: 'Password',
        vaultLabel: 'Label',
        vaultNotes: 'Notes',
        vaultAdd: 'Add sign-in',
        vaultEditTitle: 'Edit sign-in',
        vaultSave: 'Save changes',
        vaultEdit: 'Edit',
        vaultCancel: 'Cancel',
        vaultDelete: 'Delete',
        vaultConfirmDelete: 'Confirm delete',
        vaultPasswordKeep: 'Leave blank to keep the saved password.',
        vaultSaved: 'Saved.',
        vaultDeleted: 'Deleted.',
        vaultLoaded: 'The vault could not be reached.',
        vaultBusy: 'Working…',
        vaultSiteMismatch: 'Enter a site such as example.com.',
        vaultNeedUsername: 'Enter a username.',
        vaultNeedPassword: 'Enter a password.',
        vaultCount: '{n} saved sign-ins',
        vaultSearch: 'Search sign-ins',
        vaultSearchPlaceholder: 'Search by name, site, or keyword',
        vaultUntitled: 'Untitled sign-in',
        vaultHidden: 'hidden',
        vaultHiddenAria: 'Password hidden',
        vaultUpdated: 'Updated',
        vaultLoading: 'Loading saved sign-ins…',
        vaultEmptyTitle: 'No saved sign-ins yet',
        vaultEmptyCta: 'Add your first sign-in',
        vaultNoMatch: 'No sign-ins match “{q}”.',
        vaultClearSearch: 'Clear search',
        vaultRetry: 'Try again',
        vaultShowPassword: 'Show password',
        vaultHidePassword: 'Hide password',
        vaultAddSub: 'The password is encrypted when saved and never shown again.',
        vaultEditSub: 'Leave the password blank to keep the saved one.',
        vaultPasswordHint: 'Encrypted on this PC with your Windows account.',
        vaultSaveAdd: 'Save sign-in',
        vaultAgentTitle: 'For your agent',
        vaultAgentSub: 'Optional. The agent reads these to pick the right login and follow your sign-in steps.',
        vaultWhenToUse: 'When to use this login',
        vaultWhenToUseHint: 'Words to match: what it unlocks, and how you\'d ask for it.',
        vaultWhenToUsePh: 'Rockwell knowledge base, TechConnect, KB articles, e300',
        vaultWhenToUseOver: '{n} characters too many (300 max)',
        vaultWhenToUseLeft: '{n} characters left',
        vaultInstructions: 'How to sign in — for the agent',
        vaultInstructionsHint: 'Anything beyond username and password. Leave blank for a plain login.',
        vaultInstructionsPh: 'Enter username, Continue, then password. Pick "No" on Stay signed in. Microsoft may ask for a number match — I approve it on my phone.',
        vaultInstrCount: '{n} / 4,000 characters · {l} / 40 lines',
        vaultInstrCharsOver: 'Shorten by {n} characters (4,000 max)',
        vaultInstrLinesOver: 'Shorten by {n} lines (40 max)',
        vaultGuideChip: 'Agent guide',
        vaultGuideChipTitle: 'Sign-in instructions for the agent — click to read',
        vaultGuideHead: 'How to sign in — for the agent',
        vaultSaveFailed: 'Couldn\'t save this login — try again.',
        vaultGuideHasPassword: 'The sign-in instructions must not contain the password.',
        vaultWaitingCount: '{m} waiting for approval',
        vaultPendingStrip: 'Agent update waiting for your approval',
        vaultReview: 'Review',
        vaultReviewAria: 'Review agent update for',
        vaultAgentWritten: 'written by the agent',
        vaultAgentWrittenLong: 'Written by the agent',
        vaultAgentWrittenNote: 'The agent wrote these notes after signing in. Check they are right and edit them if needed.',
        vaultAgentCaption: 'Written by the agent — edit or clear anything that is wrong.',
        vaultNeedPasswordPill: 'Password not set',
        vaultSetPassword: 'Set password',
        vaultSetPasswordAria: 'Set password for',
        vaultNeedPasswordHint: 'Set the password on this computer to use it.',
        vaultPasswordNotSetPh: 'No password set yet — type the password here',
        vaultPasswordNeedsHint: 'This login came from a guide and still has no password on this computer. Leave blank to keep it that way.',
        vaultSavedReady: 'Saved. This login is ready to use.',
        vaultSavedStillNeeds: 'Saved. This login still needs a password.',
        vaultSavedDiscarded: 'Saved. The agent\'s waiting update was discarded.',
        vaultImport: 'Import guide…',
        vaultImportEmptyCta: 'Import a guide…',
        vaultEmptyImportHint: 'Have a guide someone shared? Import it and set your own password.',
        vaultImportTitle: 'Import login guides',
        vaultImportSub: 'Paste a login guide or a backup your team shared, or choose the file they sent. It adds the login details and notes for your agent. Never a password.',
        vaultImportInputLabel: 'Guide or backup, or a file',
        vaultImportPlaceholder: 'Paste a guide or a backup here…',
        vaultImportChoose: 'Choose file…',
        vaultImportChooseAnother: 'Choose another file…',
        vaultImportFile: 'File: {f}',
        vaultImportTooBig: 'That file is too big (a guide or backup is at most 2 MB).',
        vaultImportReady: 'Guide ready to import.',
        vaultImportWillAdd: 'This guide will add',
        vaultImportNoPassword: 'The password is not included. You will set your own password on this computer after adding it.',
        vaultImportClash: 'You already have a login called {l}. This will add a second one.',
        vaultImportAdd: 'Add login',
        vaultImportAdding: 'Adding…',
        vaultImportDifferent: 'Use a different guide',
        vaultImportAddFailed: 'Couldn\'t add this guide — try again.',
        vaultImported: 'Login guide added. Set the password on this computer to use it.',
        vaultImportInstrAria: 'How to sign in — for the agent preview',
        vaultExport: 'Export guide…',
        vaultExportAria: 'Export login guide for',
        vaultExportTitle: 'Export this login guide',
        vaultExportSub: 'The other person imports this guide on their own computer and enters their own password.',
        vaultExportSecure: 'No password is included. Your password stays on this PC.',
        vaultExportWhat: 'What will be shared',
        vaultExportInstrAria: 'How to sign in — for the agent preview',
        vaultExportAgentNote: 'Written by the agent — check it before sharing.',
        vaultExportPendingNote: 'An agent update is waiting for approval. It is not included in this guide.',
        vaultExportNoNotes: 'This login has no agent notes yet. The guide will contain only the label and site and username.',
        vaultExportEditLogin: 'Edit login',
        vaultExportCopy: 'Copy guide',
        vaultExportCopiedBtn: 'Copied',
        vaultExportSave: 'Save as file…',
        vaultExportCopied: 'Guide copied. Paste it to the other person — the password is not included.',
        vaultExportCopyFailed: 'Couldn\'t copy automatically. Select the preview text and copy it; or save the file instead.',
        vaultExportSaved: 'Saved {f} — no password is included.',
        vaultExportSaveFailed: 'Couldn\'t save the file — try again.',
        vaultExportFailed: 'Couldn\'t prepare this login guide — try again.',
        vaultExportAll: 'Export all guides…',
        vaultExportAllAria: 'Export all login guides',
        vaultExportAllTitle: 'Export all login guides',
        vaultExportAllSub: 'A backup of every login for your agent — keep it safe, or share it with your team.',
        vaultExportAllSecure: 'No passwords are included. Passwords stay on this PC.',
        vaultExportAllWhat: 'What will be in the file',
        vaultExportAllCount: '{n} logins — passwords are not included',
        vaultExportAllCountOne: '1 login — the password is not included',
        vaultExportAllCopy: 'Copy backup',
        vaultExportAllCopiedBtn: 'Copied',
        vaultExportAllSave: 'Save as file…',
        vaultExportAllCopied: 'Backup copied. Paste it to your team — no passwords are included.',
        vaultExportAllSaved: 'Saved {f} — no passwords are included.',
        vaultExportAllFailed: 'Couldn\'t prepare the backup — try again.',
        vaultInventoryHeading: '{n} logins in this backup',
        vaultInventoryHeadingOne: '1 login in this backup',
        vaultInventoryNew: '{n} new — will be added. Each one will need its own password on this computer.',
        vaultInventoryNewOne: '1 new — will be added. It will need its own password on this computer.',
        vaultInventorySkipped: '{n} already in your vault — skipped.',
        vaultInventoryRefused: '{n} cannot be imported:',
        vaultInventoryItem: 'Item {n}',
        vaultInventoryAdd: 'Add {n} logins',
        vaultInventoryAddOne: 'Add 1 login',
        vaultInventoryNothingNew: 'Nothing new to add',
        vaultInventoryAdded: 'Added {n}, skipped {m} already in your vault, refused {k}.',
        vaultInventoryAddFailed: 'Couldn\'t add this backup — try again.',
        vaultInventoryNoPassword: 'Passwords are not included. Each added login needs its own password set on this computer.',
        vaultInventoryReady: 'Backup ready to import.',
        vaultClose: 'Close',
        vaultCloseSheet: 'Close',
        vaultNotSet: 'Not set',
        vaultApproveTitle: 'Approve login guide update?',
        vaultApproveIntro: 'The agent wants to update the notes for this login. Nothing changes until you approve.',
        vaultNoChange: 'No change',
        vaultNow: 'Now',
        vaultProposedByAgent: 'Proposed by the agent',
        vaultWillClear: 'Not set — this will clear the field',
        vaultApprove: 'Approve update',
        vaultApproving: 'Approving…',
        vaultReject: 'Reject',
        vaultApproveFoot: 'You can close this and decide later; the update stays waiting in the vault.',
        vaultApproved: 'Update approved. The agent\'s notes are now saved for {l}.',
        vaultRejected: 'Update rejected. Nothing changed for {l}.',
        vaultProposalExpired: 'This update expired. Nothing was changed.',
        vaultProposalGone: 'That update is no longer waiting.',
        vaultDecideFailed: 'Couldn\'t save that decision — try again.',
        vaultGuidePendingLine: 'The agent proposed new notes. They are waiting for your approval.',
        vaultRememberMe: 'Remember me',
        vaultRememberLabel: 'Remember me',
        vaultRememberHelp: 'Tells the agent whether to tick the website\'s "Remember me" box when it signs in. Not set means the agent decides for itself.',
        vaultRememberUnset: 'Not set',
        vaultRememberYes: 'Yes — tick Remember me',
        vaultRememberNo: 'No — leave it unticked',
        vaultRememberMarkYes: 'Remember me: Yes',
        vaultRememberMarkNo: 'Remember me: No',
        vaultRememberClears: 'Not set — this will clear the setting',
        vaultLaneLabel: 'Browser lane',
        vaultLaneHint: 'Each sign-in keeps its own cookies in its own browser lane. Leave blank for its own lane (the placeholder); type the same name on two sign-ins to share one lane.',
        vaultLaneShared: 'Use the shared browser session (no lane of its own)',
        vaultLaneBad: 'A lane name takes letters, numbers, hyphens and underscores only (at most 64), and cannot start with omb- or bot-.',
        vaultLaneSharedName: 'Shared session ({name})',
        browserRememberSessions: 'Remember browser sessions',
        browserRememberSessionsHint: 'Keeps you signed in between sessions: every browser lane (each saved sign-in has its own) saves its cookies and local storage on this PC. Paused while Allowed websites is set or a browser is attached over CDP. Clear browser data signs every remembered lane out again.',
        browserRememberSessionsCaption: 'Keeps you signed in between sessions — each browser lane saves its cookies and local storage on this PC.',
        browserClearData: 'Clear browser data',
        browserClearTitle: 'Clear browser data?',
        browserClearText: 'Every browser lane the agent\'s browser remembered is signed out. The sign-ins in the password vault are not affected.',
        browserClearConfirm: 'Clear',
        browserClearCancel: 'Cancel',
        browserClearDone: 'Browser data cleared.',
        browserClearFailed: 'Couldn\'t clear browser data — try again.',
        browserClearHint: 'Closes the agent\'s browser lanes and deletes the cookies and local storage they remembered on this PC. The logins in the password vault are not affected.',
        browserClearNone: 'Nothing to clear yet.',
        browserClearAttached: 'The web lane is using your own browser; its cookies stay in that browser.',
        browserClearUnavailable: 'Couldn\'t check the browser\'s saved data.',
        browserClearChecking: 'Checking…',
        browserClearBusy: 'Clearing…',
        statusLaneBrowser: 'Browser lane',
        statusLaneDesktop: 'Desktop lane',
        statusLaneSession: 'This session',
        statusEngine: 'Engine',
        statusNative: 'Native binary',
        statusNativeMode: 'Resolved by',
        statusProfile: 'Tool profile',
        statusStrip: 'Trimming',
        statusTools: 'Exposed tools',
        statusPreset: 'Preset',
        statusMount: 'MCP mount',
        statusMounted: 'mounted',
        statusNotMounted: 'not mounted',
        statusTakeover: 'Takeover',
        statusTakeoverRunning: 'driving now',
        statusTakeoverPaused: 'paused',
        statusTakeoverIdle: 'idle',
        statusElevation: 'Elevation',
        elevatedYes: 'elevated (administrator)',
        elevatedNo: 'not elevated — restart AryaCode as administrator',
        elevatedUnknown: 'unknown',
        statusLease: 'Lease root',
        leaseYes: 'installed',
        leaseNo: 'missing — start AryaCode as administrator and it is created',
        statusEngines: 'Engine self-check',
        engineOk: 'ok',
        engineMissing: 'missing',
        statusDriver: 'Driving now',
        statusNone: 'none',
        statusMode: { packagebin: 'shipped binary', platformpackage: 'platform package', shim: 'JS fallback', downloaded: 'downloaded' },
        see: 'Viewed the screen',
        read: 'Read interface controls',
        windows: 'Listed open windows',
        findControl: 'Looked for controls',
        clickAction: 'Clicked the target',
        valueAction: 'Filled in a control',
        typeAction: 'Entered text',
        keyAction: 'Sent a key press',
        scrollAction: 'Scrolled the page',
        waitAction: 'Waited for the interface',
        launchAction: 'Requested app launch',
        toolsAction: 'Viewed tool settings',
        working: 'Working…',
        completed: 'Completed',
        failedAction: 'Incomplete',
        stoppedAction: 'Stopped',
        seriesTitle: 'Desktop activity',
        sentOnly: 'Input sent; effect unconfirmed',
        showDetails: 'Steps and screenshots',
        seriesCount: 'steps',
        stepError: 'Action failed',
        and: ', then ',
        toggleControl: 'Toggled a control',
        expandControl: 'Expanded a control group',
        scrollTo: 'Scrolled to the target',
        chooseOption: 'Chose an option',
        focusTarget: 'Focused the target',
        clearField: 'Cleared a control',
        dialogSurfaces: 'Looked for dialogs and menus',
        restoreWin: 'Restored a minimized window',
        hoverAction: 'Hovered over a control',
        dragAction: 'Dragged a control',
        pointerAction: 'Used the pointer',
        closeApp: 'Closed an app',
        windowAction: 'Moved or resized a window',
        notificationsAction: 'Checked notifications',
        clipboardAction: 'Used the clipboard',
        statusAction: 'Read engine status',
        guideAction: 'Read the engine guide',
        sessionAction: 'Managed an engine session',
        overlayAction: 'Changed the engine overlay',
        traceAction: 'Used the engine trace',
        sandboxAction: 'Used the engine sandbox',
        dialogPage: 'Handled a browser dialog',
        openPage: 'Opened a page',
        readPage: 'Read the page',
        lookPage: 'Looked at the page',
        clickPage: 'Clicked in the page',
        typePage: 'Typed in the page',
        keyPage: 'Sent a key press',
        shotPage: 'Captured the page',
        evalPage: 'Evaluated on the page',
        tabsPage: 'Managed tabs',
        closePage: 'Closed the browser',
        waitPage: 'Waited for the page',
        infoPage: 'Read page information',
        scrollPage: 'Scrolled the page',
        navPage: 'Navigated',
        selectPage: 'Selected an option',
        togglePage: 'Toggled a page control',
        flowRun: 'Ran a saved flow',
        flowSave: 'Saved a page flow',
        flowInspect: 'Reviewed page flows',
        browse: 'Browse…',
        chooseFile: 'Choose file…',
        noFiles: 'No matching files in that folder',
        detectedBrowsers: 'Detected browsers',
        noDetectedBrowsers: 'None detected — use Choose file',
        technical: 'Technical details',
        copy: 'Copy',
        copied: 'Copied',
        truncatedAt: 'truncated at ',
        readOnly: 'Read-only',
        saveSaving: 'Saving…',
        overridden: 'Overridden',
        reset: 'Reset to default',
        invalidValue: 'invalid value',
        invalidRange: 'needs a whole number in range',
        invalidChord: 'use a key or combination such as F8 or Ctrl + Alt + K',
        toolsUnit: 'tools',
        cardEngineSession: 'Engine session',
        cardCallLimits: 'Call limits',
        cardStopResume: 'Stop and resume',
        cardIndicator: 'Indicator',
        cardOverlay: 'Overlay',
        cardGeometry: 'Position & size',
        cardLaunch: 'Launch',
        cardNetworkPolicy: 'Network & policy',
        cardToolSurface: 'Tool surface',
        factEngine: 'Engine',
        factProfile: 'Tool profile',
        factNative: 'Native binary',
        factTools: 'Tools',
        factCeiling: 'Per-call ceiling',
        factRetry: 'Retry base',
        factState: 'State',
        lookTitle: 'On-screen indicator & panel',
        lookTruth: 'The indicator and progress panel appear only for work you can see: desktop calls, and browser calls while the browser window is shown (or attached to your own browser). Headless browser work never shows them.',
        pixelToolsCaption: 'On by default: a screenshot can include anything visible on your screen. Off: no screen, page or video capture at all.',
        headedDefaultCaption: 'Off: background controls only. On: the pointer really moves and windows take focus.',
        driverLockCaption: 'Covers both lanes: desktop apps and the browser.',
        browserToolsSummary: 'Everyday is Core + debugging + tabs (80 browser tools) and covers downloads, uploads, console, clipboard, tabs and frames. Everything (161 browser tools) adds hover, drag, find, get_html/value/attr, and the network, state, mobile and react profiles. Core + debugging without the tabs profile is 76.',
        toolsCostNote: 'A bigger set sends more tool descriptions with every request (Everyday about 16k tokens, Everything about 27k).',
        toolsPresetEveryday: 'Everyday (recommended)',
        toolsPresetAll: 'Everything',
        toolsPresetCore: 'Core only',
        toolsPresetCoreDebug: 'Core + debugging',
        toolsPresetDebug: 'Debugging only',
        toolsPresetTabs: 'Tabs only',
        toolsPresetNetwork: 'Network only',
        toolsPresetState: 'Saved state only',
        toolsPresetReact: 'React inspection only',
        toolsPresetMobile: 'Mobile and devices only',
        toolsPresetWebmcp: 'WebMCP only',
        toolsSplit: '{b} browser + {v} vault = {t} tools',
        toolsNowLine: 'Listed to Arya now: {p} — {c}.',
        readyNotElevated: 'Ready (not elevated)',
        browserRememberPausedDomains: 'Paused — not available while Allowed websites is set (the engine cannot restore a session together with a website allowlist).',
        browserRememberPausedCdp: 'Paused — a browser attached over CDP keeps its own sign-ins.',
        browserDownloadPath: 'Download folder',
        browserDownloadPathHint: 'Where the browser lane saves downloads. Each finished download is moved into a per-session subfolder inside it, checked on disk, and its real path is returned to Arya in the tool result. Leave empty to turn managed downloads off. Not used while a browser is attached over CDP.',
        browserDownloadPathCaption: 'Default: Downloads\\Arya Computer Use. Files land in a subfolder named after the browser session.',
        cardAtGlance: 'Safety at a glance',
        cardDesktopBehavior: 'How Arya drives desktop apps',
        cardScreenshots: 'Screen capture',
        cardDesktopAdvanced: 'Advanced desktop options',
        cardBrowserSafety: 'Safety and limits',
        cardBrowserBasics: 'Browser behaviour',
        cardBrowserTools: 'Tools Arya can use',
        cardBrowserAdvanced: 'Advanced browser options',
        safetyScreenshots: 'Screenshots',
        safetyMouse: 'Real mouse & keyboard',
        safetyOneDriver: 'One conversation at a time',
        safetySites: 'Allowed websites',
        safetyHolds: 'Engine holds',
        safetyTools: 'Browser tools',
        safetyOn: 'On',
        safetyOff: 'Off',
        safetyAny: 'Any',
        safetyListed: 'Only listed',
        safetyNone: 'None',
        safetySome: 'Some',
        safetyReady: 'Ready',
        notConnected: 'Not connected yet',
        stoppedChip: 'Stopped — resume to let Arya act again',
        shortcutDefault: 'default',
        restartBrowser: 'Restart browser lane',
        restartDesktop: 'Restart desktop lane',
        restarting: 'Restarting…',
        restarted: 'Lane restarted.',
        restartFailed: 'Could not restart the lane',
        restartHint: 'Saving a setting that the lane reads at start restarts it automatically.',
        restartFallbackNote: 'Restart AryaCode to apply lane settings (automatic restart is unavailable in this host).',
        desktopSession: 'Desktop session name',
        desktopSessionHint: 'Optional name for the desktop engine\'s session (AGENT_DESKTOP_SESSION). Empty uses the engine default. Letters, numbers, hyphens and underscores.',
        desktopAgentId: 'Desktop agent id',
        desktopAgentIdHint: 'Optional id the desktop engine records in its trace (AGENT_DESKTOP_AGENT_ID).',
        desktopTrace: 'Write a desktop trace file',
        desktopTraceHint: 'Records each desktop engine step to desktop-trace.jsonl in the plugin\'s control folder, for diagnosing failed runs.',
        browserMaxOutput: 'Max output per call (characters)',
        browserMaxOutputHint: 'Caps how much text a browser tool returns (AGENT_BROWSER_MAX_OUTPUT). 0 = the engine default. Useful on very large pages.',
        browserContentBoundaries: 'Mark page content as untrusted',
        browserContentBoundariesHint: 'Wraps text that comes from web pages in boundary markers, so the model can tell page content from its own instructions (AGENT_BROWSER_CONTENT_BOUNDARIES). Recommended on.',
        browserAllowFileAccess: 'Allow local file addresses',
        browserAllowFileAccessHint: 'Lets pages load file:// addresses in the browser lane (AGENT_BROWSER_ALLOW_FILE_ACCESS). Off by default; Chromium only.',
        browserScreenshotDir: 'Screenshot folder',
        browserScreenshotDirHint: 'Default folder for browser screenshots (AGENT_BROWSER_SCREENSHOT_DIR). Empty = the engine default.',
        browserScreenshotFormat: 'Screenshot format',
        browserScreenshotFormatHint: 'Default image format for browser screenshots (AGENT_BROWSER_SCREENSHOT_FORMAT).',
        formatDefault: 'Default',
        browserScreenshotQuality: 'Screenshot JPEG quality',
        browserScreenshotQualityHint: 'Default JPEG quality, 1–100 (AGENT_BROWSER_SCREENSHOT_QUALITY). 0 = the engine default.',
        browserProxy: 'Proxy server',
        browserProxyHint: 'Proxy for the browser lane (AGENT_BROWSER_PROXY), for example http://127.0.0.1:8080.',
        browserProxyBypass: 'Hosts that skip the proxy',
        browserProxyBypassHint: 'Comma-separated hosts that connect directly (AGENT_BROWSER_PROXY_BYPASS).',
        browserUserAgent: 'User-Agent override',
        browserUserAgentHint: 'User-Agent string the browser lane sends (AGENT_BROWSER_USER_AGENT). Empty = the browser\'s own.',
        browserActionPolicy: 'Action policy file',
        browserActionPolicyHint: 'Absolute path to an agent-browser JSON action policy file (AGENT_BROWSER_ACTION_POLICY).',
        liveViewEnabledLabel: 'Live view in the chat', liveViewEnabledHint: 'Show the browser lane live in the chat: a same-origin stream of frames on this computer only, with Take control and Hand back to Arya. Off: browser steps show no live card; pictures are snapshots only.',
        snapshotsEnabledLabel: 'Snapshots', snapshotsEnabledHint: 'Show a snapshot of the page after page-changing steps, before a request for help, and with approvals and questions. Off removes every snapshot card and skips snapshot writes (text only); the live view keeps running while Live view and screenshots are on.',
        snapshotAfterStepsLabel: 'Snapshot after each step', snapshotAfterStepsHint: 'Take a snapshot after each browser step that changes the page (skipped when the picture is unchanged, at most one every 2 s).',
        userHoldTimeoutSecLabel: 'Hand back after (seconds)', userHoldTimeoutSecHint: 'While you are in control, hand the browser back to Arya after this many seconds without input (15–1800).',
        cardLiveView: 'Live view, snapshots & takeover',
        helpTimeoutSecLabel: 'Help request time limit (seconds)', helpTimeoutSecHint: 'How long a request for help waits for you (30–240). Silence is never treated as a yes.',
        indicatorCaption: 'Off: Arya can still act — you just will not see where.',
        uploadPage: 'Uploaded a file to the page',
        downloadPage: 'Downloaded a file',
        waitDownloadPage: 'Waited for the download',
        pdfPage: 'Saved the page as PDF',
        consolePage: 'Read the browser console',
        errorsPage: 'Read page errors',
        clipboardPage: 'Used the clipboard',
        batchPage: 'Ran page steps in a batch',
        diffPage: 'Compared page state',
        findPage: 'Found page elements',
        hoverPage: 'Hovered over the page',
        dragPage: 'Dragged in the page',
        confirmPage: 'Confirmed or denied a held action',
        inspectPage: 'Inspected the page',
        statePage: 'Managed site data',
        devicePage: 'Changed page emulation',
        recordPage: 'Recorded the page',
        tracePage: 'Used the page trace',
      },
    }
    // Translations: apply() binds the registered namespace once; Card refreshes it
    // from the slot-provided t on every render, so a language switch mid-session
    // repaints nested components too. The English table is the offline fallback.
    let tr = (key) => (Object.prototype.hasOwnProperty.call(dictionaries.en, key) ? dictionaries.en[key] : key);
    const hasKey = (key) => Object.prototype.hasOwnProperty.call(dictionaries.en, key);
    function shortcutFromEvent(event) {
      const code = event.code || '', special = { Space: 'Space', Enter: 'Enter', NumpadEnter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Pause: 'Pause', CapsLock: 'CapsLock', NumLock: 'NumLock', ScrollLock: 'ScrollLock' };
      let key = /^Key[A-Z]$/.test(code) ? code.slice(3) : /^Digit[0-9]$/.test(code) ? code.slice(5) : /^F(?:[1-9]|1[0-9]|2[0-4])$/.test(code) ? code : special[code];
      if (!key && event.keyCode >= 65 && event.keyCode <= 90) key = String.fromCharCode(event.keyCode);
      if (!key && event.keyCode >= 48 && event.keyCode <= 57) key = String.fromCharCode(event.keyCode);
      if (!key && event.keyCode >= 112 && event.keyCode <= 135) key = 'F' + (event.keyCode - 111);
      return key ? [event.ctrlKey && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', event.metaKey && 'Win', key].filter(Boolean).join('+') : null;
    }
    // Field specs for the host model. The parse mirrors mcp/settings.mjs — the host
    // re-checks every write, so a draft the host would reject is flagged inline here
    // first, and an invalid draft blocks Save (SettingsFormModel.shell().invalid).
    const rxPath = /^(?:[A-Za-z]:[\\/]|\/)/;
    const rxDuration = /^(?:0|[0-9]+(?:\.[0-9]+)?(?:ms|s|m|h|d)?)$/i;
    const rxDomain = /^(?:\*\.)?[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*$/;
    const rxAction = /^[A-Za-z0-9_:*.-]+$/;
    const rxName = /^[\p{L}\p{N}_-]+$/u;
    const rxCdp = /^(?:\d{1,5}|https?:\/\/\S+|wss?:\/\/\S+)$/;
    const rxChord = /^[A-Za-z0-9]+(?:\+[A-Za-z0-9]+)*$/;
    const rxEntries = (text, rx) => text.split(/[,\s]+/).filter(Boolean).every((entry) => rx.test(entry));
    const boolField = (field) => ({ field, format: (v) => String(v === true), parse: (text) => ({ kind: 'set', value: text === 'true' }) });
    const choiceField = (field, values) => ({ field, format: (v) => String(v ?? ''), parse: (text) => (values.includes(text) ? { kind: 'set', value: text } : undefined) });
    const intField = (field, min, max, allowZero = false) => ({ field, format: (v) => String(v ?? ''), parse: (text) => {
      const s = text.trim();
      if (!s) return { kind: 'clear' };
      if (!/^-?\d+$/.test(s)) return undefined;
      const n = Number(s);
      if (allowZero && n === 0) return { kind: 'set', value: 0 };
      return n >= min && n <= max ? { kind: 'set', value: n } : undefined;
    } });
    const textField = (field, accept, emptyInvalid = false) => ({ field, format: (v) => String(v ?? ''), parse: (text) => {
      const s = text.trim();
      if (!s) return emptyInvalid ? undefined : { kind: 'clear' };
      return accept(s) ? { kind: 'set', value: s } : undefined;
    } });
    const specs = [
      boolField('headedDefault'), boolField('overlayDefault'), boolField('driverLockEnabled'),
      boolField('pixelTools'),
      boolField('indicatorEnabled'), boolField('remoteIndicatorVisible'),
      boolField('progressOverlayEnabled'), boolField('progressOverlayLocked'),
      boolField('browserHeaded'), boolField('browserUseSystemCa'), boolField('browserRememberSessions'),
      boolField('browserContentBoundaries'), boolField('browserAllowFileAccess'), boolField('desktopTrace'),
      boolField('liveViewEnabled'), boolField('snapshotsEnabled'), boolField('snapshotAfterSteps'),
      intField('userHoldTimeoutSec', 15, 1800), intField('helpTimeoutSec', 30, 240),
      choiceField('progressOverlayMode', ['summary', 'source']),
      choiceField('indicatorPosition', ['top', 'bottom']),
      choiceField('browserTools', ['core', 'core,debug', 'core,debug,tabs', 'network', 'state', 'debug', 'tabs', 'react', 'mobile', 'webmcp', 'all']),
      choiceField('browserScreenshotFormat', ['', 'png', 'jpeg']),
      choiceField('progressOverlayPosition', ['top-right', 'top-left', 'bottom-right', 'bottom-left', 'custom']),
      intField('indicatorIdleMs', 200, 3000),
      intField('browserDefaultTimeoutMs', 1000, 30000, true),
      intField('browserMaxOutput', 0, 2000000),
      intField('browserScreenshotQuality', 0, 100),
      intField('progressOverlayOpacity', 20, 100),
      intField('progressOverlayWidth', 240, 1600),
      intField('progressOverlayHeight', 160, 1600),
      intField('progressOverlayX', -32768, 32767),
      intField('progressOverlayY', -32768, 32767),
      textField('indicatorText', (s) => s.length <= 120 && !/[\r\n\x00-\x1f]/.test(s), true),
      textField('pointerLabel', (s) => s.length <= 16 && !/[\r\n\x00-\x1f]/.test(s), true),
      textField('browserSession', (s) => rxName.test(s)),
      textField('browserNamespace', (s) => rxName.test(s)),
      textField('browserCdp', (s) => rxCdp.test(s)),
      textField('browserIdleTimeout', (s) => rxDuration.test(s)),
      textField('browserAllowedDomains', (s) => rxEntries(s, rxDomain)),
      textField('browserConfirmActions', (s) => rxEntries(s, rxAction)),
      textField('browserProfile', () => true),
      textField('browserStateFile', (s) => rxPath.test(s)),
      textField('browserCaCert', (s) => rxPath.test(s)),
      textField('browserExecutablePath', (s) => rxPath.test(s)),
      textField('browserDownloadPath', (s) => rxPath.test(s)),
      textField('browserScreenshotDir', (s) => rxPath.test(s)),
      textField('browserActionPolicy', (s) => rxPath.test(s)),
      textField('browserProxy', () => true),
      textField('browserProxyBypass', () => true),
      textField('browserUserAgent', () => true),
      textField('desktopSession', (s) => rxName.test(s)),
      textField('desktopAgentId', (s) => /^[\p{L}\p{N}_.:-]+$/u.test(s)),
      textField('stopShortcut', (s) => rxChord.test(s)),
      textField('progressLockShortcut', (s) => rxChord.test(s)),
    ];
    // Label/hint dictionary keys that differ from the field name, plus placeholders
    // and numeric input hints. The host model throws on undeclared fields, so the
    // spec list above and the fields rendered below must stay in lockstep.
    const meta = {
      indicatorIdleMs: { label: 'delay', hint: 'delayHint', numeric: true },
      indicatorText: { label: 'text' },
      pointerLabel: { label: 'cursorLabel', hint: 'cursorLabelHint' },
      progressOverlayOpacity: { label: 'progressOpacity', numeric: true },
      progressOverlayWidth: { label: 'progressWidth', numeric: true },
      progressOverlayHeight: { label: 'progressHeight', numeric: true },
      progressOverlayX: { label: 'progressX', numeric: true },
      progressOverlayY: { label: 'progressY', numeric: true },
      browserDefaultTimeoutMs: { label: 'browserDefaultTimeout', hint: 'browserDefaultTimeoutHint', numeric: true },
      desktopSession: { label: 'desktopSession', hint: 'desktopSessionHint', placeholder: 'arya' },
      desktopAgentId: { label: 'desktopAgentId', hint: 'desktopAgentIdHint' },
      desktopTrace: { label: 'desktopTrace', hint: 'desktopTraceHint' },
      browserDownloadPath: { label: 'browserDownloadPath', hint: 'browserDownloadPathHint' },
      browserMaxOutput: { label: 'browserMaxOutput', hint: 'browserMaxOutputHint', numeric: true },
      browserContentBoundaries: { label: 'browserContentBoundaries', hint: 'browserContentBoundariesHint' },
      browserAllowFileAccess: { label: 'browserAllowFileAccess', hint: 'browserAllowFileAccessHint' },
      browserScreenshotDir: { label: 'browserScreenshotDir', hint: 'browserScreenshotDirHint' },
      browserScreenshotFormat: { label: 'browserScreenshotFormat', hint: 'browserScreenshotFormatHint' },
      browserScreenshotQuality: { label: 'browserScreenshotQuality', hint: 'browserScreenshotQualityHint', numeric: true },
      browserProxy: { label: 'browserProxy', hint: 'browserProxyHint', placeholder: 'http://127.0.0.1:8080' },
      browserProxyBypass: { label: 'browserProxyBypass', hint: 'browserProxyBypassHint', placeholder: 'localhost, .internal.example' },
      browserUserAgent: { label: 'browserUserAgent', hint: 'browserUserAgentHint' },
      browserActionPolicy: { label: 'browserActionPolicy', hint: 'browserActionPolicyHint' },
      liveViewEnabled: { label: 'liveViewEnabledLabel', hint: 'liveViewEnabledHint' },
      snapshotsEnabled: { label: 'snapshotsEnabledLabel', hint: 'snapshotsEnabledHint' },
      snapshotAfterSteps: { label: 'snapshotAfterStepsLabel', hint: 'snapshotAfterStepsHint' },
      userHoldTimeoutSec: { label: 'userHoldTimeoutSecLabel', hint: 'userHoldTimeoutSecHint', numeric: true },
      helpTimeoutSec: { label: 'helpTimeoutSecLabel', hint: 'helpTimeoutSecHint', numeric: true },
      browserCdp: { placeholder: 'http://127.0.0.1:9222' },
      browserIdleTimeout: { placeholder: '30m' },
      browserAllowedDomains: { placeholder: 'example.com, *.example.org' },
      browserSession: { placeholder: 'arya' },
      browserNamespace: { placeholder: 'arya' },
      browserConfirmActions: { placeholder: 'flow_write:deploy, plugin:vault:credential.read' },
      browserProfile: { placeholder: 'Default' },
      stopShortcut: { label: 'extraStop', hint: 'shortcutHint' },
      progressLockShortcut: { label: 'progressShortcut', hint: 'progressShortcutHint' },
    };
    const invalidKeys = {
      indicatorText: 'invalidText', pointerLabel: 'invalidLabel', indicatorIdleMs: 'invalidDelay',
      browserSession: 'invalidName', browserNamespace: 'invalidName', browserCdp: 'invalidCdp',
      browserStateFile: 'invalidPath', browserExecutablePath: 'invalidPath', browserCaCert: 'invalidPath',
      browserIdleTimeout: 'invalidDuration', browserAllowedDomains: 'invalidDomains', browserConfirmActions: 'invalidActions',
      browserDefaultTimeoutMs: 'invalidTimeout',
      progressOverlayOpacity: 'invalidRange', progressOverlayWidth: 'invalidRange', progressOverlayHeight: 'invalidRange',
      progressOverlayX: 'invalidRange', progressOverlayY: 'invalidRange',
      browserDownloadPath: 'invalidPath', browserScreenshotDir: 'invalidPath', browserActionPolicy: 'invalidPath',
      desktopSession: 'invalidName', desktopAgentId: 'invalidName', browserMaxOutput: 'invalidRange', browserScreenshotQuality: 'invalidRange',
      stopShortcut: 'invalidChord', progressLockShortcut: 'invalidChord',
    };
    // House visual language: bili pill tabs, bordered cards, compact right-aligned
    // number inputs, icon-card position pickers — plus the 1.0.12 presentation the
    // maintainer asked to keep (m02776): the 56×35 SVG arts, ⓘ tooltips, and the
    // two-column grid. The feature stylesheet is scoped to [data-arya-settings] and
    // defines NO generic element rules, so kit Button/Switch/Menu keep their own
    // styling; the arts and tokens are our own 1.0.12 code (licence-safe).
    const hair = '0.5px solid var(--dsw-alias-border-l2,#8885)';
    const rowStyle = { display: 'flex', gap: '14px', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', flexWrap: 'wrap' };
    const mainStyle = { flex: '1 1 260px', minWidth: '220px' };
    const titleStyle = { fontSize: '13.5px', fontWeight: 500 };
    const descStyle = { margin: '3px 0 0', fontSize: '12.5px', lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary,#61666b)' };
    const groupStyle = { fontSize: '11.5px', fontWeight: 600, letterSpacing: '.05em', textTransform: 'uppercase', color: 'var(--dsw-alias-label-tertiary,#81858c)' };
    const controlsStyle = { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' };
    const monoStyle = { fontSize: '12px', fontFamily: 'var(--ds-font-family-code,ui-monospace,monospace)', color: 'var(--dsw-alias-label-secondary,#61666b)', overflowWrap: 'anywhere', textAlign: 'right' };
    const cardStyle = { border: hair, borderRadius: 'var(--dsw-radius-lg,12px)', background: 'var(--dsw-alias-bg-layer-1,transparent)', marginBottom: '14px', overflow: 'hidden' };
    const tabStyle = (active) => ({ padding: '5px 12px', borderRadius: 'var(--dsw-radius-md,8px)', border: '0.5px solid var(--dsw-alias-border-l3,#9998)', background: active ? 'var(--dsw-alias-bg-layer-3,#eee)' : 'transparent', color: 'inherit', font: 'inherit', fontSize: '13px', cursor: 'pointer' });
    // Scoped presentation CSS: the 1.0.12 token map and art strokes, plus the
    // two-column grid the cards now lay their rows out on.
    const artCss = `
      [data-arya-settings]{--arya-sunken:var(--dsw-alias-bg-module-platform,color-mix(in srgb,CanvasText 4%,Canvas));--arya-control:var(--dsw-alias-bg-layer-1,Canvas);--arya-fg:var(--dsw-alias-label-primary,CanvasText);--arya-muted:var(--dsw-alias-label-secondary,#61666b);--arya-subtle:var(--dsw-alias-label-tertiary,#81858c);--arya-line:var(--dsw-alias-border-l2,rgba(128,128,128,.2));--arya-line-strong:var(--dsw-alias-border-l3,rgba(128,128,128,.3));--arya-hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1));--arya-accent:var(--dsw-alias-state-business-primary,#4176e6)}
      [data-arya-settings] .arya-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 22px;padding:2px 14px 14px}
      [data-arya-settings] .arya-span{grid-column:1/-1}
      [data-arya-settings] .arya-item{display:flex;gap:10px;align-items:flex-start;min-width:0}
      [data-arya-settings] .arya-item-main{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;padding-top:1px}
      [data-arya-settings] .arya-item-title{font-size:13.5px;font-weight:600;line-height:1.5}
      [data-arya-settings] .arya-nowrap{white-space:nowrap}
      [data-arya-settings] .arya-art{flex:none;display:flex;align-items:center;justify-content:center;min-width:56px;padding-top:2px}
      [data-arya-settings] .arya-art-icon{min-width:20px;color:var(--arya-muted);padding-top:4px}
      [data-arya-settings] .arya-art svg{width:56px;height:35px}
      [data-arya-settings] .arya-art svg *{fill:none;stroke:var(--arya-muted);stroke-width:1.4}
      [data-arya-settings] .arya-art svg .a-acc{stroke:var(--arya-accent);fill:color-mix(in srgb,var(--arya-accent) 16%,transparent)}
      [data-arya-settings] .arya-art svg .a-glow{stroke:var(--arya-accent);opacity:.55}
      [data-arya-settings] .arya-art svg .a-ink{stroke:var(--arya-subtle);opacity:.6}
      [data-arya-settings] .arya-art svg .a-ink2{stroke:var(--arya-subtle);opacity:.35}
      [data-arya-settings] .arya-art svg .a-win{fill:var(--arya-control)}
      [data-arya-settings] .arya-art svg .a-bar{fill:var(--arya-sunken);stroke:none}
      [data-arya-settings] .arya-art svg .a-pill{fill:var(--arya-control)}
      [data-arya-settings] .arya-art svg .a-dot{fill:var(--arya-accent);stroke:none}
      [data-arya-settings] .arya-art svg .a-text{fill:var(--arya-subtle);stroke:none}
      [data-arya-settings] .arya-art svg .a-key{fill:var(--arya-sunken)}
      [data-arya-settings] .arya-art svg .a-cap{fill:var(--arya-muted);stroke:none;font-size:9px}
      [data-arya-settings] .arya-art svg .a-tag{fill:var(--arya-fg);stroke:none;font-size:7px}
      [data-arya-settings] .arya-info{display:inline-flex;align-items:center;justify-content:center;width:16px;height:16px;border-radius:8px;border:0;background:transparent;color:var(--arya-subtle);cursor:help;vertical-align:baseline;margin-left:3px;padding:0}
      [data-arya-settings] .arya-info:hover,[data-arya-settings] .arya-info:focus-visible{color:var(--arya-fg);background:var(--arya-hover);outline:none}
      [data-arya-settings] .arya-info svg{width:13px;height:13px;overflow:visible}
      [data-arya-settings] .arya-info svg *{fill:none;stroke:currentColor;stroke-width:1.3;stroke-linecap:round}
      [data-arya-settings] .arya-field{flex-direction:column;gap:5px}
      [data-arya-settings] .arya-field .arya-item-main{width:100%;gap:4px}
      [data-arya-settings] .arya-input{box-sizing:border-box;background:var(--arya-control);color:var(--arya-fg);border:.5px solid var(--arya-line-strong);border-radius:var(--dsw-radius-sm,8px);padding:5px 8px;font:inherit;font-size:13px;min-width:0;width:100%}
      [data-arya-settings] .arya-caption{font-size:12px;color:var(--arya-subtle)}
      [data-arya-settings] .arya-summary{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;margin:8px 0 2px}
      [data-arya-settings] .arya-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 9px;border-radius:999px;border:0.5px solid var(--arya-line);background:var(--arya-sunken);font-size:12px;line-height:1.5;color:var(--arya-fg)}
      [data-arya-settings] .arya-sticky{position:sticky;bottom:0;z-index:6;display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:14px 0 0;padding:10px 12px;border:0.5px solid var(--arya-line-strong);border-radius:var(--dsw-radius-lg,12px);background:var(--dsw-alias-bg-layer-1,Canvas);box-shadow:0 -4px 14px rgba(0,0,0,.08)}
      [data-arya-settings] .arya-restart{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding-top:4px}
      [data-arya-settings] .arya-item-title{font-weight:600}
      @media (max-width:640px){[data-arya-settings] .arya-grid{grid-template-columns:minmax(0,1fr)}}
    `;
    // The 1.0.12 illustration set, verbatim (git c622286 client.js:237-254 — our
    // own code): each art mirrors the setting's current state.
    const drawing = (...children) => h('svg', { viewBox: '0 0 112 70', 'aria-hidden': true, focusable: false }, ...children);
    const box = (className, x, y, width, height, rx = 0) => h('rect', { className, x, y, width, height, rx });
    const arrow = (x, y) => h('path', { className: 'a-ptr', d: `M${x} ${y}v15.5l3.8-3.6 2.7 6.1 2.6-1.1-2.7-6h5.4z` });
    const monitor = () => [box('a-desk', 9, 5, 94, 52, 4), h('path', { className: 'a-bar', d: 'M9.4 50h93.2v3.6a3.4 3.4 0 0 1-3.4 3.4H12.8a3.4 3.4 0 0 1-3.4-3.4z' }), box('a-ink', 54.5, 52, 3, 3, .8), h('path', { className: 'a-ink', d: 'M50 57h12l1.5 6h-15z' }), box('a-ink', 41, 63, 30, 2, 1)];
    const banner = (y) => [box('a-pill', 33, y, 46, 9, 4.5), h('circle', { className: 'a-dot', cx: 38.5, cy: y + 4.5, r: 1.8 }), box('a-text', 42.5, y + 3.55, 23, 1.9, .95), box('a-key', 68, y + 2, 8, 5, 1.2)];
    const arts = {
      indicator: (on, bottom) => drawing(...monitor(), box('a-win', 22, 15, 48, 27, 2.5), h('path', { className: 'a-bar', d: 'M22 17.5a2.5 2.5 0 0 1 2.5-2.5h43a2.5 2.5 0 0 1 2.5 2.5v2.5H22z' }), box('a-ink', 26, 25, 30, 2.2, 1.1), box('a-ink', 26, 30, 22, 2.2, 1.1), box('a-frame', 22, 15, 48, 27, 2.5),
        ...(on ? [box('a-glow a-soft', 12, 8, 88, 46, 2.5), box('a-glow', 9.8, 5.8, 92.4, 50.4, 3.6), ...banner(bottom ? 40 : 9.5)] : [])),
      cursor: (on) => drawing(box('a-ink', 14, 13, 42, 3, 1.5), box('a-ink', 14, 20, 30, 3, 1.5), box('a-ink', 14, 27, 36, 3, 1.5), arrow(48, 25),
        ...(on ? [box('a-acc', 60, 44, 26, 11, 5.5), h('text', { className: 'a-tag', x: 73, y: 51.9, textAnchor: 'middle' }, 'DSH')] : [])),
      esc: () => drawing(box('a-ink2', 33, 19, 46, 34, 7), box('a-win', 33, 16, 46, 34, 7), box('a-frame', 33, 16, 46, 34, 7), h('text', { className: 'a-cap', x: 56, y: 37.2, textAnchor: 'middle' }, 'Esc')),
      progress: (on) => drawing(...monitor(), box('a-win', 22, 15, 48, 27, 2.5), box('a-ink', 26, 25, 30, 2.2, 1.1), box('a-frame', 22, 15, 48, 27, 2.5),
        ...(on ? [box('a-acc', 58, 12, 40, 26, 3), box('a-text', 62, 17, 26, 2, 1), box('a-text', 62, 22, 30, 2, 1), box('a-text', 62, 27, 20, 2, 1)] : [])),
      keyboard: (on) => drawing(box('a-win', 14, 10, 84, 34, 4), box('a-ink', 20, 16, 72, 2.4, 1.2), box('a-ink', 20, 22, 60, 2.4, 1.2), box('a-frame', 14, 10, 84, 34, 4),
        box(on ? 'a-acc' : 'a-ink2', 30, 50, 52, 12, 3), ...(on ? [box('a-text', 34, 53, 6, 2, 1), box('a-text', 42, 53, 6, 2, 1), box('a-text', 50, 53, 6, 2, 1), box('a-text', 58, 53, 6, 2, 1), box('a-text', 66, 53, 6, 2, 1)] : []), arrow(84, 46)),
      lock: (on) => drawing(box('a-acc', 40, 26, 32, 24, 4), h('path', { className: on ? 'a-acc' : 'a-ink2', d: 'M47 26v-6a9 9 0 0 1 18 0v6' }), box('a-text', 47, 36, 18, 2.4, 1.2)),
      shield: (on) => drawing(h('path', { className: on ? 'a-acc' : 'a-ink2', d: 'M56 8l30 10v20c0 18-12 26-30 32-18-6-30-14-30-32V18z' }), h('path', { className: 'a-text', d: 'M44 38l9 9 17-18' })),
    };
    // The ⓘ the old page had, on the kit's own Tooltip (portal:true — cards clip).
    const infoBtn = (hintKey) => {
      const text = tr(hintKey);
      return h(P.Tooltip, { label: text, portal: true, openOnClick: true, maxWidth: 320 },
        h('button', { type: 'button', className: 'arya-info', 'aria-label': text },
          h('svg', { viewBox: '0 0 16 16', 'aria-hidden': true, focusable: false }, h('circle', { cx: 8, cy: 8, r: 6.4 }), h('path', { d: 'M8 7.3v3.9M8 4.9v.2' }))));
    };
    // Title with the ⓘ kept glued to the last word (the 1.0.12 nowrap trick,
    // CJK-aware) — hints live in tooltips, not in paragraphs under every label.
    const titleSpan = (titleKey, hintKey, props) => {
      const text = tr(titleKey);
      const cut = /[\u2e80-\u9fff\uff00-\uffef]$/.test(text) ? text.length - 2 : text.lastIndexOf(' ') + 1;
      return h(props && props.htmlFor ? 'label' : 'span', { className: 'arya-item-title', ...props },
        text.slice(0, cut), h('span', { className: 'arya-nowrap' }, text.slice(cut), hintKey && hasKey(hintKey) ? infoBtn(hintKey) : null));
    };
    const row = (key, opts) => h('div', { key, className: 'arya-item' + (opts.span ? ' arya-span' : '') },
      opts.art ? h('div', { className: 'arya-art', 'aria-hidden': 'true' }, opts.art)
        : opts.icon ? h('div', { className: 'arya-art arya-art-icon', 'aria-hidden': 'true' }, h(opts.icon, { size: 16 })) : null,
      h('div', { className: 'arya-item-main' },
        titleSpan(opts.titleKey, opts.hintKey, opts.htmlFor ? { htmlFor: opts.htmlFor } : undefined),
        opts.caption ? h('span', { className: 'arya-caption' }, opts.caption) : null),
      opts.control ? h('div', { style: controlsStyle }, opts.control) : null);
    // A house card: kit icon + bold title + optional right slot, rows laid out on
    // the revived two-column grid (wide rows carry .arya-span).
    const card = (key, titleKey, rows, end, Icon) => h('div', { key, style: cardStyle },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '9px', padding: '12px 14px 10px' } },
        Icon ? h(Icon, { size: 15 }) : null,
        h('span', { style: { fontSize: '14px', fontWeight: 600 } }, tr(titleKey)),
        end ? h('span', { style: { marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center' } }, end) : null),
      h('div', { className: 'arya-grid' }, ...rows.filter(Boolean)));
    // Stacked label+input pair (the 1.0.12 .arya-field): title + ⓘ, the model's
    // Overridden/Reset/invalid affordances inline, full-width input below.
    const fieldRow = (name, model, shell, extra, opts) => {
      const st = model.field(name), m = meta[name] || {}, idp = (opts && opts.idp) || 'arya';
      const hintKey = m.hint !== undefined ? m.hint : hasKey(name + 'Hint') ? name + 'Hint' : null;
      return h('div', { key: name, 'data-arya-text': name, className: 'arya-item arya-field' + (opts && opts.span ? ' arya-span' : '') },
        h('div', { className: 'arya-item-main' },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            titleSpan(m.label || name, hintKey, { htmlFor: idp + '-' + name }),
            st.overridden ? h(React.Fragment, null,
              h(P.Tag, { tone: 'quiet' }, tr('overridden')),
              h(P.Button, { variant: 'ghost', size: 'sm', disabled: !shell.writable, onClick: () => model.resetField(name) }, tr('reset'))) : null,
            st.invalid ? h(P.Tag, { tone: 'danger' }, tr(invalidKeys[name] || 'invalidValue')) : null),
          h('input', {
            type: 'text', id: idp + '-' + name, className: 'arya-input', value: st.text, disabled: !shell.writable,
            'aria-invalid': st.invalid ? 'true' : 'false', 'aria-label': tr(m.label || name),
            ...(m.placeholder ? { placeholder: m.placeholder } : {}),
            ...(extra || {}),
            onChange: (event) => model.edit(name, event.target.value),
          }),
          ...((opts && opts.after) || []),
          ...((opts && opts.caption) ? [h('span', { key: 'caption', className: 'arya-caption' }, opts.caption)] : [])));
    };
    // Native folder dialog — the one OS picker the host exposes
    // (ctx.remote.directoryPicker.pick(); packages/client/ui-workspace/src/client/
    // navigation.ts:405). A cancelled dialog (value null) keeps the draft untouched.
    const pickFolder = (picker) => Promise.resolve(picker.pick()).then((response) => (response && response.ok && typeof response.value === 'string' && response.value ? response.value : null));
    // Honest two-step for file fields: no file chooser exists on the host, so the
    // dialog picks the containing folder and the filename comes from
    // directoryPicker.list() filtered by extension — never typed blind.
    const listFiles = (picker, accept, setFiles, setOpen) => {
      pickFolder(picker).then((folder) => {
        if (!folder) return null;
        return picker.list(folder).then((listing) => {
          const rows = listing && listing.ok && listing.value && Array.isArray(listing.value.entries)
            ? listing.value.entries.filter((entry) => accept.test(entry.name)).map((entry) => ({ id: entry.path, label: h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '7px', maxWidth: '360px' } }, h(P.FileTypeIcon, { path: entry.name, size: 16 }), h(P.PathLabel, { path: entry.path })) }))
            : [];
          setFiles(rows.length ? rows : [{ id: '__none', label: tr('noFiles'), disabled: true }]);
          setOpen(true);
        });
      }).catch(() => { setFiles([{ id: '__none', label: tr('noFiles'), disabled: true }]); setOpen(true); });
    };
    function MenuField({ name, model, shell, titleKey, hintKey, items }) {
      const [open, setOpen] = React.useState(false);
      const st = model.field(name);
      const current = items.find((item) => item.id === st.text);
      return row(name, { titleKey, hintKey,
        control: h('div', { style: controlsStyle },
          st.invalid ? h(P.Tag, { tone: 'danger' }, tr(invalidKeys[name] || 'invalidValue')) : null,
          h(P.Menu, { open, onClose: () => setOpen(false), selectedId: st.text, align: 'end', side: 'bottom', portal: true, items,
            onSelect: (id) => { model.edit(name, id); setOpen(false); },
            anchor: h(P.Button, { variant: 'outline', size: 'sm', disabled: !shell.writable, onClick: () => setOpen((v) => !v) }, current && current.short !== undefined ? current.short : st.text) })) });
    }
    // Path fields ride the stacked fieldRow (title + ⓘ + full-width input) with
    // the native dialog button underneath — the two-step file flow is unchanged.
    function FolderField({ name, model, shell, picker, idp, caption }) {
      return fieldRow(name, model, shell, undefined, { idp, span: true, caption, after: picker ? [h('div', { key: 'browse', style: controlsStyle },
        h(P.Button, { variant: 'ghost', size: 'sm', icon: h(P.IconFolderOpenOutlineRegular, { size: 14 }), disabled: !shell.writable,
          onClick: () => { pickFolder(picker).then((folder) => { if (folder) model.edit(name, folder); }).catch(() => {}); } }, tr('browse')))] : [] });
    }
    function FileField({ name, model, shell, picker, accept, idp }) {
      const [open, setOpen] = React.useState(false), [files, setFiles] = React.useState([]);
      return fieldRow(name, model, shell, undefined, { idp, span: true, after: picker ? [h('div', { key: 'choose', style: controlsStyle },
        h(P.Menu, { open, onClose: () => setOpen(false), align: 'start', side: 'bottom', portal: true, items: files,
          onSelect: (id) => { if (id !== '__none') model.edit(name, id); setOpen(false); },
          anchor: h(P.Button, { variant: 'ghost', size: 'sm', icon: h(P.IconFolderOpenOutlineRegular, { size: 14 }), disabled: !shell.writable,
            onClick: () => listFiles(picker, accept, setFiles, setOpen) }, tr('chooseFile')) }))] : [] });
    }
    // browserExecutablePath: a menu of the browsers the host status route found on
    // this machine (index.js detectedBrowsers), with the two-step file picker as the
    // fallback for installs it could not locate.
    function ExecutableField({ name, model, shell, picker, browsers, idp }) {
      const [detected, setDetected] = React.useState(false);
      const [open, setOpen] = React.useState(false), [files, setFiles] = React.useState([]);
      const current = model.field(name).text;
      const detectedItems = (browsers || []).length
        ? browsers.map((entry) => ({ id: entry.path, label: h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '7px', maxWidth: '380px' } }, h(P.FileTypeIcon, { path: entry.path, size: 16 }), h('span', null, entry.name), h(P.PathLabel, { path: entry.path })) }))
        : [{ id: '__none', label: tr('noDetectedBrowsers'), disabled: true }];
      return fieldRow(name, model, shell, undefined, { idp, span: true, after: [h('div', { key: 'pick', style: controlsStyle },
        h(P.Menu, { open: detected, onClose: () => setDetected(false), align: 'start', side: 'bottom', portal: true, items: detectedItems,
          selectedId: (browsers || []).some((entry) => entry.path === current) ? current : undefined,
          onSelect: (id) => { model.edit(name, id); setDetected(false); },
          anchor: h(P.Button, { variant: 'outline', size: 'sm', disabled: !shell.writable, onClick: () => setDetected((v) => !v) } , tr('detectedBrowsers')) }),
        h(P.Menu, { open, onClose: () => setOpen(false), align: 'start', side: 'bottom', portal: true, items: files,
          onSelect: (id) => { if (id !== '__none') model.edit(name, id); setOpen(false); },
          anchor: h(P.Button, { variant: 'ghost', size: 'sm', icon: h(P.IconFolderOpenOutlineRegular, { size: 14 }), disabled: !shell.writable,
            onClick: () => listFiles(picker, /\.(?:exe)$/i, setFiles, setOpen) }, tr('chooseFile')) })) ] });
    }
    function ShortcutRow({ name, model, shell }) {
      const [recording, setRecording] = React.useState(false), [note, setNote] = React.useState('');
      const st = model.field(name), m = meta[name] || {};
      React.useEffect(() => {
        if (!recording) return;
        if (!shell.writable) { setRecording(false); return; }
        const cancel = () => { setRecording(false); setNote(tr('recordCancelled')); };
        const keydown = (event) => {
          if (event.isComposing) return;
          event.preventDefault(); event.stopImmediatePropagation();
          if (event.key === 'Escape' || event.code === 'Escape') { cancel(); return; }
          if (event.repeat || ['Control', 'Alt', 'Shift', 'Meta', 'OS'].includes(event.key)) return;
          const chord = shortcutFromEvent(event);
          if (!chord) { setNote(tr('unsupportedKey')); return; }
          model.edit(name, chord); setNote(''); setRecording(false);
        };
        const timer = setTimeout(() => { setRecording(false); setNote(tr('recordTimedOut')); }, 15000);
        window.addEventListener('keydown', keydown, true);
        window.addEventListener('blur', cancel);
        return () => { clearTimeout(timer); window.removeEventListener('keydown', keydown, true); window.removeEventListener('blur', cancel); };
      }, [recording, shell.writable]);
      return h('div', { key: name, 'data-arya-shortcut': true, className: 'arya-item arya-span' },
        h('div', { className: 'arya-item-main' },
          titleSpan(m.label || name, m.hint),
          st.invalid ? h('span', { style: { marginTop: '4px' } }, h(P.Tag, { tone: 'danger' }, tr(invalidKeys[name] || 'invalidChord'))) : null),
        h('div', { style: controlsStyle },
          h(P.ShortcutKeys, { keys: ['Esc', ...(st.text ? st.text.split('+') : [])] }),
          !st.text ? h(P.Tag, { tone: 'quiet' }, tr('shortcutDefault')) : null,
          recording ? h('span', { style: descStyle }, tr('listening')) : null,
          h(P.Button, { variant: 'outline', size: 'sm', disabled: !shell.writable, onClick: () => { setNote(''); setRecording((v) => !v); } }, tr(recording ? 'cancelRecord' : st.text ? 'rerecord' : 'record')),
          st.text ? h(P.Button, { variant: 'ghost', size: 'sm', disabled: !shell.writable, onClick: () => { model.edit(name, ''); setNote(''); } }, tr('clearShortcut')) : null,
          note ? h('span', { style: descStyle }, note) : null));
    }
    // Status: three house stat cards (the bili Overview pattern) — a StateDot and
    // title header with fact chips, mono fact lines, and the collapsed technical
    // disclosure. A failure is exactly one card and never touches the form.
    function StatusSection({ status, statusError, writable, onResume, load }) {
      const [open, setOpen] = React.useState(false), [copied, setCopied] = React.useState(false);
      const engines = status?.engines || {}, lanes = status?.lanes || {}, takeover = status?.takeover || {}, versions = status?.engines?.versions || {};
      const modeName = (mode) => (mode ? ((tr('statusMode') || {})[String(mode).replace(/-/g, '')] || mode) : tr('statusNone'));
      const browser = lanes.browser, desktop = lanes.desktop;
      const chip = (tone, text) => h(P.Tag, { tone }, text);
      const fact = (key, labelKey, value) => h('div', { key, style: { display: 'flex', gap: '12px', justifyContent: 'space-between', alignItems: 'baseline', padding: '4px 0' } },
        h('span', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary,#61666b)' } }, tr(labelKey)),
        h('span', { style: monoStyle }, value));
      const statCard = (key, state, titleKey, facts, chips, foot) => h('div', { key, style: cardStyle },
        h('div', { style: { display: 'flex', alignItems: 'center', gap: '9px', padding: '11px 14px 8px' } },
          h(P.StateDot, { state }), h('span', { style: { fontSize: '13.5px', fontWeight: 600 } }, tr(titleKey)),
          chips && chips.length ? h('span', { style: { marginLeft: 'auto', display: 'flex', gap: '6px' } }, ...chips) : null),
        h('div', { style: { padding: '2px 14px 12px' } }, ...facts.filter(Boolean), foot || null));
      return h('div', { 'data-arya-status': 'true' },
        statusError && !status
          ? h('div', { style: { ...cardStyle, display: 'flex', gap: '9px', alignItems: 'center', padding: '12px 14px' } }, h(P.StateDot, { state: 'error' }), h('span', { style: titleStyle }, tr('statusUnavailable')))
          : h(React.Fragment, null,
            statCard('lane-browser', browser && browser.native ? 'done' : 'warning', 'statusLaneBrowser', [
              fact('f-engine', 'factEngine', 'agent-browser ' + (versions['agent-browser'] || '?')),
              browser ? fact('f-profile', 'factProfile', (browser.toolsProfile || '?') + (browser.toolCount != null ? ' · ' + toolWords(browser.toolCount, vaultToolsOf(browser), hostToolsOf(browser)) : '')) : null,
              browser ? fact('f-native', 'factNative', modeName(browser.nativeMode)) : null,
            ]),
            statCard('lane-desktop', desktop && desktop.nativeMode !== 'shim' && engines.elevated !== false ? 'done' : 'warning', 'statusLaneDesktop', [
              fact('f-engine', 'factEngine', 'agent-desktop ' + (versions['agent-desktop'] || '?')),
              desktop ? fact('f-tools', 'factTools', (desktop.toolCount != null ? desktop.toolCount + ' / ' + (desktop.toolsTotal != null ? desktop.toolsTotal : '?') : '?') + (desktop.via ? ' · ' + desktop.via : '') + (desktop.pixelTools === false ? ' · ' + tr('pixelToolsFactOff') : '')) : null,
            ], [engines.elevated === true ? chip('success', tr('elevatedYes')) : engines.elevated === false ? chip('danger', tr('elevatedNo')) : chip('quiet', tr('elevatedUnknown')),
              engines.lease ? (engines.lease.present ? chip('quiet', tr('leaseYes')) : chip('danger', tr('leaseNo'))) : null].filter(Boolean)),
            statCard('lane-session', takeover.running ? 'ongoing' : takeover.paused ? 'warning' : 'idle', 'statusLaneSession', [
              fact('f-state', 'factState', tr(takeover.running ? 'statusTakeoverRunning' : takeover.paused ? 'statusTakeoverPaused' : 'statusTakeoverIdle')),
            ], null, takeover.paused ? h('div', { style: { ...controlsStyle, marginTop: '6px' } },
              h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-resume': true, disabled: !writable, onClick: onResume }, tr('resume'))) : null)),
        h(P.DisclosureRow, { icon: h(P.IconDataOutlineRegular, { size: 14 }), title: tr('technical'), open, expandable: true, onToggle: () => setOpen((v) => !v) },
          status ? h('div', null,
            h(P.JsonBlock, { label: 'status json', payload: status, truncatedLabel: (total) => tr('truncatedAt') + total }),
            h(P.Button, { variant: 'ghost', size: 'sm', onClick: () => { Promise.resolve(P.writeClipboard(JSON.stringify(status, null, 2))).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(() => {}); } }, copied ? tr('copied') : tr('copy')))
            : h('span', { style: descStyle }, tr('statusUnavailable'))));
    }
    // ---------------------------------------------------------------- password vault
    // Settings -> Computer Use -> Password vault. The page talks only to the
    // host's loopback vault route: GET lists entries (label, site, username,
    // whenToUse and instructions - never a password), POST adds, updates or
    // deletes one. The password input is write-only: it is cleared after every
    // save, and the host never sends a saved password back to this page or to
    // the model.
    //
    // 2.1.0: the tab is a card grid with a search box, an empty state, a styled
    // notice and an add/edit dialog. The data-arya-vault* attributes are the
    // contract the tests and the harness read.
    //
    // 2.2.0: every sign-in can carry two optional notes for the agent - "When
    // to use this login" (one line of keywords) and "How to sign in - for the
    // agent" (the steps a plain password does not cover). The card shows the
    // keywords under the host and an "Agent guide" chip beside the username;
    // the chip opens the instructions. The dialog is a two-column sheet whose
    // right column is headed "For your agent". An older entry's notes text is
    // shown in "When to use this login" (the host maps notes -> whenToUse).
    //
    // 2.3.0: a guide can be exported from a card ("Export guide...": the notes in a
    // versioned JSON file, never the password) and another imported ("Import guide...":
    // a new entry with no password yet - "Password not set" until its owner sets one).
    // The agent may PROPOSE its own notes through vault_learn; the proposal waits in
    // the header count and a strip on the card, and only the person can Approve or
    // Reject it here (the approval prompt). Approved text is marked "written by the
    // agent". Pending proposals arrive in the GET's pendingGuides list.
     // 2.3.0 whole-inventory: "Export all guides..." saves ONE backup file of every
     // login's guide (never a password); the same Import control accepts a backup as
     // well as a single guide (the host tells them apart by kind) and previews how
     // many logins are new, already in the vault (skipped) or refused, each refused
     // item with its reason.
    const vaultCss = `
      [data-arya-vault]{--v-fg:var(--dsw-alias-label-primary,CanvasText);--v-muted:var(--dsw-alias-label-secondary,#61666b);--v-subtle:var(--dsw-alias-label-tertiary,#81858c);--v-line:var(--dsw-alias-border-l2,rgba(128,128,128,.22));--v-line-strong:var(--dsw-alias-border-l3,rgba(128,128,128,.34));--v-card:var(--dsw-alias-bg-layer-1,Canvas);--v-sunk:var(--dsw-alias-bg-module-platform,color-mix(in srgb,CanvasText 4%,Canvas));--v-hover:var(--dsw-alias-interactive-bg-hover,rgba(128,128,128,.1));--v-accent:var(--dsw-alias-state-business-primary,#4176e6);--v-danger:var(--dsw-alias-state-error-primary,#d9414a);--v-ok:var(--dsw-alias-state-success-primary,#1a9b5c);--v-shadow:0 24px 64px rgba(0,0,0,.32),0 10px 24px rgba(0,0,0,.16);--v-dialog-bg:var(--dsw-alias-bg-layer-2,var(--dsw-alias-bg-layer-1,#ffffff));--v-dialog-line:color-mix(in srgb,var(--v-fg) 20%,transparent);--v-field-bg:color-mix(in srgb,var(--v-fg) 5%,var(--v-dialog-bg));--v-field-line:color-mix(in srgb,var(--v-fg) 26%,transparent);--v-scrim:rgba(6,8,12,.56);color:var(--v-fg);font-size:13px}
      [data-arya-vault] *{box-sizing:border-box}
      [data-arya-vault] .v-head{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      [data-arya-vault] .v-head-icon{flex:none;width:32px;height:32px;border-radius:9px;display:flex;align-items:center;justify-content:center;color:var(--v-accent);background:color-mix(in srgb,var(--v-accent) 13%,transparent)}
      [data-arya-vault] .v-head-icon svg{width:17px;height:17px}
      [data-arya-vault] .v-head-text{min-width:0;display:flex;flex-direction:column;gap:1px}
      [data-arya-vault] .v-title{margin:0;font-size:15px;font-weight:600;line-height:1.35}
      [data-arya-vault] .v-count{font-size:12px;color:var(--v-muted)}
      [data-arya-vault] .v-tools{margin-left:auto;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      [data-arya-vault] .v-search{position:relative;display:flex;align-items:center}
      [data-arya-vault] .v-search svg{position:absolute;left:9px;width:14px;height:14px;color:var(--v-subtle);pointer-events:none}
      [data-arya-vault] .v-search .v-input{width:240px;height:32px;padding-left:28px;font-size:12.5px}
       [data-arya-vault] .v-intro{margin:8px 0 14px;font-size:12.5px;line-height:1.5;color:var(--v-muted);max-width:78ch}
       [data-arya-vault] .v-how{margin:-8px 0 14px;font-size:12.5px;line-height:1.5;color:var(--v-muted);max-width:78ch}
       [data-arya-vault] .v-how summary{cursor:pointer;width:fit-content;color:var(--v-fg)}
       [data-arya-vault] .v-how p{margin:6px 0 0}
      [data-arya-vault] .v-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;border:0.5px solid var(--v-line-strong);background:transparent;color:var(--v-fg);font:inherit;font-size:12.5px;font-weight:500;cursor:pointer;white-space:nowrap;transition:background .12s,border-color .12s,color .12s}
      [data-arya-vault] .v-btn:hover{background:var(--v-hover)}
      [data-arya-vault] .v-btn:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:2px}
      [data-arya-vault] .v-btn:disabled{opacity:.55;cursor:default}
      [data-arya-vault] .v-btn svg{width:14px;height:14px;flex:none}
      [data-arya-vault] .v-btn-primary{background:var(--v-accent);border-color:transparent;color:#fff}
      [data-arya-vault] .v-btn-primary:hover{background:color-mix(in srgb,var(--v-accent) 86%,#000)}
      [data-arya-vault] .v-btn-ghost{border-color:transparent;color:var(--v-muted)}
      [data-arya-vault] .v-btn-ghost:hover{color:var(--v-fg);background:var(--v-hover)}
      [data-arya-vault] .v-btn-danger{border-color:color-mix(in srgb,var(--v-danger) 50%,transparent);color:var(--v-danger)}
      [data-arya-vault] .v-btn-danger:hover{background:color-mix(in srgb,var(--v-danger) 10%,transparent)}
      [data-arya-vault] .v-btn-sm{height:28px;padding:0 9px;font-size:12px}
      [data-arya-vault] .v-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:12px}
      [data-arya-vault] .v-card{display:flex;flex-direction:column;gap:10px;min-width:0;padding:13px 14px 11px;border:0.5px solid var(--v-line);border-radius:14px;background:var(--v-card);transition:border-color .15s,box-shadow .15s}
      [data-arya-vault] .v-card:hover,[data-arya-vault] .v-card:focus-within{border-color:var(--v-line-strong);box-shadow:0 4px 14px rgba(0,0,0,.07)}
      [data-arya-vault] .v-card-top{display:flex;align-items:center;gap:10px;min-width:0}
      [data-arya-vault] .v-avatar{flex:none;width:36px;height:36px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:#fff;font-size:14px;font-weight:600;letter-spacing:.01em;box-shadow:inset 0 0 0 1px rgba(255,255,255,.18)}
      [data-arya-vault] .v-card-id{min-width:0;flex:1;display:flex;flex-direction:column;gap:1px}
      [data-arya-vault] .v-card-label{font-size:13.5px;font-weight:600;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      [data-arya-vault] .v-card-host{font-size:12px;color:var(--v-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      [data-arya-vault] .v-card-when{font-size:11.5px;line-height:1.4;color:var(--v-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      [data-arya-vault] .v-card-date{flex:none;align-self:flex-start;font-size:11px;color:var(--v-subtle);padding-top:2px}
      [data-arya-vault] .v-rows{margin:0;display:flex;flex-direction:column;gap:5px}
      [data-arya-vault] .v-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;min-width:0}
      [data-arya-vault] .v-row dt{flex:none;font-size:12px;color:var(--v-muted)}
      [data-arya-vault] .v-row dd{margin:0;min-width:0;font-size:12.5px;text-align:right;overflow-wrap:anywhere}
      [data-arya-vault] .v-mask{font-family:var(--ds-font-family-code,ui-monospace,monospace);letter-spacing:.1em;color:var(--v-muted);white-space:nowrap}
      [data-arya-vault] .v-mask-note{font-family:inherit;letter-spacing:normal;font-size:11px;margin-left:6px;opacity:.72}
      [data-arya-vault] .v-chip{display:inline-flex;align-items:center;gap:3px;margin-left:6px;padding:1px 8px;border-radius:999px;font:inherit;font-size:10.5px;font-weight:600;letter-spacing:.01em;line-height:1.6;color:var(--v-accent);background:color-mix(in srgb,var(--v-accent) 12%,transparent);border:0.5px solid color-mix(in srgb,var(--v-accent) 32%,transparent);vertical-align:1px;white-space:nowrap}
      [data-arya-vault] button.v-chip{cursor:pointer}
      [data-arya-vault] button.v-chip:hover{background:color-mix(in srgb,var(--v-accent) 20%,transparent)}
      [data-arya-vault] button.v-chip:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:2px}
      [data-arya-vault] .v-guide{margin:0;padding:9px 11px;border-radius:10px;border:0.5px solid var(--v-line);background:var(--v-field-bg);font-size:12px;line-height:1.5;color:var(--v-fg);white-space:pre-wrap;overflow-wrap:anywhere;max-height:170px;overflow-y:auto}
      [data-arya-vault] .v-guide-head{font-size:11px;font-weight:600;color:var(--v-muted);margin:0 0 3px;white-space:normal}
      [data-arya-vault] .v-notes{margin:0;font-size:12px;line-height:1.45;color:var(--v-muted);white-space:pre-wrap;overflow-wrap:anywhere}
      [data-arya-vault] .v-card-actions{display:flex;align-items:center;justify-content:flex-end;gap:6px;margin-top:auto;padding-top:2px;flex-wrap:wrap}
      [data-arya-vault] .v-empty{display:flex;flex-direction:column;align-items:center;text-align:center;gap:8px;padding:30px 20px 26px;border:1px dashed var(--v-line-strong);border-radius:14px;background:var(--v-sunk)}
      [data-arya-vault] .v-empty-art{width:52px;height:52px;border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--v-accent);background:color-mix(in srgb,var(--v-accent) 12%,transparent);margin-bottom:2px}
      [data-arya-vault] .v-empty-art svg{width:24px;height:24px}
      [data-arya-vault] .v-empty-title{margin:0;font-size:14px;font-weight:600}
      [data-arya-vault] .v-empty-text{margin:0 0 6px;font-size:12.5px;line-height:1.5;color:var(--v-muted);max-width:400px}
      [data-arya-vault] .v-loading{display:flex;flex-direction:column;gap:10px}
      [data-arya-vault] .v-skel{height:86px;border-radius:14px;background:linear-gradient(100deg,var(--v-sunk) 30%,color-mix(in srgb,var(--v-sunk) 60%,var(--v-line)) 50%,var(--v-sunk) 70%);background-size:220% 100%;animation:v-shimmer 1.3s linear infinite}
      [data-arya-vault] .v-loading-text{font-size:12px;color:var(--v-muted)}
      @keyframes v-shimmer{from{background-position:120% 0}to{background-position:-100% 0}}
      [data-arya-vault] .v-notice{display:flex;align-items:flex-start;gap:8px;margin:0 0 12px;padding:9px 12px;border-radius:10px;border:0.5px solid var(--v-line);font-size:12.5px;line-height:1.45}
      [data-arya-vault] .v-notice svg{width:15px;height:15px;flex:none;margin-top:1px}
      [data-arya-vault] .v-notice-ok{border-color:color-mix(in srgb,var(--v-ok) 38%,transparent);background:color-mix(in srgb,var(--v-ok) 10%,transparent)}
      [data-arya-vault] .v-notice-ok svg{color:var(--v-ok)}
      [data-arya-vault] .v-notice-error{border-color:color-mix(in srgb,var(--v-danger) 42%,transparent);background:color-mix(in srgb,var(--v-danger) 10%,transparent)}
      [data-arya-vault] .v-notice-error svg{color:var(--v-danger)}
      [data-arya-vault] .v-notice .v-grow{flex:1;min-width:0;overflow-wrap:anywhere}
      [data-arya-vault] .v-overlay{position:fixed;inset:0;z-index:1000;display:flex;align-items:flex-start;justify-content:center;padding:6vh 16px 24px;overflow-y:auto;background:var(--v-scrim)}
      [data-arya-vault] .v-dialog{width:min(720px,100%);background:var(--v-dialog-bg);color:var(--v-fg);border:1px solid var(--v-dialog-line);border-radius:16px;box-shadow:var(--v-shadow);padding:18px 18px 16px;animation:v-pop .16s ease-out}
      @keyframes v-pop{from{transform:translateY(4px) scale(.99)}to{transform:none}}
      [data-arya-vault] .v-dialog-head{display:flex;align-items:flex-start;gap:10px;margin-bottom:14px}
      [data-arya-vault] .v-dialog-head .v-head-icon{margin-top:1px}
      [data-arya-vault] .v-dialog-title{margin:0;font-size:15px;font-weight:600;line-height:1.35;flex:1}
      [data-arya-vault] .v-dialog-sub{margin:3px 0 0;font-size:12px;line-height:1.45;color:var(--v-muted)}
      [data-arya-vault] .v-iconbtn{flex:none;width:28px;height:28px;border:0;border-radius:8px;background:transparent;color:var(--v-muted);font-size:18px;line-height:1;cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
      [data-arya-vault] .v-iconbtn:hover{background:var(--v-hover);color:var(--v-fg)}
      [data-arya-vault] .v-iconbtn:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:2px}
      [data-arya-vault] .v-form-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:14px 20px;align-items:start}
      [data-arya-vault] .v-col{display:flex;flex-direction:column;gap:12px;min-width:0}
      [data-arya-vault] .v-agent{border-left:1px solid var(--v-dialog-line);padding-left:18px}
      [data-arya-vault] .v-agent-head{display:flex;flex-direction:column;gap:2px;margin:0 0 -2px}
      [data-arya-vault] .v-agent-title{font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--v-muted)}
      [data-arya-vault] .v-agent-sub{font-size:11.5px;line-height:1.45;color:var(--v-subtle)}
      [data-arya-vault] .v-form-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px 14px}
      [data-arya-vault] .v-field{display:flex;flex-direction:column;gap:4px;min-width:0}
      [data-arya-vault] .v-field-wide{grid-column:1/-1}
      [data-arya-vault] .v-label{font-size:12px;font-weight:600}
      [data-arya-vault] .v-hint{font-size:11.5px;line-height:1.4;color:var(--v-muted)}
      [data-arya-vault] .v-counter{font-size:11.5px;line-height:1.4;color:var(--v-muted);font-variant-numeric:tabular-nums}
      [data-arya-vault] .v-counter.v-over{color:var(--v-danger);font-weight:600}
      [data-arya-vault] .v-input{width:100%;height:34px;padding:0 10px;border:1px solid var(--v-field-line);border-radius:8px;background:var(--v-field-bg);color:inherit;font:inherit;font-size:13px;transition:border-color .12s,box-shadow .12s}
      [data-arya-vault] .v-input::placeholder{color:var(--v-subtle)}
      [data-arya-vault] .v-input:focus{outline:none;border-color:var(--v-accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--v-accent) 22%,transparent)}
      [data-arya-vault] .v-input:disabled{opacity:.6}
      [data-arya-vault] .v-textarea{height:auto;min-height:128px;padding:8px 10px;line-height:1.5;font-size:12.5px;resize:vertical}
      [data-arya-vault] .v-pw-wrap{position:relative;display:flex}
      [data-arya-vault] .v-pw-wrap .v-input{padding-right:38px}
      [data-arya-vault] .v-eye{position:absolute;right:4px;top:50%;transform:translateY(-50%);width:28px;height:28px;border:0;border-radius:7px;background:transparent;color:var(--v-muted);cursor:pointer;display:inline-flex;align-items:center;justify-content:center}
      [data-arya-vault] .v-eye:hover{background:var(--v-hover);color:var(--v-fg)}
      [data-arya-vault] .v-eye:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:1px}
      [data-arya-vault] .v-eye svg{width:16px;height:16px}
      [data-arya-vault] .v-dialog-error{display:flex;align-items:flex-start;gap:8px;margin:12px 0 0;padding:8px 11px;border-radius:10px;border:0.5px solid color-mix(in srgb,var(--v-danger) 42%,transparent);background:color-mix(in srgb,var(--v-danger) 10%,transparent);font-size:12.5px;line-height:1.45}
      [data-arya-vault] .v-dialog-error svg{width:15px;height:15px;flex:none;margin-top:1px;color:var(--v-danger)}
      [data-arya-vault] .v-dialog-error .v-grow{flex:1;min-width:0;overflow-wrap:anywhere}
      [data-arya-vault] .v-dialog-actions{display:flex;align-items:center;justify-content:flex-end;gap:8px;margin-top:16px}
      [data-arya-vault] .v-dialog-actions .v-busy{margin-right:auto;font-size:12px;color:var(--v-muted)}
      @media (max-width:640px){[data-arya-vault] .v-form-cols{grid-template-columns:minmax(0,1fr)}[data-arya-vault] .v-agent{border-left:0;padding-left:0;border-top:1px solid var(--v-dialog-line);padding-top:12px}}
      @media (max-width:600px){[data-arya-vault] .v-tools{width:100%;margin-left:0}[data-arya-vault] .v-search{flex:1}[data-arya-vault] .v-search .v-input{width:100%}[data-arya-vault] .v-overlay{padding:3vh 10px 16px}}
      @media (prefers-reduced-motion:reduce){[data-arya-vault] .v-card,[data-arya-vault] .v-btn,[data-arya-vault] .v-input{transition:none}[data-arya-vault] .v-dialog{animation:none}[data-arya-vault] .v-skel{animation:none;background:var(--v-sunk)}}
      [data-arya-vault] .v-sheet{width:min(560px,100%);background:var(--v-dialog-bg);color:var(--v-fg);border:1px solid var(--v-dialog-line);border-radius:16px;box-shadow:var(--v-shadow);padding:18px 18px 16px;animation:v-pop .16s ease-out;display:flex;flex-direction:column;max-height:calc(100vh - 40px)}
      [data-arya-vault] .v-sheet-body{overflow-y:auto;min-height:0;padding-right:2px}
      [data-arya-vault] .v-sheet-foot{display:flex;align-items:center;gap:8px;margin-top:14px;padding-top:4px;flex:none;flex-wrap:wrap}
      [data-arya-vault] .v-sheet-foot .v-grow{flex:1}
      [data-arya-vault] .v-sheet-sec{margin:12px 0 6px;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:var(--v-muted)}
      [data-arya-vault] .v-secure{display:flex;align-items:flex-start;gap:8px;margin:2px 0 10px;padding:8px 11px;border-radius:10px;border:0.5px solid color-mix(in srgb,var(--v-ok) 38%,transparent);background:color-mix(in srgb,var(--v-ok) 10%,transparent);font-size:12.5px;line-height:1.45}
      [data-arya-vault] .v-secure svg{width:15px;height:15px;flex:none;margin-top:1px;color:var(--v-ok)}
      [data-arya-vault] .v-preview{margin:0;display:flex;flex-direction:column;gap:6px;padding:10px 12px;border-radius:10px;border:0.5px solid var(--v-line);background:var(--v-sunk)}
      [data-arya-vault] .v-preview .v-row{flex-direction:column;align-items:stretch;gap:2px}
      [data-arya-vault] .v-preview .v-row dt{flex:none}
      [data-arya-vault] .v-preview .v-row dd{text-align:left;white-space:pre-wrap}
      [data-arya-vault] .v-preview-scroll{white-space:pre-wrap;overflow-wrap:anywhere;outline-offset:2px}
      [data-arya-vault] .v-preview-tall{max-height:220px;overflow:auto}
      [data-arya-vault] .v-preview-short{max-height:180px;overflow:auto}
      [data-arya-vault] .v-muted{color:var(--v-muted)}
      [data-arya-vault] .v-pending-strip{display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 10px;border-radius:8px;font-size:12px;line-height:1.4;background:color-mix(in srgb,var(--v-accent) 10%,transparent);color:var(--v-fg)}
      [data-arya-vault] .v-pending-strip > svg{width:14px;height:14px;flex:none;color:var(--v-accent)}
      [data-arya-vault] .v-pending-strip .v-grow{flex:1;min-width:130px}
      [data-arya-vault] .v-chip-warn{color:var(--v-muted);background:var(--v-sunk);border-color:var(--v-line-strong)}
      [data-arya-vault] .v-needpw{display:inline-flex;align-items:center;gap:4px;flex-wrap:wrap;justify-content:flex-end}
      [data-arya-vault] .v-agentby{font-size:11.5px;color:var(--v-subtle);margin-left:6px;white-space:nowrap}
      [data-arya-vault] .v-needpw-hint{font-size:12px;color:var(--v-muted);margin:6px 0 0}
      [data-arya-vault] .v-guide-top{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;font-weight:600;color:var(--v-accent);margin:0 0 6px;white-space:normal}
      [data-arya-vault] .v-guide-top .v-grow{flex:1;min-width:130px}
      [data-arya-vault] .v-guide-note{font-size:11.5px;line-height:1.45;color:var(--v-muted);margin:0 0 6px;white-space:normal}
      [data-arya-vault] .v-guide-bar{display:flex;align-items:center;gap:8px;margin:0 0 4px;white-space:normal}
      [data-arya-vault] .v-guide-bar .v-grow{flex:1}
      [data-arya-vault] .v-guide-by{font-size:12px;color:var(--v-subtle);font-weight:500}
      [data-arya-vault] .v-empty-notes{margin-top:10px}
      [data-arya-vault] .v-notice-info{border-color:var(--v-line-strong);background:var(--v-sunk)}
      [data-arya-vault] .v-notice-info svg{color:var(--v-muted)}
      [data-arya-vault] .v-sheet .v-notice{margin:10px 0 0}
      [data-arya-vault] .v-import-row{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:8px}
      [data-arya-vault] .v-import-file{font-size:12px;color:var(--v-muted);overflow-wrap:anywhere}
      [data-arya-vault] .v-import-clash{margin:10px 0 0;font-size:12.5px;color:var(--v-muted)}
      [data-arya-vault] .v-all-count{margin:0 0 8px;font-size:13px;font-weight:600}
      [data-arya-vault] .v-all-list{display:flex;flex-direction:column;border:0.5px solid var(--v-line);border-radius:10px;max-height:240px;overflow-y:auto;background:var(--v-card)}
      [data-arya-vault] .v-all-row{display:flex;align-items:baseline;justify-content:space-between;gap:12px;padding:7px 11px;border-top:0.5px solid var(--v-line);font-size:12.5px;min-width:0}
      [data-arya-vault] .v-all-row:first-child{border-top:0}
      [data-arya-vault] .v-all-label{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      [data-arya-vault] .v-all-meta{color:var(--v-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
      [data-arya-vault] .v-inv-line{margin:8px 0 0;font-size:12.5px;line-height:1.45}
      [data-arya-vault] .v-inv-list{margin:4px 0 0;padding-left:18px;font-size:12.5px;line-height:1.45;color:var(--v-muted);max-height:132px;overflow-y:auto}
      [data-arya-vault] .v-inv-list li{overflow-wrap:anywhere}
      [data-arya-vault] .v-inv-refused{color:var(--v-danger);font-weight:600}
      [data-arya-vault] .v-hairline{border:0;border-top:0.5px solid var(--v-line);margin:14px 0 2px}
      [data-arya-vault] .v-approve-intro{margin:0 0 12px;font-size:12.5px;line-height:1.5;color:var(--v-fg)}
      [data-arya-vault] .v-approve-field{margin:0 0 14px}
      [data-arya-vault] .v-approve-head{display:flex;align-items:center;gap:8px;margin:0 0 6px;font-size:12.5px;font-weight:600}
      [data-arya-vault] .v-nochange{margin-left:auto;font-size:11px;font-weight:500;color:var(--v-muted);padding:1px 8px;border-radius:999px;border:0.5px solid var(--v-line-strong);white-space:nowrap}
      [data-arya-vault] .v-approve-label{display:block;font-size:11px;font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--v-muted);margin:0 0 4px}
      [data-arya-vault] .v-approve-cols{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:10px 14px}
      [data-arya-vault] .v-approve-now,[data-arya-vault] .v-approve-new{margin:0;padding:8px 10px;border-radius:10px;min-height:44px;max-height:140px;overflow:auto;font-size:12.5px;line-height:1.5;white-space:pre-wrap;overflow-wrap:anywhere;background:var(--v-sunk);border:0.5px solid var(--v-line);outline-offset:2px}
      [data-arya-vault] .v-approve-new{background:color-mix(in srgb,var(--v-accent) 8%,transparent);border-left:2px solid var(--v-accent)}
      [data-arya-vault] .v-approve-new .v-muted{font-style:italic}
      [data-arya-vault] .v-approve-actions{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:16px;flex-wrap:wrap}
      [data-arya-vault] .v-approve-actions .v-right{display:flex;gap:8px;margin-left:auto}
      [data-arya-vault] .v-approve-foot{margin:10px 0 0;font-size:11.5px;line-height:1.45;color:var(--v-muted)}
      [data-arya-vault] .v-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
      [data-arya-vault] .v-check{display:inline-flex;align-items:center;gap:8px;font-size:12.5px;line-height:1.4;cursor:pointer}
      [data-arya-vault] .v-check input{flex:none;width:15px;height:15px;margin:0;accent-color:var(--v-accent)}
      [data-arya-vault] .v-check input:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:2px}
      [data-arya-vault] .v-radio-group{display:flex;flex-wrap:wrap;gap:6px 14px}
      [data-arya-vault] .v-radio{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;line-height:1.4;cursor:pointer}
      [data-arya-vault] .v-radio input{flex:none;width:15px;height:15px;margin:0;accent-color:var(--v-accent)}
      [data-arya-vault] .v-radio input:focus-visible{outline:2px solid color-mix(in srgb,var(--v-accent) 70%,transparent);outline-offset:2px}
      [data-arya-vault] .v-remmark{font-weight:400}
      @media (max-width:420px){[data-arya-vault] .v-radio-group{flex-direction:column}}
      @media (max-width:640px){[data-arya-vault] .v-approve-cols{grid-template-columns:minmax(0,1fr)}}
      @media (max-width:600px){[data-arya-vault] .v-sheet{width:100%}[data-arya-vault] .v-sheet-foot .v-btn{width:100%}[data-arya-vault] .v-sheet-foot .v-foot-copy{order:1}[data-arya-vault] .v-sheet-foot .v-foot-save{order:2}[data-arya-vault] .v-sheet-foot .v-foot-close{order:3}}
    `;
    // The two agent notes are optional and bounded; the same limits are enforced by the host (mcp/vault.mjs).
    const VAULT_WHEN_MAX = 300, VAULT_INSTR_MAX = 4000, VAULT_INSTR_LINES_MAX = 40;
    const VAULT_IMPORT_FILE_MAX = 2 * 1024 * 1024; // a whole-inventory backup is at most 2 MB (mcp/login-inventory.mjs)
    function VaultSection() {
      const [entries, setEntries] = React.useState([]);
      const [pendingGuides, setPendingGuides] = React.useState([]);
      const [loaded, setLoaded] = React.useState(false);
      const [loadError, setLoadError] = React.useState('');
      const [notice, setNotice] = React.useState(null); // { kind: 'ok' | 'error' | 'info', text }
      const [busy, setBusy] = React.useState(false);
      const [query, setQuery] = React.useState('');
      // editingId === null: dialog closed; 'new': adding; any other string: the entry id being edited.
      const [editingId, setEditingId] = React.useState(null);
      const [confirmId, setConfirmId] = React.useState(null);
      const [guideOpenId, setGuideOpenId] = React.useState(null);
      const [label, setLabel] = React.useState('');
      const [site, setSite] = React.useState('');
      const [username, setUsername] = React.useState('');
      const [password, setPassword] = React.useState('');
      const [showPassword, setShowPassword] = React.useState(false);
      const [whenToUse, setWhenToUse] = React.useState('');
      const [instructions, setInstructions] = React.useState('');
      const [rememberMe, setRememberMe] = React.useState(''); // '' not set | 'yes' | 'no'
      const [lane, setLane] = React.useState(''); // 2.4.0: custom browser lane name; blank = its own lane
      const [laneShared, setLaneShared] = React.useState(false); // true = use the shared browser session
      const [dialogError, setDialogError] = React.useState('');
      // 2.3.0 dialog state: focus the password field (Set password), a guide written
      // by the agent, an entry imported without a password, and what the entry said
      // when the dialog opened (to tell whether the person changed the notes).
      const [focusPassword, setFocusPassword] = React.useState(false);
      const [editingAgent, setEditingAgent] = React.useState(false);
      const [editingNeedsPw, setEditingNeedsPw] = React.useState(false);
      const [editingOriginal, setEditingOriginal] = React.useState({ when: '', instr: '', pending: false, remember: '' });
      // sheets: 'export' | 'import' | null; the approval prompt has its own id.
      const [sheet, setSheet] = React.useState(null);
      const [exportId, setExportId] = React.useState(null);
      const [exportData, setExportData] = React.useState(null); // { guide, fileName, text, entry }
      const [exportError, setExportError] = React.useState('');
      const [exportNotice, setExportNotice] = React.useState(null); // { kind, text }
      const [copied, setCopied] = React.useState(false);
      const [importText, setImportText] = React.useState('');
      const [importFile, setImportFile] = React.useState('');
      const [importPreview, setImportPreview] = React.useState(null); // { guide, labelClash }
      const [importError, setImportError] = React.useState('');
      const [importBusy, setImportBusy] = React.useState(false);
      const [importReady, setImportReady] = React.useState(false);
      // 2.3.0 whole-inventory: a backup preview { total, added, skipped, refused, addedItems, skippedItems, refusedItems }
      const [importInventory, setImportInventory] = React.useState(null);
      // 2.3.0 "Export all guides…": { count, fileName, text, bundle }
      const [allExport, setAllExport] = React.useState(null);
      const [allExportError, setAllExportError] = React.useState('');
      const [allExportNotice, setAllExportNotice] = React.useState(null);
      const [allCopied, setAllCopied] = React.useState(false);
      const [approvalId, setApprovalId] = React.useState(null);
      const [approvalBusy, setApprovalBusy] = React.useState(false);
      const firstField = React.useRef(null);
      const rejectButton = React.useRef(null);
      const copyButton = React.useRef(null);
      const copyAllButton = React.useRef(null);
      const importBox = React.useRef(null);
      const fileInput = React.useRef(null);
      const copyTimer = React.useRef(null);
      const importSeq = React.useRef(0);
      const importNow = React.useRef(false);
      const isEdit = editingId !== null && editingId !== 'new';
      const dialogOpen = editingId !== null;
      const say = (kind, text) => setNotice(text ? { kind, text } : null);
      const pendingOf = (entryId) => pendingGuides.find((p) => p.entryId === entryId) || null;
      const approval = approvalId ? pendingGuides.find((p) => p.id === approvalId) || null : null;
      const resetFields = () => { setLabel(''); setSite(''); setUsername(''); setPassword(''); setShowPassword(false); setWhenToUse(''); setInstructions(''); setRememberMe(''); setLane(''); setLaneShared(false); setDialogError(''); setFocusPassword(false); };
      const resetImport = () => { setImportText(''); setImportFile(''); setImportPreview(null); setImportInventory(null); setImportError(''); setImportBusy(false); setImportReady(false); };
      // 3.2.1: the vault route needs the app-session capability token in a custom
      // header (never a query string). Same renderer bootstrap as the secure card.
      const vaultGet = () => Promise.resolve(secureCapability()).then((tok) => fetch(VAULT_PATH, { credentials: 'same-origin', headers: { 'x-aryavault-token': tok } }));
      const load = React.useCallback(() => vaultGet()
        .then((response) => (response.ok ? response.json() : Promise.reject(Error(String(response.status)))))
        .then((body) => { setLoaded(true); if (body && body.ok && Array.isArray(body.entries)) { setEntries(body.entries); setPendingGuides(Array.isArray(body.pendingGuides) ? body.pendingGuides : []); setLoadError(''); } else { setLoadError(tr('vaultLoaded')); } })
        .catch(() => { setLoaded(true); setLoadError(tr('vaultLoaded')); }), []);
      React.useEffect(() => { load(); }, [load]);
      // 2.3.0: while the page is open, pick up what the agent proposed (vault_learn)
      // or the person decided elsewhere. A quiet refetch; a dialog or sheet keeps
      // the draft it has, and the change shows after it closes. Nothing is stolen.
      React.useEffect(() => {
        const timer = setInterval(() => {
          if (editingId !== null || sheet !== null || approvalId !== null) return;
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
          vaultGet().then((r) => (r.ok ? r.json() : null))
            .then((body) => { if (body && body.ok && Array.isArray(body.entries)) { setEntries(body.entries); setPendingGuides(Array.isArray(body.pendingGuides) ? body.pendingGuides : []); } })
            .catch(() => { /* the next tick tries again */ });
        }, 2500);
        return () => clearInterval(timer);
      }, [editingId, sheet, approvalId]);
      // The dialog: focus the first field (Label, or Password for "Set password") when it opens, close on Escape.
      React.useEffect(() => {
        if (!dialogOpen) return undefined;
        const focus = setTimeout(() => { try { const target = focusPassword ? document.getElementById('arya-vault-f-password') : firstField.current; if (target) target.focus(); } catch { /* not mounted */ } }, 30);
        const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); if (!busy) closeDialog(); } };
        document.addEventListener('keydown', onKey, true);
        return () => { clearTimeout(focus); document.removeEventListener('keydown', onKey, true); };
      }, [dialogOpen, busy, focusPassword]);
      // Sheets and the approval prompt close on Escape without deciding anything.
      React.useEffect(() => {
        if (!sheet && !approvalId) return undefined;
        const onKey = (event) => {
          if (event.key !== 'Escape') return;
          event.preventDefault(); event.stopPropagation();
          if (approvalId) { if (!approvalBusy) setApprovalId(null); return; }
          if (importBusy) return;
          closeSheet();
        };
        document.addEventListener('keydown', onKey, true);
        return () => document.removeEventListener('keydown', onKey, true);
      }, [sheet, approvalId, approvalBusy, importBusy]);
      // A success (or neutral) notice fades after a few seconds; an error stays until the next action.
      React.useEffect(() => {
        if (!notice || notice.kind === 'error') return undefined;
        const timer = setTimeout(() => setNotice((now) => (now === notice ? null : now)), 5000);
        return () => clearTimeout(timer);
      }, [notice]);
      // The approval prompt opens with focus on Reject (the safe default).
      React.useEffect(() => {
        if (!approval) return undefined;
        const focus = setTimeout(() => { try { if (rejectButton.current) rejectButton.current.focus(); } catch { /* not mounted */ } }, 40);
        return () => clearTimeout(focus);
      }, [approvalId]);
      // Export sheet: ask the host for the guide built from the CURRENT saved text, then focus Copy guide.
      React.useEffect(() => {
        if (sheet !== 'export' || !exportId) return undefined;
        let live = true;
        const entryNow = entries.find((e) => e.id === exportId) || null;
        setExportData(null); setExportError(''); setExportNotice(null); setCopied(false);
        post({ action: 'export', id: exportId })
          .then((body) => { if (live && body && body.text) setExportData({ guide: body.guide, fileName: body.fileName, text: body.text, entry: entryNow }); else if (live) setExportError(tr('vaultExportFailed')); })
          .catch(() => { if (live) setExportError(tr('vaultExportFailed')); });
        return () => { live = false; };
      }, [sheet, exportId]);
      React.useEffect(() => {
        if (sheet !== 'export' || !exportData) return undefined;
        const focus = setTimeout(() => { try { if (copyButton.current) copyButton.current.focus(); } catch { /* not mounted */ } }, 40);
        return () => clearTimeout(focus);
      }, [sheet, exportData]);
      // Export-all sheet: the host builds one backup of every login's guide (never a password), then focus Copy backup.
      React.useEffect(() => {
        if (sheet !== 'export-all') return undefined;
        let live = true;
        setAllExport(null); setAllExportError(''); setAllExportNotice(null); setAllCopied(false);
        post({ action: 'export-all' })
          .then((body) => { if (live && body && typeof body.text === 'string') setAllExport({ count: body.count, fileName: body.fileName, text: body.text, bundle: body.bundle || null }); else if (live) setAllExportError(tr('vaultExportAllFailed')); })
          .catch(() => { if (live) setAllExportError(tr('vaultExportAllFailed')); });
        return () => { live = false; };
      }, [sheet]);
      React.useEffect(() => {
        if (sheet !== 'export-all' || !allExport) return undefined;
        const focus = setTimeout(() => { try { if (copyAllButton.current) copyAllButton.current.focus(); } catch { /* not mounted */ } }, 40);
        return () => clearTimeout(focus);
      }, [sheet, allExport]);
      // Import sheet: focus the box; validate (asking the host, which uses the same
      // cleaners as the vault) 300ms after typing - immediately after a file is chosen.
      React.useEffect(() => {
        if (sheet !== 'import') return undefined;
        const focus = setTimeout(() => { try { if (importBox.current) importBox.current.focus(); } catch { /* not mounted */ } }, 60);
        return () => clearTimeout(focus);
      }, [sheet]);
      React.useEffect(() => {
        if (sheet !== 'import') return undefined;
        const text = importText;
        if (!text.trim()) { importSeq.current += 1; setImportPreview(null); setImportInventory(null); setImportError(''); setImportReady(false); return undefined; }
        const delay = importNow.current ? 0 : 300;
        importNow.current = false;
        const seq = (importSeq.current += 1);
        const timer = setTimeout(() => {
          post({ action: 'import', guide: text, dryRun: true })
            .then((body) => { if (seq !== importSeq.current) return; if (body && body.kind === 'inventory') { setImportPreview(null); setImportInventory({ total: body.total, added: body.added, skipped: body.skipped, refused: body.refused, addedItems: Array.isArray(body.addedItems) ? body.addedItems : [], skippedItems: Array.isArray(body.skippedItems) ? body.skippedItems : [], refusedItems: Array.isArray(body.refusedItems) ? body.refusedItems : [] }); } else { setImportInventory(null); setImportPreview({ guide: body.guide, labelClash: body.labelClash === true }); } setImportError(''); setImportReady(true); })
            .catch((error) => { if (seq !== importSeq.current) return; setImportPreview(null); setImportInventory(null); setImportError(String((error && error.message) || error)); setImportReady(false); });
        }, delay);
        return () => clearTimeout(timer);
      }, [sheet, importText]);
      const post = async (payload) => {
        const tok = await secureCapability();
        const response = await fetch(VAULT_PATH, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-aryavault-token': tok }, body: JSON.stringify(payload) });
        let body = null;
        try { body = await response.json(); } catch { body = null; }
        if (!response.ok || !body || body.ok !== true) throw Error((body && (body.message || body.error)) || ('HTTP ' + response.status));
        return body;
      };
      function openAdd() { resetFields(); setEditingAgent(false); setEditingNeedsPw(false); setEditingOriginal({ when: '', instr: '', pending: false, remember: '' }); setConfirmId(null); setNotice(null); setEditingId('new'); }
      function openEdit(entry, wantPassword) {
        setLabel(entry.label || ''); setSite(entry.site || ''); setUsername(entry.username || ''); setPassword(''); setShowPassword(false);
        // An entry saved before 2.2.0 keeps its text in notes; the host maps notes -> whenToUse.
        setWhenToUse(entry.whenToUse || entry.notes || ''); setInstructions(entry.instructions || '');
        setRememberMe(entry.rememberMe === true ? 'yes' : entry.rememberMe === false ? 'no' : '');
        setLane(typeof entry.browserSessionSetting === 'string' && entry.browserSessionSetting !== '' ? entry.browserSessionSetting : '');
        setLaneShared(entry.browserSessionSetting === '');
        setConfirmId(null); setNotice(null); setDialogError('');
        setFocusPassword(wantPassword === true);
        setEditingNeedsPw(entry.hasPassword === false);
        setEditingAgent(entry.agentGuide === true && Boolean(String(entry.instructions || '').trim()));
        setEditingOriginal({ when: String(entry.whenToUse || entry.notes || '').trim(), instr: String(entry.instructions || '').trim(), pending: Boolean(pendingOf(entry.id)), remember: entry.rememberMe === true ? 'yes' : entry.rememberMe === false ? 'no' : '' });
        setSheet(null);
        setEditingId(entry.id);
      }
      function closeDialog() { setEditingId(null); resetFields(); }
      function openExport(entry) { setConfirmId(null); setNotice(null); setExportData(null); setExportError(''); setExportNotice(null); setExportId(entry.id); setSheet('export'); }
      function openImport() { setConfirmId(null); setNotice(null); resetImport(); setSheet('import'); }
      function openExportAll() { setConfirmId(null); setNotice(null); setAllExport(null); setAllExportError(''); setAllExportNotice(null); setAllCopied(false); setSheet('export-all'); }
      function closeSheet() { setSheet(null); setExportId(null); setExportData(null); setExportError(''); setExportNotice(null); setCopied(false); setAllExport(null); setAllExportError(''); setAllExportNotice(null); setAllCopied(false); resetImport(); }
      function openApproval(proposal) { setConfirmId(null); setNotice(null); setApprovalId(proposal.id); }
      // ---- the agent notes: limits live; Save is held while either is over ----
      const whenClean = whenToUse.trim();
      const whenOver = whenClean.length > VAULT_WHEN_MAX;
      const whenNear = !whenOver && whenClean.length > 0 && whenClean.length >= VAULT_WHEN_MAX - 30;
      const whenCounterText = whenOver ? tr('vaultWhenToUseOver').replace('{n}', String(whenClean.length - VAULT_WHEN_MAX)) : tr('vaultWhenToUseLeft').replace('{n}', String(VAULT_WHEN_MAX - whenClean.length));
      const instrClean = instructions.replace(/\r\n?/g, '\n').trim();
      const instrLen = instrClean.length;
      const instrLines = instrClean ? instrClean.split('\n').length : 0;
      const instrCharsOver = Math.max(0, instrLen - VAULT_INSTR_MAX);
      const instrLinesOver = Math.max(0, instrLines - VAULT_INSTR_LINES_MAX);
      const instrOver = instrCharsOver > 0 || instrLinesOver > 0;
      const instrNear = !instrOver && (instrLen >= VAULT_INSTR_MAX - 400 || instrLines >= VAULT_INSTR_LINES_MAX - 4);
      const saveBlocked = busy || whenOver || instrOver;
      const instrCounterText = instrOver
        ? [instrCharsOver > 0 ? tr('vaultInstrCharsOver').replace('{n}', String(instrCharsOver)) : '', instrLinesOver > 0 ? tr('vaultInstrLinesOver').replace('{n}', String(instrLinesOver)) : ''].filter(Boolean).join(' · ')
        : tr('vaultInstrCount').replace('{n}', String(instrLen)).replace('{l}', String(instrLines));
      const submit = async (event) => {
        if (event && event.preventDefault) event.preventDefault();
        if (busy) return;
        setDialogError('');
        if (!site.trim()) { setDialogError(tr('vaultSiteMismatch')); return; }
        if (!username.trim()) { setDialogError(tr('vaultNeedUsername')); return; }
        if (!isEdit && !password) { setDialogError(tr('vaultNeedPassword')); return; }
        if (whenOver || instrOver) return; // Save is disabled; belt and braces.
        // 2.4.2: the lane values are read here, before the lane check below. In 2.4.0 and
        // 2.4.1 `const laneBad` sat after `if (laneBad)`, so every Save threw a ReferenceError
        // ("Cannot access 'laneBad' before initialization") and did nothing at all.
        const laneTrim = lane.trim();
        const laneBad = !laneShared && laneTrim !== '' && (laneTrim.length > 64 || !/^[\p{L}\p{N}_-]+$/u.test(laneTrim) || /^(omb|bot)-/i.test(laneTrim));
        const lanePayload = laneShared ? '' : (laneTrim === '' ? null : laneTrim);
        if (laneBad) { setDialogError(tr('vaultLaneBad')); return; }
        setBusy(true);
        const hadPending = isEdit && editingOriginal.pending;
        const guideChanged = isEdit && (whenClean !== editingOriginal.when || instrClean !== editingOriginal.instr || rememberMe !== editingOriginal.remember);
        const rememberValue = rememberMe === 'yes' ? true : rememberMe === 'no' ? false : null;
        const needsWas = isEdit && editingNeedsPw;
        const gavePassword = Boolean(password);
        try {
          const payload = isEdit
            ? { action: 'update', id: editingId, site: site.trim(), username: username.trim(), label: label.trim(), whenToUse: whenClean, instructions: instrClean, rememberMe: rememberValue, browserSession: lanePayload, ...(password ? { password } : {}) }
            : { action: 'add', site: site.trim(), username: username.trim(), password, label: label.trim(), whenToUse: whenClean, instructions: instrClean, rememberMe: rememberValue, ...(lanePayload === null ? {} : { browserSession: lanePayload }) };
          await post(payload);
          setPassword('');
          closeDialog();
          await load();
          if (hadPending && guideChanged) say('ok', tr('vaultSavedDiscarded'));
          else if (needsWas && gavePassword) say('ok', tr('vaultSavedReady'));
          else if (needsWas) say('ok', tr('vaultSavedStillNeeds'));
          else say('ok', tr('vaultSaved'));
        } catch (error) {
          // Keep the dialog open (nothing typed is lost) and say so inside it: a notice behind the overlay would not be seen.
          setPassword('');
          const message = String((error && error.message) || error);
          setDialogError(/must not contain the password/i.test(message) ? tr('vaultGuideHasPassword') : tr('vaultSaveFailed'));
        } finally {
          setBusy(false);
        }
      };
      const remove = async (id) => {
        if (busy) return;
        setBusy(true);
        setNotice(null);
        try {
          await post({ action: 'delete', id });
          setConfirmId(null);
          if (editingId === id) closeDialog();
          await load();
          say('ok', tr('vaultDeleted'));
        } catch (error) {
          say('error', String((error && error.message) || error));
        } finally {
          setBusy(false);
        }
      };
      const copyExport = () => {
        const text = exportData && exportData.text;
        if (!text) return;
        const done = () => {
          setCopied(true);
          setExportNotice({ kind: 'ok', text: tr('vaultExportCopied') });
          if (copyTimer.current) clearTimeout(copyTimer.current);
          copyTimer.current = setTimeout(() => setCopied(false), 2000);
        };
        const fail = () => setExportNotice({ kind: 'error', text: tr('vaultExportCopyFailed') });
        try {
          const clip = typeof navigator !== 'undefined' ? navigator.clipboard : null;
          if (clip && typeof clip.writeText === 'function') { Promise.resolve(clip.writeText(text)).then(done, fail); } else { fail(); }
        } catch { fail(); }
      };
      const saveExport = () => {
        if (!exportData) return;
        let url = null;
        try {
          const blob = new Blob([exportData.text], { type: 'application/json' });
          url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = exportData.fileName; a.style.display = 'none';
          document.body.appendChild(a); a.click(); a.remove();
          setExportNotice({ kind: 'ok', text: tr('vaultExportSaved').replace('{f}', exportData.fileName) });
        } catch { setExportNotice({ kind: 'error', text: tr('vaultExportSaveFailed') }); }
        finally { if (url) setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* already gone */ } }, 1500); }
      };
      const copyAllExport = () => {
        const text = allExport && allExport.text;
        if (!text) return;
        const done = () => {
          setAllCopied(true);
          setAllExportNotice({ kind: 'ok', text: tr('vaultExportAllCopied') });
          if (copyTimer.current) clearTimeout(copyTimer.current);
          copyTimer.current = setTimeout(() => setAllCopied(false), 2000);
        };
        const fail = () => setAllExportNotice({ kind: 'error', text: tr('vaultExportCopyFailed') });
        try {
          const clip = typeof navigator !== 'undefined' ? navigator.clipboard : null;
          if (clip && typeof clip.writeText === 'function') { Promise.resolve(clip.writeText(text)).then(done, fail); } else { fail(); }
        } catch { fail(); }
      };
      const saveAllExport = () => {
        if (!allExport) return;
        let url = null;
        try {
          const blob = new Blob([allExport.text], { type: 'application/json' });
          url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url; a.download = allExport.fileName; a.style.display = 'none';
          document.body.appendChild(a); a.click(); a.remove();
          setAllExportNotice({ kind: 'ok', text: tr('vaultExportAllSaved').replace('{f}', allExport.fileName) });
        } catch { setAllExportNotice({ kind: 'error', text: tr('vaultExportSaveFailed') }); }
        finally { if (url) setTimeout(() => { try { URL.revokeObjectURL(url); } catch { /* already gone */ } }, 1500); }
      };
      const onImportChange = (value) => { setImportText(value); setImportPreview(null); setImportInventory(null); setImportError(''); setImportReady(false); };
      const onImportFile = (event) => {
        const input = event && event.target;
        const file = input && input.files && input.files[0];
        if (!file) return;
        setImportFile(file.name);
        if (file.size > VAULT_IMPORT_FILE_MAX) {
          setImportText(''); setImportPreview(null); setImportInventory(null); setImportReady(false); setImportError(tr('vaultImportTooBig'));
          try { input.value = ''; } catch { /* fine */ }
          return;
        }
        try {
          const reader = new FileReader();
          reader.onload = () => { importNow.current = true; setImportPreview(null); setImportInventory(null); setImportError(''); setImportText(String(reader.result || '')); };
          reader.onerror = () => { setImportPreview(null); setImportInventory(null); setImportError(tr('vaultImportTooBig')); };
          reader.readAsText(file);
        } catch { setImportError(tr('vaultImportTooBig')); }
        try { input.value = ''; } catch { /* fine */ }
      };
      const addImported = async () => {
        const inv = importInventory;
        if ((!importPreview || !importPreview.guide) && !inv) return;
        if (importBusy) return;
        if (inv && inv.added === 0) return;
        setImportBusy(true);
        setImportError('');
        try {
          if (inv) {
            // A backup: the host imports the SAME text again (this time for real) and returns the counts.
            const result = await post({ action: 'import', guide: importText });
            setSheet(null);
            resetImport();
            await load();
            say('ok', tr('vaultInventoryAdded').replace('{n}', String(result.added)).replace('{m}', String(result.skipped)).replace('{k}', String(result.refused)));
            return;
          }
          await post({ action: 'import', guide: importPreview.guide });
          setSheet(null);
          resetImport();
          await load();
          say('ok', tr('vaultImported'));
        } catch {
          setImportError(inv ? tr('vaultInventoryAddFailed') : tr('vaultImportAddFailed'));
        } finally {
          setImportBusy(false);
        }
      };
      const decideApproval = async (approve) => {
        if (!approval || approvalBusy) return;
        setApprovalBusy(true);
        const labelNow = approval.label || approval.site || '';
        const id = approval.id;
        try {
          await post(approve ? { action: 'approve-guide', id } : { action: 'reject-guide', id });
          setApprovalId(null);
          await load();
          if (approve) say('ok', tr('vaultApproved').replace('{l}', labelNow));
          else say('info', tr('vaultRejected').replace('{l}', labelNow));
        } catch (error) {
          const message = String((error && error.message) || error);
          setApprovalId(null);
          await load();
          say('error', /expire/i.test(message) ? tr('vaultProposalExpired') : /no longer|not exist/i.test(message) ? tr('vaultProposalGone') : tr('vaultDecideFailed'));
        } finally {
          setApprovalBusy(false);
        }
      };
      // ---- presentation helpers (never touch a password: entries carry none) ----
      const hostOf = (value) => String(value || '').replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').replace(/[/?#].*$/, '').replace(/^www\./i, '').replace(/^\*\./, '').replace(/:\d+$/, '');
      const initialOf = (entry) => { const name = String(entry.label || '').trim() || hostOf(entry.site) || '?'; return name.charAt(0).toUpperCase(); };
      const avatarColor = (entry) => { const seed = String(entry.site || entry.label || entry.id || '?'); let sum = 0; for (let i = 0; i < seed.length; i++) sum = (sum * 31 + seed.charCodeAt(i)) >>> 0; return ['#4176e6', '#7c5cff', '#0e9f8a', '#c2680a', '#d9414a', '#0a83c4'][sum % 6]; };
      const dateOf = (entry) => { const raw = entry.updatedAt || entry.createdAt; if (!raw) return ''; const when = new Date(raw); if (Number.isNaN(when.getTime())) return ''; try { return when.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }); } catch { return ''; } };
      const whenOf = (entry) => String(entry.whenToUse || entry.notes || '').trim();
      const guideOf = (entry) => String(entry.instructions || '').trim();
      const needle = query.trim().toLowerCase();
      const visible = !needle ? entries : entries.filter((entry) => [entry.label, entry.site, entry.username, entry.whenToUse, entry.instructions].some((value) => String(value || '').toLowerCase().includes(needle)));
      // ---- small inline icons (currentColor, no external asset) ----
      const svg = (size, ...children) => h('svg', { viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true', focusable: false }, ...children);
      const lockIcon = () => svg(18, h('rect', { x: 5, y: 11, width: 14, height: 10, rx: 2.5 }), h('path', { d: 'M8 11V8a4 4 0 0 1 8 0v3' }), h('circle', { cx: 12, cy: 16, r: 1.3 }));
      const shieldIcon = (size) => svg(size || 24, h('path', { d: 'M12 3l7 2.6v5.6c0 4.2-2.9 7.4-7 9.2-4.1-1.8-7-5-7-9.2V5.6z' }), h('path', { d: 'M9 12.2l2.2 2.2 4-4.3' }));
      const searchIcon = () => svg(14, h('circle', { cx: 11, cy: 11, r: 6.5 }), h('path', { d: 'M16 16l4.2 4.2' }));
      const plusIcon = () => svg(14, h('path', { d: 'M12 5v14M5 12h14' }));
      const eyeIcon = (open) => open ? svg(16, h('path', { d: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z' }), h('circle', { cx: 12, cy: 12, r: 3 })) : svg(16, h('path', { d: 'M3 3l18 18' }), h('path', { d: 'M10.6 6.1A9.6 9.6 0 0 1 12 6c6 0 9.5 6 9.5 6a16.6 16.6 0 0 1-3 3.6M6.4 7.3C4.1 8.9 2.5 12 2.5 12s3.5 6 9.5 6c1.5 0 2.9-.4 4.1-.9' }), h('path', { d: 'M9.9 9.9a3 3 0 0 0 4.2 4.2' }));
      const checkIcon = () => svg(15, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M8 12.4l2.7 2.7 5.3-5.6' }));
      const warnIcon = () => svg(15, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 7.5v5.2M12 16.2v.3' }));
      const infoIcon = () => svg(15, h('circle', { cx: 12, cy: 12, r: 9 }), h('path', { d: 'M12 11v5.2M12 7.6v.3' }));
      const shareIcon = () => svg(18, h('path', { d: 'M12 15V4M7.5 8.5L12 4l4.5 4.5' }), h('path', { d: 'M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5' }));
      const importIcon = () => svg(14, h('path', { d: 'M12 4v11M7.5 10.5L12 15l4.5-4.5' }), h('path', { d: 'M5 19h14' }));
      const downloadIcon = () => svg(15, h('path', { d: 'M12 4v11M7.5 10.5L12 15l4.5-4.5' }), h('path', { d: 'M5 19h14' }));
      const copyIcon = () => svg(15, h('rect', { x: 9, y: 9, width: 11, height: 11, rx: 2 }), h('path', { d: 'M5 15V6a2 2 0 0 0 2-2h9' }));
      const dotMask = '••••••••';
      // ---- the entry card ----
      const cardFor = (entry) => {
        const host = hostOf(entry.site) || entry.site || '';
        const date = dateOf(entry);
        const when = whenOf(entry);
        const guide = guideOf(entry);
        const guideOpen = guideOpenId === entry.id;
        const pending = pendingOf(entry.id);
        const needsPw = entry.hasPassword === false;
        const agentBy = entry.agentGuide === true && Boolean(guide);
        const title = entry.label || host;
        return h('article', { key: entry.id, className: 'v-card', 'data-arya-vault-row': entry.id },
          h('div', { className: 'v-card-top' },
            h('span', { className: 'v-avatar', 'aria-hidden': 'true', style: { background: avatarColor(entry) } }, initialOf(entry)),
            h('div', { className: 'v-card-id' },
              h('div', { className: 'v-card-label', title: entry.label || host }, entry.label || host || tr('vaultUntitled')),
              h('div', { className: 'v-card-host', title: entry.site || '' }, host),
              when ? h('div', { className: 'v-card-when', 'data-arya-vault-when': 'true', title: when }, when) : null),
            date ? h('span', { className: 'v-card-date', 'data-arya-vault-date': 'true', title: entry.updatedAt || entry.createdAt || '' }, tr('vaultUpdated') + ' ' + date) : null),
          pending ? h('div', { className: 'v-pending-strip', 'data-arya-vault-pending': 'true', 'data-arya-vault-entry': entry.id },
            infoIcon(), h('span', { className: 'v-grow' }, tr('vaultPendingStrip')),
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'review-pending', 'data-arya-vault-id': entry.id, 'aria-label': tr('vaultReviewAria') + ' ' + title, onClick: () => openApproval(pending) }, tr('vaultReview'))) : null,
          h('dl', { className: 'v-rows' },
            h('div', { className: 'v-row' }, h('dt', null, tr('vaultUsername')), h('dd', { 'data-arya-vault-username': 'true' }, entry.username || '—',
              guide ? h('button', { type: 'button', className: 'v-chip', 'data-arya-vault-guide-chip': 'true', 'aria-expanded': guideOpen ? 'true' : 'false', 'aria-controls': 'arya-vault-guide-' + entry.id, title: tr('vaultGuideChipTitle'), onClick: () => setGuideOpenId(guideOpen ? null : entry.id) }, tr('vaultGuideChip')) : null,
              agentBy ? h('span', { className: 'v-agentby', 'data-arya-vault-guide-by': 'agent' }, tr('vaultAgentWritten')) : null,
              entry.rememberMe === true || entry.rememberMe === false ? h('span', { className: 'v-agentby v-remmark', 'data-arya-vault-remember-mark': entry.rememberMe === true ? 'yes' : 'no', title: tr('vaultRememberLabel') }, entry.rememberMe === true ? tr('vaultRememberMarkYes') : tr('vaultRememberMarkNo')) : null)),
            h('div', { className: 'v-row' }, h('dt', null, tr('vaultLaneLabel')), h('dd', { 'data-arya-vault-lane': entry.browserSession, 'data-arya-vault-lane-mode': entry.browserSessionSetting === '' ? 'shared' : entry.browserSessionSetting ? 'custom' : 'own', title: tr('vaultLaneHint') }, entry.browserSessionSetting === '' ? tr('vaultLaneSharedName').replace('{name}', entry.browserSession) : entry.browserSession)),
            h('div', { className: 'v-row' }, h('dt', null, tr('vaultPassword')), h('dd', null,
              needsPw
                ? h('span', { className: 'v-needpw' },
                  h('span', { className: 'v-chip v-chip-warn', 'data-arya-vault-needs-password': 'true' }, tr('vaultNeedPasswordPill')),
                  h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'set-password', 'data-arya-vault-id': entry.id, disabled: busy, 'aria-label': tr('vaultSetPasswordAria') + ' ' + title, onClick: () => openEdit(entry, true) }, tr('vaultSetPassword')))
                : h('span', { className: 'v-mask', 'data-arya-vault-mask': 'true', 'aria-label': tr('vaultHiddenAria'), title: tr('vaultHiddenAria') }, dotMask, h('span', { className: 'v-mask-note' }, tr('vaultHidden')))))),
          needsPw ? h('p', { className: 'v-needpw-hint', 'data-arya-vault-needs-password-hint': 'true' }, tr('vaultNeedPasswordHint')) : null,
          guideOpen ? h('div', { className: 'v-guide', id: 'arya-vault-guide-' + entry.id, 'data-arya-vault-guide': 'true', role: 'region', 'aria-label': tr('vaultGuideHead') },
            pending ? h('div', { className: 'v-guide-top' }, h('span', { className: 'v-grow' }, tr('vaultGuidePendingLine')),
              h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'review-pending', 'data-arya-vault-id': entry.id, 'aria-label': tr('vaultReviewAria') + ' ' + title, onClick: () => openApproval(pending) }, tr('vaultReview'))) : null,
            h('div', { className: 'v-guide-bar' },
              h('span', { className: 'v-guide-head v-grow' }, tr('vaultGuideHead')),
              agentBy ? h('span', { className: 'v-guide-by', 'data-arya-vault-guide-by-agent': 'true' }, tr('vaultAgentWrittenLong')) : null),
            agentBy ? h('div', { className: 'v-guide-note', 'data-arya-vault-agent-note': 'true' }, tr('vaultAgentWrittenNote')) : null,
            guide) : null,
          h('div', { className: 'v-card-actions' },
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'edit', 'data-arya-vault-id': entry.id, disabled: busy, 'aria-label': tr('vaultEdit') + ' ' + title, onClick: () => openEdit(entry) }, tr('vaultEdit')),
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'export', 'data-arya-vault-id': entry.id, disabled: busy, 'aria-label': tr('vaultExportAria') + ' ' + title, onClick: () => openExport(entry) }, tr('vaultExport')),
            confirmId === entry.id
              ? h(React.Fragment, null,
                h('button', { type: 'button', className: 'v-btn v-btn-danger v-btn-sm', 'data-arya-vault-action': 'confirm-delete', 'data-arya-vault-id': entry.id, disabled: busy, onClick: () => remove(entry.id) }, tr('vaultConfirmDelete')),
                h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'cancel-delete', 'data-arya-vault-id': entry.id, disabled: busy, onClick: () => setConfirmId(null) }, tr('vaultCancel')))
              : h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'delete', 'data-arya-vault-id': entry.id, disabled: busy, 'aria-label': tr('vaultDelete') + ' ' + title, onClick: () => { setConfirmId(entry.id); setNotice(null); } }, tr('vaultDelete'))));
      };
      // ---- one labelled field of the dialog (input, or textarea with area:true) ----
      const field = (name, text, value, setter, extra) => {
        const options = extra || {};
        const shared = {
          ref: name === 'label' ? firstField : undefined,
          id: 'arya-vault-f-' + name, name: 'arya-vault-' + name,
          'data-arya-vault-input': name, value, disabled: busy, autoComplete: 'off', spellCheck: false,
          placeholder: options.placeholder || '', 'aria-label': text,
          className: 'v-input' + (options.area ? ' v-textarea' : ''),
        };
        const control = options.area
          ? h('textarea', Object.assign({}, shared, {
            rows: 6,
            onKeyDown: (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); submit(); } },
            onChange: (event) => setter(event.target.value),
          }))
          : h('input', Object.assign({}, shared, { type: options.type || 'text', onChange: (event) => setter(event.target.value) }));
        return h('div', { key: name, className: 'v-field', 'data-arya-vault-field': name },
          h('label', { className: 'v-label', htmlFor: 'arya-vault-f-' + name }, text),
          options.eye
            ? h('div', { className: 'v-pw-wrap' }, control,
              h('button', { type: 'button', className: 'v-eye', 'data-arya-vault-action': 'toggle-password', 'aria-label': tr(showPassword ? 'vaultHidePassword' : 'vaultShowPassword'), 'aria-pressed': showPassword ? 'true' : 'false', title: tr(showPassword ? 'vaultHidePassword' : 'vaultShowPassword'), onClick: () => setShowPassword((v) => !v) }, eyeIcon(showPassword)))
            : control,
          (options.hintOverride || options.hint) ? h('span', { className: 'v-hint' }, options.hintOverride || options.hint) : null,
          options.extra || null);
      };
      const dialog = !dialogOpen ? null : h('div', { className: 'v-overlay', 'data-arya-vault-overlay': 'true', onMouseDown: (event) => { if (event.target === event.currentTarget && !busy) closeDialog(); } },
        h('div', { className: 'v-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'arya-vault-dialog-title', 'data-arya-vault-dialog': isEdit ? 'edit' : 'add' },
          h('div', { className: 'v-dialog-head' },
            h('span', { className: 'v-head-icon' }, isEdit ? lockIcon() : plusIcon()),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('h4', { className: 'v-dialog-title', id: 'arya-vault-dialog-title' }, isEdit ? tr('vaultEditTitle') : tr('vaultAdd')),
              h('p', { className: 'v-dialog-sub' }, isEdit ? tr('vaultEditSub') : tr('vaultAddSub'))),
            h('button', { type: 'button', className: 'v-iconbtn', 'data-arya-vault-action': 'close', 'aria-label': tr('vaultCancel'), title: tr('vaultCancel'), disabled: busy, onClick: closeDialog }, '×')),
          h('form', { 'data-arya-vault-form': isEdit ? 'edit' : 'add', onSubmit: submit, noValidate: true },
            h('div', { className: 'v-form-cols' },
              h('div', { className: 'v-col', 'data-arya-vault-col': 'login' },
                field('label', tr('vaultLabel'), label, setLabel, { placeholder: '' }),
                field('site', tr('vaultSite'), site, setSite, { placeholder: 'example.com', hint: tr('vaultSiteHint') }),
                field('username', tr('vaultUsername'), username, setUsername, { placeholder: '' }),
                field('password', tr('vaultPassword'), password, setPassword, { type: showPassword ? 'text' : 'password', eye: true, placeholder: isEdit && editingNeedsPw ? tr('vaultPasswordNotSetPh') : '', hintOverride: isEdit && editingNeedsPw ? tr('vaultPasswordNeedsHint') : '', hint: isEdit ? tr('vaultPasswordKeep') : tr('vaultPasswordHint') })),
              h('div', { className: 'v-col v-agent', 'data-arya-vault-col': 'agent' },
                h('div', { className: 'v-agent-head' },
                  h('span', { className: 'v-agent-title' }, tr('vaultAgentTitle')),
                  h('span', { className: 'v-agent-sub' }, tr('vaultAgentSub')),
                  isEdit && editingAgent ? h('span', { className: 'v-agent-sub', 'data-arya-vault-agent-caption': 'true' }, tr('vaultAgentCaption')) : null),
                field('whenToUse', tr('vaultWhenToUse'), whenToUse, setWhenToUse, {
                  placeholder: tr('vaultWhenToUsePh'), hint: tr('vaultWhenToUseHint'),
                  extra: whenOver || whenNear ? h('span', { className: 'v-counter' + (whenOver ? ' v-over' : ''), 'data-arya-vault-counter': 'whenToUse', role: whenOver ? 'alert' : undefined }, whenCounterText) : null,
                }),
                field('instructions', tr('vaultInstructions'), instructions, setInstructions, {
                  area: true, placeholder: tr('vaultInstructionsPh'), hint: tr('vaultInstructionsHint'),
                  extra: instrOver || instrNear ? h('span', { className: 'v-counter' + (instrOver ? ' v-over' : ''), 'data-arya-vault-counter': 'instructions', role: instrOver ? 'alert' : undefined }, instrCounterText) : null,
                }),
                h('div', { className: 'v-field', 'data-arya-vault-field': 'rememberMe' },
                  h('span', { className: 'v-label', id: 'arya-vault-f-remember-label' }, tr('vaultRememberLabel')),
                  h('div', { className: 'v-radio-group', role: 'radiogroup', 'aria-labelledby': 'arya-vault-f-remember-label', 'aria-describedby': 'arya-vault-f-remember-help', 'data-arya-vault-remember': rememberMe === '' ? 'unset' : rememberMe },
                    [['', 'vaultRememberUnset'], ['yes', 'vaultRememberYes'], ['no', 'vaultRememberNo']].map(([value, key]) => h('label', { key: value || 'unset', className: 'v-radio', htmlFor: 'arya-vault-f-remember-' + (value || 'unset') },
                      h('input', { type: 'radio', id: 'arya-vault-f-remember-' + (value || 'unset'), name: 'arya-vault-f-remember', value: value || 'unset', 'data-arya-vault-input': 'rememberMe', checked: rememberMe === value, disabled: busy, onChange: () => setRememberMe(value) }),
                      h('span', null, tr(key))))),
                  h('span', { className: 'v-hint', id: 'arya-vault-f-remember-help' }, tr('vaultRememberHelp'))),
                h('div', { key: 'browserSession', className: 'v-field', 'data-arya-vault-field': 'browserSession' },
                  h('label', { className: 'v-label', htmlFor: 'arya-vault-f-browserSession' }, tr('vaultLaneLabel')),
                  h('input', { type: 'text', id: 'arya-vault-f-browserSession', name: 'arya-vault-browserSession', className: 'v-input', 'data-arya-vault-input': 'browserSession', value: lane, disabled: busy || laneShared, autoComplete: 'off', spellCheck: false, placeholder: isEdit ? ((entries.find((e) => e.id === editingId) || {}).browserSession || 'login-v-…') : 'login-v-…', 'aria-label': tr('vaultLaneLabel'), 'aria-describedby': 'arya-vault-f-lane-help', onChange: (event) => setLane(event.target.value) }),
                  h('label', { htmlFor: 'arya-vault-f-lane-shared', style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', marginTop: '6px' } },
                    h('input', { type: 'checkbox', id: 'arya-vault-f-lane-shared', 'data-arya-vault-input': 'browserSessionShared', checked: laneShared, disabled: busy, onChange: (event) => setLaneShared(event.target.checked) }),
                    h('span', null, tr('vaultLaneShared'))),
                  h('span', { className: 'v-hint', id: 'arya-vault-f-lane-help' }, tr('vaultLaneHint'))))),
            dialogError ? h('div', { className: 'v-dialog-error', role: 'alert', 'data-arya-vault-dialog-error': 'true' }, warnIcon(), h('span', { className: 'v-grow' }, dialogError)) : null,
            h('div', { className: 'v-dialog-actions' },
              busy ? h('span', { className: 'v-busy', role: 'status', 'aria-live': 'polite' }, tr('vaultBusy')) : null,
              h('button', { type: 'button', className: 'v-btn v-btn-ghost', 'data-arya-vault-action': 'cancel', disabled: busy, onClick: closeDialog }, tr('vaultCancel')),
              h('button', { type: 'submit', className: 'v-btn v-btn-primary', 'data-arya-vault-action': 'save', disabled: saveBlocked, 'aria-busy': busy ? 'true' : 'false' }, isEdit ? tr('vaultSave') : tr('vaultSaveAdd'))))));
      const noticeBar = notice ? h('div', { className: 'v-notice v-notice-' + notice.kind, role: notice.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'data-arya-vault-message': 'true', 'data-arya-vault-notice': notice.kind }, notice.kind === 'ok' ? checkIcon() : notice.kind === 'info' ? infoIcon() : warnIcon(), h('span', { className: 'v-grow' }, notice.text)) : null;
      // ---- the preview rows shared by the export and import sheets ----
      const rememberText = (value) => value === true ? tr('vaultRememberYes') : value === false ? tr('vaultRememberNo') : tr('vaultRememberUnset');
      const previewRows = (guide, scrollAria, scrollClass, hook) => h('dl', { className: 'v-preview v-rows', ['data-arya-vault-' + hook]: 'true' },
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultLabel')), h('dd', null, guide.label || h('span', { className: 'v-muted' }, tr('vaultNotSet')))),
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultSite')), h('dd', null, guide.site || h('span', { className: 'v-muted' }, tr('vaultNotSet')))),
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultUsername')), h('dd', null, guide.username || h('span', { className: 'v-muted' }, tr('vaultNotSet')))),
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultWhenToUse')), h('dd', null, guide.whenToUse ? guide.whenToUse : h('span', { className: 'v-muted' }, tr('vaultNotSet')))),
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultInstructions')), h('dd', null,
          guide.instructions ? h('div', { className: 'v-preview-scroll ' + scrollClass, tabIndex: 0, role: 'region', 'aria-label': scrollAria }, guide.instructions) : h('span', { className: 'v-muted' }, tr('vaultNotSet')))),
        h('div', { className: 'v-row' }, h('dt', null, tr('vaultRememberMe')), h('dd', null, h('span', { 'data-arya-vault-remember': guide.rememberMe === true ? 'true' : guide.rememberMe === false ? 'false' : 'null' }, rememberText(guide.rememberMe)))));
      // ---- 2.3.0: export sheet ----
      const exportEntry = exportData && exportData.entry ? exportData.entry : (entries.find((e) => e.id === exportId) || null);
      const exportPending = exportEntry ? pendingOf(exportEntry.id) : null;
      const exportSheet = sheet !== 'export' ? null : h('div', { className: 'v-overlay', 'data-arya-vault-overlay': 'true', onMouseDown: (event) => { if (event.target === event.currentTarget) closeSheet(); } },
        h('div', { className: 'v-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'arya-vault-export-title', 'data-arya-vault-export': 'true' },
          h('div', { className: 'v-dialog-head' },
            h('span', { className: 'v-head-icon' }, shareIcon()),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('h4', { className: 'v-dialog-title', id: 'arya-vault-export-title' }, tr('vaultExportTitle')),
              h('p', { className: 'v-dialog-sub' }, tr('vaultExportSub'))),
            h('button', { type: 'button', className: 'v-iconbtn', 'data-arya-vault-action': 'close-sheet', 'aria-label': tr('vaultClose'), title: tr('vaultClose'), onClick: closeSheet }, '×')),
          h('div', { className: 'v-sheet-body' },
            h('div', { className: 'v-secure' }, shieldIcon(15), h('span', { className: 'v-grow' }, tr('vaultExportSecure'))),
            exportError ? h('div', { className: 'v-dialog-error', role: 'alert', 'data-arya-vault-export-error': 'true' }, warnIcon(), h('span', { className: 'v-grow' }, exportError)) : null,
            !exportData && !exportError ? h('div', { className: 'v-loading', 'data-arya-vault-export-loading': 'true' }, h('div', { className: 'v-skel', style: { height: '120px' } })) : null,
            exportData ? h(React.Fragment, null,
              h('p', { className: 'v-sheet-sec' }, tr('vaultExportWhat')),
              exportEntry && exportEntry.agentGuide === true && guideOf(exportEntry) ? h('p', { className: 'v-guide-note', 'data-arya-vault-export-agent': 'true' }, tr('vaultExportAgentNote')) : null,
              exportPending ? h('p', { className: 'v-guide-note', 'data-arya-vault-export-pending': 'true' }, tr('vaultExportPendingNote')) : null,
              previewRows(exportData.guide, tr('vaultExportInstrAria'), 'v-preview-tall', 'export-preview'),
              exportData.guide.whenToUse || exportData.guide.instructions ? null : h('div', { className: 'v-empty-notes', 'data-arya-vault-export-nonotes': 'true' },
                h('p', { className: 'v-guide-note' }, tr('vaultExportNoNotes')),
                h('button', { type: 'button', className: 'v-btn v-btn-ghost v-btn-sm', 'data-arya-vault-action': 'edit-from-export', onClick: () => { const target = exportEntry || entries.find((e) => e.id === exportId); closeSheet(); if (target) openEdit(target); } }, tr('vaultExportEditLogin'))),
              exportNotice ? h('div', { className: 'v-notice v-notice-' + exportNotice.kind, role: exportNotice.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'data-arya-vault-export-notice': exportNotice.kind }, exportNotice.kind === 'error' ? warnIcon() : checkIcon(), h('span', { className: 'v-grow' }, exportNotice.text)) : null
            ) : null),
          h('div', { className: 'v-sheet-foot' },
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-foot-close', 'data-arya-vault-action': 'close-sheet', onClick: closeSheet }, tr('vaultCloseSheet')),
            h('span', { className: 'v-grow' }),
            h('button', { type: 'button', className: 'v-btn v-foot-save', 'data-arya-vault-action': 'save-guide', disabled: !exportData, onClick: saveExport }, downloadIcon(), tr('vaultExportSave')),
            h('button', { type: 'button', className: 'v-btn v-btn-primary v-foot-copy', ref: copyButton, 'data-arya-vault-action': 'copy-guide', disabled: !exportData, onClick: copyExport }, copied ? checkIcon() : copyIcon(), copied ? tr('vaultExportCopiedBtn') : tr('vaultExportCopy')))));
      // ---- 2.3.0: "Export all guides…" sheet (one backup file of every login guide; never a password) ----
      const exportAllLogins = allExport && allExport.bundle && Array.isArray(allExport.bundle.logins) ? allExport.bundle.logins : [];
      const exportAllSheet = sheet !== 'export-all' ? null : h('div', { className: 'v-overlay', 'data-arya-vault-overlay': 'true', onMouseDown: (event) => { if (event.target === event.currentTarget) closeSheet(); } },
        h('div', { className: 'v-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'arya-vault-export-all-title', 'data-arya-vault-export-all': 'true' },
          h('div', { className: 'v-dialog-head' },
            h('span', { className: 'v-head-icon' }, shareIcon()),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('h4', { className: 'v-dialog-title', id: 'arya-vault-export-all-title' }, tr('vaultExportAllTitle')),
              h('p', { className: 'v-dialog-sub' }, tr('vaultExportAllSub'))),
            h('button', { type: 'button', className: 'v-iconbtn', 'data-arya-vault-action': 'close-sheet', 'aria-label': tr('vaultClose'), title: tr('vaultClose'), onClick: closeSheet }, '×')),
          h('div', { className: 'v-sheet-body' },
            h('div', { className: 'v-secure' }, shieldIcon(15), h('span', { className: 'v-grow' }, tr('vaultExportAllSecure'))),
            allExportError ? h('div', { className: 'v-dialog-error', role: 'alert', 'data-arya-vault-export-all-error': 'true' }, warnIcon(), h('span', { className: 'v-grow' }, allExportError)) : null,
            !allExport && !allExportError ? h('div', { className: 'v-loading', 'data-arya-vault-export-all-loading': 'true' }, h('div', { className: 'v-skel', style: { height: '120px' } })) : null,
            allExport ? h(React.Fragment, null,
              h('p', { className: 'v-sheet-sec' }, tr('vaultExportAllWhat')),
              h('p', { className: 'v-all-count', 'data-arya-vault-export-all-count': 'true' }, (allExport.count === 1 ? tr('vaultExportAllCountOne') : tr('vaultExportAllCount')).replace('{n}', String(allExport.count))),
              h('div', { className: 'v-all-list', 'data-arya-vault-export-all-list': 'true' },
                ...exportAllLogins.map((g, i) => h('div', { key: 'all-' + i, className: 'v-all-row', 'data-arya-vault-export-all-item': 'true' },
                  h('span', { className: 'v-all-label' }, g.label || tr('vaultUntitled')),
                  h('span', { className: 'v-all-meta' }, [g.site, g.username].filter(Boolean).join(' · '))))),
              allExportNotice ? h('div', { className: 'v-notice v-notice-' + allExportNotice.kind, role: allExportNotice.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'data-arya-vault-export-all-notice': allExportNotice.kind }, allExportNotice.kind === 'error' ? warnIcon() : checkIcon(), h('span', { className: 'v-grow' }, allExportNotice.text)) : null
            ) : null),
          h('div', { className: 'v-sheet-foot' },
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-foot-close', 'data-arya-vault-action': 'close-sheet', onClick: closeSheet }, tr('vaultCloseSheet')),
            h('span', { className: 'v-grow' }),
            h('button', { type: 'button', className: 'v-btn v-foot-save', 'data-arya-vault-action': 'save-all-guides', disabled: !allExport, onClick: saveAllExport }, downloadIcon(), tr('vaultExportAllSave')),
            h('button', { type: 'button', className: 'v-btn v-btn-primary v-foot-copy', ref: copyAllButton, 'data-arya-vault-action': 'copy-all-guides', disabled: !allExport, onClick: copyAllExport }, allCopied ? checkIcon() : copyIcon(), allCopied ? tr('vaultExportAllCopiedBtn') : tr('vaultExportAllCopy')))));
      // ---- 2.3.0: import sheet ----
      const importGuide = importPreview ? importPreview.guide : null;
      const importInv = importInventory;
      const importSheet = sheet !== 'import' ? null : h('div', { className: 'v-overlay', 'data-arya-vault-overlay': 'true', onMouseDown: (event) => { if (event.target === event.currentTarget && !importBusy) closeSheet(); } },
        h('div', { className: 'v-sheet', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'arya-vault-import-title', 'data-arya-vault-import': 'true' },
          h('div', { className: 'v-dialog-head' },
            h('span', { className: 'v-head-icon' }, importIcon()),
            h('div', { style: { flex: 1, minWidth: 0 } },
              h('h4', { className: 'v-dialog-title', id: 'arya-vault-import-title' }, tr('vaultImportTitle')),
              h('p', { className: 'v-dialog-sub' }, tr('vaultImportSub'))),
            h('button', { type: 'button', className: 'v-iconbtn', 'data-arya-vault-action': 'close-sheet', 'aria-label': tr('vaultClose'), title: tr('vaultClose'), disabled: importBusy, onClick: closeSheet }, '×')),
          h('div', { className: 'v-sheet-body' },
            h('div', { className: 'v-field' },
              h('label', { className: 'v-label', htmlFor: 'arya-vault-import-text' }, tr('vaultImportInputLabel')),
              h('textarea', { ref: importBox, id: 'arya-vault-import-text', className: 'v-input v-textarea', rows: 6, 'data-arya-vault-input': 'import-text', 'aria-label': tr('vaultImportInputLabel'), placeholder: tr('vaultImportPlaceholder'), value: importText, disabled: importBusy, autoComplete: 'off', spellCheck: false,
                onChange: (event) => onImportChange(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && (importGuide || (importInv && importInv.added > 0)) && !importBusy) { event.preventDefault(); addImported(); } } })),
            h('div', { className: 'v-import-row' },
              h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'choose-file', disabled: importBusy, onClick: () => { try { if (fileInput.current) fileInput.current.click(); } catch { /* not mounted */ } } }, importFile ? tr('vaultImportChooseAnother') : tr('vaultImportChoose')),
              importFile ? h('span', { className: 'v-import-file', 'data-arya-vault-import-file': 'true' }, tr('vaultImportFile').replace('{f}', importFile)) : null,
              h('input', { ref: fileInput, type: 'file', accept: '.json,.aryaguide,.aryaguides,.aryaguide.json,.aryaguides.json,application/json', style: { display: 'none' }, tabIndex: -1, 'data-arya-vault-file': 'true', onChange: onImportFile })),
            importError ? h('div', { className: 'v-dialog-error', role: 'alert', 'data-arya-vault-import-error': 'true' }, warnIcon(), h('span', { className: 'v-grow' }, importError)) : null,
            h('span', { role: 'status', 'aria-live': 'polite', className: 'v-sr', 'data-arya-vault-import-live': 'true' }, importReady ? (importInv ? tr('vaultInventoryReady') : tr('vaultImportReady')) : ''),
            importGuide ? h(React.Fragment, null,
              h('hr', { className: 'v-hairline' }),
              importPreview.labelClash ? h('p', { className: 'v-import-clash', 'data-arya-vault-import-clash': 'true' }, tr('vaultImportClash').replace('{l}', importGuide.label)) : null,
              h('p', { className: 'v-sheet-sec' }, tr('vaultImportWillAdd')),
              previewRows(importGuide, tr('vaultImportInstrAria'), 'v-preview-short', 'import-preview'),
              h('div', { className: 'v-secure' }, shieldIcon(15), h('span', { className: 'v-grow' }, tr('vaultImportNoPassword')))) : null,
            importInv ? h(React.Fragment, null,
              h('hr', { className: 'v-hairline' }),
              h('p', { className: 'v-sheet-sec', 'data-arya-vault-inventory-heading': 'true' }, (importInv.total === 1 ? tr('vaultInventoryHeadingOne') : tr('vaultInventoryHeading')).replace('{n}', String(importInv.total))),
              importInv.added > 0 ? h(React.Fragment, null,
                h('p', { className: 'v-inv-line', 'data-arya-vault-inventory-new': 'true' }, (importInv.added === 1 ? tr('vaultInventoryNewOne') : tr('vaultInventoryNew')).replace('{n}', String(importInv.added))),
                h('ul', { className: 'v-inv-list', 'data-arya-vault-inventory-added': 'true' }, ...importInv.addedItems.map((it) => h('li', { key: 'inv-a-' + it.index, 'data-arya-vault-inventory-added-item': 'true' }, (it.label || tr('vaultUntitled')) + (it.site ? ' — ' + it.site : ''))))) : null,
              importInv.skipped > 0 ? h(React.Fragment, null,
                h('p', { className: 'v-inv-line', 'data-arya-vault-inventory-skip': 'true' }, tr('vaultInventorySkipped').replace('{n}', String(importInv.skipped))),
                h('ul', { className: 'v-inv-list', 'data-arya-vault-inventory-skipped': 'true' }, ...importInv.skippedItems.map((it) => h('li', { key: 'inv-s-' + it.index, 'data-arya-vault-inventory-skipped-item': 'true' }, (it.label || tr('vaultUntitled')) + (it.site ? ' — ' + it.site : ''))))) : null,
              importInv.refused > 0 ? h(React.Fragment, null,
                h('p', { className: 'v-inv-line v-inv-refused', 'data-arya-vault-inventory-refused': 'true' }, tr('vaultInventoryRefused').replace('{n}', String(importInv.refused))),
                h('ul', { className: 'v-inv-list', 'data-arya-vault-inventory-refused-list': 'true' }, ...importInv.refusedItems.map((it) => {
                  const prefix = it.label ? it.label + ' — ' : tr('vaultInventoryItem').replace('{n}', String(it.index)) + ' — ';
                  return h('li', { key: 'inv-r-' + it.index, 'data-arya-vault-inventory-refused-item': 'true' }, prefix + it.message);
                }))) : null,
              h('div', { className: 'v-secure' }, shieldIcon(15), h('span', { className: 'v-grow' }, tr('vaultInventoryNoPassword')))
            ) : null),
          h('div', { className: 'v-sheet-foot' },
            (importGuide || importInv) ? h('button', { type: 'button', className: 'v-btn v-btn-ghost', 'data-arya-vault-action': 'use-different-guide', disabled: importBusy, onClick: () => { onImportChange(''); setImportFile(''); try { if (importBox.current) importBox.current.focus(); } catch { /* not mounted */ } } }, tr('vaultImportDifferent')) : null,
            h('span', { className: 'v-grow' }),
            h('button', { type: 'button', className: 'v-btn v-btn-ghost v-foot-close', 'data-arya-vault-action': 'close-sheet', disabled: importBusy, onClick: closeSheet }, tr('vaultCancel')),
            importGuide || importInv ? h('button', { type: 'button', className: 'v-btn v-btn-primary v-foot-copy', 'data-arya-vault-action': 'add-import-login', disabled: importBusy || (importInv ? importInv.added === 0 : false), 'aria-busy': importBusy ? 'true' : 'false', onClick: addImported }, importBusy ? tr('vaultImportAdding') : importInv ? (importInv.added === 0 ? tr('vaultInventoryNothingNew') : (importInv.added === 1 ? tr('vaultInventoryAddOne') : tr('vaultInventoryAdd').replace('{n}', String(importInv.added)))) : tr('vaultImportAdd')) : null)));
      // ---- 2.3.0: the approval prompt (the only place a proposed update lands) ----
      const approvalSheet = !approval ? null : (() => {
        const changedSet = new Set(approval.changed || []);
        const fields = [
          { key: 'whenToUse', title: tr('vaultWhenToUse'), now: approval.current.whenToUse || '', next: approval.proposed.whenToUse || '' },
          { key: 'instructions', title: tr('vaultInstructions'), now: approval.current.instructions || '', next: approval.proposed.instructions || '' },
          { key: 'rememberMe', title: tr('vaultRememberMe'), now: approval.current.rememberMe === null || approval.current.rememberMe === undefined ? '' : rememberText(approval.current.rememberMe), next: approval.proposed.rememberMe === null || approval.proposed.rememberMe === undefined ? '' : rememberText(approval.proposed.rememberMe) },
        ];
        const identity = (approval.label || approval.site || '') + (approval.site ? ' · ' + approval.site : '');
        return h('div', { className: 'v-overlay', 'data-arya-vault-overlay': 'true' },
          h('div', { className: 'v-dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'arya-vault-approve-title', 'data-arya-vault-approval': 'true' },
            h('div', { className: 'v-dialog-head' },
              h('span', { className: 'v-head-icon' }, infoIcon()),
              h('div', { style: { flex: 1, minWidth: 0 } },
                h('h4', { className: 'v-dialog-title', id: 'arya-vault-approve-title' }, tr('vaultApproveTitle')),
                h('p', { className: 'v-dialog-sub', 'data-arya-vault-approval-who': 'true' }, identity)),
              h('button', { type: 'button', className: 'v-iconbtn', 'data-arya-vault-action': 'close-sheet', 'aria-label': tr('vaultClose'), title: tr('vaultClose'), disabled: approvalBusy, onClick: () => setApprovalId(null) }, '×')),
            h('p', { className: 'v-approve-intro' }, tr('vaultApproveIntro')),
            h('div', { className: 'v-sheet-body' },
              ...fields.map((f) => {
                const changed = changedSet.has(f.key);
                const nowBlock = h('div', null, h('span', { className: 'v-approve-label' }, tr('vaultNow')),
                  h('div', { className: 'v-approve-now', tabIndex: 0, role: 'region', 'aria-label': tr('vaultNow') + ': ' + f.title, 'data-arya-vault-now': f.key },
                    f.now ? f.now : h('span', { className: 'v-muted' }, tr('vaultNotSet'))));
                const newBlock = h('div', null, h('span', { className: 'v-approve-label' }, tr('vaultProposedByAgent')),
                  h('div', { className: 'v-approve-new', tabIndex: 0, role: 'region', 'aria-label': tr('vaultProposedByAgent') + ': ' + f.title, 'data-arya-vault-proposed': f.key },
                    f.next ? f.next : h('span', { className: 'v-muted' }, tr('vaultWillClear'))));
                return h('section', { key: f.key, className: 'v-approve-field', 'data-arya-vault-approval-field': f.key },
                  h('div', { className: 'v-approve-head' }, h('span', null, f.title), changed ? null : h('span', { className: 'v-nochange' }, tr('vaultNoChange'))),
                  changed ? h('div', { className: 'v-approve-cols' }, nowBlock, newBlock) : nowBlock);
              })),
            h('div', { className: 'v-approve-actions' },
              h('button', { type: 'button', className: 'v-btn', ref: rejectButton, 'data-arya-vault-action': 'reject-update', disabled: approvalBusy, onClick: () => decideApproval(false) }, tr('vaultReject')),
              h('div', { className: 'v-right' },
                h('button', { type: 'button', className: 'v-btn v-btn-primary', 'data-arya-vault-action': 'approve-update', disabled: approvalBusy, 'aria-busy': approvalBusy ? 'true' : 'false', onClick: () => decideApproval(true) }, approvalBusy ? tr('vaultApproving') : tr('vaultApprove')))),
            h('p', { className: 'v-approve-foot' }, tr('vaultApproveFoot'))));
      })();
      const pendingCount = pendingGuides.length;
      const body = !loaded && !loadError ? h('div', { className: 'v-loading', 'data-arya-vault-loading': 'true' }, h('div', { className: 'v-skel' }), h('div', { className: 'v-skel', style: { height: '64px' } }), h('span', { className: 'v-loading-text' }, tr('vaultLoading')))
        : loadError ? h('div', { className: 'v-empty', 'data-arya-vault-error': 'true' },
            h('span', { className: 'v-empty-art', 'aria-hidden': 'true' }, warnIcon()),
            h('p', { className: 'v-empty-title' }, tr('vaultLoaded')),
            h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'retry', onClick: () => { setLoadError(''); setLoaded(false); load(); } }, tr('vaultRetry')))
        : entries.length === 0 ? h('div', { className: 'v-empty', 'data-arya-vault-empty': 'true' },
            h('span', { className: 'v-empty-art', 'aria-hidden': 'true' }, shieldIcon(24)),
            h('p', { className: 'v-empty-title' }, tr('vaultEmptyTitle')),
            h('p', { className: 'v-empty-text' }, tr('vaultEmpty')),
            h('button', { type: 'button', className: 'v-btn v-btn-primary', 'data-arya-vault-action': 'add', 'data-arya-vault-add': 'empty', onClick: openAdd }, plusIcon(), tr('vaultEmptyCta')),
            h('p', { className: 'v-empty-extra' }, tr('vaultEmptyImportHint')),
            h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'import', 'data-arya-vault-add': 'empty-import', onClick: openImport }, importIcon(), tr('vaultImportEmptyCta')))
        : visible.length === 0 ? h('div', { className: 'v-empty', 'data-arya-vault-nomatch': 'true' },
            h('span', { className: 'v-empty-art', 'aria-hidden': 'true' }, searchIcon()),
            h('p', { className: 'v-empty-title' }, tr('vaultNoMatch').replace('{q}', query.trim())),
            h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'clear-search', onClick: () => setQuery('') }, tr('vaultClearSearch')))
        : h('div', { className: 'v-grid', 'data-arya-vault-list': 'true' }, ...visible.map(cardFor));
      return h('div', { 'data-arya-vault': 'true' },
        h('style', null, vaultCss),
        h('div', { className: 'v-head' },
          h('span', { className: 'v-head-icon', 'aria-hidden': 'true' }, lockIcon()),
          h('div', { className: 'v-head-text' },
            h('h3', { className: 'v-title' }, tr('vaultTitle')),
            h('div', { className: 'v-count', 'data-arya-vault-count': 'true' },
              tr('vaultCount').replace('{n}', String(entries.length)) + (pendingCount > 0 ? ' · ' + tr('vaultWaitingCount').replace('{m}', String(pendingCount)) : ''))),
          h('div', { className: 'v-tools' },
            entries.length > 0 || query ? h('div', { className: 'v-search' }, searchIcon(),
              h('input', { type: 'search', className: 'v-input', 'data-arya-vault-search': 'true', value: query, placeholder: tr('vaultSearchPlaceholder'), 'aria-label': tr('vaultSearch'), onChange: (event) => setQuery(event.target.value) })) : null,
            entries.length > 0 ? h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'export-all', 'data-arya-vault-export-all-open': 'header', disabled: busy, 'aria-label': tr('vaultExportAllAria'), onClick: openExportAll }, shareIcon(), tr('vaultExportAll')) : null,
            h('button', { type: 'button', className: 'v-btn', 'data-arya-vault-action': 'import', 'data-arya-vault-import-open': 'header', disabled: busy, onClick: openImport }, importIcon(), tr('vaultImport')),
            h('button', { type: 'button', className: 'v-btn v-btn-primary', 'data-arya-vault-action': 'add', 'data-arya-vault-add': 'header', disabled: busy, onClick: openAdd }, plusIcon(), tr('vaultAdd')))),
        h('p', { className: 'v-intro' }, tr('vaultIntro')),
        h('details', { className: 'v-how', 'data-arya-vault-how': 'true' }, h('summary', null, tr('vaultHow')), h('p', null, tr('vaultIntroDetail'))),
        noticeBar,
        body,
        dialog, exportSheet, exportAllSheet, importSheet, approvalSheet);
    }
    function useShell(props, model) {
      // The reserved hooks compartment arrives bound as useCard (ui-slots
      // InjectFace); the plain store member is the fallback for hosts whose slot
      // runtime predates the compartment.
      if (typeof props.useCard === 'function') return props.useCard((s) => s) || model.shell();
      return React.useSyncExternalStore(props.store.subscribe, props.store.getSnapshot);
    }
    // 2.3.0: the off-switch for Remember browser sessions. The browser lane keeps
    // cookies and storage with a bare --restore; this ends its live session and
    // clears the saved restore state for its restore key (/plugins/arya/browser).
    function BrowserDataControl() {
      const [state, setState] = React.useState({ phase: 'loading', status: null });
      const [confirming, setConfirming] = React.useState(false);
      const [busy, setBusy] = React.useState(false);
      const [notice, setNotice] = React.useState(null);
      const load = React.useCallback(() => {
        fetch(BROWSER_DATA_PATH, { cache: 'no-store' })
          .then((response) => (response.ok ? response.json() : Promise.reject(Error(String(response.status)))))
          .then((body) => { if (body && body.ok) setState({ phase: 'ready', status: body }); else setState({ phase: 'error', status: null }); })
          .catch(() => setState({ phase: 'error', status: null }));
      }, []);
      React.useEffect(() => { load(); }, [load]);
      const clear = async () => {
        if (busy) return;
        setBusy(true); setNotice(null);
        try {
          const response = await fetch(BROWSER_DATA_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'clear' }) });
          const body = await response.json().catch(() => null);
          if (!response.ok || !body || !body.ok) throw Error('failed');
          setConfirming(false);
          setNotice({ kind: 'ok', text: tr('browserClearDone') });
          load();
        } catch {
          setNotice({ kind: 'error', text: tr('browserClearFailed') });
        } finally { setBusy(false); }
      };
      const status = state.status;
      const unavailable = state.phase === 'error' || Boolean(status && status.unavailable);
      const attached = Boolean(status && status.attached);
      const clearable = Boolean(status && status.clearable) && !unavailable && !attached;
      const captionKey = state.phase === 'loading' ? 'browserClearChecking' : unavailable ? 'browserClearUnavailable' : attached ? 'browserClearAttached' : clearable ? '' : 'browserClearNone';
      const danger = 'var(--dsw-alias-state-error-primary,#d9414a)';
      const head = h('div', { className: 'arya-item arya-span', 'data-arya-browser-data': confirming ? 'confirming' : state.phase, style: { alignItems: 'flex-start' } },
        h('div', { className: 'arya-item-main' },
          titleSpan('browserClearData', 'browserClearHint'),
          captionKey ? h('span', { className: 'arya-caption', 'data-arya-browser-clear-caption': captionKey }, tr(captionKey)) : null),
        h('div', { style: controlsStyle },
          h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-browser-clear': 'open', disabled: busy || confirming || !clearable, onClick: () => { setNotice(null); setConfirming(true); } }, tr('browserClearData'))));
      const confirm = confirming ? h('div', { className: 'arya-item arya-span', 'data-arya-browser-confirm': 'true', role: 'group', 'aria-label': tr('browserClearTitle') },
        h('div', { className: 'arya-item-main' },
          h('span', { className: 'arya-item-title' }, tr('browserClearTitle')),
          h('span', { className: 'arya-caption' }, tr('browserClearText'))),
        h('div', { style: controlsStyle },
          h(P.Button, { variant: 'ghost', size: 'sm', 'data-arya-browser-clear': 'cancel', disabled: busy, onClick: () => { setConfirming(false); } }, tr('browserClearCancel')),
          h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-browser-clear': 'confirm', disabled: busy, style: { color: danger, borderColor: 'color-mix(in srgb,' + danger + ' 55%,transparent)' }, onClick: clear }, busy ? tr('browserClearBusy') : tr('browserClearConfirm')))) : null;
      const note = notice ? h('div', { className: 'arya-item arya-span', role: notice.kind === 'error' ? 'alert' : 'status', 'aria-live': 'polite', 'data-arya-browser-clear-notice': notice.kind },
        h('span', { className: 'arya-caption', style: { color: notice.kind === 'error' ? danger : 'inherit' } }, notice.text)) : null;
      return h(React.Fragment, null, head, confirm, note);
    }
    const PROFILE_COUNTS = { core: 36, network: 9, state: 27, debug: 40, tabs: 14, react: 8, mobile: 15, webmcp: 4, all: 161 };
    const COMBO_COUNTS = { 'core,debug': 76, 'core,debug,tabs': 80 };
    const toolCountOf = (profile) => {
      const p = String(profile || '').trim();
      if (COMBO_COUNTS[p] != null) return COMBO_COUNTS[p];
      if (PROFILE_COUNTS[p] != null) return PROFILE_COUNTS[p];
      const parts = [...new Set(p.split(',').map((x) => x.trim()).filter(Boolean))];
      if (parts.includes('all')) return 161;
      if (parts.includes('core') && parts.includes('debug')) {
        return (parts.includes('tabs') ? 80 : 76) + (parts.includes('state') ? 27 : 0) + (parts.includes('network') ? 9 : 0) + (parts.includes('react') ? 8 : 0) + (parts.includes('mobile') ? 15 : 0) + (parts.includes('webmcp') ? 4 : 0);
      }
      return parts.reduce((n, x) => n + (PROFILE_COUNTS[x] || 0), 0);
    };
    const vaultToolsOf = (info) => (info && info.vaultTools != null && Number.isFinite(Number(info.vaultTools)) ? Number(info.vaultTools) : 0);
    // 3.1: host-answered browser tools (request_user_help, request_approval) are browser-lane tools:
    // they count with the engine's browser tools, never in the vault count.
    const hostToolsOf = (info) => (info && info.hostTools != null && Number.isFinite(Number(info.hostTools)) ? Number(info.hostTools) : 0);
    const toolWords = (engine, vault, host) => { const browserN = Number(engine || 0) + Number(host || 0); return vault > 0
      ? tr('toolsSplit').replace('{b}', String(browserN)).replace('{v}', String(vault)).replace('{t}', String(browserN + vault))
      : String(browserN) + ' ' + tr('toolsUnit'); };
    function SettingsPage(props) {
      const { model, savePatch, picker, as = 'section', idPrefix = 'arya' } = props;
      const shell = useShell(props, model);
      const writable = shell.writable;
      const [message, setMessage] = React.useState('');
      const [restartNotice, setRestartNotice] = React.useState('');
      const [status, setStatus] = React.useState(null), [statusError, setStatusError] = React.useState(false);
      const load = React.useCallback(() => {
        fetch(STATUS_PATH).then((response) => (response.ok ? response.json() : Promise.reject(Error(String(response.status)))))
          .then((body) => { setStatus(body); setStatusError(false); })
          .catch(() => setStatusError(true));
      }, []);
      React.useEffect(() => { load(); const timer = setInterval(load, 5000); return () => clearInterval(timer); }, [load]);
      // One-shot host actions (preview, show overlay, resume) save staged drafts
      // first, then bump the token field through the same write ladder.
      const runAction = async (patch, successKey) => {
        setMessage('');
        if (model.shell().dirty) { await model.save(); if (model.shell().failed) { setMessage(tr('failed')); return; } }
        try { await savePatch(patch); setMessage(tr(successKey)); } catch (error) { setMessage(tr('failed') + ': ' + String((error && error.message) || error)); }
      };
      // 3.0: restart a lane on demand (POST /plugins/arya/lanes).
      const restartLane = (lane) => {
        setRestartNotice(tr('restarting'));
        fetch(LANES_PATH, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'restart', lane }) })
          .then((response) => response.json().catch(() => null).then((body) => ({ ok: response.ok, body })))
          .then(({ body }) => {
            if (body && body.ok) { setRestartNotice(tr('restarted')); load(); }
            else setRestartNotice(tr('restartFailed') + (body && (body.message || body.error) ? ' — ' + (body.message || body.error) : ''));
          })
          .catch(() => setRestartNotice(tr('restartFailed')));
      };
      const fieldText = (name) => { try { return model.field(name).text; } catch { return ''; } };
      const on = (name) => fieldText(name) === 'true';
      const positionCustom = fieldText('progressOverlayPosition') === 'custom';
      const browsers = status?.engines?.browsers || [];
      const switchRow = (name, titleKey, hintKey, opts) => row(name, { ...opts, titleKey, hintKey,
        control: h(P.Switch, { checked: fieldText(name) === 'true', label: tr(titleKey), disabled: !writable, onChange: (next) => model.edit(name, String(next)) }) });
      const segRow = (name, titleKey, options, descKey) => row(name, { span: true, titleKey, hintKey: descKey === undefined ? (hasKey(name + 'Hint') ? name + 'Hint' : null) : descKey,
        control: h(P.SegmentedControl, { id: idPrefix + '-' + name, label: tr(titleKey), value: fieldText(name), options, disabled: !writable, onChange: (next) => model.edit(name, next) }) });
      const valueRow = (name, extra) => fieldRow(name, model, shell, extra, { idp: idPrefix });
      const numRow = (name, disabledExtra) => {
        const st = model.field(name), m = meta[name] || {};
        const hintKey = m.hint !== undefined ? m.hint : hasKey(name + 'Hint') ? name + 'Hint' : null;
        return h('div', { key: name, 'data-arya-num': name, className: 'arya-item' },
          h('div', { className: 'arya-item-main' },
            titleSpan(m.label || name, hintKey, { htmlFor: idPrefix + '-' + name }),
            st.invalid ? h('span', { className: 'arya-caption' }, tr(invalidKeys[name] || 'invalidRange')) : null),
          h('div', { style: controlsStyle },
            st.overridden ? h('span', { style: { display: 'flex', gap: '6px', alignItems: 'center' } },
              h(P.Tag, { tone: 'quiet' }, tr('overridden')),
              h(P.Button, { variant: 'ghost', size: 'sm', disabled: !writable, onClick: () => model.resetField(name) }, tr('reset'))) : null,
            h('input', {
              id: idPrefix + '-' + name, value: st.text, disabled: !writable || disabledExtra === true,
              'aria-invalid': st.invalid ? 'true' : 'false', 'aria-label': tr(m.label || name),
              style: { width: '120px', padding: '5px 8px', border: '0.5px solid var(--dsw-alias-border-l4,#9996)', borderRadius: 'var(--dsw-radius-md,8px)', background: 'var(--dsw-alias-bg-layer-1,transparent)', color: 'inherit', font: 'inherit', fontSize: '13px' },
              onChange: (event) => model.edit(name, event.target.value),
            })));
      };
      const iconCardsRow = (name, titleKey, descKey, options) => {
        const st = model.field(name);
        return h('div', { key: name, 'data-arya-iconcards': name, className: 'arya-item arya-span' },
          h('div', { className: 'arya-item-main' }, titleSpan(titleKey, descKey)),
          h('div', { style: { ...controlsStyle, gap: '6px' } }, options.map((option) => {
            const active = st.text === option.value;
            return h('button', {
              key: option.value, type: 'button', disabled: !writable, 'aria-pressed': active ? 'true' : 'false',
              onClick: () => model.edit(name, option.value),
              style: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px', minWidth: '58px', padding: '8px 10px', border: active ? hair : '0.5px solid var(--dsw-alias-border-l3,#9998)', borderRadius: 'var(--dsw-radius-md,8px)', background: active ? 'var(--dsw-alias-bg-layer-3,#eee)' : 'transparent', color: 'inherit', font: 'inherit', fontSize: '11.5px', cursor: 'pointer' },
            }, h('span', { style: { fontSize: '16px', lineHeight: 1 }, 'aria-hidden': 'true' }, option.glyph), option.label);
          })));
      };
      // ---- 3.0 header: live lane status + paused chip, always visible above the tabs.
      const laneChip = (id, labelKey) => {
        const info = status && status.lanes ? status.lanes[id] : null;
        const ready = id === 'browser' ? Boolean(info && info.native) : Boolean(info && info.nativeMode && info.nativeMode !== 'shim');
        const degraded = ready && id === 'desktop' && Boolean(status && status.engines && status.engines.elevated === false);
        const tools = info && info.toolCount != null ? info.toolCount : null;
        const stateWord = !ready ? tr('notConnected') : degraded ? tr('readyNotElevated') : tr('safetyReady');
        return h('span', { key: id, className: 'arya-chip', 'data-arya-lane-status': id + ':' + (!ready ? 'issue' : degraded ? 'degraded' : 'ready') },
          h(P.StateDot, { state: ready && !degraded ? 'done' : 'warning' }),
          h('span', null, tr(labelKey) + ' — ' + stateWord + (tools != null ? ' · ' + toolWords(tools, vaultToolsOf(info), hostToolsOf(info)) : '')));
      };
      const leftover = status && status.lanesControl && status.lanesControl.needsRestart;
      const headerStrip = h('div', { className: 'arya-summary', 'data-arya-header-status': true },
        laneChip('desktop', 'desktopTitle'), laneChip('browser', 'browserTitle'),
        status && status.takeover && status.takeover.paused ? h('span', { className: 'arya-chip', 'data-arya-paused': true },
          h(P.Tag, { tone: 'warning' }, tr('stoppedChip')),
          h(P.Button, { variant: 'outline', size: 'sm', disabled: !writable, 'data-arya-resume-top': true, onClick: () => runAction({ resumeToken: Date.now() }, 'resumed') }, tr('resume'))) : null,
        leftover && (leftover.browser || leftover.desktop) ? h('span', { className: 'arya-chip', 'data-arya-needs-restart': true }, tr('restartFallbackNote')) : null);
      // ---- "at a glance" safety summary, computed from the page's own drafts.
      const allowedSet = fieldText('browserAllowedDomains').trim() !== '';
      const holdsSet = fieldText('browserConfirmActions').trim() !== '';
      const profileNow = fieldText('browserTools') || 'core,debug,tabs';
      const statusVaultTools = vaultToolsOf(status && status.lanes ? status.lanes.browser : null);
      const statusHostTools = hostToolsOf(status && status.lanes ? status.lanes.browser : null);
      const glance = (labelKey, valueKey) => h('span', { key: labelKey, className: 'arya-chip' }, tr(labelKey) + ': ' + tr(valueKey));
      const glanceCard = card('glance', 'cardAtGlance', [
        h('div', { key: 'glance', className: 'arya-span arya-summary', 'data-arya-glance': true },
          glance('safetyScreenshots', on('pixelTools') ? 'safetyOn' : 'safetyOff'),
          glance('safetyMouse', on('headedDefault') ? 'safetyOn' : 'safetyOff'),
          glance('safetyOneDriver', on('driverLockEnabled') ? 'safetyOn' : 'safetyOff'),
          h('span', { key: 'sites', className: 'arya-chip' }, tr('safetySites') + ': ' + tr(allowedSet ? 'safetyListed' : 'safetyAny')),
          h('span', { key: 'holds', className: 'arya-chip' }, tr('safetyHolds') + ': ' + tr(holdsSet ? 'safetySome' : 'safetyNone')),
          h('span', { key: 'tools', className: 'arya-chip' }, tr('safetyTools') + ': ' + profileNow + ' · ' + toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools))),
      ], null, P.IconChecklistOutlineRegular);
      // ---- Remember browser sessions must read as paused while the engine
      // cannot honour it (Allowed websites set, or a browser attached over CDP).
      const rememberPausedReason = fieldText('browserCdp').trim() ? 'cdp' : allowedSet ? 'domains' : '';
      const rememberChecked = on('browserRememberSessions') && !rememberPausedReason;
      const rememberRow = h('div', { key: 'remember', className: 'arya-span', 'data-arya-remember': rememberPausedReason || (rememberChecked ? 'on' : 'off') },
        row('browserRememberSessions', { icon: P.IconGlobeOutlineRegular, titleKey: 'browserRememberSessions', hintKey: 'browserRememberSessionsHint',
          caption: rememberPausedReason ? tr(rememberPausedReason === 'cdp' ? 'browserRememberPausedCdp' : 'browserRememberPausedDomains') : tr('browserRememberSessionsCaption'),
          control: h(P.Switch, { checked: rememberChecked, label: tr('browserRememberSessions'), disabled: !writable || Boolean(rememberPausedReason), onChange: (next) => model.edit('browserRememberSessions', String(next)) }) }));
      const profilePresets = [
        { id: 'core,debug,tabs', short: 'core,debug,tabs · 80', label: tr('toolsPresetEveryday') + ' — 80 ' + tr('toolsUnit') + ' · core,debug,tabs' },
        { id: 'all', short: 'all · 161', label: tr('toolsPresetAll') + ' — 161 ' + tr('toolsUnit') + ' · all' },
        { id: 'core', short: 'core · 36', label: tr('toolsPresetCore') + ' — 36 ' + tr('toolsUnit') + ' · core' },
        { id: 'core,debug', short: 'core,debug · 76', label: tr('toolsPresetCoreDebug') + ' — 76 ' + tr('toolsUnit') + ' · core,debug' },
        { id: 'debug', short: 'debug · 40', label: tr('toolsPresetDebug') + ' — 40 ' + tr('toolsUnit') + ' · debug' },
        { id: 'tabs', short: 'tabs · 14', label: tr('toolsPresetTabs') + ' — 14 ' + tr('toolsUnit') + ' · tabs' },
        { id: 'network', short: 'network · 9', label: tr('toolsPresetNetwork') + ' — 9 ' + tr('toolsUnit') + ' · network' },
        { id: 'state', short: 'state · 27', label: tr('toolsPresetState') + ' — 27 ' + tr('toolsUnit') + ' · state' },
        { id: 'react', short: 'react · 8', label: tr('toolsPresetReact') + ' — 8 ' + tr('toolsUnit') + ' · react' },
        { id: 'mobile', short: 'mobile · 15', label: tr('toolsPresetMobile') + ' — 15 ' + tr('toolsUnit') + ' · mobile' },
        { id: 'webmcp', short: 'webmcp · 4', label: tr('toolsPresetWebmcp') + ' — 4 ' + tr('toolsUnit') + ' · webmcp' },
      ];
      const canRestart = Boolean(status && status.lanesControl && status.lanesControl.canRestart);
      const restartRow = (lane, labelKey) => h('div', { key: 'restart-' + lane, className: 'arya-span arya-restart', 'data-arya-restart-row': lane },
        h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-restart': lane, disabled: !canRestart, onClick: () => restartLane(lane) }, tr(labelKey)),
        h('span', { className: 'arya-caption' }, tr(canRestart ? 'restartHint' : 'restartFallbackNote')),
        restartNotice ? h('span', { className: 'arya-caption', role: 'status', 'aria-live': 'polite' }, restartNotice) : null);
      // Save bar: sticky at the bottom of the viewport, so a switch changed at
      // the top of a long tab is always one click from being saved.
      const dirtyNow = Boolean(shell.dirty);
      const invalidNow = Boolean(shell.invalid && (Array.isArray(shell.invalid) ? shell.invalid.length : shell.invalid));
      const saveBar = h('div', { className: 'arya-sticky', 'data-arya-savebar': true, role: 'group', 'aria-label': tr('save') },
        h('span', { className: 'arya-caption', 'data-arya-dirty': dirtyNow ? 'true' : 'false', style: dirtyNow ? { color: 'var(--arya-fg)', fontWeight: 600 } : undefined }, dirtyNow ? tr('dirty') : tr('clean')),
        h('span', { style: { marginLeft: 'auto', display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          message ? h('span', { role: 'status', 'aria-live': 'polite', className: 'arya-caption' }, message) : null,
          h(P.Button, { variant: 'ghost', size: 'sm', 'data-arya-discard': true, disabled: !writable || !dirtyNow, onClick: () => { model.discard(); setMessage(''); } }, tr('discard')),
          h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-save': true, disabled: !writable || !dirtyNow || invalidNow, style: dirtyNow && !invalidNow ? { background: 'var(--arya-accent)', color: '#fff', borderColor: 'transparent' } : undefined, onClick: () => model.save() }, tr('save'))));
      // Five sharper tabs: Desktop apps · Browser · On-screen indicator · Password vault · Status.
      const tabs = [['desktop', 'desktopTitle'], ['browser', 'browserTitle'], ['look', 'lookTitle'], ['vault', 'vaultTitle'], ['status', 'statusTitle']];
      const [tab, setTab] = React.useState('desktop');
      return h(as, { 'data-arya-settings': 'true' },
        h('style', null, artCss),
        h(P.SettingsForm, {
          labels: { unavailable: tr('unavailable'), readOnly: tr('readOnly'), saveFailed: tr('failed'), save: tr('save'), saving: tr('saveSaving') },
          state: shell, onSave: () => model.save(), onDiscard: () => model.discard(),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            h('h2', { style: { margin: '4px 0 0', fontSize: '17px', fontWeight: 600 } }, tr('title')),
            h(P.Tag, { tone: 'quiet' }, 'v' + ((status && status.version) || 'unknown')),
            h('span', { style: { marginLeft: 'auto', ...monoStyle, border: '0.5px solid var(--dsw-alias-border-l4,#9996)', borderRadius: 'var(--dsw-radius-sm,6px)', padding: '3px 8px' } }, 'dsh-plugin-arya-computer-use')),
          h('p', { style: descStyle }, tr('intro')),
          headerStrip,
          h('div', { role: 'tablist', 'data-arya-tabs': true, style: { display: 'flex', gap: '6px', margin: '12px 0 14px', flexWrap: 'wrap' } },
            tabs.map(([id, titleKey]) => h('button', { key: id, type: 'button', role: 'tab', 'data-arya-tab': id, 'aria-selected': tab === id ? 'true' : 'false', style: tabStyle(tab === id), onClick: () => setTab(id) }, tr(titleKey)))),
          glanceCard,
          tab === 'desktop' ? h('div', { role: 'tabpanel', 'data-arya-desktop-settings': true },
            card('engine-session', 'cardDesktopBehavior', [
              switchRow('headedDefault', 'headedDefault', 'headedDefaultHint', { art: arts.keyboard(on('headedDefault')), caption: tr('headedDefaultCaption') }),
              switchRow('overlayDefault', 'overlayDefault', 'overlayDefaultHint', { art: arts.cursor(on('overlayDefault')) }),
              switchRow('driverLockEnabled', 'driverLock', 'driverLockHint', { art: arts.shield(on('driverLockEnabled')), caption: tr('driverLockCaption') }),
            ], null, P.IconSettingsOutlineRegular),
            card('tool-surface', 'cardScreenshots', [
              switchRow('pixelTools', 'pixelTools', 'pixelToolsHint', { caption: tr('pixelToolsCaption') }),
            ], null, P.IconFullscreenOutlineRegular),
            card('stop-resume', 'cardStopResume', [
              row('esc', { art: arts.esc(), titleKey: 'escTitle', hintKey: 'stopHint', control: h(P.Tag, { tone: 'neutral' }, tr('escAlways')) }),
              h(ShortcutRow, { name: 'stopShortcut', model, shell }),
            ], null, P.IconStopFillRegular),
            card('desktop-advanced', 'cardDesktopAdvanced', [
              valueRow('desktopSession'), valueRow('desktopAgentId'),
              switchRow('desktopTrace', 'desktopTrace', 'desktopTraceHint', {}),
              restartRow('desktop', 'restartDesktop'),
            ], null, P.IconSlidersTwoOutlineRegular)) : null,
          tab === 'browser' ? h('div', { role: 'tabpanel', 'data-arya-browser-settings': true },
            card('browser-safety', 'cardBrowserSafety', [
              valueRow('browserAllowedDomains'),
              rememberRow,
              valueRow('browserConfirmActions'),
            ], null, P.IconShieldOutlineRegular),
            card('browser-basics', 'cardBrowserBasics', [
              switchRow('browserHeaded', 'browserHeaded', 'browserHeadedHint', { art: arts.cursor(on('browserHeaded')) }),
              h(FolderField, { name: 'browserDownloadPath', model, shell, picker, idp: idPrefix, caption: tr('browserDownloadPathCaption') }),
              h(BrowserDataControl),
            ], null, P.IconGlobeOutlineRegular),
            card('live-view', 'cardLiveView', [
              switchRow('liveViewEnabled', 'liveViewEnabledLabel', 'liveViewEnabledHint', {}),
              switchRow('snapshotsEnabled', 'snapshotsEnabledLabel', 'snapshotsEnabledHint', {}),
              switchRow('snapshotAfterSteps', 'snapshotAfterStepsLabel', 'snapshotAfterStepsHint', {}),
              numRow('userHoldTimeoutSec'),
              numRow('helpTimeoutSec'),
            ], null, P.IconFullscreenOutlineRegular),
            card('browser-tools', 'cardBrowserTools', [
              h(MenuField, { name: 'browserTools', model, shell, titleKey: 'browserTools', hintKey: 'browserToolsHint', items: profilePresets }),
              h('p', { key: 'tools-note', className: 'arya-span', style: { ...descStyle, margin: 0 } }, tr('browserToolsSummary') + ' ' + tr('toolsCostNote') + ' ' + tr('toolsNowLine').replace('{p}', profileNow).replace('{c}', toolWords(toolCountOf(profileNow), statusVaultTools, statusHostTools))),
            ], null, P.IconChecklistOutlineRegular),
            card('browser-advanced', 'cardBrowserAdvanced', [
              h(ExecutableField, { name: 'browserExecutablePath', model, shell, picker, browsers, idp: idPrefix }),
              h(FolderField, { name: 'browserProfile', model, shell, picker, idp: idPrefix }),
              valueRow('browserSession'), valueRow('browserCdp'),
              h(FileField, { name: 'browserStateFile', model, shell, picker, accept: /\.json$/i, idp: idPrefix }),
              valueRow('browserNamespace'), valueRow('browserIdleTimeout'),
              h(FileField, { name: 'browserCaCert', model, shell, picker, accept: /\.(?:pem|crt)$/i, idp: idPrefix }),
              switchRow('browserUseSystemCa', 'browserUseSystemCa', 'browserUseSystemCaHint', { icon: P.IconShieldOutlineRegular }),
              numRow('browserDefaultTimeoutMs'),
              numRow('browserMaxOutput'),
              switchRow('browserContentBoundaries', 'browserContentBoundaries', 'browserContentBoundariesHint', {}),
              switchRow('browserAllowFileAccess', 'browserAllowFileAccess', 'browserAllowFileAccessHint', {}),
              h(FolderField, { name: 'browserScreenshotDir', model, shell, picker, idp: idPrefix }),
              segRow('browserScreenshotFormat', 'browserScreenshotFormat', [{ value: '', label: tr('formatDefault') }, { value: 'png', label: 'PNG' }, { value: 'jpeg', label: 'JPEG' }], 'browserScreenshotFormatHint'),
              numRow('browserScreenshotQuality'),
              valueRow('browserProxy'), valueRow('browserProxyBypass'), valueRow('browserUserAgent'),
              valueRow('browserActionPolicy'),
              restartRow('browser', 'restartBrowser'),
            ], null, P.IconSlidersTwoOutlineRegular)) : null,
          tab === 'look' ? h('div', { role: 'tabpanel', 'data-arya-look-settings': true },
            h('p', { key: 'look-truth', className: 'arya-caption', 'data-arya-look-note': true, style: descStyle }, tr('lookTruth')),
            card('indicator', 'cardIndicator', [
              switchRow('indicatorEnabled', 'indicator', 'indicatorHint', { art: arts.indicator(on('indicatorEnabled'), fieldText('indicatorPosition') === 'bottom'), caption: tr('indicatorCaption') }),
              switchRow('remoteIndicatorVisible', 'remoteVisible', 'remoteVisibleHint', { icon: P.IconShareOutlineRegular }),
              iconCardsRow('indicatorPosition', 'position', null, [{ value: 'top', glyph: '↑', label: tr('top') }, { value: 'bottom', glyph: '↓', label: tr('bottom') }]),
              numRow('indicatorIdleMs'),
              valueRow('indicatorText'),
              valueRow('pointerLabel'),
            ], h(P.Button, { variant: 'outline', size: 'sm', disabled: !writable, onClick: () => runAction({ previewToken: Date.now() }, 'previewed') }, tr('preview')), P.IconPersonalizationOutlineRegular),
            card('overlay', 'cardOverlay', [
              switchRow('progressOverlayEnabled', 'progressOverlay', 'progressOverlayHint', { art: arts.progress(on('progressOverlayEnabled')) }),
              switchRow('progressOverlayLocked', 'progressLocked', 'progressLockedHint', { art: arts.lock(on('progressOverlayLocked')) }),
              segRow('progressOverlayMode', 'progressMode', [{ value: 'summary', label: tr('progressModeSummary') }, { value: 'source', label: tr('progressModeSource') }], 'progressModeHint'),
              h(ShortcutRow, { name: 'progressLockShortcut', model, shell }),
            ], h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-open-progress': true, disabled: !writable, onClick: () => runAction({ progressOverlayEnabled: true, progressPreviewToken: Date.now() }, 'previewed') }, tr('openProgress')), P.IconFullscreenOutlineRegular),
            card('geometry', 'cardGeometry', [
              numRow('progressOverlayOpacity'), numRow('progressOverlayWidth'), numRow('progressOverlayHeight'),
              iconCardsRow('progressOverlayPosition', 'progressPosition', null, [
                { value: 'top-left', glyph: '↖', label: tr('progress_topLeft') },
                { value: 'top-right', glyph: '↗', label: tr('progress_topRight') },
                { value: 'bottom-left', glyph: '↙', label: tr('progress_bottomLeft') },
                { value: 'bottom-right', glyph: '↘', label: tr('progress_bottomRight') },
                { value: 'custom', glyph: '⌖', label: tr('progress_custom') }]),
              numRow('progressOverlayX', !positionCustom), numRow('progressOverlayY', !positionCustom),
            ], null, P.IconSlidersTwoOutlineRegular)) : null,
          tab === 'vault' ? h('div', { role: 'tabpanel', 'data-arya-vault-tab': true }, h(VaultSection)) : null,
          tab === 'status' ? h('div', { role: 'tabpanel', 'data-arya-status-tab': true },
            h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: '8px', margin: '0 0 10px', flexWrap: 'wrap' } },
              h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-restart': 'browser', disabled: !canRestart, onClick: () => restartLane('browser') }, tr('restartBrowser')),
              h(P.Button, { variant: 'outline', size: 'sm', 'data-arya-restart': 'desktop', disabled: !canRestart, onClick: () => restartLane('desktop') }, tr('restartDesktop')),
              h(P.Button, { variant: 'ghost', size: 'sm', icon: h(P.IconRefreshOutlineRegular, { size: 14 }), onClick: load }, tr('statusRefresh'))),
            restartNotice ? h('p', { role: 'status', 'aria-live': 'polite', style: descStyle }, restartNotice) : null,
            h(StatusSection, { status, statusError, writable, load, onResume: () => runAction({ resumeToken: Date.now() }, 'resumed') })) : null,
          saveBar));
    }
    // Hosts without the primitives catalog keep a working plain form over the same
    // save ladder — the settings stay editable and the chat rows never depend on it.
    function LegacyCard({ scope, savePatch, as = 'li' }) {
      const state = React.useSyncExternalStore((fn) => scope.subscribe(fn), () => scope.getSnapshot());
      if ((state.status !== undefined && state.status !== 'ready') || !state.value) return h(as, { 'data-arya-unavailable': true }, h('p', { role: 'status' }, tr(state.status === 'loading' ? 'loadingSettings' : 'notLoaded')), h('button', { type: 'button', onClick: () => window.location.reload() }, tr('reloadSettings')));
      const saved = { ...defaults, ...state.value };
      const keys = Object.keys(defaults).filter((key) => !/Token$/.test(key));
      const [draft, setDraft] = React.useState(saved);
      const dirty = keys.some((key) => !equal(draft[key], saved[key]));
      const [message, setMessage] = React.useState('');
      const change = (key, value) => setDraft((prev) => ({ ...prev, [key]: value }));
      const save = () => {
        const patch = {};
        for (const key of keys) if (!equal(draft[key], saved[key])) patch[key] = draft[key];
        savePatch(patch).then(() => setMessage(tr('saved'))).catch((error) => setMessage(tr('failed') + ': ' + String((error && error.message) || error)));
      };
      return h(as, { 'data-arya-settings': 'true' },
        h('h2', null, tr('title')), h('p', null, tr('intro')),
        ...keys.map((key) => h('label', { key, style: { display: 'flex', gap: '10px', alignItems: 'center', padding: '4px 0' } },
          h('span', { style: { minWidth: '240px' } }, hasKey(key) ? tr(key) : key),
          typeof defaults[key] === 'boolean' ? h('input', { type: 'checkbox', checked: !!draft[key], onChange: (event) => change(key, event.target.checked) })
            : typeof defaults[key] === 'number' ? h('input', { type: 'number', value: draft[key], onChange: (event) => change(key, Number(event.target.value)) })
              : h('input', { type: 'text', size: 40, value: draft[key], onChange: (event) => change(key, event.target.value) }))),
        h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
          h('button', { type: 'button', disabled: !dirty, onClick: () => { setDraft(saved); setMessage(''); } }, tr('discard')),
          h('button', { type: 'button', disabled: !dirty, onClick: save }, tr('save'))),
        message ? h('p', { role: 'status' }, message) : null);
    }
    function Card(props) {
      if (typeof props.t === 'function') tr = props.t;
      if (props.view === 'summary') return h('span', { 'data-arya-summary': true }, tr('pluginDescription'), ' ', h('span', { style: { color: 'var(--dsw-alias-label-link,#71a7ff)' } }, tr('openSettings')));
      if (!P || !props.model) return h(LegacyCard, props);
      return h(SettingsPage, props);
    }
    // Chat rows, keyed by wire tool name per lane (AGENTS.md rule 9). The lanes are
    // Vercel's MCP servers, so the desktop table names all 75 desktop_* tools and the
    // browser table all 36 agent_browser_* tools (0.45.1 core, incl. the dialog
    // tools): no call falls back to the generic card.
    const actionKeys = { desktop_snapshot: 'see', desktop_find: 'findControl', desktop_screenshot: 'see', desktop_get: 'read', desktop_is: 'read', desktop_click: 'clickAction', desktop_double_click: 'clickAction', desktop_triple_click: 'clickAction', desktop_right_click: 'clickAction', desktop_type: 'typeAction', desktop_set_value: 'valueAction', desktop_clear: 'clearField', desktop_focus: 'focusTarget', desktop_select: 'chooseOption', desktop_toggle: 'toggleControl', desktop_check: 'toggleControl', desktop_uncheck: 'toggleControl', desktop_expand: 'expandControl', desktop_collapse: 'expandControl', desktop_scroll: 'scrollAction', desktop_scroll_to: 'scrollTo', desktop_press: 'keyAction', desktop_key_down: 'keyAction', desktop_key_up: 'keyAction', desktop_hover: 'hoverAction', desktop_drag: 'dragAction', desktop_mouse_move: 'pointerAction', desktop_mouse_click: 'clickAction', desktop_mouse_down: 'pointerAction', desktop_mouse_up: 'pointerAction', desktop_mouse_wheel: 'scrollAction', desktop_launch: 'launchAction', desktop_close_app: 'closeApp', desktop_list_windows: 'windows', desktop_list_displays: 'windows', desktop_list_apps: 'windows', desktop_focus_window: 'focusTarget', desktop_resize_window: 'windowAction', desktop_move_window: 'windowAction', desktop_minimize: 'windowAction', desktop_maximize: 'windowAction', desktop_restore: 'restoreWin', desktop_list_surfaces: 'dialogSurfaces', desktop_open_system_surface: 'dialogSurfaces', desktop_list_notifications: 'notificationsAction', desktop_dismiss_notification: 'notificationsAction', desktop_dismiss_all_notifications: 'notificationsAction', desktop_notification_action: 'notificationsAction', desktop_clipboard_get: 'clipboardAction', desktop_clipboard_set: 'clipboardAction', desktop_clipboard_clear: 'clipboardAction', desktop_wait: 'waitAction', desktop_status: 'statusAction', desktop_permissions: 'statusAction', desktop_version: 'statusAction', desktop_batch: 'seriesTitle', desktop_skills_list: 'guideAction', desktop_skills_get: 'guideAction', desktop_skills_path: 'guideAction', desktop_session_start: 'sessionAction', desktop_session_end: 'sessionAction', desktop_session_list: 'sessionAction', desktop_session_gc: 'sessionAction', desktop_cursor_overlay_enable: 'overlayAction', desktop_cursor_overlay_disable: 'overlayAction', desktop_trace_show: 'traceAction', desktop_trace_export: 'traceAction', desktop_sandbox_install: 'sandboxAction', desktop_sandbox_create: 'sandboxAction', desktop_sandbox_start: 'sandboxAction', desktop_sandbox_stop: 'sandboxAction', desktop_sandbox_status: 'sandboxAction', desktop_sandbox_list: 'sandboxAction', desktop_sandbox_rm: 'sandboxAction', desktop_sandbox_exec: 'sandboxAction' };
    const browserActionKeys = { open: 'openPage', upload: 'uploadPage', download: 'downloadPage', wait_for_download: 'waitDownloadPage', pdf: 'pdfPage', console: 'consolePage', errors: 'errorsPage', clipboard_read: 'clipboardPage', clipboard_write: 'clipboardPage', clipboard_copy: 'clipboardPage', clipboard_paste: 'clipboardPage', batch: 'batchPage', diff_snapshot: 'diffPage', diff_screenshot: 'diffPage', diff_url: 'diffPage', find: 'findPage', hover: 'hoverPage', drag: 'dragPage', confirm: 'confirmPage', deny: 'confirmPage', wait_for_url: 'waitPage', wait_for_function: 'waitPage', get_html: 'readPage', get_value: 'readPage', get_attr: 'readPage', get_count: 'infoPage', get_box: 'infoPage', get_styles: 'infoPage', is_visible: 'infoPage', is_enabled: 'infoPage', is_checked: 'infoPage', keyboard_type: 'keyPage', keyboard_insert_text: 'keyPage', keydown: 'keyPage', keyup: 'keyPage', tab_keep: 'tabsPage', window_new: 'tabsPage', frame_switch: 'tabsPage', frame_main: 'tabsPage', inspect: 'inspectPage', a11y: 'readPage', network_requests: 'consolePage', network_request: 'consolePage', storage_get: 'statePage', storage_set: 'statePage', storage_clear: 'statePage', cookies_get: 'statePage', cookies_set: 'statePage', cookies_clear: 'statePage', state_save: 'statePage', state_load: 'statePage', state_list: 'statePage', state_clear: 'statePage', state_show: 'statePage', set_viewport: 'devicePage', set_device: 'devicePage', set_geo: 'devicePage', set_offline: 'devicePage', set_headers: 'devicePage', set_credentials: 'devicePage', set_media: 'devicePage', record_start: 'recordPage', record_stop: 'recordPage', trace_start: 'tracePage', trace_stop: 'tracePage', read: 'readPage', snapshot: 'lookPage', click: 'clickPage', dblclick: 'clickPage', fill: 'typePage', type: 'typePage', press: 'keyPage', screenshot: 'shotPage', eval: 'evalPage', tab_new: 'tabsPage', tab_list: 'tabsPage', tab_switch: 'tabsPage', tab_close: 'tabsPage', close: 'closePage', wait_ms: 'waitPage', wait_for_selector: 'waitPage', wait_for_text: 'waitPage', wait_for_load: 'waitPage', get_text: 'readPage', get_url: 'infoPage', get_title: 'infoPage', scroll: 'scrollPage', back: 'navPage', forward: 'navPage', reload: 'navPage', select: 'selectPage', check: 'togglePage', uncheck: 'togglePage', flow_run: 'flowRun', flow_save: 'flowSave', flow_list: 'flowInspect', flow_steps: 'flowInspect', tools_profiles: 'toolsAction', dialog_status: 'dialogPage', dialog_accept: 'dialogPage', dialog_dismiss: 'dialogPage' };
    const isBrowserTool = (name) => /^mcp__arya_browser__/.test(name || '');
    const shortTool = (name) => String(name || '').replace(/^mcp__arya_desktop__/, '').replace(/^mcp__arya_browser__agent_browser_/, '');
    const desktopTool = (name) => /^mcp__arya_desktop__desktop_[a-z_]+$/.test(name || '') || (/^mcp__arya_browser__agent_browser_[a-z_]+$/.test(name || '') && name !== 'mcp__arya_browser__agent_browser_close');
    const objectArgs = (value) => { if (typeof value === 'string') try { return JSON.parse(value); } catch { return {}; } return value && typeof value === 'object' ? value : {}; };
    function receipt(message) {
      for (const part of message?.content || []) if (part.type === 'text' && typeof part.text === 'string') try { return JSON.parse(part.text); } catch {}
      return {};
    }
    const resultStatus = (message) => message?.isError ? ((message.content || []).some((part) => part.type === 'text' && /COMPUTER_USE_STOPPED_BY_USER|COMPUTER_USE_STOPPED_IN_DSH/.test(part.text)) ? 'stopped' : 'failed') : 'completed';
    const mouseIcon = () => h('svg', { viewBox: '0 0 24 24', width: 17, height: 17, fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, 'aria-hidden': true, style: { verticalAlign: 'middle', flexShrink: 0 } }, h('rect', { x: 6, y: 2, width: 12, height: 20, rx: 6 }), h('path', { d: 'M12 2v7M6 10h12' }));
    // 3.1.0 rework: the harness's tool-process group body caps its height (max-height: min(400px,50vh); overflow-y:auto),
    // which clips the live view's chrome. Lift the cap for any scroll body that holds our live iframe.
    const LIVE_FIT_CSS = ':is([class*="_body"],.body):has(iframe[data-arya-live-view]){max-height:none!important;overflow:visible!important;scrollbar-gutter:auto!important}';
    const activityCss = `.arya-activity{color:var(--dsw-alias-label-secondary,inherit);font-size:13px;line-height:1.6;margin:7px 0}.arya-activity>summary{cursor:pointer;display:flex;align-items:center;gap:8px;list-style:none}.arya-activity>summary::-webkit-details-marker{display:none}.arya-activity .arya-activity-label{color:var(--dsw-alias-label-primary,inherit)}.arya-activity .arya-activity-state{font-size:12px;opacity:.72;margin-left:4px}.arya-activity[open]{padding-bottom:8px}.arya-activity ol{margin:10px 0 4px 22px;padding-left:16px}.arya-activity li{padding:3px 0}.arya-activity .arya-activity-note{font-size:12px;opacity:.75}.arya-activity button{color:inherit;background:transparent;border:1px solid var(--dsw-alias-border-l2,#8885);border-radius:6px;padding:3px 8px;cursor:pointer}` + LIVE_FIT_CSS;
    function actionText(call, t) {
      const args = objectArgs(call.args), action = shortTool(call.name);
      let label = t((isBrowserTool(call.name) ? browserActionKeys[action] : actionKeys[action]) || 'seriesTitle');
      if (action === 'desktop_find' || action === 'find') { const query = args.name || args.text || args.value; if (query) label += '「' + String(query).slice(0, 60) + '」'; }
      if ((action === 'desktop_launch' || action === 'launch') && args.app) label += '「' + String(args.app).slice(0, 60) + '」';
      return label;
    }
    function seriesText(calls, t) {
      const actions = [...new Set(calls.filter((c) => c.status === 'completed').map((c) => actionText(c, t)))];
      return actions.slice(-3).join(t('and')) || t('seriesTitle');
    }
    function activityBody(call, renderFactorySlot, loadImage, t) {
      const data = receipt(call.message), images = (call.message?.content || []).filter((x) => x.type === 'image' && x.attachment);
      const disposition = data?.data?.disposition || {};
      return h(React.Fragment, null,
        disposition.delivery === 'delivered_unverified' && h('div', { className: 'arya-activity-note' }, t('sentOnly')),
        ['failed', 'stopped'].includes(call.status) && h('div', { role: 'status' }, t(call.status === 'stopped' ? 'stoppedAction' : 'stepError')),
        images.length > 0 && renderFactorySlot && loadImage && renderFactorySlot('conversation.images.content', { images, loadImage, align: 'start' }));
    }
    // ---- 3.1: live hub helpers (snapshots, outcomes, approval pictures) ----
    const LIVE = '/plugins/arya/live';
    // Rework #2: every live route needs this app-session's capability token. The same-origin
    // chat reads it once from the plugin's bootstrap route; a cross-origin page cannot read it.
    let liveTokenPromise = null;
    function liveCapability() {
      if (!liveTokenPromise) liveTokenPromise = fetch(LIVE + '/capability', { headers: { 'x-arya-client': 'aryacode' }, credentials: 'same-origin' }).then((r) => r.json()).then((j) => (j && j.ok ? String(j.token || '') : '')).catch(() => '');
      return liveTokenPromise;
    }
    function liveAuthed(url, token) { return url + (url.includes('?') ? '&' : '?') + 'token=' + encodeURIComponent(token || ''); }
    function useLiveToken() { const [tok, setTok] = React.useState(''); React.useEffect(() => { let alive = true; liveCapability().then((t) => { if (alive) setTok(t); }); return () => { alive = false; }; }, []); return tok; }
    // Rework #4 (D-12 / D-10): what the host allows right now (liveView, snapshots, screenshots).
    // One shared read per app session; the working-row live card mounts only when live view is on.
    let liveCapsPromise = null;
    let liveCapsCache = null;
    function readLiveCaps() {
      if (!liveCapsPromise) liveCapsPromise = liveCapability().then((tok) => fetch(liveAuthed(LIVE + '/state', tok))).then((r) => r.json()).then((j) => (j && j.ok ? (liveCapsCache = j.capabilities || {}) : null)).catch(() => null);
      return liveCapsPromise;
    }
    function useLiveCaps() {
      const [caps, setCaps] = React.useState(liveCapsCache);
      React.useEffect(() => { let alive = true; readLiveCaps().then((c) => { if (alive && c) setCaps(c); }); return () => { alive = false; }; }, []);
      return caps;
    }
    const snapSrc = (snap) => snap.url + (String(snap.url).includes('?') ? '&' : '?') + 't=' + encodeURIComponent(snap.id || '');
    const fmtTime = (ts) => { try { return new Date(ts).toLocaleTimeString([], { hour12: false }); } catch { return ''; } };
    function fetchSnapForCall(callId, kindPrefix) {
      if (!callId) return Promise.resolve(null);
      const url = LIVE + '/snap-of?callId=' + encodeURIComponent(callId) + (kindPrefix ? '&kind=' + encodeURIComponent(kindPrefix) : '');
      return liveCapability().then((tok) => fetch(liveAuthed(url, tok))).then((r) => r.json()).then((j) => (j && j.ok && j.snapshot ? j.snapshot : null)).catch(() => null);
    }
    // One picture for a tool call, fetched and re-tried briefly: the host takes the
    // snapshot a moment after it sees the approval / question request.
    // Rework #4 (D-10): the hook reports when the retries are spent (done) so the card
    // can say honestly that there is no picture instead of "Taking a picture..." forever.
    function useSnapState(callId, kindPrefix, tries) {
      const [st, setSt] = React.useState({ snap: null, done: !callId });
      React.useEffect(() => {
        let alive = true, n = 0, timer = null;
        if (!callId) { setSt({ snap: null, done: true }); return undefined; }
        setSt({ snap: null, done: false });
        const tick = () => {
          fetchSnapForCall(callId, kindPrefix).then((s) => {
            if (!alive) return;
            if (s) { setSt({ snap: s, done: true }); return; }
            n += 1;
            if (n < (tries || 12)) timer = setTimeout(tick, 500);
            else setSt({ snap: null, done: true });
          });
        };
        tick();
        return () => { alive = false; if (timer) clearTimeout(timer); };
      }, [callId, kindPrefix]);
      return st;
    }
    function useSnapForCall(callId, kindPrefix, tries) { return useSnapState(callId, kindPrefix, tries).snap; }
    const snapAgeLine = (snap) => {
      const secs = Math.max(0, Math.round((Date.now() - (snap && snap.takenAt ? snap.takenAt : Date.now())) / 1000));
      const base = 'Shown from the page at ' + fmtTime(snap && snap.takenAt ? snap.takenAt : Date.now());
      if (secs < 60) return base + ' · fresh (' + secs + ' s ago)';
      return base + ' · ' + Math.round(secs / 60) + ' min ago — not live';
    };
    // The picture shown inside the harness's approval card (conversation.approval.detail)
    // and inside our confirm-actions question card. Only the tool call id is handed in.
    function ApprovalPicture(props) {
      const p = props || {};
      const callId = p.callId;
      const useChat = p.useChat;
      const caps = useLiveCaps();
      const snapState = useSnapState(callId, '', 16);
      const snap = snapState.snap;
      // Keep what the built-in detail showed: the command a command approval is about.
      let command;
      try {
        command = typeof useChat === 'function' ? useChat((snapshot) => {
          for (const node of snapshot.nodes.values()) {
            const root = node.kind === 'tool-call' ? node.data.root : undefined;
            if (root !== undefined && root.callId === callId && !('kind' in root) && root.phase === 'start') {
              try { const args = JSON.parse(root.argsRaw); const c = root.name === 'terminal_send' ? args.text : args.command; return typeof c === 'string' && c.length > 0 ? c : undefined; } catch { return undefined; }
            }
          }
          return undefined;
        }) : undefined;
      } catch { command = undefined; }
      const commandBox = command ? h('pre', { 'data-arya-approval-command': 'true', style: { margin: '6px 0', padding: '8px 10px', borderRadius: '8px', background: '#17181c', color: '#e6e6ea', fontSize: '12px', whiteSpace: 'pre-wrap', wordBreak: 'break-word', maxHeight: '160px', overflow: 'auto' } }, command) : null;
      if (!snap) {
        // Rework #4 (D-10): honest fallback per class - screenshots off, capture failed, no call id.
        const noShots = Boolean(caps && caps.screenshots === false);
        const fallback = !callId ? 'No picture is available for this request.'
          : !snapState.done ? 'Taking a picture of what this is about\u2026'
            : noShots ? "Screenshots are off, so there's no picture."
              : 'No picture could be taken for this request - the snapshot failed. Decide from the text above.';
        return h(React.Fragment, null, commandBox,
          h('div', { 'data-arya-approval-picture': snapState.done ? 'none' : 'pending', 'data-arya-snap-fallback': !snapState.done ? undefined : noShots ? 'screenshots_off' : callId ? 'capture_failed' : 'no_call', style: { fontSize: '12px', opacity: .7, padding: '6px 0' } }, fallback));
      }
      const lane = snap.kind === 'approval' ? 'Browser' : snap.kind === 'desktop-approval' ? 'Desktop' : snap.kind === 'desktop-question' ? 'Desktop' : snap.kind === 'ask_user_question' ? 'Browser' : 'Picture';
      const what = lane + (snap.caption ? ' \u00b7 ' + snap.caption : '');
      return h(React.Fragment, null, commandBox,
        h('div', { 'data-arya-approval-picture': 'ready', 'data-arya-snap-kind': snap.kind, style: { margin: '8px 0', border: '1px solid var(--dsw-alias-border-l2,#8885)', borderRadius: '10px', overflow: 'hidden', background: '#0e0f11' } },
          h('img', { src: snapSrc(snap), alt: 'Picture of what the agent is about to do (' + what + ')', style: { display: 'block', width: '100%', maxHeight: '320px', objectFit: 'contain' } }),
          h('div', { style: { padding: '6px 10px', fontSize: '12px', color: '#e6e6ea', background: '#17181c', display: 'flex', flexDirection: 'column', gap: '2px' } },
            h('span', { 'data-arya-snap-what': 'true', style: { fontWeight: 600 } }, 'What this is about: ' + what),
            h('span', { 'data-arya-snap-age': 'true', style: { opacity: .78 } }, snapAgeLine(snap)))));
    }
    const CONFIRM_HEADERS = new Set(['approve this change', 'confirm this action', 'confirm action']);
    // Confirm-actions questions (header "Approve this change", two options) get the
    // harness's approval card with the picture: the ask_user_question card itself has no
    // image slot. Any other question keeps the stock question UI.
    function selectConfirmActions(pending) {
      if (!pending || pending.kind !== 'question' || !Array.isArray(pending.questions) || pending.questions.length !== 1) return null;
      const item = pending.questions[0] || {};
      if (typeof pending.answer !== 'function' || item.multiSelect === true) return null;
      const options = Array.isArray(item.options) ? item.options : [];
      if (options.length !== 2) return null;
      const header = String(item.header || '').trim().toLowerCase();
      const intentOk = Boolean(item.intent && item.intent.kind === 'approval');
      if (!intentOk && !CONFIRM_HEADERS.has(header)) return null;
      if (String(item.id || '').startsWith('cua-')) return null; // the built-in CUA card keeps its own
      return { pending, item, options, approve: options[0].label, reject: options[1].label };
    }
    function ConfirmActionsCard({ matched, renderFactorySlot }) {
      const m = matched || {};
      const pending = m.pending, item = m.item || {};
      if (!pending) return null;
      const answer = (label) => pending.answer({ answers: [{ id: item.id, selected: [label] }] });
      const snap = pending.snapshot();
      return renderFactorySlot('conversation.approval.card', {
        requestKey: pending.key,
        ...(pending.callId === undefined ? {} : { callId: pending.callId }),
        title: item.question,
        ...(item.detail ? { description: item.detail } : {}),
        ...(item.intent && item.intent.subject ? { subject: item.intent.subject } : {}),
        allowLabel: m.approve, canAnswer: () => pending.snapshot().channel !== 'none' && !pending.snapshot().closed,
        onAllow: () => answer(m.approve), onReject: () => answer(m.reject),
      });
    }
    // Desktop lane: the picture the host took after the call (snapshot only; the desktop
    // lane has no takeover). Shown with the row while the call runs and after it settles.
    function DesktopSnapshot({ callId, phase }) {
      const snap = useSnapForCall(callId || '', 'desktop', 8);
      if (!callId || !snap) return null;
      const label = snap.kind === 'desktop-approval' ? 'Desktop picture for this approval' : snap.kind === 'desktop-error' ? 'Desktop after the error' : 'Desktop snapshot after this step';
      return h('div', { 'data-arya-desktop-snapshot': snap.kind || 'desktop', style: { margin: '6px 0', maxWidth: '680px', border: '1px solid var(--dsw-alias-border-l2,#8885)', borderRadius: '10px', overflow: 'hidden', background: '#0e0f11' } },
        h('img', { src: snapSrc(snap), alt: label, style: { display: 'block', width: '100%', maxHeight: '300px', objectFit: 'contain' } }),
        h('div', { style: { padding: '5px 10px', fontSize: '12px', color: '#e6e6ea', background: '#17181c' } }, label + ' · ' + fmtTime(snap.takenAt) + ' · snapshot only, no takeover'));
    }
    // The live panel, sized by what it reports (no clipped chrome, no inner scrollbar).
    // Rework #6: Expand to full screen — the same iframe is promoted (never reparented or reloaded)
    // to a fixed opaque full-window overlay with a 48 px top bar and the same bottom controls; Esc,
    // Exit or settling closes it and the chat slot keeps its pre-expand height.
    let closeOtherExpanded = null;
    const LIVE_EXPANDED_CSS = 'html.arya-live-expanded-open,html.arya-live-expanded-open body{overflow:hidden!important}';
    function LiveFrame({ title, minHeight, maxHeight, sessionId }) {
      const ref = React.useRef(null);
      const liveTok = useLiveToken();
      // The panel reports its height every second (postMessage) and, same-origin, the
      // frame can also measure the card directly. Height lives in state: a direct
      // style write was reset to the initial 560px on the next chat re-render (the
      // deep-dive timer ticks every second), which left an inner scrollbar clipping the header.
      const [box, setBox] = React.useState(null);
      const [expanded, setExpanded] = React.useState(false);
      const expandedRef = React.useRef(false);
      const frozenRef = React.useRef(null);
      const boxRef = React.useRef(null);
      boxRef.current = box;
      expandedRef.current = expanded;
      const setExp = React.useCallback((on) => {
        if (on) {
          if (closeOtherExpanded && closeOtherExpanded !== setExp) closeOtherExpanded(false);
          closeOtherExpanded = setExp;
          if (!expandedRef.current) { frozenRef.current = boxRef.current || minHeight || 520; setExpanded(true); }
        } else {
          if (closeOtherExpanded === setExp) closeOtherExpanded = null;
          setExpanded(false);
        }
      }, [minHeight]);
      React.useEffect(() => {
        const clampH = (raw) => { const hgt = Number(raw); if (!Number.isFinite(hgt) || hgt <= 0) return null; return Math.max(180, Math.min(maxHeight || 980, Math.round(hgt))); };
        const apply = (raw) => { const v = clampH(raw); if (v !== null) setBox((prev) => (prev === v ? prev : v)); };
        const onMsg = (e) => {
          if (!e.data) return;
          if (ref.current && e.source && ref.current.contentWindow && e.source !== ref.current.contentWindow) return;
          if (e.data.type === 'arya-live-expand') { setExp(Boolean(e.data.on)); return; }
          if (e.data.type !== 'arya-live-height') return;
          apply(e.data.height);
        };
        const measure = () => {
          try {
            const doc = ref.current && ref.current.contentDocument;
            if (!doc) return;
            const card = doc.getElementById('card');
            const hgt = card ? card.getBoundingClientRect().height : (doc.body ? doc.body.scrollHeight : 0);
            if (hgt > 0) apply(hgt + 6);
          } catch { /* cross-origin: postMessage only */ }
        };
        window.addEventListener('message', onMsg);
        const timer = setInterval(measure, 500);
        return () => { window.removeEventListener('message', onMsg); clearInterval(timer); };
      }, [minHeight, maxHeight, setExp]);
      // Rework #3: tell the panel the host window size so it can give the picture a responsive height:
      // a 200 px band at 1280x819, 236 px at 1440x980, the whole page while the person is in control.
      React.useEffect(() => {
        const send = () => {
          try {
            const panelWin = ref.current && ref.current.contentWindow;
            if (panelWin) panelWin.postMessage({ type: 'arya-live-host', width: window.innerWidth, height: window.innerHeight }, '*');
          } catch { /* not mounted yet */ }
        };
        const frame = ref.current;
        if (frame) frame.addEventListener('load', send);
        send();
        window.addEventListener('resize', send);
        const timer = setInterval(send, 1000);
        return () => { if (frame) frame.removeEventListener('load', send); window.removeEventListener('resize', send); clearInterval(timer); };
      }, []);
      // Rework #6: while expanded, mark the rest of the app inert and keep ancestors from clipping a
      // position:fixed child; a capture-phase Esc leaves the overlay only (it never hands control back).
      React.useEffect(() => {
        const frame = ref.current;
        if (!frame) return undefined;
        const post = (d) => { try { if (frame.contentWindow) frame.contentWindow.postMessage(d, '*'); } catch { /* gone */ } };
        if (!expanded) { post({ type: 'arya-live-expanded', on: false }); return undefined; }
        document.documentElement.classList.add('arya-live-expanded-open');
        const marked = [];
        const touched = [];
        let el = frame;
        while (el && el !== document.body) {
          const parent = el.parentElement;
          if (!parent) break;
          for (const sib of Array.from(parent.children)) {
            if (sib === el) continue;
            if (!sib.hasAttribute('data-arya-inert')) {
              sib.setAttribute('data-arya-inert', '1'); sib.setAttribute('inert', ''); sib.setAttribute('aria-hidden', 'true');
              marked.push(sib);
            }
          }
          if (el !== frame) {
            touched.push([el, el.style.transform, el.style.filter, el.style.willChange, el.style.contain, el.style.overflow]);
            el.style.transform = 'none'; el.style.filter = 'none'; el.style.willChange = 'auto'; el.style.contain = 'none'; el.style.overflow = 'visible';
          }
          el = parent;
        }
        post({ type: 'arya-live-expanded', on: true });
        post({ type: 'arya-live-host', width: window.innerWidth, height: window.innerHeight });
        const onKey = (e) => { if (e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); setExp(false); };
        const onResize = () => post({ type: 'arya-live-host', width: window.innerWidth, height: window.innerHeight });
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('resize', onResize);
        return () => {
          window.removeEventListener('keydown', onKey, true);
          window.removeEventListener('resize', onResize);
          document.documentElement.classList.remove('arya-live-expanded-open');
          for (const sib of marked) { sib.removeAttribute('data-arya-inert'); sib.removeAttribute('inert'); sib.removeAttribute('aria-hidden'); }
          for (const [node, tr, fi, wc, ct, ov] of touched) { node.style.transform = tr; node.style.filter = fi; node.style.willChange = wc; node.style.contain = ct; node.style.overflow = ov; }
          if (closeOtherExpanded === setExp) closeOtherExpanded = null;
          post({ type: 'arya-live-expanded', on: false });
        };
      }, [expanded, setExp]);
      const frozen = frozenRef.current || box || minHeight || 520;
      const frameStyle = expanded
        ? { position: 'fixed', left: '0px', top: '38px', width: '100vw', height: 'calc(100vh - 38px)', maxWidth: 'none', maxHeight: 'none', display: 'block', border: '0', borderRadius: '0', margin: '0', zIndex: 2147483000, background: 'var(--dsw-alias-bg-base, #ffffff)' }
        : { width: '100%', maxWidth: '680px', display: 'block', height: frozen + 'px', border: '1px solid var(--dsw-alias-border-l2,#8885)', borderRadius: '8px', marginTop: '6px', background: '#0e0f11' };
      return h('div', { 'data-arya-live-slot': 'true', 'data-arya-expanded': expanded ? 'true' : undefined, role: expanded ? 'dialog' : undefined, 'aria-modal': expanded ? 'true' : undefined, 'aria-label': expanded ? 'Live browser — full screen' : undefined, style: expanded ? { height: frozen + 'px', maxWidth: '680px', overflow: 'visible' } : { maxWidth: '680px' } },
        h('style', null, LIVE_FIT_CSS + (expanded ? LIVE_EXPANDED_CSS : '')),
        h('iframe', { ref, title: expanded ? 'Live browser — full screen' : title, src: liveTok ? (liveAuthed(LIVE + '/panel', liveTok) + (sessionId ? '&session=' + encodeURIComponent(String(sessionId)) : '')) : 'about:blank', allow: 'clipboard-read; clipboard-write', 'data-arya-live-view': 'true', style: frameStyle }));
    }

    function outcomeFromText(text) {
      const s = String(text || '');
      if (/^Finished:/i.test(s)) { const m = s.match(/had control for about (\d+) min/i); return m ? ('You had control · ' + m[1] + ' min · then Arya continued') : 'Finished — Arya continued'; }
      if (/^Approved:/i.test(s)) return 'Approved — Yes, do it';
      if (/^Declined:/i.test(s)) return 'Declined — nothing was approved';
      if (/^Cancelled:/i.test(s)) return 'Skipped — nothing was approved';
      if (/^Timed out/i.test(s)) return 'Timed out — nothing was approved';
      return '';
    }
    function MouseToolRow({ toolName, phase, block, sessionId, renderFactorySlot, loadImage, inspect, t }) {
      // Rework #4 (D-12): feature off = 3.0.1 DOM - no live iframe on working browser rows
      // when Live view is off (capabilities read once from the host; unknown = not yet mounted).
      const caps = useLiveCaps();
      const message = phase === 'result' ? block.message : undefined;
      const status = phase === 'result' ? resultStatus(message) : 'working';
      const call = { name: toolName, args: block.call?.arguments ?? block.arguments, message, status };
      const stateKey = status === 'failed' ? 'failedAction' : status === 'stopped' ? 'stoppedAction' : status;
      const desktop = /^mcp__arya_desktop__/.test(String(toolName || ''));
      const callId = block?.call?.id ?? block?.callId ?? message?.callId ?? block?.id ?? null;
      return h('div', { 'data-arya-tool-wrap': desktop ? 'desktop' : 'browser' },
        isBrowserTool(toolName) && phase !== 'result' && caps && caps.liveView !== false && h(LiveFrame, { title: 'Live browser view', minHeight: 520, maxHeight: 900, sessionId }),
        desktop && callId && h(DesktopSnapshot, { callId, phase }),
        h('details', { className: 'arya-activity', 'data-arya-action': true },
          h('style', null, activityCss),
          h('summary', null,
            mouseIcon(),
            h('span', { className: 'arya-activity-label' }, status === 'working' ? t('working') : actionText(call, t)),
            h('span', { className: 'arya-activity-state' }, t(stateKey)),
            activityBody(call, renderFactorySlot, loadImage, t),
            inspect && h('button', { type: 'button', onClick: inspect }, t('showDetails')))));
    }
    // 3.1: the request-user-help call row. It carries the live panel (same-origin
    // iframe on our loopback route): the page, the reason, Take control, I'm done
    // and Skip. When the request settles, the row keeps the agent-visible answer.
    function helpArgsOf(block) {
      const candidates = [block?.call?.arguments, block?.arguments, block?.args, block?.input, block?.call?.input, block?.call?.args, block?.parameters, block?.call?.parameters, block?.argumentsJson];
      for (const raw of candidates) {
        if (raw === undefined || raw === null) continue;
        try { const a = typeof raw === 'string' ? JSON.parse(raw) : raw; if (a && typeof a === 'object' && !Array.isArray(a) && Object.keys(a).length) return a; } catch { /* next */ }
      }
      return {};
    }
    function HelpToolRow({ phase, block, sessionId }) {
      const args = helpArgsOf(block);
      const settled = phase === 'result';
      const callId = block?.call?.id ?? block?.callId ?? block?.message?.callId ?? block?.id ?? null;
      const resultText = settled ? (block?.message?.content || []).filter((c) => c && c.type === 'text').map((c) => c.text).join(' ').trim() : '';
      const [outcome, setOutcome] = React.useState(null);
      React.useEffect(() => {
        if (!settled) { setOutcome(null); return undefined; }
        let alive = true;
        // The settled line for this exact request (by call id), else the latest one the host knows.
        liveCapability().then((tok) => (callId
          ? fetch(liveAuthed(LIVE + '/help-of?callId=' + encodeURIComponent(callId), tok)).then((r) => r.json()).then((j) => (j && j.ok && j.help) || null).catch(() => null)
          : Promise.resolve(null))
          .then((found) => found || fetch(liveAuthed(LIVE + '/state', tok)).then((r) => r.json()).then((s) => (s && s.ok && s.help) || null).catch(() => null))
          .then((h2) => { if (alive && h2) setOutcome(h2); })).catch(() => {});
        return () => { alive = false; };
      }, [settled, callId]);
      const afterSnap = useSnapForCall(settled ? (callId || '') : '', 'after', 6);
      const outcomeLine = settled ? ((outcome && outcome.line) || outcomeFromText(resultText)) : '';
      const ourTitle = String(args.prompt || args.title || args.action || '').slice(0, 300);
      return h('div', { className: 'arya-help', 'data-arya-help': settled ? 'settled' : 'open', style: { border: '1px solid var(--dsw-alias-border-l2, #8885)', borderRadius: '12px', padding: '8px 10px', margin: '6px 0', maxWidth: '680px', boxSizing: 'border-box', overflow: 'hidden' } },
        h('style', null, '.arya-help{min-width:0}.arya-help .why{display:flex;gap:6px;align-items:center}.arya-help .pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;background:#fef3c7;color:#7a4d00}.arya-help .pill.approve{background:#dbeafe;color:#1e429f}.arya-help .whytext{font-size:11px;font-weight:700;letter-spacing:.02em;text-transform:uppercase;color:var(--dsw-alias-label-secondary,#9a6700)}.arya-help .ttl{font-weight:600;margin:2px 0 6px;overflow-wrap:anywhere}.arya-help .priv{font-size:13px;font-weight:600;margin:4px 0;color:var(--dsw-alias-state-success-primary,#1a7f37)}.arya-help .det{font-size:13px;opacity:.85;margin:4px 0}.arya-help .outcome{font-size:13px;font-weight:600;margin:4px 0;color:var(--dsw-alias-state-success-primary,#1a7f37)}.arya-help .after{display:flex;align-items:center;gap:8px;margin:6px 0 0}.arya-help .after img{display:block;max-height:110px;max-width:200px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,#8885);background:#0e0f11}.arya-help iframe{display:block;width:100%;max-width:100%;border:1px solid var(--dsw-alias-border-l2,#8883);border-radius:8px;background:#0e0f11}' + LIVE_FIT_CSS),
        // Rework #2b: the open card IS the live panel — its own header carries the state pill, the site,
        // the reason, the ask and the private line, so the outer row no longer repeats them and the whole
        // card fits one screen with no inner scroll. Text-only approval (snapshots off) is the same panel.
        !settled && h(LiveFrame, { title: 'Browser — live view, take control, approve with a picture', minHeight: 420, maxHeight: 1400, sessionId }),
        settled && (outcomeLine
          ? (ourTitle && ourTitle !== outcomeLine && h('div', { className: 'ttl' }, ourTitle))
          : h('div', { className: 'ttl' }, ourTitle || 'A request for your help')),
        settled && outcomeLine && h('div', { className: 'outcome', 'data-arya-help-outcome': 'true' }, outcomeLine),
        settled && afterSnap && h('div', { className: 'after', 'data-arya-help-after': 'true' }, h('img', { src: snapSrc(afterSnap), alt: 'After you — the page as you left it' }), h('span', { className: 'det' }, 'After you · ' + fmtTime(afterSnap.takenAt))));
    }
    // ---- 3.2: secure password card (plugin-owned modal in the app) ----
    // The host opens one request at a time on its loopback route. This watcher
    // polls only metadata (id, site, label, reason, card token) and mounts the
    // plugin's own modal iframe over the whole app window. The password is typed
    // inside that card and posted straight to the host vault store; it never
    // passes through React state, the chat, a tool result or this watcher.
    const SECURE = '/plugins/arya/secure';
    let secureTokenPromise = null;
    let secureActive = null;
    let secureAlive = false;
    let securePollBusy = false;
    function secureCapability() {
      if (!secureTokenPromise) {
        secureTokenPromise = fetch(SECURE + '/capability', { headers: { 'x-arya-client': 'aryacode' }, credentials: 'same-origin' }).then((r) => r.json()).then((j) => {
          const tok = j && j.ok ? String(j.token || '') : '';
          if (!tok) secureTokenPromise = null;
          return tok;
        }).catch(() => { secureTokenPromise = null; return ''; });
      }
      return secureTokenPromise;
    }
    function secureModalRemove() {
      const cur = secureActive;
      if (!cur) return;
      secureActive = null;
      try { window.removeEventListener('message', cur.onMsg); } catch { /* gone */ }
      for (const item of cur.restore) {
        try {
          item.node.inert = item.inert;
          if (item.aria === null) item.node.removeAttribute('aria-hidden'); else item.node.setAttribute('aria-hidden', item.aria);
        } catch { /* node gone */ }
      }
      try { document.documentElement.style.overflow = cur.overflow; } catch { /* gone */ }
      try { cur.host.remove(); } catch { /* gone */ }
    }
    function secureModalShow(pending, token) {
      if (!pending || !pending.id) return;
      if (secureActive && secureActive.id === pending.id) return;
      secureModalRemove();
      if (!document.body) return;
      const host = document.createElement('div');
      host.setAttribute('data-arya-secure-modal', 'true');
      host.setAttribute('data-request-id', String(pending.id));
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483002;display:flex;align-items:center;justify-content:center;padding:16px;background:rgba(8,10,14,.58);backdrop-filter:blur(3px);box-sizing:border-box;';
      const wrap = document.createElement('div');
      wrap.style.cssText = 'width:min(640px,94vw);max-height:92vh;display:flex;box-sizing:border-box;';
      const iframe = document.createElement('iframe');
      iframe.setAttribute('title', 'Secure password entry \u2014 Arya never sees what you type');
      iframe.setAttribute('data-arya-secure-card', 'true');
      iframe.setAttribute('referrerpolicy', 'no-referrer');
      iframe.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms');
      const applyHeight = (raw) => {
        const n = Number(raw);
        if (!Number.isFinite(n) || n <= 0) return;
        const px = Math.max(320, Math.min(900, Math.round(n)));
        iframe.style.height = px + 'px';
      };
      iframe.style.cssText = 'width:100%;height:620px;border:0;border-radius:14px;background:transparent;box-shadow:0 24px 70px rgba(0,0,0,.45);display:block;';
      // 3.2.1: the card URL carries no credential; the id, one-time card token and
      // capability token are handed over by postMessage after it announces itself.
      iframe.src = SECURE + '/card';
      wrap.appendChild(iframe); host.appendChild(wrap);
      const restore = [];
      for (const node of Array.from(document.body.children)) {
        if (node === host) continue;
        restore.push({ node, inert: Boolean(node.inert), aria: node.getAttribute('aria-hidden') });
        try { node.inert = true; node.setAttribute('aria-hidden', 'true'); } catch { /* ignore */ }
      }
      const overflow = document.documentElement.style.overflow;
      try { document.documentElement.style.overflow = 'hidden'; } catch { /* ignore */ }
      const onMsg = (e) => {
        if (!e || !e.data || e.source !== iframe.contentWindow) return;
        if (e.data.type === 'arya-secure-hello') {
          try { iframe.contentWindow.postMessage({ type: 'arya-secure-init', id: String(pending.id), cardToken: String(pending.cardToken || ''), token: String(token || '') }, window.location.origin); } catch { /* iframe gone */ }
          return;
        }
        if (e.data.type === 'arya-secure-height') applyHeight(e.data.height);
        if (e.data.type === 'arya-secure-done') securePollOnce();
      };
      window.addEventListener('message', onMsg);
      document.body.appendChild(host);
      secureActive = { id: String(pending.id), cardToken: String(pending.cardToken || ''), host, iframe, restore, overflow, onMsg, token };
      setTimeout(() => { try { iframe.focus(); } catch { /* ignore */ } }, 40);
    }
    function securePollOnce() {
      if (!secureAlive || securePollBusy) return Promise.resolve();
      securePollBusy = true;
      return secureCapability().then((tok) => {
        if (!tok) return null;
        return fetch(SECURE + '/state', { headers: { 'x-aryasecure-token': tok }, credentials: 'same-origin' }).then((r) => r.json()).then((j) => ({ tok, j }));
      }).then((res) => {
        if (!secureAlive || !res) return;
        const j = res.j || {};
        if (j.ok && j.pending) secureModalShow(j.pending, res.tok); else secureModalRemove();
      }).catch(() => {}).then(() => { securePollBusy = false; });
    }
    function startSecurePromptWatcher() {
      if (typeof window === 'undefined' || typeof document === 'undefined') return () => {};
      secureAlive = true;
      const onKey = (e) => {
        if (e.key !== 'Escape' || !secureActive) return;
        const cur = secureActive;
        e.preventDefault(); e.stopPropagation();
        secureCapability().then((tok) => fetch(SECURE + '/resolve', {
          method: 'POST', headers: { 'Content-Type': 'application/json', 'x-aryasecure-token': tok },
          body: JSON.stringify({ id: cur.id, cardToken: cur.cardToken, action: 'cancel' }),
        })).catch(() => {}).then(() => securePollOnce());
      };
      window.addEventListener('keydown', onKey, true);
      const timer = setInterval(() => { securePollOnce(); }, 700);
      securePollOnce();
      return () => {
        secureAlive = false;
        clearInterval(timer);
        window.removeEventListener('keydown', onKey, true);
        secureModalRemove();
      };
    }
    function SecureLoginRow({ phase, block }) {
      const args = helpArgsOf(block);
      const settled = phase === 'result';
      const text = settled ? (block?.message?.content || []).filter((c) => c && c.type === 'text').map((c) => c.text).join(' ').trim() : '';
      let payload = null;
      try { payload = text ? JSON.parse(text) : null; } catch { payload = null; }
      const site = String(args.site || args.url || 'a site').slice(0, 140);
      let line;
      if (!settled) line = 'Waiting for the person to type the password for ' + site + ' in the secure card \u2014 Arya never sees it.';
      else if (payload && (payload.status === 'saved' || payload.status === 'updated')) {
        const label = payload.entry && payload.entry.label ? ' \u2014 ' + payload.entry.label : '';
        line = (payload.status === 'updated' ? 'Password updated in the vault' : 'Login saved to the vault') + label + '.';
      } else if (payload && payload.status === 'cancelled') line = 'Cancelled \u2014 nothing was saved.';
      else if (payload && payload.status === 'timeout') line = 'Timed out \u2014 nothing was saved.';
      else line = (payload && payload.message) ? String(payload.message).slice(0, 320) : 'Nothing was saved.';
      return h('div', { className: 'arya-secure-row', 'data-arya-secure-row': settled ? 'settled' : 'open', role: 'status' },
        h('style', null, '.arya-secure-row{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--dsw-alias-border-l2,#8885);border-radius:12px;padding:9px 11px;margin:6px 0;max-width:680px;font-size:13px;line-height:1.45}.arya-secure-row .pill{flex:none;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;background:var(--dsw-alias-bg-layer-2,#f4f4f6);color:var(--dsw-alias-label-secondary,#666)}'),
        h('span', { className: 'pill' }, settled ? 'Secure card' : 'Secure card \u00b7 waiting'),
        h('span', null, line));
    }
    function reduceSeries(state, event) {

      const data = event.data || {};
      if (event.type === 'tool/call' && desktopTool(data.name)) return { ...state, calls: [...state.calls, { id: data.callId, name: data.name, args: data.arguments, seq: event.seq, status: 'working' }] };
      if (event.type === 'tool/result') return { ...state, calls: state.calls.map((call) => call.id === data.message?.callId ? { ...call, message: data.message, status: resultStatus(data.message) } : call) };
      if (event.type === 'turn/end') return { ...state, ended: true, reason: data.reason?.kind || 'completed' };
      return state;
    }
    const seriesDefinition = {
      kind: 'arya-series', target: 'chat',
      match: (event) => ['turn/start', 'turn/end', 'tool/call', 'tool/result'].includes(event.type) && Number.isInteger(event.data?.turn) ? { id: String(event.data.turn), role: 'start' } : null,
      start: (_context, match) => reduceSeries({ calls: [], seq: match.event.seq, ended: false }, match.event),
      update: (context, match) => reduceSeries(context.state, match.event),
      buildViewNode: (context) => !context.state?.ended || !context.state.calls.length ? null : { key: context.key, kind: 'arya-series', id: context.id, target: 'chat', anchorSeq: context.state.calls[0].seq, location: context.start?.location ?? { kind: 'unresolved' }, visibility: 'visible', data: context.state },
    };
    function SeriesRow({ node, t, renderFactorySlot, loadImage }) {
      const state = node.data, status = state.reason === 'aborted' || state.calls.some((c) => c.status === 'stopped') ? 'stoppedAction' : state.reason === 'error' || state.calls.some((c) => c.status !== 'completed') ? 'failedAction' : 'completed';
      return h('details', { className: 'arya-activity', 'data-arya-series': true }, h('style', null, activityCss), h('summary', null, mouseIcon(), h('span', { className: 'arya-activity-label' }, seriesText(state.calls, t)), h('span', { className: 'arya-activity-state' }, t(status) + ' · ' + state.calls.length + ' ' + t('seriesCount'))), h('ol', null, ...state.calls.map((call) => h('li', { key: call.id }, actionText(call, t), activityBody(call, renderFactorySlot, loadImage, t)))));
    }
    function registerActivity(ctx) {
      // Keys are wire Tool names, one per lane. A bare key collides with a first-party toolview at priority 0
      // (issue #1: the '' prefix produced key "read", which the shipped read-toolview owns). A cross-product of the
      // two action tables collides too, on the names they share (snapshot, screenshot, click, type, press, scroll),
      // because each would register the same key twice. The injection is a generator, so any collision aborts every
      // later key — which is why the web-lane rows silently fell back to the generic card.
      const keys = [...Object.keys(actionKeys).map((name) => 'mcp__arya_desktop__' + name), ...Object.keys(browserActionKeys).map((name) => 'mcp__arya_browser__agent_browser_' + name)];
      ctx.slots.inject('tool.call.toolview', function* () { for (const key of keys) yield ctx.slots.register({ name: 'tool.call.toolview', key, locale: NS }, MouseToolRow); });
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__arya_browser__agent_browser_request_user_help', locale: NS }, HelpToolRow));
      // 3.1 rework: our own approval prompt (agent_browser_request_approval) uses the same first-class chat card.
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__arya_browser__agent_browser_request_approval', locale: NS }, HelpToolRow));
      // 3.2: the secure password card row (metadata-only outcome; the password is typed in the plugin modal).
      ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({ name: 'tool.call.toolview', key: 'mcp__arya_browser__vault_request_login', locale: NS }, SecureLoginRow));
      // 3.1: the picture inside the harness's own approval card (tool-permission approval).
      ctx.slots.inject('conversation.approval.detail', () => ctx.slots.register({ name: 'conversation.approval.detail', priority: -1 }, ApprovalPicture));
      // 3.1: confirm-actions question card ("Approve this change", 2 options) -> the
      // harness approval card, with the call id so the same picture renders inside it.
      ctx.slots.inject('conversation.composer', () => ctx.slots.register({ name: 'conversation.composer', priority: -2, select: ({ pendingInteraction }) => selectConfirmActions(pendingInteraction) }, ConfirmActionsCard));
      ctx.inject(['uiConversation'], (owner) => {
        owner.uiConversation.events.register(seriesDefinition);
        ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({ name: 'conversation.chat.node', key: 'arya-series', locale: NS }, SeriesRow));
      });
    }
    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, dictionaries));
      ctx.effect(() => startSecurePromptWatcher());
      registerActivity(ctx);
      const t = ctx.locale.bind ? ctx.locale.bind(NS) : (key) => key;
      tr = t;
      let mounted = false;
      let modernRemote;
      // The native dialogs (ui-directory-picker-native; owner always allowed).
      // Captured separately from the mount triggers on purpose: the picker must not
      // gate the mount, or hosts without that compartment lose the settings page
      // entirely — without a picker the path fields simply stay typed by hand.
      // Both paths must be declared, exactly as ui-workspace's own required list
      // does ('remote' AND 'remote.directoryPicker'): 'remote' is the service that
      // resolves and fires the callback, the qualified subpath whitelists the read —
      // reading .directoryPicker with only 'remote' declared throws "cannot get
      // property remote.directoryPicker without inject", and one crashed render
      // abdicates the entry for good.
      let picker;
      ctx.inject(['remote', 'remote.directoryPicker'], (owner) => { picker = owner.remote.directoryPicker; return () => { picker = undefined; }; });
      ctx.inject(['remote', 'remote.settings'], (owner) => { modernRemote = owner.remote.settings; return () => { modernRemote = undefined; }; });
      const mount = (scope, owner, namespace) => {
        if (mounted) return; mounted = true;
        const connection = typeof scope.mutate === 'function' ? undefined : owner.connection;
        // The four-host write ladder, op-shaped now: the settings kit stages
        // set/unset ops and fences them with a revision, so the ladder takes ops.
        // Oldest hosts only have per-field set — an unset becomes the default.
        const writeOps = async (ops, expectedRevision) => {
          const current = scope.getSnapshot();
          if (current.status !== undefined && current.status !== 'ready') throw Error(t('notLoaded'));
          const revision = expectedRevision === undefined ? current.revision : expectedRevision;
          if (modernRemote && owner.configForms) {
            const response = await modernRemote.mutate(namespace, ops, revision);
            if (response.ok) owner.configForms.describe().acceptView(response.value);
            else await owner.configForms.describe().load();
            if (!response.ok) throw Error(response.error?.message || response.error?.code || t('persistFailed'));
          } else if (typeof scope.mutate === 'function') {
            const accepted = await scope.mutate(ops, scope.getSnapshot().revision);
            if (!accepted) throw Error(t('persistFailed'));
          } else if (connection?.api?.settings?.mutate) {
            const snapshot = scope.getSnapshot();
            const response = await connection.api.settings.mutate({ ns: namespace, ops, ...(snapshot.revision === undefined ? {} : { expectedRevision: snapshot.revision }) });
            if (!response.result?.ok) throw Error(response.result?.message || response.result?.error || t('persistFailed'));
            await scope.load();
          } else {
            for (const op of ops) await scope.set(op.path[0], op.op === 'set' ? op.value : defaults[op.path[0]]);
          }
          const value = scope.getSnapshot().value ?? {};
          for (const op of ops) {
            if (op.op === 'set' && !equal(value[op.path[0]], op.value)) throw Error(t('persistFailed'));
            if (op.op === 'unset' && value[op.path[0]] !== undefined && !equal(value[op.path[0]], defaults[op.path[0]])) throw Error(t('persistFailed'));
          }
        };
        const savePatch = async (patch) => writeOps(Object.entries(patch).map(([field, value]) => ({ op: 'set', path: [field], value })));
        // The host model for this namespace: staged drafts, per-field validation,
        // Overridden tags and revision-fenced writes come from it; writeOps stays
        // its write scope. Without the catalog there is no model and Card renders
        // the plain form over savePatch instead.
        const model = P ? new P.SettingsFormModel({
          getSnapshot: () => scope.getSnapshot(),
          subscribe: (listener) => (typeof scope.subscribe === 'function' ? scope.subscribe(listener) : () => {}),
          mutate: async (ops, expectedRevision) => { try { await writeOps(ops, expectedRevision); return true; } catch { return false; } },
        }, specs) : null;
        if (model) {
          // The kit exposes edit/resetField/discard ONLY through actions()
          // (form-model.ts:274); save IS an instance method (:300) so it stays
          // untouched and runAction can await it. Our controls call these on the
          // model object, so bind the three as own members. Unbound they threw
          // `model.edit is not a function` on every switch/menu/value edit, and
          // the SettingsForm unmount cleanup (onDiscard → model.discard) threw
          // through the host slot that renders the modal.
          const actions = model.actions();
          for (const key of ['edit', 'resetField', 'discard']) model[key] = actions[key];
        }
        const store = model ? model.bind(() => model.shell()) : null;
        const face = (asTag, idPrefix) => () => ({ scope, savePatch, model, store, picker, as: asTag, idPrefix, ...(model ? { hooks: { card: store } } : {}) });
        ctx.slots.inject('settings.section', () => ctx.slots.register({ name: 'settings.section', id: 'computer-use', order: 16, label: () => t('nav'), locale: NS, inject: face('section', 'arya-page') }, Card));
        ctx.slots.inject('plugins.item', () => ctx.slots.register({ name: 'plugins.item', id: 'arya-computer-use', order: 30, label: () => t('nav'), locale: NS, inject: face('section', 'arya-plugin') }, Card));
        ctx.slots.inject('settings.plugin.item', () => ctx.slots.register({ name: 'settings.plugin.item', id: 'arya-computer-use', order: 30, locale: NS, inject: face('li', 'arya') }, Card));
      };
      ctx.inject(['configForms'], (owner) => mount(owner.configForms.get('arya-computer-use'), owner, 'arya-computer-use'));
      ctx.inject(['settingsScope', 'connection'], (owner) => mount(owner.settingsScope.bind({ namespace: 'arya-computer-use' }), owner, 'arya-computer-use'));
    }
    // Card and VaultSection are exported for the UI harness (tools: scripts/ui-harness) that mounts
    // this real page outside the app for screenshots and interaction tests; the host loader only calls apply.
    return { apply, inject: ['slots', 'locale'], Card, VaultSection };
  },
});
