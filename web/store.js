/**
 * PromptForge State Store, Snippet Vault Search & AES-256-GCM Encrypted Backup
 * Local-first persistence with schema normalization and zero external dependencies.
 */

import { parseHttpUrl } from "./prompt-engine.js";

export const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
export const STORAGE_KEY = "promptforge.state.v1";
export const SNIPPET_CATEGORIES = ["Shell", "SQL", "Regex", "JSON", "JS", "HTTP"];
export const HTTP_ENV_KEYS = ["dev", "staging", "prod"];
export const MIN_PASSPHRASE_LENGTH = 8;
export const MIN_PBKDF2_ITERATIONS = 100000;
export const MAX_PBKDF2_ITERATIONS = 600000;
export const DEFAULT_PBKDF2_ITERATIONS = 120000;

const SENSITIVE_ENV_KEY_PATTERN = /(?:key|token|secret|password|passwd|pwd|credential|auth|cookie|signature)/i;

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-auth-token",
  "x-access-token",
  "x-session-token",
  "x-amz-security-token",
  "ocp-apim-subscription-key"
]);

const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function sanitizeUrlCredentials(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    const sensitiveKeys = [...url.searchParams.keys()].filter((key) =>
      /(?:key|token|secret|password|credential|signature|authorization)$|^(?:auth|sig|code|session)$/i.test(key.replace(/[^a-z0-9]/gi, ""))
    );
    if (!url.username && !url.password && !url.hash && !sensitiveKeys.length) return raw;
    url.username = "";
    url.password = "";
    url.hash = "";
    for (const key of sensitiveKeys) url.searchParams.delete(key);
    return url.href;
  } catch {
    return "";
  }
}

function sanitizeHeadersText(headersText) {
  const raw = String(headersText || "").trim();
  if (!raw) return "";
  try {
    const parsed = JSON.parse(raw);
    if (!isPlainObject(parsed)) return "{}";
    const cleaned = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (DANGEROUS_KEYS.has(key)) continue;
      if (SENSITIVE_HEADER_NAMES.has(key.trim().toLowerCase())) continue;
      cleaned[key] = val;
    }
    return JSON.stringify(cleaned, null, 2);
  } catch {
    return "{}";
  }
}

function sanitizeHttpUrl(rawUrl) {
  const raw = String(rawUrl || "").trim();
  if (!raw) return "";
  if (raw.includes("{{")) {
    // Strip embedded userinfo or sensitive query parameters if possible while preserving {{ENV}} placeholders
    const [beforeQuery, queryPart] = raw.split("?");
    const cleanedBase = beforeQuery.replace(/^(https?:\/\/)[^/@]+@/i, "$1").split("#")[0];
    if (!queryPart) return cleanedBase;
    const cleanParams = queryPart
      .split("#")[0]
      .split("&")
      .filter((pair) => {
        const key = decodeURIComponent(pair.split("=")[0] || "");
        return !/(?:key|token|secret|password|credential|signature|authorization)$|^(?:auth|sig|code|session)$/i.test(
          key.replace(/[^a-z0-9]/gi, "")
        );
      });
    return cleanParams.length > 0 ? `${cleanedBase}?${cleanParams.join("&")}` : cleanedBase;
  }
  return sanitizeUrlCredentials(raw);
}

function sanitizeEnvironments(environments) {
  const cleaned = {};
  for (const envKey of HTTP_ENV_KEYS) {
    const envMap = isPlainObject(environments?.[envKey]) ? environments[envKey] : {};
    const safeMap = {};
    for (const [k, v] of Object.entries(envMap)) {
      if (DANGEROUS_KEYS.has(k)) continue;
      if (SENSITIVE_ENV_KEY_PATTERN.test(k)) {
        safeMap[k] = "";
      } else if (/^https?:\/\//i.test(String(v || "").trim())) {
        safeMap[k] = sanitizeUrlCredentials(v);
      } else {
        safeMap[k] = String(v ?? "");
      }
    }
    cleaned[envKey] = safeMap;
  }
  return cleaned;
}

export function createDefaultModels() {
  return [
    {
      id: "model_deepseek",
      name: "DeepSeek Chat",
      baseUrl: "https://api.deepseek.com/v1",
      modelId: "deepseek-chat",
      apiKey: "",
      temperature: 0.4
    },
    {
      id: "model_gpt4o_mini",
      name: "GPT-4o Mini",
      baseUrl: "https://api.openai.com/v1",
      modelId: "gpt-4o-mini",
      apiKey: "",
      temperature: 0.7
    },
    {
      id: "model_local_ollama",
      name: "Ollama Local (Qwen)",
      baseUrl: "http://localhost:11434/v1",
      modelId: "qwen2.5-coder:7b",
      apiKey: "",
      temperature: 0.2
    }
  ];
}

