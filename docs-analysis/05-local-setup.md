# Archon 本地运行步骤

> 基于已克隆到 `/Users/louis.ning/project/github/Archon` 的源码

---

## 前置条件

### 1. 安装 Bun（≥ 1.3）

```bash
curl -fsSL https://bun.sh/install | bash
source ~/.bashrc  # 或 source ~/.zshrc
bun --version     # 确认 >= 1.3
```

### 2. 安装 Claude Code

```bash
curl -fsSL https://claude.ai/install.sh | bash
claude --version  # 确认安装成功
```

首次使用需登录：

```bash
claude /login
```

### 3. 安装 GitHub CLI（可选，用于 PR/Issue 操作）

```bash
brew install gh
gh auth login
```

---

## 安装依赖

```bash
cd /Users/louis.ning/project/github/Archon
bun install
```

---

## 配置

### 方式 A：最小配置（推荐）

使用 Claude Code 的全局认证，无需额外配置：

```bash
cp .env.example .env
```

确认 `.env` 中：

```env
CLAUDE_USE_GLOBAL_AUTH=true
DEFAULT_AI_ASSISTANT=claude
```

### 方式 B：使用 API Key

```bash
cp .env.example .env
```

编辑 `.env`：

```env
CLAUDE_USE_GLOBAL_AUTH=false
CLAUDE_API_KEY=sk-ant-xxxxx      # 你的 Anthropic API Key
DEFAULT_AI_ASSISTANT=claude
GH_TOKEN=ghp_xxxxx              # GitHub Token（可选）
```

---

## 运行方式

### 方式 1：通过 Claude Code（推荐日常使用）

进入你的**目标项目**（不是 Archon 仓库本身），然后：

```bash
cd /path/to/your-project
claude
```

在 Claude Code 中输入：

```
Set up Archon
```

向导会：

1. 将 Archon skill 复制到你的项目
2. 配置认证
3. 之后你可以直接说 "Use archon to fix issue #42"

### 方式 2：启动 Server + Web UI

```bash
cd /Users/louis.ning/project/github/Archon

# 启动后端服务（默认端口 3090）
bun run dev:server
```

另一个终端启动前端：

```bash
cd /Users/louis.ning/project/github/Archon
bun run dev:web
```

访问：http://localhost:5173（Vite dev server，会代理到 3090）

### 方式 3：全栈开发模式

```bash
cd /Users/louis.ning/project/github/Archon
bun run dev   # 所有包并行 watch（server + web + 其他）
```

### 方式 4：CLI 直接使用

```bash
cd /Users/louis.ning/project/github/Archon

# 运行 CLI 命令
bun run cli -- workflow list
bun run cli -- workflow run archon-assist --message "hello"
```

### 方式 5：Docker（生产级部署）

```bash
cd /Users/louis.ning/project/github/Archon
cp .env.example .env
# 编辑 .env 填入必要的 keys

docker-compose up -d
```

访问：http://localhost:3090

如需 PostgreSQL：

```bash
docker-compose --profile with-db up -d
```

---

## 验证运行

### 检查服务健康

```bash
# Server 启动后
curl http://localhost:3090/health
```

### 运行测试

```bash
bun run test           # 所有包测试
bun run type-check     # 类型检查
bun run lint           # 代码检查
bun run validate       # 全量验证（CI 等价）
```

### 注册项目

在 Web UI 中：

1. 点击 Chat 侧栏的 **+** 按钮
2. 输入项目的 GitHub URL 或本地路径
3. 开始对话

或通过 CLI：

```bash
bun run cli -- codebase register /path/to/your-project
```

---

## 使用示例

### Web UI 对话

打开 http://localhost:5173，选择项目后输入：

```
Fix the login timeout bug in issue #42
```

### CLI 运行工作流

```bash
# 列出工作流
bun run cli -- workflow list

# 运行指定工作流
bun run cli -- workflow run archon-idea-to-pr \
  --project /path/to/project \
  --message "Add dark mode support to settings page"
```

### 通过 Claude Code

```bash
cd /path/to/your-project
claude
```

```
Use archon to implement user authentication with JWT
```

---

## 常见问题

### Q: `CLAUDE_BIN_PATH` 报错

设置环境变量：

```bash
export CLAUDE_BIN_PATH="$HOME/.local/bin/claude"
```

或在 `~/.archon/config.yaml` 中：

```yaml
assistants:
  claude:
    claudeBinaryPath: ~/.local/bin/claude
```

### Q: 端口冲突

修改 `.env`：

```env
PORT=3091
```

### Q: 数据库位置

默认 SQLite 在 `~/.archon/archon.db`。覆盖：

```env
DATABASE_URL=postgresql://user:pass@localhost:5432/archon
```

### Q: 关闭遥测

```bash
export ARCHON_TELEMETRY_DISABLED=1
# 或
export DO_NOT_TRACK=1
```

---

## 目录结构快速参考

```
~/.archon/                    ← Archon 用户数据目录
├── config.yaml              ← 全局配置
├── archon.db                ← SQLite 数据库
├── workflows/               ← 全局工作流
├── commands/                ← 全局命令
└── telemetry-id             ← 匿名遥测 UUID

<your-project>/
└── .archon/                 ← 项目级配置
    ├── config.yaml          ← 项目配置
    ├── workflows/           ← 项目工作流
    ├── commands/            ← 项目命令
    └── scripts/             ← 钩子脚本
```
