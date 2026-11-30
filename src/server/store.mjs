import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';

const DEFAULT_DATA_DIR =
  process.env.GEMINI_EMPIRE_PLUGIN_DATA ||
  path.join(os.homedir(), '.gemini', 'config', 'plugin-data', 'gemini-empire');

export const GEMINI_SUBAGENT_TIERS = {
  hydrogen: {
    id: 'hydrogen',
    label: 'Gemini 4 Hydrogen (High)',
    invokeModel: 'flash',
    desc: '最新 Hydrogen 常规高配主力（推荐默认）',
  },
  flash_lite: {
    id: 'flash_lite',
    label: 'Gemini 3.5 Flash-Lite',
    invokeModel: 'flash_lite',
    desc: '上一代极速超省轻量查找',
  },
  pro: {
    id: 'pro',
    label: 'Gemini 4 Hydrogen (XHigh)',
    invokeModel: 'pro',
    desc: 'Hydrogen 满血超高思考深度档（复杂只读推理）',
  },
  monarch_inherit: {
    id: 'monarch_inherit',
    label: '同主模型等阶（如 Gemini 4 Neon）',
    invokeModel: 'inherit',
    desc: '与当前主模型同级，质量最高',
  },
};

export const DEFAULT_CONFIG = {
  routingMode: 'auto', // 'auto' | 'gemini_first' | 'eco_deepseek'
  geminiSubagentTier: 'hydrogen', // 'hydrogen' | 'flash_lite' | 'pro' | 'monarch_inherit'
  defaultPermissionMode: 'read_only', // 'read_only' | 'controlled_edit'
  allowControlledEdit: false, // 安全锁：默认关闭，最终修改与审阅归主智能体/同级高配模型
  maxConcurrency: 3,
  taskTimeoutMs: 120000,
  maxTurns: 6,
  deepseekEngine: 'deepseek-api', // 'deepseek-api' (推荐零依赖 BYOK) | 'claude-cli' | 'dsh'
  deepseekModelOverride: '',
  monarchLabel: '基米奶君主 (Gemini)',
  quotaPolicy: {
    enabled: false,
    switchToDeepSeekBelowPct: 30,
    maxGeminiSubagentsPerSession: 0,
    note: '额度自动联动策略预留位，后续按需求配置具体阈值',
  },
  maxLedgerEntries: 200,
};

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function atomicWriteJson(filePath, data, mode) {
  ensureDir(path.dirname(filePath));
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), { encoding: 'utf8', mode });
  fs.renameSync(tmpPath, filePath);
  if (mode) {
    try {
      fs.chmodSync(filePath, mode);
    } catch {
      // Windows 忽略 POSIX chmod
    }
  }
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    try {
      if (fs.existsSync(filePath)) {
        const backupPath = `${filePath}.corrupt-${Date.now()}`;
        fs.renameSync(filePath, backupPath);
        console.error(`[gemini-empire] 检测到损坏的 JSON，已备份至 ${backupPath}: ${err?.message || err}`);
      }
    } catch {
      // ignore backup error
    }
    return fallback;
  }
}

function normalizeConfig(raw, base = DEFAULT_CONFIG) {
  const merged = {
    ...base,
    ...(raw && typeof raw === 'object' ? raw : {}),
    quotaPolicy: {
      ...base.quotaPolicy,
      ...(raw && typeof raw.quotaPolicy === 'object' && raw.quotaPolicy ? raw.quotaPolicy : {}),
    },
  };

  if (!['auto', 'gemini_first', 'eco_deepseek'].includes(merged.routingMode)) {
    merged.routingMode = base.routingMode || 'auto';
  }
  if (!Object.prototype.hasOwnProperty.call(GEMINI_SUBAGENT_TIERS, merged.geminiSubagentTier)) {
    merged.geminiSubagentTier = base.geminiSubagentTier || 'hydrogen';
  }
  if (!['read_only', 'controlled_edit'].includes(merged.defaultPermissionMode)) {
    merged.defaultPermissionMode = 'read_only';
  }
  if (!['deepseek-api', 'claude-cli', 'dsh'].includes(merged.deepseekEngine)) {
    merged.deepseekEngine = 'deepseek-api';
  }
  merged.allowControlledEdit = Boolean(merged.allowControlledEdit);
  merged.maxConcurrency = Math.max(1, Math.min(8, Math.round(Number(merged.maxConcurrency) || 3)));
  merged.taskTimeoutMs = Math.max(15000, Math.min(600000, Math.round(Number(merged.taskTimeoutMs) || 120000)));
  merged.maxTurns = Math.max(1, Math.min(20, Math.round(Number(merged.maxTurns) || 6)));
  merged.quotaPolicy.enabled = Boolean(merged.quotaPolicy.enabled);
  merged.quotaPolicy.switchToDeepSeekBelowPct = Math.max(
    0,
    Math.min(100, Number(merged.quotaPolicy.switchToDeepSeekBelowPct ?? 30))
  );

  return merged;
}