export function createDefaultSnippets() {
  const now = new Date().toISOString();
  return [
    {
      id: "snip_shell_ports",
      title: "查看占用端口的进程并优雅终止",
      category: "Shell",
      tags: ["port", "lsof", "debug"],
      note: "macOS / Linux 快速定位端口冲突",
      code: "lsof -nP -iTCP:3000 -sTCP:LISTEN\n# 优雅终止指定 PID\nkill -TERM <PID>",
      updatedAt: now
    },
    {
      id: "snip_sql_dedup",
      title: "按分组保留最新一条记录（窗口函数去重）",
      category: "SQL",
      tags: ["postgres", "window", "dedup"],
      note: "适用于 PostgreSQL / MySQL 8+ / SQLite 3.25+",
      code: "WITH ranked AS (\n  SELECT *,\n         ROW_NUMBER() OVER (PARTITION BY user_id ORDER BY updated_at DESC) AS rn\n  FROM events\n)\nSELECT * FROM ranked WHERE rn = 1;",
      updatedAt: now
    },
    {
      id: "snip_regex_vars",
      title: "匹配双大括号模板变量 {{varName}}",
      category: "Regex",
      tags: ["template", "prompt", "extract"],
      note: "兼容中英文、下划线与点号路径",
      code: "/\\{\\{\\s*([a-zA-Z0-9_\\-\\u4e00-\\u9fa5.]+)\\s*\\}\\}/g",
      updatedAt: now
    },
    {
      id: "snip_json_webhook",
      title: "Webhook 事件标准载荷模板",
      category: "JSON",
      tags: ["webhook", "payload", "event"],
      note: "含幂等 ID、时间戳与业务负载",
      code: "{\n  \"event_id\": \"evt_20261206_001\",\n  \"type\": \"deployment.succeeded\",\n  \"timestamp\": \"2026-12-06T12:00:00Z\",\n  \"data\": {\n    \"service\": \"prompt-forge\",\n    \"env\": \"production\",\n    \"duration_ms\": 412\n  }\n}",
      updatedAt: now
    },
    {
      id: "snip_js_retry",
      title: "指数退避异步重试封装（零依赖）",
      category: "JS",
      tags: ["async", "retry", "fetch"],
      note: "适合不稳定网络或速率限制接口",
      code: "export async function withRetry(fn, retries = 3, baseMs = 300) {\n  for (let i = 0; i <= retries; i++) {\n    try {\n      return await fn();\n    } catch (err) {\n      if (i === retries) throw err;\n      await new Promise((r) => setTimeout(r, baseMs * 2 ** i));\n    }\n  }\n}",
      updatedAt: now
    },
    {
      id: "snip_http_sse",
      title: "OpenAI 兼容流式对话 cURL 模板",
      category: "HTTP",
      tags: ["curl", "openai", "sse"],
      note: "直接测试 /v1/chat/completions 流式输出",
      code: "curl -N https://api.openai.com/v1/chat/completions \\\n  -H 'Content-Type: application/json' \\\n  -H \"Authorization: Bearer $OPENAI_API_KEY\" \\\n  -d '{\"model\":\"gpt-4o-mini\",\"stream\":true,\"messages\":[{\"role\":\"user\",\"content\":\"Hello\"}]}'",
      updatedAt: now
    }
  ];
}

export function createDefaultTemplates() {
  const archUserPrompt = [
    "请以资深 {{language}} 架构师的视角，完成以下任务：",
    "任务目标：{{task}}",
    "约束条件：{{constraints}}",
    "",
    "请输出：",
    "1. 关键设计取舍（3 条以内）",
    "2. 可直接运行的核心实现代码",
    "3. 至少 2 个边界测试用例"
  ].join("\n");

  const sqlUserPrompt = [
    "请以数据库性能优化专家的视角，对以下 {{dialect}} 慢查询进行诊断：",
    "",
    "表结构与索引定义：",
    "{{schema}}",
    "",
    "待优化 SQL：",
    "{{query}}",
    "",
    "请输出：",
    "1. 执行计划瓶颈分析（全表扫描 / 回表 / 排序等）",
    "2. 推荐的联合索引或覆盖索引 DDL（含字段顺序理由）",
    "3. 改写后的等价高效 SQL 及预期收益"
  ].join("\n");

  const prUserPrompt = [
    "请面向 {{audience}}，将以下技术变更 / PR Diff 精炼为结构化发布摘要：",
    "",
    "变更内容：",
    "{{diff}}",
    "",
    "请输出：",
    "1. 一句话核心价值（不超过 30 字）",
    "2. 关键改动清单（按 功能 / 修复 / 风险 分类）",
    "3. 回归验证要点与潜在破坏性变更提醒"
  ].join("\n");

  return [
    {
      id: "tpl_arch_review",
      title: "代码架构与边界审阅模板",
      systemPrompt: "你是一位克制、严谨、注重工程可维护性的资深软件工程师，回答直击要点。",
      userPrompt: archUserPrompt,
      variables: {
        language: "TypeScript / Node.js",
        task: "设计一个支持并发限流与超时取消的轻量任务队列",
        constraints: "零外部依赖、代码不超过 60 行、支持 AbortSignal"
      },
      snapshots: [
        {
          id: "snap_initial_v1",
          version: 1,
          label: "v1",
          note: "初始基线版本",
          title: "代码架构与边界审阅模板",
          systemPrompt: "你是一位克制、严谨的软件工程师。",
          userPrompt: "请使用 {{language}} 实现：{{task}}。\n约束：{{constraints}}。",
          variables: {
            language: "TypeScript / Node.js",
            task: "设计一个轻量任务队列",
            constraints: "零外部依赖"
          },
          createdAt: "2026-12-06T09:00:00.000Z"
        }
      ]
    },
    {
      id: "tpl_sql_perf",
      title: "SQL 慢查询与索引诊断",
      systemPrompt: "你是一位精通查询优化器与索引设计的数据库内核工程师，给出可落地的 DDL 与改写建议。",
      userPrompt: sqlUserPrompt,
      variables: {
        dialect: "PostgreSQL 16",
        schema: "orders(id PK, tenant_id, status, created_at, total_cents); INDEX idx_status(status)",
        query: "SELECT id, total_cents FROM orders WHERE tenant_id = 42 AND status = 'paid' ORDER BY created_at DESC LIMIT 20;"
      },
      snapshots: [
        {
          id: "snap_sql_v1",
          version: 1,
          label: "v1",
          note: "SQL 诊断初始模板",
          title: "SQL 慢查询与索引诊断",
          systemPrompt: "你是一位精通查询优化器与索引设计的数据库内核工程师，给出可落地的 DDL 与改写建议。",
          userPrompt: sqlUserPrompt,
          variables: {
            dialect: "PostgreSQL 16",
            schema: "orders(id PK, tenant_id, status, created_at, total_cents); INDEX idx_status(status)",
            query: "SELECT id, total_cents FROM orders WHERE tenant_id = 42 AND status = 'paid' ORDER BY created_at DESC LIMIT 20;"
          },
          createdAt: "2026-12-07T09:00:00.000Z"
        }
      ]
    },
    {
      id: "tpl_pr_summary",
      title: "技术文档 / PR 变更精炼总结",
      systemPrompt: "你是一位擅长技术写作的资深研发负责人，提炼精准、无冗余形容词、突出影响面。",
      userPrompt: prUserPrompt,
      variables: {
        audience: "后端研发团队与值班 SRE",
        diff: "1) 将登录 Token 缓存切换为滑动过期 TTL=30m；2) 为 /v2/webhooks 增加指数退避重试与幂等键校验；3) 移除旧版 MD5 签名兼容分支。"
      },
      snapshots: [
        {
          id: "snap_pr_v1",
          version: 1,
          label: "v1",
          note: "PR 变更总结初始模板",
          title: "技术文档 / PR 变更精炼总结",
          systemPrompt: "你是一位擅长技术写作的资深研发负责人，提炼精准、无冗余形容词、突出影响面。",
          userPrompt: prUserPrompt,
          variables: {
            audience: "后端研发团队与值班 SRE",
            diff: "1) 将登录 Token 缓存切换为滑动过期 TTL=30m；2) 为 /v2/webhooks 增加指数退避重试与幂等键校验；3) 移除旧版 MD5 签名兼容分支。"
          },
          createdAt: "2026-12-07T09:05:00.000Z"
        }
      ]
    }
  ];
}

