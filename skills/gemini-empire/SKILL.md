---
name: gemini-empire
description: 猫猫帝国（Gemini Empire）分级调度与任务分发技能：根据任务体量与风险，在主模型直出、本家小基米奶（Gemini 4 档可切，支持重度调研、长 PDF/论文/长内容提取以及局部代码修改与测试反馈）与外部大肥鱼（DeepSeek BYOK 直连 API / Claude CLI / dsh）之间智能分流，保护高配主上下文、批量并行分析与可视化控制台管理。
---

# 猫猫帝国 · 分级调度与任务分发指南 (`gemini-empire`)

本插件以 **「先判体量与风险（极小活主模型直出，重度调研/长 PDF 论文提取/局部改测分级分发）→ 本家小基米奶冲锋 → 外部大肥鱼只读并行分流 → 基米奶君主终审把关」** 为核心工作流。

## 一、成员与权责分工

| 角色 | 底层模型 / 通道 | 核心职责 | 权限边界 |
| :--- | :--- | :--- | :--- |
| **👑 基米奶君主** | 主智能体 / `invoke_subagent(Model="inherit")` | 架构拆解、复杂高风险改动、极简小活直出与最终把关 | 完整读写权限 |
| **🐾 小基米奶** | 本家 4 个实测档位（默认 `Gemini 4 Hydrogen High`） | 跨模块只读调研 / 长 PDF 与论文要点提取（`research`）+ 明确边界的局部修改与测试反馈（`self`） | 只读 / 局部受控改测 |
| **🐋 DS 娘大肥鱼** | `gemini-empire` MCP (`delegate_deepseek` / `delegate_deepseek_batch`) | 省额模式、4 项以上大批量并行扇出、深度只读审计与呈报修改建议 | **默认严格只读**（面板可按需解锁受控编辑） |

## 二、纯 BYOK 凭证配置

本插件**不含任何内置/公共 API 额度**，也不会静默读取 `~/.claude/settings.json` 等其他工具密钥。启用外部 DeepSeek（大肥鱼）分流需自行配置凭证：
1. 调用 `open_router_dashboard({})` 打开右侧控制面板；
2. 点击右上角 **「🔑 配置 API」**，填入用户自己的 DeepSeek API Key（兼容 `https://api.deepseek.com` OpenAI 与 `/anthropic` 端点）；
3. 凭证以 `0600` 权限仅保存在本机插件数据目录 `secrets.json`，**大模型不可见**，面板仅回显脱敏掩码 `sk-****`；也可切换至本地已配好的 `claude-cli` 或 `dsh`。

## 三、标准分发流程

1. **前置体量判断**：简单问答或仅读改 1~2 个小文件直接由主模型处理；跨 ≥ 3 个文件重度调研、长 PDF/论文/多案例整理、批量审计或明确边界的局部修改与测试闭环则触发分发。
2. **查看路由策略**：按需调用 `router_get_status(taskKind, batchSize, quotaPressure)` 获取当前模式（`auto` / `gemini_first` / `eco_deepseek`）与建议通道。
3. **派发给本家小基米奶**：
   - 只读调研 / 长文档提取：`invoke_subagent(TypeName="research", Model="flash")`；
   - 局部修改与测试反馈：`invoke_subagent(TypeName="self", Model="flash")`；
   - 同轮并行调用 `record_gemini_subagent` 记账，完成时在 `summary` 中填写简明核心结论或测试结果（不要只写“已回复给主模型”）。
4. **派发给大肥鱼（DeepSeek）**：
   - 单任务：`delegate_deepseek({ title, prompt, cwd, files })`（走 `deepseek-api` 时传入 `files` 清单可秒级直连审阅）。
   - 批量扇出：`delegate_deepseek_batch({ tasks: [...], cwd, concurrency })`。
5. **君主终审与把关**：收到子智能体回报的摘要或局部改动与测试报告后，由主智能体复核关键逻辑并完成最终交付。
