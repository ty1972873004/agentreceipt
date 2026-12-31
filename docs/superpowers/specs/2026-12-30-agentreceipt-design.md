# AgentReceipt 设计文档

> 命名说明：设计阶段的工作名是 AgentReceipt；发布前曾因 npm 上已有相近的 `agent-receipt` 和 `@agent-receipts` 包而定名 AgentVerdict，v0.2 起正式改回 **AgentReceipt**（npm 包名 `agentreceipt` 可用，命令 `agentreceipt`，配置文件 `.agentreceipt.yml`）。

日期：2026-12-30
状态：已确认并实现（2026-12-30 MVP；2026-12-31 v0.2 正式更名 AgentReceipt，并新增会话成本回执、`verify` 复验、Agent Skill 与 DSH 插件 `dsh-agentreceipt`，见 `docs/superpowers/plans/2026-12-30-agentreceipt-mvp.md`）

## 1. 背景与目标

### 1.1 为什么做这件事

项目发起人是一名全栈开发者，希望利用每晚的业余时间，从零做一个开源项目，并逐步获得持续的订阅收入，用来对冲工作不稳定的风险。技术实现不是瓶颈（全栈、运维、agentic coding 都熟悉），真正的约束是：时间只有晚上、没有现成受众、需要自己找到愿意付费的人。

### 1.2 要解决的问题

AI 编程代理（Claude Code、Codex、Cursor、Capy 等）已经能独立完成整段任务，但开发者对它们的产出有一个共同的信任缺口：改动看起来整洁、说得头头是道，却可能悄悄改了无关文件、删了测试、引入了新依赖，或者根本没有验证过。审阅者面对一个 PR 时，很难快速回答三个问题：

1. 它到底改了什么？
2. 它有没有超出这次任务的范围？
3. 有没有证据证明它真的能工作？

现有的代码审查机器人擅长在 diff 里找 bug，成本统计工具擅长算钱，评测框架擅长跑 benchmark，但没有人专门为"这一次 agent 的改动"出一张可审阅、可留档的**验收单**。

### 1.3 产品一句话

AgentReceipt 是一个开源的命令行工具和 GitHub Action：在 AI 代理改完代码后，自动生成一张"验收单"——改了什么、是否越界、测试证据、风险标记和结论——本地和 CI 都能用，不绑定任何一家代理。

### 1.4 成功标准

- 3 个月内：开源仓库上线，拿到第一批真实用户（至少 100 star、20 个每周活跃仓库、5 个在 PR 里使用 Action 的仓库）。
- 6 个月内：验证付费意愿——至少 3 个团队明确表示愿意为团队版付费，然后才开发付费版。
- 收入目标（验证通过后）：团队版 $99/月/团队 或 $15/人/月，先做到 10 个付费团队（约 $1k MRR），再考虑扩展。

## 2. 范围

### 2.1 目标（MVP 必须做到）

- 一条命令在本地生成验收单：`npx agentreceipt check`。
- 验收单包含：改动概览（按文件类别分组）、范围检查、测试证据、风险标记、总结论。
- 支持自定义规则配置文件 `.agentreceipt.yml`。
- 输出 Markdown（给人看）和 JSON（给机器看），退出码可被 CI 使用。
- 提供 GitHub Action：在 PR 上自动运行，把验收单作为 PR 评论发布，并按规则设置检查状态。
- 不依赖任何 LLM API，核心检查全部本地、确定性完成。
- 有完整的单元测试和集成测试，README 有真实示例和演示。
- MIT 协议开源。

### 2.2 非目标（MVP 不做）

- 不做找 bug 的代码审查（不和 CodeRabbit / Copilot review 正面竞争）。
- 不做 LLM 生成摘要或 AI 评审（后续可作为可选增强，由用户自带 key）。
- 不解析特定代理的会话日志来统计 token/费用（v0.2 可选增强，核心不依赖）。
- 不做 IDE 插件、不做多语言测试框架适配（只运行用户指定或自动探测到的一条测试命令）。
- 不做付费版、账号系统、托管后台（验证付费意愿后再做）。

### 2.3 反目标（做成这样算失败）

- 变成一个"什么都能查"的臃肿平台，失去"一张验收单"的锐度。
- 为了炫技引入 LLM 依赖，导致离线不可用、结果不稳定、还要用户配 key。
- 把免费 CLI 的关键能力锁进付费墙，破坏开源传播。
- 规则误报太多，用户第一周就把它关掉。

