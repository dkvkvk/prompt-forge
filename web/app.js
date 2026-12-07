import {
  SNIPPET_CATEGORIES,
  STORAGE_KEY,
  createDefaultState,
  decryptBackup,
  encryptBackup,
  exportPlainBackup,
  importPlainBackup,
  loadState,
  saveState,
  searchSnippets
} from "./store.js";
import {
  computeLineDiff,
  createSnapshot,
  estimateTokens,
  extractVariables,
  renderTemplate,
  runOfflineDemoComparison,
  runOpenAICompatibleRequest
} from "./prompt-engine.js";
import {
  buildChatCompletionCurl,
  buildCurlCommand,
  executeHttpRequest,
  parseHeadersJson
} from "./http-utils.js";

let state = loadState();
let activeView = "lab";
let activeSnippetCategory = "ALL";
let compareResults = new Map();
let activeAbortController = null;
let lastHttpResponseText = "";
let paletteItems = [];
let paletteSelectedIndex = 0;
let toastTimer = null;

const MAX_BACKUP_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_DIFF_TYPES = new Set(["same", "add", "del"]);
const ALLOWED_HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const $ = (id) => document.getElementById(id);

function persist(options = {}) {
  const res = saveState(state, globalThis.localStorage, options);
  if (!res.ok) {
    if (res.conflict) {
      showToast("检测到其他标签页已修改数据，为防止覆盖已暂停保存，请刷新页面同步");
    } else if (res.quotaExceeded) {
      showToast("本地存储空间不足（QuotaExceededError），请导出备份或清理历史记录");
    } else {
      showToast(`保存失败：${res.error || "未知错误"}`);
    }
  }
  return res;
}

function showToast(message) {
  const el = $("toast");
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2400);
}

async function copyText(text, successMsg = "已复制到剪贴板") {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    showToast(successMsg);
  } catch {
    showToast("复制失败，请手动选择文本复制");
  }
}

function downloadFile(filename, content) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTemp(value) {
  const num = Number(value);
  return Number.isFinite(num) ? Math.min(2, Math.max(0, num)).toFixed(1) : "0.7";
}

/* ==================== Theme & Palette ==================== */
const systemDarkQuery = window.matchMedia?.("(prefers-color-scheme: dark)");

function resolveTheme(mode) {
  if (mode === "light" || mode === "dark") return mode;
  return systemDarkQuery?.matches ? "dark" : "light";
}

function applyAppearance() {
  const resolved = resolveTheme(state.settings.theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.palette = state.settings.palette;

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute("content", resolved === "dark" ? "#0f1318" : "#244b5a");
  }

  $("quick-theme-btn").textContent = resolved === "dark" ? "深色" : "浅色";

  document.querySelectorAll("[data-theme-choice]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.themeChoice === state.settings.theme));
  });
  document.querySelectorAll("[data-palette-choice]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.paletteChoice === state.settings.palette));
  });
}

systemDarkQuery?.addEventListener?.("change", () => {
  if (state.settings.theme === "system") applyAppearance();
});

/* ==================== View Tabs ==================== */
function switchView(view) {
  activeView = view;
  const map = { lab: "view-lab", tools: "view-tools", models: "view-models" };
  document.querySelectorAll(".view-tab").forEach((tab) => {
    const isSelected = tab.dataset.view === view;
    tab.setAttribute("aria-selected", String(isSelected));
  });
  for (const [key, panelId] of Object.entries(map)) {
    $(panelId).hidden = key !== view;
  }
}

/* ==================== Prompt Lab ==================== */
function getRenderedPrompts() {
  const { systemPrompt, userPrompt, variables } = state.promptLab;
  return {
    system: renderTemplate(systemPrompt, variables),
    user: renderTemplate(userPrompt, variables)
  };
}

function updatePromptStats() {
  const rendered = getRenderedPrompts();
  const combined = `${rendered.system}\n${rendered.user}`.trim();
  const tokens = estimateTokens(combined);
  $("prompt-token-chip").textContent = `~${tokens} tokens`;
  $("prompt-char-count").textContent = `${rendered.user.length} 字符`;
}

function renderVariablesGrid() {
  const vars = extractVariables(state.promptLab.systemPrompt, state.promptLab.userPrompt);
  const grid = $("variables-grid");
  const countLabel = $("vars-count-label");

  if (vars.length === 0) {
    countLabel.textContent = "在 Prompt 中输入 {{变量名}} 自动生成表单";
    grid.innerHTML = "";
    return;
  }

  countLabel.textContent = `已识别 ${vars.length} 个变量`;
  grid.innerHTML = vars
    .map((name) => {
      const val = state.promptLab.variables[name] || "";
      return `
        <label class="var-card">
          <span class="var-tag">{{${escapeHtml(name)}}}</span>
          <input type="text" data-var-name="${escapeHtml(name)}" value="${escapeHtml(val)}" placeholder="填写 ${escapeHtml(name)}..." />
        </label>
      `;
    })
    .join("");
}