export function maskSecretKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 8) return `${s.slice(0, 2)}****`;
  return `${s.slice(0, 4)}****${s.slice(-4)}`;
}

export class Store {
  constructor(dataDir = DEFAULT_DATA_DIR) {
    this.dataDir = dataDir;
    this.configPath = path.join(dataDir, 'config.json');
    this.ledgerPath = path.join(dataDir, 'ledger.json');
    this.secretsPath = path.join(dataDir, 'secrets.json');
    ensureDir(this.dataDir);
    this.config = this.loadConfig();
    this.ledger = this.loadLedger();
  }

  loadConfig() {
    const saved = readJsonSafe(this.configPath, {});
    return normalizeConfig(saved, DEFAULT_CONFIG);
  }

  getConfig() {
    this.config = this.loadConfig();
    return this.config;
  }

  updateConfig(patch) {
    const current = this.getConfig();
    this.config = normalizeConfig(patch, current);
    atomicWriteJson(this.configPath, this.config);
    return this.config;
  }

  // ===== 本机 BYOK API 凭证管理（仅存本机 PLUGIN_DATA/secrets.json，绝不进仓库、绝不回传明文给模型） =====

  loadSecrets() {
    const saved = readJsonSafe(this.secretsPath, {});
    return {
      apiKey: typeof saved.apiKey === 'string' ? saved.apiKey.trim() : '',
      baseUrl: typeof saved.baseUrl === 'string' ? saved.baseUrl.trim() : '',
      model: typeof saved.model === 'string' ? saved.model.trim() : '',
      updatedAt: saved.updatedAt || null,
    };
  }

  saveSecrets({ apiKey, baseUrl, model }) {
    const prev = this.loadSecrets();
    const next = {
      apiKey: typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : prev.apiKey,
      baseUrl: typeof baseUrl === 'string' ? baseUrl.trim() : prev.baseUrl,
      model: typeof model === 'string' ? model.trim() : prev.model,
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.secretsPath, next, 0o600);
    return this.getSafeSecretsSummary();
  }

  clearSecrets() {
    try {
      if (fs.existsSync(this.secretsPath)) {
        fs.unlinkSync(this.secretsPath);
      }
    } catch {
      // ignore
    }
    return this.getSafeSecretsSummary();
  }

  getSafeSecretsSummary() {
    const s = this.loadSecrets();
    return {
      hasSavedKey: Boolean(s.apiKey),
      maskedKey: maskSecretKey(s.apiKey),
      baseUrl: s.baseUrl,
      model: s.model,
      updatedAt: s.updatedAt,
    };
  }

  // ===== 任务账本管理 =====

  loadLedger() {
    const saved = readJsonSafe(this.ledgerPath, { tasks: [] });
    if (!Array.isArray(saved.tasks)) return { tasks: [] };
    return saved;
  }

  saveLedger() {
    const maxEntries = this.config.maxLedgerEntries || 200;
    if (this.ledger.tasks.length > maxEntries) {
      this.ledger.tasks = this.ledger.tasks.slice(0, maxEntries);
    }
    atomicWriteJson(this.ledgerPath, this.ledger);
  }

