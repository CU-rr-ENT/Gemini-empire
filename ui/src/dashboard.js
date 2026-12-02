import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
} from '@modelcontextprotocol/ext-apps';

/* global __GEMINI_EMPIRE_AVATARS__ */
const AVATARS = typeof __GEMINI_EMPIRE_AVATARS__ !== 'undefined' ? __GEMINI_EMPIRE_AVATARS__ : {};

const app = new App({ name: 'Gemini Empire Dashboard', version: '1.0.0' }, {});

let state = null;
let currentFilter = 'all';
let expandedTaskIds = new Set();
let openDrawers = { byok: false, settings: false };
let pollTimer = null;
let currentPollIntervalMs = 0;
let toastTimer = null;
let isBusy = false;
let isPollingInFlight = false;
let autoRefreshEnabled = true;
let lastRenderedRevision = '';
let pendingStateDuringInput = null;
let isFormDirty = false;

let activeExpressionBoost = {
  monarch: false,
  gemini: false,
  fish: false,
};
// 独立三角色互动台词气泡（各自显示在对应角色栏位，绝不串台）
let pokeQuotes = {
  monarch: '',
  gemini: '',
  fish: '',
};
let boostTimers = {};

function triggerBoost(role, quote, durationMs = 3000) {
  activeExpressionBoost[role] = true;
  if (quote) pokeQuotes[role] = quote;
  render();
  clearTimeout(boostTimers[role]);
  boostTimers[role] = setTimeout(() => {
    activeExpressionBoost[role] = false;
    if (quote && pokeQuotes[role] === quote) {
      pokeQuotes[role] = '';
    }
    render();
  }, durationMs);
}

const POKE_LINES = {
  monarch: [
    '喵哼~ 别戳本王的皇冠啦！最终代码审阅和修改都在朕掌控之中！',
    '星杖已就绪✨ 随时可以分派小基米奶和大肥鱼去侦察代码喵~',
    '只要奏折写得好，本王批改代码绝不手软！',
  ],
  gemini: [
    '小基米奶报到！发光放大镜已擦亮，简单检索交给我最快啦~',
    '本家 Gemini 4 Hydrogen 原生引擎待命中，随时替君主分担轻量任务喵！',
  ],
  fish: [
    '咕噜噜…大肥鱼记事本翻好啦，严格只读不乱改，只呈报清晰建议~',
    'DeepSeek 通道支持您自填 API Key（BYOK），需要省额度或批量调研时尽管吩咐我~',
  ],
};

