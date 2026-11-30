import crypto from 'node:crypto';
import { ClaudeCliAdapter } from './adapters/claude-cli.mjs';
import { DeepSeekDirectApiAdapter } from './adapters/deepseek-api.mjs';
import { DshAdapter } from './adapters/dsh-cli.mjs';

function makePreview(text, maxLen = 1600) {
  const s = String(text || '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, maxLen)}\n...（结果已截断，完整长度 ${s.length} 字符）`;
}

function makeSummary(text, maxLen = 180) {
  const oneLine = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  if (oneLine.length <= maxLen) return oneLine;
  return `${oneLine.slice(0, maxLen)}…`;
}

export class TaskRunner {
  constructor(store) {
    this.store = store;
    this.activeControllers = new Map();
    this.adapters = {
      'deepseek-api': DeepSeekDirectApiAdapter,
      'claude-cli': ClaudeCliAdapter,
      dsh: DshAdapter,
    };
  }

  getAdapter(engineName) {
    const cfg = this.store.getConfig();
    const key = engineName || cfg.deepseekEngine || 'deepseek-api';
    return this.adapters[key] || DeepSeekDirectApiAdapter;
  }

  getActiveTaskIds() {
    return Array.from(this.activeControllers.keys());
  }

  cancelTask(taskId) {
    const entry = this.activeControllers.get(taskId);
    if (!entry) {
      return { ok: false, message: `未找到运行中的任务 ${taskId}` };
    }
    entry.controller.abort();
    return { ok: true, taskId, message: `已发送取消信号给任务 ${taskId}` };
  }

  async checkHealth(engineName) {
    const adapter = this.getAdapter(engineName);
    return adapter.checkHealth(this.store);
  }

  async runDeepSeekTask({
    title,
    prompt,
    cwd,
    files = [],
    permissionMode,
    maxTurns,
    timeoutMs,
    batchId = null,
    engine,
  }) {
    const cfg = this.store.getConfig();
    const requestedMode = permissionMode || cfg.defaultPermissionMode || 'read_only';

    if (requestedMode === 'controlled_edit' && !cfg.allowControlledEdit) {
      throw new Error(
        '安全策略限制：当前未开启【受控编辑模式】。大肥鱼默认仅做只读分析与建议，最终修改请交由基米奶君主或同等级高配模型执行；如确需放行，请在控制面板或 router_set_policy 中显式开启 allowControlledEdit。'
      );
    }

    const adapter = this.getAdapter(engine);
    const engineId =
      adapter.id === 'dsh'
        ? 'deepseek_dsh'
        : adapter.id === 'deepseek-api'
          ? 'deepseek_direct_api'
          : 'deepseek_claude_cli';

    const record = this.store.createTaskRecord({
      batchId,
      engine: engineId,
      workerType: 'fat_fish',
      model: cfg.deepseekModelOverride || 'deepseek-chat',
      title: title || makeSummary(prompt, 40) || '大肥鱼只读分析任务',
      prompt,
      cwd: cwd || '',
      permissionMode: requestedMode,
      status: 'running',
    });

    const controller = new AbortController();
    this.activeControllers.set(record.id, {
      controller,
      startedAt: Date.now(),
      title: record.title,
    });

    try {
      const result = await adapter.execute({
        store: this.store,
        prompt,
        cwd,
        files,
        permissionMode: requestedMode,
        maxTurns: maxTurns || cfg.maxTurns || 6,
        timeoutMs: timeoutMs || cfg.taskTimeoutMs || 120000,
        modelOverride: cfg.deepseekModelOverride || '',
        signal: controller.signal,
      });

      const updated = this.store.updateTaskRecord(record.id, {
        status: 'completed',
        completedAt: new Date().toISOString(),
        model: result.model || record.model,
        durationMs: result.durationMs,
        usage: result.usage,
        summary: makeSummary(result.text),
        resultPreview: makePreview(result.text),
        diffSummary: result.diffSummary || '',
      });

      return {
        ok: true,
        taskId: record.id,
        record: updated,
        text: result.text,
        model: result.model,
        usage: result.usage,
        durationMs: result.durationMs,
        diffSummary: result.diffSummary || '',
        permissionDenials: result.permissionDenials || [],
      };
    } catch (err) {
      const isCancelled = err?.code === 'CANCELLED';
      const updated = this.store.updateTaskRecord(record.id, {
        status: isCancelled ? 'cancelled' : 'failed',
        completedAt: new Date().toISOString(),
        durationMs: err?.durationMs ?? Date.now() - new Date(record.createdAt).getTime(),
        model: err?.model || record.model,
        usage: err?.usage || null,
        error: err?.message || String(err),
        summary: isCancelled ? '已手动取消' : `执行失败: ${makeSummary(err?.message || String(err), 120)}`,
      });

      return {
        ok: false,
        taskId: record.id,
        cancelled: isCancelled,
        record: updated,
        error: err?.message || String(err),
      };
    } finally {
      this.activeControllers.delete(record.id);
    }
  }

  async runDeepSeekBatch({ tasks, cwd, permissionMode, concurrency, timeoutMs, maxTurns, engine }) {
    const cfg = this.store.getConfig();
    const limit = Math.max(1, Math.min(8, Number(concurrency) || cfg.maxConcurrency || 3));
    const batchId = `bat_${crypto.randomBytes(3).toString('hex')}`;
    const results = new Array(tasks.length);
    let nextIndex = 0;

    const workerLoop = async () => {
      while (true) {
        const idx = nextIndex++;
        if (idx >= tasks.length) return;
        const item = tasks[idx];
        try {
          results[idx] = await this.runDeepSeekTask({
            title: item.title || `批量任务 #${idx + 1}`,
            prompt: item.prompt,
            cwd: item.cwd || cwd,
            files: item.files || [],
            permissionMode: item.permissionMode || permissionMode || 'read_only',
            maxTurns: item.maxTurns || maxTurns,
            timeoutMs: item.timeoutMs || timeoutMs,
            engine: item.engine || engine,
            batchId,
          });
        } catch (err) {
          results[idx] = {
            ok: false,
            title: item.title || `批量任务 #${idx + 1}`,
            error: err?.message || String(err),
          };
        }
      }
    };

    const workers = [];
    const workerCount = Math.min(limit, tasks.length);
    for (let i = 0; i < workerCount; i++) {
      workers.push(workerLoop());
    }
    await Promise.all(workers);

    const succeeded = results.filter((r) => r && r.ok).length;
    const failed = results.length - succeeded;

    return {
      batchId,
      total: results.length,
      succeeded,
      failed,
      concurrencyUsed: workerCount,
      results,
    };
  }
}
