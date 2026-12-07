const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const ROOT = path.resolve(__dirname, "..");
const WEB_DIR = path.join(ROOT, "web");

async function loadModules() {
  const promptEngine = await import(pathToFileURL(path.join(WEB_DIR, "prompt-engine.js")).href);
  const httpUtils = await import(pathToFileURL(path.join(WEB_DIR, "http-utils.js")).href);
  const store = await import(pathToFileURL(path.join(WEB_DIR, "store.js")).href);
  return { promptEngine, httpUtils, store };
}

test("extractVariables and renderTemplate handle {{variable}} cleanly", async () => {
  const { promptEngine } = await loadModules();
  const sys = "Role: {{ role }}";
  const usr = "Write {{language}} code for {{task}} using {{ language }} with {{约束}}.";
  const vars = promptEngine.extractVariables(sys, usr);
  assert.deepEqual(vars, ["role", "language", "task", "约束"]);

  const rendered = promptEngine.renderTemplate(usr, {
    language: "TypeScript",
    task: "rate limiter",
    约束: "zero deps"
  });
  assert.equal(rendered, "Write TypeScript code for rate limiter using TypeScript with zero deps.");

  // Unfilled variables stay visible by default
  const partial = promptEngine.renderTemplate("Hello {{name}} from {{city}}", { name: "Ada" });
  assert.equal(partial, "Hello Ada from {{city}}");
});

test("estimateTokens scales sensibly for empty, ASCII, and CJK text", async () => {
  const { promptEngine } = await loadModules();
  assert.equal(promptEngine.estimateTokens(""), 0);
  assert.equal(promptEngine.estimateTokens("   "), 0);

  const enTokens = promptEngine.estimateTokens("Build a zero dependency offline first PWA");
  assert.ok(enTokens >= 8 && enTokens <= 20, `Expected reasonable English token count, got ${enTokens}`);

  const zhTokens = promptEngine.estimateTokens("本地优先的开发者提示词评测工作台");
  assert.ok(zhTokens >= 15 && zhTokens <= 40, `Expected reasonable CJK token count, got ${zhTokens}`);
});

test("createSnapshot increments versions and computeLineDiff detects changes", async () => {
  const { promptEngine } = await loadModules();
  const state = {
    title: "SQL 审查",
    systemPrompt: "Be strict",
    userPrompt: "Line 1\nLine 2\nLine 3",
    variables: { db: "postgres" },
    snapshots: []
  };

  const v1 = promptEngine.createSnapshot(state, "初始版本");
  assert.equal(v1.version, 1);
  assert.equal(v1.label, "v1");
  state.snapshots.push(v1);

  state.userPrompt = "Line 1\nLine 2 updated\nLine 3\nLine 4";
  const v2 = promptEngine.createSnapshot(state, "补充 Line 4");
  assert.equal(v2.version, 2);
  assert.equal(v2.label, "v2");

  const diff = promptEngine.computeLineDiff(v1.userPrompt, v2.userPrompt);
  assert.ok(diff.some((d) => d.type === "del" && d.text === "Line 2"));
  assert.ok(diff.some((d) => d.type === "add" && d.text === "Line 2 updated"));
  assert.ok(diff.some((d) => d.type === "add" && d.text === "Line 4"));
});

test("buildCurlCommand and buildChatCompletionCurl escape quotes and mask API keys", async () => {
  const { httpUtils } = await loadModules();
  const parsed = httpUtils.parseHeadersJson('{"Content-Type":"application/json","X-Tag":"a\'b"}');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.headers["X-Tag"], "a'b");

  const curl = httpUtils.buildCurlCommand({
    method: "POST",
    url: "https://example.com/webhook",
    headers: parsed.headers,
    body: '{"msg":"it\'s ok"}'
  });
  assert.ok(curl.includes("-X POST"));
  assert.ok(curl.includes("'https://example.com/webhook'"));
  assert.ok(curl.includes("--data-raw"));
  assert.ok(curl.includes("'\\''"), "Single quotes inside shell args must be escaped");

  const chatCurl = httpUtils.buildChatCompletionCurl({
    model: {
      baseUrl: "https://api.deepseek.com/v1/",
      modelId: "deepseek-chat",
      apiKey: "sk-secret-123",
      temperature: 0.3
    },
    systemPrompt: "You are concise.",
    userPrompt: "Explain SSE."
  });
  assert.ok(chatCurl.includes("https://api.deepseek.com/v1/chat/completions"));
  assert.ok(chatCurl.includes("Bearer $OPENAI_API_KEY"));
  assert.ok(!chatCurl.includes("sk-secret-123"), "API key should be masked by default");
});

