import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { createLLMHandler } from './llmProxy.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.join(root, 'build');

// 本地直接 `npm start` 时读取 .env；部署平台优先使用平台注入的环境变量
function loadDotEnv() {
  const envPath = path.join(root, '.env');
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    const key = m[1];
    if (process.env[key] !== undefined) continue;
    let value = m[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}
loadDotEnv();

const port = Number(process.env.PORT || 8080);
const apiHandler = createLLMHandler({
  apiKey: process.env.OPENCODE_API_KEY || process.env.DEEPSEEK_API_KEY || '',
  baseUrl: process.env.LLM_BASE_URL || 'https://opencode.ai/inference/go/openai/v1',
  model: process.env.LLM_MODEL || 'deepseek-v4.1-flash-fast',
});

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');

  // /api/* → LLM 服务端代理（密钥只在服务端）
  if (url.pathname.startsWith('/api/')) {
    req.url = url.pathname.slice(4) + url.search;
    return apiHandler(req, res, () => sendJson(res, 404, { ok: false, error: 'not_found' }));
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
  }

  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/intro' || pathname === '/intro/') pathname = '/intro.html';
  if (pathname === '/') pathname = '/index.html';

  const filePath = path.normalize(path.join(buildDir, pathname));
  if (!filePath.startsWith(buildDir + path.sep)) {
    res.statusCode = 403;
    return res.end('Forbidden');
  }

  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.statusCode = 404;
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      return res.end('Not found');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.statusCode = 200;
    res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Cache-Control',
      pathname.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
    );
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
});

server.listen(port, '0.0.0.0', () => {
  console.log(`▶ lunch-helper running at http://localhost:${port}/`);
  console.log(`  Product intro: http://localhost:${port}/intro.html`);
  console.log(`  Configured: ${Boolean(process.env.OPENCODE_API_KEY || process.env.DEEPSEEK_API_KEY)}`);
});
