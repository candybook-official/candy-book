/*
 * The image model provider's REST API (server only; never shown to users).
 *   catalog   GET  {api}/v1/models?category=&status=active&expand=openapi-3.0&limit=&cursor=
 *   pricing   GET  {api}/v1/models/pricing?endpoint_id=…   → { prices: [{ endpoint_id, unit_price, unit, currency }] }
 *   run       POST {run}/{endpoint}    → the output, straight away (the text writer)
 *   queue     POST {queue}/{endpoint}  → { request_id, status_url, response_url }
 *             GET  status_url → { status: IN_QUEUE | IN_PROGRESS | COMPLETED, error? }
 *             GET  response_url → the model's output
 * Env: FAL_KEY (FAL_API_BASE / FAL_QUEUE_BASE / FAL_RUN_BASE only for tests).
 */

export class ProviderError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

const API = () => (process.env.FAL_API_BASE || 'https://api.fal.ai').replace(/\/+$/, '');
const QUEUE = () => (process.env.FAL_QUEUE_BASE || 'https://queue.fal.run').replace(/\/+$/, '');
const RUN = () => (process.env.FAL_RUN_BASE || 'https://fal.run').replace(/\/+$/, '');
const key = () => {
  const k = (process.env.FAL_KEY || '').trim();
  if (!k) throw new ProviderError('The AI generator is not set up yet');
  return k;
};
export const providerConfigured = () => Boolean((process.env.FAL_KEY || '').trim());

async function call(url, { method = 'GET', body, timeout = 30_000 } = {}) {
  let last;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: { Authorization: `Key ${key()}`, ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeout),
      });
      const text = await res.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = { raw: text.slice(0, 300) };
      }
      if (res.status === 429 || res.status >= 500) {
        last = new ProviderError(detail(data) || `Provider busy (${res.status})`, res.status);
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new ProviderError(detail(data) || `Provider error (${res.status})`, res.status);
      return data;
    } catch (e) {
      if (e instanceof ProviderError && e.status && e.status < 500 && e.status !== 429) throw e;
      last = e instanceof ProviderError ? e : new ProviderError("Couldn't reach the image service");
      await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    }
  }
  throw last;
}

function detail(d) {
  if (!d) return '';
  if (typeof d.detail === 'string') return d.detail;
  if (Array.isArray(d.detail)) return d.detail.map((x) => x?.msg || '').filter(Boolean).join('; ');
  if (d.error?.message) return d.error.message;
  if (typeof d.error === 'string') return d.error;
  return '';
}

/** One page of the model catalog for a category (with each model's input schema). */
export async function listModels({ category, cursor = null, limit = 50 }) {
  const u = new URL(`${API()}/v1/models`);
  u.searchParams.set('category', category);
  u.searchParams.set('status', 'active');
  u.searchParams.set('limit', String(limit));
  u.searchParams.append('expand', 'openapi-3.0');
  if (cursor) u.searchParams.set('cursor', cursor);
  return call(u.toString(), { timeout: 60_000 });
}

/** Prices for up to 50 endpoints: Map(endpoint_id → { unit, unitPrice }). */
export async function prices(endpointIds) {
  const out = new Map();
  const ask = async (ids) => {
    const u = new URL(`${API()}/v1/models/pricing`);
    for (const id of ids) u.searchParams.append('endpoint_id', id);
    const d = await call(u.toString());
    for (const p of d?.prices ?? []) {
      if (String(p.currency || 'USD').toUpperCase() !== 'USD') continue;
      out.set(p.endpoint_id, { unit: String(p.unit || ''), unitPrice: Number(p.unit_price) });
    }
  };
  for (let i = 0; i < endpointIds.length; i += 50) {
    const batch = endpointIds.slice(i, i + 50);
    try {
      await ask(batch);
    } catch (e) {
      if (!(e instanceof ProviderError) || !e.status || e.status >= 500) throw e;
      // Smaller batches if the provider caps how many go in one request; skip ids it doesn't price.
      for (let k = 0; k < batch.length; k += 10) {
        await ask(batch.slice(k, k + 10)).catch(async () => {
          for (const id of batch.slice(k, k + 10)) await ask([id]).catch(() => undefined);
        });
      }
    }
  }
  return out;
}

/** Runs a quick model and waits for its output (the text writer). */
export async function runNow(endpointId, input, timeout = 120_000) {
  return call(`${RUN()}/${endpointId}`, { method: 'POST', body: input, timeout });
}

/** Queues a run. Returns { requestId, statusUrl, responseUrl }. */
export async function submit(endpointId, input) {
  const d = await call(`${QUEUE()}/${endpointId}`, { method: 'POST', body: input, timeout: 60_000 });
  if (!d?.request_id) throw new ProviderError('The image service did not accept the job');
  const base = `${QUEUE()}/${endpointId.split('/').slice(0, 2).join('/')}/requests/${d.request_id}`;
  return { requestId: d.request_id, statusUrl: d.status_url || `${base}/status`, responseUrl: d.response_url || base };
}

/** { state: 'waiting' | 'running' | 'done' | 'failed', error? } */
export async function status(statusUrl) {
  const d = await call(statusUrl);
  const s = String(d?.status || '');
  if (s === 'COMPLETED') return d?.error ? { state: 'failed', error: String(d.error).slice(0, 300) } : { state: 'done' };
  if (s === 'IN_PROGRESS') return { state: 'running' };
  return { state: 'waiting' };
}

export async function result(responseUrl) {
  return call(responseUrl, { timeout: 120_000 });
}

/** Downloads an output file (image, zip, model file). */
export async function download(url, maxBytes = 60 * 1024 * 1024) {
  if (/^data:/.test(url)) {
    const m = /^data:([^;,]+)?(;base64)?,(.*)$/s.exec(url);
    if (!m) throw new ProviderError('Bad output');
    return { buf: m[2] ? Buffer.from(m[3], 'base64') : Buffer.from(decodeURIComponent(m[3])), type: m[1] || 'application/octet-stream' };
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!res.ok) throw new ProviderError(`Couldn't download the result (${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > maxBytes) throw new ProviderError('The result is too large');
  return { buf, type: res.headers.get('content-type') || 'application/octet-stream' };
}
