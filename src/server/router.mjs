import { GEMINI_SUBAGENT_TIERS } from './store.mjs';

/**
 * 猫猫帝国 · Gemini 多智能体路由决策器
 *
 * 权责铁律：
 * 1. 最终代码修改与核心审阅 -> 基米奶君主（主智能体）或其同等级高配模型（inherit）
 * 2. 简单只读调研/检索/建议 -> 优先本家小基米奶（按配置 geminiSubagentTier 选型，默认 Gemini 4 Hydrogen）
 * 3. 省额模式 / 大批量扇出 / 额度受限时 -> 分流给大肥鱼（DeepSeek 只读分析，BYOK 用户自配额度）
 */

function resolveGeminiTier(config, taskKind) {
  const tierId = config?.geminiSubagentTier || 'hydrogen';
  const tier = GEMINI_SUBAGENT_TIERS[tierId] || GEMINI_SUBAGENT_TIERS.hydrogen;
  // 若用户选择默认 hydrogen 且是极简快速查找，仍尊重用户所选档位（不再强行降级为老模型）
  return tier;
}

export function recommendRoute({
  config,
  taskKind = 'read_analyze', // 'quick_lookup' | 'read_analyze' | 'batch_research' | 'code_review_or_edit'
  batchSize = 1,
  quotaPressure = 'normal', // 'normal' | 'high' | 'exhausted'
}) {
  if (taskKind === 'code_review_or_edit') {
    return {
      target: 'monarch_or_peer',
      workerLabel: '基米奶君主 / 同级高配模型 (如 Gemini 4 Neon)',
      recommendedTool: 'main_agent_or_invoke_subagent(Model="inherit")',
      permissionMode: 'full',
      reason: '最终代码修改与审阅由君主本人或同等级模型把关，确保代码质量与上下文一致性。',
    };
  }

  const mode = config.routingMode || 'auto';
  const geminiTier = resolveGeminiTier(config, taskKind);

  if (mode === 'eco_deepseek') {
    return {
      target: 'fat_fish',
      workerLabel: '大肥鱼 (DeepSeek 只读分流)',
      recommendedTool: batchSize > 1 ? 'delegate_deepseek_batch' : 'delegate_deepseek',
      permissionMode: 'read_only',
      reason: '当前处于【省额优先大肥鱼 (eco_deepseek)】模式，只读调研与修改建议优先交由大肥鱼处理，节省本家 Gemini 额度。',
    };
  }

  if (mode === 'gemini_first') {
    if (quotaPressure === 'exhausted') {
      return {
        target: 'fat_fish',
        workerLabel: '大肥鱼 (DeepSeek 兜底)',
        recommendedTool: batchSize > 1 ? 'delegate_deepseek_batch' : 'delegate_deepseek',
        permissionMode: 'read_only',
        reason: '本家额度吃紧/不可用，自动切换大肥鱼执行只读分析兜底。',
      };
    }
    return {
      target: 'little_gemini',
      workerLabel: `小基米奶 (${geminiTier.label})`,
      geminiTier: geminiTier.id,
      recommendedTool: `invoke_subagent(TypeName="research", Model="${geminiTier.invokeModel}")`,
      permissionMode: 'read_only',
      reason: `当前处于【优先本家 (gemini_first)】模式，按您的配置优先派发 ${geminiTier.label} 执行。`,
    };
  }

  // 默认自动均衡模式 (auto)
  if (quotaPressure === 'high' || quotaPressure === 'exhausted') {
    return {
      target: 'fat_fish',
      workerLabel: '大肥鱼 (DeepSeek 分流)',
      recommendedTool: batchSize > 1 ? 'delegate_deepseek_batch' : 'delegate_deepseek',
      permissionMode: 'read_only',
      reason: '当前感知到本家额度压力较高，按 Auto 策略分流给大肥鱼执行只读分析。',
    };
  }

  if (taskKind === 'batch_research' && batchSize >= 4) {
    return {
      target: 'fat_fish',
      workerLabel: '大肥鱼 (DeepSeek 并行扇出)',
      recommendedTool: 'delegate_deepseek_batch',
      permissionMode: 'read_only',
      reason: `大批量并行扇出任务（${batchSize} 项）适合交给大肥鱼并发调研并汇总建议，保护本家额度。`,
    };
  }

  return {
    target: 'little_gemini',
    workerLabel: `小基米奶 (${geminiTier.label})`,
    geminiTier: geminiTier.id,
    recommendedTool: `invoke_subagent(TypeName="research", Model="${geminiTier.invokeModel}")`,
    permissionMode: 'read_only',
    reason: `日常轻量与常规只读调研按配置优先由本家小基米奶（${geminiTier.label}）处理，原生工具联动最佳。`,
  };
}