function renderSnapshots() {
  const list = $("snapshot-list");
  const snaps = state.promptLab.snapshots;
  $("snapshot-count-pill").textContent = `${snaps.length} 个版本`;

  if (snaps.length === 0) {
    list.innerHTML = `<li class="muted small">暂无快照，点击「保存快照」记录当前版本。</li>`;
    return;
  }

  list.innerHTML = snaps
    .slice()
    .reverse()
    .map((snap) => {
      const dateStr = snap.createdAt ? String(snap.createdAt).slice(5, 16).replace("T", " ") : "";
      const charCount = String(snap.userPrompt || "").length;
      return `
        <li class="item-row">
          <div class="item-main">
            <span class="item-title">${escapeHtml(snap.label)} · ${escapeHtml(snap.note || snap.title)}</span>
            <span class="item-meta">${escapeHtml(dateStr)} · ${charCount} 字符</span>
          </div>
          <div class="row">
            <button class="btn-quiet btn-sm" type="button" data-snap-diff="${escapeHtml(snap.id)}">对比</button>
            <button class="btn-quiet btn-sm" type="button" data-snap-restore="${escapeHtml(snap.id)}">恢复</button>
            <button class="btn-quiet btn-sm danger-text" type="button" data-snap-delete="${escapeHtml(snap.id)}" aria-label="删除快照">×</button>
          </div>
        </li>
      `;
    })
    .join("");
}

function showSnapshotDiff(snapId) {
  const snap = state.promptLab.snapshots.find((s) => s.id === snapId);
  if (!snap) return;
  const lines = computeLineDiff(snap.userPrompt, state.promptLab.userPrompt);
  $("diff-title").textContent = `${snap.label} → 当前编辑稿`;
  $("diff-content").innerHTML = lines
    .map((line) => {
      const safeType = ALLOWED_DIFF_TYPES.has(line.type) ? line.type : "same";
      const prefix = safeType === "add" ? "+ " : safeType === "del" ? "- " : "  ";
      return `<div class="diff-line ${safeType}">${escapeHtml(prefix + line.text)}</div>`;
    })
    .join("");
  $("diff-box").hidden = false;
}

function renderModelSelectorChips() {
  const container = $("model-selector-chips");
  const selected = new Set(state.promptLab.selectedModelIds);
  container.innerHTML = state.models
    .map((m) => {
      const isOn = selected.has(m.id) ? "true" : "false";
      return `
        <button
          class="btn-chip"
          type="button"
          data-select-model="${escapeHtml(m.id)}"
          aria-pressed="${isOn}"
        >
          ${escapeHtml(m.name)}
        </button>
      `;
    })
    .join("");
}

function getSelectedModels() {
  const idSet = new Set(state.promptLab.selectedModelIds);
  const chosen = state.models.filter((m) => idSet.has(m.id));
  return chosen.length > 0 ? chosen : state.models.slice(0, 2);
}