test("searchSnippets filters by category, tags, title, and code", async () => {
  const { store } = await loadModules();
  const snippets = store.createDefaultSnippets();
  assert.equal(snippets.length, 6);

  const sqlOnly = store.searchSnippets(snippets, "", "SQL");
  assert.equal(sqlOnly.length, 1);
  assert.equal(sqlOnly[0].category, "SQL");

  const byTag = store.searchSnippets(snippets, "webhook", "ALL");
  assert.equal(byTag.length, 1);
  assert.equal(byTag[0].category, "JSON");

  const byCode = store.searchSnippets(snippets, "ROW_NUMBER", "ALL");
  assert.equal(byCode.length, 1);
  assert.equal(byCode[0].id, "snip_sql_dedup");
});

test("runOfflineDemoComparison produces distinct parallel model outputs with metrics", async () => {
  const { promptEngine, store } = await loadModules();
  const models = store.createDefaultModels();
  const chunksSeen = new Set();

  const results = await promptEngine.runOfflineDemoComparison({
    models,
    systemPrompt: "Be concise.",
    userPrompt: "Design an offline-first cache invalidation strategy",
    delayMs: 0,
    onChunk: (modelId) => chunksSeen.add(modelId)
  });

  assert.equal(results.length, 3);
  assert.equal(chunksSeen.size, 3);
  for (const r of results) {
    assert.equal(r.ok, true);
    assert.equal(r.mode, "demo");
    assert.ok(r.latencyMs > 0);
    assert.ok(r.chars > 40);
    assert.ok(r.tokens > 10);
  }
  assert.notEqual(results[0].text, results[1].text);
  assert.notEqual(results[1].text, results[2].text);
});

test("AES-256-GCM encrypted backup roundtrips state and rejects wrong passphrase", async () => {
  const { store } = await loadModules();
  const original = store.createDefaultState();
  original.promptLab.title = "加密测试模板";
  original.models[0].apiKey = "sk-local-test-999";
  original.settings.palette = "moss";

  const encrypted = await store.encryptBackup(original, "my-strong-pass", 100000);
  const parsed = JSON.parse(encrypted);
  assert.equal(parsed.format, "aes-gcm-v1");
  assert.ok(!encrypted.includes("sk-local-test-999"), "Ciphertext must not leak plaintext API key");

  const restored = await store.decryptBackup(encrypted, "my-strong-pass");
  assert.equal(restored.promptLab.title, "加密测试模板");
  assert.equal(restored.models[0].apiKey, "sk-local-test-999");
  assert.equal(restored.settings.palette, "moss");

  await assert.rejects(
    () => store.decryptBackup(encrypted, "wrong-pass"),
    /解密失败/
  );
});

