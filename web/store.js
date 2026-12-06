/**
 * PromptForge State Store, Snippet Vault Search & AES-256-GCM Encrypted Backup
 * Local-first persistence with schema normalization and zero external dependencies.
 */

export const STORAGE_KEY = "promptforge.state.v1";
export const SNIPPET_CATEGORIES = ["Shell", "SQL", "Regex", "JSON", "JS", "HTTP"];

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

export function normalizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== "object") return base;

  const settings = {
    theme: ["system", "light", "dark"].includes(raw.settings?.theme) ? raw.settings.theme : base.settings.theme,
    palette: ["paper", "moss"].includes(raw.settings?.palette) ? raw.settings.palette : base.settings.palette,
    demoMode: typeof raw.settings?.demoMode === "boolean" ? raw.settings.demoMode : base.settings.demoMode
  };

  const models = Array.isArray(raw.models) && raw.models.length > 0
    ? raw.models.map((m, idx) => ({
        id: String(m.id || `model_${idx + 1}`),
        name: String(m.name || `模型 ${idx + 1}`),
        baseUrl: String(m.baseUrl || "https://api.openai.com/v1"),
        modelId: String(m.modelId || "gpt-4o-mini"),
        apiKey: String(m.apiKey || ""),
        temperature: Number.isFinite(Number(m.temperature)) ? Math.min(2, Math.max(0, Number(m.temperature))) : 0.7
      }))
    : base.models;

  const validModelIds = new Set(models.map((m) => m.id));
  const rawSelected = Array.isArray(raw.promptLab?.selectedModelIds)
    ? raw.promptLab.selectedModelIds.filter((id) => validModelIds.has(id))
    : [];

  const promptLab = {
    title: typeof raw.promptLab?.title === "string" ? raw.promptLab.title : base.promptLab.title,
    systemPrompt: typeof raw.promptLab?.systemPrompt === "string" ? raw.promptLab.systemPrompt : base.promptLab.systemPrompt,
    userPrompt: typeof raw.promptLab?.userPrompt === "string" ? raw.promptLab.userPrompt : base.promptLab.userPrompt,
    variables: raw.promptLab?.variables && typeof raw.promptLab.variables === "object"
      ? { ...raw.promptLab.variables }
      : base.promptLab.variables,
    selectedModelIds: rawSelected.length > 0 ? rawSelected.slice(0, 3) : models.slice(0, 2).map((m) => m.id),
    snapshots: Array.isArray(raw.promptLab?.snapshots) ? raw.promptLab.snapshots : base.promptLab.snapshots
  };

  const snippets = Array.isArray(raw.snippets)
    ? raw.snippets.map((s, idx) => ({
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
    method: ["GET", "POST", "PUT", "PATCH", "DELETE"].includes(raw.httpClient?.method)
      ? raw.httpClient.method
      : base.httpClient.method,
    url: typeof raw.httpClient?.url === "string" ? raw.httpClient.url : base.httpClient.url,
    headersText: typeof raw.httpClient?.headersText === "string" ? raw.httpClient.headersText : base.httpClient.headersText,
    bodyText: typeof raw.httpClient?.bodyText === "string" ? raw.httpClient.bodyText : base.httpClient.bodyText,
    history: Array.isArray(raw.httpClient?.history) ? raw.httpClient.history.slice(0, 20) : []
  };

  return {
    schemaVersion: 1,
    settings,
    promptLab,
    models,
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

export function saveState(state, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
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

export function exportPlainBackup(state) {
  return JSON.stringify(
    {
      app: "PromptForge",
      format: "plain-v1",
      exportedAt: new Date().toISOString(),
      data: state
    },
    null,
    2
  );
}

export function importPlainBackup(jsonText) {
  const parsed = JSON.parse(jsonText);
  if (parsed && parsed.format === "plain-v1" && parsed.data) {
    return normalizeState(parsed.data);
  }
  if (parsed && parsed.promptLab && parsed.snippets) {
    return normalizeState(parsed);
  }
  throw new Error("无效的 PromptForge 明文备份文件");
}

function bytesToBase64(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(b64) {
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
export async function encryptBackup(state, passphrase, iterations = 120000) {
  if (!passphrase || passphrase.length < 4) {
    throw new Error("加密口令至少需要 4 个字符");
  }
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveAesKey(passphrase, salt, iterations, ["encrypt"]);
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
      iterations,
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
 */
export async function decryptBackup(payloadText, passphrase) {
  if (!passphrase) {
    throw new Error("请输入解密口令");
  }
  const parsed = typeof payloadText === "string" ? JSON.parse(payloadText) : payloadText;
  if (!parsed || parsed.format !== "aes-gcm-v1" || !parsed.salt || !parsed.iv || !parsed.ciphertext) {
    throw new Error("不是有效的 PromptForge 加密备份文件");
  }
  const salt = base64ToBytes(parsed.salt);
  const iv = base64ToBytes(parsed.iv);
  const cipherBytes = base64ToBytes(parsed.ciphertext);
  const iterations = Number(parsed.iterations) || 120000;
  const key = await deriveAesKey(passphrase, salt, iterations, ["decrypt"]);

  try {
    const plainBuffer = await globalThis.crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      cipherBytes
    );
    const json = new TextDecoder().decode(plainBuffer);
    return normalizeState(JSON.parse(json));
  } catch {
    throw new Error("解密失败：口令错误或备份文件已损坏");
  }
}
