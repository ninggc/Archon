# Archon 架构文档

> 仓库: [coleam00/Archon](https://github.com/coleam00/Archon) | 版本: 0.3.9 | 语言: TypeScript | 运行时: Bun

---

## 1. 系统定位

Archon 是一个 **AI 编码工作流引擎**，其核心理念是：

> "将 AI 编码过程从不确定的单次对话，变为确定性的、可重复的工作流执行。"

类比关系：

- Dockerfile → 基础设施标准化
- GitHub Actions → CI/CD 标准化
- **Archon → AI 编码流程标准化**

它解决的核心痛点是：当你让 AI 修 bug 时，每次结果不同——它可能跳过计划、忘记跑测试、忽略 PR 模板。Archon 将流程编码为 YAML 工作流，AI 只在需要的节点填充智能，结构是确定的。

---

## 2. 整体架构

```
┌─────────────────────────────────────────────────────────────┐
│              Platform Adapters（平台适配层）                   │
│   Web UI │ CLI │ Telegram │ Slack │ Discord │ GitHub Webhooks │
└──────────────────────────┬──────────────────────────────────┘
                           │ 统一消息接口
                           ▼
┌─────────────────────────────────────────────────────────────┐
│                   Orchestrator（编排器）                      │
│        消息路由 │ 上下文管理 │ Session 状态机                  │
│        工作流选择 │ Agent 路由（Claude Agent SDK）            │
└─────────┬─────────────────┬─────────────────┬───────────────┘
          │                 │                 │
          ▼                 ▼                 ▼
┌──────────────┐  ┌──────────────┐  ┌───────────────────────┐
│   Command    │  │   Workflow   │  │   AI Provider Clients │
│   Handler    │  │   Executor   │  │  (Claude / Codex / Pi)│
│  (斜杠命令)   │  │  (DAG 引擎)  │  │                       │
└──────────────┘  └──────────────┘  └───────────────────────┘
          │                 │                 │
          └─────────────────┴─────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│           Isolation Layer（隔离层）                           │
│       Git Worktree │ Branch │ Copy Provider                  │
└─────────────────────────────────────────────────────────────┘
                           │
                           ▼
┌─────────────────────────────────────────────────────────────┐
│            SQLite / PostgreSQL（持久化层）                     │
│  Codebases │ Conversations │ Sessions │ Workflow Runs        │
│  Isolation Environments │ Messages │ Workflow Events         │
└─────────────────────────────────────────────────────────────┘
```

---

## 3. Monorepo 包结构

```
packages/
├── core/           # 核心业务逻辑（编排器、DB 操作、配置、状态管理、工具函数）
├── cli/            # CLI 入口（命令解析、bundled-skill 嵌入）
├── server/         # HTTP/WebSocket 服务端（Hono 路由、适配器注册、auth）
├── web/            # Web 前端（React Dashboard + Workflow Builder）
├── workflows/      # 工作流引擎（YAML 解析、DAG 执行、Loop 节点、条件评估）
├── providers/      # AI 提供商抽象层（Claude Code、Codex、社区扩展）
├── adapters/       # 平台适配器（Telegram、Slack、GitHub Forge、Discord）
├── isolation/      # 隔离环境管理（Git Worktree、Branch、Copy、PR 状态）
├── git/            # Git 操作封装（clone、worktree、branch、exec）
├── paths/          # 路径解析与日志工具（archon home、logger）
└── docs-web/       # 文档站（Astro 静态站 → archon.diy）
```

依赖关系（从底到顶）：

```
paths → git → isolation → providers → workflows → core → server/cli/adapters
```

---

## 4. 核心模块详解

### 4.1 Orchestrator（编排器）

**位置：** `packages/core/src/orchestrator/`

| 文件                    | 职责                                                   |
| ----------------------- | ------------------------------------------------------ |
| `orchestrator.ts`       | 传统消息路由（命令→工作流→AI 转发）                    |
| `orchestrator-agent.ts` | 智能路由：使用 Claude Agent SDK 自主选择最优工作流     |
| `prompt-builder.ts`     | 系统提示词构建（注入项目上下文、可用工作流、命令列表） |

核心职责：

1. 接收来自任意平台的消息
2. 管理 Conversation → Session 生命周期
3. 决策：执行斜杠命令 / 启动工作流 / 普通对话
4. 构建上下文 prompt 并调用 AI Provider
5. 并发控制（ConversationLock）

### 4.2 Workflow Engine（工作流引擎）

**位置：** `packages/workflows/src/`

核心文件：

- `loader.ts` — YAML 加载与验证
- `dag-executor.ts` — **DAG 拓扑执行引擎**（115KB，系统最大文件）
- `executor.ts` — 工作流入口（初始化隔离环境后调用 dag-executor）
- `condition-evaluator.ts` — `when:` 条件表达式求值
- `router.ts` — 工作流智能路由（语义匹配用户意图→选择工作流）
- `event-emitter.ts` — 工作流事件总线（实时 SSE 推送）
- `script-discovery.ts` — 脚本节点发现

### 4.3 Providers（AI 提供商）

**位置：** `packages/providers/src/`

采用 **Registry 模式**：

```
providers/
├── types.ts      # IAssistantProvider 接口定义
├── registry.ts   # 运行时注册表（动态注册/查询）
├── claude/       # Claude Code 适配器（子进程 / Agent SDK）
├── codex/        # OpenAI Codex 适配器
└── community/    # 社区扩展（Pi 等）
```

Provider 接口核心方法：

- `sendQuery(prompt, cwd, sessionId?, options?)` → `AsyncIterable<StreamMessage>`
- `getCapabilities()` — 声明支持的特性（MCP、tools、sandbox 等）

### 4.4 Isolation（隔离层）

**位置：** `packages/isolation/src/`

每个工作流运行在独立环境中，实现真正的并行无冲突。

| 文件               | 职责                            |
| ------------------ | ------------------------------- |
| `resolver.ts`      | 策略解析：根据场景选择隔离方式  |
| `factory.ts`       | 工厂模式：创建隔离环境实例      |
| `worktree-copy.ts` | Git Worktree 创建、.archon 同步 |
| `pr-state.ts`      | PR 状态追踪与管理               |
| `types.ts`         | 隔离环境类型定义                |

隔离策略优先级：

1. **Worktree**（首选）— `git worktree add` 创建独立工作目录
2. **Branch** — 在同一 worktree 内切换分支
3. **Copy** — 目录拷贝（非 Git 场景回退方案）

### 4.5 Platform Adapters（平台适配器）

**位置：** `packages/adapters/src/`

```
adapters/
├── chat/       # 通用聊天适配器（Telegram、Slack）
├── forge/      # 代码平台适配器（GitHub Webhooks — Issue/PR 事件）
├── community/  # 社区适配器（Discord）
└── utils/      # 共享工具函数
```

实现 `IPlatformAdapter` 接口：

- 消息格式转换（Markdown ↔ 平台原生格式）
- 平台认证
- 事件监听（Webhook / 长轮询）
- 流式输出模式支持（stream / batch）

---

## 5. 数据模型

7 张核心表：

| 表名                     | 职责                     | 关键字段                                 |
| ------------------------ | ------------------------ | ---------------------------------------- |
| `codebases`              | 注册的项目仓库           | path, remote_url, default_branch         |
| `conversations`          | 对话上下文（跨平台统一） | platform, external_id                    |
| `sessions`               | AI 会话状态              | conversation_id, status, provider        |
| `messages`               | 消息历史                 | session_id, role, content                |
| `workflow_runs`          | 工作流执行记录           | workflow_name, status, cwd, user_message |
| `workflow_events`        | 工作流节点事件流         | workflow_run_id, event_type, step_name   |
| `isolation_environments` | 隔离环境元数据           | worktree_path, branch, pr_number         |

---

## 6. 配置体系

三层配置合并（优先级从低到高）：

```
~/.archon/config.yaml         ← 全局配置（用户级）
<repo>/.archon/config.yaml    ← 仓库配置（项目级）
环境变量 / CLI 参数            ← 运行时覆盖
```

关键配置项：

- `assistants.claude.claudeBinaryPath` — Claude Code 路径
- `assistants.claude.model` — 默认模型
- `database.type` — sqlite / postgres
- `isolation.strategy` — worktree / branch / copy
- `telemetry.enabled` — 匿名遥测开关

---

## 7. 设计原则

1. **确定性 + 智能的平衡** — 工作流结构确定，AI 仅在需要时填充智能
2. **Git Worktree 隔离** — 并行任务零冲突，fire-and-forget
3. **平台无关** — 一次定义工作流，CLI/Web/Telegram/Slack 任意触发
4. **Provider 可插拔** — 不绑定单一 AI，Registry 模式支持热插拔
5. **事件驱动** — 全链路事件发射，支持实时 UI 更新
6. **错误分类** — FATAL/TRANSIENT/UNKNOWN 三级错误，自动重试 TRANSIENT
7. **Monorepo 干净分层** — 每个 package 单一职责，依赖方向清晰