test("exportPlainBackup strips model apiKey, URL userinfo, and sensitive HTTP headers including history", async () => {
  const { store } = await loadModules();
  const state = store.createDefaultState();
  state.models[0].apiKey = "sk-live-secret-key-12345";
  state.models[0].baseUrl = "https://alice:supersecret@api.example.com/v1";
  state.httpClient.url = "https://bob:pw123@webhook.example.com/hook";
  state.httpClient.headersText = JSON.stringify({
    "Content-Type": "application/json",
    Authorization: "Bearer tok-secret-abc",
    "X-API-Key": "key-secret-xyz",
    "Api-Key": "ak-secret-111",
    Cookie: "session=secret-cookie",
    "Proxy-Authorization": "Basic c2VjcmV0",
    "X-Auth-Token": "auth-tok-999",
    "X-Custom-Safe": "keep-me"
  });
  state.httpClient.history = [
    {
      id: "req_1",
      method: "POST",
      url: "https://carol:histpass@api.example.com/events",
      headersText: JSON.stringify({
        Accept: "application/json",
        authorization: "Bearer history-bearer-secret",
        "x-api-key": "history-api-key-secret",
        cookie: "sid=history-cookie-secret",
        "Set-Cookie": "sid=set-cookie-secret"
      }),
      bodyText: '{"ok":true}',
      status: 200,
      latencyMs: 120,
      time: "12:00:00"
    }
  ];

  const plainJson = store.exportPlainBackup(state);

  // Must not leak any sensitive secrets anywhere in the exported JSON
  for (const secret of [
    "sk-live-secret-key-12345",
    "supersecret",
    "pw123",
    "histpass",
    "tok-secret-abc",
    "key-secret-xyz",
    "ak-secret-111",
    "secret-cookie",
    "c2VjcmV0",
    "auth-tok-999",
    "history-bearer-secret",
    "history-api-key-secret",
    "history-cookie-secret",
    "set-cookie-secret"
  ]) {
    assert.ok(!plainJson.includes(secret), `Plaintext backup leaked secret: ${secret}`);
  }

  const parsed = JSON.parse(plainJson);
  assert.equal(parsed.data.models[0].apiKey, "");
  assert.equal(parsed.data.models[0].baseUrl, "https://api.example.com/v1");
  assert.equal(parsed.data.httpClient.url, "https://webhook.example.com/hook");

  const exportedHeaders = JSON.parse(parsed.data.httpClient.headersText);
  assert.equal(exportedHeaders["Content-Type"], "application/json");
  assert.equal(exportedHeaders["X-Custom-Safe"], "keep-me");
  assert.equal(exportedHeaders.Authorization, undefined);

  const histHeaders = JSON.parse(parsed.data.httpClient.history[0].headersText);
  assert.equal(histHeaders.Accept, "application/json");
  assert.equal(histHeaders.authorization, undefined);
  assert.equal(parsed.data.httpClient.history[0].url, "https://api.example.com/events");

  // Original live state must remain unmutated
  assert.equal(state.models[0].apiKey, "sk-live-secret-key-12345");
});

test("validateBackupPayload and importPlainBackup reject corrupted or invalid payloads", async () => {
  const { store } = await loadModules();

  assert.equal(store.validateBackupPayload(null).ok, false);
  assert.equal(store.validateBackupPayload([]).ok, false);
  assert.equal(store.validateBackupPayload({}).ok, false);
  assert.equal(store.validateBackupPayload({ format: "aes-gcm-v1", data: {} }).ok, false);

  const badVersion = store.createDefaultState();
  badVersion.schemaVersion = 99;
  assert.equal(store.validateBackupPayload(badVersion).ok, false);

  const emptyModels = store.createDefaultState();
  emptyModels.models = [];
  assert.equal(store.validateBackupPayload(emptyModels).ok, false);

  const badSnippets = store.createDefaultState();
  badSnippets.snippets = "not-an-array";
  assert.equal(store.validateBackupPayload(badSnippets).ok, false);

  assert.throws(() => store.importPlainBackup("{not valid json"), /JSON/);
  assert.throws(() => store.importPlainBackup(JSON.stringify({ hello: "world" })), /promptLab/);
  assert.throws(
    () => store.importPlainBackup(JSON.stringify({ format: "plain-v1", data: { promptLab: {}, models: [], snippets: [] } })),
    /模型配置/
  );
});

