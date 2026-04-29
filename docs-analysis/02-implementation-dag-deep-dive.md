# Archon 实现文档 — DAG 工作流引擎深度分析

---

## 1. 技术栈

| 层级        | 技术选型                          |
| ----------- | --------------------------------- |
| 语言        | TypeScript (严格模式)             |
| 运行时      | Bun ≥ 1.3                         |
| 包管理      | Bun Workspaces (Monorepo)         |
| 数据库      | SQLite (本地) / PostgreSQL (生产) |
| HTTP 框架   | Hono (via Bun)                    |
| AI SDK      | @anthropic-ai/claude-agent-sdk    |
| Schema 验证 | Zod (@hono/zod-openapi)           |
| 前端        | React + Vite                      |
| 文档站      | Astro (archon.diy)                |
| 测试        | Bun Test (内置)                   |
| Lint        | ESLint 9 + Prettier               |
| Git Hooks   | Husky + lint-staged               |
| 部署        | Docker / Docker Compose / Caddy   |

---

## 2. DAG 工作流引擎详解

### 2.1 核心数据模型

工作流的本质是一个 **有向无环图 (DAG)**：

```typescript
// 工作流定义（从 YAML 解析）
interface WorkflowDefinition {
  name: string;
  description: string;
  provider?: string; // 默认 AI 提供商
  model?: string; // 默认模型
  nodes: DagNode[]; // 节点数组
  worktree?: { enabled?: boolean }; // 隔离策略
}
```

### 2.2 节点类型体系

Archon 的 DAG 节点使用 **Zod superRefine 判别** 而非 `z.union()`（因为 YAML 节点没有显式 `type` 字段）：

```typescript
// 6 种节点类型（判别联合类型）
type DagNode = CommandNode | PromptNode | BashNode | LoopNode | ApprovalNode | CancelNode;
```

| 节点类型       | 判别字段               | 用途                                        |
| -------------- | ---------------------- | ------------------------------------------- |
| `CommandNode`  | `command: string`      | 引用 `.archon/commands/` 下的 markdown 命令 |
| `PromptNode`   | `prompt: string`       | 内联 AI 提示词                              |
| `BashNode`     | `bash: string`         | 确定性 Shell 脚本                           |
| `LoopNode`     | `loop: LoopNodeConfig` | 迭代循环直到条件满足                        |
| `ApprovalNode` | `approval: {...}`      | 人工审批门控                                |
| `CancelNode`   | `cancel: true`         | 取消工作流                                  |

#### 节点公共字段

```typescript
interface DagNodeBase {
  id: string; // 唯一标识
  depends_on?: string[]; // 依赖的上游节点 ID
  trigger_rule?: TriggerRule; // 触发规则
  when?: string; // 条件表达式
  provider?: string; // 节点级 Provider 覆盖
  model?: string; // 节点级模型覆盖
  retry?: StepRetryConfig; // 重试配置
  hooks?: WorkflowNodeHooks; // 生命周期钩子
  mcp?: string; // MCP 配置文件路径
  skills?: string[]; // Claude Skills
  agents?: Record<string, unknown>; // 子 Agent 配置
  allowed_tools?: string[]; // 工具白名单
  denied_tools?: string[]; // 工具黑名单
  effort?: EffortLevel; // 推理深度 (low/medium/high/max)
  thinking?: ThinkingConfig; // 思考模式 (adaptive/enabled/disabled)
  sandbox?: SandboxSettings; // 沙箱设置
  idle_timeout?: number; // 空闲超时 (ms)
  output_format?: object; // 结构化输出 JSON Schema
  systemPrompt?: string; // 系统提示词
  maxBudgetUsd?: number; // 成本上限
  fallbackModel?: string; // 备选模型
}
```

### 2.3 Trigger Rules（触发规则）

控制当上游节点有失败时，下游节点是否执行：

| 规则                          | 语义                           |
| ----------------------------- | ------------------------------ |
| `all_success`（默认）         | 所有上游必须成功               |
| `one_success`                 | 至少一个上游成功即可           |
| `none_failed_min_one_success` | 无失败 + 至少一个成功          |
| `all_done`                    | 所有上游已完成（无论成功失败） |

### 2.4 条件表达式 (`when:`)

支持引用上游节点的输出进行条件判断：

