<div align="center">

<img src="./assets/logo.png" alt="Gemini Empire Logo" width="112" height="112" />

# 👑 Gemini Empire (猫猫帝国)

**Multi-Agent Routing & Orchestration Plugin for Google Antigravity**

*Flagship Gemini Monarch oversees final reviews & edits · Lightweight Gemini handles daily lookups · DeepSeek (BYOK) offloads batch read-only analysis*

[中文文档](./README.md) · [English](./README.en.md)

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-339933.svg)](https://nodejs.org/)
[![Zero Runtime Deps](https://img.shields.io/badge/Runtime%20Deps-Zero%20(Pre--bundled)-8b5cf6.svg)](#-installation-zero-npm-install)
[![BYOK Only](https://img.shields.io/badge/External%20API-BYOK%20Only-f59e0b.svg)](#️-important-byok-bring-your-own-key)

</div>

---

<p align="center">
  <img src="./docs/screenshots/hero-stage.png" alt="Gemini Empire Overview" width="88%" />
</p>

## ✨ Highlights

- **Gemini-First Tiered Routing**: Keeps your flagship Gemini model focused on architecture, reviews, and actual code edits; routes quick read-only tasks to native lightweight Gemini subagents (`flash` / `flash_lite`) by default.
- **On-Demand DeepSeek Offloading (BYOK)**: Seamlessly delegates large fan-out batches (≥ 4 tasks) or quota-saving analysis (`eco_deepseek` mode) to DeepSeek with three interchangeable engines:
  - `deepseek-api` (default): Zero-dependency HTTPS direct call supporting both OpenAI-compatible (`https://api.deepseek.com`) and Anthropic-compatible (`/anthropic`) endpoints.
  - `claude-cli`: Multi-turn read-only codebase exploration via your local Claude Code CLI under strict `plan` + tool whitelist/blacklist sandboxing.
  - `dsh`: Headless execution via DeepSeek Harness CLI (`dsh headless`).
- **Strict Read-Only Safety Guardrails**: External subagents default to `read_only` (returning structured suggestions only). Final review and code edits always stay with the main agent or an equal-tier (`inherit`) model.
- **Native Antigravity MCP App Dashboard**: Opens directly in the Auxiliary Side Pane (`aux_pane`) or Global Sidebar (`global`) with dynamic chibi character expressions, one-click routing mode switching, unified Gemini vs. DeepSeek telemetry, task cancellation, and local BYOK credential management.

---

## ⚠️ Important: BYOK (Bring Your Own Key)

- **No API keys or shared quotas are bundled with this plugin.**
- Native Gemini subagents use your own Antigravity session quota.
- External DeepSeek offloading requires **your own DeepSeek API key** (or your own local `claude` CLI / `dsh` setup). All usage and billing belong strictly to your own account.
- Keys saved via the dashboard are stored **locally only** in `${PLUGIN_DATA}/secrets.json` (mode `0600`), hidden from the LLM via MCP App `visibility: ["app"]`, and masked in UI (`sk-****xxxx`).

---

## 📦 Installation (Zero `npm install`)

Both the MCP server (`server/mcp-server.mjs`) and the MCP App dashboard (`ui/dist/dashboard.html`) are pre-bundled as self-contained artifacts. Only **Node.js ≥ 20** is required.

### Option 1: Install via AGY Market (Recommended)
Open **AGY Market** in Antigravity → click **Add URL** → paste:
```text
https://github.com/CU-rr-ENT/Gemini-empire
```
Or via CLI:
```bash
npx --yes github:azwosile/agy-market add https://github.com/CU-rr-ENT/Gemini-empire
```

### Option 2: Manual `git clone`
```bash
# Windows (PowerShell)
git clone https://github.com/CU-rr-ENT/Gemini-empire.git "$env:USERPROFILE\.gemini\config\plugins\gemini-empire"

# macOS / Linux
git clone https://github.com/CU-rr-ENT/Gemini-empire.git ~/.gemini/config/plugins/gemini-empire
```

---

## 🔑 Quick Setup for DeepSeek Offloading

1. Open **Cat Empire Console** from Antigravity's right `+` menu / left sidebar (or ask the agent: `Open the Gemini Empire dashboard`).
2. Expand **🔑 My DeepSeek API Credentials (BYOK)** and paste your own DeepSeek API key (`sk-...`).
3. Click **Save & Check Health**. Alternatively, set `DEEPSEEK_API_KEY` or `GEMINI_EMPIRE_DEEPSEEK_API_KEY` in your environment.

---

## 🧪 Self-Check & Development

```bash
# Run built-in security, BYOK masking & self-healing tests (zero dependencies needed)
node tests/security-selfcheck.mjs

# Rebuild single-file server & UI bundles after edits
npm install
npm run build
```

## 📄 License

[MIT](./LICENSE)