test("encryptBackup enforces passphrase >= 8, decryptBackup keeps legacy passphrase compatibility & checks PBKDF2 bounds", async () => {
  const { store } = await loadModules();
  const state = store.createDefaultState();

  // New encrypt rejects passphrases shorter than 8 characters
  await assert.rejects(
    () => store.encryptBackup(state, "short7!", 100000),
    /至少需要 8 个字符/
  );

  // New encrypt rejects out-of-bounds iterations
  await assert.rejects(
    () => store.encryptBackup(state, "long-enough-pass", 50000),
    /PBKDF2 迭代次数/
  );
  await assert.rejects(
    () => store.encryptBackup(state, "long-enough-pass", 900000),
    /PBKDF2 迭代次数/
  );

  // Simulate an older backup created with a 4-character passphrase and valid 120000 iterations
  const legacyPass = "1234";
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16));
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(legacyPass),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  const key = await globalThis.crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 120000, hash: "SHA-256" },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );
  const cipherBuf = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(state))
  );
  const toB64 = (u8) => Buffer.from(u8).toString("base64");
  const legacyPayload = {
    app: "PromptForge",
    format: "aes-gcm-v1",
    kdf: "PBKDF2-SHA256",
    iterations: 120000,
    salt: toB64(salt),
    iv: toB64(iv),
    ciphertext: toB64(new Uint8Array(cipherBuf))
  };

  // Legacy short passphrase must still decrypt cleanly
  const restored = await store.decryptBackup(JSON.stringify(legacyPayload), legacyPass);
  assert.equal(restored.promptLab.title, state.promptLab.title);

  // Out-of-bounds PBKDF2 iterations must be rejected on decrypt
  await assert.rejects(
    () => store.decryptBackup(JSON.stringify({ ...legacyPayload, iterations: 1000 }), legacyPass),
    /PBKDF2 迭代次数超出安全范围/
  );
  await assert.rejects(
    () => store.decryptBackup(JSON.stringify({ ...legacyPayload, iterations: 1000000 }), legacyPass),
    /PBKDF2 迭代次数超出安全范围/
  );

  // Invalid salt or iv byte lengths must be rejected on decrypt
  await assert.rejects(
    () => store.decryptBackup(JSON.stringify({ ...legacyPayload, salt: toB64(new Uint8Array(8)) }), legacyPass),
    /salt 需 16 字节/
  );
  await assert.rejects(
    () => store.decryptBackup(JSON.stringify({ ...legacyPayload, iv: toB64(new Uint8Array(16)) }), legacyPass),
    /iv 需 12 字节/
  );
});

test("saveState handles QuotaExceededError and detects cross-tab _rev conflicts", async () => {
  const { store } = await loadModules();
  const backing = new Map();
  const mockStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v))
  };

  // Tab A loads and saves twice
  const tabA = store.createDefaultState();
  const res1 = store.saveState(tabA, mockStorage);
  assert.deepEqual(res1, { ok: true, rev: 1, conflict: false, error: null });
  assert.equal(tabA._rev, 1);

  // Tab B loads at rev 1
  const tabB = store.loadState(mockStorage);
  assert.equal(tabB._rev, 1);

  // Tab A saves again -> rev 2
  tabA.promptLab.title = "Tab A update";
  const res2 = store.saveState(tabA, mockStorage);
  assert.deepEqual(res2, { ok: true, rev: 2, conflict: false, error: null });

  // Tab B (still at rev 1) tries to save -> must detect cross-tab conflict
  tabB.promptLab.title = "Tab B stale write";
  const conflictRes = store.saveState(tabB, mockStorage);
  assert.equal(conflictRes.ok, false);
  assert.equal(conflictRes.conflict, true);
  // A remote storage event can flag a collision even if both tabs wrote the same revision.
  const equalRev = store.saveState(store.loadState(mockStorage), mockStorage, { conflict: true });
  assert.equal(equalRev.conflict, true);
  // Stored data must remain Tab A's version
  assert.equal(store.loadState(mockStorage).promptLab.title, "Tab A update");

  // Explicit force override succeeds and advances _rev monotonically
  const forcedRes = store.saveState(tabB, mockStorage, { force: true });
  assert.deepEqual(forcedRes, { ok: true, rev: 3, conflict: false, error: null });
  assert.equal(store.loadState(mockStorage).promptLab.title, "Tab B stale write");

  // QuotaExceededError handling
  const quotaStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error("Storage quota exceeded");
      err.name = "QuotaExceededError";
      throw err;
    }
  };
  const stateForQuota = store.createDefaultState();
  const quotaRes = store.saveState(stateForQuota, quotaStorage);
  assert.equal(quotaRes.ok, false);
  assert.equal(quotaRes.quotaExceeded, true);
  assert.equal(quotaRes.conflict, false);
  assert.equal(stateForQuota._rev, 0, "_rev must not advance when setItem fails");
});

