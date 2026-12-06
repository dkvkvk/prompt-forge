/**
 * PromptForge Prompt Engine
 * Zero-dependency template variable parser, renderer, token estimator,
 * line diff, version snapshots, OpenAI-compatible SSE runner & offline demo mode.
 */

const VAR_REGEX = /\{\{\s*([a-zA-Z0-9_\-\u4e00-\u9fa5.]+)\s*\}\}/g;

/**
 * Extract unique {{variable}} names in order of first appearance.
 * @param {...string} templates
 * @returns {string[]}
 */
export function extractVariables(...templates) {
  const seen = new Set();
  const list = [];
  for (const tpl of templates) {
    if (typeof tpl !== "string" || !tpl) continue;
    VAR_REGEX.lastIndex = 0;
    let match;
    while ((match = VAR_REGEX.exec(tpl)) !== null) {
      const name = match[1].trim();
      if (name && !seen.has(name)) {
        seen.add(name);
        list.push(name);
      }
    }
  }
  return list;
}

/**
 * Render a template replacing {{variable}} tokens with values.
 * Unset or empty values keep the placeholder when keepUnresolved is true.
 * @param {string} template
 * @param {Record<string, string>} values
 * @param {{ keepUnresolved?: boolean }} [options]
 * @returns {string}
 */
export function renderTemplate(template, values = {}, options = {}) {
  const { keepUnresolved = true } = options;
  if (typeof template !== "string") return "";
  return template.replace(VAR_REGEX, (full, rawName) => {
    const key = rawName.trim();
    if (Object.prototype.hasOwnProperty.call(values, key)) {
      const val = values[key];
      if (val !== undefined && val !== null && String(val).length > 0) {
        return String(val);
      }
      return keepUnresolved ? full : "";
    }
    return keepUnresolved ? full : "";
  });
}

/**
 * Estimate token count for mixed CJK + English + code text.
 * @param {string} text
 * @returns {number}
 */
