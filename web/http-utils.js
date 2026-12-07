/**
 * PromptForge HTTP & cURL Utilities
 * Zero-dependency header parser, shell-safe cURL generator, and fetch runner.
 */

import { normalizeChatEndpoint, parseHttpUrl } from "./prompt-engine.js";

const ENV_VAR_REGEX = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;

/**
 * Interpolate {{ENV_VAR}} placeholders in text (URL, Headers, Body) using environment variables.
 * Unmatched placeholders remain untouched so users can spot missing variables.
 * @param {string} text
 * @param {Record<string, string>} [envVars]
 * @returns {string}
 */
export function interpolateEnv(text, envVars = {}) {
  if (typeof text !== "string" || !text) return "";
  if (!envVars || typeof envVars !== "object") return text;
  return text.replace(ENV_VAR_REGEX, (full, rawKey) => {
    const key = rawKey.trim();
    if (Object.prototype.hasOwnProperty.call(envVars, key) && envVars[key] !== undefined && envVars[key] !== null) {
      return String(envVars[key]);
    }
    return full;
  });
}

/**
 * Format (pretty-print) or minify a JSON string for the HTTP Request Body editor.
 * @param {string} raw
 * @param {{ minify?: boolean }} [options]
 * @returns {{ ok: boolean, text: string, error?: string }}
 */
export function formatJsonText(raw, { minify = false } = {}) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed) {
    return { ok: false, text: String(raw ?? ""), error: "Body 为空，无法格式化 JSON" };
  }
  try {
    const parsed = JSON.parse(trimmed);
    return {
      ok: true,
      text: minify ? JSON.stringify(parsed) : JSON.stringify(parsed, null, 2)
    };
  } catch (err) {
    return {
      ok: false,
      text: String(raw ?? ""),
      error: `JSON 格式无效：${err.message}`
    };
  }
}

/**
 * Escape a string for safe inclusion inside single-quoted POSIX shell arguments.
 * @param {string} value
 * @returns {string}
 */
export function shellQuote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

/**
 * Parse a JSON headers textarea into a normalized Record<string, string>.
 * @param {string} raw
 * @returns {{ ok: boolean, headers: Record<string, string>, error?: string }}
 */
export function parseHeadersJson(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    return { ok: true, headers: {} };
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { ok: false, headers: {}, error: "Headers 必须是 JSON 对象，例如 {\"Accept\": \"application/json\"}" };
    }
    const headers = {};
    for (const [key, val] of Object.entries(parsed)) {
      const cleanKey = key.trim();
      if (!cleanKey) continue;
      headers[cleanKey] = String(val ?? "");
    }
    return { ok: true, headers };
  } catch (err) {
    return { ok: false, headers: {}, error: `Headers JSON 解析失败：${err.message}` };
  }
}

/**
 * Build a clean, copy-ready curl command from HTTP request options.
 * @param {{ method?: string, url: string, headers?: Record<string, string>, body?: string }} req
 * @returns {string}
 */
export function buildCurlCommand({ method = "GET", url = "", headers = {}, body = "" }) {
  const upper = String(method || "GET").toUpperCase();
  const targetUrl = parseHttpUrl(url).href;
  const parts = ["curl", "-i"];

  if (upper !== "GET") {
    if (!/^[A-Z]+$/.test(upper)) throw new Error("无效的 HTTP 方法。");
    parts.push("-X", upper);
  }
  parts.push("--url", shellQuote(targetUrl));

  for (const [key, val] of Object.entries(headers || {})) {
    if (!key.trim()) continue;
    parts.push("\\\n  -H", shellQuote(`${key}: ${val}`));
  }

  const hasBody = typeof body === "string" && body.trim().length > 0 && upper !== "GET" && upper !== "HEAD";
  if (hasBody) {
    parts.push("\\\n  --data-raw", shellQuote(body));
  }

  return parts.join(" ");
}

/**
 * Build a curl command for an OpenAI-compatible /chat/completions call.
 * Masks API key by default unless includeKey is explicitly true.
 */
export function buildChatCompletionCurl({ model, systemPrompt = "", userPrompt = "", includeKey = false }) {
  const endpoint = normalizeChatEndpoint(model?.baseUrl, { authenticated: true });
  const messages = [];
  if (systemPrompt.trim()) {
    messages.push({ role: "system", content: systemPrompt.trim() });
  }
  messages.push({ role: "user", content: userPrompt });

  const payload = {
    model: model?.modelId || "gpt-4o-mini",
    temperature: Number.isFinite(Number(model?.temperature)) ? Number(model.temperature) : 0.7,
    messages
  };

  const authValue = includeKey && model?.apiKey?.trim()
    ? `Bearer ${model.apiKey.trim()}`
    : "Bearer $OPENAI_API_KEY";

  return buildCurlCommand({
    method: "POST",
    url: endpoint,
    headers: {
      "Content-Type": "application/json",
      Authorization: authValue
    },
    body: JSON.stringify(payload, null, 2)
  });
}

/**
 * Execute an HTTP/Webhook request from the browser and capture timing, status, headers & body.
 */
export async function executeHttpRequest({
  method = "GET",
  url = "",
  headers = {},
  body = "",
  timeoutMs = 20000,
  fetchImpl = globalThis.fetch
}) {
  const targetUrl = String(url || "").trim();
  if (!targetUrl) {
    return { ok: false, status: 0, statusText: "Invalid URL", latencyMs: 0, headers: {}, body: "", error: "请先输入请求 URL" };
  }

  const upper = String(method || "GET").toUpperCase();
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  const startedAt = performance.now();

  try {
    const init = {
      method: upper,
      headers: { ...headers },
      signal: controller?.signal
    };
    if (upper !== "GET" && upper !== "HEAD" && typeof body === "string" && body.length > 0) {
      init.body = body;
    }

    const res = await fetchImpl(parseHttpUrl(targetUrl).href, init);
    const rawText = await res.text();
    const latencyMs = Math.round(performance.now() - startedAt);

    const resHeaders = {};
    res.headers.forEach((value, key) => {
      resHeaders[key] = value;
    });

    let formattedBody = rawText;
    const ct = (resHeaders["content-type"] || "").toLowerCase();
    if (ct.includes("json") || rawText.trim().startsWith("{") || rawText.trim().startsWith("[")) {
      try {
        formattedBody = JSON.stringify(JSON.parse(rawText), null, 2);
      } catch {
        formattedBody = rawText;
      }
    }

    return {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText || "",
      latencyMs,
      sizeBytes: new TextEncoder().encode(rawText).length,
      headers: resHeaders,
      body: formattedBody,
      error: ""
    };
  } catch (err) {
    const latencyMs = Math.round(performance.now() - startedAt);
    const isAbort = err && err.name === "AbortError";
    return {
      ok: false,
      status: 0,
      statusText: isAbort ? "Timeout" : "Network / CORS Error",
      latencyMs,
      sizeBytes: 0,
      headers: {},
      body: "",
      error: isAbort
        ? `请求超时（>${timeoutMs}ms）`
        : `请求失败（若目标接口未开放浏览器 CORS，可点击「导出 cURL」在终端执行）：${err?.message || String(err)}`
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