export function createDefaultHttpEnvironments() {
  return {
    dev: {
      BASE_URL: "https://httpbin.org",
      API_VERSION: "v1"
    },
    staging: {
      BASE_URL: "https://staging.api.example.com",
      API_VERSION: "v1"
    },
    prod: {
      BASE_URL: "https://api.example.com",
      API_VERSION: "v2"
    }
  };
}

function applyTemplateToPromptLab(promptLab, tpl) {
  promptLab.activeTemplateId = tpl.id;
  promptLab.title = tpl.title;
  promptLab.systemPrompt = tpl.systemPrompt;
  promptLab.userPrompt = tpl.userPrompt;
  promptLab.variables = tpl.variables;
  promptLab.snapshots = tpl.snapshots;
  return promptLab;
}

export function getActiveTemplate(promptLab) {
  const templates = Array.isArray(promptLab?.templates) ? promptLab.templates : [];
  if (templates.length === 0) return null;
  return templates.find((t) => t.id === promptLab.activeTemplateId) || templates[0];
}

export function syncActiveTemplate(promptLab) {
  const tpl = getActiveTemplate(promptLab);
  if (!tpl) return null;
  tpl.title = String(promptLab.title ?? "");
  tpl.systemPrompt = String(promptLab.systemPrompt ?? "");
  tpl.userPrompt = String(promptLab.userPrompt ?? "");
  tpl.variables = promptLab.variables && typeof promptLab.variables === "object" ? promptLab.variables : {};
  tpl.snapshots = Array.isArray(promptLab.snapshots) ? promptLab.snapshots : [];
  return tpl;
}

export function switchPromptTemplate(promptLab, templateId) {
  syncActiveTemplate(promptLab);
  const target = (promptLab.templates || []).find((t) => t.id === templateId);
  if (!target) return null;
  applyTemplateToPromptLab(promptLab, target);
  return target;
}

export function createPromptTemplate(promptLab, overrides = {}) {
  syncActiveTemplate(promptLab);
  const templates = Array.isArray(promptLab.templates) ? promptLab.templates : (promptLab.templates = []);
  const nextIndex = templates.length + 1;
  const tpl = {
    id: overrides.id || `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: typeof overrides.title === "string" && overrides.title.trim() ? overrides.title.trim() : `新建 Prompt 模板 ${nextIndex}`,
    systemPrompt: typeof overrides.systemPrompt === "string" ? overrides.systemPrompt : "",
    userPrompt: typeof overrides.userPrompt === "string" ? overrides.userPrompt : "请围绕 {{topic}} 输出简洁、可落地的方案：",
    variables: isPlainObject(overrides.variables) ? normalizeVariables(overrides.variables, {}) : { topic: "" },
    snapshots: Array.isArray(overrides.snapshots) ? normalizeSnapshots(overrides.snapshots, []) : []
  };
  templates.push(tpl);
  applyTemplateToPromptLab(promptLab, tpl);
  return tpl;
}

export function duplicatePromptTemplate(promptLab, templateId) {
  syncActiveTemplate(promptLab);
  const templates = Array.isArray(promptLab.templates) ? promptLab.templates : [];
  const source = templates.find((t) => t.id === templateId) || getActiveTemplate(promptLab);
  if (!source) return null;
  const clone = {
    id: `tpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: `${source.title || "未命名模板"}（副本）`,
    systemPrompt: source.systemPrompt || "",
    userPrompt: source.userPrompt || "",
    variables: { ...(source.variables || {}) },
    snapshots: (source.snapshots || []).map((s, idx) => ({
      ...s,
      id: `snap_${Date.now().toString(36)}_${idx}_${Math.random().toString(36).slice(2, 5)}`,
      variables: { ...(s.variables || {}) }
    }))
  };
  templates.push(clone);
  applyTemplateToPromptLab(promptLab, clone);
  return clone;
}