```yaml
nodes:
  - id: classify
    prompt: '分类此 issue 的复杂度，输出 JSON: {"complexity": "high|low"}'
    output_format: { type: object, properties: { complexity: { type: string } } }

  - id: deep-analysis
    depends_on: [classify]
    when: "$classify.output.complexity == 'high'"
    prompt: '执行深度分析...'
```

支持的操作符：

- 字符串相等：`==`, `!=`
- 数值比较：`>`, `>=`, `<`, `<=`
- 逻辑组合：`&&`（AND，高优先级）, `||`（OR）
- 字段引用：`$nodeId.output` / `$nodeId.output.field`

**设计选择**：表达式求值失败时 **fail-closed**（跳过节点），避免错误传播。

### 2.5 Loop 节点

Loop 是 Archon DAG 中最强大的特性——支持 AI 自主迭代：

```yaml
loop:
  prompt: '实现计划中的下一个任务，完成后输出 ALL_TASKS_COMPLETE'
  until: 'ALL_TASKS_COMPLETE' # AI 输出中包含此文本时停止
  max_iterations: 10 # 最大迭代次数
  fresh_context: true # 每次迭代清空上下文
  until_bash: 'npm test' # 可选：bash 退出码 0 = 完成
  interactive: false # 是否等待人工输入
  gate_message: '请审查变更' # interactive=true 时的提示
```

Loop 执行逻辑：

1. 执行 `prompt`
2. 检测 AI 输出中是否包含 `until` 字符串
3. 如果有 `until_bash`，运行脚本，exit 0 = 完成
4. 未完成 → 如果 `fresh_context=true`，创建新 session → 回到步骤 1
5. 超过 `max_iterations` → 节点失败

### 2.6 DAG 拓扑执行算法

**核心算法：Kahn's Algorithm（拓扑排序）**

```typescript
function buildTopologicalLayers(nodes: DagNode[]): DagNode[][] {
  // 1. 计算每个节点的入度
  // 2. 入度为 0 的节点组成第一层
  // 3. 移除已处理节点，更新入度
  // 4. 重复直到所有节点处理完毕
  // 5. 如果处理的节点数 < 总数 → 存在环（抛异常）
}
```

**执行流程：**

```
Layer 0: [plan]                ← 无依赖，立即执行
Layer 1: [implement, review]   ← 依赖 plan，plan 完成后并行执行
Layer 2: [create-pr]           ← 依赖 implement + review

每层内的节点通过 Promise.allSettled() 并行执行
```

**关键实现细节：**

1. **同层并行** — 同一拓扑层的节点通过 `Promise.allSettled()` 并发执行
2. **节点输出传递** — `$node_id.output` 变量替换，支持 JSON 字段访问
3. **流式输出** — 通过 `AsyncIterable<StreamMessage>` 实时接收 AI 输出
4. **取消检测** — 每 10s 检查工作流状态，支持运行时取消
5. **活动心跳** — 每 60s 写入活动时间戳，用于僵尸检测
6. **空闲超时** — 节点无输出超过阈值自动中断
7. **重试机制** — TRANSIENT 错误默认重试 2 次，延迟 3s

### 2.7 节点输出引用系统

上游节点的输出可以在下游的 prompt 或 bash 中引用：

```yaml
nodes:
  - id: analyze
    prompt: '分析问题并输出 JSON'
    output_format: { ... }

  - id: implement
    depends_on: [analyze]
    prompt: '根据分析结果: $analyze.output 执行实现'

  - id: validate
    depends_on: [implement]
    bash: 'echo $implement.output | jq .status' # bash 中自动 shell-quote
```

实现细节：

- 正则匹配 `$([a-zA-Z_][a-zA-Z0-9_-]*)\.output(?:\.([a-zA-Z_][a-zA-Z0-9_]*))?`
- AI 节点 → 原样替换
- Bash 节点 → 自动 single-quote 包裹（防注入）
- JSON 字段 → `JSON.parse` 后提取指定 key

### 2.8 错误处理体系

三级错误分类：

| 类别        | 含义               | 处理方式              |
| ----------- | ------------------ | --------------------- |
| `FATAL`     | 认证/权限/额度不足 | 立即终止，不重试      |
| `TRANSIENT` | 网络/进程退出/超时 | 自动重试（默认 2 次） |
| `UNKNOWN`   | 无法分类           | 连续 3 次后终止       |

