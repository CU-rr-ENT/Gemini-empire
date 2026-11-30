import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const READ_ONLY_SYSTEM_APPEND = [
  '你是猫猫帝国旗下的【大肥鱼】只读分析子智能体。',
  '你的职责仅限于：阅读文件、检索代码、推理分析、定位根因，并输出清晰且可直接执行的修改建议（包含文件路径、大致行号/符号名、建议改动方案与理由）。',
  '严禁修改任何文件或执行写操作，最终审阅与代码落盘由主智能体（基米奶君主）负责。',
  '请保持回复精炼、结构化，直击要点，避免冗长寒暄。',
].join('\n');

const CONTROLLED_EDIT_SYSTEM_APPEND = [
  '你是猫猫帝国旗下的【大肥鱼】受控编辑子智能体（已获临时编辑授权）。',
  '仅修改任务明确指出的目标文件，保持改动最小化与代码风格一致。',
  '完成后请简明列出已修改的文件、核心变更点以及需要主智能体重点复核的边界条件。',
].join('\n');

function scrubEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

export function resolveClaudeBinary() {
  if (process.env.GEMINI_EMPIRE_CLAUDE_BIN && fs.existsSync(process.env.GEMINI_EMPIRE_CLAUDE_BIN)) {
    return { command: process.env.GEMINI_EMPIRE_CLAUDE_BIN, useShell: false };
  }

  if (process.platform === 'win32') {
    const candidates = [];
    if (process.env.APPDATA) {
      candidates.push(
        path.join(
          process.env.APPDATA,
          'npm',
          'node_modules',
          '@anthropic-ai',
          'claude-code',
          'bin',
          'claude.exe'
        )
      );
    }
    const pathEntries = (process.env.PATH || '').split(';').filter(Boolean);
    for (const dir of pathEntries) {
      candidates.push(path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe'));
      candidates.push(path.join(dir, 'claude.exe'));
    }

    for (const candidate of candidates) {
      if (fs.existsSync(candidate)) {
        return { command: candidate, useShell: false };
      }
    }
    return { command: 'claude.cmd', useShell: true };
  }

  return { command: 'claude', useShell: false };
}

export function parseClaudeJsonOutput(stdout) {
  const lines = String(stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    if (!line.startsWith('{') || !line.endsWith('}')) continue;
    try {
      const obj = JSON.parse(line);
      if (obj && (obj.type === 'result' || typeof obj.result === 'string')) {
        return obj;
      }
    } catch {
      // ignore non-JSON lines
    }
  }
  return null;
}

function extractUsageAndModel(parsed) {
  if (!parsed) {
    return { model: 'deepseek-via-claude', usage: null };
  }

  let model = 'deepseek-via-claude';
  const modelUsage = parsed.modelUsage && typeof parsed.modelUsage === 'object' ? parsed.modelUsage : null;
  if (modelUsage) {
    const keys = Object.keys(modelUsage);
    if (keys.length > 0) {
      model = keys[0];
    }
  }

  const u = parsed.usage || {};
  const m = modelUsage && modelUsage[model] ? modelUsage[model] : {};

  const usage = {
    inputTokens: Number(m.inputTokens ?? u.input_tokens ?? 0),
    outputTokens: Number(m.outputTokens ?? u.output_tokens ?? 0),
    cacheReadTokens: Number(m.cacheReadInputTokens ?? u.cache_read_input_tokens ?? 0),
    thinkingTokens: Number(m.thinkingTokens ?? u.output_tokens_details?.thinking_tokens ?? 0),
    numTurns: Number(parsed.num_turns ?? 1),
  };

  return { model, usage };
}

async function getGitDiffSummary(cwd) {
  if (!cwd || !fs.existsSync(cwd)) return '';
  try {
    const { stdout: statusOut } = await execFileAsync('git', ['status', '--short'], {
      cwd,
      timeout: 5000,
    });
    const { stdout: diffStat } = await execFileAsync('git', ['diff', '--stat'], {
      cwd,
      timeout: 5000,
    });
    const parts = [];
    if (statusOut.trim()) parts.push(`git status:\n${statusOut.trim()}`);
    if (diffStat.trim()) parts.push(`git diff --stat:\n${diffStat.trim()}`);
    return parts.join('\n\n');
  } catch {
    return '';
  }
}

export const ClaudeCliAdapter = {
  id: 'claude-cli',
  label: 'DeepSeek (Claude CLI 多轮只读代理)',

  async checkHealth() {
    const { command, useShell } = resolveClaudeBinary();
    const start = Date.now();
    try {
      const { stdout } = await execFileAsync(command, ['--version'], {
        shell: useShell,
        timeout: 8000,
        env: scrubEnv(),
      });
      return {
        ok: true,
        engine: 'claude-cli',
        binary: command,
        version: stdout.trim(),
        checkedInMs: Date.now() - start,
      };
    } catch (err) {
      return {
        ok: false,
        engine: 'claude-cli',
        binary: command,
        message: `未检测到本地 Claude CLI（可先切换至 deepseek-api 引擎并填写您自己的 API Key）: ${err?.message || String(err)}`,
        checkedInMs: Date.now() - start,
      };
    }
  },

  async execute({
    prompt,
    cwd,
    permissionMode = 'read_only',
    maxTurns = 6,
    timeoutMs = 120000,
    modelOverride = '',
    signal,
    onSpawn,
  }) {
    const { command, useShell } = resolveClaudeBinary();
    if (useShell) {
      throw new Error(
        '安全策略拦截：未能定位原生 claude 可执行文件，已禁止通过 cmd.exe shell 间接传参以防命令注入。请设置环境变量 GEMINI_EMPIRE_CLAUDE_BIN 指向 claude.exe，或切换至 deepseek-api 直连通道。'
      );
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const isReadOnly = permissionMode !== 'controlled_edit';

    const args = [
      '-p',
      prompt,
      '--output-format',
      'json',
      '--no-session-persistence',
      '--max-turns',
      String(maxTurns),
    ];

    if (modelOverride && modelOverride.trim()) {
      args.push('--model', modelOverride.trim());
    }

    if (isReadOnly) {
      args.push(
        '--permission-mode',
        'plan',
        '--tools',
        'Read,Grep,Glob',
        '--disallowedTools',
        'Bash,PowerShell,Edit,Write,NotebookEdit,WebFetch,WebSearch',
        '--append-system-prompt',
        READ_ONLY_SYSTEM_APPEND
      );
    } else {
      args.push(
        '--permission-mode',
        'acceptEdits',
        '--tools',
        'Read,Grep,Glob,Edit,Write',
        '--disallowedTools',
        'Bash,PowerShell,WebFetch,WebSearch',
        '--add-dir',
        workDir,
        '--append-system-prompt',
        CONTROLLED_EDIT_SYSTEM_APPEND
      );
    }

    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const child = spawn(command, args, {
        cwd: workDir,
        shell: false,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: scrubEnv(),
      });

      if (typeof onSpawn === 'function') {
        onSpawn(child);
      }

      let stdout = '';
      let stderr = '';
      let settled = false;
      let timedOut = false;
      let cancelled = false;

      const killChild = () => {
        try {
          if (child && child.exitCode === null) {
            child.kill('SIGTERM');
            setTimeout(() => {
              try {
                if (child.exitCode === null) child.kill('SIGKILL');
              } catch {
                // ignore
              }
            }, 1500).unref();
          }
        } catch {
          // ignore
        }
      };

      const timer = setTimeout(() => {
        timedOut = true;
        killChild();
      }, timeoutMs);

      const onAbort = () => {
        cancelled = true;
        killChild();
      };

      if (signal) {
        if (signal.aborted) onAbort();
        else signal.addEventListener('abort', onAbort, { once: true });
      }

      child.stdout.on('data', (chunk) => {
        stdout += chunk.toString('utf8');
      });

      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(new Error(`启动 Claude CLI 失败: ${err.message}`));
      });

      child.on('close', async (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);

        const wallDurationMs = Date.now() - startedAt;

        if (cancelled) {
          const err = new Error('任务已被手动取消');
          err.code = 'CANCELLED';
          err.durationMs = wallDurationMs;
          reject(err);
          return;
        }

        if (timedOut) {
          const err = new Error(`任务执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`);
          err.code = 'TIMEOUT';
          err.durationMs = wallDurationMs;
          reject(err);
          return;
        }

        const parsed = parseClaudeJsonOutput(stdout);
        const { model, usage } = extractUsageAndModel(parsed);

        if (parsed && !parsed.is_error) {
          const diffSummary = isReadOnly ? '' : await getGitDiffSummary(workDir);
          resolve({
            text: String(parsed.result || '').trim(),
            model,
            usage,
            durationMs: Number(parsed.duration_ms || wallDurationMs),
            permissionDenials: Array.isArray(parsed.permission_denials)
              ? parsed.permission_denials
              : [],
            diffSummary,
          });
          return;
        }

        const errorMsg =
          parsed?.result ||
          stderr.trim() ||
          stdout.trim().slice(-400) ||
          `Claude CLI 异常退出 (exit code ${code})`;
        const err = new Error(errorMsg);
        err.durationMs = wallDurationMs;
        err.model = model;
        err.usage = usage;
        reject(err);
      });
    });
  },
};
