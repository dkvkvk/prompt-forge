# 码坊 · PromptForge

零依赖、离线优先的开发者 **Prompt A/B 评测台、本地代码片段库与轻量 HTTP/Webhook 调试器**（纯原生 HTML / CSS / ES Modules PWA）。

## 核心功能

### 1. Prompt 评测台（Prompt Lab）
- **`{{variable}}` 自动识别**：输入任意 `{{language}}`、`{{task}}` 等模板变量，实时生成动态表单并计算字符数与估算 Token。
- **版本快照与行级 Diff**：一键保存 `v1 / v2 / v3` 历史快照，支持与当前编辑稿行级对比及一键恢复。
- **多模型并排对比**：支持配置 2–3 个 OpenAI 兼容接口（Base URL、Model ID、API Key、Temperature），并行流式 SSE 输出（自动兼容标准 JSON 回退），实时显示 **耗时 (ms)**、**字符数** 与 **估算 Token**。
- **开箱即用离线模拟对比**：未填写 API Key 时自动启用内置离线模拟对比模式，并支持一键 **复制渲染稿** 与 **复制 cURL**。

### 2. 片段与接口（Snippets & HTTP）
- **本地代码片段库**：内置 `Shell / SQL / Regex / JSON / JS / HTTP` 6 大分类与 6 条高频工程片段，支持关键词搜索、标签筛选、快速新增/编辑与一键复制。
- **轻量 HTTP / Webhook 调试器**：支持 `GET / POST / PUT / PATCH / DELETE`、JSON Headers、Body 编辑、响应状态/耗时/格式化预览、最近请求历史以及 **导出 cURL**。

### 3. 模型与备份（Models & Backup）
- **本地模型配置**：所有 API Key 仅存储在当前浏览器 `localStorage` 中，不经过任何第三方中转。
- **外观定制**：支持 `跟随系统 / 浅色 / 深色` 主题与 `暖纸 / 青苔` 双色系。
- **明文 & AES-256-GCM 加密备份**：支持明文 JSON 导出/导入，以及基于原生 Web Crypto API（PBKDF2-SHA256 + AES-256-GCM）的离线口令加密备份。

### 4. 效率快捷键
- `Ctrl+K` / `⌘K`：打开全局片段速查与命令面板（搜索片段后回车直接复制）。
- `Ctrl+Enter`：在评测台直接发起并排对比。
- `1 / 2 / 3`：快速切换三个主视图；`?` 查看快捷键列表。

## 本地运行与测试

```bash
# 语法与 manifest 检查
npm run check

# 运行单元测试（Node.js >= 20）
npm test
```

使用任意静态服务器预览 `web/` 目录即可体验完整 PWA 与离线缓存能力。