## 3. 约束

- **时间**：只有晚上，每周约 15–20 小时；MVP 要在 2–3 周内能给自己用。
- **预算**：尽量零成本起步（GitHub 免费、npm 免费、无服务器成本）。
- **收款**：面向海外团队收美元；Stripe 不支持中国大陆主体，使用 Creem 或 Paddle（MoR，支持中国大陆卖家）作为收款方。
- **分发**：GitHub、Hacker News、Reddit、X；中文渠道（V2EX、掘金、知乎）作为补充。
- **语言**：产品界面、README、文档以英文为主，方便全球开发者使用；设计文档和内部沟通用中文。

## 4. 方案选择

### 4.1 考虑过的三条路线

| 路线 | 具体例子 | 优势 | 代价 |
|---|---|---|---|
| A. 全球开发者的开源工具 + 团队付费版（美元） | AI 编程代理的验收/证据工具 | 离日常工作最近、开源天然获客、美元订阅、可作作品集 | 同类工具多，需要锋利切口；前期只有 star 没有钱 |
| B. 中国跨境电商/外贸卖家的付费 SaaS | 1688 商品一键上架 Shopify/TikTok Shop + AI 运营 | 离钱近、付费习惯成熟 | 竞争同质化、平台依赖、获客靠内容和客服，占用晚上时间 |
| C. 面向企业的开源连接器 + 付费托管 | 国内 SaaS 的开源 MCP 连接器 | 客单价高、开源建立信任 | 销售周期长、平台可能官方下场、冷启动慢 |

### 4.2 选择与理由

选择 **A**，切口为"AI 编程代理的验收单"。理由：

- 发起人每天都在用 coding agent，可以当第一个用户，判断需求真伪的成本最低。
- 开源 + 英文内容是唯一不需要"陪客户/拍视频"就能触达全球开发者的渠道，适合只有晚上时间的人。
- 免费 CLI 给个人开发者传播，团队版提供历史、策略、审计和 SSO，付费路径清晰且可复购。
- 即使商业化不顺，项目本身也能提升发起人的行业曝光，对冲工作不稳定。

B 和 C 不是被否定，而是在当前约束下获客成本更高、对发起人的销售和内容投入要求更大；如果 A 在 6 个月内没有验证出付费意愿，再考虑切换。

## 5. 产品设计

### 5.1 使用场景

场景一（本地）：开发者在仓库里让 Claude Code 完成一个任务，然后运行：

```bash
npx agentreceipt check --task "给登录接口加上限流"
```

终端打印验收单，最后一行给出结论：`PASS` 或 `NEEDS REVIEW`，并列出原因。

场景二（CI）：仓库接入 GitHub Action，每当 PR 打开或更新时自动运行，把验收单作为一条 PR 评论发布，并按配置让检查失败或通过。

### 5.2 验收单长什么样

```markdown
# AgentReceipt

**结论：NEEDS REVIEW**（2 项需要人工确认）

## 改了什么
- 源码：3 个文件，+142 / -18
- 测试：1 个文件，+36 / -0
- 配置：1 个文件，+4 / -0（package.json）
- 文档：0 个文件

## 范围检查
- ⚠️ 改动了任务未提及的目录：`src/billing/`（2 个文件）
- ⚠️ 新增依赖：`rate-limiter-flexible`

## 测试证据
- 测试命令：`pnpm test` — 通过（42 passed, 0 failed）
- ✅ 修改的源码有对应测试改动
- 未发现删除或跳过测试

## 风险标记
| 级别 | 标记 | 说明 |
|---|---|---|
| 中 | 越界改动 | `src/billing/` 不在任务描述中 |
| 中 | 新增依赖 | `package.json` 新增 1 个依赖 |
| 低 | 改动规模 | 共 5 个文件，+182 / -18 |

## 结论依据
- 测试通过，但存在 2 项中风险标记，建议人工确认后再合并。
```

### 5.3 检查项（MVP 规则）

所有规则都是确定性的启发式，输出 `high` / `medium` / `low` / `info` 四级。

**改动分类**
- 把改动文件分为：`source`、`test`、`docs`、`config`（CI、构建、环境配置）、`deps`（包清单和 lockfile）、`generated`（构建产物、二进制、快照）、`other`。