export function deletePromptTemplate(promptLab, templateId) {
  const templates = Array.isArray(promptLab.templates) ? promptLab.templates : [];
  if (templates.length <= 1) return { ok: false, error: "至少保留 1 个 Prompt 模板" };
  const idx = templates.findIndex((t) => t.id === templateId);
  if (idx < 0) return { ok: false, error: "未找到目标模板" };
  templates.splice(idx, 1);
  const next = templates[Math.min(idx, templates.length - 1)] || templates[0];
  applyTemplateToPromptLab(promptLab, next);
  return { ok: true, activeTemplate: next };
}

export function createDefaultState() {
  const models = createDefaultModels();
  const templates = createDefaultTemplates();
  const active = templates[0];

  return {
    schemaVersion: 2,
    _rev: 0,
    settings: {
      theme: "system", // "system" | "light" | "dark"
      palette: "paper", // "paper" | "moss"
      demoMode: true
    },
    promptLab: {
      activeTemplateId: active.id,
      templates,
      title: active.title,
      systemPrompt: active.systemPrompt,
      userPrompt: active.userPrompt,
      variables: active.variables,
      selectedModelIds: [models[0].id, models[1].id],
      snapshots: active.snapshots
    },
    models,
    snippets: createDefaultSnippets(),
    httpClient: {
      method: "POST",
      url: "{{BASE_URL}}/post",
      headersText: JSON.stringify(
        {
          "Content-Type": "application/json",
          "X-Client": "PromptForge-Local",
          "X-Api-Version": "{{API_VERSION}}"
        },
        null,
        2
      ),
      bodyText: JSON.stringify(
        {
          event: "prompt.benchmark",
          model: "gpt-4o-mini",
          latency_ms: 342
        },
        null,
        2
      ),
      activeEnv: "dev",
      environments: createDefaultHttpEnvironments(),
      history: []
    }
  };
}

function normalizeVariables(rawVars, fallbackVars) {
  if (!isPlainObject(rawVars)) return { ...fallbackVars };
  const clean = {};
  for (const [k, v] of Object.entries(rawVars)) {
    if (DANGEROUS_KEYS.has(k)) continue;
    clean[String(k)] = v == null ? "" : String(v);
  }
  return clean;
}

function normalizeSnapshots(rawSnapshots, fallbackSnapshots) {
  if (!Array.isArray(rawSnapshots)) return fallbackSnapshots;
  return rawSnapshots
    .filter((s) => isPlainObject(s))
    .map((s, idx) => {
      const version = Number.isInteger(Number(s.version)) && Number(s.version) > 0 ? Number(s.version) : idx + 1;
      return {
        id: String(s.id || `snap_${idx + 1}`),
        version,
        label: String(s.label || `v${version}`),
        note: String(s.note || ""),
        title: String(s.title || "未命名 Prompt"),
        systemPrompt: String(s.systemPrompt || ""),
        userPrompt: String(s.userPrompt || ""),
        variables: normalizeVariables(s.variables, {}),
        createdAt: String(s.createdAt || "")
      };
    });
}

function normalizeHttpHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  return rawHistory
    .filter((h) => isPlainObject(h))
    .slice(0, 20)
    .map((h, idx) => ({
      id: String(h.id || `req_${idx + 1}`),
      method: ALLOWED_HTTP_METHODS.has(h.method) ? h.method : "GET",
      url: String(h.url || ""),
      headersText: String(h.headersText || ""),
      bodyText: String(h.bodyText || ""),
      status: Number.isFinite(Number(h.status)) ? Math.max(0, Math.round(Number(h.status))) : 0,
      latencyMs: Number.isFinite(Number(h.latencyMs)) ? Math.max(0, Math.round(Number(h.latencyMs))) : 0,
      time: String(h.time || "")
    }));
}

function normalizeTemplate(rawTpl, idx, fallbackTpl) {
  const fb = fallbackTpl || {
    id: `tpl_${idx + 1}`,
    title: `Prompt 模板 ${idx + 1}`,
    systemPrompt: "",
    userPrompt: "",
    variables: {},
    snapshots: []
  };
  return {
    id: String(rawTpl?.id || fb.id || `tpl_${idx + 1}`),
    title: typeof rawTpl?.title === "string" ? rawTpl.title : fb.title,
    systemPrompt: typeof rawTpl?.systemPrompt === "string" ? rawTpl.systemPrompt : fb.systemPrompt,
    userPrompt: typeof rawTpl?.userPrompt === "string" ? rawTpl.userPrompt : fb.userPrompt,
    variables: normalizeVariables(rawTpl?.variables, fb.variables || {}),
    snapshots: normalizeSnapshots(rawTpl?.snapshots, fb.snapshots || [])
  };
}

