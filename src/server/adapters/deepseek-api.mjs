import fs from 'node:fs';
import path from 'node:path';
import { maskSecretKey } from '../store.mjs';

const DIRECT_READONLY_SYSTEM = [
  '你是猫猫帝国旗下的【大肥鱼】极速直连分析子智能体（DeepSeek Direct API）。',
  '你仅根据提供的上下文与代码片段进行阅读、推理、审阅，并输出精炼且可直接落地的修改建议（文件路径、位置、改动方案与理由）。',
  '最终代码修改与审阅由主智能体（基米奶君主）负责。请保持回复简洁、结构化。',
].join('\n');

/**
 * 统一 BYOK 凭证解析（绝不静默读取 ~/.claude/settings.json，避免误扣其他工具额度或厂商冲突）：
 * 1. 控制面板写入的用户本机 `${PLUGIN_DATA}/secrets.json`（推荐）
 * 2. 用户显式设置的环境变量 `GEMINI_EMPIRE_DEEPSEEK_API_KEY` / `DEEPSEEK_API_KEY`
 */
export function resolveDeepSeekApiConfig(store) {
  const localSecrets = store ? store.loadSecrets() : { apiKey: '', baseUrl: '', model: '' };

  let apiKey = '';
  let source = 'unconfigured';
  if (localSecrets.apiKey) {
    apiKey = localSecrets.apiKey;
    source = 'plugin_secrets';
  } else if (process.env.GEMINI_EMPIRE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY) {
    apiKey = (process.env.GEMINI_EMPIRE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY).trim();
    source = 'env';
  }

  const baseUrl = (
    localSecrets.baseUrl ||
    process.env.GEMINI_EMPIRE_DEEPSEEK_BASE_URL ||
    process.env.DEEPSEEK_BASE_URL ||
    'https://api.deepseek.com'
  ).replace(/\/+$/, '');

  const isAnthropicProtocol = /\/anthropic$/i.test(baseUrl);

  const defaultModel =
    localSecrets.model ||
    process.env.GEMINI_EMPIRE_DEEPSEEK_MODEL ||
    'deepseek-chat';

  return {
    baseUrl,
    apiKey,
    defaultModel,
    isAnthropicProtocol,
    source,
    configured: Boolean(apiKey),
    maskedKey: maskSecretKey(apiKey),
  };
}

export function validateApiBaseUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`非法的 API Base URL: ${rawUrl}`);
  }
  const host = parsed.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocal)) {
    throw new Error(
      `安全策略拦截：远程 API Base URL 必须使用 https://（仅允许 localhost/127.0.0.1 使用 http://），以防止明文传输您的 API Key。当前值: ${rawUrl}`
    );
  }
  return parsed.toString().replace(/\/+$/, '');
}

export function buildContextWithFiles(prompt, cwd, files = []) {
  if (!Array.isArray(files) || files.length === 0) return prompt;
  const blocks = [prompt, '', '--- 附带只读参考文件 ---'];
  const baseDir = path.resolve(cwd && fs.existsSync(cwd) ? cwd : process.cwd());
  let totalChars = 0;
  const MAX_TOTAL_CHARS = 80000;
  const MAX_SINGLE_FILE_BYTES = 2 * 1024 * 1024; // 2MB 单文件保护

  for (const rel of files.slice(0, 10)) {
    const abs = path.resolve(baseDir, String(rel || ''));
    const relativeToBase = path.relative(baseDir, abs);
    if (relativeToBase.startsWith('..') || path.isAbsolute(relativeToBase)) {
      blocks.push(`\n[安全拦截：拒绝越界读取工作区外文件 ${rel}]`);
      continue;
    }
    try {
      if (!fs.existsSync(abs)) {
        blocks.push(`\n[文件不存在: ${rel}]`);
        continue;
      }
      const stat = fs.statSync(abs);
      if (!stat.isFile()) {
        blocks.push(`\n[跳过非文件目标: ${rel}]`);
        continue;
      }
      if (stat.size > MAX_SINGLE_FILE_BYTES) {
        blocks.push(`\n[跳过超大文件 ${rel}（${(stat.size / 1024 / 1024).toFixed(1)} MB > 2 MB 限制）]`);
        continue;
      }
      const content = fs.readFileSync(abs, 'utf8');
      const remaining = MAX_TOTAL_CHARS - totalChars;
      if (remaining <= 0) break;
      const snippet = content.length > remaining ? `${content.slice(0, remaining)}\n...（已截断）` : content;
      totalChars += snippet.length;
      blocks.push(`\n### 文件: ${relativeToBase || rel}\n\`\`\`\n${snippet}\n\`\`\``);
    } catch (err) {
      blocks.push(`\n[读取失败 ${rel}: ${err.message}]`);
    }
  }

  return blocks.join('\n');
}

