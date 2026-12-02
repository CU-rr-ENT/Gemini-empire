import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { Store, GEMINI_SUBAGENT_TIERS } from './store.mjs';
import { recommendRoute } from './router.mjs';
import { TaskRunner } from './runner.mjs';
import { resolveDeepSeekApiConfig } from './adapters/deepseek-api.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
// 兼容源码直跑 (src/server/index.mjs) 与打包产物直跑 (server/mcp-server.mjs)
const PLUGIN_ROOT =
  process.env.GEMINI_EMPIRE_PLUGIN_ROOT ||
  (fs.existsSync(path.resolve(__dirname, '..', 'plugin.json'))
    ? path.resolve(__dirname, '..')
    : path.resolve(__dirname, '..', '..'));

const DASHBOARD_URI = 'ui://gemini-empire/dashboard.html';

const store = new Store();
const runner = new TaskRunner(store);

let cachedHealth = null;

function buildDashboardState(limit = 60) {
  const config = store.getConfig();
  const stats = store.getStats();
  const tasks = store.listTasks({ limit });
  const activeTaskIds = runner.getActiveTaskIds();
  const apiResolved = resolveDeepSeekApiConfig(store);
  const secretsSummary = store.getSafeSecretsSummary();

  // 轻量状态指纹，供控制面板后台轮询按需重绘（零闪烁、不打断输入）
  const latestTaskSig = tasks[0] ? `${tasks[0].id}:${tasks[0].status}:${tasks[0].updatedAt}` : 'empty';
  const revision = [
    config.routingMode,
    config.geminiSubagentTier,
    config.deepseekEngine,
    config.allowControlledEdit ? 1 : 0,
    config.maxConcurrency,
    config.taskTimeoutMs,
    config.maxTurns,
    config.deepseekModelOverride || '',
    stats.total,
    stats.running,
    stats.completed,
    stats.failed,
    activeTaskIds.join(','),
    latestTaskSig,
    apiResolved.source,
    apiResolved.maskedKey,
    cachedHealth ? `${cachedHealth.ok ? 1 : 0}:${cachedHealth.version || ''}` : 'none',
  ].join('|');

  return {
    generatedAt: new Date().toISOString(),
    revision,
    config,
    geminiTiers: Object.values(GEMINI_SUBAGENT_TIERS),
    stats,
    activeTaskIds,
    health: cachedHealth,
    // 仅暴露脱敏状态与来源，绝不传输明文 API Key
    apiCredentials: {
      configured: apiResolved.configured,
      source: apiResolved.source,
      maskedKey: apiResolved.maskedKey,
      effectiveBaseUrl: apiResolved.baseUrl,
      effectiveModel: apiResolved.defaultModel,
      savedInPanel: secretsSummary.hasSavedKey,
      savedBaseUrl: secretsSummary.baseUrl,
      savedModel: secretsSummary.model,
    },
    tasks,
  };
}

