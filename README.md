# GPU Bring-up Daily Status Tracker

![GPU Issue Debug Expert](https://img.shields.io/badge/GPU%20Issue%20Debug%20Expert-blue)
![Version](https://img.shields.io/badge/version-v6.5.0-blue)

一个用于追踪GPU芯片Bring-up进度的Web应用，支持多项目切换、用户权限管理和实时协作。

## 功能特性

### 用户权限系统
- **管理员 (Admin)**: 
  - 管理项目（创建、编辑、删除）
  - 管理所有数据（Domain、Bug、进度、BU准出）
  - 用户管理（添加、编辑、删除普通用户）
  - 无法删除管理员账号
  
- **普通用户 (User)**:
  - 管理Bug、每日进度、BU准出数据
  - Domain表格只读（状态无法修改）
  - 用户管理中只能查看

### 核心功能
- **多项目切换**: 支持创建和切换多个项目
- **域概览 (Domain Overview)**: 管理所有技术领域，支持状态更新（仅管理员可编辑）
- **BU Bug tracking**: 完整的Bug生命周期管理，支持严重性分级、CSV批量导入、JIRA集成导入
- **JIRA集成 (JIRA Integration)**: 从 JIRA Server/Cloud/Data Center 自动拉取 Bug，支持项目选择、字段映射、智能合并
- **每日进度跟踪 (Daily Progress Tracking)**: 按日期和Domain记录每日工作进展
- **BU准出标准 (BU Exit Criteria)**: 定义和管理每个Domain的准出标准
- **每日状态时刻快照与总结**: 按「日期+时刻」生成/回看每日进度总结快照，由页面「📊 一键总结Daily状态」按钮**人工触发**（不再自动生成），支持一键复制全天汇总 Markdown（LLM 逐域归纳 + 准出分域表格 + Bug 清单）
- **测试用例进度列 (Domain Overview)**: 从 JIRA 顶层 Test Plan 树实时聚合各 Domain 测试用例（通过/失败/执行中/未执行/豁免），进度条 + done/total 数字展示
- **Domain 状态自动一致 (准出标准驱动)**: 全部 Pass 自动 Completed 并记录 BU 准出时间，解除后自动回退，不覆盖手动状态
- **JIRA Bug Dashboard**: 独立可视化页面（`/jira-dashboard.html`），提供JIRA Bug统计与分析
- **Bug Triage 建议 + 一键执行**: JIRA Bug Dashboard 里的「🤖 Triage 待确认」面板 —— 新 Bug（Opened）先查描述是否含环境信息/复现步骤（不完整退回 reporter）；完整则 LLM 按描述判 component/assignee 并建议转 Triaged；无 component 的未关闭单用「描述 + 评论 + log 附件」让 LLM 判读 component；另有静默超期/修复超期/待验证/建议关闭等规则。管理员看过后点「执行」按建议动作直接写 JIRA（assignee / component / comment / 流转），写操作落审计日志。详见「Bug Triage」章节
- **软件 Bug SLA 提醒模式（暂不执行 SLA，只做提醒）**: 在 JIRA Bug Dashboard 上按「② 持续响应（心跳）/ ③ 预期修复」判定每条 Bug，输出「黄牌 / 红牌 / 修复超期 / 挂起」清单（每页 5 条、一键复制）。**不判违约、不升档、不改 JIRA**（`SLA_ENFORCE=false`）。另有**每日提醒邮件**：按 JIRA Assignee 分好一人一封 + 给 Triage Owner 的总览，正文是**各优先级「持续响应 / 预期修复」阈值表 + 两张清单**（「静默超期」与「预期修复超期」，各 9 列，含 Domain/Reporter/Assignee），每周一次手工导出 `.eml`（Outlook 双击即可打开，To 已按 JIRA 邮箱预填）或复制富文本正文后自行发送；标签协议 `sla-paused` / `sla-escalated` 见「软件 Bug SLA」章节

### 技术特性
- [API 文档](API.md)
- **模块化后端架构**: 后端拆分为 lib/（共享库）、middleware/（中间件）、routes/（路由），职责清晰
- **模块化前端架构**: JS/CSS按功能模块拆分为独立文件，便于维护和协作
- **XSS防护**: 全面使用 DOM API 构建元素，所有用户输入通过 textContent 安全渲染
- **JQL注入防护**: 所有 JIRA key 参数经正则校验，JQL 字符串字面量经转义
- **速率限制**: express-rate-limit 中间件，通用 120次/分钟/IP，诊断接口 10次/分钟/IP
- **全局变量封装**: 前端状态统一封装到 App 命名空间，减少全局污染
- **并发安全**: 文件锁机制、自动备份（含旧备份清理）、数据校验，支持10-20人并发
- **LLM 稳健性**: 自动重试(3次) + 4 策略 JSON 容错解析（含括号栈补全恢复截断）+ max_tokens 8000，LLM 失败自动降级规则版且内容不为空
- **统一登录**: 本地账号校验失败时自动回退硬件平台账号库（CHANGE_ME→管理员、owner→域负责人），多系统共享账号体系
- **混合数据架构**: 优先从服务器加载数据，API失败时自动使用本地缓存
- **JWT认证**: 基于Token的用户认证，httpOnly Cookie安全传输
- **密码安全**: bcrypt 哈希存储（10 rounds），支持旧密码自动升级
- **接口认证保护**: 所有数据接口强制认证，防止未授权访问
- **数据持久化**: 服务器 JSON文件 + 浏览器localStorage
- **响应式设计**: 适配桌面、平板和移动设备
- **nginx反向代理**: 生产环境部署配置
- **JIRA REST API 集成**: 支持 PAT (Bearer)、Cloud (Email + API Token)、Server (Username + Password) 三种认证方式

## 快速开始

### 前置要求
- Node.js (v14.0.0 或更高版本)
- npm
- Nginx

### 安装步骤

```bash
# 克隆仓库
git clone https://github.com/kobeqin2026/BUtracker-jiradiag-platform.git
cd BUtracker-jiradiag-platform

# 安装依赖
npm install

# 配置环境变量
cp .env.example .env

# 配置JIRA集成（可选）
# 在 ecosystem.config.js 或系统环境变量中设置:
#   JIRA_BASE_URL=https://jira.your-company.com
#   JIRA_PAT=your-personal-access-token

# 启动服务器
npm start

# 访问应用
http://localhost:8080
```

### 默认账号
- **管理员**: CHANGE_ME / CHANGE_ME
- **普通用户**: user / CHANGE_ME（首次启动经 DEFAULT_USER_PASSWORD 环境变量设置）

> ⚠️ **安全提示**: v5.5.2 起所有密码均使用 bcrypt 哈希存储，硬编码凭据已移至环境变量。请在 `.env` 中设置 `DASHSCOPE_API_KEY`、`DEFAULT_ADMIN_PASSWORD`、`DEFAULT_USER_PASSWORD`。

## 项目结构

```
BUtracker-jiradiag-platform/
├── public/
│   ├── index.html              # 前端HTML骨架（569行，无内联JS/CSS）
│   ├── jira-dashboard.html     # JIRA Bug Dashboard 独立可视化分析页面 (231行)
│   ├── js/                     # JavaScript模块
│   │   ├── globals.js          # 全局变量封装到App命名空间 (190行)
│   │   ├── utils.js            # 工具函数 + XSS安全DOM辅助 (113行)
│   │   ├── data.js             # 数据加载/保存/API交互 (210行)
│   │   ├── auth.js             # 认证与权限管理 (375行)
│   │   ├── projects.js         # 项目切换与管理 (209行)
│   │   ├── domains.js          # Domain模块渲染与交互 (158行)
│   │   ├── bugs.js             # Bug跟踪模块 (217行)
│   │   ├── daily-progress.js   # 每日进度模块 (184行)
│   │   ├── bu-exit-criteria.js # BU准出标准模块 (299行)
│   │   ├── import.js           # CSV批量导入 + JIRA导入模块 (600行)
│   │   ├── jira-dashboard.js   # JIRA Bug Dashboard 前端逻辑 (870行)
│   │   └── app.js              # 主入口/初始化 (161行)
│   └── css/                    # CSS模块
│       ├── base.css            # 基础布局与排版
│       ├── header.css          # 头部导航样式
│       ├── components.css      # 通用组件（按钮/模态框等）
│       ├── tables.css          # 共享表格样式
│       ├── domains.css         # Domain状态颜色
│       ├── bugs.css            # Bug严重性颜色
│       ├── daily-progress.css  # 每日进度样式
│       ├── bu-exit-criteria.css# BU准出标准样式
│       ├── jira-dashboard.css  # JIRA Bug Dashboard 专属样式
│       ├── responsive.css      # 响应式布局
│       └── styles.css          # 主样式/历史遗留
├── lib/                        # 后端共享库（v2.3新增）
│   ├── fileLock.js             # 文件锁机制 (23行)
│   ├── backup.js               # 自动备份 + 旧备份清理 (41行)
│   ├── validation.js           # 数据校验 (30行)
│   ├── logger.js               # 操作日志读写 (47行)
│   ├── sessions.js             # 会话管理 + 自动保存 (62行)
│   ├── dataStore.js            # 文件I/O + 路径遍历防护 (55行)
│   ├── users.js                # 用户数据CRUD (49行)
│   ├── projects.js             # 项目数据CRUD (82行)
│   └── jiraConfig.js           # JIRA连接配置（认证方式、JQL、字段映射）
├── middleware/                   # Express中间件（v2.3新增）
│   └── auth.js                 # 认证 + 管理员检查中间件 (52行)
├── routes/                     # API路由（v2.3新增）
│   ├── auth.js                 # 登录/登出/验证 (112行)
│   ├── users.js                # 用户管理CRUD (217行)
│   ├── projects.js             # 项目管理CRUD + 导出 (132行)
│   ├── data.js                 # 项目数据读写 (48行)
│   └── jira.js                 # JIRA集成: 项目列表获取 + Bug导入 + Dashboard API (~610行)
├── data/                       # 数据存储目录
│   ├── demo-daily.json        # 项目数据
│   ├── projects.json           # 项目元数据
│   ├── sessions.json           # 会话数据
│   ├── users.json              # 用户数据
│   └── jira-cache/             # JIRA Dashboard 历史快照缓存
├── logs/                       # 操作日志目录
├── server.js                   # Express入口（47行，仅路由组装）
├── nginx.conf                  # Nginx配置
├── ecosystem.config.js         # PM2配置
├── .env.example                # 环境变量配置模板
├── package.json                # 依赖配置
└── README.md                   # 项目文档
```

## API接口

### 用户认证
- `POST /api/auth/login` - 用户登录
- `POST /api/auth/logout` - 用户登出
- `GET /api/auth/verify` - 验证Token

### 数据操作
- `GET /api/projects` - 获取项目列表
- `POST /api/projects` - 创建项目
- `PUT /api/projects/:id` - 修改项目
- `DELETE /api/projects/:id` - 删除项目
- `GET /api/data?project=:projectId` - 获取项目数据
- `POST /api/data?project=:projectId` - 保存项目数据
- `GET /api/export/:projectId` - 导出项目数据为JSON（需认证）

### 用户管理 (仅管理员)
- `GET /api/users` - 获取用户列表
- `POST /api/users` - 添加用户
- `PUT /api/users/:id` - 编辑用户信息
- `PUT /api/users/:id/password` - 修改用户密码
- `DELETE /api/users/:id` - 删除用户

### 操作日志 (仅管理员)
- `GET /api/logs/:date` - 查看操作日志

### JIRA 集成 (需认证)
- `GET /api/data/jira-projects` - 获取 JIRA 项目列表
- `POST /api/data/import-jira` - 从 JIRA 导入 Bug（body: `{project, includeClosed, maxResults, jql}`）
- `POST /api/data/sync-jira-status` - 同步已导入 Bug 的 JIRA 状态（body: `{jiraKeys: ["KEY-1", "KEY-2"]}`）

### JIRA Bug Dashboard (需认证)
- `POST /api/data/jira-dashboard` - 获取 Dashboard 聚合数据（stats + charts + bugs 数组，自动缓存快照）
- `GET /api/data/jira-dashboard-history/:project` - 获取历史快照数据用于趋势分析

### Bug Triage (需认证；apply 仅管理员)
- `GET /api/data/triage?project=:projectIdOrKey` - 读最近一次生成的 triage 建议（缺失时实时算一次并落盘 `data/triage/<project>.json`）
- `POST /api/data/triage/run` - 立即从 JIRA 实时重算建议（body: `{project}`，同一项目 60s 节流）
- `POST /api/data/triage/apply` - 按建议动作写 JIRA（body: `{project, id}`；仅管理员；写后记审计 `data/triage/apply-audit.json`）

## 软件 Bug SLA（阶段1：只读建议）

面向「Bug 越积越多、没人持续推动」的场景，在 JIRA Bug Dashboard 上增加一层 **SLA 判定 + 清单化治理**能力。
**阶段1 是只读的**：看板只计算并给出建议（谁该被催、谁该升到哪一档、哪些已破线），**不改写任何 JIRA 数据**；改优先级、打标签仍由人在 JIRA 里执行（周会批量做，看板提供「复制清单」直接贴进 JIRA）。

### 1. 四段口径

| 段 | 含义 | 计时口径 | Highest | High | Medium | Low |
|---|---|---|---|---|---|---|
| ① 首次响应 | 报单 → 首次接单（离开 Opened） | 工作小时 / 工作日（08:00–17:00，不含周末） | 4 工作小时 | 1 工作日 | 2 工作日 | 5 工作日 |
| ② 持续响应（心跳） | 未关闭期间，任意两次有效活动之间的最长间隔 | 自然日（含周末） | 2 天（红线 4 天） | 3 天（红线 6 天） | 7 天（红线 14 天） | 14 天（红线 28 天） |
| ③ 修复完成 | 报单 → Resolved / Fixed | 自然日（含周末） | 7 天 | 14 天 | 30 天 | 60 天 |
| ④ 验证关闭 | Resolved → Closed | 工作日 | 1 工作日 | 2 工作日 | 3 工作日 | 5 工作日 |

**界面上实际判定的是 ②③ 两段**：④ 验证关闭需要 Resolved→Closed 的流转历史，① 首次响应已于 2026-11-20 整体下线（见第 11 节），两者只作阈值表口径展示。

> **① 首次响应不判定、不提醒**（2026-11-20 Kobe："triage 都是 debug owner 自己操作"）：页面原来的「① 首响超时 / 待接单」块与 chips 已删除，提醒邮件里也不再有 ① 段。`POST /api/data/jira-first-response` 端点与 30 分钟缓存保留备用（不删除），恢复只需前端重新调用。

### 2. 判定量：全部在前端算，后端零改动

```js
// public/js/jira-dashboard.js —— 三个阈值常量，改口径只改这里
var SLA_FIX  = { highest: 7, high: 14, medium: 30, low: 60 };              // ③ 修复完成（自然日）
var SLA_CAD  = { highest: 2, high: 3, medium: 7, low: 14 };               // ② 心跳 1×（自然日）；红线 = 2×
var SLA_NEXT = { low: 'medium', medium: 'high', high: 'highest', highest: null };  // 升档链，highest 到顶

var SLA_FIRST  = { highest: '4 工作小时', high: '1 工作日', medium: '2 工作日', low: '5 工作日' };  // ① 仅用于阈值表展示
var SLA_VERIFY = { highest: '1 工作日', high: '2 工作日', medium: '3 工作日', low: '5 工作日' };    // ④ 仅用于阈值表展示
```

`slaOf(bug)` 对每条 Bug 产出下面这些量（结果挂在 `bug.sla` 上，供清单/明细表/排序共用）：

| 字段 | 计算方式 | 说明 |
|---|---|---|
| `daysOpen` | `today − reportDate` | 已开天数（`reportDate` 即 JIRA `created`，日期精度） |
| `silent` | `today − updatedDate` | 静默天数；`updatedDate` 缺失时回退 `reportDate`，避免被判成"永远静默" |
| `cadence` | `SLA_CAD[priority]` | 心跳 1×，红线 = `2 × cadence` |
| `fixTarget` | `SLA_FIX[priority]` | 修复窗口 |
| `fixRemain` / `fixOver` | `fixTarget − daysOpen` / `max(0, daysOpen − fixTarget)` | 剩 N 天 / 超 N 天 |
| `paused` | `labels` 含 `sla-paused` | 挂起 |
| `escalated` / `escFrom` | `labels` 含 `sla-escalated` / `sla-from-<原档>` | 已升档 + 原档（用于显示 `Medium → High`） |
| `warn` | `silent > cadence` 且未到红线、未挂起、未关闭 | 黄牌 |
| `red` | `silent > 2 × cadence` 且未挂起、未关闭 | 红牌（违约） |
| `shouldEscalate` | `red` 且未升过档、且存在下一档 | 需要人去 JIRA 升一档 |
| `atTop` | `red` 且已是 Highest、未升过档 | 到顶，改「升级到人」(owner → PM) |

判定要点：

- **严格大于**（`>`）而不是 `>=`：静默正好等于心跳那天不算违约，第 N+1 天才触发，避免为"卡点当天动了一下"扯皮。
- **黄牌与红牌互斥**：`warn` 里排除 `red`，所以 `黄牌数 + 红牌数 = 停滞总数`。
- **挂起 = 暂时不追踪 SLA**（2026-11-20 定稿）：`sla-paused` 的单一律退出 静默超期 / 黄牌 / 红牌 / 预期修复超期 / 临期 的计算，只留在「挂起清单」里等解除（解除 = 去掉 label，下一次刷新自动回到清单）。`daysOpen` / `fixOver` 仍在 `slaOf()` 里算出来（挂起清单要显示已开与修复 SLA 供 review），但**不进任何提醒清单与提醒邮件**。

### 3. 五张清单与分页

面板结构（自上而下：催办 → 违约 → 修复超期 → 挂起 → 已升档）：

```
统计 chips：黄牌 / 红牌 / 修复超期(临期 N) / 挂起 /（已升档，仅 SLA_ENFORCE=true）
黄牌清单         静默 > 1× 心跳（只提醒，不升档）
红牌清单         静默 > 2× 心跳；提醒模式下列头是「提醒动作」（催办 · 更新进展）
修复超期清单      已开 > 修复 SLA，前段按超期天数降序、后段是临期（窗口用掉 ≥80%）按剩余升序
挂起清单         labels 含 sla-paused
已升档清单       labels 含 sla-escalated，看升档后是否又在睡（提醒模式下隐藏）
四段阈值总表     上面第 1 节的四段口径
```

实现方式：

- 每页固定 **5 条**（`SLA_PAGE_SIZE`）。渲染函数 `slaRenderPanel()` 只负责**算一次**，把五组数组与行渲染器缓存到 `Dashboard.slaLists` / `Dashboard.slaRowFns`，然后交给 `slaRenderAllLists()`；
- 翻页走 `slaPageGo(name, ±1)` → `slaRenderList(name)`，**只重渲染该清单，不重算 SLA**，页码缓存在 `Dashboard.slaPage`；
- 页码越界自动夹取到末页；每次数据刷新（重新取数）页码统一重置为 1，避免刷新后停在空页；
- 只有 1 页时不显示翻页按钮，只显示「共 N 条」。

行渲染器与列：

| 清单 | 列 |
|---|---|
| ① 首次响应 | Key、标题、优先级、已开、首次响应 / 上限（`27 小时 / 4.5 小时 · 超`）、Domain、负责人 |
| 黄牌 | Key、标题、优先级、静默(天)、第几次提醒、Domain、负责人 |
| 挂起 | Key、标题、优先级、静默(天)、已开/修复SLA、Domain、负责人 |
| 红牌 | Key、标题、优先级、静默(天)、第几次提醒、提醒动作（SLA_ENFORCE=true 时是处理建议）、Domain、负责人 |
| 修复超期 | Key、标题、优先级、已开 / 修复SLA（`74 / 30 · 超 44 天`）、静默(天)、Domain、负责人 |
| 已升档 | Key、原档 → 现档、静默(天)、当前心跳、Domain、负责人 |

### 4. 「复制清单」与剪贴板兜底

每个清单右上角有「复制清单」，导出的文本同时满足两种用法：前段是 **TSV**（可直接粘进 Excel / 周会表格），末行是 `Keys: PROJ-1, PROJ-2`（可直接粘进 JIRA issue navigator 做批量操作）。

复制链路做了**三层兜底**（很多内网部署是 http 明文，`window.isSecureContext === false`，此时 `navigator.clipboard` 根本不存在）：

1. 安全上下文（https / localhost）→ `navigator.clipboard.writeText`；
2. 明文 http → 隐藏 `textarea` + `document.execCommand('copy')`；
3. 两者都失败 → 页面自带面板：`textarea` 预选中 + 「再试一次自动复制」，用户按 `Ctrl+C` 一定能复制。

反馈用页面内 toast（2.6s 自动消失），**不使用 `alert` / `prompt`**——prompt 在部分环境被拦截且静默失败，表现为"点了没反应"。

### 5. 标签协议（人在 JIRA 里维护）

| 标签 | 作用 | 配套要求 |
|---|---|---|
| `sla-paused` | 挂起 = **暂时不追踪 SLA**：静默超期 / 黄红 / 预期修复超期 / 临期 全部不计，也不进每周提醒邮件 | 必须补评论写清「等谁、等什么、什么时候回来」；挂起 > 7 天在挂起清单里 review（不自动解除）；恢复追踪去掉 label |
| `sla-escalated` | 已升档标记，进入「已升档清单」追踪 | 与 `sla-from-<原档>` 一起打 |
| `sla-from-<原档>` | 记录升档前档位，用于显示 `Medium → High`；缺失时显示 `? → High` | 与原档名一致（`highest` / `high` / `medium` / `low`） |

标签匹配大小写不敏感。**删掉标签即从清单消失**（看板不保存历史）。
注意：如果只在 JIRA 改了 Priority 却没打 `sla-escalated`，看板会按新优先级继续算心跳，但**不会**出现在「已升档清单」里。

### 6. 数据来源与刷新链路

```
页面 fetchDashboardData()
  → POST /api/data/jira-dashboard            （cache: no-store）
  → 后端 fetchJiraBugs(authHeader, jql)      （每次实时查 JIRA，不读本地缓存，同时 cacheSnapshot 存快照）
  → Dashboard.allBugs = data.bugs
  → Dashboard.dataFetchedAt = new Date()     （面板标题显示"数据截至"）
  → slaDecorate(allBugs)                     逐条算 bug.sla
  → renderSlaPanel(allBugs)                  重算五组清单 + 重渲染 + 页码重置
```

- 触发时机：打开/刷新页面、手动刷新、同步 JIRA、**自动刷新定时器（默认 30 分钟，可切 15/30/60/关闭）**；改筛选只重渲染不重新取数。
- 面板标题会显示 `数据截至 MM-DD HH:MM`（`slaFmtTime()` 零填充格式化），避免截图被别人误当成实时数据。
- **静默天数是用渲染那一刻的日期算的**：自动刷新关掉、页面整夜挂着，数字不会自己走，需要手动刷新。

### 7. 只读边界（为什么不自动写 JIRA）

阶段1 的设计约束：看板只读，**代码里没有任何对 JIRA 的写操作**（无 POST/PUT/PATCH 到 JIRA，只有查询）。
原因：改优先级属于业务决策，需要 owner / PM 认账；自动化一旦误判（例如挂起没打标签的单被连升两级）会污染优先级体系。因此升档动作固化在周会 10 分钟里批量执行，看板负责把"该动谁"算准。

阶段2（自动化）前提：服务账号写权限、幂等保护（靠 `sla-escalated` 去重）、自动评论留痕、误升回滚脚本——需单独评审后再开。

### 8. 与其他指标的关系

| 指标 | 公式 | 看什么 |
|---|---|---|
| SLA 达标率（关闭口径） | 期间关闭且用时 ≤ 修复阈值的单 ÷ 期间关闭总数 | 流程是否在改善（按优先级分别报） |
| 存量超期率 | 超期未关闭 ÷ 未关闭 | 历史包袱有多重 |
| 停滞率（心跳） | 当前静默 > 心跳的未关闭 ÷ 未关闭 | 有没有人接手（过程指标） |

**达标率与存量超期率必须并列展示、不要合并成一个"合规率"**：前者衡量新单响应、后者衡量历史库存，天然一高一低。

### 9. 已知限制

- **日期精度**：`updated` 只有日期没有时刻，静默是整数天；"当天动过"与"当天 23:59 动过"不可区分。
- **changelog 只按需抓**：① 首次响应会抓 changelog（30 分钟缓存、6 并发），但页面上仍拿不到「最长静默」「升档时刻」；“已升档清单”里的静默是"当前静默"，不是"升档后静默"。
- **挂起免掉一切 SLA**：`sla-paused` 的单既不算静默超期也不算修复超期 —— 好处是等硬件/供应商的单不再刷屏，风险是可能被用来"洗超期"，因此靠「挂起清单」本身做 review（清单显示已开 / 修复SLA / 静默天数，挂久了看得见）。
- **一次性读完**：`/api/data/jira-dashboard` 有 `maxResults` 上限，超大项目需分页/分项目拉取。

### 10. 后续可做

1. 抓 JIRA changelog → 补 ①首次响应、最长静默、心跳违约次数、升档时刻；
2. ~~「挂起」也暂停修复窗口~~ —— 2026-11-20 已落地（无"自动解除"，解除由人去 label）；
3. 用历史快照对比 Priority 变化，**自动识别升档**（不依赖 `sla-escalated`），label 作为兜底；
4. 阶段2：服务账号幂等写回 JIRA（升档 + 自动评论），需评审。

### 11. ① 首次响应（2026-11-20 已下线）

① 曾经按 changelog 真口径判定过一版（`POST /api/data/jira-first-response`：抓 `expand=changelog` 取「首次 status 变更」时刻，工作日 08:00–17:00 计与 `SLA_FIRST_WD × 9h` 比），页面上出过「① 首响超时 · 待你 triage」清单。

2026-11-20 Kobe 决定整体下线：**「首次响应超时也不需要了，是我 debug owner 都会操作的」** —— triage 由 debug owner 自己做，系统提醒没有增量价值。落地方式：

- 前端：① 清单块、① chip、`slaLoadFirstResponse()` 取数、工作日耗时判定与行渲染器一并删除（孤儿 CSS/JS 同清），面板 chips 回到 4 格；
- 后端：提醒邮件不再抓 changelog（生成耗时 0.7~1.5s → **≈0.3s**）；`/api/data/jira-first-response` 端点与 30 分钟缓存**保留但不调用**，将来要恢复只需前端重新调用；
- 阈值表里 ① 那一列仍保留（与提案 PPT P4 同源的口径参考）。

### 12. 提醒模式（SLA 暂不执行）与每周提醒邮件

2026-11-19/20 两次拍板：**「SLA 机制暂时不执行，但用首次响应 + 持续响应做提醒」**。落地方式是开关而不是删代码 —— 将来真要执行 SLA 或接阶段2（自动写 JIRA），把 `SLA_ENFORCE` 置 `true` 即逐字恢复原「只读建议 + 升档建议」语义。

```js
// public/js/jira-dashboard.js
var SLA_ENFORCE = false;   // 提醒模式：黄牌/红牌照常判定，但只当提醒
var escalateOn = SLA_ENFORCE && red && !escalated;   // → shouldEscalate / atTop 恒 false
```

提醒模式下的差异（判定逻辑不变，只换语义）：

| 项 | `SLA_ENFORCE = true`（阶段1 只读建议） | `SLA_ENFORCE = false`（提醒模式，现行） |
|---|---|---|
| 面板标题 | SLA 阶段1 · 只读建议 | **SLA 提醒 · 暂不执行（只读）** |
| 红牌清单列头 | 处理建议（`→ High（升一档）` / `到顶·升级到人`） | **提醒动作**（`催办 · 更新进展`） |
| 已升档清单 | 显示 | 隐藏（提醒模式不许出现升档语义） |
| 违约/达标率 | 可对外报 | 不报（既然不执行就不该有这个数） |
| JIRA 写操作 | 无（阶段1 本来只读） | 无 |

**「第几次提醒」列** = `floor(静默天数 / 心跳天数)`，黄牌与红牌清单都有：

- `1` = 第一次提醒；`2` = 已错过 2 个心跳周期；红牌里 `≥3` 染红加粗；
- 用途是**抗提醒疲劳**：判断是否该加频率，不看"今天几条"，看"这条被提醒了几次还没动"。实测 2026-11-20：8 条黄/红里只有 1 条（High，静默 14 天）到第 4 次，其余都是第 1~2 次 —— 说明日频远没到疲劳期。

#### 每周提醒邮件（手工导出，不自动发信）

面板右上「📧 每周提醒邮件」→ 弹窗（左：收件人列表；右：正文预览 + 三个动作）。

> 频率：**邮件每周一封**（周会前导一次即可）；页面上的黄牌/红牌/修复超期面板仍是每天刷新随时看，邮件只是"该催谁"的一周快照。

**2026-11-20 改版后的形态**（Kobe：「不需要有黄牌和红牌概念，只需要按优先等级的静默时间判断出一个超出静默清单」＋「只有静默超期清单，没有预期修复超期清单」→ 两张都要）：

```
Hi {Assignee}，
  → 只提醒声明（不改 JIRA / 不升档 / 不计违约）+ 两句话解释两张清单的口径
  → 【持续响应 / 预期修复时间】  阈值表：Highest→Low ×(持续响应天, 预期修复天)
  → 【静默超期清单（N 条）】      9 列：Key / 标题 / Domain / 优先级 / 持续响应(天) / 静默(天) / 超出(天) / Reporter / Assignee
  → 【预期修复超期清单（M 条）】  9 列：Key / 标题 / Domain / 优先级 / 预期修复(天) / 已开(天) / 超期(天) / Reporter / Assignee
  → 建议动作三选一 → 签名
```
两张清单各自**只在有条目时出现**（只有静默超期的收件人不会看到空的修复超期表，反之亦然）；主题按实际条数拼：`静默超期 2 · 修复超期 1` / 只有一类时只写那一类。

- **取数**：`GET /api/data/sla-reminder?project=<PROJECT>` —— 实时回源 JIRA，**≈0.3s**（不再抓 changelog）
- **静默超期**：`silentOver` = 未关闭、未挂起、`静默天数 > 该优先级持续响应天数`（原黄+红合并成一张，严格大于），按「超出天数」降序
- **预期修复超期**：`fixOver` = 未关闭、`已开天数 > 该优先级预期修复天数`，按「超期天数」降序（与静默正交：一条单可能两张都在，也可能只在一张里）
- **收件人规则**：按 **JIRA Assignee** 分桶，一人一封 = 他自己的静默超期 + 预期修复超期；`TBD`（无主）不单独发信，只进总览
- **总览**（给 Kobe）：`未关闭 N / 总 M；静默超期 K 条（最久超 X 天）；修复超期 F 条（最久超 Y 天，临期 X）；挂起 P（其中无主 U 条）` + 同一张阈值表 + **两张全量清单**
- **列序固定（两张表一致）**：Domain 紧跟标题（不放到后面），Reporter 与 Assignee 都在行尾 —— 收件人一眼知道"谁报的、我负责什么"；**数值三列一律「阈值在前、实际在后」**（持续响应 → 静默 → 超出；预期修复 → 已开 → 超期），两张表读法一致
- **HTML 里 key 是 `<a>`**（不露裸 URL），纯文本 fallback 写 `KEY <url>`；`To:` 按 JIRA `assignee.emailAddress` 预填
- **导出方式**：① 下载 `.eml`（标准 MIME，`multipart/alternative` + base64 + `X-Unsent: 1`，Outlook 双击即可打开）② 复制富文本（`Range` + `execCommand('copy')`，粘进 Outlook 保留表格与可点 key）③ 顶部「全部下载 .eml」逐封下载（700ms 间隔）
- **不做**：不发信（无 SMTP）、不写 JIRA、无定时任务 —— 每周点一次导出，本身就是一次人工确认

#### 已知限制

- `.eml` 是标准 MIME（不是手写 `.msg` CFB），Outlook 双击可打开、可转发
- 提醒不覆盖"假进展"：评论一句"还在看"也会把静默清零 → 提醒消失
- 优先级为空的单拿不到持续响应阈值，不参与提醒（页面上有单独 chip 可点去补优先级）
- 挂起的单（`sla-paused`）= 暂时不追踪 SLA：**两张清单都不进**、也不发邮件；只在页面「挂起清单」里 review（避免用挂起洗超期的办法是 review 挂起清单本身）
- 邮件正文按生成时刻快照；同一份正文里的阈值表与清单永远同源（都由 `SLA_CAD/SLA_FIX` 常量渲染）

## Bug Triage（建议引擎 + 一键执行）

JIRA Bug Dashboard（`/jira-dashboard.html`）里的 **🤖 Triage 待确认** 面板：每天把未关闭 Bug 过一遍规则 + LLM，产出可审阅的「建议动作」，管理员看过后点 **▶ 执行**，系统按建议动作直接写 JIRA（assignee / component / comment / 流转），写操作全部落审计日志。

### 三类规则（`config/triage-rules.json`，version 3）

| 规则 | 触发 | 建议动作 |
|------|------|----------|
| `intakeIncomplete` | 状态 ∈ `intakeStatuses`（Opened/Open）且描述不完整：缺「环境信息」或「复现步骤」关键词，或描述短于 `minDescriptionLength` | assignee 退回 **reporter** + comment 告诉 reporter 要补哪些信息（环境：板卡/芯片 ASID、FW/驱动版本、OS、测试配置；复现步骤：操作序列、期望 vs 实际、日志/截图） |
| `intakeWaiting` | 状态 ∈ Opened/Open + 描述不完整 + assignee 已经是 reporter（已退回、等待补充） | 保留在待确认列表里：建议给 reporter 发 comment 催补描述；描述补全后由 `intakeComplete` 自动分派并流转 Triaged |
| `intakeComplete` | 状态 ∈ Opened/Open 且描述完整 | **LLM** 按标题+描述判 component 与 assignee（候选 component = 项目全部 component ∪ domains；候选 assignee = domains[].owner + 该 component 历史 top3 assignee）→ 建议「补 component/assignee → 流转 Triaged」 |
| `missingComponent` | 未关闭 + component 为空（非 Opened：Opened 已走上面两条） | 拉该单详情（description + 最近评论 + 文本类 log 附件片段）喂 **LLM** 判 component：评论里出现「KMD fix / 某模块 MR」这类线索时能正确归域（如评论给 `br_kmd` MR → component=KMD、assignee=KMD 域负责人）；置信度 low 时退回「信息待补」并保留低置信猜测 |
| `silenceNudge` / `fixOverdue` | 静默天数超过心跳阈值 / 已开天数超过修复 SLA（`sla-paused` 的跳过） | comment 催进展 / 要 ETA（文本带 `[auto-triage]` 幂等标记，@assignee） |
| `resolvedVerify` | 已修复（Implemented/Resolved）超 `resolvedVerifyWorkdays` 个工作日 | comment @reporter 请验证关闭 |
| `labelClose` | 打了 `duplicate` / `wontfix` 等关闭类 label 但状态仍未关 | 建议流转 Closed/Rejected（由 JIRA 可用流转决定） |
| `unassigned` / `missingComponent` / `missingPriority` | assignee 为空 / component 为空 / 优先级为空 且无法推断 | 按 component→domain→owner 补 assignee，或标「信息待补」 |

- 每个未关闭单只出**最优先的一条**建议：intake* 规则排最前，其余按置信度 → 优先级 → 规则名 → Key 排序。
- LLM 走 OpenAI 兼容 `/chat/completions`（env `BAILIAN_BASE_URL` / `BAILIAN_API_KEY` / `GPU_TRACKER_LLM_MODEL`，`response_format=json_object`、`enable_thinking=false`），结果按「Key + 标题 + 描述 + updated（±评论/log 内容）」md5 缓存在 `data/triage/llm-cache.json`，内容没变不重复调用。

### 执行（写 JIRA）

- 面板最后一列「执行」：点击先 `confirm` 展示 Key + 动作 + comment 全文 → `POST /api/data/triage/apply`（**仅 admin**，后端 `requireAdmin` 守门）按建议动作执行：
  - `setAssignee` → `PUT /issue/{key}` 改 assignee（intakeIncomplete = 退回 reporter）
  - `intakeTriage` → 先 `PUT` component + assignee，再按 JIRA 可用流转转到 `Triaged`
  - `setComponent` → `PUT` component（+ 建议里的 assignee）
  - `comment` / `needInfo` → `POST /issue/{key}/comment` 加评论
  - `setStatus` → 按候选状态找可用流转并执行
- 执行成功后该条从已存建议里移除并回写统计（`data/triage/<project>.json`），同时追加审计 `data/triage/apply-audit.json`（时间 / 操作人 / Key / rule / action / steps）。
- 幂等处理：`intakeIncomplete` 在 assignee 已是 reporter 时不再重复出「退回」建议，改出 `intakeWaiting`「等待 reporter 补描述（催补充）」让该单继续留在待确认列表；comment 类动作刷新 `updated` 后静默/修复阈值自然复位。

### 每天自动跑

- `scripts/triage-suggest.js`：`node scripts/triage-suggest.js all`（或传 `<project-id>` / `<JIRA-KEY>`）生成建议 JSON 到 `data/triage/<projectId>.json`；`all` 取环境变量 `TRIAGE_PROJECTS`（逗号分隔），未设则回落 `data/projects.json` 里配置了 JIRA 项目的条目。
- crontab 工作日 09:00 跑一次；页面「🔄 重新计算」可立即重算（POST `/api/data/triage/run`，同一项目 60s 节流）。
- 前端「建议动作」列悬停看完整依据（动作 / 标题 / 依据 / component / assignee / 待补 / 流转 / comment），Key 链接直达 JIRA。

## 版本历史

### v6.5.0 (2026-12-23)
**Bug Triage 建议引擎 + 一键执行写 JIRA（新 Bug 接入检查 / LLM 判 component / 无 component 按评论+log 判读）**

- 新增 **🤖 Triage 待确认** 面板（`/jira-dashboard.html`）：规则引擎 + LLM 生成建议，列表按「intake 新 Bug 接入 → 置信度 → 优先级」排序；「建议动作」列悬停展示完整依据，「执行」列按建议动作写 JIRA（仅管理员，写后记审计）
- 新增 **新 Bug 接入检查**：Opened/Open 单检查描述是否含「环境信息 + 复现步骤」（关键词 + 最短长度，config 可调）；不完整 → 建议 assignee 退回 reporter 并在 comment 里写明要补什么；完整 → LLM 按描述判 component/assignee，建议「补 component/assignee → 流转 Triaged」
- 新增 **无 component 的 Bug 按评论 / log 附件判 component**：拉 description + 最近评论 + 文本类附件（log/txt/json 等，≤120KB、最多 3 个）抽 HEAD / ERROR 行 / TAIL 片段喂 LLM，评论里出现「某模块 fix / MR」即可归到对应 component 与域负责人；low 置信度退回「信息待补」
- 新增后端：`lib/triage.js`（规则引擎 + LLM 分类 + 执行 & 审计）、`routes/triage.js`（`GET /api/data/triage`、`POST /api/data/triage/run`、`POST /api/data/triage/apply`）、`scripts/triage-suggest.js`（每日 cron 生成）、`config/triage-rules.json`（规则/阈值/关键词开关）
- 前端：面板新增「新 Bug 待 triage（Open）」chip、`jiraUrl` 直达链接、执行 confirm + toast 步骤回显
- 运行时配置统一走 env 注入（`SLA_MAIL_TAG` / `SLA_MAIL_SIGN` / `SLA_OVERVIEW_OWNER` / `PHASE1_PROJECTS` / `TRIAGE_PROJECTS`）+ `/api/config` 下发，公开仓库不写死内部项目名与地址
- 版本 6.4.0 → **6.5.0**
- 追加：已退回 reporter 但描述仍不完整的 Opened 单不再消失 —— 以 `intakeWaiting`「等待 reporter 补描述（催补充）」继续留在待确认列表（执行 = 给 reporter 发 comment 催补；补全后自动转 `intakeComplete`）

### v6.4.0 (2026-11-23)
**SLA 提醒体系定稿：每周提醒邮件（阈值表 + 静默超期 / 预期修复超期两张清单）+ `sla-paused` 全免追踪 + ① 首次响应下线**

> 2026-11-20 当天迭代的 6 个中间版本（v6.3.3 → v6.3.8）已全部合并进本版，不再单独保留同一天的多个版本号。

**提醒邮件（最终形态）**
- 入口「📧 每周提醒邮件」：一人一封 + 给 Triage Owner 的总览，手工导出 `.eml`（标准 MIME、`X-Unsent: 1`、To 按 JIRA `assignee.emailAddress` 预填），Outlook 双击即可补一句话发送；**不发信、不写 JIRA、无定时任务**
- 正文结构：阈值表（Highest 2/7、High 3/14、Medium 7/30、Low 14/60）→ 静默超期清单 → 预期修复超期清单 → 建议动作三选一 → 签名（每周一次）
- 两张清单各自**只在有条目时出现**，列序一致：`Key / 标题 / Domain / 优先级 / <数值三列> / Reporter / Assignee`
  · Domain 紧跟标题；数值三列「阈值在前、实际在后、差值最后」：静默表 `持续响应 / 静默 / 超出`，修复表 `预期修复 / 已开 / 超期`
- 收件人 = JIRA Assignee 并集（静默超期 ∪ 预期修复超期），一人一封；`TBD` 无主只进总览
- 主题按实际条数拼：`静默超期 A · 修复超期 B`（缺一类不写）
- 生成耗时 ≈0.3s（不再抓 changelog）

**SLA 判定与面板**
- `SLA_ENFORCE=false`：黄牌/红牌照算但**只当提醒**，不改 JIRA 优先级、不升档、不报违约率；面板标题「SLA 提醒 · 暂不执行（只读）」
- 面板 5 张清单（黄牌 / 红牌 / 修复超期 / 挂起 / 已升档）+ 四段阈值总表；黄/红清单保留「第几次提醒」列（`floor(静默/心跳)`，≥3 染红）用于抗疲劳
- `sla-paused` = **暂时不追踪 SLA**：静默超期 / 预期修复超期 / 临期全部不计、不发提醒邮件，只留在「挂起清单」里 review（无自动解除，去掉 label 即恢复）
- ① 首次响应**整体下线**（triage 由 debug owner 自行操作）：页面清单块、① chip、changelog 取数、工作日 08:00–17:00 判定与孤儿 CSS 一并删除；`POST /api/data/jira-first-response` 端点与 30 分钟缓存保留但不调用

**新增/改动**
- 新增 `lib/sla.js`：后端唯一判定源（阈值常量 / `slaOf()` / 清单模型 / 提醒邮件组装 / `.eml` 生成），与前端 `SLA_*` 同源注释互指
- 新增端点 `GET /api/data/sla-reminder`、`GET /api/data/sla-reminder/eml`（保留 `POST /api/data/jira-first-response` 备用）
- 前端：提醒弹窗（收件人列表带角标 + 正文预览 + 标题行不露裸 URL + 复制富文本 + 逐封下载 `.eml`）、阈值表、两张清单渲染
- 版本 6.3.2 → **6.4.0**（合并当天 6 个中间版本）

**验证**：ad-hoc 断言 58 条（22 + 15 + 13 + 8）全 PASS；线上实测静默超期 4 条 / 预期修复超期 9 条 / 收件人 10、两表条数与 `counts` 逐条对齐

### v6.3.2 (2026-11-18)
**Bug 明细表最后一列「智能诊断」溢出可视区修复（13 列改定宽 + 单行省略）**

- 根因：`table-layout: auto` 下 13 列自然宽度合计 1322px，而 1280 视口下容器仅 1174px，表格比容器宽 148px → 最后一列被推到可视区外
- `#bug-table` 加 `<colgroup>`（13 列百分比合计 100%）+ `table-layout: fixed`，表格宽度恒等于容器
- 列宽重算：Key 9 / 标题 18.5 / 状态 6 / 严重性 7 / 负责人 9.5 / Domain 6.5 / 报告日期 8.5 / 年龄 4.5 / 静默 4.5 / 心跳 8 / 修复SLA 6 / 升档 7.5 / 智能诊断 4.5（%）
- 表格字体 13→12.5px、单元格内边距 12px→8px、状态/严重性徽章 11px、SLA 徽章 11.5px
- 全部单元格单行 + 省略号；标题/负责人/Domain 带 `title` 悬停看全文（标题去掉内联 `maxWidth:300px` 改 class）
- 升档徽章缩短（`已升档(Medium)`→`已升档`、`到顶·升级到人`→`到顶`），完整含义移到悬停提示
- 保留 `min-width:1024px`，窗口更窄时由 `.table-wrapper` 横向滚动兜底
- 实测（1280 视口 / 34 行）：表格 1174 = 容器 1174，无横向滚动；最右列右边界 = 容器右边界，34 个 🔍 按钮全部可点；仅标题/负责人/Domain 三列文本走省略号

### v6.3.1 (2026-11-18)
**① 首次响应改为人工 triage + 新增「待接单（triage 队列）」**

- 口径：① 首次响应不交给系统判定（triage 由 Triage Owner 手动掌控节奏）——不判超期、不亮红黄灯、不计入停滞率、不对外报 ① 达标率；阈值表保留 ① 列仅作 triage 目标
- 新增「待接单（triage 队列）」：未关闭且 `jiraStatus === 'Opened'` 的单，按优先级降序 + 已开时长降序排队
  - 列：Key / 标题 / 优先级 / 已开 / 报单人 / 组件 / Domain / 负责人（未分配显示红色「无主」）
  - `已开`：< 48 小时给小时精度（`createdTimestamp` 毫秒），否则天数
  - chips 新增「待接单 N（最久 X 天）」，蓝灰色（`.sla-chip-triage`），与黄/红告警色区分
  - 接入统一翻页（每页 5 条）+ 复制清单（TSV + `Keys:` 行）
- README 新增 §11「待接单（triage 队列）」：取数规则、排序、列定义、明确不做的四件事、triage 完成的标准动作

### v6.3.0 (2026-11-18)
**软件 Bug SLA 阶段1：只读建议面板（四段口径 + 五张清单 + 翻页 + 一键复制）**

#### 📐 四段口径与判定引擎
- 新增 `slaOf()` / `slaDecorate()`：按 `reportDate` / `updatedDate` / `labels` 纯前端算出每条 Bug 的静默天数、心跳黄线（1×）红线（2×）、修复剩余/超期、挂起与已升档状态
- 阈值常量集中：`SLA_FIX`(7/14/30/60 天)、`SLA_CAD`(2/3/7/14 天)、`SLA_NEXT`(升档链，Highest 到顶)；改口径只改常量
- 判定用**严格大于**，黄牌与红牌互斥；挂起（`sla-paused`）只暂停心跳，不暂停修复窗口

#### 📋 五张清单（每页 5 条）
- 黄牌清单（静默 > 1× 心跳，只提醒）/ 红牌清单（> 2× 心跳 = 违约，处理建议列直接给档位）/ 修复超期清单（已超期降序 + 临期升序）/ 挂起清单 / 已升档清单
- 分页由 `SLA_PAGE_SIZE` + `slaRenderList()` 实现：清单数据与行渲染器缓存在 `Dashboard.slaLists` / `slaRowFns`，翻页只重渲染单清单不重算 SLA；数据刷新页码重置；越界自动夹取；单页不显示按钮
- 明细表新增 4 列（静默 / 心跳徽章 / 修复SLA / 升档建议）并支持 `sla.*` 排序

#### 📋 一键复制（三层剪贴板兜底）
- Clipboard API → 隐藏 textarea + `execCommand('copy')` → 页面自带面板（预选中 + 再试一次）
- 修复 http 明文部署下 `navigator.clipboard` 不存在、旧实现退回 `window.prompt()` 被拦截导致"点了没反应"的问题
- 导出文本 = TSV（周会表格用）+ 末尾 `Keys:` 行（JIRA 批量操作用）

#### 🏷 标签协议
- `sla-paused` 挂起（静默不计、不升档）、`sla-escalated` + `sla-from-<原档>` 记录升档（「已升档清单」追踪），大小写不敏感，删标签即从清单消失

#### 🕐 数据新鲜度
- 面板标题显示「数据截至 MM-DD HH:MM」（`Dashboard.dataFetchedAt` + `slaFmtTime()`），避免截图被误认为实时
- 明细行/清单行补充悬停说明（静默口径、心跳黄/红线、修复剩余/超期）

#### 🧹 去敏与清理
- 导出面板里硬编码的内网 JIRA 域名改为运行时 `App.jiraBaseUrl`（由 `JIRA_BASE_URL` 注入），公开仓不含内网地址
- 下线重复信息：顶部按优先级的阈值说明、面板页脚三条说明、阈值表下两条说明（内容并入「四段阈值总表」与章节文档）

### v6.2.0 (2026-10-21)
**项目 Stage1/Stage2 退出数据固化归档 / sessions 30 秒空写刷盘修复 / 归档脚本化**

#### 🏁 项目退出数据固化归档 (2026-10-21)
- 项目 stage1 与 stage2 均已宣布退出（19 个 Domain 全部 completed、35 条 BU 准出标准全部 pass、version 949），项目数据一次性固化归档，为下个项目做准备
- **新增 `scripts/archive-project-exit.sh` 归档脚本（项目参数化，仓内不再绑定具体项目）**：
  - 归档前强制校验主数据完整性——仅当「19 域全部 completed + 35 准出标准全部 pass」才放行归档，否则拒绝打包（防止半途数据被固化）
  - 只读归档当前全部有效运行时数据：`data/<项目id>.json`（主数据）、`data/<项目id>.daily-summaries.json`（每日总结快照）、`data/projects.json`、`data/sessions.json`、`data/users.json`（现场快照）、旧项目数据文件、`data/jira-cache/`（JIRA 同步缓存）、`data/mail-report/`（每日邮件正文）、`data/uploads/`（附件）
  - 排除 `*.bak` 备份文件（会话自动保存的历史残留，无归档价值）
  - 产出 `archives/<项目id>-stage-exit-<日期>.tar.gz`（双副本）并附解包清单
- 归档产物解包后与源文件逐字节 `cmp` 比对全部一致，且双副本保存（仓库 `archives/` + 用户目录备份），`archives/` 已加入 `.gitignore`（内含会话 token，不入库）

#### 🔧 sessions 30 秒空写刷盘修复 (2026-10-21)
- **根因**：`lib/sessions.js` 的 `startAutoSave` 每 30 秒无条件调用 `saveSessions` → `dataStore.safeWriteJSON` 每次都真实写盘并落一个带时间戳的 `.bak`——即使会话毫无变化。3 个月累积 **25.5 万个** `sessions.json.*.bak`（每次 340 字节，`data/` 膨胀到 1.8GB / 25.6 万文件），且持续以每小时 120 个文件的速度增长
- **修复**：`saveSessions` 增加变更检测——序列化当前内存会话与上次成功落盘内容比对，无变化直接跳过写盘；`loadSessions` 建立初始基线；新增/删除会话（登录/登出）时仍立即精确落盘一次
- 意义：下个项目继续运行时不再产生垃圾备份文件，目录不再膨胀；修复后线上实测 `pm2 restart` 后 70+ 秒零新增备份（修复前每 30 秒一个）

#### 📦 同版本收尾
- jira-cache / mail-report 收尾入账与归档固化，运行时数据目录全部移出 git 跟踪（本地保留）

### v6.1.0 (2026-10-04)
**Debug Progress 时间戳化 / 会议模式聚焦 / 增量 AI 归纳 / 保存丢记录根因修复 / 域负责人默认域 / 域负责人登记扩展**

#### 🕐 Debug Progress 时间戳记录 + 每条独立编辑 (2026-10-01/02)
- 每条 Debug Progress 记录带独立时间戳；记录间可分别编辑（原地更新保留其时间戳），不再整条覆盖
- LLM hasProgress 判定 + 相似度降级，列表/门控/手工记录与时间戳联动

#### 📊 会议模式聚焦（2026-10-02/04）
- **阻塞墙"隔一天归档"**：今天解决的阻塞不立刻进"已解决"栏，旁标 ✅，隔一天带时间戳才归档进已解决栏；启动拨码开关不再马上显示到已解决栏
- **会议模式只显示"进行中/受阻"域**：域状态为已完成(前一天已完成)或未开始的 domain 不再出现在会议模式，保留进行中 + 受阻(blocked)；UCIE 等受阻域仍由独立"阻塞墙"幻灯片呈现

#### 🎯 domain_owner 添加进度默认当前域 (2026-10-04)
- domain_owner 打开"添加进度"弹窗时，domain 下拉**默认选中当前登录的域**（自有域），免手动切换；admin(owned=null)/普通用户(owned=[])保持空选

#### 🤖 批量 AI 归纳所有 Debug Progress (2026-10-03)
- 一键遍历所有有关联 JIRA 单号的 Bug，逐条调用 AI 归纳并**增量追加**带时间戳记录
- 已有 Debug Progress 的仅当 JIRA 有新增内容才追加；无新增跳过；尚无则首次归纳；逐条刷新进度条，不阻塞

#### 🔧 保存丢记录 / lost update 根因修复 (2026-10-03)
- `server.js`: `trust proxy`(取真实客户端 IP，避免多人共享 nginx 代理 IP 同一限流配额被 429) + **写操作(POST/PUT/DELETE)不限流**(否则"保存"被 429 → 只存本地缓存 → 刷新丢记录)
- `routes/data.js`: POST 必须携带客户端 `data.version`，缺失 = 旧页面/脏快照 → **409 拒绝**（否则整包保存覆盖服务器数据 → 丢记录）
- `data.js`: 合并恢复 `domains` 以服务端为准(stale 客户端不推翻同 id 域 owner/status)；登录态以服务端为准(先清陈旧角色/登录弹窗)
- `auth.js/gate.js`: 先清陈旧登录态，角色以服务端为准；登录成功关残留登录弹窗

#### 🔐 域负责人登记 + 域更名 Security (2026-10-04)
- 四子系统登录统一（共用统一用户库），登记一名域负责人账号可编辑（页面上被改名的）Security 域；login/password 不变

### v6.0.0 (2026-08-27)
**BU 执行期核心迭代：每日状态时刻快照与自动总结体系 / Domain 测试用例进度列 / Domain 状态自动一致 / 三级权限体系与统一登录 / 深色主题统一**

#### 🕐 每日状态时刻快照与自动总结体系 (daily-summary)

**1. 进度记录支持时刻（HH:MM）**
- 每日进度新增 `time` 字段，同一天多次更新可按时刻生成不同总结，形成 BU 14 天进度时间线
- 补录时可手动指定时刻，老记录无时刻视为全天有效

**2. 快照存储与回看**
- 快照按「日期 + 时刻」存储：同日期同时刻重新生成 = 覆盖更新；同日期不同时刻 = 新增快照
- 历史列表按日期降序、组内时刻升序展示，每条带 AI 版/规则版徽章、概览与统计（Domain/Critical/全部 Bug/准出通过）
- 「📋 查看BU daily状态」= 纯查看历史与数据明细，绝不触发 LLM；「📊 一键总结Daily状态」= 恰好生成一次当前时刻快照并存档

**3. 一键复制全天汇总 Markdown**
- 输出结构：标题（含 BU 第 N 天 + BU 时间窗）→ 整体进展/主要进展/风险（LLM）→ 各 Domain 全天动态（**LLM 逐域归纳**，非逐条罗列）→ BU 准出标准分域表格（通过/不通过/未就绪 + 合计 + 未通过项明细）→ Critical Bug + 全量 Bug 清单
- 两步复制机制：异步 LLM 生成完成后按钮变「点击复制（内容已就绪）」，第二次点击在用户手势内同步写入剪贴板，规避 http 非安全上下文下 async 手势失效；失败时提供手动复制框兜底
- 等待反馈：LLM 生成期间状态栏每秒刷新已等待秒数

**4. BU 定时自动总结**
- 一键总结Daily状态仅由页面按钮**人工触发**（不再自动生成）；如需恢复每天 09:30/17:30 自动总结，设环境变量 `AUTO_SUMMARY_ENABLED=1` 并重启
- 三层防重：进程内同日同时刻防抖 + BU 窗口过滤 + 已有快照检查；仅对白名单项目生效

**5. LLM 稳健性**
- 根因修复：`max_tokens` 2000 → 8000（perDomains 逐域归纳输出超长被截断导致 JSON 未闭合 → 误判为失败）
- 新增括号栈补全容错解析（补引号 + 逆向闭合未闭合的 `{`/`[`），覆盖字符串/数组/对象三种截断场景
- 自动重试 3 次（空返回/解析失败/网络中断），失败仍保证降级规则版内容非空

#### 🧪 Domain 测试用例进度列 (2026-08-27)

- 后端新增 `GET /api/data/testcase-progress?project=X`：从 JIRA 项目顶层 Test Plan（DEMO-E-project-2-1）BFS 展开全部关联子计划（visited 防环、深度/数量上限），JQL `parent in (树内key)` 限定树范围，按组件（=Domain）聚合 Sub-task 用例
- 状态五桶归一：**通过**=Validated、**失败**=Blocked/受阻/Fail、**执行中**=进行中、**未执行**=Opened、**豁免**=WAIVED；多组件用例重复计入各自组件
- 前端进度条与「满足准出标准」条完全同款（绿/红/灰三段 + 执行中留白），右侧纯数字 `done/total`，悬停显示完整分布与失败详情；数据源由 `data/projects.json` 的 `jiraProject` + `testPlan` 配置驱动，项目级前端缓存
- 表头/编辑弹窗/汇总表列名统一：执行开始时间 → **BU开始时间**、执行结束时间 → **BU准出时间**

#### 🔄 Domain 状态双向一致（准出标准驱动）

- 某 Domain 的 BU 准出标准**全部 Pass** → 自动置为 Completed 并记录 BU准出时间（当天），仅当原状态为未开始/无状态时触发，**不覆盖**手动设置的进行中/受阻
- 解除全 Pass 的 Completed → 自动回退为未开始并清空 BU准出时间
- 前端提交前预校正 + 后端 POST 权威落库双重保障，无准出标准的 Domain 不受影响

#### 🔐 三级权限体系与统一登录

- 新增 **domain_owner** 角色（本地账号或硬件平台回退的 owner）：仅可为自己名下 Domain 添加每日进度，行内编辑/删除/BU准出/Bug管理/用户管理均仅 CHANGE_ME 可用
- 登录失败自动回退硬件平台账号库校验（CHANGE_ME→管理员、owner→域负责人），多系统共享账号
- 操作列按钮改为条件渲染（无权限不渲染，杜绝"按钮可见但无效"）；区块级功能（添加 Domain/Bug）容器级 CHANGE_ME-only 隐藏
- 登录门 + 项目选择门三步流程；新建项目支持从现有项目复制全部数据（copyFrom）

#### 🌙 深色主题统一

- 与统一门户同一套设计令牌：深蓝面板、霓虹色板；覆盖区块容器、表单控件、select 原生下拉面板（color-scheme:dark + appearance:none + option 样式）、Chrome 自动填充、日期控件等全部浅色泄漏点

#### ⚙️ 其他

- JIRA 组件一键同步为 Domain（组件=域名、组件 lead=负责人、组件描述=备注），负责人候选从 JIRA 组件负责人加载、支持关键字搜索补全
- JIRA Bug Dashboard 标签/组件双维度独立筛选 + KPI 实时联动
- 固定右上角用户栏：任意页面登录态与退出入口常驻可见
- 服务端禁用 ETag + 全 API no-store，前端 fetch 显式 no-store，根治二次访问 304 导致的页面卡"加载中"

### v5.5.5 (2026-07-22)
**JIRA Dashboard 筛选增强: 标签/组件双维度筛选 + KPI实时联动 + 动画修复**

#### 🔍 标签/组件双维度筛选器

**1. 标签 (Labels) 筛选下拉框**
- 新增 `标签` 筛选下拉框，从所有 Bug 的 `labels` 字段自动收集唯一值
- 选择标签后，Bug 明细表和 KPI 卡片同步筛选
- 数据加载后自动恢复上次选择（如果该标签仍存在）

**2. 组件 (Components) 筛选下拉框**
- 新增 `组件` 筛选下拉框，从所有 Bug 的 `components` 字段自动收集唯一值
- 与标签筛选独立运行，可同时使用（AND 逻辑）
- 无组件数据时下拉框自动禁用

**3. 筛选联动逻辑**
- `onTagFilterChange()` → 设置 `Dashboard.selectedTag` → `applyTableFilters()`
- `onTagValueFilterChange()` → 设置 `Dashboard.selectedComponent` → `applyTableFilters()`
- 两个筛选器独立工作，可单独或组合使用
- 筛选结果同时应用于 Bug 明细表格和 KPI 卡片

#### 📊 KPI 卡片实时联动

**4. `updateKPIFromFiltered()` 函数**
- 筛选后从 `filtered` 数组重新计算所有 KPI 指标
- 计算项: total / open / closed / todayNew / weekClosed / avgResolutionDays / overdue
- 在 `applyTableFilters()` 末尾自动调用，确保 KPI 与表格同步

**5. `animateNumber()` 动画修复**
- 问题: 旧动画未清除，新旧 `setInterval` 互相覆盖导致 KPI 数值不更新
- 修复: 使用 `_animTimers` 字典跟踪每个元素的动画定时器
- 新动画开始前先 `clearInterval` 旧定时器
- 从当前显示值开始动画（支持递增和递减）
- 筛选后 KPI 数字正确地从旧值动画到新值

#### 📝 修改文件清单

| 文件 | 修改内容 |
|------|----------|
| `public/jira-dashboard.html` | 新增标签/组件双下拉筛选器 UI，版本号 v38 |
| `public/js/jira-dashboard.js` | 标签/组件筛选逻辑 + KPI 联动 + animateNumber 动画修复 |

#### 🧪 验证结果

- ✅ JS 语法检查通过 (node --check)
- ✅ 标签下拉框正确填充所有唯一 label 值
- ✅ 组件下拉框正确填充所有唯一 component 值
- ✅ 选择标签后 Bug 表格和 KPI 卡片同步更新
- ✅ KPI 数字动画正确递增/递减
- ✅ 两个筛选器可独立或组合使用

---

### v5.5.4 (2026-06-16)
**VLM图片识别启用 + LLM响应解析增强**

#### 🔧 VLM图片识别配置修复

**1. VLM模型切换: mimo-v2.5 → qwen-vl**
- `lib/vision-analysis.js` 默认VLM模型从 `mimo-v2.5` 改为 `qwen-vl`
- 原因: 当前API上 `mimo-v2.5` 不可用，`qwen-vl` 已验证可正常工作
- 测试验证: 使用1x1白色PNG测试，`qwen-vl` 返回 "The image is a plain, uniform white square" — 确认视觉能力正常
- 环境变量优先级: `VLM_MODEL` > `BAILIAN_API_KEY`(fallback) > 默认值 `qwen-vl`

**2. VLM图片识别对诊断效果的量化评估**

VLM通过3个环节影响诊断质量:

| 环节 | 机制 | 最大提升 |
|------|------|----------|
| Dim6: 图片类型匹配 | 源Bug与候选Bug有相同类型截图(如LTSSM日志)加分 | +10分 |
| Dim7: 图片关键词重叠 | VLM提取的技术关键词(ltssm, recovery, gen3等)匹配加分 | +10分 |
| LLM诊断Prompt注入 | 截图分析结果注入诊断prompt，让LLM看到图片数据 | 提升诊断准确性 |

搜索关键词扩展: VLM从截图提取的术语注入JQL搜索池，覆盖更多相关Bug

#### 🛡 LLM响应JSON解析增强 (3-strategy fallback)

**3. callBailian() JSON解析容错**
- 问题: LLM API(特别是MiMo/qwen)偶尔返回非标准JSON — markdown代码块包裹、前后有多余文本
- 修复: 实现3层解析策略:
  - Strategy 1: 直接 `JSON.parse(content)` — 处理干净响应
  - Strategy 2: 去除 ` ```json ` / ` ``` ` 代码块后解析 — 处理markdown格式
  - Strategy 3: 正则提取第一个 `{...}` 块后解析 — 处理前后有多余文本
- 调试增强: 解析失败时记录完整内容(1000字符)到服务器日志，便于排查

**4. 错误处理优化**
- 移除外层try-catch的原始数据dump(避免敏感信息泄露)
- 简化错误消息，保留关键调试信息

#### 📊 VLM图片识别效果总结

**前提条件**: 源Bug和候选Bug都需要有附件截图才能发挥VLM作用

**实际影响**:
- 最大贡献: 相关Bug匹配准确度提升(+20分上限)
- 次要贡献: 扩展搜索关键词、丰富LLM诊断上下文
- 限制: 仅对有附件的Bug有效，无附件Bug不受影响

**当前配置**:
- VLM模型: `qwen-vl` (通过环境变量配置)
- 超时: 30秒/张(可优化到8秒)
- 并发: 最多3张/批
- 缓存: 24小时

### v5.5.3 (2026-06-16)
**JIRA Dashboard UI 统一 + Bug 标题列修复**

- **一键清空按钮样式统一**: 清空按钮与同步JIRA数据按钮采用相同尺寸、间距、圆角、字体，仅保留颜色区分语义
- **Bug 明细列表第二列修复**: 修复标题列显示描述内容的问题，正确显示 `summary` 而非 `description`
- **按钮并排布局**: 一键清空与同步JIRA数据按钮并排显示，中间 8px 间距

### v5.5.2 (2026-06-09)
**安全审计修复: 明文密码哈希化 + 硬编码凭据迁移至环境变量**

#### 🔒 严重漏洞修复 (Critical)

**1. 明文密码 → bcrypt 哈希存储**
- `data/users.json` 中所有用户密码已从明文升级为 bcrypt 哈希（10 rounds）
- `routes/auth.js` 新增登录时自动升级逻辑：检测到遗留明文密码时，验证成功后自动哈希并保存
- 即使管理员手动修改了 `users.json`，系统也能自动修复明文密码

**2. 硬编码默认密码 → 环境变量**
- `lib/users.js` 的 `getDefaultUsers()` 从 `process.env.DEFAULT_ADMIN_PASSWORD` / `DEFAULT_USER_PASSWORD` 读取默认密码
- 未设置环境变量时自动生成随机密码并打印到控制台
- 不再在源码中硬编码任何密码（移除 `BrAdmin@2026!` / `BrUser@2026!`）

**3. 硬编码 API 密钥 → 环境变量**
- `lib/analyze_all.js` 的 DashScope API 密钥从 `process.env.DASHSCOPE_API_KEY` 读取
- 未设置时终止启动并打印错误提示
- 不再在源码中硬编码 API 密钥（移除 `sk-sp-...`）

#### ⚙️ 配置变更

**新增环境变量**（需在 `.env` 或 `ecosystem.config.js` 中设置）：
| 变量 | 说明 |
|---|---|
| `DASHSCOPE_API_KEY` | DashScope/Vision 分析 API 密钥 |
| `DEFAULT_ADMIN_PASSWORD` | 首次启动时管理员账号的默认密码 |
| `DEFAULT_USER_PASSWORD` | 首次启动时普通用户的默认密码 |

#### 📝 修改文件清单

| 文件 | 修改内容 |
|---|---|
| `data/users.json` | 3 个用户密码从明文升级为 bcrypt 哈希 |
| `routes/auth.js` | 登录时自动检测并升级遗留明文密码 |
| `lib/users.js` | 默认密码从硬编码改为环境变量 + 随机生成 |
| `lib/analyze_all.js` | API 密钥从硬编码改为环境变量 |
| `ecosystem.config.js` | 新增 3 个环境变量到 PM2 配置 |
| `.env.example` | 新增环境变量说明文档 |

#### 🧪 验证结果

- ✅ 所有 JS 文件语法检查通过
- ✅ users.json 中所有密码均为 bcrypt 哈希（`$2b$10...` 开头）
- ✅ 源码中无残留硬编码密钥（`grep "sk-sp-\|BrAdmin\|BrUser" *.js` 无匹配）
- ✅ 模块加载正常（`lib/users.js`、`routes/auth.js` 加载成功）
- ✅ 三个仓库同步推送

---

### v5.5.1 (2026-06-03)
**性能优化: 表格渲染加速 + 诊断并行化 + 缓存增强**

#### ⚡ 性能优化

**1. 表格筛选 debounce (200ms)**
- Bug 明细列表的 Key/标题/负责人 三个文本筛选框添加 200ms 防抖
- 修复前：每次按键触发全量 filter → sort → DOM 重建（500+ Bug 时明显卡顿）
- 修复后：停止输入 200ms 后才执行，输入流畅无卡顿

**2. DocumentFragment 批量插入**
- `renderBugRows()` 从逐行 `tbody.appendChild()` 改为 `DocumentFragment` 批量插入
- 200行 × 9列 = 1800+ 次 DOM 操作合并为一次插入，重渲染速度提升约 3 倍

**3. fetchJiraBugs 超时保护 + HTTP 状态码检查**
- 新增 30 秒请求超时：JIRA 无响应时快速返回空结果，不再无限阻塞诊断流程
- 新增 HTTP 状态码检查：JIRA 返回 401/403/500 时直接返回空结果并打印错误日志

**4. Phase 1 截图分析并行化 (Promise.all)**
- 诊断时未缓存的源 Bug 截图从串行逐张分析改为 `Promise.all()` 并行分析
- 5 张图片：从 ~25 秒（串行）降到 ~5 秒（并行），诊断速度提升约 5 倍

**5. 诊断缓存支持 force 强制刷新**
- `POST /api/data/diagnose-bug` 新增 `{ force: true }` 参数
- 传入 force 时跳过 24 小时缓存，直接重新执行完整诊断流程
- 适用场景：Bug 更新了新评论/附件后，需要立即获取最新诊断结果

**6. 诊断缓存前置检查 (v5.5.1 补充)**
- 在路由入口处新增 `getCachedResult()` 前置检查
- 缓存命中时直接返回结果，跳过 JIRA 拉取评论/附件 + 截图分析等耗时操作

#### 📝 修改文件清单

| 文件 | 修改内容 |
|---|---|
| `public/js/jira-dashboard.js` | 表格筛选 debounce + DocumentFragment 渲染 |
| `routes/jira.js` | fetchJiraBugs 超时/状态码 + Phase1 并行 + force 参数 |
| `lib/diagnosis.js` | 新增 `getCachedResult()` 导出函数 |

#### 🧪 验证结果

- ✅ 所有 JS 文件语法检查通过
- ✅ 表格筛选输入流畅，无卡顿
- ✅ JIRA 超时时快速返回空结果，不阻塞
- ✅ force=true 成功绕过缓存重新诊断
- ✅ 三个仓库同步推送

---

### v5.5 (2026-06-03)
**安全加固: XSS深度修复 + 诊断接口认证 + 密码bcrypt哈希**

#### 🔒 安全修复 (Critical)

**1. XSS 漏洞深度修复 — innerHTML 全面替换为 DOM API**

在 v5.4 修复基础上，进一步排查并修复了 JIRA Dashboard 中剩余的 12 处 innerHTML 安全风险：

| 函数 | 修复前 | 修复后 |
|---|---|---|
| `renderProjectChips()` | innerHTML 拼接项目名 + 删除按钮 | DOM createElement + textContent |
| `highlightText()` | 返回 HTML 字符串 (`<mark>`) | 新增 `highlightTextNodes()`，DOM 节点拼接 |
| `renderSearchResults()` | key/description/meta 全部 innerHTML | DOM API 逐节点构建 |
| 截图 badge HTML | HTML 字符串拼接 | DOM createElement 动态创建 |
| `createAccordionHeader()` | innerHTML 赋值 | textContent 赋值 |
| 搜索加载/失败提示 | innerHTML 赋值 | textContent 赋值 |

**修复原理**: textContent 和 DOM API 不会解析 HTML 标签，从根本上杜绝了 XSS 注入。所有搜索高亮功能改用 `highlightTextNodes(text, keyword, parentEl)` 函数，通过 split + DOM 节点拼接实现，不经过 HTML 解析器。

**2. 诊断接口认证缺失修复**

`POST /api/data/diagnose-bug` 端点此前仅使用 rateLimiter 限流，未要求用户登录认证。任何匿名用户均可调用该接口消耗后端 LLM 资源。

```diff
- router.post('/diagnose-bug', async function(req, res) {
+ router.post('/diagnose-bug', auth.authenticateToken, async function(req, res) {
```

修复后，未认证请求将返回 `401 未登录或登录已过期`。所有 6 个 JIRA 数据接口现已统一要求认证。

**3. 密码存储安全加固 — bcrypt 哈希**

修复前密码以明文存储在 `users.json` 中，`verifyPassword()` 直接做字符串比较。本次修复：

- 引入 `bcryptjs` 库，`hashPassword()` 改用 bcrypt (10 rounds)
- `verifyPassword()` 改为 async，支持 bcrypt 哈希验证 + 旧明文密码兼容
- 用户创建 (`POST /api/users`) 和密码修改 (`PUT /api/users/:id/password`) 自动哈希
- 已有 3 个用户密码一键迁移为 bcrypt 哈希
- 默认密码更新为更强密码 (CHANGE_ME: BrAdmin@2026!, user: BrUser@2026!)

```javascript
// lib/users.js — 修复前
function hashPassword(password) { return password; }
function verifyPassword(password, storedPassword) { return password === storedPassword; }

// lib/users.js — 修复后
async function hashPassword(password) { return await bcrypt.hash(password, 10); }
async function verifyPassword(password, storedPassword) {
    if (storedPassword.startsWith('$2')) {
        return await bcrypt.compare(password, storedPassword);
    }
    return password === storedPassword; // legacy fallback
}
```

#### 📝 修改文件清单

| 文件 | 修改内容 |
|---|---|
| `public/js/jira-dashboard.js` | XSS 修复: 12 处 innerHTML 替换为 DOM API |
| `routes/jira.js` | diagnose-bug 路由添加 auth.authenticateToken |
| `lib/users.js` | bcrypt 哈希: hashPassword/verifyPassword 改为 async |
| `routes/auth.js` | 适配 async verifyPassword (await) |
| `routes/users.js` | 用户创建/改密自动 bcrypt 哈希 |
| `data/users.json` | 已有密码迁移为 bcrypt 哈希 |

#### 🧪 验证结果

- ✅ 所有 JS 文件语法检查通过 (node -c)
- ✅ 登录功能正常: CHANGE_ME/CHANGE_ME → bcrypt 验证成功
- ✅ 诊断接口: 无 token 返回 401，有 token 正常调用
- ✅ 搜索/诊断 UI 功能正常，XSS 风险消除

---

### v5.4 (2026-05-27)
**安全加固6项修复 — JQL注入防护、XSS修复、认证修复、速率限制、免认证诊断、定时器修复**

本次版本是一次重要的安全加固更新，修复了安全审计中发现的6个关键问题，涵盖后端注入防护、前端XSS修复、认证机制修正和速率限制。

#### 1. JQL注入防护 (routes/jira.js)

- **新增校验函数**：`sanitizeJiraKey(val)` — 使用正则 `/^[A-Za-z0-9][A-Za-z0-9\-]*$/` 严格校验 JIRA issue key 和 project key，拒绝所有非法字符
- **新增转义函数**：`escapeJqlString(val)` — 对 JQL 字符串字面量中的反斜杠和双引号进行转义
- **5个注入点全部修复**：
  - `POST /api/data/import-jira`：`req.body.project` 经 `sanitizeJiraKey()` 校验
  - `POST /api/data/sync-jira-status`：`jiraKeys` 数组每个元素经 `sanitizeJiraKey()` 校验
  - `POST /api/data/jira-dashboard`：`projects` 数组和单个 `project` 参数均经校验
  - `POST /api/data/diagnose-bug`：bug key 经 `sanitizeJiraKey()` + `escapeJqlString()` 双重处理
- **攻击场景**：恶意用户可通过构造 `project` 参数注入任意 JQL 语句（如 `project = X; DROP TABLE`），此修复完全封堵该路径

#### 2. XSS修复 (public/js/jira-dashboard.js)

- **`showDiagnoseResult()` 置信度显示**：从 `innerHTML` 拼接改为 `createElement('strong')` + `textContent`，修复置信度数值处的 XSS 漏洞
- **`showDiagnoseResult()` related bug key**：从 `innerHTML` 拼接改为 `escapeHtml(rb.key)`，修复相关 Bug 编号处的 XSS 漏洞（2处）
- **`renderProjectChips()` 项目 chip**：从 `innerHTML` 拼接改为 `escapeHtml(p)`，修复项目选择 chip 处的 XSS 漏洞
- **攻击场景**：若 JIRA Bug key 或项目 key 包含 `<script>` 标签等恶意内容，旧代码会直接在页面执行

#### 3. 定时器属性名一致性修复 (public/js/jira-dashboard.js)

- **问题**：`setInterval` 使用 `Dashboard.autoRefreshTimer` 存储定时器 ID，但 `clearDashboard()` 中使用 `Dashboard._autoRefreshTimer`（多了下划线前缀）尝试清除，导致清空操作后定时器永远无法被清除，持续在后台运行
- **修复**：统一使用 `Dashboard.autoRefreshTimer`，确保 `clearInterval()` 能正确停止自动刷新
- **影响**：修复了清空 Dashboard 后自动刷新仍在运行的内存泄漏和无效请求问题

#### 4. JIRA API认证方式修复 (public/js/import.js)

- **问题**：JIRA导入相关API调用（`loadJiraProjects`、`importBugsFromJIRA`、`syncJiraStatus`）手动从 `localStorage` 读取 token 并通过 `Authorization: Bearer` Header 发送，但系统已迁移到 httpOnly Cookie 认证，`localStorage` 中不再存储 token，导致这些接口始终返回 401
- **修复**：3个 API 调用全部移除手动 `Authorization` Header，改用 `credentials: 'same-origin'` 让浏览器自动携带 httpOnly Cookie
- **影响**：JIRA 项目加载、Bug 导入、状态同步功能恢复正常

#### 5. 诊断接口免认证 (routes/jira.js)

- **问题**：`POST /api/data/diagnose-bug` 路由原本要求 `auth.authenticateToken` 认证，但快捷诊断功能设计为无需登录即可使用
- **修复**：移除 `auth.authenticateToken` 中间件，改为开放访问
- **影响**：用户无需登录即可使用 JIRA Dashboard 上的快捷诊断功能

#### 6. 速率限制 (server.js)

- **新增依赖**：`express-rate-limit` 中间件
- **通用 API 限流**：120 次/分钟/IP，覆盖所有 `/api/` 路由
- **诊断接口限流**：10 次/分钟/IP，专门应用于 `/api/data/diagnose-bug`（LLM 调用开销大）
- **JSON body 限制**：`express.json({ limit: '1mb' })`，防止超大请求体攻击
- **错误响应**：返回 `{ success: false, error: '请求过于频繁，请稍后再试' }`

#### 7. LLM模型统一 (lib/)

- **diagnosis.js**：默认模型从 `qwen3.6-plus` 更改为 `mimo-v2.5`
- **vision-analysis.js**：默认模型从 `qwen3.6-plus` 更改为 `mimo-v2.5`
- **auto-analyze.js**：硬编码模型从 `qwen3.6-plus` 更改为 `mimo-v2.5`
- **analyze_all.js**：硬编码模型从 `qwen3.6-plus` 更改为 `mimo-v2.5`

#### 8. 浏览器缓存控制 (public/index.html)

- **新增 meta 标签**：`Cache-Control: no-cache, no-store, must-revalidate` + `Pragma: no-cache` + `Expires: 0`
- **影响**：防止浏览器缓存旧版本前端文件，确保部署后用户立即获取最新代码

---

### v5.3.3 (2026-05-26)
**Bringup准出成功横幅 + 关键字搜索增强 + JIRA Dashboard一键清空**

Bringup准出标准全通过成功横幅 (v5.3.1)：
- **成功横幅**：Bringup准出标准表格下方新增绿色渐变成功横幅，当所有标准 Sign-off status 均为 Pass 时自动显示
- **项目名称展示**：横幅内容动态显示当前项目名称，格式为「🎉 xxx项目顺利 Bringup 成功！」
- **实时联动**：每次状态变更后自动检测是否全部通过，未全部通过时横幅自动隐藏
- **视觉效果**：绿色渐变背景 + 呼吸灯动画，醒目且美观

关键字搜索增强 (v5.3.2)：
- **搜索字段扩展**：关键字搜索新增 `summary`（JIRA标题）和 `rootCause`（根因）两个搜索字段
- **问题修复**：修复搜索不到 Bug 的问题 — 之前 `description` 字段优先使用 JIRA description，若 description 有内容则 summary 不会被搜索到；现在 summary 作为独立字段参与搜索
- **搜索覆盖范围**：bugId, description, summary, domain, owner, status, severity, rootCause + components + labels

JIRA Dashboard 一键清空 (v5.3.3)：
- **一键清空按钮**：控制栏新增红色「🗑️ 一键清空」按钮，与「同步JIRA数据」并排显示
- **清空范围**：清空 Dashboard 所有 Bug 数据、KPI 卡片、图表、Bug 明细表格、趋势图、搜索结果
- **重置操作**：重置项目选择器、自动刷新定时器、搜索输入框
- **安全确认**：点击后弹出确认弹窗，防止误操作
- **按钮样式**：新增 `.clear-btn` CSS 样式，与 sync-btn 高度一致，红色背景 + hover 深色过渡

---

### v5.3.2 (2026-05-26)
**关键字搜索增强 — 新增 summary 和 rootCause 字段搜索**

- **搜索字段扩展**：关键字搜索新增 `summary`（JIRA标题）和 `rootCause`（根因）两个搜索字段
- **问题修复**：修复搜索不到 Bug 的问题 — 之前 `description` 字段优先使用 JIRA description，若 description 有内容则 summary 不会被搜索到；现在 summary 作为独立字段参与搜索
- **搜索覆盖范围**：bugId, description, summary, domain, owner, status, severity, rootCause + components + labels

---

### v5.3.1 (2026-05-26)
**Bringup准出标准全通过提示 — 当所有标准Pass时显示成功Banner**

- **成功横幅**：Bringup准出标准表格下方新增绿色渐变成功横幅，当所有标准 Sign-off status 均为 Pass 时自动显示
- **项目名称展示**：横幅内容动态显示当前项目名称，格式为「🎉 xxx项目顺利 Bringup 成功！」
- **实时联动**：每次状态变更后自动检测是否全部通过，未全部通过时横幅自动隐藏
- **视觉效果**：绿色渐变背景 + 呼吸灯动画，醒目且美观

---

### v5.3 (2026-05-20)
**关键字快速搜索功能 — 全局搜索 + 实时匹配 + 高亮展示**

- **关键字搜索卡片**：JIRA Dashboard 页面顶部新增「🔎 关键字搜索」卡片（绿色渐变），与快速诊断并排显示
- **全字段搜索**：在所有已加载 Bug 中搜索关键字，匹配字段包括 Bug Key、描述、Domain、负责人、状态、严重性、Components、Labels
- **实时搜索**：输入时自动触发搜索（300ms 防抖），也可回车或点击按钮触发
- **自动同步**：未加载数据时自动同步 JIRA 数据，同步完成后自动执行搜索
- **相关性排序**：精确 Key 匹配 > Key 前缀匹配 > 未关闭 Bug 优先 > 其他
- **高亮展示**：匹配文字黄色高亮，结果面板显示 Key、状态、严重性、描述、负责人、Domain、日期
- **一键操作**：每条结果可直接跳转 JIRA 链接，或点击「🔍 诊断」按钮进行 AI 诊断
- **安全渲染**：搜索结果使用 `escapeHtml` 防止 XSS 攻击

---

### v5.2.2 (2026-05-18)
**智能诊断匹配引擎深度优化 — 10维度评分体系重构 + 显式引用降级 + 维度防垄断**

- **显式引用降级 (Dim10)**：
  - 移除旧的 `90 基础分` 机制，防止被评论区引用的 Bug 分数虚高
  - 新增 `Dim10` 维度（+20分），作为独立信号参与统一累加
  - 引用不再是绝对碾压，必须结合内容匹配度才能排到前面
- **评分维度防垄断 (Dimension Caps)**：
  - `Dim1` (标题匹配) 新增硬上限 **32分**（原无上限，8个关键词可拿 64分）
  - `Dim2` (描述匹配) 新增硬上限 **24分**（防止长文本描述过度得分）
  - 确保没有任何单一维度可以直接垄断总分
- **QueryBonus 降权与去重**：
  - 所有 JQL 查询奖励分 (queryBonus) 全面下调：`10→6, 8→5, 6→4, 5→3, 3→2, 7→4`
  - 避免“命中精确查询”与“内容匹配 (Dim1/Dim2)”双重计分导致的分数膨胀
- **词表精简与阈值优化**：
  - `Dim5` (错误签名) 移除 `rc` 和 `endpoint` 等过于通用的词，减少误判加分
  - `Dim9` (覆盖率奖励) 阈值从 `关键词≤8` 放宽至 `≤15`（图片关键词多时覆盖率加成依然生效）
- **调试与可观测性**：
  - `scoreBugRelevance` 增加全维度明细日志，方便排查分数来源
  - 统一采用 `min(raw_score, 100)` 的截断制评分模型，保留充分的排序区分度

### v5.2 (2026-05-18)
**快速诊断入口 & 元数据增强 & 图片识别 & 弹窗修复**

- **快速诊断入口 (Quick Diagnosis)**：
  - JIRA Dashboard 页面顶部新增「⚡ 快速诊断」卡片
  - 直接输入任意 JIRA Bug Key 即可进行 AI 诊断，无需先同步项目数据
  - 后端自动从 JIRA 拉取 Bug 详情（描述、评论、附件、元数据）
  - 支持回车键快速触发诊断
- **元数据增强 (Metadata Enhancement)**：
  - 智能诊断时自动注入 JIRA 元数据：`rootCause`（根因分析）、`components`（组件）、`labels`（标签）
  - LLM 利用完整元数据进行更精准的诊断分析
- **图片识别 (Image Recognition)**：
  - JIRA Bug 附件截图自动调用 VLM (`qwen3.6-plus`) 进行视觉分析
  - 支持识别 LTSSM 状态机日志、示波器波形、寄存器 dump、终端 log 等技术截图
  - 分析结果结构化存储（类型、摘要、关键数据、关键词），24 小时缓存
  - 诊断弹窗新增「📷 截图分析」手风琴区域，展示源 Bug 和相关 Bug 的截图分析结果
  - 未缓存截图在诊断时实时分析，已缓存截图直接加载
  - 截图分析数据同时注入到相似 Bug 检索和 LLM 诊断 prompt 中
- **关键 Bug 修复 (Critical Fixes)**：
  - **弹窗不显示**: `diag-modal` 原先被嵌套在 `display:none` 的 `bug-table-section` 内部，导致无论如何设置 `display:flex` 都被父元素隐藏。已移至 `container` 直接子元素，独立于表格显示状态
  - **已关闭 Bug 显示错误区块**: `diagnoseByKey()` 未将 `bug_status` 传给前端，导致 closed/rejected 的 Bug 也显示"建议操作"而非"诊断结论"。后端响应新增 `bug_status` 字段，前端正确切换显示区块
  - **auto-fetch 字段缺失**: 后端自动获取 JIRA 数据时只提取了 comments/description/attachments，遗漏了 `status`、`summary`、`components`、`labels`、`rootCause`，导致诊断质量下降和状态判断失败

---

### v5.1.1 (2026-05-15)
**LLM 身份定义增强 — 新增"芯片硬件测试调试专家"角色**

- `SYSTEM_PROMPT`（开放 Bug 诊断）和 `CLOSED_BUG_PROMPT`（已关闭 Bug 结论）的身份定义从"GPU芯片Bring-up调试专家"扩展为"GPU芯片Bring-up调试专家和芯片硬件测试调试专家"
- 目的：增强 LLM 在硬件层面（示波器波形、信号完整性、电源完整性、PCB 走线、时钟抖动等）的分析能力

---

### v5.1 (2026-05-15)
**匹配度评分引擎优化 — 6项核心修复提升准确率与公平性**

#### 核心改动概述
v5.1 聚焦于相关历史 Bug 匹配度评分引擎的底层逻辑优化，修复了 6 个导致分数不准确、不公平的缺陷，使评分更真实反映文本相似度。

#### 1. 修复评分函数崩溃缺陷（`descLower` 未定义）
**问题**：`scoreBugRelevance()` 函数中 `descLower` 变量在第 1581 行被使用但从未声明，导致每次评分抛出 `ReferenceError`，异常被 Promise 链 catch 捕获后返回空数组，前端显示 "0 related bugs"。
**修复**：在函数开头补充 `var descLower = (bug.description || '').toLowerCase();`。
**影响**：修复后相关历史 Bug 列表恢复正常显示。

#### 2. 新增词边界检查（防止子串误匹配）
**问题**：原 `indexOf` 子串匹配导致误判。例如关键词 "voltage" 会匹配到 "voltageRegulator"，"time" 会匹配到 "sometimes"。
**修复**：新增 `hasWordBoundary(text, kw)` 函数，使用正则表达式 `(^|[^a-z0-9])keyword($|[^a-z0-9])` 进行词边界匹配。仅当关键词前后为单词边界（字符串首尾或非字母数字字符）时才视为匹配。短关键词（< 3 字符）仍使用 `indexOf` 以保证性能。
**影响范围**：Dim1（标题）、Dim2（描述）、Dim3（评论）、Dim9（覆盖率）全部改用词边界检查。
**示例**：
- 修复前：`"voltageRegulator".indexOf("voltage")` → 匹配（误判）
- 修复后：`hasWordBoundary("voltageRegulator", "voltage")` → 不匹配
- 修复后：`hasWordBoundary("the voltage is unstable", "voltage")` → 匹配（正确）

#### 3. 修复 queryBonus 被覆盖问题
**问题**：当候选 Bug 被多个 JQL 查询同时命中时，`b.queryBonus = q.bonus` 会被后执行的查询覆盖。例如先被 Query 1 命中（+10 bonus），后被 Query 3 命中（+3 bonus），最终只保留 +3。
**修复**：改为取最大值逻辑：`if (b.queryBonus === undefined || q.bonus > b.queryBonus) { b.queryBonus = q.bonus; }`。
**影响**：候选 Bug 保留最高查询 bonus，不再因查询执行顺序丢失高分。

#### 4. Dim3 评论匹配加入 Primary 关键词
**问题**：Dim3（评论关键词匹配）只匹配 Secondary 关键词（如 fail, error, hang），忽略了评论中经常出现的 Primary 硬件关键词（如 "这个和BRxxx一样是voltage问题"）。
**修复**：Primary 和 Secondary 关键词都参与评论匹配，各 +2 分/词，上限从 12 提升至 16。
**影响**：评论中包含关键硬件术语的候选 Bug 能获得更高匹配度。

#### 5. Dim5 错误签名列表精简
**问题**：原错误签名列表包含大量通用技术词汇（`config`、`configuration`、`detect`、`enumeration`、`gen1-4`、`lane 0/1`、`phy`），几乎任何技术文档都会出现这些词，导致大量误匹配。
**修复**：移除通用词，只保留 GPU/PCIe 链路状态特定术语：
- 保留：`link down`、`link training`、`l0s`、`l1`、`ltssm`、`serdes`、`retimer`、`re-driver`、`rc`、`root complex`、`endpoint`
- 移除：`gen1-4`、`lane 0/1`、`phy`、`detect`、`config`、`configuration`、`enumeration`
**影响**：Dim5 分数更准确地反映 GPU/PCIe 特定错误共现，减少噪声。

#### 6. Dim9 覆盖率奖励重构
**问题**：原 Dim9 采用固定阈值（100%: +20, 75%: +12, 50%: +6），导致 2 个关键词的源 Bug 只需 2 词全中即可拿 +20，而 6 个关键词的源 Bug 需要 6 词全中才能拿 +20，对多关键词场景不公平。
**修复**：改为 `matchedCount × 4 + 覆盖率额外加成` 的动态计分：
- 基础分：每个匹配的关键词 +4 分（鼓励多词匹配）
- 100% 覆盖率额外 +8 分
- 75%+ 覆盖率额外 +4 分
- 上限 30 分
- 匹配阈值从 6 词扩展至 8 词
- 同样使用 `hasWordBoundary` 词边界检查
**影响**：绝对匹配数量优先，4 词全中 (4×4+8=24) 显著高于 2 词全中 (2×4+8=16)，评分更公平。

#### 匹配度评分引擎总览（v5.1）

| 维度 | 内容 | 权重 | 检查方式 |
|------|------|------|----------|
|| **Dim1** | 标题匹配 | pri +8/词, sec +3/词，上限32 | 词边界 ✅ |
|| **Dim2** | 描述匹配 | pri +4/词, sec +3/词，上限24 | 词边界 ✅ |
|| **Dim3** | 评论匹配 | pri +2/词, sec +2/词，上限16 | 词边界 ✅ |
|| **Dim4** | 元数据重叠 | 比例 ×8，最高8 | 模糊匹配 |
|| **Dim5** | 错误签名共现 | 每词 +5，最高15 | 子串匹配（精简词表，移除通用词） |
|| **Dim6** | 图片类型匹配 | 最高10 | VLM 结构化数据 |
|| **Dim7** | 图片关键词重叠 | 最高10 | VLM 结构化数据 |
|| **Dim9** | 覆盖率奖励 | matched×4 + 覆盖率加成，上限30 | 词边界 ✅（关键词≤15时生效） |
|| **Dim10** | 显式引用加成 | Bug被源Bug评论/描述中直接提及，+20 | 正则提取Bug Key |
|| **Dim8** | 时间奖励 | <30天: +5, <90天: +3 | — |
|| **queryBonus** | 搜索查询加成 | 取多查询最大值 +2~+6 | — |

**最终分数** = min(Dim1 + Dim2 + Dim3 + Dim4 + Dim5 + Dim6 + Dim7 + Dim9 + Dim10 + Dim8 + queryBonus, 100)

**v5.2 优化说明**：
- Dim1/Dim2 加硬上限，防止单一维度垄断分数
- queryBonus 从 3~10 降权至 2~6（Dim1 已测内容匹配，不应双重计分）
- Dim5 精简词表，移除 `rc`、`endpoint` 等通用词
- Dim9 覆盖率阈值从 8 放宽至 15（图片关键词多时仍生效）

#### 文件改动
- `routes/jira.js`: 新增 `hasWordBoundary()` 函数，修复 `descLower` 未定义，Dim1/2/3/9 改用词边界，queryBonus 取最大值，Dim5 精简词表，Dim9 重构计分逻辑

---

### v5.0 (2026-05-14)
**智能诊断全面重构 — 语义匹配度引擎升级 + 三断裂点修复 + 前端截图分析展示**

#### 核心改动概述
v5.0 是对智能诊断系统的全面重构，修复了图片识别与元数据增强之间的三个逻辑断裂点，重构评分维度从9个合并为7个（满分100分），新增前端截图分析手风琴展示区域。

#### 1. 匹配度评分引擎重构（7维度，100分）
| 维度 | 权重 | 说明 |
|------|------|------|
| **Dim1** | **51分** | 全文关键词+元数据匹配（5个子部分） |
| Dim2 | 11分 | 问题模式重叠（正则匹配 init.*timeout 等） |
| Dim3 | 7分 | N-gram摘要重叠（标题2-3词短语） |
| Dim4 | 7分 | Jaccard描述相似度（词汇集合交集/并集） |
| Dim5 | 9分 | 错误术语共现（link down, gen3, ltssm 等） |
| Dim6 | 5分 | 图片类型匹配（VLM识别的ltssm_log/oscilloscope等） |
| Dim7 | 10分 | 图片关键词重叠（VLM从图片提取的术语重叠） |

**Dim1 子维度拆分：**
- Part 1a: 标题关键词匹配 (20分)
- Part 1b: 主关键词标题加成 (8分)
- Part 1c: 描述关键词匹配 (11分)
- Part 1d: 评论关键词匹配 (7分)
- Part 1e: 元数据 components/labels 匹配 (5分)

**权重分布：** 文本关键词(Dim1)=51% + 语义分析(Dim2-5)=34% + 图片(Dim6-7)=15%

#### 2. 三个逻辑断裂点修复

**断裂1：元数据参与关键词提取**
- `extractKeywords()` 新增 `components` 和 `labels` 参数
- components（如"PCIe", "I2C", "Clock"）加入 primary 关键词
- labels（如"voltage_issue", "hang"）加入 secondary 关键词
- 效果：JIRA查询不再只依赖description文本，元数据直接参与检索

**断裂2：图片关键词参与JIRA查询**
- Phase 1图片分析后，从VLM结构化结果中提取 keywords
- 图片关键词（如"ltssm", "gen3", "link training"）加入 keywordGroups
- 自动识别硬件术语（含pcie/i2c/spi/gpio/phy/serdes/ltssm等20+指示词）
- 效果：文本不匹配但图片相关的Bug也能被检索到
- 日志：`[ImageKeywords] Extracted 12 keywords from source images: ltssm, gen3, link training, ...`

**断裂3：元数据匹配纳入评分维度**
- components/labels 匹配从独立维度合并到Dim1 Part 1e（5分）
- 支持模糊匹配（子串匹配、大小写不敏感）
- 候选Bug通过 `fetchJiraBugsWithDetails` 正确获取 labels/components 字段

#### 3. Phase 2 阈值修复
- 移除 `score >= 60` 触发条件，改为对所有Top候选进行图片分析
- 修复前：所有候选分数19-31分，Phase 2永远不会触发
- 修复后：所有Top 8候选的未缓存图片都被VLM实时分析并重新打分
- 日志变化：`Phase 2 - High-score candidate` → `Phase 2 - Top candidate`

#### 4. 图片结构化数据保留（vision-analysis.js）
- 缓存从 `{summary: "字符串", timestamp}` 升级为完整结构：
  ```json
  {
    "summary": "一句话概括",
    "type": "ltssm_log|oscilloscope|register_dump|terminal_log|diagram|other",
    "key_data": ["关键数据1", "关键数据2"],
    "technical_details": "详细技术描述",
    "keywords": ["技术术语1", "技术术语2"],
    "timestamp": 1234567890
  }
  ```
- 新增 `analyzeImageFull()` 返回完整结构对象
- 新增 `getCachedImageAnalysis()` 供下游获取结构化数据
- 向后兼容：`analyzeImage()` 仍返回字符串summary

#### 5. 前端截图分析展示（手风琴UI）
- HTML：新增 `#diag-screenshot-section` 区域
- CSS：30+新样式（accordion、grid卡片、badge标签、类型颜色编码）
- JS功能：
  - 源Bug截图手风琴组（紫色"已分析X张" + 橙色"待分析X张" badge）
  - 每个相关Bug独立手风琴组（绿色badge）
  - 卡片显示：类型标签（颜色编码）+ 摘要 + 关键数据 + 关键词标签
  - 展开/收起交互动画（箭头旋转）
  - 待分析图片显示"查看原图"链接

#### 6. 相关Bug匹配度显示恢复
- 恢复 v4.4-v4.5 的匹配度显示功能（之前意外丢失）
- 显示格式：`[匹配度%] | [Key链接] | [标题]`
- 匹配度颜色：≥80绿色，60-79黄色，<60红色
- CSS恢复：`.related-bug-item`（flex布局）和 `.related-bug-score` 样式

#### 文件改动统计
- `routes/jira.js`: +321行（评分引擎重构、断裂修复、Phase2修复）
- `public/js/jira-dashboard.js`: +476行（手风琴UI、匹配度恢复、截图渲染）
- `public/css/jira-dashboard.css`: +343行（accordion、grid card、badge样式）
- `lib/vision-analysis.js`: +91行（结构化数据、getCachedImageAnalysis）
- `lib/diagnosis.js`: +46行（结构化图片数据传递）
- `public/jira-dashboard.html`: +24行（截图分析区域、相关Bug区域）

---

### v4.8 (2026-05-09)
**图片识别 + 智能诊断融合 — 四阶段架构（按需分析 + 预计算）**

#### 核心架构：按需分析 + 预计算组合策略
不再盲目分析所有 JIRA Bug 截图，建立动态按需分析机制，确保只在对匹配度真正有影响的地方进行 VLM 图片分析。

**Phase 1 — 源 Bug 实时分析（诊断触发时）**
- 用户点击"智能诊断"时，自动下载并识别当前 Bug 的所有未缓存截图
- 调用 DashScope qwen-vl（qwen3.6-plus）进行视觉分析
- 分析结果注入诊断 prompt，让 LLM 看到完整上下文（不仅是文字描述）
- 耗时约 30-60 秒（异步进行，先返回文字诊断，截图结果稍后更新）

**Phase 2 — 跨项目搜索与候选筛选（图片增强匹配度）**
- 后端通过 JIRA API 搜索历史 Bug（最多 8 个候选者）
- 文本粗筛后，对排名前列的高匹配度候选者（评分 >= 60）进行图片增强：
  - **有缓存**：提取图片关键信息追加到描述，重新打分
  - **无缓存**：实时调用 VLM 分析截图，提取关键信息后参与打分
- 目的：文本匹配一般但截图证据高度匹配的 Bug 能大幅提升分数（如 60 -> 90）

**Phase 3 — LLM 深度诊断（高置信度）**
- 将源 Bug（含截图分析）和 Top 历史 Bug（含截图分析）一起发送给 LLM
- LLM 对比分析根因差异，极大提高诊断置信度，避免"张冠李戴"
- System Prompt 新增第 7 条要求：深度利用图片证据验证假设

**Phase 4 — 后台异步补全（Cron Job）**
- 新增 `auto-analyze.js` 定时分析脚本，每 2 小时扫描最近更新的 Bug
- 分析截图写入 `~/.hermes/gpu-tracker/image-cache/analysis-cache.json` 缓存
- 为未来诊断做"预热"，确保下次用户诊断时截图已分析，秒级响应

#### 后端改动 (routes/jira.js)
- **新增图片缓存模块**：`loadImageCache()`, `getCachedImageAnalysis()`, `urlHash()`
- **截图 URL 提取**：支持从附件和评论（`!image-xxx.png!` 格式）提取图片 URL
- **Phase 1 实时分析**：诊断时分析源 Bug 未缓存截图，注入 description
- **Phase 2 高评分候选分析**：`forEach` 改为 `Promise.all` 异步分析模式，对评分 >= 60 的候选强制分析
- **图片重打分**：分析完成后用图片文本重新计算匹配度
- **JIRA 查询新增 attachment 字段**：获取附件信息用于图片分析

#### VLM 图片分析模块 (lib/vision-analysis.js)
- 完整的图片分析管道：下载 -> resize（Pillow 压缩到 1200px） -> 调用 DashScope API -> 解析结果
- 支持 MIME 类型：PNG, JPEG, JPG, WebP
- 内置 24 小时内存缓存
- 并发控制（最多 3 个并行分析任务）
- System Prompt：GPU Bring-up 调试专家视角，识别 LTSSM/示波器/寄存器 dump/终端 log/架构图
- 输出结构化数据：type, summary, key_data, technical_details, keywords

#### 定时分析脚本 (lib/auto-analyze.js)
- 命令行用法：`node lib/auto-analyze.js [--bug-keys KEY1,KEY2,...]`
- 扫描 JIRA 最近更新的 Bug，下载附件图片
- 通过 Pillow resize_image.py 压缩（max 1200px, 80% quality）减少 token 消耗
- 分析结果写入 JSON 缓存文件
- 支持指定 bug keys 定向分析

#### 前端改动 (jira-dashboard.html + js + css)
- **截图分析区域**：诊断弹窗新增 `#diag-screenshot-section`，手风琴折叠卡片 UI
- **手风琴交互**：可展开/收起，显示当前 Bug 和高匹配度相关 Bug 的截图分析
- **图片状态标签**：
  - 紫色 "已分析 X 张" 标签（`badge-source` / `badge-related`）
  - 橙色 "待分析" 斜体标签（`related-bug-image-pending`）
- **可展开详情**：点击 "查看截图分析" 按钮展开网格卡片，显示每张截图的 AI 提取内容
- **CSS 新增 150+ 行**：accordion、grid card、badge 样式

---

### v4.5 (2026-04-28)
**智能诊断全面增强 + Dashboard 图表与列表优化**

#### 智能诊断 (Bug AI Diagnosis)
- **评论中的显式引用自动提取**：后端自动获取当前 Bug 的所有评论，从评论中提取显式引用的 JIRA Key，即使该 Bug 不在 `statusCategory = Done` 状态也能被检索到
- **评分归一化到 100 分**：重构成 8 维度评分体系，总分严格 0-100：
  - 标题关键词匹配（20分）+ 主关键词加成（10分）
  - 描述关键词匹配（15分）+ 评论关键词匹配（10分）
  - 问题模式重叠（15分）+ N-gram 摘要重叠（10分）
  - Jaccard 描述相似度（10分）+ 错误术语共现（10分）
  - 同芯片家族加成（5分）
- **评分分档**：显式引用 Bug 基础 90 分 + 内容加分（90-100 分）；关键词匹配 Bug 上限 85 分
- **显示格式优化**：相关 Bug 列表改为表头+数据行格式：`[匹配度%] | [Key 链接] | [标题]`
  - 匹配度带颜色：≥80 绿色，60-80 黄色，<60 红色
  - Bug Key 可点击跳转 JIRA
  - 标题自适应宽度，超出省略号
- **诊断弹窗优化**：关闭按钮改为「返回」文字；修复 `null reference` 报错，所有 DOM 操作增加空值检查
- **Bug 描述映射修复**：相关 Bug 的 `summary` 字段优先使用 JIRA 标题而非描述内容

#### JIRA Dashboard 图表优化
- **柱状图数字标签**：Bug 严重性分布和未关闭 Bug 年龄分布柱状图顶部显示数值，使用自定义 `barDataLabelPlugin` 渲染（Chart.js `afterDatasetsDraw` 钩子）
- **Y 轴自适应 padding**：添加 `suggestedMax: max + 2`，防止高柱子数字标签被截断
- **历史趋势移除**：删除历史趋势图（HTML/JS/CSS），简化页面布局
- **诊断弹窗返回按钮**：`u00d7` 改为「返回」

#### Bug 明细列表
- **第二列改为标题**：从 `bug.description` 改为 `bug.summary`，表头从「描述」改为「标题」

---

### v4.4 (2026-04-27)
**Bug 智能诊断增强 - 跨项目类似 Bug 检索**

- **跨项目 Bug 自动检索**：
  - 根据 Bug 描述自动提取硬件关键词（PCIE/PHY/I2C/GPIO/Clock 等）和错误模式（fail/timeout/hang 等）
  - 通过 JIRA API 搜索其他项目中类似 Bug（排除当前项目）
  - 最多返回 3 个最相关的历史 Bug，包含标题、状态、描述、最近评论
- **LLM 综合分析**：
  - 将当前 Bug 描述 + 评论 + 日志 + 跨项目历史 Bug 一起发送给 qwen3.6-plus
  - LLM 参考历史解决方案，给出更有针对性的调试建议
  - 诊断结果新增"相关历史Bug"区域，显示检索到的跨项目 Bug，点击可跳转 JIRA
- **超时优化**：LLM 请求超时从 60s 提升到 120s

---

### v4.3 (2026-04-27)
**Bug 智能诊断 - 基于 Bailian LLM 的 Bug 自动分析**

- 新增"智能诊断"按钮（🔍），点击后自动分析 Bug 并给出调试建议
- 分析内容：问题摘要、可能原因、建议操作、需要收集的数据、置信度
- 使用 qwen3.6-plus 模型，24 小时缓存避免重复调用
- 诊断弹窗支持查看完整分析结果

---

### v4.2 (2026-04-27)
**JIRA Bug Dashboard - 图表增强**

- **饼图/环形图标签增强**：
  - 扇区内部显示状态名 + 百分比，两行居中排列
  - 标签字号根据环形宽度自适应，避免文字重叠
  - Domain 图改为 doughnut 类型 (cutout 45%)，与状态图风格统一
- **趋势图数据标签**：折线图每个数据点上方显示具体数值（0 值不显示）
- **趋势图时间轴缩放/拖动**：
  - 鼠标滚轮缩放横轴时间范围
  - 鼠标拖拽左右平移
  - 支持触屏手势
  - 新增「重置缩放」按钮一键恢复默认视图
  - 依赖：hammerjs + chartjs-plugin-zoom@2.2.0

---

### v4.0 (2026-04-27)
**JIRA Bug Dashboard - 独立 Bug 统计分析可视化页面**

- **JIRA Bug Dashboard 独立页面** (`/jira-dashboard.html`)：一键从主页进入，完整的 Bug 统计分析可视化
- **7 个 KPI 指标卡片**：总 Bug 数、未关闭、已关闭、今日新增、本周关闭、平均修复天数、超期未关闭 (>14天)
- **6 种可视化图表**（Chart.js）：
  - Bug 状态分布（环形图）：Open / Triage / Implement / Closed / Rejected 占比
  - Bug 严重性分布（柱状图）：Highest / High / Medium / Low / Lowest
  - Bug 趋势（折线图）：每日新增 vs 每日关闭趋势线
  - 按负责人分布（水平条形图）：识别工作负载
  - 按 Domain 分布（饼图）：按 JIRA Label 分类
  - Bug 年龄分布（柱象图）：未关闭 Bug 的存在天数分布（0-3天 / 3-7天 / 7-14天 / 14-30天 / 30天+）
- **历史趋势图**：缓存每日快照数据，展示长期的未关闭/已关闭变化趋势
- **Bug 明细列表**：可排序、可筛选、点击 Key 直接跳转 JIRA、超期 Bug 红色高亮
- **项目多选**：支持单选或多项目对比模式
- **自动刷新**：可选 5 / 15 / 30 分钟间隔自动拉取最新数据
- **Bug 明细默认隐藏已关闭**：增加"显示已关闭"复选框

**后端新增 API**：
- `POST /api/data/jira-dashboard`：聚合查询，返回 stats + charts + bugs 数组，自动缓存快照到 `data/jira-cache/`
- `GET /api/data/jira-dashboard-history/:project`：返回历史快照数据用于趋势分析

**新增文件**：`public/jira-dashboard.html`、`public/css/jira-dashboard.css`、`public/js/jira-dashboard.js`

**其他改动**：
- 主页新增 "JIRA Bug Dashboard" 入口链接
- 所有 fetch 调用添加 `credentials: 'same-origin'` 修复认证问题
- 修复错误显示：同时检查 `data.error` 和 `data.message` 字段

---

### v3.3 (2026-04-20)
**JIRA Bug 集成导入 + 一键同步状态**

- **JIRA REST API 集成**: 新增 `routes/jira.js` 独立路由模块，支持从 JIRA Server / Data Center / Cloud 自动拉取 Bug 数据
- **三种认证方式**: 
  - PAT (Bearer Token) — JIRA Server/Data Center 推荐
  - Cloud Auth (Email + API Token) — JIRA Cloud
  - Basic Auth (Username + Password) — JIRA Server
- **JIRA 项目选择器**: 前端新增 Modal 弹窗，动态获取项目列表（Key + 名称 + 负责人），支持搜索过滤
- **字段智能映射**:
  - 优先级映射: blocker→highest, major→high, normal/medium→medium, low→low, trivial→lowest
  - 状态映射:
    - Opened / Open / New / To Do → **open**
    - Triaged / Review / Test / Verify / QA / 开发中 / In Progress → **triage**
    - Implemented → **implement**
    - Closed / Done / Resolved → **closed**
    - Reject / Won't Fix → **rejected**
- **可选项**: 支持选择是否包含已关闭的 Bug（默认仅 Open/Triage/Implement 中）
- **一键同步状态**: 新增「同步JIRA状态」按钮，一键从 JIRA 批量拉取所有已导入 Bug 的最新状态和负责人，自动更新本地数据
- **Bug 智能合并**: 按 Bug ID 自动匹配 — 已有 Bug 更新字段，新 Bug 追加，避免重复
- **导入预览**: 导入前展示前 5 条 Bug 预览和统计信息，需用户确认后才执行
- **清空 Bug 功能**: 新增一键清空所有 Bug 数据按钮，双重确认防误操作
- **配置管理**: `lib/jiraConfig.js` 统一配置（baseUrl、认证、JQL、字段、maxResults），支持环境变量注入
- **安全**: JIRA PAT 不再硬编码，通过 `JIRA_PAT` 和 `JIRA_BASE_URL` 环境变量配置

---

### v3.0 (2026-04-16)
**工程化重构与文档完善**

- **JSDoc 文档化**: `lib/` 目录下所有模块（backup, dataStore, fileLock, logger, projects, sessions, users, validation）添加完整 JSDoc 注释，提升代码可读性与维护性。
- **API 文档**: 新增 `API.md`，详细记录所有 REST 接口、数据模型及错误码。
- **冒烟测试**: 新增 `smoke_test.sh` 脚本，自动化验证前端加载、API 健康及数据完整性。
- **Bug 管理优化**:
    - 默认隐藏 `closed` 和 `rejected` Bug，保持列表整洁。
    - 新增筛选复选框，支持查看历史 Bug。
    - `closed/rejected` 行置底并深灰色显示。
- **批量导入增强**:
    - CSV 导入支持按 Bug ID 自动更新，避免重复。
    - 支持多种状态映射 (`opened`, `triaged`, `开发中` 等)。
    - 支持报告日期字段导入。

---

### v2.58 (2026-04-16)
**Bug跟踪优化：默认隐藏Closed/Rejected，筛选修复**

- **默认折叠**：列表默认隐藏状态为 `closed` 和 `rejected` 的Bug，保持页面整洁。
- **智能筛选**：
    - 在状态筛选器中明确选择 `Closed` 或 `Rejected` 时，会正确显示对应Bug。
    - 勾选"显示已关闭/已拒绝Bug"复选框可查看历史Bug。
    - 修复了筛选器失效的问题。

---

### v2.56 (2026-04-16)
**Bug表格UI优化：Closed/Rejected行置底并深灰色显示**

- **自动排序**：默认将状态为 `closed` 和 `rejected` 的Bug自动排序至列表最后。
- **视觉区分**：已关闭的Bug行使用深灰色背景 (`#cccccc`) 和深灰色文字 (`#444444`)，边框同步加深，便于区分活跃Bug。
- **状态映射**：Bug导入功能增强，支持 `opened`, `triaged`, `implemented`, `开发中` 等状态自动映射。
- **Bug导入**：CSV批量导入支持按Bug ID自动更新已有记录，不再重复创建。

---

### v2.55 (2026-04-16)
**Bug批量导入增强：支持按Bug ID自动更新，支持多种状态导入**

- **自动去重**：导入时自动检测已存在的Bug ID
- **智能更新**：已存在的Bug将自动更新所有字段（描述、状态、负责人等），不再创建重复记录
- **导入统计**：完成后显示"新增X条，更新Y条"的详细统计
- **状态兼容**：支持 `open`, `opened`, `triage`, `triaged`, `implement`, `implemented`, `开发中`, `closed`, `rejected` 等多种状态自动映射
- **字段顺序调整**：报告日期移至状态字段之后

---

### v2.53 (2026-04-16)
**Bug批量导入：CSV格式批量上传Bug**

本次版本为Bug跟踪模块增加了CSV批量导入功能，与Domain和BU准出标准的导入方式保持一致。

#### 新增功能: Bug CSV批量导入

- **入口**: Bug跟踪区域的"添加Bug"按钮旁新增"CSV批量导入"按钮
- **CSV格式**: `Bug ID, Domain, 描述, 严重性, 状态, 负责人`
  - 必填字段: Bug ID、Domain、描述
  - 可选字段: 严重性(默认medium)、状态(默认open)、负责人(默认从Domain表格自动匹配，否则TBD)
  - 支持GBK/GB2312编码（Windows Excel导出）
- **功能**:
  - 下载CSV模板按钮
  - 文件预览（前10行）
  - 自动跳过无效行（缺少必填字段）
  - 严重性自动校验（仅接受highest/high/medium/low/lowest，无效值回退到medium）
  - 状态自动校验（仅接受open/triage/implement/closed/rejected，无效值回退到open）
  - 自动从Domain表格匹配负责人
  - 支持"清除现有Bug数据"选项
  - 报告日期自动设置为今天

#### 改动文件

| 文件 | 改动 |
|---|---|
| `public/index.html` | 新增Bug CSV导入按钮、Bug导入弹窗HTML |
| `public/js/import.js` | 新增 `downloadBugTemplate()`, `showBugImportModal()`, `closeBugImportModal()`, `previewBugFile()`, `importBugsFromCSV()` |

#### CSV模板示例

```csv
Bug ID,Domain,描述,严重性,状态,报告日期,负责人
DEMO-B-77,PCIe接口 (PCIe Interface),PCIe链路训练失败，卡在Gen1,High,open,2026-04-15,张三
DEMO-B-78,HBM,HBM初始化报错ECC failure,Highest,open,2026-04-16,李四
DEMO-B-79,FW,Bootrom启动超时,Medium,open,,王五
```

---

### v2.52 (2026-04-16)
**权限控制与数据持久化修复**

本次版本修复了三个功能问题：未登录用户可见保存按钮、persistData异步保存不完整、以及CSS块级元素布局异常。

#### 修复1: 保存按钮权限控制

**问题**: 未登录用户（只读模式）可以看到并点击"保存数据"按钮，点击后显示令人困惑的"数据已保存到本地缓存"消息，但实际服务器保存失败。

**改动**: `public/index.html` 第354行
- 修改前: `<button class="save-btn" onclick="saveData()">保存数据</button>`
- 修改后: `<button class="save-btn user-only" onclick="saveData()">保存数据</button>`

未登录用户不再看到保存按钮，权限逻辑与其他操作按钮保持一致。

#### 修复2: persistData() 异步保存

**问题**: `persistData()` 调用 `saveDataToAPI()` 时未使用 `await`，属于 "fire-and-forget" 模式。如果API保存失败，用户只看到localStorage保存成功提示，不知道服务器保存失败。

**改动**: `public/js/utils.js` 第74-77行
- 修改前: `function persistData() { saveToLocalStorage(App.data); saveDataToAPI(); }`
- 修改后: `async function persistData() { saveToLocalStorage(App.data); await saveDataToAPI(); }`

现在数据保存会等待API响应完成，与 `saveData()` 函数行为一致。

#### 修复3: CSS块级元素布局修复

**问题**: `.CHANGE_ME-only.visible` 和 `.user-only.visible` 使用 `display: inline-block`，导致 `div` 元素（如用户管理弹窗中的"添加新用户"区域）显示为行内元素，布局异常。

**改动**: `public/css/header.css` 新增块级元素规则
```css
div.CHANGE_ME-only.visible,
section.CHANGE_ME-only.visible,
div.user-only.visible,
section.user-only.visible {
    display: block;
}
```

块级元素（div/section）在显示时保持正确的块级布局。

---

### v2.51 (2026-04-15)
**XSS防护强化：消除所有innerHTML动态渲染**

本次版本进一步收紧前端XSS防护，将最后两个使用innerHTML动态渲染的代码段改为纯DOM API实现，彻底消除用户数据通过innerHTML渲染的风险。

#### 改动1: auth.js -- loadUserList() 重构为DOM API

**改动前**: `loadUserList()` 使用字符串拼接构建整个用户管理表格HTML，包含内联 `onclick` handler：
```javascript
var html = '<table>...';
html += '<button onclick="showEditUserModal(\'' + escapeHtml(user.username) + '\', ...)">编辑</button>';
userListEl.innerHTML = html;
```

虽然使用了 `escapeHtml()` 转义，但字符串拼接 + 内联 `onclick` 仍是潜在的攻击面，特别是当转义逻辑遗漏或用户数据包含特殊字符时。

**改动后**: 全面使用 `document.createElement()` + `textContent` + `addEventListener` 构建：
```javascript
var editBtn = document.createElement('button');
editBtn.textContent = '编辑';
(function(u) {
    editBtn.addEventListener('click', function() {
        showEditUserModal(u.username, u.name, u.role);
    });
})(user);
```

具体改进：
- 表格每一行、每个单元格都通过 `createElement()` 创建
- 用户名、名称等用户数据通过 `textContent` 设置（不经过HTML解析器）
- 按钮事件通过 `addEventListener` + IIFE 闭包绑定，彻底消除内联 `onclick`
- 所有错误状态、空状态提示同样使用 DOM API 构建
- 保留 `innerHTML = ''` 仅用于清空容器内容（无数据渲染）

#### 改动2: daily-progress.js -- 空状态消息改为DOM API

**改动前**:
```javascript
container.innerHTML = '<p style="...">暂无每日进度记录</p>';
```

**改动后**:
```javascript
var emptyP = document.createElement('p');
emptyP.textContent = '暂无每日进度记录';
container.appendChild(emptyP);
```

#### 剩余innerHTML使用情况

代码中剩余的 `innerHTML` 调用全部符合安全规范：
- `auth.js` 第30/38/45行：`loginStatus.innerHTML` 仅将 `escapeHtml(App.currentUser)` 作为唯一动态值，其余为固定模板字符串
- `utils.js` `getTableBody()`: `innerHTML = ''` 仅用于清空表格体
- `daily-progress.js` 第52行：`container.innerHTML = ''` 仅用于清空容器

这些用例不涉及用户数据动态拼接，安全可控。

#### 安全收益

| 模块 | 改动前 | 改动后 |
|---|---|---|
| `loadUserList()` | innerHTML + escapeHtml + onclick拼接 | createElement + textContent + addEventListener |
| 空状态提示 | innerHTML拼接 | createElement + textContent |
| 用户数据渲染面 | 2处innerHTML | 0处（仅保留清空操作） |

---

### v2.5 (2026-04-15)
**独立项目URL路由：每个项目拥有专属网址**

本次版本实现了项目独立URL路由，每个项目可以通过专属URL直接访问，不再依赖项目切换器。

#### URL路由方案

| URL | 行为 |
|---|---|
| `http://host:<port>/` | 项目列表页，显示所有项目 + 切换器（管理员可创建/删除项目） |
| `http://host:<port>/demo-daily/` | 直接进入 GPU Bring Up 项目，隐藏切换器 |
| `http://host:<port>/project-demo/` | 直接进入项目二，隐藏切换器 |

#### 核心特性
- **直接URL访问**: 每个项目可通过 `/:projectId/` 直接访问，无需先登录再切换
- **独立视图**: 直接项目URL上隐藏项目切换器，专注单个项目内容
- **页面标题自动更新**: 页面标题自动包含当前项目名称（如 "GPU Bring Up - GPU Bring Up Tracker"）
- **返回项目列表**: 直接项目URL页面顶部显示 "← 返回项目列表" 链接
- **浏览器前进/后退**: 完整的 history.pushState 支持
- **向后兼容**: 保留 `/project/:id` 旧URL格式兼容

#### 技术实现

**Nginx SPA路由**
- `try_files $uri $uri/ =404` 改为 `try_files $uri $uri/ /index.html`
- 任何不存在的路径都回退到 index.html，由前端JS路由处理
- 静态资源（/css/, /js/）仍正常返回，不受影响

**前端路由改造** (`public/js/app.js`)
- `getProjectIdFromURL()`: 新增直接路径解析（`/demo-daily/`），保留 `/project/:id` 兼容
- `updateProjectURL()`: URL格式从 `/project/:id` 改为 `/:id/`
- 新增 `setProjectSwitcherVisibility()`: 控制项目切换器和返回链接的显示/隐藏
- `initProjects()`: 根据URL模式自动切换显示模式（列表页 vs 项目页）
- `switchProjectById()`: 切换时同步更新标题和切换器可见性
- 内置保留路径白名单（api, js, css, images, fonts），避免与静态资源冲突

**HTML改造** (`public/index.html`)
- 新增 "返回项目列表" 链接元素，默认隐藏，仅在直接项目URL上显示

**Bug修复** (`public/js/projects.js`)
- `switchProject()`、`createNewProject()`、`confirmDeleteProject()` 中补充缺失的 `updateProjectURL()` 调用，确保URL同步

---

### v2.4 (2026-04-15)
**CSV批量导入：Domain + BU准出标准**

本次版本新增CSV文件批量导入功能，支持Domain和BU准出标准两个模块的快速数据录入。

#### Domain CSV批量导入

- **入口**: Domain添加区域新增"CSV批量导入"按钮
- **CSV模板**: 两列 — `Domain名称`, `负责人`
  ```
  Domain名称,负责人
  硅验证 (Silicon Validation),张三
  电源管理 (Power Management),李四
  内存子系统 (Memory Subsystem),王五
  ```
- **功能**:
  - 下载CSV模板（UTF-8 BOM编码，Excel直接打开不乱码）
  - 支持UTF-8、GBK、GB2312三种编码（适配Windows Excel导出的CSV）
  - 文件选择后自动预览前10条数据
  - 自动检测首行是否为表头
  - 可选"清除现有Domain数据"
  - 自动去重（基于Domain名称）
  - 导入结果显示成功/跳过统计

#### BU准出标准CSV批量导入

- **入口**: BU准出标准区域"批量上传"按钮升级为"CSV批量导入"
- **CSV模板**: 两列 — `Domain`, `准出标准内容`
  ```
  Domain,准出标准内容
  硅验证 (Silicon Validation),所有基本功能测试通过，无critical bug
  电源管理 (Power Management),功耗测试符合规格要求，温度控制正常
  PCIe接口 (PCIe Interface),PCIe链路稳定性测试通过，带宽达标
  ```
- **功能**:
  - 下载CSV模板
  - 支持UTF-8、GBK、GB2312编码
  - 文件选择后自动预览
  - 自动匹配Domain表格中的Owner
  - 自动重新编号Index
  - 可选"清除现有准出标准数据"

#### 技术实现

- 新增 `import.js` 模块（~400行），纯前端CSV解析
- 内置CSV解析器：支持引号字段、转义引号、BOM检测、不同行结束符
- 使用浏览器 `TextDecoder` API 处理 GBK/GB2312 编码
- 保留旧版 `processBulkUploadBU` 函数名向后兼容
- 数据通过现有 `persistData()` 流程保存（localStorage + API）

| 特性 | 旧版（粘贴文本） | 新版（CSV文件） |
|---|---|---|
| 数据来源 | 手动粘贴 | 上传CSV文件 |
| 分隔符 | 需手动选择Tab/逗号 | CSV标准解析（自动处理引号/转义） |
| 编码支持 | UTF-8 only | UTF-8 + GBK + GB2312 |
| 预览 | 无 | 导入前预览前10条 |
| 模板 | 无 | 一键下载CSV模板 |
| 去重 | 无 | 自动检测重复Domain |
| Owner关联 | 手动 | BU准出自动匹配Domain表格Owner |

---

### v2.3 (2026-04-15)
**三大重构：后端模块化 + 前端全局变量封装 + XSS全面防护**

本次版本是架构级重构，解决后端单文件过大、前端全局变量污染、XSS防护不完整三大问题。

#### 1. 后端模块化拆分（834行 -> 47行入口 + 14个模块）

**拆分前**: `server.js` 单文件 834 行，所有逻辑（文件锁、备份、校验、用户管理、会话、项目、路由）混在一起。

**拆分后**: 三层架构，职责清晰：

```
server.js (47行)          -- 仅负责Express应用组装和路由挂载
lib/ (8个文件, 389行)     -- 可复用的共享库
  fileLock.js             -- 文件并发锁
  backup.js               -- 自动备份 + cleanupOldBackups()清理旧备份
  validation.js           -- 用户/项目/数据校验
  logger.js               -- 操作日志写入 + readLogByDate()读取
  sessions.js             -- 会话管理 + token生成 + 自动保存 + 优雅退出
  dataStore.js            -- 统一文件I/O + 路径遍历防护
  users.js                -- 用户数据CRUD
  projects.js             -- 项目 + 项目数据CRUD
middleware/ (1个文件, 52行)
  auth.js                 -- authenticateToken + requireAdmin 中间件
routes/ (4个文件, 509行)  -- RESTful API路由
  auth.js                 -- POST /api/auth/login|logout, GET /api/auth/verify
  users.js                -- GET|POST|PUT|DELETE /api/users/*
  projects.js             -- GET|POST|PUT|DELETE /api/projects/*, GET /api/export/*
  data.js                 -- GET|POST /api/data
```

**API 路径完全不变**，前端零修改即可兼容。

#### 2. 前端全局变量封装（App 命名空间）

**拆分前**: 15+ 个全局 `let` 变量（currentData, currentProject, currentUser, userRole, authToken 等）直接暴露在全局作用域，易产生命名冲突。

**拆分后**: 统一封装到 `App` 命名空间：
```javascript
App.data              // 所有业务数据
App.currentProject    // 当前项目ID
App.projectsList      // 项目列表
App.currentUser       // 当前用户名
App.userRole          // 当前角色
App.authToken         // 认证token（仅存内存）
App.currentBugSort    // 排序状态
App.currentBugFilters // 筛选状态
App.statusColors      // 常量映射
// ... 更多
```

使用 `Object.defineProperty` 设置向后兼容的全局别名（如 `currentData` -> `App.data`），现有代码无需修改即可工作。

#### 3. XSS 全面防护（innerHTML -> DOM API）

**拆分前**: 大量使用 `row.innerHTML = \`<td>${escapeHtml(x)}</td>\`` 模式，在动态生成HTML时容易遗漏 `escapeHtml()`，特别是 `onclick` handler 中的参数拼接。

**拆分后**: 全面使用 DOM API 构建元素，彻底杜绝 XSS：
- 所有文本内容通过 `document.createElement()` + `textContent` 设置（非 innerHTML）
- `createJiraLink()` 返回 DOM 元素而非 HTML 字符串
- `emptyTableRow()` 使用 createElement 构建
- `utils.js` 新增 `createTextElement()` 和 `safeSetText()` 辅助函数
- 受影响的文件：`domains.js`, `bugs.js`, `daily-progress.js`, `bu-exit-criteria.js`, `utils.js`, `auth.js`

#### 4. 其他改进
- `backup.js`: 新增 `cleanupOldBackups()` 函数，自动清理每个数据文件的最旧备份（默认保留5个）
- `dataStore.js`: 集中实现路径遍历防护，所有项目数据文件读写都经过安全检查
- `sessions.js`: 集中管理会话生命周期，包含 graceful shutdown 和 auto-save

#### 重构收益

| 指标 | 重构前 | 重构后 |
|---|---|---|
| server.js 行数 | 834 | 47 |
| 后端文件数 | 1 | 15 |
| 全局变量数量 | 15+ | 1 (App) |
| XSS 攻击面 | 高（innerHTML + onclick拼接） | 极低（纯DOM API + textContent） |
| 代码可测试性 | 低（所有逻辑耦合） | 高（模块可独立测试） |
| 新开发者上手时间 | 长（834行单文件） | 短（职责明确的模块） |

---

### v2.2 (2026-04-14)
**认证安全加固：httpOnly Cookie + 401 自动处理**

本次版本重点加固认证安全性，消除 XSS 窃取 Token 的风险，并完善 Token 过期的自动处理机制。

#### 安全改进：httpOnly Cookie 替代 localStorage Token

| 项目 | 改动前 | 改动后 |
|---|---|---|
| Token 存储 | `localStorage.setItem('authToken', token)` | 仅存内存变量 `authToken`，不再写入 localStorage |
| Token 传输 | 手动在请求头添加 `Authorization: Bearer ***` | 浏览器自动携带 httpOnly Cookie（`credentials: 'same-origin'`） |
| XSS 防护 | Token 可被 XSS 脚本读取 `localStorage.getItem('authToken')` | httpOnly Cookie 对 JavaScript 不可见，XSS 无法窃取 |
| CSRF 防护 | 无 | `SameSite=Strict` Cookie 属性阻止跨站请求 |

#### 后端改动

- **登录接口** `/api/auth/login`: 登录成功后通过 `res.cookie()` 设置 httpOnly Cookie
- **认证中间件** `authenticateToken`: 优先从 Cookie 取 Token，其次从 Authorization Header 取（兼容旧方式）
- **登出接口** `/api/auth/logout`: 从 Cookie 获取 Token，登出时 `res.clearCookie('token')` 清除
- **Token 过期处理**: 返回 401 时同步清除 Cookie

#### 前端改动

- **`apiCall()`** 核心改造：移除手动 `Authorization` Header，改用 `credentials: 'same-origin'` 自动携带 Cookie
- 新增 401 自动处理：检测到 401 时清除内存状态 + 弹出登录框
- 新增 `handleTokenExpired()` 函数
- **`doLogin()`**: Token 只存内存变量，不再写入 localStorage
- **`loadSavedUser()`**: 通过 httpOnly Cookie 调用 `/api/auth/verify`
- 用户管理函数全部从手动 `fetch` 改为 `apiCall()`

#### 安全提升总结

| 攻击类型 | 防护措施 |
|---|---|
| XSS Token 窃取 | httpOnly Cookie，JavaScript 无法读取 |
| CSRF 攻击 | SameSite=Strict Cookie 属性 |
| Token 过期滥用 | 401 自动清除状态 + 弹出登录框 |
| 网络错误信任缓存 | 验证失败时清除 localStorage 缓存，安全优先 |

---

### v2.0 (2026-04-14)
**前端代码模块化重构**

本次版本是迄今为止最大的架构重构，将原3600+行的单文件前端拆分为模块化结构，大幅提升代码可维护性和协作效率。

#### JavaScript 模块化拆分（10个文件，共2116行）

| 模块 | 行数 | 职责 |
|---|---|---|
| `globals.js` | 190 | 全局变量封装到App命名空间、数据结构、状态枚举 |
| `utils.js` | 113 | 通用工具函数 + XSS安全DOM辅助 |
| `data.js` | 210 | 数据持久化层：localStorage读写、API交互、混合数据加载 |
| `auth.js` | 375 | 完整的认证系统：登录/登出、权限判断、角色管理、用户CRUD |
| `projects.js` | 209 | 项目管理：项目列表渲染、切换、时间线显示与编辑 |
| `domains.js` | 158 | Domain模块：域表格渲染、状态更新、内联编辑 |
| `bugs.js` | 217 | Bug模块：Bug CRUD、筛选过滤、JIRA链接、严重性管理 |
| `daily-progress.js` | 184 | 每日进度模块：进度CRUD、按日期/域展示 |
| `bu-exit-criteria.js` | 299 | BU准出标准模块：准出标准CRUD、状态管理、批量上传 |
| `app.js` | 161 | 主入口：初始化流程、事件绑定、DOMContentLoaded处理 |

#### CSS 模块化拆分（10个文件）

| 模块 | 职责 |
|---|---|
| `base.css` | 基础布局：body、字体、全局间距 |
| `header.css` | 头部区域：项目切换器、标题、用户信息栏 |
| `components.css` | 通用组件：按钮、模态框、表单、Tab导航 |
| `tables.css` | 共享表格样式：边框、行高、表头 |
| `domains.css` | Domain状态颜色 |
| `bugs.css` | Bug严重性颜色 |
| `daily-progress.css` | 每日进度输入区和时间线样式 |
| `bu-exit-criteria.css` | BU准出标准专属样式 |
| `responsive.css` | 响应式布局（768px断点适配） |
| `styles.css` | 主样式/历史遗留样式（待逐步迁移） |

#### index.html 变化
- **之前**: 单文件约3600行，包含所有HTML + 内联JS + 内联CSS
- **之后**: 569行纯HTML骨架，无任何内联`<script>`或`<style>`

---

### v1.9 (2026-04-10)
**10-20 人并发安全增强**

- **文件锁机制**: 防止并发写入冲突，5秒超时保护
- **自动备份**: 每次写入前自动备份（`.bak` + 时间戳版本化）
- **数据校验**: 用户/项目/数据完整性验证
- **操作日志**: 记录所有关键操作
- **新增 API**: `GET /api/export/:projectId`, `GET /api/logs/:date`

---

### v1.0 ~ v1.85
完整版本历史请参阅之前的发布说明。

## 部署

### Nginx配置参考
```nginx
server {
    listen <port>;
    server_name _;
    
    root /var/www/gpu-tracker;
    index index.html;
    
    location / {
        # SPA routing: serve index.html for unknown paths
        try_files $uri $uri/ /index.html;
    }
    
    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection 'upgrade';
        proxy_set_header Host $host;
        proxy_cache_bypass $http_upgrade;
    }
}
```

### 部署命令
```bash
# 复制前端文件
sudo cp -r public/* /var/www/gpu-tracker/

# 重启API服务（新后端结构需重新部署）
pm2 restart gpu-tracker
```

### 使用PM2运行
```bash
pm2 start ecosystem.config.js
```

## 贡献指南

欢迎贡献！请遵循以下步骤：

1. Fork 本仓库
2. 创建特性分支 (`git checkout -b feature/AmazingFeature`)
3. 提交更改 (`git commit -m 'Add some AmazingFeature'`)
4. 推送到分支 (`git push origin feature/AmazingFeature`)
5. 开启 Pull Request

## 许可证

MIT License

---

**最后更新**: 2026年11月23日  
**版本**: 6.4.0
