import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const pluginRoot = path.resolve(__dirname, '..');

// 1. 构建单文件零依赖 MCP Server: server/mcp-server.mjs
// 这样通过 GitHub / AGY Market 安装的用户无需运行 npm install 即可开箱即用
fs.mkdirSync(path.join(pluginRoot, 'server'), { recursive: true });
const serverOut = path.join(pluginRoot, 'server', 'mcp-server.mjs');
await esbuild.build({
  entryPoints: [path.join(pluginRoot, 'src', 'server', 'index.mjs')],
  outfile: serverOut,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: ['node20'],
  banner: {
    js: 'import { createRequire as __gemEmpireCreateRequire } from "node:module"; const require = __gemEmpireCreateRequire(import.meta.url);',
  },
});
console.log(
  `[gemini-empire] Built zero-dep MCP server: ${serverOut} (${(fs.statSync(serverOut).size / 1024).toFixed(1)} KB)`
);

// 2. 构建单文件 MCP App 控制面板: ui/dist/dashboard.html（内联 6 张透明 Q 版 WebP）
const srcDir = path.join(pluginRoot, 'ui', 'src');
const distDir = path.join(pluginRoot, 'ui', 'dist');
const avatarsDir = path.join(pluginRoot, 'assets', 'avatars');
fs.mkdirSync(distDir, { recursive: true });

const avatars = {};
if (fs.existsSync(avatarsDir)) {
  for (const file of fs.readdirSync(avatarsDir)) {
    const ext = path.extname(file).toLowerCase();
    if (ext !== '.webp' && ext !== '.png') continue;
    const key = path.basename(file, ext);
    const mime = ext === '.webp' ? 'image/webp' : 'image/png';
    const b64 = fs.readFileSync(path.join(avatarsDir, file)).toString('base64');
    avatars[key] = `data:${mime};base64,${b64}`;
  }
}

const jsResult = await esbuild.build({
  entryPoints: [path.join(srcDir, 'dashboard.js')],
  bundle: true,
  format: 'esm',
  minify: true,
  write: false,
  target: ['es2022'],
  define: {
    __GEMINI_EMPIRE_AVATARS__: JSON.stringify(avatars),
  },
});

const bundledJs = jsResult.outputFiles[0].text;
const cssText = fs.readFileSync(path.join(srcDir, 'dashboard.css'), 'utf8');

const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>猫猫帝国 · Gemini 多智能体控制台</title>
  <style>${cssText}</style>
</head>
<body>
  <div id="app"></div>
  <script type="module">${bundledJs}</script>
</body>
</html>
`;

const uiOut = path.join(distDir, 'dashboard.html');
fs.writeFileSync(uiOut, html, 'utf8');
console.log(
  `[gemini-empire] Built single-file MCP App: ${uiOut} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB, ${Object.keys(avatars).length} avatars inlined)`
);