function normalizeHttpEnvironments(rawEnvs, fallbackEnvs) {
  const result = {};
  for (const envKey of HTTP_ENV_KEYS) {
    const fb = fallbackEnvs[envKey] || {};
    result[envKey] = isPlainObject(rawEnvs?.[envKey])
      ? normalizeVariables(rawEnvs[envKey], fb)
      : { ...fb };
  }
  return result;
}

export function normalizeState(raw) {
  const base = createDefaultState();
  if (!isPlainObject(raw)) return base;

  const settings = {
    theme: ["system", "light", "dark"].includes(raw.settings?.theme) ? raw.settings.theme : base.settings.theme,
    palette: ["paper", "moss"].includes(raw.settings?.palette) ? raw.settings.palette : base.settings.palette,
    demoMode: typeof raw.settings?.demoMode === "boolean" ? raw.settings.demoMode : base.settings.demoMode
  };

  const models = Array.isArray(raw.models) && raw.models.length > 0
    ? raw.models
        .filter((m) => isPlainObject(m))
        .map((m, idx) => ({
          id: String(m.id || `model_${idx + 1}`),
          name: String(m.name || `模型 ${idx + 1}`),
          baseUrl: String(m.baseUrl || "https://api.openai.com/v1"),
          modelId: String(m.modelId || "gpt-4o-mini"),
          apiKey: String(m.apiKey || ""),
          temperature: Number.isFinite(Number(m.temperature)) ? Math.min(2, Math.max(0, Number(m.temperature))) : 0.7
        }))
    : base.models;
  const safeModels = models.length > 0 ? models : base.models;

  const validModelIds = new Set(safeModels.map((m) => m.id));
  const rawSelected = Array.isArray(raw.promptLab?.selectedModelIds)
    ? raw.promptLab.selectedModelIds.filter((id) => validModelIds.has(id))
    : [];

  let templates;
  let activeTpl;

  if (Array.isArray(raw.promptLab?.templates) && raw.promptLab.templates.length > 0) {
    const seenIds = new Set();
    templates = raw.promptLab.templates
      .filter((t) => isPlainObject(t))
      .map((t, idx) => {
        const normalized = normalizeTemplate(t, idx, base.promptLab.templates[idx]);
        if (seenIds.has(normalized.id)) normalized.id = `${normalized.id}_${idx + 1}`;
        seenIds.add(normalized.id);
        return normalized;
      });
    if (templates.length === 0) templates = base.promptLab.templates;
    activeTpl = templates.find((t) => t.id === raw.promptLab?.activeTemplateId) || templates[0];

    // Preserve direct top-level title mutations (backward-compat with v1 callers/tests)
    if (
      typeof raw.promptLab?.title === "string" &&
      raw.promptLab.title !== activeTpl.title &&
      !templates.some((t) => t.id !== activeTpl.id && t.title === raw.promptLab.title)
    ) {
      activeTpl.title = raw.promptLab.title;
    }
  } else {
    // Migrate v1 single-template promptLab state to v2 multi-template library
    const migratedFirst = {
      id: base.promptLab.templates[0].id,
      title: typeof raw.promptLab?.title === "string" ? raw.promptLab.title : base.promptLab.title,
      systemPrompt: typeof raw.promptLab?.systemPrompt === "string" ? raw.promptLab.systemPrompt : base.promptLab.systemPrompt,
      userPrompt: typeof raw.promptLab?.userPrompt === "string" ? raw.promptLab.userPrompt : base.promptLab.userPrompt,
      variables: normalizeVariables(raw.promptLab?.variables, base.promptLab.variables),
      snapshots: normalizeSnapshots(raw.promptLab?.snapshots, base.promptLab.snapshots)
    };
    templates = [migratedFirst, ...base.promptLab.templates.slice(1)];
    activeTpl = migratedFirst;
  }

  const promptLab = {
    activeTemplateId: activeTpl.id,
    templates,
    title: activeTpl.title,
    systemPrompt: activeTpl.systemPrompt,
    userPrompt: activeTpl.userPrompt,
    variables: activeTpl.variables,
    selectedModelIds: rawSelected.length > 0 ? rawSelected.slice(0, 3) : safeModels.slice(0, 2).map((m) => m.id),
    snapshots: activeTpl.snapshots
  };

  const snippets = Array.isArray(raw.snippets)
    ? raw.snippets
        .filter((s) => isPlainObject(s))
        .map((s, idx) => ({
          id: String(s.id || `snip_${idx + 1}`),
          title: String(s.title || "未命名片段"),
          category: SNIPPET_CATEGORIES.includes(s.category) ? s.category : "JS",
          tags: Array.isArray(s.tags) ? s.tags.map((t) => String(t).trim()).filter(Boolean) : [],
          note: String(s.note || ""),
          code: String(s.code || ""),
          updatedAt: String(s.updatedAt || new Date().toISOString())
        }))
    : base.snippets;

  const httpClient = {
    method: ALLOWED_HTTP_METHODS.has(raw.httpClient?.method)
      ? raw.httpClient.method
      : base.httpClient.method,
    url: typeof raw.httpClient?.url === "string" ? raw.httpClient.url : base.httpClient.url,
    headersText: typeof raw.httpClient?.headersText === "string" ? raw.httpClient.headersText : base.httpClient.headersText,
    bodyText: typeof raw.httpClient?.bodyText === "string" ? raw.httpClient.bodyText : base.httpClient.bodyText,
    activeEnv: HTTP_ENV_KEYS.includes(raw.httpClient?.activeEnv) ? raw.httpClient.activeEnv : base.httpClient.activeEnv,
    environments: normalizeHttpEnvironments(raw.httpClient?.environments, base.httpClient.environments),
    history: normalizeHttpHistory(raw.httpClient?.history)
  };

  const rev = Number.isSafeInteger(raw._rev) && raw._rev >= 0 ? raw._rev : 0;

  return {
    schemaVersion: 2,
    _rev: rev,
    settings,
    promptLab,
    models: safeModels,
    snippets,
    httpClient
  };
}

