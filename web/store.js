/**
 * PromptForge State Store, Snippet Vault Search & AES-256-GCM Encrypted Backup
 * Local-first persistence with schema normalization and zero external dependencies.
 */

export const STORAGE_KEY = "promptforge.state.v1";
export const SNIPPET_CATEGORIES = ["Shell", "SQL", "Regex", "JSON", "JS", "HTTP"];
export const MIN_PASSPHRASE_LENGTH = 8;
export const MIN_PBKDF2_ITERATIONS = 100000;
export const MAX_PBKDF2_ITERATIONS = 600000;
export const DEFAULT_PBKDF2_ITERATIONS = 120000;

const SENSITIVE_HEADER_NAMES = new Set([
  "authorization",
  "x-api-key",
  "api-key",
  "cookie",
  "set-cookie",
  "proxy-authorization",
  "x-auth-token"
]);

const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);
const DANGEROUS_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isPlainObject(val) {
  return Boolean(val) && typeof val === "object" && !Array.isArray(val);
}

function sanitizeUrlCredentials(rawUrl) {
  const str = String(rawUrl || "");
  if (!str) return "";
  try {
    const parsed = new URL(str);
    if (parsed.username || parsed.password) {
      parsed.username = "";
      parsed.password = "";
      return parsed.toString().replace(/\/$/, str.endsWith("/") ? "/" : "");
    }
    return str;
  } catch {
    return str.replace(/^(https?:\/\/)([^/@\s]+@)/i, "$1");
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
    // Non-JSON headers text: strip if it appears to contain any sensitive header keyword
    const lower = raw.toLowerCase();
    for (const name of SENSITIVE_HEADER_NAMES) {
      if (lower.includes(name)) return "{}";
    }
    return raw;
  }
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

export function createDefaultState() {
  const models = createDefaultModels();
  const initialUserPrompt = [
    "请以资深 {{language}} 架构师的视角，完成以下任务：",
    "任务目标：{{task}}",
    "约束条件：{{constraints}}",
    "",
    "请输出：",
    "1. 关键设计取舍（3 条以内）",
    "2. 可直接运行的核心实现代码",
    "3. 至少 2 个边界测试用例"
  ].join("\n");

  return {
    schemaVersion: 1,
    _rev: 0,
    settings: {
      theme: "system", // "system" | "light" | "dark"
      palette: "paper", // "paper" | "moss"
      demoMode: true
    },
    promptLab: {
      title: "代码架构与边界审阅模板",
      systemPrompt: "你是一位克制、严谨、注重工程可维护性的资深软件工程师，回答直击要点。",
      userPrompt: initialUserPrompt,
      variables: {
        language: "TypeScript / Node.js",
        task: "设计一个支持并发限流与超时取消的轻量任务队列",
        constraints: "零外部依赖、代码不超过 60 行、支持 AbortSignal"
      },
      selectedModelIds: [models[0].id, models[1].id],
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
    models,
    snippets: createDefaultSnippets(),
    httpClient: {
      method: "POST",
      url: "https://httpbin.org/post",
      headersText: JSON.stringify(
        {
          "Content-Type": "application/json",
          "X-Client": "PromptForge-Local"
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

  const promptLab = {
    title: typeof raw.promptLab?.title === "string" ? raw.promptLab.title : base.promptLab.title,
    systemPrompt: typeof raw.promptLab?.systemPrompt === "string" ? raw.promptLab.systemPrompt : base.promptLab.systemPrompt,
    userPrompt: typeof raw.promptLab?.userPrompt === "string" ? raw.promptLab.userPrompt : base.promptLab.userPrompt,
    variables: normalizeVariables(raw.promptLab?.variables, base.promptLab.variables),
    selectedModelIds: rawSelected.length > 0 ? rawSelected.slice(0, 3) : safeModels.slice(0, 2).map((m) => m.id),
    snapshots: normalizeSnapshots(raw.promptLab?.snapshots, base.promptLab.snapshots)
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
    history: normalizeHttpHistory(raw.httpClient?.history)
  };

  const rev = Number.isInteger(raw._rev) && raw._rev >= 0 ? raw._rev : 0;

  return {
    schemaVersion: 1,
    _rev: rev,
    settings,
    promptLab,
    models: safeModels,
    snippets,
    httpClient
  };
}

export function loadState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

export function saveState(state, storage = globalThis.localStorage, options = {}) {
  if (!storage || typeof storage.setItem !== "function") {
    return { ok: false, error: "当前环境不支持本地存储", conflict: false };
  }
  const currentRev = Number.isInteger(state?._rev) && state._rev >= 0 ? state._rev : 0;
  let storedRev = 0;
  let hasStored = false;

  try {
    const existingRaw = typeof storage.getItem === "function" ? storage.getItem(STORAGE_KEY) : null;
    if (existingRaw) {
      hasStored = true;
      const existing = JSON.parse(existingRaw);
      if (Number.isInteger(existing?._rev) && existing._rev >= 0) {
        storedRev = existing._rev;
      }
    }
  } catch {
    // Ignore corrupted existing storage when reading revision
  }

  if (!options.force && hasStored && storedRev > currentRev) {
    return {
      ok: false,
      error: "检测到其他标签页已更新数据（版本冲突）",
      conflict: true,
      localRev: currentRev,
      remoteRev: storedRev
    };
  }

  const nextRev = Math.max(currentRev, storedRev) + 1;
  const payload = { ...state, _rev: nextRev };

  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(payload));
    if (state && typeof state === "object") {
      state._rev = nextRev;
    }
    return { ok: true, rev: nextRev };
  } catch (err) {
    const isQuota =
      err?.name === "QuotaExceededError" ||
      err?.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
      err?.code === 22 ||
      err?.code === 1014;
    return {
      ok: false,
      error: isQuota
        ? "本地存储空间不足（QuotaExceededError）"
        : err?.message || "保存到本地存储失败",
      quotaExceeded: isQuota,
      conflict: false
    };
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

  if (data.schemaVersion !== undefined && data.schemaVersion !== 1) {
    return { ok: false, error: `不支持的备份架构版本：v${String(data.schemaVersion)}` };
  }

  if (!isPlainObject(data.promptLab)) {
    return { ok: false, error: "备份文件缺少有效的 promptLab 数据" };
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
  if (data.promptLab.snapshots !== undefined) {
    if (!Array.isArray(data.promptLab.snapshots) || !data.promptLab.snapshots.every((s) => isPlainObject(s))) {
      return { ok: false, error: "备份文件 promptLab.snapshots 格式无效" };
    }
  }

  if (!Array.isArray(data.models) || data.models.length === 0) {
    return { ok: false, error: "备份文件缺少有效的模型配置列表" };
  }
  for (const m of data.models) {
    if (!isPlainObject(m)) {
      return { ok: false, error: "备份文件包含无效的模型配置项" };
    }
    if ((m.name !== undefined && typeof m.name !== "string") || (m.modelId !== undefined && typeof m.modelId !== "string")) {
      return { ok: false, error: "备份文件模型配置字段类型无效" };
    }
    if (m.baseUrl !== undefined && typeof m.baseUrl !== "string") {
      return { ok: false, error: "备份文件模型 baseUrl 字段类型无效" };
    }
  }

  if (!Array.isArray(data.snippets)) {
    return { ok: false, error: "备份文件缺少有效的代码片段列表" };
  }
  for (const s of data.snippets) {
    if (!isPlainObject(s)) {
      return { ok: false, error: "备份文件包含无效的代码片段项" };
    }
    if ((s.title !== undefined && typeof s.title !== "string") || (s.code !== undefined && typeof s.code !== "string")) {
      return { ok: false, error: "备份文件代码片段字段类型无效" };
    }
  }

  if (data.httpClient !== undefined) {
    if (!isPlainObject(data.httpClient)) {
      return { ok: false, error: "备份文件 httpClient 字段格式无效" };
    }
    if (data.httpClient.history !== undefined) {
      if (!Array.isArray(data.httpClient.history) || !data.httpClient.history.every((h) => isPlainObject(h))) {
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
      snapshots: normalized.promptLab.snapshots.length
    }
  };
}

/**
 * Export plaintext JSON backup with all sensitive credentials stripped by default:
 * - model apiKey cleared
 * - URL userinfo credentials stripped
 * - sensitive HTTP headers removed from headersText and history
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
      url: sanitizeUrlCredentials(normalized.httpClient.url),
      headersText: sanitizeHeadersText(normalized.httpClient.headersText),
      history: (normalized.httpClient.history || []).map((item) => ({
        ...item,
        url: sanitizeUrlCredentials(item.url),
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
  if (typeof passphrase !== "string" || passphrase.length < MIN_PASSPHRASE_LENGTH) {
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
  let parsed;
  try {
    parsed = typeof payloadText === "string" ? JSON.parse(payloadText) : payloadText;
  } catch {
    throw new Error("不是有效的 PromptForge 加密备份文件");
  }
  if (!isPlainObject(parsed) || parsed.format !== "aes-gcm-v1" || typeof parsed.salt !== "string" || typeof parsed.iv !== "string" || typeof parsed.ciphertext !== "string") {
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

  if (salt.length !== 16 || iv.length !== 12 || cipherBytes.length === 0) {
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