function loadDashboardHtml() {
  const htmlPath =
    process.env.GEMINI_EMPIRE_DASHBOARD_HTML ||
    path.join(PLUGIN_ROOT, 'ui', 'dist', 'dashboard.html');
  if (fs.existsSync(htmlPath)) {
    return fs.readFileSync(htmlPath, 'utf8');
  }
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>猫猫帝国控制台</title></head><body style="font-family:system-ui;padding:24px;"><h3>猫猫帝国控制台尚未构建</h3><p>请运行 <code>npm run build</code> 生成 <code>ui/dist/dashboard.html</code>。</p></body></html>`;
}

function formatDuration(ms) {
  if (!ms || ms <= 0) return '—';
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatTaskResultText(res, title) {
  if (!res.ok) {
    return `❌ 大肥鱼任务执行失败（${title}）\n- 任务 ID: ${res.taskId || 'N/A'}\n- 错误原因: ${res.error}`;
  }
  const u = res.usage || {};
  const tokenInfo = res.usage
    ? `Input ${u.inputTokens || 0} / Output ${u.outputTokens || 0} / Thinking ${u.thinkingTokens || 0}`
    : 'N/A';

  const lines = [
    `🐋 大肥鱼已完成任务：${title}`,
    `- 任务 ID: ${res.taskId} | 模型: ${res.model} | 耗时: ${formatDuration(res.durationMs)} | Tokens: ${tokenInfo}`,
  ];

  if (res.permissionDenials && res.permissionDenials.length > 0) {
    lines.push(`- 沙箱拦截写操作次数: ${res.permissionDenials.length}（已按只读策略拦截）`);
  }

  lines.push('', '### 大肥鱼回报（分析与修改建议）', res.text || '（无输出内容）');

  if (res.diffSummary) {
    lines.push('', '### 受控编辑变更摘要（请君主复核）', '```text', res.diffSummary, '```');
  }

  return lines.join('\n');
}

const server = new McpServer({
  name: 'gemini-empire',
  version: '1.0.3',
});

// 1. 注册可视化控制台 UI 资源
server.registerResource(
  'gemini-empire-dashboard',
  DASHBOARD_URI,
  {
    title: '猫猫帝国 · Gemini 多智能体控制台',
    description: '实时查看基米奶君主、小基米奶（Gemini）与大肥鱼（DeepSeek）任务分发状态、BYOK 凭证配置与模式切换',
    mimeType: 'text/html;profile=mcp-app',
    _meta: {
      ui: {
        prefersBorder: false,
      },
    },
  },
  async () => ({
    contents: [
      {
        uri: DASHBOARD_URI,
        mimeType: 'text/html;profile=mcp-app',
        text: loadDashboardHtml(),
      },
    ],
  })
);

// 2. 打开/刷新可视化控制台
server.registerTool(
  'open_router_dashboard',
  {
    title: '猫猫帝国控制台',
    description:
      '打开或刷新猫猫帝国（Gemini Empire）多智能体可视化控制面板，展示基米奶君主、小基米奶（Gemini）与大肥鱼（DeepSeek）的任务分发占比、BYOK API 凭证设置、实时队列与路由模式开关。',
    inputSchema: {
      limit: z.number().int().min(10).max(200).optional().describe('加载的历史任务条数，默认 60'),
    },
    _meta: {
      ui: {
        resourceUri: DASHBOARD_URI,
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: '猫猫帝国控制台' },
          { type: 'global', title: '猫猫帝国' },
        ],
      },
    },
  },
  async ({ limit } = {}) => {
    cachedHealth = await runner.checkHealth();
    const state = buildDashboardState(limit || 60);
    const s = state.stats;
    const summary = [
      `👑 猫猫帝国控制台已就绪`,
      `- 当前路由模式: ${state.config.routingMode} | 默认权限: ${state.config.defaultPermissionMode} | 并发上限: ${state.config.maxConcurrency}`,
      `- 任务统计: 总计 ${s.total}（运行中 ${s.running} / 成功率 ${s.successRate}%）`,
      `- 成员战绩: 小基米奶(Gemini) ${s.byWorker.little_gemini} 次 | 大肥鱼(DeepSeek) ${s.byWorker.fat_fish} 次 | 同级高配复核 ${s.byWorker.monarch_peer} 次`,
      `- 大肥鱼通道 (${state.config.deepseekEngine}): ${cachedHealth?.ok ? `✅ 在线 (${cachedHealth.version})` : `⚠️ ${cachedHealth?.message || '尚未配置用户 API 凭证'}`}`,
    ].join('\n');

    return {
      content: [{ type: 'text', text: summary }],
      structuredContent: state,
    };
  }
);

// 3. 查询当前路由状态与建议
server.registerTool(
  'router_get_status',
  {
    title: '获取多智能体路由状态与建议',
    description:
      '查询猫猫帝国当前路由模式、统计数据，并针对指定任务类型给出最优派发目标建议（小基米奶 Gemini vs 大肥鱼 DeepSeek vs 君主同级模型）。',
    inputSchema: {
      taskKind: z
        .enum(['quick_lookup', 'read_analyze', 'batch_research', 'code_review_or_edit'])
        .optional()
        .describe('即将执行的任务类型'),
      batchSize: z.number().int().min(1).max(50).optional().describe('子任务数量，默认为 1'),
      quotaPressure: z
        .enum(['normal', 'high', 'exhausted'])
        .optional()
        .describe('当前感知到的本家额度压力（normal/high/exhausted）'),
    },
  },
  async ({ taskKind = 'read_analyze', batchSize = 1, quotaPressure = 'normal' } = {}) => {
    const config = store.getConfig();
    const stats = store.getStats();
    const recommendation = recommendRoute({ config, taskKind, batchSize, quotaPressure });
    const payload = { config, stats, recommendation };

    const text = [
      `🧭 路由建议：${recommendation.workerLabel}`,
      `- 推荐方式: ${recommendation.recommendedTool}`,
      `- 权限边界: ${recommendation.permissionMode}`,
      `- 决策依据: ${recommendation.reason}`,
      `- 当前模式: ${config.routingMode} | 总计分发 ${stats.total} 次（小基米奶 ${stats.byWorker.little_gemini} / 大肥鱼 ${stats.byWorker.fat_fish}）`,
    ].join('\n');

    return {
      content: [{ type: 'text', text }],
      structuredContent: payload,
    };
  }
);

// 4. 更新路由策略配置
server.registerTool(
  'router_set_policy',
  {
    title: '调整多智能体路由策略',
    description:
      '修改猫猫帝国路由模式（auto / gemini_first / eco_deepseek）、外部引擎通道、并发上限、超时、默认权限或受控编辑安全锁。',
    inputSchema: {
      routingMode: z.enum(['auto', 'gemini_first', 'eco_deepseek']).optional(),
      geminiSubagentTier: z.enum(['hydrogen', 'flash_lite', 'pro', 'monarch_inherit']).optional(),
      defaultPermissionMode: z.enum(['read_only', 'controlled_edit']).optional(),
      allowControlledEdit: z.boolean().optional(),
      maxConcurrency: z.number().int().min(1).max(8).optional(),
      taskTimeoutMs: z.number().int().min(15000).max(600000).optional(),
      maxTurns: z.number().int().min(1).max(20).optional(),
      deepseekEngine: z.enum(['deepseek-api', 'claude-cli', 'dsh']).optional(),
      deepseekModelOverride: z.string().optional(),
      quotaPolicy: z
        .object({
          enabled: z.boolean().optional(),
          switchToDeepSeekBelowPct: z.number().min(0).max(100).optional(),
          maxGeminiSubagentsPerSession: z.number().int().min(0).max(500).optional(),
        })
        .optional(),
    },
  },
  async (args = {}) => {
    const updated = store.updateConfig(args);
    return {
      content: [
        {
          type: 'text',
          text: `✅ 猫猫帝国路由策略已更新：模式=${updated.routingMode}，大肥鱼引擎=${updated.deepseekEngine}，受控编辑锁=${updated.allowControlledEdit ? '已放行' : '已锁定(仅只读)'}，并发上限=${updated.maxConcurrency}。`,
        },
      ],
      structuredContent: { config: updated },
    };
  }
);

// 5. 派发单个任务给大肥鱼
server.registerTool(
  'delegate_deepseek',
  {
    title: '派发任务给大肥鱼 (DeepSeek)',
    description:
      '将单个独立的阅读、代码检索、推理分析或修改建议任务派发给大肥鱼（DeepSeek，使用用户自配 API Key / Claude CLI / dsh）。默认严格运行在只读沙箱（read_only）下，只返回分析与修改建议，由主智能体或同级高配模型最终审阅改写。',
    inputSchema: {
      title: z.string().min(1).max(120).describe('简短任务标题'),
      prompt: z.string().min(1).describe('明确的任务描述、需要阅读的文件/目录与期望输出格式'),
      cwd: z.string().optional().describe('工作区目录绝对路径'),
      files: z
        .array(z.string())
        .max(10)
        .optional()
        .describe('可选：使用 deepseek-api 直连通道时安全只读附带的相对或绝对文件路径'),
      engine: z
        .enum(['deepseek-api', 'claude-cli', 'dsh'])
        .optional()
        .describe('可选：单次覆盖大肥鱼引擎'),
      permissionMode: z
        .enum(['read_only', 'controlled_edit'])
        .optional()
        .describe('默认 read_only（严禁写文件）'),
      maxTurns: z.number().int().min(1).max(20).optional().describe('最大思考/工具轮次，默认 6'),
      timeoutMs: z.number().int().min(15000).max(600000).optional().describe('超时时间（毫秒）'),
    },
  },
  async ({ title, prompt, cwd, files, engine, permissionMode, maxTurns, timeoutMs }) => {
    try {
      const res = await runner.runDeepSeekTask({
        title,
        prompt,
        cwd,
        files,
        engine,
        permissionMode,
        maxTurns,
        timeoutMs,
      });
      return {
        content: [{ type: 'text', text: formatTaskResultText(res, title) }],
        structuredContent: res,
        isError: !res.ok,
      };
    } catch (err) {
      return {
        content: [{ type: 'text', text: `⚠️ 派发被策略拦截：${err.message}` }],
        isError: true,
      };
    }
  }
);

// 6. 并行扇出批处理
server.registerTool(
  'delegate_deepseek_batch',
  {
    title: '并行扇出批量派发给大肥鱼 (DeepSeek Batch)',
    description:
      '一次将多个独立的只读阅读/分析/审查任务并行扇出给大肥鱼执行（带并发控制与失败隔离），完成后统一汇总各子任务的修改建议，供主智能体审阅落盘。',
    inputSchema: {
      tasks: z
        .array(
          z.object({
            title: z.string().min(1).max(120).describe('子任务标题'),
            prompt: z.string().min(1).describe('子任务指令'),
            cwd: z.string().optional().describe('可选，覆盖默认工作区路径'),
            files: z.array(z.string()).max(10).optional().describe('可选，deepseek-api 附带只读文件'),
          })
        )
        .min(1)
        .max(12)
        .describe('要并行执行的子任务列表（1~12 项）'),
      cwd: z.string().optional().describe('默认工作区绝对路径'),
      engine: z.enum(['deepseek-api', 'claude-cli', 'dsh']).optional().describe('可选，覆盖批次引擎'),
      concurrency: z.number().int().min(1).max(6).optional().describe('并发数上限'),
      timeoutMs: z.number().int().min(15000).max(600000).optional().describe('单个子任务超时（毫秒）'),
      maxTurns: z.number().int().min(1).max(15).optional().describe('单个子任务最大轮次'),
    },
  },
  async ({ tasks, cwd, engine, concurrency, timeoutMs, maxTurns }) => {
    const batch = await runner.runDeepSeekBatch({
      tasks,
      cwd,
      engine,
      permissionMode: 'read_only',
      concurrency,
      timeoutMs,
      maxTurns,
    });

    const lines = [
      `🐋 大肥鱼并行扇出汇总（批次 ${batch.batchId}）`,
      `- 总计 ${batch.total} 项 | 成功 ${batch.succeeded} | 失败 ${batch.failed} | 并发度 ${batch.concurrencyUsed}`,
      '',
    ];

    batch.results.forEach((res, idx) => {
      const tTitle = tasks[idx]?.title || `任务 #${idx + 1}`;
      lines.push(`---`, `#### ${idx + 1}. ${tTitle}`);
      if (res && res.ok) {
        lines.push(
          `- 状态: ✅ 成功 | 模型: ${res.model} | 耗时: ${formatDuration(res.durationMs)}`,
          '',
          res.text || '（无输出）',
          ''
        );
      } else {
        lines.push(`- 状态: ❌ 失败 | 原因: ${res?.error || '未知错误'}`, '');
      }
    });

    return {
      content: [{ type: 'text', text: lines.join('\n') }],
      structuredContent: batch,
      isError: batch.succeeded === 0,
    };
  }
);