**范围检查**
- 提供 `--task` 或 `--task-file` 时：
  - 提取任务描述里的路径/目录/关键词；改动落在完全未被提及的顶层目录或模块时，报 `medium`（可配置白名单，如 `README.md`、lockfile 不算越界）。
  - 改动文件数超过阈值（默认 10）或总行数超过阈值（默认 500）时，报 `low`（可配置）。
- 未提供任务描述时，明确显示"未评估范围"（`info`），不猜测。

**敏感改动**
- 改动 CI 工作流、`.env*`、密钥/证书、基础设施目录（默认 `infra/`、`.github/`、`docker*` 等，可配置）→ `high`。
- 改动 `.agentreceipt.yml` 本身 → `high`（CI 中配置以基准分支为准，PR 里的配置改动不会被信任，见 5.6）。
- 新增依赖 → `medium`。MVP 识别以下清单里的新增条目：npm（`package.json`）、Python（`pyproject.toml`、`requirements*.txt`）、Go（`go.mod`）、Rust（`Cargo.toml`）；按 diff 新增行做通用解析，不引入完整包管理器。
- 删除或跳过测试（删除 `*.test.*` / `*.spec.*` 文件、新增 `.skip` / `xit` / `@pytest.mark.skip` 等）→ `high`。
- 每条规则有稳定 id（如 `scope.out-of-scope`、`deps.new-dependency`、`tests.deleted`），支持在配置里单独关闭或覆盖级别（见 5.5）。

**测试证据**
- 自动探测测试命令：按仓库类型读取 `package.json` 的 `test` 脚本、`Makefile` 的 `test` 目标、`pyproject.toml` 的 pytest 配置；探测不到则跳过并标 `info`。
- 也支持 `--test-cmd` 显式指定，`--no-tests` 跳过运行。
- 运行测试并记录退出码、耗时、通过/失败数量（能从输出解析就解析，否则只记录退出码）。
- 测试失败 → `high`。
- 修改了源码但没有对应测试改动（按文件名/目录相邻启发式）→ `medium`（可配置关闭）。
- 测试超时（默认 10 分钟）→ `medium`，不阻塞后续输出。

**结论**
- 规则先按各自的级别（可在配置中覆盖）产出 finding，再按最高级别和 `fail_on` 计算：
  - 最高级别达到 `fail_on`（默认 `high`）→ `FAIL`，退出码 1。
  - 否则若存在 `medium` 及以上 → `NEEDS REVIEW`，退出码 0。
  - 否则 → `PASS`，退出码 0。
- `fail_on` 同时决定验收单结论和退出码；设为 `never` 时永不返回 1。

### 5.4 命令行接口

```
agentreceipt check [选项]
  --base <ref>         对比的基准（默认：与 origin/main、origin/master 的 merge-base；没有远端基准时与本地 main/master 的 merge-base；如果当前就在 main/master 上：工作区脏则用 HEAD，干净则用 HEAD~1；没有任何提交时用空树）
  --task <text>        任务描述
  --task-file <path>   从文件读取任务描述
  --test-cmd <cmd>     指定测试命令
  --no-tests           不运行测试
  --config <path>      配置文件路径（默认 .agentreceipt.yml）
  --json               输出 JSON
  --out <path>         把验收单写入文件
  --fail-on <level>    达到该级别时退出码为 1（high | medium | never，默认 high）
  --version / --help
```

约定：
- 默认检查 `base...HEAD` 加上工作区未提交改动；`--staged` 不在 MVP。
- 不修改仓库内容，只读 git 和文件；测试运行产生的副作用由用户自己的测试命令负责。
- 错误信息用英文，退出码：0 成功且通过，1 存在需阻断的问题，2 工具自身出错。

### 5.5 配置文件 `.agentreceipt.yml`

```yaml
fail_on: high              # high | medium | never
scope:
  max_files: 10
  max_lines: 500
  ignore_paths: ["**/README.md", "**/*.lock", "**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock"]
  sensitive_paths: [".github/**", "**/.github/**", "**/.env*", "infra/**", "**/infra/**", "**/docker*", "**/*.pem", "**/*.key"]
tests:
  command: null            # 不填则自动探测
  timeout_seconds: 600
  require_test_change: true
rules:                     # 按规则 id 单独开关或覆盖级别（high | medium | low | info）
  scope.out-of-scope: { enabled: true, severity: medium }
  tests.deleted: { severity: high }
```

原则：所有阈值都有合理默认值，零配置即可用；配置只用于覆盖默认。未知规则 id 给出警告但不中断运行。