export function estimateTokens(text) {
  if (!text || typeof text !== "string") return 0;
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const cjkMatches = trimmed.match(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  const withoutCjk = trimmed.replace(/[\u3400-\u9fff\uf900-\ufaff\u3040-\u30ff\uac00-\ud7af]/g, " ");
  const asciiWords = withoutCjk.match(/[A-Za-z0-9_]+/g) || [];
  const symbols = withoutCjk.match(/[^\sA-Za-z0-9_]/g) || [];

  const estimate = cjkCount * 1.45 + asciiWords.length * 1.3 + symbols.length * 0.5;
  return Math.max(1, Math.ceil(estimate));
}

/**
 * Create an immutable prompt version snapshot (v1, v2, v3...).
 * @param {{ title?: string, systemPrompt?: string, userPrompt?: string, variables?: Record<string,string>, snapshots?: Array }} promptState
 * @param {string} [note]
 */
export function createSnapshot(promptState, note = "") {
  const existing = Array.isArray(promptState.snapshots) ? promptState.snapshots : [];
  const maxVer = existing.reduce((max, s) => Math.max(max, Number(s.version) || 0), 0);
  const version = maxVer + 1;
  return {
    id: `snap_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    version,
    label: `v${version}`,
    note: note.trim() || `快照 v${version}`,
    title: promptState.title || "未命名 Prompt",
    systemPrompt: promptState.systemPrompt || "",
    userPrompt: promptState.userPrompt || "",
    variables: { ...(promptState.variables || {}) },
    createdAt: new Date().toISOString()
  };
}

/**
 * Simple LCS-based line diff between two strings.
 * @param {string} beforeText
 * @param {string} afterText
 * @returns {Array<{ type: "same" | "add" | "del", text: string }>}
 */
export function computeLineDiff(beforeText = "", afterText = "") {
  const a = String(beforeText).split(/\r?\n/);
  const b = String(afterText).split(/\r?\n/);
  const m = a.length;
  const n = b.length;

  // Guard against huge inputs
  if (m * n > 40000) {
    return [
      ...a.map((text) => ({ type: "del", text })),
      ...b.map((text) => ({ type: "add", text }))
    ];
  }

  const dp = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const result = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      result.push({ type: "same", text: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: "del", text: a[i] });
      i++;
    } else {
      result.push({ type: "add", text: b[j] });
      j++;
    }
  }
  while (i < m) result.push({ type: "del", text: a[i++] });
  while (j < n) result.push({ type: "add", text: b[j++] });
  return result;
}

/**
 * Normalize OpenAI-compatible chat completions endpoint URL.
 * @param {string} baseUrl
 * @returns {string}
 */
export function normalizeChatEndpoint(baseUrl) {
  const clean = String(baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

/**
 * Execute a real OpenAI-compatible chat completion with SSE streaming and JSON fallback.
 */
export async function runOpenAICompatibleRequest({
  model,
  systemPrompt = "",
  userPrompt = "",
  signal,
  onChunk,
  fetchImpl = globalThis.fetch
}) {
  const startedAt = performance.now();
  const endpoint = normalizeChatEndpoint(model.baseUrl);
  const messages = [];
  if (systemPrompt.trim()) {
    messages.push({ role: "system", content: systemPrompt.trim() });
  }
  messages.push({ role: "user", content: userPrompt });

  const headers = {
    "Content-Type": "application/json",
    Accept: "text/event-stream, application/json"
  };
  if (model.apiKey && model.apiKey.trim()) {
    headers.Authorization = `Bearer ${model.apiKey.trim()}`;
  }

  const payload = {
    model: model.modelId,
    messages,
    temperature: Number.isFinite(Number(model.temperature)) ? Number(model.temperature) : 0.7,
    stream: true
  };

  try {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      const latencyMs = Math.round(performance.now() - startedAt);
      return {
        ok: false,
        mode: "live",
        status: response.status,
        error: `HTTP ${response.status}: ${errBody.slice(0, 260) || response.statusText}`,
        text: "",
        latencyMs,
        chars: 0,
        tokens: 0
      };
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    let fullText = "";

    if (contentType.includes("text/event-stream") && response.body) {
      const reader = response.body.getReader();
      const decoder = new TextDecoder("utf-8");
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || "";

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line.startsWith("data:")) continue;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === "[DONE]") continue;
          try {
            const parsed = JSON.parse(dataStr);
            const delta = parsed?.choices?.[0]?.delta?.content ?? parsed?.choices?.[0]?.message?.content ?? "";
            if (delta) {
              fullText += delta;
              if (onChunk) onChunk(fullText, delta);
            }
          } catch {
            // Ignore partial or non-JSON SSE comments
          }
        }
      }
    } else {
      const json = await response.json();
      fullText = json?.choices?.[0]?.message?.content ?? json?.choices?.[0]?.text ?? JSON.stringify(json, null, 2);
      if (onChunk) onChunk(fullText, fullText);
    }

    const latencyMs = Math.round(performance.now() - startedAt);
    return {
      ok: true,
      mode: "live",
      status: response.status,
      text: fullText,
      latencyMs,
      chars: fullText.length,
      tokens: estimateTokens(fullText)
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const isAbort = err && err.name === "AbortError";
    return {
      ok: false,
      mode: "live",
      status: 0,
      error: isAbort ? "请求已取消" : `请求失败（可能是跨域 CORS 或网络不可达）：${err?.message || String(err)}`,
      text: "",
      latencyMs,
      chars: 0,
      tokens: 0
    };
  }
}

/**
 * Build deterministic yet distinct offline demo responses for A/B comparison UI.
 * @param {{ model: object, systemPrompt?: string, userPrompt: string, index?: number }} params
 * @returns {string}
 */
export function buildOfflineDemoResponse({ model, systemPrompt = "", userPrompt = "", index = 0 }) {
  const firstLine = (userPrompt.trim().split(/\r?\n/)[0] || "当前提示词").slice(0, 48);
  const promptTokens = estimateTokens(`${systemPrompt}\n${userPrompt}`);
  const temp = Number(model.temperature ?? 0.7).toFixed(1);
  const styleVariant = index % 3;

  if (styleVariant === 0) {
    return [
      `【${model.name} · 结构化快答（离线模拟）】`,
      `针对「${firstLine}」，建议按三步收敛：`,
      `1. 明确输入边界与返回 Schema，避免隐式类型转换。`,
      `2. 将核心逻辑拆分为纯函数，便于单测与基准对比。`,
      `3. 为异常分支补充可读错误码与重试退避策略。`,
      ``,
      `> 参数观察：model=${model.modelId} · temp=${temp} · 输入约 ${promptTokens} tokens`
    ].join("\n");
  }

  if (styleVariant === 1) {
    return [
      `【${model.name} · 工程详析（离线模拟）】`,
      `核心诉求：${firstLine}`,
      ``,
      `### 推荐方案`,
      `- **架构取舍**：优先零外部依赖与确定性输出，降低冷启动开销。`,
      `- **边界检查**：对空值、超时与并发竞态显式建模。`,
      `- **验证清单**：覆盖正常路径、临界输入与失败回退。`,
      ``,
      `\`\`\`js\nexport function verifyContract(input) {\n  if (!input) throw new TypeError("Missing input");\n  return { ok: true, fingerprint: String(input).length };\n}\n\`\`\``,
      `> 模拟参数：${model.modelId} (T=${temp})`
    ].join("\n");
  }

  return [
    `【${model.name} · 审阅与反例视角（离线模拟）】`,
    `在执行「${firstLine}」前，值得重点排查 3 个潜在风险：`,
    `- **性能瓶颈**：高频调用路径是否产生不必要的深拷贝或阻塞 I/O？`,
    `- **安全与隐私**：敏感凭证是否仅停留在本地上下文，未进入日志？`,
    `- **可观测性**：是否记录耗时 (ms)、输出长度与估算 Token 便于回归？`,
    ``,
    `结论：当前 Prompt 上下文约 ${promptTokens} tokens，表达清晰，适合直接进入生产对比。`
  ].join("\n");
}