function renderCompareCards() {
  const grid = $("compare-grid");
  const models = getSelectedModels();

  grid.innerHTML = models
    .map((model) => {
      const res = compareResults.get(model.id);
      const cardClass = res?.statusState === "running"
        ? "compare-card streaming"
        : res?.ok
        ? "compare-card ok"
        : "compare-card";

      let badgeHtml = `<span class="status-badge">就绪</span>`;
      if (res?.statusState === "running") {
        badgeHtml = `<span class="status-badge running">生成中…</span>`;
      } else if (res && !res.ok) {
        badgeHtml = `<span class="status-badge error">失败</span>`;
      } else if (res?.mode === "demo") {
        badgeHtml = `<span class="status-badge demo">离线模拟</span>`;
      } else if (res?.ok) {
        badgeHtml = `<span class="status-badge ok">实时完成</span>`;
      }

      const bodyClass = !res
        ? "compare-body placeholder"
        : res.error && !res.text
        ? "compare-body error-body"
        : "compare-body";

      const bodyContent = !res
        ? `点击「并排运行对比」查看 ${model.name} (${model.modelId}) 的响应表现。${
            model.apiKey ? "" : "\n未填写 API Key，将自动使用离线模拟模式。"
          }`
        : res.error && !res.text
        ? res.error
        : res.text || "正在等待首个 Token…";

      const latency = res?.latencyMs != null && Number.isFinite(Number(res.latencyMs)) ? `${Math.round(Number(res.latencyMs))} ms` : "-- ms";
      const chars = res?.chars != null && Number.isFinite(Number(res.chars)) ? `${Math.round(Number(res.chars))} 字` : "-- 字";
      const tokens = res?.tokens != null && Number.isFinite(Number(res.tokens)) ? `~${Math.round(Number(res.tokens))} tok` : "-- tok";

      return `
        <article class="${cardClass}" data-compare-card="${escapeHtml(model.id)}">
          <div class="compare-head">
            <div class="compare-model-name">
              <span>${escapeHtml(model.name)}</span>
              <span class="tag-chip">T=${formatTemp(model.temperature)}</span>
            </div>
            ${badgeHtml}
          </div>
          <pre class="${bodyClass}">${escapeHtml(bodyContent)}</pre>
          <div class="compare-footer">
            <div class="metrics-row">
              <span>${escapeHtml(latency)}</span>
              <span>${escapeHtml(chars)}</span>
              <span>${escapeHtml(tokens)}</span>
            </div>
            <button class="btn-quiet btn-sm" type="button" data-copy-output="${escapeHtml(model.id)}" ${
              res?.text ? "" : "disabled"
            }>复制</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function updateSingleCompareCard(modelId) {
  const card = document.querySelector(`[data-compare-card="${CSS.escape(modelId)}"]`);
  if (!card) {
    renderCompareCards();
    return;
  }
  const res = compareResults.get(modelId);
  const body = card.querySelector(".compare-body");
  if (body && res) {
    body.classList.remove("placeholder", "error-body");
    body.textContent = res.text || res.error || "";
    body.scrollTop = body.scrollHeight;
  }
}

async function runParallelCompare() {
  if (activeAbortController) {
    activeAbortController.abort();
  }
  const models = getSelectedModels();
  if (models.length === 0) {
    showToast("请先至少选择一个模型");
    return;
  }

  const rendered = getRenderedPrompts();
  if (!rendered.user.trim()) {
    showToast("请先输入 User Prompt");
    return;
  }

  activeAbortController = new AbortController();
  const { signal } = activeAbortController;
  $("run-compare-btn").disabled = true;
  $("stop-compare-btn").hidden = false;

  for (const m of models) {
    compareResults.set(m.id, {
      statusState: "running",
      ok: false,
      text: "",
      latencyMs: null,
      chars: 0,
      tokens: 0
    });
  }
  renderCompareCards();

  const forceDemo = state.settings.demoMode;
  const demoModels = [];
  const liveModels = [];

  for (const m of models) {
    const isLocalEndpoint = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/i.test(m.baseUrl || "");
    if (forceDemo || (!m.apiKey?.trim() && !isLocalEndpoint)) {
      demoModels.push(m);
    } else {
      liveModels.push(m);
    }
  }

  const tasks = [];

  if (demoModels.length > 0) {
    tasks.push(
      runOfflineDemoComparison({
        models: demoModels,
        systemPrompt: rendered.system,
        userPrompt: rendered.user,
        delayMs: 22,
        signal,
        onChunk: (modelId, fullText) => {
          compareResults.set(modelId, {
            statusState: "running",
            mode: "demo",
            ok: false,
            text: fullText,
            chars: fullText.length,
            tokens: estimateTokens(fullText)
          });
          updateSingleCompareCard(modelId);
        }
      }).then((results) => {
        for (const r of results) {
          compareResults.set(r.modelId, { ...r, statusState: "done" });
        }
      })
    );
  }

  for (const model of liveModels) {
    tasks.push(
      runOpenAICompatibleRequest({
        model,
        systemPrompt: rendered.system,
        userPrompt: rendered.user,
        signal,
        onChunk: (fullText) => {
          compareResults.set(model.id, {
            statusState: "running",
            mode: "live",
            ok: false,
            text: fullText,
            chars: fullText.length,
            tokens: estimateTokens(fullText)
          });
          updateSingleCompareCard(model.id);
        }
      }).then((res) => {
        compareResults.set(model.id, { ...res, modelId: model.id, statusState: "done" });
      })
    );
  }

  await Promise.all(tasks);
  activeAbortController = null;
  $("run-compare-btn").disabled = false;
  $("stop-compare-btn").hidden = true;
  renderCompareCards();
  showToast(
    demoModels.length === models.length
      ? `已完成 ${models.length} 个模型的离线模拟对比`
      : `已完成 ${models.length} 个模型的并排对比`
  );
}

function hydratePromptLab() {
  $("prompt-title-input").value = state.promptLab.title;
  $("system-prompt-input").value = state.promptLab.systemPrompt;
  $("user-prompt-input").value = state.promptLab.userPrompt;
  $("demo-mode-toggle").checked = Boolean(state.settings.demoMode);
  renderVariablesGrid();
  updatePromptStats();
  renderSnapshots();
  renderModelSelectorChips();
  renderCompareCards();
}

/* ==================== Snippet Vault ==================== */
function renderSnippetCategories() {
  const bar = $("snippet-category-bar");
  const cats = ["ALL", ...SNIPPET_CATEGORIES];
  bar.innerHTML = cats
    .map((cat) => {
      const safeCat = cat === "ALL" || SNIPPET_CATEGORIES.includes(cat) ? cat : "ALL";
      const label = safeCat === "ALL" ? "全部" : safeCat;
      const pressed = activeSnippetCategory === safeCat ? "true" : "false";
      return `<button class="btn-chip" type="button" data-snip-cat="${escapeHtml(safeCat)}" aria-pressed="${pressed}">${escapeHtml(label)}</button>`;
    })
    .join("");
}

function renderSnippets() {
  const query = $("snippet-search-input").value || "";
  const list = searchSnippets(state.snippets, query, activeSnippetCategory);
  const container = $("snippet-list");

  if (list.length === 0) {
    container.innerHTML = `<p class="muted small">没有匹配的代码片段，试试切换分类或新增一条。</p>`;
    return;
  }

  container.innerHTML = list
    .map((snip) => {
      const safeCategory = SNIPPET_CATEGORIES.includes(snip.category) ? snip.category : "JS";
      const tagsHtml = (snip.tags || [])
        .map((tag) => `<span class="tag-chip">#${escapeHtml(tag)}</span>`)
        .join("");
      return `
        <article class="snippet-card">
          <div class="snippet-head">
            <div>
              <h3 class="snippet-title">${escapeHtml(snip.title)}</h3>
              ${snip.note ? `<p class="snippet-note">${escapeHtml(snip.note)}</p>` : ""}
            </div>
            <span class="pill">${escapeHtml(safeCategory)}</span>
          </div>
          ${tagsHtml ? `<div class="snippet-tags">${tagsHtml}</div>` : ""}
          <pre class="code-preview"><code>${escapeHtml(snip.code)}</code></pre>
          <div class="row form-footer">
            <button class="btn-secondary btn-sm" type="button" data-copy-snippet="${escapeHtml(snip.id)}">一键复制</button>
            <button class="btn-quiet btn-sm" type="button" data-edit-snippet="${escapeHtml(snip.id)}">编辑</button>
            <button class="btn-quiet btn-sm danger-text" type="button" data-delete-snippet="${escapeHtml(snip.id)}">删除</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function openSnippetForm(snippet = null) {
  const form = $("snippet-form");
  form.hidden = false;
  if (snippet) {
    $("snippet-edit-id").value = snippet.id;
    $("snippet-title-input").value = snippet.title;
    $("snippet-category-select").value = snippet.category;
    $("snippet-tags-input").value = (snippet.tags || []).join(", ");
    $("snippet-note-input").value = snippet.note || "";
    $("snippet-code-input").value = snippet.code;
  } else {
    $("snippet-edit-id").value = "";
    form.reset();
    $("snippet-category-select").value = activeSnippetCategory === "ALL" ? "Shell" : activeSnippetCategory;
  }
  $("snippet-title-input").focus();
}

/* ==================== HTTP / Webhook Tester ==================== */
function hydrateHttpClient() {
  $("http-method-select").value = state.httpClient.method;
  $("http-url-input").value = state.httpClient.url;
  $("http-headers-input").value = state.httpClient.headersText;
  $("http-body-input").value = state.httpClient.bodyText;
  updateHttpBodyVisibility();
  renderHttpHistory();
}

function updateHttpBodyVisibility() {
  const method = $("http-method-select").value;
  const wrap = $("http-body-wrap");
  wrap.style.opacity = method === "GET" ? "0.55" : "1";
}

function renderHttpHistory() {
  const list = $("http-history-list");
  const history = state.httpClient.history || [];
  if (history.length === 0) {
    list.innerHTML = `<li class="muted small">暂无历史记录。</li>`;
    return;
  }

  list.innerHTML = history
    .map((item) => {
      const safeMethod = ALLOWED_HTTP_METHODS.has(item.method) ? item.method : "GET";
      const statusNum = Number(item.status);
      const statusText = Number.isFinite(statusNum) && statusNum > 0 ? String(Math.round(statusNum)) : "ERR";
      const latencyNum = Number(item.latencyMs);
      const latencyText = Number.isFinite(latencyNum) && latencyNum >= 0 ? String(Math.round(latencyNum)) : "0";
      return `
        <li class="item-row">
          <div class="item-main">
            <div class="row">
              <span class="method-pill">${escapeHtml(safeMethod)}</span>
              <span class="item-title">${escapeHtml(item.url)}</span>
            </div>
            <span class="item-meta">${escapeHtml(statusText)} · ${escapeHtml(latencyText)} ms · ${escapeHtml(item.time)}</span>
          </div>
          <button class="btn-quiet btn-sm" type="button" data-load-history="${escapeHtml(item.id)}">载入</button>
        </li>
      `;
    })
    .join("");
}

async function handleHttpSend(event) {
  event.preventDefault();
  const method = $("http-method-select").value;
  const url = $("http-url-input").value.trim();
  const headersRaw = $("http-headers-input").value;
  const body = $("http-body-input").value;

  const parsedHeaders = parseHeadersJson(headersRaw);
  if (!parsedHeaders.ok) {
    showToast(parsedHeaders.error);
    return;
  }

  state.httpClient.method = method;
  state.httpClient.url = url;
  state.httpClient.headersText = headersRaw;
  state.httpClient.bodyText = body;
  persist();

  const sendBtn = $("http-send-btn");
  sendBtn.disabled = true;
  sendBtn.textContent = "请求中…";
  $("http-response-body").textContent = "正在发送请求…";

  const res = await executeHttpRequest({
    method,
    url,
    headers: parsedHeaders.headers,
    body
  });

  sendBtn.disabled = false;
  sendBtn.textContent = "发送";

  const badge = $("http-status-badge");
  badge.hidden = false;
  badge.className = `status-badge ${res.ok ? "ok" : "error"}`;
  badge.textContent = res.status ? `${res.status} ${res.statusText}` : res.statusText;

  $("http-meta-label").textContent = `${res.latencyMs} ms · ${res.sizeBytes} B`;
  lastHttpResponseText = res.error ? res.error : res.body || "(空响应体)";
  $("http-response-body").textContent = lastHttpResponseText;
  $("copy-http-body-btn").hidden = false;

  state.httpClient.history = [
    {
      id: `req_${Date.now().toString(36)}`,
      method,
      url,
      headersText: headersRaw,
      bodyText: body,
      status: res.status,
      latencyMs: res.latencyMs,
      time: new Date().toTimeString().slice(0, 8)
    },
    ...(state.httpClient.history || [])
  ].slice(0, 12);
  persist();
  renderHttpHistory();
}

/* ==================== Models & Backup ==================== */
function updateSliderFill(slider) {
  const min = Number(slider.min || 0);
  const max = Number(slider.max || 2);
  const val = Number(slider.value || 0);
  const pct = ((val - min) / (max - min)) * 100;
  slider.style.setProperty("--pct", `${pct}%`);
}

function renderModelProfiles() {
  const list = $("model-profile-list");
  list.innerHTML = state.models
    .map((m) => {
      const hasKey = Boolean(m.apiKey?.trim());
      return `
        <li class="item-row">
          <div class="item-main">
            <span class="item-title">${escapeHtml(m.name)} <span class="tag-chip">${escapeHtml(m.modelId)}</span></span>
            <span class="item-meta">${escapeHtml(m.baseUrl)} · T=${formatTemp(m.temperature)} · ${
              hasKey ? "已配 Key" : "离线模拟"
            }</span>
          </div>
          <div class="row">
            <button class="btn-quiet btn-sm" type="button" data-edit-model="${escapeHtml(m.id)}">编辑</button>
            <button class="btn-quiet btn-sm danger-text" type="button" data-delete-model="${escapeHtml(m.id)}" ${
              state.models.length <= 1 ? "disabled" : ""
            }>删除</button>
          </div>
        </li>
      `;
    })
    .join("");
}

function resetModelForm() {
  $("model-edit-id").value = "";
  $("model-form-title").textContent = "新增模型配置";
  $("model-name-input").value = "";
  $("model-id-input").value = "";
  $("model-baseurl-input").value = "https://api.openai.com/v1";
  $("model-apikey-input").value = "";
  $("model-temp-input").value = "0.7";
  $("model-temp-output").textContent = "0.7";
  updateSliderFill($("model-temp-input"));
}

/* ==================== Command & Snippet Palette (Ctrl+K) ==================== */
function buildPaletteItems(query = "") {
  const q = query.trim().toLowerCase();
  const actions = [
    {
      type: "action",
      title: "运行多模型并排对比",
      meta: "Prompt 评测台",
      run: () => {
        switchView("lab");
        runParallelCompare();
      }
    },
    {
      type: "action",
      title: "复制当前渲染后的 Prompt",
      meta: "Prompt 评测台",
      run: () => copyText(getRenderedPrompts().user, "已复制渲染后的 Prompt")
    },
    {
      type: "action",
      title: "切换到：片段与接口",
      meta: "视图",
      run: () => switchView("tools")
    },
    {
      type: "action",
      title: "切换到：模型与备份",
      meta: "视图",
      run: () => switchView("models")
    },
    {
      type: "action",
      title: "切换浅色 / 深色主题",
      meta: "外观",
      run: () => toggleQuickTheme()
    }
  ];

  const matchedSnippets = searchSnippets(state.snippets, query, "ALL").map((s) => ({
    type: "snippet",
    title: s.title,
    meta: `${s.category} · 回车复制`,
    run: () => copyText(s.code, `已复制片段：${s.title}`)
  }));

  const matchedActions = q
    ? actions.filter((a) => `${a.title} ${a.meta}`.toLowerCase().includes(q))
    : actions;

  return [...matchedSnippets, ...matchedActions];
}

function renderPaletteList() {
  const listEl = $("palette-list");
  if (paletteItems.length === 0) {
    listEl.innerHTML = `<li class="muted small" style="padding:10px;">无匹配片段或命令</li>`;
    return;
  }
  if (paletteSelectedIndex >= paletteItems.length) paletteSelectedIndex = 0;
  listEl.innerHTML = paletteItems
    .map(
      (item, idx) => `
      <li>
        <button
          class="palette-item-btn ${idx === paletteSelectedIndex ? "selected" : ""}"
          type="button"
          data-palette-idx="${idx}"
        >
          <span>${escapeHtml(item.title)}</span>
          <span class="palette-item-meta">${escapeHtml(item.meta)}</span>
        </button>
      </li>
    `
    )
    .join("");
}

function openPaletteModal() {
  const modal = $("palette-modal");
  $("palette-search-input").value = "";
  paletteSelectedIndex = 0;
  paletteItems = buildPaletteItems("");
  renderPaletteList();
  if (!modal.open) modal.showModal();
  $("palette-search-input").focus();
}

function toggleQuickTheme() {
  const current = resolveTheme(state.settings.theme);
  state.settings.theme = current === "dark" ? "light" : "dark";
  persist();
  applyAppearance();
}

/* ==================== Event Wiring ==================== */
function bindEvents() {
  // Tabs
  document.querySelectorAll(".view-tab").forEach((tab) => {
    tab.addEventListener("click", () => switchView(tab.dataset.view));
  });

  // Topbar actions
  $("open-palette-btn").addEventListener("click", openPaletteModal);
  $("open-shortcuts-btn").addEventListener("click", () => {
    const modal = $("shortcuts-modal");
    if (!modal.open) modal.showModal();
  });
  $("quick-theme-btn").addEventListener("click", toggleQuickTheme);

  // Modals close buttons & backdrop click
  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => btn.closest("dialog")?.close());
  });
  document.querySelectorAll("dialog.modal").forEach((dialog) => {
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) dialog.close();
    });
  });

  // Prompt Editor
  $("prompt-title-input").addEventListener("input", (e) => {
    state.promptLab.title = e.target.value;
    persist();
  });

  const handlePromptChange = () => {
    state.promptLab.systemPrompt = $("system-prompt-input").value;
    state.promptLab.userPrompt = $("user-prompt-input").value;
    persist();
    renderVariablesGrid();
    updatePromptStats();
  };
  $("system-prompt-input").addEventListener("input", handlePromptChange);
  $("user-prompt-input").addEventListener("input", handlePromptChange);

  $("variables-grid").addEventListener("input", (e) => {
    const varName = e.target?.dataset?.varName;
    if (!varName) return;
    state.promptLab.variables[varName] = e.target.value;
    persist();
    updatePromptStats();
  });

  $("demo-mode-toggle").addEventListener("change", (e) => {
    state.settings.demoMode = e.target.checked;
    persist();
  });

  $("copy-rendered-btn").addEventListener("click", () => {
    const rendered = getRenderedPrompts();
    const out = rendered.system ? `[System]\n${rendered.system}\n\n[User]\n${rendered.user}` : rendered.user;
    copyText(out, "已复制渲染后的 Prompt");
  });

  $("copy-prompt-curl-btn").addEventListener("click", () => {
    const rendered = getRenderedPrompts();
    const model = getSelectedModels()[0] || state.models[0];
    const curl = buildChatCompletionCurl({
      model,
      systemPrompt: rendered.system,
      userPrompt: rendered.user,
      includeKey: false
    });
    copyText(curl, `已复制 ${model.name} 的 cURL 命令`);
  });

  const saveCurrentSnapshot = (note = "") => {
    const snap = createSnapshot(state.promptLab, note);
    state.promptLab.snapshots.push(snap);
    persist();
    renderSnapshots();
    showToast(`已保存版本快照 ${snap.label}`);
  };

  $("save-snapshot-btn").addEventListener("click", () => saveCurrentSnapshot());
  $("snapshot-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("snapshot-note-input");
    saveCurrentSnapshot(input.value);
    input.value = "";
  });

  $("snapshot-list").addEventListener("click", (e) => {
    const diffId = e.target.dataset?.snapDiff;
    const restoreId = e.target.dataset?.snapRestore;
    const deleteId = e.target.dataset?.snapDelete;

    if (diffId) {
      showSnapshotDiff(diffId);
    } else if (restoreId) {
      const snap = state.promptLab.snapshots.find((s) => s.id === restoreId);
      if (!snap) return;
      state.promptLab.title = snap.title;
      state.promptLab.systemPrompt = snap.systemPrompt;
      state.promptLab.userPrompt = snap.userPrompt;
      state.promptLab.variables = { ...(snap.variables || {}) };
      persist();
      hydratePromptLab();
      showToast(`已恢复到 ${snap.label}`);
    } else if (deleteId) {
      state.promptLab.snapshots = state.promptLab.snapshots.filter((s) => s.id !== deleteId);
      persist();
      renderSnapshots();
      $("diff-box").hidden = true;
    }
  });

  $("close-diff-btn").addEventListener("click", () => {
    $("diff-box").hidden = true;
  });

  // Model selector chips
  $("model-selector-chips").addEventListener("click", (e) => {
    const modelId = e.target.dataset?.selectModel;
    if (!modelId) return;
    const list = [...state.promptLab.selectedModelIds];
    const idx = list.indexOf(modelId);
    if (idx >= 0) {
      if (list.length <= 1) {
        showToast("至少保留 1 个对比模型");
        return;
      }
      list.splice(idx, 1);
    } else {
      if (list.length >= 3) {
        showToast("最多同时并排对比 3 个模型");
        return;
      }
      list.push(modelId);
    }
    state.promptLab.selectedModelIds = list;
    persist();
    renderModelSelectorChips();
    renderCompareCards();
  });

  $("run-compare-btn").addEventListener("click", runParallelCompare);
  $("stop-compare-btn").addEventListener("click", () => activeAbortController?.abort());

  $("compare-grid").addEventListener("click", (e) => {
    const modelId = e.target.dataset?.copyOutput;
    if (!modelId) return;
    const res = compareResults.get(modelId);
    if (res?.text) copyText(res.text, "已复制模型输出");
  });

  // Snippet Vault
  $("snippet-search-input").addEventListener("input", renderSnippets);
  $("snippet-category-bar").addEventListener("click", (e) => {
    const cat = e.target.dataset?.snipCat;
    if (!cat) return;
    activeSnippetCategory = cat;
    renderSnippetCategories();
    renderSnippets();
  });

  $("toggle-snippet-form-btn").addEventListener("click", () => {
    const form = $("snippet-form");
    if (form.hidden) openSnippetForm(null);
    else form.hidden = true;
  });

  $("cancel-snippet-btn").addEventListener("click", () => {
    $("snippet-form").hidden = true;
  });

  $("snippet-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const editId = $("snippet-edit-id").value;
    const title = $("snippet-title-input").value.trim();
    const category = $("snippet-category-select").value;
    const tags = $("snippet-tags-input")
      .value.split(/[,，]/)
      .map((t) => t.trim())
      .filter(Boolean);
    const note = $("snippet-note-input").value.trim();
    const code = $("snippet-code-input").value;

    if (!title || !code.trim()) return;

    if (editId) {
      const idx = state.snippets.findIndex((s) => s.id === editId);
      if (idx >= 0) {
        state.snippets[idx] = { ...state.snippets[idx], title, category, tags, note, code, updatedAt: new Date().toISOString() };
      }
      showToast("已更新代码片段");
    } else {
      state.snippets.unshift({
        id: `snip_${Date.now().toString(36)}`,
        title,
        category,
        tags,
        note,
        code,
        updatedAt: new Date().toISOString()
      });
      showToast("已新增代码片段");
    }

    persist();
    $("snippet-form").hidden = true;
    renderSnippets();
  });

  $("snippet-list").addEventListener("click", (e) => {
    const copyId = e.target.dataset?.copySnippet;
    const editId = e.target.dataset?.editSnippet;
    const delId = e.target.dataset?.deleteSnippet;

    if (copyId) {
      const s = state.snippets.find((item) => item.id === copyId);
      if (s) copyText(s.code, `已复制：${s.title}`);
    } else if (editId) {
      const s = state.snippets.find((item) => item.id === editId);
      if (s) openSnippetForm(s);
    } else if (delId) {
      state.snippets = state.snippets.filter((item) => item.id !== delId);
      persist();
      renderSnippets();
      showToast("已删除片段");
    }
  });

  // HTTP / Webhook Tester
  $("http-method-select").addEventListener("change", updateHttpBodyVisibility);
  $("http-form").addEventListener("submit", handleHttpSend);

  $("http-export-curl-btn").addEventListener("click", () => {
    const parsed = parseHeadersJson($("http-headers-input").value);
    if (!parsed.ok) {
      showToast(parsed.error);
      return;
    }
    const curl = buildCurlCommand({
      method: $("http-method-select").value,
      url: $("http-url-input").value.trim(),
      headers: parsed.headers,
      body: $("http-body-input").value
    });
    copyText(curl, "已复制 cURL 命令");
  });

  $("copy-http-body-btn").addEventListener("click", () => {
    if (lastHttpResponseText) copyText(lastHttpResponseText, "已复制响应内容");
  });

  $("http-history-list").addEventListener("click", (e) => {
    const id = e.target.dataset?.loadHistory;
    if (!id) return;
    const item = state.httpClient.history.find((h) => h.id === id);
    if (!item) return;
    $("http-method-select").value = item.method;
    $("http-url-input").value = item.url;
    $("http-headers-input").value = item.headersText || "";
    $("http-body-input").value = item.bodyText || "";
    updateHttpBodyVisibility();
    showToast("已载入历史请求");
  });

  $("clear-http-history-btn").addEventListener("click", () => {
    state.httpClient.history = [];
    persist();
    renderHttpHistory();
  });

  // Models Management
  $("model-temp-input").addEventListener("input", (e) => {
    $("model-temp-output").textContent = Number(e.target.value).toFixed(1);
    updateSliderFill(e.target);
  });

  $("new-model-btn").addEventListener("click", () => {
    resetModelForm();
    $("model-name-input").focus();
  });
  $("reset-model-form-btn").addEventListener("click", resetModelForm);

  $("model-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const editId = $("model-edit-id").value;
    const entry = {
      id: editId || `model_${Date.now().toString(36)}`,
      name: $("model-name-input").value.trim(),
      modelId: $("model-id-input").value.trim(),
      baseUrl: $("model-baseurl-input").value.trim(),
      apiKey: $("model-apikey-input").value.trim(),
      temperature: Number($("model-temp-input").value)
    };
    if (!entry.name || !entry.modelId || !entry.baseUrl) return;

    if (editId) {
      const idx = state.models.findIndex((m) => m.id === editId);
      if (idx >= 0) state.models[idx] = entry;
      showToast(`已更新模型：${entry.name}`);
    } else {
      state.models.push(entry);
      showToast(`已添加模型：${entry.name}`);
    }
    persist();
    renderModelProfiles();
    renderModelSelectorChips();
    renderCompareCards();
    resetModelForm();
  });

  $("model-profile-list").addEventListener("click", (e) => {
    const editId = e.target.dataset?.editModel;
    const delId = e.target.dataset?.deleteModel;

    if (editId) {
      const m = state.models.find((item) => item.id === editId);
      if (!m) return;
      $("model-edit-id").value = m.id;
      $("model-form-title").textContent = `编辑模型：${m.name}`;
      $("model-name-input").value = m.name;
      $("model-id-input").value = m.modelId;
      $("model-baseurl-input").value = m.baseUrl;
      $("model-apikey-input").value = m.apiKey || "";
      $("model-temp-input").value = String(m.temperature ?? 0.7);
      $("model-temp-output").textContent = Number(m.temperature ?? 0.7).toFixed(1);
      updateSliderFill($("model-temp-input"));
      $("model-name-input").focus();
    } else if (delId) {
      if (state.models.length <= 1) return;
      state.models = state.models.filter((item) => item.id !== delId);
      state.promptLab.selectedModelIds = state.promptLab.selectedModelIds.filter((id) => id !== delId);
      if (state.promptLab.selectedModelIds.length === 0) {
        state.promptLab.selectedModelIds = [state.models[0].id];
      }
      persist();
      renderModelProfiles();
      renderModelSelectorChips();
      renderCompareCards();
      showToast("已删除模型配置");
    }
  });

  // Appearance Preferences
  $("theme-chip-group").addEventListener("click", (e) => {
    const choice = e.target.dataset?.themeChoice;
    if (!choice) return;
    state.settings.theme = choice;
    persist();
    applyAppearance();
  });

  $("palette-chip-group").addEventListener("click", (e) => {
    const choice = e.target.dataset?.paletteChoice;
    if (!choice) return;
    state.settings.palette = choice;
    persist();
    applyAppearance();
  });

  // Backups
  const confirmBackupImport = (imported) => {
    const modelCount = imported.models?.length ?? 0;
    const snippetCount = imported.snippets?.length ?? 0;
    const snapshotCount = imported.promptLab?.snapshots?.length ?? 0;
    return window.confirm(
      `确认导入此备份并覆盖当前工作区？\n\n` +
        `• 模型配置：${modelCount} 个\n` +
        `• 代码片段：${snippetCount} 条\n` +
        `• Prompt 快照：${snapshotCount} 个`
    );
  };

  $("export-plain-btn").addEventListener("click", () => {
    const stamp = new Date().toISOString().slice(0, 10);
    downloadFile(`prompt-forge-backup-${stamp}.json`, exportPlainBackup(state));
    showToast("已导出明文 JSON 备份（已自动剥离 API Key 与敏感请求头）");
  });

  $("import-plain-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      if (file.size > MAX_BACKUP_FILE_BYTES) {
        showToast("备份文件超过 5MB 上限，已拒绝导入");
        return;
      }
      const text = await file.text();
      const imported = importPlainBackup(text);
      if (!confirmBackupImport(imported)) {
        showToast("已取消导入");
        return;
      }
      state = imported;
      compareResults.clear();
      persist({ force: true });
      hydrateAll();
      showToast("已导入明文备份");
    } catch (err) {
      showToast(err.message || "导入失败");
    } finally {
      e.target.value = "";
    }
  });

  $("export-encrypted-btn").addEventListener("click", async () => {
    const passInput = $("backup-passphrase-input");
    const pass = passInput.value;
    try {
      const encrypted = await encryptBackup(state, pass);
      const stamp = new Date().toISOString().slice(0, 10);
      downloadFile(`prompt-forge-encrypted-${stamp}.pf.json`, encrypted);
      showToast("已导出 AES-256-GCM 加密备份");
    } catch (err) {
      showToast(err.message || "加密失败");
    } finally {
      passInput.value = "";
    }
  });

  $("import-encrypted-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const passInput = $("backup-passphrase-input");
    const pass = passInput.value;
    try {
      if (file.size > MAX_BACKUP_FILE_BYTES) {
        showToast("备份文件超过 5MB 上限，已拒绝导入");
        return;
      }
      const text = await file.text();
      const imported = await decryptBackup(text, pass);
      if (!confirmBackupImport(imported)) {
        showToast("已取消导入");
        return;
      }
      state = imported;
      compareResults.clear();
      persist({ force: true });
      hydrateAll();
      showToast("解密并恢复备份成功");
    } catch (err) {
      showToast(err.message || "解密失败");
    } finally {
      passInput.value = "";
      e.target.value = "";
    }
  });

  $("reset-all-btn").addEventListener("click", () => {
    state = createDefaultState();
    compareResults.clear();
    persist({ force: true });
    hydrateAll();
    showToast("已恢复初始默认数据");
  });

  // Cross-tab storage sync notification
  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    let remoteRev = null;
    try {
      const parsed = event.newValue ? JSON.parse(event.newValue) : null;
      if (Number.isInteger(parsed?._rev)) remoteRev = parsed._rev;
    } catch {
      // Ignore malformed external storage value
    }
    if (remoteRev === null || remoteRev > (state._rev || 0)) {
      showToast("检测到其他标签页已修改 PromptForge 数据，建议刷新页面同步");
    }
  });

  // Command Palette Interactions
  $("palette-search-input").addEventListener("input", (e) => {
    paletteSelectedIndex = 0;
    paletteItems = buildPaletteItems(e.target.value);
    renderPaletteList();
  });

  $("palette-search-input").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (paletteItems.length > 0) {
        paletteSelectedIndex = (paletteSelectedIndex + 1) % paletteItems.length;
        renderPaletteList();
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (paletteItems.length > 0) {
        paletteSelectedIndex = (paletteSelectedIndex - 1 + paletteItems.length) % paletteItems.length;
        renderPaletteList();
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      const chosen = paletteItems[paletteSelectedIndex];
      if (chosen) {
        $("palette-modal").close();
        chosen.run();
      }
    }
  });

  $("palette-list").addEventListener("click", (e) => {
    const btn = e.target.closest("[data-palette-idx]");
    if (!btn) return;
    const chosen = paletteItems[Number(btn.dataset.paletteIdx)];
    if (chosen) {
      $("palette-modal").close();
      chosen.run();
    }
  });

  // Global Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openPaletteModal();
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && activeView === "lab") {
      e.preventDefault();
      runParallelCompare();
      return;
    }

    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || document.activeElement?.isContentEditable;
    if (isTyping) return;

    if (e.key === "?") {
      e.preventDefault();
      const modal = $("shortcuts-modal");
      if (modal.open) modal.close();
      else modal.showModal();
    } else if (e.key === "1") {
      switchView("lab");
    } else if (e.key === "2") {
      switchView("tools");
    } else if (e.key === "3") {
      switchView("models");
    }
  });
}

/* ==================== Service Worker ==================== */
function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  window.addEventListener("load", async () => {
    try {
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloading = false;
      let pendingSwReload = false;
      const reg = await navigator.serviceWorker.register("./sw.js");
      const showUpdate = (worker) => {
        const notice = $("update-notice");
        notice.hidden = false;
        $("reload-sw-btn").onclick = () => {
          if (activeAbortController) {
            showToast("当前正在流式生成中，请先停止或等待完成后再刷新更新");
            return;
          }
          if (pendingSwReload) {
            reloading = true;
            window.location.reload();
            return;
          }
          worker.postMessage({ type: "SKIP_WAITING" });
        };
      };

      if (reg.waiting) showUpdate(reg.waiting);
      reg.addEventListener("updatefound", () => {
        const next = reg.installing;
        if (!next) return;
        next.addEventListener("statechange", () => {
          if (next.state === "installed" && navigator.serviceWorker.controller) {
            showUpdate(next);
          }
        });
      });

      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController || reloading) return;
        if (activeAbortController) {
          pendingSwReload = true;
          $("update-notice").hidden = false;
          showToast("新版本已就绪，请等待当前流式生成结束后点击「立即刷新」");
          return;
        }
        reloading = true;
        window.location.reload();
      });
    } catch {
      // Ignore SW errors in file:// or restricted previews
    }
  });
}

function hydrateAll() {
  applyAppearance();
  hydratePromptLab();
  renderSnippetCategories();
  renderSnippets();
  hydrateHttpClient();
  renderModelProfiles();
  resetModelForm();
}

bindEvents();
hydrateAll();
registerServiceWorker();
