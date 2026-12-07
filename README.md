<p align="center"><img src="web/icon.svg" width="76" alt="码坊 · PromptForge 图标"></p>
<h1 align="center">码坊 · PromptForge</h1>
<p align="center"><strong>零依赖、离线优先的开发者 Prompt A/B 评测台、本地代码片段库与轻量 HTTP/Webhook 调试器。</strong></p>
<p align="center">
  <a href="https://dkvkvk.github.io/prompt-forge/"><strong>立即在线体验 ↗</strong></a>
  · <a href="#界面预览">界面预览</a>
  · <a href="#核心功能">核心功能</a>
  · <a href="#快捷键">快捷键</a>
  · <a href="#本地运行与测试">本地运行</a>
</p>

纯原生 HTML / CSS / ES Modules 构建的本地开发工坊：无需云端中转、API Key 仅存于当前浏览器本地，支持离线模拟对比开箱体验与端到端加密归档。

![码坊 Prompt 评测台与行级版本 Diff（暖纸浅色模式）](docs/screenshots/lab-light.png)

## 界面预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/screenshots/compare-dark.png" alt="深色青苔模式下的多模型并排 A/B 对比与评分"><br>
      <sub><b>多模型并排 A/B 评测（深色青苔）</b> · 耗时/字数/Token 指标、星级评分、胜出标记与报告导出</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/screenshots/tools-light.png" alt="本地代码片段库与多环境 HTTP/Webhook 调试器"><br>
      <sub><b>片段与接口调试</b> · 6 分类代码片段库 + Dev/Staging/Prod 多环境 HTTP 调试器</sub>
    </td>
  </tr>
</table>

## 核心功能

| 模块 | 功能说明 |
| :--- | :--- |
| **多模板 Prompt 工作室** | 支持新建、复制与管理多套 Prompt 模板，内置 System Prompt 折叠区；自动识别 `{{variable}}` 动态模板变量并实时生成输入表单、统计字符数与估算 Token，支持一键复制渲染稿与复制 cURL。 |
| **版本快照与行级 Diff** | 随时将迭代稿存为带备注的 `v1 / v2 / v3` 历史快照，支持与当前编辑稿进行**红绿行级差异对比（Diff）**及一键恢复。 |
| **多模型并排 A/B 评测** | 支持配置 2–3 个 OpenAI 兼容接口（如 DeepSeek、OpenAI、本机 Ollama），并行流式 SSE 输出（自动兼容标准 JSON 回退）；实时展示耗时（ms）、字符数与估算 Token，支持**星级打分、标记胜出模型**并一键导出完整 **Markdown 评测报告**；未填 Key 时内置离线模拟对比模式。 |
| **本地代码片段库** | 覆盖 `Shell / SQL / Regex / JSON / JS / HTTP` 六大高频开发分类与预置工程片段，支持关键词搜索、标签筛选、快速增改以及 `Ctrl+K` 全局速查回车直接复制。 |
| **多环境 HTTP / Webhook 调试器** | 支持 `Dev / Staging / Prod` 三套环境变量切换，在 URL、Headers 与 Body 中无缝插值 `{{ENV_VAR}}`；支持 `GET / POST / PUT / PATCH / DELETE`、Body **一键格式化 / 压缩 JSON**、响应状态与耗时预览、请求历史及导出 cURL。 |
| **安全脱敏与加密备份** | 所有 API Key 仅存本机 `localStorage`；明文 JSON 导出默认自动剥离 API Key 与敏感请求头，同时提供基于 Web Crypto API（`PBKDF2-SHA256 + AES-256-GCM`）的离线口令加密备份与多标签页冲突检测。 |

## 快捷键

| 快捷键 | 说明 |
| :--- | :--- |
| `Ctrl+K` / `⌘K` | 打开全局片段速查与命令面板（选中片段回车直接复制） |
| `Ctrl+Enter` | 在 Prompt 评测台发起多模型并排对比 |
| `1` / `2` / `3` | 切换「Prompt 评测台 / 片段与接口 / 模型与备份」 |
| `?` / `Esc` | 打开快捷键说明 / 关闭弹窗 |

## 本地运行与测试

需要 Node.js 20+（零 `npm install` 依赖）。

```bash
# 语法与 manifest 检查
npm run check

# 运行单元测试与安全回归测试
npm test

# 本地静态预览（任选其一）
npx serve web
# 或
python -m http.server 8080 -d web
```

仓库已配置 `.github/workflows/pages.yml` 与 `.github/workflows/ci.yml`，推送至 `main` 分支自动执行检查、回归测试并部署至 GitHub Pages。

---

<sub>属于 <b>素笺工坊 · Folio Suite</b> 离线优先工具系列 · 同系列：<a href="https://github.com/dkvkvk/verba-folio">素笺研习 Verba Folio</a> · <a href="https://github.com/dkvkvk/clear-ledger">素账 ClearLedger</a> · <a href="https://github.com/dkvkvk/paper-folio">研笺 PaperFolio</a> · <a href="https://github.com/dkvkvk/quiet-desk">静案 QuietDesk</a></sub>