/**
 * Run parallel offline demo comparison across selected models.
 * Supports optional chunk streaming for UI and zero-delay mode for unit tests.
 */
export async function runOfflineDemoComparison({
  models,
  systemPrompt = "",
  userPrompt = "",
  delayMs = 24,
  onChunk,
  signal
}) {
  const tasks = models.map(async (model, index) => {
    const simulatedLatency = delayMs === 0 ? 180 + index * 95 : 0;
    const startedAt = performance.now();
    const fullText = buildOfflineDemoResponse({ model, systemPrompt, userPrompt, index });

    if (delayMs > 0) {
      const chunkSize = Math.max(8, Math.ceil(fullText.length / (14 + index * 4)));
      let acc = "";
      for (let pos = 0; pos < fullText.length; pos += chunkSize) {
        if (signal?.aborted) {
          return {
            modelId: model.id,
            ok: false,
            mode: "demo",
            error: "已停止模拟流式输出",
            text: acc,
            latencyMs: Math.round(performance.now() - startedAt),
            chars: acc.length,
            tokens: estimateTokens(acc)
          };
        }
        const delta = fullText.slice(pos, pos + chunkSize);
        acc += delta;
        if (onChunk) onChunk(model.id, acc, delta);
        await new Promise((resolve) => setTimeout(resolve, delayMs + index * 8));
      }
    } else if (onChunk) {
      onChunk(model.id, fullText, fullText);
    }

    const elapsed = Math.round(performance.now() - startedAt);
    return {
      modelId: model.id,
      modelName: model.name,
      ok: true,
      mode: "demo",
      status: 200,
      text: fullText,
      latencyMs: delayMs === 0 ? simulatedLatency : Math.max(120, elapsed),
      chars: fullText.length,
      tokens: estimateTokens(fullText)
    };
  });

  return Promise.all(tasks);
}