test("sw.js caches all web assets, keeps CI revision placeholder, and avoids forced skipWaiting on install", () => {
  const swSource = fs.readFileSync(path.join(WEB_DIR, "sw.js"), "utf8");
  assert.ok(
    swSource.includes('SHELL_REVISION = "1.0.0-dev"'),
    "sw.js must contain 1.0.0-dev placeholder for CI cache busting"
  );

  const installBlock = swSource.match(/addEventListener\("install"[\s\S]*?\}\);/);
  assert.ok(installBlock && !installBlock[0].includes("skipWaiting"), "sw.js must not force skipWaiting during install");
  assert.ok(swSource.includes('type === "SKIP_WAITING"'), "sw.js must wait for explicit SKIP_WAITING message");

  const webFiles = fs
    .readdirSync(WEB_DIR)
    .filter((file) => file !== "sw.js" && !file.startsWith("."));

  for (const file of webFiles) {
    assert.ok(
      swSource.includes(`"./${file}"`),
      `sw.js CORE_ASSETS is missing "./${file}"`
    );
  }
});

test("Service Worker keeps the active release intact until the waiting release is approved", async () => {
  const source = fs.readFileSync(path.join(WEB_DIR, "sw.js"), "utf8");
  const scope = "https://pwa.example.test/project/";
  const releases = new Map();
  const caches = {
    async open(key) {
      if (!releases.has(key)) releases.set(key, new Map());
      const entries = releases.get(key);
      return {
        async addAll(requests) {
          const pending = [];
          for (const request of requests) {
            assert.equal(request.cache, "reload");
            if (failInstall && request.url.endsWith("/styles.css")) throw new Error("asset unavailable");
            pending.push([request.url, request.url]);
          }
          for (const [url, response] of pending) entries.set(url, response);
        },
        async match(url) { return entries.get(url); },
      };
    },
    async keys() { return [...releases.keys()]; },
    async delete(key) { return releases.delete(key); },
  };
  let failInstall = false;
  function startWorker(revision) {
    const handlers = new Map();
    const lifecycle = { skipCalls: 0, claimCalls: 0 };
    const self = {
      registration: { scope },
      addEventListener(type, handler) { handlers.set(type, handler); },
      async skipWaiting() { lifecycle.skipCalls++; },
      clients: { async claim() { lifecycle.claimCalls++; } },
    };
    vm.runInNewContext(source.replace("1.0.0-dev", revision), { self, caches, Request, URL,
      fetch: () => { throw new Error("unexpected offline network request"); } });
    function emit(type, event = {}) {
      let work;
      handlers.get(type)({ ...event, waitUntil(p) { work = p; }, respondWith(p) { work = p; } });
      return work;
    }
    return { emit, lifecycle };
  }
  const live = startWorker("old-release");
  await live.emit("install");
  await live.emit("activate");
  const request = { url: scope, mode: "navigate", method: "GET" };
  const oldKey = [...releases.keys()][0];
  const oldIndex = scope + "index.html";
  releases.get(oldKey).set(oldIndex, "old release");
  const next = startWorker("new-release");
  failInstall = true;
  await assert.rejects(next.emit("install"), /asset unavailable/);
  assert.equal(await live.emit("fetch", { request }), "old release");
  assert.equal(next.lifecycle.skipCalls, 0);
  failInstall = false;
  await next.emit("install");
  assert.equal(next.lifecycle.skipCalls, 0);
  assert.equal(next.lifecycle.claimCalls, 0);
  assert.equal(await live.emit("fetch", { request }), "old release");
  assert.equal(next.emit("fetch", { request: { url: scope + "api/private", method: "GET" } }), undefined);
  next.emit("message", { data: { type: "unrelated" } });
  assert.equal(next.lifecycle.skipCalls, 0);
  await next.emit("message", { data: { type: "SKIP_WAITING" } });
  assert.equal(next.lifecycle.skipCalls, 1);
  await next.emit("activate");
  assert.equal(next.lifecycle.claimCalls, 1);
  assert.equal(releases.has(oldKey), false);
  assert.equal(await next.emit("fetch", { request }), oldIndex);
});