let pokeCursor = { monarch: 0, gemini: 0, fish: 0 };

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTokens(n) {
  const v = Number(n || 0);
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

function formatTime(iso) {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString('zh-CN', {
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

function showToast(msg) {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.style.display = 'none';
  }, 2600);
}

function renderAvatarImg(key, alt) {
  const src = AVATARS[key];
  if (!src) {
    const emojiMap = {
      monarch_idle: '👑',
      monarch_command: '✨',
      gemini_idle: '🐱',
      gemini_work: '🔍',
      ds_idle: '🐋',
      ds_work: '📝',
    };
    return `<span style="font-size:28px;line-height:1;">${emojiMap[key] || '🐾'}</span>`;
  }
  return `<img class="chibi-img" src="${src}" alt="${escapeHtml(alt)}" />`;
}

function getMonarchQuote(s, cfg, creds) {
  if (pokeQuotes.monarch) return pokeQuotes.monarch;
  if (s.running > 0) {
    return `正在御前督战！当前有 ${s.running} 个子智能体正在执行侦察与分析任务喵~`;
  }
  if (cfg.deepseekEngine === 'deepseek-api' && !creds?.configured) {
    return '欢迎来到猫猫帝国！点击右上角「🔑 配置 API」填入您自己的 DeepSeek API Key 即可解锁大肥鱼分流~';
  }
  if (cfg.routingMode === 'eco_deepseek') {
    return '已开启【省额大肥鱼模式】，只读调研优先派 DS娘大肥鱼干活，本王保留高配额度亲自改代码！';
  }
  if (cfg.routingMode === 'gemini_first') {
    return '当前以本家【小基米奶】为主力，仅在需要兜底或显式点名时召唤 DS娘大肥鱼。';
  }
  return '本王坐镇中枢：简单活派小基米奶，大批量或省额时喊大肥鱼呈报修改奏折，最终拍板归本王喵~';
}

function renderStatusBadge(status) {
  switch (status) {
    case 'running':
      return '<span class="badge badge-fish">⏳ 执行中</span>';
    case 'completed':
      return '<span class="badge badge-ok">✓ 已完成</span>';
    case 'cancelled':
      return '<span class="badge badge-warn">⊘ 已取消</span>';
    case 'failed':
      return '<span class="badge badge-danger">✕ 失败</span>';
    default:
      return `<span class="badge badge-muted">${escapeHtml(status)}</span>`;
  }
}

function renderPermissionBadge(perm) {
  if (perm === 'controlled_edit') return '<span class="badge badge-warn">✏️ 受控编辑</span>';
  if (perm === 'full') return '<span class="badge badge-crown">👑 君主同级</span>';
  return '<span class="badge badge-muted">🔒 只读建议</span>';
}

function renderTaskMiniAvatar(workerType, status) {
  const active = status === 'running';
  if (workerType === 'fat_fish') return renderAvatarImg(active ? 'ds_work' : 'ds_idle', '大肥鱼');
  if (workerType === 'monarch_peer') return renderAvatarImg(active ? 'monarch_command' : 'monarch_idle', '基米奶君主');
  return renderAvatarImg(active ? 'gemini_work' : 'gemini_idle', '小基米奶');
}

function formatCredentialSource(src) {
  const map = {
    plugin_secrets: '面板自行填写保存 (secrets.json)',
    env: '用户环境变量 (DEEPSEEK_API_KEY)',
    unconfigured: '未配置（请自行填写您的 API Key）',
  };
  return map[src] || src || '未配置';
}

function render() {
  const root = document.getElementById('app');
  if (!state) {
    root.innerHTML = `<div class="app-shell"><div class="card empty-state">👑 正在连接猫猫帝国调度中枢...</div></div>`;
    return;
  }

  const cfg = state.config || {};
  const creds = state.apiCredentials || {};
  const geminiTiers = Array.isArray(state.geminiTiers) && state.geminiTiers.length > 0
    ? state.geminiTiers
    : [
        { id: 'hydrogen', label: 'Gemini 4 Hydrogen (High)', desc: '最新 Hydrogen 常规高配主力（推荐默认）' },
        { id: 'flash_lite', label: 'Gemini 3.5 Flash-Lite', desc: '上一代极速超省轻量查找' },
        { id: 'pro', label: 'Gemini 4 Hydrogen (XHigh)', desc: 'Hydrogen 满血超高思考深度档（复杂只读推理）' },
        { id: 'monarch_inherit', label: '同主模型等阶（如 Gemini 4 Neon）', desc: '与当前主模型同级，质量最高' },
      ];
  const currentGeminiTier =
    geminiTiers.find((x) => x.id === cfg.geminiSubagentTier) || geminiTiers[0];
  const stats = state.stats || {
    total: 0,
    running: 0,
    successRate: 100,
    avgDurationMs: 0,
    byWorker: { little_gemini: 0, fat_fish: 0, monarch_peer: 0 },
    deepseekTokens: { input: 0, output: 0, thinking: 0 },
  };
  const health = state.health;
  const tasks = Array.isArray(state.tasks) ? state.tasks : [];

  const geminiCount = stats.byWorker.little_gemini || 0;
  const fishCount = stats.byWorker.fat_fish || 0;
  const monarchCount = stats.byWorker.monarch_peer || 0;
  const sumWorkers = Math.max(1, geminiCount + fishCount + monarchCount);
  const geminiPct = Math.round((geminiCount / sumWorkers) * 100);
  const fishPct = Math.round((fishCount / sumWorkers) * 100);
  const monarchPct = Math.max(0, 100 - geminiPct - fishPct);

  const runningFish = tasks.some((t) => t.status === 'running' && t.workerType === 'fat_fish');
  const runningGemini = tasks.some((t) => t.status === 'running' && t.workerType === 'little_gemini');
  const monarchActive = stats.running > 0 || activeExpressionBoost.monarch;
  const geminiActive = runningGemini || activeExpressionBoost.gemini;
  const fishActive = runningFish || activeExpressionBoost.fish;

  const filteredTasks = tasks.filter((t) => {
    if (currentFilter === 'all') return true;
    if (currentFilter === 'running') return t.status === 'running';
    return t.workerType === currentFilter;
  });

  const dsTotalTokens = (stats.deepseekTokens?.input || 0) + (stats.deepseekTokens?.output || 0);
  const needKeyBanner = cfg.deepseekEngine === 'deepseek-api' && !creds.configured;

  root.innerHTML = `
  <div class="app-shell">
    <!-- Topbar -->
    <div class="topbar">
      <div class="brand">
        <div>
          <h1 class="brand-title">👑 猫猫帝国 · Gemini 多智能体控制台</h1>
          <div class="brand-sub">基米奶君主统筹 · 本家优先 · DS娘大肥鱼只读分流（BYOK 自配 API）</div>
        </div>
      </div>
      <div class="topbar-actions">
        <button class="btn" id="btn-open-byok" title="打开并填写您自己的 DeepSeek API Key">🔑 配置 API</button>
        <button class="btn" id="btn-live" title="点击切换后台自动实时刷新">
          <span class="status-dot ${autoRefreshEnabled ? 'online' : ''}"></span>
          <span>${autoRefreshEnabled ? (stats.running > 0 ? '实时 1.5s' : '实时同步') : '已暂停'}</span>
        </button>
        <button class="btn" id="btn-health" ${isBusy ? 'disabled' : ''}>🩺 测活</button>
        <button class="btn" id="btn-refresh" ${isBusy ? 'disabled' : ''}>🔄 刷新</button>
      </div>
    </div>

    ${
      needKeyBanner
        ? `<div class="card" style="border-color:rgba(245,158,11,0.55);background:rgba(245,158,11,0.08);">
            <div style="font-weight:700;color:var(--accent-crown);font-size:12.5px;">🔑 首次使用提示：请填写您自己的 DeepSeek API Key（BYOK）</div>
            <div style="font-size:11.5px;color:var(--text-secondary);margin-top:3px;">本插件不包含任何内置/公共 API 额度。请在下方「🔑 我的 API 凭证 (BYOK)」填入您自己的 Key（仅保存在您本机，不上传、不向主模型暴露），或切换至已配置的 <code>claude-cli</code> / <code>dsh</code>。</div>
          </div>`
        : ''
    }

    <!-- Empire Stage -->
    <div class="card stage">
      <div class="monarch-row">
        <div class="avatar-wrap monarch ${monarchActive ? 'working' : ''}" data-poke="monarch" title="点击与基米奶君主互动">
          ${renderAvatarImg(monarchActive ? 'monarch_command' : 'monarch_idle', '基米奶君主')}
          <span class="avatar-state-pill">${monarchActive ? '督战' : '坐镇'}</span>
        </div>
        <div class="monarch-info">
          <div class="monarch-name">
            <span>${escapeHtml(cfg.monarchLabel || '基米奶君主 (Gemini)')}</span>
            <span class="badge badge-crown">主智能体 / 最终审阅与修改</span>
            ${monarchCount > 0 ? `<span class="badge badge-muted">同级复核 ${monarchCount} 次</span>` : ''}
          </div>
          <div class="monarch-quote">${escapeHtml(getMonarchQuote(stats, cfg, creds))}</div>
        </div>
      </div>

      <div class="minions-grid">
        <div class="minion-card">
          <div class="avatar-wrap gemini ${geminiActive ? 'working' : ''}" data-poke="gemini" title="点击查看小基米奶工作差分">
            ${renderAvatarImg(geminiActive ? 'gemini_work' : 'gemini_idle', '小基米奶')}
            <span class="avatar-state-pill">${geminiActive ? '速读中' : '待命'}</span>
          </div>
          <div class="minion-meta">
            <div class="minion-title">
              <span>🐾 小基米奶</span>
              <span class="badge badge-gemini">${geminiCount} 次</span>
            </div>
            <div class="minion-desc">本家 ${escapeHtml(currentGeminiTier.label)} · 原生首选</div>
            <div class="minion-stat">
              <span class="status-dot online"></span>
              <span>原生引擎随时待命</span>
            </div>
            ${pokeQuotes.gemini ? `<div class="minion-bubble gemini">${escapeHtml(pokeQuotes.gemini)}</div>` : ''}
          </div>
        </div>

        <div class="minion-card">
          <div class="avatar-wrap fish ${fishActive ? 'working' : ''}" data-poke="fish" title="点击查看 DS娘大肥鱼工作差分">
            ${renderAvatarImg(fishActive ? 'ds_work' : 'ds_idle', 'DS娘大肥鱼')}
            <span class="avatar-state-pill">${fishActive ? '写奏折' : '待命'}</span>
          </div>
          <div class="minion-meta">
            <div class="minion-title">
              <span>🐋 DS娘 · 大肥鱼</span>
              <span class="badge badge-fish">${fishCount} 次</span>
            </div>
            <div class="minion-desc">DeepSeek (${escapeHtml(cfg.deepseekEngine || 'deepseek-api')}) · ${cfg.allowControlledEdit ? '受控编辑已解锁' : '严格只读建议'}</div>
            <div class="minion-stat">
              <span class="status-dot ${health ? (health.ok ? 'online' : 'offline') : ''}"></span>
              <span>${health ? (health.ok ? `在线 · ${escapeHtml(health.version || 'OK')}` : '未就绪 / 待填 Key') : '点击“测活”检测'}</span>
            </div>
            ${pokeQuotes.fish ? `<div class="minion-bubble fish">${escapeHtml(pokeQuotes.fish)}</div>` : ''}
          </div>
        </div>
      </div>
    </div>

    <!-- Routing Mode -->
    <div class="card">
      <div class="section-head">
        <span class="section-title">🧭 帝国调度模式（即时生效）</span>
        <span class="badge badge-muted">并发上限: ${cfg.maxConcurrency || 3}</span>
      </div>
      <div class="mode-pills">
        <button class="mode-pill ${cfg.routingMode === 'auto' ? 'active' : ''}" data-mode="auto">
          <div class="mode-pill-name">⚡ 自动均衡 (Auto)</div>
          <div class="mode-pill-desc">默认优先小基米奶，>=4 项批量扇出或额度吃紧切大肥鱼</div>
        </button>
        <button class="mode-pill ${cfg.routingMode === 'gemini_first' ? 'active' : ''}" data-mode="gemini_first">
          <div class="mode-pill-name">🐱 本家优先 (Gemini)</div>
          <div class="mode-pill-desc">始终优先本家小基米奶，仅兜底时用大肥鱼</div>
        </button>
        <button class="mode-pill eco ${cfg.routingMode === 'eco_deepseek' ? 'active' : ''}" data-mode="eco_deepseek">
          <div class="mode-pill-name">🐋 省额大肥鱼 (Eco)</div>
          <div class="mode-pill-desc">只读调研优先交大肥鱼，本家只做决策与改写</div>
        </button>
      </div>
    </div>

    <!-- Metrics -->
    <div class="card">
      <div class="metrics-grid">
        <div class="metric-box">
          <div class="metric-label">总派发任务</div>
          <div class="metric-value">${stats.total}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">执行成功率</div>
          <div class="metric-value">${stats.successRate}%</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">平均耗时</div>
          <div class="metric-value">${formatDuration(stats.avgDurationMs)}</div>
        </div>
        <div class="metric-box">
          <div class="metric-label">大肥鱼累计 Token</div>
          <div class="metric-value">${formatTokens(dsTotalTokens)}</div>
        </div>
      </div>

      <div class="ratio-wrap">
        <div class="ratio-labels">
          <span>🐾 小基米奶 ${geminiCount} (${stats.total ? geminiPct : 0}%)</span>
          <span>🐋 大肥鱼 ${fishCount} (${stats.total ? fishPct : 0}%)</span>
          <span>👑 同级复核 ${monarchCount} (${stats.total ? monarchPct : 0}%)</span>
        </div>
        <div class="ratio-bar">
          <div class="ratio-seg-gemini" style="width:${stats.total ? geminiPct : 0}%"></div>
          <div class="ratio-seg-fish" style="width:${stats.total ? fishPct : 0}%"></div>
          <div class="ratio-seg-monarch" style="width:${stats.total ? monarchPct : 0}%"></div>
        </div>
      </div>
    </div>

    <!-- BYOK API Credentials -->
    <div class="card">
      <details class="settings-box" id="drawer-byok" ${(openDrawers.byok || needKeyBanner) ? 'open' : ''}>
        <summary>
          <span>🔑 我的 DeepSeek API 凭证 (BYOK · 仅存本机)</span>
          <span class="badge ${creds.configured ? 'badge-ok' : 'badge-warn'}">${creds.configured ? `已配置 ${escapeHtml(creds.maskedKey || '')}` : '未配置'}</span>
        </summary>
        <div class="settings-grid">
          <div class="toggle-row" style="padding:7px 10px;">
            <div>
              <div class="toggle-text">当前生效凭证来源：<strong>${escapeHtml(formatCredentialSource(creds.source))}</strong></div>
              <div class="toggle-hint">所有 API 消耗均计入您本人账号。凭证以 0600 权限保存在本机插件数据目录，大模型不可读取。</div>
            </div>
          </div>
          <div class="field" style="grid-column:1 / -1;">
            <label>DeepSeek API Key（留空保存则保留当前已存 Key）</label>
            <input type="password" id="sec-apikey" placeholder="${creds.savedInPanel ? `已保存 (${escapeHtml(creds.maskedKey)})，输入新 Key 可覆盖` : '请输入您自己的 sk-... API Key'}" autocomplete="off" />
          </div>
          <div class="field">
            <label>API Base URL（兼容 OpenAI 与 /anthropic）</label>
            <input type="text" id="sec-baseurl" placeholder="https://api.deepseek.com" value="${escapeHtml(creds.savedBaseUrl || creds.effectiveBaseUrl || 'https://api.deepseek.com')}" />
          </div>
          <div class="field">
            <label>默认模型名</label>
            <input type="text" id="sec-model" placeholder="deepseek-chat / deepseek-reasoner" value="${escapeHtml(creds.savedModel || creds.effectiveModel || 'deepseek-chat')}" />
          </div>
          <div style="grid-column:1 / -1; display:flex; justify-content:flex-end; gap:8px;">
            ${creds.savedInPanel ? `<button class="btn btn-danger" id="btn-clear-sec">🗑️ 清除本机 Key</button>` : ''}
            <button class="btn" id="btn-save-sec">🔐 保存我的 API 凭证并测活</button>
          </div>
        </div>
      </details>
    </div>

    <!-- Task Stream -->
    <div class="card">
      <div class="section-head">
        <span class="section-title">📜 奏折与任务分发流</span>
        <div style="display:flex;gap:6px;align-items:center;">
          <div class="filter-tabs">
            <button class="filter-tab ${currentFilter === 'all' ? 'active' : ''}" data-filter="all">全部 (${tasks.length})</button>
            <button class="filter-tab ${currentFilter === 'running' ? 'active' : ''}" data-filter="running">执行中 (${stats.running})</button>
            <button class="filter-tab ${currentFilter === 'little_gemini' ? 'active' : ''}" data-filter="little_gemini">小基米奶</button>
            <button class="filter-tab ${currentFilter === 'fat_fish' ? 'active' : ''}" data-filter="fat_fish">大肥鱼</button>
          </div>
          ${tasks.length > 0 ? `<button class="btn" id="btn-clear" title="清空已结束的历史记录">🧹</button>` : ''}
        </div>
      </div>

      <div class="task-list">
        ${
          filteredTasks.length === 0
            ? `<div class="empty-state">暂无匹配的分发记录。让基米奶君主派发一个小任务试试吧喵~</div>`
            : filteredTasks
                .map((t) => {
                  const isOpen = expandedTaskIds.has(t.id);
                  const canCancel = t.status === 'running' && (state.activeTaskIds || []).includes(t.id);
                  const u = t.usage;
                  const tokenBadge = u
                    ? `<span>Tokens: ${formatTokens(u.inputTokens)} in / ${formatTokens(u.outputTokens)} out${u.thinkingTokens ? ` (思考 ${formatTokens(u.thinkingTokens)})` : ''}</span>`
                    : '';
                  return `
                  <div class="task-item">
                    <div class="task-header" data-toggle-task="${escapeHtml(t.id)}">
                      <div class="task-left">
                        <div class="task-mini-icon">${renderTaskMiniAvatar(t.workerType, t.status)}</div>
                        <div style="min-width:0;flex:1;">
                          <div class="task-title">${escapeHtml(t.title)}</div>
                          <div class="task-meta">
                            <span>${escapeHtml(t.model)}</span>
                            <span>·</span>
                            <span>${formatTime(t.createdAt)}</span>
                            ${t.durationMs ? `<span>· ${formatDuration(t.durationMs)}</span>` : ''}
                            ${t.batchId ? `<span class="badge badge-muted">批次 ${escapeHtml(t.batchId)}</span>` : ''}
                          </div>
                        </div>
                      </div>
                      <div class="task-right">
                        ${renderPermissionBadge(t.permissionMode)}
                        ${renderStatusBadge(t.status)}
                        ${canCancel ? `<button class="btn btn-danger" data-cancel-task="${escapeHtml(t.id)}">中止</button>` : ''}
                      </div>
                    </div>
                    ${
                      isOpen
                        ? `<div class="task-detail">
                            ${tokenBadge ? `<div class="task-meta">${tokenBadge}</div>` : ''}
                            ${t.prompt ? `<div><div class="detail-label">下达指令</div><pre class="detail-pre">${escapeHtml(t.prompt)}</pre></div>` : ''}
                            ${
                              t.resultPreview || t.summary
                                ? `<div><div class="detail-label">简明结果 / 修改建议</div><pre class="detail-pre">${escapeHtml(t.resultPreview || t.summary)}</pre></div>`
                                : t.status === 'completed'
                                  ? `<div><div class="detail-label">简明结果 / 修改建议</div><pre class="detail-pre">（该任务已完成，未附带文本摘要）</pre></div>`
                                  : ''
                            }
                            ${t.diffSummary ? `<div><div class="detail-label">受控编辑变更摘要</div><pre class="detail-pre">${escapeHtml(t.diffSummary)}</pre></div>` : ''}
                            ${t.error ? `<div><div class="detail-label" style="color:var(--accent-danger);">错误信息</div><pre class="detail-pre">${escapeHtml(t.error)}</pre></div>` : ''}
                          </div>`
                        : ''
                    }
                  </div>`;
                })
                .join('')
        }
      </div>
    </div>

    <!-- Settings -->
    <div class="card">
      <details class="settings-box" id="drawer-settings" ${openDrawers.settings ? 'open' : ''}>
        <summary>
          <span>⚙️ 帝国律法与高级配置（本家模型 · 大肥鱼引擎 · 权限锁 · 并发）</span>
          <span style="font-size:11px;color:var(--text-tertiary);">点击展开</span>
        </summary>
        <div class="settings-grid">
          <div class="field" style="grid-column:1 / -1;">
            <label>🐾 本家小基米奶默认模型（Gemini 子智能体档位）</label>
            <select id="cfg-gemini-tier">
              ${geminiTiers
                .map(
                  (t) =>
                    `<option value="${escapeHtml(t.id)}" ${cfg.geminiSubagentTier === t.id ? 'selected' : ''}>${escapeHtml(t.label)} — ${escapeHtml(t.desc)}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="field">
            <label>🐋 大肥鱼接入引擎通道</label>
            <select id="cfg-engine">
              <option value="deepseek-api" ${cfg.deepseekEngine === 'deepseek-api' ? 'selected' : ''}>deepseek-api（直连极速 · 推荐 BYOK）</option>
              <option value="claude-cli" ${cfg.deepseekEngine === 'claude-cli' ? 'selected' : ''}>claude-cli（多轮只读代理）</option>
              <option value="dsh" ${cfg.deepseekEngine === 'dsh' ? 'selected' : ''}>dsh（DeepSeek Harness CLI）</option>
            </select>
          </div>
          <div class="field">
            <label>模型覆盖（留空使用通道默认）</label>
            <input type="text" id="cfg-model" placeholder="如 deepseek-chat / deepseek-flash" value="${escapeHtml(cfg.deepseekModelOverride || '')}" />
          </div>
          <div class="field">
            <label>并行扇出并发上限 (1~8)</label>
            <input type="number" id="cfg-concurrency" min="1" max="8" value="${cfg.maxConcurrency || 3}" />
          </div>
          <div class="field">
            <label>单任务超时时间 (秒)</label>
            <input type="number" id="cfg-timeout" min="15" max="600" value="${Math.round((cfg.taskTimeoutMs || 120000) / 1000)}" />
          </div>
          <div class="field">
            <label>代理最大轮次 (maxTurns)</label>
            <input type="number" id="cfg-maxturns" min="1" max="20" value="${cfg.maxTurns || 6}" />
          </div>

          <div class="toggle-row">
            <div>
              <div class="toggle-text">允许大肥鱼受控编辑模式（默认关闭）</div>
              <div class="toggle-hint">关闭时物理锁定只读，修改与审阅严格交由基米奶君主或同级高配模型</div>
            </div>
            <input type="checkbox" id="cfg-allow-edit" ${cfg.allowControlledEdit ? 'checked' : ''} />
          </div>

          <div class="toggle-row">
            <div>
              <div class="toggle-text">自动额度阈值联动（预留位）</div>
              <div class="toggle-hint">当本家剩余额度低于 ${cfg.quotaPolicy?.switchToDeepSeekBelowPct ?? 30}% 自动切大肥鱼（后续细化对接）</div>
            </div>
            <input type="checkbox" id="cfg-quota-enabled" ${cfg.quotaPolicy?.enabled ? 'checked' : ''} />
          </div>

          <div style="grid-column: 1 / -1; display:flex; justify-content:flex-end;">
            <button class="btn" id="btn-save-cfg">💾 保存帝国律法</button>
          </div>
        </div>
      </details>
    </div>
  </div>`;

  lastRenderedRevision = state?.revision || '';
  bindEvents();
  schedulePolling();
}

function isUserEditingForm() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function bindEvents() {
  document.getElementById('btn-open-byok')?.addEventListener('click', () => {
    openDrawers.byok = true;
    const drawer = document.getElementById('drawer-byok');
    if (drawer) {
      drawer.open = true;
      drawer.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => document.getElementById('sec-apikey')?.focus(), 220);
    }
  });
  document.getElementById('btn-live')?.addEventListener('click', () => {
    autoRefreshEnabled = !autoRefreshEnabled;
    render();
    showToast(autoRefreshEnabled ? '已开启面板后台实时同步' : '已暂停自动同步，可手动点刷新');
  });
  document.getElementById('btn-refresh')?.addEventListener('click', () => refreshState(true));
  document.getElementById('btn-health')?.addEventListener('click', checkHealth);
  document.getElementById('btn-clear')?.addEventListener('click', clearHistory);
  document.getElementById('btn-save-cfg')?.addEventListener('click', saveConfig);
  document.getElementById('btn-save-sec')?.addEventListener('click', saveApiSecrets);
  document.getElementById('btn-clear-sec')?.addEventListener('click', clearApiSecrets);

  document.getElementById('drawer-byok')?.addEventListener('toggle', (e) => {
    openDrawers.byok = Boolean(e.target.open);
  });
  document.getElementById('drawer-settings')?.addEventListener('toggle', (e) => {
    openDrawers.settings = Boolean(e.target.open);
  });

  // 标记表单脏值保护：用户开始修改后防止后台轮询冲掉草稿，直到保存或手动刷新
  document.querySelectorAll('input, select, textarea').forEach((el) => {
    el.addEventListener('input', () => {
      isFormDirty = true;
    });
    el.addEventListener('change', () => {
      isFormDirty = true;
    });
    el.addEventListener('blur', () => {
      if (!isFormDirty && pendingStateDuringInput) {
        state = pendingStateDuringInput;
        pendingStateDuringInput = null;
        render();
      }
    });
  });

  document.querySelectorAll('[data-poke]').forEach((el) => {
    el.addEventListener('click', () => {
      const role = el.getAttribute('data-poke');
      const lines = POKE_LINES[role] || [];
      const quote = lines.length ? lines[pokeCursor[role]++ % lines.length] : '';
      triggerBoost(role, quote, 2800);
    });
  });

  document.querySelectorAll('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => switchMode(btn.getAttribute('data-mode')));
  });

  document.querySelectorAll('[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      currentFilter = btn.getAttribute('data-filter');
      render();
    });
  });

  document.querySelectorAll('[data-toggle-task]').forEach((el) => {
    el.addEventListener('click', (e) => {
      if (e.target.closest('[data-cancel-task]')) return;
      const id = el.getAttribute('data-toggle-task');
      if (expandedTaskIds.has(id)) expandedTaskIds.delete(id);
      else expandedTaskIds.add(id);
      render();
    });
  });

  document.querySelectorAll('[data-cancel-task]').forEach((btn) => {
    btn.addEventListener('click', async (e) => {
      e.stopPropagation();
      const id = btn.getAttribute('data-cancel-task');
      await cancelTask(id);
    });
  });
}

function schedulePolling() {
  if (!autoRefreshEnabled) {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
      currentPollIntervalMs = 0;
    }
    return;
  }
  const desiredMs = state?.stats?.running > 0 ? 1500 : 3000;
  // 仅当轮询间隔或开关状态真正变化时才重建定时器，避免点击展开/互动重绘不断重置计时器
  if (pollTimer && currentPollIntervalMs === desiredMs) return;
  if (pollTimer) clearInterval(pollTimer);
  currentPollIntervalMs = desiredMs;
  pollTimer = setInterval(() => {
    if (document.visibilityState === 'hidden') return;
    if (!isBusy && !isPollingInFlight) {
      refreshState(false, true);
    }
  }, desiredMs);
}

function syncBusyButtons() {
  const btnHealth = document.getElementById('btn-health');
  const btnRefresh = document.getElementById('btn-refresh');
  if (btnHealth) btnHealth.disabled = isBusy;
  if (btnRefresh) btnRefresh.disabled = isBusy;
}

function setBusy(flag) {
  isBusy = Boolean(flag);
  syncBusyButtons();
}

async function refreshState(withToast = false, silentDiff = false) {
  if (silentDiff && isPollingInFlight) return;
  try {
    if (silentDiff) isPollingInFlight = true;
    else setBusy(true);

    const res = await app.callServerTool({ name: 'app_get_dashboard_state', arguments: { limit: 60 } });
    const nextState = res?.structuredContent;
    if (!nextState) return;

    const changed = !silentDiff || nextState.revision !== lastRenderedRevision;
    if (changed) {
      if (silentDiff && (isUserEditingForm() || isFormDirty)) {
        pendingStateDuringInput = nextState;
      } else {
        if (!silentDiff) {
          isFormDirty = false;
          isBusy = false;
        }
        state = nextState;
        render();
      }
    }
    if (withToast) showToast('已刷新最新战报');
  } catch (err) {
    if (!silentDiff) showToast(`刷新失败: ${err?.message || err}`);
  } finally {
    if (silentDiff) isPollingInFlight = false;
    else setBusy(false);
  }
}

async function switchMode(mode) {
  if (!mode || state?.config?.routingMode === mode) return;
  try {
    setBusy(true);
    await app.callServerTool({ name: 'router_set_policy', arguments: { routingMode: mode } });
    await refreshState(false);
    const labelMap = {
      auto: '自动均衡 (Auto)',
      gemini_first: '本家优先 (Gemini)',
      eco_deepseek: '省额大肥鱼 (Eco)',
    };
    triggerBoost('monarch', `传旨！帝国调度模式已切换至【${labelMap[mode] || mode}】！`, 2600);
    showToast(`已切换至：${labelMap[mode] || mode}`);
  } catch (err) {
    showToast(`切换失败: ${err?.message || err}`);
  } finally {
    setBusy(false);
  }
}

async function checkHealth() {
  try {
    setBusy(true);
    triggerBoost('fish', '正在向 DS娘大肥鱼发送心跳探测信号...', 2500);
    showToast('正在检测大肥鱼通道...');
    const res = await app.callServerTool({ name: 'app_check_health', arguments: {} });
    isBusy = false;
    if (res?.structuredContent?.state) {
      state = res.structuredContent.state;
      render();
    } else if (res?.structuredContent?.health) {
      state = { ...(state || {}), health: res.structuredContent.health };
      render();
    }
    showToast(res?.structuredContent?.health?.ok ? 'DS娘大肥鱼在线！' : '大肥鱼通道未就绪，请检查凭证或 CLI');
  } catch (err) {
    showToast(`测活失败: ${err?.message || err}`);
  } finally {
    setBusy(false);
  }
}

async function saveApiSecrets() {
  const apiKey = document.getElementById('sec-apikey')?.value?.trim() || '';
  const baseUrl = document.getElementById('sec-baseurl')?.value?.trim() || '';
  const model = document.getElementById('sec-model')?.value?.trim() || '';
  try {
    setBusy(true);
    isFormDirty = false;
    const res = await app.callServerTool({
      name: 'app_save_api_secret',
      arguments: { apiKey, baseUrl, model },
    });
    isBusy = false;
    if (res?.structuredContent?.state) {
      state = res.structuredContent.state;
      render();
    }
    triggerBoost('fish', '收到您的专属 API 凭证！大肥鱼已就位~', 2600);
    showToast('本机 API 凭证已安全保存');
  } catch (err) {
    showToast(`保存凭证失败: ${err?.message || err}`);
  } finally {
    setBusy(false);
  }
}

async function clearApiSecrets() {
  try {
    setBusy(true);
    const res = await app.callServerTool({ name: 'app_clear_api_secret', arguments: {} });
    isBusy = false;
    if (res?.structuredContent?.state) {
      state = res.structuredContent.state;
      render();
    }
    showToast('已清除面板保存的本机 API 凭证');
  } catch (err) {
    showToast(`清除失败: ${err?.message || err}`);
  } finally {
    setBusy(false);
  }
}

async function cancelTask(taskId) {
  try {
    const res = await app.callServerTool({ name: 'app_cancel_task', arguments: { taskId } });
    if (res?.structuredContent?.state) {
      state = res.structuredContent.state;
      render();
    }
    showToast(res?.structuredContent?.message || '已发送中止信号');
  } catch (err) {
    showToast(`中止失败: ${err?.message || err}`);
  }
}

async function clearHistory() {
  try {
    const res = await app.callServerTool({ name: 'app_clear_history', arguments: {} });
    if (res?.structuredContent?.state) {
      state = res.structuredContent.state;
      expandedTaskIds.clear();
      render();
      showToast('已清理历史战绩');
    }
  } catch (err) {
    showToast(`清理失败: ${err?.message || err}`);
  }
}

async function saveConfig() {
  const geminiSubagentTier = document.getElementById('cfg-gemini-tier')?.value || 'hydrogen';
  const maxConcurrency = Number(document.getElementById('cfg-concurrency')?.value || 3);
  const timeoutSec = Number(document.getElementById('cfg-timeout')?.value || 120);
  const maxTurns = Number(document.getElementById('cfg-maxturns')?.value || 6);
  const deepseekEngine = document.getElementById('cfg-engine')?.value || 'deepseek-api';
  const deepseekModelOverride = document.getElementById('cfg-model')?.value?.trim() || '';
  const allowControlledEdit = Boolean(document.getElementById('cfg-allow-edit')?.checked);
  const quotaEnabled = Boolean(document.getElementById('cfg-quota-enabled')?.checked);

  try {
    isFormDirty = false;
    await app.callServerTool({
      name: 'router_set_policy',
      arguments: {
        geminiSubagentTier,
        maxConcurrency,
        taskTimeoutMs: timeoutSec * 1000,
        maxTurns,
        deepseekEngine,
        deepseekModelOverride,
        allowControlledEdit,
        quotaPolicy: { enabled: quotaEnabled },
      },
    });
    await checkHealth();
    await refreshState(false);
    triggerBoost('monarch', '帝国律法已颁布生效喵~', 2200);
    showToast('帝国律法已保存生效');
  } catch (err) {
    showToast(`保存失败: ${err?.message || err}`);
  }
}

function applyTheme(ctx) {
  if (!ctx) return;
  if (ctx.theme) applyDocumentTheme(ctx.theme);
  if (ctx.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
}

app.ontoolinput = () => {
  if (!state) render();
};

app.ontoolresult = (result) => {
  if (result?.structuredContent) {
    state = result.structuredContent;
    render();
  }
};

app.onhostcontextchanged = (ctx) => {
  applyTheme(ctx);
};

async function init() {
  render();
  try {
    await app.connect();
    applyTheme(app.getHostContext());
    if (!state) {
      await refreshState(false);
    }
  } catch (err) {
    const root = document.getElementById('app');
    if (root) {
      root.innerHTML = `<div class="app-shell"><div class="card empty-state">连接宿主失败: ${escapeHtml(err?.message || err)}</div></div>`;
    }
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && autoRefreshEnabled && !isBusy) {
    refreshState(false, true);
  }
});

window.addEventListener('focus', () => {
  if (autoRefreshEnabled && !isBusy) {
    refreshState(false, true);
  }
});

init();
