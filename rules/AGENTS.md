# 猫猫帝国 · Gemini 多智能体自动分级协作规则 (Gemini Empire)

本插件启用期间，主智能体（基米奶君主）在执行开发、调研与分析任务时**主动应用**以下分级协作流程（无需用户每次提醒，自动触发）：

## 1. 自动触发条件（何时必须优先考虑派发子智能体）
遇到以下任意只读/前序探索场景，**主动拆分并派发给子智能体**，不要由高配主模型独自顺序读取大量文件：
- 需要同时阅读/对比 **≥ 2 个源码文件、模块目录或配置文件**；
- 需要做**代码库架构摸底、依赖排查、文档要点汇总、报错日志定位、代码审查/重构建议**；
- 用户要求节省高配额度、批量并行分析或显式提及「小基米奶 / 大肥鱼 / DeepSeek / 猫猫帝国」。

*(注：单句简单问答或只读 1 个极小文件时直接处理即可，避免过度派发。)*

## 2. 自动路由与派发闭环（先查路由 → 派发 → 同步账本）
1. **决策路由**：开始多文件调研或批量任务前，先调用 `router_get_status(taskKind, batchSize)` 获取当前路由模式（`auto` / `gemini_first` / `eco_deepseek`）与建议引擎。
2. **本家小基米奶优先（Gemini 轻量档）**：
   - 路由指向 `little_gemini` 时，使用 `invoke_subagent(TypeName="research", Model="flash")`（极简查找可用 `flash_lite`）。
   - **实时面板联动**：派发前先调用 `record_gemini_subagent(..., status="running")` 获取 `taskId`，子智能体返回后再用同一 `taskId` 更新为 `status="completed"`，使控制面板实时展示动态工作状态。
3. **按需分流大肥鱼（DeepSeek · BYOK）**：
   - 当模式为 `eco_deepseek`、并行任务 ≥ 4 项、本家额度吃紧或用户点名时，自动调用 `delegate_deepseek`（单任务，走 `deepseek-api` 时尽量传入 `files` 路径清单提速）或 `delegate_deepseek_batch`（多任务并发扇出）。
   - 若外部 DeepSeek 返回未配置 BYOK Key 或报错，平滑自动回退至本家小基米奶 `invoke_subagent(Model="flash")`，并简要提醒用户可在控制面板填入自己的 API Key。

## 3. 严守改写权责铁律
- **最终审阅、架构拍板与正式代码修改**，在任何模式下均由**主智能体本人**或同等级高配模型（`invoke_subagent(..., Model="inherit")`）完成。
- 不将正式代码编辑默认外包给只读子智能体；拿回小基米奶/大肥鱼的修改建议后，由主智能体复核并落盘。

## 4. 控制台交互
- 当用户想看实时战绩、切换模式、测活通道或填写自己的 DeepSeek API Key 时，调用 `open_router_dashboard`。
