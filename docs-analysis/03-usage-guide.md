# Archon 使用文档

---

## 1. 安装

### 方式 A：快速安装（CLI 二进制）

```bash
# macOS / Linux
curl -fsSL https://archon.diy/install | bash

# Homebrew
brew install coleam00/archon/archon

# Windows
irm https://archon.diy/install.ps1 | iex
```

### 方式 B：从源码（完整功能 + Web UI）

```bash
git clone https://github.com/coleam00/Archon
cd Archon
bun install
claude   # 然后输入 "Set up Archon"
```

### 前置依赖

- **Bun** ≥ 1.3
- **Claude Code** — AI 后端（必需）
- **GitHub CLI** (`gh`) — GitHub 集成

安装后设置 Claude Code 路径：

```bash
export CLAUDE_BIN_PATH="$HOME/.local/bin/claude"
```

---

## 2. 核心概念

### 工作流 (Workflow)

YAML 文件定义的 DAG 执行图，存放在 `.archon/workflows/` 下。

### 命令 (Command)

Markdown 文件定义的 AI 提示词模板，存放在 `.archon/commands/` 下。

### 节点 (Node)

工作流中的最小执行单元：AI Prompt / Bash / Loop / Approval。

### 隔离环境 (Isolation)

每次工作流执行创建独立的 Git Worktree，互不干扰。

---

## 3. 快速上手

```bash
cd /path/to/your/project
claude
```

然后输入：

```
Use archon to fix issue #42
```

Archon Orchestrator 会：

1. 语义匹配意图 → 选择最优工作流
2. 创建隔离的 Git Worktree
3. 按 DAG 顺序执行节点
4. 最终创建 PR

---

## 4. 内置工作流

| 工作流                           | 用途                         | 典型输入                         |
| -------------------------------- | ---------------------------- | -------------------------------- |
| `archon-assist`                  | 通用问答/调试                | "帮我看下这个 bug"               |
| `archon-fix-github-issue`        | Issue → PR                   | "fix issue #42"                  |
| `archon-idea-to-pr`              | 创意 → PR                    | "add dark mode to settings"      |
| `archon-plan-to-pr`              | 执行已有计划                 | "execute the plan in plan.md"    |
| `archon-smart-pr-review`         | 智能 PR 审查                 | "review PR #15"                  |
| `archon-comprehensive-pr-review` | 多 Agent 并行审查            | "thorough review of PR #15"      |
| `archon-create-issue`            | 创建 Issue                   | "create issue for the login bug" |
| `archon-resolve-conflicts`       | 解决合并冲突                 | "resolve merge conflicts"        |
| `archon-architect`               | 架构优化                     | "analyze architecture health"    |
| `archon-refactor-safely`         | 安全重构                     | "refactor auth module safely"    |
| `archon-piv-loop`                | Plan-Implement-Validate 循环 | 带人工审查的迭代开发             |

查看所有工作流：

```
What archon workflows do I have? When would I use each one?
```

---

## 5. 自定义工作流

### 5.1 基本结构

创建 `.archon/workflows/my-workflow.yaml`：

```yaml
name: my-custom-workflow
description: '我的自定义开发流程'

nodes:
  - id: plan
    prompt: |
      分析用户需求: $user_message
      创建详细的实现计划。

  - id: implement
    depends_on: [plan]
    loop:
      prompt: |
        阅读计划 $plan.output
        实现下一个任务。
        全部完成后输出 ALL_TASKS_COMPLETE
      until: ALL_TASKS_COMPLETE
      max_iterations: 10
      fresh_context: true

  - id: test
    depends_on: [implement]
    bash: 'npm test'

  - id: review
    depends_on: [test]
    prompt: '审查所有变更，确保代码质量。'

  - id: approve
    depends_on: [review]
    loop:
      prompt: '展示变更摘要，等待反馈。'
      until: APPROVED
      interactive: true
      gate_message: '请审查以上变更并回复 approve 或 feedback'
      max_iterations: 5

  - id: create-pr
    depends_on: [approve]
    prompt: '推送代码并创建 Pull Request。'
```

### 5.2 节点类型详解

#### AI Prompt 节点

```yaml
- id: analyze
  prompt: '分析问题...'
  model: claude-sonnet-4-5 # 可选：覆盖默认模型
  effort: high # 推理深度
  maxBudgetUsd: 5.0 # 成本上限
  output_format: # 结构化输出
    type: object
    properties:
      severity: { type: string }
```