test("A Service Worker update never reloads an unconfirmed tab", async () => {
  const source = fs.readFileSync(path.join(WEB_DIR, "app.js"), "utf8");
  const register = source.match(/^([ \t]*)function registerServiceWorker\(\) \{[\s\S]*?^\1\}/m);
  assert.ok(register);
  async function tab(controller = {}) {
    const events = new Map();
    const notice = { hidden: true };
    const button = {};
    const stats = { requests: 0, reloads: 0 };
    const waiting = { state: "installed", postMessage(message) { if (message.type === "SKIP_WAITING") stats.requests++; } };
    const registration = { waiting, addEventListener() {} };
    const serviceWorker = {
      controller,
      register: async () => registration,
      addEventListener(type, listener) { events.set(type, listener); }
    };
    const context = {
      navigator: { serviceWorker },
      window: { location: { reload() { stats.reloads++; } } },
      $: (id) => ({ "update-notice": notice, "reload-sw-btn": button })[id],
      showToast() {}, toast() {}, isEditMode: false, activeAbortController: null, timer: { running: false, pausedMs: null },
    };
    vm.runInNewContext(register[0] + "\nregisterServiceWorker();", context);
    await Promise.resolve();
    function activate() { serviceWorker.controller = {}; events.get("controllerchange")(); }
    return { activate, button, context, notice, stats };
  }
  const first = await tab(null);
  first.activate();
  assert.equal(first.notice.hidden, true);
  assert.equal(first.stats.reloads, 0);
  const other = await tab();
  other.activate();
  assert.equal(other.notice.hidden, false);
  assert.equal(other.stats.reloads, 0);
  const local = await tab();
  const setBusy = (flag) => {
    local.context.isEditMode = flag;
    local.context.activeAbortController = flag ? {} : null;
    local.context.timer.running = flag;
  };
  setBusy(true);
  local.button.onclick();
  assert.equal(local.stats.requests, 0);
  setBusy(false);
  local.button.onclick();
  assert.equal(local.stats.requests, 1);
  setBusy(true);
  local.activate();
  assert.equal(local.stats.reloads, 0);
  setBusy(false);
  local.button.onclick();
  assert.equal(local.stats.reloads, 1);
});

test("Plaintext backup redacts query credentials and malformed header drafts", async () => {
  const { store } = await loadModules();
  const state = store.createDefaultState();
  state.models[0].baseUrl = "https://example.test/v1?api-version=2026-01-01&api_key=fixture-key";
  state.httpClient.url = "https://example.test/hooks?access_token=fixture-token&event=ready";
  state.httpClient.headersText = "invalid header draft fixture-header";
  const text = store.exportPlainBackup(state);
  assert.doesNotMatch(text, /fixture-(key|token|header)/);
  assert.match(text, /api-version=2026-01-01/);
  assert.match(text, /event=ready/);
  assert.equal(store.importPlainBackup(text).httpClient.headersText, "{}");
});

test("Network and cURL paths enforce HTTP(S) URLs and preserve model query parameters", async () => {
  const { httpUtils, promptEngine } = await loadModules();
  assert.equal(promptEngine.normalizeChatEndpoint("https://example.test/v1?version=1"),
    "https://example.test/v1/chat/completions?version=1");
  assert.equal(promptEngine.isLocalEndpoint("http://localhost.example.test/v1"), false);
  assert.equal(promptEngine.isLocalEndpoint("http://[::1]:8000/v1"), true);
  assert.throws(() => httpUtils.buildCurlCommand({ url: "file:///example.txt" }), /HTTP/);
  assert.match(httpUtils.buildCurlCommand({ url: "https://example.test/" }), /--url/);
  let fetchCalls = 0;
  const fetchImpl = async () => { fetchCalls++; };
  const invalidRequest = await httpUtils.executeHttpRequest({ url: "file:///example.txt", fetchImpl });
  const insecureModel = await promptEngine.runOpenAICompatibleRequest({
    model: { baseUrl: "http://example.test/v1", apiKey: "fixture" }, fetchImpl
  });
  assert.equal(invalidRequest.ok, false);
  assert.equal(insecureModel.ok, false);
  assert.equal(fetchCalls, 0);
});