export const DeepSeekDirectApiAdapter = {
  id: 'deepseek-api',
  label: 'DeepSeek 直连 API (BYOK 极速只读)',

  async checkHealth(store) {
    const cfg = resolveDeepSeekApiConfig(store);
    if (!cfg.configured) {
      return {
        ok: false,
        engine: 'deepseek-api',
        source: 'unconfigured',
        message: '尚未配置您自己的 DeepSeek API Key：请点击控制面板顶部「🔑 配置 API」填入，或设置环境变量 DEEPSEEK_API_KEY。',
      };
    }
    return {
      ok: true,
      engine: 'deepseek-api',
      source: cfg.source,
      version: `${cfg.defaultModel.replace(/\[1m\]$/i, '')} (${cfg.isAnthropicProtocol ? 'Anthropic兼容' : 'OpenAI兼容'})`,
      checkedInMs: 1,
    };
  },

  async execute({
    store,
    prompt,
    cwd,
    files = [],
    permissionMode = 'read_only',
    timeoutMs = 90000,
    modelOverride = '',
    signal,
  }) {
    if (permissionMode === 'controlled_edit') {
      throw new Error('deepseek-api 极速直连通道仅支持纯只读推理与修改建议；如需受控编辑请切换至 claude-cli 引擎。');
    }

    const cfg = resolveDeepSeekApiConfig(store);
    if (!cfg.configured) {
      throw new Error(
        '尚未配置您自己的 DeepSeek API Key。本插件统一采用 BYOK 自填模式且不会读取其他工具配置，请点击控制面板顶部「🔑 配置 API」填写您本人的 DeepSeek API Key。'
      );
    }

    const safeBaseUrl = validateApiBaseUrl(cfg.baseUrl);
    const rawModel = (modelOverride && modelOverride.trim()) || cfg.defaultModel;
    const model = rawModel.replace(/\[1m\]$/i, '') || 'deepseek-chat';
    const fullPrompt = buildContextWithFiles(prompt, cwd, files);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('TIMEOUT')), timeoutMs);
    const onOuterAbort = () => controller.abort(new Error('CANCELLED'));
    if (signal) {
      if (signal.aborted) onOuterAbort();
      else signal.addEventListener('abort', onOuterAbort, { once: true });
    }

    const startedAt = Date.now();
    try {
      let resp;
      if (cfg.isAnthropicProtocol) {
        resp = await fetch(`${safeBaseUrl}/v1/messages`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': cfg.apiKey,
            Authorization: `Bearer ${cfg.apiKey}`,
            'anthropic-version': '2023-06-01',
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            system: DIRECT_READONLY_SYSTEM,
            messages: [{ role: 'user', content: fullPrompt }],
          }),
          signal: controller.signal,
        });
      } else {
        const endpoint = /\/v1$/i.test(safeBaseUrl)
          ? `${safeBaseUrl}/chat/completions`
          : `${safeBaseUrl}/v1/chat/completions`;
        resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify({
            model,
            max_tokens: 4096,
            messages: [
              { role: 'system', content: DIRECT_READONLY_SYSTEM },
              { role: 'user', content: fullPrompt },
            ],
          }),
          signal: controller.signal,
        });
      }

      const rawText = await resp.text();
      let data = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        data = {};
      }
      const durationMs = Date.now() - startedAt;

      if (!resp.ok) {
        const msg =
          data?.error?.message ||
          data?.message ||
          rawText.trim().slice(0, 300) ||
          `HTTP ${resp.status}`;
        throw new Error(`DeepSeek Direct API 错误 (${resp.status}): ${msg}`);
      }

      if (cfg.isAnthropicProtocol) {
        const textParts = Array.isArray(data.content)
          ? data.content.filter((b) => b.type === 'text').map((b) => b.text)
          : [];
        const u = data.usage || {};
        return {
          text: textParts.join('\n').trim(),
          model: data.model || model,
          usage: {
            inputTokens: Number(u.input_tokens || 0),
            outputTokens: Number(u.output_tokens || 0),
            cacheReadTokens: Number(u.cache_read_input_tokens || 0),
            thinkingTokens: Number(u.output_tokens_details?.thinking_tokens || 0),
            numTurns: 1,
          },
          durationMs,
          permissionDenials: [],
          diffSummary: '',
        };
      }

      const choice = Array.isArray(data.choices) ? data.choices[0] : null;
      const text = String(choice?.message?.content || '').trim();
      const u = data.usage || {};
      return {
        text,
        model: data.model || model,
        usage: {
          inputTokens: Number(u.prompt_tokens || 0),
          outputTokens: Number(u.completion_tokens || 0),
          cacheReadTokens: Number(u.prompt_cache_hit_tokens || 0),
          thinkingTokens: Number(u.completion_tokens_details?.reasoning_tokens || 0),
          numTurns: 1,
        },
        durationMs,
        permissionDenials: [],
        diffSummary: '',
      };
    } catch (err) {
      if (err?.message === 'CANCELLED' || signal?.aborted) {
        const e = new Error('任务已被手动取消');
        e.code = 'CANCELLED';
        e.durationMs = Date.now() - startedAt;
        throw e;
      }
      if (err?.message === 'TIMEOUT' || err?.name === 'AbortError') {
        const e = new Error(`DeepSeek 直连 API 超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`);
        e.code = 'TIMEOUT';
        e.durationMs = Date.now() - startedAt;
        throw e;
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
    }
  },
};