// 7. 记录本家原生子智能体分发
server.registerTool(
  'record_gemini_subagent',
  {
    title: '登记本家 Gemini 子智能体战绩',
    description:
      '当主智能体通过 Antigravity 原生 invoke_subagent 派发任务给本家小基米奶（flash / flash_lite）或同级高配复核智能体（inherit / pro）时，调用此工具同步记入猫猫帝国账本。更新为 completed/failed 时务必在 summary 中填写简明核心结论或改测结果，便于在控制面板查看。',
    inputSchema: {
      title: z.string().min(1).max(120).describe('子任务简短标题'),
      model: z
        .enum(['flash_lite', 'flash', 'inherit', 'pro'])
        .describe('本家原生子智能体所用模型档位'),
      status: z.enum(['running', 'completed', 'failed']).optional().describe('任务状态，默认 completed'),
      prompt: z.string().max(1000).optional().describe('可选：下达给子智能体的简明任务指令要点'),
      summary: z
        .string()
        .max(1600)
        .optional()
        .describe('完成/失败时请填写 2~5 句简明清晰的核心结论、关键数据或改动/测试结果（切勿只写“已回复给主模型”或“已完成”）'),
      durationMs: z.number().int().min(0).optional().describe('大致耗时（毫秒），可选'),
      permissionMode: z.enum(['read_only', 'controlled_edit', 'full']).optional(),
      taskId: z.string().optional().describe('若需更新此前登记为 running 的任务，传入其 taskId'),
    },
  },
  async ({ title, model, status = 'completed', prompt = '', summary = '', durationMs, permissionMode = 'read_only', taskId }) => {
    const workerType = model === 'inherit' || model === 'pro' ? 'monarch_peer' : 'little_gemini';
    const cleanPrompt = String(prompt || '').trim();
    const cleanSummary = String(summary || '').trim();

    if (taskId) {
      const patch = {
        status,
        completedAt: status !== 'running' ? new Date().toISOString() : null,
        durationMs: durationMs ?? undefined,
      };
      if (cleanPrompt) patch.prompt = cleanPrompt;
      if (cleanSummary) {
        patch.summary = cleanSummary;
        patch.resultPreview = cleanSummary;
      }
      const updated = store.updateTaskRecord(taskId, patch);
      if (updated) {
        return {
          content: [{ type: 'text', text: `🐱 已更新本家子智能体任务记录 (${updated.id} -> ${status})` }],
          structuredContent: { record: updated },
        };
      }
    }

    const modelDisplayMap = {
      flash: 'Gemini 4 Hydrogen (High)',
      flash_lite: 'Gemini 3.5 Flash-Lite',
      inherit: '同主模型等阶 (Neon)',
      pro: 'Gemini 4 Hydrogen (XHigh)',
    };
    const record = store.createTaskRecord({
      engine: 'gemini_native',
      workerType,
      model: modelDisplayMap[model] || `gemini-${model}`,
      title,
      prompt: cleanPrompt,
      permissionMode,
      status,
      durationMs: durationMs ?? null,
      summary: cleanSummary,
      resultPreview: cleanSummary,
    });

    if (status !== 'running') {
      store.updateTaskRecord(record.id, { completedAt: new Date().toISOString() });
    }

    return {
      content: [
        {
          type: 'text',
          text: `🐱 已登记本家战绩：${workerType === 'monarch_peer' ? '👑 同级高配复核' : '🐾 小基米奶'} (${model}) - ${title} [${record.id}]`,
        },
      ],
      structuredContent: { record },
    };
  }
);

