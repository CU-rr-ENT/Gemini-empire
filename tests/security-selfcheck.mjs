/**
 * Gemini Empire 插件 · 安全性、BYOK 隔离与自检测试套件
 * 任何用户下载仓库后可直接运行：node tests/security-selfcheck.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const SANDBOX_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'gemini-empire-test-'));

const { Store, maskSecretKey } = await import(
  `file:///${path.join(REPO_ROOT, 'src', 'server', 'store.mjs').replace(/\\/g, '/')}`
);
const { recommendRoute } = await import(
  `file:///${path.join(REPO_ROOT, 'src', 'server', 'router.mjs').replace(/\\/g, '/')}`
);
const { TaskRunner } = await import(
  `file:///${path.join(REPO_ROOT, 'src', 'server', 'runner.mjs').replace(/\\/g, '/')}`
);
const { buildContextWithFiles, validateApiBaseUrl } = await import(
  `file:///${path.join(REPO_ROOT, 'src', 'server', 'adapters', 'deepseek-api.mjs').replace(/\\/g, '/')}`
);

const results = [];

async function runCase(id, title, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    results.push({ id, title, passed: true, durationMs: Date.now() - t0, detail });
    console.log(`✅ [${id}] ${title} (${Date.now() - t0}ms) -> ${detail}`);
  } catch (err) {
    results.push({ id, title, passed: false, durationMs: Date.now() - t0, error: err?.message || String(err) });
    console.error(`❌ [${id}] ${title} FAILED:`, err?.message || err);
  }
}

await runCase('SEC-01', '默认关闭安全锁时 fail-closed 拦截受控编辑越权', async () => {
  const store = new Store(path.join(SANDBOX_DATA, 's1'));
  const runner = new TaskRunner(store);
  let blocked = false;
  try {
    await runner.runDeepSeekTask({
      title: '越权测试',
      prompt: '尝试改文件',
      permissionMode: 'controlled_edit',
    });
  } catch (err) {
    blocked = /安全策略限制/.test(err.message);
  }
  assert.equal(blocked, true);
  return 'allowControlledEdit=false 拦截生效';
});

await runCase('SEC-02', '省额与高压力下修改/审阅仍 100% 锁归基米奶君主同级', async () => {
  const store = new Store(path.join(SANDBOX_DATA, 's2'));
  const ecoCfg = store.updateConfig({ routingMode: 'eco_deepseek' });
  const editRec = recommendRoute({ config: ecoCfg, taskKind: 'code_review_or_edit', quotaPressure: 'exhausted' });
  const readRec = recommendRoute({ config: ecoCfg, taskKind: 'read_analyze', quotaPressure: 'normal' });
  assert.equal(editRec.target, 'monarch_or_peer');
  assert.equal(readRec.target, 'fat_fish');
  return '权责边界路由铁律验证通过';
});

await runCase('SEC-03', '损坏 JSON 配置自动备份原文件并回退安全默认值', async () => {
  const dir = path.join(SANDBOX_DATA, 's3');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'config.json'), '{broken: !!!', 'utf8');
  const store = new Store(dir);
  const cfg = store.getConfig();
  assert.equal(cfg.routingMode, 'auto');
  assert.equal(cfg.allowControlledEdit, false);
  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('config.json.corrupt-'));
  assert.ok(backups.length >= 1);
  return `已备份损坏文件 ${backups[0]} 并安全回退`;
});

await runCase('SEC-04', '手工篡改越界配置参数加载期自动规范化夹紧', async () => {
  const dir = path.join(SANDBOX_DATA, 's4');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'config.json'),
    JSON.stringify({ routingMode: 'invalid', deepseekEngine: 'bad', maxConcurrency: 999, taskTimeoutMs: 5, maxTurns: 99 }),
    'utf8'
  );
  const store = new Store(dir);
  const cfg = store.loadConfig();
  assert.equal(cfg.routingMode, 'auto');
  assert.equal(cfg.deepseekEngine, 'deepseek-api');
  assert.equal(cfg.maxConcurrency, 8);
  assert.equal(cfg.taskTimeoutMs, 15000);
  assert.equal(cfg.maxTurns, 20);
  return '非法模式与越界参数均已夹紧';
});

await runCase('SEC-05', 'BYOK 本机凭证脱敏掩码与独立清除机制', async () => {
  const store = new Store(path.join(SANDBOX_DATA, 's5'));
  const saved = store.saveSecrets({
    apiKey: 'sk-test-fake-1234567890abcd',
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-chat',
  });
  assert.equal(saved.hasSavedKey, true);
  assert.equal(saved.maskedKey, maskSecretKey('sk-test-fake-1234567890abcd'));
  assert.ok(!saved.maskedKey.includes('1234567890'), '掩码泄露了中间字符');
  const cleared = store.clearSecrets();
  assert.equal(cleared.hasSavedKey, false);
  return `脱敏掩码 ${saved.maskedKey} 校验与安全清除通过`;
});

await runCase('SEC-06', '零依赖发布产物存在性校验（mcp-server.mjs & dashboard.html）', async () => {
  const srv = path.join(REPO_ROOT, 'server', 'mcp-server.mjs');
  const ui = path.join(REPO_ROOT, 'ui', 'dist', 'dashboard.html');
  assert.ok(fs.existsSync(srv) && fs.statSync(srv).size > 10000, '缺少构建后的 server/mcp-server.mjs');
  assert.ok(fs.existsSync(ui) && fs.statSync(ui).size > 50000, '缺少构建后的 ui/dist/dashboard.html');
  return `零依赖产物就绪 (server ${(fs.statSync(srv).size / 1024).toFixed(0)}KB, ui ${(fs.statSync(ui).size / 1024).toFixed(0)}KB)`;
});

await runCase('SEC-07', '防目录穿越、强制 HTTPS 传输与本家 Gemini 档位合法校验', async () => {
  // 1) 目录穿越防护
  const ctxText = buildContextWithFiles('test', REPO_ROOT, ['../../Windows/win.ini', 'plugin.json']);
  assert.match(ctxText, /安全拦截：拒绝越界读取工作区外文件/);
  assert.match(ctxText, /"name": "gemini-empire"/);

  // 2) 非 localhost 禁止 http 明文发 Key
  let httpBlocked = false;
  try {
    validateApiBaseUrl('http://api.deepseek.com');
  } catch (err) {
    httpBlocked = /安全策略拦截/.test(err.message);
  }
  assert.equal(httpBlocked, true);
  assert.equal(validateApiBaseUrl('http://127.0.0.1:8080/'), 'http://127.0.0.1:8080');
  assert.equal(validateApiBaseUrl('https://api.deepseek.com/'), 'https://api.deepseek.com');

  // 3) 本家 Gemini 档位配置校验
  const store = new Store(path.join(SANDBOX_DATA, 's7'));
  const cfg1 = store.updateConfig({ geminiSubagentTier: 'pro' });
  assert.equal(cfg1.geminiSubagentTier, 'pro');
  const cfg2 = store.updateConfig({ geminiSubagentTier: 'unknown_tier' });
  assert.equal(cfg2.geminiSubagentTier, 'pro');
  return '越界文件已拦截、非本地 http 已封禁、Gemini 档位校验通过';
});

fs.rmSync(SANDBOX_DATA, { recursive: true, force: true });

const failed = results.filter((r) => !r.passed).length;
console.log(`\n📊 自检完成：${results.length - failed}/${results.length} 通过`);
if (failed > 0) process.exit(1);