节点级重试配置：

```yaml
nodes:
  - id: flaky-step
    prompt: '...'
    retry:
      max_attempts: 3
      delay_ms: 5000
      on_error: all # 'transient' | 'all'
```

### 2.9 Provider 与节点的交互

```
DAG Executor                    Provider (Claude)
    │                                │
    ├─── resolveNodeProvider() ──────→│ 选择 provider + model
    │                                │
    ├─── sendQuery(prompt, cwd) ────→│ 启动子进程 / SDK 调用
    │                                │
    │←── AsyncIterable<Msg> ─────────│ 流式返回
    │    ├── { type: 'assistant', content }
    │    ├── { type: 'tool', toolName, toolInput }
    │    ├── { type: 'tool_result', output }
    │    ├── { type: 'system', content }  (警告)
    │    └── { type: 'result', sessionId, tokens, cost }
    │                                │
    └─── 累积 nodeOutputText ────────┘
```

### 2.10 事件流系统

每个节点生命周期产生事件，支持实时 UI 更新：

```
node_started → tool_started → tool_completed → ... → node_completed/node_failed
```

事件通过两个通道传播：

1. **EventEmitter** — 内存事件总线，Web UI SSE 消费
2. **Database** — 持久化到 `workflow_events` 表，支持回放

---

## 3. 工作流执行完整生命周期

```
用户输入 "fix issue #42"
    │
    ▼
Orchestrator → Router 语义匹配 → 选择 archon-fix-github-issue
    │
    ▼
Executor.startWorkflow()
    ├── 1. 创建 WorkflowRun 记录
    ├── 2. 解析隔离策略 → 创建 Git Worktree
    ├── 3. 同步 .archon/ 到 worktree
    ├── 4. 加载 YAML → 解析为 WorkflowDefinition
    ├── 5. 遥测事件 (workflow_invoked)
    │
    ▼
executeDagWorkflow()
    ├── 6. buildTopologicalLayers() → 拓扑分层
    ├── 7. 逐层执行：
    │      Layer 0: [classify-issue]
    │      Layer 1: [investigate, plan]     ← 并行
    │      Layer 2: [implement]             ← LoopNode
    │      Layer 3: [validate]              ← BashNode
    │      Layer 4: [review]
    │      Layer 5: [create-pr]
    │
    ▼
完成 → 更新 WorkflowRun status → 发送结果消息 → 清理隔离环境
```

---

## 4. 构建与部署

### 4.1 开发命令

```bash
bun run dev           # 所有包并行 watch
bun run dev:server    # 仅 server
bun run dev:web       # 仅 Web UI
bun run validate      # 类型检查 + lint + 格式 + 测试（CI 用）
```

### 4.2 二进制编译

```bash
bun run build:binaries   # Bun --compile → 平台独立二进制
bun run build:checksums  # 生成校验和
```

支持平台：macOS (arm64/x64)、Linux (arm64/x64)、Windows (x64)

### 4.3 测试

- 单元/集成测试共存于 `src/*.test.ts`
- 使用 Bun 内置测试运行器
- `bun --filter '*' --parallel test` 并行执行所有包
- 关键测试：`dag-executor.test.ts`、`orchestrator-agent.test.ts`

---

## 5. 关键实现模式总结

| 模式                    | 应用位置       | 说明                           |
| ----------------------- | -------------- | ------------------------------ |
| Kahn's Algorithm        | DAG 拓扑排序   | 层次化并行执行                 |
| Registry Pattern        | Provider 管理  | 动态注册/切换 AI 提供商        |
| Factory Pattern         | Isolation 创建 | 根据策略创建不同隔离环境       |
| AsyncIterable Streaming | AI 交互        | 流式接收 AI 输出               |
| Event Emitter           | 工作流事件     | 内存事件 + 持久化双通道        |
| Zod SuperRefine         | Schema 验证    | 无显式 discriminant 的联合类型 |
| AbortController         | 取消/超时      | 节点级中断控制                 |
| ConversationLock        | 并发控制       | 同一对话串行处理               |
| Shell Quote             | 安全性         | Bash 节点输出引用防注入        |
| Fail-Closed             | 条件求值       | 表达式错误 → 跳过节点          |