// 8. App 专用工具（仅可视化面板可见，不向大模型暴露敏感凭证接口）
const APP_ONLY_META = { ui: { visibility: ['app'] } };

server.registerTool(
  'app_get_dashboard_state',
  {
    title: '拉取面板实时状态',
    description: '供控制面板刷新实时配置、脱敏凭证状态、统计数据与任务流。',
    inputSchema: {
      limit: z.number().int().min(10).max(200).optional(),
    },
    _meta: APP_ONLY_META,
  },
  async ({ limit } = {}) => {
    const state = buildDashboardState(limit || 60);
    return {
      content: [{ type: 'text', text: 'ok' }],
      structuredContent: state,
    };
  }
);

server.registerTool(
  'app_check_health',
  {
    title: '检测外部通道健康度',
    description: '在控制面板中一键检测当前所选大肥鱼引擎是否在线。',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    cachedHealth = await runner.checkHealth();
    return {
      content: [{ type: 'text', text: cachedHealth.ok ? 'online' : 'offline' }],
      structuredContent: { health: cachedHealth, state: buildDashboardState(60) },
    };
  }
);

server.registerTool(
  'app_save_api_secret',
  {
    title: '保存用户本机 DeepSeek API 凭证 (BYOK)',
    description: '仅限控制面板写入用户本机 secrets.json (0600)，模型不可见，绝不回传明文。',
    inputSchema: {
      apiKey: z.string().optional().describe('用户自己的 DeepSeek API Key（留空表示不修改已存 Key）'),
      baseUrl: z.string().optional().describe('API Base URL，默认 https://api.deepseek.com'),
      model: z.string().optional().describe('默认模型名，如 deepseek-chat / deepseek-reasoner / deepseek-flash'),
    },
    _meta: APP_ONLY_META,
  },
  async ({ apiKey, baseUrl, model } = {}) => {
    store.saveSecrets({ apiKey, baseUrl, model });
    cachedHealth = await runner.checkHealth();
    return {
      content: [{ type: 'text', text: 'saved' }],
      structuredContent: { state: buildDashboardState(60) },
    };
  }
);