#### Bash 节点（确定性）

```yaml
- id: lint
  depends_on: [implement]
  bash: 'npm run lint && npm test'
```

#### Loop 节点（迭代）

```yaml
- id: fix-loop
  loop:
    prompt: '修复测试失败，运行 npm test'
    until: ALL_TESTS_PASS
    until_bash: 'npm test' # exit 0 = 完成
    max_iterations: 5
    fresh_context: true
```

#### 条件节点

```yaml
- id: deep-fix
  depends_on: [classify]
  when: "$classify.output.severity == 'critical'"
  prompt: '执行深度修复...'
```

#### 审批节点

```yaml
- id: gate
  depends_on: [implement]
  loop:
    prompt: '展示变更，等待审批'
    until: APPROVED
    interactive: true
    gate_message: '回复 approve 继续，或提供反馈'
    max_iterations: 3
```

### 5.3 变量替换

| 变量                    | 含义                     |
| ----------------------- | ------------------------ |
| `$user_message`         | 用户原始输入             |
| `$workflow_run_id`      | 当前执行 ID              |
| `$artifacts_dir`        | 工件目录路径             |
| `$base_branch`          | 基础分支名               |
| `$docs_dir`             | 文档目录                 |
| `$node_id.output`       | 上游节点的输出文本       |
| `$node_id.output.field` | 上游节点输出的 JSON 字段 |

### 5.4 高级配置

```yaml
name: advanced-workflow
description: '高级工作流示例'
provider: claude # 默认 Provider
model: claude-sonnet-4-5 # 默认模型
worktree:
  enabled: true # 强制使用 worktree
mutates_checkout: true # 串行化执行

nodes:
  - id: step1
    prompt: '...'
    provider: codex # 节点级覆盖
    retry:
      max_attempts: 3
      delay_ms: 5000
      on_error: all
    hooks:
      pre_command: '.archon/scripts/pre-step1.sh'
      post_command: '.archon/scripts/post-step1.sh'
    mcp: '.archon/mcp-config.json' # MCP 服务器配置
    skills: ['web-search']
    allowed_tools: ['Read', 'Write', 'Bash']
    sandbox:
      enabled: true
      network:
        allowedDomains: ['github.com']
```

---

## 6. CLI 命令

```bash
archon workflow list             # 列出所有工作流
archon workflow run <name>       # 运行指定工作流
archon workflow run <name> --no-worktree  # 不使用隔离
archon serve                     # 启动 Web UI
archon config                    # 查看配置
```

---

## 7. Web UI

启动：

```bash
archon serve       # 二进制安装
bun run dev        # 从源码（包含热重载）
```

页面功能：

- **Chat** — 实时对话，工具调用可视化
- **Dashboard** — 工作流监控（状态、历史、按项目/日期过滤）
- **Workflow Builder** — 可视化拖拽 DAG 编辑器
- **Workflow Execution** — 节点级进度查看

---

## 8. 平台集成

| 平台         | 触发方式      | 配置                 |
| ------------ | ------------- | -------------------- |
| **CLI**      | `claude` 对话 | 内置                 |
| **Web UI**   | 浏览器        | `archon serve`       |
| **Telegram** | Bot 消息      | `TELEGRAM_BOT_TOKEN` |
| **Slack**    | Slash command | `SLACK_BOT_TOKEN`    |
| **GitHub**   | Issue/PR 事件 | Webhook URL          |
| **Discord**  | Bot 消息      | `DISCORD_BOT_TOKEN`  |

---

## 9. 部署

### Docker（推荐）

```bash
cp .env.example .env
# 编辑 .env 填入 API keys
docker-compose up -d
```

### 环境变量

```env
ANTHROPIC_API_KEY=sk-...       # Claude API（必需）
GITHUB_TOKEN=ghp_...           # GitHub 操作
DATABASE_URL=postgres://...    # 生产用 PostgreSQL
TELEGRAM_BOT_TOKEN=...         # 可选
SLACK_BOT_TOKEN=...            # 可选
```

---

## 10. 工作流优先级

同名工作流按来源优先级覆盖：

```
bundled（内置） < global（~/.archon/workflows/） < project（.archon/workflows/）
```

即：项目级工作流覆盖全局，全局覆盖内置。
