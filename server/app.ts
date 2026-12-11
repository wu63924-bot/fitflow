import { createServer } from 'node:http';
import type { IncomingMessage } from 'node:http';
import type { ApiConfig } from './config.ts';
import { ApiError } from './errors.ts';
import { maxImageBytes, validateImage } from './image.ts';
import { recognizeWithQwen } from './qwenVisionClient.ts';
import { clientKey, RateLimiter } from './rateLimiter.ts';
import { isAuthorized } from './auth.ts';

const allowedOrigins = new Set([
  'https://wu63924-bot.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
export function isAllowedOrigin(origin: string) { return allowedOrigins.has(origin); }
async function readForm(req: IncomingMessage) {
  const type = req.headers['content-type'] || '';
  if (!type.startsWith('multipart/form-data;')) throw new ApiError('INVALID_IMAGE');
  const limit = maxImageBytes + 16384;
  if (Number(req.headers['content-length']) > limit) { req.resume(); throw new ApiError('IMAGE_TOO_LARGE'); }
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes: Buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > limit) { req.resume(); throw new ApiError('IMAGE_TOO_LARGE'); }
    chunks.push(bytes);
  }
  try { return await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': type } }).formData(); }
  catch { throw new ApiError('INVALID_IMAGE'); }
}
export function createApiServer(config: ApiConfig, request: typeof fetch = fetch, log: (entry: object) => void = entry => console.info(JSON.stringify(entry))) {
  const limiter = new RateLimiter(config.rateLimitMax ?? 6, config.rateLimitWindowMs ?? 60000);
  let active = 0;
  const server = createServer(async (req, res) => {
    const started = Date.now();
    const controller = new AbortController();
    res.on('close', () => { if (!res.writableEnded) controller.abort(); });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Vary', 'Origin');
    const origin = req.headers.origin;
    if (origin && !isAllowedOrigin(origin)) { res.writeHead(403).end(); return; }
    if (origin) res.setHeader('Access-Control-Allow-Origin', origin);
    if (req.method === 'OPTIONS') { res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS'); res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-access-password'); res.writeHead(204).end(); return; }
    if (req.url === '/health' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, service: 'fitflow-ai' }));
      return;
    }
    if (req.url !== '/api/food-recognition') { res.writeHead(404).end(); return; }
    if (req.method !== 'POST') { res.setHeader('Allow', 'POST'); res.writeHead(405).end(); return; }
    let status = 200;
    let code = 'OK';
    let foodCount = 0;
    let aiDurationMs = 0;
    try {
      // Checked before the body is read: an unauthenticated caller should not make the server
      // parse a multipart image, and it should not burn the caller's rate-limit budget either —
      // the limiter is only consulted once the password is known to be right.
      if (!isAuthorized(req.headers['x-access-password'], config.accessPassword)) { req.resume(); throw new ApiError('UNAUTHORIZED'); }
      if (!limiter.allow(clientKey(req.headers['x-forwarded-for']))) { req.resume(); throw new ApiError('RATE_LIMITED'); }
      const form = await readForm(req);
      if (form.getAll('image').length !== 1) throw new ApiError('INVALID_IMAGE');
      const image = await validateImage(form.get('image'));
      const hint = form.get('hint');
      if (hint !== null && (typeof hint !== 'string' || hint.length > 500)) throw new ApiError('INVALID_IMAGE');
      const aiStart = Date.now();
      let result;
      if (active >= (config.maxConcurrent ?? 2)) throw new ApiError('BUSY');
      controller.signal.throwIfAborted();
      active++;
      try { result = await recognizeWithQwen(image, typeof hint === 'string' ? hint.trim() : '', config, controller.signal, request); }
      finally { active--; aiDurationMs = Date.now() - aiStart; }
      foodCount = result.foods.length;
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.end(JSON.stringify(result));
    } catch (reason) {
      const error = reason instanceof ApiError ? reason : new ApiError('INTERNAL_ERROR');
      status = error.status; code = error.code;
      if (!res.destroyed) { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(status === 429 ? { error: code, message: error.message } : { error: { code, message: error.message } })); }
    } finally { log(status === 429 ? { rate_limited: true } : { time: new Date().toISOString(), durationMs: Date.now() - started, status, code, aiDurationMs, foodCount }); }
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  return server;
}