### 5.6 GitHub Action

- 仓库内提供 `action.yml`，使用 composite action 或 Node action，运行 `agentreceipt check --base ${{ github.event.pull_request.base.sha }}`。
- **配置信任**：Action 从基准分支（base SHA）读取 `.agentreceipt.yml`，不读 PR 里的版本；PR 自己改配置会触发 `high` 风险标记。这样 PR 不能靠改配置把自己的问题关掉。本地 CLI 仍读工作区里的配置。
- **任务描述**：Action 提供 `task` 输入；不填时默认使用 PR 标题 + 正文。工作流触发事件包含 `opened`、`synchronize`、`reopened`、`edited`，改 PR 描述会重新生成验收单。
- **评论与状态**：同仓库 PR 用 `GITHUB_TOKEN` 创建或更新一条带标记的评论（重复运行更新同一条，不刷屏），并按 CLI 退出码设置检查成功或失败。
- **Fork PR**：`pull_request` 触发的 fork PR 只有只读 token，无法发评论或设置状态。此时仍运行检查，把验收单写入 `$GITHUB_STEP_SUMMARY` 和日志，用 job 本身的成功/失败反映结论；README 说明这一限制。
- **测试默认不跑**：Action 默认传入 `--no-tests`，只做静态检查；只有显式设置 `run_tests: true` 才执行测试命令（因为 CI 里的测试命令来自 PR 代码）。CLI 本地默认会自动探测并运行测试，`--no-tests` 可关闭。

### 5.7 技术选型（我的决定）

- **语言**：TypeScript + Node 20+，通过 npm 分发（`npx agentreceipt`）。理由：目标用户和 CI 环境都有 Node；GitHub Action 原生支持；开发迭代最快。
- **仓库结构**：单仓库。
  - `src/cli.ts`：命令行入口与参数解析。
  - `src/git.ts`：git 调用与 diff 解析。
  - `src/classify.ts`：文件分类。
  - `src/rules/*.ts`：范围、敏感改动、测试证据等规则。
  - `src/test-runner.ts`：测试命令探测与执行。
  - `src/render.ts`：Markdown / JSON 渲染。
  - `src/config.ts`：配置加载与默认值。
  - `action.yml`：GitHub Action 包装。
  - `test/`：单元测试与基于临时 git 仓库的集成测试。
- **依赖**：尽量少；可用 `commander` 或原生解析、`yaml` 解析配置、`execa` 执行子进程、`vitest` 做测试。是否引入依赖由实现阶段按"能少则少"决定。
- **输出稳定**：JSON 结构带 `schemaVersion`，Markdown 供人阅读；规则 id 稳定，方便后续做策略与统计。

### 5.8 数据流

```
git diff / 工作区 → 变更文件与行数 → 分类 → 规则检查（范围/敏感/测试证据/风险）
                                   ↘ 测试命令探测与执行 → 证据
                                   → 汇总风险与结论 → Markdown + JSON → 终端 / 文件 / PR 评论
```

## 6. 商业模式与免费/付费边界

### 6.1 免费（MIT 开源）

- CLI 全部检查能力、GitHub Action、配置文件、Markdown/JSON 输出。
- 目标：最大化传播与信任，个人开发者零成本使用。

### 6.2 付费团队版（验证付费意愿后再做）

- 托管后台：验收单历史、按仓库/时间趋势、团队规则策略下发。
- 审计导出、SSO、权限、私有部署授权。
- 定价假设：$99/月/团队 或 $15/人/月，年付优惠；用 Creem 或 Paddle 收款（支持中国大陆卖家）。
- 原则：不把 CLI 现有能力锁进付费墙；付费买的是团队协作、历史与合规，而不是"能用"。

### 6.3 验证门槛（先验证，再开发付费版）

在开发任何付费功能之前，必须达到：
1. 100 GitHub stars 且 20 个仓库在真实使用（Action 或 CLI 周活跃）。
2. 至少 5 次一对一开发者访谈，其中至少 3 个团队明确表示愿意付费，并说出可接受的价格。
3. 至少 1 个团队愿意先试用团队版原型。

如果 6–8 周（业余时间）内达不到门槛，回到方向讨论，不继续堆功能。

## 7. 验证与分发计划

