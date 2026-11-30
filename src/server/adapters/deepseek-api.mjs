import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { maskSecretKey } from '../store.mjs';

const DIRECT_READONLY_SYSTEM = [
  '你是猫猫帝国旗下的【大肥鱼】极速直连分析子智能体（DeepSeek Direct API）。',
  '你仅根据提供的上下文与代码片段进行阅读、推理、审阅，并输出精炼且可直接落地的修改建议（文件路径、位置、改动方案与理由）。',
  '最终代码修改与审阅由主智能体（基米奶君主）负责。请保持回复简洁、结构化。',
].join('\n');

/**
 * 凭证解析优先级（完全 BYOK，用户自行配置自己的 DeepSeek API 凭证，绝不内置任何公共 Key）：
 * 1. 控制面板写入的用户本机 `${PLUGIN_DATA}/secrets.json`
 * 2. 系统环境变量 `GEMINI_EMPIRE_DEEPSEEK_*` / `DEEPSEEK_API_KEY` / `ANTHROPIC_AUTH_TOKEN`
 * 3. 本机 `~/.claude/settings.json`（兼容已配好 Claude Code + DeepSeek 的用户）
 */
export function resolveDeepSeekApiConfig(store) {
  const localSecrets = store ? store.loadSecrets() : { apiKey: '', baseUrl: '', model: '' };

  let settingsEnv = {};
  try {
    const settingsPath = path.join(os.homedir(), '.claude', 'settings.json');
    if (fs.existsSync(settingsPath)) {
      const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
      if (parsed && typeof parsed.env === 'object') {
        settingsEnv = parsed.env;
      }
    }
  } catch {
    // ignore
  }

  let apiKey = '';
  let source = 'unconfigured';
  if (localSecrets.apiKey) {
    apiKey = localSecrets.apiKey;
    source = 'plugin_secrets';
  } else if (process.env.GEMINI_EMPIRE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY) {
    apiKey = (process.env.GEMINI_EMPIRE_DEEPSEEK_API_KEY || process.env.DEEPSEEK_API_KEY).trim();
    source = 'env';
  } else if (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY) {
    apiKey = (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY).trim();
    source = 'env_anthropic';
  } else if (settingsEnv.ANTHROPIC_AUTH_TOKEN || settingsEnv.ANTHROPIC_API_KEY) {
    apiKey = String(settingsEnv.ANTHROPIC_AUTH_TOKEN || settingsEnv.ANTHROPIC_API_KEY).trim();
    source = 'claude_settings';
  }

  const baseUrl = (
    localSecrets.baseUrl ||
    process.env.GEMINI_EMPIRE_DEEPSEEK_BASE_URL ||
    process.env.DEEPSEEK_BASE_URL ||
    (source === 'claude_settings' || source === 'env_anthropic'
      ? process.env.ANTHROPIC_BASE_URL || settingsEnv.ANTHROPIC_BASE_URL
      : '') ||
    'https://api.deepseek.com'
  ).replace(/\/+$/, '');

  const isAnthropicProtocol = /\/anthropic$/i.test(baseUrl);

  const defaultModel =
    localSecrets.model ||
    process.env.GEMINI_EMPIRE_DEEPSEEK_MODEL ||
    (source === 'claude_settings' ? settingsEnv.ANTHROPIC_MODEL : '') ||
    (isAnthropicProtocol ? 'deepseek-chat' : 'deepseek-chat');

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

function buildContextWithFiles(prompt, cwd, files = []) {
  if (!Array.isArray(files) || files.length === 0) return prompt;
  const blocks = [prompt, '', '--- 附带只读参考文件 ---'];
  const baseDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
  let totalChars = 0;
  const MAX_TOTAL_CHARS = 80000;

  for (const rel of files.slice(0, 10)) {
    const abs = path.isAbsolute(rel) ? rel : path.resolve(baseDir, rel);
    try {
      if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) {
        blocks.push(`\n[文件不存在: ${rel}]`);
        continue;
      }
      const content = fs.readFileSync(abs, 'utf8');
      const remaining = MAX_TOTAL_CHARS - totalChars;
      if (remaining <= 0) break;
      const snippet = content.length > remaining ? `${content.slice(0, remaining)}\n...（已截断）` : content;
      totalChars += snippet.length;
      blocks.push(`\n### 文件: ${rel}\n\`\`\`\n${snippet}\n\`\`\``);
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
        message: '尚未配置您自己的 DeepSeek API Key：请打开控制面板 →「🔑 我的 API 凭证 (BYOK)」填入，或设置环境变量 DEEPSEEK_API_KEY。',
      };
    }
    return {
      ok: true,
      engine: 'deepseek-api',
      source: cfg.source,
      version: `${cfg.defaultModel.replace(/\[1m\]$/i, '')} (${cfg.isAnthropicProtocol ? 'Anthropic兼容' : 'OpenAI兼容'} · ${cfg.source})`,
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
        '尚未配置您自己的 DeepSeek API Key。本插件不内置公共 Key，请先在控制面板「🔑 我的 API 凭证 (BYOK)」填写您本人的 DeepSeek API Key，或配置环境变量 DEEPSEEK_API_KEY。'
      );
    }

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
        resp = await fetch(`${cfg.baseUrl}/v1/messages`, {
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
        const endpoint = /\/v1$/i.test(cfg.baseUrl)
          ? `${cfg.baseUrl}/chat/completions`
          : `${cfg.baseUrl}/v1/chat/completions`;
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

      const data = await resp.json().catch(() => ({}));
      const durationMs = Date.now() - startedAt;

      if (!resp.ok) {
        const msg = data?.error?.message || data?.message || `HTTP ${resp.status}`;
        throw new Error(`DeepSeek Direct API 错误: ${msg}`);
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

      // OpenAI 兼容格式解析（https://api.deepseek.com/v1/chat/completions）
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
