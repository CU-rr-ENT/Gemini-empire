---
name: gemini-empire
description: 猫猫帝国（Gemini Empire）多智能体协作技能：在主智能体（基米奶君主）、本家轻量 Gemini（小基米奶）与外部 DeepSeek（大肥鱼，BYOK 自配 API / Claude CLI / dsh）之间进行分级派发、并行扇出只读调研、模式切换与可视化控制台管理。当用户要求分派子智能体、用大肥鱼省额调研、批量并行分析文件或打开猫猫帝国控制面板时使用。
---

# 猫猫帝国 · Gemini 多智能体协作指南 (`gemini-empire`)

本插件以 **「基米奶君主（主智能体/高配模型）统筹全局 → 小基米奶（本家 Gemini）优先冲锋 → 大肥鱼（DeepSeek，用户自配凭证）只读呈报建议」** 为核心工作流。

## 一、成员与权责分工

| 角色 | 底层模型 / 通道 | 核心职责 | 权限边界 |
| :--- | :--- | :--- | :--- |
| **👑 基米奶君主** | 主智能体 / `invoke_subagent(Model="inherit")` | 任务拆解、最终审阅、正式代码修改与验收 | 完整读写权限 |
| **🐾 小基米奶** | `invoke_subagent(TypeName="research", Model="flash" \| "flash_lite")` | 日常快速检索、单模块阅读、轻量信息汇总（**默认首选**） | 只读 / 沙箱 |
| **🐋 DS 娘大肥鱼** | `gemini-empire` MCP (`delegate_deepseek` / `delegate_deepseek_batch`) | 省额模式、大批量并行扇出、深度只读阅读与修改建议呈报 | **默认严格只读**（物理禁止写文件与 Shell） |

## 二、首次使用与 BYOK 凭证配置

本插件**不内置任何公共 API Key**。如需启用外部 DeepSeek（大肥鱼）分流，用户需自行提供凭证（消耗计入用户本人账号）：
1. 调用 `open_router_dashboard({})` 打开右侧控制面板；
2. 展开 **「🔑 我的 DeepSeek API 凭证 (BYOK)」**，填入用户自己的 DeepSeek API Key（默认兼容 `https://api.deepseek.com` OpenAI 格式与 `https://api.deepseek.com/anthropic` 格式）；
3. 凭证以 `0600` 权限仅保存在用户本机插件数据目录，**不会暴露给大模型上下文**；也可选择切换至用户本地已配好的 `claude-cli` 或 `dsh`。

## 三、标准调度流程

1. **查看路由策略**：调用 `router_get_status(taskKind, batchSize, quotaPressure)` 获取当前模式（`auto` / `gemini_first` / `eco_deepseek`）与建议引擎。
2. **派发给本家小基米奶**：使用 `invoke_subagent(TypeName="research", Model="flash")`（常规推荐）或 `Model="flash_lite"`（极简查找），结束后调用 `record_gemini_subagent` 记账。
3. **派发给大肥鱼（DeepSeek）**：
   - 单任务：`delegate_deepseek({ title, prompt, cwd, files })`（使用 `deepseek-api` 直连通道时建议通过 `files` 传入需要审阅的文件路径，响应极快）。
   - 多文件并行扇出：`delegate_deepseek_batch({ tasks: [...], cwd, concurrency })`。
4. **君主审阅与落盘**：收到子智能体汇报后，由主智能体亲自核对关键代码并执行正式修改（或在大型重构时委派 `Model="inherit"` 复核）。