export function loadState(storage) {
  try {
    if (storage === undefined) storage = globalThis.localStorage;
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

export function saveState(state, storage, options = {}) {
  const localRev = Number.isSafeInteger(state?._rev) && state._rev >= 0 ? state._rev : 0;
  try {
    const target = storage === undefined ? globalThis.localStorage : storage;
    if (!target) throw new Error("当前环境不支持本地存储。");

    const saved = target.getItem(STORAGE_KEY);
    let storedRev = 0;
    if (saved !== null && saved !== undefined) {
      const existing = JSON.parse(saved);
      if (Number.isSafeInteger(existing?._rev) && existing._rev >= 0) storedRev = existing._rev;
    }
    if (!options.force && (options.conflict || storedRev !== localRev)) {
      return { ok: false, rev: storedRev, conflict: true, error: "检测到其他标签页已更新数据，请同步后再保存。" };
    }

    const rev = Math.max(storedRev, localRev) + 1;
    if (!Number.isSafeInteger(rev)) throw new Error("本地数据版本号超出范围。");
    const payload = { ...state, _rev: rev };
    target.setItem(STORAGE_KEY, JSON.stringify(payload));
    state._rev = rev;
    return { ok: true, rev, conflict: false, error: null };
  } catch (error) {
    const quotaExceeded = error?.name === "QuotaExceededError" ||
      error?.name === "NS_ERROR_DOM_QUOTA_REACHED" || error?.code === 22 || error?.code === 1014;
    return { ok: false, rev: localRev, conflict: false, quotaExceeded,
      error: quotaExceeded ? "本地存储空间已满（QuotaExceededError），请导出备份后清理空间。" : error.message };
  }
}

/**
 * Filter snippets by query (title, tags, category, note, code) and optional category.
 */
export function searchSnippets(snippets, query = "", category = "ALL") {
  const list = Array.isArray(snippets) ? snippets : [];
  const q = String(query || "").trim().toLowerCase();
  const cat = String(category || "ALL");

  return list.filter((item) => {
    if (cat !== "ALL" && item.category !== cat) return false;
    if (!q) return true;
    const haystack = [
      item.title,
      item.category,
      item.note,
      ...(item.tags || []),
      item.code
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

/**
 * Validate a parsed backup object (either plain-v1 envelope or raw state).
 * Returns { ok: true, state, summary } or { ok: false, error }.
 */
const textFields = (record, fields) => fields.every((key) => record[key] === undefined || typeof record[key] === "string");
const validRecords = (items, check) => {
  if (!Array.isArray(items)) return false;
  const ids = new Set();
  for (const item of items) {
    if (!isPlainObject(item) || !check(item)) return false;
    if (item.id !== undefined && (typeof item.id !== "string" || !item.id.trim() || ids.has(item.id))) return false;
    if (item.id !== undefined) ids.add(item.id);
  }
  return true;
};
const validUrl = (url) => {
  if (url === undefined || url === "") return true;
  try { parseHttpUrl(url, { allowUserinfo: true }); return true; } catch { return false; }
};
const validHttpTemplateUrl = (url) => {
  if (url === undefined || url === "") return true;
  if (typeof url !== "string") return false;
  if (url.includes("{{")) {
    const replaced = url
      .trim()
      .replace(/^\{\{\s*[A-Za-z0-9_.-]+\s*\}\}/, "https://placeholder.test")
      .replace(/\{\{\s*[A-Za-z0-9_.-]+\s*\}\}/g, "placeholder");
    return validUrl(replaced);
  }
  return validUrl(url);
};
const validVariables = (vars) => vars === undefined ||
  (isPlainObject(vars) && Object.entries(vars).every(([key, value]) => !DANGEROUS_KEYS.has(key) && typeof value === "string"));
const validSnapshots = (snapshots) => snapshots === undefined ||
  validRecords(snapshots, (s) =>
    textFields(s, ["label", "note", "title", "systemPrompt", "userPrompt", "createdAt"]) && validVariables(s.variables));

export function validateBackupPayload(raw) {
  if (!isPlainObject(raw)) {
    return { ok: false, error: "备份文件内容必须是 JSON 对象" };
  }

  let data = raw;
  if ("format" in raw) {
    if (raw.format !== "plain-v1") {
      return { ok: false, error: `不支持的明文备份格式：${String(raw.format)}` };
    }
    if (raw.app !== undefined && raw.app !== "PromptForge") {
      return { ok: false, error: "不是有效的 PromptForge 备份文件" };
    }
    if (!isPlainObject(raw.data)) {
      return { ok: false, error: "备份文件缺少有效的 data 字段" };
    }
    data = raw.data;
  }

  if (data.schemaVersion !== undefined && data.schemaVersion !== 1 && data.schemaVersion !== 2) {
    return { ok: false, error: `不支持的备份架构版本：v${String(data.schemaVersion)}` };
  }

  if (!isPlainObject(data.promptLab)) {
    return { ok: false, error: "备份文件缺少有效的 promptLab 数据" };
  }
  if (data.promptLab.activeTemplateId !== undefined && typeof data.promptLab.activeTemplateId !== "string") {
    return { ok: false, error: "备份文件 promptLab.activeTemplateId 字段类型无效" };
  }
  if (data.promptLab.title !== undefined && typeof data.promptLab.title !== "string") {
    return { ok: false, error: "备份文件 promptLab.title 字段类型无效" };
  }
  if (data.promptLab.systemPrompt !== undefined && typeof data.promptLab.systemPrompt !== "string") {
    return { ok: false, error: "备份文件 promptLab.systemPrompt 字段类型无效" };
  }
  if (data.promptLab.userPrompt !== undefined && typeof data.promptLab.userPrompt !== "string") {
    return { ok: false, error: "备份文件 promptLab.userPrompt 字段类型无效" };
  }
  if (!validSnapshots(data.promptLab.snapshots)) {
    return { ok: false, error: "备份文件 promptLab.snapshots 格式无效" };
  }
  if (data.promptLab.templates !== undefined) {
    if (
      !Array.isArray(data.promptLab.templates) ||
      data.promptLab.templates.length === 0 ||
      !validRecords(
        data.promptLab.templates,
        (t) => textFields(t, ["title", "systemPrompt", "userPrompt"]) && validVariables(t.variables) && validSnapshots(t.snapshots)
      )
    ) {
      return { ok: false, error: "备份文件 promptLab.templates 格式无效" };
    }
  }

  if (!validVariables(data.promptLab.variables)) return { ok: false, error: "备份文件的 Prompt 变量格式无效" };
  if (!Array.isArray(data.models) || data.models.length === 0) {
    return { ok: false, error: "备份文件缺少有效的模型配置列表" };
  }
  if (!validRecords(data.models, (m) =>
    textFields(m, ["name", "modelId", "apiKey", "baseUrl"]) && validUrl(m.baseUrl) &&
    (m.temperature === undefined || Number.isFinite(m.temperature)))) {
    return { ok: false, error: "备份文件包含无效的模型配置或地址" };
  }

  if (!Array.isArray(data.snippets)) {
    return { ok: false, error: "备份文件缺少有效的代码片段列表" };
  }
  if (!validRecords(data.snippets, (s) =>
    textFields(s, ["title", "code", "note", "category", "updatedAt"]) &&
    (s.tags === undefined || (Array.isArray(s.tags) && s.tags.every((tag) => typeof tag === "string"))))) {
    return { ok: false, error: "备份文件包含无效的代码片段项" };
  }

  if (data.httpClient !== undefined) {
    if (!isPlainObject(data.httpClient) || !textFields(data.httpClient, ["url", "method", "headersText", "bodyText"]) || !validHttpTemplateUrl(data.httpClient.url)) {
      return { ok: false, error: "备份文件 httpClient 字段格式无效" };
    }
    if (data.httpClient.activeEnv !== undefined && !HTTP_ENV_KEYS.includes(data.httpClient.activeEnv)) {
      return { ok: false, error: "备份文件 httpClient.activeEnv 无效" };
    }
    if (data.httpClient.environments !== undefined) {
      if (
        !isPlainObject(data.httpClient.environments) ||
        !Object.entries(data.httpClient.environments).every(([envKey, envVars]) => !DANGEROUS_KEYS.has(envKey) && validVariables(envVars))
      ) {
        return { ok: false, error: "备份文件 httpClient.environments 格式无效" };
      }
    }
    if (data.httpClient.history !== undefined) {
      if (!validRecords(data.httpClient.history, (h) =>
        textFields(h, ["url", "method", "headersText", "bodyText", "time"]) && validHttpTemplateUrl(h.url) &&
        [h.status, h.latencyMs].every((value) => value === undefined || (Number.isSafeInteger(value) && value >= 0)))) {
        return { ok: false, error: "备份文件 httpClient.history 格式无效" };
      }
    }
  }

  const normalized = normalizeState(data);
  return {
    ok: true,
    state: normalized,
    summary: {
      models: normalized.models.length,
      snippets: normalized.snippets.length,
      snapshots: normalized.promptLab.snapshots.length,
      templates: normalized.promptLab.templates.length
    }
  };
}

/**
 * Export plaintext JSON backup with all sensitive credentials stripped by default:
 * - model apiKey cleared
 * - URL userinfo credentials stripped
 * - sensitive HTTP headers removed from headersText and history
 * - sensitive HTTP environment variables cleared
 */
export function exportPlainBackup(state) {
  const normalized = normalizeState(state);
  const sanitized = {
    ...normalized,
    models: normalized.models.map((m) => ({
      ...m,
      apiKey: "",
      baseUrl: sanitizeUrlCredentials(m.baseUrl)
    })),
    httpClient: {
      ...normalized.httpClient,
      url: sanitizeHttpUrl(normalized.httpClient.url),
      headersText: sanitizeHeadersText(normalized.httpClient.headersText),
      environments: sanitizeEnvironments(normalized.httpClient.environments),
      history: (normalized.httpClient.history || []).map((item) => ({
        ...item,
        url: sanitizeHttpUrl(item.url),
        headersText: sanitizeHeadersText(item.headersText)
      }))
    }
  };

  return JSON.stringify(
    {
      app: "PromptForge",
      format: "plain-v1",
      credentialsStripped: true,
      exportedAt: new Date().toISOString(),
      data: sanitized
    },
    null,
    2
  );
}

export function importPlainBackup(jsonText) {
  if (new TextEncoder().encode(jsonText).byteLength > MAX_BACKUP_BYTES) throw new Error("备份文件超过 5 MiB。");
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error("无效的 JSON 文件，解析失败");
  }
  const result = validateBackupPayload(parsed);
  if (!result.ok) {
    throw new Error(result.error || "无效的 PromptForge 明文备份文件");
  }
  return result.state;
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
  if (typeof b64 !== "string" || !b64) {
    throw new Error("无效的 Base64 编码");
  }
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function deriveAesKey(passphrase, saltBytes, iterations, usages) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("当前环境不支持 Web Crypto API");
  }
  const enc = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: saltBytes,
      iterations,
      hash: "SHA-256"
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usages
  );
}

/**
 * Encrypt state JSON using PBKDF2-SHA256 + AES-256-GCM.
 */
export async function encryptBackup(state, passphrase, iterations = DEFAULT_PBKDF2_ITERATIONS) {
  if (typeof passphrase !== "string" || [...passphrase].length < MIN_PASSPHRASE_LENGTH) {
    throw new Error(`加密口令至少需要 ${MIN_PASSPHRASE_LENGTH} 个字符`);
  }
  const iter = Number(iterations);
  if (!Number.isInteger(iter) || iter < MIN_PBKDF2_ITERATIONS || iter > MAX_PBKDF2_ITERATIONS) {
    throw new Error(`PBKDF2 迭代次数需在 ${MIN_PBKDF2_ITERATIONS} 到 ${MAX_PBKDF2_ITERATIONS} 之间`);
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, iter, ["encrypt"]);
  const plaintext = new TextEncoder().encode(JSON.stringify(state));
  const cipherBuffer = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext
  );

  return JSON.stringify(
    {
      app: "PromptForge",
      format: "aes-gcm-v1",
      kdf: "PBKDF2-SHA256",
      iterations: iter,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
      exportedAt: new Date().toISOString()
    },
    null,
    2
  );
}

/**
 * Decrypt an AES-256-GCM encrypted backup file back into normalized state.
 * Remains compatible with older backups using any non-empty passphrase,
 * while enforcing safe PBKDF2 iteration bounds and salt/iv byte lengths.
 */
export async function decryptBackup(payloadText, passphrase) {
  if (typeof passphrase !== "string" || passphrase.length === 0) {
    throw new Error("请输入解密口令");
  }
  if (typeof payloadText === "string" && new TextEncoder().encode(payloadText).byteLength > MAX_BACKUP_BYTES) {
    throw new Error("备份文件超过 5 MiB。");
  }
  let parsed;
  try {
    parsed = typeof payloadText === "string" ? JSON.parse(payloadText) : payloadText;
  } catch {
    throw new Error("不是有效的 PromptForge 加密备份文件");
  }
  if (!isPlainObject(parsed) || parsed.format !== "aes-gcm-v1" ||
      (parsed.app !== undefined && parsed.app !== "PromptForge") ||
      (parsed.kdf !== undefined && parsed.kdf !== "PBKDF2-SHA256") || typeof parsed.salt !== "string" || typeof parsed.iv !== "string" || typeof parsed.ciphertext !== "string") {
    throw new Error("不是有效的 PromptForge 加密备份文件");
  }

  const iterations = Number(parsed.iterations);
  if (!Number.isInteger(iterations) || iterations < MIN_PBKDF2_ITERATIONS || iterations > MAX_PBKDF2_ITERATIONS) {
    throw new Error(`加密备份的 PBKDF2 迭代次数超出安全范围（需在 ${MIN_PBKDF2_ITERATIONS} 到 ${MAX_PBKDF2_ITERATIONS} 之间）`);
  }

  let salt;
  let iv;
  let cipherBytes;
  try {
    salt = base64ToBytes(parsed.salt);
    iv = base64ToBytes(parsed.iv);
    cipherBytes = base64ToBytes(parsed.ciphertext);
  } catch {
    throw new Error("加密备份数据编码损坏");
  }

  if (salt.length !== 16 || iv.length !== 12 || cipherBytes.length < 16) {
    throw new Error("加密备份参数无效（salt 需 16 字节，iv 需 12 字节）");
  }

  const key = await deriveAesKey(passphrase, salt, iterations, ["decrypt"]);

  let plainJson;
  try {
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      cipherBytes
    );
    plainJson = new TextDecoder().decode(plainBuffer);
  } catch {
    throw new Error("解密失败：口令错误或备份文件已损坏");
  }

  let decryptedObj;
  try {
    decryptedObj = JSON.parse(plainJson);
  } catch {
    throw new Error("解密后的备份数据格式损坏");
  }

  const validation = validateBackupPayload(decryptedObj);
  if (!validation.ok) {
    throw new Error(`解密后的备份校验失败：${validation.error}`);
  }
  return validation.state;
}