  createTaskRecord(entry) {
    const record = {
      id: entry.id || `tsk_${crypto.randomBytes(4).toString('hex')}`,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: null,
      batchId: entry.batchId || null,
      engine: entry.engine,
      workerType: entry.workerType, // 'little_gemini' | 'fat_fish' | 'monarch_peer'
      model: entry.model || 'unknown',
      title: entry.title || '未命名任务',
      prompt: entry.prompt || '',
      cwd: entry.cwd || '',
      permissionMode: entry.permissionMode || 'read_only',
      status: entry.status || 'running',
      durationMs: entry.durationMs ?? null,
      usage: entry.usage || null,
      summary: entry.summary || '',
      resultPreview: entry.resultPreview || '',
      diffSummary: entry.diffSummary || '',
      error: entry.error || '',
    };

    this.ledger = this.loadLedger();
    this.ledger.tasks.unshift(record);
    this.saveLedger();
    return record;
  }

  updateTaskRecord(id, patch) {
    this.ledger = this.loadLedger();
    const idx = this.ledger.tasks.findIndex((t) => t.id === id);
    if (idx === -1) return null;
    const prev = this.ledger.tasks[idx];
    const next = {
      ...prev,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.ledger.tasks[idx] = next;
    this.saveLedger();
    return next;
  }

  listTasks({ limit = 50, engine = 'all', status = 'all' } = {}) {
    this.ledger = this.loadLedger();
    let tasks = this.ledger.tasks;
    if (engine && engine !== 'all') {
      tasks = tasks.filter((t) => t.engine === engine || t.workerType === engine);
    }
    if (status && status !== 'all') {
      tasks = tasks.filter((t) => t.status === status);
    }
    return tasks.slice(0, limit);
  }

  clearHistory({ keepRunning = true } = {}) {
    this.ledger = this.loadLedger();
    this.ledger.tasks = keepRunning
      ? this.ledger.tasks.filter((t) => t.status === 'running')
      : [];
    this.saveLedger();
    return this.ledger.tasks.length;
  }

  getStats() {
    this.ledger = this.loadLedger();
    const tasks = this.ledger.tasks;
    const total = tasks.length;
    const running = tasks.filter((t) => t.status === 'running').length;
    const completed = tasks.filter((t) => t.status === 'completed').length;
    const failed = tasks.filter((t) => t.status === 'failed').length;
    const cancelled = tasks.filter((t) => t.status === 'cancelled').length;

    const geminiCount = tasks.filter(
      (t) => t.workerType === 'little_gemini' || t.engine === 'gemini_native'
    ).length;
    const deepseekCount = tasks.filter(
      (t) => t.workerType === 'fat_fish' || t.engine?.startsWith('deepseek')
    ).length;
    const monarchPeerCount = tasks.filter((t) => t.workerType === 'monarch_peer').length;

    const finished = tasks.filter((t) => t.status === 'completed' || t.status === 'failed');
    const successRate = finished.length > 0 ? Math.round((completed / finished.length) * 100) : 100;

    const timed = tasks.filter((t) => typeof t.durationMs === 'number' && t.durationMs > 0);
    const avgDurationMs =
      timed.length > 0
        ? Math.round(timed.reduce((sum, t) => sum + t.durationMs, 0) / timed.length)
        : 0;

    const deepseekTokens = tasks
      .filter((t) => t.workerType === 'fat_fish' && t.usage)
      .reduce(
        (acc, t) => {
          acc.input += Number(t.usage.inputTokens || 0);
          acc.output += Number(t.usage.outputTokens || 0);
          acc.thinking += Number(t.usage.thinkingTokens || 0);
          acc.cacheRead += Number(t.usage.cacheReadTokens || 0);
          return acc;
        },
        { input: 0, output: 0, thinking: 0, cacheRead: 0 }
      );

    return {
      total,
      running,
      completed,
      failed,
      cancelled,
      successRate,
      avgDurationMs,
      byWorker: {
        little_gemini: geminiCount,
        fat_fish: deepseekCount,
        monarch_peer: monarchPeerCount,
      },
      deepseekTokens,
    };
  }
}