- 第 1–2 周：完成 MVP 并在发起人自己的仓库里日常使用；录制 30 秒演示 GIF。
- 第 3 周：发布 GitHub 仓库、npm 包、英文 README 和中文说明；发 Show HN、Reddit（r/ClaudeAI、r/ChatGPTCoding 等，遵守版规）、X；中文发 V2EX、掘金。
- 第 4–8 周：根据 issue 和反馈迭代规则准确性；主动给 awesome-list 提 PR；联系 5–10 个使用 coding agent 的团队做访谈。
- 评估指标：star 数、npm 周下载量、Action 使用仓库数、issue/PR 质量、付费意愿访谈结果。

## 8. 风险与应对

| 风险 | 应对 |
|---|---|
| 同类工具（审查机器人、成本统计、评测框架）覆盖类似功能 | 坚持"验收单/证据"定位，强调 agent 无关、本地优先、可留档；不与找 bug 的审查工具比功能多 |
| 规则误报导致用户流失 | 默认规则保守；每条规则可单独关闭或调阈值；先在自己的仓库跑一周再发布 |
| 测试命令耗时长或环境不稳定 | 自动探测 + 显式指定 + `--no-tests` + 超时；CI 中默认只做静态检查，测试由用户显式开启 |
| 只有 star 没有付费 | 设置验证门槛，达不到就复盘方向，不盲目开发付费版 |
| 名字/包名被占用 | 发布前检查 GitHub、npm、域名；准备备选名 |
| 发起人晚上时间有限 | MVP 范围严格限制在 2–3 周内；用 agentic coding 加速实现，但测试不能省 |

## 9. 留给实现者的决定

- 具体规则启发式的实现细节（关键词提取、目录匹配、测试文件对应关系）。
- 测试输出解析支持哪些框架（先做通用退出码 + 常见格式）。
- 是否引入 commander/execa/yaml 等依赖，以及用 vitest 还是 node:test。
- README 的文案与演示素材形式。
- 产品名与包名是否可用，必要时换名。

## 10. 独立审查后补充的决定（我的决定，供确认时检查）

独立审查者提出了 6 个需要澄清的点，没有需要发起人单独拍板的问题，已按以下方式写入正文：

1. **CI 配置信任**（5.6）：Action 只信基准分支的 `.agentreceipt.yml`，PR 改配置会被标 `high`。
2. **Fork PR**（5.6）：只读 token 下不发评论，验收单写进 job summary，用 job 结果反映结论。
3. **CI 的任务描述**（5.6）：默认取 PR 标题 + 正文，可用 `task` 输入覆盖，`edited` 事件触发重跑。
4. **Action 与测试**（5.6）：Action 默认 `--no-tests`，`run_tests: true` 才执行；本地 CLI 默认运行测试。
5. **规则配置与结论**（5.3、5.4、5.5）：规则有稳定 id，支持 `enabled` 与 `severity` 覆盖；`fail_on` 同时决定结论和退出码。
6. **依赖清单范围**（5.3）：MVP 支持 npm、Python、Go、Rust 四类清单的新增条目检测。

## 11. 终审修复记录（2026-12-30）

独立终审（whole-branch review）确认 151 个测试通过、5 条 Review Focus 全部成立，提出 5 条 Important，已在一次修复中全部解决（每条先写失败测试再修）：

1. **嵌套敏感路径**：默认 glob 改为 `**/.env*`、`**/docker*`、`**/*.pem`、`**/*.key`、`**/.github/**`、`**/infra/**`，`ignore_paths` 同样加 `**/` 前缀；`.pem`/`.key`/`.crt` 归类为 `config`。
2. **本地 main 上的默认基准**：`resolveBase` 在没有远端基准且当前就在 main/master 上时，工作区脏用 `HEAD`、干净用 `HEAD~1`，无提交的仓库用空树，避免把已提交的 agent 改动误报为 0 文件 PASS。
3. **验收单里的任务文本**：渲染时折叠换行、转义 `<`/`>`、截断到 300 字符，防止 PR 正文向 Markdown 验收单注入标题、表格或评论标记。
4. **README 的 Action 示例**：补上 `types: [opened, synchronize, reopened, edited]`，与 5.6 的 `edited` 触发要求一致。
5. **PR 评论分页**：`upsertPrComment` 按创建时间倒序请求并跟随 `Link` 的 `rel="next"`（最多 10 页），避免评论超过 100 条时重复发评论。

Minor 级建议记录在执行 ledger 的 deferred minors 中，不阻塞 0.1.0。