test("v2.0 multi-template prompt library supports 3 built-in templates, CRUD, and v1 migration", async () => {
  const { store, promptEngine } = await loadModules();

  // Default v2 state ships with 3 developer templates
  const state = store.createDefaultState();
  assert.equal(state.promptLab.templates.length, 3);
  assert.equal(state.promptLab.activeTemplateId, "tpl_arch_review");
  assert.equal(state.promptLab.templates[0].title, "代码架构与边界审阅模板");
  assert.equal(state.promptLab.templates[1].title, "SQL 慢查询与索引诊断");
  assert.equal(state.promptLab.templates[2].title, "技术文档 / PR 变更精炼总结");

  // Verify SQL & PR template variables are cleanly extracted
  const sqlVars = promptEngine.extractVariables(
    state.promptLab.templates[1].systemPrompt,
    state.promptLab.templates[1].userPrompt
  );
  assert.deepEqual(sqlVars, ["dialect", "schema", "query"]);
  const prVars = promptEngine.extractVariables(
    state.promptLab.templates[2].systemPrompt,
    state.promptLab.templates[2].userPrompt
  );
  assert.deepEqual(prVars, ["audience", "diff"]);

  // Switch template isolates systemPrompt, userPrompt, variables, snapshots
  const switched = store.switchPromptTemplate(state.promptLab, "tpl_sql_perf");
  assert.equal(switched.id, "tpl_sql_perf");
  assert.equal(state.promptLab.title, "SQL 慢查询与索引诊断");
  assert.equal(state.promptLab.variables.dialect, "PostgreSQL 16");

  // Create & duplicate template
  const created = store.createPromptTemplate(state.promptLab, {
    title: "API 契约测试生成器",
    userPrompt: "针对 {{endpoint}} 生成边界测试"
  });
  assert.equal(state.promptLab.templates.length, 4);
  assert.equal(state.promptLab.activeTemplateId, created.id);

  const dup = store.duplicatePromptTemplate(state.promptLab, created.id);
  assert.equal(state.promptLab.templates.length, 5);
  assert.equal(dup.title, "API 契约测试生成器（副本）");
  assert.notEqual(dup.id, created.id);

  // Delete template
  const delRes = store.deletePromptTemplate(state.promptLab, dup.id);
  assert.equal(delRes.ok, true);
  assert.equal(state.promptLab.templates.length, 4);

  // Backward-compatible migration from v1 saved state (no templates array)
  const v1Raw = {
    schemaVersion: 1,
    promptLab: {
      title: "用户自定义 v1 模板",
      systemPrompt: "v1 system",
      userPrompt: "Hello {{name}}",
      variables: { name: "World" },
      snapshots: []
    },
    models: store.createDefaultModels(),
    snippets: store.createDefaultSnippets()
  };
  const validation = store.validateBackupPayload(v1Raw);
  assert.equal(validation.ok, true);
  assert.equal(validation.state.promptLab.templates.length, 3);
  assert.equal(validation.state.promptLab.title, "用户自定义 v1 模板");
  assert.equal(validation.state.promptLab.templates[0].title, "用户自定义 v1 模板");
  assert.equal(validation.state.promptLab.templates[1].title, "SQL 慢查询与索引诊断");
  assert.equal(validation.state.promptLab.templates[2].title, "技术文档 / PR 变更精炼总结");
});

