# Changelog

本仓所有值得记录的改动。格式基于 [Keep a Changelog](https://keepachangelog.com/)，版本遵循
[Semantic Versioning](https://semver.org/)。

版本段标题是**整仓发版号**（与 git tag 一致），不是任何 npm 包的版本；
每个版本段在 `### Packages` 里列出本次实际发布的包版本。CI 只发布版本号尚未出现在
registry 上的包，因此「没改的包不出现在本段」等价于「它没有新版本」。

## [1.5.14] - 2026-12-26

FtShare Key 全量准入落地：全新安装与存量安装使用同一门禁，未配置 Key 时共享取数在本机直接拦截并返回固定的申请引导，不再提供匿名试用窗口、轮次租约或旧安装豁免。同时修复新版 DSH 下 FTShare 工具掩码失效。`@dsh-ft/dsh-fft-settings` 与 `@dsh-ft/dsh-fft-ftshare` 各自升补丁版本。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.8
- `@dsh-ft/dsh-fft-ftshare` 0.4.13

### Changed

- 所有安装未配置 FtShare Key 时不再放行取数

### Fixed

- 修复新版 DSH 下 FTShare 工具掩码失效

## [1.5.13] - 2026-12-24

设置页的金融卡片可以在打开金融对话后关闭设置面板；旧版设置分区外壳不传关闭回调时仍保持原有行为。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.7

### Changed

- 在设置页选择金融示例后自动关闭设置面板

## [1.5.12] - 2026-12-23

取数被 FtShare Key 门禁拦截时，模型工具结果与缺失 Key 引导直接给出官方获取链接和设置粘贴路径，让用户先拿 Key、再进设置完成配置；点击示例被拦仍直接打开设置，不增加模型回合。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.6
- `@dsh-ft/dsh-fft-ftshare` 0.4.12

### Changed

- 聊天取数被 Key 门禁拦截时直接给出官方获取链接与设置粘贴路径

## [1.5.11] - 2026-12-22

新增本地 FtShare Key 访问策略、安装身份与版本化迁移底座：新安装未配置 Key 时，从首次成功共享取数起提供隐藏的 15 分钟访问窗口；老安装保留原有使用；到期后的共享取数在本地返回固定配置引导。设置页与引导区分缺 Key、本地读取失败和可用状态，付费权限确认按 Key 指纹持久化。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.5
- `@dsh-ft/dsh-fft-ftshare` 0.4.11

### Added

- 老用户的免费示例升级后仍可直接运行
- 付费权限确认按 Key 保留，仅明确拒绝或换 Key 后失效

### Changed

- 未配置 FtShare Key 时点击免费示例会引导到设置页
- 需要 FtShare Key 的取数会直接提示到设置页配置
- 金融设置、引导与说明统一使用 FtShare 和 FtShare Key 文案

## [1.5.10] - 2026-12-21

首次验证 Key 成功后，凭据卡片原地播放分项验证并进入下一步引导；同时修正设置卡片标题间距、验证切换重影与输入框焦点高亮裁切。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.4

### Added

- 首次验证 Key 成功后展示下一步引导。

### Fixed

- 验证清单与成功引导切换时不再重影。
- Key 输入框聚焦高亮完整显示。
- 设置卡片的普通标题与内容保持统一间距。

## [1.5.9] - 2026-12-20

运行诊断兼容 K 线新包名 `superkline`，同时保留对旧包名的识别。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.3

### Fixed

- K 线运行版本解析优先识别 `superkline`，旧版金融聚合包仍按 `@ftshare-lab/dsh-kline` 回退。

## [1.5.8] - 2026-12-15

诊断包补充 K 线运行环境信息，Key 测试完成后自动展开分项结果。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.2
- `@dsh-ft/dsh-fft-ftshare` 0.4.10

### Added

- 诊断包补充 K 线运行环境与日志。

### Fixed

- Key 测试完成后自动展开分项结果。
- 宿主版本下限真正生效，兼容 DSH 0.3 的 React 19。

## [1.5.7] - 2026-12-14

FTShare 网关迁到新域名：设置页的 Key 探测与 `ftshare` 的 MCP 端点都改指 `ftai.chat/ftshare-gateway`，旧域 `market.ft.tech/gateway` 不再被请求。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.9
- `@dsh-ft/dsh-fft-settings` 0.8.1

### Added

- 发布门禁：两包的源码与构建产物不再引用旧网关，`catalog.meta.json` 的端点必须与常量一致。
- 发版自检 `scripts/check-gateway.mjs`：核对 `/mcp`、`/api/v1`、`/api/v2`、`/doc` 四条对外面可达。

### Changed

- 设置页 Key 探测改打 `https://ftai.chat/ftshare-gateway/api/v1|v2/...`。
- FTShare 底座的 MCP 端点改为 `https://ftai.chat/ftshare-gateway/mcp`。
- 网关归因参数只在「主机是 `ftai.chat` 且路径在 `/ftshare-gateway` 下」时添加，站内链接不再被加 UTM。

## [1.5.6] - 2026-12-13

凭据与运行日志设置页重做：凭据状态按 Key 有效性与付费权限分开显示，操作入口重新分层，测试结果默认收起、失败时自动展开；运行环境就绪后，未配置的凭据会高亮提醒。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.8.0

### Added

- 访问凭据区分「未配置 / 已验证 / 验证失败 / 已配置，未验证」四种状态。
- 凭据卡片增加「更多操作」，集中放置重新读取状态与清除密钥。

### Changed

- 保存动作改为「保存并测试」；测试结果默认收起，失败时自动展开。
- 清除已保存密钥需要二次确认。
- 运行日志卡片精简概览，高级诊断信息收进展开区。
- 设置页删除验证、日志与读取状态的说明文字，去掉免费 Key 浮层，Key 入口改为胶囊样式。
- 运行环境就绪后，访问凭据自动高亮提醒。

### Fixed

- Key 有效性不再与分钟行情权限混为一谈。

## [1.5.5] - 2026-12-09

`settings` 与 `ftshare` 的用户可见链接改到新官网首页：申请 API Key 的入口和 403/429 的升级提示都不再指向 `/ftshare`。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.8
- `@dsh-ft/dsh-fft-settings` 0.7.4

### Fixed

- 申请 Key 与升级提示的 FtShare 链接改到新官网首页。

## [1.5.4] - 2026-12-08

`ftshare` 两处修正：判定逻辑不再把标量数组与空容器当成缺失、把数字与嵌套字段丢掉；结果被截断时提示改为指向官方 Python SDK。
`0.4.5` 与 `0.4.6` 分别随 v1.5.2、v1.5.3 定版后未推送到远端、也未发布到 npm，内容一并包含在本版（npm 上从 0.4.4 直接到 0.4.7）。
`settings` 与 `plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.7

### Changed

- 结果被截断时，提示改为指向官方 Python SDK `ftshare`，不再只给数据量说明。

### Fixed

- 标量数组与空容器的判定修正：数字与嵌套字段不再被当作缺失丢掉。

## [1.5.3] - 2026-12-07

`ftshare` 的随包接口目录与接口表追上上游本轮更新：目录从 256 条同步到 281 条，19 个同名接口的入参变化
（证券代码字段统一、必填放松）一并跟上；其中一处真实漂移落在我们自己的接口表上。仓库同时补上持续集成：
每次提交自动构建并跑测试（离线）。目录漂移检查仍是本地按需执行，不放进 CI。`settings` 与 `plot` 本次没有改动。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.6

### Added

- GitHub Actions `ci`：任意分支与 PR 上构建并跑全部测试；离线，不依赖网关、不需要密钥。
- 目录守护测试新增入参一致性断言：接口表声明了目录不认识的参数名、或上游必填没标必填，都直接失败。

### Changed

- 随包目录 256 → 281 条：新增连板天梯、市场情绪、竞价汇总、港股公告、研报 v3、分钟资金流与板块知识库。
- 12 个接口的证券代码入参由 `ts_code` / `sec_code` / `con_code` 等统一为 `stock_code` / `board_code` /
  `index_code` / `futures_code`；8 处必填放松同步进目录，本地预校验不再误拒上游接受的调用。
- `ftshare_announcements_by_date` 的筛选参数由 `sec_code` 改为 `stock_code`，与上游一致。

### Note

- 不升格：上游新增接口只经 `ftshare_call` 可达，不新增 typed tool。
- 未做：研报 v2 → v3 的接口表迁移（上游仍保留 v2 工具）；`download_url` 相对路径与 `null` 的渲染表达。
- 全仓测试与构建在改动后全绿；目录重生只需匿名 `tools/list`。

## [1.5.2] - 2026-12-07

`ftshare` 只发一个补丁：把「8 条上限 + 4000 字符上限」两条互相打架的闸门换成一条 12 KB 文本预算。
超长时先报数据量（多少行、多大），再报已给到哪，并建议用脚本一次取全；不再估算还要几次调用。
`settings` 与 `plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.5

### Changed

- 工具结果不再按条数截断：总量落在预算内的结果原样给全，不再出现「共 N 条，此处只显示前 8 条」。
- 工具结果与 kline 投影共用一个 12 KB（UTF-8 字节）预算；按整行截断，标题与数据来源行永不截断。
- 截断说明改为先讲事实再给建议：`（本次 500 行 / 36.6 KB，已显示前 160 行。序列分析建议用脚本一次取全）`。
- 单行自身超过预算时退化为行内截断并标注，长公告正文不再变成空正文。

### Note

- 不新增依赖、不改契约与工具名；只是模型可见文本的长度与措辞变化。
- 预算按真实 K 线行（约 220 字节/行）≈ 55 行、两融行（约 75 字节/行）≈ 160 行。

## [1.5.1] - 2026-11-23

`settings` 与 `ftshare` 发往 FTShare 网关的请求统一带上渠道归因四件套（`utm_campaign_id=dsh-channel`、
来源 `dsh-fft`、媒介 `AI`、计划 `dsh`）：`ftshare` 的 MCP 出站与 `settings` 的两条 Key 探针都会带。
只对自有网关域名生效，自定义端点与调用方自带的同名参数都不改写。`plot` 本次没有改动。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.7.3
- `@dsh-ft/dsh-fft-ftshare` 0.4.4

### Added

- 网关请求带渠道归因：MCP 会话（`initialize` / 工具调用）与设置页 Key 探针的 URL 带
  `utm_campaign_id` / `utm_source` / `utm_medium` / `utm_campaign`，用于在网关访问日志里按渠道统计；
  归因只加在 `market.ft.tech`，自定义网关与用户已带的同名参数保持原样。
- 两个包各补一组归因测试：默认端点带齐四件套、与落地页口径一致、幂等、自定义端点不加、探针业务参数不丢。

## [1.5.0] - 2026-11-17

`plot` 发布 0.2.0：新增热力图、矩形树图、瀑布图、事件时间轴与产业链示意图；出图默认在对话内直出，只有用户明确要求在 K 线图上画图时才交给 K 线工具。`settings` 与 `ftshare` 本次没有改动。

### Packages

- `@dsh-ft/dsh-fft-plot` 0.2.0

### Added

- 绘图 skill 新增热力图、矩形树图、瀑布图、事件时间轴与产业链示意图；`table` 增加 sparkline 列。
- 图表支持写到 `.dsh/plots` 并按内容哈希命名；新增 `--tokens` 输出色板与图型目录，主题增加 A 股红涨绿跌。
- 新增 9 个可渲染样例与 9 个错误样例，覆盖新图型、非法数值与放不下的示意图。

### Changed

- 要图时默认在对话里直接出内联图，不再先问用户；只有明确要求画在 K 线图上时才使用 K 线的绘图工具。
- 图例、说明与页脚按实际折行高度布局，长说明不再溢出画布；日期与数值轴格式按数据自动适配。
- 校验改用 `check_svg.py`，不再用 qlmanage 等方式转 PNG 验证。

### Fixed

- 手写的独立 SVG 缺少 `width` / `height` 时，作为 `<img>` 嵌入会塌成 0 高；现在要求根属性齐全并显式校验。
- 缺列、NaN/Infinity、越界坐标与放不下的示意图改为明确报错，不再静默画错。

## [1.4.2] - 2026-11-16

`settings` 与 `ftshare` 的申请 Key / 升级套餐入口统一改为 FTShare 落地页，并补上完整的 UTM 归因
参数（来源 / 媒介 / 计划）。`plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.7.2
- `@dsh-ft/dsh-fft-ftshare` 0.4.3

### Changed

- 两处入口（设置页「获取 API Key」卡与左下角免费 Key 提示、403 拒绝时的升级入口）不再指向需要
  登录的 `/me/profile?tab=…`，改为申请与升级同页的 `https://ftai.chat/ftshare`。
- 入口链接带完整归因三件套 `utm_source=dsh-fft&utm_medium=AI&utm_campaign=dsh`：此前只带来源，
  站点后台的来源、媒介、计划三个维度里只能看到第一个。
- 契约注释写明三件套口径；测试锁定域名、路径与三个参数，后续改动丢掉参数会直接失败。

### Note

- 不新增依赖，`engines.dsh` 下限不变；已发布版本的安装行为与 API 不变，仅入口 URL 与归因参数变化。

## [1.4.1] - 2026-11-14

`plot` 发布 0.1.1：补上显示元数据（中文「FT 绘图」/英文「FT Plot」）与 npm 仓库链接，插件管理与
组合包工作台卡据此显示可读名称。仓库自本版起转为公开，发布产物带 npm provenance。

### Packages

- `@dsh-ft/dsh-fft-plot` 0.1.1

### Added

- `plot` 的 locale 元数据：`locale/zh.json` / `locale/en.json`，并加入 `exports` 与 `files`，
  宿主可在不执行插件代码的情况下读取标题与一句话说明。
- npm 元数据补齐 `author` / `homepage` / `repository` / `bugs`，npm 页面与 DSH 插件页可以指回本仓。

### Note

- 纯元数据改动：不新增依赖、不改运行代码，旧版本安装行为不变。

## [1.4.0] - 2026-11-13

`settings` 的浏览器半开始向 K 线发布可选宿主契约 `klineHost`：bundle 自己提供图表入口和首启体验，
图表据此不再画浮动 K、不再弹首启/界面升级提示。`ftshare` 与 `plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.7.1

### Added

- `settings` 客户端发布 `klineHost` 服务（`{ entry: 'tab', onboarding: 'off' }`），落地 K 线 0.6.11
  新增的可选宿主契约：只在 bundle 环境生效；单独安装 K 线时没有提供方，行为与上游默认一致。

### Note

- 纯客户端服务：不新增依赖、不改 `engines.dsh` 下限；旧版 K 线不读该服务，行为不变。

## [1.3.0] - 2026-11-13

`settings` 的设置页分区现在有自己的图标（FT 徽标），不再落到宿主的通用齿轮；分区名改为跟随
界面语言。`ftshare` 与 `plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.7.0

### Added

- `settings` 设置页「金融终端」分区显示 FT 徽标图标：注册进宿主 0.2.2 新增的
  `settings.section.icon` 槽位，与其余导航图标同笔画（1.3）、同色（继承行文字色），
  实心尺寸 13.3×13.3 与宿主图标的 12.4–14.5 区间一致。图标是矢量路径（含显式圆角弧），
  在任何 DPR 下都精确落像素。

### Changed

- `settings` 设置页分区名按界面语言解析：中文「金融终端」、其它「FT Terminal」。之前是固定
  中文，英文界面下也不变。

### Note

- 兼容 DSH 0.2.1：旧宿主不声明该槽位，`inject` 的回调不执行，分区保留宿主原齿轮，不报错。
  因此 `engines.dsh` 下限不变，无需抬版本。

## [1.2.1] - 2026-11-13

`ftshare` 刷新随包接口目录：上游新增 6 条接口，无删除、无改名。`settings` 与 `plot` 本次没有改动，
不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-ftshare` 0.4.2

### Changed

- `ftshare` 随包目录 250 → 256 条：新增全市场公告列表与文件下载、定期报告列表与文件下载、
  股指期货与指数深度、上金所现货品种主档。目录是 `ftshare_call` 的准入依据，这六条在刷新前
  只能被 `ftshare_status` 报告为「与随包不一致」，无法直调。

## [1.2.0] - 2026-11-12

`settings` 增加首次启动的一次性提示，并把两个外链页面标上来源参数；`settings` 的
`ft:services` 提示词不再点名已下线的能力。`plot` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.6.0
- `@dsh-ft/dsh-fft-ftshare` 0.4.1

### Added

- `settings` 在首次启动时于左下角提示获取免费的 FTShare API Key：不盖遮罩、不抢焦点，
  12 秒后自动淡出（鼠标悬停时暂停），设备级只出现一次；只在确认未配置 Key 且主会话为空时
  出现，配置好 Key 后立即收起。

### Changed

- `settings` 的「获取 API Key」与 `ftshare` 的升级订阅入口都带上 `utm_source=dsh-fft`，
  站点点位据此区分来自插件的访问。申请页地址收敛为契约常量，卡片与提示共用一份。

### Fixed

- `settings` 的 `ft:services` 提示词不再点名 `cockpit_*` 工具与 `factor-intake-standard`
  技能：两者已从组合包下线，点名它们会让模型去找装不上的工具。改为点名真正挂载的
  dsh-kline 与 `ftshare_*`。测试同时改为断言「不得包含」这两个名字，避免再次回流。

## [1.1.0] - 2026-11-12

新增第三个包 `@dsh-ft/dsh-fft-plot`：把 FTShare 接口返回的数据画成图，直接内联显示在
对话里。`settings` 与 `ftshare` 本次没有改动，不出现在本节。

### Packages

- `@dsh-ft/dsh-fft-plot` 0.1.0

### Added

- `dsh-fft-plot` 随包分发一个同名 skill：模型取到 FTShare 数据后，按 `SKILL.md` 选择图型、
  写一份 JSON spec，脚本把它渲染成自包含 SVG，再由模型用 Markdown 图片语法内联进回复。
  首个版本覆盖 `line`（时序趋势）、`barh`（横截面排名）、`table`（名录与原始字段）。
- 渲染只用 Python 标准库，手写 SVG：单图 3–20KB，字符是真 `<text>`（可选中、可搜索）。
  相比 matplotlib（约 200MB 依赖、单图 58KB、文字转路径）省掉了一整套工具链。
- 配色三套（`paper`/`poster`/`slate`），全部不透明浅色底——SVG 作为 `<img>` 内联时读不到
  宿主的深色模式属性，自带底色才不会黑底黑字。
- `charts.py` 的 `@chart('名字')` 是唯一扩展点：新增图型只加一个函数并在 `SKILL.md`
  补一行字段说明，不改布局代码。

## [0.1.0] - 2026-11-05

首个版本：`@dsh-ft/dsh-fft-settings` 与 `@dsh-ft/dsh-fft-ftshare` 从
`dsh-fft-bundle` 拆出为独立仓库，各自独立发版。

### Packages

- `@dsh-ft/dsh-fft-settings` 0.5.1
- `@dsh-ft/dsh-fft-ftshare` 0.4.0

### Changed

- `ftshare` 不再依赖 `settings`：源码里原有的 `import type {}` 换成对 `ctx.ftshareSettings`
  的最小结构声明，两个包在发布层零依赖边，发布顺序不再互相约束。
- 两个包通过 GitHub Actions 以 npm trusted publishing（OIDC）发布，替代原先在
  `dsh-fft-bundle` 里手工 `pnpm pack:npm` + `upload.mjs --tag next/--promote` 的流程。

### Removed

- `settings` 的品牌 token 守护不再扫描兄弟包源码（那些消费者已不在本仓），只校验本包自身。

[1.2.0]: https://github.com/gigaflw/dsh-fft-base/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/gigaflw/dsh-fft-base/compare/v0.1.0...v1.1.0
[0.1.0]: https://github.com/gigaflw/dsh-fft-base/releases/tag/v0.1.0
[1.5.4]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.3...v1.5.4
[1.5.0]: https://github.com/gigaflw/dsh-fft-base/compare/v1.4.2...v1.5.0
[1.5.5]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.4...v1.5.5
[1.5.8]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.7...v1.5.8
[1.5.9]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.8...v1.5.9
[1.5.10]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.9...v1.5.10
[1.5.11]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.10...v1.5.11
[1.5.12]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.11...v1.5.12
[1.5.13]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.12...v1.5.13
[1.5.14]: https://github.com/gigaflw/dsh-fft-base/compare/v1.5.13...v1.5.14