server.registerTool(
  'app_clear_api_secret',
  {
    title: '清除面板中保存的本机 API 凭证',
    description: '删除本机 secrets.json。',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    store.clearSecrets();
    cachedHealth = await runner.checkHealth();
    return {
      content: [{ type: 'text', text: 'cleared' }],
      structuredContent: { state: buildDashboardState(60) },
    };
  }
);

server.registerTool(
  'app_cancel_task',
  {
    title: '取消运行中的子任务',
    description: '终止正在运行的 DeepSeek 子进程。',
    inputSchema: {
      taskId: z.string().min(1),
    },
    _meta: APP_ONLY_META,
  },
  async ({ taskId }) => {
    const res = runner.cancelTask(taskId);
    return {
      content: [{ type: 'text', text: res.message }],
      structuredContent: { ...res, state: buildDashboardState(60) },
    };
  }
);

server.registerTool(
  'app_clear_history',
  {
    title: '清空历史战绩记录',
    description: '清空已结束的任务账本（保留当前运行中的任务）。',
    inputSchema: {},
    _meta: APP_ONLY_META,
  },
  async () => {
    const remaining = store.clearHistory({ keepRunning: true });
    return {
      content: [{ type: 'text', text: `已清理历史记录，保留 ${remaining} 条运行中任务。` }],
      structuredContent: { remaining, state: buildDashboardState(60) },
    };
  }
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error('[gemini-empire] MCP server fatal error:', err);
  process.exit(1);
});