test("v2.0 exportEvalReportMarkdown formats prompt, metrics, ratings, winner badge, and responses", async () => {
  const { promptEngine, store } = await loadModules();
  const models = store.createDefaultModels().slice(0, 2);
  const demoResults = await promptEngine.runOfflineDemoComparison({
    models,
    systemPrompt: "Be concise.",
    userPrompt: "Review {{service}} latency",
    delayMs: 0
  });
  const resultsMap = new Map(demoResults.map((r) => [r.modelId, r]));
  const ratingsMap = new Map([
    [models[0].id, 5],
    [models[1].id, 3]
  ]);

  const md = promptEngine.exportEvalReportMarkdown({
    title: "延迟审阅评测",
    systemPrompt: "Be concise.",
    userPrompt: "Review {{service}} latency",
    variables: { service: "billing-api" },
    models,
    results: resultsMap,
    ratings: ratingsMap,
    winnerModelId: models[0].id,
    exportedAt: "2026-12-07T12:00:00.000Z"
  });

  assert.match(md, /# Prompt 评测报告：延迟审阅评测/);
  assert.match(md, /Review billing-api latency/);
  assert.match(md, /★★★★★ \(5\/5\)/);
  assert.match(md, /★★★☆☆ \(3\/5\)/);
  assert.match(md, /🏆 胜出/);
  assert.match(md, /DeepSeek Chat/);
  assert.match(md, /GPT-4o Mini/);
  assert.match(md, /ms/);
  assert.ok(md.includes(demoResults[0].text), "Report must include full response text for model 0");
  assert.ok(md.includes(demoResults[1].text), "Report must include full response text for model 1");
});

test("v2.0 HTTP environment interpolation, JSON formatter, and plaintext backup secret redaction", async () => {
  const { httpUtils, store } = await loadModules();

  const envVars = { BASE_URL: "https://staging.api.test", API_VERSION: "v2" };
  assert.equal(
    httpUtils.interpolateEnv("{{BASE_URL}}/{{API_VERSION}}/hooks/{{UNKNOWN}}", envVars),
    "https://staging.api.test/v2/hooks/{{UNKNOWN}}"
  );
  assert.equal(
    httpUtils.interpolateEnv('{"X-Ver":"{{API_VERSION}}"}', envVars),
    '{"X-Ver":"v2"}'
  );

  // JSON format & minify
  const pretty = httpUtils.formatJsonText('{"b":2,"a":[1,2]}');
  assert.equal(pretty.ok, true);
  assert.equal(pretty.text, '{\n  "b": 2,\n  "a": [\n    1,\n    2\n  ]\n}');

  const minified = httpUtils.formatJsonText(pretty.text, { minify: true });
  assert.equal(minified.ok, true);
  assert.equal(minified.text, '{"b":2,"a":[1,2]}');

  const invalidJson = httpUtils.formatJsonText("{broken");
  assert.equal(invalidJson.ok, false);
  assert.match(invalidJson.error, /JSON 格式无效/);

  // Plaintext backup must strip sensitive environment variables and embedded URL credentials
  const state = store.createDefaultState();
  state.httpClient.activeEnv = "prod";
  state.httpClient.url = "{{BASE_URL}}/webhooks?token=leak-query-tok&event=ok";
  state.httpClient.environments.prod.BASE_URL = "https://admin:prodpass@api.prod.test";
  state.httpClient.environments.prod.API_KEY = "sk-prod-env-secret";
  state.httpClient.environments.prod.AUTH_TOKEN = "bearer-prod-secret";
  state.httpClient.environments.prod.REGION = "us-east-1";

  const exported = store.exportPlainBackup(state);
  for (const secret of ["prodpass", "sk-prod-env-secret", "bearer-prod-secret", "leak-query-tok"]) {
    assert.ok(!exported.includes(secret), `Plaintext backup leaked env secret: ${secret}`);
  }
  const reimported = store.importPlainBackup(exported);
  assert.equal(reimported.httpClient.activeEnv, "prod");
  assert.equal(reimported.httpClient.environments.prod.BASE_URL, "https://api.prod.test/");
  assert.equal(reimported.httpClient.environments.prod.API_KEY, "");
  assert.equal(reimported.httpClient.environments.prod.AUTH_TOKEN, "");
  assert.equal(reimported.httpClient.environments.prod.REGION, "us-east-1");
  assert.equal(reimported.httpClient.url, "{{BASE_URL}}/webhooks?event=ok");
});
