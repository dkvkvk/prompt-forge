const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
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

  const encrypted = await store.encryptBackup(original, "my-strong-pass", 10000);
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

test("sw.js caches all web assets and keeps CI revision placeholder", () => {
  const swSource = fs.readFileSync(path.join(WEB_DIR, "sw.js"), "utf8");
  assert.ok(
    swSource.includes('CACHE_REVISION = "1.0.0-dev"'),
    "sw.js must contain 1.0.0-dev placeholder for CI cache busting"
  );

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
