import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function scrubEnv() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

/**
 * DeepSeek Harness (dsh) CLI 适配器
 * 支持官方 headless 无头单次执行模式：`dsh headless "<prompt>"`
 * 安装方式：`npm i -g @deepseek-ai/dsh`（需 Node.js >= 22.19）或配置环境变量 GEMINI_EMPIRE_DSH_BIN
 */
export function resolveDshBinary() {
  if (process.env.GEMINI_EMPIRE_DSH_BIN && fs.existsSync(process.env.GEMINI_EMPIRE_DSH_BIN)) {
    return { command: process.env.GEMINI_EMPIRE_DSH_BIN, argsPrefix: [] };
  }

  if (process.platform === 'win32') {
    const candidates = [];
    if (process.env.APPDATA) {
      candidates.push(path.join(process.env.APPDATA, 'npm', 'node_modules', '@deepseek-ai', 'dsh', 'bin', 'dsh.js'));
      candidates.push(path.join(process.env.APPDATA, 'npm', 'dsh.cmd'));
    }
    const pathEntries = (process.env.PATH || '').split(';').filter(Boolean);
    for (const dir of pathEntries) {
      candidates.push(path.join(dir, 'dsh.exe'));
      candidates.push(path.join(dir, 'dsh.cmd'));
    }
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        if (c.endsWith('.js') || c.endsWith('.mjs')) {
          return { command: process.execPath, argsPrefix: [c] };
        }
        return { command: c, argsPrefix: [] };
      }
    }
    return null;
  }

  return { command: 'dsh', argsPrefix: [] };
}

export const DshAdapter = {
  id: 'dsh',
  label: 'DeepSeek Harness (dsh headless)',

  async checkHealth() {
    const bin = resolveDshBinary();
    if (!bin) {
      return {
        ok: false,
        engine: 'dsh',
        message: '未检测到全局 dsh CLI。请运行 `npm i -g @deepseek-ai/dsh` 或设置环境变量 GEMINI_EMPIRE_DSH_BIN 后启用。',
      };
    }
    const t0 = Date.now();
    try {
      const isCmd = bin.command.toLowerCase().endsWith('.cmd');
      const { stdout } = await execFileAsync(bin.command, [...bin.argsPrefix, '--version'], {
        shell: isCmd,
        timeout: 8000,
        env: scrubEnv(),
      });
      return {
        ok: true,
        engine: 'dsh',
        binary: bin.command,
        version: stdout.trim() || 'dsh-cli',
        checkedInMs: Date.now() - t0,
      };
    } catch (err) {
      return {
        ok: false,
        engine: 'dsh',
        binary: bin.command,
        message: `dsh 检测失败: ${err?.message || String(err)}`,
        checkedInMs: Date.now() - t0,
      };
    }
  },

  async execute({ prompt, cwd, timeoutMs = 120000, signal }) {
    const bin = resolveDshBinary();
    if (!bin) {
      throw new Error(
        '未检测到全局 dsh CLI。请先执行 `npm i -g @deepseek-ai/dsh`（需 Node.js >= 22.19），或切换至 deepseek-api / claude-cli 引擎。'
      );
    }

    const workDir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    const fullPrompt = [
      '【只读分析模式】请仅阅读、分析、推理并给出结构化修改建议，不要修改文件。',
      '',
      prompt,
    ].join('\n');

    const args = [...bin.argsPrefix, 'headless', fullPrompt];
    const isCmd = bin.command.toLowerCase().endsWith('.cmd');
    const startedAt = Date.now();

    return new Promise((resolve, reject) => {
      const child = spawn(bin.command, args, {
        cwd: workDir,
        shell: isCmd,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        env: scrubEnv(),
      });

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

      child.stdout.on('data', (c) => (stdout += c.toString('utf8')));
      child.stderr.on('data', (c) => (stderr += c.toString('utf8')));

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(new Error(`启动 dsh 失败: ${err.message}`));
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        const durationMs = Date.now() - startedAt;

        if (cancelled) {
          const e = new Error('任务已被手动取消');
          e.code = 'CANCELLED';
          e.durationMs = durationMs;
          reject(e);
          return;
        }
        if (timedOut) {
          const e = new Error(`dsh 执行超时（超过 ${Math.round(timeoutMs / 1000)} 秒）`);
          e.code = 'TIMEOUT';
          e.durationMs = durationMs;
          reject(e);
          return;
        }
        if (code !== 0) {
          reject(new Error(stderr.trim() || stdout.trim().slice(-400) || `dsh 异常退出 (${code})`));
          return;
        }

        resolve({
          text: stdout.trim(),
          model: 'deepseek-dsh',
          usage: null,
          durationMs,
          permissionDenials: [],
          diffSummary: '',
        });
      });
    });
  },
};
