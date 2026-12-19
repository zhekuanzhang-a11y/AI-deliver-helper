import crypto from 'crypto';
import { buildMessages, sanitizeResult, buildRankMessages, sanitizeRankResult } from './context.js';

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 200 * 1024) {
        reject(new Error('payload_too_large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new Error('invalid_json'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, data) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(data));
}

function stripFences(text) {
  if (typeof text !== 'string') return '';
  let t = text.trim();
  t = t.replace(/^```(?:json)?\s*/i, '').replace(/```$/, '').trim();
  if (t.startsWith('{')) return t;
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  return start !== -1 && end > start ? t.slice(start, end + 1) : t;
}

export function createLLMHandler({ apiKey, baseUrl, model }) {
  const sessionId = crypto.randomUUID();

  async function handleInterpret(req, res) {
    let payload;
    try {
      payload = await readJson(req);
    } catch {
      return send(res, 400, { ok: false, error: 'bad_request' });
    }
    if (!apiKey) return send(res, 503, { ok: false, error: 'not_configured' });
    if (!payload || typeof payload.query !== 'string' || !payload.query.trim()) {
      return send(res, 400, { ok: false, error: 'empty_query' });
    }

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-opencode-session': sessionId,
        },
        body: JSON.stringify({
          model,
          messages: buildMessages(payload),
          temperature: 0,
          max_tokens: 500,
          reasoning_effort: 'none',
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });
      const text = await upstream.text();
      if (!upstream.ok) {
        return send(res, 200, {
          ok: false,
          source: 'fallback',
          error: `upstream_${upstream.status}`,
          latencyMs: Date.now() - started,
        });
      }
      const json = JSON.parse(text);
      const msg = json.choices?.[0]?.message || {};
      const content = msg.content || msg.reasoning_content || '';
      let parsed;
      try {
        parsed = JSON.parse(stripFences(content));
      } catch {
        return send(res, 200, {
          ok: false,
          source: 'fallback',
          error: 'invalid_model_json',
          latencyMs: Date.now() - started,
        });
      }
      const result = sanitizeResult(parsed);
      if (!result) {
        return send(res, 200, {
          ok: false,
          source: 'fallback',
          error: 'sanitize_failed',
          latencyMs: Date.now() - started,
        });
      }
      return send(res, 200, {
        ok: true,
        source: 'llm',
        model,
        latencyMs: Date.now() - started,
        result,
      });
    } catch (err) {
      return send(res, 200, {
        ok: false,
        source: 'fallback',
        error: err?.name === 'AbortError' ? 'llm_timeout' : 'llm_error',
        latencyMs: Date.now() - started,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async function handleRank(req, res) {
    let payload;
    try {
      payload = await readJson(req);
    } catch {
      return send(res, 400, { ok: false, error: 'bad_request' });
    }
    if (!apiKey) return send(res, 503, { ok: false, error: 'not_configured' });
    const candidates = Array.isArray(payload?.candidates) ? payload.candidates.slice(0, 20) : [];
    if (!candidates.length) return send(res, 400, { ok: false, error: 'empty_candidates' });

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const upstream = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          'x-opencode-session': sessionId,
        },
        body: JSON.stringify({
          model,
          messages: buildRankMessages({ ...payload, candidates }),
          temperature: 0,
          max_tokens: 700,
          reasoning_effort: 'none',
          response_format: { type: 'json_object' },
        }),
        signal: controller.signal,
      });
      const text = await upstream.text();
      if (!upstream.ok) {
        return send(res, 200, { ok: false, source: 'local', error: `upstream_${upstream.status}`, latencyMs: Date.now() - started });
      }
      const json = JSON.parse(text);
      const msg = json.choices?.[0]?.message || {};
      const content = msg.content || msg.reasoning_content || '';
      let parsed;
      try {
        parsed = JSON.parse(stripFences(content));
      } catch {
        return send(res, 200, { ok: false, source: 'local', error: 'invalid_model_json', latencyMs: Date.now() - started });
      }
      const scores = sanitizeRankResult(parsed, candidates);
      if (!scores.length) {
        return send(res, 200, { ok: false, source: 'local', error: 'empty_scores', latencyMs: Date.now() - started });
      }
      return send(res, 200, { ok: true, source: 'llm', model, latencyMs: Date.now() - started, scores });
    } catch (err) {
      return send(res, 200, {
        ok: false,
        source: 'local',
        error: err?.name === 'AbortError' ? 'llm_timeout' : 'llm_error',
        latencyMs: Date.now() - started,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  // ---- 流式思考过程：SSE 转发上游 token，结束后返回校验后的结构化结果 ----
  function startSSE(res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
  }

  function sseWrite(res, obj) {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  }

  async function streamUpstream(messages, { maxTokens, onToken, signal }) {
    const up = await fetch(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'x-opencode-session': sessionId,
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0,
        max_tokens: maxTokens,
        reasoning_effort: 'none',
        response_format: { type: 'json_object' },
        stream: true,
      }),
      signal,
    });
    if (!up.ok || !up.body) throw new Error(`upstream_${up.status}`);
    const reader = up.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let content = '';
    const consume = (chunk) => {
      for (const line of chunk.split(/\r?\n/)) {
        const t = line.trim();
        if (!t.startsWith('data:')) continue;
        const data = t.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        try {
          const j = JSON.parse(data);
          const delta = j.choices?.[0]?.delta?.content || '';
          if (delta) {
            content += delta;
            onToken(delta);
          }
        } catch {
          // ignore
        }
      }
    };
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let match = buf.match(/\r?\n\r?\n/);
      while (match) {
        const chunk = buf.slice(0, match.index);
        buf = buf.slice(match.index + match[0].length);
        consume(chunk);
        match = buf.match(/\r?\n\r?\n/);
      }
    }
    if (buf.trim()) consume(buf);
    return content;
  }

  async function handleStream(req, res, kind) {
    let payload;
    try {
      payload = await readJson(req);
    } catch {
      return send(res, 400, { ok: false, error: 'bad_request' });
    }
    if (!apiKey) return send(res, 503, { ok: false, error: 'not_configured' });
    if (kind === 'interpret' && (!payload || typeof payload.query !== 'string' || !payload.query.trim())) {
      return send(res, 400, { ok: false, error: 'empty_query' });
    }
    const candidates = kind === 'rank' ? (Array.isArray(payload?.candidates) ? payload.candidates.slice(0, 20) : []) : null;
    if (kind === 'rank' && !candidates.length) return send(res, 400, { ok: false, error: 'empty_candidates' });

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    startSSE(res);
    try {
      const messages = kind === 'rank' ? buildRankMessages({ ...payload, candidates }) : buildMessages(payload);
      const content = await streamUpstream(messages, {
        maxTokens: kind === 'rank' ? 700 : 500,
        onToken: (delta) => sseWrite(res, { type: 'token', content: delta }),
        signal: controller.signal,
      });
      let parsed;
      try {
        parsed = JSON.parse(stripFences(content));
      } catch {
        sseWrite(res, { type: 'error', ok: false, source: 'fallback', error: 'invalid_model_json', latencyMs: Date.now() - started });
        return res.end();
      }
      if (kind === 'rank') {
        const scores = sanitizeRankResult(parsed, candidates);
        if (!scores.length) {
          sseWrite(res, { type: 'error', ok: false, source: 'local', error: 'empty_scores', latencyMs: Date.now() - started });
        } else {
          sseWrite(res, { type: 'result', ok: true, source: 'llm', model, latencyMs: Date.now() - started, scores });
        }
      } else {
        const result = sanitizeResult(parsed);
        if (!result) {
          sseWrite(res, { type: 'error', ok: false, source: 'fallback', error: 'sanitize_failed', latencyMs: Date.now() - started });
        } else {
          sseWrite(res, { type: 'result', ok: true, source: 'llm', model, latencyMs: Date.now() - started, result });
        }
      }
    } catch (err) {
      sseWrite(res, {
        type: 'error',
        ok: false,
        source: 'fallback',
        error: err?.name === 'AbortError' ? 'llm_timeout' : 'llm_error',
        latencyMs: Date.now() - started,
      });
    } finally {
      clearTimeout(timer);
      if (!res.writableEnded) res.end();
    }
  }

  return function middleware(req, res, next) {
    const url = (req.url || '').split('?')[0];
    if (req.method === 'GET' && (url === '/health' || url === '/api/health' || url === '/')) {
      return send(res, 200, {
        ok: true,
        configured: Boolean(apiKey),
        model,
        baseUrl,
      });
    }
    if (req.method === 'POST' && (url === '/interpret/stream' || url === '/api/interpret/stream')) {
      return handleStream(req, res, 'interpret');
    }
    if (req.method === 'POST' && (url === '/rank/stream' || url === '/api/rank/stream')) {
      return handleStream(req, res, 'rank');
    }
    if (req.method === 'POST' && (url === '/interpret' || url === '/api/interpret' || url === '/')) {
      return handleInterpret(req, res);
    }
    if (req.method === 'POST' && (url === '/rank' || url === '/api/rank')) {
      return handleRank(req, res);
    }
    return next();
  };
}

export function llmProxyPlugin(options) {
  const middleware = createLLMHandler(options);
  return {
    name: 'lunch-llm-proxy',
    configureServer(server) {
      server.middlewares.use('/api', middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api', middleware);
    },
  };
}
